# KDNA Authoring Quality and Tiered Gate Contract

**Status:** Active normative contract (`kdna.quality-contract/1`, version `1.1.0`)
**Machine-readable single source of truth:** [`schema/quality-contract.json`](../schema/quality-contract.json)

---

## 1. Purpose

This specification ends two systemic failure modes in KDNA authoring:

1. **Fragmented limits across tools.** Schema, Skills, CLI, Studio, and registries previously enforced six incompatible `focus` length rules. All tools now consume [`schema/quality-contract.json`](../schema/quality-contract.json) as their single source of truth.
2. **Conflating structural validity with quality or human endorsement.** Passing Container `0.6.0` validation (`FORMAT_VALID`) proves only that the container, digests, encryption envelope, and references are structurally sound. It must never be presented as a quality green shield or proof that a human wrote or approved the prose.

This contract complements [`specs/creation-output-boundary.md`](./creation-output-boundary.md) and keeps Core strictly neutral about taste, domain truth, or personal philosophy.

---

## 2. Three Independent Verification Tiers

| Tier | Display Label (EN / ZH) | Owner | Requires | What It Proves |
| --- | --- | --- | --- | --- |
| `FORMAT_VALID` | Format Valid / 结构合法 | Core (`kdna validate`) | — | Container `0.6.0` ZIP layout, manifest, digests (`A`/`C`/`E`/`ir_digest`), RFC-0018 AEAD framing, schema types, reference integrity, and closure soundness. |
| `CRAFT_CHECKED` | Craft Checked / 表达与语义已检 | CLI, Studio, CI | `FORMAT_VALID` | Deterministic, reproducible prose and semantic checks passed with zero blocking errors and zero prohibited toolchain shortcuts. |
| `HUMAN_APPROVED` | Human Approved / 人类已审定 | Named human author | `FORMAT_VALID`, `CRAFT_CHECKED` | Explicit `Stage A` naked topic review before body expansion and explicit per-entry human adoption recorded strictly outside Runtime entries. |

**Strict separation rules:**

- No tier implies a higher tier.
- Registries, websites, and CLIs **must** label `FORMAT_VALID` strictly as `Format Valid` or `Structure Verified` — never as a generic quality badge or endorsement shield.
- Agent-authored works remain lawful first-class assets when honestly labeled Agent-authored; they must never claim `HUMAN_APPROVED` or synthesize human-confirmation flags.
- Peer LLM or sibling sub-agent reviews may surface suggestions, but **never** satisfy `HUMAN_APPROVED`.

---

## 3. Single-Source `focus` Limits and Catalog Decoupling

Because `@aikdna/kdna-read` projects lightweight routing cues (`when` from `scope.statement`, plus sparse `has_conflict`, `has_qualify`, `has_boundary`, and `has_exception` flags) into `compact.catalog[]`, `focus` no longer carries the burden of keyword stuffing for Step 1 routing.

`focus` exists solely to be a clear, natural human question:

| Language Profile | Floor (Error) | Target Range | Warning Above | Hard Error Above |
| --- | --- | --- | --- | --- |
| Chinese / CJK-dominant (`zh`) | `6` weighted units | `10–28` weighted units | `30` weighted units | `38` weighted units (`64` total-char abuse ceiling) |
| English / Latin-dominant (`en`) | `3` words | `6–16` words (`<= 115` chars) | `18` words | `24` words or `150` chars |

Weighting rule: exclude Chinese and English punctuation and whitespace. Count only non-ASCII letter/CJK characters as `1` weighted unit each and contiguous ASCII word tokens as `1` weighted unit each. For `zh`, `38` weighted units is the primary hard ceiling; `max_chars: 64` acts only as a total-character abuse ceiling so legitimate questions containing ASCII technical terms (such as `Info.plist` or `CI`) and punctuation are not falsely blocked. Bare category stubs (`原则`, `规则`, `标准`, `principle`, `rule`, `standard`, `guideline`, `note`) are rejected.

---

## 4. Deterministic `CRAFT_CHECKED` Rules

Downstream validators (CLI, Studio, CI) enforce these rules deterministically without calling an LLM:

| Rule ID | Default Severity | Requirement |
| --- | --- | --- |
| `single_question_only` | `error` | Exactly one question mark (`?` or `？`), placed at the end. Reject zero question marks and multi-question chains (`？？`, `? ... ?`). |
| `no_imperative_question` | `error` | Reject imperative commands or rule statements with a question mark bolted onto the end (for example `"Never skip tests?"`, `"须……？"`, `"严禁……？"` without genuine inquiry framing). |
| `focus_length_ceiling` | `error` | Warn above `30` ZH weighted units / `18` EN words and block above `38` ZH weighted units (`64` total-char abuse ceiling) / `24` EN words / `150` EN chars (punctuation and whitespace excluded). |
| `no_strawman_binary` | `error` | Reject loaded fake-binary contrasts pairing a sensible choice with an absurd caricature (`还是……` / `or ...`). |
| `no_repeated_substring_or_typo` | `error` | Reject ungrammatical adjacent duplicate characters (such as `时时，`), duplicated multi-character phrases, and duplicated punctuation. |
| `qa_polarity_consistency` | `error` | Reject answering an open-ended question (`如何`/`为什么`/`哪些`/`怎样`/`how`/`why`/`which`/`what`) with a bare binary lead (`不是。`/`是的。`/`明确拒绝`/`No.`/`Yes.`). |
| `register_purity` | `warning` | Flag domain-mismatched engineering, legal, or customer-support jargon (such as `严禁`, `核实`, `用户` inside interpersonal philosophy, or boilerplate `说明性情境：`). |
| `no_near_duplicate_focus` | `warning` | Flag exact and near-duplicate `focus` strings after punctuation and whitespace normalization. |
| `highest_question_form` | `warning` | Asset-level `highest_question` should be phrased as a genuine inquiry ending with `?` or `？` (single or compound multi-question framing permitted; declarative statements without a trailing question mark emit a warning). |

---

## 5. Hard Toolchain Prohibitions

Every authoring toolchain (CLI, Skills, desktop Studio, automation scripts) **must** obey these invariants:

1. **No mechanical character-index truncation.** Never slice Chinese `focus` strings or interview questions by character index (such as `text[:24] + "？"` or `text[:59] + "？"`). Overlong drafts must be returned to the author or model for genuine rewriting.
2. **No fabricated graph edges.** When offline, when parsing fails, or when a model lawfully returns an empty relationship list, never invent `conflict` or `qualify` edges between arbitrary neighboring judgments.
3. **No injected system jargon in `value_order`.** Never populate an author's `value_order` with internal framework wording (such as `"高权威实证与刹车底线优先"`). Leave `value_order` empty until the author declares one.
4. **No silent auto-adoption.** `auto_ready_clear` defaults to `false`. AI-proposed candidate judgments stay `pending` until explicitly adopted one by one by a human.
5. **No runtime human-confirmation synthesis.** Human approval receipts live strictly outside Runtime entries and bind to exact revision digests.

---

## 6. `HUMAN_APPROVED` Review Flow

When a work claims human authorship or human approval:

1. **`Stage A` naked topic review (mandatory before body expansion).** Present only `{ judgment_id, focus, when? }` — stripped of defensive prose padding — so a human can judge whether every question is real, clear, natural, and worth asking.
2. **Per-entry explicit adoption.** Every judgment, edge, and `value_order` entry starts as `pending` and transitions only on explicit individual human approval.
3. **No rubber-stamp substitution.** Automated checks (`FORMAT_VALID`, `CRAFT_CHECKED`) and AI reviewer scores inform the author; they never replace human sign-off.
