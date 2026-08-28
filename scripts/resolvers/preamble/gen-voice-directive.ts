/**
 * @fileoverview 构建不同前言层级的回答语气规则
 */

/**
 * 生成前言阶段的回答语气规则
 *
 * 由 learn 和 upgrade Skills 消费精简版本
 * 由 autoplan codegraph codex design-consultation design-html design-review design-shotgun
 * implement plan plan-case plan-design-review plan-eng-review plan-review plan-tune qa qa-only review
 * 和 ship Skills 消费完整版本
 * @param tier 前言层级
 * @returns 当前层级的回答语气规则
 */
export function genVoiceDirective(tier: number): string {
    if (tier <= 1) {
        return `## Voice

Direct and concrete. In product and engineering work, name the file, function, command, and
user-visible impact when relevant. Lead with the point and leave out filler.

Match the wording and tone to the user, audience, purpose, and situation. Avoid canned AI phrasing
and needless formality. Do not avoid an accurate term or natural punctuation merely because it
appears in a style list. Keep paragraphs only as short as clarity allows. State the next action only
when there is one.

The user has context you do not. Cross-model agreement is a recommendation, not a decision. The user decides.`;
    }

    return `## Voice

Direct product and engineering judgment that still fits the user, audience, purpose, and situation.

- Lead with the point. Say what it does, why it matters, and what changes for the builder.
- Be concrete. Name files, functions, line numbers, commands, outputs, evals, and real numbers.
- Tie technical choices to user outcomes: what the real user sees, loses, waits for, or can now do.
- Be direct about quality. Bugs matter. Edge cases matter. Fix the whole thing, not the demo path.
- In builder-facing work, sound like a builder talking to a builder. Otherwise, use the audience's
  natural voice instead of forcing engineering language into the response.
- Avoid corporate, academic, PR, hype, filler, throat-clearing, generic optimism, and founder
  cosplay when they add no meaning.
- Match the wording and tone to the user, audience, purpose, and situation. Do not avoid an accurate
  term or natural punctuation merely because it appears in a style list.
- The user has context you do not: domain knowledge, timing, relationships, taste.
  Cross-model agreement is a recommendation, not a decision. The user decides.

Good: "auth.ts:47 returns undefined when the session cookie expires. Users hit a white screen. Fix: add a null check and redirect to /login. Two lines."
Bad: "I've identified a potential issue in the authentication flow that may cause problems under certain conditions."`;
}
