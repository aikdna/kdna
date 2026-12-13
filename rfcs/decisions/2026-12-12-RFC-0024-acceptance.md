# Decision record — RFC-0024 ratification (`2026-12-13`, Founder countersigned)

## Decision

RFC-0024, *Deterministic Container Compression for KDNA 0.6.x and 0.7.0*, is
**ratified `active`** by Founder countersignature on `2026-12-13` (transitioning
from `accepted` on `feat/wave3-20261212`), authorizing Phase 2 release
publication of:

- Core release candidate: `@aikdna/kdna-core@0.37.17`
- Read release candidate: `@aikdna/kdna-read@0.13.11`
- CLI companion release candidate: `@aikdna/kdna-cli@0.47.8`
- Python SDK release candidate: `aikdna==0.9.0` (2026-12-06 freeze lifted `2026-12-13`)

The RFC status line uses the canonical `rfcs/README.md` enum value `active`.
Original draft text and conformance tables are retained.

> **Ratification and release authority record.** On `2026-12-13`, the Founder
> explicitly ratified `RFC-0024` (`accepted -> active`) and authorized Phase 2
> repository pushes and release publication for `@aikdna/kdna-core@0.37.17`,
> `@aikdna/kdna-read@0.13.11`, `@aikdna/kdna-cli@0.47.8`, and `aikdna==0.9.0`.
> Prior to completed registry publication, `docs/release-coordinates.json` keeps
> the live coordinates alongside `candidate_version` until post-publish
> coordinate sync.

## Governance scope of this record

This record binds the `2026-12-12` engineering conformance verification and
the `2026-12-13` Founder ratification transitioning `RFC-0024` to `active`.

## Conformance and test evidence

Evidence recorded for the candidate branch (commands run on this machine; re-run
after final Phase 1 edits):

| Command | Scope |
| --- | --- |
| `npm run conformance:rfc-0024` | Executable `V-CMP-01`–`V-CMP-17` vectors (`conformance/rfc-0024-compression.mjs`) |
| `npm --workspace @aikdna/kdna-core test` | Core `0.37.17` suite including `public-rfc0024-compression.test.js` |
| `npm --workspace @aikdna/kdna-read test` | Read `0.13.11` suite including `rfc0024-compression.test.js` |
| `pytest python-sdk/tests -v` | Pure-Python `0.9.0` stdlib suite (`unittest` & `pytest`) |
| `node scripts/public-contract/generate.mjs --check --source specs/public-semantic-source.json --root . --out-dir . --dependency-root .` | Public semantic contract check (`CHECK_MATCH`, `writes: 0`) |
| `node scripts/check-current-r2-navigation.cjs` | Release coordinates & R2 navigation contract (`PASS`, `0` issues) |

Coverage that matters for this RFC:

- Conformance `conformance/rfc-0024-compression.mjs` (`npm run conformance:rfc-0024`)
  and `packages/kdna-core/test/public-rfc0024-compression.test.js` exercise the
  RFC conformance vectors `V-CMP-01` … `V-CMP-17`, including default
  STORED byte identity, Tier-0/Tier-1 round trips, mixed frames, partial reads,
  canonical digests, and fail-closed loader rejection.
- Read tests cover section-aware reads over compressed frames and the
  STORED-preserving path.
- Python SDK tests cover native Container `0.6.0` parsing plus Tier-0 and
  Tier-1 section decoding with the same bounds.

## Safety properties carried by the acceptance

1. **Default STORED is unchanged.** Every writer resolves compression as
   `options.compression ?? 'none'`. With no explicit opt-in, output bytes are
   identical to the pre-RFC-0024 STORED build, so existing assets, checksums,
   signatures and `ir_digest` values are untouched.
2. **Tier 0 and Tier 1 are opt-in.** Callers must explicitly request
   `rfc0024-tier0` / `rfc0024-tier1` (or the corresponding frame option).
   No CLI or library default enables compression.
3. **Tier-1 `min_loader_version` is fail-closed.** Tier-1 containers stamp
   `compatibility.min_loader_version: 0.37.17`, which equals
   `RFC0024_TIER1_MIN_LOADER_VERSION`. Published `@aikdna/kdna-core@0.37.16`
   compares against its own `0.37.16` coordinate and rejects them with
   `LOADER_VERSION_UNSUPPORTED` / `READ_UNSUPPORTED_VERSION`. The candidate
   `0.37.17` admits exactly what it declares and rejects `0.37.18+`.
4. **Inflate bounds are enforced before materialization.** Ratio, per-entry and
   total decoded-byte limits apply in the container reader, section frame
   graph, capture paths and the asset inspector; truncation and trailing
   garbage are rejected by strict raw-inflate checks.
5. **Version identity is coherent.** `packages/kdna-core/package.json`,
   `src/public-contract/version.js`, `scripts/stable-release-authority.js`,
   `scripts/stable-release-publisher.js` and the release matrix candidate all
   agree on `0.37.17` / `0.13.11`.

## Compatibility statement

- Existing all-STORED Container `0.6.0` assets remain accepted permanently.
- Readers that predate `0.37.12` still fail closed at manifest validation;
  `0.37.12`–`0.37.16` fail closed at loader compatibility.
- Publication of `0.37.17` / `0.13.11` is **not** established by this record.
  `docs/release-coordinates.json` keeps the published coordinates
  (`0.37.16` / `0.13.10`) and declares the new pair only as
  `candidate_version`.
