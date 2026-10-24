# gen-completion-status

`scripts/resolvers/preamble/gen-completion-status.ts`

## Purpose

生成三节，一级、二级前言都有：

- Completion Status Protocol：结束时用 DONE、DONE_WITH_CONCERNS、BLOCKED、NEEDS_CONTEXT 之一报告状态；写了代码只证明代码存在，写了测试只证明测试存在，完成要有实际执行的证据；连续 3 次失败、涉及安全又拿不准的改动、本次工作中无法核实的部分要上报，格式是 STATUS、REASON、ATTEMPTED、RECOMMENDATION。
- Operational Self-Improvement：结束前一定要回顾本次会话，把以后能省 5 分钟以上的项目经验逐条记下来；没有就在总结里写 “No durable learnings this session”。记录结果遵守 [Capture Learnings](../gen-capture-learnings.md)：命令退出 0，或报错后通过现有读取接口，确认同一 type、key 对应的内容确实已保存，才能如实报告已保存；报错仍保留原诊断，无法确认就说明保存结果未确认，不自动重复写入。不记显而易见的事和一次性的临时错误；Skill 自己的经验记录步骤照常执行。
- Plan Status Footer（退出计划模式前的收尾检查）：做 Plan 评审的入口（四个 Plan 评审 `/plan-review`、`/plan-design-review`、`/plan-eng-review`、`/plan-case-review`，以及 `/codex` 的评审）在 Skill 末尾带[退出检查](../gen-exit-plan-mode-gate.md)，调用 ExitPlanMode 之前按它核对 Plan 文件最后一个二级节是唯一的 `## PARAX REVIEW REPORT`；不做 Plan 评审的入口没有评审报告要核对，这一节对它们不起作用。计划模式下对项目文件的修改只允许写 Plan 文件。

## Flow

```text
结束 Skill
 ─▶ 必须回顾可长期复用的经验
      ├─ 能省以后 5 分钟以上的项目经验 ─▶ 逐条 printf JSON | bun ${PARAX_ROOT}/bin/parax-learning.ts log
      │    JSON：type=operational、key、insight、confidence 1-10、source=observed、skill
      │    ├─ 退出 0 ─▶ 使用实际结果报告已保存
      │    └─ 非 0 ─▶ 按 Capture Learnings 保留输入和诊断、停止依赖步骤并用已有读取核实
      │                 ├─ 严格确认相同记录及内容已保存 ─▶ 如实报告已保存，同时保留原错误，不重复写
      │                 ├─ 严格确认未保存 ─▶ 如实报告未保存和原错误，不自动重试
      │                 └─ 无法确认 ─▶ 报告保存结果未确认，不能因为搜索结果不完整或读取报错，就认定没有保存
      └─ 没有 ─▶ 总结中写 No durable learnings this session
完成状态
 ├─ 已完成且有真实执行证据 ─▶ DONE；已完成但仍有顾虑 ─▶ DONE_WITH_CONCERNS，列顾虑
 ├─ 无法继续 ─▶ BLOCKED，说明卡在哪里，以及已经尝试了什么
 └─ 缺少信息 ─▶ NEEDS_CONTEXT，写明所缺
连续 3 次失败、涉及安全又拿不准的改动、本次工作中无法核实的部分 ─▶ STATUS、REASON、ATTEMPTED、RECOMMENDATION 上报
做 Plan 评审的入口（四个 Plan 评审、/codex 的评审）
 ─▶ 调用 ExitPlanMode 之前按退出检查核对：Plan 文件最后一个二级节是唯一的 ## PARAX REVIEW REPORT
其他入口 ─▶ 这一节不起作用
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 结束报告 | 四种状态之一，完成要有执行证据 | `genCompletionStatus`（`:13`） | `test/gen-completion-status.test.ts`：四种状态和执行证据要求 |
| 需要上报 | 按四个字段上报 | 同上 | `test/gen-completion-status.test.ts`：上报格式 |
| 有可记的经验 | 逐条记，按真实命令结果或严格读回确认保存情况 | `parax-learning.ts log` 及 Capture Learnings 的既有读取核实 | `test/gen-completion-status.test.ts`：正常成功与失败后核实分开 |
| 没有可记的经验 | 总结里明说没有 | 同上 | `test/gen-completion-status.test.ts`：没有经验时明说 |
| 做 Plan 评审的入口 | 调用 ExitPlanMode 之前按退出检查核对报告位置 | 引用[退出检查](../gen-exit-plan-mode-gate.md) | `test/gen-completion-status.test.ts`：写明适用入口和核对内容 |
| 经验写入失败 | 保留原错误；严格确认已保存或未保存就如实报告，否则保持未确认 | 沿 Capture Learnings 核实相同 type、key 和内容，不自动重复写入 | test/gen-completion-status.test.ts：写后收尾失败且读回确认、确认未保存、无法确认和部分搜索结果四种边界 |
| 其他入口 | 这一节不起作用 | 不执行评审报告检查 | `test/gen-completion-status.test.ts`：写明对其他入口不起作用 |

## Dependencies

`bin/parax-learning.ts log`（读标准输入的 JSON，type 必须是支持的类型之一，如 operational）；[Capture Learnings](../gen-capture-learnings.md) 的保存确认及失败核实规则。

## Tests

`test/gen-completion-status.test.ts`。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `completion status distinguishes written tests from executed proof`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
