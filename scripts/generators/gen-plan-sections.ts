/**
 * @fileoverview Step 6 冻结设计文档结构(正常无头 + 12 节,全段必在)。
 */

export function genDocSections(): string {
  return `## Plan Sections

The doc is a locked why-snapshot: plan writes the structural sections (1-12) once.
Downstream reviews append a \`## REVIEW REPORT\` section (delete-old-write-new).
It carries NO frontmatter normally — work type is captured in the Problem Statement and Existing Architecture prose sections.
The ONLY exception: when this doc
replaces an older plan, prepend exactly this 3-line block (the validator
rejects any other header key AND a bare \`supersedes:\` line outside the fences):

\`\`\`text
---
supersedes: <old plan id>
---
\`\`\`

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/scenarios/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/eng-review) |
| 3 | Existing Architecture | Step 1.6 — refactor/fix: deep read; feature: the surrounding hook-up points it will attach to (not a full deep read) | LLM (eng-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; | LLM (scenarios) |
| 8 | Approaches Considered | Step 4 — \`### Approach A/B\`, each with source/precedent/known-issues. feature: ≥2 (minimal-viable + ideal-architecture poles); fix/refactor: usually 1, say why | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-plan scenarios produced by
scenarios ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous: "nothing here" vs "forgot it").

### Write Rules (write → validate → lock; fail ⇒ delete)

- The plan folder + id come from \`plan.ts init <slug> <branch>\` (Step 6.1)
- Write \`plan.md\` directly INSIDE the plan folder, then validate it
  (\`plan.ts validate plan.md <slug>\`). Structural sections (1-12) are locked
  once validation passes AND the user explicitly approves.
- Downstream reviews (plan-review, eng-review, autoplan) append a single
  \`## REVIEW REPORT\` section at the end of the file (delete-old-write-new).
  This is the only post-/plan edit permitted.
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete plan.md + the folder, zero traces. Any plan.md that survives is validated`;
}
