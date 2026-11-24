# Plan Design Review Contract

本合同定义 `/parax:plan-design-review` 的六阶段独立评审、在 Autoplan 中的适用边界及实际消费的公共设计接口。四个可选设计入口的完整业务分别由各自合同定义。

## Invocation Modes

独立调用时执行本文完整流程，Focus 等业务问题等待用户决定；无 UI 时按 [UI Scope](#pdr-05) 区分无需改动与已确认取消影响旧批准图的情况，只在后一种情况下沿已有 writer 发布引用变更。作为 Autoplan 阶段时按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 使用同一最新工作稿：先通过系统审计核对当前确认范围及已有批准图，有 UI 再完整执行 Focus、适用视觉流程、七项检查和 post-pass；中间业务决定包括图片选择和批准，按编排已有决定规则处理；图片生成、批准保存和读回仍使用公共接口；设计外审通过原 `DESIGN_OUTSIDE_VOICES` 使用 Design Runtime 的 Autoplan 分支，消费父级预检和前序需求发现。无 UI 不执行视觉和七项评审；必要的原引用更新留在共用 `PLAN_TEMP`，不删除它，也不生成设计任务或主审记录。有 UI 时交本轮主审与视觉结果及任务输入；无 UI 时任务输入为 `none`、`designReview=null`。正式发布、日志、报告、下一步选择及退出不在本阶段重复执行。

<a id="contract-relations"></a>

## Contract Relations

五份合同分别定义自己的入口、用户决定和完成条件；跨合同引用用于复用产物或规则。

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、项目设计规范、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan)、已有的 [/plan-review](plan-review-doc.md#formal-plan) 修订 | /plan-design-review | 同一正式 Plan 的完整快照；`parax-plan.ts read-published` | 入口选准并完整读一次，用其中当前已确认需求与范围做设计；没有 Plan 停止，没有需求评审结果不要求补跑 |
| [/design-consultation](design-consultation-doc.md#consultation-system) | /plan-design-review | 项目最上层的 DESIGN.md，或选定 Plan 内的 Proposed DESIGN.md / Approved Design Direction | 系统审计与 brief 使用已有内容；PDR 不创建或改写项目最上层的 DESIGN.md |
| /plan-design-review | [/design-html](design-html-doc.md#html-3-1)、可选参考的 [/design-review](design-review-doc.md#review-3-1) | Plan 的四列 Approved Mockups；严格 Plan reader 后另读准确 PNG | 下游按自己的来源选择规则读取；不以目录当前批准替换 Plan 图片，不声称同路径保留了旧像素 |
| /plan-design-review | 可选的 [Plan Case Review](plan-case-review-doc.md#upstream-consumption) | 同一 Plan 中已确认的流程、交互状态、验收要求与 Approved Mockups；完整 Plan reader，适用图片另读 | 手动链由用户选做产品行为用例评审；Autoplan 固定交 Case；没有图片不编造像素，设计记录不当作用例完成记录 |
| /plan-design-review | [Plan Eng Review](plan-eng-review-doc.md#contract-relations) | 同一 Plan 已确认的设计文字、约束和图片引用；完整 Plan reader | 工程根据已确认设计分析实现与测试；不再读 Board、图片或项目最上层的 DESIGN.md，不要求 PDR 必须先跑 |
| /plan-design-review | 用户或后续明确选择的流程 | 正式 Plan、独立阶段任务、Dashboard 和 Review Report；任务用公共单文件 reader | 正式 Plan 发布回读后才发布本阶段任务；完整收尾后交准确路径和推荐 |

<a id="dynamic-contracts"></a>

## Contract Dependencies

公共动态构建是独立工具合同。调用时直接遵守下表链接中的输入、输出、确认、失败和宿主规则；这里只规定本 Skill 在哪一步引用、提供哪些业务信息以及怎样使用结果。流程图和分支表中的“按公共合同执行”包含该合同的全部适用分支。

公共规则仅以 `notes/scripts/` 下对应合同为准。

前言顺序引用 [Preamble](scripts/resolvers/gen-preamble.md)；问题格式、工具选择和等待引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)；会话恢复引用 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)；完成状态引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。各入口自己的业务决定仍写在本合同，不用另一入口的确认代替它。

| Dynamic contract | Input / context | Call site | Consumed output |
|---|---|---|---|
| [gen-preamble](scripts/resolvers/gen-preamble.md) | tier 2 / 当前 Skill | 入口 | 已生成的公共前言 |
| [gen-ask-user-format](scripts/resolvers/preamble/gen-ask-user-format.md) | 当前待决定事项 | 本 Skill 的每次提问 | 真实用户决定或公共失败出口 |
| [gen-context-recovery](scripts/resolvers/preamble/gen-context-recovery.md) | 当前 Skill 和会话上下文 | 公共前言约定的触发位置 | 可用上下文提示 |
| [gen-completion-status](scripts/resolvers/preamble/gen-completion-status.md) | 本轮实际完成与限制 | 结束或受阻 | 公共状态和实际证据边界 |
| [gen-base-branch-detect](scripts/resolvers/gen-base-branch-detect.md) | 当前仓库 | Phase 1、首个业务问题前 | 基线分支与平台 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | Phase 1 | 适用的长期决定 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md) | plan-design-review / 本轮长期决定 | Phase 1 的 Prior Decisions 后展开一次，贯穿后续业务 | 按公共规则即时处理；不以 Plan、图片或日志发布为前提 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | plan-design-review | Phase 1 | 准确 PLAN_FILE 与完整 PLAN_SNAPSHOT |
| [gen-todos-policy](scripts/resolvers/gen-todos-policy.md) | read；批准延期事项用 add | 系统审计；按[第十七节](#pdr-17)保存获准 Add | open 项及本次新增结果 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consumer / 当前 Plan 快照 | 系统审计 | 严格读取的项目设计规范、同版 Proposed DESIGN.md 与 Approved Design Direction；只读不写 |
| [gen-anti-shortcut](scripts/resolvers/gen-anti-shortcut.md) | plan-design-review | 主模板进入 Review Section 前、Learning 之前 | 七项检查的公共交付约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务关键词 | 主模板反捷径条款之后、进入 Review Section 前 | 实际相关经验 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | PDR 上下文、target brief、准确设计目录与图片列表；Autoplan 外审另带父级已有预检及需求阶段实际发现 | UI gate 后只检查能力；Phase 3 输入就绪后生成和逐图检查，视觉结束后按调用方式执行独立意见 | 批准目录、准确 PNG、实际反馈或自动决定说明，以及独立意见、设计对照表和来源 |
| [gen-tasks-section](scripts/resolvers/gen-tasks-section.md) | plan-design-review | Phase 5 暂存任务及正式 Plan 发布后的阶段发布 | 严格任务产物和准确路径 |
| [gen-parax-review-log](scripts/resolvers/gen-parax-review-log.md) | plan-design-review | Completion Summary 后 | 四个冻结数字对应的真实记录 |
| [gen-review-dashboard](scripts/resolvers/gen-review-dashboard.md) | plan-design-review / PLAN_FILE、本轮逐条未决及适用的双路发现比对 | Review Log 成功后 | REVIEW_OUTPUT.dashboard 和 reportPath |
| [gen-plan-file-review-report](scripts/resolvers/gen-plan-file-review-report.md) | 同一 REVIEW_OUTPUT | Dashboard 显示后 | 正式 Plan 内的报告 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | plan-design-review | 报告发布后 | 可复用经验的实际保存结果 |
| [gen-exit-plan-mode-gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | 本轮 Plan、日志和报告 | Handoff / self-check 后 | 退出条件 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="pdr-01"></a>

## 1. Scope and Entry

Plan Design Review 评审一份已经发布的正式 Plan，补齐当前需求或任务的界面、交互、视觉、响应式、无障碍和实施设计，并把用户确认的结果写回同一个 `PLAN_FILE`。

评审只使用普通、直接的技术语言，只处理当前需求或任务涉及的界面、交互、视觉和实施约束，不扩大需求范围，不增加无关目标或路线规划。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

消费已有产物时，明确准确路径、读取接口、使用步骤、用户确认后的写入目标，以及失败时的停止位置。公共动态构建直接引用自身合同。

Standalone `/plan-design-review` 指用户直接运行 `/parax:plan-design-review`，评审一份由 `/parax:plan` 发布的正式 Plan。

主 Skill 模板使用以下 frontmatter：

```yaml
---
name: plan-design-review
description: |
  Reviews UI and UX decisions in an existing Plan and writes approved constraints
  back before implementation. Use before code; audit a running page with design-review.
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - Agent
  - AskUserQuestion
when_to_use: |
  Use when the user wants a focused pre-implementation review of UI, UX, interaction,
  or visual decisions in an existing Plan.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

该工具集合支持严格读取和写入语义输入、Comparison Board、可选 Claude subagent 以及用户决定。正式 Plan 的结构写入由 TypeScript 命令完成。

它的固定目标是：

- 先读取当前项目决定，七项检查开始前读取可复用 Learning；
- 选择并严格读取一份正式 Plan；
- 确认这份 Plan 是否包含 UI；
- 通过共享 TODO reader 和仓库证据完成系统审计；
- 在详细检查前生成并确认真实视觉方案；
- 视觉方案确认后调用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的可选独立检查，消费当前宿主的实际结果；
- 完成七项设计检查；
- 一个问题对应一个用户决定；
- 把接受的决定写入正式 Plan；
- 写出实施任务、Completion Summary、Review Log、Dashboard 和 Review Report；
- 按公共规则即时处理长期决定，在收尾保存适用的 Learning；
- 按公共提问格式推荐适用下一步，由用户选择 Case、工程或其他适用工作，也可结束，再完成 Section self-check 和 Exit Plan Mode gate。

整个评审固定应用以下设计规则。

### Core Design Principles

- Empty state 必须提供上下文、明确的主要动作和适合当前任务的表达，不能只显示“没有数据”；
- 每个 screen 必须说明用户首先、其次、最后看到什么；
- 使用具体的字体、颜色、间距、布局和交互决定，不使用 `clean modern` 一类空泛描述；
- 长名称、零结果、网络失败、首次使用和重复使用都属于正式设计内容；
- 拒绝通用卡片网格、普通 hero 和机械重复的三列功能区；
- mobile 不能只是把 desktop 内容纵向堆叠；
- keyboard、screen reader、contrast 和 touch target 必须写入 Plan；
- 默认先删除不能服务用户目标的元素，再考虑增加内容；
- 每个界面决定都必须说明它如何建立或损害用户信任。

### Review Reasoning Rules

- 评审完整流程和 screen 之间的关系，不孤立检查单个页面；
- 分别检查弱网、单手操作、首次使用和高频重复使用；
- 信息层级始终回答用户先看什么、再看什么；
- 当界面只能保留三项内容时，明确选择最重要的三项；
- 先提出需要回答的问题，再给设计判断；
- 主动检查长文本、零结果、失败、色觉差异和 RTL 等边界情况；
- 最好的设计不要求用户注意设计本身；界面在不打断任务的情况下工作即为正确结果；
- 设计判断必须能追溯到具体规则，不能只写“感觉不对”；
- 同时检查最初五秒、最初五分钟和长期使用后的体验；
- 重要流程使用 storyboard 说明每一步的动作、反馈和情绪变化。

<a id="user-behavior-rules"></a>

### User Behavior Rules

在评审规则位置引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 UX 输出。PDR 将它用于信息层级、导航、用户旅程和交互状态的判断，不重复公共规则正文，不以引用代替七项检查。

### Page Type Rules

评审前先把界面分为 `MARKETING/LANDING`、`APP UI` 或 `HYBRID`。`HYBRID` 的宣传区域使用 landing 规则，功能区域使用 app 规则。

`MARKETING/LANDING` 固定检查：

- 首屏是一张完整构图，不是 dashboard；
- 层级是 brand、headline、body、CTA；
- typography 有明确选择，不使用默认字体栈；
- 背景不能使用单调的平面单色，使用服务内容的 gradient、image 或 subtle pattern；
- hero 使用 full-bleed 构图，不使用嵌套、平铺或圆角卡片式 hero；
- hero 只保留 brand、一个 headline、一个 supporting sentence、一个 CTA group 和一张 image；
- hero 不使用 card；其他位置只有当 card 本身就是交互对象时才使用 card；
- 每个 section 只有一个目的、一个 headline 和一句简短说明；
- 使用两到三个服务层级、空间关系或反馈的 motion；
- color 使用变量，默认只使用一个 accent，不使用普通紫色白底方案；
- copy 使用用户能理解的界面语言，不写设计说明；
- 使用 composition-first、最多两种字体、默认无 card、首屏像 poster 而不是文档。

`APP UI` 固定检查：

- surface 层级平静，typography 清楚，颜色数量克制；
- 信息密度高但仍可阅读，减少无关 chrome；
- 明确 primary workspace、navigation、secondary context 和一个 accent；
- 不使用 dashboard card mosaic、粗重 border、装饰 gradient 或无作用 icon；
- copy 只用于方向、状态和动作，不使用宣传语气；
- 只有当 card 本身就是交互对象时才使用 card；
- section heading 必须说明当前区域是什么或用户可以做什么。

所有页面固定检查：

- color system 使用 CSS variables；
- primary display/body font 不使用 Inter、Roboto、Arial 或 system font stack；
- 每个 section 只承担一个任务；
- 删除不帮助用户完成任务的文案；
- card 必须有明确存在理由；
- body text 不小于 16px，正文 contrast 不低于 4.5:1；
- form field 有值时 label 仍然可见；
- visited link 和 unvisited link 必须可以区分；
- heading 必须在视觉上更靠近它所介绍的内容。

### Hard Rejections

以下任一情况直接作为 finding：

- 首屏是普通 SaaS card grid；
- 图片精美但 brand 很弱；
- headline 很强但没有清楚动作；
- 忙乱图片放在文字后方；
- 多个 section 重复相同情绪或宣传句；
- carousel 没有叙事用途；
- app UI 只是连续堆叠 card，没有真正的 layout。

### Seven Litmus Checks

每次视觉评审回答：

1. 首屏能否立即识别所属应用、服务或功能；
2. 是否有一个明确的视觉焦点；
3. 只扫描 headline 能否理解页面；
4. 每个 section 是否只有一个任务；
5. 每个 card 是否确实必要；
6. motion 是否改善层级或氛围；
7. 去掉所有装饰性阴影后，设计是否仍然精致、有质感。

### AI Slop Blacklist

以下模式必须检查并报告：

- 紫色、蓝紫色 gradient 背景；
- 三列对称功能区，每列都是圆形 icon、粗体标题和两行说明；
- 用彩色圆形 icon 装饰 section；
- 所有 heading、说明和 card 全部居中；
- 所有元素使用同一个大圆角；
- 用 blob、浮动圆形或波浪 SVG 填补空白；
- 用 emoji 作为 heading 或列表的设计元素；
- card 使用彩色左 border 作为装饰；
- 使用 `Welcome to`、`Unlock the power of` 或 `all-in-one solution` 一类通用 hero 文案；
- 固定重复 hero、三项功能、testimonial、pricing、CTA 的 section 顺序；
- 使用 `system-ui` 或 `-apple-system` 作为主要 display/body font。

### Priority Under Context Pressure

即使上下文受限，仍然执行全部七项检查。优先保证 UI scope、Design Assessment、视觉方案、Interaction State Coverage、AI Slop Risk、Information Architecture 和 User Journey 完整，不得用压缩输出作为跳过其他检查的理由。

本合同覆盖：

- standalone `/plan-design-review` 从进入到退出的六阶段流程；
- 本阶段使用的项目决定、Learning、正式 Plan、TODO、`DESIGN.md`、历史评审和仓库证据；
- 共享前言、提问、等待、上下文恢复、输入 reader 和产物 writer 在本阶段的调用位置、输入与结果消费；
- 本阶段的视觉 brief、用户决定、批准图片和可选独立检查结果的使用；
- `Approved Mockups`、阶段任务、TODO、Review Log、Dashboard 和 Review Report 的生成、写入、回读与完成；
Design Consultation 的完整入口、提案与发布见 [Design Consultation Contract](design-consultation-doc.md#consultation-workflow)。
Design Shotgun 的完整入口、视觉选择与可选 Plan 写回见 [Design Shotgun Contract](design-shotgun-doc.md#shotgun-workflow)。
- [Design Runtime](scripts/resolvers/gen-design-runtime.md) 与 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 在本入口的实际读写交接；公共图片生成、目录、Board、feedback 和 approval 规则不在此重定义；
- 当前 Skill 的 `.tmpl`、生成文件、Section、实际引用的动态 resolver、CLI、库和正式宿主产物；其他入口在各自合同内核对。
- 上述流程的失败、中断后重跑、重新生成和新一轮评审；
- 上述行为的免费定向测试和必要的窄付费 E2E。

三个入口都在自己的流程内展开公共设计生成块。Plan Design Review 的六阶段、评分、阶段任务、日志和退出规则只属于本 Skill；另外两个入口按各自合同执行。Handoff 交付产物与推荐入口。

正式 Plan 的公共发布接口引用 [Plan Contract](plan-doc.md)，本 Skill 拥有的 Approved Mockups 输入和合并规则见 [Approved Mockups](#pdr-15)。日志、任务、TODO、Dashboard 和 Review Report 直接使用 [Contract Dependencies](#dynamic-contracts) 中的对应工具，不复制其解析、派生、锁和写入实现。

<a id="pdr-02"></a>

## 2. Execution Flow

```text
Same run → first unfinished step (§22); inline → resume under the original Autoplan invocation
New run → invocation mode
  ├─ Autoplan inline → latest shared PLAN_TEMP → check existing mockup scope / apply confirmed reference changes → no UI: return shared draft without design review; UI: full PDR with parent image decisions and the public inline outside-review path → return task input, main review status and counts, visual outcome and outside-review source → return to Autoplan
  └─ Standalone → follow the standalone flow below
Standalone:
Phase 1: public context / prior decisions / immediate decision capture / Plan selection → one revision → system audit → current scope / existing mockups → UI gate → existing public image capability check
  no Plan → recommend Plan
  affected existing mockups → confirmed removal / keep valid images and update approved Notes as needed → existing whole-list writer / readback
    unconfirmed scope or unresolved reference conflict → report owning decision; no inconsistent publication
  no UI + no reference change → discard own unpublished revision and stop
  no UI + confirmed reference change → Plan publish/read only → explain CASE / Engineering impact and stop; no design completion record
Phase 2: score / reuse / targets → Focus decision
Phase 3:
  visual → per requested set: full brief / own directory / A/B/C → public Generate and Inspect (reuse successful capability check) → own Board and approval
    single set → use its approved image; multiple sets for one screen → once each set has a selection, use the final set named in feedback or settle it in the same conversation (inline: parent Taste)
  explicit text-only / backend unavailable → public text exit
  → public optional independent advice
Phase 4: learning input → seven passes → findings / TODO decisions / accepted revision updates
  rerun 8+ → quick pass; lower → full; Pass 7 → decisions only
  findings present → final pass result / feedback wait before next pass; zero findings → evidence and continue
  visual path only: below-7 example by consent; Pass 4 redraw accepted → revise / inspect / feedback / approval → resume Pass 4
  post-pass: important visual change → regenerate or keep Notes
Phase 5: complete mockups → emit tasks to same revision → Plan publish/read → tasks publish/read → approved TODOs: save when allowed, otherwise retain as unsaved
Phase 6: summary → log / dashboard / report / learning → handoff choice: optional BDD / engineering / applicable design work / done; warn on outdated Engineering → self-check / exit → save permission-deferred TODOs after actual exit from Plan Mode
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 同轮续做 | 用本轮路径、决定和回执定位首个未完成步骤 | 独立入口按[第二十二节](#pdr-22)继续；内联由原编排续做 | 不重选 Plan、重做成功步骤或重问已答问题 |
| Autoplan inline | 按 Invocation Modes 执行适用业务，不执行独立入口及收尾 | 共用准确 Plan 与最新工作稿；必要的原引用更新由 PDR 写入该稿 | 无 UI 保留共用稿，无设计任务或主审记录；有 UI 完整评审并交主审状态、实际发现与未决计数、视觉结果和任务输入；图片决定和设计外审按公共 Autoplan 分支，原批准接口和实际读回不变 |
| 正式 Plan | 缺失推荐 /plan；选定后本轮不换 Plan | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md)，成功后创建唯一修订 | 完整快照和准确临时路径；错误不当缺席 |
| UI scope | 无 UI 不进入视觉或七项评审 | 无引用变化丢弃本入口未发布修订；获准移除引用或更新仍适用图片的 Notes 时只发布 Plan 并回读，再说明 CASE／工程影响 | 不生图、不评分、不写设计任务、TODO、主审日志或报告，不把引用更新冒充设计完成 |
| 系统与复用 | 已有系统作为约束；缺失只推荐 Consultation | System Policy consumer 严格读取项目设计规范与同版 Plan 设计节点；系统审计核对组件证据 | 损坏不是缺失；不直接打开或创建该文件，不混读 Plan 版本 |
| Assessment 与 Focus | 列 targets 和评分，等待 Focus 决定；方向疑点留到收尾按条件推荐 | 一次提问后才继续；低分或方向疑点本身不提前结束本轮评审 | 即使重点改变仍执行七项；真实业务冲突沿 Scope 的停止规则 |
| 视觉路径 | UI gate 后只查能力；Focus 和完整输入确认后默认进入视觉；明确 text-only 或不可用走公共出口 | 默认一组，同屏明确要求多组时逐组处理；把各组已确认的 brief、独立目录和 A/B/C 图片列表传给 [Design Runtime](scripts/resolvers/gen-design-runtime.md)，执行已有 Generate and Inspect 与后续流程，复用本轮成功的能力检查 | 每组独立 Board，沿公共出口选图；单组直接采用，同屏多组各自选完并按[第九节](#pdr-09)确定最终采用组后，才进入独立意见和七项检查 |
| 独立意见 | 视觉结束后、七项检查前，按独立或 Autoplan 调用方式引用公共分支 | 准确完整 Plan 交 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；编排内另交父级预检和前序需求发现 | 只执行对应分支一次；真实意见和设计对照表进入对应 pass，编排内再将来源交父级汇总，不替代检查 |
| 重跑评分 | Pass 1–6 达 8 快查，低于 8 完整查；Pass 7 始终完整 | 每轮重新取证与评分；新 finding 回到完整处理 | 快查仍有本轮证据，不沿用旧通过 |
| 低分示例 | 本轮走视觉路径且低于 7 时询问；同意才出示例 | 按 Rating Method 生成临时示例 | 不进入正式批准、目录或 Approved Mockups |
| finding 决定 | Apply、Defer 或 Keep | 一问题一决定；对应 Plan 字段更新并严格回读 | 保留无关内容，未答复不擅写 |
| 评分与零 finding | Pass 1–6 重评至 10 或明确接受；Pass 7 计决定数 | 独立模式有 finding 时展示本项最终结果并等待反馈；零 finding 列实际 screen/state/file/字段证据后继续 | 不得省略任何一项；已有最终继续答复不重复问；Autoplan 段末反馈沿父级规则 |
| TODO 决定 | 当前 finding 内决定 Add、Skip 或 Build | Build 回当前 Plan；普通会话在 Phase 5 写 Add，宿主 Plan Mode 禁写根 TODO 时留待实际退出后写 | 不重问；按实际回执报告，单项失败或受限待写不挡独立收尾 |
| Pass 4 重画 | 发现实际图片有问题时提出修改；同意才重画 | 在该图所属组的原目录走既有检查、反馈和批准，回到当前检查 | 使用实际结果；末尾 post-pass 仍只执行一次 |
| post-pass | 无重要变化保留；有变化选 Regenerate 或 Keep | 重新引用视觉步骤，或只合并已确认 Notes | 只有一次 post-pass；文本出口不重启生图 |
| mockups 合并 | 按每个 screen 最终采用的批准图新增或替换一行，保留未受影响且仍有效的 screen；取消范围涉及的记录按明确决定移除 | 当前范围核对与最终合并共用已有完整列表 writer；空列表移除节点；未确认或仍冲突不发布不一致引用 | 不删图片文件、不撤销图片批准，不从旧目录加回已取消记录，Notes 变化不重复批准 |
| Plan 与任务发布 | 完整设计评审先将本轮任务暂存于同一修订，再发布并读回 Plan，再发布阶段任务；无 UI 引用更新只走 UI Scope 的 Plan 保存 | 引用正式 Plan 接口与 Phase Tasks，不另设发布入口 | 完整评审的真实零任务按公共合同完成；无 UI 不伪造零任务或设计完成记录 |
| 完成状态 | 打分项全部至少 8 才 design-complete；否则说明未决 | 冻结 Summary 数字，再交公共日志和报告 | 失败不改已成功产物、不宣布后续完成 |
| Handoff | 按手动链提供可选 Case、工程、方向问题及视觉产物的适用选择，始终可结束 | 公共提问格式；只推荐，之后 self-check 和公共 exit | Case 由用户选；尊重工程开关；缺少可选产物不补造 |
| Earlier Engineering | 本次重要设计变化可能未被旧工程结论和 QA 清单覆盖时，明确提醒 | Handoff 按既有工程开关给重评建议 | 依据实际确认的变化说明旧工程结论及 QA 清单的适用范围 |

### Branch Paths

```text
同轮续做 → 原路径、决定和回执定位首个未完步骤；内联由原编排续做
Autoplan inline → 共用最新工作稿，必要的原引用更新留在该稿；无 UI 不执行设计评审，有 UI 完整执行，图片决定和设计外审按公共 Autoplan 分支，交本轮主审与视觉结果、任务输入及外审来源，发布归编排
正式 Plan → 缺失推荐 /plan；选定后本轮不换 Plan
UI scope → 无 UI 不做视觉或七项评审；无引用变化丢弃本入口未发布稿，获准移除引用或更新 Notes 时只发布 Plan 引用并回读，再说明 CASE／工程影响
系统与复用 → 已有系统作为约束；缺失只推荐 Consultation
Assessment 与 Focus → 列 targets 和评分，等待 Focus 决定；低分或方向疑点本身不提前结束评审，收尾按条件推荐；真实业务冲突沿 Scope 的停止规则
视觉路径 → UI gate 后只查能力；Focus 和完整输入确认后逐组生成 A/B/C，各组独立目录和 Board，单组直接采用；同屏多组各自选完，独立调用沿原反馈确定最终采用组，内联沿父级 Taste，再进独立意见和七项；复用成功的能力检查，明确 text-only 或不可用走公共出口
独立意见 → 视觉结束后、七项检查前按调用方式引用公共分支；Autoplan 另交父级预检和前序需求发现，实际结果交检查与父级汇总
重跑评分 → Pass 1–6 达 8 快查，低于 8 完整查；Pass 7 始终完整
低分示例 → 本轮走视觉路径且低于 7 时询问；同意才出示例
finding 决定 → Apply、Defer 或 Keep
评分与零 finding → Pass 1–6 重评至 10 或明确接受；Pass 7 计决定数；独立模式有 finding 时展示最终结果并等反馈，已有最终继续答复不重复问；零 finding 列证据后继续；Autoplan 沿父级规则
TODO 决定 → 当前 finding 内决定 Add、Skip 或 Build；普通会话在 Plan 和阶段任务读回后写 Add，受限时标待写，实际退出后按原决定写
Pass 4 重画 → 同意后沿该图所属组的原目录重画、检查、收反馈并批准，再继续当前检查
post-pass → 无重要变化保留；有变化选 Regenerate 或 Keep
mockups 合并 → 按当前确认范围新增、保留、替换或移除记录，完整列表沿已有 writer 写回；未确认或仍冲突不发布，不删图片或撤销批准
Plan 与任务发布 → 完整设计评审先暂存本轮任务，发布并严格读回正式 Plan 后再发布阶段任务；无 UI 引用更新只保存 Plan
完成状态 → 打分项全部至少 8 才 design-complete；否则说明未决
Handoff → 按手动链提供可选 Case、工程和其他适用选择，始终可结束
Earlier Engineering → 重要设计变化可能未被旧工程结论及 QA 清单覆盖时提醒，按工程开关给重评建议
```

<a id="pdr-03"></a>

## 3. Plan Selection and Revision

同轮返回先按[第二十二节](#pdr-22)定位停点。新一轮独立评审按 [Base Branch](scripts/resolvers/gen-base-branch-detect.md)、[Prior Decisions](scripts/resolvers/gen-prior-decisions.md) 取得项目证据，随后展开一次 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 的 `plan-design-review` 即时规则，贯穿后续步骤；适用决定、写入和失败处理沿公共合同。再引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的 `plan-design-review` 模式，消费准确路径与完整快照。

本 Skill 必须消费一份正式 Plan：保留返回的准确 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`，核对 Problem Statement 与本次任务。无正式 Plan 时不进入六阶段，推荐 /plan。

选择成功后，用 `parax-plan.ts prepare-revision` 建立本轮唯一的完整修订，保留返回的准确 `PLAN_TEMP`；`read-revision` 的完整返回替换本轮快照。每个接受的决定都作用于这一修订，成功写入后严格回读；不重新选择更新的 Plan，不直接 Edit 正式文件。正式 Plan 结构与 writer 归 [Plan Contract](plan-doc.md)，本合同只规定各项评审决定写到哪个既有字段。

<a id="pdr-04"></a>

## 4. System Audit

进入 Design Assessment 前读取：

- 正式 Plan 的完整严格快照；
- 当前分支和基线分支的差异；
- 最近十五个相关提交；
- `CLAUDE.md`；
- 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 `consumer` 模式，消费严格读取的项目最上层的 `DESIGN.md` 全文以及同一 `PLAN_SNAPSHOT` 中的 `proposedDesign`、`approvedDesignDirection`；
- `parax-todos.ts check` 返回的 `content`、`open` 和 `completed`，其中只把与本需求相关的 open 设计事项作为当前证据；
- 当前仓库中相关生产入口、调用者和直接依赖的准确源码；
- Plan 提到的 screen、component、navigation 和用户交互生产文件；
- 仓库中已有的 component、token、layout、content 和 interaction pattern；
- [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 规则筛选出的当前 Plan 评审历史，用作本轮审计证据。

TODO 读取引用 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `read` 模式，当前阶段不写；仓库取证使用现有仓库工具，关键结论对照当前源码核实，未取得的证据如实说明。

输出审计结果：

```text
Plan
Branch
UI scope
DESIGN.md status
Existing patterns
Prior review status
Design-related TODOs
```

项目设计规范存在且已严格读取时，全部视觉和交互决定以它和用户已经确认的当前 Plan 设计决定为约束；Plan 设计节点来自同一完整快照，不另开文件读取。项目设计规范缺失时说明缺口并推荐 `/parax:design-consultation`，随后使用已有 Plan 设计约束、仓库模式和通用设计原则继续。读取、缺失与错误出口直接引用 System Policy；本 Skill 不创建或重写项目最上层的 `DESIGN.md`。

历史评审使用既有 Review Log 严格读取结果，按 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 的 Plan 归属与时间窗口消费；本轮只把当前准确 Plan 的相关记录作为审计证据。

先前评审反复指出同一位置时，本轮重点核对该位置，并说明它现在是否已经解决。历史记录作为本轮取证依据。

---

<a id="pdr-05"></a>

## 5. UI Scope

以下属于 UI scope：

- 新建或修改 screen、page、form、navigation 或 visual component；
- 改变用户能看到、点击、输入、等待、恢复或完成的交互；
- 改变 frontend framework；
- 改变 design-system token、component contract 或响应式行为。

以下不属于 UI scope：

- 纯 backend、API、infrastructure 或 internal refactor；
- 修改 frontend 源码但不改变用户看到或操作的结果；
- 只涉及构建、测试、日志或内部状态，且没有用户可见影响。

必须列出用于分类的 Plan 段落、生产文件和用户可见行为证据，再给出结论。

UI 判断同时核对最新 Plan 的已确认范围与 `PLAN_SNAPSHOT.approvedMockups`。取消页面或功能的决定必须已反映在这一版 Plan；尚未确认或正文仍矛盾时交回需求所属流程，不凭无 UI 分类、文件时间或目录内容推断移除。没有 UI 变化也不等于全部旧图自动作废。

被已确认取消范围影响的记录，沿已有 finding／mockup 决定规则明确保留或移除；原决定已明确覆盖对应记录时不重复询问，未获准时不擅改。保留未受影响且仍有效的记录；部分 screen 仍有效且无需重画时，保留原图并按确认结果更新 Notes；有 UI 且需要重画的目标进入后续视觉流程，不因一个功能取消就丢掉整张仍适用的图。引用修改使用 [Approved Mockups](#pdr-15) 的完整列表和 `replace-mockups`，随后严格回读。移除的是当前 Plan 的目标引用，不删除图片文件、历史记录或撤销 Design Runtime 的真实批准。已取消的记录不能因为目录里还留着批准图片而重新合入。

Autoplan 中，原引用变更沿既有业务决定分类暂存在共享工作稿，最终业务关口决定是否发布，不另设中途业务确认；未接受的 User Challenge 不当成已取消需求。图片选择和批准沿编排规则，工具自身权限与已有保存、读回接口不变；Plan 引用移除不调用图片批准或撤销操作。确认不足或原引用仍与当前范围冲突时，说明具体记录及所属决定，不把不一致来源交给 Case 冒充已同步。

无 UI scope 时：

```text
This Plan has no UI scope. Plan Design Review is not applicable.
```

无引用变化时，删除本入口自己尚未发布的 `PLAN_TEMP` 并结束。已有获准的引用变化时，先展示完整最终列表，只使用第十八节已有 Plan 发布与严格回读命令保存同一正式 Plan；随后交准确路径，说明受影响 CASE 需由 Case 修订，并按手动链说明旧工程结论和清单的影响。两种情况均不生成视觉产物、不评分，不写设计阶段任务（也不写零任务）、TODO、Review Log、Dashboard 或 Review Report，不声称完成设计评审。保存失败沿原 Plan 失败规则停止，保留诊断；未获准移除或仍有来源冲突时不发布该引用变更。Autoplan 不执行上述独立发布或清理，只返回共用工作稿中的实际引用结果，最终发布归编排。

UI scope 成立后、Design Assessment 之前，只执行 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 DESIGN_SETUP 中已有图片能力检查，消费实际结果并告诉用户。可用时继续 Assessment 和 Focus，完整 briefs、准确目录及原标签图片列表确认后，才执行同一公共文本的 Generate and Inspect；后续视觉步骤复用本轮已成功的能力检查结果。不可用时走公共合同的 PDR 文本出口。

<a id="pdr-06"></a>

## 6. Design Assessment

UI scope 成立后列出有序 review targets。每一项是一个 screen 或 section。

每项说明：

- screen 或 screen set 名称；
- 用户入口；
- primary action；
- 用户首先、其次和最后看到什么；
- navigation 和其他 screen 的关系；
- 相关 Plan 字段；
- 相关生产文件；
- 可复用 component、token 和 interaction pattern；
- 需要视觉方案表达的内容。

给整个 Plan 的 design completeness 打 0–10 分，并用当前需求的具体内容说明 10/10 是什么。

初始评分低、信息架构存在缺口或发现需求方向疑点时，继续本轮设计评审，在收尾按 [Handoff and Exit](#pdr-24) 的条件推荐需求评审；这些情况本身不作为中途结束的理由。真正的业务冲突仍按 [Scope and Entry](#pdr-01) 的停止规则处理。

依次输出：

```text
Initial Design Rating
DESIGN.md Status
Existing Design Leverage
Review Targets
Focus Areas
```

使用一次 AskUserQuestion 确认 focus areas，默认推荐完整执行七项检查。等待用户回答后才能继续。

---

<a id="pdr-07"></a>

## 7. Design Files

每个 screen 或 section 默认生成一组方案。用户明确要求同一 screen 多组时，按要求的组数逐组处理。在 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/` 下，第一组用 `<screen>-YYYYMMDD/`，同屏后续组依次用 `<screen>-2-YYYYMMDD/`、`<screen>-3-YYYYMMDD/`；`<screen>` 使用小写字母、数字和连字符组成的页面名，日期取本地当天。每组把自己的准确目录、完整 brief 和 A/B/C 原标签图片列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md)，保留该组的返回路径；重画时沿用对应组的原目录。

本 Skill 最终消费批准图片的准确路径、方向与确认反馈，合入 [Approved Mockups](#pdr-15)；Board 身份不进入 Plan。目录里的批准记录不是历史图片快照，不能证明同名图片从未被后续写入覆盖。

<a id="pdr-08"></a>

## 8. Visual Mockups

UI scope 成立且图片能力可用时默认进入视觉方案，用户明确 text-only 时遵从；实际生成、质量检查、后端、失败和无图出口直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)。

每组方案的 brief 来自最新严格 Plan 快照中已经批准的范围、适用 DESIGN.md、仓库可复用模式和用户确认决定；未确认 finding 或模型新增范围不进入 brief。每组提供 A/B/C 三个方向：原始 brief、更大胆、更克制。Focus 与上述完整输入就绪后执行公共 Generate and Inspect，沿用本轮已成功的能力检查。数量限制、原标签、当前生成成功与残留文件的区别、串行生成及检查由公共合同执行。

消费公共步骤返回的实际图像和检查结果，不用文件存在代替视觉证据；完成当前组的生成、检查和选择后再处理下一组。

<a id="pdr-09"></a>

## 9. Board and Approval

每组单独调用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的公共 Board/feedback/approval 流程，用该组的实际图片和准确目录发布独立 Board，只有发布成功才保留该组的 ID 和 URL。独立调用时服务起不来就沿公共对话反馈出口；Autoplan 仅 Board 渲染或发布失败时沿公共自动选择出口。两种调用均消费实际批准回执、准确目录、PNG 和反馈。

网页选择、等待、反馈字段、reader 优先级、重新生成、同 URL reload、聊天出口、批准 schema 和失败恢复全部按该动态合同执行。独立调用由用户选择和确认；Autoplan 内的图片决定按 [Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 处理，公共接口消费对应的实际决定。

逐组用严格批准回执核对选择和准确 PNG。单组直接采用该组的批准图。同屏多组各自选完后，独立调用沿用用户在本轮反馈中已明确的最终采用组；尚未明确，就在原反馈对话中取得该 screen 采用哪一组的决定。内联调用按父级 Taste 规则决定。直接用所选组的批准图作为该 screen 的视觉依据，把对应 PNG、方向和约束交给 Approved Mockups，不再出图、发布 Board 或另行确认。

<a id="design-outside-voices"></a>

### Design Outside Voices

所有 target 均已完成组内选图、同屏多组也已确定最终采用组，或本轮按既定文本出口结束视觉步骤后、七项检查前，通过 `DESIGN_OUTSIDE_VOICES` 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的对应 PDR 分支。独立调用按公共选做规则；Autoplan 使用其编排内分支，在最新完整 Plan 之外交入父级保留的预检结果和需求阶段实际发现。宿主、调用顺序、等待、降级、展示及记录均由公共合同定义，实际设计对照表和来源交本阶段使用，编排内再交父级汇总。

本 Skill 把实际一致问题带入对应 pass，把不同判断并列呈现；Hard Rejection 放在 Pass 1 前。独立意见作为各项检查的证据，Plan 修改仍按 finding 决定执行。

<a id="pdr-10"></a>

## 10. Rating Method

主模板进入 Review Section 前先展开反捷径条款，再引用一次 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)。本 Skill 核对经验与当前 Plan/仓库的关系；读取、跨项目选择和失败规则按公共合同。

Pass 1–6 每项都执行：

1. 给当前 Plan 的该项设计完整度打 0–10 分；
2. 用当前需求说明为什么是这个分数；
3. 说明这项达到 10/10 需要什么；
4. 对每个 finding 分别询问用户；需要提出 TODO 时，按第十七节当场完成该项 TODO 决定；
5. 把接受的决定写入同一个 `PLAN_TEMP`；
6. 严格回读完整 Plan；
7. 重新评分；
8. 重复直到达到 10，或用户明确接受当前结果并继续。

Pass 7 不打分：逐项列出未决定的设计问题，每项按第十二节单独询问并写入 Plan，最后记录已解决和延期的数量。

所有七项都必须执行。零 finding 的检查必须列出实际检查的 screen、state、生产文件和 Plan 字段，再说明没有发现问题并继续。

独立运行时，有 finding 的检查完成修改、严格回读及最终评分后，展示本项最终结果并暂停等待用户反馈，再进入下一项；Pass 7 展示决定处理结果，不评分。已有针对该最终结果的明确继续答复时不重复询问。Autoplan 的段末反馈按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 处理。

重新运行 `/parax:plan-design-review` 时，先重新评分 Pass 1–6。本轮评分达到 8 分及以上的项目执行快速检查，确认原有结论仍符合当前 Plan、仓库和视觉证据；低于 8 分的项目和不打分的 Pass 7 执行完整检查。快速检查仍然是一项正式检查，必须给出本轮证据和分数；发现新问题时恢复完整 finding 流程。

本轮走视觉路径且 Pass 1–6 中某项低于 7/10 时，使用一次 AskUserQuestion 询问是否生成一个“达到 10/10”的视觉示例。用户同意后，图片后端和宿主调用方式引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；本阶段提供当前维度达到 10/10 的 brief，输出为 `${TMPDIR:-/tmp}/parax-ideal-<dimension>.png`，其中 `<dimension>` 使用当前检查名称的 kebab-case。

明确 text-only 或后端不可用时只用文字说明改进，不询问生图。视觉路径中，当前宿主通过 Read 向用户展示实际图片。这张图片只说明该检查达到 10/10 时的视觉结果，属于临时文件，不写入 `designs/`、Approved Mockups 或 `approved.json`。用户接受其中的设计方向时，把确认的要求写入 Plan；正式图片仍通过 A/B/C、Comparison Board 和批准流程产生。

---

<a id="pdr-11"></a>

## 11. Technical Design Passes

### Pass 1: Information Architecture

检查：

- 每个 screen 的页面目的；
- 用户首先、其次和最后看到什么；
- primary action 和 supporting context；
- navigation 位置和 screen 关系；
- 可以删除的界面元素。

写入信息层级和 ASCII screen/navigation diagram。如果首屏只能保留三项，Plan 必须指出这三项及理由。

### Pass 2: Interaction State Coverage

为每项用户可见功能定义 loading、empty、error、success 和 partial：

```text
FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL
--------|---------|-------|-------|---------|--------
...     | ...     | ...   | ...   | ...     | ...
```

每个状态描述用户看到什么。Empty state 提供上下文和主要动作；错误说明发生了什么以及如何恢复。

### Pass 3: User Journey and Emotional Arc

检查 Plan 是否说明用户完成主要流程时的体验变化，并写出用户旅程：

```text
STEP | USER DOES | USER FEELS | PLAN SPECIFIES?
-----|-----------|------------|----------------
...  | ...       | ...        | ...
```

同时检查最初五秒、最初五分钟和长期重复使用当前功能时的体验，确认 Plan 是否给出了支持这些体验的具体设计。

### Pass 4: AI Slop Risk

先把 screen 分类为 marketing/landing、app UI 或 hybrid，再检查 Plan 是否给出了具体、有意图的界面设计，而不是通用模板。

拒绝不能服务当前需求的通用套模板：

- decorative card grid；
- centered-everything layout；
- 没有具体约束的 `clean modern`；
- 没有层级作用的装饰 gradient；
- 重复 section rhythm；
- 没有清晰动作的 hero；
- 只作为布局容器的 card。

Plan 必须具体说明 typography、color、spacing、layout、content hierarchy 和 motion。表单字段有值时 label 仍可见，body text 至少 16px，正文满足 WCAG AA 对比度。

如果生成了 mockups，读取每张实际图片并按这些规则评估。发现问题时提供具体修改方向并询问是否重新生成。同意后按[第八、九节](#pdr-08)在该图所属组的原目录完成重画、检查、反馈和批准，用实际结果继续本项检查；拒绝则保留已有图片。

### Pass 5: Design System Alignment

`DESIGN.md` 存在时，把 proposed token 和 component 映射到现有设计系统。不存在时，使用仓库现有模式并把当前 Plan 的局部约束写清楚。

写复用表，列出已有 component、token、interaction pattern 和文件。新增元素必须说明现有实现为什么不能满足需求。

### Pass 6: Responsive and Accessibility

分别说明 mobile 和 tablet 布局中的元素如何移动、收起、改变优先级或滚动，不能只写“在移动端堆叠”。

同时说明：

- keyboard navigation；
- screen-reader behavior；
- ARIA landmarks；
- color contrast；
- 至少 44px touch target。

### Pass 7: Unresolved Design Decisions

Pass 7 不打 0–10 分。列出所有可能让两个实现者构建出明显不同用户体验的歧义，并写出固定表格：

```text
DECISION NEEDED | IF DEFERRED, WHAT HAPPENS
----------------|--------------------------
...             | ...
```

每项说明：

- 需要决定什么；
- 延期后用户会看到什么；
- 推荐方案；
- 可行备选。

已生成并批准的图片作为提出这些决定的证据，例如图片显示了侧边导航而 Plan 没有说明它在手机上的行为。Approved Mockups 不能替代 Plan 中缺失的交互或响应式行为。每项决定使用一次 AskUserQuestion，决定后立即写入 Plan。

---

<a id="pdr-12"></a>

## 12. Findings and Decisions

一个 finding 对应一次 AskUserQuestion。所有问题使用当前共享 AskUserQuestion 格式；本 Skill 按发现顺序为 finding 编号，并在问题内使用 A、B、C 选项。

每个 finding 显示：

- 具体 Plan 字段或生产文件证据；
- 用户会看到、失去、等待或无法恢复的结果；
- 推荐修正及原因，并点名它对应的 Design Principle；
- 每个选项现在完成规格说明所需的成本；
- 每个选项延期后留下的风险；
- 两到三个可行选项。

一次 AskUserQuestion 只处理一个 finding。即使修正方式明显，也必须先取得用户对该 finding 的决定，再把接受的改动写入 Plan。用户回答前停在当前 finding；评分、图片检查和模型判断只提供证据。

用户决定后：

- **Apply to this Plan**：先读取最新 `PLAN_SNAPSHOT`，把本次决定合入受影响固定章节的完整正文；仍有效的既有内容原样保留，只有被本次决定改变的内容才修改。把只包含实际变化字段的 closed JSON 交给 `update-base "$PLAN_TEMP"`，成功后立即执行 `read-revision "$PLAN_TEMP"` 并替换 `PLAN_SNAPSHOT`；
- **Defer**：实施前仍必须决定的内容进入 Open Questions；当前 Plan 之外的工作进入 TODO 提案，在当前 finding 的处理过程中按第十七节单独询问并取得 TODO 决定，再继续当前检查；
- **Keep current behavior**：保留当前 Plan，把用户接受的结果和理由写入对应 Plan 字段。

Board 等待和反馈摘要确认不计入 design finding 或 `decisions_made`；独立调用时等待用户，Autoplan 内按父流程规则处理。

---

<a id="pdr-13"></a>

## 13. Post-pass Update

七项检查及其中各项 TODO 决定完成后，比较最终 Plan 决定和已批准图片。纳入本次 Plan 的要求已经在对应检查中处理，再执行这唯一一次 post-pass。以下变化需要更新视觉方案：

- information architecture 或 navigation 改变；
- 新增或删除 loading、empty、error、success、partial 状态；
- primary action、form、layout 或 content priority 改变；
- typography、color、spacing 或 motion 改变；
- mobile、tablet、desktop 或 wide 行为改变；
- accessibility 决定改变图片表达的控件或交互。

没有重要变化时，确认当前批准图片仍然适用。本轮为明确 text-only 或图片后端 unavailable 时，这一步只核对已有图片记录与最终文字约束：有仍保留的图片则按用户确认更新 Notes，没有图片则说明没有可更新的 mockup；保持本轮文本出口，不重新进入图片生成。以下重新生成选择适用于本轮仍执行视觉方案的路径。

存在重要变化时，使用一次 AskUserQuestion 询问是否重新生成：

- **Regenerate**：把最终约束和该 screen 最终采用组的原目录交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的生成、Board feedback 和批准流程，消费新的实际批准图片；
- **Keep current mockups**：保留当前批准图片和方向，把用户已经确认、但图片没有表达的最终约束合入 Plan 中该记录的 Notes；仍有效的既有约束保留。只更新文字说明，不重新生成图片，也不重复批准当前图片。

这是一次更新，不再嵌套新的 post-pass 循环。

---

<a id="pdr-14"></a>

## 14. Plan Outputs

评审结果写入当前正式 Plan。

Required Outputs：

- `Not in scope`；
- `What already exists`；
- information hierarchy 和 navigation diagram；
- interaction-state table；
- user journey and emotional arc；
- design-system reuse；
- responsive 和 accessibility requirements；
- resolved 和 unresolved design decisions；
- Approved Mockups，如果存在；
- 独立阶段任务清单；
- Review Report。

`Not in scope` 列出本轮经用户确认不纳入当前 Plan 的设计事项，每项说明一句理由。仍须在实施前决定的事项保留在 Open Questions，不因暂时未解决就改写成范围之外；既有 `nonGoals` 中仍然有效的内容保持不变。`What already exists` 指明可复用的 `DESIGN.md`、UI pattern 和 component，并说明当前 Plan 如何使用它们。

ParaX 正式 Plan 使用已有字段承载这些内容：

| Review output | Plan location |
|---|---|
| Not in scope | `nonGoals` |
| What already exists | `approachesConsidered` and `recommendedApproach` |
| Information Architecture | `recommendedApproach` |
| Interaction State Coverage | `recommendedApproach` |
| User Journey and Emotional Arc | `recommendedApproach` |
| Design System Alignment | `recommendedApproach` |
| Responsive and Accessibility | `recommendedApproach` and `constraints` |
| Accepted residual risk | `risksAndDrawbacks` |
| Unresolved Design Decisions | `openQuestions` |
| Measurable design acceptance | `successCriteria` |
| Approved images | `## Approved Mockups` |
| Build work | `## Implementation Tasks` and standalone `tasks-plan-design-review-*.jsonl` |

每个 `Apply to this Plan` 决定都使用只包含本次实际变化字段的 closed JSON。每个字段的值是该固定章节合入本次决定后的完整正文：

```bash
PLAN_BASE_UPDATE='<exact closed JSON object>'
printf '%s' "$PLAN_BASE_UPDATE" |
  bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

`update-base` 的字段与替换规则见 [Formal Plan](plan-doc.md#formal-plan)。本阶段保留章节中仍有效的设计内容，严格回读并核对已确认的变更。

---

<a id="pdr-15"></a>

## 15. Approved Mockups

本轮有按当前调用方式批准的视觉方案时，正式 Plan 使用一个固定章节：

```markdown
## Approved Mockups

| Screen/Section | Mockup Path | Direction | Notes |
|----------------|-------------|-----------|-------|
| <screen> | <absolute-design-directory>/<approved-image>.png | <direction> | <constraints> |
```

固定规则：

- 每个 screen 或 section 最多一行；同屏多组只写最终采用的批准图，`screen` 仍为原页面名；
- `Mockup Path` 保存 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 流程实际批准的准确绝对图片路径；保留已有图片时沿用原路径。本 Skill 新生成的标签仍为 A/B/C，[Design Shotgun](design-shotgun-doc.md#shotgun-publication) 可选写回时使用其实际批准结果，不另造图片路径；
- `Direction` 是批准方向的一句话说明；
- `Notes` 保存七项检查和 post-pass 更新带来的实施约束；
- 新增或替换图片必须消费 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的成功批准及严格回读结果，之后才能写入 Approved Mockups；Board、反馈、批准输入和异常路径全部引用该合同；
- 没有新批准图片时不创建新的 Approved Mockups 章节；
- 已有 Approved Mockups 的图片替换、Notes 更新和记录移除按当前调用方式取得决定；保留图片时保持原图片路径和方向。

模型先读取最新 `PLAN_SNAPSHOT.approvedMockups`，并按 [UI Scope](#pdr-05) 核对当前确认范围，再按 `screen` 合入本轮结果。没有涉及且仍有效的 screen 保留原记录；取消范围涉及的记录不算未涉及。同一 screen 采用新批准图片时，用最终采用组的结果替换；决定保留仍适用的当前图片时，保持 `screen`、`path` 和 `direction`，只把本轮确认的实施约束合入 `notes`，保留仍有效的约束。Notes 更新沿用已有批准，不重复 `approval write`。只有明确决定移除的记录才从列表删除。closed JSON 中的 `mockups` 是写入后应当存在的完整最终列表：

```json
{
  "mockups":[
    {
      "screen":"...",
      "path":"<exact-approved-image-path>",
      "direction":"...",
      "notes":"..."
    }
  ]
}
```

无论是否有 UI，先在 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下预留 `.json` 输入文件，把准确路径作为 `APPROVED_MOCKUPS_INPUT`；将完整最终列表写入该文件后执行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-mockups \
  "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

TypeScript 严格解析 JSON，根据完整最终列表生成 heading、四列表格、字段转义和固定位置，并替换 `PLAN_TEMP` 中唯一的 Approved Mockups 章节。所有记录均已获准移除时使用已有 `{"mockups":[]}`，writer 删除该节点。Plan 的其他章节保持不变。写入成功并严格回读后删除输入文件。

`read-revision` 和 `read-published` 的完整返回对象包含以下 `approvedMockups` 字段；下例只展示该字段：

```json
{
  "approvedMockups":[
    {
      "screen":"...",
      "path":"...",
      "direction":"...",
      "notes":"..."
    }
  ]
}
```

回读修订和正式 Plan 时，按原 screen 核对最终采用的那一行及四列内容。Approved Mockups 的正式身份是当前 `PLAN_FILE` 中的准确图片路径和文字约束。

---

<a id="pdr-16"></a>

## 16. Phase Tasks

只有可实施 finding 才成为阶段任务，拒绝与纯图片/Board/日志工作不编造成实施任务。P1/P2/P3 保持既有实施优先级。

引用 [Phase Tasks](scripts/resolvers/gen-tasks-section.md) 的 `plan-design-review` emit/publish 分支。模型提供本轮完整语义任务列表，Plan 节点的固定格式见 [Implementation Tasks Format](plan-doc.md#implementation-tasks-format)；语义输入与阶段文件由公共合同定义，不在本合同重复 Markdown/JSONL schema。

本 Skill 在正式 Plan 发布前暂存完整任务节点；正式 Plan 发布并严格回读后，才发布本阶段任务并保留准确返回路径。严格读回并核对任务与本轮接受的 finding 一致，交付用户；零任务仍按公共合同留下真实完成结果。

<a id="pdr-17"></a>

## 17. TODO Decisions

在处理 finding 时，每个拟延期到当前 Plan 之外的设计工作当场使用一次独立 AskUserQuestion，取得该项 TODO 决定后再继续当前检查。保留 finding 问题和 TODO 问题各自的用户决定，不合并问题，也不在七项检查或 post-pass 结束后再次提出已经回答的 TODO 选择。实施前仍必须决定而进入 Open Questions 的内容，继续按第十二节处理。

每项说明：

```text
What
Why
Pros
Cons
Context
Effort
Priority
Depends on / blocked by
```

选项：

```text
Add to TODOS.md
Skip
Build in the current Plan
```

`Build in the current Plan` 表示在当前 finding 的处理过程中，把接受的设计决定写入同一个 `PLAN_TEMP`，严格回读，并沿用现有检查和重新评分步骤处理该要求，再结束当前检查；对应实施工作纳入最终阶段任务输入。已经取得的决定不重复询问，原有七项检查仍全部执行；不在 `/plan-design-review` 中编写应用代码。

普通会话在正式 Plan 和阶段任务发布回读后，沿 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `add` 逐项保存已批准提案。仅当[宿主 Plan Mode 禁止写非 Plan 项目文件](scripts/resolvers/preamble/gen-completion-status.md#flow)时，保留原 Add 决定和语义输入，说明根 `TODOS.md` 尚未写入；继续独立收尾，实际退出 Plan Mode 后再沿原决定调用 `add`。待写项不作为退出条件。按已有回执报告保存结果；单项失败或未确认时保留其输入和原诊断，继续其他独立项和收尾，不重写成功项。Skip 不写；Build 已在当前修订内处理，不重复提问。

<a id="pdr-18"></a>

## 18. Finalize and Publish

以下是有 UI 时完整设计评审的收尾；无 UI 的原引用更新只按 [UI Scope](#pdr-05) 使用本节的 Plan 发布与回读命令，不执行任务、评分、主审记录或报告步骤。

固定顺序：

1. 完成七项检查及检查过程中已作出的 TODO 决定，再完成唯一一次 post-pass mockup update；
2. 确认每个 `Apply to this Plan` 和 `Build in the current Plan` 决定已经通过 `update-base` 写入同一个 `PLAN_TEMP` 并严格回读，相关检查和评分已完成；Finalize 不重复写基础字段；
3. 必要时使用 `replace-mockups` 把完整最终 Approved Mockups 列表写入 `PLAN_TEMP` 并回读；随后按 [Phase Tasks](#pdr-16) 将本轮完整任务暂存到同一修订；
4. 再次严格读取完整 `PLAN_TEMP`；
5. 原子发布到同一个 `PLAN_FILE`；
6. 使用 `read-published` 读取完整正式 Plan；
7. 使用正式 Plan 发布前保留的同一份任务输入，发布本阶段任务文件，保留返回的准确路径并通过 `parax-phase-tasks.ts read` 严格回读；
8. 按[第十七节](#pdr-17)处理批准的 TODO，受限待写、单项失败或未确认均按实际情况进入摘要；
9. 生成 Completion Summary；
10. 写 Review Log；
11. 调用一次共享 `render-report`，保留完整 `REVIEW_OUTPUT`，原样显示其中的 Dashboard；
12. 使用 `REVIEW_OUTPUT.reportPath` 发布已经生成的 Review Report；
13. 写入符合共享门槛的 Learning；
14. 按公共提问格式选择适用下一步，Case 由用户选，旧工程结论及 QA 清单可能未覆盖本次设计变化时明确提醒；
15. 执行 Section self-check；
16. 执行 Exit Plan Mode gate。此前因宿主限制待写的 TODO，在实际退出后按第十七节保存并报告结果。

Plan 发布：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Shell 不直接编辑正式 Plan，不用重定向、复制或 `mv` 管理正式 Plan。结构由 TypeScript writer 管理。

---

<a id="pdr-19"></a>

## 19. Completion Summary

Plan 和阶段任务已发布并回读后，按实际 TODO 处理结果显示 Completion Summary；区分已保存、待退出写入、失败和未确认：

```text
DESIGN PLAN REVIEW — COMPLETION SUMMARY

System Audit         | DESIGN.md status, UI scope
Design Assessment    | initial rating, focus areas
Pass 1 (Info Arch)   | initial/10 → final/10 after fixes
Pass 2 (States)      | initial/10 → final/10 after fixes
Pass 3 (Journey)     | initial/10 → final/10 after fixes
Pass 4 (AI Slop)     | initial/10 → final/10 after fixes
Pass 5 (Design Sys)  | initial/10 → final/10 after fixes
Pass 6 (Responsive)  | initial/10 → final/10 after fixes
Pass 7 (Decisions)   | N resolved, N deferred
NOT in scope         | written (N items)
What already exists  | written
TODOS.md updates     | N items proposed; actual save outcomes
Approved Mockups     | N generated, N approved
Decisions made       | N added to plan
Decisions deferred   | N (listed below)
Overall design score | initial/10 → final/10
```

延期和未回答的决定列在摘要下方，不替用户默认选择。

`initial_score` 是 Phase 2 的整体 design completeness 分数。`overall_score` 是七项检查和 post-pass update 完成后的整体分数。两者都是 0–10 的整数。

`decisions_made` 只统计已经由用户决定并写入正式 Plan 的设计决定。`unresolved` 统计仍未回答或明确延期到实施前的设计决定。

Pass 1–6 的最终分数都至少为 8 时可以显示：

```text
Plan is design-complete.
After implementation, run /parax:design-review for visual QA.
```

任一项低于 8 时列出未解决内容和用户决定，不使用 design-complete。

Review Log、Dashboard 和 Review Report 使用 Completion Summary 中已经冻结的数字，不重新估算。

---

<a id="pdr-20"></a>

## 20. Review Log

Completion Summary 冻结后引用 [Review Log](scripts/resolvers/gen-parax-review-log.md) 的 `plan-design-review` 分支。本 Skill 提供本次的 `initial_score`、`overall_score`、`unresolved`、`decisions_made`；它们的业务含义见 Completion Summary，不另估一套数字。

封闭输入、派生字段、记录路径、状态规则、写入和回读由动态合同负责。No UI 不写记录；未成功时不把后续 Dashboard/Report 当作完成。

<a id="pdr-21"></a>

## 21. Dashboard and Review Report

Review Log 成功后，引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 的 `plan-design-review` 分支，向同一次 `render-report` 提供本轮评审身份、逐条未决，以及 Claude 和 Codex 的实际发现均可见时的一行比对结果。保留返回的完整 `REVIEW_OUTPUT`，原样显示 `dashboard`。

再引用 [Plan Review Report](scripts/resolvers/gen-plan-file-review-report.md)，把同一 `reportPath` 交给其发布流程；不重新读取日志或重新计算报告数字。报告字段、窗口、排序、Case 结果及产物链接、状态汇总和写入方式以两个公共合同为准，不在 PDR 另写一套表格或判断规则。

本 Skill 需要确认本轮报告确已发布并严格回读；其后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，再执行 Handoff。共享报告汇总其他评审的事实。

<a id="pdr-22"></a>

## 22. Failures and Recovery

公共失败和恢复按实际调用的具体合同执行：Plan 选择见 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md)；视觉步骤见 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；TODO 见 [TODO Policy](scripts/resolvers/gen-todos-policy.md)；任务见 [Phase Tasks](scripts/resolvers/gen-tasks-section.md)；日志、报告和完成分别见 [Contract Dependencies](#dynamic-contracts)。

独立入口同轮继续时，核对同一项目、分支和准确 `PLAN_FILE`，用原路径、已答问题、原输入、实际回执和严格快照定位第一个未完成步骤。成功写入只缺读回时补对应 reader；结果未明按所属接口核实，不重放成功步骤。缺少必需的路径、决定或回执时说明具体缺项，停在依赖它的步骤；可选操作失败保留原错和已有结果，继续独立工作。

| Stopping point | Next action in this run |
|---|---|
| 选定 Plan、准备修订或处理 finding | 沿用选定路径、已有 `PLAN_TEMP` 和最新严格快照；修订或变更已写成时只补缺失的读回。回到未完的 Focus、当前 pass、反馈或 post-pass，不重问、不重复已接受的变更。 |
| 已生成部分图片、已发布 Board 或已有重画请求 | 沿原 target 中首个未完成组的 brief、标签和准确路径只完成缺少的图或检查；已发布的 Board 沿原 ID 和 URL 处理反馈、当前请求和未完成的 reload。聊天出口沿原对话继续，不另发 Board。 |
| 已批准图片或外审已发出 | 使用本轮批准回执与准确 PNG；确认写成只缺回执时按 Design Runtime 补读，再续首个未完成组。同屏多组已各自选完、只差最终采用组时，独立调用只在原反馈对话中补该决定，内联由原编排按父级 Taste 续做；已有决定直接沿用，不重开 Board 或重做组内批准。已在途的外审等原调用结束后综合，不重复派发或记账。 |
| 任务已暂存、业务 Plan 或阶段文件已发布 | 业务发布前沿同一修订和任务输入继续；已发布的 Plan 只补 `read-published`，不重建业务稿。阶段文件已发布则按回执路径补读核对；无 UI 的仅引用更新读回后按第五节结束。 |
| TODO 已有决定、部分回执或受限待写 | 沿第十七节从首个可处理的未完项继续；已保存的不再写，受限项待实际退出后保存，失败或未明仅影响该项。 |
| 摘要、日志、看板或报告已完成一部分 | 沿用已冻结数字和已确认的日志。已有 `REVIEW_OUTPUT` 就继续未完的 Dashboard 展示或同一 `reportPath` 发布；报告修订使用自身路径，已发布只补末次严格快照，不复活旧业务稿。 |
| 报告已读回、已有下一步选择或已实际退出 | 继续未完的 Learning、Handoff、self-check、退出检查或退出后的 TODO；不重复成功记录或重问已有选择。 |

内联中断由[原 Autoplan](autoplan-doc.md#same-run-continuation)按共享稿和阶段结果续做。用户明确发起新评审时才重新选择并严格读 Plan、建立新修订，按本轮证据重新评分。

<a id="questions-and-waiting"></a>

### Questions and Waiting

Focus、finding、段末反馈、TODO、mockup 更新和下一步推荐使用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)；工具解析、正文出口、推荐规则、条件重试和等待不在这里重写。独立调用规定的明确设计决定与最终批准仍须有真实依据，不能把缺答复当同意；Autoplan 内的业务决定沿父流程规则，工具权限不因此改变。

上下文恢复和结束状态分别引用 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。

<a id="pdr-23"></a>

## 23. Artifact Handoff

内联调用将本阶段实际的 `status`、`unresolved`、`issuesFound`、`visualStatus` 和保留的任务输入交给[父级](autoplan-doc.md#publication-and-handoff)；无 UI 沿其 `designReview=null` 和 `DESIGN_REVIEW_TASKS_INPUT=none`，不做独立交付。

独立调用向用户交付准确 `PLAN_FILE`、严格回读的 Approved Mockups 和独立阶段任务路径。再次评审时，仍通过 `read-published` 和 `read-revision` 取得当前 Plan 的字段、图片路径、方向与约束。

Design Consultation 和 Design Shotgun 的背景读取分别见 [Consultation Intake](design-consultation-doc.md#consultation-workflow) 和 [Shotgun Inputs](design-shotgun-doc.md#shotgun-workflow)；Shotgun 的可选 Plan 写回见 [Plan Writeback](design-shotgun-doc.md#shotgun-publication)。

---

<a id="pdr-24"></a>

## 24. Handoff and Exit

先显示第二十三节的准确路径，再读取 Dashboard 和 `skip_eng_review`，按公共 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md) 完成下一步选择，只列适用项。手动顺序引用 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)，保留用户结束或跳过的选择：

- 尚无适用 CASE，或本次设计改变了需要表达的行为，且用户本轮没有明确跳过时，询问是否运行 `/parax:plan-case-review`。这是采用 BDD 表达产品／业务行为用例的可选评审，为实现和验收提供依据，不表示测试已经实现或执行；用户选做时推荐放在工程评审前，已有明确选择不重复问。
- `skip_eng_review=false` 时强烈推荐 `/parax:plan-eng-review`。用户可以先做 Case，也可以直接选择工程评审；`skip_eng_review=true` 时省略工程建议。
- 本次增加重要交互规格、新用户流程或改变信息架构时，说明工程评审需要验证其架构影响。已有工程评审早于这些变化时，指出旧工程结论及 QA 清单可能未覆盖，未关闭工程建议时推荐重新工程评审。
- 只有暴露根本性的需求方向问题时，才建议 `/parax:plan-review`：设计总分一开始低于 4/10、信息架构有重大结构问题，或出现“是否在解决正确的问题”的疑问，并且看板还没有 plan-review 记录；多数设计评审不触发这一建议。用户选择先澄清方向时，工程评审应再看澄清后的 Plan，不把旧工程结果当成覆盖证明。
- 本次视觉问题值得探索新方向时推荐 `/parax:design-shotgun`；已有批准图片需要变成可操作 HTML 时推荐 `/parax:design-html`。它们按自己的入口运行。
- 始终提供在当前评审结束的选项。没有 CASE、没有工程评审或用户暂不执行下一步，不伪造对应结果。

实现完成后运行 `/parax:design-review` 做视觉 QA 的提醒在 Completion Summary 中给出（第十九节），缺少 `DESIGN.md` 时推荐 `/parax:design-consultation` 在系统审计中给出（第四节）。

用户选择后，完成 Section self-check 和 Exit Plan Mode gate；若先前因宿主限制待写根 TODO，在实际退出 Plan Mode 后按[第十七节](#pdr-17)保存并报告。给出用户所选入口的准确命令。

Section self-check：确认 Claude 已读取 Section index 指向的生成版 `sections/review-sections.md`，Codex 已执行主 Skill 中内联的同一 Review Section；七项检查、Required Outputs 和 Review Report 都已完整执行。凭记忆产出问题或报告时，停下并读取 Section。流程顺序由各步骤本身规定，报告和日志另由 Exit Plan Mode gate 检查。

self-check 通过后引用 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md)，以本轮实际日志、报告和严格读取结果完成公共退出检查；不在本 Skill 重复 gate 清单。

<a id="pdr-25"></a>

## 25. Runtime and Host Wiring

本 Skill 的公共调用逐项见 [Contract Dependencies](#dynamic-contracts)，每行直接链接具体动态合同。

主模板先区分同轮续做和新一轮，再处理适用的 Phase 1–3、Section index 和明确的 Section trigger；Prior Decisions 后展开一次 `{{CAPTURE_DECISIONS}}`。设计调用在 UI gate 后检查能力，在 Phase 3 接入视觉，在视觉结束后按调用方式接入公共独立意见；进入 Phase 4 前依次展开 `{{ANTI_SHORTCUT}}`、`{{PRIOR_LEARNINGS}}` 各一次，再用 `{{SECTION:review-sections}}` 装载完整评审分段。Review Section 负责 Phase 4–6，收尾依次调用 Review Log、Dashboard、Report 和 Learning。根 TODO 在 Review Section 按第十七节保存或标为待写；主模板在 self-check、公共退出检查和实际退出之后才处理因权限待写的 TODO。

源文件为 `skills/plan-design-review/SKILL.md.tmpl`、`sections/review-sections.md.tmpl` 与 manifest。Section 指针/内联、前言拼装、参数传递、宿主 frontmatter、安装目录、元数据与生成新鲜度分别引用 [Sections](scripts/resolvers/gen-sections.md)、[Preamble](scripts/resolvers/gen-preamble.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

[Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md) 和 [Review](design-review-doc.md) 按自己的调用位置直接引用同一公共合同。

<a id="shared-visual-branches"></a>

## Public Visual Dependency

图片数量、生成与检查、Board 发布、反馈、reload、批准、失败恢复和宿主分支全部引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Flow 与 Branches。PDR 流程图中的“公共视觉步骤”展开到该合同。

本 Skill 先沿已有 Plan writer 核对并更新受已确认范围变化影响的原批准图引用；只有有 UI 才进入 Design Runtime、Focus 与七项评审。视觉评审仍为默认视觉或用户明确 text-only，按 target 及其明确要求的组数分别组织 A/B/C briefs 和独立 Board，各组分别选完且同屏多组已确定最终采用组，或文本出口结束后，按独立或 Autoplan 调用方式进入公共意见和七项评审；最终图片只通过本 Skill 的完整 Approved Mockups 列表进入 Plan。

<a id="pdr-26"></a>

## 26. Verification

只验证本 Skill 的业务与对公共工具的调用，不重建动态工具自身的测试矩阵。动态工具的独立免费测试和既定验收见 [Contract Dependencies](#dynamic-contracts) 中各合同的 Tests。

| Skill branch | Required evidence |
|---|---|
| 入口与 Plan | 当前 Skill 上下文、入口一次即时决定规则、正确选择模式、严格快照及本轮唯一修订；无 Plan 停止 |
| 系统审计与 UI gate | 严格读取的项目设计规范与同版 Plan 设计节点、实际组件证据；UI 成立后只执行已有能力检查；无 UI 无引用变化时清理本入口暂存，有获准变化时仅发布 Plan 引用，均无设计评审完成记录 |
| Assessment | 评分、复用依据、targets 及真实 Focus 决定 |
| 视觉调用 | Focus、完整 briefs、准确目录和图片列表确认后才执行 Generate and Inspect，复用本轮成功的能力检查；已批准范围进入 brief，同屏多组各有准确目录、A/B/C、独立 Board 和批准回执，各组分别选完且最终采用组已定才进独立意见和七项检查；Plan 回读该 screen 最终采用的一行，不以调用文字冒充结果 |
| Autoplan image decisions | 图片选择和批准按父流程已有规则自动处理，原批准写读及完整图片证据保留，最终关口展示选择；独立调用仍等待真实用户反馈和确认 |
| 独立意见 | 正确调用时机与完整 Plan 输入；独立调用选做，Autoplan 经原入口消费父级预检及需求阶段实际发现，实际意见、设计对照表和来源用于后续检查与父级汇总，不重复外审或替代七项检查 |
| 七项检查 | Pass 1–6 评分和重评，Pass 7 决定；一 finding 一问题，零 finding 有证据；8+ 重跑检查规则 |
| finding 与 TODO 决定 | 接受后改对应 Plan 字段并读回；Add/Skip/Build 在对应检查中处理，不在 post-pass 后重问 |
| post-pass | 只在最终设计变化时询问更新；Keep 保留图片并合并 Notes；text-only 不重启视觉流程 |
| 产物交接 | 完整 mockups 列表保留未受影响且仍有效的 screen；部分取消只处理对应记录，全部获准移除用既有空数组；不删除图片或撤销批准；完整设计评审的 Plan 发布回读后再发任务，真实数字进入日志和报告 |
| 同轮续做 | 沿原稿、路径、决定与回执只续首个未完步骤；在途外审不重派，成功发布及保存不重写；内联归原编排 |
| TODO 收尾 | 普通会话任务读回后写；受限时说明尚未保存，实际退出后沿原决定写；失败或未确认只影响该项 |
| 收尾 | 确切路径、Case 可选且位于推荐链的工程之前、工程开关和结束选项；先工程后设计发生重要变化时提醒旧清单可能过期；self-check 后引用公共退出门 |
| Scope change handoff | 有 UI 到无 UI、取消部分页面、仍有效图片保留、未确认／拒绝移除、写入失败；Case 读取同步后的完整图片列表；独立入口只建议后续，Autoplan 不提前发布或删除共享稿，不把引用更新计作设计阶段运行 |
| 文本与生成 | 本 Skill 的 Section trigger、参数、阶段顺序及宿主实际消费，按既有构建合同检查 |

模型验证保持 No UI、Finding floor、Zero finding、Text-only accepted change、Post-pass update、Optional design checks 等窄职责。独立调用的 Focus 确认由既有散文和共享提问规则执行，漏问按实际测试失败处理。免费与获准付费在同一版各完整通过两轮；失败、跳过、缺事件与零断言不能算通过。测试隔离与真实认证边界保持。

<a id="pdr-27"></a>

## 27. Implementation Boundary

实施范围是本 Skill 模板、Section、自己拥有的 Plan 业务字段映射和必要的直接消费。公共调用遵守 [Contract Dependencies](#dynamic-contracts) 中的对应合同。

PDR 不编写应用代码，不创建项目最上层的 DESIGN.md，不扩展正式 Plan 二级结构。公共工具不能提供某项输入/输出时报告准确缺口。

本 Skill 执行自己的 Handoff 和 Section self-check。

<a id="pdr-28"></a>

## 28. Shared Boundary

合同边界：本 Skill 消费正式 Plan，完成六阶段设计评审和全部适用后置步骤。Codex `$imagegen` 仍是图片后端，`parax-design.ts` 仍是公开设计入口。共享目录、Board 和批准字段的引用不扩大本 Skill 的业务范围。
