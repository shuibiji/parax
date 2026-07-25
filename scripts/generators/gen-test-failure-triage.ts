/**
 * @fileoverview 测试挂了先分清是谁的锅:你刚改坏的,还是本来就坏的。
 *
 * 本来就坏的意思是:你什么都没改、刚 clone 下来跑一遍就已经红的那些。拿它们
 * 拦着你不让提交是冤枉你,所以要先分开。四步:
 * 1. 取这个分支改了哪些文件;
 * 2. 逐条判归属——挂的测试文件或它测的代码在你改的清单里 → 你的锅;
 *    完全不沾 → 大概是本来就坏的;**拿不准一律算你的锅**(放过一个坏测试
 *    比误拦一次严重得多);
 * 3. 你的锅 → 停,自己修;本来就坏的 → 问用户:现在修 / 记个 TODO 以后修 /
 *    跳过;
 * 4. 照用户选的办。
 *
 * 第 1 步取清单有个坑,所以基准解析写得很死:先试远程基准,再试本地基准,
 * **两个都拿不到才算真的解析不出,明说 BASE_UNRESOLVED**。不能再退一层去比
 * HEAD——比 HEAD 问的是"我有什么还没提交",而 implement 是边做边提交的,
 * 工作区一干净就交出一张空清单;空清单会被读成"这分支没改过文件",于是每条
 * 失败都判成本来就坏的,把上面"拿不准算你的锅"整个反转。所以文件清单的
 * "未知"和"空"必须分开。
 *
 * 比的是"基准 → 工作区"而不是"基准 → HEAD":手头还没提交的改动也是这个分支
 * 改的,漏掉它们同样会误判。
 *
 * 模板里写 {{TEST_FAILURE_TRIAGE}},构建时换成这个函数的返回值。
 *
 * 消费方(3 个):
 * - implement
 * - review
 * - ship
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
