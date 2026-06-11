// gen-doc-sections.ts — Step 6 冻结设计文档结构(头 + 8 节)。

export function genDocSections(): string {
  return `## Design Doc Sections

The doc is a FROZEN why-snapshot: plan writes it once (header inline), nothing
ever writes it again. Progress/artifact pointers live in plan-tasks.jsonl, not here.

### YAML Header (inline, written with the doc body)
\`\`\`
type: <feature|change|refactor>
track: <code|non-code>
supersedes: <old doc filename, only when replacing one>
\`\`\`

### Section Order

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem & Direction | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/case-review/implement) |
| 2 | Existing Architecture | Step 1.6 deep read (refactor/change only; feature omits) | LLM (tech-review) |
| 3 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 required) |
| 4 | Constraints | Step 3+5, prose constraints (no numbering scheme) | LLM (implement/review) |
| 5 | Approaches & Alternatives | Step 4, including selected approach + source/precedent/known-issues per option | LLM (implement) |
| 6 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 7 | Dependencies | Step 3 | LLM (implement) |
| 8 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled) | Human reference |

Acceptance criteria are NOT a doc section: scenarios produced by case-review ARE
the acceptance standard. Hard-consumed section: Premises. The rest are prose for
LLM and human readers.

### Write Rules

- Name via \`sf-artifact-name.ts design-docs <user> <branch> <datetime>\`
- Header is part of the doc text; there is no header tool and no rewrite path
- Build content in memory; write ONLY on validation pass + user approval
- After write: register the row in plan-tasks.jsonl (see Step 6.3)`;
}
