# KDNA Demos & Hands-On Experience

The fastest way to experience KDNA is with a real Container `0.6.0` `.kdna` work—either by reading it directly in **KDNA Reader** or by loading it into your AI Agent via **`@aikdna/kdna-cli@0.47.7`** (Node.js `>=22`, permanently account-free).

## 1. Read a Real `.kdna` Work in KDNA Reader

1. Download [KDNA Reader for macOS](https://aikdna.com/en/downloads) (free, Apple-notarized).
2. Open the official bilingual **AIKDNA Whitepaper `2.1.0`** (`40` connected judgments, `CC BY 4.0`):
   - English: [`kdna-whitepaper-2.1.0.en.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.en.kdna)
   - Chinese: [`kdna-whitepaper-2.1.0.zh-CN.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.zh-CN.kdna)

## 2. Try Selective Reading with the CLI

```bash
# Download the official bilingual Whitepaper
curl -fsSLo kdna-whitepaper-2.1.0.en.kdna \
  https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.0/kdna-whitepaper-2.1.0.en.kdna

# 1. Verify container integrity
npx -y @aikdna/kdna-cli@0.47.7 validate kdna-whitepaper-2.1.0.en.kdna

# 2. Browse the 40-judgment catalog
npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.0.en.kdna \
  --mode catalog --format human --allow-read

# 3. Read selected judgments with intact premises and boundaries
npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.0.en.kdna \
  --mode exact_selection --judgment-id judgment:origins,judgment:work-itself \
  --format human --allow-read
```

## 3. Create, Encrypt, and Diff Your Own `.kdna`

```bash
npx -y @aikdna/kdna-cli@0.47.7 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.47.7 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.7 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna --mode catalog --format human --allow-read
```

For full Agent instructions (Claude Code, Cursor, Codex, OpenCode, Antigravity), see [`docs/agent-entry.md`](../docs/agent-entry.md).
