# gen-plan-sections

`scripts/resolvers/gen-plan-sections.ts`

## Purpose

`{{PLAN_SECTIONS}}`，由 plan 使用：把接受的需求内容填进 Plan 的语义字段。正式路径、文件名、元数据、标题、顺序和发布由 TypeScript 负责（`bin/parax-plan.ts`、`lib/plan-artifact.ts`；规则见 [Formal Plan](../../plan-doc.md#5-formal-plan)）。

固定的 15 个字段和顺序：problemStatement、motivation、constraints、narrowestWedge、nonGoals、premises、independentReviewEvidence、approachesConsidered、recommendedApproach、risksAndDrawbacks、dependencies、openQuestions、successCriteria、distributionPlan、nextSteps。其中 independentReviewEvidence 由代码单独保存，发布时排在 Premises 后面，其余 14 个和 `PLAN_BASE_SECTION_FIELDS` 一致。

## Flow

```text
有确认的内容，且不只是重复已定内容 ─▶ 给非空字符串
没有确认内容，或只是重复已定内容 ─▶ 给 null
TypeScript 省略 null 字段，按固定顺序渲染有内容的节；后来修订时加了内容的字段也按这个顺序出现
不编内容，不输出空节，不用 None. 之类的占位
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 字段表 | 15 个字段、标题和顺序固定 | `genPlanSections`（`:11`） | `test/gen-plan-sections.test.ts`：字段和标题与 Plan 代码一致 |
| 字段有确认内容，且不只是重复已定内容 | 非空字符串 | 同上 | `test/gen-plan-sections.test.ts`：null 和占位规则 |
| 字段没有确认内容，或只是重复已定内容 | null，渲染时省略 | 同上 | 同上 |

## Dependencies

`lib/plan-artifact.ts` 的 `PLAN_BASE_SECTION_FIELDS` 和 `INDEPENDENT_REVIEW_EVIDENCE_HEADING`。

## Tests

`test/gen-plan-sections.test.ts`。
