# Current Release Support & Distribution History

Updated: `2026-12-08`. The machine-readable source of truth for all published npm versions, SHA-256 digests, and preserved preview tags is [`release-coordinates.json`](./release-coordinates.json).

Compatibility and conformance checks use the frozen source snapshots recorded in [`ecosystem-manifest.json`](../ecosystem-manifest.json). The active release table follows the separately verified registry coordinates above.

## Active Stable Line (Container `0.6.0`)

Use these exact coordinates for all new `.kdna` works, CLI workflows, and SDK integrations:

| Package | Version | npm tag | Runtime | Role |
| --- | --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.37.16` | `latest` | Node `>=20` | Container `0.6.0` & `0.5.0` admission, Canonical IR, packing, local encryption |
| `@aikdna/kdna-read` | `0.13.10` | `latest` | Node `>=20` | Selective Read protocol (`catalog`, `exact_selection`, `expand`, unlock) |
| `@aikdna/kdna-cli` | `0.47.7` | `latest` | Node `>=22` | Official CLI (`init`, `create`, `review`, `protect`, `unprotect`, `validate`, `read`, `diff`, `source-open`, `source-pack`, `convert`) |
| `@aikdna/kdna-mcp-server` | `0.8.11` | `latest` | Node `>=22` | Optional local stdio MCP adapter in [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) |

**Unpublished source candidates.** This branch also prepares
`@aikdna/kdna-core@0.37.17`, `@aikdna/kdna-read@0.13.11`, companion
`@aikdna/kdna-cli@0.47.8` (tracked as `candidate_version` in
[`release-coordinates.json`](./release-coordinates.json)), and Python SDK
`aikdna==0.9.0` (tracked under `pypi_packages` in
[`release-coordinates.json`](./release-coordinates.json); see
[`../packages/AUXILIARY-SUPPORT.md`](../packages/AUXILIARY-SUPPORT.md)). They
are not published on npm `latest` or PyPI yet (`pip install aikdna` currently
resolves PyPI `0.6.0` stable / `0.8.0rc2` prerelease) and must not be
described as installable until a Founder-authorized Phase 2 release establishes
the registry and artifact evidence.

## Preserved Legacy Packages (Container `0.5.0` & Compatibility)

| Package | Version | npm tag | Status |
| --- | --- | --- | --- |
| `@aikdna/kdna-studio-core` | `4.1.0` | `latest` | Archived Container `0.5.0` Studio session SDK (not used for `0.6.0`) |
| `@aikdna/kdna-studio-cli` | `0.14.0` | `latest` | Archived Container `0.5.0` Studio CLI (use `@aikdna/kdna-cli@0.47.7` instead) |
| `@aikdna/kdna-conformance` | `0.2.0` | `latest` | Archived `0.1.0`/`0.36.1` `planLoad` conformance package (for Container `0.6.0` use `npm run conformance:container-0.6`; for the `kdna.core/0.8.2` / `0.5.1` / base `0.5.0` public semantic contract use `npm run conformance:public-obligations` and the 94-vector suite) |
| `@aikdna/kdna` | `0.14.0` | `latest` | Legacy compatibility alias (`0.36.1` line) |

Retired private packages kept in source history only (not published to npm): `@aikdna/agent`, `@aikdna/kdna-artifact-engine`, and `@aikdna/kdna-fidelity-core`. Use `@aikdna/kdna-core@0.37.16` and `@aikdna/kdna-read@0.13.10` for all current integrations.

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
