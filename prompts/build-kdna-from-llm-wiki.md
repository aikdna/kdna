# Build a Container `0.6.0` `.kdna` Work from Existing Writings or a Wiki

This prompt guides AI-assisted authoring of a **Container `0.6.0`** `.kdna` work (`kdna.draft/1`) using [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) (`kdna-creator`) and `@aikdna/kdna-cli@0.47.11` (see [`docs/release-coordinates.json`](../docs/release-coordinates.json) and [`specs/authoring-quality-contract.md`](../specs/authoring-quality-contract.md)).

You are **forging** explicit human judgment — **not** passively summarizing a wiki or copying reference documentation. A wiki or collection of notes is a **source**, never an author or automatic endorsement.

---

## Non-Negotiable Quality & Sovereignty Rules

Before drafting a single judgment, follow [`schema/quality-contract.json`](../schema/quality-contract.json):

1. **Three separate gates (never conflated):**
   - `FORMAT_VALID` — container, digests, AEAD, and schema types pass (`kdna validate`).
   - `CRAFT_CHECKED` — deterministic prose and semantic checks pass (`kdna lint`).
   - `HUMAN_APPROVED` — a named human reviewed the **naked `Stage A` topic list** before body expansion and explicitly adopted each entry individually outside Runtime entries.
2. **Good human questions in `focus`:**
   - **Chinese (`zh`):** `10–28` weighted units (warning above `30`, hard error above `38` weighted units or `64` total-char abuse ceiling; punctuation and whitespace excluded).
   - **English (`en`):** `6–16` words (warning above `18` words, hard error above `24` words or `150` chars).
   - **Exactly one genuine trailing question mark** (`?` or `？`). No zero-question statements, no multi-question chains (`？？` / `? ... ?`), no imperative commands with `?` bolted on, and no strawman fake binaries (`normal choice vs. absurd caricature`).
   - Put routing context in `applies_when` (which projects into Step 1 `compact.catalog[].when`), **never** by stuffing keywords into `focus`.
3. **Never fabricate or silently adopt:**
   - Never slice Chinese questions by character index (`text[:24] + "？"`) to satisfy a length check; rewrite naturally instead.
   - Never invent `conflict` or `qualify` edges when sources show none.
   - Never inject internal framework jargon into `value_order`. Leave `value_order` empty unless the author states one.
   - Never treat AI self-review or sibling agent scores as `HUMAN_APPROVED`. Every candidate starts as `pending` until explicitly accepted by the human author.
4. **Honest attribution & answer polarity:**
   - Distinguish verbatim source statements, distilled candidates, and inferred boundaries. Never claim `"the author confirmed X"` without a recorded human reply.
   - Open-ended questions (`why` / `how` / `which` / `what` / `为什么` / `如何` / `哪些` / `怎样`) must answer directly — never open with a bare binary `"No."` / `"Yes."` / `"不是。"` / `"明确拒绝"`.
   - Keep domain register pure: do not leak audit, SRE, or customer-support jargon (`严禁`, `核实`, `用户`, `说明性情境：`) into personal, writing, design, or philosophical works.

---

## Workflow (Two Stages)

### Stage A — Naked Topic Review (Stop for Human Sign-Off)

Read the source material and propose a concise topic list containing **only** `{ id, focus, applies_when }`, stripped of defensive prose padding. Ask the human author to keep, rewrite, split, merge, or drop each question **before** expanding bodies.

### Stage B — Draft Expansion (`kdna.draft/1`), Check & Pack

Only after Stage A approval, expand the approved entries into a `kdna.draft/1` JSON file (see [`templates/standard-domain/draft.json`](../templates/standard-domain/draft.json) for shape):

```json
{
  "format": "kdna.draft/1",
  "asset": {
    "id": "your-domain-slug",
    "type": "domain",
    "title": "Short human title",
    "summary": "One honest sentence describing what choices this work covers.",
    "language": "en",
    "version": "0.1.0"
  },
  "scope": "Where these judgments apply and what sits outside them.",
  "actors": [{ "id": "author", "name": "Author name", "kind": "person" }],
  "highest_question": "One genuine overarching question this work helps decide?",
  "boundaries": "Explicit global stop lines and non-goals.",
  "judgments": [
    {
      "id": "judgment:example",
      "focus": "When two good goals collide, which side gives way first?",
      "statement": "Direct, concrete stance explaining what you protect, what you give up, and why.",
      "applies_when": "Short trigger scenario used for Step 1 catalog routing cues.",
      "boundaries": "Where this judgment stops applying.",
      "exceptions": [],
      "misuse": ["How people or models commonly misapply this judgment."]
    }
  ],
  "relationships": []
}
```

Then validate, lint, pack, and generate a human review sheet:

```sh
npx -y @aikdna/kdna-cli@0.47.11 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.11 create --draft draft.json --output my-work.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.11 validate my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 lint my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 review my-work.kdna --allow-read --output my-work-review.md
```

Present `my-work-review.md` for explicit per-entry human approval (`HUMAN_APPROVED`). Do not store raw private notes, credentials, chat logs, or internal build receipts inside the `.kdna` archive.
