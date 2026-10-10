# Plan Case Review Contract

## Scope

`/plan-case-review` 从正式 Plan 出发，用具体行为用例检查需求是否明确、完整和一致。主审自己完成讨论、修改、结构检查、覆盖检查、反证和既有独立复核，不把这些工作留给可选的 `/case-review`。公开入口只保留新名称。

同一 Plan 只维护一份独立 `CASE.md`。主审把用户确认的需求变化、真实实施任务和评审结果写回同一 Plan，并发布本阶段独立任务文件。完整 BDD 不放进 Plan；Plan 不保留 `## PARAX CASE REPORT`，也不把它改成路径占位节。Case 的评审结果和产物链接进入统一 `## PARAX REVIEW REPORT`。

本 Skill 使用规划评审已有的确认、修订、任务发布和公共收尾机制，调用顺序由本合同的 Flow 和 Shared Building Blocks 明确规定。阶段名称、消费者名单和统一报告行按本 Skill 接入已有机制；不另造发布命令、任务 reader、快照字段、账本输入协议、生成器、占位或状态系统。公共机制的具体规则只由对应合同定义。

本 Skill 不实现应用、不执行应用测试、不生成或批准图片，不改变后续开发、评审或发布的业务门槛。CASE 保存基于已确认需求、采用 BDD 方法表达的产品／业务行为用例，用于明确业务规则、正常与异常行为及预期结果，作为后续实现和验收的依据。这些用例可以进一步转为自动化验收测试；产出或评审通过用例，不代表已经完成测试实现，也不代表测试执行通过。手动推荐顺序见 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)：用户选做 Case 时放在工程评审前，工程评审不是本 Skill 的前置。

## Invocation Modes

独立调用时执行本文的选择、唯一业务修订、逐项决定、最终确认及正式发布。作为 Autoplan 的固定 Case 阶段时，按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 消费共用最新工作稿、前序实际结果和保留任务输入，完整执行本文行为主审、反证及同一独立复核；中间业务决定由编排分类。完整 CASE 保持本轮受管候选，并将准确候选路径和本阶段任务输入交给工程及编排；不在阶段末覆盖正式 CASE、发布 Plan／任务、写最终主审记录、推荐下一个 Skill 或执行退出。正式保存与最终关口归 Autoplan；没有合法候选不能拿旧正式 CASE 继续依赖它的工程。

## Contract Relations

| Subject | Owner | Consumption |
|---|---|---|
| Plan 路径、容器和修订 | [Formal Plan](plan-doc.md#formal-plan) | 使用准确路径、完整快照及已有修订链 |
| Plan 基础字段 | [Plan Sections](scripts/resolvers/gen-plan-sections.md) | 只合入用户确认的实际变化 |
| 需求失败模式 | [Failure Modes](plan-review-doc.md#failure-modes) | 使用解析结果，不复制或改写原表 |
| 工程失败模式 | [Engineering Failure Modes](plan-eng-review-doc.md#eng-failure-modes) | 仅已存在时参考，区分当前风险和目标行为；不要求先运行工程评审 |
| 批准图片 | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 读取准确记录和可取得的图片证据 |
| 任务字段、阶段文件和聚合 | [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 使用同一语义输入、发布、读取和聚合机制 |
| Plan 内任务格式 | [Implementation Tasks Format](plan-doc.md#implementation-tasks-format) | 由现有 writer 生成 |
| 评审记录与报告 | [Review Log](scripts/resolvers/gen-parax-review-log.md)、[Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 主审进入规划评审分支，不使用发布准入分支代替 |
| 可选独立复审 | [Case Review](case-review-doc.md) | 只评审或获准修正同一 CASE，不代替主审 |
| BDD 交接 | Implement；[Plan Eng Review](plan-eng-review-doc.md#test-plan-artifact) | Implement 使用行为约定；工程仅在 CASE 存在且适用时参考，不把 BDD 当测试或 QA 清单 |

## Shared Building Blocks

公共骨架与调用时机对照 [Plan](plan-doc.md)、[Plan Review](plan-review-doc.md)、[Plan Eng Review](plan-eng-review-doc.md) 和 [Plan Design Review](plan-deisgn-review-doc.md)，并核对四个可选设计流程的产物与权限边界；具体对应见 [Shared Alignment](#shared-alignment)，不以 PDR 作为唯一参照。公共工具的输入、输出、宿主、提问与失败分支直接引用各自合同；现有代码或生成模板不代替这些约定，也不因现有实现的位置不同而改变合同。

下表规定本 Skill 实际调用什么、何时调用以及如何消费结果。流程图和分支表中的公共节点包含所链接合同的全部适用分支，不复制一套工具内部规则。所有调用使用 `plan-case-review` 身份，不借用 PDR 的身份、评分或字段。

| Existing mechanism | Input / context | Call site | Consumed output |
|---|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | tier 2 / plan-case-review | 入口 | 同一公共环境和规则 |
| [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 当前待决定事项 | 每个 finding、TODO 和最终确认 | 真实回答、等待及公共失败出口；经前言展开，不重复生成 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 当前会话与实际结果 | 前言规定的恢复或结束位置 | 上下文与真实完成状态，不另加恢复记录或门禁 |
| [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) | 当前仓库 / plan-case-review | 前言之后、项目决定之前 | PLATFORM 与 BASE_BRANCH，用于本轮仓库调查 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 选择 Plan 前 | 适用的长期决定 |
| [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) | required / plan-case-review | 项目决定之后 | 准确 PLAN_FILE、完整 PLAN_SNAPSHOT 和真实选择结果 |
| [Benefits From](scripts/resolvers/gen-benefits-from.md) | 仅选择返回 NO_PLAN | Plan 选择的缺失分支 | 用户选择及实际返回的准确 Plan，不重新扫描 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | read | 修订准备成功后的系统审查 | 与本 Plan 相关的 open 项，当前不写 |
| [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) | 当前仓库 | 系统审查的代码调查之前 | 可用性、新鲜度及据此取得的生产入口、调用者和直接依赖证据 |
| `parax-review-log.ts read` / [Dashboard history rules](scripts/resolvers/gen-review-dashboard.md) | 当前准确 PLAN_FILE 的相关历史 | 系统审查 | 严格读取的历史证据及实际限制；不提前生成报告，不增加是否继续的确认 |
| [Sections](scripts/resolvers/gen-sections.md) | SECTION_INDEX:plan-case-review / SECTION:review-sections | 来源与 CASE 候选准备完成后、核心检查前 | Claude 读取完整生成分段；其他宿主执行同一内联正文 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | plan-case-review 的通用评审分支 | Review Section 开头、经验之前 | 不以报告代替真实交互与检查 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务关键词 / plan-case-review | 反捷径规则之后、第一项用例检查之前 | 经核实的约束、检查或动作，不在入口提前读取 |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) | plan-case-review / 实际遗漏疑点 | 主审检查及其发现处理之后、独立复核之前 | 来源、隐私决定和实际可用性，不另写搜索规则 |
| [Case Independent Review](scripts/resolvers/gen-plan-case-adversarial-review.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 最新完整 Plan 修订、同一 CASE 候选 / plan-case-review | 反证之后、最终确认之前 | 真实意见、来源和既有降级结果，不额外增加轮次 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | emit / publish，均为 plan-case-review | 最终确认后暂存；正式 Plan 发布并读回后发布阶段文件 | 同一语义输入；按 PDR 分支严格读回比对实际任务 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | add / 已确认提案 | Plan 与阶段任务发布、读回成功后 | 实际新增结果；Skip 和 Build 不重复写 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | plan-case-review / 本轮实际计数 | 完成摘要之后 | 通用 write 的真实记录；有效外部意见沿用既有字段 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 用户确认且适合长期保留的决定 | Review Log 后 | 实际保存结果；失败沿用 PDR 的报告后继续规则 |
| [Dashboard](scripts/resolvers/gen-review-dashboard.md) | plan-case-review / PLAN_FILE | 长期决定处理后 | 同一次 render-report 的完整 REVIEW_OUTPUT，原样展示 dashboard |
| [Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 同一 REVIEW_OUTPUT.reportPath | Dashboard 展示后 | 已发布并严格读回的统一 Plan 报告 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | plan-case-review / 本轮实际经验 | 报告发布读回后、交接前 | 达到公共门槛才写；没有则不凑记录 |
| [Exit Check](scripts/resolvers/gen-exit-plan-mode-gate.md) | 本轮 Plan、日志与报告 | 交接和 Section self-check 后 | 既有退出自查，不另建执行层门禁 |
| [Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 当前模板、manifest 和既有宿主配置 | 构建与宿主生成 | 同一模板源的正式文档、工具与路径改写及宿主元数据 |

阶段名称、消费者名单和统一报告行只在已有机制中登记。Case 的独立复核保留自己的既定职责；PDR 的 UI gate、设计系统专用检查、评分、图片生成和七项视觉检查不转成 Case 的公共步骤。

## Entry and Tools

主模板的 `name` 为 `plan-case-review`，`preamble-tier` 为 `2`，只展开一次 `{{PREAMBLE}}`。`description` 和 `when_to_use` 用英文说明：评审正式 Plan 的行为要求、维护独立 CASE、写回确认后的需求与任务；不是应用实现、应用测试或可选复审入口。frontmatter 和元数据格式由公共构建合同拥有。

沿用 PDR 的 Bash、Read、Glob、Grep、Write、Agent、AskUserQuestion 工具集合，并为 Case 的既有反证职责声明 WebSearch。Write 用于语义输入和受管候选，正式 Plan 与固定产物通过约定的 writer 保存；不增加直接 Edit 正式 Plan 的入口。Agent 只用于公共 Case 复核协议定义的只读独立意见，不派发应用实施；宿主工具改写和不可用分支由公共合同处理。

## Flow

```text
Invocation mode
  ├─ Autoplan inline → latest shared PLAN_TEMP + retained current phase inputs → full Case review → exact CASE candidate and phase input → Engineering / Autoplan
  └─ Standalone → follow the standalone flow below
Standalone:
Build-time: templates and manifest → shared build / host generation / freshness checks
  ├─ Claude → generated main document and complete Section with its read pointer
  ├─ Codex → the same Section inlined and shared host metadata
  └─ Invalid inputs or stale generated output → shared build / check failure
Runtime entry → Preamble → Base Branch Detect → Prior Decisions → exact Plan selection (required)
  ├─ NO_PLAN → Benefits From
  │    ├─ Accept and receive a formal Plan → retain and strictly read that exact Plan
  │    └─ Decline / cancel / no formal result → stop
  ├─ Wrong target → shared selection / waiting branch; no guessed replacement
  ├─ Invalid Plan or ownership / read failure → report and stop
  └─ Exact complete Plan snapshot → prepare this review's PLAN_TEMP → strict readback
       ├─ Preparation or readback failure → stop; published Plan unchanged
       └─ System audit: TODO read → CodeGraph Probe → repository evidence and review history
            ├─ Code evidence unavailable or stale → shared probe handling; state evidence limits
            ├─ Required source or review-record error → stop; error is not absence
            └─ Review history → use relevant records as evidence; state absence or staleness without an extra continue decision
Read upstream Plan fields, failure modes, tasks, design constraints and approved images
  ├─ Exact phase-task path → existing task-file reader
  ├─ Cross-phase tasks needed in standalone → SOURCE_PLAN_TEMP → aggregate-staged → read source view
  │    └─ Preserve the working snapshot; clean only the source view after successful consumption
  ├─ Optional source absent, including Engineering results → do not invent it or require that review first
  ├─ Approved mockup references conflict with confirmed scope → owning PDR reference update; reread the same Plan before dependent publication
  ├─ Image unavailable → retain confirmed semantics; state the unverified visual scope
  └─ Wrong ownership or required-source read failure → report and stop
Prepare the CASE candidate bound to the same formal Plan
  ├─ Wrong existing reference or unreadable CASE → report and stop; do not select another file
  ├─ Existing readable CASE → preserve valid content and user edits
  │    ├─ Confirmed removed or changed behavior → revise affected scenarios and visual markers; retain still-valid content
  │    └─ Malformed or outdated content → review actual errors; not an absent CASE
  ├─ Both CASE and its reference absent → draft from confirmed requirements
  └─ No applicable behavior → explain and stop publication; no placeholder or completion record
Load Review Section → Anti Shortcut → Prior Learnings → complete case checks
  ├─ Learning read failure → shared stop; do not treat as empty history
  ├─ Confirmed requirements need no new decision → express them accurately in CASE
  ├─ Zero findings → show actual scope and evidence; do not invent issues
  └─ Each real finding → one user decision
       ├─ Apply / keep → merge actual changes into CASE and permitted Plan fields → read and recheck
       ├─ Defer → retain open decision; do not invent Then or claim complete coverage
       ├─ Other-owner change → report evidence and owner; do not modify that artifact
       ├─ Outside-Plan work → separate existing Add / Skip / Build decision
       │    ├─ Add → retain for later TODO publication
       │    ├─ Skip → no task or TODO write
       │    └─ Build → update this Plan and recheck; include actual implementation work
       └─ No answer or question failure → shared waiting / failure branch; no assumed approval
Counter Evidence → Case Independent Review → verify each returned finding
  ├─ Unavailable / single-source / two-source result → existing protocol and actual limitations
  └─ Accepted new finding → same decision / update / recheck; no extra review round
Show complete CASE, Plan changes, phase tasks and remaining issues → final decision
  ├─ Revise → return to affected checks
  ├─ Cancel → no formal publication
  └─ Accept current result, including stated concerns → validate and save CASE → read and recheck
       → stage only this review's implementation tasks; use zero-task input if none
       → read complete Plan revision → publish the same formal Plan → strict readback
       → publish phase tasks → strict read and compare → write accepted TODOs
       → completion summary → Review Log → Capture Decisions
       → one render-report → display Dashboard → publish shared Plan report → strict readback
       → Capture Learnings → exact-path handoff and Engineering recommendation → Section self-check → Exit Check
Handoff: skip_eng_review=true → no Engineering recommendation; otherwise → recommend, never auto-run
Earlier Engineering plus newly confirmed behavior/scope changes → warn that its conclusions and QA checklist may be outdated
Shared-node branches → the linked public Flow / Branches, with no local replacement policy
Decision-log failure → report the error and continue Dashboard / report / learning / handoff
Other publication or readback failure → owning failure rule; preserve real successful results
Section or exit check incomplete → finish the missing work; no false completion
```

本图与下表定义本 Skill 的业务分支与构建消费边界；构建分支不是每次运行 Skill 都执行的步骤。公共节点展开到 Shared Building Blocks 所列合同；公共提问、宿主、取证和保存失败分支不在本 Skill 重定义。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Autoplan inline | 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾 | 共用 Autoplan 的准确 Plan、最新工作稿和最终关口 | 读本轮最新来源，不提前发布 CASE，不以历史任务或旧正式 CASE 代替当前输入 |
| Entry and shared context | 前言、基线、决定依次取得 | tier 2；通用基线分支；公共决定读取 | 不提前读取 Learning 或 TODO，不重写公共失败处理 |
| No Plan | 只有 NO_PLAN 才进入已有前置提议 | 同意后使用实际返回的准确 Plan；拒绝、取消或无正式结果停止 | 不自行创建 Plan，不重新默认选择 |
| Target mismatch or waiting | 使用已有候选选择与会话分支 | 等待准确来源或按公共规则受阻 | 不按相似标题、mtime 或当前分支猜目标 |
| Invalid source | 错误不是缺席 | 严格 reader 失败即报告并停止 | 错项目、坏 Plan、坏任务文件不变成空历史 |
| Revision preparation | 选定并严格读取正式 Plan 后准备唯一业务临时稿 | prepare-revision 返回准确 PLAN_TEMP，随后 read-revision | 完整工作快照；正式 Plan 尚未修改 |
| Revision preparation failure | 不进入后续评审或准备用例 | 报告准备或读回的实际错误，按既有工具规则处理 | 不声称准备成功，不改正式 Plan |
| System audit | 修订成功后读 TODO，再取仓库证据和评审历史 | TODO read；CodeGraph Probe；基线差异、提交、项目约束及相关生产调用 | 只把相关 open 项和实际证据用于本轮，不以当前实现替代目标需求 |
| Code evidence limits | 不另造探测或降级方法 | 按 CodeGraph Probe 的实际结果调查并标明限制 | 不要求必须已有实现；不把未取得的证据说成已检查 |
| Review history | 历史只作本轮审查证据 | 按公共归属和时间窗口消费准确 Plan 的相关记录，如实说明缺席、未决、顺序、时效和提交变化 | 不额外询问是否继续；实际需求问题进入本轮检查；读取错误仍停止 |
| Task inputs | 当前快照与独立阶段文件分别消费 | 准确任务文件用 read；独立跨阶段用 SOURCE_PLAN_TEMP；Autoplan 使用本轮保留输入 | 正式 Plan 和业务 PLAN_TEMP 不被来源聚合覆盖；失败不清诊断 |
| Conflicting mockup scope | 不靠删减校验输入或补取消功能的场景绕过冲突 | 交 PDR 沿已有完整列表写回处理；独立调用等原生产者完成后重读同一正式 Plan，Autoplan 返回对应阶段更新共享稿 | Case 不改批准图；关联范围未统一前不发布依赖它的 CASE，不自行重选文件 |
| Optional source or image absent | 可选材料不补造；没有工程结果不要求先工程评审；图片不可用保留语义 | 实际读可取得图片，否则说明限制 | 路径检查不冒充读图，错误不当作缺席 |
| Existing CASE or absent CASE | 已有则读全文修订；文件与引用都无才起草 | 同一 Plan 固定位置；已取消要求对应的场景删除或按仍有效行为改写，更新旧视觉标记并保留其他有效内容 | 不保留已取消行为凑覆盖，不另建副本；旧场景过时是审查对象，错文件引用或不可读仍停止 |
| Malformed readable CASE | 原文问题进入结构检查 | 保留真实内容和检查结果，再按发现处理 | 不当作缺席，不用重建文件掩盖问题 |
| No applicable behavior | 不编造场景 | 说明不适用并停止发布 | 不把构建、提交或文件清单转成 BDD |
| Section and learning intake | 先完整分段，再反捷径和经验，最后核心检查 | 按宿主读取或内联；Learning 严格读取并核实 | 顺序与 PDR 相同；读取失败不当作没有经验 |
| Existing clear requirement or zero findings | 不制造新需求问题 | 表达已确认行为；零发现列出实际覆盖与证据 | 不重复已答复决定，不省略检查 |
| Finding decision | 一项真实发现对应一次提问 | Apply、Defer 或 Keep；实际改动立即暂存并完整读回 | 未答复不擅改；只合并实际改变字段的完整正文 |
| Deferred decision | 保留真实未决 | 写入 openQuestions，说明缺少的行为决定 | 不填猜测的 Then，不称完整覆盖 |
| Other-owner change | 不越权 | 说明证据、影响及所属评审 | 原失败表、批准图和其他阶段产物不变 |
| Outside-Plan work | finding 内逐项取得独立 TODO 决定 | Add 延后写；Skip 不写；Build 合入 Plan 后复查 | 不自动实施，不重复问已经回答的决定 |
| Counter-evidence and independent review | 主审自己完成检查后调用 | 依公共规则处理隐私、可用性、实际来源和有效意见 | 不额外加轮次，不编造双声或共识，不拿旧 Plan 复核 |
| Final revise or cancel | 修改后重查；取消不发布 | 保留实际输入和决定 | 不提前覆盖正式 CASE 或 Plan |
| Accepted result with concerns | 只保存合法、已确认的内容 | 未决留在 Plan 和实际评审结果中 | 不用保存成功冒充完整覆盖或 clean |
| CASE publication | 保存完整合法候选并读回复查 | 既有校验、锁及原子写入步骤 | 失败保留实际结果，不另加发布命令或恢复状态 |
| Phase tasks, including zero | 只输出本轮发现和确认决定产生的任务 | Plan 暂存与发布在先，阶段文件在后，严格读回 | 不继承旧任务；本轮无工作时使用零任务输入 |
| Accepted TODOs | 仅写已选 Add 的项目 | Plan 和任务成功后使用公共 add | Skip、Build 不重复写；失败不冒称成功 |
| Summary and review records | 正式产物成功后显示实际摘要，再写日志 | 同一轮问题与未决计数交公共 write；外部意见使用真实来源 | 不抄设计评分，不另估数字，不把保存成功当 clean |
| Review report | 与其他规划评审共用收尾 | 决定处理后一次生成、展示 Dashboard、发布并读回 Plan 报告 | 同一 Plan、同一组记录；唯一末尾 Review Report，保留 CASE 链接 |
| Decision-log failure | 不否定已发布 Plan 和评审记录 | 报告错误，继续 Dashboard、报告、经验和交接 | 不说决定已记下，不重复已成功写入 |
| Partial publication failure | 如实区分已保存和未完成 | 执行对应公共失败规则，保留诊断和成功结果 | 不声称跨文件回滚或整轮完成 |
| Learning and handoff | 报告成功后按门槛处理经验，再交准确路径并给适用工程建议 | Capture Learnings；Completion and Verification | CASE 供 Implement 使用，工程有且适用才参考；不自动运行后续 Skill |
| Engineering recommendation | 未关闭工程建议时推荐，关闭时不推荐 | 交接时使用既有 skip_eng_review，用户决定下一步 | Case 不是工程强制前置；不改配置或伪造已评审记录 |
| Earlier Engineering | 本轮确认的需求或行为变化未被旧工程结论和清单覆盖时提醒 | 未关闭工程建议时推荐重评，不代写其产物 | 仅格式或措辞变化不一律要求重跑；无自动同步、状态或新顺序门禁 |
| Section self-check and exit | 交接后自查分段，再执行公共退出检查 | 漏读或漏做先完成；按实际日志、报告和快照检查 | 不以记忆代替分段，不增加 Stop 钩子或新的提问门禁 |
| Template and host generation | 使用公共构建，不手写生成版本 | manifest、指针或内联、名称与工具改写、元数据及新鲜度检查 | 两个宿主消费同一业务，旧公开入口不作为兼容别名保留 |

## Revision Preparation

入口依次展开公共前言、基线检测和项目决定读取，然后使用 `{{PLAN_SELECTION_POLICY:required}}`，构建上下文中的 Skill 名为 `plan-case-review`。选择优先级、候选展示、相关性检查和宿主分支归公共选择合同；不沿用设计评审的阶段身份，也不增加选择模式。

只有选择结果为 `NO_PLAN` 时才使用 Benefits From。用户同意且 `/plan` 实际返回正式产物后，保留准确路径并严格读取，再准备本轮修订；拒绝、取消、等待或没有正式 Plan 时不进入评审。选择或读取错误不进入缺失分支。

选定准确的 `PLAN_FILE` 并完成 `read-published` 后，在系统审查和准备用例之前，使用既有命令准备本轮唯一的业务临时稿：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

保留命令实际返回的 `PLAN_TEMP`，不自己拼临时路径，不改变选定的 `PLAN_FILE`。立即严格读回完整临时稿，并以返回的完整对象更新当前工作快照：

```bash
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

准备或读回失败时报告实际错误，停止后续步骤；正式 Plan 不变。成功后，本轮确认的需求修改与任务暂存都使用同一个 `PLAN_TEMP`，逐次修改后严格读回；确认发布时写回同一份正式 Plan，成功后的临时稿清理由现有发布命令负责。这是已有的修订流程，不生成另一份正式计划、备份或历史版本。

## System Audit

修订准备成功后、CASE 来源整理和候选准备之前，按 [PDR System Audit](plan-deisgn-review-doc.md#pdr-04) 的公共位置读取 TODO 并取得仓库证据。TODO 使用 read 模式，只把与当前 Plan 有关的 open 项作为证据，不在这里新增或完成待办。随后调用 CodeGraph Probe，按公共结果调查相关生产入口、调用者、直接依赖和已有行为；不自己重复探测或写降级规则。

审查当前完整 Plan 快照、`CLAUDE.md`、当前分支相对 `BASE_BRANCH` 的差异、最近十五个相关提交及与本需求有关的现有实现和测试约束。基线必须来自本轮公共检测。代码是核对实现现状与约束的证据，不因现有实现如此就把它写成目标要求；新需求尚无实现时如实说明，不增加“必须已有代码”的入口门槛。代码证据不可取得或可能过期时，执行公共 Probe 的取证与来源标注规则。

历史评审使用既有 `parax-review-log.ts read` 的严格读取结果，按 [Dashboard](scripts/resolvers/gen-review-dashboard.md) 的 Plan 归属和时间窗口消费，只把当前准确 Plan 的相关记录作为本轮审查证据。缺席、未决、顺序、时效和提交变化如实说明，不因此额外询问是否开始或继续；其中具体的需求问题进入本轮检查与 finding 处理，历史结果不能代替本轮检查。读取错误仍报告并停止，不当作没有历史；此处只读取证据，不提前调用 `render-report`。

向用户说明本轮准确 Plan、比较基线、相关 open TODO、已有行为及来源限制和已有评审状态；不增加审计产物或统计格式。PDR 的设计系统建立、视觉评分与图片生成不属于本 Skill 的系统审查。

## Upstream Consumption

取得准确 `PLAN_FILE` 后，使用 `read-published` 返回的完整 `PLAN_SNAPSHOT`。需求正文、两类失败模式、当前任务、设计文字及批准图片记录均来自完整严格快照。主审完成修订准备后，以 `read-revision` 的完整结果继续评审，不用正式文件的旧内容覆盖工作稿中已经确认的修改。CASE 是单独读取的文件，不增加 `caseFile` 快照字段，也不把用例正文当作文件路径。

来源中没有的可选内容不补造。需求评审结果、设计节点、批准图和工程失败模式都只有存在且适用时才消费；推荐顺序中工程尚未运行属于正常情况，不要求先生成工程产物，也不读取 QA 清单来反向定义 BDD。必要来源不可读、归属不符或严格解析失败时停止，不把错误当作缺席或改换文件。失败模式中的现状和风险不是目标行为，`TEST?=no` 不代表系统应当失败。任务的 Verify 只有描述可观察且符合当前确认范围的行为时才进入用例；构建命令、文件边界和提交要求不转成 BDD。旧任务、旧用例、图片或已有实现不自动覆盖 Plan 已确认的目标，也不能恢复已取消的功能。

Approved Mockups 表达当前 Plan 仍采用的完整图片目标，不是历史图集。已有记录与已确认取消范围冲突时，先交 [PDR UI Scope](plan-deisgn-review-doc.md#pdr-05) 按原决定和原 writer 处理；没有 UI 也不能略过需要同步的原引用。独立入口不代写其他生产者的节点，也不把自己的未发布稿当作另一 Skill 的正式输入；来源完成写回后重新读取准确 Plan。Autoplan 沿既有受影响阶段重评规则在共用工作稿中完成，再交回 Case。图片文件尚在不代表该功能仍在范围内；引用范围未统一时不发布依赖它的 CASE。

上游交付准确阶段任务路径时，用现有 `parax-phase-tasks.ts read <tasks.jsonl>`，消费完整 metadata 和 tasks，核对准确 Plan 归属。不把 Plan 路径传给单文件 reader。

独立调用需要跨阶段任务时，先用 `parax-plan.ts prepare-revision "$PLAN_FILE"` 创建来源视图，把该次返回的准确临时路径另存为 `SOURCE_PLAN_TEMP`；不得覆盖主审已有的 `PLAN_TEMP`，也不把整段命令输出当作路径。再执行：

```bash
bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts aggregate-staged "$PLAN_FILE" "$SOURCE_PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$SOURCE_PLAN_TEMP" || exit $?
```

从返回的修订快照消费聚合任务。准确 Plan、最近提交、各阶段最新结果、排序和去重由原聚合器处理。保留当前完整 Plan 快照；这个来源视图不发布，也不成为主审输出任务，不能代替用于本轮需求和任务修改的 `PLAN_TEMP`。消费成功后只清理本轮 `SOURCE_PLAN_TEMP`，不清理主审的 `PLAN_TEMP`；失败保留诊断并停止。

Autoplan 中前序阶段任务尚未正式发布时，直接读取编排保留的本轮需求、适用设计任务语义输入，以及它们的真实发现与决定；字段沿同一任务输入合同，不另造 reader 或聚合格式。它们是当前阶段来源，历史阶段文件和基于正式 Plan 的 `SOURCE_PLAN_TEMP` 不能冒充本轮输入。最新完整业务正文始终来自共用 `PLAN_TEMP`，不是另建来源视图中的旧正文；阶段交接只读取前序保留输入，不覆盖、清理或当成本阶段任务输出。

批准图片可取得时实际读图；不可取得时以 Plan 已明确的语义为准，说明未完成的视觉检查，不猜像素、不把限制写成通过。

来源整理后，按 Case Artifact 的准确归属准备同一 CASE 候选：已有文件先读全文，对照当前已确认要求修订。仅属于已取消功能的场景移除；仍服务有效行为的场景保留或按新要求改写，对应视觉标记一并更新，保留其他仍有效内容和用户修改。可读但格式错误、目标已取消或仍指向旧图片的正文都是审查对象，不当作没有 CASE；错误的文件归属引用或不可读文件仍停止，不换目标。只有对应文件和引用都不存在才从已确认需求起草。没有适用行为时说明并停止发布，不制造场景或完成记录，也不自动删除旧正式文件。

## Behavior Review

来源与 CASE 候选准备完成后进入完整 Review Section。分段开头依次展开 `{{ANTI_SHORTCUT}}` 与 `{{PRIOR_LEARNINGS}}`，之后才开始第一项用例检查，位置对应 [PDR Review Entry](plan-deisgn-review-doc.md#pdr-10)。经验逐条核实并用于实际检查，读取失败按公共规则停止，不当作空历史；反捷径条款不由 Case 自己改写。

检查所有已确认行为要求的覆盖，适用的正常、边界、错误和状态转换，场景独立性、重复和矛盾，以及 Given 是否充分、When 是否明确、Then 是否可核验。按系统抽象层级描述输入输出，不把非 UI 行为强写成点击操作。每条场景有实际需求来源；每条适用要求有覆盖或明确未决原因，不另建追踪文件。无发现时同样说明本轮实际检查的需求、场景和来源证据，不省略检查，也不凑问题。

结构沿用现有 BDD：`### S<n>:` 从 S1 连续编号，每个场景恰有依次排列的 Given、When、Then，保留原有 And、表格及 doc-string 规则。视觉标记沿用 `parax-visual-target`。固定结构用英文，语义内容跟随用户语言；场景编号只表示当前排列，不当作跨轮永久问题身份。

`parax-case-validate.ts <plan-or-case-body.md>` 保留已有单文件输入和校验职责：候选正文直接检查；正式 Plan 输入先严格读取准确 Plan，再按独立 CASE 的固定位置读取并检查，不再从 Plan 节点提取正文。命令不承担发布职责，不增加子命令或快照输出。与 Plan 的图片关联使用现有 `checkCaseVisualTargets(caseBody, approvedPaths)`；`approvedPaths` 必须来自所用最新严格 Plan 快照的完整 `approvedMockups`，不能临时过滤几个路径来放过遗漏。候选使用当前修订，正式校验使用正式 Plan；该 Plan 当前仍采用的全部批准图片目标都要有对应场景；已有引用与当前范围一致时不要求补跑 PDR，标记不得指向已移除的目标。空列表时不要求视觉关联，也不能残留旧标记；没有图片不免除已确认文字行为的覆盖。独立正文检查通过不等于批准图关联、语义覆盖或应用测试通过。

主审先完成结构、来源、覆盖和语义检查，并处理其发现，再执行已有反证及独立复核；外部意见仍逐项核实。有效意见引起变化后重查受影响内容，不自动增加一轮外审。复核材料使用最新完整 Plan 修订与同一份候选 CASE，附准确来源路径，不拿发布前的旧 Plan 或其他 Plan 的用例凑材料。不可用、单路和双路处理由公共协议规定。

## Finding Decisions and Plan Writeback

按 [PDR Findings and Decisions](plan-deisgn-review-doc.md#pdr-12) 的位置处理发现：一项真实 finding 对应一次 AskUserQuestion，给准确原文、来源、影响和建议，再让用户决定应用、推迟或保留当前行为。即使修正看似明显，也不跳过尚未取得的决定；未答复时停在该项，提问失败与会话分支遵守公共规则。已确认要求直接用于表达场景，不包装成新需求问题，也不重复已经回答的决定。仅补齐场景或改善表述不改 Plan 需求正文。

| Confirmed content | Existing Plan field |
|---|---|
| 行为处理规则和状态变化 | `recommendedApproach` |
| 输入、权限和边界限制 | `constraints` |
| 验收标准变化 | `successCriteria` |
| 共同前提变化 | `premises` |
| 明确不做的行为 | `nonGoals` |
| 明确接受的风险 | `risksAndDrawbacks` |
| 尚未决定的问题 | `openQuestions` |

像 PDR 一样，在同一个 `PLAN_TEMP` 中逐项更新。每次读取最新完整快照，只给 `update-base` 实际改变字段的完整合并正文，不套 reader 的 `planBase` 或 `sections` 外壳。立即 `read-revision` 核对，再检查受影响场景；Finalize 不把基础字段重写一遍。不得机械地把 Given 全部写入 Premises、Then 全部写入 Success Criteria。

不改标题、Supersedes、恢复点、原始独立评审证据、其他评审失败表、批准图片或其他阶段文件。需要改变这些内容或核心问题范围时，报告归属，不代替其生产者作决定。

范围外的工作在当前 finding 内单独取得 TODO 决定，参考 PDR 逐项使用 Add、Skip、Build：Add 保留获准提案，等正式 Plan 和任务成功后交公共 TODO writer；Skip 不写；Build 经确认合入允许的 Plan 字段并复查，真实实施工作进入本阶段任务。场景序号不充当 TODO 的永久发现身份；身份规则由 TODO 合同拥有。

## Case Artifact and Publication

完整用例存于 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/cases/<plan-stem>/CASE.md`。`<plan-stem>` 是严格选中的正式 Plan 文件名仅去掉末尾 `.md`，不按标题、当前分支或重跑时间另造身份。不同 Plan 分目录，同一 Plan 重跑仍是同一文件。

CASE 正文只有现有 BDD 场景，不加文件头协议、JSON 元数据、状态块或完整 Plan 副本。准备和展示使用受管临时文件，展示全部候选内容、Plan 变化、任务及剩余问题后取得最终决定；用户要修改就返回受影响检查，取消不发布。用户接受带未决或限制的当前结果时，只保存合法且已确认的内容，未决保留在 Plan 和实际评审结果中，不称完整覆盖。没有明确行为时不创建空文件或占位场景。

保存前对完整候选运行既有结构与图片关联检查，核对已确认的语义和准确目标。写入复用 `lib/file-transaction.ts` 的锁和原子写入，读回实际文件并再次检查；不另加 Case 发布命令、索引、运行编号、版本目录、指纹或恢复状态。主审与可选复审使用同一保存步骤，不各写一套。

PDR 的图片引用属于 Approved Mockups；Case 复用独立产物关联回 Plan 的分工，不冒用图片节点。Plan 与 CASE 的关联使用现有评审报告中的 `Plan Case Review` 行：Findings 单元格除实际结果外包含普通 Markdown 的 `CASE.md` 链接，目标为上述准确绝对路径。报告列、状态和末尾标记由公共报告拥有；不新增 Plan 节点、快照字段或专用路径标签。机器消费者按准确 Plan 和本节的固定位置取得 CASE，并核对已有报告链接一致，不搜索“最新 CASE”，不根据报告表格猜文件归属。其他评审重写统一报告时保留或重新生成同一链接，不复制 BDD。

首次主审可在报告尚无链接时创建对应候选；已有正式文件先读全文再修订，链接存在但错指其他文件时报告错误，不自动换目标。只有对应文件和引用都不存在才是没有 CASE；文件已经存在时即使报告收尾尚未成功，也不得忽略它。非首次生成的消费者不得把链接断裂、文件不可读或结构错误当作没有 CASE。报告成功发布并严格读回后，才算完成这轮 Plan 的产物交接。

## Tasks and Review Results

像 PDR 一样，最终 `Implementation Tasks` 整节只暂存本轮发现和用户确认的最终决定产生的实施任务，不复制、追加或合并传入 Plan 或以前评审的任务，不按每个场景造任务。拒绝、延期、生成用例、评审和报告本身不是应用实施任务；本轮确实无工作时使用原有零任务输入，即使传入 Plan 已经有任务也不继承。

沿用 Tasks Section 的语义格式和顺序：暂存任务，严格读取完整修订，发布同一正式 Plan，严格读回；然后以 `plan-case-review` 发布独立阶段任务，严格读取准确返回路径，比对 phase、Plan、commit、task_count 和完整任务，成功后才清理语义输入。阶段文件命名、metadata、JSONL 和零任务记录均由现有机制负责，不增加另一个读写模式。

Plan 与任务成功后，先写获准 TODO，再在会话中显示完成摘要：准确的已保存产物、实际检查范围、需求变化、本轮任务、发现、未决及复核限制。摘要不成为新文件或封闭输入协议；已有 `unresolved` 和 `issues_found` 使用本轮真实结果，后续日志、看板和报告不另估一套数字。

完成摘要之后写实际评审记录。主审使用公共 `write` 和已有 `unresolved`、`issues_found`、`clean` / `issues_found` 规则；不是所有场景都通过才允许记录本轮真实问题，也不因候选保存成功就判 clean。外部意见使用既有 `outside-voice` 字段、准确 Plan 和当前阶段归属，只有有效意见才写，单路共识为零。不创建嵌套 Case 输入对象或复审专用账本。

之后依次执行 Capture Decisions、Review Dashboard、Plan File Review Report、Capture Learnings。Dashboard 与报告使用同一次 `render-report`；Case 主审是统一报告的一行，不是另一个报告体系。报告经 `prepare-revision`、`replace-review-report`、`read-revision`、`publish-revision`、`read-published` 发布，保留其他评审结果，最后一节为唯一的 `## PARAX REVIEW REPORT`。

CASE、业务 Plan、任务、TODO、账本和报告是有先后关系的保存步骤，不承诺跨文件原子事务。按各公共机制已有失败规则处理；保留真实成功结果，不重放已确认成功的写入，不在失败后继续声称完整交接。Decision Log 失败沿用 PDR 的报告后继续规则，不把已发布 Plan 判为无效。

## Completion and Verification

报告发布并严格读回后处理适用经验，再交接准确的 Plan、CASE、独立阶段任务路径，说明实际需求变化、检查范围、未决问题、外部复核来源和限制。没有长期经验时按公共规则说明，不凑记录；经验保存失败按其公共规则停止，不说已经记下。用公共完成状态区分真实完成、顾虑、受阻和缺上下文，主审记录不是应用实现或测试证据。可选 case-review 不自动运行，也不决定主审能否结束。按手动推荐链，`skip_eng_review=false` 时建议下一步运行 `/parax:plan-eng-review`，并给准确 Plan 和 CASE 路径；开关为 true 时不推荐工程。这里是建议，不自动启动其他 Skill，也不新增一次“允许结束”的确认。

用户曾先做工程评审，而本轮确认了需求、行为边界或验收要求的实质变化（包括取消 UI、删减功能）时，说明旧工程结论和已生成的 QA 清单可能未覆盖当前范围，未关闭工程建议时推荐重新工程评审，由用户决定。仅 BDD 格式或措辞整理不一律要求重跑。Case 不更新工程失败模式、工程记录或 QA 清单，不增加自动重跑、指纹和新的顺序门禁。

交接之后执行 Section self-check，再引用 Exit Check。Claude 必须已经读取索引指向的完整生成版 `sections/review-sections.md`；其他宿主必须执行主 Skill 内联的同一分段。核对完整用例检查、真实用户决定、独立复核的实际结果或不可用处理、CASE／Plan／任务发布及统一报告都已按实际路径执行。发现漏读或漏做时回到缺失步骤，不凭记忆直接宣布完成。日志和报告的退出条件由公共 gate 检查，不在本 Skill 重复清单，也不添加 Stop 钩子或“没提问不让结束”的新机制。

## Template and Host Wiring

| Source | Responsibility and order |
|---|---|
| `skills/plan-case-review/SKILL.md.tmpl` | frontmatter；`{{PREAMBLE}}`；`{{BASE_BRANCH_DETECT}}`；标题及 `{{PRIOR_DECISIONS}}`；`{{PLAN_SELECTION_POLICY:required}}`；仅 NO_PLAN 分支的 `{{BENEFITS_FROM}}`；修订准备与读回；系统审查中的 `{{TODOS_POLICY:read}}`、`{{CODEGRAPH_PROBE}}` 及按公共规则只读的评审历史；上游来源与 CASE 候选准备；`{{SECTION_INDEX:plan-case-review}}` 和明确触发的 `{{SECTION:review-sections}}`；分段返回后 Section self-check；`{{EXIT_PLAN_MODE_GATE}}` |
| `skills/plan-case-review/sections/review-sections.md.tmpl` | `{{ANTI_SHORTCUT}}`；`{{PRIOR_LEARNINGS}}`；完整用例检查与每项决定；`{{COUNTER_EVIDENCE}}`；`{{PLAN_CASE_ADVERSARIAL_REVIEW}}`；外部发现处理及最终确认；CASE 保存读回；`{{TASKS_SECTION_EMIT:plan-case-review}}`；Plan 发布读回；`{{PHASE_TASKS_PUBLISH:plan-case-review}}`；`{{TODOS_POLICY:add}}`；完成摘要；`{{PARAX_REVIEW_LOG}}`；`{{CAPTURE_DECISIONS}}`；`{{REVIEW_DASHBOARD}}`；`{{PLAN_FILE_REVIEW_REPORT}}`；`{{CAPTURE_LEARNINGS}}`；准确路径交接 |
| `skills/plan-case-review/sections/manifest.json` | 登记同名 Skill 的 `review-sections`，指向 `review-sections.md`；自然语言触发条件为来源和 CASE 候选已准备、即将进入完整用例评审；不使用机器条件字段 |

分段、递归占位替换、前言等级校验、名称与工具改写、安装路径、frontmatter 和元数据直接遵守 Shared Building Blocks 中的构建合同。Claude 的主文档和分段由同一模板源生成；Codex 在主文档内联同一分段并由公共构建器生成自己的元数据，不手写第二份业务流程。源码模板、两宿主生成文件和索引同步，生成新鲜度由已有只读检查验证。清单或参数非法、分段缺失或生成内容过期时，按公共构建或只读检查报错，不跳过分段，也不手改生成文档掩盖错误。

公开 Skill 只保留 `plan-case-review`，旧公开入口按既有构建归属和退役规则处理，不保留兼容别名。内部 `PLAN_CASE_ADVERSARIAL_REVIEW` 名称沿用公共合同，不为统一拼写新增占位。必要的消费者、阶段和宿主入口登记使用已有规则；公共能力不足时报告准确缺口，不新增生成器、占位、字段、恢复状态或另一套发布路径。

## Shared Alignment

[Plan](plan-doc.md) 提供正式计划的容器与修订约定；[Plan Review](plan-review-doc.md)、[Plan Eng Review](plan-eng-review-doc.md) 和 [Plan Design Review](plan-deisgn-review-doc.md) 提供规划评审的对应流程。同时核对 [Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md) 和 [Design Review](design-review-doc.md) 的输入、产物、修正权限与交接边界，不把它们的设计业务搬进 Case。

本表逐项说明本 Skill 使用的既有能力、参照及固定位置，不以现有实现已经存在作为正确依据，也不让实现阶段在几份参照之间自行选择顺序。公共能力的内部规则只由独立合同定义；各参照与 gstack 的对应依据保留在各自合同中。Case 的业务差异只来自已确定的用例职责，不能据此另加公共机制或入口确认。

| Responsibility | References | Case position and boundary |
|---|---|---|
| PREAMBLE / tier 2 | 八个入口及公共 Preamble | 入口；Question Format、Context Recovery、Completion Status 使用前言的适用分支，不重复展开 |
| BASE_BRANCH_DETECT、PRIOR_DECISIONS | Plan Review、PDR 的基线检测；各入口的决定读取 | 前言后、Plan 选择前；基线用于仓库调查，决定作为约束 |
| PLAN_SELECTION_POLICY、BENEFITS_FROM | 工程评审的 required / NO_PLAN 分工及公共选择合同 | 使用 required / plan-case-review；只有 NO_PLAN 进入前置提议，不借用工程独有跨分支规则或 PDR 阶段身份 |
| prepare-revision、read-revision | Formal Plan 与三个规划评审 | 选择成功后立即准备并读回唯一业务修改稿；不创建第二份正式 Plan |
| TODOS_POLICY:read、CODEGRAPH_PROBE | Plan Review、PDR 的系统审查；工程评审的 Step 0 取证 | Case 在修订成功后读 TODO，调查代码前调用 Probe；都在候选准备和核心检查之前 |
| Review history | Plan Review、PDR 的历史取证及工程评审的历史状态说明 | Case 在系统审查时使用相关证据；缺席或过期不增加是否继续的前置确认，不代替本轮检查 |
| SECTION_INDEX、SECTION | 三个规划评审及公共 Sections | 来源与 CASE 候选准备完成后进入完整 Review Section；同一清单和宿主消费机制 |
| ANTI_SHORTCUT、PRIOR_LEARNINGS | 工程评审、PDR 的 Review Section 入口 | 先反捷径，再读取核实经验，之后才开始第一项用例检查；不在入口提前读取经验 |
| Design inputs and ownership | PDR、Consultation、Shotgun 的 Plan 写回；HTML、Design Review 的只读 Plan 边界 | 只消费当前 Plan 已确认的设计文字和批准图片；不自动运行这些入口，不把 HTML 或页面审查报告加成 Case 前置 |
| Design-specific work | PDR 的设计系统、UI gate、评分与视觉流程 | 不展开 DESIGN_SYSTEM_POLICY、UX_PRINCIPLES、DESIGN_SETUP、DESIGN_SHOTGUN_LOOP 或 DESIGN_OUTSIDE_VOICES；不把无 UI 当作 Case 退出条件 |
| Finding decisions、update-base、read-revision | 三个规划评审的确认后修订 | 每项真实发现取得决定后立即合入允许字段、完整读回并复查；不把未确认意见写成需求 |
| TODO decisions | PDR 的逐项决定及三个规划评审的延后写入 | 决定放在对应 finding 内；Add 留待产物成功后写入，Skip 不写，Build 合入本 Plan 后复查 |
| Counter-evidence and independent review | 需求、工程评审的主审后复核分工；Case 专用公共协议 | Case 先完成自身检查及发现处理，再 COUNTER_EVIDENCE、PLAN_CASE_ADVERSARIAL_REVIEW；输入最新 Plan 修订与同一 CASE，保留 Case 既定双路及降级规则，不照搬别的阶段或增加轮次 |
| TASKS_SECTION_EMIT | 三个规划评审及公共 Tasks Section | 本轮真实任务在正式 Plan 发布前暂存；不继承旧任务，没有工作使用既有零任务输入 |
| publish-revision、read-published | Formal Plan 与三个规划评审 | 完整修订校验后发布同一 Plan 并严格读回；CASE 仍在最终确认后按自己的保存步骤先保存 |
| PHASE_TASKS_PUBLISH | 三个规划评审的发布顺序及 PDR 的严格读回 | 正式 Plan 成功且严格读回后发布 plan-case-review 阶段文件，保留准确路径并完整比对 |
| TODOS_POLICY:add | 三个规划评审 | Plan 和阶段任务成功并读回后，只写已经选 Add 的提案 |
| Completion Summary、PARAX_REVIEW_LOG | 工程评审、PDR 的产物后汇总及公共日志的 Case 分支 | 正式产物和获准 TODO 之后显示摘要，再交真实计数给通用 write；不复制设计评分或工程 mode |
| CAPTURE_DECISIONS | PDR 及公共 Capture Decisions 的 Case 分支 | Review Log 后；符合长期门槛才写，失败报告后继续，不否定已发布产物 |
| REVIEW_DASHBOARD、PLAN_FILE_REVIEW_REPORT | 三个规划评审 | 同一次 render-report；先展示再发布；保留准确 CASE 链接，Case 外审不扩入规划 Outside Voice 汇总 |
| CAPTURE_LEARNINGS | 工程评审、PDR 及公共 Learning | 报告发布并读回后、交接之前；没有长期经验不造记录 |
| Handoff、Section self-check、EXIT_PLAN_MODE_GATE | 工程评审、PDR 的收尾及 Recommended Manual Flow | 先交准确 Plan、BDD CASE 和阶段任务，按既有开关推荐工程；重要行为变化提醒旧工程及清单可能过期；再自查分段和退出，不执行后续 Skill |
| Skill Build、Sections、Host Documents | 八个入口及其独立构建合同 | 同一模板源、manifest、指针或内联、宿主生成与新鲜度；不写第二套宿主业务 |
| Independent CASE | Case Artifact 及 Formal Plan 的产物边界 | 同一 Plan 一份 CASE，BDD 不嵌回 Plan；复用既有校验、锁与原子写入，不新增发布命令或数据协议 |
| Optional case-review | Design Review 的实际产物审查、授权修正和复查分工；Case Review 合同 | 只评审或获准修正同一 CASE，不改 Plan、任务、主审记录或报告；不搬入浏览器、应用测试、评分及设计报告流程 |

## Verification

| Contract area | Required evidence |
|---|---|
| Public entry and timing | 二级前言、基线、决定、required 选择、唯一修订、系统审查的准确先后；TODO 不提前，Learning 不在入口；选择结果和失败按公共合同消费；历史只作证据，不增加是否继续的确认 |
| Source consumption | 完整严格 Plan；独立调用用准确阶段文件或只读聚合视图，Autoplan 使用本轮保留输入；可选内容有且适用才读，无工程结果不阻断；CASE 是供实现与验收使用的产品行为用例，产出与测试实现、执行证明分开；失败模式不被当作目标错误；图片取得与未取得如实区分；业务稿不被来源视图覆盖 |
| CASE ownership and review | 同一 Plan 一份 CASE；重跑保留有效内容和用户修改；无行为不造场景；坏引用、不可读与可读坏格式分开处理；完整结构、覆盖、语义与图片关联 |
| Findings and questions | 一项真实发现一问；未答复等待；Apply／Defer／Keep 和 Add／Skip／Build 按实际决定处理；只修改获准字段，其他生产者产物不变 |
| Scope cancellation and references | 取消部分功能时更新同一 CASE，保留有效场景与用户修改；有 UI 到无 UI 时由 PDR 先同步获准移除的引用；候选与正式校验都取对应最新 Plan 的完整图片列表，不过滤路径、不凑旧功能场景；未确认、无适用行为及来源未同步均如实停止相关发布 |
| Independent review | 最新完整工作稿和同一候选；调用位于主审检查及反证之后；真实来源、单路和不可用处理；有效新问题复查，不加轮次 |
| Publication | 最终确认、CASE 保存读回、本轮任务暂存、Plan 发布读回、阶段任务发布比对、获准 TODO、摘要和日志的顺序；零任务不继承历史任务 |
| Reporting and completion | 实际计数、决定失败继续规则、同次 Dashboard／Report、准确 CASE 链接、报告后经验；按开关推荐工程，实质变化提醒旧工程及清单可能过期；无自动重跑；交接后分段与退出自查，部分保存失败不冒充回滚或完成 |
| Template and host wiring | 与上表逐占位核对参数、调用者及位置；manifest 与触发；Claude 完整读取、Codex 同一正文内联；生成新鲜度及旧公开入口退役；公共机制无新增分支 |

正文、流程图、分支表、公共调用表和模板接线必须逐项对应；不能用它们彼此一致代替与 Shared Alignment 所列相关流程及公共工具合同的对照。目录、命名、固定节点和字段同时核对生产与消费；孤儿审计覆盖因本次重构断开的入口、模板、代码、脚本及测试，不用测试调用保活生产代码。

结构、命令行为与模型语义分别验证，先查同类测试，只运行本 Skill 及直接交接的定向场景。付费须另行批准；同一版免费与获准付费各完整通过两轮才算实现完成。失败、跳过、未执行、缺失事件或只有文档检查都不算运行通过，不拼凑不同版本的结果。测试隔离与真实认证边界按项目约定执行；不把公共工具的独立验证当作本 Skill 已经完成。
