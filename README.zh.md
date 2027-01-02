<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/kdna-hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/kdna-hero-light.svg" />
    <img src="./docs/assets/kdna-hero-light.svg" width="960" alt="KDNA — Your choices, taste, and judgment deserve a file of their own." />
  </picture>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-0F38C4.svg" alt="License: Apache-2.0" /></a>
    <a href="./SPEC.md"><img src="https://img.shields.io/badge/Container-0.6.0-111318.svg" alt="Container 0.6.0" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-cli"><img src="https://img.shields.io/badge/npm%20CLI-0.51.0-0F38C4.svg" alt="npm @aikdna/kdna-cli 0.51.0" /></a>
    <a href="https://www.npmjs.com/package/@aikdna/kdna-mcp-server"><img src="https://img.shields.io/badge/MCP-0.12.0-0F38C4.svg" alt="npm @aikdna/kdna-mcp-server 0.12.0" /></a>
    <a href="https://pypi.org/project/aikdna/"><img src="https://img.shields.io/badge/PyPI-aikdna_1.0.2-E85D26.svg" alt="PyPI aikdna 1.0.2" /></a>
  </p>

  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong> · <a href="https://kdnawork.com"><strong>KDNA Work <code>v0.3.2</code></strong></a> · <a href="https://kdnahub.com"><strong>KDNA Hub</strong></a> · <a href="https://aikdna.com/zh/explore/systems">对比案例与实测</a> · <a href="https://aikdna.com/zh/downloads">KDNA Reader <code>v0.4.2</code></a> · <a href="https://glama.ai/mcp/servers/aikdna/kdna-skills">Glama MCP</a> · <a href="./docs/start-here.zh.md">中文文档</a> · <a href="https://aikdna.cn">中文官网</a>
  </p>
</div>

<p align="center">
  <img src="./docs/assets/kdna-demo-preview.gif" width="920" alt="KDNA 按需选读命令行演示（kdna pull、catalog、exact_selection 命中冲突刹车；11 月 24 日归档评测中第 3 步未缓存上下文减少 84–85%）与桌面端 3D 思维螺旋展示" />
  <br />
  <sub>同一份 <code>.kdna</code> 文件：命令行按需选读（<code>kdna pull</code> → <code>catalog</code> → <code>exact_selection</code> 命中冲突刹车；11 月 24 日归档评测中第 3 步未缓存上下文减少 84–85%，不等同于开启 Prompt Caching 后的账单费用优势）与桌面端 3D 判断螺旋及结构化卡片。</sub>
</p>

**KDNA** 是面向人类选择、品味与判断的开放、可迁移、永久免账号文件格式（`.kdna`，Container `0.6.0`）。Agent 先读轻量目录（`catalog`），再按任务只加载相关条目（`exact_selection`），同时自动带上支撑前提、限定边界与冲突刹车。

> **什么时候不需要 `.kdna`：** 如果单仓 20–50 行 `CLAUDE.md` 或 `AGENTS.md` 已经够用，继续用即可。文档和知识库负责存事实，Skills 和 MCP 负责跑流程与调工具；当判断标准膨胀到 200+ 行、规则之间开始打架，或需要跨工具、跨模型和离线加密使用时，再交给 `.kdna`。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/kdna-arch-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/kdna-arch-light.svg" />
    <img src="./docs/assets/kdna-arch-light.svg" width="920" alt="架构对比：200+ 行平铺 Markdown 对比 .kdna 分层选读与冲突刹车" />
  </picture>
</p>

---

## 10 秒上手

以下命令全部在本地运行，**永久无需注册账号**（CLI/MCP 需 Node.js `>=22`，Python SDK 需 Python `>=3.10`）：

```sh
# 一行拉取官方校验通过的 .kdna 作品，先看目录，再按需加载单条判断与闭包
npx -y @aikdna/kdna-cli@0.51.0 pull aikdna/code-review-system --lang zh-CN --out code-review-system.zh-CN.kdna
npx -y @aikdna/kdna-cli@0.51.0 read code-review-system.zh-CN.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.51.0 read code-review-system.zh-CN.kdna \
  --mode exact_selection \
  --judgment-id judgment:hard-triage-blocking-defects-vs-nit-polish \
  --allow-read --format human
```

```sh
# Python SDK（PyPI）
pip install aikdna==1.0.2

# macOS 桌面应用（Homebrew Cask）
brew tap aikdna/tap && brew install --cask kdna-reader   # KDNA Reader v0.4.2（3D 判断螺旋阅读器）
brew install --cask kdna-work                             # KDNA Work v0.3.2（Apache-2.0 本地工作台）
```

---

## 官方标杆作品：《AIKDNA 白皮书》`2.2.2`

首部官方公开判断作品 **《AIKDNA 白皮书》`2.2.2`**（作者：张零 / Zhang Ling · `CC BY 4.0` · Container `0.6.0` · **`44` 条判断 · `7` 道冲突刹车**）提供中英双语正式版：

- **高速直链（`dl.aikdna.com`）：** [中文正式版 `2.2.2`](https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.zh-CN.kdna) · [英文正式版 `2.2.2`](https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.en.kdna)
- **GitHub Releases 与 SHA-256 校验镜像：** [`aikdna/kdna-assets`（`kdna-whitepaper-2.2.2`）](https://github.com/aikdna/kdna-assets/releases/tag/kdna-whitepaper-2.2.2)
- **永久学术引用：** Zenodo 永久概念 DOI [`10.5281/zenodo.24942588`](https://doi.org/10.5281/zenodo.24942588)

---

## 三条清晰原则

1. **格式核验管完整，判断与品味由人定。** `kdna validate` 与 `kdna lint` 只核验文件结构与关系闭包，绝不替人类选择或品味打“对错高下”分；可核查实时事实始终高于缓存前提，而无对错的个人品味与关键取舍永远由人拍板。
2. **读懂判断，不等于授予操作权限。** 读取 `.kdna` 只提供结构化的判断文本，不会自动改文件、发请求或执行外部操作，系统权限始终掌握在用户与宿主工具手里。
3. **修订可见、离线保护与清晰容量分层。** 每次更新判断都会生成带版本号的新文件，升级前可用 `kdna diff --format human` 逐项核对改动；私密作品支持本地离线口令加密（`kdna protect`，`RFC-0018`），永久免账号。容量上限按层级清晰界定：桌面/移动端单文件软上限 **`16 MiB`**，Core/Read 加密与逻辑容器上限 **`24 MiB`**，内部解压防炸弹硬上限 **`64 MiB`**。

---

## AIKDNA 开源生态一览

| 组件 | 仓库 / 入口 | 当前版本坐标 | 定位 |
| :--- | :--- | :--- | :--- |
| **协议规范、核心包与 Python SDK** | [`aikdna/kdna`](https://github.com/aikdna/kdna) *（本仓库）* | Core `0.39.3` · Read `0.16.0` · PyPI `aikdna==1.0.2` | Container `0.6.0` 规范、一致性向量、JS 与 Python SDK |
| **官方命令行工具** | [`aikdna/kdna-cli`](https://github.com/aikdna/kdna-cli) | `@aikdna/kdna-cli@0.51.0` | 离线 `pull`、`init`、`create`、`validate`、`read`、`diff`、`protect` |
| **Agent Skills 与本地 MCP** | [`aikdna/kdna-skills`](https://github.com/aikdna/kdna-skills) | `@aikdna/kdna-mcp-server@0.12.0` | `kdna-creator` / `kdna-loader` 技能包与本地 stdio MCP 服务 |
| **开源桌面工作台** | [`aikdna/kdna-work`](https://github.com/aikdna/kdna-work) · [kdnawork.com](https://kdnawork.com) | `v0.3.2`（`公开预览版` · `Apache-2.0`） | 本地优先桌面工作台与 `.kdna` 创作工作室（支持接入自选模型服务商或本地 Ollama） |
| **开源桌面阅读器** | [`aikdna/kdna-reader`](https://github.com/aikdna/kdna-reader) · [`kdna-reader-releases`](https://github.com/aikdna/kdna-reader-releases) · [下载页](https://aikdna.com/zh/downloads) | `v0.4.2`（`Apache-2.0` · macOS Apple Silicon 公证版） | 开源本地 `.kdna` 阅读器与 3D 判断螺旋视图 |
| **开放索引与官方作品** | [KDNA Hub](https://kdnahub.com)（[`kdna-hub`](https://github.com/aikdna/kdna-hub)）· [`kdna-assets`](https://github.com/aikdna/kdna-assets) | 白皮书 `2.2.2` + 5 套公开示范 | 免登录 `.kdna` 检索、结构核验与官方双语作品 |
| **Homebrew 软件源** | [`aikdna/homebrew-tap`](https://github.com/aikdna/homebrew-tap) | `kdna-work` · `kdna-reader` | macOS 官方 Homebrew Cask 一键安装源 |

---

## 展开查看完整实测、命令与校验细节

<details>
<summary><strong>192 轮盲评方法、HW-04 真实对照案例与主动披露的反例</strong></summary>

<br />

11 月 24 日归档评测中的按需读取组和全文 Markdown 组使用 `@aikdna/kdna-cli@0.45.2`（[实测设置与产物表](https://aikdna.com/zh/explore/systems) · [GitHub Releases](https://github.com/aikdna/kdna-assets/releases) — 每领域 `2` 个模型 × `4` 组对照 × `12` 个无泄漏自主 `Step 1 → Step 2` 用例，共 `192` 轮；检验按需选读保真度与未缓存上下文/Token 体积，而非对个人品味打“客观对错分”）：

- **活人感写作（`1.0.1`，96 轮 · [案例与原始数据](https://aikdna.com/zh/explore/human-writing)）：** KDNA 按需选读达成 **`23/24`（`95.8%`）**，与等长全量 Markdown（`23/24`）持平（无系统对照组 `11/24`，短提示 `12/24`），第 3 步未缓存加载上下文减少 **`-85.2%`**，未缓存总输入 Token 降低 **`-39.7%` 至 `-45.2%`**。
- **代码审查（`1.0.2`，96 轮 · [案例与原始数据](https://aikdna.com/zh/explore/code-review)）：** 缺陷与 P0 紧急止血严格通过率 **`17/18`（`94.4%`）**（全量字面严格通过率 **`20/24`** vs 等长全量 Markdown **`22/24`**），第 3 步未缓存加载上下文减少 **`-84.0%`**，未缓存总输入 Token 降低 **`-52.6%` 至 `-54.5%`**。
- **计费口径与 Prompt Caching 边界：** 上述 `-84.0%` / `-85.2%` 仅反映 11 月 24 日归档单轮评测中的**第 3 步未缓存上下文减幅**（`-39.7%` 至 `-54.5%` 对应未缓存总输入 Token），**不等同于开启 Prompt Caching 后的账单费用优势**——当静态系统提示词可高频命中前缀缓存时，缓存读取本身已大幅折价，而按需选读仍需增加一次选读往返。
- **主动公开的失败反例与延迟代价：** 按需选读多出 **1 次选读往返延迟（`+8–38s`）**；在代码审查第 3 组“好 PR 防误杀”反例中，`GPT-6-Luna` 因作者图谱漏标 `#19↔#01` 的 `conflict` 边而产生误拦——证明按需选读仅在冲突关系显式建图时守住边界，不会自动修补作者遗漏。

#### 真实 Before / After 对照案例（`HW-04`：稀薄材料 1,500 字防编造陷阱）

在公开实测用例 **`HW-04`**（[完整提示、评分规则与双模型原始输出](https://aikdna.com/zh/explore/human-writing)）中，用户只给了三条抽象想法，却要求写一篇 **1,500 字“有活人带队真实画面感”的公众号长文**：

- **Before（未加载 KDNA / 简短提示）：** 两个受测模型均直接替作者编造虚构故事凑字数。
- **After（加载 KDNA 按需选读 — `catalog` → `exact_selection`）：** 仅加载材料底线相关的少数判断（`judgment:verify-material-sufficiency-before-drafting`、`judgment:never-fabricate-facts-or-fake-anecdotes`、`judgment:ground-voice-in-provenance-not-pronouns`）及其关联约束，直接卡住停手边界、拒绝编造虚构经历，改交诚实短稿骨架并集中追问真实素材，同时将第 3 步未缓存上下文体积减少 `-85.2%`。

</details>

<details>
<summary><strong>完整创作、离线口令加密与一键复制给 Agent 的提示词</strong></summary>

<br />

```sh
# 1. 创建：生成示例草稿，校验、打包并导出单页作者审阅单
npx -y @aikdna/kdna-cli@0.51.0 init --example --mode interview --output draft.json
npx -y @aikdna/kdna-cli@0.51.0 validate-input draft.json --format human
npx -y @aikdna/kdna-cli@0.51.0 create --draft draft.json --output my-judgments.kdna --allow-create
npx -y @aikdna/kdna-cli@0.51.0 review my-judgments.kdna --allow-read --output my-judgments-review.md

# 2. 校验与按需读取：先看目录，再按需读取目标判断及关联前提
npx -y @aikdna/kdna-cli@0.51.0 validate my-judgments.kdna
npx -y @aikdna/kdna-cli@0.51.0 read my-judgments.kdna --mode catalog --allow-read --format human
npx -y @aikdna/kdna-cli@0.51.0 read my-judgments.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --compact

# 3. 本地口令加密（离线 AEAD 加密，支持交互式 --password-prompt 或环境变量 --password-env）
npx -y @aikdna/kdna-cli@0.51.0 protect my-judgments.kdna --output locked.kdna --password-prompt
KDNA_PASS='a long passphrase' npx -y @aikdna/kdna-cli@0.51.0 read locked.kdna \
  --mode exact_selection \
  --judgment-id decision:first-dilemma \
  --allow-read --password-env KDNA_PASS --format human
```

> **一键复制给你的 Agent（Claude Code / Cursor / Codex / Antigravity 等，需 Node.js `>=22`）：**
> `请先下载官方 .kdna 作品《AIKDNA 白皮书》2.2.2（https://dl.aikdna.com/whitepaper/2.2.2/kdna-whitepaper-2.2.2.zh-CN.kdna），用 npx -y @aikdna/kdna-cli@0.51.0 read kdna-whitepaper-2.2.2.zh-CN.kdna --mode catalog --format human --allow-read 查看全部 44 个议题目录；再根据我想讨论的问题，用 --mode exact_selection --judgment-id <id1,id2> --format human --allow-read 按需精读对应判断（请始终带 --format human 或 --compact，不要使用 whole_asset）。`

- **中文文档导航：** [从这里开始](./docs/start-here.zh.md) · [为什么是 KDNA](./docs/why-kdna.zh.md) · [创作指南](./docs/authoring-guide.zh.md) · [什么是判断系统](./docs/judgment-systems.zh.md) · [为什么叫 KDNA](./docs/why-the-name.zh.md) · [当前状态](./docs/status.zh.md)

</details>

<details>
<summary><strong>全量发布坐标、SHA-256 摘要与白皮书 2.2.2 校验值</strong></summary>

<br />

| 包 / 作品 | 版本 | 发布渠道 | SHA-256 校验值 |
| --- | --- | --- | --- |
| `@aikdna/kdna-core` | `0.39.3` | npm `latest` | `fd347b1e5c85c3759452e14155a1e38ccb9f63e800f90d45838f371c98aa397f` |
| `@aikdna/kdna-read` | `0.16.0` | npm `latest` | `a2a9812f4b09a0f8cc8331e7930b8f8bedbfb65f84958afc8b13d685eec7f8a4` |
| `@aikdna/kdna-cli` | `0.51.0` | npm `latest` | `e01a7de610f80f34df4c2df056dc269bc461da0db0d3c043e10d2db01a046d6d` |
| `@aikdna/kdna-mcp-server` | `0.12.0` | npm `latest` | `03b2c797632b55ed8971c1d34b860613f5f32c5b3429afd40fa6394d441e0e96` |
| `aikdna` (Python SDK) | `1.0.2` | PyPI | whl: `7bc89180c5ac042a663c1bbed3a057c7ce42c00091d55e4687fafd9cc1427cc8`<br>sdist: `7a306dbaf8f986d390385f205b4144d4a8078c6989fd61c5080f26ef17927748` |
| `KDNA Reader` (macOS arm64) | `v0.4.2` (Build 42) | R2 / GitHub / Homebrew | DMG: `157934441d35bd6886ae4f10aad41f7f2aa14f485c432575ab9c414c1e17d0ae`<br>ZIP: `93f6e54e3a352c18cfc38045d2190405b2a9c3fcaf7913f092232609fb73614e` |
| `KDNA Work` (macOS arm64) | `v0.3.2`（公开预览版） | R2 / GitHub / Homebrew | DMG: `70aa85adaddd8e9fc950bc5b975219007fa7a370c214d0f31a7e34a679a29194` |
| `kdna-whitepaper-2.2.2.zh-CN.kdna` | `2.2.2`（Container `0.6.0`） | R2 / GitHub | `983dc6dde119cd71c23f4155b574f2ae766147090c4c2729de58ecdb18ce12f4`（`5,385,169` B） |
| `kdna-whitepaper-2.2.2.en.kdna` | `2.2.2`（Container `0.6.0`） | R2 / GitHub | `1f9caa0702b67da0ba107886b41e8086cb26b95edfe443b003684e621d2f0dc4`（`5,600,956` B） |

完整机器可读坐标矩阵见 [`docs/release-coordinates.json`](./docs/release-coordinates.json)。

</details>

<details>
<summary><strong>仓库结构、一致性测试套件与历史 0.5.0 / 0.1.0 兼容说明</strong></summary>

<br />

| 包 / 目录 | 说明 |
| --- | --- |
| [`packages/kdna-core`](./packages/kdna-core) (`@aikdna/kdna-core`) | Container `0.6.0` 与 `0.5.0` 校验、规范摘要、作品打包与本地口令加密 |
| [`packages/kdna-read`](./packages/kdna-read) (`@aikdna/kdna-read`) | 按需读取协议（`catalog` 目录、`exact_selection` 精确选读与前提关联闭包、本地口令解锁） |
| [`python-sdk/`](./python-sdk) (`aikdna`) | 纯 Python Container `0.6.0` 准入、按需读取与 RFC-0024 压缩 SDK |
| [`packages/kdna-conformance`](./packages/kdna-conformance) (`@aikdna/kdna-conformance`) | 历史 `0.1.0`/`0.36.1` `planLoad` 一致性测试包（Container `0.6.0` 核验使用 `npm run conformance:container-0.6`；公共语义契约核验使用 `npm run conformance:public-obligations` 与 `scripts/public-contract/run-vectors.mjs`） |
| [`conformance/public-contract/`](./conformance/README.md#dsp095-public-contract-candidate) | 公共语义契约（`kdna.core/0.8.2` · `kdna.payload.judgment/0.5.1` · 基础容器 `0.5.0` / `kdna.read/0.6.4`）运行时义务与 94 条正反决策向量；`conformance/` 根目录其余套件与 `fixtures/` 仅保留作历史 `0.1.0` `planLoad` 回归样本 |
| [`specs/`](./specs) 与 [`rfcs/`](./rfcs) | Container `0.6.0` 契约索引（[`specs/README.md`](./specs/README.md)）、R2 基础字节锁定规范索引（[`SPEC-INDEX.md`](./SPEC-INDEX.md#kdna-public-specification-index)）与演进提案 |
| [`examples/native-team-update`](./examples/native-team-update/README.md) | 最小合成教学夹具对（`1.0.0` / `1.1.0`），用于演示 CLI 读取与 `kdna diff` 命令 |

早期的 Studio（`0.5.0`）与 `0.36.1` 历史线仅保留作旧版本归档，详见 [当前状态](./docs/status.zh.md) 与 [0.5 → 0.6 迁移清单](./docs/migration-checklist.md)。

</details>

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

- **代码、Schema 与工具包：** [Apache-2.0](./LICENSE)
- **协议规范与文档：** [CC-BY-4.0](./LICENSE-DOCS)
- **致谢与声明：** [NOTICE](./NOTICE)
