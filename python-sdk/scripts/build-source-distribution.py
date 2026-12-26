#!/usr/bin/env python3
"""Build the pure-Python stdlib distribution without registry access."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent


def safe_member(name):
    value = PurePosixPath(name)
    if value.is_absolute() or ".." in value.parts or "\\" in name:
        raise ValueError("Unsafe distribution member")
    return value


def build(output):
    spec = importlib.util.spec_from_file_location("kdna_source_backend", ROOT / "build_support/backend.py")
    backend = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(backend)

    project = backend.PROJECT
    binding = json.loads((ROOT / "kdna/public-contract-binding.json").read_text(encoding="utf-8"))
    if project["name"] != "aikdna":
        raise ValueError("Unexpected package name")
    if binding["implementation"] != {"name": project["name"], "version": project["version"]}:
        raise ValueError("Python source binding differs from package metadata")
    if project["dependencies"] != []:
        raise ValueError("The SDK must remain standard-library only")
    output = Path(output).absolute()
    output.mkdir(parents=True, exist_ok=False)

    version = project["version"]
    requires_python = project["requires-python"]
    artifacts = []
    for filename in [backend.build_wheel(str(output)), backend.build_sdist(str(output))]:
        artifact = output / filename
        if filename.endswith(".whl"):
            with zipfile.ZipFile(artifact) as archive:
                names = archive.namelist()
                for member in archive.infolist():
                    safe_member(member.filename)
                    if member.is_dir() or (member.external_attr >> 16) & 0o170000 != 0o100000:
                        raise ValueError("Wheel contains a non-regular member")
                metadata = archive.read(f"aikdna-{version}.dist-info/METADATA").decode("utf-8")
        else:
            with tarfile.open(artifact, "r:gz") as archive:
                members = archive.getmembers()
                names = [member.name for member in members]
                for member in members:
                    safe_member(member.name)
                    if not member.isfile():
                        raise ValueError("Source archive contains a non-regular member")
                metadata = archive.extractfile(f"aikdna-{version}/PKG-INFO").read().decode("utf-8")
        if any("retired" in safe_member(name).parts or "__pycache__" in safe_member(name).parts for name in names):
            raise ValueError("Retired source or local cache entered the distribution")
        if len(names) != len(set(names)):
            raise ValueError("Duplicate distribution member")
        header_lines = metadata.split("\n\n", 1)[0].splitlines()
        for line in [
            "Name: aikdna",
            f"Version: {version}",
            f"Requires-Python: {requires_python}",
            "License-Expression: Apache-2.0",
            "Provides-Extra: crypto",
            'Requires-Dist: cryptography>=42.0; extra == "crypto"',
            'Requires-Dist: argon2-cffi>=23.1; extra == "crypto"',
        ]:
            if line not in header_lines:
                raise ValueError(f"Distribution metadata differs from the source candidate (missing {line!r})")
        for line in header_lines:
            if line.startswith("Requires-Dist:") and '; extra == "' not in line:
                raise ValueError(f"Unexpected unconditional runtime dependency: {line}")
        artifacts.append({"file": filename, "bytes": artifact.stat().st_size,
                          "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest(), "members": len(names)})
    report = {"format": "kdna.python-source-artifacts/1", "name": project["name"], "version": version,
              "tuple": binding["tuple"], "artifacts": artifacts,
              "scope": "Pure-Python stdlib SDK for Container 0.6.0 (RFC-0024 Tier-0/Tier-1) and Container 0.2.0."}
    (output / "source-artifacts.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="New output directory; an existing path is refused")
    print(json.dumps(build(parser.parse_args().output), indent=2))
