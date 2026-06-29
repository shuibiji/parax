/**
 * @fileoverview 定位计划的共享步骤:下游 skill 单独跑时,确定处理哪个计划。
 * 计划按"创建时所在的 git 分支"归档;定位认当前分支,
 * 不按全局时间、不读登记簿。同一分支上多个时不自动选,摊给用户挑。
 * 该计划是否到了本 skill 该处理的阶段,由各 skill 自己判(如 implement 读 git log 认进度),不在这里。
 */
export function genLocatePlan(): string {
  return `**Locate the plan.** Plans are flat files keyed by the git branch they were
created on (filename format: {USER}-{BRANCH}-plan-{DATETIME}.md). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan filename was given → use it directly.
- Otherwise → read the current branch:
  \`branch=$(git branch --show-current)\`
  - **branch is empty (detached HEAD)** → STOP. "Detached HEAD — no branch to
    locate a plan on. Switch to a branch first (\`git checkout <branch>\` or
    \`git switch <branch>\`). Without a branch the skill cannot tell which plan
    you are working on."
  Sanitize the branch, then list plans in two tiers (aligns with gstack: global
  \`ls\`, not branch-filtered):
  \`branch_safe=$(bun -e "const {sanitizeBranch}=require('\${CLAUDE_PLUGIN_ROOT}/bin/parax-slug.ts');process.stdout.write(sanitizeBranch(process.argv[1]||''))" "$branch")\`
  \`ls -t ~/.parax/projects/<slug>/*-\${branch_safe}-plan-*.md 2>/dev/null\`
  → plan files on this branch, newest first.
  If empty → fallback to any plan in the project:
  \`ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null\`
  (gstack does not filter by branch — plans are global per project).
  - **0 lines** → STOP. "No plan on branch <branch> — run /plan, or switch to the
    branch whose plan you meant."
  - **1 line** → use it. State "Working on: <plan-file>".
  - **2+ lines** (several plans on this branch — common when several were planned on
    main) → do NOT auto-pick the newest. AskUserQuestion: show the candidates
    (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
