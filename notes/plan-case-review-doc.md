# Plan Case Review Contract

## Scope

`/plan-case-review` 从正式 Plan 出发，用具体行为用例检查需求是否明确、完整和一致。主审自己完成用例准备、反证和既有独立复核，再完成逐项讨论、修改、结构与完整行为覆盖检查，不把这些工作留给可选的 `/case-review`。公开入口为 `/plan-case-review`。

同一项目的每份正式 Plan 只维护一份独立 CASE，见 [Case Artifact](#case-artifact-and-publication)。主审把用户确认的需求变化、真实实施任务和评审结果写回同一 Plan，并发布本阶段的独立任务批次。完整 BDD 保存到独立 CASE；Case 的评审结果和产物链接进入统一 `## PARAX REVIEW REPORT`。

本 Skill 使用规划评审已有的确认、修订、任务发布和公共收尾机制，调用顺序由本合同的 Flow 和 Shared Building Blocks 明确规定。阶段名称、消费者名单和统一报告行按本 Skill 接入已有机制，具体接口和规则由对应公共合同定义。

本 Skill 不实现应用、不执行应用测试、不生成或批准图片，不改变后续开发、评审或发布的业务门槛。CASE 保存基于已确认需求、采用 BDD 方法表达的产品／业务行为用例，用于明确业务规则、正常与异常行为及预期结果，作为后续实现和验收的依据。这些用例可以进一步转为自动化验收测试；测试实现与执行结果分别以测试代码和运行记录为准。手动推荐顺序见 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)：用户选做 Case 时放在工程评审前，无需先做工程评审。

## Invocation Modes

[受管单阶段](orchestration-doc.md#m4-automatic-modes)：`auto` 或 `autopilot` 派发时，直接读指定 Plan，按本阶段流程准备、保存并读回 CASE，完成反证、独立复核和完整主审。准备和评审中范围内的常规取舍按 `auto_policy` 处理，决定与理由放入 `events`；越界、缺权或需本人接受风险时停下交父控，不代签。盲审后按[父控交接](scripts/resolvers/gen-planning-voice-protocol.md#managed-review)传递上下文提示、退出释槽，续步读取结果。自行发布 Plan 修订、阶段任务及带 `via: "autoplan"` 的主记录，向父控交回实际 CASE 和发布回执，不选择下一步。

独立调用时执行本文的选择、唯一业务修订、用例准备、反证与独立复核、完整主审、逐项决定、最终一致性核对及正式发布。作为 Autoplan 的固定 Case 阶段时，按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 消费共用最新工作稿、前序实际结果和保留任务输入，依次执行本文用例准备、反证及同一独立复核，再完成完整行为主审；中间业务决定由编排分类。Case 阶段按同一保存步骤直接更新准确正式 CASE，读回复查后交本轮 CASE 引用、阶段结果和任务输入给工程及编排；阶段末不独立发布 Plan／任务、写最终主审记录、推荐下一个 Skill 或执行退出。Plan 发布、任务编排、最终关口和同轮续做归 Autoplan；没有本轮合法且完成应做复核的 CASE，就暂停依赖该 CASE 的工程步骤。

## Contract Relations

| Subject | Owner | Consumption |
|---|---|---|
| Plan 路径、容器和修订 | [Formal Plan](plan-doc.md#formal-plan) | 使用准确路径、完整快照及已有修订链 |
| Plan 基础字段 | [Plan Sections](scripts/resolvers/gen-plan-sections.md) | 只合入用户确认的实际变化 |
| BDD 写作规则 | [BDD Contract](bdd-doc.md) | 准备用例前完整读取，采用行为写法、抽象层级和质量标准；保存与 Plan 关联遵守本合同 |
| 需求失败模式 | [Failure Modes](plan-review-doc.md#failure-modes) | 使用解析结果，不复制或改写原表 |
| 工程失败模式 | [Engineering Failure Modes](plan-eng-review-doc.md#eng-failure-modes) | 仅已存在时参考，区分当前风险和目标行为；不要求先运行工程评审 |
| 批准图片 | [Approved Mockups](plan-design-review-doc.md#pdr-15) | 读取准确记录和可取得的图片证据 |
| 任务字段、阶段批次和聚合 | [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 使用同一语义输入、发布、读取和聚合机制 |
| Plan 内任务格式 | [Implementation Tasks Format](plan-doc.md#implementation-tasks-format) | 由现有 writer 生成 |
| 评审记录与报告 | [Review Log](scripts/resolvers/gen-parax-review-log.md)、[Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 主审进入规划评审分支，不使用发布准入分支代替 |
| 可选独立复审 | [Case Review](case-review-doc.md) | 只评审或获准修正同一 CASE，不代替主审 |
| BDD 交接 | [Implement](implement-doc.md#consume-the-inputs)；[Plan Eng Review](plan-eng-review-doc.md#test-plan-artifact) | Implement 使用行为约定；工程先全文读取并校验已有 CASE，再参考适用内容，不把 BDD 当测试或 QA 清单 |

## Shared Building Blocks

公共骨架、独立产物准备、外部意见、主体评审和收尾的调用时机以 [Plan Design Review](plan-design-review-doc.md) 为参照，具体对应见 [Shared Alignment](#shared-alignment)。Plan 容器、其他评审及可选设计流程只提供各自产物和权限约定；读取这些上游不改变本 Skill 的评审顺序。公共工具的输入、输出、宿主、提问与失败分支直接引用各自合同。

下表规定本 Skill 实际调用什么、何时调用以及如何消费结果。流程图和分支表中的公共节点包含所链接合同的全部适用分支，不复制一套工具内部规则。所有调用使用 `plan-case-review` 身份，不借用 PDR 的身份、评分或字段。

| Existing mechanism | Input / context | Call site | Consumed output |
|---|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | tier 2 / plan-case-review | 入口 | 同一公共环境和规则 |
| [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 当前待决定事项 | 每个需要决定的 finding、TODO 和适用下一步选择 | 真实回答、等待及公共失败出口；经前言展开，不重复生成 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 当前会话与实际结果 | 前言规定的恢复或结束位置 | 恢复所需上下文与真实完成状态 |
| [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) | 当前仓库 / plan-case-review | 前言之后、项目决定之前 | PLATFORM 与 BASE_BRANCH，用于本轮仓库调查 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 选择 Plan 前 | 适用的长期决定 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 本轮形成的适用长期决定 | Prior Decisions 后载入即时规则；后续在决定形成时调用 | 消费实际保存结果，随后回到当前业务步骤；失败沿公共规则处理 |
| [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) | required / plan-case-review | 项目决定之后 | 准确 PLAN_FILE、完整 PLAN_SNAPSHOT 和真实选择结果 |
| [Benefits From](scripts/resolvers/gen-benefits-from.md) | 独立入口实际返回 NO_PLAN | Plan 选择之后、修订准备之前 | 消费公共流程返回的准确正式 Plan 和完整严格快照，再继续修订准备；停止或等待时不开始 Case 评审 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | read | 修订准备成功后的系统审查 | 与本 Plan 相关的 open 项，当前不写 |
| `parax-review-log.ts read` / [Dashboard history rules](scripts/resolvers/gen-review-dashboard.md) | 当前准确 PLAN_FILE 的相关历史 | 系统审查 | 严格读取的历史证据及实际限制；报告在收尾时生成 |
| [Sections](scripts/resolvers/gen-sections.md) | SECTION_INDEX:plan-case-review / SECTION:review-sections | 用例准备及反证、独立复核结束后、完整行为检查前 | Claude 读取完整生成分段；其他宿主执行同一内联正文 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | plan-case-review 的通用评审分支 | Review Section 开头、经验之前 | 不以报告代替真实交互与检查 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务关键词 / plan-case-review | 反捷径规则之后、第一项完整行为检查之前 | 经核实的约束、检查或动作，不在入口提前读取 |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) | plan-case-review / 实际遗漏疑点 | 用例准备及保存读回之后、独立复核之前 | 来源、隐私决定和实际可用性 |
| [Case Independent Review](scripts/resolvers/gen-plan-case-adversarial-review.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 最新完整 Plan 修订、同一实际 CASE 的完整正文及准确路径 / plan-case-review | 反证之后、完整主审之前 | 真实意见、来源、公共协议返回的共识计数及既有次数和降级结果 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | emit / publish，均为 plan-case-review | 完整主审及最终一致性核对后暂存；正式 Plan 发布并读回后发布阶段任务批次 | 同一语义输入；按 Case 分支读回核对，交本轮完成摘要 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | add / 已确认提案 | Plan 与阶段任务发布、读回成功后 | 实际新增结果；Skip 和 Build 不重复写 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | plan-case-review / 本轮实际计数 | 完成摘要之后 | 通用 write 的真实记录；有效外部意见沿用既有字段 |
| [Dashboard](scripts/resolvers/gen-review-dashboard.md#flow) | plan-case-review、准确 PLAN_FILE、本轮逐项未决原文及适用的一行跨模型对照 | Review Log 成功后 | 同一次 render-report 的完整 REVIEW_OUTPUT，原样展示 dashboard |
| [Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 同一 REVIEW_OUTPUT.reportPath | Dashboard 展示后 | 已发布并严格读回的统一 Plan 报告 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | plan-case-review / 本轮实际经验 | 报告发布读回后、交接前 | 达到公共门槛才写；没有则不凑记录 |
| [Exit Check](scripts/resolvers/gen-exit-plan-mode-gate.md) | 本轮 Plan、日志与报告 | 交接和 Section self-check 后 | 按既有条件完成退出自查 |
| [Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 当前模板、manifest 和既有宿主配置 | 构建与宿主生成 | 同一模板源的正式文档、路径、Skill 调用名、工具声明及宿主元数据 |

阶段名称、消费者名单和统一报告行只在已有机制中登记。Case 的独立复核按自己的既定职责执行。

## Entry and Tools

主模板的 `name` 为 `plan-case-review`，`preamble-tier` 为 `2`，只展开一次 `{{PREAMBLE}}`。`description` 和 `when_to_use` 用英文说明：评审正式 Plan 的行为要求、维护独立 CASE、写回确认后的需求与任务；应用实现、应用测试和可选复审各走自己的入口。frontmatter 和元数据格式由公共构建合同拥有。

沿用 PDR 的 Bash、Read、Glob、Grep、Write、Agent、AskUserQuestion 工具集合，并为 Case 的既有反证职责声明 WebSearch。Write 用于已有语义输入和外审材料；正式 Plan 通过约定的 writer 保存，CASE 按 [Case Artifact](#case-artifact-and-publication) 的按同一主键保存步骤写入。Agent 只用于公共 Case 复核协议约定的只读独立意见。用户选择先运行 `/plan` 时，由当前会话按 [Benefits From](scripts/resolvers/gen-benefits-from.md#flow) 加载并执行，再用返回的正式 Plan 继续。各宿主按 frontmatter 规则保留或移除工具声明。使用宿主原生工具，工具不可用时按公共合同处理。

## Flow

```text
Same-run return → Same-run Continuation → first unfinished step; do not repeat entry
User-requested new review → invocation mode below
Invocation mode
  ├─ Managed single-stage → assigned Plan → verified CASE and full review → Plan, tasks and main record → return receipt to parent
  ├─ Autoplan inline → latest shared PLAN_TEMP + retained phase inputs → prepare/save/read CASE → counter-evidence and independent review → full Case Section → actual CASE, phase result and task input → Engineering / Autoplan
  └─ Standalone → follow the standalone flow below
Standalone:
Build-time: templates and manifest → shared build / host generation / freshness checks
  ├─ Claude → generated main document and complete Section with its read pointer
  ├─ Codex / AGY → the same Section inlined and shared host metadata
  └─ Invalid inputs or stale generated output → shared build / check failure
Runtime entry → Preamble → Base Branch Detect → Prior Decisions → load Capture Decisions immediate rule → exact Plan selection (required)
  ├─ NO_PLAN → Benefits From
  │    ├─ Exact returned Plan and successful strict readback → revision preparation below
  │    └─ Waiting, stopped or no formal Plan returned → shared outcome; do not begin Case review
  ├─ Automatically selected Plan does not match the goal → NO_PLAN branch
  ├─ User asks to list Plans, rejects the selection or requests an older Plan without an exact new path → shared candidate selection / waiting branch
  ├─ Invalid Plan or ownership / read failure → report and stop
  └─ Exact complete Plan snapshot → prepare this review's PLAN_TEMP → strict readback
       ├─ Preparation or readback failure → stop; published Plan unchanged
       └─ System audit: TODO read → repository evidence and review history
            ├─ Current code evidence unavailable → state the actual evidence limits
            ├─ Required source or review-record error → stop; error is not absence
            └─ Review history → use actual relevant evidence in this review
Read upstream Plan fields, failure modes, tasks, design constraints and approved images
  ├─ Exact phase-task run ID → existing batch reader
  ├─ Cross-phase tasks needed in standalone → SOURCE_PLAN_TEMP → aggregate-staged → read source view
  │    └─ Preserve the working snapshot; clean only the source view after successful consumption
  ├─ Optional source absent, including Engineering results → do not invent it or require that review first
  ├─ Mockup references conflict with confirmed scope → Plan Handoff; end this standalone run; after source publication start a new Case entry on the same formal Plan
  ├─ Image unavailable → retain confirmed semantics; state unverified visual scope
  └─ Wrong ownership or required-source read failure → report and stop
Case preparation in the main template, before the Review Section
  → resolve the formal Plan by project and plan_key → read the complete existing CASE by project and plan_id
  → after successful source / CASE intake (including confirmed CASE absence), read the complete BDD rules from skills/bdd/SKILL.md before drafting
  ├─ Wrong reference, missing referenced CASE or unreadable CASE → report and stop; do not select another record
  ├─ Existing readable CASE → preserve valid content and user edits; express confirmed changes
  │    └─ Malformed or outdated content → inspect actual errors and resolve necessary findings under existing authority
  ├─ Both CASE and reference absent → express confirmed behavior in the complete first body
  └─ No applicable behavior → explain and stop publication; no placeholder or completion record
Complete body / source / mockup-association / permission checks for this save
  ├─ Invalid or unauthorized → resolve the blocking finding or wait; do not save or claim readiness
  └─ Valid and authorized, including unchanged text → savePlanCase checks and reuses or writes the record → readback / comparison / recheck
Counter Evidence → Case Independent Review of the latest full Plan revision and actual complete CASE
  ├─ Active invocation → wait for its real terminal result
  ├─ Unavailable / single-source / two-source result → existing protocol and actual limitations
  └─ Actual returned findings → retain evidence for the corresponding primary checks; no automatic Plan changes
Load Review Section → Anti Shortcut → Prior Learnings
  ├─ Learning search failure → shared failure handling → continue full behavior review with the stated limitation
  └─ Full structure, source, coverage and semantic checks, including relevant outside findings
       ├─ Confirmed requirements need no new decision → express them accurately in CASE
       ├─ Zero findings → show actual scope and evidence; do not invent issues
       └─ Each real finding → one user decision
            ├─ Apply → adopt the confirmed change
            ├─ Keep → retain current behavior and the accepted reason
            ├─ Defer → keep the decision needed before implementation in openQuestions; no invented Then or complete-coverage claim
            ├─ Other-owner change, including removal of openQuestions when its last question is resolved → Plan Handoff; stop dependent review/publication and preserve actual saved results
            ├─ Outside-Plan work → separate existing Add / Skip / Build decision
            │    ├─ Add → retain for later TODO publication
            │    ├─ Skip → no task or TODO write
            │    └─ Build → accept the work in this Plan; include actual implementation tasks
            └─ No answer or question failure → shared waiting / failure branch; no assumed approval
       For Apply, Keep, Defer or Build within Case authority: update only changed, permitted Plan fields → strict readback; for affected CASE content → complete checks → same-path save → actual readback and recheck
Final consistency check: actual complete CASE, latest complete Plan, confirmed decisions, tasks and remaining issues
  ├─ New requested change or mismatch → affected checks and authorized same-path saves/readbacks → recheck
  ├─ Required decision unanswered or unlawful result → wait or stop under the owning rule
  └─ Consistent lawful result, including explicitly deferred issues → stage only this review's implementation tasks; zero-task input if none
       → read complete Plan revision → publish the same formal Plan → strict readback
       → publish phase tasks → strict read and compare under the Case branch; missing publication-time commit evidence pauses only the dependent handoff
       → write accepted TODOs in normal sessions; when host Plan Mode forbids writing project-root TODOS.md, retain approved proposals as unsaved and continue closeout
       → completion summary → Review Log
       → one render-report with this run's unresolved items and applicable cross-model comparison → display Dashboard → publish shared Plan report → strict readback
       → Capture Learnings (optional write error: report it, skip that record) → exact-path handoff
Handoff
  → state whether new behavior/scope changes affect earlier Engineering and its QA checklist
  ├─ Engineering recommendation enabled → ask the applicable next-step / finish choice and wait
  ├─ Engineering recommendation disabled → omit Engineering; no remaining choice → explain completion
  └─ Existing explicit next-step choice → honor it without asking again
  → Section self-check → Exit Check → write retained approved TODOs after actually exiting Plan Mode when previously forbidden → give the selected next command
User stops the review → stop subsequent writes; preserve actual saved CASE and state unfinished work
Shared-node branches → execute the linked public Flow / Branches
Applicable durable decision at any step → Capture Decisions → resume that step under its public success / failure rules
Other save, publication or readback failure → owning failure rule; preserve successful results
Same-run continuation:
  confirm project / branch / caller and the exact formal Plan when obtained, retained decisions, inputs, outcomes and stored records
  ├─ Prerequisite offer or Plan call unfinished → original choice and invocation; shared outcome before Case review
  ├─ Missing identity or necessary evidence → NEEDS_CONTEXT; no guessed success or approval
  ├─ Unreadable required file / invalid claimed result → actual error; stop dependent work
  ├─ Readable malformed CASE awaiting correction → original error handling, not absence
  ├─ Current content differs → show differences; existing authority and affected rechecks
  ├─ Required answer missing → existing waiting rules; answered choices remain answered
  ├─ Invocation active → await original terminal result; completed → consume it once
  ├─ Unconfirmed write → report uncertainty; only the owning tool's supported retry
  ├─ Writer succeeded / reader pending → only same-path readback and comparison
  └─ Proven step complete → first unfinished stopping point; cleaned successful inputs are not recreated
Explicit new review → new formal-Plan intake and revision, same-path CASE reviewed afresh
Source-owner handoff ended the run → new entry after source publication; never revive its abandoned draft
Section or exit check incomplete → finish the missing work; no false completion
```

本图与下表定义本 Skill 的业务分支与构建消费边界；构建分支只在构建时执行。公共节点展开到 Shared Building Blocks 所列合同；公共提问、宿主、取证和保存失败分支不在本 Skill 重定义。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Autoplan inline | 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾 | 共用准确 Plan 和最新工作稿；Case 阶段保存并读回同一实际 CASE；续做由父级定位 | 无本轮合法且完成应做复核的 CASE 就停依赖工程，不以已有记录、历史任务或旧结论顶替 |
| 受管单阶段 | 按 Invocation Modes 执行完整主审，交接由父控负责 | 正式 Plan 保留前序任务，批次仅发布本阶段任务，按 [Tasks Section](scripts/resolvers/gen-tasks-section.md#branches) 核对 | 交出读回结果和发布时独立提交依据；缺项保留原批次号，只补未完成步骤 |
| Entry and shared context | 前言、基线、已有决定依次取得，再载入即时记录规则 | tier 2；通用基线分支；Prior Decisions 与 Capture Decisions | 不提前读取 Learning 或 TODO，不重写公共失败处理 |
| No Plan | 交既有前置 Skill 提议 | 仅 NO_PLAN 时引用 Benefits From；用实际返回的准确正式 Plan 和完整严格快照继续修订准备 | 停止、等待或没有正式 Plan 时不开始 Case；选择或读取错误不进入提议 |
| Automatic target mismatch | 自动选中的 Plan 与当前目标不符 | 按公共选择规则取得 NO_PLAN，进入对应分支 | 不自行列候选或猜目标 |
| User requests candidate selection | 用户要求列出 Plan、指出所选 Plan 有误或要求旧一份，且未指定新准确路径 | 按公共候选选择规则等待 | 用实际选择继续，不自行换文件 |
| Invalid source | 区分来源错误与来源缺席 | 严格 reader 失败即报告并停止 | 错项目、坏 Plan、坏任务批次不变成空历史 |
| Revision preparation | 新一轮选定并严格读取正式 Plan 后准备唯一业务临时稿；同轮已有稿不重建 | prepare-revision 返回准确 PLAN_TEMP，随后 read-revision | 完整工作快照；正式 Plan 尚未修改 |
| Revision preparation failure | 不进入后续评审或准备用例 | 报告准备或读回的实际错误，按既有工具规则处理 | 不声称准备成功，不改正式 Plan |
| System audit | 修订成功后读 TODO，再取仓库证据和评审历史 | TODO read；基线差异、提交、项目约束及相关生产调用 | 只把相关 open 项和实际证据用于本轮，不以当前实现替代目标需求 |
| Code evidence limits | 如实说明当前源码取证的限制 | 按实际仓库调查结果说明已核实和未取得的证据 | 不要求必须已有实现；不把未取得的证据说成已检查 |
| Review history | 历史只作本轮审查证据 | 按公共归属和时间窗口消费准确 Plan 的相关记录，如实说明缺席、未决、顺序、时效和提交变化 | 实际需求问题进入本轮检查；读取错误仍停止 |
| Task inputs | 当前快照与独立阶段任务批次分别消费 | 用 `read <run_id>` 读取交接批次；独立跨阶段用 SOURCE_PLAN_TEMP；Autoplan 使用本轮保留输入 | 正式 Plan 和业务 PLAN_TEMP 不被来源聚合覆盖；失败不清诊断 |
| Conflicting mockup scope | 不删减校验输入或补取消功能的场景绕过冲突 | 依 Plan Handoff 先由需求所属流程把尚未发布的范围决定写入正式 Plan，再由 PDR 同步引用；独立入口结束旧轮，来源正式写回后从同一 Plan 新建修订；Autoplan 回所属阶段更新共享稿 | 旧独立 PLAN_TEMP 退出发布用途；来源未统一不保存依赖 CASE，不代写批准图 |
| Optional source or image absent | 可选材料不补造；没有工程结果不要求先工程评审；图片不可用保留语义 | 实际读可取得图片，否则说明限制 | 路径检查不冒充读图，错误不当作缺席 |
| Existing CASE or absent CASE | 已有则先读全文；记录与报告链接都无才从确认要求起草 | 主模板按实际完整 CASE 完成准备检查及获准修正，按同一主键保存读回，再进入外部意见和完整主审 | 删除或改写取消行为及旧标记，保留有效内容和用户修改；错引用、已引用的记录缺失或不可读时停止依赖步骤 |
| Malformed readable CASE | 原文问题进入结构检查 | 保留真实内容和检查结果，再按发现处理 | 不当作缺席，不靠重建记录掩盖问题 |
| No applicable behavior | 不编造场景 | 说明不适用并停止发布 | 不把构建、提交或文件清单转成 BDD |
| Preparation and Section intake | 主模板按 [BDD Contract](bdd-doc.md) 完整读取规则，完成用例准备、反证和独立复核，再进入完整分段 | 分段开头先反捷径再经验，之后完整行为检查 | 保存与外部意见不代替主审；Learning 搜索失败沿公共出口继续，说明实际限制 |
| Existing clear requirement or zero findings | 不制造新需求问题 | 表达已确认行为；零发现列出实际覆盖与证据 | 不重复已答复决定，不省略检查 |
| Finding decision | 一项真实发现对应一次提问 | Apply、Keep、Defer 或 Build 涉及允许字段的实际变化时，写回同一修订并严格读回；CASE 受影响时再完整检查、按同一主键保存并复查 | 未答复不擅改，已答不重问；Plan 只写实际改变字段的完整正文 |
| Deferred decision | 保留真实未决 | 实施前仍需决定的内容写入 openQuestions，说明缺少的行为决定 | 不填猜测的 Then，不称完整覆盖 |
| Other-owner change | 停止依赖评审与发布，不越权 | 按 Plan Handoff 交准确正式 Plan、受影响原文、真实决定及未发布状态；最后一个未决问题解决后，由 Formal Plan 所有者移除空节 | 独立旧稿不再发布或自动合并；已存 CASE 保留并说明与正式来源的实际差异 |
| Outside-Plan work | finding 内逐项取得独立 TODO 决定 | Add 延后写；Skip 不写；Build 合入 Plan 后复查 | 不自动实施，不重复问已经回答的决定 |
| Counter-evidence and independent review | 用例准备及保存读回后、完整主审前调用 | 三家宿主均先由本家全新子代理盲审，再按调用方式交父控或用 `parax-agent.ts --host <host>` 做带上下文复核，依公共协议保留 `host`、`agent` 和实际来源；真实意见交给相应主审检查 | 保留既有次数；不伪造已完成主审结论，不拿旧 Plan 复核 |
| Final consistency or stop | 主审结束核对实际用例、Plan、决定和任务；新变化回受影响检查 | 一致且合法才进入发布；用户停止则停后续写入 | 已存 CASE 保留，不假称回滚或完成 |
| Deferred or retained finding | 只保存合法且有明确来源或决定的内容 | 逐项 Defer／Keep 的未决及理由进入 Plan 和实际结果 | 必需问题未答仍等待；不把保存当 clean |
| CASE publication | 首次及后续每次获准修改均先检查完整正文，再保存同一有效记录 | Case Artifact 的校验、SQLite 事务内保存正文与全文索引、实际读回与复查 | 保存后仍须完成主审；外审和工程使用同一份已保存的 CASE 正文 |
| Invalid or unauthorized save | 不写 CASE 记录 | 先处理结构、完整关联、来源或授权问题 | 不写非法正文等待末尾修补，不扩大局部权限 |
| Phase tasks, including zero | 只输出本轮发现和确认决定产生的任务 | 独立调用先暂存、发布并读回 Plan，再发布阶段任务批次，按 `run_id` 严格读回 | 不继承旧任务；本轮无工作时使用零任务输入，批次仅含 `empty-run` |
| Accepted TODOs | 仅写已选 Add 的项目 | Plan 与阶段任务成功后使用公共 add；[宿主 Plan Mode 禁止写非 Plan 项目文件](scripts/resolvers/preamble/gen-plan-mode.md#flow)时，保留 Add 决定并说明尚未保存，继续完成摘要、日志、看板、报告和 Exit Check，实际退出 Plan Mode 后再按原决定写入 | Skip、Build 不重复写；不阻塞退出检查，写入前和失败均不冒称成功 |
| Summary and review records | 正式产物成功后显示实际摘要，再写日志 | 同一轮问题与未决计数交公共 write；外部意见使用真实来源 | 不抄设计评分，不另估数字，不把保存成功当 clean |
| Review report | 与其他规划评审共用收尾 | Review Log 成功后一次生成、展示 Dashboard、发布并读回 Plan 报告 | 同一 Plan、同一组记录；唯一末尾 Review Report，保留 CASE 链接 |
| Durable decision capture | 本轮形成适用长期决定时使用入口载入的即时规则 | 消费公共保存结果后继续当前业务步骤；失败沿公共出口处理 | 不延后到收尾，不把未确认结果说成已保存 |
| Partial publication failure | 如实区分已保存和未完成 | 执行对应公共失败规则；续做按原停点补剩余步骤 | 不声称跨步骤回滚或整轮完成，不重放已确认成功写入 |
| Same-run continuation | 确认同项目、分支和调用者；已取得 Plan 时核对其准确路径 | 按 Same-run Continuation 的原路径、决定、输入、结果及实际内容逐项定位停点 | 不重选目标、重建已有稿、重问已答决定或重复已完成检查 |
| Writer succeeded, reader pending | 只补原 reader 和比较 | CASE、业务 Plan、阶段任务、报告分别按原引用、批次号或临时路径严格核对 | 已发布的 Plan 按正式引用读取，不复活已清理业务稿 |
| Invocation active or terminated | 等原终态，消费原有效结果或所属降级 | 仅确知未派发才派发；已完成日志不重复追加 | 不因中断多跑外审，不把无返回当未启动 |
| Missing evidence or unconfirmed write | 缺必要证据用 NEEDS_CONTEXT，未知写入按真实失败说明 | 列明缺失路径、决定、输入、计数或结果；只用所属工具原本支持的重试 | 完成状态按实际执行结果判断；成功清理的已消费输入不重造 |
| Changed content or invalid claimed result | 不用旧结论覆盖实际内容 | 差异沿既有授权和受影响复查；所需文件不可读或完成结果非法则报错停依赖 | 尚待审查的可读坏 CASE 仍能进入错误审查，不被误作缺席 |
| New review | 用户明确重新发起才开始新轮 | 新选正式 Plan、准备修订，重读同归属 CASE 并完整检查 | 不沿用旧轮通过结论；来源交接已退出发布的旧稿不再用于续做 |
| Learning and handoff | 报告成功后按门槛处理经验，再交准确路径并给适用工程建议 | Capture Learnings；Completion and Verification | CASE 供 Implement 使用，工程先读回并校验完整 CASE，再参考适用内容 |
| Next-step choice | 未关闭工程建议时给工程与结束选择；关闭时不列工程 | 按公共提问规则等待；已有明确选择不重问，没有适用下一步则说明结束 | 有选项时等选择，无选项时直接自查和退出；交付所选入口的准确命令 |
| Earlier Engineering | 本轮确认的需求或行为变化未被旧工程结论和清单覆盖时提醒 | 未关闭工程建议时推荐重评，不代写其产物 | 仅格式或措辞变化不一律要求重跑 |
| Section self-check and exit | 交接后自查分段，再执行公共退出检查 | 漏读或漏做先完成；按实际日志、报告和快照检查 | 实际读取分段并完成应做检查 |
| Template and host generation | 使用公共构建，不手写生成版本 | manifest、指针或内联、路径与 Skill 调用名改写、工具声明、元数据及新鲜度检查 | 三家宿主消费同一业务，公开入口统一为 plan-case-review |

## Revision Preparation

入口依次展开公共前言、基线检测和项目决定读取，载入 `{{CAPTURE_DECISIONS}}` 的即时规则，然后使用 `{{PLAN_SELECTION_POLICY:required}}`，构建上下文中的 Skill 名为 `plan-case-review`。选择优先级、候选展示、相关性检查和宿主分支归公共选择合同。

只有选择实际返回 `NO_PLAN` 时才引用 `{{BENEFITS_FROM}}`，按 [Benefits From](scripts/resolvers/gen-benefits-from.md) 消费用户选择和实际返回。使用公共流程严格读回的准确 `PLAN_FILE` 及完整 `PLAN_SNAPSHOT` 继续本节修订准备，不重新默认选择；停止、等待或没有正式 Plan 时不开始 Case 评审。选择或读取错误按真实错误处理，不进入前置提议；自动选中的 Plan 与当前目标不符时，按公共选择规则进入 `NO_PLAN`；用户要求列出 Plan、指出所选 Plan 有误或要求旧一份，且未指定新准确路径时，按公共候选选择规则等待。

新一轮选定准确的 `PLAN_FILE` 并完成 `read-published` 后，在系统审查和准备用例之前，使用既有命令准备本轮唯一的业务临时稿；继续原轮次时先按 [Same-run Continuation](#same-run-continuation) 定位停点，已有业务稿不重复创建：

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
```

保留命令实际返回的 `PLAN_TEMP`，不自己拼临时路径，不改变选定的 `PLAN_FILE`。立即严格读回完整临时稿，并以返回的完整对象更新当前工作快照：

```bash
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

准备或读回失败时报告实际错误，停止后续步骤；正式 Plan 不变。成功后，本轮确认的需求修改与任务暂存都使用同一个 `PLAN_TEMP`，逐次修改后严格读回；确认发布时写回同一份正式 Plan，成功后的临时稿清理由现有发布命令负责。

## System Audit

修订准备成功后、CASE 来源整理和已有 CASE 读取之前，按 [PDR System Audit](plan-design-review-doc.md#pdr-04) 的公共位置读取 TODO 并取得仓库证据。TODO 使用 read 模式，只把与当前 Plan 有关的 open 项作为证据，不在这里新增或完成待办。随后使用现有仓库工具调查相关生产入口、调用者、直接依赖和已有行为。

审查当前完整 Plan 快照、`CLAUDE.md`、当前分支相对 `BASE_BRANCH` 的差异、最近十五个相关提交及与本需求有关的现有实现和测试约束。基线必须来自本轮公共检测。代码是核对实现现状与约束的证据，不因现有实现如此就把它写成目标要求；新需求尚无实现时如实说明。无法取得当前代码证据时如实说明，不编造已经检查过的结果。

历史评审使用既有 `parax-review-log.ts read` 的严格读取结果，按 [Dashboard](scripts/resolvers/gen-review-dashboard.md) 的 Plan 归属和时间窗口消费，只把当前准确 Plan 的相关记录作为本轮审查证据。缺席、未决、顺序、时效和提交变化如实说明；其中具体的需求问题进入本轮检查与 finding 处理，本轮仍须逐项检查。读取错误仍报告并停止，不当作没有历史；此处只读取证据，不提前调用 `render-report`。

向用户说明本轮准确 Plan、比较基线、相关 open TODO、已有行为及来源限制和已有评审状态。系统审查围绕当前需求行为及相关仓库证据展开。

## Upstream Consumption

取得准确 `PLAN_FILE` 后，使用 `read-published` 返回的完整 `PLAN_SNAPSHOT`。需求正文、两类失败模式、当前任务、设计文字及批准图片记录均来自完整严格快照。主审完成修订准备后，以 `read-revision` 的完整结果继续评审，不用正式记录的旧正文覆盖工作稿中已经确认的修改。CASE 按 [Case Artifact](#case-artifact-and-publication) 从准确 Plan 身份定位，再单独读取全文。

来源中没有的可选内容不补造。需求评审结果、设计节点、批准图和工程失败模式都只有存在且适用时才消费；推荐顺序中工程尚未运行属于正常情况，不要求先生成工程产物，也不读取 QA 清单来反向定义 BDD。必要来源不可读、归属不符或严格解析失败时停止，不把错误当作缺席或改换文件。失败模式描述现状和风险，预期行为以确认的需求为准；`TEST?=no` 也遵守这条规则。任务的 Verify 只有描述可观察且符合当前确认范围的行为时才进入用例；构建命令、文件边界和提交要求不转成 BDD。旧任务、旧用例、图片或已有实现不自动覆盖 Plan 已确认的目标，也不恢复已取消的功能。

Approved Mockups 表达当前 Plan 仍采用的完整图片目标，不收录纯历史图片。范围决定已写入所用 Plan、已有图片记录仍与之冲突时，交 [PDR UI Scope](plan-design-review-doc.md#pdr-05) 按原决定和原 writer 处理；范围尚未正式写回时，独立入口按 [Plan Handoff](#plan-handoff) 先交需求所属流程。即使没有 UI 也须同步原引用。独立入口按 [Plan Handoff](#plan-handoff) 结束本轮后续评审与发布，旧业务稿退出发布用途；Autoplan 由父级在共享稿中回所属阶段处理。功能范围以已确认的决定为准；来源未统一时不保存依赖它的 CASE。

上游交付准确阶段批次号时，用现有 `parax-phase-tasks.ts read <run_id>`，消费完整 metadata 和 tasks，核对准确 Plan 归属。不把 Plan 路径传给阶段批次读取命令。

独立调用需要跨阶段任务时，先用 `parax-plan.ts prepare-revision "$PLAN_FILE"` 创建来源视图，把该次返回的准确临时路径另存为 `SOURCE_PLAN_TEMP`；不得覆盖主审已有的 `PLAN_TEMP`，也不把整段命令输出当作路径。再执行：

```bash
bun "${PARAX_ROOT}/bin/parax-phase-tasks.ts" aggregate-staged "$PLAN_FILE" "$SOURCE_PLAN_TEMP" || exit $?
bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$SOURCE_PLAN_TEMP" || exit $?
```

从返回的修订快照消费聚合任务。准确 Plan、最近提交、各阶段最新结果、排序和去重由原聚合器处理。保留当前完整 Plan 快照；这个来源视图不发布，也不成为主审输出任务；本轮需求和任务仍在 `PLAN_TEMP` 中修改。消费成功后只清理本轮 `SOURCE_PLAN_TEMP` 及其 `.original` 基线，不清理主审的 `PLAN_TEMP`；失败保留诊断并停止。

Autoplan 中前序阶段任务尚未正式发布时，直接读取编排保留的本轮需求、适用设计任务语义输入，以及它们的真实发现与决定；字段沿同一任务输入合同。不用历史任务批次或基于正式 Plan 的 `SOURCE_PLAN_TEMP` 代替本轮输入。最新完整业务正文始终来自共用 `PLAN_TEMP`；阶段交接只读取前序保留输入，不覆盖、清理或当成本阶段任务输出。

用 `mockupPaths` 按原顺序把 `approvedMockups[].path` 映射为本地路径，实际打开可取得的图片。CASE 标记保留原键（绝对路径、相对路径或资产 ID）。图片不可取得时以 Plan 已明确的语义为准，说明未完成的视觉检查，不猜像素、不把限制写成通过。

来源整理核对准确归属、已有完整 CASE 和已确认要求。已有记录先读全文，保留有效内容和用户修改；已取消行为、旧图片标记及可读格式错误都作为本轮真实问题；准备阶段处理阻止合法保存的事项，其余带入完整主审。只有记录和报告链接都不存在才从已确认需求起草。引用归属错误或记录不可读时停止，不换目标。没有适用行为时说明并停止发布，不制造场景或完成记录，不自动删除旧记录。来源整理后在主模板完成用例准备、保存与读回，再取得外部意见，之后进入 Review Section。

## Plan Handoff

独立入口需要 PDR 或其他生产者更新正式来源时，结束当前 Case 的后续评审与发布，交准确正式 Plan、受影响原文、真实决定和未发布状态。旧 `PLAN_TEMP` 不再用于发布，不交成其他 Skill 的正式输入，也不自动合并。所属流程完成正式写回后，下一次 Case 从同一准确正式 Plan 重新进入并准备新业务稿；来源归属交接后，旧稿的发布流程到此结束。

涉及批准图的范围变化尚只在本轮讨论或未发布稿中时，交接明确说明，由需求所属流程先把已确认的范围写入正式 Plan；PDR 再同步受影响的批准图引用。旧 Case 稿不为交接强行发布。已保存 CASE 保留，其与当前正式 Plan 的差异如实说明，后续读取实际内容重新检查。必要诊断、同轮续做及临时输入清理沿所属既有规则处理。

Autoplan 内由原父级按最早受影响阶段在同一共享稿中处理。尚未接受的 User Challenge 不提前改变范围、图片引用或对应 CASE 行为。

## Case Preparation and Independent Review

来源、归属及已有 CASE 全文读取就绪后，在主模板准备本轮实际用例，位置对应 PDR 在 Review Section 前准备自身产物的阶段。准备正文前完整读取 `${PARAX_ROOT}/skills/bdd/SKILL.md`，共用的行为写法、抽象层级、场景质量与正文格式引用 [BDD Contract](bdd-doc.md)；本 Skill 的完整需求覆盖、保存位置、Plan 关联和发布顺序按本合同执行。已有正文保留仍有效内容和用户修改，按最新已确认需求表达本次完整用例；只有 CASE 记录与报告链接均缺席时才从已确认需求起草。可读坏格式或过时内容按原文检查，必要修正遵守既有 finding 决定和授权，不以重建记录掩盖问题。正文仍有格式或来源问题时，处理必要决定或报告阻塞，不伪造 Then 或占位场景。

准备阶段按 [Case Artifact](#case-artifact-and-publication) 检查本次完整正文、准确来源、完整批准图关联和权限；检查通过后，即使正文未变也将完整正文交给 `savePlanCase` 校验，由服务决定复用或写入，再实际读回、全文比对并复查。此时只说明本轮产物已经准备，完整行为覆盖与主审尚未完成。

场景结构、语言、编号及示例边界引用 [BDD Case Body Format](bdd-doc.md#case-body-format)。每个场景至多一条 `parax-visual-target` 视觉标记，单独占一行；Markdown 围栏和 doc-string 中的示例视觉标记不参与图片关联，也不因示例标记误报未知图片。

`parax-case-validate.ts <plan-or-case-body.md>` 保留单个输入和校验职责：本次完整正文直接检查；正式 Plan 输入先严格读取准确 Plan，再按 [Case Artifact](#case-artifact-and-publication) 用 `(project_id, plan_id)` 取得 `parax-case://<slug>/<plan_key>` 对应的独立用例并检查。命令只负责校验。图片关联使用现有 `checkCaseVisualTargets(caseBody, approvedPaths)`；图片列表来自所用最新严格 Plan 快照的完整 `approvedMockups`，保留全部路径以发现遗漏。主审准备及保存使用最新业务修订，正式 Plan 输入的校验使用正式快照。空列表不要求视觉关联，须清除旧标记；没有图片不免除已确认文字行为。整份覆盖须做行为评审，应用测试须有实际执行结果。

实际用例准备就绪后，先引用 `{{COUNTER_EVIDENCE}}` 检查当前遗漏疑点，再引用 `{{PLAN_CASE_ADVERSARIAL_REVIEW}}`。位置对应 [PDR Outside Voices](plan-design-review-doc.md#design-outside-voices)：在自身产物准备后、完整主审前取得独立意见。输入是最新完整 Plan 修订、同一实际保存 CASE 的完整正文和准确路径；不使用旧正式 Plan 或其他 Plan 的用例。两路共同材料、盲审与带上下文的顺序、预检、等待、降级和结果字段仍由 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 定义。带上下文的一路只补入当时已经取得的准备观察、真实决定和待核问题，不伪造尚未完成的主审结论；盲审不带这些分析或另一份外审结果。

保留真实外部结果及限制后再进入完整主审。意见供主审核实，不授予修改权限或直接判定通过；不可用仍沿公共协议保留主审，按实际结果说明外部意见及共识。

## Behavior Review

主模板在进入本节前完成用例准备、反证和独立复核。按宿主规则读取完整 Review Section，分段开头依次展开 `{{ANTI_SHORTCUT}}` 与 `{{PRIOR_LEARNINGS}}`，之后才开始完整行为主审；位置对应 [PDR Review Entry](plan-design-review-doc.md#pdr-10)。取得的经验逐条核实并用于实际检查；搜索失败沿公共出口继续本轮检查，并说明实际限制。

主审读取最新完整 Plan 修订和同一实际 CASE，检查所有已确认行为的覆盖，以及适用的正常、边界、错误、状态转换、场景独立性、重复和矛盾。逐场景按 [BDD Scenario Rules](bdd-doc.md#scenario-rules) 核对表达质量和需求抽象层级。每条场景有实际来源；每条适用要求有覆盖或明确未决原因。无发现时说明实际检查范围和来源证据，不省略检查或凑问题。

把准备阶段留下的待核问题和外部意见放进相应检查，逐条依据当前来源判断，不把模型意见直接写成需求。真实 finding 按下一节取得决定，涉及变化时沿同一路径保存、读回并重查受影响内容。仅表达已确认要求不重复询问；完成用例准备、单次保存、外部意见收集或机器结构检查后，仍须执行本节的整份覆盖与语义判断。

## Finding Decisions and Plan Writeback

按 [PDR Findings and Decisions](plan-design-review-doc.md#pdr-12) 的位置处理发现：一项真实 finding 对应一次 AskUserQuestion，给准确原文、来源、影响和建议，再让用户决定应用、推迟或保留当前行为。即使修正看似明显，也不跳过尚未取得的决定；未答复时停在该项，提问失败与会话分支遵守公共规则。已确认要求直接用于表达场景，不包装成新需求问题，也不重复已经回答的决定。仅补齐场景或改善表述不改 Plan 需求正文。

| Confirmed content | Existing Plan field |
|---|---|
| 行为处理规则和状态变化 | `recommendedApproach` |
| 输入、权限和边界限制 | `constraints` |
| 验收标准变化 | `successCriteria` |
| 共同前提变化 | `premises` |
| 明确不做的行为 | `nonGoals` |
| 明确接受的风险 | `risksAndDrawbacks` |
| 尚未决定的问题 | `openQuestions` |

若本次决定解决了 `openQuestions` 的最后一个问题，按 [Plan Handoff](#plan-handoff) 将决定交给 [Formal Plan](plan-doc.md#formal-plan) 所有者移除空节。Case 不向 `update-base` 传空值，也不使用 `replace-base` 重写整份基础正文。其余允许的字段修改在同一个 `PLAN_TEMP` 中逐项更新。每次读取最新完整快照，只给 `update-base` 实际改变字段的完整合并正文，不套 reader 的 `planBase` 或 `sections` 外壳。立即 `read-revision` 核对，成功后才完整检查并保存受影响的同一 CASE、读回复查；Plan 写读失败不继续相关 CASE 保存；Finalize 不把基础字段重写一遍。不得机械地把 Given 全部写入 Premises、Then 全部写入 Success Criteria。

不改标题、Supersedes、恢复点、原始独立评审证据、其他评审失败表、批准图片或其他阶段文件。需要改变这些内容或核心问题范围时，报告归属，不代替其生产者作决定。

范围外的工作在当前 finding 内单独取得 TODO 决定，参考 PDR 逐项使用 Add、Skip、Build：Add 保留获准提案，等正式 Plan 和任务成功后交公共 TODO writer；Skip 不写；Build 经确认合入允许的 Plan 字段并复查，真实实施工作进入本阶段任务。场景序号不充当 TODO 的永久发现身份；身份规则由 TODO 合同拥有。

## Case Artifact and Publication

完整用例保存于 `parax_cases`，每个 `(project_id, plan_id)` 至多一条记录。`lib/services/case.ts` 负责读写，`path` 为 `parax-case://<slug>/<plan_key>`，用于交接和报告链接。已有记录即使报告尚无链接也返回正式引用和完整正文；仅记录与链接都缺席时返回 `null`。错链、悬挂链接、实际读取错误按失败处理。相同内容复用原记录。盲审和带上下文复核的共同输入块使用同一份已保存的完整 CASE 正文。仅在复核需要文件时将正文写入本轮临时目录一次，两路共用同一绝对路径，读完后清理临时副本；正式引用始终不变。

CASE 正文由现有 BDD 场景组成。首次正文可合法保存时就保存，后续每次获准修正更新同一有效记录。Plan 业务修订、只读任务来源视图、原有语义输入和 Plan 工作稿写入所用的内部临时文件各保留原职责；外审与工程消费本节规定的同一实际 CASE。没有明确行为时不创建空记录或占位场景。

主审与可选复审共用以下一次保存步骤：

1. 读取当前完整 CASE（首次不存在除外），保留有效内容和用户修改，依据最新完整严格 Plan 整理本次完整正文；需要修改允许的 Plan 字段时先完成该 writer 和严格读回。
2. 保存前检查完整 BDD 结构、完整 `approvedMockups` 的图片关联，以及本次修改的授权、来源和语义；不过滤图片路径来放过错误。尚未合法或超出授权时先处理阻塞，不写入非法正文等待末尾修补。
3. `savePlanCase` 在事务前按所传严格快照校验完整 BDD 结构和全部批准图原键的关联，接受合法的 CRLF 正文，保留原换行，拒绝 NUL。事务内按项目和正式 Plan 主键读取旧记录，核对报告中的 CASE 引用；正文相同则复用，否则将正文和全文索引一起写入。返回 `{path,body}`。
4. 主审或复审用 `readPlanCase` 按正式方案读回实际记录，与本次保存回执保留的 `body` 全文比对，复查结构、全部图片关联及受影响语义。通过后只清理本次保存新建的临时 `CASE_INPUT`，保留正式 CASE、待核输入和失败诊断。续做沿用原决定及执行结果。
5. 后续主审、反证、独立复核、展示和工程均消费同一份已保存正文。一次保存及复查不代替整份覆盖、语义主审或独立复核，也不自动产生 clean 结论。

完整主审及逐项决定完成后，读取实际完整 CASE 和最新完整 Plan，核对最终行为、图片关联、任务来源与真实未决，再进入 Tasks and Review Results。用户提出新的变化或发现不一致时，回到受影响检查，按原授权按同一主键保存并重新核对。必需决定尚未回答时仍等待；已明确 Defer／Keep 的事项如实保留，只有合法且有来源或确认依据的行为可以保存，不称完整覆盖或强判 clean。用户中途停止时停止后续业务 Plan 和最终结果发布，已保存 CASE 保留，不删除或恢复旧内容。写入或读回失败停止后续依赖，按 Same-run Continuation 区分成功、未确认与待读回，不承诺跨步骤回滚。

Plan 与 CASE 的关联使用现有评审报告中的 `Plan Case Review` 行：Findings 单元格除实际结果外还包含 Markdown 链接 `[<plan_key>](<parax-case://<slug>/<plan_key>>)`，显示正式 Plan 的 `plan_key`，目标为 CASE 正式引用。报告列、状态和末尾标记由公共报告拥有。机器消费者按项目和正式 Plan 主键读取 CASE，核对已有报告链接，不搜索“最新 CASE”，不根据报告表格猜归属。其他评审重写统一报告时保留或重新生成同一链接。

首次主审可在报告尚无链接时保存对应 CASE；已有记录先读全文再修订，链接错指其他 CASE 时报错，不自动换目标。只有对应记录和引用都不存在才是没有 CASE；记录已存在时即使报告收尾尚未成功，也不得忽略它。后续消费者遇到链接断裂、记录不可读或结构错误时须报告实际问题。报告发布读回及剩余收尾完成后才交接整轮结果，失败按真实停点说明。

## Tasks and Review Results

受管单阶段按[调用方式](#invocation-modes)保留前序任务。独立调用和内联时，最终 `Implementation Tasks` 整节只暂存本轮发现和用户确认的最终决定产生的实施任务，不复制、追加或合并传入 Plan 或以前评审的任务，不按每个场景造任务。拒绝、延期、生成用例、评审和报告本身不列作应用实施任务；本轮确实无工作时使用原有零任务输入，即使传入 Plan 已经有任务也不继承。

沿用 [Tasks Section 的 Case 分支](scripts/resolvers/gen-tasks-section.md#branches)：暂存任务，严格读取完整修订，发布同一正式 Plan 并读回，再以 `plan-case-review` 发布阶段任务。用回执中的 `run_id` 读回，与本轮输入及正式 Plan 核对。提交只与发布时点已有的独立依据比对；缺此依据时说明提交待核，保留批次号、读回结果和输入，只暂停依赖它的完整交接。所需核对成功后将批次号和任务交给完成摘要；清理输入失败单独报错，已确认的结果仍可交付。

Plan 与任务成功后，普通会话先写获准 TODO，再在会话中显示完成摘要：准确的已保存产物、实际检查范围、需求变化、本轮任务、发现、未决及复核限制。仅当[宿主 Plan Mode 禁止写非 Plan 项目文件](scripts/resolvers/preamble/gen-plan-mode.md#flow)时，保留已批准的 Add 提案并明确说明尚未保存，继续完成摘要、评审记录、看板、报告、经验和 Exit Check；实际退出 Plan Mode 后再沿原决定调用既有 `add` 写入并按实际回执报告。摘要在会话中展示；已有 `unresolved` 和 `issues_found` 使用本轮真实结果，后续日志、看板和报告不另估一套数字。

完成摘要之后写实际评审记录。主审使用公共 `write` 和已有 `unresolved`、`issues_found`、`clean` / `issues_found` 规则；即使有场景未通过也须记录本轮真实问题，clean 按主审结果判定。外部意见使用既有 `outside-voice` 字段、准确 Plan 和当前阶段归属，只有有效意见才写，单路共识为零。

之后依次执行 Review Dashboard、Plan File Review Report、Capture Learnings。长期决定使用入口载入的即时规则，在形成时按公共合同处理。Dashboard 与报告使用同一次 `render-report`；Case 主审是统一报告的一行，不另出报告。按 [Plan Report](scripts/resolvers/gen-plan-file-review-report.md#flow) 发布同次报告并严格读回，保留其他评审结果，最后一节为唯一的 `## PARAX REVIEW REPORT`。

CASE、业务 Plan、任务、TODO、账本和报告是有先后关系的保存步骤，不承诺跨步骤原子事务。按各公共机制已有失败规则处理；保留真实成功结果，不重放已确认成功的写入，不在失败后继续声称完整交接。长期决定记录的失败沿公共即时规则回到发生决定的当前步骤，不跳过尚未完成的评审。

## Same-run Continuation

同一轮续做采用 PDR 已有的准确停点、成功不重放及证据不足停止规则。继续前确认同一项目、分支和独立、受管单阶段或 Autoplan 内联的调用关系；已取得正式 Plan 时核对准确 `PLAN_FILE`。尚在前置提议或借用 Plan 时，沿原决定和原调用继续公共流程，取得正式 Plan 前不开始 Case 评审。再用保留路径、真实答案、原输入、命令结果及严格快照定位第一个未完成步骤。不自动切分支或重选目标；Autoplan 内联由原父级按其 [Same-run Continuation](autoplan-doc.md#same-run-continuation) 处理，不转成独立 Case 收尾。

`PLAN_TEMP`、只读 `SOURCE_PLAN_TEMP` 和报告修订各用原临时路径。业务 Plan 发布后按正式引用读取，无需保留发布命令已清理的工作稿。操作成功看实际回执，用户批准看原决定，不按文件存在、目录日期或进度文字推断。

| Stopping point | Retained evidence | Handling and execution | Verification |
|---|---|---|---|
| Prerequisite offer or Plan call unfinished | 原用户选择、实际调用结果及已返回路径 | 按 Benefits From 继续原停点，取得正式 Plan 后再进入修订准备 | 不重问已答选择，不重跑已完成的 Plan，不把尚未交付的 Plan 当作已有输入 |
| Plan selected, revision not prepared | 原准确 Plan 及成功 read-published | 仅尚未建立时 prepare-revision，再严格读取 | 不重选 Plan 或重建已有业务稿 |
| Revision prepared, preparation or review unfinished | 原 PLAN_TEMP、实际 CASE、准备检查与用户决定 | 从准备、外部意见或完整主审的实际停点继续 | 不跳过未完阶段；已回答不再问，当前未答仍等待 |
| Plan field written, readback pending | 原字段输入、真实决定及成功结果 | 只 read-revision 并比较，再处理受影响 CASE | 不重写已成功字段 |
| CASE saved, readback or recheck pending | 准确 CASE、本次输入、决定及成功结果 | 用 `readPlanCase` 读回原记录，比对并检查结构、全量图片关联和受影响语义 | 不重写已成功正文，不以保存代替复查 |
| CASE prepared, outside advice or primary review unfinished | 实际正文、Plan 快照及准备和调用结果 | 先补未完反证及外部意见，再接完整主审的覆盖、语义与发现处理 | 成功步骤不重复，外部意见不代替主审 |
| Independent review pending, active or terminated | 原预检、共同材料、实际调用及结果 | 确知未派发才派发；已派发等待原终态；已结束沿原协议消费或降级 | 不额外派整轮，不改变既有两路顺序、必须性或降级 |
| Final consistency check unfinished | 实际完整用例、最新 Plan、逐项决定及任务 | 只补核对；新变化回受影响检查，必需问题未答仍等待 | 按实际逐项决定核对，不用旧结论覆盖当前内容 |
| Tasks staged, business Plan unpublished | 当前业务稿、准确任务输入、真实逐项决定与最终核对结果 | 只补未完严格读回或发布，保留任务时机 | 必需决定或一致性未完成不发布，不重写已成功字段 |
| Business Plan published, readback pending | 正式路径和成功发布结果 | 只 read-published，成功后进入阶段任务 | 不重发旧业务稿 |
| Phase tasks published, comparison pending | 原发布回执中的 `run_id`、完整任务输入和结果 | 按原 `run_id` 读取批次，按 [Tasks and Review Results](#tasks-and-review-results) 补未完成的核对；缺发布时点的提交依据时保留输入 | 不因中断另发一批任务 |
| Some approved TODOs saved | 原输入、sourceKey、返回 ID/state/changed 和 check 结果 | 核对实际结果，只做未完成批准项 | 不重问 Add，不重复已存条目 |
| Summary or review records partly complete | 冻结计数、真实来源和成功回执 | 只补未完主审、外声记录或后续报告 | 不重复成功的 Review Log、外声、Decision 或 Learning |
| Report generated, not staged | 原完整 REVIEW_OUTPUT 及 reportPath | 需要时显示同次 Dashboard，再用同一报告输入 | 不重新读 Ledger 生成另一份报告 |
| Report revision staged, publication unfinished | 原报告稿、报告输入及严格快照 | 仅补未完成的报告 writer、reader 或 publication | 不混用业务稿和报告稿 |
| Report published, cleanup or completion unfinished | 成功发布结果及正式 Plan 读回 | 先补未完成读回，成功后按原规则清理，再接经验、交接、自查和退出 | 不重造已经成功消费并清理的输入 |

writer 已确认成功而 reader 未完成时只补读回；没有成功结果时说明未确认，不擅自重写。仅沿所属工具明确支持的重试：阶段任务沿原调用使用保留输入，按 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 用发布器返回的 `run_id` 读回核对；TODO 使用原输入及 sourceKey；成功日志不再次追加。

缺继续当前步骤所必需的准确路径、决定、原输入、计数或最后成功证据时，用既有 `NEEDS_CONTEXT` 说明缺项。按原规则成功消费并清理的输入不重造，也不只因已清理就判缺上下文。必要文件不可读或拟交付的完成结果不合法时报告真实错误并停依赖；尚待审查的可读坏格式 CASE 仍走原错误审查分支。实际内容与保留材料不符时展示差异，沿原授权和受影响复查处理，不用旧结论覆盖当前内容；无法确认归属或决定则停止。

上下文不清时使用前言已有 Context Recovery：严格列出现有检查点，合法结果才提示恢复；当前工作清楚则跳过。长流程按原规则考虑保存上下文。正常停止说明最后成功步骤、已变产物和未完成事项；异常终止来不及说明时只认实际保留证据，不补造回执。

已有且仍有效的答案继续沿用；提问工具失败、默认推荐或沉默不代替批准。用户明确重新发起评审才重新选择并严格读正式 Plan、准备新业务稿、重读同归属 CASE 并完成本轮检查，不继承旧轮计数和通过结论。Plan Handoff 已结束的旧轮不按本节复活。所有剩余步骤完成后才按公共状态交付；长期决定记录沿公共即时规则处理，失败后继续原业务步骤。

## Completion and Verification

报告发布并严格读回后按 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md#flow) 处理经验，无长期经验照实说明，写入失败报原错并跳过该条。交接准确的 Plan、CASE 引用与阶段任务 `run_id`，说明实际需求变化、检查范围、未决问题、外审来源和限制。用公共完成状态区分完成、顾虑、受阻和缺上下文，实现和测试各留凭证。交接后可选 `/case-review` 复审。仅独立调用按 [PDR Handoff](plan-design-review-doc.md#pdr-24) 和手动推荐链提问：`skip_eng_review=false` 时用公共格式给出准确引用，等待用户选择运行 `/parax:plan-eng-review` 或结束；true 时省略工程。沿用已有选择，无选项时说明结束并直接自查。完成 Section self-check 和 Exit Check 后再给所选命令。

用户曾先做工程评审，而本轮确认了需求、行为边界或验收要求的实质变化（包括取消 UI、删减功能）时，说明旧工程结论和已生成的 QA 清单可能未覆盖当前范围，未关闭工程建议时推荐重新工程评审，由用户决定。仅 BDD 格式或措辞整理不一律要求重跑。Case 不更新工程失败模式、工程记录或 QA 清单。

交接之后执行 Section self-check，再引用 Exit Check。Claude 必须已经读取索引指向的完整生成版 `sections/review-sections.md`；其他宿主必须执行主 Skill 内联的同一分段。核对完整用例检查、真实用户决定、独立复核的实际结果或不可用处理、CASE／Plan／任务发布及统一报告都已按实际路径执行。发现漏读或漏做时回到缺失步骤，不凭记忆直接宣布完成。日志和报告的退出条件由公共 gate 检查。

## Template and Host Wiring

| Source | Responsibility and order |
|---|---|
| `skills/plan-case-review/SKILL.md.tmpl` | 下列入口与收尾按独立调用列出；受管单阶段按父控指派进入，Autoplan 内联沿用父级工作稿与输入。frontmatter；同轮返回先按 [Same-run Continuation](#same-run-continuation) 定位并直接继续首个未完成步骤；新评审入口依次执行 `{{PREAMBLE}}`；`{{BASE_BRANCH_DETECT}}`；标题及 `{{PRIOR_DECISIONS}}`；`{{CAPTURE_DECISIONS}}` 即时规则；`{{PLAN_SELECTION_POLICY:required}}`；仅 NO_PLAN 时 `{{BENEFITS_FROM}}`，消费实际返回的准确 Plan 或停止／等待结果；修订准备与读回；系统审查中的 `{{TODOS_POLICY:read}}` 及按公共规则只读的评审历史；上游来源、归属及已有 CASE 全文读取；完整读取 BDD 写作规则；用例准备、完整保存检查与按同一主键保存读回；`{{COUNTER_EVIDENCE}}`；`{{PLAN_CASE_ADVERSARIAL_REVIEW}}`；保留实际意见后展开 `{{SECTION_INDEX:plan-case-review}}` 和明确触发的 `{{SECTION:review-sections}}`；分段返回后 Section self-check；`{{EXIT_PLAN_MODE_GATE}}`；宿主原先禁止写根 `TODOS.md` 时，实际退出 Plan Mode 后沿原决定写入已批准提案 |
| `skills/plan-case-review/sections/review-sections.md.tmpl` | 内联在任务输入就绪后交回父级；受管跳过提问，回主模板完成自查、退出与暂缓写入后返父控。`{{ANTI_SHORTCUT}}`；`{{PRIOR_LEARNINGS}}`；完整用例检查及对应外部发现核实；每项决定后的按同一主键保存复查；实际 CASE、最新 Plan、任务与未决的最终一致性核对；`{{TASKS_SECTION_EMIT:plan-case-review}}`；Plan 发布读回；`{{PHASE_TASKS_PUBLISH:plan-case-review}}`；`{{TODOS_POLICY:add}}`；完成摘要；`{{PARAX_REVIEW_LOG}}`；`{{REVIEW_DASHBOARD}}`；`{{PLAN_FILE_REVIEW_REPORT}}`；`{{CAPTURE_LEARNINGS}}`；准确路径交接及适用下一步提问和等待 |
| `skills/plan-case-review/sections/manifest.json` | 登记同名 Skill 的 `review-sections`，指向 `review-sections.md`；自然语言触发条件为实际用例准备及反证、独立复核已按真实结果结束，即将进入完整行为主审 |

分段、递归占位替换、前言等级校验、Skill 调用名改写、安装路径、frontmatter 中的工具声明和元数据直接遵守 Shared Building Blocks 中的构建合同。Claude 的主文档和分段由同一模板源生成；Codex 和 AGY 在主文档内联同一分段并由公共构建器生成自己的元数据，不手写第二份业务流程。源码模板、三家宿主生成文件和索引同步，生成新鲜度由已有只读检查验证。清单或参数非法、分段缺失或生成内容过期时，按公共构建或只读检查报错，不跳过分段，也不手改生成文档掩盖错误。

公开 Skill 名为 `plan-case-review`，内部 `PLAN_CASE_ADVERSARIAL_REVIEW` 沿用公共合同。消费者、阶段和宿主入口登记由既有构建规则管理；接口不足时报告准确缺口并停止相关依赖。

## Shared Alignment

[Plan Design Review](plan-design-review-doc.md) 提供入口、产物准备、外部意见、主体评审和收尾的顺序参照；[Plan](plan-doc.md) 提供正式计划的容器与修订约定。需求与工程评审的已发布内容只是本轮适用来源，不用它们的调用时机替换 PDR 顺序。[Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md) 和 [Design Review](design-review-doc.md) 的适用产物按各自输入、修改权限及交接约定使用。

本表规定本 Skill 使用的既有能力及调用位置。公共能力的内部规则由所链接的独立合同定义，Case 按本表提供输入并消费实际结果。

| Responsibility | References | Case position and boundary |
|---|---|---|
| PREAMBLE / tier 2 | 八个入口及公共 Preamble | 入口；Question Format、Context Recovery、Completion Status 使用前言的适用分支，按前言执行 |
| BASE_BRANCH_DETECT、PRIOR_DECISIONS | Plan Review、PDR 的基线检测；各入口的决定读取 | 前言后、Plan 选择前；基线用于仓库调查，决定作为约束 |
| PLAN_SELECTION_POLICY、BENEFITS_FROM | 工程评审的正式 Plan 入口及公共选择、前置提议合同 | 使用 required / plan-case-review；仅 NO_PLAN 时交前置提议，用实际返回的准确 Plan 和严格快照继续修订准备，停止或等待时不开始评审 |
| prepare-revision、read-revision | Formal Plan 与 PDR 的唯一修订 | 新轮选择成功后立即准备并读回唯一业务修改稿；同轮沿原稿续做 |
| TODOS_POLICY:read | PDR 系统审查及 TODO Policy | Case 在修订成功后、来源整理和核心检查之前读取 TODO |
| Review history | PDR 历史取证及公共归属规则 | Case 在系统审查时使用相关证据；如实说明缺席或过期，具体问题进入本轮检查 |
| SECTION_INDEX、SECTION | PDR 在产物与外部意见之后进入 Review Section；公共 Sections | 实际用例准备、反证和独立复核结束后进入完整主审；同一清单和宿主消费机制 |
| ANTI_SHORTCUT、PRIOR_LEARNINGS | PDR 的 Review Section 入口 | 分段内先反捷径，再读取核实经验，之后完整行为主审；用例准备仍在分段之前 |
| Design inputs and ownership | PDR、Consultation、Shotgun 的 Plan 写回；HTML、Design Review 的只读 Plan 边界 | 从当前 Plan 消费已确认的设计文字和批准图片，按原生产者权限交接所需修改 |
| BDD writing rules | [BDD Contract](bdd-doc.md) 的行为写法、抽象层级及质量标准 | 用例准备前完整读取；保存和 Plan 关联按 Case Artifact 执行 |
| Finding decisions、update-base、read-revision | PDR 的逐项确认后修订 | 每项真实发现取得决定后立即合入允许字段、严格读回后完成同一 CASE 的保存与复查；不把未确认意见写成需求 |
| TODO decisions | PDR 的逐项决定及产物后写入 | 决定放在对应 finding 内；Add 留待产物成功后写入，Skip 不写，Build 合入本 Plan 后复查 |
| Counter-evidence and independent review | PDR 在独立产物准备后、主体检查前取得意见；Case 专用公共协议 | 用例准备后先反证再独立复核，真实结果进入主审；保留 Case 双路、共同材料和降级规则，不伪造准备阶段尚无的主审结论 |
| TASKS_SECTION_EMIT | PDR 及公共 Tasks Section | 本轮真实任务在正式 Plan 发布前暂存；独立和内联不继承旧任务，没有工作使用既有零任务输入 |
| publish-revision、read-published | Formal Plan 与 PDR | 主审和逐项决定结束后核对实际用例、最新 Plan 和任务，再发布同一 Plan 并严格读回 |
| PHASE_TASKS_PUBLISH | PDR 的发布顺序及严格读回 | 正式 Plan 成功且严格读回后发布 `plan-case-review` 任务批次，保留 `run_id` 并完整比对 |
| TODOS_POLICY:add | PDR 产物后的 TODO 写入 | Plan 和阶段任务成功并读回后，只写已经选 Add 的提案 |
| Completion Summary、PARAX_REVIEW_LOG | PDR 产物后汇总及公共日志的 Case 分支 | 正式产物和获准 TODO 之后显示摘要，再交真实计数给通用 write；不复制设计评分或工程 mode |
| CAPTURE_DECISIONS | 公共 Capture Decisions 的 Case 分支 | 入口载入即时规则；后续在适用长期决定形成时调用，消费结果后回到当前业务步骤 |
| REVIEW_DASHBOARD、PLAN_FILE_REVIEW_REPORT | PDR 及公共报告合同 | 同一次 render-report；先展示再发布；保留准确 CASE 链接，Case 外审不扩入规划 Outside Voice 汇总 |
| CAPTURE_LEARNINGS | PDR 及公共 Learning | 报告发布并读回后、交接之前；没有长期经验不造记录 |
| Handoff、Section self-check、EXIT_PLAN_MODE_GATE | PDR 收尾及 Recommended Manual Flow | 交准确产物并取得适用下一步选择；已有选择不重问，没有适用下一步就说明结束；重要行为变化提醒旧工程可能过期；再自查和退出，只给命令 |
| Skill Build、Sections、Host Documents | 八个入口及其独立构建合同 | 同一模板源、manifest、指针或内联、宿主生成与新鲜度；不写第二套宿主业务 |
| Independent CASE | Case Artifact；PDR 在主体评审前准备真实产物、后续沿同一位置修改的分工 | 按项目和正式 Plan 主键定位 CASE；准备阶段先保存读回，主审逐项修正同一记录；外审与工程读同一实际内容 |
| Same-run continuation | PDR Failures and Recovery；实际调用的公共保存与 Context Recovery 合同 | 按原输入、决定、成功回执、实际记录与文件补未完成步骤；成功不重放；缺证据停止；新评审与来源交接分开 |
| Optional case-review | Design Review 的实际产物审查、授权修正和复查分工；Case Review 合同 | 只评审或获准按同一主键保存修正，不改 Plan、任务、主审记录或报告；仅续做自身检查与保存 |

## Verification

| Contract area | Required evidence |
|---|---|
| Public entry and timing | 二级前言、基线、已有决定、即时决定规则、required 选择、唯一修订、系统审查的准确先后；TODO 不提前，Learning 不在入口；NO_PLAN 调用现有前置提议，使用准确返回的 Plan 继续，取消、等待或没有正式交付时不开始 Case；选择结果和失败按公共合同消费；历史只作证据，具体问题进入本轮检查 |
| Source consumption | 完整严格 Plan；独立调用按 `run_id` 读取阶段任务批次，或使用只读聚合视图，Autoplan 使用本轮保留输入；可选内容有且适用才读，无工程结果不阻断；CASE 是供实现与验收使用的产品行为用例，产出与测试实现、执行证明分开；失败模式不被当作目标错误；图片取得与未取得如实区分；业务稿不被来源视图覆盖 |
| CASE ownership and review | 正式 Plan 身份派生唯一路径，不用临时稿名；同一 Plan 一份 CASE；重跑保留有效内容和用户修改；无行为不造场景；坏引用、不可读与可读坏格式分开处理；完整结构、覆盖、语义与图片关联；doc-string／围栏内示例标记既不误报也不计覆盖；用例准备前完整读取 [BDD Contract](bdd-doc.md) 所规定的规则，主审继续按规则核对；用例准备和首次合法保存先于外部意见及 Review Section；完整行为主审晚于分段经验 |
| Findings and questions | 一项真实发现一问；未答复等待；Apply／Defer／Keep 和 Add／Skip／Build 按实际决定处理；只修改获准字段，其他生产者产物不变 |
| Scope cancellation and references | 取消部分功能时更新同一 CASE，保留有效场景与用户修改；有 UI 到无 UI 时由 PDR 先同步获准移除的引用；本次保存与正式校验都取对应最新 Plan 的完整图片列表，不过滤路径、不凑旧功能场景；未确认、无适用行为及来源未同步均如实停止相关发布；独立来源交接结束旧轮，旧 PLAN_TEMP 不再发布，新入口读已同步正式来源；Autoplan 在同一共享稿中回所属阶段。 |
| Independent review | 最新完整工作稿和同一实际完整 CASE；调用位于准备及反证之后、完整主审之前；真实来源、公共协议返回的共识计数、单路和不可用处理；意见进入主审，次数沿公共协议，不伪造已有主审结论 |
| Publication | 首次及每次获准修正前完整检查，按同一主键保存读回复查；完整主审及逐项决定后核对实际 CASE，再暂存本轮任务、发布读回 Plan、发布比对阶段任务、获准 TODO、摘要和日志；零任务不继承历史，停止保留已存 CASE |
| Same-run continuation | 逐个停点验证原稿不重建、writer 成功只补 reader、检查与外审不重放、已答不重问、成功日志不再追加；未确认写入不猜，缺必要证据用 NEEDS_CONTEXT，内容变化按原授权复查，成功清理输入不重造；新轮与来源交接不复活旧稿 |
| Autoplan and optional review | 父级保留共享稿、原恢复点、阶段输入及原次数，Case 阶段保存、工程读回同一记录，拒绝保留真实产物但不发 Plan／最终主审结果；可选复审只续做自身检查与授权保存，按该入口的实际输入和权限执行 |
| Reporting and completion | 实际计数、即时决定规则及失败后继续原步骤、同次 Dashboard／Report、准确 CASE 链接、报告后经验；按开关推荐工程，实质变化提醒旧工程及清单可能过期；交接后分段与退出自查，部分保存失败不冒充回滚或完成 |
| Template and host wiring | 与上表逐占位核对参数、调用者及位置；manifest 与触发；Claude 完整读取、Codex 和 AGY 同一正文内联；生成新鲜度及公开入口统一为 plan-case-review；公共分支按所属合同执行 |

正文、流程图、分支表、公共调用表和模板接线必须逐项对应；同时须与 Shared Alignment 所列相关流程及公共工具合同对照。记录归属、正式引用、固定节点和字段同时核对生产与消费；孤儿审计覆盖失去调用的入口、模板、代码、脚本及测试，不用测试调用保活生产代码。

结构、命令行为与模型语义分别验证，先查同类测试，只运行本 Skill 及直接交接的定向场景。付费须另行批准；同一版免费与获准付费各完整通过两轮才算实现完成。失败、跳过、未执行、缺失事件或只有文档检查都不算运行通过，不拼凑不同版本的结果。测试隔离与真实认证边界按项目约定执行；不把公共工具的独立验证当作本 Skill 已经完成。
