/**
 * @fileoverview plan.md 结构(无 frontmatter + 12 节,全段必在)。方案书是活的:评审可编辑。
 */

export function genDocSections(): string {
  return `## Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, arch-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. Reviews also append a \`## REVIEW REPORT\` section
(delete-old-write-new).

### Section Order (all 12 ALWAYS present — empty ones say "none", never omit a heading)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/case/implement) |
| 2 | Status Quo | Step 1 — the concrete current behavior/workflow that exists today | LLM (autoplan/arch-review) |
| 3 | Existing Architecture | Step 1.5 — changing/restructuring existing code: deep read; a fresh capability: the surrounding hook-up points it will attach to (not a full deep read) | LLM (arch-review) |
| 4 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 5 | Cross-Model Perspective | Step 5.2 outside voice (Codex/subagent) independent read; "none — second opinion not run" if it didn't run | LLM (autoplan) |
| 6 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 7 | Narrowest Wedge | Step 4 — the smallest independently shippable slice; | LLM (case) |
| 8 | Approaches Considered | Step 4 — \`### Approach A/B\`, each with source/precedent/known-issues. ≥2 when the work has real alternatives (minimal-viable + ideal-architecture poles); 1 when there is one sound path, say why | LLM (implement) |
| 9 | Recommended Approach | Step 4 — the one selected, stated on its own | LLM (implement) |
| 10 | Risks & Drawbacks | Step 3+4 | LLM (implement/review) |
| 11 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 12 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

Acceptance criteria are NOT a doc section: per-plan case produced by
case ARE the acceptance standard (so there is no Success Criteria section).
Hard-consumed section: Premises. The rest are prose for LLM and human readers.
Every heading is ALWAYS present — a section with nothing to say writes "none"
(a missing heading is ambiguous: "nothing here" vs "forgot it").

### Write Rules (write → review; fail ⇒ delete)

- Create a new plan file (flat) under ~/.parax/projects/<slug>/ (Step 6.1). The
  plan id is the basename WITHOUT \`.md\` (\`{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}\`);
  the file is \`<plan-id>.md\` and the per-plan case file is \`<plan-id>-case.md\`
- Write the plan file directly at that path (a flat file in the project directory,
  NOT a bare \`plan.md\` in the cwd). Then Read it back and verify all 12 required
  \`## \` sections are present and non-empty — the LLM checks structure, no
  programmatic validator.
- Once verified and the user approves, plan.md
  is the living design doc — reviews edit its body directly to fix problems.
- Downstream reviews (plan-review, arch-review, autoplan) edit the plan body as
  needed AND append a single \`## REVIEW REPORT\` section at the end of the file
  (delete-old-write-new). /plan itself can also edit the plan in subsequent runs.
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete the plan file, zero traces. Any plan file that survives is validated`;
}
