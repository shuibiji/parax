# gen-ship-subagent-protocol

`scripts/resolvers/gen-ship-subagent-protocol.ts`

## Purpose

`{{SHIP_SUBAGENT_PROTOCOL:<片段>}}`，由 ship 使用：测试覆盖审计和计划完成度审计交给子任务做时，各宿主怎么派发、怎么收结果。片段有五个：coverage-dispatch、coverage-collect、completion-standalone、completion-dispatch、completion-collect。两类审计都在独立上下文里读取任务材料，主流程只把最终结论当作审计结果，不用过程消息或文件阅读记录代替结论。AGY 用 `invoke_subagent` 在当前工作区派发，收到 `send_message` 或事件唤醒后按子代理标识收取终态。单独运行时跳过完成度派发。

## Flow

```text
没给片段名或传入空串 ─▶ 构建报错
按宿主选片段表；只认片段表中明确列出的名字（constructor、__proto__ 之类不认），不认识就构建报错
两项派发先查宿主工具参数，只用当前工作区，禁用工作树和远程隔离，不另建工作树。条件不符时直接内联；符合时先派发，父流程不抢先审计。
Claude（未指定宿主时默认使用）：
  coverage-dispatch、completion-dispatch ─▶ Agent 工具支持在当前工作区前台运行（subagent_type: "general-purpose"）时派发；
      不使用工作区隔离或远程隔离；工具要求隔离时，由主流程直接执行同一审计
      覆盖审计将生成的测试留在当前工作区，供主流程提交；完成度审计沿用父流程传入的正式 Plan 引用和同次严格快照，在当前工作区读取引用的代码
  coverage-collect、completion-collect ─▶ 空（Agent 前台运行直接返回结果）
  completion-standalone ─▶ do **not** call an Agent for Step 8
Codex：
  coverage-dispatch、completion-dispatch ─▶ 用 spawn_agent，完整提示放 message，fork_turns: "none"；
      task_name 分别为 coverage_audit、plan_completion_audit，记下返回的规范 task_name
  coverage-collect、completion-collect ─▶ 用 Sender 匹配已保存的规范任务名，只消费 FINAL_ANSWER 的 Payload；
      派发明确失败且未创建任务 → 报告错误，直接走本项已有的内联回退，不等待或解析不存在的结果
      匹配的最终通知已到 → 立即交父流程解析；任务仍活跃 → 用 wait_agent（timeout_ms: 300000）等同一任务，每次返回再看匹配通知，不轮询
      单次等待超时、状态摘要、普通 MESSAGE 或别的任务更新 → 不当作审计结果，不重派也不另起内联审计
      用户中途发消息 → 先按实际要求处理；要求暂停、停止或改变审计时照办，其他情况继续收集原任务
      审计本身失败、超时、被取消或已经结束但没有可用正文 → 报告实际情况；用户仍需要该项审计才走调用方的内联回退
  completion-standalone ─▶ do **not** call `spawn_agent` for Step 8
AGY：
  coverage-dispatch、completion-dispatch → 当前工作区用 invoke_subagent 派发完整提示，使用全新上下文，记下返回的标识
      覆盖审计把测试留给主流程提交；完成度审计沿用所选 Plan 的同次快照，读取引用的代码；不支持同工作区时走内联回退
  coverage-collect、completion-collect → 收到 send_message 或事件唤醒，按标识收取对应任务的最终答复
      进度、单次等待超时或无关消息 → 继续等待原任务，不轮询、不重派；优先处理用户暂停、停止或调整要求
      未建任务、任务失败、超时、取消或结束时缺少可用答复 → 报原因，用户仍需审计才走内联回退
  completion-standalone → do **not** call `invoke_subagent` for Step 8
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没给片段名或传入空串 | 构建报错 | `genShipSubagentProtocol` | `test/gen-ship-subagent-protocol.test.ts`：三家宿主都检查缺参和空串的报错 |
| 片段名不认识或是原型链上的属性名 | 构建报错 | 同上 | `test/gen-ship-subagent-protocol.test.ts`：三家宿主都检查未知名字、`constructor` 和 `__proto__` 的报错 |
| Claude 的五个片段（含未指定宿主时） | 可在当前工作区前台执行时派发；工具要求隔离时，由主流程直接执行同一审计。独立上下文只回传结论，收集片段为空，单独运行时不派发 | 同上 | `test/gen-ship-subagent-protocol.test.ts` 检查显式 Claude 的五个片段，并逐一核对省略宿主时的输出与显式 Claude 相同 |
| Codex 的五个片段 | 当前工作区可用才异步派发，否则内联。成功派发后才等同一任务，匹配最终正文才交父流程；单次等待结束不触发回退，尊重用户中途改变的要求；派发明确失败且未创建任务时，报告错误并直接走本项已有的内联回退；任务已创建后，审计失败、超时、被取消或结束却没有可用正文时，报告实际情况，用户仍需该审计才内联，单独运行不派完成度审计 | 同上 | `test/gen-ship-subagent-protocol.test.ts`：Codex 片段 |
| AGY 的五个片段 | 两类审计在当前工作区用全新上下文异步派发，只采纳对应标识的终态；单独运行不派完成度审计 | 进度或等待超时继续等原任务；尊重用户调整。无法在当前工作区派发或任务终态无可用结果时报告原因，仍需审计才内联 | `test/gen-ship-subagent-protocol.test.ts`：AGY 派发、收集和禁止派发片段 |

## Dependencies

Claude 的 Agent 工具；Codex 的 `spawn_agent` 和 `wait_agent`；AGY 的 `invoke_subagent`、`send_message` 和事件唤醒。调用方的失败处理分别由 [Coverage Audit](../../ship-doc.md#coverage-audit) 和 [Completion, Verification and Bounded QA](../../ship-doc.md#completion-verification-and-bounded-qa) 定义。

## Tests

`test/gen-ship-subagent-protocol.test.ts`；Codex 产物另见 `test/codex-agent-generation.test.ts`。
