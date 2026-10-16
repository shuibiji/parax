# gen-plan-file-review-report

## Purpose

`scripts/resolvers/gen-plan-file-review-report.ts`：生成计划内评审报告的发布规则。

四种规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）消费同一次 render-report 得到的 REVIEW_OUTPUT.reportPath，不重复算值。Outside Voice 行与 Dashboard 使用同一组当前 Plan 的 plan-review / plan-eng-review 外部记录，统计次数并展示七天内最新一条；不混入其他 Plan、分支审计或编排双声记录。通用调用方用已有严格账本结果生成报告，独立设计评审使用 initial_score、overall_score、unresolved、decisions_made；via 为 autoplan 的设计评审使用 issues_found、unresolved，不编造分数和决定数。所有写入都走临时完整 Plan 修订，唯一的 PARAX REVIEW REPORT 保持最后；不保留 PARAX CASE REPORT。统一表按同一规则增加 Plan Case Review 行，使用真实账本结果。Findings 单元格附准确用例文件的普通 Markdown 链接，显示实际文件名，命名、位置和归属引用 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication)，不另加字段、节点或 Case 报告协议。没有 Case 主审记录不伪造已运行；已有文件链接仅表示产物存在，不代表应用已实现或本轮评审通过。

## Flow

```text
规划评审 → 已显示 Dashboard → 用现成 reportPath（含当前 Plan 最新需求／工程外审及 Case 主审结果）
其他 → 无准确 Plan → 跳过；有 Plan → 已有账本 → 按类型和计划汇总
     → 独立设计评审 → 分数、未决数、决定数；Autoplan 设计评审 → 发现数、未决数
     → 保留或重新生成同一 Plan 的 Case 结果和准确产物链接，不复制 BDD
     → 暂存正文
报告输入 → prepare-revision → replace-review-report → read-revision → publish-revision → read-published
失败 → 停止并保留诊断输入；成功 → 保留快照、清理报告临时文件
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 四种规划评审 | 不得二次读取账本或改写生成报告；Outside Voice 与 Dashboard 范围一致，仅含需求和工程外审 | 使用 REVIEW_OUTPUT.reportPath | 逐消费方输出及实际工程外部记录读写 |
| 通用无计划 | 静默跳过 | 不创建假 Plan | 文字断言 |
| 通用有计划 | 按类型和计划归属筛选 | 不混入其他计划，其他评审保留各自字段 | 各类型字段断言 |
| 独立设计评审 | 使用真实分数、未决数和决定数 | initial_score、overall_score、unresolved、decisions_made | 独立记录字段断言 |
| Autoplan 设计评审 | 使用发现数和未决数，不编造分数 | via=autoplan 时使用 issues_found、unresolved | Autoplan 字段分支断言 |
| Case 结果及链接 | 与其他主审共用固定报告表，不另建报告 | 同一 Plan 的真实记录；实际 CASE 路径；其他评审重写时同样保留 | 缺记录不造成功，错链接不换目标，重写不丢引用 |
| 正文与未决项 | 固定表、VERDICT、最终未决标记 | 不在正文嵌套二级标题 | 结构规则 |
| 发布与失败 | 只改修订副本；统一评审报告在末尾，独立 CASE 不变 | 按命令顺序执行；成功后清理 | 发布顺序断言 |

## Dependencies

gen-review-dashboard.ts 的 REVIEW_OUTPUT；parax-review-log.ts；parax-plan.ts 的修订与报告节点写入。

## Tests

test/gen-plan-file-review-report.test.ts；计划 writer 测试验证实际节点保护。
