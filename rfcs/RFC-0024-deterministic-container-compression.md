# RFC-0024: Deterministic Container Compression for KDNA 0.6.x and 0.7.0

**Status:** active

Internal identifier `kdna-rfc/deterministic-container-compression`. Ratified
`active` by explicit Founder countersignature (`2026-12-13`, see
[`decisions/2026-12-12-RFC-0024-acceptance.md`](./decisions/2026-12-12-RFC-0024-acceptance.md))
authorizing Phase 2 release publication of `@aikdna/kdna-core@0.37.17`,
`@aikdna/kdna-read@0.13.11`, `@aikdna/kdna-cli@0.47.8`, and `aikdna==0.9.0`.
Prior to tag publication completion, `docs/release-coordinates.json` continues
to track live npm/PyPI coordinates honestly alongside `candidate_version`. All
existing `0.6.0` containers using uncompressed (`STORED`, method `0`) ZIP
entries remain valid and accepted permanently.

## Summary

Container `0.6.0` currently serializes every ZIP member with compression method
`0` (`STORED`) via `encodeStored()` in
`packages/kdna-core/src/public-contract/container-writer.js`, and its section
parsers require `sections/pack-N.kdnab` to stay `STORED` so partial readers can
perform bounded byte-range reads of individual CBOR frames without decoding
unrelated topics. On published `aikdna/kdna-assets` exemplars of 22 to 45
judgments, this layout produces 2.29–2.71 MiB `.kdna` files where 81%–85% of
bytes sit in `sections/pack-N.kdnab` (over half of total file size in repeated
`xref` tables) and 15%–19% sit in `kdna.json` (`representation_metadata`).

This RFC specifies a strictly backward-compatible, two-tier compression path:

1. **Tier 0 (`0.6.0`-compatible non-section DEFLATE):** Producers MAY compress
   `kdna.json`, `checksums.json`, `signature.kdsig`, and compressible
   `attachments/*` using raw DEFLATE (ZIP method `8`) while keeping `mimetype`
   and `sections/pack-N.kdnab` `STORED` (method `0`). Existing `0.6.0` Node and
   browser loaders already decode `method=8` on those members; this reduces
   `kdna.json` by ~80% and total file size by 12.1%–18.4% with zero breaking
   change.
2. **Tier 1 (`0.7.0` / opt-in profile per-frame compressed CBOR sections):**
   Keep `sections/pack-N.kdnab` `STORED` (method `0`) at the ZIP layer so
   bounded byte-range partial reading stays intact, while allowing individual
   CBOR section frames inside each pack to carry raw DEFLATE (`deflate-raw`)
   with explicit per-frame `stored_length_bytes`, `decoded_length_bytes`, and
   uncompressed SHA-256 `digest` metadata, gated fail-closed by an explicit
   version/profile coordinate and `compatibility.min_loader_version`. Empirical
   measurements across six public `aikdna/kdna-assets` exemplars show
   **81.6%–85.0%** total size reduction (e.g., `2.84 MB -> 504 KB` and
   `2.50 MB -> 382 KB`), within 0.4–2.6 percentage points of whole-pack ZIP
   DEFLATE while preserving O(1) per-frame byte-range access.

Under Tier 0, content digests (**C**, **E**, `ir_digest`, and per-frame `digest`)
remain identical to an uncompressed `STORED` build because every ZIP member is
hashed over decoded uncompressed bytes. Under Tier 1, `ir_digest` and every
per-frame `row.digest` remain strictly encoder-independent (computed over decoded
uncompressed Canonical IR and CBOR frames), whereas container-level **C** and
**E** depend on `sections/pack-N.kdnab` compressed frame bytes and `kdna.json`'s
`stored_length_bytes`/`offset_bytes` directory entries and therefore require the
canonical deterministic encoder profile (`kdna.compression.deflate-raw-zlib12/1`)
for cross-runtime reproducibility alongside bit-exact **A**.

**Intended audience:** protocol maintainers, `@aikdna/kdna-core` /
`@aikdna/kdna-read` / `@aikdna/kdna-cli` / Python SDK implementers, browser
runtime maintainers, and conformance suite authors.

---

## 1. Motivation

### 1.1 Why Container `0.6.0` files are currently 2.3–2.8 MiB

In Container `0.6.0`:

* `packages/kdna-core/src/public-contract/container-writer.js` (`encodeStored`)
  emits every ZIP member with compression method `0` (`STORED`), fixed UTF-8
  flag `0x0800`, zero timestamps, and zero extra fields.
* `packages/kdna-core/src/public-contract/section-container.js`,
  `browser-native/section-container.js`, and `section-capture-node.js` enforce
  `method === 0` for `mimetype` and for every `sections/pack-N.kdnab` member.
  That constraint exists for a genuine architectural reason: `manifest.payload.tables`
  indexes each CBOR frame by `(member, offset_bytes, length_bytes)`, allowing
  `openSectionCapture` (`sectionAfterAuthorization` and
  `structureAfterAuthorization`) to read only the exact byte ranges required for
  a `catalog`, `exact_selection`, or `expand` request without reading or
  materializing unread topic frames.
* Non-section entries (`kdna.json`, `checksums.json`, `signature.kdsig`, and
  `attachments/*`) are already decoded with raw DEFLATE (`method === 8`) by
  both Node (`zlib.inflateRawSync` with `maxOutputLength: LIMITS.entry`) and
  browser (`pako/lib/inflate.js` in `browser-native/portable-inflate.js`), but
  no `0.6.0` producer currently enables compression on them.

Because JSON metadata (`representation_metadata`) and CBOR frames (`xref`,
`topic`, `volume`, and `table` sections) contain highly repetitive structural
keys, digests, and UTF-8 prose, leaving every byte uncompressed inflates typical
22–45 judgment assets to 2.3–2.8 MiB. That overhead increases Git/release
bandwidth, slows cold download and browser `Uint8Array` transfer, and pushes
larger multi-topic assets unnecessarily close to the `LIMITS.container` (25 MiB)
and `LIMITS.total` (12 MiB) admission bounds.

### 1.2 Reproducible measurements on public `aikdna/kdna-assets` exemplars

All measurements below were collected on public Container `0.6.0` release
artifacts from `aikdna/kdna-assets` plus the in-repository example
`examples/native-team-update/team-update-1.1.0.kdna` using Node `v22.22.3`
(`zlib 1.2.12`) and `pako 2.1.0`. No non-public or personal `.kdna` artifacts
were used.

#### Byte breakdown of current `STORED` (`0.6.0`) public assets

| Public Asset | Judgments | Packs / Frames | Total `STORED` (B) | `kdna.json` (B) | `sections/*` (B) | `xref` Frames (B / % of total) | `topic` + `volume` + `table` (B) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `kdna-whitepaper-1.0.2.en.kdna` (`kdna-whitepaper-1.0.2`) | 45 | 12 / 95 | 2,843,386 | 526,062 (18.5%) | 2,313,252 (81.4%) | 1,458,399 (51.3%) | 854,853 (30.1%) |
| `kdna-whitepaper-1.0.2.zh-CN.kdna` (`kdna-whitepaper-1.0.2`) | 45 | 12 / 95 | 2,725,359 | 519,582 (19.1%) | 2,201,705 (80.8%) | 1,458,399 (53.5%) | 743,306 (27.3%) |
| `kdna-code-review-system-1.0.2.en.kdna` (`kdna-code-review-system-1.0.2`) | 22 | 7 / 49 | 2,496,726 | 382,587 (15.3%) | 2,111,441 (84.6%) | 1,514,944 (60.7%) | 596,497 (23.9%) |
| `kdna-code-review-system-1.0.2.zh-CN.kdna` (`kdna-code-review-system-1.0.2`) | 22 | 7 / 49 | 2,517,607 | 384,028 (15.3%) | 2,130,881 (84.6%) | 1,514,944 (60.2%) | 615,937 (24.5%) |
| `kdna-human-writing-system-1.0.1.en.kdna` (`kdna-human-writing-system-1.0.1`) | 22 | 7 / 49 | 2,396,578 | 404,624 (16.9%) | 1,989,256 (83.0%) | 1,402,124 (58.5%) | 587,132 (24.5%) |
| `kdna-human-writing-system-1.0.1.zh-CN.kdna` (`kdna-human-writing-system-1.0.1`) | 22 | 7 / 49 | 2,410,901 | 404,181 (16.8%) | 2,004,022 (83.1%) | 1,402,124 (58.2%) | 601,898 (25.0%) |
| `examples/native-team-update/team-update-1.1.0.kdna` | 3 | 2 / 11 | 48,751 | 12,401 (25.4%) | 35,880 (73.6%) | 12,433 (25.5%) | 23,447 (48.1%) |

Two structural observations stand out immediately:

1. `representation_metadata` accounts for 97%–99% of `kdna.json` on the
   22–45 judgment exemplars (`375–514 KB`), and raw DEFLATE shrinks `kdna.json`
   by **79%–80%** (`526 KB -> 106 KB`).
2. `sections/pack-N.kdnab` accounts for **80.8%–84.6%** of total container
   bytes, dominated by `xref` frames (51.3%–60.7% of the entire `.kdna` file).

#### Size comparison across compression strategies (including ZIP framing overhead)

| Public Asset | `STORED` (B) | Tier 0: Non-section DEFLATE L6 (B / saving) | Mode B: Whole-pack DEFLATE L6 (B / saving) | Mode B: Whole-pack DEFLATE L9 (B / saving) | Tier 1 (Mode C): Per-frame DEFLATE L6 (B / saving) | Tier 1 (Mode C): Per-frame DEFLATE L9 (B / saving) | Reference: Whole-entry Zstd default (B) | Max entry / frame ratio (L9) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `kdna-whitepaper-1.0.2.en.kdna` | 2,843,386 | 2,422,006 (-14.8%) | 429,162 (-84.9%) | 424,029 (-85.1%) | 504,172 (-82.3%) | 499,331 (-82.4%) | 371,292 | 10.10x / 11.56x |
| `kdna-whitepaper-1.0.2.zh-CN.kdna` | 2,725,359 | 2,311,026 (-15.2%) | 421,490 (-84.5%) | 416,290 (-84.7%) | 501,183 (-81.6%) | 496,346 (-81.8%) | 367,656 | 9.79x / 11.56x |
| `kdna-code-review-system-1.0.2.en.kdna` | 2,496,726 | 2,188,128 (-12.4%) | 371,996 (-85.1%) | 368,365 (-85.2%) | 381,849 (-84.7%) | 378,281 (-84.8%) | 252,616 | 8.06x / 10.16x |
| `kdna-code-review-system-1.0.2.zh-CN.kdna` | 2,517,607 | 2,212,901 (-12.1%) | 403,198 (-84.0%) | 399,633 (-84.1%) | 409,747 (-83.7%) | 406,264 (-83.9%) | 282,100 | 7.60x / 10.16x |
| `kdna-human-writing-system-1.0.1.en.kdna` | 2,396,578 | 2,069,671 (-13.6%) | 346,189 (-85.6%) | 342,433 (-85.7%) | 358,305 (-85.0%) | 354,584 (-85.2%) | 250,258 | 9.04x / 11.25x |
| `kdna-human-writing-system-1.0.1.zh-CN.kdna` | 2,410,901 | 2,088,961 (-13.4%) | 371,861 (-84.6%) | 368,069 (-84.7%) | 381,004 (-84.2%) | 377,244 (-84.4%) | 272,742 | 8.50x / 11.25x |
| `team-update-1.1.0.kdna` | 48,751 | 39,794 (-18.4%) | 9,577 (-80.4%) | 9,549 (-80.4%) | 13,752 (-71.8%) | 13,735 (-71.8%) | 10,137 | 7.40x / 4.97x |

Key findings from these measurements:

* **Per-frame raw DEFLATE (Tier 1 / Mode C) delivers 81.6%–85.0% savings** on
  the six large public exemplars—within **0.4–2.6 percentage points** of
  whole-pack DEFLATE (Mode B)—while keeping every `sections/pack-N.kdnab` ZIP
  member `STORED` (`method=0`) so partial readers retain O(1) bounded byte-range
  frame access.
* **DEFLATE level 6 vs level 9 differs by <= 0.2 percentage points** (3.5–5.1 KB
  on a 2.8 MB file). Level 6 provides nearly identical compression at lower CPU
  cost and matches standard zlib defaults.
* **Maximum observed compression ratios stay at 7.4x–11.6x**, leaving nearly
  an order of magnitude of safety headroom below Container `0.6.0`'s existing
  `LIMITS.ratio = 100` zip-bomb ceiling.
* **Zstandard** saves an additional ~3–5 percentage points over raw DEFLATE,
  but cannot reuse the browser/Node raw-DEFLATE decoders already bundled in
  `@aikdna/kdna-core`.

---

## 2. Non-goals

* **Never retire `STORED` (`method=0`).** Uncompressed `0.6.0` containers remain
  permanently supported by all future loaders.
* **Never compress `mimetype`.** Entry `0` MUST remain `mimetype`, `STORED`
  (`method=0`), at local header offset `0`, containing exact ASCII
  `application/vnd.kdna.asset`.
* **Never break existing `0.6.0` loaders silently.** Any layout that compresses
  section frame bytes MUST carry an explicit version/profile coordinate and
  `compatibility.min_loader_version` threshold so older loaders fail closed
  cleanly.
* **No compression of encrypted AEAD ciphertext (`payload.kdnab`)** and no
  pre-encryption plaintext compression inside `RFC-0018` envelopes without a
  separate cryptographic side-channel review (see Section 6).
* **No change to logical IR, judgment semantics, or mandatory closure rules.**
  Compression is a strictly lossless representation/transport concern.
* **No mandatory Zstandard or Brotli runtime dependency** in this RFC.

---

## 3. Normative rules

### 3.1 Permanent backward compatibility with Container `0.6.0` `STORED`

1. Every conformant `0.6.x` and `0.7.0` loader MUST continue to accept
   uncompressed (`method=0`) ZIP entries for all permitted container members.
2. Under `format_version: "0.6.0"`, `mimetype` and every
   `sections/pack-N.kdnab` member MUST have ZIP `compression_method === 0`
   (`STORED`). Loaders MUST reject any `0.6.0` container where `mimetype` or a
   `sections/*` member uses a non-zero ZIP compression method
   (`READ_CORE_INVALID`).
3. No producer may silently rewrite `format_version: "0.6.0"` section packs into
   ZIP `method=8` or compressed CBOR frames without changing the declared
   profile/version coordinate and raising `compatibility.min_loader_version`.

### 3.2 Tier 0: `0.6.0`-compatible non-section DEFLATE

Within Container `0.6.0`, a producer MAY emit ZIP `compression_method = 8` (raw
DEFLATE, RFC 1951) on non-section, non-`mimetype` members:

* `kdna.json`
* `checksums.json` (when present)
* `signature.kdsig` (when present)
* `attachments/*` entries whose raw DEFLATE output is strictly smaller than
  their uncompressed length (already-compressed media such as PNG/JPEG/PDF/WebP
  SHOULD stay `method=0` `STORED`).

Rules for Tier 0:

1. If raw DEFLATE does not strictly shrink an entry (`compressed.length >= raw.length`),
   the producer MUST store that entry with `method=0` (`STORED`).
2. `mimetype` and all `sections/pack-N.kdnab` entries MUST remain `method=0`.
3. Every existing `0.6.0` container parser (`section-container.js`,
   `browser-native/section-container.js`, `section-capture-node.js`,
   `container.js`) already decodes `method=8` for `kdna.json`, `checksums.json`,
   `signature.kdsig`, and `attachments/*` using bounded inflate
   (`LIMITS.entry`, `LIMITS.total`, `LIMITS.ratio`). Tier 0 therefore requires
   no `format_version` bump and remains readable by published
   `@aikdna/kdna-core@0.37.x` loaders.
4. For `ProtectedManifest06Candidate` containers (`payload.kdnab` AEAD
   ciphertext), `payload.kdnab` SHOULD remain `method=0` (`STORED`) because
   authenticated ciphertext is incompressible; `kdna.json` MAY use `method=8`.

### 3.3 Tier 1: Per-frame compressed CBOR sections (`0.7.0` / opt-in profile)

To capture the 81.6%–85.0% size reduction without sacrificing `0.6.0`'s bounded
byte-range partial reading, Tier 1 keeps `sections/pack-N.kdnab` at ZIP
`method=0` (`STORED`) and introduces explicit per-frame compression inside the
section frame table.

#### Profile negotiation and fail-closed loader gating

Tier 1 MUST NOT reuse `0.6.0`'s uncompressed encoding descriptor verbatim. It
MUST negotiate explicitly through BOTH:

1. **Manifest coordinate / encoding profile**: either `format_version: "0.7.0"`
   or an explicit `0.6.x`-family opt-in payload encoding value
   `payload.encoding: "strict-cbor-frames-compressed/1"` (exact coordinate
   choice tracked in Open Question 2), AND
2. **`compatibility.min_loader_version`**: set to the exact `x.y.z` Core
   version that first implements Tier 1 frame decoding. Because
   `@aikdna/kdna-core@0.37.12` already evaluates `assessLoaderCompatibility()`
   before manifest schema validation (`section-common.js:assertLoaderCompatible`),
   older `0.37.12+` loaders will reject a Tier 1 container fail-closed with
   `LOADER_VERSION_UNSUPPORTED` (mapped to `READ_UNSUPPORTED_VERSION` with a
   structured required-vs-current diagnostic) before hitting a schema mismatch.
   Even older pre-`0.37.12` loaders will still fail closed at manifest schema
   validation (`additionalProperties: false` and `encoding` `const` mismatch).

#### Candidate per-frame directory shape (non-binding draft schema)

Under Tier 1, each row in `manifest.payload.tables` (`table:*` directory rows)
and in `table:sections:*` (`topic`, `volume`, `xref` data section rows) carries:

```json
{
  "type": "object",
  "properties": {
    "section_id": { "$ref": "#/$defs/Identifier" },
    "member": {
      "type": "string",
      "pattern": "^sections/pack-(0|[1-9][0-9]*)\\.kdnab$"
    },
    "compression": {
      "type": "string",
      "enum": ["none", "deflate-raw"]
    },
    "offset_bytes": { "type": "integer", "minimum": 0 },
    "stored_length_bytes": { "type": "integer", "minimum": 1 },
    "decoded_length_bytes": { "type": "integer", "minimum": 1 },
    "pack_ordinal": { "type": "integer", "minimum": 0 },
    "digest": { "$ref": "#/$defs/Digest" }
  },
  "required": [
    "section_id",
    "member",
    "compression",
    "offset_bytes",
    "stored_length_bytes",
    "decoded_length_bytes",
    "pack_ordinal",
    "digest"
  ],
  "additionalProperties": false
}
```

Normative per-frame rules:

1. **Pack coverage:** All frame spans `[offset_bytes, offset_bytes + stored_length_bytes)`
   within each `sections/pack-N.kdnab` MUST form a contiguous, non-overlapping,
   zero-gap partition covering `0 .. pack.byteLength` verbatim (preserving
   `0.6.0`'s complete physical coverage rule).
2. **Incompressible / small frames:** When `compression === "none"`,
   `stored_length_bytes` MUST equal `decoded_length_bytes`. Producers MUST emit
   `compression: "none"` whenever raw DEFLATE output is not strictly smaller
   than the uncompressed CBOR frame (or below a producer size threshold such as
   256 bytes).
3. **Frame digest domain:** `row.digest` MUST be the `sha256:<hex>` digest of
   the **decoded (uncompressed) CBOR frame bytes**, NOT the compressed bytes.
   This keeps frame integrity checks independent of the DEFLATE encoder.
4. **Bounded single-frame decode:** A partial reader (`sectionAfterAuthorization`
   or `structureAfterAuthorization`) reads ONLY the byte span
   `[pack_data_offset + offset_bytes, stored_length_bytes]`:
   * Checks `stored_length_bytes > 0`, `decoded_length_bytes <= LIMITS.entry`
     (`16 MiB`, `16,777,216` bytes),
     `decoded_length_bytes / stored_length_bytes <= LIMITS.ratio` (`100`), and
     running decompressed session budget `<= LIMITS.total` (`24 MiB`,
     `25,165,824` bytes) BEFORE inflating.
   * Inflates with a hard streaming ceiling equal to `decoded_length_bytes`
     (never waiting until EOF to check length).
   * Rejects trailing garbage bytes or incomplete DEFLATE streams (`!ended`).
   * Verifies `decoded.byteLength === decoded_length_bytes` and
     `sha256(decoded) === row.digest` BEFORE invoking the CBOR decoder.
5. **Unknown frame codec:** Any `compression` value other than `"none"` or
   `"deflate-raw"` MUST reject fail-closed.
6. **Whole-asset aggregate budget:** In whole-asset validation, the sum of
   `decoded_length_bytes` across all section frames PLUS the decoded byte
   lengths of all non-section ZIP members MUST NOT exceed `LIMITS.total`
   (`24 MiB`, `25,165,824` bytes), and each individual section frame or
   non-envelope member's decoded size MUST NOT exceed `LIMITS.entry`
   (`16 MiB`, `16,777,216` bytes; encrypted `payload.kdnab` AEAD envelopes are
   bounded by `24 MiB` to accommodate Base64 expansion of up to `16 MiB`
   logical payloads).

### 3.4 Canonical ZIP framing & cross-runtime determinism

#### Canonical ZIP header layout

Every deterministic KDNA container writer (both `STORED` and Tier 0 / Tier 1
compressed) MUST emit the following canonical ZIP structure (extending
`container-writer.js`):

| ZIP Header Field | Required Canonical Value |
| --- | --- |
| Entry 0 | `mimetype` at local header offset `0`, `method = 0` (`STORED`), exact bytes `application/vnd.kdna.asset` (26 B) |
| Remaining entry order | Strictly ascending unsigned UTF-8 byte order (`compareUtf8`) |
| `version_needed_to_extract` | `20` (ZIP 2.0) |
| `version_made_by` (central) | `0x0314` (UNIX / 2.0) |
| `general_purpose_bit_flag` | `0x0800` (UTF-8 filename encoding only; no data descriptor bit `0x0008`, no encryption bit `0x0001`) |
| `compression_method` | `0` (`STORED`) or `8` (`DEFLATE`) only |
| `last_mod_file_time` / `date` | `0` / `0` (DOS epoch pinned; never wall-clock time) |
| `extra_field_length` | `0` (both local and central) |
| `file_comment_length` | `0` (central) and `0` (EOCD comment) |
| `external_file_attributes` | `(0o100644 << 16) >>> 0` (regular file mode `0644`) |
| Physical member layout | Contiguous from offset `0` to `central_directory_offset` with zero inter-entry gaps and zero trailing bytes after EOCD |

#### Cross-runtime DEFLATE determinism: empirical reality and normative boundary

RFC 1951 (DEFLATE) specifies a deterministic **decompression** algorithm, not a
single canonical **compressor**. In our benchmark environment (Node `v22.22.3`
with `zlib 1.2.12`, `pako 2.1.0`, and Node's Web `CompressionStream('deflate-raw')`):

* Node `zlib.deflateRawSync(..., { level: 6 })` and `pako.deflateRaw(..., { level: 6 })`
  produced **67/67 byte-identical** outputs across every entry of all seven
  public assets (and **67/67 byte-identical** at `level: 9`).
* Node `zlib.deflateRawSync(..., { level: 6 })` and Node Web
  `CompressionStream('deflate-raw')` produced **7/7 byte-identical** outputs
  on `kdna.json`.

However, that equality holds only because `pako 2.1.0` ports stock `zlib 1.2.x`
and Node's `CompressionStream` delegates to the same linked `zlib`. Across the
broader ecosystem—`zlib-ng` on Linux distributions, Apple `libz` on macOS/iOS,
Chromium's SIMD-modified `zlib`, Rust `miniz_oxide`, Go `compress/flate`, and
Swift `Compression`—independent RFC 1951 encoders legitimately emit different
compressed byte sequences that inflate to identical uncompressed bytes.

Accordingly, this RFC establishes a strict three-part determinism contract:

1. **Logical vs physical digest invariance (MUST):**
   * `ir_digest` (`CanonicalIR:SHA-256(RFC8785)`) and per-frame `row.digest`
     MUST always be computed strictly over **uncompressed decoded bytes** so
     logical identity is unconditionally invariant across RFC 1951 encoders on
     both Tier 0 and Tier 1.
   * Digest **C** (`kdna.digest-basis.content-tree/0.2.0`) and Digest **E**
     (`kdna.digest-basis.runtime-entry-set/0.3.0-candidate`) are computed over
     decoded ZIP member bytes. Under **Tier 0**, `sections/pack-N.kdnab` stays
     uncompressed and `kdna.json` inflates to identical JSON, so **C** and **E**
     are identical to an all-`STORED` build regardless of RFC 1951 encoder.
     Under **Tier 1**, `sections/pack-N.kdnab` holds compressed per-frame spans
     and `kdna.json` embeds each frame's `stored_length_bytes` and
     `offset_bytes`, so **C** and **E** bind the physical Tier-1 layout and
     require the canonical deterministic encoder profile below for cross-OS
     reproducibility alongside **A**; `ir_digest` and every per-frame
     `row.digest` remain unconditionally encoder-independent.
2. **Canonical deterministic encoder profile (SHOULD for reproducible builds):**
   Producers targeting cross-OS bit-exact container reproducibility (identical
   Digest **A**, **C**, and **E**) SHOULD implement the named profile
   `kdna.compression.deflate-raw-zlib12/1`: raw DEFLATE with `level = 6`,
   `windowBits = -15`, `memLevel = 8`, `strategy = 0` (`Z_DEFAULT_STRATEGY`)
   matching the reference `zlib 1.2.12` / `pako 2.1.0` bitstream (verifiable
   against committed known-answer test vectors in conformance). When a producer
   cannot bundle a pinned encoder and requires bit-exact cross-OS **A** without
   platform-zlib variance, `compression: "none"` (`STORED`) remains valid.
3. **Reader acceptance is strictly RFC 1951-compliant (MUST):**
   Conformant readers MUST accept any valid RFC 1951 raw DEFLATE stream that
   satisfies the container/frame bounds, CRC-32, `decoded_length_bytes`, and
   post-decode `digest` / **C** / **E** checks. Readers MUST NOT re-compress
   decoded bytes to reject a valid container emitted by a different RFC 1951
   encoder.

### 3.5 Evaluated alternatives and trade-offs

| Option | Measured Size Saving (22–45 judgment public assets) | Preserves `0.6.0` Byte-Range Partial Read? | Browser Support Without New WASM/JS Decompressor? | Digest & Compatibility Trade-off |
| --- | --- | --- | --- | --- |
| **Tier 0: Non-section ZIP `DEFLATE`** | 12.1%–15.2% (80% on `kdna.json`) | Yes (`sections/*` stay `STORED`) | Yes (already shipped via `pako/lib/inflate.js`) | Zero breaking change for `0.6.0`; modest total reduction because `sections/*` is 81%–85% of bytes |
| **Mode B: Whole-pack ZIP `DEFLATE`** | 84.0%–85.7% | **No** (forces reading/inflating entire pack of up to 8 frames to access 1 topic) | Yes | Breaks byte-range `sectionAfterAuthorization` / `structureAfterAuthorization`; weakens partial-read I/O isolation |
| **Tier 1 (Recommended): Per-frame `deflate-raw` inside `STORED` packs** | **81.6%–85.0%** | **Yes** (single bounded range read per authorized frame) | **Yes** (reuses existing `zlib` + `pako` / Web `DecompressionStream('deflate-raw')`) | Requires new `0.7.0` / opt-in profile + `min_loader_version` gate; within 0.4–2.6% of whole-pack DEFLATE |
| **Zstandard (`zstd`)** | ~86.5%–89.9% (whole-entry benchmark) | Yes if per-frame | **No** (no baseline browser `DecompressionStream('zstd')`; adds WASM/JS decoder footprint) | Reserved codec slot for a future RFC once browser support matures |
| **CBOR key/string dictionaries (RFC 8949 tag 25)** | Orthogonal (does not compress prose) | Yes if frame-local | Requires CBOR decoder & `section-structure-scanner.js` changes | Useful future structural optimization for `xref`, but insufficient alone compared to DEFLATE on prose + `xref` |

---

## 4. Compatibility impact

1. **Container `0.6.0` `STORED` assets:** 100% unchanged and accepted
   indefinitely.
2. **Tier 0 (`0.6.0` non-section `DEFLATE`):**
   * Readable by all `@aikdna/kdna-core@0.37.x` Node and browser loaders without
     modification.
   * Digest **C** and Digest **E** (`kdna.digest-basis.runtime-entry-set/0.3.0-candidate`)
     are unchanged because both hash decoded member bytes.
   * Digest **A** (`kdna.digest-basis.container-bytes/0.2.0`) changes as
     expected whenever raw ZIP bytes change; any `signature.kdsig` binding **A**
     must be computed over the final distributed bytes.
3. **Tier 1 (per-frame compressed CBOR sections):**
   * Explicitly separated from `0.6.0` uncompressed frame tables via a new
     container version (`0.7.0`) or opt-in `payload.encoding` profile coordinate
     AND a raised `compatibility.min_loader_version`.
   * Loaders at `@aikdna/kdna-core@0.37.12+` fail closed cleanly with
     `LOADER_VERSION_UNSUPPORTED` (Read: `READ_UNSUPPORTED_VERSION`) before
     schema parsing; pre-`0.37.12` loaders fail closed at manifest schema
     validation.
   * No silent downgrade or automatic re-encoding is performed by loaders.
4. **`checksums.json` and `signature.kdsig`:**
   * `checksums.json` continues to record SHA-256 of decoded member bytes and
     **E**. For Tier 1 `sections/pack-N.kdnab`, the ZIP member itself is
     `STORED`, so its raw pack bytes equal its ZIP decoded bytes and verify
     directly under `checksums.json` and **E**, while each frame's uncompressed
     CBOR bytes verify against `row.digest`.

---

## 5. Conformance requirements

RFC-0024 carries status `active` following Founder ratification (`2026-12-13`)
for the Phase 2 release wave; see
[`decisions/2026-12-12-RFC-0024-acceptance.md`](./decisions/2026-12-12-RFC-0024-acceptance.md).
The following conformance test vectors (`V-CMP-01`–`V-CMP-17`, executable via
`npm run conformance:rfc-0024`) MUST pass in both Node and browser runtimes
(and Python SDK where applicable):

| Vector ID | Polarity | Scenario | Required Gate / Expected Outcome |
| --- | --- | --- | --- |
| `V-CMP-01` | Positive | Existing Container `0.6.0` all-`STORED` (`method=0`) asset | Accepted unchanged; identical `A`, `C`, `E`, `ir_digest` |
| `V-CMP-02` | Positive | Tier 0 `0.6.0` asset (`kdna.json` + `attachments/note.txt` `method=8`, `mimetype` + `sections/*` `method=0`) | Accepted by `0.6.0` Node and browser loaders; `C`, `E`, and `ir_digest` match all-`STORED` build verbatim |
| `V-CMP-03` | Positive | Tier 1 per-frame `deflate-raw` asset in `whole_asset` mode | Accepted; decoded `CanonicalIR` and `ir_digest` match uncompressed build verbatim |
| `V-CMP-04` | Positive | Tier 1 per-frame `deflate-raw` asset in partial `exact_selection` mode | Accepted; `capture.io` proves ONLY targeted `table`, `topic`, `volume`, and `xref` frame byte spans are read |
| `V-CMP-05` | Positive | Tier 1 mixed frames (small/incompressible frame uses `compression: "none"`, larger frames use `"deflate-raw"`) | Accepted; `compression: "none"` verifies `stored_length_bytes === decoded_length_bytes` |
| `V-CMP-06` | Positive | Cross-encoder interoperability (same logical frames compressed by Node `zlib` L6, `pako` L6, and L9) | All accepted by every conformant reader; `ir_digest` and every per-frame `row.digest` identical |
| `V-CMP-07` | Positive | Canonical ZIP header verification on producer output | `mimetype` at offset `0` `STORED`, entries UTF-8 sorted, `mtime=0`, `mdate=0`, `flags=0x0800`, zero extras/comments/gaps |
| `V-CMP-08` | Negative | `mimetype` compressed (`method=8`) | Reject fail-closed (`READ_CORE_INVALID`) |
| `V-CMP-09` | Negative | `0.6.0` `sections/pack-0.kdnab` compressed (`method=8`) | Reject fail-closed (`READ_CORE_INVALID`) |
| `V-CMP-10` | Negative | Unsupported ZIP compression method (e.g. `method=93` or `method=12`) | Reject fail-closed (`READ_CORE_CAPABILITY_UNAVAILABLE`) |
| `V-CMP-11` | Negative | Tier 1 unknown frame `compression` value (e.g. `"zstd"`, `"gzip"`) | Reject fail-closed (manifest/table schema or unsupported codec error) |
| `V-CMP-12` | Negative | Zip-bomb ZIP member or single Tier 1 frame with `decoded_bytes / compressed_bytes > 100` | Reject fail-closed (`READ_CORE_INVALID`) before inflating |
| `V-CMP-13` | Negative | Inflate bomb: forged small `decoded_length_bytes` whose DEFLATE stream expands beyond declared length or `LIMITS.entry` (16 MiB) | Streaming inflate aborts immediately without OOM; reject fail-closed (`READ_CORE_INVALID`) |
| `V-CMP-14` | Negative | Aggregate decompressed bomb: multiple legal frames (`<= 100:1`, `<= 16 MiB` each) whose total decoded size exceeds `LIMITS.total` (24 MiB) | Reject fail-closed (`READ_CORE_INVALID`) |
| `V-CMP-15` | Negative | Truncated DEFLATE stream, missing final block marker, or trailing garbage after end-of-block | Reject fail-closed (`READ_CORE_INVALID`) |
| `V-CMP-16` | Negative | Post-inflate byte length mismatch or `sha256(decoded) !== row.digest` | Reject fail-closed before CBOR decode |
| `V-CMP-17` | Negative | Tier 1 asset opened by an older loader below `compatibility.min_loader_version` | Reject fail-closed with `LOADER_VERSION_UNSUPPORTED` (Read: `READ_UNSUPPORTED_VERSION`) before schema validation |

---

## 6. Security considerations

1. **Zip-bomb and memory-exhaustion defense:**
   * Unified Container `0.6.0` hard ceilings remain mandatory across JS Core
     and Python SDK: `LIMITS.container = 25 MiB`, `LIMITS.entries = 128`,
     `LIMITS.entry = 16 MiB` (`24 MiB` for protected `payload.kdnab`),
     `LIMITS.total = 24 MiB`, and `LIMITS.ratio = 100`.
   * Implementations MUST enforce `maxOutputLength` during streaming inflation
     (as `zlib.inflateRawSync(..., { maxOutputLength })` and
     `browser-native/portable-inflate.js` already do for ZIP entries) and MUST
     NEVER buffer unbounded decompressed output before checking lengths.
   * For Tier 1 per-frame inflation, `maxOutputLength` MUST be bounded by
     `Math.min(row.decoded_length_bytes, LIMITS.entry, remainingTotalBudget)` so
     neither a single forged frame nor a sequence of frames can exceed
     `LIMITS.total`.
   * Zero-length compressed spans (`compressed === 0 && size !== 0` or
     `stored_length_bytes === 0`) MUST reject before inflating.
2. **Malformed DEFLATE stream handling:**
   * Inflators MUST reject incomplete streams (no RFC 1951 final block),
     corrupt Huffman tables, invalid back-references, and trailing unconsumed
     bytes after the end-of-block marker.
3. **Compression + Encryption oracle boundary (CRIME/BREACH):**
   * Encrypted `payload.kdnab` (`RFC-0018`) contains authenticated ciphertext
     that does not compress meaningfully and MUST stay `STORED` (`method=0`) at
     the ZIP layer.
   * Compressing plaintext *before* AEAD encryption leaks plaintext length
     correlations whenever an attacker can influence part of the plaintext and
     observe ciphertext size. Pre-encryption compression is therefore
     explicitly **out of scope** for this RFC and forbidden unless a separate
     RFC specifies padding/mitigation rules.
4. **Partial-read TOCTOU and physical layout integrity:**
   * Contiguous, non-overlapping, zero-gap ZIP local-header coverage and
     contiguous frame-table coverage remain mandatory, preventing hidden
     unindexed bytes between frames or ZIP members.
   * File-descriptor identity (`statKey` in `section-capture-node.js`) and
     per-frame SHA-256 verification remain enforced on every authorized range
     read.

---

## 7. Open questions

1. **Tier 0 rollout cadence:** Should Tier 0 (non-section `DEFLATE` on
   `kdna.json` and compressible `attachments/*`) ship first as an opt-in writer
   option in `@aikdna/kdna-core` `0.38.x`, or wait to land together with Tier 1?
2. **Tier 1 coordinate choice:** Should Tier 1 land under
   `format_version: "0.7.0"` (clean major container revision) or as an opt-in
   `0.6.x` payload encoding profile (`strict-cbor-frames-compressed/1`) gated by
   `compatibility.min_loader_version`?
3. **Table frame compression policy:** Should `table:*` directory frames default
   to `compression: "none"` for zero-inflate catalog/index lookups (adding
   ~66–95 KB uncompressed on 22–45 judgment assets) or compress above a byte
   threshold (e.g., `>= 512` bytes) like `topic`/`volume`/`xref` frames?
4. **Cross-OS reproducible Digest `A`:** Should `@aikdna/kdna-core` expose a
   deterministic encoder mode using a pinned portable raw DEFLATE encoder
   (`kdna.compression.deflate-raw-zlib12/1`) so `A` (and Tier 1 `C`/`E`) stay
   byte-identical across macOS, Linux (`zlib-ng`), and Windows, or rely on
   `STORED` when bit-exact cross-OS `A` is required without a pinned encoder?
5. **Orthogonal `xref` representation efficiency:** Because `xref` frames
   account for 51%–61% of uncompressed container bytes in the public exemplars,
   is per-frame DEFLATE (~8x compression of `xref`) sufficient on its own, or
   should a separate RFC also optimize the logical `xref` frame encoding?
6. **Future Zstandard (`zstd`) codec:** Under what browser interoperability
   milestone (e.g., baseline `DecompressionStream('zstd')` support) should a
   successor RFC activate `"zstd"` in the frame `compression` enum?
