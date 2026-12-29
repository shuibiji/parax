# gen-plan-case-adversarial-review

`scripts/resolvers/gen-plan-case-adversarial-review.ts`

## Purpose

`{{PLAN_CASE_ADVERSARIAL_REVIEW}}`，由 [plan-case-review](../../plan-case-review-doc.md#case-preparation-and-independent-review) 使用：实际用例准备、保存检查和反证完成后，完整行为主审开始前，按 [Planning Voice Protocol](gen-planning-voice-protocol.md#flow) 的 Case 分支（阶段名 `plan-case-review`）执行本轮挑战。独立运行时使用本次预检，Autoplan 沿用本轮已有结果。参与方、次序、结果比较和不可用时的处理由共享协议负责。实际观察和可用外部意见交完整主审核实；保留真实来源、外审发现数（`findings`）、共识计数和限制，只有取得有效外部意见，所属流程才在收尾写外审记录。

## Flow

```text
实际用例准备、保存检查及反证完成 → 说明后续仍须完整主审
预检（genPlanningVoicePreflight）→ 独立运行：执行一次；Autoplan：沿用本轮结果，直接进入挑战
本轮最新的完整 Plan 工作稿和同一实际保存的 CASE → 两路使用完整正文，复核方需要文件时才写一份临时 CASE 并共用绝对路径
复核执行（genPlanningVoicePass，阶段 plan-case-review）
保留真实来源、外审发现数（findings）、共识计数和限制 → 观察与有效意见交完整主审；没有可用外部意见时，说明情况并继续完整主审；有有效外部意见才由所属流程在收尾写外审记录
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| plan-case-review 的复核 | 在实际用例准备后、完整主审前依次输出说明、准备、执行和交接 | `genPlanCaseAdversarialReview` | `test/gen-plan-case-adversarial-review.test.ts`：核对入口说明、预检、Case 挑战和主审交接的顺序 |
| 预检入口 | 独立运行时执行一次预检；Autoplan 沿用本轮已有结果 | 独立运行完成预检后进入 Case 挑战；Autoplan 直接进入挑战 | 核对预检片段前的两条入口说明 |
| 输入材料 | 使用本轮最新严格 Plan 和同一已保存 CASE 的完整正文；适用的上下文仅来自实际准备 | 需要文件时只写一次，两路共用绝对路径，结束后只清理本次创建的副本，正式引用不变 | 拒绝旧 Plan、其他 Plan 用例、省略场景和虚构已完成主审 |
| 三家宿主 | 由共享协议给出宿主对应的挑战；本家全新子代理盲审，再由唯一外部目标带上下文复核，结果随 `host` 和已知的 `agent` 交完整主审核实，无预检回执或缺该字段时省略 `agent` | 同上 | `test/gen-plan-case-adversarial-review.test.ts`：三家宿主都生成，校验外审记录的适用条件 |
| 挑战结果 | 保留真实来源、外审发现数（`findings`）、共识计数和限制；观察和可用外部意见交完整主审核实；没有可用外部意见时，说明情况并继续完整主审 | 只有取得可用外部意见，所属流程才在收尾写外审记录 | 核对生成说明中交接字段、无可用外部意见时的去向及收尾记录的写入条件 |

## Dependencies

`scripts/resolvers/gen-planning-voice-protocol.ts` 的预检与执行见 [Planning Voice Protocol 的 Flow](gen-planning-voice-protocol.md#flow)；实际结果的审计交接见 [Plan Case Review 的 Tasks and Review Results](../../plan-case-review-doc.md#tasks-and-review-results)。

## Tests

`test/gen-plan-case-adversarial-review.test.ts`；另见 `test/gen-planning-voice-protocol.test.ts`。核对产物准备后、完整主审前的调用位置，以及真实准备上下文、完整共同输入、两路和不可用时的处理；生成文本检查不代替真实外审执行。
