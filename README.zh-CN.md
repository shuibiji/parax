# ParaX

[English](README.md)

**给 Claude Code 和 Codex 加上一条有凭有据的软件交付链。**

AI 写代码已经很快了，真正容易出问题的是另一件事：上一轮说“做完了”，下一轮却没人说得清需求按哪一版做、评审发现处理了没有、测试到底跑没跑、发布前还缺什么。

ParaX 专门解决这件事。它把聊天里的工作一步步落到 Plan、评审记录、行为用例、测试结果、QA 运行记录和 Ship 记录里。下一步读取上一步留下的产物，不靠模型复述一遍来证明完成。

> **npm 状态（2026-08-26）：** `parax-skills` 还没有正式发布，公共 registry 当前返回 `E404`。下面的 npm 和 npx 命令要等首次发布后才能使用。首发版本已经按 `1.0.0` 准备；目前只有已经取得仓库权限的人可以走源码安装。

## 为什么要用 ParaX

普通 AI 编程对话经常留下这些账：

- 需求改了几轮，最后批准的是哪一版？
- 方案讨论了很多，但到底有没有完成工程评审？
- 模型说“测试通过”，对应的是哪条真实命令和哪个退出码？
- 页面代码看起来没问题，实际页面有没有点过、看过、截图过？
- 后端功能明明只需要跑测试或请求接口，为什么还要为了形式启动浏览器？
- 换一个会话以后，之前的决定还能不能找回来？
- 提交、推送、升级和卸载会不会碰到真实凭据、缓存或无关文件？

ParaX 不让这些问题留在聊天记录里碰运气。

| 普通对话容易变成什么 | ParaX 怎么处理 |
|---|---|
| 需求埋在聊天历史里 | 选中的 Plan 是计划开发时的主要需求来源 |
| 评审结束后只剩一句总结 | 发现、决定和证据会写入评审记录 |
| “准备跑测试”和“测试跑过了”混在一起 | 真实进程和退出码决定结果 |
| UI 靠看源码猜 | 需要 UI 验收时直接操作真实页面 |
| 后端也被迫走 Browser 流程 | 按实际边界选择测试、命令或 HTTP |
| 最后一条回复说完成就算完成 | Ship 还会核对产物、测试、Git 和远端状态 |

ParaX 也不会替用户拍板。遇到确实只有用户能决定的范围、取舍或风险，它会把问题说清楚，然后停下来等答案。

## 核心理念

完整的运行理念写在 [PARAX.md](PARAX.md) 中。ParaX 保留一份可完整阅读的总纲，各 Skill 的动态前言只注入执行时需要的精简规则。

### 两个宿主里的命令名

Claude Code 把 ParaX 作为本地 `parax@skills-dir` 插件加载，所以命令是 `/parax:plan`、`/parax:review`、`/parax:implement`。ParaX 不会给 Claude Code 安装裸 `/plan`，也不再安装平铺的 `/parax-plan` Skill。Codex 继续使用原来的 `parax-*` Skill 名，因此同一组命令在 Codex 中仍是 `/parax-plan`、`/parax-review`、`/parax-implement`。下面的命令示例默认使用 Claude Code 写法。

## 一条完整链路长什么样

```text
需求
  │
  ▼
/parax:plan ───────────────► 选中的 Plan
  │
  ▼
/parax:autoplan ───────────► 评审后的 Plan + 最终批准门
  │
  ▼
/parax:plan-case ──────────► 可执行的行为用例
  │
  ▼
/parax:implement ──────────► 代码 + 测试
  │
  ▼
/parax:review ─────────────► diff 评审 + 审计记录
  │
  ├── /parax:qa ───────────► 真实执行 + 只修复已复现问题
  │
  └── /parax:qa-only ──────► 真实执行 + 只出报告
  │
  ▼
/parax:ship ───────────────► 已核验的提交、推送和 PR/MR 状态
```

这不是一套必须从头跑到尾的仪式。Plan 的几个子评审必须先有 Plan；Implement、Review、QA 和 Ship 既能接着 Plan 往下走，也能直接处理当前请求或已有分支 diff。

### 每一步交给下一步什么

| 阶段 | 会读什么 | 会留下什么 | 哪些情况必须停 |
|---|---|---|---|
| Plan | 用户要求、仓库事实、需要时的外部资料 | 写清范围、决定、风险和验证方法的 Plan | 关键事实缺失，或仍有用户决定没有解决 |
| Plan 评审 | 选中的 Plan 和相关代码 | 评审记录，以及写回同一份 Plan 的已批准修改 | 前提不成立、问题没处理、或者根本没有 Plan |
| CASE | Plan 和计划评审结果 | Plan 末尾唯一一份当前 `## PARAX CASE REPORT` | 用例无法追溯到真实需求 |
| Implement | Plan 或直接请求、工程评审、可选 CASE | 按 TDD 和 checklist 写出的代码与测试 | 缺少必要决定，或验证失败 |
| Review | 分支 diff、存在时的 Plan、测试和已有证据 | 评审流水、修复或明确决定、是否放行 | 阻断问题未解决，或门禁失败 |
| QA | Browser、HTTP、命令或测试中的真实行为 | 最终报告和机器判定文件 `run.json` | 该跑的没跑、进程失败、证据过期、问题无法复现 |
| Ship | diff、测试、评审状态、存在时的当前 QA 证据 | VERSION/CHANGELOG、提交、推送、PR/MR 和 Ship 记录 | 仓库状态不安全、门禁失败、远端不一致、缺少批准 |

## 实际用起来是什么顺序

例如要做“团队邀请会自动过期”：

```text
你：/parax:plan 增加会过期的团队邀请
    → 读取仓库，问清需求，把最终范围写进 Plan。

你：/parax:autoplan
    → 依次检查方向、需要时的 UI/UX，以及工程实现约束。
    → 所有适用评审跑完以后，再进入最终批准。

你：/parax:plan-case
    → 把 Given/When/Then 行为例子写进同一份 Plan。

你：/parax:implement
    → 按 Plan、工程评审、CASE、TDD 和 checklist 写代码。

你：/parax:review
    → 对着真实 diff 检查测试、范围、完整性和风险。

你：/parax:qa
    → 在真实边界把行为跑出来，只允许修复已经复现的问题。

你：/parax:ship
    → 发布门通过后，才处理提交、推送和 PR/MR。
```

如果中间换了会话，后面的 Skill 仍然读取已经落盘的产物。它不需要相信上一轮模型对自己的工作总结得准不准。

## 这些名字容易混，应该怎么选

### Plan 和几种评审

| 你现在要解决的问题 | 应该用 | 它不是什么 |
|---|---|---|
| 需求还不清楚，需要先形成一份 Plan | `/parax:plan` | 不是评审已有 Plan |
| 已有 Plan，希望一次跑完所有适用评审 | `/parax:autoplan` | 不是某一个单项评审 |
| 想检查方向、前提、范围和替代方案 | `/parax:plan-review` | 不负责锁定具体实现细节 |
| 想确定怎么做、复用什么、怎么测、哪里会失败 | `/parax:plan-eng-review` | 不负责判断产品方向值不值得做 |
| 写代码前检查 UI/UX 方案 | `/parax:plan-design-review` | 不操作已经运行起来的页面 |
| 给已批准 Plan 补齐行为例子 | `/parax:plan-case` | 不是通用 BDD 教程；通用规则在 `/parax:bdd` |

`/parax:plan-design-review` 看的是“准备怎么设计”；`/parax:design-review` 看的是“页面已经做出来以后，实际表现怎么样”。

### Review、QA、Ship 和 Upgrade

| 你现在要做什么 | 应该用 | 它会不会改东西 |
|---|---|---|
| 检查代码 diff、测试、完整性和风险 | `/parax:review` | 按评审门处理修复或询问决定 |
| 把真实行为跑一遍，并修复已复现失败 | `/parax:qa` | 只有问题已经跑出来，才允许改业务源码或测试 |
| 把真实行为跑一遍，但绝不修复 | `/parax:qa-only` | 不改业务源码、测试、TODO、Git 状态或提交 |
| 做仓库发布前的最后一段工作 | `/parax:ship` | 门禁通过后可改 VERSION/CHANGELOG、提交、推送、创建 PR/MR |
| 更新 ParaX 自己 | `/parax:parax-upgrade` | 保持原来的 npm、npx 或 Git 安装方式 |

`/parax:ship` 管的是这个仓库的发布，不会替应用执行生产部署。`/parax:parax-upgrade` 更新的是 ParaX，不是当前项目。

## 安装

### 需要先准备什么

| 工具 | ParaX 用它做什么 |
|---|---|
| Git | 源码安装、识别项目、Review 和 Ship |
| Bun 1.0+ | Setup、Runtime、生成器和 CLI |
| Node.js 与 npm/npx | npm、npx 安装和升级 |
| Claude Code 和/或 Codex | 承载安装后的 Skill |

ParaX 不会替你安装 Git、Bun、Node.js、npm 或 Claude Code。下载 npm 包本身也不会改任何宿主配置：项目没有 `postinstall`，只有显式运行 Setup 才会开始安装 Runtime 和 Skill。默认安装还会确保浏览器能力可用；只有选择 Codex 宿主时 Codex CLI 才是必需项，Claude 单宿主的 Codex 双声和 Codegraph 都是默认关闭的额外能力。Setup 绝不会初始化当前项目。

### 全局 npm

正式发布以后：

```bash
npm install --global parax-skills
npm install --global parax-skills@latest
npm install --global parax-skills@1.0.0
parax setup
```

不写版本和写 `@latest` 都表示安装 npm 当前的最新版；写 `@1.0.0` 就只安装 `1.0.0`。这种方式会留下一个持久可用的 `parax` 命令。

### 一次性 npx

```bash
npx --yes parax-skills@latest setup
npx --yes parax-skills@1.0.0 setup
```

npx 的下载缓存以后可能被 npm 清掉，所以 Setup 不会让已安装 Skill 依赖那份缓存。它会把 Runtime、依赖和 Skill 复制到宿主自己的长期目录。后续可以继续用 `npx --yes parax-skills@latest <command>`，也可以在会话里运行 `/parax:parax-upgrade`。

### Git 源码

目前还没有公开仓库地址，私有 remote 不能拿来当公开安装链接。已经有源码权限时：

```bash
git clone <parax-repository-url> parax
cd parax
./setup
```

原生 Windows PowerShell 使用：

```powershell
.\setup.ps1
```

根目录的 `./setup` 和 `setup.ps1` 会确认当前 checkout，并把它记作安装来源。以后升级仍然走这份 Git 源码，只接受工作树干净、祖先关系正确的 fast-forward；不会 reset、clean，也不会覆盖本地改动。

## Setup 到底会装什么

有交互终端时直接运行：

```bash
parax setup
```

Setup 不再询问语言，也不会把自动检测结果写进配置。终端界面语言依次读取 `PARAX_LANG`、全局 `tui_language`、`LC_ALL`、`LC_MESSAGES`、`LANG`，都无法使用时回退到英文。长期设置请单独通过 `parax config` 修改。

宿主选择使用从宿主登记表动态生成的多选菜单，默认勾选 Claude Code。最后只安装仍然勾选的宿主。检测到某个 CLI 只会显示状态，不会替你勾选另一个宿主。

选择宿主后，再选择 `默认安装`、`自定义安装` 或 `取消`。脚本和无交互环境要明确指定宿主与安装方式：

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
parax setup --host claude --custom --with browser,codegraph --quiet
parax setup --host claude --custom --with none --quiet
```

| 参数 | 实际含义 |
|---|---|
| `claude` | 只给 Claude Code 安装 ParaX |
| `codex` | 只给 Codex 安装 ParaX，并确保 Codex CLI 可用 |
| `both` | 明确给两边都安装，并共用一个 Codex CLI |
| `auto` | 只安装当前 `PATH` 上检测到的受支持宿主 |

`both` 不是让两个模型同时工作，也不是安装两个 ParaX 版本。它只是把当前这一版 ParaX 接到两个宿主上。

给 Claude Code 安装时，Setup 会在 `~/.parax/runtime/claude-plugin` 生成唯一的规范插件，再通过 `~/.claude/skills/parax` 暴露给 Claude Code。28 个 Skill 放在插件的 `skills/` 目录下，并保留各自原来的内部名字。生成的 `.claude-plugin/plugin.json` 只声明插件身份；唯一一套 Hook 放在同一个插件的 `hooks/hooks.json` 中，所以 Claude Code 会一起启用或关闭 Skills 和 Hooks。Setup 会删除 `~/.claude/settings.json` 中旧版 ParaX Hook 副本。它不调用 `claude plugin install`，不使用 Marketplace，也不要求每次启动传 `--plugin-dir`。Codex 继续使用 `~/.codex/skills/parax-*` 注册方式。

插件是否启用只由 Claude Code 管理。需要暂时关闭或重新开启时，不必删除 ParaX Runtime：

```bash
claude plugin disable parax@skills-dir --scope user
claude plugin enable parax@skills-dir --scope user
```

Setup 和 Repair 会保留 Claude Code 管理的启用状态；ParaX 不再增加第二套 Config 开关。

| 宿主 | 安装数量 | 为什么数量不同 |
|---|---:|---|
| Claude Code | 28 个 Skill | 安装完整集合 |
| Codex | 24 个 Skill | 不安装依赖 Claude 会话控制的 `/parax:codex`、`/parax:careful`、`/parax:freeze`、`/parax:unfreeze` |

**默认安装**会安装全部已选宿主，并通过真实启动检查确保浏览器能力可用；Chromium 缺失时自动安装 Playwright Chromium，再重新检查。默认安装不改 Config，也不把默认值写进配置文件。只选择 Claude Code 时，可以另外勾选 Codex 双声和 Codegraph；选择 Codex 宿主后，Codex CLI 已是必需项，只剩 Codegraph 是额外能力。

**自定义安装**会展示浏览器能力、Codex、Codegraph，以及除 `tui_language` 外的面向用户全局配置。Codex 宿主所需的 Codex CLI 会被锁定。用户只选择要明确覆盖的配置，最后查看一份合并预览并确认一次；整批配置会先完整校验，再只取一次锁并原子替换一次。取消勾选已经安装的能力不代表卸载。

依赖安装成功时，下载地址和原生进度会收进一条动态的 `[当前步骤/总步骤]` 状态行。用户选择的安装动作失败时，Setup 展示有界的原始错误，继续执行互不依赖的步骤，在总结中标记失败，并以非零状态退出。没有选择的能力缺失不算失败。

依赖浏览器的 Skills 共用一个能力探测入口。没有可启动的浏览器时，只报告浏览器不可用，不影响其他流程。也可以通过 `PARAX_BROWSER_EXECUTABLE_PATH` 使用指定浏览器，或通过 `PARAX_BROWSER_CDP_ENDPOINT` 使用已有 CDP 端点。

ParaX 只使用 OpenAI 官方安装器安装 Codex，不会回退到 npm，也不会安装 `codex-plugin-cc`。macOS/Linux 和 Windows 分别执行：

```bash
curl -fsSL https://chatgpt.com/codex/install.sh | sh
```

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
```

Setup 不启动登录流程、不收集 API Key，也不读取凭据内容。缺少认证时会显示“需要登录”，安装结束后由用户运行 `codex login`；也可以通过自己的 shell 或密钥管理器提供 `CODEX_API_KEY`、`OPENAI_API_KEY`。普通双声流程在 Codex 不可用时退回主模型，直接 Codex 调用则明确报告能力不可用。

选择 Codegraph 后，Setup 只安装一次 CLI，并分别为每个已选宿主配置 MCP；绝不会对当前目录执行 `init`、`sync` 或 `reindex`。Codegraph 不可用时，调用方退回 Read/grep。运行 `/codegraph init`、`/codegraph sync` 或 `/codegraph reindex` 才会修改当前项目的索引。不传路径时，这些命令都以当前 Git 项目根目录为目标；显式传入 `[path]` 才会改用指定目录。

ParaX 不提供逐个 Skill 勾选。每个选中的宿主都会安装它支持的完整集合。

## 推荐怎么跑

完整的计划评审链：

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:ship
```

想自己逐项控制评审：

```text
/parax:plan → /parax:plan-review → /parax:plan-eng-review → /parax:plan-case → /parax:implement → /parax:review → /parax:ship
```

需要运行时验收时，在 Review 和 Ship 之间加入 `/parax:qa` 或 `/parax:qa-only`。

### 哪些可以单独运行

- `/parax:plan` 随时可以直接运行。
- `/parax:autoplan`、三个 Plan 子评审和 `/parax:plan-case` 都需要已有 Plan。找不到时会提议先跑 `/parax:plan`，不会凭空造一份评审记录。
- `/parax:implement`、`/parax:review`、`/parax:ship` 有无 Plan 都能运行。有 Plan 时按 Plan 和现有评审继续；没有 Plan 时按当前请求或分支 diff 工作，并且不会冒充已经获得 Plan 范围放行。
- 走 Plan 的实现必须满足当前工程评审门，只有 `/parax:plan-review` 不够。
- `/parax:qa` 和 `/parax:qa-only` 可以单独运行，会按实际需求选择 Browser、HTTP、命令或测试。
- Design 系列既能接受独立输入，也能在合适时读取选中的 Plan。

## 全部 28 个 Skill

下表使用 Claude Code 命令名。本地插件提供 `parax:` 命名空间，插件里的每个 Skill 保留原来的内部名字。Codex 则继续使用带 `parax-` 前缀的目录名和命令名。

<!-- skills:zh:start -->
### Plan 与规格

| Skill | 一句话说明 |
|---|---|
| `/parax:plan` | 把模糊要求整理成有证据、有范围、有验证方法的 Plan |
| `/parax:autoplan` | 串行跑完适用的 Plan 评审，再进入最终批准 |
| `/parax:plan-review` | 检查方向、前提、范围、替代方案和完整性 |
| `/parax:plan-eng-review` | 明确实现合同、复用、依赖、失败模式、测试和复杂度 |
| `/parax:plan-design-review` | 写代码前评审 Plan 里的 UI/UX 决策 |
| `/parax:plan-case` | 在选中的 Plan 末尾写入当前 BDD/CASE 行为合同 |

### 实现、验证与发布

| Skill | 一句话说明 |
|---|---|
| `/parax:implement` | 按 Plan 或直接请求，在 TDD 和 checklist 约束下实现 |
| `/parax:review` | 检查真实分支 diff、测试、完整性和风险 |
| `/parax:qa` | 执行真实行为，只修复已经复现的问题 |
| `/parax:qa-only` | 执行同样的真实行为，只出最终报告，不修复 |
| `/parax:ship` | 运行发布门，维护发布文件，提交、推送并创建 PR/MR |

### Design

| Skill | 一句话说明 |
|---|---|
| `/parax:design-consultation` | 建立或更新项目设计系统 |
| `/parax:design-shotgun` | 摆出实质不同的视觉方向，比较后记录批准结果 |
| `/parax:design-html` | 把批准方向、Plan、图片或原型做成验证过的 HTML/框架产物 |
| `/parax:design-review` | 在真实页面上做响应式检查，并可修复已经证明的问题 |

### 工程方法与辅助证据

| Skill | 一句话说明 |
|---|---|
| `/parax:bdd` | 提供 Given/When/Then 场景写作规则 |
| `/parax:tdd` | 执行 RED → GREEN → REFACTOR |
| `/parax:checklists` | 让实现和评审使用同一套领域标准 |
| `/parax:codegraph` | 查询代码结构和影响；codegraph 不可用时降级但不中断 |
| `/parax:codex` | 请求 Codex 做代码评审、对抗挑战或开放咨询 |

### 上下文与偏好

| Skill | 一句话说明 |
|---|---|
| `/parax:context-save` | 保存一份精简的项目工作进度 |
| `/parax:context-restore` | 恢复已保存的进度、决定和下一步 |
| `/parax:learn` | 搜索、汇总、导出或整理项目经验 |
| `/parax:plan-tune` | 管理 AskUserQuestion 的已保存偏好和统计 |

### 安全与生命周期

| Skill | 一句话说明 |
|---|---|
| `/parax:careful` | 运行破坏性 Bash 前要求确认 |
| `/parax:freeze` | 把 Write/Edit 限制在一个目录内 |
| `/parax:unfreeze` | 解除当前目录写入限制 |
| `/parax:parax-upgrade` | 保持原安装方式升级 ParaX |
<!-- skills:zh:end -->

## 哪些文件才算数

ParaX 的全局状态默认在 `~/.parax/`，项目状态在 `~/.parax/projects/<slug>/`。这个 slug 按项目身份生成，不是简单照抄当前目录名。

| 产物 | 解决什么问题 | 谁说了算 |
|---|---|---|
| 选中的 Plan | 计划实现到底按什么要求做 | 必须明确选择，不能按“看起来最新”猜 |
| `## PARAX REVIEW REPORT` | 当前 Plan 已经经过哪些评审 | 根据评审记录重新生成 |
| `## PARAX CASE REPORT` | 当前行为合同是什么 | 重跑只替换这一节，不堆叠旧副本 |
| Review ledger | 保存只追加的评审历史 | 摘要不能删除底层记录 |
| QA run 目录 | 保存输入、执行记录、报告和 checkout 身份 | 一次 run 定稿以后不再改写 |
| `run.json` | QA 到底 PASS、FAIL 还是 UNVERIFIED | 真实进程结果说了算，不看模型自评 |
| Design 产物 | 保存方向、批准、HTML、截图和审计证据 | 下游只消费已经定稿的产物 |
| TODO 与 Ship 记录 | 保存延后工作和发布历史 | 完成状态绑定具体条目和版本 |

拿一份旧 Plan 或旧 QA 文件复制过来，不能通过门禁。下游会检查结构、来源、是否仍对应当前代码、最终状态，以及需要时的仓库身份。

## 日常管理命令

### 配置

```bash
parax config                       # 交互编辑，需要 TTY
parax config list                  # 查看当前值和来源
parax config defaults              # 只看默认值，不会重置
parax config get <key>
parax config set <key> <value>
parax config reset <key>           # 删除显式设置
parax config is-set <key>
```

9 个配置都能用 `parax config set` 单独修改。交互菜单展示 8 个面向用户的配置；内部状态 `routing_declined` 仍然只通过命令处理。交互编辑先多选本次要改的设置，再逐项选择一个互斥值，接着展示整批预览并只确认一次。全部变更会先完整校验，然后只获取一次配置锁，并且只原子替换一次 `~/.parax/config.json`。

`parax config reset <key>` 会从 JSON 中删除显式设置，之后读取隐含默认值；它不会把默认值重新写进文件。`workspace_root` 的交互选项包括自定义路径、用字面值 `null` 关闭同级 workspace 扫描、Reset 和 Keep。

| 配置 | 默认值 | 控制什么 |
|---|---|---|
| `explain_level` | `default` | 使用详细回答，或切换到更短的 `terse` |
| `tui_language` | `auto` | 全局生命周期终端界面语言：`auto`、`en` 或 `zh-CN` |
| `routing_declined` | `false` | 记录是否拒绝过 Skill 路由建议 |
| `update_check` | `true` | 是否自动检查新版本 |
| `auto_upgrade` | `false` | 发现符合条件的新版本后是否自动升级；身份检查不会跳过 |
| `codex_reviews` | `enabled` | 是否自动调用 Codex 提供第二意见 |
| `question_tuning` | `false` | 是否应用已经保存的逐问题偏好 |
| `cross_project_learnings` | `false` | 是否搜索其他项目里由用户明确说过的经验 |
| `workspace_root` | `~/conductor/workspaces` | 同级 workspace 的扫描根；设为字面值 `null` 可以关闭 |

终端界面语言按这个顺序决定：`PARAX_LANG` → 全局 `tui_language` → `LC_ALL` → `LC_MESSAGES` → `LANG` → 英文。`auto` 表示跟随系统语言。旧的 `ui_language` 仍能读取，并会在下一次 Config 写入时迁移为 `tui_language`。当前只翻译 Setup、Config、Upgrade 和 Uninstall 的交互终端界面；CLI 子命令与旗标、配置键、JSON/JSONL 字段、Markdown 固定标题、枚举与状态 token、路径、包名、依赖原始错误、生成后的 Skill 散文和业务产物都保持原样。

### Doctor 和 Repair

```bash
parax doctor
parax setup --repair
```

Doctor 只检查，不修改。它会报告 Runtime 归属、版本、宿主注册、Skill 副本、Codex metadata、Claude hooks，以及 foreign、partial、stale、missing、broken 等状态。

Repair 只修已经存在、并且能够证明归 ParaX 所有的宿主安装。另一个 CLI 即使出现在 `PATH` 上，也不会因此被偷偷加进来。Repair 不安装或移除浏览器、Codex、Codegraph，也不修改 Config；只修复已有 Runtime 和宿主注册，并保留原来的能力与配置状态。

### Upgrade

```bash
parax upgrade
```

升级会沿用 Setup 记录的原安装方式：

- global npm 仍然是 global npm，安装经过身份核验的 `latest`；
- npx 用新包刷新已经落盘的 Runtime，不把缓存路径当成长期来源；
- Git 继续使用记录中的 checkout，要求工作树干净，只允许验证过的 fast-forward。

标准输入和输出都是交互终端时，Upgrade 会显示本地化的当前安装状态、每个检查或安装阶段的一条进度行，以及最终摘要。无 TTY 调用仍然保留精确的机器输出合同 `PARAX_UPGRADE_OK` 和 `PARAX_ALREADY_CURRENT`，交互界面不会污染这些 token。

修复宿主前会先备份全部已安装 Runtime。中途失败就恢复旧 Runtime，返回非零退出码，不会把失败说成成功。

### Uninstall

```bash
parax uninstall
parax uninstall --force
parax uninstall --keep-state
```

有 TTY 时，Uninstall 会先显示本地化的删除预览，只确认一次，最后输出汇总。`--force` 供自动化使用，会跳过全部询问；没有 TTY 且没有 `--force` 时，保留纯文本确认。

卸载前先检查 Browser 和 Design daemon。只有保存的 PID、命令标记和状态全部对得上，才会发停机请求或信号；不属于 ParaX 的进程不会动。随后只删除能够证明归 ParaX 所有的 Runtime、Skill 注册和 hooks。`--keep-state` 会保留配置与项目状态，共享 Playwright 浏览器缓存始终保留。

Uninstall 不负责删除全局 npm 包或 Git 源码目录：

```bash
npm uninstall --global parax-skills   # global npm 模式，先运行 parax uninstall
rm -rf <your-parax-checkout>          # Git 模式，必须自己确认路径
```

npx 模式没有长期安装的 npm 包需要删除。

## 它怎样保护真实环境

ParaX 的测试和生命周期命令默认把真实 HOME、仓库、凭据和缓存视为不能碰的区域，只有明确选中的安装目标或执行路径例外。

- **下载不等于安装宿主：** 没有 `postinstall`，只有显式 Setup 才写宿主目录。
- **宿主不会多装：** Setup 只处理你选的 `claude`、`codex`、`both`，或者 `auto` 检测到的目标。
- **不能靠同名前缀冒充所有权：** Setup、Repair、Uninstall 遇到不属于 ParaX 的同名目录会拒绝覆盖。
- **停进程先核对身份：** daemon 的 PID 和命令标记对不上就不发信号。
- **Git 升级不走捷径：** 要求干净工作树，只 fetch 和 fast-forward，不 reset、不 clean。
- **升级失败能回滚 Runtime：** Repair 失败会恢复原安装。
- **QA 按真实边界选择工具：** 后端场景不为了凑流程启动 Browser。
- **结果由真实执行决定：** 测试和命令退出码比模型散文更有权威。

## 平台支持和已经跑过的验证

| 平台 | 当前状态 | 这句话具体表示什么 |
|---|---|---|
| Linux | **已支持并测试（supported and tested）** | 生命周期、Browser 和真实 Codex 场景已经在 Linux 跑过 |
| macOS | **尽力支持（best-effort）** | 有对应代码路径，但 `1.0.0` 候选版本还没在 macOS 实测 |
| WSL2 | **尚未测试（not yet tested）** | 预期沿用 Linux 行为，但目前不能写成已经验证 |
| 原生 Windows | **实验性（experimental）** | 已有 `setup.ps1`、PowerShell Codex 安装、目录 junction 和 Node Chromium 探测，但完整候选版本尚未在 Windows 运行，生成流程中仍有 Bash 假设 |

现在需要在 Windows 上使用时，优先选择 WSL2。

`1.0.0` 候选版本已经在 Linux 留下这些结果：

- TypeScript typecheck、ESLint、Skill 生成一致性和空白检查通过。
- 免费门：281 个文件，**3354 pass、2 skip、0 fail**。
- 真实 Browser suite：**11 pass、0 fail**。
- 三条真实 Codex 场景通过：直接 adapter、Claude Skill 调到 Codex、Codex 消费生成后 Skill。
- 隔离环境中的 npm pack、安装、CLI 冒烟和 `npm publish --dry-run --ignore-scripts` 通过。
- 生命周期实测前后核对了真实仓库分支、HEAD、refs、Git 配置和凭据 metadata。

这些结果不会把没测过的平台写成“支持并测试”，也不代表 npm 已经发布。正式发布后还要运行 `bun run verify:published`，从公共 registry 安装不可变的 `parax-skills@1.0.0` 并执行 CLI 冒烟。

## 常见问题

**npm 或 npx 返回 `E404`**

截至 2026-08-26，包还没发布。不要为了绕过这个事实去改 registry 或复制凭据。等首次发布，或者使用你有权限访问的 Git 源码。

**在 `/skills` 里找不到 ParaX**

先运行 `parax doctor`，确认归属后再运行 `parax setup --repair`。Claude Code 里要找 `/parax:plan`，Codex 里要找 `/parax-plan`；ParaX 不会安装裸 `/plan`。

**Setup 没检测到 Claude Code 或 Codex**

明确选择 `--host claude` 后，即使没有 Claude CLI，Setup 也会安装集成文件，在最终总结中说明未检测到宿主命令，并以非零状态退出。选择 `--host codex` 时会安装集成并尝试运行官方 Codex CLI 安装器；缺少认证时，请在 Setup 结束后运行 `codex login`。

**Chromium 启动失败**

提供可用的系统 Chrome/Chromium，或者让 Setup 把 Playwright Chromium 安装到自己的缓存。必须指定浏览器时可以设置 `PARAX_BROWSER_EXECUTABLE_PATH`，然后重跑 Setup。

**Git 模式拒绝升级**

提交或 stash ParaX 源码 checkout 中的改动，并确认当前分支配置了 upstream。ParaX 不会替你 reset 或 clean。

**已经有一个同名 Skill**

如果那个目录不能证明归 ParaX 所有，Setup 会拒绝覆盖。先移动或改名原目录，再重新运行 Setup。只有 `parax-` 前缀本身不算所有权证据。

## 来源说明

ParaX 从 [gstack](https://github.com/garrytan/gstack) 和 [Superpowers](https://github.com/obra/superpowers) 学到了很多，但与它们没有隶属、合作或官方认可关系，也不是任何项目的改名版或官方发行版。

- **从 gstack 获得启发：** 按交付阶段组织流程、行动前先看证据、让上下游通过产物交接、用 Browser 做真实 QA、提供可修复的安装生命周期，以及用真实命令、合成记录、变异守卫和端到端运行验证 Skill 散文。
- **在机制层直接移植：** 模板和 Resolver 生成宿主 Skill 的骨架、分阶段的 Plan Review/QA/Ship 交接、Browser/Design 命令与 daemon 状态、canonical Runtime 与 Skill 链接和 Repair、更新检查与延后提醒，以及同类测试方法。实现已经按 ParaX 自己的路径、产物、宿主和安全边界重写。
- **按 ParaX 的业务重新设计：** 评审按技术维度工作，不模拟人物或职位；后端 QA 不做形式化 Browser 启动；最终 `run.json` 是机器权威；项目状态相互隔离；安装来源覆盖 npm、npx 和 Git。
- **ParaX 自己增加的流程：** Implement、TDD、BDD、Plan CASE、共享 checklist、codegraph 接入、确定性的 REVIEW/CASE 结构，以及已经定稿的 QA/Design 消费合同。
- **从 Superpowers 学到：** TDD、验证以后再宣布完成、Skill 自测，以及测试 Skill 本身。

版本变化见 [CHANGELOG.md](CHANGELOG.md)。
