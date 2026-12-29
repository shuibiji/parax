# Installation Contract

## Purpose

ParaX 从 GitHub Releases 分发一份可在 Linux、macOS、WSL2 和原生 Windows 使用的归档。安装器准备 Bun 和指定版本，`setup.ts` 安装宿主集成；用户也可以从自己的 Git 工作树直接运行 `bun setup.ts`。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Upgrade](upgrade-doc.md#installation-and-repair) | 已安装宿主的只前进升级、显式换版、Repair 与失败恢复 |
| [Ship](ship-doc.md#version-changelog-and-commits) | ParaX 首次正式发布的版本和最终批准 |
| [Host Configuration](scripts/host-config.md#purpose) | 三家宿主的 Runtime 位置和运行文件清单 |
| [Models](scripts/models.md#purpose) | 安装或修复 Codex 时选择模型类别 |
| [Review dictionary](db-storage-doc.md#review-dictionary) | 本机单库与三家复核字典 |
| [Catalog lifecycle](config-doc.md#catalog-lifecycle) | 清单来源、初始化和刷新规则 |

## Release Assets

`BASE` 的唯一公开默认值为 `https://github.com/shuibiji/parax/releases`。`PARAX_RELEASE_BASE_URL` 可更换基址，显式 `--base-url`（PowerShell：`-BaseUrl`）优先。`bun run pack:release` 调用 `scripts/pack-release.ts` 准备四个静态文件，获准发布时挂到同一 `v<X.Y.Z>` Release：

| URL | Content |
|---|---|
| `<BASE>/latest/download/install.sh` | Linux、macOS、WSL2 的 POSIX 安装器 |
| `<BASE>/latest/download/install.ps1` | Windows PowerShell 安装器 |
| `<BASE>/latest/download/VERSION` | 一行纯文本 `X.Y.Z\n`，与包版本一致 |
| `<BASE>/download/v<X.Y.Z>/parax-<X.Y.Z>.tar.gz` | 四个平台共用的版本归档，保留可执行权限 |

`package.json` 设 `private: true`，用 `pack:release` 打包，用 `verify:release` 验证分发产物。打包时显式收入 `package.json` 和 `package.json.files` 列出的运行文件。发布归档和从 Git 源码安装的三家运行时副本均排除仓内开发脚本 `scripts/{eval-compare,eval-list,eval-summary,test-select}.ts`，交付的 `package.json` 在 `scripts` 中只保留 `build`，归档不含 `eslint.config.mjs`。保留 Setup、Doctor、生成器及 `scripts/pack-release.ts` 所需的脚本。仓库保留这四个脚本和命令。在隔离目录用 `bun install --production --frozen-lockfile` 准备生产依赖，只随包交付纯 JS/WASM 的 `node_modules`，排除 `fsevents`、`*.node` 和 `node_modules/.bin` shim。归档内的安装入口是 `setup.ts`；根目录的两个分发脚本为 `install.sh`、`install.ps1`。

## Install and Activate

Linux、macOS、WSL2：

```sh
curl -fsSL https://github.com/shuibiji/parax/releases/latest/download/install.sh | sh
```

带参时将管道右侧换成 `sh -s -- --host claude --version 1.0.0 --base-url "$BASE"`。Windows PowerShell：

```powershell
irm https://github.com/shuibiji/parax/releases/latest/download/install.ps1 | iex
```

带参时先将脚本下载到本地 `.ps1` 文件 `$f`，再执行 `& $f -TargetHost claude -Version 1.0.0 -BaseUrl $Base`。`-TargetHost` 避开 PowerShell 的自动变量 `$Host`。安装器使用 `[CmdletBinding()]`，由 PowerShell 在执行前拒绝已退役的命名参数。

1. **宿主预检。** 裸装（未指定宿主，也未请求 Repair）先查本机的 `claude`、`codex` 和 `agy`。零命中直接报错退出 1，不安装 Bun、不创建目录。WSL2 查宿主或 Bun 时沿 `PATH` 逐个候选运行 `wslpath -w`，跳过结果以 `[A-Za-z]:\\` 开头的 Windows 盘命令，继续找 Linux 命令。安装器只透传用户的 Setup 选项，不补 `--host`。
2. **准备 Bun。** 本机原生 Bun 达到 `>=1.3.8` 就复用；缺失或过旧时，POSIX 运行官方 `https://bun.sh/install`，Windows 运行 `https://bun.sh/install.ps1`，让当前进程能找到合格的 Bun 后继续。
3. **准备版本目录。** 显式版本直接作为目标，否则从 `latest/download/VERSION` 读取。两者都要求规范的三段数字。安装根默认是 `~/.parax/install`（Windows：`%USERPROFILE%\.parax\install`），POSIX 可用 `PARAX_INSTALL_ROOT` 指定。Linux、macOS、WSL2 和 Windows 统一检查已有的 `releases/<ver>`：仅当 `package.json` 中的包名为 `parax-skills` 且版本匹配时复用，否则报 `Release conflict` 并停止，保留原目录和当前版本。目录不存在时才下载该版本的归档，解入 `releases/.staging.<ver>.<pid>`。Windows 用 `"$env:SystemRoot\System32\tar.exe"` 解包。确认 `package.json` 的 `name` 为 `parax-skills`、`version` 等于目标，再原子改名为 `releases/<ver>`；准备失败报错，不切换当前版本。
4. **安装宿主。** 安装器设 `PARAX_INSTALL_METHOD=release`、`PARAX_INSTALL_SOURCE=<BASE>`，用已定位的 Bun 运行 `releases/<ver>/setup.ts`。POSIX 下，Setup 把该版本所属的安装根写入各 Runtime 的 `bin/.parax-install-root`，让 Skill 直接运行升级脚本时也能找到同一份缓存和指针。显式指定版本时附 `--allow-downgrade`，只放行降级，保留所有权检查。普通 Setup 自己默认 `--host auto`，只装探测到的本机宿主，零命中退出 1 且零写入。Setup 在加锁前解析所选宿主的配置根和技能目录，拒绝相对路径。普通安装先探测 Chromium。若已用 `PARAX_BROWSER_EXECUTABLE_PATH` 指定浏览器路径，首次探测失败就报出原始诊断并退出 1，跳过安装。未指定路径时，首次探测失败才用包内 Playwright 安装并复测；安装或复测失败报出诊断并退出 1。显式 `--host claude|codex|agy|both|all` 直接铺设所选集成，`both` 选 Claude 和 Codex，`all` 选三家，缺 CLI 时提示手动安装，集成成功仍退出 0。宿主 CLI 由用户自行安装。`--repair` 与 `--host` 互斥，只修复受管宿主，跳过 Chromium 下载。归属冲突、降级拒绝或构建失败均退出 1。设置由 `parax config` 编辑。
5. **初始化复核目录。** 普通安装加锁前校验状态根。全部所选宿主安装成功并释放安装锁后，Setup 在 `${PARAX_STATE_ROOT:-$HOME/.parax}` 建齐 `parax.db`，按[清单规则](config-doc.md#catalog-lifecycle)在写事务外逐家获取三家未初始化的清单，再在事务中写入。单家缺源、离线、坏缓存、缺凭据或超时只影响该家，报告诊断并继续，零候选也记作已尝试，不触发登录。`--quiet` 隐藏进度，保留状态与诊断。`--model` 只用于本次 Codex 技能生成。帮助、参数错误、自动探测零命中、部分失败及 `--repair` 都跳过建库和清单初始化。
6. **激活入口。** 仅当 `setup.ts` 退出 0，安装器才写入带标记的启动器，再原子替换一行版本号的 `current-version`；Windows 在 Bun 返回后立即检查 `$LASTEXITCODE`。首装失败不产生入口，换版失败保留原指针。已有同名第三方启动器时，安装器在运行 Setup 前拒绝覆盖。

| Platform | Launcher |
|---|---|
| POSIX | `${PARAX_BIN_DIR:-$HOME/.local/bin}/parax` 共 4 行：`#!/bin/sh`、`# parax-managed-launcher`、把选定的 Bun 目录和 `${BUN_INSTALL:-$HOME/.bun}/bin` 放在 `PATH` 前面并导出安装时确定的 `PARAX_INSTALL_ROOT` 与 `PARAX_BIN_DIR` 后读取 `current-version`、`exec bun` 执行对应的 `releases/<ver>/bin/parax.ts` 并透传 `"$@"`。若启动器目录不在 `PATH`，提示用户加入 |
| Windows | `current-version` 以无 BOM ASCII 写入。`%LOCALAPPDATA%\parax\bin\parax.cmd` 共 3 行：`@rem parax-managed-launcher`、`@set /p "v="<"%USERPROFILE%\.parax\install\current-version"`、用已定位的 Bun 执行 `"%USERPROFILE%\.parax\install\releases\%v%\bin\parax.ts" %*`（Bun 路径也加引号）。将启动器目录加入当前进程与用户的 `PATH` |

## Ownership and Commands

`lib/platform/host-install.ts` 只记录 `{method:"release", baseUrl}` 或 `{method:"git", source}`。`setup.ts --help` 先于来源解析返回。Git 源码直接运行 `bun setup.ts`：未设 `PARAX_INSTALL_METHOD` 且源码根目录有 `.git` 时，`source` 取源码根的绝对路径。新终端从 release 归档运行 `parax setup` 且没有来源环境时，沿用宿主记录的 `baseUrl`，无记录用默认基址。Git 安装无需写 release 的版本指针。

Setup 和 CLI 启动 Bun 子进程时使用 `process.execPath`。浏览器安装从包内运行 `node_modules/playwright/cli.js install chromium`；Windows 浏览器探针缺 Node 时照实报错。Setup、Doctor、Uninstall 判断受管路径时采用本机路径分隔符。安装与卸载使用 `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` 和 `${CODEX_HOME:-$HOME/.codex}`，拒绝相对写入根。Codex 的 Hooks 位于配置根，Skills 优先取显式 `PARAX_SKILLS_ROOT`，缺省取配置根下的 `skills`。Setup 通过 `PARAX_CODEX_INSTALL_SKILLS_ROOT` 把实际发现目录交给生成器，安装正文中的跨技能引用优先取运行时 `PARAX_SKILLS_ROOT`，缺省用该发现目录。写 Claude `hooks.json` 时先解析再序列化，保留 Windows 路径的含义。

Claude、Codex 和 AGY 分别在 `~/.parax/runtimes/claude`、`~/.parax/runtimes/codex` 和 `~/.parax/runtimes/agy` 安装持久运行时，各交付 29 个技能。每家在自己的目录内记录归属，`PARAX_STATE_ROOT` 只指定业务状态的位置。AGY 插件目录为 `${GEMINI_HOME:-$HOME/.gemini}/config/plugins/parax`。显式设置 `GEMINI_HOME` 时须用绝对路径。Setup 把最终运行时目录和插件的 `skills` 目录以绝对路径传给 `gen-skill-docs.ts`（`PARAX_AGY_INSTALL_RUNTIME_ROOT`、`PARAX_AGY_INSTALL_SKILLS_ROOT`），按[生成合同](scripts/gen-skill-docs.md#purpose)先替换再分块。生成的 AGY 文档和 `hooks.json` 命令中的 Windows 路径统一使用正斜杠 `/`。入口正文最多 24,000 字节，整份入口和每个分块各至多 46,080 字节、800 行。

Claude 插件与运行时的 29 个入口及分段共用替换了 `${PARAX_ROOT}` 的正文。三家运行时的 `skills/review/checklist.md` 存在时也按宿主改写路径。安装迁移和卸载只摘受管顶层链接，不沿外来链接清理。真实旧目录只摘指向 ParaX 包的 `SKILL.md` 链接，空了才删目录。平铺目录里的用户资料保留；`parax` 插件位有旁文件时，安装预检报冲突，保留原目录。

Claude、Codex 和 AGY 的运行时都随包提供 POSIX 和原生 Windows `.cmd` 两套 Hook 包装器。Windows 的 `.cmd` 依次从 `PATH`、`%BUN_INSTALL%\bin` 和 `%USERPROFILE%\.bun\bin` 查找 Bun。

AGY Setup 直接铺设 `plugin.json`、`hooks.json`、`rules/AGENTS.md` 和 `skills/`，保留宿主的插件启用设置，不写 `GEMINI.md`。插件与运行时分别以 `.parax-owned.json` 核验归属，已有同名外来目录时拒绝覆盖。Codex 的技能链接按 `~/.parax/runtimes/codex/codex-skills` 目录边界核对，原生 Hook 只管理当前运行时的命令。

`parax --version` 和 `parax -v` 打印当前运行的包版本。`parax doctor` 只读检查，不建库、不拉模型清单、不登录。它区分未安装、健康和故障，逐家核对以下内容：

- 运行时：核对 `package.json` 包名、版本和归属标记，版本失配时报告两者。检查宿主资产、`bin/parax-upgrade.ts`、Pretext 脚本和 `LICENSE`，以及 `@clack/prompts`、`@clack/core`、`playwright`、`playwright-core` 的包清单，拒绝用软链代替持久资产。核对技能、入口链接和 Hook 文件，POSIX 包装器须可执行，Windows `.cmd` 和配套 TypeScript 脚本须可读。
- Claude：核对插件、7 条插件 Hook 和用户设置中残留的旧 Hook。即使没有安装宿主，也检查 Claude 恢复会话、进程与损坏记录。
- Codex：核对生成元数据，按登记表报告命令匹配数与总数，当前为 8 种事件、9 条命令。用户在 `/hooks` 查看信任状态。
- AGY：核对插件清单、4 组原生 Hook、路由文件、入口引用的正文分块及 CLI，缺 CLI 给出提醒。
- 运行能力：存在受管宿主时，实际探测 Playwright Chromium 能否启动，并按已安装宿主的跨家复核路由检查目标 CLI。Claude 检查环境凭据，Codex 检查密钥或登录文件是否存在，AGY 检查命令；不执行登录或模型请求。

Doctor 对可修复故障提示 `parax setup --repair`。Claude 和 AGY 受管插件的 Hook 可重建，Codex 登记缺失或失配可修复。外来登记冲突、Claude 用户设置或 Codex Hook 配置读取或结构错误、运行时包或标记中的规范版本高于当前包时，该宿主的故障不触发修复提示，其他宿主仍独立判断。已受管宿主的配置根无效时隐藏整条提示。Setup 自行预检归属和降级条件。

`parax recovery status`、`parax recovery cancel <session-id>` 均接受 `--host claude|codex|agy`。省略或指定 `claude` 时管理 Claude 恢复任务；`codex` 查询或撤销会话诊断。AGY 由 Hook 在当前会话内恢复，`status` 返回开关、`inline_hook` 模式和空队列，`cancel` 返回 `cancelled: false` 和原因，退出码为 1。未知宿主退出码为 2。

`parax uninstall` 先核对删除范围，预览后确认，`--force` 仅跳过确认。`--host agy` 只移除归属已核实的 AGY 插件和运行时，保留其他宿主、启动器、安装目录和业务状态。全量卸载清理三家受管运行时、技能、钩子、安装文件和带标记的启动器，保留无标记的启动器、Git 源码和共享 Bun。Windows 文件被占用时报告原路径和错误，退出非零。

- 状态根：清理已有业务状态时，目录名须为 `parax` 或 `.parax`，也可在其后接 `-`、`_` 或 `.` 开头的后缀，且须避开文件系统根及其直属目录。保护路径包括用户主目录、Claude、Codex 和 AGY 的配置根、AGY 插件、当前工作目录、归属标记记录的 Git 源和有 `.git` 的当前包根。状态根包含任一保护路径或未通过名称、层级检查时，报 `unsafe PARAX_STATE_ROOT`，提示用 `--keep-state` 保留业务状态。全量卸载即使保留业务状态，仍会停止已核实的 Claude 恢复进程并清除 `claude-recovery` 目录。
- 安装根：仅检查普通目录。使用默认安装根，或在 POSIX 上确认当前包的真实路径正是自定义 `PARAX_INSTALL_ROOT` 下的 `releases/<当前包版本>`，才认领安装文件。只清理没有 `.git` 且目录版本、包名、包版本匹配的发行目录和普通文件 `current-version`。根中只有受管内容且该根与公共运行时父目录相异时可整体移除，混用目录保留其他内容。若任一安装删除目标包含上述保护路径、Codex 技能目录或 `--keep-state` 要保留的状态根，报 `unsafe PARAX_INSTALL_ROOT`，停止卸载并提示手动移除受管版本。`--keep-state` 也受此检查约束。

卸载按各宿主目录内的 `.parax-owned.json` 核对宿主名。公共父目录 `~/.parax/runtimes/` 是符号链接或目录联接时，保留链接并跳过其下的运行时。清理默认状态时逐项处理，避开整个公共父目录，保留未认领的目录、用户文件和升级备份。预览单列有条件删除的目录。状态根下保留的子树都在本轮判空清单中时，才将独立状态根列入清单。取消时不写入。删除受管运行时后，即使指定 `--host agy`、`--keep-state` 或自定义状态根，也只在公共父目录是空的普通目录时删除它。全量卸载且未指定 `--keep-state` 时，最后清理按项删除后已空的普通状态目录，保留共用目录。

## Flow

```text
A 打包 → 四个静态文件 → 批准后发布
B 入口 ┬ 帮助 → 显示帮助并返回
       ├ Git 源码 → bun setup.ts → F（不写 release 指针）
       └ 发布安装器 → C
C 裸装预检 Claude、Codex 和 AGY：零宿主 → 零写入退出；命中、显式宿主或 Repair → D
D 原生 Bun：合格 → E；缺失或过旧 → 官方安装并接入 PATH → E
E Setup 前拒绝覆盖第三方同名启动器；显式版本或最新 VERSION → 三段版本 → 已有目录匹配则复用，冲突即停；目录不存在则解包并核实身份
F Setup：显式版本附 --allow-downgrade；auto 零命中 → 零写入退出 1；加锁前解析所选写入根，普通安装准备 Chromium 后铺设宿主，显式宿主缺 CLI → 提示后退出 0；Repair 只修复受管宿主，跳过下载；安装失败 → 退出 1
  各宿主 → ~/.parax/runtimes/<host>；AGY → 核实运行时与插件归属，外来同名则停；用正斜杠路径生成文档和 Hook 并铺设插件，保留禁用态
  普通安装整单成功 → 解锁 → 建库 → 事务外逐家补清单 → 事务内写入；Repair 或失败跳过
G release Setup 成功 → 写本平台受管启动器 → 提交指针
H 使用 → --version/-v 查版本；doctor 只读检查运行时、技能、Hook 和恢复状态，按安装情况探测 Chromium 与复核目标，分开报告配置与信任提示，按宿主判断修复提示；recovery 默认 Claude，可选 Codex 会话诊断或 AGY 原地恢复查询，AGY 无队列可取消，取消退出 1，未知宿主退出 2
I 卸载 → --host agy 只选受管 AGY 插件和运行时；全量卸载先核对安装根删除范围，冲突即停；清状态时核对根名称、层级和保护路径，异常提示 --keep-state
  预览 → 确认或 --force → 清理受管目标；全量卸载即使保留业务状态也清 Claude 恢复目录；占用报原错
  跳过链接形式的公共父目录 → 按归属删除宿主目录 → 判空清理公共父目录 → 全量清状态时再清理已空的独立状态目录
```

## Branches

| Step | Condition | Result |
|---|---|---|
| A | 打包与发布 | 四平台同一归档，排除四个仓内开发脚本及对应命令；准备资产与获准对外发布分开 |
| B | 帮助 / Git / release | 帮助直接返回；源码记录绝对路径；安装器传基址，新终端沿用记录或默认值 |
| C | 裸装 / 显式宿主或 Repair | 裸装先查原生 CLI；零命中时连 Bun 和目录都不写；显式选项原样交给 Setup |
| D | 已有合格 Bun / 缺失或过旧 | 复用或运行本平台官方安装脚本；WSL2 跳过 Windows 盘候选 |
| E | 指定版本 / 未指定；已缓存 / 缺包 | 显式版本传 `--allow-downgrade`，只在未指定版本时查询 VERSION；已有目录匹配则复用，冲突时停止且不覆盖；目录不存在时核实包名和版本后由 staging 改名 |
| F | 写入根或 Claude 插件位冲突 | 所选写入根为相对路径时加锁前退出；插件位混有用户文件时预检拒绝覆盖 |
| F | 默认或显式 auto / 点名宿主 / Repair | auto 零命中退出 1 且零写入；普通安装准备 Chromium，失败报原错并退出 1；点名宿主缺 CLI 照常安装并提示，成功退出 0；Repair 跳过下载 |
| F | 普通安装整单成功 / 其他出口 | 解锁后建库并按[清单规则](config-doc.md#catalog-lifecycle)补未尝试的工具，单家失败保留诊断并继续；其他出口跳过。`--quiet` 保留状态与诊断 |
| F | `both` / `all` / AGY | 前两家 / 三家；三家在 Windows 均用 `.cmd`，在 POSIX 用对应脚本；AGY 同名外来目录拒绝覆盖，受管目录先替路径再分块，保留禁用态和用户指令文件 |
| G | release Setup 退出 0 / 非零 | 成功才写受管启动器（POSIX 四行、Windows 三行），再提交指针；第三方同名入口在 Setup 前拒绝覆盖，Setup 非零保留原入口 |
| H | 查看版本 / 体检 / 恢复 | 输出运行版本；Doctor 只读核对资产、依赖、技能、Hook 及权限，未安装时也查 Claude 恢复状态；有受管宿主时探测 Chromium 和复核目标。按宿主判断修复提示，受管配置根无效时隐藏整条提示。分列 Codex 配置数量和信任提示，检查 AGY 插件、路由、技能、Hook 与 CLI；恢复默认 Claude，指定 Codex 时管理会话诊断，AGY 查询原地恢复开关和空队列，取消返回原因并退出 1，未知宿主退出 2 |
| I | `--host agy` | 只删已确认归属的 AGY 插件和运行时，保留共享资源、外来目录及 `GEMINI.md` |
| I | 公共父目录为链接 / 普通目录 | 保留链接且跳过其下的运行时 / 只删除归属匹配的宿主目录，保留其他内容；父目录清空才删，全量清状态时仅在所有保留子树都参与判空时才检查独立状态目录，空了才删 |
| I | 普通卸载 / 保留状态 / Windows 文件占用 | 按归属核对安装文件，删除目标包含保护路径、技能根或需保留的状态根时拒绝卸载；状态根名称、层级或保护路径检查失败时提示 `--keep-state`，全量卸载保留业务状态时仍清 Claude 恢复目录；占用报错，保留源码、共享 Bun 和第三方文件 |

## Verification

`bun run verify:release` 调用 `scripts/verify-release.ts`，从本地 HTTP 或指定的发布源读取 VERSION、下载并解开真实归档，核对包身份和版本，离线运行包内 CLI 帮助和 Playwright CLI 版本命令。免费套件 `test/release-packaging.test.ts` 检查四项资产、运行文件、生产依赖的排除项及执行位。该套件和 `test/source-install-setup.test.ts` 分别核对归档和源码安装副本排除了四个开发脚本及对应命令。

安装验收隔离 HOME、TMPDIR 和宿主目录，清除继承的 `PARAX_STATE_ROOT`、模型服务凭据和路由环境，隔离本机 `agy`。用可控宿主和 Bun 核对 C 至 G：裸装零命中时零写入、WSL2 跳过 Windows shim 后命中 Linux CLI、缓存命中时零归档请求、安装失败时原指针不变、成功后启动器可传参并回传退出码。Windows 单独核对系统 tar、指针编码及含空格的路径。用两种来源验证新终端的 Setup、版本输出、Doctor 和两种卸载结果，确认保留项仍在原处。卸载另测默认状态根、取消、单独移除 AGY、父目录链接、外来文件与备份，以及空目录的清理顺序。
