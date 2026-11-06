# gen-plan-mode

`scripts/resolvers/preamble/gen-plan-mode.ts`

## Purpose

生成两节计划模式规则，一级、二级前言都有：

- Plan Mode Safe Operations：计划模式下因为能帮助形成计划而允许的操作，即 ParaX 的浏览器命令（`parax-browser.ts`）和设计命令（`parax-design.ts`）、`codex exec`/`codex review`、写 ParaX 状态目录（`${PARAX_STATE_ROOT:-$HOME/.parax}/`）、写计划文件、用 `open` 打开生成的产物。
- Skill Invocation During Plan Mode：计划模式下用户调用 Skill 时，Skill 优先，按文件里的顺序执行；Skill 发起的每一次提问都是在计划模式里执行流程，不算违反计划模式，无论用哪种提问工具，提问都满足计划模式对结束当前回合的要求；Skill 自己写明可以自行决定的问题，符合条件时可以不问；遇到 STOP 就停，不继续、不调用 ExitPlanMode；标了 “PLAN MODE EXCEPTION — ALWAYS RUN” 的命令照常执行；只有流程走完、用户要求取消 Skill 或要求离开计划模式时才调用 ExitPlanMode。

两个等级的上述规则相同，只有“提问不可用或失败时怎么办”这一句不同：二级前言有[提问格式](gen-ask-user-format.md)一节，直接按它的失败处理；一级前言没有那一节，这里写出同样的规则。

## Flow

```text
用户在计划模式下调用 Skill
 ─▶ Skill 优先，按文件顺序执行
 ─▶ Skill 发起的提问照常问，不算违反计划模式；提问满足结束当前回合的要求
 ─▶ Skill 写明可以自行决定的问题，按 Skill 写的条件处理，符合条件时可以不问
 ─▶ 遇到 STOP 就停，不继续、不调用 ExitPlanMode
 ─▶ 标了 PLAN MODE EXCEPTION — ALWAYS RUN 的命令照常执行
 ─▶ 流程走完、用户要求取消 Skill 或要求离开计划模式 ─▶ 调用 ExitPlanMode
提问不可用或失败
 ├─ 等级 2 ─▶ 按提问格式一节的失败处理（文字版同样满足结束当前回合的要求）
 └─ 等级 1（这里写出与提问格式相同的规则）：
      返回偏好自动作答结果 ─▶ 不算失败，按返回的选项继续，不重试、不改发文字版
      问题可能已经展示 ─▶ 保持等待，不重试，也不发文字版
      工具存在、调用报错且确认问题没展示 ─▶ 原样重试一次；得到答案就用；可能已展示就等待
      工具不存在，或重试后仍失败且没展示 ─▶ 按 SESSION_KIND：
        spawned ─▶ 选推荐项
        interactive ─▶ 发文字版问题，写明问题说明、推荐及理由、选项覆盖范围不同时给评分（只是做法不同时说明不评分）、
                       怎么回复；不可撤回或破坏性的确认要用户明确打出选择；
                       然后停下（同样满足结束当前回合的要求）
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级前言 | 写入一级的失败处理 | `genPlanMode(1)`（`:13`） | `test/gen-plan-mode.test.ts`：一级写明自动作答、待答保护、重试一次、两种会话的处理和文字版内容 |
| 二级前言 | 指向提问格式一节的失败处理 | `genPlanMode(2)` | `test/gen-plan-mode.test.ts`：二级指向提问格式的失败处理 |
| 允许的操作 | 列出上述六类，状态目录写成 `${PARAX_STATE_ROOT:-$HOME/.parax}/` | 同上 | `test/gen-plan-mode.test.ts`：允许操作的列表 |
| Skill 在计划模式下被调用 | Skill 优先；STOP 就停；例外命令照跑 | 同上 | `test/gen-plan-mode.test.ts`：Skill 优先和 STOP |
| Skill 发起提问 | 照常问，不算违反计划模式，满足结束当前回合的要求 | 同上，两个等级相同 | `test/gen-plan-mode.test.ts`：两级都有这条 |
| Skill 写明可以自行决定的问题 | 按 Skill 写的条件处理，符合条件时可以不问 | 同上 | `test/gen-plan-mode.test.ts`：符合条件的问题可以不问 |
| 退出计划模式 | 流程走完、用户取消 Skill 或要求离开计划模式时调用 ExitPlanMode | 同上 | `test/gen-plan-mode.test.ts`：三种退出时机 |
| 一级返回偏好自动作答结果 | 不算失败，按返回的选项继续 | `genPlanMode(1)` | `test/gen-plan-mode.test.ts`：自动作答不进入失败处理 |
| 一级提问失败且问题可能已展示 | 保持等待，不重试、不发文字版 | 同上 | `test/gen-plan-mode.test.ts`：待答保护在会话分流之前 |
| 一级工具报错且确认问题没展示 | 原样重试一次；得到答案就用，可能已展示就等待 | 同上 | `test/gen-plan-mode.test.ts`：只重试一次 |
| 一级工具缺席或重试后仍失败且未展示，SESSION_KIND 为 spawned | 选推荐项 | `genPlanMode(1)` | `test/gen-plan-mode.test.ts`：spawned 选择推荐项 |
| 一级 interactive 改用文字版 | 写明问题说明、推荐及理由、评分或不评分说明、怎么回复和破坏性确认要求，然后停下 | 同上 | `test/gen-plan-mode.test.ts`：文字版的这几项都在 |

## Dependencies

启动脚本打印的 `SESSION_KIND`；二级前言的[提问格式](gen-ask-user-format.md)失败处理。

## Tests

`test/gen-plan-mode.test.ts`。
