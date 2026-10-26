# gen-benefits-from

`scripts/resolvers/gen-benefits-from.ts`

## Purpose

`{{BENEFITS_FROM}}`，由 autoplan、plan-eng-review、plan-case-review 使用：前面的 Plan 选择返回 NO_PLAN 时（没有候选，或自动选中的 Plan 与当前目标不符），提议先跑 /plan，而不是直接停；已取得 Plan、正在等用户选择或读取失败时，按 Plan 选择对应的出口处理。

## Flow

```text
用提问说明没有 Plan，/plan 能给出结构化的问题陈述、前提检查（需求依赖的前提是否成立）和备选方案，大约 10 分钟，Plan 针对这一次需求写，记录这次改动背后的考虑
  A 现在跑 /plan（推荐，跑完接着做）
  B 先停，我自己写 Plan 再重跑这个 Skill
提问失败全部照公共提问规则：是否已展示、是否重试、是否等待，spawned 选推荐项 A，interactive 用文字版。
选 A ─▶ 读 ${PARAX_ROOT}/skills/plan/SKILL.md 在本次流程中执行；跳过它的前言（已经在上下文里）和 Phase 6: Handoff（那是 /plan 交给下一阶段的，这里只是借用）
       /plan 完成后，保留它返回的正式 Plan 准确路径 PLAN_FILE 和严格读取的 PLAN_SNAPSHOT，不重新做默认选择，不扫描 Plan 目录；
       按 Plan 检查里“带入了确切路径”的那条分支，对同一个 PLAN_FILE 跑 read-published，用返回的完整对象替换 PLAN_SNAPSHOT，
       从 Plan 检查之后的一步继续
       /plan 没有返回正式 Plan 准确路径 PLAN_FILE 和 PLAN_SNAPSHOT（用户可能取消了）─▶ 停下
选 B ─▶ 结束本次执行；本次会话不再提议；之后 Plan 检查还是没找到就直接停，说明先跑 /plan
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan 选择返回 NO_PLAN | 提议两个选项，推荐 A | `genBenefitsFrom`（`:11`） | `test/gen-benefits-from.test.ts`：两个选项和推荐 |
| 提问失败 | 照公共提问规则处理；spawned 选推荐项 A，接着走选 A 的路径 | 同上 | `test/gen-benefits-from.test.ts`：失败处理只引用公共规则 |
| 选 A | 在当前流程中执行 /plan，跳过前言和 Phase 6: Handoff，用返回的 Plan 继续 | 同上 | `test/gen-benefits-from.test.ts`：跳过的两节和接着用的 Plan；`test/resolver-sections-contract.test.ts`：在当前流程中执行时跳过前言和交接 |
| /plan 没有返回 Plan | 停下 | 同上 | `test/gen-benefits-from.test.ts`：没有返回 Plan 时停下 |
| 选 B | 停下，不再提议 | 同上 | `test/gen-benefits-from.test.ts`：拒绝后不再提议 |

## Dependencies

`skills/plan/SKILL.md`（交接一节叫 “Phase 6: Handoff”）；`{{PLAN_SELECTION_POLICY}}` 的带入路径分支；`bin/parax-plan.ts read-published`。

## Tests

`test/gen-benefits-from.test.ts`。
