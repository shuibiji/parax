# Design Consultation Contract

本合同只定义 `/parax:design-consultation` 的产品资料、可选研究、提案前建议、完整提案与调整、视觉预览及最终文档发布。根输出可以独立完成。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan) | /design-consultation | 规范候选或明确路径；`read-published` 的完整快照 | 只采用适用背景；无候选、全部不相关或全部不采用时继续根输出；背景读取不自动授权 Plan 输出 |
| [/design-shotgun](design-shotgun-doc.md#shotgun-taste) | /design-consultation | `taste-profile.json`；`taste show` | 形成提案前只读 |
| /design-consultation | [PDR](plan-deisgn-review-doc.md#pdr-04)、[Shotgun](design-shotgun-doc.md#shotgun-workflow)、[HTML](design-html-doc.md#html-3-1)、[Review](design-review-doc.md#review-3-1) | 根 DESIGN.md；`system check` 返回全文与固定节点 | 只有根模式最终确认后发布；后续按各自时机消费，不把 Plan 内提案当根系统 |
| /design-consultation | 选定 Plan 的后续消费者 | Proposed DESIGN.md 和视觉路径的 Approved Design Direction；Plan 严格快照 | 仅发布用户选定目标；Approved Design Direction 只来自视觉路径的实际批准 |
| /design-consultation | [HTML](design-html-doc.md#html-3-1) 或用户选作 [Review](design-review-doc.md#review-3-1) 参考 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准结果及准确 PNG | reader 校验后仍须读取实际图片；下游不重做批准，不凭路径声称看过图 |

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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | consultation、确认后的提案 brief、准确设计目录与三图列表 | 已有系统、资料与背景处理及空项目建议之后只查图片能力、提案前独立建议、确认完整输入后的视觉预览；公共逐图检查中应用本入口反套路要求 | 真实建议、逐图检查结果、批准 PNG 与反馈 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consultation；root 或明确 Plan 目标 | 资料读取、最终文档发布 | 已选目标的完整内容和严格回读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | choose；用户要求 Plan 输出但尚无准确路径 | 确定 Plan 输出目标时 | 准确 Plan 和完整快照；无 Plan 时由用户提供目标或明确改用根输出 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 产品提案适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务与已读资料 | 已有系统、项目资料、Plan 背景与能力检查之后；产品问题前 | 经核实用于本轮提案的经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 用户明确确认的长期决定 | 入口载入规则；每次确认长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-consultation | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="consultation-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成用户明确确认的长期决定时立即记录，再继续该步骤。新决定、改口、不适用和失败均按公共合同处理；新经验在结束前按 Capture Learnings 保存。

```text
At any stage: confirmed durable decision → public capture immediately → resume that stage
Entry → Prior Decisions / immediate decision rule
  → existing system: adjust / repropose / cancel
  → project context
  → Plan background and output target
       exact input → strict read → reference only or upstream background: root / explicitly supplied Plan: Plan output
       optional background → canonical discovery / strict reads → relevant context only
         no candidates / none relevant / none adopted → continue root output
       requested Plan output without an exact path → public choose
         exact target → Plan output
         no Plan → ask for an exact target or explicit root output; wait if undecided
       discovery or strict read fails → report error and stop; do not treat as absent
  → empty project and unclear purpose → suggest /plan; the user may run it first or continue
  → existing public image capability check only / browser status
  → Prior Learnings → product details and memorable feature
  → research choice
      accepted → domain search / use the obtained browser status
        browser available → visit sites / capture and read actual evidence
          login, blocking or individual-site failure → explain / retain actual evidence / continue
        browser unavailable → search results only
        status error or unparseable result → report failed probe / use other actual evidence
        search unavailable or failed → state no current network evidence / use project materials and knowledge
        obtained evidence → per-site fonts / palette / layout / spacing density / aesthetic (mark unconfirmed observations)
          → category conventions / emerging trends / fit for this product → landscape summary to the user (state evidence limits)
      declined → use existing context and design knowledge
      limited research evidence → explain limits; continue to optional advice
  → public optional advice
  → complete proposal (three named fonts with uses / spacing base unit and density / reasons)
    → accept / focused adjustment / other differences / repropose / text-only
  → visual: confirmed full proposal / three briefs / entry directory / image list → public Generate and Inspect with entry anti-pattern checks (reuse successful capability check)
       explicitly requested choices → respect confirmed tradeoffs; inspect other requirements
       issue found → public failed-inspection handling → regeneration → inspect actual images again
       no issue found → public Board / feedback / approval → confirmed design values
       inspection unavailable → public skipped-warning branch; do not claim image quality
    or image capability unavailable and preview not skipped → self-contained HTML preview page as a temporary file → open in the default browser or give the exact path → full proposal → confirmed design values
    or text exit → full proposal → confirmed design values
  → final full document decision (concrete typography / color and dark mode / spacing / layout / motion values)
      publish → selected target publish/read
      change part → revise / show complete document → final full document decision
      start over → existing complete proposal and adjustments → applicable visual or text path → final full document decision
        successful images and approvals stay until same-day writes overwrite their paths; a new direction gets its own approval
  → root output: CLAUDE.md Design System reminder
      write or readback failure → retain published DESIGN.md / report actual error and unfinished reminder; do not claim full completion
    Plan output: no project-file write
      affects existing behavior, interaction or acceptance → explain CASE / engineering impact and give applicable manual suggestions
  → learning → paths and applicable HTML recommendation
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 用户确认长期决定时立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，确认时立即记录 |
| Plan output affects earlier reviews | 正式设计节点改变后说明对已有行为用例和工程结论的影响 | 按手动链给适用建议 | 只说明影响，Case 与工程评审由用户按建议运行 |
| 可选 Plan 背景 | 无候选、全部不相关或全部不采用时继续根输出 | 沿用 [Formal Plan](plan-doc.md#formal-plan) 的目录与完整命名发现候选，逐份 `read-published`；相关资料预填产品问题，未确认冲突留待澄清 | 不把时间、分支或文件名当相关性证明，不把背景变成输出目标 |
| 明确 Plan 输入 | 用户直接提供 Plan 默认采用 Plan 输出；明确仅作参考或上游只交背景时保持根输出 | 用准确路径 `read-published`，消费同一次完整快照，不再自动搜索 | 说明实际输出目标；参考输入不授权写 Plan |
| 要求 Plan 输出但未指定路径 | 选择准确目标；无 Plan 时请用户提供目标或明确改用根输出，未决定则等待 | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的 choose 模式；成功后保留同一准确 Plan 和快照 | 未决定时等待用户提供目标或选择根输出 |
| Plan 背景或目标读取失败 | 报告准确错误并停止 | 检查候选发现和 `read-published` 的真实退出；公共选择失败沿其合同处理 | 损坏或不可读不当作无背景，不改用另一份掩盖失败 |
| 空项目 | 目的不清楚时推荐 /plan | 先读已有项目资料，不重复问已知信息 | 产品背景来自实际资料；用户可先运行 /plan 或直接继续 |
| 已有系统 | 按现有系统调整、重提或取消 | 完整读取，保留原文件与有效决定至最终发布 | 系统损坏不当 missing；取消不覆盖 |
| 资料与特点 | 预填资料，一次询问缺项/研究，再确认特点 | 已有明确答复直接使用；提案前只读 Taste | 回答进入差异化理由 |
| 研究开关 | 同意才研究；跳过直接进入建议 | 使用已取得的 browser status；逐站分析实际字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势及其对本产品的适用性，向用户简要说明格局后交给提案前建议 | 每项观察有实际依据，无法确认的如实标明；三层分析不止罗列竞品，不编造趋势或领域假设被推翻的结论 |
| 浏览器不可用 | 只使用实际搜索结果 | 消费已取得 status 的不可用结果，不执行站点浏览与截图 | 说明证据限制，不声称已访问或看过截图，继续提案前建议 |
| 浏览器探测失败 | 报告探测失败，使用已取得的其他证据 | status 报错或返回无法解析时不当作可用 | 保留真实错误，不伪造浏览器证据；研究证据不足不阻断咨询 |
| 站点阻拦或单站失败 | 登录或阻拦时跳过该站；单站命令失败保留实际结果 | 记录原因与已经取得的证据，继续其余可访问站点 | 不把失败当作截图或读取成功；不足目标数量时说明实际数量 |
| 搜索不可用或失败 | 说明没有取得当前网络证据，使用项目资料与已有知识 | 保留实际失败，按已有资料形成建议 | 不编造访问、参考来源或当前趋势；说明限制后继续提案前建议 |
| 独立建议 | 研究结束后、完整提案前引用公共分支 | 上下文与实际研究交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 综合真实一致与分歧，拒绝或不可用不伪造 |
| 提案选择 | 接受、单项调整、其他差异化、重提或 text-only | 首次完整提案给出三项具体字体及用途、间距基准单位与密度，并说明理由；调整时一次聚焦一个问题，更新后核对整体协调 | 首次提案已含这些具体选择及理由；非常规选择说明影响并遵从决定 |
| 预览 | 完整提案、三份 briefs、准确目录和图片列表确认后执行公共生成检查 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的已有 Generate and Inspect；后续 DESIGN_RUNTIME 复用本轮成功的能力检查 | 批准图进入设计值；不确定精确值另确认 |
| 生成后反套路自检 | 在首次 Board 发布或重新加载前逐张检查；用户明确点名或坚持的选择遵从已确认取舍 | 把本节检查项用于公共逐图检查；发现问题交既有失败与重生成分支，重新生成后再次实际读图；无问题才按检查成功继续，检查不可用沿公共跳过说明出口 | 不把文件存在或用户接受整体提案当检查通过；失败图不作为合格方案展示；跳过不宣称质量；字体不凭栅格图猜定 |
| HTML 预览 | 图片能力不可用且用户没有跳过预览时，写一页自包含 HTML 预览并在浏览器打开 | 写入临时文件 `${TMPDIR:-/tmp}/design-consultation-preview-<秒级时间戳>.html`，内容按 [Visual Preview](#consultation-visuals) 的预览页要求；默认浏览器打不开时告诉用户准确路径 | 页面含字体样张、配色与示例组件、2–3 个本产品页面、明暗切换并适配各宽度；预览不是图片批准，不产生 Approved Design Direction 或 Taste，之后进入完整文档确认 |
| 文本出口 | 使用完整提案进入文档确认 | 直接进入完整文档确认 | 文本内容也有最终明确决定 |
| 最终发布 | 完整展示具体设计内容并标默认值；根模式同时展示项目说明提醒，提供发布、单项修改或重新开始 | 按 [Design System Publication](#consultation-system) 补齐字体、配色与暗色、间距、布局、动效的具体要求，再引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；单项修改后完整重展，重新开始返回完整提案与适用视觉或文本路径，再作最终决定 | 视觉和文本路径均检查内容明细，不以章节或字段齐全代替具体值完整；设计文档与根模式的提醒使用同一次最终确认，只写选定目标；重新开始时已成功的图片和批准记录保留，同日在原路径再写时按公共规则覆盖，新方向重新批准 |
| 项目说明提醒 | 根文档发布回读后补充提醒；Plan 模式不写 | 现有 Read/Write 工具处理 CLAUDE.md 的 Design System 节，再完整读回 | 保留其他内容；相同提醒不重复；失败保留已发布设计文档，不宣布全部完成 |
| 交付 | 给准确目标和方向，只有页面图时推荐 HTML | 处理适用经验 | 推荐下一步，由用户决定是否运行 |

### Branch Paths

```text
长期决定 → 用户确认长期决定时立即记录，随后返回当前步骤
Plan output affects earlier reviews → 正式设计节点改变后说明影响，按手动链给适用建议
可选 Plan 背景 → 发现规范候选并严格读取；只用相关内容；无候选、全部不相关或全部不采用时继续根输出
明确 Plan 输入 → 严格读取准确路径；用户直接提供 Plan 默认 Plan 输出，仅作参考或上游只交背景时保持根输出
要求 Plan 输出但未指定路径 → 公共 choose；无 Plan 时提供准确目标或明确改用根输出，未决定则等待
Plan 背景或目标读取失败 → 报告准确错误并停止，不当作无背景
空项目 → 目的不清楚时推荐 /plan
已有系统 → 按现有系统调整、重提或取消
资料与特点 → 预填资料，一次询问缺项/研究，再确认特点
研究开关 → 同意才研究，逐站分析字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势与本产品适用性并向用户简要说明格局；无法确认的如实标明，不编造结论；跳过直接进入建议
浏览器不可用 → 只使用搜索结果，说明没有站点视觉证据，继续提案前建议
浏览器探测失败 → 报告 status 错误或无法解析，使用其他真实证据，不当作探测成功，继续提案前建议
站点阻拦或单站失败 → 说明原因，跳过阻拦站点或记录单站命令失败，保留已取得证据并继续其余可访问站点；说明实际数量
搜索不可用或失败 → 说明没有当前网络证据，使用项目资料与已有知识，说明限制后继续提案前建议
独立建议 → 研究结束后、完整提案前引用公共分支
提案选择 → 首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由 → 接受、单项调整、其他差异化、重提或 text-only
预览 → 完整提案、三份 briefs、准确目录和图片列表确认后执行公共生成检查，复用本轮成功的能力检查
生成后反套路自检 → Board 发布或重新加载前逐张检查；明确指定的选择遵从已确认取舍；有问题走公共失败与重生成后再检查，无问题继续；不可用按公共出口说明跳过，不宣称质量
HTML 预览 → 图片能力不可用且未跳过预览时，写自包含 HTML 预览并在浏览器打开，打不开时给出准确路径，随后进入完整文档确认
文本出口 → 使用完整提案进入文档确认
最终发布 → 视觉和文本路径均完整展示字体、配色与暗色、间距、布局、动效的具体要求并标默认值；根模式同时展示项目说明提醒 → 发布：最终确认后只写选定目标 / 单项修改：修改后完整重展并再确认 / 重新开始：返回完整提案与调整，走适用视觉或文本路径，再作最终文档决定；已成功的图片和批准记录保留，同日在原路径再写时覆盖，新方向重新批准
项目说明提醒 → 根文档发布回读后补充提醒；Plan 模式不写 → 写入或回读失败：报告实际错误，保留已发布 DESIGN.md，不宣布全部完成
交付 → 给准确目标和方向，只有页面图时推荐 HTML
```

<a id="consultation-workflow"></a>

## Intake, Research and Proposal

入口执行共享前言，引用 `PRIOR_DECISIONS`，同时载入即时决定记录规则。按 gstack `design-consultation/SKILL.md.tmpl` Phase 0 的顺序，先处理已有系统、项目资料、可选 Plan 背景和空项目建议，再执行图片能力检查与浏览器 status，最后在第一次产品问题之前读取经验。

按以下顺序执行：

1. 先按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支读取现有系统，消费其完整内容或缺失结果。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。随后读取项目 `CLAUDE.md`、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索沿用 CodeGraph 的现有取证入口。
2. 读取可选 Plan 背景并确定根输出或 Plan 输出，按下面三个条件处理。提案前不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。
   - 用户直接提供准确 Plan 时，通过 `bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "<exact-plan-path>"` 取得完整快照，默认采用该 Plan 输出并说明准确目标；用户明确说仅作参考时保持根输出。当前上游只交入准确背景路径时，同样严格读取并保持根输出，不因交接背景而获得写回授权。已有明确路径不重新搜索。
   - 没有明确 Plan 输入、也没有要求 Plan 输出时，沿用 `/plan` 的既有文件发现方式，按 [Formal Plan](plan-doc.md#formal-plan) 的项目目录和完整命名规则查找规范候选；对候选逐份调用现有 `read-published`，从完整快照判断是否与当前任务相关。这对应 gstack Phase 0 查找并读取 office-hours 资料（`design-consultation/SKILL.md.tmpl:80–89`）。只采用相关内容预填产品问题；不确定或相互矛盾的内容留给产品问题澄清，不自动合并冲突要求。没有候选、全部不相关或用户全部不采用时，直接根据当前项目资料与用户需求继续根输出。
   - 用户要求把提案写入 Plan、但尚未提供准确目标时，引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `choose` 模式，消费其实际返回的准确路径与完整快照。返回 `NO_PLAN` 时，说明尚无 Plan 输出目标，请用户提供准确 Plan 或明确改为根输出；未决定则等待，不擅自改成根输出。确定 Plan 输出后只保留这一份 `PLAN_FILE` 与 `PLAN_SNAPSHOT`，后续发布使用同一目标。

   背景发现、显式路径或候选的严格读取报错时，报告并停止，不把错误当作没有背景；公共选择中的失败与等待按其合同执行。候选发现只复用既有目录、命名和读取方式。采用的产品问题、用户、范围和设计节点均来自同一次完整快照；背景路径不自动成为 `PLAN_FILE` 写入目标，根模式不因此写 Plan。
3. 代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`（对应 gstack `design-consultation/SKILL.md.tmpl:91`），用户也可以直接继续。随后只执行 `DESIGN_SETUP` 中已有图片能力检查，并调用已有 `bun ${PARAX_ROOT}/bin/parax-browser.ts status`，保留 `available` 与 `reason` 供研究步骤使用（对应同文件 `:93–105`）。
4. 已有系统、项目资料、可选 Plan 背景和能力检查处理完成后、第一次产品问题之前，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 的 `PRIOR_LEARNINGS`。核实其与本轮任务和已读资料的关系，实际用于提案才报告应用；读取与失败边界直接按公共合同。调用位置对应 gstack `design-consultation/SKILL.md.tmpl:111`。
5. 在第一次产品问题中预填已经取得的产品用途、目标用户、领域及产品类型，同时询问是否进行领域研究，并明确告诉用户：随时可以直接在对话里讨论任何一项，这不是固定表单（gstack `design-consultation/SKILL.md.tmpl:125`）。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用已核实的 Learning，并在形成提案前通过 `taste show` 取得实际偏好及冲突，不重复询问资料里已经明确的信息。Taste 是既往选择的参考，不是不可变的设计约束；偏离时说明它与当前产品特点的关系。Taste 由 [Shotgun](design-shotgun-doc.md#shotgun-taste) 写入，本 Skill 只读。
6. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，进入可选独立建议。
7. 在这里展开 `DESIGN_OUTSIDE_VOICES`，宿主分支和可选检查规则引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；消费该步骤结果后，读取 `visual-and-publication` Section，形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由。首次完整提案给出三项具体字体建议，写明每项字体名称、用途和选择理由；颜色提供候选 hex；间距写出基准单位的具体值、疏密程度及理由。这些选择按 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:14–15` 在首次提案中一并交给用户。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用 gstack 提案分段中的设计知识与协调性检查（`design-consultation/sections/proposal-and-preview.md.tmpl` 的 Your Design Knowledge 与 Coherence Validation）：风格方向、装饰与布局、颜色、动效的几种做法，各用途推荐字体，字体黑名单，不作主字体的过度使用字体（Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk，用户点名时才用并说明代价），AI 套路清单，以及调整一项后检查整体是否仍然协调；这些用于形成提案，不以表格展示；反套路要求同时用于下述生成后的实际图片检查。同一项目再次提出相同的明暗主题、字体和风格组合时，须明确说明为何它仍适合本轮 brief；没有具体理由时应提供不同选择。
8. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，说明理由和各自给人的感受；颜色提供二至三套带 hex 值的 palette，说明配色理由；风格方向说明哪些方向适合本产品及原因；layout/spacing/motion 结合本产品类型说明具体取舍（gstack `design-consultation/sections/proposal-and-preview.md.tmpl` Phase 4）。决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
9. 视觉路径在完整提案、三份 briefs、准确目录和图片列表确认后，执行公共 Generate and Inspect；后续 `DESIGN_RUNTIME:consultation` 复用本轮已成功的能力检查，再进入三图 Board、反馈确认和批准；图片能力不可用且用户没有跳过预览时，按 [Visual Preview](#consultation-visuals) 写并打开 HTML 预览后进入完整文档确认；文本路径进入完整文档确认。最终按下文发布根 `DESIGN.md` 或选定 Plan；根模式随后写入已随最终文档一起确认的项目说明提醒。完成共享 Learning 处理并向用户交付准确路径、确认的方向和仍需注意的约束；本轮产出了页面级图片时建议 `/parax:design-html`（gstack `proposal-and-preview.md.tmpl` Phase 6 末尾）。

**可选研究的真实接线：**先用宿主 WebSearch 寻找五至十个同领域产品。访问页面时使用第 3 步取得的 `parax-browser.ts status` 的 `available` 与 `reason`。可用时选择三至五个相关网站，逐站使用同一个浏览器入口：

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

先向用户简要说明本轮看到的领域格局：同类产品集中采用哪些做法、整体给人什么感受、本产品可以在哪里突破，以及哪些地方稳妥沿用、哪些地方值得冒险（gstack `design-consultation/SKILL.md.tmpl:186–187`）。再将这三层判断及其证据限制交给提案前建议和完整提案，说明哪些沿用惯例、哪些形成有依据的差异化选择。只取得部分证据时说明哪些判断仍未确认；没有取得当前网络证据或用户跳过研究时，根据已读项目资料与已有知识提出建议，不声称完成了当前趋势研究。

**提案前的独立建议：**在产品上下文和可选研究结束后、完整提案前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Consultation 分支。输入为产品背景、确认特点、设计约束、Taste 与实际研究；选定 Plan 模式附准确路径与适用内容。

宿主分支、同意、调用参数、并发终态、展示与审计记录按公共合同。当前 Skill 只负责把实际一致建议和分歧转成具体提案选择，说明当前推荐与理由；不可用不伪造共识，公共写入失败不宣称完成。

<a id="consultation-visuals"></a>

## Visual Preview

确认完整提案与 briefs 并进入视觉预览后，本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-system-YYYYMMDD/`，`YYYYMMDD` 使用本地当天日期。将该目录、同一页面的原始、更大胆、更克制 A/B/C 方向和图片目标列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 consultation 分支；固定图片名与公共文件操作仍由动态合同负责，同轮反馈与重新生成沿用该目录。公共生成与检查在这些输入就绪后执行，复用此前已成功的能力检查。

生成、检查、展示、Board、反馈确认、批准及失败出口由动态合同执行。本入口在公共逐图检查中补充以下反套路要求，首次 Board 发布及每次重新生成后的 Board 重新加载前都适用：实际读取本轮每张图片，对照完整 brief 检查紫色渐变首屏、通用三列 SaaS 格、所有内容居中、Inter 正文字体、图库素材式画面、system-ui 字体、渐变主按钮、所有元素统一气泡圆角。这些检查项对应 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:143–148`；字体项结合已确认提案和可取得的字体依据核对，不凭栅格图片猜定精确字体。

用户明确点名或坚持的设计选择，说明取舍后遵从已确认决定，不借检查擅自改换方向；这沿用上游主模板 `:210、213` 及提案分段 `:92–97` 的用户选择规则。没有此类明确要求而出现上述问题时，将具体问题交给公共检查现有的 `pass:false` 与 `issues`，按既有失败分支处理并提出重新生成，不把失败图作为合格方案展示，也不缩减三图列表。重新生成后实际读取新图并再次检查，不因沿用原路径而复用旧检查结论。没有发现问题时按公共检查成功分支继续；检查不可用时沿用公共跳过说明与后续出口，不宣称本项检查或图片质量已经通过。

本 Skill 取得实际批准 PNG 与反馈后，将图片中能够确认的设计值和提案理由、产品上下文合并；不能从栅格图片确定的精确字体、色值或数值先向用户确认。文本路径使用完整提案。视觉过程中的 Taste 按公共合同中 Consultation 的只读边界处理。

入口图片能力检查结果为不可用、而用户没有选择跳过预览时，本入口写一页自包含 HTML 预览代替图片（gstack `design-consultation/sections/proposal-and-preview.md.tmpl:163–206`）。文件写入临时文件 `${TMPDIR:-/tmp}/design-consultation-preview-<秒级时间戳>.html`（gstack 同节 `:168`）。页面要求如下：

- 用 `<link>` 从 Google Fonts 或 Bunny Fonts 加载提案字体，整页使用提案配色，主标题用真实产品名。
- 字体样张：按标题、正文、按钮文字、数据表格行等用途展示每个候选字体，同一用途有多个候选时并排对比，示例内容贴合本产品。
- 配色：带 hex 和名称的色块；用该配色渲染主要、次要和幽灵按钮、卡片、表单输入，以及成功、警告、错误、信息提示；展示背景与文字的对比组合。
- 真实页面：按第一次产品问题确认的项目类型，用完整设计系统画 2–3 个页面，例如数据台或应用页、营销页、设置页、登录或引导页；使用产品名、贴合领域的真实内容和提案的间距、布局与圆角。
- 用 CSS 变量和按钮切换明暗模式；版式精致，适配各宽度；页面本身不出现上文反套路清单中的问题。

写好后用系统默认浏览器打开；打不开时告诉用户准确路径。预览不是图片批准，不产生 Approved Design Direction 或 Taste，之后进入完整文档确认。用户选择跳过预览时直接走文本出口。

完成公共视觉步骤或 HTML 预览后回到本合同的文档发布。

<a id="consultation-system"></a>

## Design System Publication

输出目标在资料阶段确定：根模式发布项目根 DESIGN.md；用户明确选择 Plan 输出时，只发布该 Plan 中的设计提案及适用批准方向，不同时写根文件。Plan 背景读取本身不授权 Plan 输出。

引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支；根文档和 Plan 提案的固定结构、语义输入字段、完整预览、批准方式、writer、保留规则、严格回读与失败处理都以该合同为准。

本 Skill 提供的语义正文必须包含以下具体设计内容；视觉和文本路径都适用，保留仍有效的已有内容：

- 产品背景：产品用途、目标用户、领域与同类产品、产品类型。
- 风格方向：具体风格、装饰程度、预期感受、差异化理由，以及本轮实际取得的参考网站。
- 字体：标题、正文、界面标签、数据/表格、代码的具体字体与选择理由；数据/表格字体的 `tabular-nums` 等宽数字要求；CDN URL 或自托管加载策略；各级具体 px/rem 值组成的字号阶梯。
- 颜色：配色方式，主色、辅色与中性色的 hex 值及用途，中性色的冷暖取向，成功/警告/错误/信息的语义色，以及暗色模式的表面重设和饱和度调整策略。
- 间距：基准单位、疏密程度和各级间距的具体数值，不只写“紧凑”或“宽松”。
- 布局：布局方式、各断点及其列数、最大内容宽度、不同层级圆角的具体值。
- 动效：动效方式和用途，进入/退出/移动使用的 easing 函数或曲线，以及以 ms 标明的微交互、短、中、长动效 duration；同时说明减少动效的处理。
- 已确认决定：本次决定及理由，保留仍有效的约束和已有决定历史。

这些明细对应 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:218–269`，进入公共接口现有的语义正文。具体值来自已确认选择、可核实的图片信息或明确展示的建议默认值，不把无法从图片确定的参数说成已经提取。最终确认展示全部决定并指出未明确确认的默认值；根模式还在同一次确认中展示下面的项目说明目标和准确改动，Plan 模式不提出该写入。最终决定保留发布、修改某一部分和重新开始三种选择，对应 gstack `design-consultation/sections/proposal-and-preview.md.tmpl:282–287`。选择发布后才调用公共发布流程；修改某一部分时沿公共规则修改并完整重展，再取得最终确认。选择重新开始时，不发布当前文档，返回既有完整提案与调整阶段，按重新确认的选择进入适用的视觉或文本路径，再展示完整文档并取得最终决定。重新开始时，已成功的图片和批准记录保留；之后同一天在原路径写入会按 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的规则覆盖原图，旧批准不证明旧图片仍在，也不当作新方向的批准；仍适用的已确认内容和成功步骤不重复执行。实际输出与用户确认内容不符时不得宣布完成。

### Project Design Reminder

根 `DESIGN.md` 成功发布并严格回读后，使用现有 Read/Write 文件工具把下面的固定说明写入项目根 `CLAUDE.md`；文件不存在时创建，存在时先完整读取并保留其他内容。已有 `## Design System` 节时保留其中仍有效的项目约束并补齐这四条说明；已有相同说明时不重复添加。拟改内容与原文有冲突时，在前面的同一次最终文档确认中说明准确差异，不在发布后擅自覆盖用户要求。

```markdown
## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.
```

固定英文说明按模板原样写入。写完完整回读，确认提醒存在且无关内容保留。写入或回读失败时报告实际错误，保留已发布的 `DESIGN.md`，不宣布本轮全部完成。Plan 输出只更新选定 Plan，不创建或修改根 `DESIGN.md` 和 `CLAUDE.md`，不写指向尚未发布根系统的提醒。

交付准确目标、适用的项目说明路径及最终方向。[PDR](plan-deisgn-review-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md)、[Review](design-review-doc.md) 各自按需求通过同一系统合同读取；Plan 提案不冒充已发布的根 DESIGN.md。

获准的 Plan 输出若改变流程、交互或验收约束，交接时说明对已有 CASE 和工程结论的实际影响，按 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow) 给适用建议。只改本入口获准的设计节点。

<a id="consultation-recovery"></a>

## Failures and Recovery

研究证据不足按本 Skill 的研究出口说明并继续，不伪造访问。设计输入、最终确认和发布受阻时保留已成功产物，说明实际停点。

公共图像、反套路检查与批准失败直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；文档失败引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；提问、上下文和结束引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。新一轮重新运行入口与公共工具内部的未完成步骤处理分开，不重复已经确认成功的写入。

<a id="consultation-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-consultation/SKILL.md.tmpl`，Section 为 intake-and-system、visual-and-publication。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

<a id="consultation-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests。

本 Skill 验证自己的接线与业务：入口先处理已有系统，再读资料与 Plan 背景、给出空项目建议，之后才执行公共图片能力检查与浏览器 status；完整提案、三份 briefs、准确目录和图片列表确认后再生成检查，后续组合复用成功结果；图片能力检查与浏览器 status 分别取得真实结果；视觉目录与原标签图片列表交给公共工具；重复提案保留说明具体理由的例外；能力检查之后、产品问题之前的 Learning 读取；无候选、全部不相关或全部不采用时的根输出；显式 Plan 输出、仅作参考与上游只交背景的区别；Plan 输出未指定目标时的 choose 与无目标等待；背景发现或严格读取失败不当缺席；空项目目的不清时建议 /plan，用户可直接继续；已有系统调整/重提/取消；预填产品资料与研究选择；提案前只读 Taste；真实研究及浏览器不可用、探测失败、站点阻拦或单站失败、搜索不可用或失败的实际出口，逐站字体、配色、布局、间距密度、风格方向分析及未确认项进入研究依据；领域惯例、新兴趋势及本产品适用性三层判断向用户简要说明并进入建议和提案，缺少证据不编造趋势或反常规发现；提案前建议的输入及消费；首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由，用户直接接受时也在生成前确认；单项调整后整体协调；生成后逐图反套路检查在 Board 发布或重新加载前完成、明确指定的设计选择保留、失败结果进入公共重生成并重新读图检查、检查不可用不伪称通过、字体判断不靠栅格图猜测；实际批准图进入设计值；图片能力不可用且未跳过预览时写入并打开自包含 HTML 预览，内容含字体样张、配色与组件、2–3 个本产品页面和明暗切换，打不开时给出准确路径，预览不产生批准或 Taste；视觉和文本路径均将完整设计明细写入既有语义正文，包括等宽数字、字体加载/字号、配色/暗色、间距单位/密度/阶梯、断点列数/宽度/圆角和动效easing/duration；具体值进入完整预览、最终确认和选定目标发布，不以reader结构通过代替内容核对；最终发布、单项修改与重新开始分别执行，重新开始返回既有提案及适用视觉或文本路径后再确认，已成功产物保留、同日写入覆盖原路径、新方向重新批准；根模式的项目说明提醒、既有内容保留和回读，写入或回读失败保留已发布设计文档且不宣布全部完成；Plan 模式不改项目说明，设计节点影响已有行为、交互或验收时只说明实际影响并给适用手动建议。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Consultation product intake | `design-consultation/SKILL.md.tmpl:61–97、111–140`：项目资料、已有产品文档、预填问题、产品特点、Taste | [Intake, Research and Proposal](#consultation-workflow) | 产品语义由 ParaX 根资料与本项目规范候选或明确 Plan 路径的严格快照承接；候选只是可选背景，无适用背景仍独立根输出；只有要求 Plan 输出时才选择写入目标；按 Phase 0 顺序先确认已有系统，再读资料与背景、给出空项目建议、检查浏览器与图片能力，然后读取经验并问产品问题 |
| Optional domain research | `design-consultation/SKILL.md.tmpl:150–194`：5–10 产品、3–5 站点、screenshot/snapshot、逐站五项设计分析、阻拦与能力退化、分层综合 | [Intake, Research and Proposal](#consultation-workflow) | 复用 WebSearch 与 ParaX Browser，截图落在已有受管 browser 目录；按 `:171` 逐站分析字体、配色、布局、间距密度和风格方向，再按 `:179–184` 综合领域惯例、新兴趋势和本产品适用性，按 `:186–187` 向用户简要说明格局，并将依据与判断交给建议和提案；未确认项如实标明，不编造趋势或反常规发现 |
| Consultation proposal and drill-downs | `design-consultation/sections/proposal-and-preview.md.tmpl:1–34、74–78、90–110、114–152`：完整选择、差异化理由、单项调整与默认预览 | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 首次提案按 `:14–15` 给出三项具体字体及用途、间距基准单位与密度及其理由；其余选择以自然语言说明，沿用相同设计选择须明确说明依据；预览前确认完整 briefs，并按上游 `:122–127` 由入口准备 design-system 日期目录；图片能力不可用且未跳过预览时，按 `:163–206` 写临时的自包含 HTML 预览并打开；用户跳过预览时走文本出口 |
| Generated-image self-check | `design-consultation/sections/proposal-and-preview.md.tmpl:143–148`：逐图拒绝套路结果并重新生成；主模板 `:210、213` 和提案分段 `:92–97`：遵从用户明确选择 | [Visual Preview](#consultation-visuals) | 保留具体检查项与生成后、展示前的时机；失败复用公共逐图结果和重生成；检查不可用仍按 ParaX 公共合同说明跳过，不把它冒充质量通过 |
| Consultation independent advice | `design-consultation/SKILL.md.tmpl:198–201`；`scripts/resolvers/design.ts:541–555、613–639、674–725`：提案前执行、medium、建议综合、普通日志 | [Intake, Research and Proposal](#consultation-workflow) | 按父 Skill 分派时机和输入；根模式使用无 Plan 的普通审计记录，选定 Plan 时绑定，复用同一字段解析与写读链 |
| Consultation design-system consumption | `design-consultation/sections/proposal-and-preview.md.tmpl:154–161、210–270、282–287`：批准图片设计值、提案理由、固定 DESIGN.md 章节、Plan 与根输出、最终发布/修改/重新开始 | [Visual Preview](#consultation-visuals)、[Design System Publication](#consultation-system) | 批准 PNG 真正进入设计值，不只保存批准 JSON；完整文档逐项包含上游 `:218–269` 的产品、风格、字体、配色/暗色、间距、布局、动效和决定内容，具体值进入既有语义正文；最终保留发布、修改和重新开始，重新开始返回既有完整提案及适用视觉或文本流程，最终确认后写选定目标，复用 ParaX 结构化 writer 与严格回读 |
| Consultation preview, knowledge and Taste | `design-consultation/SKILL.md.tmpl:138–146` 读取 Taste；`scripts/resolvers/design.ts:912–1026` 的共享视觉循环只保存批准；`design-shotgun/SKILL.md.tmpl:172–174` 才写 Taste | [Intake, Research and Proposal](#consultation-workflow)、[Visual Preview](#consultation-visuals) | 同一页面原样、更大胆、更克制；保留设计知识和默认值确认；Consultation 只读 Taste |
| Consultation CLAUDE.md pointer | `design-consultation/sections/proposal-and-preview.md.tmpl:272–287`：最终确认包含 DESIGN.md 和 CLAUDE.md，写入固定 Design System 提醒 | Project Design Reminder | 保留同一次确认和项目提醒，用现有文件工具完成；按 ParaX 已定输出目标，只在根模式发布后写提醒，Plan 模式不改项目文件（既定 ParaX 业务） |


### Template and Command Mapping

ParaX 使用 tier 2，上游使用 tier 3；前言和生成器各按自己的独立合同执行。主模板只决定何时读取两个 Section，intake-and-system 对应上游 Phase 0–2，visual-and-publication 对应 proposal-and-preview 的 Phase 3–6；完整提案仍在研究和独立建议之后。

| Upstream Entry | Consultation Entry | Ownership and Timing |
|---|---|---|
| `PREAMBLE` | 同名占位 | 公共入口 |
| `SLUG_EVAL` | 前言项目身份 | 项目路径统一使用前言给出的 slug |
| `BROWSE_SETUP` | 既有 `parax-browser.ts status` | 已有系统、资料与背景处理及空项目建议之后取得浏览器能力结果，供可选研究使用 |
| `DESIGN_SETUP` | 同名占位 | 与浏览器检查同一阶段只执行既有图片能力检查；完整提案和视觉输入确认后执行已有 Generate and Inspect |
| `LEARNINGS_SEARCH`、`LEARNINGS_LOG` | `PRIOR_LEARNINGS`、`CAPTURE_LEARNINGS` | 能力检查之后、产品问题前读取；发布后处理可复用经验 |
| `SECTION_INDEX:design-consultation` | 同名占位 | 两个本地 Section 的读取索引 |
| Phase 0–2 正文 | `SECTION:intake-and-system` | 现有系统、资料与背景、特点、Taste 与可选研究；先逐站分析字体、配色、布局、间距密度和风格方向，再做三层综合并向用户说明格局，均在提案前建议之前 |
| `TASTE_PROFILE` | `parax-design.ts taste show` | 提案前读取已有偏好 |
| `DESIGN_OUTSIDE_VOICES` | 同名占位 | 产品资料与研究之后、完整提案之前 |
| `SECTION:proposal-and-preview` | `SECTION:visual-and-publication` | 首次提案含三项具体字体及用途、间距基准单位与密度及其理由；随后调整、预览和最终发布 |
| `DESIGN_SHOTGUN_LOOP` | `DESIGN_RUNTIME:consultation` | 传入已确认的完整提案、三图 briefs、准确目录和图片列表，执行既有视觉流程并复用本轮已成功的能力检查 |
| Phase 5 生成后自检正文 | Visual Preview 中的逐图反套路要求 | 首次 Board 发布或重新生成后的重新加载前；在既有公共检查中应用，失败沿公共流程处理 |
| Phase 5 Path B HTML 预览页 | Visual Preview 中的 HTML 预览要求 | 图片能力不可用且未跳过预览时，写临时文件 `${TMPDIR:-/tmp}/design-consultation-preview-<秒级时间戳>.html` 并打开，随后进入完整文档确认 |
| 直接写 DESIGN.md 或 Plan 设计节点 | `DESIGN_SYSTEM_POLICY:consultation` | 将完整具体设计内容交给既有语义输入；完整文档确认后，只发布选定目标 |
| Phase 6 写入 `CLAUDE.md` Design System 提醒 | 同一固定说明与现有 Read/Write 工具 | 根文档发布回读后执行；与设计文档同一次最终确认 |
| office-hours 产物读取 | 既有规范 Plan 文件发现与 `parax-plan.ts read-published` | 只作可选背景；无适用背景继续根输出 |
| 已明确的 Plan 输出要求 | `PLAN_SELECTION_POLICY:choose` 或准确路径的 `read-published` | 取得实际写入目标；NO_PLAN 交本入口明确选择，未决定则等待 |
| 前言的 Cross-session decisions | `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；长期决定确认时立即记录 |

资料读取仍使用项目文件和正式 Plan 快照；已有系统的 `system check`、最终 `system write` 和 Plan 节点写入引用 Design System Policy。上游 `$B goto/screenshot/snapshot` 对应本合同的 `parax-browser.ts` 三条研究命令；上游 `$D variants/check/compare/iterate/extract` 的图片操作由 Design Runtime 和本 Skill 的实际批准图读取承接，不把看过批准 JSON 当作看过图片。上游按 plan mode 决定写入 Plan 还是 DESIGN.md（`design-consultation/sections/proposal-and-preview.md.tmpl:159–161、214–216`），本合同按本轮明确选择的输出目标发布。
