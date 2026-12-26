# gen-preamble-bash

`scripts/resolvers/preamble/gen-preamble-bash.ts` 为两级前言生成启动块。

## Purpose

`genPreambleBash(binDir, hostName = "claude", tier = 2)` 生成先检查 `"${binDir}parax-preamble-start.ts"` 文件是否存在、再执行 `bun "${binDir}parax-preamble-start.ts" --host claude|codex|agy` 的启动块。`hostName` 为 `codex` 或 `agy` 时原样传递，其余值回退为 `claude`。`tier` 默认取 `2`，只区分启动失败说明里跳过的段落范围，两级执行相同的 Bash。AGY 按[插件路由规则](gen-routing-injection.md#purpose)读取说明。一次启动只运行一个 Bun；身份、路由、偏好和后台升级都在该进程内处理。新开 Shell 使用 `$SLUG` 时，从本次 `SLUG:` 行取值。正式项目目录由产物写入命令创建。

## Flow

```text
生成期：hostName 为 codex 或 agy 时原样传递，其余用 claude；tier === 1 与 tier === 2 生成对应跳过范围说明

运行期：
缺少 <binDir>parax-preamble-start.ts → 只打印 PARAX_RUNTIME: unavailable (<binDir>parax-preamble-start.ts not found)，退出 0
  └─ PARAX_SESSION_KIND=spawned 时按子会话继续，其余按交互会话继续。跳过本级对应提示段，告知用户修复或重装运行时，继续不依赖运行时的已授权工作
文件存在 → 检查 --host → 判会话 → 检查状态根 → 取项目标识
  ├─ 参数错误 → 用法写到 stderr，退出 1
  ├─ 状态根或项目标识出错 → stdout 打印 ERROR，stderr 保留原因，退出 1
  │    └─ 模型原样报告 stdout/stderr，按交互会话继续，本轮跳过对应提示段，继续不依赖缺失状态的已授权工作
  └─ 成功 → 依次打印 SLUG、BRANCH、SESSION_KIND
       ├─ spawned → 退出 0
       └─ interactive → 查全局路由（AGY 查插件），未找到路由节再查项目 → 读偏好 → 检查升级 → 退出 0
            路由或偏好出错 → stderr 保留原因，AGY 已知插件缺节且项目读错时附修复命令，继续下一项
            后台升级出错 → 静默略过
```

运行时缺失时，根据 `PARAX_SESSION_KIND` 保留子会话身份，未设或取其他值时按交互会话继续，并告知用户如何修复或重装。取得项目标识失败时，原样报告两路输出，按交互会话继续。两种情况下都继续已授权且不依赖缺失状态的工作。一级只跳过升级和路由提问；二级还跳过恢复和历史决定。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 生成期宿主与等级分支 | `codex` 和 `agy` 原样传给 `--host`，其他值回退 `--host claude`；`tier === 1` 只跳过升级和路由提示，其余跳过升级、路由、恢复与历史决定 | `genPreambleBash(binDir, hostName, tier)` | `test/gen-preamble-bash.test.ts`：核对宿主参数回退与两级失败说明差异 |
| 缺启动入口文件或宿主参数错误 | 缺 `${binDir}parax-preamble-start.ts` 由 Bash 打印 `PARAX_RUNTIME: unavailable (...)` 并退出 0；模型按 `PARAX_SESSION_KIND=spawned` 保留子会话身份，其余按交互会话处理。参数错误只向 stderr 写 `Usage: parax-preamble-start.ts --host claude\|codex\|agy` 并退出 1 | 启动块、`parax-preamble-start.ts` | `test/gen-preamble-bash.test.ts` 核对缺入口时的会话指引；`test/preamble-bash-execution.test.ts` 核对缺入口时的退出码 0 和两路输出；`test/upgrade-check.test.ts` 核对宿主参数错误时的退出码 1 和两路输出 |
| 状态根覆盖值为相对路径，或取项目标识失败 | 打印 `ERROR: unable to derive the ParaX project slug.` 和实际错误并退出 1；余项跳过，模型报告两路输出后继续独立授权工作 | `assertAbsoluteStateRoot()` 后才调用 `deriveSlug(process.cwd(), false)` | 相对目录无缓存，默认目录也无写入 |
| 身份 | `PARAX_SESSION_KIND=spawned` 表示子会话，其他值及未设均为 `interactive`。`BRANCH` 取 `git branch --show-current`，查不到或结果为空时显示 `unknown` | 该分支名供提问简报展示 | 核对三行顺序、具名分支和游离分支 |
| 子会话 | 打印身份后返回，宿主说明文件、偏好、升级标记和暂缓文件保持原样 | `parax-preamble-start.ts` | 子会话只输出三行；下一次交互启动才消费升级标记 |
| 交互会话查路由 | 项目根取 `git rev-parse --show-toplevel`，失败取当前目录，再解析实际路径。先查全局说明文件（AGY 查插件规则），未找到路由节再查项目说明。AGY 和 Codex 查项目 `AGENTS.md`，Claude 查 `CLAUDE.md` | `inspectRoutingInstructions(host, root)` | 三家宿主、项目子目录和带空格的宿主目录 |
| 路由存在或干净缺席 | `HAS_ROUTING: yes` 或 `no`；`ROUTING_STATUS:` 后是返回对象的单行 JSON。全局读错但项目有效时仍报告原错 | 启动命令 | 分开核对 stdout 的 JSON 与 stderr 的诊断 |
| 路由检查抛错 | `HAS_ROUTING: error`，不输出 `ROUTING_STATUS:`，继续读取偏好；AGY 已知插件缺节且项目读错时，stderr 一并给出插件路径及修复命令 | 同上 | 损坏的说明文件且无有效来源 |
| 读取偏好 | `getConfigValue("routing_declined")` 按[账号配置](../../../config-doc.md#commands-and-storage)只读当前用户偏好，`parax.db` 缺席或未设置时取 `false`。成功时输出 `ROUTING_DECLINED: true` 或 `false`，失败时留空。提议条件见[路由设置](gen-routing-injection.md#flow) | 同上 | 损坏的配置保留原错，其余步骤继续 |
| 后台升级 | 在 `try` 内 `await runUpgradeCheck(false, () => {})`，按[升级检查合同](../../../upgrade-doc.md#version-notifications)静默略过后台诊断；有通知时依次保留 `JUST_UPGRADED`、`UPGRADE_AVAILABLE` 原行，无通知时不加文字 | 启动命令直接调用升级模块 | 检查标记、缓存和本地发布源收到的查询次数，额外 Bun 调用为零 |

## Project Slug

1. 显式指定的 `PARAX_PROJECT_SLUG` 清理后若只剩点（如 `.`、`..`、`...`），立即报 `Invalid project slug`，不再推导。清理后为空则按下面的顺序推导，其余直接用清理后的值。
2. 状态目录下的 `slug-cache` 用当前目录绝对路径生成文件名。Windows 盘符和共享路径经 `win32.resolve` 统一分隔符，转小写后用 `encodeURIComponent` 编码；POSIX 路径保留大小写，直接用 `encodeURIComponent` 编码，区分目录分隔符 `/` 和文件名中的 `_`。文件里有可用的标识就沿用。有两种记录要重新算：记的是当前目录名，但往上能找到更外层的项目目录；记的是项目最外层的目录名，那里有 `.git` 但没有 origin，而当前目录往上另有带 origin 的仓库。
3. 从当前目录往上找最外层带 origin 的 Git 仓库。没有可用缓存时，先用规范化的完整地址在 `parax.db:parax_projects` 中只读匹配主仓和镜像，命中就用已登记的 `slug`。未命中、缺库或读取失败时，从远端名称推导：去掉地址末尾的 `.git`；结尾符合 `/owner/repo` 或 `:owner/repo` 时，把最后两段拼成 `owner-repo`，否则清理剩下的整串地址。缓存或推导出的代号若已登记，项目没有任何远端地址，或当前地址匹配主仓或任一镜像时，可沿用该代号；项目已有远端地址且主仓和镜像均未匹配时，直接报错拒绝，提示显式设置 `PARAX_PROJECT_SLUG`。清理后的代号为空、`.` 或 `..` 时继续下一步。
4. 没有得到可用的 origin 标识，就用项目最外层的目录名。项目最外层是当前目录往上，最外层那个带 `.git`、`.project.yaml`、`package.json`、`pyproject.toml`、`Cargo.toml`、`Gemfile` 或 `go.mod` 的目录；这些都没有时，取最外层那个带 `README`、`README.md`、`README.rst`、`LICENSE` 或 `LICENSE.md` 的目录。
5. 前面几步都没得到非空的标识（找不到项目最外层，或最外层的目录名清理后为空），就用当前目录名；当前目录名清理后也为空，就用 `unknown`。

所有来源的标识都只保留英文字母、数字、点、下划线和连字符。缓存、登记记录、远端或目录名清理后只剩点时，按空值处理，继续尝试下一来源。`deriveSlug` 默认纯读，启动与恢复均不建库、不写缓存。独立 Slug 命令和分支 `configure` 可显式开启缓存写入。开启后，只要设置了 `PARAX_PROJECT_SLUG` 就不写缓存，包括显式空串和清理后为空的值。未设置时，算出的标识和当前目录的记录不同就更新；最后采用的 `unknown` 不写入。记录写不进去时照常返回算出的标识。

## Dependencies

`bin/parax-slug.ts` 的无参命令与启动、恢复共用绝对状态根检查；`branch` 子命令只清理分支名。独立的 `parax-skill-routing.ts status` 保留已有、缺席和错误的 0、3、1 退出码。[升级提醒](gen-upgrade-check.md#flow)消费启动通知；独立升级命令保留 `--force`、`--snooze <version>` 及主动操作的错误。经验由各入口在[正式检索](../gen-prior-learnings.md#flow)时读取。

## Tests

`test/gen-preamble-bash.test.ts`、`test/preamble-bash-execution.test.ts`、`test/routing-probe.test.ts`、`test/upgrade-check.test.ts`、`test/slug-import-safety.test.ts`、`test/slug.test.ts`。
