# Plan Review Contract

## 1. Scope

`/parax:plan-review` 评审一份已经存在的正式 Plan：先挑战前提、比较方案、决定范围，再逐项检查架构、错误处理、安全、数据流和交互、代码质量、测试、性能、可观测性、部署、长期走向和界面，最后按宿主规则处理外部意见。已有适用决定直接沿用，仍需取舍的实质问题按调用方式逐个决定，接受的修改写回同一份 Plan。它不写代码，不改 Plan 的身份，不增加 `Supersedes:`。

## Invocation Modes

[受管单阶段](orchestration-doc.md#m4-automatic-modes)：`auto` 或 `autopilot` 指定正式 Plan，完整执行本阶段。方案、模式和发现等范围内的常规取舍按 `auto_policy` 处理，逐项把决定和理由放入 `events`，替代手动提问和等待。越界、缺权或需本人接受风险时停下交父控，不代签。外审走[父控交接](scripts/resolvers/gen-planning-voice-protocol.md#managed-review)。本阶段自行发布 Plan 修订、阶段任务，主记录用 `parax-review-log.ts write` 写带 `via: "autoplan"` 的扁平对象，替代独立入口的事务包装。回交发布回执与 `ui`，由父控派下一步。

独立调用时执行本文完整流程，包括逐项用户决定、三家宿主在主体检查后的单份 Outside Voice，以及本入口自己的发布和交接。作为 Autoplan 阶段时，完整调查、范围判断、十一项检查、失败模式和任务职责不变；入口选择、修订准备、决定分类、发布与退出按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary)。只读取共用最新 `PLAN_TEMP`，保留本阶段准确任务语义输入；需求外部复核在前提、备选和范围判断之后、十一项检查之前执行 Autoplan 双路规则，不再执行独立入口末尾的单份复核。最终回到 Autoplan，不启动本入口的下一 Skill 选择。下面的独立入口顺序不在编排中重复执行。

<a id="contract-relations"></a>

## Contract Relations

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan](plan-doc.md#formal-plan) | 正式 Plan 的生产者及结构规范 | 本 Skill 原地修订同一 Plan，不改 title、Supersedes 或恢复点 |
| [Plan Eng Review](plan-eng-review-doc.md#3-entry-and-plan-revision) | 工程评审消费者 | 读取同一 Plan 已确认的范围、方案、约束、验收要求和七列 Failure Modes；不读 Plan Direction，也不要求本评审先运行。本 Skill 不改对方的五列 Eng Review Failure Modes |
| [Plan Design Review](plan-deisgn-review-doc.md#pdr-03) | 设计评审消费者 | 从同一 Plan 严格快照取得已确认的需求、范围和验收条件，再做自己的 UI 判断与设计评审；本 Skill 保留已有设计节点，不另造设计输入文件 |
| [Plan Case Review](plan-case-review-doc.md#upstream-consumption) | 手动可选的产品行为用例消费者 | 从同一最新版 Plan 读取目标行为和需求失败模式；按交接的 `run_id` 单独读取阶段任务批次；手动链由用户选择，不作为独立工程评审前置；Autoplan 按自身合同包含 Case |
| [Design HTML](design-html-doc.md#html-3-1) | Plan Direction 消费者 | 按它自己的规则读取同一 Repo、Branch 的方向产物 |
| [Design Review](design-review-doc.md#review-flow) | 实现后的页面审查 | 有 UI 范围时提醒实现后运行；不在本轮评审页面 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 本轮实施任务的生产与后续读取 | 在 Plan 工作稿中暂存本轮完整任务，正式 Plan 发布读回后发布独立阶段批次，交接 `run_id`；其他阶段改写 Plan 任务节点时保留该批次 |
| [Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 评审结果的共同展示 | 发布与真实记录成功后消费同一次 render-report；后续评审按准确 Plan 汇总，保留其他评审及独立 CASE 的实际引用 |

借用 `/parax:plan` 梳理需求及完成其适用独立复核、Spec Review，只引用 [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md)；结果回到同一工作稿，正式发布和交接由父流程负责；重梳复核的实际统计在公共重梳步骤中记录，父流程不重复写。本轮只修订已有 Plan。交接时用户选中某评审后才启动它。

<a id="contract-dependencies"></a>

## Contract Dependencies

这里只规定本 Skill 何时调用、传什么、把结果用在哪里。公共正文、模式内部流程、执行器、格式、错误分支和宿主差异归各独立合同；需求重梳的执行范围由其专用公共合同定义，其余公共能力原样引用，不重定义通用构建或复核机制。

| Contract | Call Site / Input | Result Use |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | 入口，plan-review、tier 2 | 公共环境和规则 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 每个业务决定 | 使用真实回答，不重写格式和工具失败处理 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 需要恢复或结束时 | 上下文证据与真实完成状态 |
| [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)、[启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose) | 调查与项目入口 | 来源分级和统一项目身份 |
| [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) | 前言之后 | Phase 1 和后续差异比较使用真实基线 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 评审规则之前 | 有效决定作为本轮约束 |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | Phase 1，plan-review 模式 | 得到唯一准确 Plan 与严格快照；没有 Plan 时停止并推荐 `/parax:plan` |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | Phase 1 read；Plan 和阶段任务发布后 add | 对照待办；写入用户已经决定的条目 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Landscape Check 后、分段索引前，plan-review | 核实后用于本轮评审 |
| [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) | Phase 2 问题定义需要重梳时；提供同一 Plan 和最新工作稿 | 完整梳理、适用独立复核、Spec Review 后采用真实改动；同一工作稿严格读回；重梳步骤按实际复核结果记录统计，父流程不重复写 |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md)、[Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md) | Phase 2 的前提、复用、理想状态和方案结论，plan-review | 用实际反证和置信度说明发现；条件、隐私决定和展示分级只引用公共合同 |
| [Plan Direction](scripts/resolvers/gen-plan-direction.md) | Phase 1 直接用既有 latest/read 读取历史；Phase 3 扩展提案决定后、实现决定前展开生成步骤 | 历史内容仅作适用证据；本轮传愿景和逐项决定，严格结果用于 Phase 4、Outside Voice 及 HTML 交接 |
| [Sections](scripts/resolvers/gen-sections.md) | 索引；Phase 3 后按宿主方式取得完整 review-sections 正文 | Claude 读取分段指针目标，Codex 和 AGY 使用内联正文；完整执行十一项检查和收尾 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | Phase 4 开头，plan-review | 约束本轮评审交付，不另定公共正文 |
| [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | Section 11 适用时，在本项检查前引用 consumer；使用最新严格 PLAN_SNAPSHOT | 项目设计规范严格结果与同次 Plan 设计节点用于设计一致性检查，只读不写 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 接受修改后 emit；正式 Plan 发布后 publish，均为 plan-review | 仅使用本轮接受的可实施工作，保留实际阶段任务产物 |
| [Outside Voice](scripts/resolvers/gen-outside-voice.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | Phase 5，严格 PLAN_TEMP 和本轮 Plan Direction | 实际结果、逐项决定与计数交 Phase 6，不另定执行器和降级规则 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | Plan、阶段任务、TODO 发布后，plan-review | 提供冻结的主审计数、模式、范围数及实际外部结果，保留事务返回值 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 入口在 Prior Decisions 后展开，plan-review；贯穿全程，Ledger 成功后执行方向摘要 | 长期决定形成时即时记录；收尾另记本轮范围、方案和结论摘要 |
| [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | 决定摘要后，同一准确 Plan | 展示实际看板并使用同次返回的报告，随后判断下一步 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 下一步选择后、实际交接前，plan-review | 只处理值得长期保留的本轮经验 |
| [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | 主模板末尾，plan-review | 依真实 Ledger 和报告结果结束 |
| [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 主模板与分段构建 | 生成宿主产物，不重写其内部规则 |

<a id="flow"></a>

## 2. Flow

公共步骤只标调用位置；其内部选工具、失败处理、字段和宿主分支直接见 [Contract Dependencies](#contract-dependencies)，不在这里另定一套。

```text
Invocation mode
  ├─ Managed single-stage → assigned Plan → reviewed revision and tasks → phase record → return receipt and ui to parent
  ├─ Autoplan inline → latest shared PLAN_TEMP → full Plan Review with Autoplan decisions and early outside voices → retain phase inputs → return to Autoplan
  └─ Standalone → follow the standalone flow below
Standalone:
Preamble → Base Branch Detect → Prior Decisions → Capture Decisions（贯穿流程）→ 评审规则
  → Phase 1 选择 Plan、准备唯一修订、保留返回路径并严格回读、系统审查与历史方向读取、UI 范围、已预选扩展时调查风格参考、Landscape、Learning
  → Phase 2 前提挑战、按需完整重梳及适用独立复核和 Spec Review（公共步骤记录实际统计）、采用候选、复用分析、理想状态、方案确认
  → Phase 3 选择范围模式 → 此时才选扩展则补查并报告风格参考 → 逐项范围决定
      EXPANSION / SELECTIVE → Plan Direction → 实现决定
      HOLD / REDUCTION → 按模式深度表继续
  → 取得完整 review-sections 正文（Claude 读取分段；Codex 和 AGY 使用内联）→ 按最新工作稿判断 UI 范围
  → Phase 4 十一项检查（Section 11 适用时先引用 Design System Policy:consumer）、逐项决定、写入并回读
  → Phase 5 三家宿主按 Outside Voice 处理，交一份结果或 null
  → Phase 6 Required Outputs、TODO 决定（选 Build 后更新受影响的展示）、Completion Summary
  → Plan 发布并回读 → 阶段任务 → TODO（受限计划模式保留提案，退出后写入）→ Ledger → 决定摘要
  → Dashboard → Review Report → 用户选择下一步 → Learning
  → Section self-check → Exit Plan Mode Gate → 宿主原先禁止写根 TODOS.md 时退出后保存已批准提案 → 执行已选交接或结束
```

### Branch Paths

```text
Autoplan inline → 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾
形成长期决定 → 按入口 Capture Decisions 即时记录，收尾方向摘要另行执行
没有适用的正式 Plan → 停止并推荐先运行 `/parax:plan`
已取得准确 Plan → 准备同一份 Plan 的唯一修订，保留返回的准确路径后严格回读
修订准备或首次严格回读失败 → 停止，不写后续产物和记录，保留已有修订及诊断
Plan 内容单薄 → 把缺失内容列为评审问题
Plan 带 Supersedes → 说明它是修订过的 Plan
历史方向存在 → 按返回的方向编号严格读取，仅作为适用历史证据
没有历史方向 → 继续评审，不补造方向记录
历史方向查询或读取失败 → 报告实际错误，略过依赖该证据的判断，继续其余评审
发现 UI 范围 → 记录 UI_SCOPE=yes
没有 UI 范围 → 记录 UI_SCOPE=no，说明 Section 11 不适用
已有搜索拒绝则略过；Autoplan 先沿用父流程许可 → 搜索可用或不可用 → 搜索后综合，或说明不可用后跳过
问题定义需要重新梳理 → 沿公共合同完成梳理、适用独立复核、Spec Review 和候选决定，不替换当前 Plan
重梳拒绝、加载失败或未采用 → 保留工作稿继续
重梳复核不可用 → 说明限制，沿公共出口处理候选；不改写旧记录冒充本轮结果
重梳 Spec Review 统计 → 公共步骤按实际复核结果记录，父流程不重复写
重梳采用基础字段、新证据或草稿顾虑 → 只更新对应已有字段，保留其他内容及决定审计；更新或回读失败则停止
本轮已明确选定同一具体方案 → 沿用；其余情况停在 Phase 2 等用户选择
只有一个方案成立 → 说明其他方案为什么不成立
用户预选扩展 → Phase 1 调查风格参考，进入 Phase 2 前报告；Phase 3 才选扩展 → 选定后补查并报告；非扩展不查
用户已明确范围模式 → 直接采用，不重复询问
用户尚未明确范围模式 → 推荐并请用户选择
SCOPE_EXPANSION → 逐个决定扩展提案
SELECTIVE_EXPANSION → 先检查基线，再中立地逐个挑扩展
HOLD_SCOPE → 不加功能，完整检查现有范围
SCOPE_REDUCTION → 只保留最小可交付范围，其他延期
SELECTIVE 或 HOLD 超过复杂度阈值 → 质疑是否能用更少部件达到同一目标
扩展提案 ACCEPTED / DEFERRED / SKIPPED → 分别进入当前 Plan、已决定 TODO、NOT in scope
缩减提案未获接受 → 保留原有范围，不把该功能写入 NOT in scope
扩展类模式 → 引用 Plan Direction，消费严格结果
非扩展类模式 → 不生成 Plan Direction
本轮已有 Plan Direction 且后续决定改变愿景或范围 → 更新同一方向产物再继续
检查项没有问题 → 说明 No issues 后继续
检查项有实质问题 → 沿用已有适用决定；仍需取舍的逐项提问，按用户决定修改 Plan
接受修改 → 写入同一 PLAN_TEMP 并立即严格回读
节点写入或严格回读失败 → 停止，正式 Plan 不变，保留暂存输入和诊断
接受的决定改变 UI 范围 → 按最新工作稿更新 UI_SCOPE，按模式深度表补查或重查 Section 11
Section 11 适用 → 检查前引用 Design System Policy:consumer，消费项目设计规范严格结果和同次 Plan 设计节点
Section 11 不适用 → 不执行本项设计系统读取，按模式深度表继续
失败模式为空或非空 → 移除本节或整节替换七列结果
三家宿主按公共步骤处理外部意见 → 单份真实结果或 null 交给 Phase 6
外部意见导致用户接受新修改 → 写入后按最新范围补查或重查受影响检查项
TODO 已经决定延期 → 直接交发布后的 TODO 写入步骤
其他 TODO 候选 → 逐项选择 Add、Skip 或 Build
TODO 选择 Build → 加入本轮 Plan 和任务，按最新范围补查或重查，展示受影响的最终输出
正式 Plan 发布失败 → 停止，不写后续产物和记录
正式 Plan 已发布、严格回读未完成 → 只补读同一正式 Plan
正式 Plan 发布并严格回读 → 阶段任务、TODO、Ledger、决定摘要、看板和报告
计划模式下有已批准但尚无权限写入的 TODO → 保留产物和决定并说明尚未保存，继续 Ledger、看板、报告和 Exit Plan Mode Gate，实际退出后再按原决定写入
公共持久化或报告步骤失败 → 按对应公共合同处理
工程和设计评审都适用 → 手动链优先推荐设计，再按用户选择处理 Case 和工程
尚无适用 Case 结果且本轮未决定 → 提供 BDD 评审选项；已有适用结果或明确选择时尊重原选择，不重复问
skip_eng_review=true → 不推荐工程评审
已有评审早于本次改变 → 说明旧工程结论与清单可能过期，按开关推荐适用重评，不自动执行
SCOPE_REDUCTION 的交接 → 不推荐完整设计评审；已确认取消影响旧批准图时，提供 PDR 原引用更新选项
交接选择评审或先不跑 → 完成本轮收尾后，按当前宿主已有方式传入准确 Plan 并执行所选 Skill，直交 Case 时一并传阶段任务回执中的 `run_id`，或按用户选择结束
未完整取得分段正文就写总结 → 按宿主方式取得全文后据此重做评审
准备退出 → 记录经验并执行公共退出检查
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Autoplan inline | 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾 | 共用 Autoplan 的准确 Plan、最新工作稿和最终关口 | 不重选 Plan、不重复外审、不提前发布或退出；完整需求检查不缩减 |
| 受管单阶段 | 按 Invocation Modes 自行发布本阶段 | 范围内的常规决定交父控记账；外审交出提示后释槽，续步消费结果 | 返回准确批次号和 `ui`，不选择或启动下一步 |
| 形成长期决定 | 按入口 Capture Decisions 即时记录，收尾方向摘要另行执行 | 贯穿流程的公共决定规则 | 不等正式 Plan 发布，不把普通问题当长期决定 |
| 没有适用的正式 Plan | 停止并推荐先运行 `/parax:plan` | Plan Selection Policy: plan-review | 不做无 Plan 的普通评审 |
| 已取得准确 Plan | 准备同一份 Plan 的唯一修订 | prepare-revision 返回准确路径后，再 read-revision | 保留返回的 PLAN_FILE、PLAN_TEMP 和严格回读的 PLAN_SNAPSHOT |
| 修订准备或首次严格回读失败 | 停止，不写后续产物和记录 | Phase 1 的 prepare-revision / read-revision | 保留已有修订及诊断，不当作无 Plan |
| Plan 内容单薄 | 把缺失内容列为评审问题 | Phase 1 | 不编内容，不新增完整性入口门禁 |
| Plan 带 Supersedes | 说明它是修订过的 Plan | Phase 1 | 不换成旧 Plan 评审 |
| 历史方向存在 | 按返回的方向编号严格读取，仅作为适用历史证据 | Phase 1；既有 latest 后 read | 不与选定 Plan 一对一绑定，不替代当前需求或本轮批准 |
| 没有历史方向 | 继续评审，不补造方向记录 | Phase 1；latest 返回 none | 正常缺席，不要求先运行扩展评审 |
| 历史方向查询或读取失败 | 报告实际错误，略过依赖该证据的判断，继续其余评审 | Phase 1；latest/read 的真实退出和结果 | 不消费部分结果，不改选相似文件 |
| 发现 UI 范围 | 记录 UI_SCOPE=yes | Phase 1 及接受范围修改后的严格回读 | 按最新界面范围及模式深度表安排 Section 11 |
| 没有 UI 范围 | 记录 UI_SCOPE=no，说明 Section 11 不适用 | Phase 1 及接受范围修改后的严格回读；Phase 4 | 依据最新工作稿判断，不做像素级设计检查 |
| Landscape Search | 已拒绝则略过；Autoplan 先取得或沿用父流程许可；可用时搜索并综合，不可用时说明 | Phase 1 | 只用真实结果，不补造来源 |
| 问题定义需要重新梳理 | 完整梳理及适用复核，不替换当前 Plan | Requirement Clarification 的梳理、Independent Review、Spec Review 和候选决定 | 原步骤顺序与次数限制不变；公共节点包含该合同的全部适用分支 |
| 重梳拒绝、加载失败或未采用 | 保留工作稿继续 | Requirement Clarification | 未采用的内容不写回工作稿；实际复核统计沿公共重梳步骤处理 |
| 重梳复核不可用 | 说明限制，沿公共出口处理候选 | Requirement Clarification 的既有不可用分支 | 不把旧记录冒充本轮结果，不把不可用写成复核通过 |
| 重梳 Spec Review 统计 | 公共步骤按实际复核结果记录，父流程不重复写 | Requirement Clarification 的统计步骤 | 不以候选采用或正式发布为前提；不混入 Plan Direction 或 Outside Voice 记录 |
| 重梳采用基础字段、新证据或草稿顾虑 | 只更新对应已有字段 | 沿 Requirement Clarification 的字段权限、更新与严格回读规则 | 基础字段整节删除同样按公共规则写回；其他节点和决定审计保留；更新或回读失败则停止 |
| 方案选择 | 沿用用户本轮已明确选定的同一具体方案；尚未选定时留在 Phase 2 | 后一种情况用 AskUserQuestion | 推荐保持当前方向也要等实际选择 |
| 只有一个方案成立 | 说明其他方案为什么不成立 | Phase 2 | 不编造选项 |
| 扩展类模式的风格参考 | 只为两种扩展模式提取正反面模式 | 已预选扩展：Phase 1 调查，进入 Phase 2 前报告；Phase 3 才选扩展：选定后补查并报告 | 非扩展不查，已有结果不重复调查 |
| 用户已明确范围模式 | 直接采用，不重复询问 | Phase 3 | 只采用四种已有模式 |
| 用户尚未明确范围模式 | 推荐并请用户选择 | Phase 3 | 按任务类型和文件数量推荐，不按完整度评分 |
| SCOPE_EXPANSION | 逐个决定扩展提案 | Phase 3 | 10 倍版本、理想形态和增值点完整提出 |
| SELECTIVE_EXPANSION | 先检查基线，再中立地逐个挑扩展 | Phase 3 | 超过八项时先列最重要五到六项 |
| HOLD_SCOPE | 不加功能，完整检查现有范围 | Phase 3 | 范围计数为零 |
| SCOPE_REDUCTION | 只保留最小可交付范围，其他延期 | Phase 3 | 不把删去的范围加回来，不写 Plan Direction |
| SELECTIVE 或 HOLD 超过复杂度阈值 | 质疑是否能用更少部件达到同一目标 | Phase 3 | 超过八个文件或新增超过两个类或服务才触发 |
| 扩展提案 ACCEPTED / DEFERRED / SKIPPED | 分别进入当前 Plan、已决定 TODO、NOT in scope | Phase 3 | 每项独立决定；延期写入时不再问 |
| 缩减提案未获接受 | 保留原有范围 | Phase 3 的逐项范围决定 | 不把拒绝删除反写为功能不在范围内 |
| 扩展类模式 | 引用 Plan Direction，消费严格结果 | Phase 3 | 结果进入 Phase 4 和外部意见 |
| 非扩展类模式 | 不生成 Plan Direction | Phase 3 | 没有多余方向记录 |
| 本轮已有 Plan Direction 且后续决定改变愿景或范围 | 更新同一方向产物再继续 | Phase 4 至 6；Plan Direction | 非扩展模式不执行本轮方向产物的生成、更新或归档；Phase 1 的历史只读输入保留 |
| 检查项没有问题 | 说明 No issues 后继续 | Phase 4 | 确实检查过，不压缩其他项 |
| 检查项有实质问题 | 沿用已有适用决定；仍需取舍的逐项提问，按用户决定修改 Plan | Phase 4 | 主审计数包含已修正问题，不含外部意见 |
| 接受修改 | 写入同一 PLAN_TEMP 并立即严格回读 | update-base / node writers | 未接受内容不进入修订 |
| 节点写入或严格回读失败 | 停止，正式 Plan 不变 | Phase 2 至 6 的工作稿更新 | 保留暂存输入和诊断，不宣称本轮修改成功 |
| 接受的决定改变 UI 范围 | 按最新工作稿更新 UI_SCOPE，按模式深度表补查或重查 Section 11 | 范围修改后的严格回读；Phase 4 至 6 的检查 | 原先跳过但现在适用的项目完整检查；没有 UI 或 SCOPE_REDUCTION 时沿原规则跳过 |
| Section 11 适用 | 检查前消费设计系统来源 | 引用 Design System Policy 的 consumer 模式；项目设计规范严格读取，Plan 设计节点用最新同次快照 | 只读，不改项目设计规范或 Plan 设计节点 |
| Section 11 不适用 | 不执行本项设计系统读取 | 按最新 UI_SCOPE 和模式深度表继续 | 无 UI 或 SCOPE_REDUCTION 不触发本项读取 |
| 失败模式为空或非空 | 移除本节或整节替换七列结果 | replace-failure-modes | 不改工程评审的五列表 |
| 独立外部意见 | 三家宿主按公共步骤处理，单份真实结果或 null 交给 Phase 6 | Outside Voice | 不把当前主审算作外部意见，不要求双份结果 |
| 外部意见导致用户接受新修改 | 写入后按最新范围补查或重查受影响检查项 | Phase 5 | 每次写后严格回读，覆盖原先跳过但现在适用的项目 |
| TODO 已经决定延期 | 直接交发布后的 TODO 写入步骤 | Phase 6 | 不重复询问 |
| 其他 TODO 候选 | 逐项选择 Add、Skip 或 Build | Phase 6 | 不合并问题，不静默丢弃候选 |
| TODO 选择 Build | 加入本轮 Plan 和任务，按最新范围补查或重查受影响检查项 | Phase 6 | 覆盖原先跳过但现在适用的项目；展示受影响的最终输出，不实施代码 |
| 正式 Plan 发布失败 | 停止，不写后续产物和记录 | publish-revision | 正式 Plan 不被直接修补 |
| 正式 Plan 已发布、严格回读未完成 | 保留发布结果，只补读同一正式 Plan | read-published | 不重发工作稿，读回成功才进入阶段任务 |
| 计划模式下已批准的 TODO 暂无写入权限 | 保留已发布产物和 TODO 决定，写入前说明尚未保存 | 继续 Ledger、看板、报告和 Exit Plan Mode Gate，实际退出计划模式后再按原决定调用既有 add 写入 | 不重复询问，不阻塞退出检查，写入前不报已保存 |
| 正式 Plan 发布并严格回读 | 继续阶段任务、TODO、Ledger、决定摘要、看板和报告 | Phase 6 的公共调用位置 | 各步使用同一准确 PLAN_FILE 和实际结果 |
| 公共持久化或报告步骤失败 | 按对应公共合同处理 | Contract Dependencies | 不谎报成功，不回滚已成功产物 |
| 工程和设计评审都适用 | 手动链优先推荐设计 | Phase 6；Recommended Manual Flow | 依 Dashboard 和 UI 范围判断；不重排 Autoplan，不强制执行整链 |
| 尚无适用 Case 结果且本轮未决定 | 提供 BDD 评审选项 | Phase 6 的同一次下一步选择 | 已有适用的已完成结果或明确选择时尊重原选择，不重复问；明确产出产品行为用例，不把产出用例当作测试已实现或执行通过 |
| skip_eng_review=true | 不推荐工程评审 | Phase 6 | 不改变本次评审结果 |
| 已有评审早于本次改变 | 说明旧结论与 QA 清单可能未覆盖，按开关推荐适用重评 | Phase 6 | 依据本轮实际确认的变化；不把旧记录说成新证据，不自动重跑或改写清单 |
| SCOPE_REDUCTION 的交接 | 不推荐完整设计评审；已确认取消影响旧批准图时提供 PDR 原引用更新选项 | Phase 6；按 PDR UI Scope 处理引用，不在本 Skill 改设计节点 | 无 UI 不生图或补做七项设计评审；旧引用只按已确认的较小范围更新 |
| 交接选择评审或先不跑 | 完成本轮收尾后交接或结束 | Phase 6 选择；Exit Plan Mode Gate 后按当前宿主已有 Skill 调用或加载执行方式运行 | 传入准确 PLAN_FILE 和最新已发布快照，直交 Case 另传阶段任务回执中的 `run_id`；取得所选入口完整正文并执行；不跳过本轮收尾 |
| 未完整取得分段正文就写总结 | 按宿主方式取得全文后据此重做评审 | Section self-check；Sections | Claude 读取分段指针目标，Codex 和 AGY 使用内联正文；不凭记忆完成 |
| 准备退出 | 记录经验并执行公共退出检查 | Capture Learnings / Exit Plan Mode Gate | 实际报告和记录已产生；统一评审报告保持最后 |

---

## 3. Frontmatter and Tools

```yaml
---
name: plan-review
description: |
  Reviews one existing formal Plan as a standalone workflow. Challenges its premises,
  scope, alternatives, technical completeness, and delivery risks before implementation.
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - WebSearch
  - Agent
  - AskUserQuestion
when_to_use: |
  Use when the user wants one existing Plan reviewed directly for direction, scope,
  alternatives, risks, or completeness.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

Bash 运行共享 CLI 和 `parax-agent.ts --host <host>`；Read、Glob、Grep 读仓库和中途要执行的 `/parax:plan`；宿主文件编辑器只写 TypeScript 写入命令需要的 JSON 输入和外部意见的 prompt 文件；WebSearch 用于 Landscape Check；Agent 用于 Spec Review 复核方和外部意见的本家全新子代理；AskUserQuestion 用于全部用户决定。正式 Plan 由 TypeScript 修改，所以没有 Edit。

---

## 4. Phases

### Entry

主模板依次引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md)，显示 `# Plan Review`，再引用 [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) 和 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)，然后进入评审规则和 Phase 1。Capture Decisions 在入口展开一次，长期决定形成时按其规则即时记录；Phase 6 另执行它规定的方向摘要。基线返回值用于所有差异比较；适用决定用于本轮判断。公共命令、作用域和失败规则不在这里重写。

### Review Rules

写在主模板 Phase 1 之前，贯穿全程：

1. 不允许静默失败。每种失败都要让系统、团队或用户看得到；可能静默发生的失败是 Plan 的严重缺陷。
2. 每个错误都要有名字：写明具体的错误类型、触发条件、由谁捕获、用户看到什么、有没有测试；笼统地捕获全部异常要指出来。
3. 数据流都有异常和边界路径：除了正常路径，还要追踪空值输入、空内容输入和上游出错三条路径。
4. 用户可见的交互都有边界情况：重复点击、操作中途离开、慢网络、陈旧状态、返回按钮。
5. 可观测性属于范围：新的看板、告警和 Runbook 是正式交付物，在涉及运维时随功能一起规划。
6. 复杂流程都要画图：新的数据流、状态机、处理管道、依赖关系和决策树都用 ASCII 图表示。
7. 延后的工作都要写下来，写进 TODOS.md，没写下来就等于不存在。
8. 按六个月后的情况评估：今天能解决、却给下个季度埋雷的方案要明确指出。
9. 存在根本更好的做法时，可以直接建议推翻当前方案、换一个做法。

工程偏好，每条建议都对应其中一条：重复要积极指出；测试充分是硬要求，宁多勿少；工程化程度要合适，既不脆弱也不过度抽象；宁可多处理边界情况；显式优先于取巧；改动大小要合适，必要的重写不压缩成最小补丁，现有基础确实有问题时按第 9 条直接提出；新代码路径必须有日志、指标或追踪；新代码路径必须做威胁建模；部署涉及多个步骤时，要考虑中间状态、回滚和功能开关；复杂设计在代码注释里放 ASCII 图；维护图是改动的一部分，过期的图比没有更糟。

用户掌控范围：每一处范围变化都由用户通过 AskUserQuestion 明确选择，不悄悄加，也不悄悄减。模式选定后照它执行：选了 SCOPE_EXPANSION，后面的检查不再主张少做；选了 SELECTIVE_EXPANSION，每项扩展单独决定；选了 SCOPE_REDUCTION，不把范围加回来。范围方面的顾虑只在 Phase 2 至 3 提一次。

不改代码，不开始实现，只评审。

上下文紧张时的优先级：Phase 2 至 3 > 系统审查 > 错误与处理表 > 测试图 > 失败模式 > 有明确判断的建议 > 其他。Phase 2 至 3、系统审查、错误与处理表和失败模式永远不跳过。

提问的位置仍在分段文件：已有适用决定直接沿用，仍需用户取舍的每个实质问题独立一次 AskUserQuestion，给出问题、影响、文件行号和对应工程偏好的推荐；问题连续编号、选项用字母。合理时给“不做”选项。某项没有发现时说明 `No issues, moving on`；需要新决定时等用户回答，得到用户决定后再修改 Plan。用 CRITICAL GAP、WARNING、OK 标注问题。完整问题格式直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，本 Skill 不另设“每个选项只能一句话”的公共格式。

### Phase 1: System Audit

1. 引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `plan-review` 模式，取得准确 `PLAN_FILE` 和严格快照。没有适用 Plan 时停止并推荐先运行 `/parax:plan`。本轮后续始终使用该路径；Plan 带 `Supersedes:` 时说明这是修订过的 Plan。选择优先级、候选展示、会话分支和读取失败由公共合同规定。

2. 准备修订：

   ```bash
   bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
   ```

   保留准备命令实际返回的 `PLAN_FILE` 和 `PLAN_TEMP`：前者是正式 Plan 的确切路径，后者是本轮唯一的暂存修订。使用该 `PLAN_TEMP` 严格回读：

   ```bash
   bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP" || exit $?
   ```

   将严格回读的结果保留为 `PLAN_SNAPSHOT`。准备或回读失败时停止，后面的产物和记录都不写；有 `PLAN_TEMP` 就保留。内容单薄的 Plan 也能评审：缺什么字段就指出来，不编内容。

   Phase 2 至 6 的每项接受决定都在进入下一个问题前，经 TypeScript 写入同一个 `PLAN_TEMP`；每次写完立即 `read-revision`，用结果替换 `PLAN_SNAPSHOT`。不用编辑器、重定向、复制或改名修改 `PLAN_FILE`，也不自己拼固定标题。

3. 按 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `read` 模式取得内容。逐项判断本 Plan 涉及、阻塞或解锁了哪些待办，以前延期的工作是否相关，本 Plan 依赖或促成哪些事项，以及已知痛点是否落在范围内。读取和失败分支不在本合同复制。

4. 使用现有仓库工具取得当前源码、调用者和直接依赖证据；关键结论对照准确源码核实，未取得的证据如实说明。

5. 系统审查，在同一个命令块中把 `<detected-base>` 换成前面探测到的准确裸分支名：

   ```bash
   BASE_BRANCH='<detected-base>'
   git log --oneline -30
   base_ref="refs/heads/$BASE_BRANCH"
   if ! git show-ref --verify --quiet "$base_ref"; then
     base_ref="refs/remotes/origin/$BASE_BRANCH"
   fi
   git diff --stat "$base_ref" --
   git stash list
   grep -rE -l --exclude-dir=node_modules --exclude-dir=vendor --exclude-dir=.git 'TODO|FIXME|HACK|XXX' . | head -30
   git log --since=30.days --name-only --format="" | sort | uniq -c | sort -rn | head -20
   ```

   再读 `CLAUDE.md` 和现有的架构文档，结合前面通过公共 TODO 读取步骤得到的内容。说清系统现状、在途工作（其他打开的 PR、分支和 stash）、相关痛点，以及要动的文件中有没有 FIXME 或 TODO 注释。

   通过既有 `bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" latest` 查询当前 Repo、Branch 最新的历史方向。返回方向编号时保留该编号，再执行 `bun "${PARAX_ROOT}/bin/parax-plan-direction.ts" read "<direction-id>"`，把严格结果中与当前需求有关的内容用于 Foundation Analysis。返回 `none` 时继续；查询或读取非零时报告实际错误，略过依赖该历史证据的判断，继续其余评审，不使用部分结果。历史方向只是证据，不与选定 Plan 一对一绑定，不代替当前确认的需求、范围或本轮批准。所有模式都保留这项只读输入；它不展开 Phase 3 的 Plan Direction 生成步骤，不触发写入、归档或 Spec Review。

6. 回顾检查：查看本分支的提交历史。以前因为评审而重构或回滚过的地方，本 Plan 再次涉及时检查得更严；反复出问题的区域作为架构问题提出。

7. UI 范围：最新严格工作稿涉及新页面、改动现有界面组件、用户可见的交互流程、前端框架、用户可见的状态、移动端或响应式、设计系统中任何一项时，`UI_SCOPE=yes`，否则 `UI_SCOPE=no`。用户接受的决定改变这些范围时，写入并严格回读后按同一条件更新 UI_SCOPE。

8. 用户已预选 SCOPE_EXPANSION 或 SELECTIVE_EXPANSION 时，在系统审查中找出代码库里两到三个设计得好的文件或模式，以及一到两个不该重复的反面模式；在进入 Phase 2 前报告，作为风格参考。模式未定时先跳过；HOLD_SCOPE 和 SCOPE_REDUCTION 不调查风格参考。

9. Landscape Check：用户已拒绝搜索时直接略过；Autoplan 在首次需要时取得父流程许可，并沿用本轮答复。获准时用概括性的类别词搜索三次：这一类产品或做法现在的状况；关键功能的替代做法；常规做法为什么成功或为什么失败。搜索不可用时说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过。然后做三层综合：大家都知道的成熟做法是什么；搜索结果说明了什么；根据本次掌握的证据，常规做法在这里可能哪里不成立。结果用于 Phase 2 的前提挑战和理想状态；常规做法在这里不成立时，在扩展类模式的提案里作为差异化机会提出。独立调用且没有已有拒绝时，泛词调查直接进行。

10. Landscape Check 之后引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，当前 Skill 为 `plan-review`，把经核实适用的记录用于本轮评审。

11. 进入 Phase 2 之前，报告系统审查的发现。

### Phase 2: Foundation Analysis

本阶段使用最新严格 Plan 和 Phase 1 取得的适用历史方向。反证与发现置信度直接引用 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 和 [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md)，当前 Skill 为 `plan-review`。提供本轮前提、复用、理想状态和方案结论，实际结果用于下面的用户决定；不另定搜索许可、不可用处理、评分或展示规则。

1. 前提挑战：当前问题是否值得解决，换个定义是否更简单或更有效；实际要达到的用户或业务结果是什么，Plan 是否直接解决这个问题；什么都不做会怎样，痛点是真的还是假设的；哪些现有行为、接口、兼容保证和持久化数据必须保持不变。

   问题定义或期望结果需要重梳时，引用 [Plan Review Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md)。本 Skill 提供当前问题和唯一 `PLAN_FILE`、`PLAN_TEMP`、最新快照；消费完整需求梳理、适用独立复核、Spec Review 及候选决定后实际采用的改动，严格回读同一工作稿，再继续 Foundation Analysis。重梳中的两类复核各有职责，与 Phase 5 的 Outside Voice 分开执行；Autoplan 中也不替代阶段双路复核。实际 Spec Review 统计由本次公共重梳步骤按复核结果记录，不等待候选采用或正式发布，父流程不重复写。借用顺序、许可、拒绝、不可用、候选修改或重新梳理、字段权限和失败处理直接由该合同规定，不再定义另一套。

2. 现有代码复用：每个子问题已经有哪些代码部分或全部解决了，逐个对应到现有代码；哪些现有输出可以直接复用；Plan 是否在重做已有功能，如果是，为什么重做比重构更好。

3. 理想状态：描述这个系统 12 个月后的理想状态，Plan 是朝它走还是背离它：

   ```text
   CURRENT STATE -> THIS PLAN -> 12-MONTH IDEAL
   ```

4. 实现方案：在选范围模式之前，提出两到三个真正不同的实现方案：

   ```text
   APPROACH A: [Name]
     Summary: [1-2 sentences]
     Effort:  [S/M/L/XL]
     Risk:    [Low/Med/High]
     Pros:    [2-3 bullets]
     Cons:    [2-3 bullets]
     Reuses:  [existing code and patterns]
   ```

   至少两个，非简单 Plan 优先三个；其中一个是改动最小的方案（文件最少、差异最小），一个是长期最好的架构，两者同等考虑，不因为小就推荐小方案；正确答案是重写时直接说。只有一个方案成立时，具体说明其他方案为什么不成立，不编假选项。写出 `RECOMMENDATION: Choose [X] because [reason].`，理由对应一条工程偏好；用户本轮已明确选定同一具体方案时直接沿用。受管取舍按[调用方式](#invocation-modes)处理。独立调用尚未选定时用一次 AskUserQuestion 列出方案，格式与完整度处理引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)。**STOP**：用户选定之前，不进入 Phase 3；推荐的方案和 Plan 现在的方向一样，也要用户确认。

### Phase 3: Scope Review

1. 选范围模式：

   | Mode | Behavior |
   |---|---|
   | `SCOPE_EXPANSION` | 提出更有价值的完整版本，每项扩展由用户单独决定 |
   | `SELECTIVE_EXPANSION` | 以当前 Plan 为基线做扎实，另外列出可选扩展，由用户逐个挑 |
   | `HOLD_SCOPE` | 不加功能，把现有范围检查完整 |
   | `SCOPE_REDUCTION` | 找出能交付核心结果的最小版本，其余延后 |

   默认推荐：全新功能用 SCOPE_EXPANSION；现有系统的功能迭代用 SELECTIVE_EXPANSION；Bug 修复、紧急修复和重构用 HOLD_SCOPE；Plan 涉及超过 15 个文件时建议 SCOPE_REDUCTION，用户反对时除外。用户已经明确说要扩大、只看可选扩展、保持或缩减时，直接用对应的模式，不再问。其他情况用一次 AskUserQuestion 让用户选，带 RECOMMENDATION；这几个选项只选种类，不评完整度分，呈现方式直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)。

2. 用户到这一步才选定扩展类模式时，先按 Phase 1 第 8 项补查并报告风格参考。模式选定后，确认在这个模式下采用 Phase 2 的哪个方案：扩大范围通常适合长期最好的架构，缩减范围通常适合改动最小的方案。

3. 扩展类模式的提案先写用户能感受到的结果，再写具体做法、按实际工作分别估算的人工和 AI 辅助工作量和影响；SELECTIVE_EXPANSION 保持中立推荐，可以写得具体生动，但不夸大。

4. 按模式分析：
   - SCOPE_EXPANSION：先描述 10 倍版本（多花一倍力气、带来十倍价值的版本是什么样）和理想形态（先不考虑时间限制，描述最理想的使用体验，先说用户体验），再列对本需求有价值的改进；然后把这些想法拆成具体提案，每个提案单独一次 AskUserQuestion，可以热情推荐：A) 加入本 Plan，B) 延期到 TODOS.md，C) 跳过。
   - SELECTIVE_EXPANSION：先做 HOLD_SCOPE 的复杂度检查，找出达到目标的最小改动集合；再找扩展机会：10 倍版本、对本需求有价值的小改进、能否让这个功能成为其他功能可复用的基础。每个候选单独一次 AskUserQuestion，注明工作量 S/M/L 和风险，保持中立，选项同上。候选超过八个时，先列最重要的五到六个，其余说明可以按需查看。
   - HOLD_SCOPE：十倍检查可选，小改进看到时记下，不增加功能。Plan 涉及超过八个文件，或新增超过两个类或服务时，提出复杂度质疑，问哪些部件可省且仍能达到同一目标；找出达到目标的最小改动集合，指出可以延后、又不阻塞核心目标的工作。
   - SCOPE_REDUCTION：找出能交付用户价值的最小版本，其余全部延后；区分必须一起发布的和可以作为后续 PR 的。

   每个扩展提案的结果只有三种：`ACCEPTED` 进入当前 Plan，后面的检查都按新范围做；`DEFERRED` 进入 Phase 6 的 TODO 写入，不再问；`SKIPPED` 写进 NOT in scope。统计 `scope_proposed`、`scope_accepted`、`scope_deferred`；HOLD_SCOPE 和 SCOPE_REDUCTION 三个数都是 0。缩减提案未获用户接受时，保留原有范围，不把该功能写入 NOT in scope。

5. 只在 SCOPE_EXPANSION 和 SELECTIVE_EXPANSION 中引用 [Plan Direction](scripts/resolvers/gen-plan-direction.md)。调用在提案决定之后、实现决定之前；输入本轮愿景和逐项范围决定，保留真实返回的准确路径与严格内容，作为 Phase 4 和 Phase 5 的输入。之后用户决定改变愿景或范围时，先交同一公共步骤更新并严格回读，再继续。查询归档候选和执行已批准归档时，在各自的 shell 中将 Phase 1 已取得的裸基线名导出为 `BASE_BRANCH`。归档资格、固定结构、Spec Review、统计和宿主差异不在本合同另写一套。

6. 实现时会遇到的决定：SCOPE_EXPANSION 和 SELECTIVE_EXPANSION 完整检查，HOLD_SCOPE 只检查关键决定，SCOPE_REDUCTION 不做。按基础工作、核心逻辑、集成、打磨和测试的顺序，分别根据实际工作估算人工和 AI 辅助工作量。需要用户决定的事项现在逐个确认。

各模式的检查深度：

| Check | SCOPE_EXPANSION | SELECTIVE_EXPANSION | HOLD_SCOPE | SCOPE_REDUCTION |
|---|---|---|---|---|
| 10 倍检查 | 必做 | 作为可选扩展提出 | 可选 | 不做 |
| 理想形态 | 做 | 不做 | 不做 | 不做 |
| 增值点 | 逐个询问 | 逐个挑选 | 看到时记录 | 不做 |
| 风格参考 | 做 | 做 | 不做 | 不做 |
| 实现时会遇到的决定 | 完整 | 完整 | 只看关键决定 | 不做 |
| 可观测性标准 | 运维起来顺手 | 接受的扩展同样要运维顺手 | 出了问题能调试 | 能看出是否坏了 |
| 部署标准 | 部署基础设施也纳入范围 | 安全部署，并评估接受的扩展带来的风险 | 安全部署加回滚 | 最简单的部署 |
| 错误与处理表 | 完整，加混沌场景 | 完整，接受的扩展加混沌场景 | 完整 | 只看关键路径 |
| Plan Direction | 写 | 写 | 不写 | 不写 |
| 后续阶段规划 | 规划接受的扩展 | 规划接受的扩展 | 记一下 | 不做 |
| 界面检查（Section 11） | 有 UI 范围时做，并检查界面是否自然顺手 | 有 UI 范围时做 | 有 UI 范围时做 | 不做 |

### Phase 4: Eleven Checks

按 [Sections](scripts/resolvers/gen-sections.md) 取得从这里开始的完整分段正文：Claude 读取分段指针目标，Codex 和 AGY 使用同一位置的内联正文。各检查按 Phase 3 的模式深度表执行，逐项检查 Plan 实际涉及的技术面，说明哪些细项不适用，不为缺席的技术引入额外工作；没有发现时说明 `No issues, moving on`，但必须检查过。开头引用 [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) 的 `plan-review` 输出。先依据最新严格工作稿确认 UI_SCOPE，再结合模式深度表判断 Section 11 的适用性；跳过时说明原因。本轮后续接受的修改使原先跳过的项目变得适用时，完整检查该项目；影响已完成的检查时，重查受影响内容。

每一项结束时：已有适用决定的说明原决定；仍需用户取舍的实质问题各用一次 AskUserQuestion，等用户回答；没有问题就说明后继续；不改代码。问题格式：

```text
[CRITICAL GAP | WARNING | OK] <section>: <problem and impact>
Plan field: <field name>
Plan evidence: "<exact text>" | MISSING
Code evidence: <file:line> | N/A
Recommendation: <specific correction and reason>
```

主评审的每个实质问题都计入 `issues_found`，包括后来修好的；外部意见的问题不计入。

1. Architecture：整体设计和组件边界，画依赖图；每个新数据流的正常、空值、空内容和上游出错四条路径；每个新的有状态对象画状态机，包括不允许的转换以及怎么防止；哪些组件新耦合到了一起，是否合理，画改动前后的依赖图；10 倍和 100 倍负载下先坏什么；单点故障；安全架构：每个新接口或数据修改，谁能调用、拿到什么、能改什么；每个新集成点的一个真实生产故障（超时、级联、数据损坏、认证失败）以及 Plan 有没有考虑到；上线后马上出问题怎么回滚、要多久。扩展类模式另外检查：怎样的架构既正确又简洁清楚，哪些基础设施能让这个功能成为其他功能的基础；SELECTIVE_EXPANSION 还检查接受的扩展和架构是否适配。必须画出完整的系统架构图。
2. Error & Rescue：每个可能失败的新方法、服务或代码路径，列出会出什么错、错误类型、有没有处理、怎么处理、用户看到什么。笼统捕获全部异常一律指出；只记一句笼统日志不够，要记下当时在做什么、用了什么参数、针对哪个用户或请求；处理过的错误要么退避重试，要么优雅降级并给用户看得到的提示，要么带上下文重新抛出，吞掉继续几乎都不可接受；每个该处理却没处理的错误，写出处理方式和用户应该看到什么；扩展模式纳入混沌场景，选择性扩展对已接受的新增部分补查混沌场景；保持模式完整检查，缩减模式只查关键路径。模型调用的返回格式错误、空返回、无效 JSON、拒绝回答都是不同的失败。
3. Security：新的攻击面（接口、参数、文件路径、后台任务）；每个新输入的校验，空值、空字符串、类型不对、超长、Unicode 边界和注入尝试怎么办；每个新的数据访问是否限定到正确的用户或角色，更改 ID 是否会导致越权访问；新的密钥是否放在环境变量里、能否轮换；新依赖的安全记录；数据分类；SQL、命令、模板和提示词注入；敏感操作有没有审计记录。每个问题写出威胁、可能性、影响和 Plan 有没有应对。
4. Data Flow & Interaction：每个新数据流画出 `input -> validate -> transform -> persist -> output`，每个环节的异常和边界路径（空值、空内容、类型不对、超长、异常、超时、内存耗尽、冲突、重复键、锁、陈旧、部分完成、编码）怎么处理、有没有测试；每个用户可见的新交互检查重复提交、陈旧的表单令牌、部署期间提交、中途离开、超时、进行中重试、零结果、大量结果、分页过程中结果变化、后台任务处理到一半失败、任务跑两次、队列积压。没处理的都是缺口，写出改法。
5. Code Quality：新代码是否符合现有的组织方式，不符合有没有理由；重复要积极指出，给出文件和行号；命名是否说清用途；错误处理的模式（具体错误在第 2 项）；缺失的边界情况逐条列出；有没有为不存在的问题提前抽象；有没有只考虑正常路径的脆弱写法；分支超过五个的新方法提出重构。
6. Tests：画出本 Plan 引入的全部新东西：新的用户交互流程、数据流、代码路径、后台或异步工作、集成和外部调用、错误处理路径。每一项写出由哪种测试覆盖（单元、集成、系统、端到端），Plan 里有没有对应测试，没有就写出测试规格的标题，以及正常路径、具体失败路径和边界情况各测什么。每个新功能回答三个问题：周五凌晨两点也敢上线要靠什么测试；专门想把它弄坏的测试是什么；混沌测试是什么。检查测试金字塔有没有倒置；指出依赖时间、随机数、外部服务或执行顺序的不稳定测试；频繁调用或处理大量数据的新路径要有负载测试。Plan 改到 `CLAUDE.md` 里登记的提示词或模型相关文件时，写明要跑哪些评测、加哪些用例、和什么基线比较。
7. Performance：每个新的关联遍历有没有预加载；每个新数据结构在生产中最大多大；每个新查询有没有索引；昂贵的计算或外部调用要不要缓存；每个新后台任务最坏的负载、运行时间和重试；最慢的三条新路径和估计的 p99；新增的数据库、Redis 和 HTTP 连接对连接池的压力。
8. Observability：每条新路径在入口、出口和重要分支有没有结构化日志；每个新功能用什么指标说明它在正常工作、什么说明它坏了；跨服务或跨任务的流程有没有传递追踪 ID；要加哪些告警；第一天要有哪些看板面板；上线三周后有人报 bug，现有日志是否足以还原经过；新的运维操作要不要管理界面或脚本；每种新失败模式的运维处理方式。失败模式表里 `LOGGED?` 为 `no` 或 `partial` 的行，在这一项产生问题。扩展类模式另外检查怎样让这个功能运维起来顺手，SELECTIVE_EXPANSION 包括接受的扩展。
9. Deployment：每个数据库迁移是否向后兼容、能否不停机、会不会锁表；哪些部分要放在功能开关后面；发布顺序（先迁移再部署）；逐步的回滚计划；新旧代码同时运行时会坏什么；有没有在预发布环境验证；上线后前五分钟和第一个小时检查什么；上线后立即跑哪些自动冒烟检查。SCOPE_EXPANSION 另查使发布成为例行操作的部署基础设施；SELECTIVE_EXPANSION 检查安全发布及接受扩展的发布风险；HOLD_SCOPE 检查安全发布与回滚；SCOPE_REDUCTION 检查最简单的发布方式。必须画出部署顺序图和回滚流程图。
10. Long-Term Trajectory：引入的代码、运维、测试和文档债务；会不会让以后的修改更难；文档是否足够让新工程师上手；可逆性按 1 至 5 打分（1 是单向门，5 是很容易撤回）；是否符合所用生态的方向；12 个月后的新工程师读这份 Plan 是否一目了然。扩展类模式另外检查：上线之后的第二、第三阶段是什么，架构能否支撑；哪些能力可供其他功能复用；SELECTIVE_EXPANSION 还要回看接受的扩展选得对不对，被拒绝的扩展是否为接受项的前提。保持模式只记录后续方向，缩减模式略过后续阶段规划。
11. Design & UX，只在最新 `UI_SCOPE=yes` 且模式深度表适用时做，这里只评审 Plan 的设计意图：用户先看到什么、再看到什么；每个功能的加载、空、错误、成功和部分完成状态；用户旅程是否连贯；有没有只描述了千篇一律的通用界面；是否符合 `DESIGN.md` 的设计系统；是否考虑了移动端和响应式；键盘操作、读屏、对比度、触控目标这些基本无障碍。完整扩展模式另查界面是否自然顺手，以及有价值的小改进。必须画出页面和状态之间的用户流程图。界面范围明显时，建议实现前运行 `/parax:plan-design-review`。

进入适用的 Section 11 前，引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 `consumer` 模式，提供最新同次 `PLAN_SNAPSHOT`。将公共步骤取得的项目设计规范和快照中的 `proposedDesign`、`approvedDesignDirection` 用于本项设计一致性检查；读取状态和失败处理直接沿公共合同。Section 11 不适用时不调用。本入口只读这些来源，不修改项目设计规范或 Plan 的设计节点。

每项接受的修改立即写进同一个 `PLAN_TEMP` 并严格回读，不积压到外部意见之前再一起写：

- 改变的基础字段：严格读取最新修订，只放真正改变的非空字段，每个值是完整的新字段正文；用宿主文件编辑器写成 JSON，经标准输入交给 `parax-plan.ts update-base "$PLAN_TEMP"`；没有基础字段变化时不运行这条命令。
- 失败模式：完整的七字段数组（`codePath`、`failure`、`rescued`、`rescueAction`、`userSees`、`test`、`logged`），用 `parax-plan.ts replace-failure-modes "$PLAN_TEMP" "$FAILURE_MODES_INPUT"` 写入。`rescued` 为 `no`、没有测试、用户看到的是静默失败的行是 CRITICAL GAP。确实没有可失败路径时提供空数组，这一节不写。
- 实施任务：把本轮接受的可实施工作交给 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-review` emit 步骤；不把被拒绝或延期的工作算作本轮任务。Plan 节点格式引用 [Implementation Tasks Format](plan-doc.md#implementation-tasks-format)；语义输入、节点写入和空任务处理引用 Tasks Section。

每条写入命令之后立即 `read-revision` 并替换 `PLAN_SNAPSHOT`。任何写入或回读失败都停止，正式 Plan 不变，保留暂存输入用于排查。

### Phase 5: Outside Voice

三家宿主均引用 [Outside Voice](scripts/resolvers/gen-outside-voice.md) 和它依赖的 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md)，当前 Skill 为 `plan-review`。调用发生在全部检查完成、接受的修改写入并严格回读同一 `PLAN_TEMP` 之后、Phase 6 之前；输入最新修订正文和本轮 Plan Direction，当前会话主审不算外部意见。

公共步骤处理完仍需决定的事项后，本 Skill 继续消费最新严格快照：接受的修改需要按最新范围补查或重查受影响的检查项，包括原先跳过但现在适用的项目；Section 11 仍按 Phase 4 的模式深度表执行；延期事项进入 Phase 6 的 TODO 候选；拒绝的不改 Plan。可用时仅将实际的一份外部结果及其计数交给 Phase 6 的 Ledger 事务，不自行补造证据或另外写一行。执行器、输入封闭边界、先后顺序、超时、等待、降级、重跑、清理和记录来源都直接引用公共合同。

### Phase 6: Outputs and Publish

1. 在会话中展示 Required Outputs：
   - NOT in scope：考虑过并明确不做的工作，每条一句理由，包括 Phase 3 跳过的扩展提案；
   - What already exists：部分解决了子问题的现有代码和流程，以及 Plan 是否复用它们；
   - Dream state delta：本 Plan 完成后离 12 个月理想状态还差什么；
   - Error & Rescue Registry：第 2 项的完整表；
   - Failure Modes Registry：失败模式表，标出 CRITICAL GAP；
   - Scope Expansion Decisions（扩展类模式）：接受、延期、跳过的条目，完整记录在 Plan Direction，这里不重新提出；
   - 图：系统架构、数据流（含异常和边界路径）、状态机、错误流、部署顺序、回滚流程，适用的都画；确实不存在的写 N/A 和原因；
   - Stale Diagram Audit：本 Plan 要动的文件里的每张 ASCII 图，是否还准确；
   - Implementation Tasks。

2. TODO 候选：Phase 3 已经 DEFERRED 的条目已经决定，不再问。其他每个候选单独一次 AskUserQuestion，写清 What、Why、Pros、Cons、Context（三个月后接手的人能看懂动机、现状和从哪开始）、按实际工作分别估算的人工和 AI 辅助工作量、优先级 P1/P2/P3、依赖或阻塞。选项：A) 加入 TODOS.md，B) 跳过，C) 加进当前 Plan。不合并成一个问题，不悄悄跳过这一步。选 C 时加进当前 Plan 和实施任务，不在本 Skill 里写代码。改动后按最新范围补查或重查受影响的检查项，包括原先跳过但现在适用的项目，深度仍按 Phase 4 的模式表；仅本轮已生成 Plan Direction 且愿景或范围变了时，先更新同一方向产物；非扩展模式不在此步骤生成、更新或归档方向产物。用同样的写入命令改 `PLAN_TEMP`，每次严格回读。TODO 决定处理完后，按最终工作稿展示因 Build 或复查而变化的 Required Outputs，包括受影响的图和任务清单。

3. Completion Summary：

   ```text
   +====================================================================+
   |            PLAN REVIEW: COMPLETION SUMMARY                        |
   +====================================================================+
   | Mode selected        | EXPANSION / SELECTIVE / HOLD / REDUCTION     |
   | System Audit         | [key findings]                              |
   | Phase 2-3            | [approach + mode + key decisions]           |
   | Section 1  (Arch)    | ___ issues found                            |
   | Section 2  (Errors)  | ___ error paths mapped, ___ GAPS            |
   | Section 3  (Security)| ___ issues found, ___ CRITICAL GAP         |
   | Section 4  (Data/UX) | ___ edge cases mapped, ___ unhandled        |
   | Section 5  (Quality) | ___ issues found                            |
   | Section 6  (Tests)   | Diagram produced, ___ gaps                  |
   | Section 7  (Perf)    | ___ issues found                            |
   | Section 8  (Observ)  | ___ gaps found                              |
   | Section 9  (Deploy)  | ___ risks flagged                           |
   | Section 10 (Future)  | Reversibility: _/5, debt items: ___         |
   | Section 11 (Design)  | ___ issues / SKIPPED (reason)               |
   +--------------------------------------------------------------------+
   | NOT in scope         | written (___ items)                         |
   | What already exists  | written                                     |
   | Dream state delta    | written                                     |
   | Error/rescue registry| ___ methods, ___ CRITICAL GAPS              |
   | Failure modes        | ___ total, ___ CRITICAL GAPS                |
   | TODOS.md updates     | ___ items proposed                          |
   | Scope proposals      | ___ proposed, ___ accepted (EXP + SEL)      |
   | Plan Direction       | written / skipped (HOLD/REDUCTION)          |
   | Outside voice        | [actual source returned by Outside Voice]            |
   | Diagrams produced    | ___ (list types)                            |
   | Stale diagrams found | ___                                         |
   | Unresolved decisions | ___ (listed below)                          |
   +====================================================================+
   ```

   Unresolved Decisions 列出所有没有得到回答的 AskUserQuestion，不替用户默认。

4. 接受的内容只写到已有的位置，不增加新的二级标题：

   | Content | Destination |
   |---|---|
   | NOT in scope | `nonGoals` |
   | What already exists | 影响选择的写进 `approachesConsidered`；要复用的实现写进 `recommendedApproach` |
   | Dream state delta | `recommendedApproach`、`successCriteria` 或 `nextSteps` |
   | 架构、数据流、状态机 | `recommendedApproach` |
   | 错误流、错误与处理 | `## Failure Modes` 和 `risksAndDrawbacks` |
   | 部署、回滚 | `distributionPlan` |
   | 未解决的决定 | `openQuestions`，并计入评审记录的 `unresolved` |
   | 范围提案和理由 | Plan Direction |
   | 接受的范围 | 相关基础字段和 `## Implementation Tasks` |
   | 重梳的实际独立复核及决定 | `independentReviewEvidence`，只按 Requirement Clarification 的权限更新 |
   | 重梳 Spec Review 的实际结果与接受的顾虑处理 | `reviewerConcerns`，合并并保留其他有效内容及 Autoplan 决定审计 |
   | 延期的工作 | `TODOS.md` |
   | Completion Summary | 只在会话中显示 |

5. 发布正式 Plan：

   ```bash
   bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
   bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE" || exit $?
   ```

   发布前把 Phase 5 至 6 新接受的可实施工作并入本轮完整任务输入；有变化时重新执行同一 emit 步骤并严格回读，保留这份最终输入给发布后的阶段任务步骤。工作稿未再改动时复用最后一次严格回读的 `PLAN_SNAPSHOT`，据此确认接受的基础修改、失败模式和实施任务都在，没有新的二级标题，Plan 身份没有变。发布失败时停止，后面的产物和记录都不写；不直接改正式 Plan 修补。发布已成功而严格回读未完成时，只补读同一 `PLAN_FILE`，成功后再发布阶段任务。

6. 正式 Plan 发布并严格回读后，引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-review` publish 步骤，用保留的最终输入对照本阶段决定和已发布任务节点。发布命令以同一 `$PLAN_FILE` 作为绑定的正式 Plan 和任务来源，只有发布成功后才清理暂存输入，保留回执 `PHASE_TASKS_PUBLISHED` 中的 `run_id`。

7. 随后引用 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `add` 模式，传入 Phase 3 已延期和本阶段选择 Add 的条目；这些决定不重复询问。有已批准的条目待写入，且[宿主计划模式禁止写非 Plan 项目文件](scripts/resolvers/preamble/gen-plan-mode.md#flow)时，保留已发布的 Plan、阶段任务和原决定，写入前明确说明尚未保存，继续完成 Ledger、决定摘要、看板、报告和 Exit Plan Mode Gate；实际退出计划模式后，再沿用原决定和既有 `add` 写入并按实际回执报告。

8. 引用 [Review Log](scripts/resolvers/gen-parax-review-log.md) 的 `plan-review` 输出：输入 Completion Summary 冻结的 `unresolved`、`critical_gaps`、主审 `issues_found`、模式、三个范围数，以及公共 Outside Voice 实际返回的结果。保留真实事务结果。

9. Ledger 成功后执行入口 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 已规定的方向摘要，提供本轮模式、范围结果、结论和比较过的方案；它与流程中即时记录的长期决定分别保存。

10. 引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)，传入准确 `PLAN_FILE`、评审名 `plan-review` 和本轮逐项未决原文；当前宿主与所选外部目标都评审过且会话中可见双方发现时附一行比对，否则交空值。原样展示返回的 `dashboard`。

11. 引用 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md)，使用同次看板调用返回的 `reportPath`，不让模型另写一份统计。以上各步的格式、命令和失败处理直接服从对应公共合同。

12. 推荐下一步，读 Dashboard 判断，手动顺序遵守 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)：先完成适用的设计，再由用户选择 BDD，最后推荐工程评审；各步由用户选择。Autoplan 仍由自身合同编排，不在本 Skill 嵌入 Case：
    - Section 11 没有跳过，或接受的扩展包含界面功能时，推荐 `/parax:plan-design-review`；SCOPE_REDUCTION 不推荐完整设计评审。但已确认缩小范围或取消功能影响现有 Approved Mockups 时，提供 PDR 按 [UI Scope](plan-deisgn-review-doc.md#pdr-05) 更新原引用的选项；无 UI 不因此生图、评分或做七项评审。本 Skill 保留设计节点，交接准确的新 Plan 与已确认取消项，不自行删图。手动执行时设计和工程都适用，优先推荐设计。
    - 尚无适用的已完成 Case 结果，且用户本轮没有明确选择时，提供 `/parax:plan-case-review` 选项，说明它维护采用 BDD 表达、供实现和验收使用的产品／业务行为用例；已有适用结果或明确选择时尊重现有结果和选择，不重复问；不把生成用例说成已经实现或执行测试。
    - `skip_eng_review=true` 时不推荐工程评审；否则强烈建议在适用的设计和用户选做的 Case 之后运行 `/parax:plan-eng-review`，也允许用户直接选择工程评审或先不跑。本次扩大或缩小范围、取消 UI 或功能、改变架构方向时，说明受影响的旧 CASE、工程结论及 QA 清单需要按最新要求重新核对；未关闭工程建议时推荐重新工程评审，不自动重跑或改写其他生产者的产物。
    - 已有设计评审不再覆盖本次接受的界面变化时一并说明；有 UI 范围时提醒实现完成后运行 `/parax:design-review` 检查实际页面。
    - 用一次 AskUserQuestion 只列适用选项：`/parax:plan-design-review`、`/parax:plan-case-review`、`/parax:plan-eng-review`、先不跑。保留选择，继续完成第 13 步、Section self-check 和 Exit Plan Mode Gate；然后才按当前宿主已有的 Skill 调用或加载执行方式运行用户选中的一个评审，传入准确 `PLAN_FILE` 和报告写回后的最新已发布快照；直接交给 `/parax:plan-case-review` 时一并传入第 6 步 `PHASE_TASKS_PUBLISHED` 返回的 `run_id`。通过已有生成 Skill 路径取得完整正文并执行该入口合同。先不跑也完成这些收尾再结束，不默认串行运行其余评审。

13. 引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan-review`；结束前的回顾同时引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。不把普通问题、范围决定、任务和统计重复当作长期经验。

分段文件最后附上 Phase 3 的各模式检查深度表。

### Section Self-check

位于 `{{SECTION:review-sections}}` 之后：按 [Sections](scripts/resolvers/gen-sections.md) 核对完整正文的取得和执行，Claude 读取分段指针目标，Codex 和 AGY 使用内联正文；十一项检查、Required Outputs 和 Review Report 都按完整正文执行，不凭记忆完成。没有取得完整正文就写出了 Completion Summary 或 Review Report 时，停下，先按本宿主方式取得全文，再据此重做评审。

### Exit Plan Mode Gate

位于主模板末尾，直接引用 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md)，当前 Skill 为 `plan-review`。本 Skill 提供本轮实际发布、Ledger、Dashboard 和 Report 结果，不在合同中复制退出检查；正式 Plan 的节点顺序仍由 [Plan](plan-doc.md#formal-plan) 负责。

---

## 5. Artifacts

### Formal Plan

使用 [Plan 的正式产物合同](plan-doc.md#formal-plan)。`/parax:plan-review` 写这些节点：

| Node | Writer |
|---|---|
| 十四个基础字段 | `update-base`；需求重梳接受整节删除时，沿 [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) 使用既有 `replace-base` |
| `## Independent Review Evidence` | 仅需求重梳采纳新证据与实际决定时更新；按 [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) 使用 `update-base`，同时删除整节时由同一次 `replace-base` 携带 |
| `## Reviewer Concerns` | 仅需求重梳的实际 Spec Review 结果和接受的顾虑处理，以 `update-base` 合并有效内容 |
| `## Failure Modes` | `replace-failure-modes` |
| `## Implementation Tasks` | `replace-tasks` |
| `## PARAX REVIEW REPORT` | `replace-review-report` |

上述两类复核字段的权限只随实际重梳及其结果产生，不授予一般问题处理改写旧复核记录的权限；未重梳或没有对应有效结果时保留原内容，不传 null。`reviewerConcerns` 保留其他仍有效的顾虑及 Autoplan 的 Decision Audit Trail。其他节点原样保留，包括 `## Eng Review Failure Modes` 和设计相关节点；独立 CASE 文件不变。不改标题、`Supersedes:` 和恢复点。

<a id="failure-modes"></a>

`## Failure Modes` 固定七列：`| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |`，字段为 `codePath`、`failure`、`rescued`、`rescueAction`、`userSees`、`test`、`logged`；`rescued` 和 `logged` 只允许 `yes | no | partial`。`LOGGED?` 表示失败后有没有留下足够定位的信息，它不单独决定 CRITICAL GAP，但 `no` 或 `partial` 会在 Observability 一项产生问题。整节替换；空数组时不写这一节，已有的被移除。

Implementation Tasks 只承接本轮用户接受的可实施工作；Plan 节点的固定格式见 [Implementation Tasks Format](plan-doc.md#implementation-tasks-format)，语义输入、空任务处理和阶段发布引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md)。

### Plan Direction

本 Skill 在 Phase 1 通过既有 latest/read 取得适用历史方向，只作证据；在 Phase 3 的扩展模式中调用 [Plan Direction](scripts/resolvers/gen-plan-direction.md)，提供已经确认的愿景、范围提案及其决定，保留本轮实际返回的方向编号和严格内容。编号、封闭输入、固定节点、取值、归档、Spec Review 和统计只由该动态合同及其正式接口定义。

本轮 Phase 4 和外部意见使用这一实际结果。[Design HTML](design-html-doc.md#html-3-1) 按其来源规则读取适用方向，不通过本节继承一份重复的格式说明。

### Shared Artifacts

| Artifact | Producer Contract | This Skill's Use |
|---|---|---|
| 阶段任务 | [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 正式 Plan 发布后发布 `plan-review` 任务批次，保留回执中的 `run_id` |
| Plan Direction 和其 Spec Review 统计 | [Plan Direction](scripts/resolvers/gen-plan-direction.md) | 只在两种扩展模式提供愿景和范围决定 |
| 需求重梳的复核证据及 Spec Review 统计 | [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md)、[Plan](plan-doc.md#phase-5-formal-plan) | 同一 Plan 的已有证据节点；统计由公共重梳步骤按实际复核结果记录，父流程不重复写 |
| TODO | [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 写入本轮已批准延期的工作 |
| Review Log | [Review Log](scripts/resolvers/gen-parax-review-log.md) | 输入本轮主审与外部意见的真实语义值 |
| 长期决定与方向摘要 | [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 长期决定形成时即时记录；Plan 发布且 Ledger 成功后另写方向摘要 |

### Dashboard and Review Report

直接引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 和 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md)。同一次调用的看板和报告共同描述当前准确 Plan，展示时使用原始结果。Phase 6 用实际 Dashboard 判断后续评审建议；Report 只汇总结果，不替代 Ledger，也不要求其他评审通过后本 Skill 才能结束。正式节点位置见 [Plan](plan-doc.md#formal-plan)，统一评审报告保持最后，已有 Case 结果及产物链接由公共报告保留。

---

## 6. Interruption and Rerun

| Interruption | Preserved Result | Continuation |
|---|---|---|
| 方向产物步骤中断 | 公共 Plan Direction 步骤实际已保存的内容 | 按其合同恢复输入；不谎报完成 |
| 正式 Plan 发布前 | 原正式 Plan 和诊断用修订输入 | 不直接改正式文件补洞 |
| 业务 Plan 已发布、严格回读未完成 | 同一正式路径和成功发布结果 | 只补 `read-published`；成功后进入阶段任务 |
| 正式 Plan 发布并严格回读后、后续步骤前 | 已发布 Plan 及已成功的公共产物 | 依 Tasks、TODO、Ledger 合同处理真实结果，不重复询问已定事项，也不重写已由公共重梳步骤处理的统计 |
| Ledger 成功后、报告前 | Plan 和实际 Ledger | 按 Dashboard、Report 合同生成报告 |
| 完整结果已发布 | 本轮真实结果 | 精确重跑按各公共工具自己的合同 |

失败时保留能诊断问题的暂存输入，不用 Shell 或直接编辑修补正式 Plan。

---

## 7. Template Integration

| File | Content |
|---|---|
| `skills/plan-review/SKILL.md.tmpl` | frontmatter、`{{PREAMBLE}}`、`{{BASE_BRANCH_DETECT}}`、`# Plan Review`、`{{PRIOR_DECISIONS}}`、`{{CAPTURE_DECISIONS}}`（贯穿流程的即时规则与收尾摘要说明）、评审规则、Phase 1（含 `{{PLAN_SELECTION_POLICY:plan-review}}`、`{{TODOS_POLICY:read}}`、系统审查、历史方向 latest/read、回顾检查、UI 范围、预选扩展时的风格参考、Landscape Check、`{{PRIOR_LEARNINGS}}`）、`{{SECTION_INDEX:plan-review}}`、Phase 2（含 `{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}`、`{{COUNTER_EVIDENCE}}`、`{{CONFIDENCE_CALIBRATION}}`）、Phase 3（此时才选扩展则补查风格参考；含 `{{PLAN_DIRECTION}}`）、`{{SECTION:review-sections}}`、Section self-check、`{{EXIT_PLAN_MODE_GATE}}`、宿主原先禁止写根 `TODOS.md` 时实际退出计划模式后沿原决定写入已批准提案 |
| `skills/plan-review/sections/review-sections.md.tmpl` | `{{ANTI_SHORTCUT}}`、十一项检查（Section 11 适用时在本项检查前展开 `{{DESIGN_SYSTEM_POLICY:consumer}}`）、写入接受的修改（含 `{{TASKS_SECTION_EMIT:plan-review}}`）、`{{OUTSIDE_VOICE}}`、Phase 6、Required Outputs、TODO 候选、Completion Summary、发布、`{{PHASE_TASKS_PUBLISH:plan-review}}`、`{{TODOS_POLICY:add}}`、`{{PARAX_REVIEW_LOG}}`、执行入口已规定的方向摘要、`{{REVIEW_DASHBOARD}}`、`{{PLAN_FILE_REVIEW_REPORT}}`、推荐下一步、`{{CAPTURE_LEARNINGS}}`、各模式对照表 |
| `skills/plan-review/sections/manifest.json` | 分段索引：`review-sections`，标题和触发说明为十一项检查、外部意见、Required Outputs、发布和 Review Report，在 Phase 3 之后按宿主方式取得全文 |

占位和宿主生成分别直接引用 [Contract Dependencies](#contract-dependencies)、[Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md) 和 [Host Config](scripts/host-config.md)。上表只规定本 Skill 的模板分工和时机，不要求修改公共生成器、模式或宿主实现。

---

## 8. Verification

只测 `/parax:plan-review` 自身：从调用开始，到推荐下一步和记录经验结束。Autoplan、plan-case-review 和下游 Skill 怎样读取本 Skill 的产物，不混入本 Skill 的测试。模板与接线用结构和顺序断言，产物通过真实命令验证；模型行为由获准的定向付费场景验证。

免费测试：

| Scope | Verification |
|---|---|
| 模板与生成 | 基准分支检测在前言之后、Prior Decisions 之前；Capture Decisions 在 Prior Decisions 后展开一次，长期决定即时记录，Ledger 后另执行方向摘要；Learning 读取在 Landscape Check 之后、分段索引之前；Phase 2 至 3 在主模板，十一项检查到推荐下一步在分段文件；Plan Direction 在提案确认之后、实现决定之前；Claude 读取分段指针目标、Codex 和 AGY 使用完整内联正文；Section self-check 按宿主取得方式核对执行，和 Exit Plan Mode Gate 的位置正确；frontmatter 不含 Edit；生成文件与模板同步，没有未解析的占位 |
| Business branches | 第二节每个分支与正文、流程一致 |
| UI scope | 以最新严格工作稿判断；范围新增 UI、取消 UI 及后续修改使原先跳过的 Section 11 变得适用时，按已有模式深度表执行；SCOPE_REDUCTION 仍跳过 |
| Design system input | 只在 Section 11 适用时引用既有 consumer，传入最新同次快照，将返回的项目设计规范和两项 Plan 设计内容用于一致性检查；核对调用位置、同次输入、结果用途及只读边界，读取状态和失败处理沿公共合同 |
| Plan entry | 选用 plan-review 模式；无适用 Plan 停止；成功后保留准备命令返回的准确路径，再严格读取唯一修订并保持身份 |
| Requirement clarification | 前提挑战时完整重梳，适用 Independent Review 与 Spec Review 不被跳过；各自许可、宿主、次数与不可用出口不变；候选决定后才回写当前 Plan，不新建或提前发布，不启动下一 Skill |
| Plan updates | 局部基础修改、七列失败模式、整节替换与空数组移除；重梳有对应真实结果才改独立证据或顾虑，合并有效原文和决定审计；无结果保留旧节点且不冒充本轮；工程失败表、设计节点和独立 CASE 不变。`test/plan-review-interruption-recovery.test.ts` 验证真实命令拒写后保留工作稿；`test/gen-plan-review-requirement-clarification.test.ts` 验证写入或读回失败后保留输入并停止依赖步骤 |
| Clarification statistics | 重梳公共步骤按实际复核结果记录，不等待候选采用或父流程发布；父流程不重复调用，不混入方向或阶段外审记录 |
| Plan Direction integration | 所有模式在 Phase 1 保留历史 latest/read：none 继续，查询或读取错误报原错，只略过依赖该历史证据的判断；生成步骤只在扩展模式、提案决定后和实现决定前调用；本轮严格结果用于主审和外部意见 |
| Tasks and TODO integration | 输入本轮接受与延期的真实工作；阶段发布从正式 Plan 取任务，与保留的最终输入核对，成功后清理输入；非扩展模式不因 TODO 决定读写方向产物；已定事项不再问 |
| Outside Voice integration | 三家宿主在严格回读修订后调用，消费单份有效结果或 null；完整展示实质意见，沿用已有适用决定，仍需取舍的才问；主审和外部计数分开 |
| Ledger and report integration | 传准确 Plan 和冻结语义值；Ledger 先于 Dashboard；报告来自同次看板调用；下一步按适用设计、可选 BDD、工程及跳过选择；无适用的已完成 Case 结果且本轮未决定时提供选项，已有结果或明确选择时不重复问；不跳过本轮收尾；范围缩小影响旧图时只交 PDR 引用更新，不擅改设计节点；旧 CASE、工程与清单按实际影响给建议，交接准确 Plan 与最新已发布快照 |

付费 E2E 只验证确定性测试替代不了的真实模型行为，每个场景到目标边界即停止：

1. Claude 宿主，HOLD_SCOPE、没有 UI：Claude 和 Codex 都可用，外部意见只调用 Codex 一次；拿到有效结果后完整展示，不再调用 Claude，清理临时文件后停止。
2. SCOPE_EXPANSION、有 UI：选定模式，写入并严格读取 Plan Direction，拿到第一份可用的 Spec Review 结果后停止。
3. 前提挑战中用户选择借用 `/parax:plan` 梳理：完整读取 Plan 及所需 Section，执行需求梳理、适用独立复核、Spec Review 和候选决定；采用改动并严格回读同一 `PLAN_TEMP`、返回 Foundation Analysis 后停止。许可、拒绝、不可用和候选修改按单分支定向场景核对，不把进入第一步当作完整借用通过。
4. 前提挑战中用户拒绝借用 `/parax:plan`：继续评审，本轮不再问，形成继续执行的证据后停止。
5. Claude 宿主，Codex 不可用：外部意见只用 Claude 的结果，展示后停止。

测试隔离 HOME、PARAX_STATE_ROOT 和 TMPDIR；付费 E2E 保留真实认证边界，不修改认证状态。

---

## 9. Shared Boundary

所有公共规则直接见 [Contract Dependencies](#contract-dependencies)。需求重梳沿其现有专用生成器和独立合同定义完整步骤及字段权限；不新增占位，不因此修改公共前言、构建器、通用复核、统计或 Plan 读写工具，也不改变其他消费者的产物合同。Autoplan 对这一受控借用的决定和发布边界由自己的合同规定。分段索引只描述本 Skill 的入口；公共工具的内部验证由各自独立合同负责，本 Skill 验证调用位置、输入和结果消费。
