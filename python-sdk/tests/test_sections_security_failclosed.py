"""Fail-closed security tests for Container 0.6.0 critical extensions and Ed25519 signatures.

Covers:
1. Unknown `critical: true` extensions rejected with `READ_UNSUPPORTED_CRITICAL` across
   asset-level, judgment-level, brake-judgment-level, manifest-level, and TermRef positions
   (matching JS Core `component-semantics.js:52`), while `critical: false` unknown extensions
   and supported `0.6.0` critical carriers continue to pass cleanly.
2. Offline pure-Python RFC 8032 Ed25519 verification of `signature.kdsig` (`kdsig.ed25519`
   `0.1.0`), rejecting tampered payloads, forged/malleable signatures, malformed JSON/fields,
   unsupported profiles/versions, wrong pinned keys, and absent required signatures, plus
   cross-runtime parity with Node `@aikdna/kdna-core` (`createSectionSignatureNode`).
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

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
from kdna._sections import (
    KDSIG_ALGORITHM,
    KDSIG_PROFILE,
    KDSIG_PROFILE_VERSION,
    SUPPORTED_CRITICAL_EXTENSIONS,
    _ED25519_BASE,
    _ED25519_L,
    _ED25519_P,
    _ed25519_point_mul,
    _ed25519_verify,
    _signature_content_digest,
)
from kdna.core._digests import content_tree as _content_tree, digest as _sha256_digest
from kdna.core._values import jcs

try:
    from test_sections_rfc0024 import (
        _build_synthetic_06_container,
        _build_zip,
        _deflate_raw,
        _encode_cbor,
        _unpack_zip_specs,
    )
except ModuleNotFoundError:  # `python -m unittest tests.<module>` without tests/ on sys.path
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from test_sections_rfc0024 import (
        _build_synthetic_06_container,
        _build_zip,
        _deflate_raw,
        _encode_cbor,
        _unpack_zip_specs,
    )

REPO_ROOT = Path(__file__).resolve().parents[2]
SIGNATURE_VECTORS_PATH = REPO_ROOT / 'conformance' / 'signature' / 'vectors.json'

# Public deterministic RFC-0021 conformance vector seeds (never real signing keys).
VECTOR_SEED_HEX = '5b9ee61ae3a1cba16e08837c241e98bd7d04d9ff76c01e5f22b2d7bb3072d814'
VECTOR_PUB_HEX = '74d0d1782e37787dc40c0dc40815fee6f2d92ad200b33f39fe16c38cf27ec0cf'
VECTOR_FINGERPRINT = 'sha256:b588d9ae01fcb143d9eee1f241bd6a44acfec27960e4e9390324a001e8f7a54d'
WRONG_SEED_HEX = '9c0a51cb4093ea4e3e9fafcbdf2301f8482c1fef2ff921f8e988e2e4ff7aa6d0'
WRONG_PUB_HEX = '034de7074769f04fc26c2929739e3e5c4640fe619c95d04f38ab15996081d166'


def _ed25519_encode_point(point):
    x, y, z, _ = point
    z_inv = pow(z, _ED25519_P - 2, _ED25519_P)
    ax = (x * z_inv) % _ED25519_P
    ay = (y * z_inv) % _ED25519_P
    encoded = ay | ((ax & 1) << 255)
    return encoded.to_bytes(32, 'little')


def _ed25519_test_sign(seed_hex, message):
    """Test-only pure-Python RFC 8032 Ed25519 signer for standalone fixture generation."""
    seed = bytes.fromhex(seed_hex)
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], 'little')
    a &= (1 << 254) - 8
    a |= 1 << 254
    prefix = h[32:]
    pub_bytes = _ed25519_encode_point(_ed25519_point_mul(a, _ED25519_BASE))
    r = int.from_bytes(hashlib.sha512(prefix + message).digest(), 'little') % _ED25519_L
    r_bytes = _ed25519_encode_point(_ed25519_point_mul(r, _ED25519_BASE))
    k = int.from_bytes(hashlib.sha512(r_bytes + pub_bytes + message).digest(), 'little') % _ED25519_L
    s = (r + k * a) % _ED25519_L
    return pub_bytes.hex(), (r_bytes + s.to_bytes(32, 'little')).hex()


def _sign_zip_specs(specs, seed_hex=VECTOR_SEED_HEX, *, deflate_sig=False):
    """Sign ZIP member specs with kdsig.ed25519 0.1.0 and return (signed_specs, bundle, content_digest)."""
    entries = {s[0]: s[3] for s in specs if s[0] != 'signature.kdsig'}
    observed_digest, _ = _signature_content_digest(entries)
    signing_payload = f'{KDSIG_PROFILE}:{KDSIG_PROFILE_VERSION}:{observed_digest}'.encode('utf-8')
    pub_hex, sig_hex = _ed25519_test_sign(seed_hex, signing_payload)
    bundle = {
        'algorithm': KDSIG_ALGORITHM,
        'content_digest': observed_digest,
        'profile': KDSIG_PROFILE,
        'profile_version': KDSIG_PROFILE_VERSION,
        'public_key': pub_hex,
        'signature': sig_hex,
    }
    raw_sig = (json.dumps(bundle, sort_keys=True, separators=(',', ':')) + '\n').encode('utf-8')
    out_specs = [list(s) for s in specs if s[0] != 'signature.kdsig']
    if deflate_sig:
        out_specs.append(['signature.kdsig', 8, _deflate_raw(raw_sig), raw_sig, 0o100644])
    else:
        out_specs.append(['signature.kdsig', 0, raw_sig, raw_sig, 0o100644])
    return out_specs, bundle, observed_digest


def _rebuild_06_with_frame_mutation(
    base_bytes,
    *,
    section_id,
    mutator,
    manifest_mutator=None,
    update_ir_digest=True,
):
    """Decode one section frame in a synthetic 0.6.0 container, mutate its CBOR, and repack cleanly."""
    from kdna._cbor import decode_cbor
    from kdna._sections import _decode_representation_metadata, _stream_jcs_sha256

    specs = _unpack_zip_specs(base_bytes)
    k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
    manifest = json.loads(specs[k_idx][3].decode('utf-8'))
    compressed = manifest['payload']['encoding'] == 'strict-cbor-frames-compressed/1'
    tables = manifest['payload']['tables']
    pack_map = {s[0]: s[3] for s in specs if s[0].startswith('sections/')}

    def read_row_cbor(row):
        raw = pack_map[row['member']][
            row['offset_bytes']:row['offset_bytes'] + (row['stored_length_bytes'] if compressed else row['length_bytes'])
        ]
        if compressed and row['compression'] == 'deflate-raw':
            import zlib
            raw = zlib.decompress(raw, wbits=-15)
        return decode_cbor(raw)

    sec_rows = []
    topic_rows = []
    node_sec_rows = []
    for t in tables:
        if t['table'] == 'sections':
            sec_rows.extend(read_row_cbor(t))
        elif t['table'] == 'topics':
            topic_rows.extend(read_row_cbor(t))
        elif t['table'] == 'node_sections':
            node_sec_rows.extend(read_row_cbor(t))

    ordered_sections = sorted(sec_rows, key=lambda r: r['pack_ordinal'])
    rebuilt_frames = []
    rebuilt_nodes = {}
    rebuilt_expansions = []
    for row in ordered_sections:
        obj = read_row_cbor(row)
        if row['section_id'] == section_id:
            mutator(obj)
        if row['kind'] == 'xref':
            sdict = obj.get('scope_dictionary', [])
            for rec in obj.get('records', []):
                rebuilt_expansions.append({
                    'anchor': rec['anchor'],
                    'target': rec['target'],
                    'scope': sdict[rec['scope_index']],
                })
        else:
            for node in obj.get('records', []):
                rebuilt_nodes[node['id']] = node
        plain = _encode_cbor(obj)
        rebuilt_frames.append((row, plain))

    # Re-encode sections table + topics + node_sections cleanly after recomputing offsets/digests.
    all_rows = []
    pack_buffers = {}
    new_sec_rows = []
    for idx, (row, plain) in enumerate(rebuilt_frames):
        member = f'sections/pack-{idx // 8}.kdnab'
        buf = pack_buffers.setdefault(member, bytearray())
        offset = len(buf)
        digest = _sha256_digest(plain)
        new_row = dict(row)
        new_row['member'] = member
        new_row['offset_bytes'] = offset
        new_row['pack_ordinal'] = idx
        new_row['digest'] = digest
        if compressed:
            comp = _deflate_raw(plain)
            if len(comp) < len(plain):
                stored = comp
                new_row['compression'] = 'deflate-raw'
            else:
                stored = plain
                new_row['compression'] = 'none'
            new_row['stored_length_bytes'] = len(stored)
            new_row['decoded_length_bytes'] = len(plain)
        else:
            stored = plain
            new_row['length_bytes'] = len(stored)
        buf.extend(stored)
        new_sec_rows.append(new_row)
        all_rows.append(new_row)

    new_sec_rows_sorted = sorted(new_sec_rows, key=lambda r: r['section_id'].encode('utf-8'))
    table_payloads = [
        ('sections', new_sec_rows_sorted, 'section_id'),
        ('topics', topic_rows, 'judgment_id'),
        ('node_sections', node_sec_rows, 'node_ref'),
    ]
    new_tables = []
    next_ordinal = len(all_rows)
    for tname, rows, key_name in table_payloads:
        plain = _encode_cbor(rows)
        member = f'sections/pack-{next_ordinal // 8}.kdnab'
        buf = pack_buffers.setdefault(member, bytearray())
        offset = len(buf)
        trow = {
            'table': tname,
            'part': 0,
            'section_id': f'table:{tname}:0',
            'member': member,
            'offset_bytes': offset,
            'rows': len(rows),
            'first_key': rows[0][key_name] if rows else None,
            'last_key': rows[-1][key_name] if rows else None,
            'pack_ordinal': next_ordinal,
            'digest': _sha256_digest(plain),
        }
        if compressed:
            comp = _deflate_raw(plain)
            if len(comp) < len(plain):
                stored = comp
                trow['compression'] = 'deflate-raw'
            else:
                stored = plain
                trow['compression'] = 'none'
            trow['stored_length_bytes'] = len(stored)
            trow['decoded_length_bytes'] = len(plain)
        else:
            stored = plain
            trow['length_bytes'] = len(stored)
        buf.extend(stored)
        new_tables.append(trow)
        next_ordinal += 1

    manifest['payload']['tables'] = new_tables
    if update_ir_digest and 'representation_metadata' in manifest:
        decoded_meta = _decode_representation_metadata(manifest['representation_metadata'])
        if all(nid in rebuilt_nodes for nid in decoded_meta['node_order']):
            ir = {
                k: v
                for k, v in decoded_meta.items()
                if k not in ('node_order', 'ir_digest_claim', 'runtime_entry_names')
            }
            ir['nodes'] = [rebuilt_nodes[nid] for nid in decoded_meta['node_order']]
            ir['expansion_targets'] = rebuilt_expansions
            manifest['representation_metadata']['ir_digest_claim'] = _stream_jcs_sha256(ir)
    if manifest_mutator is not None:
        manifest_mutator(manifest)

    new_specs = []
    for s in specs:
        if s[0] == 'kdna.json':
            raw_m = json.dumps(manifest, separators=(',', ':')).encode('utf-8')
            method = 8 if compressed else 0
            new_specs.append(['kdna.json', method, _deflate_raw(raw_m) if method == 8 else raw_m, raw_m, 0o100644])
        elif s[0].startswith('sections/'):
            continue
        else:
            new_specs.append(list(s))
    for member in sorted(pack_buffers.keys(), key=lambda n: int(n.split('-')[1].split('.')[0])):
        pb = bytes(pack_buffers[member])
        new_specs.append([member, 0, pb, pb, 0o100644])
    return _build_zip(new_specs)


class CriticalExtensionFailClosedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=6, tier1=True)
        cls.stored_bytes, _, _ = _build_synthetic_06_container(judgment_count=6, tier1=False)

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-sec-ext-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def _write(self, name, data):
        path = self.tmp / name
        path.write_bytes(data)
        return path

    def test_supported_critical_extensions_match_js_core(self):
        # Python SDK does not validate component-semantics/2 or static-policy/2 payloads,
        # so it must fail closed on ALL critical: true extensions rather than silently accepting them.
        self.assertEqual(SUPPORTED_CRITICAL_EXTENSIONS, frozenset())

    def test_unknown_critical_asset_extension_rejected_across_all_apis(self):
        def add_critical_asset_ext(frame):
            asset_node = next(n for n in frame['records'] if n['role'] == 'asset_declaration')
            asset_node['value'].setdefault('extensions', []).append({
                'id': 'future:unknown-asset-rule',
                'critical': True,
                'definition': 'Unknown critical extension.',
                'value': {'kind': 'text', 'value': 'Must fail closed.'},
            })

        for label, base in (('tier1', self.tier1_bytes), ('stored', self.stored_bytes)):
            with self.subTest(format=label):
                path = self._write(
                    f'asset-crit-{label}.kdna',
                    _rebuild_06_with_frame_mutation(base, section_id='volume:0', mutator=add_critical_asset_ext),
                )
                for fn_name, call in (
                    ('inspect_asset', lambda p=path: inspect_asset(p)),
                    ('read_overview', lambda p=path: read_overview(p)),
                    ('read_catalog', lambda p=path: read_catalog(p)),
                    ('read_selection', lambda p=path: read_selection(p, ['j:0'])),
                ):
                    with self.subTest(api=fn_name):
                        with self.assertRaises(KdnaError) as ctx:
                            call()
                        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')
                        self.assertEqual(ctx.exception.stage, 'semantic')

    def test_unknown_critical_judgment_extension_rejected_on_selected_and_brake(self):
        def add_critical_judgment_ext(frame):
            j_node = next(n for n in frame['records'] if n['role'] == 'judgment')
            j_node['value'].setdefault('extensions', []).append({
                'id': 'future:unknown-judgment-rule',
                'critical': True,
                'definition': 'Unknown critical judgment extension.',
                'value': {'kind': 'text', 'value': 'Must fail closed.'},
            })

        # 1. Directly selected judgment j:0 carries unknown critical: true -> rejected across ALL APIs
        p_direct = self._write(
            'judgment-crit-direct.kdna',
            _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='topic:j:0', mutator=add_critical_judgment_ext),
        )
        for api_name, call in (
            ('inspect_asset', lambda: inspect_asset(p_direct)),
            ('inspect_asset_noverify', lambda: inspect_asset(p_direct, verify_ir=False)),
            ('read_overview', lambda: read_overview(p_direct)),
            ('read_catalog_default', lambda: read_catalog(p_direct)),
            ('read_catalog_details', lambda: read_catalog(p_direct, include_details=True)),
            ('read_selection', lambda: read_selection(p_direct, ['j:0'])),
        ):
            with self.subTest(api=api_name):
                with self.assertRaises(KdnaError) as ctx:
                    call()
                self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')
                self.assertEqual(ctx.exception.stage, 'semantic')

        # 2. Mandatory closure brake judgment j:1 carries unknown critical: true -> selecting j:0 must fail closed
        p_brake = self._write(
            'judgment-crit-brake.kdna',
            _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='topic:j:1', mutator=add_critical_judgment_ext),
        )
        with self.assertRaises(KdnaError) as ctx:
            read_selection(p_brake, ['j:0'])
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(p_brake)
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')
        with self.assertRaises(KdnaError) as ctx:
            read_overview(p_brake)
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')
        with self.assertRaises(KdnaError) as ctx:
            read_catalog(p_brake)
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')

    def test_legacy_v1_and_unvalidated_v2_critical_carriers_rejected(self):
        # Legacy /1 carriers, wrong-position /2 carriers, AND unvalidated /2 carriers MUST all fail closed.
        for ext_id, sec_id, role in (
            ('kdna.component-adoption/1', 'volume:0', 'asset_declaration'),
            ('kdna.component-semantics/1', 'topic:j:0', 'judgment'),
            ('kdna.method-declaration-presence/1', 'topic:j:0', 'judgment'),
            ('kdna.static-policy/1', 'topic:j:0', 'judgment'),
            # Wrong-position /2 critical carriers
            ('kdna.component-semantics/2', 'volume:0', 'asset_declaration'),
            ('kdna.static-policy/2', 'volume:0', 'asset_declaration'),
            ('kdna.component-adoption/2', 'topic:j:0', 'judgment'),
            # Canonical-position /2 critical carriers (unvalidated in Python SDK -> must fail closed!)
            ('kdna.component-adoption/2', 'volume:0', 'asset_declaration'),
            ('kdna.component-semantics/2', 'topic:j:0', 'judgment'),
            ('kdna.static-policy/2', 'topic:j:0', 'judgment'),
        ):
            with self.subTest(ext_id=ext_id, section=sec_id):
                def mutate(frame, eid=ext_id, target_role=role):
                    node = next(n for n in frame['records'] if n['role'] == target_role)
                    node['value'].setdefault('extensions', []).append({
                        'id': eid,
                        'critical': True,
                        'definition': 'Legacy, misplaced, or unvalidated critical carrier.',
                        'value': {'kind': 'record', 'fields': []},
                    })

                path = self._write(
                    f'crit-{ext_id.replace("/", "_").replace(".", "_")}-{sec_id.replace(":", "_")}.kdna',
                    _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id=sec_id, mutator=mutate),
                )
                for fn_name, call in (
                    ('inspect_asset', lambda p=path: inspect_asset(p)),
                    ('read_overview', lambda p=path: read_overview(p)),
                    ('read_catalog', lambda p=path: read_catalog(p)),
                    ('read_selection', lambda p=path: read_selection(p, ['j:0'])),
                ):
                    with self.subTest(api=fn_name):
                        with self.assertRaises(KdnaError) as ctx:
                            call()
                        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')

    def test_manifest_and_termref_critical_extensions_rejected(self):
        # 1. Manifest top-level critical extension
        def add_manifest_ext(manifest):
            manifest['extensions'] = [{
                'id': 'future:manifest-critical',
                'critical': True,
                'definition': 'Unknown manifest critical extension.',
                'value': {'kind': 'text', 'value': 'fail'},
            }]

        p_manifest = self._write(
            'manifest-crit.kdna',
            _rebuild_06_with_frame_mutation(
                self.tier1_bytes,
                section_id='volume:0',
                mutator=lambda _frame: None,
                manifest_mutator=add_manifest_ext,
            ),
        )
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(p_manifest)
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')

        # 2. TermRef.extension with critical: true on relationship kind
        def add_rel_term_ext(frame):
            rel_node = next(n for n in frame['records'] if n['role'] == 'relationship')
            rel_node['value']['kind']['extension'] = {
                'id': 'future:term-critical',
                'critical': True,
                'definition': 'Critical term extension.',
                'value': {'kind': 'text', 'value': 'fail'},
            }

        p_rel = self._write(
            'termref-rel-crit.kdna',
            _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='volume:0', mutator=add_rel_term_ext),
        )
        with self.assertRaises(KdnaError) as ctx:
            read_overview(p_rel)
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')

        # 3. TermRef.extension with critical: true on judgment method
        def add_method_term_ext(frame):
            j_node = next(n for n in frame['records'] if n['role'] == 'judgment')
            j_node['value']['method']['method']['extension'] = {
                'id': 'future:method-critical',
                'critical': True,
                'definition': 'Critical method term extension.',
                'value': {'kind': 'text', 'value': 'fail'},
            }

        p_method = self._write(
            'termref-method-crit.kdna',
            _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='topic:j:0', mutator=add_method_term_ext),
        )
        with self.assertRaises(KdnaError) as ctx:
            read_selection(p_method, ['j:0'])
        self.assertEqual(ctx.exception.code, 'READ_UNSUPPORTED_CRITICAL')

    def test_malformed_extension_structure_fails_closed(self):
        for label, bad_exts in (
            ('non-list', {'id': 'x', 'critical': False}),
            ('non-bool-critical', [{'id': 'future:x', 'critical': 'true'}]),
            ('missing-critical', [{'id': 'future:x'}]),
            ('empty-id', [{'id': '', 'critical': False}]),
        ):
            with self.subTest(case=label):
                def mutate(frame, exts=bad_exts):
                    node = next(n for n in frame['records'] if n['role'] == 'asset_declaration')
                    node['value']['extensions'] = exts

                path = self._write(
                    f'malformed-ext-{label}.kdna',
                    _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='volume:0', mutator=mutate),
                )
                with self.assertRaises(KdnaError) as ctx:
                    inspect_asset(path)
                self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')

    def test_noncritical_unknown_extensions_and_opaque_values_pass_cleanly(self):
        def add_noncritical_asset_exts(frame):
            asset_node = next(n for n in frame['records'] if n['role'] == 'asset_declaration')
            asset_node['value'].setdefault('extensions', []).extend([
                {
                    'id': 'kdna.exp.exemplar-pairs/0.1',
                    'critical': False,
                    'definition': 'Non-critical experimental exemplar pairs.',
                    'value': {
                        'kind': 'record',
                        'fields': [
                            # Opaque value carrying a key literally named "critical": True must NOT trigger rejection.
                            {'name': 'critical', 'value': {'kind': 'boolean', 'value': True}},
                            {'name': 'id', 'value': {'kind': 'text', 'value': 'opaque-inner'}},
                        ],
                    },
                },
                {
                    'id': 'kdna.exp.open-questions/0.1',
                    'critical': False,
                    'definition': 'Non-critical open questions carrier.',
                    'value': {'kind': 'list', 'items': []},
                },
            ])

        def add_noncritical_judgment_exts(frame):
            j_node = next(n for n in frame['records'] if n['role'] == 'judgment')
            j_node['value']['extensions'] = [
                {
                    'id': 'vendor:custom-note/1',
                    'critical': False,
                    'definition': 'Optional vendor metadata.',
                    'value': {'kind': 'text', 'value': 'safe to ignore'},
                },
            ]

        step1 = _rebuild_06_with_frame_mutation(self.tier1_bytes, section_id='volume:0', mutator=add_noncritical_asset_exts)
        step2 = _rebuild_06_with_frame_mutation(step1, section_id='topic:j:0', mutator=add_noncritical_judgment_exts)
        path = self._write('valid-noncritical.kdna', step2)

        info = inspect_asset(path)
        self.assertEqual(info['format_version'], '0.6.0')
        self.assertTrue(info['ir_digest_verified'])
        self.assertEqual(info['ir_digest'], info['ir_digest_claim'])
        self.assertEqual(set(info['digests'].keys()), {'A', 'C', 'E'})
        ov = read_overview(path)
        self.assertEqual(ov['judgment_count'], 6)
        self.assertIsNone(ov['ir_digest'])
        self.assertFalse(ov['ir_digest_verified'])
        self.assertEqual(ov['ir_digest_claim'], info['ir_digest'])
        cat = read_catalog(path, include_details=True)
        self.assertEqual(cat['judgment_count'], 6)
        sel = read_selection(path, ['j:0'])
        self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
        self.assertEqual(sel['brake_judgment_ids'], ['j:1', 'j:2', 'j:3'])

    def test_ir_digest_verification_tamper_fails_closed_and_digests_a_c_e(self):
        # 1. Valid asset reports verified ir_digest and full A/C/E digests
        valid_path = self._write('valid-ir.kdna', self.tier1_bytes)
        info = inspect_asset(valid_path)
        self.assertTrue(info['ir_digest_verified'])
        self.assertEqual(info['ir_digest'], info['ir_digest_claim'])
        for key in ('A', 'C', 'E'):
            self.assertRegex(info['digests'][key], r'^sha256:[0-9a-f]{64}$')

        # verify_ir=False reports unverified honestly without claiming verified ir_digest
        fast = inspect_asset(valid_path, verify_ir=False)
        self.assertIsNone(fast['ir_digest'])
        self.assertFalse(fast['ir_digest_verified'])
        self.assertEqual(fast['ir_digest_claim'], info['ir_digest'])

        # read_overview default does not claim verified ir_digest; verify_ir=True verifies it
        ov_default = read_overview(valid_path)
        self.assertIsNone(ov_default['ir_digest'])
        self.assertFalse(ov_default['ir_digest_verified'])
        self.assertEqual(ov_default['ir_digest_claim'], info['ir_digest'])
        ov_ver = read_overview(valid_path, verify_ir=True)
        self.assertTrue(ov_ver['ir_digest_verified'])
        self.assertEqual(ov_ver['ir_digest'], info['ir_digest'])

        # 2. Tampered ir_digest_claim fails closed on inspect_asset() and read_overview(verify_ir=True)
        def tamper_claim(manifest):
            manifest['representation_metadata']['ir_digest_claim'] = 'sha256:' + '0' * 64

        tampered_claim_path = self._write(
            'tampered-ir-claim.kdna',
            _rebuild_06_with_frame_mutation(
                self.tier1_bytes,
                section_id='volume:0',
                mutator=lambda _f: None,
                manifest_mutator=tamper_claim,
                update_ir_digest=False,
            ),
        )
        for fn_name, call in (
            ('inspect_asset', lambda: inspect_asset(tampered_claim_path)),
            ('read_overview_verified', lambda: read_overview(tampered_claim_path, verify_ir=True)),
        ):
            with self.subTest(case=fn_name):
                with self.assertRaises(KdnaError) as ctx:
                    call()
                self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')
                self.assertEqual(ctx.exception.stage, 'integrity')

        # 3. Mutated topic frame without updating ir_digest_claim fails closed on inspect_asset()
        def tamper_topic_prose(frame):
            j_node = next(n for n in frame['records'] if n['role'] == 'judgment')
            j_node['value']['core_expression']['statement'] = 'Tampered prose inconsistent with ir_digest_claim.'

        tampered_frame_path = self._write(
            'tampered-ir-frame.kdna',
            _rebuild_06_with_frame_mutation(
                self.tier1_bytes,
                section_id='topic:j:2',
                mutator=tamper_topic_prose,
                update_ir_digest=False,
            ),
        )
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(tampered_frame_path)
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')
        self.assertEqual(ctx.exception.stage, 'integrity')


class SignatureFailClosedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tier1_bytes, _, _ = _build_synthetic_06_container(judgment_count=6, tier1=True)
        cls.stored_bytes, _, _ = _build_synthetic_06_container(judgment_count=6, tier1=False)

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-sec-sig-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def _write(self, name, data):
        path = self.tmp / name
        path.write_bytes(data)
        return path

    def test_rfc8032_ed25519_primitives_and_malleability_rejection(self):
        rfc_vectors = (
            (
                'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
                '',
                'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155'
                '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
            ),
            (
                '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
                '72',
                '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da'
                '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
            ),
            (
                'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
                'af82',
                '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac'
                '18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
            ),
        )
        for pk_hex, msg_hex, sig_hex in rfc_vectors:
            pk = bytes.fromhex(pk_hex)
            msg = bytes.fromhex(msg_hex)
            sig = bytes.fromhex(sig_hex)
            self.assertTrue(_ed25519_verify(pk, msg, sig))
            flipped = bytearray(sig)
            flipped[0] ^= 0x01
            self.assertFalse(_ed25519_verify(pk, msg, bytes(flipped)))
            # S + L malleability must fail closed
            s_mal = int.from_bytes(sig[32:], 'little') + _ED25519_L
            if s_mal < (1 << 256):
                self.assertFalse(_ed25519_verify(pk, msg, sig[:32] + s_mal.to_bytes(32, 'little')))

        # Small-order public keys (identity (0,1) and order-2 (0,-1)) and non-canonical y >= p must fail
        identity_pk = (1).to_bytes(32, 'little')
        self.assertFalse(_ed25519_verify(identity_pk, b'msg', identity_pk + bytes(32)))
        noncanon_pk = _ED25519_P.to_bytes(32, 'little')
        self.assertFalse(_ed25519_verify(noncanon_pk, b'msg', bytes(64)))
        neg_zero_pk = (1 | (1 << 255)).to_bytes(32, 'little')
        self.assertFalse(_ed25519_verify(neg_zero_pk, b'msg', bytes(64)))

    def test_rfc0021_conformance_vectors_exact_parity(self):
        if not SIGNATURE_VECTORS_PATH.is_file():
            self.skipTest('conformance/signature/vectors.json not present outside full checkout')
        vec = json.loads(SIGNATURE_VECTORS_PATH.read_text(encoding='utf-8'))
        entries = {name: bytes.fromhex(hex_bytes) for name, hex_bytes in vec['asset']['entries'].items()}
        observed_digest, _ = _signature_content_digest(entries)
        self.assertEqual(observed_digest, vec['expected']['content_digest'])
        signing_payload = f'{KDSIG_PROFILE}:{KDSIG_PROFILE_VERSION}:{observed_digest}'.encode('utf-8')
        self.assertEqual(signing_payload.hex(), vec['expected']['signing_payload_hex'])
        bundle = vec['expected']['bundle']
        self.assertTrue(
            _ed25519_verify(
                bytes.fromhex(bundle['public_key']),
                signing_payload,
                bytes.fromhex(bundle['signature']),
            )
        )
        # Verify test signer reproduces the exact deterministic RFC 8032 signature bytes from vectors.json
        pub_hex, sig_hex = _ed25519_test_sign(vec['key']['seed_hex'], signing_payload)
        self.assertEqual(pub_hex, vec['key']['public_key_hex'])
        self.assertEqual(sig_hex, bundle['signature'])

    def test_unsigned_asset_honest_status_and_require_signature_enforcement(self):
        p_unsigned = self._write('unsigned-tier1.kdna', self.tier1_bytes)
        info = inspect_asset(p_unsigned)
        self.assertFalse(info['has_signature'])
        self.assertEqual(info['signature_status'], 'absent')
        self.assertEqual(info['signature_verification']['status'], 'absent')
        self.assertIsNone(info['signature_verification']['cryptographically_valid'])
        self.assertFalse(info['signature_verification']['key_pinned'])

        self.assertEqual(read_overview(p_unsigned)['signature_status'], 'absent')
        self.assertEqual(read_catalog(p_unsigned)['signature_status'], 'absent')
        self.assertEqual(read_selection(p_unsigned, ['j:0'])['signature_status'], 'absent')

        # require_signature=True or expected_public_key on unsigned asset -> SECTION_SIGNATURE_REQUIRED
        for fn_name, call in (
            ('inspect_require', lambda: inspect_asset(p_unsigned, require_signature=True)),
            ('overview_require', lambda: read_overview(p_unsigned, require_signature=True)),
            ('catalog_require', lambda: read_catalog(p_unsigned, require_signature=True)),
            ('selection_require', lambda: read_selection(p_unsigned, ['j:0'], require_signature=True)),
            ('inspect_pin', lambda: inspect_asset(p_unsigned, expected_public_key=VECTOR_PUB_HEX)),
        ):
            with self.subTest(case=fn_name):
                with self.assertRaises(KdnaError) as ctx:
                    call()
                self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_REQUIRED')
                self.assertEqual(ctx.exception.stage, 'integrity')

        # Invalid signature policy arguments -> READ_INPUT_INVALID
        for bad_kwargs in (
            {'require_signature': 'true'},
            {'expected_public_key': 'not-hex'},
            {'expected_public_key': VECTOR_PUB_HEX.upper()},
        ):
            with self.subTest(bad_kwargs=bad_kwargs):
                with self.assertRaises(KdnaError) as ctx:
                    inspect_asset(p_unsigned, **bad_kwargs)
                self.assertEqual(ctx.exception.code, 'READ_INPUT_INVALID')

    def test_valid_signed_stored_and_tier1_assets_verify_and_pin(self):
        for label, base, deflate_sig in (
            ('stored', self.stored_bytes, False),
            ('tier1-stored-sig', self.tier1_bytes, False),
            ('tier1-deflated-sig', self.tier1_bytes, True),
        ):
            with self.subTest(case=label):
                signed_specs, bundle, expected_digest = _sign_zip_specs(
                    _unpack_zip_specs(base),
                    seed_hex=VECTOR_SEED_HEX,
                    deflate_sig=deflate_sig,
                )
                path = self._write(f'signed-{label}.kdna', _build_zip(signed_specs))

                info = inspect_asset(path)
                self.assertTrue(info['has_signature'])
                self.assertEqual(info['signature_status'], 'verified_self_key')
                sv = info['signature_verification']
                self.assertEqual(sv['status'], 'verified_self_key')
                self.assertTrue(sv['cryptographically_valid'])
                self.assertFalse(sv['key_pinned'])
                self.assertEqual(sv['public_key'], VECTOR_PUB_HEX)
                self.assertEqual(sv['key_fingerprint'], VECTOR_FINGERPRINT)
                self.assertEqual(sv['observed_signature_content_digest'], expected_digest)
                self.assertEqual(sv['expected_signature_content_digest'], bundle['content_digest'])

                self.assertEqual(read_overview(path, require_signature=True)['signature_status'], 'verified_self_key')
                self.assertEqual(read_catalog(path, require_signature=True)['signature_status'], 'verified_self_key')
                self.assertEqual(read_selection(path, ['j:0'], require_signature=True)['signature_status'], 'verified_self_key')

                # Pinned matching key -> verified_pinned_key
                pinned = inspect_asset(path, expected_public_key=VECTOR_PUB_HEX)
                self.assertEqual(pinned['signature_status'], 'verified_pinned_key')
                self.assertTrue(pinned['signature_verification']['key_pinned'])
                self.assertEqual(
                    read_selection(path, ['j:0'], expected_public_key=VECTOR_PUB_HEX)['signature_status'],
                    'verified_pinned_key',
                )

                # Pinned wrong key -> SECTION_SIGNATURE_PIN_MISMATCH
                with self.assertRaises(KdnaError) as ctx:
                    inspect_asset(path, expected_public_key=WRONG_PUB_HEX)
                self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_PIN_MISMATCH')
                self.assertEqual(ctx.exception.stage, 'integrity')

    def test_tampered_forged_and_malformed_signatures_fail_closed(self):
        base_specs = _unpack_zip_specs(self.tier1_bytes)
        signed_specs, bundle, _ = _sign_zip_specs(base_specs, seed_hex=VECTOR_SEED_HEX)

        # 1. Tampered manifest after signing -> SECTION_SIGNATURE_INVALID
        tampered_m = [list(s) for s in signed_specs]
        k_idx = next(i for i, s in enumerate(tampered_m) if s[0] == 'kdna.json')
        m_obj = json.loads(tampered_m[k_idx][3].decode('utf-8'))
        m_obj['title'] = 'Tampered After Signing'
        raw_m = json.dumps(m_obj, separators=(',', ':')).encode('utf-8')
        tampered_m[k_idx][1], tampered_m[k_idx][2], tampered_m[k_idx][3] = 0, raw_m, raw_m
        p_tampered_m = self._write('tampered-manifest.kdna', _build_zip(tampered_m))
        for call in (
            lambda: inspect_asset(p_tampered_m),
            lambda: read_overview(p_tampered_m),
            lambda: read_catalog(p_tampered_m),
            lambda: read_selection(p_tampered_m, ['j:0']),
        ):
            with self.assertRaises(KdnaError) as ctx:
                call()
            self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_INVALID')
            self.assertEqual(ctx.exception.stage, 'integrity')

        # 2. Tampered section pack byte after signing -> SECTION_SIGNATURE_INVALID
        tampered_p = [list(s) for s in signed_specs]
        p_idx = next(i for i, s in enumerate(tampered_p) if s[0] == 'sections/pack-0.kdnab')
        buf = bytearray(tampered_p[p_idx][3])
        buf[0] ^= 0xFF
        tampered_p[p_idx][2] = bytes(buf)
        tampered_p[p_idx][3] = bytes(buf)
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write('tampered-pack.kdna', _build_zip(tampered_p)))
        self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_INVALID')

        # 3. Forged signature (1 bit flipped in signature hex)
        forged_bundle = dict(bundle)
        sig_bytes = bytearray(bytes.fromhex(bundle['signature']))
        sig_bytes[-1] ^= 0x01
        forged_bundle['signature'] = sig_bytes.hex()
        self._assert_bad_sig_bytes(base_specs, json.dumps(forged_bundle).encode('utf-8'), 'SECTION_SIGNATURE_INVALID')

        # 4. Swapped public_key with original signature
        swapped_pk = dict(bundle, public_key=WRONG_PUB_HEX)
        self._assert_bad_sig_bytes(base_specs, json.dumps(swapped_pk).encode('utf-8'), 'SECTION_SIGNATURE_INVALID')

        # 5. Small-order public key
        small_pk = dict(bundle, public_key='01' + '00' * 31)
        self._assert_bad_sig_bytes(base_specs, json.dumps(small_pk).encode('utf-8'), 'SECTION_SIGNATURE_INVALID')

        # 6. Malformed JSON, BOM, duplicate key, missing field, extra field, uppercase hex, bad digest
        bad_raw_cases = (
            ('malformed-json', b'{not-json\n'),
            ('utf8-bom', b'\xef\xbb\xbf' + json.dumps(bundle).encode('utf-8')),
            ('duplicate-key', (
                '{"algorithm":"ed25519","algorithm":"ed25519",'
                f'"content_digest":"{bundle["content_digest"]}",'
                '"profile":"kdsig.ed25519","profile_version":"0.1.0",'
                f'"public_key":"{bundle["public_key"]}","signature":"{bundle["signature"]}"}}'
            ).encode('utf-8')),
            ('missing-field', json.dumps({k: v for k, v in bundle.items() if k != 'signature'}).encode('utf-8')),
            ('extra-field', json.dumps({**bundle, 'issuer': 'untrusted'}).encode('utf-8')),
            ('non-string', json.dumps({**bundle, 'profile_version': 1}).encode('utf-8')),
            ('uppercase-pk', json.dumps({**bundle, 'public_key': bundle['public_key'].upper()}).encode('utf-8')),
            ('bad-digest', json.dumps({**bundle, 'content_digest': 'md5:' + '0' * 32}).encode('utf-8')),
        )
        for label, raw_sig in bad_raw_cases:
            with self.subTest(case=label):
                self._assert_bad_sig_bytes(base_specs, raw_sig, 'SECTION_SIGNATURE_INVALID')

        # 7. Unsupported profile / profile_version / algorithm -> SIGNATURE_PROFILE_UNSUPPORTED
        for label, mutated in (
            ('bad-profile', dict(bundle, profile='kdsig.example')),
            ('bad-version', dict(bundle, profile_version='0.2.0')),
            ('bad-algo', dict(bundle, algorithm='ecdsa')),
        ):
            with self.subTest(case=label):
                self._assert_bad_sig_bytes(base_specs, json.dumps(mutated).encode('utf-8'), 'SIGNATURE_PROFILE_UNSUPPORTED')

    def _assert_bad_sig_bytes(self, base_specs, raw_sig_bytes, expected_code):
        specs = [list(s) for s in base_specs if s[0] != 'signature.kdsig']
        specs.append(['signature.kdsig', 0, raw_sig_bytes, raw_sig_bytes, 0o100644])
        path = self._write(f'bad-sig-{hashlib.sha256(raw_sig_bytes).hexdigest()[:12]}.kdna', _build_zip(specs))
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(path)
        self.assertEqual(ctx.exception.code, expected_code)
        self.assertEqual(ctx.exception.stage, 'integrity')

    def test_kdna_json_content_digest_exclusion_matches_js_canonicalization(self):
        # Adding valid manifest.content_digest after signing preserves kdsig content digest
        # because kdna.json's content_digest is excluded from the signature preimage.
        specs = _unpack_zip_specs(self.tier1_bytes)
        signed_specs, _, expected_digest = _sign_zip_specs(specs, seed_hex=VECTOR_SEED_HEX)
        entries_map = {s[0]: s[3] for s in signed_specs if s[0] != 'signature.kdsig'}
        c_digest = _sha256_digest(_content_tree(entries_map))

        k_idx = next(i for i, s in enumerate(signed_specs) if s[0] == 'kdna.json')
        m_obj = json.loads(signed_specs[k_idx][3].decode('utf-8'))
        m_obj['content_digest'] = c_digest
        raw_m = json.dumps(m_obj, separators=(',', ':')).encode('utf-8')
        signed_specs[k_idx][1], signed_specs[k_idx][2], signed_specs[k_idx][3] = 0, raw_m, raw_m

        path = self._write('signed-with-content-digest.kdna', _build_zip(signed_specs))
        info = inspect_asset(path, expected_public_key=VECTOR_PUB_HEX)
        self.assertEqual(info['signature_status'], 'verified_pinned_key')
        self.assertEqual(info['signature_verification']['observed_signature_content_digest'], expected_digest)

    def test_node_core_signed_06_assets_cross_verify_in_python(self):
        node = shutil.which('node')
        if (
            not node
            or not (REPO_ROOT / 'packages' / 'kdna-core' / 'src' / 'public-contract' / 'sections-node.js').is_file()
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
const { admitSectionRequest, createSectionReadAuthority, createSectionSignatureNode } = require('./packages/kdna-core/src/public-contract/sections-node.js');
const { signEntries } = require('./packages/kdna-core/src/public-contract/protection-integrity.js');
const { parseContainer } = require('./packages/kdna-core/src/public-contract/container.js');
const { inflateRawStrict } = require('./packages/kdna-core/src/public-contract/section-container.js');
const { encodeStored } = require('./packages/kdna-core/src/public-contract/container-writer.js');
const sectionContract = require('./packages/kdna-core/src/public-contract/sections/contract.json');

const outDir = process.argv[1];
const seedHex = process.argv[2];
const seed = Uint8Array.from(Buffer.from(seedHex, 'hex'));
const nativeTuple = sectionContract.module.versionTuple;
const base = F.blank(nativeTuple, 6);
delete base.manifest.format_version;
delete base.manifest.payload;
base.manifest.title = 'JS-Signed Python Cross-Verify Asset';
base.manifest.summary = 'Signed by @aikdna/kdna-core createSectionSignatureNode.';
base.manifest.creator = { id: 'actor:author', name: 'Synthetic Author', kind: 'person' };
base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Synthetic Author' }];
const input = { manifest: base.manifest, payload: base.payload, members: [] };

const storedUnsigned = createSectionAssetBytes(input);
const tier1Unsigned = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });

(async () => {
  const storedRawPath = path.join(outDir, 'js-stored-unsigned.kdna');
  const tier1RawPath = path.join(outDir, 'js-tier1-unsigned.kdna');
  fs.writeFileSync(storedRawPath, storedUnsigned.bytes);
  fs.writeFileSync(tier1RawPath, tier1Unsigned.bytes);

  const auth = createSectionReadAuthority(() => true);
  const req1 = admitSectionRequest({ request_id: 'req:sign:stored', tuple: structuredClone(nativeTuple), budget_bytes: 16 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null });
  const req2 = admitSectionRequest({ request_id: 'req:sign:tier1', tuple: structuredClone(nativeTuple), budget_bytes: 16 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null });
  const signedStored = await createSectionSignatureNode(storedRawPath, req1, auth, { checksums: 'document_2' }, seed);
  const signedTier1 = await createSectionSignatureNode(tier1RawPath, req2, auth, { checksums: 'document_2' }, seed);
  if (signedStored.status !== 'produced' || signedTier1.status !== 'produced') {
    throw new Error('createSectionSignatureNode failed: ' + JSON.stringify({ stored: signedStored.status, tier1: signedTier1.status }));
  }
  fs.writeFileSync(path.join(outDir, 'js-stored-signed.kdna'), signedStored.bytes);
  fs.writeFileSync(path.join(outDir, 'js-tier1-signed.kdna'), signedTier1.bytes);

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
  const protUnsigned = await protectSectionBytesWithHostCrypto(
    tier1Unsigned.bytes,
    { slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: 'pw' }], checksums: true, compression: 'rfc0024-tier0' },
    hostCrypto,
  );
  const protEntries = parseContainer(Buffer.from(protUnsigned.bytes), inflateRawStrict);
  const protSigBytes = signEntries(protEntries, Buffer.from(seed));
  const orderedNames = ['mimetype', ...Object.keys(protEntries).filter((n) => n !== 'mimetype')];
  const protMembers = orderedNames.map((name) => ({ name, mode: 0o100644, bytes: protEntries[name] }));
  protMembers.push({ name: 'signature.kdsig', mode: 0o100644, bytes: protSigBytes });
  const protSignedBytes = encodeStored(protMembers, { compression: 'rfc0024-tier0' });
  fs.writeFileSync(path.join(outDir, 'js-prot-signed.kdna'), protSignedBytes);

  console.log(JSON.stringify({
    stored: signedStored.evidence.output,
    tier1: signedTier1.evidence.output,
    prot_has_sig: Buffer.from(protSignedBytes).includes(Buffer.from('signature.kdsig')),
  }));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
"""
        proc = subprocess.run(
            [node, '--require', './scripts/use-workspace-core.js', '-e', script, str(self.tmp), VECTOR_SEED_HEX],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        js_out = json.loads(proc.stdout.strip().splitlines()[-1])

        for label, fname, js_ev in (
            ('stored', 'js-stored-signed.kdna', js_out['stored']),
            ('tier1', 'js-tier1-signed.kdna', js_out['tier1']),
        ):
            with self.subTest(case=label):
                path = self.tmp / fname
                info = inspect_asset(path)
                self.assertTrue(info['has_checksums'])
                self.assertTrue(info['has_signature'])
                self.assertEqual(info['signature_status'], 'verified_self_key')
                sv = info['signature_verification']
                self.assertEqual(sv['public_key'], js_ev['public_key'])
                self.assertEqual(sv['key_fingerprint'], js_ev['key_fingerprint'])
                self.assertEqual(sv['observed_signature_content_digest'], js_ev['signature_content_digest'])
                self.assertEqual(sv['signature_document_digest'], js_ev['signature_document_digest'])

                pinned = inspect_asset(path, expected_public_key=js_ev['public_key'])
                self.assertEqual(pinned['signature_status'], 'verified_pinned_key')
                sel = read_selection(path, ['j:0'], expected_public_key=js_ev['public_key'])
                self.assertEqual(sel['selected_judgment_ids'], ['j:0'])
                self.assertEqual(sel['signature_status'], 'verified_pinned_key')

                with self.assertRaises(KdnaError) as ctx:
                    inspect_asset(path, expected_public_key=WRONG_PUB_HEX)
                self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_PIN_MISMATCH')

        self.assertTrue(js_out['prot_has_sig'])
        prot_path = self.tmp / 'js-prot-signed.kdna'
        p_info = inspect_asset(prot_path, expected_public_key=VECTOR_PUB_HEX)
        self.assertTrue(p_info['protected'])
        self.assertTrue(p_info['has_signature'])
        self.assertEqual(p_info['signature_status'], 'verified_pinned_key')
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(prot_path, expected_public_key=WRONG_PUB_HEX)
        self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_PIN_MISMATCH')

    def test_020_container_signature_verification_and_tamper_rejection(self):
        legacy_path = Path(__file__).resolve().parent / 'fixtures' / 'scale-1.kdna'
        base_specs = _unpack_zip_specs(legacy_path.read_bytes())

        # 1. Valid signed 0.2.0 container verifies cleanly across all ergonomic APIs
        signed_specs, bundle, expected_digest = _sign_zip_specs(base_specs, seed_hex=VECTOR_SEED_HEX)
        signed_path = self._write('legacy-020-signed.kdna', _build_zip(signed_specs))
        info = inspect_asset(signed_path)
        self.assertEqual(info['format_version'], '0.2.0')
        self.assertTrue(info['has_signature'])
        self.assertEqual(info['signature_status'], 'verified_self_key')
        self.assertTrue(info['signature_verification']['cryptographically_valid'])
        self.assertEqual(info['signature_verification']['public_key'], VECTOR_PUB_HEX)
        self.assertEqual(info['signature_verification']['observed_signature_content_digest'], expected_digest)
        self.assertEqual(set(info['digests'].keys()), {'A', 'C', 'E'})
        self.assertTrue(info['ir_digest_verified'])

        pinned = inspect_asset(signed_path, expected_public_key=VECTOR_PUB_HEX)
        self.assertEqual(pinned['signature_status'], 'verified_pinned_key')
        self.assertEqual(read_overview(signed_path, require_signature=True)['signature_status'], 'verified_self_key')
        self.assertEqual(read_catalog(signed_path, require_signature=True)['signature_status'], 'verified_self_key')
        self.assertEqual(read_selection(signed_path, ['j:0'], expected_public_key=VECTOR_PUB_HEX)['signature_status'], 'verified_pinned_key')

        # 2. Wrong pinned key on signed 0.2.0 container -> SECTION_SIGNATURE_PIN_MISMATCH
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(signed_path, expected_public_key=WRONG_PUB_HEX)
        self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_PIN_MISMATCH')
        self.assertEqual(ctx.exception.stage, 'integrity')

        # 3. Tampered signature.kdsig on 0.2.0 container -> SECTION_SIGNATURE_INVALID (never silent 'absent')
        forged_bundle = dict(bundle)
        sig_bytes = bytearray(bytes.fromhex(bundle['signature']))
        sig_bytes[0] ^= 0x01
        forged_bundle['signature'] = sig_bytes.hex()
        forged_raw = json.dumps(forged_bundle).encode('utf-8')
        forged_specs = [list(s) for s in base_specs if s[0] != 'signature.kdsig']
        forged_specs.append(['signature.kdsig', 0, forged_raw, forged_raw, 0o100644])
        forged_path = self._write('legacy-020-forged-sig.kdna', _build_zip(forged_specs))
        for api_name, call in (
            ('inspect_asset', lambda: inspect_asset(forged_path)),
            ('read_overview', lambda: read_overview(forged_path)),
            ('read_catalog', lambda: read_catalog(forged_path)),
            ('read_selection', lambda: read_selection(forged_path, ['j:0'])),
        ):
            with self.subTest(api=api_name):
                with self.assertRaises(KdnaError) as ctx:
                    call()
                self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_INVALID')
                self.assertEqual(ctx.exception.stage, 'integrity')

        # 4. Tampered manifest after signing on 0.2.0 container -> SECTION_SIGNATURE_INVALID
        tampered_specs = [list(s) for s in signed_specs]
        k_idx = next(i for i, s in enumerate(tampered_specs) if s[0] == 'kdna.json')
        m_obj = json.loads(tampered_specs[k_idx][3].decode('utf-8'))
        m_obj['title'] = 'Tampered 0.2.0 Manifest'
        raw_m = json.dumps(m_obj, separators=(',', ':')).encode('utf-8')
        tampered_specs[k_idx][1], tampered_specs[k_idx][2], tampered_specs[k_idx][3] = 0, raw_m, raw_m
        with self.assertRaises(KdnaError) as ctx:
            inspect_asset(self._write('legacy-020-tampered-manifest.kdna', _build_zip(tampered_specs)))
        self.assertEqual(ctx.exception.code, 'SECTION_SIGNATURE_INVALID')


class UnresolvedExternalCrossClientParityTests(unittest.TestCase):
    """Cross-client parity with JS `kdna-read` (`commit 10b7d6c9` / UP-10):

    - Historical judgments with external `lifecycle.superseded_by` stay readable offline
      without modifying attested Container 0.6.0 `ir_digest` (`E`).
    - All other mandatory unresolved external dependencies fail closed with
      `READ_UNRESOLVED_EXTERNAL` (stage='projection') across plaintext & protected paths.
    """

    HISTORICAL_DIR = (
        Path(__file__).resolve().parents[2]
        / 'packages'
        / 'kdna-read'
        / 'test'
        / 'fixtures'
        / 'historical-sections'
    )
    HISTORIC_SHA256 = 'c606d3ed332db5856ab8ee0eb14613002d0aac893627d6436e94758a3c39e3fc'
    HISTORIC_LOCKED_SHA256 = '87452a07a1ad5bfe673a56d13f4ff9211ca4d3ff0a8646b386001c84cfb9a810'
    EXPECTED_REPLACEMENT = {
        'asset': {
            'asset_id': 'asset:other-edition',
            'asset_version': '2.0.0',
            'judgment_version': '2.0.0',
        },
        'judgment_id': 'update:new-order',
    }

    def test_has_unresolved_read_dependencies_unit_matrix(self):
        from kdna._sections import has_unresolved_read_dependencies
        from kdna._asset import _protected_payload_has_unresolved_external

        ext_asset = {
            'asset_id': 'asset:other-edition',
            'asset_version': '2.0.0',
            'judgment_version': '2.0.0',
        }
        order_node = {
            'id': 'judgment:order',
            'role': 'judgment',
            'target': {'kind': 'judgment', 'id': 'update:order'},
            'value': {
                'id': 'update:order',
                'lifecycle': {
                    'status': 'superseded',
                    'superseded_by': [{'asset': ext_asset, 'judgment_id': 'update:new-order'}],
                },
            },
        }
        evidence_node = {
            'id': 'judgment:evidence',
            'role': 'judgment',
            'target': {'kind': 'judgment', 'id': 'update:evidence'},
            'value': {'id': 'update:evidence'},
        }
        asset_node = {
            'id': 'asset:root',
            'role': 'asset_declaration',
            'target': {'kind': 'asset', 'id': 'uid:root'},
            'value': {},
        }

        superseded_ref = {
            'source': {'kind': 'judgment', 'id': 'update:order'},
            'target': {'kind': 'judgment', 'id': 'update:new-order', 'asset': ext_asset},
            'mandatory': True,
        }
        mismatched_judgment_ref = {
            'source': {'kind': 'judgment', 'id': 'update:order'},
            'target': {'kind': 'judgment', 'id': 'update:unlisted', 'asset': ext_asset},
            'mandatory': True,
        }
        material_ref = {
            'source': {'kind': 'judgment', 'id': 'update:evidence'},
            'target': {'kind': 'material', 'id': 'external:required-evidence', 'asset': ext_asset},
            'mandatory': True,
        }
        optional_material_ref = {**material_ref, 'mandatory': False}
        foundation_ref = {
            'source': {'kind': 'asset', 'id': 'uid:root'},
            'target': {'kind': 'material', 'id': 'external:foundation', 'asset': ext_asset},
            'mandatory': True,
        }

        # 1. External lifecycle.superseded_by is non-blocking; unrelated mandatory ref is ignored
        self.assertFalse(has_unresolved_read_dependencies([], [order_node]))
        self.assertFalse(has_unresolved_read_dependencies([superseded_ref, material_ref], [order_node]))
        self.assertFalse(has_unresolved_read_dependencies([optional_material_ref], [evidence_node]))

        # 2. Any non-superseded mandatory external ref on a supplied node blocks
        self.assertTrue(has_unresolved_read_dependencies([superseded_ref, material_ref], [evidence_node]))
        self.assertTrue(has_unresolved_read_dependencies([superseded_ref, material_ref], [order_node, evidence_node]))
        self.assertTrue(has_unresolved_read_dependencies([mismatched_judgment_ref], [order_node]))
        self.assertTrue(has_unresolved_read_dependencies([foundation_ref], [asset_node, order_node]))

        # 3. Protected payload parity helper covers external qualification_refs, content_uses,
        #    foundation_refs, and allows external lifecycle.superseded_by
        local_asset = {'asset_id': 'asset:team-update-format', 'asset_version': '1.0.0', 'judgment_version': '1.0.0'}
        base_payload = {'asset': local_asset, 'kernel': {'foundation_refs': []}}
        j_order = {
            'id': 'update:order',
            'core_expression': {'kind': 'authored', 'statement': 'Order.', 'qualification_refs': []},
            'lifecycle': {
                'status': 'superseded',
                'superseded_by': [{'asset': ext_asset, 'judgment_id': 'update:new-order'}],
            },
        }
        j_evidence = {
            'id': 'update:evidence',
            'core_expression': {
                'kind': 'authored',
                'statement': 'Verify first.',
                'qualification_refs': [{'kind': 'material', 'id': 'external:required-evidence', 'asset': ext_asset}],
            },
        }
        j_local_ref = {
            'id': 'update:local',
            'core_expression': {
                'kind': 'authored',
                'statement': 'Local ok.',
                'qualification_refs': [{'kind': 'material', 'id': 'mat:local', 'asset': local_asset}],
            },
        }
        self.assertFalse(_protected_payload_has_unresolved_external(base_payload, [j_order, j_local_ref], []))
        self.assertTrue(_protected_payload_has_unresolved_external(base_payload, [j_evidence], []))
        self.assertTrue(
            _protected_payload_has_unresolved_external(
                {'asset': local_asset, 'kernel': {'foundation_refs': [{'kind': 'material', 'id': 'ext:f', 'asset': ext_asset}]}},
                [j_order],
                [],
            )
        )

    def test_historic_kdna_plaintext_cross_client_parity_with_js_read(self):
        import kdna

        historic_path = self.HISTORICAL_DIR / 'historic.kdna'
        if not historic_path.is_file():
            self.skipTest('JS historical-sections fixture historic.kdna not present in standalone sdist')
        self.assertEqual(hashlib.sha256(historic_path.read_bytes()).hexdigest(), self.HISTORIC_SHA256)

        asset = kdna.load(historic_path)

        # Catalog succeeds and preserves external superseded_by coordinate in full catalog
        compact_cat = asset.catalog(compact=True)
        self.assertEqual([r['id'] for r in compact_cat['catalog']], ['update:order', 'update:evidence', 'update:rationale'])
        full_cat = asset.catalog(compact=False)
        order_row = next(r for r in full_cat['catalog'] if r['id'] == 'update:order')
        self.assertEqual(order_row['lifecycle']['superseded_by'], [self.EXPECTED_REPLACEMENT])

        # Historical judgment with external superseded_by stays readable offline (both Asset.select & read_selection)
        sel_compact = asset.select(['update:order'], compact=True)
        self.assertEqual(sel_compact['loaded_judgment_ids'], ['update:order'])
        self.assertEqual(
            sel_compact['judgments'][0]['body']['lifecycle']['superseded_by'],
            [self.EXPECTED_REPLACEMENT],
        )
        sel_raw = read_selection(historic_path, ['update:order'])
        self.assertEqual(sel_raw['closure_judgment_ids'], ['update:order'])
        self.assertEqual(
            sel_raw['selected_judgments'][0]['lifecycle']['superseded_by'],
            [self.EXPECTED_REPLACEMENT],
        )

        # Unrelated healthy judgment remains readable
        self.assertEqual(asset.select(['update:rationale'])['loaded_judgment_ids'], ['update:rationale'])

        # Judgment with unresolved mandatory external material MUST fail closed with READ_UNRESOLVED_EXTERNAL
        for api_name, call in (
            ('Asset.select(update:evidence)', lambda: asset.select(['update:evidence'])),
            ('Asset.select(mixed)', lambda: asset.select(['update:order', 'update:evidence'])),
            ('read_selection(update:evidence)', lambda: read_selection(historic_path, ['update:evidence'])),
        ):
            with self.subTest(api=api_name):
                with self.assertRaises(KdnaError) as ctx:
                    call()
                self.assertEqual(ctx.exception.code, 'READ_UNRESOLVED_EXTERNAL')
                self.assertEqual(ctx.exception.stage, 'projection')

    def test_historic_locked_kdna_protected_cross_client_parity(self):
        import kdna

        locked_path = self.HISTORICAL_DIR / 'historic-locked.kdna'
        if not locked_path.is_file():
            self.skipTest('JS historical-sections fixture historic-locked.kdna not present in standalone sdist')
        self.assertEqual(hashlib.sha256(locked_path.read_bytes()).hexdigest(), self.HISTORIC_LOCKED_SHA256)

        try:
            import cryptography  # noqa: F401
        except ModuleNotFoundError:
            self.skipTest('Optional cryptography extra not installed in this Python interpreter')

        asset = kdna.load(locked_path, password='synthetic record only')
        self.assertEqual(
            [r['id'] for r in asset.catalog(compact=True)['catalog']],
            ['update:order', 'update:evidence', 'update:rationale'],
        )
        sel = asset.select(['update:order'])
        self.assertEqual(sel['loaded_judgment_ids'], ['update:order'])
        self.assertEqual(
            sel['judgments'][0]['body']['lifecycle']['superseded_by'],
            [self.EXPECTED_REPLACEMENT],
        )
        with self.assertRaises(KdnaError) as ctx:
            asset.select(['update:evidence'])
        self.assertEqual(ctx.exception.code, 'READ_UNRESOLVED_EXTERNAL')
        self.assertEqual(ctx.exception.stage, 'projection')

    def test_malformed_unresolved_external_metadata_fails_closed(self):
        from kdna._sections import _decode_representation_metadata

        bad_meta = {
            'codec': 'node-order-index/1',
            'node_order': ['judgment:1'],
            'asset': {'asset_id': 'a:1', 'asset_version': '1.0.0', 'judgment_version': '1.0.0'},
            'catalog': [{'judgment_id': 'j:1', 'node_ref': 'judgment:1'}],
            'unresolved_external': [{'source': {'kind': 'judgment', 'id': 'j:1'}, 'target': {'kind': 'material', 'id': 'm:1'}, 'mandatory': 'yes'}],
        }
        with self.assertRaises(KdnaError) as ctx:
            _decode_representation_metadata(bad_meta)
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')
        self.assertEqual(ctx.exception.stage, 'metadata')


if __name__ == '__main__':
    unittest.main()
