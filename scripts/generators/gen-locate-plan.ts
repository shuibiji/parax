/**
 * @fileoverview 定位计划的共享步骤:下游 skill 单独跑时,确定处理哪个计划。
 * 计划按"创建时所在的 git 分支"归档;定位认当前分支,
 * 不按全局时间、不读登记簿。同一分支上多个时不自动选,摊给用户挑。
 * 该计划是否到了本 skill 该处理的阶段,由各 skill 自己判(如 implement 读 git log 认进度),不在这里。
 * 零计划分支按 skill 分流:计划四件套(autoplan/plan-review/plan-arch-review/plan-case)指向
 * "当场跑 /plan"的提议段;implement 交回 Step 0.2 的独立建造分叉;其余硬停。
 */
/** 零计划分流的"提议当场建 plan"清单:缺 plan 不硬停,主动提议跑 /plan
 *  (这些 skill 没有 plan 就没有工作对象:三件套无评审对象,plan-case 无验收标准来源) */
const OFFER_SKILLS = ["autoplan", "plan-review", "plan-arch-review", "plan-case"];
/** 零计划分流的"降级继续"清单:缺 plan 不硬停,进入 standalone 模式继续
 *  (对齐参考实现:review 是 plan-optional,diff-first,无 plan 不拦) */
const DEGRADE_SKILLS = ["review"];
/** 零计划分流的"模式分叉"清单:缺 plan 不硬停也不在宏里决定,
 *  路由到 skill 自己的 Step 0.2(implement=独立建造提问) */
const FORK_SKILLS = ["implement"];

export function genLocatePlan(skillName: string): string {
    let zeroBranch: string;
    if (OFFER_SKILLS.includes(skillName)) {
        zeroBranch = `- **0 lines** (no plan on this branch and no any-branch fallback) → do NOT
  proceed with the review. Go to the "Prerequisite Skill Offer" section below
  and offer to create the plan now.`;
    } else if (DEGRADE_SKILLS.includes(skillName)) {
        zeroBranch = `- **0 lines** (no plan on this branch and no any-branch fallback) →
  **Standalone review mode.** "No plan on branch <branch> — standalone review:
  diff-first; no acceptance bar, no requirement closure. Proceed."`;
    } else if (FORK_SKILLS.includes(skillName)) {
        zeroBranch = `- **0 lines** (no plan on this branch and no any-branch fallback) → do NOT
  stop here — this skill handles the no-plan path itself: go to Step 0.2's
  no-plan branch (mode fork) and follow it.`;
    } else {
        zeroBranch = `- **0 lines** (no plan on this branch and no any-branch fallback) → STOP.
  "No plan on branch <branch> — run /plan, or switch to the
  branch whose plan you meant."`;
    }
    let fallbackSuffix: string;
    if (DEGRADE_SKILLS.includes(skillName)) {
        fallbackSuffix = `then treat as 0 lines → standalone review mode (the rule above).`;
    } else if (FORK_SKILLS.includes(skillName)) {
        fallbackSuffix = `then treat as 0 lines → this skill's Step 0.2 no-plan branch (the rule above).`;
    } else {
        fallbackSuffix = `then treat as 0 lines (the rule above): switch to the owning branch, run
  /plan here, or rename the plan file's branch segment if the branch was renamed.`;
    }
    return `**Locate the plan.** Plans are flat files keyed by the git branch they were
created on (filename format: {USER}-{BRANCH}-plan-{DATETIME}.md). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan filename was given → verify BEFORE using it (a given
  filename does not skip the branch probe):
  1. Run the bash block below FIRST — its detached-HEAD and KEY_COLLISION stops
     apply to this path too (a key collision means the filename's branch key
     cannot be trusted to identify one branch). Ignore its plan listing here;
     only the guards.
  2. Compare the filename's BRANCH segment against the current branch, both
     sanitized through \`bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch\` —
     mismatch → STOP. A foreign plan is NOT usable from this branch even with
     consent: the ledger and the case file are keyed to the CURRENT branch, so
     the records would land on the wrong requirement. Say: "plan <file> is keyed
     to branch <X>, you are on <Y> — switch to <X>, or run /plan on this branch;
     if the branch was renamed, rename the plan file's branch segment to match."
- Otherwise → run:

\`\`\`bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
if [ -z "$branch" ]; then
  echo "PLAN: DETACHED_HEAD"
  exit 1
fi
branch_safe=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
# 碰撞守卫:键相等或后缀嵌套(a-b vs b,通配会互吃)都会让档案互串——硬停
COLLIDING=$(git for-each-ref refs/heads --format='%(refname:short)' | while read -r b; do
  k=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$b")
  if [ "$k" = "$branch_safe" ] || [ "\${k%-$branch_safe}" != "$k" ] || [ "\${branch_safe%-$k}" != "$branch_safe" ]; then
    echo "$b"
  fi
done)
if [ "$(echo "$COLLIDING" | grep -c .)" -gt 1 ]; then
  echo "KEY_COLLISION: $COLLIDING"
  exit 1
fi
# Branch-specific first, then any-branch fallback (fallback is surfaced, never auto-used)
FALLBACK=false
PLANS=$(ls -t ~/.parax/projects/<slug>/*-\${branch_safe}-plan-*.md 2>/dev/null)
[ -z "$PLANS" ] && { PLANS=$(ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null); FALLBACK=true; }
echo "FALLBACK: $FALLBACK"
echo "$PLANS"
\`\`\`

- **branch is empty (detached HEAD)** → STOP. The bash above exits 1.
  "Detached HEAD — no branch to locate a plan on. Switch to a branch first
  (\`git checkout <branch>\` or \`git switch <branch>\`). Without a branch the
  skill cannot tell which plan you are working on."
- **KEY_COLLISION printed** → STOP. Two or more local branches have keys that
  are identical or suffix-nested (\`a-b\` vs \`b\` — the filename glob would match
  both), so their plan/ledger/case archives would silently co-mingle.
  "Branches <list> collide around key <branch_safe> — rename one
  (\`git branch -m <old> <new>\`) so each requirement keys apart, then re-run."
${zeroBranch}
- **FALLBACK is true with 1+ lines** (no plan for THIS branch; the listed plans
  belong to OTHER branches) → a foreign plan is NOT usable from this branch
  (same reason as the filename rule above: ledger + case file are keyed to the
  CURRENT branch). Show the candidates WITH their branch keys as CONTEXT only,
  ${fallbackSuffix}
- **1+ lines** (branch-specific, FALLBACK false — the plans listed belong to
  this branch) → count only the plan-file lines after the FALLBACK echo.
  **1 plan** → use it. State "Working on: <plan-file>".
  **2+ plans** → do NOT auto-pick the newest. AskUserQuestion: show the candidates
  (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
