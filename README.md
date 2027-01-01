<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/kdna-hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/kdna-hero-light.svg" />
    <img src="./docs/assets/kdna-hero-light.svg" width="960" alt="KDNA — Your choices, taste, and judgment deserve a file of their own." />
  </picture>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-0F38C4.svg" alt="License: Apache-2.0" /></a>
    <a href="./SPEC.md"><img src="https://img.shields.io/badge/Container-0.6.0-111318.svg" alt="Container 0.6.0" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-cli"><img src="https://img.shields.io/badge/npm%20CLI-0.49.1-0F38C4.svg" alt="npm @aikdna/kdna-cli 0.49.1" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-mcp-server"><img src="https://img.shields.io/badge/MCP-0.10.3-0F38C4.svg" alt="npm @aikdna/kdna-mcp-server 0.10.3" /></a>
    <a href="https://pypi.org/project/aikdna/"><img src="https://img.shields.io/badge/PyPI-aikdna_1.0.0-E85D26.svg" alt="PyPI aikdna 1.0.0" /></a>
  </p>

  <p>
    <strong>English</strong> · <a href="./README.zh.md">简体中文</a> · <a href="https://kdnawork.com"><strong>KDNA Work <code>v0.3.0</code></strong></a> · <a href="https://kdnahub.com"><strong>KDNA Hub</strong></a> · <a href="https://aikdna.com/en/explore/systems">Benchmarks &amp; Cases</a> · <a href="https://aikdna.com/en/downloads">KDNA Reader <code>v0.4.0</code></a> · <a href="https://glama.ai/mcp/servers/aikdna/kdna-skills">Glama MCP</a> · <a href="./docs/start-here.md">Docs</a> · <a href="https://aikdna.com">Website</a>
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
npx -y @aikdna/kdna-cli@0.49.1 pull aikdna/code-review-system --lang en --out code-review-system.en.kdna
npx -y @aikdna/kdna-cli@0.49.1 read code-review-system.en.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.49.1 read code-review-system.en.kdna \
  --mode exact_selection \
  --judgment-id judgment:hard-triage-blocking-defects-vs-nit-polish \
  --allow-read --format human
```

```sh
# Python SDK (PyPI)
pip install aikdna==1.0.1

# macOS Desktop Apps (Homebrew Cask)
brew tap aikdna/tap && brew install --cask kdna-reader   # KDNA Reader v0.4.0 (3D helix viewer)
brew install --cask kdna-work                             # KDNA Work v0.3.0 (Apache-2.0 workstation)
```

---

## Flagship Work: *AIKDNA Whitepaper* `2.2.2`

Our reference public judgment work—***AIKDNA Whitepaper* `2.2.2`** (*《AIKDNA白皮书》*, authored by Zhang Ling / 张零 · `CC BY 4.0` · Container `0.6.0` · **`44` judgments · `7` conflict brakes**)—ships in equivalent English and Chinese `.kdna` editions:

- **Direct CDN (`dl.aikdna.com`):** [English `2.2.2`](https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.en.kdna) · [Chinese `2.2.2`](https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.zh-CN.kdna)
- **GitHub Releases & SHA-256 Mirrors:** [`aikdna/kdna-assets` (`kdna-whitepaper-2.2.2`)](https://github.com/aikdna/kdna-assets/releases/tag/kdna-whitepaper-2.2.2)
- **Permanent Academic Citation:** Zenodo Concept DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588)

---

## Core Design Principles

1. **Validation checks structure, not human taste.** `kdna validate` and `kdna lint` verify container integrity, digests, and graph closure—never grading whether a person's choices are "correct." Verifiable live facts always outrank cached file premises.
2. **Reading is never action permission.** Reading a `.kdna` file delivers structured judgment text only; filesystem, network, and execution permissions always remain with the user and Host.
3. **Explicit versions, offline privacy & unified capacity limits.** Revisions advance cleanly (`1.0.0` → `1.1.0`) and compare in plain text via `kdna diff --format human`. Private works encrypt locally via `kdna protect` (`RFC-0018` AEAD) with zero account required. Capacity ceilings are explicit across layers: **`16 MiB`** unified single-file limit for desktop/mobile clients, **`24 MiB`** max encrypted/logical container archive ceiling in Core/Read, and **`64 MiB`** internal decompressed ZIP safety cap.

---

## The AIKDNA Open Ecosystem

| Component | Repository / Channel | Current Coordinate | Role |
| :--- | :--- | :--- | :--- |
| **Protocol, Core, Read & Python SDK** | [`aikdna/kdna`](https://github.com/aikdna/kdna) *(this repo)* | Core `0.39.1` · Read `0.15.1` · PyPI `aikdna==1.0.1` | Container `0.6.0` specs, conformance vectors, JS & Python SDKs |
| **Official CLI** | [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) | `@aikdna/kdna-cli@0.49.1` | Offline `pull`, `init`, `create`, `validate`, `read`, `diff`, `protect` |
| **Agent Skills & Local MCP** | [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) | `@aikdna/kdna-mcp-server@0.10.3` | `kdna-creator` & `kdna-loader` skills + local stdio MCP server |
| **Desktop Workstation** | [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work) · [kdnawork.com](https://kdnawork.com) | `v0.3.0` (`Public preview` · `Apache-2.0`) | Local-first desktop workstation & `.kdna` studio (user-connected model providers or local Ollama) |
| **Desktop Reader** | [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases) · [Downloads](https://aikdna.com/en/downloads) | `v0.4.0` (macOS Apple Silicon, Apple-notarized) | Free local `.kdna` reader & 3D judgment helix inspector |
| **Open Registry & Official Works** | [KDNA Hub](https://kdnahub.com) ([`kdna-hub`](https://github.com/aikdna/kdna-hub)) · [`kdna-assets`](https://github.com/aikdna/kdna-assets) | Whitepaper `2.2.2` + 5 public exemplars | Zero-login `.kdna` discovery, structural verification & official works |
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
npx -y @aikdna/kdna-cli@0.49.1 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.49.1 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.49.1 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.49.1 review my-judgments.kdna --allow-read --output my-judgments-review.md

# 2. Validate and read selectively (catalog first, then exact_selection with intact premises)
npx -y @aikdna/kdna-cli@0.49.1 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.49.1 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.49.1 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. Protect locally with a password (offline AEAD encryption; interactive --password-prompt or --password-env)
npx -y @aikdna/kdna-cli@0.49.1 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.49.1 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

> **Copy &amp; paste to your Agent (Claude Code / Cursor / Codex / Antigravity; requires Node.js `>=22`):**
> `Download kdna-whitepaper-2.2.2.en.kdna from https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.en.kdna, run npx -y @aikdna/kdna-cli@0.49.1 read kdna-whitepaper-2.2.2.en.kdna --mode catalog --format human --allow-read to browse the 44-question catalog, and then read the relevant judgments for my question via --mode exact_selection --judgment-id <id1,id2> --format human --allow-read (always pass --format human or --compact; do not use whole_asset).`

- **Guides:** [Start Here](./docs/start-here.md) · [Why KDNA](./docs/why-kdna.md) · [Authoring Guide](./docs/authoring-guide.md) · [Agent Entry](./docs/agent-entry.md) · [Core Specification](./SPEC.md) · [Core Narrative &amp; Boundaries](./docs/core-narrative-and-boundaries.md) · [Public Roadmap](./docs/public-roadmap.md)

</details>

<details>
<summary><strong>Published Package Coordinates, SHA-256 Digests &amp; Whitepaper 2.2.2 Checksums</strong></summary>

<br />

<!-- release-coordinates:begin source=docs/release-coordinates.json -->
**Current publication state (2027-01-01).** Active Container `0.6.0` stable npm coordinates are
published from their reviewed source commits (archived Container `0.5.0` Studio packages remain recorded in
[release-coordinates.json](./docs/release-coordinates.json) and [current-release-support.md](./docs/current-release-support.md)):

| Package | Version | npm tag | Published artifact SHA-256 |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.39.1` | `latest` | `f82610c84adc47ac40671016dba477fb45fe31b948c69fec93d6a8f3f9e02bbf` |
| `@aikdna/kdna-read` | `0.15.1` | `latest` | `601f727893a722e557d6320ba96b45f4b81a6b23bea81b0d07317f11d7b683d1` |
| `@aikdna/kdna-cli` | `0.49.1` | `latest` | `07f4b8b1766cb500622c693d363ec5e86ad585aab2557cf00c0a526e43ffd559` |

Agent Skills (`aikdna/kdna-skills`) are delivered from Git, alongside the optional local stdio MCP adapter coordinate recorded in the matrix.
Exact source commits, release runs, preserved preview
tags and per-package release identities are in [release-coordinates.json](./docs/release-coordinates.json);
earlier `latest` values stay in the
[distribution history](./docs/current-release-support.md#published-channel-history).
This wave keeps every already-published preview tag unchanged, and **R2** remains a live channel label rather than a relabeled generation.
<!-- release-coordinates:end -->

#### Additional Live Coordinates, Desktop Apps &amp; Whitepaper `2.2.2` SHA-256

- **MCP Server (`@aikdna/kdna-mcp-server@0.10.3`):** SHA-256 `f6a64b872813089b530e6d81d001cc6ea7683b1758348e089fc9d51e7b45e78c`
- **Python SDK (`aikdna==1.0.1` on PyPI):**
  - Wheel (`aikdna-1.0.0-py3-none-any.whl`): `b4103afa4f72995eff5f000f2e98b5872c4a46030bdadbfac8c03b730fc7f9f0`
  - Source (`aikdna-1.0.0.tar.gz`): `9e8915c6951db9852cccc9c73b91c5bf48c123742b85293967834a2b212874d1`
- **KDNA Reader `v0.4.0` (Build 40 · macOS Apple Silicon):**
  - `KDNA-Reader-0.4.0-build40-arm64.dmg` (`8,596,644` B): `8052307c29aa42265a7a3ac69ec0f1dad06cd6f444b7c6031c6924f052aa679e`
  - `KDNA-Reader-0.4.0-build40-arm64.zip` (`7,851,945` B): `abe0cbfef51330ddd85d5c0168c29291c09dbc20d1081d5ac0fed7648a2ca43e`
- **KDNA Work `v0.3.0` (`Public preview` · macOS Apple Silicon):**
  - `kdna-work-macos-arm64.dmg` (`160,593,331` B): `9b8f1ddbbbc660bcbad91ca95cec62b03b46860bfdcba8ef05d21761475c235d`
- ***AIKDNA Whitepaper* `2.2.2` (`CC BY 4.0`, Container `0.6.0`, `44` judgments / `7` conflict brakes):**
  - `kdna-whitepaper-2.2.2.en.kdna` (`5,600,956` B): `1f9caa0702b67da0ba107886b41e8086cb26b95edfe443b003684e621d2f0dc4`
  - `kdna-whitepaper-2.2.2.zh-CN.kdna` (`5,385,169` B): `983dc6dde119cd71c23f4155b574f2ae766147090c4c2729de58ecdb18ce12f4`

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
