# gen-benefits-from

`scripts/resolvers/gen-benefits-from.ts`

## Purpose

`{{BENEFITS_FROM}}`，由 autoplan、plan-case-review、plan-eng-review 使用：前面的 Plan 检查没找到当前分支的 Plan 时，提议先跑 /plan，而不是直接停。

## Flow

```text
用提问说明没有 Plan，/plan 能给出结构化的问题陈述、前提质疑和备选方案，大约 10 分钟，Plan 按需求而不是按产品写
  A 现在跑 /plan（推荐，跑完接着做）
  B 先停，我自己写 Plan 再重跑这个 Skill
提问失败时的特殊处理：spawned 会话不能按推荐选 A（无人值守的子会话会直接进入 /plan 的交互提问），改选 B；
  headless 按前言的 BLOCKED 规则，并以 “No plan on branch <branch> — run /plan first, then re-run this skill.” 结尾
选 A ─▶ 读 ${PARAX_ROOT}/skills/plan/SKILL.md 内联执行；跳过它的前言（已经在上下文里）和 Phase 6: Handoff（那是 /plan 交给下一阶段的，这里只是借用）
       /plan 完成后，保留它返回的规范 PLAN_FILE 和严格读取的 PLAN_SNAPSHOT，不重新做默认选择，不扫描 Plan 目录；
       按 Plan 检查里“带入了确切路径”的那条分支，对同一个 PLAN_FILE 跑 read-published，用返回的完整对象替换 PLAN_SNAPSHOT，
       从 Plan 检查之后的一步继续
       /plan 没有返回规范的 PLAN_FILE 和 PLAN_SNAPSHOT（用户可能取消了）─▶ 停下
选 B ─▶ 干净地停下；本次会话不再提议；之后 Plan 检查还是没找到就直接停，说明先跑 /plan
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没有 Plan | 提议两个选项，推荐 A | `genBenefitsFrom`（`:11`） | `test/gen-benefits-from.test.ts`：两个选项和推荐 |
| spawned 会话提问失败 | 选 B，不进 /plan | 同上 | `test/gen-benefits-from.test.ts`：子会话选 B |
| headless 提问失败 | BLOCKED，以固定句结尾 | 同上 | `test/gen-benefits-from.test.ts`：无人值守会话的结尾句 |
| 选 A | 内联跑 /plan，跳过前言和 Phase 6: Handoff，用返回的 Plan 继续 | 同上 | `test/gen-benefits-from.test.ts`：跳过的两节和接着用的 Plan；`test/resolver-sections-contract.test.ts`：内联时跳过前言和交接 |
| /plan 没有返回 Plan | 停下 | 同上 | `test/gen-benefits-from.test.ts`：没有返回 Plan 时停下 |
| 选 B | 停下，不再提议 | 同上 | `test/gen-benefits-from.test.ts`：拒绝后不再提议 |

## Dependencies

`skills/plan/SKILL.md`（交接一节叫 “Phase 6: Handoff”）；`{{PLAN_SELECTION_POLICY}}` 的带入路径分支；`bin/parax-plan.ts read-published`。

## Tests

`test/gen-benefits-from.test.ts`。
