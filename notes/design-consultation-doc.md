# Design Consultation Contract

本合同只定义 `/parax:design-consultation` 的产品资料、可选研究、提案前建议、完整提案与调整、视觉预览及最终文档发布。根输出可以独立完成，不要求先有 Plan 或运行 PDR。

<a id="contract-relations"></a>

## Contract Relations

五份合同分别定义自己的入口、用户决定和完成条件；引用另一份合同只表示复用产物或规则，不表示执行另一个 Skill。不得因为文档互相引用，就增加前置 Skill、自动串行调用或另一轮批准。

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。不把 PDR 或其他 Skill 合同当成公共工具说明书。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费，不授权自动运行另一个 Skill。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan) | /design-consultation | 正式 Plan 完整快照；`read-published` | 有则作产品背景，无则可继续；背景读取不自动授权 Plan 输出 |
| [/design-shotgun](design-shotgun-doc.md#shotgun-taste) | /design-consultation | `taste-profile.json`；`taste show` | 形成提案前只读；Consultation 不写 Taste，也不提供已有批准图或 Plan 图片参考选择 |
| /design-consultation | [PDR](plan-deisgn-review-doc.md#pdr-04)、[Shotgun](design-shotgun-doc.md#shotgun-workflow)、[HTML](design-html-doc.md#html-3-1)、[Review](design-review-doc.md#review-3-1) | 根 DESIGN.md；`system check` 返回全文与固定节点 | 只有根模式最终确认后发布；后续按各自时机消费，不把 Plan 内提案当根系统 |
| /design-consultation | 选定 Plan 的后续消费者 | Proposed DESIGN.md 和视觉路径的 Approved Design Direction；Plan 严格快照 | 仅发布用户选定目标，不同时写根 DESIGN.md；文本路径不新增图片方向 |
| /design-consultation | [HTML](design-html-doc.md#html-3-1) 或用户选作 [Review](design-review-doc.md#review-3-1) 参考 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准结果及准确 PNG | reader 校验后仍须读取实际图片；下游不重做批准，不凭路径声称看过图 |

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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | consultation、确认后的提案 brief、准确设计目录与三图列表 | Setup、提案前独立建议、确认后的视觉预览 | 真实建议、批准 PNG 与反馈 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consultation；root 或明确 Plan 目标 | 资料读取、最终文档发布 | 已选目标的完整内容和严格回读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone 或用户指定准确路径 | 读取产品背景时 | Plan 快照；不自动变成输出目标 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 产品提案适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务 | 入口 | 相关经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 用户明确确认的长期决定 | 入口载入规则；每次确认长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-consultation | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="consultation-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成用户明确确认的长期决定时立即记录，再继续该步骤；不等待图片批准、设计文档、HTML、报告或 Plan 发布。新决定、改口、不适用和失败均按公共合同处理，收尾不重复记录；Learning 仍在结束前处理。

```text
At any stage: confirmed durable decision → public capture immediately → resume that stage
Entry → public image setup / browser status / prior evidence / immediate decision rule → optional Plan background → explicit root or Plan output
  → existing system: adjust / repropose / cancel → product details and memorable feature
  → research or skip (partial evidence remains explicit) → public optional advice
  → complete proposal → accept / focused adjustment / other differences / repropose / text-only
  → public visual workflow (entry directory / briefs / image list) or text exit → confirmed design values → final full document decision
  → selected target publish/read → root output: CLAUDE.md Design System reminder / Plan output: no project-file write
  → learning → paths and applicable HTML recommendation
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 用户确认长期决定时立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，不等产物保存，不在收尾重复记录 |
| Plan output affects earlier reviews | 正式设计节点改变后说明对已有行为用例和工程结论的影响 | 按手动链给适用建议，不自动改 CASE 或工程产物 | 根系统发布不冒充 Plan 同步，未受影响不要求重跑 |
| Plan 与输出目标 | 背景可缺；根输出或用户明确选定 Plan 二选一 | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 和 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 读背景不自动授权 Plan；两目标不同时写 |
| 空项目 | 目的不清楚时推荐 /plan | 先读已有项目资料，不重复问已知信息 | 不虚构产品背景，也不把 Plan 加成根模式前置 |
| 已有系统 | 按现有系统调整、重提或取消 | 完整读取，保留原文件与有效决定至最终发布 | 系统损坏不当 missing；取消不覆盖 |
| 资料与特点 | 预填资料，一次询问缺项/研究，再确认特点 | 已有明确答复直接使用；提案前只读 Taste | 回答进入差异化理由；本 Skill 不写 Taste |
| 研究开关 | 同意才研究；跳过直接进入建议 | 入口调用现有 browser status；搜索与网站观察按正文，部分不可用说明限制 | 只引用本轮实际取得的网络证据 |
| 独立建议 | 研究结束后、完整提案前引用公共分支 | 上下文与实际研究交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 综合真实一致与分歧，拒绝或不可用不伪造 |
| 提案选择 | 接受、单项调整、其他差异化、重提或 text-only | 一次聚焦一个调整，更新后核对整体协调 | 非常规选择说明影响并遵从决定 |
| 预览 | 确认完整提案与三份 brief 后执行公共视觉 | 本入口准备准确目录和图片列表，再引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 批准图进入设计值；不确定精确值另确认；批准或拒绝图片均不写 Taste |
| 文本出口 | 使用完整提案进入文档确认 | 不制造图片批准或 Approved Design Direction | 文本内容也有最终明确决定 |
| 最终发布 | 完整展示并标默认值；根模式同时展示项目说明提醒，确认后发布 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 设计文档与根模式的提醒使用同一次最终确认；只写选定目标 |
| 项目说明提醒 | 根文档发布回读后补充提醒；Plan 模式不写 | 现有 Read/Write 工具处理 CLAUDE.md 的 Design System 节，再完整读回 | 保留其他内容；相同提醒不重复；失败保留已发布设计文档，不宣布全部完成 |
| 交付 | 给准确目标和方向，只有页面图时推荐 HTML | 处理适用经验，不重复记录即时决定 | 不自动执行下一 Skill |

### Branch Paths

```text
长期决定 → 用户确认长期决定时立即记录，随后返回当前步骤
Plan output affects earlier reviews → 正式设计节点改变后说明影响，按手动链给适用建议；不自动同步或重跑
Plan 与输出目标 → 背景可缺；根输出或用户明确选定 Plan 二选一
空项目 → 目的不清楚时推荐 /plan
已有系统 → 按现有系统调整、重提或取消
资料与特点 → 预填资料，一次询问缺项/研究，再确认特点
研究开关 → 同意才研究；跳过直接进入建议
独立建议 → 研究结束后、完整提案前引用公共分支
提案选择 → 接受、单项调整、其他差异化、重提或 text-only
预览 → 确认完整提案与三份 brief 后执行公共视觉
文本出口 → 使用完整提案进入文档确认
最终发布 → 完整展示并标默认值；根模式同时展示项目说明提醒，确认后发布
项目说明提醒 → 根文档发布回读后补充提醒；Plan 模式不写
交付 → 给准确目标和方向，只有页面图时推荐 HTML
```

<a id="consultation-workflow"></a>

## Intake, Research and Proposal

入口先执行共享前言和图片后端检查（`DESIGN_SETUP`），并由本入口调用已有 `bun ${PARAX_ROOT}/bin/parax-browser.ts status`，保留 `available` 与 `reason` 供研究步骤使用；随后引用 `PRIOR_LEARNINGS`（读取与失败边界见[Prior Learnings](scripts/resolvers/gen-prior-learnings.md)）和 `PRIOR_DECISIONS`（读法与[Prior Decisions](scripts/resolvers/gen-prior-decisions.md)相同），再读取上游 Plan 背景并确定本轮输出目标。上游 Plan 背景引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `standalone` 模式，用返回的严格快照预填产品背景；只有公共步骤确认没有 Plan 时，才沿 standalone 出口继续。这对应 gstack 第 0 步读取 office-hours 产物的时机（`design-consultation/SKILL.md.tmpl` Phase 0；ParaX 的 `/plan` 对应 office-hours）。读到的 Plan 只作为背景，不因此成为输出目标。用户明确给出正式 Plan 作为本轮提案目标，或要求把提案写入 Plan 时，按既有选择规则确认准确 `PLAN_FILE`，通过 `read-published` 读取完整快照；否则输出项目根 `DESIGN.md`。用户直接指定准确 Plan 时说明采用 Plan 模式及准确输出目标；用户明确说明仅把它作为参考时，读取同一严格快照而保持根输出。提案前的资料读取不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。

按以下顺序执行：

1. 读取项目 `CLAUDE.md`、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索沿用 CodeGraph 的现有取证入口。代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`（对应 gstack 建议先运行 /office-hours，`design-consultation/SKILL.md.tmpl` Phase 0）。按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支读取现有系统，消费其完整内容或缺失结果；检查与失败协议不在这里重写。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。读到的 Plan 的产品问题、用户、范围、设计节点通过严格快照消费；根系统和读到的 Plan 为本轮提案提供上下文，拟修改的设计内容与用户确认。
2. 在第一次产品问题中预填已经取得的产品用途、目标用户、领域及产品类型，同时询问是否进行领域研究。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用入口已读取的 Learning，并在形成提案前通过 `taste show` 取得实际偏好及冲突，不重复询问资料里已经明确的信息。Taste 是既往选择的参考，不是不可变的设计约束；偏离时说明它与当前产品特点的关系。本 Skill 的图片批准、明确拒绝和重新生成均不新增 Taste 记录，写入只属于 [Shotgun](design-shotgun-doc.md#shotgun-taste)。
3. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，进入可选独立建议。
4. 在这里展开 `DESIGN_OUTSIDE_VOICES`，宿主分支和可选检查规则引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；消费该步骤结果后，读取 `visual-and-publication` Section，形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由；字体建议说明具体用途，颜色提供候选 hex。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用 gstack 提案分段中的设计知识与协调性检查（`design-consultation/sections/proposal-and-preview.md.tmpl` 的 Your Design Knowledge 与 Coherence Validation）：风格方向、装饰与布局、颜色、动效的几种做法，各用途推荐字体，字体黑名单，不作主字体的过度使用字体（Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk，用户点名时才用并说明代价），AI 套路清单，以及调整一项后检查整体是否仍然协调；这些只用于形成提案，不以表格展示。同一项目再次提出相同的明暗主题、字体和风格组合时，须明确说明为何它仍适合本轮 brief；没有具体理由时应提供不同选择。
5. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，颜色提供二至三套具体 palette，layout/spacing/motion 说明实际取舍；决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
6. 视觉路径进入共享串行生成、实际图片检查、三图 Board、反馈确认和批准；文本路径进入完整文档确认。最终按下文发布根 `DESIGN.md` 或选定 Plan；根模式随后写入已随最终文档一起确认的项目说明提醒。完成共享 Learning 处理并向用户交付准确路径、确认的方向和仍需注意的约束；本轮产出了页面级图片时建议 `/parax:design-html`（gstack `proposal-and-preview.md.tmpl` Phase 6 末尾），不自动调用。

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

确认完整提案与 briefs 并进入视觉预览后，本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-system-YYYYMMDD/`，`YYYYMMDD` 使用本地当天日期。将该目录、同一页面的原始、更大胆、更克制 A/B/C 方向和图片目标列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 consultation 分支；固定图片名与公共文件操作仍由动态合同负责，同轮反馈与重新生成沿用该目录。

生成、检查、展示、Board、反馈确认、批准及失败出口由动态合同执行。本 Skill 取得实际批准 PNG 与反馈后，将图片中能够确认的设计值和提案理由、产品上下文合并；不能从栅格图片确定的精确字体、色值或数值先向用户确认。文本路径使用完整提案，不伪造本轮图片批准。视觉过程的批准和拒绝不写 Taste，直接使用公共合同中 Consultation 的只读边界。

本 Skill 不因为共用工具就执行 PDR 七项评审或 Shotgun 的结尾写回选择；完成公共视觉步骤后回到本合同的文档发布。

<a id="consultation-system"></a>

## Design System Publication

输出目标在资料阶段确定：根模式发布项目根 DESIGN.md；用户明确选择 Plan 输出时，只发布该 Plan 中的设计提案及适用批准方向，不同时写根文件。Plan 背景读取本身不授权 Plan 输出。

引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支；根文档和 Plan 提案的固定结构、语义输入字段、完整预览、批准方式、writer、保留规则、严格回读与失败处理都以该合同为准。这里不再定义一套 JSON、Markdown 或批准 schema。

本 Skill 的语义内容必须覆盖产品用途与用户、风格与差异化理由、各用途字体、颜色与状态、间距、布局及断点、动效和减少动效、已确认决定；保留仍有效内容。最终确认展示全部决定并指出未明确确认的默认值；根模式还在同一次确认中展示下面的项目说明目标和准确改动，Plan 模式不提出该写入。之后才调用公共发布流程。实际输出与用户确认内容不符时不得宣布完成。

### Project Design Reminder

根 `DESIGN.md` 成功发布并严格回读后，使用现有 Read/Write 文件工具把下面的固定说明写入项目根 `CLAUDE.md`；文件不存在时创建，存在时先完整读取并保留其他内容。已有 `## Design System` 节时保留其中仍有效的项目约束并补齐这四条说明；已有相同说明时不重复添加。拟改内容与原文有冲突时，在前面的同一次最终文档确认中说明准确差异，不在发布后擅自覆盖用户要求。

```markdown
## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.
```

固定英文说明按模板原样写入，不新增生成器、公开命令或另一套批准流程。写完完整回读，确认提醒存在且无关内容保留。写入或回读失败时报告实际错误，保留已发布的 `DESIGN.md`，不宣布本轮全部完成。Plan 输出只更新选定 Plan，不创建或修改根 `DESIGN.md` 和 `CLAUDE.md`，不写指向尚未发布根系统的提醒。

交付准确目标、适用的项目说明路径及最终方向。[PDR](plan-deisgn-review-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md)、[Review](design-review-doc.md) 各自按需求通过同一系统合同读取；Plan 提案不冒充已发布的根 DESIGN.md。

获准的 Plan 输出若改变流程、交互或验收约束，交接时说明对已有 CASE 和工程结论的实际影响，按 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow) 给适用建议。只改本入口获准的设计节点，不自动改 CASE、工程清单或评审记录；根系统输出不冒充 Plan 已同步。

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

本 Skill 验证自己的接线与业务：图片能力检查与浏览器 status 分别取得真实结果；视觉目录与原标签图片列表交给公共工具；重复提案保留说明具体理由的例外；无 Plan 的根输出、显式 Plan 输出与只作背景的区别；已有系统调整/重提/取消；预填产品资料与研究选择；真实研究和部分不可用；提案前建议的输入及消费；单项调整后整体协调；实际批准图进入设计值；最终确认与选定目标发布；Consultation 的批准、拒绝与重新生成不写 Taste；根模式的项目说明提醒、既有内容保留和回读，Plan 模式不改项目说明。

免费验证使用实际生成入口和生产 writer/reader 检查参数、退出、字段消费和无关内容保留；模型测试只覆盖实际提问、来源理解、提案或原图分析等窄职责，不以预制结果冒充真实执行。接口共用不能用另一 Skill 的通过替代本入口。免费与另获批准的付费在同一版各完整通过两轮；失败、跳过、缺事件不算通过，隔离与认证边界保持。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍，不授权新增业务。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Consultation product intake | `design-consultation/SKILL.md.tmpl:61–97、111–140`：项目资料、已有产品文档、预填问题、产品特点、Taste | [Intake, Research and Proposal](#consultation-workflow) | 产品语义由 ParaX 根资料与当前分支或用户指定 Plan 的严格快照承接，对应上游读取 office-hours 产物；根模式独立，现有系统修改与取消在发布前确认 |
| Optional domain research | `design-consultation/SKILL.md.tmpl:150–194`：5–10 产品、3–5 站点、screenshot/snapshot、阻拦与能力退化、分层综合 | [Intake, Research and Proposal](#consultation-workflow) | 复用 WebSearch 与 ParaX Browser，截图落在已有受管 browser 目录；只把实际取得的证据写进提案依据 |
| Consultation proposal and drill-downs | `design-consultation/sections/proposal-and-preview.md.tmpl:1–34、74–78、90–110、114–152`：完整选择、差异化理由、单项调整与默认预览 | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 以产品具体选择和自然语言说明理由，沿用相同设计选择须明确说明依据；预览前确认完整 briefs，并按上游 `:122–127` 由入口准备 design-system 日期目录，文本出口沿用既定适配 |
| Consultation independent advice | `design-consultation/SKILL.md.tmpl:198–201`；`scripts/resolvers/design.ts:541–555、613–639、674–725`：提案前执行、medium、建议综合、普通日志 | [Intake, Research and Proposal](#consultation-workflow) | 按父 Skill 分派时机和输入；根模式使用无 Plan 的普通审计记录，选定 Plan 时绑定，复用同一字段解析与写读链 |
| Consultation design-system consumption | `design-consultation/sections/proposal-and-preview.md.tmpl:154–161、210–270`：批准图片设计值、提案理由、固定 DESIGN.md 章节、Plan 与根输出 | [Visual Preview](#consultation-visuals)、[Design System Publication](#consultation-system) | 批准 PNG 真正进入设计值，不只保存批准 JSON；最终确认后写选定目标，复用 ParaX 结构化 writer 与严格回读 |
| Consultation preview, knowledge and Taste | `design-consultation/SKILL.md.tmpl:138–146` 读取 Taste；`scripts/resolvers/design.ts:912–1026` 的共享视觉循环只保存批准；`design-shotgun/SKILL.md.tmpl:172–174` 才写 Taste | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 同一页面原样、更大胆、更克制；保留设计知识和默认值确认；Consultation 只读 Taste，批准与拒绝均不记录；公共合同保持同一边界 |
| Consultation CLAUDE.md pointer | `design-consultation/sections/proposal-and-preview.md.tmpl:272–287`：最终确认包含 DESIGN.md 和 CLAUDE.md，写入固定 Design System 提醒 | Project Design Reminder | 保留同一次确认和项目提醒，用现有文件工具完成，不增加写入程序；按 ParaX 已定输出目标，只在根模式发布后写提醒，Plan 模式不改项目文件（第 5 类） |


### Template and Command Mapping

ParaX 使用 tier 2，上游使用 tier 3；前言和生成器属于第 6 类差异。主模板只决定何时读取两个 Section，intake-and-system 对应上游 Phase 0–2，visual-and-publication 对应 proposal-and-preview 的 Phase 3–6；完整提案仍在研究和独立建议之后。

| Upstream Entry | Consultation Entry | Ownership and Timing |
|---|---|---|
| `PREAMBLE` | 同名占位 | 公共入口 |
| `SLUG_EVAL` | 前言项目身份 | 不自行建立另一套项目路径 |
| `BROWSE_SETUP` | 既有 `parax-browser.ts status` | 由本入口取得浏览器能力结果，供可选研究使用，不新增生成器 |
| `DESIGN_SETUP` | 同名占位 | 入口检查既定 Codex 图片能力；不承担浏览器检查 |
| `GBRAIN_CONTEXT_LOAD`、`GBRAIN_SAVE_RESULTS` | 不引用 | 用户不要的功能 |
| `LEARNINGS_SEARCH`、`LEARNINGS_LOG` | `PRIOR_LEARNINGS`、`CAPTURE_LEARNINGS` | 入口证据与发布后的可复用经验 |
| `SECTION_INDEX:design-consultation` | 同名占位 | 两个本地 Section 的读取索引 |
| Phase 0–2 正文 | `SECTION:intake-and-system` | 资料、现有系统、特点、Taste 与可选研究 |
| `TASTE_PROFILE` | `parax-design.ts taste show` | 提案前读取已有偏好，不在本表定义写入权限 |
| `DESIGN_OUTSIDE_VOICES` | 同名占位 | 产品资料与研究之后、完整提案之前 |
| `SECTION:proposal-and-preview` | `SECTION:visual-and-publication` | 提案、调整、预览和最终发布 |
| `DESIGN_SHOTGUN_LOOP` | `DESIGN_RUNTIME:consultation` | 传入已确认的三图 briefs、入口准备的准确目录和图片列表，调用既有视觉流程 |
| 直接写 DESIGN.md 或 Plan 设计节点 | `DESIGN_SYSTEM_POLICY:consultation` | 完整文档确认后，只发布选定目标 |
| Phase 6 写入 `CLAUDE.md` Design System 提醒 | 同一固定说明与现有 Read/Write 工具 | 根文档发布回读后执行；与设计文档同一次最终确认 |
| office-hours 产物读取 | `PLAN_SELECTION_POLICY:standalone` | 只作背景；Plan 输出仍需明确选择 |
| 前言的 Cross-session decisions | `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；长期决定确认时记录，不等发布或收尾 |

资料读取仍使用项目文件和正式 Plan 快照；已有系统的 `system check`、最终 `system write` 和 Plan 节点写入引用 Design System Policy。上游 `$B goto/screenshot/snapshot` 对应本合同的 `parax-browser.ts` 三条研究命令；上游 `$D variants/check/compare/iterate/extract` 的图片操作由 Design Runtime 和本 Skill 的实际批准图读取承接，不把看过批准 JSON 当作看过图片。Plan 的发布不由上游 plan-mode 自动决定，而由本轮明确目标决定。

<a id="consultation-constraints"></a>

## Constraints

仅本 Skill 及上面列明的直接读写消费属于本合同。开发、授权、认证、代码风格、孤儿审计和隔离限制沿用 [Shared Constraints](plan-deisgn-review-doc.md#pdr-28)；测试按本入口职责独立验收，不运行其他 Skill 代替它。
