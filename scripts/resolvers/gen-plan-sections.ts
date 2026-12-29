/**
 * @fileoverview 构建 Plan 正文使用的字段映射
 */

/**
 * 生成 Plan 语义字段映射
 *
 * 由 plan Skill 在整理确认后的计划内容时消费
 * @returns Plan 字段来源
 */
export function genPlanSections(): string {
    return `### Plan Fields

The Skill assigns the accepted requirement content to the semantic fields below. TypeScript owns the
formal reference, readable key, metadata, Markdown headings, heading order, and publication transaction.

| # | Field | Fixed heading | Content source |
|---|-------|---------------|----------------|
| 1 | \`problemStatement\` | \`## Problem Statement\` | The engineering problem and current behavior established from the request and repository |
| 2 | \`motivation\` | \`## Motivation\` | Why the change is needed and the cost of leaving the current behavior unchanged |
| 3 | \`constraints\` | \`## Constraints\` | Technical limits, compatibility requirements, and behavior that must remain unchanged |
| 4 | \`narrowestWedge\` | \`## Narrowest Wedge\` | The smallest complete implementation that solves the confirmed problem |
| 5 | \`nonGoals\` | \`## Non-goals\` | Work explicitly excluded from this Plan |
| 6 | \`premises\` | \`## Premises\` | Engineering premises confirmed by the user or authorized policy |
| 7 | \`independentReviewEvidence\` | \`## Independent Review Evidence\` | The one usable optional review and the user's decision on each premise it challenged |
| 8 | \`approachesConsidered\` | \`## Approaches Considered\` | Summarize the two or three engineering approaches already compared and their relative effort. For each approach the user explicitly ruled out during the discussion, use one line to name it, mark it as rejected, and include the reason if one was given. |
| 9 | \`recommendedApproach\` | \`## Recommended Approach\` | The user’s choice with any reason given, or the authorized policy’s choice with its required reason |
| 10 | \`risksAndDrawbacks\` | \`## Risks & Drawbacks\` | Risks, costs, and limits of the selected approach |
| 11 | \`dependencies\` | \`## Dependencies\` | Dependencies required for implementation |
| 12 | \`openQuestions\` | \`## Open Questions\` | Questions still unresolved at publication |
| 13 | \`successCriteria\` | \`## Success Criteria\` | Verifiable conditions that define completion |
| 14 | \`distributionPlan\` | \`## Distribution Plan\` | How the change reaches its real use environment |
| 15 | \`nextSteps\` | \`## Next Steps\` | Concrete implementation tasks in order |

These fields define the fixed catalog and order of possible Plan sections, not fifteen mandatory Markdown
sections. Pass \`null\` when a field has no confirmed content or only restates what is already settled;
otherwise, pass a non-empty string. Give each confirmed decision its own bullet; keep any reason the user gave
and always include the rationale for policy decisions. TypeScript
omits \`null\` fields and renders every present section in the fixed order, including fields that gain content
in a later revision. Do not invent content, emit empty sections, or use placeholders such as \`None.\`.`;
}
