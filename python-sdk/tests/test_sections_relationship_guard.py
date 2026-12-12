"""Fail-closed tests for malformed relationship metadata in Container 0.6.0.

`representation_metadata.relationships[].id` and `participants[].judgment_ref`
must be non-empty strings: list/dict values previously reached `read_selection`
set membership checks unguarded and surfaced as an uncaught `TypeError` instead
of the fail-closed `KdnaError` contract.
"""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

_SDK_ROOT = str(Path(__file__).resolve().parents[1])
if _SDK_ROOT not in sys.path:
    sys.path.insert(0, _SDK_ROOT)

from kdna import KdnaError, read_selection

try:
    from test_sections_rfc0024 import _build_synthetic_06_container, _build_zip, _unpack_zip_specs
except ModuleNotFoundError:  # `python -m unittest tests.<module>` without tests/ on sys.path
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from test_sections_rfc0024 import _build_synthetic_06_container, _build_zip, _unpack_zip_specs


def _mutate_manifest(container_bytes, mutator):
    specs = _unpack_zip_specs(container_bytes)
    k_idx = next(i for i, s in enumerate(specs) if s[0] == 'kdna.json')
    manifest = json.loads(specs[k_idx][3].decode('utf-8'))
    mutator(manifest)
    raw_json = json.dumps(manifest).encode('utf-8')
    specs[k_idx][1], specs[k_idx][2], specs[k_idx][3] = 0, raw_json, raw_json
    return _build_zip(specs)


def _set_relationship_id(manifest, value):
    manifest['representation_metadata']['relationships'][0]['id'] = value


def _set_participant_judgment_ref(manifest, value):
    manifest['representation_metadata']['relationships'][0]['participants'][0]['judgment_ref'] = value


class RelationshipMetadataGuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base_bytes, _, _ = _build_synthetic_06_container(judgment_count=6, tier1=True)

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-relationship-guard-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def _assert_fail_closed(self, label, mutator):
        data = _mutate_manifest(self.base_bytes, mutator)
        path = self.tmp / f'malformed-{label}.kdna'
        path.write_bytes(data)
        with self.assertRaises(KdnaError) as ctx:
            read_selection(path, ['j:0'])
        self.assertEqual(ctx.exception.code, 'READ_CORE_INVALID')
        self.assertEqual(ctx.exception.stage, 'metadata')

    def test_valid_synthetic_asset_still_reads(self):
        path = self.tmp / 'valid.kdna'
        path.write_bytes(self.base_bytes)
        selected = read_selection(path, ['j:0'])
        self.assertEqual(selected['format_version'], '0.6.0')
        self.assertTrue(selected['relationships'])

    def test_relationship_id_must_be_nonempty_string(self):
        cases = (
            ('id-list', ['unhashable']),
            ('id-dict', {'unhashable': True}),
            ('id-empty', ''),
            ('id-null', None),
            ('id-int', 7),
        )
        for label, bad_value in cases:
            with self.subTest(case=label):
                self._assert_fail_closed(
                    label,
                    lambda m, v=bad_value: _set_relationship_id(m, v),
                )

    def test_relationship_id_missing(self):
        def mutator(m):
            del m['representation_metadata']['relationships'][0]['id']

        self._assert_fail_closed('id-missing', mutator)

    def test_participant_judgment_ref_must_be_nonempty_string(self):
        cases = (
            ('judgment-ref-list', ['unhashable']),
            ('judgment-ref-dict', {'unhashable': True}),
            ('judgment-ref-empty', ''),
            ('judgment-ref-null', None),
            ('judgment-ref-int', 7),
        )
        for label, bad_value in cases:
            with self.subTest(case=label):
                self._assert_fail_closed(
                    label,
                    lambda m, v=bad_value: _set_participant_judgment_ref(m, v),
                )

    def test_participant_judgment_ref_missing(self):
        def mutator(m):
            del m['representation_metadata']['relationships'][0]['participants'][0]['judgment_ref']

        self._assert_fail_closed('judgment-ref-missing', mutator)


if __name__ == '__main__':
    unittest.main()
