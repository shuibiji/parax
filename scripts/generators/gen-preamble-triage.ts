// gen-preamble-triage.ts — preamble 段:测试失败分诊(TIER3 重型工序+)。
// gstack 对标:generate-test-failure-triage(SF 版——deterministic 三步,不判定就不推进)。
export function genPreambleTriage(_tier: number): string {
  return `## Test Failure Ownership Triage

When tests fail, do NOT immediately stop. First, determine ownership:

1. **Get the files changed on this branch:**
   \`git diff origin/<base>...HEAD --name-only\`

2. **Classify each failure:**
   - **In-branch** — the failing test file was modified on this branch, OR the
     test output references code changed on this branch.
   - **Likely pre-existing** — neither the test file nor the code it tests was
     modified on this branch.
   - **When ambiguous, default to in-branch.** It is safer to stop than to ship
     a broken test.

3. **Handle:**
   - In-branch → **STOP.** Show them. Do not proceed.
   - Pre-existing → ask the user: fix now / file a TODO / skip.`;
}
