# RFC-0004: Runtime Loading Contract

Status: active technical boundary; storage layout is implementation-defined

## Summary

Runtimes load `.kdna` assets directly or through hidden temporary caches. Caches
are not trust sources.

## Normative Rules

- Runtimes MUST verify `asset_digest` before trusting an explicit file or
  user-approved attachment.
- Runtimes SHOULD verify signature when present or required by policy.
- Licensed entries MUST decrypt in memory.
- Traces MUST bind task output to asset name, version, and digest.
- Runtime output SHOULD preserve attribution when multiple domains are composed.

Finding a file, storing a copy, attaching it to a Host scope, authorizing it,
deciding applicability, and loading it are separate. A runtime cache or legacy
package store is not an independent source of authority.

## Phase Separation: Read-Time Disclosure (`T_read`) vs Post-Generation Attribution (`T_gen`)

Read-time disclosure and post-generation decision attribution execute in distinct
phases with distinct trust guarantees:

- **`T_read` (Deterministic Read Runtime — `@aikdna/kdna-read`)**: Executes
  before the Host model generates task output. Emits cryptographically attested
  asset digests (`attested: { A, C, E }`), request/snapshot bindings, and exact
  inline-delivered `loaded_judgment_ids`, while reporting
  `semantic_consumption: "not_observed"`. Deterministic read receipts MUST NOT
  carry post-generation model self-reports (`applied_judgment_ids`,
  `overridden_by_live_fact_ids`, or delta summaries).
- **`T_gen` (Post-Generation Host Delta Attribution Sidecar — `kdna.attribution/1.0.0`)**:
  Validated against [`schema/attribution-1.0.0.schema.json`](../schema/attribution-1.0.0.schema.json).
  Records post-generation `claim_basis` (`"model_self_reported"` or
  `"user_confirmed"`), `bindings[]` anchored to `(asset_id, asset_version, artifact_digest, loaded_judgment_ids)`,
  and `events[]` (`"no_op"`, `"override"`, `"brake"`, `"overridden_by_live_fact"`,
  `"gap"`), where cited `judgment_ids` MUST be a subset of the bound
  `loaded_judgment_ids` (never unread `catalog`-only entries) and
  `action_authorized` remains `false`.
