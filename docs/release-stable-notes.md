# Stable distribution change notes

These notes describe the reviewed stable distribution candidates. Publication
requires the exact source, retained artifacts and independently approved release
record. Registry acquisition and downstream adoption are separate observations.

## Core 0.39.3

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.16.0`
  while preserving identical Container `0.6.0` binary framing, A/C/E/`ir_digest`,
  RFC-0018 encryption, and RFC-0024 Tier-1 semantics.

## Read 0.16.0

- Adds deterministic `cacheStable: true` projection across `compactReadResult`,
  `projectAssetOverview`, `composeMultiAssetCatalog`, and
  `composeMultiAssetSelection` using a browser-safe pure-JS FIPS 180-4 SHA-256
  RFC 8785 JCS `catalog_digest` (recomputed after budget degradation) and
  deterministic `expand_target` pointers with zero per-call UUID drift.
- Adds lossless `kdna.read.wire/2` flattening (`wireDedup: true`),
  `composeMultiAssetSelection` (`kdna.read.multi-selection/1`), and
  `compactTrustBadge`, preserving Tier-0 boundaries, misuse, exceptions,
  conditions, `highest_question`, `value_order`, judgment prose, `reasons`,
  and mandatory brake closures.
- Protects `calibration` reasons, `decision_rule` method components, and
  `qualification_refs`-referenced materials across RFC-0005 budget degradation
  with monotonic rollback and fixed-point `floorBytes` convergence, and surfaces
  sparse `has_calibration` catalog cues. Pairs with exact Core `0.39.3`.

## Core 0.39.2

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.15.2`
  while preserving identical Container `0.6.0` binary framing, A/C/E/`ir_digest`,
  RFC-0018 encryption, and RFC-0024 Tier-1 semantics.

## Read 0.15.2

- Adds unified multi-asset catalog composition (`composeMultiAssetCatalog`,
  `MULTI_CATALOG_CONTRACT = "kdna.read.multi-catalog/1"`, `MULTI_ASSET_SAFETY_GATE`,
  `sanitizeMultiAssetFileLabels`, and recursive `stripVolatileKeysFromAssetEntry`):
  hoists a single `["request_id", "snapshot_ids"]` pair to the trailing tail (`>= 99.5%`
  cross-turn prompt-cache shared prefix vs `~38.5%` naive concatenation), preserves honest
  `compact: false` body views, and sanitizes host/OS-username paths without mutating
  Container `0.6.0` bytes. Pairs with exact Core `0.39.2`.

## Core 0.39.1

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.15.1`
  and updates single-source `schema/quality-contract.json` (`when_cjk_char_weight: 0.5`)
  while preserving identical Container `0.6.0` binary framing, A/C/E/`ir_digest`,
  RFC-0018 encryption, and RFC-0024 Tier-1 semantics.

## Read 0.15.1

- Sets CJK character weighting (`CATALOG_WHEN_CJK_WEIGHT = 0.5`, 24 CJK chars
  per 12-unit `when` window) in `extractCatalogWhenCue` / `catalogWhenTotalWeight`
  to eliminate false-positive Chinese catalog cue truncation on real bilingual
  assets while staying byte-identical with `kdna lint --catalog-preview`.
- Adds safety-brake abstention and zero-selection state machine routing invariants in `catalog_routing_summary`
  (`routing_guidance.abstain_safety_gate`, `zero_selection_states`, and bounded
  `asset_boundaries` without mutating human `asset.scope` or Container `0.6.0`
  bytes). Pairs with exact Core `0.39.1`.

## Core 0.39.0

- Enables RFC-0024 Tier-1 `deflate-raw` framing by default on plaintext Container
  `0.6.0` writes (with explicit `compression: 'none'` / `uncompressed: true`
  opt-out while keeping protected containers uncompressed by default) and adds a
  SHA-256-verified plaintext local read-only index cache
  (`~/.cache/kdna/<sha256-A>.idx`) with symlink/traversal refusal, atomic
  `0700`/`0600` writes, bounded LRU, and strict zero-cache protection for
  encrypted assets.
- Raises non-breaking capacity limits (`strict-input`/CBOR arrays `10k -> 100k`,
  runtime `components_per_payload` `1024 -> 4096` preserving `definition_digest`,
  `LIMITS.total` `24 MiB -> 64 MiB`) while enforcing the `16 MiB` compressed
  container ceiling and `<=100x` ZIP-bomb fail-closed defense, and bumps
  `schema/quality-contract.json` to `1.1.0` (`highest_question_form` and
  `catalog_routing` thresholds). Pairs with exact Read `0.15.0`.

## Read 0.15.0

- Pairs with exact Core `0.39.0`, carrying full compatibility with default
  RFC-0024 Tier-1 plaintext containers, the verified plaintext index cache, and
  the raised `64 MiB` aggregate logical decoded cap / `100k` collection bounds
  while keeping Container `0.6.0` A/C/E/`ir_digest`, mandatory closure brakes,
  and `kdna.read/0.7.0-candidate` semantics unchanged.

## Core 0.38.1

- Eliminates per-frame `fd.read` syscall loops on uncompressed STORED `0.6.0`
  section frames in `section-structure.js` and `section-loaded-validation.js`,
  cutting cold read wall latency 7×–14.8× while preserving exact range digests.
- Applies profiled lossless read-path speedups across `kdna-core` (with
  `browser-native` parity), aligns `protected-source-opening.js` runtime limits
  with the unified `16 MiB` entry / `24 MiB` total ceiling, and keeps Container
  `0.6.0` binary format, A/C/E/`ir_digest`, and RFC-0018 encryption unchanged.
  Pairs with exact Read `0.14.1`.

## Read 0.14.1

- Moves volatile `request_id` and `snapshot_id` to the trailing JSON keys across
  all `compact-view.js` builders and degrade retries for prompt-cache prefix
  stability (zero degrade drift), and upgrades side-channel WeakMaps to
  `Symbol.for` shared channels for cross-bundle interoperability.
- Fixes English Step 1 `catalog` `when` cue word weighting and language-aware
  segmentation, raises `MAX_BYTES` to `24 MiB`, slims `exact_selection`
  compact payloads (adding `truncated`, `omitted_fields`, conditional
  `full_read_hint`, and `includeExamples` while preserving 100% of 1-hop/2-hop
  conflict brakes and monotonic degrade floors), and generalizes
  `REALITY_FIRST_PREAMBLE`. Pairs with exact Core `0.38.1`.

## Core 0.38.0

- Publishes the single-source authoring quality contract (`schema/quality-contract.json`
  and `specs/authoring-quality-contract.md`) establishing separate `FORMAT_VALID`,
  `CRAFT_CHECKED`, and `HUMAN_APPROVED` gates with calibrated focus-length rules
  that exclude punctuation and whitespace.
- Upgrades legacy `0.1.0` templates and authoring prompt to Container `0.6.0` /
  `kdna.draft/1` and removes the stale bundled `skills/kdna-loader` copy.
  Container `0.6.0` binary format, A/C/E/`ir_digest`, and RFC-0018 encryption
  remain unchanged and backward-compatible. Pairs with exact Read `0.14.0`.

## Read 0.14.0

- Adds deterministic, backward-compatible Step 1 `catalog` routing cues (`when`
  projected from `scope.statement` using `Intl.Segmenter` Chinese word-boundary
  truncation, plus `section`, sparse brake flags `has_conflict` / `has_qualify` /
  `has_exception`, `has_boundary`, and `catalog_routing_summary`) so human
  `focus` questions stay concise without losing blind-selection routing signal.
- Slims `compactReadResult` single-judgment closure payloads (~36–41% smaller on
  real assets) by deferring verbose auxiliary metadata and duplicate peer fields
  while preserving the full RFC-0005 Tier-0 safety floor (selected bodies,
  mandatory `conflict`/`qualify`/`support` brake edges, boundaries, exceptions,
  and misuse warnings). Pairs with exact Core `0.38.0`.

## Core 0.37.18

- Unifies the Container `0.6.0` decoded entry ceiling to `16 MiB` (total
  `24 MiB`) across Node, browser, protected capture, and schema definitions
  while keeping the outer ZIP (`25 MiB`) and protected `payload.kdnab`
  (`24 MiB`) caps enforced.
- Stamps RFC-0024 Tier-1 containers with `RFC0024_TIER1_MIN_LOADER_VERSION`
  (`0.37.17`) across browser/Node creation and source repacking so Tier-1
  containers remain backward-compatible with `0.37.17` loaders and
  byte-deterministic across patch releases, while raising the loader version
  coordinate to `0.37.18`.
- Hardens `protected-host-crypto.js` key-slot validation (`0..15`) fail-closed.
  Pairs with exact Read `0.13.12`.

## Read 0.13.12

- Carries the sibling Core `0.37.18` exact peer and exports
  `REALITY_FIRST_PREAMBLE` from `@aikdna/kdna-read/compact-view` alongside the
  unified `16 MiB` Container `0.6.0` entry ceiling. Pairs with exact Core
  `0.37.18`.

## Core 0.37.17

- Implements RFC-0024 deterministic container compression: opt-in Tier-0
  `deflate-raw` section members and Tier-1 per-frame
  `strict-cbor-frames-compressed/1`, with every default still STORED and
  byte-identical to `0.37.16`. Decompression is bounded on the container,
  frame-graph, capture and inspector paths before bytes reach a reader.
- Raises the package coordinate to `0.37.17`, matching
  `RFC0024_TIER1_MIN_LOADER_VERSION`, so this loader admits the Tier-1
  containers it stamps while published `0.37.16` keeps rejecting them. Pairs
  with exact Read `0.13.11`.

## Read 0.13.11

- Carries the sibling Core `0.37.17` exact peer and the RFC-0024
  section-aware reading path. Section frames are inflated with strict bounds;
  containers without opt-in compression keep their existing STORED bytes.
  Pairs with exact Core `0.37.17`.

## Core 0.37.16

- Exports zero-`fs` / zero-`@noble` browser subpaths
  `@aikdna/kdna-core/creation-sections-browser` (`createSectionAssetBytes`,
  `createSectionChecksumsBytes`) and `@aikdna/kdna-core/protected-host-crypto`
  (`protectSectionBytesWithHostCrypto`,
  `openProtectedSectionBytesWithHostCrypto`,
  `produceProtectedSectionRevisionBytesWithHostCrypto`) plus scalar
  `@aikdna/kdna-core/version`, eliminating runtime `package.json` metadata
  inlining in browser bundles.
- Hardens `KdnaAssetReader` (`src/asset-reader.js`) with bounded
  `maxOutputLength` (`KDNA_ZIP_ENTRY_TOO_LARGE`) inflation protection, enforces
  strict integer `slotIndex` bounds in `protection-crypto.js`, and removes dead
  unimported `src/validate-pure.js`. Pairs with exact Read `0.13.10`.

## Read 0.13.10

- Adds optional `maxInlineBrakeHops` transitive closure hop-folding to
  `compactReadResult` (`@aikdna/kdna-read/compact-view`), folding distant
  transitive mandatory peers (`hop > maxInlineBrakeHops`) into
  `folded_transitive_judgments` while scoping `loaded_judgment_ids` strictly to
  inline-delivered judgment bodies and keeping Canonical IR `mandatory_closures`
  and `ir_digest` unchanged.
- Replaces static `package.json` imports in `installation.js` and
  `protection-node.js` with scalar version metadata while preserving Node
  disk-installation mismatch detection. Pairs with exact Core `0.37.16`.

## Core 0.37.15

- Synchronizes exact-peer stable coordinate binding with `@aikdna/kdna-read@0.13.9`
  while preserving identical canonical container and IR semantics.

## Read 0.13.9

- Exports single-call bounded `projectAssetOverview` (`kdna.read.overview/1.0.0`)
  from `@aikdna/kdna-read/compact-view`, returning orientation metadata, trust
  summary, sections/catalog, worldview, `value_order`, boundaries/misuse, conflicts,
  and lightweight headers for revisions, shared declarations, sources, and examples
  (including `adopted_judgment_ids`) in one round-trip with plaintext and unlocked
  protected parity under hard `maxBytes` (`reject` | `degrade`).
- Adds deterministic `loaded_judgment_ids` (selected union surviving related
  judgments) to `compactReadResult`, updates `deferred_summary` example metadata
  on protected reads without extra expansions, and extends target-only compact
  expand handling to `source` and `reason` targets.

## Core 0.37.14

- Replaces linear reference scans with pre-indexed mandatory adjacency maps in
  Node and browser retained-plan closure resolution while preserving identical
  canonical bytes. Pairs with exact Read `0.13.8`.

## Read 0.13.8

- Upgrades compact model projection (`kdna.read.compact/1.2.0`) with lossless
  deduplication, scoped peer attachments, orientation/trust metadata, target-only
  expand mode, and opt-in RFC-0005 safety-floor degradation (`budgetStrategy:
  'degrade'`).
- Restores `reducibleMember` parity for password-protected browser reads, fixes
  `revision` node projection, and adds optional `artifact_digest` handle
  disambiguation across multi-edition assets sharing `(asset_id, version)`.

## Core 0.37.13

- Keeps historical cross-asset replacement coordinates in retained section
  reads and pairs with exact Read `0.13.7`.

## Read 0.13.7

- Exports the compact model projection for Node and browser clients.
- Reads judgments with historical external replacement pointers without
  resolving the replacement and still refuses missing required material.

## Core 0.37.12

- Replaces oversized generated validator files with a strict-CSP, zero-eval
  schema runtime (~95% npm unpacked size reduction), hardens RFC-0018 key
  wrapping with native `id-aes256-wrap`, enforces
  `compatibility.min_loader_version` before `0.6.0` manifest schema validation
  across Node, bytes, browser, source, and protected admission routes, and
  returns bounded structured diagnostics on `SECTION_TYPED_SHAPE`,
  `METADATA_*_SHAPE`, and `READ_CORE_INVALID` failures. Pairs with exact Read
  `0.13.6` from the same reviewed source commit.
- Core `0.37.11` remains published under its own identity; its immutable tarball
  keeps the bytes it shipped with.

## Read 0.13.6

- Moves the exact Core peer pin to `0.37.12`, switches section/retained
  validators to the strict-CSP zero-eval runtime, preserves mandatory-closure
  `scope`, `boundaries`, `exceptions`, and `misuse` fields in `--view body`
  reduced closure entries, surfaces compact `content.deferred_summary` in
  `--view body`, enriches L0 `catalog` responses with optional
  `content.catalog_overview` (`title`, `display_name`, `version`,
  `highest_question`, `kdna.reading-sections/1` `sections`, and
  `deferred_counts`), and forwards `LOADER_VERSION_UNSUPPORTED` as
  `READ_UNSUPPORTED_VERSION` with structured diagnostics.
- Read `0.13.5` remains published under its own identity; previously published
  coordinates and companion pins are unchanged.

## Core 0.37.11

- Migrates canonical `r2_semantics.method_roles` to language-neutral ASCII
  identifiers while retaining full admission compatibility for legacy Chinese
  role identifiers, adds optional human-readable `name` metadata on structural
  `Material`, `ScopedDeclaration` and `SourceRef` entities, and lazy-loads
  section validators with sub-second cold-start admission. Pairs with exact Read
  `0.13.5` from the same reviewed source commit.
- Core `0.37.10` remains published under its own identity; its immutable tarball
  keeps the bytes it shipped with.

## Read 0.13.5

- Moves the exact Core peer pin to `0.37.11`, aligns generated `RoleName` and
  entity-name section schemas, and lazy-loads generated section/retained
  validators on first read invocation.
- Read `0.13.4` remains published under its own identity; previously published
  coordinates and companion pins are unchanged.

## Core 0.37.10

- Adds native `0.6.0` `ProtectedManifest06Candidate` container admission and
  retained section reading in `/protected-browser` and
  `/protected-sections-browser` alongside the base `0.5.0` tuple, requiring
  exact origin-to-request tuple equality. Pairs with exact Read `0.13.4` from
  the same reviewed source commit.
- Core `0.37.9` remains published under its own identity; its immutable tarball
  keeps the bytes it shipped with.

## Read 0.13.4

- Moves the exact Core peer pin to `0.37.10` and adds `0.6.0`
  `ProtectedManifest06Candidate` tuple projection and expansion-handle binding
  in `/protected-sections-browser` alongside the base `0.5.0` tuple.
- Read `0.13.3` remains published under its own identity; previously published
  coordinates and companion pins are unchanged.

## Core 0.37.9

- Distribution-coordinate patch: pairs with Read `0.13.3` from the same reviewed
  source commit. The generated package-set descriptor version fields and
  contract preimages follow the new coordinate. No runtime, schema-shape, rule,
  diagnostic or capability behavior changes.
- Core `0.37.8` remains published under its own identity; its immutable tarball
  keeps the README bytes it shipped with.

## Read 0.13.3

- Moves the exact Core peer pin to `0.37.9` and prepares the release for
  provenance-bearing publication. Read-route behavior, projection, contract
  rules and previously published coordinates are unchanged.
- Read `0.13.2` remains published under its own identity; its registry record
  has no `gitHead` or provenance attestation, and that historical fact is not
  rewritten by this candidate.

## Core 0.37.8

- Distribution-coordinate and packaged-README patch: ships the corrected
  README text in the tarball and pairs with Read `0.13.2` from the same reviewed
  source commit.
- The generated package-set descriptor version fields and contract preimages
  follow the new coordinate. No runtime, schema-shape, rule, diagnostic or
  capability behavior changes.
- Core `0.37.7` remains published under its own identity; its immutable tarball
  keeps the README bytes it shipped with.

## Read 0.13.2

- Moves the exact Core peer pin to `0.37.8` so the paired release can be
  published from the same reviewed source commit, and ships the corrected
  packaged README.
- Read-route behavior, projection, contract rules and previously published
  coordinates are unchanged.

## Core 0.37.7

- Publishes the merged source-migration tree: the new, explicit
  `kdna.source-migration/0.1.0-candidate` route reads exactly the current
  container `0.5.0` public source generation and writes an admitted `0.6.0`
  container with a confirmed `representation_origin`. Historical tuples,
  protected sources and extension members are refused by name; the Read and
  classic admission paths are unchanged and never convert implicitly.
- Carries the regenerated contract preimages and the added migration module in
  the bundled public contracts; every previously published coordinate keeps its
  bytes, and the compiled classic tuple keeps its identity.
- Pairs with Read `0.13.1` from the same reviewed source commit.

## Read 0.13.1

- Moves the exact Core peer pin to `0.37.7` so the paired release can be
  published from the same reviewed source commit. Read-route behavior is
  unchanged; no previously published coordinate changes bytes.

## Core 0.37.6

- Re-publishes the same Core content from the corrected reviewed source commit
  so that the paired Read `0.13.0` release can be published from the same
  commit. Apart from the version coordinate itself nothing moves: the generated
  package-set contract and package manifests declare the exact Read peer
  `0.13.0`, and the compiled browser/Node tuple keeps its identity.
- New installations pairing with Read `0.13.0` should use this coordinate;
  `0.37.5` remains published and valid on its own, and every earlier published
  coordinate and preview tag stays in place.

## Core 0.37.2

- Includes the current public contract exports and generated native-sections
  contract, derived from the maintained semantic source with checked preimages.
- Makes path, Node byte and browser byte admission classify short ZIP prefixes,
  damaged containers and foreign-family input consistently. Non-file paths,
  including a FIFO without a writer, reject before authorization without blocking.
- Retains separate compiled-container and native-sections contracts, explicit
  Host authority, snapshot identity, bounded resources and disclosure state.
  Diagnostics do not provide accepted content or execution authority.
- Uses stable distribution coordinates with Read `0.11.3`; protocol and contract
  versions retain their own identities. Browser decryption remains a trusted Host
  responsibility. Product acceptance and platform coverage require their own
  evidence.

## Core 0.37.5

- Issues the deferred retained-plan target for every selection-closure member
  the paired Read reduction may deliver as a reduced entry behind its own
  expansion handle, so one session can resolve and expand the member under the
  reader's complete admission. The change is additive: existing request
  semantics, the plan tuple and admission behavior are unchanged, and a plan
  that mints no handles is untouched.
- Moves the distribution coordinate together with its paired companion: the
  generated package-set contract and the package manifests declare the exact
  Read peer `0.13.0`.
- Changes no protocol, contract or capability: the compiled browser/Node tuple
  keeps its identity, browser decryption remains a trusted Host responsibility
  and no Host is activated.
- Leaves Core `0.37.2`, `0.37.3`, `0.37.4` and every published preview tag in
  place: an installed combination keeps working until its owner chooses to move.

## Read 0.13.0

- Reduces the exact-selection body surface with `kdna.read.model-view/0.2.0`:
  non-selected judgment members the closure reaches fold to their focus, core
  expression and meaning markers behind the reader's own expansion handles;
  selected judgments keep their full body, and relationship bodies are carried
  once with reference entries naming them. A member with no issued handle keeps
  its full body, a mixed delivery refuses rather than guessing, and the full
  printed view carries no reduction machinery and no field-level difference
  from the previous surface.
- Resolves expansion handles by id within the session that issued them: an
  unknown, stale, expired or foreign-snapshot handle is refused explicitly
  instead of being used, and resolution grants nothing by itself — using a
  handle still passes the reader's complete admission.
- Keeps the compiled and native-sections Read contracts `kdna.read/0.6.4` and
  `kdna.read/0.7.0-candidate`, and declares the exact Core peer `0.37.6`. Read
  `0.12.0` and `0.12.1` and their published artifacts stay available, and
  adoption remains its own evidence.

## Core 0.37.4

- Adds the read-only `getMethodRoleTable()` accessor on the `./components`
  subpath: a fresh deeply frozen copy of the current per-term method-role
  vocabulary (`kdna.r2-semantics/1`) that admission checks, so an authoring
  client can explain a method-role rejection without copying the vocabulary or
  provoking one first. The accessor answers no admission question and decides
  nothing.
- Moves the distribution coordinate together with its paired companion: the
  generated package-set contract and the package manifests declare the exact
  Read peer `0.12.1`.
- Changes no protocol, contract or capability: the compiled browser/Node tuple
  keeps its identity, browser decryption remains a trusted Host responsibility
  and no Host is activated.
- Leaves Core `0.37.2`, `0.37.3` and every published preview tag in place: an
  installed combination keeps working until its owner chooses to move.

## Read 0.12.1

- Moves the distribution coordinate only: an exact peer move to
  `@aikdna/kdna-core@0.37.4` with no export, contract or behavior change.
- Keeps the compiled and native-sections Read contracts `kdna.read/0.6.4` and
  `kdna.read/0.7.0-candidate`; Read `0.12.0` and its published artifact stay
  available, and adoption remains its own evidence.

## Core 0.37.3

- Moves the distribution coordinate only, so that Core and Read are published
  from one reviewed commit and one exact pair. The generated package-set contract
  and the package README declare the exact Read peer `0.12.0`.
- Changes no protocol, contract or capability: the compiled browser/Node tuple
  core `kdna.core/0.8.2`, container `0.5.0`, payload `0.5.1`, canonical IR
  `0.6.1` and Read `kdna.read/0.6.4`, and the native section tuple container
  `0.6.0` / Read `kdna.read/0.7.0-candidate`, keep their identities. Browser
  decryption remains a trusted Host responsibility and no Host is activated.
- Leaves Core `0.37.2`, Read `0.11.3` and every published preview tag in place:
  an installed combination keeps working until its owner chooses to move.

## Read 0.12.0

- Exports the model view projection. A consumer that asks for the default surface
  receives the author body — declarations, catalog, selected judgments, closure,
  references, relationships, missing material, provenance and asset capability —
  plus one fingerprint carrying the asset, snapshot and request identity and the
  observed A/C/E digests. The target index and the expansion handles are the only
  content keys the default surface moves, and the fingerprint names them as
  omitted together with a recovery request.
- Removes nothing from the full view: the same read re-requested with
  `view: 'full'` returns every envelope and content field in one call. A
  rejection, a no-body control or a transport failure reaches the caller
  verbatim; an envelope or content shape this projection has not been taught is
  refused rather than silently reduced. The projection observes nothing and
  performs no read, validation or authorization of its own.
- Keeps the compiled and native-sections Read contracts `kdna.read/0.6.4` and
  `kdna.read/0.7.0-candidate`, and declares the exact Core peer `0.37.3`. Read
  `0.11.3` and its published artifact stay available; publication establishes the
  coordinate, and adoption and task quality require their own evidence.

## Read 0.11.3

- Uses exact Core peer `0.37.2` for compiled and native-sections Read through their
  respective versioned contracts, including the existing ordinary and Host-unlocked
  browser section path.
- Keeps selection, required support closure, budgets, expansion and confirmed
  delivery explicit. Reopening requires fresh authority and handles.
- Supports the reviewed native CLI `0.39.0` graph. Studio's compiled-container
  route remains separately checked; a distribution version does not merge the
  two container families or establish Reader product acceptance.
