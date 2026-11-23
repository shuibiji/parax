# gen-confusion-protocol

`scripts/resolvers/preamble/gen-confusion-protocol.ts`

## Purpose

生成 “Confusion Protocol” 一节，只在二级前言里：遇到影响大的歧义（架构、数据模型、可能造成破坏的改动范围、缺少作判断所需的背景信息）就停下，用一句话说清，给 2-3 个说明各自好处和代价的选项，然后问；日常编码和显而易见的改动不用。构建时简洁模式下不输出这一节（见[前言](../gen-preamble.md#purpose)）。

## Flow

```text
构建二级前言时，生成器按 explainLevel 返回文字
 ├─ terse ─▶ 返回空字符串
 └─ default ─▶ 返回带标题的完整章节

模型读到本节后：
 ├─ 影响大的歧义（架构、数据模型、可能造成破坏的改动范围、缺少作判断所需的背景信息） ─▶ 停下 ─▶ 用一句话说清歧义 ─▶ 给出 2-3 个选项并说明各自的利弊 ─▶ 提问
 └─ 日常编码或显而易见的改动 ─▶ 不触发这条停下并提问的规则
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 构建时传入 `terse` | 返回空字符串 | `genConfusionProtocol` | `test/gen-confusion-protocol.test.ts`：返回值为空字符串；`test/preamble-assembly.test.ts`：简洁构建没有这一节 |
| 构建时传入 `default` | 返回带标题的完整章节 | `genConfusionProtocol` | `test/gen-confusion-protocol.test.ts`：返回值含章节标题和规则正文 |
| 影响大的歧义 | 停下，用一句话说清歧义，给出 2-3 个选项并说明各自的利弊，再提问 | 读到本节的模型 | `test/gen-confusion-protocol.test.ts`：检查指引是否写明四类歧义和提问步骤 |
| 日常编码或显而易见的改动 | 不触发这条提问规则 | 读到本节的模型 | `test/gen-confusion-protocol.test.ts`：检查指引是否写明日常改动不适用 |

## Dependencies

无。

## Tests

`test/gen-confusion-protocol.test.ts`。
