# gen-first-run-guidance

`scripts/resolvers/preamble/gen-first-run-guidance.ts`

## Purpose

生成 “First-run guidance (one-time)” 一节，一级、二级前言都有。按启动状态给一句项目建议或介绍完整流程，然后继续用户的任务。提示都用用户当前的语言；Skill 名、命令、状态值和流程顺序保持原样。

这两个提示只展示、不提问。`ACTIVATED` 和 `FIRST_LOOP_SHOWN` 表示启动时当前状态目录里有没有对应的标记文件。[启动脚本](gen-preamble-bash.md#flow)先打印这两个值，再按需尝试写标记。

## Flow

```text
ACTIVATED=no 且 FIRST_TASK 非空、不是 nongit
 ─▶ 按 FIRST_TASK 给一句提示，然后继续用户要做的事，不打断：
      greenfield ─▶ 仓库是新的，建议先用 /parax-plan 梳理
      code_node/code_python/code_rust/code_go/code_ruby/code_ios ─▶ 已有代码，建议用 /parax-qa 看看能不能正常运行
      branch_ahead ─▶ 分支有没发布的工作，建议 /parax-review，再 /parax-ship
      dirty_default ─▶ 有未提交的改动，提交前建议 /parax-review
      clean_default ─▶ 可选 /parax-plan 或 /parax-qa
ACTIVATED=no 但 FIRST_TASK 为空或 nongit ─▶ 什么都不说
ACTIVATED=yes 且 FIRST_LOOP_SHOWN=no
 ─▶ 说明一次：按这套流程完整做一遍，最能看出 ParaX 的作用，给出 plan → autoplan → implement → review → ship
     和对应的 Skill 名；Autoplan 已包含 Plan Case Review，然后继续当前任务
ACTIVATED=yes 且 FIRST_LOOP_SHOWN=yes ─▶ 跳过这一节
```

Skill 调用写法在构建时按宿主改写：Claude 是 `/parax:<名字>`，Codex 是 `$parax-<名字>`。

## Branches

`genFirstRunGuidance` 在构建时生成整节文字。运行时，模型根据启动脚本打印的状态和项目分类决定展示哪条提示，或跳过提示。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `ACTIVATED=no` 且有可用的项目类型 | 按类型给一句提示，继续任务 | 模型 | `test/gen-first-run-guidance.test.ts`：五类项目各自的建议 |
| `ACTIVATED=no`，`FIRST_TASK` 为空或 `nongit` | 不提示 | 同上 | `test/gen-first-run-guidance.test.ts`：没有类型时不提示 |
| `ACTIVATED=yes` 且 `FIRST_LOOP_SHOWN=no` | 介绍完整流程，继续任务 | 同上 | `test/gen-first-run-guidance.test.ts`：完整流程的触发条件和顺序；`test/preamble-assembly.test.ts`：推荐流程不在 Autoplan 之后重复安排 Case |
| 两个启动值均为 `yes` | 跳过 | 同上 | `test/gen-first-run-guidance.test.ts`：两个值均为 `yes` 时跳过 |
| 标记的写入 | 启动时按需尝试写入 | [启动脚本](gen-preamble-bash.md#flow) | `test/preamble-bash-execution.test.ts`：标记文件和下次启动打印的值 |

## Dependencies

启动脚本打印的两项标记状态 `ACTIVATED`、`FIRST_LOOP_SHOWN` 和项目分类 `FIRST_TASK`。

## Tests

`test/gen-first-run-guidance.test.ts`。
