# gen-plan-review-requirement-clarification

`scripts/resolvers/gen-plan-review-requirement-clarification.ts`

## Purpose

`{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}` 由 plan-review 使用：前提挑战发现需求需要重梳时，复用 /plan 的需求梳理、适用独立复核和 Spec Review，再返回原评审。Autoplan 通过 Plan Review 使用同一步骤，不另展开一次。借用期间仍使用父流程的准确 `PLAN_FILE`、唯一的 `PLAN_TEMP` 和最近一次严格读回的完整内容；不新建 Plan，不更换正式目标，不启动下一 Skill。

业务步骤按 [Plan Phases](../../plan-doc.md#4-phases) 执行；同一 Plan 的修订与字段格式沿 [Formal Plan](../../plan-doc.md#formal-plan)。本步骤只规定父流程怎样复用它们，不修改 /plan 独立运行的流程。

## Flow

```text
入口 → 父流程在前提挑战中判断问题定义或预期结果是否需要重梳，沿用最新 PLAN_TEMP
  无需重梳 → 继续原评审，不提议重梳
  需要重梳，单独运行 → 问一次是否重梳需求
    拒绝 → 继续原评审，本次不再问
    同意 → 读取完整 Plan Skill
  需要重梳，在 Autoplan 内 → 父流程决定采用后读取完整 Plan Skill，不另问一次；未解决的 User Challenge 保留原方向
    相应操作的授权仍按各自规则取得
  需要读取的正文加载失败 → 报告实际错误，用当前工作稿继续
  接纳候选前中止或取消 → 说明哪些内容未采用，不写候选；带同一 PLAN_TEMP 最近确认的快照回到父评审，保留已记决定审计和统计。工作稿没有新写入时沿用原稿
  读取成功 → Context Gathering → Requirement Clarification（取得需求陈述后立即做 Related Plan Discovery；相关 Plan 只作证据，沿用已答内容）
         → External Practices → Premise Challenge
         → 可选的 Independent Review
              有可用结果 → 使用实际证据和父流程适用的决定
              拒绝／不可用 → 说明没有新证据，保留原节点
         → Alternatives Generation → Plan Synthesis
         → Claude 按需读取外置写作分段；Codex 和 AGY 直接使用内联 Phase 5 → 用最新 Plan 和拟采用的修改组成完整候选 → Spec Review
              按 Plan Phase 5 的停止条件结束复核 → 保留尚未解决的顾虑，没有则不新增
              不可用 → 无可用轮次时说明候选未审；中途失败时保留实际意见，说明哪些版本经过复核
              候选决定前，至少一轮可用且五项数据齐全 → write plan 接收当前 PLAN_FILE、记录方案编号；缺数据略过
                   暂存或写入失败 → 报实际错误，保留已有输入和诊断，不自动重试，继续评审；仅清理失败 → 保留回执，另报清理错误，继续评审
         → 展示实际复核结果和完整候选，再由父流程处理接纳／修改／重来
              单独运行 → 按 /plan 的 Accept、Revise、Restart 处理候选；接纳只采用候选，不正式发布
              Autoplan → 自动决定或最终关口，不加中途业务确认
              修改 → 再展示候选，不重做规格复核；重来 → 回到 Phase 2，取得需求陈述后做 Phase 2.5
              接纳 → 把允许的字段和最新严格读回的 PLAN_TEMP 比较（基础字段整节删掉也算变化）
                   没有变化 → 沿用当前快照 → 继续原 Foundation Analysis
                   只有内容修改 → update-base → read-revision
                   有整节删除 → replace-base 一次写入基础正文和已接纳的新独立证据，无新证据则留原值 → read-revision → 仅顾虑确有变化时 update-base 写入顾虑并读回
                   每次写入和读回按以下方式处理：
                        严格读回成功 → 保留快照，清理本次输入；清理失败另报。所有修改处理完后回到原 Foundation Analysis 的中断处
                        写入或严格读回失败 → 保留工作稿和本次输入，停止依赖该版本的后续步骤
相关 Plan → 只作证据，不替换选中的 Plan
不属于本步骤的动作 → 交回父流程，不发布新 Plan，不启动其他 Skill；父流程不重复写重梳统计
```

## Execution and Ownership

Standalone 只提议一次；拒绝后用现有证据继续，不反复劝说。Autoplan 内的重梳提议、业务回答和候选决定沿父流程的自动决定、Taste 和 User Challenge 规则；涉及改变用户原方向或尚未确认的要求时，保留原方向，交给父流程处理。隐私和外部动作的授权仍按各公共合同执行，不由自动决定替代；是否运行独立复核按父流程的自动决定规则处理。

读取完整 Plan Skill：Claude 使用 `${PARAX_ROOT}/skills/plan/SKILL.md`，Codex 使用 `${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan/SKILL.md`，AGY 使用 `${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}/parax-plan/SKILL.md`。Claude 在 Phase 5 前读取完整的 plan-writing 分段，已经读过就沿用；Codex 和 AGY 直接使用 Skill 里内联的完整 Phase 5。自检只涉及实际借用的步骤，不因外置文件缺席重做内联步骤。沿用前提挑战已有答案，相关 Plan 不改变本轮目标，只在是否复用会影响方案时按父流程处理这个选择。按 Plan 各阶段的顺序和触发时机执行 Phase 1、Phase 2（取得需求陈述后立即做 Phase 2.5，再继续剩余澄清）、Phase 2.75、Phase 3、Independent Review、Phase 4、Phase 4.5，以及 Phase 5 的 Spec Review、完整候选展示和决定处理。独立复核的可选性、宿主差异和不可用出口沿 [Plan Independent Review](gen-plan-independent-review.md#purpose)。Spec Review 的检查、停止条件和不可用时的处理均按 [Plan Phase 5](../../plan-doc.md#phase-5-formal-plan) 执行。AGY 独立评审用 `ask_question` 询问一次是否重梳；Autoplan 沿用父级决定。

前言、Prior Decisions、Prior Learnings、正式发布、决定记录、经验、退出和交接由父流程统一处理，重梳时不再执行；不运行 Plan 的独立 `publish`，不新选 `PLAN_FILE`，不执行 Phase 6 的下一 Skill 启动。相关 Plan 只作证据。借用文档中任何超出这些权限的动作都交回父流程，不因读到了完整 Skill 就取得全部写入或启动权限。加载失败时，报告实际错误，用当前工作稿继续。接纳候选前中止或取消时，说明未采用的内容，不写候选，把同一 `PLAN_TEMP` 最近一次确认的快照交回父流程。保留 Autoplan 已记的决定审计和本次已记的统计；工作稿没有新写入时沿用原稿。写入或严格读回失败时，保留工作稿、本次输入和诊断，说明已成功的操作，停止依赖未确认版本的步骤，不宣称已回滚。

候选必须包含最新 Plan 的完整实际内容及拟采用修改，保留未涉及节点，不只拿几个修改字段冒充完整草稿。Standalone 的 Accept 仅接纳本次重梳内容；Revise 修改并重新展示完整候选，不额外做一次 Spec Review；Restart 回到 Phase 2，沿用仍适用的答案，取得需求陈述后按原顺序执行 Phase 2.5。正式发布仍由 Plan Review 收尾负责；Autoplan 的业务确认由其唯一最终关口接管，其他中间问题按 Autoplan 的决定规则处理。重梳完成后继续原 Plan Review 的剩余调查、范围判断和十一项检查，不把重梳复核当成 Plan Review 的 Outside Voice 或 Autoplan 的阶段双路复核，也不替代它们。

本步骤只修改下表允许的内容，都写进同一份工作稿：

| Content | Update authority |
|---|---|
| 十四个基础字段 | 本次实际采用的需求、约束和方案变更；用户接受删掉整节时，这一节不再保留 |
| `independentReviewEvidence` | 仅本次确有可用独立复核及其实际决定时更新；拒绝或不可用时保留原节点，说明本轮没有新证据，并标明现有证据来自此前的复核 |
| `reviewerConcerns` | 仅本次 Spec Review 实际结果及接受的意见处理；保留其他仍有效顾虑和 Autoplan 的 Decision Audit Trail。旧顾虑已解决时如实说明；不可用时不编造结论或清空旧内容 |

每个字段整体替换前先合并仍有效的原文。用 `update-base` 时只交有变化的字段，不给未变化字段、标题、`supersedes` 或 `restorePoint`；不改失败模式、任务、设计节点、评审报告或独立 CASE。复核意见要求修改这些不属于本步骤修改范围的内容时，保留实际顾虑并交回父流程处理，不计为本次已经修正。零问题不造顾虑；已有顾虑经真实复核得到解决时，可在同一语义正文如实说明。

只有内容修改时，把只含允许字段的 JSON 写到 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下专供本次更新的一份输入文件，交给原 CLI 解析并更新工作稿：

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
rm -f -- "$PLAN_BASE_UPDATE_INPUT" || printf 'Could not remove staged input: %s\n' "$PLAN_BASE_UPDATE_INPUT" >&2
```

有整节删除时，向 [Formal Plan](../../plan-doc.md#formal-plan) 的 `replace-base` 提供同一 `PLAN_TEMP` 和完整基础正文：沿用最近快照中的 `supersedes`、`restorePoint` 和未变字段，在十四个 `sections` 键中把删除的节设为 `null`。一次写入其他获准的基础字段修改和已接纳的新 `independentReviewEvidence`；没有新证据时沿用原值。替换并严格读回后，仅当 `reviewerConcerns` 确有变化时，用 `update-base` 单独写入该字段，再严格读回。

每次严格读回成功后保留完整快照，清理该次输入。仅清理失败时另报错误，沿用已确认的工作稿。没有字段变化则不写；实际复核仍按真实结果说明。

Spec Review 没有可用轮次时，说明本次候选未审；先有有效轮次、后来失败时，保留意见和剩余顾虑，说明实际审过哪个版本、当前候选是否已审。循环结束后、处理候选决定前，至少有一轮可用且五项数据齐全，才用 [Plan Spec Review Statistics](../../plan-doc.md#phase-5-formal-plan) 的 `parax-spec-review.ts write plan` 接口记录实际轮次、发现数、修正数、剩余数和质量分，传入本次准确的 `PLAN_FILE`，记录里保存方案编号；候选之后是否被接纳、父流程是否正式发布，都不影响这条记录，父流程也不再重复写。按实际有效轮次和不同问题计数，评分取最近一次给出的 1 至 10 的整数。缺数据就略过统计，不补派复核。暂存或写入失败时报告实际错误，保留已有输入和诊断，不自动重试；仅清理失败时保留写入回执，另报清理错误。两种情况都继续当前流程。这条记录只统计本次重梳复核，与 Plan Direction 的 `write plan-review` 统计及阶段 Outside Voice 记录分开。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Clarification not needed | 前提挑战未发现需求需要重梳 | 直接继续原 Plan Review | 不提议重梳，不加载 Plan Skill |
| Standalone declined | 不重复提议 | 原 Plan Review 继续 | Plan 和复核证据未因拒绝而改写 |
| Autoplan inline | 父流程接管业务决定，相应操作仍需取得的授权不变 | 父流程的自动决定、User Challenge 和唯一最终关口 | 不偷改用户方向，不增加中途业务确认 |
| Skill or Section unavailable | 不编造 Plan 步骤 | 只在实际需要读取的正文加载失败时说明错误，用当前工作稿继续；Codex 和 AGY 有完整内联正文就照常执行 | 未采用候选不写回 |
| Full clarification | 完整执行 /plan 的规划业务及复核 | 按 /plan 的阶段顺序执行梳理、适用 Independent Review、Spec Review 和候选决定 | 不跳过复核后伪称完成 |
| Independent review declined, unavailable or omitted | 保留原证据，不冒充本轮结果 | 沿当前许可、宿主及失败规则 | 不传 null 清空节点，不伪造新意见 |
| Independent review usable | 使用真实结果和决定 | 写入候选的证据字段 | 不当作父评审的外部复核记录 |
| Spec Review resolved or limited | 保留真实结果和剩余顾虑 | 按 [Plan Phase 5](../../plan-doc.md#phase-5-formal-plan) 的停止条件结束复核 | 只列尚未解决的顾虑 |
| Spec Review unavailable | 区分全无可用轮次与中途失败，保留已审版本的意见 | 全无可用轮次时保留原顾虑；中途失败时保留有效意见，说明已审版本、当前候选是否已审和仍未解决的顾虑；两种情况都继续处理候选决定 | 无虚构证据、质量分或统计 |
| Candidate decision | 只接受实际采用内容 | Standalone 的 Accept、Revise、Restart；Autoplan 的决定处理 | Revise 后重新展示完整候选，Restart 回到 Phase 2；不提前发布 |
| Unfinished or cancelled before adoption | 说明未采用的内容，不写候选 | 用同一工作稿最近确认的快照回到父评审中断处；没有新写入时沿用原稿 | Autoplan 已记的决定审计和本次已记的复核统计均保留 |
| Related Plan or unowned action | 相关 Plan 只作证据，不另选目标；仅在复用影响方案时按父规则处理，越界动作交回父流程 | 不替换目标，不执行独立发布或交接 | 正式 Plan、工作稿和产物归属不变 |
| No field changes | 不做空更新 | 保留工作稿，说明实际结果 | 不为制造变化改记录 |
| Accepted field changes | 只更新允许字段 | 合并有效原文、update-base、严格回读 | 其他节点及决定审计保留 |
| Accepted section removal | 删除的节设为 `null`，其他未变字段沿用原值 | 一次 `replace-base` 带入已接纳的新独立证据，无新证据则保留原值；严格读回后，仅顾虑有变化时单独更新并读回 | 下游使用最新快照，标题和其他节点保留 |
| Write or readback failure | 停止依赖未确认版本的步骤，不宣称回滚 | 保留工作稿和该次输入，说明实际错误和已成功的操作 | 每次严格读回成功才清理对应输入，清理失败另报，保留已确认版本 |
| Spec Review statistics | 有可用轮次且五项数据齐全才记录；缺值不补派 | 循环结束、候选决定前 `write plan`，传正式引用 `PLAN_FILE`，记录的 `plan` 存 `plan_key` | 无可用结果不写；父流程不重复写 |
| Statistics failure | 继续当前评审 | 暂存或写入失败时报实际错误，保留已有输入和诊断，不自动重试 | 仅清理失败时保留写入回执，另报清理错误 |

## Dependencies

[Plan](../../plan-doc.md#4-phases)、其 [Independent Review](gen-plan-independent-review.md#purpose) 和 Spec Review；[Plan Review](../../plan-review-doc.md#4-phases) 及 [Autoplan Inline Boundary](../../autoplan-doc.md#inline-review-boundary)；`bin/parax-plan.ts update-base / replace-base / read-revision`、`lib/artifacts/plan-artifact.ts` 的基础字段；`bin/parax-spec-review.ts write plan` 的统计输入。

## Tests

`test/gen-plan-review-requirement-clarification.test.ts` 检查借用顺序、候选与统计规则、字段权限，并执行生成的写回命令块，核对缺参、读回、失败保留输入与成功清理。`test/resolver-sections-contract.test.ts` 检查三家宿主的 Plan 路径和 Phase 5 读取方式；`test/plan-review-premise-gate.test.ts` 检查父流程中的占位和顺序；`test/touchfiles.test.ts` 检查生成器、Plan 主模板或写作分段单独改动时的选测结果。

获准运行付费测试时，`test/skill-e2e-dynamic-generators.test.ts` 检查无工具问答中的分支选择；`test/skill-e2e-plan-review-interruption-recovery.test.ts` 在真实夹具中检查接纳后的工作稿、严格读回和父流程恢复，以及拒绝后沿用原稿、继续分析已有代码的行为。
