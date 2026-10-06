# gen-parax-review-log

## Purpose

`scripts/resolvers/gen-parax-review-log.ts`：生成规划评审账本写入规则。

输入 Skill 名。Plan Review 使用一个封闭事务写主审和可选外部复核；Plan Design Review 只写四个冻结的完成数字；工程评审使用单行记录，提供计划名、状态、实际发现计数和 mode。mode 为 FULL_REVIEW 或 SCOPE_REDUCED；unresolved 与 critical_gaps 均为零时 clean，否则 issues_open。issues_found 包括本轮已修正的问题，不重复统计外部意见。生成器只提供指令，不能把构建成功当作账本已写入。

## Flow

```text
plan-review → 发布 Plan／任务／TODO → 封闭批量输入 → 校验 → 原子写两类记录
plan-design-review → 无 UI → 不写；有 UI → 四个冻结数字 → 严格写入 → 决定记录／展示
plan-eng-review → 冻结实际发现计数和范围模式 → 单行 write → 展示
其他调用名 → 通用单行格式
失败 → Plan Review／通用重试一次后停止；PDR 立即停止，不重复已成功写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 七个主审值和可选 outsideVoice | write-plan-review；单声共识零；unavailable 不落盘 | 输出字段及命令 |
| PDR | 初末分数 0–10，非负 unresolved 和 decisions_made | write-plan-design-review；overall>=8 且 unresolved=0 才 clean | 四字段与阈值断言 |
| 工程评审 | unresolved、critical_gaps、issues_found 和 mode 来自本轮实际结果 | write；clean / issues_open；不传设计运行编号 | 真实 write／read 验证两种 mode、状态和字段校验 |
| 其他调用名 | 通用单行格式 | write，由 CLI 校验类型 | 输出分支 |
| 失败或重试 | 不将未写成功当完成 | 按分支停止并保留实际错误 | 失败文字约束 |

## Dependencies

parax-review-log.ts 的类型闭集和写入命令；正式 Plan 与 read-revision 快照。设计上下文使用计划已有的 proposedDesign、approvedDesignDirection 和 approvedMockups；账本不添加设计运行编号。现有 write-autoplan 输入的 engineeringReview 同样提供 mode，并使用相同工程状态规则；不设旧工程字段的兼容例外。旧工程记录缺少 mode、使用旧状态或工程外部记录缺少 Plan 绑定时，严格读取报告格式错误，不迁移或静默补值。

## Tests

test/gen-parax-review-log.test.ts。工程评审除生成文本断言外，还在隔离仓库中执行实际账本写入和读取。
