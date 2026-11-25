# gen-plan-independent-review

`scripts/resolvers/gen-plan-independent-review.ts`

## Purpose

`{{PLAN_INDEPENDENT_REVIEW}}`，由 [plan](../../plan-doc.md#independent-review) 使用：确认前提之后、比较方案之前，可选地请一个独立复核。只在 Claude 宿主生成；Codex 宿主为空，[`independentReviewEvidence`](../../plan-doc.md#5-formal-plan) 为 null。

## Flow

```text
Codex 宿主 ─▶ 生成器返回空字符串；正式 Plan 的 independentReviewEvidence 为 null
先读 codex_reviews：仅 enabled 时运行轻量 probe；关闭或读取失败时不探测，读错报告原错，仍可选全新 Claude 或跳过
只问一次：独立复核方会收到需求、关键回答、前提和已有证据的摘要，可只读查看仓库，不会收到整段会话；复核通常需要 2–5 分钟，用户也可以跳过并直接比较方案
 ├─ 拒绝 ─▶ independentReviewEvidence = null，进 Phase 4
 └─ 同意 ─▶ 整理需求、关键回答（保留相关用户原话）、仓库证据、已确认前提和代码上下文，附仓库最上层目录和引用的文件路径；相关 Plan 和外部发现仅带入本轮实际选定或获准取得的内容
            开头写 Planning Voice Protocol 的文件系统边界；复核方可以只读访问仓库
            要四个回答：这项需求最站得住的版本是什么、最重要的遗漏证据、它质疑的前提及什么证据能验证该质疑（没有质疑时为 none）、建议先做出什么（哪些先做、哪些暂缓）以及这会怎样改变方案比较
     Codex 可用 ─▶ 用 Write 把提示写到 ${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/ 下的唯一文件；适配器限时 5 分钟，Bash 等待 6 分钟
                   经 stdin 把完整提示交给 parax-codex.ts run review high，沿适配器的只读、缓存搜索规则执行
                   只用退出成功且 status=ok 的非空 agent_text；reason 和 stderr_tail 用作诊断。调用结束或超时后，若已开始捕获 stderr，另起一次 Bash 用原路径读取诊断，再清理两个文件
                   若提示写入失败，或 Bash 在开始捕获 stderr 前退出，保留原错误，只清理本次实际生成的文件。诊断读取或清理失败时报告原错，保留有效正文
     关闭、读错或探测不可用，用户同意 ─▶ 用 Agent 工具派一个全新的 Claude，使用会话里已有的完整提示
     提示写入或读取失败，或 Codex 失败、超时、无正文 ─▶ 先说明实际原因，再用同一提示走 Claude 备用路径；调用失败且诊断指出认证问题时才说明认证失败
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
| 总开关 | 关闭或读取失败不探测、不调用 Codex，说明原因，仍让用户选 Claude 或跳过 | 仅 enabled 调用轻量 probe | 运行生成命令 |
| 是否征询 | 同一问说明摘要内容、只读范围、通常耗时 2–5 分钟，以及跳过后直接比较方案；拒绝记 null，继续 Phase 4 | 同上 | `test/gen-plan-independent-review.test.ts`：征询说明和拒绝结果 |
| Codex 可用 | 写好并成功读取完整提示才调用，5 分钟超时；取成功调用的可用正文 | stderr 捕获开始后另一步读诊断并清理；实际读错保留失败状态并清理，清理出错也报告；未开始捕获则不读诊断 | 隔离 Bash 核对调用参数、退出值、正文、诊断及清理 |
| Codex 未安装、提示文件出错或调用失败 | 未安装直接改派；实际准备或调用失败、超时或无正文先说明原因。成功的有效意见不受诊断读取或清理错误影响 | 用 Agent 工具把会话中同一份完整提示交给一个全新的 Claude | 本体测试核对读取失败时未调用 Codex、备用调用及保留成果 |
| Claude 失败、超时或没有可用正文 | 说明复核不可用，记 null，继续 Phase 4 | 由当前 Plan 会话收尾 | 本体测试核对无结果时的交接 |
| 有可用结果 | 原样展示并总结；质疑前提时由用户决定修改或保留，下一阶段按选定的前提比较方案 | 当前 Plan 会话将复核意见记入 [`independentReviewEvidence`](../../plan-doc.md#5-formal-plan)；用户作出前提选择时，一并记录该选择 | 本体测试核对展示、总结、前提选择及使用 |

## Dependencies

[Planning Voice Protocol](gen-planning-voice-protocol.md#purpose) 的文件系统边界（`FILESYSTEM_BOUNDARY`）；[Codex 适配器](../../codex-doc.md#adapter-and-command-shapes) 与既有全局配置读取接口；Claude 的 Agent 工具。

## Tests

`test/gen-plan-independent-review.test.ts`。
