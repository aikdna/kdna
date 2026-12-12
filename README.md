# KDNA

English | [简体中文](./README.zh.md) · **[KDNA Work `v0.2.0`](https://kdnawork.com)** · **[KDNA Hub](https://kdnahub.com)** · [Benchmarks & Cases](https://aikdna.com/en/explore/systems) · [KDNA Reader (macOS)](https://aikdna.com/en/downloads) · [Docs](./docs/start-here.md) · [Status](./docs/status.md) · [Website](https://aikdna.com)

**An open, portable, account-free file format (`.kdna`) for human choices, taste, and judgment — loaded selectively by AI Agents (`catalog` → `exact_selection`) with supporting premises and conflict brakes intact.**

> If ~20 lines in `CLAUDE.md` or `AGENTS.md` already covers one repo, keep using it. Once your standards grow past 150–200+ lines of interacting trade-offs across tools, models, or private works, flat instructions suffer middle-of-prompt drift and drop competing stop-boundaries; `.kdna` compiles them into a typed judgment graph (`Container 0.6.0`) that agents load on demand.

```mermaid
flowchart LR
  subgraph Flat["200+ Line CLAUDE.md / Flat Prompt (Every Turn)"]
    F1["Dump 100% of prose & rules every turn"] --> F2["Lost-in-the-middle dilution"] --> F3["Competing rules silently drop stop-brakes"]
  end
  subgraph Scoped[".kdna Selective Read (Container 0.6.0)"]
    K1["1. catalog (topic index, 0 bodies)"] --> K2["2. exact_selection (2-4 matched IDs)"] --> K3["3. Mandatory support / qualify / conflict closure (-84% to -85% context)"]
  end
```

| Dimension | 200+ Line `CLAUDE.md` / Flat Rules | `.kdna` Selective Read (`Container 0.6.0`) |
| --- | --- | --- |
| **Per-Turn Context** | Loads every rule into every prompt (`100%` token tax) | Browses lightweight `catalog`, loads only matched IDs (`-84%` to `-85%` Step-3 context) |
| **Competing Brakes** | Late or middle exceptions get overridden by generic top rules | Deterministic mandatory closure pulls attached `support`, `qualify`, and bidirectional `conflict` brakes |
| **Portability & Privacy** | Repo-bound prose; edits blur together in long diffs | Travels across Claude Code, Cursor, Codex, Antigravity, CLI & MCP; semantic `kdna diff` + offline `RFC-0018` AEAD passphrase encryption |

### 192-Run Blind Benchmark & Disclosed Counterexample

The archived selective-read and full-Markdown comparisons used `@aikdna/kdna-cli@0.45.2` ([Benchmark setup & artifacts](https://aikdna.com/en/explore/systems) · [GitHub Releases](https://github.com/aikdna/kdna-assets/releases) — `2` models × `4` arms × `12` leak-free autonomous `Step 1 → Step 2` cases per domain, `192` runs; evaluates selective-read fidelity and token cost, not grading personal taste):

- **Human-Sounding Writing (`1.0.1`, 96 runs · [Case Study & Raw Data](https://aikdna.com/en/explore/human-writing)):** Selective Read achieved **`23/24` (`95.8%`)**, matching equal-length full Markdown (`23/24`, vs `11/24` no-system / `12/24` short prompt) while cutting Step-3 loaded context by **`-85.2%`** and total input tokens by **`-39.7%` to `-45.2%`**.
- **Code Review (`1.0.2`, 96 runs · [Case Study & Raw Data](https://aikdna.com/en/explore/code-review)):** Defect & P0 emergency strict accuracy reached **`17/18` (`94.4%`)** (overall literal-strict **`20/24`** vs equal-length full Markdown **`22/24`**), cutting Step-3 loaded context by **`-84.0%`** and total input tokens by **`-52.6%` to `-54.5%`**.
- **Disclosed Failure Counterexample & Cost:** Selective Read adds **1 selection round-trip (`+8–38s` latency)**; on Group 3 good-PR counterexamples, `GPT-6-Luna` produced false blocks when the authored graph missed a `#19↔#01` `conflict` edge—selective reading preserves boundaries only when graph relations are authored, not automatically.

### Run It in 30 Seconds (Node.js `>=22`, Zero Account)

```sh
curl -fsSLo kdna-code-review-system-1.0.2.en.kdna \
  https://github.com/aikdna/kdna-assets/releases/download/kdna-code-review-system-1.0.2/kdna-code-review-system-1.0.2.en.kdna
npx -y @aikdna/kdna-cli@0.47.7 read kdna-code-review-system-1.0.2.en.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.7 read kdna-code-review-system-1.0.2.en.kdna \
  --mode exact_selection --judgment-id judgment:hard-triage-blocking-defects-vs-nit-polish --allow-read --format human
```

- **Desktop Workstation — [KDNA Work `v0.2.0`](https://kdnawork.com)** (`Public preview` · `Apache-2.0` · [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work)): Local-first judgment workstation for macOS & Windows (skip-login offline mode, BYO-LLM / local Ollama, zero bundled cloud credits, zero cloud heartbeat). macOS Homebrew: `brew tap aikdna/tap && brew install --cask kdna-work`
- **Open Registry — [KDNA Hub](https://kdnahub.com)** ([`aikdna/kdna-hub`](https://github.com/aikdna/kdna-hub)): Zero-login `.kdna` discovery & structural verification index (`Structure Verified` badges, `/index.json`, `/llms.txt`).

### Real Before/After Example (`CR-03`: Flash-Sale Points Redemption PR)

In public benchmark case **`CR-03`** ([full diff, rubric & raw model outputs](https://aikdna.com/en/explore/code-review)), models reviewed a loyalty-points redemption PR containing an in-memory `AsyncMutex` held across a slow `1.5s` external `fetch().await`, a TOCTOU balance race, missing idempotency, and a tautological unit test (`computeRemaining(500, 180) === computeRemaining(500, 180)`):

- **Before (no KDNA / short checklist on `GPT-6-Luna`):** Flagged the concurrency race, but downgraded the tautological mirror test to a non-blocking `Nit:` despite the PR note claiming unit-test coverage.
- **After (KDNA Selective Read — `catalog` → `exact_selection`):** Pulled only the relevant judgments (`judgment:concurrency-toctou-and-locks-across-await`, `judgment:retry-and-queue-idempotency-guards`, `judgment:expose-fake-green-mock-and-tautological-tests`, `judgment:hard-triage-blocking-defects-vs-nit-polish`) plus required closure edges—classifying the TOCTOU race, lock-across-await, missing idempotency, **and** fake-green test all as `[blocking]` while cutting Step-3 context by `-84.0%`.

### What a `.kdna` Work Carries

- **Structured judgment, not flat prose** — Each judgment names the concrete question it answers, the core claim, the reasoning and method behind it, real trade-offs, where it applies, where it stops, and common misuses.
- **Selective reading with intact context** — Agents browse the `catalog` first, then load only the relevant judgments via `exact_selection`, with supporting premises, qualifying limits, and conflicting tensions delivered intact.
- **Human-readable and Agent-portable** — One local file opens cleanly in KDNA Reader for human review and runs across Claude Code, Cursor, Codex, OpenCode, Antigravity, or any compatible tool without vendor lock-in.
- **Explicit versions and offline privacy** — Revisions advance cleanly (`1.0.0` → `1.1.0`) and compare in plain text via `kdna diff --format human`. Private works can be password-encrypted offline (`kdna protect`, `RFC-0018`)—**permanently account-free**.

---

## Experience a Real `.kdna` Work

Our first official public judgment work—**AIKDNA Whitepaper `2.1.2`** (*《AIKDNA白皮书》*, authored by Zhang Ling / 张零 · `CC BY 4.0` · `40` connected judgments · `57` relations)—is available in both Chinese and equivalent English `.kdna` editions (open `.kdna` files and `@aikdna/kdna-cli` remain permanently account-free):

- **Chinese `.kdna` (`zh-CN`):** [`kdna-whitepaper-2.1.2.zh-CN.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna) (`4,383,820` bytes · SHA-256 `8ee1761a43b6a429aafdb8e717c554753982bc3129274d5b0b6514975ab64849`, creator `张零` · [CDN mirror](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna))
- **English `.kdna` (`en`):** [`kdna-whitepaper-2.1.2.en.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.en.kdna) (`4,462,987` bytes · SHA-256 `f60aba4ca28ca625ed6435f3d1d362740ef02049a009fdbad8d9d336df1c8f25`, creator `Zhang Ling` · [CDN mirror](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.en.kdna))
- **macOS Desktop App (`KDNA Reader v0.3.9` build 35 · Apple Silicon, Developer ID Signed & Apple Notarized):** [aikdna.com/en/downloads](https://aikdna.com/en/downloads) (GitHub Releases mirror & SHA-256 checksums: [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases/releases); permanently free; opens the built-in bilingual *AIKDNA Whitepaper* `2.1.2` and local public or password-protected `.kdna` files offline without signing in, with optional free `AIKDNA ID` sign-in for multi-tab comparison; additional bilingual exemplars are downloadable account-free from [aikdna.com/en/explore](https://aikdna.com/en/explore) and [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets/releases); non-Mac users can use `@aikdna/kdna-cli`, `@aikdna/kdna-mcp-server`, or [aikdna.com/en/explore](https://aikdna.com/en/explore))
- **Public Reference Repository & Permanent DOI:** [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) (bilingual `2.1.2` editions, SHA-256 digests, and verification checks) · Zenodo Archive DOI [`10.5281/zenodo.24942589`](https://doi.org/10.5281/zenodo.24942589) (Concept DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588))

> **Copy & paste to your Agent (Claude Code / Cursor / Codex / Antigravity; requires Node.js `>=22`):**
> `Download kdna-whitepaper-2.1.2.en.kdna from https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.en.kdna, run npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.2.en.kdna --mode catalog --format human --allow-read to browse the 40-question catalog, and then read the relevant judgments for my question via --mode exact_selection --judgment-id <id1,id2> --format human --allow-read (always pass --format human or --compact; do not use whole_asset).`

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
- [KDNA Work `v0.2.0`](https://kdnawork.com) ([`aikdna/kdna-work`](https://github.com/aikdna/kdna-work)) — Open-source (`Apache-2.0`) local-first desktop workstation for `.kdna` assets (skip-login offline use, BYO-LLM / Ollama, zero cloud heartbeat)
- [KDNA Hub](https://kdnahub.com) ([`aikdna/kdna-hub`](https://github.com/aikdna/kdna-hub)) — Open `.kdna` discovery & structural verification index (GitOps PR registry, zero binary custody)
- [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) — Official public `.kdna` works (including bilingual *AIKDNA Whitepaper* `2.1.2` and domain exemplars)
- [KDNA Reader `v0.3.9`](https://aikdna.com/en/downloads) ([`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases)) — Free, Apple-notarized macOS desktop app (Apple Silicon, build 35; zero-login built-in *AIKDNA Whitepaper* `2.1.2` & local `.kdna` files; optional free `AIKDNA ID` for multi-tab comparison; no hosted Web Reader — non-Mac users use CLI, MCP, or `/explore` web pages)
- [`aikdna/homebrew-tap`](https://github.com/aikdna/homebrew-tap) — Official Homebrew Cask tap (`brew tap aikdna/tap && brew install --cask kdna-work kdna-reader`)

---

## Published Package Coordinates

<!-- release-coordinates:begin source=docs/release-coordinates.json -->
**Current publication state (2026-12-12).** Active Container `0.6.0` stable npm coordinates are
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
