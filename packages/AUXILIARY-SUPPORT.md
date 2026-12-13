# Auxiliary source and registry support

These deliverables have separate contracts and publication states. They do not expand the supported native Core/Read/CLI dependency graph by implication.

| Deliverable | Published baseline | Complete-source scope | Native/browser parity |
| --- | --- | --- | --- |
| Python `aikdna` | PyPI `0.6.0` (stable) and `0.8.0rc2` (prerelease) implement the retired historical `0.1.0` line; `0.9.0` is unpublished pending Phase 2 PyPI release (2026-12-06 freeze lifted 2026-12-13 by Founder) | Stdlib `0.9.0`; native Container `0.6.0` with RFC-0024 Tier-0/Tier-1 plus preserved Container `0.2.0` Core/Read compatibility; Trusted Publishing PyPI release route on tag `python/0.9.0` | Native Container `0.6.0` path and wheel/sdist build are tested in source; no live PyPI `0.9.0` registry release until Phase 2 sign-off |
| `@aikdna/kdna-conformance` | npm `0.2.0`, historical default loading suite and vector bundle | Additional dispatcher requires the complete Git worker, frozen 94 vectors and an explicit matching isolated runtime; its tuple is separate from native Read | Not established by either historical npm or frozen expectations |
| `@aikdna/kdna` | npm `0.14.0`, CLI `0.36.1` / Core `0.21.0`, Node `>=20` | Same version marker with Core `0.22.0`, Node `>=22`; historical alias behavior | No migration bridge implemented |

The native source candidate starts from CLI `0.39.0-rc.native-sections.3` and its exact Core/Read companions. Follow its own complete-source installation and contract binding. Python test parity with its pinned reference observations, a conformance assertion suite, and compatibility names are distinct evidence.

Published versions are immutable. Source documentation or metadata differences do not replace registry bytes; a changed distributed package requires a new coordinate. None of these rows alone proves human confirmation, content quality, task adoption or action authority.
