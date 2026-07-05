/**
 * @fileoverview preamble 段:写作风格(TIER2 管线成员+)。
 * 术语首次出现时加注,短句主动语态,关闭决策时写用户影响。
 * 术语表内联(82 个通用 CS 词,去重),构建时展开。
 * 省话模式:preamble bash echo 的 EXPLAIN_LEVEL: terse 是本段的跳过信号,
 * 标题从句 + 末条 bullet 是该信号在散文里的唯一消费者。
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
