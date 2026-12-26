'use strict';

const { Encoder } = require('cbor-x/index-no-eval');
const C = require('./browser-native/section-common.js');
const B = require('./browser-native/bytes.js');
const D = require('./browser-native/digests.js');
const { parseContainer } = require('./container.js');
const { parseSectionContainer, LIMITS } = require('./browser-native/section-container.js');
const { encodeStoredBytes } = require('./browser-native/container-writer-browser.js');
const { inflate } = require('./browser-native/portable-inflate.js');
const { restoreWholeFrames } = require('./browser-native/section-frame-graph.js');
const { reconstructPayload } = require('./browser-native/section-reconstruct.js');
const { observeWhole } = require('./browser-native/section-digests.js');
const { verifyChecksums } = require('./browser-native/section-checksums.js');
const {
  decodeValidatedPayload,
  validateDecodedPayload,
  assertContentBindings,
} = require('./browser-native/semantic-admission.js');
const { buildIR } = require('./browser-native/canonical-ir.js');
const { signatureContentPreimage } = require('./browser-native/signature-domain.js');
const {
  encodeEnvelope,
  decodeEnvelope,
  encode64Bytes,
  decode64Bytes,
  validateEnvelopeShape,
  passwordAadBytes,
} = require('./protection-envelope-codec.js');
const { ChecksumsDocument1: checksumsShape } = require('./protection-validators.generated.js');
const pbState = require('./browser-protected/state.js');
const { aes256Wrap, aes256Unwrap } = require('./aes-kw-pure.js');

const encoder = new Encoder({
  useRecords: false,
  mapsAsObjects: true,
  structuredClone: false,
  alwaysUseFloat: true,
});

const tuple = C.contract.module.versionTuple;
const AEAD_PROFILE = Object.freeze({ id: 'kdna.envelope.aead', version: '0.1.0' });
const PROTECTED_REP_PROFILE = 'kdna.protected.logical-payload/0.1.0-candidate';
const E_PROFILE_02 = 'kdna.digest-basis.runtime-entry-set/0.2.0';
const MAX_PASSWORD_BYTES = 1024 * 1024;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function protectionError(code, message, stage = 'input', cause = undefined) {
  const err = new Error(message || code, cause ? { cause } : undefined);
  err.code = code.startsWith('PROTECTION_') ? code : `PROTECTION_${code}`;
  err.stage = stage;
  return err;
}

function toLocalBytes(value) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && typeof value === 'object' && ArrayBuffer.isView(value) && value.constructor?.name === 'Uint8Array') {
    return Uint8Array.from(value);
  }
  if (value && typeof value === 'object' && value.constructor?.name === 'ArrayBuffer' && typeof value.byteLength === 'number') {
    return Uint8Array.from(new DataView(value).buffer ? Array.from({ length: value.byteLength }, (_, i) => new DataView(value).getUint8(i)) : []);
  }
  return null;
}

function validateProtectedManifest06(manifest) {
  C.strict.assertStrictJson(manifest);
  const validator = pbState.C.validators.ProtectedManifest06Candidate;
  if (!validator(manifest)) {
    const err = validator.errors?.[0];
    const detail = err ? `${err.instancePath || '/'} ${err.message || err.keyword}` : 'schema mismatch';
    throw protectionError('DECLARATION_INVALID', `Invalid ProtectedManifest06Candidate: ${detail}`, 'declaration');
  }
  pbState.C.scalars(manifest, pbState.C.contract.types.ProtectedManifest06Candidate);
  return manifest;
}

function normalizeBytesInput(input, fnName) {
  const direct = toLocalBytes(input);
  if (direct) return direct;
  if (input && typeof input === 'object') {
    const nested = toLocalBytes(input.bytes);
    if (nested) return nested;
  }
  throw protectionError('INPUT_INVALID', `${fnName} expects a Uint8Array or { bytes: Uint8Array }`, 'input');
}

function normalizeHostCrypto(hostCrypto) {
  if (!hostCrypto || typeof hostCrypto !== 'object') {
    throw protectionError('INPUT_INVALID', 'hostCrypto provider object is required', 'input');
  }
  if (typeof hostCrypto.deriveSlotKey !== 'function') {
    throw protectionError('INPUT_INVALID', 'hostCrypto.deriveSlotKey(params) function is required', 'input');
  }
  if (typeof hostCrypto.aeadSeal !== 'function' && typeof hostCrypto.aeadOpen !== 'function') {
    throw protectionError('INPUT_INVALID', 'hostCrypto AEAD callbacks are required', 'input');
  }
  const randomBytes =
    typeof hostCrypto.randomBytes === 'function'
      ? hostCrypto.randomBytes.bind(hostCrypto)
      : (length) => {
          if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
            throw protectionError('PROVIDER_FAILED', 'hostCrypto.randomBytes or globalThis.crypto.getRandomValues required', 'kdf');
          }
          return globalThis.crypto.getRandomValues(new Uint8Array(length));
        };
  return {
    async randomBytes(length) {
      const out = await randomBytes(length);
      const bytes = toLocalBytes(out);
      if (!bytes || bytes.length !== length) {
        throw protectionError('PROVIDER_FAILED', `randomBytes(${length}) must return a ${length}-byte Uint8Array`, 'kdf');
      }
      return bytes;
    },
    async deriveSlotKey(args) {
      let raw;
      try {
        raw = await hostCrypto.deriveSlotKey(args);
      } catch (err) {
        throw protectionError('KDF_UNAVAILABLE', err?.message || 'hostCrypto.deriveSlotKey failed', 'kdf', err);
      }
      const bytes = toLocalBytes(raw);
      if (!bytes || bytes.length !== 32) {
        throw protectionError('KDF_UNAVAILABLE', 'hostCrypto.deriveSlotKey must return a 32-byte Uint8Array', 'kdf');
      }
      return bytes;
    },
    async wrapKey(args) {
      if (typeof hostCrypto.wrapKey === 'function') {
        const raw = await hostCrypto.wrapKey(args);
        const bytes = toLocalBytes(raw);
        if (!bytes || bytes.length !== 40) {
          throw protectionError('ENVELOPE_INVALID', 'hostCrypto.wrapKey must return a 40-byte AES-256-KW Uint8Array', 'envelope');
        }
        return bytes;
      }
      return aes256Wrap(args.kek, args.cek);
    },
    async unwrapKey(args) {
      try {
        if (typeof hostCrypto.unwrapKey === 'function') {
          const raw = await hostCrypto.unwrapKey(args);
          const bytes = toLocalBytes(raw);
          if (!bytes || bytes.length !== 32) {
            throw new Error('Invalid unwrapped CEK length');
          }
          return bytes;
        }
        return aes256Unwrap(args.kek, args.wrappedKey);
      } catch (err) {
        throw protectionError('AUTHENTICATION_FAILED', 'Key unwrap failed for selected slot', 'authentication', err);
      }
    },
    async aeadSeal(args) {
      if (typeof hostCrypto.aeadSeal !== 'function') {
        throw protectionError('INPUT_INVALID', 'hostCrypto.aeadSeal is required for encryption', 'input');
      }
      const raw = await hostCrypto.aeadSeal(args);
      const combined = toLocalBytes(raw);
      if (combined) {
        if (combined.length < 16) {
          throw protectionError('ENVELOPE_INVALID', 'Combined AEAD output must include 16-byte GCM tag', 'envelope');
        }
        return {
          ciphertext: new Uint8Array(combined.subarray(0, combined.length - 16)),
          tag: new Uint8Array(combined.subarray(combined.length - 16)),
        };
      }
      const ct = raw && typeof raw === 'object' ? toLocalBytes(raw.ciphertext) : null;
      const tag = raw && typeof raw === 'object' ? toLocalBytes(raw.tag) : null;
      if (ct && tag) {
        if (tag.length !== 16) {
          throw protectionError('ENVELOPE_INVALID', 'AES-256-GCM tag must be 16 bytes', 'envelope');
        }
        return { ciphertext: ct, tag };
      }
      throw protectionError(
        'ENVELOPE_INVALID',
        'hostCrypto.aeadSeal must return { ciphertext, tag } or combined ciphertext||tag Uint8Array',
        'envelope',
      );
    },
    async aeadOpen(args) {
      if (typeof hostCrypto.aeadOpen !== 'function') {
        throw protectionError('INPUT_INVALID', 'hostCrypto.aeadOpen is required for decryption', 'input');
      }
      let raw;
      try {
        raw = await hostCrypto.aeadOpen(args);
      } catch (err) {
        throw protectionError('AUTHENTICATION_FAILED', 'AEAD authentication failed', 'authentication', err);
      }
      const bytes = toLocalBytes(raw);
      if (!bytes) {
        throw protectionError('AUTHENTICATION_FAILED', 'hostCrypto.aeadOpen must return a Uint8Array', 'authentication');
      }
      return bytes;
    },
  };
}

function normalizePasswordSecret(rawPassword, ownedBuffers) {
  if (typeof rawPassword === 'string') {
    if (!rawPassword.isWellFormed() || rawPassword.length === 0) {
      throw protectionError('INPUT_INVALID', 'Password must be a non-empty well-formed UTF-8 string or Uint8Array', 'input');
    }
    const bytes = B.utf8(rawPassword);
    if (bytes.length > MAX_PASSWORD_BYTES) {
      bytes.fill(0);
      throw protectionError('INPUT_INVALID', 'Password exceeds maximum byte length', 'input');
    }
    ownedBuffers.push(bytes);
    return { text: rawPassword, bytes };
  }
  if (rawPassword instanceof Uint8Array) {
    if (rawPassword.length === 0 || rawPassword.length > MAX_PASSWORD_BYTES) {
      throw protectionError('INPUT_INVALID', 'Password bytes must be non-empty and within 1 MiB', 'input');
    }
    const bytes = new Uint8Array(rawPassword);
    ownedBuffers.push(bytes);
    let text;
    try {
      text = utf8Decoder.decode(bytes);
    } catch (err) {
      throw protectionError('INPUT_INVALID', 'Password bytes must be valid UTF-8', 'input', err);
    }
    return { text, bytes };
  }
  throw protectionError('CREDENTIAL_REQUIRED', 'Password is required for slot key derivation', 'credential');
}

function normalizeProtectionOptions(options, sourceManifest, ownedBuffers) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw protectionError('INPUT_INVALID', 'protection options object is required', 'input');
  }
  const assetUid = options.asset_uid ?? sourceManifest.asset_uid;
  if (typeof assetUid !== 'string' || !C.strict.identifier(assetUid)) {
    throw protectionError('DECLARATION_INVALID', 'Valid asset_uid Identifier is required', 'declaration');
  }
  if (Object.hasOwn(sourceManifest, 'asset_uid') && sourceManifest.asset_uid !== assetUid) {
    throw protectionError('DECLARATION_CONFLICT', 'options.asset_uid conflicts with source manifest.asset_uid', 'declaration');
  }

  const rawEntitlement = options.entitlement ?? { profile: 'password', offline: true, revocable: false };
  if (!rawEntitlement || typeof rawEntitlement !== 'object' || Array.isArray(rawEntitlement)) {
    throw protectionError('DECLARATION_INVALID', 'entitlement must be an object', 'declaration');
  }
  const entKeys = Object.keys(rawEntitlement);
  if (
    !Object.hasOwn(rawEntitlement, 'profile') ||
    entKeys.some((k) => !['profile', 'offline', 'revocable'].includes(k)) ||
    ['offline', 'revocable'].some((k) => Object.hasOwn(rawEntitlement, k) && typeof rawEntitlement[k] !== 'boolean')
  ) {
    throw protectionError('DECLARATION_INVALID', 'Invalid entitlement shape', 'declaration');
  }
  if (rawEntitlement.profile !== 'password' || rawEntitlement.offline === false || rawEntitlement.revocable === true) {
    throw protectionError(
      'DECLARATION_CONFLICT',
      'kdna.envelope.aead/0.1.0 requires entitlement.profile === "password", offline !== false, revocable !== true',
      'authorization',
    );
  }
  const entitlement = C.strict.copyJson(rawEntitlement);

  const checksums = options.checksums === undefined ? true : options.checksums;
  if (typeof checksums !== 'boolean') {
    throw protectionError('INPUT_INVALID', 'options.checksums must be a boolean', 'input');
  }

  const compression = options.compression ?? 'none';
  if (!['none', 'rfc0024-tier0', 'rfc0024-tier1'].includes(compression)) {
    throw protectionError('INPUT_INVALID', 'options.compression must be none, rfc0024-tier0, or rfc0024-tier1', 'input');
  }
  const deflateNonSection =
    options.deflateNonSection === true || compression === 'rfc0024-tier0' || compression === 'rfc0024-tier1';
  if (options.deflateNonSection !== undefined && typeof options.deflateNonSection !== 'boolean') {
    throw protectionError('INPUT_INVALID', 'options.deflateNonSection must be a boolean', 'input');
  }
  const deflateLevel = options.deflateLevel ?? 6;
  if (!Number.isInteger(deflateLevel) || deflateLevel < 1 || deflateLevel > 9) {
    throw protectionError('INPUT_INVALID', 'options.deflateLevel must be an integer between 1 and 9', 'input');
  }

  const rawSlots =
    options.slots !== undefined
      ? options.slots
      : options.password !== undefined
        ? [{ slot: 'primary', kdf_profile: options.kdf_profile ?? 'scrypt-sha256', password: options.password }]
        : null;

  if (!Array.isArray(rawSlots) || rawSlots.length < 1 || rawSlots.length > 16) {
    throw protectionError('INPUT_INVALID', 'options.slots must be an array of 1..16 slot descriptors', 'input');
  }

  const seenSlots = new Set();
  const slots = rawSlots.map((rawSlot, index) => {
    if (!rawSlot || typeof rawSlot !== 'object' || Array.isArray(rawSlot)) {
      throw protectionError('INPUT_INVALID', `slots[${index}] must be an object`, 'input');
    }
    const slotName = rawSlot.slot;
    if (typeof slotName !== 'string' || !C.strict.identifier(slotName) || seenSlots.has(slotName)) {
      throw protectionError('INPUT_INVALID', `slots[${index}].slot must be a unique Core Identifier`, 'input');
    }
    seenSlots.add(slotName);
    const kdfProfile = rawSlot.kdf_profile ?? 'scrypt-sha256';
    if (!['scrypt-sha256', 'argon2id'].includes(kdfProfile)) {
      throw protectionError('PROFILE_UNSUPPORTED', `Unsupported slot kdf_profile: ${String(kdfProfile)}`, 'envelope');
    }
    let suppliedSalt = null;
    if (rawSlot.salt !== undefined) {
      if (rawSlot.salt instanceof Uint8Array) {
        if (rawSlot.salt.length !== 16) {
          throw protectionError('ENVELOPE_INVALID', `slots[${index}].salt must be 16 bytes`, 'envelope');
        }
        suppliedSalt = new Uint8Array(rawSlot.salt);
      } else if (typeof rawSlot.salt === 'string') {
        suppliedSalt = decode64Bytes(rawSlot.salt, 16);
      } else {
        throw protectionError('INPUT_INVALID', `slots[${index}].salt must be 16-byte Uint8Array or base64`, 'input');
      }
    }

    let rawPw = rawSlot.password;
    if (rawPw === undefined && Array.isArray(options.passwords)) {
      const pwEntry = options.passwords[index];
      if (pwEntry && typeof pwEntry === 'object' && !Array.isArray(pwEntry) && !(pwEntry instanceof Uint8Array)) {
        if (pwEntry.slot !== undefined && pwEntry.slot !== slotName) {
          throw protectionError('INPUT_INVALID', `passwords[${index}].slot does not match slots[${index}].slot`, 'input');
        }
        rawPw = pwEntry.password;
      } else {
        rawPw = pwEntry;
      }
    }
    if (rawPw === undefined && rawSlots.length === 1 && options.password !== undefined) {
      rawPw = options.password;
    }

    const secret = normalizePasswordSecret(rawPw, ownedBuffers);
    return {
      slot: slotName,
      kdf_profile: kdfProfile,
      salt: suppliedSalt,
      secret,
    };
  });

  return {
    asset_uid: assetUid,
    entitlement,
    checksums,
    slots,
    containerCompression: deflateNonSection
      ? { compression: 'rfc0024-tier0', deflateLevel }
      : {},
  };
}

function makeChecksumsDocument1(entries, manifest, E) {
  const names = D.runtimeEntryNames(entries, manifest);
  return {
    profile: 'kdna.checksums.document/1',
    profile_version: '1.0.0',
    algorithm: 'sha256',
    digest_profile: 'kdna.digest-basis.runtime-entry-set',
    digest_profile_version: '0.2.0',
    covered_entries: names,
    entries: names.map((name) => ({
      name,
      bytes: entries[name].length,
      digest: D.digest(entries[name]),
    })),
    entry_set_digest: E,
  };
}

function parseKdsigBundle(raw) {
  if (raw.length < 3 || raw.length > 1048576) {
    throw protectionError('SIGNATURE_INVALID', 'Invalid signature.kdsig byte length', 'integrity');
  }
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    throw protectionError('SIGNATURE_INVALID', 'BOM forbidden in signature.kdsig', 'integrity');
  }
  let value;
  try {
    value = C.strict.parseJson(raw);
  } catch {
    throw protectionError('SIGNATURE_INVALID', 'Invalid JSON in signature.kdsig', 'integrity');
  }
  const fields = ['algorithm', 'content_digest', 'profile', 'profile_version', 'public_key', 'signature'];
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((k) => Object.hasOwn(value, k) && typeof value[k] === 'string')
  ) {
    throw protectionError('SIGNATURE_INVALID', 'Invalid signature.kdsig structure', 'integrity');
  }
  if (
    !/^sha256:[0-9a-f]{64}$/.test(value.content_digest) ||
    !/^[0-9a-f]{64}$/.test(value.public_key) ||
    !/^[0-9a-f]{128}$/.test(value.signature)
  ) {
    throw protectionError('SIGNATURE_INVALID', 'Invalid signature.kdsig hex/digest fields', 'integrity');
  }
  if (value.profile !== 'kdsig.ed25519' || value.profile_version !== '0.1.0' || value.algorithm !== 'ed25519') {
    throw protectionError('PROFILE_UNSUPPORTED', 'Unsupported signature.kdsig profile', 'integrity');
  }
  return value;
}

function isChecksumsDocument1Shape(value) {
  if (checksumsShape(value)) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.entries)) return false;
  let adjusted = false;
  const normalized = value.entries.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
    const cap = row.name === 'payload.kdnab' ? 25165824 : 16777216;
    if (Number.isSafeInteger(row.bytes) && row.bytes > 8388608 && row.bytes <= cap) {
      adjusted = true;
      return { ...row, bytes: 1 };
    }
    return row;
  });
  return adjusted && checksumsShape({ ...value, entries: normalized });
}

async function verifyProtectedIntegrity(entries, manifest, E, policy) {
  const integrity = {
    checksums: 'absent',
    signature: 'absent',
    signature_content_digest: null,
    public_key: null,
  };
  if (Object.hasOwn(entries, 'checksums.json')) {
    const raw = entries['checksums.json'];
    let value;
    try {
      if (raw.length > 1048576) throw new Error('checksums too large');
      value = C.strict.parseJson(raw);
    } catch {
      throw protectionError('CHECKSUMS_INVALID', 'Invalid checksums.json', 'integrity');
    }
    if (value?.profile !== 'kdna.checksums.document/1' || value?.profile_version !== '1.0.0') {
      throw protectionError('PROFILE_UNSUPPORTED', 'Unsupported checksums.json profile', 'integrity');
    }
    if (!isChecksumsDocument1Shape(value) || C.strict.canonicalJson(value) !== C.strict.canonicalJson(makeChecksumsDocument1(entries, manifest, E))) {
      throw protectionError('CHECKSUMS_INVALID', 'checksums.json mismatch against observed runtime entries', 'integrity');
    }
    integrity.checksums = 'verified_document_1';
  }
  if (Object.hasOwn(entries, 'signature.kdsig')) {
    const bundle = parseKdsigBundle(entries['signature.kdsig']);
    if (policy.expectedPublicKeyHex !== null && bundle.public_key !== policy.expectedPublicKeyHex) {
      throw protectionError('SIGNATURE_PIN_MISMATCH', 'signature.kdsig public_key does not match expectedPublicKeyHex', 'integrity');
    }
    const signatureDigest = D.digest(signatureContentPreimage(entries));
    if (bundle.content_digest !== signatureDigest) {
      throw protectionError('SIGNATURE_INVALID', 'signature.kdsig content_digest mismatch', 'integrity');
    }
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.verify !== 'function') {
      throw protectionError('PROVIDER_FAILED', 'WebCrypto Ed25519 required to verify signature.kdsig', 'integrity');
    }
    const key = await subtle.importKey('raw', B.fromHex(bundle.public_key), 'Ed25519', false, ['verify']);
    const ok = await subtle.verify('Ed25519', key, B.fromHex(bundle.signature), B.utf8('kdsig.ed25519:0.1.0:' + signatureDigest));
    if (ok !== true) {
      throw protectionError('SIGNATURE_INVALID', 'signature.kdsig Ed25519 verification failed', 'integrity');
    }
    integrity.signature = policy.expectedPublicKeyHex === null ? 'verified_self_key' : 'verified_pinned_key';
    integrity.signature_content_digest = signatureDigest;
    integrity.public_key = bundle.public_key;
  } else if (policy.requireSignature || policy.expectedPublicKeyHex !== null) {
    throw protectionError('SIGNATURE_INVALID', 'Required signature.kdsig is absent', 'integrity');
  }
  return integrity;
}

function readPublicSectionsSource(sourceBytes) {
  const metadata = [];
  const entries = parseSectionContainer(sourceBytes, inflate, metadata);
  const manifest = C.strict.parseJson(entries['kdna.json']);
  C.assertLoaderCompatible(manifest);
  C.validate('Manifest06Candidate', manifest);
  if (manifest.payload.encoding === 'strict-cbor-frames-compressed/1' && sourceBytes.length > LIMITS.compressedContainer) {
    C.need(false, 'READ_CORE_INVALID');
  }
  if (manifest.payload.encrypted || manifest.encryption || manifest.entitlement) {
    throw protectionError('DECLARATION_CONFLICT', 'Input is already protected; use produceProtectedSectionRevisionBytesWithHostCrypto', 'declaration');
  }
  const restored = restoreWholeFrames(entries, manifest);
  const payload = reconstructPayload(restored.ir);
  validateDecodedPayload(manifest, payload);
  const ir = C.strict.freezeVerified({ ...buildIR(manifest, payload, entries), tuple: C.strict.copyJson(tuple) });
  if (D.digestCanonical(ir) !== D.digestCanonical(restored.ir)) {
    throw protectionError('INPUT_INVALID', 'Source container IR digest mismatch', 'input');
  }
  const observed = observeWhole(sourceBytes, entries, manifest, restored.pack_names);
  assertContentBindings(manifest, observed.C);
  if (Object.hasOwn(entries, 'checksums.json')) {
    verifyChecksums(entries, observed, 'capture:host-crypto-source', D.digest(entries['kdna.json']));
  }
  const packs = metadata.filter((r) => r.name.startsWith('sections/')).map((r) => r.name);
  if ((payload.resources ?? []).some((r) => packs.includes(r.entry))) {
    throw protectionError('DECLARATION_CONFLICT', 'Resource entries cannot reference encrypted sections/* packs', 'declaration');
  }
  return { manifest, payload, ir, entries, metadata, packs, observed };
}

async function sealPasswordEnvelope(logicalBytes, manifest, normalizedSlots, provider) {
  const cek = await provider.randomBytes(32);
  const iv = await provider.randomBytes(12);
  try {
    const usedSalts = new Set();
    const keySlots = [];
    for (let index = 0; index < normalizedSlots.length; index++) {
      const slotSpec = normalizedSlots[index];
      const saltBytes = slotSpec.salt ? new Uint8Array(slotSpec.salt) : await provider.randomBytes(16);
      const saltB64 = encode64Bytes(saltBytes);
      if (usedSalts.has(saltB64)) {
        saltBytes.fill(0);
        throw protectionError('ENVELOPE_INVALID', 'Per-slot 16-byte salts must be unique across key_slots', 'envelope');
      }
      usedSalts.add(saltB64);

      const kdfParams =
        slotSpec.kdf_profile === 'scrypt-sha256'
          ? { N: 32768, r: 8, p: 1, salt: saltB64 }
          : { t: 3, m: 65536, p: 4, dkLen: 32, salt: saltB64 };

      let kek = null;
      try {
        kek = await provider.deriveSlotKey({
          password: slotSpec.secret.text,
          passwordBytes: new Uint8Array(slotSpec.secret.bytes),
          salt: new Uint8Array(saltBytes),
          kdf_profile: slotSpec.kdf_profile,
          kdf_params: C.strict.copyJson(kdfParams),
          slot: slotSpec.slot,
          slotIndex: index,
        });
        const wrappedBytes = await provider.wrapKey({
          kek,
          cek: new Uint8Array(cek),
          slot: slotSpec.slot,
          slotIndex: index,
        });
        keySlots.push({
          slot: slotSpec.slot,
          kdf_profile: slotSpec.kdf_profile,
          kdf_params: kdfParams,
          wrap: 'AES-256-KW',
          wrapped_key: encode64Bytes(wrappedBytes),
        });
      } finally {
        kek?.fill(0);
        saltBytes.fill(0);
      }
    }

    const aad = passwordAadBytes(manifest);
    const { ciphertext, tag } = await provider.aeadSeal({
      key: new Uint8Array(cek),
      iv: new Uint8Array(iv),
      plaintext: new Uint8Array(logicalBytes),
      aad,
    });

    const envelope = {
      profile: 'kdna.envelope.aead',
      profile_version: '0.1.0',
      alg: 'AES-256-GCM',
      key_wrapping: 'AES-256-KW',
      kdf_profile: keySlots[0].kdf_profile,
      key_slots: keySlots,
      iv: encode64Bytes(iv),
      tag: encode64Bytes(tag),
      ciphertext: encode64Bytes(ciphertext),
    };
    validateEnvelopeShape(envelope, AEAD_PROFILE);
    return envelope;
  } finally {
    cek.fill(0);
    iv.fill(0);
  }
}

async function packProtectedContainer({
  baseEntries,
  baseMetadata,
  removedNames,
  manifest,
  payload,
  logicalBytes,
  protectionConfig,
  provider,
}) {
  const entries = Object.create(null);
  for (const [name, bytes] of Object.entries(baseEntries)) {
    if (name === 'checksums.json' || name === 'signature.kdsig' || removedNames.has(name)) continue;
    entries[name] = new Uint8Array(bytes);
  }

  const envelope = await sealPasswordEnvelope(logicalBytes, manifest, protectionConfig.slots, provider);
  entries['payload.kdnab'] = encodeEnvelope(envelope);
  entries['kdna.json'] = B.utf8(JSON.stringify(manifest));

  const contentDigest = D.digest(D.contentTreePreimage(entries));
  const hasRootC = Object.hasOwn(manifest, 'content_digest');
  const hasAuthorC = Object.hasOwn(manifest.authoring ?? {}, 'content_digest');
  if (hasRootC || hasAuthorC) {
    if (hasRootC) manifest.content_digest = contentDigest;
    if (hasAuthorC) manifest.authoring.content_digest = contentDigest;
    entries['kdna.json'] = B.utf8(JSON.stringify(manifest));
  }

  const E = D.digest(D.runtimeEntryPreimage(entries, manifest));
  if (protectionConfig.checksums) {
    entries['checksums.json'] = B.utf8(JSON.stringify(makeChecksumsDocument1(entries, manifest, E)));
  }

  const members = [];
  for (const row of baseMetadata) {
    if (Object.hasOwn(entries, row.name)) {
      members.push({ name: row.name, type: 'file', mode: row.mode || 0o100644, bytes: entries[row.name] });
    }
  }
  const preferredOrder = ['mimetype', 'kdna.json', 'payload.kdnab', 'checksums.json'];
  for (const name of preferredOrder) {
    if (Object.hasOwn(entries, name) && !members.some((m) => m.name === name)) {
      members.push({ name, type: 'file', mode: 0o100644, bytes: entries[name] });
    }
  }
  for (const [name, bytes] of Object.entries(entries)) {
    if (!members.some((m) => m.name === name)) {
      members.push({ name, type: 'file', mode: 0o100644, bytes });
    }
  }
  if (members.length > LIMITS.entries) {
    throw protectionError('ENVELOPE_INVALID', 'Protected container member count exceeds limit', 'output');
  }

  const bytes = encodeStoredBytes(members, protectionConfig.containerCompression);
  const verified = await openProtectedSectionBytesWithHostCrypto(
    bytes,
    {
      password: protectionConfig.slots[0].secret.text,
      slotIndex: 0,
      signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
    },
    provider,
  );
  if (verified.digests.E !== E || !B.equal(verified.plaintext_payload.bytes, logicalBytes)) {
    throw protectionError('ENVELOPE_INVALID', 'Protected container self-verification mismatch', 'output');
  }
  if (D.digestCanonical(verified.payload) !== D.digestCanonical(payload)) {
    throw protectionError('ENVELOPE_INVALID', 'Protected container decoded payload mismatch', 'output');
  }

  return {
    bytes,
    verified,
    slots: envelope.key_slots.map((s, idx) =>
      C.strict.freeze({ slotIndex: idx, slot: s.slot, kdf_profile: s.kdf_profile }),
    ),
  };
}

async function protectSectionBytesWithHostCrypto(input, options, hostCrypto) {
  const ownedBuffers = [];
  try {
    const sourceBytes = normalizeBytesInput(input, 'protectSectionBytesWithHostCrypto');
    const provider = normalizeHostCrypto(hostCrypto);
    let source = readPublicSectionsSource(sourceBytes);
    const protectionConfig = normalizeProtectionOptions(options, source.manifest, ownedBuffers);

    const manifest = C.strict.copyJson(source.manifest);
    manifest.asset_uid = protectionConfig.asset_uid;
    manifest.access = 'licensed';
    manifest.entitlement = C.strict.copyJson(protectionConfig.entitlement);
    manifest.representation_profile = PROTECTED_REP_PROFILE;
    manifest.payload = { path: 'payload.kdnab', encoding: 'cbor', encrypted: true };
    manifest.encryption = {
      profile: 'kdna.envelope.aead',
      profile_version: '0.1.0',
      encrypted_entries: ['payload.kdnab'],
    };
    delete manifest.representation_metadata;
    delete manifest.representation_origin;
    const packSet = new Set(source.packs);
    manifest.runtime.mandatory_entries = [
      ...new Set(manifest.runtime.mandatory_entries.map((name) => (packSet.has(name) ? 'payload.kdnab' : name))),
    ];
    validateProtectedManifest06(manifest);
    validateDecodedPayload(manifest, source.payload);

    const logicalBytes = new Uint8Array(encoder.encode(source.payload));
    ownedBuffers.push(logicalBytes);

    const packBaseEntries = source.entries;
    const packBaseMeta = source.metadata;
    const packPayload = source.payload;
    source = null;

    const packed = await packProtectedContainer({
      baseEntries: packBaseEntries,
      baseMetadata: packBaseMeta,
      removedNames: packSet,
      manifest,
      payload: packPayload,
      logicalBytes,
      protectionConfig,
      provider,
    });

    return Object.freeze({
      status: 'produced',
      bytes: packed.bytes,
      manifest: packed.verified.manifest,
      asset: packed.verified.asset,
      tuple: packed.verified.tuple,
      ir_digest: packed.verified.ir_digest,
      digests: packed.verified.digests,
      E_profile: E_PROFILE_02,
      slots: C.strict.freeze(packed.slots),
    });
  } finally {
    for (const buf of ownedBuffers) buf.fill(0);
  }
}

function normalizeSignaturePolicy(rawPolicy) {
  if (rawPolicy === undefined) {
    return { requireSignature: false, expectedPublicKeyHex: null };
  }
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    throw protectionError('INPUT_INVALID', 'signaturePolicy must be an object', 'input');
  }
  const keys = Object.keys(rawPolicy);
  if (
    keys.some((k) => !['requireSignature', 'expectedPublicKeyHex'].includes(k)) ||
    typeof rawPolicy.requireSignature !== 'boolean' ||
    (rawPolicy.expectedPublicKeyHex !== null &&
      rawPolicy.expectedPublicKeyHex !== undefined &&
      (typeof rawPolicy.expectedPublicKeyHex !== 'string' || !/^[0-9a-f]{64}$/.test(rawPolicy.expectedPublicKeyHex)))
  ) {
    throw protectionError('INPUT_INVALID', 'Invalid signaturePolicy shape', 'input');
  }
  return {
    requireSignature: rawPolicy.requireSignature,
    expectedPublicKeyHex: rawPolicy.expectedPublicKeyHex ?? null,
  };
}

function resolveSelectedSlot(envelope, unlockOptions) {
  const slots = envelope.key_slots;
  const hasIndex = unlockOptions.slotIndex !== undefined;
  const hasName = unlockOptions.slot !== undefined;

  if (hasIndex) {
    if (!Number.isInteger(unlockOptions.slotIndex) || unlockOptions.slotIndex < 0 || unlockOptions.slotIndex >= slots.length) {
      throw protectionError(
        'ENVELOPE_INVALID',
        `slotIndex ${String(unlockOptions.slotIndex)} is out of bounds for ${slots.length} key slot(s)`,
        'envelope',
      );
    }
  }
  if (hasName && (typeof unlockOptions.slot !== 'string' || !C.strict.identifier(unlockOptions.slot))) {
    throw protectionError('ENVELOPE_INVALID', 'slot selector must be a valid Core Identifier', 'envelope');
  }

  let slotIndex = hasIndex ? unlockOptions.slotIndex : 0;
  if (hasName) {
    const foundIndex = slots.findIndex((s) => s.slot === unlockOptions.slot);
    if (foundIndex < 0) {
      throw protectionError('ENVELOPE_INVALID', `Requested key slot "${unlockOptions.slot}" not found`, 'envelope');
    }
    if (hasIndex && foundIndex !== slotIndex) {
      throw protectionError('ENVELOPE_INVALID', 'slotIndex and slot name refer to different key slots', 'envelope');
    }
    slotIndex = foundIndex;
  }

  return { slotIndex, descriptor: slots[slotIndex] };
}

async function openProtectedSectionBytesWithHostCrypto(input, unlockOptions, hostCrypto) {
  const ownedBuffers = [];
  let kek = null;
  let cek = null;
  try {
    const containerBytes = normalizeBytesInput(input, 'openProtectedSectionBytesWithHostCrypto');
    if (!unlockOptions || typeof unlockOptions !== 'object' || Array.isArray(unlockOptions)) {
      throw protectionError('INPUT_INVALID', 'unlockOptions object is required', 'input');
    }
    const provider = normalizeHostCrypto(hostCrypto);
    const secret = normalizePasswordSecret(unlockOptions.password, ownedBuffers);
    const signaturePolicy = normalizeSignaturePolicy(unlockOptions.signaturePolicy);
    const checkedAtMs = unlockOptions.checked_at_ms === undefined ? Date.now() : unlockOptions.checked_at_ms;
    if (!Number.isSafeInteger(checkedAtMs) || checkedAtMs < 0) {
      throw protectionError('INPUT_INVALID', 'checked_at_ms must be a non-negative safe integer', 'input');
    }

    const memberMeta = [];
    const entries = parseContainer(containerBytes, inflate, memberMeta);
    const manifest = C.strict.parseJson(entries['kdna.json']);
    if (manifest?.format_version !== '0.6.0') {
      throw protectionError('PROFILE_UNSUPPORTED', 'openProtectedSectionBytesWithHostCrypto supports Container 0.6.0', 'declaration');
    }
    C.assertLoaderCompatible(manifest);
    validateProtectedManifest06(manifest);

    if (
      manifest.access !== 'licensed' ||
      manifest.payload?.encrypted !== true ||
      manifest.encryption?.profile !== 'kdna.envelope.aead' ||
      manifest.encryption?.profile_version !== '0.1.0' ||
      JSON.stringify(manifest.encryption?.encrypted_entries) !== '["payload.kdnab"]' ||
      manifest.entitlement?.profile !== 'password'
    ) {
      throw protectionError('DECLARATION_INVALID', 'Invalid kdna.envelope.aead/0.1.0 manifest declaration', 'declaration');
    }
    if (manifest.entitlement.offline === false || manifest.entitlement.revocable === true) {
      throw protectionError('DECLARATION_CONFLICT', 'Password envelope cannot declare offline:false or revocable:true', 'authorization');
    }

    const digests = {
      A: D.digest(containerBytes),
      C: D.digest(D.contentTreePreimage(entries)),
      E: D.digest(D.runtimeEntryPreimage(entries, manifest)),
    };
    assertContentBindings(manifest, digests.C);
    const integrity = await verifyProtectedIntegrity(entries, manifest, digests.E, signaturePolicy);

    const envelope = validateEnvelopeShape(decodeEnvelope(entries['payload.kdnab']), AEAD_PROFILE);
    const { slotIndex, descriptor } = resolveSelectedSlot(envelope, unlockOptions);

    const saltBytes = decode64Bytes(descriptor.kdf_params.salt, 16);
    const wrappedKeyBytes = decode64Bytes(descriptor.wrapped_key, 40);
    const ivBytes = decode64Bytes(envelope.iv, 12);
    const tagBytes = decode64Bytes(envelope.tag, 16);
    const ciphertextBytes = decode64Bytes(envelope.ciphertext);
    ownedBuffers.push(saltBytes);

    kek = await provider.deriveSlotKey({
      password: secret.text,
      passwordBytes: new Uint8Array(secret.bytes),
      salt: new Uint8Array(saltBytes),
      kdf_profile: descriptor.kdf_profile,
      kdf_params: C.strict.copyJson(descriptor.kdf_params),
      slot: descriptor.slot,
      slotIndex,
    });
    cek = await provider.unwrapKey({
      kek,
      wrappedKey: wrappedKeyBytes,
      slot: descriptor.slot,
      slotIndex,
    });

    const aad = passwordAadBytes(manifest);
    const combined = B.concat([ciphertextBytes, tagBytes]);
    const plaintext = await provider.aeadOpen({
      key: new Uint8Array(cek),
      iv: ivBytes,
      ciphertext: ciphertextBytes,
      tag: tagBytes,
      combined,
      aad,
    });

    const payload = decodeValidatedPayload(manifest, plaintext);
    const ir = C.strict.freezeVerified({ ...buildIR(manifest, payload, entries), tuple: C.strict.copyJson(tuple) });
    C.validateKnownStrict('CanonicalIR06Candidate', ir);
    const irDigest = D.digestCanonical(ir);

    const selection = C.strict.freeze({
      slotIndex,
      slot: descriptor.slot,
      kdf_profile: descriptor.kdf_profile,
    });
    const observation = C.strict.freeze({
      kind: 'consumer_unlock_observation',
      proof: 'observation_not_authority',
      checked_at_ms: checkedAtMs,
      selection,
    });
    const originalMembers = Object.freeze(
      memberMeta.map((row) =>
        Object.freeze({
          name: row.name,
          type: row.type,
          mode: row.mode,
          bytes: new Uint8Array(entries[row.name]),
        }),
      ),
    );
    const plaintextCopy = new Uint8Array(plaintext);
    plaintext.fill(0);

    return Object.freeze({
      status: 'opened',
      manifest: C.strict.freeze(manifest),
      payload: C.strict.freeze(payload),
      asset: C.strict.freeze(C.strict.copyJson(payload.asset)),
      tuple: C.strict.freeze(C.strict.copyJson(tuple)),
      ir: C.strict.freeze(ir),
      ir_digest: irDigest,
      digests: C.strict.freeze(digests),
      E_profile: E_PROFILE_02,
      integrity: C.strict.freeze(integrity),
      slot_selection: selection,
      observation,
      plaintext_payload: Object.freeze({
        entry: 'payload.kdnab',
        bytes: plaintextCopy,
        sha256: D.digest(plaintextCopy),
      }),
      original_members: originalMembers,
    });
  } finally {
    kek?.fill(0);
    cek?.fill(0);
    for (const buf of ownedBuffers) buf.fill(0);
  }
}

async function produceProtectedSectionRevisionBytesWithHostCrypto(
  input,
  unlockOptions,
  editsInput,
  protectionOptions,
  hostCrypto,
) {
  const ownedBuffers = [];
  let opened = null;
  try {
    const provider = normalizeHostCrypto(hostCrypto);
    opened = await openProtectedSectionBytesWithHostCrypto(input, unlockOptions, provider);

    const edits = editsInput === undefined || editsInput === null ? {} : C.strict.copyJson(editsInput);
    if (!edits || typeof edits !== 'object' || Array.isArray(edits) || Object.keys(edits).some((k) => !['manifest', 'payload'].includes(k))) {
      throw protectionError('INPUT_INVALID', 'edits must be an object with optional manifest and/or payload', 'input');
    }

    const baseManifest = Object.hasOwn(edits, 'manifest') ? C.strict.copyJson(edits.manifest) : C.strict.copyJson(opened.manifest);
    const protectionConfig = normalizeProtectionOptions(protectionOptions, baseManifest, ownedBuffers);

    baseManifest.format_version = tuple.container;
    baseManifest.asset_uid = protectionConfig.asset_uid;
    baseManifest.access = 'licensed';
    baseManifest.entitlement = C.strict.copyJson(protectionConfig.entitlement);
    baseManifest.representation_profile = PROTECTED_REP_PROFILE;
    baseManifest.payload = { path: 'payload.kdnab', encoding: 'cbor', encrypted: true };
    baseManifest.encryption = {
      profile: 'kdna.envelope.aead',
      profile_version: '0.1.0',
      encrypted_entries: ['payload.kdnab'],
    };
    delete baseManifest.representation_metadata;
    delete baseManifest.representation_origin;

    validateProtectedManifest06(baseManifest);

    const baseEntries = Object.create(null);
    const baseMeta = [];
    for (const row of opened.original_members) {
      baseEntries[row.name] = new Uint8Array(row.bytes);
      baseMeta.push({ name: row.name, type: row.type, mode: row.mode });
    }

    const candidatePayload = Object.hasOwn(edits, 'payload') ? C.strict.copyJson(edits.payload) : C.strict.copyJson(opened.payload);
    const validatedPayload = validateDecodedPayload(baseManifest, candidatePayload);
    const ir = C.strict.freezeVerified({ ...buildIR(baseManifest, validatedPayload, baseEntries), tuple: C.strict.copyJson(tuple) });
    C.validateKnownStrict('CanonicalIR06Candidate', ir);

    const hasPayloadEdit = Object.hasOwn(edits, 'payload');
    const logicalBytes = hasPayloadEdit
      ? new Uint8Array(encoder.encode(validatedPayload))
      : new Uint8Array(opened.plaintext_payload.bytes);
    if (hasPayloadEdit) C.decode(logicalBytes);
    ownedBuffers.push(logicalBytes);

    const packed = await packProtectedContainer({
      baseEntries,
      baseMetadata: baseMeta,
      removedNames: new Set(),
      manifest: baseManifest,
      payload: validatedPayload,
      logicalBytes,
      protectionConfig,
      provider,
    });

    return Object.freeze({
      status: 'revision_produced',
      bytes: packed.bytes,
      source_A: opened.digests.A,
      manifest: packed.verified.manifest,
      payload: packed.verified.payload,
      asset: packed.verified.asset,
      tuple: packed.verified.tuple,
      ir: packed.verified.ir,
      ir_digest: packed.verified.ir_digest,
      digests: packed.verified.digests,
      E_profile: E_PROFILE_02,
      payload_source: hasPayloadEdit ? 'explicit_edit' : 'original_decrypted_cbor',
      slots: C.strict.freeze(packed.slots),
    });
  } finally {
    opened?.plaintext_payload?.bytes?.fill(0);
    for (const buf of ownedBuffers) buf.fill(0);
  }
}

module.exports = {
  protectSectionBytesWithHostCrypto,
  openProtectedSectionBytesWithHostCrypto,
  produceProtectedSectionRevisionBytesWithHostCrypto,
};
