import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const F = require('./public-contract/test/bytes-fixtures.cjs');
const sectionContract = require('../packages/kdna-core/src/public-contract/sections/contract.json');
const {
  RFC0024_TIER1_MIN_LOADER_VERSION,
  SUPPORTED_LOADER_VERSION,
  assessLoaderCompatibility,
} = require('../packages/kdna-core/src/loader-compatibility.js');
const {
  createSectionAssetBytes,
} = require('../packages/kdna-core/src/public-contract/creation-sections-browser.js');
const {
  admitNativeCreationRequest,
  createNativeCreationAuthority,
  createSectionAssetNode,
} = require('../packages/kdna-core/src/public-contract/creation-sections-node.js');
const {
  admitSectionRequest,
  createSectionReadAuthority,
  admitSectionNode,
  inspectWholeSectionSnapshot,
  inspectSectionSnapshot,
} = require('../packages/kdna-core/src/public-contract/sections-node.js');
const {
  createNativeSectionByteReadAuthority,
  admitSectionBytesNode,
} = require('../packages/kdna-core/src/public-contract/sections-bytes-node.js');
const bytesBrowser = require('../packages/kdna-core/src/public-contract/sections-bytes-browser.js');
const { LIMITS, crc32 } = require('../packages/kdna-core/src/public-contract/section-container.js');
const {
  digest,
  contentTreePreimage,
} = require('../packages/kdna-core/src/public-contract/digests.js');
const {
  inflate: portableInflate,
} = require('../packages/kdna-core/src/public-contract/browser-native/portable-inflate.js');
const {
  readSectionNode,
  createTrustedHostReadProvider,
} = require('../packages/kdna-read/src/sections-node.js');
const { canonicalDigest } = require('../packages/kdna-read/src/section-host-gate.js');

const nativeTuple = sectionContract.module.versionTuple;

function makeFixtureInput(opts = {}) {
  const count = opts.judgmentCount ?? 8;
  const base = F.blank(nativeTuple, count);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.manifest.title = 'RFC-0024 Deterministic Container Compression Conformance Asset';
  base.manifest.summary = 'Synthetic conformance graph covering V-CMP-01 through V-CMP-17.';
  base.manifest.creator = { id: 'actor:author', name: 'Conformance Author', kind: 'person' };
  base.manifest.license = {
    identifier: 'Apache-2.0',
    uri: 'https://www.apache.org/licenses/LICENSE-2.0',
  };
  base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
  base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Conformance Author' }];
  base.payload.shared_declarations = [
    {
      id: 'sd:worldview',
      kind: 'worldview',
      name: 'First Principles',
      subject: { actor_ids: [], statement: 'Container invariants' },
      applies_to: { kind: 'asset' },
      value: [
        'Content digests must stay invariant across transport encodings.',
        'Partial byte-range readers must enforce strict inflate ceilings.',
      ],
    },
  ];
  const reasons = [];
  const boundaries = [];
  for (let i = 0; i < count; i++) {
    const jid = `j:${i}`;
    const j = base.payload.judgments[i];
    j.focus = `Conformance topic ${i}: deterministic per-frame compression`;
    j.scope = {
      statement: `Applies to conformance segment ${i} across Node and browser readers.`,
    };
    j.core_expression.statement = `Judgment ${i} asserts deterministic DEFLATE framing and identical CanonicalIR output without mutating logical state.`;
    j.method.components[0].statement = `Method note ${i}: canonical CBOR frames preserve exact section digests under level-6 or level-9 DEFLATE encoding.`;
    const rid = `reason:${i}`;
    reasons.push({
      id: rid,
      role: 'support',
      judgment_ref: jid,
      statement: `Support rationale ${i}: repetitive framing shrinks reliably under raw DEFLATE without losing exact range reads.`,
      component_refs: [`component:${i}`],
    });
    j.reason_refs = [rid];
    boundaries.push({
      id: `boundary:${i}`,
      declared_by: 'actor:author',
      applies_to: { kind: 'judgments', judgment_refs: [jid] },
      statement: `Maintain hard ceilings LIMITS.entry (8 MiB), LIMITS.total (12 MiB), and LIMITS.ratio (100) for ${jid}.`,
      effect: 'limit',
      exception_refs: [],
    });
  }
  base.payload.reasons = reasons;
  base.payload.declarations.boundaries = { state: 'provided', value: boundaries };
  return {
    manifest: base.manifest,
    payload: base.payload,
    members: opts.members ?? [],
  };
}

function makeHostProvider() {
  return createTrustedHostReadProvider({
    observe({ request, snapshot }) {
      const whole = inspectWholeSectionSnapshot(snapshot);
      const partial = inspectSectionSnapshot(snapshot);
      const view = whole ?? partial;
      assert.ok(view, 'snapshot must be inspectable');
      if (whole) {
        return {
          host_id: 'host:rfc0024-conformance',
          host_epoch: 'epoch:1',
          decision_id: `dec:${request.request_id}`,
          request_id: request.request_id,
          snapshot_id: view.snapshot_id,
          A: view.digests.A.observed,
          C: view.digests.C.observed,
          scope: view.ir.nodes.map((n) => n.id),
          issued_at: 900,
          expires_at: 3600000,
          current_ms: 1000,
          decision: 'allow',
          policy_id: 'policy:rfc0024',
        };
      }
      const scope =
        request.mode === 'catalog'
          ? [
              ...new Set([
                ...view.catalog.map((c) => c.node_ref),
                ...view.asset_index.map((x) => x.node_ref),
              ]),
            ]
          : [
              ...new Set([
                ...view.nodes.map((n) => n.id),
                ...view.asset_index.map((x) => x.node_ref),
                ...view.expansion_targets.flatMap((t) => t.scope),
              ]),
            ];
      return {
        host_id: 'host:rfc0024-conformance',
        host_epoch: 'epoch:1',
        decision_id: `dec:${request.request_id}`,
        request_id: request.request_id,
        snapshot_id: view.snapshot_id,
        capture_id: view.verification.capture.capture_id,
        request_digest: view.verification.request_digest,
        checked_sections_digest: canonicalDigest(view.verification.checked_sections),
        tuple: view.tuple,
        asset: view.asset,
        scope,
        issued_at: 900,
        expires_at: 3600000,
        current_ms: 1000,
        decision: 'allow',
        policy_id: 'policy:rfc0024',
      };
    },
    deliver: () => true,
  });
}

function inspectZipHeaders(bytes) {
  const buf = Buffer.from(bytes);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'EOCD record must exist');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdStart = buf.readUInt32LE(eocd + 16);
  assert.equal(cdStart + cdSize, eocd, 'CD must end cleanly at EOCD');
  const entries = [];
  let cursor = cdStart;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50);
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const mtime = buf.readUInt16LE(cursor + 12);
    const mdate = buf.readUInt16LE(cursor + 14);
    const crc = buf.readUInt32LE(cursor + 16);
    const compressed = buf.readUInt32LE(cursor + 20);
    const size = buf.readUInt32LE(cursor + 24);
    const nl = buf.readUInt16LE(cursor + 28);
    const xl = buf.readUInt16LE(cursor + 30);
    const cl = buf.readUInt16LE(cursor + 32);
    const local = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nl).toString('utf8');
    const localExtraLen = buf.readUInt16LE(local + 28);
    const dataStart = local + 30 + nl + localExtraLen;
    const raw = Buffer.from(buf.subarray(dataStart, dataStart + compressed));
    const decoded = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : Buffer.alloc(0);
    entries.push({
      name,
      flags,
      method,
      mtime,
      mdate,
      crc,
      compressed,
      size,
      local,
      nl,
      xl,
      cl,
      localExtraLen,
      dataEnd: dataStart + compressed,
      raw,
      decoded,
    });
    cursor += 46 + nl + xl + cl;
  }
  return { entries, cdStart, eocd };
}

function toZipSpecs(entries) {
  return entries.map((entry) => ({
    name: entry.name,
    method: entry.method,
    rawData: entry.raw,
    uncompressedData: entry.decoded,
    crc: entry.crc,
    compressedSize: entry.compressed,
    uncompressedSize: entry.size,
  }));
}

function buildCustomZip(entrySpecs) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const spec of entrySpecs) {
    const nameBytes = Buffer.from(spec.name, 'utf8');
    const rawData = Buffer.from(spec.rawData);
    const method = spec.method;
    const crc = spec.crc ?? crc32(spec.uncompressedData ?? rawData);
    const compressedSize = spec.compressedSize ?? rawData.length;
    const uncompressedSize = spec.uncompressedSize ?? (spec.uncompressedData ?? rawData).length;
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressedSize, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    locals.push(local, rawData);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressedSize, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length + rawData.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entrySpecs.length, 8);
  eocd.writeUInt16LE(entrySpecs.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

async function admitNodeWhole(bytes) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-rfc0024-node-'));
  const filePath = path.join(tmpDir, 'asset.kdna');
  fs.writeFileSync(filePath, bytes);
  try {
    const reqToken = admitSectionRequest({
      request_id: 'rfc0024:node-whole',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    return await admitSectionNode(
      filePath,
      reqToken,
      createSectionReadAuthority(() => true),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function admitNodeBytesWhole(bytes) {
  const reqToken = admitSectionRequest({
    request_id: 'rfc0024:bytes-node-whole',
    tuple: structuredClone(nativeTuple),
    budget_bytes: 16 * 1024 * 1024,
    mode: 'whole_asset',
    selection: null,
    handle: null,
  });
  return admitSectionBytesNode(
    new Uint8Array(bytes),
    reqToken,
    createNativeSectionByteReadAuthority(() => true),
  );
}

async function admitBrowserWhole(bytes) {
  const reqToken = bytesBrowser.admitBrowserSectionRequestJson(
    JSON.stringify({
      request_id: 'rfc0024:bytes-browser-whole',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    }),
  );
  return bytesBrowser.admitSectionBytesBrowser(
    new Uint8Array(bytes),
    reqToken,
    bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
  );
}

async function admitAllRuntimes(bytes) {
  return [
    await admitNodeWhole(bytes),
    await admitNodeBytesWhole(bytes),
    await admitBrowserWhole(bytes),
  ];
}

function mutateManifest(zipInfo, mutator) {
  const specs = toZipSpecs(zipInfo.entries);
  const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
  const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
  mutator(manifest, specs, kdnaIdx);
  const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
  return buildCustomZip(specs);
}

test('V-CMP-01: existing Container 0.6.0 all-STORED (method=0) asset keeps identical A, C, E, ir_digest and default write uses Tier-1', async () => {
  const input = makeFixtureInput({ judgmentCount: 4 });
  const storedA = createSectionAssetBytes(input, { compression: 'none' });
  const storedB = createSectionAssetBytes(input, { uncompressed: true });
  const defaultTier1 = createSectionAssetBytes(input);
  assert.equal(defaultTier1.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(defaultTier1.ir_digest, storedA.ir_digest);
  assert.equal(Buffer.compare(Buffer.from(storedA.bytes), Buffer.from(storedB.bytes)), 0);
  assert.equal(storedA.digests.A, storedB.digests.A);
  assert.equal(storedA.digests.C, storedB.digests.C);
  assert.equal(storedA.digests.E, storedB.digests.E);
  assert.equal(storedA.ir_digest, storedB.digests.ir ?? storedB.ir_digest);
  const zip = inspectZipHeaders(storedA.bytes);
  assert.ok(
    zip.entries.every((e) => e.method === 0),
    'Explicit opt-out build must use STORED method=0',
  );
  for (const res of await admitAllRuntimes(storedA.bytes)) {
    assert.equal(res.status, 'accepted');
    const view = inspectWholeSectionSnapshot(res.snapshot);
    assert.equal(view.verification.whole_container_digest.digest, storedA.digests.A);
    assert.equal(view.verification.whole_content_digest.digest, storedA.digests.C);
    assert.equal(view.verification.runtime_entry_digest.digest, storedA.digests.E);
    assert.equal(view.verification.ir_digest.digest, storedA.ir_digest);
  }
});

test('V-CMP-02: Tier 0 0.6.0 asset compresses non-section members and preserves C, E, and ir_digest', async () => {
  const input = makeFixtureInput({
    judgmentCount: 4,
    members: [
      {
        name: 'attachments/note.txt',
        bytes: Buffer.from('Repetitive Tier-0 text line.\n'.repeat(180), 'utf8'),
      },
      { name: 'attachments/random.bin', bytes: crypto.randomBytes(128) },
    ],
  });
  const stored = createSectionAssetBytes(input, { compression: 'none' });
  const tier0 = createSectionAssetBytes(input, { compression: 'rfc0024-tier0' });
  assert.equal(tier0.manifest.payload.encoding, 'strict-cbor-frames');
  assert.equal(tier0.digests.C, stored.digests.C);
  assert.equal(tier0.digests.E, stored.digests.E);
  assert.equal(tier0.ir_digest, stored.ir_digest);
  assert.ok(tier0.bytes.length < stored.bytes.length);

  const zip = inspectZipHeaders(tier0.bytes);
  assert.equal(zip.entries[0].name, 'mimetype');
  assert.equal(zip.entries[0].method, 0);
  assert.equal(zip.entries.find((e) => e.name === 'kdna.json').method, 8);
  assert.equal(zip.entries.find((e) => e.name === 'attachments/note.txt').method, 8);
  assert.equal(zip.entries.find((e) => e.name === 'attachments/random.bin').method, 0);
  assert.ok(zip.entries.filter((e) => e.name.startsWith('sections/')).every((e) => e.method === 0));

  for (const res of await admitAllRuntimes(tier0.bytes)) {
    assert.equal(res.status, 'accepted');
    const view = inspectWholeSectionSnapshot(res.snapshot);
    assert.equal(view.verification.whole_content_digest.digest, stored.digests.C);
    assert.equal(view.verification.ir_digest.digest, stored.ir_digest);
  }
});

test('V-CMP-03: Tier 1 per-frame deflate-raw asset in whole_asset mode matches uncompressed ir_digest verbatim', async () => {
  const input = makeFixtureInput({ judgmentCount: 8 });
  const stored = createSectionAssetBytes(input, { compression: 'none' });
  const tier1 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
  assert.equal(tier1.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(tier1.ir_digest, stored.ir_digest);
  assert.ok(tier1.bytes.length < stored.bytes.length);

  for (const res of await admitAllRuntimes(tier1.bytes)) {
    assert.equal(res.status, 'accepted');
    const view = inspectWholeSectionSnapshot(res.snapshot);
    assert.equal(view.verification.ir_digest.digest, stored.ir_digest);
    assert.deepEqual(view.canonical_ir, stored.canonical_ir);
  }
});

test('V-CMP-04: Tier 1 per-frame deflate-raw partial exact_selection reads ONLY targeted table/topic/volume spans', async () => {
  const input = makeFixtureInput({ judgmentCount: 8 });
  const tier1 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-rfc0024-sel-'));
  const filePath = path.join(tmpDir, 'tier1.kdna');
  fs.writeFileSync(filePath, tier1.bytes);
  try {
    const reqObj = {
      request_id: 'rfc0024:exact-sel',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 4 * 1024 * 1024,
      mode: 'exact_selection',
      selection: {
        asset_id: tier1.asset.asset_id,
        asset_version: tier1.asset.asset_version,
        judgment_ids: ['j:0'],
      },
      handle: null,
    };
    const coreSel = await admitSectionNode(
      filePath,
      admitSectionRequest(reqObj),
      createSectionReadAuthority(() => true),
    );
    assert.equal(coreSel.status, 'accepted');
    const purposes = new Set(coreSel.io.map((x) => x.purpose));
    assert.equal(purposes.has('whole_after_authorization'), false);
    assert.ok(purposes.has('section_table_after_authorization'));
    assert.ok(purposes.has('section_content_after_authorization'));

    const snapshotView = inspectSectionSnapshot(coreSel.snapshot);
    const contentSections = snapshotView.verification.checked_sections
      .filter((s) => !s.section_id.startsWith('table:'))
      .map((s) => s.section_id)
      .sort();
    assert.deepEqual(contentSections, ['topic:j:0', 'volume:0']);

    const contentReads = coreSel.io.filter(
      (x) => x.purpose === 'section_content_after_authorization',
    );
    assert.equal(contentReads.length, contentSections.length);

    const readRes = await readSectionNode(
      filePath,
      reqObj,
      createSectionReadAuthority(() => true),
      makeHostProvider(),
    );
    assert.equal(readRes.envelope.status, 'ready');
    assert.ok(
      readRes.envelope.content.closure.some(
        (n) => n.target.kind === 'judgment' && n.target.id === 'j:0',
      ),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('V-CMP-05: Tier 1 mixed frames preserve stored_length_bytes === decoded_length_bytes on compression none', async () => {
  const input = makeFixtureInput({ judgmentCount: 1 });
  const mixed = createSectionAssetBytes(input, {
    compression: 'rfc0024-tier1',
    minFrameCompressBytes: 256,
  });
  const rows = mixed.manifest.payload.tables;
  assert.ok(
    rows.some((r) => r.compression === 'none' && r.stored_length_bytes === r.decoded_length_bytes),
  );
  assert.ok(
    rows.some(
      (r) => r.compression === 'deflate-raw' && r.stored_length_bytes < r.decoded_length_bytes,
    ),
  );
  for (const res of await admitAllRuntimes(mixed.bytes)) {
    assert.equal(res.status, 'accepted');
  }
});

test('V-CMP-06: cross-encoder interoperability across Node zlib L6, Browser pako L6, and zlib L9 keeps identical digests', async () => {
  const input = makeFixtureInput({ judgmentCount: 4 });
  const pakoTier1 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
  const nodeReq = admitNativeCreationRequest({
    request_id: 'rfc0024:node-create',
    tuple: structuredClone(nativeTuple),
    operation: 'create_public_asset',
    timeout_ms: 60000,
  });
  assert.equal(nodeReq.status, 'admitted_request');
  const nodeTier1 = await createSectionAssetNode(
    input,
    nodeReq.request,
    createNativeCreationAuthority(() => true),
    { compression: 'rfc0024-tier1' },
  );
  assert.equal(nodeTier1.status, 'produced');
  assert.equal(nodeTier1.evidence.output_ir_digest, pakoTier1.ir_digest);

  // Re-encode every deflate-raw table frame with zlib level 9 while preserving node frames before minOffset.
  const zip = inspectZipHeaders(pakoTier1.bytes);
  const specs = toZipSpecs(zip.entries);
  const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
  const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
  const packMap = new Map();
  for (const row of [...manifest.payload.tables].sort((a, b) => a.pack_ordinal - b.pack_ordinal)) {
    if (!packMap.has(row.member)) packMap.set(row.member, []);
    packMap.get(row.member).push(row);
  }
  for (const [memberName, rows] of packMap.entries()) {
    rows.sort((a, b) => a.offset_bytes - b.offset_bytes);
    const packIdx = specs.findIndex((s) => s.name === memberName);
    const packData = specs[packIdx].uncompressedData;
    const prefixEnd = rows[0].offset_bytes;
    let offset = prefixEnd;
    const parts = [packData.subarray(0, prefixEnd)];
    for (const row of rows) {
      const slice = packData.subarray(row.offset_bytes, row.offset_bytes + row.stored_length_bytes);
      const decoded = row.compression === 'deflate-raw' ? zlib.inflateRawSync(slice) : slice;
      const recompressed =
        row.compression === 'deflate-raw' ? zlib.deflateRawSync(decoded, { level: 9 }) : decoded;
      row.offset_bytes = offset;
      row.stored_length_bytes = recompressed.length;
      parts.push(recompressed);
      offset += recompressed.length;
    }
    const newPack = Buffer.concat(parts);
    specs[packIdx] = { name: memberName, method: 0, rawData: newPack, uncompressedData: newPack };
  }
  const provisionalJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  specs[kdnaIdx] = {
    name: 'kdna.json',
    method: 0,
    rawData: provisionalJson,
    uncompressedData: provisionalJson,
  };
  const entryMap = Object.fromEntries(
    specs.map((s) => [s.name, new Uint8Array(s.uncompressedData)]),
  );
  manifest.content_digest = digest(contentTreePreimage(entryMap));
  const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
  const l9Bytes = buildCustomZip(specs);

  for (const variantBytes of [pakoTier1.bytes, nodeTier1.bytes, l9Bytes]) {
    for (const res of await admitAllRuntimes(variantBytes)) {
      assert.equal(res.status, 'accepted', JSON.stringify(res));
      const view = inspectWholeSectionSnapshot(res.snapshot);
      assert.equal(view.verification.ir_digest.digest, pakoTier1.ir_digest);
      assert.deepEqual(view.canonical_ir, pakoTier1.canonical_ir);
    }
  }
});

test('V-CMP-07: producer outputs canonical ZIP framing (mimetype offset 0 STORED, sorted UTF-8, zero timestamps/extras/gaps)', () => {
  const input = makeFixtureInput({ judgmentCount: 4 });
  for (const out of [
    createSectionAssetBytes(input, { compression: 'none' }),
    createSectionAssetBytes(input, { compression: 'rfc0024-tier0' }),
    createSectionAssetBytes(input, { compression: 'rfc0024-tier1' }),
  ]) {
    const zip = inspectZipHeaders(out.bytes);
    assert.equal(zip.entries[0].name, 'mimetype');
    assert.equal(zip.entries[0].method, 0);
    assert.equal(zip.entries[0].local, 0);
    const restNames = zip.entries.slice(1).map((e) => e.name);
    const sorted = [...restNames].sort((a, b) =>
      Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')),
    );
    assert.deepEqual(restNames, sorted);
    let expectedOffset = 0;
    for (const entry of zip.entries) {
      assert.equal(entry.local, expectedOffset);
      assert.equal(entry.mtime, 0);
      assert.equal(entry.mdate, 0);
      assert.equal(entry.flags, 0x0800);
      assert.equal(entry.xl, 0);
      assert.equal(entry.cl, 0);
      assert.equal(entry.localExtraLen, 0);
      expectedOffset = entry.dataEnd;
    }
    assert.equal(expectedOffset, zip.cdStart);
  }
});

test('V-CMP-08: compressed mimetype (method=8) rejects fail-closed with READ_CORE_INVALID', async () => {
  const tier1 = createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
    compression: 'rfc0024-tier1',
  });
  const specs = toZipSpecs(inspectZipHeaders(tier1.bytes).entries);
  specs[0] = {
    name: 'mimetype',
    method: 8,
    rawData: zlib.deflateRawSync(specs[0].uncompressedData),
    uncompressedData: specs[0].uncompressedData,
  };
  const bad = buildCustomZip(specs);
  for (const res of await admitAllRuntimes(bad)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }
});

test('V-CMP-09: 0.6.0 compressed sections/pack-0.kdnab ZIP entry (method=8) rejects fail-closed with READ_CORE_INVALID', async () => {
  const stored = createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
    compression: 'none',
  });
  const specs = toZipSpecs(inspectZipHeaders(stored.bytes).entries);
  const idx = specs.findIndex((s) => s.name === 'sections/pack-0.kdnab');
  specs[idx] = {
    name: specs[idx].name,
    method: 8,
    rawData: zlib.deflateRawSync(specs[idx].uncompressedData),
    uncompressedData: specs[idx].uncompressedData,
  };
  const bad = buildCustomZip(specs);
  for (const res of await admitAllRuntimes(bad)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }
});

test('V-CMP-10: unsupported ZIP compression method (93 / 12) rejects fail-closed with READ_CORE_CAPABILITY_UNAVAILABLE', async () => {
  const tier1 = createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
    compression: 'rfc0024-tier1',
  });
  for (const method of [93, 12]) {
    const specs = toZipSpecs(inspectZipHeaders(tier1.bytes).entries);
    const idx = specs.findIndex((s) => s.name === 'kdna.json');
    specs[idx].method = method;
    const bad = buildCustomZip(specs);
    for (const res of await admitAllRuntimes(bad)) {
      assert.equal(res.status, 'rejected');
      assert.equal(res.reason, 'READ_CORE_CAPABILITY_UNAVAILABLE');
    }
  }
});

test('V-CMP-11: Tier 1 unknown frame compression codec (zstd / gzip) rejects fail-closed', async () => {
  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  for (const codec of ['zstd', 'gzip']) {
    const bad = mutateManifest(tier1Zip, (manifest) => {
      manifest.payload.tables[0].compression = codec;
    });
    for (const res of await admitAllRuntimes(bad)) {
      assert.equal(res.status, 'rejected');
      assert.ok(['SECTION_TYPED_SHAPE', 'READ_CORE_INVALID'].includes(res.reason), res.reason);
    }
  }
});

test('V-CMP-12: zip-bomb ZIP entry or Tier 1 frame exceeding 100:1 ratio rejects with READ_CORE_INVALID before inflating', async () => {
  const tier1 = createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
    compression: 'rfc0024-tier1',
  });
  const tier1Zip = inspectZipHeaders(tier1.bytes);
  const badFrameRatio = mutateManifest(tier1Zip, (manifest) => {
    const row = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
    row.decoded_length_bytes = row.stored_length_bytes * (LIMITS.ratio + 1);
  });
  for (const res of await admitAllRuntimes(badFrameRatio)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }

  const bombPlain = Buffer.alloc(16 * 1024, 0x41);
  const bombDef = zlib.deflateRawSync(bombPlain);
  assert.ok(bombPlain.length / bombDef.length > LIMITS.ratio);
  const bombZipSpecs = toZipSpecs(tier1Zip.entries);
  bombZipSpecs.splice(1, 0, {
    name: 'attachments/zero.txt',
    method: 8,
    rawData: bombDef,
    uncompressedData: bombPlain,
  });
  const badZipRatio = buildCustomZip(bombZipSpecs);
  for (const res of await admitAllRuntimes(badZipRatio)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }
});

test('V-CMP-13: inflate bomb exceeding declared decoded_length_bytes or LIMITS.entry aborts with READ_CORE_INVALID', async () => {
  const bombPlain = Buffer.alloc(64 * 1024, 0x41);
  const bombDeflated = zlib.deflateRawSync(bombPlain);
  assert.throws(() => portableInflate(new Uint8Array(bombDeflated), 100), /Inflate output limit/);

  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  const bad = mutateManifest(tier1Zip, (manifest, specs) => {
    const compRow = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
    const packIdx = specs.findIndex((s) => s.name === compRow.member);
    const oldPack = specs[packIdx].uncompressedData;
    const newPack = Buffer.concat([
      oldPack.subarray(0, compRow.offset_bytes),
      bombDeflated,
      oldPack.subarray(compRow.offset_bytes + compRow.stored_length_bytes),
    ]);
    const delta = bombDeflated.length - compRow.stored_length_bytes;
    compRow.stored_length_bytes = bombDeflated.length;
    compRow.decoded_length_bytes = 20;
    for (const r of manifest.payload.tables) {
      if (r.member === compRow.member && r.offset_bytes > compRow.offset_bytes)
        r.offset_bytes += delta;
    }
    specs[packIdx] = {
      name: compRow.member,
      method: 0,
      rawData: newPack,
      uncompressedData: newPack,
    };
  });
  for (const res of await admitAllRuntimes(bad)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }
});

test('V-CMP-14: aggregate decompressed bomb exceeding LIMITS.total (64 MiB) rejects with READ_CORE_INVALID', async () => {
  assert.equal(LIMITS.total, 64 * 1024 * 1024);
  assert.equal(LIMITS.compressedContainer, 16 * 1024 * 1024);
  const { Encoder } = require('cbor-x/index-no-eval');
  const { decodePayload } = require('../packages/kdna-core/src/public-contract/cbor.js');
  const cborEnc = new Encoder({
    useRecords: false,
    mapsAsObjects: true,
    structuredClone: false,
    alwaysUseFloat: true,
  });
  let seed = 0x12345678;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const rows = [];
  for (let seg = 0; seg < 140; seg++) {
    let s = '';
    for (let i = 0; i < 1000; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      s += alphabet[(seed >>> 24) & 63];
    }
    for (let r = 0; r < 64; r++) rows.push(s);
  }
  const largeCbor = Buffer.from(cborEnc.encode(rows));
  const largeDeflated = zlib.deflateRawSync(largeCbor);
  assert.ok(largeCbor.length > 8 * 1024 * 1024 && largeCbor.length <= LIMITS.entry);
  assert.ok(largeCbor.length / largeDeflated.length <= LIMITS.ratio);
  assert.ok(largeCbor.length * 8 > LIMITS.total);
  const largeDigest = 'sha256:' + crypto.createHash('sha256').update(largeCbor).digest('hex');

  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 8 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  const specs = toZipSpecs(tier1Zip.entries);
  const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
  const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
  const t0 = manifest.payload.tables.find((r) => r.section_id === 'table:sections:0');
  const origPackByName = new Map(
    specs.filter((s) => s.name.startsWith('sections/')).map((s) => [s.name, s.uncompressedData]),
  );
  const t0Raw = origPackByName
    .get(t0.member)
    .subarray(t0.offset_bytes, t0.offset_bytes + t0.stored_length_bytes);
  const sectionRows = decodePayload(
    t0.compression === 'deflate-raw' ? zlib.inflateRawSync(t0Raw) : t0Raw,
  );
  const mutatedRows = Array.from({ length: 8 }, (_, idx) =>
    sectionRows.find((r) => r.section_id === `topic:j:${idx}`),
  );
  const mutatedIds = new Set(mutatedRows.map((r) => r.section_id));
  for (const r of mutatedRows) {
    r.compression = 'deflate-raw';
    r.stored_length_bytes = largeDeflated.length;
    r.decoded_length_bytes = largeCbor.length;
    r.digest = largeDigest;
  }
  const packBuilders = new Map();
  for (const row of [...sectionRows].sort((a, b) => a.pack_ordinal - b.pack_ordinal)) {
    if (!packBuilders.has(row.member)) packBuilders.set(row.member, { offset: 0, parts: [] });
    const b = packBuilders.get(row.member);
    const chunk = mutatedIds.has(row.section_id)
      ? largeDeflated
      : origPackByName
          .get(row.member)
          .subarray(row.offset_bytes, row.offset_bytes + row.stored_length_bytes);
    row.offset_bytes = b.offset;
    row.stored_length_bytes = chunk.length;
    b.parts.push(chunk);
    b.offset += chunk.length;
  }
  const newT0Bytes = Buffer.from(cborEnc.encode(sectionRows));
  const newT0Comp = zlib.deflateRawSync(newT0Bytes);
  t0.compression = 'deflate-raw';
  t0.stored_length_bytes = newT0Comp.length;
  t0.decoded_length_bytes = newT0Bytes.length;
  t0.digest = 'sha256:' + crypto.createHash('sha256').update(newT0Bytes).digest('hex');
  for (const row of [...manifest.payload.tables].sort((a, b) => a.pack_ordinal - b.pack_ordinal)) {
    if (!packBuilders.has(row.member)) packBuilders.set(row.member, { offset: 0, parts: [] });
    const b = packBuilders.get(row.member);
    const chunk =
      row.section_id === t0.section_id
        ? newT0Comp
        : origPackByName
            .get(row.member)
            .subarray(row.offset_bytes, row.offset_bytes + row.stored_length_bytes);
    row.offset_bytes = b.offset;
    b.parts.push(chunk);
    b.offset += chunk.length;
  }
  for (const [memberName, b] of packBuilders.entries()) {
    const idx = specs.findIndex((s) => s.name === memberName);
    const buf = Buffer.concat(b.parts);
    specs[idx] = { name: memberName, method: 0, rawData: buf, uncompressedData: buf };
  }
  const provJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: provJson, uncompressedData: provJson };
  const entryMap = Object.fromEntries(
    specs.map((s) => [s.name, new Uint8Array(s.uncompressedData)]),
  );
  manifest.content_digest = digest(contentTreePreimage(entryMap));
  const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
  specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
  const bad = buildCustomZip(specs);
  for (const res of await admitAllRuntimes(bad)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }
});

test('V-CMP-15: truncated DEFLATE stream and trailing garbage reject fail-closed with READ_CORE_INVALID', async () => {
  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  for (const mutateStream of [
    (buf) => buf.subarray(0, buf.length - 2),
    (buf) => Buffer.concat([buf, Buffer.from([0xde, 0xad])]),
  ]) {
    const bad = mutateManifest(tier1Zip, (manifest, specs) => {
      const compRow = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
      const packIdx = specs.findIndex((s) => s.name === compRow.member);
      const oldPack = specs[packIdx].uncompressedData;
      const origFrame = oldPack.subarray(
        compRow.offset_bytes,
        compRow.offset_bytes + compRow.stored_length_bytes,
      );
      const badFrame = mutateStream(origFrame);
      const delta = badFrame.length - compRow.stored_length_bytes;
      const newPack = Buffer.concat([
        oldPack.subarray(0, compRow.offset_bytes),
        badFrame,
        oldPack.subarray(compRow.offset_bytes + compRow.stored_length_bytes),
      ]);
      compRow.stored_length_bytes = badFrame.length;
      for (const r of manifest.payload.tables) {
        if (r.member === compRow.member && r.offset_bytes > compRow.offset_bytes)
          r.offset_bytes += delta;
      }
      specs[packIdx] = {
        name: compRow.member,
        method: 0,
        rawData: newPack,
        uncompressedData: newPack,
      };
    });
    for (const res of await admitAllRuntimes(bad)) {
      assert.equal(res.status, 'rejected');
      assert.equal(res.reason, 'READ_CORE_INVALID');
    }
  }
});

test('V-CMP-16: decoded byte length mismatch and SHA-256 digest mismatch reject fail-closed before CBOR decode', async () => {
  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  const badLength = mutateManifest(tier1Zip, (manifest) => {
    const row = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
    row.decoded_length_bytes += 1;
  });
  for (const res of await admitAllRuntimes(badLength)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'READ_CORE_INVALID');
  }

  const badDigest = mutateManifest(tier1Zip, (manifest) => {
    manifest.payload.tables[0].digest = 'sha256:' + 'f'.repeat(64);
  });
  for (const res of await admitAllRuntimes(badDigest)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'SECTION_DIGEST');
  }
});

test('V-CMP-17: Tier 1 asset below supported loader version rejects with LOADER_VERSION_UNSUPPORTED / READ_UNSUPPORTED_VERSION', async () => {
  assert.equal(RFC0024_TIER1_MIN_LOADER_VERSION, '0.37.17');
  assert.equal(SUPPORTED_LOADER_VERSION, '0.38.1');
  assert.equal(
    assessLoaderCompatibility({ compatibility: { min_loader_version: '0.37.17' } })
      .loader_compatible,
    true,
  );
  assert.equal(
    assessLoaderCompatibility({ compatibility: { min_loader_version: '0.38.1' } })
      .loader_compatible,
    true,
  );
  assert.equal(
    assessLoaderCompatibility({ compatibility: { min_loader_version: '0.38.2' } })
      .loader_compatible,
    false,
  );

  const tier1Zip = inspectZipHeaders(
    createSectionAssetBytes(makeFixtureInput({ judgmentCount: 3 }), {
      compression: 'rfc0024-tier1',
    }).bytes,
  );
  const futureLoader = mutateManifest(tier1Zip, (manifest) => {
    manifest.compatibility.min_loader_version = '99.0.0';
  });
  for (const res of await admitAllRuntimes(futureLoader)) {
    assert.equal(res.status, 'rejected');
    assert.equal(res.reason, 'LOADER_VERSION_UNSUPPORTED');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-rfc0024-ver-'));
  const filePath = path.join(tmpDir, 'future.kdna');
  fs.writeFileSync(filePath, futureLoader);
  try {
    let hostCalls = 0;
    const noHost = createTrustedHostReadProvider({
      observe() {
        hostCalls++;
        throw new Error('must reject before host observe');
      },
      deliver: () => true,
    });
    const readRes = await readSectionNode(
      filePath,
      {
        request_id: 'rfc0024:ver-gate',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 1024 * 1024,
        mode: 'catalog',
        selection: null,
        handle: null,
      },
      createSectionReadAuthority(() => true),
      noHost,
    );
    assert.equal(readRes.envelope.status, 'rejected');
    assert.equal(readRes.envelope.diagnostics[0].code, 'READ_UNSUPPORTED_VERSION');
    assert.equal(hostCalls, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
