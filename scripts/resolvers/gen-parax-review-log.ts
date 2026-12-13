/**
 * @fileoverview 构建规划评审台账的写入规则
 */

/**
 * 生成规划评审完成阶段的台账写入规则
 *
 * 供四个规划评审在生成仪表盘和报告前写入本轮记录
 * @param skillName Skill 名称
 * @returns 当前评审类型的台账字段和写入规则
 */
export function genParaxReviewLog(skillName: string): string {
    const identity = "For outside evidence, append optional `host` (current host) and `agent` (selected external agent) when known, in that order. Use codex, claude or agy. Never guess a missing host. The agent must differ from the host and match the external source.";
    const todoTiming = "Normally, save approved TODOs before this ledger write. If the host forbids writing project TODOs in Plan Mode, keep the approved items pending and continue with the ledger and report; save those TODOs after exiting Plan Mode without asking again.";
    const writeFailure = `If a write fails, report the actual error and retain the input. If the diagnostic establishes that
nothing was saved, say that this write did not save a record and skip the readback. Do not resend input the writer rejected as invalid.

If saving is uncertain, use \`read --branch\` on the original branch. Match the Plan, commit at the time
of the write, type, phase if present, and complete semantic values.
For an ordinary append, an older matching row alone does not confirm this write.
If the complete result is confirmed saved, use those records and continue without another write.
If reading fails, report the read error as well. If the original branch or the outcome of this write is unclear,
report saving as unconfirmed and pause only the steps that need this result. Keep earlier successful writes.

${skillName === "plan-design-review"
    ? "If the record was not saved, leave its dependent steps paused; do not retry automatically."
    : "Retry at most once, using the same valid input for the original Plan, branch, and commit, and only if the write was not saved and could now succeed. If the retry fails, apply the same readback rules; never write a third time. If the record is still missing, leave its dependent steps paused."}`;
    if (skillName === "plan-review") {
        return `### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`) after the selected Plan and phase tasks have been published. ${todoTiming}

Use the seven verified values from this run's Completion Summary for \`planReview\`.
Pass only the fields shown below. Every JSON object must follow the example's key order. Set \`outsideVoice\` to \`null\` when the pass is disabled or neither permitted attempt produced usable evidence;
otherwise provide \`source\`, \`findings\`, \`consensus_confirmed\`, and
\`consensus_disagree\`:

\`\`\`bash
printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<SCOPE_EXPANSION|SELECTIVE_EXPANSION|HOLD_SCOPE|SCOPE_REDUCTION>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write-plan-review "$PLAN_FILE" || exit $?
\`\`\`

A usable Outside Voice replaces \`null\` with
\`{"source":"<subagent-only|codex-only|claude-only|agy-only>","findings":N,"consensus_confirmed":0,"consensus_disagree":0}\`.
${identity}
There is at most one usable outside result, so both consensus counts are zero. The main \`issues_found\` count is every primary-review finding this round, including fixed ones, and excludes Outside Voice findings. The \`unresolved\` and \`critical_gaps\` counts include all
remaining decisions and gaps, including those raised by Outside Voice; neither is capped by main
\`issues_found\`. All counts are non-negative integers. Accepted plus deferred scope cannot exceed proposed scope, and \`HOLD_SCOPE\`
plus \`SCOPE_REDUCTION\` require all three scope counts to be zero.

TypeScript validates the selected \`PLAN_FILE\`, derives \`type\`, \`plan\`, \`phase\`, \`status\`,
\`ts\`, and \`commit\`, then atomically writes the main \`plan-review\` record and optional Plan-bound
\`outside-voice\` record in one transaction and returns the saved records; retain the actual success result.
Main status is \`clean\` only when both \`unresolved\` and
\`critical_gaps\` are zero; otherwise it is \`issues_open\`. Outside Voice status is \`clean\` when
\`findings\` is zero and \`issues_found\` otherwise. Standalone records never carry \`via\`, and
\`source:"unavailable"\` is never persisted.

An exact retry with the same Plan, commit, and semantic values reuses only the latest valid record within the last seven days for each review type and phase
in that Plan's history, and only when it belongs to the current branch. Otherwise publish a new record,
even when older history matches. Any invalid main or Outside Voice value
rejects the whole batch before publication. Readback covers every requested row in the batch;
an older matching row on the branch alone does not confirm reuse.

${writeFailure}

Downstream
consumers use the Ledger rather than the Plan report to determine whether Plan Review ran.`;
    }

    if (skillName === "plan-design-review") {
        return `### Review Log

If the Plan has no UI, skip this ledger write.

**PLAN MODE EXCEPTION — ALWAYS RUN:** For a Plan with UI, write the review to the ParaX state root even in Plan Mode.
After publishing the Plan and phase tasks, use the four verified values from the
Completion Summary. ${todoTiming} Pass only the fields shown below. Every JSON object must follow the example's key order:

\`\`\`bash
PLAN_DESIGN_REVIEW_INPUT='{"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}}'
printf '%s' "$PLAN_DESIGN_REVIEW_INPUT" |
  bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write-plan-design-review "$PLAN_FILE" || exit $?
\`\`\`

\`initial_score\` is Phase 2's whole-Plan score. \`overall_score\` is the whole-Plan score after
all seven passes and post-pass. Both are integers from 0–10. \`unresolved\` counts unanswered or
explicitly deferred pre-implementation design decisions. \`decisions_made\` counts user-confirmed
design decisions written into the published Plan. Counts are non-negative integers.

TypeScript strictly validates the input and exact Plan, derives \`type\`, \`ts\`, canonical Plan
basename, \`status\`, and current short \`commit\`, then writes the current branch's Review Log.
Status is \`clean\` when \`overall_score >= 8\` and \`unresolved = 0\`; otherwise \`issues_open\`.
This Review Log status is separate from the caller's design-complete requirements.

Retain the actual success result.

${writeFailure}

Only after the required record is confirmed saved, continue with the shared
Dashboard and Report from these frozen values.`;
    }

    const engineeringReview = skillName === "plan-eng-review";
    const caseReview = !engineeringReview;

    let counts: string;
    if (engineeringReview) {
        counts = `"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<FULL_REVIEW|SCOPE_REDUCED>"`;
    } else {
        counts = `"unresolved":N,"issues_found":N`;
    }

    let statusRule: string;
    if (engineeringReview) {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND 0 critical gaps; otherwise "issues_open".`;
    } else {
        statusRule = `- \`status\` — "clean" if 0 unresolved decisions AND no blocking findings remain; otherwise "issues_found".`;
    }

    let countLegend: string;
    if (engineeringReview) {
        countLegend = `- \`unresolved\` — all open decisions the user has not resolved, including those raised by the outside review.
- \`critical_gaps\` — all critical gaps still present after fixes are rechecked, including outside findings. Neither count is capped by primary \`issues_found\`.
- \`issues_found\` — total primary-review findings this round, including fixed ones; exclude outside findings.
- \`mode\` — FULL_REVIEW when this review retained scope, SCOPE_REDUCED when an accepted decision reduced it. Use this run's actual scope decisions, not another review's mode.`;
    } else {
        countLegend = `- \`unresolved\` — count of open decisions the user has not resolved.
- \`issues_found\` — total findings this round, including fixed ones.`;
    }

    return `### Ledger write

**PLAN MODE EXCEPTION — ALWAYS RUN:** This command writes review metadata to
the ParaX state root (\`\${PARAX_STATE_ROOT:-$HOME/.parax}/\`, user state, not project files) — the same place as
the preamble's own state writes. The Review Status dashboard and downstream steps that check
whether this review ran use this record.${engineeringReview ? `\n\nFor a separate usable Outside Voice, use subagent-only, codex-only, claude-only or agy-only and zero for both consensus counts. ${identity}` : ""}

${caseReview ? `After publishing the independent CASE, Plan and phase tasks, use this existing single-row writer. ${todoTiming} Case evidence does not grant Ship clearance and has no design score, engineering mode or nested batch object. Under Autoplan, the parent performs this separate write after final approval; it is not a sixth write-autoplan object.\n\n` : ""}Persist the review record before the dashboard and report. The write records the current branch in \`parax_reviews\` in the project \`index.db\`. \`read\` excludes \`spec-review\` metrics and merges plan-bound rows from every branch so this evidence
continues to match the selected project plan after a branch switch.

\`\`\`bash
echo '{"type":"${engineeringReview ? "plan-eng-review" : "plan-case-review"}","plan":"<basename>","status":"<clean|${engineeringReview ? "issues_open" : "issues_found"}>",${counts}}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write
\`\`\`

${engineeringReview ? "Use the verified counts and scope mode from this run's Completion Summary:" : "Substitute every placeholder from this run's actual findings:"}
- \`plan\` — the plan-file basename this review ran against (a plan review always
  has one; downstream scopes records to their plan by this field).
${statusRule}
${countLegend}
${caseReview ? '- `via` — omit it for standalone Case records. For an Autoplan Case main record, add `"via":"autoplan"` to the JSON sent to this same `write` command. The parent supplies the actual invocation source; the writer validates and preserves it.' : `- \`via\` — omit it: a run through this instruction is a standalone run, and absence
  of \`via\` means standalone. Reviews dispatched by autoplan are logged by autoplan's
  own block, which tags them \`"via":"autoplan"\`; the dashboard shows the tag when present.`}

parax-review-log write validates the semantic JSON, requires planning-review records to carry a valid
plan basename, then generates the timestamp and current commit before publication.

${writeFailure}

Downstream skills read the ledger record (not the REPORT) to decide
whether a review has run; an unlogged review equals an un-run review, regardless
of what the REPORT says.${caseReview ? `

After a usable independent review, write its actual Plan-bound outside result through the same existing
\`write\` command, separately from the main record:

\`\`\`bash
echo '{"type":"outside-voice","status":"<clean|issues_found>","plan":"<exact Plan basename>","phase":"plan-case-review","source":"<codex+subagent|claude+subagent|agy+subagent|codex-only|claude-only|agy-only|subagent-only>","findings":N,"consensus_confirmed":N,"consensus_disagree":N}' | bun "\${PARAX_ROOT}/bin/parax-review-log.ts" write
\`\`\`

${identity}
Set the outside record's status from its own findings: use \`clean\` for zero and \`issues_found\` otherwise.
Use the returned source and counts; a single usable source has zero consensus counts. No usable
result means no outside record. Keep the exact same Plan binding. Each write has its own real success
or failure; do not claim the main and outside writes form one atomic transaction.` : ""}`;
}
