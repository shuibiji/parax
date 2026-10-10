# gen-plan-review-requirement-clarification

`scripts/resolvers/gen-plan-review-requirement-clarification.ts`

## Purpose

`{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}` 由 plan-review 使用：前提挑战发现需求需要重梳时，复用 /plan 已有的需求梳理、适用独立复核和 Spec Review，再返回原评审。Autoplan 通过 Plan Review 使用同一步骤，不另展开一次。借用期间仍使用父流程的准确 `PLAN_FILE`、唯一 `PLAN_TEMP` 和最新严格快照；不新建 Plan，不更换正式目标，不启动下一 Skill。

业务步骤按 [Plan Phases](../../plan-doc.md#4-phases) 执行；同一 Plan 的修订与字段格式沿 [Formal Plan](../../plan-doc.md#formal-plan)。本步骤只规定父流程怎样复用它们，不修改 /plan 独立运行的流程，不新增生成器、占位、模式、命令、字段或返回协议。

## Flow

```text
Entry → parent Plan Review and latest PLAN_TEMP
  Standalone → ask once whether to reshape requirements
    declined → continue original review; do not ask again in this run
    accepted → load complete Plan Skill and its required Section
  Autoplan inline → parent decision rules; retain original direction for unresolved User Challenges
    public permissions still follow their owning rules
  Load failure → explain unavailable clarification → continue from unchanged PLAN_TEMP
  Loaded → Context Gathering → Requirement Clarification → Related Plan Discovery
         → External Practices → Premise Challenge
         → existing optional Independent Review
              usable result → consume actual evidence and the parent's applicable decision
              declined / unavailable / host omission → state no new evidence; preserve the existing node
         → Alternatives Generation → Plan Synthesis
         → complete candidate from latest Plan and proposed changes → existing Spec Review
              resolved → present actual result and complete candidate
              repeated issues / three-round limit → retain actual remaining concerns; no fourth round
              unavailable → disclose unreviewed candidate; no invented result or metrics
         → parent handles candidate acceptance / revision / restart
              Standalone → existing Plan choices; acceptance adopts the candidate, not formal publication
              Autoplan → automatic decisions or final gate; no extra mid-run business confirmation
              revision / restart → return to the corresponding Plan step; do not publish
              unfinished / cancelled before adoption → keep PLAN_TEMP, state unadopted work
              adopted → compare permitted non-empty fields against latest strict PLAN_TEMP
                   no changes → keep existing draft → continue original Foundation Analysis
                   changes → existing update-base → read-revision
                        success → retain latest snapshot; continue original Foundation Analysis
                        failure → stop; retain draft and input for diagnosis
Related Plan → evidence only; never replace the selected Plan
Unowned action → return to parent; never publish a new Plan or launch another Skill
After parent publishes and reads the same formal Plan:
  adopted clarification has usable Spec Review → existing write plan with its own readback
    statistics failure → report; preserve published Plan and continue
  no usable result / no adopted candidate / no formal publication → no clarification statistics
```

## Execution and Ownership

Standalone 只提议一次；拒绝后用现有证据继续，不反复劝说。Autoplan 内的重梳提议、业务回答和候选决定沿父流程已有的自动决定、Taste 和 User Challenge 规则；改变用户原方向或尚未确认的要求不能借重梳自动变成已接受内容。隐私、外部动作和独立复核许可仍按各公共合同执行，不由自动决定替代授权。

读取完整 `${PARAX_ROOT}/skills/plan/SKILL.md`，并在 Phase 5 前读取它要求的完整 plan-writing Section。按原顺序执行 Phase 1、Phase 2、Phase 2.5、Phase 2.75、Phase 3、已有 Independent Review、Phase 4、Phase 4.5，以及 Phase 5 的 Spec Review、完整候选展示和决定处理。独立复核的可选性、宿主差异和不可用出口沿 [Plan Independent Review](gen-plan-independent-review.md)；不改成必跑第二份意见，也不新增复核轮次。Spec Review 的五项检查、最多三轮、重复问题停点和不可用处理直接沿 Plan，不另定一套标准。

父流程接管重复前言、Prior Decisions、Prior Learnings、正式发布、决定记录、经验、退出和交接；不运行 Plan 的独立 `publish`，不新选 `PLAN_FILE`，不执行 Phase 6 的下一 Skill 启动。相关 Plan 只作证据。借用文档中任何超出这些权限的动作都交回父流程，不因读到了完整 Skill 就取得全部写入或启动权限。加载失败，或业务未完成、取消且尚未采用候选时，说明实际限制和未写回内容，用原工作稿继续；不得编造确认结果。更新或严格回读失败则停止父流程，保留实际文件和诊断，不假称已回滚。

候选必须包含最新 Plan 的完整实际内容及拟采用修改，保留未涉及节点，不只拿几个修改字段冒充完整草稿。Standalone 沿 Plan 的 Accept、Revise、Restart 处理候选，明确 Accept 仅接纳本次重梳内容，正式发布仍由 Plan Review 收尾负责；Autoplan 的业务确认由其唯一最终关口接管，其他中间问题按既有决定规则处理。重梳完成后继续原 Plan Review 的剩余调查、范围判断和十一项检查，不把重梳复核当成 Plan Review 的 Outside Voice 或 Autoplan 的阶段双路复核，也不替代它们。

只用既有 `PlanBaseUpdate` 更新同一工作稿：

| Content | Update authority |
|---|---|
| 十四个基础字段 | 本次实际采用的需求、约束和方案变更；只交变化后的非空完整字段 |
| `independentReviewEvidence` | 仅本次确有可用独立复核及其实际决定时更新；拒绝、不可用或宿主不生成时保留原节点，明确旧内容不是本轮结果 |
| `reviewerConcerns` | 仅本次 Spec Review 实际结果及接受的意见处理；保留其他仍有效顾虑和 Autoplan 的 Decision Audit Trail。确实解决的旧顾虑不能继续冒充未解决；不可用时不编造结论或清空旧内容 |

每个字段整体替换前先合并仍有效的原文。不给 `null`、未变化字段、标题、`supersedes` 或 `restorePoint`；不改失败模式、任务、设计节点、评审报告或独立 CASE。复核意见要求修改这些未获授权的节点时，保留实际顾虑并交回父流程处理，不计为本次已经修正。零问题不造顾虑；已有顾虑经真实复核得到解决时，可在同一语义正文如实说明，不为清空节点新增写入方式。

有变化时，把封闭 JSON 写到 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下唯一受管输入，读回后执行既有命令：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" < "$PLAN_BASE_UPDATE_INPUT" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
```

成功后清理已消费输入，保留严格读回的最新快照，确认提供的字段与采用内容一致、其余内容未被覆盖、工作稿路径未换。没有字段变化则不写；实际复核仍按真实结果说明。

父流程保留本次采用的重梳所产生的真实 Spec Review 轮次、发现数、修正数、剩余数和质量分。只有父流程成功发布并严格回读同一正式 Plan 后，才沿 [Plan Spec Review Statistics](../../plan-doc.md#phase-5-formal-plan) 的已有 `parax-spec-review.ts write plan` 接口记录，绑定准确 `PLAN_FILE`。没有可用结果、候选未采用、取消或没有正式发布时不写；统计失败按 Plan 的 best-effort 规则报告并继续，不否定已发布 Plan。这份统计只代表实际执行的重梳复核，不冒充父流程随后全部修改的最终复核；与 Plan Direction 的 `write plan-review` 统计及阶段 Outside Voice 记录分开，不混算或新增日志格式。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Standalone declined | 不重复提议 | 原 Plan Review 继续 | Plan 和复核证据未因拒绝而改写 |
| Autoplan inline | 父流程接管业务决定，不接管公共授权 | 既有自动决定、User Challenge 和唯一最终关口 | 不偷改用户方向，不增加中途业务确认 |
| Skill or Section unavailable | 不编造 Plan 步骤 | 说明限制，用原工作稿继续 | 未采用候选不写回 |
| Full clarification | 完整执行已有规划业务及复核 | 依原顺序执行梳理、适用 Independent Review、Spec Review 和候选决定 | 不跳过复核后伪称完成，也不新增一轮协议 |
| Independent review declined, unavailable or omitted | 保留原证据，不当作本轮结果 | 沿现有许可、宿主及失败规则 | 不传 null 清空节点，不伪造新意见 |
| Independent review usable | 使用真实结果和决定 | 写入候选的既有证据字段 | 不当作父评审的外部复核记录 |
| Spec Review resolved or limited | 保留真实结果和剩余顾虑 | 沿既有三轮上限及重复问题停点 | 零问题不造顾虑，不派第四轮 |
| Spec Review unavailable | 明确候选未经本次草稿复核 | 继续既有候选决定，保留原顾虑 | 无虚构证据、质量分或统计 |
| Candidate decision | 只接受实际采用内容 | Standalone 的 Accept、Revise、Restart；Autoplan 的既有决定处理 | 修改或重新梳理返回原步骤；不提前发布 |
| Unfinished or cancelled before adoption | 说明未写回内容 | 保留原工作稿，交回父流程 | 不宣称重梳完成，不记录未采用结果的统计 |
| Related Plan or unowned action | 只读证据，越界动作交回父流程 | 不替换目标，不执行独立发布或交接 | 正式 Plan、工作稿和产物归属不变 |
| No field changes | 不做空更新 | 保留工作稿，说明实际结果 | 不为制造变化改记录 |
| Accepted field changes | 只更新允许字段 | 合并有效原文、update-base、严格回读 | 其他节点及决定审计保留 |
| Update or readback failure | 停止，不假称回滚 | 保留工作稿和输入 | 报告准确失败步骤及真实写入结果 |
| Parent publication and statistics | 成功发布后才记录采用结果的真实统计 | 既有 write plan 及严格读回 | 目标为同一正式 Plan；无结果、未采用或未发布不写 |
| Statistics failure | 不扩大成业务失败或回滚 | 报告错误，保留已发布 Plan，继续父流程 | 不伪造统计成功 |

## Dependencies

[Plan](../../plan-doc.md#4-phases)、其已有 [Independent Review](gen-plan-independent-review.md) 和 Spec Review；[Plan Review](../../plan-review-doc.md#4-phases) 及 [Autoplan Inline Boundary](../../autoplan-doc.md#inline-review-boundary)；`bin/parax-plan.ts update-base / read-revision`、`lib/plan-artifact.ts` 的现有基础字段；`bin/parax-spec-review.ts write plan` 的现有统计输入。调用方仍使用原占位，不另注册一套借用或发布入口。

## Tests

沿 `test/gen-plan-review-requirement-clarification.test.ts` 和调用方现有定向测试，检查完整步骤顺序、许可和宿主分支、同一 Plan、候选决定、两类复核字段权限、原节点与决定审计保留、更新失败、发布后真实统计及失败出口。真实模型是否执行这些步骤用获准的定向付费场景验证；不把文字断言、占位展开或命令存在当成完整执行证据。
