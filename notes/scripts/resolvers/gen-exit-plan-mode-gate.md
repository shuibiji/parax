# gen-exit-plan-mode-gate

评审回执中的 `ledgerPath` 是状态根下 `parax.db` 的路径。以返回的 `records` 核对批次，见 [Review Log](gen-parax-review-log.md)。

`scripts/resolvers/gen-exit-plan-mode-gate.ts`

## Purpose

四个独立规划评审和 Autoplan 在三家宿主都用 `{{EXIT_PLAN_MODE_GATE}}`。第六个入口是 三家共用的 `codex`。有选定 Plan 且本次应发布报告时，退出前核对本轮已取得的结果，只补缺少的工作。AGY 用 `ask_question` 处理待选项，核对通过后按本家规则退出计划模式。

## Flow

```text
没有选中 Plan（如 codex 只咨询差异） → 跳过退出检查
设计评审本轮无 UI → 跳过退出检查；已确认的设计引用变化仍按入口合同发布并回读
codex 本次无需发布报告 → 跳过；应发布但失败或结果不明 → 按报告步骤恢复，暂不退出
有 Plan 且应发布报告 → 确认本轮报告已发布到所选 Plan；结果不明先回报告步骤
  复用该 Plan 最近一次写入后的严格快照，通常为 REPORT_PLAN_SNAPSHOT
  已确认发布但缺这份快照 → 用 read-published "$PLAN_FILE" 补读；已有读错误先解决
  从快照 body 找到本轮的 ## PARAX REVIEW REPORT。严格读取已核对章节唯一、顺序及无旧 CASE 节
  四个独立评审和 Autoplan → 核对 Runs / Status / Findings 表格及 VERDICT、MODE、SCOPE 行
  codex → 核对同类表格及 VERDICT 行，适用时含 <AGENT> / CROSS-MODEL，<AGENT> 取外审目标的大写名称
  六个入口 → 核对报告最后一个非空行：未加粗的 NO UNRESOLVED DECISIONS，或末尾未决块中带列表符号的本轮条目或正数历史汇总
  四个独立评审 → 核对本轮写入回执或台账步骤确认的完整写入结果
  Autoplan → 核对批量写返回的 ledgerPath 和 records、单独写入的 Case 主记录及适用的 Case 外审记录，并核对发布快照中的独立 CASE 链接
    缺 Case 记录 → 只回 Case 写入步骤，保留已保存的批次
  上述五个入口 → 确认已展示同次 REVIEW_OUTPUT.dashboard，随后用其 reportPath 发布报告
  codex → 确认本次写入成功，复用该次写入后的严格读取结果；合法空数组表示没有历史评审
  台账格式错、有歧义或读不了 → 报实际错误，暂停退出
缺少必需结果 → 回到对应步骤，保留已取得的结果；适用项都通过 → 按宿主规则退出
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 未选 Plan | 跳过退出检查 | 六个入口 | 生成器测试逐一核对跳过条件 |
| 设计评审本轮无 UI | 跳过退出检查 | 已确认的引用变化按[设计评审合同](../../plan-deisgn-review-doc.md#pdr-05)发布并回读 | 生成器测试核对跳过与回读指引 |
| `codex` 无需报告、发布失败或结果不明 | 无需报告时跳过；失败或结果不明时按报告步骤恢复，暂不退出计划模式 | 仅检查获准发布到所选 Plan 的报告 | 生成器测试核对三种去向 |
| 本轮报告及快照 | 从所选 Plan 最近一次写入后的严格快照中确认本轮报告，沿用严格读取的章节校验 | 已确认发布但缺快照才补读；读错误解决后只补读 | 检查生成指令及带空格路径的补读参数 |
| 报告字段 | 检查报告自身的表格和 VERDICT；四个独立评审和 Autoplan 还检查 MODE、SCOPE | `codex` 在适用时核对 `<AGENT> / CROSS-MODEL`，正文中的外审描述不代替报告字段 | 检查各入口生成的报告要求 |
| 六个入口的报告末行 | 无未决时用未加粗的 `NO UNRESOLVED DECISIONS`；否则在末尾的 `**UNRESOLVED DECISIONS:**` 块以带列表符号的本轮条目或 `+ N unresolved from prior reviews` 收尾，N 为正数 | 哨兵加粗、末尾另有散文或缺状态都阻止退出 | 生成器与成品测试检查末行要求；台账测试核对实际渲染结果 |
| 四个独立评审 | 沿用本轮回执或已确认的完整写入结果 | 需求和设计评审用 `write-<skill> "$PLAN_FILE"`，工程和 Case 评审用 `write` | 共享合同测试核对四个 writer |
| Autoplan | 核对 `write-autoplan` 回执、`via:"autoplan"` 的独立 Case 写入及适用外审，检查快照中的独立 CASE 链接 | 缺 Case 只补对应记录；台账出错保留原错，暂停退出 | 生成器测试核对批次、Case 与坏台账 |
| 四个独立评审和 Autoplan 的展示与发布 | 复用本轮 `REVIEW_OUTPUT` | 先展示 dashboard，再用同次 reportPath 发布；缺哪项回哪一步 | 检查生成指令，不重复渲染报告 |
| `codex` 台账 | 复用本次 `write` 成功后的严格 `read` 结果；校验通过的空数组表示没有历史评审 | 读取出错时报原错，暂停退出 | 生成器测试核对写后读取和空历史 |
| 任一必需结果缺失或失败 | 暂不退出计划模式 | 只补缺项，不重复已确认的操作 | 六个入口检查阻断和退出条件 |

## Dependencies

严格快照及章节顺序见 [Formal Plan](../../plan-doc.md#formal-plan)；报告字段、结尾和发布失败的恢复步骤见 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；`REVIEW_OUTPUT` 见 [Review Dashboard](gen-review-dashboard.md#artifacts)；台账读写和结果核实见 [Review Log](gen-parax-review-log.md#purpose)。

## Tests

- `test/gen-exit-plan-mode-gate.test.ts` 检查六个入口生成的指令和补读命令的实际参数。
- `test/exit-plan-mode-gate.test.ts` 检查 各宿主消费产物的门禁位置、末行阻断及宿主改写。
- `test/resolver-sections-contract.test.ts` 对照四个规划评审的写入与报告交接；`test/resolver-coverage.test.ts` 核对登记。
- `test/review-log-project-plan.test.ts` 调用报告 CLI，检查无未决、本轮条目和历史汇总的实际末行。
- `test/skill-e2e-dynamic-generators.test.ts` 的两个付费用例区分台账失败、报告无效、历史汇总和无 Plan 咨询。模型判定需单独运行付费测试。
