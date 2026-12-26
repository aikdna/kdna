"""Dependency-free PEP 517 backend for this pure-Python distribution.

Only the explicit source allowlist is distributable; retired source, unlisted
prototype directories, and local test outputs cannot enter the wheel or sdist.
No build-time executable hooks run.
"""
import ast
import base64
import csv
import gzip
import hashlib
import io
import os
import pathlib
import tarfile
import zipfile

try:
    import tomllib
except ModuleNotFoundError:  # Python 3.10 stdlib fallback
    tomllib = None


def _strip_toml_comment(line):
    in_quote = None
    escaped = False
    for idx, ch in enumerate(line):
        if in_quote:
            if escaped:
                escaped = False
            elif ch == '\\' and in_quote == '"':
                escaped = True
            elif ch == in_quote:
                in_quote = None
        else:
            if ch in ('"', "'"):
                in_quote = ch
            elif ch == '#':
                return line[:idx]
    return line


def _bracket_balance(text):
    balance = 0
    in_quote = None
    escaped = False
    for ch in text:
        if in_quote:
            if escaped:
                escaped = False
            elif ch == '\\' and in_quote == '"':
                escaped = True
            elif ch == in_quote:
                in_quote = None
        else:
            if ch in ('"', "'"):
                in_quote = ch
            elif ch == '[':
                balance += 1
            elif ch == ']':
                balance -= 1
    return balance


def _parse_project_metadata_fallback(text):
    section = None
    project = {}
    optional_deps = {}
    pending_target = None
    pending_key = None
    pending_val = []
    for raw_line in text.splitlines():
        line = _strip_toml_comment(raw_line).strip()
        if not line:
            continue
        if pending_key is not None:
            pending_val.append(line)
            joined = ' '.join(pending_val)
            if _bracket_balance(joined) <= 0:
                pending_target[pending_key] = ast.literal_eval(joined)
                pending_target = None
                pending_key = None
                pending_val = []
            continue
        if line.startswith('[') and line.endswith(']'):
            section = line[1:-1].strip()
            continue
        if section in ('project', 'project.optional-dependencies') and '=' in line:
            key, val = (part.strip() for part in line.split('=', 1))
            target = project if section == 'project' else optional_deps
            if _bracket_balance(val) > 0:
                pending_target = target
                pending_key = key
                pending_val = [val]
            else:
                target[key] = ast.literal_eval(val)
    if optional_deps:
        project['optional-dependencies'] = optional_deps
    return project


def _read_project_metadata(pyproject_path):
    text = pyproject_path.read_text(encoding='utf-8')
    if tomllib is not None:
        return tomllib.loads(text)['project']
    return _parse_project_metadata_fallback(text)


ROOT = pathlib.Path(__file__).resolve().parent.parent
PROJECT = _read_project_metadata(ROOT / 'pyproject.toml')
NAME = PROJECT['name'].replace('-', '_')
VERSION = PROJECT['version']
DIST = f'{NAME}-{VERSION}.dist-info'

# Explicit allowlist of distributable files under `kdna/`. Any unlisted file or
# directory under `kdna/` (such as experimental prototype trees) fails closed.
RUNTIME_FILE_ALLOWLIST = (
    'kdna/__init__.py',
    'kdna/_asset.py',
    'kdna/_cbor.py',
    'kdna/_compact.py',
    'kdna/_crypto.py',
    'kdna/_pull.py',
    'kdna/_sections.py',
    'kdna/cli.py',
    'kdna/core/__init__.py',
    'kdna/core/_components.py',
    'kdna/core/_container.py',
    'kdna/core/_digests.py',
    'kdna/core/_ir.py',
    'kdna/core/_schema.py',
    'kdna/core/_schemas/agent-host-capabilities.schema.json',
    'kdna/core/_schemas/agent-host-receipt.schema.json',
    'kdna/core/_schemas/agent-host-request.schema.json',
    'kdna/core/_schemas/bundle-profile.schema.json',
    'kdna/core/_schemas/canonical-ir-0.1.schema.json',
    'kdna/core/_schemas/canonical-ir-0.2.schema.json',
    'kdna/core/_schemas/checksums.schema.json',
    'kdna/core/_schemas/consumption-plan.schema.json',
    'kdna/core/_schemas/digest-evidence.schema.json',
    'kdna/core/_schemas/external-grant-envelope.schema.json',
    'kdna/core/_schemas/external-key-grant.schema.json',
    'kdna/core/_schemas/generated-contract.json',
    'kdna/core/_schemas/judgment-trace.schema.json',
    'kdna/core/_schemas/load-contract.schema.json',
    'kdna/core/_schemas/load-plan.schema.json',
    'kdna/core/_schemas/manifest-0.2.schema.json',
    'kdna/core/_schemas/manifest.schema.json',
    'kdna/core/_schemas/payload-profile-0.2.schema.json',
    'kdna/core/_schemas/payload-profile.schema.json',
    'kdna/core/_schemas/public-diagnostics.json',
    'kdna/core/_schemas/public-vocabulary.json',
    'kdna/core/_schemas/read-contract-0.1.schema.json',
    'kdna/core/_schemas/read-contract-0.2.schema.json',
    'kdna/core/_schemas/runtime-capsule.schema.json',
    'kdna/core/_values.py',
    'kdna/public-contract-binding.json',
    'kdna/read.py',
    'kdna/tools.py',
)
_RUNTIME_FILE_ALLOWLIST_SET = frozenset(RUNTIME_FILE_ALLOWLIST)
RUNTIME_DIR_ALLOWLIST = frozenset({'kdna', 'kdna/core', 'kdna/core/_schemas'})
ALLOWED_RUNTIME_PYCACHE_DIRS = frozenset({'kdna/__pycache__', 'kdna/core/__pycache__'})

SDIST_ROOT_FILES = (
    'LICENSE',
    'NOTICE',
    'README.md',
    'build_support/backend.py',
    'pyproject.toml',
    'scripts/build-source-distribution.py',
    'surface-disposition.json',
)
SDIST_TEST_FILES = (
    'tests/basic_read.py',
    'tests/scenarios.py',
    'tests/test_build_backend_allowlist.py',
    'tests/test_components.py',
    'tests/test_consumer_sdk_10.py',
    'tests/test_container_deflate.py',
    'tests/test_crypto_aead_010.py',
    'tests/test_material_reference.py',
    'tests/test_public_contract.py',
    'tests/test_sections_relationship_guard.py',
    'tests/test_sections_rfc0024.py',
    'tests/test_sections_security_failclosed.py',
)
_SDIST_TEST_FILES_SET = frozenset(SDIST_TEST_FILES)
SDIST_FIXTURE_DIRS = frozenset({'tests/fixtures', 'tests/fixtures/material-reference'})
SDIST_FIXTURE_EXTENSIONS = frozenset({'.kdna', '.json'})
ALLOWED_TEST_PYCACHE_DIRS = frozenset({'tests/__pycache__'})


def get_requires_for_build_wheel(config_settings=None):
    return []


def get_requires_for_build_sdist(config_settings=None):
    return []


def _metadata():
    if PROJECT.get('dependencies', []) != []:
        raise ValueError('Core SDK dependencies must remain empty (stdlib only)')
    headers = [
        'Metadata-Version: 2.4',
        f'Name: {PROJECT["name"]}',
        f'Version: {VERSION}',
        f'Summary: {PROJECT["description"]}',
        f'Requires-Python: {PROJECT["requires-python"]}',
    ]
    optional_deps = PROJECT.get('optional-dependencies', {})
    for extra_name, reqs in optional_deps.items():
        headers.append(f'Provides-Extra: {extra_name}')
        for req in reqs:
            headers.append(f'Requires-Dist: {req}; extra == "{extra_name}"')
    headers.extend([
        'License-Expression: Apache-2.0',
        'License-File: LICENSE',
        'License-File: NOTICE',
        'Description-Content-Type: text/markdown',
    ])
    text = '\n'.join(headers) + '\n\n' + (ROOT / 'README.md').read_text(encoding='utf-8')
    return {f'{DIST}/METADATA': text.encode('utf-8'),
            f'{DIST}/WHEEL': b'Wheel-Version: 1.0\nGenerator: kdna-stdlib-pep517/1\nRoot-Is-Purelib: true\nTag: py3-none-any\n',
            f'{DIST}/licenses/LICENSE': (ROOT / 'LICENSE').read_bytes(),
            f'{DIST}/licenses/NOTICE': (ROOT / 'NOTICE').read_bytes()}


def _audit_pycache_dir(pycache_path, root):
    for entry in sorted(os.scandir(pycache_path), key=lambda item: item.name):
        rel = pathlib.Path(entry.path).relative_to(root).as_posix()
        if entry.is_symlink():
            raise ValueError(f'Symlinks are not allowed in the distribution: {rel}')
        if not entry.is_file(follow_symlinks=False):
            raise ValueError(f'Unexpected non-file entry inside bytecode cache: {rel}')
        if pathlib.Path(entry.name).suffix not in ('.pyc', '.pyo'):
            raise ValueError(f'Non-bytecode file inside __pycache__ refused by allowlist: {rel}')


def _read_regular_file(root, relative, anchor_dir):
    anchor = anchor_dir.resolve()
    current = root
    for part in pathlib.PurePosixPath(relative).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f'Symlinks are not allowed in the distribution: {relative}')
    if not current.is_file():
        raise ValueError(f'Allowlisted distribution file is missing or not a regular file: {relative}')
    resolved = current.resolve()
    try:
        resolved.relative_to(anchor)
    except ValueError as exc:
        raise ValueError(f'Allowlisted distribution file escapes root: {relative}') from exc
    return current.read_bytes()


def _audit_runtime_tree(root):
    kdna_dir = root / 'kdna'
    if kdna_dir.is_symlink():
        raise ValueError('Symlinks are not allowed in the distribution: kdna')
    if not kdna_dir.is_dir():
        raise ValueError('Runtime package directory kdna/ is missing')

    def _walk(directory):
        for entry in sorted(os.scandir(directory), key=lambda item: item.name):
            rel = pathlib.Path(entry.path).relative_to(root).as_posix()
            if entry.is_symlink():
                raise ValueError(f'Symlinks are not allowed in the distribution: {rel}')
            if entry.is_dir(follow_symlinks=False):
                if rel in ALLOWED_RUNTIME_PYCACHE_DIRS:
                    _audit_pycache_dir(entry.path, root)
                elif rel in RUNTIME_DIR_ALLOWLIST:
                    _walk(entry.path)
                else:
                    raise ValueError(
                        f'Unlisted directory in runtime package refused by explicit allowlist: {rel}'
                    )
            elif entry.is_file(follow_symlinks=False):
                if rel not in _RUNTIME_FILE_ALLOWLIST_SET:
                    raise ValueError(
                        f'Unlisted file in runtime package refused by explicit allowlist: {rel}'
                    )
            else:
                raise ValueError(f'Unsupported non-regular entry in runtime package: {rel}')

    _walk(kdna_dir)


def _runtime_files(root=ROOT):
    root = pathlib.Path(root)
    _audit_runtime_tree(root)
    kdna_dir = root / 'kdna'
    files = {}
    for relative in RUNTIME_FILE_ALLOWLIST:
        files[relative] = _read_regular_file(root, relative, kdna_dir)
    return files


def _sdist_root_files(root=ROOT):
    root = pathlib.Path(root)
    files = {}
    for relative in SDIST_ROOT_FILES:
        files[relative] = _read_regular_file(root, relative, root)
    return files


def _sdist_test_files(root=ROOT):
    root = pathlib.Path(root)
    tests_dir = root / 'tests'
    if tests_dir.is_symlink():
        raise ValueError('Symlink in test source: tests')
    if not tests_dir.is_dir():
        raise ValueError('Test source directory tests/ is missing')

    fixture_files = []

    def _walk_tests(directory, rel_dir):
        for entry in sorted(os.scandir(directory), key=lambda item: item.name):
            rel = pathlib.Path(entry.path).relative_to(root).as_posix()
            if entry.is_symlink():
                raise ValueError(f'Symlink in test source: {rel}')
            if entry.is_dir(follow_symlinks=False):
                if rel in ALLOWED_TEST_PYCACHE_DIRS:
                    _audit_pycache_dir(entry.path, root)
                elif rel in SDIST_FIXTURE_DIRS:
                    _walk_tests(entry.path, rel)
                else:
                    raise ValueError(
                        f'Unlisted test directory refused by explicit allowlist: {rel}'
                    )
            elif entry.is_file(follow_symlinks=False):
                if rel_dir == 'tests':
                    if rel not in _SDIST_TEST_FILES_SET:
                        raise ValueError(
                            f'Unlisted test file refused by explicit allowlist: {rel}'
                        )
                elif rel_dir in SDIST_FIXTURE_DIRS:
                    if pathlib.Path(entry.name).suffix not in SDIST_FIXTURE_EXTENSIONS:
                        raise ValueError(
                            f'Unlisted fixture file type refused by explicit allowlist: {rel}'
                        )
                    fixture_files.append(rel)
                else:
                    raise ValueError(f'Unlisted test file refused by explicit allowlist: {rel}')
            else:
                raise ValueError(f'Unsupported non-regular entry in test source: {rel}')

    _walk_tests(tests_dir, 'tests')
    files = {}
    for relative in SDIST_TEST_FILES:
        files[relative] = _read_regular_file(root, relative, tests_dir)
    for relative in sorted(fixture_files):
        files[relative] = _read_regular_file(root, relative, tests_dir)
    return files


def prepare_metadata_for_build_wheel(metadata_directory, config_settings=None):
    for relative, data in _metadata().items():
        path = pathlib.Path(metadata_directory) / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return DIST


def build_wheel(wheel_directory, config_settings=None, metadata_directory=None):
    files = _runtime_files() | _metadata()
    rows = []
    for name, data in sorted(files.items()):
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')
        rows.append((name, 'sha256=' + digest, str(len(data))))
    rows.append((f'{DIST}/RECORD', '', ''))
    output = io.StringIO(newline='')
    csv.writer(output, lineterminator='\n').writerows(rows)
    files[f'{DIST}/RECORD'] = output.getvalue().encode()
    name = f'{NAME}-{VERSION}-py3-none-any.whl'
    with zipfile.ZipFile(pathlib.Path(wheel_directory) / name, 'w') as archive:
        for relative, data in sorted(files.items()):
            info = zipfile.ZipInfo(relative, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    return name


def build_sdist(sdist_directory, config_settings=None):
    prefix = f'{NAME}-{VERSION}'
    files = _runtime_files() | _sdist_root_files() | _sdist_test_files()
    files['PKG-INFO'] = _metadata()[f'{DIST}/METADATA']
    name = prefix + '.tar.gz'
    with open(pathlib.Path(sdist_directory) / name, 'wb') as output:
        with gzip.GzipFile(filename='', fileobj=output, mode='wb', mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode='w') as archive:
                for relative, data in sorted(files.items()):
                    info = tarfile.TarInfo(prefix + '/' + relative)
                    info.size = len(data)
                    info.mode = 0o644
                    archive.addfile(info, io.BytesIO(data))
    return name
