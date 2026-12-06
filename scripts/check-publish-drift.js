#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { publishableSourcePackages, publishedReleaseVersions } = require('./ecosystem-manifest');
const { historicalRootPackageReader } = require('./historical-root-package-evidence');

let failures = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  PASS: ${name}`);
    return true;
  }
  console.error(`  FAIL: ${name}${detail ? ' — ' + detail : ''}`);
  failures++;
  return false;
}

const REPOS_ROOT = path.resolve(__dirname, '..', '..');
const manifest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'ecosystem-manifest.json'), 'utf8'),
);
const releaseCoordinates = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'docs/release-coordinates.json'), 'utf8'),
);
const publishedVersions = publishedReleaseVersions(releaseCoordinates);
// Registry checks use the public release coordinates. Source and compatibility
// checks use the accepted manifest and its historical root package evidence.
const PACKAGES = publishableSourcePackages(manifest).map(({ component, packageRecord }) => {
  const componentRoot = component.local_path
    ? path.resolve(__dirname, '..', component.local_path)
    : null;
  return {
    repo: componentRoot
      ? path.relative(
          REPOS_ROOT,
          path.dirname(path.join(componentRoot, packageRecord.package_json)),
        )
      : null,
    component,
    packageRecord,
    pkg: packageRecord.npm_package,
    sourceVersion: packageRecord.version,
    publishedVersion:
      publishedVersions.get(packageRecord.npm_package) ??
      (packageRecord.published_version || packageRecord.version),
    candidate: packageRecord.release_status === 'candidate',
    hasReleaseCoordinate: publishedVersions.has(packageRecord.npm_package),
  };
});

console.log('── npm publish drift check\n');

let readHistoricalRootPackage;
for (const {
  repo,
  pkg,
  sourceVersion,
  publishedVersion,
  candidate,
  hasReleaseCoordinate,
  component,
  packageRecord,
} of PACKAGES) {
  const repoPath = repo ? path.join(REPOS_ROOT, repo) : null;
  const pkgJsonPath = repoPath ? path.join(repoPath, 'package.json') : null;

  let repoVersion = null;
  const historicalRoot = component.repository === 'aikdna/kdna' && component.local_path === '.';
  if (historicalRoot) {
    try {
      readHistoricalRootPackage ||= historicalRootPackageReader(path.resolve(__dirname, '..'));
      const sourcePackage = readHistoricalRootPackage(component, packageRecord);
      check(
        `${pkg}: historical root package name`,
        sourcePackage.name === packageRecord.package_name,
      );
      repoVersion = sourcePackage.version;
    } catch (error) {
      check(`${pkg}: historical root package evidence`, false, error.message);
      continue;
    }
  } else if (pkgJsonPath && fs.existsSync(pkgJsonPath)) {
    repoVersion = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).version;
  }

  if (candidate && !hasReleaseCoordinate) {
    console.log(
      `  NOTE: ${pkg} candidate source=${sourceVersion} incumbent=${publishedVersion}` +
        ' — the incumbent registry coordinate is audited by the release-health policy',
    );
  } else {
    let npmVersion;
    try {
      npmVersion = execFileSync(
        'npm',
        ['view', pkg, 'version', `--registry=${releaseCoordinates.registry}`],
        {
          encoding: 'utf8',
          timeout: 15000,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      ).trim();
    } catch {
      npmVersion = null;
    }

    if (!npmVersion) {
      check(`${pkg}: published on npm`, false, 'npm view returned nothing');
      continue;
    }

    check(
      `${pkg} release=${publishedVersion} npm=${npmVersion}`,
      npmVersion === publishedVersion,
      'registry latest must equal the published coordinate',
    );
  }
  if (repoVersion) {
    const expectedSourceVersion = historicalRoot || candidate ? sourceVersion : publishedVersion;
    check(
      `${pkg} ${historicalRoot ? 'historical-root' : 'repo'}=${repoVersion} expected=${expectedSourceVersion}`,
      repoVersion === expectedSourceVersion,
      'source package version differs from its recorded coordinate',
    );
  }

  // Pre-publish narrative gate: the in-package README and its Chinese mirror
  // must not advertise a different "latest" version than the one being
  // published. A stale "latest is X" claim misleads installers.
  if (!candidate && repoPath) {
    for (const readmeName of ['README.md', 'README.zh.md']) {
      const readmePath = path.join(repoPath, readmeName);
      if (!fs.existsSync(readmePath)) continue;
      const readmeText = fs.readFileSync(readmePath, 'utf8');
      const latestClaim = readmeText.match(
        /(?:registry\s+`?latest`?\s*(?:release)?\s*(?:is|为|是)?\s*`?|latest`?\s*(?:is|为|是)\s*`?)(\d+\.\d+\.\d+)/i,
      );
      if (latestClaim) {
        check(
          `${pkg} ${readmeName} latest-claim=${latestClaim[1]} release=${publishedVersion}`,
          latestClaim[1] === publishedVersion,
          `${readmeName} latest-version claim must equal the published coordinate`,
        );
      }
    }
  }
}

console.log(
  `\n${failures === 0 ? 'No drift — all packages aligned.' : `${failures} package(s) drifted.`}`,
);
process.exit(failures === 0 ? 0 : 1);
