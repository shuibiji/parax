/**
 * @fileoverview ExitPlanMode 门禁生成器。
 * 注入到 plan-review/plan-arch-review 末尾,在调用 ExitPlanMode 前自检五条,
 * 确保 PARAX REVIEW REPORT 已正确写入、台账已落盘。
 * 对齐参照实现:generateExitPlanModeGate(review.ts:172)。
 */
export function genExitPlanModeGate(): string {
  return `## EXIT PLAN MODE GATE (BLOCKING)

Before calling ExitPlanMode, run this self-check. If any item fails, do the
missing work — do NOT call ExitPlanMode:

1. Read the plan file with the Read tool (after your most recent write to it).
2. Confirm the LAST \`## \` heading in the file is \`## PARAX REVIEW REPORT\`.
   In-body prose that mentions the review does NOT count — only the structured
   \`## PARAX REVIEW REPORT\` section satisfies this check.
3. Confirm the report has a \`Review | Status | Findings\` table and a VERDICT line.
4. Confirm the report's FINAL non-whitespace line is the unresolved-decisions
   status. Three accepted forms: the exact unbolded \`NO UNRESOLVED DECISIONS\`
   (plan-review), \`<N> UNRESOLVED DECISIONS\` with a count line (plan-arch-review),
   or a bullet of a final \`**UNRESOLVED DECISIONS:**\` block (either review,
   when items were accepted under risk). A bolded \`NO UNRESOLVED DECISIONS\`,
   any trailing VERDICT/prose after the status, or a missing status each FAILS
   the gate.
5. Confirm \`parax-review-log.ts write\` was called at least once for this plan
   (the ledger record is the machine truth; the review is un-run without it).

Failing this gate and calling ExitPlanMode anyway is a contract violation —
the user will see a plan whose review report is missing or stale, and will
(correctly) reject it. Self-deception failure mode to watch for: feeling
"done" after writing review prose into the plan body. The body prose is not
the report. The report is a separate, structured, table-bearing section that
must be the file's terminal heading.`;
}
