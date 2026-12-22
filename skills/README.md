# Official Agent Skills

This protocol repository no longer maintains a local `skills/kdna-loader` copy.

Use the canonical Agent Skills and local stdio MCP server in [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills):

- **Installation & upgrades:** [`aikdna/kdna-skills#readme`](https://github.com/aikdna/kdna-skills#readme)
- **Explicit-file Loader Skill (`kdna-loader`):** [`kdna-loader/SKILL.md`](https://github.com/aikdna/kdna-skills/blob/main/kdna-loader/SKILL.md)
- **Authoring Skill (`kdna-creator`):** [`kdna-creator/SKILL.md`](https://github.com/aikdna/kdna-skills/blob/main/kdna-creator/SKILL.md)
- **Published coordinates:** [`docs/release-coordinates.json`](../docs/release-coordinates.json)

The canonical Loader accepts one explicitly selected `.kdna` file, browses `catalog` first (with lightweight `when` trigger cues and sparse brake flags in compact projection), and expands matched judgments via `exact_selection` with mandatory closure intact. It does not scan global stores, auto-select assets, or use retired `plan-load` / `load` commands.
