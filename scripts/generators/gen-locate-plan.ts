/**
 * @fileoverview 定位计划的共享步骤:下游 skill 单独跑时,确定处理哪个计划。
 * 计划按"创建时所在的 git 分支"归档;定位认当前分支,
 * 不按全局时间、不读登记簿。同一分支上多个时不自动选,摊给用户挑。
 * 该计划是否到了本 skill 该处理的阶段,由各 skill 自己判(如 implement 读 git log 认进度),不在这里。
 * 零计划分支按 skill 分流:计划评审三件套指向"当场跑 /plan"的提议段;其余硬停。
 */
const OFFER_SKILLS = ["autoplan", "plan-review", "arch-review"];

export function genLocatePlan(skillName: string): string {
    const zeroBranch = OFFER_SKILLS.includes(skillName)
        ? `- **0 lines** (no plan on this branch and no any-branch fallback) → do NOT
  proceed with the review. Go to the "Prerequisite Skill Offer" section below
  and offer to create the plan now.`
        : `- **0 lines** (no plan on this branch and no any-branch fallback) → STOP.
  "No plan on branch <branch> — run /plan, or switch to the
  branch whose plan you meant."`;
    return `**Locate the plan.** Plans are flat files keyed by the git branch they were
created on (filename format: {USER}-{BRANCH}-plan-{DATETIME}.md). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan filename was given → use it directly.
- Otherwise → run:

\`\`\`bash
setopt +o nomatch 2>/dev/null || true  # zsh compat
branch=$(git branch --show-current)
if [ -z "$branch" ]; then
  echo "PLAN: DETACHED_HEAD"
  exit 1
fi
branch_safe=$(bun \${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts branch "$branch")
# Branch-specific first, then any-branch fallback
PLANS=$(ls -t ~/.parax/projects/<slug>/*-\${branch_safe}-plan-*.md 2>/dev/null)
[ -z "$PLANS" ] && PLANS=$(ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null)
echo "$PLANS"
\`\`\`

- **branch is empty (detached HEAD)** → STOP. The bash above exits 1.
  "Detached HEAD — no branch to locate a plan on. Switch to a branch first
  (\`git checkout <branch>\` or \`git switch <branch>\`). Without a branch the
  skill cannot tell which plan you are working on."
${zeroBranch}
- **1 line** → use it. State "Working on: <plan-file>".
- **2+ lines** → do NOT auto-pick the newest. AskUserQuestion: show the candidates
  (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
