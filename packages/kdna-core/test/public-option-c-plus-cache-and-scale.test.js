'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const zlib = require('node:zlib');

const F = require('../../../conformance/public-contract/test/bytes-fixtures.cjs');
const {
  buildFrames,
  normalizeCompressionOptions,
} = require('../src/public-contract/source-route-frame-writer.js');
const {
  admitNativeCreationRequest,
  createNativeCreationAuthority,
  createSectionAssetNode,
} = require('../src/public-contract/creation-sections-node.js');
const {
  createSectionAssetBytes,
} = require('../src/public-contract/creation-sections-browser.js');
const {
  admitSourceOperationRequest,
  createNativeSourceOperationAuthority,
  openSectionSourceNode,
  packSectionSourceNode,
  protectSectionSourceNode,
} = require('../src/public-contract/source-sections-node.js');
const { packPublic } = require('../src/public-contract/source-public-pack.js');
const { admitPublicBytes } = require('../src/public-contract/source-public-admission.js');
const {
  admitSectionRequest,
  createSectionReadAuthority,
  admitSectionNode,
  createSectionChecksumsNode,
  createSectionSignatureNode,
  inspectWholeSectionSnapshot,
  inspectSectionSnapshot,
} = require('../src/public-contract/sections-node.js');
const {
  createNativeSectionByteReadAuthority,
  admitSectionBytesNode,
} = require('../src/public-contract/sections-bytes-node.js');
const bytesBrowser = require('../src/public-contract/sections-bytes-browser.js');
const {
  protectSectionBytesWithHostCrypto,
} = require('../src/public-contract/protected-host-crypto.js');
const {
  admitProtectedPayloadRequest,
  createProtectedPayloadReadAuthority,
  admitProtectedSectionNode,
  disposeProtectedSectionOperation,
} = require('../src/public-contract/protected-sections-node.js');
const {
  LIMITS,
  crc32,
} = require('../src/public-contract/section-container.js');
const browserContainer = require('../src/public-contract/browser-native/section-container.js');
const strictNode = require('../src/public-contract/strict-input.js');
const strictBrowser = require('../src/public-contract/browser-native/strict-input.js');
const { resolveComponents: resolveComponentsNode } = require('../src/public-contract/component-semantics.js');
const { resolveComponents: resolveComponentsBrowser } = require('../src/public-contract/browser-native/component-semantics.js');
const { buildIR } = require('../src/public-contract/canonical-ir.js');
const {
  MAX_CACHE_FILES,
  writeIndexCache,
} = require('../src/public-contract/section-index-cache-node.js');
const { digest, contentTreePreimage } = require('../src/public-contract/digests.js');
const { decodePayload } = require('../src/public-contract/cbor.js');
const sectionContract = require('../src/public-contract/sections/contract.json');

const nativeTuple = sectionContract.module.versionTuple;
const TMP_BASE = fs.existsSync('/private/tmp') ? '/private/tmp' : require('node:os').tmpdir();

function mkTmpDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(TMP_BASE, prefix)));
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

function inspectZip(bytes) {
  const buf = Buffer.from(bytes);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0);
  const count = buf.readUInt16LE(eocd + 10);
  const cdStart = buf.readUInt32LE(eocd + 16);
  const entries = [];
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
    const dataStart = local + 30 + nl + buf.readUInt16LE(local + 28);
    const raw = Buffer.from(buf.subarray(dataStart, dataStart + compressed));
    const decoded = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : Buffer.alloc(0);
    entries.push({ name, method, compressed, size, local, raw, decoded });
    cursor += 46 + nl + xl + cl;
  }
  return entries;
}

function buildCustomZip(specs) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const spec of specs) {
    const nameBytes = Buffer.from(spec.name, 'utf8');
    const raw = Buffer.from(spec.rawData);
    const uncomp = Buffer.from(spec.uncompressedData ?? raw);
    const method = spec.method ?? 0;
    const crc = spec.crc ?? crc32(uncomp);
    const compressedSize = spec.compressedSize ?? raw.length;
    const uncompressedSize = spec.uncompressedSize ?? uncomp.length;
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
    locals.push(local, raw);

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
}

function makeScaleInput({
  judgmentCount,
  componentsPerJudgment = 6,
  sharedDeclCount = 30,
  statementRepeat = 3,
  assetSuffix = 'scale',
} = {}) {
  const base = F.blank(nativeTuple, judgmentCount);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.manifest.asset_id = `asset:option-c-plus-${assetSuffix}-${judgmentCount}j`;
  base.manifest.asset_uid = `uid:option-c-plus-${assetSuffix}-${judgmentCount}j`;
  base.manifest.title = `Option C+ ${judgmentCount}J Scale Verification Asset`;
  base.manifest.summary = `Synthetic ${judgmentCount}-judgment asset with ${componentsPerJudgment} components/J and >10k expansion targets.`;
  base.manifest.creator = { id: 'actor:author', name: 'Scale Author', kind: 'person' };
  base.manifest.license = { identifier: 'Apache-2.0', uri: 'https://www.apache.org/licenses/LICENSE-2.0' };
  base.manifest.content_digest = 'sha256:' + '0'.repeat(64);
  base.payload.asset.asset_id = base.manifest.asset_id;
  base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Scale Author' }];

  const shared = [];
  for (let s = 0; s < sharedDeclCount; s++) {
    shared.push({
      id: `sd:shared-${s}`,
      kind: 'worldview',
      name: `Shared Principle ${s}`,
      subject: { actor_ids: ['actor:author'], statement: `Shared principle domain ${s}` },
      applies_to: { kind: 'asset' },
      value: [`Shared invariant ${s}: preserve deterministic encoding and strict capacity ceilings.`],
    });
  }
  base.payload.shared_declarations = shared;

  const criteriaRoles = ['criterion', 'comparison_method', 'decision_rule', 'baseline_floor', 'exceptions'];
  const causalRoles = ['phenomenon', 'causal_link', 'candidate_causes', 'distinguishing_basis', 'counterfactual_cases'];
  const reasons = [];
  const boundaries = [];
  const relationships = [];
  const proseChunk =
    'Deterministic per-frame deflate-raw keeps large multi-hundred-judgment assets well below the 16 MiB outer ceiling while preserving exact CanonicalIR parity. '.repeat(
      statementRepeat,
    );

  for (let i = 0; i < judgmentCount; i++) {
    const jid = `j:${i}`;
    const j = base.payload.judgments[i];
    const contractId = j.result_contract.id;
    j.focus = `Scale judgment ${i}: how should domain rule ${i} be evaluated under bounded capacity?`;
    j.scope = { statement: `Applies to operational segment ${i} across Node and browser runtimes.` };
    j.core_expression.statement = `Judgment ${i} conclusion: ${proseChunk}`;

    const comps = [];
    if (componentsPerJudgment <= 5) {
      const rolesUsed = criteriaRoles.slice(0, Math.max(3, componentsPerJudgment));
      for (let c = 0; c < rolesUsed.length; c++) {
        comps.push({
          id: `comp:${i}:a:${c}`,
          method: { term: 'criteria_comparison' },
          role: rolesUsed[c],
          material_refs: [],
          statement: `J${i} criteria_comparison ${rolesUsed[c]}: ${proseChunk.slice(0, 120)}`,
        });
      }
      j.method = { method: { term: 'criteria_comparison' }, components: comps, bindings: [] };
    } else {
      const unit1Comps = criteriaRoles.map((role, idx) => ({
        id: `comp:${i}:a:${idx}`,
        method: { term: 'criteria_comparison' },
        role,
        material_refs: [],
        statement: `J${i} unit1 ${role}: ${proseChunk.slice(0, 100)}`,
      }));
      const secondCount = componentsPerJudgment - 5;
      const unit2Method = secondCount === 1 ? 'feeling' : 'causal_analysis';
      const unit2Roles = secondCount === 1 ? ['personal_preference'] : causalRoles.slice(0, Math.max(2, secondCount));
      const unit2Comps = unit2Roles.map((role, idx) => ({
        id: `comp:${i}:b:${idx}`,
        method: { term: unit2Method },
        role,
        material_refs: [],
        statement: `J${i} unit2 ${role}: ${proseChunk.slice(0, 100)}`,
      }));
      comps.push(...unit1Comps, ...unit2Comps);
      j.method = {
        method: { term: 'composite' },
        components: comps,
        bindings: [],
        units: [
          {
            id: `u1:${i}`,
            method: 'criteria_comparison',
            component_refs: unit1Comps.map((c) => c.id),
            inputs: [],
            outputs: [{ name: 'out', meaning: 'Stage 1 output', contract_ref: { kind: 'contract', id: contractId } }],
          },
          {
            id: `u2:${i}`,
            method: unit2Method,
            component_refs: unit2Comps.map((c) => c.id),
            inputs: [{ name: 'in', meaning: 'Stage 1 input', contract_ref: { kind: 'contract', id: contractId } }],
            outputs: [{ name: 'out', meaning: 'Stage 2 output', contract_ref: { kind: 'contract', id: contractId } }],
          },
        ],
        plan: {
          id: `plan:${i}`,
          root: { kind: 'plan_node', id: `seq:${i}` },
          nodes: [
            {
              id: `seq:${i}`,
              kind: 'sequence',
              children: [
                { kind: 'plan_node', id: `use1:${i}` },
                { kind: 'plan_node', id: `use2:${i}` },
              ],
            },
            { id: `use1:${i}`, kind: 'use', unit_ref: { kind: 'unit', id: `u1:${i}` }, input_bindings: [] },
            { id: `use2:${i}`, kind: 'use', unit_ref: { kind: 'unit', id: `u2:${i}` }, input_bindings: [] },
          ],
          links: [
            {
              from: { node_ref: { kind: 'plan_node', id: `use1:${i}` }, port: 'out', field_path: [] },
              to: { node_ref: { kind: 'plan_node', id: `use2:${i}` }, port: 'in', field_path: [] },
            },
          ],
          result_bindings: [
            {
              from: { node_ref: { kind: 'plan_node', id: `use2:${i}` }, port: 'out', field_path: [] },
              field_path: [],
            },
          ],
        },
      };
    }

    const rid = `reason:${i}`;
    reasons.push({
      id: rid,
      role: 'support',
      judgment_ref: jid,
      statement: `Support rationale for judgment ${i}: verifies bounded deflate-raw scaling.`,
      component_refs: [comps[0].id],
    });
    j.reason_refs = [rid];

    boundaries.push({
      id: `boundary:${i}`,
      declared_by: 'actor:author',
      applies_to: { kind: 'judgments', judgment_refs: [jid] },
      statement: `Boundary ${i}: never exceed 16 MiB outer compressed ceiling or 100x inflate ratio.`,
      effect: 'limit',
      exception_refs: [],
    });

    if (i > 0 && i % 5 === 0) {
      relationships.push({
        id: `rel:${i}`,
        kind: { term: 'support' },
        direction: 'directed',
        participants: [
          { judgment_ref: jid, role: { term: 'supporter' } },
          { judgment_ref: `j:${i - 1}`, role: { term: 'claim' } },
        ],
        operator: { term: 'supports' },
        effect: { term: 'offers_support' },
        statement: `Judgment ${i} reinforces judgment ${i - 1}.`,
      });
    }
  }

  base.payload.reasons = reasons;
  base.payload.declarations.boundaries = { state: 'provided', value: boundaries };
  base.payload.relationships = relationships;
  return { manifest: base.manifest, payload: base.payload, members: [] };
}

async function withCacheEnv(envOverrides, fn) {
  const prevDir = process.env.KDNA_INDEX_CACHE_DIR;
  const prevNo = process.env.KDNA_NO_INDEX_CACHE;
  try {
    if (Object.hasOwn(envOverrides, 'KDNA_INDEX_CACHE_DIR')) {
      if (envOverrides.KDNA_INDEX_CACHE_DIR === undefined) delete process.env.KDNA_INDEX_CACHE_DIR;
      else process.env.KDNA_INDEX_CACHE_DIR = envOverrides.KDNA_INDEX_CACHE_DIR;
    }
    if (Object.hasOwn(envOverrides, 'KDNA_NO_INDEX_CACHE')) {
      if (envOverrides.KDNA_NO_INDEX_CACHE === undefined) delete process.env.KDNA_NO_INDEX_CACHE;
      else process.env.KDNA_NO_INDEX_CACHE = envOverrides.KDNA_NO_INDEX_CACHE;
    }
    return await fn();
  } finally {
    if (prevDir === undefined) delete process.env.KDNA_INDEX_CACHE_DIR;
    else process.env.KDNA_INDEX_CACHE_DIR = prevDir;
    if (prevNo === undefined) delete process.env.KDNA_NO_INDEX_CACHE;
    else process.env.KDNA_NO_INDEX_CACHE = prevNo;
  }
}

async function admitWholePath(filePath, requestId, signaturePolicy) {
  const req = admitSectionRequest({
    request_id: requestId,
    tuple: structuredClone(nativeTuple),
    budget_bytes: 64 * 1024 * 1024,
    mode: 'whole_asset',
    selection: null,
    handle: null,
  });
  return admitSectionNode(filePath, req, createSectionReadAuthority(() => true, signaturePolicy));
}

function stripTransientIntegrityIds(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = structuredClone(obj);
  delete copy.capture_id;
  delete copy.request_digest;
  return copy;
}

test('1. Default Tier-1 compression, explicit opt-out, idempotency, conflict rejection, packPublic, and protected none default', async () => {
  // 1a. normalizeCompressionOptions defaults & strict idempotency
  for (const cfg of [
    undefined,
    null,
    {},
    { compression: 'none' },
    { uncompressed: true },
    { compression: 'rfc0024-tier0' },
    { compression: 'rfc0024-tier1' },
    { frameCompression: 'none' },
    { frameCompression: 'none', tier0: true },
    { deflateLevel: 9 },
  ]) {
    const once = normalizeCompressionOptions(cfg);
    const twice = normalizeCompressionOptions(once);
    assert.deepEqual(twice, once, `idempotency failed for ${JSON.stringify(cfg)}`);
  }
  assert.deepEqual(normalizeCompressionOptions(), {
    tier0: true,
    tier1: true,
    deflateLevel: 6,
    minFrameCompressBytes: 128,
  });
  assert.deepEqual(normalizeCompressionOptions({ compression: 'none' }), {
    tier0: false,
    tier1: false,
    deflateLevel: 6,
    minFrameCompressBytes: 128,
  });
  assert.deepEqual(normalizeCompressionOptions({ uncompressed: true }), {
    tier0: false,
    tier1: false,
    deflateLevel: 6,
    minFrameCompressBytes: 128,
  });
  assert.deepEqual(normalizeCompressionOptions({ frameCompression: 'none' }), {
    tier0: false,
    tier1: false,
    deflateLevel: 6,
    minFrameCompressBytes: 128,
  });

  // 1b. Conflict rejection
  for (const conflict of [
    { uncompressed: true, compression: 'rfc0024-tier1' },
    { uncompressed: true, compression: 'rfc0024-tier0' },
    { uncompressed: true, tier1: true },
    { uncompressed: true, tier0: true },
    { uncompressed: true, frameCompression: 'deflate-raw' },
    { uncompressed: true, deflateNonSection: true },
    { compression: 'rfc0024-tier1', frameCompression: 'none' },
    { frameCompression: 'none', tier1: true },
  ]) {
    assert.throws(
      () => normalizeCompressionOptions(conflict),
      (err) => err?.reason === 'READ_INPUT_INVALID',
      `expected conflict rejection for ${JSON.stringify(conflict)}`,
    );
  }

  // 1c. createSectionAssetNode default Tier-1 vs opt-out vs conflict
  const input = makeScaleInput({ judgmentCount: 4, componentsPerJudgment: 3, sharedDeclCount: 2, assetSuffix: 'def' });
  const makeCreateReq = (id) =>
    admitNativeCreationRequest({
      request_id: id,
      tuple: structuredClone(nativeTuple),
      operation: 'create_public_asset',
      timeout_ms: 30000,
    }).request;
  const auth = createNativeCreationAuthority(() => true);

  const defNode = await createSectionAssetNode(input, makeCreateReq('req:def-t1'), auth);
  assert.equal(defNode.status, 'produced');
  const defZip = inspectZip(defNode.bytes);
  const defManifest = JSON.parse(defZip.find((e) => e.name === 'kdna.json').decoded.toString('utf8'));
  assert.equal(defManifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(defZip.find((e) => e.name === 'kdna.json').method, 8);

  const optNone = await createSectionAssetNode(input, makeCreateReq('req:opt-none'), auth, { compression: 'none' });
  const optUncomp = await createSectionAssetNode(input, makeCreateReq('req:opt-uncomp'), auth, { uncompressed: true });
  assert.equal(optNone.status, 'produced');
  assert.equal(optUncomp.status, 'produced');
  assert.equal(Buffer.compare(Buffer.from(optNone.bytes), Buffer.from(optUncomp.bytes)), 0);
  const noneZip = inspectZip(optNone.bytes);
  assert.ok(noneZip.every((e) => e.method === 0));
  const noneManifest = JSON.parse(noneZip.find((e) => e.name === 'kdna.json').decoded.toString('utf8'));
  assert.equal(noneManifest.payload.encoding, 'strict-cbor-frames');
  assert.equal(defNode.evidence.output_ir_digest, optNone.evidence.output_ir_digest);
  assert.ok(defNode.bytes.length < optNone.bytes.length);

  const conflictRes = await createSectionAssetNode(input, makeCreateReq('req:conflict'), auth, {
    uncompressed: true,
    compression: 'rfc0024-tier1',
  });
  assert.equal(conflictRes.status, 'source_failed');
  assert.equal(conflictRes.diagnostic.code, 'SOURCE_INPUT_INVALID');

  // 1d. buildFrames(ir) default produces Tier-1 compressed rows; opt-out produces length_bytes
  const dummyManifest = { ...structuredClone(input.manifest), format_version: '0.6.0' };
  const ir = {
    ...buildIR(dummyManifest, input.payload, { mimetype: Buffer.from('application/vnd.kdna.asset') }),
    tuple: structuredClone(nativeTuple),
  };
  const defaultFrames = buildFrames(ir);
  assert.ok(defaultFrames.tables.every((r) => Object.hasOwn(r, 'compression') && Object.hasOwn(r, 'stored_length_bytes')));
  const uncompressedFrames = buildFrames(ir, { uncompressed: true });
  assert.ok(uncompressedFrames.tables.every((r) => Object.hasOwn(r, 'length_bytes') && !Object.hasOwn(r, 'compression')));

  // 1e. packPublic default Tier-1 on unsigned asset, and signed/checksummed unedited preservation
  const policy = { requireSignature: false, expectedPublicKeyHex: null };
  const srcUnsigned = admitPublicBytes(optNone.bytes, policy, 'cap:1', 'sha256:' + '0'.repeat(64));
  const packedDefault = packPublic(srcUnsigned, {}, policy, 'cap:2', 'sha256:' + '0'.repeat(64));
  assert.equal(packedDefault.output.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.ok(packedDefault.bytes.length < optNone.bytes.length);

  const packedOptOut = packPublic(srcUnsigned, {}, policy, 'cap:3', 'sha256:' + '0'.repeat(64), { uncompressed: true });
  assert.equal(packedOptOut.output.manifest.payload.encoding, 'strict-cbor-frames');

  // Checksummed uncompressed source with empty edits and no explicit options preserves integrity!
  const tmpDir = mkTmpDir('kdna-pack-cs-');
  try {
    const nonePath = path.join(tmpDir, 'none.kdna');
    fs.writeFileSync(nonePath, optNone.bytes);
    const csRes = await createSectionChecksumsNode(
      nonePath,
      admitSectionRequest({
        request_id: 'req:cs-none',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 8 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      }),
      createSectionReadAuthority(() => true),
    );
    assert.equal(csRes.status, 'produced');
    const csPath = path.join(tmpDir, 'none-cs.kdna');
    fs.writeFileSync(csPath, csRes.bytes);
    const packReq = admitSourceOperationRequest({
      request_id: 'req:pack-cs-preserve',
      tuple: structuredClone(nativeTuple),
      operation: 'pack_source',
      expected_A: null,
      timeout_ms: 30000,
      signature_policy: policy,
    });
    const packRes = await packSectionSourceNode(
      csPath,
      packReq.request,
      createNativeSourceOperationAuthority(() => true),
      {},
    );
    assert.equal(packRes.status, 'produced', JSON.stringify(packRes));

    // 1f. Protected containers still default to compression: 'none' (STORED)
    const protHost = await protectSectionBytesWithHostCrypto(
      defNode.bytes,
      { slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: 'pw-default-none' }], checksums: true },
      makeNodeHostCrypto(),
    );
    assert.ok(inspectZip(protHost.bytes).every((e) => e.method === 0), 'protected host crypto must default to STORED');

    const protNodeReq = admitSourceOperationRequest({
      request_id: 'req:prot-src-default',
      tuple: structuredClone(nativeTuple),
      operation: 'protect_source',
      expected_A: null,
      timeout_ms: 30000,
      signature_policy: policy,
    });
    const protNode = await protectSectionSourceNode(
      nonePath,
      protNodeReq.request,
      createNativeSourceOperationAuthority(() => true),
      {
        kind: 'password',
        asset_uid: input.manifest.asset_uid,
        entitlement: { profile: 'password', offline: true, revocable: false },
        slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256' }],
        checksums: true,
        signature: 'none',
      },
      async () => ({ passwords: [{ slot: 'owner', password: Buffer.from('pw-node-default', 'utf8') }] }),
    );
    assert.equal(protNode.status, 'produced', JSON.stringify(protNode));
    assert.ok(inspectZip(protNode.bytes).every((e) => e.method === 0), 'protectSectionSourceNode must default to STORED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2. Index cache functional parity (unsigned, checksummed, Ed25519-signed) and security hardening', async () => {
  const workDir = mkTmpDir('kdna-cache-sec-');
  const cacheDir = path.join(workDir, 'cache');
  try {
    const input = makeScaleInput({ judgmentCount: 6, componentsPerJudgment: 3, sharedDeclCount: 2, assetSuffix: 'cache' });
    const created = createSectionAssetBytes(input, { checksums: false });
    const unsignedPath = path.join(workDir, 'unsigned.kdna');
    fs.writeFileSync(unsignedPath, created.bytes);

    // Build checksummed + Ed25519-signed variant
    const seed = new Uint8Array(32).fill(0x2a);
    const sigOut = await withCacheEnv({ KDNA_NO_INDEX_CACHE: '1' }, async () => {
      const req = admitSectionRequest({
        request_id: 'cache:sign-build',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 8 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      });
      return createSectionSignatureNode(unsignedPath, req, createSectionReadAuthority(() => true), { checksums: 'document_2' }, seed);
    });
    assert.equal(sigOut.status, 'produced');
    const signedPath = path.join(workDir, 'signed.kdna');
    fs.writeFileSync(signedPath, sigOut.bytes);
    const pubKeyHex = sigOut.evidence.output.public_key;

    // 2a. KDNA_NO_INDEX_CACHE=1 writes 0 .idx files
    await withCacheEnv({ KDNA_INDEX_CACHE_DIR: cacheDir, KDNA_NO_INDEX_CACHE: '1' }, async () => {
      const res = await admitWholePath(unsignedPath, 'cache:disabled');
      assert.equal(res.status, 'accepted');
      assert.equal(fs.existsSync(cacheDir), false);
    });

    // 2b. Unsigned asset: cold vs warm cache parity + permissions (0o700 dir, 0o600 file)
    await withCacheEnv({ KDNA_INDEX_CACHE_DIR: cacheDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
      const coldUnsigned = await admitWholePath(unsignedPath, 'cache:u-cold');
      assert.equal(coldUnsigned.status, 'accepted');
      const idxFiles = fs.readdirSync(cacheDir).filter((f) => f.endsWith('.idx'));
      assert.equal(idxFiles.length, 1);
      if (process.platform !== 'win32') {
        const dirMode = fs.statSync(cacheDir).mode & 0o777;
        const fileMode = fs.statSync(path.join(cacheDir, idxFiles[0])).mode & 0o777;
        assert.equal(dirMode, 0o700);
        assert.equal(fileMode, 0o600);
      }

      const warmUnsigned = await admitWholePath(unsignedPath, 'cache:u-warm');
      assert.equal(warmUnsigned.status, 'accepted');
      const vCold = inspectWholeSectionSnapshot(coldUnsigned.snapshot);
      const vWarm = inspectWholeSectionSnapshot(warmUnsigned.snapshot);
      assert.equal(vWarm.digests.A.observed, vCold.digests.A.observed);
      assert.equal(vWarm.digests.C.observed, vCold.digests.C.observed);
      assert.equal(vWarm.digests.E.observed, vCold.digests.E.observed);
      assert.equal(vWarm.verification.ir_digest.digest, vCold.verification.ir_digest.digest);
      assert.deepEqual(vWarm.asset, vCold.asset);
      assert.deepEqual(vWarm.ir, vCold.ir);
      assert.deepEqual(vWarm.verification.checksum_integrity, vCold.verification.checksum_integrity);
      assert.deepEqual(
        stripTransientIntegrityIds(vWarm.verification.signature_integrity),
        stripTransientIntegrityIds(vCold.verification.signature_integrity),
      );

      // 2c. Ed25519-signed + checksummed asset: cold vs warm parity + live signature policy checks
      const coldSigned = await admitWholePath(signedPath, 'cache:s-cold', {
        requireSignature: true,
        expectedPublicKeyHex: pubKeyHex,
      });
      assert.equal(coldSigned.status, 'accepted');
      const warmSigned = await admitWholePath(signedPath, 'cache:s-warm', {
        requireSignature: true,
        expectedPublicKeyHex: pubKeyHex,
      });
      assert.equal(warmSigned.status, 'accepted');
      const sCold = inspectWholeSectionSnapshot(coldSigned.snapshot);
      const sWarm = inspectWholeSectionSnapshot(warmSigned.snapshot);
      assert.equal(sWarm.digests.A.observed, sCold.digests.A.observed);
      assert.equal(sWarm.digests.C.observed, sCold.digests.C.observed);
      assert.equal(sWarm.digests.E.observed, sCold.digests.E.observed);
      assert.equal(sWarm.verification.ir_digest.digest, sCold.verification.ir_digest.digest);
      assert.deepEqual(sWarm.ir, sCold.ir);
      assert.equal(sWarm.verification.checksum_integrity.status, 'verified_document_2');
      assert.equal(sWarm.verification.signature_integrity.status, 'verified_pinned_key');
      assert.deepEqual(
        stripTransientIntegrityIds(sWarm.verification.checksum_integrity),
        stripTransientIntegrityIds(sCold.verification.checksum_integrity),
      );
      assert.deepEqual(
        stripTransientIntegrityIds(sWarm.verification.signature_integrity),
        stripTransientIntegrityIds(sCold.verification.signature_integrity),
      );

      // Wrong pin on warm cached signed asset MUST still reject live!
      const wrongPin = await admitWholePath(signedPath, 'cache:s-wrong-pin', {
        requireSignature: true,
        expectedPublicKeyHex: '0'.repeat(64),
      });
      assert.equal(wrongPin.status, 'rejected');
      assert.equal(wrongPin.reason, 'SECTION_SIGNATURE_PIN_MISMATCH');

      // requireSignature: true on warm cached unsigned asset MUST still reject live!
      const reqSigUnsigned = await admitWholePath(unsignedPath, 'cache:u-req-sig', {
        requireSignature: true,
        expectedPublicKeyHex: null,
      });
      assert.equal(reqSigUnsigned.status, 'rejected');
      assert.equal(reqSigUnsigned.reason, 'SECTION_SIGNATURE_REQUIRED');

      // 2d. Tampering 1 byte of original .kdna AND restoring original mtime detects sha256_A mismatch!
      const origStat = fs.statSync(signedPath);
      const tamperedPath = path.join(workDir, 'signed-tamper.kdna');
      fs.copyFileSync(signedPath, tamperedPath);
      fs.utimesSync(tamperedPath, origStat.atime, origStat.mtime);
      assert.equal((await admitWholePath(tamperedPath, 'cache:t-warm')).status, 'accepted');
      const tamperedBytes = fs.readFileSync(tamperedPath);
      // Flip 1 byte inside sections/pack-0.kdnab payload
      const zipRows = inspectZip(tamperedBytes);
      const p0 = zipRows.find((r) => r.name === 'sections/pack-0.kdnab');
      tamperedBytes[p0.local + 30 + Buffer.byteLength(p0.name) + 5] ^= 0x01;
      fs.writeFileSync(tamperedPath, tamperedBytes);
      fs.utimesSync(tamperedPath, origStat.atime, origStat.mtime); // Restore exact mtime!
      const tamperedRes = await admitWholePath(tamperedPath, 'cache:t-after');
      assert.equal(tamperedRes.status, 'rejected');

      // 2e. Corrupting .idx file on disk falls back cleanly and rebuilds a valid cache entry
      const unsignedIdxPath = path.join(cacheDir, `${vCold.digests.A.observed.slice(7)}.idx`);
      const originalIdxBytes = fs.readFileSync(unsignedIdxPath);
      const corruptedIdx = Buffer.from(originalIdxBytes);
      corruptedIdx[corruptedIdx.length - 10] ^= 0xff;
      fs.writeFileSync(unsignedIdxPath, corruptedIdx);
      const rebuiltRes = await admitWholePath(unsignedPath, 'cache:rebuild');
      assert.equal(rebuiltRes.status, 'accepted');
      assert.equal(
        inspectWholeSectionSnapshot(rebuiltRes.snapshot).verification.ir_digest.digest,
        vCold.verification.ir_digest.digest,
      );
      const parsedRebuilt = JSON.parse(fs.readFileSync(unsignedIdxPath, 'utf8'));
      assert.equal(parsedRebuilt.cache_schema_version, 1);
      assert.equal(parsedRebuilt.encrypted, false);
      assert.equal(parsedRebuilt.sha256_A, vCold.digests.A.observed);
    });

    // 2f. Symlinked cache dir AND symlinked .idx file refused safely
    const realTargetDir = path.join(workDir, 'real-dir');
    const symlinkCacheDir = path.join(workDir, 'symlink-dir');
    fs.mkdirSync(realTargetDir, { mode: 0o700 });
    fs.symlinkSync(realTargetDir, symlinkCacheDir, process.platform === 'win32' ? 'junction' : 'dir');
    await withCacheEnv({ KDNA_INDEX_CACHE_DIR: symlinkCacheDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
      const res = await admitWholePath(unsignedPath, 'cache:symlink-dir');
      assert.equal(res.status, 'accepted');
      assert.equal(fs.readdirSync(realTargetDir).length, 0, 'symlinked cache dir must receive 0 writes');
    });

    const symlinkFileCacheDir = path.join(workDir, 'symlink-file-dir');
    fs.mkdirSync(symlinkFileCacheDir, { mode: 0o700 });
    const decoyTarget = path.join(workDir, 'decoy.txt');
    fs.writeFileSync(decoyTarget, 'DO_NOT_OVERWRITE');
    const unsignedShaHex = digest(created.bytes).slice(7);
    let createdFileSymlink = false;
    try {
      fs.symlinkSync(decoyTarget, path.join(symlinkFileCacheDir, `${unsignedShaHex}.idx`));
      createdFileSymlink = true;
    } catch (err) {
      if (!(process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EACCES'))) {
        throw err;
      }
    }
    if (createdFileSymlink) {
      await withCacheEnv({ KDNA_INDEX_CACHE_DIR: symlinkFileCacheDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
        const res = await admitWholePath(unsignedPath, 'cache:symlink-file');
        assert.equal(res.status, 'accepted');
        assert.equal(fs.readFileSync(decoyTarget, 'utf8'), 'DO_NOT_OVERWRITE', 'symlinked .idx target must never be overwritten');
      });
    }

    // 2g. Read-only (0o500) cache dir degrades gracefully without failing read (POSIX mode semantics)
    if (process.platform !== 'win32') {
      const roDir = path.join(workDir, 'readonly-cache');
      fs.mkdirSync(roDir, { mode: 0o500 });
      try {
        await withCacheEnv({ KDNA_INDEX_CACHE_DIR: roDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
          const res = await admitWholePath(unsignedPath, 'cache:readonly');
          assert.equal(res.status, 'accepted');
          assert.equal(fs.readdirSync(roDir).length, 0);
        });
      } finally {
        fs.chmodSync(roDir, 0o700);
      }
    }

    // 2h. Protected/encrypted .kdna writes 0 .idx files
    const protCacheDir = path.join(workDir, 'prot-cache');
    fs.mkdirSync(protCacheDir, { mode: 0o700 });
    const pw = 'cache-never-encrypted-pw';
    const protBuilt = await protectSectionBytesWithHostCrypto(
      created.bytes,
      { slots: [{ slot: 'owner', kdf_profile: 'scrypt-sha256', password: pw }], checksums: true },
      makeNodeHostCrypto(),
    );
    const protPath = path.join(workDir, 'protected.kdna');
    fs.writeFileSync(protPath, protBuilt.bytes);
    await withCacheEnv({ KDNA_INDEX_CACHE_DIR: protCacheDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
      const plainAdm = await admitWholePath(protPath, 'cache:prot-plain-attempt');
      assert.notEqual(plainAdm.status, 'accepted');
      const protReq = admitProtectedPayloadRequest({
        request_id: 'cache:prot-read',
        tuple: structuredClone(nativeTuple),
        budget_bytes: 8 * 1024 * 1024,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      });
      const protAdm = await admitProtectedSectionNode(
        protPath,
        protReq.request,
        createProtectedPayloadReadAuthority(() => true),
        {
          credential: { kind: 'password', password: Buffer.from(pw, 'utf8'), slotIndex: 0 },
          signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
        },
        { kind: 'local', clock: () => 1000 },
      );
      assert.equal(protAdm.status, 'accepted');
      disposeProtectedSectionOperation(protAdm.operation);

      // Direct cache guard rejects encrypted/entitlement/protection manifests
      const wroteEnc = await writeIndexCache({
        manifest: { format_version: '0.6.0', payload: { encrypted: true } },
        tupleDigest: 'sha256:' + '1'.repeat(64),
        observedA: 'sha256:' + '2'.repeat(64),
        sizeBytes: 100,
        statMeta: { mtimeNs: '1', size: 100 },
        asset: {},
        ir: { expansion_targets: [] },
        derivedIrDigest: 'sha256:' + '3'.repeat(64),
        observations: { A: 'sha256:' + '2'.repeat(64), C: 'sha256:' + '4'.repeat(64), E: {} },
        checkedSections: [],
        packNames: [],
        hasChecksums: false,
        hasSignature: false,
      });
      assert.equal(wroteEnc, false);
      assert.equal(fs.readdirSync(protCacheDir).length, 0, 'encrypted/protected assets must write 0 .idx files');
    });

    // 2i. Bounded LRU eviction caps directory at <= MAX_CACHE_FILES (64)
    const lruDir = path.join(workDir, 'lru-cache');
    await withCacheEnv({ KDNA_INDEX_CACHE_DIR: lruDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
      const dummyManifest = {
        format_version: '0.6.0',
        asset_id: 'asset:lru',
        version: '1.0.0',
        judgment_version: '1.0.0',
        payload: { encrypted: false },
      };
      const baseMs = Date.now() - 100000;
      for (let i = 0; i < MAX_CACHE_FILES + 4; i++) {
        const hex = i.toString(16).padStart(64, '0');
        const sha = `sha256:${hex}`;
        const ok = await writeIndexCache({
          manifest: dummyManifest,
          tupleDigest: 'sha256:' + 'a'.repeat(64),
          observedA: sha,
          sizeBytes: 128,
          statMeta: { mtimeNs: String(i + 1), size: 128 },
          asset: { asset_id: 'asset:lru', asset_version: '1.0.0', judgment_version: '1.0.0' },
          ir: { expansion_targets: [] },
          derivedIrDigest: 'sha256:' + 'b'.repeat(64),
          observations: {
            A: sha,
            C: 'sha256:' + 'c'.repeat(64),
            E: { status: 'verified', profile: 'kdna.digest-basis.runtime-entry-set/0.3.0-candidate', digest: 'sha256:' + 'd'.repeat(64), member_names: ['kdna.json'] },
          },
          checkedSections: [],
          packNames: [],
          hasChecksums: false,
          hasSignature: false,
        });
        assert.equal(ok, true);
        const f = path.join(lruDir, `${hex}.idx`);
        const t = new Date(baseMs + i * 1000);
        if (fs.existsSync(f)) fs.utimesSync(f, t, t);
      }
      const remaining = fs.readdirSync(lruDir).filter((f) => f.endsWith('.idx'));
      assert.ok(remaining.length <= MAX_CACHE_FILES, `expected <= ${MAX_CACHE_FILES}, got ${remaining.length}`);
      const newestHex = (MAX_CACHE_FILES + 3).toString(16).padStart(64, '0');
      const oldestHex = (0).toString(16).padStart(64, '0');
      assert.ok(remaining.includes(`${newestHex}.idx`), 'newest entry must survive LRU eviction');
      assert.equal(remaining.includes(`${oldestHex}.idx`), false, 'oldest entry must be evicted');
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('3. Scale positive tests: realistic 200J and 300J assets (>10k expansion_targets, >1024 components) pass Node whole/partial and Browser', async () => {
  const workDir = mkTmpDir('kdna-scale-pos-');
  const cacheDir = path.join(workDir, 'cache');
  try {
    for (const [judgmentCount, compsPerJ, sharedCount] of [
      [200, 6, 42],
      [300, 6, 28],
    ]) {
      const input = makeScaleInput({
        judgmentCount,
        componentsPerJudgment: compsPerJ,
        sharedDeclCount: sharedCount,
        statementRepeat: 2,
        assetSuffix: 'pos',
      });
      const totalComponents = input.payload.judgments.reduce((n, j) => n + j.method.components.length, 0);
      assert.ok(totalComponents > 1024 && totalComponents <= 4096, `${judgmentCount}J components=${totalComponents}`);

      // Create with DEFAULT Tier-1 via createSectionAssetNode
      const req = admitNativeCreationRequest({
        request_id: `scale:create:${judgmentCount}`,
        tuple: structuredClone(nativeTuple),
        operation: 'create_public_asset',
        timeout_ms: 60000,
      });
      assert.equal(req.status, 'admitted_request');
      const created = await createSectionAssetNode(
        input,
        req.request,
        createNativeCreationAuthority(() => true),
      );
      assert.equal(created.status, 'produced', `${judgmentCount}J create failed: ${JSON.stringify(created)}`);
      assert.ok(created.bytes.length < LIMITS.compressedContainer, `${judgmentCount}J must stay < 16 MiB`);

      const filePath = path.join(workDir, `scale-${judgmentCount}j.kdna`);
      fs.writeFileSync(filePath, created.bytes);

      // Node whole (cold + warm cache)
      let irDigest;
      await withCacheEnv({ KDNA_INDEX_CACHE_DIR: cacheDir, KDNA_NO_INDEX_CACHE: undefined }, async () => {
        const cold = await admitWholePath(filePath, `scale:cold:${judgmentCount}`);
        assert.equal(cold.status, 'accepted', `${judgmentCount}J cold failed: ${JSON.stringify(cold)}`);
        const coldView = inspectWholeSectionSnapshot(cold.snapshot);
        assert.ok(
          coldView.ir.expansion_targets.length > 10000,
          `expected >10000 expansion_targets on ${judgmentCount}J, got ${coldView.ir.expansion_targets.length}`,
        );
        assert.equal(coldView.ir.catalog.length, judgmentCount);
        irDigest = coldView.verification.ir_digest.digest;

        const warm = await admitWholePath(filePath, `scale:warm:${judgmentCount}`);
        assert.equal(warm.status, 'accepted');
        const warmView = inspectWholeSectionSnapshot(warm.snapshot);
        assert.equal(warmView.verification.ir_digest.digest, irDigest);
        assert.equal(warmView.ir.expansion_targets.length, coldView.ir.expansion_targets.length);
      });

      // Node partial: catalog & exact_selection
      const catRes = await admitSectionNode(
        filePath,
        admitSectionRequest({
          request_id: `scale:cat:${judgmentCount}`,
          tuple: structuredClone(nativeTuple),
          budget_bytes: 16 * 1024 * 1024,
          mode: 'catalog',
          selection: null,
          handle: null,
        }),
        createSectionReadAuthority(() => true),
      );
      assert.equal(catRes.status, 'accepted', `${judgmentCount}J catalog failed: ${JSON.stringify(catRes)}`);
      assert.equal(inspectSectionSnapshot(catRes.snapshot).catalog.length, judgmentCount);

      const selRes = await admitSectionNode(
        filePath,
        admitSectionRequest({
          request_id: `scale:sel:${judgmentCount}`,
          tuple: structuredClone(nativeTuple),
          budget_bytes: 16 * 1024 * 1024,
          mode: 'exact_selection',
          selection: {
            asset_id: input.manifest.asset_id,
            asset_version: input.manifest.version,
            judgment_ids: ['j:0'],
          },
          handle: null,
        }),
        createSectionReadAuthority(() => true),
      );
      assert.equal(selRes.status, 'accepted', `${judgmentCount}J exact_selection failed: ${JSON.stringify(selRes)}`);

      // Node bytes whole
      const nodeBytesRes = await admitSectionBytesNode(
        new Uint8Array(created.bytes),
        admitSectionRequest({
          request_id: `scale:nb:${judgmentCount}`,
          tuple: structuredClone(nativeTuple),
          budget_bytes: 64 * 1024 * 1024,
          mode: 'whole_asset',
          selection: null,
          handle: null,
        }),
        createNativeSectionByteReadAuthority(() => true),
      );
      assert.equal(nodeBytesRes.status, 'accepted', `${judgmentCount}J node-bytes failed: ${JSON.stringify(nodeBytesRes)}`);
      assert.equal(inspectWholeSectionSnapshot(nodeBytesRes.snapshot).verification.ir_digest.digest, irDigest);

      // Browser native whole
      const browserRes = await bytesBrowser.admitSectionBytesBrowser(
        new Uint8Array(created.bytes),
        bytesBrowser.admitBrowserSectionRequestJson(
          JSON.stringify({
            request_id: `scale:bb:${judgmentCount}`,
            tuple: structuredClone(nativeTuple),
            budget_bytes: 64 * 1024 * 1024,
            mode: 'whole_asset',
            selection: null,
            handle: null,
          }),
        ),
        bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
      );
      assert.equal(browserRes.status, 'accepted', `${judgmentCount}J browser failed: ${JSON.stringify(browserRes)}`);
      assert.equal(inspectWholeSectionSnapshot(browserRes.snapshot).verification.ir_digest.digest, irDigest);

      console.log(
        `[Option C+ Scale ${judgmentCount}J] bytes=${created.bytes.length} (${(created.bytes.length / 1024 / 1024).toFixed(2)} MiB), components=${totalComponents}, ir_digest=${irDigest}`,
      );
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('4. Scale negative guards: >4096 components, >100k array, >100x ratio, >64 MiB decoded total, >16 MiB compressed Tier-1 container', async () => {
  assert.equal(LIMITS.total, 64 * 1024 * 1024);
  assert.equal(LIMITS.compressedContainer, 16 * 1024 * 1024);
  assert.equal(browserContainer.LIMITS.total, 64 * 1024 * 1024);
  assert.equal(browserContainer.LIMITS.compressedContainer, 16 * 1024 * 1024);
  assert.equal(strictNode.MAX_ARRAY_LENGTH, 100000);
  assert.equal(strictBrowser.MAX_ARRAY_LENGTH, 100000);

  // 4a. >4,096 components -> READ_COMPONENT_LIMIT_EXCEEDED in Node & Browser
  const overCompPayload = {
    judgments: Array.from({ length: 410 }, (_, i) => ({
      id: `j:${i}`,
      method: {
        components: Array.from({ length: 10 }, (_, c) => ({ id: `c:${i}:${c}` })),
        bindings: [],
      },
    })),
  };
  assert.equal(overCompPayload.judgments.reduce((n, j) => n + j.method.components.length, 0), 4100);
  assert.throws(
    () => resolveComponentsNode(overCompPayload),
    (err) => err?.reason === 'READ_COMPONENT_LIMIT_EXCEEDED',
  );
  assert.throws(
    () => resolveComponentsBrowser(overCompPayload),
    (err) => err?.reason === 'READ_COMPONENT_LIMIT_EXCEEDED',
  );

  // 4b. >100,000 array items rejected in Node & Browser strict-input (while 100,000 is allowed)
  const arr100k = new Array(100000).fill(0);
  const arr100kPlus1 = new Array(100001).fill(0);
  assert.equal(strictNode.copyJson(arr100k).length, 100000);
  assert.equal(strictBrowser.copyJson(arr100k).length, 100000);
  for (const mod of [strictNode, strictBrowser]) {
    assert.throws(() => mod.copyJson(arr100kPlus1), (e) => e?.reason === 'READ_INPUT_INVALID');
    assert.throws(() => mod.assertStrictJson(arr100kPlus1), (e) => e?.reason === 'READ_INPUT_INVALID');
    assert.throws(() => mod.freezeVerified([...arr100kPlus1]), (e) => e?.reason === 'READ_INPUT_INVALID');
    assert.throws(() => mod.parseJson('[' + '0,'.repeat(100000) + '0]'), (e) => e?.reason === 'READ_INPUT_INVALID');
  }

  // 4c. >100x ratio ZIP bomb -> READ_CORE_INVALID
  const baseInput = makeScaleInput({ judgmentCount: 2, componentsPerJudgment: 3, sharedDeclCount: 1, assetSuffix: 'neg' });
  const baseTier1 = createSectionAssetBytes(baseInput);
  const baseEntries = inspectZip(baseTier1.bytes);
  const toSpecs = (rows) =>
    rows.map((r) => ({
      name: r.name,
      method: r.method,
      rawData: r.raw,
      uncompressedData: r.decoded,
    }));

  const workDir = mkTmpDir('kdna-scale-neg-');
  try {
    const bombPlain = Buffer.alloc(32 * 1024, 0x41);
    const bombComp = zlib.deflateRawSync(bombPlain);
    assert.ok(bombPlain.length / bombComp.length > LIMITS.ratio);
    const ratioSpecs = toSpecs(baseEntries);
    ratioSpecs.push({ name: 'attachments/bomb.txt', method: 8, rawData: bombComp, uncompressedData: bombPlain });
    const ratioZip = buildCustomZip(ratioSpecs);
    const ratioPath = path.join(workDir, 'ratio-bomb.kdna');
    fs.writeFileSync(ratioPath, ratioZip);

    for (const res of [
      await admitWholePath(ratioPath, 'neg:ratio:node'),
      await admitSectionBytesNode(
        new Uint8Array(ratioZip),
        admitSectionRequest({ request_id: 'neg:ratio:nb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
        createNativeSectionByteReadAuthority(() => true),
      ),
      await bytesBrowser.admitSectionBytesBrowser(
        new Uint8Array(ratioZip),
        bytesBrowser.admitBrowserSectionRequestJson(JSON.stringify({ request_id: 'neg:ratio:bb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null })),
        bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
      ),
    ]) {
      assert.equal(res.status, 'rejected');
      assert.equal(res.reason, 'READ_CORE_INVALID');
    }

    // 4d. >64 MiB decoded total (5 x 13.75 MiB deflated attachments <= 100x -> 68.75 MiB > 64 MiB) -> READ_CORE_INVALID
    let seed = 0x9e3779b9;
    const chunks = [];
    for (let g = 0; g < 20; g++) {
      const seg = Buffer.alloc(16 * 1024);
      for (let i = 0; i < seg.length; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        seg[i] = (seed >>> 24) & 0xff;
      }
      for (let r = 0; r < 44; r++) chunks.push(seg);
    }
    const plain14 = Buffer.concat(chunks); // 13.75 MiB (~38x ratio <= 100x)
    const comp14 = zlib.deflateRawSync(plain14, { level: 6 });
    assert.ok(plain14.length <= LIMITS.entry && plain14.length * 5 > LIMITS.total);
    assert.ok(plain14.length / comp14.length <= LIMITS.ratio, `ratio=${plain14.length / comp14.length}`);
    const totalSpecs = toSpecs(baseEntries);
    for (let i = 0; i < 5; i++) {
      totalSpecs.push({ name: `attachments/d${i}.bin`, method: 8, rawData: comp14, uncompressedData: plain14 });
    }
    const over64Zip = buildCustomZip(totalSpecs);
    assert.ok(over64Zip.length < LIMITS.compressedContainer);
    const over64Path = path.join(workDir, 'over64.kdna');
    fs.writeFileSync(over64Path, over64Zip);

    for (const res of [
      await admitWholePath(over64Path, 'neg:tot:node'),
      await admitSectionBytesNode(
        new Uint8Array(over64Zip),
        admitSectionRequest({ request_id: 'neg:tot:nb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
        createNativeSectionByteReadAuthority(() => true),
      ),
      await bytesBrowser.admitSectionBytesBrowser(
        new Uint8Array(over64Zip),
        bytesBrowser.admitBrowserSectionRequestJson(JSON.stringify({ request_id: 'neg:tot:bb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null })),
        bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
      ),
    ]) {
      assert.equal(res.status, 'rejected');
      assert.equal(res.reason, 'READ_CORE_INVALID');
    }

    // 4e. >16 MiB compressed Tier-1 outer container (17 MiB incompressible attachments, <= 25 MiB container limit) -> READ_CORE_INVALID on BOTH write & read!
    const rand9a = crypto.randomBytes(9 * 1024 * 1024);
    const rand9b = crypto.randomBytes(8 * 1024 * 1024);
    const over16WriteInput = {
      ...baseInput,
      members: [
        { name: 'attachments/r1.bin', type: 'file', mode: 0o100644, bytes: rand9a },
        { name: 'attachments/r2.bin', type: 'file', mode: 0o100644, bytes: rand9b },
      ],
    };
    assert.throws(
      () => createSectionAssetBytes(over16WriteInput),
      (err) => err?.code === 'READ_CORE_INVALID' || err?.reason === 'READ_CORE_INVALID',
      'Browser Tier-1 write >16 MiB must fail closed',
    );
    const nodeWriteOver16 = await createSectionAssetNode(
      over16WriteInput,
      admitNativeCreationRequest({
        request_id: 'neg:over16:write',
        tuple: structuredClone(nativeTuple),
        operation: 'create_public_asset',
        timeout_ms: 30000,
      }).request,
      createNativeCreationAuthority(() => true),
    );
    assert.equal(nodeWriteOver16.status, 'core_rejected');
    assert.equal(nodeWriteOver16.core.reason, 'READ_CORE_INVALID');

    // Crafted >16 MiB Tier-1 ZIP (17 MiB <= 25 MiB LIMITS.container) must fail closed on ALL read routes!
    const over16Specs = toSpecs(baseEntries);
    over16Specs.push(
      { name: 'attachments/r1.bin', method: 0, rawData: rand9a, uncompressedData: rand9a },
      { name: 'attachments/r2.bin', method: 0, rawData: rand9b, uncompressedData: rand9b },
    );
    const over16Zip = buildCustomZip(over16Specs);
    assert.ok(over16Zip.length > LIMITS.compressedContainer && over16Zip.length <= LIMITS.container);
    const over16Path = path.join(workDir, 'over16-tier1.kdna');
    fs.writeFileSync(over16Path, over16Zip);

    let authCalled = 0;
    const countAuth = () => {
      authCalled++;
      return true;
    };
    const rNodeWhole = await admitSectionNode(
      over16Path,
      admitSectionRequest({ request_id: 'neg:over16:nw', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
      createSectionReadAuthority(countAuth),
    );
    const rNodePartial = await admitSectionNode(
      over16Path,
      admitSectionRequest({ request_id: 'neg:over16:np', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'catalog', selection: null, handle: null }),
      createSectionReadAuthority(countAuth),
    );
    const rNodeBytes = await admitSectionBytesNode(
      new Uint8Array(over16Zip),
      admitSectionRequest({ request_id: 'neg:over16:nb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null }),
      createNativeSectionByteReadAuthority(countAuth),
    );
    const rBrowser = await bytesBrowser.admitSectionBytesBrowser(
      new Uint8Array(over16Zip),
      bytesBrowser.admitBrowserSectionRequestJson(JSON.stringify({ request_id: 'neg:over16:bb', tuple: structuredClone(nativeTuple), budget_bytes: 64 * 1024 * 1024, mode: 'whole_asset', selection: null, handle: null })),
      bytesBrowser.createNativeBrowserSectionReadAuthority(countAuth),
    );
    for (const res of [rNodeWhole, rNodePartial, rNodeBytes, rBrowser]) {
      assert.equal(res.status, 'rejected');
      assert.equal(res.reason, 'READ_CORE_INVALID');
    }
    assert.equal(authCalled, 0, '>16 MiB Tier-1 container must reject at metadata stage before authorization');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
