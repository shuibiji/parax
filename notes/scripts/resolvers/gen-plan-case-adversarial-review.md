# gen-plan-case-adversarial-review

`scripts/resolvers/gen-plan-case-adversarial-review.ts`

## Purpose

`{{PLAN_CASE_ADVERSARIAL_REVIEW}}`，由 [plan-case-review](../../plan-case-review-doc.md#case-preparation-and-independent-review) 使用：实际用例准备、保存检查和反证完成后，完整行为主审开始前，按 [Planning Voice Protocol](gen-planning-voice-protocol.md#flow) 的 Case 分支（阶段名 `plan-case-review`）运行双路复核，次数、宿主、结果比较和不可用时的处理都按该协议。真实意见交后续主审逐项核实，不能替代完整主审。

## Flow

```text
实际用例准备、保存检查及反证完成 → 说明后续仍须完整主审
复核前准备（genPlanningVoicePreflight）
本轮最新的完整 Plan 工作稿和同一实际保存的 CASE → 两路共同读取的材料，保留准确路径和完整正文
盲审不带主会话分析；接收准备阶段上下文的那一路只补已有准备观察、决定和待核问题，不伪造主审结论
复核执行（genPlanningVoicePass，阶段 plan-case-review）
保留来源、公共协议返回的一致／分歧计数及实际意见 → 进入完整主审；审计在所属流程收尾时写
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| plan-case-review 的复核 | 在实际用例准备后、完整主审前依次输出说明、准备、执行和交接 | `genPlanCaseAdversarialReview`（`:18`） | `test/gen-plan-case-adversarial-review.test.ts`：包含 plan-case-review 阶段的准备和执行文字 |
| 输入材料 | 读取本轮最新的 Plan 工作稿和同一实际 CASE 的完整正文；上下文只包含当时已有的准备材料 | 使用本次实际路径和全文 | 拒绝旧 Plan、其他 Plan 用例、省略场景和虚构已完成主审 |
| 两个宿主 | 准备和执行文字按宿主由复核协议生成 | 同上 | `test/gen-plan-case-adversarial-review.test.ts`：两个宿主都生成 |

## Dependencies

`scripts/resolvers/gen-planning-voice-protocol.ts` 的预检与执行见 [Planning Voice Protocol 的 Flow](gen-planning-voice-protocol.md#flow)；实际结果的审计交接见 [Plan Case Review 的 Tasks and Review Results](../../plan-case-review-doc.md#tasks-and-review-results)。

## Tests

`test/gen-plan-case-adversarial-review.test.ts`；另见 `test/plan-case-voice-rules.test.ts`。核对产物准备后、完整主审前的调用位置，以及真实准备上下文、完整共同输入、两路和不可用时的处理；生成文本检查不代替真实外审执行。
