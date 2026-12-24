# gen-plan-file-review-report

## Purpose

`scripts/resolvers/gen-plan-file-review-report.ts`：生成正式 Plan 中评审报告的发布规则。

生成器为四种规划评审返回同一版本。plan-review、plan-design-review、plan-case-review 和 plan-eng-review 的模板都引用规划版，各宿主使用同一段规则。规划版直接发布同一次 render-report 返回的 REVIEW_OUTPUT.reportPath，不重复算值。codex Skill 使用通用版。Outside Voice 行与 Dashboard 使用同一组当前 Plan 的 plan-review / plan-eng-review 外部记录，统计次数并展示七天内最新一条；不混入其他 Plan、分支审计或编排过程中两路外审的审计记录。通用版明确列出 outside-voice 的 status、findings、consensus_confirmed、consensus_disagree、commit 字段，Findings 展示发现数、共识确认数、分歧数和实际 `source`。两种版本都有 分支外审行：`codex-review` 记录不带 plan，按当前分支过滤，并注明是本分支的结果。通用调用方沿用已选 Plan 的严格快照和已经读过的账本；无准确 Plan 或用户要求只读时，静默跳过。允许发布时：各行先按下述 Plan 或分支归属筛选，再排除七天前的记录；Runs 统计剩余记录数，Status 和 Findings 取该类最新一条，VERDICT 据这些结果生成；没有剩余记录时显示未运行。Plan 评审行按准确 Plan 过滤，其中 Plan Review 的发现一格写范围提议的提出、接受、延期个数，只要 `scope_proposed` 大于零就显示全部三个计数，包括零；`scope_proposed` 为零才写模式和关键缺口数；独立设计评审使用 initial_score、overall_score、unresolved、decisions_made；via 为 autoplan 的设计评审使用 issues_found、unresolved，不编造分数和决定数。所有写入都走临时完整 Plan 修订，唯一的 PARAX REVIEW REPORT 保持最后；不保留 PARAX CASE REPORT。统一表按同一规则增加 Plan Case Review 行，使用真实账本结果。通用版从选中快照的正文取已有引用，按方案主键核对独立 CASE 记录。记录和引用都没有时省略链接；读到 CASE 正文后，Findings 单元格以方案编号为链接文字，原样使用返回的正式引用 `parax-case://<slug>/<plan_key>`。引用格式和归属见 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication)。错引用、引用目标缺失或读取失败时报告具体错误，保留正式 Plan，不另选 CASE。没有 Case 主审记录时显示未运行；链接用于打开 CASE，实现情况与本轮评审结果各看对应的记录。

报告结构：规划评审版有 Review／Trigger／Why／Runs／Status／Findings 六列表，以及 VERDICT、MODE、SCOPE 三行，需要时加 外审摘要、CROSS-MODEL 行；通用版有同样的表格和 VERDICT 行，需要时加 外审摘要、CROSS-MODEL 行。当前分支七天内有有效的 `codex-review` 记录时，表下的 外审摘要行用一句话概括最新一次评审的修正结果；只有计数时，写明发现总数和已修数。没有符合条件的记录时省略 外审摘要行。规划版的 Findings 由 render-report 生成，通用版使用上段的字段。两版的 VERDICT 都列出已通过的评审；工程评审没通过且没有全局跳过（`skip_eng_review` 不为 true）时注明还需要工程评审。通用版在最新一条新鲜工程记录为 clean 时免查配置；其他情况使用本轮的 `skip_eng_review` 设置。已有成功读取结果就沿用，否则查询。读取报错时保留已核实的行和诊断，完整结论仍缺这项依据，先不更新正式 Plan。CROSS-MODEL 行只在 宿主与所选外审都评审过、本次会话看得到两边发现时写，内容是两边发现的重合情况：通用版由模型直接写进报告；规划评审版由模型在调用 render-report 时写成一行交入，放在 VERDICT 之前，交入为空就省略，多行输入即报错。报告最后一部分是未决状态，两版写法相同：不加粗的 `NO UNRESOLVED DECISIONS`，或 `**UNRESOLVED DECISIONS:**` 块：逐条列出本次评审的未决项；此前评审按同一 Plan、七天内各类最新一条有效记录汇总未决数（去掉当前评审自己那一类，避免重复计数），数量大于零时在块末加一条数量汇总；有未决时最后一个非空行是块里的最后一条。两部分都为零才写 `NO UNRESOLVED DECISIONS`。通用版由模型直接写；规划评审版由模型在调用 render-report 时把本次评审的未决项逐条交入（每条一行，用用户的语言），由 render-report 按这个格式生成，此前评审的未决数也由它从账本汇总。

通用版用当前宿主的文件编辑器暂存报告正文，不用 shell heredoc，也不直接编辑 Plan 章节。生成报告后，用 `prepare-revision` 准备完整副本，替换报告、严格读取副本、发布，再严格读回正式 Plan。保留读回的 `REPORT_PLAN_SNAPSHOT`，供后续退出检查使用。清理报告临时文件出错时另报原错误，发布结果和快照仍然有效。

失败时保留报告输入、尚在的修订文件和诊断。尚未开始发布，或 writer 明确拒绝修订且未写入正式 Plan 时，说明本次未发布，免回读。writer 已成功、仅最后严格读取失败时，报告这两个结果；读错误解决后只补读。writer 报错且结果不明时才严格读取同一 Plan，比对末尾报告与本次输入。已是预期正文就沿用该快照，按成功收尾，不再写。恢复读取失败时同时报告读错误；结果不明只停依赖已核实报告的工作。确认未发布且原因已解决后，只补未完成的步骤，最多一次。补做报错后仍按实际结果收尾，不再写入。

分支外审按 [外审来源](gen-parax-review-log.md#external-voices) 读取 `codex-review`。最新一条记录决定行名和摘要标签，分别用 Codex、Claude、AGY 和对应大写名称。缺少 `agent` 时沿用 Codex Review 和 CODEX。仅展示已知的宿主与外审身份，不给旧记录补写字段。

## Flow

```text
规划评审 → render-report 收到多行 CROSS-MODEL 重合分析 → 报错，不进入本次报告发布
规划评审 → render-report 成功，已显示 Dashboard → 用现成 reportPath（含当前 Plan 最新需求／工程外审、Case 主审结果；如有 外审修正摘要，随报告原样发布；render-report 收到一行重合分析时，报告已在 VERDICT 前列出 CROSS-MODEL，输入为空时省略该行；报告结尾已按本次未决项和此前未决数生成）
其他 → 无准确 Plan 或要求只读 → 略过；允许发布 → 已选快照和已有账本 → Plan 评审行按 Plan、分支外审行按当前分支筛选；Outside Voice 只合计当前 Plan 的 plan-review 和 plan-eng-review 两个阶段的外审，排除分支审计和编排过程中两路外审的审计记录 → 排除七天前记录 → 统计剩余次数，取各类最新结果生成表格和 VERDICT；无记录的行显示未运行，Plan Review 有提议时列三个计数，零提议才写模式和关键缺口
     → 独立设计评审 → 分数、未决数、决定数；Autoplan 设计评审 → 发现数、未决数
     → CASE 记录和引用都没有 → 省略链接；记录存在 → 按方案主键读实际正文后保留或重新生成准确链接，不复制 BDD
     → 错引用／引用目标缺失／读取失败 → 报告实际错误，保留正式 Plan，不另选 CASE
     → 最新一条新鲜工程记录为 clean → 无需查配置；否则沿用或读取配置，读取失败保留行和错误，暂不发布
     → 结论完整 → 分支外审行有符合条件的记录时，表下写一行外审摘要 概括最新一次评审的修正结果，只有计数时写发现总数和已修数；否则省略 外审摘要行 → 宿主与所选外审都评审过且本次会话看得到双方发现时，在 VERDICT 前写一行 CROSS-MODEL，说明双方发现的重合情况；否则省略该行 → 按本次未决项和此前未决数 N 写报告结尾（N 取同一 Plan 其他评审类型各自七天内最新有效记录的未决数之和）
         → 本次无未决且 N = 0 → 末行写 NO UNRESOLVED DECISIONS，不加粗
         → 本次有未决或 N > 0 → 写 **UNRESOLVED DECISIONS:** 块，逐条列本次未决项；N > 0 时在块末加一条 + N unresolved from prior reviews
     → 用当前宿主的文件编辑器暂存含上述结尾的正文
报告输入 → prepare-revision → replace-review-report → read-revision → publish-revision → read-published
失败 → 尚未开始发布，或 writer 明确拒绝且未写入 → 说明未发布，保留输入和诊断，免回读 → 已确认未发布
     → writer 成功，最后读取失败 → 报发布和读错误，原因解决后只补读
     → 发布结果不明 → 严格读同一 Plan，对照本次输入；读失败同时报读错误
         → 报告符合预期 → 保留快照，按成功收尾，不再写
         → 读回后确认本次未发布 → 已确认未发布
         → 仍不明 → 只停依赖已核实报告的步骤
已确认未发布 → 原因解决后只补未完成步骤，最多一次；补做失败仍按实际结果收尾，不再写
成功 → 保留快照、清理报告临时文件；清理失败另报，发布结果不变
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 规划版（四种注册返回） | 不得二次读取账本或改写生成报告；Outside Voice 与 Dashboard 范围一致，仅含需求和工程外审 | 使用 REVIEW_OUTPUT.reportPath；各宿主的四个规划评审成品都使用规划版 | 逐消费方输出及实际工程外部记录读写 |
| 分支外审 | 按当前分支最新的 `codex-review` 取 `agent` | 依实际目标显示行名与摘要，缺 `host` 则省略 | 新旧记录的报告和摘要标签 |
| 通用无计划或用户只读 | 静默跳过 | 不创建假 Plan | 文字断言 |
| 通用有计划 | Plan 评审行按准确 Plan、分支外审行按当前分支筛选；Outside Voice 只合计当前 Plan 中 `type:"outside-voice"` 且 `phase` 为 `plan-review` 或 `plan-eng-review` 的记录，排除分支审计和编排过程中两路外审的审计记录；各行均排除七天前记录；Plan Review 的发现写范围提议个数，只要 `scope_proposed` 大于零就显示全部三个计数，包括零；`scope_proposed` 为零才写模式和关键缺口数 | Runs 统计剩余记录数，Status／Findings 取该类最新一条，VERDICT 据此生成；无剩余记录显示未运行；最新一条新鲜工程记录为 clean 时免查配置，其他情况沿用本轮已读值或查询，读失败保留结果、暂不发布；分支外审行注明本分支；Outside Voice 的 Findings 展示发现数、共识确认数、分歧数和实际 `source`，其他评审保留各自字段 | 归属、七天窗口、次数和最新结果的生成指令；各类型字段断言 |
| 独立设计评审 | 使用真实分数、未决数和决定数 | initial_score、overall_score、unresolved、decisions_made | 独立记录字段断言 |
| Autoplan 设计评审 | 使用发现数和未决数，不编造分数 | via=autoplan 时使用 issues_found、unresolved | Autoplan 字段分支断言 |
| Case 结果及链接 | 与其他主审共用固定报告表，使用同一 Plan 的评审记录和独立 CASE 正式引用 | 通用版核对 CASE 记录和已有引用；两者都没有时省略链接；已有记录即使尚无链接也读取正文，成功后附上返回的正式引用；错引用、引用目标缺失或读取失败时报告具体错误，保留正式 Plan，不另选 CASE；其他评审重写时同样保留正确链接 | 无 CASE 记录且无引用、实际读取、引用及读取错误的生成指令；缺记录不造成功，重写不丢正确引用 |
| 正文与未决项 | 规划版：表格加 VERDICT、MODE、SCOPE，需要时 外审摘要、CROSS-MODEL；通用版：表格加 VERDICT，需要时 外审摘要、CROSS-MODEL；最后一个非空行：两版都是 NO UNRESOLVED DECISIONS，或未决块的最后一条 | 本次未决逐条列出，此前的未决只写数量汇总（同一 Plan、其他类七天内最新有效记录，去掉当前一类）；规划版的本次未决来自 render-report 收到的逐条输入；不在正文嵌套二级标题；VERDICT 在工程评审没通过且没有全局跳过时注明还需要工程评审；当前分支七天内有有效的 `codex-review` 记录时，表下用一行外审摘要 概括最新一次评审的修正结果，只有计数时写发现总数和已修数；无有效记录时省略该行。CROSS-MODEL 只在 宿主与所选外审都评审过、本次会话看得到两边发现时写，规划版用 render-report 收到的一行，为空不写，多行报错 | 结构规则；带与不带 CROSS-MODEL 的报告内容，多行输入报错；有无本次未决、有无此前未决的几种结尾 |
| 发布与清理 | 只改修订副本；唯一报告在末尾，独立 CASE 不变 | 严格读回正式 Plan 后保留快照并清理报告输入；清理出错另报，发布仍成功 | 真实修订链、末尾节点、生成 Bash 的清理失败出口 |
| 发布失败 | 报实际诊断，保留报告输入和仍在的修订文件 | 已知未发布免读；已发布仅读失败则只补读；发布状态不明才读回比对。符合预期按成功收尾；读失败也报原错；仍不明只停依赖项。确认未发布且原因已解决后最多补一次，按结果收尾，不再写 | 失败分支指令、真实 writer 的拒绝及原稿内容 |

## Dependencies

[Review Dashboard](gen-review-dashboard.md#artifacts) 的 REVIEW_OUTPUT；parax-review-log.ts 的账本范围及严格读取按 [Review Log](gen-parax-review-log.md#purpose)；parax-config.ts get skip_eng_review（通用版判断是否全局跳过工程评审）；parax-plan.ts 里修改 Plan 副本和更新评审报告的命令按 [Formal Plan](../../plan-doc.md#formal-plan)。

## Tests

test/gen-plan-file-review-report.test.ts；生成的发布命令另由 test/review-log-project-plan.test.ts 真跑；计划 writer 测试验证实际节点保护。
