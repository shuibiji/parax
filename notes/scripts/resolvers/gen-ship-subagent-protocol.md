# gen-ship-subagent-protocol

`scripts/resolvers/gen-ship-subagent-protocol.ts`

## Purpose

`{{SHIP_SUBAGENT_PROTOCOL:<片段>}}`，由 ship 使用：测试覆盖审计和计划完成度审计交给子任务做时，各宿主怎么派发、怎么收结果。片段有五个：coverage-dispatch、coverage-collect、completion-standalone、completion-dispatch、completion-collect。两类审计都在独立上下文里读取任务材料，主流程只接收最终结论，不带回中间的文件阅读过程。

## Flow

```text
没给片段名 ─▶ 构建报错
按宿主选片段表；只认片段表中明确列出的名字（constructor、__proto__ 之类不认），不认识就构建报错
Claude：
  coverage-dispatch、completion-dispatch ─▶ Agent 工具支持在当前工作区前台运行（subagent_type: "general-purpose"）时派发；
      不用工作区隔离或远程隔离，生成的测试和提交要落在当前分支；工具要求隔离时就不能派发，由主流程直接执行同一审计
  coverage-collect、completion-collect ─▶ 空（Agent 前台运行直接返回结果）
  completion-standalone ─▶ do **not** call an Agent for Step 8
Codex：
  coverage-dispatch、completion-dispatch ─▶ 用 spawn_agent，完整提示放 message，fork_turns: "none"；
      task_name 分别为 coverage_audit、plan_completion_audit，记下返回的规范 task_name
  coverage-collect、completion-collect ─▶ 用 Sender 匹配已保存的规范任务名，只消费 FINAL_ANSWER 的 Payload；
      已收到最终通知就直接使用，否则用 wait_agent（timeout_ms: 300000）等待，任务仍活跃就继续等，不轮询；
      等待摘要、普通 MESSAGE、其他任务更新、超时和用户输入中断都不作为审计最终结果；失败或取消按调用方的失败处理规则执行
  completion-standalone ─▶ do **not** call `spawn_agent` for Step 8
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 没给片段名 | 构建报错 | `genShipSubagentProtocol`（`:59`） | `test/gen-ship-subagent-protocol.test.ts`：缺片段名报错 |
| 片段名不认识或是原型链上的属性名 | 构建报错 | 同上 | `test/gen-ship-subagent-protocol.test.ts`：未知名字和 constructor 都报错 |
| Claude 的五个片段 | 当前工作区前台派发、独立上下文只回传结论、收集为空、单独运行时不派发 | 同上 | `test/gen-ship-subagent-protocol.test.ts`：Claude 片段 |
| Codex 的五个片段 | spawn_agent 派发、独立上下文、匹配最终通知，尚未收到时用 wait_agent 等待、单独运行时不派发 | 同上 | `test/gen-ship-subagent-protocol.test.ts`：Codex 片段 |

## Dependencies

Claude 的 Agent 工具；Codex 的 `spawn_agent` 和 `wait_agent`。调用方的失败处理分别由 [Coverage Audit](../../ship-doc.md#coverage-audit) 和 [Completion, Verification and Bounded QA](../../ship-doc.md#completion-verification-and-bounded-qa) 定义。

## Tests

`test/gen-ship-subagent-protocol.test.ts`；Codex 产物另见 `test/codex-agent-generation.test.ts`。
