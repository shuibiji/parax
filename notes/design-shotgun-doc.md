# Design Shotgun Contract

本合同只定义 `/parax:design-shotgun` 的视觉探索、原图改进、已有图片重选、Taste 和经单独同意的 Plan 写回。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| [/plan](plan-doc.md#formal-plan)、[/design-consultation](design-consultation-doc.md#consultation-system) | /design-shotgun | 正式 Plan 背景、根 DESIGN.md；Plan reader / system check | 只采用适用 Plan 背景；无候选、全部不相关或全部不采用时继续独立探索；根系统按 system check 读取 |
| 已选设计目录 | /design-shotgun | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准 reader 与准确 PNG | Revisit 明确复用当前磁盘图片，不宣称恢复旧轮次 |
| 当前项目已有批准记录 | /design-shotgun | `approved.json`；公共 `approval read` | 概念前最多读十份作为偏好背景 |
| /design-shotgun | [Consultation](design-consultation-doc.md#consultation-workflow) 和 Shotgun | `taste-profile.json`；`taste show` | 本 Skill 按已确认拒绝或成功批准写；其他入口的读取和写入权限由各自合同及其公共引用定义 |
| /design-shotgun | [HTML](design-html-doc.md#html-3-1)、可选参考的 [Review](design-review-doc.md#review-3-1) | `approved.json` 与 `variant-<LABEL>.png` | 最终批准严格回读后交付准确目录和图片；下游按其来源规则读取 |
| /design-shotgun | 用户选定的正式 Plan | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 完整最终列表；`replace-mockups` 和严格 Plan 发布链 | 只在结尾选择写回 Plan 时执行；保留未涉及 screen |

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
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consumer | 上下文读取 | 根系统及已有 Plan 设计约束，只读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone / 本次写回的准确目标 | 仅在结尾选择 C 写回 Plan 后 | 准确写入目标及完整 Plan 快照 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 设计约束 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 用户明确确认的长期决定 | 入口载入规则；每次确认长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-shotgun | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="shotgun-branches"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成用户明确确认的长期决定时立即记录，再继续该步骤。新决定、改口、不适用和失败均按公共合同处理；Learning 在结束前处理。

```text
At any stage: confirmed durable decision → public capture immediately → resume that stage
Entry → existing public image capability check only / browser status / prior decisions / immediate decision rule / public UX
  → discover up to five approval candidates
       no design root / no approval files → choose an input without history candidates
       candidates → strictly read each before display → choose an input
       discovery / candidate read or parse error → report exact location and stop
Input choice:
  ├─ new / improve: project/system context + optional Plan background
  │    exact background path → strict read; otherwise canonical discovery → strict reads
  │    relevant content → prefill; none / all irrelevant / all declined → continue without Plan background
  │    discovery or strict-read error → report and stop, not missing background
  │    → five context items and variant count (default 3, up to 8; max two clarification rounds) → public Taste / discover up to ten prior approval records
  │         no records → continue with returned Taste and current context
  │         records → strictly read each as preference background only
  │         discovery / record read or parse error → report exact location and stop
  │    → entry design directory → concepts
  │    → concept changes (max two rounds) / add / drop → confirmed count/cost/briefs
  │    → improve: obtain exact source → read/analyze → analysis into each confirmed brief
  │         analysis changes a confirmed choice → confirm the changed briefs
  │         failure → stop at source input and retain confirmed context / briefs
  │              supply readable image → obtain / read / analyze source
  │              explicitly switch to text exploration → generate from the confirmed briefs without source analysis
  │              stop → no further generation
  │    → public Generate and Inspect (reuse successful capability check) → show actual variants → public Board
  └─ Revisit: current disk images → read/check → confirm nonempty original-label list → public Board
       regenerate → confirm reference use and briefs → new / improve generation path
public feedback / confirmed rejection Taste → final approval/read → approved Taste
  → iterate / recommend HTML / C: select exact Plan then publish complete mockups / done
       no applicable writeback target → retain approved images, report no writeback, recommend Plan
       C writeback changes behavior / interaction / visual constraints → explain CASE / prior engineering impact and give manual advice
  → learning → exact artifact handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 用户确认长期决定时立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，确认时立即记录 |
| 入口选择 | 入口展开 UX 规则后选择新探索、准确原图改进或 Revisit；无候选时继续选择其他输入，发现或候选读取、解析失败时报告准确位置并停止 | 两级发现、路径逆序取最多五个候选；每个展示候选先严格读批准，再让用户选择 | 三种路径均已取得同一 UX 规则；失败不当无历史，发现顺序不当批准时间证明 |
| 上下文 | 五项上下文和方案数量（默认三张，重要页面最多八张），最多两轮补问后明示假设 | 项目、系统和适用的可选 Plan 内容预填，不确定或冲突的内容在原有补问中澄清 | 生成前的输入、数量和费用决定不因轮数上限省略 |
| 可选 Plan 背景 | 只采用相关内容；无候选、全部不相关或全部不采用时继续独立探索 | 明确背景路径直接 read-published；否则沿用 Formal Plan 规范发现并逐份严格读取 | 不把背景路径当已确定的写入目标，不把文件名或时间当相关性证明 |
| Plan 背景读取失败 | 发现或严格读取失败时报告并停止 | 保留准确失败位置，不采用部分发现结果，不替换明确路径 | 错误不当缺席，不据此跳过严格读取 |
| 偏好与概念 | 应用入口 UX 规则；概念前读取 Taste 与最多十份批准背景；无记录时继续，发现或严格读取失败则报告并停止 | 引用公共 reader 逐份读批准背景；本入口准备 screen/date 目录；方案字体、配色和布局各自不同 | 五个选择候选与十份偏好背景用途分开；相似方案重做较弱项，不用偏好覆盖当前决定 |
| 概念调整 | 修改概念最多两轮；也可增减方案 | 更新完整列表和 briefs 后重新确认 | 没有真实生成批准不花费图片额度，轮数上限不是同意 |
| 原图获取 | 概念与 briefs 确认后、生成前，取得运行页面真实截图或用户准确图片 | 受管截图后复制 current.png；与生成目标重合的输入先留副本；实际分析写入每个已确认的完整 brief，分析改变已确认选择时重新确认改变的 brief | 实际读取像素，失败不采用旧同名文件 |
| 原图缺失 | 提供准确图、明确改为按已确认 briefs 做文字探索或停止 | 停在原图输入，保留已确认上下文与 briefs | 不声称已完成截图分析 |
| Revisit | 复用当前磁盘实际图片，不先生成 | 读图检查、原标签与路径确认后引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 首次重选不做新生成数量/费用确认；不宣称恢复上轮整套图，参考输入不新记批准 |
| Revisit 后再生成 | 先确认参考用途及完整 briefs | 再进入新探索或原图改进 | 不把任意新方案自动当原图 |
| 生成及更换原图 | 上下文、概念、数量／费用、完整 briefs、准确目录和原标签列表确认后执行公共生成检查（原图改进还需原图分析写入 briefs），复用本轮成功的能力检查 | 重生沿同一输入分析，同日原路径写入按公共规则覆盖原图；明确换图则重读重确认；检查后先展示实际图片再开 Board | current.png 不进比较列表、批准和 Plan；不拿旧失败图片作本轮结果 |
| 批准与 Taste | 消费公共真实返回后才进入结尾 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 成功结果不被后续失败撤销或重复写 |
| 结尾选择 | 迭代、推荐 HTML、写回 Plan 或结束 | 一次四选项；只有选择 C 后才确定准确写入目标并执行写回 | 背景 Plan 不是写回授权 |
| Plan output affects earlier reviews | 写回改变行为或设计约束时说明旧用例、工程结论的影响 | 按手动链给适用建议 | 只说明影响，Case 与工程评审由用户按建议运行 |
| Plan 写回 | 保留其他 screen，替换或确认移除后写完整列表 | 准确 Plan → 唯一修订 → replace-mockups → 发布/读回 | 正式 Plan 结构不变，交付真实结果 |
| 写回目标缺失 | 保留已批准图片，说明未写回并推荐 /plan | 只在选择 C 后检查准确正式 Plan；无目标不进入修订 | 图片保留，如实说明未写回 |

### Branch Paths

```text
长期决定 → 用户确认长期决定时立即记录，随后返回当前步骤
入口选择 → 入口展开 UX 规则 → 发现最多五个候选并在展示前逐份严格读批准 → 选择新探索、准确原图改进或 Revisit；无候选继续选择其他输入，发现或候选读取、解析失败则报告并停止
上下文 → 适用资料预填五项上下文，同时询问方案数量（默认三张，最多八张），最多两轮补问后明示假设
可选 Plan 背景 → 明确背景路径直接严格读；否则规范发现并逐份严格读 → 只用相关内容；无候选、全部不相关或全部不采用时继续独立探索
Plan 背景读取失败 → 报告准确失败位置并停止，不当缺席
偏好与概念 → 应用入口 UX 规则；概念前读取 Taste 并逐份严格读最多十份批准背景；无记录时继续，发现或严格读取失败则报告并停止
概念调整 → 修改概念最多两轮；也可增减方案
原图获取 → 概念与 briefs 确认后、生成前，取得运行页面真实截图或用户准确图片；分析写入已确认的完整 brief，改变已确认选择时重新确认
原图缺失 → 提供准确图、明确改为按已确认 briefs 做文字探索或停止
Revisit → 复用当前磁盘实际图片，不先生成
Revisit 后再生成 → 先确认参考用途及完整 briefs
生成及更换原图 → 上下文、概念、数量／费用、完整 briefs、准确目录和原标签列表确认后执行公共生成检查（原图改进还需原图分析写入 briefs），复用本轮成功的能力检查；同日原路径写入覆盖原图
批准与 Taste → 消费公共真实返回后才进入结尾
结尾选择 → 迭代、推荐 HTML、写回 Plan 或结束；只有选择 C 后才确定准确写入目标
Plan output affects earlier reviews → 写回改变行为或设计约束时说明影响，按手动链给适用建议
Plan 写回 → 保留其他 screen，替换或确认移除后写完整列表
写回目标缺失 → 保留已批准图片，说明未写回并推荐 /plan
```

<a id="shotgun-workflow"></a>

## Context, Concepts and Source Images

入口执行共享前言，并只执行 `DESIGN_SETUP` 中已有图片能力检查。随后在入口调用已有 `bun ${PARAX_ROOT}/bin/parax-browser.ts status`，保留 `available` 与 `reason` 供原图步骤使用；读取 `PRIOR_DECISIONS`（读法与[Prior Decisions](scripts/resolvers/gen-prior-decisions.md)相同），并在历史会话或输入选择之前展开现有 `UX_PRINCIPLES`，再区分新的视觉探索、以原图为依据的改进，以及 Existing Design Inputs 中的 Revisit。三者都可独立运行。新探索与原图改进先取得五项上下文：谁使用、要完成的任务、当前实现、进入和离开页面的用户流、空/加载/错误/长内容等边界状态。读取现有页面与组件、通过 `system check` 消费根 `DESIGN.md`，并按下述方式读取可选的 [正式 Plan](plan-doc.md#formal-plan) 背景（对应 gstack shotgun Step 1 自动读取 office-hours 资料预填）。已有资料预填，并在同一个上下文问题中询问方案数量（默认三张，重要页面最多八张，gstack `design-shotgun/SKILL.md.tmpl` Step 1）；补问最多两轮，随后明示仍未确认的假设；准确输入、生成数量和费用确认仍是生成前必需的决定。默认遵守既有系统，用户明确同意的偏离进入所有相关 briefs。

可选 Plan 背景沿用 [Formal Plan](plan-doc.md#formal-plan) 的项目目录与完整命名规则。用户或上游明确提供准确背景路径时，直接调用现有 `parax-plan.ts read-published` 严格读取该路径，不重新搜索；没有准确背景路径时，沿用既有规范候选发现，对候选逐份严格读取。从各自完整快照判断相关性，只将适用内容预填五项上下文，不把文件名、分支、时间或 mtime 当作相关性证明。不确定或相互矛盾的背景留给原有上下文补问，不自动合并冲突要求。没有候选、全部不相关或用户全部不采用时，直接根据当前项目资料和用户需求继续独立视觉探索。

候选发现、明确背景路径或候选严格读取失败时，报告准确位置并停止，不消费部分发现结果，也不把错误当成没有背景。背景路径与快照只供本轮资料消费；只有结尾选择 C 后才按 [Approved Result and Plan Writeback](#shotgun-publication) 确定准确目标。

`UX_PRINCIPLES` 的入口位置对应 gstack 主模板在 `DESIGN_SETUP` 之后、Step 0 之前读取的 `SECTION:doctrine`，新探索、原图改进和 Revisit 都使用同一份规则。在 `exploration` Section 形成概念和 briefs 时，按页面主要任务、信息层级、交互状态和用户流应用这些规则，不再次展开。概念形成前读取 `taste show`，并按本合同 [Taste](#shotgun-taste) 消费最多十份历史批准记录。

新探索或原图改进在上下文明确后、形成概念前，由本入口准备准确目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/<screen-name>-YYYYMMDD/`；`<screen-name>` 是描述当前页面的 kebab-case 名称，`YYYYMMDD` 使用本地当天日期。该目录在取得原图时用于 `current.png`，在生成时连同完整 briefs 和原标签图片列表交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；固定方案图片名和公共文件操作仍由它负责。同轮反馈与重新生成沿用该目录；Revisit 使用明确选中的原目录。同一天在原路径写入会立即替换该路径的图片：已经引用这些路径的 Plan 或其他产物看到的是新内容，旧批准不证明旧图片仍在（[Design Runtime](scripts/resolvers/gen-design-runtime.md) 的同路径覆盖规则）。

每个概念明确名称、主要布局和与其他概念的差异；每个方案的字体家族、配色和布局都必须不同，两个方案互换标题后仍能明显分辨，过于相似时重做较弱的一个（gstack `design-shotgun/SKILL.md.tmpl` Step 3a）。每个最终 brief 完整包含 screen、产品任务、内容和主行动、布局、响应式、字体、语义颜色、交互状态、无障碍与 motion、固定约束以及本方案的差异。把本轮数量、原标签和完整 briefs 一起确认；用户增减或修改概念后先更新并确认列表，再开始生成；修改现有概念最多两轮，未取得真实生成批准时不能因达到轮数上限而开始花费图片额度。原图改进在这一确认之后、生成之前取得并分析原图（见下文）。

用户明确表示“改进现在这个页面”时，在上下文阶段确认准确页面 URL 或用户提供的准确原图；概念、数量／费用和 briefs 确认之后、生成之前，再截取或读取该原图（对应 gstack `design-shotgun/SKILL.md.tmpl` Step 3c）。使用运行中页面时，使用入口开头 `parax-browser.ts status` 的结果，可用时 `goto "<exact-current-url>"`，消费 snapshot 确认当前页面和状态，再截图。浏览器截图先写入其既有受管路径，成功后复制到本次设计目录的固定输入 `current.png`：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-browser-input-png>" || exit $?
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

`<exact-browser-input-png>` 使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-current.png`。复制后实际读取 `$_DESIGN_DIR/current.png`，确认文件可读且画面确实对应本次目标；命令失败时旧同名文件不是本次截图。用户直接提供图片时，先读取其准确路径；若该输入 PNG 与本轮 `variant-<LABEL>.png` 目标重合，生成前先复制到 `current.png` 并读取副本，保留与目标分离的原图。该路径来自用户明确选定的输入。

画面分析必须来自实际图片内容，包括总体布局、可见内容、层级、颜色、字体特征、间距和对齐，以及用户要求保留与修改的部分。不能确定的精确字体和数值按观察或待确认项表达。把分析内容本身连同原图准确路径、明确修改要求和保留约束写入每个已确认的完整 brief；分析导致已确认的选择需要改变时，展示改变后的 brief 并重新确认，否则直接进入生成；只写一个图片路径不算完成原图消费。原图读取或分析不能完成时停在原图输入，让用户提供可读图片、明确改为按已确认 briefs 做文字探索或停止，不把文字猜测称为已经分析的截图。

这条链对应上游 `evolve` 的“实际截图分析 → 分析加修改要求 → 生成新图”。把完整分析、原图路径、修改要求及保留约束交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的现有图像输入，不假定路径文字本身会成为图片附件。所有方案都以这份分析为基础，保留既有布局结构并施加各自确认的修改；用户明确要求改变结构时以该决定为准。

原图获取成功后，当前一轮保持同一输入和画面分析。重新生成在该分析、原 briefs 与已确认反馈上更新要求，仍使用当前原标签和相同 Board reload 链；不重新截取已经变化的页面或把某张新方案自动当成原图。用户明确更换原图时重新执行原图读取、分析和 brief 确认，再生成。`current.png` 和浏览器输入截图不进入 `compare --images`、ratings、批准或 Approved Mockups。Revisit 在首次比较时直接检查用户确认的已有图片列表；用户随后要求重新生成时，先确认这些图片的参考用途和完整 briefs，再进入新生成或原图改进步骤。

浏览器不可用、页面不可达、需要登录、截图失败、复制失败或图片读取失败时，报告实际位置，保留已确认的上下文与 briefs，停在原图输入；用户可以提供准确图片、明确改为按已确认 briefs 做文字探索或停止。两轮上下文补问上限不会把缺失原图转换为已完成。生成后的检查、失败项处理、Board、Taste、批准和可选 Plan 写回沿用下文的公共流程；完成共享 Learning 处理后，交付批准目录、准确 PNG、确认反馈及实际已发布的 Plan 路径（若有）。

<a id="shotgun-existing"></a>

## Existing Designs and Revisit

Design Shotgun 的已有批准候选（对应 gstack shotgun Step 0 的 Session Detection）从当前项目 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/` 下两级深度内的 `approved.json` 发现。发现只列准确路径，沿用上游路径逆序展示最近五个候选的方式。每个展示候选都通过 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 `approval read <design-dir>` 取得严格批准结果，按日期、screen、选中方案和反馈摘要展示，再让用户选择要 Revisit 的准确目录或开始新探索；发现顺序不是批准时间排序的证明。设计根不存在或没有批准文件时表示没有候选；发现失败或已有候选读取、解析失败时说明准确位置并停止，不跳过错误后称没有历史。

Shotgun 的 Revisit 使用用户选定目录当前磁盘上的图片，不生成新图，首次重选不执行新生成的数量、费用和 brief 确认。列出该目录实际 `variant-<LABEL>.png`，读取并检查图片，展示原标签和准确路径，让用户明确确认要重新比较的非空列表后，再用 `compare --serve` 发布新 Board，进入同一反馈确认与批准流程。这是明确复用已有图片，不是本轮生成成功；图片可能来自不同次同日写入，不能仅靠旧 `approved.json` 或文件存在声称恢复了上次整套图片。

Revisit 复用的历史图片不构成本轮新批准，不写 approved Taste；需要新批准的视觉结果仍走正常选择和确认。明确选定的目录或图片不可读时报告实际错误并停在该输入。上游 Plan 只作为背景读取（见本合同 Context, Concepts and Source Images）。

<a id="shotgun-visuals"></a>

## Visual Generation and Approval

上下文、概念、数量／费用和完整 briefs 已确认（原图改进还需原图分析已写入 briefs），准确设计目录及原标签列表就绪后，将这些输入传给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 shotgun 分支，执行已有 Generate and Inspect；后续组合复用本轮已成功的能力检查。Revisit 传入选定的准确原目录及已经读图检查并明确确认复用的列表，不先生成；明确要求再生成时才进入生成路径。

本 Skill 提供本次一至八张、默认三张的实际列表；概念之间的字体家族、配色和布局要真正不同。具体串行生成、当前成功判定、失败项移除、原标签保护、Board、feedback、批准和恢复全部按公共合同。全部保留图片完成检查后、打开 Board 前，在对话中逐张展示实际图片并报告本轮成功/失败情况；展示不是另一次选图问题，选择仍在公共 Board 流程中完成。

原图改进持续使用同一已读原图分析；用户明确换图时重新完成本 Skill 的输入确认。`current.png` 是输入，不进入方案列表、批准或 Approved Mockups。最终消费准确 PNG 与确认反馈，进入本 Skill 的结尾选择。

<a id="shotgun-publication"></a>

## Approved Result and Plan Writeback

Design Shotgun 在本轮图片批准及 approved Taste 严格消费后，独立运行时用一次 AskUserQuestion 提供四个选项（gstack `design-shotgun/SKILL.md.tmpl` Step 6）：A 继续迭代，按用户的具体反馈回到公共生成与 Board 流程，重新完成反馈确认和批准；B 推荐 `/parax:design-html`；C 写回 Plan；D 结束。只有选择 C 才执行下述写回；即使此前把 Plan 当作背景读取，也不能视为获得写回同意。在选择 C 后，才按 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `standalone` 模式明确本次写回的唯一 `PLAN_FILE`，消费该规则通过 `read-published` 取得的完整 `PLAN_SNAPSHOT`；没有适用正式 Plan 时，保留已批准图片，说明本次没有写回并推荐先运行 `/plan`。取得准确目标及严格快照后，依次 `prepare-revision` 并保留返回路径、`read-revision`，再使用 `replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT"`。输入结构直接引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)，提供保留、替换或经确认移除后的完整最终列表。它消费最新严格 Plan 快照，不用仅含本次图片的局部列表覆盖其他 screen；写后立即 `read-revision`，再 `publish-revision` 和 `read-published`。这项直接消费沿用既有 Plan 结构和发布流程。选择 B、D 或完成 C 后执行本轮适用的 Learning 处理，再交付准确产物路径；选择 A 回到当前视觉流程继续。

获准写回若改变已有流程、交互或视觉约束，交接时说明对同一 Plan 的 CASE 和旧工程结论的实际影响，按 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow) 给适用建议。只发布本入口获准的完整图片列表。

<a id="shotgun-taste"></a>

## Taste

Taste 的结构、算法、命令、读写、确认和失败规则由 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 及其正式依赖负责。

概念形成前读取 `taste show`，同时按 Existing Designs 的两级发现范围、路径逆序读取最多十份 `approved.json`，逐份调用公共 `approval read <design-dir>`。从真实选择与确认反馈提取偏好背景，与 profile 返回的信息一起用于本轮概念；发现和严格读取的失败边界与上文相同。这十份记录只用于偏好背景，不同于入口供用户选择的五个候选。

公共反馈过程按真实确认处理拒绝；最终批准严格回读后处理批准，再消费实际返回结果。本次请求与强偏好冲突时，向用户说明冲突并按本次请求继续（gstack `design-shotgun/SKILL.md.tmpl` Step 2）；读取旧输入不冒充本轮新的批准。

本 Skill 用这些结果回到当前视觉循环或进入结尾选择，不用 Taste 代替图片批准。

<a id="shotgun-recovery"></a>

## Failures and Recovery

可选 Plan 背景没有候选、全部不相关或全部不采用时继续独立探索；发现或严格读取失败则报告并停止，不转成无背景出口。源图无法取得时停在本 Skill 的输入步骤，由用户提供准确图片、明确切换文字探索或停止；补问轮数上限不代表缺失原图已经完成。

公共生成、反馈、Taste、批准失败及无图出口直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；提问与上下文引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)。已成功的产物保持各自结果，新调用重新进入入口；公共步骤内部的未完成读写按其合同处理。

<a id="shotgun-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-shotgun/SKILL.md.tmpl`，Section 为 exploration、feedback-and-approval。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

<a id="shotgun-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests。

本 Skill 验证自己的接线与业务：入口仅查图片能力，完整输入确认后才生成检查并复用本轮成功的能力检查；图片与浏览器能力分别取得真实结果；UX 规则在历史会话或输入选择前展开，新探索、原图改进和 Revisit 均使用，概念阶段不重复展开；适用资料预填五项上下文、同一问题询问方案数量及最多两轮补问；可选 Plan 背景无候选、全部不相关或全部不采用时继续独立探索，明确背景路径直接严格读取且不重新搜索，发现或读取失败停止、不消费部分结果；只有结尾 C 才确定准确写回目标及严格快照；五个选择候选与最多十份只读批准背景用途分开；展示候选先逐份严格读批准再供选择，无候选或无批准背景记录时正常继续，发现或读取失败停止；准确目录和图片列表进入公共步骤；Revisit；原图在概念与 briefs 确认后、生成前截取或读取，真实分析进入已确认的完整 brief，分析改变已确认选择时重新确认；获取、读取或分析失败时停在原图输入，由用户补图、明确改为按已确认 briefs 做文字探索或停止；同日原路径重新生成覆盖原图，已引用这些路径的 Plan 看到新内容；概念差异、修改最多两轮和数量确认；视觉结果/Taste 的真实消费；首次 Revisit 不生成且不重复生成确认；Board 前展示实际保留图片；结尾四个选择与收尾；仅经批准且有准确正式目标时写回 Plan，保留其他 screen，无目标不伪造写回；写回确实改变行为、交互或视觉约束时说明 CASE 和旧工程结论的实际影响，只给手动建议。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Shotgun context and doctrine | `design-shotgun/SKILL.md.tmpl:59–63、97–156、189–230`；`design-shotgun/sections/doctrine.md.tmpl:1` | [Context, Concepts and Source Images](#shotgun-workflow) | UX 规则在入口、历史会话或输入选择前展开；规划资料只预填适用背景；五项上下文与方案数量、至多两轮补问、Taste、具体差异、概念修改至多两轮和生成前完整确认 |
| Screenshot evolution | `design-shotgun/SKILL.md.tmpl:129–137、232–277`；`design/src/evolve.ts:13–53、109–148`：current.png、实际截图分析后生成 | [Context, Concepts and Source Images](#shotgun-workflow) | 概念确认后、生成前（对应 Step 3c）通过现有 Browser 受管截图再复制到设计目录；主宿主读取像素后将分析与修改要求写入已确认 brief，交给既定 Codex imagegen 文本接口；失败停在原图输入 |
| Shotgun input and output | `design-shotgun/SKILL.md.tmpl:63–85、149–175、308–339`：批准路径候选、Revisit 已有图片、Taste、公共批准和调用方消费 PNG | [Existing Designs and Revisit](#shotgun-existing)、[Approved Result and Plan Writeback](#shotgun-publication) | 对齐目录发现后严格读取批准，按日期、screen、选中方案和反馈摘要展示；Revisit 读取实际 PNG，并按公共构建确认复用列表；Plan 四列写回作为结尾提问中的一个选项，选择 C 后才确定准确写入目标；发现次序不作批准时间证明 |
| Taste consumption | `design-shotgun/SKILL.md.tmpl:149–175`：概念前同时读 profile 和最多十份批准记录 | [Taste](#shotgun-taste) | 两类信息都作为概念背景；记录使用既有严格 reader，不跳过损坏；字段、计数、权重和写入引用 Design Runtime |
| Design directory | `design-shotgun/SKILL.md.tmpl:179–188`：screen 的 kebab-case 名与本地日期 | [Context, Concepts and Source Images](#shotgun-workflow) | 本入口准备准确目录；公共视觉消费该目录，Revisit 沿用所选原目录 |
| Shotgun concepts and ending | `design-shotgun/SKILL.md.tmpl`：Step 3a 反收敛硬要求；Step 6 四选项提问；Step 3d 先展示图片 | [Context, Concepts and Source Images](#shotgun-workflow)、[Visual Generation and Approval](#shotgun-visuals)、[Approved Result and Plan Writeback](#shotgun-publication) | 字体家族、配色、布局都不同；结尾一次提问，写回 Plan 作为选项；图片先在对话中展示 |


### Template and Command Mapping

两侧都使用 tier 2，前言内容各自归所属动态合同。图片后端使用既定 Codex `$imagegen`；串行生成、严格批准和 Taste 执行归既有公共工具，Plan 写回使用现有 TS 修订接口。

| Upstream Entry | Shotgun Entry | Ownership and Timing |
|---|---|---|
| `PREAMBLE` | 同名占位 | 公共入口 |
| `SECTION_INDEX:design-shotgun` | 同名占位 | exploration、feedback-and-approval 两个分段 |
| `DESIGN_SETUP` | 同名占位 | 入口只执行已有图片能力检查；完整输入就绪后执行已有生成检查，Revisit 先读现有图片 |
| 页面探测与 `$B` 截图 | 既有 `parax-browser.ts status`、goto、snapshot、screenshot | 入口取得浏览器能力（参考 DESIGN_SETUP 同时准备浏览器），原图步骤在概念确认后取得准确页面与实际截图 |
| `SECTION:doctrine` 中的 `UX_PRINCIPLES` | 主模板入口的 `UX_PRINCIPLES` | 图片能力检查之后、历史会话或输入选择之前展开，随后供三种输入路径使用 |
| 主模板 Step 0–3 正文 | `SECTION:exploration` | 已有输入、五项上下文、Revisit、概念和生成确认，以及确认后的原图分析 |
| `TASTE_PROFILE`、`BIN_DIR` 下的 `gstack-taste-update` | `taste show` 与 Design Runtime 的 Taste 步骤 | 概念前读取 profile；确认拒绝或批准后处理真实结果 |
| Step 2 的最多十份 `approved.json` | 两级目录发现与既有 `approval read` | 概念前读取近期批准背景，只作偏好背景 |
| `DESIGN_SHOTGUN_LOOP` 与生成步骤 | `SECTION:feedback-and-approval` 中的 `DESIGN_RUNTIME:shotgun` | 传入已确认的准确目录、完整 briefs 和当前原标签列表，复用本轮成功的能力检查；Revisit 传已检查并确认的现有图片列表 |
| 直接读 `DESIGN.md` | `DESIGN_SYSTEM_POLICY:consumer` | 形成 brief 前只读 |
| office-hours 背景读取 | Formal Plan 既有规范发现与 `read-published` | 只采用适用背景；无候选、全部不相关或全部不采用时继续；准确路径直接严格读，发现或读取错误停止 |
| Step 6 的 Save to plan | `PLAN_SELECTION_POLICY:standalone` 与既有 Plan 修订发布链 | 只有结尾选择 C 后才取得准确写入目标及严格快照，随后写完整 mockups 列表、发布并回读 |
| 前言的 Cross-session decisions | `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；长期决定确认时立即记录 |
| 结束前处理可复用经验 | `CAPTURE_LEARNINGS` | 只在完成结果之后处理经验 |

上游 `find ... approved.json` 对应本合同的五个选择候选、最多十份偏好背景及公共 `approval read`，两种消费不能互相代替；`cat DESIGN.md` 对应严格系统 reader。上游运行页面截图和 `$D evolve` 对应概念确认后的准确 URL、受管截图、`current.png`、实际像素分析，以及写入分析后的 briefs。生成与重试按 Design Runtime 执行既定串行调用；图片先展示，再比较。结尾选择写回 Plan 时，依次读取、准备修订、写完整 mockups 列表、发布并回读，字段结构只引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)。
