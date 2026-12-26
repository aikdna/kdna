"""Regression tests for the explicit file/module allowlist in build_support/backend.py.

Verifies:
1. `build_support/backend.py` uses an explicit allowlist (no broad `rglob` inclusion)
   matching the exact shipped `kdna` package files in both wheels and sdists.
2. Unlisted prototype directories or files under `kdna/` (such as `_phase_b_070_impl/leak.py`,
   `_semantic_merge_070_impl/leak.py`, leftover prototype `__pycache__` directories, or
   unlisted `.py`/`.json` files in allowlisted dirs) are rejected fail-closed with zero
   artifacts produced.
3. Missing allowlisted files, symlinks, unlisted test modules, and non-bytecode files inside
   `__pycache__` are rejected fail-closed, while standard `.pyc` bytecode caches inside
   allowlisted package directories are ignored cleanly and never packaged.
"""
import importlib.util
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
import zipfile


SDK_ROOT = Path(__file__).resolve().parents[1]
BACKEND_FILE = SDK_ROOT / 'build_support' / 'backend.py'
_COPY_IGNORE = shutil.ignore_patterns('__pycache__', '*.pyc', '*.pyo', '.pytest_cache')


def _load_backend(sdk_root: Path, module_name: str):
    backend_path = sdk_root / 'build_support' / 'backend.py'
    spec = importlib.util.spec_from_file_location(module_name, backend_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _stage_clean_sdk_copy(dst: Path) -> Path:
    dst.mkdir(parents=True, exist_ok=True)
    for rel_file in (
        'LICENSE',
        'NOTICE',
        'README.md',
        'pyproject.toml',
        'surface-disposition.json',
    ):
        shutil.copy2(SDK_ROOT / rel_file, dst / rel_file)
    for rel_dir in ('build_support', 'kdna', 'scripts', 'tests'):
        shutil.copytree(SDK_ROOT / rel_dir, dst / rel_dir, ignore=_COPY_IGNORE)
    return dst


class BuildBackendAllowlistTests(unittest.TestCase):
    def setUp(self):
        if not BACKEND_FILE.is_file():
            self.skipTest('build_support/backend.py not present')
        self.tmp = Path(tempfile.mkdtemp(prefix='kdna-py-backend-allowlist-'))
        self.addCleanup(lambda: shutil.rmtree(self.tmp, ignore_errors=True))

    def test_backend_source_has_no_broad_rglob(self):
        source = BACKEND_FILE.read_text(encoding='utf-8')
        self.assertNotIn('.rglob(', source)

    def test_explicit_allowlist_matches_exact_shipped_kdna_files(self):
        sdk_copy = _stage_clean_sdk_copy(self.tmp / 'clean-sdk')
        backend = _load_backend(sdk_copy, 'kdna_backend_clean_test')

        # Confirm allowlist matches the real on-disk tracked runtime files under python-sdk/kdna.
        disk_kdna_files = sorted(
            p.relative_to(sdk_copy).as_posix()
            for p in (sdk_copy / 'kdna').rglob('*')
            if p.is_file()
        )
        self.assertEqual(list(backend.RUNTIME_FILE_ALLOWLIST), disk_kdna_files)
        self.assertEqual(len(backend.RUNTIME_FILE_ALLOWLIST), len(set(backend.RUNTIME_FILE_ALLOWLIST)))

        out_dir = self.tmp / 'dist-clean'
        out_dir.mkdir()
        wheel_name = backend.build_wheel(str(out_dir))
        sdist_name = backend.build_sdist(str(out_dir))

        version = backend.VERSION
        dist_info = f'aikdna-{version}.dist-info'
        expected_wheel_members = sorted(
            list(backend.RUNTIME_FILE_ALLOWLIST)
            + [
                f'{dist_info}/METADATA',
                f'{dist_info}/RECORD',
                f'{dist_info}/WHEEL',
                f'{dist_info}/licenses/LICENSE',
                f'{dist_info}/licenses/NOTICE',
            ]
        )
        with zipfile.ZipFile(out_dir / wheel_name) as zf:
            wheel_members = sorted(zf.namelist())
        self.assertEqual(wheel_members, expected_wheel_members)
        wheel_kdna_members = sorted(m for m in wheel_members if m.startswith('kdna/'))
        self.assertEqual(wheel_kdna_members, list(backend.RUNTIME_FILE_ALLOWLIST))

        prefix = f'aikdna-{version}/'
        with tarfile.open(out_dir / sdist_name, 'r:gz') as tf:
            sdist_members = sorted(m.name for m in tf.getmembers())
        self.assertTrue(all(name.startswith(prefix) for name in sdist_members))
        sdist_rel = [name[len(prefix):] for name in sdist_members]
        sdist_kdna_members = sorted(m for m in sdist_rel if m.startswith('kdna/'))
        self.assertEqual(sdist_kdna_members, list(backend.RUNTIME_FILE_ALLOWLIST))
        for forbidden in ('_phase_b_070', '_semantic_merge_070', 'retired/', '__pycache__'):
            self.assertFalse(any(forbidden in m for m in wheel_members), forbidden)
            self.assertFalse(any(forbidden in m for m in sdist_members), forbidden)

        # Verify zero unconditional Requires-Dist and exact optional `crypto` extra metadata
        with zipfile.ZipFile(out_dir / wheel_name) as zf:
            wheel_meta = zf.read(f'{dist_info}/METADATA').decode('utf-8')
        with tarfile.open(out_dir / sdist_name, 'r:gz') as tf:
            sdist_meta = tf.extractfile(f'{prefix}PKG-INFO').read().decode('utf-8')
        self.assertEqual(wheel_meta, sdist_meta)
        header_lines = wheel_meta.split('\n\n', 1)[0].splitlines()
        self.assertIn('Provides-Extra: crypto', header_lines)
        self.assertIn('Requires-Dist: cryptography>=42.0; extra == "crypto"', header_lines)
        self.assertIn('Requires-Dist: argon2-cffi>=23.1; extra == "crypto"', header_lines)
        for line in header_lines:
            if line.startswith('Requires-Dist:'):
                self.assertIn('; extra == "', line)

        # Verify Python 3.10 fallback TOML parser matches tomllib on pyproject.toml
        pyproject_text = (sdk_copy / 'pyproject.toml').read_text(encoding='utf-8')
        fallback_parsed = backend._parse_project_metadata_fallback(pyproject_text)
        self.assertEqual(fallback_parsed['dependencies'], [])
        self.assertEqual(
            fallback_parsed['optional-dependencies'],
            {'crypto': ['cryptography>=42.0', 'argon2-cffi>=23.1']},
        )

    def test_unlisted_prototype_directory_or_file_rejected_fail_closed(self):
        leak_cases = (
            ('phase_b_impl_py', 'kdna/_phase_b_070_impl/leak.py', 'LEAK = True\n'),
            ('semantic_merge_impl_py', 'kdna/_semantic_merge_070_impl/leak.py', 'LEAK = True\n'),
            ('phase_b_impl_pycache', 'kdna/_phase_b_070_impl/__pycache__/leak.cpython-312.pyc', 'pyc'),
            ('phase_b_module', 'kdna/_phase_b_070.py', 'LEAK = True\n'),
            ('core_extra_py', 'kdna/core/_experimental.py', 'LEAK = True\n'),
            ('schema_extra_json', 'kdna/core/_schemas/unlisted-070.schema.json', '{}\n'),
            ('non_bytecode_in_pycache', 'kdna/__pycache__/sneaky.py', 'LEAK = True\n'),
        )
        for label, rel_path, content in leak_cases:
            with self.subTest(case=label, path=rel_path):
                sdk_copy = _stage_clean_sdk_copy(self.tmp / f'sdk-{label}')
                leak_file = sdk_copy / rel_path
                leak_file.parent.mkdir(parents=True, exist_ok=True)
                leak_file.write_text(content, encoding='utf-8')

                backend = _load_backend(sdk_copy, f'kdna_backend_leak_{label}')
                out_dir = self.tmp / f'dist-{label}'
                out_dir.mkdir()

                with self.assertRaises(ValueError) as whl_ctx:
                    backend.build_wheel(str(out_dir))
                self.assertIn('allowlist', str(whl_ctx.exception).lower())

                with self.assertRaises(ValueError) as sdist_ctx:
                    backend.build_sdist(str(out_dir))
                self.assertIn('allowlist', str(sdist_ctx.exception).lower())

                # Fail-closed: no wheel or sdist artifact is emitted on refusal.
                self.assertEqual(list(out_dir.iterdir()), [])

    def test_missing_allowlisted_file_fails_closed(self):
        sdk_copy = _stage_clean_sdk_copy(self.tmp / 'sdk-missing')
        (sdk_copy / 'kdna' / '_sections.py').unlink()
        backend = _load_backend(sdk_copy, 'kdna_backend_missing')
        out_dir = self.tmp / 'dist-missing'
        out_dir.mkdir()

        with self.assertRaises(ValueError) as whl_ctx:
            backend.build_wheel(str(out_dir))
        self.assertIn('missing', str(whl_ctx.exception).lower())
        with self.assertRaises(ValueError):
            backend.build_sdist(str(out_dir))
        self.assertEqual(list(out_dir.iterdir()), [])

    def test_allowed_pycache_dirs_ignored_and_not_packaged(self):
        sdk_copy = _stage_clean_sdk_copy(self.tmp / 'sdk-pycache')
        for cache_file in (
            'kdna/__pycache__/__init__.cpython-312.pyc',
            'kdna/core/__pycache__/_values.cpython-312.pyc',
            'tests/__pycache__/test_public_contract.cpython-312.pyc',
        ):
            target = sdk_copy / cache_file
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b'\x00\x00\x00\x00')

        backend = _load_backend(sdk_copy, 'kdna_backend_pycache')
        out_dir = self.tmp / 'dist-pycache'
        out_dir.mkdir()
        wheel_name = backend.build_wheel(str(out_dir))
        sdist_name = backend.build_sdist(str(out_dir))

        with zipfile.ZipFile(out_dir / wheel_name) as zf:
            self.assertFalse(any('__pycache__' in m or m.endswith('.pyc') for m in zf.namelist()))
        with tarfile.open(out_dir / sdist_name, 'r:gz') as tf:
            self.assertFalse(any('__pycache__' in m.name or m.name.endswith('.pyc') for m in tf.getmembers()))

    def test_unlisted_test_file_and_symlink_rejected(self):
        sdk_copy = _stage_clean_sdk_copy(self.tmp / 'sdk-unlisted-test')
        (sdk_copy / 'tests' / 'test_phase_b_070.py').write_text('def test_noop(): pass\n', encoding='utf-8')
        backend = _load_backend(sdk_copy, 'kdna_backend_unlisted_test')
        out_dir = self.tmp / 'dist-unlisted-test'
        out_dir.mkdir()

        with self.assertRaises(ValueError) as ctx:
            backend.build_sdist(str(out_dir))
        self.assertIn('allowlist', str(ctx.exception).lower())
        self.assertEqual(list(out_dir.iterdir()), [])

        if hasattr(os, 'symlink'):
            sdk_sym = _stage_clean_sdk_copy(self.tmp / 'sdk-symlink')
            outside = self.tmp / 'outside.py'
            outside.write_text('OUTSIDE = 1\n', encoding='utf-8')
            os.symlink(outside, sdk_sym / 'kdna' / 'sym_leak.py')
            sym_backend = _load_backend(sdk_sym, 'kdna_backend_symlink')
            out_sym = self.tmp / 'dist-symlink'
            out_sym.mkdir()
            with self.assertRaises(ValueError) as sym_ctx:
                sym_backend.build_wheel(str(out_sym))
            self.assertIn('symlink', str(sym_ctx.exception).lower())
            self.assertEqual(list(out_sym.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
