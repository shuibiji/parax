/**
 * @fileoverview plan.md 结构(10 必填节 + plan-arch-review 追加 3 技术节)。
 * 设计基于行业 5 项目交叉矩阵。
 * 方案书是活的:评审可编辑、可追加。
 */
export function genPlanSections(): string {
  return `### Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, plan-arch-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. Reviews also append a \`## PARAX REVIEW REPORT\` section
(delete-old-write-new).

#### Mandatory sections (plan writes all 10 — non-empty required)

| # | Section | Content Source | Consumer |
|---|---------|---------------|----------|
| 1 | Problem Statement | Step 1 code investigation + Step 2.3 motivation answers (why/cost), merged into narrative | LLM (autoplan/plan-case/implement) |
| 2 | Motivation | Step 2.3 Q1 (why) + Q2 (cost of inaction); what happens if we don't do this | LLM (autoplan/plan-arch-review) |
| 3 | Constraints | Step 2.3 Q3 (scope/red lines) + Step 5.1 design constraints, as prose | LLM (implement/review) |
| 4 | Narrowest Wedge | Step 5.1 — the smallest independently shippable slice | LLM (plan-case) |
| 5 | Non-goals | Step 2.3 Q3 (explicitly out) + Step 5.1 deferred alternatives; prevents creep | LLM (implement) |
| 6 | Premises | Step 2.3 answers (user-evidenced) + gate evidence table (code-evidenced), each marked ✅ confirmed / ⚠️ revised / ❌ rejected | autoplan premise gate (hard: ≥1 confirmed) |
| 7 | Recommended Approach | Step 5.1 — chosen direction with rationale; rejected alternatives noted | LLM (implement) |
| 8 | Risks & Drawbacks | Gate evidence table (Axis C blind spots, Axis A/B falsification attempts) + Step 5.1 top risks | LLM (implement/review) |
| 9 | Dependencies | Step 1 code investigation + gate evidence (blocking dependencies); "none" if none | LLM (implement) |
| 10 | Open Questions | Step 2.3 (vague/unanswered motivation) + gate UNVERIFIABLE claims (Step 3.4); "none" if all settled | Human reference |

#### Technical sections (plan-arch-review appends these — NOT written by plan)

| # | Section | When | Consumer |
|---|---------|------|----------|
| — | Implementation Contract | plan-arch-review Step 6.2 | plan-case, implement, review |
| — | Failure Modes | plan-arch-review Step 6.2 | plan-case, implement, review |
| — | Implementation Tasks | plan-arch-review Step 6.3 | plan-case, implement |

Acceptance criteria are NOT a doc section: the per-plan cases produced by
plan-case ARE the acceptance standard (so there is no separate Success Criteria section).

#### Write Rules (write → review; fail ⇒ delete)

- Create a new plan file (flat) under ~/.parax/projects/<slug>/ (Step 6.2).
  The filename convention is \`{USER}-{BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md\`;
  the per-branch case file is \`{branch_safe}-plan-case.md\`.
- Write the plan file directly at that path (a flat file in the project directory,
  NOT a bare \`plan.md\` in the cwd). Then Read it back and verify the 10
  mandatory \`## \` sections above are present and non-empty — the LLM checks
  structure, no programmatic validator. Empty/"none" is acceptable only for
  Dependencies and Open Questions (the rest must have substance).
- Once verified and the user approves, plan.md is the living design doc.
- Downstream reviews (plan-review, plan-arch-review, autoplan) edit the plan body as
  needed AND append a single \`## PARAX REVIEW REPORT\` section at the end of the file
  (delete-old-write-new). plan-arch-review additionally appends technical sections
  (Implementation Contract, Failure Modes, Implementation Tasks).
- Fail path: validation never passes (max 3 tries) or the user walks away →
  delete the plan file, zero traces. Any plan file that survives is validated`;
}