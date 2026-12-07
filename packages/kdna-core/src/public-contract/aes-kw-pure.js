'use strict';

// Pure-JS FIPS 197 AES-256 block cipher + RFC 3394 AES-256-KW key wrap/unwrap.
// Zero node:* and zero external dependencies so browser/mobile host-crypto paths
// remain 100% self-contained and byte-identical to OpenSSL id-aes256-wrap.

function gmul(a, b) {
  let p = 0;
  let x = a & 0xff;
  let y = b & 0xff;
  for (let i = 0; i < 8; i++) {
    if (y & 1) p ^= x;
    const hi = x & 0x80;
    x = (x << 1) & 0xff;
    if (hi) x ^= 0x1b;
    y >>>= 1;
  }
  return p;
}

function gfInv(a) {
  if (a === 0) return 0;
  // a^254 in GF(2^8)
  let res = 1;
  let base = a & 0xff;
  let exp = 254;
  while (exp > 0) {
    if (exp & 1) res = gmul(res, base);
    base = gmul(base, base);
    exp >>>= 1;
  }
  return res;
}

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const inv = gfInv(i);
  const rot1 = ((inv << 1) | (inv >>> 7)) & 0xff;
  const rot2 = ((inv << 2) | (inv >>> 6)) & 0xff;
  const rot3 = ((inv << 3) | (inv >>> 5)) & 0xff;
  const rot4 = ((inv << 4) | (inv >>> 4)) & 0xff;
  const s = (inv ^ rot1 ^ rot2 ^ rot3 ^ rot4 ^ 0x63) & 0xff;
  SBOX[i] = s;
  INV_SBOX[s] = i;
}

const RCON = Uint8Array.of(0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40);

function xtime(a) {
  const hi = a & 0x80;
  const sh = (a << 1) & 0xff;
  return hi ? sh ^ 0x1b : sh;
}

function subWord(w) {
  return (
    ((SBOX[(w >>> 24) & 0xff] << 24) |
      (SBOX[(w >>> 16) & 0xff] << 16) |
      (SBOX[(w >>> 8) & 0xff] << 8) |
      SBOX[w & 0xff]) >>>
    0
  );
}

function rotWord(w) {
  return (((w << 8) | (w >>> 24)) >>> 0);
}

function expandKey256(key) {
  if (!(key instanceof Uint8Array) || key.length !== 32) {
    throw new TypeError('AES-256 requires a 32-byte Uint8Array key');
  }
  const w = new Uint32Array(60);
  for (let i = 0; i < 8; i++) {
    const o = i * 4;
    w[i] = ((key[o] << 24) | (key[o + 1] << 16) | (key[o + 2] << 8) | key[o + 3]) >>> 0;
  }
  for (let i = 8; i < 60; i++) {
    let temp = w[i - 1];
    if ((i & 7) === 0) {
      temp = (subWord(rotWord(temp)) ^ (RCON[i >>> 3] << 24)) >>> 0;
    } else if ((i & 7) === 4) {
      temp = subWord(temp);
    }
    w[i] = (w[i - 8] ^ temp) >>> 0;
  }
  const rk = new Uint8Array(240);
  for (let i = 0; i < 60; i++) {
    const word = w[i];
    const o = i * 4;
    rk[o] = (word >>> 24) & 0xff;
    rk[o + 1] = (word >>> 16) & 0xff;
    rk[o + 2] = (word >>> 8) & 0xff;
    rk[o + 3] = word & 0xff;
  }
  w.fill(0);
  return rk;
}

function aes256EncryptBlock(rk, block, out = new Uint8Array(16)) {
  const s = new Uint8Array(16);
  const t = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = block[i] ^ rk[i];

  for (let round = 1; round < 14; round++) {
    t[0] = SBOX[s[0]];
    t[4] = SBOX[s[4]];
    t[8] = SBOX[s[8]];
    t[12] = SBOX[s[12]];
    t[1] = SBOX[s[5]];
    t[5] = SBOX[s[9]];
    t[9] = SBOX[s[13]];
    t[13] = SBOX[s[1]];
    t[2] = SBOX[s[10]];
    t[6] = SBOX[s[14]];
    t[10] = SBOX[s[2]];
    t[14] = SBOX[s[6]];
    t[3] = SBOX[s[15]];
    t[7] = SBOX[s[3]];
    t[11] = SBOX[s[7]];
    t[15] = SBOX[s[11]];

    const rOff = round * 16;
    for (let c = 0; c < 4; c++) {
      const b = c * 4;
      const a0 = t[b];
      const a1 = t[b + 1];
      const a2 = t[b + 2];
      const a3 = t[b + 3];
      const all = a0 ^ a1 ^ a2 ^ a3;
      s[b] = a0 ^ all ^ xtime(a0 ^ a1) ^ rk[rOff + b];
      s[b + 1] = a1 ^ all ^ xtime(a1 ^ a2) ^ rk[rOff + b + 1];
      s[b + 2] = a2 ^ all ^ xtime(a2 ^ a3) ^ rk[rOff + b + 2];
      s[b + 3] = a3 ^ all ^ xtime(a3 ^ a0) ^ rk[rOff + b + 3];
    }
  }

  const fOff = 14 * 16;
  out[0] = SBOX[s[0]] ^ rk[fOff + 0];
  out[4] = SBOX[s[4]] ^ rk[fOff + 4];
  out[8] = SBOX[s[8]] ^ rk[fOff + 8];
  out[12] = SBOX[s[12]] ^ rk[fOff + 12];
  out[1] = SBOX[s[5]] ^ rk[fOff + 1];
  out[5] = SBOX[s[9]] ^ rk[fOff + 5];
  out[9] = SBOX[s[13]] ^ rk[fOff + 9];
  out[13] = SBOX[s[1]] ^ rk[fOff + 13];
  out[2] = SBOX[s[10]] ^ rk[fOff + 2];
  out[6] = SBOX[s[14]] ^ rk[fOff + 6];
  out[10] = SBOX[s[2]] ^ rk[fOff + 10];
  out[14] = SBOX[s[6]] ^ rk[fOff + 14];
  out[3] = SBOX[s[15]] ^ rk[fOff + 3];
  out[7] = SBOX[s[3]] ^ rk[fOff + 7];
  out[11] = SBOX[s[7]] ^ rk[fOff + 11];
  out[15] = SBOX[s[11]] ^ rk[fOff + 15];

  s.fill(0);
  t.fill(0);
  return out;
}

function aes256DecryptBlock(rk, block, out = new Uint8Array(16)) {
  const s = new Uint8Array(16);
  const t = new Uint8Array(16);
  const fOff = 14 * 16;
  for (let i = 0; i < 16; i++) s[i] = block[i] ^ rk[fOff + i];

  for (let round = 13; round >= 1; round--) {
    const rOff = round * 16;
    t[0] = INV_SBOX[s[0]] ^ rk[rOff + 0];
    t[4] = INV_SBOX[s[4]] ^ rk[rOff + 4];
    t[8] = INV_SBOX[s[8]] ^ rk[rOff + 8];
    t[12] = INV_SBOX[s[12]] ^ rk[rOff + 12];
    t[1] = INV_SBOX[s[13]] ^ rk[rOff + 1];
    t[5] = INV_SBOX[s[1]] ^ rk[rOff + 5];
    t[9] = INV_SBOX[s[5]] ^ rk[rOff + 9];
    t[13] = INV_SBOX[s[9]] ^ rk[rOff + 13];
    t[2] = INV_SBOX[s[10]] ^ rk[rOff + 2];
    t[6] = INV_SBOX[s[14]] ^ rk[rOff + 6];
    t[10] = INV_SBOX[s[2]] ^ rk[rOff + 10];
    t[14] = INV_SBOX[s[6]] ^ rk[rOff + 14];
    t[3] = INV_SBOX[s[7]] ^ rk[rOff + 3];
    t[7] = INV_SBOX[s[11]] ^ rk[rOff + 7];
    t[11] = INV_SBOX[s[15]] ^ rk[rOff + 11];
    t[15] = INV_SBOX[s[3]] ^ rk[rOff + 15];

    for (let c = 0; c < 4; c++) {
      const b = c * 4;
      const u0 = t[b];
      const u1 = t[b + 1];
      const u2 = t[b + 2];
      const u3 = t[b + 3];
      s[b] = gmul(u0, 0x0e) ^ gmul(u1, 0x0b) ^ gmul(u2, 0x0d) ^ gmul(u3, 0x09);
      s[b + 1] = gmul(u0, 0x09) ^ gmul(u1, 0x0e) ^ gmul(u2, 0x0b) ^ gmul(u3, 0x0d);
      s[b + 2] = gmul(u0, 0x0d) ^ gmul(u1, 0x09) ^ gmul(u2, 0x0e) ^ gmul(u3, 0x0b);
      s[b + 3] = gmul(u0, 0x0b) ^ gmul(u1, 0x0d) ^ gmul(u2, 0x09) ^ gmul(u3, 0x0e);
    }
  }

  out[0] = INV_SBOX[s[0]] ^ rk[0];
  out[4] = INV_SBOX[s[4]] ^ rk[4];
  out[8] = INV_SBOX[s[8]] ^ rk[8];
  out[12] = INV_SBOX[s[12]] ^ rk[12];
  out[1] = INV_SBOX[s[13]] ^ rk[1];
  out[5] = INV_SBOX[s[1]] ^ rk[5];
  out[9] = INV_SBOX[s[5]] ^ rk[9];
  out[13] = INV_SBOX[s[9]] ^ rk[13];
  out[2] = INV_SBOX[s[10]] ^ rk[2];
  out[6] = INV_SBOX[s[14]] ^ rk[6];
  out[10] = INV_SBOX[s[2]] ^ rk[10];
  out[14] = INV_SBOX[s[6]] ^ rk[14];
  out[3] = INV_SBOX[s[7]] ^ rk[3];
  out[7] = INV_SBOX[s[11]] ^ rk[7];
  out[11] = INV_SBOX[s[15]] ^ rk[11];
  out[15] = INV_SBOX[s[3]] ^ rk[15];

  s.fill(0);
  t.fill(0);
  return out;
}

function aes256Wrap(kek, plainKey) {
  if (!(kek instanceof Uint8Array) || kek.length !== 32) {
    throw new TypeError('AES-256-KW requires a 32-byte KEK');
  }
  if (!(plainKey instanceof Uint8Array) || plainKey.length < 16 || (plainKey.length & 7) !== 0) {
    throw new TypeError('AES-256-KW requires key data of at least 16 bytes in 8-byte multiples');
  }
  const n = plainKey.length >>> 3;
  const rk = expandKey256(kek);
  const out = new Uint8Array(plainKey.length + 8);
  const block = new Uint8Array(16);
  const enc = new Uint8Array(16);
  try {
    out.fill(0xa6, 0, 8);
    out.set(plainKey, 8);
    for (let j = 0; j <= 5; j++) {
      for (let i = 1; i <= n; i++) {
        const rOff = i * 8;
        block.set(out.subarray(0, 8), 0);
        block.set(out.subarray(rOff, rOff + 8), 8);
        aes256EncryptBlock(rk, block, enc);
        const t = n * j + i;
        out.set(enc.subarray(0, 8), 0);
        out[4] ^= (t >>> 24) & 0xff;
        out[5] ^= (t >>> 16) & 0xff;
        out[6] ^= (t >>> 8) & 0xff;
        out[7] ^= t & 0xff;
        out.set(enc.subarray(8, 16), rOff);
      }
    }
    return out;
  } finally {
    rk.fill(0);
    block.fill(0);
    enc.fill(0);
  }
}

function aes256Unwrap(kek, wrappedKey) {
  if (!(kek instanceof Uint8Array) || kek.length !== 32) {
    throw new TypeError('AES-256-KW requires a 32-byte KEK');
  }
  if (!(wrappedKey instanceof Uint8Array) || wrappedKey.length < 24 || (wrappedKey.length & 7) !== 0) {
    throw new TypeError('AES-256-KW requires wrapped key data of at least 24 bytes in 8-byte multiples');
  }
  const n = (wrappedKey.length >>> 3) - 1;
  const rk = expandKey256(kek);
  const a = new Uint8Array(8);
  const r = new Uint8Array(n * 8);
  const block = new Uint8Array(16);
  const dec = new Uint8Array(16);
  try {
    a.set(wrappedKey.subarray(0, 8));
    r.set(wrappedKey.subarray(8));
    for (let j = 5; j >= 0; j--) {
      for (let i = n; i >= 1; i--) {
        const t = n * j + i;
        const rOff = (i - 1) * 8;
        block.set(a, 0);
        block[4] ^= (t >>> 24) & 0xff;
        block[5] ^= (t >>> 16) & 0xff;
        block[6] ^= (t >>> 8) & 0xff;
        block[7] ^= t & 0xff;
        block.set(r.subarray(rOff, rOff + 8), 8);
        aes256DecryptBlock(rk, block, dec);
        a.set(dec.subarray(0, 8));
        r.set(dec.subarray(8, 16), rOff);
      }
    }
    let diff = 0;
    for (let k = 0; k < 8; k++) diff |= a[k] ^ 0xa6;
    if (diff !== 0) {
      r.fill(0);
      throw new Error('AES-256-KW integrity check failed');
    }
    return r;
  } finally {
    rk.fill(0);
    a.fill(0);
    block.fill(0);
    dec.fill(0);
  }
}

module.exports = { aes256Wrap, aes256Unwrap };
