/**
 * @fileoverview plan.md 长什么样:10 个章节的写作模板,外加评审后来追加的几节。
 *
 * 这 10 节是**给人照着写的模板,不是准入校验**。有内容就写,没内容可以写 "none"
 * 或者干脆省掉。**缺哪一节都不算"计划损坏"**——没有任何地方会按节名逐个检查、
 * 更不会因为缺一节就把计划判废删掉。计划太单薄到看不出需求和方向时,是告诉用户
 * "这计划太薄了,改还是留着",而不是替他删。
 *
 * 计划不是写完就定稿:后面的评审(plan-review / plan-eng-review / autoplan)
 * 发现问题会直接改正文,plan-eng-review 还会追加失败模式和任务清单。评审报告在没有
 * CASE 时位于末尾；有 CASE 时紧挨在它前面。plan-case 把一份当前 BDD 开发标准写进
 * 同一计划末尾，计划正文仍是完整需求。
 *
 * 哪一节给谁读,由读的那一方在自己手册里声明,这里不替别人记账。
 *
 * 模板里写 {{PLAN_SECTIONS}},构建时换成这个函数的返回值。
 *
 * 消费方(1 个):
 * - plan
 */
export function genPlanSections(): string {
  return `### Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, plan-eng-review, autoplan — edit its body directly
when they find problems, rather than routing back to /plan. There is no supersede
mechanism and no frontmatter. A standalone plan-review / plan-eng-review / codex run validates and
replaces one \`## PARAX REVIEW REPORT\` section through the shared plan-artifact writer. It is
terminal without CASE and immediately precedes terminal CASE when one exists.

#### Template sections (plan writes the ones that apply)

| # | Section | Content Source |
|---|---------|---------------|
| 1 | Problem Statement | Step 1 code investigation + Step 2.3 motivation answers (why/cost), merged into narrative |
| 2 | Motivation | Step 2.3 Q1 (why) + Q2 (cost of inaction); what happens if we don't do this |
| 3 | Constraints | Step 2.3 Q3 (scope/red lines) + Step 5.1 design constraints, as prose |
| 4 | Narrowest Wedge | Step 5.1 — the smallest independently shippable slice |
| 5 | Non-goals | Step 2.3 Q3 (explicitly out) + Step 5.1 deferred alternatives; a human-readable boundary for the reader — no skill reads it by name to enforce scope (scope-drift keys on Wedge / Approach / Constraints; it may pick this up only incidentally, when those are absent and it falls back to the full plan body) |
| 6 | Premises | Step 2.3 answers (user-evidenced) + gate evidence table (code-evidenced), each marked ✅ confirmed / ⚠️ revised / ❌ rejected |
| 7 | Recommended Approach | Step 5.1 — chosen direction with rationale; rejected alternatives noted |
| 8 | Risks & Drawbacks | Gate evidence table (Axis C blind spots, Axis A/B falsification attempts) + Step 5.1 top risks |
| 9 | Dependencies | Step 1 code investigation + gate evidence (blocking dependencies); "none" if none |
| 10 | Open Questions | Step 2.3 (vague/unanswered motivation) + gate UNVERIFIABLE claims (Step 3.4); "none" if all settled |

Which skill reads which section is each reader's own business: every downstream
skill's manual declares its own reading list (e.g. implement names the four
sections it consumes; plan-eng-review walks \`## Dependencies\` and
\`## Open Questions\` item by item). This file does not keep that registry.

#### Review-appended sections (added later by review skills — NOT written by plan)

| # | Section | When |
|---|---------|------|
| — | Failure Modes | plan-eng-review Step 5.2 |
| — | Implementation Tasks | plan-eng-review Step 5.3 |

#### Outside-Voice section (conditional — written at plan creation only)

\`## Independent Review Evidence\` is a CONDITIONAL section, NOT part of the plan template
above. It is written exactly once, by /plan Step 6.2, when the second opinion ran during
/plan. Its substance is the second opinion's independent cold read — steelman, key
insight, challenged premise; verbatim or close paraphrase. If the second opinion did NOT
run (disabled / unavailable / skipped), the section is omitted entirely — do not write an
empty one. Later second opinions do not touch it: the standalone reviews present their
outside voice in conversation and persist a \`type:"outside-voice"\` ledger record;
autoplan's per-phase dual voices persist as \`autoplan-voices\` ledger records
(audit-trail-only) and surface at the final gate's consensus tables.

CASE is not a substitute for a Success Criteria section or any other plan content. When
/plan-case runs, it appends or replaces one terminal
\`## PARAX CASE REPORT\` whose flat scenarios are supplementary product-to-development
behavior standards. The plan remains the primary requirement.

#### Write Rules (write → readback)

- For a separate requirement, create a new flat plan under ~/.parax/projects/<slug>/
  (Step 6.2). For a correction to the exact active plan, keep its path and publish the complete
  staged revision through \`parax-plan-artifact.ts plan-replace\`; do not rename or duplicate it.
  The filename convention is \`{USER}-{ORIGIN_BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md\`;
  the branch segment records provenance and does not own the project plan.
- Write the draft to the staged \`.md.partial\` path beside the final plan, NOT to the final
  \`.md\` path or a bare \`plan.md\` in the cwd. Then Read the staged file back and confirm it
  is readable and communicates an identifiable requirement and a chosen direction — as
  CONCEPTS found anywhere in the body, NOT a checklist of the 10 headings. Include the
  template sections that apply; a section with genuinely nothing to say may be marked
  "none" or omitted rather than padded. A missing heading is never "structurally broken".
- Publish with the Step 6.3 \`mv\` only after readback and user approval. Until that rename,
  plan locators ignore the staged file; after publication, plan.md is the living design doc.
- Downstream reviews (plan-review, plan-eng-review, autoplan) edit the plan body as
  needed. A standalone plan-review / plan-eng-review / codex run replaces the
  \`## PARAX REVIEW REPORT\`; it is terminal when CASE is absent and immediately precedes
  \`## PARAX CASE REPORT\` when CASE exists. Autoplan logs reviews to the ledger instead;
  the next standalone review rebuilds the report from that ledger. plan-eng-review also
  maintains Failure Modes and Implementation Tasks.
- If the plan is too thin to identify a requirement or a direction, tell the user it is
  thin and ask whether to revise or keep it — do NOT delete it for missing headings.
  Revise and re-read the staged draft, or publish it only when the user explicitly keeps it.
  A user who walks away leaves no final plan; remove the staged file.`;
}