# Design HTML Contract

本合同只定义 `/parax:design-html` 的来源选择、分析、页面生成、预览反馈、系统导出与成品交付。它可独立消费 Plan、图片、旧原型或描述，不要求先完成 PDR；不改变生产者的业务合同，也不写 TODOS.md。

<a id="html-1"></a>

## Scope and Rules

1. 只保留实际 gstack 与 ParaX 已确定合同定义的业务。发现业务逻辑、缺陷、场景冲突时，说明证据、原因和影响，不自行增加机制、场景、产物、字段或默认分支。
2. 做完整方案的最小实现；不漏功能，也不为一处问题新建一套框架。最终依据是实际实现，不是长文看起来完整。
3. 对齐产物目录、命名、固定结构和字段、reader/writer、上游产物消费、执行骨架和业务接线时机；公共动态构建仅引用自己的合同。自然语言散文按实际接线表达，不机械翻译或复制上游产品定位。
4. ParaX 面向需求或任务的实现，使用技术维度和检查清单；不引入人物、角色、专家、角度、视角体系。
5. 判断某个函数是否真被生产流程使用，只看正式 Skill、生成器、CLI 和库的调用。只被单元测试/E2E 引用的生产函数仍是孤儿候选；测试自身的 helper、断言和文件也要核查。
6. 遵守项目代码和注释规范；完整读取将修改的文件再改。中文注释，英文代码、日志、错误、断言和固定机器结构；语义正文跟随用户语言。函数 JSDoc、每参数的 @param、控制语句大括号和最短有效 import 按既有规则执行。
7. 测试按业务先后与职责拆分，不把不同职责塞成长付费链，不把提示正文或网页路径误当文件操作，不靠不断加时或改提示碰运气。
8. 原 Plan/PDR 的固定结构不因旧消费者而改变。Codex `$imagegen` 后端和认证边界不变；gstack 只读；不做 gbrain、iOS、额外 hook、权限系统或宿主发布工具。
9. 沿用[PDR Alignment](plan-deisgn-review-doc.md#upstream-alignment) 的通用对齐办法：先读对应上游完整步骤，再记录“上游依据 → 对齐内容 → 有意适配 → 生产者/消费者 → 执行时机 → 验证”。正常对齐直接落实；只有需要增加业务或改变已确认规则的真实冲突才单列，不让用户重复决定是否遵守上游。
10. 开发过程不用 Agent、Workflow 或 worktree，不新建分支；生产 Skill 中的独立核对机制与当前开发会话的工具授权分开。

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
| /plan、PDR、经批准写回的 Shotgun | /design-html | 正式 Plan 完整快照及 Approved Mockups 准确 PNG；`read-published` 后另读图 | 仅实际采用的 Plan/图进入来源字段，不改 Plan |
| /plan-review | /design-html | Plan Direction；`latest` 后 `read` | 本次采用正式 Plan 时在分析前读取；none 可继续，错误不当缺席；不加入十字段 |
| Consultation、Shotgun 或 PDR 设计目录 | /design-html | 五字段 `approval read` 和准确 PNG | 与 Plan 行是不同来源，冲突先确认，不互相替换 |
| Consultation 或获准导出的入口 | /design-html | 根 DESIGN.md；`system check` | Setup 读全文；Plan 提案不是根文件；已有系统不提出导出 |
| /design-html | evolve 或用户选作参考的 /design-review | finalized.*、十字段 finalized.json；`finalized read` | 元数据与实际源码一起读；组件源码不是运行页面或批准图 |
| 用户 | /design-html | 准确 PNG、旧原型或自由描述 | 可独立使用，不伪造 Plan、approval 或历史身份 |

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
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | 既有 UX 输出 | 输入分析前 | 本页任务、信息层级与操作约束 |
| [gen-design-html-policy](scripts/resolvers/gen-design-html-policy.md) | 无参数；当前页面及准确来源 | 输入识别至生成、预览和交付 | 实际成品、来源记录及交付选择 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | html | 输入读取与 Save 阶段 | 系统约束及适用的根文件导出 |
| [gen-plan-selection-policy](scripts/resolvers/gen-plan-selection-policy.md) | standalone / 准确已有 PLAN_FILE | 本次使用正式 Plan 时 | 完整正式快照 |
| [gen-browser-capability-probe](scripts/resolvers/gen-browser-capability-probe.md) | 由 HTML Policy 内嵌 | 公共合同规定的浏览器操作前 | 真实可用结果及公共失败出口 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 页面实现适用约束 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md) | 长期用户决定 | 成品保存回读后 | 实际保存结果 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-html | 结束前 | 适用经验 |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="html-flow"></a>

## Flow and Branches

```text
Entry → public preamble / UX → Design HTML Policy source selection and readers
  → exact page and source check → applicable Plan Direction → page-specific analysis
  → Plan-driven requirements / Freeform question / real pixels / full old source
  → implementation description → patterns and page content → public generation / preview / feedback
  → applicable public system export → finalized write/read → Copy / Iterate / Done → handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 来源路由 | 准确来源优先，否则引用公共 A/B/C | 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)；需要另一入口时只推荐 | 发现不等于采用；不强制先 PDR |
| 任务冲突 | 来源不是同一页面时先决定 | 展示准确路径和目标，未确认不拼接 | 不替换 Plan 的准确图 |
| 页面名称 | 缺 screen 时确认，一次只做一页 | 使用本轮明确页面名 | 不自动扩成站点实现 |
| 正式 Plan | 仅采用 Plan 的本轮读取 Plan Direction | 严格快照；方向 none 继续，错误报告 | 只消费接受范围，不把方向扩进 metadata |
| 背景系统 | 根系统与 Plan 提案按真实含义使用 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 并消费完整正文 | 提案不是根文件；真实错误不当缺席 |
| 具体分析 | Plan 提取需求；Freeform 一问；图片看像素；evolve 读完整源码 | 形成本页实现说明和排版选择 | 不从路径、元数据或 bundle 存在推断理解 |
| 页面生成 | 实际 patterns/API 与本页内容、视觉要求结合 | 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)，局部编辑保留用户改动 | 不额外接应用路由、不新增 provider |
| 预览与交付 | 公共浏览器、组件、反馈轮次和 Copy 批准不另定义 | 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 实际返回进入下一阶段，未验证不说通过 |
| 系统导出 | 本入口 Save 阶段使用公共 html 模式 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 不要求先 Consultation，不覆盖公共最终确认 |
| 成品与后续 | 来源只记实际使用，成品可继续 evolve 或作明确选定参考 | 公共 write/read 后交付真实文件 | 不写 TODO，不自动运行 Review |

### Branch Paths

```text
来源路由 → 准确来源优先，否则引用公共 A/B/C
任务冲突 → 来源不是同一页面时先决定
页面名称 → 缺 screen 时确认，一次只做一页
正式 Plan → 仅采用 Plan 的本轮读取 Plan Direction
背景系统 → 根系统与 Plan 提案按真实含义使用
具体分析 → Plan 提取需求；Freeform 一问；图片看像素；evolve 读完整源码
页面生成 → 实际 patterns/API 与本页内容、视觉要求结合
预览与交付 → 公共浏览器、组件、反馈轮次和 Copy 批准不另定义
系统导出 → 本入口 Save 阶段使用公共 html 模式
成品与后续 → 来源只记实际使用，成品可继续 evolve 或作明确选定参考
```

<a id="html-3"></a>

## Upstream Artifact Boundary

PDR 的交接见 [Artifact Handoff](plan-deisgn-review-doc.md#pdr-23) 和 [Handoff and Exit](plan-deisgn-review-doc.md#pdr-24)。HTML 与运行页面 Review 不插入 PDR 的六阶段；推荐不等于自动执行，也不要求先完成某个设计入口。

正式 Plan 的 Approved Mockups 结构由 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 定义：

```markdown
## Approved Mockups

| Screen/Section | Mockup Path | Direction | Notes |
|----------------|-------------|-----------|-------|
| <screen> | <absolute-image-path> | <direction> | <constraints> |
```

正式 reader 返回 `screen`、`path`、`direction`、`notes`。正式身份是当前 PLAN_FILE 中的准确图片路径和文字约束；消费者不能要求恢复 run ID、CASE 身份或图片摘要链。

有正式 Plan 时通过现有 `parax-plan.ts read-published` 取得完整严格快照，同时消费需求、流程、设计系统提案、批准方向和批准图文字约束；不是只截一张表，也不是多次读取拼接不同版本。两个消费者不为读取而创建 Plan 修订，不直接 Edit 正式 PLAN_FILE。

批准图片目录通过 `parax-design.ts approval read <design-dir>` 读取。Plan 指向的准确图片不能被目录当前批准的另一张图替换。两者不一致时说明事实和影响，不自拟重绑定、历史复制或身份机制。同一 screen/day 的图片可能被后续写入覆盖；准确路径不能证明旧像素保留。读不到图或发现实际内容冲突时停止使用该视觉参考，不伪称读过原图。

根 DESIGN.md、TODOS.md 固定在项目根目录；其余项目产物使用 slug 状态目录。`designs/` 是当前工作区，不是按 Plan 留存历史的快照库。Shell 不管理正式 Plan、Review Log/Report、阶段任务 JSONL 的固定结构。

HTML 支持 Plan 之外的图片、原型、描述来源；Review 针对真实运行页面。这既有当前 ParaX 模板证据，也有 gstack 的独立入口证据。不得将“PDR 的后续选项”解释为“没有 PDR 就一律不能调用”。

PDR 评审设计计划，HTML 把选定设计做成页面，Review 检查运行页面。三个入口不自动串行，也不要求先运行 HTML 才能 Review。Consultation 和 Shotgun 的推荐与交接分别按各自合同执行。
消费者按自己的入口条件读产物，不因为生产者合同存在就要求先执行生产者。

正式 writer/reader 校验结构和实际文件，不替模型读取或理解正文、PNG 与运行页面。证据须分开：接口存在、生成文本要求调用、实际调用返回完整数据、模型实际消费内容、浏览器及真实模型行为。
不改上游 writer，不加身份、hash 或兼容层，不把路径存在或 reader 成功当作已完成语义消费。

<a id="html-3-1"></a>

## Source Readers

**Plan Direction**

- **产物：** `/plan-review` 的 Expansion 类模式写入 Plan Direction，格式见 [Plan Review Contract](plan-review-doc.md) 第六节。
- **读取：** HTML 本次使用正式 Plan 时执行现有 `parax-plan-direction.ts latest` 和 `read`；Review 不读取 Plan Direction。
- **消费：** 只把当前 Repo、Branch 最新一份中的 Vision、Accepted Scope 和理由当约束；Deferred、Skipped 不算批准范围，Reviewer Concerns 只作风险提示；none 时继续，命令失败不当作缺席。

**正式 Plan 与 PDR 批准图**

- **来源：** `/plan` 发布正式 Plan；
  `/plan-design-review`（`skills/plan-design-review/sections/review-sections.md.tmpl:191–225`）或经批准的 `/design-shotgun`（`skills/design-shotgun/sections/feedback-and-approval.md.tmpl:13–57`）写入 Approved Mockups
- **正式读取的结果：** 一次执行 `bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE"`（`bin/parax-plan.ts:832–865,1055–1057`），返回 `planPath`、完整 `body`、含 14 个需求节点的 `planBase`、`failureModes`、`engFailureModes`（[Plan Contract](plan-doc.md) 第十一节）、`implementationTasks`、`caseReport`、每行含 `screen/path/direction/notes` 的 `approvedMockups`、`proposedDesign`、`approvedDesignDirection`。
  返回中有 `caseReport` 不代表两个消费者必须运行 CASE。JSON 只包含选中行的图片路径；须另读该 PNG 才能取得像素
- **生成前怎样使用：** 输入识别时选准确 Plan 和适用页面；生成前结合需求、设计文字和该行路径的**真实图像**分析布局、颜色、字体与约束。没有选中适用图片时仍可从 Plan 生成（`plan-driven`）。只将实际使用的 Plan/图片路径记入 `source_plan`/`source_mockup`；
  不从候选推断，也不要求目录当前批准与 Plan 图相同（`gen-design-html-policy.ts:12–15,26,49–51,123–131`；`lib/plan-artifact.ts:270–282,828–863`）

**目录批准图**

- **来源：** `/design-shotgun` 或 `/design-consultation` 发布准确 screen/date 目录内的 `approved.json` 与批准的变体 PNG（`lib/design-artifact.ts:973–992`）
- **正式读取的结果：** `approval list` 仅发现候选；选定后执行 `bun ${PARAX_ROOT}/bin/parax-design.ts approval read "<exact-design-dir>"`，返回 `approved_variant`、`feedback`、`date`、`screen`、`branch`。
  reader **校验** `variant-<approved_variant>.png` 是 PNG，但不返回图片像素；还须另读准确图片
- **生成前怎样使用：** 生成前结合反馈和真实图像提取设计，将准确图片路径记入 `source_mockup`。目录当前批准与选定 Plan 行是不同来源，不相互替换（`gen-design-html-policy.ts:17–24,34–36,49–51`；`lib/design-artifact.ts:973–1003`）

**项目根 DESIGN.md**

- **来源：** `/design-consultation` 或先前获准导出发布项目根 `DESIGN.md`（`gen-design-system-policy.ts:39–66,106–129`）
- **正式读取的结果：** `bun ${PARAX_ROOT}/bin/parax-design.ts system check`：合法存在返回 `{status:"canonical",target,project,content,sections}`，包含八个固定节点；合法缺席返回 `{status:"missing",target}`；
  损坏或不可读是错误，不是缺席。若选定 Plan，`proposedDesign` 与 `approvedDesignDirection` 必须取自上述**同一次**快照
- **生成前怎样使用：** Setup/输入识别时将根系统正文和 Plan 特定方向用于生成；Plan 中的提案不是已发布的根系统。已有系统是约束，HTML 不提出导出；根系统缺席时的导出见[Section 5.5](#html-5-5)（`gen-design-system-policy.ts:134–157`；`gen-design-html-policy.ts:121–123`）

**旧原型或 HTML 成品**

- **来源：** 用户选定的旧原型或此前 `/design-html` 成品
- **正式读取的结果：** 先读实际完整源码；若选定已发布成品，还执行 `bun ${PARAX_ROOT}/bin/parax-design.ts finalized read "<exact-design-dir>"`，返回 `{designDir,metadata,content}`。
  `finalized list` 虽严格读取每个候选，**列候选不等于模型已选定并分析内容**。用户直接提供的原型不强制有 metadata
- **生成前怎样使用：** evolve 改动前理解旧源码、保留用户修改；历史 Plan/图只在本次实际读取并继续采用时才沿用。保存并重新读取新的 `finalized.*` 和十字段 `finalized.json`（`gen-design-html-policy.ts:37–40,52–54,136–139`；
  `lib/design-finalized.ts:147–233`）。`finalized write` 校验来源文件及元数据形状；`source_plan` 检查和 `source_mockup` 图片检查不能证明页面真的按 Plan 或图片生成

**用户提供的图片或描述**

- **来源：** 用户直接提供的 PNG 或自由描述
- **正式读取的结果：** 读取选中 PNG 的真实像素，或消费用户的实际文字；不伪造批准或 Plan 读取
- **生成前怎样使用：** 生成前分析输入，只用既有 mode/十字段元数据记录实际来源；未使用的来源写 null（[Section 4.1.2](#html-4-1-2)；`gen-design-html-policy.ts:51–52,123–131`）

<a id="html-4-1"></a>

## HTML Artifacts

成品及元数据接口引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)。本 Skill 只提供本次真正采用的来源、页面语义和交付选择，消费 writer/readback 返回的实际文件及完整内容；不复制十字段 schema、枚举、默认值、轮数或命名算法。

来源事实必须准确：用户直接给图不等于已有 PDR 批准；只看候选不等于采用；未知历史来源不从文件名猜。使用旧原型时完整读取源码并保留用户改动，选择正式成品时还读取其元数据；metadata 失败不当成没有 metadata。

<a id="html-4-1-1"></a>

### File Format and Language

支持的 framework、语言、扩展名和依赖规则全部按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 及其正式 writer；本 Skill 将用户选择和实际代码交给该接口，不在这里给工具增加新框架、字段或特殊出口。

<a id="html-4-1-2"></a>

### Source Mapping

本次实际读过并采用的 Plan、PNG 与旧源码进入公共成品输入；未使用的来源不补记录。模式、空值、迭代计数和重新读取按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)。交给 Review 的是实际成品与元数据，不是新批准图或运行截图。

<a id="html-4-4"></a>

## Discovery and Source Boundaries

准确来源与默认发现的 A/B/C 路由、evolve 条件和来源错误处理由 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 定义；正式 Plan 的选择接口由 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 定义。

本 Skill 核对发现的来源是否服务同一页面/任务，冲突时展示准确路径和目标并取得决定，未确认不拼接。Plan 记录的准确图片不被目录当前批准静默替换。当前背景缺哪一项就如实说明，不自造来源或新增自动匹配机制。

<a id="html-4-5"></a>

## Writers, Readers and Consumption

| Source or output | Public contract | This Skill's responsibility |
|---|---|---|
| 正式 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 与 [Plan Contract](plan-doc.md) | 只消费本次选定的完整快照，按适用行另读 PNG；不为读取创建修订 |
| 目录批准图片 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 用准确返回的目录、选择和 PNG；真实读图，不静默换掉 Plan 图片 |
| 根设计系统 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 当前页面分析/审查使用完整内容，不把 Plan 提案当根文件 |
| 本入口公共输出 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 传入本轮真实语义和证据，核对实际返回及后续消费；不以 reader 成功证明模型已理解 |
| HTML 成品交接 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 实际源码和元数据进入 evolve 或用户选定的 Review 参考，不自动串行 |

<a id="html-5-1"></a>

## Execution Stages

```text
Entry → existing preamble and UX rules
  → Design HTML Policy: source selection and exact readers
  → current page context + applicable Plan Direction
  → Design HTML Policy: analysis, layout, framework, generation, preview and feedback
  → applicable Design System Policy output
  → Design HTML Policy: finalized write/read and delivery choice
  → applicable decision/learning capture
```

输入、公共预览、反馈、保存和交付的全部分支展开到 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 的 Flow / Branches；本 Skill 不再另写相反的截图宽度、组件预览、复制批准或浏览器失败规则。

<a id="html-5-3"></a>

## Input, Generation and Delivery

生成与交付直接引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)，不在 Skill 合同里重新定义公共实现与确认次数。

本 Skill 的业务接线保留：一次做一页，明确 screen 与准确来源；生成前真正读取正文、PNG 或旧源码。当前根 DESIGN.md 的系统约束和 Plan 中适用的设计要求进入同一次页面分析；提案不是已发布的根文件。

本次采用正式 Plan 时，调用已有 `parax-plan-direction.ts latest` 与 `read` 取得当前 Repo、Branch 最新方向，消费 Vision、Accepted Scope 和理由；Deferred/Skipped 不进入批准范围，Reviewer Concerns 作风险提示。none 时继续，命令失败不当缺失。该产物归 [Plan Review Contract](plan-review-doc.md)，不扩展 HTML 元数据。

来源选择、Pretext 策略、framework/language、实际页面生成、浏览器预览、反馈轮次、成品发布与 Copy/Iterate/Done 均由 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 提供。本 Skill 只把自己的准确输入传入，并让真实返回进入下一步；不从文件存在或保存成功推断页面已验证。公共 Pretext 打包引用 [Pretext Build](scripts/build-pretext.md)，不更换其版本或 fallback。

### Source Analysis and Page Content

来源识别后展示当前实际 mode、screen、视觉参考、Plan、适用 Plan Direction 与设计系统来源；不填不存在的来源。Plan-driven 从完整 Plan 提取界面需求、流程、目标用户、视觉感受、内容结构与约束。Freeform 用一次提问取得用途和受众、视觉感受、内容结构与喜欢的参考网站；已有答复直接消费。图像输入用真实像素分析，不换图片 provider。

分析结果是一份实现说明：颜色 hex、字体家族/字重、间距尺度、组件清单和布局类型。排版策略以公共合同提供的 Pretext 分类与真实 API 为准；DOM/Canvas 是渲染选择，不替代排版分类，加载 bundle 不等于实际排版。生成阶段读取既有 Pretext patterns，再把本页分析映射到实际 API；不另起验收清单。

本页的内容与设计保持以下业务要求（上游 `design-html/SKILL.md.tmpl:266–290,434–454`）：来自已选系统或分析的 CSS 变量、真实字体、语义 HTML5 地标、适用的响应式文本重排、ARIA/标题层级/focus-visible、可编辑文字及编辑后的重新排版、容器尺寸变化后的排版、暗色与减少动效、真实内容。Vanilla 的字体用 `<link>` 加载，并在首次 `prepare()` 前等待 `document.fonts.ready`；文字使用 `contenteditable`、MutationObserver 和容器 ResizeObserver。公共 bundle、framework、API 和预览实现不在此重定义。

不用与来源无关的默认紫蓝渐变、三列特性格、全部居中、装饰 blob/波浪/几何图、图库占位、未经设计的 Get Started/Learn More、默认圆角投影卡片、emoji 装饰、通用评价区或左文右图 hero。用户明确提供的方向和设计系统是实际输入，不因为检查清单而擅自替换。视觉保真优先于代码简洁，一次一页，局部迭代保留用户修改；不借依赖安装自动接入应用路由。

需要先去另一个设计入口时只给准确推荐，不自动嵌套。成品被用户选为 Review 参考时，按 [Review Readers](design-review-doc.md#review-3-1) 交付实际正文与元数据。

<a id="html-5-5"></a>

## Design System Export

在本入口 Save 阶段引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 html 模式，提供实际页面中的系统语义，消费准确根目标与严格回读结果。是否提出导出、预览、批准、保留、写入与失败规则全部按公共合同，不保留“跳过公共最终确认”的覆盖条款。

[Consultation](design-consultation-doc.md#consultation-system) 是另一种根系统生产者，不是此步骤必须先运行的前置。

<a id="html-5-6"></a>

## Shared UX Rules

输入分析之前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的既有 UX 输出，把规则用于本页的用户任务、信息层级与操作。规则正文只定义在动态合同及其输出中，不复制到本 Skill，也不借引用修改 PDR 或 Shotgun。

<a id="html-6"></a>

## Excluded Behavior

不增加 run/session、CASE、身份摘要、历史副本、依赖清单前置、新 provider 或兼容入口。不修改上游 Plan，不写 TODOS.md，不把交付自动扩大为应用路由接入或后续 Skill 执行。

公共截图、框架预览、复制批准、系统导出及 Browser 出口直接按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Browser Capability](scripts/resolvers/gen-browser-capability-probe.md)，本合同不再保留与之相反的旧公共实现要求。

<a id="html-7"></a>

## Structure and Semantic Evidence

正式 TypeScript reader/writer 保证固定目录、字段、节点与更新位置；每条生产消费链仍须通过真实调用核对。

```text
已确认产物 → 目录/文件名 → 固定结构/字段 → 生产 writer → 严格 reader → 实际消费入口 → 调用步骤 → 对应正常/错误测试
```

正式产物的 TS 实现只做该产物需要的最小结构约束：固定位置、必需字段、合法类型、约定枚举、完整读取、指定节点更新和无关内容保留。本 Skill 不写 TODOS.md；[Design Review](design-review-doc.md#review-5-4) 的已有 TODO 收尾属于另一个入口。具体哪些字段可选、哪些值合法，来自已经核对的合同或上游，不能借“更严格”自创 schema。

正式 Markdown 的固定标题/节点、JSON/JSONL 结构由生产代码维护；模型提供语义内容。Shell 调用 CLI，不接管正式 Plan、Review Log/Report 或任务账本结构。不得让测试直接拼一个“正确 JSON”再绕过生产 writer 宣称写入链路已验证。

定向结构验证必须覆盖创建、读取、修改、再次读取和实际消费；修改断言同时检查目标节点确实改变、无关节点没有被改坏。错误输入检查真实退出和磁盘结果，不只匹配一句错误字符串。重跑/中断行为只验证已经定义的合同，不为测试新造状态或恢复机制。

<a id="html-7-2"></a>

### Semantic Boundary

TypeScript 可以保证结构、字段和更新位置，不能保证模型的设计判断一定正确、用户一定批准或截图与需求一定一致。语义需要实际输入、用户决定、浏览器证据和独立核对；模型说“已读、已检查、已批准”本身不算证据。

因此最终验收必须分开报告结构正确、流程正确、页面证据和模型语义。不能用一类通过覆盖另一类未验证，也不能承诺“大模型每次绝不出错”。

<a id="html-8"></a>

## Runtime and Host Wiring

主模板和既有 Section 只负责本 Skill 的业务触发点。公共调用逐项见 [Contract Dependencies](#dynamic-contracts)；前言、Section 展开、宿主产物、安装路径与构建验证分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

引用不增加占位、生成器或参数，不改公共 Context Recovery 名单、生成器消费者说明、代码或脚本。若接线要求现有接口没有的能力，先报告，不在 Skill 合同里另写工具实现。

<a id="html-9"></a>

## Verification

动态工具自身的验证以 [Contract Dependencies](#dynamic-contracts) 中的独立合同为准；本 Skill 只验证调用位置、真实输入、返回的实际消费，以及自己拥有的业务和产物交接。

测试按来源读取、用户决定、语义生成/观察、局部修改、正式发布、相邻交接与宿主消费分成短职责。正式 reader/writer 的输入输出要真实执行，模型是否读正文、看图、理解来源另保留真实事件；预制输入、免费替身与真实模型证据分开，不用元数据或测试名冒充完整执行。

免费与另获授权的必要付费在同一版完整通过两轮。timeout、stream error、error_max_turns、未跑、跳过、缺 transcript 与零断言都不算通过；失败保留，不自动重试或重跑前段补证据。隔离 HOME、PARAX_STATE_ROOT、TMPDIR 与夹具 cwd，真实认证边界不变。

<a id="html-9-7"></a>

## Scenario Verification

本 Skill 专属场景覆盖：准确来源、相关 Plan Direction、真正读图/正文/旧源码、生成语义、保留用户改动、实际来源进入公共成品输入、真实预览反馈结果和交付选择。

公共截图数量、组件预览、复制批准、系统预览确认、字段、路径算法和故障分支不在这里列第二套矩阵；验证本 Skill 是否正确调用并消费对应公共合同。直接交接只采用所需的最短生产者→消费者段，不提前验证其他 Skill 的完整业务，不把合成起点当作前序真实执行成功。

<a id="html-10"></a>

## Production and Test Reachability

改造每个生产入口时，列出本轮新建、修改、被替换的函数、参数、常量、类型、字段、CLI 子命令、resolver 和文件，并追踪真实调用：

```text
Skill/Section → resolver/生成产物 → CLI → library → writer/reader → 消费步骤
```

只有测试引用不算生产使用。没有真实生产调用的属于孤儿候选；先确认它是否是明确公共入口或被动态生成调用，不能单靠静态引用为零删掉它。确认本轮造成断接后同步清理，不保留一整套旧功能只为了旧测试。

测试也列出实际被运行的 test、helper、fixture、断言和对应业务。删除/替换业务后，清理由此失去作用的测试代码；不能有“看起来跑了，其实断言恒真”或从中间喂入绕过被测入口的验证。

反面例子同样明确：finalized 的 prepare/write/read/list 和audit report/baseline 接口由 CLI 使用；反馈/批准及视觉比较等共享能力继续按各自产消链保留。旧下游调用不作为恢复本轮两个入口旧 API 的理由；不能据个别孤儿函数断言共享整库都是孤儿。以当前磁盘代码和生成文本为准，不用滞后的图索引推断完成度。

孤儿审计只覆盖本次改动造成的断接与必要调用方，不清整个仓库或重构未授权下游；生产代码和测试 helper 分别以真实调用与有效断言为依据。

<a id="html-11"></a>

## Alignment and Boundary

业务依据保留本文件各段对应的上游来源；公共动态构建的适配与验证依据只引用 [Contract Dependencies](#dynamic-contracts)，不借上游对照重新改公共工具。

相同产物由生产者合同定义，消费者写明适用条件、准确 reader、实际内容如何进入判断，以及失败停在哪里。相同公共能力由动态合同定义，Skill 只写调用位置和语义输入输出。本文不记录旧修改经过、历史通过回执或未来修改公共实现的清单。

<a id="html-constraints"></a>

## Constraints

只调整本 Skill 和本合同明确的产物消费；共享与其他 Skill 的业务不顺带修改。直接 main，不用 Agent、Workflow、分支或 worktree；参考仓库只读，不读、复制或修改真实认证文件。实现、Browser、付费测试、提交和推送分别服从实际授权。本次合同整理不执行这些业务动作。免费与必要的获准付费场景在同一版完整通过两轮才验收；失败、未跑和未验证分别如实报告。
