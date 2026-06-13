// gen-doc-sections.ts — Step 6 冻结设计文档结构(正常无头 + 12 节,全段必在)。

export function genDocSections(): string {
  return `## Design Doc Sections

The doc is a FROZEN why-snapshot: plan writes it once, nothing ever writes it
again. It carries NO frontmatter normally — type lives in the folder name,
per-task type/track live in ledger rows. The ONLY exception: when this doc
replaces an older requirement, prepend exactly this 3-line block (the validator
rejects any other header key AND a bare \`supersedes:\` line outside the fences):

\`\`\`text
---
supersedes: <old requirement id>
---
\`\`\`

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/split/scenarios/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/tech-review) |
| 3 | Existing Architecture | Step 1.6 — refactor/change: deep read; feature: the surrounding hook-up points it will attach to (not a full deep read) | LLM (tech-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; the rest goes to backlog | LLM (split) |
| 8 | Approaches Considered | Step 4 — \`### Approach A/B\`, each with source/precedent/known-issues (machine gate: ≥2) | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-task scenarios produced by
scenarios ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous in a frozen doc: "nothing here" vs "forgot it").

### Write Rules (draft-first, freeze on mv)

- The requirement folder + id come from \`sf-requirement-init.ts <slug> <TYPE>\` (Step 6.1)
- Write the draft as \`.draft-design.md\` INSIDE the requirement folder, validate
  the draft, and only \`mv\` it to \`design.md\` on validation pass + explicit user
  approval — the mv IS the freeze moment; design.md never exists half-formed
- Abort path: delete the draft and the empty folder — zero traces left behind`;
}
