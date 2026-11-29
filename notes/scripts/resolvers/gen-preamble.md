# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

把公共前言的各段按固定顺序拼起来，供 `{{PREAMBLE}}` 使用；[占位注册](index.md#flow)的 `resolvePreamble` 校验后将等级、运行时目录、命令目录、模型和宿主传入。20 个 Skill 带前言，都用二级（等级表见 `scripts/gen-skill-docs.ts` 的 `SKILL_PREAMBLE_TIERS`），其中包括 plan-case-review。两级前言都包含 `Plan Status Footer` 的说明；哪些调用需要执行退出检查，见[完成状态](preamble/gen-completion-status.md#purpose)。

两级前言在计划模式和项目标识之后先给升级提醒，再给路由提议。二级将 `hostName` 传给[提问格式](preamble/gen-ask-user-format.md#flow)，按宿主说明如何提问，模型补充段有内容时排在它后面。两级最后都放入 `genCompletionStatus` 生成的三节，依次为 `Completion Status Protocol`、`Operational Self-Improvement`、`Plan Status Footer`。二级的 `Search Before Building` 紧挨在 `Completion Status Protocol` 之前，一级没有这段文字。

二级前言在中断恢复之后依次给出[做完整](preamble/gen-completeness.md#flow)、[重大歧义先问](preamble/gen-confusion-protocol.md#flow)、[长会话健康](preamble/gen-context-health.md#flow)三节。第一节按模型类别选用正文。

## Flow

```text
一级前言（tier1），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）
  ─▶ 收尾三节，最后是 Plan Status Footer

二级前言（tier2），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 路由提议
  ─▶ 当前宿主的提问格式 ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）
  ─▶ 中断恢复 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 长会话健康
  ─▶ 先查证据 ─▶ 收尾三节，最后是 Plan Status Footer

直接调用 genPreamble：等级是 2 用二级，否则用一级；按选定的等级拼接，空段丢掉
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级及直接调用时的回退 | 按一级顺序拼各段；直接调用 `genPreamble` 时，传入 2 以外的数值都用一级 | `genPreamble` | `test/preamble-assembly.test.ts`：核对一级顺序，直接传 3 与传 1 的完整前言相同 |
| 二级 | 按二级顺序拼各段，提问格式使用传入的宿主；模型补充段有内容时只出现一次，放在提问格式之后 | `genPreamble` | `test/preamble-assembly.test.ts`：二级各段顺序与流程图一致，有内容的模型补充段只出现一次且在提问格式之后 |
| 直接调用未传模型 | 省去模型补充段。正式构建省略 `--model` 时，[构建入口](../gen-skill-docs.md#purpose)会传入宿主默认模型 | `genModelOverlay` 未收到模型时返回空串 | `test/preamble-assembly.test.ts`：直接调用未传模型时没有补充段 |
| 某段返回空（如未传模型时的模型补充段） | 丢掉，不留空行 | `.filter(Boolean)` | `test/preamble-assembly.test.ts`：两个等级都过滤空段 |
| 占位注册拒绝输入 | 不调用组装器 | [占位注册的 Flow](index.md#flow) | `test/preamble-assembly.test.ts`：非法等级报错 |
| 计划模式规则的位置 | 紧跟启动脚本，在启动提示之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、启动提示之前 |
| 启动提示的位置 | 在计划模式和项目标识之后，依次放入升级提醒和路由提议 | 两级的顺序 | `test/preamble-assembly.test.ts`：两段启动提示的位置和顺序 |
| 先查证据和收尾三节的位置 | 两级都以收尾三节结束；先查证据只在二级，紧挨在收尾三节之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：核对收尾三个标题的顺序和二级先查证据的位置 |

## Dependencies

`scripts/resolvers/preamble/` 下的 14 个文件。

## Tests

`test/preamble-assembly.test.ts`。
