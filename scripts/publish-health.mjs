#!/usr/bin/env node
/*
 * publish-health — the daily gate over the published npm surface.
 *
 * Contract: the published surfaces must agree with each other and with the
 * declared released coordinate in release-health-policy.json. The gate FAILS
 * when any of these published-surface checks breaks:
 *   1. npm `latest` differs from the declared released version;
 *   2. the canonical tag or a published, non-prerelease GitHub Release is
 *      missing;
 *   3. package.json at the tagged commit differs from the declared version;
 *   4. the registry `gitHead` does not bind to the tagged commit;
 *   5. SLSA provenance is missing.
 *
 * Reclassified as ADVISORY (2026-09-28, Owner decision D8 = option (2)): a live
 * `main` HEAD that leads the published surface is in-flight, unpublished source,
 * not a published-surface inconsistency. It is reported in the job summary as
 * `advisory: main ahead of published` and no longer fails the job. The advisory
 * stays visible in the table; it is never silently dropped.
 *
 * Rationale: the gate's contract is "the published surfaces agree with each
 * other". Source that has not been published is not part of the published
 * surface, so comparing it there conflates in-flight work with drift.
 * Cost: the FAILURE-level alert for "main has moved ahead of the published
 * surface" is gone — that condition now only warns, so a genuinely abandoned
 * in-flight coordinate no longer turns the cron red. Every published-surface
 * check above keeps failing, so real drift is still caught.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { compareSemver } = require('./ecosystem-manifest.js');

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policyPath = path.join(repoRoot, 'release-health-policy.json');
const releaseCoordinatesPath = path.join(repoRoot, 'docs', 'release-coordinates.json');
const stableSemver = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/u;
const gitCommitSha = /^[a-f0-9]{40}$/u;
const slsaPredicate = 'https://slsa.dev/provenance/v1';
const ARCHIVED_LEGACY_LIFECYCLE = 'archived-legacy-0.5';
// The exact advisory label that stands in for the retired
// `main/manifest version mismatch` failure. It is intentionally prefixed so a
// reader of the job summary can tell a warning from a failure.
const MAIN_AHEAD_ADVISORY = 'advisory: main ahead of published';

// The published coordinate stays strict `x.y.z`; the candidate source that
// has not passed registry acceptance may be a SemVer prerelease, so ordering
// it against the incumbent needs full SemVer precedence.
function assertCandidateVersion(entry) {
  if (entry.candidate_version === undefined) return;
  let order = null;
  try {
    order = compareSemver(entry.candidate_version, entry.version);
  } catch {
    order = null;
  }
  if (order === null || order <= 0) {
    throw new Error(`invalid candidate version for ${entry.npm_package}`);
  }
}

export function expectedMainVersion(entry) {
  return entry.candidate_version || entry.version;
}

export function canonicalTag(policy, version) {
  if (!stableSemver.test(version)) {
    throw new Error(`invalid stable version: ${version}`);
  }
  if (policy.type === 'natural') return version;
  if (policy.type === 'prefix' && typeof policy.value === 'string' && policy.value) {
    return `${policy.value}${version}`;
  }
  throw new Error('canonical_tag must be natural or a non-empty prefix');
}

export function validatePolicy(policy) {
  if (policy?.schema_version !== '2' || !Array.isArray(policy.packages)) {
    throw new Error('release-health policy must use schema_version 2 and a packages array');
  }

  const packageNames = new Set();
  const sourcePaths = new Set();
  for (const entry of policy.packages) {
    for (const field of [
      'label',
      'repository',
      'package_json',
      'npm_package',
      'version',
      'canonical_tag',
    ]) {
      if (!entry[field]) throw new Error(`release-health entry is missing ${field}`);
    }
    if (!stableSemver.test(entry.version)) {
      throw new Error(`invalid expected version for ${entry.npm_package}`);
    }
    assertCandidateVersion(entry);
    if (!/^aikdna\/[a-z0-9._-]+$/u.test(entry.repository)) {
      throw new Error(`invalid public repository coordinate: ${entry.repository}`);
    }
    if (entry.package_json.startsWith('/') || entry.package_json.split('/').includes('..')) {
      throw new Error(`package_json must stay inside its repository: ${entry.package_json}`);
    }
    if (packageNames.has(entry.npm_package)) {
      throw new Error(`duplicate npm package: ${entry.npm_package}`);
    }
    const sourceKey = `${entry.repository}:${entry.package_json}`;
    if (sourcePaths.has(sourceKey)) throw new Error(`duplicate package source: ${sourceKey}`);
    packageNames.add(entry.npm_package);
    sourcePaths.add(sourceKey);
    canonicalTag(entry.canonical_tag, '1.2.3');

    for (const [version, digest] of Object.entries(entry.legacy_release_tag_sha256 || {})) {
      if (!stableSemver.test(version) || !/^[a-f0-9]{64}$/u.test(digest)) {
        throw new Error(`invalid exact legacy release coordinate for ${entry.npm_package}`);
      }
    }
  }
  return policy;
}

export function candidateTags(entry, version) {
  return [canonicalTag(entry.canonical_tag, version)];
}

export function legacyTagDigest(entry, version) {
  return entry.legacy_release_tag_sha256?.[version] || null;
}

export function fetchHeaders(url) {
  const headers = {
    'User-Agent': 'aikdna-publish-health',
  };
  if (new URL(url).hostname === 'api.github.com') {
    headers.Accept = 'application/vnd.github+json';
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: fetchHeaders(url),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`request failed with HTTP ${response.status}`);
  return response.json();
}

function resolveTagCommit(repository, tag) {
  const output = execFileSync(
    'git',
    [
      'ls-remote',
      '--tags',
      `https://github.com/${repository}.git`,
      `refs/tags/${tag}`,
      `refs/tags/${tag}^{}`,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 },
  );
  const refs = new Map(
    output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(/\s+/u).reverse()),
  );
  return refs.get(`refs/tags/${tag}^{}`) || refs.get(`refs/tags/${tag}`) || null;
}

async function releaseExists(repository, tag) {
  const url = `https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`;
  const response = await fetch(url, {
    headers: fetchHeaders(url),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`release lookup failed with HTTP ${response.status}`);
  const release = await response.json();
  return release.draft === false && release.prerelease === false;
}

async function findLegacyRelease(entry, version) {
  const expectedDigest = legacyTagDigest(entry, version);
  if (!expectedDigest) return null;
  const releases = await fetchJson(
    `https://api.github.com/repos/${entry.repository}/releases?per_page=100`,
  );
  const release = releases.find(
    (candidate) =>
      candidate.draft === false &&
      candidate.prerelease === false &&
      typeof candidate.tag_name === 'string' &&
      candidate.tag_name.endsWith(version) &&
      createHash('sha256').update(candidate.tag_name).digest('hex') === expectedDigest,
  );
  if (!release) return null;
  const commit = resolveTagCommit(entry.repository, release.tag_name);
  return commit ? { tag: release.tag_name, commit, legacy: true } : null;
}

async function selectRelease(entry, version) {
  for (const tag of candidateTags(entry, version)) {
    const commit = resolveTagCommit(entry.repository, tag);
    if (commit && (await releaseExists(entry.repository, tag))) {
      return {
        tag,
        commit,
        legacy: tag !== canonicalTag(entry.canonical_tag, version),
      };
    }
  }
  return findLegacyRelease(entry, version);
}

export function indexReleaseCoordinates(releaseCoordinates) {
  const byPackage = new Map();
  for (const entry of releaseCoordinates?.packages || []) {
    if (!entry?.name) continue;
    byPackage.set(entry.name, {
      version: entry.version,
      repository: entry.repository,
      release_tag: entry.release_tag || null,
      source_commit: entry.source_commit || null,
      lifecycle: entry.lifecycle || null,
    });
  }
  for (const row of releaseCoordinates?.git_only || []) {
    if (!row?.mcp_package || !row?.mcp_version) continue;
    byPackage.set(row.mcp_package, {
      version: row.mcp_version,
      repository: row.name,
      release_tag: row.release_tag || null,
      source_commit: row.source_commit || null,
      lifecycle: row.lifecycle || null,
    });
  }
  return byPackage;
}

export function resolveTrackedEntry(entry, coordinate = null) {
  if (!coordinate) {
    return {
      ...entry,
      archivedPrivate: false,
      expectedCommit: null,
      expectedTag: null,
    };
  }
  if (!stableSemver.test(coordinate.version || '')) {
    throw new Error(`invalid published coordinate version for ${entry.npm_package}`);
  }
  if (coordinate.repository && coordinate.repository !== entry.repository) {
    throw new Error(
      `release coordinate repository mismatch for ${entry.npm_package}: ${coordinate.repository}`,
    );
  }
  const archivedPrivate = coordinate.lifecycle === ARCHIVED_LEGACY_LIFECYCLE;
  if (archivedPrivate) {
    if (!gitCommitSha.test(coordinate.source_commit || '')) {
      throw new Error(`archived coordinate missing source_commit for ${entry.npm_package}`);
    }
    if (typeof coordinate.release_tag !== 'string' || !coordinate.release_tag) {
      throw new Error(`archived coordinate missing release_tag for ${entry.npm_package}`);
    }
  }
  return {
    ...entry,
    version: coordinate.version,
    archivedPrivate,
    expectedCommit: coordinate.source_commit || null,
    expectedTag: coordinate.release_tag || null,
  };
}

// Archived legacy repositories are private and unreadable by anonymous GitHub
// fetches, so the daily gate still enforces the public npm registry surface:
// exact version, pinned gitHead source commit, and SLSA v1 provenance.
export function classifyArchivedPrivateSurface(surface) {
  const failures = [];
  if (surface.npmVersion !== surface.expectedVersion) {
    failures.push('manifest/npm version mismatch');
  }
  if (!surface.sourceBound) {
    failures.push('npm gitHead/source commit mismatch');
  }
  if (!surface.provenance) {
    failures.push('SLSA provenance missing');
  }
  return { failures, advisories: [] };
}

// Classify the observed surfaces into hard failures (published-surface
// inconsistencies) and advisories (in-flight main leading the published
// surface). Pure on purpose: the contract is testable without the network.
export function classifyReleaseSurface(surface) {
  const failures = [];
  const advisories = [];
  if (surface.npmVersion !== surface.expectedVersion) {
    failures.push('manifest/npm version mismatch');
  }
  if (surface.mainVersion !== surface.mainExpectedVersion) advisories.push(MAIN_AHEAD_ADVISORY);
  if (!surface.releasePresent) failures.push('release tag or published Release missing');
  if (surface.taggedSourceVersion && surface.taggedSourceVersion !== surface.expectedVersion) {
    failures.push('tag/manifest version mismatch');
  }
  if (!surface.sourceBound) failures.push('npm gitHead/tag commit mismatch');
  if (!surface.provenance) failures.push('SLSA provenance missing');
  return { failures, advisories };
}

async function auditPackage(entry, coordinate = null) {
  const tracked = resolveTrackedEntry(entry, coordinate);
  const registry = await fetchJson(
    `https://registry.npmjs.org/${encodeURIComponent(tracked.npm_package)}/latest`,
  );
  const npmVersion = registry.version;
  if (!stableSemver.test(npmVersion || '')) throw new Error('npm latest is not stable SemVer');
  const expectedVersion = tracked.version;
  const mainExpectedVersion = expectedMainVersion(tracked);
  const provenance =
    Boolean(registry.dist?.attestations?.url) &&
    registry.dist?.attestations?.provenance?.predicateType === slsaPredicate;

  if (tracked.archivedPrivate) {
    const sourceBound =
      Boolean(tracked.expectedCommit) && registry.gitHead === tracked.expectedCommit;
    const { failures, advisories } = classifyArchivedPrivateSurface({
      npmVersion,
      expectedVersion,
      sourceBound,
      provenance,
    });
    return {
      entry: tracked,
      expectedVersion,
      mainVersion: 'archived-private',
      npmVersion,
      release: {
        tag: tracked.expectedTag,
        commit: tracked.expectedCommit,
        legacy: false,
        archivedPrivate: true,
      },
      provenance,
      failures,
      advisories,
    };
  }

  const source = await fetchJson(
    `https://raw.githubusercontent.com/${tracked.repository}/main/${tracked.package_json}`,
  );
  const release = await selectRelease(tracked, expectedVersion);
  const taggedSource = release
    ? await fetchJson(
        `https://raw.githubusercontent.com/${tracked.repository}/${release.commit}/${tracked.package_json}`,
      )
    : null;
  const sourceBound =
    !registry.gitHead || !release ? Boolean(release) : registry.gitHead === release.commit;

  const { failures, advisories } = classifyReleaseSurface({
    npmVersion,
    expectedVersion,
    mainVersion: source.version,
    mainExpectedVersion,
    releasePresent: Boolean(release),
    taggedSourceVersion: taggedSource ? taggedSource.version : null,
    sourceBound,
    provenance,
  });

  return {
    entry: tracked,
    expectedVersion,
    mainVersion: source.version || null,
    npmVersion,
    release,
    provenance,
    failures,
    advisories,
  };
}

export async function run(
  policy = validatePolicy(JSON.parse(fs.readFileSync(policyPath, 'utf8'))),
  releaseCoordinates = JSON.parse(fs.readFileSync(releaseCoordinatesPath, 'utf8')),
) {
  const coordinatesByPackage = indexReleaseCoordinates(releaseCoordinates);
  const results = [];
  for (const entry of policy.packages) {
    try {
      results.push(await auditPackage(entry, coordinatesByPackage.get(entry.npm_package) || null));
    } catch (error) {
      results.push({
        entry,
        expectedVersion: coordinatesByPackage.get(entry.npm_package)?.version || entry.version,
        mainVersion: null,
        npmVersion: null,
        release: null,
        provenance: false,
        failures: [error.message],
        advisories: [],
      });
    }
  }

  console.log('## npm publish-health report\n');
  console.log('| package | expected | main | npm | release | provenance | status |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const result of results) {
    const release = result.release
      ? result.release.archivedPrivate
        ? `archived-private (${result.release.tag})`
        : result.release.legacy
          ? `historical release for ${result.expectedVersion}`
          : result.release.tag
      : '?';
    // Failures first, then the advisory, so a row that is both failing and
    // advisory shows the failure it is blocked on plus the visible warning.
    const status = [...result.failures, ...result.advisories].join('; ') || 'ok';
    console.log(
      `| ${result.entry.npm_package} | ${result.expectedVersion || '?'} | ${result.mainVersion || '?'} | ${result.npmVersion || '?'} | ${release} | ${result.provenance ? 'SLSA v1' : 'missing'} | ${status} |`,
    );
  }

  const failures = results.reduce((total, result) => total + result.failures.length, 0);
  const advisories = results.reduce((total, result) => total + result.advisories.length, 0);
  const redRows = results.filter((result) => result.failures.length).length;
  const advisoryRows = results.filter((result) => result.advisories.length).length;
  const legacy = results.filter((result) => result.release?.legacy).length;
  console.log(`\nFailures: ${failures}. Exact grandfathered legacy coordinates: ${legacy}.`);
  console.log(
    `Advisories: ${advisories}. Red rows: ${redRows}. Advisory rows: ${advisoryRows}. Tracked packages: ${results.length}.`,
  );
  return { results, failures, advisories, legacy };
}

// Entry guard. Both sides are compared through realpath so an invocation through
// a symlinked or aliased directory still RUNS the health check (and can never
// exit 0 silently, which is the failure mode this guard exists to prevent). An
// import is not the entry point and must not run the main function.
function entryGuardOutcome() {
  if (!process.argv[1]) return 'import';
  const selfPath = fileURLToPath(import.meta.url);
  let invokedReal = null;
  let selfReal = null;
  try {
    invokedReal = fs.realpathSync(process.argv[1]);
  } catch {
    invokedReal = null;
  }
  try {
    selfReal = fs.realpathSync(selfPath);
  } catch {
    selfReal = null;
  }
  if (invokedReal && selfReal && invokedReal === selfReal) return 'entry';
  if (path.resolve(process.argv[1]) === path.resolve(selfPath)) return 'unresolved-entry';
  return 'import';
}

const entryGuard = entryGuardOutcome();
if (entryGuard === 'unresolved-entry') {
  console.error(
    'KDNA_PUBLISH_HEALTH_ENTRY_GUARD_FAILED: refusing to run under an unresolved entry path',
  );
  process.exit(2);
}
if (entryGuard === 'entry') {
  const outcome = await run();
  process.exitCode = outcome.failures === 0 ? 0 : 1;
}
