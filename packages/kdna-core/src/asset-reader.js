/**
 * KDNA Asset Reader — direct .kdna container access.
 */

const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const cbor = require('cbor-x');
const { loaderVersionUnsupportedMessage } = require('./loader-compatibility');
const { SIGNATURE_ENTRY_NAME } = require('./signature');

const KDNA_MEDIA_TYPE = 'application/vnd.kdna.asset';
const ASSET_SOURCE_BYTES = Symbol.for('@aikdna/kdna-core.asset-source-bytes');
const DEFAULT_MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

// Deprecated legacy authoring source entry names. Current Runtime assets carry
// judgment only in payload.kdnab and never expose these as distribution entries.
// Kept for source-migration callers; loadProfile does not use this list.
const STANDARD_ENTRIES = Object.freeze([
  'KDNA_Core.json',
  'KDNA_Patterns.json',
  'KDNA_Scenarios.json',
  'KDNA_Cases.json',
  'KDNA_Reasoning.json',
  'KDNA_Evolution.json',
]);

// Matches any entry that holds JSON content (used to canonicalize the entry
// before hashing/signing so digests are stable across re-serialization).
const JSON_ENTRY_RE = /\.json$/i;

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function compareEntryNamesByUtf8(left, right) {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

function parseJson(buf, entryName) {
  try {
    return JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf));
  } catch (e) {
    throw new Error(`${entryName}: invalid JSON: ${e.message}`, { cause: e });
  }
}

function validateDecodedEntry(buf, entryName) {
  if (entryName === 'payload.kdnab') {
    try {
      return cbor.decode(buf);
    } catch (e) {
      throw new Error(`${entryName}: invalid CBOR: ${e.message}`, { cause: e });
    }
  }
  return parseJson(buf, entryName);
}

function encryptedEntries(manifest) {
  const entries = manifest?.encryption?.encrypted_entries;
  return Array.isArray(entries) ? entries : [];
}

function isEncryptedEntry(manifest, entryName) {
  return encryptedEntries(manifest).includes(entryName);
}

async function maybeDecryptEntry(asset, manifest, entryName, buf, options = {}) {
  if (!isEncryptedEntry(manifest, entryName)) return buf;
  if (typeof options.decryptEntry !== 'function') {
    throw new Error(`${entryName}: encrypted entry requires decryptEntry hook`);
  }
  const decrypted = await options.decryptEntry({
    asset,
    manifest,
    entryName,
    ciphertext: buf,
  });
  if (typeof decrypted === 'string') return Buffer.from(decrypted);
  if (Buffer.isBuffer(decrypted)) return decrypted;
  if (decrypted instanceof Uint8Array) return Buffer.from(decrypted);
  throw new Error(`${entryName}: decryptEntry hook must return string, Buffer, or Uint8Array`);
}

function normalizeDecryptedEntry(decrypted, entryName) {
  if (typeof decrypted === 'string') return Buffer.from(decrypted);
  if (Buffer.isBuffer(decrypted)) return decrypted;
  if (decrypted instanceof Uint8Array) return Buffer.from(decrypted);
  throw new Error(`${entryName}: decryptEntry hook must return string, Buffer, or Uint8Array`);
}

function maybeDecryptEntrySync(asset, manifest, entryName, buf, options = {}) {
  if (!isEncryptedEntry(manifest, entryName)) return buf;
  if (typeof options.decryptEntry !== 'function') {
    throw new Error(`${entryName}: encrypted entry requires decryptEntry hook`);
  }
  const decrypted = options.decryptEntry({
    asset,
    manifest,
    entryName,
    ciphertext: buf,
  });
  if (decrypted && typeof decrypted.then === 'function') {
    throw new Error(`${entryName}: decryptEntry hook must be synchronous for sync reads`);
  }
  return normalizeDecryptedEntry(decrypted, entryName);
}

function findEndOfCentralDirectory(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  throw new Error('Invalid .kdna asset: ZIP end-of-central-directory not found');
}

function parseZipEntries(buf) {
  const eocd = findEndOfCentralDirectory(buf);
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const centralDirOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let offset = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Invalid .kdna asset: ZIP central directory is corrupt at ${offset}`);
    }

    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf.slice(offset + 46, offset + 46 + nameLen).toString('utf8');

    offset += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/')) continue;

    entries.set(name, {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  return entries;
}

function resolveMaxEntryBytes(options, fallback = DEFAULT_MAX_ZIP_ENTRY_BYTES) {
  const raw = options?.maxEntryBytes ?? options?.maxOutputLength ?? fallback;
  if (!Number.isSafeInteger(raw) || raw < 1) {
    const err = new TypeError('maxEntryBytes must be a positive safe integer');
    err.code = 'KDNA_INVALID_READER_OPTIONS';
    throw err;
  }
  return raw;
}

function zipEntryTooLargeError(entryName, maxOutputLength, cause) {
  const err = new Error(
    `${entryName}: ZIP entry exceeds maximum uncompressed size (${maxOutputLength} bytes)`,
    cause ? { cause } : undefined,
  );
  err.code = 'KDNA_ZIP_ENTRY_TOO_LARGE';
  return err;
}

function readZipEntry(buf, entry, maxOutputLength = DEFAULT_MAX_ZIP_ENTRY_BYTES) {
  const offset = entry.localHeaderOffset;
  if (buf.readUInt32LE(offset) !== 0x04034b50) {
    throw new Error(`Invalid .kdna asset: local header missing for ${entry.name}`);
  }

  const nameLen = buf.readUInt16LE(offset + 26);
  const extraLen = buf.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLen + extraLen;
  const compressed = buf.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.uncompressedSize > maxOutputLength) {
    throw zipEntryTooLargeError(entry.name, maxOutputLength);
  }

  if (entry.method === 0) {
    if (compressed.length > maxOutputLength) {
      throw zipEntryTooLargeError(entry.name, maxOutputLength);
    }
    return compressed;
  }
  if (entry.method === 8) {
    let inflated;
    try {
      inflated = zlib.inflateRawSync(compressed, { maxOutputLength });
    } catch (err) {
      if (
        err?.code === 'ERR_BUFFER_TOO_LARGE' ||
        /Cannot create a Buffer larger than|maxOutputLength/i.test(String(err?.message || ''))
      ) {
        throw zipEntryTooLargeError(entry.name, maxOutputLength, err);
      }
      throw err;
    }
    if (inflated.length > maxOutputLength) {
      throw zipEntryTooLargeError(entry.name, maxOutputLength);
    }
    return inflated;
  }
  throw new Error(`${entry.name}: unsupported ZIP compression method ${entry.method}`);
}

function normalizeInput(input) {
  if (Buffer.isBuffer(input)) return { buffer: input, path: null };
  if (input instanceof Uint8Array) return { buffer: Buffer.from(input), path: null };
  if (typeof input !== 'string') {
    throw new Error('KdnaAssetReader.open expects a file path, Buffer, or Uint8Array');
  }
  return { buffer: fs.readFileSync(input), path: input };
}

function manifestForDigest(manifest) {
  const copy = { ...(manifest || {}) };
  delete copy.asset_digest;
  delete copy.container_sha256;
  delete copy.content_digest;
  delete copy._source;
  if (copy.authoring && typeof copy.authoring === 'object') {
    const auth = { ...copy.authoring };
    delete auth.content_digest;
    copy.authoring = auth;
  }
  return copy;
}

// Entries excluded from the canonical content tree (docs/CANONICALIZATION.md).
// signature.kdsig can never be part of the content it signs.
const CONTENT_DIGEST_EXCLUDED_ENTRIES = new Set(['.DS_Store', 'build-receipt.json', 'signature.kdsig']);

/**
 * Compute the canonical content digest over a map of entry name → Buffer.
 * Shared by the asset reader and the container signature gate so both always
 * hash the same canonical bytes.
 */
function contentDigestFromEntryBuffers(buffers) {
  const names = buffers instanceof Map ? [...buffers.keys()] : Object.keys(buffers);
  const readBuffer = (name) => (buffers instanceof Map ? buffers.get(name) : buffers[name]);
  const parts = [];
  for (const entryName of names.sort(compareEntryNamesByUtf8)) {
    if (CONTENT_DIGEST_EXCLUDED_ENTRIES.has(entryName)) continue;
    if (entryName.startsWith('reports/')) continue;
    const entryBuf = readBuffer(entryName);
    let digestBuf = entryBuf;
    if (JSON_ENTRY_RE.test(entryName)) {
      const parsed = parseJson(entryBuf, entryName);
      const value = entryName === 'kdna.json' ? manifestForDigest(parsed) : parsed;
      digestBuf = Buffer.from(stableStringify(value));
    }
    parts.push(`${entryName}:${sha256Hex(digestBuf)}`);
  }
  return `sha256:${sha256Hex(Buffer.from(parts.join('\n')))}`;
}

function buildContentDigest(asset) {
  const buffers = new Map();
  for (const entryName of asset.entries.keys()) {
    buffers.set(entryName, asset.readEntry(entryName));
  }
  return contentDigestFromEntryBuffers(buffers);
}

function verifyMediaType(asset, errors) {
  if (!asset.entries.has('mimetype')) {
    errors.push('required entry missing: mimetype');
    return;
  }
  const value = asset.readEntry('mimetype').toString('utf8');
  if (value !== KDNA_MEDIA_TYPE) {
    errors.push(`mimetype: expected ${KDNA_MEDIA_TYPE}, got ${JSON.stringify(value)}`);
  }
}

/**
 * Verify Human Lock signatures on locked axiom cards.
 * Reconstructs signing payload (cardId|statement|fingerprint) and verifies
 * against the creator's public key from kdna.json manifest.author.
 */
function verifyHumanLockSignatures(coreData, manifest, errors, warnings) {
  const publicKeyPEM = manifest?.author?.public_key_pem;
  if (!publicKeyPEM) {
    // Skip if no public key available (unsigned assets are valid)
    return;
  }

  // All card-type arrays in KDNA_Core.json that may carry human_lock.
  // Ordered by how they appear in the compiled payload (compileCore in
  // kdna-studio-core/src/compile/index.js).
  const CORE_CARD_ARRAYS = [
    ['axioms', 'axiom'],
    ['ontology', 'ontology'],
    ['frameworks', 'framework'],
    ['boundaries', 'boundary'],
    ['risks', 'risk'],
    ['stances', 'stance'],
  ];

  let verified = 0,
    missing = 0,
    invalid = 0;
  for (const [arrayName] of CORE_CARD_ARRAYS) {
    const cards = coreData?.[arrayName];
    if (!Array.isArray(cards) || cards.length === 0) continue;

    for (const card of cards) {
      const hl = card.human_lock;
      if (!hl || !hl.signature) {
        if (card.status === 'locked' || card.status === 'tested' || card.status === 'published') {
          missing++;
        }
        continue;
      }
      try {
        const payload = [card.id, hl.statement || '', hl.judgment_fingerprint || ''].join('\n');
        const sig = Buffer.from(String(hl.signature).replace(/^ed25519:/, ''), 'hex');
        const key = crypto.createPublicKey(publicKeyPEM);
        const ok = crypto.verify(null, Buffer.from(payload), key, sig);
        if (ok) {
          verified++;
        } else {
          invalid++;
        }
      } catch {
        invalid++;
      }
    }
  }

  if (invalid > 0) {
    errors.push(
      `${invalid} Human Lock signature(s) failed verification — judgment may have been altered`,
    );
  }
  if (missing > 0) {
    warnings.push(`${missing} locked card(s) have no Human Lock signature`);
  }
  if (verified > 0 && invalid === 0) {
    // All signed locks verified — good
  }
}

function openAsset(input, options = {}) {
  const maxEntryBytes = resolveMaxEntryBytes(options);
  const { buffer, path } = normalizeInput(input);
  const entries = parseZipEntries(buffer);
  const asset = {
    path,
    size: buffer.length,
    asset_digest: `sha256:${sha256Hex(buffer)}`,
    entries,
    readEntry(name) {
      const entry = entries.get(name);
      if (!entry) throw new Error(`Entry not found in .kdna asset: ${name}`);
      return readZipEntry(buffer, entry, maxEntryBytes);
    },
  };
  Object.defineProperty(asset, ASSET_SOURCE_BYTES, {
    value: buffer,
    enumerable: false,
    writable: false,
  });
  return asset;
}

function validateCurrentContainer(asset) {
  const bytes = asset[ASSET_SOURCE_BYTES];
  if (!Buffer.isBuffer(bytes)) {
    throw new Error('Current KDNA validation requires the original .kdna container bytes');
  }
  return require('./container').validate(bytes);
}

function appendCurrentValidationErrors(asset, errors) {
  try {
    const validation = validateCurrentContainer(asset);
    if (!validation.overall_valid) errors.push(...validation.problems);
    if (validation.loader_compatible === false) {
      errors.push(
        loaderVersionUnsupportedMessage(validation.min_loader_version),
      );
    }
  } catch (e) {
    errors.push(e.message);
  }
}

function listEntries(asset) {
  return [...asset.entries.keys()].sort();
}

function readEntry(asset, entryName, encoding) {
  const buf = asset.readEntry(entryName);
  return encoding ? buf.toString(encoding) : buf;
}

function readManifest(asset) {
  return parseJson(asset.readEntry('kdna.json'), 'kdna.json');
}

function readDataMapSync(asset, _options = {}) {
  if (asset.entries.has('payload.kdnab')) {
    const error = new Error(
      'readDataMap is a legacy source-tree API and does not project current payload.kdnab into KDNA_Core.json/KDNA_Patterns.json. Use loadProfile or loadAuthorized.',
    );
    error.code = 'KDNA_LEGACY_DATA_MAP_UNSUPPORTED';
    throw error;
  }

  const error = new Error('Not a current KDNA asset: missing payload.kdnab');
  error.code = 'KDNA_FORMAT_INVALID';
  throw error;
}

function verifySync(asset, options = {}) {
  const errors = [];
  const warnings = [];
  const entries = listEntries(asset);

  // The current implementation is the sole authority for container,
  // manifest, CBOR payload, checksum, and load-contract validity. The reader
  // adds transport identity; it must not maintain a second manifest or payload
  // dialect.
  appendCurrentValidationErrors(asset, errors);
  if (options.requireSignature === true && !asset.entries.has(SIGNATURE_ENTRY_NAME)) {
    errors.push(`required asset signature is absent: missing entry ${SIGNATURE_ENTRY_NAME}`);
  }

  if (!asset.entries.has('kdna.json')) errors.push('required entry missing: kdna.json');
  verifyMediaType(asset, errors);
  if (!asset.entries.has('payload.kdnab')) errors.push('required entry missing: payload.kdnab');

  const content_digest = buildContentDigest(asset);
  const asset_digest = asset.asset_digest;
  if (options.asset_digest && options.asset_digest !== asset_digest) {
    errors.push(`asset digest mismatch: expected ${options.asset_digest}, got ${asset_digest}`);
  }
  if (options.content_digest && options.content_digest !== content_digest) {
    errors.push(
      `content digest mismatch: expected ${options.content_digest}, got ${content_digest}`,
    );
  }

  let manifest = null;
  if (asset.entries.has('kdna.json')) {
    try {
      manifest = readManifest(asset);
      const encrypted = encryptedEntries(manifest);
      if (encrypted.length) {
        warnings.push(`encrypted entries present: ${encrypted.join(', ')}`);
        if (options.requireDecryption && typeof options.decryptEntry !== 'function') {
          errors.push('decryptEntry hook required for encrypted entries');
        }
        if (typeof options.decryptEntry === 'function') {
          for (const entryName of encrypted) {
            if (!asset.entries.has(entryName)) {
              errors.push(`encrypted entry listed but missing: ${entryName}`);
              continue;
            }
            try {
              const decrypted = maybeDecryptEntrySync(
                asset,
                manifest,
                entryName,
                asset.readEntry(entryName),
                options,
              );
              validateDecodedEntry(decrypted, entryName);
            } catch (e) {
              errors.push(e.message);
            }
          }
        }
      }
      // ── Human Lock signature verification ──────────────────
      if (asset.entries.has('KDNA_Core.json')) {
        try {
          const coreData = parseJson(asset.readEntry('KDNA_Core.json'), 'KDNA_Core.json');
          verifyHumanLockSignatures(coreData, manifest, errors, warnings);
        } catch (e) {
          warnings.push(`Human Lock signature check skipped: ${e.message}`);
        }
      }
    } catch (e) {
      errors.push(e.message);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    entries,
    manifest,
    asset_digest,
    content_digest,
  };
}

function loadProfileSync(asset, profile = 'compact', options = {}) {
  const bytes = asset[ASSET_SOURCE_BYTES];
  if (!Buffer.isBuffer(bytes)) {
    throw new Error('loadProfile requires the original .kdna container bytes');
  }
  return require('./runtime-api').loadAuthorized(bytes, {
    ...options,
    profile,
    as: options.as || 'json',
  });
}

function createKdnaAssetReader(readerOptions = {}) {
  const defaultMaxEntryBytes = resolveMaxEntryBytes(readerOptions);
  return {
    openSync(input, options = {}) {
      return openAsset(input, { maxEntryBytes: resolveMaxEntryBytes(options, defaultMaxEntryBytes) });
    },

    async open(input, options = {}) {
      return openAsset(input, { maxEntryBytes: resolveMaxEntryBytes(options, defaultMaxEntryBytes) });
    },

    listEntriesSync: listEntries,

    async listEntries(asset) {
      return listEntries(asset);
    },

    readEntrySync: readEntry,

    async readEntry(asset, entryName, encoding) {
      return readEntry(asset, entryName, encoding);
    },

    readJsonSync(asset, entryName, options = {}) {
      if (!asset.entries.has(entryName)) return null;
      const manifest =
        entryName === 'kdna.json' ? null : parseJson(asset.readEntry('kdna.json'), 'kdna.json');
      const buf = maybeDecryptEntrySync(
        asset,
        manifest,
        entryName,
        asset.readEntry(entryName),
        options,
      );
      return parseJson(buf, entryName);
    },

    async readJson(asset, entryName, options = {}) {
      if (!asset.entries.has(entryName)) return null;
      const manifest =
        entryName === 'kdna.json' ? null : parseJson(asset.readEntry('kdna.json'), 'kdna.json');
      const buf = await maybeDecryptEntry(
        asset,
        manifest,
        entryName,
        asset.readEntry(entryName),
        options,
      );
      return parseJson(buf, entryName);
    },

    readManifestSync: readManifest,

    async readManifest(asset) {
      return readManifest(asset);
    },

    readDataMapSync,

    async readDataMap(asset, _entries = STANDARD_ENTRIES, options = {}) {
      return readDataMapSync(asset, options);
    },

    contentDigestSync: buildContentDigest,

    async contentDigest(asset) {
      return buildContentDigest(asset);
    },

    verifySync,

    async verify(asset, options = {}) {
      const errors = [];
      const warnings = [];
      const entries = [...asset.entries.keys()].sort();

      appendCurrentValidationErrors(asset, errors);
      if (options.requireSignature === true && !asset.entries.has(SIGNATURE_ENTRY_NAME)) {
        errors.push(`required asset signature is absent: missing entry ${SIGNATURE_ENTRY_NAME}`);
      }

      if (!asset.entries.has('kdna.json')) errors.push('required entry missing: kdna.json');
      verifyMediaType(asset, errors);
      if (!asset.entries.has('payload.kdnab')) errors.push('required entry missing: payload.kdnab');

      const content_digest = buildContentDigest(asset);
      const asset_digest = asset.asset_digest;
      if (options.asset_digest && options.asset_digest !== asset_digest) {
        errors.push(`asset digest mismatch: expected ${options.asset_digest}, got ${asset_digest}`);
      }
      if (options.content_digest && options.content_digest !== content_digest) {
        errors.push(
          `content digest mismatch: expected ${options.content_digest}, got ${content_digest}`,
        );
      }

      let manifest = null;
      if (asset.entries.has('kdna.json')) {
        try {
          manifest = parseJson(asset.readEntry('kdna.json'), 'kdna.json');
          const encrypted = encryptedEntries(manifest);
          if (encrypted.length) {
            warnings.push(`encrypted entries present: ${encrypted.join(', ')}`);
            if (options.requireDecryption && typeof options.decryptEntry !== 'function') {
              errors.push('decryptEntry hook required for encrypted entries');
            }
            if (typeof options.decryptEntry === 'function') {
              for (const entryName of encrypted) {
                if (!asset.entries.has(entryName)) {
                  errors.push(`encrypted entry listed but missing: ${entryName}`);
                  continue;
                }
                try {
                  const decrypted = await maybeDecryptEntry(
                    asset,
                    manifest,
                    entryName,
                    asset.readEntry(entryName),
                    options,
                  );
                  validateDecodedEntry(decrypted, entryName);
                } catch (e) {
                  errors.push(e.message);
                }
              }
            }
          }
        } catch (e) {
          errors.push(e.message);
        }
      }

      return {
        ok: errors.length === 0,
        errors,
        warnings,
        entries,
        manifest,
        asset_digest,
        content_digest,
      };
    },

    loadProfileSync,

    async loadProfile(asset, profile = 'compact', options = {}) {
      return loadProfileSync(asset, profile, options);
    },
  };
}

module.exports = {
  DEFAULT_MAX_ZIP_ENTRY_BYTES,
  STANDARD_ENTRIES,
  contentDigestFromEntryBuffers,
  createKdnaAssetReader,
};
