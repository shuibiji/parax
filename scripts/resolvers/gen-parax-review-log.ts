/**
 * @fileoverview 让评审把自己这一轮的结果记一笔到台账里。
 *
 * 台账写进 {branch}-reviews.jsonl。read 会保留当前分支的审计行,并把项目内所有带 plan
 * 字段的记录合并回来,所以计划切到另一分支后评审证据仍跟着 plan basename 走。它是下游
 * 判断"这个需求评审过没有、过没过"的唯一依据;PARAX REVIEW REPORT 只展示。
 *
 * 什么时候写:评审把发现逐条跟用户确认完、plan.md 正文也改完之后,先写台账,
 * 再打仪表盘、再写报告——后两步都是从这份台账里读出来的。
 *
 * 三个评审记的字段不一样,所以这个文件按 skill 生成各自的那条命令:
 * plan-eng-review 多记 critical_gaps 和它实际评过的 design run，plan-design-review 多记视觉状态和 design run 身份。
 *
 * 只管这三个评审。其余写台账的地方(review、codex、autoplan、外部意见、对抗步)
 * 各自在自己手册里带着写入块,不走这里。
 *
 * 模板里写 {{PARAX_REVIEW_LOG}},构建时换成这个函数的返回值。
 *
 * 消费方(3 个):
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 */
export function genParaxReviewLog(skillName: string): string {
    const eng = skillName === "plan-eng-review";
    const design = skillName === "plan-design-review";
    const counts = eng
        ? `"unresolved":N,"critical_gaps":N,"issues_found":N,"design_review_run_id":"<run-id-or-none>","approved_mockup_run_ids":[]`
        : design
            ? `"unresolved":N,"issues_found":N,"visual_status":"<pass|fail|unchecked|unavailable>","design_review_run_id":"<run-id>","approved_mockup_run_ids":[]`
            : `"unresolved":N,"issues_found":N`;
    const statusRule = eng
        ? `- \`status\` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_found".`
        : design
            ? `- \`status\` — "clean" if 0 unresolved decisions and no blocking design findings remain; otherwise "issues_found". Visual availability is reported separately.`
            : `- \`status\` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".`;
    const countLegend = eng
        ? `- \`unresolved\` — count of open decisions the user has not resolved.
- \`critical_gaps\` — count of critical gaps flagged in the Failure Modes dimension.
- \`issues_found\` — total findings this round, including fixed ones.
- \`design_review_run_id\` — the run ID from the exact \`design-read\` snapshot taken before engineering review, or \`none\` when the plan has no design run.
- \`approved_mockup_run_ids\` — the exact array from that same snapshot; replace the displayed empty array rather than leaving it empty when approved runs exist.`
        : design
            ? `- \`unresolved\` — count of open design decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.
- \`visual_status\` — \`pass\`, \`fail\`, \`unchecked\`, or \`unavailable\`; never infer pass from missing inspection.
- \`design_review_run_id\` — the unique run marker written into the selected plan.
- \`approved_mockup_run_ids\` — run IDs for approved images, or an empty array when no image was approved.`
            : `- \`unresolved\` — count of open decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.`;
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
