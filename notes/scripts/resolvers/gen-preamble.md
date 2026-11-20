# gen-preamble

`scripts/resolvers/gen-preamble.ts`

## Purpose

把公共前言的各段按固定顺序拼起来，供 `{{PREAMBLE}}` 使用；[占位注册](index.md#flow)的 `resolvePreamble` 校验后将等级和构建上下文传入。20 个 Skill 带前言，都用二级（等级表见 `scripts/gen-skill-docs.ts` 的 `SKILL_PREAMBLE_TIERS`），其中包括 plan-case-review。两级前言都包含 `Plan Status Footer` 的说明；哪些调用需要执行退出检查，见[完成状态](preamble/gen-completion-status.md#purpose)。

两级前言在计划模式和项目标识之后依次放入四段启动提示：升级提醒、回答详略、首次使用提示和路由提议。二级的提问格式先给出默认规则，模型补充段有内容时排在它后面。两级最后都放入 `genCompletionStatus` 生成的三节，依次为 `Completion Status Protocol`、`Operational Self-Improvement`、`Plan Status Footer`。二级的 `Search Before Building` 紧挨在 `Completion Status Protocol` 之前，一级没有这段文字。

一级前言在默认构建和简洁构建下相同。二级默认构建保留各段的默认输出；[构建参数](../gen-skill-docs.md#purpose) `--explain-level=terse` 将写作风格缩成标题和一行说明，省去做完整、重大歧义先问、长会话健康三节，其余各节不变。两种构建都保留回答详略提示。使用二级默认产物时，每条回复是否采用完整的写作规则，见[写作风格的流程](preamble/gen-writing-style.md#flow)。

## Flow

```text
一级前言（tier1），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 回答详略 ─▶ 首次使用提示 ─▶ 路由提议
  ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）─▶ AI 只是待验证的提议 ─▶ 自然表达
  ─▶ 收尾三节，最后是 Plan Status Footer

二级前言（tier2），按顺序：
  启动脚本 ─▶ 计划模式 ─▶ 项目标识 ─▶ 升级提醒 ─▶ 回答详略 ─▶ 首次使用提示 ─▶ 路由提议
  ─▶ 提问格式 ─▶ 模型补充规则（有内容时）─▶ 语气（按等级）─▶ AI 只是待验证的提议 ─▶ 自然表达
  ─▶ 中断恢复 ─▶ 写作风格 ─▶ 做完整 ─▶ 重大歧义先问 ─▶ 长会话健康 ─▶ 提问偏好
  ─▶ 先查证据 ─▶ 收尾三节，最后是 Plan Status Footer

构建时简洁模式 ─▶ 一级与默认构建相同；二级写作风格只留标题和一行说明，做完整、重大歧义先问、长会话健康不输出

直接调用 genPreamble：等级是 2 用二级，否则用一级；按选定的等级拼接，空段丢掉
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级及直接调用时的回退 | 按一级顺序拼各段；直接调用 `genPreamble` 时，传入 2 以外的数值都用一级 | `genPreamble` | `test/preamble-assembly.test.ts`：核对一级顺序，直接传 3 与传 1 的完整前言相同 |
| 二级 | 按二级顺序拼各段；模型补充段有内容时只出现一次，放在提问格式之后 | `genPreamble` | `test/preamble-assembly.test.ts`：二级各段顺序与流程图一致，有内容的模型补充段只出现一次且在提问格式之后 |
| 直接调用未传模型 | 省去模型补充段。正式构建省略 `--model` 时，[构建入口](../gen-skill-docs.md#purpose)会传入宿主默认模型 | `genModelOverlay` 未收到模型时返回空串 | `test/preamble-assembly.test.ts`：直接调用未传模型时没有补充段 |
| 某段返回空（如构建时简洁模式下的做完整） | 丢掉，不留空行 | `.filter(Boolean)` | `test/preamble-assembly.test.ts`：两个等级都过滤空段 |
| 占位注册拒绝输入 | 不调用组装器 | [占位注册的 Flow](index.md#flow) | `test/preamble-assembly.test.ts`：非法等级报错 |
| 计划模式规则的位置 | 紧跟启动脚本，在启动提示之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：计划模式规则在启动脚本之后、启动提示之前 |
| 启动提示的位置 | 在计划模式和项目标识之后，依次放入升级提醒、回答详略、首次使用提示和路由提议 | 两级的顺序 | `test/preamble-assembly.test.ts`：四段启动提示的位置和顺序 |
| 先查证据和收尾三节的位置 | 两级都以收尾三节结束；先查证据只在二级，紧挨在收尾三节之前 | 两级的顺序 | `test/preamble-assembly.test.ts`：核对收尾三个标题的顺序和二级先查证据的位置 |
| 构建时简洁模式 | 一级不变；二级写作风格只留标题和一行说明，做完整、重大歧义先问、长会话健康不输出；其余各节不变 | `genPreamble` 把构建详略传给二级的这四个生成器 | `test/preamble-assembly.test.ts`：一级两种构建相同，二级只有这四节不同 |

## Dependencies

`scripts/resolvers/preamble/` 下的 20 个文件；构建上下文的简洁模式（[占位注册](index.md#purpose)）。

## Tests

`test/preamble-assembly.test.ts`。
