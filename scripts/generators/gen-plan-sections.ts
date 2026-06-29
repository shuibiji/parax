/**
 * @fileoverview plan.md 结构(10 必填节 + arch-review 追加 3 技术节)。
 * 设计基于行业 5 项目交叉矩阵。
 * 方案书是活的:评审可编辑、可追加。
 */
export function genDocSections(): string {
  return `## Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, arch-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. Reviews also append a \`## REVIEW REPORT\` section
(delete-old-write-new).

### Mandatory sections (plan writes all 10 — non-empty required)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 0+1 full picture + Step 3 goals/non-goals merged into the narrative | LLM (autoplan/case/implement) |
| 2 | Motivation | Why now; cost of inaction; what happens if we don't do this | LLM (autoplan/arch-review) |
| 3 | Constraints | Step 3+5, prose constraints + red lines (no numbering scheme) | LLM (implement/review) |
| 4 | Narrowest Wedge | Step 4 — the smallest independently shippable slice | LLM (case) |
| 5 | Non-goals | Explicitly what is NOT in scope this round — prevents creep | LLM (implement) |
| 6 | Premises | Step 2+3, each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 7 | Recommended Approach | Step 4 — chosen direction with rationale. When alternatives existed, note which were rejected and why | LLM (implement) |
| 8 | Risks & Drawbacks | Step 3+4 — what could go wrong | LLM (implement/review) |
| 9 | Dependencies | Step 3 — blockers/prerequisites; "none" if there are none | LLM (implement) |
| 10 | Open Questions | Step 2 (🟡 unverified premises) + Step 3 (dynamic asked but unsettled); "none" if all settled | Human reference |

### Technical sections (arch-review appends these — NOT written by plan)

| # | Section | When | Consumer |
|---|---------|------|----------|
| — | Implementation Contract | arch-review Step 6.2 | case, implement, review |
| — | Failure Modes | arch-review Step 6.2 | case, implement, review |
| — | Implementation Tasks | arch-review Step 6.3 | case, implement |

Acceptance criteria are NOT a doc section: per-plan case produced by
case ARE the acceptance standard (so there is no separate Success Criteria section).

### Write Rules (write → review; fail ⇒ delete)

- Create a new plan file (flat) under ~/.parax/projects/<slug>/ (Step 6.1).
  The filename convention is \`{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md\`;
  the per-branch case file is \`{branch_safe}-case.md\`.
- Write the plan file directly at that path (a flat file in the project directory,
  NOT a bare \`plan.md\` in the cwd). Then Read it back and verify the 10
  mandatory \`## \` sections above are present and non-empty — the LLM checks
  structure, no programmatic validator. Empty/"none" is acceptable only for
  Dependencies and Open Questions (the rest must have substance).
- Once verified and the user approves, plan.md is the living design doc.
- Downstream reviews (plan-review, arch-review, autoplan) edit the plan body as
  needed AND append a single \`## REVIEW REPORT\` section at the end of the file
  (delete-old-write-new). arch-review additionally appends technical sections
  (Implementation Contract, Failure Modes, Implementation Tasks).
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete the plan file, zero traces. Any plan file that survives is validated`;
}