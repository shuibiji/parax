# gen-benefits-from

`scripts/resolvers/gen-benefits-from.ts`

## Purpose

`autoplan`、`plan-eng-review` 和 `plan-case-review` 使用 `{{BENEFITS_FROM}}`。Plan 选择返回 `NO_PLAN` 时（没有候选，或默认选中的 Plan 与当前目标不符），提议先运行 `/parax-plan`。用户指出选错时列候选；显式或带入引用读错时保留原错。

## Flow

Claude、Codex、AGY 分别使用 `AskUserQuestion`、`request_user_input`、`ask_question`，提问失败按[提问格式的 Flow](preamble/gen-ask-user-format.md#flow)处理；公共回退采用推荐项时，继续本节的 A 路径。

```text
用提问说明没有找到与当前目标匹配的 Plan，/parax-plan 能给出结构化的问题陈述、前提检查（需求依赖的前提是否成立）和备选方案，大约 10 分钟，Plan 针对这一次需求写，记录这次改动背后的考虑
  A 现在跑 /parax-plan（推荐，跑完接着做）
  B 先停，我自己写 Plan 再重跑这个 Skill
提问失败 ─▶ 公共提问规则；取得选项后继续对应路径
选 A ─▶ 读 ${PARAX_ROOT}/skills/plan/SKILL.md 在本次流程中执行；跳过它的前言（已经在上下文里）和 Phase 6: Handoff（那是 /parax-plan 交给下一阶段的，这里只是借用）
       /parax-plan 加载失败，或未返回本次已发布 Plan 的准确引用 PLAN_FILE ─▶ 说明已知情况，只停下依赖这份 Plan 的步骤
       拿到本次已发布 Plan 的准确引用 PLAN_FILE 后，即使未随附完整快照，也沿用该引用，不重新做默认选择，不重新查询候选；
       按 Plan 检查里“带入了确切引用”的那条分支，对同一个 PLAN_FILE 跑 read-published；读取成功才将返回的完整对象作为 PLAN_SNAPSHOT，
       从 Plan 检查之后的一步继续；读取失败沿用 Plan 选择的失败出口
选 B ─▶ 结束本次执行，告诉用户准备好 Plan 后再运行本 Skill；本次会话不再提议；之后仍未找到匹配的 Plan 时直接停下，说明准备好 Plan 后再运行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan 选择返回 NO_PLAN | 提议两个选项，推荐 A | `genBenefitsFrom`（`:12`） | `test/gen-benefits-from.test.ts`：两个选项和推荐 |
| 提问失败 | 照公共提问规则处理；公共回退采用推荐项时走 A 路径 | 同上 | `test/gen-benefits-from.test.ts`：失败处理只引用公共规则 |
| 选 A | 在当前流程中执行 /parax-plan，跳过前言和 Phase 6: Handoff；按返回的确切引用读取正式 Plan，成功才采用完整快照并继续，失败沿用 Plan 选择的失败出口 | 同上 | `test/gen-benefits-from.test.ts`：跳过的两节和接着用的 Plan |
| /parax-plan 加载失败，或未返回本次已发布 Plan 的准确引用 | 说明已知情况，只停下依赖这份 Plan 的步骤 | 同上 | `test/gen-benefits-from.test.ts`：指引先说明何时停下，再使用返回的 Plan |
| 选 B | 停下，不再提议 | 同上 | `test/gen-benefits-from.test.ts`：拒绝后不再提议 |

## Dependencies

`skills/plan/SKILL.md` 的借用和返回见 [Invocation Boundaries](../../plan-doc.md#invocation-boundaries)；`{{PLAN_SELECTION_POLICY}}` 的触发、带入引用分支和失败出口见 [Plan 选择的 Flow](gen-plan-selection-policy.md#flow)；`bin/parax-plan.ts read-published` 消费的正式对象归属见 [Formal Plan](../../plan-doc.md#formal-plan)。

## Tests

- `test/gen-benefits-from.test.ts` 免费核对生成的提议、两种选择、内联交接和停止条件。`test/workflow-mode-matrix.test.ts` 检查三个入口生成后的提议和分流。
- `test/skill-e2e-dynamic-generators.test.ts` 用一道无工具决策题核对推荐项、拒绝、取消，以及已有准确引用但缺少快照时的回读选择。
- `test/skill-e2e-prerequisite-inline-plan.test.ts` 检查选 A 后发布 Plan、按原引用回读及父流程准备工作稿的顺序。`test/skill-e2e-exception-branches.test.ts` 检查三个入口实际提问并收到 B 后停下，未读取 Plan Skill，也未写入业务产物。

以上三份 E2E 属付费测试，运行须另行批准。
