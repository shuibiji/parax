# gen-writing-style

`scripts/resolvers/preamble/gen-writing-style.ts`

## Purpose

生成 “Writing Style” 一节，只在二级前言里：适用于提问、回复和评审发现。默认构建时，标题里写明运行时的跳过条件：启动脚本打印了 `EXPLAIN_LEVEL: terse`，或者用户当前这条消息明确要求简短、不要解释。

内容：

- 每次运行 Skill 时，术语表里的词第一次出现就用用户的语言一句话解释，用户自己用过这个词也解释。
- 附一份固定的术语表，共 77 个词，它就是这一节要解释的正式词表：
  idempotent、idempotency、race condition、deadlock、cyclomatic complexity、N+1、N+1 query、backpressure、memoization、eventual consistency、CAP theorem、CORS、CSRF、XSS、SQL injection、prompt injection、DDoS、rate limit、throttle、circuit breaker、load balancer、reverse proxy、SSR、CSR、hydration、tree-shaking、bundle splitting、code splitting、hot reload、tombstone、soft delete、cascade delete、foreign key、composite index、covering index、OLTP、OLAP、sharding、replication lag、quorum、two-phase commit、saga、outbox pattern、inbox pattern、optimistic locking、pessimistic locking、thundering herd、cache stampede、bloom filter、consistent hashing、virtual DOM、reconciliation、closure、hoisting、tail call、GIL、zero-copy、mmap、cold start、warm start、green-blue deploy、canary deploy、feature flag、kill switch、dead letter queue、fan-out、fan-in、debounce、throttle (UI)、hydration mismatch、memory leak、GC pause、heap fragmentation、stack overflow、null pointer、dangling pointer、buffer overflow。
- 短句、具体名词、主动语态。
- 提问时先说明各个选择会带来什么变化：避免了什么麻烦、多了什么能力、用户体验有什么变化。
- 作出决定后说清对用户的影响：用户看到什么、要等什么、失去或得到什么。
- 用户当前消息要求简短时，这一节整个跳过。
- 简短模式下省去额外的术语解释、对用户影响的额外解释和结尾的影响说明，直接给出答案和必要的结果，回答更短。

这一节有三种情况：构建时简洁模式下保留 `## Writing Style` 标题，正文缩成一行 “Terse mode (build-time): skip jargon glossing, outcome-framing layer, and decision-impact closers. Lead with the answer.”（见[前言](../gen-preamble.md#purpose)）；默认构建输出带运行时跳过条件的完整标题、正文和术语表；默认构建的这一节在运行时再按 `EXPLAIN_LEVEL` 和用户当前要求决定是否跳过。

## Flow

```text
构建时简洁模式 ─▶ 保留标题，正文只有一行：省去术语解释、对用户影响的额外解释和结尾影响说明，先给答案
默认构建 ─▶ 输出整节（标题带运行时跳过条件，含术语表）；运行时检查 EXPLAIN_LEVEL 和用户当前要求
 ├─ 运行时 EXPLAIN_LEVEL: terse，或用户当前明确要求简短/不解释 ─▶ 整节跳过：不额外解释术语、不额外解释对用户的影响，直接给答案和必要的结果
 └─ 默认 ─▶ 短句、具体名词、主动语态；问题说明结果，决定说明用户影响
      术语表里的词在本次 Skill 运行中第一次出现 ─▶ 用用户的语言一句话解释，用户自己用过也解释
      同一次运行里再次出现 ─▶ 不再解释
默认构建把这 77 个词拼成逗号分隔的一行内嵌在本节，不重复，是这一节的正式词表
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 默认完整输出 | 按四条写作规则 | `genWritingStyle`（`:39`） | `test/preamble-assembly.test.ts`：四条写作规则都在 |
| 运行时 `EXPLAIN_LEVEL: terse` 或用户当前要求简短 | 跳过这一节 | 同上 | `test/preamble-assembly.test.ts`：简短模式和用户当前要求能跳过 |
| 术语表 | 内嵌在这一节，作为正式词表 | `JARGON`（`:8`） | `test/preamble-assembly.test.ts`：术语表内嵌 |
| 术语表的格式和内容 | 固定的 77 个词、不重复、能解析 | 同上 | `test/preamble-assembly.test.ts`：词表与合同列出的 77 个词一致、不重复 |
| 术语表里的词在本次运行中第一次出现 | 用用户的语言一句话解释，用户自己用过也解释 | genWritingStyle 的第一条规则 | `test/gen-writing-style.test.ts`：首次出现就解释 |
| 同一次运行里再次出现 | 不再解释 | 同上 | `test/gen-writing-style.test.ts`：只在第一次出现时解释 |
| 构建时简洁模式 | 保留标题，正文缩成一行 | [前言](../gen-preamble.md#purpose) | `test/preamble-assembly.test.ts`：简洁构建只有标题和这一行 |

## Dependencies

启动脚本打印的 `EXPLAIN_LEVEL`；构建上下文的简洁模式（[前言](../gen-preamble.md#purpose)）。

## Tests

`test/gen-writing-style.test.ts`、`test/preamble-assembly.test.ts`。
