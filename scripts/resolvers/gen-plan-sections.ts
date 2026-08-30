/**
 * @fileoverview 构建 Plan 正文和发布阶段使用的字段映射
 */

/**
 * 生成 Plan 语义字段和正式发布规则
 *
 * 由 plan Skill 在整理确认后的计划内容时消费
 * @returns Plan 字段来源和 TypeScript 发布规则
 */
export function genPlanSections(): string {
    return `### Plan Fields

The Skill assigns the accepted requirement content to the semantic fields below. TypeScript owns the
formal path, filename, metadata, Markdown headings, heading order, and publication transaction.

| # | Field | Fixed heading | Content source |
|---|-------|---------------|----------------|
| 1 | \`problemStatement\` | \`## Problem Statement\` | The engineering problem and current behavior established from the request and repository |
| 2 | \`motivation\` | \`## Motivation\` | Why the change is needed and the cost of leaving the current behavior unchanged |
| 3 | \`constraints\` | \`## Constraints\` | Technical limits, compatibility requirements, and behavior that must remain unchanged |
| 4 | \`narrowestWedge\` | \`## Narrowest Wedge\` | The smallest complete engineering scope that can be verified independently |
| 5 | \`nonGoals\` | \`## Non-goals\` | Work explicitly excluded from this Plan |
| 6 | \`premises\` | \`## Premises\` | Engineering premises confirmed by the user |
| 7 | \`approachesConsidered\` | \`## Approaches Considered\` | The two or three compared engineering approaches |
| 8 | \`recommendedApproach\` | \`## Recommended Approach\` | The approach selected by the user and the reason for that choice |
| 9 | \`risksAndDrawbacks\` | \`## Risks & Drawbacks\` | Risks, costs, and limits of the selected approach |
| 10 | \`dependencies\` | \`## Dependencies\` | Dependencies required for implementation, or \`none\` |
| 11 | \`openQuestions\` | \`## Open Questions\` | Questions still unresolved at publication, or \`none\` |
| 12 | \`successCriteria\` | \`## Success Criteria\` | Verifiable conditions that define completion |
| 13 | \`distributionPlan\` | \`## Distribution Plan\` | How the change reaches its real use environment |
| 14 | \`nextSteps\` | \`## Next Steps\` | The next action after the formal Plan is published |

When the optional independent review returned one usable result, pass its accepted conclusion as
\`independentReviewEvidence\`; otherwise pass \`null\`. TypeScript renders that value as
\`## Independent Review Evidence\` immediately after \`## Premises\`. A field whose section does not
apply is \`null\` and TypeScript omits that heading.

### Publication

- Keep the complete Plan content in the conversation until the user accepts it.
- After acceptance, write one closed semantic JSON object containing only \`sections\` and
  \`independentReviewEvidence\`.
- \`new-publish\` resolves the current branch. If that branch already has a canonical Plan, TypeScript
  strictly parses the most recently modified one and writes its filename in \`Supersedes\`.
- TypeScript writes the new Plan as \`{user}-{branch}-plan-{datetime}.md\` under the configured project
  Plan directory. The prior Plan remains unchanged.
- TypeScript renders the complete Markdown in memory, validates it, acquires the Plan-family lock,
  writes a same-directory internal temporary file, syncs it, atomically renames it, syncs the directory,
  and strictly reads the formal Plan before returning its path and snapshot.
- The internal temporary file is not a Plan candidate. If publication stops before rename, no new formal
  Plan exists. If it stops after rename, the formal path contains the complete new Plan.
- A parser error stops the workflow. Concurrent publications receive distinct canonical filenames.`;
}
