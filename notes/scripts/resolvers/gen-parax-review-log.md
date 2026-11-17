# gen-parax-review-log

## Purpose

`scripts/resolvers/gen-parax-review-log.ts`：生成规划评审账本写入规则。

输入 Skill 名。Plan Review 用一次事务保存只含约定字段的主审和可选外部复核记录；Plan Design Review 只写完成摘要中已核实、后续直接沿用的四个数字；design-complete 按 [Completion Summary](../../plan-deisgn-review-doc.md#pdr-19) 判断，与账本 clean 分开；工程评审使用单行记录，提供计划名、状态、实际发现计数和 mode。mode 为 FULL_REVIEW 或 SCOPE_REDUCED；unresolved 与 critical_gaps 均为零时 clean，否则 issues_open。plan-case-review 使用通用单行 write：准确 plan、type、status、unresolved、issues_found；没有未决且没有阻塞发现才 clean，否则 issues_found。计数含本轮已修正的问题。Case 主审独立运行时省略 `via`；由 Autoplan 编排时，父流程在这条通用写入的语义输入中传入 `via:"autoplan"`，写入器校验、保存并读回；`via` 出现时只接受 `autoplan`。有效外部意见按 outside-voice 字段绑定同一 Plan 与 phase=plan-case-review，单路共识为零，不可用不写。生成器只提供指令，不能把构建成功当作账本已写入。

评审记录由 `parax-review-log.ts` 写入 `<state>/projects/<slug>/<branch-key>-reviews.jsonl`。状态目录使用 `PARAX_STATE_ROOT`，未设置时为 `$HOME/.parax`；分支名按现有安全命名规则生成。默认 `read` 返回当前分支的全部记录，以及本项目其他分支绑定 Plan 的记录；调用方从返回结果中按本次准确 Plan、阶段、提交和完整语义内容消费。

Plan Review 和工程评审的 issues_found 只统计主审发现，包含本轮已经修正的主审问题，不计外部意见；unresolved 统计本轮仍未解决的决定，critical_gaps 统计仍存在的关键缺口，两者都不能漏掉外部复核带来的未决项。因此 unresolved、critical_gaps 不以 issues_found 为上限；主审零发现而外部问题仍未解决是合法输入。各计数仍为非负整数，状态根据各自的规则派生，外部发现仍单独记录，不重复计数。Plan Review 的三个范围计数里，接受数加延期数不能超过提出数；范围模式是 HOLD_SCOPE 或 SCOPE_REDUCTION 时，三个范围计数都必须是 0。

写入成功才交付实际返回的记录。非零退出不能证明正式账本没有变化：保留本次写入的数据和错误信息，先用 read 核对同一 Plan、阶段、提交及完整语义内容。确认所需记录已完整保存就不再追加；确认未保存时，Plan Review 和通用写入最多重试一次，PDR 停止而不自动重试。读取失败、内容冲突或无法确认时停止依赖步骤，明确保存结果未确认，不盲目重试、不宣称回滚。多次独立写入之间已有的成功结果保留，不重复写成功部分。

## Flow

```text
plan-review → 发布 Plan／任务／TODO → 七个主审值和可选外部记录 → 分别核对真实计数和两条范围计数规则 → 原子写两类记录
plan-design-review → 无 UI → 不写；有 UI → 完成摘要中已核实的四个数字 → 严格写入 → 展示
plan-eng-review → 完成摘要中已核实的主审发现、全部未决／关键缺口和范围模式 → 单行 write → 展示
plan-case-review → 已发布 CASE／Plan／任务／获准 TODO → 按实际调用方式写主审
  ├─ 独立运行 → 通用单行 write，省略 via
  └─ Autoplan 编排 → 父流程通用单行 write，via=autoplan
  → 有效外部意见按 outside-voice 格式独立 write
Autoplan → 使用五对象批量入口；Case 另用通用 write；各自产物真实成功才继续报告
其他调用名 → 通用单行格式
写入非零 → 保留输入和错误 → read 核对准确身份及完整内容
  ├─ 确认完整保存 → 使用真实记录，不重复追加
  ├─ 确认未保存 → Plan Review／通用最多重试一次；PDR 停止
  │                └─ 重试仍失败 → 只读核实实际保存情况并停止，不再重试
  └─ 读取失败／冲突／不能确认 → 停依赖，报告保存结果未确认，保留已成功的其他写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 七个主审值和可选 outsideVoice；接受加延期不超过提出，HOLD_SCOPE、SCOPE_REDUCTION 时三个范围计数为 0 | write-plan-review；单份外审共识为零；unavailable 不写记录 | 输出字段及命令；不符合两条范围规则的输入被写入命令拒绝（`test/review-log-project-plan.test.ts`） |
| 主审发现与外部未决 | Plan Review／工程分别记录真实计数，不用主审发现数限制未决或关键缺口 | 保持非负整数和各自的状态规则，外部发现不混入 issues_found | 主审零发现、外部未决或关键缺口非零时可以记录，且不能派生 clean |
| PDR | 初末分数 0–10，非负 unresolved 和 decisions_made；设计完成要求引用 [Completion Summary](../../plan-deisgn-review-doc.md#pdr-19) | write-plan-design-review；overall>=8 且 unresolved=0 才 clean，不混用两种完成条件 | 四字段、账本阈值及完成条件区别断言 |
| 工程评审 | unresolved、critical_gaps、issues_found 和 mode 来自本轮实际结果 | write；clean / issues_open；不传设计运行编号 | 真实 write／read 验证两种 mode、状态和字段校验 |
| 独立 Case 主审 | 通用字段和状态，省略 via | write；同一 Plan；外部意见独立使用 outside-voice 字段 | 真实写入和读回不含 via；类型、未决及有效来源规则不变 |
| Autoplan Case 主审 | 父流程提供 via=autoplan | 同一通用 write；校验来源并保存、读回，看板显示调用来源 | 真实写入、读回和看板保留标记；其他 via 值被拒绝且已有记录不变 |
| Autoplan 接线 | 批量机制保留，需求语义不因 via 而缩减；Case 不加进批量对象 | write-autoplan 加独立 Case write，由编排提供真实结果 | 批内原子性与跨写入部分成功分开，不重复各路外部意见记录 |
| 其他调用名 | 通用单行格式 | write，由 CLI 校验类型 | 输出分支 |
| 写入失败但确认已保存 | 使用核实后的真实记录，不重复追加 | read 核对准确身份和完整语义 | 非零不等于零写入，单行和批量均核对完整结果 |
| 确认未保存 | Plan Review／通用最多重试一次；PDR 停止 | 保留同一输入；再次失败只读核实并停止 | 不重写已成功部分，不自动重复第二次重试 |
| 读取失败、冲突或结果不明 | 停止依赖步骤，如实报告 | 保留输入、已有记录和诊断 | 不声称已保存、未写入或已回滚 |

## Dependencies

parax-review-log.ts 允许的记录类型、write 系列和 read 命令（write、write-plan-review、write-plan-design-review 的记录 JSON 从标准输入读；write-autoplan 读命令行给出的输入文件）；[Formal Plan](../../plan-doc.md#formal-plan) 及其 read-revision 快照。Autoplan 在最终批准及业务产物保存后使用 write-autoplan，不展开独立评审的重复收尾；五对象批量输入引用 [Batch Review Input](../../autoplan-doc.md#batch-review-input)。planReview 保留需求评审同一七字段和派生状态，engineeringReview 同样提供 mode，并使用相同工程状态规则。工程记录必须包含 mode 并使用规定的状态，工程外审记录必须绑定 Plan；不符合的记录在严格读取时报告格式错误。账本每次整份原子重写，所以账本文件必须是普通文件、不能是链接，内容必须是有效的 UTF-8。

## Tests

test/gen-parax-review-log.test.ts。工程评审除生成文本断言外，还在隔离仓库中执行实际账本写入和读取。分别核对主审计数与外部未决、写前拒绝、写后回读失败、已保存不重写、确认未保存才重试、PDR 不自动重试及结果无法确认；生成说明和实际 writer 的验证范围分开记录。 Case 主审分别验证独立调用省略来源标记、Autoplan 标记的保存与读回、看板展示，以及不合法来源被拒绝且已有记录保持不变。
