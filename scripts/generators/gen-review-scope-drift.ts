/**
 * @fileoverview 范围漂移检测——注入到 review。
 * 审代码质量前先问:做的是不是请求的那件事,不多不少。意图源:plan.md→commit messages 回退链。
 */
export function genReviewScopeDrift(): string {
    return `## Scope Drift Detection

Before reviewing code quality, check: **did they build what was requested — nothing more, nothing less?**

1. Identify the **stated intent** — what was this branch supposed to accomplish?
   - **Primary:** read plan.md — Wedge, Approach, and Constraints sections.
   - **Fallback (no plan file — standalone review):** read commit messages (\`git log $(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null)..HEAD --oneline\`; degrades to the local base when there is no remote), \`TODOS.md\` (if it exists), and the PR description (\`gh pr view --json body --jq .body 2>/dev/null || true\`).
   - If no source reveals intent, state "intent unresolvable" and proceed —
     this is informational, not a blocker.

2. Compare the files changed against the stated intent:
   \`DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "") && git diff "$DIFF_BASE" --stat\`
   (If DIFF_BASE is empty — base is unresolvable — the diff is unavailable;
   state "diff unresolvable" and proceed with commit-message analysis only.)

3. Evaluate with skepticism (incorporating plan completion results if available from the
   completion audit step — NOT DONE items become MISSING REQUIREMENTS, items in the
   diff that don't match any plan item become SCOPE CREEP):

   **SCOPE CREEP — changes outside the stated intent:**
   - Files changed that are unrelated to the stated goal.
   - New features or refactors not mentioned in the intent source.
   - "While I was in there..." changes that expand blast radius beyond the stated scope.

   **MISSING REQUIREMENTS — stated goals not delivered:**
   - Success criteria from the stated intent not addressed in the diff.
   - Test coverage gaps for stated requirements.
   - Partial implementations (started but not finished).

4. Output before the main review begins:
\`\`\`
Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]
Intent:    <1-line summary of what was requested>
Delivered: <1-line summary of what the diff actually does>
[If drift: list each out-of-scope change]
[If missing: list each unaddressed requirement]
\`\`\`

5. This is **INFORMATIONAL** — does not block the review. Carry any creep or
   gap into the findings table with its own confidence score, then proceed.`;
}
