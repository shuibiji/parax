# ParaX

[中文](#中文) | [English](#english)

PRD-driven, gated, traceable workflows for Claude Code and Codex.

---

<!-- zh:start -->
# 中文

## ParaX 是什么

ParaX 把软件交付拆成可单独运行、也能串联的 Skill：先把需求写成可验证的 Plan，再做计划评审、行为用例、实现、代码评审、可执行 QA 和发布。Plan、Review、CASE、QA、Design、TODO 和 Ship 之间通过明确的 Markdown/JSON/JSONL 产物交接，不靠一句“已经完成”冒充证据。

ParaX 支持 Claude Code 和 Codex。Claude Code 当前安装 28 个 Skill；Codex 安装其中 24 个，不安装只适用于 Claude 会话控制的 `/codex`、`/careful`、`/freeze`、`/unfreeze`。

## 致谢与来源说明

感谢 [gstack](https://github.com/garrytan/gstack) 和 [Superpowers](https://github.com/obra/superpowers)。它们证明了 Skill 可以承载完整的软件工程流程，而不只是保存提示词。

ParaX 与这些项目没有隶属、合作或官方认可关系，也不代表上游作者。ParaX 不是 gstack 的改名版本。

- **从 gstack 获得灵感：** 按交付阶段组织 Skill、先读证据再行动、让上一步产物成为下一步输入，以及用真实命令、合成记录、变异守卫和端到端运行验证散文机制。
- **在机制层直接移植（directly ported）：** 模板/Resolver 生成宿主 Skill 的骨架、分阶段的 Plan Review/QA/Ship 交接、Browser/Design 的命令与 daemon 状态模型、Setup 的 canonical Runtime + Skill 链接/Repair 方式、更新检查与延后提醒流程，以及同类型的验证手段。实现已按 ParaX 的路径、产物、宿主和安全边界重写；没有照搬 gstack 的人物、角色或业务文案。
- **按 ParaX 业务改造（adapted）：** 评审使用技术维度与清单，不使用 CEO、专家、评审员或“审查大军”；纯后端 QA 运行命令/测试/HTTP，不强行启动 Browser；QA 以最终 `run.json` 为机器权威；状态按项目隔离；生命周期支持 npm、npx 和 Git 三种来源。
- **ParaX 自有流程：** `/implement`、`/tdd`、`/bdd`、`/plan-case`、`/checklists`、`/codegraph`，以及 Plan 内 REVIEW/CASE 的确定性结构和 finalized QA/Design 消费合同。这些不是 gstack 缺口，也不归因于 gstack。
- **从 Superpowers 吸收：** TDD、先验证再声明完成、Skill 自测和测试 Skill 本身的纪律；ParaX 仍使用自己的产物、门禁和宿主生成机制。

## npm 发布状态

> **截至 2026-08-26，`parax-skills` 尚未发布到 npm；公开 registry 实测返回 `E404`。** 在首次正式发布完成前，下面的 npm/npx 命令会失败。此状态不会被写成“已经可安装”。有源码访问权限时可以先使用 Git 源码安装。

首次正式 npm 版本是 `1.0.0`。真正执行 `npm publish` 需要最后一次明确确认；发布后还必须运行 `bun run verify:published`，从 registry 安装不可变的 `parax-skills@1.0.0` 并执行 CLI 冒烟验证。

## 前置条件

| 项目 | 要求 | 用途 |
|---|---|---|
| Git | 已安装 | Git 源码安装、项目识别和 Ship 流程 |
| Bun | Bun 1.0+ | Setup、Runtime、生成器和 CLI |
| Node.js + npm/npx | 已安装 | npm 全局安装、一次性 npx 安装和升级 |
| Claude Code 和/或 Codex | 至少一个 | 选择要安装的宿主；Setup 只安装明确选择的宿主 |

ParaX 不会替你安装 Git、Bun、Node.js、npm、Claude Code 或 Codex。Setup 会真实启动一次 Chromium 来确认 Browser 能工作；如果本机没有可用浏览器，它会把 Playwright Chromium 安装到配置的 Playwright 缓存目录。

## 平台状态

| 平台 | 状态 |
|---|---|
| Linux | **已支持并测试（supported and tested）** |
| macOS | **尽力支持（best-effort）**，尚未进入 CI 实测 |
| WSL2 | 按 Linux 方式预期可用，**尚未测试（not yet tested）** |
| 原生 Windows | **实验性（experimental）**，尚未测试；当前 Setup 的 PATH 探测和多个 Skill 仍依赖 shell/Bash 语义，不能宣称完全支持 |

原生 Windows 用户当前优先使用 WSL2。

## 安装

安装 npm 包本身没有 `postinstall`，不会修改 Claude、Codex、`~/.parax` 或当前项目。只有你显式运行 Setup 才会写宿主配置。

### 方式一：全局 npm

发布后可使用：

```bash
npm install --global parax-skills
parax setup
```

这会保留一个持久的 `parax` 命令。后续使用 `parax doctor`、`parax upgrade` 和 `parax uninstall`。

### 方式二：一次性 npx

发布后可使用：

```bash
npx --yes parax-skills setup
```

npx 缓存可以被 npm 删除；Setup 会把 Runtime、依赖和 Skill 复制到宿主的耐久目录，所以已安装 Skill 不依赖 npx 缓存。再次运行公共 CLI 时使用 `npx --yes parax-skills <command>`，或者在会话内运行 `/parax-upgrade`。

### 方式三：Git 源码

当前没有公开源码仓库 URL；不要把私有地址当成公开下载地址。有源码访问权限时：

```bash
git clone <parax-repository-url> parax
cd parax
./setup
```

根目录 `./setup` 会核验当前 Git checkout，并把该路径记录为安装来源。以后升级会保留 Git 模式，只允许干净工作树做 fast-forward 更新，不会 `reset`、`clean` 或覆盖本地改动。

## Setup

交互式 Setup 会显示 Claude Code 和 Codex 是否在 `PATH` 上，但不会替你选择，也不会禁止安装暂时不在 `PATH` 上的宿主：

```bash
parax setup
```

非交互环境必须明确指定：

```bash
parax setup --host claude --quiet
parax setup --host codex --quiet
parax setup --host both --quiet
parax setup --host auto --quiet
```

`auto` 只安装当前检测到的宿主。`both` 安装两者。ParaX 不提供按单个 Skill 勾选；每个宿主安装它支持的完整 Skill 集合。首次交互安装会说明 question tuning，并默认保持关闭。

Git 安装把上面的 `parax setup` 换成 `./setup`；npx 安装换成 `npx --yes parax-skills setup`。

## 快速开始与推荐流程

完整评审链：

```text
/plan → /autoplan → /plan-case → /implement → /review → /ship
```

手动逐项评审链：

```text
/plan → /plan-review → /plan-eng-review → /plan-case → /implement → /review → /ship
```

如果本次交付需要运行时验收，在 `/review` 后、`/ship` 前运行 `/qa`（允许修复已复现问题）或 `/qa-only`（只报告）。Web/UI 场景可以使用持久 Browser；纯后端场景使用测试、命令或 HTTP 边界，不会为了形式启动 Browser。

### 单独运行规则

- `/plan` 是入口，始终可以单独运行。
- `/autoplan`、`/plan-review`、`/plan-eng-review`、`/plan-design-review` 和 `/plan-case` 需要已有 Plan；找不到时会提示先运行 `/plan`，不会伪造评审或 CASE。
- `/implement`、`/review`、`/ship` 可以单独运行。存在 Plan 时会消费 Plan 和已完成评审；没有 Plan 时按用户当前要求或分支 diff 工作。
- 有 Plan 的实现必须满足当前 `/plan-eng-review` 门禁；只跑 `/plan-review` 不能代替技术评审。
- `/qa` 和 `/qa-only` 可以单独运行；它们根据可观察边界选择 Browser、HTTP、命令或测试。
- `/design-consultation`、`/design-shotgun`、`/design-html`、`/design-review` 和辅助 Skill 也可以按各自输入单独运行。

## 全部 Skill

下面两张表由当前 `skills/*/SKILL.md.tmpl` frontmatter 名单守卫。新增、删除或改名 Skill 后，README 不同步会使免费门失败。

<!-- skills:zh:start -->
| Skill | 类别 | 作用 |
|---|---|---|
| `/autoplan` | 计划编排 | 串行运行适用的计划评审并进入最终批准门 |
| `/bdd` | 规则 | 提供 Given/When/Then 行为场景写作标准 |
| `/careful` | 安全 | 在执行破坏性 Bash 前要求确认 |
| `/checklists` | 规则 | 为实现和评审提供同一份领域编码标准 |
| `/codegraph` | 代码理解 | 使用外部 codegraph MCP 加速结构事实查询，失败时降级而不阻塞 |
| `/codex` | 第二意见 | 通过本机 Codex CLI 做评审、对抗挑战或开放咨询 |
| `/context-restore` | 上下文 | 恢复项目级 checkpoint 和下一步 |
| `/context-save` | 上下文 | 保存小型项目级工作 checkpoint |
| `/design-consultation` | 设计 | 建立或更新项目设计系统 |
| `/design-html` | 设计 | 把已批准方向、Plan、图片、原型或描述变成验证过的 HTML/框架原型 |
| `/design-review` | 设计 | 在真实页面上采集响应式证据并评审或修复已确认问题 |
| `/design-shotgun` | 设计 | 生成多个实质不同的方向，收集比较反馈并记录批准结果 |
| `/freeze` | 安全 | 把写入限制在一个目录 |
| `/implement` | 实现 | 按 Plan 或当前请求执行实现，并遵守 TDD 与 checklist 门禁 |
| `/learn` | 记忆 | 查询、统计、导出或整理项目 learnings |
| `/parax-upgrade` | 生命周期 | 检查并按原安装模式升级 ParaX |
| `/plan` | 计划 | 把模糊需求变成经证据验证的 Plan |
| `/plan-case` | 计划 | 在 Plan 尾部生成一个当前 BDD/CASE 报告 |
| `/plan-design-review` | 计划评审 | 在实现前评审 Plan 的 UI/UX 决策并回写约束 |
| `/plan-eng-review` | 计划评审 | 明确实现合同、复用、依赖、失败模式、测试和复杂度 |
| `/plan-review` | 计划评审 | 评审方向、前提、范围、替代方案、一致性和完整性 |
| `/plan-tune` | 配置 | 管理 AskUserQuestion 偏好和统计 |
| `/qa` | QA | 执行真实行为、写最终证据，并只修复已复现失败 |
| `/qa-only` | QA | 执行真实行为并发布最终证据，不修改业务代码或测试 |
| `/review` | 代码评审 | 在 Ship 前检查分支 diff、测试、完整性和风险 |
| `/ship` | 发布 | 运行发布门、维护 VERSION/CHANGELOG、提交、推送并创建 PR/MR |
| `/tdd` | 规则 | 强制 RED → GREEN → REFACTOR |
| `/unfreeze` | 安全 | 解除 `/freeze` 写入边界 |
<!-- skills:zh:end -->

## 产物与状态

全局状态默认在 `~/.parax/`，项目状态在 `~/.parax/projects/<slug>/`。主要产物包括：

- Plan，以及同一文件中的唯一 `## PARAX REVIEW REPORT` 和末尾 `## PARAX CASE REPORT`；
- append-only Review ledger；
- QA run 目录和机器权威 `run.json`；
- Design session、批准记录、HTML、截图和审计证据；
- 项目 learnings、question preferences、TODO 交接和 Ship 记录。

不要手工复制一个旧 Plan/QA JSON 来“通过”门禁；消费者会检查结构、状态、来源和当前性。

## 配置

```bash
parax config                       # 交互编辑，需要 TTY
parax config list                  # 当前值和来源
parax config defaults              # 只显示默认值，不重置
parax config get <key>
parax config set <key> <value>
```

| Key | 默认值 | 说明 |
|---|---|---|
| `explain_level` | `default` | `default` 或更短的 `terse` |
| `routing_declined` | `false` | 内部路由状态；不出现在交互菜单 |
| `update_check` | `true` | 是否自动检查更新 |
| `auto_upgrade` | `false` | 是否在发现新版本后自动升级；身份门仍然执行 |
| `codex_reviews` | `enabled` | 启用或禁用 Codex 第二意见 |
| `question_tuning` | `false` | 是否应用已保存的提问偏好 |
| `cross_project_learnings` | `false` | 是否允许搜索其他项目中用户明确陈述的 learnings |
| `workspace_root` | `~/conductor/workspaces` | Ship 的兄弟 workspace 根；设为 `null` 关闭扫描 |

## Doctor 与 Repair

```bash
parax doctor
parax setup --repair
```

`parax doctor` 是只读命令：检查已拥有 Runtime、版本、宿主注册、canonical Skill 副本、Codex metadata 和 Claude hooks，并报告 foreign、partial、stale、missing 或 broken 状态。

`parax setup --repair` 只修复已经存在且能证明归 ParaX 所有的宿主，不会因为另一个 CLI 出现在 `PATH` 上就新增宿主。

## Upgrade

```bash
parax upgrade
```

升级先读取 Setup 写入的所有权记录：

- global npm 保持 global npm；
- npx 使用新的临时包刷新耐久 Runtime，不把缓存路径写入记录；
- Git 保持原 checkout，要求工作树干净，只执行经过验证的 fast-forward。

npm 升级前会核对 registry 包名和 description；Git 升级会核对已记录源码路径、包身份、upstream 和祖先关系。Repair 前先备份所有已安装 Runtime；Repair 失败时恢复旧 Runtime，并以非零状态退出，不会声称成功。

## Uninstall

```bash
parax uninstall
parax uninstall --force
parax uninstall --keep-state
```

Uninstall 先发现 Browser/Design daemon，只向 PID、命令标记和状态都匹配的进程发送停机请求或信号；身份无法验证的进程不会被终止。之后只删除 ParaX 所有权可证明的 Runtime、Skill 和 hooks。`--keep-state` 保留配置与项目状态。共享 Playwright 浏览器缓存始终保留。

Uninstall **不会**自动删除全局 npm 包或 Git checkout：

```bash
npm uninstall --global parax-skills   # 仅全局 npm 模式，先运行 parax uninstall
rm -rf <your-parax-checkout>          # 仅 Git 模式，确认路径后由你手工执行
```

npx 模式没有需要删除的持久 npm 包。

## 常见问题

**npm/npx 返回 E404**：截至 2026-08-26 包尚未发布。不要反复改 registry 或复制凭据；等待首次发布，或使用你有权限访问的 Git 源码。

**Skill 没出现或链接损坏**：运行 `parax doctor`，确认归属后运行 `parax setup --repair`。不要手工覆盖同名外来 Skill。

**Setup 找不到宿主**：检查 Claude Code/Codex 是否在 `PATH`；也可以显式用 `--host claude` 或 `--host codex` 安装，但宿主 CLI 本身仍需单独安装。

**Chromium 启动失败**：确认系统 Chrome/Chromium 可执行，或让 Setup 在隔离的 Playwright 缓存中安装 Chromium；必要时设置 `PARAX_BROWSER_EXECUTABLE_PATH` 后重跑 Setup。

**Git 升级拒绝执行**：提交或 stash 源码 checkout 中的本地变更，并确认当前分支配置了 upstream。ParaX 不会 reset 或 clean。

**原生 Windows 问题**：当前优先在 WSL2 中运行；原生 Windows 仍是实验性状态。

<!-- zh:end -->

---

<!-- en:start -->
# English

## What ParaX is

ParaX splits software delivery into Skills that can run independently or as a pipeline: turn intent into a verified Plan, review it, define behavior cases, implement, review code, execute QA, and ship. Plan, Review, CASE, QA, Design, TODO, and Ship exchange explicit Markdown/JSON/JSONL artifacts. A sentence claiming that work is complete is not treated as evidence.

ParaX supports Claude Code and Codex. Claude Code currently receives all 28 Skills. Codex receives 24; it omits `/codex`, `/careful`, `/freeze`, and `/unfreeze`, which depend on Claude-specific session controls.

## Thanks and provenance

Thank you to [gstack](https://github.com/garrytan/gstack) and [Superpowers](https://github.com/obra/superpowers). They demonstrated that Skills can carry a complete engineering process rather than act as prompt snippets.

ParaX is not affiliated with, endorsed by, or an official distribution of either project. It is not a renamed gstack build.

- **Inspired by gstack:** organizing Skills by delivery stage, reading evidence before acting, passing artifacts between stages, and validating prose mechanisms with real commands, synthetic records, mutation guards, and end-to-end runs.
- **Directly ported at the mechanism level:** the template/Resolver-to-host-Skill skeleton, staged Plan Review/QA/Ship handoffs, Browser/Design command and daemon-state model, Setup canonical Runtime + Skill linking/Repair flow, update-check and snooze flow, and the corresponding classes of tests. The implementation was rewritten for ParaX paths, artifacts, hosts, and safety boundaries; gstack's people/role framing and business prose were not copied.
- **Adapted for ParaX:** reviews use technical dimensions and checklists instead of CEOs, experts, reviewers, or review armies; backend QA uses tests, commands, or HTTP without forcing Browser startup; finalized `run.json` is the QA machine authority; state is project-isolated; lifecycle behavior covers npm, npx, and Git sources.
- **ParaX-owned workflows:** `/implement`, `/tdd`, `/bdd`, `/plan-case`, `/checklists`, `/codegraph`, deterministic REVIEW/CASE structure inside the Plan, and finalized QA/Design consumer contracts. These are not attributed to gstack.
- **Learned from Superpowers:** TDD, verify-before-completion discipline, Skill self-testing, and testing the Skill itself. ParaX keeps its own artifacts, gates, and host-generation mechanism.

## npm publication status

> **As of 2026-08-26, `parax-skills` is not yet published to npm; the public registry returns `E404`.** The npm/npx commands below will fail until the first publication completes. This README does not present an unpublished package as installable. If you have source access, use the Git source mode meanwhile.

The first formal npm version is `1.0.0`. Running the real `npm publish` still requires final explicit approval. After publication, `bun run verify:published` must install the immutable `parax-skills@1.0.0` release from the registry and run the installed CLI smoke test.

## Prerequisites

| Item | Requirement | Used for |
|---|---|---|
| Git | Installed | Git source mode, project identity, and Ship |
| Bun | Bun 1.0+ | Setup, Runtime, generators, and CLIs |
| Node.js with npm/npx | Installed | Global npm, one-shot npx, and upgrades |
| Claude Code and/or Codex | At least one | Explicit host selection; Setup installs only selected hosts |

ParaX does not install Git, Bun, Node.js, npm, Claude Code, or Codex for you. Setup launches Chromium once to prove Browser can run. If no usable browser exists, it installs Playwright Chromium into the configured Playwright cache.

## Platform status

| Platform | Status |
|---|---|
| Linux | **supported and tested** |
| macOS | **best-effort** support; not yet CI-tested |
| WSL2 | expected to behave like Linux; **not yet tested** |
| Native Windows | **experimental** and not yet tested; Setup PATH detection and several Skills still rely on shell/Bash semantics, so native Windows is not fully supported |

Use WSL2 for Windows hosts today.

## Installation

Installing the npm package is inert. There is no `postinstall`, and npm installation does not modify Claude, Codex, `~/.parax`, or the current project. Only an explicit Setup command writes host configuration.

### Mode 1: global npm

Available after publication:

```bash
npm install --global parax-skills
parax setup
```

This keeps a persistent `parax` command. Use `parax doctor`, `parax upgrade`, and `parax uninstall` later.

### Mode 2: one-shot npx

Available after publication:

```bash
npx --yes parax-skills setup
```

npm may delete the npx cache. Setup copies Runtime code, dependencies, and Skills into durable host roots, so installed Skills do not depend on that cache. To run the public CLI again, use `npx --yes parax-skills <command>`, or run `/parax-upgrade` from a host session.

### Mode 3: Git source

There is no public source repository URL yet; a private URL is not presented as a public download. If you have source access:

```bash
git clone <parax-repository-url> parax
cd parax
./setup
```

The root `./setup` verifies the checkout and records it as the installation source. Upgrade keeps Git mode, requires a clean tree, and only fast-forwards. It never runs `reset`, `clean`, or overwrites dirty work.

## Setup

Interactive Setup shows whether Claude Code and Codex are on `PATH`. Detection is information, not an implicit selection and not a disabled option:

```bash
parax setup
```

Non-interactive runs must choose explicitly:

```bash
parax setup --host claude --quiet
parax setup --host codex --quiet
parax setup --host both --quiet
parax setup --host auto --quiet
```

`auto` installs only detected hosts. `both` installs both. ParaX has no per-Skill picker; each selected host receives its complete supported set. The first interactive Setup explains question tuning and leaves it off by default.

Use `./setup` for Git source mode or `npx --yes parax-skills setup` for npx mode.

## Quick start and recommended workflows

Fully orchestrated review chain:

```text
/plan → /autoplan → /plan-case → /implement → /review → /ship
```

Manual review chain:

```text
/plan → /plan-review → /plan-eng-review → /plan-case → /implement → /review → /ship
```

When the release needs runtime acceptance, run `/qa` (may repair a reproduced failure) or `/qa-only` (report only) after `/review` and before `/ship`. Web/UI scope can use the persistent Browser. Backend-only scope uses tests, commands, or HTTP and does not start Browser merely to satisfy a formality.

### Standalone rules

- `/plan` is an entry point and always runs standalone.
- `/autoplan`, `/plan-review`, `/plan-eng-review`, `/plan-design-review`, and `/plan-case` require a Plan. If none exists, they offer `/plan`; they never fabricate a review or CASE.
- `/implement`, `/review`, and `/ship` run standalone. With a Plan they consume its content and review evidence; without one they use the current request or branch diff.
- Planned implementation must satisfy the current `/plan-eng-review` gate. `/plan-review` alone is not a substitute for the technical review.
- `/qa` and `/qa-only` run standalone and select Browser, HTTP, command, or test execution from the observable boundary.
- `/design-consultation`, `/design-shotgun`, `/design-html`, `/design-review`, and the support Skills run independently with their documented inputs.

## All Skills

The two Skill tables are guarded against current `skills/*/SKILL.md.tmpl` frontmatter. Adding, deleting, or renaming a Skill without updating this README fails the free gate.

<!-- skills:en:start -->
| Skill | Area | What it does |
|---|---|---|
| `/autoplan` | Planning | Runs applicable plan reviews serially and reaches the final approval gate |
| `/bdd` | Rules | Defines Given/When/Then scenario-writing standards |
| `/careful` | Safety | Requires confirmation before destructive Bash operations |
| `/checklists` | Rules | Supplies one shared domain standard to implementation and review |
| `/codegraph` | Code understanding | Uses external codegraph MCP for structure facts and degrades without blocking |
| `/codex` | Second opinion | Uses the local Codex CLI for review, challenge, or consultation |
| `/context-restore` | Context | Restores a project checkpoint, decisions, and next steps |
| `/context-save` | Context | Saves a compact project checkpoint |
| `/design-consultation` | Design | Establishes or updates the project design system |
| `/design-html` | Design | Turns an approved direction, Plan, image, prototype, or description into validated HTML/framework output |
| `/design-review` | Design | Captures responsive evidence from a real page and reviews or fixes confirmed issues |
| `/design-shotgun` | Design | Generates materially different directions, collects comparison feedback, and records approval |
| `/freeze` | Safety | Restricts writes to one directory |
| `/implement` | Implementation | Implements a Plan or direct request under TDD and checklist gates |
| `/learn` | Memory | Searches, summarizes, exports, or prunes project learnings |
| `/parax-upgrade` | Lifecycle | Checks for and applies an installation-mode-preserving ParaX upgrade |
| `/plan` | Planning | Turns vague intent into an evidence-backed Plan |
| `/plan-case` | Planning | Writes one current BDD/CASE report at the end of the Plan |
| `/plan-design-review` | Plan review | Reviews UI/UX decisions before implementation and writes constraints back |
| `/plan-eng-review` | Plan review | Defines implementation contract, reuse, dependencies, failures, tests, and complexity |
| `/plan-review` | Plan review | Reviews direction, premises, scope, alternatives, consistency, and completeness |
| `/plan-tune` | Configuration | Manages AskUserQuestion preferences and statistics |
| `/qa` | QA | Executes real behavior, finalizes evidence, and repairs only reproduced failures |
| `/qa-only` | QA | Executes real behavior and finalizes evidence without changing business source or tests |
| `/review` | Code review | Reviews branch diff, tests, completeness, and risk before Ship |
| `/ship` | Release | Runs release gates, maintains VERSION/CHANGELOG, commits, pushes, and creates a PR/MR |
| `/tdd` | Rules | Enforces RED → GREEN → REFACTOR |
| `/unfreeze` | Safety | Removes the `/freeze` write boundary |
<!-- skills:en:end -->

## Artifacts and state

Global state defaults to `~/.parax/`; project state lives under `~/.parax/projects/<slug>/`. Important products include:

- the Plan, its one `## PARAX REVIEW REPORT`, and terminal `## PARAX CASE REPORT`;
- the append-only Review ledger;
- QA run directories and machine-authoritative `run.json`;
- Design sessions, approvals, HTML, screenshots, and audit evidence;
- project learnings, question preferences, TODO handoffs, and Ship records.

Do not copy an old Plan or QA JSON to satisfy a gate. Consumers validate structure, status, source, and currentness.

## Configuration

```bash
parax config                       # interactive editor; requires a TTY
parax config list                  # effective values and source
parax config defaults              # display only; does not reset
parax config get <key>
parax config set <key> <value>
```

| Key | Default | Meaning |
|---|---|---|
| `explain_level` | `default` | `default` detail or shorter `terse` answers |
| `routing_declined` | `false` | Internal routing state; omitted from the interactive editor |
| `update_check` | `true` | Automatic release checks |
| `auto_upgrade` | `false` | Automatic upgrade after detection; identity gates still run |
| `codex_reviews` | `enabled` | Enable or disable Codex second opinions |
| `question_tuning` | `false` | Apply stored question preferences |
| `cross_project_learnings` | `false` | Search user-stated learnings from other projects |
| `workspace_root` | `~/conductor/workspaces` | Sibling workspace root for Ship; set `null` to disable scanning |

## Doctor and Repair

```bash
parax doctor
parax setup --repair
```

`parax doctor` is read-only. It checks owned Runtimes, versions, host registrations, canonical Skill copies, Codex metadata, and Claude hooks, then reports foreign, partial, stale, missing, or broken state.

`parax setup --repair` repairs only hosts that already have a provably ParaX-owned installation. It never adds another host merely because its CLI appears on `PATH`.

## Upgrade

```bash
parax upgrade
```

Upgrade reads the installation receipt written by Setup:

- global npm stays global npm;
- npx uses a fresh temporary package to refresh durable Runtimes without retaining the cache path;
- Git stays on the recorded checkout, requires a clean tree, and performs only a verified fast-forward.

npm mode verifies registry package name and description before installation. Git mode verifies the recorded source, package identity, upstream, and ancestry. All installed Runtimes are backed up before Repair. A Repair failure restores the previous Runtime, exits non-zero, and never claims success.

## Uninstall

```bash
parax uninstall
parax uninstall --force
parax uninstall --keep-state
```

Uninstall discovers Browser and Design daemons first. It requests or signals shutdown only when PID, command marker, and state agree; a foreign process is preserved. It then removes only provably ParaX-owned Runtimes, Skill registrations, and hooks. `--keep-state` preserves configuration and project state. The shared Playwright browser cache is always preserved.

Uninstall does **not** remove the global npm package or Git checkout:

```bash
npm uninstall --global parax-skills   # global npm only; run parax uninstall first
rm -rf <your-parax-checkout>          # Git only; verify the path and remove it yourself
```

npx mode leaves no persistent npm package to remove.

## Troubleshooting

**npm/npx returns E404:** as of 2026-08-26 the package is not yet published. Do not rewrite registry settings or copy credentials to work around it. Wait for the first release or use a Git source you are authorized to access.

**A Skill is missing or a link is broken:** run `parax doctor`, then `parax setup --repair` after ownership is confirmed. Do not overwrite a foreign same-name Skill.

**Setup cannot find a host:** put Claude Code/Codex on `PATH`. You may install explicitly with `--host claude` or `--host codex`, but the host CLI itself remains a separate prerequisite.

**Chromium does not launch:** provide a working system Chrome/Chromium or let Setup install Playwright Chromium into an isolated cache. Set `PARAX_BROWSER_EXECUTABLE_PATH` when you need an explicit executable, then rerun Setup.

**Git upgrade refuses to run:** commit or stash local changes and configure an upstream for the current source branch. ParaX never resets or cleans the checkout.

**Native Windows issue:** use WSL2 today; native Windows remains experimental.

<!-- en:end -->
