/**
 * @fileoverview 定位计划的共享步骤:下游 skill 单独跑时,确定处理哪个计划。
 * 计划按"创建时所在的 git 分支"归档(计划号 = USER-BRANCH-DATETIME);定位认当前分支,
 * 不按全局时间、不读登记簿。同一分支上多个时不自动选,摊给用户挑。
 * 该计划是否到了本 skill 该处理的阶段,由各 skill 自己判(如 implement 读 git log 认进度),不在这里。
 */
export function genLocatePlan(): string {
  return `**Locate the plan.** Plans are flat files keyed by the git branch they were
created on (plan id = USER-BRANCH-DATETIME). Locate by the branch you are on now,
not by global recency (no backlog, no status registry).
- Dispatched, or a plan id was given → use it directly.
- Otherwise → read the current branch and list the plans on it:
  \`branch=$(git branch --show-current)\`
  \`ls -t ~/.parax/projects/<slug>/*-plan-*.md 2>/dev/null | grep -v -- '-case\\.md$'\`
  → plan ids on this branch, newest first (empty = none). The \`grep -v\` drops
  per-plan case files (\`<plan-id>-case.md\`), which share the \`-plan-\` infix and would
  otherwise be listed as phantom plans. The script sanitizes the branch the same way
  it did at plan time, so the match is exact.
  - **branch is empty (detached HEAD)** → STOP. "Detached HEAD — no branch to
    locate a plan on. Switch to a branch first (\`git checkout <branch>\` or
    \`git switch <branch>\`). Without a branch the skill cannot tell which plan
    you are working on."
  - **0 lines** → STOP. "No plan on branch <branch> — run /plan, or switch to the
    branch whose plan you meant."
  - **1 line** → use it. State "Working on: <plan-id>".
  - **2+ lines** (several plans on this branch — common when several were planned on
    main) → do NOT auto-pick the newest. AskUserQuestion: show the candidates
    (id + datetime) and let the user choose which to work on.

Whether that plan is at the right phase for THIS step is decided by this
skill's own gate below (not here).`;
}
