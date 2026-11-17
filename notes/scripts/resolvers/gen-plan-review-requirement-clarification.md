# gen-plan-review-requirement-clarification

`scripts/resolvers/gen-plan-review-requirement-clarification.ts`

## Purpose

`{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}` 由 plan-review 使用：前提挑战发现需求需要重梳时，复用 /plan 的需求梳理、适用独立复核和 Spec Review，再返回原评审。Autoplan 通过 Plan Review 使用同一步骤，不另展开一次。借用期间仍使用父流程的准确 `PLAN_FILE`、唯一的 `PLAN_TEMP` 和最近一次严格读回的完整内容；不新建 Plan，不更换正式目标，不启动下一 Skill。

业务步骤按 [Plan Phases](../../plan-doc.md#4-phases) 执行；同一 Plan 的修订与字段格式沿 [Formal Plan](../../plan-doc.md#formal-plan)。本步骤只规定父流程怎样复用它们，不修改 /plan 独立运行的流程。

## Flow

```text
入口 → 父流程 Plan Review 和最新 PLAN_TEMP
  单独运行 → 问一次是否重梳需求
    拒绝 → 继续原评审，本次不再问
    同意 → 读取完整 Plan Skill 和它要求的 Section
  Autoplan 内 → 按父流程的决定规则；未解决的 User Challenge 保留原方向
    相应操作的授权仍按各自规则取得
  读取失败 → 说明本次无法重梳 → 用原 PLAN_TEMP 继续
  读取成功 → Context Gathering → Requirement Clarification（取得需求陈述后立即做 Related Plan Discovery，再继续剩余澄清）
         → External Practices → Premise Challenge
         → 可选的 Independent Review
              有可用结果 → 使用实际证据和父流程适用的决定
              拒绝／不可用／宿主不生成 → 说明没有新证据，保留原节点
         → Alternatives Generation → Plan Synthesis
         → 用最新 Plan 和拟采用的修改组成完整候选 → Spec Review
              解决 → 展示实际结果和完整候选
              问题重复／满三轮 → 保留实际剩余顾虑，不派第四轮
              不可用 → 说明候选未经复核，不编造结果或统计
              循环结束且至少一轮有可用结果 → write plan 记实际统计，注明准确 PLAN_FILE
                   统计失败 → 报告，保留输入和诊断，不自动重复追加，继续
         → 父流程处理候选的接纳／修改／重来
              单独运行 → 按 /plan 的 Accept、Revise、Restart 处理候选；接纳只采用候选，不正式发布
              Autoplan → 自动决定或最终关口，不加中途业务确认
              修改／重来 → 回到对应的 Plan 步骤，不发布
              接纳前中止或取消 → 保留 PLAN_TEMP，说明哪些内容尚未采用
              接纳 → 把允许的字段和最新严格读回的 PLAN_TEMP 比较（基础字段整节删掉也算变化）
                   没有变化 → 保留原稿 → 继续原 Foundation Analysis
                   只有内容修改 → update-base → read-revision
                   有基础字段整节删掉 → replace-base 写完整基础正文；独立复核证据和复核顾虑的修改仍用 update-base → read-revision
                        成功 → 保留最新快照，继续原 Foundation Analysis
                        失败 → 停止，保留草稿和输入供诊断
相关 Plan → 只作证据，不替换选中的 Plan
不属于本步骤的动作 → 交回父流程，不发布新 Plan，不启动其他 Skill；父流程不重复写重梳统计
```

## Execution and Ownership

Standalone 只提议一次；拒绝后用现有证据继续，不反复劝说。Autoplan 内的重梳提议、业务回答和候选决定沿父流程的自动决定、Taste 和 User Challenge 规则；改变用户原方向或尚未确认的要求不能借重梳自动变成已接受内容。隐私和外部动作的授权仍按各公共合同执行，不由自动决定替代；是否运行独立复核按父流程的自动决定规则处理。

读取完整 `${PARAX_ROOT}/skills/plan/SKILL.md`；Claude 在 Phase 5 前读取完整的 plan-writing 分段，Codex 使用 Skill 里已经内联的完整正文。按 Plan 各阶段的顺序和触发时机执行 Phase 1、Phase 2（取得需求陈述后立即做 Phase 2.5，再继续剩余澄清）、Phase 2.75、Phase 3、Independent Review、Phase 4、Phase 4.5，以及 Phase 5 的 Spec Review、完整候选展示和决定处理。独立复核的可选性、宿主差异和不可用出口沿 [Plan Independent Review](gen-plan-independent-review.md#purpose)。Spec Review 的五项检查、最多三轮、重复问题停点和不可用处理均按 Plan 执行。

前言、Prior Decisions、Prior Learnings、正式发布、决定记录、经验、退出和交接由父流程统一处理，重梳时不再执行；不运行 Plan 的独立 `publish`，不新选 `PLAN_FILE`，不执行 Phase 6 的下一 Skill 启动。相关 Plan 只作证据。借用文档中任何超出这些权限的动作都交回父流程，不因读到了完整 Skill 就取得全部写入或启动权限。加载失败，或业务未完成、取消且尚未采用候选时，说明实际限制和未写回内容，用原工作稿继续；不得编造确认结果。更新或严格回读失败则停止父流程，保留实际文件和诊断，不假称已回滚。

候选必须包含最新 Plan 的完整实际内容及拟采用修改，保留未涉及节点，不只拿几个修改字段冒充完整草稿。Standalone 沿 Plan 的 Accept、Revise、Restart 处理候选，明确 Accept 仅接纳本次重梳内容，正式发布仍由 Plan Review 收尾负责；Autoplan 的业务确认由其唯一最终关口接管，其他中间问题按 Autoplan 的决定规则处理。重梳完成后继续原 Plan Review 的剩余调查、范围判断和十一项检查，不把重梳复核当成 Plan Review 的 Outside Voice 或 Autoplan 的阶段双路复核，也不替代它们。

本步骤只修改下表允许的内容，都写进同一份工作稿：

| Content | Update authority |
|---|---|
| 十四个基础字段 | 本次实际采用的需求、约束和方案变更；用户接受删掉整节时，这一节不再保留 |
| `independentReviewEvidence` | 仅本次确有可用独立复核及其实际决定时更新；拒绝、不可用或宿主不生成时保留原节点，明确旧内容不是本轮结果 |
| `reviewerConcerns` | 仅本次 Spec Review 实际结果及接受的意见处理；保留其他仍有效顾虑和 Autoplan 的 Decision Audit Trail。确实解决的旧顾虑不能继续冒充未解决；不可用时不编造结论或清空旧内容 |

每个字段整体替换前先合并仍有效的原文。用 `update-base` 时只交有变化的字段，不给未变化字段、标题、`supersedes` 或 `restorePoint`；不改失败模式、任务、设计节点、评审报告或独立 CASE。复核意见要求修改这些不属于本步骤修改范围的内容时，保留实际顾虑并交回父流程处理，不计为本次已经修正。零问题不造顾虑；已有顾虑经真实复核得到解决时，可在同一语义正文如实说明。

只有内容修改时，把只含允许字段的 JSON 写到 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下专供本次更新的一份输入文件，读回后执行下面的命令：

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
```

有基础字段被整节删掉时，改用 [Formal Plan](../../plan-doc.md#formal-plan) 的 `replace-base` 写入完整基础正文：没涉及的字段和元数据照最近一次严格读回的原文原样写回，被删掉的字段为空；带着原值写回不等于取得了修改它们的权限；独立复核证据和复核顾虑的修改仍按上面的 `update-base` 写入；之后同样执行 `read-revision`。

成功后清理本次已用完的输入文件，保留严格读回的最新快照，确认写入的字段与采用内容一致、被删掉的节已经不在、其余内容未被覆盖、工作稿路径未换。没有字段变化则不写；实际复核仍按真实结果说明。

本次重梳的 Spec Review 循环结束、且至少有一轮可用结果时，马上用 [Plan Spec Review Statistics](../../plan-doc.md#phase-5-formal-plan) 的 `parax-spec-review.ts write plan` 接口记录实际轮次、发现数、修正数、剩余数和质量分，在记录里注明本次使用的准确 `PLAN_FILE`；候选之后是否被接纳、父流程是否正式发布，都不影响这条记录，父流程也不再重复写。没有可用结果时不写，不编造。统计失败只报告：保留输入和诊断，说明保存结果未确认，不自动重复追加，继续当前流程。这份统计只代表这次实际执行的重梳复核，不冒充父流程随后全部修改的最终复核；与 Plan Direction 的 `write plan-review` 统计及阶段 Outside Voice 记录分开，不混算。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Standalone declined | 不重复提议 | 原 Plan Review 继续 | Plan 和复核证据未因拒绝而改写 |
| Autoplan inline | 父流程接管业务决定，相应操作仍需取得的授权不变 | 父流程的自动决定、User Challenge 和唯一最终关口 | 不偷改用户方向，不增加中途业务确认 |
| Skill or Section unavailable | 不编造 Plan 步骤 | 说明限制，用原工作稿继续 | 未采用候选不写回 |
| Full clarification | 完整执行 /plan 的规划业务及复核 | 按 /plan 的阶段顺序执行梳理、适用 Independent Review、Spec Review 和候选决定 | 不跳过复核后伪称完成 |
| Independent review declined, unavailable or omitted | 保留原证据，不当作本轮结果 | 沿当前许可、宿主及失败规则 | 不传 null 清空节点，不伪造新意见 |
| Independent review usable | 使用真实结果和决定 | 写入候选的证据字段 | 不当作父评审的外部复核记录 |
| Spec Review resolved or limited | 保留真实结果和剩余顾虑 | 沿三轮上限及重复问题停点 | 零问题不造顾虑，不派第四轮 |
| Spec Review unavailable | 明确候选未经本次草稿复核 | 照常做候选决定，保留原顾虑 | 无虚构证据、质量分或统计 |
| Candidate decision | 只接受实际采用内容 | Standalone 的 Accept、Revise、Restart；Autoplan 的决定处理 | 修改或重新梳理返回原步骤；不提前发布 |
| Unfinished or cancelled before adoption | 说明未写回内容 | 保留原工作稿，交回父流程 | 不宣称重梳完成；已经记下的实际复核统计照常保留 |
| Related Plan or unowned action | 只读证据，越界动作交回父流程 | 不替换目标，不执行独立发布或交接 | 正式 Plan、工作稿和产物归属不变 |
| No field changes | 不做空更新 | 保留工作稿，说明实际结果 | 不为制造变化改记录 |
| Accepted field changes | 只更新允许字段 | 合并有效原文、update-base、严格回读 | 其他节点及决定审计保留 |
| Accepted section removal | 用户接受删掉的基础字段整节不再保留 | replace-base 写完整基础正文，独立复核证据和复核顾虑仍用 update-base，严格回读 | 下游读到的 Plan 与接受的候选一致，其他节点保留 |
| Update or readback failure | 停止，不假称回滚 | 保留工作稿和输入 | 报告准确失败步骤及真实写入结果 |
| Spec Review statistics | 循环结束且至少一轮有可用结果就记录实际统计，不等候选接纳或正式发布 | write plan，记录里注明准确 PLAN_FILE | 无可用结果不写；父流程不重复写 |
| Statistics failure | 不扩大成业务失败或回滚 | 报告错误，保留输入和诊断，不自动重复追加，继续当前流程 | 不伪造统计成功 |

## Dependencies

[Plan](../../plan-doc.md#4-phases)、其 [Independent Review](gen-plan-independent-review.md#purpose) 和 Spec Review；[Plan Review](../../plan-review-doc.md#4-phases) 及 [Autoplan Inline Boundary](../../autoplan-doc.md#inline-review-boundary)；`bin/parax-plan.ts update-base / replace-base / read-revision`、`lib/plan-artifact.ts` 的基础字段；`bin/parax-spec-review.ts write plan` 的统计输入。

## Tests

沿 `test/gen-plan-review-requirement-clarification.test.ts` 和调用方的定向测试，检查完整步骤顺序、许可和宿主分支、同一 Plan、候选决定、两类复核字段权限、原节点与决定审计保留、整节删除的写回、更新失败、复核结束时的真实统计及失败出口。真实模型是否执行这些步骤用获准的定向付费场景验证；不把文字断言、占位展开或命令存在当成完整执行证据。
