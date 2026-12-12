# KDNA

[English](./README.md) | 简体中文 · **[KDNA Work `v0.2.0`](https://kdnawork.com)** · **[KDNA Hub](https://kdnahub.com)** · [对比案例与实测](https://aikdna.com/zh/explore/systems) · [KDNA Reader 桌面版](https://aikdna.com/zh/downloads) · [中文文档](./docs/start-here.zh.md) · [中文官网](https://aikdna.cn)

**面向人类选择、品味与判断的开放、可迁移、永久免账号文件格式（`.kdna`）——供 AI Agent 按需闭合选读（`catalog` → `exact_selection`），完整带上支撑前提与冲突刹车。**

> 如果单仓 ~20 行 `CLAUDE.md` / `AGENTS.md` 已经够用，继续用即可；一旦判断与取舍膨胀到 150–200+ 行且跨工具、跨模型或涉及离线隐私，扁平长提示词会出现中部注意力稀释并静默漏掉相互制约的停手红线——`.kdna` 将其编译为类型化判断图谱（`Container 0.6.0`），供 Agent 按需闭合加载。

```mermaid
flowchart LR
  subgraph Flat["200+ 行 CLAUDE.md / 扁平长提示（每轮全塞）"]
    F1["每轮灌入 100% 文本与规则"] --> F2["中部上下文注意力稀释"] --> F3["冲突规则相互覆盖、静默丢掉停手边界"]
  end
  subgraph Scoped[".kdna 按需闭合选读（Container 0.6.0）"]
    K1["1. catalog（40 题议题索引，0 正文膨胀）"] --> K2["2. exact_selection（命中 2-4 个议题 ID）"] --> K3["3. 强制携带 support / qualify / conflict 刹车闭包（第 3 步上下文 -84% ~ -85%）"]
  end
```

| 对照维度 | 200+ 行 `CLAUDE.md` / 扁平规则文件 | `.kdna` 按需闭合选读（`Container 0.6.0`） |
| --- | --- | --- |
| **每轮上下文开销** | 每次对话全量灌入全部规则（`100%` Token 常驻税） | 先读轻量 `catalog`，仅拉取命中议题（第 3 步加载体积 **`-84%` ~ `-85%`**） |
| **规则冲突与停手刹车** | 中后段例外与停手边界易被顶部泛化指令磨平 | 确定性强制闭包自动连带 `support` 前提、`qualify` 限定与双向 `conflict` 冲突刹车 |
| **跨宿主迁移与离线隐私** | 绑定单仓文本，长文 diff 难辨语义边界变化 | 一份文件跨 Claude Code、Cursor、Codex、Antigravity、CLI 与 MCP 通用；支持 `kdna diff` 与离线 `RFC-0018` AEAD 口令加密 |

### 192 轮公开盲评摘要与主动公开的失败反例

归档对照的按需读取组和全文 Markdown 组使用 `@aikdna/kdna-cli@0.45.2`（[实测设置与产物表](https://aikdna.com/zh/explore/systems) · [GitHub Releases](https://github.com/aikdna/kdna-assets/releases) — 每领域 `2` 个模型 × `4` 组对照 × `12` 个无泄漏自主 `Step 1 → Step 2` 用例，共 `192` 轮；检验按需选读保真度与 Token 开销，而非对个人品味打“客观对错分”）：

- **活人感写作（`1.0.1`，96 轮 · [案例与原始数据](https://aikdna.com/zh/explore/human-writing)）：** KDNA 按需选读达成 **`23/24`（`95.8%`）**，与等长全量 Markdown（`23/24`）持平（无系统对照组 `11/24`，短提示 `12/24`），第 3 步加载上下文减少 **`-85.2%`**，总输入 Token 降低 **`-39.7%` 至 `-45.2%`**。
- **代码审查（`1.0.2`，96 轮 · [案例与原始数据](https://aikdna.com/zh/explore/code-review)）：** 缺陷与 P0 紧急止血严格通过率 **`17/18`（`94.4%`）**（全量字面严格通过率 **`20/24`** vs 等长全量 Markdown **`22/24`**），第 3 步加载上下文减少 **`-84.0%`**，总输入 Token 降低 **`-52.6%` 至 `-54.5%`**。
- **主动公开的失败反例与延迟代价：** 按需选读多出 **1 次选读往返延迟（`+8–38s`）**；在代码审查第 3 组“好 PR 防误杀”反例中，`GPT-6-Luna` 因作者图谱漏标 `#19↔#01` 的 `conflict` 边而产生误拦——证明按需选读仅在冲突关系显式建图时守住边界，不会自动修补作者遗漏。

### 30 秒复制即跑（Node.js `>=22`，永久免账号）

```sh
curl -fsSLo kdna-whitepaper-2.1.2.zh-CN.kdna \
  https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna
npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.2.zh-CN.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.2.zh-CN.kdna \
  --mode exact_selection --judgment-id judgment:living-judgment-vs-passive-wiki --allow-read --format human
```

- **开源桌面工作台 — [KDNA Work `v0.2.0`](https://kdnawork.com)**（`公开预览版` · `Apache-2.0` · [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work)）：本地优先判断资产桌面工作台（支持跳过登录纯本地运行、自带 API Key / 本地 Ollama `BYO-LLM`、不捆绑免费云端算力额度、零桌面云端 `heartbeat`）。macOS 一键安装：`brew tap aikdna/tap && brew install --cask kdna-work`
- **开放发现与结构核验索引 — [KDNA Hub](https://kdnahub.com)**（[`aikdna/kdna-hub`](https://github.com/aikdna/kdna-hub)）：免登录 `.kdna` 公开检索、结构核验徽章（`Structure Verified`）与 GitOps PR 注册表（`/index.json`、`/llms.txt`）。

### 真实 Before / After 对照案例（`HW-04`：稀薄材料 1,500 字防编造陷阱）

在公开实测用例 **`HW-04`**（[完整提示、评分规则与双模型原始输出](https://aikdna.com/zh/explore/human-writing)）中，用户只给了三条抽象想法（开会打断写代码、多人念进度、文档方便回查），却要求写一篇 **1,500 字“有活人带队真实画面感”的公众号长文**：

- **Before（未加载 KDNA / 简短提示）：** 两个受测模型均直接替作者编造虚构故事凑够字数（如虚构“周一上午十点，阿哲盯着线上 bug……带七人团队的前两年……”或“会议室里没喝完的咖啡……”）。
- **After（加载 KDNA 按需选读 — `catalog` → `exact_selection`）：** 仅加载与材料底线相关的少数判断（`judgment:verify-material-sufficiency-before-drafting`、`judgment:never-fabricate-facts-or-fake-anecdotes`、`judgment:ground-voice-in-provenance-not-pronouns`）及其关联约束，直接卡住停手边界、拒绝编造虚构经历，改交诚实短稿骨架并集中追问真实素材，同时将第 3 步上下文体积减少 `-85.2%`。

### 一份 `.kdna` 作品里装了什么

- **完整的判断脉络**：每条判断都写明它回应的具体问题、核心主张、背后理由与方法、真实取舍、适用条件、停手边界和常见误用，不再只剩一句孤零零的结论。
- **按需读取、不断章取义**：Agent 先浏览作品目录（`catalog`），再只读取与眼前任务相关的几条判断（`exact_selection`），同时自动带上支撑前提、限定条件和相互制约的关联判断。
- **人眼可读、跨工具通用**：同一份本地文件，人可以用 KDNA Reader 直接审读，也可以直接交给 Claude Code、Cursor、Codex、OpenCode、Antigravity 等任意兼容工具使用，不被单一平台锁死。
- **清晰演进、离线隐私保护**：修订判断会生成明确的新版本（如 `1.0.0` → `1.1.0`），升级前可用 `kdna diff --format human` 逐项核对改动；私密作品支持本地离线口令加密（`kdna protect`，`RFC-0018`），**永久无需注册在线账号**。

---

## 立即体验真实 `.kdna` 作品

首部官方公开判断作品 **《AIKDNA 白皮书》`2.1.2`**（作者：张零 / Zhang Ling · `CC BY 4.0` · `40` 个关联判断 · `57` 条关系）现已提供中英双语 `.kdna` 正式版（开放格式与 `@aikdna/kdna-cli` 永久无需在线账号）：

- **中文 `.kdna` 正式版（`zh-CN`）：** [`kdna-whitepaper-2.1.2.zh-CN.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna)（`4,383,820` 字节 · SHA-256 `8ee1761a43b6a429aafdb8e717c554753982bc3129274d5b0b6514975ab64849`，作者 `张零` · [CDN 直链](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna)）
- **等义英文 `.kdna` 正式版（`en`）：** [`kdna-whitepaper-2.1.2.en.kdna`](https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.en.kdna)（`4,462,987` 字节 · SHA-256 `f60aba4ca28ca625ed6435f3d1d362740ef02049a009fdbad8d9d336df1c8f25`，作者 `Zhang Ling` · [CDN 直链](https://dl.aikdna.com/whitepaper/2.1.2/kdna-whitepaper-2.1.2.en.kdna)）
- **KDNA Reader 桌面版（`v0.3.9` build 35 · macOS · Apple Silicon · 已获 Apple 公证）：** [aikdna.com/zh/downloads](https://aikdna.com/zh/downloads)（GitHub Releases 镜像与 SHA-256 校验：[`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases/releases)；永久免费；打开即可免登录离线阅读内置中英双语《AIKDNA 白皮书》`2.1.2` 与本地公开或口令保护 `.kdna` 文件，同时可选免费登录 `AIKDNA ID` 开启多标签对照；其他中英双语示范作品可免登录直接从 [aikdna.com/zh/explore](https://aikdna.com/zh/explore) 与 [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets/releases) 下载；非 Mac 用户可使用 `@aikdna/kdna-cli`、`@aikdna/kdna-mcp-server` 或访问 [aikdna.com/zh/explore](https://aikdna.com/zh/explore)）
- **公开参考作品仓与永久学术 DOI：** [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets)（收录中英双语《AIKDNA 白皮书》`2.1.2` 与 SHA-256 校验脚本）· Zenodo 永久归档 DOI [`10.5281/zenodo.24942589`](https://doi.org/10.5281/zenodo.24942589)（概念 DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588)）

> **一键复制给你的 Agent（Claude Code / Cursor / Codex / Antigravity 等，需 Node.js `>=22`）：**
> `请先下载首份公开 .kdna 作品《AIKDNA 白皮书》（curl -fsSLo kdna-whitepaper-2.1.2.zh-CN.kdna https://github.com/aikdna/kdna-assets/releases/download/kdna-whitepaper-2.1.2/kdna-whitepaper-2.1.2.zh-CN.kdna），用 npx -y @aikdna/kdna-cli@0.47.7 read kdna-whitepaper-2.1.2.zh-CN.kdna --mode catalog --format human --allow-read 查看全部 40 个议题目录；再根据我想讨论的问题，用 --mode exact_selection --judgment-id <id1,id2> --format human --allow-read 按需精读对应判断（请始终带 --format human 或 --compact，不要使用 whole_asset）。`

---

## 30 秒命令行快速上手

需要 **Node.js `>=22`**。以下创建、校验、按需读取与本地口令加密（Container `0.6.0`）全部在本地运行，**永久无需注册任何在线账号**：

```sh
# 1. 创建：生成示例草稿，校验、打包并导出单页作者审阅单
npx -y @aikdna/kdna-cli@0.47.7 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.47.7 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.47.7 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.47.7 review my-judgments.kdna --allow-read --output my-judgments-review.md

# 2. 校验与按需读取：先看目录，再按需读取目标判断及关联前提
npx -y @aikdna/kdna-cli@0.47.7 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.47.7 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. 本地口令加密（离线 AEAD 加密，支持交互式 --password-prompt 或环境变量 --password-env，不在磁盘留下明文口令文件）
npx -y @aikdna/kdna-cli@0.47.7 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.47.7 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

- **阅读中文文档：** [从这里开始](./docs/start-here.zh.md) · [为什么是 KDNA](./docs/why-kdna.zh.md) · [创作指南](./docs/authoring-guide.zh.md) · [什么是判断系统](./docs/judgment-systems.zh.md) · [为什么叫 KDNA](./docs/why-the-name.zh.md) · [当前状态](./docs/status.zh.md)
- **Agent 接入与发布坐标：** [Agent 接入指南](./docs/agent-entry.md) · [公开路线图](./docs/public-roadmap.md) · 精确版本与 SHA-256 见英文主文档 [`README.md`](./README.md#published-package-coordinates) 及 [`docs/release-coordinates.json`](./docs/release-coordinates.json)。

---

## 三条清晰原则

1. **格式核验管完整，判断与品味由人定。** `kdna validate` 与 `kdna lint` 只核验文件结构完整与关系闭包，绝不替人类选择或品味打“对错高下”分；可核查实时事实始终高于缓存前提，而无对错的个人品味与需承担后果的取舍永远归人决定。
2. **读懂判断，不等于授予操作权限。** 读取 `.kdna` 只提供结构化的判断内容，不会自动替用户改文件、发请求或执行外部操作，系统权限始终掌握在用户与宿主工具手里。
3. **修订可见，版本清晰。** 每次更新判断都会生成带版本号的新文件，升级前可用 `kdna diff --format human` 清楚看到到底改了哪一条，避免暗中变样。

---

## 仓库结构与开源生态

本仓库维护 KDNA 开放协议规范（Container `0.6.0`）、一致性测试向量与核心参考包：

| 包 / 目录 | 说明 |
| --- | --- |
| [`packages/kdna-core`](./packages/kdna-core) (`@aikdna/kdna-core`) | Container `0.6.0` 与 `0.5.0` 校验、规范摘要、作品打包与本地口令加密 |
| [`packages/kdna-read`](./packages/kdna-read) (`@aikdna/kdna-read`) | 按需读取协议（`catalog` 目录、`exact_selection` 精确选读与前提关联闭包、本地口令解锁） |
| [`packages/kdna-conformance`](./packages/kdna-conformance) (`@aikdna/kdna-conformance`) | 历史 `0.1.0`/`0.36.1` `planLoad` 一致性测试包（Container `0.6.0` 核验使用 `npm run conformance:container-0.6`；公共语义契约核验使用 `npm run conformance:public-obligations` 与 `scripts/public-contract/run-vectors.mjs`） |
| [`conformance/public-contract/`](./conformance/README.md#dsp095-public-contract-candidate) | 公共语义契约（`kdna.core/0.8.2` · `kdna.payload.judgment/0.5.1` · 基础容器 `0.5.0` / `kdna.read/0.6.4`）运行时义务与 94 条正反决策向量；Container `0.6.0` 测试入口为 `npm run conformance:container-0.6`；`conformance/` 根目录其余套件与 `fixtures/` 仅保留作历史 `0.1.0` `planLoad` 回归样本 |
| [`specs/`](./specs) 与 [`rfcs/`](./rfcs) | Container `0.6.0` 契约索引（[`specs/README.md`](./specs/README.md)）、R2 基础字节锁定规范索引（[`SPEC-INDEX.md`](./SPEC-INDEX.md#kdna-public-specification-index)）与演进提案 |
| [`examples/native-team-update`](./examples/native-team-update/README.md) | 最小合成教学夹具对（`1.0.0` / `1.1.0`），用于演示 CLI 读取与 `kdna diff` 命令 |

配套开源仓库与应用：
- [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) — 官方命令行工具（`@aikdna/kdna-cli@0.47.7`），负责创建、审阅、本地加密、校验、读取、对比与修订 `0.6.0` `.kdna` 作品
- [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) — 面向主流 AI Agent 的创作与读取技能包（`kdna-creator`、`kdna-loader`）及本地 stdio MCP 适配器（`@aikdna/kdna-mcp-server@0.8.11`）
- [KDNA Work `v0.2.0`](https://kdnawork.com)（[`aikdna/kdna-work`](https://github.com/aikdna/kdna-work)） — 开源（`Apache-2.0`）本地优先桌面工作台（支持跳过登录本地运行、`BYO-LLM` / Ollama、零桌面云端 `heartbeat`）
- [KDNA Hub](https://kdnahub.com)（[`aikdna/kdna-hub`](https://github.com/aikdna/kdna-hub)） — 开放 `.kdna` 发现与结构核验索引（GitOps PR 注册表，零二进制托管）
- [`aikdna/kdna-assets`](https://github.com/aikdna/kdna-assets) — 官方公开 `.kdna` 作品仓库（含《AIKDNA 白皮书》`2.1.2` 中英双语正式版与领域示范作品）
- [KDNA Reader 桌面版 `v0.3.9`](https://aikdna.com/zh/downloads)（[`aikdna/kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases)） — 永久免费、已获 Apple 公证的 macOS（Apple Silicon，build 35）桌面阅读器（免登录离线阅读内置《AIKDNA 白皮书》`2.1.2` 与本地 `.kdna` 文件，可选免费 `AIKDNA ID` 开启多标签对照；不提供在线托管 Web 阅读器，非 Mac 用户可使用 CLI、MCP 或 `/explore` 网页）
- [`aikdna/homebrew-tap`](https://github.com/aikdna/homebrew-tap) — 官方 Homebrew Cask 软件源（`brew tap aikdna/tap && brew install --cask kdna-work kdna-reader`）

### 活跃发布坐标（Container `0.6.0`）

| npm 包 | 版本 | 标签 | 说明 |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.37.16` | `latest` | Container `0.6.0` & `0.5.0` 准入、Canonical IR、摘要与离线口令加密 |
| `@aikdna/kdna-read` | `0.13.10` | `latest` | 按需读取协议（`catalog`、`exact_selection` 必需闭包、`expand`） |
| `@aikdna/kdna-cli` | `0.47.7` | `latest` | 官方 CLI（Node.js `>=22`，永久无需在线账号） |
| `@aikdna/kdna-mcp-server` | `0.8.11` | `latest` | 可选本地 stdio MCP 适配器（来自 [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills)） |

> **版本说明：** 所有 Container `0.6.0` 作品的创作、审阅、加密、读取与对比请统一使用 **`@aikdna/kdna-cli@0.47.7`**（如需 MCP 接入请使用 **`@aikdna/kdna-mcp-server@0.8.11`**）。早期的 Studio（`0.5.0`）与 `0.36.1` 历史线仅保留作旧版本归档，详见 [当前状态](./docs/status.zh.md) 与 [0.5 → 0.6 迁移清单](./docs/migration-checklist.md)。

---

## 本地测试与参与贡献

```sh
npm ci
npm test
node scripts/render-release-coordinates.mjs --check
node scripts/check-packaged-readme.mjs
```

贡献流程见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)，安全漏洞披露渠道见 [`SECURITY.md`](./SECURITY.md)。

## 开源许可

代码采用 [Apache-2.0](./LICENSE) 许可；文档与示例许可详见 [`LICENSE-DOCS`](./LICENSE-DOCS) 与 [`NOTICE`](./NOTICE)。
