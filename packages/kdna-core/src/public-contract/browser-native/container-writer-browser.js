'use strict';

const { crc32, LIMITS } = require('./section-container.js');
const { reject } = require('./strict-input.js');
const B = require('./bytes.js');

function encodeStoredBytes(members) {
  if (!Array.isArray(members) || members.length === 0 || members.length > LIMITS.entries) {
    reject('READ_CORE_INVALID');
  }
  const parts = [];
  const centralParts = [];
  let offset = 0;
  let total = 0;

  for (const row of members) {
    const { name, mode, bytes } = row;
    if (!(bytes instanceof Uint8Array) || bytes.length > LIMITS.entry || (total += bytes.length) > LIMITS.total) {
      reject('READ_CORE_INVALID');
    }
    const nameBytes = B.utf8(name);
    const crc = crc32(bytes);
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, bytes.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);

    const central = new Uint8Array(46);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x0314, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, bytes.length, true);
    cv.setUint32(24, bytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(38, (mode * 65536) >>> 0, true);
    cv.setUint32(42, offset, true);

    parts.push(local, nameBytes, bytes);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + bytes.length;
  }

  const centralAll = B.concat(centralParts);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, members.length, true);
  ev.setUint16(10, members.length, true);
  ev.setUint32(12, centralAll.length, true);
  ev.setUint32(16, offset, true);

  if (offset + centralAll.length + end.length > LIMITS.container) {
    reject('READ_CORE_INVALID');
  }
  return B.concat([...parts, centralAll, end]);
}

module.exports = { encodeStoredBytes };
