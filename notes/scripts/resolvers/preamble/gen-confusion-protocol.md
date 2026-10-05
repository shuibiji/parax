# gen-confusion-protocol

`scripts/resolvers/preamble/gen-confusion-protocol.ts`

## Purpose

生成 “Confusion Protocol” 一节，只在二级前言里：遇到影响大的歧义（架构、数据模型、破坏性范围、缺上下文）就停下，用一句话说清，给 2-3 个带取舍的选项，然后问；日常编码和显而易见的改动不用。

## Flow

```text
遇到歧义
 ├─ 架构、数据模型、破坏性范围、缺少关键上下文 ─▶ STOP ─▶ 一句话说清 ─▶ 2-3 个带取舍的选项 ─▶ 提问
 └─ 日常编码或显而易见的改动 ─▶ 不触发这条停机规则
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 影响大的歧义 | 停下，说清，给 2-3 个选项，问 | `genConfusionProtocol`（`:11`） | `test/gen-confusion-protocol.test.ts`：四类歧义和处理方式 |
| 日常或显而易见的改动 | 不用这条 | 同上 | `test/gen-confusion-protocol.test.ts`：日常改动不适用 |

## Dependencies

无。

## Tests

`test/gen-confusion-protocol.test.ts`。
