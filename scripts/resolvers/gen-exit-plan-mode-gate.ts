/**
 * @fileoverview 构建退出计划模式前的阻断检查
 */

/**
 * 生成计划评审结束阶段的退出检查
 * 按当前入口核对本轮已发布的报告和评审记录
 * @param skillName 当前 Skill 名称
 * @returns 计划产物台账和章节顺序的阻断检查
 */
export function genExitPlanModeGate(skillName: string): string {
    const planning = ["plan-review", "plan-design-review", "plan-eng-review", "plan-case-review"].includes(skillName);
    // 需求和设计评审使用绑定 Plan 的写入命令
    const writer = skillName === "plan-review" || skillName === "plan-design-review" ? `write-${skillName} "$PLAN_FILE"` : "write";
    // 规划评审核对报告字段和发布链，其他调用方核对通用报告和台账读取
    const reportCheck = planning || skillName === "autoplan"
        ? `4. Confirm the review-report section has a Runs / Status / Findings table plus VERDICT, MODE, and
   SCOPE lines.`
        : `   In-body prose that mentions outside voice or Codex findings does not count.
4. Confirm the review-report section has a Runs / Status / Findings table and a VERDICT line
   (CODEX / CROSS-MODEL absorbed when applicable).`;
    const ledgerCheck = skillName === "autoplan"
        ? `6. Use the results retained from this run. Confirm that \`parax-review-log.ts write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"\` saved the required batch for this Plan. Use its returned \`ledgerPath\` and \`records\`. Separately confirm the Case \`parax-review-log.ts write\` for the \`plan-case-review\` record with \`via:"autoplan"\` and any applicable Case outside-voice record. A missing Case record does not call for another batch write.

   Use the same \`REVIEW_OUTPUT\` returned by this run's \`render-report "$PLAN_FILE" --review plan-eng-review\`. Confirm that its \`dashboard\` was displayed and its \`reportPath\` supplied the report published to this formal Plan. Use the strict snapshot after publication to check the report and its exact independent CASE link. Keep successful results. Do not repeat a confirmed write, render a second report, or reread a snapshot you already have. A malformed, ambiguous, or unreadable ledger blocks exit.`
        : planning
            ? `6. Confirm \`parax-review-log.ts ${writer}\` saved all records required for this run.
   Use the successful write result or the ledger step's confirmation that the complete write was saved.
   Do not repeat a confirmed write. Confirm this run's \`parax-review-log.ts render-report "$PLAN_FILE"\` succeeded and
   \`REVIEW_OUTPUT.dashboard\` was displayed before \`REVIEW_OUTPUT.reportPath\` was published through
   the shared Plan revision chain and strictly read back. A malformed, ambiguous, or unreadable
   Ledger blocks exit; it is never equivalent to an empty history.`
            : `6. Confirm \`parax-review-log.ts write\` succeeded and \`parax-review-log.ts read\` succeeded at least
   once. A malformed, ambiguous, or unreadable ledger blocks exit; it is never equivalent to an empty
   history. A successfully validated empty array is the optional no-review state and does not fail this
   integrity check.`;
    const scope = skillName === "plan-design-review"
        ? "If the design review found no UI in scope, skip all six checks below. Publish and read back any confirmed changes to design references as the review requires.\n\n"
        : skillName === "codex" ? "For this skill, the checks apply only to an authorized report published to the selected Plan. Skip them when this invocation calls for no Plan report. If a required publication failed or its outcome is still unknown, follow the report's recovery instructions and leave the dependent exit pending.\n\n" : "";
    return `## EXIT PLAN MODE GATE (BLOCKING)

If no Plan is selected for this invocation, skip the checks below.

${scope}Before leaving plan mode, check the results from this run. If a required item is missing or failed, finish only the missing work before exiting.

1. Confirm that this run's report was published to the selected \`PLAN_FILE\`. If publication is uncertain,
   follow the report's recovery instructions first. Use the strict snapshot taken after the latest write to
   that Plan, normally \`REPORT_PLAN_SNAPSHOT\`. If publication is confirmed but you have no such snapshot,
   complete the strict readback with \`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"\`.
   If that read failed earlier, resolve its error before retrying it.
2. Use that snapshot's \`body\` to confirm there is exactly one \`## PARAX REVIEW REPORT\` section.
3. Confirm \`## PARAX REVIEW REPORT\` is the final \`## \` section and there is no
   \`## PARAX CASE REPORT\` node. CASE is an independent artifact.
${reportCheck}
5. Confirm the review-report BODY'S final non-whitespace line
   is the unresolved-decisions status: the exact unbolded \`NO UNRESOLVED DECISIONS\`, or a
   bullet of a final \`**UNRESOLVED DECISIONS:**\` block. A bolded sentinel, trailing report
   prose, or a missing status fails this gate.
${ledgerCheck}

Leave plan mode only after the applicable checks pass. Review prose elsewhere in the Plan does not replace the structured final report.`;
}
