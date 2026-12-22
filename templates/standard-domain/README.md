# Standard Domain Template (`Container 0.6.0` / `kdna.draft/1`)

A clean three-judgment starter template for Container `0.6.0` demonstrating thematic `sections`, explicit `conflict` and `qualify` brake edges, `boundaries`, and `misuse` notes.

## Files

- `draft.json` — Runnable `kdna.draft/1` input with synthetic starter content complying with [`specs/authoring-quality-contract.md`](../../specs/authoring-quality-contract.md).

## Three-Tier Gate Workflow

1. **`FORMAT_VALID` (structure & digests):** `kdna validate my-work.kdna`
2. **`CRAFT_CHECKED` (prose & semantic checks):** `kdna lint my-work.kdna`
3. **`HUMAN_APPROVED` (explicit human review):** Review the naked `Stage A` topic list before expansion and adopt each entry individually outside Runtime entries.

```sh
cp templates/standard-domain/draft.json my-work.draft.json
npx -y @aikdna/kdna-cli@0.47.11 validate-input my-work.draft.json --format human
npx -y @aikdna/kdna-cli@0.47.11 create --draft my-work.draft.json --output my-work.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.11 validate my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 lint my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 review my-work.kdna --allow-read --output my-work-review.md
```

See [`docs/authoring-guide.md`](../../docs/authoring-guide.md) and [`schema/quality-contract.json`](../../schema/quality-contract.json).

## License

Apache-2.0
