/**
 * @fileoverview 计划完成度审计 resolver——注入到 review(代码路径)。
 * 审代码质量前先核:plan.md 里每条该做的事,实现里到底做了没。
 * 用 git diff + 文件存在判定,代码改动 ≠ 交付物,存疑一律判 UNVERIFIABLE 让用户确认。
 */
export function genReviewCompletionAudit(): string {
  return `## Plan Completion Audit

Before judging code quality, confirm every actionable item in plan.md actually shipped. A
file being touched is not proof — the specific functionality described must be present.

### Extract actionable items

Read plan.md. Extract every item that describes work to be done: checkbox items, numbered
implementation steps, imperative statements ("Add X", "Create Z"), file-level specs ("New
file: …"), test requirements, data-model changes. **Ignore** Context/Background, open
questions (TBD / "TODO: decide"), and explicitly deferred items ("Out of scope", "NOT in
scope", "P2/P3"). Cap at 50 items. For each, note its text + category (CODE | TEST |
MIGRATION | CONFIG | DOCS). No actionable items → "Plan has no actionable items — skipping."

### Classify how each item is verifiable

- **DIFF-VERIFIABLE** — a code change here would show in the branch diff (\`git diff $(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null)\`).
- **CROSS-REPO** — names a path in a sibling repo; the current diff cannot prove it.
- **EXTERNAL-STATE** — names state in an external system (DNS, env vars, a SaaS allowlist).

**Path concreteness rule:** if an item names a concrete filesystem path (absolute, \`~/…\`,
or \`<sibling-repo>/<file>\`), it MUST be DONE or NOT DONE based on \`[ -f <path> ]\`.
UNVERIFIABLE is only valid for genuinely abstract external state or an unreachable sibling
repo. "I don't want to check" is not "unreachable."

### Cross-reference against the diff

Run \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE" -p\`
and \`git log "$DIFF_BASE"..HEAD --oneline\` (this branch's commits since diverging from base).
For each item classify:
- **DONE** — clear evidence it shipped; cite the file(s) in the diff or the verified path.
- **PARTIAL** — some work exists but is incomplete (model created, controller missing).
- **NOT DONE** — verification produced negative evidence (file absent, code absent in diff).
- **CHANGED** — implemented by a different approach than the plan, same goal achieved; note it.
- **UNVERIFIABLE** — the diff and any reachable sibling check cannot prove it; cite the exact
  manual check the user must run.

Be conservative with DONE (require clear evidence — handling a deliverable is not the
deliverable). Be generous with CHANGED (goal met by other means counts). Be honest with
UNVERIFIABLE (better to surface 5 manual confirmations than silently mark DONE).

### Output

\`\`\`
PLAN COMPLETION AUDIT — <plan-file>
  [DONE]         Create UserService — src/services/user.ts (+142)
  [PARTIAL]      Add validation — model validates, controller checks missing
  [NOT DONE]     Add caching layer — no cache changes in diff
  [CHANGED]      "Redis queue" → implemented with the existing job runner
  [UNVERIFIABLE] DNS-only on api.example.com — external, manual check required
  ─────────────────────────────────────────
  COMPLETION: 5/9 DONE · 1 PARTIAL · 1 NOT DONE · 1 CHANGED · 2 UNVERIFIABLE
\`\`\`

### Gate

- **NOT DONE items** → these were planned but are missing. Carry each into the Verdict Gate
  as an ASK finding; a core item NOT DONE blocks APPROVE until the user decides (implement
  now, or explicitly drop from scope).
- **UNVERIFIABLE items** → confirm each ONE AT A TIME via AskUserQuestion with its *specific*
  manual check (never one blanket "did you check everything?"). An unconfirmed deliverable
  carries into the verdict as an open finding.`;
}
