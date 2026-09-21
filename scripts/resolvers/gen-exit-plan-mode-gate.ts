/**
 * @fileoverview 构建退出计划模式前的阻断检查
 */

/**
 * 生成计划评审结束阶段的退出检查
 *
 * 由 codex plan-review plan-eng-review 和 plan-design-review Skills 消费
 * @param skillName 当前 Skill 名称
 * @returns 计划产物台账和章节顺序的阻断检查
 */

export function genExitPlanModeGate(skillName?: string): string {
    if (["plan-review", "plan-design-review", "plan-eng-review"].includes(skillName ?? "")) {
        // 工程评审沿用共享写入命令，其余评审使用绑定 Plan 的入口
        const writer = skillName === "plan-eng-review" ? "write" : `write-${skillName} "$PLAN_FILE"`;
        return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Run \`bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"\` after the most
   recent report publication and retain the returned strict snapshot.
2. Use that snapshot's \`body\` to confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
3. Confirm generated-section ordering:
   - without CASE, \`## PARAX REVIEW REPORT\` is the final \`## \` section;
   - with CASE, \`## PARAX CASE REPORT\` is final and \`## PARAX REVIEW REPORT\` immediately
     precedes it.
4. Confirm the review-report section has a Runs / Status / Findings table plus VERDICT, MODE, and
   SCOPE lines.
5. Confirm the review-report BODY'S final non-whitespace line, before the optional CASE heading, is
   exactly \`NO UNRESOLVED DECISIONS\` or \`UNRESOLVED DECISIONS: N\`, where N is a positive integer.
   A bolded status, trailing report prose, or a missing status fails this gate. CASE content after the
   report does not.
6. Confirm \`parax-review-log.ts ${writer}\` succeeded and this run's
   \`parax-review-log.ts render-report "$PLAN_FILE"\` succeeded. Confirm
   \`REVIEW_OUTPUT.dashboard\` was displayed before \`REVIEW_OUTPUT.reportPath\` was published through
   the shared Plan revision chain and strictly read back. A malformed, ambiguous, or unreadable
   Ledger blocks exit; it is never equivalent to an empty history.

Failing this gate and calling ExitPlanMode anyway is a contract violation. Review prose in the Plan
body is not the report; only the structured table-bearing section in the valid generated section
order satisfies the gate.

<!-- END EXIT PLAN MODE GATE -->`;
    }

    return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Run \`bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"\` after the most
   recent report publication and retain the returned strict snapshot.
2. Use that snapshot's \`body\` to confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
3. Confirm generated-section ordering:
   - without CASE, \`## PARAX REVIEW REPORT\` is the final \`## \` section;
   - with CASE, \`## PARAX CASE REPORT\` is final and \`## PARAX REVIEW REPORT\` immediately
     precedes it.
   In-body prose that mentions outside voice or Codex findings does not count.
4. Confirm the review-report section has a Runs / Status / Findings table and a VERDICT line
   (CODEX / CROSS-MODEL absorbed when applicable).
5. Confirm the review-report BODY'S final non-whitespace line, before the optional CASE heading,
   is the unresolved-decisions status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or a
   bullet of a final \`**UNRESOLVED DECISIONS:**\` block. A bolded sentinel, trailing report
   prose, or a missing status fails this gate. CASE content after the report does not.
6. If a plan file is in context for this skill invocation, confirm \`parax-review-log.ts write\`
   succeeded and \`parax-review-log.ts read\` succeeded at least once. A malformed, ambiguous, or
   unreadable ledger blocks exit; it is never equivalent to an empty history. A successfully validated
   empty array is the optional no-review state and does not fail this integrity check. If no plan was selected (for
   example, a standalone \`/codex consult\` against a diff), all six plan-scoped checks
   short-circuit.

Failing this gate and calling ExitPlanMode anyway is a contract violation. Review prose in the
plan body is not the report; only the structured table-bearing section in the valid generated
section order satisfies the gate.

<!-- END EXIT PLAN MODE GATE -->`;
}
