'use strict';
// Internal browser byte ownership primitive; admission and permissions stay separate.
const bytePrototype = Uint8Array.prototype;
const typedPrototype = Object.getPrototypeOf(bytePrototype);
const getter = key => Object.getOwnPropertyDescriptor(typedPrototype, key).get;
const tag = getter(Symbol.toStringTag);
const lengthOf = getter('length');
const byteLengthOf = getter('byteLength');
const offsetOf = getter('byteOffset');
const bufferOf = getter('buffer');
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const resizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;
const setBytes = bytePrototype.set;
const MAX_CONTAINER_BYTES = 25 * 1024 * 1024;
const inspectOpts = { maxArrayLength: 0, breakLength: Infinity, compact: true, getters: false, showHidden: false, customInspect: false, depth: 0 };
const nodeInspect = (() => {
  try {
    return typeof process === 'object' ? process?.getBuiltinModule?.('util')?.inspect ?? null : null;
  } catch {
    return null;
  }
})();
const u8CleanParts = (() => {
  if (!nodeInspect) return null;
  try {
    const p = nodeInspect(new Uint8Array(4097), inspectOpts).split('4097');
    return p.length === 3 ? p : null;
  } catch {
    return null;
  }
})();
function hasCleanIndexedKeys(value, length) {
  if (u8CleanParts && length > 4096) {
    try {
      if (nodeInspect(value, inspectOpts) === u8CleanParts[0] + length + u8CleanParts[1] + length + u8CleanParts[2]) {
        return true;
      }
    } catch {
      // Fall through to Object.keys check cleanly.
    }
  }
  const names = Object.keys(value);
  if (names.length !== length) return false;
  for (let i = 0; i < names.length; i++) if (names[i] !== String(i)) return false;
  return true;
}
function invalid() {
  const error = new Error('READ_INPUT_INVALID');
  error.code = 'READ_INPUT_INVALID';
  throw error;
}
function need(condition) { if (!condition) invalid(); }
function ownBytes(value) {
  // The borrowed getter uses internal slots. It cannot enter a Proxy or a shadow getter.
  let tagValue;
  try { tagValue = tag.call(value); } catch { invalid(); }
  need(tagValue === 'Uint8Array');
  // Reflection is safe only after the internal-slot check has rejected every Proxy.
  need(Object.getPrototypeOf(value) === bytePrototype);
  const length = lengthOf.call(value);
  const byteLength = byteLengthOf.call(value);
  const offset = offsetOf.call(value);
  const buffer = bufferOf.call(value);
  need(Number.isSafeInteger(length) && length === byteLength && length <= MAX_CONTAINER_BYTES);
  // The ArrayBuffer intrinsic rejects SharedArrayBuffer without reading its properties.
  try { arrayBufferLength.call(buffer); } catch { invalid(); }
  need(!resizable || !resizable.call(buffer));
  // Zero-length detached views need this check as well as the length getters.
  try { new Uint8Array(buffer, offset, 0); } catch { invalid(); }
  need(Object.getOwnPropertySymbols(value).length === 0);
  // Enumerating keys does not read values or accessors. Non-enumerable decorations are ignored.
  need(hasCleanIndexedKeys(value, length));
  const owned = new Uint8Array(length);
  setBytes.call(owned, value);
  return owned;
}
module.exports = { ownBytes };
