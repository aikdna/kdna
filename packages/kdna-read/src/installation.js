'use strict';

const expected = require('./installation.generated.json');
const readMeta = require('./version.js');
const coreMeta = require('@aikdna/kdna-core/version');

function readNodePackageMeta() {
  if (typeof process !== 'object' || typeof process?.getBuiltinModule !== 'function') return null;
  try {
    const fs = process.getBuiltinModule('fs');
    const path = process.getBuiltinModule('path');
    const Module = process.getBuiltinModule('module');
    if (!fs || !path || !Module || typeof __filename !== 'string') return null;
    const readPkgPath = path.resolve(path.dirname(__filename), '..', 'package.json');
    const readPkg = JSON.parse(fs.readFileSync(readPkgPath, 'utf8'));
    const req = Module.createRequire(readPkgPath);
    const coreVersionPath = req.resolve('@aikdna/kdna-core/version');
    const corePkgPath = path.resolve(path.dirname(coreVersionPath), '..', '..', 'package.json');
    const corePkg = JSON.parse(fs.readFileSync(corePkgPath, 'utf8'));
    return { readPkg, corePkg };
  } catch {
    return null;
  }
}

// Browser-safe package metadata checks using scalar version modules so browser
// bundles never inline package.json dependency metadata strings.
function sameInstallation() {
  try {
    const okScalar =
      readMeta.name === '@aikdna/kdna-read' &&
      coreMeta.name === '@aikdna/kdna-core' &&
      readMeta.version === expected.read_version &&
      coreMeta.version === expected.core_version &&
      readMeta.peerCoreVersion === expected.core_version;
    if (!okScalar) return false;
    const disk = readNodePackageMeta();
    if (!disk) return true;
    return (
      disk.readPkg.name === '@aikdna/kdna-read' &&
      disk.corePkg.name === '@aikdna/kdna-core' &&
      disk.readPkg.version === expected.read_version &&
      disk.corePkg.version === expected.core_version &&
      disk.readPkg.peerDependencies?.['@aikdna/kdna-core'] === expected.core_version
    );
  } catch {
    return false;
  }
}

module.exports = { sameInstallation };
