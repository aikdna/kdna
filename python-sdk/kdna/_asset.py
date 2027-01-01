"""High-level `Asset` consumer interface and `kdna.load` entrypoint.

Unifies plaintext Container 0.6.0 (uncompressed & RFC-0024 Tier-0/Tier-1),
unlocked protected Container 0.6.0 (`kdna.envelope.aead/0.1.0` via optional `aikdna[crypto]`),
and legacy Container 0.2.0 behind a single deterministic consumer API.
"""
import copy
import os
import uuid

from ._compact import (
    CATALOG_ROUTING_GUIDANCE,
    CATALOG_WHEN_CJK_WEIGHT,
    CATALOG_WHEN_MAX_UNITS,
    COMPACT_READ_CONTRACT,
    FULL_READ_CONTRACT,
    MULTI_CATALOG_CONTRACT,
    _compact_judgment_entry,
    apply_selection_budget,
    compact_relationship,
    compose_multi_asset_catalog,
    extract_when_cue,
    pin_volatile_keys_to_tail,
    prune_empty,
    render_prompt,
    summarize_catalog_asset_boundaries,
)
from ._crypto import unlock_protected_bytes
from ._sections import (
    REALITY_FIRST_PREAMBLE,
    _build_relation_edges,
    _compute_mandatory_edges,
    _external_asset_key,
    _extract_reading_sections,
    _fail,
    _is_nonempty_str,
    _open_bytes,
    _read_container_file,
    _relationship_kind_term,
    _select_from_020,
    _select_from_session_06,
)


def _new_request_id():
    return 'py:' + uuid.uuid4().hex


def _extract_highest_question(decls, nodes=None):
    if type(decls) is dict:
        hq_raw = decls.get('highest_question')
        if _is_nonempty_str(hq_raw):
            return hq_raw
        if type(hq_raw) is dict and hq_raw.get('state') == 'provided' and _is_nonempty_str(hq_raw.get('value')):
            return hq_raw['value']
    if nodes:
        for n in nodes:
            if type(n) is dict and n.get('role') == 'declaration' and type(n.get('value')) is dict:
                val = n['value'].get('highest_question')
                if _is_nonempty_str(val):
                    return val
    return None


def _extract_worldview_and_value_order(shared_decls):
    worldview = []
    value_order_asset = []
    value_order_all = []
    for item in shared_decls or ():
        sd = item.get('value') if (type(item) is dict and item.get('role') == 'shared_declaration') else item
        if type(sd) is not dict:
            continue
        kind = sd.get('kind')
        if kind == 'worldview':
            val = sd.get('value')
            if type(val) is list:
                worldview.extend(x for x in val if _is_nonempty_str(x))
            elif _is_nonempty_str(val):
                worldview.append(val)
            elif _is_nonempty_str(sd.get('statement')):
                worldview.append(sd['statement'])
        elif kind == 'value_order':
            val = sd.get('value')
            items = []
            if type(val) is list:
                items = [x for x in val if _is_nonempty_str(x)]
            elif type(sd.get('items')) is list:
                items = [x for x in sd['items'] if _is_nonempty_str(x)]
            elif _is_nonempty_str(sd.get('statement')):
                items = [sd['statement']]
            if items:
                value_order_all.extend(items)
                applies = sd.get('applies_to')
                if type(applies) is dict and applies.get('kind') == 'asset':
                    value_order_asset.extend(items)
    return worldview, (value_order_asset if value_order_asset else value_order_all)


def _has_provided_items(obj, field):
    if type(obj) is not dict:
        return False
    val = obj.get(field)
    if type(val) is dict:
        return val.get('state') == 'provided' and type(val.get('value')) is list and len(val['value']) > 0
    return type(val) is list and len(val) > 0


def _collect_conflict_and_qualify_flags(relationships):
    conflict_ids = set()
    qualify_ids = set()
    for rel in relationships or ():
        if type(rel) is not dict:
            continue
        term = _relationship_kind_term(rel)
        participants = rel.get('participants')
        if type(participants) is not list:
            continue
        if term == 'conflict':
            for p in participants:
                if type(p) is dict and _is_nonempty_str(p.get('judgment_ref')):
                    conflict_ids.add(p['judgment_ref'])
        elif term == 'qualify':
            for p in participants:
                if type(p) is not dict:
                    continue
                role = p.get('role')
                role_term = role.get('term') if type(role) is dict else role
                if role_term == 'qualified' and _is_nonempty_str(p.get('judgment_ref')):
                    qualify_ids.add(p['judgment_ref'])
    return conflict_ids, qualify_ids


def _build_conflict_warning(peer_id, peer_focus, relationships):
    counterparties = []
    seen = set()
    summary = None
    for rel in relationships or ():
        if type(rel) is not dict or _relationship_kind_term(rel) != 'conflict':
            continue
        refs = [
            p.get('judgment_ref')
            for p in rel.get('participants', [])
            if type(p) is dict and _is_nonempty_str(p.get('judgment_ref'))
        ]
        if peer_id not in refs:
            continue
        for r in refs:
            if r != peer_id and r not in seen:
                seen.add(r)
                counterparties.append(r)
        if summary is None and _is_nonempty_str(rel.get('statement')):
            summary = ' '.join(rel['statement'].split())
    if not counterparties:
        return None
    if summary is None and _is_nonempty_str(peer_focus):
        summary = ' '.join(peer_focus.split())
    if summary and len(summary) > 160:
        summary = summary[:159].rstrip() + '…'
    if summary:
        return f"Conflicts with {', '.join(counterparties)}: {summary}"
    return f"Conflicts with {', '.join(counterparties)}"


def _normalize_judgment_ids_arg(judgment_ids):
    if type(judgment_ids) is str:
        if not _is_nonempty_str(judgment_ids):
            _fail('READ_INPUT_INVALID', 'judgment_id string must be non-empty', stage='input')
        return [judgment_ids]
    if type(judgment_ids) in (bytes, bytearray, memoryview, dict) or not hasattr(judgment_ids, '__iter__'):
        _fail('READ_INPUT_INVALID', 'judgment_ids must be a str or iterable of strings', stage='input')
    out = []
    seen = set()
    for item in judgment_ids:
        if not _is_nonempty_str(item):
            _fail('READ_INPUT_INVALID', 'judgment_ids must contain only non-empty strings', stage='input')
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _protected_payload_has_unresolved_external(payload, closure_judgments, dependencies):
    """Check mandatory external dependencies on a decrypted protected payload closure.

    Mirrors JS `protected-payload-project.js` + `hasUnresolvedReadDependencies`:
    external `lifecycle.superseded_by` remains a non-blocking historical coordinate,
    while any other mandatory external reference on supplied nodes fails closed.
    """
    local_asset = _external_asset_key(payload.get('asset'))

    def is_external(ref):
        return (
            type(ref) is dict
            and type(ref.get('asset')) is dict
            and _external_asset_key(ref.get('asset')) != local_asset
        )

    kernel = payload.get('kernel')
    if type(kernel) is dict and type(kernel.get('foundation_refs')) is list:
        if any(is_external(t) for t in kernel['foundation_refs']):
            return True

    closure_ids = {j.get('id') for j in closure_judgments if type(j) is dict}

    for j in closure_judgments:
        if type(j) is not dict:
            continue
        ce = j.get('core_expression')
        if type(ce) is dict and type(ce.get('qualification_refs')) is list:
            if any(is_external(t) for t in ce['qualification_refs']):
                return True
        if type(j.get('content_uses')) is list:
            if any(type(u) is dict and is_external(u.get('target')) for u in j['content_uses']):
                return True
        fr = j.get('formation_rule')
        if type(fr) is dict and type(fr.get('condition_refs')) is list:
            if any(is_external(t) for t in fr['condition_refs']):
                return True
        for coll_key in ('inputs', 'ports'):
            coll = j.get(coll_key)
            if type(coll) is list:
                if any(type(item) is dict and is_external(item.get('contract_ref')) for item in coll):
                    return True
        method = j.get('method')
        if type(method) is dict:
            if type(method.get('components')) is list:
                for comp in method['components']:
                    if type(comp) is not dict:
                        continue
                    if is_external(comp.get('content_ref')):
                        return True
                    if type(comp.get('material_refs')) is list and any(is_external(m) for m in comp['material_refs']):
                        return True
            if type(method.get('units')) is list:
                for unit in method['units']:
                    if type(unit) is not dict:
                        continue
                    for pkey in ('inputs', 'outputs'):
                        plist = unit.get(pkey)
                        if type(plist) is list and any(
                            type(p) is dict and is_external(p.get('contract_ref')) for p in plist
                        ):
                            return True
        excs = j.get('exceptions')
        exc_list = excs.get('value') if (type(excs) is dict and excs.get('state') == 'provided') else excs
        if type(exc_list) is list:
            if any(type(e) is dict and is_external(e.get('when')) for e in exc_list):
                return True

    if type(dependencies) is list:
        for dep in dependencies:
            if type(dep) is not dict or dep.get('required', True) is False:
                continue
            if dep.get('consumer_judgment_ref') in closure_ids and is_external(dep.get('producer')):
                return True

    return False


class Asset:
    """Loaded, validated KDNA judgment asset supporting compact catalog, R2 selective read, and prompt rendering."""

    def __init__(
        self,
        *,
        backend_kind,
        format_version,
        protected,
        manifest,
        digests,
        signature_verification,
        session=None,
        unlocked_payload=None,
        legacy_obj=None,
        slot_selection=None,
    ):
        self._backend_kind = backend_kind
        self._format_version = format_version
        self._protected = bool(protected)
        self._manifest = manifest
        self._digests = dict(digests)
        self._signature_verification = copy.deepcopy(signature_verification)
        self._session = session
        self._payload = unlocked_payload
        self._legacy = legacy_obj
        self._slot_selection = copy.deepcopy(slot_selection) if slot_selection else None
        self._snapshot_id = 'snapshot:' + str(uuid.uuid4())
        self._catalog_cache = None

        if backend_kind == '0.6.0-sections':
            self._asset_id = manifest['asset_id']
            self._asset_uid = manifest.get('asset_uid')
            self._version = manifest['version']
            self._judgment_version = manifest.get('judgment_version')
            self._title = manifest.get('title')
            self._summary = manifest.get('summary')
            self._languages = tuple(manifest.get('languages', [])) if type(manifest.get('languages')) is list else ()
            self._judgment_ids = tuple(c['judgment_id'] for c in session.meta['catalog'])
        elif backend_kind == '0.6.0-protected':
            self._asset_id = manifest['asset_id']
            self._asset_uid = manifest.get('asset_uid')
            self._version = manifest['version']
            self._judgment_version = manifest.get('judgment_version')
            self._title = manifest.get('title')
            self._summary = manifest.get('summary')
            self._languages = tuple(manifest.get('languages', [])) if type(manifest.get('languages')) is list else ()
            self._judgment_ids = tuple(j['id'] for j in unlocked_payload['judgments'])
        elif backend_kind == '0.2.0':
            view = legacy_obj['view']
            self._asset_id = view['asset']['asset_id']
            self._asset_uid = manifest.get('asset_uid')
            self._version = view['asset']['asset_version']
            self._judgment_version = view['asset'].get('judgment_version')
            self._title = manifest.get('title')
            self._summary = manifest.get('summary')
            langs = manifest.get('languages')
            self._languages = tuple(langs) if type(langs) is list else ()
            self._judgment_ids = tuple(c['judgment_id'] for c in view['ir']['catalog'])
        else:
            _fail('READ_CORE_INVALID', f'Unknown asset backend kind: {backend_kind}', stage='input')

    @property
    def asset_id(self):
        return self._asset_id

    @property
    def asset_uid(self):
        return self._asset_uid

    @property
    def version(self):
        return self._version

    @property
    def judgment_version(self):
        return self._judgment_version

    @property
    def format_version(self):
        return self._format_version

    @property
    def title(self):
        return self._title

    @property
    def summary(self):
        return self._summary

    @property
    def languages(self):
        return list(self._languages)

    @property
    def digests(self):
        return dict(self._digests)

    @property
    def protected(self):
        return self._protected

    @property
    def judgment_ids(self):
        return list(self._judgment_ids)

    @property
    def signature_status(self):
        return self._signature_verification.get('status', 'absent')

    def __repr__(self):
        return (
            f'<Asset asset_id={self._asset_id!r} version={self._version!r} '
            f'protected={self._protected!r} judgments={len(self._judgment_ids)}>'
        )

    def _asset_identity_dict(self):
        ident = {
            'asset_id': self._asset_id,
            'asset_uid': self._asset_uid,
            'version': self._version,
            'judgment_version': self._judgment_version,
            'title': self._title,
            'summary': self._summary,
            'languages': list(self._languages),
            'protected': self._protected,
            'judgment_count': len(self._judgment_ids),
        }
        return {k: v for k, v in ident.items() if v is not None}

    def _build_catalog_data(self):
        if self._catalog_cache is not None:
            return self._catalog_cache

        if self._backend_kind == '0.6.0-sections':
            session = self._session
            vol_nodes, _ = session.load_volumes()
            nodes = list(vol_nodes.values())
            asset_decl = next(
                (n.get('value') for n in nodes if type(n) is dict and n.get('role') == 'asset_declaration'),
                None,
            )
            if type(asset_decl) is not dict:
                asset_decl = self._manifest
            decls = asset_decl.get('declarations')
            highest_question = _extract_highest_question(decls, nodes)
            scope_obj = asset_decl.get('scope')
            scope_stmt = scope_obj.get('statement') if type(scope_obj) is dict and _is_nonempty_str(scope_obj.get('statement')) else None
            worldview, value_order = _extract_worldview_and_value_order(nodes)
            reading_sections = _extract_reading_sections(asset_decl.get('extensions'))
            relationships = session.meta.get('relationships', [])
            conflict_ids, qualify_ids = _collect_conflict_and_qualify_flags(relationships)

            asset_boundaries = [
                copy.deepcopy(n['value'])
                for n in nodes
                if type(n) is dict and n.get('role') == 'boundary' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
            ]
            asset_exceptions = [
                copy.deepcopy(n['value'])
                for n in nodes
                if type(n) is dict and n.get('role') == 'exception' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
            ]
            asset_misuse = [
                copy.deepcopy(n['value'])
                for n in nodes
                if type(n) is dict and n.get('role') == 'misuse' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
            ]

            entries = []
            for cat in session.meta['catalog']:
                jid = cat['judgment_id']
                t_nodes, _ = session.load_topic(jid)
                j_node = next((n for n in t_nodes.values() if type(n) is dict and n.get('role') == 'judgment'), None)
                j_val = j_node['value'] if (j_node and type(j_node.get('value')) is dict) else {}
                focus = j_val.get('focus') or cat.get('focus', cat.get('label'))
                j_scope = j_val.get('scope')
                j_scope_stmt = j_scope.get('statement') if type(j_scope) is dict else None
                if not _is_nonempty_str(j_scope_stmt):
                    scope_node = next((n for n in t_nodes.values() if type(n) is dict and n.get('role') == 'scope'), None)
                    if scope_node and type(scope_node.get('value')) is dict:
                        j_scope_stmt = scope_node['value'].get('statement')
                when_cue = extract_when_cue(j_scope_stmt, CATALOG_WHEN_MAX_UNITS, focus=focus)
                has_boundary = _has_provided_items(j_val, 'boundaries') or any(
                    type(n) is dict and n.get('role') == 'boundary' and n.get('owner_judgment_id') == jid
                    for n in t_nodes.values()
                )
                has_exception = _has_provided_items(j_val, 'exceptions') or any(
                    type(n) is dict and n.get('role') == 'exception' and n.get('owner_judgment_id') == jid
                    for n in t_nodes.values()
                )
                has_misuse = _has_provided_items(j_val, 'misuse') or any(
                    type(n) is dict and n.get('role') == 'misuse' and n.get('owner_judgment_id') == jid
                    for n in t_nodes.values()
                )
                entries.append({
                    'id': jid,
                    'focus': focus,
                    'when': when_cue,
                    'has_conflict': jid in conflict_ids,
                    'has_qualify': jid in qualify_ids,
                    'has_boundary': has_boundary,
                    'has_exception': has_exception,
                    'has_misuse': has_misuse,
                    '_full': {
                        'scope': j_scope_stmt,
                        'form': j_val.get('form'),
                        'answer_kind': j_val.get('answer_kind'),
                        'parent_ref': cat.get('parent_ref'),
                        'lifecycle': copy.deepcopy(cat.get('lifecycle')),
                    },
                })

            data = {
                'overview': {
                    'highest_question': highest_question,
                    'scope': scope_stmt,
                    'worldview': worldview,
                    'value_order': value_order,
                },
                'asset_boundaries': asset_boundaries,
                'asset_exceptions': asset_exceptions,
                'asset_misuse': asset_misuse,
                'reading_sections': reading_sections,
                'entries': entries,
            }

        elif self._backend_kind == '0.6.0-protected':
            payload = self._payload
            decls = payload.get('declarations')
            highest_question = _extract_highest_question(decls)
            scope_obj = payload.get('scope')
            scope_stmt = scope_obj.get('statement') if type(scope_obj) is dict and _is_nonempty_str(scope_obj.get('statement')) else None
            worldview, value_order = _extract_worldview_and_value_order(payload.get('shared_declarations', []))
            reading_sections = _extract_reading_sections(payload.get('extensions'))
            relationships = payload.get('relationships', [])
            conflict_ids, qualify_ids = _collect_conflict_and_qualify_flags(relationships)

            raw_b = decls.get('boundaries') if type(decls) is dict else None
            asset_boundaries = (
                copy.deepcopy(raw_b['value'])
                if type(raw_b) is dict and raw_b.get('state') == 'provided' and type(raw_b.get('value')) is list
                else []
            )
            asset_exceptions = copy.deepcopy(payload.get('exceptions', [])) if type(payload.get('exceptions')) is list else []
            asset_misuse = copy.deepcopy(payload.get('misuse', [])) if type(payload.get('misuse')) is list else []

            entries = []
            for j_val in payload['judgments']:
                jid = j_val['id']
                focus = j_val.get('focus') or j_val.get('label')
                j_scope = j_val.get('scope')
                j_scope_stmt = j_scope.get('statement') if type(j_scope) is dict else None
                when_cue = extract_when_cue(j_scope_stmt, CATALOG_WHEN_MAX_UNITS, focus=focus)
                entries.append({
                    'id': jid,
                    'focus': focus,
                    'when': when_cue,
                    'has_conflict': jid in conflict_ids,
                    'has_qualify': jid in qualify_ids,
                    'has_boundary': _has_provided_items(j_val, 'boundaries'),
                    'has_exception': _has_provided_items(j_val, 'exceptions'),
                    'has_misuse': _has_provided_items(j_val, 'misuse'),
                    '_full': {
                        'scope': j_scope_stmt,
                        'form': j_val.get('form'),
                        'answer_kind': j_val.get('answer_kind'),
                        'parent_ref': j_val.get('parent_ref'),
                        'lifecycle': copy.deepcopy(j_val.get('lifecycle')),
                    },
                })

            data = {
                'overview': {
                    'highest_question': highest_question,
                    'scope': scope_stmt,
                    'worldview': worldview,
                    'value_order': value_order,
                },
                'asset_boundaries': asset_boundaries,
                'asset_exceptions': asset_exceptions,
                'asset_misuse': asset_misuse,
                'reading_sections': reading_sections,
                'entries': entries,
            }

        else:
            # Legacy 0.2.0
            view = self._legacy['view']
            ir = view['ir']
            nodes = ir['nodes']
            asset_decl = next((n.get('value') for n in nodes if n.get('role') == 'asset_declaration'), {})
            highest_question = _extract_highest_question(asset_decl.get('declarations') if type(asset_decl) is dict else None, nodes)
            scope_node = next((n.get('value') for n in nodes if n.get('role') == 'scope' and n.get('owner_judgment_id') is None), None)
            scope_stmt = scope_node.get('statement') if type(scope_node) is dict and _is_nonempty_str(scope_node.get('statement')) else None
            worldview, value_order = _extract_worldview_and_value_order(nodes)
            decl_node = next((n.get('value') for n in nodes if n.get('role') == 'declaration' and n.get('owner_judgment_id') is None), {})
            if not worldview and type(decl_node) is dict and type(decl_node.get('worldview')) is list:
                worldview = [x for x in decl_node['worldview'] if _is_nonempty_str(x)]
            if not value_order and type(decl_node) is dict and type(decl_node.get('value_order')) is list:
                value_order = [x for x in decl_node['value_order'] if _is_nonempty_str(x)]
            reading_sections = _extract_reading_sections(asset_decl.get('extensions') if type(asset_decl) is dict else None)
            relationships = ir.get('relationships', [])
            conflict_ids, qualify_ids = _collect_conflict_and_qualify_flags(relationships)
            j_by_id = {n['value']['id']: n['value'] for n in nodes if n.get('role') == 'judgment'}

            entries = []
            for cat in ir['catalog']:
                jid = cat['judgment_id']
                j_val = j_by_id.get(jid, {})
                focus = j_val.get('focus') or cat.get('focus', cat.get('label'))
                j_scope = j_val.get('scope')
                j_scope_stmt = j_scope.get('statement') if type(j_scope) is dict else None
                when_cue = extract_when_cue(j_scope_stmt, CATALOG_WHEN_MAX_UNITS, focus=focus)
                entries.append({
                    'id': jid,
                    'focus': focus,
                    'when': when_cue,
                    'has_conflict': jid in conflict_ids,
                    'has_qualify': jid in qualify_ids,
                    'has_boundary': _has_provided_items(j_val, 'boundaries'),
                    'has_exception': _has_provided_items(j_val, 'exceptions'),
                    'has_misuse': _has_provided_items(j_val, 'misuse'),
                    '_full': {
                        'scope': j_scope_stmt,
                        'form': j_val.get('form'),
                        'answer_kind': j_val.get('answer_kind'),
                        'parent_ref': cat.get('parent_ref'),
                        'lifecycle': copy.deepcopy(cat.get('lifecycle')),
                    },
                })

            data = {
                'overview': {
                    'highest_question': highest_question,
                    'scope': scope_stmt,
                    'worldview': worldview,
                    'value_order': value_order,
                },
                'asset_boundaries': [],
                'asset_exceptions': [],
                'asset_misuse': [],
                'reading_sections': reading_sections,
                'entries': entries,
            }

        self._catalog_cache = data
        return data

    def catalog(self, *, compact=True):
        """Return compact (`kdna.read.compact/1.2.0`) or full catalog with trailing volatile keys."""
        if type(compact) is not bool:
            _fail('READ_INPUT_INVALID', 'compact must be a boolean', stage='input')
        data = self._build_catalog_data()

        catalog_rows = []
        counts = {'judgments': 0, 'conflict': 0, 'qualify': 0, 'boundary': 0, 'exception': 0, 'misuse': 0}
        for row in data['entries']:
            counts['judgments'] += 1
            if row['has_conflict']:
                counts['conflict'] += 1
            if row['has_qualify']:
                counts['qualify'] += 1
            if row['has_boundary']:
                counts['boundary'] += 1
            if row['has_exception']:
                counts['exception'] += 1
            if row['has_misuse']:
                counts['misuse'] += 1
            entry = {
                'id': row['id'],
                'focus': row['focus'],
                'when': row['when'],
                'has_conflict': row['has_conflict'],
                'has_qualify': row['has_qualify'],
                'has_boundary': row['has_boundary'],
                'has_exception': row['has_exception'],
                'has_misuse': row['has_misuse'],
            }
            if not compact:
                for k, v in row['_full'].items():
                    if v is not None:
                        entry[k] = copy.deepcopy(v)
            catalog_rows.append(entry)

        overview = {
            'highest_question': data['overview']['highest_question'],
            'scope': data['overview']['scope'],
            'worldview': list(data['overview']['worldview']),
            'value_order': list(data['overview']['value_order']),
        }
        if not compact:
            if data['asset_boundaries']:
                overview['boundaries'] = copy.deepcopy(data['asset_boundaries'])
            if data['asset_exceptions']:
                overview['exceptions'] = copy.deepcopy(data['asset_exceptions'])
            if data['asset_misuse']:
                overview['misuse'] = copy.deepcopy(data['asset_misuse'])

        result = {
            'precedence_notice': REALITY_FIRST_PREAMBLE,
            'format': COMPACT_READ_CONTRACT if compact else FULL_READ_CONTRACT,
            'mode': 'catalog',
            'asset': self._asset_identity_dict(),
            'overview': overview,
        }
        if data['reading_sections']:
            result['reading_sections'] = copy.deepcopy(data['reading_sections'])
        result['catalog'] = catalog_rows
        routing_summary = {
            'cue_source': 'scope',
            'when_max_units': CATALOG_WHEN_MAX_UNITS,
            'when_cjk_char_weight': CATALOG_WHEN_CJK_WEIGHT,
            'counts': counts,
            'routing_guidance': {
                'abstain_safety_gate': CATALOG_ROUTING_GUIDANCE['abstain_safety_gate'],
                'zero_selection_states': list(CATALOG_ROUTING_GUIDANCE['zero_selection_states']),
            },
        }
        bounded_asset_boundaries = summarize_catalog_asset_boundaries(data.get('asset_boundaries'))
        if bounded_asset_boundaries:
            routing_summary['asset_boundaries'] = bounded_asset_boundaries
        result['catalog_routing_summary'] = routing_summary
        # Bug 3A Prompt-Cache Discipline: volatile keys strictly at trailing tail!
        result['request_id'] = _new_request_id()
        result['snapshot_id'] = self._snapshot_id
        return pin_volatile_keys_to_tail(result)

    def _select_from_protected_payload(self, raw_ids):
        payload = self._payload
        requested_set = set(raw_ids)
        judgments_list = payload['judgments']
        catalog_order = [j['id'] for j in judgments_list]
        catalog_set = set(catalog_order)
        missing = [jid for jid in raw_ids if jid not in catalog_set]
        if missing:
            _fail('READ_SELECTION_NOT_FOUND', f'Judgment ID not found: {missing[0]}', stage='selection')

        judgments_by_id = {j['id']: j for j in judgments_list}
        selected_jids = [jid for jid in catalog_order if jid in requested_set]
        relationships = payload.get('relationships', []) if type(payload.get('relationships')) is list else []
        dependencies = payload.get('dependencies', []) if type(payload.get('dependencies')) is list else []
        adj = _compute_mandatory_edges(relationships, dependencies)

        closure_jids = set(selected_jids)
        queue = list(selected_jids)
        asset_identity = payload['asset']
        while queue:
            jid = queue.pop(0)
            for nxt in adj.get(jid, ()):
                if nxt in catalog_set and nxt not in closure_jids:
                    closure_jids.add(nxt)
                    queue.append(nxt)
            j_val = judgments_by_id[jid]
            lifecycle = j_val.get('lifecycle')
            superseded = lifecycle.get('superseded_by') if type(lifecycle) is dict else None
            if type(superseded) is list:
                for rep in superseded:
                    if type(rep) is dict:
                        rep_asset = rep.get('asset')
                        if rep_asset is None or rep_asset == asset_identity:
                            rep_jid = rep.get('judgment_id')
                            if _is_nonempty_str(rep_jid) and rep_jid in catalog_set and rep_jid not in closure_jids:
                                closure_jids.add(rep_jid)
                                queue.append(rep_jid)

        ordered_closure_jids = [jid for jid in catalog_order if jid in closure_jids]
        brake_jids = [jid for jid in ordered_closure_jids if jid not in requested_set]

        closure_rels = [
            copy.deepcopy(rel)
            for rel in relationships
            if type(rel) is dict
            and any(
                type(p) is dict and p.get('judgment_ref') in closure_jids
                for p in rel.get('participants', [])
            )
        ]

        selected_judgments = [copy.deepcopy(judgments_by_id[jid]) for jid in selected_jids]
        brake_judgments = [copy.deepcopy(judgments_by_id[jid]) for jid in brake_jids]
        if _protected_payload_has_unresolved_external(
            payload, selected_judgments + brake_judgments, dependencies
        ):
            _fail(
                'READ_UNRESOLVED_EXTERNAL',
                'Selected closure contains an unresolved mandatory external dependency',
                stage='projection',
            )

        all_reasons = payload.get('reasons', []) if type(payload.get('reasons')) is list else []
        reasons = [copy.deepcopy(r) for r in all_reasons if type(r) is dict and r.get('judgment_ref') in requested_set]

        needed_mat_ids = set()
        for j in selected_judgments:
            for m in j.get('material_refs', []) if type(j.get('material_refs')) is list else []:
                if _is_nonempty_str(m):
                    needed_mat_ids.add(m)
            ce = j.get('core_expression')
            if type(ce) is dict and type(ce.get('qualification_refs')) is list:
                for q in ce['qualification_refs']:
                    if type(q) is dict and q.get('kind') == 'material' and _is_nonempty_str(q.get('id')):
                        needed_mat_ids.add(q['id'])
        all_materials = payload.get('materials', []) if type(payload.get('materials')) is list else []
        materials = [copy.deepcopy(m) for m in all_materials if type(m) is dict and m.get('id') in needed_mat_ids]

        all_examples = payload.get('examples', []) if type(payload.get('examples')) is list else []
        selected_examples = []
        for ex in all_examples:
            if type(ex) is not dict:
                continue
            adopted = ex.get('adopted_judgments')
            adopted_match = type(adopted) is list and any(
                type(a) is dict and (a.get('judgment_id') in requested_set or a.get('judgment_ref') in requested_set)
                for a in adopted
            )
            owner_match = ex.get('owner_judgment_id') in requested_set
            if owner_match or adopted_match:
                selected_examples.append(copy.deepcopy(ex))

        all_conditions = payload.get('conditions', []) if type(payload.get('conditions')) is list else []
        decls = payload.get('declarations') if type(payload.get('declarations')) is dict else {}
        worldview, value_order = _extract_worldview_and_value_order(payload.get('shared_declarations', []))
        raw_b = decls.get('boundaries')
        asset_boundaries = (
            copy.deepcopy(raw_b['value'])
            if type(raw_b) is dict and raw_b.get('state') == 'provided' and type(raw_b.get('value')) is list
            else []
        )
        asset_exceptions = copy.deepcopy(payload.get('exceptions', [])) if type(payload.get('exceptions')) is list else []
        asset_misuse = copy.deepcopy(payload.get('misuse', [])) if type(payload.get('misuse')) is list else []
        reading_sections = _extract_reading_sections(payload.get('extensions'))

        return {
            'selected_judgment_ids': selected_jids,
            'brake_judgment_ids': brake_jids,
            'closure_judgment_ids': ordered_closure_jids,
            'selected_judgments': selected_judgments,
            'brake_judgments': brake_judgments,
            'relationships': closure_rels,
            'relation_edges': _build_relation_edges(closure_rels),
            'reasons': reasons,
            'materials': materials,
            'examples': selected_examples,
            'conditions': copy.deepcopy(all_conditions),
            'highest_question': _extract_highest_question(decls),
            'worldview': worldview,
            'value_order': value_order,
            'asset_boundaries': asset_boundaries,
            'asset_exceptions': asset_exceptions,
            'asset_misuse': asset_misuse,
            'reading_sections': reading_sections,
            'loaded_sections': ['payload.kdnab'],
            'closure': None,
            'references': [],
            'omissions': [
                {
                    'state': 'explicitly_omitted',
                    'judgment_id': jid,
                    'field': 'judgment',
                    'reason': 'outside_selection',
                }
                for jid in catalog_order
                if jid not in closure_jids
            ],
        }

    def _select_raw(self, raw_ids):
        if self._backend_kind == '0.6.0-protected':
            return self._select_from_protected_payload(raw_ids)

        if self._backend_kind == '0.6.0-sections':
            raw = _select_from_session_06(self._session, raw_ids)
        else:
            raw = _select_from_020(self._legacy, raw_ids)

        requested_set = set(raw['selected_judgment_ids'])
        closure_nodes = raw['closure']
        asset_decl = next((n.get('value') for n in closure_nodes if type(n) is dict and n.get('role') == 'asset_declaration'), None)
        if type(asset_decl) is not dict:
            asset_decl = self._manifest

        decls = asset_decl.get('declarations') if type(asset_decl) is dict else None
        highest_question = _extract_highest_question(decls, closure_nodes)
        worldview, value_order = _extract_worldview_and_value_order(closure_nodes)
        reading_sections = _extract_reading_sections(asset_decl.get('extensions') if type(asset_decl) is dict else None)

        asset_boundaries = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'boundary' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
        ]
        asset_exceptions = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'exception' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
        ]
        asset_misuse = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'misuse' and n.get('owner_judgment_id') is None and type(n.get('value')) is dict
        ]
        reasons = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'reason' and type(n.get('value')) is dict and n['value'].get('judgment_ref') in requested_set
        ]
        materials = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'material' and type(n.get('value')) is dict
        ]
        conditions = [
            copy.deepcopy(n['value'])
            for n in closure_nodes
            if type(n) is dict and n.get('role') == 'condition' and type(n.get('value')) is dict
        ]

        # Collect examples owned by or adopting selected judgments from volumes & loaded closure nodes
        selected_examples = []
        seen_ex = set()
        example_sources = list(closure_nodes)
        if self._backend_kind == '0.6.0-sections':
            vol_nodes, _ = self._session.load_volumes()
            example_sources.extend(vol_nodes.values())
        elif self._backend_kind == '0.2.0':
            example_sources.extend(self._legacy['view']['ir']['nodes'])
        for n in example_sources:
            if type(n) is not dict or n.get('role') != 'example' or type(n.get('value')) is not dict:
                continue
            ex = n['value']
            ex_id = ex.get('id')
            if not _is_nonempty_str(ex_id) or ex_id in seen_ex:
                continue
            owner_jid = n.get('owner_judgment_id')
            owner_obj = n.get('owner')
            owned_by_sel = owner_jid in requested_set or (
                type(owner_obj) is dict and owner_obj.get('kind') == 'judgment' and owner_obj.get('id') in requested_set
            )
            adopted = ex.get('adopted_judgments')
            adopted_by_sel = type(adopted) is list and any(
                type(a) is dict and (a.get('judgment_id') in requested_set or a.get('judgment_ref') in requested_set)
                for a in adopted
            )
            if owned_by_sel or adopted_by_sel:
                seen_ex.add(ex_id)
                selected_examples.append(copy.deepcopy(ex))

        return {
            'selected_judgment_ids': raw['selected_judgment_ids'],
            'brake_judgment_ids': raw['brake_judgment_ids'],
            'closure_judgment_ids': raw['closure_judgment_ids'],
            'selected_judgments': raw['selected_judgments'],
            'brake_judgments': raw['brake_judgments'],
            'relationships': raw['relationships'],
            'relation_edges': raw['relation_edges'],
            'reasons': reasons,
            'materials': materials,
            'examples': selected_examples,
            'conditions': conditions,
            'highest_question': highest_question,
            'worldview': worldview,
            'value_order': value_order,
            'asset_boundaries': asset_boundaries,
            'asset_exceptions': asset_exceptions,
            'asset_misuse': asset_misuse,
            'reading_sections': reading_sections,
            'loaded_sections': raw['loaded_sections'],
            'closure': closure_nodes,
            'references': raw['references'],
            'omissions': raw['omissions'],
        }

    def select(self, judgment_ids, *, max_bytes=None, compact=True, include_examples=False):
        """Read exact judgments plus full R2 mandatory closure with optional UTF-8 byte budget."""
        if type(compact) is not bool:
            _fail('READ_INPUT_INVALID', 'compact must be a boolean', stage='input')
        if type(include_examples) is not bool:
            _fail('READ_INPUT_INVALID', 'include_examples must be a boolean', stage='input')
        if max_bytes is not None and (type(max_bytes) is not int or max_bytes < 0):
            _fail('READ_INPUT_INVALID', 'max_bytes must be a non-negative int or None', stage='input')

        raw_ids = _normalize_judgment_ids_arg(judgment_ids)
        if not raw_ids:
            empty = {
                'precedence_notice': REALITY_FIRST_PREAMBLE,
                'format': COMPACT_READ_CONTRACT if compact else FULL_READ_CONTRACT,
                'mode': 'exact_selection',
                'asset': self._asset_identity_dict(),
                'selected_judgment_ids': [],
                'brake_judgment_ids': [],
                'closure_judgment_ids': [],
                'loaded_judgment_ids': [],
                'judgments': [],
                'related_judgments': [],
                'relationships': [],
                'truncated': False,
                'omitted_fields': [],
                'request_id': _new_request_id(),
                'snapshot_id': self._snapshot_id,
            }
            return apply_selection_budget(empty, max_bytes)

        sel = self._select_raw(raw_ids)
        selected_set = set(sel['selected_judgment_ids'])

        if compact:
            judgments = [_compact_judgment_entry(j, is_peer=False) for j in sel['selected_judgments']]
            related = []
            for peer in sel['brake_judgments']:
                entry = _compact_judgment_entry(peer, is_peer=True)
                warn = _build_conflict_warning(entry['id'], entry['focus'], sel['relationships'])
                if warn:
                    entry['conflict_warning'] = warn
                related.append(entry)
            relationships = [compact_relationship(r) for r in sel['relationships']]
        else:
            judgments = copy.deepcopy(sel['selected_judgments'])
            related = copy.deepcopy(sel['brake_judgments'])
            relationships = copy.deepcopy(sel['relationships'])

        decls = {}
        if sel['highest_question']:
            decls['highest_question'] = sel['highest_question']
        if sel['value_order']:
            decls['value_order'] = list(sel['value_order'])
        if sel['worldview']:
            decls['worldview'] = list(sel['worldview'])
        if sel['asset_boundaries']:
            decls['boundaries'] = copy.deepcopy(sel['asset_boundaries'])
        if sel['asset_exceptions']:
            decls['exceptions'] = copy.deepcopy(sel['asset_exceptions'])
        if sel['asset_misuse']:
            decls['misuse'] = copy.deepcopy(sel['asset_misuse'])
        if sel['conditions']:
            decls['conditions'] = copy.deepcopy(sel['conditions'])

        matching_sections = [
            {
                'id': sec['id'],
                'number': sec['number'],
                'title': sec['title'],
                'range': sec.get('range'),
            }
            for sec in (sel['reading_sections'] or ())
            if any(jid in selected_set for jid in sec.get('judgment_ids', []))
        ]

        omitted_fields = []
        if not include_examples and sel['examples']:
            omitted_fields.append('examples')

        result = {
            'precedence_notice': REALITY_FIRST_PREAMBLE,
            'format': COMPACT_READ_CONTRACT if compact else FULL_READ_CONTRACT,
            'mode': 'exact_selection',
            'asset': self._asset_identity_dict(),
            'selected_judgment_ids': list(sel['selected_judgment_ids']),
            'brake_judgment_ids': list(sel['brake_judgment_ids']),
            'closure_judgment_ids': list(sel['closure_judgment_ids']),
            'loaded_judgment_ids': list(sel['closure_judgment_ids']),
            'judgments': judgments,
        }
        if related:
            result['related_judgments'] = related
        if relationships:
            result['relationships'] = relationships
        if decls:
            result['declarations'] = decls
        if sel['reasons']:
            result['reasons'] = copy.deepcopy(sel['reasons'])
        if sel['materials']:
            result['materials'] = copy.deepcopy(sel['materials'])
        if include_examples and sel['examples']:
            result['examples'] = copy.deepcopy(sel['examples'])
        if matching_sections:
            result['reading_sections'] = matching_sections
        if not compact:
            result['relation_edges'] = copy.deepcopy(sel['relation_edges'])
            result['loaded_sections'] = list(sel['loaded_sections'])
            if sel['closure'] is not None:
                result['closure'] = copy.deepcopy(sel['closure'])
            result['references'] = copy.deepcopy(sel['references'])
            result['omissions'] = copy.deepcopy(sel['omissions'])

        result['truncated'] = bool(omitted_fields)
        result['omitted_fields'] = sorted(omitted_fields)
        # Bug 3A Prompt-Cache Discipline: volatile keys strictly at trailing tail!
        result['request_id'] = _new_request_id()
        result['snapshot_id'] = self._snapshot_id
        return apply_selection_budget(result, max_bytes)

    def to_prompt(self, selection_or_catalog, *, reality_first=True):
        """Render a `catalog()` or `select()` dict into clean, deterministic prompt text."""
        return render_prompt(selection_or_catalog, reality_first=reality_first)

    def tools(self, provider='openai'):
        """Return tool definitions for the given LLM provider ('openai', 'anthropic', 'ollama')."""
        from . import tools as _tools

        key = provider.lower() if type(provider) is str else None
        if key == 'openai':
            return _tools.get_openai_tools()
        if key == 'anthropic':
            return _tools.get_anthropic_tools()
        if key == 'ollama':
            return _tools.get_ollama_tools()
        _fail('READ_INPUT_INVALID', f"Unsupported tools provider {provider!r}; expected 'openai', 'anthropic', or 'ollama'", stage='input')

    def dispatch_tool(self, name, arguments=None):
        """Dispatch a tool call (`kdna_catalog` or `kdna_read`) against this loaded Asset."""
        from . import tools as _tools

        return _tools.dispatch_tool_call(self, name, arguments)


def load(
    path_or_bytes,
    *,
    password=None,
    slot_index=None,
    require_signature=False,
    expected_public_key=None,
):
    """Load a KDNA Container 0.6.0 (plaintext, RFC-0024, or AEAD 0.1.0 protected) or 0.2.0 asset."""
    if type(path_or_bytes) in (bytes, bytearray, memoryview):
        raw_bytes = path_or_bytes
    elif isinstance(path_or_bytes, (str, os.PathLike)):
        raw_bytes = _read_container_file(path_or_bytes)
    else:
        _fail(
            'READ_INPUT_INVALID',
            'path_or_bytes must be a str, os.PathLike, bytes, bytearray, or memoryview',
            stage='input',
        )

    fmt, obj = _open_bytes(
        raw_bytes,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )

    if fmt == '0.2.0':
        view = obj['view']
        digests = {k: v['observed'] for k, v in view['digests'].items()}
        return Asset(
            backend_kind='0.2.0',
            format_version='0.2.0',
            protected=False,
            manifest=obj['manifest'],
            digests=digests,
            signature_verification=obj['signature_verification'],
            legacy_obj=obj,
        )

    session = obj
    if session.protected:
        unlocked = unlock_protected_bytes(
            None,
            password=password,
            slot_index=slot_index,
            _session=session,
        )
        return Asset(
            backend_kind='0.6.0-protected',
            format_version='0.6.0',
            protected=True,
            manifest=unlocked['manifest'],
            digests=unlocked['digests'],
            signature_verification=unlocked['signature_verification'],
            unlocked_payload=unlocked['payload'],
            slot_selection=unlocked['slot_selection'],
        )

    session.validate_tables()
    digests = {'A': session.digest_A, 'C': session.digest_C}
    if session.digest_E is not None:
        digests['E'] = session.digest_E
    return Asset(
        backend_kind='0.6.0-sections',
        format_version='0.6.0',
        protected=False,
        manifest=session.manifest,
        digests=digests,
        signature_verification=session.signature_verification,
        session=session,
    )


def _is_abs_or_host_path(raw_path):
    if not raw_path:
        return False
    if os.path.isabs(raw_path) or raw_path.startswith('/') or raw_path.startswith('\\') or raw_path.startswith('~'):
        return True
    return len(raw_path) >= 2 and raw_path[1] == ':' and raw_path[0].isalpha()


def _safe_display_file_labels(raw_paths):
    """Sanitize absolute host paths to basenames (minimal distinguishing suffix on collision)."""
    labels = []
    abs_indices = []
    for idx, raw in enumerate(raw_paths):
        if raw is None:
            labels.append(None)
            continue
        norm = raw.replace('\\', '/')
        if _is_abs_or_host_path(raw):
            parts = [p for p in norm.split('/') if p and not (len(p) == 2 and p[1] == ':')]
            labels.append(parts[-1] if parts else os.path.basename(raw))
            abs_indices.append((idx, parts))
        else:
            labels.append(raw)

    # Disambiguate colliding basenames with minimal trailing parent segments (never emitting root/home dirs)
    _SENSITIVE_ROOTS = frozenset(('users', 'home', 'private', 'var', 'tmp', 'root'))
    depth = 1
    while abs_indices and depth < 6:
        counts = {}
        for idx, _ in abs_indices:
            lbl = labels[idx]
            counts[lbl] = counts.get(lbl, 0) + 1
        colliding = [(idx, parts) for idx, parts in abs_indices if counts.get(labels[idx], 0) > 1]
        if not colliding:
            break
        depth += 1
        progressed = False
        for idx, parts in colliding:
            if len(parts) >= depth:
                candidate_parts = parts[-depth:]
                if candidate_parts[0].lower() not in _SENSITIVE_ROOTS:
                    labels[idx] = '/'.join(candidate_parts)
                    progressed = True
        if not progressed:
            break
    return labels


def read_multi_catalog(
    sources,
    *,
    compact=True,
    order='preserve',
    password=None,
    passwords=None,
    slot_index=None,
    require_signature=False,
    expected_public_key=None,
):
    """Read and compose multiple KDNA assets into one prefix-cache-safe unified catalog.

    Each item in `sources` may be an already-loaded `Asset`, a file path (`str`/`os.PathLike`),
    or raw `.kdna` bytes. Absolute paths are sanitized to safe basenames (with minimal parent
    disambiguation on collision) so host directory prefixes never enter model prompts. Volatile
    per-call keys (`request_id`, `snapshot_ids`) are emitted once at the trailing tail so
    cross-turn prompt-cache prefix sharing stays >= 99%.
    """
    if not isinstance(sources, (list, tuple)) or len(sources) == 0:
        _fail('READ_INPUT_INVALID', 'sources must be a non-empty list or tuple of paths, bytes, or Asset instances', stage='input')
    if passwords is not None and (not isinstance(passwords, (list, tuple)) or len(passwords) != len(sources)):
        _fail('READ_INPUT_INVALID', 'passwords must be a sequence matching len(sources)', stage='input')

    raw_paths = [
        os.fspath(src) if (not isinstance(src, Asset) and isinstance(src, (str, os.PathLike))) else None
        for src in sources
    ]
    safe_labels = _safe_display_file_labels(raw_paths)

    per_asset = []
    for idx, src in enumerate(sources):
        pw = passwords[idx] if passwords is not None else password
        file_label = safe_labels[idx]
        if isinstance(src, Asset):
            asset = src
        else:
            asset = load(
                src,
                password=pw,
                slot_index=slot_index,
                require_signature=require_signature,
                expected_public_key=expected_public_key,
            )
        cat = asset.catalog(compact=compact)
        if file_label is not None:
            cat = {'file': file_label, **cat}
        if asset.digests.get('A'):
            cat = {'artifact_digest': asset.digests['A'], **cat}
        per_asset.append(cat)

    return compose_multi_asset_catalog(
        per_asset,
        request_id=_new_request_id(),
        order=order,
        include_precedence_notice=True,
        compact=compact,
    )


__all__ = ['Asset', 'load', 'read_multi_catalog']
