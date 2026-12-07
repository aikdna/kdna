'use strict';

// Pure-JS FIPS 180-4 SHA-256 (zero node:*, zero @noble/* dependencies) so
// browser-targeted and sandboxed bundles carry zero Node or @noble imports.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function compressBlock(state, block, offset, w) {
  for (let i = 0; i < 16; i++) {
    const j = offset + (i << 2);
    w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
  }
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15];
    const s0 = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) >>> 0;
    const y = w[i - 2];
    const s1 = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) >>> 0;
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }

  let a = state[0],
    b = state[1],
    c = state[2],
    d = state[3],
    e = state[4],
    f = state[5],
    g = state[6],
    h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
    const ch = ((e & f) ^ (~e & g)) >>> 0;
    const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
    const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
    const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
    const temp2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

function createSha256() {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const buf = new Uint8Array(64);
  const w = new Uint32Array(64);
  let bufLen = 0;
  let totalBytes = 0;
  let finished = false;

  return {
    update(input) {
      if (finished) throw new Error('SHA-256 digest already finalized');
      const data = input instanceof Uint8Array ? input : new Uint8Array(input);
      let pos = 0;
      let len = data.length;
      totalBytes += len;

      if (bufLen > 0 && bufLen + len >= 64) {
        const take = 64 - bufLen;
        buf.set(data.subarray(0, take), bufLen);
        compressBlock(state, buf, 0, w);
        bufLen = 0;
        pos += take;
        len -= take;
      }
      while (len >= 64) {
        compressBlock(state, data, pos, w);
        pos += 64;
        len -= 64;
      }
      if (len > 0) {
        buf.set(data.subarray(pos, pos + len), bufLen);
        bufLen += len;
      }
      return this;
    },
    digest() {
      if (finished) throw new Error('SHA-256 digest already finalized');
      finished = true;
      buf[bufLen++] = 0x80;
      if (bufLen > 56) {
        buf.fill(0, bufLen, 64);
        compressBlock(state, buf, 0, w);
        bufLen = 0;
      }
      buf.fill(0, bufLen, 56);
      const hi = Math.floor(totalBytes / 0x20000000) >>> 0;
      const lo = (totalBytes << 3) >>> 0;
      const view = new DataView(buf.buffer);
      view.setUint32(56, hi, false);
      view.setUint32(60, lo, false);
      compressBlock(state, buf, 0, w);

      const out = new Uint8Array(32);
      const outView = new DataView(out.buffer);
      for (let i = 0; i < 8; i++) outView.setUint32(i << 2, state[i], false);
      return out;
    },
    digestHex() {
      const bytes = this.digest();
      let hex = '';
      for (let i = 0; i < 32; i++) hex += HEX[bytes[i]];
      return hex;
    },
  };
}

function sha256Bytes(bytes) {
  return createSha256().update(bytes).digest();
}

function sha256Hex(bytes) {
  return createSha256().update(bytes).digestHex();
}

module.exports = { createSha256, sha256Bytes, sha256Hex };
