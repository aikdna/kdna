'use strict';

const { Encoder } = require('cbor-x/index-no-eval');
const { deflateRaw } = require('pako/lib/deflate.js');
const { RFC0024_TIER1_MIN_LOADER_VERSION, compareLoaderVersions } = require('../loader-compatibility.js');
const C = require('./browser-native/section-common.js');
const B = require('./browser-native/bytes.js');
const D = require('./browser-native/digests.js');
const Codec = require('./browser-native/section-scope-codec.js');
const metadataCodec = require('./browser-native/section-metadata-codec.js');
const { parseSectionContainer, LIMITS } = require('./browser-native/section-container.js');
const { encodeStoredBytes } = require('./browser-native/container-writer-browser.js');
const { inflate } = require('./browser-native/portable-inflate.js');
const { restoreWholeFrames } = require('./browser-native/section-frame-graph.js');
const { reconstructPayload } = require('./browser-native/section-reconstruct.js');
const { observeWhole, observeE } = require('./browser-native/section-digests.js');
const { verifyChecksums } = require('./browser-native/section-checksums.js');
const { validateDecodedPayload, assertContentBindings } = require('./browser-native/semantic-admission.js');
const { buildIR } = require('./browser-native/canonical-ir.js');
const nativeTypes = require('./native-types.generated.json');

let _creationValidators = null;
const getCreationValidators = () =>
  _creationValidators ?? (_creationValidators = require('./creation06/validators.cjs'));

const encoder = new Encoder({
  useRecords: false,
  mapsAsObjects: true,
  structuredClone: false,
  alwaysUseFloat: true,
});

const tuple = C.contract.module.versionTuple;
const MIMETYPE_BYTES = B.utf8('application/vnd.kdna.asset');
const CHECKSUMS_DOC2_PROFILE = 'kdna.checksums.document/2';
const CHECKSUMS_DOC2_VERSION = '2.0.0-candidate';

function creationError(code, message, stage = 'input') {
  const err = new Error(message || code);
  err.code = code;
  err.stage = stage;
  return err;
}

function validateCreationScalars(value, shape, depth = 0) {
  if (depth > 64) throw creationError('SOURCE_INPUT_INVALID', 'Maximum JSON nesting depth exceeded');
  if (!shape || shape === false) return;
  if (shape.$ref) {
    const name = shape.$ref.slice(8);
    if (name === 'Identifier' && !C.strict.identifier(value)) {
      throw creationError('SOURCE_INPUT_INVALID', `Invalid Core Identifier: ${String(value)}`);
    }
    if (['EntryName', 'RuntimeMandatoryEntryName'].includes(name) && !C.strict.entryName(value)) {
      throw creationError('SOURCE_INPUT_INVALID', `Invalid entry name: ${String(value)}`);
    }
    if (name === 'Timestamp' && !C.strict.validTimestamp(value)) {
      throw creationError('SOURCE_INPUT_INVALID', `Invalid timestamp: ${String(value)}`);
    }
    return validateCreationScalars(value, nativeTypes[name], depth);
  }
  if (typeof value === 'string' && !C.strict.scalarString(value)) {
    throw creationError('SOURCE_INPUT_INVALID', 'Invalid scalar string');
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(shape.properties ?? {})) {
      if (Object.hasOwn(value, key)) validateCreationScalars(value[key], item, depth + 1);
    }
    if (Array.isArray(value) && shape.items) {
      for (const item of value) validateCreationScalars(item, shape.items, depth + 1);
    }
  }
  for (const item of shape.allOf ?? []) validateCreationScalars(value, item, depth);
  for (const item of shape.oneOf ?? shape.anyOf ?? []) {
    const resolved = item.$ref ? nativeTypes[item.$ref.slice(8)] : item;
    if (!resolved || resolved === false) continue;
    if (
      resolved.type &&
      (resolved.type === 'null'
        ? value !== null
        : resolved.type === 'array'
          ? !Array.isArray(value)
          : typeof value !== resolved.type)
    ) {
      continue;
    }
    if (
      resolved.properties &&
      Object.entries(resolved.properties).some(
        ([key, spec]) => Object.hasOwn(spec, 'const') && Object.hasOwn(value ?? {}, key) && value[key] !== spec.const,
      )
    ) {
      continue;
    }
    validateCreationScalars(value, item, depth);
  }
}

function validateNativeCreationManifest06(manifest) {
  C.strict.assertStrictJson(manifest);
  const validators = getCreationValidators();
  if (!validators.NativeCreationManifest06(manifest)) {
    const first = validators.NativeCreationManifest06.errors?.[0];
    const detail = first ? `${first.instancePath || '/'} ${first.message || first.keyword}` : 'schema mismatch';
    throw creationError('SOURCE_INPUT_INVALID', `Invalid NativeCreationManifest06: ${detail}`);
  }
  validateCreationScalars(manifest, nativeTypes.NativeCreationManifest06);
  if (Object.hasOwn(manifest, 'access') && manifest.access !== 'public') {
    throw creationError(
      'SOURCE_CAPABILITY_UNAVAILABLE',
      'createSectionAssetBytes produces public 0.6.0 section containers; pass output to protectSectionBytesWithHostCrypto for licensed encryption',
    );
  }
  return manifest;
}

function normalizeMembers(rawMembers) {
  if (rawMembers === undefined) return [];
  if (!Array.isArray(rawMembers)) {
    throw creationError('SOURCE_INPUT_INVALID', 'members must be an array when provided');
  }
  if (rawMembers.length > LIMITS.entries) {
    throw creationError('READ_CORE_INVALID', 'Too many container members');
  }
  const out = [];
  const names = new Set();
  let total = 0;
  for (let i = 0; i < rawMembers.length; i++) {
    const row = rawMembers[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw creationError('SOURCE_INPUT_INVALID', `members[${i}] must be an object`);
    }
    const mode = row.mode === undefined ? 0o100644 : row.mode;
    const type = row.type === undefined ? 'file' : row.type;
    if (
      typeof row.name !== 'string' ||
      !C.strict.entryName(row.name) ||
      type !== 'file' ||
      !Number.isInteger(mode) ||
      mode < 0 ||
      mode > 65535
    ) {
      throw creationError('SOURCE_INPUT_INVALID', `members[${i}] has invalid metadata`);
    }
    const kind = mode & 0o170000;
    if (kind !== 0 && kind !== 0o100000) {
      throw creationError('SOURCE_INPUT_INVALID', `members[${i}] must be a regular file`);
    }
    if (names.has(row.name)) {
      throw creationError('SOURCE_INPUT_INVALID', `Duplicate member name: ${row.name}`);
    }
    if (!row.name.startsWith('attachments/')) {
      throw creationError('SOURCE_CAPABILITY_UNAVAILABLE', `Attachment member must reside under attachments/: ${row.name}`);
    }
    if (!(row.bytes instanceof Uint8Array)) {
      throw creationError('SOURCE_INPUT_INVALID', `members[${i}].bytes must be a Uint8Array`);
    }
    if (row.bytes.length > LIMITS.entry) {
      throw creationError('READ_CORE_INVALID', `Member exceeds entry byte limit: ${row.name}`);
    }
    const copied = new Uint8Array(row.bytes);
    total += copied.length;
    if (!Number.isSafeInteger(total) || total > LIMITS.total) {
      throw creationError('READ_CORE_INVALID', 'Attachment bytes exceed container limit');
    }
    names.add(row.name);
    out.push({ name: row.name, type: 'file', mode, bytes: copied });
  }
  return out;
}

function normalizeCompressionOptionsBrowser(options = {}) {
  if (options === undefined || options === null) {
    return { tier0: true, tier1: true, deflateLevel: 6, minFrameCompressBytes: 128 };
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw creationError('SOURCE_INPUT_INVALID', 'options must be an object when provided');
  }
  if (options.uncompressed !== undefined && typeof options.uncompressed !== 'boolean') {
    throw creationError('SOURCE_INPUT_INVALID', 'uncompressed must be a boolean when provided');
  }
  if (options.tier1 !== undefined && typeof options.tier1 !== 'boolean') {
    throw creationError('SOURCE_INPUT_INVALID', 'tier1 must be a boolean when provided');
  }
  if (options.tier0 !== undefined && typeof options.tier0 !== 'boolean') {
    throw creationError('SOURCE_INPUT_INVALID', 'tier0 must be a boolean when provided');
  }
  if (options.deflateNonSection !== undefined && typeof options.deflateNonSection !== 'boolean') {
    throw creationError('SOURCE_INPUT_INVALID', 'deflateNonSection must be a boolean when provided');
  }
  const uncompressed = options.uncompressed === true;
  const hasExplicitCompression = options.compression !== undefined;
  if (hasExplicitCompression && !['none', 'rfc0024-tier0', 'rfc0024-tier1'].includes(options.compression)) {
    throw creationError('SOURCE_INPUT_INVALID', `Unsupported compression option: ${String(options.compression)}`);
  }
  const hasExplicitFrameCompression = options.frameCompression !== undefined;
  if (hasExplicitFrameCompression && !['none', 'deflate-raw'].includes(options.frameCompression)) {
    throw creationError('SOURCE_INPUT_INVALID', `Unsupported frameCompression option: ${String(options.frameCompression)}`);
  }
  if (
    uncompressed &&
    (options.compression === 'rfc0024-tier0' ||
      options.compression === 'rfc0024-tier1' ||
      options.frameCompression === 'deflate-raw' ||
      options.tier1 === true ||
      options.tier0 === true ||
      options.deflateNonSection === true)
  ) {
    throw creationError('SOURCE_INPUT_INVALID', 'uncompressed: true conflicts with enabled compression options');
  }
  const compression = hasExplicitCompression
    ? options.compression
    : uncompressed
      ? 'none'
      : options.tier1 === true || options.frameCompression === 'deflate-raw'
        ? 'rfc0024-tier1'
        : options.tier1 === false || options.frameCompression === 'none'
          ? options.tier0 === true || options.deflateNonSection === true
            ? 'rfc0024-tier0'
            : 'none'
          : options.tier0 === true || options.deflateNonSection === true
            ? 'rfc0024-tier0'
            : 'rfc0024-tier1';
  const frameCompression = hasExplicitFrameCompression
    ? options.frameCompression
    : compression === 'rfc0024-tier1'
      ? 'deflate-raw'
      : 'none';
  if (compression === 'rfc0024-tier1' && frameCompression === 'none') {
    throw creationError('SOURCE_INPUT_INVALID', 'rfc0024-tier1 cannot disable frameCompression');
  }
  if (frameCompression === 'none' && options.tier1 === true) {
    throw creationError('SOURCE_INPUT_INVALID', 'frameCompression: none conflicts with tier1: true');
  }
  const deflateLevel = options.deflateLevel ?? 6;
  if (!Number.isInteger(deflateLevel) || deflateLevel < 1 || deflateLevel > 9) {
    throw creationError('SOURCE_INPUT_INVALID', 'deflateLevel must be an integer between 1 and 9');
  }
  const minFrameCompressBytes = options.minFrameCompressBytes ?? 128;
  if (!Number.isSafeInteger(minFrameCompressBytes) || minFrameCompressBytes < 0) {
    throw creationError('SOURCE_INPUT_INVALID', 'minFrameCompressBytes must be a non-negative safe integer');
  }
  const tier1 =
    !uncompressed && (compression === 'rfc0024-tier1' || frameCompression === 'deflate-raw' || options.tier1 === true);
  const tier0 =
    !uncompressed &&
    (tier1 || compression === 'rfc0024-tier0' || options.deflateNonSection === true || options.tier0 === true);
  return { tier0, tier1, deflateLevel, minFrameCompressBytes };
}

function buildFramesBrowser(ir, options = {}) {
  C.need(ir && Array.isArray(ir.nodes));
  const { tier1, deflateLevel, minFrameCompressBytes } = normalizeCompressionOptionsBrowser(options);
  const catalog = ir.catalog;
  const data = [];
  const nodeMap = [];
  const topics = [];
  const add = (id, kind, records) => {
    const frame = { section_id: id, kind, records };
    data.push(kind === 'xref' ? Codec.encodeFrame(frame) : frame);
    if (kind !== 'xref') {
      for (const n of records) nodeMap.push({ node_ref: n.id, section_id: id });
    }
  };
  const xrefs = (ordinal, jid) => {
    const rows = ir.expansion_targets.filter((x) =>
      jid === null ? x.anchor.kind === 'asset' : x.anchor.kind === 'judgment' && x.anchor.selection.judgment_id === jid,
    );
    for (let i = 0; i < rows.length; i += 1024) {
      add(`xref:${ordinal}:${i / 1024}`, 'xref', rows.slice(i, i + 1024));
    }
  };
  xrefs(0, null);
  catalog.forEach((c, i) => {
    const id = 'topic:' + c.judgment_id;
    topics.push({ judgment_id: c.judgment_id, section_id: id });
    add(id, 'topic', ir.nodes.filter((n) => n.owner_judgment_id === c.judgment_id));
    xrefs(i + 1, c.judgment_id);
  });
  const volume = ir.nodes.filter((n) => n.owner_judgment_id === null).sort((a, b) => C.utf8(a.id, b.id));
  for (let i = 0; i < volume.length; i += 512) {
    add('volume:' + i / 512, 'volume', volume.slice(i, i + 512));
  }
  C.need(nodeMap.length === ir.nodes.length && new Set(nodeMap.map((n) => n.node_ref)).size === ir.nodes.length);
  const equalValue = (a, b) => {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!equalValue(a[i], b[i])) return false;
      return true;
    }
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i] || !equalValue(a[ka[i]], b[ka[i]])) return false;
    return true;
  };
  let xrefIdx = 0;
  for (const frame of data) {
    if (frame.kind !== 'xref') continue;
    for (const rec of frame.records) {
      const target = xrefIdx < ir.expansion_targets.length ? ir.expansion_targets[xrefIdx] : null;
      C.need(
        target !== null &&
          equalValue(rec.anchor, target.anchor) &&
          equalValue(rec.target, target.target) &&
          equalValue(frame.scope_dictionary[rec.scope_index], target.scope),
        'XREF_ORDER_INPUT',
      );
      xrefIdx++;
    }
  }
  C.need(xrefIdx === ir.expansion_targets.length, 'XREF_ORDER_INPUT');

  const packs = [];
  let frameCount = 0;
  const sections = [];
  function append(id, value) {
    const bytes = new Uint8Array(encoder.encode(value));
    C.need(bytes.length >= 1 && bytes.length <= LIMITS.entry, 'READ_CORE_INVALID');
    const ordinal = frameCount++;
    const p = Math.floor(ordinal / 8);
    packs[p] ??= [];
    const offset = packs[p].reduce((n, b) => n + b.length, 0);
    const frameDigest = C.sha(bytes);
    let row;
    let storedBytes = bytes;
    if (tier1) {
      let frameComp = 'none';
      if (bytes.length >= minFrameCompressBytes) {
        const deflated = deflateRaw(bytes, { level: deflateLevel });
        if (deflated.length > 0 && deflated.length < bytes.length && bytes.length / deflated.length <= LIMITS.ratio) {
          frameComp = 'deflate-raw';
          storedBytes = deflated;
        }
      }
      row = {
        section_id: id,
        member: `sections/pack-${p}.kdnab`,
        compression: frameComp,
        offset_bytes: offset,
        stored_length_bytes: storedBytes.length,
        decoded_length_bytes: bytes.length,
        pack_ordinal: ordinal,
        digest: frameDigest,
      };
    } else {
      row = {
        section_id: id,
        member: `sections/pack-${p}.kdnab`,
        offset_bytes: offset,
        length_bytes: bytes.length,
        pack_ordinal: ordinal,
        digest: frameDigest,
      };
    }
    packs[p].push(storedBytes);
    return row;
  }

  for (const frame of data) {
    const loc = append(frame.section_id, frame);
    const row = { ...loc, kind: frame.kind, entry_count: frame.kind === 'xref' ? frame.records.length : 0 };
    C.shape('Representation06DataSectionRow', row);
    sections.push(row);
  }

  const tables = [];
  for (const [table, rows] of Object.entries({ sections, topics, node_sections: nodeMap })) {
    const key = C.tableKeys[table];
    rows.sort((a, b) => C.utf8(a[key], b[key]));
    C.sortedUnique(rows.map((r) => r[key]));
    rows.forEach((r) => C.shape(C.rowNames[table], r));
    for (let i = 0; i < Math.max(1, rows.length); i += 4096) {
      const part = i / 4096;
      const group = rows.slice(i, i + 4096);
      const id = `table:${table}:${part}`;
      const loc = append(id, group);
      const row = {
        ...loc,
        table,
        part,
        rows: group.length,
        first_key: group[0]?.[key] ?? null,
        last_key: group.at(-1)?.[key] ?? null,
      };
      C.shape('Representation06TableDirectoryRow', row);
      tables.push(row);
    }
  }

  return {
    tables,
    packs: Object.fromEntries(packs.map((chunks, i) => [`sections/pack-${i}.kdnab`, B.concat(chunks)])),
  };
}

function buildChecksumsDocument06(entries, eObservation) {
  const names = eObservation.member_names;
  const doc = {
    profile: CHECKSUMS_DOC2_PROFILE,
    profile_version: CHECKSUMS_DOC2_VERSION,
    algorithm: 'sha256',
    digest_profile: 'kdna.digest-basis.runtime-entry-set',
    digest_profile_version: '0.3.0-candidate',
    covered_entries: [...names],
    entries: names.map((name) => ({
      name,
      bytes: entries[name].length,
      digest: D.digest(entries[name]),
    })),
    entry_set_digest: eObservation.digest,
  };
  C.validate('ChecksumsDocument06', doc);
  return doc;
}

function verifyPublicSectionsBytes(bytes, expectChecksums) {
  const metadata = [];
  const entries = parseSectionContainer(bytes, inflate, metadata);
  if (Object.hasOwn(entries, 'signature.kdsig')) {
    throw creationError('SOURCE_CAPABILITY_UNAVAILABLE', 'Unexpected signature.kdsig in unsigned browser creation path', 'output');
  }
  if (expectChecksums !== null && Object.hasOwn(entries, 'checksums.json') !== expectChecksums) {
    throw creationError('SOURCE_OUTPUT_INVALID', 'Unexpected checksums.json presence in output container', 'output');
  }
  const manifest = C.strict.parseJson(entries['kdna.json']);
  C.assertLoaderCompatible(manifest);
  C.validate('Manifest06Candidate', manifest);
  if (manifest.payload.encoding === 'strict-cbor-frames-compressed/1' && bytes.length > LIMITS.compressedContainer) {
    throw creationError('READ_CORE_INVALID', 'Compressed container exceeds 16 MiB ceiling', 'output');
  }
  if (manifest.payload.encrypted || manifest.encryption || manifest.entitlement) {
    throw creationError('SOURCE_CAPABILITY_UNAVAILABLE', 'Expected unencrypted public 0.6.0 sections container', 'output');
  }
  const restored = restoreWholeFrames(entries, manifest);
  const payload = reconstructPayload(restored.ir);
  validateDecodedPayload(manifest, payload);
  const ir = C.strict.freezeVerified({ ...buildIR(manifest, payload, entries), tuple: C.strict.copyJson(tuple) });
  const irDigest = D.digestCanonical(ir);
  if (irDigest !== D.digestCanonical(restored.ir)) {
    throw creationError('SOURCE_OUTPUT_INVALID', 'Reconstructed IR digest mismatch', 'output');
  }
  C.markFrozenTypeValid('CanonicalIR06Candidate', ir);
  const observed = observeWhole(bytes, entries, manifest, restored.pack_names);
  assertContentBindings(manifest, observed.C);
  if (Object.hasOwn(entries, 'checksums.json')) {
    verifyChecksums(entries, observed, 'capture:browser-creation', D.digest(entries['kdna.json']));
  }
  return { manifest, payload, ir, irDigest, entries, metadata, observed, packNames: restored.pack_names };
}

function buildAssetBytesBrowser(manifest, payload, attachmentMembers, entries, compressionCfg, includeChecksums) {
  const ir = C.strict.freezeVerified({ ...buildIR(manifest, payload, entries), tuple: C.strict.copyJson(tuple) });
  const built = buildFramesBrowser(ir, compressionCfg);
  const packNames = Object.keys(built.packs);

  if (
    compressionCfg.tier1 &&
    compareLoaderVersions(manifest.compatibility.min_loader_version, RFC0024_TIER1_MIN_LOADER_VERSION) < 0
  ) {
    manifest.compatibility.min_loader_version = RFC0024_TIER1_MIN_LOADER_VERSION;
  }

  manifest.payload = {
    layout: 'sections',
    encoding: compressionCfg.tier1 ? 'strict-cbor-frames-compressed/1' : 'strict-cbor-frames',
    encrypted: false,
    tables: built.tables,
    xref_codec: 'frame-local-ordered-scope-dictionary/1',
  };
  const { nodes, ...metadata } = ir;
  delete metadata.expansion_targets;
  metadata.node_order = nodes.map((node) => node.id);
  const irDigestClaim = D.digestCanonical(ir);
  metadata.ir_digest_claim = irDigestClaim;
  metadata.runtime_entry_names = [...new Set(['kdna.json', ...packNames, ...manifest.runtime.mandatory_entries])].sort(
    C.utf8,
  );
  manifest.representation_metadata = metadataCodec.encode(metadata);
  C.validate('Manifest06Candidate', manifest);

  Object.assign(entries, built.packs);
  entries['kdna.json'] = B.utf8(JSON.stringify(manifest));

  const hasRootC = Object.hasOwn(manifest, 'content_digest');
  const hasAuthorC = Object.hasOwn(manifest.authoring ?? {}, 'content_digest');
  if (hasRootC || hasAuthorC) {
    const actualC = D.digest(D.contentTreePreimage(entries));
    if (hasRootC) manifest.content_digest = actualC;
    if (hasAuthorC) manifest.authoring.content_digest = actualC;
    entries['kdna.json'] = B.utf8(JSON.stringify(manifest));
  }

  const generatedNames = ['mimetype', 'kdna.json', ...packNames];
  if (includeChecksums) {
    const eObs = observeE(entries, manifest, packNames);
    const checksumsDoc = buildChecksumsDocument06(entries, eObs);
    entries['checksums.json'] = B.utf8(C.strict.canonicalJson(checksumsDoc));
    generatedNames.push('checksums.json');
  }

  const generatedMembers = generatedNames.map((name) => ({
    name,
    type: 'file',
    mode: 0o100644,
    bytes: entries[name],
  }));
  const allMembers = [...generatedMembers, ...attachmentMembers];
  if (allMembers.length > LIMITS.entries) {
    throw creationError('READ_CORE_INVALID', 'Container member count exceeds limit', 'output');
  }

  const containerEncodeOpts = compressionCfg.tier1
    ? { compression: 'rfc0024-tier1', deflateLevel: compressionCfg.deflateLevel }
    : compressionCfg.tier0
      ? { compression: 'rfc0024-tier0', deflateLevel: compressionCfg.deflateLevel }
      : {};
  const bytes = encodeStoredBytes(allMembers, containerEncodeOpts);
  if (compressionCfg.tier1 && bytes.length > LIMITS.compressedContainer) {
    throw creationError('READ_CORE_INVALID', 'Compressed container exceeds 16 MiB ceiling', 'output');
  }
  return { bytes, irDigestClaim };
}

function createSectionAssetBytes(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw creationError('SOURCE_INPUT_INVALID', 'createSectionAssetBytes expects { manifest, payload, members? }');
  }
  if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options))) {
    throw creationError('SOURCE_INPUT_INVALID', 'options must be an object when provided');
  }
  const includeChecksums = options?.checksums === true;
  if (options?.checksums !== undefined && typeof options.checksums !== 'boolean') {
    throw creationError('SOURCE_INPUT_INVALID', 'options.checksums must be a boolean when provided');
  }

  let bytes, irDigestClaim;
  {
    const rawManifest = C.strict.copyJson(input.manifest);
    if (rawManifest && typeof rawManifest === 'object' && rawManifest.format_version === tuple.container) {
      delete rawManifest.format_version;
    }
    validateNativeCreationManifest06(rawManifest);
    const payload = C.strict.copyJson(input.payload);
    const attachmentMembers = normalizeMembers(input.members);

    const manifest = C.strict.copyJson(rawManifest);
    manifest.format_version = tuple.container;

    const entries = Object.create(null);
    entries.mimetype = MIMETYPE_BYTES;
    for (const row of attachmentMembers) entries[row.name] = row.bytes;

    for (const name of manifest.runtime.mandatory_entries) {
      if (name !== 'kdna.json' && !name.startsWith('attachments/')) {
        throw creationError('SOURCE_CAPABILITY_UNAVAILABLE', `Unsupported mandatory entry: ${name}`, 'semantic');
      }
      if (name.startsWith('attachments/') && !Object.hasOwn(entries, name)) {
        throw creationError('READ_CORE_INVALID', `Missing mandatory attachment entry: ${name}`, 'semantic');
      }
    }

    validateDecodedPayload(manifest, payload);
    for (const row of payload.resources ?? []) {
      if (row.entry !== 'mimetype' && !row.entry.startsWith('attachments/')) {
        throw creationError('SOURCE_CAPABILITY_UNAVAILABLE', `Unsupported resource entry: ${row.entry}`, 'semantic');
      }
    }

    const compressionCfg = normalizeCompressionOptionsBrowser(options);
    ({ bytes, irDigestClaim } = buildAssetBytesBrowser(
      manifest,
      payload,
      attachmentMembers,
      entries,
      compressionCfg,
      includeChecksums,
    ));
  }
  const verified = verifyPublicSectionsBytes(bytes, includeChecksums);
  if (verified.irDigest !== irDigestClaim) {
    throw creationError('SOURCE_OUTPUT_INVALID', 'Output IR digest does not match authored input IR digest', 'output');
  }

  return Object.freeze({
    status: 'produced',
    bytes,
    manifest: C.strict.freeze(verified.manifest),
    payload: C.strict.freeze(verified.payload),
    asset: C.strict.freeze(C.strict.copyJson(verified.payload.asset)),
    tuple: C.strict.freeze(C.strict.copyJson(tuple)),
    ir: C.strict.freeze(verified.ir),
    ir_digest: verified.irDigest,
    digests: C.strict.freeze({
      A: verified.observed.A,
      C: verified.observed.C,
      E: verified.observed.E.digest,
    }),
    E_profile: verified.observed.E.profile,
  });
}

function extractBytesInput(input, fnName) {
  if (input instanceof Uint8Array) return new Uint8Array(input);
  if (input && typeof input === 'object' && input.bytes instanceof Uint8Array) {
    return new Uint8Array(input.bytes);
  }
  throw creationError('SOURCE_INPUT_INVALID', `${fnName} expects a Uint8Array or { bytes: Uint8Array }`);
}

function createSectionChecksumsBytes(input, options = {}) {
  const sourceBytes = extractBytesInput(input, 'createSectionChecksumsBytes');
  const source = verifyPublicSectionsBytes(sourceBytes, null);
  const hasDeflatedSource =
    source.metadata.some((row) => row.method === 8 && !row.name.startsWith('sections/')) ||
    source.manifest.payload.encoding === 'strict-cbor-frames-compressed/1';
  const compressionCfg = normalizeCompressionOptionsBrowser(
    options && Object.keys(options).length > 0
      ? options
      : hasDeflatedSource
        ? { compression: 'rfc0024-tier0' }
        : { compression: 'none' },
  );

  const entries = Object.create(null);
  for (const [name, value] of Object.entries(source.entries)) {
    if (name !== 'checksums.json') entries[name] = value;
  }

  const eObs = observeE(entries, source.manifest, source.packNames);
  const doc = buildChecksumsDocument06(entries, eObs);
  const checksumsBytes = B.utf8(C.strict.canonicalJson(doc));
  entries['checksums.json'] = checksumsBytes;

  const members = source.metadata
    .filter((row) => Object.hasOwn(entries, row.name))
    .map((row) => ({ ...row, bytes: entries[row.name] }));
  if (!members.some((row) => row.name === 'checksums.json')) {
    members.push({ name: 'checksums.json', type: 'file', mode: 0o100644, bytes: checksumsBytes });
  }

  const bytes = encodeStoredBytes(
    members,
    compressionCfg.tier0
      ? { compression: 'rfc0024-tier0', deflateLevel: compressionCfg.deflateLevel }
      : {},
  );
  if (source.manifest.payload.encoding === 'strict-cbor-frames-compressed/1' && bytes.length > LIMITS.compressedContainer) {
    throw creationError('READ_CORE_INVALID', 'Compressed container exceeds 16 MiB ceiling', 'output');
  }
  const verified = verifyPublicSectionsBytes(bytes, true);
  if (verified.irDigest !== source.irDigest) {
    throw creationError('SOURCE_OUTPUT_INVALID', 'Checksums repack altered IR digest', 'output');
  }

  return Object.freeze({
    status: 'produced',
    bytes,
    checksums_bytes: new Uint8Array(checksumsBytes),
    checksums: C.strict.freeze(doc),
    digests: C.strict.freeze({
      A: verified.observed.A,
      C: verified.observed.C,
      E: verified.observed.E.digest,
    }),
    E_profile: verified.observed.E.profile,
  });
}

module.exports = {
  createSectionAssetBytes,
  createSectionChecksumsBytes,
};
