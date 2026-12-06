# gen-confusion-protocol

`scripts/resolvers/preamble/gen-confusion-protocol.ts`

## Purpose

生成 “Confusion Protocol” 一节，只在二级[前言](../gen-preamble.md#flow)里：遇到影响大的歧义（架构、数据模型、可能造成破坏的改动范围、缺少作判断所需的背景信息）就停下，用一句话说清，给 2-3 个说明各自好处和代价的选项，然后问；日常编码和显而易见的改动不用。

## Flow

```text
构建二级前言 ─▶ 返回带标题的完整章节

模型读到本节后：
 ├─ 影响大的歧义（架构、数据模型、可能造成破坏的改动范围、缺少作判断所需的背景信息） ─▶ 停下 ─▶ 用一句话说清歧义 ─▶ 给出 2-3 个选项并说明各自的利弊 ─▶ 提问
 └─ 日常编码或显而易见的改动 ─▶ 不触发这条停下并提问的规则
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 构建二级前言 | 返回带标题的完整章节 | `genConfusionProtocol` | `test/gen-confusion-protocol.test.ts`：返回值含章节标题和规则正文；`test/preamble-assembly.test.ts`：核对两种宿主的一级前言均无此节，二级前言均按顺序包含此节 |
| 影响大的歧义 | 停下，用一句话说清歧义，给出 2-3 个选项并说明各自的利弊，再提问 | 读到本节的模型 | `test/gen-confusion-protocol.test.ts`：检查指引是否写明四类歧义和提问步骤 |
| 日常编码或显而易见的改动 | 不触发这条提问规则 | 读到本节的模型 | `test/gen-confusion-protocol.test.ts`：检查指引是否写明日常改动不适用 |

## Dependencies

无。

## Tests

`test/gen-confusion-protocol.test.ts`、`test/preamble-assembly.test.ts`。
