"""Strict JSON-domain values and RFC 8785 serialization for the pinned contract."""
import json
import math
import re


class Rejection(Exception):
    def __init__(self, reason='READ_CORE_INVALID'):
        self.reason = reason
        super().__init__(reason)


def reject(reason='READ_CORE_INVALID'):
    raise Rejection(reason)


def scalar(value, maximum=1048576, controls=True):
    if type(value) is not str:
        return False
    try:
        if len(value.encode('utf-8')) > maximum:
            return False
    except UnicodeEncodeError:
        return False
    return controls or all(ord(c) > 31 and not 127 <= ord(c) <= 159 for c in value)


def identifier(value):
    return type(value) is str and bool(value) and scalar(value, 256, False)


def entry_name(value):
    return (type(value) is str and bool(value) and scalar(value, 4096, False)
            and '\\' not in value and not value.startswith('/')
            and not re.match(r'^[A-Za-z]:', value)
            and all(s not in ('', '.', '..') for s in value.split('/')))


def uint(value):
    return type(value) in (int, float) and math.isfinite(value) and value == int(value) and 0 <= value <= 9007199254740991


def copy_json(value):
    seen = set()

    def copy(x, depth):
        if depth > 64:
            reject('READ_INPUT_INVALID')
        if x is None or type(x) is bool:
            return x
        if type(x) in (int, float):
            try:
                n = float(x)
            except (ValueError, OverflowError):
                reject('READ_INPUT_INVALID')
            if not math.isfinite(n):
                reject('READ_INPUT_INVALID')
            return n
        if type(x) is str:
            if not scalar(x):
                reject('READ_INPUT_INVALID')
            return x
        if type(x) not in (dict, list) or id(x) in seen:
            reject('READ_INPUT_INVALID')
        seen.add(id(x))
        if type(x) is list:
            if len(x) > 10000:
                reject('READ_INPUT_INVALID')
            result = [copy(v, depth + 1) for v in x]
        else:
            if any(not scalar(k) for k in x):
                reject('READ_INPUT_INVALID')
            result = {k: copy(v, depth + 1) for k, v in x.items()}
        seen.remove(id(x))
        return result
    return copy(value, 0)


def _parse_json_number(token):
    try:
        result = float(token)
    except (ValueError, OverflowError):
        reject('READ_INPUT_INVALID')
    if not math.isfinite(result):
        reject('READ_INPUT_INVALID')
    return result


def _parse_json_constant(_token):
    reject('READ_INPUT_INVALID')


def _parse_json_object_pairs(pairs):
    result = {}
    for key, val in pairs:
        if key in result:
            reject('READ_INPUT_INVALID')
        result[key] = val
    return result


def parse_json(value, *, max_array_items=10000):
    if type(value) in (bytes, bytearray):
        if len(value) > 16 * 1024 * 1024:
            reject('READ_INPUT_INVALID')
        try:
            text = value.decode('utf-8-sig')
        except UnicodeDecodeError:
            reject('READ_CORE_INVALID')
        text_utf8_len = len(value)
    elif type(value) is str:
        try:
            text_utf8_len = len(value.encode('utf-8'))
        except UnicodeEncodeError:
            reject('READ_INPUT_INVALID')
        if text_utf8_len > 16 * 1024 * 1024:
            reject('READ_INPUT_INVALID')
        text = value
    else:
        reject('READ_INPUT_INVALID')

    try:
        result = json.loads(
            text,
            object_pairs_hook=_parse_json_object_pairs,
            parse_float=_parse_json_number,
            parse_int=_parse_json_number,
            parse_constant=_parse_json_constant,
        )
    except json.JSONDecodeError as exc:
        if 'escape' in exc.msg.lower():
            reject('READ_CORE_INVALID')
        reject('READ_INPUT_INVALID')
    except (ValueError, RecursionError):
        reject('READ_INPUT_INVALID')

    # Raw UTF-8 input cannot contain lone surrogates unless decoded from \uXXXX escapes,
    # and no decoded string can exceed 1 MiB when the entire UTF-8 document is <= 1 MiB.
    need_str_check = text_utf8_len > 1048576 or ('\\u' in text)
    root_type = type(result)
    if root_type is str:
        if need_str_check and not scalar(result):
            reject('READ_INPUT_INVALID')
        return result
    if root_type not in (list, dict):
        return result

    stack = [(result, 0)]
    while stack:
        node, depth = stack.pop()
        if depth > 64:
            reject('READ_INPUT_INVALID')
        if type(node) is list:
            nlen = len(node)
            if nlen > max_array_items:
                reject('READ_INPUT_INVALID')
            if nlen:
                next_depth = depth + 1
                if next_depth > 64:
                    reject('READ_INPUT_INVALID')
                for item in node:
                    it = type(item)
                    if it is list or it is dict:
                        stack.append((item, next_depth))
                    elif need_str_check and it is str and not scalar(item):
                        reject('READ_INPUT_INVALID')
        else:
            if node:
                next_depth = depth + 1
                if next_depth > 64:
                    reject('READ_INPUT_INVALID')
                for k, v in node.items():
                    if need_str_check and not scalar(k):
                        reject('READ_INPUT_INVALID')
                    vt = type(v)
                    if vt is list or vt is dict:
                        stack.append((v, next_depth))
                    elif need_str_check and vt is str and not scalar(v):
                        reject('READ_INPUT_INVALID')
    return result


def number_text(value):
    n = float(value)
    if not math.isfinite(n):
        reject('READ_INPUT_INVALID')
    if n == 0:
        return '0'
    negative = n < 0
    s = repr(abs(n)).lower()
    mantissa, _, exponent = s.partition('e')
    exponent = int(exponent or '0')
    whole, _, fraction = mantissa.partition('.')
    digits = (whole + fraction).lstrip('0')
    point = len(whole) + exponent
    if whole == '0':
        zeros = len(fraction) - len(fraction.lstrip('0'))
        point = -zeros + exponent
    digits = digits.rstrip('0') or '0'
    if 0 < point <= 21:
        s = digits[:point] + ('.' + digits[point:] if point < len(digits) else '0' * (point - len(digits)))
    elif -6 < point <= 0:
        s = '0.' + '0' * (-point) + digits
    else:
        power = point - 1
        s = digits[0] + ('.' + digits[1:] if len(digits) > 1 else '') + 'e' + ('+' if power >= 0 else '-') + str(abs(power))
    return ('-' if negative else '') + s


def jcs(value):
    value = copy_json(value)
    def encode(x):
        if x is None:
            return 'null'
        if type(x) is bool:
            return 'true' if x else 'false'
        if type(x) in (int, float):
            return number_text(x)
        if type(x) is str:
            return json.dumps(x, ensure_ascii=False, separators=(',', ':'))
        if type(x) is list:
            return '[' + ','.join(encode(v) for v in x) + ']'
        return '{' + ','.join(encode(k) + ':' + encode(x[k]) for k in sorted(x, key=lambda s: s.encode('utf-16-be'))) + '}'
    return encode(value)
