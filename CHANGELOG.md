# Changelog

## Unreleased

- Add `F-10` unified multi-asset catalog composition (`kdna.read.multi-catalog/1`) in `@aikdna/kdna-read` (`composeMultiAssetCatalog`, `stripVolatileKeysFromAssetEntry`, `MULTI_CATALOG_CONTRACT`, `MULTI_ASSET_SAFETY_GATE`) and the Python SDK (`kdna.read_multi_catalog`, `compose_multi_asset_catalog`, multi-asset `render_prompt`): recursively strips per-asset volatile keys (`request_id`, `snapshot_id`, `handle_id`, duplicate `precedence_notice`) and sanitizes absolute host paths to basenames, hoisting a single `("request_id", "snapshot_ids")` pair to the trailing tail (`>= 99.5%` cross-turn prompt-cache shared prefix) with honest `compact=false` contract headers and cross-asset F-01 safety-brake routing guidance.
- Implement the RFC-0021 M1 asset signature track (`kdsig.ed25519`,
  pre-release candidate): an optional top-level `signature.kdsig` bundle whose
  Ed25519 signature covers the canonical content digest
  (`kdsig.ed25519:0.1.0:<content_digest>` signing payload). Signing and
  offline fail-closed verification land in the JavaScript Core
  (`signKDNA`/`verifyKDNASignature`, `signContainerBytes`, validation gate,
  LoadPlan `signature_valid`/`signature_state`, Runtime Capsule `verified`
  evidence) and in the Python SDK (`kdna.core.signature`); both
  implementations pass the deterministic known-answer vectors under
  `conformance/signature/`. Unsigned assets remain valid (`state: "absent"`);
  a present bundle that fails verification rejects validation, LoadPlan, and
  loading. Legacy 1.0 manifest `signature`/`signatures` declarations remain
  rejected; migration is reissue and re-sign.
- Clarify the public Creation boundary as three independent results while
  keeping Core responsible only for `FORMAT_VALID`; make Human Lock
  claim-conditional, classify multi-Host runs as portability evidence, and
  stream entitlement credentials through stdin instead of argv examples.
- Reconcile the Crypto and Entitlement documents with the current profile,
  SecretStore, RFC-0019, and CLI boundaries: legacy license-key code is
  compatibility-only, replayable credentials do not belong in plaintext
  metadata, and watermarking is not a Core guarantee.
- Replace the stale Cluster-era load-profile and access-mode prose with the
  current single-asset Runtime boundaries: profiles do not silently allocate
  or compress multiple assets, access does not imply adoption or full-content
  delivery, and hosted entitlement/remote services remain product concerns.
- Replace the draft commercial/marketplace license model with the actual
  software-license, per-asset legal-term, and technical-authorization
  boundary; mark the unadopted Cluster conflict and Artifact/WorkPack RFCs as
  withdrawn history.
- Repair the public GitHub Issue forms, remove duplicate Markdown files that
  were misnamed as YAML, and replace fixed judgment/self-check counts with
  content- and risk-dependent guidance.
- Remove an internal sprint label from all public Manifest schema copies and
  replace internal approval language in public example/readiness documents
  with public maintainer release boundaries.
- Prepare `@aikdna/kdna-core@0.21.0` as an unpublished Development Preview
  candidate. It closes password LoadPlan, minimum judgment semantics,
  non-truncating compact projection with explicit omission reporting, checksums,
  entitlement, and asset-signature boundaries without changing any already
  published package bytes.
- Advance the ecosystem conformance anchor and the two accepted reference-asset
  records to exact Core candidate commit `76bbc587ce05f7e575c2373832cc5c9eee9df98a`
  after Swift CI and both reference assets were recertified against that commit.
- Reconcile the ecosystem manifest and its two exact-checkout workflows to the
  accepted CLI, MCP, Studio, Swift, shared-app, and VS Code main coordinates;
  MCP 0.5.0 is a candidate over the published 0.4.2 incumbent.
- Re-anchor the ecosystem manifest and both exact-checkout workflows to the
  final Skills, Studio Core, Studio CLI, and VS Code release-integrity
  correction commits; record the published 0.1.0 Marketplace extension as the
  incumbent while keeping 0.2.0 explicitly unpublished and unassessed.
- Reconcile current public maturity language to pre-release, keep exact
  published-version contracts separate from corrective source candidates, and
  remove output-improvement language from the active Agent guide. Apply the
  same maturity boundary to Cluster and embedded Studio documentation.

- Publish `@aikdna/kdna@0.13.2` as the maintained Legacy compatibility bridge
  for CLI 0.35.1, Eval 0.3.2, and Core 0.20.0, with exact Release, registry,
  signature, provenance, and clean-install acceptance evidence.
- Replace the repository-level ecosystem inventory with a strict schema-2
  manifest. It records co-located Core, Eval, compatibility, and deprecated npm
  packages; distinguishes repository source commits from conformance anchors;
  binds both 0.1.1 reference assets to exact release commits and SHA-256 values;
  removes the Eval baseline special case; and makes release-health policy an
  exact version-bound projection of active and compatibility package records.
- Retire the legacy `@aikdna/agent`, `@aikdna/kdna-artifact-engine`, and
  `@aikdna/kdna-fidelity-core` publication surfaces. Their source workspaces are
  private historical references, their npm coordinates are deprecated, and
  current integrations use Core/CLI plus the loader or experimental MCP bridge.
- Remove intrinsic asset quality and risk authority from the current Runtime
  contract. Runtime manifests now reject protocol-owned quality, risk, trust,
  recommendation, certification, and production-readiness fields; Runtime
  Capsules and Judgment Reports no longer carry `risk_level` or
  `quality_badge`; and the old quality-badge, risk-tier, registry-trust, and
  mandatory-Human-Lock specifications are explicitly historical or withdrawn.
  External evaluations remain issuer-scoped, and load adoption remains caller
  policy.
- Replace the Core worktree publication path with a natural-SemVer-tag release
  authority. It binds the release event, tag, commit, tree, clean index, DCO,
  package version, and changelog; materializes two isolated sources from Git
  blobs; requires byte-identical npm 11.17 packs; retains one verified tarball;
  and revalidates evidence, registry identity, and the current tag before
  publication.
- Add an explicit `@aikdna/kdna-core/remote-runtime` server-side loading
  contract for deployers that control a packaged `access: "remote"` asset.
  It uses one immutable byte snapshot, forces a full JSON Runtime Capsule for
  server-internal projection, rejects multi-asset declarations and caller
  policy overrides, and leaves every ordinary consumer load entry point
  fail-closed at `needs_runtime` / `connect_runtime`.
- Enforce strict `compatibility.min_loader_version` coordinates across
  inspect, validate, default verification, LoadPlan, and load. Structurally
  valid assets that require a newer loader now fail closed with
  `KDNA_LOADER_VERSION_UNSUPPORTED` before projection.
- Remove generation-style prefixes from KDNA-owned entitlement, subscription,
  project, and verification routes; give active fixture responsibilities plain
  names; and extend the public naming gate with hash-bound retirements plus two
  exact third-party API exceptions.

## 0.13.2

**2026-06-22**

- Moved ajv + ajv-formats to dependencies for self-contained install path.

## 0.13.1

**2026-06-22**

- loadAsset reports profile_available and available_profiles, no silent scenario fallback.

## 0.13.0

**2026-06-22**

- planLoad returns structured input_fingerprint with entitlement state diagnostics.

---

## 0.9.0 — Phase 2: Judgment-Driven Artifacts and Products

**2026-06-08**

Phase 2 extends KDNA from "judgment asset protocol" to "judgment-driven artifact and product protocol." Seven new components span four layers — Protocol, SDK, Infrastructure, and Product — forming a complete chain from judgment loading to trusted, measurable, long-running delivery.

### Protocol

- **RFC-0009: Artifact Contract** — Standard envelope for KDNA-governed artifacts (identity, provenance, quality, trace, review lifecycle). Defines Stage Definition contract for multi-stage pipeline declaration. ([#68](https://github.com/aikdna/kdna/pull/68))
- **RFC-0010: Fidelity Protocol** — Measures whether domain judgment transferred into generated output. Three axes (triggered, changed, reached artifact). Blind A/B/C comparison with calibration anchors. Five-level per-axiom transfer classification. ([#69](https://github.com/aikdna/kdna/pull/69))
- **RFC-0011: Product Runtime** — Six-phase cycle for long-running product relationships: Schedule → Select → Generate → Deliver → Observe → Adapt. Preserves Human Judgment Lock boundary (operational changes only, never judgment changes). ([#71](https://github.com/aikdna/kdna/pull/71))

### SDK

- **@aikdna/kdna-artifact-engine** — TypeScript reference SDK for RFC-0009. ArtifactEnvelope (Zod), StageDefinition, StorageAdapter interface, HumanReviewGate. 5 tests. ([#70](https://github.com/aikdna/kdna/pull/70))
- **@aikdna/kdna-fidelity-core** — TypeScript reference SDK for RFC-0010. Pure functions (zero LLM dependencies): classifyVerdict, computeStats (CI95), normalizeGap, classifyCalibrationQuality, classifyTransferLevel. 18 tests. ([#70](https://github.com/aikdna/kdna/pull/70))

### Infrastructure

- **WorkPack Pipeline** — Multi-stage orchestration manifest for kdna-workpack. DAG dependencies, parallel execution, artifact flow between stages, per-stage KDNA overrides, human review gates. (See WorkPack Pipeline docs.)
- **Registry Fidelity Gate** — Fidelity evidence as a requirement for validated+ quality badges. Trust gate enforces score ≥ 0.70, public report URL, calibration validity, and positive blind delta. (Note: registry is out of scope for KDNA Core; this gate is currently informational only.)

### CLI

- **kdna protocol validate** — Validate JSON files against RFC-0009/0010/0011 schemas. Supports artifact-envelope, stage-definition, fidelity-result, and product-runtime schemas. ([kdna-cli#2](https://github.com/aikdna/kdna-cli/pull/2))
- **kdna protocol inspect** — Summarize protocol artifacts with structured output. ([kdna-cli#2](https://github.com/aikdna/kdna-cli/pull/2))

### Demo & Docs

- **E2E Coaching Demo** — Zero-dependency Node.js demo showing full protocol chain: KDNA load → 3-stage pipeline → ArtifactEnvelope → fidelity measure → FidelityResult. Per-axiom transfer levels with CI95 confidence intervals. (See demos/skill-plus-kdna-demo in this repo.)
- **Phase 2 Architecture** — Integration matrix, data flow diagram, and non-goals for all seven components. ([#74](https://github.com/aikdna/kdna/pull/74))
- **RFC Status Tracking** — Five-level lifecycle: Draft → Accepted → Implemented → Stable → Deprecated. ([#74](https://github.com/aikdna/kdna/pull/74))

### Fixes

- P0: Lockfile regenerated with new SDK packages, fixing root `npm ci` ([#73](https://github.com/aikdna/kdna/pull/73))
- P0: SDK packages renamed to `@aikdna/` scope convention ([#73](https://github.com/aikdna/kdna/pull/73))
- P0: CI workflow references updated to new package names ([#72](https://github.com/aikdna/kdna/pull/72), [#73](https://github.com/aikdna/kdna/pull/73))

---

Historical note: 0.10.x–0.12.x were pre-general-availability cleanup releases. Full human-readable release notes resume from 0.13.0.

## 0.7.0 — 1.0-rc: Open Judgment Protocol

> **Supersession note (2026-06-27)**: The 0.7.0 release was tagged "1.0-rc" at the time (2026-05-13). The 0.7 line was subsequently re-anchored to the @aikdna/* npm scope with registry 2.0 (2026-05-22). The "1.0-rc" label below is historical; current docs use the 0.7.x numbering.

**2026-05-13**

Initial public release of the KDNA Protocol 1.0-rc. Core specification, CLI runtime, domain assets, agent integrations, and registry infrastructure.
