/**
 * @fileoverview 构建计划正文和后续附加章节的写作模板
 */

/**
 * 生成 Plan 写作阶段的计划章节模板
 *
 * 由 plan Skill 在创建计划正文时消费
 * @returns 计划章节说明和写入规则
 */
export function genPlanSections(): string {
    return `### Plan Sections

plan.md is the living design doc: /plan writes the initial version,
and downstream reviews — plan-review, plan-eng-review, autoplan — stage a complete revision
when they find problems, then publish it through the shared TypeScript writer. There is no supersede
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

- For a separate requirement, create a new flat plan under the configured project plan directory
  (Step 6.2). For a correction to the exact active plan, keep its path and publish the complete
  staged revision through \`parax-plan-artifact.ts plan-replace\`; do not rename or duplicate it.
  The filename convention is \`{USER}-{ORIGIN_BRANCH}-plan-{YYYYMMDD}-{HHMMSS}.md\`;
  the branch segment records provenance and does not own the project plan.
- Write semantic Plan data only to the temporary JSON path reserved in Step 6.2. New mode starts
  from all-null optional fields; revise mode starts from the one typed \`PLAN_SNAPSHOT.planBase\` value.
  The model supplies section bodies and optional gate/evidence content only. The production
  \`plan-base-replace-staged\` command owns \`# Plan\`, optional lineage, gate headings, all ten base
  headings, independent-review heading, their order and cardinality. It renders into the exact staged
  path returned by preparation. New mode uses a reserved \`.md.partial\` beside the final plan; revise
  mode uses a unique \`plan-revision-<pid>-<uuid>.md\` under the ParaX state \`tmp/\` directory with its
  matching strict baseline sidecar. Never write fixed Plan Markdown or the durable plan path directly.
  Read the complete staged file back and confirm it communicates an identifiable requirement and
  chosen direction as concepts found anywhere in the body, not as a checklist of the ten headings.
  Include the template sections that apply; a section with genuinely nothing to say stays \`null\` or
  carries an explicit semantic "none" value rather than padded prose. A missing optional heading is
  never "structurally broken".
- After complete readback and user approval, publish through the production TypeScript command:
  \`new-publish\` creates the reserved new plan, while \`plan-replace\` validates the complete revision,
  rejects a stale baseline, and atomically replaces the exact existing plan. Never publish with shell
  redirection, \`mv\`, or another filesystem command.
- Downstream reviews (plan-review, plan-eng-review, autoplan) stage complete Plan revisions as
  needed and publish only through the shared writer. A standalone plan-review / plan-eng-review / codex run replaces the
  \`## PARAX REVIEW REPORT\`; it is terminal when CASE is absent and immediately precedes
  \`## PARAX CASE REPORT\` when CASE exists. Autoplan logs reviews to the ledger instead;
  the next standalone review rebuilds the report from that ledger. plan-eng-review also
  maintains Failure Modes and Implementation Tasks.
- If the plan is too thin to identify a requirement or a direction, tell the user it is
  thin and ask whether to revise or keep it — do NOT delete it for missing headings.
  Revise and re-read the staged draft, or publish it only when the user explicitly keeps it.
  A user who walks away leaves no final plan; remove the staged file.`;
}