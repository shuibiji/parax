/**
 * @fileoverview 构建前言中的用户沟通表达规则
 */

/**
 * 生成需要首次解释的术语清单
 * @returns 逗号分隔的术语清单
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

/**
 * 生成第二层前言的用户沟通表达规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review plan-eng-review design-shotgun codegraph plan-design-review design-html 和
 * implement Skills 消费
 * @returns 术语解释表达方式与简略模式规则
 */
export function genWritingStyle(): string {
    return `## Writing Style (skip entirely if \`EXPLAIN_LEVEL: terse\` appears in the preamble echo OR the user's current message explicitly requests terse / no-explanations output)

Applies to AskUserQuestion, user replies, and findings throughout this skill.

- Explain a curated term on first use only when the user may not know it or ambiguity would matter.
  Use the user's language and current context to decide. Do not explain a term merely because the
  user used it. One short sentence is enough when an explanation helps.
- ParaX-curated terms that may need explanation:
  ${jargonList()}.
  This is guidance, not a vocabulary list for the current repository or a requirement to explain
  every match.
- Use short sentences, concrete nouns, active voice.
- Frame questions in outcome terms: what pain is avoided, what capability
  unlocks, what user experience changes.
- Close decisions with user impact: what the user sees, waits for, loses, or gains.
- User-turn override wins: if the current message asks for terse / no explanations / just the answer, skip this section.
- Terse mode (EXPLAIN_LEVEL: terse): no glosses, no outcome-framing layer, shorter responses.`;
}
