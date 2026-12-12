import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { inspectKdna, InspectError, LIMITS, readZip } from '../docs/inspector/inspector-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreRequire = createRequire(path.join(ROOT, 'packages', 'kdna-core', 'package.json'));
const { Encoder } = coreRequire('cbor-x/index-no-eval');
const { encodeStoredBytes } = coreRequire(
  './src/public-contract/browser-native/container-writer-browser.js',
);
const metadataCodec = coreRequire('./src/public-contract/browser-native/section-metadata-codec.js');
const read = (rel) => new Uint8Array(fs.readFileSync(path.join(ROOT, rel)));
const SAMPLE = 'examples/native-team-update/team-update-1.0.0.kdna';

test('inspector parses the 0.6.0 native sample cleanly', async () => {
  const report = await inspectKdna(read(SAMPLE));
  assert.equal(report.summary.asset_id, 'asset:team-update-format');
  assert.equal(report.summary.format_version, '0.6.0');
  assert.equal(report.tuple.container, '0.6.0');
  assert.equal(report.tuple.payload_profile, 'kdna.payload.judgment');
  assert.deepEqual(
    report.catalog.map((c) => c.judgment_id),
    ['update:order', 'update:evidence', 'update:rationale'],
  );
  assert.equal(report.payload.status, 'plain');
  assert.equal(report.payload.encrypted, false);
  assert.ok(report.payload.members.some((m) => m.name === 'sections/pack-0.kdnab'));
  assert.ok(report.payload.tables.length > 0);
  assert.ok(report.payload.tables.every((t) => t.digest === 'ok'));
  assert.ok(report.notices.every((n) => n.level === 'info'));
});

test('inspector entry list agrees with an independent ZIP listing', async () => {
  const listing = spawnSync('unzip', ['-Z1', path.join(ROOT, SAMPLE)], { encoding: 'utf8' });
  if (listing.status !== 0) return; // unzip unavailable; structural tests above still apply
  const report = await inspectKdna(read(SAMPLE));
  assert.deepEqual(
    report.entries.map((e) => e.name).sort(),
    listing.stdout.split('\n').filter(Boolean).sort(),
  );
});

test('encrypted payload yields a clear notice, not a crash', async () => {
  const report = await inspectKdna(read('fixtures/test_protected_entry.kdna'));
  assert.equal(report.payload.status, 'encrypted');
  assert.equal(report.encryption.profile, 'kdna.encryption.password');
  const warn = report.notices.find((n) => n.level === 'warn');
  assert.match(warn.text, /encrypted \/ password-protected/);
  assert.match(warn.text, /cannot be read here/);
});

test('inspector fails closed on non-containers and tampered tables', async () => {
  await assert.rejects(
    inspectKdna(new Uint8Array([1, 2, 3])),
    (e) => e instanceof InspectError && e.code === 'KDNA_NOT_A_CONTAINER',
  );
  const bytes = read(SAMPLE);
  const tampered = bytes.slice();
  // Flip a byte inside the stored pack-1 member (the end of the archive body).
  const marker = Buffer.from('sections/pack-1.kdnab');
  const at = Buffer.from(tampered).lastIndexOf(
    marker,
    Buffer.from(tampered).indexOf(Buffer.from('PK\x01\x02')),
  );
  tampered[at + marker.length + 40] ^= 0xff;
  const report = await inspectKdna(tampered);
  assert.ok(report.notices.some((n) => n.level === 'error'));
  assert.equal(LIMITS.maxContainerBytes, 25 * 1024 * 1024);
  assert.equal(LIMITS.maxEntries, 128);
  assert.equal(LIMITS.maxEntryBytes, 8 * 1024 * 1024);
  assert.equal(LIMITS.maxTotalBytes, 12 * 1024 * 1024);
  assert.equal(LIMITS.maxRatio, 100);
});

test('generated page is fresh, offline, account-free and syntactically valid', () => {
  const check = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'check-asset-inspector.mjs')],
    { encoding: 'utf8' },
  );
  assert.equal(check.status, 0, check.stderr);
  const html = fs.readFileSync(path.join(ROOT, 'docs', 'inspector', 'index.html'), 'utf8');
  assert.ok(!html.includes('__KDNA_'));
  assert.ok(!/web-client/i.test(html));
  assert.ok(!/https?:\/\//i.test(html), 'page must carry no external links');
  assert.ok(
    !/\b(sign[ -]?in|log[ -]?in|sign[ -]?up|account)\b/i.test(
      html.replace(/no account is needed/, ''),
    ),
  );
  assert.ok(!/<script[^>]+src=/i.test(html));
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kdna-insp-')), 'page.mjs');
  fs.writeFileSync(tmp, script);
  const syntax = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('inspector handles plain, metadataCodec, JSON-string, and CBOR-encoded representation_metadata safely', async () => {
  const entries = await readZip(read(SAMPLE));
  const baseManifest = JSON.parse(
    new TextDecoder().decode(entries.find((e) => e.name === 'kdna.json').data),
  );
  const encodedRep = baseManifest.representation_metadata;
  const decodedRep = metadataCodec.decode(encodedRep);
  const cborEncoder = new Encoder({
    useRecords: false,
    mapsAsObjects: true,
    structuredClone: false,
  });
  const cborBytes = new Uint8Array(cborEncoder.encode(encodedRep));
  const cborBase64 = Buffer.from(cborBytes).toString('base64');

  const repackWithRep = (repValue) => {
    const manifest = { ...baseManifest, representation_metadata: repValue };
    const members = entries.map((e) => ({
      name: e.name,
      type: 'file',
      mode: 0o100644,
      bytes: e.name === 'kdna.json' ? Buffer.from(JSON.stringify(manifest)) : e.data,
    }));
    return encodeStoredBytes(members);
  };

  for (const [label, repValue] of [
    ['decoded plain object (without codec)', decodedRep],
    ['metadataCodec (node-order-index/1)', encodedRep],
    ['JSON stringified metadata', JSON.stringify(encodedRep)],
    ['CBOR base64 string', cborBase64],
    ['CBOR byte array', [...cborBytes]],
    ['CBOR wrapper object', { codec: 'cbor', data: cborBase64 }],
  ]) {
    const report = await inspectKdna(repackWithRep(repValue));
    assert.equal(report.tuple?.container, '0.6.0', `${label}: tuple missing`);
    assert.equal(
      report.tuple?.payload_profile,
      'kdna.payload.judgment',
      `${label}: payload_profile missing`,
    );
    assert.deepEqual(
      report.catalog.map((c) => c.judgment_id),
      ['update:order', 'update:evidence', 'update:rationale'],
      `${label}: catalog mismatch`,
    );
    assert.ok(
      report.notices.every((n) => n.level === 'info'),
      `${label}: unexpected warning`,
    );
  }

  const corruptReport = await inspectKdna(repackWithRep('not-valid-json-or-cbor!!!'));
  assert.equal(corruptReport.tuple, null);
  assert.deepEqual(corruptReport.catalog, []);
  assert.ok(
    corruptReport.notices.some(
      (n) => n.level === 'warn' && /representation_metadata could not be decoded/.test(n.text),
    ),
    'unparseable representation_metadata must emit a warning notice rather than fail silently',
  );
});

test('P1-5: inspector rejects forged tiny size header with oversized raw deflate ZIP bomb', async () => {
  // Construct a ZIP whose central directory & local header claim size = 64
  // while the raw deflate stream expands to 16 MiB (exceeding both declared size and maxEntryBytes).
  const bombPlain = Buffer.alloc(16 * 1024 * 1024, 0x41);
  const bombDeflated = zlib.deflateRawSync(bombPlain);
  const forgedSize = 64;
  const mimeBytes = Buffer.from('application/vnd.kdna.asset', 'utf8');

  function makeEntry(name, method, rawData, declaredSize) {
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(rawData) >>> 0;
    return { nameBytes, method, rawData, declaredSize, crc };
  }

  const specs = [
    makeEntry('mimetype', 0, mimeBytes, mimeBytes.length),
    makeEntry('kdna.json', 8, bombDeflated, forgedSize),
  ];

  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const s of specs) {
    const local = Buffer.alloc(30 + s.nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(s.method, 8);
    local.writeUInt32LE(s.crc, 14);
    local.writeUInt32LE(s.rawData.length, 18);
    local.writeUInt32LE(s.declaredSize, 22);
    local.writeUInt16LE(s.nameBytes.length, 26);
    s.nameBytes.copy(local, 30);
    locals.push(local, s.rawData);

    const central = Buffer.alloc(46 + s.nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(s.method, 10);
    central.writeUInt32LE(s.crc, 16);
    central.writeUInt32LE(s.rawData.length, 20);
    central.writeUInt32LE(s.declaredSize, 24);
    central.writeUInt16LE(s.nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    s.nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length + s.rawData.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  const bombZip = new Uint8Array(Buffer.concat([...locals, cd, eocd]));

  await assert.rejects(
    readZip(bombZip),
    (e) => e instanceof InspectError && e.code === 'KDNA_TOO_LARGE',
  );
  await assert.rejects(
    inspectKdna(bombZip),
    (e) => e instanceof InspectError && e.code === 'KDNA_TOO_LARGE',
  );
});
