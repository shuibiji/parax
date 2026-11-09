# gen-plan-file-review-report

## Purpose

`scripts/resolvers/gen-plan-file-review-report.ts`：生成 Plan 文件里评审报告的发布规则。

四种规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）使用同一次 render-report 返回的 REVIEW_OUTPUT.reportPath，不重复算值。Outside Voice 行与 Dashboard 使用同一组当前 Plan 的 plan-review / plan-eng-review 外部记录，统计次数并展示七天内最新一条；不混入其他 Plan、分支审计或编排过程中两路外审的审计记录。两种版本都有 Codex 行：`codex-review` 记录不带 plan，按当前分支过滤，并注明是本分支的结果。通用调用方用已有严格账本结果生成报告：Plan 评审行按准确 Plan 过滤，其中 Plan Review 的发现一格写范围提议的提出、接受、延期个数，没有范围提议时写模式和关键缺口数；独立设计评审使用 initial_score、overall_score、unresolved、decisions_made；via 为 autoplan 的设计评审使用 issues_found、unresolved，不编造分数和决定数。所有写入都走临时完整 Plan 修订，唯一的 PARAX REVIEW REPORT 保持最后；不保留 PARAX CASE REPORT。统一表按同一规则增加 Plan Case Review 行，使用真实账本结果。Findings 单元格附准确用例文件的普通 Markdown 链接，显示实际文件名，命名、位置和归属引用 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication)。没有 Case 主审记录不伪造已运行；已有文件链接仅表示产物存在，不代表应用已实现或本轮评审通过。

报告结构：规划评审版有 Review／Trigger／Why／Runs／Status／Findings 六列表，以及 VERDICT、MODE、SCOPE 三行，需要时加 CODEX、CROSS-MODEL 行；通用版有同样的表格和 VERDICT 行，需要时加 CODEX、CROSS-MODEL 行。两版的 VERDICT 都列出已通过的评审；工程评审没通过且没有全局跳过（`skip_eng_review` 不为 true）时注明还需要工程评审。CROSS-MODEL 行只在 Claude 和 Codex 都评审过、本次会话看得到两边发现时写，内容是两边发现的重合情况：通用版由模型直接写进报告；规划评审版由模型在调用 render-report 时写成一行交入，放在 VERDICT 之前，交入为空就不写，不是一行就报错。报告最后一部分是未决状态，两版写法相同：不加粗的 `NO UNRESOLVED DECISIONS`，或 `**UNRESOLVED DECISIONS:**` 块：逐条列出本次评审的未决项；此前评审按同一 Plan、七天内各类最新一条有效记录汇总未决数（去掉当前评审自己那一类，避免重复计数），数量大于零时在块末加一条数量汇总；有未决时最后一个非空行是块里的最后一条。两部分都为零才写 `NO UNRESOLVED DECISIONS`。通用版由模型直接写；规划评审版由模型在调用 render-report 时把本次评审的未决项逐条交入（每条一行，用用户的语言），由 render-report 按这个格式生成，此前评审的未决数也由它从账本汇总。

发布命令报错时，保留本次输入和错误信息，用 `read-published` 读准确 Plan，核对报告是否已经按预期发布：确认已发布就不重做；确认未发布时保留失败状态，等原失败原因解决后只补未完成的发布步骤，这样的重试最多一次，再失败就先读回核实，然后停下；读不到或无法确认就停下并说明结果未确认。

## Flow

```text
规划评审 → 已显示 Dashboard → 用现成 reportPath（含当前 Plan 最新需求／工程外审、Case 主审结果，以及调用时交入的 CROSS-MODEL 一行和本次未决项）
其他 → 无准确 Plan → 跳过；有 Plan → 已有账本 → Plan 评审行按 Plan 汇总，Codex 行按当前分支汇总
     → 独立设计评审 → 分数、未决数、决定数；Autoplan 设计评审 → 发现数、未决数
     → 保留或重新生成同一 Plan 的 Case 结果和准确产物链接，不复制 BDD
     → 暂存正文
报告输入 → prepare-revision → replace-review-report → read-revision → publish-revision → read-published
失败 → 保留本次输入和错误信息 → read-published 核对
       ├─ 已发布 → 不重做
       ├─ 未发布 → 保留失败状态；原因解决后只补未完成的发布步骤，最多重试一次，再失败读回后停下
       └─ 无法确认 → 停下，说明结果未确认
成功 → 保留快照、清理报告临时文件
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 四种规划评审 | 不得二次读取账本或改写生成报告；Outside Voice 与 Dashboard 范围一致，仅含需求和工程外审 | 使用 REVIEW_OUTPUT.reportPath | 逐消费方输出及实际工程外部记录读写 |
| 通用无计划 | 静默跳过 | 不创建假 Plan | 文字断言 |
| 通用有计划 | Plan 评审行按准确 Plan 筛选，Plan Review 的发现写范围提议个数，没有范围提议时写模式和关键缺口数；Codex 行按当前分支筛选并注明 | 不混入其他计划，其他评审保留各自字段 | 各类型字段断言 |
| 独立设计评审 | 使用真实分数、未决数和决定数 | initial_score、overall_score、unresolved、decisions_made | 独立记录字段断言 |
| Autoplan 设计评审 | 使用发现数和未决数，不编造分数 | via=autoplan 时使用 issues_found、unresolved | Autoplan 字段分支断言 |
| Case 结果及链接 | 与其他主审共用固定报告表 | 同一 Plan 的真实记录；实际 CASE 路径；其他评审重写时同样保留 | 缺记录不造成功，错链接不换目标，重写不丢引用 |
| 正文与未决项 | 规划版：表格加 VERDICT、MODE、SCOPE，需要时 CODEX、CROSS-MODEL；通用版：表格加 VERDICT，需要时 CODEX、CROSS-MODEL；最后一个非空行：两版都是 NO UNRESOLVED DECISIONS，或未决块的最后一条 | 本次未决逐条列出，此前的未决只写数量汇总（同一 Plan、其他类七天内最新有效记录，去掉当前一类）；规划版的本次未决来自 render-report 收到的逐条输入；不在正文嵌套二级标题；VERDICT 在工程评审没通过且没有全局跳过时注明还需要工程评审；CROSS-MODEL 只在 Claude 和 Codex 都评审过、本次会话看得到两边发现时写，规划版用 render-report 收到的一行，为空不写，多行报错 | 结构规则；带与不带 CROSS-MODEL 的报告内容，多行输入报错；有无本次未决、有无此前未决的几种结尾 |
| 发布与失败 | 只改修订副本；统一评审报告在末尾，独立 CASE 不变 | 按命令顺序执行；成功后清理；报错后 read-published 核对，已发布不重做、未发布等原因解决后只补未完成步骤且最多重试一次、无法确认就停 | 发布顺序断言与失败核实 |

## Dependencies

gen-review-dashboard.ts 的 REVIEW_OUTPUT；parax-review-log.ts；parax-config.ts get skip_eng_review（通用版判断是否全局跳过工程评审）；parax-plan.ts 里修改 Plan 副本和更新评审报告的命令。

## Tests

test/gen-plan-file-review-report.test.ts；生成的发布命令另由 test/review-log-project-plan.test.ts 真跑；计划 writer 测试验证实际节点保护。
