# Current Release Support & Distribution History

Updated: `2026-12-16`. The machine-readable source of truth for all published npm versions, SHA-256 digests, and preserved preview tags is [`release-coordinates.json`](./release-coordinates.json).

Compatibility and conformance checks use the frozen source snapshots recorded in [`ecosystem-manifest.json`](../ecosystem-manifest.json). The active release table follows the separately verified registry coordinates above.

## Active Stable Line (Container `0.6.0`)

Use these exact coordinates for all new `.kdna` works, CLI workflows, and SDK integrations:

| Package | Version | npm tag | Runtime | Role |
| --- | --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.37.17` | `latest` | Node `>=20` | Container `0.6.0` & `0.5.0` admission, Canonical IR, packing, local encryption |
| `@aikdna/kdna-read` | `0.13.11` | `latest` | Node `>=20` | Selective Read protocol (`catalog`, `exact_selection`, `expand`, unlock) |
| `@aikdna/kdna-cli` | `0.47.11` | `latest` | Node `>=22` | Official CLI (`pull`, `init`, `create`, `review`, `protect`, `unprotect`, `validate`, `read`, `diff`, `source-open`, `source-pack`, `convert`) |
| `@aikdna/kdna-mcp-server` | `0.9.3` | `latest` | Node `>=22` | Optional local stdio MCP adapter in [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) |
| `aikdna` (PyPI) | `0.9.1` | PyPI | Python `>=3.10` | Pure-Python Container `0.6.0` & RFC-0024 SDK ([`../packages/AUXILIARY-SUPPORT.md`](../packages/AUXILIARY-SUPPORT.md)) |

**Unpublished source candidates.** This branch also produces
`@aikdna/kdna-core@0.38.0` and `@aikdna/kdna-read@0.14.0` (Python SDK `aikdna@0.9.2` is unchanged on this line).
They are recorded only as `candidate_version` in
[`release-coordinates.json`](./release-coordinates.json); they are not
published on npm `latest` or PyPI and must not be described as installable
until a Founder-authorized release establishes the registry and artifact
evidence.

**Desktop apps & official works.** Published coordinates aligned alongside this line in [`release-coordinates.json`](./release-coordinates.json): **KDNA Reader `v0.3.11` (Build 38)** (DMG `9cc0e732…` · ZIP `b30b7e53…`), **KDNA Work `v0.2.1`** (`Public preview`, `Apache-2.0`, DMG `35f1b435…`), and ***AIKDNA Whitepaper* `2.2.1`** (`44` judgments · `7` conflict brakes, Container `0.6.0`, ZH `3173893d…` · EN `9c9ea5fd…`).

## Preserved Legacy Packages (Container `0.5.0` & Compatibility)

| Package | Version | npm tag | Status |
| --- | --- | --- | --- |
| `@aikdna/kdna-studio-core` | `4.1.0` | `latest` | Archived Container `0.5.0` Studio session SDK (not used for `0.6.0`) |
| `@aikdna/kdna-studio-cli` | `0.14.0` | `latest` | Archived Container `0.5.0` Studio CLI (use `@aikdna/kdna-cli@0.47.11` instead) |
| `@aikdna/kdna-conformance` | `0.2.0` | `latest` | Archived `0.1.0`/`0.36.1` `planLoad` conformance package (for Container `0.6.0` use `npm run conformance:container-0.6`; for the `kdna.core/0.8.2` / `0.5.1` / base `0.5.0` public semantic contract use `npm run conformance:public-obligations` and the 94-vector suite) |
| `@aikdna/kdna` | `0.14.0` | `latest` | Legacy compatibility alias (`0.36.1` line) |

Retired private packages kept in source history only (not published to npm): `@aikdna/agent`, `@aikdna/kdna-artifact-engine`, and `@aikdna/kdna-fidelity-core`. Use `@aikdna/kdna-core@0.37.17` and `@aikdna/kdna-read@0.13.11` for all current integrations.

## Published channel history

Earlier published versions and preview tags remain immutable on npm with their original integrity digests and dependency graphs:

| Package | Preserved Preview Tag | Preview Version | Earlier `latest` Observed (2026-10-11) |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `browser-preview` | `0.37.1-rc.browser.1` | `0.37.0` |
| `@aikdna/kdna-read` | `browser-preview` | `0.11.2-rc.browser.1` | `0.11.1` |
| `@aikdna/kdna-cli` | `native-preview` | `0.39.0-rc.native-sections.3` | `0.36.1` |
| `@aikdna/kdna-studio-core` | `components-preview` | `4.0.0-rc.components.2` | `3.0.0` |
| `@aikdna/kdna-studio-cli` | `components-preview` | `0.13.0-rc.components.2` | `0.11.0` |

Intermediate `latest` releases (`Core 0.37.6–0.37.12`, `Read 0.13.0–0.13.6`, `CLI 0.42.0–0.47.1`, `MCP 0.8.6`, `Studio Core 4.0.0`, `Studio CLI 0.13.0`) remain available on npm under their exact published version numbers and are never overwritten. Full provenance, source commits, and release digests are recorded in [`release-coordinates.json`](./release-coordinates.json) and GitHub Releases.
