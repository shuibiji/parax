# gen-exit-plan-mode-gate

`scripts/resolvers/gen-exit-plan-mode-gate.ts`

## Purpose

四个独立规划评审和 Autoplan 在两个宿主都用 `{{EXIT_PLAN_MODE_GATE}}`。第六个入口是 Claude 的 `codex`。有选定 Plan 且本次应发布报告时，退出前核对本次结果，只补缺少的工作。设计评审无 UI 时，已确认的引用变化仍按[设计评审合同](../../plan-deisgn-review-doc.md)发布并回读。

## Flow

```text
这次调用的上下文里没有选中的 Plan（比如只对差异的 /codex consult）─▶ 下面各项都跳过
有 Plan，plan-design-review 已判定本轮无 UI ─▶ 跳过以下六项；设计引用变化仍按入口合同处理
Claude codex 本次无需发布报告 → 跳过；应发布但失败或结果不明 → 按报告步骤恢复，先不退出
有 Plan 且应发布 → 核对本轮结果；需要的结果缺失或失败 → 补齐后再退出
四个独立规划评审和 Autoplan 共用前五项：
  1 确认本轮报告已发布到所选 Plan；结果不明先按报告合同恢复。使用该 Plan 最后一次写入后的严格快照，通常是 REPORT_PLAN_SNAPSHOT
    └─ 已确认发布但缺少这样的快照 → 用 read-published "$PLAN_FILE" 补读；已有读错误先解决，不重做发布
  2 快照 body 里恰好一个 ## PARAX REVIEW REPORT
  3 顺序：评审报告是最后一个 ## 节；不包含 PARAX CASE REPORT
  4 评审报告有 Runs / Status / Findings 表格，以及 VERDICT、MODE、SCOPE 三行
  5 评审报告正文最后一个非空行是不加粗的 NO UNRESOLVED DECISIONS，或最后一个 **UNRESOLVED DECISIONS:** 块里的条目
  6 四个独立评审核对本轮所需记录是否已全部保存，复用已确认的完整结果，不重复写入
    plan-eng-review 和 plan-case-review 用 parax-review-log.ts write，另两个用 write-<skill> "$PLAN_FILE"；
    render-report "$PLAN_FILE" 成功；先展示 REVIEW_OUTPUT.dashboard，再经共享修订链发布 REVIEW_OUTPUT.reportPath 并严格读回；
    评审记录格式错、有歧义或读不了 → 保留错误，暂停退出
  6 Autoplan 核对 write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT" 返回的 ledgerPath 和 records；另查 via:"autoplan" 的 Case 记录及适用的外审记录
    沿用同一次 render-report 的 dashboard 和 reportPath，核对正式发布后严格快照中的报告和独立 CASE 链接。不重写已存记录，不重复生成或读取
Claude codex（已获准发布报告）：
  1-3 同上；正文里提到外部意见或 Codex 发现的段落不算
  4 有 Runs / Status / Findings 表格和 VERDICT 行（需要时含 CODEX / CROSS-MODEL）
  5 最后一个非空行是不加粗的 NO UNRESOLVED DECISIONS，或最后一个 **UNRESOLVED DECISIONS:** 块里的条目
  6 parax-review-log.ts write 成功，read 至少成功一次；读取出错就暂停退出，校验通过的空数组表示没有历史评审
适用项全部通过 → 按宿主规则退出；Plan 其他位置的文字不代替末节报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 上下文里没有选中的 Plan | 各项检查都跳过 | 各适用入口 | `test/gen-exit-plan-mode-gate.test.ts`：各适用入口都写明没有 Plan 时跳过 |
| 本轮报告及快照 | 沿用同一 Plan 最后一次写入后严格读到的快照；发布状态不明先按报告合同恢复 | 确认发布后仍缺有效快照才补读；读错误解决后只补读 | 检查各入口的生成指令、带空格路径的补读参数及严格读取返回 |
| plan-design-review 已选中 Plan，但本轮无 UI | 跳过六项自查，不补报告或主审日志 | 仅设计评审的生成指令 | `test/gen-exit-plan-mode-gate.test.ts`：无 UI 时跳过六项自查 |
| 有 Plan，本轮应发布报告但某项没通过 | 先补做缺的工作，不调用 ExitPlanMode | 各适用入口 | `test/gen-exit-plan-mode-gate.test.ts`：没通过时阻止退出 |
| plan-eng-review、plan-case-review | write 成功或已按台账合同确认本轮记录全部保存，不重复写入 | genExitPlanModeGate 的规划评审分支 | `test/gen-exit-plan-mode-gate.test.ts`：四个规划评审的写记录命令 |
| plan-review、plan-design-review | write-<skill> "$PLAN_FILE" 成功或台账已确认本轮完整写入，不重复写入 | 同上 | 同上 |
| 四个规划评审的报告结尾 | 两种固定写法之一 | 同上 | `test/gen-exit-plan-mode-gate.test.ts`：结尾状态行和 render-report 输出 |
| Autoplan | 复用本轮批量写、单独 Case 写、报告输出和发布快照；缺 Case 时只补缺项 | 先展示同次 dashboard，再发布其 reportPath；检查通过、离开计划模式后才保存获准的待办 | `test/gen-exit-plan-mode-gate.test.ts`、`test/autoplan-artifact-consumption.test.ts` |
| Claude `codex` | 无需发布则跳过；应发布但未成功，按报告要求恢复并暂缓退出 | 成功后核对通用报告字段和记录读写 | `test/gen-exit-plan-mode-gate.test.ts` |
| 评审记录出错 | 报原错，暂停退出 | 所有适用入口 | 同上 |

## Dependencies

`bin/parax-plan.ts read-published "$PLAN_FILE"` 的严格快照和节点顺序按 [Formal Plan](../../plan-doc.md#formal-plan)；报告字段、正文结尾及发布读回按 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；`bin/parax-review-log.ts render-report "$PLAN_FILE"` 的输出交接按 [Review Dashboard](gen-review-dashboard.md#artifacts)；`bin/parax-review-log.ts write`、`write-plan-review`、`write-plan-design-review`、`write-autoplan`、`read` 的记录写入、严格消费和结果核实按 [Review Log](gen-parax-review-log.md#purpose)。

## Tests

`test/gen-exit-plan-mode-gate.test.ts`；另见 `test/exit-plan-mode-gate.test.ts`。
