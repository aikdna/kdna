'use strict';

const { deflateRaw } = require('pako/lib/deflate.js');
const { crc32, LIMITS } = require('./section-container.js');
const { reject } = require('./strict-input.js');
const B = require('./bytes.js');

function resolveContainerCompression(options = {}) {
  if (options === undefined || options === null) return { compression: 'none', deflateNonSection: false, level: 6 };
  if (typeof options !== 'object' || Array.isArray(options)) reject('READ_INPUT_INVALID');
  const compression = options.compression ?? 'none';
  if (!['none', 'rfc0024-tier0', 'rfc0024-tier1'].includes(compression)) reject('READ_INPUT_INVALID');
  const deflateNonSection =
    options.deflateNonSection === true || compression === 'rfc0024-tier0' || compression === 'rfc0024-tier1';
  if (options.deflateNonSection !== undefined && typeof options.deflateNonSection !== 'boolean') {
    reject('READ_INPUT_INVALID');
  }
  const level = options.deflateLevel ?? 6;
  if (!Number.isInteger(level) || level < 1 || level > 9) reject('READ_INPUT_INVALID');
  return { compression, deflateNonSection, level };
}

function encodeContainerBytes(members, options = {}) {
  if (!Array.isArray(members) || members.length === 0 || members.length > LIMITS.entries) {
    reject('READ_CORE_INVALID');
  }
  const { compression, deflateNonSection, level } = resolveContainerCompression(options);
  const containerLimit = compression === 'rfc0024-tier1' ? LIMITS.compressedContainer : LIMITS.container;
  const parts = [];
  const centralParts = [];
  let offset = 0;
  let total = 0;

  for (const row of members) {
    const { name, mode, bytes } = row;
    if (!(bytes instanceof Uint8Array) || bytes.length > LIMITS.entry || (total += bytes.length) > LIMITS.total) {
      reject('READ_CORE_INVALID');
    }
    let method = 0;
    let stored = bytes;
    const eligibleForDeflate =
      deflateNonSection &&
      name !== 'mimetype' &&
      name !== 'payload.kdnab' &&
      !name.startsWith('sections/');
    if (eligibleForDeflate && bytes.length > 0) {
      const deflated = deflateRaw(bytes, { level });
      if (deflated.length > 0 && deflated.length < bytes.length && bytes.length / deflated.length <= LIMITS.ratio) {
        method = 8;
        stored = deflated;
      }
    }
    const nameBytes = B.utf8(name);
    const crc = crc32(bytes);
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, stored.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);

    const central = new Uint8Array(46);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x0314, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, stored.length, true);
    cv.setUint32(24, bytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(38, (mode * 65536) >>> 0, true);
    cv.setUint32(42, offset, true);

    parts.push(local, nameBytes, stored);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + stored.length;
  }

  const centralAll = B.concat(centralParts);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, members.length, true);
  ev.setUint16(10, members.length, true);
  ev.setUint32(12, centralAll.length, true);
  ev.setUint32(16, offset, true);

  if (offset + centralAll.length + end.length > containerLimit) {
    reject('READ_CORE_INVALID');
  }
  return B.concat([...parts, centralAll, end]);
}

function encodeStoredBytes(members, options) {
  return encodeContainerBytes(members, options);
}

module.exports = { encodeStoredBytes, encodeContainerBytes };
