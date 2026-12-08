<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/parax-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/readme/parax-hero-light.svg">
  <img alt="ParaX — 用证据做计划，按合同实现，只发布已经通过验证的结果" src="assets/readme/parax-hero-light.svg" width="100%">
</picture>

<p align="center">
  <strong>从第一条需求到最终发布，每一步都有证据可查的软件交付流程。</strong>
</p>

<p align="center">
  <a href="#为什么使用-parax">为什么使用 ParaX</a> ·
  <a href="#skills">Skills</a> ·
  <a href="#安装">安装</a> ·
  <a href="#升级">升级</a> ·
  <a href="#卸载">卸载</a> ·
  <a href="README.md">English</a>
</p>

ParaX 把 AI 参与的软件开发变成一条看得见、接得上、验得过的交付流程。需求、决定、实现、测试、QA 和发布状态都会留下可继续读取的产物，下一阶段不必靠聊天记录猜上一阶段到底做了什么。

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
测试、命令、HTTP 请求和 Browser 操作决定状态。模型说“看起来没问题”不能作为通过证据。
</td>
<td width="50%" valign="top">
<strong>发布前先核验，再报告结果</strong><br><br>
Ship 会检查产物、测试、仓库状态、提交和远端结果。只有这些检查都通过，才会报告交付完成。
</td>
</tr>
</table>

> **不能只凭一句“做完了”交接。** ParaX 使用明确的 Markdown、JSON、JSONL 和真实命令结果，把已经完成的工作交给下一阶段。

运行原则很简单：

- 先看证据，再下结论；
- 用产物在阶段之间交接；
- 真实执行决定 PASS 或 FAIL；
- 范围、风险和不可逆操作仍由用户决定；
- 所有改动都只能发生在当前任务范围内，并且只能写入已经确认归 ParaX 管理的位置。

完整理念见 [PARAX 中文版](PARAX.zh-CN.md)，英文原文见 [PARAX.md](PARAX.md)。

## 从需求到发布

```text
/parax:plan → /parax:autoplan → /parax:plan-case-review → /parax:implement → /parax:review → /parax:qa → /parax:ship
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
| Ship | 已核验的发布文件、提交、推送和 PR/MR 状态 |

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
| 准备一次经过验证的仓库发布 | `/parax:ship` |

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
| `/parax:plan-case-review` | 给选中的 Plan 加入当前 BDD/CASE 行为合同 |
| `/parax:case-review` | 对照正式 Plan 复核已有 CASE 场景 |

### 实现、验证与发布

| Skill | 用来做什么 |
|---|---|
| `/parax:implement` | 按 Plan 或直接请求实现，过程遵循 TDD 并使用所需 checklist |
| `/parax:review` | 检查真实分支 diff、测试、完整性和风险 |
| `/parax:browse` | 检查指定页面、保存截图或读取浏览器诊断信息 |
| `/parax:qa` | 执行可观察行为，只修复已经复现的问题 |
| `/parax:qa-only` | 执行同样的行为，只记录结果，不做修复 |
| `/parax:ship` | 核对发布条件，更新发布文件，提交、推送并创建 PR/MR |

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
| `/parax:bdd` | 使用 Given/When/Then 编写行为场景 |
| `/parax:tdd` | 执行 RED → GREEN → REFACTOR |
| `/parax:checklists` | 让实现和评审共用同一套工程标准 |
| `/parax:codex` | 请求 Codex 做评审、挑战或咨询 |
| `/parax:context-save` | 保存一份精简的项目工作进度 |
| `/parax:context-restore` | 恢复进度、决定和下一步 |
| `/parax:learn` | 搜索、汇总、导出或整理项目经验 |

### 安全与维护

| Skill | 用来做什么 |
|---|---|
| `/parax:careful` | 运行破坏性 Bash 前要求确认 |
| `/parax:freeze` | 把 Write 和 Edit 限制在一个目录内 |
| `/parax:unfreeze` | 解除当前目录写入限制 |
| `/parax:config` | 查看或修改全局设置和当前项目的分支策略 |
| `/parax:upgrade` | 保持原安装方式升级 ParaX |
<!-- skills:zh:end -->

</details>

### 宿主支持

| 宿主 | 安装数量 | 使用方式 |
|---|---:|---|
| Claude Code | 29 个 Skill | 通过 `parax@skills-dir` 安装完整集合，使用 `/parax:plan`、`/parax:review` 等 `/parax:*` 名称 |
| Codex | 28 个 Skill | 在 `$CODEX_HOME/skills` 下提供顶层 `$parax-*` 链接；只不安装会在 Codex 内再次调用 Codex 的 `codex` |

在 Claude Code 会话里用 `/parax:config`，在 Codex 会话里用 `$parax-config`。不带参数时，先显示五项公开全局设置的当前值和来源；如果在 Git 仓库里，还会显示当前项目的分支策略。选好要改的内容后才会保存。在终端里用 `parax config` 管理全局设置。

两个宿主都可以直接带参数调用，跳过菜单。例如，`/parax:config list` 列出全部六项全局设置，`$parax-config branch configure {"base_branch":"trunk"}` 把当前项目的基础分支设为 `trunk`。

Codex 现在可以使用 `$parax-careful`、`$parax-freeze` 和 `$parax-unfreeze`。Setup 会把这些安全 Skill 需要的用户级 Hook 安装到 `$CODEX_HOME/hooks.json`。Codex 只少 `$parax-codex`，因为它的用途是在另一个宿主里请求 Codex。Codex 无法取得外部 Claude 评审时，ParaX 会完成一轮完整的单宿主评审，并明确标记跨模型评审不可用；不会再起一个本地 Codex 冒充第二种模型。

## 安装

### 环境要求

`Git` · `Bun 1.3.8+` · `Claude Code` 和 `Codex` 至少安装一个

发布版安装脚本会在 Bun 缺失或版本过低时自动安装所需版本。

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
git clone https://github.com/shuibiji/parax.git parax && cd parax && bun setup.ts
```

从源码安装后，在源码目录中用 `bun bin/parax.ts` 代替下文命令中的 `parax`。例如，用 `bun setup.ts --host claude` 选择 Claude Code，用 `bun bin/parax.ts upgrade` 从 Git 上游升级。

默认的 `--host auto` 只为本机已安装的宿主配置 ParaX。如果两个宿主都没找到，安装会报错退出，不会默认选择 Claude Code。也可以用 `--host claude`、`--host codex` 或 `--host both` 指定宿主。

<details>
<summary><strong>跳过交互界面选择宿主</strong></summary>

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
```

</details>

默认安装会在安装前后显示以下四项设置的当前生效值，不写入配置。下表列出首次安装、尚未配置时的默认值。安装界面会单独显示 Codex 是否已就绪，可供评审调用。

| 设置 | 默认值 |
|---|---|
| 分支创建方式 | 每次询问完整分支名 |
| 自动检查更新 | 开启 |
| Codex 自动外部复核 | 启用 |
| Claude API 中断恢复 | 开启 |

自定义安装和 `parax config` 的交互菜单都列出相同的五项公开设置，隐藏内部路由记录 `routing_declined`。自定义安装还可以选择要安装的可选能力。

将 `skip_eng_review` 设为 `true` 后，手动流程会略过工程评审建议。Dashboard 会将工程评审标为 `SKIPPED (global)`，其余条件满足时即可放行。跳过评审不会生成通过记录。你仍可主动要求工程评审，Autoplan 的流程也保持不变。

### 终端语言

ParaX 的终端提示和菜单固定使用英文。这个变化只影响终端界面，Skill 正文、对话、导出内容和用户输入的语言保持不变。

### 分支创建方式

默认使用 `ask`。当 Implement 或 Ship 需要离开受保护分支时，ParaX 不会猜名字，而是让你给出完整分支名，验证通过后才会创建。

如果希望 ParaX 提供建议，可以在自定义安装中选择 `smart`，也可以运行 `parax config set branch_naming_default smart`。Smart 会读取项目现有的本地分支和 `origin` 当前真实存在的分支；同一种格式反复出现时沿用该格式，无法看出明确习惯时才回退到 `feat`、`fix`、`refactor`、`docs`、`test` 或 `chore` 加任务短名。项目仍可在 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/config.json` 中通过 `branch_naming.pattern` 明确指定格式。

`main`、`master`、`develop`、`developer`、`uat` 和 `test` 按完整名称保护；检测出的基础分支和项目配置的保护项会加入这份列表。保护 `test` 不会连带保护 `test/login`。ParaX 在报告名称可用前会直接查询真实远端；网络、权限或远端异常只会得到“无法确认”，并阻止自动创建分支或继续 Ship，不会被当成“远端不存在”。

Claude Code 使用本地插件 `parax@skills-dir`，并保持本 README 使用的 `/parax:*` 调用方式。Codex 的已安装 Runtime 位于 `~/.codex/parax`，生成后的 Skill 保存在 `~/.codex/parax/codex-skills/parax-*`。每个 Skill 再通过 `$CODEX_HOME/skills/parax-*` 中的顶层链接提供给 Codex（默认路径是 `~/.codex/skills/parax-*`），调用名称为 `$parax-plan`、`$parax-review`、`$parax-ship` 等 `$parax-*`。Setup 只创建已选择的宿主集成；Codex 不使用 ParaX marketplace 或 plugin 注册。

安装 Codex 时，Setup 会把 Careful 和 Freeze 需要的条目合并进 `$CODEX_HOME/hooks.json`，不会覆盖其他 Hook。重复运行 Setup 只更新 ParaX 自己的那一组，不会越装越多；Uninstall 也只移除这一组。Codex 会要求用户审核并信任新增或变更的非托管 Hook，因此 Setup 完成后需要打开 `/hooks`，确认并信任 ParaX 的定义，再依赖这些安全 Skill。

### Skill 路由

生成后的 Skill 启动时，前言会先检查所选宿主的全局指令文件，再检查项目指令文件：

| 宿主 | 全局文件 | 项目文件 |
|---|---|---|
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` | `<仓库>/CLAUDE.md` |
| Codex | `${CODEX_HOME:-$HOME/.codex}/AGENTS.md` | `<仓库>/AGENTS.md` |

任一文件已经包含 `## Skill routing` 时，ParaX 不会再次提议添加规则。如果两个文件都没有路由，并且用户没有拒绝过，Skill 会询问是把规则追加到全局文件，还是继续手动调用 Skill。Setup 不会写入这两个指令文件。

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

### Claude API 中断恢复

这个功能只支持 Claude Code，新安装默认开启。自定义安装会和其他公开设置一起显示这个选项；以后重复运行 Setup，也会保留用户已经明确选择的值。`/parax:*` 的使用方式不变，可以随时切换：

```bash
parax config set claude_api_recovery true
parax config set claude_api_recovery false
```

Claude Code 会先完成自己的 API 重试。如果正在执行 ParaX Skill 的会话仍因 `rate_limit`、`overloaded` 或 `server_error` 触发 `StopFailure`，ParaX 会启动一个临时进程，在原工作目录中以原权限模式恢复同一个会话。恢复不会提高权限，也不会用于远程网页会话。同一会话连续失败时，最多自动恢复三次。永久错误以及不安全或无法识别的权限模式只记录状态，不会自动恢复。

`Waiting for API response` 本身不会触发恢复。如果 Claude 一直卡住，连 `StopFailure` 都没有发出，这一版无法发现中断，需要手动恢复会话。恢复结果会写回原 Claude 会话记录；如果原终端没有刷新，重新打开或恢复该会话即可查看。可以运行 `parax recovery status` 查看本地状态，或用 `parax recovery cancel <session-id>` 取消待执行的恢复。

## 升级

```bash
parax upgrade
```

在 Claude Code 中使用 `/parax:upgrade`；在 Codex 中使用 `$parax-upgrade`。

对于发布版安装，有更新时，`parax upgrade` 会升级到最新发布版；无参升级不会降级。用 `parax upgrade --version <X.Y.Z>` 可切换到指定版本，包括回退到旧版。Git 源码安装要求工作树干净，且只接受上游分支的快进更新。

修复所选宿主前，ParaX 会先备份已安装的 Runtime；Repair 失败时恢复旧 Runtime，并以错误状态退出。升级 Codex 时会重新生成并安装 `$parax-*` Skill，更新它们的顶层链接，只清理能够证明归 ParaX 所有的旧版注册。

## 卸载

```bash
parax uninstall
```

| 参数 | 作用 |
|---|---|
| `--keep-state` | 保留配置和项目记录 |
| `--force` | 供自动化使用，跳过交互确认 |

Uninstall 只删除能够证明归 ParaX 所有的目录、Skill 链接和 Hook 条目；不属于 ParaX 的 Hook、同名 Skill、marketplace 或 plugin 都会保留。

卸载会删除 `~/.parax/install` 和 ParaX 自己的启动器，即使指定 `--keep-state` 也会清理这两处。共享的 Bun 和 Git 源码目录都会保留。

## 检查与修复

```bash
parax doctor
parax setup --repair
parax config
```

- **找不到 Skill：** 先运行 Doctor，确认所有权后再运行 Repair。
- **Codex 需要登录：** 运行 `codex login`；Setup 不读取也不复制凭据内容。
- **Browser 无法启动：** 提供 Chrome/Chromium，或让 Setup 安装 Playwright Chromium。需要指定程序时使用 `PARAX_BROWSER_EXECUTABLE_PATH`。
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

[运行理念](PARAX.md) · [版本记录](CHANGELOG.md)

ParaX 借鉴了 [gstack](https://github.com/garrytan/gstack) 和 [Superpowers](https://github.com/obra/superpowers) 的部分思路，但与这两个项目都没有隶属或官方认可关系。
