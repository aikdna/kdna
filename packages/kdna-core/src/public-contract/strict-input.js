'use strict';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_DEPTH = 64;
// Limit authored payloads to the declared entry-byte bound.
// Charge canonical JSON bytes once per distinct object in the derived graph.
// Depth, string, property, scalar and array checks remain independent.





















const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
// Fixed graph-byte limit; the production bound is independent of environment variables.





const MAX_GRAPH_BYTES = 256 * 1024 * 1024;
const MAX_STRING_BYTES = 1024 * 1024;
const MAX_ARRAY_LENGTH = 100000;

function reject(reason = 'READ_INPUT_INVALID', diagnostic = null) {
  if (typeof process === 'object' && process !== null && process.env?.CX_TRACE_REJECT) console.error('DEBUG_REJECT ' + reason + ' :: ' + new Error().stack.split('\n').slice(1, 7).join(' | '));
  throw Object.assign(new Error(reason), { reason, diagnostic });
}

// Canonical-JSON byte cost of one scalar. Byte equality with canonicalJson() is a hard
// requirement elsewhere in this package, so the meter uses the same serialization.
function scalarBytes(value) {
  if (value === null || value === true) return 4;
  if (value === false) return 5;
  if (typeof value === 'number') return String(value).length;
  if (typeof value === 'string') {
    let bytes = 2;
    for (let i = 0; i < value.length; i++) {
      const n = value.charCodeAt(i);
      if (n === 0x22 || n === 0x5c || n === 0x08 || n === 0x09 || n === 0x0a || n === 0x0c || n === 0x0d) bytes += 2;
      else if (n < 0x20) bytes += 6;
      else if (n < 0x80) bytes += 1;
      else if (n < 0x800) bytes += 2;
      else if (n >= 0xd800 && n <= 0xdbff) { i++; bytes += 4; }
      else bytes += 3;
    }
    return bytes;
  }
  return encoder.encode(JSON.stringify(value)).length;
}

function scalarString(value, maximum = MAX_STRING_BYTES, controls = true) {
  if (typeof value !== 'string') return false;
  if (controls && typeof value.isWellFormed === 'function') {
    if (!value.isWellFormed()) return false;
    if (value.length * 3 <= maximum) return true;
    if (typeof Buffer === 'function') return Buffer.byteLength(value, 'utf8') <= maximum;
  }
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const n = value.charCodeAt(i);
    if (n >= 0xd800 && n <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      bytes += 4;
    } else {
      if (n >= 0xdc00 && n <= 0xdfff) return false;
      if (!controls && (n <= 0x1f || (n >= 0x7f && n <= 0x9f))) return false;
      bytes += n < 0x80 ? 1 : n < 0x800 ? 2 : 3;
    }
  }
  return bytes <= maximum;
}

function identifier(value) {
  return typeof value === 'string' && value.length > 0 && scalarString(value, 256, false);
}

function entryName(value) {
  return typeof value === 'string' && value.length > 0 && scalarString(value, 4096, false)
    && !value.includes('\\') && !value.startsWith('/') && !/^[A-Za-z]:/.test(value)
    && value.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

function uint(value) { return Number.isSafeInteger(value) && value >= 0; }
function utf8(value) { if (!scalarString(value)) reject(); return encoder.encode(value); }
function compareUtf8(left, right) {
  if (left === right) return 0;
  const min = Math.min(left.length, right.length);
  let i = 0;
  for (; i < min; i++) {
    const ca = left.charCodeAt(i), cb = right.charCodeAt(i);
    if (ca === cb) { if (ca >= 0xd800) break; continue; }
    if (ca < 0xd800 && cb < 0xd800) return ca - cb;
    break;
  }
  if (i === min) return left.length - right.length;
  const a = encoder.encode(left), b = encoder.encode(right);
  for (let j = 0; j < Math.min(a.length, b.length); j++) if (a[j] !== b[j]) return a[j] - b[j];
  return a.length - b.length;
}

const JSON_NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

// Parse tokens before JSON.parse can discard duplicate-key evidence.
function parseJson(input) {
  const fromBytes = typeof input !== 'string';
  let text;
  if (fromBytes) {
    if (input && typeof input.byteLength === 'number' && input.byteLength > MAX_PAYLOAD_BYTES) reject();
    text = decoder.decode(input);
    if ((!input || typeof input.byteLength !== 'number') && encoder.encode(text).length > MAX_PAYLOAD_BYTES) reject();
  } else {
    text = input;
    if (encoder.encode(text).length > MAX_PAYLOAD_BYTES) reject();
  }
  let position = 0;
  // JSON whitespace is exactly space, tab, LF, and CR. This is a character
  // membership test, not a control-character regex.
  function whitespace() {
    while (position < text.length) {
      const c = text.charCodeAt(position);
      if (c === 32 || c === 9 || c === 10 || c === 13) position++;
      else break;
    }
  }
  function string() {
    const start = position++;
    let hasEscape = false;
    for (;;) {
      if (position >= text.length) reject();
      const code = text.charCodeAt(position++);
      if (code === 34) break;
      if (code === 92) { hasEscape = true; position++; }
      else if (code < 32) reject();
    }
    if (!hasEscape) {
      const value = text.slice(start + 1, position - 1);
      if (fromBytes) {
        if (value.length * 3 > MAX_STRING_BYTES) {
          const byteLen = typeof Buffer === 'function' ? Buffer.byteLength(value, 'utf8') : encoder.encode(value).length;
          if (byteLen > MAX_STRING_BYTES) reject();
        }
      } else if (!scalarString(value)) {
        reject();
      }
      return value;
    }
    const value = JSON.parse(text.slice(start, position));
    if (!scalarString(value)) reject();
    return value;
  }
  function value(depth) {
    if (depth > MAX_DEPTH) reject();
    whitespace();
    const ch = text[position];
    if (ch === '"') return string();
    if (ch === '{') {
      position++; whitespace();
      const object = {}, seen = new Set();
      if (text[position] === '}') { position++; return object; }
      for (;;) {
        whitespace(); if (text[position] !== '"') reject();
        const key = string(); if (seen.has(key)) reject(); seen.add(key);
        whitespace(); if (text[position++] !== ':') reject();
        const propVal = value(depth + 1);
        if (key === '__proto__') Object.defineProperty(object, key, { value: propVal, enumerable: true, writable: true, configurable: true });
        else object[key] = propVal;
        whitespace(); const end = text[position++];
        if (end === '}') return object;
        if (end !== ',') reject();
      }
    }
    if (ch === '[') {
      position++; whitespace(); const array = [];
      if (text[position] === ']') { position++; return array; }
      for (;;) {
        if (array.length >= MAX_ARRAY_LENGTH) reject();
        array.push(value(depth + 1)); whitespace(); const end = text[position++];
        if (end === ']') return array;
        if (end !== ',') reject();
      }
    }
    if (ch === 't' && text.startsWith('true', position)) { position += 4; return true; }
    if (ch === 'f' && text.startsWith('false', position)) { position += 5; return false; }
    if (ch === 'n' && text.startsWith('null', position)) { position += 4; return null; }
    JSON_NUMBER_RE.lastIndex = position;
    const token = JSON_NUMBER_RE.exec(text);
    if (!token) reject();
    position += token[0].length; const number = Number(token[0]);
    if (!Number.isFinite(number)) reject(); return number;
  }
  const result = value(0); whitespace(); if (position !== text.length) reject(); return result;
}

function copyJson(input) {
  const seen = new Set(); let bytes = 0;
  const charge = cost => { bytes += cost; if (bytes > MAX_GRAPH_BYTES) reject(); };
  function copy(value, depth) {
    if (depth > MAX_DEPTH) reject();
    if (value === null || typeof value === 'boolean') { charge(scalarBytes(value)); return value; }
    if (typeof value === 'number') { if (!Number.isFinite(value)) reject(); charge(scalarBytes(value)); return value; }
    if (typeof value === 'string') { if (!scalarString(value)) reject(); charge(scalarBytes(value)); return value; }
    if (typeof value !== 'object' || seen.has(value)) reject();
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) reject();
    if (Object.getOwnPropertySymbols(value).length) reject();
    seen.add(value); const result = Array.isArray(value) ? [] : {};
    const isArr = Array.isArray(value);
    if (isArr && value.length > MAX_ARRAY_LENGTH) reject();
    charge(2);
    const keys = Object.keys(value);
    if (isArr) {
      if (keys.length !== value.length) reject();
      for (let i = 0; i < value.length; i++) {
        if (keys[i] !== String(i)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, i);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        if (i) charge(1);
        result.push(copy(descriptor.value, depth + 1));
      }
    } else {
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!scalarString(key)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        charge((i ? 1 : 0) + scalarBytes(key) + 1);
        const copied = copy(descriptor.value, depth + 1);
        if (key === '__proto__') Object.defineProperty(result, key, { value: copied, enumerable: true, writable: true, configurable: true });
        else result[key] = copied;
      }
    }
    seen.delete(value); return result;
  }
  return copy(input, 0);
}

// Strict check of a JSON-domain graph WITHOUT materialising a second graph. Same predicates
// as copyJson: depth, path-based cycle rule (shared siblings stay legal), plain prototypes,
// data-only properties, no symbols, finite numbers, string caps, canonical array shape.
// Used by the admission boundary so the snapshot can be frozen in place instead of copied.
const verifiedFrozen = new WeakMap();

function assertStrictJson(input) {
  // `active` is the path-based cycle rule (identical to copyJson: shared siblings are legal,
  // a genuine cycle is refused). Completed subtree heights preserve depth checks on every
  // alias path while charging each distinct object only once.
  const active = new Set(); const heights = new Map(); let bytes = 0;
  function chargeVerifiedSubtree(node) {
    if (heights.has(node)) return;
    const vf = verifiedFrozen.get(node);
    heights.set(node, vf.height);
    bytes += vf.ownBytes;
    if (bytes > MAX_GRAPH_BYTES) reject();
    if (vf.childObjects !== null) {
      for (let i = 0; i < vf.childObjects.length; i++) chargeVerifiedSubtree(vf.childObjects[i]);
    }
  }
  function check(value, depth) {
    if (depth > MAX_DEPTH) reject();
    if (value === null || typeof value === 'boolean') { bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'number') { if (!Number.isFinite(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'string') { if (!scalarString(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value !== 'object' || active.has(value)) reject();
    const vf = verifiedFrozen.get(value);
    if (vf !== undefined) {
      if (depth + vf.height > MAX_DEPTH) reject();
      chargeVerifiedSubtree(value);
      return vf.height;
    }
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) reject();
    if (Object.getOwnPropertySymbols(value).length) reject();
    if (heights.has(value)) {
      const height = heights.get(value);
      if (depth + height > MAX_DEPTH) reject();
      return height;
    }
    active.add(value);
    const isArr = Array.isArray(value);
    if (isArr && value.length > MAX_ARRAY_LENGTH) reject();
    const beforeBytes = bytes;
    bytes += 2;
    const keys = Object.keys(value);
    let height = 0, allChildrenFrozen = Object.isFrozen(value);
    const childObjects = allChildrenFrozen ? [] : null;
    let childBytes = 0;
    if (isArr) {
      if (keys.length !== value.length) reject();
      for (let i = 0; i < value.length; i++) {
        if (keys[i] !== String(i)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, i);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        if (i) { bytes += 1; if (bytes > MAX_GRAPH_BYTES) reject(); }
        const dv = descriptor.value;
        const b0 = bytes;
        const h = 1 + check(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') {
          childBytes += bytes - b0;
          if (allChildrenFrozen) { if (verifiedFrozen.has(dv)) childObjects.push(dv); else allChildrenFrozen = false; }
        }
        if (h > height) height = h;
      }
    } else {
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!scalarString(key)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        bytes += (i ? 1 : 0) + scalarBytes(key) + 1;
        if (bytes > MAX_GRAPH_BYTES) reject();
        const dv = descriptor.value;
        const b0 = bytes;
        const h = 1 + check(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') {
          childBytes += bytes - b0;
          if (allChildrenFrozen) { if (verifiedFrozen.has(dv)) childObjects.push(dv); else allChildrenFrozen = false; }
        }
        if (h > height) height = h;
      }
    }
    active.delete(value);
    heights.set(value, height);
    if (allChildrenFrozen) verifiedFrozen.set(value, { height, ownBytes: (bytes - beforeBytes) - childBytes, childObjects });
    return height;
  }
  check(input, 0);
  if (bytes > MAX_GRAPH_BYTES) reject();
  return input;
}

function canonicalJson(input) {
  // Canonicalization uses the uncached encoder.
  // Values may be freshly constructed and mutable.
  // Validation and encoding operate on the supplied strict JSON value.
  // Object identity does not replace canonical byte encoding.
  return canonicalJsonUncached(input);
}
function canonicalJsonUncached(input) {
  // Validate with the same predicates without materialising a second
  // graph (assertStrictJson documents that it applies the same checks as copyJson). The clone
  // Encoding uses the validated supplied value; it preserves the strict JSON rules
  // and introduces no additional normalization.
  assertStrictJson(input);
  const value = input;
  // The encoder builds one canonical string through a shared chunk array.
  // concatenation (`v.map(encode).join(',')` / `Object.keys(v).sort().map(...)`), so every scalar paid
  // its own JSON.stringify and every parent a fresh join. It now pushes into one shared chunk array
  // and joins once, and object keys are encoded once per key. Output is byte-identical: the same
  // JSON.stringify is still the only string encoder, the same key order (sort) is kept, and the same
  // separators/quoting are emitted.
  const chunks = [];
  const keyCache = new Map();
  function encode(v) {
    if (Array.isArray(v)) {
      chunks.push('[');
      for (let i = 0; i < v.length; i++) { if (i) chunks.push(','); encode(v[i]); }
      chunks.push(']');
      return;
    }
    if (v && typeof v === 'object') {
      chunks.push('{');
      const keys = Object.keys(v).sort();
      for (let i = 0; i < keys.length; i++) {
        if (i) chunks.push(',');
        const k = keys[i];
        chunks.push(keyCache.get(k) ?? keyCache.set(k, JSON.stringify(k)).get(k), ':');
        encode(v[k]);
      }
      chunks.push('}');
      return;
    }
    chunks.push(JSON.stringify(v));
  }
  encode(value);
  const text = chunks.join('');
  return text;
}

if (typeof process === 'object' && process !== null && process.env?.KDNA_CJ_COUNT) {
  process.on('exit', () => {
    const g = globalThis.__KDNA_CJ__;
    if (g) process.stderr.write('KDNA_CJ_COUNT calls=' + g.calls + ' distinct_frozen_objects=' + g.distinct + ' frozen_calls=' + g.frozen + ' nonfrozen_calls=' + g.unfrozen + ' cache_hits=' + g.hits + ' cache_misses=' + g.misses + ' bytes=' + g.bytes + ' at_utc=' + new Date().toISOString() + '\n');
  });
}

function isVerifiedFrozen(value) {
  return verifiedFrozen.has(value);
}

function verifiedFrozenHeight(value) {
  return verifiedFrozen.get(value)?.height ?? -1;
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

function validTimestamp(value) {
  if(typeof value!=='string')return false;
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/.exec(value);
  if(!m)return false;
  const [year,month,day,hour,minute,second]=m.slice(1).map(Number);
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  return month>=1&&month<=12&&day>=1&&day<=days[month-1]&&hour<=23&&minute<=59&&second<=59;
}

function freezeVerified(input) {
  const active = new Set(); const heights = new Map(); let bytes = 0;
  function chargeVerifiedSubtree(node) {
    if (heights.has(node)) return;
    const vf = verifiedFrozen.get(node);
    heights.set(node, vf.height);
    bytes += vf.ownBytes;
    if (bytes > MAX_GRAPH_BYTES) reject();
    if (vf.childObjects !== null) {
      for (let i = 0; i < vf.childObjects.length; i++) chargeVerifiedSubtree(vf.childObjects[i]);
    }
  }
  function walk(value, depth) {
    if (depth > MAX_DEPTH) reject();
    if (value === null || typeof value === 'boolean') { bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'number') { if (!Number.isFinite(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'string') { if (!scalarString(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value !== 'object' || active.has(value)) reject();
    const vf = verifiedFrozen.get(value);
    if (vf !== undefined) {
      if (depth + vf.height > MAX_DEPTH) reject();
      chargeVerifiedSubtree(value);
      return vf.height;
    }
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) reject();
    if (Object.getOwnPropertySymbols(value).length) reject();
    if (heights.has(value)) {
      const height = heights.get(value);
      if (depth + height > MAX_DEPTH) reject();
      return height;
    }
    active.add(value);
    const isArr = Array.isArray(value);
    if (isArr && value.length > MAX_ARRAY_LENGTH) reject();
    const beforeBytes = bytes;
    bytes += 2;
    const keys = Object.keys(value);
    let height = 0, childBytes = 0;
    let childObjects = null;
    if (isArr) {
      if (keys.length !== value.length) reject();
      for (let i = 0; i < value.length; i++) {
        if (keys[i] !== String(i)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, i);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        if (i) { bytes += 1; if (bytes > MAX_GRAPH_BYTES) reject(); }
        const dv = descriptor.value;
        const b0 = bytes;
        const h = 1 + walk(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') { childBytes += bytes - b0; (childObjects ??= []).push(dv); }
        if (h > height) height = h;
      }
    } else {
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!scalarString(key)) reject();
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !Object.hasOwn(descriptor, 'value')) reject();
        bytes += (i ? 1 : 0) + scalarBytes(key) + 1;
        if (bytes > MAX_GRAPH_BYTES) reject();
        const dv = descriptor.value;
        const b0 = bytes;
        const h = 1 + walk(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') { childBytes += bytes - b0; (childObjects ??= []).push(dv); }
        if (h > height) height = h;
      }
    }
    active.delete(value);
    Object.freeze(value);
    heights.set(value, height);
    verifiedFrozen.set(value, { height, ownBytes: (bytes - beforeBytes) - childBytes, childObjects });
    return height;
  }
  walk(input, 0);
  if (bytes > MAX_GRAPH_BYTES) reject();
  return input;
}

// Fast-path freeze/verify strictly for freshly JSON.parse()'d internal graphs
// that have never been exposed to untrusted JS code (so getters/proxies/symbols/
// sparse arrays cannot exist). Preserves identical depth, array-length, string,
// finiteness, graph-byte, Object.freeze, and verifiedFrozen metadata invariants.
function freezeVerifiedParsedJson(input) {
  const active = new Set(); const heights = new Map(); let bytes = 0;
  function chargeVerifiedSubtree(node) {
    if (heights.has(node)) return;
    const vf = verifiedFrozen.get(node);
    heights.set(node, vf.height);
    bytes += vf.ownBytes;
    if (bytes > MAX_GRAPH_BYTES) reject();
    if (vf.childObjects !== null) {
      for (let i = 0; i < vf.childObjects.length; i++) chargeVerifiedSubtree(vf.childObjects[i]);
    }
  }
  function walk(value, depth) {
    if (depth > MAX_DEPTH) reject();
    if (value === null || typeof value === 'boolean') { bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'number') { if (!Number.isFinite(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value === 'string') { if (!scalarString(value)) reject(); bytes += scalarBytes(value); if (bytes > MAX_GRAPH_BYTES) reject(); return 0; }
    if (typeof value !== 'object' || active.has(value)) reject();
    const vf = verifiedFrozen.get(value);
    if (vf !== undefined) {
      if (depth + vf.height > MAX_DEPTH) reject();
      chargeVerifiedSubtree(value);
      return vf.height;
    }
    const isArr = Array.isArray(value);
    if (!isArr) {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) reject();
    }
    if (heights.has(value)) {
      const height = heights.get(value);
      if (depth + height > MAX_DEPTH) reject();
      return height;
    }
    active.add(value);
    if (isArr && value.length > MAX_ARRAY_LENGTH) reject();
    const beforeBytes = bytes;
    bytes += 2;
    let height = 0, childBytes = 0;
    let childObjects = null;
    if (isArr) {
      const len = value.length;
      for (let i = 0; i < len; i++) {
        if (i) { bytes += 1; if (bytes > MAX_GRAPH_BYTES) reject(); }
        const dv = value[i];
        const b0 = bytes;
        const h = 1 + walk(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') { childBytes += bytes - b0; (childObjects ??= []).push(dv); }
        if (h > height) height = h;
      }
    } else {
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!scalarString(key)) reject();
        bytes += (i ? 1 : 0) + scalarBytes(key) + 1;
        if (bytes > MAX_GRAPH_BYTES) reject();
        const dv = value[key];
        const b0 = bytes;
        const h = 1 + walk(dv, depth + 1);
        if (dv !== null && typeof dv === 'object') { childBytes += bytes - b0; (childObjects ??= []).push(dv); }
        if (h > height) height = h;
      }
    }
    active.delete(value);
    Object.freeze(value);
    heights.set(value, height);
    verifiedFrozen.set(value, { height, ownBytes: (bytes - beforeBytes) - childBytes, childObjects });
    return height;
  }
  walk(input, 0);
  if (bytes > MAX_GRAPH_BYTES) reject();
  return input;
}

module.exports = { reject, scalarString, identifier, entryName, uint, utf8, compareUtf8, parseJson, copyJson, assertStrictJson, canonicalJson, freeze, freezeVerified, freezeVerifiedParsedJson, isVerifiedFrozen, verifiedFrozenHeight, validTimestamp, MAX_PAYLOAD_BYTES, MAX_GRAPH_BYTES, MAX_DEPTH, MAX_STRING_BYTES, MAX_ARRAY_LENGTH };
