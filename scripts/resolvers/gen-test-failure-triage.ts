/**
 * @fileoverview 构建测试失败的归属判断和处理规则
 */
import {genTodosPolicy} from "./gen-todos-policy.ts";

/**
 * 生成测试执行阶段的失败归属和处理规则
 *
 * 由以下 Skills 在测试失败时消费
 * - implement
 * - review
 * - ship
 * @returns 测试失败分流和待办处理规则
 */
export function genTestFailureTriage(): string {
    return `## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

### T1 — Classify each failure

Reuse the test output and any change evidence that still applies to the same base and worktree. Mark failures that already meet an in-branch criterion for T2 without reading more paths for them. If any failures remain, use one complete path list for the batch and collect only the missing parts. A complete list covers tracked changes from the branch point through the current worktree (both paths of a rename) and non-ignored untracked files. A full patch can supply the tracked paths; a commit-only summary misses worktree changes. A successful empty list is valid.

If a required read already failed for this target, keep its diagnostic and use the unknown-list rule below without retrying it. Otherwise, run only the commands you still need: the diff for missing tracked paths and ls-files for missing untracked paths. For the diff, use the known \`DIFF_BASE\` in the shell that runs it. If the reported base is empty, the tracked comparison is unavailable; use the unknown-list rule instead of running the diff. Look up the base only if it is needed and has not been checked. Run the whole block only when the base and both path lists are missing. Set \`BASE_BRANCH\` to the detected branch name in the shell that runs the lookup.

\`\`\`bash
if DIFF_BASE=$(git merge-base "refs/remotes/origin/$BASE_BRANCH" HEAD 2>/dev/null || git merge-base "refs/heads/$BASE_BRANCH" HEAD) &&
   FILES=$(git -c core.quotePath=false diff --no-relative --no-renames --ignore-submodules=none --name-only "$DIFF_BASE" -- :/ && git -c core.quotePath=false ls-files --others --exclude-standard --full-name -- :/); then
  printf '%s\\n' "$FILES"
else
  echo "BASE_UNRESOLVED"
fi
\`\`\`

If a required command fails, report the Git diagnostic, discard partial output from that read, and treat the list as unknown.
\`BASE_UNRESOLVED\` means the branch's file list is **unknown**, NOT empty. Keep the evidence for failures already identified as in-branch. For the remaining failures, stop at T2 and say which changed-path information is missing.

For each failing test:

- **In-branch** — the failing test file itself was modified on this branch,
  OR the test output references code that was changed on this branch, OR you
  can trace the failure to a change in the branch diff.
- **Likely pre-existing** — neither the test file nor the code it tests was
  modified on this branch, AND the failure is unrelated to any branch change
  you can identify.
- **If ownership is ambiguous, report it as unknown and stop at T2.**
  Only classify as pre-existing when you are confident.

This classification is heuristic — use your judgment reading the diff and
the test output; you do not have a programmatic dependency graph.

### T2 — Stop for in-branch or unresolved failures

**STOP.** Show these failures and do not proceed. For each failure that meets a T1 in-branch criterion, cite the specific change that matched it. If the cause is already known, point to what needs fixing. If ownership is still unknown, say why.

### T3 — Handle pre-existing failures

Group failures only when the available evidence points to the same pre-existing problem. Handle independent problems separately.
List each failure with file:line and a brief error description.
Reuse an explicit decision already made for the same failure group in this run.
Otherwise use AskUserQuestion (follow the AUQ format from the preamble), one question per undecided failure group:
- Title: "1 likely pre-existing test failure" for one failure, or "N likely pre-existing test failures" for N failures in this group.
- Options:
  A) Investigate and fix now (human ~2-4h / AI ~15min) — Completeness: 10/10
  B) Add as P0 TODO, fix after this branch lands — Completeness: 7/10
  C) Skip this group and continue the current workflow — Completeness: 3/10
- Recommendation: A (fix now while the context is fresh).

### T4 — Execute the chosen action

If **"Investigate and fix now"**:
- Root cause first, then minimal fix.
- Re-run the relevant tests and confirm that this group's tests pass before continuing. Report the actual results for other groups and follow the decision for each.
- If the caller and this run permit commits, commit only this fix separately with the message
  \`fix: pre-existing test failure in <test-file>\`. Otherwise leave the fix in the working tree.

If **"Add as P0 TODO"**:

If a receipt from this run still confirms an open P0 TODO for this group, report the failure as deferred without preparing new input or running \`add\` again. Otherwise, follow the policy below for a first attempt or for the outcome of the previous write.

${genTodosPolicy("failure")}

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"`;
}
