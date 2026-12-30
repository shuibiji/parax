# gen-parax-review-log

## Purpose

`scripts/resolvers/gen-parax-review-log.ts`：生成规划评审账本写入规则。

输入 Skill 名。Plan Review 用一次事务保存只含约定字段的主审和可选外部复核记录；Plan Design Review 有 UI 时先发布 Plan 和阶段任务，再按宿主权限处理获准 TODO，最后只写完成摘要中已核实、后续直接沿用的四个数字；design-complete 按 [Completion Summary](../../plan-design-review-doc.md#pdr-19) 判断，与账本 clean 分开；工程评审使用单行记录，提供计划名、状态、实际发现计数和 mode。mode 为 FULL_REVIEW 或 SCOPE_REDUCED；unresolved 与 critical_gaps 均为零时 clean，否则 issues_open。plan-case-review 使用通用单行 write：准确 plan、type、status、unresolved、issues_found，Case 主行须满足 `unresolved <= issues_found`；没有未决且没有阻塞发现才 clean，否则 issues_found。计数含本轮已修正的问题。Case 主审独立运行时省略 `via`；由 Autoplan 编排时，父流程在这条通用写入的语义输入中传入 `via:"autoplan"`，写入器校验、保存并读回；`via` 出现时只接受 `autoplan`。有效外部意见按 outside-voice 字段绑定同一 Plan 与 phase=plan-case-review；外审发现数为零时记 clean，有发现时记 issues_found。单路共识为零，不可用不写。生成器只提供指令，构建成功仅表示模板生成完成，账本写入由实际执行命令完成。

评审记录由 `parax-review-log.ts` 按 `project_id` 写入 `<state>/parax.db` 的 `parax_reviews`。状态目录使用 `PARAX_STATE_ROOT`，未设置时为 `$HOME/.parax`；分支使用 Git 原名。写入回执依次为 `ledgerPath`（`parax.db` 的路径）与 `records`。`details_json` 保留输入中的 `plan`。写入时用当前项目和 `plan_key` 查找正式 Plan 主键，通用 `write` 未匹配到时 `plan_id` 为 `NULL`。常规查询、统计和恢复计数按项目筛选，排除 `spec-review` 及 `plan_id` 非空却找不到同项目 Plan 的记录。多条写入共用一个事务，合并为多值 INSERT，每块参数总数至多 32766。默认 `read` 返回当前分支的全部记录，以及本项目其他分支绑定 Plan 的记录；调用方按所选 Plan 和所需的评审类型或阶段取用记录。

Plan Review 和工程评审的 issues_found 只统计主审发现，包含本轮已经修正的主审问题，不计外部意见；unresolved 统计本轮仍未解决的决定，critical_gaps 统计仍存在的关键缺口，两者均须计入外部复核带来的未决项。因此 unresolved、critical_gaps 不以 issues_found 为上限；主审零发现而外部问题仍未解决是合法输入。各计数仍为非负整数，状态根据各自的规则派生，外部发现仍单独记录，不重复计数。Plan Review 的三个范围计数里，接受数加延期数须小于等于提出数；范围模式是 HOLD_SCOPE 或 SCOPE_REDUCTION 时，三个范围计数都必须是 0。

写命令报错时，报告实际错误并保留输入。已知拒绝发生在写入前，就说明未写，不再回读或重送原样的无效输入。保存结果不明时，在原写入分支用 `read --branch` 核对本次 Plan、写入时的提交、类型、适用的 phase 和完整业务字段。普通追加时，历史同值行不作本次写入的回执。独立 Plan Review 用相同提交和业务字段重试时，写入器只复用同一 Plan、类型和阶段七天内的最新有效记录，且该记录须属于当前分支。回读须涵盖批内每条请求，原分支的历史同值行本身不作复用回执。确认完整保存就使用实际记录并继续，不重复追加。确知未写，且在原 Plan、分支和提交上重送同一有效输入仍可能成功，Plan Review／通用写入最多再试一次；PDR 不自动重试。重试失败照同样规则判断实际保存结果，不再写第三次。读取失败也报告读取错误；原分支或写入结果不明时明确说明未确认。未写或未确认只停依赖该结果的步骤，保留其他已成功的写入。

## External voices

`design-outside-voices`、`autoplan-voices`、`outside-voice`、`adversarial-review` 和 `codex-review` 的 `details_json` 可带 `host`（本次宿主）和 `agent`（所选外审目标），各取 `codex`、`claude` 或 `agy`。只传已知字段，目标与宿主须不同。专用输入把这两个字段放在 `outsideVoice`、`designOutsideVoices`、`planReviewVoice` 或 `engineeringReviewVoice` 内。旧记录按原字段读回，校验和展示 `codex-review` 时缺 `agent` 按 Codex 处理，缺 `host` 不推测。

除沿用事件名的 `codex-review` 外，以上记录的 `source` 按 `AGENT_NAMES` 生成。`<agent>+subagent` 是双声；`<agent>-only`、`subagent-only` 是单声。带外审名称的来源须与所填 `agent` 相符。单声及 `unavailable` 的两项共识计数如有均为 0。Plan 和工程的 `outside-voice` 仅收单声，Case 可收双声。无有效结果时这三者均不写 `outside-voice`，其余来源记录可记 `unavailable`。

## Flow

```text
plan-review → 发布 Plan／任务，按宿主权限处理获准 TODO → 沿用完成摘要的七个主审值，另取可用外审结果 → 核对真实计数和两条范围计数规则 → 一次事务写主审和可选外审
plan-design-review → 无 UI → 不写；有 UI → 发布 Plan 和阶段任务 → 按宿主权限处理获准 TODO → 沿用完成摘要中已核实的四个数字 → 写入状态目录（Plan Mode 下照常写）→ 展示
plan-eng-review → 完成摘要中已核实的主审发现、全部未决／关键缺口和范围模式 → 单行 write → 展示
plan-case-review → 已发布 CASE／Plan／任务，按宿主权限处理获准 TODO → 核对 unresolved <= issues_found 后按实际调用方式写主审
  ├─ 独立运行 → 通用单行 write，省略 via
  └─ Autoplan 编排 → 父流程通用单行 write，via=autoplan
  → 有效外部意见按实际来源和已知身份独立写入 outside-voice
Autoplan → 使用五对象批量入口；Case 另用通用 write；各自产物真实成功才继续报告
写入非零 → 报实际错误并保留输入
  ├─ 确知写前拒绝 → 说明未写，免回读；不重送无效输入
  └─ 保存结果不明 → 在原分支 read --branch 核对本次身份与完整内容；Plan Review 核对批内每条请求
       ├─ 已确认完整保存 → 使用实际记录，继续依赖步骤，不再追加
       └─ 读取失败／冲突／原分支或结果不明 → 报实际诊断及保存未确认，只停依赖
确知未写且仍是原 Plan、分支和提交，有效输入可再试 → Plan Review／通用最多再试一次；PDR 不自动重试
  → 重试失败按上述规则判断，完整保存就继续，仍未写或不明就只停依赖，不再写第三次
其他独立写入已成功 → 保留结果
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review、PDR、Plan Case 的获准 TODO | 普通会话先保存；宿主计划模式禁止写项目 TODO 时保留原决定和输入，说明尚未保存 | 继续账本、看板、报告和退出步骤，实际退出后按原决定保存 TODO | 待写 TODO 不阻塞账本，也不重复提问 |
| Plan Review | 七个主审值和可选 outsideVoice；接受加延期不超过提出，HOLD_SCOPE、SCOPE_REDUCTION 时三个范围计数为 0 | write-plan-review；单份外审共识为零；unavailable 不写记录 | 输出字段及命令；不符合两条范围规则的输入被写入命令拒绝（`test/review-log-project-plan.test.ts`） |
| 外审身份 | 仅外审记录可选 host、agent；按实际来源记单声或双声 | 严格校验后写入 details_json | 专用与通用写入读回，拒绝自审、未知名和单声非零共识 |
| 主审发现与外部未决 | Plan Review／工程分别记录真实计数，不用主审发现数限制未决或关键缺口 | 保持非负整数和各自的状态规则，外部发现不混入 issues_found | 主审零发现、外部未决或关键缺口非零时可以记录，且须派生 issues_open |
| PDR | 有 UI 时先发布 Plan 和任务，按权限处理获准 TODO 后记账；初末分数 0-10，非负 unresolved 和 decisions_made；设计完成要求引用 [Completion Summary](../../plan-design-review-doc.md#pdr-19) | write-plan-design-review；overall>=8 且 unresolved=0 才 clean，不混用两种完成条件 | 四字段、账本阈值及完成条件区别断言 |
| 工程评审 | unresolved、critical_gaps、issues_found 和 mode 来自本轮实际结果 | write；clean / issues_open；不传设计运行编号 | 真实 write／read 验证两种 mode、状态和字段校验 |
| 独立 Case 主审 | `unresolved <= issues_found`，省略 via | write；同一 Plan；外部意见独立使用 outside-voice 字段 | 真实写入和读回不含 via；类型、未决及有效来源规则不变 |
| Autoplan Case 主审 | 父流程提供 via=autoplan，`unresolved <= issues_found` | 同一通用 write；校验来源并保存、读回，看板显示调用来源 | 真实写入、读回和看板保留标记；其他 via 值被拒绝且已有记录不变 |
| Autoplan 接线 | 批量机制保留，需求语义不因 via 而缩减；Case 不加进批量对象 | write-autoplan 加独立 Case write，由编排提供真实结果 | 批内原子性与跨写入部分成功分开，不重复各路外部意见记录 |
| 写入失败但确认已保存 | 使用实际记录并继续，不重复追加 | 保存不明才用原分支的 `read --branch`，核对本次身份及完整语义；Plan Review 核对批内每条请求 | 生成说明覆盖写后回读失败时的处理 |
| 确认未保存 | 写前拒绝免回读，无效输入不原样重送；PDR 不自动重试 | Plan Review／通用仅在原 Plan、分支和提交上重送同一有效输入仍可能成功时重试一次；重试失败按相同规则核实，已保存就继续，否则只停依赖 | 写前拒绝、重试次数及按结果继续的指引 |
| 读取失败、冲突或结果不明 | 写入与读取的实际错误均报告，说明保存未确认 | 保留输入和已成功的其他写入，只停依赖步骤 | 四个入口的生成文字均要求在原分支使用 `read --branch`；CLI 用例用原命令在隔离仓库的 `main` 分支执行 `read --branch`。旧同值行不作本次追加的回执 |

## Dependencies

parax-review-log.ts 允许的记录类型、write 系列和 read 命令（write、write-plan-review、write-plan-design-review、write-design-outside-voices 的记录 JSON 从标准输入读；write-autoplan 读命令行给出的输入文件）；[Formal Plan](../../plan-doc.md#formal-plan) 及其 read-revision 快照。Autoplan 在最终批准及业务产物保存后使用 write-autoplan，不展开独立评审的重复收尾；五对象批量输入引用 [Batch Review Input](../../autoplan-doc.md#batch-review-input)。planReview 保留需求评审同一七字段和派生状态，engineeringReview 同样提供 mode，并使用相同工程状态规则。工程记录必须包含 mode 并使用规定的状态，工程外审记录必须绑定 Plan；不符合的记录在严格读取时报告格式错误。写入器在事务内校验已有常规评审记录，向 `parax_reviews` 追加本次需要保存的行。

## Tests

test/gen-parax-review-log.test.ts。工程评审除生成文本断言外，还在隔离仓库中执行实际账本写入和读取。主审计数与外部未决、字段拒绝由真实 CLI 用例验证；写后回读失败、已保存不重写、确认未保存才重试、PDR 不自动重试及结果未确认由生成文字断言覆盖。四个入口均执行生成的原 CLI 写入命令，再用 `read --branch` 核对实际保存的记录，并检查原分支回读指引。Case 主审分别验证独立调用省略来源标记、Autoplan 标记的保存与读回、看板展示，以及不合法来源被拒绝且已有记录保持不变。
