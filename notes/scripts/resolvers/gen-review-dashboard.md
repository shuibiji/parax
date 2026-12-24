# gen-review-dashboard

## Purpose

`scripts/resolvers/gen-review-dashboard.ts`：生成评审状态展示和能否继续发布的判断规则。

输入 Skill 名。四种规划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review）调用 render-report，原样展示一次严格读取生成的 Dashboard。宿主与所选外审都评审过、本次会话看得到两边发现时，调用时把两边发现的重合情况写成一行一并交入，只用于报告的 CROSS-MODEL 行，Dashboard 不显示。调用时还带上当前评审的名称和本次评审留下的未决项（每条一行，作为单个参数传入，保留原文），只用于报告结尾的未决部分，Dashboard 不显示；汇总此前未决时去掉当前评审这一类。规划 Outside Voice 行合并当前准确 Plan 的 plan-review 和 plan-eng-review 外部记录，统计次数并展示七天内最新一条的来源、findings 和共识数；需求和工程规划外审均为单一来源，两项共识数为零。其他调用方读取账本，先按计划或分支归属筛选，保留七天内全部记录用于计数和准入，再取各行最新记录展示，按六行显示：工程评审（review 和 plan-eng-review 取较新的一条，标明 DIFF 或 PLAN）、Plan Review、设计评审（plan-design-review 和 design-review-lite 取较新的一条，标明 FULL 或 LITE）、Plan Case Review、对抗复核（adversarial-review 和 codex-review 取较新的一条）、Outside Voice；最后一列标明是否必须，只有工程评审是必须的。独立设计检查不进入准入判断。Case 主审在规划表中按同一机制显示真实次数、状态、发现和未决，不进入通用的 Ship 准入判断；Case 外部意见不并入规划 Outside Voice 行。规划状态表里的独立 Plan Design Review 显示分数、未决数和决定数；Autoplan 设计评审只显示实际状态和来源，不编造评分。任何一类的最新记录带 `via` 时，在状态后显示编排来源；不带的按独立运行显示。已显示记录的提交和当前 HEAD 不同时，显示落后的提交数；提交距离算不出来（旧提交已不在历史里）时显示未知并提示可能过期，不报错，也不影响其他记录的展示。

外审身份遵循[外审来源](gen-parax-review-log.md#external-voices)。按最新记录显示已知的 `source`、`host` 和 `agent`，与编排标记 `via` 分开。`codex-review` 没有 `agent` 时显示 Codex，未知宿主留空。

## Artifacts

[常规评审](gen-parax-review-log.md)排除规格统计。CASE 由 `readPlanCase` 按选中方案读取，使用回执引用及正文。

规划评审的 render-report 返回 `REVIEW_OUTPUT`，只含两个字符串字段：`dashboard` 是完整状态表，`reportPath` 是同次生成的报告临时文件的准确路径。状态表标题为 `REVIEW STATUS`，五列依次是 `Review`、`Runs`、`Last Run`、`Status`、`Commit Drift`；五行依次是 Plan Review、Outside Voice、Plan Eng Review、Plan Design Review、Plan Case Review，表后列出 `Mode` 和 `Skip Eng Review` 的实际值。主会话原样展示工具生成的文字。

报告正文由同次 render-report 生成并写入 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/review-report-<unique>.md`，工具原子写入成功后返回 reportPath。主会话展示 dashboard 后，把同一个 reportPath 交给 [Plan File Review Report](gen-plan-file-review-report.md#flow) 消费，报告正文、发布读回、失败处理和成功后的临时文件清理由该合同规定。生成或写入失败时停止，不使用部分结果；输入变化时按本次准确 Plan 和评审输入重新生成。

## Flow

```text
规划评审 → render-report（带当前评审名称和本次未决项，每条一行；宿主与所选外审都评审过、本次会话看得到两边发现时再附一行比对结论，否则交空值）→ 生成固定状态表和 tmp/review-report-<unique>.md → 写入成功 → 返回 REVIEW_OUTPUT 的 dashboard/reportPath → 原样展示 dashboard，把同次 reportPath 交给报告发布步骤，成功后清理；生成或写入失败 → 停止，不使用部分结果
          → 输入变化 → 按本次准确 Plan 和评审输入重新生成
          → Outside Voice：当前 Plan 的需求／工程外审 → 七天内最新一条的实际来源、已知身份和总次数
          → 独立设计记录显示分数、未决数、决定数；Autoplan 设计记录显示状态和来源；带 via 的记录显示来源
          → Case 主审显示本阶段结果；其外部意见不进入规划 Outside Voice 汇总
其他 → 严格 read → 当前项目没有匹配的常规评审记录 → 空历史；坏数据 → 停止
     → 筛出当前 Plan 或分支下七天内的全部记录，供计数和准入；各行只展示最新一条
     → 按六行显示：同类取较新的一条（工程评审、设计评审、对抗复核）；只有工程评审标为必须
     → 有当前准确 Plan 时，复用选定它时的严格 PLAN_SNAPSHOT，按项目和 Plan 主键读取独立 CASE：记录与报告链接均缺席 → 正常略过；记录存在 → 即使报告尚无链接也校验并展示证据；错引用／缺目标／读取失败／坏格式 → 报告具体错误
     → 准入：七天内 review 或 plan-eng-review 有 clean 记录，或 skip_eng_review 为 true → CLEARED（skip 时显示 SKIPPED (global)）；设置为 false 且无有效 clean 才给 NOT CLEARED；设置读取失败报实际错误，保留记录，有有效 clean 仍可放行，否则暂不下结论
     → 有记录的行 commit 变化 → 显示落后提交数；返回的 HEAD 未知则免算，算不出 → 显示未知并提示可能过期；未变 → 不提示
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 规划评审 | 同一快照生成固定状态表和报告临时正文，返回 dashboard/reportPath 两个字符串字段；比对结论和本次未决项只进报告 | render-report 原子写入临时文件后返回；主会话原样展示并把同次 reportPath 交给报告发布步骤，成功后清理；生成或写入失败停止，不使用部分结果；输入变化重新生成；带当前评审名称和本次未决项；适用时附一行比对结论，否则交空值 | 四个规划评审的模板和成品都有状态表，包括 plan-case-review；固定返回结构和实际报告路径；比对结论和未决项不进 Dashboard |
| 设计记录来源 | 两种记录按真实字段展示，不改写 TypeScript 输出 | 独立记录有评分；Autoplan 只有状态和来源 | 规划版调用契约断言和真实 CLI 验证 |
| 外审身份 | 保留实际来源和已知身份 | 旧 `codex-review` 默认显示 Codex，不推测宿主 | 新旧来源和缺省值 |
| 编排来源 | 最新记录带 via 就显示来源 | 不带 via 按独立运行显示 | 各类记录的来源显示 |
| 空历史或坏数据 | 分别处理 | 空数组可用，非零停止 | 两路径断言 |
| 规划 Outside Voice | 同一 Plan 的需求评审和工程评审外部记录合并显示 | 只取 plan-review / plan-eng-review，排除 Case 外审、其他 Plan、过期和分支审计记录 | 真实写入与 render-report 验证只取这两个阶段 |
| 通用 Outside Voice | 必须绑定准确 Plan | 排除别的 Plan；无 Plan 时不展示外审记录 | 归属规则反例 |
| 通用状态表的行 | 六行：工程评审、Plan Review、设计评审、Plan Case Review、对抗复核、Outside Voice；只有工程评审必须 | 工程评审取 review 和 plan-eng-review 中较新的并标 DIFF／PLAN；设计评审取 plan-design-review 和 design-review-lite 中较新的并标 FULL／LITE；对抗复核取 adversarial-review 和 codex-review 中较新的 | 行名、合并规则和是否必须的文字断言 |
| 其他记录归属 | 独立 review 的 `plan: "none"` 表示未绑定；只在无选定 Plan 时使用本分支的这类记录。选定 Plan 时只用匹配其方案编号的记录 | 分支类只用本分支 | 规则断言 |
| CASE 来源 | 引用 [Case Artifact](../../plan-case-review-doc.md#case-artifact-and-publication) 的 Plan 归属及正式引用，不消费 caseReport | 复用选定 Plan 的严格快照；仅记录和链接均缺时略过。已有记录即使报告尚无链接也读取完整正文，校验结构及与已批准设计稿的对应关系；读取或校验失败时报告具体错误 | 无 CASE、坏引用、链接目标缺失和实际内容变化 |
| 准入 | 只看工程评审：七天内 review 或 plan-eng-review 有 clean 记录，或 skip_eng_review 为 true，才 CLEARED；设计、Case、分支外审记录只展示 | 按准确 Plan 或分支归属筛选后判断；skip 时显示 SKIPPED (global)；提交距离只作过期提示 | 准入规则 |
| 配置读取失败 | 报告退出状态和实际错误，保留账本行 | 有有效 clean 仍可得出 CLEARED；否则暂不下准入结论，不把配置当成 false | 配置错误与两种证据条件 |
| 设置为 false 且窗口内没有 clean | NOT CLEARED，区分无同范围记录、全部过期、窗口内记录均未通过 | CASE 校验错误单独报告，不改变准入结论 | 边界断言 |
| 提交距离算不出 | 显示未知并提示可能过期，返回的 HEAD 未知时免算 | 不报错，保留其他记录和报告 | 失败分支 |

## Dependencies

parax-review-log.ts read/render-report；parax-config.ts get skip_eng_review（通用分支读取一次）；parax-plan.ts read-published（[Formal Plan](../../plan-doc.md#formal-plan)）；独立 CASE 的消费与校验；账本输出 `---HEAD---` 后附的当前提交信息和 git rev-list。

## Tests

test/gen-review-dashboard.test.ts 验证生成规则，并用临时参数记录器执行四种规划调用及通用 read/config 命令，检查普通和含空格安装路径的参数与输入；test/resolver-sections-contract.test.ts 核对同次展示和发布的文字接线；test/review-log-project-plan.test.ts 的定向命令用例验证实际筛选和报告字节。生成文字和模拟命令仅验证指令拼装与参数传递，模型遵循与业务效果由独立评测核验。
