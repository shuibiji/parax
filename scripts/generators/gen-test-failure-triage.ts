/**
 * @fileoverview 测试失败归属分诊——注入到 implement/review。
 * 四步定式:取分支改动 → 逐条归类 → 按归属与协作模式处置 → 执行所选动作。
 * 归属不明一律按本分支算;预存在失败的处置选项由 preamble 的 REPO_MODE 决定:
 * solo 直接三选,collaborative 多一条"查最后改动人并开 issue 指派"的路。
 */
export function genTestFailureTriage(): string {
    return `## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

### T1 — Classify each failure

For each failing test:

1. **Get the files changed on this branch:**
   \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE" --name-only\`
   (substitute <base> with the BASE_BRANCH detected in "Detect platform and
   base branch"; degrades to the local base when there is no remote).
   If no base ref resolves at all, fall back to: \`git diff HEAD --name-only\`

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

Check \`REPO_MODE\` from the preamble output.

**If REPO_MODE is \`solo\`** — use AskUserQuestion (follow the AUQ format from
the preamble), one question per failure group:
- Title: "N pre-existing test failures — not from your changes"
- List each failure with file:line and brief error description; note that this
  is a solo repo, so the user is the only one who will fix these.
- Options: A) Investigate and fix now (human ~2-4h / CC ~15min) —
  B) Add as P0 TODO, fix after this branch lands — C) Skip — I know about
  this, ship anyway.
- Recommendation: A (fix now while the context is fresh), Completeness: 9/10.

**If REPO_MODE is \`collaborative\` or \`unknown\`** — use AskUserQuestion, one
question per failure group:
- Title: "N pre-existing test failures — not from your changes"
- List each failure with file:line and brief error description; note that this
  is a collaborative repo — these may be someone else's responsibility.
- Options: A) Investigate and fix now anyway — B) Blame + assign an issue to
  the author — C) Add as P0 TODO — D) Skip, ship anyway.
- Recommendation: B (assign it to whoever broke it so the right person fixes
  it), Completeness: 9/10.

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

If **"Blame + assign an issue"** (collaborative only):
- Find who likely broke it. Check BOTH the failing test file AND the production
  code it tests:
  \`\`\`bash
  # Who last touched the failing test?
  git log --format="%an (%ae)" -1 -- <failing-test-file>
  # Who last touched the production code the test covers? (often the actual breaker)
  git log --format="%an (%ae)" -1 -- <source-file-under-test>
  \`\`\`
  If these are different people, prefer the production code author — they
  likely introduced the regression.
- Create an issue assigned to that person, using the PLATFORM printed by the
  base-branch detection step:
  - **If github:**
    \`\`\`bash
    gh issue create \\
      --title "Pre-existing test failure: <test-name>" \\
      --body "Found failing on branch <current-branch>. Failure is pre-existing.\\n\\n**Error:**\\n\\\`\\\`\\\`\\n<first 10 lines>\\n\\\`\\\`\\\`\\n\\n**Last modified by:** <author>\\n**Noticed by:** parax on <date>" \\
      --assignee "<github-username>"
    \`\`\`
  - **If gitlab:**
    \`\`\`bash
    glab issue create \\
      -t "Pre-existing test failure: <test-name>" \\
      -d "Found failing on branch <current-branch>. Failure is pre-existing.\\n\\n**Error:**\\n\\\`\\\`\\\`\\n<first 10 lines>\\n\\\`\\\`\\\`\\n\\n**Last modified by:** <author>\\n**Noticed by:** parax on <date>" \\
      -a "<gitlab-username>"
    \`\`\`
- If neither CLI is available, or the assignee flag fails (user not in the
  org, etc.), create the issue without an assignee and note in the body who
  should look at it.
- Continue with the workflow.

If **"Skip"**:
- Continue with the workflow.
- Note in output: "Pre-existing test failure skipped: <test-name>"`;
}
