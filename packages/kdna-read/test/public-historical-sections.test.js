'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runtime } = require('../../../conformance/public-contract/test/bytes-fixtures.cjs');

const { req, coreDir } = runtime(process.env.KDNA_PUBLIC_RUNTIME ?? path.resolve(__dirname, '../../..'));
const tuple = require(path.join(coreDir, 'src/public-contract/sections/contract.json')).module.versionTuple;
const identity = { asset_id: 'asset:team-update-format', asset_version: '1.0.0' };
const replacement = { asset: { asset_id: 'asset:other-edition', asset_version: '2.0.0', judgment_version: '2.0.0' }, judgment_id: 'update:new-order' };
const clock = () => 1000;
const signaturePolicy = { requireSignature: false, expectedPublicKeyHex: null };

function fixture(name, hash) {
  const bytes = readFileSync(path.join(__dirname, 'fixtures/historical-sections', name));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
  return bytes;
}

function request(mode, id) {
  return {
    request_id: `historical:${id ?? mode}`, tuple, mode, budget_bytes: 1000000,
    selection: id ? { ...identity, judgment_ids: [id] } : null, handle: null,
  };
}

async function checkHistoricalReads(read) {
  const catalog = await read(request('catalog'));
  assert.equal(catalog.status, 'catalog_only');
  const row = catalog.content.catalog.find(item => item.judgment_id === 'update:order');
  assert.deepEqual(row.lifecycle.superseded_by, [replacement]);

  const historical = await read(request('exact_selection', 'update:order'));
  assert.equal(historical.status, 'ready', JSON.stringify(historical));
  assert.deepEqual(historical.content.selected.judgment_ids, ['update:order']);
  const judgment = historical.content.closure.find(item => item.role === 'judgment' && item.target.id === 'update:order');
  assert.deepEqual(judgment.value.lifecycle.superseded_by, [replacement]);
  assert.ok(!historical.content.closure.some(item => item.target.id === replacement.judgment_id));

  const required = await read(request('exact_selection', 'update:evidence'));
  assert.equal(required.status, 'rejected');
  assert.equal(required.diagnostics[0].code, 'READ_UNRESOLVED_EXTERNAL');
  assert.equal(required.content, null);
}

test('retained Read accepts immutable published sections and preserves mandatory dependency refusal', async () => {
  const bytes = fixture('historic.kdna', 'c606d3ed332db5856ab8ee0eb14613002d0aac893627d6436e94758a3c39e3fc');
  const sections = req('@aikdna/kdna-core/sections-node');
  const source = req('@aikdna/kdna-core/sections-bytes-node');
  const retained = req('@aikdna/kdna-core/retained-sections-node');
  const read = req('@aikdna/kdna-read/retained-sections-node');
  const admitted = await source.admitSectionBytesNode(bytes, sections.admitSectionRequest(request('whole_asset')),
    source.createNativeSectionByteReadAuthority(() => true));
  assert.equal(admitted.status, 'accepted', JSON.stringify(admitted));
  const authority = retained.createRetainedSectionReadAuthority(() => true);
  const host = read.createTrustedHostReadProvider({
    observe({ request: current, preparation }) {
      return {
        host_id: 'host:history', host_epoch: 'epoch:1', decision_id: 'decision:history',
        operation_id: preparation.intent.operation_id, request_id: current.request_id,
        request_digest: preparation.request_digest, origin: preparation.origin,
        intent_digest: preparation.intent_digest, asset: preparation.asset, tuple: preparation.tuple,
        scope: [...new Set([...preparation.intent.projection_node_ids, ...preparation.intent.descriptor_node_ids,
          ...preparation.intent.issuable_handle_scopes.flatMap(target => target.scope)])].sort(),
        issued_at: 900, expires_at: 2000, current_ms: clock(), decision: 'allow', policy_id: 'policy:history',
      };
    },
    deliver: () => true,
  });
  await checkHistoricalReads(async candidate => {
    const normalized = retained.admitRetainedSectionRequest(candidate);
    assert.equal(normalized.status, 'admitted_request');
    const prepared = await retained.prepareRetainedSectionRead(admitted.snapshot, normalized.request, authority);
    assert.equal(prepared.status, 'prepared', JSON.stringify(prepared));
    return (await read.readRetainedSection(prepared.prepared, host)).envelope;
  });
});

test('protected Read of immutable published sections checks authorization and mandatory dependencies', async t => {
  const bytes = fixture('historic-locked.kdna', '87452a07a1ad5bfe673a56d13f4ff9211ca4d3ff0a8646b386001c84cfb9a810');
  const core = req('@aikdna/kdna-core/protected-sections-node');
  const read = req('@aikdna/kdna-read/protected-sections-node');
  const approval = core.createProtectedPayloadReadAuthority(() => true);
  const open = password => core.admitProtectedSectionNode(bytes, core.admitProtectedPayloadRequest(request('whole_asset')).request, approval,
    { credential: { kind: 'password', password: Buffer.from(password) }, signaturePolicy }, { kind: 'local', clock });
  const wrong = await open('fixture control with an incorrect phrase');
  assert.equal(wrong.status, 'protection_failed');
  assert.equal(wrong.diagnostic.code, 'PROTECTION_AUTHENTICATION_FAILED');
  const admitted = await open('synthetic record only');
  assert.equal(admitted.status, 'accepted', JSON.stringify(admitted));
  t.after(() => core.disposeProtectedSectionOperation(admitted.operation));
  const host = read.createTrustedProtectedPayloadHost({
    observe({ request: current, binding, projection_scope }) {
      return {
        host_id: 'host:history', host_epoch: 'epoch:1', decision_id: 'decision:history',
        request_id: current.request_id, snapshot_id: binding.snapshot_id, A: binding.A, C: binding.C, E: binding.E,
        scope: projection_scope, operation_id: binding.operation_id, capture_id: binding.capture_id,
        request_digest: binding.request_digest, read_intent_digest: binding.read_intent_digest,
        asset: binding.asset, tuple: binding.tuple, issued_at: 900, expires_at: 2000,
        current_ms: clock(), decision: 'allow', policy_id: 'policy:history',
      };
    },
    deliver: () => true,
  });
  await checkHistoricalReads(async candidate => {
    const bound = core.bindProtectedPayloadRequest(admitted.operation, candidate);
    assert.equal(bound.channel, 'admitted_request');
    const outcome = await read.readProtectedSectionNode(admitted.operation, bound.request, approval, host);
    assert.equal(outcome.status, 'read_result', JSON.stringify(outcome));
    return outcome.result.envelope;
  });
});
