# ParaX

[English](README.md) | **简体中文**

ParaX 把 AI 参与的软件开发变成一条看得见、接得上、验得过的交付流程。它可以把一个还不够清楚的需求整理成 Plan，在写代码前完成评审，按约定行为实现，在真实边界验证结果，最后通过门禁再发布。

需求、决定、测试结果和发布状态都会落到文件里，不必靠聊天记录维持记忆。

## 核心理念

- **先看证据，再下结论。** 测试通过要有真实命令和退出状态，评审完成要有发现和决定，不能只靠一句肯定的总结。
- **用产物交接，不用复述交接。** Plan、实现、Review、QA 和 Ship 都读取上一阶段留下的文件。
- **真实执行决定结果。** 测试、Browser 操作、HTTP 请求和命令结果决定 PASS 或 FAIL，模型自评不算数。
- **该由用户决定的事留给用户。** 范围、风险和不可逆操作需要用户拍板时，ParaX 会把问题说清楚再停下来。
- **只做当前任务。** 选中的 Plan、当前 diff 和所有权检查共同限制改动范围。

完整理念见 [PARAX.md](PARAX.md)。

## 工作流程

常用的一条完整链路是：

```text
/parax:plan → /parax:autoplan → /parax:plan-case → /parax:implement → /parax:review → /parax:qa → /parax:ship
```

不必为了形式把所有阶段都跑一遍。`/parax:plan` 可以从一段模糊需求开始；几个 Plan 子评审和 `/parax:plan-case` 必须先有 Plan；Implement、Review、QA 和 Ship 也可以在满足各自门禁的前提下，直接处理当前请求或已有分支。

## Skills

所有命令都使用 `parax:` 命名空间。

<!-- skills:zh:start -->
### 计划与规格

| Skill | 用来做什么 |
|---|---|
| `/parax:plan` | 把还不清楚的需求整理成有证据、有范围、有验证方法的 Plan |
| `/parax:autoplan` | 按顺序跑完适用的 Plan 评审，再进入批准门 |
| `/parax:plan-review` | 检查方向、前提、范围、替代方案和完整性 |
| `/parax:plan-eng-review` | 明确实现合同、复用、失败模式、测试和复杂度 |
| `/parax:plan-design-review` | 在写代码前评审 Plan 中的 UI 和 UX 决定 |
| `/parax:plan-case` | 给选中的 Plan 加入当前 BDD/CASE 行为合同 |

### 实现、验证与发布

| Skill | 用来做什么 |
|---|---|
| `/parax:implement` | 按 Plan 或直接请求，在 TDD 和 checklist 门禁下实现 |
| `/parax:review` | 检查真实分支 diff、测试、完整性和风险 |
| `/parax:qa` | 执行可观察行为，只修复已经复现的问题 |
| `/parax:qa-only` | 执行同样的行为，只记录结果，不做修复 |
| `/parax:ship` | 运行发布门，更新发布文件，提交、推送并创建 PR/MR |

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

### 安全与生命周期

| Skill | 用来做什么 |
|---|---|
| `/parax:careful` | 运行破坏性 Bash 前要求确认 |
| `/parax:freeze` | 把 Write 和 Edit 限制在一个目录内 |
| `/parax:unfreeze` | 解除当前目录写入限制 |
| `/parax:parax-upgrade` | 保持原安装方式升级 ParaX |
<!-- skills:zh:end -->

### 宿主支持

| 宿主 | 安装数量 | 说明 |
|---|---:|---|
| Claude Code | 28 个 Skill | 通过 `parax@skills-dir` 安装完整集合 |
| Codex | 24 个 Skill | 通过 `parax@parax-local` 安装；不包含 `codex`、`careful`、`freeze` 和 `unfreeze` |

Codex 少的四个 Skill，要么需要从另一个宿主调用 Codex，要么依赖 Claude Code 的确认与文件编辑 Hook，而 Codex 目前不能提供同等约束。在 Codex 内运行的流程如果无法取得外部 Claude 评审，会完成一轮完整的单宿主评审，并明确标记跨模型评审不可用；不会再起一个本地 Codex 冒充第二种模型。

## 安装

### 环境要求

- Git
- Bun 1.0 或更高版本
- Node.js 与 npm/npx
- Claude Code、Codex，或两者都安装

下载软件包不会自动写入宿主目录：ParaX 没有 `postinstall`。只有明确运行 `parax setup` 才会开始安装，而且只安装你选择的宿主。

### 全局 npm

```bash
npm install --global parax-skills
parax setup
```

如果需要固定版本，不跟随 npm 的 latest 标签：

```bash
npm install --global parax-skills@1.0.0
```

### 一次性 npx

```bash
npx --yes parax-skills@latest setup
```

Setup 会把 Runtime 和 Skills 复制到长期使用的宿主目录，所以以后清理 npx 缓存不会破坏已经完成的安装。

### Git 源码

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

Git 安装会从 Setup 记录的 checkout 升级，只接受工作树干净、已经核对过的 fast-forward。ParaX 不会 reset 或 clean 本地改动。

### 跳过交互界面选择宿主

```bash
parax setup --host claude --default --quiet
parax setup --host codex --default --quiet
parax setup --host both --default --quiet
parax setup --host auto --default --quiet
```

`claude` 和 `codex` 分别只安装一个宿主，`both` 安装两边，`auto` 只安装当前 `PATH` 中已经检测到的受支持宿主。

Claude Code 使用本地插件 `parax@skills-dir`；Codex 从 ParaX 管理的本地市场安装 `parax@parax-local`。这两项注册都由 Setup 完成，不需要再手工运行插件安装命令。安装后使用 `/parax:plan`、`/parax:review` 等命名空间命令，不使用裸 `/plan` 或旧版平铺的 `/parax-plan` Skill。

## 升级

从命令行升级：

```bash
parax upgrade
```

也可以在受支持的宿主会话中运行：

```text
/parax:parax-upgrade
```

升级会沿用 Setup 记录的安装方式：

- global npm 仍然使用 global npm；
- npx 会用新软件包刷新已经落盘的 Runtime；
- Git 继续使用原 checkout，并要求工作树干净、只做 fast-forward。

修复宿主前会先备份已经安装的 Runtime。Repair 失败时，ParaX 会恢复旧 Runtime，以非零状态退出，不会把失败说成成功。Codex 升级还会保留插件原来的启用或禁用状态。

## 卸载

删除 ParaX 的宿主集成和确认归 ParaX 所有的 Runtime 文件：

```bash
parax uninstall
```

常用参数：

```bash
parax uninstall --keep-state
parax uninstall --force
```

`--keep-state` 保留配置和项目记录，`--force` 供自动化使用并跳过交互确认。Uninstall 只删除能够证明归 ParaX 所有的位置和注册；外来的同名 Skill、marketplace 或 plugin 不会被动。

最后按安装方式删除软件包或源码目录：

```bash
npm uninstall --global parax-skills
```

npx 模式没有长期安装的软件包需要删除。Git checkout 会保留，是否删除由你自己决定。

## 维护与常见问题

```bash
parax doctor
parax setup --repair
parax config
```

- **找不到 Skill：** 先运行 `parax doctor`，确认所有权后再运行 `parax setup --repair`。
- **Codex 需要登录：** 运行 `codex login`；Setup 不读取也不复制凭据内容。
- **Browser 无法启动：** 提供可用的 Chrome/Chromium，或让 Setup 安装 Playwright Chromium。需要指定程序时使用 `PARAX_BROWSER_EXECUTABLE_PATH`。
- **Git 升级被拒绝：** 提交或 stash ParaX checkout 中的改动，并确认当前分支有 upstream。
- **已经存在同名的外来安装：** 请自行移动或删除那项注册。ParaX 不会覆盖它。

## 平台支持

| 平台 | 状态 |
|---|---|
| Linux | 已支持并测试 |
| macOS | 尽力支持，尚未完整跑过生命周期 |
| WSL2 | 尚未测试 |
| 原生 Windows | 实验性支持，目前优先使用 WSL2 |

## 项目链接

- [运行理念](PARAX.md)
- [版本记录](CHANGELOG.md)

ParaX 借鉴了 [gstack](https://github.com/garrytan/gstack) 和 [Superpowers](https://github.com/obra/superpowers) 的部分思路，但与这两个项目都没有隶属或官方认可关系。
