'use strict';
// R11 regression tests: compatibility.min_loader_version must be a strict x.y.z
// coordinate at every structural surface (semantic source, generated container
// schema, generated validator) and must agree with the standalone manifest
// schema and the runtime loader gate. Wide VersionLabel values that the old
// spec surface accepted are structural failures; a value a consumer cannot
// parse as x.y.z leaves loader compatibility unestablished (fail-closed).
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '../../..');
const readJson = (file) =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, file), 'utf8'));
const spec = readJson('specs/public-semantic-source.json');
const standaloneSchema = readJson(
  'packages/kdna-core/schema/manifest.schema.json',
);
const generatedSchema = readJson(
  'packages/kdna-core/schema/manifest-container-0.5.0-judgment-0.5.1.schema.json',
);
const { Manifest } = require('../src/public-contract/validators.generated.js');

const strictDef = spec.types.StrictLoaderVersion;
const standalonePattern =
  standaloneSchema.properties.compatibility.properties.min_loader_version
    .pattern;

function manifestWith(minLoaderVersion) {
  return {
    format_version: '0.5.0',
    asset_id: 'example-asset',
    asset_uid: 'example-asset',
    asset_type: 'domain',
    title: 'Loader version gate fixture',
    version: '1.0.0',
    judgment_version: '1.0.0',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    compatibility: {
      min_loader_version: minLoaderVersion,
      profile: 'kdna.payload.judgment',
      profile_version: '0.5.1',
    },
    payload: { path: 'payload.kdnab', encoding: 'cbor', encrypted: false },
    runtime: { mandatory_entries: [] },
    summary: 'Structural fixture for the loader version gate.',
    languages: ['en'],
    history: { coverage: 'complete', statement: 'fixture', entries: [] },
  };
}

function manifestErrorPaths(manifest) {
  const valid = Manifest(manifest);
  assert.notEqual(valid, true, 'expected schema failure');
  return (Manifest.errors || [])
    .map((error) => error.instancePath)
    .join('\n');
}

test('semantic source pins min_loader_version to StrictLoaderVersion', () => {
  assert.equal(
    spec.types.Compatibility.properties.min_loader_version.$ref,
    '#/$defs/StrictLoaderVersion',
  );
  assert.ok(strictDef);
  assert.equal(strictDef.type, 'string');
  // The spec def and the standalone manifest schema enforce the same pattern,
  // so no surface can accept what another rejects.
  assert.equal(strictDef.pattern, standalonePattern);
});

test('generated container schema uses the strict def', () => {
  assert.ok(generatedSchema.$defs.StrictLoaderVersion);
  assert.equal(
    generatedSchema.$defs.Compatibility.properties.min_loader_version.$ref,
    '#/$defs/StrictLoaderVersion',
  );
  assert.equal(
    generatedSchema.$defs.StrictLoaderVersion.pattern,
    standalonePattern,
  );
});

test('strict x.y.z requirement passes the generated validator', () => {
  assert.equal(Manifest(manifestWith('0.24.0')), true);
});

test('wide version labels fail the generated validator', () => {
  for (const value of [
    '0.24.0-rc.1',
    '0.24.0+build.5',
    'v0.24.0',
    '1.2',
    'not-a-version!',
  ]) {
    const paths = manifestErrorPaths(manifestWith(value));
    assert.match(
      paths,
      /\/compatibility\/min_loader_version/,
      `expected ${value} to be rejected at min_loader_version`,
    );
  }
});

// The base ownership gate must reject a recipe whose declared base_type_order
// omits a type the derivable base closure still needs. The generator fails
// before writing anything, so each probe is a fast exit-1 spawn.
test('base ownership gate rejects an undeclared closure member', () => {
  const recipe = readJson('scripts/public-contract/native-output-recipe.json');
  for (const omitted of ['StrictLoaderVersion', 'Timestamp']) {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-base-ownership-')));
    const mutated = {
      ...recipe,
      base_type_order: recipe.base_type_order.filter((name) => name !== omitted),
    };
    const recipeFile = path.join(base, 'recipe.json');
    fs.writeFileSync(recipeFile, JSON.stringify(mutated, null, 2) + '\n');
    const outDir = path.join(base, 'out');
    fs.mkdirSync(outDir);
    try {
      const result = spawnSync(
        process.execPath,
        [
          path.join(repoRoot, 'scripts/public-contract/generate.mjs'),
          '--check',
          '--source',
          path.join(repoRoot, 'specs/public-semantic-source.json'),
          '--root',
          repoRoot,
          '--dependency-root',
          repoRoot,
          '--out-dir',
          outDir,
        ],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          env: { ...process.env, KDNA_NATIVE_RECIPE: recipeFile },
        },
      );
      assert.notEqual(result.status, 0, `omitting ${omitted} must fail`);
      const output = (result.stdout || '') + (result.stderr || '');
      assert.match(output, /BASE_OWNERSHIP/, `omitting ${omitted} should fail the ownership gate`);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
});

// ----- 0.6.0 section admission: loader compatibility precedence, structured diagnostics & contract stability -----
const crypto = require('node:crypto');
const { KDNA_LOADER_VERSION } = require('../src/loader-compatibility.js');
const crc32Table = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crc32Table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildStoredZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, body] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(body);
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
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(((0o100644 << 16) >>> 0), 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(dir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, eocd]);
}
async function createNative06FixtureEntries() {
  const F = require('../../../conformance/public-contract/test/r2-fixtures.cjs');
  const { req, coreDir } = F.runtime(repoRoot);
  const baseTuple = require(path.join(coreDir, 'src/public-contract/generated-contract.json')).versionTuple;
  const nativeTuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;
  const migration = req('@aikdna/kdna-core/source-migration-node');
  const asset = F.asset(baseTuple, 'simple');
  const bytes05 = F.encode(asset, req, { deflate: true });
  const expectedA = 'sha256:' + crypto.createHash('sha256').update(bytes05).digest('hex');
  const migReq = migration.admitSourceMigrationRequest({
    request_id: 'mig:loader-compat-fixture',
    tuple: structuredClone(nativeTuple),
    operation: 'migrate_public_source',
    source_expected_A: expectedA,
    timeout_ms: 60000,
    signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
  });
  assert.equal(migReq.status, 'admitted_request');
  const migrated = await migration.migratePublicSourceNode(
    bytes05,
    migReq.request,
    migration.createNativeSourceMigrationAuthority(() => true),
  );
  assert.equal(migrated.status, 'migrated', JSON.stringify(migrated));
  const { parseSectionContainer } = require('../src/public-contract/section-container.js');
  const { inflateRawSync } = require('node:zlib');
  const metadata = [];
  const entries = parseSectionContainer(
    Buffer.from(migrated.bytes),
    (buf, maxOutputLength) => inflateRawSync(buf, { maxOutputLength }),
    metadata,
  );
  return { req, nativeTuple, entries, orderedNames: metadata.map((row) => row.name) };
}
function repackWithManifestMutation(fixture, mutateManifest) {
  const manifest = JSON.parse(Buffer.from(fixture.entries['kdna.json']).toString('utf8'));
  mutateManifest(manifest);
  const rows = fixture.orderedNames.map((name) => [
    name,
    name === 'kdna.json' ? Buffer.from(JSON.stringify(manifest), 'utf8') : fixture.entries[name],
  ]);
  return buildStoredZip(rows);
}

test('0.6.0 section admission enforces compatibility.min_loader_version before SECTION_TYPED_SHAPE across all routes', async () => {
  const fixture = await createNative06FixtureEntries();
  const { req, nativeTuple } = fixture;
  const sectionsNode = req('@aikdna/kdna-core/sections-node');
  const bytesNode = req('@aikdna/kdna-core/sections-bytes-node');
  const bytesBrowser = req('@aikdna/kdna-core/sections-bytes-browser');
  const sourceNode = req('@aikdna/kdna-core/source-sections-node');
  const readSections = req('@aikdna/kdna-read/sections-node');

  // Include an extra future field alongside min_loader_version: "99.0.0" to prove
  // loader compatibility fires BEFORE Manifest06Candidate schema validation.
  const futureBytes = repackWithManifestMutation(fixture, (manifest) => {
    manifest.compatibility.min_loader_version = '99.0.0';
    manifest.future_contract_feature = true;
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-loader-compat-06-'));
  const filePath = path.join(tmpDir, 'future.kdna');
  fs.writeFileSync(filePath, futureBytes);

  try {
    let authCalls = 0;
    const auth = () => {
      authCalls += 1;
      return true;
    };
    const assertCompatDiag = (diag, label) => {
      assert.ok(diag && typeof diag.field === 'string', `${label}: diagnostic.field must be non-null`);
      assert.match(diag.field, /\/manifest\/compatibility\/min_loader_version/, label);
      assert.match(diag.field, /99\.0\.0/, label);
      assert.ok(diag.field.includes(KDNA_LOADER_VERSION), `${label}: must name current loader ${KDNA_LOADER_VERSION}`);
    };

    for (const mode of ['whole_asset', 'catalog']) {
      const reqToken = sectionsNode.admitSectionRequest({
        request_id: `compat:${mode}`,
        tuple: nativeTuple,
        budget_bytes: 1000000,
        mode,
        selection: null,
        handle: null,
      });
      const res = await sectionsNode.admitSectionNode(
        filePath,
        reqToken,
        sectionsNode.createSectionReadAuthority(auth),
      );
      assert.equal(res.status, 'rejected', mode);
      assert.equal(res.reason, 'LOADER_VERSION_UNSUPPORTED', mode);
      assert.equal(res.stage, 'metadata', mode);
      assertCompatDiag(res.diagnostic, `sections-node/${mode}`);
    }

    const wholeReqToken = sectionsNode.admitSectionRequest({
      request_id: 'compat:bytes-node',
      tuple: nativeTuple,
      budget_bytes: 1000000,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    const bnRes = await bytesNode.admitSectionBytesNode(
      new Uint8Array(futureBytes),
      wholeReqToken,
      bytesNode.createNativeSectionByteReadAuthority(auth),
    );
    assert.equal(bnRes.status, 'rejected');
    assert.equal(bnRes.reason, 'LOADER_VERSION_UNSUPPORTED');
    assert.equal(bnRes.stage, 'metadata');
    assertCompatDiag(bnRes.diagnostic, 'sections-bytes-node');

    const bbReq = bytesBrowser.admitBrowserSectionRequestJson(
      JSON.stringify({
        request_id: 'compat:bytes-browser',
        tuple: nativeTuple,
        budget_bytes: 1000000,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      }),
    );
    const bbRes = await bytesBrowser.admitSectionBytesBrowser(
      new Uint8Array(futureBytes),
      bbReq,
      bytesBrowser.createNativeBrowserSectionReadAuthority(auth),
    );
    assert.equal(bbRes.status, 'rejected');
    assert.equal(bbRes.reason, 'LOADER_VERSION_UNSUPPORTED');
    assert.equal(bbRes.stage, 'metadata');
    assertCompatDiag(bbRes.diagnostic, 'sections-bytes-browser');

    const srcReq = sourceNode.admitSourceOperationRequest({
      request_id: 'compat:source',
      tuple: nativeTuple,
      operation: 'open_source',
      expected_A: null,
      timeout_ms: 10000,
      signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
    });
    assert.equal(srcReq.status, 'admitted_request');
    const srcRes = await sourceNode.openSectionSourceNode(
      filePath,
      srcReq.request,
      sourceNode.createNativeSourceOperationAuthority(auth),
    );
    assert.equal(srcRes.status, 'core_rejected');
    assert.equal(srcRes.core.reason, 'READ_UNSUPPORTED_VERSION');
    assertCompatDiag(srcRes.core.diagnostics[0], 'source-sections-node');

    const readHost = readSections.createTrustedHostReadProvider({
      observe: () => {
        authCalls += 1;
        throw new Error('must not observe host');
      },
      deliver: () => true,
    });
    const readRes = await readSections.readSectionNode(
      filePath,
      {
        request_id: 'compat:read',
        tuple: nativeTuple,
        budget_bytes: 1000000,
        mode: 'catalog',
        selection: null,
        handle: null,
      },
      sectionsNode.createSectionReadAuthority(auth),
      readHost,
    );
    assert.equal(readRes.channel, 'read_envelope');
    assert.equal(readRes.envelope.status, 'rejected');
    assert.equal(readRes.envelope.diagnostics[0].code, 'READ_UNSUPPORTED_VERSION');
    assertCompatDiag(readRes.envelope.diagnostics[0], 'kdna-read/sections-node');
    assert.equal(authCalls, 0, 'incompatible min_loader_version must reject before authorization/host');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('0.6.0 SECTION_TYPED_SHAPE and READ_CORE_INVALID return non-null structured diagnostics instead of null', async () => {
  const fixture = await createNative06FixtureEntries();
  const { req, nativeTuple } = fixture;
  const sectionsNode = req('@aikdna/kdna-core/sections-node');
  const bytesNode = req('@aikdna/kdna-core/sections-bytes-node');
  const bytesBrowser = req('@aikdna/kdna-core/sections-bytes-browser');
  const sourceNode = req('@aikdna/kdna-core/source-sections-node');
  const readSections = req('@aikdna/kdna-read/sections-node');

  const missingTitleBytes = repackWithManifestMutation(fixture, (manifest) => {
    delete manifest.title;
  });
  const badMetadataBytes = repackWithManifestMutation(fixture, (manifest) => {
    manifest.representation_metadata.codec = 'unexpected-codec';
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-diag-06-'));
  const missingTitlePath = path.join(tmpDir, 'missing-title.kdna');
  const badMetaPath = path.join(tmpDir, 'bad-meta.kdna');
  fs.writeFileSync(missingTitlePath, missingTitleBytes);
  fs.writeFileSync(badMetaPath, badMetadataBytes);

  try {
    const reqToken = sectionsNode.admitSectionRequest({
      request_id: 'diag:missing-title',
      tuple: nativeTuple,
      budget_bytes: 1000000,
      mode: 'whole_asset',
      selection: null,
      handle: null,
    });
    const sRes = await sectionsNode.admitSectionNode(
      missingTitlePath,
      reqToken,
      sectionsNode.createSectionReadAuthority(() => true),
    );
    assert.equal(sRes.status, 'rejected');
    assert.equal(sRes.reason, 'SECTION_TYPED_SHAPE');
    assert.notEqual(sRes.diagnostic, null);
    assert.match(sRes.diagnostic.field, /\/manifest\/title/);
    assert.match(sRes.diagnostic.field, /missing required property/);

    const bnRes = await bytesNode.admitSectionBytesNode(
      new Uint8Array(missingTitleBytes),
      reqToken,
      bytesNode.createNativeSectionByteReadAuthority(() => true),
    );
    assert.equal(bnRes.status, 'rejected');
    assert.equal(bnRes.reason, 'SECTION_TYPED_SHAPE');
    assert.deepEqual(bnRes.diagnostic, sRes.diagnostic);

    const bbReq = bytesBrowser.admitBrowserSectionRequestJson(
      JSON.stringify({
        request_id: 'diag:browser-missing-title',
        tuple: nativeTuple,
        budget_bytes: 1000000,
        mode: 'whole_asset',
        selection: null,
        handle: null,
      }),
    );
    const bbRes = await bytesBrowser.admitSectionBytesBrowser(
      new Uint8Array(missingTitleBytes),
      bbReq,
      bytesBrowser.createNativeBrowserSectionReadAuthority(() => true),
    );
    assert.equal(bbRes.status, 'rejected');
    assert.equal(bbRes.reason, 'SECTION_TYPED_SHAPE');
    assert.deepEqual(bbRes.diagnostic, sRes.diagnostic);

    const srcReq = sourceNode.admitSourceOperationRequest({
      request_id: 'diag:source-missing-title',
      tuple: nativeTuple,
      operation: 'open_source',
      expected_A: null,
      timeout_ms: 10000,
      signature_policy: { requireSignature: false, expectedPublicKeyHex: null },
    });
    const srcRes = await sourceNode.openSectionSourceNode(
      missingTitlePath,
      srcReq.request,
      sourceNode.createNativeSourceOperationAuthority(() => true),
    );
    assert.equal(srcRes.status, 'core_rejected');
    assert.equal(srcRes.core.reason, 'READ_CORE_INVALID');
    assert.notEqual(srcRes.core.diagnostics[0].field, null);
    assert.match(srcRes.core.diagnostics[0].field, /\/manifest\/title/);

    const readHost = readSections.createTrustedHostReadProvider({
      observe: () => {
        throw new Error('must not observe host');
      },
      deliver: () => true,
    });
    const readRes = await readSections.readSectionNode(
      missingTitlePath,
      {
        request_id: 'diag:read-missing-title',
        tuple: nativeTuple,
        budget_bytes: 1000000,
        mode: 'catalog',
        selection: null,
        handle: null,
      },
      sectionsNode.createSectionReadAuthority(() => true),
      readHost,
    );
    assert.equal(readRes.channel, 'read_envelope');
    assert.equal(readRes.envelope.status, 'rejected');
    assert.equal(readRes.envelope.diagnostics[0].code, 'READ_CORE_INVALID');
    assert.notEqual(readRes.envelope.diagnostics[0].field, null);
    assert.match(readRes.envelope.diagnostics[0].field, /\/manifest\/title/);

    // Partial catalog path also preserves non-null diagnostic on malformed manifest metadata.
    const catReq = sectionsNode.admitSectionRequest({
      request_id: 'diag:bad-meta',
      tuple: nativeTuple,
      budget_bytes: 1000000,
      mode: 'catalog',
      selection: null,
      handle: null,
    });
    const metaRes = await sectionsNode.admitSectionNode(
      badMetaPath,
      catReq,
      sectionsNode.createSectionReadAuthority(() => true),
    );
    assert.equal(metaRes.status, 'rejected');
    assert.equal(metaRes.reason, 'SECTION_TYPED_SHAPE');
    assert.notEqual(metaRes.diagnostic, null);
    assert.match(metaRes.diagnostic.field, /\/manifest\/representation_metadata\/codec/);
    assert.match(metaRes.diagnostic.field, /expected const "node-order-index\/1"/);

    // Direct metadata codec failure also preserves non-null structured diagnostic.
    const metadataCodec = require('../src/public-contract/section-metadata-codec.js');
    assert.throws(
      () => metadataCodec.decode({ codec: 'unexpected-codec' }),
      (error) =>
        error.code === 'METADATA_StoredRepresentationMetadata06_SHAPE' &&
        error.diagnostic !== null &&
        /\/StoredRepresentationMetadata06/.test(error.diagnostic.field),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('0.6.0 read contract stability: tuple remains locked and catalog schemas remain backward-compatible', () => {
  const sectionsContract = readJson('packages/kdna-core/src/public-contract/sections/contract.json');
  assert.deepEqual(sectionsContract.module.versionTuple, {
    container: '0.6.0',
    payload_profile: 'kdna.payload.judgment',
    payload_version: '0.5.1',
    core: 'kdna.core/0.8.2',
    ir: 'kdna.canonical-ir/0.6.1',
    runtime: 'kdna.runtime-capsule/0.3.1',
    plan: 'kdna.consumption-plan/0.3.1',
    host: 'kdna.agent-host/0.3.1',
    trace: 'kdna.judgment-trace/0.3.1',
    read: 'kdna.read/0.7.0-candidate',
  });
  const retainedValidators = require('../src/public-contract/retained/validators.cjs');
  const sectionValidators = require('../../kdna-read/src/sections/validators.cjs');
  const minimalCatalog = { catalog: [], asset_index: [] };
  const enrichedCatalog = {
    catalog: [],
    asset_index: [],
    catalog_overview: {
      title: 'Example Asset',
      display_name: 'Example Asset',
      version: '1.0.0',
      highest_question: 'How should an operator decide?',
      sections: [{ id: 'section:1', number: '1', title: 'Foundations', range: '#01', judgment_ids: ['j:1'] }],
      deferred_counts: { total: 2, examples: 2, revisions: 0 },
    },
  };
  assert.equal(retainedValidators.RetainedContent06_catalog(minimalCatalog), true);
  assert.equal(retainedValidators.RetainedContent06_catalog(enrichedCatalog), true);
  assert.equal(retainedValidators.RetainedContent06_catalog({ ...minimalCatalog, unexpected: true }), false);
  assert.equal(sectionValidators.ProtectedPayloadCatalogContent06(minimalCatalog), true);
  assert.equal(sectionValidators.ProtectedPayloadCatalogContent06(enrichedCatalog), true);
  assert.equal(sectionValidators.ProtectedPayloadCatalogContent06({ ...minimalCatalog, unexpected: true }), false);
});
