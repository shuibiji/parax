/**
 * @fileoverview 构建退出计划模式前的阻断检查
 */

import {PLAN_REVIEW_PHASES} from "../../lib/artifacts/plan-artifact";

/**
 * 生成计划评审和 codex 入口使用的退出检查
 * @param skillName 当前 Skill 名称
 * @param host 当前宿主
 */
export function genExitPlanModeGate(skillName: string, host = "claude"): string {
    const planning = PLAN_REVIEW_PHASES.some((phase) => phase === skillName);
    // 需求和设计评审的写入命令带有所选 Plan 路径
    const writer = skillName === "plan-review" || skillName === "plan-design-review" ? `write-${skillName} "$PLAN_FILE"` : "write";
    const reportCheck = planning || skillName === "autoplan"
        ? "Confirm the report has a Runs / Status / Findings table and VERDICT, MODE, and SCOPE lines."
        : "Confirm the report has a Runs / Status / Findings table and a VERDICT line (with <AGENT> / CROSS-MODEL when applicable). In-body prose about outside voice or external review findings does not count.";
    let ledgerCheck: string;
    if (skillName === "autoplan") {
        ledgerCheck = `Use the \`ledgerPath\` and \`records\` returned by \`parax-review-log.ts write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"\` to confirm this Plan's batch was saved. \`ledgerPath\` identifies \`parax.db\` in the ParaX state root. Separately confirm the Case \`parax-review-log.ts write\` saved the \`plan-case-review\` record with \`via:"autoplan"\` and any applicable Case outside-voice record. If the Case record is missing, do not repeat the batch. Check the report's exact independent CASE link in the published snapshot.`;
    } else if (planning) {
        ledgerCheck = `Use this run's \`parax-review-log.ts ${writer}\` result or the ledger step's confirmation that all required records were saved.`;
    } else {
        ledgerCheck = `Confirm this run's \`parax-review-log.ts write\` succeeded and reuse the strict \`parax-review-log.ts read\` result obtained after that write. A validated empty array means no review history.`;
    }
    let scope: string;
    if (skillName === "plan-design-review") {
        scope = "If the design review found no UI in scope, skip the checks below. Publish and read back any confirmed changes to design references as the review requires.\n\n";
    } else if (skillName === "codex") {
        scope = "For this skill, the checks apply only to an authorized report published to the selected Plan. Skip them when this invocation calls for no Plan report. If a required publication failed or its outcome is still unknown, follow the report's recovery instructions and leave the dependent exit pending.\n\n";
    } else {
        scope = "";
    }
    return `## EXIT PLAN MODE GATE (BLOCKING)

If no Plan is selected for this invocation, skip the checks below.

${scope}Before leaving plan mode, check the results from this run. If a required item is missing or failed, finish only the missing work before exiting.

- Confirm that this run's report was published to the selected \`PLAN_FILE\`. If publication is uncertain,
  follow the report's recovery instructions first. Use the strict snapshot taken after the latest write to
  that Plan, normally \`REPORT_PLAN_SNAPSHOT\`. If publication is confirmed but you have no such snapshot,
  complete the strict readback with \`bun "\${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE"\`.
  If that read failed earlier, resolve its error before retrying it.
- Find this run's \`## PARAX REVIEW REPORT\` in the snapshot's \`body\`. The strict read has already verified that the report section
  is unique and last and that the Plan has no \`## PARAX CASE REPORT\` section.
- ${reportCheck}
- Check the report's final non-whitespace line. It must be the exact unbolded \`NO UNRESOLVED DECISIONS\`,
  or the last line of the final \`**UNRESOLVED DECISIONS:**\` block: a bullet for a current open item or
  \`+ N unresolved from prior reviews\` with N > 0. A bolded sentinel, trailing report prose, or a missing status fails this gate.
- ${ledgerCheck}${planning || skillName === "autoplan" ? `
  Reuse this run's \`REVIEW_OUTPUT\`: confirm that \`REVIEW_OUTPUT.dashboard\` was displayed before the report at \`REVIEW_OUTPUT.reportPath\` was published. Do not repeat a confirmed write or render a second report.` : ""}

A malformed, ambiguous, or unreadable ledger blocks exit. Report its error; do not treat it as empty history.
Leave plan mode only after the applicable checks pass.${host === "agy" ? " Use ask_question for pending choices and follow AGY’s native plan mode exit rules." : ""} Review prose elsewhere in the Plan does not replace the structured final report.`;
}
