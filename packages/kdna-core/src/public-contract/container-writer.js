'use strict';
const { deflateRawSync } = require('node:zlib');
const { crc32, LIMITS } = require('./container.js');
const { LIMITS: SECTION_LIMITS } = require('./section-container.js');
const { reject } = require('./strict-input.js');
// This encoder receives only the admitted predecessor's existing members.
// The parser and final Core admission remain the only container/semantic gate.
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

function encodeContainer(members, options = {}) {
  const { compression, deflateNonSection, level } = resolveContainerCompression(options);
  const totalLimit = compression === 'rfc0024-tier1' ? SECTION_LIMITS.total : LIMITS.total;
  const containerLimit = compression === 'rfc0024-tier1' ? SECTION_LIMITS.compressedContainer : LIMITS.container;
  const parts = [], centralParts = []; let offset = 0, total = 0;
  for (const { name, mode, bytes } of members) {
    if (bytes.length > LIMITS.entry || (total += bytes.length) > totalLimit) reject('READ_CORE_INVALID');
    let method = 0, stored = bytes;
    const eligibleForDeflate =
      deflateNonSection &&
      name !== 'mimetype' &&
      name !== 'payload.kdnab' &&
      !name.startsWith('sections/');
    if (eligibleForDeflate && bytes.length > 0) {
      const deflated = deflateRawSync(bytes, { level });
      if (deflated.length > 0 && deflated.length < bytes.length && bytes.length / deflated.length <= LIMITS.ratio) {
        method = 8;
        stored = deflated;
      }
    }
    const n = Buffer.from(name, 'utf8'), crc = crc32(bytes), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(stored.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(stored.length, 20); central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE((mode * 65536) >>> 0, 38); central.writeUInt32LE(offset, 42);
    parts.push(local, n, stored); centralParts.push(central, n); offset += local.length + n.length + stored.length;
  }
  const central = Buffer.concat(centralParts), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  if (offset + central.length + end.length > containerLimit) reject('READ_CORE_INVALID');
  return new Uint8Array(Buffer.concat([...parts, central, end]));
}

function encodeStored(members, options) {
  return encodeContainer(members, options);
}

module.exports = { encodeStored, encodeContainer };
