# gen-completeness

`scripts/resolvers/preamble/gen-completeness.ts`

## Purpose

生成 “Completeness” 一节，只在二级前言里。

内容：AI 让做完整变得便宜，所以目标是完整的东西，建议完整覆盖（测试、边界情况、错误路径）；只有真正无关的工作（重写、跨季度的迁移）不在范围内，要单独列出，不能拿来当偷工的借口。最简单够用的方案和完整实现并不冲突：简单是去掉任务不需要的复杂度，完整是覆盖每一个确认过的行为、边界和失败路径，但不扩展到无关的工作。选项覆盖程度不同时写 `Completeness: X/10`（10 全部边界，7 只有正常路径，3 捷径）；种类不同时写固定的说明句；不编分数。

## Flow

```text
确认的任务范围
 ─▶ 用最简单够用的方案覆盖行为、测试、边界和失败路径；无关重写或迁移单列，不顺手实现
比较选项
 ├─ 覆盖程度不同 ─▶ Completeness: X/10；10 是全部边界，7 是正常路径，3 是捷径
 └─ 种类不同 ─▶ 写固定的 kind-note，不打分
所有分支都不编分数
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 选项覆盖程度不同 | 打 Completeness 分 | `genCompleteness`（`:11`） | `test/gen-completeness.test.ts`：分数含义 |
| 选项种类不同 | 写固定说明句，不打分 | 同上 | `test/gen-completeness.test.ts`：种类不同时的说明句 |
| 简单和完整 | 两者兼顾，不扩展到无关工作 | 同上 | `test/gen-completeness.test.ts`：简单够用和完整并存 |

## Dependencies

无。

## Tests

`test/gen-completeness.test.ts`。
