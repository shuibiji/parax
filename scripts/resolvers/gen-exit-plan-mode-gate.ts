/**
 * @fileoverview 构建退出计划模式前的阻断检查
 */

/**
 * 生成计划评审结束阶段的退出检查
 *
 * 由 codex plan-review plan-eng-review 和 plan-design-review Skills 消费
 * @returns 计划产物台账和章节顺序的阻断检查
 */

export function genExitPlanModeGate(): string {
    return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Read the exact selected plan file with the Read tool after the most recent report publication.
2. Run \`bun \${PARAX_ROOT}/bin/parax-plan-artifact.ts check "$PLAN_FILE"\`. It must print
   \`VALID_PLAN_ARTIFACT\`. Confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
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
