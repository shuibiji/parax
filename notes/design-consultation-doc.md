# Design Consultation Contract

本合同只定义 `/parax:design-consultation` 的产品资料、可选研究、提案前建议、完整提案与调整、视觉预览及最终文档发布。根输出可以独立完成，不要求先有 Plan 或运行 PDR。

<a id="contract-relations"></a>

## Contract Relations

五份合同分别定义自己的入口、用户决定和完成条件；引用另一份合同只表示复用产物或规则，不表示执行另一个 Skill。不得因为文档互相引用，就增加前置 Skill、自动串行调用或另一轮批准。

| Contract | Owned workflow | Relationship |
|---|---|---|
| [Plan Design Review](plan-deisgn-review-doc.md#pdr-01) | 正式 Plan 的六阶段设计评审 | 必须有正式 Plan；发布同一 Plan、Approved Mockups、阶段任务和评审结果；只推荐后续入口 |
| [Design Consultation](design-consultation-doc.md#consultation-workflow) | 产品资料、研究、设计提案、预览及最终文档 | 无 Plan 时可独立写根 DESIGN.md；明确选定 Plan 输出时只写该 Plan |
| [Design Shotgun](design-shotgun-doc.md#shotgun-workflow) | 新探索、原图改进或已有图片重选 | 无 Plan 时可独立完成；仅在最后明确选择写回时修改 Plan |
| [Design HTML](design-html-doc.md#html-flow) | 来源分析、页面生成、预览、反馈与成品交付 | 可用 Plan、图片、旧原型或描述；不要求先执行 PDR 或 Consultation/Shotgun |
| [Design Review](design-review-doc.md#review-flow) | 真实页面审查、获授权修复、复测和报告 | 以运行页面为主体；Plan、批准图和 HTML 都是按用户选择使用的可选参考 |

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。不把 PDR 或其他 Skill 合同当成公共工具说明书。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费，不授权自动运行另一个 Skill。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| /plan | /design-consultation | 正式 Plan 完整快照；`read-published` | 有则作产品背景，无则可继续；背景读取不自动授权 Plan 输出 |
| /design-shotgun | /design-consultation | `taste-profile.json`；`taste show` | 形成提案前只读；Consultation 不写 Taste，也不提供已有批准图或 Plan 图片参考选择 |
| /design-consultation | PDR、Shotgun、HTML、Review | 根 DESIGN.md；`system check` 返回全文与固定节点 | 只有根模式最终确认后发布；后续按各自时机消费，不把 Plan 内提案当根系统 |
| /design-consultation | 选定 Plan 的后续消费者 | Proposed DESIGN.md 和视觉路径的 Approved Design Direction；Plan 严格快照 | 仅发布用户选定目标，不同时写根 DESIGN.md；文本路径不新增图片方向 |
| /design-consultation | HTML 或用户选作 Review 参考 | `design-system-YYYYMMDD/approved.json` 五字段及准确 PNG | reader 校验后仍须读取实际图片；下游不重做批准，不凭路径声称看过图 |

<a id="dynamic-contracts"></a>

## Contract Dependencies

公共动态构建是独立工具合同，本合同不是它的第二份定义。调用时直接遵守下表链接中的输入、输出、确认、失败和宿主规则；这里只规定本 Skill 在哪一步引用、提供哪些业务信息以及怎样使用结果。流程图和分支表中的“按公共合同执行”包含该合同的全部适用分支，不另抄一份公共流程。

公共规则仅以 `notes/scripts/` 下对应合同为准。本 Skill 不保留与之相反的覆盖条款，不以引用为由修改动态合同、生成器、代码、脚本、注册表或公共测试。现有工具不能表达某项业务要求时，应报告准确输入/输出或调用位置的缺口，不能在本合同里私自重定义工具或新增机制。

前言顺序引用 [Preamble](scripts/resolvers/gen-preamble.md)；问题格式、工具选择和等待引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)；会话恢复引用 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)；完成状态引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。各入口自己的业务决定仍写在本合同，不用另一入口的确认代替它。

| Dynamic contract | Input / context | Call site | Consumed output |
|---|---|---|---|
| [gen-preamble](scripts/resolvers/gen-preamble.md) | tier 2 / 当前 Skill | 入口 | 已生成的公共前言 |
| [gen-ask-user-format](scripts/resolvers/preamble/gen-ask-user-format.md) | 当前待决定事项 | 本 Skill 的每次提问 | 真实用户决定或公共失败出口 |
| [gen-context-recovery](scripts/resolvers/preamble/gen-context-recovery.md) | 当前 Skill 和会话上下文 | 公共前言约定的触发位置 | 可用上下文提示，不作为业务完成证据 |
| [gen-completion-status](scripts/resolvers/preamble/gen-completion-status.md) | 本轮实际完成与限制 | 结束或受阻 | 公共状态和实际证据边界 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | consultation、确认后的提案 brief 与三图列表 | Setup、提案前独立建议、确认后的视觉预览 | 真实建议、批准 PNG 与反馈 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consultation；root 或明确 Plan 目标 | 资料读取、最终文档发布 | 已选目标的完整内容和严格回读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone 或用户指定准确路径 | 读取产品背景时 | Plan 快照；不自动变成输出目标 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 产品提案适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务 | 入口 | 相关经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md) | 用户确认的长期决定 | 主产物保存回读后 | 实际保存结果 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-consultation | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="consultation-branches"></a>

## Flow and Branches

```text
Entry → public setup / prior evidence → optional Plan background → explicit root or Plan output
  → existing system: adjust / repropose / cancel → product details and memorable feature
  → research or skip (partial evidence remains explicit) → public optional advice
  → complete proposal → accept / focused adjustment / other differences / repropose / text-only
  → public visual workflow or text exit → confirmed design values → final full document decision
  → selected target publish/read → decisions / learning → paths and applicable HTML recommendation
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan 与输出目标 | 背景可缺；根输出或用户明确选定 Plan 二选一 | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 和 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 读背景不自动授权 Plan；两目标不同时写 |
| 空项目 | 目的不清楚时推荐 /plan | 先读已有项目资料，不重复问已知信息 | 不虚构产品背景，也不把 Plan 加成根模式前置 |
| 已有系统 | 按现有系统调整、重提或取消 | 完整读取，保留原文件与有效决定至最终发布 | 系统损坏不当 missing；取消不覆盖 |
| 资料与特点 | 预填资料，一次询问缺项/研究，再确认特点 | 已有明确答复直接使用；提案前只读 Taste | 回答进入差异化理由；本 Skill 不写 Taste |
| 研究开关 | 同意才研究；跳过直接进入建议 | 搜索与网站观察按正文；部分不可用说明限制 | 只引用本轮实际取得的网络证据 |
| 独立建议 | 研究结束后、完整提案前引用公共分支 | 上下文与实际研究交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 综合真实一致与分歧，拒绝或不可用不伪造 |
| 提案选择 | 接受、单项调整、其他差异化、重提或 text-only | 一次聚焦一个调整，更新后核对整体协调 | 非常规选择说明影响并遵从决定 |
| 预览 | 确认完整提案与三份 brief 后执行公共视觉 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 批准图进入设计值；不确定精确值另确认 |
| 文本出口 | 使用完整提案进入文档确认 | 不制造图片批准或 Approved Design Direction | 文本内容也有最终明确决定 |
| 最终发布 | 完整展示并标默认值，确认后只写选定目标 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 严格回读与确认内容一致，失败不冒称成功 |
| 交付 | 给准确目标和方向，只有页面图时推荐 HTML | 处理适用决定和经验 | 不自动执行下一 Skill |

### Branch Paths

```text
Plan 与输出目标 → 背景可缺；根输出或用户明确选定 Plan 二选一
空项目 → 目的不清楚时推荐 /plan
已有系统 → 按现有系统调整、重提或取消
资料与特点 → 预填资料，一次询问缺项/研究，再确认特点
研究开关 → 同意才研究；跳过直接进入建议
独立建议 → 研究结束后、完整提案前引用公共分支
提案选择 → 接受、单项调整、其他差异化、重提或 text-only
预览 → 确认完整提案与三份 brief 后执行公共视觉
文本出口 → 使用完整提案进入文档确认
最终发布 → 完整展示并标默认值，确认后只写选定目标
交付 → 给准确目标和方向，只有页面图时推荐 HTML
```

<a id="consultation-workflow"></a>

## Intake, Research and Proposal

入口先执行共享前言、图片后端与浏览器检查（`DESIGN_SETUP`）、`PRIOR_LEARNINGS`（读取与失败边界见[Prior Learnings](scripts/resolvers/gen-prior-learnings.md)）和 `PRIOR_DECISIONS`（读法与[Prior Decisions](scripts/resolvers/gen-prior-decisions.md)相同），再读取上游 Plan 背景并确定本轮输出目标。上游 Plan 背景对应 gstack 在第 0 步自动读取 office-hours 产物预填产品背景（`design-consultation/SKILL.md.tmpl` Phase 0；ParaX 的 `/plan` 对应 office-hours）：用户直接给出准确 Plan 时读取它；否则展开共享 `PLAN_SELECTION_POLICY:standalone`，当前分支有正式 Plan 时严格读取它作为产品背景，没有时继续，不做 Plan 相关检查。读到的 Plan 只作为背景，不因此成为输出目标。用户明确给出正式 Plan 作为本轮提案目标，或要求把提案写入 Plan 时，按既有选择规则确认准确 `PLAN_FILE`，通过 `read-published` 读取完整快照；否则输出项目根 `DESIGN.md`。用户直接指定准确 Plan 时说明采用 Plan 模式及准确输出目标；用户明确说明仅把它作为参考时，读取同一严格快照而保持根输出。提案前的资料读取不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。

按以下顺序执行：

1. 读取项目 `CLAUDE.md`、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索沿用 CodeGraph 的现有取证入口。代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`（对应 gstack 建议先运行 /office-hours，`design-consultation/SKILL.md.tmpl` Phase 0）。`system check` 返回 `canonical` 时消费其准确 `target` 的完整设计系统，返回 `missing` 时说明待建立，读取或解析失败则停止。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。读到的 Plan 的产品问题、用户、范围、设计节点通过严格快照消费；根系统和读到的 Plan 为本轮提案提供上下文，拟修改的设计内容与用户确认。
2. 在第一次产品问题中预填已经取得的产品用途、目标用户、领域及产品类型，同时询问是否进行领域研究。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用入口已读取的 Learning，并在形成提案前通过 `taste show` 取得实际偏好及冲突，不重复询问资料里已经明确的信息。
3. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，进入可选独立建议。
4. Claude 宿主在这里展开 `DESIGN_OUTSIDE_VOICES`；完成、拒绝或该宿主省略后，读取 `visual-and-publication` Section，形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由；字体建议说明具体用途，颜色提供候选 hex。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用 gstack 提案分段中的设计知识与协调性检查（`design-consultation/sections/proposal-and-preview.md.tmpl` 的 Your Design Knowledge 与 Coherence Validation）：风格方向、装饰与布局、颜色、动效的几种做法，各用途推荐字体，字体黑名单，不作主字体的过度使用字体（Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk，用户点名时才用并说明代价），同一项目多次生成不重复同一套选择，AI 套路清单，以及调整一项后检查整体是否仍然协调；这些只用于形成提案，不以表格展示。
5. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，颜色提供二至三套具体 palette，layout/spacing/motion 说明实际取舍；决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
6. 视觉路径进入共享串行生成、实际图片检查、三图 Board、反馈确认和批准；文本路径进入完整文档确认。最终按下文发布根 `DESIGN.md` 或选定 Plan，记录用户确认的长期决定（`CAPTURE_DECISIONS`），完成共享 Learning 处理并向用户交付准确路径、确认的方向和仍需注意的约束；本轮产出了页面级图片时建议 `/parax:design-html`（gstack `proposal-and-preview.md.tmpl` Phase 6 末尾），不自动调用。

**可选研究的真实接线：**先用宿主 WebSearch 寻找五至十个同领域产品。访问页面时使用入口开头 `parax-browser.ts status` 的 `available` 与 `reason`。可用时选择三至五个相关网站，逐站使用同一个浏览器入口：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-reference-url>"
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-research-png>"
bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot
```

研究截图使用既有浏览器受管目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-research-<site-name>.png`；这是上游临时研究截图在 ParaX 既有浏览器路径边界内的落点。保存成功后实际 Read 图片，并消费 snapshot 的可见文字与结构。把准确 URL、观察到的内容和实际截图路径保留在本轮资料中，供提案引用；这些截图不是设计方案或批准图片。每站分别记录是否真正打开、截图和读取成功，实际可访问网站少于目标数量时说明实际数量。

站点需要登录或阻拦访问时跳过该站并说明；单站命令失败记录实际失败和已取得的证据。浏览器返回不可用时仅使用搜索结果；搜索工具也不可用或本轮搜索失败时，说明没有取得当前网络证据，再根据已读项目资料与已有知识提出建议。`status` 调用报错或返回无法解析时说明探测失败，不当作成功；该轮研究使用已经取得的其他证据。用户选择不研究时直接跳过搜索和浏览器步骤。综合时分清通用设计规律、本轮实际观察、对本产品的具体建议；提案中的参考 URL 只列本轮实际取得的来源。研究证据不足不阻断咨询，但必须在提案依据中如实说明。

**提案前的独立建议：**在产品上下文和可选研究结束后、完整提案前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Consultation 分支。输入为产品背景、确认特点、设计约束、Taste 与实际研究；选定 Plan 模式附准确路径与适用内容，根模式不制造 Plan。

宿主分支、同意、调用参数、并发终态、展示与审计记录按公共合同。当前 Skill 只负责把实际一致建议和分歧转成具体提案选择，说明当前推荐与理由；不可用不伪造共识，公共写入失败不宣称完成。

<a id="consultation-visuals"></a>

## Visual Preview

确认完整提案与 briefs 后，引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 consultation 分支，提供同一页面的原始、更大胆、更克制 A/B/C 方向、准确目录和图片目标列表。

生成、检查、展示、Board、反馈确认、批准及失败出口由动态合同执行。本 Skill 取得实际批准 PNG 与反馈后，将图片中能够确认的设计值和提案理由、产品上下文合并；不能从栅格图片确定的精确字体、色值或数值先向用户确认。文本路径使用完整提案，不伪造本轮图片批准。

本 Skill 不因为共用工具就执行 PDR 七项评审或 Shotgun 的结尾写回选择；完成公共视觉步骤后回到本合同的文档发布。

<a id="consultation-system"></a>

## Design System Publication

输出目标在资料阶段确定：根模式发布项目根 DESIGN.md；用户明确选择 Plan 输出时，只发布该 Plan 中的设计提案及适用批准方向，不同时写根文件。Plan 背景读取本身不授权 Plan 输出。

引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支；根文档和 Plan 提案的固定结构、语义输入字段、完整预览、批准方式、writer、保留规则、严格回读与失败处理都以该合同为准。这里不再定义一套 JSON、Markdown 或批准 schema。

本 Skill 的语义内容必须覆盖产品用途与用户、风格与差异化理由、各用途字体、颜色与状态、间距、布局及断点、动效和减少动效、已确认决定；保留仍有效内容。最终确认展示全部决定并指出未明确确认的默认值，之后才调用公共发布流程。实际输出与用户确认内容不符时不得宣布完成。

交付准确目标及最终方向。[PDR](plan-deisgn-review-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md)、[Review](design-review-doc.md) 各自按需求通过同一系统合同读取；Plan 提案不冒充已发布的根 DESIGN.md。

<a id="consultation-recovery"></a>

## Failures and Recovery

研究证据不足按本 Skill 的研究出口说明并继续，不伪造访问。设计输入、最终确认和发布受阻时保留已成功产物，说明实际停点。

公共图像与批准失败直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；文档失败引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；提问、上下文和结束引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。新一轮重新运行入口与公共工具内部的未完成步骤处理分开，不增加恢复状态，不重复已经确认成功的写入。

<a id="consultation-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-consultation/SKILL.md.tmpl`，Section 为 intake-and-system、visual-and-publication。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。不在本合同复制构建器规则，也不修改公共消费者名单。

<a id="consultation-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests，不在本入口重写它们的 schema、算法或故障矩阵。

本 Skill 验证自己的接线与业务：无 Plan 的根输出、显式 Plan 输出与只作背景的区别；已有系统调整/重提/取消；预填产品资料与研究选择；真实研究和部分不可用；提案前建议的输入及消费；单项调整后整体协调；实际批准图进入设计值；最终确认与选定目标发布。

免费验证使用实际生成入口和生产 writer/reader 检查参数、退出、字段消费和无关内容保留；模型测试只覆盖实际提问、来源理解、提案或原图分析等窄职责，不以预制结果冒充真实执行。接口共用不能用另一 Skill 的通过替代本入口。免费与另获批准的付费在同一版各完整通过两轮；失败、跳过、缺事件不算通过，隔离与认证边界保持。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍，不授权新增业务。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Consultation product intake | `design-consultation/SKILL.md.tmpl:61–97、111–140`：项目资料、已有产品文档、预填问题、产品特点、Taste | 本合同的输入、提案、发布与验证 | 产品语义由 ParaX 根资料与当前分支或用户指定 Plan 的严格快照承接，对应上游读取 office-hours 产物；根模式独立，现有系统修改与取消在发布前确认 |
| Optional domain research | `design-consultation/SKILL.md.tmpl:150–194`：5–10 产品、3–5 站点、screenshot/snapshot、阻拦与能力退化、分层综合 | 本合同的输入、提案、发布与验证 | 复用 WebSearch 与 ParaX Browser，截图落在已有受管 browser 目录；只把实际取得的证据写进提案依据 |
| Consultation proposal and drill-downs | `design-consultation/sections/proposal-and-preview.md.tmpl:1–34、90–110、114–152`：完整选择、差异化理由、单项调整与默认预览 | 本合同的输入、提案、发布与验证 | 以产品具体选择和自然语言说明理由；预览前确认完整 briefs，文本出口沿用既定适配 |
| Consultation independent advice | `design-consultation/SKILL.md.tmpl:198–201`；`scripts/resolvers/design.ts:541–555、613–639、674–725`：提案前执行、medium、建议综合、普通日志 | 本合同的输入、提案、发布与验证 | 按父 Skill 分派时机和输入；根模式使用无 Plan 的普通审计记录，选定 Plan 时绑定，复用同一字段解析与写读链 |
| Consultation design-system consumption | `design-consultation/sections/proposal-and-preview.md.tmpl:154–161、210–270`：批准图片设计值、提案理由、固定 DESIGN.md 章节、Plan 与根输出 | 本合同的输入、提案、发布与验证 | 批准 PNG 真正进入设计值，不只保存批准 JSON；最终确认后写选定目标，复用 ParaX 结构化 writer 与严格回读 |
| Consultation preview, knowledge and Taste | `design-consultation/sections/proposal-and-preview.md.tmpl`：一份 brief 三个风格、设计知识、Q-final 标默认值、只建议 design-html；consultation 只读 Taste | 本合同的输入、提案、发布与验证 | 同一页面原样、更大胆、更克制；补设计知识；只读 Taste；不提供已有批准图参考 |
| Consultation CLAUDE.md pointer | `design-consultation/sections/proposal-and-preview.md.tmpl` Phase 6 向 `CLAUDE.md` 追加 `## Design System` | 本合同的输入、提案、发布与验证 | 不搬：需要新增写用户项目说明文件的机制；ParaX 的 PDR、Shotgun、design-html、design-review 和 implement 通过 `system check` 读取 `DESIGN.md` |

<a id="consultation-constraints"></a>

## Constraints

仅本 Skill 及上面列明的直接读写消费属于本合同。开发、授权、认证、代码风格、孤儿审计和隔离限制沿用 [Shared Constraints](plan-deisgn-review-doc.md#pdr-28)；测试按本入口职责独立验收，不运行其他 Skill 代替它。
