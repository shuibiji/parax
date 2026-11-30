# gen-completeness

`scripts/resolvers/preamble/gen-completeness.ts`

## Purpose

`genCompleteness()` 为二级前言生成同一段范围说明。评分规则见[提问格式](gen-ask-user-format.md#question-format)。

## Flow

```text
先看约定的范围
 ├─ 已确认的行为、边界情况和错误路径 → 用最简单够用的方案全部覆盖，逐项测试
 ├─ 假想的故障 → 不加检查或备用处理
 └─ 范围外的重写或迁移等工作 → 告知用户，不动手
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 约定范围内 | 做全已确认的行为和测试 | `genCompleteness()` | `test/gen-completeness.test.ts` 核对覆盖要求 |
| 假想故障或额外工作 | 不为猜测的故障加处理；范围外的工作只报告 | 同上 | 同一测试核对生成的完整正文 |

## Dependencies

无。

## Tests

`test/gen-completeness.test.ts`。
