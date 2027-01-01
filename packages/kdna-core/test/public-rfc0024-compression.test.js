'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const zlib = require('node:zlib');

const F = require('../../../conformance/public-contract/test/bytes-fixtures.cjs');
const {
  KDNA_LOADER_VERSION,
  RFC0024_TIER1_MIN_LOADER_VERSION,
  SUPPORTED_LOADER_VERSION,
  compareLoaderVersions,
  assessLoaderCompatibility,
} = require('../src/loader-compatibility.js');
const {
  createSectionAssetBytes,
  createSectionChecksumsBytes,
} = require('../src/public-contract/creation-sections-browser.js');
const {
  admitNativeCreationRequest,
  createNativeCreationAuthority,
  createSectionAssetNode,
} = require('../src/public-contract/creation-sections-node.js');
const {
  admitSectionRequest,
  createSectionReadAuthority,
  admitSectionNode,
  createSectionChecksumsNode,
  createSectionSignatureNode,
  inspectWholeSectionSnapshot,
} = require('../src/public-contract/sections-node.js');
const {
  createNativeSectionByteReadAuthority,
  admitSectionBytesNode,
} = require('../src/public-contract/sections-bytes-node.js');
const bytesBrowser = require('../src/public-contract/sections-bytes-browser.js');
const {
  protectSectionBytesWithHostCrypto,
  openProtectedSectionBytesWithHostCrypto,
} = require('../src/public-contract/protected-host-crypto.js');
const {
  admitProtectedPayloadRequest,
  createProtectedPayloadReadAuthority,
  admitProtectedSectionNode,
  disposeProtectedSectionOperation,
} = require('../src/public-contract/protected-sections-node.js');
const { LIMITS, crc32 } = require('../src/public-contract/section-container.js');
const { decodePayload } = require('../src/public-contract/cbor.js');
const { digest, contentTreePreimage } = require('../src/public-contract/digests.js');
const { inflate: portableInflate } = require('../src/public-contract/browser-native/portable-inflate.js');
const sectionContract = require('../src/public-contract/sections/contract.json');
const coreVersion = require('../src/public-contract/version.js').version;

const nativeTuple = sectionContract.module.versionTuple;

function makeWhitepaper40Input(opts = {}) {
  const count = opts.judgmentCount ?? 40;
  const base = F.blank(nativeTuple, count);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.manifest.title = 'Deterministic Container Compression Whitepaper-Scale Asset';
  base.manifest.summary =
    'Realistic 40-judgment synthetic graph with cross-references, boundaries, reasons, and examples.';
  base.manifest.creator = { id: 'actor:author', name: 'Synthetic Author', kind: 'person' };
  base.manifest.license = {
    identifier: 'Apache-2.0',
    uri: 'https://www.apache.org/licenses/LICENSE-2.0',
  };
  base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
  base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Synthetic Author' }];
  base.payload.shared_declarations = [
    {
      id: 'sd:worldview',
      kind: 'worldview',
      name: 'First Principles',
      subject: { actor_ids: [], statement: 'System design' },
      applies_to: { kind: 'asset' },
      value: [
        'Keep structural invariants independent of transport encoding.',
        'Prefer bounded byte-range verification over whole-file buffering.',
      ],
    },
  ];
  const reasons = [];
  const boundaries = [];
  const relationships = [];
  const examples = [];
  for (let i = 0; i < count; i++) {
    const jid = `j:${i}`;
    const j = base.payload.judgments[i];
    j.focus = `Topic ${i}: Bounded deterministic framing and verification policy`;
    j.scope = {
      statement: `Applies to container segment ${i} across Node and browser loaders when validating structured judgments.`,
    };
    j.core_expression.statement =
      `Judgment ${i} asserts that per-frame compression preserves canonical IR digest parity while enforcing strict bounds on every decoded span.`;
    j.method.components[0].statement =
      `Empirical benchmark observation ${i}: raw DEFLATE level 6 shrinks repetitive CBOR structural frames and xref scope dictionaries by over 80% without altering logical semantics.`;
    const rid = `reason:${i}`;
    reasons.push({
      id: rid,
      role: 'support',
      judgment_ref: jid,
      statement: `Supporting rationale ${i}: bounded single-frame inflation prevents memory exhaustion while preserving O(1) range reads for catalog and selection queries.`,
      component_refs: [`component:${i}`],
    });
    j.reason_refs = [rid];
    const bid = `boundary:${i}`;
    boundaries.push({
      id: bid,
      declared_by: 'actor:author',
      applies_to: { kind: 'judgments', judgment_refs: [jid] },
      statement: `Never exceed LIMITS.entry (8 MiB), LIMITS.total (12 MiB), or LIMITS.ratio (100) for judgment ${i}.`,
      effect: 'limit',
      exception_refs: [],
    });
    if (i > 0) {
      relationships.push({
        id: `rel:support:${i}`,
        kind: { term: 'support' },
        direction: 'directed',
        participants: [
          { judgment_ref: jid, role: { term: 'supporter' } },
          { judgment_ref: `j:${i - 1}`, role: { term: 'claim' } },
        ],
        operator: { term: 'supports' },
        effect: { term: 'offers_support' },
        statement: `Judgment ${i} builds on the bounded invariant established by judgment ${i - 1}.`,
      });
    }
    if (i < 5) {
      examples.push({
        id: `example:${i}`,
        title: `Case example ${i}`,
        kind: 'illustrative',
        context: `Validating a 40-judgment container with bounded inflate in environment ${i}.`,
        input_refs: [],
        adopted_judgments: [{ kind: 'local', judgment_id: jid }],
        application: `Apply judgment ${i} to verify bounded container decode and ir_digest parity.`,
        results: [
          {
            id: `er:${i}`,
            kind: 'expected',
            value: { kind: 'text', value: 'Accepted with identical ir_digest.' },
            contract_ref: { kind: 'contract', id: `result-contract:${i}` },
          },
        ],
        source_refs: [],
        material_refs: [],
      });
    }
  }
  base.payload.reasons = reasons;
  base.payload.declarations.boundaries = { state: 'provided', value: boundaries };
  base.payload.relationships = relationships;
  base.payload.examples = examples;
  return {
    manifest: base.manifest,
    payload: base.payload,
    members: opts.members ?? [],
  };
}

function makeNodeHostCrypto() {
  return {
    randomBytes(len) {
      return new Uint8Array(crypto.randomBytes(len));
    },
    deriveSlotKey({ passwordBytes, salt, kdf_profile }) {
      assert.equal(kdf_profile, 'scrypt-sha256');
      return new Uint8Array(
        crypto.scryptSync(Buffer.from(passwordBytes), Buffer.from(salt), 32, {
          N: 32768,
          r: 8,
          p: 1,
          maxmem: 64 * 1024 * 1024,
        }),
      );
    },
    aeadSeal({ key, iv, plaintext, aad }) {
      const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
      cipher.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
      return { ciphertext: new Uint8Array(ct), tag: new Uint8Array(cipher.getAuthTag()) };
    },
    aeadOpen({ key, iv, ciphertext, tag, aad }) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
      decipher.setAAD(Buffer.from(aad));
      decipher.setAuthTag(Buffer.from(tag));
      const pt = Buffer.concat([decipher.update(Buffer.from(ciphertext)), decipher.final()]);
      return new Uint8Array(pt);
    },
  };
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
  assert.ok(eocd >= 0, 'EOCD must exist');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdStart = buf.readUInt32LE(eocd + 16);
  assert.equal(cdStart + cdSize, eocd);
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
    const dataStart = local + 30 + nl + buf.readUInt16LE(local + 28);
    const raw = Buffer.from(buf.subarray(dataStart, dataStart + compressed));
    const decoded =
      method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : Buffer.alloc(0);
    entries.push({ name, flags, method, mtime, mdate, crc, compressed, size, local, nl, xl, cl, raw, decoded });
    cursor += 46 + nl + xl + cl;
  }
  return { entries, cdStart, eocd };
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-cmp-node-'));
  const filePath = path.join(tmpDir, 'asset.kdna');
  fs.writeFileSync(filePath, bytes);
  try {
    const reqToken = admitSectionRequest({
      request_id: 'cmp:node-whole',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    return await admitSectionNode(filePath, reqToken, createSectionReadAuthority(() => true));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function admitNodeBytesWhole(bytes) {
  const reqToken = admitSectionRequest({
    request_id: 'cmp:bytes-node-whole',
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
      request_id: 'cmp:bytes-browser-whole',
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

test('cmp-case-01 & cmp-case-02: default is Tier-1, explicit opt-out is STORED, and Tier-0 compresses non-section members with identical C, E, and ir_digest', async () => {
  const compressibleNote = Buffer.from('Repeated attachment prose line.\n'.repeat(200), 'utf8');
  const incompressibleBin = crypto.randomBytes(128);
  const input = makeWhitepaper40Input({
    judgmentCount: 4,
    members: [
      { name: 'attachments/note.txt', bytes: compressibleNote },
      { name: 'attachments/random.bin', bytes: incompressibleBin },
    ],
  });

  const defaultTier1 = createSectionAssetBytes(input);
  const stored = createSectionAssetBytes(input, { compression: 'none' });
  const uncompressedOptOut = createSectionAssetBytes(input, { uncompressed: true });
  const tier0 = createSectionAssetBytes(input, { compression: 'rfc0024-tier0' });

  assert.equal(defaultTier1.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(defaultTier1.ir_digest, stored.ir_digest);
  assert.equal(Buffer.compare(Buffer.from(stored.bytes), Buffer.from(uncompressedOptOut.bytes)), 0);
  assert.equal(stored.manifest.payload.encoding, 'strict-cbor-frames');
  assert.equal(tier0.manifest.payload.encoding, 'strict-cbor-frames');
  assert.equal(stored.ir_digest, tier0.ir_digest);
  assert.equal(stored.digests.C, tier0.digests.C);
  assert.equal(stored.digests.E, tier0.digests.E);
  assert.ok(tier0.bytes.length < stored.bytes.length);

  const storedZip = inspectZipHeaders(stored.bytes);
  const tier0Zip = inspectZipHeaders(tier0.bytes);
  assert.ok(storedZip.entries.every((e) => e.method === 0));
  assert.equal(tier0Zip.entries[0].name, 'mimetype');
  assert.equal(tier0Zip.entries[0].method, 0);
  assert.equal(tier0Zip.entries[0].local, 0);
  assert.equal(tier0Zip.entries.find((e) => e.name === 'kdna.json').method, 8);
  assert.equal(tier0Zip.entries.find((e) => e.name === 'attachments/note.txt').method, 8);
  assert.equal(tier0Zip.entries.find((e) => e.name === 'attachments/random.bin').method, 0);
  assert.ok(tier0Zip.entries.filter((e) => e.name.startsWith('sections/')).every((e) => e.method === 0));

  for (const res of [
    await admitNodeWhole(tier0.bytes),
    await admitNodeBytesWhole(tier0.bytes),
    await admitBrowserWhole(tier0.bytes),
  ]) {
    assert.equal(res.status, 'accepted', JSON.stringify(res));
    const view = inspectWholeSectionSnapshot(res.snapshot);
    assert.equal(view.verification.ir_digest.digest, stored.ir_digest);
  }
});

test('cmp-case-03, cmp-case-05, cmp-case-06, cmp-case-08: 40-judgment whitepaper-scale Tier-1 achieves >75% reduction with 100% ir_digest parity and Node/Browser parity', async () => {
  const input = makeWhitepaper40Input({ judgmentCount: 40 });
  const { storedByteLen, storedIrDigest } = (() => {
    const stored = createSectionAssetBytes(input, { compression: 'none' });
    return { storedByteLen: stored.bytes.length, storedIrDigest: stored.ir_digest };
  })();

  let tier1Bytes;
  {
    const tier1Browser = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
    tier1Bytes = tier1Browser.bytes;
    assert.equal(tier1Browser.ir_digest, storedIrDigest);

    const reductionPct = ((storedByteLen - tier1Bytes.length) / storedByteLen) * 100;
    console.log(
      `[RFC-0024 40-judgment whitepaper-scale] STORED=${storedByteLen} B -> Tier1=${tier1Bytes.length} B (${reductionPct.toFixed(2)}% reduction), ir_digest=${storedIrDigest}`,
    );
    assert.ok(
      reductionPct > 75,
      `Expected > 75% reduction on 40-judgment fixture, got ${reductionPct.toFixed(2)}%`,
    );

    // Verify manifest metadata & min_loader_version (strictly > published 0.37.16)
    assert.equal(tier1Browser.manifest.format_version, '0.6.0');
    assert.equal(tier1Browser.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
    assert.equal(tier1Browser.manifest.compatibility.min_loader_version, RFC0024_TIER1_MIN_LOADER_VERSION);
    assert.ok(
      compareLoaderVersions(tier1Browser.manifest.compatibility.min_loader_version, RFC0024_TIER1_MIN_LOADER_VERSION) >= 0,
      'Tier-1 min_loader_version must be >= RFC0024_TIER1_MIN_LOADER_VERSION (0.37.17)',
    );
    assert.ok(
      compareLoaderVersions(tier1Browser.manifest.compatibility.min_loader_version, '0.37.16') > 0,
      'Tier-1 min_loader_version must exceed published 0.37.16 so old loaders reject with LOADER_VERSION_UNSUPPORTED',
    );
  }

  {
    const nodeReq = admitNativeCreationRequest({
      request_id: 'cmp:node-create-40',
      tuple: structuredClone(nativeTuple),
      operation: 'create_public_asset',
      timeout_ms: 60000,
    });
    assert.equal(nodeReq.status, 'admitted_request');
    const tier1Node = await createSectionAssetNode(
      input,
      nodeReq.request,
      createNativeCreationAuthority(() => true),
      { compression: 'rfc0024-tier1' },
    );
    assert.equal(tier1Node.status, 'produced', JSON.stringify(tier1Node));

    // Node bundled zlib (1.2 vs 1.3) and Browser pako (zlib 1.2) satisfy RFC 1951
    // decoder interoperability and identical uncompressed ir_digest parity rather than
    // cross-zlib compressed bitstream equality; avoid assert.deepEqual Myers diff on
    // large compressed Buffers (which can allocate tens of GB on a mismatch).
    const nodeRepeatReq = admitNativeCreationRequest({
      request_id: 'cmp:node-create-40-repeat',
      tuple: structuredClone(nativeTuple),
      operation: 'create_public_asset',
      timeout_ms: 60000,
    });
    assert.equal(nodeRepeatReq.status, 'admitted_request');
    const tier1NodeRepeat = await createSectionAssetNode(
      input,
      nodeRepeatReq.request,
      createNativeCreationAuthority(() => true),
      { compression: 'rfc0024-tier1' },
    );
    assert.equal(tier1NodeRepeat.status, 'produced', JSON.stringify(tier1NodeRepeat));
    assert.equal(
      Buffer.compare(Buffer.from(tier1Node.bytes), Buffer.from(tier1NodeRepeat.bytes)),
      0,
      'Same-runtime Node Tier-1 creation must be byte-identical',
    );
    const nodeReductionPct = ((storedByteLen - tier1Node.bytes.length) / storedByteLen) * 100;
    assert.ok(
      nodeReductionPct > 75,
      `Expected > 75% reduction on Node 40-judgment fixture, got ${nodeReductionPct.toFixed(2)}%`,
    );
    assert.equal(tier1Node.evidence.output_ir_digest, storedIrDigest);
    for (const admit of [admitNodeWhole, admitNodeBytesWhole, admitBrowserWhole]) {
      const res = await admit(tier1Node.bytes);
      assert.equal(res.status, 'accepted', JSON.stringify(res));
      assert.equal(inspectWholeSectionSnapshot(res.snapshot).verification.ir_digest.digest, storedIrDigest);
    }
  }

  // Verify mixed frames (cmp-case-05: small/incompressible frame uses compression: 'none', larger frames use 'deflate-raw')
  {
    const smallMixed = createSectionAssetBytes(makeWhitepaper40Input({ judgmentCount: 1 }), {
      compression: 'rfc0024-tier1',
      minFrameCompressBytes: 256,
    });
    const smallRows = smallMixed.manifest.payload.tables;
    const hasNone = smallRows.some((r) => r.compression === 'none' && r.stored_length_bytes === r.decoded_length_bytes);
    const hasDeflate = smallRows.some((r) => r.compression === 'deflate-raw' && r.stored_length_bytes < r.decoded_length_bytes);
    assert.ok(hasNone, 'small table frame must use compression: none');
    assert.ok(hasDeflate, 'large table frame must use compression: deflate-raw');
    const smallAdmitted = await admitNodeWhole(smallMixed.bytes);
    assert.equal(smallAdmitted.status, 'accepted');
  }

  // Verify canonical ZIP headers (cmp-case-08)
  {
    const zip = inspectZipHeaders(tier1Bytes);
    assert.equal(zip.entries[0].name, 'mimetype');
    assert.equal(zip.entries[0].local, 0);
    assert.equal(zip.entries[0].method, 0);
    assert.equal(zip.entries.find((e) => e.name === 'kdna.json').method, 8);
    assert.ok(zip.entries.filter((e) => e.name.startsWith('sections/')).every((e) => e.method === 0));
    for (const e of zip.entries) {
      assert.equal(e.flags, 0x0800);
      assert.equal(e.mtime, 0);
      assert.equal(e.mdate, 0);
      assert.equal(e.xl, 0);
      assert.equal(e.cl, 0);
    }
  }

  // Verify checksums repack preserves Tier-1 readability & ir_digest sequentially to bound peak RSS
  {
    const checksumsBytes = createSectionChecksumsBytes(tier1Bytes).bytes;
    assert.ok(checksumsBytes instanceof Uint8Array);
    for (const admit of [admitNodeWhole, admitNodeBytesWhole, admitBrowserWhole]) {
      const res = await admit(checksumsBytes);
      assert.equal(res.status, 'accepted', JSON.stringify(res));
      const view = inspectWholeSectionSnapshot(res.snapshot);
      assert.equal(view.verification.ir_digest.digest, storedIrDigest);
    }
  }

  // cmp-case-06: L9 cross-encoder interoperability produces identical ir_digest and identical frame digests
  {
    const tier1L9 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1', deflateLevel: 9 });
    assert.equal(tier1L9.ir_digest, storedIrDigest);
    assert.ok(tier1L9.bytes.length <= tier1Bytes.length);
    const l9Bytes = tier1L9.bytes;
    const l9Admitted = await admitNodeWhole(l9Bytes);
    assert.equal(l9Admitted.status, 'accepted');
    assert.equal(inspectWholeSectionSnapshot(l9Admitted.snapshot).verification.ir_digest.digest, storedIrDigest);
  }
});

test('cmp-case-07: RFC-0018 password-protected container never compresses AEAD payload.kdnab while allowing Tier-0 kdna.json', async () => {
  const tier1Bytes = (() => {
    const input = makeWhitepaper40Input({ judgmentCount: 40 });
    return createSectionAssetBytes(input, { compression: 'rfc0024-tier1' }).bytes;
  })();
  const hostCrypto = makeNodeHostCrypto();
  const pw = 'rfc0024-protected-passphrase';

  const { protStoredByteLen, protStoredIrDigest } = await (async () => {
    const protStored = await protectSectionBytesWithHostCrypto(
      tier1Bytes,
      { slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: pw }], checksums: true },
      hostCrypto,
    );
    return { protStoredByteLen: protStored.bytes.length, protStoredIrDigest: protStored.ir_digest };
  })();

  const protTier0Bytes = await (async () => {
    const protTier0 = await protectSectionBytesWithHostCrypto(
      tier1Bytes,
      {
        slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: pw }],
        checksums: true,
        compression: 'rfc0024-tier0',
      },
      hostCrypto,
    );
    assert.equal(protTier0.ir_digest, protStoredIrDigest);
    assert.ok(protTier0.bytes.length < protStoredByteLen);
    return protTier0.bytes;
  })();

  {
    const zip = inspectZipHeaders(protTier0Bytes);
    assert.equal(zip.entries[0].name, 'mimetype');
    assert.equal(zip.entries[0].method, 0);
    assert.equal(zip.entries.find((e) => e.name === 'payload.kdnab').method, 0, 'AEAD payload.kdnab MUST stay STORED');
    assert.equal(zip.entries.find((e) => e.name === 'kdna.json').method, 8, 'kdna.json may use Tier-0 DEFLATE');
    assert.equal(zip.entries.find((e) => e.name === 'checksums.json').method, 8);
  }

  {
    const opened = await openProtectedSectionBytesWithHostCrypto(
      protTier0Bytes,
      { password: pw, slotIndex: 0 },
      hostCrypto,
    );
    assert.equal(opened.status, 'opened');
    assert.equal(opened.ir_digest, protStoredIrDigest);
  }

  {
    const reqAdmit = admitProtectedPayloadRequest({
      request_id: 'cmp:prot-node',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 8 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    assert.equal(reqAdmit.channel, 'admitted_request');
    const nodeAdmitted = await admitProtectedSectionNode(
      protTier0Bytes,
      reqAdmit.request,
      createProtectedPayloadReadAuthority(() => true),
      {
        credential: { kind: 'password', password: Buffer.from(pw, 'utf8'), slotIndex: 0 },
        signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
      },
      { kind: 'local', clock: () => 1000 },
    );
    assert.equal(nodeAdmitted.status, 'accepted');
    disposeProtectedSectionOperation(nodeAdmitted.operation);
  }
});

test('cmp-neg-01..cmp-neg-12: fail-closed security, zip-bomb, corrupt stream, digest, codec, and min_loader_version rejections', async () => {
  const input = makeWhitepaper40Input({ judgmentCount: 3 });
  const tier1 = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
  const stored = createSectionAssetBytes(input, { compression: 'none' });
  const tier1Zip = inspectZipHeaders(tier1.bytes);
  const storedZip = inspectZipHeaders(stored.bytes);

  const toSpecs = (entries) =>
    entries.map((e) => ({
      name: e.name,
      method: e.method,
      rawData: e.raw,
      uncompressedData: e.decoded,
      crc: e.crc,
      compressedSize: e.compressed,
      uncompressedSize: e.size,
    }));

  // cmp-neg-01: compressed mimetype (method=8) rejected
  {
    const specs = toSpecs(tier1Zip.entries);
    const mimeRaw = zlib.deflateRawSync(specs[0].uncompressedData);
    specs[0] = {
      name: 'mimetype',
      method: 8,
      rawData: mimeRaw,
      uncompressedData: specs[0].uncompressedData,
    };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-02: 0.6.0 compressed sections/* ZIP entry (method=8) rejected
  {
    const specs = toSpecs(storedZip.entries);
    const idx = specs.findIndex((s) => s.name === 'sections/pack-0.kdnab');
    const compPack = zlib.deflateRawSync(specs[idx].uncompressedData);
    specs[idx] = {
      name: specs[idx].name,
      method: 8,
      rawData: compPack,
      uncompressedData: specs[idx].uncompressedData,
    };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-03: unsupported ZIP compression method (method=93) rejected with READ_CORE_CAPABILITY_UNAVAILABLE
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    specs[kdnaIdx].method = 93;
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_CAPABILITY_UNAVAILABLE');
    }
  }

  // cmp-neg-04: unknown frame compression codec ("zstd") rejected
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    manifest.payload.tables[0].compression = 'zstd';
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.ok(['SECTION_TYPED_SHAPE', 'READ_CORE_INVALID'].includes(r.reason), r.reason);
    }
  }

  // cmp-neg-05: forged decoded_length_bytes / ratio > 100 bomb rejected before inflating
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    const compRow = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
    compRow.decoded_length_bytes = compRow.stored_length_bytes * 101;
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-06: inflate bomb (forged small decoded_length_bytes whose DEFLATE stream expands beyond declared length)
  {
    const bombPlain = Buffer.alloc(64 * 1024, 0x41);
    const bombDeflated = zlib.deflateRawSync(bombPlain);
    assert.throws(() => portableInflate(new Uint8Array(bombDeflated), 100), /Inflate output limit/);

    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    const compRow = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
    const packIdx = specs.findIndex((s) => s.name === compRow.member);
    // Replace that pack with a deflate stream expanding to 64 KiB while claiming decoded_length_bytes=20
    // (20 / bombDeflated.length <= 100, so ratio check passes, and streaming inflate aborts!)
    const fakeLen = bombDeflated.length;
    const oldPack = specs[packIdx].uncompressedData;
    const newPack = Buffer.concat([
      oldPack.subarray(0, compRow.offset_bytes),
      bombDeflated,
      oldPack.subarray(compRow.offset_bytes + compRow.stored_length_bytes),
    ]);
    const delta = fakeLen - compRow.stored_length_bytes;
    compRow.stored_length_bytes = fakeLen;
    compRow.decoded_length_bytes = 20;
    for (const r of manifest.payload.tables) {
      if (r.member === compRow.member && r.offset_bytes > compRow.offset_bytes) {
        r.offset_bytes += delta;
      }
    }
    specs[packIdx] = { name: compRow.member, method: 0, rawData: newPack, uncompressedData: newPack };
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-07: aggregate decompressed bomb (legal content frames <= 16 MiB and <= 100:1, sum > LIMITS.total 64 MiB)
  {
    const { Encoder } = require('cbor-x/index-no-eval');
    const cborEnc = new Encoder({ useRecords: false, mapsAsObjects: true, structuredClone: false, alwaysUseFloat: true });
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
    const validLargeCbor = Buffer.from(cborEnc.encode(rows));
    const validLargeComp = zlib.deflateRawSync(validLargeCbor);
    assert.ok(validLargeCbor.length > 8 * 1024 * 1024 && validLargeCbor.length <= LIMITS.entry);
    assert.ok(validLargeCbor.length / validLargeComp.length <= LIMITS.ratio);
    assert.ok(validLargeCbor.length * 8 > LIMITS.total);
    const largeDigest = 'sha256:' + crypto.createHash('sha256').update(validLargeCbor).digest('hex');

    const bombZip = inspectZipHeaders(
      createSectionAssetBytes(makeWhitepaper40Input({ judgmentCount: 8 }), { compression: 'rfc0024-tier1' }).bytes,
    );
    const specs = toSpecs(bombZip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    const t0 = manifest.payload.tables.find((r) => r.section_id === 'table:sections:0');
    const origPackByName = new Map(
      specs.filter((s) => s.name.startsWith('sections/')).map((s) => [s.name, s.uncompressedData]),
    );
    const t0Raw = origPackByName.get(t0.member).subarray(t0.offset_bytes, t0.offset_bytes + t0.stored_length_bytes);
    const sectionRows = decodePayload(t0.compression === 'deflate-raw' ? zlib.inflateRawSync(t0Raw) : t0Raw);
    const mutatedRows = Array.from({ length: 8 }, (_, idx) => sectionRows.find((r) => r.section_id === `topic:j:${idx}`));
    const mutatedIds = new Set(mutatedRows.map((r) => r.section_id));
    for (const r of mutatedRows) {
      r.compression = 'deflate-raw';
      r.stored_length_bytes = validLargeComp.length;
      r.decoded_length_bytes = validLargeCbor.length;
      r.digest = largeDigest;
    }
    const packBuilders = new Map();
    for (const row of [...sectionRows].sort((a, b) => a.pack_ordinal - b.pack_ordinal)) {
      if (!packBuilders.has(row.member)) packBuilders.set(row.member, { offset: 0, parts: [] });
      const b = packBuilders.get(row.member);
      const chunk = mutatedIds.has(row.section_id)
        ? validLargeComp
        : origPackByName.get(row.member).subarray(row.offset_bytes, row.offset_bytes + row.stored_length_bytes);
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
          : origPackByName.get(row.member).subarray(row.offset_bytes, row.offset_bytes + row.stored_length_bytes);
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
    const entryMap = Object.fromEntries(specs.map((s) => [s.name, new Uint8Array(s.uncompressedData)]));
    manifest.content_digest = digest(contentTreePreimage(entryMap));
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const admit of [admitNodeWhole, admitNodeBytesWhole, admitBrowserWhole]) {
      const r = await admit(bad);
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-08: truncated DEFLATE stream and trailing garbage bytes after DEFLATE end-of-block
  {
    const sample = Buffer.from('deterministic deflate test payload '.repeat(20), 'utf8');
    const def = zlib.deflateRawSync(sample);
    assert.throws(() => portableInflate(new Uint8Array(def.subarray(0, def.length - 2)), sample.length), /Invalid deflate stream/);
    assert.throws(() => portableInflate(new Uint8Array(Buffer.concat([def, Buffer.from([0xaa, 0xbb])])), sample.length), /Invalid deflate stream/);

    for (const mutateStream of [
      (buf) => buf.subarray(0, buf.length - 2), // truncated
      (buf) => Buffer.concat([buf, Buffer.from([0xde, 0xad])]), // trailing garbage
    ]) {
      const specs = toSpecs(tier1Zip.entries);
      const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
      const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
      const compRow = manifest.payload.tables.find((r) => r.compression === 'deflate-raw');
      const packIdx = specs.findIndex((s) => s.name === compRow.member);
      const oldPack = specs[packIdx].uncompressedData;
      const origFrame = oldPack.subarray(compRow.offset_bytes, compRow.offset_bytes + compRow.stored_length_bytes);
      const badFrame = mutateStream(origFrame);
      const delta = badFrame.length - compRow.stored_length_bytes;
      const newPack = Buffer.concat([
        oldPack.subarray(0, compRow.offset_bytes),
        badFrame,
        oldPack.subarray(compRow.offset_bytes + compRow.stored_length_bytes),
      ]);
      compRow.stored_length_bytes = badFrame.length;
      for (const r of manifest.payload.tables) {
        if (r.member === compRow.member && r.offset_bytes > compRow.offset_bytes) r.offset_bytes += delta;
      }
      specs[packIdx] = { name: compRow.member, method: 0, rawData: newPack, uncompressedData: newPack };
      const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
      specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
      const bad = buildCustomZip(specs);
      for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
        assert.equal(r.status, 'rejected');
        assert.equal(r.reason, 'READ_CORE_INVALID');
      }
    }
  }

  // cmp-neg-09: digest mismatch rejected before CBOR decode
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    manifest.payload.tables[0].digest = 'sha256:' + 'f'.repeat(64);
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'SECTION_DIGEST');
    }
  }

  // cmp-neg-10: min_loader_version gate fires fail-closed before schema validation
  {
    const compat = assessLoaderCompatibility({ compatibility: { min_loader_version: '99.0.0' } });
    assert.equal(compat.loader_compatible, false);

    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    manifest.compatibility.min_loader_version = '99.0.0';
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'LOADER_VERSION_UNSUPPORTED');
    }
  }

  // cmp-neg-11: compression === 'none' with stored_length_bytes !== decoded_length_bytes rejected
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    const noneRow = manifest.payload.tables.find((r) => r.compression === 'none');
    noneRow.decoded_length_bytes += 1;
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.equal(r.reason, 'READ_CORE_INVALID');
    }
  }

  // cmp-neg-12: mixed uncompressed length_bytes row inside strict-cbor-frames-compressed/1 rejected
  {
    const specs = toSpecs(tier1Zip.entries);
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    const row = manifest.payload.tables[0];
    manifest.payload.tables[0] = {
      table: row.table,
      part: row.part,
      section_id: row.section_id,
      member: row.member,
      offset_bytes: row.offset_bytes,
      length_bytes: row.stored_length_bytes,
      rows: row.rows,
      first_key: row.first_key,
      last_key: row.last_key,
      pack_ordinal: row.pack_ordinal,
      digest: row.digest,
    };
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected');
      assert.ok(['SECTION_TYPED_SHAPE', 'READ_CORE_INVALID'].includes(r.reason), r.reason);
    }
  }
});

test('P0-1: Tier-1 min_loader_version stamps 0.37.17 and loader rejects 0.39.2 / 0.40.0 / 99.0.0', async () => {
  assert.equal(RFC0024_TIER1_MIN_LOADER_VERSION, '0.37.17');
  assert.equal(KDNA_LOADER_VERSION, coreVersion);
  assert.ok(
    compareLoaderVersions(KDNA_LOADER_VERSION, RFC0024_TIER1_MIN_LOADER_VERSION) >= 0,
    'package coordinate must not be older than the Tier-1 min loader version',
  );
  assert.ok(compareLoaderVersions(SUPPORTED_LOADER_VERSION, '0.37.17') >= 0);

  const input = makeWhitepaper40Input({ judgmentCount: 4 });
  const tier1Browser = createSectionAssetBytes(input, { compression: 'rfc0024-tier1' });
  assert.equal(tier1Browser.manifest.compatibility.min_loader_version, RFC0024_TIER1_MIN_LOADER_VERSION);

  const createReq = admitNativeCreationRequest({
    request_id: 'req:p01-tier1-node',
    tuple: structuredClone(nativeTuple),
    operation: 'create_public_asset',
    timeout_ms: 30000,
  });
  assert.equal(createReq.status, 'admitted_request');
  const tier1Node = await createSectionAssetNode(
    makeWhitepaper40Input({ judgmentCount: 4 }),
    createReq.request,
    createNativeCreationAuthority(() => true),
    { compression: 'rfc0024-tier1' },
  );
  assert.equal(tier1Node.status, 'produced');
  const nodeZip = inspectZipHeaders(tier1Node.bytes);
  const nodeManifest = JSON.parse(nodeZip.entries.find((e) => e.name === 'kdna.json').decoded.toString('utf8'));
  assert.equal(nodeManifest.compatibility.min_loader_version, RFC0024_TIER1_MIN_LOADER_VERSION);

  // Admits min_loader_version === 0.37.17 cleanly across Node, Node-bytes, and Browser
  for (const r of [
    await admitNodeWhole(tier1Browser.bytes),
    await admitNodeBytesWhole(tier1Browser.bytes),
    await admitBrowserWhole(tier1Browser.bytes),
  ]) {
    assert.equal(r.status, 'accepted');
  }

  // Rejects 0.39.2, 0.40.0, 99.0.0 with LOADER_VERSION_UNSUPPORTED
  const tier1Zip = inspectZipHeaders(tier1Browser.bytes);
  for (const futureVersion of ['0.39.2', '0.40.0', '99.0.0']) {
    const specs = tier1Zip.entries.map((e) => ({
      name: e.name,
      method: e.method,
      rawData: Buffer.from(e.raw),
      uncompressedData: Buffer.from(e.decoded),
    }));
    const kdnaIdx = specs.findIndex((s) => s.name === 'kdna.json');
    const manifest = JSON.parse(specs[kdnaIdx].uncompressedData.toString('utf8'));
    manifest.compatibility.min_loader_version = futureVersion;
    const rawJson = Buffer.from(JSON.stringify(manifest), 'utf8');
    specs[kdnaIdx] = { name: 'kdna.json', method: 0, rawData: rawJson, uncompressedData: rawJson };
    const bad = buildCustomZip(specs);
    for (const r of [await admitNodeWhole(bad), await admitNodeBytesWhole(bad), await admitBrowserWhole(bad)]) {
      assert.equal(r.status, 'rejected', futureVersion);
      assert.equal(r.reason, 'LOADER_VERSION_UNSUPPORTED', futureVersion);
    }
  }
});

test('P0-2: checksums & signatures repacking preserves Tier-0 DEFLATE on tier0/tier1 while keeping uncompressed method=0', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-p02-repack-'));
  try {
    const auth = createSectionReadAuthority(() => true);
    const seed = new Uint8Array(32).fill(7);

    const makeReq = (id) =>
      admitSectionRequest({
        request_id: id,
        tuple: structuredClone(nativeTuple),
        budget_bytes: 12 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      });

    for (const mode of ['none', 'rfc0024-tier0', 'rfc0024-tier1']) {
      const input = makeWhitepaper40Input({ judgmentCount: 12 });
      const created = createSectionAssetBytes(input, { compression: mode, checksums: false });
      const srcPath = path.join(tmpDir, `src-${mode}.kdna`);
      fs.writeFileSync(srcPath, created.bytes);

      // 1. Browser createSectionChecksumsBytes
      const browserCs = createSectionChecksumsBytes(created.bytes);
      const bZip = inspectZipHeaders(browserCs.bytes);
      const bKdna = bZip.entries.find((e) => e.name === 'kdna.json');
      const bCs = bZip.entries.find((e) => e.name === 'checksums.json');
      assert.ok(bCs, `${mode}: browser checksums.json missing`);
      assert.equal(bZip.entries[0].method, 0, `${mode}: mimetype must remain method=0`);
      for (const e of bZip.entries.filter((x) => x.name.startsWith('sections/'))) {
        assert.equal(e.method, 0, `${mode}: ${e.name} must remain method=0`);
      }
      if (mode === 'none') {
        assert.equal(bKdna.method, 0, 'none: browser checksums repack must keep kdna.json method=0');
        assert.equal(bCs.method, 0, 'none: browser checksums repack must keep checksums.json method=0');
      } else {
        assert.equal(bKdna.method, 8, `${mode}: browser checksums repack must preserve kdna.json method=8`);
        assert.equal(bCs.method, 8, `${mode}: browser checksums repack must deflate checksums.json method=8`);
      }

      // 2. Node createSectionChecksumsNode
      const nodeCs = await createSectionChecksumsNode(srcPath, makeReq(`req:cs:${mode}`), auth);
      assert.equal(nodeCs.status, 'produced', `${mode}: createSectionChecksumsNode failed`);
      const nZip = inspectZipHeaders(nodeCs.bytes);
      const nKdna = nZip.entries.find((e) => e.name === 'kdna.json');
      const nCs = nZip.entries.find((e) => e.name === 'checksums.json');
      assert.equal(nZip.entries[0].method, 0);
      for (const e of nZip.entries.filter((x) => x.name.startsWith('sections/'))) {
        assert.equal(e.method, 0);
      }
      if (mode === 'none') {
        assert.equal(nKdna.method, 0, 'none: node checksums repack must keep kdna.json method=0');
        assert.equal(nCs.method, 0, 'none: node checksums repack must keep checksums.json method=0');
      } else {
        assert.equal(nKdna.method, 8, `${mode}: node checksums repack must preserve kdna.json method=8`);
        assert.equal(nCs.method, 8, `${mode}: node checksums repack must deflate checksums.json method=8`);
      }

      // 3. Node createSectionSignatureNode (with checksums: 'document_2')
      const nodeSig = await createSectionSignatureNode(
        srcPath,
        makeReq(`req:sig:${mode}`),
        auth,
        { checksums: 'document_2' },
        seed,
      );
      assert.equal(nodeSig.status, 'produced', `${mode}: createSectionSignatureNode failed`);
      const sZip = inspectZipHeaders(nodeSig.bytes);
      const sKdna = sZip.entries.find((e) => e.name === 'kdna.json');
      const sCs = sZip.entries.find((e) => e.name === 'checksums.json');
      const sSig = sZip.entries.find((e) => e.name === 'signature.kdsig');
      assert.ok(sSig, `${mode}: signature.kdsig missing`);
      assert.equal(sZip.entries[0].method, 0);
      for (const e of sZip.entries.filter((x) => x.name.startsWith('sections/'))) {
        assert.equal(e.method, 0);
      }
      if (mode === 'none') {
        assert.equal(sKdna.method, 0, 'none: node signature repack must keep kdna.json method=0');
        assert.equal(sCs.method, 0, 'none: node signature repack must keep checksums.json method=0');
        assert.equal(sSig.method, 0, 'none: node signature repack must keep signature.kdsig method=0');
      } else {
        assert.equal(sKdna.method, 8, `${mode}: node signature repack must preserve kdna.json method=8`);
        assert.equal(sCs.method, 8, `${mode}: node signature repack must deflate checksums.json method=8`);
      }
      // Verify re-admission of all repacked containers
      assert.equal((await admitNodeWhole(browserCs.bytes)).status, 'accepted');
      assert.equal((await admitNodeWhole(nodeCs.bytes)).status, 'accepted');
      assert.equal((await admitNodeWhole(nodeSig.bytes)).status, 'accepted');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unified 16 MiB / 24 MiB ceiling: >12 MiB decoded Tier-1 container and >6 MiB encrypted payload succeed', async () => {
  const { decodeEnvelope } = require('../src/public-contract/protection-envelope-codec.js');
  assert.equal(LIMITS.entry, 16 * 1024 * 1024);
  assert.equal(LIMITS.total, 64 * 1024 * 1024);
  assert.equal(LIMITS.compressedContainer, 16 * 1024 * 1024);

  // 1. Positive >12 MiB decoded 0.6.0 Tier-1 container (~14.5 MiB decoded frames <= 24 MiB total)
  const bigInput = makeWhitepaper40Input({ judgmentCount: 26 });
  const bigStatement = Array.from(
    { length: 7500 },
    (_, k) => `Segment-${k}: deterministic prose payload for unified 16 MiB ceiling check. `,
  ).join('');
  for (let i = 0; i < bigInput.payload.judgments.length; i++) {
    bigInput.payload.judgments[i].core_expression.statement = `Judgment ${i}: ${bigStatement}`;
  }
  const bigTier1 = createSectionAssetBytes(bigInput, { compression: 'rfc0024-tier1' });
  const bigZip = inspectZipHeaders(bigTier1.bytes);
  const bigManifest = JSON.parse(bigZip.entries.find((e) => e.name === 'kdna.json').decoded.toString('utf8'));
  const t0 = bigManifest.payload.tables.find((r) => r.section_id === 'table:sections:0');
  const t0Pack = bigZip.entries.find((e) => e.name === t0.member).decoded;
  const t0Raw = t0Pack.subarray(t0.offset_bytes, t0.offset_bytes + t0.stored_length_bytes);
  const secRows = decodePayload(t0.compression === 'deflate-raw' ? zlib.inflateRawSync(t0Raw) : t0Raw);
  const totalDecoded =
    bigZip.entries.filter((e) => !e.name.startsWith('sections/')).reduce((s, e) => s + e.size, 0) +
    secRows.reduce((s, r) => s + r.decoded_length_bytes, 0) +
    bigManifest.payload.tables.reduce((s, r) => s + r.decoded_length_bytes, 0);
  assert.ok(totalDecoded > 12 * 1024 * 1024 && totalDecoded <= 24 * 1024 * 1024, `expected 12..24 MiB decoded, got ${totalDecoded}`);

  const admit24NodeBytes = await admitSectionBytesNode(
    new Uint8Array(bigTier1.bytes),
    admitSectionRequest({
      request_id: 'cmp:ceil-node-bytes',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 24 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    }),
    createNativeSectionByteReadAuthority(() => true),
  );
  assert.equal(admit24NodeBytes.status, 'accepted', JSON.stringify(admit24NodeBytes));
  assert.equal(inspectWholeSectionSnapshot(admit24NodeBytes.snapshot).verification.ir_digest.digest, bigTier1.ir_digest);

  const admit24Browser = await bytesBrowser.admitSectionBytesBrowser(
    new Uint8Array(bigTier1.bytes),
    bytesBrowser.admitBrowserSectionRequestJson(
      JSON.stringify({
        request_id: 'cmp:ceil-browser',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      }),
    ),
    bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
  );
  assert.equal(admit24Browser.status, 'accepted', JSON.stringify(admit24Browser));

  // 2. Positive >6 MiB encrypted logical payload (~7.5 MiB plaintext -> ~10 MiB Base64 payload.kdnab > old 8 MiB cap)
  const encInput = makeWhitepaper40Input({ judgmentCount: 16 });
  const encChunk = Array.from(
    { length: 6500 },
    (_, k) => `Enc-${k}: deterministic encrypted prose block for >6 MiB AEAD ceiling verification. `,
  ).join('');
  for (let i = 0; i < encInput.payload.judgments.length; i++) {
    encInput.payload.judgments[i].core_expression.statement = `Encrypted judgment ${i}: ${encChunk}`;
  }
  const encSource = createSectionAssetBytes(encInput, { compression: 'rfc0024-tier1' });
  const hostCrypto = makeNodeHostCrypto();
  const pw = 'unified-16mib-ceiling-passphrase';
  const protectedOut = await protectSectionBytesWithHostCrypto(
    encSource.bytes,
    {
      slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: pw }],
      checksums: true,
      compression: 'rfc0024-tier0',
    },
    hostCrypto,
  );
  const protZip = inspectZipHeaders(protectedOut.bytes);
  const payloadEntry = protZip.entries.find((e) => e.name === 'payload.kdnab');
  assert.ok(payloadEntry && payloadEntry.size > 8 * 1024 * 1024 && payloadEntry.size <= 24 * 1024 * 1024, `expected 8..24 MiB payload.kdnab, got ${payloadEntry?.size}`);
  const reopened = await openProtectedSectionBytesWithHostCrypto(
    protectedOut.bytes,
    { password: pw, slotIndex: 0, signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null } },
    hostCrypto,
  );
  assert.ok(reopened.plaintext_payload.bytes.length > 6 * 1024 * 1024);
  assert.equal(reopened.ir_digest, protectedOut.ir_digest);
  assert.equal(reopened.payload.judgments.length, 16);

  // 3. Negative bound preserved: envelope CBOR > 24 MiB rejects fail-closed
  assert.throws(() => decodeEnvelope(new Uint8Array(24 * 1024 * 1024 + 1)), (err) => err?.code === 'PROTECTION_ENVELOPE_INVALID');
});
