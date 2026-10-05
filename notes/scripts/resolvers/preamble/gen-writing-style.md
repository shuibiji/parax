# gen-writing-style

`scripts/resolvers/preamble/gen-writing-style.ts`

## Purpose

生成 “Writing Style” 一节，只在二级前言里：适用于提问、回复和评审发现。标题里写明跳过条件：启动脚本打印了 `EXPLAIN_LEVEL: terse`，或者用户当前这条消息明确要求简短、不要解释。

内容：

- 术语第一次出现时，只有用户可能不懂或含糊会有影响时才解释，按用户的语言和上下文判断，不因为用户用过这个词就解释，需要时一句话就够。
- 附一份可能需要解释的术语参考（并发、Web 安全、渲染、分布式、数据库、发布、内存、缓存、消息队列、认证、性能指标等，共 70 多个）。它只是参考，不是当前仓库的词表，也不要求见到就解释。
- 短句、具体名词、主动语态。
- 提问从结果说：避免了什么麻烦、多了什么能力、用户体验有什么变化。
- 做完决定说清对用户的影响：用户看到什么、要等什么、失去或得到什么。
- 用户当前消息要求简短时，这一节整个跳过。
- 简短模式下不解释术语、不讲结果、回答更短。

## Flow

```text
检查 EXPLAIN_LEVEL 和用户当前要求
 ├─ terse，或当前明确要求简短/不解释 ─▶ 整节跳过，不解释术语，不增加结果说明
 └─ 默认 ─▶ 短句、具体名词、主动语态；问题说明结果，决定说明用户影响
      术语首次出现
       ├─ 用户可能不懂或歧义会影响结果 ─▶ 按用户语言和上下文用一句话解释
       └─ 不需要解释 ─▶ 不因为词表命中或用户用过就解释
术语参考由 jargonList 拼成逗号分隔的一行；不重复且有数量上限，不当作当前仓库词表
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 默认详略 | 按四条写作规则 | `genWritingStyle`（`:39`） | `test/preamble-assembly.test.ts`：四条写作规则都在 |
| 简短模式或用户当前要求简短 | 跳过这一节 | 同上 | `test/preamble-assembly.test.ts`：简短模式和用户当前要求能跳过 |
| 术语参考 | 内嵌，不当作仓库词表 | `jargonList`（`:9`） | `test/preamble-assembly.test.ts`：术语参考内嵌且不当作仓库词表；术语按用户上下文解释 |
| 术语表形状 | 有上限、不重复、能解析 | 同上 | `test/preamble-assembly.test.ts`：术语表有上限、不重复；重复检查能抓到真实改动 |
| 首次出现且可能不懂或有歧义的术语 | 按用户语言和上下文用一句话解释 | genWritingStyle 的第一条规则 | test/gen-writing-style.test.ts：解释条件 |
| 不需要解释的术语 | 不因命中词表或用户用过就解释 | 同一条条件规则 | 同一测试核对否定边界 |

## Dependencies

启动脚本打印的 `EXPLAIN_LEVEL`。

## Tests

`test/gen-writing-style.test.ts`、`test/preamble-assembly.test.ts`。
