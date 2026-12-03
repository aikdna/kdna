# Published-section lifecycle fixtures

These Container `0.6.0` bytes were produced with the published Core `0.37.12`
and CLI `0.47.1`, from the CLI's synthetic `team-update` authoring example.
`update:order` declares an external replacement, and `update:evidence`
requires a separate external material. The fixture set omits both external files.

The fixture producer opened the compiled example via `openSectionSourceNode`,
added the two authored references, and packed it with `createSectionAssetNode`.
The published CLI `protect` command encrypted that original into
`historic-locked.kdna`, using the synthetic phrase in the regression test.
The test pins both resulting SHA-256 digests. This exercises compatibility with
published bytes, including the canonical IR digest already bound by the original
section files.
