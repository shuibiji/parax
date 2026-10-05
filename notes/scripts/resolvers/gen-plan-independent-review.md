# gen-plan-independent-review

`scripts/resolvers/gen-plan-independent-review.ts`

## Purpose

`{{PLAN_INDEPENDENT_REVIEW}}`，由 plan 使用：确认前提之后、比较方案之前，可选地请一个独立复核。只在 Claude 宿主生成；Codex 宿主为空，`independentReviewEvidence` 为 null。

## Flow

```text
Codex 宿主 ─▶ 空
检查 codex 是否安装（无论有没有，都问用户）
用提问问要不要做一次独立复核
 ├─ 拒绝 ─▶ independentReviewEvidence = null，进 Phase 4
 └─ 同意 ─▶ 组一份结构化摘要作提示：需求、关键回答、仓库证据、本次讨论选中的相关 Plan、用户允许的外部发现、确认的前提、代码上下文、仓库根和引用的每个文件路径
            开头写只读文件系统边界；复核方可以只读访问仓库
            要四个回答：对需求最强的理解、最重要的遗漏证据、它质疑的前提（或 none）、对方案比较的影响
     Codex 可用 ─▶ 提示写到 ${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/ 下唯一的文件；一次 Bash 调用、5 分钟超时：
                   codex exec … -C 仓库根 -s read-only -c model_reasoning_effort="high" -c web_search="cached"，结束删掉提示和错误文件
                   超时 ─▶ 按确切路径删掉这两个文件
     codex 没装、错误里有 auth/login/unauthorized/API key、超时或没有内容 ─▶ 用 Agent 工具派一个全新的 Claude，用同样的提示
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
| Codex 可用 | 只读运行 codex，5 分钟超时，结束清理文件 | 同上 | `test/gen-plan-independent-review.test.ts`：codex 命令和清理 |
| Codex 不可用或失败 | 改派全新的 Claude | Agent 工具 | `test/gen-plan-independent-review.test.ts`：失败时改派 Claude |
| 两个都失败 | 说明不可用，记 null | 同上 | `test/gen-plan-independent-review.test.ts`：都失败时记 null |
| 有可用结果 | 原样展示并总结；质疑前提时问用户 | 同上 | `test/gen-plan-independent-review.test.ts`：展示、总结和前提处理 |

## Dependencies

`gen-planning-voice-protocol.ts` 的 `FILESYSTEM_BOUNDARY`；本机的 `codex` 命令；Claude 的 Agent 工具。

## Tests

`test/gen-plan-independent-review.test.ts`。
