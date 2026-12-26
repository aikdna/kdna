"""Strict, bounded pure-Python RFC 8949 CBOR decoder for KDNA 0.6.0 section frames.

Implements the deterministic JSON-domain CBOR subset used by KDNA:
- Definite-length unsigned/negative integers (representable exactly in binary64)
- Definite-length UTF-8 text strings (bounded to 1 MiB, scalar Unicode only)
- Definite-length arrays and maps (string keys, no duplicate keys, bounded length)
- Booleans, null, and finite IEEE 754 float16 / float32 / float64

Fail-closed rejections:
- Indefinite-length items (additional info 31) and reserved info (28..30)
- Byte strings (major type 2) and semantic tags (major type 6)
- Non-finite floats (NaN, Infinity, -Infinity)
- Excessive nesting depth (> 64) or trailing bytes after the root value
"""
import math
import struct
from .core._values import reject

MAX_FRAME_BYTES = 16 * 1024 * 1024
MAX_DEPTH = 64
MAX_STRING_BYTES = 1024 * 1024
MAX_COLLECTION_ITEMS = 100000
MAX_TOTAL_ITEMS = 1_000_000
MAX_SAFE_INT = 9007199254740991


def decode_cbor(data, max_bytes=MAX_FRAME_BYTES):
    """Decode a single CBOR-encoded frame into JSON-domain Python values."""
    if type(data) not in (bytes, bytearray, memoryview):
        reject('READ_CORE_INVALID')
    byte_len = data.nbytes if type(data) is memoryview else len(data)
    if byte_len == 0 or byte_len > max_bytes:
        reject('READ_CORE_INVALID')
    buf = bytes(data)

    offset = 0
    total_len = len(buf)
    items_decoded = 0

    def take(length):
        nonlocal offset
        if length < 0 or offset + length > total_len:
            reject('READ_CORE_INVALID')
        start = offset
        offset += length
        return buf[start:offset]

    def read_uint(info):
        if info < 24:
            return info
        if info == 24:
            return take(1)[0]
        if info == 25:
            return int.from_bytes(take(2), 'big')
        if info == 26:
            return int.from_bytes(take(4), 'big')
        if info == 27:
            return int.from_bytes(take(8), 'big')
        reject('READ_CORE_INVALID')

    def read_value(depth):
        nonlocal items_decoded
        if depth > MAX_DEPTH:
            reject('READ_CORE_INVALID')
        items_decoded += 1
        if items_decoded > MAX_TOTAL_ITEMS:
            reject('READ_CORE_INVALID')
        initial = take(1)[0]
        major = initial >> 5
        info = initial & 31

        if major in (0, 1):
            n = read_uint(info)
            result = n if major == 0 else -1 - n
            if abs(result) > MAX_SAFE_INT:
                reject('READ_CORE_INVALID')
            return result

        if major == 2:
            # Byte strings are disallowed in JSON-domain KDNA CBOR frames.
            reject('READ_CORE_INVALID')

        if major == 3:
            length = read_uint(info)
            if length > MAX_STRING_BYTES:
                reject('READ_CORE_INVALID')
            raw_text = take(length)
            try:
                return raw_text.decode('utf-8')
            except UnicodeDecodeError:
                reject('READ_CORE_INVALID')

        if major == 4:
            length = read_uint(info)
            if length > MAX_COLLECTION_ITEMS or length > total_len - offset:
                reject('READ_CORE_INVALID')
            return [read_value(depth + 1) for _ in range(length)]

        if major == 5:
            length = read_uint(info)
            if length > MAX_COLLECTION_ITEMS or (2 * length) > total_len - offset:
                reject('READ_CORE_INVALID')
            result = {}
            for _ in range(length):
                key = read_value(depth + 1)
                if type(key) is not str or key in result:
                    reject('READ_CORE_INVALID')
                result[key] = read_value(depth + 1)
            return result

        if major == 6:
            # Semantic tags are disallowed in strict KDNA CBOR frames.
            reject('READ_CORE_INVALID')

        if major == 7:
            if info == 20:
                return False
            if info == 21:
                return True
            if info == 22:
                return None
            if info == 25:
                val = struct.unpack('>e', take(2))[0]
            elif info == 26:
                val = struct.unpack('>f', take(4))[0]
            elif info == 27:
                val = struct.unpack('>d', take(8))[0]
            else:
                reject('READ_CORE_INVALID')
            if not math.isfinite(val):
                reject('READ_CORE_INVALID')
            return val

        reject('READ_CORE_INVALID')

    decoded = read_value(0)
    if offset != total_len:
        reject('READ_CORE_INVALID')
    return decoded
