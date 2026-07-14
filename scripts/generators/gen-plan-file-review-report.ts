/**
 * @fileoverview 把评审结果写成一段人能读的报告,追加到 plan.md 末尾。
 *
 * 台账是给机器读的,这段是给人读的:任何人打开 plan.md 就能看见这份计划被审过
 * 几轮、结果如何。内容是一张三行表(计划评审 / 技术评审 / Codex)、一行裁决,
 * 最后一行必须是遗留决定的状态。
 *
 * 数据从哪来:历史评审只从台账记录里取,不许凭记忆填;只有这一轮自己刚审出来的
 * 发现,才允许拿会话里的一手内容补细节。
 *
 * 怎么写进去:先把旧的那段整段删掉,再把新的追加到文件最末尾——不是就地替换。
 * 这么绕是为了保证报告**永远是文件的最后一个 ## 标题**:退出计划模式前的检查门
 * 就是靠"最后一个标题是不是它"来判断报告写了没有。就地替换的话,旧报告在文件
 * 中间,新报告也就留在中间,那道门直接失效。
 *
 * 模板里写 {{PLAN_FILE_REVIEW_REPORT}},构建时换成这个函数的返回值。
 *
 * 消费方(3 个):
 * - plan-review
 * - plan-eng-review
 * - codex
 */
export function genPlanFileReviewReport(): string {
  return `## Plan File Review Report

After the ledger has been read back in the step above (the Review Status dashboard
in the plan reviews, or this skill's own ledger-read step), also update
**plan.md** itself so review status is visible to anyone reading the plan.

### Detect the plan file

1. Use the plan.md this run already located (the branch plan from the plan check
   in Step 0, or this skill's own plan-detection block above).
2. If this invocation never located one (e.g. a consult against a diff with no
   plan), skip this section silently — not every review runs against a plan.

### Generate the report

Read the review log output you already have from the ledger-read step above.
Parse the JSON array output (the records before \`---HEAD---\`). Each review
type logs different fields:

- **plan-review**: \`status\`, \`unresolved\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues"
- **plan-eng-review**: \`status\`, \`unresolved\`, \`critical_gaps\`, \`issues_found\`, \`commit\`
  → Findings: "{issues_found} issues, {critical_gaps} critical gaps"
- **review** (diff-scoped code review; can occupy the Eng Review row as "(DIFF)"):
  \`status\`, \`issues_found\`, \`critical\`, \`informational\`, \`quality_score\`, \`commit\`
  → Findings: "{issues_found} issues, quality {quality_score}/10"
- **codex-review**: \`status\`, \`gate\`, \`findings\`, \`findings_fixed\`
  → Findings: "{findings} findings, {findings_fixed}/{findings} fixed"

All fields needed for the Findings column are present in the ledger records.
For the review you just completed, you may use richer details from your own findings
in this conversation. For prior reviews, use the JSONL fields directly — they contain
all required data.

Produce this markdown table:

\\\`\\\`\\\`markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review  | \`/plan-review\`     | Direction, premises, scope     | {runs} | {status} | {findings} |
| Eng Review   | \`/plan-eng-review\` | Implementation contract, tests | {runs} | {status} | {findings} |
| Codex Review | \`/codex review\`    | Independent 2nd opinion        | {runs} | {gate}  | {findings} |
\\\`\\\`\\\`

**Plan Review row** — aggregate \`type:"plan-review"\` entries for the current plan
basename. **Eng Review row** — first scope both types to the current plan basename
(exclude \`plan:"none"\` and other plans' records — the same rule the Review Status
closure judgment uses), then show whichever is more recent between \`type:"plan-eng-review"\`
and \`type:"review"\` (the diff-scoped code review), appending "(PLAN)" or "(DIFF)" to
the status to distinguish. **Codex Review row** — aggregate \`type:"codex-review"\` entries for this
branch (codex records carry no plan field — a consult against a diff has no plan;
scoping by branch keeps the row visible). Render the \`gate\` field (PASS | FAIL |
advisory) in the Status column.

Below the table, add these lines. **CODEX** and **CROSS-MODEL** are optional (omit when
empty); **VERDICT** is always present:

- **CODEX:** (only if codex-review ran) — one-line summary of codex findings
- **CROSS-MODEL:** (only if both Claude and Codex reviews exist) — overlap analysis
- **VERDICT:** list reviews that are CLEAR (e.g., "Plan + Eng CLEARED — ready to implement").
  If Eng Review is not CLEAR, append "eng review required".

**Unresolved-decisions status (MANDATORY — never omitted; the report's final non-whitespace
line).** After VERDICT, end the report (content under the \`## PARAX REVIEW REPORT\`
heading — a bold label, never a new \`## \` heading; exempt from the "omit when empty"
rule) with exactly one: the exact unbolded line \`NO UNRESOLVED DECISIONS\` (a bolded one
does NOT count), OR a \`**UNRESOLVED DECISIONS:**\` header + one bullet per open item
(last bullet = final line; add \`+ N unresolved from prior reviews\` only when N > 0).
This avoids double-counting: list THIS review's open items from context; for prior reviews
sum \`unresolved\` over the latest fresh row of each type that records it — plan-review and
plan-eng-review only; \`review\` / \`codex-review\` / \`outside-voice\` / \`adversarial-review\`
carry no \`unresolved\` field, so they contribute nothing here (dashboard 7-day window, records
scoped to the current plan basename first — same exclusion as the table rows) after you
DROP the current type's row; emit the sentinel only when both are zero.

### Write to the plan file

**PLAN MODE EXCEPTION — ALWAYS RUN:** This writes to the plan file, which is the one
file you are allowed to edit in plan mode. The plan file review report is part of the
plan's living status.

The report must always be the LAST section of the plan file — never mid-file.
Use a single delete-then-append flow:

1. Read the plan file (Read tool) to see its full current content. Search the read
   output for a \`## PARAX REVIEW REPORT\` heading anywhere in the file.
2. If found, use the Edit tool to DELETE the entire existing section. Match from
   \`## PARAX REVIEW REPORT\` through either the next \`## \` heading or end of
   file, whichever comes first. Replace with the empty string. This applies
   regardless of where the section currently lives — mid-file deletion is
   intentional, not a special case. If the Edit fails (e.g., concurrent edit
   changed the content), re-read the plan file and retry once.
3. After the delete (or skipped, if no section existed), append the new
   \`## PARAX REVIEW REPORT\` section at the END of the file. Use the Edit
   tool to match the file's current last paragraph and add the section after it,
   or use Write to re-emit the whole file with the section at the end.
4. Verify with the Read tool that \`## PARAX REVIEW REPORT\` is the last
   \`## \` heading in the file before continuing. If it isn't, repeat steps
   2-3 once.

Do NOT replace the section in place. The "replace mid-file" path is what allowed
prior versions to leave the report mid-file when an older report already lived
there — the user then sees a plan whose review report is not at the bottom and
(correctly) rejects it.`;
}
