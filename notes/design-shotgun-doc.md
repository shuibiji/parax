# Design Shotgun Contract

本合同只定义 `/parax:design-shotgun` 的视觉探索、原图改进、已有图片重选、Taste 和经单独同意的 Plan 写回。它不是 PDR 的七项评审，也不自动运行 HTML。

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
| /plan、/design-consultation | /design-shotgun | 正式 Plan 背景、根 DESIGN.md；Plan reader / system check | 有则读取并用于 brief；不把 Plan 的 Approved Mockups 图片新增为生成输入 |
| 已选设计目录 | /design-shotgun | 五字段 `approval read` 与准确 PNG | 只消费明确选中的来源；Revisit 明确复用当前磁盘图片，不宣称恢复旧轮次 |
| /design-shotgun | Consultation 和 Shotgun | `taste-profile.json`；`taste show` | Shotgun 按已确认拒绝或成功批准写；Consultation 只读，PDR 不因共享流程写入 |
| /design-shotgun | HTML、可选参考的 Review | `approved.json` 与 `variant-<LABEL>.png` | 最终批准严格回读后交付准确目录和图片；下游按其来源规则读取 |
| /design-shotgun | 用户选定的正式 Plan | Approved Mockups 完整最终列表；`replace-mockups` 和严格 Plan 发布链 | 只在结尾选择写回 Plan 时执行；保留未涉及 screen，不改变 /plan 的其他业务 |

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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | shotgun、实际原标签列表、完整 briefs | Setup、概念前 UX、视觉反馈与批准 | 准确 PNG、反馈、批准与适用 Taste 结果 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | consumer | 上下文读取 | 根系统及已有 Plan 设计约束，只读 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone / 准确目标 | 背景读取；选择 Plan 写回时 | 准确 Plan 快照 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 设计约束 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md) | 长期用户决定 | 批准及可选 Plan 发布回读后 | 实际保存结果 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-shotgun | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="shotgun-branches"></a>

## Flow and Branches

```text
Entry → public setup / prior decisions → exact approved input or new exploration
  → new: five context items → public UX and Taste input → distinct concepts
  → current-page improvement: exact URL/image → actual pixels and analysis → confirmed briefs
  → Revisit: current disk images → read/check → explicitly confirmed nonempty original-label list
  → confirmed count/cost/briefs → public visuals / feedback / Taste / approval
  → iterate / recommend HTML / explicitly publish complete Plan mockups / done → handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 入口选择 | 新探索、准确原图改进或 Revisit | 发现批准候选只供选择；选中后严格读并看图 | 无候选与读取失败分开，不自动选最近 |
| 上下文 | 五项上下文，最多两轮补问后明示假设 | 项目、系统和可选 Plan 作背景 | 生成前的输入、数量和费用决定不因轮数上限省略 |
| 偏好与概念 | 概念前 UX/Taste；不读 Prior Learnings | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)，方案字体、配色和布局各自不同 | 相似方案重做较弱项，不用偏好覆盖当前决定 |
| 原图获取 | 运行页面真实截图或用户准确图片 | 受管截图后复制 current.png；与生成目标重合的输入先留副本 | 实际读取像素，失败不采用旧同名文件 |
| 原图缺失 | 提供准确图、明确改文字探索或停止 | 停在输入步骤，保留已确认上下文 | 不声称已完成截图分析 |
| Revisit | 复用当前磁盘实际图片，不先生成 | 读图检查、原标签与路径确认后引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 不宣称恢复上轮整套图；参考输入不新记批准 |
| Revisit 后再生成 | 先确认参考用途及完整 briefs | 再进入新探索或原图改进 | 不把任意新方案自动当原图 |
| 生成及更换原图 | 完整列表和 briefs 确认后执行公共视觉 | 重生沿同一输入分析；明确换图则重读重确认 | current.png 不进比较列表、批准和 Plan |
| 批准与 Taste | 消费公共真实返回后才进入结尾 | 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 成功结果不被后续失败撤销或重复写 |
| 结尾选择 | 迭代、推荐 HTML、写回 Plan 或结束 | 一次四选项；只有写回选项修改正式 Plan | 背景 Plan 不是写回授权；不自动运行 HTML |
| Plan 写回 | 保留其他 screen，替换或确认移除后写完整列表 | 准确 Plan → 唯一修订 → replace-mockups → 发布/读回 | 正式 Plan 结构不变，交付真实结果 |

### Branch Paths

```text
入口选择 → 新探索、准确原图改进或 Revisit
上下文 → 五项上下文，最多两轮补问后明示假设
偏好与概念 → 概念前 UX/Taste；不读 Prior Learnings
原图获取 → 运行页面真实截图或用户准确图片
原图缺失 → 提供准确图、明确改文字探索或停止
Revisit → 复用当前磁盘实际图片，不先生成
Revisit 后再生成 → 先确认参考用途及完整 briefs
生成及更换原图 → 完整列表和 briefs 确认后执行公共视觉
批准与 Taste → 消费公共真实返回后才进入结尾
结尾选择 → 迭代、推荐 HTML、写回 Plan 或结束
Plan 写回 → 保留其他 screen，替换或确认移除后写完整列表
```

<a id="shotgun-workflow"></a>

## Context, Concepts and Source Images

入口先执行共享前言和图片后端与浏览器检查（`DESIGN_SETUP`），读取 `PRIOR_DECISIONS`（读法与[Prior Decisions](scripts/resolvers/gen-prior-decisions.md)相同），不读取 Prior Learnings（gstack shotgun 不读取），再区分新的视觉探索、以原图为依据的改进，以及 Existing Design Inputs 中的 Revisit。三者都可独立运行。新探索与原图改进先取得五项上下文：谁使用、要完成的任务、当前实现、进入和离开页面的用户流、空/加载/错误/长内容等边界状态。读取现有页面与组件、通过 `system check` 消费根 `DESIGN.md`，并按 Design Consultation 相同的方式读取上游 Plan 背景（对应 gstack shotgun Step 1 自动读取 office-hours 产物）；已有批准输入按上文 strict reader 和实际 PNG 顺序消费。已有资料预填，补问最多两轮，随后明示仍未确认的假设；准确输入、生成数量和费用确认仍是生成前必需的决定。默认遵守既有系统，用户明确同意的偏离进入所有相关 briefs。

在 `exploration` Section 中、写任何方案概念或 brief 前展开共享 `UX_PRINCIPLES`，按页面主要任务、信息层级、交互状态和用户流使用这些规则。`taste show` 在概念形成前读取。每个概念明确名称、主要布局和与其他概念的差异；每个方案的字体家族、配色和布局都必须不同，两个方案互换标题后仍能明显分辨，过于相似时重做较弱的一个（gstack `design-shotgun/SKILL.md.tmpl` Step 3a）。每个最终 brief 完整包含 screen、产品任务、内容和主行动、布局、响应式、字体、语义颜色、交互状态、无障碍与 motion、固定约束以及本方案的差异。把本轮数量、原标签和完整 briefs 一起确认；用户增减或修改概念后先更新并确认列表，再开始生成。

用户明确表示“改进现在这个页面”时，先取得准确页面 URL 或用户提供的准确原图。使用运行中页面时，使用入口开头 `parax-browser.ts status` 的结果，可用时 `goto "<exact-current-url>"`，消费 snapshot 确认当前页面和状态，再截图。浏览器截图先写入其既有受管路径，成功后复制到本次设计目录的固定输入 `current.png`：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-browser-input-png>" || exit $?
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

`<exact-browser-input-png>` 使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-current.png`。复制后实际读取 `$_DESIGN_DIR/current.png`，确认文件可读且画面确实对应本次目标；命令失败时旧同名文件不是本次截图。用户直接提供图片时，先读取其准确路径；若该输入 PNG 与本轮 `variant-<LABEL>.png` 目标重合，生成前先复制到 `current.png` 并读取副本，保留与目标分离的原图。该路径从用户明确选定的输入得出，不从目录残留图片自动选择。

画面分析必须来自实际图片内容，包括总体布局、可见内容、层级、颜色、字体特征、间距和对齐，以及用户要求保留与修改的部分。不能确定的精确字体和数值按观察或待确认项表达。把分析内容本身连同原图准确路径、明确修改要求和保留约束写入每个完整 brief，再展示并确认最终 briefs；只写一个图片路径不算完成原图消费。原图读取或分析不能完成时停在输入步骤，让用户提供可读图片或明确选择新的文字探索，不把文字猜测称为已经分析的截图。

这条链对应上游 `evolve` 的“实际截图分析 → 分析加修改要求 → 生成新图”。把完整分析、原图路径、修改要求及保留约束交给 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的现有图像输入，不假定路径文字本身会成为图片附件。所有方案都以这份分析为基础，保留既有布局结构并施加各自确认的修改；用户明确要求改变结构时以该决定为准。后端与宿主调用不在本 Skill 再定义。

原图获取成功后，当前一轮保持同一输入和画面分析。重新生成在该分析、原 briefs 与已确认反馈上更新要求，仍使用当前原标签和相同 Board reload 链；不重新截取已经变化的页面或把某张新方案自动当成原图。用户明确更换原图时重新执行原图读取、分析和 brief 确认，再生成。`current.png` 和浏览器输入截图不进入 `compare --images`、ratings、批准或 Approved Mockups。Revisit 在首次比较时直接检查用户确认的已有图片列表；用户随后要求重新生成时，先确认这些图片的参考用途和完整 briefs，再进入新生成或原图改进步骤。

浏览器不可用、页面不可达、需要登录、截图失败、复制失败或图片读取失败时，报告实际位置，保留已确认的上下文与 briefs，停在原图输入；用户可以提供准确图片、明确改选文字探索或停止。两轮上下文补问上限不会把缺失原图转换为已完成。生成后的检查、失败项处理、Board、Taste、批准和可选 Plan 写回沿用下文的公共流程；记录用户确认的长期决定（`CAPTURE_DECISIONS`）并完成共享 Learning 处理后，交付批准目录、准确 PNG、确认反馈及实际已发布的 Plan 路径（若有）。

<a id="shotgun-existing"></a>

## Existing Designs and Revisit

Design Shotgun 的已有批准候选（对应 gstack shotgun Step 0 的 Session Detection）从当前项目 `designs/` 下两级深度内、由 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 定义的设计目录中的 `approved.json` 发现。发现只列准确路径，沿用上游路径逆序展示最近五个候选的方式，不按 mtime 自动选中。每个展示候选都通过 `approval read <design-dir>` 取得 `date`、`screen`、`approved_variant`、`feedback` 和 `branch`，再让用户选择准确目录或新探索；发现顺序不是批准时间排序的证明。设计根不存在或没有批准文件时表示没有候选；发现失败或已有候选读取、解析失败时说明准确位置并停止，不跳过错误后称没有历史。

选用已有目录作为新探索的输入时，严格读批准，再读取它选中的实际 PNG，将确认反馈、图片中可确认的设计信息和本次用户要求合入 brief。复用输入不会自动产生本轮新批准或重复写 Taste。Design Consultation 不提供已有批准图或 Plan 图片的参考选择，gstack consultation 没有这一步。

Shotgun 的 Revisit 使用用户选定目录当前磁盘上的图片，不生成新图。列出该目录实际 `variant-<LABEL>.png`，读取并检查图片，展示原标签和准确路径，让用户明确确认要重新比较的非空列表后，再用 `compare --serve` 发布新 Board，进入同一反馈确认与批准流程。这是明确复用已有图片，不是本轮生成成功；图片可能来自不同次同日写入，不能仅靠旧 `approved.json` 或文件存在声称恢复了上次整套图片。

Design Shotgun 的已有目录输入按上文发现、严格读取五字段批准和实际 PNG 消费顺序执行。引用历史图片不构成本轮新批准，不写 approved Taste；需要新批准的视觉结果仍走正常选择和确认。明确选定的输入或图片不可读时报告实际错误并停在该输入。上游 Plan 只作为背景读取（见本合同 Context, Concepts and Source Images），不提供 Approved Mockups 中的图片作为生成输入，gstack shotgun 没有这一种输入。

<a id="shotgun-visuals"></a>

## Visual Generation and Approval

在数量、原标签和完整 briefs 已确认之后，引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 shotgun 分支；Revisit 则传入已经读图检查并明确确认复用的列表。

本 Skill 提供本次一至八张、默认三张的实际列表；概念之间的字体家族、配色和布局要真正不同。具体串行生成、当前成功判定、失败项移除、原标签保护、Board、feedback、批准和恢复全部按公共合同，不复制接口或另改上限。

原图改进持续使用同一已读原图分析；用户明确换图时重新完成本 Skill 的输入确认。`current.png` 是输入，不进入方案列表、批准或 Approved Mockups。最终消费准确 PNG 与确认反馈，进入本 Skill 的结尾选择。

<a id="shotgun-publication"></a>

## Approved Result and Plan Writeback

Design Shotgun 在本轮图片批准及 approved Taste 严格消费后，独立运行时用一次 AskUserQuestion 提供四个选项（gstack `design-shotgun/SKILL.md.tmpl` Step 6）：A 继续迭代，按用户的具体反馈回到公共生成与 Board 流程，重新完成反馈确认和批准；B 推荐 `/parax:design-html`，不自动调用；C 写回 Plan；D 结束。只有选择 C 才执行下述写回；即使此前把 Plan 当作背景读取，也不能视为获得写回同意。按已有选择规则明确唯一 `PLAN_FILE`，依次 `read-published`、`prepare-revision` 并保留返回路径、`read-revision`，再使用 `replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT"`。输入是[PDR Section 15](plan-deisgn-review-doc.md#pdr-15)的 closed `{"mockups":[{"screen":"...","path":"...","direction":"...","notes":"..."}]}` 对象，包含保留、替换或经确认移除后的完整最终列表。它消费最新严格 Plan 快照，不用仅含本次图片的局部列表覆盖其他 screen；写后立即 `read-revision`，再 `publish-revision` 和 `read-published`。这项直接消费沿用既有 Plan 结构和发布流程，不改变 `/plan` 的其他业务。

<a id="shotgun-taste"></a>

## Taste

Taste 的结构、算法、命令、读写、确认和失败规则由 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 及其正式依赖负责，不在本 Skill 重写偏好 schema 或权重公式。

调用位置：概念形成前读取；公共反馈过程按真实确认处理拒绝；最终批准严格回读后处理批准，再消费实际返回结果。当前用户决定优先，不能因偏好历史静默改变需求；读取旧输入不冒充本轮新的批准。

本 Skill 用这些结果回到当前视觉循环或进入结尾选择，不用 Taste 代替图片批准，也不增加与另一 Skill 绑定的身份。

<a id="shotgun-recovery"></a>

## Failures and Recovery

源图无法取得时停在本 Skill 的输入步骤，由用户提供准确图片、明确切换文字探索或停止；补问轮数上限不代表缺失原图已经完成。

公共生成、反馈、Taste、批准失败及无图出口直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)；提问与上下文引用 [Question Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)。已成功的产物保持各自结果，新调用重新进入入口；公共步骤内部如何处理未完成读写不在此覆盖，不增加恢复状态。

<a id="shotgun-hosts"></a>

## Runtime and Host Wiring

本入口的模板是 `skills/design-shotgun/SKILL.md.tmpl`，Section 为 exploration、feedback-and-approval。主模板与 Section 只负责本合同业务顺序及明确触发位置；实际公共调用见 [Contract Dependencies](#dynamic-contracts)。

前言、Section 指针/内联、父上下文、宿主字段、元数据、安装路径和生成检查分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。不在本合同复制构建器规则，也不修改公共消费者名单。

<a id="shotgun-tests"></a>

## Verification

公共工具自身验证直接引用 [Contract Dependencies](#dynamic-contracts) 的 Tests，不在本入口重写它们的 schema、算法或故障矩阵。

本 Skill 验证自己的接线与业务：五项上下文及最多两轮补问；准确批准输入与 Revisit；原图真实分析进入完整 brief；概念差异和数量确认；视觉结果/Taste 的真实消费；结尾四个选择；仅经批准写回 Plan 并保留其他 screen。

免费验证使用实际生成入口和生产 writer/reader 检查参数、退出、字段消费和无关内容保留；模型测试只覆盖实际提问、来源理解、提案或原图分析等窄职责，不以预制结果冒充真实执行。接口共用不能用另一 Skill 的通过替代本入口。免费与另获批准的付费在同一版各完整通过两轮；失败、跳过、缺事件不算通过，隔离与认证边界保持。

<a id="upstream-alignment"></a>

## Upstream Alignment

本表记录本 Skill 与实际使用的共享机制的上游依据。上游路径相对只读参考仓库 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；有意适配保留正文已定取舍，不授权新增业务。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Shotgun context and doctrine | `design-shotgun/SKILL.md.tmpl:97–156、189–230`；`design-shotgun/sections/doctrine.md.tmpl:1` | 本合同的输入、视觉、Taste 与发布 | 五项上下文、至多两轮补问、Taste、概念前 UX 规则、具体差异和生成前完整确认 |
| Screenshot evolution | `design-shotgun/SKILL.md.tmpl:129–137、232–277`；`design/src/evolve.ts:13–53、109–148`：current.png、实际截图分析后生成 | 本合同的输入、视觉、Taste 与发布 | 通过现有 Browser 受管截图再复制到设计目录；主宿主读取像素后将分析与修改要求交给既定 Codex imagegen 文本接口；失败停在原图输入 |
| Shotgun input and output | `design-shotgun/SKILL.md.tmpl:63–85、149–175、308–331`：批准路径候选、Revisit 已有图片、Taste、公共批准和调用方消费 PNG | 本合同的输入、视觉、Taste 与发布 | 对齐目录发现后读取批准和实际 PNG；保留 ParaX 明确选择、严格 reader、复用列表确认；Plan 四列写回作为结尾提问中的一个选项，发现次序不等于自动选择或时间证明 |
| Taste consumption | `design-shotgun/SKILL.md.tmpl` 的概念前偏好和批准后消费 | [Taste](#shotgun-taste) | 调用时机与结果用途由本 Skill 定义；字段、计数、权重和写入直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)，不重新定义算法 |
| Shotgun learnings, concepts and ending | `design-shotgun/SKILL.md.tmpl`：不读 Learning；Step 3a 反收敛硬要求；Step 6 四选项提问；Step 3d 先展示图片 | 本合同的输入、视觉、Taste 与发布 | 不读 Learning；字体家族、配色、布局都不同；结尾一次提问，写回 Plan 作为选项；图片先在对话中展示 |

<a id="shotgun-constraints"></a>

## Constraints

仅本 Skill 及上面列明的直接读写消费属于本合同。开发、授权、认证、代码风格、孤儿审计和隔离限制沿用 [Shared Constraints](plan-deisgn-review-doc.md#pdr-28)；测试按本入口职责独立验收，不运行其他 Skill 代替它。
