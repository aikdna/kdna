'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { test } = require('node:test');
const esbuild = require('esbuild');
const JsonSchema2020 = require('ajv/dist/2020');

const F = require('../../../conformance/public-contract/test/bytes-fixtures.cjs');
const { createSha256, sha256Bytes, sha256Hex } = require('../src/public-contract/sha256-pure.js');
const { aes256Wrap, aes256Unwrap } = require('../src/public-contract/aes-kw-pure.js');
const coreVersionMeta = require('../src/public-contract/version.js');
const readVersionMeta = require('../../kdna-read/src/version.js');
const { DEFAULT_MAX_ZIP_ENTRY_BYTES, createKdnaAssetReader } = require('../src/asset-reader.js');
const {
  createSectionAssetBytes,
  createSectionChecksumsBytes,
} = require('../src/public-contract/creation-sections-browser.js');
const {
  protectSectionBytesWithHostCrypto,
  openProtectedSectionBytesWithHostCrypto,
  produceProtectedSectionRevisionBytesWithHostCrypto,
} = require('../src/public-contract/protected-host-crypto.js');
const {
  admitNativeCreationRequest,
  createNativeCreationAuthority,
  createSectionAssetNode,
} = require('../src/public-contract/creation-sections-node.js');
const {
  admitProtectedPayloadRequest,
  createProtectedPayloadReadAuthority,
  admitProtectedSectionNode,
  disposeProtectedSectionOperation,
} = require('../src/public-contract/protected-sections-node.js');
const {
  admitSourceOperationRequest,
  createNativeSourceOperationAuthority,
  protectSectionSourceNode,
} = require('../src/public-contract/source-sections-node.js');
const { admitProtectedBrowser } = require('../src/public-contract/protected-browser.js');
const { projectAssetOverview, OVERVIEW_READ_CONTRACT } = require('../../kdna-read/src/compact-view.js');
const sectionContract = require('../src/public-contract/sections/contract.json');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const nativeTuple = sectionContract.module.versionTuple;

function makeAuthoringInput(judgmentCount = 3, customize = null) {
  const base = F.blank(nativeTuple, judgmentCount);
  delete base.manifest.format_version;
  delete base.manifest.payload;
  base.payload.actors = [{ id: 'actor:author', kind: 'person', name: 'Synthetic Author' }];
  base.manifest.title = 'Wave 2+3 Browser Creation & Host-Crypto Asset';
  base.manifest.summary = 'Synthetic public 0.6.0 sections asset for browser creation and host-crypto tests.';
  base.manifest.creator = { id: 'actor:author', name: 'Synthetic Author', kind: 'person' };
  base.manifest.license = { identifier: 'Apache-2.0', uri: 'https://www.apache.org/licenses/LICENSE-2.0' };
  if (typeof customize === 'function') customize(base);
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
      const tag = cipher.getAuthTag();
      return { ciphertext: new Uint8Array(ct), tag: new Uint8Array(tag) };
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

function buildMinimalDeflateZip(entryName, compressedBytes, claimedUncompressedSize) {
  const nameBuf = Buffer.from(entryName, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8); // method 8 (DEFLATE)
  local.writeUInt32LE(0, 14);
  local.writeUInt32LE(compressedBytes.length, 18);
  local.writeUInt32LE(claimedUncompressedSize, 22);
  local.writeUInt16LE(nameBuf.length, 26);

  const centralOffset = local.length + nameBuf.length + compressedBytes.length;
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(0, 16);
  central.writeUInt32LE(compressedBytes.length, 20);
  central.writeUInt32LE(claimedUncompressedSize, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameBuf.length, 12);
  eocd.writeUInt32LE(centralOffset, 16);

  return Buffer.concat([local, nameBuf, compressedBytes, central, nameBuf, eocd]);
}

test('pure-JS FIPS 180-4 SHA-256 and RFC 3394 AES-256-KW match node:crypto across edge sizes', () => {
  const vectors = [
    new Uint8Array(0),
    Buffer.from('abc', 'utf8'),
    Buffer.alloc(55, 0x61),
    Buffer.alloc(56, 0x62),
    Buffer.alloc(64, 0x63),
    Buffer.from('KDNA 纯 JS SHA-256 跨端一致性验证 🚀', 'utf8'),
    crypto.randomBytes(131073),
  ];

  for (const vec of vectors) {
    const expectedHex = crypto.createHash('sha256').update(vec).digest('hex');
    assert.equal(sha256Hex(new Uint8Array(vec)), expectedHex);
    assert.equal(Buffer.from(sha256Bytes(new Uint8Array(vec))).toString('hex'), expectedHex);
  }

  // Multi-chunk streaming parity
  const big = crypto.randomBytes(70000);
  const stream = createSha256();
  for (let off = 0; off < big.length; off += 137) {
    stream.update(new Uint8Array(big.subarray(off, Math.min(big.length, off + 137))));
  }
  assert.equal(stream.digestHex(), crypto.createHash('sha256').update(big).digest('hex'));

  // RFC 3394 4.6 vector + wrong-KEK integrity rejection
  const kek = new Uint8Array(Buffer.from('000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F', 'hex'));
  const cek = new Uint8Array(Buffer.from('00112233445566778899AABBCCDDEEFF000102030405060708090A0B0C0D0E0F', 'hex'));
  const wrapped = aes256Wrap(kek, cek);
  assert.equal(
    Buffer.from(wrapped).toString('hex').toUpperCase(),
    '28C9F404C4B810F4CBCCB35CFB87F8263F5786E2D80ED326CBC7F0E71A99F43BFB988B9B7A02DD21',
  );
  assert.deepEqual(aes256Unwrap(kek, wrapped), cek);
  const wrongKek = new Uint8Array(kek);
  wrongKek[0] ^= 0xff;
  assert.throws(() => aes256Unwrap(wrongKek, wrapped), /AES-256-KW integrity check failed/);
});

test('scalar version modules match package.json and dead validate-pure.js is absent', () => {
  const corePkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/kdna-core/package.json'), 'utf8'));
  const readPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/kdna-read/package.json'), 'utf8'));
  assert.equal(coreVersionMeta.version, '0.39.3');
  assert.equal(coreVersionMeta.version, corePkg.version);
  assert.equal(readVersionMeta.version, '0.16.0');
  assert.equal(readVersionMeta.version, readPkg.version);
  assert.equal(readVersionMeta.peerCoreVersion, coreVersionMeta.version);

  assert.equal(
    fs.existsSync(path.join(repoRoot, 'packages/kdna-core/src/validate-pure.js')),
    false,
    'dead unimported src/validate-pure.js must be removed',
  );
});

test('asset-reader enforces bounded maxOutputLength (64 MiB default) and blocks forged-header zip bombs', () => {
  assert.equal(DEFAULT_MAX_ZIP_ENTRY_BYTES, 64 * 1024 * 1024);

  // 1. Custom 64 KiB cap blocks a 128 KiB deflated entry even when central header lies (claims 16 bytes)
  const compressed128k = zlib.deflateRawSync(Buffer.alloc(128 * 1024, 0x41));
  const forgedSmallBomb = buildMinimalDeflateZip('kdna.json', compressed128k, 16);
  const cappedReader = createKdnaAssetReader({ maxEntryBytes: 64 * 1024 });
  const cappedAsset = cappedReader.openSync(forgedSmallBomb);
  assert.throws(
    () => cappedReader.readEntrySync(cappedAsset, 'kdna.json'),
    (err) => err.code === 'KDNA_ZIP_ENTRY_TOO_LARGE',
  );

  // 2. Default 64 MiB cap blocks a 65 MiB zero-filled deflate bomb (~66 KB compressed, forged header = 32 bytes)
  const compressed65m = zlib.deflateRawSync(Buffer.alloc(65 * 1024 * 1024, 0));
  assert.ok(compressed65m.length < 200 * 1024, '65 MiB zero bomb compresses under 200 KB');
  const forged65mBomb = buildMinimalDeflateZip('kdna.json', compressed65m, 32);
  const defaultReader = createKdnaAssetReader();
  const bombAsset = defaultReader.openSync(forged65mBomb);
  assert.throws(
    () => defaultReader.readEntrySync(bombAsset, 'kdna.json'),
    (err) => err.code === 'KDNA_ZIP_ENTRY_TOO_LARGE',
  );
});

test('creation-sections-browser produces byte-identical Container 0.6.0 bytes to creation-sections-node and verifies checksums', async () => {
  const input = makeAuthoringInput(3, (a) => {
    a.manifest.content_digest = 'sha256:' + '0'.repeat(64);
  });

  const browserCreated = createSectionAssetBytes(
    { manifest: input.manifest, payload: input.payload },
    { compression: 'none' },
  );
  assert.equal(browserCreated.status, 'produced');
  assert.ok(browserCreated.bytes instanceof Uint8Array);

  const req = admitNativeCreationRequest({
    request_id: 'req:browser-parity',
    tuple: structuredClone(nativeTuple),
    operation: 'create_public_asset',
    timeout_ms: 30000,
  });
  assert.equal(req.status, 'admitted_request');
  const nodeCreated = await createSectionAssetNode(
    input,
    req.request,
    createNativeCreationAuthority(() => true),
    { compression: 'none' },
  );
  assert.equal(nodeCreated.status, 'produced');

  assert.equal(browserCreated.ir_digest, nodeCreated.evidence.output_ir_digest);
  assert.deepEqual(browserCreated.digests, nodeCreated.evidence.output);
  assert.deepEqual(Buffer.from(browserCreated.bytes), Buffer.from(nodeCreated.bytes));

  // Default creation enables RFC-0024 Tier-1 on both browser and Node with identical ir_digest.
  const defaultBrowser = createSectionAssetBytes({ manifest: input.manifest, payload: input.payload });
  assert.equal(defaultBrowser.manifest.payload.encoding, 'strict-cbor-frames-compressed/1');
  assert.equal(defaultBrowser.ir_digest, browserCreated.ir_digest);
  const defaultNodeReq = admitNativeCreationRequest({
    request_id: 'req:browser-parity-default-tier1',
    tuple: structuredClone(nativeTuple),
    operation: 'create_public_asset',
    timeout_ms: 30000,
  });
  assert.equal(defaultNodeReq.status, 'admitted_request');
  const defaultNode = await createSectionAssetNode(
    input,
    defaultNodeReq.request,
    createNativeCreationAuthority(() => true),
  );
  assert.equal(defaultNode.status, 'produced');
  assert.equal(defaultNode.evidence.output_ir_digest, browserCreated.ir_digest);

  const withChecksums = createSectionChecksumsBytes(browserCreated.bytes);
  assert.equal(withChecksums.status, 'produced');
  assert.equal(withChecksums.checksums.profile, 'kdna.checksums.document/2');
  assert.equal(withChecksums.digests.E, browserCreated.digests.E);
  assert.notEqual(withChecksums.digests.A, browserCreated.digests.A);
});

test('protected-host-crypto supports multi-slot 0..1 protection, Node OpenSSL interop, slot bounds, overview, and revisions', async () => {
  const hostCrypto = makeNodeHostCrypto();
  const created = createSectionAssetBytes(makeAuthoringInput(3));

  const protectedMulti = await protectSectionBytesWithHostCrypto(
    created.bytes,
    {
      slots: [
        { slot: 'owner-slot', kdf_profile: 'scrypt-sha256', password: 'owner-correct-horse-battery' },
        { slot: 'delegate-slot', kdf_profile: 'scrypt-sha256', password: 'delegate-staple-passphrase' },
      ],
      checksums: true,
    },
    hostCrypto,
  );
  assert.equal(protectedMulti.status, 'produced');
  assert.equal(protectedMulti.slots.length, 2);
  assert.notEqual(protectedMulti.ir_digest, created.ir_digest, 'access public -> licensed updates asset_declaration in IR');

  // Interop with Node 0.6.0 admitProtectedSectionNode (OpenSSL id-aes256-wrap + aes-256-gcm) on BOTH slot 0 and slot 1!
  for (const [slotIndex, pw] of [
    [0, 'owner-correct-horse-battery'],
    [1, 'delegate-staple-passphrase'],
  ]) {
    const reqAdmit = admitProtectedPayloadRequest({
      request_id: `req:slot-${slotIndex}`,
      tuple: structuredClone(nativeTuple),
      budget_bytes: 4000000,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    assert.equal(reqAdmit.channel, 'admitted_request');
    const nodeAdmitted = await admitProtectedSectionNode(
      protectedMulti.bytes,
      reqAdmit.request,
      createProtectedPayloadReadAuthority(() => true),
      {
        credential: { kind: 'password', password: Buffer.from(pw, 'utf8'), slotIndex },
        signaturePolicy: { requireSignature: false, expectedPublicKeyHex: null },
      },
      { kind: 'local', clock: () => 1000 },
    );
    assert.equal(nodeAdmitted.status, 'accepted');
    disposeProtectedSectionOperation(nodeAdmitted.operation);
  }

  // Reverse direction interop: Node OpenSSL protectSectionSourceNode -> openProtectedSectionBytesWithHostCrypto!
  const srcOpReq = admitSourceOperationRequest({
    request_id: 'req:node-protect-06',
    tuple: structuredClone(nativeTuple),
    operation: 'protect_source',
    expected_A: created.digests.A,
    timeout_ms: 30000,
    signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  assert.equal(srcOpReq.status, 'admitted_request');
  const nodeProtected = await protectSectionSourceNode(
    created.bytes,
    srcOpReq.request,
    createNativeSourceOperationAuthority(() => true),
    {
      kind: 'password',
      asset_uid: created.manifest.asset_uid,
      entitlement: { profile: 'password', offline: true, revocable: false },
      slots: [{ slot: 'node-slot', kdf_profile: 'scrypt-sha256' }],
      checksums: true,
      signature: 'none',
    },
    () => ({ passwords: [{ slot: 'node-slot', password: Buffer.from('node-openssl-passphrase', 'utf8') }] }),
  );
  assert.equal(nodeProtected.status, 'produced');
  const openedFromNode = await openProtectedSectionBytesWithHostCrypto(
    nodeProtected.bytes,
    { password: 'node-openssl-passphrase', slotIndex: 0 },
    hostCrypto,
  );
  assert.equal(openedFromNode.status, 'opened');
  assert.equal(openedFromNode.ir_digest, protectedMulti.ir_digest);

  // Unlock slot 1 via openProtectedSectionBytesWithHostCrypto & projectAssetOverview directly
  const openedSlot1 = await openProtectedSectionBytesWithHostCrypto(
    protectedMulti.bytes,
    { password: 'delegate-staple-passphrase', slotIndex: 1, checked_at_ms: 2000 },
    hostCrypto,
  );
  assert.equal(openedSlot1.status, 'opened');
  assert.equal(openedSlot1.slot_selection.slotIndex, 1);
  assert.equal(openedSlot1.slot_selection.slot, 'delegate-slot');
  assert.equal(openedSlot1.ir_digest, protectedMulti.ir_digest);

  const overview = projectAssetOverview(openedSlot1, { includeHandles: false });
  assert.equal(overview.overview, OVERVIEW_READ_CONTRACT);
  assert.equal(overview.counts.judgments, 3);

  // Handoff to admitProtectedBrowser works seamlessly
  const browserAdmitted = await admitProtectedBrowser(
    {
      bytes: protectedMulti.bytes,
      plaintextPayload: openedSlot1.plaintext_payload.bytes,
      observation: openedSlot1.observation,
    },
    { kind: 'local', clock: () => 2000 },
  );
  assert.equal(browserAdmitted.status, 'accepted');

  // Out-of-bounds / non-integer slotIndex and wrong password fail closed
  for (const badIndex of [-1, 2, 1.5]) {
    await assert.rejects(
      () =>
        openProtectedSectionBytesWithHostCrypto(
          protectedMulti.bytes,
          { password: 'owner-correct-horse-battery', slotIndex: badIndex },
          hostCrypto,
        ),
      (err) => err.code === 'PROTECTION_ENVELOPE_INVALID',
    );
  }
  await assert.rejects(
    () =>
      openProtectedSectionBytesWithHostCrypto(
        protectedMulti.bytes,
        { password: 'wrong-password', slotIndex: 0 },
        hostCrypto,
      ),
    (err) => err.code === 'PROTECTION_AUTHENTICATION_FAILED',
  );

  // Revision without payload edit preserves exact decrypted CBOR bytes while rotating slots
  const rotated = await produceProtectedSectionRevisionBytesWithHostCrypto(
    protectedMulti.bytes,
    { password: 'delegate-staple-passphrase', slot: 'delegate-slot' },
    {},
    {
      slots: [{ slot: 'rotated-owner', kdf_profile: 'scrypt-sha256', password: 'rotated-single-password' }],
      checksums: true,
    },
    hostCrypto,
  );
  assert.equal(rotated.status, 'revision_produced');
  assert.equal(rotated.source_A, protectedMulti.digests.A);
  assert.equal(rotated.payload_source, 'original_decrypted_cbor');
  assert.equal(rotated.ir_digest, protectedMulti.ir_digest);

  // Revision with explicit payload & manifest version bump
  const bumpedManifest = structuredClone(rotated.manifest);
  const bumpedPayload = structuredClone(rotated.payload);
  bumpedManifest.version = '1.1.0';
  bumpedManifest.judgment_version = '1.1.0';
  bumpedPayload.asset.asset_version = '1.1.0';
  bumpedPayload.asset.judgment_version = '1.1.0';
  const revised = await produceProtectedSectionRevisionBytesWithHostCrypto(
    rotated.bytes,
    { password: 'rotated-single-password', slotIndex: 0 },
    { manifest: bumpedManifest, payload: bumpedPayload },
    { password: 'revised-v110-password' },
    hostCrypto,
  );
  assert.equal(revised.status, 'revision_produced');
  assert.equal(revised.payload_source, 'explicit_edit');
  assert.equal(revised.asset.asset_version, '1.1.0');
});

test('esbuild --platform=browser bundle has zero @noble and zero node:* imports and runs end-to-end in a pure node:vm sandbox', async () => {
  const built = esbuild.buildSync({
    stdin: {
      contents: `
        export * from '@aikdna/kdna-core/creation-sections-browser';
        export * from '@aikdna/kdna-core/protected-host-crypto';
        export * from '@aikdna/kdna-read';
        export * from '@aikdna/kdna-read/compact-view';
      `,
      resolveDir: repoRoot,
      loader: 'js',
    },
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    write: false,
  });

  const bundleCode = built.outputFiles[0].text;
  assert.equal(
    bundleCode.includes('@noble'),
    false,
    'browser bundle must contain 0 occurrences of "@noble"',
  );
  const nodeBuiltinMatches =
    bundleCode.match(/\bnode:(?:fs|path|crypto|zlib|util|buffer|module|os|stream|child_process)\b/g) || [];
  assert.deepEqual(nodeBuiltinMatches, [], 'browser bundle must contain 0 node:* builtin references');

  const inputFixture = makeAuthoringInput(2);
  const sandbox = vm.createContext({
    TextEncoder,
    TextDecoder,
    crypto: globalThis.crypto,
    structuredClone,
    console,
    require: (spec) => {
      throw new Error(`Unexpected runtime require("${spec}") inside browser VM sandbox`);
    },
  });
  vm.runInContext(
    'globalThis.module = { exports: {} }; globalThis.exports = globalThis.module.exports; globalThis.self = globalThis;',
    sandbox,
  );
  assert.equal(vm.runInContext('typeof process', sandbox), 'undefined');
  assert.equal(vm.runInContext('typeof Buffer', sandbox), 'undefined');

  vm.runInContext(bundleCode, sandbox, { filename: 'kdna-browser-bundle.vm.js' });
  const sdk = sandbox.module.exports;
  assert.equal(typeof sdk.createSectionAssetBytes, 'function');
  assert.equal(typeof sdk.protectSectionBytesWithHostCrypto, 'function');
  assert.equal(typeof sdk.openProtectedSectionBytesWithHostCrypto, 'function');
  assert.equal(typeof sdk.projectAssetOverview, 'function');

  // Execute the full create -> protect -> open -> projectAssetOverview pipeline inside the VM realm!
  sandbox.__fixtureJson = JSON.stringify(inputFixture);
  const vmOverview = await vm.runInContext(
    `(async () => {
      const sdk = globalThis.module.exports;
      const webHostCrypto = {
        randomBytes: (len) => {
          const out = new Uint8Array(len);
          crypto.getRandomValues(out);
          return out;
        },
        async deriveSlotKey({ passwordBytes, salt }) {
          const baseKey = await crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
          const bits = await crypto.subtle.deriveBits(
            { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 },
            baseKey,
            256,
          );
          return new Uint8Array(bits);
        },
        async aeadSeal({ key, iv, plaintext, aad }) {
          const cryptoKey = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
          const ab = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
            cryptoKey,
            plaintext,
          );
          return new Uint8Array(ab);
        },
        async aeadOpen({ key, iv, combined, aad }) {
          const cryptoKey = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
          const ab = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
            cryptoKey,
            combined,
          );
          return new Uint8Array(ab);
        },
      };

      const input = JSON.parse(globalThis.__fixtureJson);
      const created = sdk.createSectionAssetBytes(input, { checksums: true });
      const protectedRes = await sdk.protectSectionBytesWithHostCrypto(
        created.bytes,
        { slots: [{ slot: 'vm-owner', kdf_profile: 'scrypt-sha256', password: 'vm-webcrypto-password' }] },
        webHostCrypto,
      );
      const opened = await sdk.openProtectedSectionBytesWithHostCrypto(
        protectedRes.bytes,
        { password: 'vm-webcrypto-password', slotIndex: 0 },
        webHostCrypto,
      );
      return sdk.projectAssetOverview(opened);
    })()`,
    sandbox,
  );
  assert.equal(vmOverview.overview, 'kdna.read.overview/1.0.0');
  assert.equal(vmOverview.counts.judgments, 2);
});

test('Wave 3 Draft 2020-12 JSON Schemas compile under Ajv and enforce closed attribution, proposal, and provenance contracts', () => {
  const ajv = new JsonSchema2020({ allErrors: true, strict: false });
  const attributionSchema = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'schema/attribution-1.0.0.schema.json'), 'utf8'),
  );
  const proposalSchema = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'schema/proposal-1.0.0.schema.json'), 'utf8'),
  );
  const provenanceSchema = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'schema/source-provenance-1.0.0.schema.json'), 'utf8'),
  );

  const validateAttribution = ajv.compile(attributionSchema);
  const validateProposal = ajv.compile(proposalSchema);
  const validateProvenance = ajv.compile(provenanceSchema);

  const digestA = 'sha256:' + 'a'.repeat(64);

  // 1. attribution-1.0.0 positive + negative
  const validTrace = {
    schema: 'kdna.attribution/1.0.0',
    trace_id: 'trace:wave3-1',
    created_at: '2026-12-07T12:00:00Z',
    claim_basis: 'model_self_reported',
    prior_intent: 'Upgrade runtime dependency immediately.',
    action_authorized: false,
    bindings: [
      {
        asset_id: 'asset:release-governance',
        asset_version: '1.0.0',
        artifact_digest: digestA,
        request_id: 'req:1',
        snapshot_id: 'snapshot:1',
        loaded_judgment_ids: ['j:1', 'j:2'],
      },
    ],
    events: [
      {
        event_id: 'ev:1',
        disposition: 'overridden_by_live_fact',
        judgment_ids: ['j:1'],
        delta_summary: 'Deferred floor constraint due to live emergency CVE advisory.',
        live_fact: 'CVE-2026-99999 actively exploited.',
      },
      {
        event_id: 'ev:2',
        disposition: 'gap',
        judgment_ids: [],
        delta_summary: 'Uncovered multi-region failover scenario.',
        counterexample: 'Dual-region DNS split-brain during cold failover.',
      },
    ],
  };
  assert.equal(validateAttribution(validTrace), true, JSON.stringify(validateAttribution.errors));
  assert.equal(
    validateAttribution({ ...validTrace, action_authorized: true }),
    false,
    'action_authorized: true must be rejected',
  );
  assert.equal(
    validateAttribution({
      ...validTrace,
      events: [{ disposition: 'override', judgment_ids: ['j:1'] }],
    }),
    false,
    'override without delta_summary must be rejected',
  );
  assert.equal(
    validateAttribution({
      ...validTrace,
      events: [{ disposition: 'gap', judgment_ids: [], delta_summary: 'Missing counterexample' }],
    }),
    false,
    'gap without counterexample must be rejected',
  );

  // 2. proposal-1.0.0 positive + negative (spoofed source_label, confirmation_record, auto_apply_allowed, >32 ops)
  const validProposal = {
    schema: 'kdna.proposal/1.0.0',
    proposal_id: 'prop:wave3-1',
    created_at: '2026-12-07T12:05:00Z',
    base_asset: {
      asset_id: 'asset:release-governance',
      asset_version: '1.0.0',
      artifact_digest: digestA,
    },
    provenance: {
      source_label: 'agent_suggested',
      trace_id: 'trace:wave3-1',
      event_ids: ['ev:1'],
      generator: 'kdna-cli/0.47.7',
    },
    auto_apply_allowed: false,
    target_version: '1.0.1',
    summary: 'Add emergency CVE boundary exception to j:1.',
    operations: [
      {
        op: 'update',
        id: 'j:1',
        append_boundaries: ['Yield to active zero-day CVE advisories verified in production logs.'],
        live_fact: 'CVE-2026-99999',
      },
    ],
  };
  assert.equal(validateProposal(validProposal), true, JSON.stringify(validateProposal.errors));
  assert.equal(
    validateProposal({
      ...validProposal,
      provenance: { ...validProposal.provenance, source_label: 'author_stated' },
    }),
    false,
    'spoofed author_stated source_label must be rejected',
  );
  assert.equal(
    validateProposal({ ...validProposal, auto_apply_allowed: true }),
    false,
    'auto_apply_allowed: true must be rejected',
  );
  assert.equal(
    validateProposal({ ...validProposal, confirmation_record: { actor_id: 'actor:author' } }),
    false,
    'top-level confirmation_record must be rejected',
  );
  assert.equal(
    validateProposal({
      ...validProposal,
      operations: [{ op: 'add', judgment: { id: 'j:new', confirmation_record: { by: 'agent' } } }],
    }),
    false,
    'nested confirmation_record inside judgment must be rejected',
  );
  assert.equal(
    validateProposal({
      ...validProposal,
      operations: Array.from({ length: 33 }, (_, idx) => ({
        op: 'remove',
        id: `j:${idx}`,
      })),
    }),
    false,
    '>32 operations must be rejected',
  );

  // 3. source-provenance-1.0.0 positive + negative
  assert.equal(
    validateProvenance({
      sources: [
        {
          source_id: 'src:rfc',
          source_kind: 'specification',
          anchor: 'section-3.1',
          digest: digestA,
          lineage: {
            source_asset_id: 'asset:upstream',
            source_version: '1.0.0',
            license: 'Apache-2.0',
          },
        },
      ],
    }),
    true,
    JSON.stringify(validateProvenance.errors),
  );
  assert.equal(
    validateProvenance({ sources: [{ source_id: 'src:1', lineage: {} }] }),
    false,
    'empty lineage object must be rejected',
  );
});
