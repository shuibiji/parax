# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

`genPreamble(tier, runtimeRootVar, binDir, skillName, model?, hostName?)` 按固定顺序拼出公共前言。[占位注册](index.md#flow)先检查等级，再传入模板实际所属的入口名。`browse` 是首个使用一级前言的正式入口，其余 20 个带前言的入口使用二级。

两级共用[启动](preamble/gen-preamble-bash.md#flow)、[计划模式](preamble/gen-plan-mode.md#flow)、[升级提醒](preamble/gen-upgrade-check.md#flow)和[路由提议](preamble/gen-routing-injection.md#flow)。二级先给[宿主提问格式](preamble/gen-ask-user-format.md#flow)，再给模型和语气规则。[恢复](preamble/gen-context-recovery.md#flow)和[长会话说明](preamble/gen-context-health.md#flow)使用入口名，[完整度](preamble/gen-completeness.md#flow)使用通用正文。两级按实际等级和入口名生成[完成状态](preamble/gen-completion-status.md#flow)。

## Flow

```text
一级前言（tier1），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）
  ─▶ 简短完成状态

二级前言（tier2），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 当前宿主的提问格式 ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）
  ─▶ 中断恢复 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 长会话健康
  ─▶ 先查证据 ─▶ 收尾三节，最后是 Plan Status Footer

直接调用 genPreamble：等级是 2 用二级，否则用一级；按选定的等级拼接，空段丢掉，相邻段之间留一行空白
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级及直接调用时的回退 | 按一级顺序拼各段；直接调用 `genPreamble` 时，传入 2 以外的数值都用一级 | `genPreamble` | `test/preamble-assembly.test.ts`：核对一级顺序，直接传 3 与传 1 的完整前言相同 |
| 二级 | 按二级顺序拼各段，提问格式使用传入的宿主；模型补充段有内容时只出现一次，放在提问格式之后 | `genPreamble` | `test/preamble-assembly.test.ts`：二级各段顺序与流程图一致，有内容的模型补充段只出现一次且在提问格式之后 |
| 直接调用未传模型 | 省去模型补充段。正式构建省略 `--model` 时，[构建入口](../gen-skill-docs.md#purpose)会传入宿主默认模型 | `genModelOverlay` 未收到模型时返回空串 | `test/preamble-assembly.test.ts`：直接调用未传模型时没有补充段 |
| 某段返回空（如未传模型时的模型补充段） | 略过，相邻两段只隔一行空白 | `sections.filter(Boolean).join("\n\n")` | `test/preamble-assembly.test.ts`：两个等级都过滤空段 |
| 占位注册拒绝输入 | 不调用组装器 | [占位注册的 Flow](index.md#flow) | `test/preamble-assembly.test.ts`：非法等级报错 |
| 计划模式规则的位置 | 紧跟启动脚本，在启动提示之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、启动提示之前 |
| 启动提示的位置 | 在计划模式之后，依次放入升级提醒和路由提议 | 两级的顺序 | `test/preamble-assembly.test.ts`：两段启动提示的位置和顺序 |
| 先查证据和收尾三节的位置 | 一级只给简短完成状态；二级在先查证据后依次给出完成状态、经验回顾、Plan 页尾 | 两级的顺序 | `test/preamble-assembly.test.ts`：核对收尾三个标题的顺序和二级先查证据的位置 |

## Dependencies

`scripts/resolvers/preamble/` 下的 13 个生成器。

## Tests

`test/preamble-assembly.test.ts`。
