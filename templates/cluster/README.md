# Composing Multiple `.kdna` Works

The legacy expanded `KDNA_Cluster.json` project-view layout has been retired.

In **Container `0.6.0`**, each judgment work ships as its own independent, immutable `.kdna` file. To work across multiple domains:

1. Author each domain separately using [`templates/minimal-domain/`](../minimal-domain/) or [`templates/standard-domain/`](../standard-domain/) (`kdna.draft/1`).
2. Keep cross-work references explicit by `{ asset_id, asset_version, judgment_version }` and `judgment_id`.
3. Authorize and read each `.kdna` file separately through `@aikdna/kdna-read` or `@aikdna/kdna-cli` (`catalog` → `exact_selection`), without merging unrelated files behind a hidden global store.

See [`SPEC.md`](../../SPEC.md) and [`docs/authoring-guide.md`](../../docs/authoring-guide.md).
