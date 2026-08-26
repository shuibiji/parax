/**
 * @fileoverview 构建规划评审台账的写入规则
 */

/**
 * 生成规划评审完成阶段的台账写入规则
 *
 * 由 plan-review plan-design-review 和 plan-eng-review Skills 在仪表盘与报告前消费
 * @param skillName Skill 名称
 * @returns 当前评审类型的台账字段和写入规则
 */
export function genParaxReviewLog(skillName: string): string {
    const engineeringReview = skillName === "plan-eng-review";
    const designReview = skillName === "plan-design-review";

    let counts: string;
    if (engineeringReview) {
        counts = `"unresolved":N,"critical_gaps":N,"issues_found":N,"design_review_run_id":"<run-id-or-none>","approved_mockup_run_ids":[]`;
    } else if (designReview) {
        counts = `"unresolved":N,"issues_found":N,"visual_status":"<pass|fail|unchecked|unavailable>","design_review_run_id":"<run-id>","approved_mockup_run_ids":[]`;
    } else {
        counts = `"unresolved":N,"issues_found":N`;
    }

    let statusRule: string;
    if (engineeringReview) {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_found".`;
    } else if (designReview) {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions and no blocking design findings remain; otherwise "issues_found". Visual availability is reported separately.`;
    } else {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".`;
    }

    let countLegend: string;
    if (engineeringReview) {
        countLegend = `- \`unresolved\` — count of open decisions the user has not resolved.
- \`critical_gaps\` — count of critical gaps flagged in the Failure Modes dimension.
- \`issues_found\` — total findings this round, including fixed ones.
- \`design_review_run_id\` — the run ID from the exact \`design-read\` snapshot taken before engineering review, or \`none\` when the plan has no design run.
- \`approved_mockup_run_ids\` — the exact array from that same snapshot; replace the displayed empty array rather than leaving it empty when approved runs exist.`;
    } else if (designReview) {
        countLegend = `- \`unresolved\` — count of open design decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.
- \`visual_status\` — \`pass\`, \`fail\`, \`unchecked\`, or \`unavailable\`; never infer pass from missing inspection.
- \`design_review_run_id\` — the unique run marker written into the selected plan.
- \`approved_mockup_run_ids\` — run IDs for approved images, or an empty array when no image was approved.`;
    } else {
        countLegend = `- \`unresolved\` — count of open decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.`;
    }

    return `### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
\`~/.parax/\` (user config directory, not project files) — the same pattern as
the preamble's own \`~/.parax/\` writes. The Review Status dashboard and every
downstream ledger gate depend on this data; skipping this write breaks them.

Persist the review record before the dashboard and report. The write lands in the current
branch's JSONL file; \`read\` later merges plan-bound rows from every branch log so this evidence
continues to match the selected project plan after a branch switch.

\`\`\`bash
echo '{"type":"${skillName}","plan":"<basename>","ts":"<ISO-8601>","status":"<clean|issues_found>",${counts},"commit":"<short-sha>"}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute every placeholder from this run's actual findings:
- \`plan\` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
- \`ts\` — current ISO-8601 datetime.
${statusRule}
${countLegend}
- \`commit\` — output of \`git rev-parse --short HEAD\` (downstream compares it
  against the then-current HEAD to detect repository changes).
- \`via\` — omit it: a run through this instruction is a standalone run, and absence
  of \`via\` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them \`"via":"autoplan"\`; the dashboard shows the tag when present.
- \`risk_accepted\` (optional; only when the user knowingly accepts a risk without
  fixing): \`{by, reason, mitigations}\`. \`status\` stays \`issues_found\` (the finding
  is real); this block records a gated acceptance so downstream sees controlled risk.

parax-review-log write validates the JSON and requires planning-review records to carry a valid
plan basename before appending. All substituted fields remain this instruction's job.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.`;
}
