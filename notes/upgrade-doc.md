# Upgrade Contract

## Purpose

`upgrade` 只更新已安装的 ParaX。无参 `parax upgrade` 沿记录的 release 或 Git 来源向前升级；只有用户显式指定 release 版本时才允许降级。当前业务项目与业务产物保持原状，除非当前工作树本身就是记录的 ParaX Git 来源。升级可独立运行，无需先完成 Plan、CASE、评审或 QA。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Installation](install-doc.md#release-assets) | 发布基址、VERSION 与归档布局；[版本目录和指针](install-doc.md#install-and-activate)、[安装来源](install-doc.md#ownership-and-commands) |
| [Skill Build](scripts/gen-skill-docs.md#purpose) | 无前言等级、模板展开与三家宿主生成 |
| [Host Configuration](scripts/host-config.md#purpose) / [Host Documents](scripts/host-docs.md#purpose) | Runtime 位置和资源交付；各宿主文本中的名称、调用写法与路径 |
| [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md#purpose) | 公共启动命令、项目标识与升级通知行 |
| [Upgrade Check](scripts/resolvers/preamble/gen-upgrade-check.md#flow) | 公共前言消费刚升级通知；有新版本时转入 Inline upgrade flow，处理后返回原任务 |

## Entry and State

用户直接调用 `/parax:upgrade`、`$parax-upgrade` 或 `/parax-upgrade` 时，未指定版本先 `--force` 检查一次；指定 `--version` 跳过最新检查，直接运行生产升级器，不重复问是否升级。只要求查看或禁止安装写入时，说明可读状态和限制。`parax upgrade [--version X.Y.Z] [--base-url <url>]` 直接运行升级器，不经过 Skill 提问。其他 Skill 的前言只在收到 `UPGRADE_AVAILABLE` 时进入生成后的 `skills/upgrade/SKILL.md` 的 Inline upgrade flow；spawned 通知沿用公共 Upgrade Check。

通知状态位于 `${PARAX_STATE_ROOT:-$HOME/.parax}`。安装来源取自受管 Runtime 的 `.parax-owned.json`，本地版本取自实际安装包。通知中的版本只供提示，升级器自行核实目标。

## Flow

```text
A 入口 ┬ 仅查看或禁写 → 说明状态，结束
       ├ CLI 或独立 Skill 指定版本 → E；独立 Skill 未指定版本 → B（强制）→ E
       └ 公共前言 → spawned 跳过；交互会话进入 B（后台），先告知刚升级通知，有新版本才进入 D
B 检查 ┬ 后台关闭或配置读取失败 → 静默返回；强制 → 绕过关闭、缓存与暂缓，清理失败报原错后仍继续
       └ 核对本地包身份，失败即返回；通过后消费合法的刚升级通知 → C 查发布源（可同时得到两条通知）
C 缓存匹配 → 用其结果；缺失、失效、换源或强制 → 异步查 VERSION
  失败 → 无新版本提示；不更高 → 不提示；更高 → 仅强制或未在暂缓时提示；缓存写失败保留查询结果，后台静默、主动检查报错
D 内联 ┬ 已选则沿用；未选则给三项；未答或取消 → 不安装、不保存；不可交互则返回
       ├ Upgrade now → 无参 parax upgrade → E
       └ 暂不 / 不再询问 → 保存本版本暂缓 / 关闭自动检查；报告保存结果并返回
E 收集三家当前和受管旧目录，略过外来旧目录 → 核对归属、包、来源与版本，冲突或必需读取失败则停
F 目标 ┬ release 基址取显式 --base-url 或归属记录；未指定版本 → 读最新 VERSION → 只前进
       ├ release 指定版本 → 记下切换前的 current-version，使用指定目标，不查最新 VERSION
       ├ git 指定基址 → 拒绝；指定版本 → 报手动 checkout 与 Setup 命令，退出
       └ git 无参 → 干净树、upstream、fetch、核实快进目标；失败则停
  无参无需换版 → 报当前状态；无参目标高于一个受管 Runtime 且低于另一个 → 停；无参须更新或显式指定 release 版本 → G
G 核对 AGY 插件归属，备份受管插件和 Runtime → release 复用缓存或下载固定归档 / git 快进到准确提交 → 目标版 Setup Repair
  → 复核各 Runtime、AGY 插件版本及旧目录迁移 → release 原子提交 current-version
  备份失败 → 不更新；更新或核验失败 → 恢复 Runtime 和 AGY 插件，报告实际恢复结果
H 浏览器 ┬ staleRecovered:true → 警告后进入 I；其余无登记或同版 → 略过；异版、身份确认、运行中、空闲且未在停止 → 普通 stop 并确认
         └ 忙碌、正在停止、无响应或停止失败 → 警告，不强杀
I 通知（显式 release 比切换前的 current-version，无参比最低 Runtime 版本）→ 向前写旧版本，降级清旧通知；换版后清缓存和暂缓
  同版 Repair 保留通知、缓存与暂缓；以上各路均清本次备份，清理失败保留警告
J 结果 → 报来源、版本与警告。仅向前读 CHANGELOG；同版报修复，降级报切换前后版本；失败报原错
  内联 → 按实际可用 Runtime 返回原任务；独立调用 → 结束
```

## Checks and Preferences

### Version Notifications

`bin/parax-upgrade-check.ts` 只保留薄 CLI 入口。`lib/platform/upgrade-check.ts` 提供 `runUpgradeCheck`，用异步 `fetch` 读取 `<BASE>/latest/download/VERSION`，超时 10 秒。release 使用安装记录的 `baseUrl`；Git 或无 release 记录时，发布提示取 `PARAX_RELEASE_BASE_URL` 或公开默认值，实际升级目标仍取 Git upstream。`bin/parax-preamble-start.ts` 在现有 `try` 内 `await runUpgradeCheck(false, () => {})`，两个 CLI 入口都等待异步检查完成。后台失败按决定 19 静默略过，继续原任务，不透传诊断；主动操作报告真实错误。

后台通过[全局配置入口](config-doc.md#commands-and-storage)只读 `parax.db` 中当前用户的 `update_check`。缺库、缺行或 `explicit_keys_json` 中没有该列名时默认开启，读取失败或值非法时静默返回。默认调用服从 `update_check=false`、缓存和暂缓。清理或消费通知和缓存前，检查器读取一次本地包清单，核对包名 `parax-skills` 与三段版本；失败时后台静默，主动检查报本地原因，不写失败缓存。`--force` 绕过三者，清理缓存和暂缓；清理失败时说明错误，继续查发布基址的 VERSION，不回用残留状态，也不改持久偏好。合法通知先输出 `JUST_UPGRADED <old> <current>`，消费后清标记与暂缓，再检查发布。远端版本合法且数值更高才输出 `UPGRADE_AVAILABLE <old> <new>`。两行可以共存，各自处理；静默时内联不安装，独立调用仍核实来源。

| File | Shape and use |
|---|---|
| `last-update-check` | 一行 JSON 加 LF，字段顺序不限。读写两端都带 `token`、`local`、`baseUrl`、毫秒 `ts`，仅 `UPGRADE_AVAILABLE` 带 `remote` |
| `just-upgraded-from` | 一行合法旧版本加 LF，由成功升级写入，消费一次；降级清除 |
| `update-snoozed` | 原格式 `<version> <level> <epoch-seconds>` 加 LF，level 为 1、2、3 |

`UP_TO_DATE`、`UPGRADE_AVAILABLE`、`CHECK_FAILED` 分别缓存 60、720、10 分钟。只有规范缓存、本地版本与基址都相符、时间有效且未过期时才复用；换基址或缓存无效就重新查询。网络错误、超时或非法版本按 `CHECK_FAILED` 处理，不写成 `UP_TO_DATE`。缓存写失败保留本次真实查询结果，后台继续静默，主动检查说明未缓存。比较规范三段版本号的数值，不发降级提示。

### Inline Choice

沿用用户对本次通知的明确回答；尚未选择时请宿主提问工具给出“现在升级、暂不、不再询问”，不标推荐项。工具不可用但能对话时，给出同样三项并等待；未答、取消或无法交互时不安装、不保存。会话取宿主的 spawned 标识，无 TTY 本身不改变选项。

“现在升级”（Upgrade now）只运行一次无参 `parax upgrade`，不传 `--version` 或 `--base-url`，不保存未来偏好。“不再询问”保存 `update_check false`，用 `set update_check true` 显式开启，或用 `reset update_check` 恢复默认开启并移除该显式列名；主动升级始终可用。“暂不”调用 `parax-upgrade-check.ts --snooze <new>`，使用本次提示的准确新版本。同版本依次暂缓 24 小时、48 小时、一周，此后保持一周；换版本从第一级开始。检查器在状态锁内原子保存，按真实 `SNOOZED <version> <level> <duration-seconds>` 告知时长。偏好或暂缓保存失败报告原错，不声称已保存。

## Installation and Repair

### Resolve the Owned Installation

`bin/parax-upgrade.ts` 收集[三家宿主的受管运行时](install-doc.md#ownership-and-commands)及 Setup Repair 支持的 `$HOME/.codex/skills/parax`。旧目录缺席或归属不符时略过；归 ParaX 所有时纳入核验和备份，当前与旧目录并存时两份都纳入。所有受管 Runtime 的包名须为 `parax-skills`，来源须相同（release 比对 `baseUrl`，Git 比对绝对 `source`），版本可以不同；无参升级以最低实际版本为旧版本。显式 release 换版优先取切换前的 `current-version`，缺指针时取最低实际版本，用于通知和结果。无安装、无效标记、来源或包身份冲突、必需读写失败都报告实际原因，不猜目录或覆盖外来文件。

### Update the Verified Target

| Source and request | Resolve | Apply |
|---|---|---|
| release，`parax upgrade` | 从记录基址读 `<BASE>/latest/download/VERSION`，核实三段版本，固定该目标 | 只前进。使用[安装合同的版本目录](install-doc.md#install-and-activate)，复用匹配缓存或下载精确版本；运行目标目录的 `setup.ts --repair --quiet` |
| release，`parax upgrade --version X.Y.Z` | 使用指定的规范版本，不查最新 VERSION；缓存命中时离线复用 `releases/<ver>`，缺包才取该版本归档 | 支持显式升级和降级；即使已是同版，也用目标版 `setup.ts --repair --allow-downgrade --quiet` 修复到该版本 |
| git，无参 | 检查记录的源码、包、干净树与 upstream；`git fetch --no-tags` 后核实目标提交、包身份、版本及快进关系 | 只向前，`git merge --ff-only` 到已核实的提交。源码已到目标但 Runtime 仍旧时仍运行 Repair |
| git，指定版本 | 立即报错退出，不 fetch、不改工作树 | 提示用户手动运行 `git checkout <tag> && bun setup.ts --allow-downgrade` |

`--base-url <url>` 仅用于 release，接受 HTTP 或 HTTPS 基址。显式基址替代归属记录，用于本次查询、下载、目标 Repair 的 `PARAX_INSTALL_SOURCE` 和修后来源核验，完成 Repair 后写入宿主归属。Git 收到该参数立即报错，不 fetch、不改安装。

无参时，目标不高于所有 Runtime 就报告来源当前状态，不重装；目标高于最低版本却低于另一 Runtime 时，停止并说明会降级。指定 release 版本单独按显式目标处理。Git 无 upstream、工作树不干净或提交无法快进时保留现场；不 stash、reset 或改分支配置。Git 命令沿用已配置的认证环境；失败照实报，不读取凭证或代为登录。

Repair 只修复已受管宿主，跳过 Chromium 下载，可离线执行。release 传 `PARAX_INSTALL_METHOD=release`、`PARAX_INSTALL_SOURCE=<BASE>`；Git 传 `PARAX_INSTALL_METHOD=git`、`PARAX_INSTALL_SOURCE=<source>`。所有平台（含 Windows）对 Git 使用 `[process.execPath, join(source, "setup.ts"), "--repair", "--quiet"]`，直接调用当前 Bun。Setup 退出 0 后核对每个当前 Runtime 的包身份、目标版本和来源，确认本次纳入的旧 Codex 目录已移除。安装了 AGY 时，同步刷新插件树，核对归属、插件名和目标版本，保留禁用态。release 到此才原子提交 `current-version`；失败保留原指针。

### Backup and Failure

沿用 `withRuntimeRollback`：已安装 AGY 时先核对插件归属，同名外来插件阻止更新。修改前在各受管 Runtime 和 AGY 插件的同一父目录做本次备份，并记住原先缺席的当前目的目录。备份失败不开始更新。更新、Repair 或最终核验失败时恢复各原位置，移除本次新建的当前 Runtime 或 AGY 插件；恢复失败列出实际错误、受影响路径与保留的备份。恢复范围限于 Runtime 和 AGY 插件目录；Git 提交、版本缓存和其他宿主注册的状态按实际结果说明。安装已核实后的通知或备份清理错误单独警告，不重试、不回滚成功安装。

## Completion

### Retire the Old Browser Process

安装成功后、写通知前，只检查当前项目的 daemon。内联沿用调用项目与 slug，独立调用按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug) 取得项目标识。从已验证的 Runtime 调 `parax-browser.ts status`，使用公开字段 `running`、`runtimeVersion`、`active`、`stopping`、`staleRecovered`，不读控制令牌。

先处理 `staleRecovered:true`：登记已清理，原进程状态未知，警告后结束浏览器处置，继续维护通知和清理备份。其余情况中，无登记进程或已登记版本等于目标时，不停止也不启动浏览器。任何 `runtimeVersion !== target` 的已登记进程（含回滚后比目标更新的进程），身份可确认且 `running:true`、`active:false`、`stopping:false` 时，执行普通 `parax-browser.ts stop`，确认停止才报告成功。忙碌、正在停止、无响应、状态未知、stop 失败都警告，不强杀；仅对仍有效登记的忙碌进程提示工作结束后普通 stop。警告保留已核实的安装结果。

### Publish the Outcome

升级器在现有状态锁内维护通知，比较目标版本与本次旧版本（显式 release 取切换前的 `current-version`，无参取最低 Runtime 版本）。目标较高写 `just-upgraded-from`，目标较低删除旧通知、不写新标记；相等时 Repair 保留通知、缓存与暂缓。换版后清 `last-update-check` 和 `update-snoozed`。Skill 不重复写。状态维护失败保留警告，继续清本次备份；清理失败保留残留并说明路径。

非交互调用消费退出码及正式结果 `PARAX_UPGRADE_OK <source> <old> <new>`（source 为 `release` 或 `git`）；无需更新时返回 `PARAX_ALREADY_CURRENT <local> <remote>`。输入和输出均为终端时，用英文报告相同结果。失败不输出成功摘要；结果缺失或冲突时说明实际状态。

同版 Repair 报告修复版本，跳过变更区间。仅向前升级从新 Runtime 的 `CHANGELOG.md` 概括 `(old, new]` 内真实的用户可见变化，优先归为 5 至 7 项，材料少时不凑数。文件缺席只报版本，读取失败或区间缺失说明原因；显式降级直接报告从切换前的 `current-version` 回到哪个目标版本。内联结束后继续原任务，所需 Runtime 不可用时指出阻塞。独立调用到此结束。

## Branches

| Step | Condition | Handling and observable result |
|---|---|---|
| A | 仅查看、禁写 / 直接 CLI / 独立 Skill / spawned 或交互前言 | 只读说明 / 直接核实来源 / 指定版本直接执行，未指定版本先强制检查 / spawned 跳过，交互会话沿公共通知决定是否进入内联；均无需 Plan |
| B | 默认关闭或配置读取失败 / 强制 / 有合法升级标记 | 静默返回 / 绕过关闭、缓存和暂缓，清理失败报原错，仍查发布 VERSION，不复用残留状态 / 通知一次再查发布，可与新版本行共存 |
| B | 本地清单不可读或身份无效 | 保留通知与缓存；后台静默返回，主动检查报本地原因，不查询远端 |
| C | 缓存有效 / 过期、换源、坏缓存或强制 | 复用真实结果 / 异步请求 VERSION；超时、失败、非法版本不报最新，后台静默，主动检查报错；缓存写失败仍按本次查询结果处理 |
| C | 远端不更高 / 更高但仍在暂缓 / 更高且未暂缓或强制 | 不提示 / 默认静默 / 输出 `UPGRADE_AVAILABLE`，内联才进入选择 |
| D | 已明确选择 / 提问工具不可用但能对话 / 提问结束仍未答、取消或无法交互 | 执行一次 / 给出原三项并等待 / 直接返回原任务，不安装、不保存 |
| D | 现在升级 / 暂不 / 不再询问 | 无参只前进 / 按具体版本保存暂缓并报告时长 / 保存关闭偏好并说明恢复方法；保存失败报原错 |
| E | 旧 Codex 目录受管 / 缺席或外来；无安装、标记无效、包或来源冲突 | 受管就连同当前目录核对，缺席或外来就略过；身份或来源核验失败则停 |
| F | 显式基址 | release 用该基址查询、下载、Repair 并核验归属；Git 拒绝且不作修改 |
| F | release 无参 / 显式版本 | 查询最新 / 跳过 VERSION，只接受合法目标。前者只向前，后者可回滚 |
| F | git 无参 / 显式版本 | 核实干净树与快进关系，认证、读取或快进失败就停 / 直接报错并给出手动 checkout 与 Setup 命令 |
| F | 无参目标不高于最低版本 / 无参目标高于一个受管 Runtime 且低于另一个 / 显式 release 版本 | 不重装 / 停止 / 同版也按显式目标执行 Repair |
| G | AGY 有同名外来插件或备份失败 / 已备份 | 不开始更新 / release 复用或拉取目标，Git 只做 FF-only（HEAD 已到目标仍修旧 Runtime） |
| G | 更新、Repair 或核验失败 / 成功 | 恢复 Runtime 和 AGY 插件并清本次新建目录，恢复失败保留备份 / 所有当前 Runtime 及 AGY 插件达到目标、受管旧目录已移除，release 才提交指针 |
| H | 无失效登记且无进程或同版 / 异版、身份确认、运行中、空闲且未在停止 / `staleRecovered:true` 或状态异常 | 不启动 / 普通 stop 并确认 / 按实际状态警告，不强杀；仅对仍有效的忙碌登记提示稍后 stop |
| I | 向前升级 / 显式降级 / 同版 Repair；状态写入或备份清理失败 | 显式换版以切换前指针为旧版本。向前写一次性通知 / 降级清旧通知且不写新标记 / 同版，保留通知、缓存和暂缓；换版后清缓存和暂缓，清理失败保留警告和实际安装结果 |
| J | 成功 / 无需更新 / 失败；内联 / 独立 | 报实际版本、来源与警告；仅向前读发布说明，同版报修复，降级报切换前后版本 / 报当前状态 / 报原错；内联返回原任务或指出阻塞，独立结束 |

## Build and Runtime Wiring

`skills/upgrade/SKILL.md.tmpl` 不带公共前言；frontmatter 保留 `name: upgrade`、`metadata.version`、Bash、Read、AskUserQuestion，以及说明升级对象和来源的英文 description、when_to_use。三家宿主共用状态文件、ownership 与生产升级器。TS 负责固定读写、版本比较、备份和结果，模型负责取得用户选择并解释实际结果。

## Verification

静态核对独立入口与内联三选一，确认 Upgrade now 始终无参。使用隔离 HOME、TMPDIR、状态目录和本地 HTTP 发布源核对默认只前进、显式升降、命中缓存时离线复用、包身份、Setup 失败保留原指针及降级清旧通知。用本地 Git upstream 核对脏树、非快进、源码已新而 Runtime 较旧、Windows 的 Bun 调用与来源环境、Git 拒绝指定版本。

`test/agy-lifecycle.test.ts` 验证 AGY 插件刷新和失败回滚。`test/upgrade-modes.test.ts`、`test/upgrade-identity-run.test.ts`、`test/upgrade-install-repair.test.ts` 验证受管新旧目录、失败恢复、结果与 CHANGELOG 交付。`test/upgrade-check.test.ts` 核对异步失败静默、缓存换源、强制检查、两条通知共存和原格式暂缓。浏览器用受控 status/stop 响应覆盖同版、两个方向的异版空闲、忙碌、失效登记及停止失败，不使用真实用户会话。
