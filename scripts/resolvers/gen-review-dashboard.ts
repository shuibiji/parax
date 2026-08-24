/**
 * @fileoverview 评审状态速览段(注入文本)。
 *
 * 台账写完之后读回来,打一张表:各类评审最近一次跑成什么样,以及这份计划的需求闭没闭。
 * 判定只有两态——最近一条 review 记录 status 是 clean、在 7 天内、且 commit 与当前
 * HEAD 一致,才是"闸已过";其余一律"闸未过"(没跑过 / 跑了但有未决问题 / 太久没跑了 /
 * 评审后代码又有新提交,commit 与 HEAD 不一致)。不做四态细分:多出来的
 * 状态条件会互相覆盖,同一条记录能同时命中两个,判出来的结果就不可靠了。
 *
 * 本仓一个分支可挂多份计划,所以取数要分两种:带 plan 字段的记录(review /
 * plan-review / plan-design-review / plan-eng-review / plan-bound design-review)按当前计划过滤,
 * 不带 plan 字段的(adversarial-review / outside-voice / design-review-lite)保持当前分支取；
 * standalone design-review 只在没有当前计划时按分支展示。两种证据不能混成同一行。
 *
 * 消费方(模板写 {{REVIEW_DASHBOARD}},构建时替换成本函数返回的展示段):
 * - plan-review / plan-eng-review — 各自写完台账后读回来展示。计划文件报告段
 *   (PLAN_FILE_REVIEW_REPORT)紧跟其后,复用本段已经读出来的台账数据,不再读第二次。
 * - ship — Step 1 预检读回来看这个分支有没有清白的评审记录。
 *
 * token 名 REVIEW_DASHBOARD 读作"评审状态速览"。
 */
export function genReviewDashboard(_skillName: string): string {
    return `## Review Status

After writing the review record, read the ledger and print a status table:

\`\`\`bash
bun \${PARAX_ROOT}/bin/parax-review-log.ts read
\`\`\`

The output is JSON records followed by a \`---HEAD---\` marker and the current HEAD
commit hash. Parse the records BEFORE the marker as the ledger; take the line AFTER
it as the current HEAD (the staleness check below needs it — do not shell out for it
again).

**Which records feed which row.** Records carry a \`plan\` field only when the review
was bound to a plan:
- \`review\` / \`plan-review\` / \`plan-design-review\` / \`plan-eng-review\` — scope to the CURRENT plan: keep only
  records whose \`plan\` matches the current plan's basename. (Records from a different
  plan on the same branch, and standalone records with \`plan: "none"\`, are excluded —
  the basename is what prevents cross-plan misattribution.)
- \`design-review\` — with a current Plan, keep only rows whose \`plan\` matches it; without a
  current Plan, keep only branch-scoped rows with no Plan binding. Preserve the exact audit/report
  pointer in the displayed row.
- \`design-review-lite\` / \`adversarial-review\` / \`outside-voice\` — these carry NO \`plan\`
  field; they are branch-scoped by nature. Take the most recent per type on this branch.

Then take the most recent record per type from the set you just scoped, and ignore
records older than 7 days.

The outside-voice row is informational — it never affects the verdict below.
The \`plan-design-review\`, \`design-review\`, and \`design-review-lite\` rows are separate,
informational Design evidence. None grants ship clearance, replaces \`plan-eng-review\`, or replaces
the plan-scoped code \`review\` row.
\`codex-review\` records are advisory, not a pipeline phase — they get no table row here;
the plan file's \`## PARAX REVIEW REPORT\` (written below) re-surfaces them via its Codex
Review row and CODEX line.

**Source attribution:** If the most recent record for a type has a \`via\` field,
append it to the status label in parentheses. Example: \`plan-review\` with
\`via:"autoplan"\` shows as "clean (via autoplan)". Records without a \`via\` field
are standalone runs — show the bare status.

Note: \`autoplan-voices\` records are audit-trail-only (forensic cross-voice
consensus data). They get no table row and no consumer gates on them.

\`\`\`
+====================================================================+
|                         REVIEW STATUS                              |
+====================================================================+
| Review        | Runs | Last Run            | Status    | Stage     |
|---------------|------|---------------------|-----------|-----------|
| plan-review        |  1   | 2026-03-16 15:00    | clean     | plan      |
| plan-design-review |  1   | 2026-03-16 15:01    | clean     | plan(info)|
| plan-eng-review    |  1   | 2026-03-16 15:02    | clean     | plan(code)|
| design-review      |  1   | 2026-03-16 16:00    | issues    | rendered  |
| design-review-lite |  1   | 2026-03-16 16:08    | clean     | static    |
| review        |  1   | 2026-03-16 16:10    | clean     | post-impl |
| adversarial   |  1   | 2026-03-16 16:05    | clean     | always    |
| outside-voice |  1   | 2026-03-16 15:01    | clean     | plan      |
+====================================================================+
| VERDICT: CLEARED — clean review; plan and optional CASE accepted |
+====================================================================+
\`\`\`

**Verdict (two states): CLEARED / NOT CLEARED — clearance for /ship. /review grants
clearance; /ship delivers (merge base, version, push, PR).**
Judge from the raw records you parsed above — no derived fields, no pre-computed verdict:

Before judging a plan-scoped review row, determine whether the current selected plan has an
embedded CASE by running \`parax-plan-artifact.ts case-read\` against that exact plan. Exit 0 means
CASE is present; validate the same plan with \`parax-case-validate.ts\` before using the review row.
Exit 3 means absent. Any other result or validation failure means the plan artifact is unreadable or
invalid and therefore NOT CLEARED. Do not look for a separate case file.

- **CLEARED** — the most recent plan-scoped \`review\` record has \`status: "clean"\`, is
  within 7 days, its \`commit\` matches the current HEAD from the \`---HEAD---\` trailer,
  AND — when CASE is present — its non-empty \`cases\` array has one entry per scenario with
  both \`implemented: true\` and \`asserted: true\`. The branch is cleared for /ship.
- **NOT CLEARED** — anything else. Say which:
  - no \`review\` record for this plan → the plan still needs review;
  - the most recent one is \`issues_found\` → blocking findings remain;
  - it is older than 7 days → stale by time;
  - **its \`commit\` is not the current HEAD** → code landed after that review; what it
    cleared is not what is on the branch now. A clean review of an older commit does not
    clear the commits that followed it.
  - **some \`cases\` entry has \`implemented: false\`** → a scenario the plan asked for was
    never built. Name each one by its \`id\`. \`status: "clean"\` does not cover this: that
    field reports whether the code that EXISTS has findings, so a scenario nobody wrote
    produces no finding at all.
  - **some \`cases\` entry has \`asserted: false\`** → the scenario was built but no test
    fails when its Then is broken. Name each one by its \`id\`. Shipping it means the
    behaviour is unguarded from the next commit onward.

  A record with no \`cases\` field is allowed only when the selected plan has no embedded CASE.
  When CASE exists, a missing or empty \`cases\` array is NOT CLEARED: the required scenario walk
  did not happen. CASE absence never waives the full-plan review; that remains primary.

  List what the plan still needs (plan-review / plan-eng-review at the plan stage; review to clear).

**Standalone reviews grant no plan-scoped clearance.** A \`review\` record with \`plan: "none"\`
is an audit trail — it never produces CLEARED (this verdict is plan-scoped; a plan-less
/ship run relies on its own pre-merge review instead). If every \`type: "review"\` record on
this branch is standalone, render "VERDICT: NOT CLEARED — no plan-scoped review on this
branch."

**Staleness detection:**
After displaying the table, check whether any shown review may be stale:
- For each row whose record has a \`commit\` field: compare it against the HEAD you read
  from the \`---HEAD---\` trailer. If they differ, count the commits since:
  \`git rev-list --count <stored-commit>..HEAD\`.
  Display: "Note: {type} review from {date} may be stale — {N} commits since review."
- For records without a \`commit\` field (legacy rows): display "Note: {type} review from
  {date} has no commit tracking — consider re-running for accurate staleness detection."
- If every shown record matches the current HEAD, display no staleness notes.`;
}
