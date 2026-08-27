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

完整理念见 [PARAX.md](PARAX.md)。

## 从需求到发布

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

这是一条常用路径，但不要求每次都从头走到尾。`/parax:plan` 可以从一段模糊需求开始；Plan 的专项评审和 `/parax:plan-case` 需要先有 Plan；Implement、Review、QA 和 Ship 也可以在满足各自前置条件并通过安全检查后，直接处理当前请求或已有分支。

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
| 执行真实行为 | `/parax:qa` 或 `/parax:qa-only` |
| 准备一次经过验证的仓库发布 | `/parax:ship` |

<details>
<summary><strong>查看全部 28 个 Skill</strong></summary>

<!-- skills:zh:start -->
### 计划与规格

| Skill | 用来做什么 |
|---|---|
| `/parax:plan` | 把还不清楚的需求整理成有证据、有范围、有验证方法的 Plan |
| `/parax:autoplan` | 按顺序完成适用的 Plan 评审，然后请用户确认是否批准 |
| `/parax:plan-review` | 检查方向、前提、范围、替代方案和完整性 |
| `/parax:plan-eng-review` | 明确实现合同、复用、失败模式、测试和复杂度 |
| `/parax:plan-design-review` | 在写代码前评审 Plan 中的 UI 和 UX 决定 |
| `/parax:plan-case` | 给选中的 Plan 加入当前 BDD/CASE 行为合同 |

### 实现、验证与发布

| Skill | 用来做什么 |
|---|---|
| `/parax:implement` | 按 Plan 或直接请求实现，过程遵循 TDD 并使用所需 checklist |
| `/parax:review` | 检查真实分支 diff、测试、完整性和风险 |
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
| `/parax:codegraph` | 查询代码结构和影响，失败时降级但不中断 |
| `/parax:codex` | 请求 Codex 做评审、挑战或咨询 |
| `/parax:context-save` | 保存一份精简的项目工作进度 |
| `/parax:context-restore` | 恢复进度、决定和下一步 |
| `/parax:learn` | 搜索、汇总、导出或整理项目经验 |
| `/parax:plan-tune` | 管理已经保存的提问偏好和统计 |

### 安全与维护

| Skill | 用来做什么 |
|---|---|
| `/parax:careful` | 运行破坏性 Bash 前要求确认 |
| `/parax:freeze` | 把 Write 和 Edit 限制在一个目录内 |
| `/parax:unfreeze` | 解除当前目录写入限制 |
| `/parax:upgrade` | 保持原安装方式升级 ParaX |
<!-- skills:zh:end -->

</details>

### 宿主支持

| 宿主 | 安装数量 | 使用方式 |
|---|---:|---|
| Claude Code | 28 个 Skill | 通过 `parax@skills-dir` 安装完整集合，使用 `/parax:plan`、`/parax:review` 等 `/parax:*` 名称 |
| Codex | 27 个 Skill | 在 `$CODEX_HOME/skills` 下提供顶层 `$parax-*` 链接；只不安装会在 Codex 内再次调用 Codex 的 `codex` |

Codex 现在可以使用 `$parax-careful`、`$parax-freeze` 和 `$parax-unfreeze`。Setup 会把这些安全 Skill 需要的用户级 Hook 安装到 `$CODEX_HOME/hooks.json`。Codex 只少 `$parax-codex`，因为它的用途是在另一个宿主里请求 Codex。Codex 无法取得外部 Claude 评审时，ParaX 会完成一轮完整的单宿主评审，并明确标记跨模型评审不可用；不会再起一个本地 Codex 冒充第二种模型。

## 安装

### 环境要求

`Git` · `Bun 1.0+` · `Node.js 与 npm/npx` · `Claude Code 和/或 Codex`

> 下载软件包不会自动写入宿主目录。ParaX 没有 `postinstall`；只有明确运行 `parax setup` 才会开始安装，而且只安装你选择的宿主。

### 全局 npm

```bash
npm install --global parax-skills
parax setup
```

需要固定版本时：

```bash
npm install --global parax-skills@1.0.0
```

<details>
<summary><strong>改用一次性 npx</strong></summary>

```bash
npx --yes parax-skills@latest setup
```

Setup 会把 Runtime 和 Skills 复制到长期使用的宿主目录，所以以后清理 npx 缓存不会破坏已经完成的安装。

</details>

<details>
<summary><strong>从 Git 源码安装</strong></summary>

macOS 和 Linux：

```bash
git clone <repository-url> parax
cd parax
./setup
```

Windows PowerShell：

```powershell
git clone <repository-url> parax
cd parax
.\setup.ps1
```

Git 安装会从 Setup 记录的源码目录升级。升级前要求工作树干净，并确认远端更新可以通过快进（fast-forward）安全合入。ParaX 不会 reset 或 clean 本地改动。

</details>

<details>
<summary><strong>跳过交互界面选择宿主</strong></summary>

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
```

`claude` 和 `codex` 分别只安装一个宿主，`both` 安装两边，`auto` 只安装当前 `PATH` 中已经检测到的受支持宿主。

</details>

默认安装会在安装前后显示影响较大的设置。这里展示的是当前解析出的默认值，不是强制覆盖；再次运行时，已经明确保存的配置会保持不变。

| 设置 | 默认值 |
|---|---|
| 自动路由 | 在用户级指令文件中开启 |
| 协作产物 | 仅保存在本机 |
| 分支创建方式 | 每次询问完整分支名 |
| 自动检查更新 | 开启 |
| 自动升级 | 关闭 |
| Claude API 中断恢复 | 开启 |
| 跨项目经验 | 关闭 |
| 提问偏好 | 关闭 |

自定义安装除了让你选择可选能力，也会列出全部公开设置供逐项确认。路由拒绝记录之类的内部状态不会混进设置列表。安装完成后，仍可随时通过 `parax config` 修改同一批设置。

### 分支创建方式

默认使用 `ask`。当 Implement 或 Ship 需要离开受保护分支时，ParaX 不会猜名字，而是让你给出完整分支名，验证通过后才会创建。

如果希望 ParaX 提供建议，可以在自定义安装中选择 `smart`，也可以运行 `parax config set branch_naming_default smart`。Smart 会读取项目现有的本地分支和 `origin` 当前真实存在的分支；同一种格式反复出现时沿用该格式，无法看出明确习惯时才回退到 `feat`、`fix`、`refactor`、`docs`、`test` 或 `chore` 加任务短名。项目仍可在 `.parax/config.json` 中通过 `branch_naming.pattern` 明确指定格式。

`main`、`master`、`develop`、`developer`、`uat` 和 `test` 按完整名称保护；检测出的基础分支和项目配置的保护项会加入这份列表。保护 `test` 不会连带保护 `test/login`。ParaX 在报告名称可用前会直接查询真实远端；网络、权限或远端异常只会得到“无法确认”，并阻止自动创建分支或继续 Ship，不会被当成“远端不存在”。

Claude Code 使用本地插件 `parax@skills-dir`，并保持本 README 使用的 `/parax:*` 调用方式。Codex 的已安装 Runtime 位于 `~/.codex/parax`，生成后的 Skill 保存在 `~/.codex/parax/codex-skills/parax-*`。每个 Skill 再通过 `$CODEX_HOME/skills/parax-*` 中的顶层链接提供给 Codex（默认路径是 `~/.codex/skills/parax-*`），调用名称为 `$parax-plan`、`$parax-review`、`$parax-ship` 等 `$parax-*`。Setup 只创建已选择的宿主集成；Codex 不使用 ParaX marketplace 或 plugin 注册。

安装 Codex 时，Setup 会把 Careful 和 Freeze 需要的条目合并进 `$CODEX_HOME/hooks.json`，不会覆盖其他 Hook。重复运行 Setup 只更新 ParaX 自己的那一组，不会越装越多；Uninstall 也只移除这一组。Codex 会要求用户审核并信任新增或变更的非托管 Hook，因此 Setup 完成后需要打开 `/hooks`，确认并信任 ParaX 的定义，再依赖这些安全 Skill。

### 路由配置放在哪里

默认安装会在所选宿主的用户级指令文件中启用自动路由：Claude Code 使用 `~/.claude/CLAUDE.md`，Codex 使用 `$CODEX_HOME/AGENTS.md`。它不会写入项目 `CLAUDE.md` 或 `AGENTS.md`，也不会创建项目路由拒绝状态。重复运行 Setup 只更新同一个全局托管块，不会重复追加。

如果某个仓库需要携带自己的规则，或者需要明确管理任一层级，可以使用路由命令：

| 层级 | Claude Code | Codex | 适合什么情况 |
|---|---|---|---|
| 项目级 | `<仓库>/CLAUDE.md` | `<仓库>/AGENTS.md` | 规则需要跟着仓库共享 |
| 全局 | `~/.claude/CLAUDE.md` | `$CODEX_HOME/AGENTS.md` | 希望这个宿主的所有项目都使用同一套路由；默认安装使用这一层 |

项目级指令比全局指令更具体。明确选择的路由层级和拒绝状态会按宿主与项目分别记录。

```bash
parax routing status --host claude
parax routing install --host claude --scope project
parax routing install --host claude --scope global
```

Codex 把 `--host claude` 换成 `--host codex`。拒绝项目级路由只会关闭当前项目的提示；全局拒绝才会关闭该宿主所有项目的提示：

```bash
parax routing decline --host claude --scope project
parax routing reset --host claude --scope project
parax routing decline --host claude --scope global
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

升级会沿用 Setup 记录的安装方式：global npm 继续使用 global npm，npx 用新软件包刷新已经安装的 Runtime，Git 继续使用原源码目录，并且只接受可以安全快进的远端更新。修复所选宿主前，ParaX 会先备份已安装的 Runtime；Repair 失败时恢复旧 Runtime，并以错误状态退出。升级 Codex 时会重新生成并安装 `$parax-*` Skill，更新它们的顶层链接，只清理能够证明归 ParaX 所有的旧版注册。

## 卸载

```bash
parax uninstall
```

| 参数 | 作用 |
|---|---|
| `--keep-state` | 保留配置和项目记录 |
| `--force` | 供自动化使用，跳过交互确认 |

Uninstall 只删除能够证明归 ParaX 所有的目录、Skill 链接和 Hook 条目；不属于 ParaX 的 Hook、同名 Skill、marketplace 或 plugin 都会保留。

使用全局 npm 安装时，最后再删除软件包：

```bash
npm uninstall --global parax-skills
```

npx 模式没有长期安装的软件包需要删除。Git 源码目录会保留，是否删除由你自己决定。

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

| 平台 | 状态 |
|---|---|
| Linux | 已支持并测试 |
| macOS | 可以使用，但尚未完整验证安装、升级和卸载流程 |
| WSL2 | 尚未测试 |
| 原生 Windows | 实验性支持，目前优先使用 WSL2 |

## 项目

[运行理念](PARAX.md) · [版本记录](CHANGELOG.md)

ParaX 借鉴了 [gstack](https://github.com/garrytan/gstack) 和 [Superpowers](https://github.com/obra/superpowers) 的部分思路，但与这两个项目都没有隶属或官方认可关系。
