# gen-exit-plan-mode-gate

`scripts/resolvers/gen-exit-plan-mode-gate.ts`

## Purpose

`{{EXIT_PLAN_MODE_GATE}}` 生成退出规划模式前的六项自查。plan-review、plan-design-review 和 plan-eng-review 在两个宿主使用规划版；plan-case-review 的注册项也返回规划版，未挂载此占位。Claude 的 codex Skill 使用通用版；Codex 宿主跳过自身入口。沿用调用方对报告是否适用的决定。本次没有选中 Plan 时跳过全部自查。plan-design-review 已选中 Plan 但本轮没有 UI 时，也跳过这六项自查；已确认的设计引用变化仍按[设计评审合同](../../plan-deisgn-review-doc.md)发布到 Plan 并回读。本应发布报告时，任何一项缺失都先处理该项，再退出。

## Flow

```text
这次调用的上下文里没有选中的 Plan（比如只对差异的 /codex consult）─▶ 下面各项都跳过
有 Plan，plan-design-review 已判定本轮无 UI ─▶ 跳过以下六项；设计引用变化仍按入口合同处理
有 Plan 且本轮应发布报告 ─▶ 逐项检查；任何一项没通过 ─▶ 先补做，不调用 ExitPlanMode
四个规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）：
  1 确认本轮报告已发布到所选 Plan；结果不明先按报告合同恢复。使用该 Plan 最后一次写入后的严格快照，通常是 REPORT_PLAN_SNAPSHOT
    └─ 已确认发布但缺少这样的快照 → 用 read-published "$PLAN_FILE" 补读；已有读错误先解决，不重做发布
  2 快照 body 里恰好一个 ## PARAX REVIEW REPORT
  3 顺序：评审报告是最后一个 ## 节；不包含 PARAX CASE REPORT
  4 评审报告有 Runs / Status / Findings 表格，以及 VERDICT、MODE、SCOPE 三行
  5 评审报告正文最后一个非空行是不加粗的 NO UNRESOLVED DECISIONS，或最后一个 **UNRESOLVED DECISIONS:** 块里的条目
  6 确认本轮所需记录已全部保存：沿用写入成功结果，或台账步骤按原规则确认完整落账的结果，不重复写入
    plan-eng-review 和 plan-case-review 用 parax-review-log.ts write，另两个用 write-<skill> "$PLAN_FILE"；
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
| 本轮报告及快照 | 沿用同一 Plan 最后一次写入后严格读到的快照；发布状态不明先按报告合同恢复 | 确认发布后仍缺有效快照才补读；读错误解决后只补读 | 检查两版生成指令、带空格路径的补读参数及严格读取返回 |
| plan-design-review 已选中 Plan，但本轮无 UI | 跳过六项自查，不补报告或主审日志 | 仅设计评审的生成指令 | `test/gen-exit-plan-mode-gate.test.ts`：无 UI 时跳过六项自查 |
| 有 Plan，本轮应发布报告但某项没通过 | 先补做缺的工作，不调用 ExitPlanMode | 两个版本 | `test/gen-exit-plan-mode-gate.test.ts`：没通过时阻止退出 |
| plan-eng-review、plan-case-review | write 成功或已按台账合同确认本轮记录全部保存，不重复写入 | genExitPlanModeGate 的规划评审分支 | `test/gen-exit-plan-mode-gate.test.ts`：四个规划评审的写记录命令 |
| plan-review、plan-design-review | write-<skill> "$PLAN_FILE" 成功或台账已确认本轮完整写入，不重复写入 | 同上 | 同上 |
| 四个规划评审的报告结尾 | 两种固定写法之一 | 同上 | `test/gen-exit-plan-mode-gate.test.ts`：结尾状态行和 render-report 输出 |
| codex | 通用版六项 | `genExitPlanModeGate("codex")` | `test/gen-exit-plan-mode-gate.test.ts`：通用版六项 |
| 台账出错 | 不能退出 | 两个版本 | `test/gen-exit-plan-mode-gate.test.ts`：台账出错时阻止退出 |

## Dependencies

`bin/parax-plan.ts read-published "$PLAN_FILE"` 的严格快照和节点顺序按 [Formal Plan](../../plan-doc.md#formal-plan)；报告字段、正文结尾及发布读回按 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；`bin/parax-review-log.ts render-report "$PLAN_FILE"` 的输出交接按 [Review Dashboard](gen-review-dashboard.md#artifacts)；`bin/parax-review-log.ts write`、`write-plan-review`、`write-plan-design-review`、`read` 的记录写入、严格消费和结果核实按 [Review Log](gen-parax-review-log.md#purpose)。

## Tests

`test/gen-exit-plan-mode-gate.test.ts`；另见 `test/exit-plan-mode-gate.test.ts`。
