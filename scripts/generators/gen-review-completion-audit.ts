/**
 * @fileoverview 计划完成度审计段(注入文本)。
 *
 * 审代码质量之前先核账:plan.md 里每条说要做的事,实现里到底做了没——文件被碰过
 * 不算证据,计划描述的那个功能必须真的在。流程:从 plan.md 抽出所有可执行条目
 * (勾选框/编号步骤/祈使句/文件级说明/测试要求/数据模型,上限 50 条)→ 先分类
 * "这条怎么才能验得动"(diff 能证的 / 在兄弟仓的 / 在外部系统的 / 要求文件长
 * 某个样子的),diff 天生看不见仓外的事,不分类就会把没法验的当成做完的 →
 * 对着分支 diff 逐条判 DONE/PARTIAL/NOT DONE/CHANGED/UNVERIFIABLE,判 DONE 要
 * 苛刻、判"换了做法但目标达成"要宽、拿不准宁可判没法验 → 对缺口查原因(砍范围/
 * 干到一半断了/理解错了/被依赖卡住/纯忘了)→ 计划来源的缺口落一条 pitfall 学习
 * 记录 → 结果回头增强前面的范围漂移步 → 闸:NOT DONE 变 ASK 发现卡住 APPROVE,
 * 选"推迟"必须真写进 TODOS.md 不许口头推迟;UNVERIFIABLE 逐条弹窗确认,超过
 * 5 条先列清单问用户走哪条路。
 *
 * 没有 plan.md 时(独立评审)不是不核账,而是换意图源:从 commit 记录里读出这个分支
 * 想干什么(带动词的算意图,WIP/squash/merge 之类的噪音跳过),再看 TODOS.md 和 PR
 * 描述。判定用同一套,只是标明"这个意图是推出来的,不如计划文件可靠"。这类推出来的
 * 缺口不写进经验库——太吵,不值得长期记住。连 commit 都没有(只有工作区改动)才真的
 * 整段跳过:那时候一个意图源都问不出来。
 *
 * 消费方(模板写 {{REVIEW_COMPLETION_AUDIT}},构建时替换成本函数返回的流程段):
 * - review — 唯一消费方,排在范围漂移步之后、主审计步之前;两段互相咬合:
 *   范围漂移先跑(带"结果可用则并入"的兜底),本段跑完回头把它的输出补全。
 *   plan 系评审不带:计划还没实现,无"交付 vs 计划"可核。
 *
 * token 名 REVIEW_COMPLETION_AUDIT 读作"代码评审里的计划完成度审计"。
 */
export function genReviewCompletionAudit(): string {
  return `## Plan Completion Audit

Before judging code quality, confirm every actionable item in plan.md actually shipped. A
file being touched is not proof — the specific functionality described must be present.

### Pick the intent source

**Branch this FIRST — it decides where the items come from.**

- **plan.md exists on this branch** → source = PLAN. Go to "Extract from the plan".
- **No plan.md** (standalone review) → source = FALLBACK. Go to "Extract from fallback sources".

Whichever source you land on, every item you extract carries its source. The classification,
investigation, gate, and output below are the SAME for both — only the confidence differs.

### Extract from the plan

Read plan.md. Extract every item that describes work to be done. Look for:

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

**Cap:** Extract at most 50 items. If the plan has more, note: "Showing top 50 of N plan items."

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
  carry this label.

### Verification Mode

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

**Honesty rule.** Do NOT classify an item as DONE just because related code shipped. Code that *handles* a deliverable is not the deliverable. Shipping a markdown-extraction library is not the same as shipping the markdown file. When in doubt between DONE and UNVERIFIABLE, prefer UNVERIFIABLE — better to surface a confirmation prompt than silently miss a deliverable.

### Cross-Reference Against Diff

Run \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")\`.

- \`DIFF_BASE\` non-empty → \`git diff "$DIFF_BASE" -p\` and \`git log "$DIFF_BASE"..HEAD --oneline\`
  (this branch's commits since diverging from base).
- \`DIFF_BASE\` EMPTY (base unresolvable — the same state the intent step above already handles)
  → the branch diff is UNKNOWN, not empty. Do NOT fall back to \`git diff HEAD\` and treat the
  result as the branch: an empty diff there would mark every plan item NOT DONE and the audit
  would report a delivery gap that does not exist. Instead say "diff base unresolvable — cannot
  verify plan items against the branch diff", classify every item UNVERIFIABLE (not NOT DONE),
  and let the UNVERIFIABLE path below ask the user.

For each extracted plan item, run the verification dispatch, then classify:

- **DONE** — Clear evidence the item shipped. Cite the specific file(s) in the diff, or the verified path that exists for CROSS-REPO items.
- **PARTIAL** — Some work exists but is incomplete (e.g., model created but controller missing).
- **NOT DONE** — Verification produced negative evidence (file absent, code absent in diff, sibling-repo file confirmed absent).
- **CHANGED** — The item was implemented using a different approach than the plan described, but the same goal is achieved. Note the difference.
- **UNVERIFIABLE** — The diff and any reachable sibling check cannot prove or disprove this. Always applies to EXTERNAL-STATE items and CROSS-REPO items where the sibling repo isn't reachable.

**Be conservative with DONE** — require clear evidence. A file being touched is not enough; the specific functionality described must be present.
**Be generous with CHANGED** — if the goal is met by different means, that counts as addressed.
**Be honest with UNVERIFIABLE** — better to surface 5 items the user must manually confirm than silently classify them DONE.

### Investigation Depth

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
\`\`\`

### Output

Header names the source. Every item line carries its source tag: \`(plan)\` for items
stated in plan.md, \`(fallback)\` for intent inferred from commits / TODOS.md / the PR
body — a reader must be able to tell a stated commitment from an inferred one at a glance.

\`\`\`
COMPLETION AUDIT — source: {plan <path> | fallback (commits/TODOS/PR)}
═══════════════════════════════

## Implementation Items
  [DONE]      (plan)     Create UserService — src/services/user.ts (+142)
  [PARTIAL]   (plan)     Add validation — model validates, controller checks missing
  [NOT DONE]  (plan)     Add caching layer — no cache changes in diff
  [CHANGED]   (plan)     "Redis queue" → implemented with the existing job runner
  [NOT DONE]  (fallback) commit says "add rate limiting" — no limiter in the diff

## Cross-Repo / External Items
  [DONE]      (plan)     sibling-repo has /docs/dashboard.md — verified at ~/Development/sibling-repo/docs/dashboard.md
  [UNVERIFIABLE] (plan)  DNS-only on api.example.com — external system, manual check required
  ─────────────────────────────────
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
\`\`\`

### Gate

- **NOT DONE items** → these were planned but are missing. Carry each into the Verdict Gate
  as an ASK finding; a core item NOT DONE blocks APPROVE until the user decides (implement
  now, defer as a P1 TODO in TODOS.md — written per the "If B" rule above, or explicitly
  drop from scope).
- **UNVERIFIABLE items** → confirm each ONE AT A TIME via AskUserQuestion with its *specific*
  manual check (never one blanket "did you check everything?"). An unconfirmed deliverable
  carries into the verdict as an open finding.
- **More than 5 UNVERIFIABLE items** → present them as a numbered list first and ask whether
  to (1) confirm each individually — recommended default, (2) stop and reduce scope, or
  (3) explicitly accept blanket confirmation, with the warning that blanket confirmation is
  the exact failure mode the one-at-a-time rule exists to prevent.`;
}
