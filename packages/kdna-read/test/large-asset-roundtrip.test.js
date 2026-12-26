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
  admitSectionBytesNode,
  createNativeSectionByteReadAuthority,
} = require('../../kdna-core/src/public-contract/sections-bytes-node.js');
const {
  admitRetainedSectionRequest,
  createRetainedSectionReadAuthority,
  prepareRetainedSectionRead,
} = require('../../kdna-core/src/public-contract/retained-sections-node.js');
const {
  admitSectionRequest,
  createSectionReadAuthority,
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
const { parseSectionContainer, inflateRawStrict, crc32, LIMITS: SECTION_LIMITS } = require('../../kdna-core/src/public-contract/section-container.js');
const { getProtectedSourceContract } = require('../../kdna-core/src/public-contract/protected-source-opening.js');
const sectionContract = require('../../kdna-core/src/public-contract/sections/contract.json');
const { readSectionNode, createTrustedHostReadProvider } = require('../src/sections-node.js');
const {
  readRetainedSection,
  createTrustedHostReadProvider: createRetainedHostProvider,
} = require('../src/retained-sections-node.js');
const { canonicalDigest } = require('../src/section-host-gate.js');
const {
  createTrustedProtectedPayloadHost,
  readProtectedSectionNode,
} = require('../src/protected-sections-node.js');
const { projectModelView } = require('../src/model-view.js');
const {
  compactReadResult,
  projectAssetOverview,
  COMPACT_READ_CONTRACT,
  OVERVIEW_READ_CONTRACT,
} = require('../src/compact-view.js');
const { MAX_BYTES, clone } = require('../src/util.js');

const nativeTuple = sectionContract.module.versionTuple;

function makeLargeAssetInput({ judgmentCount, statementBytes }) {
  const base = F.blank(nativeTuple, judgmentCount);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.manifest.title = `Large ${judgmentCount}-Judgment Ceiling Verification Asset`;
  base.manifest.summary = 'Synthetic ~10 MiB asset verifying unified 16 MiB single-entry / 24 MiB logical total ceiling across Core and Read.';
  base.manifest.creator = { id: 'actor:author', name: 'Ceiling Verifier', kind: 'person' };
  base.manifest.license = { identifier: 'Apache-2.0', uri: 'https://www.apache.org/licenses/LICENSE-2.0' };
  base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
  base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Ceiling Verifier' }];
  base.payload.shared_declarations = [
    {
      id: 'sd:value-order',
      kind: 'value_order',
      name: 'Priority Order',
      subject: { actor_ids: ['actor:author'], statement: 'Core invariants' },
      applies_to: { kind: 'asset' },
      value: ['Integrity before convenience', 'Unified 16 MiB / 24 MiB ceiling'],
    },
  ];
  for (let i = 0; i < judgmentCount; i++) {
    const j = base.payload.judgments[i];
    j.focus = `How should judgment ${i} validate large container capacity without breaking selective disclosure?`;
    j.scope = {
      statement: `Evaluating unified 16 MiB single-file and 24 MiB logical ceilings for judgment ${i} across Core and Read.`,
    };
    const parts = [];
    let len = 0;
    for (let k = 0; len < statementBytes; k++) {
      const seg = `J${i}-S${k}: deterministic prose block for unified 16 MiB single-entry and 24 MiB logical ceiling verification. `;
      parts.push(seg);
      len += seg.length;
    }
    j.core_expression.statement = `Judgment ${i}: ${parts.join('').slice(0, statementBytes)}`;
    j.method.components[0].statement = `Component ${i}: enforce deterministic bounds across Core and Read.`;
  }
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
          host_id: 'host:large-rt',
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
          policy_id: 'policy:large-rt',
        };
      }
      const scope =
        request.mode === 'catalog'
          ? [...new Set([...view.catalog.map((c) => c.node_ref), ...view.asset_index.map((x) => x.node_ref)])]
          : [...new Set([...view.nodes.map((n) => n.id), ...view.asset_index.map((x) => x.node_ref), ...view.expansion_targets.flatMap((t) => t.scope)])];
      return {
        host_id: 'host:large-rt',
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
        policy_id: 'policy:large-rt',
      };
    },
    deliver: () => true,
  });
}

function buildStoredZip(specs) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const spec of specs) {
    const nameBytes = Buffer.from(spec.name, 'utf8');
    const data = Buffer.from(spec.bytes);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    locals.push(local, data);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

test('~10 MiB plaintext and ~10 MiB encrypted .kdna assets round-trip through Core -> Read (catalog, exact_selection, overview) with fail-closed 16/24 MiB guards', async () => {
  assert.equal(MAX_BYTES, 24 * 1024 * 1024);
  assert.equal(SECTION_LIMITS.entry, 16 * 1024 * 1024);
  assert.equal(SECTION_LIMITS.total, 64 * 1024 * 1024);
  assert.equal(SECTION_LIMITS.compressedContainer, 16 * 1024 * 1024);
  const psContract = getProtectedSourceContract();
  assert.equal(psContract.limits.entry_bytes, 16 * 1024 * 1024);
  assert.equal(psContract.limits.total_uncompressed_bytes, 24 * 1024 * 1024);
  assert.equal(psContract.limits.delivered_plaintext_bytes, 16 * 1024 * 1024);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-read-10mib-'));
  try {
    // 1. Synthesize a lawful ~10 MiB plaintext Container 0.6.0 .kdna (16 judgments x ~660 KB)
    const plainInput = makeLargeAssetInput({ judgmentCount: 16, statementBytes: 660 * 1024 });
    const plainCreated = createSectionAssetBytes(plainInput, { compression: 'none' });
    assert.ok(
      plainCreated.bytes.length > 10 * 1024 * 1024 && plainCreated.bytes.length <= 16 * 1024 * 1024,
      `expected ~10 MiB plaintext .kdna (>10 MiB, <=16 MiB), got ${plainCreated.bytes.length}`,
    );
    const plainPath = path.join(tmpDir, 'large-10mib-plain.kdna');
    fs.writeFileSync(plainPath, plainCreated.bytes);

    const auth = createSectionReadAuthority(() => true);
    const host = makeSectionHostProvider();

    // 1a. Plaintext catalog (via retained-sections-node -> projectModelView -> compactReadResult, plus readSectionNode)
    const plainWholeAdm = await admitSectionBytesNode(
      new Uint8Array(plainCreated.bytes),
      admitSectionRequest({
        request_id: 'rt10:plain-adm',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      }),
      createNativeSectionByteReadAuthority(() => true),
    );
    assert.equal(plainWholeAdm.status, 'accepted', JSON.stringify(plainWholeAdm));
    const retainedAuth = createRetainedSectionReadAuthority(() => true);
    const retainedHost = createRetainedHostProvider({
      observe: ({ request: reqObj, preparation }) => ({
        host_id: 'host:large-retained',
        host_epoch: 'epoch:1',
        decision_id: `dec:${reqObj.request_id}`,
        operation_id: preparation.intent.operation_id,
        request_id: reqObj.request_id,
        request_digest: preparation.request_digest,
        origin: preparation.origin,
        intent_digest: preparation.intent_digest,
        asset: preparation.asset,
        tuple: preparation.tuple,
        scope: [
          ...new Set([
            ...preparation.intent.projection_node_ids,
            ...preparation.intent.descriptor_node_ids,
            ...preparation.intent.issuable_handle_scopes.flatMap((t) => t.scope),
          ]),
        ].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
        issued_at: 900,
        expires_at: 3600000,
        current_ms: 1000,
        decision: 'allow',
        policy_id: 'policy:large-retained',
      }),
      deliver: () => true,
    });

    const plainCatPrep = await prepareRetainedSectionRead(
      plainWholeAdm.snapshot,
      admitRetainedSectionRequest({
        request_id: 'rt10:plain-cat',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'catalog',
        selection: null,
        handle: null,
      }).request,
      retainedAuth,
    );
    assert.equal(plainCatPrep.status, 'prepared', JSON.stringify(plainCatPrep));
    const plainCat = await readRetainedSection(plainCatPrep.prepared, retainedHost);
    assert.equal(plainCat.channel, 'read_envelope', JSON.stringify(plainCat));
    assert.equal(plainCat.envelope.status, 'catalog_only', JSON.stringify(plainCat.envelope));
    assert.equal(plainCat.envelope.content.catalog.length, 16);
    const plainCatCompact = compactReadResult(projectModelView(plainCat, { mode: 'catalog' }));
    assert.equal(plainCatCompact.compact, COMPACT_READ_CONTRACT);
    assert.equal(plainCatCompact.catalog.length, 16);

    const plainCatNode = await readSectionNode(
      plainPath,
      {
        request_id: 'rt10:plain-cat-node',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'catalog',
        selection: null,
        handle: null,
      },
      auth,
      host,
    );
    assert.equal(plainCatNode.envelope.status, 'catalog_only');
    assert.equal(plainCatNode.envelope.content.catalog.length, 16);

    // 1b. Plaintext exact_selection (retained-sections-node + readSectionNode)
    const plainSelReq = {
      request_id: 'rt10:plain-sel',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 24 * 1024 * 1024,
      mode: 'exact_selection',
      selection: {
        asset_id: plainCreated.asset.asset_id,
        asset_version: plainCreated.asset.asset_version,
        judgment_ids: ['j:0'],
      },
      handle: null,
    };
    const plainSelPrep = await prepareRetainedSectionRead(
      plainWholeAdm.snapshot,
      admitRetainedSectionRequest(plainSelReq).request,
      retainedAuth,
    );
    assert.equal(plainSelPrep.status, 'prepared', JSON.stringify(plainSelPrep));
    const plainSel = await readRetainedSection(plainSelPrep.prepared, retainedHost);
    assert.equal(plainSel.channel, 'read_envelope', JSON.stringify(plainSel));
    assert.equal(plainSel.envelope.status, 'ready', JSON.stringify(plainSel.envelope));
    const plainSelCompact = compactReadResult(projectModelView(plainSel, { mode: 'exact_selection' }));
    assert.deepEqual(plainSelCompact.loaded_judgment_ids, ['j:0']);
    assert.ok(plainSelCompact.judgments[0].body.core_expression.statement.length > 600 * 1024);

    const plainSelNode = await readSectionNode(plainPath, { ...plainSelReq, request_id: 'rt10:plain-sel-node' }, auth, host);
    assert.equal(plainSelNode.envelope.status, 'ready');

    // 1c. Plaintext multi-judgment exact_selection (>10 MiB Read envelope — directly proves util.js MAX_BYTES > 8 MiB)
    const allPlainIds = Array.from({ length: 16 }, (_, i) => `j:${i}`);
    const plainSelAll = await readSectionNode(
      plainPath,
      {
        request_id: 'rt10:plain-sel-all',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'exact_selection',
        selection: {
          asset_id: plainCreated.asset.asset_id,
          asset_version: plainCreated.asset.asset_version,
          judgment_ids: allPlainIds,
        },
        handle: null,
      },
      auth,
      host,
    );
    assert.equal(plainSelAll.channel, 'read_envelope', JSON.stringify(plainSelAll));
    assert.equal(plainSelAll.envelope.status, 'ready', JSON.stringify(plainSelAll.envelope));
    assert.ok(
      Number(plainSelAll.envelope.budget.actual_bytes) > 10 * 1024 * 1024,
      `expected >10 MiB exact_selection envelope, got ${plainSelAll.envelope.budget.actual_bytes}`,
    );

    // 1d. Plaintext overview (whole_asset -> projectAssetOverview)
    const plainWhole = await readSectionNode(
      plainPath,
      {
        request_id: 'rt10:plain-whole',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      },
      auth,
      host,
    );
    assert.equal(plainWhole.channel, 'read_envelope', JSON.stringify(plainWhole));
    assert.equal(plainWhole.envelope.status, 'ready', JSON.stringify(plainWhole.envelope));
    const plainOverview = projectAssetOverview(plainWhole, { includeHandles: false });
    assert.equal(plainOverview.overview, OVERVIEW_READ_CONTRACT);
    assert.equal(plainOverview.counts.judgments, 16);
    assert.deepEqual(plainOverview.value_order, ['Integrity before convenience', 'Unified 16 MiB / 24 MiB ceiling']);

    // 2. Synthesize a lawful ~10 MiB password-protected (encrypted) Container 0.6.0 .kdna
    // ~7.8 MiB plaintext CBOR -> ~10.4 MiB Base64 payload.kdnab & ~10.4 MiB physical .kdna (> 10 MiB!)
    const encSourceInput = makeLargeAssetInput({ judgmentCount: 14, statementBytes: 580 * 1024 });
    const encSource = createSectionAssetBytes(encSourceInput, { compression: 'rfc0024-tier1' });
    const password = 'large-10mib-roundtrip-passphrase';
    const protCreated = await protectSectionBytesWithHostCrypto(
      encSource.bytes,
      {
        slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256', password }],
        checksums: true,
        compression: 'rfc0024-tier0',
      },
      makeNodeHostCrypto(),
    );
    assert.ok(
      protCreated.bytes.length > 10 * 1024 * 1024 && protCreated.bytes.length <= 24 * 1024 * 1024,
      `expected ~10 MiB encrypted .kdna (>10 MiB, <=24 MiB), got ${protCreated.bytes.length}`,
    );
    const protPath = path.join(tmpDir, 'large-10mib-encrypted.kdna');
    fs.writeFileSync(protPath, protCreated.bytes);

    const protAuth = createProtectedPayloadReadAuthority(() => true);
    const makeProtHost = () =>
      createTrustedProtectedPayloadHost({
        observe: (ctx) => {
          const b = ctx.binding;
          return {
            host_id: 'host:large-prot',
            host_epoch: 'epoch:1',
            decision_id: `dec:${b.request_id}`,
            ...Object.fromEntries(
              ['operation_id', 'capture_id', 'request_digest', 'read_intent_digest', 'request_id', 'snapshot_id', 'A', 'C', 'E', 'tuple', 'asset'].map(
                (k) => [k, b[k]],
              ),
            ),
            scope: ctx.projection_scope,
            issued_at: 900,
            expires_at: 3600000,
            current_ms: 1000,
            decision: 'allow',
            policy_id: 'policy:large-prot',
          };
        },
        deliver: () => true,
      });

    const protInitReq = admitProtectedPayloadRequest({
      request_id: 'rt10:prot-init',
      tuple: structuredClone(nativeTuple),
      budget_bytes: 24 * 1024 * 1024,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    assert.equal(protInitReq.channel, 'admitted_request', JSON.stringify(protInitReq));
    const protAdmitted = await admitProtectedSectionNode(
      protPath,
      protInitReq.request,
      protAuth,
      {
        credential: { kind: 'password', password: Buffer.from(password, 'utf8'), slotIndex: 0 },
        signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
      },
      { kind: 'local', clock: () => 1000 },
    );
    assert.equal(protAdmitted.status, 'accepted', JSON.stringify(protAdmitted));
    const protHost = makeProtHost();
    const readProt = async (mode, requestId, selection = null) => {
      const bound = bindProtectedPayloadRequest(protAdmitted.operation, {
        request_id: requestId,
        tuple: structuredClone(nativeTuple),
        budget_bytes: 24 * 1024 * 1024,
        mode,
        selection,
        handle: null,
      });
      assert.equal(bound.channel, 'admitted_request', JSON.stringify(bound));
      const res = await readProtectedSectionNode(protAdmitted.operation, bound.request, protAuth, protHost);
      assert.equal(res.status, 'read_result', JSON.stringify(res));
      return res.result;
    };

    try {
      // 2a. Encrypted catalog
      const protCat = await readProt('catalog', 'rt10:prot-cat');
      assert.equal(protCat.envelope.status, 'catalog_only', JSON.stringify(protCat.envelope));
      assert.equal(protCat.envelope.content.catalog.length, 14);
      const protCatCompact = compactReadResult(projectModelView(protCat, { mode: 'catalog' }));
      assert.equal(protCatCompact.compact, COMPACT_READ_CONTRACT);
      assert.equal(protCatCompact.catalog.length, 14);

      // 2b. Encrypted exact_selection (single judgment + multi-judgment > 8 MiB envelope)
      const protSel = await readProt('exact_selection', 'rt10:prot-sel', {
        asset_id: encSource.asset.asset_id,
        asset_version: encSource.asset.asset_version,
        judgment_ids: ['j:0'],
      });
      assert.equal(protSel.envelope.status, 'ready', JSON.stringify(protSel.envelope));
      const protSelCompact = compactReadResult(projectModelView(protSel, { mode: 'exact_selection' }));
      assert.deepEqual(protSelCompact.loaded_judgment_ids, ['j:0']);
      assert.ok(protSelCompact.judgments[0].body.core_expression.statement.length > 500 * 1024);

      const allProtIds = Array.from({ length: 14 }, (_, i) => `j:${i}`);
      const protSelAll = await readProt('exact_selection', 'rt10:prot-sel-all', {
        asset_id: encSource.asset.asset_id,
        asset_version: encSource.asset.asset_version,
        judgment_ids: allProtIds,
      });
      assert.equal(protSelAll.envelope.status, 'ready', JSON.stringify(protSelAll.envelope));
      assert.ok(
        Number(protSelAll.envelope.budget.actual_bytes) > 8 * 1024 * 1024,
        `expected >8 MiB encrypted exact_selection envelope, got ${protSelAll.envelope.budget.actual_bytes}`,
      );

      // 2c. Encrypted overview (whole_asset -> projectAssetOverview)
      const protWhole = await readProt('whole_asset', 'rt10:prot-whole');
      assert.equal(protWhole.envelope.status, 'ready', JSON.stringify(protWhole.envelope));
      const protOverview = projectAssetOverview(protWhole, { includeHandles: false });
      assert.equal(protOverview.overview, OVERVIEW_READ_CONTRACT);
      assert.equal(protOverview.counts.judgments, 14);
      assert.deepEqual(protOverview.value_order, ['Integrity before convenience', 'Unified 16 MiB / 24 MiB ceiling']);
    } finally {
      disposeProtectedSectionOperation(protAdmitted.operation);
    }

    // 3. Fail-closed negative bounds preserved:
    // 3a. Single entry > 16 MiB fails closed in parseSectionContainer
    const overSingleEntryZip = buildStoredZip([
      { name: 'mimetype', bytes: Buffer.from('application/vnd.kdna.asset', 'utf8') },
      { name: 'kdna.json', bytes: Buffer.from('{}', 'utf8') },
      { name: 'sections/pack-0.kdnab', bytes: Buffer.alloc(16 * 1024 * 1024 + 1, 0x41) },
    ]);
    assert.throws(
      () => parseSectionContainer(overSingleEntryZip),
      (err) => err?.reason === 'READ_CORE_INVALID',
      'single entry > 16 MiB must fail closed',
    );

    // 3b. Logical decoded total > 64 MiB (five <= 16 MiB deflated entries <= 100:1 summing 68.75 MiB > 64 MiB) fails closed
    let seed = 0x51a7c0de;
    const chunks = [];
    for (let g = 0; g < 20; g++) {
      const seg = Buffer.alloc(16 * 1024);
      for (let i = 0; i < seg.length; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        seg[i] = (seed >>> 24) & 0xff;
      }
      for (let r = 0; r < 44; r++) chunks.push(seg);
    }
    const entryPlain = Buffer.concat(chunks); // 13.75 MiB (~38x ratio <= 100x)
    const entryComp = zlib.deflateRawSync(entryPlain, { level: 6 });
    assert.ok(entryPlain.length <= SECTION_LIMITS.entry && entryPlain.length * 5 > SECTION_LIMITS.total);
    assert.ok(entryPlain.length / entryComp.length <= SECTION_LIMITS.ratio);
    const buildDeflatedZip = (specs) => {
      const locals = [];
      const centrals = [];
      let offset = 0;
      for (const spec of specs) {
        const nameBytes = Buffer.from(spec.name, 'utf8');
        const raw = Buffer.from(spec.raw ?? spec.bytes);
        const uncomp = Buffer.from(spec.bytes);
        const method = spec.method ?? 0;
        const crc = crc32(uncomp);
        const local = Buffer.alloc(30 + nameBytes.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(raw.length, 18);
        local.writeUInt32LE(uncomp.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        nameBytes.copy(local, 30);
        locals.push(local, raw);

        const central = Buffer.alloc(46 + nameBytes.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(0x0314, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(method, 10);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(raw.length, 20);
        central.writeUInt32LE(uncomp.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
        central.writeUInt32LE(offset, 42);
        nameBytes.copy(central, 46);
        centrals.push(central);
        offset += local.length + raw.length;
      }
      const cd = Buffer.concat(centrals);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(specs.length, 8);
      eocd.writeUInt16LE(specs.length, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
    };
    const overTotalZip = buildDeflatedZip([
      { name: 'mimetype', bytes: Buffer.from('application/vnd.kdna.asset', 'utf8'), method: 0 },
      { name: 'kdna.json', bytes: Buffer.from('{}', 'utf8'), method: 0 },
      ...Array.from({ length: 5 }, (_, idx) => ({
        name: `attachments/blob-${idx}.bin`,
        bytes: entryPlain,
        raw: entryComp,
        method: 8,
      })),
    ]);
    assert.throws(
      () => parseSectionContainer(overTotalZip, inflateRawStrict),
      (err) => err?.reason === 'READ_CORE_INVALID',
      'total decoded > 64 MiB must fail closed',
    );

    // 3c. util.clone accepts ~10 MiB object and fails closed above 24 MiB
    const tenMiBArr = Array.from({ length: 12 }, () => 'a'.repeat(900 * 1024));
    assert.equal(clone(tenMiBArr).length, 12);
    const over24MiBArr = Array.from({ length: 26 }, () => 'a'.repeat(1000 * 1024));
    assert.throws(() => clone(over24MiBArr), { message: 'INVALID_JSON' }, 'util.clone > 24 MiB must fail closed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
