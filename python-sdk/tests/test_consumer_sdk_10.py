"""Tests for the Python aikdna 1.0 Consumer SDK APIs, tools, pull, CLI bridge, and Option C+ scale limits."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest

_TESTS_DIR = str(Path(__file__).resolve().parent)
_SDK_ROOT = str(Path(__file__).resolve().parents[1])
for _p in (_SDK_ROOT, _TESTS_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import kdna
from kdna import (
    COMPACT_READ_CONTRACT,
    REALITY_FIRST_PREAMBLE,
    Asset,
    KdnaCliError,
    KdnaError,
    component_semantics_contract,
    load,
    pull,
)
from kdna._cbor import MAX_COLLECTION_ITEMS, MAX_TOTAL_ITEMS
from kdna._compact import CATALOG_WHEN_MAX_UNITS, catalog_when_total_weight, extract_when_cue, json_utf8_bytes
from kdna._sections import SECTION_LIMITS
from kdna.core._components import D as COMPONENT_DEF_DIGEST, LIMITS as COMPONENT_CONTRACT_LIMITS, MAX_COMPONENTS_PER_PAYLOAD
from test_sections_rfc0024 import (
    _build_synthetic_06_container,
    _build_zip,
    _deflate_raw,
    _encode_cbor,
    _unpack_zip_specs,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
NATIVE_TEAM_UPDATE_110 = REPO_ROOT / 'examples' / 'native-team-update' / 'team-update-1.1.0.kdna'
LEGACY_020_FIXTURE = Path(__file__).resolve().parent / 'fixtures' / 'scale-1.kdna'


def _build_rich_06_container(judgment_count=6, tier1=True):
    """Build a synthetic 0.6.0 container with worldview, value_order, boundaries, exceptions, misuse, and examples."""
    raw_bytes, _, _ = _build_synthetic_06_container(judgment_count=judgment_count, tier1=tier1)
    specs = _unpack_zip_specs(raw_bytes)
    k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
    m = json.loads(specs[k_idx][3].decode('utf-8'))
    pack_map = {s[0]: s[3] for s in specs if s[0].startswith('sections/')}

    def read_row(row):
        buf = pack_map[row['member']][row['offset_bytes']:row['offset_bytes'] + (row['stored_length_bytes'] if tier1 else row['length_bytes'])]
        if tier1 and row['compression'] == 'deflate-raw':
            import zlib
            buf = zlib.decompress(buf, wbits=-15)
        from kdna._cbor import decode_cbor
        return decode_cbor(buf)

    sec_rows = read_row(m['payload']['tables'][0])
    topic_rows = read_row(m['payload']['tables'][1])
    ns_rows = read_row(m['payload']['tables'][2])
    ordered_rows = sorted(sec_rows, key=lambda r: r['pack_ordinal'])

    asset_target = {'kind': 'asset', 'id': 'uid:py-synth-06'}
    extra_vol_nodes = [
        {
            'id': 'shared_declaration:worldview-1',
            'role': 'shared_declaration',
            'owner_judgment_id': None,
            'target': {'kind': 'shared_declaration', 'id': 'sd:worldview'},
            'owner': asset_target,
            'value': {
                'id': 'sd:worldview',
                'kind': 'worldview',
                'applies_to': {'kind': 'asset'},
                'value': ['Deterministic safety brakes outweigh speed.'],
            },
        },
        {
            'id': 'shared_declaration:value-order-1',
            'role': 'shared_declaration',
            'owner_judgment_id': None,
            'target': {'kind': 'shared_declaration', 'id': 'sd:value-order'},
            'owner': asset_target,
            'value': {
                'id': 'sd:value-order',
                'kind': 'value_order',
                'applies_to': {'kind': 'asset'},
                'value': ['Safety', 'Clarity', 'Latency'],
            },
        },
        {
            'id': 'example:j0-ex1',
            'role': 'example',
            'owner_judgment_id': 'j:0',
            'target': {'kind': 'example', 'id': 'ex:j0-1'},
            'owner': {'kind': 'judgment', 'id': 'j:0'},
            'value': {
                'id': 'ex:j0-1',
                'title': 'Concrete j:0 example illustrating verification before decode',
                'adopted_judgments': [{'judgment_id': 'j:0'}],
            },
        },
    ]

    pack_buffers = {}
    new_sec_rows = []
    nodes_by_id = {}
    for idx, row in enumerate(ordered_rows):
        obj = read_row(row)
        if row['kind'] == 'topic':
            j_node = next(n for n in obj['records'] if n['role'] == 'judgment')
            jid = j_node['value']['id']
            if jid == 'j:0':
                j_node['value']['scope'] = {
                    'statement': 'When validating external untrusted container archives before decoding frames in production pipelines.',
                }
                j_node['value']['boundaries'] = {
                    'state': 'provided',
                    'value': [{'id': 'b:j0-1', 'effect': 'must_not', 'statement': 'Never skip SHA-256 verification before CBOR decode.'}],
                }
                j_node['value']['exceptions'] = {
                    'state': 'provided',
                    'value': [{'id': 'e:j0-1', 'statement': 'Only local unit test mocks may bypass transport checks.'}],
                }
                j_node['value']['misuse'] = {
                    'state': 'provided',
                    'value': [{'id': 'm:j0-1', 'statement': 'Treating structural validity as human approval.'}],
                }
            elif jid == 'j:2':
                j_node['value']['boundaries'] = {
                    'state': 'provided',
                    'value': [{'id': 'b:j2-1', 'effect': 'must_not', 'statement': 'Never ignore conflict brakes on j:2.'}],
                }
        elif row['kind'] == 'volume':
            asset_decl = next(n for n in obj['records'] if n['role'] == 'asset_declaration')
            asset_decl['value']['scope'] = {'statement': 'Applies to container decoding and runtime admission.'}
            obj['records'].extend(extra_vol_nodes)

        if row['kind'] in ('topic', 'volume'):
            for n in obj['records']:
                nodes_by_id[n['id']] = n

        plain = _encode_cbor(obj)
        member = f'sections/pack-{idx // 8}.kdnab'
        buf = pack_buffers.setdefault(member, bytearray())
        nr = dict(row)
        nr['member'] = member
        nr['offset_bytes'] = len(buf)
        nr['pack_ordinal'] = idx
        nr['digest'] = 'sha256:' + hashlib.sha256(plain).hexdigest()
        if tier1:
            comp = _deflate_raw(plain)
            use_comp = len(comp) < len(plain)
            stored = comp if use_comp else plain
            nr['compression'] = 'deflate-raw' if use_comp else 'none'
            nr['stored_length_bytes'] = len(stored)
            nr['decoded_length_bytes'] = len(plain)
        else:
            stored = plain
            nr['length_bytes'] = len(plain)
        buf.extend(stored)
        new_sec_rows.append(nr)

    for en in extra_vol_nodes:
        ns_rows.append({'node_ref': en['id'], 'section_id': 'volume:0'})
    ns_rows.sort(key=lambda r: r['node_ref'].encode('utf-8'))

    meta = m['representation_metadata']
    for en in extra_vol_nodes:
        meta['node_order'].append(en['id'])
    # Recompute closure indices for j:0 to include shared declarations
    wv_idx = meta['node_order'].index('shared_declaration:worldview-1')
    vo_idx = meta['node_order'].index('shared_declaration:value-order-1')
    for mc in meta['mandatory_closures']:
        mc['node_indices'].extend([wv_idx, vo_idx])

    new_sec_sorted = sorted(new_sec_rows, key=lambda r: r['section_id'].encode('utf-8'))
    sec_by_id = {r['section_id']: r for r in new_sec_rows}
    for tr in topic_rows:
        sr = sec_by_id[tr['section_id']]
        tr['member'] = sr['member']
        tr['offset_bytes'] = sr['offset_bytes']
        tr['pack_ordinal'] = sr['pack_ordinal']
        tr['digest'] = sr['digest']
        if tier1:
            tr['compression'] = sr['compression']
            tr['stored_length_bytes'] = sr['stored_length_bytes']
            tr['decoded_length_bytes'] = sr['decoded_length_bytes']
        else:
            tr['length_bytes'] = sr['length_bytes']

    new_tables = []
    next_ord = len(new_sec_rows)
    for tname, rows, key_f in (
        ('sections', new_sec_sorted, 'section_id'),
        ('topics', topic_rows, 'judgment_id'),
        ('node_sections', ns_rows, 'node_ref'),
    ):
        plain = _encode_cbor(rows)
        member = f'sections/pack-{next_ord // 8}.kdnab'
        buf = pack_buffers.setdefault(member, bytearray())
        trow = {
            'table': tname,
            'part': 0,
            'section_id': f'table:{tname}:0',
            'member': member,
            'offset_bytes': len(buf),
            'rows': len(rows),
            'first_key': rows[0][key_f],
            'last_key': rows[-1][key_f],
            'pack_ordinal': next_ord,
            'digest': 'sha256:' + hashlib.sha256(plain).hexdigest(),
        }
        if tier1:
            comp = _deflate_raw(plain)
            use_comp = len(comp) < len(plain)
            stored = comp if use_comp else plain
            trow['compression'] = 'deflate-raw' if use_comp else 'none'
            trow['stored_length_bytes'] = len(stored)
            trow['decoded_length_bytes'] = len(plain)
        else:
            stored = plain
            trow['length_bytes'] = len(plain)
        buf.extend(stored)
        new_tables.append(trow)
        next_ord += 1

    from kdna._sections import _decode_representation_metadata, _stream_jcs_sha256
    decoded_meta = _decode_representation_metadata(meta)
    ir = {
        k: v
        for k, v in decoded_meta.items()
        if k not in ('node_order', 'ir_digest_claim', 'runtime_entry_names')
    }
    ir['nodes'] = [nodes_by_id[nid] for nid in decoded_meta['node_order']]
    ir['expansion_targets'] = []
    meta['ir_digest_claim'] = _stream_jcs_sha256(ir)
    m['payload']['tables'] = new_tables
    m_bytes = json.dumps(m, separators=(',', ':')).encode('utf-8')
    return _build_zip([
        ('mimetype', 0, b'application/vnd.kdna.asset'),
        ('kdna.json', 8 if tier1 else 0, m_bytes),
        *[(name, 0, bytes(pack_buffers[name])) for name in sorted(pack_buffers, key=lambda n: int(n.split('-')[1].split('.')[0]))],
    ])


class ConsumerSdk10Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-sdk10-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def test_load_path_and_bytes_and_asset_properties(self):
        rich_bytes = _build_rich_06_container(judgment_count=6, tier1=True)
        path = self.tmp / 'rich.kdna'
        path.write_bytes(rich_bytes)

        for src in (path, str(path), rich_bytes, bytearray(rich_bytes), memoryview(rich_bytes)):
            asset = load(src)
            self.assertIsInstance(asset, Asset)
            self.assertEqual(asset.asset_id, 'asset:py-synth-06')
            self.assertEqual(asset.asset_uid, 'uid:py-synth-06')
            self.assertEqual(asset.version, '1.0.0')
            self.assertEqual(asset.title, 'Python SDK Container 0.6.0 Synthetic Asset')
            self.assertEqual(asset.languages, ['en'])
            self.assertFalse(asset.protected)
            self.assertEqual(asset.judgment_ids, [f'j:{i}' for i in range(6)])
            self.assertIn('A', asset.digests)
            self.assertIn('C', asset.digests)

        # Real 0.6.0 fixture when present in checkout
        if NATIVE_TEAM_UPDATE_110.is_file():
            tu = load(NATIVE_TEAM_UPDATE_110)
            self.assertEqual(tu.asset_id, 'asset:team-update-format')
            self.assertEqual(tu.judgment_ids, ['update:order', 'update:evidence', 'update:rationale'])

        # Legacy 0.2.0 container support
        legacy = load(LEGACY_020_FIXTURE)
        self.assertEqual(legacy.format_version, '0.2.0')
        self.assertEqual(legacy.judgment_ids, ['j:0'])

        # Invalid input fails closed
        with self.assertRaises(KdnaError) as ctx:
            load(12345)
        self.assertEqual(ctx.exception.code, 'READ_INPUT_INVALID')

    def test_catalog_compact_when_cue_and_prompt_cache_tail_discipline(self):
        rich_bytes = _build_rich_06_container(judgment_count=6, tier1=True)
        asset = load(rich_bytes)

        c1 = asset.catalog(compact=True)
        c2 = asset.catalog(compact=True)

        self.assertEqual(c1['format'], COMPACT_READ_CONTRACT)
        self.assertEqual(c1['mode'], 'catalog')
        self.assertEqual(c1['precedence_notice'], REALITY_FIRST_PREAMBLE)
        self.assertEqual(c1['overview']['highest_question'], 'How should framing work?')
        self.assertEqual(c1['overview']['scope'], 'Applies to container decoding and runtime admission.')
        self.assertEqual(c1['overview']['worldview'], ['Deterministic safety brakes outweigh speed.'])
        self.assertEqual(c1['overview']['value_order'], ['Safety', 'Clarity', 'Latency'])
        self.assertEqual(len(c1['reading_sections']), 1)

        # Check all required catalog entry fields + 12-unit when cue
        j0 = next(row for row in c1['catalog'] if row['id'] == 'j:0')
        self.assertEqual(
            set(j0.keys()),
            {'id', 'focus', 'when', 'has_conflict', 'has_qualify', 'has_boundary', 'has_exception', 'has_misuse'},
        )
        self.assertTrue(j0['when'])
        self.assertLessEqual(catalog_when_total_weight(j0['when']), CATALOG_WHEN_MAX_UNITS)
        self.assertTrue(j0['has_boundary'])
        self.assertTrue(j0['has_exception'])
        self.assertTrue(j0['has_misuse'])
        self.assertFalse(j0['has_conflict'])

        j1 = next(row for row in c1['catalog'] if row['id'] == 'j:1')
        self.assertTrue(j1['has_qualify'])
        j2 = next(row for row in c1['catalog'] if row['id'] == 'j:2')
        self.assertTrue(j2['has_conflict'])
        self.assertTrue(j2['has_boundary'])

        # Bug 3A Prompt-Cache Discipline: volatile keys strictly at trailing tail!
        keys1 = list(c1.keys())
        keys2 = list(c2.keys())
        self.assertEqual(keys1[-2:], ['request_id', 'snapshot_id'])
        self.assertEqual(keys2[-2:], ['request_id', 'snapshot_id'])
        self.assertNotEqual(c1['request_id'], c2['request_id'])
        self.assertEqual(c1['snapshot_id'], c2['snapshot_id'])

        # JSON prefix before volatile keys MUST be byte-identical across calls!
        raw1 = json.dumps(c1, ensure_ascii=False, separators=(',', ':'))
        raw2 = json.dumps(c2, ensure_ascii=False, separators=(',', ':'))
        prefix1 = raw1.split(',"request_id":')[0]
        prefix2 = raw2.split(',"request_id":')[0]
        self.assertEqual(prefix1, prefix2)

        # Also test Chinese 0.5-CJK-weight 12-unit when cue extraction (<=24 CJK chars intact; >24 CJK chars truncated)
        zh_intact = '高压交谈现场需要收束杂乱思绪、事前准备时使用。'
        self.assertEqual(catalog_when_total_weight(zh_intact), 10.5)
        self.assertEqual(extract_when_cue(zh_intact), zh_intact)

        zh_cue = extract_when_cue('在生产环境发布变更并修改共享契约或权限边界之前进行高风险复核。')
        self.assertIsNotNone(zh_cue)
        self.assertLessEqual(catalog_when_total_weight(zh_cue), CATALOG_WHEN_MAX_UNITS)
        self.assertTrue(zh_cue.endswith('…'))

        # Verify F-01 / F-02 catalog_routing_summary fields and bounded asset_boundaries
        crs = c1['catalog_routing_summary']
        self.assertEqual(crs['when_cjk_char_weight'], 0.5)
        self.assertIn('selected_ids: []', crs['routing_guidance']['abstain_safety_gate'])
        self.assertEqual(crs['routing_guidance']['zero_selection_states'], ['out_of_domain', 'asset_metadata_only'])
        if 'asset_boundaries' in crs:
            self.assertLessEqual(len(crs['asset_boundaries']), 3)
            self.assertLessEqual(sum(len(s.encode('utf-8')) for s in crs['asset_boundaries']), 360)

    def test_select_r2_closure_examples_budget_and_tail_keys(self):
        rich_bytes = _build_rich_06_container(judgment_count=6, tier1=True)
        asset = load(rich_bytes)

        # Accepts single str OR iterable of str; full R2 transitive closure j:0 -> j:1 -> j:2 <-> j:3
        s1 = asset.select('j:0', compact=True, include_examples=False)
        s2 = asset.select(['j:0'], compact=True, include_examples=False)
        self.assertEqual(s1['format'], COMPACT_READ_CONTRACT)
        self.assertEqual(s1['selected_judgment_ids'], ['j:0'])
        self.assertEqual(s1['brake_judgment_ids'], ['j:1', 'j:2', 'j:3'])
        self.assertEqual(s1['closure_judgment_ids'], ['j:0', 'j:1', 'j:2', 'j:3'])
        self.assertNotIn('examples', s1)
        self.assertIn('examples', s1['omitted_fields'])

        # Trailing volatile keys & byte-identical JSON prefix
        self.assertEqual(list(s1.keys())[-2:], ['request_id', 'snapshot_id'])
        raw1 = json.dumps(s1, ensure_ascii=False, separators=(',', ':'))
        raw2 = json.dumps(s2, ensure_ascii=False, separators=(',', ':'))
        self.assertEqual(raw1.split(',"request_id":')[0], raw2.split(',"request_id":')[0])

        # include_examples=True includes selected examples
        s_ex = asset.select(['j:0'], include_examples=True)
        self.assertEqual(len(s_ex['examples']), 1)
        self.assertEqual(s_ex['examples'][0]['id'], 'ex:j0-1')
        self.assertNotIn('examples', s_ex['omitted_fields'])

        # Empty list returns clean empty selection without crashing
        s_empty = asset.select([])
        self.assertEqual(s_empty['selected_judgment_ids'], [])
        self.assertEqual(s_empty['judgments'], [])
        self.assertEqual(list(s_empty.keys())[-2:], ['request_id', 'snapshot_id'])

        # Unknown ID raises READ_SELECTION_NOT_FOUND
        with self.assertRaises(KdnaError) as ctx:
            asset.select(['j:does-not-exist'])
        self.assertEqual(ctx.exception.code, 'READ_SELECTION_NOT_FOUND')

        # max_bytes graceful safety-first degradation (dropping examples/sections while keeping conflict brakes)
        full_ex_bytes = json_utf8_bytes(s_ex)
        s_degraded = asset.select(['j:0'], include_examples=True, max_bytes=full_ex_bytes - 40)
        self.assertLessEqual(json_utf8_bytes(s_degraded), full_ex_bytes - 40)
        self.assertTrue(s_degraded['truncated'])
        self.assertEqual(list(s_degraded.keys())[-2:], ['request_id', 'snapshot_id'])
        # Tier-0 safety floor: conflict/qualify brakes & j:0 boundaries remain intact!
        self.assertIn('boundaries', s_degraded['judgments'][0]['body'])
        rel_ids = {rj['id'] for rj in s_degraded['related_judgments']}
        self.assertIn('j:2', rel_ids)
        self.assertIn('j:3', rel_ids)

        # Tiny max_bytes below Tier-0 safety floor fails closed with READ_BUDGET_INSUFFICIENT
        with self.assertRaises(KdnaError) as bctx:
            asset.select(['j:0'], max_bytes=120)
        self.assertEqual(bctx.exception.code, 'READ_BUDGET_INSUFFICIENT')

    def test_to_prompt_reality_first_toggle(self):
        asset = load(_build_rich_06_container(judgment_count=6, tier1=True))
        cat = asset.catalog()
        sel = asset.select(['j:0'], include_examples=True)

        p_cat_rf = asset.to_prompt(cat, reality_first=True)
        p_cat_no = asset.to_prompt(cat, reality_first=False)
        self.assertTrue(p_cat_rf.startswith(REALITY_FIRST_PREAMBLE))
        self.assertFalse(p_cat_no.startswith(REALITY_FIRST_PREAMBLE))
        self.assertIn('j:0', p_cat_rf)
        self.assertIn('flags: [boundary, exception, misuse]', p_cat_rf)
        # Volatile IDs do not pollute prompt output
        self.assertNotIn(cat['request_id'], p_cat_rf)

        p_sel_rf = asset.to_prompt(sel, reality_first=True)
        self.assertTrue(p_sel_rf.startswith(REALITY_FIRST_PREAMBLE))
        self.assertIn('Mandatory Brake Judgments', p_sel_rf)
        self.assertIn('Never skip SHA-256 verification', p_sel_rf)
        self.assertIn('Concrete j:0 example', p_sel_rf)

    def test_tools_schemas_and_dispatch(self):
        asset = load(_build_rich_06_container(judgment_count=6, tier1=True))

        oa = kdna.tools.get_openai_tools()
        an = kdna.tools.get_anthropic_tools()
        ol = kdna.tools.get_ollama_tools()
        self.assertEqual([t['function']['name'] for t in oa], ['kdna_catalog', 'kdna_read'])
        self.assertEqual([t['name'] for t in an], ['kdna_catalog', 'kdna_read'])
        self.assertEqual([t['function']['name'] for t in ol], ['kdna_catalog', 'kdna_read'])
        self.assertIn('input_schema', an[0])
        self.assertEqual(asset.tools('openai'), oa)
        self.assertEqual(asset.tools('anthropic'), an)
        self.assertEqual(asset.tools('ollama'), ol)

        # Positive dispatch (dict, JSON str, None)
        cat_res = kdna.tools.dispatch_tool_call(asset, 'kdna_catalog', None)
        self.assertEqual(cat_res['mode'], 'catalog')
        self.assertEqual(list(cat_res.keys())[-2:], ['request_id', 'snapshot_id'])

        cat_prompt_res = kdna.tools.dispatch_tool_call(asset, 'kdna_catalog', '{"include_prompt": true}')
        self.assertIn('prompt', cat_prompt_res)
        self.assertTrue(cat_prompt_res['prompt'].startswith(REALITY_FIRST_PREAMBLE))
        self.assertEqual(list(cat_prompt_res.keys())[-2:], ['request_id', 'snapshot_id'])

        read_res = kdna.tools.dispatch_tool_call(
            asset,
            'kdna_read',
            json.dumps({'judgment_ids': ['j:0'], 'include_examples': True, 'as_prompt': True}),
        )
        self.assertEqual(read_res['selected_judgment_ids'], ['j:0'])
        self.assertEqual(read_res['brake_judgment_ids'], ['j:1', 'j:2', 'j:3'])
        self.assertIn('prompt', read_res)
        self.assertEqual(list(read_res.keys())[-2:], ['request_id', 'snapshot_id'])

        # Negative dispatch: unknown tool, malformed JSON, missing required field, unknown argument
        with self.assertRaises(KdnaError) as ctx:
            kdna.tools.dispatch_tool_call(asset, 'kdna_delete', {})
        self.assertEqual(ctx.exception.code, 'TOOL_UNKNOWN')
        for bad_args in ('{bad json', '[]', {}, {'judgment_ids': 'j:0'}, {'judgment_ids': ['j:0'], 'evil': 1}):
            with self.subTest(bad_args=bad_args):
                with self.assertRaises(KdnaError) as actx:
                    kdna.tools.dispatch_tool_call(asset, 'kdna_read', bad_args)
                self.assertEqual(actx.exception.code, 'TOOL_ARGUMENTS_INVALID')

    def test_pull_inprocess_manifest_sidecar_streaming_cap_and_safety(self):
        import io
        import urllib.error
        import urllib.request
        from unittest import mock

        asset_bytes = _build_rich_06_container(judgment_count=4, tier1=True)
        good_sha = hashlib.sha256(asset_bytes).hexdigest()
        oversized_bytes = b'Z' * (16 * 1024 * 1024 + 1024)
        oversized_sha = hashlib.sha256(oversized_bytes).hexdigest()

        routes = {
            'https://dl.aikdna.com/exemplars/latest.json': (
                200,
                {'Content-Type': 'application/json'},
                json.dumps({
                    'exemplars': {
                        'demo-manifest': {
                            'editions': {
                                'en': {
                                    'file_name': 'demo.en.kdna',
                                    'url': 'demo.en.kdna',
                                    'sha256': good_sha,
                                }
                            }
                        }
                    }
                }).encode('utf-8'),
            ),
            'https://dl.aikdna.com/exemplars/demo.en.kdna': (200, {'Content-Length': str(len(asset_bytes))}, asset_bytes),
            'https://dl.aikdna.com/exemplars/demo.en.kdna.sha256': (200, {}, f'{good_sha}  demo.en.kdna\n'.encode('utf-8')),
            'https://dl.aikdna.com/exemplars/sums-item.en.kdna': (200, {}, asset_bytes),
            'https://dl.aikdna.com/exemplars/SHA256SUMS': (200, {}, f'{good_sha}  sums-item.en.kdna\n'.encode('utf-8')),
            'https://dl.aikdna.com/exemplars/no-checksum.en.kdna': (200, {}, asset_bytes),
            'https://dl.aikdna.com/exemplars/huge.en.kdna': (200, {}, oversized_bytes),
        }

        import email.message

        class _MockHttpsHandler(urllib.request.HTTPSHandler):
            handler_order = 100

            def https_open(self, req):
                entry = routes.get(req.full_url)
                if entry is None:
                    raise urllib.error.HTTPError(req.full_url, 404, 'Not Found', email.message.Message(), io.BytesIO(b''))
                code, hdrs, body = entry
                msg_hdrs = email.message.Message()
                for k, v in hdrs.items():
                    msg_hdrs[k] = v
                if code in (301, 302, 303, 307, 308):
                    return self.parent.error('https', req, io.BytesIO(b''), code, 'Redirect', msg_hdrs)
                resp = urllib.response.addinfourl(io.BytesIO(body), msg_hdrs, req.full_url, code)
                resp.msg = 'OK'
                return resp

        routes['https://dl.aikdna.com/exemplars/evil-redir.en.kdna'] = (
            302,
            {'Location': 'http://evil.example/evil.kdna'},
            b'',
        )

        def fake_opener(_url=None):
            return urllib.request.build_opener(
                urllib.request.ProxyHandler({}),
                kdna._pull._SafeRedirectHandler(),
                _MockHttpsHandler(),
            )

        with mock.patch.object(kdna._pull, '_build_opener', side_effect=fake_opener):
            # 1. Manifest pull + load
            out_m = pull('demo-manifest', lang='en', dest=self.tmp / 'inproc-manifest.kdna')
            self.assertEqual(out_m.read_bytes(), asset_bytes)
            self.assertEqual(load(out_m).asset_id, 'asset:py-synth-06')

            # 2. Sidecar .sha256 pull into directory
            out_s = pull('demo', lang='en', dest=self.tmp / 'inproc-dir')
            self.assertEqual(out_s.name, 'demo.en.kdna')
            self.assertEqual(out_s.read_bytes(), asset_bytes)

            # 3. SHA256SUMS pull
            out_sums = pull('sums-item', lang='en', dest=self.tmp / 'inproc-sums.kdna')
            self.assertEqual(out_sums.read_bytes(), asset_bytes)

            # 4. SHA-256 mismatch fails closed & leaves zero file at dest
            bad_dest = self.tmp / 'inproc-bad.kdna'
            with self.assertRaises(KdnaError) as mctx:
                pull('demo', lang='en', dest=bad_dest, expected_sha256='0' * 64)
            self.assertEqual(mctx.exception.code, 'PULL_DIGEST_MISMATCH')
            self.assertFalse(bad_dest.exists())

            # 5. Missing digest fails closed
            nodig_dest = self.tmp / 'inproc-nodig.kdna'
            with self.assertRaises(KdnaError) as dctx:
                pull('no-checksum', lang='en', dest=nodig_dest)
            self.assertEqual(dctx.exception.code, 'PULL_DIGEST_MISSING')
            self.assertFalse(nodig_dest.exists())

            # 6. Streaming > 16 MiB cap aborts fail-closed without leaving partial file
            huge_dest = self.tmp / 'inproc-huge.kdna'
            with self.assertRaises(KdnaError) as hctx:
                pull('huge', lang='en', dest=huge_dest, expected_sha256=oversized_sha)
            self.assertEqual(hctx.exception.code, 'PULL_SIZE_EXCEEDED')
            self.assertFalse(huge_dest.exists())

            # 6b. Redirect to unsafe plain HTTP host fails closed
            redir_dest = self.tmp / 'inproc-redir.kdna'
            with self.assertRaises(KdnaError) as rctx:
                pull('evil-redir', lang='en', dest=redir_dest, expected_sha256=good_sha)
            self.assertEqual(rctx.exception.code, 'PULL_URL_UNSAFE')
            self.assertFalse(redir_dest.exists())

        # 7. Slug traversal, invalid lang, and unsafe URL schemes rejected before network
        for bad_slug in ('../etc/passwd', 'a/b/c', '/abs', 'bad\\slug', 'bad\x00slug', ''):
            with self.subTest(bad_slug=bad_slug):
                with self.assertRaises(KdnaError) as sctx:
                    pull(bad_slug)
                self.assertEqual(sctx.exception.code, 'PULL_INVALID_SLUG')

        with self.assertRaises(KdnaError) as lctx:
            pull('demo', lang='../en')
        self.assertEqual(lctx.exception.code, 'PULL_INVALID_LANG')

        for bad_url in ('file:///etc/passwd', 'ftp://example.com/x', 'http://example.com/exemplars'):
            with self.subTest(bad_url=bad_url):
                with self.assertRaises(KdnaError) as uctx:
                    pull('demo', base_url=bad_url, expected_sha256=good_sha)
                self.assertEqual(uctx.exception.code, 'PULL_URL_UNSAFE')

    def test_pull_loopback_sha256_failclosed_and_safety(self):
        import socket

        serve_dir = self.tmp / 'www'
        serve_dir.mkdir()
        asset_bytes = _build_rich_06_container(judgment_count=4, tier1=True)
        good_sha = hashlib.sha256(asset_bytes).hexdigest()

        (serve_dir / 'demo.en.kdna').write_bytes(asset_bytes)
        (serve_dir / 'demo.en.kdna.sha256').write_text(f'{good_sha}  demo.en.kdna\n', encoding='utf-8')
        (serve_dir / 'no-checksum.en.kdna').write_bytes(asset_bytes)
        (serve_dir / 'latest.json').write_text(
            json.dumps({
                'exemplars': {
                    'demo-manifest': {
                        'editions': {
                            'en': {
                                'file_name': 'demo.en.kdna',
                                'url': 'demo.en.kdna',
                                'sha256': good_sha,
                            }
                        }
                    }
                }
            }),
            encoding='utf-8',
        )

        class _QuietHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(serve_dir), **kwargs)

            def log_message(self, format, *args):
                pass

        try:
            server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), _QuietHandler)
        except PermissionError:
            self.skipTest('Local loopback socket bind is blocked by sandbox policy')
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (server.shutdown(), server.server_close()))

        # Probe loopback socket connectivity (blocked inside Seatbelt no-network sandboxes)
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=2):
                pass
        except PermissionError:
            self.skipTest('Local loopback TCP connect is blocked by sandbox policy')

        base = f'http://127.0.0.1:{port}'

        # 1. Positive pull via sidecar .sha256
        out1 = pull('demo', lang='en', dest=self.tmp / 'out1', base_url=base)
        self.assertTrue(out1.is_file())
        self.assertEqual(out1.read_bytes(), asset_bytes)
        loaded = load(out1)
        self.assertEqual(loaded.asset_id, 'asset:py-synth-06')

        # 2. Positive pull via latest.json manifest
        out2 = pull('demo-manifest', lang='en', dest=self.tmp / 'out2.kdna', base_url=base)
        self.assertEqual(out2, self.tmp / 'out2.kdna')
        self.assertEqual(out2.read_bytes(), asset_bytes)

        # 3. SHA-256 mismatch fails closed and leaves zero partial/tampered file at dest!
        tampered_dest = self.tmp / 'tampered.kdna'
        with self.assertRaises(KdnaError) as mctx:
            pull('demo', lang='en', dest=tampered_dest, base_url=base, expected_sha256='0' * 64)
        self.assertEqual(mctx.exception.code, 'PULL_DIGEST_MISMATCH')
        self.assertFalse(tampered_dest.exists())

        # 4. Missing digest fails closed
        missing_dest = self.tmp / 'missing-sha.kdna'
        with self.assertRaises(KdnaError) as dctx:
            pull('no-checksum', lang='en', dest=missing_dest, base_url=base)
        self.assertEqual(dctx.exception.code, 'PULL_DIGEST_MISSING')
        self.assertFalse(missing_dest.exists())

    def test_cli_bridge_create_lint_diff_shell_false_and_json(self):
        # Controlled Python mock CLI script proving shell=False (metacharacters stay literal!) & JSON parsing
        mock_cli = self.tmp / 'mock_kdna_cli.py'
        mock_cli.write_text(
            'import json, sys\n'
            'args = sys.argv[1:]\n'
            'if "--fail" in args:\n'
            '    sys.stderr.write("simulated lint error\\n")\n'
            '    print(json.dumps({"ok": False, "errors": 1, "argv": args}))\n'
            '    sys.exit(1)\n'
            'print(json.dumps({"ok": True, "command": args[0], "argv": args}))\n',
            encoding='utf-8',
        )
        cli_cmd = [sys.executable, str(mock_cli)]

        res_create = kdna.cli.create('draft.json', 'out.kdna', compression='rfc0024-tier1', cli_bin=cli_cmd)
        self.assertTrue(res_create['ok'])
        self.assertEqual(res_create['data']['command'], 'create')
        self.assertIn('--draft', res_create['data']['argv'])
        self.assertIn('rfc0024-tier1', res_create['data']['argv'])

        # Shell metacharacters must NOT be interpreted by a shell
        evil_name = 'asset;echo_pwned.kdna'
        res_lint = kdna.cli.lint(evil_name, format_only=True, cli_bin=cli_cmd)
        self.assertTrue(res_lint['ok'])
        self.assertIn(evil_name, res_lint['data']['argv'])
        self.assertIn('--format-only', res_lint['data']['argv'])

        res_diff = kdna.cli.diff('left.kdna', 'right.kdna', verbose=True, cli_bin=cli_cmd)
        self.assertTrue(res_diff['ok'])
        self.assertEqual(res_diff['data']['command'], 'diff')
        self.assertIn('--verbose', res_diff['data']['argv'])

        # Non-zero exit with check=False returns structured JSON; check=True raises KdnaCliError
        res_fail = kdna.cli.lint('bad.kdna', extra_args=['--fail'], cli_bin=cli_cmd, check=False)
        self.assertFalse(res_fail['ok'])
        self.assertEqual(res_fail['returncode'], 1)
        self.assertEqual(res_fail['data']['errors'], 1)

        with self.assertRaises(KdnaCliError) as cctx:
            kdna.cli.lint('bad.kdna', extra_args=['--fail'], cli_bin=cli_cmd, check=True)
        self.assertEqual(cctx.exception.code, 'CLI_EXECUTION_FAILED')
        self.assertEqual(cctx.exception.returncode, 1)
        self.assertEqual(cctx.exception.data['errors'], 1)

        # Missing binary raises CLI_NOT_FOUND
        with self.assertRaises(KdnaCliError) as mctx:
            kdna.cli.lint('a.kdna', cli_bin='/nonexistent/kdna-binary-xyz')
        self.assertEqual(mctx.exception.code, 'CLI_NOT_FOUND')

        # Real external kdna binary integration when present on host
        real_kdna = shutil.which('kdna') or ('/opt/homebrew/bin/kdna' if Path('/opt/homebrew/bin/kdna').is_file() else None)
        if real_kdna and NATIVE_TEAM_UPDATE_110.is_file():
            real_lint = kdna.cli.lint(NATIVE_TEAM_UPDATE_110, format_only=True, cli_bin=real_kdna, check=False)
            self.assertEqual(real_lint['returncode'], 0)
            self.assertIsInstance(real_lint['data'], dict)
            tu_100 = NATIVE_TEAM_UPDATE_110.parent / 'team-update-1.0.0.kdna'
            if tu_100.is_file():
                real_diff = kdna.cli.diff(tu_100, NATIVE_TEAM_UPDATE_110, cli_bin=real_kdna)
                self.assertTrue(real_diff['ok'])
                self.assertIsInstance(real_diff['data'], dict)

    def test_option_c_plus_scale_limits_200j_and_16mib_compressed_cap(self):
        # 1. Constants parity
        self.assertEqual(MAX_COLLECTION_ITEMS, 100000)
        self.assertEqual(MAX_TOTAL_ITEMS, 1_000_000)
        self.assertEqual(SECTION_LIMITS['total'], 64 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['compressed_container'], 16 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['entry'], 16 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['container'], 25 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['ratio'], 100)
        self.assertEqual(MAX_COMPONENTS_PER_PAYLOAD, 4096)
        # Contract definition & digest D remain unmutated!
        self.assertEqual(COMPONENT_CONTRACT_LIMITS['components_per_payload'], 256)
        self.assertEqual(component_semantics_contract()['definition_digest'], COMPONENT_DEF_DIGEST)

        # 2. 200-judgment Container 0.6.0 Tier-1 loads, catalogs, and selects cleanly
        raw_200, _, _ = _build_synthetic_06_container(judgment_count=200, tier1=True)
        asset_200 = load(raw_200)
        self.assertEqual(len(asset_200.judgment_ids), 200)
        cat_200 = asset_200.catalog()
        self.assertEqual(len(cat_200['catalog']), 200)
        sel_200 = asset_200.select(['j:0'])
        self.assertEqual(sel_200['closure_judgment_ids'], ['j:0', 'j:1', 'j:2', 'j:3'])

        # 3. Compressed container > 16 MiB (even if <= 25 MiB) fails closed!
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=3, tier1=True)
        specs = _unpack_zip_specs(tier1_bytes)
        # Add two 8.5 MiB stored attachments (~17 MiB total > 16 MiB compressed_container cap, <= 25 MiB container cap)
        pad = os.urandom(8 * 1024 * 1024 + 512 * 1024)
        specs.append(['attachments/pad1.bin', 0, pad, pad, 0o100644])
        specs.append(['attachments/pad2.bin', 0, pad, pad, 0o100644])
        over_16_compressed = _build_zip(specs)
        self.assertGreater(len(over_16_compressed), 16 * 1024 * 1024)
        self.assertLessEqual(len(over_16_compressed), 25 * 1024 * 1024)
        with self.assertRaises(KdnaError) as octx:
            load(over_16_compressed)
        self.assertEqual(octx.exception.code, 'READ_CORE_INVALID')

    def test_f10_multi_asset_catalog_prefix_cache_and_concurrency(self):
        from concurrent.futures import ThreadPoolExecutor

        from kdna import MULTI_CATALOG_CONTRACT, read_multi_catalog
        from kdna._compact import MULTI_ASSET_SAFETY_GATE, render_prompt

        def shared_prefix_bytes(a_str, b_str):
            ba = a_str.encode('utf-8')
            bb = b_str.encode('utf-8')
            limit = min(len(ba), len(bb))
            idx = 0
            while idx < limit and ba[idx] == bb[idx]:
                idx += 1
            return idx

        raw_a, _, _ = _build_synthetic_06_container(judgment_count=44, tier1=True)
        raw_b, _, _ = _build_synthetic_06_container(judgment_count=34, tier1=True)
        raw_c, _, _ = _build_synthetic_06_container(judgment_count=22, tier1=True)
        sources = [raw_a, raw_b, raw_c]

        # 1. Unified multi-asset catalog across 2 turns
        m1 = read_multi_catalog(sources, compact=True)
        m2 = read_multi_catalog(sources, compact=True)
        s1 = json.dumps(m1, ensure_ascii=False, separators=(',', ':'))
        s2 = json.dumps(m2, ensure_ascii=False, separators=(',', ':'))

        self.assertEqual(m1['multi_asset'], MULTI_CATALOG_CONTRACT)
        self.assertEqual(m1['asset_count'], 3)
        self.assertEqual(m1['routing_summary']['counts']['judgments'], 100)
        self.assertEqual(
            m1['routing_summary']['routing_guidance']['multi_asset_safety_gate'],
            MULTI_ASSET_SAFETY_GATE,
        )
        self.assertEqual(list(m1.keys())[-2:], ['request_id', 'snapshot_ids'])
        self.assertEqual(len(m1['snapshot_ids']), 3)
        self.assertNotEqual(m1['request_id'], m2['request_id'])
        for entry in m1['assets']:
            self.assertNotIn('request_id', entry)
            self.assertNotIn('snapshot_id', entry)
            self.assertNotIn('precedence_notice', entry)

        prefix = shared_prefix_bytes(s1, s2)
        total = len(s1.encode('utf-8'))
        ratio = prefix / total
        self.assertGreaterEqual(ratio, 0.99, f'Expected >=99% shared prefix, got {ratio:.4%} ({prefix}/{total})')

        # 2. Negative control: naive concatenation of 3 separate Asset.catalog() calls collapses < 50%
        naive1 = '\n'.join(
            json.dumps(load(src).catalog(compact=True), ensure_ascii=False, separators=(',', ':'))
            for src in sources
        )
        naive2 = '\n'.join(
            json.dumps(load(src).catalog(compact=True), ensure_ascii=False, separators=(',', ':'))
            for src in sources
        )
        naive_ratio = shared_prefix_bytes(naive1, naive2) / len(naive1.encode('utf-8'))
        self.assertLess(naive_ratio, 0.50, f'Expected naive concat < 50%, got {naive_ratio:.4%}')

        # 3. render_prompt supports multi-asset catalog dicts cleanly (including routing gate & artifact_digest)
        prompt_text = render_prompt(m1)
        self.assertIn('--- Asset 1 ---', prompt_text)
        self.assertIn('--- Asset 3 ---', prompt_text)
        self.assertIn('Multi-Asset Routing Gate:', prompt_text)
        self.assertIn(MULTI_ASSET_SAFETY_GATE, prompt_text)
        self.assertIn('Artifact Digest: sha256:', prompt_text)

        # 4. 16-way concurrent read stress test (zero errors, zero cross-bleed, >=99% prefix)
        with ThreadPoolExecutor(max_workers=16) as pool:
            futs = [pool.submit(read_multi_catalog, sources, compact=True) for _ in range(16)]
            results = [f.result() for f in futs]
        req_ids = set()
        for res in results:
            req_ids.add(res['request_id'])
            self.assertEqual(res['asset_count'], 3)
            self.assertEqual([len(a['catalog']) for a in res['assets']], [44, 34, 22])
            s_cur = json.dumps(res, ensure_ascii=False, separators=(',', ':'))
            self.assertGreaterEqual(shared_prefix_bytes(s1, s_cur) / total, 0.99)
        self.assertEqual(len(req_ids), 16)

        # 5. P0-5 compact=False, order='deterministic', passwords, Path inputs, and zero host absolute path leak
        from kdna._compact import FULL_READ_CONTRACT

        dir_one = self.tmp / 'tenant_alpha'
        dir_two = self.tmp / 'tenant_beta'
        dir_one.mkdir()
        dir_two.mkdir()
        path_a = dir_one / 'shared-name.kdna'
        path_b = dir_two / 'shared-name.kdna'
        path_c = dir_one / 'unique-gamma.kdna'
        path_a.write_bytes(raw_a)
        path_b.write_bytes(raw_b)
        path_c.write_bytes(raw_c)

        m_full = read_multi_catalog(
            [path_a, path_b, path_c],
            compact=False,
            order='deterministic',
            passwords=[None, None, None],
        )
        self.assertEqual(m_full['format'], FULL_READ_CONTRACT)
        for entry in m_full['assets']:
            self.assertEqual(entry['format'], FULL_READ_CONTRACT)
            self.assertNotIn(str(self.tmp), entry['file'], 'absolute host temp directory must never leak into file label')
            self.assertFalse(os.path.isabs(entry['file']), f"file label must not be absolute: {entry['file']}")
        labels = sorted(entry['file'] for entry in m_full['assets'])
        self.assertEqual(labels, ['tenant_alpha/shared-name.kdna', 'tenant_beta/shared-name.kdna', 'unique-gamma.kdna'])

        # Deterministic ordering sorts stably by (asset_id, version, digest, file)
        m_full_rev = read_multi_catalog([path_c, path_b, path_a], compact=False, order='deterministic')
        self.assertEqual(
            [e['artifact_digest'] for e in m_full['assets']],
            [e['artifact_digest'] for e in m_full_rev['assets']],
        )

        # Mismatched passwords sequence length fails closed
        with self.assertRaises(KdnaError) as pw_ctx:
            read_multi_catalog([path_a, path_b], passwords=[None])
        self.assertEqual(pw_ctx.exception.code, 'READ_INPUT_INVALID')

        # 6. P0-A direct compose_multi_asset_catalog sanitization (duplicate identical paths keep plain basename;
        #    cross-username / ~/ / /var/folders collisions NEVER leak OS usernames or temp roots) + __all__ exports
        from kdna import _compact as compact_mod
        from kdna._compact import compose_multi_asset_catalog, safe_display_file_labels

        for sym in ('MULTI_CATALOG_CONTRACT', 'MULTI_ASSET_SAFETY_GATE', 'compose_multi_asset_catalog', 'safe_display_file_labels'):
            self.assertIn(sym, compact_mod.__all__)

        base_cat = load(raw_c).catalog(compact=True)
        direct_composed = compose_multi_asset_catalog([
            {**base_cat, 'file': '/Users/alice/foo.kdna'},
            {**base_cat, 'file': '/Users/bob/foo.kdna'},
            {**base_cat, 'file': '/Users/alice/proj/dup.kdna'},
            {**base_cat, 'file': '/Users/alice/proj/dup.kdna'},
            {**base_cat, 'file': '~/shallow.kdna'},
            {**base_cat, 'file': '/private/var/folders/xx/yy/T/shallow.kdna'},
        ])
        self.assertEqual(
            [a['file'] for a in direct_composed['assets']],
            ['foo.kdna#1', 'foo.kdna#2', 'dup.kdna', 'dup.kdna', 'shallow.kdna#1', 'shallow.kdna#2'],
        )
        direct_json = json.dumps(direct_composed, ensure_ascii=False)
        for forbidden in ('alice', 'bob', '/Users/', '/var/folders', '~/'):
            self.assertNotIn(forbidden, direct_json)
        self.assertEqual(
            safe_display_file_labels(['/home/carol/sub/x.kdna', '/home/carol/sub/x.kdna']),
            ['x.kdna', 'x.kdna'],
        )


if __name__ == '__main__':
    unittest.main()
