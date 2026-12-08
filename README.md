# KDNA

English | [简体中文](./README.zh.md) · [Website](https://aikdna.com) · [Case Studies & Benchmarks](https://aikdna.com/en/explore/systems) · [KDNA Reader (macOS)](https://aikdna.com/en/downloads) · [Discussions](https://github.com/aikdna/kdna/discussions) · [Documentation](./docs/start-here.md) · [Status](./docs/status.md)

**An open, portable, account-free file format (`.kdna`) for human choices, taste, and judgment.**

KDNA packages a person's or team's evolving choices, taste, priorities, trade-offs, and stop boundaries—from a handful of recurring personal standards to 40-judgment domain systems—into a versioned file that humans can inspect directly in [KDNA Reader](https://aikdna.com/en/downloads) and AI Agents can load selectively (`catalog` → `exact_selection`) with supporting premises and conflict brakes intact. If 20 lines in `CLAUDE.md` or `AGENTS.md` already covers your single repo, keep using it; once your standards span dozens of interacting calls, multiple tools/models, offline privacy, or human review, one `.kdna` file travels cleanly across Claude Code, Cursor, Codex, OpenCode, Antigravity, or any CLI/MCP host.

### Try One Command Right Now (Node.js `>=22`, Account-Free)

```sh
# Download the official bilingual Code Review exemplar (22 judgments, Apache-2.0) and inspect its catalog
curl -fsSLo kdna-code-review-system-1.0.2.en.kdna \
  https://github.com/aikdna/kdna-assets/releases/download/kdna-code-review-system-1.0.2/kdna-code-review-system-1.0.2.en.kdna
npx -y @aikdna/kdna-cli@0.47.7 read kdna-code-review-system-1.0.2.en.kdna \
  --mode catalog --allow-read --format human
```

### Real Before/After Example (`CR-03`: Flash-Sale Points Redemption PR)

In public benchmark case **`CR-03`** ([full diff, rubric & raw model outputs](https://aikdna.com/en/explore/code-review)), models reviewed a loyalty-points redemption PR containing an in-memory `AsyncMutex` held across a slow `1.5s` external `fetch().await`, a TOCTOU balance race, missing idempotency, and a tautological unit test (`computeRemaining(500, 180) === computeRemaining(500, 180)`):

- **Before (no KDNA / short checklist on `GPT-6-Luna`):** Flagged the concurrency race, but downgraded the tautological mirror test to a non-blocking `Nit:` despite the PR note claiming unit-test coverage.
- **After (KDNA Selective Read — `catalog` → `exact_selection`):** Pulled only the relevant judgments (`concurrency-toctou-and-locks-across-await`, `retry-and-queue-idempotency-guards`, `expose-fake-green-mock-and-tautological-tests`, `hard-triage-blocking-defects-vs-nit-polish`) plus required closure edges—classifying the TOCTOU race, lock-across-await, missing idempotency, **and** fake-green test all as `[blocking]` while cutting Step-3 context by `-84.0%`.

### Observed 192-Run Benchmark Results & Honest Trade-Offs

The archived selective-read and full-Markdown comparisons used `@aikdna/kdna-cli@0.45.2` ([Benchmark setup](https://aikdna.com/en/explore/systems)). Note: this benchmark evaluates selective-read fidelity and token cost—not reducing human taste or personal choices to an objective right/wrong score.

Across two public bilingual exemplars ([Overview & Artifact Table](https://aikdna.com/en/explore/systems) · [GitHub Releases](https://github.com/aikdna/kdna-assets/releases) — `2` models × `4` arms × `12` leak-free cases per domain, `192` total runs):

- **Human-Sounding Writing (`v1.0.1`, 96 runs · [Case Study & Data](https://aikdna.com/en/explore/human-writing)):** Selective Read achieved **`23/24` (`95.8%`)**, matching equal-length full Markdown (`23/24`, vs `11/24` no-system / `12/24` short prompt), while reducing Step-3 loaded context by **`-85.2%`** and total input tokens by **`-39.7%` to `-45.2%`**.
- **Code Review (`v1.0.2`, 96 runs · [Case Study & Data](https://aikdna.com/en/explore/code-review)):** Defect & P0 emergency strict accuracy reached **`17/18` (`94.4%`)** (overall literal-strict **`20/24`** vs equal-length full Markdown **`22/24`**), while reducing Step-3 loaded context by **`-84.0%`** and total input tokens by **`-52.6%` to `-54.5%`**.
- **Trade-offs & Known Counterexample:** Selective Read adds **1 selection round-trip (`+8–38s` wall-clock latency)** compared with stuffing full Markdown directly. On Group 3 good-PR counterexamples, `GPT-6-Luna` produced false blocks when the authored graph was missing a `conflict` edge between `#19` and `#01`—showing that selective reading matches full-context judgment quality only when graph relations are carefully authored, not automatically.

### What a `.kdna` Work Carries

- **Structured judgment, not flat prose** — Each judgment names the concrete question it answers, the core claim, the reasoning and method behind it, real trade-offs, where it applies, where it stops, and common misuses.
- **Selective reading with intact context** — Agents browse the `catalog` first, then load only the relevant judgments via `exact_selection`, with supporting premises, qualifying limits, and conflicting tensions delivered intact.
- **Human-readable and Agent-portable** — One local file opens cleanly in KDNA Reader for human review and runs across Claude Code, Cursor, Codex, OpenCode, Antigravity, or any compatible tool without vendor lock-in.
- **Explicit versions and offline privacy** — Revisions advance cleanly (`1.0.0` → `1.1.0`) and compare in plain text via `kdna diff --format human`. Private works can be password-encrypted offline (`kdna protect`, `RFC-0018`)—**permanently account-free**.

---

## Experience a Real `.kdna` Work

Our first official public judgment work—**AIKDNA Whitepaper `2.1.0`** (*《AIKDNA白皮书》*, authored by Zhang Ling / 张零 · `CC BY 4.0` · `40` connected judgments)—is available in both Chinese and equivalent English `.kdna` editions (open `.kdna` files and `@aikdna/kdna-cli` remain permanently account-free):

- **Chinese `.kdna` (`zh-CN`):** [`kdna-whitepaper-2.1.0.zh-CN.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.zh-CN.kdna) (`3,983,067` bytes · SHA-256 `d62152e349ead0380d2becaac28a70cab787623e8f57daab984d650355d2ed24`, creator `张零`)
- **English `.kdna` (`en`):** [`kdna-whitepaper-2.1.0.en.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.en.kdna) (`4,056,299` bytes · SHA-256 `16fce819610990dfb9a01000804ca241728098878120cfe6d9f90adc35640c3b`, creator `Zhang Ling`)
- **macOS Desktop App (Apple Silicon, Developer ID Signed & Apple Notarized):** [aikdna.com/en/downloads](https://aikdna.com/en/downloads) (GitHub Releases mirror & SHA-256 checksums: [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases); permanently free; opens the built-in bilingual *AIKDNA Whitepaper* and local public or password-protected `.kdna` files offline without signing in, with optional free `AIKDNA ID` sign-in for multi-tab comparison; additional bilingual exemplars are downloadable account-free from [aikdna.com/en/explore](https://aikdna.com/en/explore) and [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets/releases); non-Mac users can use `@aikdna/kdna-cli`, `@aikdna/kdna-mcp-server`, or [aikdna.com/en/explore](https://aikdna.com/en/explore))
- **Public Reference Repository & Permanent DOI:** [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) (bilingual `2.1.0` editions, SHA-256 digests, and verification checks) · Zenodo Archive DOI [`10.5281/zenodo.24942589`](https://doi.org/10.5281/zenodo.24942589) (Concept DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588))

> **Copy & paste to your Agent (Claude Code / Cursor / Codex / Antigravity; requires Node.js `>=22`):**
> `Download kdna-whitepaper-2.1.0.en.kdna from https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.en.kdna, run npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.0.en.kdna --mode catalog --format human --allow-read to browse the 40-question catalog, and then read the relevant judgments for my question via --mode exact_selection --judgment-id <id1,id2> --format human --allow-read (always pass --format human or --compact; do not use whole_asset).`

---

## 30-Second Quickstart

Requires **Node.js `>=22`**. Creation, local password encryption (container `0.6.0`), validation, selective reading, and diffing are **permanently account-free** and work offline once installed:

```sh
# 1. Create a starter draft, pack a 0.6.0 .kdna work, and export a one-page author review sheet
npx -y @aikdna/kdna-cli@0.47.7 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.47.7 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.7 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.7 review my-judgments.kdna --allow-read --output my-judgments-review.md

# 2. Validate and read selectively (catalog first, then exact_selection with intact premises)
npx -y @aikdna/kdna-cli@0.47.7 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. Protect locally with a password (offline AEAD encryption; interactive --password-prompt or --password-env, no plaintext file on disk)
npx -y @aikdna/kdna-cli@0.47.7 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.47.7 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

- **Start here:** [Start Here](./docs/start-here.md) · [Why KDNA](./docs/why-kdna.md) · [Authoring Guide](./docs/authoring-guide.md) · [Agent Entry](./docs/agent-entry.md)
- **Protocol & roadmap:** [Core Specification](./SPEC.md) · [Judgment Systems](./docs/judgment-systems.md) · [Core Narrative & Boundaries](./docs/core-narrative-and-boundaries.md) · [Public Roadmap](./docs/public-roadmap.md)

---

## Design Principles

1. **Clear scope of validation.** `kdna validate` and `kdna lint` verify file integrity and graph closure—never grading whether human choices or taste are "correct." Verifiable live facts always outrank cached file premises, while personal taste and consequence-bearing trade-offs remain with the human.
2. **Reading is not action permission.** Reading a `.kdna` file delivers structured judgment text; system permissions (editing files, calling APIs, executing actions) always remain with the user and Host.
3. **Visible evolution.** Updating a work creates an explicit new version (`1.0.0` → `1.1.0`) whose changes can be reviewed directly via `kdna diff --format human`.

---

## Repository Structure & Ecosystem

This repository maintains the open KDNA specifications (Container `0.6.0`, R2 semantic line), conformance test vectors, and reference packages under `packages/`:

| Package / Directory | Role |
| --- | --- |
| [`packages/kdna-core`](./packages/kdna-core) (`@aikdna/kdna-core`) | Container `0.6.0` & `0.5.0` admission, canonical IR, integrity digests, packing, and local password encryption |
| [`packages/kdna-read`](./packages/kdna-read) (`@aikdna/kdna-read`) | Selective Read protocol (`catalog`, `exact_selection` with mandatory context closure, expansion handles, and protected unlock) |
| [`packages/kdna-conformance`](./packages/kdna-conformance) (`@aikdna/kdna-conformance`) | Legacy `0.1.0`/`0.36.1` `planLoad` conformance package (Container `0.6.0` runs via `npm run conformance:container-0.6`; public semantic contract runs via `npm run conformance:public-obligations` and `scripts/public-contract/run-vectors.mjs`) |
| [`conformance/public-contract/`](./conformance/README.md#dsp095-public-contract-candidate) | Public semantic contract (`kdna.core/0.8.2` · `kdna.payload.judgment/0.5.1` · base Container `0.5.0` / `kdna.read/0.6.4`) runtime obligations and 94 decision vectors; Container `0.6.0` suite runs via `npm run conformance:container-0.6`; `conformance/` root and `fixtures/` retain frozen historical `0.1.0` `planLoad` regression vectors |
| [`specs/`](./specs) & [`rfcs/`](./rfcs) | Container `0.6.0` contract index ([`specs/README.md`](./specs/README.md)), byte-pinned R2 base schema map ([`SPEC-INDEX.md`](./SPEC-INDEX.md#kdna-public-specification-index)), and design RFCs |
| [`examples/native-team-update`](./examples/native-team-update/README.md) | Minimal synthetic `1.0.0` / `1.1.0` fixture pair for testing CLI reading and `kdna diff` |

Companion public repositories and apps:

- [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) — Official CLI (`@aikdna/kdna-cli@0.47.7`) for creating, reviewing, password-protecting, validating, selectively reading, diffing, and revising Container `0.6.0` works
- [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) — Agent Skills (`kdna-creator`, `kdna-loader`) and optional local stdio MCP adapter (`@aikdna/kdna-mcp-server@0.8.11`)
- [KDNA Work](https://github.com/aikdna/kdna-work) — Open-source desktop workspace for using local `.kdna` assets in AI-assisted tasks
- [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) — Official public `.kdna` works (including bilingual *AIKDNA Whitepaper* `2.1.0`)
- [KDNA Reader](https://aikdna.com/en/downloads) ([`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases)) — Free, Apple-notarized macOS desktop app (Apple Silicon; zero-login built-in Whitepaper & local `.kdna` files; optional free `AIKDNA ID` for multi-tab comparison; no hosted Web Reader — non-Mac users use CLI, MCP, or `/explore` web pages)

---

## Published Package Coordinates

<!-- release-coordinates:begin source=docs/release-coordinates.json -->
**Current publication state (2026-12-08).** Active Container `0.6.0` stable npm coordinates are
published from their reviewed source commits (archived Container `0.5.0` Studio packages remain recorded in
[release-coordinates.json](./docs/release-coordinates.json) and [current-release-support.md](./docs/current-release-support.md)):

| Package | Version | npm tag | Published artifact SHA-256 |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.37.16` | `latest` | `b182c7f912e67f0b11ca64c5f875ede017081ff56a6c186e3a4e77353faa0ce4` |
| `@aikdna/kdna-read` | `0.13.10` | `latest` | `53f62c38feff9d4fd78c49a078685914deb22f6da8252c53bd5c56b5aea4ba93` |
| `@aikdna/kdna-cli` | `0.47.7` | `latest` | `e6413b118fb7279197fd16a3920e13beac793ba462769c5169dec3db2fbef3b9` |

Agent Skills (`aikdna/kdna-skills`) are delivered from Git, alongside the optional local stdio MCP adapter coordinate recorded in the matrix.
Exact source commits, release runs, preserved preview
tags and per-package release identities are in [release-coordinates.json](./docs/release-coordinates.json);
earlier `latest` values stay in the
[distribution history](./docs/current-release-support.md#published-channel-history).
This wave keeps every already-published preview tag unchanged, and **R2** remains a live channel label rather than a relabeled generation.
<!-- release-coordinates:end -->

### Optional Local MCP Adapter (Container `0.6.0`)

| Package | Version | npm tag | Published artifact SHA-256 |
| --- | --- | --- | --- |
| `@aikdna/kdna-mcp-server` | `0.8.11` | `latest` | `36ba06d0ddf414b82b0ec2867d8883e38797bf83b1b36f9c2a204d85b2bf8340` |

> **Note:** For all Container `0.6.0` authoring, reviewing, local encryption, reading, and diffing, use **`@aikdna/kdna-cli@0.47.7`** (with optional local stdio MCP adapter **`@aikdna/kdna-mcp-server@0.8.11`** from [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills)). `@aikdna/kdna-studio-cli` and `@aikdna/kdna-studio-core` remain archived legacy Container `0.5.0` packages; see [Current Release Support](./docs/current-release-support.md) and [0.5 → 0.6 Migration Checklist](./docs/migration-checklist.md) for details.

---

## Local Verification & Contributing

```sh
npm ci
npm test
node scripts/render-release-coordinates.mjs --check
node scripts/check-packaged-readme.mjs
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) to contribute, and [`SECURITY.md`](./SECURITY.md) for security reporting.

## License

Code is licensed under [Apache-2.0](./LICENSE). Documentation and example licenses are stated in [`LICENSE-DOCS`](./LICENSE-DOCS) and [`NOTICE`](./NOTICE).
