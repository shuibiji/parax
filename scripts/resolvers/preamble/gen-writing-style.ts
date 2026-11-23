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
    return `## Writing Style (skip the four writing rules if the current message asks for a brief answer or no explanation, if terse answers were chosen for this session, or if no choice was made and the preamble reports \`EXPLAIN_LEVEL: terse\`)

When any of these conditions applies, give the answer and include any result the user needs. Leave
out optional term definitions, extra discussion of outcomes, and closing notes about user impact.
A request for a brief answer or no explanation in the current message applies to that reply only.

Otherwise, apply these four rules to AskUserQuestion prompts, replies to the user, and findings.
AskUserQuestion Format defines the structure of a question; these rules guide its wording.

- The first time you use a curated term in this skill run, explain it in one short sentence in the
  user's language, even if the user has already used the term. On later uses in the same run, leave
  out the definition.
- Curated terms: ${JARGON.join(", ")}.
- Use short sentences, concrete nouns, active voice.
- When asking a question, explain what each option would change for the user: what problem it would
  avoid, what it would make possible, or how it would affect their experience.
- Close decisions with user impact: what the user sees, waits for, loses, or gains.`;
}
