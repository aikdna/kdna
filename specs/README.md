# KDNA Specifications

> **Specification & historical archive directory.** For the active Container `0.6.0`
> protocol overview and onboarding path, start with [`SPEC.md`](../SPEC.md),
> [`docs/start-here.md`](../docs/start-here.md),
> [`docs/status.md`](../docs/status.md), and
> [`docs/core-narrative-and-boundaries.md`](../docs/core-narrative-and-boundaries.md).
> Note: [`SPEC-INDEX.md`](../SPEC-INDEX.md) is the byte-pinned R2 base (`0.5.0` / `kdna.read/0.6.4`)
> machine-checked schema index bound to `specs/public-semantic-source.json` for published
> `@aikdna/kdna-core@0.37.12` / `@aikdna/kdna-read@0.13.6` provenance; active Container `0.6.0`
> contracts are indexed immediately below and in [`SPEC.md`](../SPEC.md).
> Older distribution, evaluation, license, entitlement, subscription, and pre-R2
> drafts in this folder are historical/withdrawn unless explicitly indexed as active.

## Active Container `0.6.0` Contracts

All new `.kdna` works use **Container `0.6.0`** (public `sections/pack-N.kdnab` CBOR frames or offline `RFC-0018` AEAD-encrypted `payload.kdnab`), **Judgment Payload `0.5.1`** (`kdna.r2-semantics/1`), **Canonical IR `0.6.1`**, and **Selective Read `kdna.read/0.7.0-candidate`**:

| Responsibility | Container `0.6.0` Reference |
| --- | --- |
| Core protocol overview | [`SPEC.md`](../SPEC.md) |
| Native `0.6.0` section container & retained-section read contracts | [`sections/contract.json`](../packages/kdna-core/src/public-contract/sections/contract.json), [`retained/contract.json`](../packages/kdna-core/src/public-contract/retained/contract.json) |
| Native `0.6.0` creation & `0.5.0` → `0.6.0` migration contracts | [`creation06/contract.json`](../packages/kdna-core/src/public-contract/creation06/contract.json), [`migration06/contract.json`](../packages/kdna-core/src/public-contract/migration06/contract.json), [`RFC-0023`](../rfcs/RFC-0023-source-and-state-0.6.md) |
| Authoring quality & three-tier gate contract (`kdna.quality-contract/1`) | [`authoring-quality-contract.md`](./authoring-quality-contract.md), [`quality-contract.json`](../schema/quality-contract.json) |
| Local offline password protection (`RFC-0018`) | [`RFC-0018`](../rfcs/RFC-0018-envelope-aead.md), [`envelope-aead.schema.json`](./envelope-aead.schema.json) |
| Optional offline Ed25519 signature track (`RFC-0021`) | [`RFC-0021`](../rfcs/RFC-0021-signature-track.md) |
| Byte-pinned R2 base (`0.5.0` / `kdna.read/0.6.4`) schema map | [`SPEC-INDEX.md`](../SPEC-INDEX.md) |

Supplementary specification documents for the KDNA protocol.

## Reading Order

The core protocol specification is in `SPEC.md` at the repository root. Start there.

### File Format & Distribution

| #   | Document                 | What it covers                                                                                            |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1   | `container.md`           | The current `.kdna` container contract. The single-file JSON format is rejected.                       |
| 2   | `kdna-package-format.md` | Dev source directory format (SUPERSEDED by asset-first .kdna model). Retained for reference.              |
| 3   | `package-profiles.md`    | Dev source vs .kdna asset profiles and conversion                                                         |
| 4   | `load-profiles.md`       | Loading behavior specifications for different agent runtimes                                              |

### Distribution and Access

| #   | Document                      | What it covers                                                                                                                                                       |
| --- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5   | `kdna-authorization-contract.md` | Current source-candidate LoadPlan and authorization responsibility contract |
| 6   | `kdna-access-modes.md`        | Access control: public / licensed / remote                                                                                                                           |
| 7   | `kdna-license.md`             | Current boundary between software license, asset legal terms, and technical authorization |
| 8   | `LICENSE-KCL-1.0.md`          | Optional publisher-selected KCL 1.0 license text; not automatically applied |

### Quality & Governance

| #   | Document                      | What it covers                                                 |
| --- | ----------------------------- | -------------------------------------------------------------- |
| 9   | Archived evaluation gate spec | Evaluation evidence requirements and CI gate rules             |
| 10  | `human-lock.md`               | Optional Human Lock provenance protocol                        |
| 11  | `human-lock-gate-design.md`   | Withdrawn universal-gate design; current Human Lock claims are conditional under `human-lock.md` |
| 12  | `fidelity-protocol.md`        | Withdrawn RFC-0010 evaluation draft; historical research only  |
| 13  | `fidelity-result.schema.json` | Historical external-evaluation result schema; not a Core gate  |
| 14  | `evidence-trace.schema.json`  | Schema for recording what KDNA triggered during a judgment     |
| 15  | `route-result.schema.json`    | Schema for KDNA routing decisions                              |

### Artifacts & Runtime

| #   | Document                        | What it covers                                                    |
| --- | ------------------------------- | ----------------------------------------------------------------- |
| 16  | `RFC-0012-artifact-contract.md` | Withdrawn Artifact/WorkPack proposal; historical only |
| 17  | `artifact-envelope.schema.json` | Historical schema retained for compatibility tests                 |
| 18  | `judgment-trace-schema.json`    | Historical domain-authoring record; not Runtime execution evidence |
| 19  | `judgment-report-schema.json`   | Schema for human-readable reports generated from a judgment trace |
| 20  | `outcome-record-schema.json`    | Schema for recording whether a judgment was correct in hindsight  |
| 21  | `product-runtime.schema.json`   | Schema for KDNA Product Runtime data                              |
| 22  | `runtime-capsule.md`            | Sole current Runtime Capsule responsibility contract              |
| 23  | `runtime-capsule.schema.json`   | `kdna.runtime-capsule` schema with explicit A/C/E evidence        |
| 25  | `digest-evidence.schema.json`   | Digest values, bases, expected sources, and comparison facts      |
| 26  | `runtime-contract.md` | Current Plan, Host negotiation, P receipt, and Trace contract |
| 27  | `consumption-plan.schema.json` | Strict single-asset Consumption Plan with JCS integrity |
| 28  | `agent-host-capabilities.schema.json` | Pre-execution Host capability observation |
| 29  | `agent-host-request.schema.json` | Strict Runtime Capsule Host request with detached P |
| 30  | `agent-host-receipt.schema.json` | Correlated Host runtime receipt and outcome |
| 31  | `judgment-trace.schema.json` | Authoritative strict Judgment Trace execution evidence |

## Consumption extensions

The Core format remains independent from consumption policy. See
[`specs/read-contract.md`](./read-contract.md) and
[`docs/core-narrative-and-boundaries.md`](../docs/core-narrative-and-boundaries.md)
for the public boundary and selective reading contract.

### Crypto & Identity

| #   | Document                  | What it covers                                                                        |
| --- | ------------------------- | ------------------------------------------------------------------------------------- |
| 32  | `kdna-crypto-profiles.md` | Current supported encryption-profile boundary |
| 33  | `kdna-crypto-protocol.md` | Encrypted-entry and entitlement design; asset signing is outside the Preview |
| 34  | `kdna-secret-store.md` | Candidate native-product secret-storage contract |
| 35  | `kdna-entitlement-api.md` | Experimental legacy Activation Server HTTP contract; not a current CLI command surface |

### Authoring & Tooling

| #   | Document                                 | What it covers                                        |
| --- | ---------------------------------------- | ----------------------------------------------------- |
| 36  | `kdna-asset-card.md`                     | Withdrawn fixed quality-card design; historical authoring research only |
| 37  | `cli-license-identity-skeleton.md`       | Withdrawn command-surface draft; current CLI help is authoritative |
| 38  | `authorization-subscription-metadata.md` | Withdrawn Marketplace/Asset-Card metadata draft |
| 39  | `enum-tables.md`                         | Enumerated value reference tables                     |

### Improvement & Evolution

| #   | Document                           | What it covers                        |
| --- | ---------------------------------- | ------------------------------------- |
| 39  | `improvement-proposal-schema.json` | Schema for KDNA improvement proposals |
| 40  | `stage-definition.schema.json`     | Schema for stage definitions          |
| 41  | `RFC-0012-artifact-contract.md`    | Withdrawn historical proposal (see above) |

For current Container `0.6.0` runtime integration, read [`SPEC.md`](../SPEC.md), [`docs/agent-entry.md`](../docs/agent-entry.md), and [`docs/core-narrative-and-boundaries.md`](../docs/core-narrative-and-boundaries.md).

Historical runtime contract fixtures live in `examples/app-runtime-contract/` and can be checked with:

```bash
npm run validate:runtime-contract
```
