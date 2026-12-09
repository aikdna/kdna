#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

import {
  candidateTags,
  canonicalTag,
  classifyArchivedPrivateSurface,
  classifyReleaseSurface,
  expectedMainVersion,
  fetchHeaders,
  indexReleaseCoordinates,
  legacyTagDigest,
  resolveTrackedEntry,
  validatePolicy,
} from './publish-health.mjs';

const require = createRequire(import.meta.url);
const { candidateIncumbentPackages, currentPublishedPackages } = require('./ecosystem-manifest.js');

const policy = JSON.parse(
  fs.readFileSync(new URL('../release-health-policy.json', import.meta.url), 'utf8'),
);
const ecosystemManifest = JSON.parse(
  fs.readFileSync(new URL('../ecosystem-manifest.json', import.meta.url), 'utf8'),
);
const releaseCoordinates = JSON.parse(
  fs.readFileSync(new URL('../docs/release-coordinates.json', import.meta.url), 'utf8'),
);

test('release-health policy is complete, unique, and structurally valid', () => {
  assert.equal(validatePolicy(policy), policy);
  assert.equal(policy.packages.length, 8);
  assert.deepEqual(
    new Set(policy.packages.map((entry) => entry.npm_package)),
    new Set([
      '@aikdna/kdna-cli',
      '@aikdna/kdna-mcp-server',
      '@aikdna/kdna-studio-cli',
      '@aikdna/kdna-studio-core',
      '@aikdna/kdna-core',
      '@aikdna/kdna-read',
      '@aikdna/kdna-conformance',
      '@aikdna/kdna',
    ]),
  );
  assert.throws(
    () => validatePolicy({ ...policy, packages: [{ ...policy.packages[0], version: 'latest' }] }),
    /invalid expected version/u,
  );
});

test('release-health policy is an exact projection of current public package records', () => {
  const manifestRecords = [
    ...currentPublishedPackages(ecosystemManifest),
    ...candidateIncumbentPackages(ecosystemManifest),
  ];
  const expected = new Map(
    manifestRecords.map(({ component, packageRecord, candidateVersion }) => [
      packageRecord.npm_package,
      {
        repository: component.repository,
        package_json: packageRecord.package_json,
        version: packageRecord.version,
        ...(candidateVersion ? { candidate_version: candidateVersion } : {}),
      },
    ]),
  );
  assert.deepEqual(
    new Set(policy.packages.map((entry) => entry.npm_package)),
    new Set(expected.keys()),
  );
  for (const entry of policy.packages) {
    assert.deepEqual(
      {
        repository: entry.repository,
        package_json: entry.package_json,
        version: entry.version,
        ...(entry.candidate_version ? { candidate_version: entry.candidate_version } : {}),
      },
      expected.get(entry.npm_package),
    );
  }
});

test('maintained compatibility health monitors the exact published source', () => {
  const compat = policy.packages.find((entry) => entry.npm_package === '@aikdna/kdna');
  assert.equal(compat.version, '0.14.0');
  assert.equal(expectedMainVersion(compat), '0.14.0');
  assert.equal(compat.candidate_version, undefined);
});

test('a live main that leads the published surface is advisory, not a failure', () => {
  const aligned = {
    npmVersion: '1.0.0',
    expectedVersion: '1.0.0',
    mainVersion: '1.0.0',
    mainExpectedVersion: '1.0.0',
    releasePresent: true,
    taggedSourceVersion: '1.0.0',
    sourceBound: true,
    provenance: true,
  };
  assert.deepEqual(classifyReleaseSurface(aligned), { failures: [], advisories: [] });

  // Owner decision D8 (option 2): unpublished in-flight main is a warning.
  assert.deepEqual(classifyReleaseSurface({ ...aligned, mainVersion: '2.0.0-rc.1' }), {
    failures: [],
    advisories: ['advisory: main ahead of published'],
  });

  // Every published-surface check still fails, independently of main.
  const drifted = {
    ...aligned,
    npmVersion: '0.9.0',
    releasePresent: false,
    taggedSourceVersion: '0.9.0',
    sourceBound: false,
    provenance: false,
  };
  const publishedSurfaceFailures = [
    'manifest/npm version mismatch',
    'release tag or published Release missing',
    'tag/manifest version mismatch',
    'npm gitHead/tag commit mismatch',
    'SLSA provenance missing',
  ];
  assert.deepEqual(classifyReleaseSurface(drifted), {
    failures: publishedSurfaceFailures,
    advisories: [],
  });

  // A row kept red by a published-surface failure still shows the advisory.
  assert.deepEqual(classifyReleaseSurface({ ...drifted, mainVersion: '2.0.0-rc.1' }), {
    failures: publishedSurfaceFailures,
    advisories: ['advisory: main ahead of published'],
  });
});

test('candidate health requires a SemVer version newer than its incumbent', () => {
  const compat = policy.packages.find((entry) => entry.npm_package === '@aikdna/kdna');
  const candidate = { ...compat, version: '0.13.1', candidate_version: '0.13.2' };
  assert.equal(validatePolicy({ ...policy, packages: [candidate] }).packages[0], candidate);
  assert.equal(expectedMainVersion(candidate), '0.13.2');
  // An unpublished prerelease candidate is a legal source coordinate above a
  // published incumbent; it is not a stable `x.y.z` value.
  const prerelease = { ...candidate, candidate_version: '0.13.2-rc.1' };
  assert.equal(validatePolicy({ ...policy, packages: [prerelease] }).packages[0], prerelease);
  assert.equal(expectedMainVersion(prerelease), '0.13.2-rc.1');
  assert.throws(
    () => validatePolicy({ ...policy, packages: [{ ...candidate, candidate_version: '0.13.1' }] }),
    /invalid candidate version/u,
  );
  assert.throws(
    () => validatePolicy({ ...policy, packages: [{ ...candidate, candidate_version: '0.13.0' }] }),
    /invalid candidate version/u,
  );
  assert.throws(
    () =>
      validatePolicy({ ...policy, packages: [{ ...candidate, candidate_version: '0.13.1-rc.1' }] }),
    /invalid candidate version/u,
  );
  assert.throws(
    () => validatePolicy({ ...policy, packages: [{ ...candidate, candidate_version: 'latest' }] }),
    /invalid candidate version/u,
  );
});

test('natural and prefixed canonical tags are exact', () => {
  assert.equal(canonicalTag({ type: 'natural' }, '1.2.3'), '1.2.3');
  assert.equal(canonicalTag({ type: 'prefix', value: 'eval/' }, '1.2.3'), 'eval/1.2.3');
  assert.throws(() => canonicalTag({ type: 'natural' }, 'v1.2.3'));
  assert.throws(() => canonicalTag({ type: 'prefix', value: '' }, '1.2.3'));
});

test('all packages use only their canonical coordinate', () => {
  for (const entry of policy.packages) {
    assert.deepEqual(candidateTags(entry, '9.8.7'), [canonicalTag(entry.canonical_tag, '9.8.7')]);
  }
});

test('GitHub credentials are never sent to registry or source hosts', () => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'test-only-placeholder';
  try {
    assert.equal(fetchHeaders('https://registry.npmjs.org/a/latest').Authorization, undefined);
    assert.equal(
      fetchHeaders('https://raw.githubusercontent.com/a/b/main/package.json').Authorization,
      undefined,
    );
    assert.equal(
      fetchHeaders('https://api.github.com/repos/a/b/releases/tags/1.0.0').Authorization,
      'Bearer test-only-placeholder',
    );
  } finally {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  }
});

test('release coordinates overlay live versions and identify archived-private packages', () => {
  const coordinates = indexReleaseCoordinates(releaseCoordinates);
  const coreEntry = policy.packages.find((entry) => entry.npm_package === '@aikdna/kdna-core');
  const resolvedCore = resolveTrackedEntry(coreEntry, coordinates.get('@aikdna/kdna-core'));
  assert.equal(resolvedCore.version, coordinates.get('@aikdna/kdna-core').version);
  assert.equal(resolvedCore.archivedPrivate, false);

  const mcpEntry = policy.packages.find((entry) => entry.npm_package === '@aikdna/kdna-mcp-server');
  const resolvedMcp = resolveTrackedEntry(mcpEntry, coordinates.get('@aikdna/kdna-mcp-server'));
  assert.equal(resolvedMcp.version, coordinates.get('@aikdna/kdna-mcp-server').version);
  assert.equal(resolvedMcp.archivedPrivate, false);

  for (const pkgName of ['@aikdna/kdna-studio-core', '@aikdna/kdna-studio-cli']) {
    const studioEntry = policy.packages.find((entry) => entry.npm_package === pkgName);
    const resolved = resolveTrackedEntry(studioEntry, coordinates.get(pkgName));
    assert.equal(resolved.archivedPrivate, true);
    assert.match(resolved.expectedCommit, /^[a-f0-9]{40}$/u);
    assert.ok(resolved.expectedTag);
  }

  assert.throws(
    () =>
      resolveTrackedEntry(coreEntry, {
        ...coordinates.get('@aikdna/kdna-core'),
        repository: 'aikdna/other-repo',
      }),
    /repository mismatch/u,
  );
  assert.throws(
    () =>
      resolveTrackedEntry(coreEntry, {
        version: '4.1.0',
        repository: 'aikdna/kdna',
        lifecycle: 'archived-legacy-0.5',
        source_commit: null,
        release_tag: '4.1.0',
      }),
    /missing source_commit/u,
  );
});

test('archived-private packages fail closed on npm version, gitHead, or provenance drift', () => {
  const aligned = {
    npmVersion: '4.1.0',
    expectedVersion: '4.1.0',
    sourceBound: true,
    provenance: true,
  };
  assert.deepEqual(classifyArchivedPrivateSurface(aligned), { failures: [], advisories: [] });
  assert.deepEqual(
    classifyArchivedPrivateSurface({
      npmVersion: '4.0.0',
      expectedVersion: '4.1.0',
      sourceBound: false,
      provenance: false,
    }),
    {
      failures: [
        'manifest/npm version mismatch',
        'npm gitHead/source commit mismatch',
        'SLSA provenance missing',
      ],
      advisories: [],
    },
  );
});

test('publish-health-cron excludes archived-private checkouts and keeps active public siblings', () => {
  const workflow = fs.readFileSync(
    new URL('../.github/workflows/publish-health-cron.yml', import.meta.url),
    'utf8',
  );
  for (const archivedRepo of [
    'aikdna/kdna-studio-core',
    'aikdna/kdna-studio-cli',
    'aikdna/kdna-core-swift',
    'aikdna/kdna-app-shared',
    'aikdna/kdna-studio-swift',
  ]) {
    assert.ok(!workflow.includes(archivedRepo), `unexpected archived checkout ${archivedRepo}`);
  }
  for (const publicRepo of [
    'aikdna/kdna-cli',
    'aikdna/kdna-assets',
    'aikdna/kdna-skills',
    'aikdna/kdna-reader-releases',
  ]) {
    assert.ok(workflow.includes(publicRepo), `missing active public checkout ${publicRepo}`);
  }
  assert.match(
    workflow,
    /node scripts\/ecosystem-version-lock\.js --strict --historical-root-package-inputs/u,
  );
});
