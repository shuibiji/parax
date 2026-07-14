/**
 * @fileoverview 规定 skill 收尾必须给个明确结论,不许含糊收场。
 *
 * 干完活不能只说"差不多了"。必须报四档之一:**做完了**(带证据)、
 * **做完了但有顾虑**(把顾虑列出来)、**卡住了**(说清卡在哪、试过什么)、
 * **缺信息**(说清到底缺什么)。这样人和机器都能一眼看出这轮到底什么下场。
 *
 * 末尾还有一句脚注,专治一个具体的坑:计划模式退出前有道检查门,要求"计划文件
 * 末尾得有评审报告"。但那道门**只针对评审类 skill**。不写脚注的话,别的 skill
 * 在计划模式里会误以为自己也得先产出一份评审报告才能退出,于是要么卡死,
 * 要么凭空编一份出来。
 *
 * 消费方(带开场白的 12 个 skill,全都有):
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
 * - learn
 * - parax-upgrade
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

\`/plan-review\`, \`/plan-eng-review\`, and \`/codex review\` include the EXIT PLAN
MODE GATE blocking checklist at the end of the skill, which verifies the plan
file ends with \`## PARAX REVIEW REPORT\` before ExitPlanMode is called. For
operational skills that do not write the plan file this footer is a no-op.
Writing the plan file is the one edit allowed in plan mode.`;
}
