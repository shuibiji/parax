// gen-dynamic-dimensions.ts — Step 3 动态维度获取。

export function genDynamicDimensions(): string {
  return `## Dynamic Domain Checklist

Run ONCE at the start of Step 3, before any questions. Do not run per-question.

### Procedure

1. Extract 2-4 domain keywords from the user's description + Step 1 code analysis.
   Example: user says "add Redis distributed lock" → keywords: redis, distributed-lock, redisson

2. Privacy gate (ask BEFORE any external search):
   "Search with generalized terms only — no project name, no internal identifiers?"
   - Agree → proceed using the generalized keywords only
   - Decline → skip dynamic dimensions, use fixed dimensions only,
     mark 🟡 "dynamic dimensions skipped — privacy"

3. Search for the domain checklist with the native WebSearch tool:
   "{generalized keywords} requirements checklist what to ask"

4. If search succeeds:
   - Extract domain dimensions from search results
   - Each dimension MUST cite its source URL
   - Form a temporary checklist

5. If search fails OR WebSearch unavailable:
   - Skip dynamic dimensions entirely
   - Fall back to fixed dimensions only
   - Mark 🟡 "dynamic dimensions skipped — search unavailable"

6. Compare coverage:
   - User already covered → skip
   - Not covered → candidate question
   - Hard limit: max 5 dynamic questions total

7. Each dynamic question must:
   a) Point to the specific gap: "You mentioned X, but didn't address Y"
   b) Explain why Y matters in this domain (one sentence)
   c) Cite the search source: "Redis official docs mention this (URL)"

### Do NOT

- Fabricate dimensions without a search source
- Skip dynamic dimensions silently — always mark skipped or used
- Run more than one search per plan invocation
- Search before clearing the privacy gate, or with project/internal identifiers`;
}
