/**
 * @fileoverview 计划完成度审计段(注入文本),两个消费方共用一份。
 *
 * 审代码质量之前先核账:plan.md 里每条说要做的事,实现里到底做了没——文件被碰过
 * 不算证据,计划描述的那个功能必须真的在。流程:从 plan.md 抽出所有可执行条目
 * (勾选框/编号步骤/祈使句/文件级说明/测试要求/数据模型,上限 50 条)→ 先分类
 * "这条怎么才能验得动"(diff 能证的 / 在兄弟仓的 / 在外部系统的 / 要求文件长
 * 某个样子的),diff 天生看不见仓外的事,不分类就会把没法验的当成做完的 →
 * 对着分支 diff 逐条判 DONE/PARTIAL/NOT DONE/CHANGED/UNVERIFIABLE,判 DONE 要
 * 苛刻、判"换了做法但目标达成"要宽、拿不准宁可判没法验。
 *
 * 两种模式,四段共用、其余各自分叉:
 * - 共用(逐字同一份):抽条目、验证方式、对着 diff 核、输出格式。这四段决定
 *   "数出哪些条目、怎么判、怎么报",两边必须一致——否则同一个计划两边给出
 *   不同结论,这正是把它们收进一个函数的原因。
 * - review 分叉:没有计划文件时换意图源(commit/TODOS/PR)、缺口查原因、计划
 *   来源的缺口落经验记录、结果回头增强范围漂移步、闸把 NOT DONE 变 ASK 发现。
 * - ship 分叉:计划文件定位与"没有就整步跳过"、发布闸(NOT DONE 逐条问、
 *   UNVERIFIABLE 一条一条确认)、任务 Verify 字段的实跑。
 *
 * ship 只问"计划里说要交的活交齐了没",不做验收判定——验收标准(用例场景)由
 * review 逐场景核,不在这里数。契约里的错误返回是要写的代码,算活,ship 单列
 * 一条抓它(它是陈述句形态,通用的祈使句规则未必抓得住)。
 *
 * 消费方:
 * - {{REVIEW_COMPLETION_AUDIT}} → review,排在范围漂移步之后、主审计步之前;
 *   两段互相咬合:范围漂移先跑(带"结果可用则并入"的兜底),本段跑完回头补全。
 * - {{SHIP_COMPLETION_AUDIT}} → ship 的 plan-completion 分段,Step 8。
 * plan 系评审不带:计划还没实现,无"交付 vs 计划"可核。
 */

export type CompletionAuditMode = "ship" | "review";

/* ─────────────── 共用片段:两种模式逐字相同 ─────────────── */

/** 抽条目的匹配规则 + 忽略清单 + 上限。两边必须同一套,否则数出的条目不同。 */
const EXTRACTION_MATCHERS = `Read plan.md. Extract every item that describes work to be done. Look for:

- **Checkbox items:** \`- [ ] ...\` or \`- [x] ...\`
- **Numbered steps** under implementation headings: "1. Create ...", "2. Add ..."
- **Imperative statements:** "Add X to Y", "Create a Z service", "Modify the W controller"
- **File-level specifications:** "New file: path/to/file.ts", "Modify path/to/existing.rb"
- **Test requirements:** "Test that X", "Add test for Y", "Verify Z"
- **Data model changes:** "Add column X to table Y", "Create migration for Z"

**Ignore:**
- Context/Background sections
- Questions and open items (marked with ?, "TBD", "TODO: decide")
- Review report sections
- Explicitly deferred items ("Future:", "Out of scope:", "NOT in scope:", "P2:", "P3:", "P4:")

**Cap:** Extract at most 50 items. If the plan has more, note: "Showing top 50 of N plan items."`;

const VERIFICATION_MODE = `### Verification Mode

Before judging completion, classify HOW each item can be verified. The diff alone cannot prove every kind of work. Items outside the current repo or system are structurally invisible to \`git diff\`.

- **DIFF-VERIFIABLE** — A code change in this repo would show in the branch diff. Examples: "add UserService" (file appears), "validate input X" (validation logic appears).
- **CROSS-REPO** — Item names a file or change in a sibling repo (e.g., \`other-repo/docs/file.md\`). The current diff CANNOT prove this.
- **EXTERNAL-STATE** — Item names state in an external system: DNS, env vars, a SaaS allowlist, third-party config. The current diff CANNOT prove this.
- **CONTENT-SHAPE** — Item requires a file to follow a specific convention or format. If the file is in this repo: diff-verifiable. If in another repo or system: see CROSS-REPO / EXTERNAL-STATE.

**Verification dispatch:**

- **DIFF-VERIFIABLE** → cross-reference against diff (next section).
- **CROSS-REPO** → if the sibling repo is reachable on disk (try \`~/Development/<repo>/\`, \`~/code/<repo>/\`, the parent of the current repo), run \`[ -f <path> ]\` to check file existence. File exists → DONE (cite path). File missing → NOT DONE (cite path). Path unreachable → UNVERIFIABLE (cite what needs manual check).
- **EXTERNAL-STATE** → UNVERIFIABLE. Cite the system and the specific check the user must perform.
- **CONTENT-SHAPE in another repo** → if the file exists, scan the target repo's \`package.json\` for any script matching \`validate-*\`, \`lint-*\`, \`check-*\`, or similar. If found, invoke it with the relevant path argument; for a multi-target validator (one run covers all targets, e.g. \`--all\`), run it once and reconcile per-item from the output. A passing validator promotes the item from UNVERIFIABLE to DONE; a failing one demotes to NOT DONE. No validator available: classify UNVERIFIABLE and cite both the file path and the convention to confirm.

**Path concreteness rule.** If a plan item names a *concrete filesystem path* (absolute, \`~/...\`, or \`<sibling-repo>/<file>\`), it MUST be classified DONE or NOT DONE based on \`[ -f <path> ]\`. UNVERIFIABLE is only valid when the path is genuinely abstract ("Cloudflare DNS", "Supabase allowlist") or the sibling root is unreachable on this machine. "I don't want to check" is not unreachable.

**Honesty rule.** Do NOT classify an item as DONE just because related code shipped. Code that *handles* a deliverable is not the deliverable. Shipping a markdown-extraction library is not the same as shipping the markdown file. When in doubt between DONE and UNVERIFIABLE, prefer UNVERIFIABLE — better to surface a confirmation prompt than silently miss a deliverable.`;

const CROSS_REFERENCE = `### Cross-Reference Against Diff

Run \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")\`.

- \`DIFF_BASE\` non-empty → \`git diff "$DIFF_BASE" -p\` and \`git log "$DIFF_BASE"..HEAD --oneline\`
  (this branch's commits since diverging from base).
- \`DIFF_BASE\` EMPTY (base unresolvable) → the branch diff is UNKNOWN, not empty. Do NOT fall
  back to \`git diff HEAD\` and treat the result as the branch: an empty diff there would mark
  every DIFF-VERIFIABLE plan item NOT DONE and report a delivery gap that does not exist. Scope
  this ONLY to DIFF-VERIFIABLE items — their verification depended on the branch diff, which is
  now unavailable: say "diff base unresolvable — cannot verify these against the branch diff",
  classify each UNVERIFIABLE (not NOT DONE), and let the UNVERIFIABLE path below ask the user.
  CROSS-REPO and EXTERNAL-STATE items do NOT depend on the diff — keep verifying them by their
  own dispatch (the Path concreteness rule still applies: a reachable concrete path is checked
  with \`[ -f <path> ]\` and classified DONE/NOT DONE, not swept into UNVERIFIABLE).

For each extracted plan item, run the verification dispatch, then classify:

- **DONE** — Clear evidence the item shipped. Cite the specific file(s) in the diff, or the verified path that exists for CROSS-REPO items.
- **PARTIAL** — Some work exists but is incomplete (e.g., model created but controller missing).
- **NOT DONE** — Verification produced negative evidence (file absent, code absent in diff, sibling-repo file confirmed absent).
- **CHANGED** — The item was implemented using a different approach than the plan described, but the same goal is achieved. Note the difference.
- **UNVERIFIABLE** — The diff and any reachable sibling check cannot prove or disprove this. Always applies to EXTERNAL-STATE items and CROSS-REPO items where the sibling repo isn't reachable.

**Be conservative with DONE** — require clear evidence. A file being touched is not enough; the specific functionality described must be present.
**Be generous with CHANGED** — if the goal is met by different means, that counts as addressed.
**Be honest with UNVERIFIABLE** — better to surface 5 items the user must manually confirm than silently classify them DONE.`;

/** 分组规则。抽条目那一步已经给每条打了 CODE|TEST|MIGRATION|CONFIG|DOCS,
 *  输出就按它分组——分类打了不用,读的人还是看不出"测试写了没""迁移建了没"。
 *  两种模式逐字同一份:分组标准不一致会让同一个计划在两边报出不同的结构。 */
const GROUPING = `Group items by the category assigned during extraction — a flat list buries
the two categories most often silently skipped:

- \`TEST\` → **Test Items**. A feature shipped without its planned test is not done; merged
  into Implementation Items it reads as one more line among many.
- \`MIGRATION\` → **Migration Items**. A migration that was never written fails at deploy,
  not in the diff, so it needs its own group to be visible before shipping.
- \`CODE\`, \`CONFIG\`, \`DOCS\` → **Implementation Items**.
- Anything classified CROSS-REPO or EXTERNAL-STATE → **Cross-Repo / External Items**,
  regardless of its category. How it is verified matters more than what kind of work it is.

Emit a group only when it has items — an empty \`## Migration Items\` heading reads as a
finding ("migrations missing") when it actually means the plan named none.`;

/** 输出格式。骨架两边一样;来源标签只有 review 用得上——ship 没有计划文件就整步
 *  跳过了,不存在推断来源的条目,模板里留着那一支会引诱模型凭空造条目。 */
const output = (mode: CompletionAuditMode): string => mode === "review"
    ? `### Output

Header names the source. Every item line carries its source tag: \`(plan)\` for items
stated in plan.md, \`(fallback)\` for intent inferred from commits / TODOS.md / the PR
body — a reader must be able to tell a stated commitment from an inferred one at a glance.

${GROUPING}

\`\`\`
COMPLETION AUDIT — source: {plan <path> | fallback (commits/TODOS/PR)}
═══════════════════════════════

## Implementation Items
  [DONE]      (plan)     Create UserService — src/services/user.ts (+142)
  [PARTIAL]   (plan)     Add validation — model validates, controller checks missing
  [NOT DONE]  (plan)     Add caching layer — no cache changes in diff
  [CHANGED]   (plan)     "Redis queue" → implemented with the existing job runner
  [NOT DONE]  (fallback) commit says "add rate limiting" — no limiter in the diff

## Test Items
  [DONE]      (plan)     Test invalid-token rejection — test/auth.test.ts (+38)
  [NOT DONE]  (plan)     Test the rate-limit path — no test touches the limiter

## Migration Items
  [DONE]      (plan)     Add \`last_seen_at\` to users — db/migrate/20260204_add_last_seen.rb
  [PARTIAL]   (plan)     Backfill existing rows — migration adds the column, no backfill step

## Cross-Repo / External Items
  [DONE]      (plan)     sibling-repo has /docs/dashboard.md — verified at ~/Development/sibling-repo/docs/dashboard.md
  [UNVERIFIABLE] (plan)  DNS-only on api.example.com — external system, manual check required
  ─────────────────────────────────
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
\`\`\``
    : `### Output

${GROUPING}

\`\`\`
COMPLETION AUDIT — plan: <path>
═══════════════════════════════

## Implementation Items
  [DONE]         Create UserService — src/services/user.ts (+142)
  [PARTIAL]      Add validation — model validates, controller checks missing
  [NOT DONE]     Add caching layer — no cache changes in diff
  [CHANGED]      "Redis queue" → implemented with the existing job runner

## Test Items
  [DONE]         Test invalid-token rejection — test/auth.test.ts (+38)
  [NOT DONE]     Test the rate-limit path — no test touches the limiter

## Migration Items
  [DONE]         Add \`last_seen_at\` to users — db/migrate/20260204_add_last_seen.rb
  [PARTIAL]      Backfill existing rows — migration adds the column, no backfill step

## Cross-Repo / External Items
  [DONE]         sibling-repo has /docs/dashboard.md — verified at ~/Development/sibling-repo/docs/dashboard.md
  [UNVERIFIABLE] DNS-only on api.example.com — external system, manual check required
  ─────────────────────────────────
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
\`\`\``;

/* ─────────────── review 分叉 ─────────────── */

const REVIEW_HEAD = `## Plan Completion Audit

Before judging code quality, confirm every actionable item in plan.md actually shipped. A
file being touched is not proof — the specific functionality described must be present.

### Pick the intent source

**Branch this FIRST — it decides where the items come from.**

- **plan.md exists on this branch** → source = PLAN. Go to "Extract from the plan".
- **No plan.md** (standalone review) → source = FALLBACK. Go to "Extract from fallback sources".

Whichever source you land on, every item you extract carries its source. The classification,
investigation, gate, and output below are the SAME for both — only the confidence differs.

### Extract from the plan

${EXTRACTION_MATCHERS}

**Plan has no extractable items** → the plan cannot be the source. Fall through to the
fallback sources below rather than skipping the audit.

### Extract from fallback sources

Standalone review (or a plan with no actionable items) — there is no item list to complete
against, but the branch still carries intent. Read these three, in order:

1. **Commit messages:**
   \`\`\`bash
   DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
   if [ -n "$DIFF_BASE" ]; then
     git log "$DIFF_BASE"..HEAD --oneline
   else
     # Base unresolvable. Never run git log with an empty DIFF_BASE — git reads the
     # resulting "..HEAD" as HEAD..HEAD and prints nothing, exit 0. The intent source
     # would go silently blank and the audit would skip itself for the wrong reason.
     echo "diff base unresolvable — showing the last 20 commits; some may predate this branch"
     git log -20 --oneline
   fi
   \`\`\`
   - Commits with actionable verbs ("add", "implement", "fix", "create", "remove",
     "update") are intent signals — extract the intent BEHIND the commit, not its
     literal words.
   - Skip the noise: "WIP", "tmp", "squash", "merge", "chore", "typo", "fixup".
2. **TODOS.md** (repo root, if it exists): items related to this branch or dated recently.
3. **PR description:** \`gh pr view --json body --jq .body 2>/dev/null || true\`

**None of the three yields anything** (no commits on the branch, no TODOS.md, no PR — e.g. a
worktree-only review): skip the audit entirely. Print "No intent sources — skipping completion
audit." and emit nothing to the Verdict Gate.

For each item, note:
- The item text (verbatim or concise summary)
- Its category: CODE | TEST | MIGRATION | CONFIG | DOCS
- **Its source: \`plan\` or \`fallback\`.** Fallback items are inferred intent, not a stated
  commitment — they are lower confidence, and every place an item is reported below must
  carry this label.`;

const REVIEW_TAIL = `### Investigation Depth

For each PARTIAL or NOT DONE item, investigate WHY:

1. Check \`git log <base>..HEAD --oneline\` for commits that suggest the work was started, attempted, or reverted
2. Read the relevant code to understand what was built instead
3. Determine the likely reason from this list:
   - **Scope cut** — evidence of intentional removal (revert commit, removed TODO)
   - **Context exhaustion** — work started but stopped mid-way (partial implementation, no follow-up commits)
   - **Misunderstood requirement** — something was built but it doesn't match what the plan described
   - **Blocked by dependency** — plan item depends on something that isn't available
   - **Genuinely forgotten** — no evidence of any attempt

Output for each discrepancy — carry the item's source tag here too, so a reader can tell a
broken promise from an unmet inference:
\`\`\`
DISCREPANCY: {PARTIAL|NOT_DONE} | ({plan|fallback}) {item} | {what was actually delivered}
INVESTIGATION: {likely reason with evidence from git log / code}
IMPACT: {HIGH|MEDIUM|LOW} — {what breaks or degrades if this stays undelivered}
\`\`\`

### Learnings Logging

**Branch on the item's \`source\` tag, not on whether a plan file exists** — a plan with no
actionable items falls through to the fallback sources, and those items are inferred intent,
not a stated commitment.

- Item source is \`plan\` → log a learning so future sessions know this pattern occurred:

\`\`\`bash
printf '%s' '{"skill":"review","type":"pitfall","key":"plan-delivery-gap-<kebab-summary>","insight":"Planned X but delivered Y because Z","confidence":8,"source":"observed","files":["<plan-file-path>"]}' | bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts log
\`\`\`

Replace \`<kebab-summary>\` with a short kebab-case description of the gap.

- Item source is \`fallback\` → do NOT log. Commit-derived and TODOS-derived discrepancies
  are informational in the review output but too noisy for durable memory.

### Integration with Scope Drift Detection

Completion results augment the Scope Drift step (whichever source the items came from):

- **NOT DONE items** become additional evidence for **MISSING REQUIREMENTS** in the scope drift report.
- **Items in the diff that don't match any plan item** become evidence for **SCOPE CREEP** detection.
- **HIGH-impact discrepancies** trigger AskUserQuestion — show the investigation
  findings, then offer: A) Stop and implement the missing items now,
  B) Continue anyway — record each as a P1 TODO in TODOS.md,
  C) These items were intentionally dropped — remove from scope.
- **If B: actually write the deferral.** Append one line per item to \`TODOS.md\` in the
  repo root (create the file if it doesn't exist). Cite the item's real origin — a fallback
  item was never in a plan, so do not claim one:
  - source \`plan\` → \`- [ ] P1: <item> — deferred from plan: <plan-file>\`
  - source \`fallback\` → \`- [ ] P1: <item> — deferred from branch intent (commit/TODOS/PR)\`

  A deferral that never lands in TODOS.md is a silent drop, not a deferral.

Update the scope drift output with the completion context. The \`Source\` line names where the
intent came from — omit the \`Plan\` line entirely when there is no plan file:

\`\`\`
Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]
Source: [plan | fallback (commits/TODOS/PR) — lower confidence]
Intent: <1-line summary of what was requested, from that source>
Plan: <plan file path>          ← only when Source is plan
Delivered: <1-line summary of what the diff actually does>
Items: N DONE, M PARTIAL, K NOT DONE
[If NOT DONE: list each missing item with investigation]
[If scope creep: list each out-of-scope change not in the plan]
\`\`\``;

const REVIEW_GATE = `### Gate

- **NOT DONE items** → these were planned but are missing. Carry each into the Verdict Gate
  as an ASK finding; a core item NOT DONE blocks APPROVE until the user decides (implement
  now, defer as a P1 TODO in TODOS.md — written per the "If B" rule above, or explicitly
  drop from scope).
- **UNVERIFIABLE items** → confirm each ONE AT A TIME via AskUserQuestion with its *specific*
  manual check (never one blanket "did you check everything?"). An unconfirmed deliverable
  carries into the verdict as an open finding.
  **Which option to recommend** — every question carries a recommendation, so derive it from
  the item rather than picking one per question:
  - Item is concrete and easily verified (a named file, a single console setting, one
    command to run) → recommend **Y**. The check is cheap; the cost of a wrong Y is one
    re-review.
  - Item is on the critical path — auth, DNS, a cross-repo deliverable, anything that fails
    in production rather than in the diff — and the user shows any hesitation → recommend
    **N**. A wrong Y here ships a hole; a wrong N costs one round of re-checking.
- **More than 5 UNVERIFIABLE items** → present them as a numbered list first and ask whether
  to (1) confirm each individually — recommended default, (2) stop and reduce scope, or
  (3) explicitly accept blanket confirmation, with the warning that blanket confirmation is
  the exact failure mode the one-at-a-time rule exists to prevent.`;

/* ─────────────── ship 分叉 ─────────────── */

const SHIP_HEAD = `**Locate the plan.** If the user named a plan file in this conversation,
use that path — it is the most reliable signal, and it beats scanning because the branch
may carry several plans or the file may sit outside the default location. Otherwise scan
the standard way — plans are flat files keyed by the git branch:

\`\`\`bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
# On a detached HEAD $branch is empty, the glob misses, and the audit skips itself
# as if no plan existed. "No plan found" and "cannot tell" are different answers.
[ -z "$branch" ] && { echo "DETACHED_HEAD"; exit 1; }
# Locate via the shared command, not a raw glob. A glob on \`*-<key>-plan-*.md\` cannot
# tell \`{user}-{a-b}\` from \`{user-a}-{b}\`, so standing on \`b\` it also matches
# branch \`a-b\`'s plan — and \`| head -1\` would then silently audit the wrong plan.
bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-plan-locate.ts
\`\`\`

Read the output lines:
- \`NO_PLAN\` → standalone mode, see below.
- One \`PLAN: <path>\` → that is the plan; use it.
- Several \`PLAN:\` lines → use the first (newest); they are all this branch's.
- Any \`AMBIGUOUS: <path> (also explainable by: <keys>)\` → the filename fits this branch
  AND another one. **Do NOT audit it silently.** If there is at least one unambiguous
  \`PLAN:\` line, use that and mention the ambiguous file was skipped. If ALL candidates are
  ambiguous, stop the audit and report: "plan file ambiguous between branches <keys> —
  rename one branch's plan, or pass the intended file explicitly." Auditing completion
  against another branch's plan produces a wrong verdict with no visible error.

**Then confirm the file is about this branch's work.** The locate command matches on the
filename and the branch key — that settles *which branches a name can belong to*, not
*what is written inside*. A plan renamed by hand, or copied over from another branch,
still carries a matching name while describing a different requirement. Read the first 20
lines and check the stated goal against the branch name and its commits:

\`\`\`bash
head -20 "<plan-path>"
git log "$(git merge-base origin/<base> HEAD 2>/dev/null || echo HEAD)"..HEAD --oneline
\`\`\`

- Opening lines describe this branch's work → proceed.
- Opening lines describe a **different project or feature** → treat it as no plan found:
  say "plan file <path> describes different work (<1-line summary>) — treating as no plan"
  and take the standalone path below. Auditing against someone else's requirements marks
  every real deliverable NOT DONE and every unrelated one missing.
- Genuinely unclear → proceed with the plan, and say the relevance check was inconclusive.
  This is a guard against the obviously-wrong file, not a second ambiguity gate.

**DETACHED_HEAD** (no branch checked out) → report it and stop the audit; a scan keyed by
branch cannot run without a branch, and an empty result here would read as "no plan".

**No plan file found → standalone mode:** skip this whole step with one line:
"No plan file detected — skipping plan completion audit." Continue to Step 9.

**Plan found but UNREADABLE** (permissions, encoding, parse failure) → do NOT skip and do
NOT emit a completion result, whichever way the plan was located. The plan exists, so
intent exists — an audit that cannot read it has not passed, it has failed to run. Report
the failure and its reason instead of any counts or summary; the caller's failure path
decides what happens next. Emitting zero items here would read as "nothing was planned",
which is the silent pass this rule exists to stop. When the path came from the user naming
it, say so and quote the path — do not fall back to scanning: they pointed at one file,
and auditing a different one is worse than reporting the failure.

### Extract from the plan

${EXTRACTION_MATCHERS}

Acceptance standards are NOT work items: case-file \`### S<n>\` scenarios are the review
phase's acceptance bar, checked scenario-by-scenario there. Do not count them here.

**Plan has no extractable items** → skip with "Plan file contains no actionable items —
skipping completion audit."

For each item, note the item text (verbatim or concise summary) and its category:
CODE | TEST | MIGRATION | CONFIG | DOCS.`;

const SHIP_GATE = `### Gate Logic

Evaluate in priority order:

1. **Any NOT DONE items** (highest priority). AskUserQuestion with the checklist:
   A) Stop — implement the missing items before shipping.
   B) Ship anyway — defer; list each deferred item in the PR body under
      \`## Plan Completion\` with "Deferred from plan: {plan file}".
   C) Intentionally dropped — note in PR body: "Plan items intentionally dropped:
      {list}."
   RECOMMENDATION: 1-2 minor items (docs/config) → B; core functionality missing → A.

2. **Any UNVERIFIABLE items** (silent gaps; fires after NOT DONE resolves).
   **Per-item confirmation is mandatory** — never blanket-confirm. Loop one at a
   time; each AskUserQuestion names the item's SPECIFIC manual check:
   Y) Confirmed done — cite what you verified (free text, embedded in PR body)
   N) Not done — treat as NOT DONE and re-enter gate 1
   D) Intentionally dropped — note in PR body
   RECOMMENDATION: concrete and easily verified (a named file, one console setting,
   one command) → Y. Critical-path — auth, DNS, a cross-repo deliverable, anything
   that fails in production rather than in the diff — and the user hesitates → N.
   A wrong Y ships a hole; a wrong N costs one round of re-checking.
   Any N → STOP. All Y/D → continue; embed \`## Plan Completion — Manual
   Verifications\` in the PR body with each Y's evidence.
   **Cap:** more than 5 UNVERIFIABLE items → offer (1) confirm each individually
   [default], (2) stop and reduce scope, (3) explicit blanket-accept with a warning
   that blanket confirmation is the known failure shape.

3. **Only PARTIAL items:** continue with a note in the PR body. Not blocking.

4. **All DONE or CHANGED:** pass. "Plan completion: PASS — all items addressed."

`;

/** Step 8.1:计划自带验证的实跑。**主代理步骤,不进子代理提示词**——它要跑命令、
 *  要在 FAIL 时回到闸 1 改判、结果要进账和 PR 正文,这三件子代理都做不到
 *  (子代理被告知 report only)。所以单独出一个 token,由 plan-completion 分段
 *  放在子代理提示词的引用块之外。 */
export function genShipPlanVerification(): string {
    return `### Step 8.1: Plan Verification Execution

Each \`## Implementation Tasks\` entry carries a **Verify** field. For every item
classified DONE or CHANGED whose Verify field is an executable check (a command, a
test name, a curl probe): run it now, one at a time, and record PASS / FAIL /
SKIPPED (not executable — prose criteria). This is the plan's own acceptance
evidence, distinct from the test suite.

- Any FAIL → **STOP**: show the failing verification and its output; the item's DONE
  claim was false. Return to gate 1 with that item as NOT DONE.
- Summarize for the PR body's \`## Verification Results\` section:
  \`Verification: N PASS, M FAIL, K SKIPPED\`.
- Record the outcome as \`verification_result\` for the Step 20 ledger record. The three are
  mutually exclusive — test them in this order:
  1. Nothing executable ran (no plan, or not one DONE/CHANGED item carried an executable
     Verify field) → \`"skipped"\`.
  2. Something ran and any of it FAILED → \`"fail"\`. Record this even though the FAIL
     already sent you back to gate 1: the ledger records what this run's verification
     found, not the state after the items were re-judged.
  3. Something ran and all of it passed → \`"pass"\`.`;
}

/* ─────────────── 组装 ─────────────── */

export function genCompletionAudit(mode: CompletionAuditMode): string {
    const parts = mode === "review"
        ? [REVIEW_HEAD, VERIFICATION_MODE, CROSS_REFERENCE, REVIEW_TAIL, output(mode), REVIEW_GATE]
        : [SHIP_HEAD, VERIFICATION_MODE, CROSS_REFERENCE, output(mode), SHIP_GATE];
    return parts.join("\n\n");
}
