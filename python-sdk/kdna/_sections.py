"""Pure-Python standard-library reader for KDNA Container 0.6.0 (RFC-0024 Tier-0/Tier-1) and 0.2.0.

Zero third-party dependencies. Enforces bounded container/entry/total/ratio limits,
symlink refusal, raw DEFLATE strict bounds, pre-CBOR SHA-256 verification, and
deterministic support/qualify/conflict mandatory closure semantics.
"""
import copy
import hashlib
import json
import math
import os
import re
import stat
import zlib

from ._cbor import MAX_COLLECTION_ITEMS, decode_cbor
from .core import admit_bytes, inspect_snapshot
from .core._container import parse_container as _parse_020_container, decode_payload as _decode_020_payload
from .core._digests import (
    content_tree as _content_tree,
    digest as _sha256_digest,
    evidence as _digest_evidence,
    runtime_entries as _runtime_entries_020,
    runtime_names as _runtime_names_020,
    word as _word,
)
from .core._ir import build_ir as _build_020_ir
from .core._schema import TUPLE as _TUPLE_020, validate as _validate_020
from .core._values import Rejection, entry_name, jcs, number_text, parse_json, scalar

REALITY_FIRST_PREAMBLE = (
    'Reality > File: verified live facts (primary sources, current state, and direct observations) '
    'take precedence over stale factual premises in this file; note any stale premise explicitly '
    'while keeping human priorities, boundaries, and conflict brakes intact.'
)

SECTION_LIMITS = {
    'container': 25 * 1024 * 1024,            # 25 MiB
    'compressed_container': 16 * 1024 * 1024, # 16 MiB
    'entries': 128,
    'entry': 16 * 1024 * 1024,                # 16 MiB
    'total': 64 * 1024 * 1024,                # 64 MiB
    'ratio': 100,
}

PAYLOAD_ENVELOPE_MAX_BYTES = 24 * 1024 * 1024  # 24 MiB AEAD envelope cap (RFC-0018)

SUPPORTED_LOADER_VERSION = (0, 39, 1)
SUPPORTED_LOADER_VERSION_STR = '0.39.1'

_SUPPORTED_ASSET_CRITICAL_EXTENSIONS = frozenset()
_SUPPORTED_JUDGMENT_CRITICAL_EXTENSIONS = frozenset()
SUPPORTED_CRITICAL_EXTENSIONS = _SUPPORTED_ASSET_CRITICAL_EXTENSIONS | _SUPPORTED_JUDGMENT_CRITICAL_EXTENSIONS

KDSIG_PROFILE = 'kdsig.ed25519'
KDSIG_PROFILE_VERSION = '0.1.0'
KDSIG_ALGORITHM = 'ed25519'
_KDSIG_BUNDLE_FIELDS = frozenset(('algorithm', 'content_digest', 'profile', 'profile_version', 'public_key', 'signature'))
_KDSIG_EXCLUDED_EXACT = frozenset(('.DS_Store', 'build-receipt.json', 'signature.kdsig'))

_STRICT_LOADER_VERSION_RE = re.compile(r'^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z')
_PACK_NAME_RE = re.compile(r'^sections/pack-(0|[1-9][0-9]*)\.kdnab\Z')
_DIGEST_RE = re.compile(r'^sha256:[0-9a-f]{64}\Z')
_HEX64_RE = re.compile(r'^[0-9a-f]{64}\Z')
_HEX128_RE = re.compile(r'^[0-9a-f]{128}\Z')
_RESERVED_MEMBERS = frozenset({'mimetype', 'kdna.json', 'checksums.json', 'signature.kdsig', 'payload.kdnab'})

# Pure-Python RFC 8032 Ed25519 verification constants (zero third-party dependencies).
_ED25519_P = (1 << 255) - 19
_ED25519_L = (1 << 252) + 27742317777372353535851937790883648493
_ED25519_D = (-121665 * pow(121666, _ED25519_P - 2, _ED25519_P)) % _ED25519_P
_ED25519_I = pow(2, (_ED25519_P - 1) // 4, _ED25519_P)
_ED25519_BY = (4 * pow(5, _ED25519_P - 2, _ED25519_P)) % _ED25519_P


def _ed25519_recover_x(y, sign):
    if y >= _ED25519_P:
        return None
    p = _ED25519_P
    y2 = (y * y) % p
    u = (y2 - 1) % p
    v = (_ED25519_D * y2 + 1) % p
    if v == 0:
        return None
    v3 = (v * v * v) % p
    v7 = (v3 * v3 * v) % p
    x = (u * v3 * pow((u * v7) % p, (p - 5) // 8, p)) % p
    vx2 = (v * x * x) % p
    if vx2 == u:
        pass
    elif vx2 == (-u) % p:
        x = (x * _ED25519_I) % p
    else:
        return None
    if x == 0 and sign == 1:
        return None
    if (x & 1) != sign:
        x = p - x
    return x


def _ed25519_decode_point(enc):
    if type(enc) is not bytes or len(enc) != 32:
        return None
    y = int.from_bytes(enc, 'little')
    sign = (y >> 255) & 1
    y &= (1 << 255) - 1
    x = _ed25519_recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, (x * y) % _ED25519_P)


def _ed25519_point_add(p1, p2):
    p = _ED25519_P
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = ((y1 - x1) * (y2 - x2)) % p
    b = ((y1 + x1) * (y2 + x2)) % p
    c = (2 * _ED25519_D * t1 * t2) % p
    d = (2 * z1 * z2) % p
    e = (b - a) % p
    f = (d - c) % p
    g = (d + c) % p
    h = (b + a) % p
    return ((e * f) % p, (g * h) % p, (f * g) % p, (e * h) % p)


def _ed25519_point_mul(k, point):
    res = (0, 1, 1, 0)
    addend = point
    while k > 0:
        if k & 1:
            res = _ed25519_point_add(res, addend)
        addend = _ed25519_point_add(addend, addend)
        k >>= 1
    return res


def _ed25519_point_equal(p1, p2):
    p = _ED25519_P
    return (p1[0] * p2[2] - p2[0] * p1[2]) % p == 0 and (p1[1] * p2[2] - p2[1] * p1[2]) % p == 0


_ED25519_BX = _ed25519_recover_x(_ED25519_BY, 0)
_ED25519_BASE = (_ED25519_BX, _ED25519_BY, 1, (_ED25519_BX * _ED25519_BY) % _ED25519_P)


def _ed25519_verify(public_key_bytes, message, signature_bytes):
    """Verify an RFC 8032 Ed25519 signature strictly (rejects S >= L and small-order keys)."""
    if (
        type(public_key_bytes) is not bytes
        or len(public_key_bytes) != 32
        or type(signature_bytes) is not bytes
        or len(signature_bytes) != 64
        or type(message) is not bytes
    ):
        return False
    a_point = _ed25519_decode_point(public_key_bytes)
    if a_point is None:
        return False
    r_bytes = signature_bytes[:32]
    r_point = _ed25519_decode_point(r_bytes)
    if r_point is None:
        return False
    s = int.from_bytes(signature_bytes[32:], 'little')
    if s >= _ED25519_L:
        return False
    if _ed25519_point_equal(_ed25519_point_mul(8, a_point), (0, 1, 1, 0)):
        return False
    k = int.from_bytes(hashlib.sha512(r_bytes + public_key_bytes + message).digest(), 'little') % _ED25519_L
    lhs = _ed25519_point_mul(s, _ED25519_BASE)
    rhs = _ed25519_point_add(r_point, _ed25519_point_mul(k, a_point))
    return _ed25519_point_equal(lhs, rhs)


class KdnaError(Exception):
    """Fail-closed error raised on invalid, unsupported, or hostile KDNA assets."""

    def __init__(self, code, message='', stage='input'):
        self.code = code
        self.reason = code
        self.stage = stage
        self.message = message or code
        super().__init__(f'{code}: {message}' if message else code)


def _fail(code, message='', stage='input'):
    raise KdnaError(code, message, stage)


def _is_nonempty_str(value):
    return type(value) is str and len(value) > 0 and scalar(value)


def _as_int(value):
    if type(value) is int:
        return value if 0 <= value <= 9007199254740991 else None
    if type(value) is float and math.isfinite(value) and value == int(value) and 0 <= value <= 9007199254740991:
        return int(value)
    return None


def _inflate_raw_strict(encoded, max_out):
    max_out_int = _as_int(max_out)
    if not encoded or max_out_int is None or max_out_int < 0:
        _fail('READ_CORE_INVALID', 'Invalid deflate payload or output limit', stage='content')
    inflater = zlib.decompressobj(-15)
    try:
        decoded = inflater.decompress(encoded, max_out_int + 1)
        if len(decoded) > max_out_int or not inflater.eof:
            _fail('READ_CORE_INVALID', 'Deflate stream truncated or exceeded decoded limit', stage='content')
        if inflater.unconsumed_tail or inflater.unused_data:
            _fail('READ_CORE_INVALID', 'Trailing bytes after deflate end-of-block', stage='content')
        tail = inflater.flush()
        if tail:
            _fail('READ_CORE_INVALID', 'Unexpected trailing deflate output', stage='content')
        return decoded
    except zlib.error:
        _fail('READ_CORE_INVALID', 'Corrupt raw deflate stream', stage='content')


def _read_container_file(path):
    try:
        path_str = os.fspath(path)
    except TypeError:
        _fail('READ_INPUT_INVALID', 'Path must be a str or os.PathLike', stage='input')
    if type(path_str) is not str:
        _fail('READ_INPUT_INVALID', 'Path must be a str or os.PathLike', stage='input')
    if not hasattr(os, 'O_NOFOLLOW'):
        try:
            lstat = os.lstat(path_str)
        except OSError as exc:
            _fail('READ_CORE_INVALID', f'Cannot stat container file: {exc}', stage='input')
        if stat.S_ISLNK(lstat.st_mode):
            _fail('READ_CORE_INVALID', 'Symlink container path is refused', stage='input')
        if not stat.S_ISREG(lstat.st_mode):
            _fail('READ_CORE_INVALID', 'Container path is not a regular file', stage='input')
    else:
        lstat = None
    open_flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    try:
        fd = os.open(path_str, open_flags)
    except OSError as exc:
        _fail('READ_CORE_INVALID', f'Cannot open container file: {exc}', stage='input')
    try:
        stream = os.fdopen(fd, 'rb', buffering=0)
    except OSError as exc:
        try:
            os.close(fd)
        except OSError:
            pass
        _fail('READ_CORE_INVALID', f'Cannot wrap container file descriptor: {exc}', stage='input')
    try:
        with stream:
            meta = os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode):
                _fail('READ_CORE_INVALID', 'Container path is not a regular file', stage='input')
            if lstat is not None and (meta.st_dev, meta.st_ino) != (lstat.st_dev, lstat.st_ino):
                _fail('READ_CORE_INVALID', 'Container file changed during open', stage='input')
            if meta.st_size > SECTION_LIMITS['container']:
                _fail('READ_CORE_INVALID', 'Container exceeds 25 MiB limit', stage='input')
            data = stream.read(SECTION_LIMITS['container'] + 1)
    except KdnaError:
        raise
    except OSError as exc:
        _fail('READ_CORE_INVALID', f'Cannot read container file: {exc}', stage='input')
    if len(data) > SECTION_LIMITS['container']:
        _fail('READ_CORE_INVALID', 'Container exceeds 25 MiB limit', stage='input')
    return data


def _parse_zip_06(data):
    """Strictly parse ZIP entries under Container 0.6.0 + RFC-0024 security bounds."""
    length = len(data)
    if length < 22 or length > SECTION_LIMITS['container']:
        _fail('READ_CORE_INVALID', 'Container size out of bounds', stage='input')

    def u(at, width):
        if at < 0 or at + width > length:
            _fail('READ_CORE_INVALID', 'ZIP offset out of bounds', stage='input')
        return int.from_bytes(data[at:at + width], 'little')

    end = -1
    for i in range(length - 22, max(-1, length - 65558), -1):
        if u(i, 4) == 0x06054b50 and i + 22 + u(i + 20, 2) == length:
            end = i
            break
    if end < 0:
        _fail('READ_CORE_INVALID', 'Missing ZIP end-of-central-directory record', stage='input')
    if u(end + 4, 2) != 0 or u(end + 6, 2) != 0 or u(end + 8, 2) != u(end + 10, 2):
        _fail('READ_CORE_INVALID', 'Multi-disk ZIP archives are not supported', stage='input')

    count = u(end + 10, 2)
    central_size = u(end + 12, 4)
    central_start = u(end + 16, 4)
    if count == 0xffff or central_size == 0xffffffff or central_start == 0xffffffff:
        _fail('READ_CORE_INVALID', 'ZIP64 archives are not supported', stage='input')
    if not (0 < count <= SECTION_LIMITS['entries']) or central_start + central_size != end:
        _fail('READ_CORE_INVALID', 'Invalid ZIP central directory bounds', stage='input')

    entries = {}
    methods = {}
    ranges = []
    offset = central_start
    total = 0

    for i in range(count):
        if offset + 46 > end or u(offset, 4) != 0x02014b50:
            _fail('READ_CORE_INVALID', 'Invalid ZIP central directory header', stage='input')
        flags = u(offset + 8, 2)
        method = u(offset + 10, 2)
        crc = u(offset + 16, 4)
        compressed = u(offset + 20, 4)
        size = u(offset + 24, 4)
        name_len = u(offset + 28, 2)
        extra_len = u(offset + 30, 2)
        comment_len = u(offset + 32, 2)
        start_disk = u(offset + 34, 2)
        ext_attr = u(offset + 38, 4)
        mode = ext_attr >> 16
        local = u(offset + 42, 4)

        if offset + 46 + name_len + extra_len + comment_len > end or name_len == 0 or name_len > 4096:
            _fail('READ_CORE_INVALID', 'Truncated or oversized ZIP central directory entry', stage='input')
        name_bytes = data[offset + 46:offset + 46 + name_len]
        try:
            name = name_bytes.decode('utf-8')
        except UnicodeDecodeError:
            _fail('READ_CORE_INVALID', 'ZIP entry name is not valid UTF-8', stage='input')

        if not entry_name(name) or name in entries or (flags & ~0x800) != 0 or start_disk != 0:
            _fail('READ_CORE_INVALID', f'Invalid or duplicate ZIP entry: {name}', stage='input')
        if (mode & 0o170000) not in (0, 0o100000) or (ext_attr & 0x10) != 0:
            _fail('READ_CORE_INVALID', f'Non-regular ZIP entry refused: {name}', stage='input')
        if (
            name not in _RESERVED_MEMBERS
            and not _PACK_NAME_RE.match(name)
            and not name.startswith('attachments/')
        ):
            _fail('READ_CORE_INVALID', f'Unexpected ZIP member name: {name}', stage='input')
        if name.startswith('sections/') and method != 0:
            _fail('READ_CORE_INVALID', f'Section pack {name} must use STORED method=0', stage='input')

        entry_limit = PAYLOAD_ENVELOPE_MAX_BYTES if name == 'payload.kdnab' else SECTION_LIMITS['entry']
        total += size
        if (
            size > entry_limit
            or compressed > entry_limit
            or (compressed == 0 and size != 0)
            or (compressed > 0 and size > compressed * SECTION_LIMITS['ratio'])
            or total > SECTION_LIMITS['total']
        ):
            _fail('READ_CORE_INVALID', f'ZIP member exceeds size or ratio limit: {name}', stage='input')

        if (
            local + 30 > central_start
            or u(local, 4) != 0x04034b50
            or u(local + 6, 2) != flags
            or u(local + 8, 2) != method
            or u(local + 14, 4) != crc
            or u(local + 18, 4) != compressed
            or u(local + 22, 4) != size
            or u(local + 26, 2) != name_len
        ):
            _fail('READ_CORE_INVALID', f'ZIP local header disagrees with central directory for {name}', stage='input')

        local_extra = u(local + 28, 2)
        start = local + 30 + name_len + local_extra
        if (
            start + compressed > central_start
            or data[local + 30:local + 30 + name_len] != name_bytes
            or any(local < b and start + compressed > a for a, b in ranges)
        ):
            _fail('READ_CORE_INVALID', f'Overlapping or out-of-bounds ZIP entry: {name}', stage='input')
        ranges.append((local, start + compressed))

        encoded = data[start:start + compressed]
        if method == 0:
            decoded = encoded
        elif method == 8:
            decoded = _inflate_raw_strict(encoded, size)
        else:
            _fail('READ_CORE_CAPABILITY_UNAVAILABLE', f'Unsupported ZIP compression method {method}', stage='input')

        if len(decoded) != size or zlib.crc32(decoded) != crc:
            _fail('READ_CORE_INVALID', f'ZIP entry size or CRC mismatch for {name}', stage='input')
        if i == 0 and (name != 'mimetype' or local != 0 or method != 0):
            _fail('READ_CORE_INVALID', 'First ZIP entry must be STORED mimetype at offset 0', stage='input')

        entries[name] = decoded
        methods[name] = method
        offset += 46 + name_len + extra_len + comment_len

    physical_end = 0
    for start, stop in sorted(ranges):
        if start != physical_end:
            _fail('READ_CORE_INVALID', 'ZIP entries are not contiguous', stage='input')
        physical_end = stop
    if physical_end != central_start or offset != end:
        _fail('READ_CORE_INVALID', 'ZIP directory layout mismatch', stage='input')
    if entries.get('mimetype') != b'application/vnd.kdna.asset' or 'kdna.json' not in entries:
        _fail('READ_CORE_INVALID', 'Missing required mimetype or kdna.json', stage='input')

    return entries, methods


def _check_loader_compatibility(manifest):
    compat = manifest.get('compatibility')
    if type(compat) is not dict:
        _fail('READ_CORE_INVALID', 'Missing manifest.compatibility', stage='metadata')
    min_ver = compat.get('min_loader_version')
    if type(min_ver) is not str:
        _fail('READ_CORE_INVALID', 'Missing compatibility.min_loader_version', stage='metadata')
    match = _STRICT_LOADER_VERSION_RE.match(min_ver)
    if not match:
        _fail('READ_CORE_INVALID', f'Invalid min_loader_version: {min_ver}', stage='metadata')
    required = tuple(int(part) for part in match.groups())
    if required > SUPPORTED_LOADER_VERSION:
        _fail(
            'LOADER_VERSION_UNSUPPORTED',
            f'Asset requires loader {min_ver}; current loader is {SUPPORTED_LOADER_VERSION_STR}',
            stage='metadata',
        )


def _decode_representation_metadata(stored):
    if type(stored) is not dict:
        _fail('READ_CORE_INVALID', 'Missing representation_metadata', stage='metadata')
    if stored.get('codec') != 'node-order-index/1':
        _fail('READ_CORE_INVALID', 'Unsupported representation_metadata codec', stage='metadata')
    node_order = stored.get('node_order')
    if (
        type(node_order) is not list
        or not node_order
        or any(not _is_nonempty_str(n) for n in node_order)
        or len(set(node_order)) != len(node_order)
    ):
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.node_order', stage='metadata')

    asset = stored.get('asset')
    if (
        type(asset) is not dict
        or not _is_nonempty_str(asset.get('asset_id'))
        or not _is_nonempty_str(asset.get('asset_version'))
        or not _is_nonempty_str(asset.get('judgment_version'))
    ):
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.asset', stage='metadata')

    catalog = stored.get('catalog')
    if type(catalog) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.catalog', stage='metadata')
    for row in catalog:
        if (
            type(row) is not dict
            or not _is_nonempty_str(row.get('judgment_id'))
            or not _is_nonempty_str(row.get('node_ref'))
            or ('focus' in row and type(row.get('focus')) is not str)
            or ('label' in row and type(row.get('label')) is not str)
        ):
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.catalog entry', stage='metadata')

    raw_refs = stored.get('references', [])
    if type(raw_refs) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.references', stage='metadata')

    raw_asset_index = stored.get('asset_index', [])
    if type(raw_asset_index) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.asset_index', stage='metadata')

    raw_closures = stored.get('mandatory_closures', [])
    if type(raw_closures) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.mandatory_closures', stage='metadata')

    raw_asset_closure = stored.get('asset_closure', [])
    if type(raw_asset_closure) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.asset_closure', stage='metadata')

    raw_rels = stored.get('relationships', [])
    if type(raw_rels) is not list or any(type(r) is not dict for r in raw_rels):
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.relationships', stage='metadata')

    raw_unresolved = stored.get('unresolved_external', [])
    if type(raw_unresolved) is not list:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.unresolved_external', stage='metadata')
    for entry in raw_unresolved:
        if (
            type(entry) is not dict
            or type(entry.get('source')) is not dict
            or not _is_nonempty_str(entry['source'].get('kind'))
            or not _is_nonempty_str(entry['source'].get('id'))
            or type(entry.get('target')) is not dict
            or not _is_nonempty_str(entry['target'].get('kind'))
            or not _is_nonempty_str(entry['target'].get('id'))
            or ('asset' in entry['target'] and entry['target']['asset'] is not None and type(entry['target']['asset']) is not dict)
            or type(entry.get('mandatory')) is not bool
        ):
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.unresolved_external entry', stage='metadata')
    for rel in raw_rels:
        if not _is_nonempty_str(rel.get('id')):
            _fail('READ_CORE_INVALID', 'Invalid relationship id', stage='metadata')
        if 'participants' in rel:
            ps = rel['participants']
            if type(ps) is not list or any(type(p) is not dict for p in ps):
                _fail('READ_CORE_INVALID', 'Invalid relationship participants', stage='metadata')
            for p in ps:
                if not _is_nonempty_str(p.get('judgment_ref')):
                    _fail('READ_CORE_INVALID', 'Invalid relationship participant judgment_ref', stage='metadata')

    if 'tuple' in stored and stored['tuple'] is not None and type(stored['tuple']) is not dict:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.tuple', stage='metadata')
    if 'ir_digest_claim' in stored and stored['ir_digest_claim'] is not None and type(stored['ir_digest_claim']) is not str:
        _fail('READ_CORE_INVALID', 'Invalid representation_metadata.ir_digest_claim', stage='metadata')
    if 'runtime_entry_names' in stored:
        ren = stored['runtime_entry_names']
        if type(ren) is not list or any(not _is_nonempty_str(x) for x in ren):
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.runtime_entry_names', stage='metadata')

    def node_at(idx):
        i = _as_int(idx)
        if i is None or i < 0 or i >= len(node_order):
            _fail('READ_CORE_INVALID', 'representation_metadata node index out of range', stage='metadata')
        return node_order[i]

    decoded_refs = []
    for row in raw_refs:
        if type(row) is not dict:
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.references row', stage='metadata')
        decoded_refs.append({
            **{k: v for k, v in row.items() if k not in ('source_node_index', 'target_node_index')},
            'source_node': node_at(row.get('source_node_index')),
            'target_node': node_at(row.get('target_node_index')),
        })

    decoded_asset_index = []
    for row in raw_asset_index:
        if type(row) is not dict:
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.asset_index row', stage='metadata')
        decoded_asset_index.append({
            **{k: v for k, v in row.items() if k != 'node_index'},
            'node_ref': node_at(row.get('node_index')),
        })

    decoded_closures = []
    for row in raw_closures:
        if type(row) is not dict:
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.mandatory_closures row', stage='metadata')
        sel = row.get('selection')
        if (
            type(sel) is not dict
            or not _is_nonempty_str(sel.get('judgment_id'))
            or not _is_nonempty_str(sel.get('asset_id'))
            or not _is_nonempty_str(sel.get('asset_version'))
        ):
            _fail('READ_CORE_INVALID', 'Invalid mandatory_closures.selection', stage='metadata')
        node_indices = row.get('node_indices')
        if type(node_indices) is not list:
            _fail('READ_CORE_INVALID', 'Invalid mandatory_closures.node_indices', stage='metadata')
        decoded_closures.append({
            **{k: v for k, v in row.items() if k != 'node_indices'},
            'node_ids': [node_at(i) for i in node_indices],
        })

    out = dict(stored)
    out['references'] = decoded_refs
    out['asset_index'] = decoded_asset_index
    out['mandatory_closures'] = decoded_closures
    out['asset_closure'] = [node_at(i) for i in raw_asset_closure]
    out.pop('codec', None)
    return out


def _assert_row_encoding(row, compressed):
    if type(row) is not dict:
        _fail('READ_CORE_INVALID', 'Section row must be an object', stage='metadata')
    if compressed:
        if (
            'length_bytes' in row
            or 'compression' not in row
            or 'stored_length_bytes' not in row
            or 'decoded_length_bytes' not in row
        ):
            _fail('READ_CORE_INVALID', 'Compressed section row missing RFC-0024 fields', stage='metadata')
        comp = row['compression']
        if comp not in ('none', 'deflate-raw'):
            _fail('READ_CORE_INVALID', f'Unsupported frame compression codec: {comp}', stage='metadata')
        stored_len = _as_int(row['stored_length_bytes'])
        decoded_len = _as_int(row['decoded_length_bytes'])
        if stored_len is None or not (1 <= stored_len <= SECTION_LIMITS['entry']):
            _fail('READ_CORE_INVALID', 'Invalid stored_length_bytes', stage='metadata')
        if decoded_len is None or not (1 <= decoded_len <= SECTION_LIMITS['entry']):
            _fail('READ_CORE_INVALID', 'Invalid decoded_length_bytes', stage='metadata')
        if comp == 'none' and stored_len != decoded_len:
            _fail('READ_CORE_INVALID', 'Uncompressed frame stored/decoded length mismatch', stage='metadata')
        if comp == 'deflate-raw' and decoded_len > stored_len * SECTION_LIMITS['ratio']:
            _fail('READ_CORE_INVALID', 'Frame compression ratio exceeds limit', stage='metadata')
    else:
        if (
            'length_bytes' not in row
            or 'compression' in row
            or 'stored_length_bytes' in row
            or 'decoded_length_bytes' in row
        ):
            _fail('READ_CORE_INVALID', 'Uncompressed section row has invalid compression fields', stage='metadata')
        length_bytes = _as_int(row['length_bytes'])
        if length_bytes is None or not (1 <= length_bytes <= SECTION_LIMITS['entry']):
            _fail('READ_CORE_INVALID', 'Invalid length_bytes', stage='metadata')


def _extract_reading_sections(extensions):
    if type(extensions) is not list:
        return []
    ext = next(
        (
            item
            for item in extensions
            if type(item) is dict
            and (
                item.get('definition') == 'kdna.reading-sections/1'
                or item.get('id') in ('extension:reading-sections', 'kdna.reading-sections/1')
            )
        ),
        None,
    )
    if ext is None:
        return []

    def decode_sem(node, depth=0):
        if depth > 32 or node is None:
            return None
        if type(node) is list:
            return [decode_sem(item, depth + 1) for item in node]
        if type(node) is not dict:
            return node
        kind = node.get('kind')
        if kind in ('text', 'number', 'boolean'):
            return node.get('value')
        if kind == 'null':
            return None
        if kind == 'list' and type(node.get('items')) is list:
            return [decode_sem(item, depth + 1) for item in node['items']]
        if kind == 'record' and type(node.get('fields')) is list:
            return {
                f['name']: decode_sem(f.get('value'), depth + 1)
                for f in node['fields']
                if type(f) is dict and type(f.get('name')) is str
            }
        return node

    decoded = decode_sem(ext.get('value'))
    raw = decoded.get('sections') if type(decoded) is dict and type(decoded.get('sections')) is list else decoded
    if type(raw) is not list:
        return []
    sections = []
    for idx, item in enumerate(raw):
        if type(item) is not dict or not _is_nonempty_str(item.get('title')):
            continue
        raw_ids = item.get('judgment_ids') if type(item.get('judgment_ids')) is list else item.get('judgments')
        if type(raw_ids) is not list:
            continue
        jids = [jid for jid in raw_ids if _is_nonempty_str(jid)]
        sec = {
            'id': item['id'] if _is_nonempty_str(item.get('id')) else f'section:{idx + 1}',
            'number': item['number'] if _is_nonempty_str(item.get('number')) else str(idx + 1),
            'title': item['title'],
            'range': item['range'] if _is_nonempty_str(item.get('range')) else None,
            'judgment_ids': jids,
        }
        sections.append(sec)
    return sections


def _relationship_kind_term(rel):
    kind = rel.get('kind')
    return kind.get('term') if type(kind) is dict else kind


def _relationship_summary(relationships):
    by_kind = {}
    conflicts = []
    qualifies = []
    supports = []
    if type(relationships) is not list:
        relationships = []
    for rel in relationships:
        if type(rel) is not dict:
            continue
        term = _relationship_kind_term(rel)
        if type(term) is str:
            by_kind[term] = by_kind.get(term, 0) + 1
        raw_participants = rel.get('participants', [])
        if type(raw_participants) is not list:
            raw_participants = []
        entry = {
            'id': rel.get('id'),
            'kind': term,
            'participants': [
                {
                    'judgment_ref': p.get('judgment_ref'),
                    'role': p['role'].get('term') if type(p.get('role')) is dict else p.get('role'),
                }
                for p in raw_participants
                if type(p) is dict
            ],
            'statement': rel.get('statement'),
        }
        eff = rel.get('effect')
        entry['effect'] = eff.get('term') if type(eff) is dict else eff
        if term == 'conflict':
            conflicts.append(entry)
        elif term == 'qualify':
            qualifies.append(entry)
        elif term == 'support':
            supports.append(entry)
    return {
        'total': len(relationships),
        'by_kind': by_kind,
        'conflicts': conflicts,
        'qualifies': qualifies,
        'supports': supports,
    }


def _build_relation_edges(relationships):
    edges = []
    if type(relationships) is not list:
        return edges
    for rel in relationships:
        if type(rel) is not dict:
            continue
        term = _relationship_kind_term(rel)
        participants = rel.get('participants', [])
        if type(participants) is not list or len(participants) != 2:
            continue
        p0, p1 = participants[0], participants[1]
        if type(p0) is not dict or type(p1) is not dict:
            continue
        r0 = p0['role'].get('term') if type(p0.get('role')) is dict else p0.get('role')
        r1 = p1['role'].get('term') if type(p1.get('role')) is dict else p1.get('role')
        j0, j1 = p0.get('judgment_ref'), p1.get('judgment_ref')
        eff = rel.get('effect')
        op = rel.get('operator')
        common = {
            'id': rel.get('id'),
            'kind': term,
            'direction': rel.get('direction'),
            'operator': op.get('term') if type(op) is dict else op,
            'effect': eff.get('term') if type(eff) is dict else eff,
            'statement': rel.get('statement'),
        }
        if term == 'conflict':
            edges.append({**common, 'from_judgment_id': j0, 'to_judgment_id': j1, 'role_from': r0, 'role_to': r1, 'mandatory': True})
            edges.append({**common, 'from_judgment_id': j1, 'to_judgment_id': j0, 'role_from': r1, 'role_to': r0, 'mandatory': True})
        elif term == 'qualify':
            if r0 == 'qualified' and r1 == 'qualifier':
                frm, to, rf, rt = j0, j1, r0, r1
            else:
                frm, to, rf, rt = j1, j0, r1, r0
            edges.append({**common, 'from_judgment_id': frm, 'to_judgment_id': to, 'role_from': rf, 'role_to': rt, 'mandatory': True})
        elif term == 'support':
            if r0 == 'claim' and r1 == 'supporter':
                frm, to, rf, rt = j0, j1, r0, r1
            else:
                frm, to, rf, rt = j1, j0, r1, r0
            edges.append({**common, 'from_judgment_id': frm, 'to_judgment_id': to, 'role_from': rf, 'role_to': rt, 'mandatory': True})
        else:
            edges.append({**common, 'from_judgment_id': j0, 'to_judgment_id': j1, 'role_from': r0, 'role_to': r1, 'mandatory': False})
    return edges


def _validate_signature_policy(require_signature, expected_public_key):
    if type(require_signature) is not bool:
        _fail('READ_INPUT_INVALID', 'require_signature must be a boolean', stage='input')
    if expected_public_key is not None:
        if type(expected_public_key) is not str or not _HEX64_RE.match(expected_public_key):
            _fail('READ_INPUT_INVALID', 'expected_public_key must be 64 lowercase hex characters or None', stage='input')


def _is_signature_excluded(name):
    return name in _KDSIG_EXCLUDED_EXACT or name.startswith('reports/')


def _signature_content_digest(entries):
    """Compute the exact RFC-0021 / section-signatures.js kdsig 0.1.0 content digest."""
    rows = []
    excluded = []
    for name in sorted(entries.keys(), key=lambda s: s.encode('utf-8')):
        if _is_signature_excluded(name):
            excluded.append(name)
            continue
        member = entries[name]
        if name.lower().endswith('.json'):
            if member.startswith(b'\xef\xbb\xbf'):
                _fail('SECTION_SIGNATURE_INVALID', f'Invalid UTF-8 BOM in signed JSON member {name}', stage='integrity')
            try:
                value = parse_json(member)
            except Rejection:
                _fail('SECTION_SIGNATURE_INVALID', f'Malformed JSON in signed member {name}', stage='integrity')
            if name == 'kdna.json' and type(value) is dict:
                for key in ('asset_digest', 'container_sha256', 'content_digest', '_source'):
                    value.pop(key, None)
                authoring = value.get('authoring')
                if type(authoring) is dict:
                    authoring.pop('content_digest', None)
            try:
                member = jcs(value).encode('utf-8')
            except Rejection:
                _fail('SECTION_SIGNATURE_INVALID', f'Cannot canonicalize signed JSON member {name}', stage='integrity')
        rows.append(f'{name}:{hashlib.sha256(member).hexdigest()}')
    observed = _sha256_digest('\n'.join(rows).encode('utf-8'))
    return observed, excluded


def _absent_signature_verification():
    return {
        'status': 'absent',
        'cryptographically_valid': None,
        'key_pinned': False,
        'profile': None,
        'profile_version': None,
        'algorithm': None,
        'signature_document_digest': None,
        'expected_signature_content_digest': None,
        'observed_signature_content_digest': None,
        'public_key': None,
        'key_fingerprint': None,
        'excluded_members': [],
    }


def _verify_signature_entry(entries, *, require_signature=False, expected_public_key=None):
    """Verify optional/required signature.kdsig offline and fail closed on any defect."""
    _validate_signature_policy(require_signature, expected_public_key)
    if 'signature.kdsig' not in entries:
        if require_signature or expected_public_key is not None:
            _fail('SECTION_SIGNATURE_REQUIRED', 'Container is missing required signature.kdsig', stage='integrity')
        return _absent_signature_verification()

    raw = entries['signature.kdsig']
    if len(raw) > 1048576 or raw.startswith(b'\xef\xbb\xbf'):
        _fail('SECTION_SIGNATURE_INVALID', 'signature.kdsig exceeds size limit or carries UTF-8 BOM', stage='integrity')
    try:
        bundle = parse_json(raw)
    except Rejection:
        _fail('SECTION_SIGNATURE_INVALID', 'Malformed JSON in signature.kdsig', stage='integrity')
    if (
        type(bundle) is not dict
        or set(bundle.keys()) != _KDSIG_BUNDLE_FIELDS
        or any(type(bundle[k]) is not str for k in _KDSIG_BUNDLE_FIELDS)
    ):
        _fail('SECTION_SIGNATURE_INVALID', 'Invalid signature.kdsig bundle shape', stage='integrity')
    if (
        not _DIGEST_RE.match(bundle['content_digest'])
        or not _HEX64_RE.match(bundle['public_key'])
        or not _HEX128_RE.match(bundle['signature'])
    ):
        _fail('SECTION_SIGNATURE_INVALID', 'Malformed digest, public_key, or signature encoding in signature.kdsig', stage='integrity')
    if (
        bundle['profile'] != KDSIG_PROFILE
        or bundle['profile_version'] != KDSIG_PROFILE_VERSION
        or bundle['algorithm'] != KDSIG_ALGORITHM
    ):
        _fail(
            'SIGNATURE_PROFILE_UNSUPPORTED',
            f"Unsupported signature profile {bundle['profile']}/{bundle['profile_version']} ({bundle['algorithm']})",
            stage='integrity',
        )
    if expected_public_key is not None and bundle['public_key'] != expected_public_key:
        _fail('SECTION_SIGNATURE_PIN_MISMATCH', 'signature.kdsig public_key does not match expected_public_key', stage='integrity')

    observed_digest, excluded_members = _signature_content_digest(entries)
    if bundle['content_digest'] != observed_digest:
        _fail('SECTION_SIGNATURE_INVALID', 'signature.kdsig content_digest does not match container contents', stage='integrity')

    signing_payload = f'{KDSIG_PROFILE}:{KDSIG_PROFILE_VERSION}:{observed_digest}'.encode('utf-8')
    pub_bytes = bytes.fromhex(bundle['public_key'])
    sig_bytes = bytes.fromhex(bundle['signature'])
    if not _ed25519_verify(pub_bytes, signing_payload, sig_bytes):
        _fail('SECTION_SIGNATURE_INVALID', 'Ed25519 signature verification failed for signature.kdsig', stage='integrity')

    return {
        'status': 'verified_pinned_key' if expected_public_key is not None else 'verified_self_key',
        'cryptographically_valid': True,
        'key_pinned': expected_public_key is not None,
        'profile': KDSIG_PROFILE,
        'profile_version': KDSIG_PROFILE_VERSION,
        'algorithm': KDSIG_ALGORITHM,
        'signature_document_digest': _sha256_digest(raw),
        'expected_signature_content_digest': bundle['content_digest'],
        'observed_signature_content_digest': observed_digest,
        'public_key': bundle['public_key'],
        'key_fingerprint': _sha256_digest(pub_bytes),
        'excluded_members': excluded_members,
    }


def _check_extension_object(ext, allowed_critical_ids, location):
    if type(ext) is not dict:
        _fail('READ_CORE_INVALID', f'Extension must be an object at {location}', stage='semantic')
    ext_id = ext.get('id')
    critical = ext.get('critical')
    if not _is_nonempty_str(ext_id) or type(critical) is not bool:
        _fail('READ_CORE_INVALID', f'Extension missing valid id or boolean critical flag at {location}', stage='semantic')
    if critical is True and ext_id not in allowed_critical_ids:
        _fail('READ_UNSUPPORTED_CRITICAL', f'Unsupported critical extension {ext_id!r} at {location}', stage='semantic')


def _check_extensions_list(extensions, allowed_critical_ids, location):
    if extensions is None:
        return
    if type(extensions) is not list:
        _fail('READ_CORE_INVALID', f'extensions must be a list at {location}', stage='semantic')
    for idx, ext in enumerate(extensions):
        _check_extension_object(ext, allowed_critical_ids, f'{location}[{idx}]')


def _check_term_ref_extension(term_ref, location):
    if type(term_ref) is dict and 'extension' in term_ref and term_ref['extension'] is not None:
        _check_extension_object(term_ref['extension'], frozenset(), f'{location}.extension')


def _check_relationship_term_extensions(rel, location):
    if type(rel) is not dict:
        return
    for field in ('kind', 'operator', 'effect'):
        _check_term_ref_extension(rel.get(field), f'{location}.{field}')
    participants = rel.get('participants')
    if type(participants) is list:
        for idx, participant in enumerate(participants):
            if type(participant) is dict:
                _check_term_ref_extension(participant.get('role'), f'{location}.participants[{idx}].role')


def _check_manifest_extensions(manifest, meta):
    if 'extensions' in manifest:
        _check_extensions_list(manifest.get('extensions'), frozenset(), 'manifest.extensions')
    if type(meta) is dict and type(meta.get('relationships')) is list:
        for idx, rel in enumerate(meta['relationships']):
            _check_relationship_term_extensions(rel, f'manifest.representation_metadata.relationships[{idx}]')


def _check_node_extensions(node, location):
    if type(node) is not dict:
        return
    val = node.get('value')
    if type(val) is not dict:
        return
    role = node.get('role')
    target_kind = node.get('target', {}).get('kind') if type(node.get('target')) is dict else None
    if role == 'asset_declaration' or target_kind == 'asset':
        if 'extensions' in val:
            _check_extensions_list(val.get('extensions'), _SUPPORTED_ASSET_CRITICAL_EXTENSIONS, f'{location}.extensions')
    elif role == 'judgment' or target_kind == 'judgment':
        if 'extensions' in val:
            _check_extensions_list(val.get('extensions'), _SUPPORTED_JUDGMENT_CRITICAL_EXTENSIONS, f'{location}.extensions')
        method = val.get('method')
        if type(method) is dict:
            _check_term_ref_extension(method.get('method'), f'{location}.method.method')
            comps = method.get('components')
            if type(comps) is list:
                for idx, comp in enumerate(comps):
                    if type(comp) is dict:
                        _check_term_ref_extension(comp.get('method'), f'{location}.method.components[{idx}].method')
                        if 'extensions' in comp:
                            _check_extensions_list(comp.get('extensions'), frozenset(), f'{location}.method.components[{idx}].extensions')
    else:
        if 'extensions' in val:
            _check_extensions_list(val.get('extensions'), frozenset(), f'{location}.extensions')
        if role == 'relationship' or target_kind == 'relationship':
            _check_relationship_term_extensions(val, location)
        else:
            for field in ('kind', 'operator', 'effect', 'role', 'method'):
                _check_term_ref_extension(val.get(field), f'{location}.{field}')


def _stream_jcs_sha256(value):
    """Stream RFC 8785 canonical JSON directly into SHA-256 without copying or 10k list caps."""
    hasher = hashlib.sha256()
    buf = []
    buf_len = 0
    seen = set()

    def push(chunk):
        nonlocal buf_len
        buf.append(chunk)
        buf_len += len(chunk)
        if buf_len >= 65536:
            hasher.update(''.join(buf).encode('utf-8'))
            buf.clear()
            buf_len = 0

    def walk(x, depth):
        if depth > 64:
            _fail('READ_CORE_INVALID', 'Canonical IR exceeds maximum nesting depth', stage='integrity')
        if x is None:
            push('null')
            return
        tx = type(x)
        if tx is bool:
            push('true' if x else 'false')
            return
        if tx is int or tx is float:
            try:
                push(number_text(x))
            except Rejection:
                _fail('READ_CORE_INVALID', 'Non-finite number in Canonical IR', stage='integrity')
            return
        if tx is str:
            if not scalar(x):
                _fail('READ_CORE_INVALID', 'Invalid string scalar in Canonical IR', stage='integrity')
            push(json.dumps(x, ensure_ascii=False, separators=(',', ':')))
            return
        if tx is list:
            oid = id(x)
            if oid in seen:
                _fail('READ_CORE_INVALID', 'Cyclic structure in Canonical IR', stage='integrity')
            seen.add(oid)
            push('[')
            for idx, item in enumerate(x):
                if idx:
                    push(',')
                walk(item, depth + 1)
            push(']')
            seen.remove(oid)
            return
        if tx is dict:
            oid = id(x)
            if oid in seen:
                _fail('READ_CORE_INVALID', 'Cyclic structure in Canonical IR', stage='integrity')
            seen.add(oid)
            keys = sorted(x.keys(), key=lambda s: s.encode('utf-16-be'))
            push('{')
            for idx, k in enumerate(keys):
                if type(k) is not str or not scalar(k):
                    _fail('READ_CORE_INVALID', 'Invalid object key in Canonical IR', stage='integrity')
                if idx:
                    push(',')
                push(json.dumps(k, ensure_ascii=False, separators=(',', ':')))
                push(':')
                walk(x[k], depth + 1)
            push('}')
            seen.remove(oid)
            return
        _fail('READ_CORE_INVALID', 'Unsupported value type in Canonical IR', stage='integrity')

    walk(value, 0)
    if buf:
        hasher.update(''.join(buf).encode('utf-8'))
    return 'sha256:' + hasher.hexdigest()


class _SectionContainer06:
    """Opened, security-validated Container 0.6.0 session (Tier-0 & Tier-1)."""

    def __init__(self, data, entries, methods, manifest, *, require_signature=False, expected_public_key=None):
        self.data = data
        self.entries = entries
        self.methods = methods
        self.manifest = manifest
        self.digest_A = _sha256_digest(data)
        self.digest_C = None
        self.digest_E = None

        payload_desc = manifest.get('payload')
        if type(payload_desc) is not dict:
            _fail('READ_CORE_INVALID', 'Missing manifest.payload', stage='metadata')
        self.payload_desc = payload_desc
        self.protected = bool(
            payload_desc.get('encrypted') is True
            or 'encryption' in manifest
            or 'entitlement' in manifest
        )
        self.encoding = payload_desc.get('encoding')
        self.layout = payload_desc.get('layout')
        self.compressed = self.encoding == 'strict-cbor-frames-compressed/1'
        if self.compressed and len(data) > SECTION_LIMITS['compressed_container']:
            _fail('READ_CORE_INVALID', 'Compressed container exceeds 16 MiB limit', stage='input')
        self.meta = None
        self.tables_validated = False
        self.table_rows = {}
        self.section_map = {}
        self.node_map = {}
        self.topic_map = {}
        self.ordered_sections = []
        self.table_frames = []
        self._charged_sections = set()
        self._frame_cache = {}
        self._all_topics_checked = False
        self._verified_ir_digest = None
        self._non_section_decoded = sum(
            len(buf) for name, buf in entries.items() if not name.startswith('sections/')
        )
        self._remaining_total_budget = SECTION_LIMITS['total'] - self._non_section_decoded
        if self._remaining_total_budget < 0:
            _fail('READ_CORE_INVALID', 'Non-section members exceed 64 MiB total limit', stage='metadata')

        if not self.protected:
            if 'payload.kdnab' in entries:
                _fail('READ_CORE_INVALID', 'Unencrypted 0.6.0 sections container cannot contain payload.kdnab', stage='metadata')
            if self.layout != 'sections' or self.encoding not in ('strict-cbor-frames', 'strict-cbor-frames-compressed/1'):
                _fail('READ_CORE_INVALID', f'Unsupported 0.6.0 payload layout/encoding: {self.layout}/{self.encoding}', stage='metadata')
            if payload_desc.get('xref_codec') != 'frame-local-ordered-scope-dictionary/1':
                _fail('READ_CORE_INVALID', 'Unsupported xref_codec', stage='metadata')
            if (
                not _is_nonempty_str(manifest.get('asset_id'))
                or not _is_nonempty_str(manifest.get('version'))
                or not _is_nonempty_str(manifest.get('judgment_version'))
            ):
                _fail('READ_CORE_INVALID', 'Manifest missing identity coordinates', stage='metadata')
            self.meta = _decode_representation_metadata(manifest.get('representation_metadata'))
            asset = self.meta.get('asset')
            if (
                type(asset) is not dict
                or asset.get('asset_id') != manifest.get('asset_id')
                or asset.get('asset_version') != manifest.get('version')
                or asset.get('judgment_version') != manifest.get('judgment_version')
            ):
                _fail('READ_CORE_INVALID', 'Manifest/representation_metadata identity mismatch', stage='metadata')
        else:
            if 'payload.kdnab' in entries and methods.get('payload.kdnab') != 0:
                _fail('READ_CORE_INVALID', 'Encrypted payload.kdnab must use STORED method=0', stage='metadata')

        _check_manifest_extensions(self.manifest, self.meta)
        self._verify_checksums()
        self._compute_and_verify_digests()
        self.signature_verification = _verify_signature_entry(
            self.entries,
            require_signature=require_signature,
            expected_public_key=expected_public_key,
        )

    def _runtime_mandatory_entries(self):
        runtime = self.manifest.get('runtime')
        if type(runtime) is not dict:
            _fail('READ_CORE_INVALID', 'Missing manifest.runtime', stage='metadata')
        declared = runtime.get('mandatory_entries')
        if type(declared) is not list:
            _fail('READ_CORE_INVALID', 'Invalid manifest.runtime.mandatory_entries', stage='metadata')
        seen = set()
        for name in declared:
            if (
                type(name) is not str
                or not entry_name(name)
                or name in seen
                or name not in self.entries
                or name in ('checksums.json', 'signature.kdsig', 'mimetype', 'build-receipt.json')
                or name.startswith('reports/')
                or name.startswith('authoring/')
            ):
                _fail('READ_CORE_INVALID', f'Invalid runtime mandatory entry: {name!r}', stage='metadata')
            seen.add(name)
        return declared

    def _verify_checksums(self):
        if 'checksums.json' not in self.entries:
            return
        raw = self.entries['checksums.json']
        if len(raw) > 1048576:
            _fail('SECTION_CHECKSUMS_INVALID', 'checksums.json exceeds 1 MiB limit', stage='integrity')
        try:
            doc = parse_json(raw)
        except Rejection:
            _fail('SECTION_CHECKSUMS_INVALID', 'Malformed JSON in checksums.json', stage='integrity')
        expected_keys = {
            'profile',
            'profile_version',
            'algorithm',
            'digest_profile',
            'digest_profile_version',
            'covered_entries',
            'entries',
            'entry_set_digest',
        }
        if type(doc) is not dict or set(doc.keys()) != expected_keys:
            _fail('SECTION_CHECKSUMS_INVALID', 'Invalid checksums.json structure', stage='integrity')

        try:
            declared = self._runtime_mandatory_entries()
        except KdnaError:
            _fail('SECTION_CHECKSUMS_INVALID', 'Invalid runtime.mandatory_entries for checksums verification', stage='integrity')

        if self.protected:
            if 'payload.kdnab' not in self.entries:
                _fail('SECTION_CHECKSUMS_INVALID', 'Protected container missing payload.kdnab for checksums', stage='integrity')
            expected_profile = 'kdna.checksums.document/1'
            expected_profile_version = '1.0.0'
            expected_digest_profile_version = '0.2.0'
            expected_names = sorted(
                set(['kdna.json', 'payload.kdnab', *declared]),
                key=lambda s: s.encode('utf-8'),
            )
            preimage_prefix = b'KDNA-RUNTIME-ENTRY-SET\x000.2.0\x00'
        else:
            expected_profile = 'kdna.checksums.document/2'
            expected_profile_version = '2.0.0-candidate'
            expected_digest_profile_version = '0.3.0-candidate'
            actual_packs = [n for n in self.entries if n.startswith('sections/')]
            expected_names = sorted(
                set(['kdna.json', *actual_packs, *declared]),
                key=lambda s: s.encode('utf-8'),
            )
            preimage_prefix = b'KDNA-RUNTIME-ENTRY-SET\x000.3.0-candidate\x00'

        if (
            doc.get('profile') != expected_profile
            or doc.get('profile_version') != expected_profile_version
            or doc.get('algorithm') != 'sha256'
            or doc.get('digest_profile') != 'kdna.digest-basis.runtime-entry-set'
            or doc.get('digest_profile_version') != expected_digest_profile_version
        ):
            _fail('SECTION_CHECKSUMS_INVALID', 'Unsupported or mismatched checksums.json profile', stage='integrity')

        covered = doc.get('covered_entries')
        if type(covered) is not list or covered != expected_names:
            _fail('SECTION_CHECKSUMS_INVALID', 'checksums.json covered_entries mismatch', stage='integrity')

        doc_entries = doc.get('entries')
        if type(doc_entries) is not list or len(doc_entries) != len(expected_names):
            _fail('SECTION_CHECKSUMS_INVALID', 'checksums.json entries length mismatch', stage='integrity')

        hasher = hashlib.sha256()
        hasher.update(preimage_prefix)
        hasher.update(_word(len(expected_names), 4))
        for idx, name in enumerate(expected_names):
            row = doc_entries[idx]
            if type(row) is not dict or set(row.keys()) != {'name', 'bytes', 'digest'}:
                _fail('SECTION_CHECKSUMS_INVALID', f'Invalid checksums.json entry row at {idx}', stage='integrity')
            if row.get('name') != name:
                _fail('SECTION_CHECKSUMS_INVALID', f'checksums.json entry name mismatch at {idx}', stage='integrity')
            member_bytes = self.entries[name]
            if _as_int(row.get('bytes')) != len(member_bytes):
                _fail('SECTION_CHECKSUMS_INVALID', f'checksums.json byte length mismatch for {name}', stage='integrity')
            observed_digest = _sha256_digest(member_bytes)
            if row.get('digest') != observed_digest:
                _fail('SECTION_CHECKSUMS_INVALID', f'checksums.json SHA-256 digest mismatch for {name}', stage='integrity')
            name_bytes = name.encode('utf-8')
            hasher.update(_word(len(name_bytes), 4))
            hasher.update(name_bytes)
            hasher.update(_word(len(member_bytes), 8))
            hasher.update(member_bytes)

        observed_entry_set_digest = 'sha256:' + hasher.hexdigest()
        if doc.get('entry_set_digest') != observed_entry_set_digest:
            _fail('SECTION_CHECKSUMS_INVALID', 'checksums.json entry_set_digest mismatch', stage='integrity')
        self.digest_E = observed_entry_set_digest

    def _compute_runtime_entry_set_digest(self):
        declared = self._runtime_mandatory_entries()
        if self.protected:
            if 'payload.kdnab' not in self.entries:
                return None
            expected_names = sorted(
                set(['kdna.json', 'payload.kdnab', *declared]),
                key=lambda s: s.encode('utf-8'),
            )
            preimage_prefix = b'KDNA-RUNTIME-ENTRY-SET\x000.2.0\x00'
        else:
            actual_packs = [n for n in self.entries if n.startswith('sections/')]
            expected_names = sorted(
                set(['kdna.json', *actual_packs, *declared]),
                key=lambda s: s.encode('utf-8'),
            )
            preimage_prefix = b'KDNA-RUNTIME-ENTRY-SET\x000.3.0-candidate\x00'
        hasher = hashlib.sha256()
        hasher.update(preimage_prefix)
        hasher.update(_word(len(expected_names), 4))
        for name in expected_names:
            member_bytes = self.entries[name]
            name_bytes = name.encode('utf-8')
            hasher.update(_word(len(name_bytes), 4))
            hasher.update(name_bytes)
            hasher.update(_word(len(member_bytes), 8))
            hasher.update(member_bytes)
        return 'sha256:' + hasher.hexdigest()

    def _compute_and_verify_digests(self):
        has_root = 'content_digest' in self.manifest
        authoring = self.manifest.get('authoring')
        if 'authoring' in self.manifest and authoring is not None and type(authoring) is not dict:
            _fail('READ_CORE_INVALID', 'Invalid manifest.authoring', stage='metadata')
        has_author = type(authoring) is dict and 'content_digest' in authoring
        try:
            observed_c = _sha256_digest(_content_tree(self.entries))
        except Rejection:
            _fail('READ_CORE_INVALID', 'Failed to compute content tree digest', stage='integrity')
        self.digest_C = observed_c
        if self.digest_E is None:
            self.digest_E = self._compute_runtime_entry_set_digest()
        if has_root:
            declared_root = self.manifest.get('content_digest')
            if type(declared_root) is not str or not _DIGEST_RE.match(declared_root) or declared_root != observed_c:
                _fail('READ_CORE_INVALID', 'manifest.content_digest mismatch', stage='integrity')
        if has_author:
            declared_author = authoring.get('content_digest')
            if type(declared_author) is not str or not _DIGEST_RE.match(declared_author) or declared_author != observed_c:
                _fail('READ_CORE_INVALID', 'manifest.authoring.content_digest mismatch', stage='integrity')

    def _decode_frame_bytes(self, row):
        _assert_row_encoding(row, self.compressed)
        sid = row.get('section_id')
        member = row.get('member')
        offset = _as_int(row.get('offset_bytes'))
        digest_claim = row.get('digest')
        if (
            not _is_nonempty_str(sid)
            or type(member) is not str
            or not _PACK_NAME_RE.match(member)
            or member not in self.entries
            or offset is None
            or offset < 0
            or type(digest_claim) is not str
            or not _DIGEST_RE.match(digest_claim)
        ):
            _fail('READ_CORE_INVALID', f'Invalid section directory row for {sid}', stage='content')

        stored_len = _as_int(row['stored_length_bytes'] if self.compressed else row['length_bytes'])
        decoded_len = _as_int(row['decoded_length_bytes'] if self.compressed else row['length_bytes'])
        pack_bytes = self.entries[member]
        if offset + stored_len > len(pack_bytes):
            _fail('READ_CORE_INVALID', f'Frame range out of bounds for {sid}', stage='content')

        raw = pack_bytes[offset:offset + stored_len]
        if len(raw) != stored_len:
            _fail('READ_CORE_INVALID', f'Short frame read for {sid}', stage='content')

        if self.compressed:
            budget = decoded_len if sid in self._charged_sections else self._remaining_total_budget
            if decoded_len > budget:
                _fail('READ_CORE_INVALID', f'Decoded frame exceeds 64 MiB total budget: {sid}', stage='content')
            if row['compression'] == 'deflate-raw':
                max_out = min(decoded_len, SECTION_LIMITS['entry'], budget)
                decoded = _inflate_raw_strict(raw, max_out)
                if len(decoded) != decoded_len:
                    _fail('READ_CORE_INVALID', f'Decoded frame length mismatch for {sid}', stage='content')
            else:
                decoded = raw
            if sid not in self._charged_sections:
                self._remaining_total_budget -= len(decoded)
                self._charged_sections.add(sid)
        else:
            decoded = raw

        observed_digest = 'sha256:' + hashlib.sha256(decoded).hexdigest()
        if observed_digest != digest_claim:
            _fail('SECTION_DIGEST', f'Frame SHA-256 mismatch for {sid}', stage='content')

        return decoded

    def _read_frame(self, row):
        if type(row) is not dict or not _is_nonempty_str(row.get('section_id')):
            _fail('READ_CORE_INVALID', 'Invalid section frame row', stage='content')
        sid = row['section_id']
        if sid in self._frame_cache:
            return self._frame_cache[sid]
        decoded = self._decode_frame_bytes(row)
        try:
            value = decode_cbor(decoded, max_bytes=SECTION_LIMITS['entry'])
        except Rejection as exc:
            _fail(exc.reason, f'Malformed CBOR in {sid}', stage='content')
        self._frame_cache[sid] = value
        return value

    def validate_tables(self):
        if self.tables_validated:
            return
        if self.protected:
            _fail('READ_CORE_CAPABILITY_UNAVAILABLE', 'Protected 0.6.0 asset cannot be decoded without credentials', stage='input')

        tables = self.payload_desc.get('tables')
        if type(tables) is not list or not tables or any(type(t) is not dict for t in tables):
            _fail('READ_CORE_INVALID', 'Missing or malformed payload.tables', stage='metadata')

        catalog = self.meta.get('catalog')
        if type(catalog) is not list:
            _fail('READ_CORE_INVALID', 'Invalid representation_metadata.catalog', stage='metadata')
        catalog_ids = []
        for cat_row in catalog:
            if (
                type(cat_row) is not dict
                or not _is_nonempty_str(cat_row.get('judgment_id'))
                or not _is_nonempty_str(cat_row.get('node_ref'))
            ):
                _fail('READ_CORE_INVALID', 'Invalid catalog row', stage='metadata')
            catalog_ids.append(cat_row['judgment_id'])
        if len(set(catalog_ids)) != len(catalog_ids):
            _fail('READ_CORE_INVALID', 'Duplicate judgment_id in catalog', stage='metadata')

        closures = self.meta.get('mandatory_closures')
        if type(closures) is not list or len(closures) != len(catalog_ids):
            _fail('READ_CORE_INVALID', 'mandatory_closures count differs from catalog', stage='metadata')
        meta_asset = self.meta['asset']
        for idx, cl in enumerate(closures):
            sel = cl.get('selection') if type(cl) is dict else None
            if (
                type(cl) is not dict
                or type(sel) is not dict
                or sel.get('judgment_id') != catalog_ids[idx]
                or sel.get('asset_id') != meta_asset['asset_id']
                or sel.get('asset_version') != meta_asset['asset_version']
                or type(cl.get('node_ids')) is not list
            ):
                _fail('READ_CORE_INVALID', 'CLOSURE_BINDING mismatch in mandatory_closures', stage='metadata')

        table_keys = {'sections': 'section_id', 'topics': 'judgment_id', 'node_sections': 'node_ref'}
        ti = 0
        table_rows = {}
        table_frames = []

        for table_name, sort_key in table_keys.items():
            rows = []
            part = 0
            while ti < len(tables) and tables[ti].get('table') == table_name:
                row = tables[ti]
                ti += 1
                if _as_int(row.get('part')) != part or row.get('section_id') != f'table:{table_name}:{part}':
                    _fail('READ_CORE_INVALID', f'Unexpected table part sequence for {table_name}', stage='content')
                if part != 0 and len(rows) != 4096 * part:
                    _fail('READ_CORE_INVALID', f'TABLE_UNIQUE_CUT violation in {table_name}', stage='content')
                row_count = _as_int(row.get('rows'))
                if row_count is None or row_count < 0 or (row_count == 0 and part != 0):
                    _fail('READ_CORE_INVALID', f'Invalid table row count in {row.get("section_id")}', stage='content')
                items = self._read_frame(row)
                if type(items) is not list or len(items) != row_count or any(type(it) is not dict for it in items):
                    _fail('READ_CORE_INVALID', f'Table frame row count or shape mismatch in {row["section_id"]}', stage='content')
                expected_first = items[0].get(sort_key) if items else None
                expected_last = items[-1].get(sort_key) if items else None
                if row.get('first_key') != expected_first or row.get('last_key') != expected_last:
                    _fail('READ_CORE_INVALID', f'Table first_key/last_key mismatch in {row["section_id"]}', stage='content')
                rows.extend(items)
                table_frames.append(row)
                part += 1
            if part == 0:
                _fail('READ_CORE_INVALID', f'Missing required table {table_name}', stage='content')
            keys = [r.get(sort_key) for r in rows]
            if any(not _is_nonempty_str(k) for k in keys):
                _fail('READ_CORE_INVALID', f'Invalid keys in table {table_name}', stage='content')
            for idx in range(1, len(keys)):
                if keys[idx - 1].encode('utf-8') >= keys[idx].encode('utf-8'):
                    _fail('READ_CORE_INVALID', f'Unsorted or duplicate key in table {table_name}', stage='content')
            table_rows[table_name] = rows

        if ti != len(tables):
            _fail('READ_CORE_INVALID', 'Unexpected extra entries in payload.tables', stage='content')

        sections = table_rows['sections']
        for s_row in sections:
            _assert_row_encoding(s_row, self.compressed)
            if (
                not _is_nonempty_str(s_row.get('section_id'))
                or _as_int(s_row.get('pack_ordinal')) is None
                or s_row.get('kind') not in ('topic', 'volume', 'xref')
            ):
                _fail('READ_CORE_INVALID', 'Invalid section row fields', stage='content')
        section_map = {s_row['section_id']: s_row for s_row in sections}

        node_map = {}
        for r in table_rows['node_sections']:
            nref = r.get('node_ref')
            nsid = r.get('section_id')
            if not _is_nonempty_str(nref) or not _is_nonempty_str(nsid):
                _fail('READ_CORE_INVALID', 'Invalid node_sections row', stage='content')
            node_map[nref] = nsid

        node_order = self.meta['node_order']
        if len(node_map) != len(node_order) or any(nid not in node_map for nid in node_order):
            _fail('READ_CORE_INVALID', 'node_sections does not cover node_order', stage='content')
        for sid in node_map.values():
            if sid not in section_map or section_map[sid].get('kind') == 'xref':
                _fail('READ_CORE_INVALID', f'Invalid node_sections target section: {sid}', stage='content')

        for cl in closures:
            if any(not _is_nonempty_str(nid) or nid not in node_map for nid in cl['node_ids']):
                _fail('READ_CORE_INVALID', 'CLOSURE_NODE_MISSING in mandatory_closures', stage='content')

        topic_map = {}
        for r in table_rows['topics']:
            tjid = r.get('judgment_id')
            tsid = r.get('section_id')
            if not _is_nonempty_str(tjid) or not _is_nonempty_str(tsid):
                _fail('READ_CORE_INVALID', 'Invalid topics row', stage='content')
            topic_map[tjid] = r
        if len(topic_map) != len(catalog_ids):
            _fail('READ_CORE_INVALID', 'topics table count mismatch with catalog', stage='content')
        for cat in catalog:
            jid = cat['judgment_id']
            t_row = topic_map.get(jid)
            expected_sid = f'topic:{jid}'
            if (
                t_row is None
                or t_row.get('section_id') != expected_sid
                or section_map.get(expected_sid, {}).get('kind') != 'topic'
                or node_map.get(cat['node_ref']) != expected_sid
            ):
                _fail('READ_CORE_INVALID', f'Invalid topic mapping for {jid}', stage='content')

        # Reconstruct mandated physical section ordering and verify pack coverage.
        ordered = []

        def add_xref_anchor(ordinal):
            prefix = f'xref:{ordinal}:'
            xs = sorted((s for s in sections if s['section_id'].startswith(prefix)), key=lambda r: _as_int(r['pack_ordinal']))
            for idx, r in enumerate(xs):
                if (
                    r.get('kind') != 'xref'
                    or r['section_id'] != f'{prefix}{idx}'
                    or (idx < len(xs) - 1 and _as_int(r.get('entry_count')) != 1024)
                ):
                    _fail('READ_CORE_INVALID', f'Invalid xref chunk {r.get("section_id")}', stage='content')
            ordered.extend(xs)

        add_xref_anchor(0)
        for idx, jid in enumerate(catalog_ids):
            ordered.append(section_map[f'topic:{jid}'])
            add_xref_anchor(idx + 1)
        volumes = sorted((s for s in sections if s.get('kind') == 'volume'), key=lambda r: _as_int(r['pack_ordinal']))
        for idx, v_row in enumerate(volumes):
            if v_row['section_id'] != f'volume:{idx}':
                _fail('READ_CORE_INVALID', f'Invalid volume sequence {v_row["section_id"]}', stage='content')
        ordered.extend(volumes)

        volume_ids = sorted(
            (r['node_ref'] for r in table_rows['node_sections'] if section_map.get(r['section_id'], {}).get('kind') == 'volume'),
            key=lambda s: s.encode('utf-8'),
        )
        expected_vol_chunks = (len(volume_ids) + 511) // 512
        if len(volumes) != expected_vol_chunks:
            _fail('READ_CORE_INVALID', 'VOLUME_FIXED_CHUNKS count mismatch', stage='content')
        for idx, vid in enumerate(volume_ids):
            if node_map.get(vid) != f'volume:{idx // 512}':
                _fail('READ_CORE_INVALID', f'VOLUME_FIXED_CHUNKS assignment mismatch for {vid}', stage='content')

        if len(ordered) != len(sections) or len({r['section_id'] for r in ordered}) != len(sections):
            _fail('READ_CORE_INVALID', 'Section coverage mismatch', stage='content')

        all_frames = [*ordered, *table_frames]
        pack_ends = {}
        total_decoded_frames = 0
        for idx, row in enumerate(all_frames):
            expected_member = f'sections/pack-{idx // 8}.kdnab'
            stored_len = _as_int(row['stored_length_bytes'] if self.compressed else row['length_bytes'])
            decoded_len = _as_int(row['decoded_length_bytes'] if self.compressed else row['length_bytes'])
            row_ordinal = _as_int(row.get('pack_ordinal'))
            row_offset = _as_int(row.get('offset_bytes'))
            total_decoded_frames += decoded_len
            if (
                row_ordinal != idx
                or row.get('member') != expected_member
                or row_offset != pack_ends.get(expected_member, 0)
            ):
                _fail('READ_CORE_INVALID', f'Pack ordinal or offset mismatch for {row.get("section_id")}', stage='content')
            pack_ends[expected_member] = row_offset + stored_len

        if self._non_section_decoded + total_decoded_frames > SECTION_LIMITS['total']:
            _fail('READ_CORE_INVALID', 'Aggregate container decoded size exceeds 64 MiB limit', stage='content')

        actual_packs = {name for name in self.entries if name.startswith('sections/')}
        if set(pack_ends.keys()) != actual_packs:
            _fail('READ_CORE_INVALID', 'Unaccounted sections/pack member in container', stage='content')
        for member_name, expected_len in pack_ends.items():
            if len(self.entries[member_name]) != expected_len:
                _fail('READ_CORE_INVALID', f'Pack span mismatch for {member_name}', stage='content')

        self.table_rows = table_rows
        self.section_map = section_map
        self.node_map = node_map
        self.topic_map = topic_map
        self.ordered_sections = ordered
        self.table_frames = table_frames
        self.tables_validated = True

    def load_section_frame(self, section_id):
        row = self.section_map.get(section_id)
        if row is None:
            _fail('READ_CORE_INVALID', f'Missing section {section_id}', stage='content')
        frame = self._read_frame(row)
        if (
            type(frame) is not dict
            or frame.get('section_id') != section_id
            or frame.get('kind') != row.get('kind')
            or type(frame.get('records')) is not list
        ):
            _fail('READ_CORE_INVALID', f'Invalid section frame shape for {section_id}', stage='content')
        return frame

    def load_volumes(self):
        self.validate_tables()
        nodes = {}
        loaded = []
        for row in self.ordered_sections:
            if row.get('kind') == 'volume':
                frame = self.load_section_frame(row['section_id'])
                loaded.append(row['section_id'])
                for node in frame['records']:
                    if type(node) is not dict or not _is_nonempty_str(node.get('id')):
                        _fail('READ_CORE_INVALID', f'Invalid node in {row["section_id"]}', stage='content')
                    _check_node_extensions(node, f'{row["section_id"]}:{node["id"]}')
                    nodes[node['id']] = node
        return nodes, loaded

    def load_topic(self, judgment_id):
        self.validate_tables()
        sid = f'topic:{judgment_id}'
        frame = self.load_section_frame(sid)
        nodes = {}
        for node in frame['records']:
            if type(node) is not dict or not _is_nonempty_str(node.get('id')):
                _fail('READ_CORE_INVALID', f'Invalid node in {sid}', stage='content')
            _check_node_extensions(node, f'{sid}:{node["id"]}')
            nodes[node['id']] = node
        return nodes, sid

    def validate_all_topic_extensions(self):
        if self._all_topics_checked:
            return
        self.validate_tables()
        for row in self.ordered_sections:
            if row.get('kind') == 'topic':
                sid = row['section_id']
                frame = self.load_section_frame(sid)
                for node in frame['records']:
                    if type(node) is not dict or not _is_nonempty_str(node.get('id')):
                        _fail('READ_CORE_INVALID', f'Invalid node in {sid}', stage='content')
                    _check_node_extensions(node, f'{sid}:{node["id"]}')
        self._all_topics_checked = True

    def verify_ir_digest(self):
        if self._verified_ir_digest is not None:
            return self._verified_ir_digest
        self.validate_tables()
        nodes = {}
        expansions = []
        for row in self.ordered_sections:
            sid = row['section_id']
            kind = row.get('kind')
            frame = self.load_section_frame(sid)
            if kind == 'xref':
                scope_dict = frame.get('scope_dictionary')
                records = frame.get('records')
                if type(scope_dict) is not list or type(records) is not list:
                    _fail('READ_CORE_INVALID', f'Invalid xref frame shape in {sid}', stage='content')
                expected_count = _as_int(row.get('entry_count'))
                if expected_count is not None and len(records) != expected_count:
                    _fail('READ_CORE_INVALID', f'xref entry_count mismatch in {sid}', stage='content')
                seen_scopes = set()
                for scope in scope_dict:
                    if type(scope) is not list or any(not _is_nonempty_str(item) for item in scope):
                        _fail('READ_CORE_INVALID', f'Invalid scope_dictionary entry in {sid}', stage='content')
                    skey = json.dumps(scope, ensure_ascii=False, separators=(',', ':'))
                    if skey in seen_scopes:
                        _fail('READ_CORE_INVALID', f'Duplicate scope_dictionary entry in {sid}', stage='content')
                    seen_scopes.add(skey)
                used = set()
                next_idx = 0
                for rec in records:
                    if type(rec) is not dict or 'anchor' not in rec or 'target' not in rec:
                        _fail('READ_CORE_INVALID', f'Invalid xref record in {sid}', stage='content')
                    sidx = _as_int(rec.get('scope_index'))
                    if sidx is None or sidx >= len(scope_dict):
                        _fail('READ_CORE_INVALID', f'Invalid xref scope_index in {sid}', stage='content')
                    if sidx not in used:
                        if sidx != next_idx:
                            _fail('READ_CORE_INVALID', f'Non-sequential xref scope_index in {sid}', stage='content')
                        used.add(sidx)
                        next_idx += 1
                    expansions.append({
                        'anchor': rec['anchor'],
                        'target': rec['target'],
                        'scope': scope_dict[sidx],
                    })
                if len(used) != len(scope_dict):
                    _fail('READ_CORE_INVALID', f'Unused scope_dictionary entries in {sid}', stage='content')
            else:
                for node in frame['records']:
                    if type(node) is not dict or not _is_nonempty_str(node.get('id')):
                        _fail('READ_CORE_INVALID', f'Invalid node in {sid}', stage='content')
                    _check_node_extensions(node, f'{sid}:{node["id"]}')
                    nid = node['id']
                    if nid in nodes:
                        _fail('READ_CORE_INVALID', f'Duplicate node id {nid} across section frames', stage='content')
                    nodes[nid] = node

        self._all_topics_checked = True
        node_order = self.meta['node_order']
        if len(nodes) != len(node_order):
            _fail('READ_CORE_INVALID', 'Reconstructed node count does not match representation_metadata.node_order', stage='integrity')
        output_nodes = []
        for nid in node_order:
            node = nodes.get(nid)
            if node is None:
                _fail('READ_CORE_INVALID', f'Missing node {nid} declared in representation_metadata.node_order', stage='integrity')
            output_nodes.append(node)

        ir = {
            k: v
            for k, v in self.meta.items()
            if k not in ('node_order', 'ir_digest_claim', 'runtime_entry_names')
        }
        ir['nodes'] = output_nodes
        ir['expansion_targets'] = expansions

        observed = _stream_jcs_sha256(ir)
        claim = self.meta.get('ir_digest_claim')
        if type(claim) is not str or not _DIGEST_RE.match(claim) or claim != observed:
            _fail(
                'READ_CORE_INVALID',
                'Reconstructed Canonical IR digest does not match representation_metadata.ir_digest_claim',
                stage='integrity',
            )
        self._verified_ir_digest = observed
        return observed


def _admit_020_signed_container(data):
    """Admit a 0.2.0 container whose signature.kdsig has already been cryptographically verified."""
    try:
        entries = _parse_020_container(data)
        manifest = _validate_020('Manifest', parse_json(entries['kdna.json']))
        if manifest['payload']['encrypted'] or 'encryption' in manifest or 'checksums.json' in entries:
            _fail('READ_CORE_CAPABILITY_UNAVAILABLE', '0.2.0 container uses unsupported encryption or checksums', stage='core')
        payload = _validate_020('Payload', _decode_020_payload(entries['payload.kdnab']))
        if any(
            payload['asset'][a] != manifest[m]
            for a, m in (('asset_id', 'asset_id'), ('asset_version', 'version'), ('judgment_version', 'judgment_version'))
        ):
            _fail('READ_CORE_INVALID', '0.2.0 manifest/payload identity mismatch', stage='core')
        dig_a = _sha256_digest(data)
        dig_c = _sha256_digest(_content_tree(entries))
        dig_e = _sha256_digest(_runtime_entries_020(entries, manifest))
        if any(value and value != dig_c for value in (manifest.get('content_digest'), manifest.get('authoring', {}).get('content_digest'))):
            _fail('READ_CORE_INVALID', '0.2.0 content_digest mismatch', stage='integrity')
        ir = _build_020_ir(manifest, payload, entries)
        expected = manifest.get('content_digest')
        return {
            'tuple': dict(_TUPLE_020),
            'asset': payload['asset'],
            'digests': {
                'A': _digest_evidence('A', dig_a),
                'C': _digest_evidence('C', dig_c, expected, {'kind': 'manifest_declaration', 'source_id': 'kdna.json'} if expected else None),
                'E': _digest_evidence('E', dig_e),
            },
            'ir': ir,
            'ir_digest': _sha256_digest(jcs(ir).encode('utf-8')),
            'runtime_entry_names': _runtime_names_020(entries, manifest),
            'expansion_targets': ir['expansion_targets'],
        }
    except KdnaError:
        raise
    except Rejection as exc:
        _fail(exc.reason, '0.2.0 container rejected', stage='core')
    except (ValueError, TypeError, KeyError, IndexError, OverflowError, RecursionError, OSError, zlib.error):
        _fail('READ_CORE_INVALID', '0.2.0 container rejected', stage='core')


def _open_bytes(data, *, require_signature=False, expected_public_key=None):
    _validate_signature_policy(require_signature, expected_public_key)
    if type(data) not in (bytes, bytearray, memoryview):
        _fail('READ_INPUT_INVALID', 'Container input must be bytes, bytearray, or memoryview', stage='input')
    byte_len = data.nbytes if type(data) is memoryview else len(data)
    if byte_len > SECTION_LIMITS['container']:
        _fail('READ_CORE_INVALID', 'Container exceeds 25 MiB limit', stage='input')
    raw = bytes(data)
    entries, methods = _parse_zip_06(raw)
    try:
        manifest = parse_json(entries['kdna.json'], max_array_items=MAX_COLLECTION_ITEMS)
    except Rejection as exc:
        _fail(exc.reason, 'Invalid kdna.json', stage='metadata')
    if type(manifest) is not dict:
        _fail('READ_CORE_INVALID', 'kdna.json must be an object', stage='metadata')

    fmt = manifest.get('format_version')
    if fmt == '0.6.0':
        _check_loader_compatibility(manifest)
        return (
            '0.6.0',
            _SectionContainer06(
                raw,
                entries,
                methods,
                manifest,
                require_signature=require_signature,
                expected_public_key=expected_public_key,
            ),
        )

    if 'payload.kdnab' in entries and not any(k.startswith('sections/') for k in entries):
        sig_ver = _verify_signature_entry(
            entries,
            require_signature=require_signature,
            expected_public_key=expected_public_key,
        )
        if 'signature.kdsig' in entries:
            view = _admit_020_signed_container(raw)
        else:
            admitted = admit_bytes(raw)
            if admitted['status'] != 'accepted':
                _fail(admitted['reason'], '0.2.0 container rejected', stage='core')
            view = inspect_snapshot(admitted['snapshot'])
        return (
            '0.2.0',
            {
                'data': raw,
                'entries': entries,
                'methods': methods,
                'manifest': manifest,
                'view': view,
                'signature_verification': sig_ver,
            },
        )

    _fail('READ_CORE_INVALID', f'Unsupported container format_version: {fmt}', stage='metadata')


def _open_any(path, *, require_signature=False, expected_public_key=None):
    _validate_signature_policy(require_signature, expected_public_key)
    data = _read_container_file(path)
    return _open_bytes(
        data,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )


def _compression_summary_06(session):
    tables = session.payload_desc.get('tables') if type(session.payload_desc.get('tables')) is list else []
    tier0_members = sorted(
        name for name, method in session.methods.items() if method == 8 and not name.startswith('sections/')
    )
    rows = list(tables)
    if session.tables_validated:
        rows.extend(session.ordered_sections)
    if not session.compressed:
        total_len = sum((_as_int(r.get('length_bytes')) or 0) for r in rows if type(r) is dict)
        return {
            'tier0_deflate_members': tier0_members,
            'tier1_deflate_frames': 0,
            'tier1_none_frames': len(rows),
            'stored_bytes': total_len,
            'decoded_bytes': total_len,
        }
    deflate_frames = sum(1 for r in rows if type(r) is dict and r.get('compression') == 'deflate-raw')
    none_frames = sum(1 for r in rows if type(r) is dict and r.get('compression') == 'none')
    return {
        'tier0_deflate_members': tier0_members,
        'tier1_deflate_frames': deflate_frames,
        'tier1_none_frames': none_frames,
        'stored_bytes': sum((_as_int(r.get('stored_length_bytes')) or 0) for r in rows if type(r) is dict),
        'decoded_bytes': sum((_as_int(r.get('decoded_length_bytes')) or 0) for r in rows if type(r) is dict),
    }


def inspect_asset(path, *, require_signature=False, expected_public_key=None, verify_ir=True):
    """Inspect a KDNA 0.6.0 or 0.2.0 container without decrypting protected payloads."""
    if type(verify_ir) is not bool:
        _fail('READ_INPUT_INVALID', 'verify_ir must be a boolean', stage='input')
    fmt, obj = _open_any(
        path,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )
    if fmt == '0.2.0':
        manifest = obj['manifest']
        view = obj['view']
        sig_ver = copy.deepcopy(obj['signature_verification'])
        tier0_members = sorted(name for name, method in obj['methods'].items() if method == 8)
        return {
            'format_version': '0.2.0',
            'asset_id': view['asset']['asset_id'],
            'asset_uid': manifest.get('asset_uid'),
            'asset_version': view['asset']['asset_version'],
            'judgment_version': view['asset']['judgment_version'],
            'asset_type': manifest.get('asset_type'),
            'title': manifest.get('title'),
            'summary': manifest.get('summary'),
            'languages': list(manifest.get('languages', [])) if type(manifest.get('languages')) is list else [],
            'creator': copy.deepcopy(manifest.get('creator')),
            'license': copy.deepcopy(manifest.get('license')),
            'layout': 'payload',
            'encoding': 'cbor',
            'protected': False,
            'judgment_count': len(view['ir']['catalog']),
            'ir_digest': view['ir_digest'],
            'ir_digest_claim': view['ir_digest'],
            'ir_digest_verified': True,
            'min_loader_version': None,
            'entry_names': sorted(obj['entries'].keys()),
            'pack_count': 0,
            'compressed_frames': 0,
            'compression_summary': {
                'tier0_deflate_members': tier0_members,
                'tier1_deflate_frames': 0,
                'tier1_none_frames': 0,
            },
            'has_checksums': 'checksums.json' in obj['entries'],
            'has_signature': sig_ver['status'] != 'absent',
            'signature_status': sig_ver['status'],
            'signature_verification': sig_ver,
            'tuple': copy.deepcopy(view['tuple']),
            'digests': {k: v['observed'] for k, v in view['digests'].items()},
        }

    session = obj
    manifest = session.manifest
    meta = session.meta
    ir_digest = None
    ir_digest_claim = meta.get('ir_digest_claim') if meta else None
    ir_digest_verified = False
    if not session.protected:
        session.validate_tables()
        session.load_volumes()
        session.validate_all_topic_extensions()
        if verify_ir:
            ir_digest = session.verify_ir_digest()
            ir_digest_verified = True
    comp_summary = _compression_summary_06(session)
    pack_count = sum(1 for name in session.entries if name.startswith('sections/'))
    sig_ver = copy.deepcopy(session.signature_verification)
    digests = {'A': session.digest_A, 'C': session.digest_C}
    if session.digest_E is not None:
        digests['E'] = session.digest_E
    return {
        'format_version': '0.6.0',
        'asset_id': manifest.get('asset_id'),
        'asset_uid': manifest.get('asset_uid'),
        'asset_version': manifest.get('version'),
        'judgment_version': manifest.get('judgment_version'),
        'asset_type': manifest.get('asset_type'),
        'title': manifest.get('title'),
        'summary': manifest.get('summary'),
        'languages': list(manifest.get('languages', [])) if type(manifest.get('languages')) is list else [],
        'creator': copy.deepcopy(manifest.get('creator')),
        'license': copy.deepcopy(manifest.get('license')),
        'layout': session.layout or ('payload' if 'payload.kdnab' in session.entries else 'sections'),
        'encoding': session.encoding or 'cbor',
        'protected': session.protected,
        'judgment_count': len(meta['catalog']) if meta else None,
        'ir_digest': ir_digest,
        'ir_digest_claim': ir_digest_claim,
        'ir_digest_verified': ir_digest_verified,
        'min_loader_version': manifest.get('compatibility', {}).get('min_loader_version'),
        'entry_names': sorted(session.entries.keys()),
        'pack_count': pack_count,
        'compressed_frames': comp_summary['tier1_deflate_frames'],
        'compression_summary': comp_summary,
        'has_checksums': 'checksums.json' in session.entries,
        'has_signature': sig_ver['status'] != 'absent',
        'signature_status': sig_ver['status'],
        'signature_verification': sig_ver,
        'tuple': copy.deepcopy(meta.get('tuple')) if meta else None,
        'digests': digests,
    }


def _overview_from_nodes(fmt, encoding, asset, catalog, relationships, nodes_by_id, ir_digest, manifest=None):
    nodes = list(nodes_by_id.values())
    asset_decl = next((n.get('value') for n in nodes if type(n) is dict and n.get('role') == 'asset_declaration'), None)
    if type(asset_decl) is not dict:
        asset_decl = manifest if type(manifest) is dict else {}

    decls = asset_decl.get('declarations')
    hq_raw = decls.get('highest_question') if type(decls) is dict else None
    highest_question = None
    if _is_nonempty_str(hq_raw):
        highest_question = hq_raw
    elif type(hq_raw) is dict and hq_raw.get('state') == 'provided' and _is_nonempty_str(hq_raw.get('value')):
        highest_question = hq_raw['value']
    if highest_question is None:
        decl_node = next((n.get('value') for n in nodes if type(n) is dict and n.get('role') == 'declaration'), None)
        if type(decl_node) is dict and _is_nonempty_str(decl_node.get('highest_question')):
            highest_question = decl_node['highest_question']

    worldview = []
    value_order = []
    for node in nodes:
        if type(node) is not dict or node.get('role') != 'shared_declaration':
            continue
        sd = node.get('value', {})
        if type(sd) is not dict:
            continue
        if sd.get('kind') == 'worldview':
            val = sd.get('value')
            if type(val) is list:
                worldview.extend(x for x in val if _is_nonempty_str(x))
            elif _is_nonempty_str(val):
                worldview.append(val)
            elif _is_nonempty_str(sd.get('statement')):
                worldview.append(sd['statement'])
        elif sd.get('kind') == 'value_order':
            val = sd.get('value')
            if type(val) is list:
                value_order.extend(x for x in val if _is_nonempty_str(x))

    boundaries = []
    misuse = []
    for node in nodes:
        if type(node) is not dict:
            continue
        role = node.get('role')
        val = node.get('value')
        if type(val) is not dict:
            continue
        if role == 'boundary' and node.get('owner_judgment_id') is None:
            boundaries.append({'id': val.get('id'), 'effect': val.get('effect'), 'statement': val.get('statement')})
        elif role == 'misuse' and node.get('owner_judgment_id') is None:
            misuse.append({'id': val.get('id'), 'statement': val.get('statement')})

    sections = _extract_reading_sections(asset_decl.get('extensions'))
    purpose = None
    kernel = asset_decl.get('kernel')
    if type(kernel) is dict:
        p = kernel.get('purpose')
        if type(p) is dict and _is_nonempty_str(p.get('statement')):
            purpose = p['statement']
    scope_stmt = None
    scope_obj = asset_decl.get('scope')
    if type(scope_obj) is dict and _is_nonempty_str(scope_obj.get('statement')):
        scope_stmt = scope_obj['statement']

    langs = asset_decl.get('languages')
    asset_info = {
        **(copy.deepcopy(asset) if type(asset) is dict else {}),
        'asset_uid': asset_decl.get('asset_uid'),
        'title': asset_decl.get('title'),
        'summary': asset_decl.get('summary'),
        'purpose': purpose,
        'scope': scope_stmt,
        'languages': copy.deepcopy(langs) if type(langs) is list else [],
        'creator': copy.deepcopy(asset_decl.get('creator')),
        'license': copy.deepcopy(asset_decl.get('license')),
        'created_at': asset_decl.get('created_at'),
        'updated_at': asset_decl.get('updated_at'),
        'history': copy.deepcopy(asset_decl.get('history')),
    }

    topics = [
        {
            'judgment_id': c['judgment_id'],
            'focus': c.get('focus', c.get('label')),
            'parent_ref': c.get('parent_ref'),
            'node_ref': c['node_ref'],
            **({'lifecycle': copy.deepcopy(c['lifecycle'])} if 'lifecycle' in c else {}),
        }
        for c in catalog
    ]

    return {
        'format_version': fmt,
        'encoding': encoding,
        'asset': asset_info,
        'highest_question': highest_question,
        'topics': topics,
        'sections': sections,
        'judgment_count': len(catalog),
        'worldview': worldview,
        'value_order': value_order,
        'boundaries': boundaries,
        'misuse': misuse,
        'relationships_summary': _relationship_summary(relationships),
        'ir_digest': ir_digest,
    }


def read_overview(path, *, require_signature=False, expected_public_key=None, verify_ir=False):
    """Read a structured overview of a 0.6.0 or 0.2.0 KDNA asset."""
    if type(verify_ir) is not bool:
        _fail('READ_INPUT_INVALID', 'verify_ir must be a boolean', stage='input')
    fmt, obj = _open_any(
        path,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )
    if fmt == '0.2.0':
        view = obj['view']
        ir = view['ir']
        nodes_by_id = {n['id']: n for n in ir['nodes']}
        out = _overview_from_nodes(
            '0.2.0',
            'cbor',
            view['asset'],
            ir['catalog'],
            ir['relationships'],
            nodes_by_id,
            view['ir_digest'],
            manifest=obj['manifest'],
        )
        out['ir_digest_claim'] = view['ir_digest']
        out['ir_digest_verified'] = True
        out['signature_status'] = obj['signature_verification']['status']
        return out

    session = obj
    vol_nodes, _ = session.load_volumes()
    session.validate_all_topic_extensions()
    ir_digest = session.verify_ir_digest() if verify_ir else None
    out = _overview_from_nodes(
        '0.6.0',
        session.encoding,
        session.meta['asset'],
        session.meta['catalog'],
        session.meta.get('relationships', []),
        vol_nodes,
        ir_digest,
        manifest=session.manifest,
    )
    out['ir_digest_claim'] = session.meta.get('ir_digest_claim')
    out['ir_digest_verified'] = verify_ir
    out['signature_status'] = session.signature_verification['status']
    return out


def read_catalog(path, *, include_details=False, require_signature=False, expected_public_key=None):
    """Read the full topic and judgment catalog of a 0.6.0 or 0.2.0 KDNA asset."""
    fmt, obj = _open_any(
        path,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )
    if fmt == '0.2.0':
        view = obj['view']
        ir = view['ir']
        j_by_id = {n['value']['id']: n['value'] for n in ir['nodes'] if n['role'] == 'judgment'}
        judgments = []
        for item in ir['catalog']:
            jid = item['judgment_id']
            j_val = j_by_id.get(jid, {}) if include_details else {}
            focus = item.get('focus', item.get('label'))
            answer_kind = j_val.get('answer_kind') if type(j_val) is dict else None
            form = j_val.get('form') if type(j_val) is dict else None
            method_obj = j_val.get('method') if type(j_val) is dict else None
            inner_method = method_obj.get('method') if type(method_obj) is dict else None
            method_term = inner_method.get('term') if type(inner_method) is dict else None
            tags = [t for t in (form, answer_kind, method_term) if _is_nonempty_str(t)]
            judgments.append(
                {
                    'id': jid,
                    'judgment_id': jid,
                    'title': focus,
                    'focus': focus,
                    'node_ref': item['node_ref'],
                    'parent_ref': item.get('parent_ref'),
                    'topic_id': item.get('parent_ref'),
                    'section_id': None,
                    'answer_kind': answer_kind,
                    'form': form,
                    'method_term': method_term,
                    'tags': tags,
                }
            )
        return {
            'format_version': '0.2.0',
            'encoding': 'cbor',
            'asset': copy.deepcopy(view['asset']),
            'topics': [],
            'judgments': judgments,
            'judgment_count': len(judgments),
            'signature_status': obj['signature_verification']['status'],
        }

    session = obj
    vol_nodes, _ = session.load_volumes()
    session.validate_all_topic_extensions()
    asset_decl = next((n.get('value') for n in vol_nodes.values() if type(n) is dict and n.get('role') == 'asset_declaration'), None)
    sections = _extract_reading_sections(asset_decl.get('extensions') if type(asset_decl) is dict else None)
    topic_for_jid = {}
    for sec in sections:
        for jid in sec.get('judgment_ids', []):
            topic_for_jid.setdefault(jid, sec['id'])

    judgments = []
    for item in session.meta['catalog']:
        jid = item['judgment_id']
        j_val = None
        if include_details:
            t_nodes, _ = session.load_topic(jid)
            j_node = next((n for n in t_nodes.values() if type(n) is dict and n.get('role') == 'judgment'), None)
            if j_node is None or type(j_node.get('value')) is not dict:
                _fail('READ_CORE_INVALID', f'Missing judgment node in topic:{jid}', stage='content')
            j_val = j_node['value']
        answer_kind = j_val.get('answer_kind') if type(j_val) is dict else None
        form = j_val.get('form') if type(j_val) is dict else None
        method_obj = j_val.get('method') if type(j_val) is dict else None
        inner_method = method_obj.get('method') if type(method_obj) is dict else None
        method_term = inner_method.get('term') if type(inner_method) is dict else None
        tags = [t for t in (form, answer_kind, method_term) if _is_nonempty_str(t)]
        focus = item.get('focus', item.get('label'))
        entry = {
            'id': jid,
            'judgment_id': jid,
            'title': focus,
            'focus': focus,
            'node_ref': item['node_ref'],
            'parent_ref': item.get('parent_ref'),
            'topic_id': topic_for_jid.get(jid, item.get('parent_ref')),
            'section_id': f'topic:{jid}',
            'answer_kind': answer_kind,
            'form': form,
            'method_term': method_term,
            'tags': tags,
        }
        if 'lifecycle' in item:
            entry['lifecycle'] = copy.deepcopy(item['lifecycle'])
        judgments.append(entry)

    return {
        'format_version': '0.6.0',
        'encoding': session.encoding,
        'asset': copy.deepcopy(session.meta['asset']),
        'topics': sections,
        'judgments': judgments,
        'judgment_count': len(judgments),
        'signature_status': session.signature_verification['status'],
    }


def _compute_mandatory_edges(relationships, dependencies):
    """Build directed mandatory closure adjacency map across judgments."""
    adj = {}

    def link(src, dst):
        if _is_nonempty_str(src) and _is_nonempty_str(dst) and src != dst:
            adj.setdefault(src, set()).add(dst)

    if type(relationships) is list:
        for rel in relationships:
            if type(rel) is not dict:
                continue
            term = _relationship_kind_term(rel)
            participants = rel.get('participants', [])
            if type(participants) is not list or len(participants) != 2:
                continue
            p0, p1 = participants[0], participants[1]
            if type(p0) is not dict or type(p1) is not dict:
                continue
            j0, j1 = p0.get('judgment_ref'), p1.get('judgment_ref')
            by_role = {}
            for p in participants:
                role_val = p['role'].get('term') if type(p.get('role')) is dict else p.get('role')
                if _is_nonempty_str(role_val):
                    by_role[role_val] = p.get('judgment_ref')
            if term == 'conflict':
                link(j0, j1)
                link(j1, j0)
            elif term == 'qualify':
                if 'qualified' in by_role and 'qualifier' in by_role:
                    link(by_role['qualified'], by_role['qualifier'])
            elif term == 'support':
                if 'claim' in by_role and 'supporter' in by_role:
                    link(by_role['claim'], by_role['supporter'])

    if type(dependencies) is list:
        for dep in dependencies:
            if type(dep) is not dict:
                continue
            producer = dep.get('producer')
            if dep.get('required', True) is not False and type(producer) is dict and producer.get('kind') == 'judgment_result':
                link(dep.get('consumer_judgment_ref'), producer.get('judgment_ref'))

    return adj


def _external_asset_key(asset):
    if type(asset) is not dict:
        return None
    return (asset.get('asset_id'), asset.get('asset_version'), asset.get('judgment_version'))


def _external_ref_key(ref):
    if type(ref) is not dict:
        return None
    return (ref.get('kind'), ref.get('id'), _external_asset_key(ref.get('asset')))


def has_unresolved_read_dependencies(references, supplied_nodes):
    """Mirror JS `selected-context.mjs:hasUnresolvedReadDependencies` (commit 10b7d6c9).

    Existing containers attest the original canonical IR where external
    `lifecycle.superseded_by` carries `mandatory: true`. Classify lifecycle
    replacement links at Read time after verifying those exact bytes: external
    `superseded_by` remains non-blocking offline, while any other mandatory
    unresolved external dependency fails closed (`READ_UNRESOLVED_EXTERNAL`).
    """
    if not references:
        return False
    if type(references) is not list:
        _fail('READ_CORE_INVALID', 'Invalid unresolved_external list', stage='metadata')
    if not any(type(ref) is dict and ref.get('mandatory') is True for ref in references):
        return False

    sources = {}
    for node in supplied_nodes:
        if type(node) is not dict:
            continue
        target = node.get('target')
        if type(target) is dict:
            sources[_external_ref_key(target)] = node

    for ref in references:
        if type(ref) is not dict or ref.get('mandatory') is not True:
            continue
        source = sources.get(_external_ref_key(ref.get('source')))
        if source is None:
            continue
        tgt = ref.get('target')
        if (
            source.get('role') != 'judgment'
            or type(tgt) is not dict
            or tgt.get('kind') != 'judgment'
            or type(tgt.get('asset')) is not dict
        ):
            return True
        replacement = _external_ref_key(tgt)
        src_val = source.get('value')
        lifecycle = src_val.get('lifecycle') if type(src_val) is dict else None
        superseded = lifecycle.get('superseded_by') if type(lifecycle) is dict else None
        matched = type(superseded) is list and any(
            type(t) is dict
            and type(t.get('asset')) is dict
            and _external_ref_key({'kind': 'judgment', 'id': t.get('judgment_id'), 'asset': t.get('asset')})
            == replacement
            for t in superseded
        )
        if not matched:
            return True
    return False


def _select_from_020(obj, raw_ids):
    requested_set = set(raw_ids)
    view = obj['view']
    ir = view['ir']
    catalog_order = [c['judgment_id'] for c in ir['catalog']]
    catalog_set = set(catalog_order)
    missing = [jid for jid in raw_ids if jid not in catalog_set]
    if missing:
        _fail('READ_SELECTION_NOT_FOUND', f'Judgment ID not found: {missing[0]}', stage='selection')
    selected_jids = [jid for jid in catalog_order if jid in requested_set]
    nodes_by_id = {n['id']: n for n in ir['nodes']}
    dependencies = [n['value'] for n in ir['nodes'] if n['role'] == 'dependency']
    relationships = ir.get('relationships', [])
    adj = _compute_mandatory_edges(relationships, dependencies)
    closures_by_jid = {c['selection']['judgment_id']: c['node_ids'] for c in ir.get('mandatory_closures', [])}
    judgments_by_id = {n['value']['id']: n['value'] for n in ir['nodes'] if n['role'] == 'judgment'}

    closure_jids = set(selected_jids)
    queue = list(selected_jids)
    closure_node_ids = set()
    while queue:
        jid = queue.pop(0)
        closure_node_ids.update(closures_by_jid.get(jid, ()))
        for nxt in adj.get(jid, ()):
            if nxt in catalog_set and nxt not in closure_jids:
                closure_jids.add(nxt)
                queue.append(nxt)
        for nid in closures_by_jid.get(jid, ()):
            node = nodes_by_id.get(nid)
            if node and node.get('role') == 'judgment':
                other_jid = node['value']['id']
                if other_jid not in closure_jids:
                    closure_jids.add(other_jid)
                    queue.append(other_jid)

    ordered_closure_jids = [jid for jid in catalog_order if jid in closure_jids]
    brake_jids = [jid for jid in ordered_closure_jids if jid not in requested_set]
    closure_nodes = [copy.deepcopy(n) for n in ir['nodes'] if n['id'] in closure_node_ids]
    if has_unresolved_read_dependencies(ir.get('unresolved_external'), closure_nodes):
        _fail(
            'READ_UNRESOLVED_EXTERNAL',
            'Selected closure contains an unresolved mandatory external dependency',
            stage='projection',
        )
    rel_ids_in_closure = {n['value']['id'] for n in closure_nodes if n['role'] == 'relationship'}
    closure_rels = [copy.deepcopy(r) for r in relationships if r['id'] in rel_ids_in_closure]
    closure_refs = [
        copy.deepcopy(r)
        for r in ir.get('references', [])
        if r['source_node'] in closure_node_ids and r['target_node'] in closure_node_ids
    ]
    return {
        'format_version': '0.2.0',
        'encoding': 'cbor',
        'asset': copy.deepcopy(view['asset']),
        'selected_judgment_ids': selected_jids,
        'brake_judgment_ids': brake_jids,
        'closure_judgment_ids': ordered_closure_jids,
        'selected_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in selected_jids],
        'brake_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in brake_jids],
        'closure_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in ordered_closure_jids],
        'closure': closure_nodes,
        'relationships': closure_rels,
        'relation_edges': _build_relation_edges(closure_rels),
        'references': closure_refs,
        'catalog': [copy.deepcopy(c) for c in ir['catalog'] if c['judgment_id'] in closure_jids],
        'loaded_sections': ['payload.kdnab'],
        'signature_status': obj['signature_verification']['status'],
        'omissions': [
            {
                'state': 'explicitly_omitted',
                'target': c['node_ref'],
                'judgment_id': c['judgment_id'],
                'field': 'judgment',
                'reason': 'outside_selection',
            }
            for c in ir['catalog']
            if c['judgment_id'] not in closure_jids
        ],
    }


def _select_from_session_06(session, raw_ids):
    requested_set = set(raw_ids)
    vol_nodes, loaded_sections = session.load_volumes()
    meta = session.meta
    catalog = meta['catalog']
    catalog_order = [c['judgment_id'] for c in catalog]
    catalog_set = set(catalog_order)
    missing = [jid for jid in raw_ids if jid not in catalog_set]
    if missing:
        _fail('READ_SELECTION_NOT_FOUND', f'Judgment ID not found: {missing[0]}', stage='selection')

    selected_jids = [jid for jid in catalog_order if jid in requested_set]
    relationships = meta.get('relationships', [])
    dependencies = [n['value'] for n in vol_nodes.values() if type(n) is dict and n.get('role') == 'dependency' and type(n.get('value')) is dict]
    adj = _compute_mandatory_edges(relationships, dependencies)
    closures_by_jid = {c['selection']['judgment_id']: c['node_ids'] for c in meta.get('mandatory_closures', [])}

    # Map primary judgment node_ref -> judgment_id ONLY (never auxiliary nodes like result_contract).
    catalog_node_to_jid = {c['node_ref']: c['judgment_id'] for c in catalog}

    # Map any node_ref -> topic judgment_id for on-demand extraction of auxiliary cross-topic nodes.
    node_to_topic_jid = {}
    for nid, sid in session.node_map.items():
        if sid.startswith('topic:'):
            node_to_topic_jid[nid] = sid[6:]

    loaded_nodes = dict(vol_nodes)
    loaded_section_set = set(loaded_sections)
    judgments_by_id = {}
    closure_jids = set(selected_jids)
    queue = list(selected_jids)
    closure_node_ids = set()

    while queue:
        jid = queue.pop(0)
        t_nodes, sid = session.load_topic(jid)
        if sid not in loaded_section_set:
            loaded_sections.append(sid)
            loaded_section_set.add(sid)
        loaded_nodes.update(t_nodes)
        j_node = next((n for n in t_nodes.values() if type(n) is dict and n.get('role') == 'judgment'), None)
        if j_node is None or type(j_node.get('value')) is not dict or j_node['value'].get('id') != jid:
            _fail('READ_CORE_INVALID', f'Topic frame {sid} missing matching judgment node', stage='content')
        judgments_by_id[jid] = j_node['value']

        closure_node_ids.add(j_node['id'])
        closure_node_ids.update(closures_by_jid.get(jid, ()))

        # Deterministic mandatory edges from relationships & required dependencies
        for nxt in adj.get(jid, ()):
            if nxt in catalog_set and nxt not in closure_jids:
                closure_jids.add(nxt)
                queue.append(nxt)

        # Lifecycle local replacements
        lifecycle = j_node['value'].get('lifecycle')
        superseded = lifecycle.get('superseded_by') if type(lifecycle) is dict else None
        if type(superseded) is list:
            for rep in superseded:
                if type(rep) is dict:
                    rep_asset = rep.get('asset')
                    if rep_asset is None or rep_asset == meta['asset']:
                        rep_jid = rep.get('judgment_id')
                        if _is_nonempty_str(rep_jid) and rep_jid in catalog_set and rep_jid not in closure_jids:
                            closure_jids.add(rep_jid)
                            queue.append(rep_jid)

        # Promote peer judgment ONLY when its primary judgment node_ref is in closures_by_jid[jid]
        for nid in closures_by_jid.get(jid, ()):
            other_jid = catalog_node_to_jid.get(nid)
            if other_jid and other_jid in catalog_set and other_jid not in closure_jids:
                closure_jids.add(other_jid)
                queue.append(other_jid)

    # Extract any auxiliary cross-topic nodes (e.g., optional dependency result_contract)
    # without promoting their owning judgment into closure_jids or dumping unrelated nodes.
    aux_topic_cache = {}
    for nid in list(closure_node_ids):
        if nid in loaded_nodes:
            continue
        aux_jid = node_to_topic_jid.get(nid)
        if not aux_jid:
            continue
        if aux_jid not in aux_topic_cache:
            aux_nodes, aux_sid = session.load_topic(aux_jid)
            aux_topic_cache[aux_jid] = aux_nodes
            if aux_sid not in loaded_section_set:
                loaded_sections.append(aux_sid)
                loaded_section_set.add(aux_sid)
        aux_node = aux_topic_cache[aux_jid].get(nid)
        if aux_node is not None:
            loaded_nodes[nid] = aux_node

    # Also ensure every relationship node involving a judgment in closure_jids is in closure_node_ids
    rel_nodes_by_rel_id = {
        n['value']['id']: n['id']
        for n in vol_nodes.values()
        if type(n) is dict
        and n.get('role') == 'relationship'
        and type(n.get('value')) is dict
        and _is_nonempty_str(n['value'].get('id'))
    }
    for rel in relationships:
        if type(rel) is not dict:
            continue
        ps = rel.get('participants', [])
        if type(ps) is not list:
            continue
        participants = [
            p.get('judgment_ref')
            for p in ps
            if type(p) is dict and _is_nonempty_str(p.get('judgment_ref'))
        ]
        if any(p in closure_jids for p in participants):
            rel_id = rel.get('id')
            rnid = rel_nodes_by_rel_id.get(rel_id) if _is_nonempty_str(rel_id) else None
            if rnid:
                closure_node_ids.add(rnid)

    # Include asset-level declarations & referenced root nodes
    for nid, node in vol_nodes.items():
        if type(node) is dict and node.get('role') in ('asset_declaration', 'declaration', 'scope', 'cohesion', 'attribution'):
            closure_node_ids.add(nid)

    ordered_closure_jids = [jid for jid in catalog_order if jid in closure_jids]
    brake_jids = [jid for jid in ordered_closure_jids if jid not in requested_set]

    closure_nodes = [
        copy.deepcopy(loaded_nodes[nid])
        for nid in meta['node_order']
        if nid in closure_node_ids and nid in loaded_nodes
    ]
    if has_unresolved_read_dependencies(meta.get('unresolved_external'), closure_nodes):
        _fail(
            'READ_UNRESOLVED_EXTERNAL',
            'Selected closure contains an unresolved mandatory external dependency',
            stage='projection',
        )
    rel_ids_in_closure = {
        n['value']['id']
        for n in closure_nodes
        if type(n) is dict
        and n.get('role') == 'relationship'
        and type(n.get('value')) is dict
        and _is_nonempty_str(n['value'].get('id'))
    }
    closure_rels = [
        copy.deepcopy(r)
        for r in relationships
        if type(r) is dict and _is_nonempty_str(r.get('id')) and r.get('id') in rel_ids_in_closure
    ]
    closure_refs = [
        copy.deepcopy(r)
        for r in meta.get('references', [])
        if type(r) is dict and r.get('source_node') in closure_node_ids and r.get('target_node') in closure_node_ids
    ]

    return {
        'format_version': '0.6.0',
        'encoding': session.encoding,
        'asset': copy.deepcopy(meta['asset']),
        'selected_judgment_ids': selected_jids,
        'brake_judgment_ids': brake_jids,
        'closure_judgment_ids': ordered_closure_jids,
        'selected_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in selected_jids],
        'brake_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in brake_jids],
        'closure_judgments': [copy.deepcopy(judgments_by_id[jid]) for jid in ordered_closure_jids],
        'closure': closure_nodes,
        'relationships': closure_rels,
        'relation_edges': _build_relation_edges(closure_rels),
        'references': closure_refs,
        'catalog': [copy.deepcopy(c) for c in catalog if c['judgment_id'] in closure_jids],
        'loaded_sections': loaded_sections,
        'signature_status': session.signature_verification['status'],
        'omissions': [
            {
                'state': 'explicitly_omitted',
                'target': c['node_ref'],
                'judgment_id': c['judgment_id'],
                'field': 'judgment',
                'reason': 'outside_selection',
            }
            for c in catalog
            if c['judgment_id'] not in closure_jids
        ],
    }


def read_selection(path, judgment_ids, *, require_signature=False, expected_public_key=None):
    """Selectively read requested judgments plus deterministic mandatory support/qualify/conflict closure brakes."""
    if type(judgment_ids) in (str, bytes, bytearray, dict) or not hasattr(judgment_ids, '__iter__'):
        _fail('READ_INPUT_INVALID', 'judgment_ids must be a non-empty sequence of strings', stage='input')
    raw_ids = list(judgment_ids)
    if not raw_ids or any(not _is_nonempty_str(jid) for jid in raw_ids):
        _fail('READ_INPUT_INVALID', 'judgment_ids must contain non-empty judgment ID strings', stage='input')

    fmt, obj = _open_any(
        path,
        require_signature=require_signature,
        expected_public_key=expected_public_key,
    )
    if fmt == '0.2.0':
        return _select_from_020(obj, raw_ids)
    return _select_from_session_06(obj, raw_ids)
