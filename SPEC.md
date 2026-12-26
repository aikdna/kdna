# KDNA Core Specification

KDNA (`.kdna`) is an open, portable file format for expressible human thinking, judgment, trade-offs, boundaries, and taste. This document summarizes the active **Container `0.6.0`** and **R2** semantic line.

Normative machine-readable definitions live in [`specs/public-semantic-source.json`](specs/public-semantic-source.json), JSON Schemas live in [`specs/`](specs/) and [`schema/`](schema/), active Container `0.6.0` contracts are indexed in [`specs/README.md`](specs/README.md), and the byte-pinned R2 base (`0.5.0` / `kdna.read/0.6.4`) schema map is in [`SPEC-INDEX.md`](SPEC-INDEX.md#kdna-public-specification-index). Reference implementations live in [`@aikdna/kdna-core`](packages/kdna-core/) and [`@aikdna/kdna-read`](packages/kdna-read/).

---

## 1. Architecture Overview (Container `0.6.0` & R2)

| Layer | Current Coordinate | Role |
| --- | --- | --- |
| **Distribution Container** | `format_version: "0.6.0"` (public section packs) / `ProtectedManifest06Candidate` (encrypted `payload.kdnab`) | Immutable `.kdna` ZIP archive (`mimetype` stored uncompressed at offset `0`, `kdna.json`, stored `sections/pack-N.kdnab` CBOR frames or encrypted `payload.kdnab`, `checksums.json`, optional `signature.kdsig` & `attachments/`) |
| **Judgment Payload** | `kdna.payload.judgment` `0.5.1` (`kdna.r2-semantics/1`) | Scoped judgments (`focus`, `core_expression`, `method` with language-neutral ASCII `method_roles`, `boundaries`, `exceptions`, `misuse`, `reasons`, `materials`, `shared_declarations`, `sources`, `relationships`) |
| **Canonical IR** | `kdna.canonical-ir/0.6.1` | Deterministic typed node graph (`asset_index`, `catalog`, `mandatory_closures`, `expansion_targets`, RFC 8785 JCS SHA-256 `ir_digest`) |
| **Selective Read Protocol** | `kdna.read/0.7.0-candidate` (native sections) / `kdna.read/0.6.4` (base); `kdna.read.compact/1.2.0` & `kdna.read.overview/1.0.0` projections | Progressive disclosure (`overview` / `catalog` → `exact_selection` with mandatory `support`/`qualify`/`conflict` closure and opt-in `maxInlineBrakeHops` transitive hop-folding → `expand` handles) under explicit Host permission and byte budgets |
| **Local Password Encryption** | `kdna.encryption.password` / `kdna.envelope.aead` ([`RFC-0018`](rfcs/RFC-0018-envelope-aead.md)) | Account-free offline protection: `scrypt-sha256` or `argon2id` KDF → `AES-256-KW` CEK wrapping → `AES-256-GCM` AEAD payload encryption bound to manifest AAD |
| **Optional Offline Signature** | `kdsig.ed25519` ([`RFC-0021`](rfcs/RFC-0021-signature-track.md)) | Optional Ed25519 signature bundle (`signature.kdsig`), verified offline and fail-closed when present |

```mermaid
flowchart LR
  subgraph Container["Immutable .kdna Container (0.6.0)"]
    M["mimetype (stored)"]
    J["kdna.json (Manifest + Section Table)"]
    S["sections/pack-N.kdnab (CBOR Frames)"]
    E["payload.kdnab (RFC-0018 AEAD Envelope)"]
    C["checksums.json / signature.kdsig"]
  end
  subgraph Core["@aikdna/kdna-core"]
    A["Container & Digest Admission (A / C / E)"]
    K["RFC-0018 Unlock (scrypt/argon2id + AES-256-KW + AES-256-GCM)"]
    IR["Canonical IR 0.6.1 + R2 Closure"]
  end
  subgraph Read["@aikdna/kdna-read + Host Gate"]
    CAT["overview / catalog (orientation & question index)"]
    SEL["exact_selection (Selected + Mandatory Closure)"]
    EXP["expand (Deferred Handle Resolution)"]
  end
  M & J & S & C --> A --> IR
  E --> K --> A
  IR --> CAT --> SEL --> EXP
```

---

## 2. Distribution Container (`0.6.0`)

A `.kdna` work is one immutable ZIP archive whose first entry MUST be `mimetype`, stored without compression (method `0`) at offset `0`, containing the exact UTF-8 bytes:

```text
application/vnd.kdna.asset
```

### Standard Entries

| Entry | Role |
| --- | --- |
| `mimetype` | Required: unambiguous format identification (`application/vnd.kdna.asset`) |
| `kdna.json` | Required: manifest (asset identity [`asset_id` and stable `asset_uid`, optional in authoring drafts and auto-populated or preserved across revisions by `kdna create`], `version`, `judgment_version`, creator/license metadata, compatibility tuple, section layout/tables for public `0.6.0` or protection envelope metadata for encrypted `0.6.0`) |
| `sections/pack-N.kdnab` | Required (public `0.6.0`): CBOR-framed section packs storing structured judgments, materials, declarations, relationships, and precomputed indices |
| `payload.kdnab` | Required (encrypted `0.6.0`): encrypted AEAD envelope (`RFC-0018`) for password-protected or licensed works |
| `checksums.json` | Optional (container-level): unsigned per-entry SHA-256 integrity manifest (`kdna.checksums.document/2`) and canonical runtime entry-set digest (**E**); emitted by default by `kdna create` (suppressible via `--no-checksums`), and MUST verify fail-closed whenever present |
| `signature.kdsig` | Optional: Ed25519 signature bundle (`kdsig.ed25519`); when present, verification failure MUST reject the asset |
| `attachments/` | Optional: supplementary files governed by manifest and loader policy |

Authoring drafts, build logs, credentials, and temporary plaintext MUST NOT appear in a distributed `.kdna` archive. Container `0.6.0` admission explicitly rejects path traversal, workspace artifacts (`build-receipt.json`, `reports/*`, and `authoring/*`), and oversized archives or entries exceeding the unified resource ceilings (`25 MiB` physical `.kdna` container, `128` entries, `16 MiB` single-file / single-entry / decoded CBOR frame ceiling, `24 MiB` logical decoded total ceiling [also accommodating Base64-encoded encrypted `payload.kdnab` envelopes for up to `16 MiB` logical payloads], and `100:1` compression ratio; the legacy low-level `asset-reader.js` ZIP utility additionally caps decompressed entries at `64 MiB` default `maxOutputLength`, `KDNA_ZIP_ENTRY_TOO_LARGE`). Under the unified `16 MiB` single-file client ceiling, Base64 AES-256-GCM envelope expansion (~1.33×) yields a practical plaintext CBOR ceiling of `~12 MiB` for password-protected `.kdna` files (leaving `Container 0.6.0` unchanged). Companion non-mutating external sidecar schemas cover post-generation delta attribution ([`schema/attribution-1.0.0.schema.json`](schema/attribution-1.0.0.schema.json)), unconfirmed Agent revision proposals ([`schema/proposal-1.0.0.schema.json`](schema/proposal-1.0.0.schema.json)), and non-critical `PublicAssetDeclaration.extensions[]` source locators ([`schema/source-provenance-1.0.0.schema.json`](schema/source-provenance-1.0.0.schema.json)).

---

## 3. Judgment Payload (`kdna.payload.judgment/0.5.1`)

The payload encodes one bounded judgment system with explicit authorship, scope, and relationships:

- **Asset-level declarations**: `highest_question`, `scope`, `kernel` (`purpose`, `foundation_refs`), `shared_declarations` (`worldview`, `value_order`), asset-level `boundaries` (`limit`, `exclude`, `out_of_domain`), `attributions`, `sources`, and `history`.
- **Judgments**: Each judgment unit carries a stable `id`, `focus` (the concrete question it addresses), `scope`, `core_expression`, structured `method` (`components` with language-neutral ASCII `method_roles`), `reasons` (`support` / `calibration`), `materials` (premises, cases, source citations), `boundaries`, `exceptions`, `misuse` warnings, and `result`.
- **Typed relationships**: Explicit links between judgments using four core relationship kinds:
  - `support` (`supporter` → `claim`: supporting judgment required whenever `claim` is selected)
  - `qualify` (`qualifier` → `qualified`: qualifying judgment required whenever `qualified` is selected)
  - `conflict` (`side_a` ↔ `side_b`: undirected explicit tension required in both directions)
  - `complement` (`supplement` → `base`: related peer perspective kept optional in the catalog without expanding mandatory closure)

Loaders MUST preserve every selected field verbatim without silently trimming, reordering, or rewriting the author's claims, boundaries, or exceptions.

---

## 4. Integrity Digests & Verification

The specification distinguishes four separate SHA-256 digests (`@aikdna/kdna-core`):

| Symbol | Profile | Scope |
| --- | --- | --- |
| **A** | `kdna.digest-basis.container-bytes/0.2.0` | SHA-256 of the raw immutable `.kdna` ZIP archive bytes |
| **C** | `kdna.digest-basis.content-tree/0.2.0` | SHA-256 of the canonicalized container content tree (`KDNA-CONTENT-TREE\00.2.0\0` over UTF-8 sorted admitted container entries excluding `checksums.json` and `signature.kdsig`; `.json` entries serialized via RFC 8785 JCS with `kdna.json`'s `content_digest` and `authoring.content_digest` omitted; binary entries hashed verbatim) |
| **E** | `kdna.digest-basis.runtime-entry-set/0.3.0-candidate` (`0.6.0` sections) / `0.2.0` (`0.5.0` payload) | SHA-256 over the sorted runtime entry set (`kdna.json`, all `sections/*` packs [or `payload.kdnab` in `0.5.0`], and `manifest.runtime.mandatory_entries`, excluding `checksums.json`, `signature.kdsig`, and `mimetype`); recorded in `checksums.json` |
| **`ir_digest`** | `CanonicalIR:SHA-256(RFC8785)` | SHA-256 of the RFC 8785 JCS canonical serialization of the derived `CanonicalIR` (`kdna.canonical-ir/0.6.1`) |

Validation verifies container layout, manifest schema, payload/section structure, checksums (when present), optional signatures (when present), and compatibility coordinates. Passing format validation confirms byte integrity and schema conformance; evaluating whether a judgment fits a real-world situation always belongs to human reviewers and callers.

> **Historical note on `docs/CANONICALIZATION.md`:** [`docs/CANONICALIZATION.md`](docs/CANONICALIZATION.md) preserves the retired `0.1.0` text-concatenation digest specification for historical reference only (byte-pinned by repository format-ownership checks). Active Container `0.6.0` implementations MUST compute **C** using the binary length-prefixed `KDNA-CONTENT-TREE\00.2.0\0` preimage (excluding both `checksums.json` and `signature.kdsig`) implemented in [`packages/kdna-core/src/public-contract/browser-native/digests.js`](packages/kdna-core/src/public-contract/browser-native/digests.js).

---

## 5. Selective Read Protocol (`overview` / `catalog` → `exact_selection` → `expand`)

Compatible runtimes (`@aikdna/kdna-read`) disclose judgment content progressively under explicit Host consent (`--allow-read`) and declared byte budgets (`budget_bytes`):

1. **`overview`** (`kdna.read.overview/1.0.0`, CLI `--mode overview`): Single-call bounded whole-work orientation returning `asset` identity (including `asset_uid` when present), `highest_question`, thematic `sections`, `catalog`, `worldview`, `value_order`, global `boundaries` and `misuse` headers, `conflicts` headers, and lightweight `revisions`, `shared_declarations`, `sources`, and `examples` headers (with optional `handle_id`s) without returning judgment bodies inline.
2. **`catalog`** (`status: "catalog_only"`): Returns wire `catalog` (judgment IDs, `focus` questions, `node_ref`, optional `lifecycle`) and `asset_index` without returning judgment bodies (`digests: null`). In compact projection (`kdna.read.compact/1.2.0`), routing hints (`when` derived deterministically from `scope.statement` within `12` weighted units, sparse `has_conflict`, `has_qualify`, `has_boundary` [or `catalog_routing_summary.all_have_boundary: true` when universal], `has_exception`, and optional `section`) travel via WeakMap side-channel and enrich `compact.catalog[]` with zero change to Container `0.6.0` bytes, digests, or strict wire schemas. See [`specs/authoring-quality-contract.md`](specs/authoring-quality-contract.md) and [`schema/quality-contract.json`](schema/quality-contract.json) for single-source `focus` limits and three-tier verification (`FORMAT_VALID`, `CRAFT_CHECKED`, `HUMAN_APPROVED`).
3. **`exact_selection`**: Given `selection: { asset_id, asset_version, judgment_ids }`, returns the requested judgment bodies together with their deterministic **mandatory closure**:
   - applicable asset-level `shared_declarations`, `foundation`/`premise` materials, and global `boundaries`;
   - judgment-local `boundaries`, `exceptions` (including `replace_limit` replacements), `misuse` warnings, local `lifecycle.superseded_by` replacement judgments, and required `dependencies` (`dependency.required === true`, including required `judgment_result` producer judgments or `source` producers);
   - supporting (`support`) and qualifying (`qualify`) judgments whenever the target (`claim` / `qualified`) judgment is selected;
   - both sides of any `conflict` relationship involving a selected judgment;
   - relationship declaration nodes (including `complement` declarations) attached to a selected judgment; any participant judgment referenced by an included relationship whose body is not in the supplied closure appears in the response `catalog` and is explicitly marked in `omissions` with reason `outside_selection`, with minted `expansion_handles` for deferred optional targets;
   - in compact projection (`kdna.read.compact/1.2.0`), optional **`maxInlineBrakeHops`** (CLI `--max-inline-brake-hops <N>`, positive integer `>= 1`) keeps selected judgments and `<= N`-hop mandatory closure peers inline (so direct 1-hop `conflict`, `qualify`, and `support` brakes stay inline, and `conflict` remains non-foldable at 1 hop and non-droppable in the Tier-0 safety floor under `budgetStrategy: "degrade"`), while folding `> N`-hop transitive `support`/`qualify`/closure peers into `folded_transitive_judgments` (`{ id, focus, hop, handle_id }`, expandable via `expansion_handles`) without mutating `CanonicalIR`; `loaded_judgment_ids` records strictly the inline-delivered judgment bodies. Non-qualifier background `materials`, long `sources[].identity` (`> 120` UTF-8 bytes), `worldview` declarations, and redundant `deferred_summary` revision entries converge to lightweight deferred stubs/counts while keeping 100% of Tier-0 safety wording (`value_order`, `boundaries`, `exceptions`, `misuse`, `conditions`, and `conflict`/`qualify` edges) intact, deduplicating only structurally redundant self-`applies_to`, creator-matching `declared_by`, empty `exception_refs`, and repeated identical `subject` objects.
4. **`expand`**: Resolves a minted `expansion_handle` bound to the same `snapshot_id`, `host_id`, and `host_epoch` within its expiry window (`<= 3,600,000 ms`) (or expands a targeted record `{ kind, id }` in compact projection via CLI `--expand-target <kind>:<id>`).
5. **`whole_asset`**: Admits and verifies the full container (`A`, `C`, `E`, `ir_digest`) and returns the asset overview, global declarations, and deferred `expansion_handles` (without dumping judgment bodies inline).

An external `lifecycle.superseded_by` target remains an authored coordinate on the historical judgment. The original judgment stays readable offline. Resolving the replacement requires a separate authorized read. Required external content dependencies still block a complete selected read when unresolved.

Reading a `.kdna` file delivers structured judgment text only. It never grants permission to write files, access networks, or trigger external actions.

---

## 6. Local Password Encryption (`RFC-0018`) & External Grants (`RFC-0019`)

Private `.kdna` works can be encrypted locally with a passphrase (`kdna protect`) without any online account or server (`kdna.envelope.aead`, `profile_version: "0.1.0"`):

- **KDF**: `scrypt-sha256` (mandatory baseline) or `argon2id` (optional profile)
- **Key Wrapping**: `AES-256-KW` (RFC 3394)
- **Payload AEAD**: `AES-256-GCM` bound to manifest Additional Authenticated Data (AAD)
- **Memory discipline**: Decrypted plaintext and content-encryption keys stay in volatile memory and MUST NOT be written to logs, caches, or temporary files.

Unknown crypto profiles, algorithms, AAD fields, or failed authentication tags MUST fail closed. See [`RFC-0018`](rfcs/RFC-0018-envelope-aead.md) and [`RFC-0019`](rfcs/RFC-0019-account-device-external-key-grant.md).

---

## 7. Conformance Suites

Conformance verification in this repository is stratified into three distinct layers; do not conflate legacy `0.1.0` `planLoad` checks with Container `0.6.0`:

1. **Container `0.6.0` Conformance & Reference Suites (MUST pass for Container `0.6.0`):**

```bash
npm run conformance:container-0.6
npm test
npm run conformance:envelope-aead
npm run audit:post-cutover
```

2. **Public Semantic Contract Suite (`kdna.core/0.8.2` · `kdna.payload.judgment/0.5.1` · base Container `0.5.0` / `kdna.read/0.6.4`):**

```bash
npm run conformance:public-obligations
node scripts/public-contract/run-vectors.mjs "$(pwd)" /tmp/kdna-public-contract-report.json
```

This layer exercises the 46 runtime obligations, 4 package-surface checks, and 94 positive and fail-closed negative decision vectors without modifying committed vectors.

3. **Historical `0.1.0` (`planLoad` / Runtime Capsule) Regression Suites (Not part of Container `0.6.0` MUST):**

`npm run conformance`, `npm run conformance:canonical`, `npm run conformance:runtime-contract`, and `@aikdna/kdna-conformance@0.2.0` target the frozen `0.1.0` / CLI `0.36.1` `planLoad` line and are retained strictly for historical regression checks (see [`CONFORMANCE.md`](./CONFORMANCE.md)).

---

## 8. Historical Note (`0.1.0` & `0.5.0`)

Earlier `0.1.0` (`LoadPlan` / `Runtime Capsule` / CLI `0.36.1`) and `0.5.0` (Studio session) container contracts are preserved in Git history, [`SPEC-INDEX.md`](SPEC-INDEX.md#kdna-public-specification-index), and [`docs/current-release-support.md`](docs/current-release-support.md). All new `.kdna` works use Container `0.6.0`.
