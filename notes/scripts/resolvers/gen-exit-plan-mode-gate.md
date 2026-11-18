# gen-exit-plan-mode-gate

`scripts/resolvers/gen-exit-plan-mode-gate.ts`

## Purpose

`{{EXIT_PLAN_MODE_GATE}}`，由 codex、plan-design-review、plan-eng-review、plan-review、plan-case-review 使用：调用 ExitPlanMode 之前必须通过的自查。这次调用的上下文里没有选中的 Plan 时（比如只对差异的 /codex consult），各项检查都跳过；有 Plan 时任何一项没通过，就先把缺的工作做完，不调用 ExitPlanMode。

## Flow

```text
这次调用的上下文里没有选中的 Plan（比如只对差异的 /codex consult）─▶ 下面各项都跳过
有 Plan ─▶ 逐项检查；任何一项没通过 ─▶ 先补做，不调用 ExitPlanMode
四个规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）：
  1 最近一次发布报告后，bun parax-plan.ts read-published "$PLAN_FILE"，保留命令读回并校验通过的完整 Plan
  2 快照 body 里恰好一个 ## PARAX REVIEW REPORT
  3 顺序：评审报告是最后一个 ## 节；不包含 PARAX CASE REPORT
  4 评审报告有 Runs / Status / Findings 表格，以及 VERDICT、MODE、SCOPE 三行
  5 评审报告正文最后一个非空行是不加粗的 NO UNRESOLVED DECISIONS，或最后一个 **UNRESOLVED DECISIONS:** 块里的条目
  6 写记录成功：plan-eng-review 和 plan-case-review 用 parax-review-log.ts write，另两个用 write-<skill> "$PLAN_FILE"；
    render-report "$PLAN_FILE" 成功；先展示 REVIEW_OUTPUT.dashboard，再经共享修订链发布 REVIEW_OUTPUT.reportPath 并严格读回；
    台账格式错、有歧义或读不了 ─▶ 不能退出，也不等同于空历史
codex（通用版）：
  1-3 同上；正文里提到外部意见或 Codex 发现的段落不算
  4 有 Runs / Status / Findings 表格和 VERDICT 行（需要时含 CODEX / CROSS-MODEL）
  5 最后一个非空行是不加粗的 NO UNRESOLVED DECISIONS，或最后一个 **UNRESOLVED DECISIONS:** 块里的条目
  6 parax-review-log.ts write 成功，read 至少成功一次；台账出错不能退出；读取成功且格式正确的空数组是“没有评审”的正常状态
没通过就调用 ExitPlanMode 是违反约定；Plan 正文里的评审文字不算报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 上下文里没有选中的 Plan | 各项检查都跳过 | 两个版本 | `test/gen-exit-plan-mode-gate.test.ts`：两个版本都写明没有 Plan 时跳过 |
| 有 Plan 但某项没通过 | 先补做缺的工作，不调用 ExitPlanMode | 两个版本 | `test/gen-exit-plan-mode-gate.test.ts`：没通过时阻止退出 |
| plan-eng-review、plan-case-review | 写记录命令是 write | genExitPlanModeGate 的规划评审分支 | `test/gen-exit-plan-mode-gate.test.ts`：四个规划评审的写记录命令 |
| plan-review、plan-design-review | 写记录命令是 write-<skill> "$PLAN_FILE" | 同上 | 同上 |
| 四个规划评审的报告结尾 | 两种固定写法之一 | 同上 | `test/gen-exit-plan-mode-gate.test.ts`：结尾状态行和 render-report 输出 |
| codex | 通用版六项 | `genExitPlanModeGate("codex")` | `test/gen-exit-plan-mode-gate.test.ts`：通用版六项 |
| 台账出错 | 不能退出 | 两个版本 | `test/gen-exit-plan-mode-gate.test.ts`：台账出错时阻止退出 |

## Dependencies

`bin/parax-plan.ts read-published "$PLAN_FILE"` 的严格快照和节点顺序按 [Formal Plan](../../plan-doc.md#formal-plan)；报告字段、正文结尾及发布读回按 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；`bin/parax-review-log.ts render-report "$PLAN_FILE"` 的输出交接按 [Review Dashboard](gen-review-dashboard.md#artifacts)；`bin/parax-review-log.ts write`、`write-plan-review`、`write-plan-design-review`、`read` 的记录写入、严格消费和结果核实按 [Review Log](gen-parax-review-log.md#purpose)。

## Tests

`test/gen-exit-plan-mode-gate.test.ts`；另见 `test/exit-plan-mode-gate.test.ts`。
