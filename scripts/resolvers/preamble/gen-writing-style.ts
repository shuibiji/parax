/**
 * @fileoverview 要求把术语讲人话:专业名词第一次出现时加一句注解。
 *
 * 管的是提问、回话、报发现这些面向用户的输出。三条:专业名词每次调用 skill 时
 * 第一次出现要加一句注解(哪怕这词是用户自己打的);句子短、用主动语态;
 * 拍板一个决定时要写清对用户意味着什么。
 *
 * 名词表(80 来个常见计算机词)直接内联在这个文件里,构建时展开进正文——
 * 不去外部文件读,因为这段本身就要进每个 skill 的开场白。
 *
 * 用户选了省话模式的话,开场白的 bash 块会 echo 一个 terse 标记出来,这整段
 * 就跳过。那个标记只有这一个地方在用:标题里那个从句和最后一条 bullet。
 *
 * 消费方(带交互协议的 10 个 skill):
 * - plan
 * - plan-review
 * - plan-eng-review
 * - plan-case
 * - autoplan
 * - implement
 * - review
 * - codex
 * - codegraph
 * - plan-tune
 */
function jargonList(): string {
    return [
        "idempotent", "idempotency", "race condition", "deadlock", "optimistic locking",
        "CORS", "CSRF", "XSS", "SQL injection", "prompt injection", "DDoS",
        "SSR", "CSR", "hydration", "virtual DOM", "tree-shaking", "code splitting",
        "sharding", "quorum", "saga", "outbox pattern", "CAP theorem", "consistent hashing",
        "foreign key", "composite index", "OLTP", "OLAP", "tombstone", "cascade delete",
        "green-blue deploy", "canary deploy", "feature flag", "kill switch", "load balancer",
        "memory leak", "GC pause", "stack overflow", "dangling pointer", "zero-copy",
        "memoization", "cold start", "warm start", "cache stampede", "thundering herd",
        "circuit breaker", "bloom filter", "eventual consistency",
        "dead letter queue", "fan-out", "fan-in", "backpressure",
        "closure", "hoisting", "tail call", "N+1 query",
        "GIL", "ORM", "connection pool", "write-ahead log", "checksum",
        "OAuth", "JWT", "API gateway", "rate limiting", "idempotency key",
        "serialization", "deserialization", "cache invalidation",
        "immutable", "pure function", "side effect", "deterministic",
        "latency", "throughput", "tail latency", "p99", "SLO", "SLA",
        "vector clock", "CRDT", "gossip protocol", "leader election",
    ].join(", ");
}

export function genWritingStyle(): string {
    return `## Writing Style (skip entirely if \`EXPLAIN_LEVEL: terse\` appears in the preamble echo OR the user's current message explicitly requests terse / no-explanations output)

Applies to AskUserQuestion, user replies, and findings throughout this skill.

- Gloss curated jargon on first use per skill invocation — even if the user
  pasted the term. One short sentence. The canonical term list for this repo:
  ${jargonList()}.
- Use short sentences, concrete nouns, active voice.
- Frame questions in outcome terms: what pain is avoided, what capability
  unlocks, what user experience changes.
- Close decisions with user impact: what the user sees, waits for, loses, or gains.
- User-turn override wins: if the current message asks for terse / no explanations / just the answer, skip this section.
- Terse mode (EXPLAIN_LEVEL: terse): no glosses, no outcome-framing layer, shorter responses.`;
}
