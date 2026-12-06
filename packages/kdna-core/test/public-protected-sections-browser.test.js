'use strict';
const test = require('node:test');
const H = require('./protection-test-helpers.js');
const { assert, req, F, core, asset, tuple, path, coreDir } = H;
const C = req('@aikdna/kdna-core/protected-sections-browser');
const B = req('@aikdna/kdna-core/protected-browser');
const R = req('@aikdna/kdna-read/protected-sections-browser');
const observation = { kind: 'consumer_unlock_observation', proof: 'observation_not_authority', checked_at_ms: 1000,
  selection: { slotIndex: 0, slot: 'primary', kdf_profile: 'scrypt-sha256' } };
const crypto = require(path.join(coreDir, 'src/public-contract/protection-crypto.js'));
let fixturePromise;
async function fixture() {
  if (!fixturePromise) fixturePromise = (async () => {
    const a = asset(), source = F.encode(a, req), password = Buffer.from('synthetic-browser-test');
    const produced = await core.protectSourceBytes(source, { kind: 'password', asset_uid: a.manifest.asset_uid,
      entitlement: { profile: 'password' }, slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256' }], checksums: true, signature: 'none' },
    { passwords: [{ slot: 'primary', password }] });
    assert.equal(produced.status, 'produced');
    const entries = require(path.join(coreDir, 'src/public-contract/container.js')).parseContainer(produced.bytes);
    const manifest = JSON.parse(Buffer.from(entries['kdna.json']));
    const envelope = require(path.join(coreDir, 'src/public-contract/protection-envelope-codec.js')).decodeEnvelope(entries['payload.kdnab']);
    const plaintext = crypto.decryptPassword(envelope, { kind: 'password', password, slotIndex: 0 }, manifest);
    return { bytes: produced.bytes, plaintext, source, password };
  })();
  return fixturePromise;
}
function request(mode = 'whole_asset', selection = null, handle = null, extra = {}) {
  return JSON.stringify({ request_id: 'request:test', tuple, budget_bytes: 1000000, mode, selection, handle, ...extra });
}
async function open(callback = () => true, clock = () => 1000) {
  const f = await fixture(), original = await B.admitProtectedBrowser({ bytes: f.bytes, plaintextPayload: f.plaintext, observation }, { kind: 'local', clock });
  assert.equal(original.status, 'accepted', JSON.stringify(original));
  const authority = C.createProtectedPayloadReadAuthorityJson(callback);
  const admitted = C.admitProtectedPayloadRequestJson(request());
  const start = await C.admitProtectedSectionBrowser(original.snapshot, admitted.request, authority);
  assert.equal(start.status, 'accepted', JSON.stringify(start));
  return { original, authority, ...start };
}
function observe(context, extra = {}) {
  const b = context.binding;
  return JSON.stringify({ host_id: 'host:test', host_epoch: 'epoch:1', decision_id: 'decision:1',
    ...Object.fromEntries(['operation_id', 'capture_id', 'request_digest', 'read_intent_digest', 'request_id', 'snapshot_id', 'A', 'C', 'E', 'tuple', 'asset'].map(k => [k, b[k]])),
    scope: context.projection_scope, issued_at: 900, expires_at: 2000, current_ms: 1000, decision: 'allow', policy_id: 'policy:test', ...extra });
}
function hostFor(start, options = {}) {
  const effects = { sink: 0, commits: [] };
  const host = R.createTrustedProtectedPayloadHostJson(options.observe ?? observe, async (body, token) => {
    if (options.deliver) return options.deliver(body, token, effects);
    const committed = await R.commitProtectedSectionTransport(start.operation, token, options.observeScope ?? observe,
      () => { effects.sink++; return options.ack === undefined ? true : options.ack; });
    effects.commits.push(committed);
    return committed.status === 'committed';
  });
  return { host, effects };
}
async function read(start, host, token = start.request) { return R.readProtectedSectionBrowser(start.operation, token, start.authority, host); }
test('browser retained whole/catalog/set/expand preserve base tuple and honest provenance', async () => {
  const start = await open(), { host, effects } = hostFor(start);
  const whole = await read(start, host);
  assert.equal(whole.result.envelope.status, 'ready', JSON.stringify(whole));
  assert.deepEqual(whole.result.envelope.tuple, tuple);
  assert.equal(whole.result.envelope.verification.physical_reads, 'none');
  assert.equal(whole.result.envelope.verification.integrity_and_semantics.disclosure.provenance, 'host_supplied_triple');
  const catalog = C.bindProtectedPayloadRequest(start.operation, request('catalog'));
  assert.equal((await read(start, host, catalog.request)).result.envelope.status, 'catalog_only');
  const { asset_id, asset_version } = whole.result.envelope.asset;
  const selection = { asset_id, asset_version, judgment_ids: ['j:1', 'j:0', 'j:0'] };
  const exact = C.bindProtectedPayloadRequest(start.operation, request('exact_selection', selection));
  assert.deepEqual(C.inspectProtectedPayloadRequest(exact.request).selection.judgment_ids, ['j:0', 'j:1']);
  const selected = await read(start, host, exact.request);
  assert.equal(selected.result.envelope.status, 'ready', JSON.stringify(selected));
  const single = C.bindProtectedPayloadRequest(start.operation, request('exact_selection', { ...selection, judgment_ids: ['j:0'] }));
  const one = await read(start, host, single.request);
  const handle = one.result.envelope.content.expansion_handles[0];
  assert.ok(handle);
  const expand = C.bindProtectedPayloadRequest(start.operation, request('expand', handle.anchor.selection, handle));
  const expanded = await read(start, host, expand.request);
  assert.equal(expanded.result.envelope.status, 'ready', JSON.stringify(expanded));
  assert.equal(effects.sink, 5);
  C.disposeProtectedSectionOperation(start.operation);
  assert.equal(C.inspectProtectedPayloadSnapshot(start.snapshot), null);
  assert.equal(C.inspectProtectedPayloadRequest(start.request), null);
  assert.equal((await read(start, host)).status, 'protection_failed');
});
test('only a same-instance genuine unconsumed protected origin can start an operation', async () => {
  const start = await open(), q = C.admitProtectedPayloadRequestJson(request());
  assert.equal((await C.admitProtectedSectionBrowser(start.original.snapshot, q.request, start.authority)).status, 'protection_failed');
  assert.equal((await C.admitProtectedSectionBrowser(structuredClone(start.original.snapshot), q.request, start.authority)).status, 'protection_failed');
  const f = await fixture(), ordinary = req('@aikdna/kdna-core/node').admitNode(f.source);
  assert.equal((await C.admitProtectedSectionBrowser(ordinary.snapshot, q.request, start.authority)).status, 'protection_failed');
  let hook = 0;
  const candidate = new Proxy({}, { get() { hook++; throw Error(); }, ownKeys() { hook++; throw Error(); } });
  assert.equal(C.admitProtectedPayloadRequestJson(candidate).channel, 'admission_rejection');
  assert.equal(hook, 0);
  const invalid = JSON.parse(request()); invalid.tuple.container = '0.6.0';
  assert.equal(C.admitProtectedPayloadRequestJson(JSON.stringify(invalid)).envelope.diagnostics[0].code, 'READ_MIXED_VERSION_TUPLE');
  assert.equal(C.admitProtectedPayloadRequestJson(request().replace('"mode":', '"mode":"whole_asset","mode":')).channel, 'admission_rejection');
  C.disposeProtectedSectionOperation(start.operation);
});
for (const policy of ['deny', 'bad-json', 'scope', 'epoch', 'expired']) test('Host '+policy+' never reaches sink', async () => {
  const start = await open(); let n = 0;
  const { host, effects } = hostFor(start, { observe: c => {
    n++;
    if (policy === 'bad-json') return {};
    return observe(c, policy === 'deny' ? { decision: 'deny' } : policy === 'scope' ? { scope: [] } : policy === 'epoch' ? { host_epoch: 'epoch:'+n } : policy === 'expired' ? { current_ms: 2000 } : {});
  } });
  const out = await read(start, host);
  assert.equal(out.result.envelope.status, 'rejected', JSON.stringify(out));
  assert.equal(effects.sink, 0);
  C.disposeProtectedSectionOperation(start.operation);
});
test('commit reserves once before await and ignores duplicate/reentrant attempts', async () => {
  const start = await open(); let calls = 0, nested;
  const { host } = hostFor(start, { deliver: async (_body, token) => {
    const commit = () => { calls++; nested = R.commitProtectedSectionTransport(start.operation, token, observe, () => { calls++; return true; }); return true; };
    const pair = await Promise.all([R.commitProtectedSectionTransport(start.operation, token, observe, commit), R.commitProtectedSectionTransport(start.operation, token, observe, commit)]);
    assert.equal(pair.filter(x => x.status === 'committed').length, 1);
    assert.equal((await nested).status, 'delivery_failed'); return true;
  } });
  assert.equal((await read(start, host)).status, 'read_result');
  assert.equal(calls, 1);
  C.disposeProtectedSectionOperation(start.operation);
});
for (const boundary of ['authority', 'host', 'transport']) test('dispose while awaiting '+boundary+' prevents late disclosure', async () => {
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let closed = false;
  const start = await open(async c => { if (closed && boundary === 'authority') { entered(); await gate; } return true; });
  const { host, effects } = hostFor(start, {
    observe: async c => { if (boundary === 'host') { entered(); await gate; } return observe(c); },
    observeScope: async c => { if (boundary === 'transport') { entered(); await gate; } return observe(c); }
  });
  closed = true;
  const pending = read(start, host); await waiting;
  C.disposeProtectedSectionOperation(start.operation); release();
  const out = await pending;
  assert.ok(['protection_failed', 'delivery_failed'].includes(out.status), JSON.stringify(out));
  assert.equal(effects.sink, 0);
});
test('unawaited pending commit is closed when deliver returns', async () => {
  const start = await open(); let release, entered, pending, sink = 0;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const { host } = hostFor(start, { deliver: async (_body, token) => {
    pending = R.commitProtectedSectionTransport(start.operation, token, async c => { entered(); await gate; return observe(c); }, () => { sink++; return true; });
    await waiting; return true;
  } });
  const out = await read(start, host);
  assert.equal(out.status, 'delivery_failed'); release();
  assert.equal((await pending).status, 'delivery_failed');
  assert.equal(sink, 0);
  C.disposeProtectedSectionOperation(start.operation);
});
test('unknown acknowledgement retains effect history and cannot register handles', async () => {
  for (const ack of [false, Promise.resolve(true), { then() { throw Error('not to be assimilated'); } }]) {
    const start = await open(), { host, effects } = hostFor(start, { ack });
    const out = await read(start, host);
    assert.equal(out.status, 'delivery_failed', JSON.stringify(out));
    assert.equal(out.disclosure.external_commit.state, 'outcome_unknown');
    assert.equal(effects.sink, 1);
    C.disposeProtectedSectionOperation(start.operation);
  }
});
for (const boundary of ['host_handoff', 'read_return']) test('microtask dispose between checkpoint and '+boundary+' continuation', async () => {
  let phase = '', ticks = 0, start, delivered = 0;
  start = await open(c => { phase = c.read_intent.operation; ticks = 0; return true; }, () => {
    if (phase === boundary && ++ticks === 2) queueMicrotask(() => C.disposeProtectedSectionOperation(start.operation));
    return 1000;
  });
  const { host } = hostFor(start, { deliver: () => { delivered++; return true; } });
  const out = await read(start, host);
  assert.equal(out.status, 'protection_failed', JSON.stringify(out));
  assert.equal(out.diagnostic.code, 'PROTECTION_OPERATION_DISPOSED');
  assert.equal(delivered, boundary === 'host_handoff' ? 0 : 1);
});
for (const boundary of ['host_handoff', 'transport_commit', 'read_return']) test('catalog with zero handles must remain inside Host TTL at '+boundary, async () => {
  let now = 1000;
  const start = await open(c => { if (c.read_intent.operation === boundary && boundary !== 'transport_commit') now = 3000; return true; }, () => now);
  const token = C.bindProtectedPayloadRequest(start.operation, request('catalog')).request;
  const { host, effects } = hostFor(start, { observeScope: c => { if (boundary === 'transport_commit') now = 3000; return observe(c); } });
  const out = await read(start, host, token);
  if (boundary === 'host_handoff') assert.equal(out.result.envelope.diagnostics[0].code, 'READ_HOST_CONTEXT_EXPIRED');
  else assert.ok(['delivery_failed', 'protection_failed'].includes(out.status), JSON.stringify(out));
  assert.equal(effects.sink, boundary === 'read_return' ? 1 : 0);
  if (boundary === 'read_return') assert.equal(out.disclosure.external_commit.state, 'confirmed');
  C.disposeProtectedSectionOperation(start.operation);
});
test('stricter current authority rejects an unsigned origin with the precise code', async () => {
  const start = await open(), strictAuthority = C.createProtectedPayloadReadAuthorityJson(() => true, JSON.stringify({ requireSignature: true, expectedPublicKeyHex: null }));
  const { host, effects } = hostFor(start);
  const out = await R.readProtectedSectionBrowser(start.operation, start.request, strictAuthority, host);
  assert.equal(out.result.envelope.diagnostics[0].code, 'READ_CORE_INVALID');
  assert.equal(effects.sink, 0);
  C.disposeProtectedSectionOperation(start.operation);
});
test('admission allocates plaintext only after every caller metadata access and clears all owned copies', async () => {
  const fs = require('node:fs'), vm = require('node:vm'), { createRequire } = require('node:module');
  const file = path.join(coreDir, 'src/public-contract/protection-admission-browser.js');
  for (const variant of ['provider', 'clock', 'metadata-throws', 'container']) {
    const copies = [], Native = Uint8Array;
    class TrackedBytes extends Native {
      static [Symbol.hasInstance](v) { return v instanceof Native; }
      constructor(v) { super(v); if (v instanceof Native && v.length === 3) copies.push(this); }
    }
    const sandbox = { module: { exports: {} }, require: createRequire(file), Uint8Array: TrackedBytes, TextDecoder, TextEncoder, crypto: globalThis.crypto };
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
    const plain = new Native([7,8,9]), before = Array.from(plain);
    let reads = 0;
    const selection = variant === 'metadata-throws' ? new Proxy({ slotIndex: 0, slot: 'primary', kdf_profile: 'scrypt-sha256' }, { get(target, key) { if (key === 'slotIndex' && ++reads === 2) throw Error('synthetic metadata'); return target[key]; } }) : observation.selection;
    const provider = variant === 'provider' ? undefined : variant === 'clock' ? { kind: 'local' } : { kind: 'local', clock: () => 1000 };
    const out = await sandbox.module.exports.admitProtectedBrowser({ bytes: new Native([1,2]), plaintextPayload: plain, observation: { ...observation, selection } }, provider);
    assert.notEqual(out.status, 'accepted');
    assert.equal(copies.length, variant === 'container' ? 1 : 0, variant);
    assert.ok(copies.every(copy => copy.every(value => value === 0)), variant);
    assert.deepEqual(Array.from(plain), before);
  }
});
let fixture06Promise;
async function fixture06() {
  if (!fixture06Promise) fixture06Promise = (async () => {
    const migration = req('@aikdna/kdna-core/source-migration-node');
    const source06 = req('@aikdna/kdna-core/source-sections-node');
    const { versionTuple: tuple06 } = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module;
    const sha256 = b => 'sha256:' + H.crypto.createHash('sha256').update(b).digest('hex');
    const a = asset(), src05 = F.encode(a, req), password = Buffer.from('synthetic-browser-06-test');
    const migReq = migration.admitSourceMigrationRequest({
      request_id: 'req:mig06', tuple: structuredClone(tuple06), operation: 'migrate_public_source',
      source_expected_A: sha256(src05), timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null }
    });
    const migrated = await migration.migratePublicSourceNode(src05, migReq.request, migration.createNativeSourceMigrationAuthority(() => true));
    assert.equal(migrated.status, 'migrated');
    const protReq = source06.admitSourceOperationRequest({
      request_id: 'req:prot06', tuple: structuredClone(tuple06), operation: 'protect_source',
      expected_A: sha256(migrated.bytes), timeout_ms: 60000, signature_policy: { requireSignature: false, expectedPublicKeyHex: null }
    });
    const produced = await source06.protectSectionSourceNode(
      migrated.bytes, protReq.request, source06.createNativeSourceOperationAuthority(() => true),
      { kind: 'password', asset_uid: a.manifest.asset_uid, entitlement: { profile: 'password' },
        slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256' }], checksums: true, signature: 'none' },
      () => ({ passwords: [{ slot: 'primary', password }] })
    );
    assert.equal(produced.status, 'produced');
    const entries = require(path.join(coreDir, 'src/public-contract/container.js')).parseContainer(produced.bytes);
    const manifest = JSON.parse(Buffer.from(entries['kdna.json']));
    const envelope = require(path.join(coreDir, 'src/public-contract/protection-envelope-codec.js')).decodeEnvelope(entries['payload.kdnab']);
    const plaintext = crypto.decryptPassword(envelope, { kind: 'password', password, slotIndex: 0 }, manifest);
    return { bytes: produced.bytes, plaintext, tuple06, password };
  })();
  return fixture06Promise;
}
test('browser retained 0.6.0 whole/catalog/set/expand preserve CandidateVersionTuple06 and 0.7.0-candidate handles', async () => {
  const f06 = await fixture06(), { tuple06 } = f06;
  const req06 = (mode = 'whole_asset', selection = null, handle = null) =>
    JSON.stringify({ request_id: 'request:test06', tuple: tuple06, budget_bytes: 1000000, mode, selection, handle });
  const original = await B.admitProtectedBrowser({ bytes: f06.bytes, plaintextPayload: f06.plaintext, observation }, { kind: 'local', clock: () => 1000 });
  assert.equal(original.status, 'accepted', JSON.stringify(original));
  const authority = C.createProtectedPayloadReadAuthorityJson(() => true);
  const admitted = C.admitProtectedPayloadRequestJson(req06());
  assert.equal(admitted.channel, 'admitted_request', JSON.stringify(admitted));
  const start = await C.admitProtectedSectionBrowser(original.snapshot, admitted.request, authority);
  assert.equal(start.status, 'accepted', JSON.stringify(start));
  const full = { ...start, authority }, { host, effects } = hostFor(full);
  const whole = await read(full, host);
  assert.equal(whole.result.envelope.status, 'ready', JSON.stringify(whole));
  assert.deepEqual(whole.result.envelope.tuple, tuple06);
  assert.equal(whole.result.envelope.verification.physical_reads, 'none');
  const catalog = C.bindProtectedPayloadRequest(start.operation, req06('catalog'));
  const catOut = await read(full, host, catalog.request);
  assert.equal(catOut.result.envelope.status, 'catalog_only');
  assert.deepEqual(catOut.result.envelope.tuple, tuple06);
  const { asset_id, asset_version } = whole.result.envelope.asset;
  const single = C.bindProtectedPayloadRequest(start.operation, req06('exact_selection', { asset_id, asset_version, judgment_ids: ['j:0'] }));
  const one = await read(full, host, single.request);
  assert.equal(one.result.envelope.status, 'ready');
  const handle = one.result.envelope.content.expansion_handles[0];
  assert.ok(handle);
  assert.equal(handle.read_version, 'kdna.read/0.7.0-candidate');
  const expand = C.bindProtectedPayloadRequest(start.operation, req06('expand', handle.anchor.selection, handle));
  const expanded = await read(full, host, expand.request);
  assert.equal(expanded.result.envelope.status, 'ready', JSON.stringify(expanded));
  assert.deepEqual(expanded.result.envelope.tuple, tuple06);
  assert.equal(effects.sink, 4);
  C.disposeProtectedSectionOperation(start.operation);
});
test('browser retained section route enforces exact origin-to-request tuple equality across 0.5.0 and 0.6.0', async () => {
  const f05 = await fixture(), f06 = await fixture06(), { tuple06 } = f06;
  const req05Json = request('catalog');
  const req06Json = JSON.stringify({ request_id: 'request:06', tuple: tuple06, budget_bytes: 1000000, mode: 'catalog', selection: null, handle: null });
  const authority = C.createProtectedPayloadReadAuthorityJson(() => true);
  // 0.5.0 origin with 0.6.0 request -> protection_failed READ_UNSUPPORTED_VERSION
  const orig05 = await B.admitProtectedBrowser({ bytes: f05.bytes, plaintextPayload: f05.plaintext, observation }, { kind: 'local', clock: () => 1000 });
  const mismatch05 = await C.admitProtectedSectionBrowser(orig05.snapshot, C.admitProtectedPayloadRequestJson(req06Json).request, authority);
  assert.equal(mismatch05.status, 'protection_failed');
  assert.equal(mismatch05.diagnostic.code, 'READ_UNSUPPORTED_VERSION');
  // 0.6.0 origin with 0.5.0 request -> protection_failed READ_UNSUPPORTED_VERSION
  const orig06 = await B.admitProtectedBrowser({ bytes: f06.bytes, plaintextPayload: f06.plaintext, observation }, { kind: 'local', clock: () => 1000 });
  const mismatch06 = await C.admitProtectedSectionBrowser(orig06.snapshot, C.admitProtectedPayloadRequestJson(req05Json).request, authority);
  assert.equal(mismatch06.status, 'protection_failed');
  assert.equal(mismatch06.diagnostic.code, 'READ_UNSUPPORTED_VERSION');
  // Cross-tuple bindProtectedPayloadRequest rejects with READ_UNSUPPORTED_VERSION
  const start05 = await open();
  const bind06On05 = C.bindProtectedPayloadRequest(start05.operation, req06Json);
  assert.equal(bind06On05.channel, 'read_envelope');
  assert.equal(bind06On05.envelope.diagnostics[0].code, 'READ_UNSUPPORTED_VERSION');
  C.disposeProtectedSectionOperation(start05.operation);
  const orig06b = await B.admitProtectedBrowser({ bytes: f06.bytes, plaintextPayload: f06.plaintext, observation }, { kind: 'local', clock: () => 1000 });
  const start06 = await C.admitProtectedSectionBrowser(orig06b.snapshot, C.admitProtectedPayloadRequestJson(req06Json).request, authority);
  assert.equal(start06.status, 'accepted');
  const bind05On06 = C.bindProtectedPayloadRequest(start06.operation, req05Json);
  assert.equal(bind05On06.channel, 'read_envelope');
  assert.equal(bind05On06.envelope.diagnostics[0].code, 'READ_UNSUPPORTED_VERSION');
  C.disposeProtectedSectionOperation(start06.operation);
  // Mixed 0.6.0 tuple (0.6.0 container + 0.6.4 read) rejects as READ_MIXED_VERSION_TUPLE
  const mixed06 = { ...tuple06, read: tuple.read };
  const mixedAdmitted = C.admitProtectedPayloadRequestJson(JSON.stringify({ request_id: 'req:mixed06', tuple: mixed06, budget_bytes: 1000000, mode: 'catalog', selection: null, handle: null }));
  assert.equal(mixedAdmitted.envelope.diagnostics[0].code, 'READ_MIXED_VERSION_TUPLE');
});
test('protected browser exact_selection reduces non-selected closure peers behind expansion handles matching unprotected Read parity', async () => {
  const { projectModelView } = req('@aikdna/kdna-read');
  const a = asset();
  a.payload.actors = [{ id: 'actor:peer-test', kind: 'person', name: 'Synthetic Author' }];
  const j0 = a.payload.judgments[0], j1 = a.payload.judgments[1];
  j1.subject = { actor_ids: ['actor:peer-test'], statement: j1.subject.statement };
  j1.boundaries = { state: 'provided', value: [{ id: 'b-j1-peer', effect: 'limit', statement: 'Peer boundary preserved in reduced view.', declared_by: 'actor:peer-test', applies_to: { kind: 'judgments', judgment_refs: [j1.id] }, exception_refs: [] }] };
  a.payload.relationships = [{
    id: 'rel-qualify-j1', kind: { term: 'qualify' }, direction: 'directed',
    participants: [{ judgment_ref: j1.id, role: { term: 'qualifier' } }, { judgment_ref: j0.id, role: { term: 'qualified' } }],
    operator: { term: 'qualifies' }, effect: { term: 'limits_interpretation' },
    statement: 'j1 qualifies j0.',
  }];
  const source = F.encode(a, req), password = Buffer.from('synthetic-peer-parity');
  const produced = await core.protectSourceBytes(source, { kind: 'password', asset_uid: a.manifest.asset_uid,
    entitlement: { profile: 'password' }, slots: [{ slot: 'primary', kdf_profile: 'scrypt-sha256' }], checksums: true, signature: 'none' },
  { passwords: [{ slot: 'primary', password }] });
  assert.equal(produced.status, 'produced');
  const entries = require(path.join(coreDir, 'src/public-contract/container.js')).parseContainer(produced.bytes);
  const manifest = JSON.parse(Buffer.from(entries['kdna.json']));
  const envelope = require(path.join(coreDir, 'src/public-contract/protection-envelope-codec.js')).decodeEnvelope(entries['payload.kdnab']);
  const plaintext = crypto.decryptPassword(envelope, { kind: 'password', password, slotIndex: 0 }, manifest);
  const original = await B.admitProtectedBrowser({ bytes: produced.bytes, plaintextPayload: plaintext, observation }, { kind: 'local', clock: () => 1000 });
  assert.equal(original.status, 'accepted', JSON.stringify(original));
  const authority = C.createProtectedPayloadReadAuthorityJson(() => true);
  const admitted = C.admitProtectedPayloadRequestJson(request('exact_selection', { asset_id: a.manifest.asset_id, asset_version: a.manifest.version, judgment_ids: [j0.id] }));
  const start = await C.admitProtectedSectionBrowser(original.snapshot, admitted.request, authority);
  assert.equal(start.status, 'accepted', JSON.stringify(start));
  const full = { ...start, authority }, { host } = hostFor(full);
  const out = await read(full, host);
  assert.equal(out.result.envelope.status, 'ready', JSON.stringify(out));
  const peerDescriptor = out.result.envelope.content.asset_index.find(d => d.target.kind === 'judgment' && d.target.id === j1.id);
  assert.equal(peerDescriptor?.body_delivery, 'deferred', 'non-selected closure peer must be marked deferred for model-view reduction');
  assert.equal(typeof peerDescriptor?.handle_id, 'string');
  const body = projectModelView(out.result, { mode: 'exact_selection' });
  const reducedPeer = body.content.closure.find(e => e.role === 'judgment' && e.target.id === j1.id);
  assert.equal(reducedPeer?.state, 'reduced');
  assert.equal(reducedPeer.handle_id, peerDescriptor.handle_id);
  assert.equal(reducedPeer.value.boundaries.value[0].id, 'b-j1-peer');
  assert.equal(Object.hasOwn(reducedPeer.value, 'method'), false);
  const peerHandle = out.result.envelope.content.expansion_handles.find(h => h.handle_id === peerDescriptor.handle_id);
  assert.ok(peerHandle);
  const expReq = C.bindProtectedPayloadRequest(start.operation, request('expand', peerHandle.anchor.selection, peerHandle));
  const expOut = await read(full, host, expReq.request);
  assert.equal(expOut.result.envelope.status, 'ready', JSON.stringify(expOut));
  assert.ok(expOut.result.envelope.content.closure.some(e => e.role === 'judgment' && e.target.id === j1.id && e.value.method));
  C.disposeProtectedSectionOperation(start.operation);
});
