# Design Shotgun Contract

本合同只定义 `/parax:design-shotgun` 的视觉探索、原图改进、已有图片重选、Taste 和经单独同意的 Plan 写回。它可以独立运行，也可以使用调用方已收集的上下文并返回批准结果。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、项目设计规范、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan)、[/design-consultation](design-consultation-doc.md#consultation-system) | /design-shotgun | 正式 Plan 背景、项目最上层的 DESIGN.md；Plan reader / system check | 只采用适用 Plan 背景；无候选、全部不相关或全部不采用时继续独立探索；消费根规范与同一快照的设计约束；选定 Approved Mockups 行时保留原键，解析后读本地 PNG |
| 已选设计目录 | /design-shotgun | 目录中当前的 `variant-<LABEL>.png` | Revisit 直接读图，不要求目录有批准记录，不宣称恢复旧轮次 |
| 当前项目已有批准记录 | /design-shotgun | 项目库 `approval`；公共 `approval list` | 展示前读历史候选摘要；概念前最多采用十份严格结果作为偏好背景 |
| /design-shotgun | [Consultation](design-consultation-doc.md#consultation-workflow) 和 Shotgun | 项目库 `taste`；`taste show` | 本 Skill 按公共规则处理已确认拒绝或本轮批准的适用偏好写入；Consultation 和 PDR 只读 |
| /design-shotgun | [HTML](design-html-doc.md#html-3-1)、可选参考的 [Review](design-review-doc.md#review-3-1) | 项目库批准记录与 `variant-<LABEL>.png` | 消费写入命令返回的五字段回执后交付准确目录和图片；下游按其来源规则读取 |
| /design-shotgun | 用户选定的正式 Plan | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 完整最终列表；`replace-mockups` 和严格 Plan 发布链 | 只在独立结尾选择写回 Plan 时执行；保留未涉及 screen |
| 调用方 | /design-shotgun | 已收集的完整上下文与设计说明 | 复用已有信息，只补缺项；生成前仍取得所缺的必要确认 |
| /design-shotgun | 调用方 | 公共严格批准结果、准确目录和 PNG、确认反馈、方向与仍有效约束 | 完成批准及适用 Taste 处理后，处理本轮适用 Learning 并交回；不进入独立结尾选择 |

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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | shotgun、准确设计目录、实际原标签列表、完整 briefs | 入口只查图片能力并载入 UX；完整输入确认后的生成检查、视觉反馈与批准 | 准确 PNG、反馈、批准与适用 Taste 结果 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consumer | 上下文读取 | 项目设计规范及已有 Plan 设计约束，只读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | `explicit` / 已授权的准确写回路径或项目候选列表 | 仅在结尾选择 C 写回 Plan 后 | 准确写入目标及完整 Plan 快照 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | 当前项目和本轮任务 | 前言后、Step 0 前展开 `{{PRIOR_LEARNINGS}}` | 核实相关经验，实际采用时说明影响；无匹配继续，读取失败按公共合同处理 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 设计约束 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 适用长期决定 | 入口载入规则；长期决定形成时按当前写权限执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-shotgun | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="shotgun-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成适用长期决定时按该公共规则记录后继续该步骤；宿主限制写入时按[权限与续做规则](#shotgun-recovery)处理。新决定、改口、不适用和失败均按公共合同处理；Learning 在结束前处理。

```text
Same run → first unfinished step; new invocation → entry
At any stage: applicable durable decision → public capture when permitted → resume that stage
Host forbids an authorized write → retain target and inputs as unsaved; continue independent work → normal exit → original writer
Entry → prior learnings → existing public image capability check only / browser status / prior decisions / immediate decision rule / public UX
  → approval list → first five candidates
       empty list → choose an input without history candidates
       candidates → show returned rows → keep the user's chosen input or offer new / improve / Revisit
       list failure → report the error and continue without history; damaged row → report the warning and skip that row
Input choice:
  ├─ new / improve:
  │    complete context / brief already supplied → reuse; read any additional unread path the user explicitly supplied under its input rule; if the user selected an Approved Mockups row from the existing Plan snapshot as a visual reference, keep its original key and resolve the local PNG before reading it if unread this run and apply the image and the row’s direction and notes to the relevant brief → Taste
  │    missing context → project/system context + optional Plan background
  │         exact background path → strict read; otherwise parax-plan.ts list → read-published
  │         relevant content → prefill; none / all irrelevant / all declined → continue without Plan background
          discovery error → discard partial paths; read error → skip that background, keep other valid inputs
          selected Plan mockup → keep the original key, resolve and read the local PNG with direction and notes; failure stops use of that image
  │         → five context items and variant count (default 3, up to 8; max two clarification rounds)
  │    → public Taste / reuse up to ten prior approval records
  │         no records → continue with returned Taste and current context
          records → reuse this run’s approval list as preference background only
          Taste / discovery / record error → report and skip affected optional data; continue with available context
  │    → entry design directory → concepts: vary only unfixed elements within the agreed constraints
  │    → concept changes (max two rounds) / add / drop → confirmed count/cost/briefs
  │    → improve: obtain exact source → read/analyze → analysis into each confirmed brief
  │         analysis changes a confirmed choice → confirm the changed briefs
  │         failure → stop at source input and retain confirmed context / briefs
  │              supply readable image → obtain / read / analyze source
  │              switch to new exploration → generate from confirmed text briefs without source analysis
  │              text only → skip image generation, Board and approval → learning → return confirmed briefs and constraints
  │              stop → no further generation
  │    → public Generate and Inspect (reuse successful capability check) → show actual variants → public Board
  └─ Revisit: current disk images → read/check → confirm nonempty original-label list → public Board
       regenerate → confirm reference use and briefs → new / improve generation path
public feedback / confirmed rejection Taste → final approval → public Taste handling / consume applicable results
  ├─ invoked by another skill → learning → return strict approval / exact directory and PNG / confirmed feedback / direction / constraints
  └─ standalone → A: refine approved PNG and direction with current constraints and requested changes / recommend HTML / C: use the exact Plan already authorized for writeback or list candidate summaries and strictly read the selected Plan; verify the full list in the revision, publish and verify it in that Plan / done
       no applicable writeback target → retain approved images, report no writeback, recommend Plan
       C writeback changes behavior / interaction / visual constraints → explain CASE / prior engineering impact and give manual advice
       C error → report writeback status, keep approved images → learning and handoff
       after B / C / D → learning → exact artifact handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 适用长期决定形成时按当前权限和公共规则记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也按同一适用范围即时处理 |
| 入口选择 | 展示历史候选后仍保留新探索、准确原图改进和 Revisit 三路；已明确的输入直接沿用 | 按更新时间降序展示 `approval list` 前五项 | 无候选照常选输入；列表失败则无历史继续，单条损坏按告警略过，均报告原错并保留其他输入 |
| 上下文 | 已有完整上下文与设计说明时直接复用，仅按原规则补读用户明确另给的未读路径，再进入偏好步骤；缺项时收集五项上下文和方案数量（默认三张，重要页面最多八张），最多两轮补问后明示假设 | 使用调用方已给信息，或由项目、系统和适用的可选 Plan 内容预填；不确定或冲突的内容在原有补问中澄清 | 沿用已有明确确认，生成前仍补齐所缺的输入、数量和费用决定 |
| 可选 Plan 背景 | 只采用相关内容；无候选、全部不相关或全部不采用时继续独立探索 | 明确背景路径直接 read-published；收集上下文时未指定路径才沿用 Formal Plan 规范发现并逐份严格读取 | 不把背景路径当已确定的写入目标，不把文件名或时间当相关性证明 |
| Plan 背景或已选图片 | 可选背景读错报告并略过；选定某一行时实际读图 | 明确背景路径失败不另选；枚举失败弃部分路径；单份读错保留其余有效快照 | 保留同一快照选定行的原键，解析本地 PNG，采用该行方向及约束；选定 PNG 读错只停依赖该图的步骤 |
| 偏好与概念 | 应用入口 UX 规则；采用可用 Taste 及最多十份批准背景 | 复用入口列表；单条损坏按告警略过，列表失败报告原错并无历史继续 | 两种历史用途各按原上限；无记录照常形成概念；只在未固定的设计元素上区分方案，过于相似时重做较弱项 |
| 概念调整 | 修改概念最多两轮；也可增减方案 | 更新完整列表和 briefs 后重新确认 | 达到轮数上限仍需用户批准生成后才花费图片额度 |
| 原图获取 | 概念与 briefs 确认后、生成前，取得运行页面真实截图或用户准确图片 | 用截图返回的 `path` 复制到 `current.png`；与生成目标重合的输入先留副本；实际分析写入每个已确认的完整 brief，分析改变已确认选择时重新确认改变的 brief | 实际读取像素，失败不采用旧同名文件 |
| 原图缺失 | 提供准确图、切换到新探索并按已确认文字 briefs 出图、只保留文字并跳过出图，或停止 | 停在原图输入，保留已确认上下文与 briefs | 不声称已完成截图分析 |
| Revisit | 复用当前磁盘实际图片，不先生成 | 读图检查、原标签与路径确认后引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 首次重选不做新生成数量/费用确认；不宣称恢复上轮整套图，参考输入不新记批准 |
| Revisit 后再生成 | 先确认参考用途及完整 briefs | 再进入新探索或原图改进 | 不把任意新方案自动当原图 |
| 生成及更换原图 | 上下文、概念、数量／费用、完整 briefs、准确目录和原标签列表确认后执行公共生成检查（原图改进还需原图分析写入 briefs），复用本轮成功的能力检查 | 重生沿同一输入分析，同日原路径写入按公共规则覆盖原图；明确换图则重读重确认；检查后先展示实际图片再开 Board | current.png 不进比较列表、批准和 Plan；不拿旧失败图片作本轮结果 |
| 批准与 Taste | 完成公共 Taste 处理并消费适用实际结果后，按调用方式收尾 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 使用公共允许的跳过长期偏好写入结果；成功结果不被后续失败撤销或重复写 |
| 调用方返回 | 向调用方交回已有批准结果 | 适用 Learning 处理后，返回严格批准、准确目录和 PNG、确认反馈、方向与仍有效约束 | 不进入独立四选项，不因此写回 Plan |
| 结尾选择 | 独立运行时选择迭代、推荐 HTML、写回 Plan 或结束 | A 用准确获批 PNG、确认方向、仍有效约束和本次修改要求迭代；C 沿用用户已授权写回的准确 Plan，否则列出候选摘要，选定目标后严格读取 | 不把背景或默认候选当作写回授权，不重问已有决定 |
| Plan output affects earlier reviews | 写回改变行为或设计约束时说明旧用例、工程结论的影响 | 按手动链给适用建议 | 只说明影响，Case 与工程评审由用户按建议运行 |
| Plan 写回 | 保留其他 screen，替换或确认移除后写完整列表 | 准确 Plan → 唯一修订 → replace-mockups → 核对工作稿完整列表 → 发布并核对正式路径和完整列表 | 失败只停写回，交付已批准图及真实写回状态 |
| 写回目标缺失 | 保留已批准图片，说明未写回并推荐 /parax:plan | 只在选择 C 后检查准确正式 Plan；无目标不进入修订 | 图片保留，如实说明未写回 |
| 写权限受限／同轮续做 | 允许的写入照常；受限的已授权项留在本轮，说明尚未保存，继续独立步骤 | 按宿主或调用方正常退出，实际退出并取得权限后沿既有 writer 从首个未完成步骤继续 | 不以待写项阻碍退出；仅缺回读时只补读，已成功项不重做 |

### Branch Paths

```text
长期决定 → 适用长期决定形成时按当前权限和公共规则记录，随后返回当前步骤
入口选择 → 查本项目经验 → 入口展开 UX 规则 → 运行一次 `approval list`，展示前五个候选 → 已明确的输入直接沿用，否则在新探索、准确原图改进或 Revisit 中选择；无候选继续选择其他输入，列表失败则无历史继续，单条损坏按告警略过；报告原错，继续其他输入
上下文 → 已有完整上下文与设计说明则复用，仅按原规则补读用户明确另给的未读路径，再进入偏好步骤；缺项时用适用资料预填五项上下文并询问方案数量（默认三张，最多八张），最多两轮补问后明示假设；沿用已有明确确认，生成前补齐所缺决定
可选 Plan 背景 → 明确背景路径直接严格读；收集上下文时未指定路径才规范发现并逐份严格读 → 只用相关内容；无候选、全部不相关或全部不采用时继续独立探索
Plan 背景或已选图片 → 可选背景报错只略过受影响资料；选择 Plan 图片则保留快照原键，解析本地 PNG，采用该行方向和约束 → 读图，失败只停该图的使用
偏好与概念 → 应用入口 UX 规则；结合可用 Taste 和同一列表中最多十份批准结果；无记录或可选读取失败时继续用其余资料形成概念，只在未固定的元素上拉开差异
概念调整 → 修改概念最多两轮；也可增减方案
原图获取 → 概念与 briefs 确认后、生成前，取得运行页面真实截图或用户准确图片；分析写入已确认的完整 brief，改变已确认选择时重新确认
原图缺失 → 提供准确图、切换到新探索并按已确认文字 briefs 出图、只保留文字并跳过出图，或停止
Revisit → 复用当前磁盘实际图片，不先生成
Revisit 后再生成 → 先确认参考用途及完整 briefs
生成及更换原图 → 上下文、概念、数量／费用、完整 briefs、准确目录和原标签列表确认后执行公共生成检查（原图改进还需原图分析写入 briefs），复用本轮成功的能力检查；同日原路径写入覆盖原图
批准与 Taste → 完成公共 Taste 处理并消费适用实际结果后，按调用方式收尾
调用方返回 → 适用 Learning 处理后交回严格批准、准确目录和 PNG、确认反馈、方向与仍有效约束，不进入独立四选项或写回 Plan
结尾选择 → 独立运行时选择沿获批 PNG、方向和仍有效约束按本次反馈迭代、推荐 HTML、写回 Plan 或结束；C 沿用已授权的准确写回路径，缺目标时列出项目候选摘要，选定后严格读取
Plan output affects earlier reviews → 写回改变行为或设计约束时说明影响，按手动链给适用建议
Plan 写回 → 保留其他 screen，替换或确认移除后写完整列表，核对修订后发布并核对正式目标和全表；失败只停写回，保留交付
写回目标缺失 → 保留已批准图片，说明未写回并推荐 /parax:plan
权限与续做 → 受限的已授权写入保留在本轮，照常收尾退出；实际退出且权限允许后从首个未完步骤续做
```

<a id="shotgun-workflow"></a>

## Context, Concepts and Source Images

入口执行共享前言，再按 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 展开 `{{PRIOR_LEARNINGS}}`，然后只执行 `DESIGN_CAPABILITY` 检查图片能力。随后在入口调用已有 `bun "${PARAX_ROOT}/bin/parax-browser.ts" status`，保留 `available` 与 `reason` 供原图步骤使用；读取 `PRIOR_DECISIONS`（读法与[Prior Decisions](scripts/resolvers/gen-prior-decisions.md)相同），并在历史会话或输入选择之前展开现有 `UX_PRINCIPLES`，再区分新的视觉探索、以原图为依据的改进，以及 Existing Design Inputs 中的 Revisit。三者都可独立运行，也可使用调用方提供的输入。新探索或原图改进已有完整上下文和设计说明时，直接复用，仅在用户明确另给尚未读取的准确路径时按该输入的原规则补读，然后进入偏好步骤；已有明确确认继续使用，生成前仍补齐所缺的概念、数量、费用和完整 briefs 确认。需要收集上下文时，先取得五项内容：谁使用、要完成的任务、当前实现、进入和离开页面的用户流、空/加载/错误/长内容等边界状态。读取现有页面与组件、通过 `system check` 消费项目最上层的 `DESIGN.md`，并按下述方式读取可选的 [正式 Plan](plan-doc.md#formal-plan) 背景。已有资料预填，并在同一个上下文问题中询问方案数量（默认三张，重要页面最多八张）；补问最多两轮，随后明示仍未确认的假设；准确输入、生成数量和费用确认仍是生成前必需的决定。默认遵守既有系统，用户明确同意的偏离进入所有相关 briefs。

可选 Plan 背景沿用 [Formal Plan](plan-doc.md#formal-plan) 的项目归属与正式引用规则。需要补读用户或上游给出的准确背景路径时，直接调用现有 `parax-plan.ts read-published` 严格读取该路径，不重新搜索；收集上下文时，没有准确背景引用才用 `parax-plan.ts list` 取得 `PLAN_CANDIDATE`，逐份 `read-published`。从各自完整快照判断相关性，将适用内容预填五项上下文，不把文件名、分支、时间或 mtime 当作相关性证明。不确定或相互矛盾的背景留给原有上下文补问，不自动合并冲突要求。根规范由 `system check` 提供；所用 Plan 严格快照中的 `proposedDesign`、`approvedDesignDirection` 按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#purpose) 的 consumer 规则读取。即使上下文已齐，用户选定 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 某行作视觉参考时，保留 `row.path` 原键（绝对路径、项目相对键或资产 ID）。本轮未读时，用 `lib/services/plan.ts` 的 `mockupPaths(stateRoot, slug, [row.path])` 解析本地路径并打开 PNG，将画面及其 `direction`、`notes` 用在相关 brief；读图失败报告原错，只停依赖该图的步骤。没有候选、全部不相关或用户全部不采用时，直接根据当前项目资料和用户需求继续独立视觉探索。

可选 Plan 背景查询出错时报告路径和原错。枚举失败就弃用这次部分路径；单份严格读取失败就略过该份，继续其余候选；明确背景路径读错时不另选。保留已有有效资料，直接需求还缺什么就沿原上下文问题补什么。背景快照不授权改 Plan；只有结尾选择 C 后才按 [Approved Result and Plan Writeback](#shotgun-publication) 确定准确写入目标。

`UX_PRINCIPLES` 在 `DESIGN_CAPABILITY` 之后、历史会话或输入选择之前展开，新探索、原图改进和 Revisit 都使用同一份规则。在 `exploration` Section 形成概念和 briefs 时，按页面主要任务、信息层级、交互状态和用户流应用这些规则，不再次展开。概念形成前读取 `taste show`，并按本合同 [Taste](#shotgun-taste) 消费最多十份历史批准记录。

新探索或原图改进在上下文明确后、形成概念前，由本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/<screen-name>-YYYYMMDD/`；`<screen-name>` 是描述当前页面的 kebab-case 名称，`YYYYMMDD` 使用本地当天日期。该目录在取得原图时用于 `current.png`，在生成时连同完整 briefs 和原标签图片列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；固定方案图片名和公共文件操作仍由它负责。同轮反馈与重新生成沿用该目录；Revisit 使用明确选中的原目录。同路径写入和后续失败直接按 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 处理。

每个概念明确名称、主要布局和与其他概念的差异。先遵守根规范、已选 Plan 和用户要求保留的部分（原图改进默认保留布局结构），用户明确同意的偏离按其决定执行。只在未固定的设计元素上拉开差异：字体家族、配色和布局中可变的部分各自采用不同处理。两个方案互换标题后仍应明显可辨，过于相似时调整较弱方案的可变部分。每个最终 brief 完整包含 screen、产品任务、内容和主行动、布局、响应式、字体、语义颜色、交互状态、无障碍与 motion、固定约束以及本方案的差异。把本轮数量、每个方向对应的原标签（A 至 H）和完整 briefs 一起确认；用户增减或修改概念后先更新并确认列表，再开始生成；修改现有概念最多两轮，达到轮数上限时仍须等用户批准生成后才花费图片额度。原图改进在这一确认之后、生成之前取得并分析原图（见下文）。

用户明确表示“改进现在这个页面”时，在上下文阶段确认准确页面 URL 或用户提供的准确原图；概念、数量／费用和 briefs 确认之后、生成之前，再截取或读取该原图。使用运行中页面时，使用入口开头 `parax-browser.ts status` 的结果，可用时 `goto "<exact-current-url>"`，消费 snapshot 确认当前页面和状态，再截图。请求路径为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-current.png`：

```bash
bun "${PARAX_ROOT}/bin/parax-browser.ts" screenshot "<requested-browser-png>" || exit $?
```

在次工作树中，`parax-browser.ts screenshot` 会将 `<project>/browser/*.png` 这类直属文件写入[当前工作树的浏览器运行目录](browse-doc.md#runtime)。复制时将 `<exact-browser-input-png>` 替换为命令返回的 `path`：

```bash
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

复制后实际读取 `$_DESIGN_DIR/current.png`，确认文件可读且画面确实对应本次目标；命令失败时略过旧同名文件。用户直接提供图片时，先读取其准确路径；若该输入 PNG 与本轮 `variant-<LABEL>.png` 目标重合，生成前先复制到 `current.png` 并读取副本，保留与目标分离的原图。该路径来自用户明确选定的输入。

画面分析必须来自实际图片内容，包括总体布局、可见内容、层级、颜色、字体特征、间距和对齐，以及用户要求保留与修改的部分。尚待确认的字体名称和数值按观察或待确认项表达。把分析内容本身连同原图准确路径、明确修改要求和保留约束写入每个已确认的完整 brief；分析导致已确认的选择需要改变时，展示改变后的 brief 并重新确认，否则直接进入生成；只写一个图片路径不算完成原图消费。原图读取或分析失败时停在原图输入，让用户提供可读图片、切换到新探索并按已确认文字 briefs 出图、只保留文字并跳过出图，或停止，不把文字猜测称为已经分析的截图。

把完整分析、原图路径、修改要求及保留约束交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的现有出图入口，不假定路径文字本身会成为图片附件。所有方案都以这份分析为基础，保留既有布局结构并施加各自确认的修改；用户明确要求改变结构时以该决定为准。

原图获取成功后，当前一轮保持同一输入和画面分析。重新生成在该分析、原 briefs 与已确认反馈上更新要求，仍使用当前原标签和相同 Board reload 链；不重新截取已经变化的页面或把某张新方案自动当成原图。用户明确更换原图时重新执行原图读取、分析和 brief 确认，再生成。`current.png` 和浏览器输入截图不进入 `compare --images`、ratings、批准或 Approved Mockups。Revisit 在首次比较时直接检查用户确认的已有图片列表；用户随后要求重新生成时，先确认这些图片的参考用途和完整 briefs，再进入新生成或原图改进步骤。

浏览器不可用、页面不可达、需要登录、截图失败、复制失败或图片读取失败时，报告实际位置，保留已确认的上下文与 briefs，停在原图输入；用户可以提供准确图片、切换到新探索并按已确认文字 briefs 出图、只保留文字并跳过出图，或停止。两轮上下文补问上限不会把缺失原图转换为已完成。生成后的检查、失败项处理、Board、Taste、批准和可选 Plan 写回沿用下文的公共流程；完成共享 Learning 处理后，交付批准目录、准确 PNG、确认反馈及实际已发布的 Plan 路径（若有）。

<a id="shotgun-existing"></a>

## Existing Designs and Revisit

使用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 `approval list` 一次取得当前项目的 `approvals`，按更新时间降序、同值按目录路径降序，取前五项。每项使用 `designDir` 与 `approval` 中的日期、screen、选中方案和反馈摘要展示。保留用户已明确的输入，或提供新探索、改进原图和 Revisit 三路。空列表照常选择输入；列表失败报告原错，单条损坏时保留其他有效结果。

Shotgun 的 Revisit 使用用户选定目录当前磁盘上的图片，不生成新图，首次重选不执行新生成的数量、费用和 brief 确认。列出该目录实际 `variant-<LABEL>.png`，读取并检查图片，展示原标签和准确路径，让用户明确确认要重新比较的非空列表后，再用 `compare --serve` 发布新 Board，进入同一反馈确认与批准流程。这些图片可能来自同日的不同轮次，按本次读到并确认的列表重选。

Revisit 初次读图时保留已有批准，不写 approved Taste；需要新批准的视觉结果仍走正常选择和确认。明确选定的目录或图片不可读时报告实际错误并停在该输入。上游 Plan 只作为背景读取（见本合同 Context, Concepts and Source Images）。

<a id="shotgun-visuals"></a>

## Visual Generation and Approval

继续原图改进时，先将原图分析写入 briefs。若用户在原图失败后选择按文字 briefs 出图，就切换到新探索，沿用已确认的文字 briefs，跳过原图分析；只保留文字时跳过整个视觉环节。取得上下文、概念、数量／费用和完整 briefs 的确认，且准确设计目录及原标签列表就绪后，将这些输入传给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 shotgun 分支，执行已有 Generate and Inspect；后续组合复用本轮已成功的能力检查。Revisit 传入选定的准确原目录及已经读图检查并明确确认复用的列表，不先生成；明确要求再生成时才进入生成路径。

本 Skill 提供本次一至八张、默认三张的实际列表，沿用已确认 brief 中的固定约束和各方案在可变元素上的差异。具体生成、当前成功判定、失败项移除、原标签保护、Board、feedback、批准和恢复全部按公共合同。全部保留图片完成检查后、打开 Board 前，在对话中逐张展示实际图片并报告本轮成功/失败情况；展示后直接进入公共 Board 流程选图。

原图改进持续使用同一已读原图分析；用户明确换图时重新完成本 Skill 的输入确认。`current.png` 是输入，不进入方案列表、批准或 Approved Mockups。最终消费准确 PNG 与确认反馈，按调用方式交回调用方或进入独立结尾选择。

<a id="shotgun-publication"></a>

## Approved Result and Plan Writeback

纯文字分支在结束前处理适用 Learning，向用户或调用方交付已确认的文字 briefs 和仍有效的约束，随后结束，不要求 PNG 或图片批准。

Design Shotgun 完成本轮图片批准和公共 Taste 处理，并消费适用的实际结果后，按调用方式收尾。由其他 Skill 调用时，完成本轮适用的 Learning 处理，向调用方交回公共严格批准结果、准确设计目录及获批 PNG、确认反馈、方向与仍有效的约束，由调用方按自己的权限继续。

独立运行的结尾选择使用一次 AskUserQuestion，提供四个选项：A 继续迭代，用准确的获批 PNG、确认的方向、仍有效的约束和本次具体修改要求细化该方案（原图改进仍保留已确认的原图分析），回到公共生成和 Board 流程，最终提交后另发新板并使用新 ID 和 URL，未结束的板仍按原 URL 重载，再完成反馈确认和批准；B 推荐 `/parax:design-html`；C 写回用户选定的准确正式 Plan；D 结束。用户已授权将本轮结果写回某一准确路径时，直接沿用该决定进入 C。选 C 时若只给了写回意愿，就只补写回目标，不再问是否写回。

C 使用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md#flow) 的 `explicit` 模式：已授权准确写回路径就严格读取该路径；尚未指定路径就走列出项目候选的分支，展示候选引用、标题和问题摘要，让用户选定后再严格读取。背景路径和默认发现的首项都不自动成为写回目标；仅将用户为本次写回选定的准确路径作为 `PLAN_FILE`，消费该路径通过 `read-published` 取得的完整 `PLAN_SNAPSHOT`；没有适用正式 Plan 时，保留已批准图片，说明本次没有写回并推荐先运行 `/parax:plan`。取得准确目标及严格快照后，依次 `prepare-revision` 并保留返回路径、`read-revision`，再使用 `replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT"`。输入结构直接引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)，提供保留、替换或经确认移除后的完整最终列表。它消费最新严格 Plan 快照，不用仅含本次图片的局部列表覆盖其他 screen；写后用 `read-revision` 核对准确 `PLAN_TEMP` 及完整 `approvedMockups` 与预期列表一致，再 `publish-revision`。用 `read-published` 核对准确 `PLAN_FILE` 和同一完整列表后，才报告写回完成。查询目标、准备修订、写入、发布或回读失败时，报告原错和写回状态，只停写回；保留批准图，继续适用的 Learning 和交付。选择 B、D 或完成 C 后执行本轮适用的 Learning 处理，再交付准确产物路径；选择 A 回到当前视觉流程继续。

获准写回若改变已有流程、交互或视觉约束，交接时说明对同一 Plan 的 CASE 和旧工程结论的实际影响，按 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow) 给适用建议。只发布本入口获准的完整图片列表。

<a id="shotgun-taste"></a>

## Taste

Taste 的结构、算法、命令、读写、确认和失败规则由 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 及其正式依赖负责。

概念形成前用 `taste show` 读取偏好，并按 [Existing Designs](#shotgun-existing) 的范围和顺序取最多十份项目批准记录作为选择与反馈背景。复用入口的 `approval list` 结果。列表失败或单条损坏沿用同节的处理；`taste show` 失败时报告原错，略过该档案，用可用的批准背景与当前约束继续。

公共反馈过程按真实确认处理拒绝；收到最终批准回执后，有确认理由时用 `taste show --reason` 只读核对完整偏好档案，按返回的 `conflicts` 处理冲突。概念阶段展示的每维前三项只作背景。是否更新长期偏好按 [Design Runtime](scripts/resolvers/gen-design-runtime.md#purpose) 的冲突确认与失败规则处理，当前明确选择继续生效；读取旧输入不冒充本轮新的批准。

本 Skill 用这些适用的实际结果继续当前视觉循环，或按调用方式交回调用方、进入独立结尾选择；Taste 不代替图片批准。

<a id="shotgun-recovery"></a>

## Failures and Recovery

可选背景和偏好按[上下文](#shotgun-workflow)、[已有批准](#shotgun-existing)与 [Taste](#shotgun-taste) 的实际结果分别处理。选定原图确实缺失时停在原图输入，可补图、按已确认文字 briefs 出图、只保留文字并跳过出图，或停止。

新调用从入口开始；同一轮返回时，沿用已确认的上下文、原标签列表、原图分析、数量与费用、Board、反馈、批准、Taste 结果及结尾选择，从第一个未完成的步骤继续。公共生成、反馈、Taste 和批准按 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的恢复规则；提问与上下文按 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) 处理。

选择 C 的同一轮沿用准确 `PLAN_FILE`、已取得的 `PLAN_TEMP` 与完整预期列表。写成后只缺回读时，只补对应的 `read-revision` 或 `read-published`；写入结果未明时先读对应准确目标核实，仍未确认就如实交代，不重放该写入。已确认的步骤不再执行。

普通会话及 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#purpose) 允许的状态目录、设计命令与 Plan 操作按原时机执行。宿主实际禁止某项已授权写入时，在本轮上下文保留其准确目标、输入、决定和已有回执，标明待执行或尚未保存；继续获准的独立工作。待写项不作为退出条件，遵循宿主或调用方的正常退出流程；Shotgun 不执行计划评审专用退出检查。实际退出且具备写权限后沿原 writer 续做，按真实回执更新状态；不重复询问或重做已成功的步骤。

<a id="shotgun-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-shotgun/SKILL.md.tmpl`，Section 为 exploration、feedback-and-approval。主模板区分新调用和同轮续做，后者直接回到首个未完步骤；exploration 使用本轮仍适用的输入，feedback-and-approval 沿用权限、确认和写回进度。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

<a id="shotgun-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests。

本 Skill 验证自己的接线与业务：入口仅查图片能力，完整输入确认后才生成检查并复用本轮成功的能力检查；图片与浏览器能力分别取得真实结果；UX 规则在历史会话或输入选择前展开，新探索、原图改进和 Revisit 均使用，概念阶段不重复展开；复用调用方已给的完整上下文与设计说明，仅按原规则补读用户明确另给的未读路径；收集时用适用资料预填五项上下文、同一问题询问方案数量及最多两轮补问；可选 Plan 背景无候选、全部不相关或全部不采用时继续独立探索，明确背景路径直接严格读取且不重新搜索，枚举失败弃该次部分路径、单份读错只略过该份；选定 Plan 图保留原键，解析并读取本地 PNG 并采用方向及约束；结尾 C 直接沿用已授权写回的准确路径，缺目标时列出项目候选摘要，选定后严格读取，严格快照来自该路径，背景或默认候选不自动成为写入目标；五个选择候选与最多十份只读批准背景用途分开；一次 `approval list` 取前五项展示，三路入口均保留，已明确的输入不重问，无候选或无批准背景记录时正常继续，单条损坏按告警略过，列表失败报告原错并无历史继续，Taste 复用同一列表取最多十项；准确目录和图片列表进入公共步骤；明确选定的 Revisit 目录直接读取当前方案 PNG，无须历史批准记录；原图在概念与 briefs 确认后、生成前截取或读取，真实分析进入已确认的完整 brief，分析改变已确认选择时重新确认；获取、读取或分析失败时停在原图输入，由用户补图、切换到新探索并按已确认文字 briefs 出图、只保留文字并跳过出图，或停止；同日原路径重新生成覆盖原图，已引用这些路径的 Plan 看到新内容；概念在有效约束和已准偏离内只用可变元素拉开差异，修改最多两轮并确认数量；视觉结果和适用 Taste 处理结果的真实消费，包括公共允许的跳过长期偏好写入结果；首次 Revisit 不生成且不重复生成确认；Board 前展示实际保留图片；调用方返回与独立结尾四个选择分别收尾，A 从准确获批图和本次修改要求继续；仅经批准且有准确正式目标时写回 Plan，保留其他 screen，无目标不伪造写回；写回确实改变行为、交互或视觉约束时说明 CASE 和旧工程结论的实际影响，只给手动建议；C 核对修订及正式目标的完整列表，失败不挡图片交付；同轮从首个未完成步骤继续，受限写入与已保存回执分开，实际退出后按原权限与决定续做。
