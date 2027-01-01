# KDNA Python SDK (`aikdna` 1.0.1)

Pure-Python standard-library SDK supporting **Native Container `0.6.0`** (`sections/pack-*.kdnab` + **RFC-0024** Tier-0 and Tier-1 `strict-cbor-frames-compressed/1`), optional constant-time **`kdna.envelope.aead/0.1.0`** decryption (`pip install 'aikdna[crypto]'`), and the historical **Container `0.2.0`** Core and Read contract.

- **Zero mandatory third-party dependencies** (`dependencies = []`, Python `>=3.10` standard library only)
- **Optional `[crypto]` extra** (`cryptography>=42.0`, `argon2-cffi>=23.1`) for constant-time `AEAD 0.1.0` unlock (`AES-256-GCM`, `AES-256-KW`, `scrypt-sha256`, `argon2id`)
- **Cross-platform** (Windows, Linux, macOS)
- **Fail-closed security bounds**: symlink refusal, `16 MiB` per-entry / per-frame decoded cap and `16 MiB` compressed container cap, `64 MiB` aggregate decoded logical cap, `25 MiB` container ceiling, `24 MiB` protected `payload.kdnab` envelope ceiling, `100:1` max compression ratio, strict streaming raw-DEFLATE inflate, pre-CBOR SHA-256 verification, strict bounded RFC 8949 CBOR decoding (`100,000` collection items, `1,000,000` total items), fail-closed rejection of unknown or unvalidated `critical: true` extensions (`READ_UNSUPPORTED_CRITICAL`), offline pure-Python RFC 8032 Ed25519 verification of `signature.kdsig` (`kdsig.ed25519` `0.1.0`), and explicit allowlist PEP 517 packaging

## Consumer SDK Quick Start

```python
import kdna

# 1. Load a local .kdna container (path or bytes; pass password= for AEAD 0.1.0 protected assets)
asset = kdna.load("asset.kdna")

# 2. Read compact kdna.read.compact/1.2.0 catalog (with 12-unit `when` cues & trailing volatile keys)
catalog = asset.catalog(compact=True)

# 3. Selective read with full R2 mandatory closure (conflict/qualify/support/dependencies/boundaries/exceptions/misuse)
selection = asset.select(["judgment:example"], max_bytes=16384, include_examples=False)

# 4. Render prompt-ready Markdown text (prepends `Reality > File` preamble by default)
prompt_text = asset.to_prompt(selection, reality_first=True)

# 5. Provider tool definitions & deterministic dispatch (OpenAI / Anthropic / Ollama)
openai_tools = kdna.tools.get_openai_tools()
tool_result = kdna.tools.dispatch_tool_call(asset, "kdna_read", {"judgment_ids": ["judgment:example"]})
```

### Public Exemplar Pull (Explicit Network Only)

Importing `kdna` and calling `kdna.load(...)` perform zero network requests. To explicitly fetch and SHA-256 verify a public exemplar:

```python
path = kdna.pull("human-writing-system", lang="en", dest="./assets")
asset = kdna.load(path)
```

### Thin External CLI Bridge (`kdna.cli`)

Authoring, linting, and semantic diffing delegate directly to the external `@aikdna/kdna-cli` binary via `subprocess.run(..., shell=False)`:

```python
kdna.cli.create("draft.json", "asset.kdna", compression="rfc0024-tier1")
lint_report = kdna.cli.lint("asset.kdna", check=False)
diff_report = kdna.cli.diff("old.kdna", "new.kdna")
```

### Low-Level Container Inspection & Legacy `0.2.0` APIs (Preserved)

All existing functions remain exported and backward compatible:

- `inspect_asset(path, *, require_signature=False, expected_public_key=None, verify_ir=True)`
- `read_overview(path, *, require_signature=False, expected_public_key=None, verify_ir=False)`
- `read_catalog(path, *, include_details=False, require_signature=False, expected_public_key=None)`
- `read_selection(path, judgment_ids, *, require_signature=False, expected_public_key=None)`
- `REALITY_FIRST_PREAMBLE`, `COMPACT_READ_CONTRACT`, `KdnaError`, `KdnaCryptoDependencyError`, `KdnaCliError`
- Container `0.2.0` Core/Read: `admit_bytes`, `admit_file`, `inspect_snapshot`, `version_tuple`, `plan_capability`, `component_semantics_contract`, and `kdna.read.*`

## Build and Verify from Source

Use Python `3.10` or later. From `python-sdk/`:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v
PYTHONDONTWRITEBYTECODE=1 python3 -I -B scripts/build-source-distribution.py --output /absolute/new-python-dist
```

The standard-library builder produces `aikdna-1.0.0-py3-none-any.whl`, `aikdna-1.0.0.tar.gz`, and `source-artifacts.json` with zero mandatory runtime dependencies (`Provides-Extra: crypto` optional only).

## Authority Limits

Technical container admission and selective reading establish structural validity and digest/closure integrity; they do not establish content quality, human authorship confirmation, or action authorization.
