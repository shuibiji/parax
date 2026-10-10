# gen-first-run-guidance

`scripts/resolvers/preamble/gen-first-run-guidance.ts`

## Purpose

生成 “First-run guidance (one-time)” 一节，一级、二级前言都有。第一次在这台机器上用 ParaX 时，按项目情况给一句提示；之后再给一次完整流程的提示。提示都用用户当前的语言；Skill 名、命令、状态值和流程顺序保持原样。

## Flow

```text
ACTIVATED=no 且 FIRST_TASK 非空、不是 nongit
 ─▶ 按 FIRST_TASK 给一句提示，然后继续用户要做的事，不打断：
      greenfield ─▶ 仓库是新的，建议 /parax-plan
      code_node/code_python/code_rust/code_go/code_ruby/code_ios ─▶ 已有代码，规划用 /parax-plan，有问题用 /parax-review
      branch_ahead ─▶ 分支有没发布的工作，建议 /parax-review
      dirty_default ─▶ 有未提交的改动，提交前建议 /parax-review
      clean_default ─▶ 可选 /parax-plan、/parax-review、/parax-learn
 ─▶ touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.activated"（失败也不报错）
ACTIVATED=no 但 FIRST_TASK 为空或 nongit ─▶ 什么都不说，只写 .activated 标记
ACTIVATED=yes 且 FIRST_LOOP_SHOWN=no
 ─▶ 说明一次：走完一个完整循环最有用，给出 plan → autoplan → implement → review → ship
     和对应的 Skill 名；Autoplan 已包含 Plan Case Review，然后继续当前任务
 ─▶ touch "${PARAX_STATE_ROOT:-$HOME/.parax}/.first-loop-tip-shown"
两个都是 yes ─▶ 跳过这一节
```

Skill 调用写法在构建时按宿主改写：Claude 是 `/parax:<名字>`，Codex 是 `$parax-<名字>`。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 第一次用且有项目类型 | 按类型给一句提示，写激活标记，继续任务 | `genFirstRunGuidance`（`:13`） | `test/gen-first-run-guidance.test.ts`：五类项目各自的建议 |
| 第一次用但没有项目类型或不是 Git 仓库 | 不提示，只写激活标记 | 同上 | `test/gen-first-run-guidance.test.ts`：没有类型时只写标记 |
| 激活过但没显示过完整流程 | 显示一次完整流程，写标记 | 同上 | `test/gen-first-run-guidance.test.ts`：完整流程的顺序和标记；`test/preamble-assembly.test.ts`：推荐流程不在 Autoplan 之后重复安排 Case |
| 都显示过 | 跳过 | 同上 | `test/gen-first-run-guidance.test.ts`：都显示过时跳过 |
| 标记文件位置 | 状态根目录 | 同上 | `test/gen-first-run-guidance.test.ts`：标记跟随状态根目录 |

## Dependencies

启动脚本打印的 `ACTIVATED`、`FIRST_LOOP_SHOWN`、`FIRST_TASK`。

## Tests

`test/gen-first-run-guidance.test.ts`。
