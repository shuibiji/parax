# gen-preamble-bash

`scripts/resolvers/preamble/gen-preamble-bash.ts`

## Purpose

生成每个带前言的 Skill 最先执行的 Bash 块。它读取运行环境，逐行打印 `名字: 值`，后面各段前言按这些值决定做什么。一级、二级前言都有。宿主只影响路由检查用的 `--host`。

打印的值和读它的段：

| 值 | 含义 | 读它的段 |
|---|---|---|
| `SLUG` | 项目标识 | 项目标识、各 Skill |
| `REPO_ROOT` | 仓库根目录（不是 Git 仓库时是当前目录） | 各 Skill |
| `HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED` | 路由规则是否已写入、检查结果、用户是否拒绝过 | 路由提议 |
| `EXPLAIN_LEVEL`、`EXPLAIN_PROMPTED`、`EXPLAIN_LEVEL_SET` | 回答详略、是否问过、是否明确设置过 | 写作风格、回答详略 |
| `QUESTION_TUNING` | 是否打开提问偏好 | 提问偏好 |
| `BRANCH` | 当前分支 | 提问格式 |
| `SESSION_KIND` | 会话类型：interactive、spawned、headless | 提问格式、升级提醒、路由提议、回答详略、首次使用提示 |
| `ACTIVATED`、`FIRST_LOOP_SHOWN`、`FIRST_TASK` | 是否第一次用、完整流程提示是否显示过、首次项目类型 | 首次使用提示 |
| `JUST_UPGRADED` 或 `UPGRADE_AVAILABLE` 行 | 刚升级或有新版本 | 升级提醒 |
| `PARAX_PLAN_MODE` | 计划模式是否开启 | 计划模式 |

三个标记文件放在状态根目录 `${PARAX_STATE_ROOT:-$HOME/.parax}` 下：`.explain-prompted`、`.activated`、`.first-loop-tip-shown`。

## Flow

```text
运行时 bin 目录不存在 ─▶ 打印 ERROR，退出 1
parax-slug.ts 失败或返回空 ─▶ 打印 ERROR，退出 1
打印 SLUG、REPO_ROOT
parax-routing-write.ts status --host <宿主> --project-root <仓库根>
  ├─ 退出 0 ─▶ HAS_ROUTING=yes
  ├─ 退出 3 ─▶ HAS_ROUTING=no
  └─ 其他 ─▶ HAS_ROUTING=error
  ROUTING_STATUS 打印命令输出；ROUTING_DECLINED 读配置 routing_declined，读不到为 false
EXPLAIN_LEVEL 读配置，不是 default 或 terse 就用 default
EXPLAIN_PROMPTED 看标记文件是否存在；EXPLAIN_LEVEL_SET 读 is-set，不是 true 或 false 就当 false
QUESTION_TUNING 读配置，读不到为 false
BRANCH 读当前分支，读不到为 unknown
SESSION_KIND 读 parax-session-kind.ts，不是三种之一就当 interactive
ACTIVATED、FIRST_LOOP_SHOWN 看标记文件
没激活过且不是 headless ─▶ 运行首次项目探测，结果写进 FIRST_TASK；否则为空
parax-upgrade-check.ts 有输出 ─▶ 原样打印
设了 CLAUDE_PLAN_FILE 或 PARAX_PLAN_MODE_FORCE ─▶ PARAX_PLAN_MODE=active
已经是 PARAX_PLAN_MODE=active ─▶ 保持 active
其他 ─▶ inactive
```

计划模式的判断是尽力而为：只认这三个环境变量，读不到就当作未开启。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 正常运行 | 退出 0，逐行打印各值 | 生成的 Bash 块 | `test/preamble-bash-execution.test.ts`：正常退出；各 Skill 用同一段脚本 |
| 运行时缺失 | 打印 ERROR，退出 1 | 同上 | `test/preamble-bash-execution.test.ts`：缺运行时就停 |
| 项目标识 | 非空、能当文件名 | `parax-slug.ts` | `test/preamble-bash-execution.test.ts`：打印非空且能当文件名的 SLUG |
| 路由检查退出 0、3、其他 | yes、no、error | `parax-routing-write.ts status` | `test/routing-probe.test.ts`：两个宿主的路由检查 |
| 会话类型不认识 | 当 interactive | `parax-session-kind.ts` | `test/preamble-bash-execution.test.ts`：只打印三种会话类型之一 |
| 布尔配置读不出 | 当 false | `parax-config.ts` | `test/preamble-bash-execution.test.ts`：布尔偏好只打印 true 或 false |
| 标记文件 | 存在打印 yes，否则 no | `[ -f ... ]` | `test/preamble-bash-execution.test.ts`：标记状态只打印 yes 或 no |
| 详略配置不合法 | 当 default | 同上 | `test/preamble-bash-execution.test.ts`：只打印支持的 EXPLAIN_LEVEL |
| 仓库根和分支 | 打印真实值 | `git` | `test/preamble-bash-execution.test.ts`：打印真实的仓库根和分支名 |
| 首次项目探测 | 只在没激活过且不是 headless 时运行 | `parax-first-task-detect.ts` | `test/preamble-assembly.test.ts`：首次探测只在首次激活时运行 |
| 升级检查 | 有输出才打印；包身份不对或检查失败时不报告新版本 | `parax-upgrade-check.ts` | `test/preamble-bash-execution.test.ts`：不把无关的包报成新版本 |
| 计划模式 | 三种情况分别为 active、active、inactive | 环境变量 | `test/preamble-bash-execution.test.ts`：只打印支持的 PARAX_PLAN_MODE |
| 状态目录 | 标记文件放在 `${PARAX_STATE_ROOT:-$HOME/.parax}` 下，不建项目目录 | 生成的 Bash 块 | `test/gen-preamble-bash.test.ts`：标记文件跟随状态根目录；`test/preamble-bash-execution.test.ts`：正式项目目录由 TypeScript 写入器创建 |
| Codex 宿主 | 路由检查用 `--host codex`，命令路径用传入的命令目录 | `genPreambleBash`（`:16`） | `test/gen-preamble-bash.test.ts`：按宿主传 --host |

## Dependencies

`bin/parax-slug.ts`、`bin/parax-routing-write.ts status`（0 已写入、3 没有、其他出错）、`bin/parax-config.ts get` 和 `is-set`、`bin/parax-session-kind.ts`、`bin/parax-first-task-detect.ts`、`bin/parax-upgrade-check.ts`。

## Tests

`test/gen-preamble-bash.test.ts`、`test/preamble-bash-execution.test.ts`。
