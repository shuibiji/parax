/**
 * @fileoverview 测试失败归属分诊——注入到 implement/review。
 * 四步定式:取分支改动 → 逐条归类 → 按归属处置 → 执行所选动作。
 * 归属不明一律按本分支算;预存在失败给三选项(现在修/记 TODO/跳过),不区分仓库归属。
 *
 * 取分支改动:远程基准 → 本地基准 → 两个都没有才叫真的解析不出,明说
 * BASE_UNRESOLVED。文件清单"未知"和"空"必须分开:再退一层去比 HEAD 会在
 * 工作区干净时交出空清单,空清单读作"这分支没改过文件",于是每条失败都被判成
 * 预存在,把"拿不准算自己的"这条安全默认整个反转。比的是基准→工作区
 * (不是基准→HEAD),因为边做边提交时手头未提交的改动也必须算进本分支的改动。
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
- Options: A) Investigate and fix now (human ~2-4h / CC ~15min) —
  B) Add as P0 TODO, fix after this branch lands — C) Skip — I know about
  this, ship anyway.
- Recommendation: A (fix now while the context is fresh), Completeness: 9/10.

### T4 — Execute the chosen action

If **"Investigate and fix now"**:
- Root cause first, then minimal fix.
- Commit the fix separately from the branch's changes:
  \`git commit -m "fix: pre-existing test failure in <test-file>"\`
- Re-run the tests to confirm green, then continue with the workflow.

If **"Add as P0 TODO"**:
- If \`TODOS.md\` exists, append the entry; if it does not exist, create it
  with a standard header first.
- The entry must include: a title, the error output, which branch it was
  noticed on, and priority P0.
- Continue with the workflow — treat the pre-existing failure as non-blocking.

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"`;
}
