# gen-parax-review-log

## Purpose

`scripts/resolvers/gen-parax-review-log.ts`：生成规划评审账本写入规则。

输入 Skill 名。Plan Review 使用一个封闭事务写主审和可选外部复核；Plan Design Review 只写四个冻结的完成数字；design-complete 要求 Pass 1–6 的最终分数都至少为 8，Pass 7 只处理决定、不评分，这与账本 clean 判断分开；工程评审使用单行记录，提供计划名、状态、实际发现计数和 mode。mode 为 FULL_REVIEW 或 SCOPE_REDUCED；unresolved 与 critical_gaps 均为零时 clean，否则 issues_open。issues_found 包括本轮已修正的问题，不重复统计外部意见。plan-case-review 使用现有通用单行 write：准确 plan、type、status、unresolved、issues_found；没有未决且没有阻塞发现才 clean，否则 issues_found。计数含本轮已修正的问题，不引入设计评分、工程 mode 或嵌套 Case 输入对象。有效外部意见按现有 outside-voice 字段绑定同一 Plan 与 phase=plan-case-review，单路共识为零，不可用不写。生成器只提供指令，不能把构建成功当作账本已写入。

## Flow

```text
plan-review → 发布 Plan／任务／TODO → 封闭批量输入 → 校验 → 原子写两类记录
plan-design-review → 无 UI → 不写；有 UI → 四个冻结数字 → 严格写入 → 决定记录／展示
plan-eng-review → 冻结实际发现计数和范围模式 → 单行 write → 展示
plan-case-review → 已发布 CASE／Plan／任务／获准 TODO → 通用单行 write → 有效外部意见按既有格式 write
Autoplan → 使用既有五对象批量入口；Case 另用通用 write；各自产物真实成功才继续报告
其他调用名 → 通用单行格式
失败 → Plan Review／通用重试一次后停止；PDR 立即停止，不重复已成功写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 七个主审值和可选 outsideVoice | write-plan-review；单声共识零；unavailable 不落盘 | 输出字段及命令 |
| PDR | 初末分数 0–10，非负 unresolved 和 decisions_made；design-complete 只检查六项评分，第七项不评分 | write-plan-design-review；overall>=8 且 unresolved=0 才 clean，不混用两种完成条件 | 四字段、阈值及六项评分说明断言 |
| 工程评审 | unresolved、critical_gaps、issues_found 和 mode 来自本轮实际结果 | write；clean / issues_open；不传设计运行编号 | 真实 write／read 验证两种 mode、状态和字段校验 |
| Case 主审 | 通用字段和状态，不另设写入命令或输入协议 | write；同一 Plan；外部意见独立使用现有字段 | 真实写入、读取、类型登记、未决及有效来源边界 |
| Autoplan 接线 | 批量机制保留，需求语义不因 via 而缩减；Case 不加进批量对象 | write-autoplan 加独立 Case write，由编排提供真实结果 | 批内原子性与跨写入部分成功分开，不重复声部记录 |
| 其他调用名 | 通用单行格式 | write，由 CLI 校验类型 | 输出分支 |
| 失败或重试 | 不将未写成功当完成 | 按分支停止并保留实际错误 | 失败文字约束 |

## Dependencies

parax-review-log.ts 的类型闭集和写入命令；正式 Plan 与 read-revision 快照。设计上下文使用计划已有的 proposedDesign、approvedDesignDirection 和 approvedMockups；账本不添加设计运行编号。Autoplan 在最终批准及业务产物保存后使用现有 write-autoplan，不展开独立评审的重复收尾；五对象批量输入引用 [Batch Review Input](../../autoplan-doc.md#batch-review-input)。planReview 保留需求评审同一七字段和派生状态，engineeringReview 同样提供 mode，并使用相同工程状态规则；不设旧工程字段的兼容例外。旧工程记录缺少 mode、使用旧状态或工程外部记录缺少 Plan 绑定时，严格读取报告格式错误，不迁移或静默补值。

## Tests

test/gen-parax-review-log.test.ts。工程评审除生成文本断言外，还在隔离仓库中执行实际账本写入和读取。
