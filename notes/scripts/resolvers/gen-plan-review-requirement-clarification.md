# gen-plan-review-requirement-clarification

`scripts/resolvers/gen-plan-review-requirement-clarification.ts`

## Purpose

`{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}`，由 plan-review 使用：前提质疑发现需求本身要重新梳理时，借用 /plan 的需求梳理部分。这次借用不重新发布 Plan，也不换 `PLAN_FILE`，只用 `update-base` 改当前修订版的 Plan 基本字段。

## Flow

```text
问用户一次要不要跑 /plan 的需求梳理
 ├─ 拒绝 ─▶ 用现有证据继续评审，本次运行不再问
 └─ 同意 ─▶ 用 Read 读完整的 ${PARAX_ROOT}/skills/plan/SKILL.md
      ├─ 读不到 ─▶ 说明需求梳理不可用，用当前 PLAN_TEMP 继续，不编 Plan 规则
      └─ 读到 ─▶ 父流程 /plan-review 控制，只按原顺序执行 7 节：
                 Phase 1: Context Gathering、Phase 2: Requirement Clarification、Phase 2.5: Related Plan Discovery、
                 Phase 2.75: External Practices、Phase 3: Premise Challenge、Phase 4: Alternatives Generation、Phase 4.5: Plan Synthesis
                 跳过前言、Prior Decisions、Prior Learnings、独立复核、正式写 Plan、发布、决定日志、经验、退出、交接和下一步推荐
                 Phase 2.5 找到的相关 Plan 只当证据，不能替换 PLAN_FILE、建新 Plan 或改变当前 Plan 的身份
                 读到的某节要走出允许范围 ─▶ 交回父流程
                 没得到确认的修订内容就失败 ─▶ 说明什么不可用，按原样继续，不编改动
得到确认的内容后，和 PLAN_SNAPSHOT.planBase 及最新严格读回的 PLAN_TEMP 逐字段比较
只放真正变了的非空字段（Plan 基本字段加 independentReviewEvidence），不放 null、没变的字段、supersedes、restorePoint、失败模式、实现任务、评审报告和 CASE
 ├─ 没有变化 ─▶ 不需要更新
 └─ 有变化 ─▶ 用 Write 把 JSON 写到 ${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/ 下唯一的文件，读回确认
             bun parax-plan.ts update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT"
             bun parax-plan.ts read-revision "$PLAN_TEMP"
             成功 ─▶ 删掉暂存文件；读回结果作为新的 PLAN_SNAPSHOT；确认给的字段都变了、没给的字段语义不变、PLAN_TEMP 没换
             失败 ─▶ 停下，保留 PLAN_TEMP 和暂存 JSON 供排查
模型从不直接改 PLAN_FILE
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 用户拒绝 | 按现有证据继续，不再问 | `genPlanReviewRequirementClarification`（`:12`） | `test/gen-plan-review-requirement-clarification.test.ts`：拒绝后不再问 |
| /plan 读不到 | 说明不可用，继续 | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：读不到时继续且不编规则 |
| 借用的 7 节 | 只跑这 7 节，按原顺序 | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：引用列表严格按 7 节顺序，且每节标题在 /plan 中各存在一次；不把标题断言当作模型实际按需读取 |
| 要跳过的部分 | 前言、发布、交接等都跳过 | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：跳过清单 |
| 相关 Plan | 只当证据，不换 PLAN_FILE | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：不替换 PLAN_FILE |
| 没有字段变化 | 不更新 | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：只放变了的字段 |
| 有字段变化 | update-base 后严格读回 | `parax-plan.ts update-base`、`read-revision` | `test/gen-plan-review-requirement-clarification.test.ts`：更新和读回命令 |
| 更新或读回失败 | 停下，保留文件 | 同上 | `test/gen-plan-review-requirement-clarification.test.ts`：失败时停下并保留文件 |

## Dependencies

`skills/plan/SKILL.md` 的 7 个阶段标题；`bin/parax-plan.ts update-base <修订文件>`（从标准输入读 JSON）和 `read-revision`；`lib/plan-artifact.ts` 的 Plan 基本字段。

## Tests

`test/gen-plan-review-requirement-clarification.test.ts`。
