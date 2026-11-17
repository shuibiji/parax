# gen-plan-independent-review

`scripts/resolvers/gen-plan-independent-review.ts`

## Purpose

`{{PLAN_INDEPENDENT_REVIEW}}`，由 [plan](../../plan-doc.md#independent-review) 使用：确认前提之后、比较方案之前，可选地请一个独立复核。只在 Claude 宿主生成；Codex 宿主为空，[`independentReviewEvidence`](../../plan-doc.md#5-formal-plan) 为 null。

## Flow

```text
Codex 宿主 ─▶ 空
检查 codex 是否安装（无论有没有，都问用户）
询问用户是否做一次独立复核
 ├─ 拒绝 ─▶ independentReviewEvidence = null，进 Phase 4
 └─ 同意 ─▶ 把这些材料整理成结构化摘要，作为复核输入：需求、关键回答（保留相关用户原话）、仓库证据、本次讨论选中的相关 Plan、用户允许的外部发现、确认的前提、代码上下文、仓库最上层目录和引用的每个文件路径
            开头写 Planning Voice Protocol 的文件系统边界；复核方可以只读访问仓库
            要四个回答：这项需求最站得住的版本是什么、最重要的遗漏证据、它质疑的前提及什么证据能验证该质疑（没有质疑时为 none）、建议先做出什么（哪些先做、哪些暂缓）以及这会怎样改变方案比较
     Codex 可用 ─▶ 提示写到 ${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/ 下唯一的文件；一次 Bash 调用、5 分钟超时：
                   codex exec … -C 仓库最上层目录 -s read-only -c model_reasoning_effort="high" -c web_search="cached"，标准输出就是复核结果，错误输出写到文件
                   这次调用结束或超时后，另起一次 Bash 调用读错误文件，再删掉提示和错误文件
     codex 没装 ─▶ 用 Agent 工具派一个全新的 Claude，用同样的提示
     Codex 运行出错、超时或没有内容 ─▶ 先说明实际失败（错误里有 auth/login/unauthorized/API key 时说明认证失败），再用同样的提示派一个全新的 Claude
     也失败或超时 ─▶ 说明独立复核不可用，independentReviewEvidence = null，进 Phase 4
     最多保留一个可用结果
可用结果 ─▶ 完整原样展示在 SECOND OPINION (Codex): 或 SECOND OPINION (Claude subagent): 下，
            再用 3-5 条要点总结：哪里同意、哪里不同意及原因、被质疑的前提是否改变推荐
            质疑了某个确认过的前提 ─▶ 用提问让用户修改或保留
            把复核和用户的决定写进 independentReviewEvidence；复核方的意见不当作用户的决定
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 空 | `genPlanIndependentReview`（`:15`） | `test/gen-plan-independent-review.test.ts`：Codex 宿主为空 |
| 用户拒绝 | 记 null，继续 | 同上 | `test/gen-plan-independent-review.test.ts`：拒绝时记 null |
| Codex 可用 | 只读运行 codex，5 分钟超时；标准输出是复核结果，错误输出另一步读，读完清理文件 | 同上 | `test/gen-plan-independent-review.test.ts`：codex 命令只输出正文，另一步读错误并清理 |
| Codex 未安装或实际运行失败 | 未安装时直接改派全新的 Claude；运行出错、超时或无内容时先说明实际失败再改派 | Agent 工具 | `test/gen-plan-independent-review.test.ts`：实际失败报告及改派 Claude |
| 两个都失败 | 说明不可用，记 null | 同上 | `test/gen-plan-independent-review.test.ts`：都失败时记 null |
| 有可用结果 | 原样展示并总结；将前提质疑及验证所需证据交用户决定 | 同上 | `test/gen-plan-independent-review.test.ts`：展示、总结和前提处理 |

## Dependencies

[Planning Voice Protocol](gen-planning-voice-protocol.md#purpose) 的文件系统边界（`FILESYSTEM_BOUNDARY`）；本机的 `codex` 命令；Claude 的 Agent 工具。

## Tests

`test/gen-plan-independent-review.test.ts`。
