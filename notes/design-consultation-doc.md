# Design Consultation Contract

本合同只定义 `/parax:design-consultation` 的产品资料、可选研究、提案前建议、完整提案与调整、视觉预览及最终文档发布。根输出可以独立完成，不要求先有 Plan 或运行 PDR。

<a id="contract-relations"></a>

## Contract Relations

五份合同分别定义自己的入口、用户决定和完成条件；引用另一份合同只表示复用产物或规则，不表示执行另一个 Skill。不得因为文档互相引用，就增加前置 Skill、自动串行调用或另一轮批准。

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。不把 PDR 或其他 Skill 合同当成公共工具说明书。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费，不授权自动运行另一个 Skill。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan) | /design-consultation | 规范候选或明确路径；`read-published` 的完整快照 | 只采用适用背景；无候选、全部不相关或全部不采用时继续根输出；背景读取不自动授权 Plan 输出 |
| [/design-shotgun](design-shotgun-doc.md#shotgun-taste) | /design-consultation | `taste-profile.json`；`taste show` | 形成提案前只读；Consultation 不写 Taste，也不提供已有批准图或 Plan 图片参考选择 |
| /design-consultation | [PDR](plan-deisgn-review-doc.md#pdr-04)、[Shotgun](design-shotgun-doc.md#shotgun-workflow)、[HTML](design-html-doc.md#html-3-1)、[Review](design-review-doc.md#review-3-1) | 根 DESIGN.md；`system check` 返回全文与固定节点 | 只有根模式最终确认后发布；后续按各自时机消费，不把 Plan 内提案当根系统 |
| /design-consultation | 选定 Plan 的后续消费者 | Proposed DESIGN.md 和视觉路径的 Approved Design Direction；Plan 严格快照 | 仅发布用户选定目标，不同时写根 DESIGN.md；文本路径不新增图片方向 |
| /design-consultation | [HTML](design-html-doc.md#html-3-1) 或用户选作 [Review](design-review-doc.md#review-3-1) 参考 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准结果及准确 PNG | reader 校验后仍须读取实际图片；下游不重做批准，不凭路径声称看过图 |

<a id="dynamic-contracts"></a>

## Contract Dependencies

公共动态构建是独立工具合同，本合同不是它的第二份定义。调用时直接遵守下表链接中的输入、输出、确认、失败和宿主规则；这里只规定本 Skill 在哪一步引用、提供哪些业务信息以及怎样使用结果。流程图和分支表中的“按公共合同执行”包含该合同的全部适用分支，不另抄一份公共流程。

公共规则仅以 `notes/scripts/` 下对应合同为准。本 Skill 按这些合同引用公共规则，不以引用为由修改动态合同、生成器、代码、脚本、注册表或公共测试。现有工具不能表达某项业务要求时，应报告准确输入/输出或调用位置的缺口，不能在本合同里私自重定义工具或新增机制。

前言顺序引用 [Preamble](scripts/resolvers/gen-preamble.md)；问题格式、工具选择和等待引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)；会话恢复引用 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)；完成状态引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。各入口自己的业务决定仍写在本合同，不用另一入口的确认代替它。

| Dynamic contract | Input / context | Call site | Consumed output |
|---|---|---|---|
| [gen-preamble](scripts/resolvers/gen-preamble.md) | tier 2 / 当前 Skill | 入口 | 已生成的公共前言 |
| [gen-ask-user-format](scripts/resolvers/preamble/gen-ask-user-format.md) | 当前待决定事项 | 本 Skill 的每次提问 | 真实用户决定或公共失败出口 |
| [gen-context-recovery](scripts/resolvers/preamble/gen-context-recovery.md) | 当前 Skill 和会话上下文 | 公共前言约定的触发位置 | 可用上下文提示，不作为业务完成证据 |
| [gen-completion-status](scripts/resolvers/preamble/gen-completion-status.md) | 本轮实际完成与限制 | 结束或受阻 | 公共状态和实际证据边界 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | consultation、确认后的提案 brief、准确设计目录与三图列表 | 入口只查图片能力、提案前独立建议、确认完整输入后的视觉预览；公共逐图检查中应用本入口反套路要求 | 真实建议、逐图检查结果、批准 PNG 与反馈 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consultation；root 或明确 Plan 目标 | 资料读取、最终文档发布 | 已选目标的完整内容和严格回读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | choose；用户要求 Plan 输出但尚无准确路径 | 确定 Plan 输出目标时；不用于可选背景发现 | 准确 Plan 和完整快照；无 Plan 时由用户提供目标或明确改用根输出 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 产品提案适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务与已读资料 | 项目资料、现有系统和 Plan 背景处理后；产品问题前 | 经核实用于本轮提案的经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 用户明确确认的长期决定 | 入口载入规则；每次确认长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-consultation | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="consultation-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成用户明确确认的长期决定时立即记录，再继续该步骤；不等待图片批准、设计文档、HTML、报告或 Plan 发布。新决定、改口、不适用和失败均按公共合同处理，收尾不重复记录；新经验仍在结束前按 Capture Learnings 保存。

```text
At any stage: confirmed durable decision → public capture immediately → resume that stage
Entry → existing public image capability check only / browser status / Prior Decisions / immediate decision rule
  → project context / existing system: adjust / repropose / cancel
  → Plan background and output target
       exact input → strict read → reference only or upstream background: root / explicitly supplied Plan: Plan output
       optional background → canonical discovery / strict reads → relevant context only
         no candidates / none relevant / none adopted → continue root output
       requested Plan output without an exact path → public choose
         exact target → Plan output
         no Plan → ask for an exact target or explicit root output; wait if undecided
       discovery or strict read fails → report error and stop; do not treat as absent
  → Prior Learnings → product details and memorable feature
  → research: per-site fonts / palette / layout / spacing density / aesthetic (mark unconfirmed observations)
    → category conventions / emerging trends / fit for this product (state evidence limits)
    or skip: use existing context and design knowledge
  → public optional advice
  → complete proposal (three named fonts with uses / spacing base unit and density / reasons)
    → accept / focused adjustment / other differences / repropose / text-only
  → visual: confirmed full proposal / three briefs / entry directory / image list → public Generate and Inspect with entry anti-pattern checks (reuse successful capability check)
       explicitly requested choices → respect confirmed tradeoffs; inspect other requirements
       issue found → public failed-inspection handling → regeneration → inspect actual images again
       no issue found → public Board / feedback / approval → confirmed design values
       inspection unavailable → public skipped-warning branch; do not claim image quality
    or text exit → full proposal → confirmed design values
  → final full document decision (concrete typography / color and dark mode / spacing / layout / motion values)
  → selected target publish/read → root output: CLAUDE.md Design System reminder / Plan output: no project-file write
  → learning → paths and applicable HTML recommendation
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 用户确认长期决定时立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，不等产物保存，不在收尾重复记录 |
| Plan output affects earlier reviews | 正式设计节点改变后说明对已有行为用例和工程结论的影响 | 按手动链给适用建议，不自动改 CASE 或工程产物 | 根系统发布不冒充 Plan 同步，未受影响不要求重跑 |
| 可选 Plan 背景 | 根模式不要求选中 Plan；无候选、全部不相关或全部不采用时继续 | 沿用 [Formal Plan](plan-doc.md#formal-plan) 的目录与完整命名发现候选，逐份 `read-published`；相关资料预填产品问题，未确认冲突留待澄清 | 不把时间、分支或文件名当相关性证明，不把背景变成输出目标 |
| 明确 Plan 输入 | 用户直接提供 Plan 默认采用 Plan 输出；明确仅作参考或上游只交背景时保持根输出 | 用准确路径 `read-published`，消费同一次完整快照，不再自动搜索 | 说明实际输出目标；参考输入不授权写 Plan |
| 要求 Plan 输出但未指定路径 | 选择准确目标；无 Plan 时请用户提供目标或明确改用根输出，未决定则等待 | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的 choose 模式；成功后保留同一准确 Plan 和快照 | 不把无 Plan 自动改成根输出，不创建占位 Plan |
| Plan 背景或目标读取失败 | 报告准确错误并停止 | 检查候选发现和 `read-published` 的真实退出；公共选择失败沿其合同处理 | 损坏或不可读不当作无背景，不改用另一份掩盖失败 |
| 空项目 | 目的不清楚时推荐 /plan | 先读已有项目资料，不重复问已知信息 | 不虚构产品背景，也不把 Plan 加成根模式前置 |
| 已有系统 | 按现有系统调整、重提或取消 | 完整读取，保留原文件与有效决定至最终发布 | 系统损坏不当 missing；取消不覆盖 |
| 资料与特点 | 预填资料，一次询问缺项/研究，再确认特点 | 已有明确答复直接使用；提案前只读 Taste | 回答进入差异化理由；本 Skill 不写 Taste |
| 研究开关 | 同意才研究；跳过直接进入建议 | 入口调用现有 browser status；逐站分析实际字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势及其对本产品的适用性，交给提案前建议 | 每项观察有实际依据，无法确认的如实标明；三层分析不止罗列竞品，不编造趋势或领域假设被推翻的结论 |
| 独立建议 | 研究结束后、完整提案前引用公共分支 | 上下文与实际研究交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 综合真实一致与分歧，拒绝或不可用不伪造 |
| 提案选择 | 接受、单项调整、其他差异化、重提或 text-only | 首次完整提案给出三项具体字体及用途、间距基准单位与密度，并说明理由；调整时一次聚焦一个问题，更新后核对整体协调 | 不把这些具体选择推迟到用户要求调整或图片生成后的文档阶段；非常规选择说明影响并遵从决定 |
| 预览 | 完整提案、三份 briefs、准确目录和图片列表确认后执行公共生成检查 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的已有 Generate and Inspect；后续 DESIGN_RUNTIME 复用本轮成功的能力检查 | 批准图进入设计值；不确定精确值另确认；批准或拒绝图片均不写 Taste |
| 生成后反套路自检 | 在首次 Board 发布或重新加载前逐张检查；用户明确点名或坚持的选择遵从已确认取舍 | 把本节检查项用于公共逐图检查；发现问题交既有失败与重生成分支，重新生成后再次实际读图；无问题才按检查成功继续，检查不可用沿公共跳过说明出口 | 不把文件存在或用户接受整体提案当检查通过；失败图不作为合格方案展示；跳过不宣称质量；字体不凭栅格图猜定 |
| 文本出口 | 使用完整提案进入文档确认 | 不制造图片批准或 Approved Design Direction | 文本内容也有最终明确决定 |
| 最终发布 | 完整展示具体设计内容并标默认值；根模式同时展示项目说明提醒，确认后发布 | 按 [Design System Publication](#consultation-system) 补齐字体、配色与暗色、间距、布局、动效的具体要求，再引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 视觉和文本路径均检查内容明细，不以章节或字段齐全代替具体值完整；设计文档与根模式的提醒使用同一次最终确认，只写选定目标 |
| 项目说明提醒 | 根文档发布回读后补充提醒；Plan 模式不写 | 现有 Read/Write 工具处理 CLAUDE.md 的 Design System 节，再完整读回 | 保留其他内容；相同提醒不重复；失败保留已发布设计文档，不宣布全部完成 |
| 交付 | 给准确目标和方向，只有页面图时推荐 HTML | 处理适用经验，不重复记录即时决定 | 不自动执行下一 Skill |

### Branch Paths

```text
长期决定 → 用户确认长期决定时立即记录，随后返回当前步骤
Plan output affects earlier reviews → 正式设计节点改变后说明影响，按手动链给适用建议；不自动同步或重跑
可选 Plan 背景 → 发现规范候选并严格读取；只用相关内容；无候选、全部不相关或全部不采用时继续根输出
明确 Plan 输入 → 严格读取准确路径；用户直接提供 Plan 默认 Plan 输出，仅作参考或上游只交背景时保持根输出
要求 Plan 输出但未指定路径 → 公共 choose；无 Plan 时提供准确目标或明确改用根输出，未决定则等待
Plan 背景或目标读取失败 → 报告准确错误并停止，不当作无背景
空项目 → 目的不清楚时推荐 /plan
已有系统 → 按现有系统调整、重提或取消
资料与特点 → 预填资料，一次询问缺项/研究，再确认特点
研究开关 → 同意才研究，逐站分析字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势与本产品适用性；无法确认的如实标明，不编造结论；跳过直接进入建议
独立建议 → 研究结束后、完整提案前引用公共分支
提案选择 → 首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由 → 接受、单项调整、其他差异化、重提或 text-only
预览 → 完整提案、三份 briefs、准确目录和图片列表确认后执行公共生成检查，复用本轮成功的能力检查
生成后反套路自检 → Board 发布或重新加载前逐张检查；明确指定的选择遵从已确认取舍；有问题走公共失败与重生成后再检查，无问题继续；不可用按公共出口说明跳过，不宣称质量
文本出口 → 使用完整提案进入文档确认
最终发布 → 视觉和文本路径均完整展示字体、配色与暗色、间距、布局、动效的具体要求并标默认值；根模式同时展示项目说明提醒，确认后发布
项目说明提醒 → 根文档发布回读后补充提醒；Plan 模式不写
交付 → 给准确目标和方向，只有页面图时推荐 HTML
```

<a id="consultation-workflow"></a>

## Intake, Research and Proposal

入口执行共享前言，并只执行 `DESIGN_SETUP` 中已有图片能力检查。随后在入口调用已有 `bun ${PARAX_ROOT}/bin/parax-browser.ts status`，保留 `available` 与 `reason` 供研究步骤使用；引用 `PRIOR_DECISIONS`，同时载入即时决定记录规则。经验读取位于下列资料准备之后、产品问题之前，不与入口决定读取合并。

按以下顺序执行：

1. 读取项目 `CLAUDE.md`、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索沿用 CodeGraph 的现有取证入口。代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`（对应 gstack `design-consultation/SKILL.md.tmpl` Phase 0），不把 Plan 加成根模式前置。按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支读取现有系统，消费其完整内容或缺失结果。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。
2. 读取可选 Plan 背景并确定根输出或 Plan 输出，按下面三个条件处理。提案前不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。
   - 用户直接提供准确 Plan 时，通过 `bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "<exact-plan-path>"` 取得完整快照，默认采用该 Plan 输出并说明准确目标；用户明确说仅作参考时保持根输出。当前上游只交入准确背景路径时，同样严格读取并保持根输出，不因交接背景而获得写回授权。已有明确路径不重新搜索。
   - 没有明确 Plan 输入、也没有要求 Plan 输出时，沿用 `/plan` 的既有文件发现方式，按 [Formal Plan](plan-doc.md#formal-plan) 的项目目录和完整命名规则查找规范候选；对候选逐份调用现有 `read-published`，从完整快照判断是否与当前任务相关。这对应 gstack Phase 0 查找并读取 office-hours 资料（`design-consultation/SKILL.md.tmpl:80–89`），不是正式输出目标选择。只采用相关内容预填产品问题；不确定或相互矛盾的内容留给产品问题澄清，不自动合并冲突要求。没有候选、全部不相关或用户全部不采用时，直接根据当前项目资料与用户需求继续根输出，不要求从无关 Plan 中选一份。
   - 用户要求把提案写入 Plan、但尚未提供准确目标时，引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `choose` 模式，消费其实际返回的准确路径与完整快照。返回 `NO_PLAN` 时，说明尚无 Plan 输出目标，请用户提供准确 Plan 或明确改为根输出；未决定则等待，不擅自改成根输出。确定 Plan 输出后只保留这一份 `PLAN_FILE` 与 `PLAN_SNAPSHOT`，后续发布使用同一目标。

   背景发现、显式路径或候选的严格读取报错时，报告并停止，不把错误当作没有背景；公共选择中的失败与等待按其合同执行。候选发现只复用既有目录、命名和读取方式，不增加发现命令或选择算法。采用的产品问题、用户、范围和设计节点均来自同一次完整快照；背景路径不自动成为 `PLAN_FILE` 写入目标，根模式不因此写 Plan。
3. 项目资料、现有系统和可选 Plan 背景处理完成后、第一次产品问题之前，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 的 `PRIOR_LEARNINGS`。核实其与本轮任务和已读资料的关系，实际用于提案才报告应用；读取与失败边界直接按公共合同。调用位置对应 gstack `design-consultation/SKILL.md.tmpl:111`。
4. 在第一次产品问题中预填已经取得的产品用途、目标用户、领域及产品类型，同时询问是否进行领域研究。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用已核实的 Learning，并在形成提案前通过 `taste show` 取得实际偏好及冲突，不重复询问资料里已经明确的信息。Taste 是既往选择的参考，不是不可变的设计约束；偏离时说明它与当前产品特点的关系。本 Skill 的图片批准、明确拒绝和重新生成均不新增 Taste 记录，写入只属于 [Shotgun](design-shotgun-doc.md#shotgun-taste)。
5. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，进入可选独立建议。
6. 在这里展开 `DESIGN_OUTSIDE_VOICES`，宿主分支和可选检查规则引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；消费该步骤结果后，读取 `visual-and-publication` Section，形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由。首次完整提案给出三项具体字体建议，写明每项字体名称、用途和选择理由；颜色提供候选 hex；间距写出基准单位的具体值、疏密程度及理由。这些选择按 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:14–15` 在首次提案中一并交给用户，不等到用户要求调整或图片生成后的文档阶段才补齐。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用 gstack 提案分段中的设计知识与协调性检查（`design-consultation/sections/proposal-and-preview.md.tmpl` 的 Your Design Knowledge 与 Coherence Validation）：风格方向、装饰与布局、颜色、动效的几种做法，各用途推荐字体，字体黑名单，不作主字体的过度使用字体（Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk，用户点名时才用并说明代价），AI 套路清单，以及调整一项后检查整体是否仍然协调；这些用于形成提案，不以表格展示；反套路要求同时用于下述生成后的实际图片检查。同一项目再次提出相同的明暗主题、字体和风格组合时，须明确说明为何它仍适合本轮 brief；没有具体理由时应提供不同选择。
7. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，颜色提供二至三套具体 palette，layout/spacing/motion 说明实际取舍；决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
8. 视觉路径在完整提案、三份 briefs、准确目录和图片列表确认后，执行公共 Generate and Inspect；后续 `DESIGN_RUNTIME:consultation` 复用本轮已成功的能力检查，再进入三图 Board、反馈确认和批准；文本路径进入完整文档确认。最终按下文发布根 `DESIGN.md` 或选定 Plan；根模式随后写入已随最终文档一起确认的项目说明提醒。完成共享 Learning 处理并向用户交付准确路径、确认的方向和仍需注意的约束；本轮产出了页面级图片时建议 `/parax:design-html`（gstack `proposal-and-preview.md.tmpl` Phase 6 末尾），不自动调用。

**可选研究的真实接线：**先用宿主 WebSearch 寻找五至十个同领域产品。访问页面时使用入口开头 `parax-browser.ts status` 的 `available` 与 `reason`。可用时选择三至五个相关网站，逐站使用同一个浏览器入口：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-reference-url>"
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-research-png>"
bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot
```

研究截图使用既有浏览器受管目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-research-<site-name>.png`；这是上游临时研究截图在 ParaX 既有浏览器路径边界内的落点。保存成功后实际 Read 图片，并消费 snapshot 的可见文字与结构。按 gstack `design-consultation/SKILL.md.tmpl:171`，逐站分析实际使用的字体、配色、布局方式、间距密度和风格方向；说明各项观察的依据，无法确认的项目如实标明，不凭截图猜定精确字体或数值。把准确 URL、上述五项分析和实际截图路径保留在本轮资料中，供后续三层综合与提案引用；这些截图不是设计方案或批准图片。每站分别记录是否真正打开、截图和读取成功，实际可访问网站少于目标数量时说明实际数量。

站点需要登录或阻拦访问时跳过该站并说明；单站命令失败记录实际失败和已取得的证据。浏览器返回不可用时仅使用搜索结果；搜索工具也不可用或本轮搜索失败时，说明没有取得当前网络证据，再根据已读项目资料与已有知识提出建议。`status` 调用报错或返回无法解析时说明探测失败，不当作成功；该轮研究使用已经取得的其他证据。用户选择不研究时直接跳过搜索和浏览器步骤。提案中的参考 URL 只列本轮实际取得的来源。研究证据不足不阻断咨询，但必须在提案依据中如实说明。

完成研究后，在提案前建议之前，按 gstack `design-consultation/SKILL.md.tmpl:179–184` 综合三层内容：

1. 领域惯例：同类产品普遍采用哪些设计方式，哪些已成为用户预期，应当保留什么。
2. 新兴趋势：本轮搜索结果和设计讨论反映了哪些正在流行或新出现的做法；说明实际来源，不把通用知识或个别样本说成已经证实的当前趋势。
3. 本产品的适用性：结合当前产品的用户和定位，判断这些惯例与趋势是否适合本产品、哪些地方值得有意偏离以及为什么。确有证据表明领域默认假设不适用时，说清原做法、其假设、本产品的证据和建议替代方案；没有这种证据时不编造发现。

将这三层判断及其证据限制交给提案前建议和完整提案，说明哪些沿用惯例、哪些形成有依据的差异化选择。只取得部分证据时说明哪些判断仍未确认；没有取得当前网络证据或用户跳过研究时，根据已读项目资料与已有知识提出建议，不声称完成了当前趋势研究。

**提案前的独立建议：**在产品上下文和可选研究结束后、完整提案前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Consultation 分支。输入为产品背景、确认特点、设计约束、Taste 与实际研究；选定 Plan 模式附准确路径与适用内容，根模式不制造 Plan。

宿主分支、同意、调用参数、并发终态、展示与审计记录按公共合同。当前 Skill 只负责把实际一致建议和分歧转成具体提案选择，说明当前推荐与理由；不可用不伪造共识，公共写入失败不宣称完成。

<a id="consultation-visuals"></a>

## Visual Preview

确认完整提案与 briefs 并进入视觉预览后，本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-system-YYYYMMDD/`，`YYYYMMDD` 使用本地当天日期。将该目录、同一页面的原始、更大胆、更克制 A/B/C 方向和图片目标列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 consultation 分支；固定图片名与公共文件操作仍由动态合同负责，同轮反馈与重新生成沿用该目录。公共生成与检查在这些输入就绪后执行，复用入口已成功的能力检查。

生成、检查、展示、Board、反馈确认、批准及失败出口由动态合同执行。本入口在公共逐图检查中补充以下反套路要求，首次 Board 发布及每次重新生成后的 Board 重新加载前都适用：实际读取本轮每张图片，对照完整 brief 检查紫色渐变首屏、通用三列 SaaS 格、所有内容居中、Inter 正文字体、图库素材式画面、system-ui 字体、渐变主按钮、所有元素统一气泡圆角。这些检查项对应 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:143–148`；字体项结合已确认提案和可取得的字体依据核对，不凭栅格图片猜定精确字体。

用户明确点名或坚持的设计选择，说明取舍后遵从已确认决定，不借检查擅自改换方向；这沿用上游主模板 `:210、213` 及提案分段 `:92–97` 的用户选择规则。没有此类明确要求而出现上述问题时，将具体问题交给公共检查现有的 `pass:false` 与 `issues`，按既有失败分支处理并提出重新生成，不把失败图作为合格方案展示，也不缩减三图列表。重新生成后实际读取新图并再次检查，不因沿用原路径而复用旧检查结论。没有发现问题时按公共检查成功分支继续；检查不可用时沿用公共跳过说明与后续出口，不宣称本项检查或图片质量已经通过。

本 Skill 取得实际批准 PNG 与反馈后，将图片中能够确认的设计值和提案理由、产品上下文合并；不能从栅格图片确定的精确字体、色值或数值先向用户确认。文本路径使用完整提案，不伪造本轮图片批准。视觉过程的批准和拒绝不写 Taste，直接使用公共合同中 Consultation 的只读边界。

本 Skill 不因为共用工具就执行 PDR 七项评审或 Shotgun 的结尾写回选择；完成公共视觉步骤后回到本合同的文档发布。

<a id="consultation-system"></a>

## Design System Publication

输出目标在资料阶段确定：根模式发布项目根 DESIGN.md；用户明确选择 Plan 输出时，只发布该 Plan 中的设计提案及适用批准方向，不同时写根文件。Plan 背景读取本身不授权 Plan 输出。

引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支；根文档和 Plan 提案的固定结构、语义输入字段、完整预览、批准方式、writer、保留规则、严格回读与失败处理都以该合同为准。这里不再定义一套 JSON、Markdown 或批准 schema。

本 Skill 提供的语义正文必须包含以下具体设计内容；视觉和文本路径都适用，保留仍有效的已有内容：

- 产品背景：产品用途、目标用户、领域与同类产品、产品类型。
- 风格方向：具体风格、装饰程度、预期感受、差异化理由，以及本轮实际取得的参考网站。
- 字体：标题、正文、界面标签、数据/表格、代码的具体字体与选择理由；数据/表格字体的 `tabular-nums` 等宽数字要求；CDN URL 或自托管加载策略；各级具体 px/rem 值组成的字号阶梯。
- 颜色：配色方式，主色、辅色与中性色的 hex 值及用途，中性色的冷暖取向，成功/警告/错误/信息的语义色，以及暗色模式的表面重设和饱和度调整策略。
- 间距：基准单位、疏密程度和各级间距的具体数值，不只写“紧凑”或“宽松”。
- 布局：布局方式、各断点及其列数、最大内容宽度、不同层级圆角的具体值。
- 动效：动效方式和用途，进入/退出/移动使用的 easing 函数或曲线，以及以 ms 标明的微交互、短、中、长动效 duration；同时说明减少动效的处理。
- 已确认决定：本次决定及理由，保留仍有效的约束和已有决定历史。

这些明细对应 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:218–269`，进入公共接口现有的语义正文，不增加字段或生成器。具体值来自已确认选择、可核实的图片信息或明确展示的建议默认值，不把无法从图片确定的参数说成已经提取。最终确认展示全部决定并指出未明确确认的默认值；根模式还在同一次确认中展示下面的项目说明目标和准确改动，Plan 模式不提出该写入。之后才调用公共发布流程。实际输出与用户确认内容不符时不得宣布完成。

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

公共图像、反套路检查与批准失败直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；文档失败引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；提问、上下文和结束引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。新一轮重新运行入口与公共工具内部的未完成步骤处理分开，不增加恢复状态，不重复已经确认成功的写入。

<a id="consultation-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-consultation/SKILL.md.tmpl`，Section 为 intake-and-system、visual-and-publication。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。不在本合同复制构建器规则，也不修改公共消费者名单。

<a id="consultation-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests，不在本入口重写它们的 schema、算法或故障矩阵。

本 Skill 验证自己的接线与业务：入口仅执行公共图片能力检查，完整提案、三份 briefs、准确目录和图片列表确认后再生成检查，后续组合复用成功结果；图片能力检查与浏览器 status 分别取得真实结果；视觉目录与原标签图片列表交给公共工具；重复提案保留说明具体理由的例外；资料/系统/Plan 背景之后、产品问题之前的 Learning 读取；无候选、全部不相关或全部不采用时的根输出；显式 Plan 输出、仅作参考与上游只交背景的区别；Plan 输出未指定目标时的 choose 与无目标等待；背景发现或严格读取失败不当缺席；已有系统调整/重提/取消；预填产品资料与研究选择；真实研究和部分不可用，逐站字体、配色、布局、间距密度、风格方向分析及未确认项进入研究依据；领域惯例、新兴趋势及本产品适用性三层判断进入建议和提案，缺少证据不编造趋势或反常规发现；提案前建议的输入及消费；首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由，用户直接接受时也在生成前确认，不以后续调整或最终文档补齐代替；单项调整后整体协调；生成后逐图反套路检查在 Board 发布或重新加载前完成、明确指定的设计选择保留、失败结果进入公共重生成并重新读图检查、检查不可用不伪称通过、字体判断不靠栅格图猜测；实际批准图进入设计值；视觉和文本路径均将完整设计明细写入既有语义正文，包括等宽数字、字体加载/字号、配色/暗色、间距单位/密度/阶梯、断点列数/宽度/圆角和动效easing/duration；具体值进入完整预览、最终确认和选定目标发布，不以reader结构通过代替内容核对；Consultation 的批准、拒绝与重新生成不写 Taste；根模式的项目说明提醒、既有内容保留和回读，Plan 模式不改项目说明。

免费验证使用实际生成入口和生产 writer/reader 检查参数、退出、字段消费和无关内容保留；模型测试只覆盖实际提问、来源理解、提案或原图分析等窄职责，不以预制结果冒充真实执行。接口共用不能用另一 Skill 的通过替代本入口。免费与另获批准的付费在同一版各完整通过两轮；失败、跳过、缺事件不算通过，隔离与认证边界保持。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍，不授权新增业务。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Consultation product intake | `design-consultation/SKILL.md.tmpl:61–97、111–140`：项目资料、已有产品文档、预填问题、产品特点、Taste | [Intake, Research and Proposal](#consultation-workflow) | 产品语义由 ParaX 根资料与本项目规范候选或明确 Plan 路径的严格快照承接；候选只是可选背景，无适用背景仍独立根输出；只有要求 Plan 输出时才选择写入目标；资料与现有系统处理后读取经验，再问产品问题 |
| Optional domain research | `design-consultation/SKILL.md.tmpl:150–194`：5–10 产品、3–5 站点、screenshot/snapshot、逐站五项设计分析、阻拦与能力退化、分层综合 | [Intake, Research and Proposal](#consultation-workflow) | 复用 WebSearch 与 ParaX Browser，截图落在已有受管 browser 目录；按 `:171` 逐站分析字体、配色、布局、间距密度和风格方向，再按 `:179–184` 综合领域惯例、新兴趋势和本产品适用性，将依据与判断交给建议和提案；未确认项如实标明，不编造趋势或反常规发现 |
| Consultation proposal and drill-downs | `design-consultation/sections/proposal-and-preview.md.tmpl:1–34、74–78、90–110、114–152`：完整选择、差异化理由、单项调整与默认预览 | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 首次提案按 `:14–15` 给出三项具体字体及用途、间距基准单位与密度及其理由，不推迟到调整或生成后；其余选择以自然语言说明，沿用相同设计选择须明确说明依据；预览前确认完整 briefs，并按上游 `:122–127` 由入口准备 design-system 日期目录，文本出口沿用既定适配 |
| Generated-image self-check | `design-consultation/sections/proposal-and-preview.md.tmpl:143–148`：逐图拒绝套路结果并重新生成；主模板 `:210、213` 和提案分段 `:92–97`：遵从用户明确选择 | [Visual Preview](#consultation-visuals) | 保留具体检查项与生成后、展示前的时机，去掉人物视角；失败复用公共逐图结果和重生成，不新增检查命令或字段；检查不可用仍按 ParaX 公共合同说明跳过，不把它冒充质量通过 |
| Consultation independent advice | `design-consultation/SKILL.md.tmpl:198–201`；`scripts/resolvers/design.ts:541–555、613–639、674–725`：提案前执行、medium、建议综合、普通日志 | [Intake, Research and Proposal](#consultation-workflow) | 按父 Skill 分派时机和输入；根模式使用无 Plan 的普通审计记录，选定 Plan 时绑定，复用同一字段解析与写读链 |
| Consultation design-system consumption | `design-consultation/sections/proposal-and-preview.md.tmpl:154–161、210–270`：批准图片设计值、提案理由、固定 DESIGN.md 章节、Plan 与根输出 | [Visual Preview](#consultation-visuals)、[Design System Publication](#consultation-system) | 批准 PNG 真正进入设计值，不只保存批准 JSON；完整文档逐项包含上游 `:218–269` 的产品、风格、字体、配色/暗色、间距、布局、动效和决定内容，具体值进入既有语义正文；最终确认后写选定目标，复用 ParaX 结构化 writer 与严格回读 |
| Consultation preview, knowledge and Taste | `design-consultation/SKILL.md.tmpl:138–146` 读取 Taste；`scripts/resolvers/design.ts:912–1026` 的共享视觉循环只保存批准；`design-shotgun/SKILL.md.tmpl:172–174` 才写 Taste | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 同一页面原样、更大胆、更克制；保留设计知识和默认值确认；Consultation 只读 Taste，批准与拒绝均不记录；公共合同保持同一边界 |
| Consultation CLAUDE.md pointer | `design-consultation/sections/proposal-and-preview.md.tmpl:272–287`：最终确认包含 DESIGN.md 和 CLAUDE.md，写入固定 Design System 提醒 | Project Design Reminder | 保留同一次确认和项目提醒，用现有文件工具完成，不增加写入程序；按 ParaX 已定输出目标，只在根模式发布后写提醒，Plan 模式不改项目文件（既定 ParaX 业务） |


### Template and Command Mapping

ParaX 使用 tier 2，上游使用 tier 3；前言和生成器各按自己的独立合同执行。主模板只决定何时读取两个 Section，intake-and-system 对应上游 Phase 0–2，visual-and-publication 对应 proposal-and-preview 的 Phase 3–6；完整提案仍在研究和独立建议之后。

| Upstream Entry | Consultation Entry | Ownership and Timing |
|---|---|---|
| `PREAMBLE` | 同名占位 | 公共入口 |
| `SLUG_EVAL` | 前言项目身份 | 不自行建立另一套项目路径 |
| `BROWSE_SETUP` | 既有 `parax-browser.ts status` | 由本入口取得浏览器能力结果，供可选研究使用，不新增生成器 |
| `DESIGN_SETUP` | 同名占位 | 入口只执行既有图片能力检查；完整提案和视觉输入确认后执行已有 Generate and Inspect |
| `LEARNINGS_SEARCH`、`LEARNINGS_LOG` | `PRIOR_LEARNINGS`、`CAPTURE_LEARNINGS` | 资料、现有系统与 Plan 背景处理后、产品问题前读取；发布后处理可复用经验 |
| `SECTION_INDEX:design-consultation` | 同名占位 | 两个本地 Section 的读取索引 |
| Phase 0–2 正文 | `SECTION:intake-and-system` | 资料、现有系统、特点、Taste 与可选研究；先逐站分析字体、配色、布局、间距密度和风格方向，再做三层综合，均在提案前建议之前 |
| `TASTE_PROFILE` | `parax-design.ts taste show` | 提案前读取已有偏好，不在本表定义写入权限 |
| `DESIGN_OUTSIDE_VOICES` | 同名占位 | 产品资料与研究之后、完整提案之前 |
| `SECTION:proposal-and-preview` | `SECTION:visual-and-publication` | 首次提案含三项具体字体及用途、间距基准单位与密度及其理由；随后调整、预览和最终发布 |
| `DESIGN_SHOTGUN_LOOP` | `DESIGN_RUNTIME:consultation` | 传入已确认的完整提案、三图 briefs、准确目录和图片列表，执行既有视觉流程并复用本轮已成功的能力检查 |
| Phase 5 生成后自检正文 | Visual Preview 中的逐图反套路要求 | 首次 Board 发布或重新生成后的重新加载前；在既有公共检查中应用，失败沿公共流程处理 |
| 直接写 DESIGN.md 或 Plan 设计节点 | `DESIGN_SYSTEM_POLICY:consultation` | 将完整具体设计内容交给既有语义输入；完整文档确认后，只发布选定目标 |
| Phase 6 写入 `CLAUDE.md` Design System 提醒 | 同一固定说明与现有 Read/Write 工具 | 根文档发布回读后执行；与设计文档同一次最终确认 |
| office-hours 产物读取 | 既有规范 Plan 文件发现与 `parax-plan.ts read-published` | 只作可选背景；无适用背景继续根输出，不调用强制目标选择 |
| 已明确的 Plan 输出要求 | `PLAN_SELECTION_POLICY:choose` 或准确路径的 `read-published` | 取得实际写入目标；NO_PLAN 交本入口明确选择，未决定则等待 |
| 前言的 Cross-session decisions | `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；长期决定确认时记录，不等发布或收尾 |

资料读取仍使用项目文件和正式 Plan 快照；已有系统的 `system check`、最终 `system write` 和 Plan 节点写入引用 Design System Policy。上游 `$B goto/screenshot/snapshot` 对应本合同的 `parax-browser.ts` 三条研究命令；上游 `$D variants/check/compare/iterate/extract` 的图片操作由 Design Runtime 和本 Skill 的实际批准图读取承接，不把看过批准 JSON 当作看过图片。Plan 的发布不由上游 plan-mode 自动决定，而由本轮明确目标决定。

<a id="consultation-constraints"></a>

## Constraints

仅本 Skill 及上面列明的直接读写消费属于本合同。开发、授权、认证、代码风格、孤儿审计和隔离限制沿用 [Shared Constraints](plan-deisgn-review-doc.md#pdr-28)；测试按本入口职责独立验收，不运行其他 Skill 代替它。
