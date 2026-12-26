"""Optional constant-time AEAD 0.1.0 unlock for protected KDNA Container 0.6.0 assets.

Requires the optional `aikdna[crypto]` extra (`cryptography>=42.0`, and `argon2-cffi>=23.1`
when unlocking `argon2id` slots). Never implements pure-Python variable-time cryptographic
primitives.
"""
import base64
import hashlib
import hmac
import re

from ._cbor import decode_cbor
from ._sections import (
    PAYLOAD_ENVELOPE_MAX_BYTES,
    SECTION_LIMITS,
    KdnaError,
    _check_extensions_list,
    _check_relationship_term_extensions,
    _check_term_ref_extension,
    _fail,
    _is_nonempty_str,
    _open_bytes,
    _SUPPORTED_ASSET_CRITICAL_EXTENSIONS,
    _SUPPORTED_JUDGMENT_CRITICAL_EXTENSIONS,
)
from .core._values import Rejection, identifier

AEAD_PROFILE = 'kdna.envelope.aead'
AEAD_PROFILE_VERSION = '0.1.0'
MAX_PASSWORD_BYTES = 1024 * 1024
MAX_ENVELOPE_DEPTH = 16
MAX_ENVELOPE_ITEMS = 100000
MAX_SAFE_INT = 9007199254740991

_ENVELOPE_KEYS = frozenset((
    'profile',
    'profile_version',
    'alg',
    'key_wrapping',
    'kdf_profile',
    'key_slots',
    'iv',
    'tag',
    'ciphertext',
))
_SLOT_KEYS = frozenset(('slot', 'kdf_profile', 'kdf_params', 'wrap', 'wrapped_key'))
_SCRYPT_KEYS = frozenset(('N', 'r', 'p', 'salt'))
_ARGON2_KEYS = frozenset(('t', 'm', 'p', 'dkLen', 'salt'))
_B64_STD_RE = re.compile(r'^[A-Za-z0-9+/]*={0,2}\Z')


class KdnaCryptoDependencyError(KdnaError):
    """Fail-closed error raised when optional `aikdna[crypto]` dependencies are missing."""

    def __init__(self, message=None, *, missing=None):
        detail = message or (
            "Protected KDNA containers require the optional crypto extra: "
            "pip install 'aikdna[crypto]'"
        )
        self.missing = missing
        super().__init__('KDNA_CRYPTO_EXTRA_REQUIRED', detail, stage='input')


def _zeroize(buf):
    if isinstance(buf, bytearray) and buf:
        buf[:] = b'\x00' * len(buf)


def _import_cryptography():
    try:
        from cryptography.exceptions import InvalidTag
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.keywrap import InvalidUnwrap, aes_key_unwrap
    except ImportError as exc:
        raise KdnaCryptoDependencyError(
            "Unlocking protected KDNA containers requires 'cryptography'. "
            "Install with: pip install 'aikdna[crypto]'",
            missing='cryptography',
        ) from exc
    return AESGCM, aes_key_unwrap, InvalidUnwrap, InvalidTag


def _import_argon2():
    try:
        from argon2.low_level import Type as Argon2Type, hash_secret_raw
    except ImportError as exc:
        raise KdnaCryptoDependencyError(
            "Unlocking an argon2id key slot requires 'argon2-cffi'. "
            "Install with: pip install 'aikdna[crypto]'",
            missing='argon2-cffi',
        ) from exc
    return hash_secret_raw, Argon2Type


def decode_base64_strict(value, expected_length=None):
    """Decode strict canonical padded standard Base64 matching protection-envelope-codec.js."""
    if type(value) is not str:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Base64 field must be a string', stage='envelope')
    if len(value) % 4 != 0 or not _B64_STD_RE.match(value):
        _fail('PROTECTION_ENVELOPE_INVALID', 'Malformed canonical Base64 encoding', stage='envelope')
    try:
        decoded = base64.b64decode(value.encode('ascii'), validate=True)
    except Exception:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid Base64 data', stage='envelope')
    if base64.b64encode(decoded).decode('ascii') != value:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Non-canonical Base64 padding bits', stage='envelope')
    if expected_length is not None and len(decoded) != expected_length:
        _fail(
            'PROTECTION_ENVELOPE_INVALID',
            f'Expected {expected_length} decoded bytes, got {len(decoded)}',
            stage='envelope',
        )
    return decoded


def _cbor_key_compare(a, b):
    if len(a) != len(b):
        return len(a) - len(b)
    if a < b:
        return -1
    if a > b:
        return 1
    return 0


def decode_aead_envelope(data):
    """Strictly decode a canonical CBOR `payload.kdnab` envelope (<= 24 MiB)."""
    if type(data) not in (bytes, bytearray, memoryview):
        _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope must be bytes-like', stage='envelope')
    byte_len = data.nbytes if type(data) is memoryview else len(data)
    if byte_len == 0 or byte_len > PAYLOAD_ENVELOPE_MAX_BYTES:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope size out of bounds (<= 24 MiB)', stage='envelope')
    buf = bytes(data)
    total_len = len(buf)
    offset = 0
    count = 0

    def take(length):
        nonlocal offset
        if length < 0 or offset + length > total_len:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Truncated CBOR envelope', stage='envelope')
        start = offset
        offset += length
        return buf[start:offset]

    def read_item(depth):
        nonlocal count
        count += 1
        if count > MAX_ENVELOPE_ITEMS or depth > MAX_ENVELOPE_DEPTH or offset >= total_len:
            _fail('PROTECTION_ENVELOPE_INVALID', 'CBOR envelope exceeds depth or item bounds', stage='envelope')
        first = take(1)[0]
        major = first >> 5
        add = first & 31
        if major not in (0, 3, 4, 5) or add > 27:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Disallowed CBOR major type or info in envelope', stage='envelope')
        if add < 24:
            n = add
        else:
            width = 1 << (add - 24)
            n = int.from_bytes(take(width), 'big')
            min_canonical = 24 if width == 1 else (1 << (4 * width))
            if n > MAX_SAFE_INT or n < min_canonical:
                _fail('PROTECTION_ENVELOPE_INVALID', 'Non-canonical CBOR integer in envelope', stage='envelope')

        if major == 0:
            return n
        if major == 3:
            if n > PAYLOAD_ENVELOPE_MAX_BYTES or offset + n > total_len:
                _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope text string exceeds bounds', stage='envelope')
            raw = take(n)
            try:
                return raw.decode('utf-8')
            except UnicodeDecodeError:
                _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid UTF-8 in CBOR envelope', stage='envelope')
        if n > MAX_ENVELOPE_ITEMS:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope collection exceeds item bound', stage='envelope')
        if major == 4:
            return [read_item(depth + 1) for _ in range(n)]

        result = {}
        prior_encoded = None
        for _ in range(n):
            key_start = offset
            key = read_item(depth + 1)
            encoded_key = buf[key_start:offset]
            if type(key) is not str or key in result:
                _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid or duplicate map key in envelope', stage='envelope')
            if prior_encoded is not None and _cbor_key_compare(prior_encoded, encoded_key) >= 0:
                _fail('PROTECTION_ENVELOPE_INVALID', 'Non-canonical CBOR map key ordering in envelope', stage='envelope')
            prior_encoded = encoded_key
            result[key] = read_item(depth + 1)
        return result

    value = read_item(0)
    if offset != total_len or type(value) is not dict:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Trailing bytes or non-object CBOR envelope', stage='envelope')
    return value


def validate_aead_envelope(envelope):
    """Validate `kdna.envelope.aead/0.1.0` shape and decode its binary fields."""
    if type(envelope) is not dict:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope must be an object', stage='envelope')
    if envelope.get('profile') != AEAD_PROFILE or envelope.get('profile_version') != AEAD_PROFILE_VERSION:
        _fail(
            'PROTECTION_PROFILE_UNSUPPORTED',
            f"Unsupported envelope profile: {envelope.get('profile')}/{envelope.get('profile_version')}",
            stage='envelope',
        )
    if set(envelope.keys()) != _ENVELOPE_KEYS:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope keys do not match kdna.envelope.aead/0.1.0', stage='envelope')
    if envelope['alg'] != 'AES-256-GCM' or envelope['key_wrapping'] != 'AES-256-KW':
        _fail('PROTECTION_ENVELOPE_INVALID', 'Unsupported envelope cipher or key wrapping', stage='envelope')
    if envelope['kdf_profile'] not in ('scrypt-sha256', 'argon2id'):
        _fail('PROTECTION_ENVELOPE_INVALID', 'Unsupported envelope kdf_profile', stage='envelope')

    slots = envelope['key_slots']
    if type(slots) is not list or not (1 <= len(slots) <= 16):
        _fail('PROTECTION_ENVELOPE_INVALID', 'Envelope key_slots must contain 1..16 slots', stage='envelope')

    parsed_slots = []
    seen_names = set()
    seen_salts = set()
    for slot in slots:
        if type(slot) is not dict or set(slot.keys()) != _SLOT_KEYS:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Malformed key_slot object', stage='envelope')
        slot_name = slot['slot']
        if not identifier(slot_name) or slot_name in seen_names:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid or duplicate key_slot name', stage='envelope')
        seen_names.add(slot_name)
        if slot['wrap'] != 'AES-256-KW':
            _fail('PROTECTION_ENVELOPE_INVALID', 'Unsupported slot wrap algorithm', stage='envelope')
        kdf = slot['kdf_profile']
        params = slot['kdf_params']
        if type(params) is not dict:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid slot kdf_params', stage='envelope')
        if kdf == 'scrypt-sha256':
            if (
                set(params.keys()) != _SCRYPT_KEYS
                or type(params['N']) is not int or params['N'] != 32768
                or type(params['r']) is not int or params['r'] != 8
                or type(params['p']) is not int or params['p'] != 1
            ):
                _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid scrypt-sha256 kdf_params', stage='envelope')
        elif kdf == 'argon2id':
            if (
                set(params.keys()) != _ARGON2_KEYS
                or type(params['t']) is not int or params['t'] != 3
                or type(params['m']) is not int or params['m'] != 65536
                or type(params['p']) is not int or params['p'] != 4
                or type(params['dkLen']) is not int or params['dkLen'] != 32
            ):
                _fail('PROTECTION_ENVELOPE_INVALID', 'Invalid argon2id kdf_params', stage='envelope')
        else:
            _fail('PROTECTION_ENVELOPE_INVALID', f'Unsupported slot kdf_profile: {kdf!r}', stage='envelope')

        salt_bytes = decode_base64_strict(params['salt'], 16)
        if params['salt'] in seen_salts:
            _fail('PROTECTION_ENVELOPE_INVALID', 'Duplicate salt across key_slots', stage='envelope')
        seen_salts.add(params['salt'])
        wrapped_key = decode_base64_strict(slot['wrapped_key'], 40)
        parsed_slots.append({
            'slot': slot_name,
            'kdf_profile': kdf,
            'salt': salt_bytes,
            'wrapped_key': wrapped_key,
        })

    if envelope['kdf_profile'] != slots[0]['kdf_profile']:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Top-level kdf_profile must match key_slots[0]', stage='envelope')

    iv = decode_base64_strict(envelope['iv'], 12)
    tag = decode_base64_strict(envelope['tag'], 16)
    ciphertext = decode_base64_strict(envelope['ciphertext'])
    return {
        'slots': parsed_slots,
        'iv': iv,
        'tag': tag,
        'ciphertext': ciphertext,
    }


def password_aad(manifest):
    """Build exact RFC-0018 password AAD matching protection-envelope-codec.js."""
    entitlement = manifest.get('entitlement')
    if type(entitlement) is not dict:
        _fail('PROTECTION_DECLARATION_INVALID', 'Missing manifest.entitlement', stage='declaration')
    fields = (
        'kdna.envelope.aead',
        '0.1.0',
        manifest.get('asset_uid'),
        manifest.get('asset_id'),
        manifest.get('version'),
        'payload.kdnab',
        manifest.get('access'),
        entitlement.get('profile'),
    )
    if any(not _is_nonempty_str(item) for item in fields):
        _fail('PROTECTION_DECLARATION_INVALID', 'Incomplete manifest fields for password AAD', stage='declaration')
    return '\n'.join(fields).encode('utf-8')


def _validate_protected_manifest(manifest, entries, methods):
    if manifest.get('format_version') != '0.6.0':
        _fail('PROTECTION_PROFILE_UNSUPPORTED', 'AEAD 0.1.0 unlock requires Container 0.6.0', stage='declaration')
    payload = manifest.get('payload')
    encryption = manifest.get('encryption')
    entitlement = manifest.get('entitlement')
    if type(payload) is not dict or payload.get('encrypted') is not True:
        _fail('PROTECTION_DECLARATION_INVALID', 'Manifest does not declare an encrypted payload', stage='declaration')
    if type(encryption) is not dict or type(entitlement) is not dict:
        _fail('PROTECTION_DECLARATION_INVALID', 'Protected manifest missing encryption or entitlement', stage='declaration')
    if encryption.get('profile') != AEAD_PROFILE or encryption.get('profile_version') != AEAD_PROFILE_VERSION:
        _fail(
            'PROTECTION_PROFILE_UNSUPPORTED',
            f"Unsupported protection profile: {encryption.get('profile')}/{encryption.get('profile_version')}",
            stage='declaration',
        )
    if (
        manifest.get('access') != 'licensed'
        or encryption.get('encrypted_entries') != ['payload.kdnab']
        or entitlement.get('profile') != 'password'
        or not identifier(manifest.get('asset_uid'))
        or not identifier(manifest.get('asset_id'))
        or not identifier(manifest.get('version'))
        or not identifier(manifest.get('judgment_version'))
    ):
        _fail('PROTECTION_DECLARATION_INVALID', 'Invalid kdna.envelope.aead/0.1.0 manifest declaration', stage='declaration')
    if entitlement.get('offline') is False or entitlement.get('revocable') is True:
        _fail(
            'PROTECTION_DECLARATION_CONFLICT',
            'Password AEAD envelope cannot declare offline=False or revocable=True',
            stage='authorization',
        )
    if 'payload.kdnab' not in entries:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Protected container missing payload.kdnab', stage='envelope')
    if methods.get('payload.kdnab') != 0:
        _fail('PROTECTION_ENVELOPE_INVALID', 'Encrypted payload.kdnab must use STORED method=0', stage='envelope')


def _normalize_password(password):
    if password is None:
        _fail(
            'PROTECTION_CREDENTIAL_REQUIRED',
            'A password is required to unlock this protected KDNA container',
            stage='credential',
        )
    if type(password) is str:
        if not password:
            _fail('PROTECTION_INPUT_INVALID', 'Password must be non-empty', stage='input')
        try:
            raw = password.encode('utf-8')
        except UnicodeEncodeError:
            _fail('PROTECTION_INPUT_INVALID', 'Password must be well-formed UTF-8', stage='input')
        if len(raw) > MAX_PASSWORD_BYTES:
            _fail('PROTECTION_INPUT_INVALID', 'Password exceeds 1 MiB limit', stage='input')
        return bytearray(raw)
    if type(password) in (bytes, bytearray, memoryview):
        raw = bytes(password)
        if not raw or len(raw) > MAX_PASSWORD_BYTES:
            _fail('PROTECTION_INPUT_INVALID', 'Password bytes must be non-empty and <= 1 MiB', stage='input')
        try:
            raw.decode('utf-8')
        except UnicodeDecodeError:
            _fail('PROTECTION_INPUT_INVALID', 'Password bytes must be valid UTF-8', stage='input')
        return bytearray(raw)
    _fail('PROTECTION_INPUT_INVALID', 'Password must be a str or bytes-like object', stage='input')


def _validate_unlocked_payload(manifest, payload):
    if type(payload) is not dict:
        _fail('READ_CORE_INVALID', 'Decrypted payload must be an object', stage='payload')
    asset = payload.get('asset')
    if (
        type(asset) is not dict
        or asset.get('asset_id') != manifest.get('asset_id')
        or asset.get('asset_version') != manifest.get('version')
        or asset.get('judgment_version') != manifest.get('judgment_version')
    ):
        _fail('READ_CORE_INVALID', 'Decrypted payload identity disagrees with manifest', stage='payload')

    judgments = payload.get('judgments')
    if type(judgments) is not list or not judgments or any(type(j) is not dict for j in judgments):
        _fail('READ_CORE_INVALID', 'Decrypted payload missing valid judgments list', stage='payload')

    seen_ids = set()
    for idx, j in enumerate(judgments):
        jid = j.get('id')
        if not _is_nonempty_str(jid) or jid in seen_ids:
            _fail('READ_CORE_INVALID', f'Invalid or duplicate judgment id at judgments[{idx}]', stage='payload')
        seen_ids.add(jid)
        if 'extensions' in j:
            _check_extensions_list(j.get('extensions'), _SUPPORTED_JUDGMENT_CRITICAL_EXTENSIONS, f'judgments[{idx}].extensions')
        method = j.get('method')
        if type(method) is dict:
            _check_term_ref_extension(method.get('method'), f'judgments[{idx}].method.method')
            comps = method.get('components')
            if type(comps) is list:
                for c_idx, comp in enumerate(comps):
                    if type(comp) is dict:
                        _check_term_ref_extension(comp.get('method'), f'judgments[{idx}].method.components[{c_idx}].method')
                        if 'extensions' in comp:
                            _check_extensions_list(
                                comp.get('extensions'),
                                frozenset(),
                                f'judgments[{idx}].method.components[{c_idx}].extensions',
                            )

    if 'extensions' in payload:
        _check_extensions_list(payload.get('extensions'), _SUPPORTED_ASSET_CRITICAL_EXTENSIONS, 'payload.extensions')
    rels = payload.get('relationships')
    if type(rels) is list:
        for idx, rel in enumerate(rels):
            _check_relationship_term_extensions(rel, f'payload.relationships[{idx}]')


def unlock_protected_bytes(
    raw_bytes,
    *,
    password=None,
    slot_index=None,
    require_signature=False,
    expected_public_key=None,
    _session=None,
):
    """Unlock a protected Container 0.6.0 `kdna.envelope.aead/0.1.0` asset in memory.

    Uses only constant-time C/Rust cryptographic backends (`cryptography`, `hashlib.scrypt`,
    and optional `argon2-cffi` for `argon2id` slots). Zeroizes sensitive key buffers in `finally`.
    """
    if _session is None:
        fmt, obj = _open_bytes(
            raw_bytes,
            require_signature=require_signature,
            expected_public_key=expected_public_key,
        )
        if fmt != '0.6.0' or not obj.protected:
            _fail('PROTECTION_DECLARATION_INVALID', 'Container is not a protected 0.6.0 asset', stage='declaration')
        session = obj
    else:
        session = _session

    manifest = session.manifest
    _validate_protected_manifest(manifest, session.entries, session.methods)

    envelope_raw = decode_aead_envelope(session.entries['payload.kdnab'])
    parsed = validate_aead_envelope(envelope_raw)
    slots = parsed['slots']

    if slot_index is None:
        selected_idx = 0
    else:
        if type(slot_index) is not int or slot_index < 0 or slot_index >= len(slots):
            _fail(
                'PROTECTION_ENVELOPE_INVALID',
                f'slot_index {slot_index!r} is out of bounds for {len(slots)} key slot(s)',
                stage='envelope',
            )
        selected_idx = slot_index

    slot = slots[selected_idx]
    pw_buf = _normalize_password(password)
    salt_buf = bytearray(slot['salt'])
    kek_buf = None
    cek_buf = None
    plain_buf = None

    try:
        AESGCM, aes_key_unwrap, InvalidUnwrap, InvalidTag = _import_cryptography()

        if slot['kdf_profile'] == 'scrypt-sha256':
            try:
                kek_bytes = hashlib.scrypt(
                    bytes(pw_buf),
                    salt=bytes(salt_buf),
                    n=32768,
                    r=8,
                    p=1,
                    maxmem=64 * 1024 * 1024,
                    dklen=32,
                )
            except (ValueError, MemoryError, AttributeError) as exc:
                _fail('PROTECTION_KDF_UNAVAILABLE', f'scrypt-sha256 KDF failed: {exc}', stage='kdf')
        elif slot['kdf_profile'] == 'argon2id':
            hash_secret_raw, Argon2Type = _import_argon2()
            try:
                kek_bytes = hash_secret_raw(
                    secret=bytes(pw_buf),
                    salt=bytes(salt_buf),
                    time_cost=3,
                    memory_cost=65536,
                    parallelism=4,
                    hash_len=32,
                    type=Argon2Type.ID,
                )
            except Exception as exc:
                _fail('PROTECTION_KDF_UNAVAILABLE', f'argon2id KDF failed: {exc}', stage='kdf')
        else:
            _fail('PROTECTION_KDF_UNAVAILABLE', f"Unsupported KDF profile: {slot['kdf_profile']}", stage='kdf')

        kek_buf = bytearray(kek_bytes)
        try:
            cek_bytes = aes_key_unwrap(bytes(kek_buf), slot['wrapped_key'])
        except (InvalidUnwrap, ValueError):
            _fail('PROTECTION_AUTHENTICATION_FAILED', 'Key unwrap failed for selected slot', stage='authentication')
        if len(cek_bytes) != 32:
            _fail('PROTECTION_AUTHENTICATION_FAILED', 'Unwrapped CEK length is invalid', stage='authentication')
        cek_buf = bytearray(cek_bytes)

        aad = password_aad(manifest)
        try:
            decrypted = AESGCM(bytes(cek_buf)).decrypt(
                parsed['iv'],
                parsed['ciphertext'] + parsed['tag'],
                aad,
            )
        except (InvalidTag, ValueError):
            _fail('PROTECTION_AUTHENTICATION_FAILED', 'AEAD authentication failed', stage='authentication')

        plain_buf = bytearray(decrypted)
        try:
            payload = decode_cbor(plain_buf, max_bytes=SECTION_LIMITS['total'])
        except Rejection as exc:
            _fail(exc.reason, 'Malformed CBOR in decrypted payload', stage='payload')

        _validate_unlocked_payload(manifest, payload)
        plaintext_digest = 'sha256:' + hashlib.sha256(plain_buf).hexdigest()

        digests = {'A': session.digest_A, 'C': session.digest_C}
        if session.digest_E is not None:
            digests['E'] = session.digest_E

        return {
            'manifest': manifest,
            'payload': payload,
            'digests': digests,
            'signature_verification': session.signature_verification,
            'slot_selection': {
                'slot_index': selected_idx,
                'slot': slot['slot'],
                'kdf_profile': slot['kdf_profile'],
            },
            'plaintext_digest': plaintext_digest,
        }
    finally:
        _zeroize(pw_buf)
        _zeroize(salt_buf)
        _zeroize(kek_buf)
        _zeroize(cek_buf)
        _zeroize(plain_buf)


__all__ = [
    'AEAD_PROFILE',
    'AEAD_PROFILE_VERSION',
    'KdnaCryptoDependencyError',
    'decode_aead_envelope',
    'decode_base64_strict',
    'password_aad',
    'unlock_protected_bytes',
    'validate_aead_envelope',
]
