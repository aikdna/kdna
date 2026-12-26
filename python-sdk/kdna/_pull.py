"""Pure-stdlib, fail-closed public exemplar fetcher (`kdna.pull`).

Zero automatic network activity on module import or `kdna.load()`. Network I/O occurs
ONLY when the caller explicitly invokes `kdna.pull(...)`.
"""
import hashlib
import hmac
import json
import os
import pathlib
import re
import tempfile
import urllib.error
import urllib.parse
import urllib.request

from ._sections import SECTION_LIMITS, KdnaError, _fail

DEFAULT_BASE_URL = 'https://dl.aikdna.com/exemplars'
MAX_PULL_BYTES = SECTION_LIMITS['compressed_container']  # 16 MiB
MAX_METADATA_BYTES = 1 * 1024 * 1024                     # 1 MiB
MAX_REDIRECTS = 5
_CHUNK_SIZE = 64 * 1024

_SLUG_PART_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{0,127}\Z')
_LANG_RE = re.compile(r'^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{2,8})*\Z')
_HEX64_RE = re.compile(r'^[0-9a-f]{64}\Z')
_LOOPBACK_HOSTS = frozenset(('127.0.0.1', 'localhost', '::1'))


def _validate_slug(slug):
    if type(slug) is not str or not slug:
        _fail('PULL_INVALID_SLUG', 'slug must be a non-empty string', stage='input')
    if any(ord(c) < 32 or ord(c) == 127 for c in slug) or '\\' in slug or '?' in slug or '#' in slug:
        _fail('PULL_INVALID_SLUG', f'Unsafe characters in slug: {slug!r}', stage='input')
    if slug.startswith('/') or slug.endswith('/'):
        _fail('PULL_INVALID_SLUG', f'Slug cannot start or end with "/": {slug!r}', stage='input')
    parts = slug.split('/')
    if len(parts) not in (1, 2):
        _fail('PULL_INVALID_SLUG', f'Slug must be "<slug>" or "<owner>/<slug>": {slug!r}', stage='input')
    for part in parts:
        if part in ('.', '..') or '..' in part or not _SLUG_PART_RE.match(part):
            _fail('PULL_INVALID_SLUG', f'Invalid slug segment {part!r}', stage='input')
    if len(parts) == 2:
        return parts[0], parts[1]
    return None, parts[0]


def _validate_lang(lang):
    if type(lang) is not str or not _LANG_RE.match(lang):
        _fail('PULL_INVALID_LANG', f'Invalid language tag: {lang!r}', stage='input')
    return lang


def _normalize_sha256(value, *, code='PULL_INVALID_DIGEST'):
    if type(value) is not str:
        _fail(code, 'SHA-256 digest must be a 64-character hex string', stage='integrity')
    cleaned = value.strip().lower()
    if cleaned.startswith('sha256:'):
        cleaned = cleaned[7:]
    if not _HEX64_RE.match(cleaned):
        _fail(code, f'Invalid SHA-256 digest format: {value!r}', stage='integrity')
    return cleaned


def _validate_url(url):
    if type(url) is not str or not url or any(ord(c) < 32 or ord(c) == 127 for c in url):
        _fail('PULL_URL_UNSAFE', 'URL must be a non-empty control-free string', stage='input')
    parsed = urllib.parse.urlparse(url)
    if parsed.username is not None or parsed.password is not None:
        _fail('PULL_URL_UNSAFE', 'Embedded URL credentials are refused', stage='input')
    if parsed.fragment:
        _fail('PULL_URL_UNSAFE', 'URL fragments are refused', stage='input')
    scheme = (parsed.scheme or '').lower()
    host = (parsed.hostname or '').lower()
    if not host:
        _fail('PULL_URL_UNSAFE', f'URL missing hostname: {url!r}', stage='input')
    if scheme == 'https':
        return url
    if scheme == 'http' and host in _LOOPBACK_HOSTS:
        return url
    _fail(
        'PULL_URL_UNSAFE',
        f'Refused non-HTTPS URL scheme/host: {scheme}://{host}',
        stage='input',
    )


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self):
        super().__init__()
        self._hops = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self._hops += 1
        if self._hops > MAX_REDIRECTS:
            _fail('PULL_REDIRECT_LIMIT', f'Exceeded maximum {MAX_REDIRECTS} redirects', stage='input')
        resolved = urllib.parse.urljoin(req.full_url, newurl)
        _validate_url(resolved)
        return super().redirect_request(req, fp, code, msg, headers, resolved)


def _build_opener(url=None):
    handlers = [_SafeRedirectHandler()]
    if url is not None:
        host = (urllib.parse.urlparse(url).hostname or '').lower()
        if host in _LOOPBACK_HOSTS:
            handlers.insert(0, urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers)


def _fetch_small_bytes(opener, url, *, timeout):
    _validate_url(url)
    req = urllib.request.Request(url, headers={'User-Agent': 'aikdna-python-sdk/1.0'})
    try:
        with opener.open(req, timeout=timeout) as resp:
            cl = resp.headers.get('Content-Length')
            if cl is not None:
                try:
                    if int(cl) > MAX_METADATA_BYTES:
                        _fail('PULL_SIZE_EXCEEDED', 'Metadata document exceeds 1 MiB cap', stage='integrity')
                except ValueError:
                    pass
            chunks = []
            total = 0
            while True:
                chunk = resp.read(_CHUNK_SIZE)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_METADATA_BYTES:
                    _fail('PULL_SIZE_EXCEEDED', 'Metadata document exceeds 1 MiB cap', stage='integrity')
                chunks.append(chunk)
            return b''.join(chunks)
    except urllib.error.HTTPError as exc:
        code = exc.code
        try:
            exc.close()
        except Exception:
            pass
        if code == 404:
            return None
        _fail('PULL_NETWORK_ERROR', f'HTTP {code} fetching {url}', stage='input')
    except urllib.error.URLError as exc:
        _fail('PULL_NETWORK_ERROR', f'Network error fetching {url}: {exc.reason}', stage='input')


def _parse_checksum_text(text, expected_filename):
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#'):
            continue
        parts = line.split()
        if len(parts) == 1 and _HEX64_RE.match(parts[0].lower()):
            return parts[0].lower()
        if len(parts) >= 2 and _HEX64_RE.match(parts[0].lower()):
            fname = parts[1].lstrip('*')
            if fname == expected_filename or pathlib.PurePosixPath(fname).name == expected_filename:
                return parts[0].lower()
    return None


def _resolve_from_manifest(doc, owner, slug_leaf, lang, base_url):
    if type(doc) is not dict:
        return None

    def _extract_edition(entry):
        if type(entry) is not dict:
            return None
        editions = entry.get('editions') or entry.get('files')
        if type(editions) is dict:
            ed = editions.get(lang)
            if type(ed) is dict:
                raw_url = ed.get('url') or ed.get('path')
                sha = ed.get('sha256')
                fname = ed.get('file_name') or ed.get('filename')
                if raw_url:
                    return raw_url, sha, fname
        if entry.get('lang') in (None, lang) and (entry.get('url') or entry.get('path')):
            return entry.get('url') or entry.get('path'), entry.get('sha256'), entry.get('file_name') or entry.get('filename')
        return None

    # 1. Single-work Contract A manifest (e.g. whitepaper/latest.json)
    if doc.get('work_slug') == slug_leaf or doc.get('slug') == slug_leaf:
        found = _extract_edition(doc)
        if found:
            raw_url, sha, fname = found
            resolved_url = urllib.parse.urljoin(base_url.rstrip('/') + '/', raw_url)
            return resolved_url, sha, fname

    # 2. Multi-work manifest (`exemplars`, `assets`, `items` as dict or list)
    full_key = f'{owner}/{slug_leaf}' if owner else slug_leaf
    for container_key in ('exemplars', 'assets', 'items'):
        container = doc.get(container_key)
        if type(container) is dict:
            for key in (full_key, slug_leaf):
                if key in container:
                    found = _extract_edition(container[key])
                    if found:
                        raw_url, sha, fname = found
                        resolved_url = urllib.parse.urljoin(base_url.rstrip('/') + '/', raw_url)
                        return resolved_url, sha, fname
        elif type(container) is list:
            for item in container:
                if type(item) is not dict:
                    continue
                item_slug = item.get('slug') or item.get('work_slug')
                item_owner = item.get('owner')
                if item_slug != slug_leaf:
                    continue
                if owner and item_owner and item_owner != owner:
                    continue
                if item.get('lang') is not None and item.get('lang') != lang:
                    continue
                found = _extract_edition(item)
                if found:
                    raw_url, sha, fname = found
                    resolved_url = urllib.parse.urljoin(base_url.rstrip('/') + '/', raw_url)
                    return resolved_url, sha, fname
    return None


def _resolve_target_path(dest, filename):
    if '/' in filename or '\\' in filename or filename in ('', '.', '..') or '..' in filename:
        _fail('PULL_INVALID_SLUG', f'Unsafe destination filename: {filename!r}', stage='input')
    if dest is None:
        cache_root = os.environ.get('KDNA_CACHE_DIR')
        if cache_root:
            target_dir = pathlib.Path(cache_root)
        else:
            xdg = os.environ.get('XDG_CACHE_HOME')
            base = pathlib.Path(xdg) if xdg else (pathlib.Path.home() / '.cache')
            target_dir = base / 'kdna' / 'exemplars'
        return target_dir / filename

    try:
        dest_str = os.fspath(dest)
    except TypeError:
        _fail('READ_INPUT_INVALID', 'dest must be a str, PathLike, or None', stage='input')
    if type(dest_str) is not str or not dest_str:
        _fail('READ_INPUT_INVALID', 'dest must be a non-empty path', stage='input')
    dest_path = pathlib.Path(dest_str)
    if dest_path.is_symlink():
        _fail('PULL_UNSAFE_DEST', 'Refusing to write to symlink destination', stage='input')
    if (
        dest_path.is_dir()
        or dest_str.endswith('/')
        or dest_str.endswith(os.sep)
        or dest_path.suffix.lower() != '.kdna'
    ):
        final = dest_path / filename
    else:
        final = dest_path
    if final.is_symlink():
        _fail('PULL_UNSAFE_DEST', 'Refusing to overwrite symlink destination', stage='input')
    return final


def pull(
    slug,
    *,
    lang='en',
    dest=None,
    base_url=DEFAULT_BASE_URL,
    expected_sha256=None,
    timeout=30,
):
    """Fetch a public `.kdna` asset with fail-closed SHA-256 verification and atomic placement."""
    owner, slug_leaf = _validate_slug(slug)
    lang = _validate_lang(lang)
    _validate_url(base_url)
    if type(timeout) not in (int, float) or type(timeout) is bool or timeout <= 0:
        _fail('READ_INPUT_INVALID', 'timeout must be a positive number', stage='input')

    caller_sha = _normalize_sha256(expected_sha256) if expected_sha256 is not None else None
    opener = _build_opener(base_url)

    base_clean = base_url.rstrip('/')
    artifact_url = None
    resolved_sha = None
    filename = f'{slug_leaf}.{lang}.kdna'

    # 1. Try manifest (`latest.json` or direct `.json` index URL)
    manifest_url = base_url if base_clean.endswith('.json') else f'{base_clean}/latest.json'
    manifest_bytes = _fetch_small_bytes(opener, manifest_url, timeout=timeout)
    if manifest_bytes is not None:
        try:
            manifest_doc = json.loads(manifest_bytes.decode('utf-8'))
        except (UnicodeDecodeError, json.JSONDecodeError):
            _fail('PULL_MANIFEST_INVALID', f'Malformed JSON manifest at {manifest_url}', stage='integrity')
        resolved = _resolve_from_manifest(manifest_doc, owner, slug_leaf, lang, base_clean)
        if resolved is not None:
            cand_url, cand_sha, cand_fname = resolved
            _validate_url(cand_url)
            artifact_url = cand_url
            if cand_fname:
                filename = pathlib.PurePosixPath(cand_fname).name
            if cand_sha is not None:
                resolved_sha = _normalize_sha256(cand_sha)

    # 2. Fall back to direct URL under base_url + sidecar `.sha256` / `SHA256SUMS`
    if artifact_url is None:
        rel_path = f'{owner}/{filename}' if owner else filename
        artifact_url = f'{base_clean}/{rel_path}'
        _validate_url(artifact_url)

    if resolved_sha is None:
        sidecar = _fetch_small_bytes(opener, artifact_url + '.sha256', timeout=timeout)
        if sidecar is not None:
            parsed_sha = _parse_checksum_text(sidecar.decode('utf-8', errors='replace'), filename)
            if parsed_sha is not None:
                resolved_sha = parsed_sha

    if resolved_sha is None:
        for sums_name in ('SHA256SUMS', 'SHA256SUMS.txt'):
            sums_bytes = _fetch_small_bytes(opener, f'{base_clean}/{sums_name}', timeout=timeout)
            if sums_bytes is not None:
                parsed_sha = _parse_checksum_text(sums_bytes.decode('utf-8', errors='replace'), filename)
                if parsed_sha is not None:
                    resolved_sha = parsed_sha
                    break

    if caller_sha is not None and resolved_sha is not None and not hmac.compare_digest(caller_sha, resolved_sha):
        _fail(
            'PULL_DIGEST_MISMATCH',
            'Caller expected_sha256 disagrees with server manifest/checksum digest',
            stage='integrity',
        )

    final_expected_sha = caller_sha or resolved_sha
    if final_expected_sha is None:
        _fail(
            'PULL_DIGEST_MISSING',
            'Fail-closed: no valid SHA-256 digest found via expected_sha256, manifest, .sha256 sidecar, or SHA256SUMS',
            stage='integrity',
        )

    final_path = _resolve_target_path(dest, filename)
    target_dir = final_path.parent
    target_dir.mkdir(parents=True, exist_ok=True)

    tmp_fd = None
    tmp_path = None
    try:
        req = urllib.request.Request(artifact_url, headers={'User-Agent': 'aikdna-python-sdk/1.0'})
        with opener.open(req, timeout=timeout) as resp:
            cl = resp.headers.get('Content-Length')
            if cl is not None:
                try:
                    if int(cl) > MAX_PULL_BYTES:
                        _fail(
                            'PULL_SIZE_EXCEEDED',
                            f'Artifact Content-Length ({cl}) exceeds 16 MiB limit',
                            stage='integrity',
                        )
                except ValueError:
                    pass

            tmp_fd, tmp_name = tempfile.mkstemp(prefix='.kdna-pull-', suffix='.tmp', dir=str(target_dir))
            tmp_path = pathlib.Path(tmp_name)
            hasher = hashlib.sha256()
            total = 0
            with os.fdopen(tmp_fd, 'wb') as out_fp:
                tmp_fd = None
                while True:
                    chunk = resp.read(_CHUNK_SIZE)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_PULL_BYTES:
                        _fail(
                            'PULL_SIZE_EXCEEDED',
                            f'Downloaded artifact exceeds 16 MiB streaming limit',
                            stage='integrity',
                        )
                    hasher.update(chunk)
                    out_fp.write(chunk)
                out_fp.flush()

        observed_sha = hasher.hexdigest()
        if not hmac.compare_digest(observed_sha, final_expected_sha):
            _fail(
                'PULL_DIGEST_MISMATCH',
                f'SHA-256 mismatch: expected {final_expected_sha}, observed {observed_sha}',
                stage='integrity',
            )

        os.replace(str(tmp_path), str(final_path))
        tmp_path = None
        return final_path
    except KdnaError:
        raise
    except urllib.error.HTTPError as exc:
        code = exc.code
        try:
            exc.close()
        except Exception:
            pass
        _fail('PULL_NETWORK_ERROR', f'HTTP {code} downloading {artifact_url}', stage='input')
    except urllib.error.URLError as exc:
        _fail('PULL_NETWORK_ERROR', f'Network error downloading {artifact_url}: {exc.reason}', stage='input')
    except OSError as exc:
        _fail('PULL_IO_ERROR', f'Filesystem error saving {final_path}: {exc}', stage='input')
    finally:
        if tmp_fd is not None:
            try:
                os.close(tmp_fd)
            except OSError:
                pass
        if tmp_path is not None:
            try:
                tmp_path.unlink()
            except OSError:
                pass


__all__ = ['DEFAULT_BASE_URL', 'MAX_PULL_BYTES', 'pull']
