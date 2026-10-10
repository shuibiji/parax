# gen-plan-case-adversarial-review

`scripts/resolvers/gen-plan-case-adversarial-review.ts`

## Purpose

`{{PLAN_CASE_ADVERSARIAL_REVIEW}}`，由 plan-case-review 使用：在结构、覆盖和反证检查之后，再跑一次全新的独立复核。前面的检查是主要评审，这一步不能代替它们。复核的准备和执行规则来自 `gen-planning-voice-protocol.ts`（阶段名 `plan-case-review`）。

## Flow

```text
说明：前面的检查是主要评审
复核前准备（genPlanningVoicePreflight）
最新完整 Plan 修订和同一候选 CASE → 既有共同材料，保留准确路径，不读取已移除的 Plan CASE 节点
复核执行（genPlanningVoicePass，阶段 plan-case-review）
保留返回的来源和共识数，写外部意见审计时用；两个复核方用完整的公共材料、固定顺序、质疑和降级规则
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| plan-case-review 的复核 | 依次输出说明、准备、执行和收尾 | `genPlanCaseAdversarialReview`（`:18`） | `test/gen-plan-case-adversarial-review.test.ts`：包含 plan-case-review 阶段的准备和执行文字 |
| 输入材料 | 消费最新 Plan 修订和完整独立 CASE 候选，不改变公共材料结构 | 使用本次实际路径和全文 | 拒绝旧 Plan、其他 Plan 用例和省略场景 |
| 两个宿主 | 准备和执行文字按宿主由复核协议生成 | 同上 | `test/gen-plan-case-adversarial-review.test.ts`：两个宿主都生成 |

## Dependencies

`scripts/resolvers/gen-planning-voice-protocol.ts`。

## Tests

`test/gen-plan-case-adversarial-review.test.ts`；另见 `test/plan-case-voice-rules.test.ts`。
