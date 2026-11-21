# gen-benefits-from

`scripts/resolvers/gen-benefits-from.ts`

## Purpose

`{{BENEFITS_FROM}}`，由 autoplan、plan-eng-review、plan-case-review 使用：前面的 Plan 选择返回 NO_PLAN 时（没有候选，或自动选中的 Plan 与当前目标不符），提议先跑 /plan，而不是直接停；已取得 Plan、正在等用户选择或读取失败时，按 Plan 选择对应的出口处理。

## Flow

提问失败按[提问格式的 Flow](preamble/gen-ask-user-format.md#flow)处理；公共回退采用推荐项时，继续本节的 A 路径。

```text
用提问说明没有 Plan，/plan 能给出结构化的问题陈述、前提检查（需求依赖的前提是否成立）和备选方案，大约 10 分钟，Plan 针对这一次需求写，记录这次改动背后的考虑
  A 现在跑 /plan（推荐，跑完接着做）
  B 先停，我自己写 Plan 再重跑这个 Skill
提问失败 ─▶ 公共提问规则；取得选项后继续对应路径
选 A ─▶ 读 ${PARAX_ROOT}/skills/plan/SKILL.md 在本次流程中执行；跳过它的前言（已经在上下文里）和 Phase 6: Handoff（那是 /plan 交给下一阶段的，这里只是借用）
       /plan 加载失败，或没拿齐本次正式 Plan 的准确路径 PLAN_FILE 和完整快照 PLAN_SNAPSHOT ─▶ 说明已知情况，只停下依赖这份 Plan 的步骤
       /plan 完成后，保留它返回的正式 Plan 准确路径 PLAN_FILE 和严格读取的 PLAN_SNAPSHOT，不重新做默认选择，不扫描 Plan 目录；
       按 Plan 检查里“带入了确切路径”的那条分支，对同一个 PLAN_FILE 跑 read-published，用返回的完整对象替换 PLAN_SNAPSHOT，
       从 Plan 检查之后的一步继续
选 B ─▶ 结束本次执行；本次会话不再提议；之后 Plan 检查还是没找到就直接停，说明先跑 /plan
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan 选择返回 NO_PLAN | 提议两个选项，推荐 A | `genBenefitsFrom`（`:11`） | `test/gen-benefits-from.test.ts`：两个选项和推荐 |
| 提问失败 | 照公共提问规则处理；公共回退采用推荐项时走 A 路径 | 同上 | `test/gen-benefits-from.test.ts`：失败处理只引用公共规则 |
| 选 A | 在当前流程中执行 /plan，跳过前言和 Phase 6: Handoff，用返回的 Plan 继续 | 同上 | `test/gen-benefits-from.test.ts`：跳过的两节和接着用的 Plan |
| /plan 加载失败，或没拿齐本次正式 Plan 的准确路径和完整快照 | 说明已知情况，只停下依赖这份 Plan 的步骤 | 同上 | `test/gen-benefits-from.test.ts`：指引先说明何时停下，再使用返回的 Plan |
| 选 B | 停下，不再提议 | 同上 | `test/gen-benefits-from.test.ts`：拒绝后不再提议 |

## Dependencies

`skills/plan/SKILL.md` 的借用和返回见 [Invocation Boundaries](../../plan-doc.md#invocation-boundaries)；`{{PLAN_SELECTION_POLICY}}` 的触发、带入路径分支和失败出口见 [Plan 选择的 Flow](gen-plan-selection-policy.md#flow)；`bin/parax-plan.ts read-published` 消费的正式对象归属见 [Formal Plan](../../plan-doc.md#formal-plan)。

## Tests

`test/gen-benefits-from.test.ts`。
