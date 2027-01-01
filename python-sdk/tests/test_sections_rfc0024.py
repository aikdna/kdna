"""Tests for Container 0.6.0, RFC-0024 Tier-0/Tier-1 compression, CBOR, and selective closure."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib

_SDK_ROOT = str(Path(__file__).resolve().parents[1])
if _SDK_ROOT not in sys.path:
    sys.path.insert(0, _SDK_ROOT)

from kdna import (
    KdnaError,
    inspect_asset,
    read_catalog,
    read_overview,
    read_selection,
)
from kdna._cbor import decode_cbor
from kdna._sections import SUPPORTED_LOADER_VERSION, SUPPORTED_LOADER_VERSION_STR
from kdna.core._digests import content_tree as _content_tree, digest as _sha256_digest, word as _word
from kdna.core._values import Rejection, jcs, parse_json

REPO_ROOT = Path(__file__).resolve().parents[2]
NATIVE_TEAM_UPDATE_110 = REPO_ROOT / 'examples' / 'native-team-update' / 'team-update-1.1.0.kdna'
NATIVE_TEAM_UPDATE_100 = REPO_ROOT / 'examples' / 'native-team-update' / 'team-update-1.0.0.kdna'

NATIVE_TUPLE = {
    'container': '0.6.0',
    'payload_profile': 'kdna.payload.judgment',
    'payload_version': '0.5.1',
    'core': 'kdna.core/0.8.2',
    'ir': 'kdna.canonical-ir/0.6.1',
    'runtime': 'kdna.runtime-capsule/0.3.1',
    'plan': 'kdna.consumption-plan/0.3.1',
    'host': 'kdna.agent-host/0.3.1',
    'trace': 'kdna.judgment-trace/0.3.1',
    'read': 'kdna.read/0.7.0-candidate',
}


def _deflate_raw(data: bytes) -> bytes:
    comp = zlib.compressobj(level=6, wbits=-15)
    return comp.compress(data) + comp.flush()


def _encode_cbor(value) -> bytes:
    """Minimal deterministic pure-Python CBOR encoder for test fixtures."""
    if value is None:
        return b'\xf6'
    if value is False:
        return b'\xf4'
    if value is True:
        return b'\xf5'
    if isinstance(value, int):
        if value >= 0:
            major, n = 0, value
        else:
            major, n = 1, -1 - value
        prefix = major << 5
        if n < 24:
            return bytes([prefix | n])
        if n < 256:
            return bytes([prefix | 24, n])
        if n < 65536:
            return bytes([prefix | 25]) + n.to_bytes(2, 'big')
        if n < 4294967296:
            return bytes([prefix | 26]) + n.to_bytes(4, 'big')
        return bytes([prefix | 27]) + n.to_bytes(8, 'big')
    if isinstance(value, float):
        return b'\xfb' + struct.pack('>d', value)
    if isinstance(value, str):
        raw = value.encode('utf-8')
        n = len(raw)
        prefix = 3 << 5
        if n < 24:
            hdr = bytes([prefix | n])
        elif n < 256:
            hdr = bytes([prefix | 24, n])
        elif n < 65536:
            hdr = bytes([prefix | 25]) + n.to_bytes(2, 'big')
        else:
            hdr = bytes([prefix | 26]) + n.to_bytes(4, 'big')
        return hdr + raw
    if isinstance(value, list):
        n = len(value)
        prefix = 4 << 5
        if n < 24:
            hdr = bytes([prefix | n])
        elif n < 256:
            hdr = bytes([prefix | 24, n])
        elif n < 65536:
            hdr = bytes([prefix | 25]) + n.to_bytes(2, 'big')
        else:
            hdr = bytes([prefix | 26]) + n.to_bytes(4, 'big')
        return hdr + b''.join(_encode_cbor(item) for item in value)
    if isinstance(value, dict):
        n = len(value)
        prefix = 5 << 5
        if n < 24:
            hdr = bytes([prefix | n])
        elif n < 256:
            hdr = bytes([prefix | 24, n])
        elif n < 65536:
            hdr = bytes([prefix | 25]) + n.to_bytes(2, 'big')
        else:
            hdr = bytes([prefix | 26]) + n.to_bytes(4, 'big')
        return hdr + b''.join(_encode_cbor(str(k)) + _encode_cbor(v) for k, v in value.items())
    raise TypeError(f'Unsupported CBOR test type: {type(value)}')


def _build_zip(entries):
    """Build deterministic ZIP bytes from list of (name, method, raw_bytes, uncompressed_bytes, mode)."""
    locals_buf = []
    centrals_buf = []
    offset = 0
    for item in entries:
        if len(item) == 3:
            name, method, data = item
            raw_data = data if method == 0 else _deflate_raw(data)
            uncompressed = data
            mode = 0o100644
        else:
            name, method, raw_data, uncompressed, mode = item
        name_bytes = name.encode('utf-8')
        crc = zlib.crc32(uncompressed)
        comp_len = len(raw_data)
        uncomp_len = len(uncompressed)
        local = (
            struct.pack(
                '<IHHHHHIIIHH',
                0x04034B50,
                20,
                0x0800,
                method,
                0,
                0,
                crc,
                comp_len,
                uncomp_len,
                len(name_bytes),
                0,
            )
            + name_bytes
        )
        locals_buf.append(local)
        locals_buf.append(raw_data)
        central = (
            struct.pack(
                '<IHHHHHHIIIHHHHHII',
                0x02014B50,
                0x0314,
                20,
                0x0800,
                method,
                0,
                0,
                crc,
                comp_len,
                uncomp_len,
                len(name_bytes),
                0,
                0,
                0,
                0,
                mode << 16,
                offset,
            )
            + name_bytes
        )
        centrals_buf.append(central)
        offset += len(local) + len(raw_data)
    cd = b''.join(centrals_buf)
    eocd = struct.pack('<IHHHHIIH', 0x06054B50, 0, 0, len(entries), len(entries), len(cd), offset, 0)
    return b''.join(locals_buf) + cd + eocd


def _unpack_zip_specs(data: bytes):
    """Parse ZIP into mutable specs [(name, method, raw_data, uncompressed, mode)] for negative tests."""
    eocd = data.rfind(b'PK\x05\x06')
    count = int.from_bytes(data[eocd + 10:eocd + 12], 'little')
    cursor = int.from_bytes(data[eocd + 16:eocd + 20], 'little')
    specs = []
    for _ in range(count):
        method = int.from_bytes(data[cursor + 10:cursor + 12], 'little')
        comp_len = int.from_bytes(data[cursor + 20:cursor + 24], 'little')
        nl = int.from_bytes(data[cursor + 28:cursor + 30], 'little')
        xl = int.from_bytes(data[cursor + 30:cursor + 32], 'little')
        cl = int.from_bytes(data[cursor + 32:cursor + 34], 'little')
        mode = int.from_bytes(data[cursor + 38:cursor + 42], 'little') >> 16
        local = int.from_bytes(data[cursor + 42:cursor + 46], 'little')
        name = data[cursor + 46:cursor + 46 + nl].decode('utf-8')
        l_xl = int.from_bytes(data[local + 28:local + 30], 'little')
        start = local + 30 + nl + l_xl
        raw = data[start:start + comp_len]
        uncomp = raw if method == 0 else zlib.decompress(raw, wbits=-15)
        specs.append([name, method, raw, uncomp, mode])
        cursor += 46 + nl + xl + cl
    return specs


def _build_synthetic_06_container(judgment_count=6, tier1=True, min_frame_compress_bytes=64):
    """Build a valid Container 0.6.0 asset with support/qualify/conflict/complement relationships."""
    asset = {'asset_id': 'asset:py-synth-06', 'asset_version': '1.0.0', 'judgment_version': '1.0.0'}
    asset_target = {'kind': 'asset', 'id': 'uid:py-synth-06'}

    def node_id(role, ident):
        digest = hashlib.sha256(jcs([asset, ident]).encode('utf-8')).hexdigest()
        return f'{role}:{digest[:40]}'

    relationships = []
    if judgment_count >= 5:
        # j:0 (claim) <-support-- j:1 (supporter & qualified) <-qualify-- j:2 (qualifier)
        # j:2 <-conflict-> j:3
        # j:0 <-complement-- j:4 (non-mandatory)
        relationships = [
            {
                'id': 'rel:support:0-1',
                'kind': {'term': 'support'},
                'direction': 'directed',
                'participants': [
                    {'judgment_ref': 'j:1', 'role': {'term': 'supporter'}},
                    {'judgment_ref': 'j:0', 'role': {'term': 'claim'}},
                ],
                'operator': {'term': 'supports'},
                'effect': {'term': 'offers_support'},
                'statement': 'j:1 supports j:0.',
            },
            {
                'id': 'rel:qualify:1-2',
                'kind': {'term': 'qualify'},
                'direction': 'directed',
                'participants': [
                    {'judgment_ref': 'j:2', 'role': {'term': 'qualifier'}},
                    {'judgment_ref': 'j:1', 'role': {'term': 'qualified'}},
                ],
                'operator': {'term': 'qualifies'},
                'effect': {'term': 'limits_interpretation'},
                'statement': 'j:2 qualifies j:1.',
            },
            {
                'id': 'rel:conflict:2-3',
                'kind': {'term': 'conflict'},
                'direction': 'undirected',
                'participants': [
                    {'judgment_ref': 'j:2', 'role': {'term': 'side_a'}},
                    {'judgment_ref': 'j:3', 'role': {'term': 'side_b'}},
                ],
                'operator': {'term': 'conflicts_with'},
                'effect': {'term': 'preserves_disagreement'},
                'statement': 'j:2 conflicts with j:3.',
            },
            {
                'id': 'rel:complement:0-4',
                'kind': {'term': 'complement'},
                'direction': 'directed',
                'participants': [
                    {'judgment_ref': 'j:4', 'role': {'term': 'supplement'}},
                    {'judgment_ref': 'j:0', 'role': {'term': 'base'}},
                ],
                'operator': {'term': 'complements'},
                'effect': {'term': 'adds_perspective'},
                'statement': 'j:4 complements j:0.',
            },
        ]

    volume_nodes = []
    asset_decl_node = {
        'id': node_id('asset_declaration', 'asset'),
        'role': 'asset_declaration',
        'owner_judgment_id': None,
        'target': asset_target,
        'owner': asset_target,
        'value': {
            'asset_id': asset['asset_id'],
            'asset_uid': 'uid:py-synth-06',
            'asset_type': 'fixture',
            'version': asset['asset_version'],
            'judgment_version': asset['judgment_version'],
            'title': 'Python SDK Container 0.6.0 Synthetic Asset',
            'summary': 'Synthetic 0.6.0 fixture with support/qualify/conflict closure brakes.',
            'languages': ['en'],
            'declarations': {'highest_question': {'state': 'provided', 'value': 'How should framing work?'}},
            'extensions': [
                {
                    'id': 'extension:reading-sections',
                    'critical': False,
                    'definition': 'kdna.reading-sections/1',
                    'value': {
                        'kind': 'record',
                        'fields': [
                            {
                                'name': 'sections',
                                'value': {
                                    'kind': 'list',
                                    'items': [
                                        {
                                            'kind': 'record',
                                            'fields': [
                                                {'name': 'id', 'value': {'kind': 'text', 'value': 'sec:core'}},
                                                {'name': 'title', 'value': {'kind': 'text', 'value': 'Core Framing'}},
                                                {
                                                    'name': 'judgment_ids',
                                                    'value': {
                                                        'kind': 'list',
                                                        'items': [
                                                            {'kind': 'text', 'value': f'j:{i}'}
                                                            for i in range(judgment_count)
                                                        ],
                                                    },
                                                },
                                            ],
                                        }
                                    ],
                                },
                            }
                        ],
                    },
                }
            ],
        },
    }
    volume_nodes.append(asset_decl_node)

    for rel in relationships:
        volume_nodes.append(
            {
                'id': node_id('relationship', rel['id']),
                'role': 'relationship',
                'owner_judgment_id': None,
                'target': {'kind': 'relationship', 'id': rel['id']},
                'owner': asset_target,
                'value': rel,
            }
        )

    topic_frames = []
    catalog = []
    node_sections = []
    for i in range(judgment_count):
        jid = f'j:{i}'
        j_target = {'kind': 'judgment', 'id': jid}
        j_nid = node_id('judgment', jid)
        j_node = {
            'id': j_nid,
            'role': 'judgment',
            'owner_judgment_id': jid,
            'target': j_target,
            'owner': asset_target,
            'value': {
                'id': jid,
                'focus': f'Topic {i}: Deterministic container framing',
                'form': 'conclusion',
                'parent_ref': None,
                'answer_kind': 'determination',
                'scope': {'statement': f'Scope statement for judgment {i} with repeated text.' * 4},
                'core_expression': {
                    'kind': 'authored',
                    'statement': f'Judgment {i} verifies per-frame SHA-256 before CBOR decode.' * 3,
                    'qualification_refs': [],
                },
                'method': {
                    'method': {'term': 'observation'},
                    'components': [],
                    'bindings': [],
                },
                'reason_refs': [],
                'material_refs': [],
                'ports': [],
                'inputs': [],
                'content_uses': [],
            },
        }
        topic_frames.append(('topic:' + jid, 'topic', [j_node]))
        catalog.append({'judgment_id': jid, 'focus': j_node['value']['focus'], 'node_ref': j_nid, 'parent_ref': None})
        node_sections.append({'node_ref': j_nid, 'section_id': 'topic:' + jid})

    for vn in volume_nodes:
        node_sections.append({'node_ref': vn['id'], 'section_id': 'volume:0'})
    node_sections.sort(key=lambda r: r['node_ref'].encode('utf-8'))

    # Compute mandatory closures for each judgment
    mandatory_closures = []
    rel_nid_map = {n['value']['id']: n['id'] for n in volume_nodes if n['role'] == 'relationship'}
    for c in catalog:
        jid = c['judgment_id']
        j_set = {jid}
        q = [jid]
        n_set = {asset_decl_node['id']}
        while q:
            cur = q.pop(0)
            n_set.add(node_id('judgment', cur))
            for rel in relationships:
                ps = rel['participants']
                if any(p['judgment_ref'] == cur for p in ps):
                    n_set.add(rel_nid_map[rel['id']])
                kind = rel['kind']['term']
                if kind == 'conflict' and any(p['judgment_ref'] == cur for p in ps):
                    for p in ps:
                        if p['judgment_ref'] not in j_set:
                            j_set.add(p['judgment_ref'])
                            q.append(p['judgment_ref'])
                elif kind == 'qualify' and ps[1]['judgment_ref'] == cur:
                    nxt = ps[0]['judgment_ref']
                    if nxt not in j_set:
                        j_set.add(nxt)
                        q.append(nxt)
                elif kind == 'support' and ps[1]['judgment_ref'] == cur:
                    nxt = ps[0]['judgment_ref']
                    if nxt not in j_set:
                        j_set.add(nxt)
                        q.append(nxt)
        mandatory_closures.append(
            {
                'selection': {
                    'asset_id': asset['asset_id'],
                    'asset_version': asset['asset_version'],
                    'judgment_id': jid,
                },
                'node_ids': sorted(n_set),
            }
        )

    all_nodes = [*volume_nodes, *[n for _, _, recs in topic_frames for n in recs]]
    node_order = [n['id'] for n in all_nodes]
    node_idx_by_id = {nid: idx for idx, nid in enumerate(node_order)}

    # Build ordered data frames: xref:0:0, (topic:j:i, xref:i+1:0)*, volume:0
    ordered_specs = [('xref:0:0', 'xref', {'section_id': 'xref:0:0', 'kind': 'xref', 'scope_dictionary': [], 'records': []})]
    for idx, (sid, kind, recs) in enumerate(topic_frames):
        ordered_specs.append((sid, kind, {'section_id': sid, 'kind': kind, 'records': recs}))
        xsid = f'xref:{idx + 1}:0'
        ordered_specs.append((xsid, 'xref', {'section_id': xsid, 'kind': 'xref', 'scope_dictionary': [], 'records': []}))
    ordered_specs.append(('volume:0', 'volume', {'section_id': 'volume:0', 'kind': 'volume', 'records': volume_nodes}))

    def pack_frame(raw_obj, ordinal, extra=None):
        plain = _encode_cbor(raw_obj)
        digest = 'sha256:' + hashlib.sha256(plain).hexdigest()
        pack_idx = ordinal // 8
        member = f'sections/pack-{pack_idx}.kdnab'
        if tier1:
            comp = _deflate_raw(plain)
            if len(plain) >= min_frame_compress_bytes and len(comp) < len(plain):
                stored = comp
                comp_kind = 'deflate-raw'
            else:
                stored = plain
                comp_kind = 'none'
            row = {
                **(extra or {}),
                'member': member,
                'compression': comp_kind,
                'offset_bytes': 0,  # filled below
                'stored_length_bytes': len(stored),
                'decoded_length_bytes': len(plain),
                'pack_ordinal': ordinal,
                'digest': digest,
            }
        else:
            stored = plain
            row = {
                **(extra or {}),
                'member': member,
                'offset_bytes': 0,  # filled below
                'length_bytes': len(plain),
                'pack_ordinal': ordinal,
                'digest': digest,
            }
        return row, stored

    section_rows = []
    data_chunks = []
    for ordinal, (sid, kind, obj) in enumerate(ordered_specs):
        extra = {'section_id': sid, 'kind': kind}
        if kind == 'xref':
            extra['entry_count'] = 0
        row, stored = pack_frame(obj, ordinal, extra)
        section_rows.append(row)
        data_chunks.append((row, stored))

    section_rows_sorted = sorted(section_rows, key=lambda r: r['section_id'].encode('utf-8'))
    topic_rows_sorted = sorted(
        [
            {
                'judgment_id': c['judgment_id'],
                'section_id': f"topic:{c['judgment_id']}",
                'member': next(r['member'] for r in section_rows if r['section_id'] == f"topic:{c['judgment_id']}"),
                'offset_bytes': 0,
            }
            for c in catalog
        ],
        key=lambda r: r['judgment_id'].encode('utf-8'),
    )
    # Placeholder offsets for section rows in data_chunks? Wait: table:sections:0 contains section_rows_sorted!
    # So we MUST assign offsets to ordered_specs FIRST before encoding table:sections:0!
    pack_offsets = {}
    for row, stored in data_chunks:
        m = row['member']
        row['offset_bytes'] = pack_offsets.get(m, 0)
        pack_offsets[m] = row['offset_bytes'] + len(stored)

    # Update topic_rows_sorted offsets to match
    sec_by_id = {r['section_id']: r for r in section_rows}
    for tr in topic_rows_sorted:
        sr = sec_by_id[tr['section_id']]
        tr['offset_bytes'] = sr['offset_bytes']
        if tier1:
            tr['compression'] = sr['compression']
            tr['stored_length_bytes'] = sr['stored_length_bytes']
            tr['decoded_length_bytes'] = sr['decoded_length_bytes']
        else:
            tr['length_bytes'] = sr['length_bytes']
        tr['pack_ordinal'] = sr['pack_ordinal']
        tr['digest'] = sr['digest']

    table_defs = [
        ('sections', 'section_id', section_rows_sorted),
        ('topics', 'judgment_id', topic_rows_sorted),
        ('node_sections', 'node_ref', node_sections),
    ]
    table_rows = []
    base_ord = len(ordered_specs)
    for t_idx, (t_name, key_field, items) in enumerate(table_defs):
        row, stored = pack_frame(
            items,
            base_ord + t_idx,
            {
                'table': t_name,
                'part': 0,
                'section_id': f'table:{t_name}:0',
                'rows': len(items),
                'first_key': items[0][key_field] if items else None,
                'last_key': items[-1][key_field] if items else None,
            },
        )
        m = row['member']
        row['offset_bytes'] = pack_offsets.get(m, 0)
        pack_offsets[m] = row['offset_bytes'] + len(stored)
        table_rows.append(row)
        data_chunks.append((row, stored))

    packs_map = {}
    for row, stored in data_chunks:
        packs_map.setdefault(row['member'], []).append(stored)
    pack_entries = [(name, 0, b''.join(chunks)) for name, chunks in sorted(packs_map.items())]

    asset_index_decoded = [
        {
            'target': asset_target,
            'owner': asset_target,
            'display_name': 'Python SDK Container 0.6.0 Synthetic Asset',
            'node_ref': asset_decl_node['id'],
        }
    ]
    ir_obj = {
        'contract': NATIVE_TUPLE['ir'],
        'tuple': NATIVE_TUPLE,
        'asset': asset,
        'nodes': all_nodes,
        'catalog': catalog,
        'references': [],
        'relationships': relationships,
        'mandatory_closures': mandatory_closures,
        'expansion_targets': [],
        'asset_index': asset_index_decoded,
        'asset_closure': [asset_decl_node['id']],
        'unresolved_external': [],
    }
    ir_digest = 'sha256:' + hashlib.sha256(jcs(ir_obj).encode('utf-8')).hexdigest()

    stored_meta = {
        'contract': NATIVE_TUPLE['ir'],
        'tuple': NATIVE_TUPLE,
        'asset': asset,
        'catalog': catalog,
        'references': [],
        'relationships': relationships,
        'mandatory_closures': [
            {'selection': mc['selection'], 'node_indices': [node_idx_by_id[nid] for nid in mc['node_ids']]}
            for mc in mandatory_closures
        ],
        'asset_closure': [node_idx_by_id[asset_decl_node['id']]],
        'asset_index': [
            {
                'target': asset_target,
                'owner': asset_target,
                'display_name': 'Python SDK Container 0.6.0 Synthetic Asset',
                'node_index': node_idx_by_id[asset_decl_node['id']],
            }
        ],
        'unresolved_external': [],
        'node_order': node_order,
        'ir_digest_claim': ir_digest,
        'runtime_entry_names': ['kdna.json', *[p[0] for p in pack_entries]],
        'codec': 'node-order-index/1',
    }

    manifest = {
        'format_version': '0.6.0',
        'asset_id': asset['asset_id'],
        'asset_uid': 'uid:py-synth-06',
        'asset_type': 'fixture',
        'title': 'Python SDK Container 0.6.0 Synthetic Asset',
        'version': asset['asset_version'],
        'judgment_version': asset['judgment_version'],
        'created_at': '2026-12-12T00:00:00Z',
        'updated_at': '2026-12-12T00:00:00Z',
        'compatibility': {
            'min_loader_version': '0.37.17' if tier1 else '0.37.16',
            'profile': 'kdna.payload.judgment',
            'profile_version': '0.5.1',
        },
        'payload': {
            'layout': 'sections',
            'encoding': 'strict-cbor-frames-compressed/1' if tier1 else 'strict-cbor-frames',
            'encrypted': False,
            'tables': table_rows,
            'xref_codec': 'frame-local-ordered-scope-dictionary/1',
        },
        'runtime': {'mandatory_entries': []},
        'summary': 'Synthetic 0.6.0 fixture with support/qualify/conflict closure brakes.',
        'languages': ['en'],
        'history': {'coverage': 'complete', 'statement': 'Synthetic fixture', 'entries': []},
        'representation_metadata': stored_meta,
    }
    manifest_bytes = json.dumps(manifest, separators=(',', ':')).encode('utf-8')
    zip_entries = [
        ('mimetype', 0, b'application/vnd.kdna.asset'),
        ('kdna.json', 8 if tier1 else 0, manifest_bytes),
        *pack_entries,
    ]
    return _build_zip(zip_entries), ir_digest, manifest


class Container06AndRFC0024Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-06-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def _write_asset(self, name, data: bytes) -> Path:
        p = self.tmp / name
        p.write_bytes(data)
        return p

    def test_real_native_team_update_fixtures(self):
        if not NATIVE_TEAM_UPDATE_110.is_file():
            self.skipTest('examples/native-team-update fixture not present outside full checkout')
        info = inspect_asset(NATIVE_TEAM_UPDATE_110)
        self.assertEqual(info['format_version'], '0.6.0')
        self.assertEqual(info['asset_id'], 'asset:team-update-format')
        self.assertEqual(info['asset_version'], '1.1.0')
        self.assertEqual(info['encoding'], 'strict-cbor-frames')
        self.assertFalse(info['protected'])
        self.assertEqual(info['judgment_count'], 3)
        self.assertEqual(info['pack_count'], 2)

        ov = read_overview(NATIVE_TEAM_UPDATE_110)
        self.assertEqual(ov['judgment_count'], 3)
        self.assertTrue(ov['highest_question'])

        cat = read_catalog(NATIVE_TEAM_UPDATE_110)
        self.assertEqual(cat['judgment_count'], 3)
        self.assertEqual([j['id'] for j in cat['judgments']], ['update:order', 'update:evidence', 'update:rationale'])

        sel = read_selection(NATIVE_TEAM_UPDATE_110, ['update:order'])
        self.assertEqual(sel['selected_judgment_ids'], ['update:order'])
        self.assertEqual(sel['brake_judgment_ids'], [])
        self.assertEqual(len(sel['closure']), 9)
        self.assertNotIn('topic:update:evidence', sel['loaded_sections'])

        info100 = inspect_asset(NATIVE_TEAM_UPDATE_100)
        self.assertEqual(info100['asset_version'], '1.0.0')

    def test_synthetic_40_judgment_tier1_stored_parity_and_closure_brakes(self):
        stored_bytes, expected_ir, _ = _build_synthetic_06_container(judgment_count=40, tier1=False)
        tier1_bytes, tier1_ir, _ = _build_synthetic_06_container(judgment_count=40, tier1=True)
        self.assertEqual(stored_bytes and tier1_ir, expected_ir)
        self.assertLess(len(tier1_bytes), len(stored_bytes))

        stored_path = self._write_asset('stored40.kdna', stored_bytes)
        tier1_path = self._write_asset('tier1-40.kdna', tier1_bytes)

        s_info = inspect_asset(stored_path)
        t_info = inspect_asset(tier1_path)
        self.assertEqual(s_info['ir_digest'], t_info['ir_digest'])
        self.assertEqual(t_info['encoding'], 'strict-cbor-frames-compressed/1')
        self.assertGreater(t_info['compressed_frames'], 0)
        self.assertIn('kdna.json', t_info['compression_summary']['tier0_deflate_members'])

        ov_s = read_overview(stored_path)
        ov_t = read_overview(tier1_path)
        self.assertEqual(ov_s['judgment_count'], 40)
        self.assertEqual(ov_t['judgment_count'], 40)
        self.assertEqual(ov_t['relationships_summary']['by_kind'], {
            'support': 1, 'qualify': 1, 'conflict': 1, 'complement': 1,
        })
        self.assertEqual(len(ov_t['sections']), 1)

        cat = read_catalog(tier1_path)
        self.assertEqual(cat['judgment_count'], 40)
        self.assertEqual(cat['judgments'][0]['topic_id'], 'sec:core')
        self.assertIsNone(cat['judgments'][0]['answer_kind'])

        cat_full = read_catalog(tier1_path, include_details=True)
        self.assertEqual(cat_full['judgment_count'], 40)
        self.assertEqual(cat_full['judgments'][0]['answer_kind'], 'determination')

        # Transitive closure: j:0 -> support j:1 -> qualify j:2 -> conflict j:3 (complement j:4 excluded!)
        sel = read_selection(tier1_path, ['j:0'])
        self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
        self.assertEqual(sel['brake_judgment_ids'], ['j:1', 'j:2', 'j:3'])
        self.assertEqual(sel['closure_judgment_ids'], ['j:0', 'j:1', 'j:2', 'j:3'])
        self.assertNotIn('topic:j:4', sel['loaded_sections'])
        self.assertNotIn('topic:j:39', sel['loaded_sections'])
        edge_kinds = {e['kind'] for e in sel['relation_edges']}
        self.assertEqual(edge_kinds, {'support', 'qualify', 'conflict', 'complement'})

        # Selecting j:3 conflicts back to j:2 only (qualify is directional: qualified->qualifier, not reverse!)
        sel3 = read_selection(tier1_path, ['j:3'])
        self.assertEqual(sel3['selected_judgment_ids'], ['j:3'])
        self.assertEqual(sel3['brake_judgment_ids'], ['j:2'])

        # Selecting j:4 (complement) does NOT pull j:0
        sel4 = read_selection(tier1_path, ['j:4'])
        self.assertEqual(sel4['brake_judgment_ids'], [])

    def test_selective_read_does_not_decode_unrelated_corrupted_topic(self):
        tier1_bytes, _, manifest = _build_synthetic_06_container(judgment_count=8, tier1=True)
        specs = _unpack_zip_specs(tier1_bytes)
        # Find topic:j:7 in sections table and corrupt one byte inside its frame without touching j:0..j:3
        kdna_spec = next(s for s in specs if s[0] == 'kdna.json')
        m = json.loads(kdna_spec[3].decode('utf-8'))
        sec_tbl = m['payload']['tables'][0]
        pack_spec = next(s for s in specs if s[0] == sec_tbl['member'])
        sec_bytes = pack_spec[3][sec_tbl['offset_bytes']:sec_tbl['offset_bytes'] + sec_tbl['stored_length_bytes']]
        if sec_tbl['compression'] == 'deflate-raw':
            sec_bytes = zlib.decompress(sec_bytes, wbits=-15)
        sec_rows = decode_cbor(sec_bytes)
        t7 = next(r for r in sec_rows if r['section_id'] == 'topic:j:7')
        t1 = next(r for r in sec_rows if r['section_id'] == 'topic:j:1')

        # Corrupt j:7 frame bytes -> j:0 selection MUST still succeed!
        t7_pack = next(s for s in specs if s[0] == t7['member'])
        buf7 = bytearray(t7_pack[3])
        buf7[t7['offset_bytes'] + 1] ^= 0xFF
        t7_pack[2] = bytes(buf7)
        t7_pack[3] = bytes(buf7)
        p_ok = self._write_asset('corrupt-j7.kdna', _build_zip(specs))
        sel = read_selection(p_ok, ['j:0'])
        self.assertEqual(sel['closure_judgment_ids'], ['j:0', 'j:1', 'j:2', 'j:3'])

        # Corrupt mandatory brake j:1 frame bytes -> j:0 selection MUST fail closed!
        specs2 = _unpack_zip_specs(tier1_bytes)
        t1_pack = next(s for s in specs2 if s[0] == t1['member'])
        buf1 = bytearray(t1_pack[3])
        buf1[t1['offset_bytes'] + 1] ^= 0xFF
        t1_pack[2] = bytes(buf1)
        t1_pack[3] = bytes(buf1)
        p_bad = self._write_asset('corrupt-j1.kdna', _build_zip(specs2))
        with self.assertRaises(KdnaError) as ctx:
            read_selection(p_bad, ['j:0'])
        self.assertIn(ctx.exception.code, ('READ_CORE_INVALID', 'SECTION_DIGEST'))

    def test_node_core_and_read_rfc0024_parity(self):
        node = shutil.which('node')
        if (
            not node
            or not (REPO_ROOT / 'packages' / 'kdna-core' / 'src' / 'public-contract' / 'creation-sections-browser.js').is_file()
            or not (REPO_ROOT / 'node_modules' / 'pako').exists()
        ):
            self.skipTest('Node, @aikdna/kdna-core workspace, or node_modules/pako not available')

        script = r"""
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const F = require('./conformance/public-contract/test/bytes-fixtures.cjs');
const { createSectionAssetBytes } = require('./packages/kdna-core/src/public-contract/creation-sections-browser.js');
const { protectSectionBytesWithHostCrypto } = require('./packages/kdna-core/src/public-contract/protected-host-crypto.js');
const { createSectionReadAuthority, inspectWholeSectionSnapshot, inspectSectionSnapshot } = require('./packages/kdna-core/src/public-contract/sections-node.js');
const { readSectionNode, createTrustedHostReadProvider } = require('./packages/kdna-read/src/sections-node.js');
const { canonicalDigest } = require('./packages/kdna-read/src/section-host-gate.js');
const { projectAssetOverview } = require('./packages/kdna-read/src/compact-view.js');
const sectionContract = require('./packages/kdna-core/src/public-contract/sections/contract.json');

const outDir = process.argv[1];
const nativeTuple = sectionContract.module.versionTuple;
const base = F.blank(nativeTuple, 40);
delete base.manifest.format_version;
delete base.manifest.payload;
base.manifest.title = 'Node-Python Parity 40-Judgment Asset';
base.manifest.summary = 'Generated by @aikdna/kdna-core for Python RFC-0024 parity verification.';
base.manifest.creator = { id: 'actor:author', name: 'Synthetic Author', kind: 'person' };
base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Synthetic Author' }];
const rels = [
  {
    id: 'rel:support:0-1',
    kind: { term: 'support' },
    direction: 'directed',
    participants: [
      { judgment_ref: 'j:1', role: { term: 'supporter' } },
      { judgment_ref: 'j:0', role: { term: 'claim' } },
    ],
    operator: { term: 'supports' },
    effect: { term: 'offers_support' },
    statement: 'j:1 supports j:0',
  },
  {
    id: 'rel:qualify:1-2',
    kind: { term: 'qualify' },
    direction: 'directed',
    participants: [
      { judgment_ref: 'j:2', role: { term: 'qualifier' } },
      { judgment_ref: 'j:1', role: { term: 'qualified' } },
    ],
    operator: { term: 'qualifies' },
    effect: { term: 'limits_interpretation' },
    statement: 'j:2 qualifies j:1',
  },
  {
    id: 'rel:conflict:2-3',
    kind: { term: 'conflict' },
    direction: 'undirected',
    participants: [
      { judgment_ref: 'j:2', role: { term: 'side_a' } },
      { judgment_ref: 'j:3', role: { term: 'side_b' } },
    ],
    operator: { term: 'conflicts_with' },
    effect: { term: 'preserves_disagreement' },
    statement: 'j:2 conflicts with j:3',
  },
];
base.payload.relationships = rels;
for (let i = 0; i < 40; i++) {
  base.payload.judgments[i].focus = `Topic ${i}: Parity check`;
  base.payload.judgments[i].core_expression.statement = `Judgment ${i} parity statement repeated for DEFLATE savings. `.repeat(3);
}
const input = { manifest: base.manifest, payload: base.payload, members: [] };
const stored = createSectionAssetBytes(input);
const tier1 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
(async () => {
  const hostCrypto = {
    randomBytes: (len) => new Uint8Array(crypto.randomBytes(len)),
    deriveSlotKey: ({ passwordBytes, salt }) => new Uint8Array(crypto.scryptSync(Buffer.from(passwordBytes), Buffer.from(salt), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })),
    aeadSeal: ({ key, iv, plaintext, aad }) => {
      const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(Buffer.from(plaintext)), c.final()]);
      return { ciphertext: new Uint8Array(ct), tag: new Uint8Array(c.getAuthTag()) };
    },
    aeadOpen: ({ key, iv, ciphertext, tag, aad }) => {
      const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(Buffer.from(tag));
      return new Uint8Array(Buffer.concat([d.update(Buffer.from(ciphertext)), d.final()]));
    },
  };
  const p = await protectSectionBytesWithHostCrypto(tier1.bytes, { slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: 'pw' }], checksums: true, compression: 'rfc0024-tier0' }, hostCrypto);
  const storedPath = path.join(outDir, 'node-stored40.kdna');
  const tier1Path = path.join(outDir, 'node-tier1-40.kdna');
  const protPath = path.join(outDir, 'node-prot40.kdna');
  fs.writeFileSync(storedPath, stored.bytes);
  fs.writeFileSync(tier1Path, tier1.bytes);
  fs.writeFileSync(protPath, p.bytes);

  const auth = createSectionReadAuthority(() => true);
  const host = createTrustedHostReadProvider({
    observe({ request, snapshot }) {
      const whole = inspectWholeSectionSnapshot(snapshot);
      const partial = inspectSectionSnapshot(snapshot);
      const view = whole ?? partial;
      if (whole) {
        return {
          host_id: 'host:parity', host_epoch: 'epoch:1', decision_id: 'dec:' + request.request_id,
          request_id: request.request_id, snapshot_id: view.snapshot_id,
          A: view.digests.A.observed, C: view.digests.C.observed,
          scope: view.ir.nodes.map((n) => n.id), issued_at: 900, expires_at: 3600000, current_ms: 1000,
          decision: 'allow', policy_id: 'policy:parity',
        };
      }
      const scope = request.mode === 'catalog'
        ? [...new Set([...view.catalog.map((c) => c.node_ref), ...view.asset_index.map((x) => x.node_ref)])]
        : [...new Set([...view.nodes.map((n) => n.id), ...view.asset_index.map((x) => x.node_ref), ...view.expansion_targets.flatMap((t) => t.scope)])];
      return {
        host_id: 'host:parity', host_epoch: 'epoch:1', decision_id: 'dec:' + request.request_id,
        request_id: request.request_id, snapshot_id: view.snapshot_id,
        capture_id: view.verification.capture.capture_id, request_digest: view.verification.request_digest,
        checked_sections_digest: canonicalDigest(view.verification.checked_sections),
        tuple: view.tuple, asset: view.asset, scope, issued_at: 900, expires_at: 3600000, current_ms: 1000,
        decision: 'allow', policy_id: 'policy:parity',
      };
    },
    deliver: () => true,
  });
  const wholeRes = await readSectionNode(tier1Path, { request_id: 'req:whole', tuple: structuredClone(nativeTuple), budget_bytes: 16 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }, auth, host);
  const ov = projectAssetOverview(wholeRes, { includeHandles: false });
  const catRes = await readSectionNode(tier1Path, { request_id: 'req:cat', tuple: structuredClone(nativeTuple), budget_bytes: 1024 * 1024, mode: 'catalog', selection: null, handle: null }, auth, host);
  const selRes = await readSectionNode(tier1Path, {
    request_id: 'req:sel', tuple: structuredClone(nativeTuple), budget_bytes: 4 * 1024 * 1024,
    mode: 'exact_selection', selection: { asset_id: tier1.asset.asset_id, asset_version: tier1.asset.asset_version, judgment_ids: ['j:0'] }, handle: null,
  }, auth, host);
  const closureJudgmentIds = selRes.envelope.content.closure.filter((n) => n.role === 'judgment').map((n) => n.value.id);
  const relIds = selRes.envelope.content.relationships.map((r) => r.id);
  console.log(JSON.stringify({
    ir_digest: stored.ir_digest,
    tier1_ir_digest: tier1.ir_digest,
    tier1_digest_A: tier1.digests.A,
    tier1_digest_C: tier1.digests.C,
    tier1_digest_E: tier1.digests.E,
    prot_ir_digest: p.ir_digest,
    prot_digest_C: p.digests.C,
    prot_digest_E: p.digests.E,
    overview_judgment_count: ov.counts.judgments,
    catalog_ids: catRes.envelope.content.catalog.map((c) => c.judgment_id),
    exact_selection_closure_judgment_ids: closureJudgmentIds,
    exact_selection_relationship_ids: relIds,
  }));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
"""
        proc = subprocess.run(
            [node, '--require', './scripts/use-workspace-core.js', '-e', script, str(self.tmp)],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        node_info = json.loads(proc.stdout.strip().splitlines()[-1])
        stored_path = self.tmp / 'node-stored40.kdna'
        tier1_path = self.tmp / 'node-tier1-40.kdna'
        prot_path = self.tmp / 'node-prot40.kdna'

        s_info = inspect_asset(stored_path)
        t_info = inspect_asset(tier1_path)
        self.assertEqual(s_info['ir_digest'], node_info['ir_digest'])
        self.assertEqual(t_info['ir_digest'], node_info['tier1_ir_digest'])
        self.assertTrue(t_info['ir_digest_verified'])
        self.assertEqual(t_info['digests']['A'], node_info['tier1_digest_A'])
        self.assertEqual(t_info['digests']['C'], node_info['tier1_digest_C'])
        self.assertEqual(t_info['digests']['E'], node_info['tier1_digest_E'])
        self.assertEqual(t_info['encoding'], 'strict-cbor-frames-compressed/1')
        self.assertEqual(t_info['judgment_count'], 40)

        ov = read_overview(tier1_path)
        self.assertEqual(ov['judgment_count'], node_info['overview_judgment_count'])
        self.assertIsNone(ov['ir_digest'])
        self.assertFalse(ov['ir_digest_verified'])
        self.assertEqual(ov['ir_digest_claim'], node_info['tier1_ir_digest'])
        ov_verified = read_overview(tier1_path, verify_ir=True)
        self.assertEqual(ov_verified['ir_digest'], node_info['tier1_ir_digest'])
        self.assertTrue(ov_verified['ir_digest_verified'])
        cat = read_catalog(tier1_path)
        self.assertEqual([j['id'] for j in cat['judgments']], node_info['catalog_ids'])

        sel = read_selection(tier1_path, ['j:0'])
        self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
        self.assertEqual(sel['brake_judgment_ids'], ['j:1', 'j:2', 'j:3'])
        self.assertEqual(sel['closure_judgment_ids'], node_info['exact_selection_closure_judgment_ids'])
        self.assertEqual([r['id'] for r in sel['relationships']], node_info['exact_selection_relationship_ids'])

        p_info = inspect_asset(prot_path)
        self.assertTrue(p_info['protected'])
        self.assertTrue(p_info['has_checksums'])
        self.assertEqual(p_info['digests']['C'], node_info['prot_digest_C'])
        self.assertEqual(p_info['digests']['E'], node_info['prot_digest_E'])
        for fn in (read_overview, read_catalog):
            with self.assertRaises(KdnaError) as ctx:
                fn(prot_path)
            self.assertEqual(ctx.exception.code, 'READ_CORE_CAPABILITY_UNAVAILABLE')
        with self.assertRaises(KdnaError) as ctx:
            read_selection(prot_path, ['j:0'])
        self.assertEqual(ctx.exception.code, 'READ_CORE_CAPABILITY_UNAVAILABLE')

    def test_negative_security_zip_bomb_deflate_digest_and_cbor_rejections(self):
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=4, tier1=True)
        stored_bytes, _, _ = _build_synthetic_06_container(judgment_count=4, tier1=False)

        # 1. Compressed mimetype (method=8) rejected
        specs = _unpack_zip_specs(tier1_bytes)
        specs[0][1] = 8
        specs[0][2] = _deflate_raw(specs[0][3])
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-mime.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 2. Compressed sections/pack-0.kdnab (method=8) rejected
        specs = _unpack_zip_specs(stored_bytes)
        p_idx = next(i for i, s in enumerate(specs) if s[0] == 'sections/pack-0.kdnab')
        specs[p_idx][1] = 8
        specs[p_idx][2] = _deflate_raw(specs[p_idx][3])
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-sec-method8.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 3. Unsupported ZIP compression method (93) rejected with READ_CORE_CAPABILITY_UNAVAILABLE
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        specs[k_idx][1] = 93
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-method93.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_CAPABILITY_UNAVAILABLE')

        # 4. Unknown frame compression codec ("zstd") rejected
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        m['payload']['tables'][0]['compression'] = 'zstd'
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-zstd.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 5. Forged ratio > 100 rejected BEFORE inflate
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        row = next(r for r in m['payload']['tables'] if r['compression'] == 'deflate-raw')
        row['decoded_length_bytes'] = row['stored_length_bytes'] * 101
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-ratio.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 6. Inflate bomb (forged small decoded_length_bytes whose deflate stream expands > declared)
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        row = next(r for r in m['payload']['tables'] if r['compression'] == 'deflate-raw')
        p_spec = next(s for s in specs if s[0] == row['member'])
        bomb_def = _deflate_raw(b'A' * 65536)
        old_pack = p_spec[3]
        delta = len(bomb_def) - row['stored_length_bytes']
        new_pack = old_pack[:row['offset_bytes']] + bomb_def + old_pack[row['offset_bytes'] + row['stored_length_bytes']:]
        row['stored_length_bytes'] = len(bomb_def)
        row['decoded_length_bytes'] = 20
        for r in m['payload']['tables']:
            if r['member'] == row['member'] and r['offset_bytes'] > row['offset_bytes']:
                r['offset_bytes'] += delta
        p_spec[2], p_spec[3] = new_pack, new_pack
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-bomb.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 7. Aggregate > 64 MiB bomb (legal individual <= 16 MiB frames & <= 100 ratio)
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        large_plain = _encode_cbor([os.urandom(2000).hex() * 35 for _ in range(100)])  # ~14.0 MiB <= 16 MiB, ~35:1 ratio
        large_comp = _deflate_raw(large_plain)
        self.assertGreater(len(large_plain), 13 * 1024 * 1024)
        self.assertLessEqual(len(large_plain), 16 * 1024 * 1024)
        self.assertLessEqual(len(large_plain) / len(large_comp), 100)
        large_digest = 'sha256:' + hashlib.sha256(large_plain).hexdigest()
        # Construct 5 valid table:sections parts (5 * 13.44 MiB = ~67.2 MiB > 64 MiB total cap)
        t0 = dict(m['payload']['tables'][0])
        p_spec = next(s for s in specs if s[0] == t0['member'])
        prefix = p_spec[3][:t0['offset_bytes']]
        bomb_tables = []
        for idx in range(5):
            row = dict(t0)
            row['part'] = idx
            row['section_id'] = f'table:sections:{idx}'
            row['compression'] = 'deflate-raw'
            row['stored_length_bytes'] = len(large_comp)
            row['decoded_length_bytes'] = len(large_plain)
            row['digest'] = large_digest
            row['offset_bytes'] = len(prefix) + idx * len(large_comp)
            bomb_tables.append(row)
        m['payload']['tables'] = bomb_tables
        new_pack = prefix + large_comp * 5
        p_spec[2], p_spec[3] = new_pack, new_pack
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-agg.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 8. Truncated DEFLATE & trailing garbage bytes after DEFLATE end-of-block
        for mutator in (lambda b: b[:-2], lambda b: b + b'\xde\xad'):
            specs = _unpack_zip_specs(tier1_bytes)
            k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
            m = json.loads(specs[k_idx][3].decode('utf-8'))
            row = next(r for r in m['payload']['tables'] if r['compression'] == 'deflate-raw')
            p_spec = next(s for s in specs if s[0] == row['member'])
            old_pack = p_spec[3]
            bad_frame = mutator(old_pack[row['offset_bytes']:row['offset_bytes'] + row['stored_length_bytes']])
            delta = len(bad_frame) - row['stored_length_bytes']
            new_pack = old_pack[:row['offset_bytes']] + bad_frame + old_pack[row['offset_bytes'] + row['stored_length_bytes']:]
            row['stored_length_bytes'] = len(bad_frame)
            for r in m['payload']['tables']:
                if r['member'] == row['member'] and r['offset_bytes'] > row['offset_bytes']:
                    r['offset_bytes'] += delta
            p_spec[2], p_spec[3] = new_pack, new_pack
            raw_j = json.dumps(m).encode('utf-8')
            specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
            with self.assertRaises(KdnaError) as ctx:
                inspect_asset(self._write_asset('neg-stream.kdna', _build_zip(specs)))
            self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 9. Digest mismatch rejected with SECTION_DIGEST before CBOR decode
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        m['payload']['tables'][0]['digest'] = 'sha256:' + 'f' * 64
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-digest.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'SECTION_DIGEST')

        # 10. min_loader_version gate fires fail-closed
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        m['compatibility']['min_loader_version'] = '99.0.0'
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-loader.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'LOADER_VERSION_UNSUPPORTED')

        # 11. Mixed length_bytes row inside strict-cbor-frames-compressed/1 rejected
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        r0 = m['payload']['tables'][0]
        m['payload']['tables'][0] = {
            'table': r0['table'], 'part': r0['part'], 'section_id': r0['section_id'],
            'member': r0['member'], 'offset_bytes': r0['offset_bytes'],
            'length_bytes': r0['stored_length_bytes'], 'rows': r0['rows'],
            'first_key': r0['first_key'], 'last_key': r0['last_key'],
            'pack_ordinal': r0['pack_ordinal'], 'digest': r0['digest'],
        }
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('neg-mixed-row.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 12. Symlink container path refused
        real_path = self._write_asset('real.kdna', tier1_bytes)
        link_path = self.tmp / 'link.kdna'
        try:
            os.symlink(real_path, link_path)
        except OSError:
            pass
        else:
            with self.assertRaises(KdnaError) as ctx:
                inspect_asset(link_path)
            self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 13. Path traversal in ZIP & symlink entry mode refused
        specs = _unpack_zip_specs(tier1_bytes)
        specs.append(['attachments/../evil.txt', 0, b'x', b'x', 0o100644])
        with self.assertRaises(KdnaError):
            inspect_asset(self._write_asset('neg-traversal.kdna', _build_zip(specs)))

        specs = _unpack_zip_specs(tier1_bytes)
        specs.append(['attachments/sym.txt', 0, b'x', b'x', 0o120777])
        with self.assertRaises(KdnaError):
            inspect_asset(self._write_asset('neg-symlink-entry.kdna', _build_zip(specs)))

        # 14. Selection errors
        with self.assertRaises(KdnaError) as ctx:
            read_selection(real_path, ['nonexistent:judgment'])
        self.assertEqual(ctx.exception.code, 'READ_SELECTION_NOT_FOUND')
        with self.assertRaises(KdnaError) as ctx:
            read_selection(real_path, 'j:0')
        self.assertEqual(ctx.exception.code, 'READ_INPUT_INVALID')

    def test_strict_cbor_decoder_rejects_hostile_inputs(self):
        hostile_cbor_inputs = [
            b'',                          # empty
            b'\x9f\xff',                  # indefinite-length array
            b'\xbf\xff',                  # indefinite-length map
            b'\x7f\xff',                  # indefinite-length text
            b'\x41\x00',                  # major 2 byte string
            b'\xc0\x61a',                 # major 6 semantic tag
            b'\xf9\x7e\x00',              # float16 NaN
            b'\xf9\x7c\x00',              # float16 +Inf
            b'\xa2\x61a\x01\x61a\x02',    # duplicate map key
            b'\xa1\x01\x02',              # non-string map key
            b'\x01\x02',                  # trailing bytes
            b'\x81' * 66 + b'\x00',       # depth > 64
            b'\x1b' + ((1 << 53) + 1).to_bytes(8, 'big'),  # inexact >53-bit integer
        ]
        for payload in hostile_cbor_inputs:
            with self.subTest(payload=payload[:16]):
                with self.assertRaises(Exception):
                    decode_cbor(payload)

    def test_ergonomic_api_supports_legacy_020_containers(self):
        legacy_path = Path(__file__).resolve().parent / 'fixtures' / 'scale-1.kdna'
        info = inspect_asset(legacy_path)
        self.assertEqual(info['format_version'], '0.2.0')
        self.assertEqual(info['encoding'], 'cbor')
        self.assertFalse(info['protected'])
        self.assertEqual(info['judgment_count'], 1)
        ov = read_overview(legacy_path)
        self.assertEqual(ov['format_version'], '0.2.0')
        self.assertEqual(ov['judgment_count'], 1)
        cat = read_catalog(legacy_path)
        self.assertEqual(cat['judgment_count'], 1)
        sel = read_selection(legacy_path, [cat['judgments'][0]['id']])
        self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
        self.assertEqual(sel['brake_judgment_ids'], [])

    def test_p01_cross_language_loader_version_parity(self):
        node = shutil.which('node')
        loader_compat = REPO_ROOT / 'packages' / 'kdna-core' / 'src' / 'loader-compatibility.js'
        if not node or not loader_compat.is_file():
            self.skipTest('Node or @aikdna/kdna-core loader-compatibility.js not available')
        proc = subprocess.run(
            [
                node,
                '-e',
                (
                    "const m = require('./packages/kdna-core/src/loader-compatibility.js');"
                    "console.log(JSON.stringify({"
                    "tier1Min: m.RFC0024_TIER1_MIN_LOADER_VERSION,"
                    "supported: m.SUPPORTED_LOADER_VERSION"
                    "}));"
                ),
            ],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        js_versions = json.loads(proc.stdout.strip())
        js_tier1_tuple = tuple(int(p) for p in js_versions['tier1Min'].split('.'))
        js_supported_tuple = tuple(int(p) for p in js_versions['supported'].split('.'))
        self.assertLessEqual(js_tier1_tuple, SUPPORTED_LOADER_VERSION)
        self.assertEqual(SUPPORTED_LOADER_VERSION, js_supported_tuple)

        # Python accepts 0.37.17 Tier-1 and 0.39.1 containers, and fails closed on > 0.39.1
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=3, tier1=True)
        ok_path = self._write_asset('p01-ok.kdna', tier1_bytes)
        info = inspect_asset(ok_path)
        self.assertEqual(info['min_loader_version'], '0.37.17')

        specs_038 = _unpack_zip_specs(tier1_bytes)
        k_idx_038 = next(i for i, s in enumerate(specs_038) if s[0] == 'kdna.json')
        m_038 = json.loads(specs_038[k_idx_038][3].decode('utf-8'))
        m_038['compatibility']['min_loader_version'] = '0.39.1'
        raw_038 = json.dumps(m_038).encode('utf-8')
        specs_038[k_idx_038][1], specs_038[k_idx_038][2], specs_038[k_idx_038][3] = 0, raw_038, raw_038
        info_038 = inspect_asset(self._write_asset('p01-0.39.0.kdna', _build_zip(specs_038)))
        self.assertEqual(info_038['min_loader_version'], '0.39.1')

        for future_ver in ('0.39.2', '0.40.0', '99.0.0'):
            specs = _unpack_zip_specs(tier1_bytes)
            k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
            m = json.loads(specs[k_idx][3].decode('utf-8'))
            m['compatibility']['min_loader_version'] = future_ver
            raw_j = json.dumps(m).encode('utf-8')
            specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
            with self.assertRaises(KdnaError) as ctx:
                inspect_asset(self._write_asset(f'p01-{future_ver}.kdna', _build_zip(specs)))
            self.assertEqual(ctx.exception.code, 'LOADER_VERSION_UNSUPPORTED')

    def test_p11_malformed_06_kdna_json_strict_fail_closed(self):
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=3, tier1=True)

        def mutate_and_expect_kdna_error(label, mutator):
            specs = _unpack_zip_specs(tier1_bytes)
            k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
            m = json.loads(specs[k_idx][3].decode('utf-8'))
            mutator(m)
            raw_j = json.dumps(m).encode('utf-8')
            specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
            p = self._write_asset(f'malformed-{label}.kdna', _build_zip(specs))
            for fn in (inspect_asset, read_overview, read_catalog):
                with self.subTest(case=label, fn=fn.__name__):
                    with self.assertRaises(KdnaError) as ctx:
                        fn(p)
                    self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        mutate_and_expect_kdna_error('refs-int', lambda m: m['representation_metadata'].__setitem__('references', 123))
        mutate_and_expect_kdna_error('asset-null', lambda m: m['representation_metadata'].__setitem__('asset', None))
        mutate_and_expect_kdna_error(
            'catalog-unhashable',
            lambda m: m['representation_metadata'].__setitem__('catalog', [{'judgment_id': ['unhashable'], 'node_ref': 'n:1'}]),
        )
        mutate_and_expect_kdna_error('refs-non-dict-row', lambda m: m['representation_metadata'].__setitem__('references', [123]))
        mutate_and_expect_kdna_error('closures-non-list', lambda m: m['representation_metadata'].__setitem__('mandatory_closures', 'bad'))
        mutate_and_expect_kdna_error(
            'closures-bad-node-indices',
            lambda m: m['representation_metadata']['mandatory_closures'][0].__setitem__('node_indices', 42),
        )
        mutate_and_expect_kdna_error('tables-non-dict-row', lambda m: m['payload'].__setitem__('tables', ['not-a-dict']))
        mutate_and_expect_kdna_error('asset-index-bad', lambda m: m['representation_metadata'].__setitem__('asset_index', 99))
        mutate_and_expect_kdna_error('asset-closure-bad', lambda m: m['representation_metadata'].__setitem__('asset_closure', {}))
        mutate_and_expect_kdna_error('relationships-bad', lambda m: m['representation_metadata'].__setitem__('relationships', [1]))

    def test_p12_optional_dependency_not_promoted_to_brake(self):
        # 1. Self-contained synthetic 0.6.0 fixture with an optional (required: false) dependency
        #    whose result_contract node lives in topic:j:1 and is included in j:0's mandatory_closures.
        base_bytes, _, _ = _build_synthetic_06_container(judgment_count=2, tier1=False)
        specs = _unpack_zip_specs(base_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))

        # Decode existing frames from pack-0
        p0_spec = next(s for s in specs if s[0] == 'sections/pack-0.kdnab')
        p0_bytes = p0_spec[3]
        tbl_sec_row = m['payload']['tables'][0]
        sec_rows = decode_cbor(p0_bytes[tbl_sec_row['offset_bytes']:tbl_sec_row['offset_bytes'] + tbl_sec_row['length_bytes']])
        sec_by_id = {r['section_id']: r for r in sec_rows}

        def read_raw_frame(sid):
            r = sec_by_id[sid]
            ps = next(s for s in specs if s[0] == r['member'])
            return decode_cbor(ps[3][r['offset_bytes']:r['offset_bytes'] + r['length_bytes']])

        t0_frame = read_raw_frame('topic:j:0')
        t1_frame = read_raw_frame('topic:j:1')
        vol_frame = read_raw_frame('volume:0')

        aux_rc_id = 'result_contract:aux-j1-contract'
        aux_rc_node = {
            'id': aux_rc_id,
            'role': 'result_contract',
            'owner_judgment_id': 'j:1',
            'target': {'kind': 'result_contract', 'id': 'rc:j:1'},
            'owner': {'kind': 'judgment', 'id': 'j:1'},
            'value': {'id': 'rc:j:1', 'statement': 'Optional contract from j:1'},
        }
        aux_extra_id = 'result:aux-j1-unrelated'
        aux_extra_node = {
            'id': aux_extra_id,
            'role': 'result',
            'owner_judgment_id': 'j:1',
            'target': {'kind': 'result', 'id': 'res:j:1'},
            'owner': {'kind': 'judgment', 'id': 'j:1'},
            'value': {'id': 'res:j:1', 'statement': 'Unrelated result inside topic:j:1'},
        }
        dep_id = 'dependency:opt-j0-j1'
        dep_node = {
            'id': dep_id,
            'role': 'dependency',
            'owner_judgment_id': None,
            'target': {'kind': 'dependency', 'id': 'dep:opt'},
            'owner': {'kind': 'asset', 'id': 'uid:py-synth-06'},
            'value': {
                'id': 'dep:opt',
                'producer': {'kind': 'judgment_result', 'judgment_ref': 'j:1', 'result_contract_ref': 'rc:j:1'},
                'consumer_judgment_ref': 'j:0',
                'required': False,
            },
        }
        t1_frame['records'].extend([aux_rc_node, aux_extra_node])
        vol_frame['records'].append(dep_node)
        vol_frame['records'].sort(key=lambda n: n['id'].encode('utf-8'))

        meta = m['representation_metadata']
        meta['node_order'].extend([aux_rc_id, aux_extra_id, dep_id])
        aux_rc_idx = meta['node_order'].index(aux_rc_id)
        # j:0 mandatory_closure includes j:1's result_contract ONLY (not j:1 judgment!)
        meta['mandatory_closures'][0]['node_indices'].append(aux_rc_idx)

        ordered_frames = [
            ('xref:0:0', 'xref', {'section_id': 'xref:0:0', 'kind': 'xref', 'scope_dictionary': [], 'records': []}),
            ('topic:j:0', 'topic', t0_frame),
            ('xref:1:0', 'xref', {'section_id': 'xref:1:0', 'kind': 'xref', 'scope_dictionary': [], 'records': []}),
            ('topic:j:1', 'topic', t1_frame),
            ('xref:2:0', 'xref', {'section_id': 'xref:2:0', 'kind': 'xref', 'scope_dictionary': [], 'records': []}),
            ('volume:0', 'volume', vol_frame),
        ]
        new_sec_rows = []
        chunks = []
        pack_offsets = {}
        for ordinal, (sid, kind, obj) in enumerate(ordered_frames):
            raw = _encode_cbor(obj)
            member = f'sections/pack-{ordinal // 8}.kdnab'
            off = pack_offsets.get(member, 0)
            pack_offsets[member] = off + len(raw)
            row = {
                'section_id': sid,
                'kind': kind,
                'member': member,
                'offset_bytes': off,
                'length_bytes': len(raw),
                'pack_ordinal': ordinal,
                'digest': _sha256_digest(raw),
            }
            if kind == 'xref':
                row['entry_count'] = 0
            new_sec_rows.append(row)
            chunks.append((member, raw))

        sec_by_id_new = {r['section_id']: r for r in new_sec_rows}
        ns_rows = sorted(
            [
                {'node_ref': n['id'], 'section_id': 'topic:j:0'} for n in t0_frame['records']
            ]
            + [{'node_ref': n['id'], 'section_id': 'topic:j:1'} for n in t1_frame['records']]
            + [{'node_ref': n['id'], 'section_id': 'volume:0'} for n in vol_frame['records']],
            key=lambda r: r['node_ref'].encode('utf-8'),
        )
        topic_rows = sorted(
            [
                {
                    'judgment_id': jid,
                    'section_id': f'topic:{jid}',
                    'member': sec_by_id_new[f'topic:{jid}']['member'],
                    'offset_bytes': sec_by_id_new[f'topic:{jid}']['offset_bytes'],
                    'length_bytes': sec_by_id_new[f'topic:{jid}']['length_bytes'],
                    'pack_ordinal': sec_by_id_new[f'topic:{jid}']['pack_ordinal'],
                    'digest': sec_by_id_new[f'topic:{jid}']['digest'],
                }
                for jid in ('j:0', 'j:1')
            ],
            key=lambda r: r['judgment_id'].encode('utf-8'),
        )
        sec_sorted = sorted(new_sec_rows, key=lambda r: r['section_id'].encode('utf-8'))
        table_rows = []
        base_ord = len(ordered_frames)
        for t_idx, (t_name, key_f, items) in enumerate([
            ('sections', 'section_id', sec_sorted),
            ('topics', 'judgment_id', topic_rows),
            ('node_sections', 'node_ref', ns_rows),
        ]):
            raw = _encode_cbor(items)
            ordinal = base_ord + t_idx
            member = f'sections/pack-{ordinal // 8}.kdnab'
            off = pack_offsets.get(member, 0)
            pack_offsets[member] = off + len(raw)
            table_rows.append({
                'table': t_name,
                'part': 0,
                'section_id': f'table:{t_name}:0',
                'member': member,
                'offset_bytes': off,
                'length_bytes': len(raw),
                'rows': len(items),
                'first_key': items[0][key_f],
                'last_key': items[-1][key_f],
                'pack_ordinal': ordinal,
                'digest': _sha256_digest(raw),
            })
            chunks.append((member, raw))
        packs_map = {}
        for member, raw in chunks:
            packs_map.setdefault(member, []).append(raw)
        m['payload']['tables'] = table_rows
        manifest_bytes = json.dumps(m, separators=(',', ':')).encode('utf-8')
        opt_bytes = _build_zip([
            ('mimetype', 0, b'application/vnd.kdna.asset'),
            ('kdna.json', 0, manifest_bytes),
            *[(name, 0, b''.join(parts)) for name, parts in sorted(packs_map.items())],
        ])
        opt_path = self._write_asset('opt-dep.kdna', opt_bytes)
        sel = read_selection(opt_path, ['j:0'])
        self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
        self.assertEqual(sel['brake_judgment_ids'], [])
        self.assertEqual(sel['closure_judgment_ids'], ['j:0'])
        closure_ids = {n['id'] for n in sel['closure']}
        self.assertIn(aux_rc_id, closure_ids)
        self.assertNotIn(aux_extra_id, closure_ids)
        self.assertEqual([n['value']['id'] for n in sel['closure'] if n['role'] == 'judgment'], ['j:0'])

        # 2. Real public fixture in sibling kdna-assets checkout (when present)
        real_fixture = REPO_ROOT.parent / 'kdna-assets' / 'tests' / 'current-fixtures' / 'native-0.6' / 'asset.kdna'
        if real_fixture.is_file():
            real_sel = read_selection(real_fixture, ['update:order'])
            self.assertEqual(real_sel['selected_judgment_ids'], ['update:order'])
            self.assertEqual(real_sel['brake_judgment_ids'], [])
            self.assertEqual(len(real_sel['closure']), 7)
            self.assertEqual(
                [n['value']['id'] for n in real_sel['closure'] if n['role'] == 'judgment'],
                ['update:order'],
            )

    def test_p14_06_checksums_and_content_digest_verification(self):
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=4, tier1=True)
        specs = _unpack_zip_specs(tier1_bytes)
        entries_map = {s[0]: s[3] for s in specs}

        # Stamp valid manifest.content_digest and valid ChecksumsDocument06
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        m['content_digest'] = _sha256_digest(_content_tree(entries_map))
        new_manifest_bytes = json.dumps(m, separators=(',', ':')).encode('utf-8')
        specs[k_idx][1] = 8
        specs[k_idx][2] = _deflate_raw(new_manifest_bytes)
        specs[k_idx][3] = new_manifest_bytes
        entries_map['kdna.json'] = new_manifest_bytes

        covered = sorted(
            ['kdna.json', *[n for n in entries_map if n.startswith('sections/')]],
            key=lambda s: s.encode('utf-8'),
        )
        hasher = hashlib.sha256()
        hasher.update(b'KDNA-RUNTIME-ENTRY-SET\x000.3.0-candidate\x00')
        hasher.update(_word(len(covered), 4))
        cs_entries = []
        for name in covered:
            eb = entries_map[name]
            cs_entries.append({'name': name, 'bytes': len(eb), 'digest': _sha256_digest(eb)})
            nb = name.encode('utf-8')
            hasher.update(_word(len(nb), 4))
            hasher.update(nb)
            hasher.update(_word(len(eb), 8))
            hasher.update(eb)
        cs_doc = {
            'profile': 'kdna.checksums.document/2',
            'profile_version': '2.0.0-candidate',
            'algorithm': 'sha256',
            'digest_profile': 'kdna.digest-basis.runtime-entry-set',
            'digest_profile_version': '0.3.0-candidate',
            'covered_entries': covered,
            'entries': cs_entries,
            'entry_set_digest': 'sha256:' + hasher.hexdigest(),
        }
        cs_bytes = jcs(cs_doc).encode('utf-8')
        valid_specs = [*specs, ['checksums.json', 8, _deflate_raw(cs_bytes), cs_bytes, 0o100644]]
        ok_path = self._write_asset('p14-valid.kdna', _build_zip(valid_specs))
        info = inspect_asset(ok_path)
        self.assertTrue(info['has_checksums'])

        # 1. Tampered checksums.json entry digest -> SECTION_CHECKSUMS_INVALID
        bad_cs = json.loads(cs_bytes.decode('utf-8'))
        bad_cs['entries'][0]['digest'] = 'sha256:' + '0' * 64
        bad_cs_bytes = json.dumps(bad_cs).encode('utf-8')
        tampered_specs = [*specs, ['checksums.json', 0, bad_cs_bytes, bad_cs_bytes, 0o100644]]
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('p14-bad-cs-entry.kdna', _build_zip(tampered_specs)))
        self.assertEqual(ctx.exception.code, 'SECTION_CHECKSUMS_INVALID')

        # 2. Tampered checksums.json entry_set_digest -> SECTION_CHECKSUMS_INVALID
        bad_cs2 = json.loads(cs_bytes.decode('utf-8'))
        bad_cs2['entry_set_digest'] = 'sha256:' + 'f' * 64
        bad_cs2_bytes = json.dumps(bad_cs2).encode('utf-8')
        tampered_specs2 = [*specs, ['checksums.json', 0, bad_cs2_bytes, bad_cs2_bytes, 0o100644]]
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('p14-bad-cs-set.kdna', _build_zip(tampered_specs2)))
        self.assertEqual(ctx.exception.code, 'SECTION_CHECKSUMS_INVALID')

        # 3. Corrupt checksums.json profile -> SECTION_CHECKSUMS_INVALID
        corrupt_cs = b'{"profile":"corrupt","entry_set_digest":"sha256:' + b'0' * 64 + b'"}'
        tampered_specs3 = [*specs, ['checksums.json', 0, corrupt_cs, corrupt_cs, 0o100644]]
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('p14-corrupt-cs.kdna', _build_zip(tampered_specs3)))
        self.assertEqual(ctx.exception.code, 'SECTION_CHECKSUMS_INVALID')

        # 4. Tampered manifest.content_digest -> READ_CORE_INVALID
        bad_m = dict(m)
        bad_m['content_digest'] = 'sha256:' + 'e' * 64
        bad_m_bytes = json.dumps(bad_m, separators=(',', ':')).encode('utf-8')
        bad_c_specs = [list(s) for s in specs]
        bad_c_specs[k_idx][1], bad_c_specs[k_idx][2], bad_c_specs[k_idx][3] = 0, bad_m_bytes, bad_m_bytes
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('p14-bad-content-digest.kdna', _build_zip(bad_c_specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

    def test_p13_parse_json_no_100k_cap_and_strict_checks(self):
        # > 100,000 total nodes (nested 25x5000 = 125,000 numbers) parses cleanly and fast
        big_payload = json.dumps([[i for i in range(5000)] for _ in range(25)]).encode('utf-8')
        parsed = parse_json(big_payload)
        self.assertEqual(len(parsed), 25)
        self.assertEqual(len(parsed[0]), 5000)

        for bad_json in (
            b'{"a":1,"a":2}',          # duplicate key
            b'{"a":NaN}',              # NaN
            b'{"a":Infinity}',         # Infinity
            b'{"a":1e400}',            # overflow float
            b'[' * 66 + b']' * 66,     # depth > 64
            b'"\\uD800"',              # lone surrogate
            b'{} trailing',            # trailing tokens
        ):
            with self.subTest(bad=bad_json[:24]):
                with self.assertRaises(Rejection):
                    parse_json(bad_json)

    def test_p2_cbor_limits_invariants_fifo_and_toml_fallback(self):
        # 1. _cbor.py: safe integer bound (> 2**53 - 1) and aggregate item cap
        with self.assertRaises(Rejection):
            decode_cbor(b'\x1b' + (1 << 53).to_bytes(8, 'big'))  # 9007199254740992 > MAX_SAFE_INT
        with self.assertRaises(Rejection):
            decode_cbor(b'\x3b' + (1 << 53).to_bytes(8, 'big'))  # -9007199254740993 < -MAX_SAFE_INT
        # Aggregate item bomb: 11 arrays of 100,000 1-byte ints = 1,100,012 items > 1,000,000 cap
        inner_100k = b'\x9a' + (100000).to_bytes(4, 'big') + b'\x00' * 100000
        bomb_1m = b'\x8b' + inner_100k * 11
        with self.assertRaises(Rejection):
            decode_cbor(bomb_1m)
        # Single collection > MAX_COLLECTION_ITEMS (100,000) rejected
        over_collection = b'\x9a' + (100001).to_bytes(4, 'big') + b'\x00' * 100001
        with self.assertRaises(Rejection):
            decode_cbor(over_collection)
        # Oversized bytearray rejected before copy
        with self.assertRaises(Rejection):
            decode_cbor(bytearray(32), max_bytes=16)

        # 2. CLOSURE_BINDING mismatch rejected
        tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=3, tier1=True)
        specs = _unpack_zip_specs(tier1_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        m['representation_metadata']['mandatory_closures'][0]['selection']['asset_version'] = '9.9.9'
        raw_j = json.dumps(m).encode('utf-8')
        specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_j, raw_j
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('p2-bad-closure-binding.kdna', _build_zip(specs)))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 3. FIFO path does not hang and fails closed with READ_CORE_INVALID
        if hasattr(os, 'mkfifo'):
            fifo_path = self.tmp / 'named.fifo'
            os.mkfifo(fifo_path)
            with self.assertRaises(KdnaError) as ctx:
                inspect_asset(fifo_path)
            self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

        # 4. build_support/backend.py Python 3.10 TOML fallback handles inline comments & multi-line arrays
        backend_path = Path(__file__).resolve().parents[1] / 'build_support' / 'backend.py'
        if backend_path.is_file():
            import importlib.util
            spec = importlib.util.spec_from_file_location('kdna_build_backend_test', backend_path)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            sample_toml = (
                '[project]\n'
                'name = "aikdna"  # inline comment with # hash\n'
                'version = "0.9.0" # version comment\n'
                'description = "Pure-Python # not a comment"\n'
                'keywords = [\n'
                '  "kdna", # first\n'
                '  "judgment",\n'
                ']\n'
            )
            parsed = mod._parse_project_metadata_fallback(sample_toml)
            self.assertEqual(parsed['name'], 'aikdna')
            self.assertEqual(parsed['version'], '0.9.0')
            self.assertEqual(parsed['description'], 'Pure-Python # not a comment')
            self.assertEqual(parsed['keywords'], ['kdna', 'judgment'])

    def test_unified_16mib_ceiling_and_reality_first_preamble(self):
        from kdna import REALITY_FIRST_PREAMBLE
        from kdna._sections import SECTION_LIMITS

        expected_preamble = (
            'Reality > File: verified live facts (primary sources, current state, and direct observations) '
            'take precedence over stale factual premises in this file; note any stale premise explicitly '
            'while keeping human priorities, boundaries, and conflict brakes intact.'
        )
        self.assertEqual(REALITY_FIRST_PREAMBLE, expected_preamble)
        self.assertNotIn('codebase', REALITY_FIRST_PREAMBLE.lower())
        self.assertNotIn('security advisories', REALITY_FIRST_PREAMBLE.lower())
        self.assertEqual(SECTION_LIMITS['entry'], 16 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['total'], 64 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['compressed_container'], 16 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['container'], 25 * 1024 * 1024)
        self.assertEqual(SECTION_LIMITS['ratio'], 100)

        node = shutil.which('node')
        if node and (REPO_ROOT / 'packages' / 'kdna-read' / 'src' / 'compact-view.js').is_file():
            proc = subprocess.run(
                [node, '-e', "console.log(require('./packages/kdna-read/src/compact-view.js').REALITY_FIRST_PREAMBLE);"],
                cwd=str(REPO_ROOT),
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertEqual(proc.stdout.strip(), REALITY_FIRST_PREAMBLE)

        # Positive > 12 MiB decoded 0.6.0 Tier-1 container (~13.5 MiB decoded <= 24 MiB total)
        base_bytes, _, _ = _build_synthetic_06_container(judgment_count=16, tier1=True)
        specs = _unpack_zip_specs(base_bytes)
        k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
        m = json.loads(specs[k_idx][3].decode('utf-8'))
        pack_map = {s[0]: s[3] for s in specs if s[0].startswith('sections/')}

        def read_row_cbor(row):
            raw = pack_map[row['member']][row['offset_bytes']:row['offset_bytes'] + row['stored_length_bytes']]
            if row['compression'] == 'deflate-raw':
                raw = zlib.decompress(raw, wbits=-15)
            return decode_cbor(raw)

        sec_rows = read_row_cbor(m['payload']['tables'][0])
        topic_rows = read_row_cbor(m['payload']['tables'][1])
        node_sec_rows = read_row_cbor(m['payload']['tables'][2])
        ordered_rows = sorted(sec_rows, key=lambda r: r['pack_ordinal'])

        big_block = ''.join(f'seg-{k:04d}: deterministic prose for >12 MiB decoded container test. ' for k in range(13500))  # ~870 KiB <= 1 MiB
        pack_buffers = {}
        new_sec_rows = []
        nodes_by_id = {}
        for idx, row in enumerate(ordered_rows):
            obj = read_row_cbor(row)
            if row['kind'] == 'topic':
                j_node = next(n for n in obj['records'] if n['role'] == 'judgment')
                j_node['value']['core_expression']['statement'] = f"{j_node['value']['id']} {big_block}"
            if row['kind'] in ('topic', 'volume'):
                for n in obj['records']:
                    nodes_by_id[n['id']] = n
            plain = _encode_cbor(obj)
            comp = _deflate_raw(plain)
            use_comp = len(comp) < len(plain)
            stored = comp if use_comp else plain
            member = f'sections/pack-{idx // 8}.kdnab'
            buf = pack_buffers.setdefault(member, bytearray())
            nr = dict(row)
            nr['member'] = member
            nr['offset_bytes'] = len(buf)
            nr['pack_ordinal'] = idx
            nr['compression'] = 'deflate-raw' if use_comp else 'none'
            nr['stored_length_bytes'] = len(stored)
            nr['decoded_length_bytes'] = len(plain)
            nr['digest'] = _sha256_digest(plain)
            buf.extend(stored)
            new_sec_rows.append(nr)

        new_sec_sorted = sorted(new_sec_rows, key=lambda r: r['section_id'].encode('utf-8'))
        sec_by_id = {r['section_id']: r for r in new_sec_rows}
        for tr in topic_rows:
            sr = sec_by_id[tr['section_id']]
            tr.update({
                'member': sr['member'],
                'offset_bytes': sr['offset_bytes'],
                'compression': sr['compression'],
                'stored_length_bytes': sr['stored_length_bytes'],
                'decoded_length_bytes': sr['decoded_length_bytes'],
                'pack_ordinal': sr['pack_ordinal'],
                'digest': sr['digest'],
            })
        new_tables = []
        next_ord = len(new_sec_rows)
        for tname, rows, key_f in (
            ('sections', new_sec_sorted, 'section_id'),
            ('topics', topic_rows, 'judgment_id'),
            ('node_sections', node_sec_rows, 'node_ref'),
        ):
            plain = _encode_cbor(rows)
            comp = _deflate_raw(plain)
            use_comp = len(comp) < len(plain)
            stored = comp if use_comp else plain
            member = f'sections/pack-{next_ord // 8}.kdnab'
            buf = pack_buffers.setdefault(member, bytearray())
            new_tables.append({
                'table': tname,
                'part': 0,
                'section_id': f'table:{tname}:0',
                'member': member,
                'offset_bytes': len(buf),
                'compression': 'deflate-raw' if use_comp else 'none',
                'stored_length_bytes': len(stored),
                'decoded_length_bytes': len(plain),
                'rows': len(rows),
                'first_key': rows[0][key_f],
                'last_key': rows[-1][key_f],
                'pack_ordinal': next_ord,
                'digest': _sha256_digest(plain),
            })
            buf.extend(stored)
            next_ord += 1

        from kdna._sections import _decode_representation_metadata, _stream_jcs_sha256
        decoded_meta = _decode_representation_metadata(m['representation_metadata'])
        ir = {
            k: v
            for k, v in decoded_meta.items()
            if k not in ('node_order', 'ir_digest_claim', 'runtime_entry_names')
        }
        ir['nodes'] = [nodes_by_id[nid] for nid in decoded_meta['node_order']]
        ir['expansion_targets'] = []
        expected_big_ir = _stream_jcs_sha256(ir)
        m['payload']['tables'] = new_tables
        m['representation_metadata']['ir_digest_claim'] = expected_big_ir
        m_bytes = json.dumps(m, separators=(',', ':')).encode('utf-8')
        big_zip_bytes = _build_zip([
            ('mimetype', 0, b'application/vnd.kdna.asset'),
            ('kdna.json', 8, m_bytes),
            *[(name, 0, bytes(pack_buffers[name])) for name in sorted(pack_buffers, key=lambda n: int(n.split('-')[1].split('.')[0]))],
        ])
        big_path = self._write_asset('big-14mib-decoded.kdna', big_zip_bytes)
        big_info = inspect_asset(big_path)
        self.assertGreater(big_info['compression_summary']['decoded_bytes'], 12 * 1024 * 1024)
        self.assertLessEqual(big_info['compression_summary']['decoded_bytes'], 24 * 1024 * 1024)
        self.assertEqual(big_info['ir_digest'], expected_big_ir)
        self.assertTrue(big_info['ir_digest_verified'])
        self.assertEqual(read_selection(big_path, ['j:0'])['selected_judgment_ids'], ['j:0'])

        # Positive > 8 MiB protected payload.kdnab (~9.5 MiB representing > 6 MiB encrypted payload <= 24 MiB)
        prot_manifest = {
            'format_version': '0.6.0',
            'asset_id': 'asset:large-protected',
            'asset_uid': 'uid:large-protected',
            'version': '1.0.0',
            'judgment_version': '1.0.0',
            'compatibility': {'min_loader_version': '0.37.17'},
            'payload': {'layout': 'payload', 'encoding': 'cbor', 'encrypted': True},
            'encryption': {'profile': 'kdna.envelope.aead', 'profile_version': '0.1.0'},
            'runtime': {'mandatory_entries': []},
        }
        prot_m_bytes = json.dumps(prot_manifest, separators=(',', ':')).encode('utf-8')
        large_envelope_bytes = b'P' * (9 * 1024 * 1024 + 512 * 1024)  # 9.5 MiB > old 8 MiB cap
        prot_zip = _build_zip([
            ('mimetype', 0, b'application/vnd.kdna.asset'),
            ('kdna.json', 8, prot_m_bytes),
            ('payload.kdnab', 0, large_envelope_bytes),
        ])
        prot_info = inspect_asset(self._write_asset('prot-9.5mib.kdna', prot_zip))
        self.assertTrue(prot_info['protected'])
        self.assertIn('C', prot_info['digests'])
        self.assertIn('E', prot_info['digests'])

        # Negative: payload.kdnab > 24 MiB still fails closed
        oversized_zip = _build_zip([
            ('mimetype', 0, b'application/vnd.kdna.asset'),
            ('kdna.json', 0, prot_m_bytes),
            ('payload.kdnab', 0, b'X' * (24 * 1024 * 1024 + 1)),
        ])
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write_asset('prot-over-24mib.kdna', oversized_zip))
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

    def test_stdlib_wheel_and_sdist_build_cleanly(self):
        builder = Path(__file__).resolve().parents[1] / 'scripts' / 'build-source-distribution.py'
        if not builder.is_file():
            self.skipTest('build-source-distribution.py not present')
        out_dir = self.tmp / 'dist-check'
        proc = subprocess.run(
            [os.sys.executable, '-I', '-B', str(builder), '--output', str(out_dir)],
            capture_output=True,
            text=True,
            check=True,
        )
        report = json.loads(proc.stdout)
        self.assertEqual(report['name'], 'aikdna')
        self.assertEqual(report['version'], '1.0.1')
        self.assertEqual(len(report['artifacts']), 2)



if __name__ == '__main__':
    unittest.main()
