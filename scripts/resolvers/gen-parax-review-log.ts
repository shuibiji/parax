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
    if (skillName === "plan-review") {
        return `### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
\`~/.parax/\` after the selected Plan, phase tasks, and accepted TODOs have been published.

Pass one closed batch object in this exact field order. \`planReview\` contains the seven main-review
values. Set \`outsideVoice\` to \`null\` only when neither Outside Voice produced usable evidence;
otherwise provide exactly \`source\`, \`findings\`, \`consensus_confirmed\`, and
\`consensus_disagree\`:

\`\`\`bash
printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write-plan-review "$PLAN_FILE" || exit $?
\`\`\`

A usable Outside Voice replaces \`null\` with
\`{"source":"<codex+subagent|subagent-only|codex-only>","findings":N,"consensus_confirmed":N,"consensus_disagree":N}\`.
Only \`codex+subagent\` may have non-zero consensus counts; both counts are zero for either
single-source value. The main \`issues_found\` count excludes Outside Voice findings. All counts are
non-negative integers. Accepted plus deferred scope cannot exceed proposed scope, and \`HOLD_SCOPE\`
plus \`SCOPE_REDUCTION\` require all three scope counts to be zero.

TypeScript validates the selected \`PLAN_FILE\`, derives \`type\`, \`plan\`, \`phase\`, \`status\`,
\`ts\`, and \`commit\`, then atomically writes the main \`plan-review\` record and optional Plan-bound
\`outside-voice\` record in one transaction. Main status is \`clean\` only when both \`unresolved\` and
\`critical_gaps\` are zero; otherwise it is \`issues_open\`. Outside Voice status is \`clean\` when
\`findings\` is zero and \`issues_found\` otherwise. Standalone records never carry \`via\`, and
\`source:"unavailable"\` is never persisted.

An exact retry with the same Plan, commit, and semantic values returns the existing records instead
of appending duplicates. Any invalid main or Outside Voice value rejects the whole batch before
publication. Retry a failed write once, then STOP and report the concrete error. Downstream
consumers use the Ledger rather than the Plan report to determine whether Plan Review ran.`;
    }

    if (skillName === "plan-design-review") {
        return `### Review Log

After publishing and strictly reading the Plan, phase tasks, and approved TODOs, use the four frozen
Completion Summary numbers. Pass only this closed semantic object:

\`\`\`bash
PLAN_DESIGN_REVIEW_INPUT='{"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}}'
printf '%s' "$PLAN_DESIGN_REVIEW_INPUT" |
  bun \${PARAX_ROOT}/bin/parax-review-log.ts write-plan-design-review "$PLAN_FILE" || exit $?
\`\`\`

\`initial_score\` is Phase 2's whole-Plan score. \`overall_score\` is the whole-Plan score after
all seven passes and post-pass. Both are integers from 0–10. \`unresolved\` counts unanswered or
explicitly deferred pre-implementation design decisions. \`decisions_made\` counts user-confirmed
design decisions written into the published Plan. Counts are non-negative integers.

TypeScript strictly validates the input and exact Plan, derives \`type\`, \`ts\`, canonical Plan
basename, \`status\`, and current short \`commit\`, then writes the current branch's Review Log.
Status is \`clean\` when \`overall_score >= 8\` and \`unresolved = 0\`; otherwise \`issues_open\`.
This does not replace the separate requirement that all seven passes reach 8 for design-complete.

No UI writes no row. A failed write stops before Dashboard and Report. Retain the actual success
result; do not append a successful row again or replay an unconfirmed write as if nothing was saved.
Continue with Decision Log, then the shared Dashboard and Report from these frozen values.`;
    }

    const engineeringReview = skillName === "plan-eng-review";

    let counts: string;
    if (engineeringReview) {
        counts = `"unresolved":N,"critical_gaps":N,"issues_found":N,"design_review_run_id":"<run-id-or-none>","approved_mockup_run_ids":[]`;
    } else {
        counts = `"unresolved":N,"issues_found":N`;
    }

    let statusRule: string;
    if (engineeringReview) {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_found".`;
    } else {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".`;
    }

    let countLegend: string;
    if (engineeringReview) {
        countLegend = `- \`unresolved\` — count of open decisions the user has not resolved.
- \`critical_gaps\` — count of critical gaps still present after fixes are applied and rechecked.
- \`issues_found\` — total findings this round, including fixed ones.
- \`design_review_run_id\` — the run ID from the exact \`read-revision\` snapshot's \`designEvidence\`, or \`none\` when the plan has no design run.
- \`approved_mockup_run_ids\` — the exact array from that same snapshot; replace the displayed empty array rather than leaving it empty when approved runs exist.`;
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
echo '{"type":"${skillName}","plan":"<basename>","status":"<clean|issues_found>",${counts}}' | bun \${PARAX_ROOT}/bin/parax-review-log.ts write
\`\`\`

Substitute every placeholder from this run's actual findings:
- \`plan\` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
${statusRule}
${countLegend}
- \`via\` — omit it: a run through this instruction is a standalone run, and absence
  of \`via\` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them \`"via":"autoplan"\`; the dashboard shows the tag when present.

parax-review-log write validates the semantic JSON, requires planning-review records to carry a valid
plan basename, then generates the timestamp and current commit before publication.

Write fails -> retry once. Still fails -> stop and tell user the ledger was not
written. Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.`;
}
