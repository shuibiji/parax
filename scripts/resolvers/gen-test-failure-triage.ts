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
 *
 * 基线无法解析时不能再退一层去比 HEAD 因为 git diff HEAD 只回答"我有什么还没提交"
 * 已提交的分支改动不会出现在这份清单里因此"未知"和"空"必须分开
 * @returns 测试失败分流和待办处理规则
 */
export function genTestFailureTriage(): string {
    return `## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

### T1 — Classify each failure

For each failing test:

1. **Get the files changed on this branch** (substitute <base> with the BASE_BRANCH
   detected in "Detect platform and base branch"):

   \`\`\`bash
   DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
   if [ -z "$DIFF_BASE" ]; then
     echo "BASE_UNRESOLVED"
   else
     git diff "$DIFF_BASE" --name-only
   fi
   \`\`\`

   \`BASE_UNRESOLVED\` means the branch's file list is **unknown**, NOT empty. An
   unknown list clears nothing: classify every failure as in-branch (T2) and say
   "diff base unresolved — cannot attribute failures; treating all as in-branch."
   Never read that state as "no files changed on this branch".

2. **Classify:**
   - **In-branch** — the failing test file itself was modified on this branch,
     OR the test output references code that was changed on this branch, OR you
     can trace the failure to a change in the branch diff.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch, AND the failure is unrelated to any branch change
     you can identify.
   - **When ambiguous, default to in-branch.** It is safer to stop than to let
     a broken test ship. Only classify as pre-existing when you are confident.

   This classification is heuristic — use your judgment reading the diff and
   the test output; you do not have a programmatic dependency graph.

### T2 — Handle in-branch failures

**STOP.** These are your failures. Show them and do not proceed. The developer
must fix their own broken tests before shipping.

### T3 — Handle pre-existing failures

Use AskUserQuestion (follow the AUQ format from the preamble), one question per
failure group:
- Title: "N pre-existing test failures — not from your changes"
- List each failure with file:line and a brief error description.
- Options:
  A) Investigate and fix now (human ~2-4h / CC ~15min) — Completeness: 10/10
  B) Add as P0 TODO, fix after this branch lands — Completeness: 7/10
  C) Skip — I know about this, ship anyway — Completeness: 3/10
- Recommendation: A (fix now while the context is fresh).

### T4 — Execute the chosen action

If **"Investigate and fix now"**:
- Root cause first, then minimal fix.
- Commit the fix separately from the branch's changes:
  \`git commit -m "fix: pre-existing test failure in <test-file>"\`
- Re-run the tests to confirm green, then continue with the workflow.

If **"Add as P0 TODO"**:

${genTodosPolicy("failure")}

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"`;
}
