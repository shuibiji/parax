# Design HTML Contract

本合同只定义 `/parax:design-html` 的来源选择、分析、页面生成、预览反馈、系统导出与成品交付。它可独立消费 Plan、图片、旧原型或描述。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、项目设计规范、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/parax:plan](plan-doc.md#formal-plan)、[PDR](plan-deisgn-review-doc.md#pdr-15)、经批准写回的 [Shotgun](design-shotgun-doc.md#shotgun-publication) | /parax:design-html | 正式 Plan 完整快照及 Approved Mockups 准确 PNG；复用 `select-default` 的完整快照，仅有准确引用且缺快照时才 `read-published`，另读图 | 仅实际采用的 Plan/图进入来源字段，不改 Plan |
| [/parax:plan-review](plan-review-doc.md#plan-direction) | /parax:design-html | [Plan Direction](scripts/resolvers/gen-plan-direction.md)：已有方向 ID 直接 `read`，否则先 `latest` | 仅在采用正式 Plan 时读取适用方向；none 略过，报错只影响该方向 |
| [Consultation](design-consultation-doc.md#consultation-visuals)、[Shotgun](design-shotgun-doc.md#shotgun-visuals) 或 [PDR](plan-deisgn-review-doc.md#pdr-15) 设计目录 | /parax:design-html | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准列表行或准确目录 reader，另读 PNG | 与 Plan 行是不同来源；已有取舍直接沿用，未定才问，不互相替换 |
| [Consultation](design-consultation-doc.md#consultation-system) 或获准导出的入口 | /parax:design-html | 项目最上层的 DESIGN.md；`system check` | Setup 读全文；Plan 提案仅作本页输入，根 DESIGN.md 由设计系统入口发布；已有系统不提出导出 |
| /parax:design-html | evolve 或用户选作参考的 [/parax:design-review](design-review-doc.md#review-3-1) | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 的成品与元数据；`finalized read` | 元数据与实际源码一起读；组件源码只作参考，运行页面与批准图分别核实 |
| /parax:design-html | [/parax:implement](implement-doc.md#design) | 用户明确选定目录后以 `finalized read` 读取完整源码和元数据 | 按实际来源核对用途；只在获准实施时接入业务包，保留成品原件 |
| 用户 | /parax:design-html | 准确 PNG、旧原型或自由描述 | 可独立使用，不伪造 Plan、approval 或历史身份 |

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
| [gen-plan-mode](scripts/resolvers/preamble/gen-plan-mode.md#flow)、[gen-completion-status](scripts/resolvers/preamble/gen-completion-status.md#flow) | 当前宿主和实际完成情况 | 改项目文件前；结束或受阻时 | 宿主许可的操作、待写项及有依据的完成状态 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | 既有 UX 输出 | 输入分析前 | 本页任务、信息层级与操作约束 |
| [gen-design-html-policy](scripts/resolvers/gen-design-html-policy.md) | `source`、`build`、`preview`、`save`；当前页面及准确来源 | 依次用于来源识别、页面生成、预览和保存交付 | 实际成品、来源记录及交付选择 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | html；成品中实际提取的设计值 | 输入读取与 Save 阶段 | 系统约束及适用的项目文件导出 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone；指定、带入的 Plan 或默认发现 | 来源选择 | 保留选定的准确路径及完整快照；明确按非 Plan 来源独立运行时跳过 |
| [gen-plan-direction](scripts/resolvers/gen-plan-direction.md) | 本次采用的正式 Plan 和适用方向 ID | 页面分析前 | 按 [Source Readers](#html-3-1) 取得方向正文 |
| [gen-browser-capability-probe](scripts/resolvers/gen-browser-capability-probe.md) | 由 HTML Policy 内嵌 | 公共合同规定的浏览器操作前 | 真实可用结果及公共失败出口 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md)、[gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目和本页任务 | 入口 | 核实后适用于本页的经验及既有决定 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 适用长期决定 | 入口载入规则；长期决定形成时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-html | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="html-flow"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成适用长期决定时按该公共规则立即记录，再继续该步骤。新决定、改口、不适用和失败均按公共合同处理；已有经验在入口读取，新经验在结束前记录。

```text
Same run → keep the main Plan when adding an image; resume at the first unfinished step using this draft’s paths, choices and receipts
  → explicit change of primary source: redo affected work from source analysis; previous approval and receipts stay with the previous draft
Entry → preamble / prior learnings / prior and immediate decisions / UX → exact source or public A/B/C
  → earlier skill chosen: recommend it and end here; otherwise select one page and prepare its design directory
  → analyze Plan requirements / existing Freeform answers (ask only if needed) / actual pixels / full source; skip unrelated Plan Direction; ask only about unresolved conflicts between sources to be used together; apply relevant direction and root system or confirmed deviation
  → show implementation summary → choose layout / format → build with readable image text and agreed source copy, fill gaps from the description and apply requested changes → preview the staged page
  → fix issues found on first verification and recheck affected areas before showing the page; if the browser is unavailable, explain the limit and continue with user preview
  → first feedback: show available viewport screenshots; each round: show preview and adopted PNG if any → feedback
       Changes → edit staged page, summarize changes and repeat affected checks → show preview and adopted PNG if any → feedback
       Accepted → applicable root system export (skip, failure or deferred write does not block page save)
  → finalized writer receipt → deliver metadata.html_file → use chosen next step or ask
       Iterate → same staged page, mode and preview → show adopted PNG if any → feedback
       Copy / Done → finish chosen action as permitted; on final departure stop only this run’s preview service → learning
Restricted project write → retain approved input and target; resume when writable after actual Plan Mode exit
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 适用长期决定形成时按公共规则立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也按同一适用范围即时处理 |
| 来源路由 | 准确来源优先；没有准确来源才独立发现，按条件已知的 A/B/C 分流 | 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches)；选前置入口就推荐并结束本次调用 | 不用发现替换准确来源；可选缺席略过，真错保留其他有效结果 |
| 任务冲突 | 与本页无关的 Plan Direction 直接略过；拟合用的资料有冲突时沿用明确取舍 | 仅在该冲突的取舍未定时展示准确路径和用途，请用户选择 | 不默换 Plan 的准确图 |
| 页面名称 | 用户与选定来源都未给页面名才问，一次一页 | 用同一页面标识准备、保存；沿用 `finalized prepare` 返回的 `designDir` | 预览工作稿与正式成品分开 |
| 正式 Plan | 使用本次选定的完整快照，按适用行另读 PNG；分析前读取适用方向 | 见 [Source Readers](#html-3-1)；方向缺席略过，失败只停依赖项 | 保留 Plan 约束、准确图片和已选范围 |
| 背景系统 | 项目设计规范与 Plan 提案按真实含义使用；字体家族、品牌色、间距尺度等系统级取值默认以项目最上层的 DESIGN.md 为准 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) 并消费完整正文；本任务已确认的适用偏离按用户决定，来源冲突走任务冲突分支 | Plan 提案用于当前任务，根 DESIGN.md 由设计系统入口发布；真实错误不当缺席 |
| 具体分析 | Plan 提取需求；Freeform 沿用已答内容，只在所需信息未定时问一次；图片看像素；evolve 读完整源码 | 形成本页实现说明和排版选择 | 不从路径、元数据或 bundle 存在推断理解 |
| 页面生成 | 实际 patterns/API 与本页内容、视觉要求结合，页面在 375/768/1024/1440 各宽度适配 | 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches)，按选中图的可读文案及 Plan 或当前来源已定的关键文字生成，按描述补缺并落实用户明确要求的改动；局部编辑保留用户改动 | 工作稿在批准前不覆盖正式成品；页面源码进入项目只走 Copy |
| 预览与反馈 | 首次核验发现具体问题，先局部修正并复查受影响处，再展示预览及已取得的视口截图；每轮有采用 PNG 就展示准确图 | 修改后简报变化、复查受影响处再反馈；Iterate 留用当前工作稿、模式和预览 | 自动检查未运行时说明限制，仍可由用户预览并确认；最终离开才停自启服务 |
| 系统导出 | 页面批准后沿用根规范检查及已有选择 | 按 [Design System Export](#html-5-5) 处理缺失时的可选导出 | 拒绝、失败或待写均不挡独立保存页面 |
| 成品与后续 | 凭本稿的成功回执交付准确文件，再沿用所选去向，未选才问 | Copy 单独批准；Iterate 返回当前预览；Done 不改项目；Review 只推荐 | 明确失败不交旧稿，写入结果未明先核实 |
| 同轮续做与权限 | 补图保留主 Plan；沿用当前稿的输入、决定和回执，只续首个未完步骤 | 明确改换主要需求来源时，从新来源分析起重做受影响部分；按[执行阶段](#html-5-1)处理受限项目写入 | 旧输入的批准与回执只归旧稿；待写与已保存分开，成功步骤不重做 |

### Branch Paths

```text
长期决定 → 适用长期决定形成时按公共规则立即记录，随后返回当前步骤
来源路由 → 准确来源优先，否则按条件已知的 A/B/C；用户选前置入口就推荐并结束
任务冲突 → 略过无关方向；拟合用的资料有冲突，沿用明确取舍，未定才展示路径和用途并询问
页面名称 → 用户和来源均未给才问；用同一标识 prepare / 保存
正式 Plan → 选定快照、适用行的准确 PNG 和适用方向
背景系统 → 项目设计规范与 Plan 提案按真实含义使用；系统级取值默认以项目最上层的 DESIGN.md 为准，已确认的适用偏离按用户决定，冲突走任务冲突分支
具体分析 → Plan 提取需求；Freeform 沿用已答内容，只在所需信息未定时问一次；图片看像素；evolve 读完整源码
页面生成 → 结合实际 patterns/API、视觉要求、图中可读文案与来源已定文字，按描述补缺并落实明确改动；适配 375/768/1024/1440 各宽度
预览与反馈 → 首次核验发现问题先局部修正、复查受影响处，再展示已有视口截图；浏览器不可用则说明限制，继续用户预览；各轮展示采用的参考图，再询问反馈；Iterate 留用当前预览
系统导出 → 页面批准后按 html 模式处理，跳过、失败或待写不挡独立保存
成品与后续 → 取得本稿的成功回执就交付准确文件，再处理所选去向；最终离开才停自启服务
同轮续做与权限 → 复用当前稿的准确路径、选择和回执；补图保留主 Plan，明确换主来源就从新来源分析起重做受影响部分，旧批准与回执只归旧稿；受限项目写入待实际退出后沿原授权续做
```

<a id="html-3"></a>

## Upstream Artifact Boundary

PDR 的交接见 [Artifact Handoff](plan-deisgn-review-doc.md#pdr-23) 和 [Handoff and Exit](plan-deisgn-review-doc.md#pdr-24)。

正式 Plan 的 Approved Mockups 节点、字段和写入规则直接引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)。消费对象是当前 `PLAN_FILE` 中的图片关联键和文字约束。

采用正式 Plan 时复用[计划选择](scripts/resolvers/gen-plan-selection-policy.md#branches)返回的 `PLAN_FILE` 与完整 `PLAN_SNAPSHOT`。本入口只读 Plan：从正文取本页需求与流程，分别使用适用的工程失败模式、`proposedDesign`、`approvedDesignDirection` 和 `approvedMockups`；任务清单不代替需求，不创建修订。

目录批准和 Plan 行分别按[来源读取](#html-3-1)处理。目录当前批准为另一张图时仍保留 Plan 记录的原键；同屏同日的同路径可能已覆盖。读图失败或像素与记录冲突时说明实际情况，停止使用该视觉参考，保留有效的 Plan 文字和独立工作。

`DESIGN.md` 和 `TODOS.md` 固定在项目最上层目录；批准和成品元数据保存在项目库 `parax_designs`，图片和页面源码使用 slug 状态目录。`designs/` 是当前工作区，同屏同日同扩展名覆盖原文件，换格式时写入新扩展名文件并清理旧文件，清理失败报告告警。正式 Plan 的结构沿用其生产者合同。

HTML 支持 Plan 之外的图片、原型、描述来源；Review 针对真实运行页面。

PDR、Consultation 或 Shotgun 可推荐本入口；用户明确选做时沿用准确交接，各入口按自己的规则运行。HTML 也可独立调用，Review 另行审查真实页面。

正式 writer/reader 校验结构和实际文件，不替模型读取或理解正文、PNG 与运行页面。证据须分开：接口存在、生成文本要求调用、实际调用返回完整数据、模型实际消费内容、浏览器及真实模型行为。
沿现有上游 writer/reader 合同消费产物，不把路径存在或 reader 成功当作已完成语义消费。

<a id="html-3-1"></a>

## Source Readers

**Plan Direction**

- **产物：** 生产时机见 [Plan Review](plan-review-doc.md#plan-direction)，格式、命令及读取结果直接引用 [Plan Direction](scripts/resolvers/gen-plan-direction.md)。
- **读取：** 采用正式 Plan 且已有方向 ID 时直接 `parax-plan-direction.ts read "<id>"`；没有指定才用 `latest`。返回 `PLAN_DIRECTION=<id>` 时将该 ID 交给 `read "<id>"` 读取正文，返回 `PLAN_DIRECTION=none` 时略过。
- **消费：** 核对方向与当前 Plan、页面和已有决定是否相符。与本页无关的方向直接略过，不提问。只将适用的 Vision、Accepted Scope 和理由用于本页；Deferred、Skipped 不纳入批准范围，Reviewer Concerns 只作风险提示。读取失败报告原错，保留有效 Plan 与独立工作。

**正式 Plan 与 PDR 批准图**

- **来源：** `/parax:plan` 发布正式 Plan；
  `/parax:plan-design-review` 或经批准的 `/parax:design-shotgun` 写入 Approved Mockups
- **正式读取的结果：** 默认发现已取得完整快照就复用；其余选定的准确路径由 Plan Selection 用 `parax-plan.ts read-published` 严格读取一次。快照见 [Formal Plan](plan-doc.md#formal-plan)，节点见 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)。
- **生成前怎样使用：** 选取本页适用的 `screen`、`path`、`direction`、`notes`。保留 `path` 原键，用 `lib/services/plan.ts` 的 `mockupPaths(stateRoot, slug, [row.path])` 取得当前项目的本地路径，再读真实 PNG，结合文字约束分析布局、颜色和字体。PDR 同屏多组选图时，以正式 Plan 最终采用的该屏一行为准。无适用图片仍可按 Plan 生成；只记录实际采用的 Plan 和 PNG。

**目录批准图**

- **来源：** Shotgun、Consultation 或 PDR 在项目库中对应所选设计目录的批准记录和该目录的 `variant-<LABEL>.png`。
- **正式读取的结果：** 选中严格批准列表的一行就沿用其准确目录与五个批准字段；只给目录且没有该结果时，才用 `parax-design.ts approval read "<design-dir>"`。接口见 [Design Runtime](scripts/resolvers/gen-design-runtime.md)。
- **生成前怎样使用：** 按 `approved_variant` 在该目录读取准确 PNG 的像素，结合 `feedback` 生成本页。只记录实际采用的图，不用当前目录批准替换选定 Plan 行。

**项目最上层的 DESIGN.md**

- **来源：** `/parax:design-consultation` 或先前获准导出发布项目最上层的 `DESIGN.md`
- **正式读取的结果：** 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) 的 html 分支，消费项目设计规范的完整正文或公共缺失结果；若选定 Plan，适用设计节点来自上述**同一次**严格快照。
- **生成前怎样使用：** Setup/输入识别时将项目设计规范正文和 Plan 特定方向用于生成；Plan 中的提案用于当前任务，项目设计规范单独发布。已有系统是约束，系统级取值默认以它为准，HTML 不提出导出；项目设计规范缺席时的导出见[Section 5.5](#html-5-5)

**旧原型或 HTML 成品**

- **来源：** 用户选定的旧原型或此前 `/parax:design-html` 成品
- **正式读取的结果：** 普通旧原型直接读完整源码。正式成品无论由用户指定还是从候选选中，都从准确目录一次 `finalized read` 取得 `metadata` 和完整 `content`；列出候选不代替这一步。读取失败报告原错，仅停依赖该源码的步骤。
- **生成前怎样使用：** 以取得的完整源码为工作稿起点，保留用户修改；历史 Plan 或图只在本轮实际读取并继续采用时沿用。保存本轮获批稿走[成品交付](#html-4-1-2)。

**用户提供的图片或描述**

- **来源：** 用户直接提供的 PNG 或自由描述
- **正式读取的结果：** 读取选中 PNG 的真实像素，或消费用户的实际文字；不伪造批准或 Plan 读取
- **生成前怎样使用：** 生成前分析实际输入，再按 [Source Mapping](#html-4-1-2) 交给公共成品接口记录来源；mode 和空值规则引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches)。

<a id="html-4-1"></a>

## HTML Artifacts

成品及元数据接口引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)。本 Skill 只提供本次真正采用的来源、页面语义和交付选择，消费 writer 返回的成品路径、元数据与完整内容。

用户自带图可直接采用，无须创建上游批准；候选和历史来源只记录本轮实际采用的部分。普通原型及正式成品各走[对应 reader](#html-3-1)。

<a id="html-4-1-1"></a>

### File Format and Language

支持的 framework、语言、扩展名和依赖规则全部按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) 及其正式 writer；本 Skill 将用户选择和实际代码交给该接口。

<a id="html-4-1-2"></a>

### Source Mapping

保存时将本轮采用的正式 Plan 引用 `parax-plan://<slug>/<plan_key>` 和 PNG 的规范化绝对路径分别传入 `source_plan`、`source_mockup`，未采用的填 null；模式与计数按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches)。生成、预览与 Iterate 均使用独立工作稿，用户批准后才将它交给 `finalized write`。本稿的成功回执包含 `designDir`、十字段 `metadata` 和实际写入的完整 `content`；直接核对这三项，交付回执中的目录及 `metadata.html_file`，再处理后续选择。成功不另发 reader；明确失败报告原错，不交旧文件。写入结果未明才 `finalized read` 原目录，核对同一份信息与全文；吻合就沿用，不重写。

<a id="html-4-4"></a>

## Discovery and Source Boundaries

准确来源与默认发现的 A/B/C 路由、evolve 条件和来源错误处理由 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) 定义；正式 Plan 的选择接口由 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#branches) 定义。

准确非 Plan 来源可独立使用，不另找 Plan；已采用的主要 Plan 仍约束本页，补充图片不替换它。用户明确改换主要需求来源时，直接按新来源从[来源分析](#html-5-3)重做受影响部分，旧输入的批准与回执只归旧稿。默认发现的可选项缺席就略过，查询真错报告原错，只跳过受影响项，保留已选来源；必需 Plan 读错只停依赖它的步骤。Repo、Branch 和 latest 只界定方向的发现范围；核对本页任务和用户决定后，无关的 Plan Direction 直接略过。只有准备合用的资料存在冲突且取舍未定时才展示准确路径和用途并询问，已有取舍直接沿用。

<a id="html-4-5"></a>

## Writers, Readers and Consumption

| Source or output | Public contract | This Skill's responsibility |
|---|---|---|
| 正式 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#branches) 与 [Formal Plan](plan-doc.md#formal-plan) | 只消费本次选定的完整快照，按适用行另读 PNG；不为读取创建修订 |
| 目录批准图片 | [Design Runtime](scripts/resolvers/gen-design-runtime.md#branches) | 沿用选中列表行，只有准确目录时补读批准；按批准标签读真实 PNG，不静默换掉 Plan 图片 |
| 项目设计规范 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) | 当前页面分析/审查使用完整内容，不把 Plan 提案当已发布的 DESIGN.md |
| 本入口公共输出 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) | 传入获批工作稿和实际来源，成功回执含目录、十字段及全文；核对回执后交付 `metadata.html_file`，结果未明时才 `finalized read` |
| HTML 成品交接 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) | 准确目录及 `metadata.html_file` 随交付提供；evolve、明确选用的 Review 或 [Implement](implement-doc.md#design) 从该目录取完整元数据、源码 |

<a id="html-5-1"></a>

## Execution Stages

执行顺序见[流程和分支](#html-flow)。同轮补图保留主要 Plan。用户明确改换主要需求来源，直接从新来源分析起重做受影响部分，旧输入的批准与回执只归旧稿。沿用原来源时，用已选页面、准确来源与设计目录、原工作稿和预览、用户决定及实际回执找到首个未完成步骤。只缺反馈就回到原预览；已批准未保存就续做未完成的导出或保存；已取得成品回执就仅续交付或所选去向，不重做生成、批准或保存。可选步骤出错保留原错和已有成果，继续独立工作。

改项目依赖与锁文件、导出根 `DESIGN.md` 或 Copy 到项目前，按 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#flow) 和 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md#flow) 处理当前宿主权限。普通会话沿原授权执行；已获准但宿主暂禁的项目写入保留准确目标、输入和决定，标为待写，继续允许的状态目录工作与独立交付。实际退出且可写后，从原步骤沿原授权续做；待写不作为退出门槛，HTML 不执行规划评审专用退出检查。

<a id="html-5-3"></a>

## Input, Generation and Delivery

生成与交付直接引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)。

入口读取[已有经验](scripts/resolvers/gen-prior-learnings.md)和[已有决定](scripts/resolvers/gen-prior-decisions.md)，只采用与本页实际来源和任务相符的内容；随后一次做一页，明确 screen 与准确来源，生成前真正读取正文、PNG 或旧源码。当前项目最上层的 DESIGN.md 的系统约束和 Plan 中适用的设计要求进入同一次页面分析；Plan 提案用于当前任务，根 DESIGN.md 由设计系统入口发布。字体家族、品牌色、间距尺度等系统级取值默认以项目最上层的 DESIGN.md 为准，覆盖从图片、Plan 或描述中提取的对应值；本任务已经确认且仍适用的偏离按用户决定执行，来源之间的实际冲突走上文任务冲突分支。

采用正式 Plan 时，在分析前按 [Plan Direction](#html-3-1) 读取适用方向并核对本页取舍。

来源选择、Pretext 策略、framework/language、实际页面生成、浏览器预览、反馈轮次、成品发布与 Copy/Iterate/Done 均由 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) 提供。本 Skill 只把自己的准确输入传入，并让真实返回进入下一步；不从文件存在或保存成功推断页面已验证。Pretext 资源与依赖也由同一公共合同定义。

### Source Analysis and Page Content

来源识别后展示当前实际 mode、screen、视觉参考、Plan、适用 Plan Direction 与设计系统来源；不填不存在的来源。Plan-driven 从完整 Plan 提取界面需求、流程、目标用户、视觉感受、内容结构与约束。Freeform 用一次提问取得用途和受众、视觉感受、内容结构与喜欢的参考网站；已有答复直接消费。图像输入用真实像素分析。

采用正式 Plan 时，从本页需求提取正常流程，从适用的 `engFailureModes` 提取错误与恢复约束。向用户展示本页实现说明：颜色 hex、字体家族/字重、间距尺度、组件清单和布局类型。说明所选 Pretext 方案、理由及实际 API，再读既有 patterns 生成页面。DOM/Canvas 是渲染选择，加载 bundle 不代替实际排版。

本页的内容与设计保持以下业务要求：来自已选系统或分析的 CSS 变量、真实字体、语义 HTML5 地标、适用的响应式文本重排、375/768/1024/1440 各宽度的页面适配、ARIA/标题层级/focus-visible、独立 HTML 的可编辑文字及编辑后的重新排版、容器尺寸变化后的排版、暗色与减少动效、真实内容。页面使用选中图片里的可读文案，以及 Plan 或当前来源中已定的关键文字；未给出的内容按用户描述补齐，用户明确要求的改动照办。Vanilla 的字体用 `<link>` 加载，并在首次调用所选 `prepare` 或 `prepareWithSegments` 前等待 `document.fonts.ready`；文字使用 `contenteditable`、MutationObserver 和容器 ResizeObserver。

逐项检查以下 16 种 AI 模板惯例；只有选定来源或用户明确要求时才采用：

1. 默认紫色或靛蓝色渐变
2. 图标、标题、描述组成的三列网格
3. 彩色圆底图标
4. 所有内容居中
5. 所有组件使用同一大圆角
6. 纯装饰的色块、圆形或波浪
7. 装饰性 emoji
8. 卡片左侧的彩色边线
9. 首屏空泛的宣传文案
10. 反复套用同一种分区节奏
11. 未经选择就套用通用系统字体
12. 用图库照片占位
13. 通用行动按钮文案，如 Get Started 或 Learn More
14. 套用通用用户评价区
15. 首屏默认左文右图
16. 默认使用圆角投影卡片

用户明确提供的方向和设计系统是实际输入，不因为检查清单而擅自替换。视觉保真优先于代码简洁，一次一页，局部迭代保留用户修改。

独立 HTML 自动验证使用 `load-html`，用户预览可直接打开工作稿或使用本地 HTTP；组件使用实际渲染的框架页面，提供可打开的准确地址。首次核验若发现文字明显裁切、布局错位等具体问题，先局部修正工作稿并复查受影响处，再向用户展示预览。首次提问前按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) 读取并展示已取得的视口截图：按 `result.captures[]` 的 `width` 匹配视口，打开对应的 `path`，次工作树同样以返回路径为准。向用户说明可调整窗口看文字重排，独立 HTML 还可点击文字编辑。自动检查未执行时说明实际限制，继续用户预览和反馈。

每轮反馈提问前展示准确预览及本轮实际采用的 PNG；无采用图片则跳过该图。按反馈局部修改后，用两三行简述改动并复查受影响处。用户认可就保存；Iterate 沿用同一工作稿、模式和预览，不重建页面。最终离开预览才停止本轮自启的临时服务，不停既有服务或共享浏览器。

选前置设计时推荐对应入口并结束本次调用。保存后的去向已定就照办，未定才问 Copy、Iterate 或 Done。选择 Copy 后，已有目标先读原文并展示拟改内容，新目标展示拟建文件；两者均须单独批准准确目标和改动。Done 不改项目源码。本入口不写 `TODOS.md`，只推荐 Review；用户明确选用该成品时，交接准确目录与 `metadata.html_file`，由 [Review Readers](design-review-doc.md#review-3-1) 读元数据与完整源码作参考，实际页面仍须运行。

<a id="html-5-5"></a>

## Design System Export

页面批准后沿用入口的 `system check`：已有根规范不提导出；缺失时沿用 Create 或 Skip，尚未选择才问。选 Create 时从成品提取实际 CSS 变量、字体家族与字重、主色/辅色/强调色/中性色、间距尺度、圆角和阴影，按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) 的 html 模式渲染完整预览并取得文档确认。写后用 `system check` 的 `canonical` 核对获批目标与全文，只缺读回就只补读回。同轮再次保存沿用成功读回或仍有效的 Skip。根规范读取、可选导出失败或暂不可写只影响该项，获批页面照常保存；页面保存失败也保留已成功的规范导出。

[Consultation](design-consultation-doc.md#consultation-system) 是另一种项目设计规范生产者。

<a id="html-5-6"></a>

## Shared UX Rules

输入分析之前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的既有 UX 输出，把规则用于本页的用户任务、信息层级与操作。

<a id="html-7"></a>

## Structure and Semantic Evidence

正式 TypeScript reader/writer 保证固定目录、字段、节点与更新位置；每条生产消费链仍须通过真实调用核对。

```text
已确认产物 → 目录/文件名 → 固定结构/字段 → 生产 writer → 严格 reader → 实际消费入口 → 调用步骤 → 对应正常/错误测试
```

正式产物的 TS 实现保证固定位置、必需字段、合法类型、约定枚举、完整读取、指定节点更新和无关内容保留。

正式 Markdown 的固定标题/节点、JSON/JSONL 结构由生产代码维护；模型提供语义内容。Shell 只调用 CLI。

<a id="html-7-2"></a>

### Semantic Boundary

TypeScript 负责结构、字段和更新位置。设计判断由实际页面核对，批准以用户决定为准，截图按需求逐项检查。语义需要实际输入、用户决定、浏览器证据和独立核对；模型说“已读、已检查、已批准”本身不算证据。

因此最终验收必须分开报告结构正确、流程正确、页面证据和模型语义。逐类列出已验结果与待验项。

<a id="html-8"></a>

## Runtime and Host Wiring

主模板 `skills/design-html/SKILL.md.tmpl` 使用 tier 2 前言，入口接入 `PRIOR_LEARNINGS`、`PRIOR_DECISIONS`、`CAPTURE_DECISIONS`、`UX_PRINCIPLES` 与 `DESIGN_SYSTEM_POLICY:html`；Step 0 至 3 依次使用 `DESIGN_HTML_POLICY:source`、`DESIGN_HTML_POLICY:build`、`DESIGN_HTML_POLICY:preview`、`DESIGN_HTML_POLICY:save`；选源时按条件使用 `PLAN_SELECTION_POLICY:standalone`。`source-and-generation` 负责本页选源、准确读取与分析；先选布局，再用 `pretext-patterns` 实现；`preview-and-finalize` 负责工作稿预览、反馈、可选导出和成品回执交付。收尾自查三个 Section 是否在适用阶段消费，结束前接 `CAPTURE_LEARNINGS`。Claude 按索引读取对应分段，Codex 和 AGY 在相同阶段消费内联内容。构建与宿主规则见[依赖表](#dynamic-contracts)。

<a id="html-9"></a>

## Verification

动态工具自身的验证以 [Contract Dependencies](#dynamic-contracts) 中的独立合同为准；本 Skill 只验证调用位置、真实输入、返回的实际消费，以及自己拥有的业务和产物交接。

<a id="html-9-7"></a>

## Scenario Verification

覆盖独立 PNG 与默认发现、主 Plan 后补图仍保留其约束、已有选择不重问、可选读取失败继续及必需 Plan 失败只停依赖项、复用完整快照、方向 ID 与 latest、批准列表与目录读取、适用 Plan 行经 `mockupPaths` 解析的真实 PNG、普通原型与正式成品的全文。核对入口经验和决定确实进入页面、长期决定即时记录、根规范与已确认偏离、实际 Pretext 排版与四宽度；首次截图、每轮准确参考图、局部修改简报、Iterate 留用当前预览与最终服务清理。

测试验证 writer 返回的目录、十字段及全文对应获批工作稿；业务交付消费本次回执中的 `metadata.html_file`，再处理去向；未明只核实、失败不交旧稿。覆盖导出 Skip、真错、成功导出后页面保存失败、受限项目写入待实际退出与同轮只续首个未完步骤；核对 Copy 的单独授权及其待写状态、Done 不改源码、Review 仅消费选定参考，并检查 HTML 在结束前按公共合同记录经验。

<a id="html-11"></a>

## Artifact Ownership

相同产物由生产者合同定义，消费者写明适用条件、准确 reader、实际内容如何进入判断，以及失败停在哪里。相同公共能力由动态合同定义，Skill 只写调用位置和语义输入输出。
