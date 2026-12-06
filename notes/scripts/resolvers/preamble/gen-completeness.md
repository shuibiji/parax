# gen-completeness

`scripts/resolvers/preamble/gen-completeness.ts`

## Purpose

各模型、各宿主的二级[前言](../gen-preamble.md#flow)共用 `genCompleteness()` 生成的范围说明。评分规则见[提问格式](gen-ask-user-format.md#question-format)。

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
| 组装前言 | 只在二级前言加入完整度说明 | `genPreamble()` 调用 `genCompleteness()` | `test/preamble-assembly.test.ts` 核对两个宿主的段落顺序 |
| 约定范围内 | 用最简单够用的方案覆盖已确认的行为、边界情况和错误路径，并逐项测试 | `genCompleteness()` 生成正文 | `test/gen-completeness.test.ts` 逐字核对正文 |
| 假想的故障 | 不加检查或备用处理 | 同上 | 同上 |
| 范围外的重写或迁移等工作 | 告知用户，不动手 | 同上 | 同上 |

## Dependencies

无。

## Tests

`test/gen-completeness.test.ts` 逐字核对生成的正文。`test/preamble-assembly.test.ts` 核对两个宿主的前言层级和段落顺序，比较 Sol 与普通模型的完整度正文。在两个宿主的 Sol 前言中，测试还核对固定的评分刻度：一级没有，二级只在提问格式中出现一次。
