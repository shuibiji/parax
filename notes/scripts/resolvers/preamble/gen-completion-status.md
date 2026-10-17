# gen-completion-status

`scripts/resolvers/preamble/gen-completion-status.ts`

## Purpose

生成三节，一级、二级前言都有：

- Completion Status Protocol：结束时用 DONE、DONE_WITH_CONCERNS、BLOCKED、NEEDS_CONTEXT 之一报告状态；写了代码只证明代码存在，写了测试只证明测试存在，完成要有实际执行的证据；连续 3 次失败、拿不准的安全改动、无法核实的范围要上报，格式是 STATUS、REASON、ATTEMPTED、RECOMMENDATION。
- Operational Self-Improvement：结束前一定要回顾本次会话，把以后能省 5 分钟以上的项目经验逐条记下来；没有就在总结里写 “No durable learnings this session”。记录结果遵守 [Capture Learnings](../gen-capture-learnings.md)：命令退出 0，或报错后经既有读取严格确认相同 type、key 和内容已保存，才能如实报告已保存；报错仍保留原诊断，无法确认就说明保存结果未确认，不自动重复写入。不记显而易见的事和一次性的临时错误；Skill 自己的经验记录步骤照常执行。
- Plan Status Footer：`/plan-review`、`/plan-design-review`、`/plan-eng-review`、`/plan-case-review` 和 `/codex review` 在结尾带“退出计划模式前的检查”，确认唯一的 `## PARAX REVIEW REPORT` 是最后一个二级节，不存在 `## PARAX CASE REPORT`；不写 Plan 报告的 Skill 不受影响；修改 Plan 用统一的分阶段修订和发布命令。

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
      │                 └─ 无法确认 ─▶ 报告保存结果未确认，不把部分搜索或错误当作零写入证明
      └─ 没有 ─▶ 总结中写 No durable learnings this session
完成状态
 ├─ 已完成且有真实执行证据 ─▶ DONE；已完成但仍有顾虑 ─▶ DONE_WITH_CONCERNS，列顾虑
 ├─ 无法继续 ─▶ BLOCKED，给阻塞和尝试
 └─ 缺少信息 ─▶ NEEDS_CONTEXT，写明所缺
连续 3 次失败、安全改动不确定或范围无法核实 ─▶ STATUS、REASON、ATTEMPTED、RECOMMENDATION 上报
Plan 评审入口 ─▶ 退出前核对唯一 Review Report 是最后二级节；没有 CASE 节点；修改走修订和发布命令
不写 Plan 报告的操作 Skill ─▶ 页脚不执行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 结束报告 | 四种状态之一，完成要有执行证据 | `genCompletionStatus`（`:13`） | `test/gen-completion-status.test.ts`：四种状态和执行证据要求 |
| 需要上报 | 按四个字段上报 | 同上 | `test/gen-completion-status.test.ts`：上报格式 |
| 有可记的经验 | 逐条记，按真实命令结果或严格读回确认保存情况 | `parax-learning.ts log` 及 Capture Learnings 的既有读取核实 | `test/gen-completion-status.test.ts`：正常成功与失败后核实分开 |
| 没有可记的经验 | 总结里明说没有 | 同上 | `test/gen-completion-status.test.ts`：没有经验时明说 |
| 评审类 Skill 结束 | 结尾的检查确认评审报告位置 | 页脚说明 | `test/gen-completion-status.test.ts`：页脚列出五个评审入口和报告顺序 |
| 经验写入失败 | 保留原错误；严格确认已保存或未保存就如实报告，否则保持未确认 | 沿 Capture Learnings 核实相同 type、key 和内容，不自动重复写入 | test/gen-completion-status.test.ts：写后收尾失败且读回确认、确认未保存、无法确认和部分搜索结果四种边界 |
| 不写 Plan 报告的 Skill | 页脚为空操作 | 不执行评审报告检查 | 逐句核对生成文本 |

## Dependencies

`bin/parax-learning.ts log`（读标准输入的 JSON，type 必须是支持的类型之一，如 operational）；[Capture Learnings](../gen-capture-learnings.md) 的保存确认及失败核实规则。

## Tests

`test/gen-completion-status.test.ts`。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `completion status distinguishes written tests from executed proof`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
