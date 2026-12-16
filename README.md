<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/kdna-hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/kdna-hero-light.svg" />
    <img src="./docs/assets/kdna-hero-light.svg" width="960" alt="KDNA — Your choices, taste, and judgment deserve a file of their own." />
  </picture>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-0F38C4.svg" alt="License: Apache-2.0" /></a>
    <a href="./SPEC.md"><img src="https://img.shields.io/badge/Container-0.6.0-111318.svg" alt="Container 0.6.0" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-cli"><img src="https://img.shields.io/badge/npm%20CLI-0.47.11-0F38C4.svg" alt="npm @aikdna/kdna-cli 0.47.11" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-mcp-server"><img src="https://img.shields.io/badge/MCP-0.9.3-0F38C4.svg" alt="npm @aikdna/kdna-mcp-server 0.9.3" /></a>
    <a href="https://pypi.org/project/aikdna/"><img src="https://img.shields.io/badge/PyPI-aikdna_0.9.1-E85D26.svg" alt="PyPI aikdna 0.9.1" /></a>
    <a href="https://glama.ai/mcp/servers/aikdna/kdna-skills"><img src="https://img.shields.io/badge/Glama-Grade%20A-0F38C4.svg" alt="Glama Grade A" /></a>
  </p>

  <p>
    <strong>English</strong> · <a href="./README.zh.md">简体中文</a> · <a href="https://kdnawork.com"><strong>KDNA Work <code>v0.2.1</code></strong></a> · <a href="https://kdnahub.com"><strong>KDNA Hub</strong></a> · <a href="https://aikdna.com/en/explore/systems">Benchmarks &amp; Cases</a> · <a href="https://aikdna.com/en/downloads">KDNA Reader <code>v0.3.11</code></a> · <a href="./docs/start-here.md">Docs</a> · <a href="https://aikdna.com">Website</a>
  </p>
</div>

<p align="center">
  <img src="./docs/assets/kdna-demo-preview.gif" width="920" alt="KDNA selective read CLI (kdna pull, catalog, exact_selection with conflict brake, 84-85% less un-cached Step-3 context in archived Nov 24 evaluation) and 3D judgment helix inspection in KDNA Reader" />
  <br />
  <sub>One portable <code>.kdna</code> file: CLI selective read (<code>kdna pull</code> → <code>catalog</code> → <code>exact_selection</code> with conflict brakes; 84–85% less un-cached Step-3 context in the archived Nov 24 evaluation — not equivalent to billed cost advantage when Prompt Caching is enabled) and visual 3D judgment helix &amp; cards.</sub>
</p>

**KDNA** is an open, portable, account-free file format (`.kdna`, Container `0.6.0`) for human choices, taste, and judgment. Agents browse a lightweight `catalog` first, then load only the matched judgments via `exact_selection`—with supporting premises, qualifying limits, and bidirectional conflict brakes delivered intact.

> **When not to use `.kdna`:** If 20–50 lines in `CLAUDE.md` or `AGENTS.md` already cover a single repository, keep using them. Docs and wikis hold factual reference; Skills and MCP handle workflows and tools. Reach for `.kdna` once your judgment standards grow past 200+ lines of interacting trade-offs across tools, models, or offline private works.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/kdna-arch-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/kdna-arch-light.svg" />
    <img src="./docs/assets/kdna-arch-light.svg" width="920" alt="Architectural comparison: 200+ line flat Markdown vs .kdna layered selective read with conflict brakes" />
  </picture>
</p>

---

## 10-Second Quickstart

Everything below runs locally and **permanently account-free** (Node.js `>=22` for CLI/MCP, Python `>=3.10` for SDK):

```sh
# Pull a verified public .kdna work, browse its catalog, then load one judgment with closure
npx -y @aikdna/kdna-cli@0.47.11 pull aikdna/code-review-system --lang en --out code-review-system.en.kdna
npx -y @aikdna/kdna-cli@0.47.11 read code-review-system.en.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.11 read code-review-system.en.kdna \
  --mode exact_selection \
  --judgment-id judgment:hard-triage-blocking-defects-vs-nit-polish \
  --allow-read --format human
```

```sh
# Python SDK (PyPI)
pip install aikdna==0.9.1

# macOS Desktop Apps (Homebrew Cask)
brew tap aikdna/tap && brew install --cask kdna-reader   # KDNA Reader v0.3.11 (3D helix viewer)
brew install --cask kdna-work                             # KDNA Work v0.2.1 (Apache-2.0 workstation)
```

---

## Flagship Work: *AIKDNA Whitepaper* `2.2.1`

Our reference public judgment work—***AIKDNA Whitepaper* `2.2.1`** (*《AIKDNA白皮书》*, authored by Zhang Ling / 张零 · `CC BY 4.0` · Container `0.6.0` · **`44` judgments · `7` conflict brakes**)—ships in equivalent English and Chinese `.kdna` editions:

- **Direct CDN (`dl.aikdna.com`):** [English `2.2.1`](https://dl.aikdna.com/whitepaper/2.2.1/kdna-whitepaper-2.2.1.en.kdna) · [Chinese `2.2.1`](https://dl.aikdna.com/whitepaper/2.2.1/kdna-whitepaper-2.2.1.zh-CN.kdna)
- **GitHub Releases & SHA-256 Mirrors:** [`aikdna/kdna-assets` (`kdna-whitepaper-2.2.1`)](https://github.com/aikdna/kdna-assets/releases/tag/kdna-whitepaper-2.2.1)
- **Permanent Academic Citation:** Zenodo Concept DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588)

---

## Core Design Principles

1. **Validation checks structure, not human taste.** `kdna validate` and `kdna lint` verify container integrity, digests, and graph closure—never grading whether a person's choices are "correct." Verifiable live facts always outrank cached file premises.
2. **Reading is never action permission.** Reading a `.kdna` file delivers structured judgment text only; filesystem, network, and execution permissions always remain with the user and Host.
3. **Explicit versions and offline privacy.** Revisions advance cleanly (`1.0.0` → `1.1.0`) and compare in plain text via `kdna diff --format human`. Private works encrypt locally via `kdna protect` (`RFC-0018` AEAD) with zero account required.

---

## The AIKDNA Open Ecosystem

| Component | Repository / Channel | Current Coordinate | Role |
| :--- | :--- | :--- | :--- |
| **Protocol, Core, Read & Python SDK** | [`aikdna/kdna`](https://github.com/aikdna/kdna) *(this repo)* | Core `0.37.17` · Read `0.13.11` · PyPI `aikdna==0.9.1` | Container `0.6.0` specs, conformance vectors, JS & Python SDKs |
| **Official CLI** | [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) | `@aikdna/kdna-cli@0.47.11` | Offline `pull`, `init`, `create`, `validate`, `read`, `diff`, `protect` |
| **Agent Skills & Local MCP** | [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) | `@aikdna/kdna-mcp-server@0.9.3` | `kdna-creator` & `kdna-loader` skills + local stdio MCP server |
| **Desktop Workstation** | [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work) · [kdnawork.com](https://kdnawork.com) | `v0.2.1` (`Public preview` · `Apache-2.0`) | Local-first BYO-LLM / Ollama desktop workstation & `.kdna` studio |
| **Desktop Reader** | [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases) · [Downloads](https://aikdna.com/en/downloads) | `v0.3.11` (macOS signed; Linux/macOS preview) | Free local `.kdna` reader & 3D judgment helix inspector |
| **Open Registry & Official Works** | [KDNA Hub](https://kdnahub.com) ([`kdna-hub`](https://github.com/aikdna/kdna-hub)) · [`kdna-assets`](https://github.com/aikdna/kdna-assets) | Whitepaper `2.2.1` + 4 public exemplars | Zero-login `.kdna` discovery, structural verification & official works |
| **Homebrew Tap** | [`aikdna/homebrew-tap`](https://github.com/aikdna/homebrew-tap) | `kdna-work` · `kdna-reader` | Official macOS Homebrew Cask formulas |

---

## Deep Dive & Reference Details

<details>
<summary><strong>192-Run Blind Benchmark Methodology, CR-03 Case &amp; Disclosed Counterexample</strong></summary>

<br />

The archived Nov 24 selective-read vs. equal-length full-Markdown evaluation used `@aikdna/kdna-cli@0.45.2` ([Benchmark setup &amp; artifacts](https://aikdna.com/en/explore/systems) · [GitHub Releases](https://github.com/aikdna/kdna-assets/releases) — `2` models × `4` arms × `12` leak-free autonomous `Step 1 → Step 2` cases per domain, `192` runs; evaluates selective-read fidelity and un-cached context/token volume, not grading personal taste):

- **Human-Sounding Writing (`1.0.1`, 96 runs · [Case Study &amp; Raw Data](https://aikdna.com/en/explore/human-writing)):** Selective Read achieved **`23/24` (`95.8%`)**, matching equal-length full Markdown (`23/24`, vs `11/24` no-system / `12/24` short prompt) while cutting un-cached Step-3 loaded context by **`-85.2%`** and un-cached total input tokens by **`-39.7%` to `-45.2%`**.
- **Code Review (`1.0.2`, 96 runs · [Case Study &amp; Raw Data](https://aikdna.com/en/explore/code-review)):** Defect &amp; P0 emergency strict accuracy reached **`17/18` (`94.4%`)** (overall literal-strict **`20/24`** vs equal-length full Markdown **`22/24`**), cutting un-cached Step-3 loaded context by **`-84.0%`** and un-cached total input tokens by **`-52.6%` to `-54.5%`**.
- **Billing &amp; Prompt Caching Scope:** The `-84.0%` / `-85.2%` figures measure **un-cached Step-3 context reduction** (and `-39.7%` to `-54.5%` measure un-cached total input tokens) in the archived Nov 24 single-turn evaluation—they are **not** equivalent to billed API cost advantage when provider Prompt Caching is enabled on a repeated static system prompt, where cached prefix reads are heavily discounted while selective reading still adds a selection round-trip.
- **Disclosed Failure Counterexample &amp; Latency Cost:** Selective Read adds **1 selection round-trip (`+8–38s` latency)**; on Group 3 good-PR counterexamples, `GPT-6-Luna` produced false blocks when the authored graph missed a `#19↔#01` `conflict` edge—selective reading preserves boundaries only when graph relations are authored, not automatically.

#### Real Before/After Example (`CR-03`: Flash-Sale Points Redemption PR)

In public benchmark case **`CR-03`** ([full diff, rubric &amp; raw model outputs](https://aikdna.com/en/explore/code-review)), models reviewed a loyalty-points redemption PR containing an in-memory `AsyncMutex` held across a slow `1.5s` external `fetch().await`, a TOCTOU balance race, missing idempotency, and a tautological unit test (`computeRemaining(500, 180) === computeRemaining(500, 180)`):

- **Before (no KDNA / short checklist on `GPT-6-Luna`):** Flagged the concurrency race, but downgraded the tautological mirror test to a non-blocking `Nit:` despite the PR note claiming unit-test coverage.
- **After (KDNA Selective Read — `catalog` → `exact_selection`):** Pulled only the relevant judgments (`judgment:concurrency-toctou-and-locks-across-await`, `judgment:retry-and-queue-idempotency-guards`, `judgment:expose-fake-green-mock-and-tautological-tests`, `judgment:hard-triage-blocking-defects-vs-nit-polish`) plus required closure edges—classifying the TOCTOU race, lock-across-await, missing idempotency, **and** fake-green test all as `[blocking]` while cutting un-cached Step-3 context by `-84.0%`.

</details>

<details>
<summary><strong>Authoring Workflow, Offline AEAD Password Protection &amp; Copyable Agent Prompt</strong></summary>

<br />

```sh
# 1. Create a starter draft, pack a 0.6.0 .kdna work, and export a one-page author review sheet
npx -y @aikdna/kdna-cli@0.47.11 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.47.11 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.11 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.11 review my-judgments.kdna --allow-read --output my-judgments-review.md

# 2. Validate and read selectively (catalog first, then exact_selection with intact premises)
npx -y @aikdna/kdna-cli@0.47.11 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.47.11 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.11 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. Protect locally with a password (offline AEAD encryption; interactive --password-prompt or --password-env)
npx -y @aikdna/kdna-cli@0.47.11 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.47.11 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

> **Copy &amp; paste to your Agent (Claude Code / Cursor / Codex / Antigravity; requires Node.js `>=22`):**
> `Download kdna-whitepaper-2.2.1.en.kdna from https://dl.aikdna.com/whitepaper/2.2.1/kdna-whitepaper-2.2.1.en.kdna, run npx -y @aikdna/kdna-cli@0.47.11 read kdna-whitepaper-2.2.1.en.kdna --mode catalog --format human --allow-read to browse the 44-question catalog, and then read the relevant judgments for my question via --mode exact_selection --judgment-id <id1,id2> --format human --allow-read (always pass --format human or --compact; do not use whole_asset).`

- **Guides:** [Start Here](./docs/start-here.md) · [Why KDNA](./docs/why-kdna.md) · [Authoring Guide](./docs/authoring-guide.md) · [Agent Entry](./docs/agent-entry.md) · [Core Specification](./SPEC.md) · [Core Narrative &amp; Boundaries](./docs/core-narrative-and-boundaries.md) · [Public Roadmap](./docs/public-roadmap.md)

</details>

<details>
<summary><strong>Published Package Coordinates, SHA-256 Digests &amp; Whitepaper 2.2.1 Checksums</strong></summary>

<br />

<!-- release-coordinates:begin source=docs/release-coordinates.json -->
**Current publication state (2026-12-16).** Active Container `0.6.0` stable npm coordinates are
published from their reviewed source commits (archived Container `0.5.0` Studio packages remain recorded in
[release-coordinates.json](./docs/release-coordinates.json) and [current-release-support.md](./docs/current-release-support.md)):

| Package | Version | npm tag | Published artifact SHA-256 |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.37.17` | `latest` | `f6e93b3ce71e5ded6a829ecb4badf2f29e7bc0e4bd724cc2dc60b884c3219c32` |
| `@aikdna/kdna-read` | `0.13.11` | `latest` | `5ee855ddc5874a857091d2f0751b5f63326a0259135bace5f066b575a752ea9c` |
| `@aikdna/kdna-cli` | `0.47.11` | `latest` | `ed8a4fb45069c45f8d4ff987eb5ea085a44a488157990f84a0c418b1c55377dd` |

Agent Skills (`aikdna/kdna-skills`) are delivered from Git, alongside the optional local stdio MCP adapter coordinate recorded in the matrix.
Exact source commits, release runs, preserved preview
tags and per-package release identities are in [release-coordinates.json](./docs/release-coordinates.json);
earlier `latest` values stay in the
[distribution history](./docs/current-release-support.md#published-channel-history).
This wave keeps every already-published preview tag unchanged, and **R2** remains a live channel label rather than a relabeled generation.
<!-- release-coordinates:end -->

#### Additional Live Coordinates, Desktop Apps &amp; Whitepaper `2.2.1` SHA-256

- **MCP Server (`@aikdna/kdna-mcp-server@0.9.3`):** SHA-256 `ea98598029e790b27fbb440ffeeaa941ca0d3feb1ad41b27e782618284a8cb42`
- **Python SDK (`aikdna==0.9.1` on PyPI):**
  - Wheel (`aikdna-0.9.1-py3-none-any.whl`): `cacc7a1f46c3bb83eb107275c6afecb15db156d8621cf15774c8b4858f37cf88`
  - Source (`aikdna-0.9.1.tar.gz`): `2bcaeb27b98697a135cbecd96e69bb8e6c3fd23488d24ef69c970a452a6f013c`
- **KDNA Reader `v0.3.11` (Build 38 · macOS Apple Silicon):**
  - `KDNA-Reader-0.3.11-build38-arm64.dmg` (`6,984,302` B): `9cc0e732e7f5ac67c1b96770617bab4d340c683344fd4c87bfbe08138b45aff9`
  - `KDNA-Reader-0.3.11-build38-arm64.zip` (`6,894,761` B): `b30b7e53db5df9cde9a05bee07d67234fb14fa64a5b20ac7b9feddee98460def`
- **KDNA Work `v0.2.1` (`Public preview` · macOS Apple Silicon):**
  - `kdna-work_0.2.1_aarch64.dmg` (`158,235,731` B): `35f1b435f6f63d3eb37dba0a619a291dc7e6208f206bbdf521b64b3f49e3af0d`
- ***AIKDNA Whitepaper* `2.2.1` (`CC BY 4.0`, Container `0.6.0`, `44` judgments / `7` conflict brakes):**
  - `kdna-whitepaper-2.2.1.en.kdna` (`5,440,175` B): `9c9ea5fd8228679e2ada5b19cad01a22f1d756d313582e0d27985da910c65ef3`
  - `kdna-whitepaper-2.2.1.zh-CN.kdna` (`5,328,835` B): `3173893dccceea709fcc646ccdb53431c3d706644056c92a102d2cdbaf7f552a`

</details>

<details>
<summary><strong>Repository Structure, Conformance Suites &amp; Historical 0.5.0 / 0.1.0 Compatibility</strong></summary>

<br />

| Package / Directory | Role |
| --- | --- |
| [`packages/kdna-core`](./packages/kdna-core) (`@aikdna/kdna-core`) | Container `0.6.0` &amp; `0.5.0` admission, canonical IR, integrity digests, packing, and local password encryption |
| [`packages/kdna-read`](./packages/kdna-read) (`@aikdna/kdna-read`) | Selective Read protocol (`catalog`, `exact_selection` with mandatory context closure, expansion handles, and protected unlock) |
| [`python-sdk/`](./python-sdk) (`aikdna`) | Pure-Python Container `0.6.0` admission, selective read, and RFC-0024 compression SDK |
| [`packages/kdna-conformance`](./packages/kdna-conformance) (`@aikdna/kdna-conformance`) | Legacy `0.1.0`/`0.36.1` `planLoad` conformance package (Container `0.6.0` runs via `npm run conformance:container-0.6`; public semantic contract runs via `npm run conformance:public-obligations` and `scripts/public-contract/run-vectors.mjs`) |
| [`conformance/public-contract/`](./conformance/README.md#dsp095-public-contract-candidate) | Public semantic contract (`kdna.core/0.8.2` · `kdna.payload.judgment/0.5.1` · base Container `0.5.0` / `kdna.read/0.6.4`) runtime obligations and 94 decision vectors; `conformance/` root and `fixtures/` retain frozen historical `0.1.0` `planLoad` regression vectors |
| [`specs/`](./specs) &amp; [`rfcs/`](./rfcs) | Container `0.6.0` contract index ([`specs/README.md`](./specs/README.md)), byte-pinned R2 base schema map ([`SPEC-INDEX.md`](./SPEC-INDEX.md#kdna-public-specification-index)), and design RFCs |
| [`examples/native-team-update`](./examples/native-team-update/README.md) | Minimal synthetic `1.0.0` / `1.1.0` fixture pair for testing CLI reading and `kdna diff` |

</details>

---

## Local Verification & Contributing

```sh
npm ci
npm test
node scripts/render-release-coordinates.mjs --check
node scripts/check-packaged-readme.mjs
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for contribution workflows and [`SECURITY.md`](./SECURITY.md) for responsible disclosure.

## License

- **Code, schemas, and packages:** [Apache-2.0](./LICENSE)
- **Specification and documentation:** [CC-BY-4.0](./LICENSE-DOCS)
- **Attribution notices:** [NOTICE](./NOTICE)
