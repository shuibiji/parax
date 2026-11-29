# gen-completion-status

`scripts/resolvers/preamble/gen-completion-status.ts`

## Purpose

生成三节，一级、二级前言都有：

- Completion Status Protocol：结束时用 DONE、DONE_WITH_CONCERNS、BLOCKED、NEEDS_CONTEXT 之一报告状态。只读审阅写明实际查过的材料；要说某项行为正常，就给出相关的运行结果。代码或测试写好了，还要实际跑过才知道结果。尝试失败 3 次、涉及安全又拿不准的改动、本次工作中无法核实的部分要上报，格式是 STATUS、REASON、ATTEMPTED、RECOMMENDATION。
- Operational Self-Improvement：结束前一定要回顾本次会话，把以后能省 5 分钟以上的项目经验逐条记下来；没有就在总结里写 “No durable learnings this session”。记录结果按 [Capture Learnings 的 Flow](../gen-capture-learnings.md#flow) 处理，用于收尾汇报。不记显而易见的事和一次性的临时错误；Skill 自己的经验记录步骤照常执行。
- Plan Status Footer（退出计划模式前的收尾检查）：本次未选中 Plan 时，跳过退出检查。已选中 Plan 时，四个 Plan 评审（`/plan-review`、`/plan-design-review`、`/plan-eng-review`、`/plan-case-review`）在调用 ExitPlanMode 前执行[退出检查的 Flow](../gen-exit-plan-mode-gate.md#flow)。`/codex` 只在本次获准的报告成功发布到选定的 Plan 后使用同一检查。其他入口跳过这项检查。计划模式下对项目文件的修改只允许写 Plan 文件。

## Flow

```text
结束 Skill
 ─▶ 必须回顾可长期复用的经验
      ├─ 能省以后 5 分钟以上的项目经验 ─▶ 通过标准输入逐条把 JSON 交给 bun "${PARAX_ROOT}/bin/parax-learning.ts" log
      │    JSON：type=operational、key、insight、confidence 1-10、source=observed、skill
      │    结果 ─▶ 按 Capture Learnings 的 Flow 处理，用于收尾汇报
      └─ 没有 ─▶ 总结中写 No durable learnings this session
完成状态
 ├─ 已完成且有相应依据（只读审阅引用所查材料，行为结论引用运行结果）─▶ DONE；已完成但仍有顾虑 ─▶ DONE_WITH_CONCERNS，列顾虑
 ├─ 无法继续 ─▶ BLOCKED，说明卡在哪里，以及已经尝试了什么
 └─ 缺少信息 ─▶ NEEDS_CONTEXT，写明所缺
尝试失败 3 次、涉及安全又拿不准的改动、本次工作中无法核实的部分 ─▶ STATUS、REASON、ATTEMPTED、RECOMMENDATION 上报
退出检查
 ├─ 本次未选中 Plan ─▶ 跳过检查
 └─ 本次已选中 Plan
      ├─ 四个 Plan 评审 ─▶ 调用 ExitPlanMode 前执行退出检查的 Flow
      ├─ /codex ─▶ 本次获准的报告成功发布到选定的 Plan 后才执行同一检查，否则跳过
      └─ 其他入口 ─▶ 跳过检查
计划模式（所有入口）─▶ 对项目文件的修改只允许写 Plan 文件
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 结束报告 | 用四种状态之一收尾；只读审阅引用所查材料，行为结论引用实际运行结果 | `genCompletionStatus` | `test/gen-completion-status.test.ts`：四种状态和两类结论的依据 |
| 需要上报 | 按四个字段上报 | 同上 | `test/gen-completion-status.test.ts`：上报格式 |
| 有可记的经验 | 逐条记，记录结果按 [Capture Learnings 的 Flow](../gen-capture-learnings.md#flow) 处理，用于收尾汇报 | `genCompletionStatus` 的记录命令及结果规则 | `test/gen-completion-status.test.ts`：真实命令保存原文，结果处理符合公共规则 |
| 没有可记的经验 | 总结里明说没有 | 同上 | `test/gen-completion-status.test.ts`：没有经验时明说 |
| 四个 Plan 评审 | 本次未选中 Plan 时跳过退出检查；已选中时，在调用 ExitPlanMode 前执行检查 | 引用[退出检查的 Flow](../gen-exit-plan-mode-gate.md#flow) | `test/gen-completion-status.test.ts`：四个评审的退出条件、没有选中 Plan 时跳过 |
| `/codex` | 本次获准的报告发布到选定的 Plan 后才使用同一检查 | 同上 | `test/gen-completion-status.test.ts`：已成功发布报告的条件 |
| 其他入口 | 跳过退出检查 | 不执行评审报告检查 | `test/gen-completion-status.test.ts`：写明其他入口跳过退出检查 |
| 计划模式（所有入口） | 对项目文件的修改只允许写 Plan 文件 | `genCompletionStatus` 生成写入限制说明 | `test/gen-completion-status.test.ts`：计划模式下允许修改的项目文件 |

## Dependencies

`bin/parax-learning.ts log`（读标准输入的 JSON）；记录结果处理引用 [Capture Learnings 的 Flow](../gen-capture-learnings.md#flow)。

## Tests

`test/gen-completion-status.test.ts`。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `completion status distinguishes written tests from executed proof`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
