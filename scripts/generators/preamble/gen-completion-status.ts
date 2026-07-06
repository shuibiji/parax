/**
 * @fileoverview preamble 段:完成状态协议 + 计划状态脚注(TIER1 全员)。
 * 四档收尾状态 + 升级条件:每次 skill 收尾都给出机器可辨的结论,不许含糊收场。
 * 脚注声明"报告后置检查是评审技能专属",防止非评审技能在 plan mode 里
 * 误以为自己也要先产出评审报告才能退出,进而卡死或凭空编造报告。
 */
export function genCompletionStatus(_tier: number): string {
    return `## Completion Status Protocol

When completing a skill workflow, report status using one of:
- **DONE** — completed with evidence.
- **DONE_WITH_CONCERNS** — completed, but list concerns.
- **BLOCKED** — cannot proceed; state blocker and what was tried.
- **NEEDS_CONTEXT** — missing info; state exactly what is needed.

Escalate after 3 failed attempts, uncertain security-sensitive changes, or scope
you cannot verify. Format: \`STATUS\`, \`REASON\`, \`ATTEMPTED\`, \`RECOMMENDATION\`.

## Plan Status Footer

Skills that run plan reviews (\`/plan-review\`, \`/plan-arch-review\`) include the EXIT
PLAN MODE GATE blocking checklist at the end of the skill, which verifies the
plan file ends with \`## PARAX REVIEW REPORT\` before ExitPlanMode is called.
Skills that don't run plan reviews (operational skills like \`/implement\`,
\`/plan-case\`, \`/review\`) typically don't operate in plan mode and have no review
report to verify; this footer is a no-op for them. Writing the plan file is the one edit allowed in
plan mode.`;
}
