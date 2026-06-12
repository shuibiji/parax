// gen-doc-sections.ts — Step 6 冻结设计文档结构(正常无头 + 8 节)。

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

### Section Order

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem & Direction | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/split/scenarios/implement) |
| 2 | Existing Architecture | Step 1.6 deep read (refactor/change only; feature omits) | LLM (tech-review) |
| 3 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 required) |
| 4 | Constraints | Step 3+5, prose constraints (no numbering scheme) | LLM (implement/review) |
| 5 | Approaches & Alternatives | Step 4, including selected approach + source/precedent/known-issues per option | LLM (implement) |
| 6 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 7 | Dependencies | Step 3 | LLM (implement) |
| 8 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled) | Human reference |

Acceptance criteria are NOT a doc section: per-task scenarios produced by
scenarios ARE the acceptance standard. Hard-consumed section: Premises. The
rest are prose for LLM and human readers.

### Write Rules (draft-first, freeze on mv)

- The requirement folder + id come from \`sf-requirement-init.ts <slug> <TYPE>\` (Step 6.1)
- Write the draft as \`.draft-design.md\` INSIDE the requirement folder, validate
  the draft, and only \`mv\` it to \`design.md\` on validation pass + explicit user
  approval — the mv IS the freeze moment; design.md never exists half-formed
- Abort path: delete the draft and the empty folder — zero traces left behind`;
}
