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
| `EXPLAIN_LEVEL`、`EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET` | 回答详略、`.explain-prompted` 标记是否存在、是否明确设置过详略 | 写作风格、回答详略 |
| `QUESTION_TUNING` | 是否打开提问偏好 | 提问偏好 |
| `BRANCH` | 当前分支 | 提问格式、Plan 选择 |
| `SESSION_KIND` | 会话类型：interactive、spawned | 计划模式、提问格式、升级提醒、路由提议、回答详略、经验读取 |
| `ACTIVATED`、`FIRST_LOOP_SHOWN`、`FIRST_TASK` | 本次写入前 `.activated` 和 `.first-loop-tip-shown` 是否存在，以及首次项目探测的结果 | 首次使用提示 |
| `JUST_UPGRADED`、`UPGRADE_AVAILABLE` 行 | 刚升级、有新版本；两种状态可在同次启动中按这个顺序各输出一行 | 升级提醒 |
| `LEARNINGS` | 本项目经验账本中除去空行和纯空白行后的行数（`stats` 的 `rawCount`）；超过 5 行才调用 `search --limit 3`，原样打印返回的结果，最多 3 项；统计或搜索失败时打印错误原因 | 各 Skill 开始工作时参考；正式使用经验按 [Prior Learnings](../gen-prior-learnings.md) |

启动时，`parax-slug.ts` 在推导项目标识前检查 `PARAX_STATE_ROOT`：设置了覆盖值时必须是绝对路径，否则报告错误并退出，后续启动命令不再执行，缓存和首次提示标记都不写入。未设置时使用 `$HOME/.parax`。

`parax-slug.ts` 算出项目标识，启动脚本把它打印为 `SLUG`。经验命令用同一算法取标识，再读 `projects/<目录名>/learnings.jsonl`。`projectDir` 用清理后的标识作目录名，为空或全是点时用 `unknown`。标识按下面的顺序推导：

1. `PARAX_PROJECT_SLUG` 清理后还有内容，就用清理后的值；为空则按下面的顺序推导。
2. 把当前目录绝对路径里的 `/` 换成 `_`，用作状态目录下 `slug-cache` 中的文件名。文件里有可用的标识就沿用。有两种记录要重新算：记的是当前目录名，而往上找到的项目最外层不是当前目录；记的是项目最外层的目录名，那里有 `.git` 但没有 origin，而当前目录往上另有带 origin 的仓库。
3. 从当前目录往上找最外层那个带 origin 的 Git 仓库。去掉地址末尾的 `.git`；结尾符合 `/owner/repo` 或 `:owner/repo` 时，把最后两段拼成 `owner-repo`，否则清理剩下的整串地址。清理后的结果为空、`.` 或 `..` 时继续下一步。
4. 没有得到可用的 origin 标识，就用项目最外层的目录名。项目最外层是当前目录往上，最外层那个带 `.git`、`.project.yaml`、`package.json`、`pyproject.toml`、`Cargo.toml`、`Gemfile` 或 `go.mod` 的目录；这些都没有时，取最外层那个带 `README`、`README.md`、`README.rst`、`LICENSE` 或 `LICENSE.md` 的目录。
5. 前面几步都没得到非空的标识（找不到项目最外层，或最外层的目录名清理后为空），就用当前目录名；当前目录名清理后也为空，就用 `unknown`。

所有来源的标识都只保留英文字母、数字、点、下划线和连字符。只要 `PARAX_PROJECT_SLUG` 的原值非空，这次就不写记录，包括清理后为空、转而推导标识的情况。原值为空或未设置时，算出的标识和当前目录的记录不同就更新；兜底的 `unknown` 不写入。记录写不进去时照常返回算出的标识。

运行时目录里没有 bin 目录时，启动脚本打印 `PARAX_RUNTIME: unavailable` 和修复办法，不再执行后面的命令，退出码为 0；模型按安全默认值继续用户的任务：会话类型当 interactive，一次性提示都不出（标记文件没写，等下次正常运行再提示），并告诉用户重新安装或修复 ParaX 运行时。启动脚本打印 ERROR 并退出时，模型原样报告标准输出和标准错误，保持余下启动命令停止，会话类型按 interactive 处理，跳过一次性提示；依赖不可用的 ParaX 状态或本次未取得的启动值的步骤停止，已授权且能独立完成的用户工作继续。读取路由或详略配置失败时报告标准错误。`ROUTING_DECLINED`、`EXPLAIN_LEVEL_SET` 哪一项没读到，就留空并跳过对应的问题。`EXPLAIN_LEVEL` 读取失败用 `default`，`QUESTION_TUNING` 读取失败静默用 `false`；独立工作继续。

三个标记文件放在状态目录 `${PARAX_STATE_ROOT:-$HOME/.parax}` 下：`.explain-prompted`、`.activated`、`.first-loop-tip-shown`。后两个是只展示的首次提示用的，由本脚本按启动前读到的状态写好（第一次运行不论有没有项目提示都写 `.activated`）；`.explain-prompted` 是要提问的，由回答详略一节在用户完成选择、或确认用户已经用命令设置过之后写。

## Flow

```text
运行时目录里没有 bin 目录 ─▶ 打印 PARAX_RUNTIME: unavailable，退出 0 ─▶ 模型按安全默认值继续用户的任务，并告诉用户怎么修
parax-slug.ts 检查状态目录覆盖值：覆盖值为非绝对路径 ─▶ 打印错误，退出 1，不写缓存或首次提示标记，余下启动命令停止
  ─▶ 模型原样报告标准输出和标准错误，会话按 interactive，跳过一次性提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作
parax-slug.ts 先取清理后的 PARAX_PROJECT_SLUG；为空时读当前目录的记录（两种记录重新算）
  ─▶ 还没有标识时，取最外层带 origin 仓库的地址，去掉末尾 .git；结尾符合 /owner/repo 或 :owner/repo 时拼成 owner-repo，否则清理剩下的整串地址
  ─▶ 未取得可用的 origin 标识（没有 origin，或结果为空、.、..）时，依次取项目最外层目录名、当前目录名，最后用 unknown
  ─▶ 仅当 PARAX_PROJECT_SLUG 原值为空或未设置、推导所得的非兜底标识与记录不同时更新记录
parax-slug.ts 其他失败或返回空 ─▶ 打印 ERROR，退出 1，余下启动命令停止 ─▶ 模型原样报告标准输出和标准错误，会话按 interactive，跳过一次性提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作
打印 SLUG、REPO_ROOT
parax-routing-write.ts status --host <宿主> --project-root <仓库最上层目录>
  先查当前宿主的全局说明文件，找到路由就结束；否则继续查项目最上层目录的同名文件
  文件不存在按缺席处理；遇到的读取错误如实报告，另一个来源可用时仍保留有效结果
  ├─ 退出 0 ─▶ HAS_ROUTING=yes
  ├─ 退出 3 ─▶ HAS_ROUTING=no
  └─ 其他 ─▶ HAS_ROUTING=error
  ROUTING_STATUS 打印命令输出；返回的 global、project 只包含实际完成检查的来源
ROUTING_DECLINED 读配置 routing_declined
  ├─ 成功 ─▶ 打印实际 true 或 false
  └─ 失败 ─▶ 保留错误，值留空，本次跳过路由问题
EXPLAIN_LEVEL 读配置
  ├─ 成功 ─▶ 采用 default 或 terse，再读 is-set explain_level，成功打印实际 true 或 false；失败保留错误，EXPLAIN_LEVEL_SET 留空
  └─ 失败 ─▶ 保留错误，回答详略沿用 default，EXPLAIN_LEVEL_SET 留空
EXPLAIN_PROMPTED 看标记文件是否存在；EXPLAIN_LEVEL_SET 未取得时本次跳过详略问题，不写提问标记
以上偏好失败后继续独立工作
QUESTION_TUNING 读配置，读不到为 false
BRANCH 读当前分支，读不到为 unknown
SESSION_KIND 读 parax-session-kind.ts（环境变量 PARAX_SESSION_KIND 是 spawned 时输出 spawned，其余输出 interactive），不是两种之一就当 interactive
ACTIVATED、FIRST_LOOP_SHOWN 看标记文件（打印这两个读到的值）
没激活过 ─▶ 运行首次项目探测，结果写进 FIRST_TASK（探测失败或没识别出来就为空，继续往下）；否则为空
写首次提示的标记（两条只走一条；状态目录不存在时先建；建目录或写标记失败都不中断）：
  ├─ 没激活过 ─▶ 写 .activated
  └─ 已有 .activated 且没有 .first-loop-tip-shown ─▶ 写 .first-loop-tip-shown
parax-upgrade-check.ts 有输出 ─▶ 原样打印
parax-learning.ts stats 读本项目经验
  ├─ 失败 ─▶ 打印 LEARNINGS: error 和原因，不当作 0 条，不再搜索，继续往下
  └─ 成功 ─▶ 打印 LEARNINGS: <rawCount>
       └─ 超过 5 条 ─▶ parax-learning.ts search --limit 3，列出搜索结果中的前 3 条
            └─ 搜索失败 ─▶ 打印错误原因，不列部分结果，继续往下
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常运行 | 退出 0，逐行打印各值 | 生成的 Bash 块 | `test/preamble-bash-execution.test.ts`：正常退出；各 Skill 用同一段脚本 |
| 运行时缺失 | 打印 PARAX_RUNTIME: unavailable 和修复办法，后面的命令不执行，退出 0；模型按安全默认值继续用户的任务，并告诉用户怎么修 | 同上 | `test/preamble-bash-execution.test.ts`：缺运行时打印降级状态、退出 0、不打印其他状态值；`test/gen-preamble-bash.test.ts`：生成文字写明降级后的默认值并继续 |
| 状态目录覆盖值为非绝对路径 | 推导项目标识前报错并停止余下启动命令；原样报告输出和错误，会话按 interactive，跳过一次性提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作 | `parax-slug.ts` 命令入口和生成的失败说明 | `test/slug.test.ts`、`test/preamble-bash-execution.test.ts`：命令失败，未创建相对状态目录，也不回退写入默认目录；`test/gen-preamble-bash.test.ts`：生成说明保留默认值、依赖步骤停止和独立工作继续 |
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
| 其他项目标识取得失败或返回空 | 打印 ERROR，退出 1，余下启动命令停止；模型原样报告标准输出和标准错误，会话按 interactive，跳过一次性提示；停止依赖不可用的 ParaX 状态或未取得启动值的步骤，继续已授权独立工作 | 生成的 Bash 块和失败说明 | `test/preamble-bash-execution.test.ts`：启动块取不到项目标识就停；`test/gen-preamble-bash.test.ts`：生成说明限定停止范围，保留独立工作继续 |
| 路由检查退出 0、3、其他 | yes、no、error：找到路由即 yes；两处正常缺席为 no；未找到且存在读取失败为 error；有效结果保留已遇到的错误说明 | `parax-routing-write.ts status` | `test/routing-probe.test.ts`：两个宿主的全局、项目、都有、都没有、改过的一节和读不了几种情况 |
| 会话类型不认识 | 当 interactive | `parax-session-kind.ts` | `test/preamble-bash-execution.test.ts`：只打印两种会话类型之一 |
| 路由或详略偏好读取失败 | 保留错误；`ROUTING_DECLINED` 或 `EXPLAIN_LEVEL_SET` 没读到时留空，跳过对应问题。详略值读取失败用 `default` | `parax-config.ts get` 和 `is-set` | `test/gen-preamble-bash.test.ts`：用损坏的配置执行偏好片段，标准错误非空，`ROUTING_DECLINED` 和 `EXPLAIN_LEVEL_SET` 两行的值为空，`EXPLAIN_LEVEL` 为 `default`，片段之后仍输出 `AFTER_PREFERENCES` |
| 正常偏好读取 | 采用实际值，首次未设置时仍可询问 | 同上 | `test/preamble-bash-execution.test.ts`：正常布尔偏好打印 true 或 false |
| 提问偏好读取失败 | QUESTION_TUNING 使用 false，继续启动 | `parax-config.ts get question_tuning` | 生成 Bash 中的既有默认处理 |
| 标记文件 | 存在打印 yes，否则 no | `[ -f ... ]` | `test/preamble-bash-execution.test.ts`：标记状态只打印 yes 或 no |
| 详略配置未取得或值不合法 | 回答详略用 default，明确设置状态未取得时跳过可选问题 | `parax-config.ts` 和生成 Bash | `test/gen-preamble-bash.test.ts`、`test/preamble-bash-execution.test.ts`：正常值与读取失败分别处理 |
| 仓库最上层目录和分支 | 打印真实值 | `git` | `test/preamble-bash-execution.test.ts`：打印真实的仓库最上层目录和分支名 |
| 项目经验 | 打印历史记录条数（rawCount）；超过 5 条列出搜索结果中的前 3 条；统计失败打印原因、不当作 0 条、不再搜索；搜索失败打印原因、不列部分结果；都不中断启动 | `parax-learning.ts stats`、`search --limit 3` | `test/preamble-bash-execution.test.ts`：0 条时不搜索；6 条时，搜索替身收到的参数紧跟在计数后输出；另核对统计和搜索失败的原因 |
| 首次项目探测 | 只在没激活过时运行；探测失败或没识别出来时 FIRST_TASK 为空，继续启动 | `parax-first-task-detect.ts` | `test/preamble-assembly.test.ts`：首次探测只在首次激活时运行；`test/preamble-bash-execution.test.ts`：探测失败时 FIRST_TASK 为空且照常写标记 |
| 首次提示的标记 | 没有 `.activated` 就写 `.activated`；已有 `.activated` 且没有 `.first-loop-tip-shown` 时才写后者。先打印旧值，再按需建目录和写标记；失败仍继续 | 生成的 Bash 块 | `test/preamble-bash-execution.test.ts`：连续三次启动，核对标记文件的写入及下次启动读到的值 |
| 升级检查 | 有输出才打印；检查失败时不报告新版本 | `parax-upgrade-check.ts` | `test/preamble-bash-execution.test.ts`：版本相同时启动块不提示升级；`test/upgrade-check.test.ts`：查询失败时不输出新版本提示，缓存记为 `CHECK_FAILED` |
| 状态目录 | 标记文件放在 `${PARAX_STATE_ROOT:-$HOME/.parax}` 下；写标记前状态目录不存在就建，不建项目目录 | 生成的 Bash 块 | `test/gen-preamble-bash.test.ts`：标记文件跟随状态目录；`test/preamble-bash-execution.test.ts`：正式项目目录由 TypeScript 写入器创建 |
| Codex 宿主 | 路由检查用 `--host codex`，命令路径用传入的命令目录 | `genPreambleBash`（`:16`） | `test/gen-preamble-bash.test.ts`：按宿主传 --host |

## Dependencies

`bin/parax-slug.ts`（项目标识算法，各命令共用）、`bin/parax-routing-write.ts status`（0 已写入、3 没有、其他出错）、`bin/parax-config.ts get` 和 `is-set`、`bin/parax-session-kind.ts`、`bin/parax-first-task-detect.ts`、`bin/parax-upgrade-check.ts`、`bin/parax-learning.ts stats` 和 `search --limit`。

## Tests

本工具的直接测试是 `test/gen-preamble-bash.test.ts` 和 `test/preamble-bash-execution.test.ts`。`test/slug.test.ts` 验证项目标识命令自身的行为。
