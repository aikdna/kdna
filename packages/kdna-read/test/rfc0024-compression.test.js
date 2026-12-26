'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const zlib = require('node:zlib');

const F = require('../../../conformance/public-contract/test/bytes-fixtures.cjs');
const { createSectionAssetBytes } = require('../../kdna-core/src/public-contract/creation-sections-browser.js');
const { protectSectionBytesWithHostCrypto } = require('../../kdna-core/src/public-contract/protected-host-crypto.js');
const {
  admitSectionRequest,
  createSectionReadAuthority,
  admitSectionNode,
  inspectWholeSectionSnapshot,
  inspectSectionSnapshot,
} = require('../../kdna-core/src/public-contract/sections-node.js');
const {
  admitProtectedPayloadRequest,
  bindProtectedPayloadRequest,
  createProtectedPayloadReadAuthority,
  admitProtectedSectionNode,
  disposeProtectedSectionOperation,
} = require('../../kdna-core/src/public-contract/protected-sections-node.js');
const { crc32 } = require('../../kdna-core/src/public-contract/section-container.js');
const sectionContract = require('../../kdna-core/src/public-contract/sections/contract.json');
const { readSectionNode, createTrustedHostReadProvider } = require('../src/sections-node.js');
const { canonicalDigest } = require('../src/section-host-gate.js');
const { projectAssetOverview, OVERVIEW_READ_CONTRACT } = require('../src/compact-view.js');
const {
  createTrustedProtectedPayloadHost,
  readProtectedSectionNode,
} = require('../src/protected-sections-node.js');

const nativeTuple = sectionContract.module.versionTuple;

function makeWhitepaper40Input(count = 40) {
  const base = F.blank(nativeTuple, count);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.manifest.title = 'Deterministic Container Compression Read Whitepaper Fixture';
  base.manifest.summary =
    '40-judgment synthetic graph for end-to-end Tier-1 catalog, overview, exact_selection, expand, and protected read verification.';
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
      value: ['Keep logical IR invariant across storage codecs.'],
    },
  ];
  const reasons = [];
  const boundaries = [];
  const relationships = [];
  const examples = [];
  for (let i = 0; i < count; i++) {
    const jid = `j:${i}`;
    const j = base.payload.judgments[i];
    j.focus = `Topic ${i}: Bounded deterministic framing`;
    j.scope = {
      statement: `Bounded scope for judgment ${i} across partial and whole read flows.`,
    };
    j.core_expression.statement = `Judgment ${i} requires deterministic per-frame integrity and bounded inflate.`;
    j.method.components[0].statement = `Component rationale ${i}: per-frame DEFLATE reduces wire bytes while keeping O(1) range reads.`;
    const rid = `reason:${i}`;
    reasons.push({
      id: rid,
      role: 'support',
      judgment_ref: jid,
      statement: `Reason ${i}: verify decoded SHA-256 before CBOR decode.`,
      component_refs: [`component:${i}`],
    });
    j.reason_refs = [rid];
    boundaries.push({
      id: `boundary:${i}`,
      declared_by: 'actor:author',
      applies_to: { kind: 'judgments', judgment_refs: [jid] },
      statement: `Never exceed LIMITS.ratio=100 or LIMITS.total=12MiB on judgment ${i}.`,
      effect: 'limit',
      exception_refs: [],
    });
    if (i > 0 && i % 4 === 0) {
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
        statement: `Judgment ${i} builds on judgment ${i - 1}.`,
      });
    }
    if (i === 0) {
      examples.push({
        id: `example:${i}`,
        title: `Example ${i}`,
        kind: 'illustrative',
        context: `Partial read scenario ${i} on Tier-1 compressed section packs.`,
        input_refs: [],
        adopted_judgments: [{ kind: 'local', judgment_id: jid }],
        application: `Read judgment ${i} under exact_selection and expand.`,
        results: [
          {
            id: `er:${i}`,
            kind: 'expected',
            value: { kind: 'text', value: 'Accepted cleanly.' },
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
  return { manifest: base.manifest, payload: base.payload, members: [] };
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

function makeSectionHostProvider() {
  return createTrustedHostReadProvider({
    observe({ request, snapshot }) {
      const whole = inspectWholeSectionSnapshot(snapshot);
      const partial = inspectSectionSnapshot(snapshot);
      const view = whole ?? partial;
      assert.ok(view, 'snapshot must be inspectable');
      if (whole) {
        return {
          host_id: 'host:rfc0024-read',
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
          ? [...new Set([...view.catalog.map((c) => c.node_ref), ...view.asset_index.map((x) => x.node_ref)])]
          : [...new Set([...view.nodes.map((n) => n.id), ...view.asset_index.map((x) => x.node_ref), ...view.expansion_targets.flatMap((t) => t.scope)])];
      return {
        host_id: 'host:rfc0024-read',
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

function inspectZip(bytes) {
  const buf = Buffer.from(bytes);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  const count = buf.readUInt16LE(eocd + 10);
  const cdStart = buf.readUInt32LE(eocd + 16);
  const out = [];
  let cursor = cdStart;
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(cursor + 10);
    const compressed = buf.readUInt32LE(cursor + 20);
    const size = buf.readUInt32LE(cursor + 24);
    const nl = buf.readUInt16LE(cursor + 28);
    const xl = buf.readUInt16LE(cursor + 30);
    const cl = buf.readUInt16LE(cursor + 32);
    const local = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nl).toString('utf8');
    const start = local + 30 + nl + buf.readUInt16LE(local + 28);
    const raw = Buffer.from(buf.subarray(start, start + compressed));
    const decoded = method === 0 ? raw : zlib.inflateRawSync(raw);
    out.push({ name, method, compressed, size, local, start, raw, decoded });
    cursor += 46 + nl + xl + cl;
  }
  return out;
}

function buildZip(entrySpecs) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const spec of entrySpecs) {
    const nameBytes = Buffer.from(spec.name, 'utf8');
    const rawData = Buffer.from(spec.rawData);
    const uncomp = Buffer.from(spec.uncompressedData ?? rawData);
    const crc = crc32(uncomp);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(spec.method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(rawData.length, 18);
    local.writeUInt32LE(uncomp.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    locals.push(local, rawData);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(spec.method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(rawData.length, 20);
    central.writeUInt32LE(uncomp.length, 24);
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

test('cmp-case-04: 40-judgment Tier-1 container supports whole_asset, overview, catalog, bounded exact_selection, and expand in kdna-read', async () => {
  const input = makeWhitepaper40Input(40);
  const stored = createSectionAssetBytes(input, { compression: 'none' });
  const tier1 = createSectionAssetBytes(input);
  assert.equal(tier1.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(stored.ir_digest, tier1.ir_digest);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-read-rfc0024-'));
  const storedPath = path.join(tmpDir, 'stored40.kdna');
  const tier1Path = path.join(tmpDir, 'tier1-40.kdna');
  fs.writeFileSync(storedPath, stored.bytes);
  fs.writeFileSync(tier1Path, tier1.bytes);

  try {
    const auth = createSectionReadAuthority(() => true);
    const host = makeSectionHostProvider();

    // 1. whole_asset + overview parity
    const wholeReq = {
      request_id: 'read:whole-40',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    };
    const storedWhole = await readSectionNode(storedPath, wholeReq, auth, host);
    const tier1Whole = await readSectionNode(tier1Path, { ...wholeReq, request_id: 'read:whole-40-t1' }, auth, host);
    assert.equal(storedWhole.envelope.status, 'ready');
    assert.equal(tier1Whole.envelope.status, 'ready');
    assert.equal(
      tier1Whole.envelope.verification.ir_digest.digest,
      storedWhole.envelope.verification.ir_digest.digest,
    );
    const ovStored = projectAssetOverview(storedWhole, { includeHandles: false });
    const ovTier1 = projectAssetOverview(tier1Whole, { includeHandles: false });
    assert.equal(ovTier1.overview, OVERVIEW_READ_CONTRACT);
    assert.deepEqual(ovTier1.counts, ovStored.counts);
    assert.deepEqual(ovTier1.worldview, ovStored.worldview);

    // 2. catalog mode (metadata-only, zero whole_after_authorization)
    const catRes = await readSectionNode(
      tier1Path,
      {
        request_id: 'read:cat-40',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 1024 * 1024,
        mode: 'catalog',
        selection: null,
        handle: null,
      },
      auth,
      host,
    );
    assert.equal(catRes.envelope.status, 'catalog_only');
    assert.equal(catRes.envelope.content.catalog.length, 40);
    assert.equal(catRes.envelope.content.catalog_overview.title, input.manifest.title);
    assert.equal(catRes.envelope.content.catalog_overview.deferred_counts.examples, 1);

    // 3. exact_selection bounded partial read (prove capture.io reads ONLY targeted table/topic/volume/xref spans)
    const selReqObj = {
      request_id: 'read:sel-40',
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
    const coreSel = await admitSectionNode(tier1Path, admitSectionRequest(selReqObj), auth);
    assert.equal(coreSel.status, 'accepted');
    const purposes = new Set(coreSel.io.map((x) => x.purpose));
    assert.equal(purposes.has('whole_after_authorization'), false, 'exact_selection must NOT read whole container');
    assert.ok(purposes.has('section_table_after_authorization'));
    assert.ok(purposes.has('section_content_after_authorization'));

    // Verify section_content_after_authorization read ONLY volume:0 and topic:j:0 (NOT j:1..j:39 or unselected xref frames!)
    const contentReads = coreSel.io.filter((x) => x.purpose === 'section_content_after_authorization');
    const snapshotView = inspectSectionSnapshot(coreSel.snapshot);
    const contentChecked = snapshotView.verification.checked_sections.filter(
      (s) => !s.section_id.startsWith('table:'),
    );
    assert.deepEqual(
      contentChecked.map((s) => s.section_id).sort(),
      ['topic:j:0', 'volume:0'],
    );
    assert.equal(contentReads.length, contentChecked.length);

    const selRes = await readSectionNode(tier1Path, selReqObj, auth, host);
    assert.equal(selRes.envelope.status, 'ready');
    assert.ok(selRes.envelope.content.closure.some((n) => n.target.kind === 'judgment' && n.target.id === 'j:0'));
    assert.ok(selRes.envelope.content.expansion_handles.length > 0);

    // 4. expand mode using handle minted from exact_selection
    const handle = selRes.envelope.content.expansion_handles[0];
    const expRes = await readSectionNode(
      tier1Path,
      {
        request_id: 'read:expand-40',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 4 * 1024 * 1024,
        mode: 'expand',
        selection: selReqObj.selection,
        handle,
      },
      auth,
      host,
    );
    assert.equal(expRes.envelope.status, 'ready');
    assert.ok(expRes.envelope.content.closure.length >= selRes.envelope.content.closure.length);

    // 5. Protected 40-judgment container (RFC-0018 with Tier-0 kdna.json + STORED payload.kdnab) via readProtectedSectionNode
    const pw = 'rfc0024-read-protected-pass';
    const prot = await protectSectionBytesWithHostCrypto(
      tier1.bytes,
      {
        slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256', password: pw }],
        checksums: true,
        compression: 'rfc0024-tier0',
      },
      makeNodeHostCrypto(),
    );
    const protPath = path.join(tmpDir, 'prot40.kdna');
    fs.writeFileSync(protPath, prot.bytes);
    const protZip = inspectZip(prot.bytes);
    assert.equal(protZip.find((e) => e.name === 'payload.kdnab').method, 0);
    assert.equal(protZip.find((e) => e.name === 'kdna.json').method, 8);

    const protReq = admitProtectedPayloadRequest({
      request_id: 'read:prot-40',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    const protAuth = createProtectedPayloadReadAuthority(() => true);
    const protAdmitted = await admitProtectedSectionNode(
      protPath,
      protReq.request,
      protAuth,
      {
        credential: { kind: 'password', password: Buffer.from(pw, 'utf8'), slotIndex: 0 },
        signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
      },
      { kind: 'local', clock: () => 1000 },
    );
    assert.equal(protAdmitted.status, 'accepted');
    const protObs = (ctx) => {
      const b = ctx.binding;
      return {
        host_id: 'host:prot-40',
        host_epoch: 'epoch:1',
        decision_id: 'dec:prot-40',
        ...Object.fromEntries(
          ['operation_id', 'capture_id', 'request_digest', 'read_intent_digest', 'request_id', 'snapshot_id', 'A', 'C', 'E', 'tuple', 'asset'].map((k) => [k, b[k]]),
        ),
        scope: ctx.projection_scope,
        issued_at: 900,
        expires_at: 3600000,
        current_ms: 1000,
        decision: 'allow',
        policy_id: 'policy:prot-40',
      };
    };
    const protHost = createTrustedProtectedPayloadHost({
      observe: protObs,
      deliver: () => true,
    });
    const protBound = bindProtectedPayloadRequest(protAdmitted.operation, {
      request_id: 'read:prot-40-exec',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 16 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    assert.equal(protBound.channel, 'admitted_request');
    const protRead = await readProtectedSectionNode(
      protAdmitted.operation,
      protBound.request,
      protAuth,
      protHost,
    );
    assert.equal(protRead.status, 'read_result');
    assert.equal(protRead.result.envelope.status, 'ready');
    const ovProt = projectAssetOverview(protRead.result, { includeHandles: false });
    assert.deepEqual(ovProt.counts, ovStored.counts);
    disposeProtectedSectionOperation(protAdmitted.operation);

    // 6. Negative partial-read tests: min_loader_version & corrupt frame stream
    const entries = inspectZip(tier1.bytes);
    const kdnaIdx = entries.findIndex((e) => e.name === 'kdna.json');
    const manifestFuture = JSON.parse(entries[kdnaIdx].decoded.toString('utf8'));
    manifestFuture.compatibility.min_loader_version = '99.0.0';
    const futureBytes = buildZip(
      entries.map((e, idx) =>
        idx === kdnaIdx
          ? { name: 'kdna.json', method: 0, rawData: Buffer.from(JSON.stringify(manifestFuture), 'utf8') }
          : { name: e.name, method: e.method, rawData: e.raw, uncompressedData: e.decoded },
      ),
    );
    const futurePath = path.join(tmpDir, 'future.kdna');
    fs.writeFileSync(futurePath, futureBytes);
    let hostCalls = 0;
    const noHost = createTrustedHostReadProvider({
      observe() {
        hostCalls++;
        throw new Error('must not call host');
      },
      deliver: () => true,
    });
    const futureRes = await readSectionNode(futurePath, selReqObj, auth, noHost);
    assert.equal(futureRes.envelope.status, 'rejected');
    assert.equal(futureRes.envelope.diagnostics[0].code, 'READ_UNSUPPORTED_VERSION');
    assert.equal(hostCalls, 0);

    // Corrupt topic:j:0's compressed frame bytes in partial exact_selection
    const topic0Row = contentChecked.find((s) => s.section_id === 'topic:j:0');
    assert.ok(topic0Row);
    const topicPackIdx = entries.findIndex((e) => e.name === topic0Row.member);
    const badPack = Buffer.from(entries[topicPackIdx].raw);
    badPack[topic0Row.offset_bytes + Math.min(topic0Row.length_bytes - 1, 10)] ^= 0xff;
    const corruptBytes = buildZip(
      entries.map((e, idx) =>
        idx === topicPackIdx
          ? { name: e.name, method: 0, rawData: badPack, uncompressedData: badPack }
          : { name: e.name, method: e.method, rawData: e.raw, uncompressedData: e.decoded },
      ),
    );
    const corruptPath = path.join(tmpDir, 'corrupt.kdna');
    fs.writeFileSync(corruptPath, corruptBytes);
    const corruptRes = await readSectionNode(corruptPath, selReqObj, auth, noHost);
    assert.equal(corruptRes.envelope.status, 'rejected');
    assert.equal(corruptRes.envelope.diagnostics[0].code, 'READ_CORE_INVALID');
    assert.equal(hostCalls, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
