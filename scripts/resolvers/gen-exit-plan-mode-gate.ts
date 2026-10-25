/**
 * @fileoverview 构建退出计划模式前的阻断检查
 */

/**
 * 生成计划评审结束阶段的退出检查
 *
 * 由 codex、plan-review、plan-design-review、plan-eng-review 和 plan-case-review 消费
 * @param skillName 当前 Skill 名称
 * @returns 计划产物台账和章节顺序的阻断检查
 */

export function genExitPlanModeGate(skillName?: string): string {
    if (["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"].includes(skillName ?? "")) {
        // 工程与用例评审沿用共享写入命令，其余评审使用绑定 Plan 的入口
        const writer = skillName === "plan-eng-review" || skillName === "plan-case-review" ? "write" : `write-${skillName} "$PLAN_FILE"`;
        return `## EXIT PLAN MODE GATE (BLOCKING)

If no Plan is selected in this invocation's context (for example, a standalone \`/codex consult\`
against a diff), skip every check below.

With a selected Plan, run this self-check before calling ExitPlanMode. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Run \`bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"\` after the most
   recent report publication and retain the returned strict snapshot.
2. Use that snapshot's \`body\` to confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
3. Confirm \`## PARAX REVIEW REPORT\` is the final \`## \` section and there is no
   \`## PARAX CASE REPORT\` node. CASE is an independent artifact.
4. Confirm the review-report section has a Runs / Status / Findings table plus VERDICT, MODE, and
   SCOPE lines.
5. Confirm the review-report BODY'S final non-whitespace line
   is the unresolved-decisions status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or a
   bullet of a final \`**UNRESOLVED DECISIONS:**\` block. A bolded sentinel, trailing report
   prose, or a missing status fails this gate.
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

If no Plan is selected in this invocation's context (for example, a standalone \`/codex consult\`
against a diff), skip every check below.

With a selected Plan, run this self-check before calling ExitPlanMode. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Run \`bun \${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"\` after the most
   recent report publication and retain the returned strict snapshot.
2. Use that snapshot's \`body\` to confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
3. Confirm \`## PARAX REVIEW REPORT\` is the final \`## \` section and there is no
   \`## PARAX CASE REPORT\` node. CASE is an independent artifact.
   In-body prose that mentions outside voice or Codex findings does not count.
4. Confirm the review-report section has a Runs / Status / Findings table and a VERDICT line
   (CODEX / CROSS-MODEL absorbed when applicable).
5. Confirm the review-report BODY'S final non-whitespace line
   is the unresolved-decisions status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or a
   bullet of a final \`**UNRESOLVED DECISIONS:**\` block. A bolded sentinel, trailing report
   prose, or a missing status fails this gate.
6. Confirm \`parax-review-log.ts write\` succeeded and \`parax-review-log.ts read\` succeeded at least
   once. A malformed, ambiguous, or unreadable ledger blocks exit; it is never equivalent to an empty
   history. A successfully validated empty array is the optional no-review state and does not fail this
   integrity check.

Failing this gate and calling ExitPlanMode anyway is a contract violation. Review prose in the
plan body is not the report; only the structured table-bearing section in the valid generated
section order satisfies the gate.

<!-- END EXIT PLAN MODE GATE -->`;
}
