# Contributing to KDNA

## 30-Second Orientation: When to Use `.kdna` (and When Not To)

If 20 to 50 lines in `CLAUDE.md` or `AGENTS.md` already work for a single repository, keep using them.

Reach for `.kdna` (`Container 0.6.0`) when your rules grow past 200+ lines of interacting trade-offs, when competing rules silently drop stop-lines, or when the same judgment standards need to travel across tools (`Claude Code`, `Cursor`, `Codex`, `Antigravity`, CLI, Python, and local MCP) with selective loading (`catalog` -> `exact_selection`), semantic `kdna diff`, and optional offline passphrase encryption (`kdna protect`).

Docs and wikis hold factual reference material. Skills and MCP handle workflows and tools. `.kdna` packages human choices, taste, trade-offs, and stop boundaries into a portable, account-free file.

---

## Three Ways to Contribute

You do not need to modify core cryptography or parser internals to make a useful contribution.

### 1. Share a `.kdna` Work or Report a Failure Counterexample (No Monorepo Code)
- **Publish to KDNA Hub:** Submit your own `.kdna` work to [KDNA Hub](https://kdnahub.com) by opening a PR in [`aikdna/kdna-hub`](https://github.com/aikdna/kdna-hub) adding `registry/<owner>/<slug>.json`. You host immutable `.kdna` releases in your own GitHub repository; KDNA Hub holds metadata and schema verification only.
- **Report real counterexamples:** Test *AIKDNA Whitepaper* `2.2.0` (`44` judgments, `68` relations, `7` conflict brakes) or our public exemplars (`human-writing-system`, `code-review-system`, `fde-enterprise-ai-delivery`, `production-release-gate`) on real tasks and open an issue when an agent misses a boundary or over-blocks.

### 2. Build an Independent Plugin, Extension, or Bridge (Keep Your Repo & Stars)
- Build around `@aikdna/kdna-cli@0.47.8`, `@aikdna/kdna-mcp-server@0.9.0`, `aikdna==0.9.0` (PyPI), or `@aikdna/kdna-core@0.37.17` / `@aikdna/kdna-read@0.13.11` in **your own GitHub repository** (editor extensions, launcher search tools, chat diff bridges, CI checks, or read-only parsers in other languages).
- You keep full repository ownership, license choice, and GitHub Stars. Once you have a working MVP, open an issue or PR here so we can link and credit your project in `aikdna/kdna` and on `kdnahub.com`.
- Browse open ideas tagged `ecosystem-idea` and `good first issue` in [Issues](https://github.com/aikdna/kdna/issues).

### 3. Contribute to Core, CLI, Skills, or Specification
- Look for scoped issues labeled `good first issue` or `help wanted` across [`aikdna/kdna`](https://github.com/aikdna/kdna/issues) (spec, schemas, `kdna-core`, `kdna-read`, Python SDK, conformance), [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli/issues), and [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills/issues) (Agent Skills and local stdio MCP server).
- **Bug reports:** Open an issue using the template and include:
  - `npx -y @aikdna/kdna-cli@0.47.8 --version` (or `kdna --version` if installed globally)
  - `node --version` (Node.js `>=22` required)
  - OS and shell
  - Minimal reproduction steps and expected vs. actual output
- **Feature or spec proposals:** Tag the issue `[RFC]` and describe the concrete user or implementer problem and real consumer before proposing code changes.

---

## Pull Request Workflow & Local Verification

1. Fork and branch from `main`.
2. Keep each PR focused on one logical change.
3. Use `.github/pull_request_template.md` and format your PR title as `area: what changed` (for example, `docs: clarify cli verification steps`).
4. Sign off every commit for DCO (`git commit -s`).
5. Run local checks from the repo root before opening a PR (Node.js `>=22`):

```sh
npm ci
npm test
npm run lint
node scripts/render-release-coordinates.mjs --check
node scripts/check-packaged-readme.mjs
npm run audit:public-confidence
npm run audit:public-narrative
npm run audit:post-cutover
```

If your change affects CLI behavior or `.kdna` fixtures, also verify against the current Container `0.6.0` toolchain:

```sh
npx -y @aikdna/kdna-cli@0.47.8 validate path/to/test.kdna
npx -y @aikdna/kdna-cli@0.47.8 lint path/to/test.kdna --closure --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.8 --help
```

For asset PRs, include the file SHA-256 checksum and `validate` output in the PR description. PRs that fail CI or verification checks will be returned with requested changes.

---

## Five Core Invariants (Plain-Language Rules)

1. **Explicit files only, no hidden global store or silent loading.** Treat `.kdna` as a standalone portable file. Never introduce a required machine-wide registry, background directory scanning, or silent asset activation without explicit user selection.
2. **Reading text is never OS permission.** Opening or reading a `.kdna` file only delivers structured judgment text and provenance; it must never grant shell, filesystem, network, or payment authority, and live verified facts always outrank cached file premises.
3. **Keep validation honest about what it proves.** `kdna validate` and `kdna lint` check container structure, checksums, signatures, and graph closure. Never tie technical validity to "better AI output," universal correctness, or quality badges.
4. **Keep the core offline, account-free, and reviewable via `diff`.** Authoring, validating, reading, diffing, and local password encryption (`kdna protect`) stay offline and account-free. Revisions must produce explicit new versions inspectable with `kdna diff`, never silent in-place overwrites.
5. **Verify against live `main` and ground changes in real consumers.** Check current `--help`, tests, and [`docs/status.md`](./docs/status.md) rather than archived notes or retired commands. New public schemas, packages, repositories, compatibility promises, or breaking removals require an `[RFC]` issue tied to an identified real user or failure.

---

## Developer Certificate of Origin (DCO)

All commits must include a `Signed-off-by:` line. Use `git commit -s` to add it automatically.

If a pull request is squash-merged, the final squash commit must also carry a `Signed-off-by:` trailer that exactly matches the author name and email GitHub assigns to that commit. The trailers on the pull request's source commits do not replace this final-commit requirement.

This certifies that you wrote the code or have the right to submit it under the project's license ([Apache-2.0](./LICENSE)). No CLA is required. See [`DCO.md`](./DCO.md) and [`SECURITY.md`](./SECURITY.md) for policy details.
