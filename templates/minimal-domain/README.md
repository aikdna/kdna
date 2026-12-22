# Minimal Domain Template (`Container 0.6.0` / `kdna.draft/1`)

A clean two-judgment starter template for Container `0.6.0`. Each `focus` is a concise single question (`schema/quality-contract.json`), and routing context lives in `applies_when` (projected into `compact.catalog[].when`).

## Files

- `draft.json` — Runnable `kdna.draft/1` input (synthetic starter content; replace with your own judgments).

## Quickstart

```sh
cp templates/minimal-domain/draft.json my-work.draft.json
npx -y @aikdna/kdna-cli@0.47.11 validate-input my-work.draft.json --format human
npx -y @aikdna/kdna-cli@0.47.11 create --draft my-work.draft.json --output my-work.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.11 validate my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 lint my-work.kdna
npx -y @aikdna/kdna-cli@0.47.11 review my-work.kdna --allow-read --output my-work-review.md
```

See [`docs/authoring-guide.md`](../../docs/authoring-guide.md) and [`specs/authoring-quality-contract.md`](../../specs/authoring-quality-contract.md).

## License

Apache-2.0
