/**
 * @fileoverview 信心校准 resolver——注入到所有评审 skill 模板。
 * 抄自外部评审方法论:每个发现 MUST 带分数,低信心压入 appendix。
 */
export function genConfidenceCalibration(): string {
  return `## Confidence Calibration

Every finding MUST include a confidence score (1-10):

| Score | Display rule |
|-------|-------------|
| 9-10  | Show normally — verified by reading specific code |
| 7-8   | Show normally — high confidence pattern match |
| 5-6   | Show with caveat: "Medium confidence, verify this is actually an issue" |
| 3-4   | Suppress from main report. Include in appendix only. |
| 1-2   | Only report if severity would be P0. |

### Pre-emit verification gate

Before any finding is promoted to the report:
1. Quote the specific code line (or plan.md sentence) that motivates the finding — file:line + verbatim text.
2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5
   (suppressed from main report, goes to appendix only).
3. Do not work around this by inventing speculative confidence 7+.

### Finding format

\`[SEVERITY] (confidence: N/10) file:line — description\`

Example:
\`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation\`
\`[P2] (confidence: 5/10) src/api/users.ts:18 — Possible N+1 query, verify with production logs\``;
}
