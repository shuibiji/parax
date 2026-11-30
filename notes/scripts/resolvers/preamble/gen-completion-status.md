# gen-completion-status

`scripts/resolvers/preamble/gen-completion-status.ts`

## Purpose

`genCompletionStatus(tier, skillName)` 按前言等级生成收尾说明，`skillName` 取当前入口名。一级只要求说明实际结果，用四种状态之一报告。二级还说明依据、回顾本次经验，并在计划模式页尾引用入口自身的[退出检查](../gen-exit-plan-mode-gate.md#flow)。

## Flow

```text
报告本次结果
 ├─ DONE：做完并给出依据；DONE_WITH_CONCERNS：做完但有顾虑，逐项说明
 ├─ BLOCKED：说清阻碍和尝试；NEEDS_CONTEXT：说明缺哪项信息
 ├─ 一级 → 到此结束
 └─ 二级 → 只读评审列出查过的材料；行为结论给实际运行结果，说明未跑的检查
      ├─ 部分工作受阻 → 完成其余独立工作
      └─ 每次回顾经验 → 没有就明说；有就逐条记录，同一发现只记一次
           ├─ 有 Capture Learnings 的入口 → 用主文或评审分段里的示例
           └─ 其余四个入口 → 用公共段预填当前入口名的示例
      计划模式页尾 → 有退出检查的入口按自身条件执行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级 | 只报告状态、实际结果，未完成时交代尝试或缺项 | `genCompletionStatus(1, skillName)` | `test/gen-completion-status.test.ts` |
| 二级有发现 | 值得让下次会话省下至少五分钟的发现，每条只记一次；略过常识和一次性错误 | 已经写过的沿用写入结果 | 同上 |
| 16 个有专属示例的入口 | 主模板 12 个，评审分段 4 个，名单见[经验记录](../gen-capture-learnings.md#purpose) | 本次跳过评审分段时，只取其中的写入示例 | `test/learnings-wiring.test.ts` |
| `context-save`、`context-restore`、`learn`、`codex` | 公共段给出当前入口的 JSON，每条经标准输入交给 `parax-learning.ts log` | 退出 0 才报已保存；失败报原错并继续独立工作 | `test/gen-completion-status.test.ts` 实际写入并搜索回读 |
| 二级无发现 | 总结写 `No durable learnings this session` | 有发现但写入失败时报告失败 | 同上 |
| 二级 Plan 页尾 | 模板含退出检查时，离开计划模式前按该检查处理 | 页尾只给引用 | 同上 |

## Dependencies

[经验记录](../gen-capture-learnings.md#flow)定义字段、来源和置信度。计划模式允许的操作见[计划模式](gen-plan-mode.md#flow)。

## Tests

`test/gen-completion-status.test.ts`。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `completion status distinguishes written tests from executed proof`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景只检查模型给出的判断。运行须另行批准。
