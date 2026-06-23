/**
 * @fileoverview 信心校准 resolver——注入到所有评审 skill 模板。
 * 抄自外部评审方法论:每个发现 MUST 带分数,低信心压入 appendix。
 */
export function genConfidenceCalibration(): string {
  return [
    "## Confidence Calibration",
    "",
    "Every finding MUST include a confidence score (1-10):",
    "",
    "| Score | Display rule |",
    "|-------|-------------|",
    "| 9-10  | Show normally — verified by reading specific code |",
    "| 7-8   | Show normally — high confidence pattern match |",
    "| 5-6   | Show with caveat: \"Medium confidence, verify this is actually an issue\" |",
    "| 3-4   | Suppress from main report. Include in appendix only. |",
    "| 1-2   | Only report if severity would be P0. |",
    "",
    "### Pre-emit verification gate",
    "",
    "Before any finding is promoted to the report:",
    "1. Quote the specific source line that motivates the finding. For code reviews:",
    "   file:line + verbatim code. For plan reviews: plan.md section + verbatim",
    "   sentence (e.g. plan.md:Premises L3).",
    "2. If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4-5",
    "   (suppressed from main report, goes to appendix only).",
    "3. Do not work around this by inventing speculative confidence 7+.",
    "",
    "### Finding format",
    "",
    "`[SEVERITY] (confidence: N/10) <source:line> — description`",
    "",
    "Code-review example:",
    "`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`",
    "",
    "Plan-review example:",
    "`[HIGH] (confidence: 8/10) plan.md:Premises L3 — unverified claim`",
  ].join("\n");
}
