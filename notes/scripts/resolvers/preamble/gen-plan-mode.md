# gen-plan-mode

`scripts/resolvers/preamble/gen-plan-mode.ts`

## Purpose

生成两节计划模式规则，一级、二级前言都有：

- Plan Mode Safe Operations：计划模式下因为能帮助形成计划而允许的操作，即 ParaX 的浏览器命令（`parax-browser.ts`）和设计命令（`parax-design.ts`）、`codex exec`/`codex review`、写 ParaX 状态目录（`${PARAX_STATE_ROOT:-$HOME/.parax}/`）、写计划文件、用 `open` 打开生成的产物。
- Skill Invocation During Plan Mode：计划模式下用户调用 Skill 时，Skill 优先，按文件里的顺序执行；Skill 发起的每一次提问都是在计划模式里执行流程，不算违反计划模式，无论用哪种提问工具，提问都满足计划模式对结束当前回合的要求；Skill 自己写明可以自行决定的问题，符合条件时可以不问；遇到 STOP 就停，不继续、不调用 ExitPlanMode；标了 “PLAN MODE EXCEPTION — ALWAYS RUN” 的命令照常执行；只有流程走完、用户要求取消 Skill 或要求离开计划模式时才调用 ExitPlanMode。

两个等级的上述规则相同，提问不可用或失败时，按[提问格式的 Flow](gen-ask-user-format.md#flow)处理。一级前言没有提问格式一节，在本节展开失败处理；二级前言引用已有的提问格式一节。两级均使用处理结果继续或等待，文字版提问同样满足结束当前回合的要求。

## Flow

```text
一级、二级前言依次生成两节规则：
1. Plan Mode Safe Operations：计划模式下允许正文所列的六类操作，无需先调用 Skill
2. Skill Invocation During Plan Mode：用户在计划模式下调用 Skill 时，Skill 优先，按文件顺序执行
   ├─ Skill 发起提问 ─▶ 照常问，满足计划模式对结束当前回合的要求
   ├─ Skill 写明可以自行决定，且条件成立 ─▶ 可以不问
   ├─ 遇到 STOP ─▶ 立即停在这里，不继续、不调用 ExitPlanMode
   ├─ 遇到标有 PLAN MODE EXCEPTION — ALWAYS RUN 的命令 ─▶ 照常执行该命令
   └─ 流程走完、用户要求取消 Skill 或要求离开计划模式 ─▶ 调用 ExitPlanMode
提问不可用或失败（规则见上文链接的提问格式 Flow）
 ├─ 等级 1 ─▶ 在本节展开失败处理
 └─ 等级 2 ─▶ 引用已有的提问格式一节
两级均按处理结果继续或等待；文字版提问同样满足结束当前回合的要求
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 在本节展开[提问格式 Flow](gen-ask-user-format.md#flow)的失败处理，按结果继续或等待；文字版提问满足结束当前回合的要求 | `genPlanMode(1)` | `test/gen-plan-mode.test.ts`：一级展开失败处理 |
| 二级前言 | 引用已有的提问格式一节，按[其 Flow](gen-ask-user-format.md#flow)的处理结果继续或等待；文字版提问满足结束当前回合的要求 | `genPlanMode(2)` | `test/gen-plan-mode.test.ts`：二级指向提问格式的失败处理 |
| 允许的操作 | 列出上述六类，状态目录写成 `${PARAX_STATE_ROOT:-$HOME/.parax}/` | 同上 | `test/gen-plan-mode.test.ts`：允许操作的列表 |
| Skill 在计划模式下被调用 | Skill 优先；STOP 就停；例外命令照跑 | 同上 | `test/gen-plan-mode.test.ts`：Skill 优先和 STOP |
| Skill 发起提问 | 照常问，不算违反计划模式，满足结束当前回合的要求 | 同上，两个等级相同 | `test/gen-plan-mode.test.ts`：两级都有这条 |
| Skill 写明可以自行决定的问题 | 按 Skill 写的条件处理，符合条件时可以不问 | 同上 | `test/gen-plan-mode.test.ts`：符合条件的问题可以不问 |
| 退出计划模式 | 流程走完、用户取消 Skill 或要求离开计划模式时调用 ExitPlanMode | 同上 | `test/gen-plan-mode.test.ts`：三种退出时机 |

## Dependencies

启动脚本打印的 `SESSION_KIND`；[提问格式 Flow](gen-ask-user-format.md#flow)定义的失败处理。

## Tests

`test/gen-plan-mode.test.ts`。
