// gen-doc-sections.ts — Step 6 设计文档 10 节结构。

export function genDocSections(): string {
  return `## Design Doc Sections

Write these 10 sections in this order. Stamp the YAML header first.

### YAML Header
\`\`\`
status: planning
type: <feature|change|refactor>
track: <code|non-code>
artifacts:
  scenarios: (backfilled by case)
  implement-tasks: (backfilled by autoplan)
  plan-review-tasks: (backfilled by plan-review)
  tech-review-tasks: (backfilled by tech-review)
\`\`\`

### Section Order

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem & Context | Step 0+1 full picture; code map for refactor/change | LLM (autoplan/implement) |
| 2 | Existing Architecture | Step 1.6 deep read (refactor/change only; feature omits) | LLM (tech-review) |
| 3 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 required) |
| 4 | Goals & Non-goals | Step 3 conversation | LLM |
| 5 | Success Criteria (SC-N) | Step 3+5; also written to YAML header \`sc\` field | case gate + implement gate (hard) |
| 6 | Constraints (CN-N) | Step 3+5; also written to YAML header \`cn\` field | implement gate + review trace (hard) |
| 7 | Approaches & Alternatives | Step 4, including selected approach + source/precedent/known-issues per option | LLM (implement) |
| 8 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 9 | Dependencies | Step 3 | LLM (implement) |
| 10 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled) | Human reference |

Hard-consumed sections: Premises, SC, CN. The rest are prose for LLM and human readers.

### Write Rules

- Name via \`sf-artifact-name.ts design-docs <user> <branch> <datetime>\`
- Stamp YAML header via \`sf-header-set.ts\`
- Build content in memory; validate SC/CN format; write ONLY on user approval
- On split scenario: update design-tasks.jsonl with the artifact path`;
}
