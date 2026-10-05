# gen-plan-mode

`scripts/resolvers/preamble/gen-plan-mode.ts`

## Purpose

生成两节计划模式规则，一级、二级前言都有：

- Plan Mode Safe Operations：计划模式下允许的操作，即 Bash、Read、`codex exec`/`codex review`、写 ParaX 状态根目录（`${PARAX_STATE_ROOT:-$HOME/.parax}/`）、写计划文件、用 `open` 打开生成的产物。
- Skill Invocation During Plan Mode：计划模式下用户调用 Skill 时，Skill 优先，按文件里的顺序执行；第一次提问就是进入流程，不算违反计划模式；遇到 STOP 就停；标了 “PLAN MODE EXCEPTION — ALWAYS RUN” 的命令照常执行；只有流程走完或用户要求取消时才调用 ExitPlanMode。

两个等级只有“提问不可用或失败时怎么办”这一句不同。

## Flow

```text
等级 1 ─▶ 提问不可用或失败：spawned 选推荐的可撤回选项，不可撤回的报告给上级会话；
          headless 报告 BLOCKED；interactive 用文字列出同样的选项后停下
等级 2 ─▶ 提问（任何变体）满足计划模式的回合结束要求；不可用或失败时按提问格式一节的失败处理：
          headless 报 BLOCKED；interactive 用文字版问题（同样满足回合结束要求）
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 写入一级的失败处理 | `genPlanMode(1)`（`:13`） | `test/gen-plan-mode.test.ts`：一级写明三种会话的处理 |
| 二级前言 | 指向提问格式一节的失败处理 | `genPlanMode(2)` | `test/gen-plan-mode.test.ts`：二级指向提问格式的失败处理 |
| 允许的操作 | 列出上述六类，状态根目录写成 `${PARAX_STATE_ROOT:-$HOME/.parax}/` | 同上 | `test/gen-plan-mode.test.ts`：允许操作的列表 |
| Skill 在计划模式下被调用 | Skill 优先；STOP 就停；例外命令照跑；流程结束才退出计划模式 | 同上 | `test/gen-plan-mode.test.ts`：Skill 优先和退出时机 |

## Dependencies

无。

## Tests

`test/gen-plan-mode.test.ts`。
