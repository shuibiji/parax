# gen-plan-independent-review

`scripts/resolvers/gen-plan-independent-review.ts`

## Purpose

`{{PLAN_INDEPENDENT_REVIEW}}`，由 [plan](../../plan-doc.md#independent-review) 使用：确认前提之后、比较方案之前，可选地请一个独立复核。只在 Claude 宿主生成；Codex 宿主为空，[`independentReviewEvidence`](../../plan-doc.md#5-formal-plan) 为 null。

## Flow

```text
Codex 宿主 ─▶ 生成器返回空字符串；正式 Plan 的 independentReviewEvidence 为 null
先读 codex_reviews：关闭时输出 CODEX_DISABLED；读错时保留非零退出码和原始诊断。仅 enabled 时运行轻量 probe；探测命令成功且 JSON 中的 exitCode 为 0 时才提供 Codex
只问一次：独立复核方会收到需求、关键回答、前提和已有证据的摘要，可只读查看仓库，不会收到整段会话；复核通常需要 2 至 5 分钟，用户也可以跳过并直接比较方案
 ├─ 拒绝 ─▶ independentReviewEvidence = null，进 Phase 4
 └─ 同意 ─▶ 整理需求、关键回答（保留相关用户原话）、仓库证据、已确认前提和代码上下文，附仓库最上层目录和引用的文件路径；相关 Plan 和外部发现仅带入本轮实际选定或获准取得的内容
            开头写 Planning Voice Protocol 的文件系统边界；复核方可以只读访问仓库
            要四个回答：这项需求最站得住的版本是什么、最重要的遗漏证据、它质疑的前提及什么证据能验证该质疑（没有质疑时为 none）、建议先做出什么（哪些先做、哪些暂缓）以及这会怎样改变方案比较
     Codex 可用 ─▶ 用 Write 把提示写到 ${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/ 下的唯一文件；适配器限时 5 分钟，Bash 等待 6 分钟
                   经 stdin 把完整提示交给 parax-codex.ts run review high，沿适配器的只读、缓存搜索规则执行
                   仅在调用成功且 status=ok 时采用非空的 agent_text。按 status 区分认证失败（auth_failed）、超时（timeout）和无正文（no_content），用 reason 和 stderr_tail 说明原因
                   没有适配器 JSON 时报告写入提示或执行 Bash 的原错。调用结束、超时或未能启动时，若本次已创建提示文件，另起一次 Bash 按原路径清理；清理出错单独报告，保留有效正文
     关闭、读错或探测不可用，用户同意 ─▶ 用 Agent 工具派一个全新的 Claude，使用会话里已有的完整提示
     提示写入或读取失败，或 Codex 失败、超时、无正文 ─▶ 先说明实际原因，再把同一份提示交给全新 Claude
     Claude 失败、超时或没有可用正文 ─▶ 说明独立复核不可用，independentReviewEvidence = null，进 Phase 4
     最多保留一个可用结果
可用结果 ─▶ 完整原样展示在 SECOND OPINION (Codex): 或 SECOND OPINION (Claude subagent): 下，
            再用 3-5 条要点总结：哪里同意、哪里不同意及原因、被质疑的前提是否改变推荐
            质疑了某个确认过的前提 ─▶ 请用户修改或保留；Phase 4 用用户选定的前提比较方案
            把复核和用户的决定写进 independentReviewEvidence；复核方的意见不当作用户的决定
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 生成器返回空字符串；正式 Plan 的 [`independentReviewEvidence`](../../plan-doc.md#5-formal-plan) 为 null | `genPlanIndependentReview`（`:15`） | `test/gen-plan-independent-review.test.ts`：Codex 宿主为空 |
| 总开关 | 关闭输出 `CODEX_DISABLED`；读错返回配置命令的非零退出码和原始诊断。两种情况都不探测 | 仅 `enabled` 时运行轻量 `probe`，保留探测退出码；命令成功且 JSON 的 `exitCode` 为 0 时可用 | 运行生成命令，核对开关、坏配置与探测成功和失败的结果 |
| 是否征询 | 同一问说明摘要内容、只读范围、通常耗时 2 至 5 分钟，以及跳过后直接比较方案；拒绝记 null，继续 Phase 4 | 同上 | `test/gen-plan-independent-review.test.ts`：征询说明和拒绝结果 |
| Codex 可用 | 用 Write 保存提示，经 stdin 交给适配器，限时 5 分钟，Bash 等待 6 分钟；只取成功且 `status=ok` 的非空 `agent_text` | 调用结束、超时或未能启动时，另起一次 Bash 按原路径清理本次创建的提示文件；清理出错单独报告，保留有效正文 | 隔离 Bash 核对调用参数、退出值、正文、诊断及清理 |
| 关闭、读错、探测不可用、提示文件出错或调用失败 | 关闭、读错或探测不可用时说明原因，让用户选 Claude 或跳过；准备或执行失败时先报原错。按 `status` 区分 `auth_failed`、`timeout`、`no_content`，报告 `reason` 和 `stderr_tail`；无 JSON 时报提示写入或 Bash 原错 | 用户同意复核后，用 Agent 把会话中同一份完整提示交给全新 Claude | 本体测试核对读取失败时未调用 Codex、备用调用及保留成果 |
| Claude 失败、超时或没有可用正文 | 说明复核不可用，记 null，继续 Phase 4 | 由当前 Plan 会话收尾 | 本体测试核对无结果时的交接 |
| 有可用结果 | 原样展示并总结；质疑前提时由用户决定修改或保留，下一阶段按选定的前提比较方案 | 当前 Plan 会话将复核意见记入 [`independentReviewEvidence`](../../plan-doc.md#5-formal-plan)；用户作出前提选择时，一并记录该选择 | 本体测试核对展示、总结、前提选择及使用 |

## Dependencies

[Planning Voice Protocol](gen-planning-voice-protocol.md#purpose) 的文件系统边界（`FILESYSTEM_BOUNDARY`）；[Codex 适配器](../../codex-doc.md#adapter-and-command-shapes) 与既有全局配置读取接口；Claude 的 Agent 工具。

## Tests

- `test/gen-plan-independent-review.test.ts`：运行生成的预检、复核和清理命令，核对回退与结果处理。
- `test/plan-confirmed-boundary.test.ts`、`test/plan-common-mechanisms.test.ts`、`test/codex-agent-generation.test.ts`：核对占位注册、宿主产物和阶段顺序。
- `test/planning-question-contract.test.ts`：核对用户对前提的决定。`test/touchfiles.test.ts`：核对付费套件选测归属。
- `test/skill-e2e-plan-common-mechanisms.test.ts`（付费）：核对用户同意后取得的复核正文如何影响方案比较，以及无可用结果时的交接。
