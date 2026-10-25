/**
 * @fileoverview 生成二级前言里的写作风格和术语解释规则
 */

import type {ExplainLevel} from "../index.ts";

// 每次运行 Skill 时第一次出现就要解释的固定术语表
const JARGON = [
    "idempotent", "idempotency", "race condition", "deadlock", "cyclomatic complexity", "N+1", "N+1 query",
    "backpressure", "memoization", "eventual consistency", "CAP theorem", "CORS", "CSRF", "XSS", "SQL injection",
    "prompt injection", "DDoS", "rate limit", "throttle", "circuit breaker", "load balancer", "reverse proxy", "SSR",
    "CSR", "hydration", "tree-shaking", "bundle splitting", "code splitting", "hot reload", "tombstone", "soft delete",
    "cascade delete", "foreign key", "composite index", "covering index", "OLTP", "OLAP", "sharding",
    "replication lag", "quorum", "two-phase commit", "saga", "outbox pattern", "inbox pattern", "optimistic locking",
    "pessimistic locking", "thundering herd", "cache stampede", "bloom filter", "consistent hashing", "virtual DOM",
    "reconciliation", "closure", "hoisting", "tail call", "GIL", "zero-copy", "mmap", "cold start", "warm start",
    "green-blue deploy", "canary deploy", "feature flag", "kill switch", "dead letter queue", "fan-out", "fan-in",
    "debounce", "throttle (UI)", "hydration mismatch", "memory leak", "GC pause", "heap fragmentation",
    "stack overflow", "null pointer", "dangling pointer", "buffer overflow",
];

/**
 * 生成写作风格一节，构建时简洁模式下只留标题和一行说明
 * @param explainLevel 构建时的简洁模式
 * @returns 写作风格一节
 */
export function genWritingStyle(explainLevel: ExplainLevel): string {
    if (explainLevel === "terse") {
        return "## Writing Style\n\nTerse mode (build-time): skip jargon glossing, outcome-framing layer, and decision-impact closers. Lead with the answer.";
    }
    return `## Writing Style (skip entirely if \`EXPLAIN_LEVEL: terse\` appears in the preamble echo OR the user's current message explicitly requests terse / no-explanations output)

Applies to AskUserQuestion, user replies, and findings throughout this skill.

- Gloss each curated term the first time it appears in this skill run, in one short sentence in the
  user's language, even if the user used the term. Later uses in the same run need no gloss.
- Curated terms: ${JARGON.join(", ")}.
- Use short sentences, concrete nouns, active voice.
- Frame questions in outcome terms: what pain is avoided, what capability
  unlocks, what user experience changes.
- Close decisions with user impact: what the user sees, waits for, loses, or gains.
- User-turn override wins: if the current message asks for terse / no explanations / just the answer, skip this section.
- Terse mode (EXPLAIN_LEVEL: terse): no glosses, no outcome-framing layer, no decision-impact closers; give the answer and the necessary result.`;
}
