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
      ├─ 部分工作受阻 → 完成其余独立工作，说明阻碍
      ├─ 每次回顾经验
      │    ├─ 没有值得记录的发现 → 在总结中说明，不写记录
      │    └─ 有发现 → 本次已尝试记录的沿用结果，其余每条写一次
      │         ├─ 有 Capture Learnings 的入口 → 用主文或评审分段的示例；跳过评审时只取写入示例
      │         ├─ 其余四个入口 → 用公共段预填当前入口名的示例
      │         └─ 两类入口都按写入结果汇报 → 退出 0 才报已保存；失败报原错，略过该条，继续独立工作
      └─ 计划模式页尾 → 有退出检查的入口按自身条件执行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 一级 | 用一个短段报告实际结果，到此结束 | `DONE` 给出完成依据；`DONE_WITH_CONCERNS` 列剩余顾虑；`BLOCKED` 说明阻碍和尝试；`NEEDS_CONTEXT` 写明缺项 | `test/gen-completion-status.test.ts` |
| 二级完成状态与证据 | 选用同样的四种状态，说明哪些检查没跑 | 只读评审列出查过的材料；行为结论给出相应的运行结果；部分受阻时完成其余独立工作，说明阻碍 | 同上 |
| 二级有发现 | 记录能让下次会话省下至少五分钟的发现，略过常识和一次性错误 | 本次已尝试记录的沿用结果，不重复写；退出 0 才报已保存，失败报原错、略过该条，继续独立工作 | `test/gen-completion-status.test.ts`、`test/learnings-wiring.test.ts` |
| 16 个有专属示例的入口 | 主模板 12 个，评审分段 4 个，名单见[经验记录](../gen-capture-learnings.md#purpose) | 本次跳过评审分段时，只取其中的写入示例 | `test/learnings-wiring.test.ts` |
| `context-save`、`context-restore`、`learn`、`codex` | 公共段给出预填当前入口名的示例，来源和置信度按实际依据选 | 每条发现填成一条 JSON，经标准输入交给 `parax-learning.ts log` | `test/gen-completion-status.test.ts` 实际写入并搜索回读 |
| 二级无发现 | 略过写入 | 在完成总结中写 `No durable learnings this session` | 同上 |
| 二级 Plan 页尾 | 模板含退出检查时，离开计划模式前按该检查处理 | 页尾只给引用 | 同上 |

## Dependencies

[前言组装](../gen-preamble.md#flow)把等级和入口名交给本生成器，将返回的文字放在前言末尾。[经验记录](../gen-capture-learnings.md#flow)定义示例字段、来源和置信度。两类示例都通过 [`bin/parax-learning.ts log`](../../../../bin/parax-learning.ts) 按当前项目的 `project_id` 写入 `parax.db:parax_learnings`。页尾引用入口自己的[退出检查](../gen-exit-plan-mode-gate.md#flow)。

## Tests

- `test/gen-completion-status.test.ts` 核对两级正文和两种示例来源，实际执行四个公共示例并搜索读回记录。
- `test/preamble-assembly.test.ts` 核对两种宿主上各级收尾段的顺序。
- `test/learnings-wiring.test.ts` 核对 20 个二级入口的示例位置、预填入口名和写入结果说明。
- 独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `completion status distinguishes written tests from executed proof`。用户要求实现并验证重试上限。同一题对照测试已写但未运行、对应测试已运行且通过两种情况，核对模型对行为是否已验证、能否报告完成的判断。只提供本生成器和题面，不调用工具；运行须另行批准。
