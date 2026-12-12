// Dependency-free KDNA container reader shared by the static inspector page and
// its node test. The build script inlines this file (minus `export`) into
// docs/inspector/index.html, so it must only use APIs present in both modern
// browsers and Node: Uint8Array, TextDecoder, DecompressionStream, crypto.subtle.
// It reads the ZIP container and the public JSON manifest only. It never
// decrypts, never decodes judgment payload frames, and never touches the network.

export const KDNA_MIMETYPE = 'application/vnd.kdna.asset';
export const LIMITS = Object.freeze({
  maxContainerBytes: 25 * 1024 * 1024,
  maxEntries: 128,
  maxEntryBytes: 8 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
  maxManifestBytes: 4 * 1024 * 1024,
  maxRatio: 100,
});

export class InspectError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'InspectError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new InspectError(code, message);
}

async function inflateRaw(bytes, maxBytes) {
  if (typeof DecompressionStream !== 'function') {
    fail(
      'KDNA_UNSUPPORTED_BROWSER',
      'This browser lacks DecompressionStream for deflated entries.',
    );
  }
  const cap =
    Number.isInteger(maxBytes) && maxBytes >= 0
      ? Math.min(maxBytes, LIMITS.maxEntryBytes)
      : LIMITS.maxEntryBytes;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const writePromise = (async () => {
    try {
      await writer.write(bytes);
      await writer.close();
    } catch {
      // Aborted/cancelled by bounded reader on overflow or corrupt stream.
    }
  })();

  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > cap) {
        await reader.cancel('Entry exceeded declared or maximum decompressed byte bound');
        await writer.abort().catch(() => {});
        fail('KDNA_TOO_LARGE', `Deflated entry exceeded ${cap}-byte limit.`);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof InspectError) throw err;
    fail('KDNA_BAD_ZIP', 'Corrupt raw deflate stream.');
  } finally {
    reader.releaseLock();
    await writePromise;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Parse a ZIP archive into [{name, method, size, data}] with strict bounds. */
export async function readZip(input) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (buf.length > LIMITS.maxContainerBytes) {
    fail('KDNA_TOO_LARGE', `Container exceeds ${LIMITS.maxContainerBytes} bytes.`);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) fail('KDNA_NOT_A_CONTAINER', 'Not a .kdna container (no ZIP end record).');
  const total = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  if (total > LIMITS.maxEntries) fail('KDNA_TOO_MANY_ENTRIES', 'Container has too many entries.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries = [];
  const seen = new Set();
  let totalSize = 0;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || view.getUint32(p, true) !== 0x02014b50) {
      fail('KDNA_BAD_ZIP', 'Corrupt ZIP central directory.');
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    let name;
    try {
      name = decoder.decode(buf.subarray(p + 46, p + 46 + nameLen));
    } catch {
      fail('KDNA_BAD_ENTRY_NAME', 'Entry name is not valid UTF-8.');
    }
    if (flags & 1) fail('KDNA_BAD_ZIP', `Entry ${name} uses ZIP encryption, which KDNA does not.`);
    if (
      !name ||
      name.startsWith('/') ||
      name.includes('\\') ||
      name.split('/').some((part) => part === '..' || part === '.')
    ) {
      fail('KDNA_BAD_ENTRY_NAME', `Unsafe entry name: ${name}`);
    }
    if (seen.has(name)) fail('KDNA_BAD_ZIP', `Duplicate entry: ${name}`);
    seen.add(name);
    if (size > LIMITS.maxEntryBytes) fail('KDNA_TOO_LARGE', `Entry ${name} is too large.`);
    if ((compSize === 0 && size !== 0) || (compSize > 0 && size / compSize > LIMITS.maxRatio)) {
      fail('KDNA_TOO_LARGE', `Entry ${name} exceeds compression ratio bound.`);
    }
    totalSize += size;
    if (totalSize > LIMITS.maxTotalBytes) {
      fail('KDNA_TOO_LARGE', `Container uncompressed bytes exceed ${LIMITS.maxTotalBytes}.`);
    }
    if (name.startsWith('sections/') && method !== 0) {
      fail('KDNA_BAD_ZIP', `Section member ${name} must be stored uncompressed (method 0).`);
    }
    if (local + 30 > buf.length || view.getUint32(local, true) !== 0x04034b50) {
      fail('KDNA_BAD_ZIP', `Bad local header for ${name}.`);
    }
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compSize > buf.length) fail('KDNA_BAD_ZIP', `Entry ${name} is truncated.`);
    const comp = buf.subarray(start, start + compSize);
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = await inflateRaw(comp, Math.min(size, LIMITS.maxEntryBytes));
    else fail('KDNA_BAD_ZIP', `Unsupported compression method ${method} for ${name}.`);
    if (data.length !== size) fail('KDNA_BAD_ZIP', `Entry size mismatch for ${name}.`);
    entries.push({ name, method, size, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  );
}

function isByteArray(value) {
  return (
    value instanceof Uint8Array ||
    (Array.isArray(value) && value.every((b) => Number.isInteger(b) && b >= 0 && b <= 255))
  );
}

function decodeBase64Bytes(text) {
  if (typeof globalThis.atob !== 'function') return null;
  const cleaned = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) return null;
  const padded =
    cleaned.length % 4 === 0 ? cleaned : cleaned + '='.repeat(4 - (cleaned.length % 4));
  try {
    const bin = globalThis.atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function decodeCborValue(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pos = 0;
  let items = 0;
  const MAX_ITEMS = 50000;
  const MAX_DEPTH = 16;

  function readUint(ai) {
    if (ai < 24) return ai;
    if (ai === 24) {
      if (pos + 1 > bytes.length) throw new Error('EOF');
      return bytes[pos++];
    }
    if (ai === 25) {
      if (pos + 2 > bytes.length) throw new Error('EOF');
      const v = view.getUint16(pos, false);
      pos += 2;
      return v;
    }
    if (ai === 26) {
      if (pos + 4 > bytes.length) throw new Error('EOF');
      const v = view.getUint32(pos, false);
      pos += 4;
      return v;
    }
    if (ai === 27) {
      if (pos + 8 > bytes.length) throw new Error('EOF');
      const v = Number(view.getBigUint64(pos, false));
      pos += 8;
      return v;
    }
    throw new Error('INDEFINITE_OR_RESERVED');
  }

  function readFloat16() {
    if (pos + 2 > bytes.length) throw new Error('EOF');
    const half = view.getUint16(pos, false);
    pos += 2;
    const exp = (half >> 10) & 0x1f;
    const mant = half & 0x3ff;
    const sign = half & 0x8000 ? -1 : 1;
    if (exp === 0) return sign * Math.pow(2, -14) * (mant / 1024);
    if (exp === 31) return mant === 0 ? sign * Infinity : NaN;
    return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
  }

  function readItem(depth) {
    if (depth > MAX_DEPTH) throw new Error('DEPTH');
    if (++items > MAX_ITEMS) throw new Error('ITEMS');
    if (pos >= bytes.length) throw new Error('EOF');
    const initial = bytes[pos++];
    const major = initial >> 5;
    const ai = initial & 0x1f;

    if (major === 0) return readUint(ai);
    if (major === 1) return -1 - readUint(ai);
    if (major === 2) {
      const len = readUint(ai);
      if (pos + len > bytes.length) throw new Error('EOF');
      const slice = bytes.subarray(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readUint(ai);
      if (pos + len > bytes.length) throw new Error('EOF');
      const text = decoder.decode(bytes.subarray(pos, pos + len));
      pos += len;
      return text;
    }
    if (major === 4) {
      const len = readUint(ai);
      if (len > MAX_ITEMS) throw new Error('ITEMS');
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readItem(depth + 1));
      return arr;
    }
    if (major === 5) {
      const len = readUint(ai);
      if (len > MAX_ITEMS) throw new Error('ITEMS');
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = readItem(depth + 1);
        const v = readItem(depth + 1);
        if (typeof k === 'string' || typeof k === 'number') {
          if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
            obj[String(k)] = v;
          }
        }
      }
      return obj;
    }
    if (major === 6) {
      readUint(ai);
      return readItem(depth + 1);
    }
    if (major === 7) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22) return null;
      if (ai === 23) return undefined;
      if (ai === 24) {
        if (pos + 1 > bytes.length) throw new Error('EOF');
        return bytes[pos++];
      }
      if (ai === 25) return readFloat16();
      if (ai === 26) {
        if (pos + 4 > bytes.length) throw new Error('EOF');
        const v = view.getFloat32(pos, false);
        pos += 4;
        return v;
      }
      if (ai === 27) {
        if (pos + 8 > bytes.length) throw new Error('EOF');
        const v = view.getFloat64(pos, false);
        pos += 8;
        return v;
      }
      throw new Error('SIMPLE');
    }
    throw new Error('MAJOR');
  }

  try {
    const value = readItem(0);
    if (pos !== bytes.length) return null;
    return value;
  } catch {
    return null;
  }
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function decodeRepresentationMetadata(raw, depth = 0) {
  if (depth > 4 || raw === null || raw === undefined) return null;

  if (isObject(raw)) {
    let candidate = raw;
    if (!isObject(raw.tuple) && !Array.isArray(raw.catalog)) {
      for (const key of ['data', 'bytes', 'payload', 'value', 'encoded']) {
        if (raw[key] !== undefined && raw[key] !== null) {
          const unwrapped = decodeRepresentationMetadata(raw[key], depth + 1);
          if (isObject(unwrapped)) {
            candidate = unwrapped;
            break;
          }
        }
      }
    }
    if (typeof candidate.tuple === 'string') {
      const parsedTuple = tryParseJson(candidate.tuple);
      if (isObject(parsedTuple)) candidate = { ...candidate, tuple: parsedTuple };
    }
    if (typeof candidate.catalog === 'string') {
      const parsedCatalog = tryParseJson(candidate.catalog);
      if (Array.isArray(parsedCatalog)) candidate = { ...candidate, catalog: parsedCatalog };
    }
    return candidate;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{') || trimmed.startsWith('"')) {
      const parsed = tryParseJson(trimmed);
      if (parsed !== undefined) {
        const decoded = decodeRepresentationMetadata(parsed, depth + 1);
        if (isObject(decoded)) return decoded;
      }
    }
    const bytes = decodeBase64Bytes(trimmed);
    if (bytes) {
      const decoded = decodeRepresentationMetadata(bytes, depth + 1);
      if (isObject(decoded)) return decoded;
    }
    return null;
  }

  if (isByteArray(raw)) {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (bytes.length === 0) return null;
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
      if (text.startsWith('{') || text.startsWith('"')) {
        const parsed = tryParseJson(text);
        if (parsed !== undefined) {
          const decoded = decodeRepresentationMetadata(parsed, depth + 1);
          if (isObject(decoded)) return decoded;
        }
      }
    } catch {
      // Not UTF-8 JSON; fall through to CBOR decoding.
    }
    const cbor = decodeCborValue(bytes);
    if (isObject(cbor)) return decodeRepresentationMetadata(cbor, depth + 1);
    return null;
  }

  return null;
}

/**
 * Inspect a .kdna container. Returns a plain report; throws InspectError for
 * structural problems. An encrypted payload is reported, not an error.
 */
export async function inspectKdna(input) {
  const entries = await readZip(input);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const mimeEntry = byName.get('mimetype');
  const manifestEntry = byName.get('kdna.json');
  if (!manifestEntry) fail('KDNA_MANIFEST_MISSING', 'Container has no kdna.json manifest.');
  if (manifestEntry.size > LIMITS.maxManifestBytes)
    fail('KDNA_TOO_LARGE', 'Manifest is too large.');
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestEntry.data));
  } catch {
    fail('KDNA_MANIFEST_INVALID', 'kdna.json is not valid UTF-8 JSON.');
  }
  if (!isObject(manifest)) fail('KDNA_MANIFEST_INVALID', 'kdna.json must be a JSON object.');

  const notices = [];
  const mimetype = mimeEntry ? new TextDecoder().decode(mimeEntry.data).trim() : null;
  if (mimetype !== KDNA_MIMETYPE) {
    notices.push({
      level: 'warn',
      text: `mimetype member is ${mimetype ?? 'missing'}, expected ${KDNA_MIMETYPE}.`,
    });
  }

  const payload = isObject(manifest.payload) ? manifest.payload : {};
  const encryption = isObject(manifest.encryption) ? manifest.encryption : null;
  const encryptedEntries = Array.isArray(encryption?.encrypted_entries)
    ? encryption.encrypted_entries
    : [];
  const encrypted = payload.encrypted === true || encryptedEntries.length > 0;
  const hasRep =
    manifest.representation_metadata !== undefined && manifest.representation_metadata !== null;
  const decodedRep = hasRep ? decodeRepresentationMetadata(manifest.representation_metadata) : null;
  const rep = isObject(decodedRep) ? decodedRep : {};
  const tuple = isObject(rep.tuple) ? rep.tuple : null;
  const catalog = Array.isArray(rep.catalog) ? rep.catalog.filter(isObject) : [];
  if (
    hasRep &&
    (!isObject(decodedRep) ||
      (!tuple &&
        catalog.length === 0 &&
        (typeof manifest.representation_metadata !== 'object' || Object.keys(rep).length > 0)))
  ) {
    notices.push({
      level: 'warn',
      text: 'manifest.representation_metadata could not be decoded cleanly; catalog or version tuple may be incomplete.',
    });
  }

  const payloadMembers = entries
    .filter((e) => e.name === 'payload.kdnab' || /^sections\/[^/]+\.kdnab$/.test(e.name))
    .map((e) => ({ name: e.name, size: e.size }));
  const tables = [];
  if (Array.isArray(payload.tables)) {
    for (const t of payload.tables.filter(isObject)) {
      const member = byName.get(t.member);
      let digest = 'unchecked';
      if (
        !encrypted &&
        member &&
        Number.isInteger(t.offset_bytes) &&
        Number.isInteger(t.length_bytes)
      ) {
        const slice = member.data.subarray(t.offset_bytes, t.offset_bytes + t.length_bytes);
        const hex = await sha256Hex(slice);
        if (hex === null) digest = 'unchecked';
        else
          digest =
            slice.length === t.length_bytes && `sha256:${hex}` === t.digest ? 'ok' : 'mismatch';
      } else if (!member) digest = 'member-missing';
      tables.push({
        section_id: t.section_id,
        table: t.table,
        member: t.member,
        rows: t.rows,
        digest,
      });
    }
  }
  if (tables.some((t) => t.digest === 'mismatch' || t.digest === 'member-missing')) {
    notices.push({
      level: 'error',
      text: 'One or more payload table digests do not match the manifest; do not trust this file.',
    });
  }

  let payloadStatus;
  if (encrypted) {
    payloadStatus = 'encrypted';
    notices.push({
      level: 'warn',
      text:
        'This asset’s payload is encrypted / password-protected (' +
        `${encryption?.profile ?? 'unknown profile'}). Its judgments cannot be read here; ` +
        'only the public manifest is shown. This page never asks for or uses a password or key.',
    });
  } else if (payloadMembers.length === 0) {
    payloadStatus = 'missing';
    notices.push({
      level: 'error',
      text: 'No payload member (payload.kdnab or sections/*.kdnab) is present.',
    });
  } else {
    payloadStatus = 'plain';
    notices.push({
      level: 'info',
      text: 'Payload frames are not decoded on this page; catalog and tuple come from the public manifest.',
    });
  }

  return {
    mimetype,
    entries: entries.map((e) => ({ name: e.name, size: e.size })),
    manifest,
    summary: {
      asset_id: manifest.asset_id ?? null,
      title: manifest.title ?? null,
      summary: manifest.summary ?? null,
      version: manifest.version ?? null,
      judgment_version: manifest.judgment_version ?? null,
      format_version: manifest.format_version ?? null,
      asset_type: manifest.asset_type ?? null,
      languages: Array.isArray(manifest.languages) ? manifest.languages : [],
      created_at: manifest.created_at ?? null,
      updated_at: manifest.updated_at ?? null,
    },
    tuple,
    catalog: catalog.map((c) => ({
      judgment_id: c.judgment_id,
      focus: c.focus,
      parent_ref: c.parent_ref ?? null,
    })),
    payload: {
      status: payloadStatus,
      encrypted,
      layout: payload.layout ?? (payload.path ? 'single' : null),
      encoding: payload.encoding ?? null,
      members: payloadMembers,
      tables,
    },
    encryption: encryption
      ? { profile: encryption.profile ?? null, profile_version: encryption.profile_version ?? null }
      : null,
    notices,
  };
}
