"""Compact projection (`kdna.read.compact/1.2.0`), 12-unit `when` cues, and prompt rendering.

Pure Python standard library only. Enforces:
- 12-weighted-unit `when` cue matching `schema/quality-contract.json` & JS `compact-view.js`
- Bug 3A Prompt-Cache Discipline: volatile keys (`request_id`, `snapshot_id`) pinned strictly
  to the trailing tail of every returned dict so JSON prefixes stay byte-identical across calls
- RFC-0005 safety-first `max_bytes` budget enforcement (fail-closed `READ_BUDGET_INSUFFICIENT`
  if even the mandatory safety floor exceeds `max_bytes`)
"""
import copy
import json
import re
import unicodedata

from ._sections import REALITY_FIRST_PREAMBLE, _fail, _is_nonempty_str, _relationship_kind_term

COMPACT_READ_CONTRACT = 'kdna.read.compact/1.2.0'
FULL_READ_CONTRACT = 'kdna.read.full/1.0.0'
MULTI_CATALOG_CONTRACT = 'kdna.read.multi-catalog/1'
CATALOG_WHEN_MAX_UNITS = 12
CATALOG_WHEN_CJK_WEIGHT = 0.5
MULTI_ASSET_SAFETY_GATE = (
    "Before returning selected_ids: [] across bound assets, scan every asset's catalog[] and "
    'catalog_routing_summary.asset_boundaries for safety, boundary, refusal, stop, or '
    'circuit-breaker entries; route any triggered safety entry by '
    '(asset_id, judgment_id) — plus artifact_digest when multiple bound assets share '
    'the same asset_id — instead of returning [].'
)
CATALOG_ROUTING_GUIDANCE = {
    'abstain_safety_gate': (
        'Before returning selected_ids: [], scan catalog[] for safety, boundary, refusal, stop, '
        'or circuit-breaker entries; route any triggered safety entry instead of returning [].'
    ),
    'zero_selection_states': ['out_of_domain', 'asset_metadata_only'],
}
_VOLATILE_TAIL_KEYS = ('request_id', 'snapshot_id', 'snapshot_ids')
CATALOG_ASSET_BOUNDARIES_MAX_ITEMS = 3
CATALOG_ASSET_BOUNDARIES_MAX_BYTES = 360

_PUNCT_CHARS = frozenset('；。！？;,.—–、，:!?')
_OPEN_BRACKETS = frozenset('“‘「『《（([')
_DANGLING_ZH_CHARS = frozenset('的或与及并是在向对为')
_DANGLING_EN_WORDS = frozenset((
    'of', 'to', 'for', 'with', 'and', 'or', 'in', 'on', 'at', 'by', 'from', 'as',
    'a', 'an', 'the', 'into', 'onto', 'about', 'without', 'under', 'over',
    'between', 'through', 'across', 'that', 'which', 'when', 'while', 'if',
    'is', 'are', 'was', 'were', 'be', 'not', 'nor', 'but', 'so', 'than',
    'per', 'via', 'after', 'before', 'during', 'within', 'against',
    'whether', 'whose', 'who', 'whom', 'where', 'how', 'why', 'what',
    'your', 'their', 'our', 'its', 'my', 'his', 'her', 'this', 'these', 'those', 'such',
    'both', 'either', 'neither', 'can', 'could', 'will', 'would', 'shall', 'should',
    'may', 'might', 'must', 'do', 'does', 'did', 'has', 'have', 'had', 'been', 'being',
))
_OPEN_TO_CLOSE = {
    '“': '”',
    '‘': '’',
    '「': '」',
    '『': '』',
    '《': '》',
    '（': '）',
    '(': ')',
    '[': ']',
}
_ASYM_CLOSE = frozenset(_OPEN_TO_CLOSE.values())
_CLAUSE_SPLIT_RE = re.compile(r'(?<=[；。！？;—–、，])|(?<=[.,:])(?=\s|$)')
_TOKEN_RE = re.compile(
    r"[A-Za-z0-9]+(?:[._\-'’][A-Za-z0-9]+)*"
    r"|[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]"
    r"|\s+"
    r"|.",
    re.DOTALL,
)
_CORE_REL_DEFAULTS = {
    'conflict': {'direction': 'undirected', 'operator': 'conflicts_with', 'effect': 'preserves_disagreement'},
    'qualify': {'direction': 'directed', 'operator': 'qualifies', 'effect': 'limits_interpretation'},
    'support': {'direction': 'directed', 'operator': 'supports', 'effect': 'offers_support'},
    'complement': {'direction': 'directed', 'operator': 'complements', 'effect': 'adds_perspective'},
}


def _is_cjk_char(ch):
    code = ord(ch)
    return (
        0x3040 <= code <= 0x30FF
        or 0x3400 <= code <= 0x4DBF
        or 0x4E00 <= code <= 0x9FFF
        or 0xF900 <= code <= 0xFAFF
        or 0xAC00 <= code <= 0xD7AF
        or 0x20000 <= code <= 0x2EBEF
    )


def _has_cjk(text):
    return any(_is_cjk_char(ch) for ch in text)


def _is_ascii_alnum(ch):
    return len(ch) == 1 and (('0' <= ch <= '9') or ('A' <= ch <= 'Z') or ('a' <= ch <= 'z'))


def _is_catalog_punct_or_ws(ch):
    return ch in _PUNCT_CHARS or ch.isspace() or ch == '-'


def _strip_trailing_punct(text):
    end = len(text)
    while end > 0 and _is_catalog_punct_or_ws(text[end - 1]):
        end -= 1
    return text[:end]


def catalog_when_total_weight(text):
    """Weighted unit counter aligned with `schema/quality-contract.json` and JS `util.js`.

    Counts each CJK character as 0.5 unit (`CATALOG_WHEN_CJK_WEIGHT`), each non-CJK
    non-ASCII letter/number as 1 unit, and each contiguous ASCII word token (including
    internal `[._-'’]`) as 1 unit; excludes punctuation and whitespace.
    """
    normalized = unicodedata.normalize('NFC', str(text or ''))
    units = 0.0
    in_ascii_word = False
    n = len(normalized)
    for i, ch in enumerate(normalized):
        cat = unicodedata.category(ch)
        if cat[0] in ('Z', 'C', 'P', 'S'):
            if in_ascii_word and ch in ('.', '_', '-', "'", '’'):
                nxt = normalized[i + 1] if i + 1 < n else ''
                if not _is_ascii_alnum(nxt):
                    in_ascii_word = False
            else:
                in_ascii_word = False
            continue
        if cat[0] == 'M':
            continue
        if _is_ascii_alnum(ch):
            if not in_ascii_word:
                units += 1.0
                in_ascii_word = True
            continue
        if _is_cjk_char(ch):
            in_ascii_word = False
            units += CATALOG_WHEN_CJK_WEIGHT
            continue
        if cat[0] in ('L', 'N'):
            in_ascii_word = False
            units += 1.0
            continue
        in_ascii_word = False
    return int(units) if units.is_integer() else units


def _tokenize_catalog_when(text):
    raw = _TOKEN_RE.findall(text)
    merged = []
    i = 0
    n = len(raw)
    while i < n:
        cur = raw[i]
        if cur == '.' and i + 1 < n and raw[i + 1] and _is_ascii_alnum(raw[i + 1][0]):
            prev = merged[-1] if merged else ''
            prev_last = prev[-1] if prev else ''
            if not prev or prev_last.isspace() or prev_last in _OPEN_BRACKETS or prev_last in ('"', "'"):
                merged.append(cur + raw[i + 1])
                i += 2
                continue
        if (
            merged
            and cur in ('-', '_', '.', "'", '’')
            and i + 1 < n
            and merged[-1]
            and _is_ascii_alnum(merged[-1][-1])
            and raw[i + 1]
            and _is_ascii_alnum(raw[i + 1][0])
        ):
            merged[-1] += cur + raw[i + 1]
            i += 2
            continue
        merged.append(cur)
        i += 1
    return merged


def _count_single_ascii_quotes(text):
    count = 0
    n = len(text)
    for i, ch in enumerate(text):
        if ch != "'":
            continue
        prev = text[i - 1] if i > 0 else ''
        nxt = text[i + 1] if i + 1 < n else ''
        if _is_ascii_alnum(prev) and _is_ascii_alnum(nxt):
            continue
        if count % 2 == 0 and _is_ascii_alnum(prev) and (not nxt or nxt.isspace() or nxt in _PUNCT_CHARS):
            continue
        count += 1
    return count


def _is_trailing_punct_or_open(tok, prefix_text):
    if not tok:
        return False
    if tok == '"':
        return (prefix_text.count('"') % 2) == 1
    if tok == "'":
        return (_count_single_ascii_quotes(prefix_text) % 2) == 1
    return all(_is_catalog_punct_or_ws(ch) or ch in _OPEN_BRACKETS for ch in tok)


def _is_dangling_word(tok, is_cjk):
    if is_cjk and tok in _DANGLING_ZH_CHARS:
        return True
    if tok.isascii() and tok.isalpha() and tok.lower() in _DANGLING_EN_WORDS:
        return True
    return False


def _strip_catalog_when_tail(text, is_cjk, max_units=CATALOG_WHEN_MAX_UNITS):
    base = _strip_trailing_punct(text).strip()
    if not base:
        return ''
    tokens = _tokenize_catalog_when(base)
    min_floor = min(3, max(1.5, max_units * 0.25)) if is_cjk else min(3, max(2, int(max_units * 0.25)))
    end = len(tokens)
    weight = catalog_when_total_weight(base)
    while end > 0:
        tok = tokens[end - 1]
        current = ''.join(tokens[:end])
        is_po = _is_trailing_punct_or_open(tok, current)
        is_dw = (not is_po) and _is_dangling_word(tok, is_cjk)
        if not is_po and not is_dw:
            break
        tok_weight = 0 if is_po else catalog_when_total_weight(tok)
        if is_dw and weight - tok_weight < min_floor:
            break
        weight -= tok_weight
        end -= 1
    return ''.join(tokens[:end]).strip()


def _strip_trailing_open_delimiters(text):
    out = text.rstrip()
    while out:
        last = out[-1]
        if last in _OPEN_BRACKETS:
            out = out[:-1].rstrip()
            continue
        if last == '"' and (out.count('"') % 2) == 1:
            out = out[:-1].rstrip()
            continue
        if last == "'" and (_count_single_ascii_quotes(out) % 2) == 1:
            out = out[:-1].rstrip()
            continue
        break
    return out


def _balance_truncated_quotes(text):
    out = _strip_trailing_open_delimiters(text).strip()
    stack = []
    n = len(out)
    for i, ch in enumerate(out):
        prev = out[i - 1] if i > 0 else ''
        nxt = out[i + 1] if i + 1 < n else ''
        if ch in _OPEN_TO_CLOSE:
            stack.append(_OPEN_TO_CLOSE[ch])
        elif ch == '’':
            if _is_ascii_alnum(prev) and _is_ascii_alnum(nxt):
                continue
            if '’' in stack:
                idx = len(stack) - 1 - stack[::-1].index('’')
                stack.pop(idx)
        elif ch in _ASYM_CLOSE:
            if ch in stack:
                idx = len(stack) - 1 - stack[::-1].index(ch)
                stack.pop(idx)
        elif ch == '"':
            if '"' in stack:
                idx = len(stack) - 1 - stack[::-1].index('"')
                stack.pop(idx)
            else:
                stack.append('"')
        elif ch == "'":
            if _is_ascii_alnum(prev) and _is_ascii_alnum(nxt):
                continue
            if "'" not in stack and _is_ascii_alnum(prev) and (not nxt or nxt.isspace() or nxt in _PUNCT_CHARS):
                continue
            if "'" in stack:
                idx = len(stack) - 1 - stack[::-1].index("'")
                stack.pop(idx)
            else:
                stack.append("'")
    while stack:
        out += stack.pop()
    return out


def extract_when_cue(scope_statement, max_units=CATALOG_WHEN_MAX_UNITS, focus=None):
    """Extract a 12-weighted-unit routing cue (`when`) from `scope.statement`."""
    if not _is_nonempty_str(scope_statement):
        return None
    clean = re.sub(r'\s+', ' ', scope_statement).strip()
    if not clean:
        return None
    if _is_nonempty_str(focus) and clean == re.sub(r'\s+', ' ', focus).strip():
        return None
    total_weight = catalog_when_total_weight(clean)
    if total_weight == 0:
        return None
    if total_weight <= max_units:
        return clean

    is_cjk = _has_cjk(clean)
    clauses = _CLAUSE_SPLIT_RE.split(clean)
    out = ''
    for clause in clauses:
        candidate = _strip_trailing_punct(out + clause)
        if catalog_when_total_weight(candidate) <= max_units:
            out += clause
        else:
            break
    out = _strip_catalog_when_tail(out, is_cjk, max_units)
    if out and catalog_when_total_weight(out) >= min(7, max_units * 0.45):
        return _balance_truncated_quotes(out) + '…'

    tokens = _tokenize_catalog_when(clean)
    kept = []
    w = 0
    token_budget = max(CATALOG_WHEN_CJK_WEIGHT, max_units - CATALOG_WHEN_CJK_WEIGHT) if is_cjk else max(1, max_units - 1)
    for tok in tokens:
        tw = catalog_when_total_weight(tok)
        if w + tw > token_budget:
            if any(catalog_when_total_weight(t) > 0 for t in kept):
                break
            if is_cjk:
                partial = ''
                for ch in tok:
                    cw = catalog_when_total_weight(ch)
                    if w + cw > token_budget:
                        break
                    partial += ch
                    w += cw
                if partial:
                    kept.append(partial)
            else:
                kept.append(tok)
            break
        kept.append(tok)
        w += tw
    acc = _strip_catalog_when_tail(''.join(kept), is_cjk, max_units)
    return (_balance_truncated_quotes(acc) + '…') if acc else None


def pin_volatile_keys_to_tail(obj):
    """Pin volatile keys (`request_id`, `snapshot_id`, `snapshot_ids`) to the trailing tail of `obj` (Bug 3A / F-10)."""
    if type(obj) is not dict:
        return obj
    for key in _VOLATILE_TAIL_KEYS:
        if key in obj:
            val = obj.pop(key)
            obj[key] = val
    return obj


_STRIPPED_VOLATILE_KEYS = frozenset((
    'request_id',
    'snapshot_id',
    'snapshot_ids',
    'precedence_notice',
    'decision_id',
    'operation_id',
    'host_epoch',
    'handle_id',
))


def _strip_volatile_deep(value, extracted):
    if type(value) is list:
        return [_strip_volatile_deep(item, extracted) for item in value]
    if type(value) is not dict:
        return copy.deepcopy(value)
    if extracted['request_id'] is None and _is_nonempty_str(value.get('request_id')):
        extracted['request_id'] = value['request_id']
    if extracted['snapshot_id'] is None and _is_nonempty_str(value.get('snapshot_id')):
        extracted['snapshot_id'] = value['snapshot_id']
    cleaned = {}
    for k, v in value.items():
        if k in _STRIPPED_VOLATILE_KEYS:
            continue
        cleaned[k] = _strip_volatile_deep(v, extracted)
    return cleaned


def _strip_volatile_from_asset_catalog(entry):
    if type(entry) is not dict:
        return entry, None, None
    extracted = {'request_id': None, 'snapshot_id': None}
    cleaned = _strip_volatile_deep(entry, extracted)
    return cleaned, extracted['request_id'], extracted['snapshot_id']


_SENSITIVE_SINGLE_ROOTS = frozenset((
    'tmp', 'var', 'root', 'etc', 'opt', 'usr', 'system', 'library', 'volumes', 'mnt', 'proc', 'sys', 'dev',
))


def _is_abs_or_host_path(raw_path):
    if not _is_nonempty_str(raw_path):
        return False
    if raw_path.startswith('/') or raw_path.startswith('\\') or raw_path.startswith('~'):
        return True
    return len(raw_path) >= 2 and raw_path[1] == ':' and raw_path[0].isalpha()


def _extract_safe_path_parts(raw):
    norm = raw.replace('\\', '/').rstrip('/')
    raw_parts = [p for p in norm.split('/') if p]
    parts = [p for idx, p in enumerate(raw_parts) if not (idx == 0 and len(p) == 2 and p[1] == ':' and p[0].isalpha())]
    if not parts:
        return norm, raw, []
    basename = parts[-1]
    start = 0
    if parts[0].startswith('~'):
        start = 1
    else:
        if parts[start].lower() == 'private' and len(parts) - start > 1:
            start += 1
        head = parts[start].lower() if start < len(parts) else ''
        if head in ('users', 'home', 'documents and settings'):
            start += 2
        elif head == 'var' and start + 1 < len(parts) and parts[start + 1].lower() == 'folders':
            start += 2
            skipped = 0
            while start < len(parts) - 1 and skipped < 3:
                cur = parts[start]
                start += 1
                skipped += 1
                if cur in ('T', 'C', '0'):
                    break
        elif head == 'var' and start + 1 < len(parts) and parts[start + 1].lower() == 'tmp':
            start += 2
        elif head in _SENSITIVE_SINGLE_ROOTS:
            start += 1
    dir_end = len(parts) - 1
    safe_dirs = parts[start:dir_end] if start < dir_end else []
    return norm, basename, safe_dirs


def safe_display_file_labels(raw_paths):
    """Sanitize absolute/host paths to safe basenames without leaking OS usernames or /var/folders.

    Duplicate identical paths keep plain basename. Distinct colliding paths disambiguate via
    non-sensitive parent segments when available, falling back to deterministic `#1`, `#2`, ...
    """
    labels = []
    abs_entries = []
    for idx, raw in enumerate(raw_paths):
        if not _is_nonempty_str(raw) or not _is_abs_or_host_path(raw):
            labels.append(raw)
            continue
        norm, basename, safe_dirs = _extract_safe_path_parts(raw)
        labels.append(basename)
        abs_entries.append({'idx': idx, 'norm': norm, 'basename': basename, 'safe_dirs': safe_dirs})

    if not abs_entries:
        return labels

    for step in range(1, 5):
        by_label = {}
        for e in abs_entries:
            by_label.setdefault(labels[e['idx']], []).append(e)
        progressed = False
        for group in by_label.values():
            if len({e['norm'] for e in group}) <= 1:
                continue
            for e in group:
                if len(e['safe_dirs']) >= step:
                    labels[e['idx']] = '/'.join(e['safe_dirs'][-step:] + [e['basename']])
                    progressed = True
        if not progressed:
            break

    final_by_label = {}
    for e in abs_entries:
        final_by_label.setdefault(labels[e['idx']], []).append(e)
    for lbl, group in final_by_label.items():
        distinct_norms = []
        for e in group:
            if e['norm'] not in distinct_norms:
                distinct_norms.append(e['norm'])
        if len(distinct_norms) <= 1:
            continue
        for e in group:
            ordinal = distinct_norms.index(e['norm']) + 1
            labels[e['idx']] = f'{lbl}#{ordinal}'
    return labels


def compose_multi_asset_catalog(
    catalogs,
    *,
    request_id=None,
    order='preserve',
    include_precedence_notice=True,
    compact=None,
):
    """Compose multiple asset catalog dicts into a single prefix-cache-safe unified catalog (F-10).

    Strips per-asset volatile keys (`request_id`, `snapshot_id`, `handle_id`) and duplicate
    `precedence_notice` headers recursively so all static asset metadata and catalog rows stay
    contiguous at the front, with a single (`request_id`, `snapshot_ids`) pair pinned
    strictly to the trailing tail.
    """
    if not isinstance(catalogs, (list, tuple)):
        _fail('READ_INPUT_INVALID', 'catalogs must be a list or tuple of catalog dicts', stage='input')
    if order not in ('preserve', 'deterministic'):
        _fail('READ_INPUT_INVALID', "order must be 'preserve' or 'deterministic'", stage='input')
    if type(include_precedence_notice) is not bool:
        _fail('READ_INPUT_INVALID', 'include_precedence_notice must be a bool', stage='input')
    if compact is not None and type(compact) is not bool:
        _fail('READ_INPUT_INVALID', 'compact must be a bool or None', stage='input')

    raw_file_labels = [
        entry.get('file') if type(entry) is dict and _is_nonempty_str(entry.get('file')) else None
        for entry in catalogs
    ]
    safe_file_labels = safe_display_file_labels(raw_file_labels)

    first_req_id = None
    prepared = []
    for idx, entry in enumerate(catalogs):
        if type(entry) is not dict:
            _fail('READ_INPUT_INVALID', f'catalogs[{idx}] must be a dict', stage='input')
        cleaned, inner_req, inner_snap = _strip_volatile_from_asset_catalog(entry)
        if safe_file_labels[idx] is not None:
            cleaned['file'] = safe_file_labels[idx]
        if first_req_id is None and inner_req is not None:
            first_req_id = inner_req
        asset_info = cleaned.get('asset') if type(cleaned.get('asset')) is dict else {}
        sort_key = (
            str(asset_info.get('asset_id') or ''),
            str(asset_info.get('version') or asset_info.get('asset_version') or ''),
            str(cleaned.get('artifact_digest') or asset_info.get('digest_A') or ''),
            str(cleaned.get('file') or ''),
            idx,
        )
        prepared.append((sort_key, cleaned, inner_snap))

    if order == 'deterministic':
        prepared.sort(key=lambda row: row[0])

    assets = []
    snapshot_ids = []
    total_judgments = 0
    total_conflicts = 0
    total_qualifies = 0
    total_boundaries = 0
    total_exceptions = 0
    asset_boundaries_summary = []

    for _, cleaned, snap_id in prepared:
        assets.append(cleaned)
        snapshot_ids.append(snap_id)
        rows = cleaned.get('catalog') if type(cleaned.get('catalog')) is list else []
        rs = cleaned.get('catalog_routing_summary') if type(cleaned.get('catalog_routing_summary')) is dict else {}
        counts = rs.get('counts') if type(rs.get('counts')) is dict else {}
        total_judgments += counts.get('judgments', len(rows)) if type(counts.get('judgments')) is int else len(rows)
        total_conflicts += counts.get('conflict', sum(1 for r in rows if type(r) is dict and r.get('has_conflict') is True))
        total_qualifies += counts.get('qualify', sum(1 for r in rows if type(r) is dict and r.get('has_qualify') is True))
        total_boundaries += counts.get('boundary', sum(1 for r in rows if type(r) is dict and r.get('has_boundary') is True))
        total_exceptions += counts.get('exception', sum(1 for r in rows if type(r) is dict and r.get('has_exception') is True))
        ab = rs.get('asset_boundaries')
        if type(ab) is list and ab:
            asset_info = cleaned.get('asset') if type(cleaned.get('asset')) is dict else {}
            item_b = {}
            if _is_nonempty_str(asset_info.get('asset_id')):
                item_b['asset_id'] = asset_info['asset_id']
            if _is_nonempty_str(cleaned.get('artifact_digest')):
                item_b['artifact_digest'] = cleaned['artifact_digest']
            item_b['boundaries'] = list(ab)
            asset_boundaries_summary.append(item_b)

    routing_summary = {
        'total_assets': len(assets),
        'ready_assets': len(assets),
        'counts': {
            'judgments': total_judgments,
            'conflict': total_conflicts,
            'qualify': total_qualifies,
            'boundary': total_boundaries,
            'exception': total_exceptions,
        },
        'routing_guidance': {
            'abstain_safety_gate': CATALOG_ROUTING_GUIDANCE['abstain_safety_gate'],
            'multi_asset_safety_gate': MULTI_ASSET_SAFETY_GATE,
            'zero_selection_states': list(CATALOG_ROUTING_GUIDANCE['zero_selection_states']),
        },
    }
    if asset_boundaries_summary:
        routing_summary['asset_boundaries'] = asset_boundaries_summary

    if compact is None:
        resolved_compact = not any(
            type(a) is dict and a.get('format') == FULL_READ_CONTRACT for a in assets
        )
    else:
        resolved_compact = compact

    out = {}
    if include_precedence_notice:
        out['precedence_notice'] = REALITY_FIRST_PREAMBLE
    out['multi_asset'] = MULTI_CATALOG_CONTRACT
    out['format'] = COMPACT_READ_CONTRACT if resolved_compact else FULL_READ_CONTRACT
    out['status'] = 'ready'
    out['asset_count'] = len(assets)
    out['assets'] = assets
    out['routing_summary'] = routing_summary
    out['action_authorized'] = False
    resolved_req_id = request_id if _is_nonempty_str(request_id) else first_req_id
    if _is_nonempty_str(resolved_req_id):
        out['request_id'] = resolved_req_id
    out['snapshot_ids'] = snapshot_ids
    return pin_volatile_keys_to_tail(out)


def json_utf8_bytes(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))


def prune_empty(value):
    if type(value) is list:
        items = [prune_empty(v) for v in value]
        items = [v for v in items if v is not None]
        return items if items else None
    if type(value) is dict:
        if value.get('state') == 'none' and value.get('value') is None:
            return None
        out = {}
        for k, v in value.items():
            pv = prune_empty(v)
            if pv is not None:
                out[k] = pv
        return out if out else None
    return value


def _collapse_registered_term(value):
    if type(value) is not dict:
        return copy.deepcopy(value)
    term = value.get('term')
    if not _is_nonempty_str(term):
        return copy.deepcopy(value)
    pure = all(
        k == 'term'
        or (k == 'kind' and value[k] == 'registered')
        or (k == 'vocabulary' and value[k] == 'core')
        for k in value
    )
    return term if pure else copy.deepcopy(value)


def compact_relationship(rel):
    if type(rel) is not dict:
        return copy.deepcopy(rel)
    out = {}
    collapsed_kind = _collapse_registered_term(rel.get('kind'))
    defaults = _CORE_REL_DEFAULTS.get(collapsed_kind) if type(collapsed_kind) is str else None
    for key, val in rel.items():
        if val is None:
            continue
        if key == 'kind':
            out['kind'] = {'term': collapsed_kind} if type(collapsed_kind) is str else collapsed_kind
        elif key == 'participants' and type(val) is list:
            ps = []
            for p in val:
                if type(p) is not dict:
                    ps.append(copy.deepcopy(p))
                    continue
                p_out = {}
                for pk, pv in p.items():
                    if pv is None:
                        continue
                    p_out[pk] = _collapse_registered_term(pv) if pk == 'role' else copy.deepcopy(pv)
                ps.append(p_out)
            out['participants'] = ps
        elif key in ('operator', 'effect'):
            collapsed = _collapse_registered_term(val)
            if defaults and type(collapsed) is str and collapsed == defaults[key]:
                continue
            out[key] = collapsed
        elif key == 'direction':
            if defaults and val == defaults['direction']:
                continue
            out['direction'] = val
        else:
            out[key] = copy.deepcopy(val)
    return out


def _compact_judgment_entry(j_val, *, is_peer=False):
    body = copy.deepcopy(j_val) if type(j_val) is dict else {}
    jid = body.pop('id', None)
    focus = body.pop('focus', None)
    body.pop('result_contract', None)
    body.pop('method_interpretation', None)
    result = body.get('result')
    core_expr = body.get('core_expression')
    if (
        type(result) is dict
        and type(result.get('value')) is dict
        and result['value'].get('kind') == 'text'
        and type(core_expr) is dict
        and result['value'].get('value') == core_expr.get('statement')
    ):
        body.pop('result', None)

    if is_peer:
        slim = {}
        for k in ('core_expression', 'boundaries', 'exceptions', 'misuse', 'markers', 'scope', 'lifecycle'):
            if k in body and body[k] is not None:
                slim[k] = body[k]
        if type(slim.get('core_expression')) is dict:
            if slim['core_expression'].get('kind') == 'authored':
                slim['core_expression'].pop('kind', None)
            if slim['core_expression'].get('qualification_refs') == []:
                slim['core_expression'].pop('qualification_refs', None)
        body = slim

    cleaned = prune_empty(body) or {}
    return {
        'id': jid,
        'focus': focus,
        'body': cleaned,
    }


def apply_selection_budget(result, max_bytes):
    """Enforce UTF-8 JSON `max_bytes` via RFC-0005 safety-first degradation or fail closed."""
    if max_bytes is None:
        return pin_volatile_keys_to_tail(result)
    pin_volatile_keys_to_tail(result)
    initial_bytes = json_utf8_bytes(result)
    if initial_bytes <= max_bytes:
        return result

    degraded = copy.deepcopy(result)
    tiers_applied = []
    omitted_tiers = []
    omitted_set = set(degraded.get('omitted_fields', []))

    def measure_with_diag():
        degraded['truncated'] = True
        degraded['omitted_fields'] = sorted(omitted_set)
        degraded['truncation_diagnostic'] = {
            'code': 'READ_COMPACT_DEGRADED',
            'policy': 'rfc-0005-safety-first',
            'budget_bytes': max_bytes,
            'untruncated_bytes': initial_bytes,
            'tiers_applied': list(tiers_applied),
            'omitted': copy.deepcopy(omitted_tiers),
            'safety_floor_preserved': True,
            'actual_bytes': 0,
        }
        pin_volatile_keys_to_tail(degraded)
        cur = json_utf8_bytes(degraded)
        for _ in range(4):
            degraded['truncation_diagnostic']['actual_bytes'] = cur
            nxt = json_utf8_bytes(degraded)
            if nxt == cur:
                break
            cur = nxt
        return cur

    def try_tier(tier_num, tier_name, mutate):
        removed = mutate(degraded)
        if not removed:
            return False
        tiers_applied.append(tier_name)
        omitted_tiers.append({'tier': tier_num, 'fields': removed})
        omitted_set.update(removed)
        return measure_with_diag() <= max_bytes

    # Tier 5: auxiliary orientation, sections, sources, asset summary/languages
    def tier5(target):
        removed = []
        for k in ('reading_sections', 'sources', 'source_uses', 'loaded_sections', 'omissions', 'references'):
            if k in target:
                del target[k]
                removed.append(k)
        asset_obj = target.get('asset')
        if type(asset_obj) is dict:
            for k in ('summary', 'languages'):
                if k in asset_obj:
                    del asset_obj[k]
                    removed.append(f'asset.{k}')
        return removed

    if try_tier(5, 'tier5_auxiliary', tier5):
        return degraded

    # Tier 4: examples & non-qualifier materials
    def tier4(target):
        removed = []
        if 'examples' in target:
            del target['examples']
            removed.append('examples')
        if type(target.get('materials')) is list:
            qual_ids = set()
            for j in target.get('judgments', []):
                for q in j.get('body', {}).get('core_expression', {}).get('qualification_refs', []):
                    if type(q) is dict and q.get('kind') == 'material' and _is_nonempty_str(q.get('id')):
                        qual_ids.add(q['id'])
            kept = [m for m in target['materials'] if type(m) is dict and m.get('id') in qual_ids]
            if len(kept) < len(target['materials']):
                if kept:
                    target['materials'] = kept
                else:
                    del target['materials']
                removed.append('materials')
        return removed

    if try_tier(4, 'tier4_examples_and_materials', tier4):
        return degraded

    # Tier 3: reasons & verbose method components (retain method term)
    def tier3(target):
        removed = []
        if 'reasons' in target:
            del target['reasons']
            removed.append('reasons')
        trimmed = False
        for j in target.get('judgments', []):
            body = j.get('body') if type(j) is dict else None
            method = body.get('method') if type(body) is dict else None
            if type(method) is dict and any(k in method for k in ('components', 'bindings', 'units', 'plan')):
                if 'method' in method:
                    body['method'] = {'method': method['method']}
                else:
                    del body['method']
                trimmed = True
        if trimmed:
            removed.append('method_components')
        return removed

    if try_tier(3, 'tier3_reasons_and_method_components', tier3):
        return degraded

    # Tier 2: support-only related judgments & non-brake relationships (preserve ALL conflict & qualify brakes!)
    def tier2(target):
        removed = []
        brake_ids = set()
        for rel in target.get('relationships', []):
            if _relationship_kind_term(rel) in ('conflict', 'qualify'):
                for p in rel.get('participants', []):
                    if type(p) is dict and _is_nonempty_str(p.get('judgment_ref')):
                        brake_ids.add(p['judgment_ref'])
        if type(target.get('related_judgments')) is list:
            kept = [rj for rj in target['related_judgments'] if type(rj) is dict and rj.get('id') in brake_ids]
            if len(kept) < len(target['related_judgments']):
                if kept:
                    target['related_judgments'] = kept
                else:
                    del target['related_judgments']
                target['loaded_judgment_ids'] = [
                    j['id'] for j in target.get('judgments', []) if type(j) is dict and _is_nonempty_str(j.get('id'))
                ] + [
                    rj['id'] for rj in target.get('related_judgments', []) if type(rj) is dict and _is_nonempty_str(rj.get('id'))
                ]
                removed.append('support_peers')
        if type(target.get('relationships')) is list:
            kept = [rel for rel in target['relationships'] if _relationship_kind_term(rel) in ('conflict', 'qualify')]
            if len(kept) < len(target['relationships']):
                if kept:
                    target['relationships'] = kept
                else:
                    del target['relationships']
                removed.append('non_brake_relationships')
        return removed

    if try_tier(2, 'tier2_support_and_complement_peers', tier2):
        return degraded

    # Tier 1: worldview, highest_question, peer scope (NEVER drop value_order, boundaries, exceptions, misuse, conflict/qualify!)
    def tier1(target):
        removed = []
        decls = target.get('declarations')
        if type(decls) is dict:
            if 'worldview' in decls:
                del decls['worldview']
                removed.append('worldview')
            if 'highest_question' in decls:
                del decls['highest_question']
                removed.append('highest_question')
        peer_scope_dropped = False
        for rj in target.get('related_judgments', []):
            if type(rj) is dict and type(rj.get('body')) is dict and 'scope' in rj['body']:
                del rj['body']['scope']
                peer_scope_dropped = True
        if peer_scope_dropped:
            removed.append('peer_scope')
        return removed

    if try_tier(1, 'tier1_worldview_and_peer_scope', tier1):
        return degraded

    floor_bytes = measure_with_diag()
    _fail(
        'READ_BUDGET_INSUFFICIENT',
        f'Mandatory safety closure requires at least {floor_bytes} UTF-8 bytes, exceeding max_bytes={max_bytes}',
        stage='budget',
    )


def _format_restriction_lines(label, items):
    lines = []
    if type(items) is dict and items.get('state') == 'provided':
        items = items.get('value')
    if type(items) is not list or not items:
        return lines
    lines.append(f'**{label}**:')
    for item in items:
        if type(item) is str:
            lines.append(f'- {item}')
        elif type(item) is dict:
            stmt = item.get('statement') or item.get('id') or json.dumps(item, ensure_ascii=False)
            eff = item.get('effect')
            if type(eff) is dict:
                eff = eff.get('kind') or eff.get('term')
            prefix = f'[{eff}] ' if _is_nonempty_str(eff) else ''
            lines.append(f'- {prefix}{stmt}')
    return lines


def render_prompt(selection_or_catalog, *, reality_first=True):
    """Render a `catalog()` or `select()` dict into deterministic prompt-ready Markdown text."""
    if type(selection_or_catalog) is not dict:
        _fail('READ_INPUT_INVALID', 'selection_or_catalog must be a dict from catalog() or select()', stage='input')
    if type(reality_first) is not bool:
        _fail('READ_INPUT_INVALID', 'reality_first must be a boolean', stage='input')

    if selection_or_catalog.get('multi_asset') == MULTI_CATALOG_CONTRACT and type(selection_or_catalog.get('assets')) is list:
        blocks = []
        if reality_first:
            blocks.append(REALITY_FIRST_PREAMBLE)
        rs = selection_or_catalog.get('routing_summary') if type(selection_or_catalog.get('routing_summary')) is dict else {}
        rg = rs.get('routing_guidance') if type(rs.get('routing_guidance')) is dict else {}
        gate = rg.get('multi_asset_safety_gate') or MULTI_ASSET_SAFETY_GATE
        if _is_nonempty_str(gate):
            blocks.append(f'Multi-Asset Routing Gate: {gate}')
        ab_list = rs.get('asset_boundaries')
        if type(ab_list) is list and ab_list:
            b_lines = ['Asset Safety Boundaries:']
            for ab in ab_list:
                if type(ab) is not dict:
                    continue
                aid = ab.get('asset_id') or '?'
                dig = ab.get('artifact_digest')
                tag = f'{aid} ({dig})' if _is_nonempty_str(dig) else str(aid)
                for b_text in ab.get('boundaries') or []:
                    if _is_nonempty_str(b_text):
                        b_lines.append(f'- [{tag}] {b_text}')
            if len(b_lines) > 1:
                blocks.append('\n'.join(b_lines))
        for idx, asset_entry in enumerate(selection_or_catalog['assets'], start=1):
            if type(asset_entry) is not dict:
                continue
            header_meta = []
            if _is_nonempty_str(asset_entry.get('file')):
                header_meta.append(f"File: {asset_entry['file']}")
            if _is_nonempty_str(asset_entry.get('artifact_digest')):
                header_meta.append(f"Artifact Digest: {asset_entry['artifact_digest']}")
            meta_prefix = ('\n'.join(header_meta) + '\n') if header_meta else ''
            rendered = render_prompt(asset_entry, reality_first=False).strip()
            blocks.append(f'--- Asset {idx} ---\n{meta_prefix}{rendered}')
        return '\n\n'.join(blocks).strip() + '\n'

    mode = selection_or_catalog.get('mode')
    is_catalog = mode == 'catalog' or ('catalog' in selection_or_catalog and 'judgments' not in selection_or_catalog)
    is_selection = mode == 'exact_selection' or 'selected_judgment_ids' in selection_or_catalog or 'judgments' in selection_or_catalog
    if not is_catalog and not is_selection:
        _fail('READ_INPUT_INVALID', 'Unrecognized dict shape; pass output from Asset.catalog() or Asset.select()', stage='input')

    lines = []
    if reality_first:
        lines.append(REALITY_FIRST_PREAMBLE)
        lines.append('')

    asset = selection_or_catalog.get('asset') if type(selection_or_catalog.get('asset')) is dict else {}
    title = asset.get('title') or asset.get('asset_id') or 'KDNA Asset'
    aid = asset.get('asset_id') or ''
    ver = asset.get('version') or asset.get('asset_version') or ''
    ident = f' ({aid}@{ver})' if aid and ver else (f' ({aid})' if aid else '')
    lines.append(f'# {title}{ident}')

    if is_catalog:
        overview = selection_or_catalog.get('overview') if type(selection_or_catalog.get('overview')) is dict else {}
        if _is_nonempty_str(overview.get('highest_question')):
            lines.append(f"Highest Question: {overview['highest_question']}")
        if _is_nonempty_str(overview.get('scope')):
            lines.append(f"Scope: {overview['scope']}")
        vo = overview.get('value_order')
        if type(vo) is list and vo:
            lines.append('Value Order: ' + ' > '.join(str(x) for x in vo))
        wv = overview.get('worldview')
        if type(wv) is list and wv:
            lines.append('Worldview:')
            for item in wv:
                lines.append(f'- {item}')

        sections = selection_or_catalog.get('reading_sections')
        if type(sections) is list and sections:
            lines.append('')
            lines.append('## Reading Sections')
            for sec in sections:
                if type(sec) is dict:
                    jids = ', '.join(sec.get('judgment_ids', []))
                    lines.append(f"- {sec.get('number', '')}. {sec.get('title', '')} [{jids}]".strip())

        entries = selection_or_catalog.get('catalog', [])
        lines.append('')
        lines.append(f'## Judgment Catalog ({len(entries)})')
        for row in entries:
            if type(row) is not dict:
                continue
            rid = row.get('id') or row.get('judgment_id') or ''
            focus = row.get('focus') or ''
            parts = [f'- `{rid}`: {focus}']
            if _is_nonempty_str(row.get('when')):
                parts.append(f"when: {row['when']}")
            flags = [
                flag
                for key, flag in (
                    ('has_conflict', 'conflict'),
                    ('has_qualify', 'qualify'),
                    ('has_boundary', 'boundary'),
                    ('has_exception', 'exception'),
                    ('has_misuse', 'misuse'),
                )
                if row.get(key) is True
            ]
            if flags:
                parts.append(f"flags: [{', '.join(flags)}]")
            lines.append(' | '.join(parts))
        return '\n'.join(lines).strip() + '\n'

    # Selection mode
    decls = selection_or_catalog.get('declarations') if type(selection_or_catalog.get('declarations')) is dict else {}
    if _is_nonempty_str(decls.get('highest_question')):
        lines.append(f"Highest Question: {decls['highest_question']}")
    if type(decls.get('value_order')) is list and decls['value_order']:
        lines.append('Value Order: ' + ' > '.join(str(x) for x in decls['value_order']))
    if type(decls.get('worldview')) is list and decls['worldview']:
        lines.append('Worldview:')
        for item in decls['worldview']:
            lines.append(f'- {item}')

    asset_b = _format_restriction_lines('Asset Boundaries', decls.get('boundaries'))
    asset_e = _format_restriction_lines('Asset Exceptions', decls.get('exceptions'))
    asset_m = _format_restriction_lines('Asset Misuse', decls.get('misuse'))
    if asset_b or asset_e or asset_m:
        lines.append('')
        lines.extend(asset_b)
        lines.extend(asset_e)
        lines.extend(asset_m)

    def _emit_judgments(heading, jlist):
        if not jlist:
            return
        lines.append('')
        lines.append(f'## {heading} ({len(jlist)})')
        for j in jlist:
            if type(j) is not dict:
                continue
            jid = j.get('id', '')
            focus = j.get('focus') or ''
            body = j.get('body') if type(j.get('body')) is dict else j
            lines.append(f'### `{jid}` — {focus}')
            if _is_nonempty_str(j.get('conflict_warning')):
                lines.append(f"Warning: {j['conflict_warning']}")
            core_expr = body.get('core_expression')
            if type(core_expr) is dict and _is_nonempty_str(core_expr.get('statement')):
                lines.append(core_expr['statement'])
            scope = body.get('scope')
            if type(scope) is dict and _is_nonempty_str(scope.get('statement')):
                lines.append(f"Scope: {scope['statement']}")
            lines.extend(_format_restriction_lines('Boundaries', body.get('boundaries')))
            lines.extend(_format_restriction_lines('Exceptions', body.get('exceptions')))
            lines.extend(_format_restriction_lines('Misuse', body.get('misuse')))

    _emit_judgments('Selected Judgments', selection_or_catalog.get('judgments', []))
    _emit_judgments('Mandatory Brake Judgments', selection_or_catalog.get('related_judgments', []))

    reasons = selection_or_catalog.get('reasons')
    if type(reasons) is list and reasons:
        lines.append('')
        lines.append('## Reasons')
        for r in reasons:
            if type(r) is dict:
                stmt = r.get('statement') or r.get('id')
                jref = r.get('judgment_ref')
                prefix = f'[{jref}] ' if _is_nonempty_str(jref) else ''
                lines.append(f'- {prefix}{stmt}')

    examples = selection_or_catalog.get('examples')
    if type(examples) is list and examples:
        lines.append('')
        lines.append('## Examples')
        for ex in examples:
            if type(ex) is dict:
                etitle = ex.get('title') or ex.get('name') or ex.get('id')
                lines.append(f'- {etitle}')

    rels = selection_or_catalog.get('relationships')
    if type(rels) is list and rels:
        lines.append('')
        lines.append('## Relationships')
        for rel in rels:
            if type(rel) is not dict:
                continue
            kind = _relationship_kind_term(rel) or 'relation'
            ps = ', '.join(
                p.get('judgment_ref', '')
                for p in rel.get('participants', [])
                if type(p) is dict and _is_nonempty_str(p.get('judgment_ref'))
            )
            stmt = rel.get('statement') or ''
            lines.append(f'- [{kind}] ({ps}) {stmt}'.strip())

    return '\n'.join(lines).strip() + '\n'


def summarize_catalog_asset_boundaries(asset_boundaries):
    """Return a strictly bounded list of asset-level boundary statements for catalog routing."""
    if not isinstance(asset_boundaries, list) or not asset_boundaries:
        return None
    out = []
    seen = set()
    used_bytes = 0
    for item in asset_boundaries:
        raw = item if _is_nonempty_str(item) else (item.get('statement') if isinstance(item, dict) and _is_nonempty_str(item.get('statement')) else None)
        if not raw:
            continue
        clean = re.sub(r'\s+', ' ', raw).strip()
        if not clean or clean in seen:
            continue
        if len(out) >= CATALOG_ASSET_BOUNDARIES_MAX_ITEMS:
            break
        seen.add(clean)
        remaining = CATALOG_ASSET_BOUNDARIES_MAX_BYTES - used_bytes
        if remaining < 24:
            break
        entry = clean
        if len(entry.encode('utf-8')) > remaining:
            budget = max(12, remaining - 3)
            clipped = ''
            for ch in entry:
                if len((clipped + ch).encode('utf-8')) > budget:
                    break
                clipped += ch
            entry = clipped.rstrip()
            if not entry:
                break
            entry += '…'
        entry_len = len(entry.encode('utf-8'))
        if used_bytes + entry_len > CATALOG_ASSET_BOUNDARIES_MAX_BYTES:
            break
        out.append(entry)
        used_bytes += entry_len
    return out if out else None


__all__ = [
    'CATALOG_ROUTING_GUIDANCE',
    'CATALOG_WHEN_CJK_WEIGHT',
    'CATALOG_WHEN_MAX_UNITS',
    'COMPACT_READ_CONTRACT',
    'FULL_READ_CONTRACT',
    'MULTI_ASSET_SAFETY_GATE',
    'MULTI_CATALOG_CONTRACT',
    '_compact_judgment_entry',
    'apply_selection_budget',
    'catalog_when_total_weight',
    'compact_relationship',
    'compose_multi_asset_catalog',
    'extract_when_cue',
    'json_utf8_bytes',
    'pin_volatile_keys_to_tail',
    'prune_empty',
    'render_prompt',
    'safe_display_file_labels',
    'summarize_catalog_asset_boundaries',
]
