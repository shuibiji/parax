/**
 * @fileoverview preamble 段:测试失败分诊(TIER3 重型工序+)。
 * 三步定式:取分支改动 → 逐条归类 → 按归属处置;不判定归属就不推进。
 * 改动范围用分支级 diff,不用旧的提交标签方案。
 */
export function genPreambleTriage(): string {
    return `## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership.

1. **Get the files changed on this branch:**
   \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null) && git diff "$DIFF_BASE" --name-only\`
   (<base> is the default branch — typically main or master; the preamble
   already has branch context; degrades to the local base when there is no remote).
   If no base ref resolves at all, fall back to: \`git diff HEAD --name-only\`

2. **Classify each failure:**
   - **In-branch** — the failing test file was modified on this branch, OR the
     test output references code changed on this branch.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch.
   - **When ambiguous, default to in-branch.** It is safer to stop than to let
     a broken test ship.

3. **Handle:**
   - **In-branch** → **STOP.** Show the failures. Do not proceed until fixed.
   - **Pre-existing** → use AskUserQuestion (follow the AUQ format from the
     preamble). One question per failure group:
     - Title: "N pre-existing test failures — not from your changes"
     - List each failure with file:line and brief error description.
     - Options: A) Fix now (human ~1-3h / CC ~10min) — root cause, minimal fix,
       separate commit — B) Add as P0 TODO — C) Skip, accept risk.
     - Recommendation: A (fix now while context is fresh), Completeness: 9/10.
     If A is chosen: apply root-cause-first investigation, commit separately,
     then re-run the tests to confirm green.`;
}
