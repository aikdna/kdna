# KDNA Python SDK (`aikdna` 0.9.1)

Pure-Python standard-library implementation supporting **Native Container `0.6.0`** (`sections/pack-*.kdnab` + **RFC-0024** Tier-0 and Tier-1 `strict-cbor-frames-compressed/1`) as well as the historical **Container `0.2.0`** Core and Read contract.

- **Zero third-party dependencies** (Python `>=3.10` standard library only: `zlib`, `hashlib`, `struct`, `json`, `os`, `stat`, `pathlib`)
- **Cross-platform** (Windows, Linux, macOS)
- **Fail-closed security bounds**: symlink refusal, `16 MiB` per-entry / per-frame decoded cap (`24 MiB` for protected `payload.kdnab`), `24 MiB` aggregate decoded cap, `100:1` max compression ratio, strict streaming raw-DEFLATE inflate, pre-CBOR SHA-256 verification, strict bounded RFC 8949 CBOR decoding, fail-closed rejection of unknown or unvalidated `critical: true` extensions (`READ_UNSUPPORTED_CRITICAL`), offline pure-Python RFC 8032 Ed25519 verification of `signature.kdsig` (`kdsig.ed25519` `0.1.0`) on both `0.6.0` and `0.2.0` containers, and explicit allowlist PEP 517 packaging

## Native Container `0.6.0` & RFC-0024 Quick Start

```python
from kdna import (
    KdnaError,
    inspect_asset,
    read_overview,
    read_catalog,
    read_selection,
)

# 1. Inspect container metadata, encoding, protection status, and digests
info = inspect_asset("asset.kdna")
print(info["format_version"], info["encoding"], info["judgment_count"], info["ir_digest"])

# 2. Read structured overview (worldview, boundaries, misuse, relationships summary)
overview = read_overview("asset.kdna")

# 3. Read full topic & judgment catalog
catalog = read_catalog("asset.kdna")

# 4. Selective read with deterministic support / qualify / conflict closure brakes
selection = read_selection("asset.kdna", ["judgment:example"])
print("selected:", selection["selected_judgment_ids"])
print("mandatory brakes:", selection["brake_judgment_ids"])
```

### Exported Native API (`kdna`)

- `inspect_asset(path, *, require_signature=False, expected_public_key=None, verify_ir=True)` -> returns container metadata (`format_version`, `asset_id`, `asset_uid`, `asset_version`, `judgment_version`, `layout`, `encoding`, `protected`, `judgment_count`, `ir_digest`, `ir_digest_claim`, `ir_digest_verified`, `min_loader_version`, `pack_count`, `compressed_frames`, `compression_summary`, `has_checksums`, `has_signature`, `signature_status`, `signature_verification`, `tuple`, `digests` with `A`/`C`/`E`). When `verify_ir=True` (default), reconstructs the Canonical IR and verifies JCS SHA-256 against `ir_digest_claim` fail-closed. Protected `0.6.0` assets are inspected safely with `protected=True` without touching encrypted payloads.
- `read_overview(path, *, require_signature=False, expected_public_key=None, verify_ir=False)` -> returns structured overview (`asset`, `highest_question`, `topics`, `sections`, `judgment_count`, `worldview`, `value_order`, `boundaries`, `misuse`, `relationships_summary`, `ir_digest`, `ir_digest_claim`, `ir_digest_verified`). On `0.6.0`, `ir_digest` is `None` (`ir_digest_verified=False`) unless `verify_ir=True` verifies the full Canonical IR digest fail-closed.
- `read_catalog(path, *, include_details=False, require_signature=False, expected_public_key=None)` -> returns full topic & judgment catalog (`topics`, `judgments` with `id`, `title`/`focus`, `topic_id`, `section_id`, `answer_kind`, `form`, `method_term`, `tags`, `lifecycle`). Pass `include_details=True` to populate per-judgment `answer_kind`, `form`, `method_term`, and `tags` from `topic:*` frames.
- `read_selection(path, judgment_ids, *, require_signature=False, expected_public_key=None)` -> selectively decodes only root `volume:*` frames and the targeted `topic:*` frames, deterministically computing and returning mandatory `support`, `qualify`, `conflict`, required `dependency`, and local `lifecycle.superseded_by` closure brake judgment nodes and relation edges (`selected_judgment_ids`, `brake_judgment_ids`, `closure_judgment_ids`, `selected_judgments`, `brake_judgments`, `closure_judgments`, `closure`, `relationships`, `relation_edges`, `references`, `catalog`, `loaded_sections`, `omissions`).
- `REALITY_FIRST_PREAMBLE` -> canonical `Reality > File` consumer preamble string shared with `@aikdna/kdna-read/compact-view`, `@aikdna/kdna-cli`, and `@aikdna/kdna-mcp-server`.
- `KdnaError` -> fail-closed exception carrying `.code` (e.g. `READ_CORE_INVALID`, `READ_UNSUPPORTED_CRITICAL`, `SECTION_DIGEST`, `SECTION_SIGNATURE_INVALID`, `SECTION_SIGNATURE_PIN_MISMATCH`, `SECTION_SIGNATURE_REQUIRED`, `LOADER_VERSION_UNSUPPORTED`, `READ_CORE_CAPABILITY_UNAVAILABLE`, `READ_SELECTION_NOT_FOUND`, `READ_INPUT_INVALID`).

## Container `0.2.0` Core Admission & Read Embedding (Preserved)

All existing `0.2.0` APIs remain available and tested for full backward compatibility:

```python
from kdna import admit_bytes, admit_file, inspect_snapshot, version_tuple, plan_capability, component_semantics_contract
from kdna.read import (
    admit_read_request,
    project,
    read_file,
    read_bytes,
    read_snapshot,
    create_trusted_control_provider,
    create_trusted_host_provider,
)
```

For `0.2.0`, snapshots are opaque and process-local (`inspect_snapshot` returns a defensive copy). Trusted control and Host callbacks in `kdna.read` remain explicit embedding boundaries.

## Build and Verify from Source

Use Python `3.10` or later. From `python-sdk/`:

```sh
python3 -B -m unittest discover -s tests -p 'test_*.py' -v
python3 -m pytest tests -v
python3 -I -B scripts/build-source-distribution.py --output /absolute/new-python-dist
```

The standard-library builder produces `aikdna-0.9.1-py3-none-any.whl`, `aikdna-0.9.1.tar.gz`, and `source-artifacts.json` with zero runtime dependencies.

## Authority Limits

Technical container admission and selective reading establish structural validity and digest/closure integrity; they do not establish content quality, human authorship confirmation, or action authorization. Encrypted `0.6.0` payloads require decryption credentials and are rejected fail-closed (`READ_CORE_CAPABILITY_UNAVAILABLE`) on `read_overview`, `read_catalog`, and `read_selection`.
