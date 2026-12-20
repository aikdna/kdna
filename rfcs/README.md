# KDNA RFC Index

KDNA is an open protocol. Protocol-level changes should be proposed as RFCs
before they affect the asset format, optional distribution, runtime contract, or
evaluation governance.

Current initial RFC set:

- [RFC-0001: KDNA Asset Format](./RFC-0001-kdna-asset-format.md)
- [RFC-0002: Optional Distribution Trust Model](./RFC-0002-registry-trust-model.md)
- RFC-0003: Evaluation Evidence
- [RFC-0004: Runtime Loading Contract](./RFC-0004-runtime-loading-contract.md)
- [RFC-0005: Composition Policy](./RFC-0005-composition-policy.md)
- [RFC-0006: Provenance, Signing, and Transparency](./RFC-0006-provenance-signing-transparency.md)
- [RFC-0007: Canonical Authoring and Asset Build Pipeline](./RFC-0007-canonical-authoring-build-pipeline.md)
- [RFC-0008: Encrypted and Licensed KDNA Assets](./RFC-0008-encrypted-licensed-kdna-assets.md)
- [RFC-0009: Password-Protected KDNA Assets](./RFC-0009-password-protected-kdna-assets.md)
- [RFC-0010: KDNA Fidelity Protocol](../specs/fidelity-protocol.md)
- RFC-0011: KDNA Product Runtime *(withdrawn historical draft, preserved in Git history)*
- [RFC-0012: KDNA Artifact Contract](../specs/RFC-0012-artifact-contract.md)
- [RFC-0014: KDNA Asset Authorization, Entitlement, and LoadPlan](./RFC-0014-asset-authorization-and-loadplan.md)
- [RFC-0018: KDNA Canonical Envelope Profile — `kdna.envelope.aead`](./RFC-0018-envelope-aead.md) — draft pre-release candidate for the first public envelope wire contract. Three known-answer test vectors live at `conformance/envelope-aead/`. The unversioned `scrypt-sha256` KDF is mandatory, `argon2id` is optional, and `profile_version: 0.1.0` carries the wire coordinate. The profile non-collapse invariant forbids silent cross-KDF or cross-AEAD migration.
- [RFC-0019: Account/device external key grants](./RFC-0019-account-device-external-key-grant.md) — draft envelope profile `kdna.envelope.external-grant` for revocable per-account/per-device authorization of `licensed` assets; derives from RFC-0018 key-slot wrapping and forbids fallback to password or license-key profiles.
- [RFC-0021: KDNA Signature Track](./RFC-0021-signature-track.md) — draft signature track turning RFC-0006's long-term signing model into an independently verifiable wire contract. Milestone M1 (payload canonicalization, `kdsig.ed25519`) is implemented in the JavaScript and Python Cores and bound as a pre-release candidate; M2–M6 (identity, bundle format, rotation/revocation, offline verification, 1.0 compatibility) remain non-binding until their own implementations land, under the fail-closed / non-collapse / provenance-is-not-correctness / offline invariants.
- [RFC-0022: Source Attribution Labels for Captured Judgment](./RFC-0022-source-attribution-labels.md) — draft labels `author_stated` / `agent_inferred` / `agent_suggested` for captured judgment, with unconfirmed suggestions kept outside the effective set until an author confirmation record exists. Additive and not implemented; it changes no container `0.6` schema by itself.
- [RFC-0023: Source Attribution Labels, Unresolved-Question State, and Read Diagnostic Cause for the 0.6 Coordinate Family](./RFC-0023-source-and-state-0.6.md) — draft continuation of RFC-0022 with three separable tracks: author-stance and derived-reviewable label sets with candidate closed schemas, an independent unresolved-question carrier rather than a `Judgment.judgment_state` field, and optional `cause`/`missing`/`expected` fields for a new Read envelope. Route coordinates stay separate. Not implemented; changes no published coordinate by itself.
- [RFC-0024: Deterministic Container Compression for KDNA 0.6.x and 0.7.0](./RFC-0024-deterministic-container-compression.md) — `active` (Founder ratified `2026-12-13` for Phase 2 release): two-tier container compression specification, `0.6.0`-compatible non-section raw DEFLATE (Tier 0, preserving Digest C/E identically to `STORED`) and `0.6.0` opt-in per-frame compressed CBOR section packs preserving byte-range partial reading (Tier 1, `strict-cbor-frames-compressed/1`, 81.6%–85.0% measured size reduction on public `aikdna/kdna-assets` exemplars, with encoder-independent `ir_digest` and per-frame `row.digest`), permanent `STORED` backward compatibility, canonical ZIP framing, zip-bomb bounds (`16 MiB` entry / `24 MiB` total / `100:1` ratio), and fail-closed Tier-1 `min_loader_version`. Executable `V-CMP-01`–`V-CMP-17` conformance vectors run via `npm run conformance:rfc-0024`. See the [decision record](./decisions/2026-12-12-RFC-0024-acceptance.md).

## RFC States

- `draft` — proposed, not binding.
- `accepted` — approved for implementation.
- `active` — implemented and part of the current contract.
- `superseded` — replaced by a newer RFC.
- `withdrawn` — intentionally abandoned.

## Feature Lifecycle

Every protocol feature (a format field, profile, command, or wire contract)
carries one lifecycle state, independent of its RFC state:

- `Active` — part of the current contract; implementations must support it.
- `Deprecated` — still supported but scheduled for removal; implementations
  SHOULD warn on use and migrate callers.
- `Removed` — no longer part of the contract; implementations must reject it
  fail-closed.

A feature moves `Active -> Deprecated -> Removed`. A feature is never removed
without first passing through `Deprecated`.

## Deprecation Window

A deprecated feature stays supported for at least **12 months** after the
deprecation is announced in an `active` RFC before it may move to `Removed`
(modeled on the Model Context Protocol's deprecation practice). During the
window:

- The deprecation RFC names the feature, the replacement, and the removal date.
- Implementations SHOULD emit a machine-readable deprecation notice on use.
- The removal date may be extended, but never moved earlier, once announced.

A feature that never had an `Active` window (a withdrawn draft) may be removed
without a deprecation window.

## Required Sections

Every RFC should include: summary, motivation, normative rules,
compatibility impact, conformance requirements, security considerations, and
open questions.
