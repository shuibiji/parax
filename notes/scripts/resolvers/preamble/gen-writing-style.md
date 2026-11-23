# gen-writing-style

`scripts/resolvers/preamble/gen-writing-style.ts`

## Purpose

生成 “Writing Style” 一节，只在二级前言里：适用于提问、回复和评审发现。应用这四条规则时，提问的结构沿用 AskUserQuestion Format，本节只管问题和选项的措辞。默认构建的标题写明何时跳过四条写作规则：当前消息要求简短或不要解释，就只对这条回复跳过；否则沿用[本次会话已选的详略](gen-explain-prompt.md#flow)，选了简短就跳过。本次尚未选择时才看启动回显，`EXPLAIN_LEVEL: terse` 表示简短。

内容：

- 每次运行 Skill 时，助手首次用到表里的某个术语，就用用户的语言附一句简短解释，即使用户先前已经用过这个词。同一次运行里再用到它，就不重复附释义。
- 附一份固定的术语表，共 77 个词，它就是这一节要解释的正式词表：
  idempotent、idempotency、race condition、deadlock、cyclomatic complexity、N+1、N+1 query、backpressure、memoization、eventual consistency、CAP theorem、CORS、CSRF、XSS、SQL injection、prompt injection、DDoS、rate limit、throttle、circuit breaker、load balancer、reverse proxy、SSR、CSR、hydration、tree-shaking、bundle splitting、code splitting、hot reload、tombstone、soft delete、cascade delete、foreign key、composite index、covering index、OLTP、OLAP、sharding、replication lag、quorum、two-phase commit、saga、outbox pattern、inbox pattern、optimistic locking、pessimistic locking、thundering herd、cache stampede、bloom filter、consistent hashing、virtual DOM、reconciliation、closure、hoisting、tail call、GIL、zero-copy、mmap、cold start、warm start、green-blue deploy、canary deploy、feature flag、kill switch、dead letter queue、fan-out、fan-in、debounce、throttle (UI)、hydration mismatch、memory leak、GC pause、heap fragmentation、stack overflow、null pointer、dangling pointer、buffer overflow。
- 短句、具体名词、主动语态。
- 提问时，用各个选项带来的实际变化说明取舍：避免了什么麻烦、多了什么能力、用户体验有什么变化。
- 作出决定后说清对用户的影响：用户看到什么、要等什么、失去或得到什么。
- 简短回答直接给出答案和必要结果，省去额外的术语解释、对选项结果的展开说明和结尾的影响说明。

构建时选择简洁模式，保留 `## Writing Style` 标题，正文缩成一行 “Terse mode (build-time): skip jargon glossing, outcome-framing layer, and decision-impact closers. Lead with the answer.”（见[前言](../gen-preamble.md#purpose)）。默认构建输出带跳过条件的标题、完整正文和术语表。每次回复时，由助手按上述条件决定是否使用四条写作规则。

## Flow

```text
构建时简洁模式 ─▶ 保留标题，正文只有一行：省去额外的术语解释、提问时对各选项结果的额外说明，以及决定后关于用户影响的收尾说明，先给答案
默认构建 ─▶ 输出整节（标题带跳过条件，含术语表）
 ├─ 当前消息要求简短或不要解释 ─▶ 只对这条回复跳过四条写作规则，直接给出答案和必要结果
 └─ 当前消息没有这样要求 ─▶ 沿用本次会话已选的详略；尚未选择才看启动回显
      ├─ 简短 ─▶ 跳过四条写作规则，直接给出答案和必要结果
      └─ 默认 ─▶ 短句、具体名词、主动语态；提问说明选项的结果，决定说明对用户的影响
           ├─ 助手在本次 Skill 运行中首次使用某个表内术语 ─▶ 用用户的语言附一句简短释义，即使用户已用过这个词
           └─ 助手在同一次运行中再次使用该词 ─▶ 不重复附释义
默认构建把这 77 个词拼成逗号分隔的一行内嵌在本节，不重复，是这一节的正式词表
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 默认完整输出 | 按四条写作规则 | `genWritingStyle`（`:39`） | `test/preamble-assembly.test.ts`：四条写作规则都在 |
| 当前消息要求简短或不要解释、本次会话已选简短，或尚无选择且启动回显为 `EXPLAIN_LEVEL: terse` | 跳过四条写作规则，直接给出答案和必要结果。当前消息提出的简短要求只对这条回复生效 | `genWritingStyle` 写出跳过条件，助手在回复时按条件处理 | `test/preamble-assembly.test.ts` 核对组装后的跳过条件；`test/gen-writing-style.test.ts` 核对当前消息的有效期和必要结果的说明 |
| 术语表 | 内嵌在这一节，作为正式词表 | `JARGON`（`:8`） | `test/preamble-assembly.test.ts`：术语表内嵌 |
| 术语表的格式和内容 | 固定的 77 个词、不重复、能解析 | 同上 | `test/preamble-assembly.test.ts`：词表与合同列出的 77 个词一致、不重复 |
| 助手在本次运行中首次使用表内术语 | 用用户的语言附一句简短释义，即使用户已用过该词 | genWritingStyle 的第一条规则 | `test/gen-writing-style.test.ts` 核对生成的首次释义要求 |
| 助手在同一次运行里再次使用该词 | 不重复附释义 | 同上 | `test/gen-writing-style.test.ts` 核对生成的后续用词说明 |
| 构建时简洁模式 | 保留标题，正文缩成一行 | [前言](../gen-preamble.md#purpose)传入 `terse`，`genWritingStyle` 直接返回标题和一行正文 | `test/preamble-assembly.test.ts`：简洁构建只有标题和这一行 |

## Dependencies

[回答详略提问](gen-explain-prompt.md#flow)给出的会话选择；尚无选择时用[启动脚本](gen-preamble-bash.md#flow)打印的 `EXPLAIN_LEVEL`；构建上下文的简洁模式（[前言](../gen-preamble.md#purpose)）。跳过本节四条写作规则时，[回答语气](gen-voice-directive.md#purpose)仍按前言等级生效。

## Tests

`test/gen-writing-style.test.ts`、`test/preamble-assembly.test.ts`。
