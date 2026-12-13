# KDNA Python SDK (`aikdna` 0.9.0)

> **Publication status:** `0.9.0` is prepared for Phase 2 PyPI publication
> following the Founder's 2026-12-13 decision lifting the 2026-12-06 freeze,
> and remains **unpublished** prior to Phase 2 release execution. PyPI stable
> currently serves `aikdna==0.6.0` and the published prerelease is
> `aikdna==0.8.0rc2`; neither currently published version implements native
> Container `0.6.0`. `pip install aikdna` therefore does **not** install
> `0.9.0` yet. Build and verify from source as described below; PyPI upload
> runs via `.github/workflows/publish.yml` (`python/0.9.0` tag + Founder
> sign-off).

Pure-Python standard-library implementation supporting **Native Container `0.6.0`** (`sections/pack-*.kdnab` + **RFC-0024** Tier-0 and Tier-1 `strict-cbor-frames-compressed/1`) as well as the historical **Container `0.2.0`** Core and Read contract.

- **Zero third-party dependencies** (Python `>=3.10` standard library only: `zlib`, `hashlib`, `struct`, `json`, `os`, `stat`, `pathlib`)
- **Cross-platform** (Windows, Linux, macOS)
- **Fail-closed security bounds**: symlink refusal, `8 MiB` per-entry / per-frame decoded cap, `12 MiB` aggregate decoded cap, `100:1` max compression ratio, strict streaming raw-DEFLATE inflate, pre-CBOR SHA-256 verification, and strict bounded RFC 8949 CBOR decoding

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

- `inspect_asset(path)` -> returns container metadata (`format_version`, `asset_id`, `asset_uid`, `asset_version`, `judgment_version`, `layout`, `encoding`, `protected`, `judgment_count`, `ir_digest`, `min_loader_version`, `pack_count`, `compressed_frames`, `compression_summary`, `has_checksums`, `has_signature`, `tuple`, `digests`). Protected `0.6.0` assets are inspected safely with `protected=True` without touching encrypted payloads.
- `read_overview(path)` -> returns structured overview (`asset`, `highest_question`, `topics`, `sections`, `judgment_count`, `worldview`, `value_order`, `boundaries`, `misuse`, `relationships_summary`, `ir_digest`).
- `read_catalog(path, *, include_details=True)` -> returns full topic & judgment catalog (`topics`, `judgments` with `id`, `title`/`focus`, `topic_id`, `section_id`, `answer_kind`, `form`, `method_term`, `tags`, `lifecycle`).
- `read_selection(path, judgment_ids)` -> selectively decodes only root `volume:*` frames and the targeted `topic:*` frames, deterministically computing and returning mandatory `support`, `qualify`, `conflict`, required `dependency`, and local `lifecycle.superseded_by` closure brake judgment nodes and relation edges (`selected_judgment_ids`, `brake_judgment_ids`, `closure_judgment_ids`, `selected_judgments`, `brake_judgments`, `closure_judgments`, `closure`, `relationships`, `relation_edges`, `references`, `catalog`, `loaded_sections`, `omissions`).
- `KdnaError` -> fail-closed exception carrying `.code` (e.g. `READ_CORE_INVALID`, `SECTION_DIGEST`, `LOADER_VERSION_UNSUPPORTED`, `READ_CORE_CAPABILITY_UNAVAILABLE`, `READ_SELECTION_NOT_FOUND`, `READ_INPUT_INVALID`).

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

The standard-library builder produces `aikdna-0.9.0-py3-none-any.whl`, `aikdna-0.9.0.tar.gz`, and `source-artifacts.json` with zero runtime dependencies.

## Authority Limits

Technical container admission and selective reading establish structural validity and digest/closure integrity; they do not establish content quality, human authorship confirmation, or action authorization. Encrypted `0.6.0` payloads require decryption credentials and are rejected fail-closed (`READ_CORE_CAPABILITY_UNAVAILABLE`) on `read_overview`, `read_catalog`, and `read_selection`.
