# Design Review Contract

本合同只定义 `/parax:design-review` 对真实运行页面的审查、获授权修复、复测和正式报告。Plan、批准图与 HTML 成品都是可选参考；没有 Plan 或没有先运行 HTML 不阻止独立审查。

<a id="review-1"></a>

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

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。不把 PDR 或其他 Skill 合同当成公共工具说明书。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、根系统、批准图和 HTML 成品都按各自生产者和本轮实际选择消费，不授权自动运行另一个 Skill。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| 运行中的应用 | /design-review | 真实 URL、页面截图和交互 | 审查主体；源码或参考图不能替代运行页面观察 |
| [/plan](plan-doc.md#formal-plan)、[PDR](plan-deisgn-review-doc.md#pdr-15)、经批准写回的 [Shotgun](design-shotgun-doc.md#shotgun-publication) | /design-review | 用户明确选定的 Plan 完整快照及适用准确 PNG | 仅作为可选参考；不创建 Plan 修订，不读取 Plan Direction |
| [Consultation](design-consultation-doc.md#consultation-visuals)、[Shotgun](design-shotgun-doc.md#shotgun-visuals) 或 [PDR](plan-deisgn-review-doc.md#pdr-15) 设计目录 | /design-review | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准结果及准确 PNG | reader 后另读图；不覆盖 Plan 来源，不创建批准或 Taste |
| [/design-html](design-html-doc.md#html-4-1) | /design-review | 用户明确选作参考的 finalized metadata 和实际源码 | 不默认寻找旧 HTML，不要求先跑 HTML，不视作批准目标图 |
| [Consultation](design-consultation-doc.md#consultation-system) 或获准导出的入口 | /design-review | 根 DESIGN.md；system check | Setup 读全文；Phase 2 仍实际提取页面系统，不用文档替代观察 |
| 先前 Design Review | regression | 准确旧 design-baseline.json；baseline-read | 核对 URL，在本轮同名写入前完整读取和比较；不是历史快照库 |
| /design-review | 用户、后续明确选用的审查 | 日期主报告、baseline、索引及已有 TODOS.md 的实际更新 | 报告与索引回读后才更新已有 TODO；不写完整 Review 修复汇总账本 |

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
| [gen-design-review-policy](scripts/resolvers/gen-design-review-policy.md) | 无参数；URL、mode、范围、已选参考及本问题目标图/实测截图 | Setup、浏览器审查、最终目标核验、报告产消与收尾 | 真实页面证据、两图核验结果、报告、baseline 和最终结果 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md) | review | Setup 读取；Phase 2 导出提案 | 系统内容和适用导出结果 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | design-review；源码核对传实际页面、baseline 观察、适用设计约束和准确源码路径 | 六阶段前 UX；Phase 6 后源码核对 | 页面判断规则、实际核对意见与 source/status；不调用探索图片用的 DESIGN_SETUP |
| [gen-browser-capability-probe](scripts/resolvers/gen-browser-capability-probe.md) | 由 Review Policy 内嵌 | 公共合同规定的浏览器操作前 | 真实可用结果及公共失败出口 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | design-review / 当前审查 | Setup 完成后、UX 和六阶段之前 | 供本轮页面审查核实使用的相关经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 用户明确确认的长期决定 | 入口载入规则；每次确认长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-review | 结束前 | 适用经验 |
| [gen-todos-policy](scripts/resolvers/gen-todos-policy.md#direct-consumers) | 直接复用既有 check、add、annotate-fixed 命令及正式格式，不展开 add／review 模式 | 报告与索引回读后，仅已有 TODOS.md | 实际待办快照、新增与 Fixed 结果、写后严格回读；本入口不逐项询问 Add／Skip |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="review-flow"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成用户明确确认的长期决定时立即记录，再继续该步骤；不等待图片批准、设计文档、HTML、报告或 Plan 发布。新决定、改口、不适用和失败均按公共合同处理，收尾不重复记录；Learning 仍在结束前处理。

```text
At any stage: confirmed durable decision → public capture immediately → resume that stage
Entry / Prior Decisions / immediate decision rule → URL / scope / public mode and reference policy → Setup worktree decision unless report-only
  → browser/auth results → existing tests or authorized bootstrap/skip → entry checks the single-image backend
  → report setup → Prior Learnings / UX → first impression → inferred system / public export → ten-dimension page audit
  → mode-appropriate interaction and cross-page checks → old baseline comparison → baseline
  → public source audit → classify
      ├─ authorized fix → optional single target / show before and target → minimal fix
      │    → commit / retest / applicable JS regression / risk check → actual final audit
      │    ├─ generated target + actual after → public verification → real pass/fail or unverified
      │    └─ no target → no image verification
      └─ report-only/defer → record the unhandled findings and limits; no invented final score
  → public report/index/readback → existing TODO check
       missing → skip without creation; invalid → report and stop this TODO flow
       canonical → add new deferred items / annotate genuinely fixed items → strict TODO readback
  → authorized stash restore
  → learning → exact report handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 长期决定 | 用户确认长期决定时立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，不等产物保存，不在收尾重复记录 |
| URL 与模式 | 主分支缺 URL 提问；特性分支定位真实服务 | 引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的范围和模式 | 抽样不冒充全站；没有 Plan 也可单跑 |
| 可选参考 | 只读用户选定且适用的 Plan、图或 HTML | 准确 reader 后实际读像素/正文 | 不自动找旧原型、不读 Plan Direction、不静默替换图 |
| 工作树 | 非 report-only 在 Setup 问 commit/stash/abort；只要报告不要求 clean | 仅执行明确选择且获准的动作 | 不等到修复前才处理，不自动 stash/提交 |
| 浏览器与登录 | 按公共能力与认证分支 | 引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 和 Browser Capability | 真正可用才取证，不改变认证边界 |
| 已有测试 | 先读文档、配置和实际测试证据 | 沿用已知命令；不明时确认，读 2–3 个样例 | 不靠猜命令探测、不覆盖既有框架 |
| 无测试基础 | 非 report-only 且获准才研究、选择并初始化；允许 Skip | 最小测试/文档/CI 提案按正文执行 | 只处理本次文件，失败不静默删测试 |
| 拒绝标记 | 不需要测试和 Skip 记同一既有标记 | 引用 audit bootstrap-status/bootstrap-decline | 只跳初始化，不跳既有测试或页面审查；删除标记可恢复 |
| 图片后端 | 测试准备后由本入口检查单图后端 | 按 Browser and Test Preparation 保留实际可用结果 | 不可用跳过可选目标图，不引入 A/B/C 或 Board 流程 |
| 六阶段 | 实际第一印象、系统、十维度、交互、跨页和评分 | Full/Deep 按正文实走流程；Quick 遵守公共缩减范围 | 未执行不写通过；启发式不当真实满意度 |
| 系统导出 | Phase 2 提供实际提取的系统语义 | 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 不覆盖公共预览、批准和保留规则 |
| 回归及同日复审 | 明确旧基线先读、核对 URL、比较后写；同日同域替换整份结果 | 使用既有报告和 baseline 接口 | 不建历史库，不拿同名 finding 当跨次身份 |
| 源码核对 | Phase 6 后、分类前引用公共分支 | 实际页面、baseline 观察、适用约束和准确源码路径交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 真结果进入分类，不替代页面观察或最终报告 |
| 不可修或未授权 | 明确 deferred 和原因 | 记录实际结果，report-only 不改应用/测试/CI | 仍正式交付报告，不伪造 final |
| 最小修复 | CSS 优先；逐项提交后浏览器复测 | 只处理本问题文件，保留 before/after | 没有授权在动作前等待；不修无关代码 |
| 目标图 | 获授权修复中的非平凡问题且后端可用才生成；微小或不可用跳过 | 单图后端接收本问题 brief 和准确目标路径；展示真实 before 与目标图后修复 | 一项问题一张目标图，不生成三套方案，不把目标当 before/after |
| 目标核验 | 最终复查时核验已生成目标与实际 after；无目标不强制，能力失效或调用失败记未核验 | 引用 [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification)；实际结果写入本问题 Fix Result | 不拿 Board 展示当核验，不要求 Plan/CASE/QA，不编造 pass/fail |
| JS 与 CSS | 已 verified 的 JS 行为修复且有测试基础才补回归；其余按正文跳过/延期 | 读相近测试、复现准确条件，只跑新增测试文件；不改既有测试/CI | 记录实际结果及适用 test commit，不额外要求撤回修复做一轮 red/green；测试提交不计修复风险 |
| 修复风险 | 每 5 次修复或 revert 计算；超 20% 确认，30 次停止 | 使用 Execution Stages and Scoring 的既定增量 | 无授权不回退；退化警告，不篡改 baseline |
| 报告与索引 | 修复分支实际终审后发布；report-only 按已完成审查发布且不虚填 final | 引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 并严格回读 | best-effort/reverted 不冒称 verified；不增加汇总账本 |
| 已有 TODO | 只处理严格读取成功的已有文件；缺席不创建，损坏停止待办流程 | check 返回完整快照；新增用 add，已修用准确返回 ID 的 annotate-fixed，随后 check | 不逐项询问 Add／Skip，不手写正式文件，保留无关条目 |
| TODO 来源与重试 | 使用公共格式已有 sourceKey，不新增设计专用身份 | 同一语义输入重试沿用来源；旧条目按实际内容和证据匹配后使用返回 ID | 不用可覆盖报告路径或重复的 FINDING 编号冒充跨次唯一来源，不误覆盖其他问题 |
| stash 与交付 | 只恢复本轮已授权 stash；冲突报告 | 适用经验处理后给准确路径和限制，不重复记录即时决定 | 不覆盖改动、不操作其他 stash、不自动后续 Skill |

### Branch Paths

```text
长期决定 → 用户确认长期决定时立即记录，随后返回当前步骤
URL 与模式 → 主分支缺 URL 提问；特性分支定位真实服务
可选参考 → 只读用户选定且适用的 Plan、图或 HTML
工作树 → 非 report-only 在 Setup 问 commit/stash/abort；只要报告不要求 clean
浏览器与登录 → 按公共能力与认证分支
已有测试 → 先读文档、配置和实际测试证据
无测试基础 → 非 report-only 且获准才研究、选择并初始化；允许 Skip
拒绝标记 → 不需要测试和 Skip 记同一既有标记
图片后端 → 测试准备后由本入口检查单图后端
六阶段 → 实际第一印象、系统、十维度、交互、跨页和评分
系统导出 → Phase 2 提供实际提取的系统语义
回归及同日复审 → 明确旧基线先读、核对 URL、比较后写；同日同域替换整份结果
源码核对 → Phase 6 后、分类前引用公共分支
不可修或未授权 → 明确 deferred 和原因
最小修复 → CSS 优先；逐项提交后浏览器复测
目标图 → 获授权修复中的非平凡问题生成并展示单张目标；微小或不可用跳过
目标核验 → 最终复查时比较目标与实际 after；无目标不强制，能力失效或调用失败记未核验
JS 与 CSS → verified 的 JS 行为修复且有测试基础才补回归；未验证、CSS-only 或无框架且拒绝初始化时跳过
修复风险 → 每 5 次修复或 revert 计算；超 20% 确认，30 次停止
报告与索引 → 修复分支实际终审后发布；report-only 按已完成审查发布且不虚填 final
已有 TODO → 只处理严格读取成功的已有文件；缺席不创建，损坏停止待办流程
TODO 来源与重试 → 使用公共格式已有 sourceKey，不新增设计专用身份
stash 与交付 → 只恢复本轮已授权 stash；冲突报告
```

<a id="review-3"></a>

## Upstream Artifact Boundary

PDR 的交接见 [Artifact Handoff](plan-deisgn-review-doc.md#pdr-23) 和 [Handoff and Exit](plan-deisgn-review-doc.md#pdr-24)。HTML 与运行页面 Review 不插入 PDR 的六阶段；推荐不等于自动执行，也不要求先完成某个设计入口。

正式 Plan 的 Approved Mockups 节点、字段和写入规则直接引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)，不复制 Markdown 或 reader schema。消费对象是当前 `PLAN_FILE` 中的准确图片路径和文字约束；不能要求恢复 run ID、CASE 身份或图片摘要链。

有正式 Plan 时通过现有 `parax-plan.ts read-published` 取得完整严格快照，同时消费需求、流程、设计系统提案、批准方向和批准图文字约束；不是只截一张表，也不是多次读取拼接不同版本。本 Skill 不为读取而创建 Plan 修订，不直接 Edit 正式 PLAN_FILE。

批准图片目录通过 `parax-design.ts approval read <design-dir>` 读取。Plan 指向的准确图片不能被目录当前批准的另一张图替换。两者不一致时说明事实和影响，不自拟重绑定、历史复制或身份机制。同一 screen/day 的图片可能被后续写入覆盖；准确路径不能证明旧像素保留。读不到图或发现实际内容冲突时停止使用该视觉参考，不伪称读过原图。

根 DESIGN.md、TODOS.md 固定在项目根目录；其余项目产物使用 slug 状态目录。`designs/` 是当前工作区，不是按 Plan 留存历史的快照库。Shell 不管理正式 Plan、Review Log/Report、阶段任务 JSONL 的固定结构。

HTML 支持 Plan 之外的图片、原型、描述来源；Review 针对真实运行页面。这既有当前 ParaX 模板证据，也有 gstack 的独立入口证据。不得将“PDR 的后续选项”解释为“没有 PDR 就一律不能调用”。

PDR 评审设计计划，HTML 把选定设计做成页面，Review 检查运行页面。三个入口不自动串行，也不要求先运行 HTML 才能 Review。Consultation 和 Shotgun 的推荐与交接分别按各自合同执行。
消费者按自己的入口条件读产物，不因为生产者合同存在就要求先执行生产者。

正式 writer/reader 校验结构和实际文件，不替模型读取或理解正文、PNG 与运行页面。证据须分开：接口存在、生成文本要求调用、实际调用返回完整数据、模型实际消费内容、浏览器及真实模型行为。
不改上游 writer，不加身份、hash 或兼容层，不把路径存在或 reader 成功当作已完成语义消费。

<a id="review-3-1"></a>

## Selected Reference Readers

**正式 Plan 与批准图**

- **来源：** 正式 Plan 和 `/plan-design-review`／`/design-shotgun` 写入的 Approved Mockups，**仅当明确选定 Plan**
- **正式读取的结果：** 按 [Formal Plan](plan-doc.md#formal-plan) 使用一次 `read-published` 返回的完整快照；按 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 的记录选择适用页面，另读准确 PNG，并使用批准方向和文字约束。[Design System Policy](scripts/resolvers/gen-design-system-policy.md) 消费同一次快照。
- **审查时怎样使用：** Setup 阶段、`audit report-create` 之前取快照并判断图片是否适用；页面审查及最终核验时，将图中可观察约束与**真实浏览器截图**比较。图片不是截图，不靠文件名推断适用性，独立审查也不强制选 Plan。
  报告 `Scope/References` 只记实际读过的 Plan/图片，观察正文对应截图并写明比较限制（`gen-design-review-policy.ts:44–57,104–109,172–174`）

**目录批准图**

- **来源：** 明确选定且适用于被审页面的 `/design-shotgun` 或 `/design-consultation` 目录当前批准
- **正式读取的结果：** 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 `approval read`，消费所选目录的严格结果并**另读**准确 PNG；不能用它静默替换 Plan 所选图片。
- **审查时怎样使用：** 实际页面视觉审查时，以已选图片和反馈作为对照；报告写真实图片路径、相关截图及具体观察，不宣称图片自动获批或已完成可执行比较（`intake-and-browser.md.tmpl:9–14`；`gen-design-review-policy.ts:172–174`）

**项目根 DESIGN.md**

- **来源：** 已发布的项目根 `DESIGN.md` 与已选 Plan 的设计文字
- **正式读取的结果：** 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 review 分支，消费系统全文或公共缺失结果；若选 Plan，其设计节点来自同一次完整严格快照。schema、状态和失败处理不重列。
- **审查时怎样使用：** Setup 时读取，在 Phase 2 页面系统提取及 Phase 3–5 一致性判断中作为任务约束，对照对象仍是**运行页面**。Phase 2 仍从页面提取系统，不用根系统或 Plan 文字替代观察；Phase 2 提出保存为 DESIGN.md，按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 完成预览、确认和写入（[Section 5.5](#review-5-5)；`gen-design-system-policy.ts:106–129`；
  `skills/design-review/sections/audit-and-fix.md.tmpl:3–9`）

**HTML 成品**

- **来源：** 明确选定的 `/design-html` 成品
- **正式读取的结果：** 引用 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) 的成品接口，按 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的选定参考规则取得准确成品的完整元数据和实际源码，不重列返回字段。
- **审查时怎样使用：** 仅在用户要求使用原型参考时于审查准备阶段读取源码，用于理解运行页面；**不能**把源码当浏览器截图或新批准的目标图。gstack 的标准 Review Setup 不会自动搜索旧 HTML；现有 ParaX policy 也不默认搜索（`gen-design-review-policy.ts:16–17`）。
  未选择时不主动找原型，报告 References 只列实际读过的文件（`intake-and-browser.md.tmpl:9–16`；`gen-design-review-policy.ts:44–50`）

**旧审查基线**

- **来源：** Regression 模式明确选定的**上次**审查基线（`lib/design-audit.ts:686–709`）
- **正式读取的结果：** 通过 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的 `audit baseline-read "<selected-old-baseline.json>"` 取得旧基线全文；内容结构只在本合同 [Baseline](#review-4-3) 定义。
- **审查时怎样使用：** 在**本轮** `baseline-write` 之前读取，用旧问题内容和等级对比当前页面证据，再写 Regression 结果和本轮基线。不同报告同名 FINDING-NNN 不自动等同；reader 成功也不证明做过差异分析（`gen-design-review-policy.ts:58–64,135–145`；[Section 4.3](#review-4-3)）

<a id="review-4-2"></a>

## Audit Artifacts

本 Skill 的报告产物位于 ParaX 固定 slug 状态目录；目录与命名的上游依据是 gstack `design-review/SKILL.md.tmpl:95–135,261–284`：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-audit-YYYYMMDD/
  design-audit-<domain>.md
  design-baseline.json
  screenshots/
    first-impression.png
    <page>-annotated.png
    <page>-mobile.png
    <page>-tablet.png
    <page>-desktop.png
    finding-001-before.png
    finding-001-target.png
    finding-001-after.png
```

目标图是可选产物，不要求每项 finding 必须生图。上游还要求 project index summary：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>-<branch>-design-audit-<datetime>.md
```

索引是一行审查摘要加完整报告路径，不是第二份报告或历史快照。主报告使用本地日期目录，同日同 domain 由 `report-create` 先严格读旧文件，再用本轮 Scope 整份覆盖；旧 finding 和评分不保留。不同 domain 的主报告文件名不同，但同日共用截图目录和 `design-baseline.json`，不能当作独立历史。固定截图再次写入会覆盖同名文件，仍被引用的本轮证据按[Section 5.4](#review-5-4)隔开准确路径。索引使用系统登录名经 slugify 清理的用户段、sanitizeBranch 的分支段及本地 `YYYYMMDD-HHMMSS`；detached HEAD 使用 `HEAD`。同秒再次 finalize 可覆盖索引，不保证每轮独立记录，不将其用作 TODO 身份。不新增时间目录、版本表或历史备份。

主报告和截图目录遵循主 Skill 的 project designs 位置。共享 methodology 的 `.gstack/design-reports/` 不搬入 ParaX；这是固定 slug 目录合同已有决定，不是新的待选项。报告中的 domain 从实际目标 URL 取得，不能把查询参数、认证信息或整段 URL 拼进文件名。

报告逐问题补充 Fix Status（verified / best-effort / reverted / deferred）、Commit SHA（实际有时）、Files Changed、Before/After screenshots；汇总总 findings、verified/best-effort/reverted 数量、deferred、Design/AI Slop baseline→final，以及 PR summary 一行。这些有上游原文。

共享 methodology `scripts/resolvers/design.ts:439–447` 还要求每个 finding 至少一张截图、随发现逐项写报告，以及包含 3–5 个高影响且少于 30 分钟的修复建议的 `Quick Wins` 节。不能漏掉这些业务内容，也不能据此声称上游已经提供一套完整、严格的 Markdown writer schema。

<a id="review-4-3"></a>

## Regression Baseline

依据 gstack `scripts/resolvers/design.ts:372–381,415–420`：

```json
{
  "date": "YYYY-MM-DD",
  "url": "<target>",
  "designScore": "B",
  "aiSlopScore": "C",
  "categoryGrades": {"hierarchy": "A", "typography": "B"},
  "findings": [
    {"id": "FINDING-001", "title": "...", "impact": "high", "category": "typography"}
  ]
}
```

categoryGrades 示例省略了其他维度，不是宣称只允许两个键。六个顶层字段和 findings 内四字段按上游保留；不新增 version、身份摘要或额外状态文件。categoryGrades 记录十个技术维度的等级，评分理由留在报告；上游没有完整列出所有键名和等级换算规则。十维度的本地键名对应在[Section 4.6](#review-4-6)固定，只是现有维度的 TS 表示；不增加维度或 TS 算分器。

baseline 在 Phase 6 记录本轮修复前审查，随后用于本轮 final audit 的前后比较及下次 regression。最终修复结果写入主报告，不默默把修复前 baseline 改成修复后成绩。Regression 消费用户指定或通过现有来源确认选定的准确旧 baseline；发现候选不等于自动选最新。完成当前页面审查后，在 Phase 6 写入当前 baseline 之前完整读取选定旧文件，核对其目标 URL，生成各类差异、新增问题和已解决问题，再写本轮 baseline。同日复审的旧基线若与本轮写入目标同路，先完整读取并用于比较，再由现有 writer 更新固定文件并回读；没有独立旧版本可事后追回。同日其他 domain 留下的基线若 URL 不符，不得当成当前页面的旧基线。这只是现有“准确来源 + 读取后更新”的接线，不新增历史库、备份、持久快照或一套恢复状态。没有可比较的旧数据不能声称完成回归比较，也不伪造旧分数。

baseline 的 `date` 使用本地 YYYY-MM-DD。`baseline-read` / `baseline-write` 复用 `lib/design-audit.ts` 的 reader/writer；命令成功只证明读写，Regression 还必须实际比较旧值与当前页面证据。

<a id="review-4-4"></a>

## Reference and Execution Boundaries

可选参考、准确读取、Browser 与交付错误引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)；系统引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)，源码独立意见引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)。

本 Skill 以真实运行页面为主体，不自动找旧 HTML，不要求 Plan 或 CASE，不将参考图替代页面观察。mode 只决定实际审查范围，不自动授权改源码、凭证、提交或回退。

<a id="review-4-5"></a>

## Writers, Readers and Consumption

| Source or output | Public contract | This Skill's responsibility |
|---|---|---|
| 正式 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 与 [Plan Contract](plan-doc.md) | 只消费本次选定的完整快照，按适用行另读 PNG；不为读取创建修订 |
| 目录批准图片 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 用准确返回的目录、选择和 PNG；真实读图，不静默换掉 Plan 图片 |
| 根设计系统 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 当前页面分析/审查使用完整内容，不把 Plan 提案当根文件 |
| 目标图与修复后截图 | [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) | 提供同一问题的准确两图路径，将真实核验结果写入该 finding 的 Fix Result；不另建核验报告 |
| 本入口公共输出 | [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) | 传入本轮真实语义和证据，核对实际返回及后续消费；不以 reader 成功证明模型已理解 |
| HTML 成品交接 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 实际源码和元数据进入 evolve 或用户选定的 Review 参考，不自动串行 |

<a id="review-4-6"></a>

## Report Structure

报告内容继续按 gstack，而不是另拟一套审查业务。上游只规定部分标题和字段，没有完整 Markdown schema；本节将其已有内容落实为 TS 的固定定位规则。每个节点的来源列在下面，不新增报告副本、报告 JSON、版本表、完成状态文件或通用文档框架。主报告只有[Section 4.2](#review-4-2)那一个 Markdown 文件，固定标题/字段名用英文，观察、理由、建议与用户内容按用户语言保存。

| Node | Upstream content | Write timing and reader |
|---|---|---|
| # Design Audit / ## Scope | 主模板 Setup 的 URL、scope、depth、参考来源和实际覆盖限制 | Setup 建立报告；后续阶段读准确目标与范围，不把认证内容写进报告 |
| ## First Impression | methodology Phase 1 的用途、第一印象、前三项注意点和简短结论 | Phase 1；后续对照第一印象与最终结果 |
| ## Inferred Design System | Phase 2 明列的提取系统 | Phase 2；系统导出提案与后续一致性审查读取 |
| ## Interaction Flows | Phase 4 的真实流程、反馈、恢复及阻力判断 | Phase 4；问题分类/修复读取对应流程证据 |
| ## Cross-Page Consistency | Phase 5 的导航、页脚、同类组件、语气和间距 | Phase 5；问题分类/最终复查读取 |
| ## Findings | Phase 3–5 的问题及上游 FINDING-NNN；独立源码核对合并的实际问题 | 发现时逐项写；问题分类、fix、final audit 按 ID 更新同一项 |
| ## Scores | Phase 6 十类等级/权重、Design Score 和 AI Slop Score 及理由 | Phase 6 写 baseline；Phase 9 写 final，不改修复前值 |
| ## Regression | methodology Regression Output 的分类差异、新增和解决问题 | 有已选可比较旧 baseline 时写；使用[Section 4.3](#review-4-3)的先读后写顺序 |
| ## Quick Wins | methodology Important Rules 的 Quick Wins | Phase 6 写实际高影响、预计少于 30 分钟的建议；不能为凑 3–5 条造问题 |
| ## Summary | 主模板 Phase 10 明列的总数、各修复结果、deferred、两类分数变化 | Phase 10；索引消费同一份真实结果 |
| ## PR Summary | 主模板 Phase 10 的一行 PR 摘要 | Phase 10；从同一份问题结果与分数生成，不另外估数 |

`Scope` 用固定标签 `URL`、`Mode`、`Pages`、`References`、`Limitations` 记录已确定的输入与覆盖事实；References 只列实际读过的 Plan、PNG、成品或根 DESIGN.md，不加来源身份。`report-create` 对 References 只验证准确绝对路径是实际文件（`lib/design-audit.ts:458–478`），不会替模型读取文件；
来源事实须由 Setup 的正式 reader 与 PNG/源码读取建立。页面观察和未覆盖事实写在对应阶段正文，不新增逐页状态表。Regression 不适用时不制造旧分数；阻塞或未执行的阶段只说明事实，不写已完成结论。

`Findings` 下每项以独立三级标题 `### FINDING-001` 定位，数字是本报告内的问题编号，不是新的跨报告身份。`Title` 是该项的语义字段，不把可变标题文本当更新键。每项固定字段如下：

| Field or node | Content and source | Condition |
|---|---|---|
| Title / Impact / Category | 与 baseline finding 的 title/impact/category 对应；影响为 high、medium、polish | 新问题写入时必需 |
| Page / Evidence | 实际页面 URL、至少一张真实相关截图链接；依据截图证据规则 | 新问题写入时必需；源码意见不能伪装成浏览器观察 |
| #### Observation / #### Recommendation | 观察、疑问或有理由的判断，以及具体改进；对应 Design Critique Format | 新问题写入时必需；不强制机翻上游句式 |
| Fix Status | verified、best-effort、reverted、deferred | 问题分类/修复后按真实结果补；尚未处理不预填成功 |
| Commit SHA / Files Changed | 本问题实际修改提交和文件；需要 JS 回归时记录实际 test commit | 实际有修改提交时写；没有时不编造 |
| Before / After | 本问题真实修复前后截图；不是目标图充当 after | 实际实施修复时写；复测失败保留真实失败证据 |
| #### Fix Result | 验证结论、限制、回退/延期原因；适用时记录准确目标图/after 路径、真实核验通过或失败及具体差异，未执行则写原因 | 有处置结果时写；reverted 保留回退事实并作为 deferred 工作跟进 |

字段标签使用 `- Label: value`；Evidence、Files Changed、Before/After 等多项值用该标签下的列表。标题、标签、边界由 writer 生成，模型提交字段内容；不要求模型自己拼一整块可执行的报告结构。未纳入页面证据的独立源码意见保留其真实 source/status、file:line 和核验限制，不伪造截图；合并为报告 finding 时补对应页面证据并说明证据能证明什么。

`Scores` 下固定 `### Headline Scores` 和 `### Category Grades`。前者表列为 `Score | Baseline | Final`，两行为 `Design Score`、`AI Slop Score`；后者表列为 `Category | Weight | Baseline | Final`，十类及权重对应[Section 5.2](#review-5-2)。Final 在最终审查前留空，不复制 Baseline 冒充复查；
评分理由和 AI slop 简短结论在该节正文保留。TS 只渲染、定位和校验数据形状，不负责推导半档分数。

baseline 的 categoryGrades 与 finding.category 共用如下十个本地键：`hierarchy`、`typography`、`spacing`、`color`、`interaction`、`responsive`、`content`、`aiSlop`、`motion`、`performance`。

它们依次对应 Visual Hierarchy、Typography、Spacing & Layout、Color & Contrast、Interaction States、Responsive、Content Quality、AI Slop、Motion、Performance Feel；这只是上游十维度的无歧义编码，不添加第十一类或新的评分等级。

报告表使用对应英文显示名称，reader 返回同一组键，baseline 从 Phase 6 实际评分及当时问题中取六字段，不从修复后 Summary 倒填。

`Regression` 的分类表固定为 `Category | Previous | Current | Change`，保留 `### New Findings` 与 `### Resolved Findings`；问题增减依据实际问题内容和页面核对，不能假定不同报告的 FINDING-001 指同一问题。旧数据缺失或无法比较时说明限制，不填“无退化”。不引入跨报告匹配 ID、摘要或历史库。

`Summary` 使用上游既有标签 `Total findings`、`Fixes applied`、`Deferred findings`、`Design score delta`、`AI slop score delta`；Fixes applied 分列 verified/best-effort/reverted。reverted 不计为已修好，需继续处理的条目按 deferred 跟进，统计总问题时每个 ID 只算一次。TS 从本轮已确认 finding 结果形成数字并用于一行 PR Summary 和索引；
不把这些报告状态转换成额外的完整 Review 汇总账本；独立源码核对另见[Section 6.3](#review-6-3)；best-effort 不冒称 verified，是否验证成功仍取实际证据，不由格式推断。

<a id="review-5-2"></a>

## Execution Stages and Scoring

| Stage | Upstream evidence | Data and mechanism |
|---|---|---|
| 准备 | `design-review/SKILL.md.tmpl:36–104` | URL、scope、depth、auth、系统、源码状态、浏览器、测试和可选图片工具、报告目录 |
| 第一印象（First Impression） | `scripts/resolvers/design.ts` Phase 1 | 实际页面截图及第一印象证据 |
| 页面设计系统提取 | Phase 2 | 从实际页面提取 tokens/布局；可提出导出系统 |
| 逐页视觉审查 | Phase 3 | 十维度、导航检查、截图与真实 responsive 观察 |
| 交互流程 | Phase 4 | 实际关键流程、状态反馈、恢复能力，不只看静态图 |
| 跨页面一致性 | Phase 5 | 跨页面同类组件和导航一致性 |
| 汇总报告与修复前基线 | Phase 6 | 汇总、评分、baseline JSON、regression 数据 |
| 独立源码核对 | `design-review/SKILL.md.tmpl:140`、`design.ts:541–727` | baseline 后、问题分类前，引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的源码核对；消费真实意见，执行器与宿主规则由公共合同定义 |
| 问题分类与排序 | `design-review/SKILL.md.tmpl:142–150` | 按影响排序，不可在源码修的明确 deferred |
| 逐项修复 | `:154–248` | 定位最小修改、可选目标图、一问题一 commit、浏览器复测、分类、必要 JS 回归测试、风险停止 |
| 最终复查 | `:250–259` | 复查受影响页面；已生成目标与实际 after 进入公共两图核验，真实结果回填 finding，再计算最终分数 |
| 正式报告 | `:261–287` | 主报告、索引摘要、每项修复证据和计数 |
| 待办与经验记录 | `:291–312` | 报告后 check 已有 TODO；通过既有 add 写新增 deferred、annotate-fixed 标注确实修好的原条目，再 check；不逐项询问 Add/Skip |

真实 URL 和选定参考进入审查；正文与像素是约束，运行页面截图和交互形成 finding。Phase 6 修复前基线之后才进行源码核对和问题分类；获授权修复后按同页同状态终审。只要报告时跳过修复，仍须将未修问题如实记录并完成报告。report-finalize 从正式报告写索引，再严格 report-read，核对同一结果，之后才处理已有 TODO。

审查使用 Full/Quick/Deep/Diff-aware/Regression 的实际范围；不能把“抽查几页”写成“全站全部通过”。十维度是 hierarchy、typography、color/contrast、spacing/layout、interaction、responsive、motion、content、AI slop、performance，不套 PDR 的七项 0–10 评分。

独立源码核对在 Phase 6 后、问题分类前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 分支；实际结果进入本 Skill 分类，不套 PDR 的七项评分，不用源码意见伪造浏览器观察。

评分原文位于 gstack `scripts/resolvers/design.ts:384–413`：每类从 A 起，High 降一档，Medium 降半档，Polish 不降，最低 F；hierarchy/typography/spacing 各 15%，color/interaction/responsive/content 各 10%，AI slop/motion/performance 各 5%。AI slop 同时单列评分。各等级的含义保持上游原义：A 表示设计意图清楚且完成度高；B 基础扎实但有少量不一致；C 功能可用但过于通用；D 有明显问题或未完成感；F 已妨碍使用、需要大幅改进。上游没有把半档到最终字母的转换完整形式化，不能凭空补一套 TS 取整算法。

修复风险原文位于 gstack `design-review/SKILL.md.tmpl:230–246`：每 5 次修复或任意一次 revert 后检查；从 0 开始，revert +15%，CSS-only 文件 +0%，component 文件每个 +5%，第 10 次修复之后每次 +1%，触碰无关文件 +20%；大于 20% 停下确认，30 次修复硬停止。不能把它弱化成一句“感觉有风险就停”。CSS-only 不要求新增 JS 测试，已 verified 的 JS 行为修复且有可用测试基础才进入对应回归测试流程，见 `:218–228` 及其引用的 `qa/SKILL.md.tmpl:229–280`；测试提交不计入修复风险。

提交、stash、revert、付费工具和认证仍受用户实际授权约束。不能把上游“会做”理解为本会话已获准做。目标顺序直接对齐 gstack `:189–216`：最小修复 → 只提交本问题文件 → 浏览器复测 → verified / best-effort / reverted 判定；需要回退时只处理本次修复提交，随后归为 deferred。
没有提交或回退授权时，在对应动作前说明并等待，不替用户执行；散文顺序本身不算提交、复测或回退的执行证据。

Phase 8e.5 按上游 `qa/SKILL.md.tmpl:229–280` 的既有方法处理 JS 回归：只对已 verified 的 JS 行为修复补测试；修复尚未 verified、CSS-only 或没有测试框架且用户拒绝初始化时跳过。先读与修复最接近的 2–3 个测试，沿命名、导入、断言和 setup 惯例；追踪实际触发条件、路径与错误点，测试准确前置状态、操作和正确结果，覆盖追踪中实际发现的相邻边界。按问题选择 unit/integration/component 测试，隔离外部依赖；新增文件沿已有 regression 编号避免覆盖，只运行该新测试文件。通过后才在获授权时提交；测试失败可依据真实原因修正一次，仍失败则说明并延期，不静默删掉失败测试；探索超过两分钟则跳过并延期。不新增“先撤回修复再跑红”的流程，不把 test commit 计入修复风险。修复提交沿上游 `style(design): FINDING-NNN — <short description>`，回归提交沿 `test(design): regression test for FINDING-NNN`；只暂存本问题实际变更文件，不使用全量暂存。上游引用另一 Skill 的测试步骤，只复用当前已存在且适用的公共方法，不据此重构 ParaX QA。上游“不修改既有测试/CI”约束的是未来 Skill 修业务页面的范围，不是禁止本轮开发者替换已经不符合新合同的 Skill 测试。

<a id="review-5-4"></a>

## Audit, Fix and Publication

Setup 确认真实 URL、页面范围、mode 和认证方式。主分支缺 URL 时询问；feature branch 缺 URL 时从改动定位受影响路由及实际开发服务。引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的五种模式、参考读取、浏览器和报告流程；具体页数、视口、采集命令、等待、报告更新及错误规则不在此重写。

本 Skill 可无 Plan 单跑。Plan、目录批准图或 HTML 只有用户选用时读取，准确读法与内容用途见 [Selected Reference Readers](#review-3-1)；不主动找旧原型、不要求 CASE、不用目录当前批准替换 Plan 图片。报告 References 只记本轮实际读过的来源。

Setup 就检查工作树：用户没有要求 report-only 时，发现未提交改动先停下，提问 commit / stash / abort（推荐 commit），按明确选择和实际授权处理后再继续；不能自动提交或 stash。report-only 不要求干净工作树，也不授权测试框架初始化、CI/测试/应用文档写入、提交、源码修复或复测。

报告产物的位置与语义见 [Audit Artifacts](#review-4-2)、[Report Structure](#review-4-6)。同日同域复审展示本轮完整结果，不把旧 finding、评分或截图当新证据；不建历史副本。Regression 使用准确选定旧基线，先完整读并核对 URL、实际比较，再写本轮 baseline；不可比较时说明限制，不造旧分数。范围、未覆盖页面和登录受阻状态如实记录。

Phase 1 保留真实首页观察、页面用途和最先注意的内容。Phase 2 从实际页面提取字体及使用次数、颜色及冷暖属性、标题层级、间距、触控与性能，形成 Inferred Design System；系统导出直接引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)。Phase 3 将导航六问和十维度用于实际页面，浏览器取证依 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)，使用真实返回而非源码推断。

Full 的 Phase 4 实走 2–3 条关键流程，Deep 覆盖范围内每个流程；检查反馈、状态、焦点、表单错误与恢复。Phase 5 比较跨页导航、页脚、同类组件、语气和间距节奏。Quick 只执行公共模式的精简范围，明确未执行内容，不把缩减审查说成 Full。

Phase 4 的交互阻力启发式：起点 70；隐藏信息 −15、格式惩罚 −10、多余索取 −10、阻断内容 −15、粗糙表现 −10、选择不清 −5；任务清楚 +10、提前说明限制 +5、减少步骤 +5、错误恢复 +10、适当道歉提示 +5。每个实际步骤展示起点、增减原因和剩余值，再汇总最终值；低于 30 为 critical，30–60 为 needs work，高于 60 为 healthy。这不是实测满意度，不成为第三项总评分、产物字段或结束门。依据 gstack `scripts/resolvers/design.ts:294–345`。

finding 在发现时带真实截图、具体问题和改进建议交给公共报告接口，不在末尾编造。Phase 6 汇总十类等级、两项总评分、Quick Wins 和修复前 baseline。随后引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 源码核对分支，将真实意见带入分类；不可在源码修、未获授权或本次不处理的明确 deferred。源码记录不是浏览器证据，也不是最终报告。

修复遵守 [Execution Stages and Scoring](#review-5-2) 的提交→复测、结果分类与风险规则。优先 CSS/样式，只改本问题文件；修复阶段只为 JS 回归新建测试，不改既有测试或 CI。每项保留真实 before/after、提交和复测证据；JS 回归遵守上文 verified/测试基础条件，CSS-only 不强制，少而具体的 finding 优先于大量含糊观察。

目标图仅用于获授权修复中的布局、层级或间距等非平凡问题，且 Setup 已确认图片后端可用；微小改色或能力不可用时跳过。完整 brief 说明本问题修好后的页面/组件，并纳入实际适用的 DESIGN.md 约束。Claude 宿主使用已有 `bun ${PARAX_ROOT}/bin/parax-design.ts imagegen --brief "<complete brief>" --output "<exact target PNG>"`；Codex 宿主使用自身 `$imagegen`，把本次选定结果保存到同一准确路径。每项只生成一张目标图，文件名使用 `screenshots/finding-NNN-target.png` 形式；实际路径遵守 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 不覆盖仍被引用证据的规则，冲突时使用其既有未占用截图路径规则。保留实际成功结果，读取图像并与真实 before 一起展示，然后按它修复。生成失败如实说明，不把旧文件当本次成功。目标图不是 before 或 after，也不是三套方案的选择；不调用探索入口的 `DESIGN_SETUP`、Board、批准或 Taste 流程。依据 gstack `design-review/SKILL.md.tmpl:169–185`。

Final audit 重走受影响页面，保留对应真实 after 截图；已生成目标且核验能力可用时，必须按 [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) 将这两张准确图片交给独立核验接口。把实际通过/失败及差异写入同一 finding 的 Fix Result，不能以图片展示或主模型声称看过代替真实调用。没有生成目标时不强行核验；能力失效、调用失败或未执行时说明实际原因，记为未核验，不伪造 pass/fail。核验不代替浏览器复测和最终等级判断；最终分数比 baseline 差时明确警告，不改初始基线掩盖退化。对应上游 `:250–257`，不新增 provider 或 Plan/CASE/QA 前置。

report-only 仍完成适用页面审查、Phase 6 baseline 和正式报告；未修事项按实际原因 deferred，不编造 final 分数。若另获初始化授权，仅执行明确获准的测试准备，不同时声称没有写盘。正式发布引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)，让报告与索引使用同一份真实结果并严格回读，不额外写完整 Review 修复汇总账本。

报告发布回读后，Phase 11 按 [TODO Direct Consumers](scripts/resolvers/gen-todos-policy.md#direct-consumers) 直接复用既有正式读写命令，不展开会逐项询问的 add／review 模式，也不新增设计专用模式。先执行 `parax-todos.ts check`：退出 3 且 status=missing 时跳过，不调用 init 或 add；退出 0 时消费完整 content、open、completed；格式错误、其他失败或坏返回停止待办流程，不当作缺席。不得直接修改正式 Markdown。

只把本轮实际新增的延期问题交给 `parax-todos.ts add`，保留影响、类别、描述及真实页面背景，并使用公共正式格式已有字段和 sourceKey，不增建设计专用字段或编号。sourceKey 沿已有来源规则，同一语义输入重试保留原值；不能只凭同日可覆盖的报告路径、索引或会重复的 FINDING-NNN 认定不同轮次是同一问题。既有 open 条目依据实际标题、描述和证据判断，不把已经存在的同一待办重新当作新增项。

确实修好的已有条目使用严格 reader 返回的准确 id，将当前 Skill、分支和日期交给 `parax-todos.ts annotate-fixed`；证据不充分或只修一部分时不标注。这里只标记已修复、待发布，不调用 complete 或移动到 Completed。每次写入消费实际 id、state、changed，随后再 check，核对目标内容和无关条目。Context 保留页面和问题描述，不把可覆盖的报告或截图说成永久旧证据。失败报告真实停点及已保存结果，不说全部完成，也不否定已发布的审查报告。

只恢复用户明确授权、本轮实际创建的 stash；冲突如实报告，不覆盖用户改动或动别的 stash。最后按 [Contract Dependencies](#dynamic-contracts) 处理适用 Learning，不重复记录即时决定，交付准确报告路径、范围、真实结果及限制，不自动执行后续 Skill。

<a id="review-5-5"></a>

## Design System Export

Phase 2 实际提取页面系统后，引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 review 模式。它决定导出提案、完整预览/差异、最终确认、writer 和回读；本 Skill 不另加或删掉公共确认步骤。

传入来自本轮页面的真实设计语义，不能编造未观察到的精确值；消费写入后的准确根文件和正文。公共导出不能代替本轮页面审查，也不要求先运行 Consultation。

<a id="review-5-6"></a>

## Technical Review Criteria

六阶段开始前直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 UX 输出，把规则用于运行页面的任务、操作、信息层级和用户流；公共正文不在本合同重写，也不经其他 Skill 合同转引。以下保留本 Skill 自己的十维度审查，不增加评分维度。

Phase 1 保留真实桌面全页截图、用途、具体第一印象、前三个注意点和一个词的总体描述；Page Area Test 检查每个区域能否在两秒内看懂用途。Phase 2 从实际 computed styles 提取系统：字体/颜色采样前 500 个元素，触控问题展示前 20 项，超过 3 种字体或 12 种非灰色提示一致性问题；采样不是全站穷举。记录采样中各字体的使用次数、调色板的暖色/冷色/混合属性、真实 h1–h6 层级、间距和触控/性能，不用根 DESIGN.md 代替运行页面提取；字体与颜色记录对应上游 `scripts/resolvers/design.ts:134–138`。

Phase 3 的导航六问分别检查应用身份、页面身份、主要分区、本层选项、当前位置和搜索入口；6 项清楚为 PASS，4–5 项为 PARTIAL，至多 3 项为 FAIL，FAIL 记 high finding。对可点击 div 等非常规控件使用浏览器实际可点击元素能力，不只凭 HTML 标签认定没有交互。十维度如下，Quick 仍受其明确缩减范围约束：

**视觉层级（Visual Hierarchy）**

- **要检查什么：** 每视图一个主行动与清楚锚点，阅读动线、竞争噪声、适合内容的密度、z-index/意外重叠、首屏三秒内说明用途、模糊后仍可辨层级、留白是否有意设计

**字体排版（Typography）**

- **要检查什么：** 字体不超过 3 种；字阶比率 1.25/1.333；正文行高约 1.5、标题 1.15–1.25；每行 45–75 字符、66 为参考；标题不跳级、至少两种字重；
  检查 Papyrus/Comic Sans/Lobster/Impact/Jokerman，Inter/Roboto/Open Sans/Poppins 作为主字体时提示可能过于通用；标题平衡换行、弯引号、真正省略号、数字列 tabular-nums；正文至少 16px、辅助小字至少 12px，小写正文不乱加字距

**颜色与对比度（Color & Contrast）**

- **要检查什么：** 非灰色不超过 12 种、语义色一致；正文对比度至少 4.5:1，大字及适用界面元素至少 3:1；状态不只靠颜色、不只用红绿区别；暗色表面表达层次而非简单反色、文字用近白、主强调色适当降低 10–20% 饱和度、正确 color-scheme；中性色冷暖统一

**间距与布局（Spacing & Layout）**

- **要检查什么：** 各断点网格和对齐一致，4px/8px 间距基准，同类相近异类分开；圆角有层级、内圆角与外圆角/间隙对应；无横向溢出、有最大内容宽和 safe-area；筛选/标签/分页状态反映在 URL；布局用 flex/grid，Pretext 只负责文本测量/排版；断点按 375/768/1024/1440 设置（检查页面的断点设计，不是截图宽度）

**交互状态（Interaction States）**

- **要检查什么：** 可交互元素有 hover、focus-visible、active/pressed、disabled 状态，焦点样式有替代才能去原轮廓；disabled 的透明度/指针，loading 骨架与真内容对应，empty 有解释/行动/视觉，error 有原因/下一步，success 有确认/合适自动消退；
  目标至少 44px，可点击元素指针清楚；每个决策点能预知操作结果，需要猜测的选择记 high

**响应式（Responsive）**

- **要检查什么：** 按 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 实测其规定的视口；移动端不是机械堆叠桌面列，触控至少 44px、正文至少 16px、任意视口无横向溢出；响应图片的 srcset/sizes/容器，导航适当折叠，表单输入类型适当且不自动夺取移动端焦点；viewport 不禁缩放，不以 CSS 字串作证

**动效（Motion）**

- **要检查什么：** 进入 ease-out、退出 ease-in、移动 ease-in-out；一般时长 50–700ms、页面切换例外；每段动效有状态/注意/空间用途，尊重 reduced motion；明确列 transition 属性而非 all，只对 transform/opacity 做动画、不对布局尺寸/位置做动画

**内容质量（Content Quality）**

- **要检查什么：** 空态解释/行动/视觉；错误说明发生什么、原因和下一步；按钮文案具体，生产页无占位文本，截断/换行妥当，主动语态，loading 使用真正省略号；破坏性操作有确认或撤销；找出空泛欢迎/宣传段和超过一句的说明及其掩盖的交互问题；报告总字数、无信息量文案字数与占比

**模板化设计问题（AI Slop）**

- **要检查什么：** 对照 [PDR AI Slop Blacklist](plan-deisgn-review-doc.md#ai-slop-blacklist) 逐项观察并给独立的总评分，不把有个性等同于堆装饰

**加载与响应体验（Performance Feel）**

- **要检查什么：** 真实加载/反馈；应用页 LCP <2.0s、信息页 <1.5s、CLS <0.1；骨架形状/加载动效，图片 lazy loading/尺寸/WebP或AVIF，字体 swap/preconnect/关键字体预加载和可见 FOUT；缺观测不能填达标

本 Skill 在真实页面上应用 [PDR Page Type Rules](plan-deisgn-review-doc.md#page-type-rules)、[Hard Rejections](plan-deisgn-review-doc.md#hard-rejections)、[Seven Litmus Checks](plan-deisgn-review-doc.md#seven-litmus-checks) 和 [AI Slop Blacklist](plan-deisgn-review-doc.md#ai-slop-blacklist)。分类和清单只在 PDR 合同定义；这里按实际页面选取适用项、记录浏览器证据并用于上述十维度审查，不执行 PDR 的七项 Plan 评审，不加入角色评分。

共享这些规则对应 gstack 的 `generateDesignHardRules` 同时用于 PDR 和 Design Review（`scripts/resolvers/design.ts:730–785`，Review 模板 `:114`）；引用合同不表示新增 ParaX 生成器。HTML 生成仍使用 [自身的页面内容规则](design-html-doc.md#html-5-3)，不套用本页清单。既有 DESIGN.md 和明确用户方向仍作为实际输入，不自行重写系统。

<a id="review-5-7"></a>

## Browser and Test Preparation

上游依据为 `design-review/SKILL.md.tmpl:36–104`、`scripts/resolvers/browse.ts:116–158`、`scripts/resolvers/testing.ts:3–188`。准备工作发生在正式页面审查前，不等到修复时才发现没有可用浏览器或测试命令；本节只规定 Skill 的准备行为，具体安装、写盘、测试和提交仍需相应授权。

浏览器前置能力与失败处理引用 [Browser Capability](scripts/resolvers/gen-browser-capability-probe.md)（由 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 内嵌），不在 Skill 中覆盖其安装或 BLOCKED 规则。运行认证沿既有真实会话边界，不读、复制、输出或持久化凭证。

首次导航将真实落点交给 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的认证受阻分支，消费真实 resume 结果。凭证边界和等待不另定义；URL 与输出脱敏，不自动导入 cookie，不用源码推断或伪造截图替代浏览器证据。

测试准备先完整读业务项目 CLAUDE.md 和现有 TESTING.md。已有明确测试命令时直接沿用；否则检查运行时、配置、声明脚本/Make target 和真实测试文件，包括源码内测试，不能只看有没有 tests 目录。有任意现有测试证据就不 bootstrap：说明证据，命令不明确时向用户确认候选，再保留确认的 Testing 说明，读取 2–3 个现有测试学习命名、断言和 setup 方式。检测结果只是候选依据，不能猜一个命令执行来探测，更不能安装第二套框架盖过已有测试。

确实没有测试基础时才进入上游准备分支：确认不明运行时；基于实际生态研究/比较方案并提供选择或 Skip；选择后安装依赖、最小配置、一个 setup 示例，再为实际代码补 1–5 个有意义的测试（优先错误处理、条件逻辑和接口），执行并核对结果。上游随后包含 CI 准备、TESTING.md、CLAUDE.md 的 Testing 节和 bootstrap commit：必须在初始化提案中说明这些实际文件改动，获准后才做；
GitHub Actions 可创建缺失的测试 workflow，已有或非 GitHub CI 不被覆盖，既有文档先读再准确追加，不另起第二套测试/CI 系统。只提交本次实际初始化文件，使用上游 `chore: bootstrap test framework (<framework>)` 格式。

上游实际调用链从主模板 `design-review/SKILL.md.tmpl:83–85` 的 `TEST_BOOTSTRAP` → `scripts/resolvers/index.ts:24,62` 注册的 `generateTestBootstrap` → 生成文档 `design-review/SKILL.md:523–622`。`scripts/resolvers/testing.ts:35–36` 用 `[ -f .gstack/no-test-bootstrap ]` 检查文件存在；
`:61` 读到标记就跳过初始化；`:67` 的“不需要测试”和 `:101` 的 Skip 都写同一个文件。没有规定文件内容或 JSON 字段；改变决定时删除这个标记后重跑。已有文档测试命令先直接沿用，已有测试证据也先消费，不能因标记存在而跳过已有测试或整个 Review。

ParaX 保留同一个存在性标记及同样时机，只按已确认的固定目录规则改为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/no-test-bootstrap`；不加日期、分支或 run 子目录。状态根和 slug 校验复用 `lib/project-settings.ts:89–115` 的现有规则，TS 只负责该项目路径的标记检查/创建，两个拒绝分支写同一处。恢复方式仍是删除该文件后重跑；
该标记不增加配置项、JSON schema 或恢复流程，不改 config.json。复用 audit bootstrap-status/bootstrap-decline。初始化失败如实报告，只撤回本次改动；不静默删除失败测试；全量测试仍受实际授权与定向范围约束。

确实没有测试基础时，按本 Skill 的研究与用户选择准备测试；测试准备后由本入口检查已有单图后端：Claude 宿主检查 `command -v codex`，Codex 宿主确认自身 `$imagegen` 是否可用，保留实际结果供修复阶段选择可选目标图。后端可用不等于已获付费授权，也不证明生成已成功；实际调用仍服从当前授权。不可用时跳过目标图，不冒充已生成。这个准备步骤只确认单图能力，不引用探索方案用的 `DESIGN_SETUP`。Setup 完成后、六阶段开始前，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，再使用 UX 输出；Learning 的时机对应上游主模板 106–108 行，不提前到 URL、测试准备或报告目录确定之前。

只要报告时仅检查现有测试状况，不启动测试框架初始化，也不写测试、配置、CI 或文档、更不提交。这是已有“只要报告”授权边界，不新建 Review 模式或初始化状态；没有测试基础就记录该限制，继续已获准的页面审查及报告。只有另行明确授权初始化，才走上文测试准备分支，不能同时声称此次没有写盘。

测试准备属于本 Skill 的业务步骤，不要求修改动态生成器或注册新能力。已 verified 的 JS 修复沿已有适用回归方法；未 verified、CSS-only 或无框架且已拒绝初始化时不强行新增测试。

<a id="review-6"></a>

## Excluded Behavior

不要求 run/session、CASE、来源 hash 或额外审计身份，不为完整 Review 添加修复汇总 Ledger、跨报告 finding 身份或设计专用 TODO 字段；正式待办沿用公共格式已有 sourceKey，不另造一套来源身份。未授权修复按真实未处理状态记入报告；只要报告不初始化测试、不提交或改应用。

Browser、响应式、选定参考、公共报告读写、系统导出与源码核对规则分别引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)、[Browser Capability](scripts/resolvers/gen-browser-capability-probe.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design Runtime](scripts/resolvers/gen-design-runtime.md)，不在本 Skill 保留另一组公共宽度、确认次数或调用参数。

<a id="review-6-3"></a>

## Independent Source Audit Record

Phase 6 后、问题分类前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 独立源码核对分支，当前入口提供实际页面、baseline 观察、适用设计约束和准确前端源码路径。已选 Plan 的有效约束可以进入输入，但不是源码核对对象；没有 Plan 也照常核对源码。调用参数、并发、宿主、省略、展示、source/status 和审计字段由动态合同定义，不在 Review 复制执行器或日志 schema。

本 Skill 将实际核对结果带入问题分类，区分源码证据与浏览器观察；该记录不替代最终报告，不转换成四种修复状态的额外汇总账本。

<a id="review-7"></a>

## Structure and Semantic Evidence

正式 TypeScript reader/writer 保证固定目录、字段、节点与更新位置；每条生产消费链仍须通过真实调用核对。

```text
已确认产物 → 目录/文件名 → 固定结构/字段 → 生产 writer → 严格 reader → 实际消费入口 → 调用步骤 → 对应正常/错误测试
```

正式产物的 TS 实现只做该产物需要的最小结构约束：固定位置、必需字段、合法类型、约定枚举、完整读取、指定节点更新和无关内容保留。Design Review 的 `TODOS.md` 收尾按 [Existing TODO Cleanup](#review-5-4) 调用既有严格 check、add、annotate-fixed，再读回；本合同不修改其他 Skill 的 TODO 决定流程，也不新增 reader/writer。具体哪些字段可选、哪些值合法，来自已经核对的合同或上游，不能借“更严格”自创 schema。

正式 Markdown 的固定标题/节点、JSON/JSONL 结构由生产代码维护；模型提供语义内容。Shell 调用 CLI，不接管正式 Plan、Review Log/Report 或任务账本结构。不得让测试直接拼一个“正确 JSON”再绕过生产 writer 宣称写入链路已验证。

定向结构验证必须覆盖创建、读取、修改、再次读取和实际消费；修改断言同时检查目标节点确实改变、无关节点没有被改坏。错误输入检查真实退出和磁盘结果，不只匹配一句错误字符串。重跑/中断行为只验证已经定义的合同，不为测试新造状态或恢复机制。

<a id="review-7-2"></a>

### Semantic Boundary

TypeScript 可以保证结构、字段和更新位置，不能保证模型的设计判断一定正确、用户一定批准或截图与需求一定一致。语义需要实际输入、用户决定、浏览器证据和独立核对；模型说“已读、已检查、已批准”本身不算证据。

因此最终验收必须分开报告结构正确、流程正确、页面证据和模型语义。不能用一类通过覆盖另一类未验证，也不能承诺“大模型每次绝不出错”。

<a id="review-7-3"></a>

## Exact Report Updates

报告、finding、scores、baseline 和索引的公共接口引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 及其正式依赖。固定结构的生产写读职责不在 Skill 合同中重新实现。

本 Skill 每次提供本轮准确目标、已执行阶段的语义与真实页面证据，消费返回的准确路径和重新读取结果；核对本轮目标字段确实改变、无关内容保留。Baseline 来自修复前观察，Final 来自真实最终复查；不能用一种分数倒填另一种。模板字面或路径检查不替代截图、交互或实际授权。

<a id="review-8"></a>

## Runtime and Host Wiring

主模板和既有 Section 只负责本 Skill 的业务触发点。公共调用逐项见 [Contract Dependencies](#dynamic-contracts)；前言、Section 展开、宿主产物、安装路径与构建验证分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

引用不增加占位、生成器或参数，不改公共 Context Recovery 名单、生成器消费者说明、代码或脚本。若接线要求现有接口没有的能力，先报告，不在 Skill 合同里另写工具实现。

<a id="review-9"></a>

## Verification

动态工具自身的验证以 [Contract Dependencies](#dynamic-contracts) 中的独立合同为准；本 Skill 只验证调用位置、真实输入、返回的实际消费，以及自己拥有的业务和产物交接。

测试按来源读取、用户决定、语义生成/观察、局部修改、正式发布、相邻交接与宿主消费分成短职责。正式 reader/writer 的输入输出要真实执行，模型是否读正文、看图、理解来源另保留真实事件；预制输入、免费替身与真实模型证据分开，不用元数据或测试名冒充完整执行。

免费与另获授权的必要付费在同一版完整通过两轮。timeout、stream error、error_max_turns、未跑、跳过、缺 transcript 与零断言都不算通过；失败保留，不自动重试或重跑前段补证据。隔离 HOME、PARAX_STATE_ROOT、TMPDIR 与夹具 cwd，真实认证边界不变。

<a id="review-9-7"></a>

## Scenario Verification

本 Skill 专属场景覆盖：URL/范围与认证、可选参考实际消费、十维度和各模式的真实观察、旧基线使用、实际页面和 baseline 进入源码核对、源码意见进入分类、获授权最小修复和风险判断、非平凡问题生成/展示单张目标图后修复、微小或不可用时跳过目标图、修复后准确目标/after 输入核验并将真实通过/失败或未核验原因写回原 finding、修复后的真实终审、JS 回归适用/跳过/失败延期与 test commit 不计风险、report-only 跳过生图与修复且不虚填 final、报告/索引回读及已有 TODO 的准确更新。TODO 定向检查缺席不创建、损坏不覆盖、新增延期项、确实修好的准确条目标注、不充分证据不标注、无新增提问、无关条目保留、同输入重试、同日复审与问题编号复用，并通过规划入口使用的同一严格 reader 验证实际写后内容。

公共截图数量、组件预览、复制批准、系统预览确认、字段、路径算法和故障分支不在这里列第二套矩阵；验证本 Skill 是否正确调用并消费对应公共合同。直接交接只采用所需的最短生产者→消费者段，不提前验证其他 Skill 的完整业务，不把合成起点当作前序真实执行成功。

<a id="review-10"></a>

## Production and Test Reachability

改造每个生产入口时，列出本轮新建、修改、被替换的函数、参数、常量、类型、字段、CLI 子命令、resolver 和文件，并追踪真实调用：

```text
Skill/Section → resolver/生成产物 → CLI → library → writer/reader → 消费步骤
```

只有测试引用不算生产使用。没有真实生产调用的属于孤儿候选；先确认它是否是明确公共入口或被动态生成调用，不能单靠静态引用为零删掉它。确认本轮造成断接后同步清理，不保留一整套旧功能只为了旧测试。

测试也列出实际被运行的 test、helper、fixture、断言和对应业务。删除/替换业务后，清理由此失去作用的测试代码；不能有“看起来跑了，其实断言恒真”或从中间喂入绕过被测入口的验证。

反面例子同样明确：finalized 的 prepare/write/read/list 和audit report/baseline 接口由 CLI 使用；反馈/批准及视觉比较等共享能力继续按各自产消链保留。旧下游调用不作为恢复本轮两个入口旧 API 的理由；不能据个别孤儿函数断言共享整库都是孤儿。以当前磁盘代码和生成文本为准，不用滞后的图索引推断完成度。

孤儿审计只覆盖本次改动造成的断接与必要调用方，不清整个仓库或重构未授权下游；生产代码和测试 helper 分别以真实调用与有效断言为依据。

<a id="review-11"></a>

## Alignment and Boundary

业务依据保留本文件各段对应的上游来源；公共动态构建的适配与验证依据只引用 [Contract Dependencies](#dynamic-contracts)，不借上游对照重新改公共工具。

相同产物由生产者合同定义，消费者写明适用条件、准确 reader、实际内容如何进入判断，以及失败停在哪里。相同公共能力由动态合同定义，Skill 只写调用位置和语义输入输出。本文不记录旧修改经过、历史通过回执或未来修改公共实现的清单。

### Template and Command Mapping

下表列出两侧主模板与 ParaX 分段中的全部占位。上游 tier 4 与 ParaX tier 2 分别使用自己的前言；动态内容直接引用 Contract Dependencies，不以对照为由改公共工具。上游主模板连续编排阶段；ParaX 的三个既有分段只拆阅读位置，不改变阶段先后。

| gstack Template Entry | ParaX Contract Entry | Placement and Ownership |
|---|---|---|
| `PREAMBLE`，tier 4 | `PREAMBLE`，tier 2 | 入口；公共环境和权限规则分别由各自前言负责 |
| `GBRAIN_CONTEXT_LOAD`、`GBRAIN_SAVE_RESULTS` | 不调用 | 已排除 gbrain |
| `BROWSE_SETUP` | Design Review Policy 内嵌 Browser Capability Probe | Setup 的实际浏览器操作前；不新增独立浏览器占位 |
| `TEST_BOOTSTRAP` | Browser and Test Preparation 正文 | Setup 中，图片能力检查前；已有测试、拒绝标记、初始化和 report-only 按本合同处理，不新增生成器 |
| `DESIGN_SETUP` | Browser and Test Preparation 的单图后端检查正文 | 测试准备后检查真实后端；不调用 ParaX 同名的 A/B/C 探索流程，不新增占位或生成器 |
| `LEARNINGS_SEARCH` | `PRIOR_LEARNINGS` | Setup 后、UX 和六阶段前 |
| `UX_PRINCIPLES` | `UX_PRINCIPLES` | 六阶段前；公共规则用于实际页面，不替代观察 |
| `DESIGN_METHODOLOGY` | `DESIGN_REVIEW_POLICY` 与 `SECTION:audit-and-fix` 的六阶段正文 | 公共工具负责模式、取证及报告接口；本 Skill 负责十维度、交互阻力、评分理由和每项实际观察 |
| `DESIGN_HARD_RULES` | Technical Review Criteria 中的 PDR 规则引用 | 六阶段页面判断使用同一份分类、拒绝项、七项检查与 blacklist；不新增 ParaX 占位 |
| `DESIGN_OUTSIDE_VOICES` | `DESIGN_OUTSIDE_VOICES` | Phase 6 基线后、Phase 7 分类前；公共 Review 分支提供实际源码核对结果 |
| `SLUG_SETUP` | Preamble 的身份与 `audit report-finalize` | 项目目录及索引身份由现有工具管理，不重新拼路径 |
| `LEARNINGS_LOG` | `CAPTURE_LEARNINGS` | 报告回读及已有 TODO 处理后 |
| 根系统检查与 Phase 2 导出 | `DESIGN_SYSTEM_POLICY:review` | Setup 完整读取，Phase 2 提交实际提取的系统并完成公共确认流程；不延后到最终报告才首次确认 |
| 主模板 Setup / Phases 1–9 / Phases 10–11 | `SECTION_INDEX:design-review`、`SECTION:intake-and-browser`、`SECTION:audit-and-fix`、`SECTION:report-and-followup` | 既有分段依次承载准备、审查修复、发布收尾；宿主展开方式引用 Sections |
| 前言的 Cross-session decisions | `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；长期决定确认时记录，不等报告、索引或收尾 |

| gstack Command or Operation | ParaX Call Site | Alignment and Boundary |
|---|---|---|
| Setup `$B status`、DESIGN.md 读取、`git status --porcelain` | 公共浏览器能力和系统 reader；Setup 工作树决定 | 保留实际会话与系统全文；脏工作树在 Setup 处理，report-only 不授权写源码 |
| `TEST_BOOTSTRAP` 的文档读取、框架检查、依赖/CI/文档/commit | Browser and Test Preparation；现有 `audit bootstrap-status/bootstrap-decline` | 上游 `scripts/resolvers/testing.ts:3–188` 的准备职责保留，拒绝标记只改为既定 slug 目录，所有写入遵守实际授权 |
| `gstack-slug`、`mkdir`、Write 初始报告 | `audit report-create` | Setup 创建同一日期报告；固定路径和节点由现有 TS 接口管理 |
| `$B goto/snapshot/responsive/console/perf/js/css` | Design Review Policy 的真实浏览器接口 | 上游 `scripts/resolvers/design.ts:93–356` 的观察目的保留；实际视口与登录处理使用 ParaX 公共工具，不复制 cookie 导入 |
| Write finding、baseline 和 Regression | `audit report-finding/report-section/report-scores`、`baseline-read/baseline-write` | 边查边写；旧基线先读取、比较，再写本轮修复前基线；报告结构与评分含义由本合同拥有 |
| Phase 2 保存 DESIGN.md | Design System Policy 的 review 接口 | 全文预览、差异与最终确认交公共工具；不自动覆盖 |
| Phase 7 分类与 Phase 8 源码定位 | 本 Skill 的影响排序、准确源文件调查 | 上游主模板 142–187；少改、CSS 优先，未授权或不可修的明确 deferred |
| `$D generate` | 现有 `parax-design.ts imagegen`／Codex 宿主自身 `$imagegen` | 上游主模板 169–179；每问题单张目标图，展示 before 与目标后修复；不调用多方案 Board |
| `$D verify --mockup --screenshot` | [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) 的 `parax-design.ts verify` | 上游主模板 255、`design/src/diff.ts:94–104`；最终复查中核验准确两图，真实结果进入同一 finding；不借用 Plan/CASE/QA 绑定记录 |
| `git add <only-changed-files>`、`git commit`、`git revert` | 获准的逐项修复、test commit 和回退 | 上游主模板 189–246；提交→复测→判定，风险阈值保留，不自动扩大权限 |
| Phase 9 最终复查 | 重走受影响页面和实际目标比较 | Final 来自真实复查，退化明确警告；没有修复或复查不倒填分数 |
| Phase 10 主报告与索引、Phase 11 TODO | `audit report-finalize` → `report-read` → TODO check / add / annotate-fixed / check | 上游主模板 261–300；业务、时机和不逐项询问保持一致，既有 TS 保证正式格式（第 4 类）；缺 TODO 不创建，随后保存 Learning |
| 可选 Plan、批准图、已选 HTML 成品 | Selected Reference Readers 的既有接口 | ParaX 已确认的上游产物消费；不变成强制前置、自动找旧原型或额外批准链 |

<a id="review-constraints"></a>

## Constraints

只调整本 Skill 和本合同明确的产物消费；共享与其他 Skill 的业务不顺带修改。直接 main，不用 Agent、Workflow、分支或 worktree；参考仓库只读，不读、复制或修改真实认证文件。实现、Browser、付费测试、提交和推送分别服从实际授权。本次合同整理不执行这些业务动作。免费与必要的获准付费场景在同一版完整通过两轮才验收；失败、未跑和未验证分别如实报告。
