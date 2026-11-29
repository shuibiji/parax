# gen-prior-decisions

`scripts/resolvers/gen-prior-decisions.ts`

## Purpose

启动报告 `PARAX_RUNTIME: unavailable` 时跳过整段。运行时可用时，`{{PRIOR_DECISIONS}}` 在调查或第一个业务问题之前，把当前项目和分支适用的最近决定作为约束，最多五条。plan、plan-review 和 plan-design-review 的模板直接展开本段。

其他入口的调用约定分别见 [Autoplan](../../autoplan-doc.md#shared-capability-wiring)、[Plan Eng Review](../../plan-eng-review-doc.md#contract-dependencies)、[Plan Case Review](../../plan-case-review-doc.md#shared-building-blocks)、[Case Review](../../case-review-doc.md#contract-relations)、[Design Consultation](../../design-consultation-doc.md#contract-dependencies)、[Design Shotgun](../../design-shotgun-doc.md#contract-dependencies)、[Design HTML](../../design-html-doc.md#contract-dependencies) 和 [Design Review](../../design-review-doc.md#contract-dependencies)。二级前言的[上下文恢复](preamble/gen-context-recovery.md#decision-queries)只在新会话或压缩后查询，模板单独引用本占位才会生成这一节。

## Flow

```text
启动报告 PARAX_RUNTIME: unavailable ─▶ 跳过本段
运行时可用：这次进入 Skill 时，上下文恢复已为同一项目和分支查过近期决定吗？
 ├─ 已查过 ─▶ 沿用这次结果，空数组也算；若已失败，继续当前工作，不重复查询或报告
 └─ 还没查 ─▶ bun "${PARAX_ROOT}/bin/parax-decision.ts" recent
      ├─ 退出 0 且标准输出为 JSON 数组 ─▶ 采用返回的决定；标准错误中有诊断就说明原因，无错且为空时不提
      └─ 非零退出或输出无效 ─▶ 说明实际原因及这次未加载决定，继续当前工作
有适用决定时，将其作为项目证据：repo 对整个项目适用，branch 只对当前分支适用
调查和澄清时沿用已定事项。证据与决定不符时，指出差异；提议改变决定时，点明是哪条并说明理由
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 启动报告运行时缺失 | 跳过整段，不执行 `recent` | 段首读取启动标志 | `test/gen-prior-decisions.test.ts`、`test/decision-log-plan-wiring.test.ts`：11 个入口均在查询前给出跳过条件 |
| 这次恢复已经查过 | 沿用同一项目和分支的结果，包括空数组；已报告的失败不重试、不重复报告 | 本段的读取条件 | `test/gen-prior-decisions.test.ts`：复用本次查询 |
| 本次还没查 | 执行 `recent`，用返回的适用决定约束调查和澄清 | `parax-decision.ts recent` | `test/gen-prior-decisions.test.ts`：从生成文字取出命令，写入决定后读回 |
| 成功返回且有诊断 | 说明实际错误，保留返回的有效记录 | 同一次调用的标准输出和标准错误 | `test/gen-prior-decisions.test.ts`：成功返回时的诊断处理 |
| 成功返回空数组且无诊断 | 直接继续 | 同上 | `test/gen-prior-decisions.test.ts`：空结果不提醒 |
| 命令失败或输出无效 | 说明原因及本次未加载，继续当前工作 | 命令的退出状态和输出 | `test/gen-prior-decisions.test.ts`：读取失败后继续 |
| 证据与既有决定不符，或提议改变决定 | 发现不符时说明差异；提议改变时点明决定及理由 | 生成的调查说明 | `test/gen-prior-decisions.test.ts`：区分证据冲突与变更提议 |

## Dependencies

`bin/parax-decision.ts recent` 负责从当前项目读取有效决定，标记返回的文本字段，保留原字段和结构。快照与日志的读取约定见 [Decision Queries](preamble/gen-context-recovery.md#decision-queries)。

## Tests

`test/gen-prior-decisions.test.ts`；Plan 模板顺序和 11 个入口的正式生成段见 `test/decision-log-plan-wiring.test.ts`。
