'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const C = require('./section-common.js');
const { digest } = require('./digests.js');
const { MAX_ARRAY_LENGTH } = require('./strict-input.js');

const CACHE_SCHEMA_VERSION = 1;
const MAX_SINGLE_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_CACHE_FILES = 64;
const MAX_TOTAL_CACHE_BYTES = 128 * 1024 * 1024;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SHA256_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const ENTRY_MARKER = ',"entry":';
const ENTRY_MARKER_BYTES = Buffer.from(ENTRY_MARKER, 'utf8');
const OPEN_READ_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);

function isCacheDisabled() {
  return process.env.KDNA_NO_INDEX_CACHE === '1';
}

function resolveCacheDir() {
  const override = process.env.KDNA_INDEX_CACHE_DIR;
  if (typeof override === 'string' && override.trim().length > 0) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), '.cache', 'kdna');
}

function isPlaintextCacheableManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return false;
  if (manifest.payload?.encrypted) return false;
  if (manifest.encryption) return false;
  if (manifest.entitlement) return false;
  if (manifest.protection) return false;
  return true;
}

function resolveCacheLocation(sha256A) {
  if (typeof sha256A !== 'string' || !SHA256_DIGEST_RE.test(sha256A)) return null;
  const hex = sha256A.slice(7);
  if (!SHA256_HEX_RE.test(hex)) return null;
  const resolvedDir = resolveCacheDir();
  const fileName = `${hex}.idx`;
  const filePath = path.join(resolvedDir, fileName);
  if (path.dirname(filePath) !== resolvedDir || path.basename(filePath) !== fileName) return null;
  return { resolvedDir, filePath, fileName, hex };
}

async function isSafeNonSymlinkDir(dirPath) {
  try {
    const st = await fsp.lstat(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

async function statNonSymlinkFile(filePath) {
  try {
    const st = await fsp.lstat(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    return st;
  } catch {
    return null;
  }
}

function compactExpansionTargets(targets) {
  const nodeIds = [];
  const nodeIdIndex = new Map();
  const internNodeId = (id) => {
    let idx = nodeIdIndex.get(id);
    if (idx === undefined) {
      idx = nodeIds.length;
      nodeIds.push(id);
      nodeIdIndex.set(id, idx);
    }
    return idx;
  };
  const anchors = [];
  const anchorByRef = new Map();
  const anchorByKey = new Map();
  const targetDict = [];
  const targetByRef = new Map();
  const targetByKey = new Map();
  const scopes = [];
  const scopeByRef = new Map();
  const scopeByKey = new Map();
  const rows = new Array(targets.length * 3);

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i];
    let aIdx = anchorByRef.get(item.anchor);
    if (aIdx === undefined) {
      const aKey = JSON.stringify(item.anchor);
      aIdx = anchorByKey.get(aKey);
      if (aIdx === undefined) {
        aIdx = anchors.length;
        anchors.push(item.anchor);
        anchorByKey.set(aKey, aIdx);
      }
      anchorByRef.set(item.anchor, aIdx);
    }

    let tIdx = targetByRef.get(item.target);
    if (tIdx === undefined) {
      const tKey = JSON.stringify(item.target);
      tIdx = targetByKey.get(tKey);
      if (tIdx === undefined) {
        tIdx = targetDict.length;
        targetDict.push(item.target);
        targetByKey.set(tKey, tIdx);
      }
      targetByRef.set(item.target, tIdx);
    }

    let sIdx = scopeByRef.get(item.scope);
    if (sIdx === undefined) {
      const indexedScope = new Array(item.scope.length);
      for (let k = 0; k < item.scope.length; k++) indexedScope[k] = internNodeId(item.scope[k]);
      const sKey = indexedScope.join(',');
      sIdx = scopeByKey.get(sKey);
      if (sIdx === undefined) {
        sIdx = scopes.length;
        scopes.push(indexedScope);
        scopeByKey.set(sKey, sIdx);
      }
      scopeByRef.set(item.scope, sIdx);
    }

    const base = i * 3;
    rows[base] = aIdx;
    rows[base + 1] = tIdx;
    rows[base + 2] = sIdx;
  }

  return { node_ids: nodeIds, anchors, targets: targetDict, scopes, rows };
}

function expandExpansionTargets(compact) {
  if (!compact || typeof compact !== 'object' || Array.isArray(compact)) return null;
  const { node_ids: nodeIds, anchors, targets, scopes, rows } = compact;
  if (
    !Array.isArray(nodeIds) ||
    !Array.isArray(anchors) ||
    !Array.isArray(targets) ||
    !Array.isArray(scopes) ||
    !Array.isArray(rows)
  ) {
    return null;
  }
  for (let i = 0; i < nodeIds.length; i++) {
    if (typeof nodeIds[i] !== 'string') return null;
  }
  const decodedScopes = new Array(scopes.length);
  for (let i = 0; i < scopes.length; i++) {
    const rawScope = scopes[i];
    if (!Array.isArray(rawScope)) return null;
    const decoded = new Array(rawScope.length);
    for (let k = 0; k < rawScope.length; k++) {
      const nIdx = rawScope[k];
      if (!Number.isInteger(nIdx) || nIdx < 0 || nIdx >= nodeIds.length) return null;
      decoded[k] = nodeIds[nIdx];
    }
    decodedScopes[i] = decoded;
  }
  if (rows.length % 3 !== 0) return null;
  const count = rows.length / 3;
  if (count > MAX_ARRAY_LENGTH) return null;
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * 3;
    const aIdx = rows[base];
    const tIdx = rows[base + 1];
    const sIdx = rows[base + 2];
    if (
      !Number.isInteger(aIdx) ||
      aIdx < 0 ||
      aIdx >= anchors.length ||
      !Number.isInteger(tIdx) ||
      tIdx < 0 ||
      tIdx >= targets.length ||
      !Number.isInteger(sIdx) ||
      sIdx < 0 ||
      sIdx >= decodedScopes.length
    ) {
      return null;
    }
    out[i] = { anchor: anchors[aIdx], target: targets[tIdx], scope: decodedScopes[sIdx] };
  }
  return out;
}

function validateMetadataFields(meta, expected) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
  if (meta.cache_schema_version !== CACHE_SCHEMA_VERSION) return false;
  if (meta.container_format_version !== expected.formatVersion) return false;
  if (meta.tuple_digest !== expected.tupleDigest) return false;
  if (meta.sha256_A !== expected.observedA) return false;
  if (meta.size_bytes !== expected.sizeBytes) return false;
  if (meta.mtime_ns !== expected.mtimeNs) return false;
  if (meta.encrypted !== false) return false;
  if (typeof meta.content_sha256 !== 'string' || !SHA256_DIGEST_RE.test(meta.content_sha256)) return false;
  return true;
}

function validateEntryPayload(entry, expected) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (typeof entry.derived_ir_digest !== 'string' || !SHA256_DIGEST_RE.test(entry.derived_ir_digest)) return null;
  const obs = entry.observations;
  if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return null;
  if (obs.A !== expected.observedA) return null;
  if (typeof obs.C !== 'string' || !SHA256_DIGEST_RE.test(obs.C)) return null;
  if (
    !obs.E ||
    typeof obs.E !== 'object' ||
    Array.isArray(obs.E) ||
    obs.E.status !== 'verified' ||
    obs.E.profile !== 'kdna.digest-basis.runtime-entry-set/0.3.0-candidate' ||
    typeof obs.E.digest !== 'string' ||
    !SHA256_DIGEST_RE.test(obs.E.digest) ||
    !Array.isArray(obs.E.member_names) ||
    !obs.E.member_names.every((n) => typeof n === 'string')
  ) {
    return null;
  }
  if (
    !Array.isArray(entry.checked_sections) ||
    !entry.checked_sections.every(
      (s) =>
        s &&
        typeof s === 'object' &&
        !Array.isArray(s) &&
        typeof s.section_id === 'string' &&
        typeof s.member === 'string' &&
        Number.isSafeInteger(s.offset_bytes) &&
        s.offset_bytes >= 0 &&
        Number.isSafeInteger(s.length_bytes) &&
        s.length_bytes >= 0 &&
        typeof s.digest === 'string' &&
        SHA256_DIGEST_RE.test(s.digest),
    )
  ) {
    return null;
  }
  if (!Array.isArray(entry.pack_names) || !entry.pack_names.every((n) => typeof n === 'string')) return null;
  if (typeof entry.has_checksums !== 'boolean' || typeof entry.has_signature !== 'boolean') return null;
  if (entry.has_checksums !== expected.actualHasChecksums || entry.has_signature !== expected.actualHasSignature) {
    return null;
  }
  const asset = entry.asset;
  if (!asset || typeof asset !== 'object' || Array.isArray(asset)) return null;
  if (
    asset.asset_id !== expected.manifest.asset_id ||
    asset.asset_version !== expected.manifest.version ||
    asset.judgment_version !== expected.manifest.judgment_version
  ) {
    return null;
  }
  if (!entry.ir_base || typeof entry.ir_base !== 'object' || Array.isArray(entry.ir_base)) return null;
  const expansionTargets = expandExpansionTargets(entry.expansion_targets_compact);
  if (!expansionTargets) return null;
  const ir = { ...entry.ir_base, expansion_targets: expansionTargets };
  C.strict.freezeVerifiedParsedJson(ir);
  C.markFrozenTypeValid('CanonicalIR06Candidate', ir);
  return {
    asset,
    ir,
    derived_ir_digest: entry.derived_ir_digest,
    observations: { A: obs.A, C: obs.C, E: obs.E },
    checked_sections: entry.checked_sections,
    pack_names: entry.pack_names,
    has_checksums: entry.has_checksums,
    has_signature: entry.has_signature,
  };
}

async function readBoundedFile(filePath) {
  const fh = await fsp.open(filePath, OPEN_READ_FLAGS);
  try {
    const st = await fh.stat();
    if (!st.isFile() || !Number.isSafeInteger(st.size) || st.size <= 0 || st.size > MAX_SINGLE_CACHE_BYTES) {
      return null;
    }
    const buf = Buffer.allocUnsafe(st.size);
    let offset = 0;
    while (offset < st.size) {
      const { bytesRead } = await fh.read(buf, offset, st.size - offset, offset);
      if (bytesRead <= 0) return null;
      offset += bytesRead;
    }
    return buf;
  } finally {
    await fh.close();
  }
}

async function readIndexCache({
  manifest,
  tupleDigest,
  observedA,
  sizeBytes,
  statMeta,
  actualHasChecksums,
  actualHasSignature,
}) {
  try {
    if (isCacheDisabled()) return null;
    if (!isPlaintextCacheableManifest(manifest)) return null;
    if (!statMeta || typeof statMeta.mtimeNs !== 'string' || !Number.isSafeInteger(sizeBytes)) return null;
    const loc = resolveCacheLocation(observedA);
    if (!loc) return null;
    if (!(await isSafeNonSymlinkDir(loc.resolvedDir))) return null;
    const st = await statNonSymlinkFile(loc.filePath);
    if (!st || st.size <= 0 || st.size > MAX_SINGLE_CACHE_BYTES) return null;

    const rawBuf = await readBoundedFile(loc.filePath);
    if (!rawBuf || rawBuf.length < 2 || rawBuf[0] !== 0x7b || rawBuf[rawBuf.length - 1] !== 0x7d) return null;

    const expected = {
      manifest,
      formatVersion: manifest.format_version,
      tupleDigest,
      observedA,
      sizeBytes,
      mtimeNs: String(statMeta.mtimeNs),
      actualHasChecksums: Boolean(actualHasChecksums),
      actualHasSignature: Boolean(actualHasSignature),
    };

    let entry = null;
    const markerIdx = rawBuf.indexOf(ENTRY_MARKER_BYTES);
    if (markerIdx > 0) {
      const meta = JSON.parse(rawBuf.subarray(0, markerIdx).toString('utf8') + '}');
      if (!validateMetadataFields(meta, expected)) return null;
      const entryBuf = rawBuf.subarray(markerIdx + ENTRY_MARKER_BYTES.length, rawBuf.length - 1);
      if (digest(entryBuf) !== meta.content_sha256) return null;
      entry = JSON.parse(entryBuf.toString('utf8'));
    } else {
      const parsed = JSON.parse(rawBuf.toString('utf8'));
      if (!validateMetadataFields(parsed, expected)) return null;
      if (!parsed.entry || typeof parsed.entry !== 'object' || Array.isArray(parsed.entry)) return null;
      const canonicalEntryBuf = Buffer.from(JSON.stringify(parsed.entry), 'utf8');
      if (digest(canonicalEntryBuf) !== parsed.content_sha256) return null;
      entry = parsed.entry;
    }

    return validateEntryPayload(entry, expected);
  } catch {
    return null;
  }
}

async function evictOldestCacheEntries(resolvedDir, keepFileName) {
  try {
    const names = await fsp.readdir(resolvedDir);
    const items = [];
    let totalBytes = 0;
    for (const name of names) {
      if (!name.endsWith('.idx')) continue;
      const fullPath = path.join(resolvedDir, name);
      try {
        const st = await fsp.lstat(fullPath, { bigint: true });
        if (st.isSymbolicLink() || !st.isFile()) continue;
        const size = Number(st.size);
        totalBytes += size;
        items.push({ name, fullPath, size, mtimeNs: st.mtimeNs });
      } catch {
        // Ignore entries removed concurrently.
      }
    }
    if (items.length <= MAX_CACHE_FILES && totalBytes <= MAX_TOTAL_CACHE_BYTES) return;
    items.sort((a, b) => (a.mtimeNs < b.mtimeNs ? -1 : a.mtimeNs > b.mtimeNs ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    let remaining = items.length;
    for (const item of items) {
      if (remaining <= MAX_CACHE_FILES && totalBytes <= MAX_TOTAL_CACHE_BYTES) break;
      if (item.name === keepFileName) continue;
      try {
        await fsp.unlink(item.fullPath);
        remaining -= 1;
        totalBytes -= item.size;
      } catch {
        // Ignore concurrent unlink/permission errors.
      }
    }
  } catch {
    // Fail-soft on eviction errors.
  }
}

async function writeIndexCache({
  manifest,
  tupleDigest,
  observedA,
  sizeBytes,
  statMeta,
  asset,
  ir,
  derivedIrDigest,
  observations,
  checkedSections,
  packNames,
  hasChecksums,
  hasSignature,
}) {
  let tmpPath = null;
  try {
    if (isCacheDisabled()) return false;
    if (!isPlaintextCacheableManifest(manifest)) return false;
    if (!statMeta || typeof statMeta.mtimeNs !== 'string' || !Number.isSafeInteger(sizeBytes)) return false;
    const loc = resolveCacheLocation(observedA);
    if (!loc) return false;

    let dirStat = null;
    try {
      dirStat = await fsp.lstat(loc.resolvedDir);
    } catch (err) {
      if (err?.code !== 'ENOENT') return false;
    }
    if (dirStat) {
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return false;
    } else {
      await fsp.mkdir(loc.resolvedDir, { recursive: true, mode: 0o700 });
      if (!(await isSafeNonSymlinkDir(loc.resolvedDir))) return false;
      await fsp.chmod(loc.resolvedDir, 0o700).catch(() => {});
    }

    try {
      const existing = await fsp.lstat(loc.filePath);
      if (existing.isSymbolicLink() || !existing.isFile()) return false;
    } catch (err) {
      if (err?.code !== 'ENOENT') return false;
    }

    const { expansion_targets, ...irBase } = ir;
    const entryObj = {
      asset,
      ir_base: irBase,
      expansion_targets_compact: compactExpansionTargets(expansion_targets),
      derived_ir_digest: derivedIrDigest,
      observations: { A: observations.A, C: observations.C, E: observations.E },
      checked_sections: checkedSections,
      pack_names: packNames,
      has_checksums: Boolean(hasChecksums),
      has_signature: Boolean(hasSignature),
    };
    const entryBuf = Buffer.from(JSON.stringify(entryObj), 'utf8');
    const contentSha256 = digest(entryBuf);
    const headerText = JSON.stringify({
      cache_schema_version: CACHE_SCHEMA_VERSION,
      container_format_version: manifest.format_version,
      tuple_digest: tupleDigest,
      sha256_A: observedA,
      size_bytes: sizeBytes,
      mtime_ns: String(statMeta.mtimeNs),
      encrypted: false,
      content_sha256: contentSha256,
    });
    const fullBuf = Buffer.concat([
      Buffer.from(headerText.slice(0, -1), 'utf8'),
      ENTRY_MARKER_BYTES,
      entryBuf,
      Buffer.from('}', 'utf8'),
    ]);
    if (fullBuf.length > MAX_SINGLE_CACHE_BYTES) return false;

    tmpPath = path.join(loc.resolvedDir, `.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`);
    await fsp.writeFile(tmpPath, fullBuf, { mode: 0o600, flag: 'wx' });

    if (!(await isSafeNonSymlinkDir(loc.resolvedDir))) {
      await fsp.unlink(tmpPath).catch(() => {});
      return false;
    }
    try {
      const targetStat = await fsp.lstat(loc.filePath);
      if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
        await fsp.unlink(tmpPath).catch(() => {});
        return false;
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        await fsp.unlink(tmpPath).catch(() => {});
        return false;
      }
    }

    await fsp.rename(tmpPath, loc.filePath);
    tmpPath = null;
    await evictOldestCacheEntries(loc.resolvedDir, loc.fileName);
    return true;
  } catch {
    if (tmpPath) await fsp.unlink(tmpPath).catch(() => {});
    return false;
  }
}

module.exports = {
  CACHE_SCHEMA_VERSION,
  MAX_SINGLE_CACHE_BYTES,
  MAX_CACHE_FILES,
  MAX_TOTAL_CACHE_BYTES,
  isPlaintextCacheableManifest,
  resolveCacheDir,
  readIndexCache,
  writeIndexCache,
};
