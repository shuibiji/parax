# gen-preamble-bash

`scripts/resolvers/preamble/gen-preamble-bash.ts`

## Purpose

生成每个带前言的 Skill 最先执行的 Bash 块。它读取运行环境，逐行打印 `名字: 值`，后面各段前言按这些值决定做什么。一级、二级前言都有。宿主只影响路由检查用的 `--host`。

打印的值和读它的段：

| 值 | 含义 | 读它的段 |
|---|---|---|
| `SLUG` | 项目标识 | 项目标识、各 Skill |
| `REPO_ROOT` | 仓库最上层目录（不是 Git 仓库时是当前目录） | 各 Skill |
| `HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED` | 路由规则是否已写入（按当前宿主的全局说明文件、项目最上层目录的同名文件依次查找：找到 `## Skill routing` 就是 yes 并结束查找；都正常读完且没有是 no；未找到且存在读取失败是 error；文件不存在按正常缺席处理）、检查结果、用户是否拒绝过 | 路由提议 |
| `BRANCH` | 当前分支 | 提问格式、Plan 选择 |
| `SESSION_KIND` | 会话类型：interactive、spawned | 提问格式、升级提醒、路由提议、经验读取 |
| `JUST_UPGRADED`、`UPGRADE_AVAILABLE` 行 | 刚升级、有新版本；两种状态可在同次启动中按这个顺序各输出一行 | 升级提醒 |
| `LEARNINGS` | 本项目经验账本中除去空行和纯空白行后的行数（`stats` 的 `rawCount`）；超过 5 行才调用 `search --limit 3`，原样打印返回的结果，最多 3 项；统计或搜索失败时打印错误原因 | 各 Skill 开始工作时参考；正式使用经验按 [Prior Learnings](../gen-prior-learnings.md) |

启动时，`parax-slug.ts` 在推导项目标识前检查 `PARAX_STATE_ROOT`：设置了覆盖值时必须是绝对路径，否则报告错误并退出，后续启动命令不再执行，不写缓存。未设置时使用 `$HOME/.parax`。

`parax-slug.ts` 算出项目标识，启动脚本把它打印为 `SLUG`。经验命令用同一算法取标识，再读 `projects/<目录名>/learnings.jsonl`。`projectDir` 用清理后的标识作目录名，为空或全是点时用 `unknown`。标识按下面的顺序推导：

1. `PARAX_PROJECT_SLUG` 清理后还有内容，就用清理后的值；为空则按下面的顺序推导。
2. 把当前目录绝对路径里的 `/` 换成 `_`，用作状态目录下 `slug-cache` 中的文件名。文件里有可用的标识就沿用。有两种记录要重新算：记的是当前目录名，而往上找到的项目最外层不是当前目录；记的是项目最外层的目录名，那里有 `.git` 但没有 origin，而当前目录往上另有带 origin 的仓库。
3. 从当前目录往上找最外层那个带 origin 的 Git 仓库。去掉地址末尾的 `.git`；结尾符合 `/owner/repo` 或 `:owner/repo` 时，把最后两段拼成 `owner-repo`，否则清理剩下的整串地址。清理后的结果为空、`.` 或 `..` 时继续下一步。
4. 没有得到可用的 origin 标识，就用项目最外层的目录名。项目最外层是当前目录往上，最外层那个带 `.git`、`.project.yaml`、`package.json`、`pyproject.toml`、`Cargo.toml`、`Gemfile` 或 `go.mod` 的目录；这些都没有时，取最外层那个带 `README`、`README.md`、`README.rst`、`LICENSE` 或 `LICENSE.md` 的目录。
5. 前面几步都没得到非空的标识（找不到项目最外层，或最外层的目录名清理后为空），就用当前目录名；当前目录名清理后也为空，就用 `unknown`。

所有来源的标识都只保留英文字母、数字、点、下划线和连字符。只要 `PARAX_PROJECT_SLUG` 的原值非空，这次就不写记录，包括清理后为空、转而推导标识的情况。原值为空或未设置时，算出的标识和当前目录的记录不同就更新；兜底的 `unknown` 不写入。记录写不进去时照常返回算出的标识。

运行时缺少 `bin` 目录时，脚本只打印一行 `PARAX_RUNTIME: unavailable`，注明缺失的路径，退出 0。会话按 interactive 处理，跳过升级提示、路由设置、Context Recovery 和 Prior Decisions；告诉用户如何修复或重装运行时，继续已授权且不依赖运行时的工作。

启动脚本打印 `ERROR:` 并退出时，报告标准输出和标准错误；会话按 interactive 处理，跳过升级和路由提示，继续已授权且不依赖缺失状态的工作。路由偏好读取失败时报告原错误，`ROUTING_DECLINED` 留空，本次跳过路由问题。

## Flow

```text
运行时缺少 bin ─▶ 只打印 PARAX_RUNTIME: unavailable 和路径，退出 0
  ─▶ 会话按 interactive，跳过升级提示、路由设置、Context Recovery 和 Prior Decisions；说明修复或重装办法，继续已授权的独立工作
parax-slug.ts 检查状态目录覆盖值：覆盖值为非绝对路径 ─▶ 打印错误，退出 1，不写缓存，余下启动命令停止
  ─▶ 模型原样报告标准输出和标准错误，会话按 interactive，跳过升级和路由提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作
parax-slug.ts 先取清理后的 PARAX_PROJECT_SLUG；为空时读当前目录的记录（两种记录重新算）
  ─▶ 还没有标识时，取最外层带 origin 仓库的地址，去掉末尾 .git；结尾符合 /owner/repo 或 :owner/repo 时拼成 owner-repo，否则清理剩下的整串地址
  ─▶ 未取得可用的 origin 标识（没有 origin，或结果为空、.、..）时，依次取项目最外层目录名、当前目录名，最后用 unknown
  ─▶ 仅当 PARAX_PROJECT_SLUG 原值为空或未设置、推导所得的非兜底标识与记录不同时更新记录
parax-slug.ts 其他失败 ─▶ 打印 ERROR，退出 1，余下启动命令停止 ─▶ 模型原样报告标准输出和标准错误，会话按 interactive，跳过升级和路由提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作
打印 SLUG、REPO_ROOT
parax-routing-write.ts status --host <宿主> --project-root <仓库最上层目录>
  先查当前宿主的全局说明文件，找到路由就结束；否则继续查项目最上层目录的同名文件
  文件不存在按缺席处理；遇到的读取错误如实报告，另一个来源可用时仍保留有效结果
  ├─ 退出 0 ─▶ HAS_ROUTING=yes
  ├─ 退出 3 ─▶ HAS_ROUTING=no
  └─ 退出 1 ─▶ HAS_ROUTING=error
  ROUTING_STATUS 打印命令输出；返回的 global、project 只包含实际完成检查的来源
ROUTING_DECLINED 读配置 routing_declined
  ├─ 成功 ─▶ 打印实际 true 或 false
  └─ 失败 ─▶ 保留错误，值留空，本次跳过路由问题，继续独立工作
BRANCH 读当前分支，读不到为 unknown
SESSION_KIND 采用 parax-session-kind.ts 的输出；命令失败时用 interactive
parax-upgrade-check.ts 原样输出升级状态，后台检查失败时静默略过
parax-learning.ts stats 读本项目经验
  ├─ 失败 ─▶ 保留标准错误，跳过计数和搜索，继续工作
  └─ 成功 ─▶ 打印 LEARNINGS: <rawCount>
       └─ 超过 5 条 ─▶ parax-learning.ts search --limit 3，成功时将结果打印为一整行
            └─ 搜索失败 ─▶ 保留标准错误，不列搜索结果，继续工作
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常运行 | 退出 0，逐行打印各值 | 生成的 Bash 块 | `test/preamble-bash-execution.test.ts`：正常退出；各 Skill 用同一段脚本 |
| 运行时缺失 | 只打印缺失状态及路径，退出 0；会话按 interactive，跳过升级提示、路由设置、Context Recovery 和 Prior Decisions，说明修复或重装办法，继续已授权的独立工作 | 同上 | `test/preamble-bash-execution.test.ts`：缺运行时打印降级状态、退出 0、不打印其他状态值；`test/gen-preamble-bash.test.ts`：生成文字写明降级后的默认值并继续 |
| 状态目录覆盖值为非绝对路径 | 推导项目标识前报错并停止余下启动命令；原样报告输出和错误，会话按 interactive，跳过升级和路由提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作 | `parax-slug.ts` 命令入口和生成的失败说明 | `test/slug.test.ts`、`test/preamble-bash-execution.test.ts`：命令失败，未创建相对状态目录，也不回退写入默认目录；`test/gen-preamble-bash.test.ts`：生成说明保留默认值、依赖步骤停止和独立工作继续 |
| 启动打印的 `SLUG` | 非空，只含英文字母、数字、点、下划线和连字符 | `parax-slug.ts` 和生成的 Bash 块 | `test/preamble-bash-execution.test.ts` 检查打印值非空且符合这个字符范围 |
| `PARAX_PROJECT_SLUG` 原值非空 | 清理后有内容就采用，清理后为空就继续推导；两种情况都不写记录 | `deriveSlug` | `test/slug.test.ts` 核对清理后非空的覆盖值优先且不写记录；另用清理后为空的覆盖值，核对返回推导的标识且未写入缓存 |
| 当前目录有记录 | 沿用记录 | 同上 | `test/slug.test.ts`：先用过、后加 origin 的仓库保持原标识 |
| 记录是当前目录名，项目最外层不是当前目录 | 重新算并更新记录 | 同上 | `test/slug.test.ts`：子目录留下的记录改成项目最外层的标识 |
| 记录是项目最外层的目录名，那里有 `.git` 没有 origin，往上另有带 origin 的仓库 | 重新算并更新记录 | 同上 | `test/slug.test.ts`：上层空 `.git` 留下的记录改成 owner-repo；只带 `package.json` 的最外层的记录保留 |
| 有带 origin 的仓库 | 处理最外层那个仓库的地址：去掉末尾 `.git`；结尾符合 `/owner/repo` 或 `:owner/repo` 时拼成 `owner-repo`，否则清理整串。结果为空、`.` 或 `..` 时继续推导 | `deriveSlug` | `test/slug.test.ts`：HTTPS、SSH、worktree、嵌套仓库和无可用标识的 origin；另用相对地址 `acme/widgets.git` 核对返回值和缓存均为 `acmewidgets` |
| 未取得可用的 origin 标识，找得到项目最外层 | 最外层的目录名；`.git` 这类标记优先于 README、LICENSE | 同上 | `test/slug.test.ts`：从子目录启动、两档标记 |
| 前面都没得到非空的标识 | 当前目录名 | 同上 | `test/slug.test.ts`：没有任何标记、最外层目录名清理后为空时用当前目录名 |
| 当前目录名清理后也为空 | 用 `unknown`，不写进记录 | 同上 | `test/slug.test.ts`：目录名全是不允许的字符时用 unknown，且不写记录 |
| 经验命令取项目目录 | 先取项目标识，再由 `projectDir` 确定状态目录下的 `projects/<目录名>`；清理后的标识为空或全是点时，目录名为 `unknown` | `deriveSlug`、`projectDir` | `test/slug.test.ts` 检查普通标识和全点标识对应的项目目录；启动打印值由上面的 `SLUG` 用例验证 |
| 其他项目标识取得失败 | 打印 ERROR，退出 1，余下启动命令停止；模型原样报告标准输出和标准错误，会话按 interactive，跳过升级和路由提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作 | 生成的 Bash 块和失败说明 | `test/preamble-bash-execution.test.ts`：启动块取不到项目标识就停；`test/gen-preamble-bash.test.ts`：生成说明限定停止范围，保留独立工作继续 |
| 路由检查退出 0、3、1 | yes、no、error：找到路由即 yes；两处正常缺席为 no；未找到且存在读取失败为 error；有效结果保留已遇到的错误说明 | `parax-routing-write.ts status` | `test/routing-probe.test.ts`：两个宿主的全局、项目、都有、都没有、改过的一节和读不了几种情况 |
| 会话类型 | 采用命令返回的 spawned 或 interactive；命令失败时用 interactive | `parax-session-kind.ts` 和启动脚本 | `test/preamble-bash-execution.test.ts`：只打印两种会话类型之一 |
| 路由偏好读取失败 | 保留错误，`ROUTING_DECLINED` 留空，跳过本次路由问题 | `parax-config.ts get routing_declined` | `test/gen-preamble-bash.test.ts`：用损坏的配置执行偏好片段，标准错误非空，`ROUTING_DECLINED` 的值为空，片段之后仍输出 `AFTER_PREFERENCES` |
| 正常读取路由偏好 | 采用实际值 | 同上 | `test/preamble-bash-execution.test.ts`：正常布尔偏好打印 true 或 false |
| 仓库最上层目录和分支 | 打印真实值 | `git` | `test/preamble-bash-execution.test.ts`：打印真实的仓库最上层目录和分支名 |
| 项目经验 | 打印历史记录条数（rawCount）；超过 5 条列出搜索结果中的前 3 条；统计失败打印原因、不当作 0 条、不再搜索；搜索失败打印原因、不列部分结果；都不中断启动 | `parax-learning.ts stats`、`search --limit 3` | `test/preamble-bash-execution.test.ts`：0 条时不搜索；6 条时，搜索替身收到的参数紧跟在计数后输出；另核对统计和搜索失败的原因 |
| 升级检查 | 有输出才打印；检查失败时不报告新版本 | `parax-upgrade-check.ts` | `test/preamble-bash-execution.test.ts`：版本相同时启动块不提示升级；`test/upgrade-check.test.ts`：查询失败时不输出新版本提示，缓存记为 `CHECK_FAILED` |
| 正式项目目录 | 启动脚本不创建正式项目目录，交给 TypeScript 写入器在写入产物时创建 | TypeScript 写入器 | `test/preamble-bash-execution.test.ts`：启动后正式项目目录仍未创建 |
| Codex 宿主 | 路由检查用 `--host codex`，命令路径用传入的命令目录 | `genPreambleBash`（`:16`） | `test/gen-preamble-bash.test.ts`：按宿主传 --host |

## Dependencies

`bin/parax-slug.ts`（项目标识算法，各命令共用）、`bin/parax-routing-write.ts status`（0 已写入、3 没有、1 出错）、`bin/parax-config.ts get`、`bin/parax-session-kind.ts`、`bin/parax-upgrade-check.ts`、`bin/parax-learning.ts stats` 和 `search --limit`。

## Tests

本工具的直接测试是 `test/gen-preamble-bash.test.ts` 和 `test/preamble-bash-execution.test.ts`。`test/slug.test.ts` 验证项目标识命令自身的行为。
