# gen-plan-sections

`scripts/resolvers/gen-plan-sections.ts`

## Purpose

`plan` 在 Phase 4.5（Plan Synthesis）使用 `{{PLAN_SECTIONS}}`，把已确认的需求整理为 Plan 的语义字段。正式引用、可读编号、元数据、标题、顺序和发布由 TypeScript 负责（`bin/parax-plan.ts`、`lib/artifacts/plan-artifact.ts`；规则见 [Formal Plan](../../plan-doc.md#5-formal-plan)）。

固定的 15 个字段和顺序：problemStatement、motivation、constraints、narrowestWedge、nonGoals、premises、independentReviewEvidence、approachesConsidered、recommendedApproach、risksAndDrawbacks、dependencies、openQuestions、successCriteria、distributionPlan、nextSteps。其中 independentReviewEvidence 由代码单独保存，发布时排在 Premises 后面，其余 14 个和 `PLAN_BASE_SECTION_FIELDS` 一致。

## Flow

```text
有确认的内容，且不只是重复已定内容 ─▶ 给非空字符串；其中每项已确认的决定单列一条，讨论中已说明的理由写在同一条
  └─ approachesConsidered 中，用户在讨论中明确排除的方案，每个用一行写明名称和已排除的决定；讨论中给过理由，就附在同一行
没有确认内容，或只是重复已定内容 ─▶ 给 null
TypeScript 省略 null 字段，按固定顺序渲染有内容的节；后来修订时加了内容的字段也按这个顺序出现
不编内容，不输出空节，不用 None. 之类的占位
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 字段表 | 15 个字段、标题和顺序固定 | `genPlanSections`（`:11`） | 字段单测逐项核对字段、标题和顺序；三家宿主均在 Phase 4.5 标题后展示完整正文：Claude 在写作分段的读取指令前，Codex 和 AGY 在内联的 Phase 5 标题前 |
| 字段有确认内容，且不只是重复已定内容 | 非空字符串；其中每项已确认的决定单列一条，附上讨论中已说明的理由 | plan 按指引填值 | 直接测试检查生成指引：字段填非空字符串，每项决定单列一条，讨论中给过的理由写在同一条 |
| 用户在讨论中明确排除某个方案 | 在 approachesConsidered 中用一行写明哪个方案已被排除；讨论中给过理由，就附在同一行 | plan 整理已比较的方案时填写 | 直接测试检查该字段的生成文字 |
| 字段没有确认内容，或只是重复已定内容 | null，渲染时省略 | plan 填 null；正式 Plan 的 TypeScript 渲染代码省略该节 | 直接测试检查生成文字中的 null、省略和禁用占位规则 |

## Dependencies

生成器无运行时代码依赖。字段单测用 `lib/artifacts/plan-artifact.ts` 的 `PLAN_BASE_SECTION_FIELDS` 和 `INDEPENDENT_REVIEW_EVIDENCE_HEADING` 校对字段、标题和顺序。

## Tests

- `test/gen-plan-sections.test.ts`：核对字段映射、顺序与填写规则。
- `test/plan-skill-publication-wiring.test.ts`：核对 Claude 和 Codex 产物中字段表和填写规则的完整内容及所在位置。
- `test/touchfiles.test.ts`：只改生成器时，选中 `codex-planning-host`、`learning-consumption`、`pipeline-handoffs`、`plan-review-interruption-recovery` 和 `prerequisite-inline-plan` 这 5 份付费套件。选测只核对名单，不执行这些套件。
