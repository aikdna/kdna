# KDNA Public Status

English | [简体中文](./status.zh.md)

## Active Release Line (Container `0.6.0`)

The current production line uses **Container `0.6.0`**, **Judgment Payload `0.5.1`**, and **Selective Read `0.7.0-candidate`**. All core packages below are published on npm `latest` and verified byte-for-byte in [`release-coordinates.json`](./release-coordinates.json):

| Component | Current Version | Role |
| --- | --- | --- |
| `@aikdna/kdna-core` | `0.38.0` | Container `0.6.0` & `0.5.0` validation, Canonical IR, digests, packing, and RFC-0018 local password encryption |
| `@aikdna/kdna-read` | `0.14.0` | Selective Read protocol (`catalog`, `exact_selection` with mandatory closure, `expand`, and password unlock) |
| `aikdna` (Python SDK) | `0.9.2` (PyPI) | Pure-Python Container `0.6.0` admission, selective read, and RFC-0024 compression SDK |
| `@aikdna/kdna-cli` | `0.48.0` | Official CLI (`pull`, `init`, `validate-input`, `create`, `review`, `protect`, `unprotect`, `inspect`, `validate`, `read`, `diff`, `source-open`, `source-pack`, `convert`) |
| `aikdna/kdna-skills` | `main` (`@aikdna/kdna-mcp-server@0.10.0`) | Agent Skills (`kdna-creator`, `kdna-loader`) and optional local stdio MCP adapter |
| `aikdna/kdna-assets` | *AIKDNA Whitepaper* `2.2.2` (`zh-CN` & `en`) | Official public `.kdna` works (`CC BY 4.0`, Container `0.6.0`, `44` judgments · `7` conflict brakes) |
| **KDNA Work** | `v0.2.2` (`Public preview` · `Apache-2.0` · [`kdnawork.com`](https://kdnawork.com) / [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work)) | Local-first desktop workstation & `.kdna` studio (user-connected model providers or local Ollama) |
| **KDNA Reader** | `v0.3.12` · macOS Desktop App (Apple Silicon · [`aikdna.com/en/downloads`](https://aikdna.com/en/downloads) / [`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases/releases)) | Free, Apple-notarized macOS desktop app (opens built-in bilingual *AIKDNA Whitepaper* `v2.2.2` and local public/password-protected `.kdna` files offline with multi-tab reading without signing in; additional bilingual exemplars are distributed account-free on `/explore` & [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets/releases); no hosted Web Reader — non-Mac users use CLI, MCP, or `/explore` web pages) |

Everything in the core loop—creating, validating, encrypting with a local passphrase (`kdna protect`), selectively reading, diffing, and reading locally in KDNA Reader—is **permanently account-free** and works offline.

## Archived Legacy Lines

- **Container `0.5.0` (Studio session line)**: `@aikdna/kdna-studio-cli@0.14.0` and `@aikdna/kdna-studio-core@4.1.0` remain preserved for existing `0.5.0` projects. For new works, use `@aikdna/kdna-cli@0.48.0` (see [`migration-checklist.md`](./migration-checklist.md)).
- **Container `0.1.0` (`CLI 0.36.1`)**: Historical `plan-load` / `load` / `Runtime Capsule` commands are retired. The current CLI `0.48.0` uses `inspect` → `validate` → `read`.

## Further Reading

- [Start Here](./start-here.md) · [Maturity](./maturity.md) · [Current Release Support](./current-release-support.md) · [Public Roadmap](./public-roadmap.md)
