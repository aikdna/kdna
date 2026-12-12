# Start Here

English | [简体中文](./start-here.zh.md) · [README](../README.md) · [KDNA Reader (macOS)](https://aikdna.com/en/downloads) · [Agent Entry](./agent-entry.md)

Get hands-on with KDNA in a few minutes using **KDNA Reader** and the official CLI **`@aikdna/kdna-cli@0.47.7`** (Container `0.6.0`, Node.js `>=22`, permanently account-free).

---

## 1. Read a Real `.kdna` Work First

Start by opening our first official bilingual work, **AIKDNA Whitepaper `2.1.2`** (*《AIKDNA白皮书》*, authored by Zhang Ling · `CC BY 4.0` · `40` connected judgments · `57` relations):

- **macOS Desktop App (`KDNA Reader v0.3.9` build 35 · Apple Silicon, free, Apple-notarized):** [Download KDNA Reader](https://aikdna.com/en/downloads) (GitHub Releases mirror: [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases/releases)) — opens the built-in bilingual *AIKDNA Whitepaper* `2.1.2` and local public or password-protected `.kdna` files offline without signing in, with optional free `AIKDNA ID` sign-in for multi-tab comparison. Additional bilingual exemplar `.kdna` works are available account-free at [aikdna.com/en/explore](https://aikdna.com/en/explore) and [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets/releases). (No hosted Web Reader; non-Mac users can use `@aikdna/kdna-cli`, `@aikdna/kdna-mcp-server`, or [aikdna.com/en/explore](https://aikdna.com/en/explore).)
- **Direct `.kdna` Downloads (GitHub Release `kdna-whitepaper-2.1.2`):**
  - English (`en`): [`kdna-whitepaper-2.1.2.en.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.en.kdna) (`4,462,987` bytes · SHA-256 `f60aba4ca28ca625ed6435f3d1d362740ef02049a009fdbad8d9d336df1c8f25` · [CDN mirror](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.en.kdna))
  - Chinese (`zh-CN`): [`kdna-whitepaper-2.1.2.zh-CN.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna) (`4,383,820` bytes · SHA-256 `8ee1761a43b6a429aafdb8e717c554753982bc3129274d5b0b6514975ab64849` · [CDN mirror](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna))

---

## 2. Try the CLI in 30 Seconds (`@aikdna/kdna-cli@0.47.7`)

Everything below runs locally on **Node.js `>=22`** with zero online accounts:

```bash
# 1. Create a starter draft, validate it, and build a Container 0.6.0 .kdna work
npx -y @aikdna/kdna-cli@0.47.7 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.47.7 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.7 create --draft draft.json --output my-judgments.kdna --allow-create

# 2. Validate and read selectively (catalog first, then exact_selection with intact premises)
npx -y @aikdna/kdna-cli@0.47.7 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. Export a one-page author review sheet & protect locally with a password (offline RFC-0018 AEAD; interactive --password-prompt or --password-env)
npx -y @aikdna/kdna-cli@0.47.7 review my-judgments.kdna --allow-read --output my-judgments-review.md
npx -y @aikdna/kdna-cli@0.47.7 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.47.7 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

Key tips:
- `--allow-create` and `--allow-read` explicitly authorize local file creation and disclosure; they never grant external system actions.
- When letting an Agent read a multi-judgment `.kdna`, always pass `--format human` or `--compact` and follow `catalog` → `exact_selection`. Do not use `--mode whole_asset` to read judgment bodies inline.

---

## 3. Where to Go Next

| Goal | Guide |
| --- | --- |
| **Understand why judgment deserves its own file format** | [Why KDNA](./why-kdna.md) · [Judgment Systems](./judgment-systems.md) · [Why the Name](./why-the-name.md) |
| **Use `.kdna` with Claude Code, Cursor, Codex, or Antigravity** | [Agent Entry](./agent-entry.md) · [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) |
| **Author your own `.kdna` judgment work** | [Authoring Guide](./authoring-guide.md) |
| **Inspect a `.kdna` file locally in your browser (zero upload)** | Open `docs/inspector/index.html` directly from this repository |
| **Read the technical protocol specification** | [SPEC.md](../SPEC.md) · [SPEC-INDEX.md](../SPEC-INDEX.md) |
| **Check published package versions & support details** | [Status](./status.md) · [Current Release Support](./current-release-support.md) · [Public Roadmap](./public-roadmap.md) |
| **Migrate an older `0.5.0` work to `0.6.0`** | [0.5 → 0.6 Migration Checklist](./migration-checklist.md) |
| **Contribute or report a security issue** | [CONTRIBUTING.md](../CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) |

---

## 4. Public Ecosystem Map

| Repository / App | Purpose |
| --- | --- |
| [`aikdna/kdna`](https://github.com/aikdna/kdna) | Open protocol specification, schemas, conformance suites, `@aikdna/kdna-core`, and `@aikdna/kdna-read` |
| [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) | Official CLI (`@aikdna/kdna-cli@0.47.7`) for `init`, `validate-input`, `create`, `protect`, `validate`, `read`, `diff`, `source-open`, `source-pack`, and `convert` |
| [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) | Agent Skills (`kdna-creator`, `kdna-loader`) and optional local stdio MCP adapter (`@aikdna/kdna-mcp-server@0.8.11`) |
| [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work) | Open-source desktop workspace (`Apache-2.0`, public preview) for using local `.kdna` works in AI-assisted tasks |
| [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) | Official public `.kdna` works (including bilingual *AIKDNA Whitepaper* `2.1.2`) |
| [KDNA Reader `v0.3.9`](https://aikdna.com/en/downloads) · [`kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases) | Free macOS (Apple Silicon, build 35) desktop app (offline zero-login built-in *AIKDNA Whitepaper* `2.1.2` & local `.kdna` files; optional free `AIKDNA ID` for multi-tab comparison; no hosted Web Reader — non-Mac users use CLI, MCP, or `/explore` web pages) |
