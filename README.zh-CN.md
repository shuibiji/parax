<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/parax-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/parax-hero-light.svg">
  <img alt="ParaX：用证据做计划，按合同实现，核验仓库交付结果" src="assets/readme/parax-hero-light.svg" width="100%">
</picture>

<p align="center">
  <strong>从第一条需求到核验 PR/MR，每一步都有证据可查。</strong>
</p>

<p align="center">
  <a href="#为什么使用-parax">为什么使用 ParaX</a> ·
  <a href="#skills">Skills</a> ·
  <a href="#安装">安装</a> ·
  <a href="#升级">升级</a> ·
  <a href="#卸载">卸载</a> ·
  <a href="README.md">English</a>
</p>

ParaX 把 AI 参与的软件开发变成一条看得见、接得上、验得过的交付流程。需求、决定、实现、测试、QA 和仓库交付状态都记录在本机数据库和相关文件中，下一阶段不必靠聊天记录猜上一阶段到底做了什么。

## 为什么使用 ParaX

<table>
<tr>
<td width="50%" valign="top">
<strong>需求不会随会话结束而消失</strong><br><br>
选中的 Plan 会写清批准范围、关键决定、风险和验证方法。后面的工作直接读取 Plan，不从聊天历史里重新拼需求。
</td>
<td width="50%" valign="top">
<strong>评审必须把问题处理完</strong><br><br>
方向、工程和设计评审会把批准的修改与仍未解决的问题写回同一份计划记录，不用一句“已经看过”代替结果。
</td>
</tr>
<tr>
<td width="50%" valign="top">
<strong>真实执行决定结果</strong><br><br>
测试、命令、HTTP 请求和 Browser 操作决定状态。判定通过要看执行结果，模型的口头评价不算证据。
</td>
<td width="50%" valign="top">
<strong>核验仓库交付结果</strong><br><br>
Ship 检查产物、测试和仓库状态，再核验提交、推送和 PR/MR。部署应用和发布 ParaX 版本均由你另行安排。
</td>
</tr>
</table>

> **交接时要拿出实际成果。** ParaX 把项目记录保存在同一个本机数据库中（默认 `~/.parax/parax.db`），下一阶段可对照截图、日志和真实命令结果核验。

运行原则很简单：

- 先看证据，再下结论；
- 用产物在阶段之间交接；
- 真实执行决定 PASS 或 FAIL；
- 范围、风险和不可逆操作仍由用户决定；
- 项目改动限于获准的任务和文件。Setup 只改动已确认由 ParaX 管理的安装位置。

完整理念见 [PARAX 中文版](PARAX.zh-CN.md)，英文原文见 [PARAX.md](PARAX.md)。

## 从需求到仓库交付

```text
/parax:plan → /parax:autoplan → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

这是一条常用路径，但不要求每次都从头走到尾。`/parax:plan` 可以从一段模糊需求开始；Plan 的专项评审和 `/parax:plan-case-review` 需要先有 Plan；Implement、Review、QA 和 Ship 也可以在满足各自前置条件并通过安全检查后，直接处理当前请求或已有分支。

| 阶段 | 留给下一阶段的结果 |
|---|---|
| Plan | 已批准的范围、决定、风险和验证方法 |
| Plan 评审 | 写回当前 Plan 的发现与批准修改 |
| CASE | 可执行的 Given/When/Then 行为合同 |
| Implement | 按当前合同完成的代码与测试 |
| Review | diff 发现、修复、决定和放行状态 |
| QA | 真实执行证据和机器判定结果 |
| Ship | 已核验的提交、推送和 PR/MR 状态 |

## Skills

不知道从哪里开始时，可以先看这张表：

| 现在要做什么 | 从这里开始 |
|---|---|
| 把模糊需求整理清楚 | `/parax:plan` |
| 完整评审一份已有 Plan | `/parax:autoplan` |
| 按 Plan 或直接请求实现 | `/parax:implement` |
| 检查当前分支 | `/parax:review` |
| 查看页面、截图或浏览器日志 | `/parax:browse` |
| 执行真实行为 | `/parax:qa` 或 `/parax:qa-only` |
| 核验并提交仓库改动 | `/parax:ship` |

<details>
<summary><strong>查看全部 29 个 Skill</strong></summary>

<!-- skills:zh:start -->
### 计划与规格

| Skill | 用来做什么 |
|---|---|
| `/parax:plan` | 把还不清楚的需求整理成有证据、有范围、有验证方法的 Plan |
| `/parax:autoplan` | 按顺序完成适用的 Plan 评审，然后请用户确认是否批准 |
| `/parax:plan-review` | 检查方向、前提、范围、替代方案和完整性 |
| `/parax:plan-eng-review` | 明确实现合同、复用、失败模式、测试和复杂度 |
| `/parax:plan-design-review` | 在写代码前评审 Plan 中的 UI 和 UX 决定 |
| `/parax:plan-case-review` | 将完整 BDD 场景存入独立 CASE（`parax_cases`），将确认的需求、任务、评审结果和 CASE 链接写回正式 Plan |
| `/parax:case-review` | 对照正式 Plan 复核已有 CASE 场景 |

### 实现、验证与发布

| Skill | 用来做什么 |
|---|---|
| `/parax:implement` | 按 Plan 或直接请求实现，过程遵循 TDD 并使用所需 checklist |
| `/parax:review` | 检查真实分支 diff、测试、完整性和风险 |
| `/parax:browse` | 检查指定页面、保存截图或读取浏览器诊断信息 |
| `/parax:qa` | 执行可观察行为，只修复已经复现的问题 |
| `/parax:qa-only` | 执行同样的行为，只记录结果，不做修复 |
| `/parax:ship` | 核对交付条件，更新发布文件，提交、推送并核验 PR/MR，不代部署应用或发布 ParaX |

### 设计

| Skill | 用来做什么 |
|---|---|
| `/parax:design-consultation` | 建立或更新项目设计系统 |
| `/parax:design-shotgun` | 比较实质不同的视觉方向并记录选择 |
| `/parax:design-html` | 把批准的方向或参考做成验证过的界面产物 |
| `/parax:design-review` | 在真实页面上完成响应式 Browser 检查 |

### 工程方法与项目记忆

| Skill | 用来做什么 |
|---|---|
| `/parax:bdd` | 直接打开时只说明 Given/When/Then 规则，引导你用 `/parax:plan-case-review` 编写场景 |
| `/parax:tdd` | 直接打开时只说明 RED → GREEN → REFACTOR 规则，引导你用 `/parax:implement` 实施 |
| `/parax:checklists` | 让实现和评审共用同一套工程标准 |
| `/parax:codex` | 请当前宿主的外部评审方做评审、对抗检查或咨询 |
| `/parax:context-save` | 保存一份精简的项目工作进度 |
| `/parax:context-restore` | 恢复进度、决定和下一步 |
| `/parax:learn` | 搜索、汇总、导出或整理项目经验 |

### 安全与维护

| Skill | 用来做什么 |
|---|---|
| `/parax:careful` | 检查 Claude Code 和 Codex 的 `Bash` 及 AGY 的 `run_command`。MEDIUM 要求确认，HIGH 直接拦截 |
| `/parax:freeze` | 把编辑限制在一个目录内，覆盖 Claude Code 的 `Write` 和 `Edit`、Codex 的 `apply_patch`、AGY 的 `write_file` 和 `edit_file` |
| `/parax:unfreeze` | 解除当前目录写入限制 |
| `/parax:config` | 管理全局偏好、复核路由、并发上限和项目设置 |
| `/parax:upgrade` | 保持原安装方式升级 ParaX |
<!-- skills:zh:end -->

</details>

### 宿主支持

| 宿主 | 安装数量 | 使用方式 |
|---|---:|---|
| Claude Code | 29 个 Skill | 用 `/parax:<name>`，如 `/parax:plan`，通过 `~/.claude/skills/parax/` 下的 `parax@skills-dir` 插件发现 |
| Codex | 29 个 Skill | 用 `$parax-<name>`，如 `$parax-plan`，默认通过 `$CODEX_HOME/skills/parax-*` 顶层链接发现。优先使用 `PARAX_SKILLS_ROOT` 指定的绝对路径，相对路径会报错 |
| Antigravity | 29 个 Skill | 用 `/parax-<name>`，如 `/parax-plan`，从 `~/.gemini/config/plugins/parax/skills/parax-*` 加载 |

在 Claude Code 会话里用 `/parax:config`，在 Codex 会话里用 `$parax-config`，在 Antigravity（AGY）会话里用 `/parax-config`。三家都支持以下用法：

- 不带参数时，按 Global、Routes、Project 三组列出 18 项的编号、现值、来源和选项，不弹窗。第 12 至 17 项需要 Git 工作树。
- 只发编号或键名，如 `3`、`update_check` 或 `review claude`，只问这一项。宿主放不下全部选项时，改用文字一次列全。
- 发 `3 false`、`max_concurrency 8`、意思明确的自然语言或完整命令，直接执行。例如，`/parax:config list` 列出七个全局键，`$parax-config branch configure {"base_branch":"trunk"}` 把当前项目的基础分支设为 `trunk`。

终端 `parax config` 展示本机工具、复核路由、全局偏好，在工作树里还会展示当前项目。按 Global、Routes、Project、Refresh 分组选改。并发上限可选 1、2、4、8 或 Custom，基础分支从本地分支中单选，附加保护可多选分支或填写通配模式。在 Changes 确认一次即可整批保存，按 Esc 放弃整批。

复核模型从目标工具的清单中选，推理档位从该模型支持的列表中选，也可选 `Follow tool`。未选模型或没有可用档位时，档位跟随工具。运行 `parax config refresh codex` 可单独刷新 Codex。刷新成功会清除已下线的选择，失败则保留原清单。

需要独立意见时，Claude Code 的 `/parax:codex` 和 Antigravity 的 `/parax-codex` 默认请 Codex 复核，Codex 的 `$parax-codex` 默认请 Claude 复核。目标不可用时，这个 Skill 会说明原因并停止，不再尝试第三家。

## 安装

### 环境要求

`Git` · `Bun 1.3.8+` · 自动检测要求本机已安装 Claude Code、Codex、Antigravity 中至少一家的 CLI

发布版安装脚本会在 Bun 缺失或版本过低时自动安装所需版本。原生 Windows 请先安装 Node.js，Setup 会用 `node` 检查 Playwright Chromium。

### macOS / Linux / WSL2

```bash
curl -fsSL https://github.com/shuibiji/parax/releases/latest/download/install.sh | sh
```

指定宿主和版本：

```bash
curl -fsSL https://github.com/shuibiji/parax/releases/latest/download/install.sh | sh -s -- --host claude --version 1.0.0
```

### Windows PowerShell

```powershell
irm https://github.com/shuibiji/parax/releases/latest/download/install.ps1 | iex
```

如需传参，先下载安装脚本，再运行：

```powershell
$f = Join-Path $env:TEMP "parax-install.ps1"
irm https://github.com/shuibiji/parax/releases/latest/download/install.ps1 -OutFile $f
& $f -TargetHost claude -Version 1.0.0
```

### 从 Git 源码安装（开发用）

```bash
git clone https://github.com/shuibiji/parax.git parax && cd parax && bun install --frozen-lockfile && bun setup.ts
```

从源码安装后，在源码目录中用 `bun bin/parax.ts` 代替下文命令中的 `parax`。例如，用 `bun setup.ts --host claude` 选择 Claude Code，用 `bun bin/parax.ts upgrade` 从 Git 上游升级。

Setup 直接安装，不弹出菜单。默认的 `--host auto` 只为本机已安装的宿主配置 ParaX。若 `claude`、`codex`、`agy` 三个宿主命令都没找到，安装会报错退出，不会默认选择 Claude Code。

用 `--host claude`、`--host codex` 或 `--host agy` 选择一家，`--host both` 选择 Claude Code 和 Codex，`--host all` 选择全部三家。显式指定后，即使缺少对应的 CLI，也会安装所选的集成。例如：

```bash
parax setup --host both
parax setup --host agy
parax setup --host all
```

加上 `--quiet` 可隐藏安装过程日志。常规安装还会检查 Playwright Chromium，仅在未指定 `PARAX_BROWSER_EXECUTABLE_PATH` 时按需补装。指定的程序启动失败时直接报告原始错误。宿主 CLI 由你单独安装，Setup 不代装。

选中的集成全部安装成功后，Setup 建好本机数据库（默认 `~/.parax/parax.db`），逐家尝试获取三家工具的模型清单。缺凭据、离线或缓存损坏时继续安装，不触发登录。保存复核路由时只补尚未尝试的工具。Repair 和 Doctor 都跳过清单获取。`--quiet` 保留状态与诊断。

七个全局键都有内置默认值，Setup 创建 SQLite 数据库时不写入全局偏好的覆盖值。安装后可在终端用 `parax config`、在 Claude Code 里用 `/parax:config`、在 Codex 里用 `$parax-config`、在 Antigravity 里用 `/parax-config` 查看或修改这些设置。

| 设置 | 默认值 |
|---|---|
| 拒绝添加 Skill 路由（`routing_declined`） | 关闭 |
| 分支创建方式 | 每次询问完整分支名 |
| 自动检查更新 | 开启 |
| 自动外部复核（`external_reviews`） | 启用 |
| API 中断恢复（`api_recovery_enabled`） | 开启 |
| 跳过手动工程评审建议（`skip_eng_review`） | 关闭 |
| 自动打开任务监控（`monitor_enabled`） | 关闭 |

在交互终端运行 `parax monitor [--batch <id>]`，可只读查看当前项目或指定批次。第 18 项 `monitor_enabled` 默认关闭，手动查看不受影响。脚本可用 `parax status --json`。运行 `parax --help` 可查看全部 14 项公共命令。

执行 `parax config set monitor_enabled true` 后，在 tmux 中启动或恢复批次时会自动打开监视器。受管主步启动后可为任务打开只读 viewer，跟读标准输出和标准错误。外审不开 viewer，关闭 viewer 不影响任务。批次完成或取消时关闭本批自动窗格，失败或阻塞时留窗供排查。原生 Windows、无 tmux、窗格已放大或尺寸过小时，任务照常在后台运行。

将 `skip_eng_review` 设为 `true` 后，手动流程会略过工程评审建议。Ship Dashboard 会将工程评审标为 `SKIPPED (global)`，其余条件满足时即可放行。规划阶段的五列 Dashboard 保留实际状态或 `not run`，另列 `Skip Eng Review`。跳过评审不会生成通过记录。你仍可主动要求工程评审，Autoplan 的流程也保持不变。

### 终端语言

ParaX 的终端提示和菜单固定使用英文。这只影响终端界面，Skill 正文、对话、导出内容和用户输入的语言保持不变。

### 分支创建方式

默认使用 `ask`。当 Implement 或 Ship 需要离开受保护分支时，ParaX 会请你给出完整分支名，验证通过后才会创建。

如果希望 ParaX 提供建议，可以在 `parax config` 里选择 `smart`，也可以运行 `parax config set branch_naming_default smart`。Smart 会读取项目现有的本地分支和 `origin` 当前真实存在的分支；同一种格式反复出现时沿用该格式，无法看出明确习惯时才回退到 `feat`、`fix`、`refactor`、`docs`、`test` 或 `chore` 加任务短名。要为当前项目指定格式，通过标准输入把 `branch_naming` 对象传给 `parax branch configure`，例如：`printf '%s' '{"branch_naming":{"mode":"smart","pattern":"{type}/{slug}"}}' | parax branch configure`。

`main`、`master`、`develop`、`developer`、`uat` 和 `test` 按完整名称保护；检测出的基础分支和项目配置的保护项会加入这份列表。保护 `test` 不会连带保护 `test/login`。ParaX 在报告名称可用前会直接查询真实远端；网络、权限或远端异常只会得到“无法确认”，并阻止自动创建分支或继续 Ship，不会被当成“远端不存在”。

### Skill 发现路径与原生 Hook

Claude Code 从 `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/parax/` 加载 `parax@skills-dir` 插件。该链接指向 `~/.parax/runtimes/claude` 下的插件目录。

Codex 通过 `$CODEX_HOME/skills/parax-*` 顶层链接发现 `$parax-*`。设置 `PARAX_SKILLS_ROOT` 时优先使用该绝对路径，相对路径会报错。默认情况下，链接位于 `~/.codex/skills/parax-*`，指向 `~/.parax/runtimes/codex/codex-skills/parax-*`，无需注册 marketplace 或 plugin。

Setup 在 `$CODEX_HOME/hooks.json` 中合并 ParaX 的 9 条命令，覆盖 8 种事件，用于 `$parax-careful`、`$parax-freeze`、`$parax-unfreeze`、答复缺漏时的提问回退和中断诊断。重复安装只更新这些条目，保留其他 Hook。Doctor 检查登记情况，新增或变更的定义还需在 `/hooks` 中审核并信任。

Antigravity 从 `~/.gemini/config/plugins/parax/` 加载插件。可用绝对路径 `GEMINI_HOME` 替换 `~/.gemini`。运行时位于 `~/.parax/runtimes/agy`。插件的 `hooks.json` 定义四组原生 Hook：Careful 和 Freeze（`PreToolUse`）、提问回退（`PostToolUse`）、中断恢复（`Stop` 和 `SessionStart`）。已禁用的插件在重新安装后仍保持禁用。

### Skill 路由

Antigravity 使用插件自带的 `rules/AGENTS.md`，Setup 不改写 `~/.gemini/GEMINI.md`。禁用或卸载插件后，这些路由规则随之停用。

在 Claude Code 和 Codex 中，`spawned` 会话跳过路由提议。交互会话的 Skill 前言先检查全局指令文件，再检查项目指令文件：

| 宿主 | 全局文件 | 项目文件 |
|---|---|---|
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` | `<仓库>/CLAUDE.md` |
| Codex | `${CODEX_HOME:-$HOME/.codex}/AGENTS.md` | `<仓库>/AGENTS.md` |

任一文件已有 `## Skill routing` 时，ParaX 跳过提议。仅当 `HAS_ROUTING` 为 `no` 且 `ROUTING_DECLINED` 明确为 `false` 时，Skill 才询问要把规则追加到全局文件，还是继续手动调用。偏好读取失败时该值留空，本次跳过提议。Setup 不写这两个文件。

已有 `## Skill routing` 时，可以按宿主手动补入以下一行。

Claude Code：

```text
- Inspect a page, take a screenshot, or check browser logs → invoke /parax:browse
```

Codex：

```text
- Inspect a page, take a screenshot, or check browser logs → invoke $parax-browse
```

拒绝提议后只会记录一项用户级偏好。需要再次显示提议时运行：

```bash
parax config set routing_declined false
```

### 手动会话的 API 中断恢复

Claude API 中断恢复：新安装默认开启。三个宿主共用 `api_recovery_enabled` 开关。重复运行 Setup 会保留你的选择。以下规则仅适用于手动会话。受管编排按编排器的策略重试。

```bash
parax config set api_recovery_enabled true
parax config set api_recovery_enabled false
```

Claude Code 会先完成自己的 API 重试。如果正在执行 ParaX Skill 的会话仍因 `rate_limit`、`overloaded` 或 `server_error` 触发 `StopFailure`，ParaX 会启动一个临时进程，在原工作目录中以原权限模式恢复同一个会话。恢复不会提高权限，也不会用于远程网页会话。同一会话连续失败时，最多自动恢复三次。永久错误以及不安全或无法识别的权限模式只记录状态，不会自动恢复。

`Waiting for API response` 本身不会触发恢复。如果 Claude 一直卡住，连 `StopFailure` 都没有发出，这一版无法发现中断，需要手动恢复会话。恢复结果会写回原 Claude 会话记录；如果原终端没有刷新，重新打开或恢复该会话即可查看。可以运行 `parax recovery status` 查看本地状态，或用 `parax recovery cancel <session-id>` 取消待执行的恢复。

Codex 记录瞬时错误供诊断，不会自动启动续跑。用 `parax recovery --host codex status` 查看记录，用 `parax recovery --host codex cancel <session-id>` 取消对该会话的跟踪。

Antigravity 的 `Stop` 收到可恢复的瞬时错误时，可在活跃的 ParaX 主会话中就地续跑一次。子会话、等待答复或正在续跑的回合都跳过。

## 升级

```bash
parax upgrade
```

在 Claude Code 中使用 `/parax:upgrade`，在 Codex 中使用 `$parax-upgrade`，在 Antigravity 中使用 `/parax-upgrade`。

对于发布版安装，有更新时，`parax upgrade` 会升级到最新发布版；无参升级不会降级。用 `parax upgrade --version <X.Y.Z>` 可切换到指定版本，包括回退到旧版。Git 源码安装要求工作树干净，且只接受上游分支的快进更新。

修复所选宿主前，ParaX 会先备份已安装的 Runtime；Repair 失败时恢复旧 Runtime，并以错误状态退出。升级 Codex 时会重新生成并安装 `$parax-*` Skill，更新它们的顶层链接，只清理能够证明归 ParaX 所有的旧版注册。升级 Antigravity 时会同时更新运行时和插件。

## 卸载

```bash
parax uninstall
```

| 参数 | 作用 |
|---|---|
| `--keep-state` | 保留配置和项目记录 |
| `--force` | 供自动化使用，跳过交互确认 |

Uninstall 只删除能够证明归 ParaX 所有的目录、Skill 链接和 Hook 条目；不属于 ParaX 的 Hook、同名 Skill、marketplace 或 plugin 都会保留。ParaX 逐家核对运行时归属，保留 `~/.parax/runtimes/` 下的其他文件和升级备份，目录清空后才删除它。遇到符号链接或目录联接时跳过整个运行时目录。

用 `parax uninstall --host agy` 只移除受管的 Antigravity 插件和运行时，保留其他宿主与共享状态。完整卸载会清理受管安装根（默认 `~/.parax/install`）和自有启动器，即使指定 `--keep-state` 也会清理。安装根混有其他内容时，只删除受管发行目录和 `current-version`。共享的 Bun 和 Git 源码目录都会保留。

## 检查与修复

```bash
parax doctor
parax setup --repair
parax config
```

- **找不到 Skill：** 先运行 Doctor，确认所有权后再运行 Repair。
- **Codex 需要登录：** 运行 `codex login`；Setup 不读取也不复制凭据内容。
- **Browser 无法启动：** 原生 Windows 先检查 `PATH` 中能否找到 `node`。若已设置 `PARAX_BROWSER_EXECUTABLE_PATH`，请先检查指定的程序，启动失败时会直接报告原始错误。未指定路径时，`parax setup` 会按需补装 Playwright Chromium。修复模式跳过下载。
- **Git 升级被拒绝：** 提交或 stash ParaX 源码目录中的改动，并确认当前分支已经关联上游分支。
- **已经存在不属于 ParaX 的同名安装：** 请自行移动或删除那项注册。ParaX 不会覆盖它。

## 平台支持

| 平台 | 发布版安装方式 |
|---|---|
| Windows | PowerShell (`install.ps1`) |
| Linux | `curl` + `sh` (`install.sh`) |
| macOS | `curl` + `sh` (`install.sh`) |
| WSL2 | `curl` + `sh` (`install.sh`) |

## 项目

[运行理念](PARAX.zh-CN.md) · [版本记录](CHANGELOG.md)
