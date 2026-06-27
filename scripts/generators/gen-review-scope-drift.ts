/**
 * @fileoverview 范围漂移检测 resolver——注入到 review/arch-review。
 * 审代码质量前先问:做的是不是请求的那件事,不多不少。真相源 = plan.md。
 */
export function genReviewScopeDrift(): string {
  return `## Scope Drift Detection

Before reviewing code quality, check: **did they build what plan.md asked — nothing more, nothing less?**

1. Read plan.md for the **stated intent**: the Wedge, Approach, and Constraints sections.
   These define what this requirement was supposed to accomplish and what it must not touch.
2. Assemble THIS PLAN's diff: \`git log --grep "[<plan-id>]" --fixed-strings -p\` (this plan's
   tagged commits only, not the whole branch — sibling plans on the same branch are out of scope here).
3. Compare the files changed against the stated intent, with skepticism:

   **SCOPE CREEP — changes the plan did not ask for:**
   - Files changed that are unrelated to the Wedge.
   - New features or refactors not mentioned in Approach.
   - "While I was in there..." changes that expand blast radius beyond Constraints.

   **MISSING REQUIREMENTS — plan goals not delivered:**
   - Success criteria from plan.md not addressed in the diff.
   - Test coverage gaps for stated requirements.
   - Partial implementations (started but not finished).

4. Output before the main review begins:
\`\`\`
Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]
Intent:    <1-line summary of what plan.md requested>
Delivered: <1-line summary of what the diff actually does>
[If drift: list each out-of-scope change]
[If missing: list each unaddressed success criterion]
\`\`\`

5. This is **INFORMATIONAL** — it does not block the review by itself. Carry any creep or
   gap into the findings table with its own confidence score, then proceed.`;
}
