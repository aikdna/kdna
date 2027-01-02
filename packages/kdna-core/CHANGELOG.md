# Changelog

## Unreleased

## 0.39.3 (2027-01-02)

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.16.0`
  (deterministic `cacheStable` projection, lossless `kdna.read.wire/2`
  flattening, and RFC-0005 Tier-3/Tier-4 budget floor protection) while keeping
  Container `0.6.0` binary framing, A/C/E/`ir_digest`, RFC-0018 encryption,
  and RFC-0024 Tier-1 semantics identical.

## 0.39.2 (2027-01-01)

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.15.2`
  (unified multi-asset catalog with trailing volatile tail and safe file label
  sanitization) while keeping Container `0.6.0` binary framing, A/C/E/`ir_digest`,
  RFC-0018 encryption, and RFC-0024 Tier-1 semantics identical.

## 0.39.1 (2027-01-01)

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.15.1`
  and adds `when_cjk_char_weight: 0.5` to `schema/quality-contract.json` while
  keeping Container `0.6.0` binary framing, A/C/E/`ir_digest`, RFC-0018
  encryption, and RFC-0024 Tier-1 semantics identical.

## 0.39.0 (2026-12-30)

- Enables RFC-0024 Tier-1 `deflate-raw` framing by default on plaintext Container
  `0.6.0` writes (with explicit `compression: 'none'` / `uncompressed: true`
  opt-out while keeping protected containers uncompressed by default).
- Adds SHA-256-verified plaintext local read-only index cache
  (`section-index-cache-node.js`, `~/.cache/kdna/<sha256-A>.idx`) with
  `KDNA_NO_INDEX_CACHE` / `KDNA_INDEX_CACHE_DIR`, symlink/traversal rejection,
  atomic `0700`/`0600` writes, bounded LRU, and strict zero-cache guard for
  protected assets.
- Raises non-breaking capacity ceilings (`strict-input`/CBOR arrays `10k -> 100k`,
  runtime `components_per_payload` `1024 -> 4096` preserving `definition_digest`,
  `LIMITS.total` `24 MiB -> 64 MiB`) while enforcing the `16 MiB` compressed
  container cap and `<=100x` ZIP-bomb fail-closed defense, and bumps
  `schema/quality-contract.json` to `1.1.0` (`highest_question_form` and
  `catalog_routing` thresholds). Pairs with exact `@aikdna/kdna-read@0.15.0`.

## 0.38.1 (2026-12-26)

- Eliminates per-frame `fd.read` syscall loops on uncompressed STORED `0.6.0`
  section frames in `section-structure.js` and `section-loaded-validation.js`
  (7×–14.8× faster cold reads while keeping exact range digests) and applies
  profiled lossless read-path speedups across `kdna-core` and `browser-native`.
- Aligns `protected-source-opening.js` runtime limits with the unified `16 MiB`
  entry / `24 MiB` total decoded Container `0.6.0` ceiling while keeping
  Container `0.6.0` binary format, A/C/E/`ir_digest`, and RFC-0018 encryption
  unchanged and backward-compatible. Pairs with exact `@aikdna/kdna-read@0.14.1`.

## 0.38.0 (2026-12-22)

- Publishes the single-source authoring quality contract (`schema/quality-contract.json`,
  `specs/authoring-quality-contract.md`) distinguishing `FORMAT_VALID`,
  `CRAFT_CHECKED`, and `HUMAN_APPROVED` gates.
- Upgrades legacy `0.1.0` domain/cluster templates and authoring prompt to
  Container `0.6.0` / `kdna.draft/1`, removes stale `skills/kdna-loader`, and
  aligns protocol docs and fixtures. Container `0.6.0` binary format, A/C/E/
  `ir_digest`, and RFC-0018 encryption remain backward-compatible. Pairs with
  exact `@aikdna/kdna-read@0.14.0`.

## 0.37.18 (2026-12-20)

- Unifies Container `0.6.0` decoded entry ceiling to `16 MiB` (total `24 MiB`)
  across Node, browser, protected capture, and schema definitions while keeping
  protected `payload.kdnab` (`24 MiB`) and outer ZIP (`25 MiB`) caps enforced.
- Aligns RFC-0024 Tier-1 `min_loader_version` stamping on
  `RFC0024_TIER1_MIN_LOADER_VERSION` (`0.37.17`) across browser/Node creation
  and source repacking so Tier-1 containers stay backward-compatible with
  `0.37.17` loaders and byte-deterministic across patch releases.
- Hardens `protected-host-crypto.js` key-slot validation (`0..15`) and rejects
  duplicate/malformed `slotIndex` values fail-closed. Pairs with exact
  `@aikdna/kdna-read@0.13.12`.

## 0.37.17 (2026-12-12)

- Implements RFC-0024 deterministic container compression: opt-in Tier-0
  `deflate-raw` section members and Tier-1 per-frame
  `strict-cbor-frames-compressed/1`, with every default still STORED and
  byte-identical to `0.37.16`. Inflate bounds are enforced before and during
  decompression on Node, browser, frame-graph, capture and inspector paths.
- Raises the package coordinate to match
  `RFC0024_TIER1_MIN_LOADER_VERSION` (`0.37.17`) so this loader admits the
  Tier-1 containers it declares, while published `0.37.16` continues to reject
  them. Pairs with exact `@aikdna/kdna-read@0.13.11`.

## 0.37.16 (2026-12-07)

- Adds zero-`fs` / zero-`@noble` browser subpaths
  `@aikdna/kdna-core/creation-sections-browser` and
  `@aikdna/kdna-core/protected-host-crypto`, scalar `@aikdna/kdna-core/version`
  metadata, bounded `maxOutputLength` (`KDNA_ZIP_ENTRY_TOO_LARGE`) in
  `src/asset-reader.js`, integer `slotIndex` bounds in `protection-crypto.js`,
  and removes dead `src/validate-pure.js`. Pairs with exact
  `@aikdna/kdna-read@0.13.10`.

## 0.37.15 (2026-12-06)

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.13.9`
  (single-call bounded `projectAssetOverview`, deterministic `loaded_judgment_ids`,
  and plaintext/protected overview metadata parity).

## 0.37.14 (2026-12-06)

- Pre-indexes mandatory reference adjacency maps in retained closure planning
  (Node and browser paths) to avoid quadratic scans while preserving identical
  canonical bytes. Pairs with exact Read `0.13.8`.

## 0.37.13 (2026-12-04)

- Preserves cross-asset replacement coordinates in historical judgment relations.
  Pairs with exact Read `0.13.7` for selective reading of those assets.

## 0.37.12 (2026-11-30)

- Replaces bloated generated validator files with a strict-CSP, zero-eval
  schema runtime (cutting npm package unpacked size by ~95%) and hardens
  RFC-0018 key wrapping with Node native `id-aes256-wrap`.
- Enforces `compatibility.min_loader_version` across all `0.6.0` public-contract
  admission routes before `Manifest06Candidate` / `ProtectedManifest06Candidate`
  schema checks (returning explicit `LOADER_VERSION_UNSUPPORTED` /
  `READ_UNSUPPORTED_VERSION` diagnostics with required and current versions) and
  attaches bounded structured diagnostics to `SECTION_TYPED_SHAPE`,
  `METADATA_*_SHAPE`, and `READ_CORE_INVALID` failures. Pairs with Read `0.13.6`.
- Core `0.37.11` and earlier coordinates remain installable under their own
  identities.

## 0.37.11 (2026-11-18)

- Migrates canonical `method_roles` to language-neutral ASCII identifiers while
  preserving admission compatibility for legacy Chinese role identifiers, adds
  optional human-readable `name` fields on `Material`, `ScopedDeclaration` and
  `SourceRef`, and lazy-loads generated section validators for fast cold-start
  admission. Pairs with Read `0.13.5`.
- Core `0.37.10` and earlier coordinates remain installable under their own
  identities.

## 0.37.10 (2026-11-11)

- Adds native `0.6.0` `ProtectedManifest06Candidate` container admission and
  retained section reading in `/protected-browser` and
  `/protected-sections-browser` alongside the base `0.5.0` tuple, enforcing
  exact origin-to-request tuple equality. Pairs with Read `0.13.4`.
- Core `0.37.9` and earlier coordinates remain installable under their own
  identities.

## 0.37.9 (2026-10-19)

- Distribution-coordinate patch. Pairs with Read `0.13.3`; the package-set
  descriptor version fields and generated preimages follow the new coordinate.
  No runtime, rule, schema-shape or capability behavior changes.
- Core `0.37.8` and earlier coordinates remain installable under their own
  identities. The 0.37.8 tarball README remains an immutable historical record.

## 0.37.8 (2026-10-18)

- Distribution-coordinate and packaged-README patch. Pairs with Read `0.13.2`
  and carries the corrected packaged README. The package-set descriptor version
  fields and generated preimages follow the new coordinate; no runtime, rule,
  schema-shape or capability behavior changes.
- Core `0.37.7` and earlier coordinates remain installable under their own
  identities. The 0.37.7 tarball README remains an immutable historical record.

## 0.37.7 (2026-10-15)

- Publishes the merged source-migration tree: the new, explicit
  `kdna.source-migration/0.1.0-candidate` route reads exactly the current
  container `0.5.0` public source generation and writes an admitted `0.6.0`
  container with a confirmed `representation_origin`. Historical tuples,
  protected sources and extension members are refused by name; the Read and
  classic admission paths are unchanged and never convert implicitly.
- Regenerates the public contract surfaces with the added migration module and
  re-pins the source inventory, release matrix and navigation anchors in the
  same change. Every previously published coordinate keeps its bytes, and the
  compiled classic tuple keeps its identity.
- Pairs with Read `0.13.1` from the same reviewed source commit.

## 0.37.6 (2026-10-14)

- Re-publishes the same Core content from the corrected reviewed source commit
  so that the paired Read `0.13.0` release can be published from the same
  commit. Apart from the version coordinate itself nothing moves: the generated
  package-set contract and package manifests declare the exact Read peer
  `0.13.0`, and the compiled browser/Node tuple keeps its identity.
- New installations pairing with Read `0.13.0` should use this coordinate;
  `0.37.5` remains published and valid on its own, and every earlier published
  coordinate and preview tag stays in place.

## 0.37.5 (2026-10-14)

- Issues the deferred retained-plan target for every selection-closure member
  the paired Read reduction may deliver as a reduced entry behind its own
  expansion handle, so one session can resolve and expand the member under the
  reader's complete admission. The change is additive: existing request
  semantics, the plan tuple and admission behavior are unchanged, and a plan
  that mints no handles is untouched.
- Moves the distribution coordinate together with its paired companion: the
  generated package-set contract and the package manifests declare the exact
  Read peer `0.13.0`.
- Keeps the compiled browser/Node tuple and the native-sections contracts
  unchanged and activates no Host.

## 0.37.4 (2026-10-14)

- Add the read-only `getMethodRoleTable()` accessor on the `./components`
  subpath: a fresh deeply frozen copy of the current per-term method-role
  vocabulary (`kdna.r2-semantics/1`) that admission actually checks, so an
  authoring client can explain a method-role rejection without copying the
  vocabulary or provoking one first. The accessor answers no admission
  question and decides nothing.
- Move the distribution coordinate together with its paired companion: the
  generated package-set contract and the package manifests declare the exact
  Read peer `0.12.1`, and Read `0.12.1` carries only its version and peer
  move. No protocol, contract or capability changes: the compiled tuple
  (core `kdna.core/0.8.2`, container `0.5.0`, payload `0.5.1`, canonical IR
  `0.6.1`, Read `kdna.read/0.6.4`) keeps its identity.
- Keep Core `0.37.2`, `0.37.3` and every published preview tag in place, so
  an installed combination keeps working until its owner chooses to move.

## 0.37.3 (2026-10-13)

- Move the distribution coordinate so Core and Read publish from one reviewed
  commit and one exact pair. The generated package-set contract and the package
  README declare the exact Read peer `0.12.0`; Read `0.12.0` adds the model view
  projection that answers the default surface with the author body plus one
  fingerprint while the full view keeps every field.
- Change no protocol, contract or capability: the compiled browser/Node tuple
  (core `kdna.core/0.8.2`, container `0.5.0`, payload `0.5.1`, canonical IR
  `0.6.1`, Read `kdna.read/0.6.4`) and the native section tuple (container
  `0.6.0`, Read `kdna.read/0.7.0-candidate`) keep their identities, and browser
  decryption stays a trusted Host responsibility.
- Keep Core `0.37.2`, Read `0.11.3` and every published preview tag in place, so
  an installed combination keeps working until its owner chooses to move.

## 0.37.2 (2026-10-11)

- Preserve the original `READ_CORE_INVALID` result for short native ZIP inputs
  in path admission, matching the Node and browser byte entries.
- Refuse nonregular path inputs through a nonblocking opened descriptor before
  authorization. An actual FIFO without a writer now returns a fixed rejection.
- Pack the generated public-contract descriptor surface with its complete
  generated type, diagnostics and limit definitions.
- Derive the exact Core `0.37.2` / Read `0.11.3` implementation binding from
  frozen source preimages while retaining every generation protection check.
  Protocol tuples and independent permission boundaries remain unchanged.

## 0.37.0 (2026-10-07)

- Adds the `./protected-browser` entry: `getProtectionContract` and `admitProtectedBrowser`
  over a host-supplied container, plaintext and unlock observation; the core never decrypts
  and every result carries an explicit disclosure.
- The envelope shape codec gains browser-reusable parts (size-pinned base64 decoding, shape
  validation, AAD bytes) with identical verdicts; the Node entry and semantics are unchanged.

## 0.36.0 (2026-10-05)

- Stable R2 native-sections line, promoted from the `0.36.0-rc.r2.7` pre-release.

## 0.22.0 (2026-08-17)

### Added

- RFC-0021 M1 asset signatures (`kdsig.ed25519`): sign and verify packaged
  `.kdna` assets with Ed25519 signature bundles — `signKDNA`,
  `verifyKDNASignature`, `composeKDNA`, signing-payload builders, key-pair
  generation, key fingerprints, and signature-bundle parse/serialize —
  mirrored byte-for-byte in the Python Core, with cross-language signature
  conformance vectors. M1 is bound as a pre-release candidate; M2–M6 are not
  implemented and remain non-binding.
- RFC-0020 minimal projection profile: a fifth load profile for small local
  models, a strict subset of compact carrying the highest-question and
  boundary-friendly axioms plus full boundaries (~0.8–1.1k tokens vs compact
  ~5.4k on the reference assets). Availability follows the manifest
  declaration; assets without a minimal declaration fail closed.

### Fixed

- Validate decrypted external-grant and password payload plaintext against the
  same declared Payload schema used for ordinary assets. Correct credentials
  can no longer load schema-invalid judgment bytes.
- Close `core_structure` relation objects to the existing public relation
  fields and project only that allowlist in compact Runtime Capsules, blocking
  private Creation state hidden in arbitrary relation properties.
- Make the external-grant conformance golden carry one deterministic, actual
  encrypted `.kdna` byte snapshot. The regression now checks the exact package
  digest, Core validation, signed authorization, LoadPlan and authorized load
  against that same artifact instead of deriving grant identity from
  zlib-dependent repacking.
- Warn with `KDNA_DISPATCHER_DEGRADED` when the container dispatcher fails to
  load for any reason other than the dispatcher file itself being absent,
  instead of silently degrading to the legacy reader. The absence check now
  resolves the dispatcher path up front, so a present dispatcher with a
  missing internal dependency, a syntax or initialization error, or a
  permission error is reported instead of being mistaken for a missing
  module.
- Fail closed on hostile Argon2id parameters in untrusted password envelopes:
  `memory_kib`, `iterations`, and `parallelism` must be integers within
  defensive bounds (256 MiB / 16 / 8), removing a remote denial-of-service
  path when loading third-party protected assets.

## 0.21.0 (2026-07-20)

### Changed

- Keep `planLoad` fail-closed for password-protected assets until the supplied
  credential is actually verified by `load`; a mere password-present signal
  no longer reports `ready` or `can_load_now: true`.
- Require at least one non-empty, author-neutral judgment unit and explicit
  scope or boundary semantics while keeping optional creator provenance
  separate from format validity.
- Preserve every declared pattern in compact projection instead of silently
  applying a prefix budget.
- Report every non-empty payload path intentionally omitted by compact
  projection, including deterministic counts, in Runtime Capsule trace and
  prompt output; preserve complete axiom applicability lists and stop trimming
  a full-statement fallback.
- Make `checksums.json` optional under one container authority and verify it
  whenever it is present.
- Withdraw asset-signature containers from the Development Preview contract;
  malformed or legacy signature declarations now fail closed. External grants
  and Human Lock provenance remain separate responsibilities.
- Close licensed entitlement validation around the declared `password`,
  `local_receipt`, `account`, and `org` profiles.
- Load external-grant Schemas through static package imports so bundler-based
  ecosystem adapters retain the exact Core validators instead of failing at
  activation time.

## 0.20.0 (2026-07-17)

### Changed

- Keep Core authority limited to technical facts: Runtime manifests reject
  intrinsic quality, risk, trust, recommendation, certification, and
  production-readiness fields; Runtime Capsules and generic Judgment Reports
  no longer project `risk_level` or `quality_badge`. External assessment and
  caller adoption policy remain outside Core conformance.

## 0.19.0 (2026-07-16)

### Added

- Add the separate `@aikdna/kdna-core/remote-runtime` package subpath for a
  deployer-controlled, single packaged remote asset. It validates and loads one
  immutable byte snapshot into a fixed full JSON Runtime Capsule while the
  package-root consumer loaders continue to return
  `KDNA_AUTH_REMOTE_RUNTIME_REQUIRED`.

### Fixed

- Enforce `compatibility.min_loader_version` as a strict `x.y.z` loader package
  coordinate across inspect, validate, default verification, LoadPlan, and
  load. Requirements above Core `0.19.0` now fail closed with
  `KDNA_LOADER_VERSION_UNSUPPORTED` before projection; malformed coordinates
  remain schema failures, and arbitrary-size components compare without
  numeric overflow.

- Require the manifest encryption profile and compatibility coordinate to
  identify a supported contract, and reject a missing, unknown, or
  envelope-mismatched `profile_version` before decryption.
- Bind encrypted payloads to a required manifest encryption declaration and
  the sole supported `payload.kdnab` entry instead of accepting a missing or
  unrelated encrypted-entry list.
- Keep the canonical JudgmentTrace schema's blocked Runtime negotiation codes
  identical to the Runtime implementation, TypeScript declarations, and
  conformance fixtures.
- Accept only `reasoning.self_check` in judgment payloads and fail closed on
  the deprecated plural field or malformed entries.
- Preserve each validated self-check string or structured question exactly in
  compact Runtime Capsule projection instead of silently dropping or changing
  its shape.
- Keep the canonical and packaged payload schemas byte-for-byte identical, and
  regenerate the committed CBOR and authorization conformance fixtures with
  matching checksums and digest evidence.

## 0.18.0 (2026-07-15)

### Added

- Introduce experimental Runtime Capsule and Host-contract candidates. These
  candidates and their one-way adapter were superseded by the sole stable,
  responsibility-named contracts; they are not supported aliases.
- Add digest-evidence schemas, RFC 8785 JCS delivery hashing, independent
  expected A/C/E comparisons, digest-specific mismatch codes, and committed
  A/C/E/P conformance goldens.
- Add committed negotiation, Plan/P recomputation, terminal Trace,
  exact-budget, source-directory block, required-null, and cross-document
  tamper vectors for ConsumptionPlan, Agent Host, and JudgmentTrace.
- Bind Trace elapsed evidence to the correlated Host receipt, make
  unobserved finite limits propagate to an honest `not_observed` overall
  comparison, and record Host-side P mismatch as a correlated pre-execution
  rejection instead of an impossible terminal state.
- Expose ConsumptionPlan, Agent Host, budget-evidence, and JudgmentTrace
  builders and validators from CJS, ESM, and TypeScript.
- Add a dedicated pre-Host budget-blocked Trace builder and validator. They
  preserve projected A/C/E/P, profile, and exact character evidence without
  exposing an over-budget Host request; calls within budget fail closed.
- Add a bounded runtime-contract JSON parser that rejects duplicate
  decoded keys, invalid UTF-8 and Unicode, BOMs, hostile-key prototype
  mutation, non-finite numbers, and trailing or non-RFC JSON input before
  Agent Host object validation.

### Changed

- Converge the compatibility names `inspectKDNA`, `validateKDNA`, and
  `loadKDNA` on the current unversioned Runtime implementation. Validation now
  returns the current five format/schema/payload/checksum/load-contract gates,
  and loading returns a Runtime Capsule; the old source-tree validation and
  `{domain, context}` result shapes are no longer synthesized for current
  assets.
- Make CJS, ESM, and TypeScript declarations expose the same compatibility
  names and current return contracts.
- Accept `.kdna` bytes in memory across current inspect, validate, LoadPlan,
  and load paths. Buffer verification does not extract or materialize the
  asset on disk.
- Read packaged file paths once at load entry so LoadPlan authorization and
  Runtime Capsule projection use the same immutable bytes. The default load
  result is a Runtime Capsule, matching explicit `as: "json"`.
- Make `composeKDNA` fail closed with
  `KDNA_COMPOSE_PROTOCOL_UNAVAILABLE` until current Cluster/Capsule
  composition semantics are defined; it no longer returns a misleading empty
  composition.
- Identify `schema/manifest.schema.json` as the sole Runtime manifest schema.
  The older `schema/kdna-manifest.json` remains only for explicit legacy-source
  migration. Runtime `language` remains valid and `creator` provenance remains
  optional, while an explicitly declared creator still requires a non-empty
  name.

### Fixed

- Restrict Core publication to canonical `core/<package-version>` published-release
  events, require the exact version tag to identify the workflow commit, and
  make already-published versions idempotent only when registry `gitHead` and
  artifact integrity and SHA-1 shasum match the current release evidence. Only
  npm's structured, exact-version `No match found` response is treated as an
  unpublished version; missing packages, authorization/registry errors,
  missing identity, malformed digests, or a different artifact fail closed
  instead of being treated as a successful duplicate.
- Report an unavailable GitHub Release lookup as an explicit non-gating
  `SKIP`, rather than wrapping the skipped observation in a misleading
  readiness `PASS`. Remove unused downstream repository checkouts from the
  Core publish job.
- Make the ESM root and TypeScript declarations expose every existing CJS
  public value, including the crypto, external-grant, Work Pack, composition,
  container, and semver helpers. Permanent source and packed-install checks now
  block entrypoint drift.
- Model the complete Argon2id password-KDF descriptor and require a machine
  fingerprint when the unified decrypt API receives a legacy or profile-unknown
  envelope. Package tests now isolate every npm operation from the user cache
  and keep pack caches separate from a provably empty offline-install cache.
  Third-party dependency fixtures are packed from script-free temporary copies,
  so package-manager lifecycle behavior cannot introduce network or build-tool
  dependencies into the offline release gate.
- Require a non-null independently trusted Plan digest throughout the strict
  ConsumptionPlan / Agent Host chain, snapshot hostile validation contexts without invoking
  accessors, and keep pre-Host budget enforcement unavailable as a public
  bypass option.
- Require matched Host receipts to correlate sender, Host-recomputed, echoed,
  and actual Capsule delivery digests. Trace construction now requires an
  explicit trusted delivery observation when no receipt exists, distinguishing
  `not_delivered` from `not_observed` without inferring either from a request.
- Check internal C/E declarations and canonical/legacy alias agreement before
  independent expected values, so external matches cannot hide conflicting
  asset declarations.
- Validate Runtime Capsule builder inputs and outputs against packaged schemas
  and cross-field success invariants.
- Fail closed when access metadata is unknown or internally inconsistent.
- Compute E directly from Runtime manifest and payload bytes when checksums are
  absent, share the same pure E implementation across checksum build and
  verification, and reject builder inputs that disagree with their manifest
  or digest evidence.
- Sort canonical content-tree and signing entry paths by UTF-8 bytes while
  retaining the existing UTF-16 JSON object-key order. U+E000/U+10000 vectors
  freeze the distinction.

- Make stable verification fail closed on malformed CBOR, invalid current
  manifests, checksum mismatches, and forbidden legacy plaintext containers,
  while preserving whole-file `asset_digest`, canonical `content_digest`, and
  existing expected-digest/signature hooks.
- Make direct `createKdnaAssetReader().loadProfile*` return the current Runtime
  Capsule instead of silently returning `domain: null`; legacy `readDataMap*`
  now fails explicitly rather than pretending current payloads are old source
  files.

## 0.17.0 (2026-07-14)

### Added

- Structurally validate optional payload `worldview`, ordered `value_order`,
  and `judgment_role`, then preserve their declared values in the compact
  Runtime Capsule instead of silently dropping them. Compact prompt projection
  renders worldview, value order, and the standard role fields `acts_as`,
  `does_not_act_as`, and `responsibility`; role extension fields remain
  available in the JSON Capsule without an unsupported prompt claim.
- Add a synthetic Golden Single-Asset Core fixture. It proves schema,
  validation, content-neutral inspect, and exact compact projection only; it
  does not claim author quality, task applicability, model consumption, or
  conformance.

### Changed

- Make Runtime `creator` provenance optional. When it is declared,
  `creator.name` remains required and non-empty; when provenance is unavailable,
  producers omit the block instead of inventing an anonymous or `Unknown`
  identity. This does not weaken authoring-source identity rules or turn
  provenance into a trust claim.
- Keep canonical and packaged Runtime manifest/payload schemas aligned with the
  creator and scoped-judgment contracts.

### Fixed

- Make ecosystem truth validation fail closed when a live component has
  neither package/artifact evidence nor a verifiable repository checkout,
  instead of silently accepting missing external evidence.
- Derive web-package readiness expectations from the declared current Core
  version rather than a stale hard-coded release number.

## 0.16.0 (2026-07-13)

### Added

- RFC-0019 external account/device key grants, schemas, deterministic golden
  and negative fixtures, and JS/Swift parity vectors.
- JS Core helpers for external envelope encryption, per-device grant issuance,
  signature/binding verification, in-memory decryption, and explicit zeroization.
- LoadPlan accepts only a runtime-verified external entitlement for account/org
  assets; structurally similar status objects no longer authorize loading.
- Reject authoring source directories at the public runtime API boundary;
  `planLoad`, `load`, `loadAsset`, and `loadAuthorized` now require a packaged
  `.kdna` file, including resolver-provided dependencies.
- Regenerate authorization conformance fixtures from packaged assets and keep
  source directories available only to authoring operations such as inspect,
  validate, pack, and unpack.
- Remove stale public format-generation wording and local coordination-path
  assumptions from protocol documentation and public audit scripts.
- Make release readiness fail for dirty inputs or when the selected version
  tag does not point to the current commit.

### Security

- Account/device envelopes never fall back to the password profile.
- Revoked, expired, tampered, digest/version/account/device mismatches fail
  closed before Runtime Capsule projection.

## 0.15.12 (2026-07-12)

**Single-format refactor + CBOR wire contract + Runtime Capsule.**

### Breaking changes

- Remove generation-qualified mimetype constants and source-directory helpers
  from the public API. Use `MIMETYPE`, `isKdnaSourceDir`, and
  `detectContainerFormat`.
- `detectContainerFormat` returns only `"kdna"` or `null`.
- Remove the parallel legacy container discriminator. The current contract is
  now represented solely by `format_version`.
- `payload.encoding` accepts only `"cbor"`. JSON payload bytes are rejected;
  there is no production JSON fallback.
- Version-qualified public APIs and the generation-qualified subpath export
  are removed. Use the stable APIs below.
- `kdna load --as=json` returns a Runtime Capsule instead of raw
  `{status, content}`.

### Added

- `REQUIRED_DIR_ENTRIES`, `readLayout`, `buildChecksums`, `load`, and
  `loadAsset` are the sole public container/loading APIs.
- `buildCapsule(loadResult, pre-cutover, profile, opts)` — wraps load output as
  `kdna.context.capsule` per `specs/runtime-capsule.md`.
- `parsePayloadEntry` — strict CBOR decoding for `payload.kdnab`.

### Fixes

- Producer/consumer encoding alignment: `dev-pack.js`, `studio.js` write CBOR;
  validation and loading decode CBOR, including encrypted envelopes.
- `loadAssetUnsafe` extends/deps processing occurs before Capsule wrapping.
- All test fixtures converted to CBOR; golden files regenerated.

## 0.15.11 (2026-07-03)

**Fix**: repair Core container dispatcher module resolution in the
published package layout.

- Corrects internal `src/container-dispatcher.js` imports so the dispatcher can
  load sibling `asset-reader` and container modules after npm packaging.
- Load Runtime schemas through package-relative static imports before falling
  back to disk discovery, so bundled server environments do not look for
  KDNA schemas in the host application directory.
- Add regression coverage for loading a source asset through the dispatcher
  from the package `src/` layout and for validating from a non-repository cwd.
- Fix webpack bundler warning: use `eval('require')` for ajv meta-schema import
  so webpack does not try to statically resolve the JSON file at build time.

No public API changes.

## 0.15.10 (2026-06-30)

**API**: export `parseSemver`, `compareSemver`, `satisfies` from public module.

These semver utilities were already used internally by kdna-core for dependency
resolution, but were not part of the public API. Exporting them allows consumers
(e.g. `@aikdna/kdna-cli`) to use the canonical implementation rather than maintaining
a parallel copy.

- **`parseSemver(v)`** — parse a semver string into `{major, minor, patch}` or `null`
- **`compareSemver(a, b)`** — compare two version strings, returns `< 0 | 0 | > 0`
- **`satisfies(version, range)`** — test a version against a range (`^`, `~`, `>=`, etc.)

No breaking changes. Purely additive.

## 0.15.9 (2026-06-28)

Asset inheritance (`extends` field, RFC #148).

- **`extends` field in `manifest.schema.json`**: assets may declare
  `extends: "@scope/name@^1.0.0"` (string) or `extends: { name, version }`
  (object). Distinct from `dependencies` (peer composition): `extends`
  creates a single-inheritance hierarchy where the child specialises the parent.
- **`planLoad` extends resolution**: when a `resolveAsset` callback is provided
  and the manifest declares `extends`, `planLoad` resolves the base asset and
  records `extends_chain` in the plan output. Non-blocking — missing base
  emits a WARNING issue, not a blocking error.
- **`loadAuthorized` passes `extends_chain`** from the plan to `loadAssetUnsafe`
  so the inheritance merge is applied at load time.
- **`loadAssetUnsafe` inheritance merge**: when `extendsChain` is non-empty, the
  base asset's content is loaded and merged with the child's content. Merge
  rules: child axioms override parent axioms with the same `id`; parent axioms
  not in child are inherited; same for boundaries (by `scope` text);
  `highest_question` falls back to parent if child omits it. Non-blocking.
- **`result.extends_chain`** and **`result.inheritance_applied`** fields added
  to load output when inheritance is applied.
- Establishes the inheritance resolution layer used by downstream trust-level validation.

## 0.15.8 (2026-06-28)

RAG namespace isolation (RFC #148).

- **`rag_namespace`** field added to each entry in `resolved_dependencies`.
  Format: `name@version` (or bare `name` when version is absent). Provides a
  stable scoped identifier for per-component namespace isolation.
- **`rag_isolation_policy`** object added to load output when
  `resolved_dependencies` is non-empty:
  `{ default: "fenced", cross_namespace_blocked: true, namespaces: [...] }`.
  Consumers MUST NOT mix content across namespaces without explicit permission.
- **`--as=prompt` namespace header**: each component section in multi-asset
  prompt output is now prefixed with `[NAMESPACE: name@version]` so RAG
  systems can attribute and isolate content per source component (per SPEC
  §13.8 source attribution).
- No breaking changes to existing single-asset load output or to
  `resolved_dependencies` shape (fields are additive only).

## 0.15.7 (2026-06-28)

Dependencies runtime. Supports semver-matching local/registry dependency resolution and topological sort-based loading order.

- **Dependencies manifest schema support**: Explicitly declared `"dependencies"` as a first-class manifest property.
- **Topological Sorting Resolver**: Added a robust, pure post-order DFS topological sorter with circular cycle, missing dependency, and version range mismatch checks.
- **Topological Prompt Composition**: Enabled recursive, multi-domain prompt composition and flat topological JSON return inside `loadAuthorized`.

## 0.15.6 (2026-06-28)

Bundle payload type. This historical release introduced the bundle
payload profile while the project was still using removed generation-labelled
container vocabulary.

- **Bundle asset_type support:** added `"bundle"` to `asset_type` enum and `VALID_ASSET_TYPE` check.
- **Schema support:** added the then-current bundle manifest shape. The sole
  current Runtime schema has since replaced it.
- **Bundle profile support:** added `kdna.payload.bundle` payload profile and validator.

## 0.15.5 (2026-06-28)

Audit follow-up closing 3 issues filed against this
repo (#145, #146, #147).

- **#145** The `compilePatterns` output for `misunderstanding`
  cards was already preserved (the container round-trip fix in 0.15.4
  carried `failure_risk` / `applies_when` / `does_not_apply_when`).
  The audit confirmed the fix is in place. No code change required;
  this entry documents the verification.
- **#146** The Studio CLI payload-card projection now
  infers a `type` for `payload.patterns` entries that omit it,
  by inspecting the field set. Misunderstandings (which have
  `wrong` + `correct`), terms (have `term` + `definition`),
  banned terms, patterns, and aesthetics are now all picked up.
  Truly unclassifiable entries are logged and skipped, never
  silently dropped. The fix lives in the consumer
  (`@aikdna/kdna-studio-cli` 0.8.6) rather than here.
- **#147** `buildSigningPayload` now excludes `build-receipt.json`
  and any entry under `reports/`, matching `buildContentDigest`.
  The prior omission meant a producer that signed with this code
  and a verifier that digested with `buildContentDigest` would
  compute two different byte strings and the signature would fail
  to verify. The exclusion set is now a single source of truth.
  `docs/CANONICALIZATION.md` updated to spell out the rule and
  warn producers/verifiers that any new exclusion MUST be added
  to both paths in the same change.

## 0.15.4 (2026-06-28)

Audit follow-ups (2026-06-28 round-trip verification). This release
keeps the canonicalisation paths in sync across producers (studio-cli
`manifestForSigning`, kdna-cli `publish.js#manifestForSigning`,
kdna-studio-core `buildPayload`, kdna-core's own verifier) so a
signature generated by one tool is accepted by every other.

- **manifestForSignature now recursively strips `authoring.content_digest`.**
  Prior version only stripped the top-level content_digest. The digest
  builder (`manifestForDigest`) has always stripped the nested field
  too, so a manifest that contained an `authoring` block with a
  `content_digest` would hash differently for signing vs. digest and
  report a false-positive verification failure.
- **asset-reader canonicalisation is now the single source of truth**
  for the list of fields the signing payload excludes. Documented
  in `docs/CANONICALIZATION.md`.

## 0.15.3 (2026-06-27)

- Fix: `renderPromptItem` now includes the boundary card branch. The previous
  0.15.2 release (ee20c5e) bumped package.json and added a CHANGELOG entry
  without including the source change to `src/container/index.js`; this release
  ships the boundary rendering change from 46047fb.
  Verified end-to-end: `kdna-studio card add boundary` with
  non-empty `scope` + `out_of_scope` → `kdna load` now prints
  `in scope: X; out of scope: Y` instead of the UUID `id`.

## 0.15.2 (2026-06-27)

- Fix: `renderPromptItem` now renders boundary cards as
  `in scope: X; out of scope: Y; exceptions: ...` instead of
  falling through to the UUID `id`. The previous behavior made
  boundaries unreadable in `kdna load --as=prompt` output. Empty
  boundaries now surface as "(boundary card with empty scope)"
  rather than the UUID, so authors can spot missing content.
- Fix (safety): the last-resort fall-through when no field
  matches returns `(unrendered card: <type>)` instead of the
  UUID `id`, so any unrecognized card shape is visible.

## 0.15.1 (2026-06-27)

- Fix: package.json `files` array now includes `CHANGELOG.md`. The
  0.15.0 tarball was published without the changelog, leaving
  consumers with no way to read release notes from `npm install`.
  Adding it now is a no-op for code but resolves the docs gap.

## 0.15.0 (2026-06-27)

- Add scrypt password profile `kdna.encryption.password.scrypt` (ADR-007)
  - encryptProtectedEntryScrypt / decryptProtectedEntryScrypt (zero new deps, Node crypto.scryptSync)
  - AES-256-GCM + AES-256-KW envelope encryption, same CEK model as RFC-0008
  - scrypt N=32768 r=8 p=1, 32B KEK, 16B random salt
  - planLoad inferEntitlementProfile detects scrypt profile
  - decrypt dispatch routes Argon2id vs scrypt by envelope profile field
  - recovery slot deferred to 0.2; 0.1: single password slot
- Add `conformance:canonical` npm script

## 0.14.0 (2026-06-25)

- Add unified container dispatcher (`readAsset` → `CanonicalAssetModel`)
- Add `loadAuthorized` decryption orchestration (`opts.password`, `opts.decryptEntry`)
- Add encrypted payload detection in `runValidate` (backward compatible)
- Add cross-language golden vectors (`test-vectors/golden-vectors.js` — 8/8)
- Add canonical conformance suite (`conformance/canonical-conformance.mjs` — 13/13)
- Clear deprecated `registry/domains.json` private entries
- Add symmetric compact rendering and scenario null consistency
- Add `engines.node >=18.0.0`

## 0.13.3 (2026-06-22)

- Fix: index profile includes max_tokens_hint
- Fix: compact profile falls back to full_statement for TBD placeholders

Packages: `@aikdna/kdna-core`

## 0.13.2 (2026-06-21)

### Fixed

- Compact boundary projection now correctly preserves `applies_when`, `does_not_apply_when`, and `failure_risk` fields across all load profiles. These axiom governance fields are required by `kdna-loader` for domain routing decisions and were being dropped in compact mode under certain manifest configurations.
- Cross-platform test stability: Node test glob patterns are now compatible with both macOS and Linux filesystem sort orders.
- Hash library compatibility: `@noble/hashes` replaces Node-only crypto for digest operations, maintaining Node 18 compatibility without native module binding requirements.

### Changed

- Public API boundary hardened: `loadKDNA`, `loadKDNASync`, `inspectKDNA`, and `inspectKDNASync` now enforce the asset-first contract — callers must pass `.kdna` files or asset handles, not raw directory paths.
- Examples in README and inline docs reference the packaged `.kdna` path rather than source directories.
- First-run contract tightened: exported symbols, error codes, and validation gate names are now part of the stable API surface.

---

## 0.13.1 (2026-06-21)

### Fixed

- **Compact boundary projection preserved.** The `planLoad` function and `loadAuthorized` shim now pass through the full axiom governance projection (applies_when, does_not_apply_when, failure_risk) even when the load contract is not present in the manifest. Prior versions could strip these fields under compact profile, breaking domain routing for `kdna-loader`.
- Digest matching now tolerates `sha256:` prefix in both `manifest_digest` and `payload_digest` checksums entries. Previously, a leading `sha256:` prefix was treated as part of the hex digest, causing false mismatches.

### Changed

- Public API provenance and profile split clarified: `loadKDNA` / `loadKDNASync` are the stable entry points for runtime consumers. Lower-level `generation-qualified layout reader`, `runValidate`, and `planLoad` are exported for advanced tooling but carry no backward-compatibility guarantee.
- Access enum values normalized everywhere: `public`, `licensed`, `remote`. Legacy aliases (`open` → `public`, `protected` → `licensed`, `runtime` → `remote`) are mapped transparently with an info-level issue in the LoadPlan.
- `verifyAsset` / `verifyAssetSync`, `verifyDigest` / `verifyDigestSync`, and `verifySignature` / `verifySignatureSync` are now documented as the stable verification API surface.

---

## 0.13.0 (2026-06-19)

### Added

- **Authorization LoadPlan contract.** The `planLoad(inputPath, opts)` function returns a structured LoadPlan before any judgment content is decrypted or emitted. The LoadPlan reports:
  - `asset_id`, `asset_uid`, `title`, `version`, `judgment_version`
  - `access` model (`public` | `licensed` | `remote`)
  - `entitlement_profile` (`password`, `local_receipt`, `account`, `org`, `purchase_receipt`, `device_bound`)
  - `state` (`ready` | `needs_password` | `needs_license` | `needs_account` | `needs_org_auth` | `expired_grace` | `offline_grace` | `denied` | `invalid` | `needs_runtime`)
  - `required_action` (`load` | `enter_password` | `install_receipt` | `sign_in_or_activate` | `renew_entitlement` | `sync` | `contact_issuer` | `connect_runtime` | `block`)
  - `can_load_now` boolean — the single decision point for product consumers
  - `projection_policy` (`none` | `minimal` | `remote`)
  - `checks` block with per-gate validation results
  - `issues` array with structured error codes (`KDNA_FORMAT_INVALID`, `KDNA_INTEGRITY_DIGEST_FAILED`, `KDNA_AUTH_PASSWORD_REQUIRED`, `KDNA_AUTH_ENTITLEMENT_REQUIRED`, `KDNA_ACCESS_MODE_UNKNOWN`, etc.)
  - `input_fingerprint` capturing the source digest, has-password signal, and entitlement status for cache keying
  - `source.kind` and `source.path` indicating whether the input was a source directory or `.kdna` container
- **`loadAuthorized(inputPath, opts)`** — a higher-level loader that calls `planLoad` first and blocks load when `can_load_now` is false. Throws `KDNA_LOAD_NOT_AUTHORIZED` with the first issue's code. This is the recommended entry point for agent runtimes.
- **`loadAsset(inputPath, opts)`** — renders judgment content into agent-ready prompt text. Supports profiles (`index`, `compact`, `scenario`, `full`) and output formats (`json`, `prompt`). The `prompt` format produces a flat text block suitable for agent context windows with proper axiom applicability rendering.
- **KDNA Core inspect module.** `inspect(inputPath)` returns a content-neutral manifest summary including `asset_id`, `asset_uid`, `kdna_version`, `payload_encrypted`, `profile`, `load_contract_default_profile`, and signature count. Output is always JSON. Banned terms (`trusted`, `recommended`, `high_quality`, `officially_approved`) are enforced by an automatic assertion.
- **KDNA Core validate module.** `validate(inputPath)` runs four independent gates:
  1. **Format gate:** required entries present (`mimetype`, `kdna.json`, `payload.kdnab`), mimetype content correct, lineage is an object not an array
  2. **Schema gate:** `kdna.json` against `manifest.schema.json` via AJV 2020-12
  3. **Payload gate:** `payload.kdnab` against `payload-profile.schema.json`
  4. **Checksums gate:** when `checksums.json` is present, computed digests are compared against declared values for `kdna.json`, `payload.kdnab`, and the combined asset digest
- **KDNA Core pack module.** `pack(sourceDir, outputPath)` produces a canonical-order `.kdna` container: fixed DOS epoch timestamps, alphabetical entry order, mimetype first (STORED, method 0). Package bytes are reproducible with one pinned packer toolchain and compressor; DEFLATE output may differ across compressors or zlib versions.
- **KDNA Core unpack module.** `unpack(inputPath, outputDir)` extracts a `.kdna` container to a directory with path-traversal protection.
- **Container security hardening.** ZIP reader enforces:
  - Maximum container size (25 MiB), max entries (128), max entry size (5 MiB), max total uncompressed (12 MiB)
  - Max compression ratio (100:1) to prevent zip bombs
  - Max JSON depth (64), max array length (10,000), max string length (1 MiB)
  - Entry name normalization (NFC Unicode, no backslash separators, no absolute paths, no `..` traversal)
  - Duplicate entry rejection
  - Symlink and device/special file rejection
- **Digest matching verification.** When `checksums.json` includes `manifest_digest`, `payload_digest`, or `asset_digest`, the validate module computes actual SHA-256 hashes and compares them. Mismatch produces a `KDNA_INTEGRITY_DIGEST_FAILED` issue.
- **Load contract validation.** When the manifest includes a `load_contract` block, it is validated against `load-contract.schema.json`. A missing load contract is not an error — it simply means no specialization.
- **Dual CJS/ESM exports.** `src/index.js` (CommonJS) and `src/index.mjs` (ES module) with matching `exports` map. The pre-cutover module is also available at `@aikdna/kdna-core/pre-cutover`.
- **TypeScript declarations.** `src/types.d.ts` exports type definitions for the stable public API surface.

### Changed

- **Pre-cutover is the only active format path.** The later pre-cutover reader (`readDataMapSync`, `readDataMap`) remains in the codebase for migration compatibility but is no longer the default path. All new integrations should use the pre-cutover API: `inspect`, `validate`, `planLoad`, `loadAuthorized`.
- `validate` and `planLoad` reject later pre-cutover containers (`application/vnd.aikdna.kdna+zip`) with a format error.
- Access model normalized to the three-tier `public` | `licensed` | `remote` enum. The LoadPlan maps legacy values transparently with an info-level issue.
- Container format detection (`detectContainerFormat`) reads only the first central-directory entry to determine pre-cutover vs later pre-cutover, preventing malicious later entries from causing format confusion.

### Removed

- Legacy pre-cutover compatibility shims removed. later pre-cutover is the only legacy format and is handled through the existing `asset-reader.js` module.
- `readDataMapSync` / `readDataMap` deprecated for new use. Use `planLoad` + `loadAsset` for runtime loading or `validate` + `inspect` for diagnostics.
