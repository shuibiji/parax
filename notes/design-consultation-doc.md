# Design Consultation Contract

本合同只定义 `/parax:design-consultation` 的产品资料、可选研究、提案前建议、完整提案与调整、视觉预览及最终文档发布。项目文件输出可以独立完成。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、项目设计规范、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan) | /design-consultation | 规范候选或明确路径；`read-published` 的完整快照及其中适用的 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 只采用适用背景；无候选、全部不相关或全部不采用时继续项目文件输出；背景读取不自动授权 Plan 输出 |
| [/design-shotgun](design-shotgun-doc.md#shotgun-taste) | /design-consultation | 项目库 `taste`；`taste show` | 形成提案前只读 |
| [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的既有批准 | /design-consultation | 项目库 `approval`；`approval list` | 偏好记录为空时，读取确认反馈作为提案背景；需要视觉信息时实际读取准确获批 PNG |
| /design-consultation | [PDR](plan-deisgn-review-doc.md#pdr-04)、[Shotgun](design-shotgun-doc.md#shotgun-workflow)、[HTML](design-html-doc.md#html-3-1)、[Review](design-review-doc.md#review-3-1) | 项目最上层的 DESIGN.md；`system check` 返回全文与固定节点 | 只有项目文件模式最终确认后发布；后续按各自时机消费，不把 Plan 内提案当项目设计规范 |
| /design-consultation | [PDR 系统审计与 brief](plan-deisgn-review-doc.md#pdr-04)、[HTML 生成](design-html-doc.md#html-3-1)、[Review 页面审查](design-review-doc.md#review-3-1)、[Implement 实施](implement-doc.md#contract-relations) | Proposed DESIGN.md 与 Approved Design Direction；各入口选定该 Plan 后，从同一次 `read-published` 快照读取适用设计约束 | 只更新所选 Plan 的提案；最终提案采用有效图片批准才更新方向，文本或 HTML 路径保留原方向（含 `null`） |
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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | consultation、确认后的提案 brief、准确设计目录与三图列表 | 已有系统、资料与背景处理及空项目建议之后只查图片能力、三家宿主的可选独立建议、输入确认后一次进入组合完成生成、逐图检查、Board 和批准；检查时应用本入口反套路要求 | 真实建议、逐图检查结果、批准 PNG 与反馈 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consultation；root 或明确 Plan 目标 | 资料读取、最终文档发布 | 已选目标的完整内容和严格回读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | choose；用户要求 Plan 输出但尚无准确路径 | 确定 Plan 输出目标时 | 准确 Plan 和完整快照；无 Plan 时由用户提供目标或明确改用项目文件输出 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 产品提案适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前任务与已读资料 | 已有系统、项目资料、Plan 背景与能力检查之后；产品问题前 | 经核实用于本轮提案的经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 本轮适用的长期决定 | 入口载入一次即时规则，贯穿后续业务 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-consultation | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="consultation-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮长期决定的适用范围、即时处理与失败出口均按公共合同执行，随后继续原业务步骤；新经验在结束前按 Capture Learnings 保存。

```text
At any stage: applicable durable decision → public capture immediately → resume that stage
Entry → Prior Decisions / immediate decision rule
  → existing system: cancel → end consultation; adjust / repropose → continue
  → root system read error: report; pause only judgments and writes that depend on it
  → project context
  → Plan background and output target
       exact input → strict read → reference only or upstream background: root / explicitly supplied Plan: Plan output
       explicitly independent input → use the stated source; no automatic Plan discovery
       an adopted primary Plan plus supplementary material → keep existing Plan constraints
       optional background → parax-plan.ts list → read-published for each PLAN_CANDIDATE → relevant context only
         no candidates / none relevant / none adopted → continue root output
       requested Plan output without an exact path → finish authorized source gathering independent of the target, including the preference lookup below → public choose
         exact target → Plan output
         no Plan → ask for an exact target or explicit root output; wait if undecided
       discovery or strict read fails → report error; skip optional material or pause only work requiring the selected Plan
       adopted mockup row → keep the original CASE key; match screen, direction and notes; read the resolved PNG at the same row index before using visual evidence
  → empty project and unclear purpose → suggest /plan; the user may run it first or continue
  → existing public image capability check only / browser status
  → Prior Learnings → product details (prefill the name; ask for it here if missing) and memorable feature
  → preference background: reuse the earlier lookup result; follow the branches below only if the lookup has not yet run
      taste show → sessions present → actual preferences
      empty sessions → approval list → confirmed feedback
        no design directory or approvals → use current project context and request
        visual evidence needed → read the exact approved PNG
      optional source fails → report the error, retain usable evidence and continue; only an empty session list triggers the approval fallback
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
      limited research evidence → explain limits; retain usable findings
  → All hosts: offer optional independent suggestions
  → complete proposal (three named fonts with uses / spacing base unit and density / reasons)
    → accept / focused adjustment (font choices: offer the HTML preview page, then return to the font decision) / other differences / repropose / text-only
  → visual: confirmed full proposal / three briefs for the named product with its page type and specific content / same-day directory / image list → one DESIGN_RUNTIME:consultation: generate and inspect with entry anti-pattern checks (reuse successful capability check)
       explicitly requested choices → respect confirmed tradeoffs; inspect other requirements
       issue found → public failed-inspection handling → regeneration → inspect actual images again
       ready to compare → public Board and inline preview of the three images before first feedback → feedback / approval
         more iteration requested → reuse chosen direction and feedback in the existing loop; approve the revised direction
         done → use verified values; mark remaining suggested defaults in the final preview
       inspection unavailable → mark the skipped check, keep the image for the same three-image preview; do not claim image quality
    or image capability unavailable and preview not skipped → self-contained HTML preview page as a temporary file → open in the default browser or give the exact path → full proposal → confirmed design values
    or text exit → full proposal → confirmed design values
  → final full document decision (concrete typography / color and dark mode / spacing / layout / motion values)
      decline publication → no document write
      publish → when permitted, publish/read the selected root document or Plan proposal (include path, feedback, values and constraints only for a valid image approval adopted by the final proposal; otherwise preserve the original Plan direction)
      change part → revise / show complete document → final full document decision
      start over → existing complete proposal and adjustments → applicable visual or text path → final full document decision
        reuse the same day's directory; approve the new visual direction, or take the text / HTML path without carrying over the abandoned approval
  → host prohibits a required write → retain the choice and pending step; continue independent work
      actual exit with write permission → resume at the first unfinished step, using the original target and writer
  → verified root output: Design System reminder in CLAUDE.md (Claude) or AGENTS.md (Codex and AGY)
      write or readback failure → retain published DESIGN.md / report actual error and unfinished reminder; do not claim full completion
    Plan output: no project-file write
      affects existing behavior, interaction or acceptance → explain CASE / engineering impact and give applicable manual suggestions
  → same-round recovery: keep successful steps; if a write result is unclear, read the exact target before continuing
  → learning → actual document and reminder status, exact approved PNG adopted by the final proposal, if any; recommend design-html after publication when screen mockups or page layouts were produced
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 适用长期决定按公共规则即时处理，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 适用范围和失败处理沿公共规则，无 Plan 也可记录 |
| Plan output affects earlier reviews | 正式设计节点改变后说明对已有行为用例和工程结论的影响 | 按手动链给适用建议 | 只说明影响，Case 与工程评审由用户按建议运行 |
| 可选 Plan 背景 | 已明确独立输入时不主动查找；给已采用的主要 Plan 补充资料时沿用该 Plan 的约束；其余无候选、全部不相关或全部不采用时继续项目文件输出 | 用 `parax-plan.ts list` 列出 [Formal Plan](plan-doc.md#formal-plan) 候选，对每个 `PLAN_CANDIDATE` 引用执行 `read-published`；相关资料预填产品问题，未确认冲突留待澄清 | 不把时间、分支或文件名当相关性证明，不把背景变成输出目标 |
| 明确 Plan 输入 | 用户直接提供 Plan 默认采用 Plan 输出；明确仅作参考或上游只交背景时保持项目文件输出 | 用准确路径 `read-published`，消费同一次完整快照，不再自动搜索 | 说明实际输出目标；参考输入不授权写 Plan |
| 要求 Plan 输出但未指定路径 | 先完成已获准且不依赖目标的取材，再选择准确目标 | 引用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的 choose 模式；成功后保留同一准确 Plan 和快照 | 无 Plan 时请用户提供准确目标或明确改用项目文件输出，提问后等待；不重读取过的资料 |
| Plan 背景或目标读取失败 | 报原错；可选材料略过，必需 Plan 只停依赖项 | 枚举失败弃用部分引用，枚举成功后逐份保留可读候选；已选目标不换 | 继续独立咨询，不把错误报为查无候选 |
| 采用 Plan 中的页面参考 | 按 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 读同一快照的适用行 | 按[资料读取规则](#consultation-workflow)保留原键，读取同一行解析出的 PNG，结合方向和备注判断 | 读图失败只停依赖画面的判断；不改四列表，不形成本轮批准 |
| 空项目 | 目的不清楚时推荐 /plan | 先读已有项目资料，不重复问已知信息 | 产品背景来自实际资料；用户可先运行 /plan 或直接继续 |
| 已有系统 | 按现有系统调整、重提或取消 | 完整读取，保留原文件与有效决定至最终发布 | 根规范读取失败报原错，只停依赖它的判断与写入；选择取消就结束咨询，保留原文件 |
| 资料与特点 | 预填资料（含产品名），在原有问题里补缺项并询问研究意愿，再确认特点 | 已有明确答复直接使用 | 回答进入差异化理由 |
| 已有偏好 | 先读 Taste；无会话时读当前项目批准；没有批准则用当前资料继续 | 调用 `taste show`，按需调用 `approval list`；需要视觉信息时实际读准确 PNG | 查看、发现或读取失败报告原错，跳过受影响的偏好资料；只作背景，不形成本轮批准或写入偏好 |
| 研究开关 | 同意才研究；跳过研究时沿用已有资料 | 使用已取得的 browser status；逐站分析实际字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势及其对本产品的适用性，向用户简要说明格局后用于完整提案和可选建议 | 每项观察有实际依据，无法确认的如实标明；三层分析不止罗列竞品，不编造趋势或领域假设被推翻的结论 |
| 浏览器不可用 | 只使用实际搜索结果 | 消费已取得 status 的不可用结果，不执行站点浏览与截图 | 说明证据限制，不声称已访问或看过截图，继续按宿主流程形成提案 |
| 浏览器探测失败 | 报告探测失败，使用已取得的其他证据 | status 报错或返回无法解析时不当作可用 | 保留真实错误，不伪造浏览器证据；研究证据不足不阻断咨询 |
| 站点阻拦或单站失败 | 登录或阻拦时跳过该站；单站命令失败保留实际结果 | 记录原因与已经取得的证据，继续其余可访问站点 | 不把失败当作截图或读取成功；不足目标数量时说明实际数量 |
| 搜索不可用或失败 | 说明没有取得当前网络证据，使用项目资料与已有知识 | 保留实际失败，按已有资料形成建议 | 不编造访问、参考来源或当前趋势；说明限制后继续按宿主流程形成提案 |
| 独立建议 | 三家宿主在可选研究后按公共合同征求独立建议，用户拒绝则直接进入完整提案 | 上下文与实际研究交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 综合真实一致与分歧，拒绝或不可用不伪造 |
| 提案选择 | 接受、单项调整、其他差异化、重提或 text-only | 首次完整提案给出三项具体字体及用途、间距基准单位与密度，并说明理由；调整时一次聚焦一个问题，字体候选可结合预览样张选择，更新后核对整体协调 | 首次提案已含这些具体选择及理由；非常规选择说明影响并遵从决定 |
| 预览 | 三个方向沿用同一产品名、实际页面类型和具体内容；确认完整提案、briefs、当日目录和图片列表后执行公共生成检查 | 进入一次 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 `DESIGN_RUNTIME:consultation`，复用本轮成功的能力检查，由该组合完成生成、检查、Board 和批准 | 选图后仍要调整就带着反馈回到同一循环，批准新方向后再采用；未核实的建议值标为默认值，随整稿确认 |
| 生成后反套路自检 | 在首次 Board 发布或重新加载前逐张检查；用户明确点名或坚持的选择遵从已确认取舍 | 把本节检查项用于公共逐图检查；发现问题交既有失败与重生成分支，重新生成后再次实际读图；三张都可供比较时，在首次收集 Board 反馈前内联展示实际三图；检查不可用的图注明跳过 | 不把文件存在或用户接受整体提案当检查通过；失败图不作为合格方案展示；跳过不宣称质量；字体不凭栅格图猜定 |
| HTML 预览 | 图片能力不可用且未跳过时，用自包含 HTML 替代图片；字体调整选择看样张时复用该页 | 写入临时文件 `${TMPDIR:-/tmp}/design-consultation-preview-<秒级时间戳>.html`，内容按 [Visual Preview](#consultation-visuals) 的预览页要求；默认浏览器打不开时告诉用户准确路径 | 页面含字体样张、配色与示例组件、二至三个本产品页面、明暗切换并适配各宽度；预览不产生图片批准或 Taste；字体比较返回该项选择，替代图片才进入完整文档确认 |
| 文本出口 | 使用完整提案进入文档确认 | 直接进入完整文档确认 | 文本内容也有最终明确决定 |
| 最终发布 | 完整展示具体设计内容并标默认值；项目文件模式同时展示项目说明提醒，提供发布、单项修改或重新开始 | 按 [Design System Publication](#consultation-system) 补齐字体、配色与暗色、间距、布局、动效的具体要求，再引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；单项修改后完整重展，重新开始返回完整提案与适用视觉或文本路径，再作最终决定 | 视觉和文本路径均检查内容明细，不以章节或字段齐全代替具体值完整；设计文档与项目文件模式的提醒使用同一次最终确认，拒绝发布不写；获准后只写选定目标；重新出图沿用当日目录，新方向重新批准；发布只采用最终提案的有效批准，改走文本或 HTML 的 Plan 保留原方向；图片处理引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) |
| 项目说明提醒 | 项目设计文档发布回读后补充提醒；Plan 输出模式不写 | 按[项目说明提醒](#project-design-reminder)在 Claude 的 `CLAUDE.md` 或 Codex 和 AGY 的 `AGENTS.md` 写 Design System 节，再完整读回同一文件 | 保留其他内容；相同提醒不重复；失败保留已发布设计文档，不宣布全部完成 |
| 宿主限制写入 | 已选目标不变；在当前权限内继续独立步骤 | 按[宿主与恢复](#consultation-recovery)保留首个受限动作，实际退出并可写后接着执行 | 待写不报已保存，不以受限写入阻塞退出 |
| 同轮接续 | 保留成功结果和原确认，只续首个未完成步骤 | 结果未明先读准确目标，只有读回未完成就只读回 | 提醒未完成不重写已发布的 DESIGN.md |
| 交付 | 给准确目标、方向和最终提案采用的获批 PNG 路径（如有），发布后有页面级方案图或实际页面布局时推荐 HTML | 处理适用经验 | 推荐下一步，由用户决定是否运行 |

### Branch Paths

```text
长期决定 → 适用长期决定按公共规则即时处理，随后返回当前步骤
Plan output affects earlier reviews → 正式设计节点改变后说明影响，按手动链给适用建议
可选 Plan 背景 → 已明确独立来源时不查找；仅补充资料时保留主要 Plan；其余用 list 取得 PLAN_CANDIDATE，逐份 read-published；只用相关内容；无候选、全部不相关或全部不采用时继续项目文件输出
明确 Plan 输入 → 严格读取准确路径；用户直接提供 Plan 默认 Plan 输出，仅作参考或上游只交背景时保持项目文件输出
要求 Plan 输出但未指定路径 → 先完成不依赖目标且已获准的取材，再走公共 choose；无 Plan 时提供准确目标或明确改用项目文件输出，未决定则等待
Plan 背景或目标读取失败 → 报原错，略过坏的可选资料；必需 Plan 保留准确目标，只停依赖项
采用 Plan 中的页面参考 → 保留原键，按页面使用方向和备注；读取原行对应的本地 PNG 后再判断画面
空项目 → 目的不清楚时推荐 /plan
已有系统 → 调整或重提继续，取消即结束咨询
资料与特点 → 预填资料（含产品名），在原有问题里补缺项并询问研究意愿，再确认特点
已有偏好 → taste show / 无会话：approval list，以确认反馈作背景，需要视觉信息时读准确 PNG / 没有设计目录或批准：使用当前资料和需求继续；查看、发现或读取失败：报告原错，保留可用的偏好资料继续咨询
研究开关 → 同意才研究，逐站分析字体、配色、布局、间距密度和风格方向，再综合领域惯例、新兴趋势与本产品适用性并向用户简要说明格局；无法确认的如实标明，不编造结论；跳过研究时沿用已有资料
浏览器不可用 → 只使用搜索结果，说明没有站点视觉证据，继续按宿主流程形成提案
浏览器探测失败 → 报告 status 错误或无法解析，使用其他真实证据，不当作探测成功，继续按宿主流程形成提案
站点阻拦或单站失败 → 说明原因，跳过阻拦站点或记录单站命令失败，保留已取得证据并继续其余可访问站点；说明实际数量
搜索不可用或失败 → 说明没有当前网络证据，使用项目资料与已有知识，说明限制后继续按宿主流程形成提案
独立建议 → 三家宿主在可选研究后按公共合同征求独立建议，用户拒绝则直接进入完整提案
提案选择 → 首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由 → 接受、单项调整（字体可看预览）、其他差异化、重提或 text-only
预览 → 确认完整提案、含产品名与实际页面类型和具体内容的三份 briefs、当日目录和图片列表后进入一次公共组合，复用能力检查并完成生成、检查、Board 和批准；选图后要求迭代就沿原循环修改并重新批准
生成后反套路自检 → Board 发布或重新加载前逐张检查；明确指定的选择遵从已确认取舍；有问题走公共失败与重生成后再检查，实际三图可供比较时，在首次收集 Board 反馈前向用户内联展示；不可用按公共出口说明跳过，不宣称质量
HTML 预览 → 打开自包含预览页，打不开时给准确路径；字体比较返回字体选择，图片不可用且未跳过时的替代预览进入完整文档确认
文本出口 → 使用完整提案进入文档确认
最终发布 → 视觉和文本路径均完整展示字体、配色与暗色、间距、布局、动效的具体要求并标默认值；项目文件模式同时展示项目说明提醒 → 拒绝发布：不写 / 发布：最终确认且宿主允许后只写选定目标 / 单项修改：修改后完整重展并再确认 / 重新开始：返回完整提案与调整，走适用视觉或文本路径，再作最终文档决定；重新出图沿用当日目录并重新批准新方向；只消费最终提案采用的批准，改走文本或 HTML 不带入前一稿的批准；图片处理按 Design Runtime
项目说明提醒 → 项目设计文档发布回读后在 Claude 的 CLAUDE.md 或 Codex 和 AGY 的 AGENTS.md 补充提醒；Plan 输出模式不写 → 写入或回读失败：报告实际错误，保留已发布 DESIGN.md，不宣布全部完成
宿主限制写入 → 标明待办的准确动作，完成不受影响的步骤；实际退出且可写后沿原接口继续
同轮接续 → 结果未明先读；从第一项未完成的步骤继续，已完成的批准、发布或写提醒不重放
交付 → 给准确目标、方向和最终提案采用的获批 PNG 路径（如有），发布后有页面级方案图或实际页面布局时推荐 HTML
```

<a id="consultation-workflow"></a>

## Intake, Research and Proposal

入口执行共享前言，引用 `PRIOR_DECISIONS`，同时载入即时决定记录规则。先处理已有系统、项目资料、可选 Plan 背景和空项目建议，再执行图片能力检查与浏览器 status，最后在第一次产品问题之前读取经验。

按以下顺序执行：

1. 先按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支读取现有系统，消费其完整内容或缺失结果。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消。取消即结束咨询，不进入后续资料、提案或写入；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。根规范读错时报告原错，保留原文件，暂停依赖它的判断与写入，继续独立取材。随后读取当前宿主的项目说明（Claude 的 `CLAUDE.md`、Codex 和 AGY 的 `AGENTS.md`）、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索使用现有仓库搜索工具，按需读取准确源码。
2. 读取可选 Plan 背景并确定项目文件输出或 Plan 输出，按下面三个条件处理。提案前不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。
   - 用户直接提供准确 Plan 时，通过 `bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "<exact-plan-ref>"` 取得完整快照，默认采用该 Plan 输出并说明准确目标；用户明确说仅作参考时保持项目文件输出。当前上游只交入准确背景路径时，同样严格读取并保持项目文件输出，不因交接背景而获得写回授权。已有明确路径不重新搜索。
   - 已有主要 Plan 时，补充图片或其他背景不改变它的约束，除非用户明确更换需求来源。用户已明确按直接需求或准确非 Plan 来源独立完成时，直接采用该来源，不自动查找历史 Plan。其余没有明确 Plan 输入、也没有要求 Plan 输出时，运行 `bun "${PARAX_ROOT}/bin/parax-plan.ts" list`，对返回的每个 `PLAN_CANDIDATE` 引用逐份调用 `read-published`，从完整快照的实际问题和目标判断是否与当前任务相关。只采用相关内容预填产品问题；不确定或相互矛盾的内容留给产品问题澄清，不自动合并冲突要求。返回 `NO_PLAN`、全部不相关或用户全部不采用时，直接根据当前项目资料与用户需求继续项目文件输出。
   - 用户要求把提案写入 Plan、但尚未提供准确目标时，先完成已获准且不依赖目标的取材，包括项目资料、用户已给的背景和下述可独立读取的偏好资料；采用已有结果，不重复读取。再引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `choose` 模式，消费其实际返回的准确路径与完整快照。返回 `NO_PLAN` 时，说明尚无 Plan 输出目标，请用户提供准确 Plan 或明确改为项目文件输出；未决定则等待，不擅自改成项目文件输出。确定 Plan 输出后只保留这一份 `PLAN_FILE` 与 `PLAN_SNAPSHOT`，后续发布使用同一目标。

   发现或读取报错时按 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#branches) 报告实际来源和原因。枚举失败弃用部分引用；枚举成功才逐份读取，略过读坏的可选材料，使用其余可用资料继续。必需 Plan 读取失败时保留既定需求和目标，只停依赖这份 Plan 的步骤。

   采用的产品问题、用户、范围和设计节点均取自同一次完整快照；背景路径不自动成为输出目标。采用 `approvedMockups` 时，保留每行 `path` 原键供 CASE 关联。用该快照所属 Plan 的 `slug` 调用 `lib/services/plan.ts` 的 `mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))`，按原行顺序一次解析本地路径。按 `screen` 匹配页面，沿用该行 `direction`、`notes` 的约束；引用画面前打开返回列表中同一行的 PNG。图读失败报告原错，只暂停依赖画面的判断，文字约束仍保留。空列表照常咨询，不更新四列表或重新批准旧图。
3. 代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`，用户也可以直接继续。随后只执行 `DESIGN_CAPABILITY` 中已有图片能力检查，并调用已有 `bun "${PARAX_ROOT}/bin/parax-browser.ts" status`，保留 `available` 与 `reason` 供研究步骤使用。
4. 已有系统、项目资料、可选 Plan 背景和能力检查处理完成后、第一次产品问题之前，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 的 `PRIOR_LEARNINGS`。核实其与本轮任务和已读资料的关系，实际用于提案才报告应用；读取与失败边界直接按公共合同。
5. 在第一次产品问题中预填已经取得的产品名、用途、目标用户、领域及产品类型，产品名缺失时就在这一问补齐；同时询问是否进行领域研究，并明确告诉用户：随时可以直接在对话里讨论任何一项，按对话需要灵活提问。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用已核实的 Learning，不重复询问资料里已经明确的信息。

   形成提案前，通过 `taste show` 读取字体、颜色、布局和风格四类已批准和明确拒绝的偏好，用返回的置信度和次数辅助提案。仅当 `sessions` 为空时，通过 `approval list` 读取当前项目已确认的反馈作为背景。需要依据图片作判断时，按 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的定位方式实际读取准确获批 PNG。查看档案、发现批准、读取记录或图片出错时，报告准确来源和原错，略过受影响的资料，沿用已取得的反馈和当前项目资料继续。读取档案失败不触发仅适用于会话为空的回退。用这些偏好了解用户过去的选择，按当前需求决定是否沿用；冲突或偏离时说明它与当前产品特点的关系。Taste 由 [Shotgun](design-shotgun-doc.md#shotgun-taste) 写入，本 Skill 只读；读取已有批准只作背景，不产生本轮批准或写入 Taste。
6. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，按宿主进入下一步。
7. 在这里展开 `DESIGN_OUTSIDE_VOICES`，宿主分支和可选检查规则引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；三家宿主均沿用可选独立建议的实际结果，随后按 `visual-and-publication` 形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由。首次完整提案给出三项具体字体建议，写明每项字体名称、用途和选择理由；颜色提供候选 hex；间距写出基准单位的具体值、疏密程度及理由。这些选择在首次提案中一并交给用户。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用下文 [Design Knowledge](#consultation-knowledge) 的设计知识与协调性检查；这些用于形成提案，不以选项表格展示。反套路要求同时用于下述生成后的实际图片检查。同一项目再次提出相同的明暗主题、字体和风格组合时，须明确说明为何它仍适合本轮 brief；没有具体理由时应提供不同选择。
8. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，说明理由和各自给人的感受，先提供查看预览的选择；用户想比较时，沿用下文临时 HTML 预览页展示这些候选的样张，再回来确定字体；颜色提供二至三套带 hex 值的 palette，说明配色理由；风格方向说明哪些方向适合本产品及原因；layout/spacing/motion 结合本产品类型说明具体取舍。决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
9. 视觉路径在完整提案、三份 briefs、准确目录和图片列表确认后，只进入一次 `DESIGN_RUNTIME:consultation`，复用本轮已成功的能力检查，由该组合生成并检查图片，本入口在首次收集 Board 反馈前展示三图，再继续公共反馈与批准；图片能力不可用且用户没有跳过预览时，按 [Visual Preview](#consultation-visuals) 写并打开 HTML 预览后进入完整文档确认；文本路径进入完整文档确认。最终在宿主允许写入时按下文发布项目最上层的 `DESIGN.md` 或选定 Plan；项目文件模式随后写入已随最终文档一起确认的项目说明提醒。完成共享 Learning 处理并向用户交付准确路径、确认的方向、最终提案采用的获批 PNG 路径（如有）和仍需注意的约束；文档发布后，本轮有页面级方案图或实际页面布局时建议 `/parax:design-html`。

**可选研究的真实接线：**先用宿主的网页搜索工具寻找五至十个同领域产品。访问页面时使用第 3 步取得的 `parax-browser.ts status` 的 `available` 与 `reason`。可用时选择三至五个相关网站，逐站使用同一个浏览器入口：

```bash
bun "${PARAX_ROOT}/bin/parax-browser.ts" goto "<exact-reference-url>"
bun "${PARAX_ROOT}/bin/parax-browser.ts" screenshot "<exact-research-png>"
bun "${PARAX_ROOT}/bin/parax-browser.ts" snapshot
```

研究截图的请求路径为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-research-<site-name>.png`。在次工作树中，`parax-browser.ts screenshot` 会将 `<project>/browser/*.png` 这类直属文件写入[当前工作树的浏览器运行目录](browse-doc.md#runtime)。保存成功后用返回的 `path` 读取截图，并消费 snapshot 的可见文字与结构。逐站分析实际使用的字体、配色、布局方式、间距密度和风格方向；说明各项观察的依据，无法确认的项目如实标明，不凭截图猜定精确字体或数值。把准确 URL、上述五项分析和实际截图路径保留在本轮资料中，供后续三层综合与提案引用；这些截图只作研究参考，与预览图和批准图分开。每站分别记录是否真正打开、截图和读取成功，实际可访问网站少于目标数量时说明实际数量。

站点需要登录或阻拦访问时跳过该站并说明；单站命令失败记录实际失败和已取得的证据。浏览器返回不可用时仅使用搜索结果；搜索工具也不可用或本轮搜索失败时，说明没有取得当前网络证据，再根据已读项目资料与已有知识提出建议。`status` 调用报错或返回无法解析时说明探测失败，不当作成功；该轮研究使用已经取得的其他证据。用户选择不研究时直接跳过搜索、访问、截图和快照。提案中的参考 URL 只列本轮实际取得的来源。研究证据不足不阻断咨询，但必须在提案依据中如实说明。

完成研究后，综合三层内容：

1. 领域惯例：同类产品普遍采用哪些设计方式，哪些已成为用户预期，应当保留什么。
2. 新兴趋势：本轮搜索结果和设计讨论反映了哪些正在流行或新出现的做法；说明实际来源，不把通用知识或个别样本说成已经证实的当前趋势。
3. 本产品的适用性：结合当前产品的用户和定位，判断这些惯例与趋势是否适合本产品、哪些地方值得有意偏离以及为什么。确有证据表明领域默认假设不适用时，说清原做法、其假设、本产品的证据和建议替代方案；没有这种证据时不编造发现。

先向用户简要说明本轮看到的领域格局：同类产品集中采用哪些做法、整体给人什么感受、本产品可以在哪里突破，以及哪些地方稳妥沿用、哪些地方值得冒险。再将这三层判断及其证据限制用于完整提案和可选建议，说明哪些沿用惯例、哪些形成有依据的差异化选择。只取得部分证据时说明哪些判断仍未确认；没有取得当前网络证据或用户跳过研究时，根据已读项目资料与已有知识提出建议，不声称完成了当前趋势研究。

**提案前的独立建议：**Claude、Codex 和 AGY 均在产品上下文和可选研究结束后、完整提案前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Consultation 分支。输入为产品背景、确认特点、设计约束、实际读到的偏好背景与实际研究；选定 Plan 输出模式附准确路径与适用内容。

宿主分支、同意、调用参数、并发终态、展示与审计记录按公共合同。当前 Skill 只负责把实际一致建议和分歧转成具体提案选择，说明当前推荐与理由；不可用不伪造共识，公共写入失败不宣称完成。

<a id="consultation-knowledge"></a>

### Design Knowledge

这些设计知识用于形成有理由、相互协调的提案，不把整份清单当作菜单交给用户。每项推荐都解释它为何适合当前需求；用户调整其中一项后，检查其余选择是否仍然协调，说明取舍并遵从最终选择。

可参考的风格示例：

- 极简：以字体与留白为主，少用装饰。
- 繁复混搭：高密度、多层次和丰富图案，可结合复古数字风格。
- 复古未来：旧式科技质感、像素元素与温暖的等宽字体。
- 精致典雅：衬线字体、强对比、充足留白和细致材质。
- 活泼亲切：圆润形状、轻快动效与鲜明主色。
- 编辑排版：清晰的文字层级、不对称网格与引文。
- 粗犷直接：暴露结构、明显网格和少修饰的表现；系统字体只在用户明确要求时作为主字体。
- 装饰艺术：几何精度、金属色、对称构图与装饰边框。
- 自然有机：大地色、圆润线条、手绘质感与颗粒。
- 工业实用：功能优先、信息密集、等宽字体和克制配色。

装饰可由字体承担，也可使用少量纹理和背景处理，或有意采用丰富层次。布局可采用规则网格、编辑式的不对称与跨网格排版，或应用区用网格、营销区用自由构图的混合方式。配色可采用一个强调色配中性色、主辅色与语义色相配，或让鲜明配色承担主要表达。动效可只服务理解，也可加入有意义的进入和状态过渡，或使用与内容相配的连续动作与滚动效果。

按用途提供字体建议，例如：

- 标题：Satoshi、General Sans、Instrument Serif、Fraunces、Clash Grotesk、Cabinet Grotesk。
- 正文：Instrument Sans、DM Sans、Source Sans 3、Geist、Plus Jakarta Sans、Outfit。
- 数据和表格：支持等宽数字的 Geist、DM Sans，以及 JetBrains Mono、IBM Plex Mono。
- 代码：JetBrains Mono、Fira Code、Berkeley Mono、Geist Mono。

不主动推荐 Papyrus、Comic Sans、Lobster、Impact、Jokerman、Bleeding Cowboys、Permanent Marker、Bradley Hand、Brush Script、Hobo、Trajan、Raleway、Clash Display；Courier New 不主动推荐用于正文。Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk 不主动推荐为主字体。用户明确点名上述黑名单或常见字体时，说明取舍并遵从已确认选择。推荐 Space Grotesk 时，须说明它适合当前产品的具体理由。

提案避免无需求依据的紫色渐变、带彩色圆形图标的三列功能区、所有内容居中且间距相同、所有元素统一气泡圆角、渐变主按钮、图库素材式首屏、以 system-ui 或 -apple-system 作为主要标题或正文字体，以及机械套用“Built for X”“Designed for Y”的营销文案。用户明确指定的选择沿用已确认取舍，不因此拒绝最终文档发布。

协调性检查说明具体影响而不阻止用户选择：极简或粗犷风格搭配强表现动效时，询问是否有意这样组合；鲜明配色搭配少量装饰时，说明颜色需要承担更多表达；数据密集页面采用编辑式布局时，可建议用混合布局兼顾阅读和信息密度。用户选择非常规搭配后按该决定继续。

<a id="consultation-visuals"></a>

## Visual Preview

确认完整提案与 briefs 并进入视觉预览后，本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-system-YYYYMMDD/`，`YYYYMMDD` 使用本地当天日期。三份 briefs 使用同一产品名、实际页面类型及本产品在该页面展示的具体内容，分别呈现原始、更大胆、更克制的 A/B/C 方向。将 briefs、该目录和图片目标列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 consultation 分支；固定图片名与公共文件操作仍由动态合同负责，同一天的反馈、重新生成和重新开始都沿用这一个目录。公共生成与检查在这些输入就绪后执行，复用此前已成功的能力检查。

生成、检查、Board、反馈确认、批准及失败出口由动态合同执行。本入口在公共逐图检查中补充以下反套路要求，首次 Board 发布及每次重新生成后的 Board 重新加载前都适用：实际读取本轮每张图片，对照完整 brief 检查紫色渐变首屏、带彩色圆形图标的三列 SaaS 格、所有内容居中且间距相同、Inter 正文字体、图库素材式画面、以 system-ui 或 -apple-system 为主要字体、渐变主按钮、所有元素统一气泡圆角。字体项结合已确认提案和可取得的字体依据核对，不凭栅格图片猜定精确字体。

用户明确点名或坚持的设计选择，说明取舍后遵从已确认决定，不借检查擅自改换方向；没有此类明确要求而出现上述问题时，将具体问题交给公共检查现有的 `pass:false` 与 `issues`，按既有失败分支处理并提出重新生成，失败图及列表的处置沿公共合同。重新生成后实际读取新图并再次检查，不因沿用原路径而复用旧检查结论。检查成功或按公共规则注明跳过时，保留图片供比较；未检查的图不宣称质量已核实。首次收集 Board 反馈前向用户内联展示本轮实际的 A/B/C 图片，沿用已有读图结果，再按公共反馈和批准流程继续。

用户选图后明确要求继续迭代时，沿用所选方向和反馈回到同一视觉循环，只重做本次要求修改的内容，修改后的方向重新取得批准。确认结束后，实际读取准确获批 PNG，将可核实的值与已确认选择、提案理由和产品上下文合并。字体、色值和间距等精确值缺少图像依据时，采用用户已有明确选择，或把建议值标作默认值，随完整文档一次确认。文本路径使用完整提案。视觉过程中的 Taste 按公共合同中 Consultation 的只读边界处理。

入口图片能力检查结果为不可用、而用户没有选择跳过预览时，本入口写一页自包含 HTML 预览代替图片；字体调整中用户要求看候选样张时，也沿用该预览页。文件写入临时文件 `${TMPDIR:-/tmp}/design-consultation-preview-<秒级时间戳>.html`。页面要求如下：

- 用 `<link>` 从 Google Fonts 或 Bunny Fonts 加载提案字体，整页使用提案配色，主标题用真实产品名。
- 字体样张：按标题、正文、按钮文字、数据表格行等用途展示每个候选字体，同一用途有多个候选时并排对比，示例内容贴合本产品。
- 配色：带 hex 和名称的色块；用该配色渲染主要、次要和幽灵按钮、卡片、表单输入，以及成功、警告、错误、信息提示；展示背景与文字的对比组合。
- 真实页面：按第一次产品问题确认的项目类型，用完整设计系统画二至三个页面，例如数据台或应用页、营销页、设置页、登录或引导页；使用产品名、贴合领域的真实内容和提案的间距、布局与圆角。
- 用 CSS 变量和按钮切换明暗模式；版式精致，适配各宽度；页面本身不出现上文反套路清单中的问题。

写好后用系统默认浏览器打开；打不开时告诉用户准确路径。预览不产生图片批准、Approved Design Direction 或 Taste。字体调整中的预览返回当前字体选择；图片能力不可用时的替代预览结束后进入完整文档确认。用户选择跳过预览时直接走文本出口。

完成公共视觉步骤或作为图片替代的 HTML 预览后，回到本合同的文档发布。

<a id="consultation-system"></a>

## Design System Publication

输出目标在资料阶段确定：项目文件模式发布项目最上层的 DESIGN.md；用户明确选择 Plan 输出时，只发布该 Plan 中的设计提案及适用批准方向，不同时写项目文件。只有最终提案采用了有效的图片批准，才向 `Approved Design Direction` 提供准确设计目录、获批 PNG 路径、确认的反馈与方向、可核实或由用户确认的字体、配色、间距值及仍有效的约束；这些内容随完整提案预览、确认和回读。最终提案走文本或 HTML 路径时，保留所选 Plan 原方向，包括原值 `null`；即使重新开始前的提案有过批准，也不带入。Plan 背景读取本身不授权 Plan 输出。

引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 consultation 分支；项目设计文档和 Plan 提案的固定结构、语义输入字段、完整预览、批准方式、writer、保留规则、发布后的交付核对与失败处理都以该合同为准。根文件由 writer 在同一把锁内读取、合并决定并原子替换；发布后由调用方执行 `system check` 核对获批目标和全文。

本 Skill 提供的语义正文必须包含以下具体设计内容；视觉和文本路径都适用，保留仍有效的已有内容：

- 产品背景：用资料阶段确认的产品名填入 `project`；正文说明产品用途、目标用户、领域与同类产品、产品类型。
- 风格方向：具体风格、装饰程度、预期感受、差异化理由，以及本轮实际取得的参考网站。
- 字体：标题、正文、界面标签、数据/表格、代码的具体字体与选择理由；数据/表格字体的 `tabular-nums` 等宽数字要求；CDN URL 或自托管加载策略；各级具体 px/rem 值组成的字号阶梯。
- 颜色：配色方式，主色、辅色与中性色的 hex 值及用途，中性色的冷暖取向，成功/警告/错误/信息的语义色，以及暗色模式的表面重设和饱和度调整策略。
- 间距：基准单位、疏密程度和各级间距的具体数值，不只写“紧凑”或“宽松”。
- 布局：布局方式、各断点及其列数、最大内容宽度、不同层级圆角的具体值。
- 动效：动效方式和用途，进入/退出/移动使用的 easing 函数或曲线，以及以 ms 标明的微交互、短、中、长动效 duration；同时说明减少动效的处理。
- 已确认决定：本次决定及理由，保留仍有效的约束和已有决定历史。

这些明细进入公共接口现有的语义正文。具体值来自已确认选择、可核实的图片信息或明确展示的建议默认值，不把无法从图片确定的参数说成已经提取。最终确认展示全部决定并指出未明确确认的默认值；项目文件模式还在同一次确认中展示下面的项目说明目标和准确改动，Plan 输出模式不提出该写入。最终决定保留发布、修改某一部分和重新开始三种选择；用户拒绝发布时不写。选择发布且宿主允许写入后才调用公共发布流程；修改某一部分时沿公共规则修改并完整重展，再取得最终确认。选择重新开始时，不发布当前文档，返回既有完整提案与调整阶段，按重新确认的选择进入适用的视觉或文本路径，再展示完整文档并取得最终决定。仍适用的设计决定直接沿用；重新出图沿用当日目录，新方向须重新批准。根文档和 Plan 提案只消费最终提案采用的有效图片批准；改走文本或 HTML 时按文字确认，不沿用前一稿的批准或图片提取值。图片的保留、覆盖及公共步骤恢复直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；文档步骤恢复直接引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)。实际输出与用户确认内容不符时不得宣布完成。

### Project Design Reminder

项目最上层的 `DESIGN.md` 成功发布并严格回读后，使用宿主的文件读写工具把下面的固定说明写入项目最上层的 `CLAUDE.md`（Codex 和 AGY 按 [Host Documents](scripts/host-docs.md#flow) 使用 `AGENTS.md`）；文件不存在时创建，存在时先完整读取并保留其他内容。已有 `## Design System` 节时保留其中仍有效的项目约束并补齐这四条说明；已有相同说明时不重复添加。拟改内容与原文有冲突时，在前面的同一次最终文档确认中说明准确差异，不在发布后擅自覆盖用户要求。

```markdown
## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.
```

固定英文说明按模板原样写入。写完完整回读，确认提醒存在且无关内容保留。写入或回读失败时报告实际错误，保留已发布的 `DESIGN.md`，不宣布本轮全部完成。Plan 输出只更新选定 Plan，不创建或修改项目最上层的 `DESIGN.md` 和当前宿主的项目说明文件，不写指向尚未发布项目设计规范的提醒。

分别说明选定目标和适用项目说明的实际保存状态，给出准确路径、最终方向及最终提案采用的获批 PNG 的准确路径（如有）。所选 Plan 的提案与方向由[产物交接表](#contract-relations)中的下游按各自时机读取。[PDR](plan-deisgn-review-doc.md)、[Shotgun](design-shotgun-doc.md)、[HTML](design-html-doc.md)、[Review](design-review-doc.md) 各自按需求通过同一系统合同读取；Plan 提案不冒充已发布的项目最上层的 DESIGN.md。

获准的 Plan 输出若改变流程、交互或验收约束，交接时说明对已有 CASE 和工程结论的实际影响，按 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow) 给适用建议。只改本入口获准的设计节点。

<a id="consultation-recovery"></a>

## Failures and Recovery

研究证据不足按本 Skill 的研究出口说明并继续，不伪造访问。设计输入、最终确认和发布受阻时，说明实际停点。

公共图像、反套路检查与批准失败直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；文档失败引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)；提问、上下文和结束引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。新调用从入口开始。同轮保留准确目标、已确认选择、当前提案采用的图和有效批准、已完成的发布与读回。从第一个未完成的步骤继续，不重问原选择。写入结果未明先读准确目标；根规范或 Plan 的相应 reader 按公共发布合同。根规范已发布并核对，仅剩项目说明就只处理提醒；提醒写成后只缺读回，就只读该宿主的项目说明文件，不重写提醒或规范。

计划模式的权限与退出时机见 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#flow) 和 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md#flow)。根规范或当前宿主的项目说明已获最终确认但暂不可写时，说明准确目标和待写内容，完成不受影响的收尾；受限的写入不挡退出。未展示的完整预览仍须展示并取得最终文档确认。实际退出且可写后，沿原目标和 writer 从首个未完成步骤接续；保存前标为待写，保存并读回后才交付。用户取消咨询或拒绝发布时不执行待写动作。

<a id="consultation-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-consultation/SKILL.md.tmpl`，Section 为 intake-and-system、visual-and-publication。主模板提供 `{{SECTION_INDEX:design-consultation}}`，按流程分别通过 `{{SECTION:intake-and-system}}` 和 `{{SECTION:visual-and-publication}}` 装载两段。入口的即时决定、资料阶段的偏好与 Plan 参考，以及发布阶段的宿主限制和同轮接续，按上述业务顺序执行；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

<a id="consultation-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests。

本 Skill 验证自己的接线与业务：入口一次载入即时决定规则，适用决定按公共合同记录；先处理已有系统，再读资料与 Plan 背景、给出空项目建议，之后才执行公共图片能力检查与浏览器 status；完整提案、三份 briefs、准确目录和图片列表确认后再生成检查，同一组合只执行一次，复用成功结果；图片能力检查与浏览器 status 分别取得真实结果；视觉目录与原标签图片列表交给公共工具；重复提案保留说明具体理由的例外；能力检查之后、产品问题之前的 Learning 读取；已明确独立输入时不自动挂接历史 Plan；无候选、全部不相关或全部不采用时的项目文件输出；显式 Plan 输出、仅作参考与上游只交背景的区别；Plan 输出未指定目标时先完成已获准的独立取材（含偏好读取），再走 choose，无目标时提问并等待；后续直接沿用偏好读取结果，仅在此前未读取时走常规偏好分支；可选 Plan 错误仅略过受影响材料，必需 Plan 读错只停依赖项；已采用页面的四列参考及实际图片分开核对；空项目目的不清时建议 /plan，用户可直接继续；已有系统调整/重提，或取消并结束；已知产品名直接预填，缺名在原有产品问题中补齐；三份 briefs 使用该名称、实际页面类型和本产品具体内容，HTML 主标题和发布的 `project` 沿用同一名称；提案前通过 `taste show` 读取项目偏好，仅当成功返回的 `sessions` 为空时，才用 `approval list` 读取当前项目已确认的反馈，需要视觉信息时实际读取准确 PNG，没有设计目录或批准时继续，查看、发现或读取出错保留诊断和其余有效证据继续，读取既有记录不形成本轮批准或写入 Taste；真实研究及浏览器不可用、探测失败、站点阻拦或单站失败、搜索不可用或失败的实际出口，逐站字体、配色、布局、间距密度、风格方向分析及未确认项进入研究依据；领域惯例、新兴趋势及本产品适用性三层判断向用户简要说明并进入建议和提案，缺少证据不编造趋势或反常规发现；三家宿主提案前建议的输入、授权、结果与降级；首次完整提案包含三项具体字体及用途、间距基准单位与密度及其理由，用户直接接受时也在生成前确认；字体调整可参考预览样张，单项调整后核对整体协调；选图后要求再迭代时沿原循环修改并重新批准；生成后逐图反套路检查在 Board 发布或重新加载前完成、明确指定的设计选择保留、失败结果进入公共重生成并重新读图检查、检查不可用不伪称通过、字体判断不靠栅格图猜测；首次收集 Board 反馈前向用户展示可供比较的三张实际图片；实际批准图进入设计值，Plan 方向只携带最终提案采用的有效批准路径、反馈、具体值与约束，下游从所选 Plan 的同一次严格快照读取相应节点；图片能力不可用且未跳过预览时写入并打开自包含 HTML 预览，内容含字体样张、配色与组件、二至三个本产品页面和明暗切换，打不开时给出准确路径，预览不产生批准或 Taste；视觉和文本路径均将完整设计明细写入既有语义正文，包括等宽数字、字体加载/字号、配色/暗色、间距单位/密度/阶梯、断点列数/宽度/圆角和动效easing/duration；无法从图核实的建议值标为默认值，随整稿一次确认；具体值进入完整预览、最终确认和选定目标发布，不以reader结构通过代替内容核对；最终发布、单项修改与重新开始分别执行，重新开始返回既有提案及适用视觉或文本路径后再确认；同日重新出图沿用同一目录，新方向重新批准；原稿获批后重新开始并改走文本或 HTML 时，按文字确认，Plan 原方向（含 `null`）保持不动，交付不带原稿图片；公共产物处理沿各自合同；项目文件模式在 Claude 的 `CLAUDE.md` 或 Codex 和 AGY 的 `AGENTS.md` 写提醒，保留既有内容并读回同一文件，写入或回读失败保留已发布设计文档且不宣布全部完成；Plan 输出不改项目说明；宿主限制写入时保留待执行步骤，实际退出且可写后按原批准和接口只续未完成部分，写入结果不明先读，拒绝发布不写；设计节点影响已有行为、交互或验收时只说明实际影响并给适用手动建议；视觉交付给出最终提案采用的准确获批 PNG；发布后有页面级方案图或实际页面布局时推荐 HTML。
