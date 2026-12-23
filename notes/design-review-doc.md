# Design Review Contract

本合同只定义 `/parax:design-review` 对真实运行页面的审查、获授权修复、复测和正式报告。Plan、批准图与 HTML 成品都是可选参考，没有 Plan 也可独立审查。

<a id="contract-relations"></a>

## Contract Relations

公共规则直接链接动态合同：[Design Runtime](scripts/resolvers/gen-design-runtime.md)、[Design System Policy](scripts/resolvers/gen-design-system-policy.md)、[Design HTML Policy](scripts/resolvers/gen-design-html-policy.md)、[Design Review Policy](scripts/resolvers/gen-design-review-policy.md)。下文 Contract Dependencies 列出本入口实际关联的具体合同。

跨 Skill 链接说明产物交接或由对方拥有的业务规则；动态能力始终直接链接其独立合同。Plan 中的 Approved Mockups、项目设计规范、批准图和 HTML 成品都按各自生产者和本轮实际选择消费。

| Producer | Consumer | Artifact and reader | Timing and boundary |
|---|---|---|---|
| 运行中的应用 | /design-review | 真实 URL、页面截图和交互 | 审查主体；页面观察须来自真实浏览器，源码和参考图仅供对照 |
| [/plan](plan-doc.md#formal-plan)、[PDR](plan-deisgn-review-doc.md#pdr-15)、经批准写回的 [Shotgun](design-shotgun-doc.md#shotgun-publication) | /design-review | 用户明确选定的 Plan 完整快照及适用准确 PNG | 仅作为可选参考；不创建 Plan 修订 |
| [Consultation](design-consultation-doc.md#consultation-visuals)、[Shotgun](design-shotgun-doc.md#shotgun-visuals) 或 [PDR](plan-deisgn-review-doc.md#pdr-15) 设计目录 | /design-review | [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的批准结果及准确 PNG | reader 后另读图；不覆盖 Plan 来源，不创建批准或 Taste |
| [/design-html](design-html-doc.md#html-4-1) | /design-review | 用户明确选作参考的 finalized metadata 和实际源码 | 仅作为可选参考，不视作批准目标图 |
| [Consultation](design-consultation-doc.md#consultation-system) 或获准导出的入口 | /design-review | 项目最上层的 DESIGN.md；system check | Setup 读全文；Phase 2 仍实际提取页面系统，不用文档替代观察 |
| 先前 Design Review | 回归比较步骤 | 旧基线逻辑路径；baseline-list、baseline-read | 核对 URL，在本轮同名写入前完整读取和比较 |
| /design-review | 用户、后续明确选用的审查 | 日期主报告、baseline、索引及已有 TODOS.md 的实际更新 | 用发布回执交付，随后只处理获准的待办 |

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
| [gen-design-review-policy](scripts/resolvers/gen-design-review-policy.md#branches) | 无参数；URL、mode、范围、已选参考及本问题目标图/实测截图 | Setup、浏览器审查、评分、目标核验、报告发布与收尾 | 真实页面证据、两图核验结果、报告、baseline 和最终结果 |
| [gen-design-system-policy](scripts/resolvers/gen-design-system-policy.md#branches) | review | Setup 读取；Phase 2 导出提案 | 入口检查结果、获准写入的回执和规范全文的严格读回 |
| [gen-design-runtime](scripts/resolvers/gen-design-runtime.md) | design-review；源码核对传实际页面、baseline 观察、适用设计约束和准确源码路径 | 六阶段前 UX；Phase 6 后源码核对 | 页面判断规则、实际核对意见与 source/status |
| [gen-browser-capability-probe](scripts/resolvers/gen-browser-capability-probe.md) | 由 Review Policy 内嵌 | 公共合同规定的浏览器操作前 | 真实可用结果及公共失败出口 |
| [gen-prior-decisions](scripts/resolvers/gen-prior-decisions.md) | 当前项目 | 入口 | 适用约束 |
| [gen-prior-learnings](scripts/resolvers/gen-prior-learnings.md) | design-review / 当前审查 | Setup 完成后、UX 和六阶段之前 | 供本轮页面审查核实使用的相关经验 |
| [gen-capture-decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions) | 适用长期决定 | 入口载入规则；形成适用长期决定时立即执行 | 实际记录结果，随后继续原业务步骤 |
| [gen-capture-learnings](scripts/resolvers/gen-capture-learnings.md) | design-review | 结束前 | 适用经验 |
| [gen-todos-policy](scripts/resolvers/gen-todos-policy.md#flow) | 既有 check、add、annotate-fixed 接口 | 报告与索引确认后，仅处理获准的已有 TODOS.md | 使用初始规范快照和各项写入回执；不逐项询问 Add／Skip |
| [Skill Build](scripts/gen-skill-docs.md)、[Sections](scripts/resolvers/gen-sections.md)、[Host Documents](scripts/host-docs.md) | 当前 Skill 模板及 Section manifest | 构建与宿主生成 | 同一业务的生成文档和宿主入口 |

<a id="review-flow"></a>

## Flow and Branches

在入口读取 `PRIOR_DECISIONS` 时，同处展开 `CAPTURE_DECISIONS` 的[设计入口规则](scripts/resolvers/gen-capture-decisions.md#design-decisions)。本轮任一步形成适用长期决定时，立即按公共规则记录，再继续该步骤。新决定、改口、不适用和失败均按公共合同处理；Learning 在结束前处理。

```text
At any stage: applicable durable decision → public capture immediately → resume that stage
Same run resumed → retain decisions, evidence, exact paths and receipts → first unfinished step
Approved project write restricted → keep pending; continue independent audit → resume when writable after actual Plan Mode exit
New audit / Prior Decisions / immediate decision rule → URL / scope / mode → optional selected Plan/mockup, directory approval or finalized prototype; check root design system
  → Setup worktree check; non-report-only + uncommitted changes → commit/stash under current permissions, or abort and end
  → browser capability preparation; if Setup ends before report creation, follow the same authorized stash restoration and end without a report
  → existing tests or bootstrap/skip decision; report-only alone skips bootstrap; separate authorization and project write access allow the agreed setup
      framework research → web search, or the built-in recommendation table when search is unavailable
      bootstrap choice with multiple runtimes → ask which to set up first, or choose sequential setup
      bootstrap selected → initialize only the authorized scope and order
        dependency install still failing after one debug → revert dependency changes, warn, continue without tests
        full test suite passes → CI (no CI detected → GitHub Actions; other CI → note only) / docs / commit
        still failing after one fix → revert all bootstrap changes and warn
  → entry checks the single-image backend
  → report setup → Prior Learnings / UX → first navigation; blocked → handoff / resume → confirm URL and snapshot, skip evidence for pages still blocked
  → first impression → inferred system / optional export using Setup result → ten-dimension page audit with per-page performance; save, read and show each page's annotated screenshot; cite it in the relevant findings
      each Phase 3 to 5 finding: unapproved deviation from DESIGN.md → higher severity when recorded
  → mode-appropriate interaction and cross-page checks → save pre-fix scores
      use the supplied baseline path first; explicit Regression with URL alone → audit baseline-list → select the latest same-URL record in the project database
      → audit baseline-read with the selected logical path → compare if the URL matches; same output path → save Regression before replacement
  → save current baseline; baseline not saved → hold fixes, final scores and publication
  → public source audit → classify
      ├─ authorized fix → optional single target / show before and target → minimal fix → record Files Changed on this finding; leave Commit SHA blank until committed
      │    → wait for commit authorization if needed → commit → record the actual Commit SHA on this finding → same-state retest → record actual disposition on this finding / applicable JS regression / risk check → next finding → actual final audit
      │    ├─ generated target + actual same-page/state after → public verification → real pass/fail or unverified
      │    └─ target but missing matching after → record why unverified; no target → skip comparison
      └─ report-only/defer → record the unhandled findings and limits; no invented final score
  → when publishable (explicit Regression requires comparison): finalize → use confirmed report and index → authorized existing TODO follow-up
       missing → skip without creation; invalid → report and stop this TODO flow
       canonical → add new deferred items / annotate genuinely fixed items → consume each write receipt
  → restore this run's authorized stash when writable; otherwise keep restoration pending
  → learning → exact report handoff
```

公共节点的具体分支直接引用 [Contract Dependencies](#dynamic-contracts) 中的对应合同；下表只定义本 Skill 的业务分支和消费责任。

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 同轮续做与项目权限 | 新审查从 Setup 开始；同轮续做沿用选择、证据、报告及回执；已准但受限的项目写入留待可写 | 按[项目写权限与续做](#permissions-and-resume)只续首个未完步骤，继续独立审查及可发布的状态目录产物 | 不重建本轮报告，不重做已完成步骤，待写不充当退出门槛 |
| 长期决定 | 形成适用长期决定时按公共规则立即记录，随后返回当前步骤 | 入口载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md#design-decisions)；新决定、改口、不适用和失败按公共规则 | 无 Plan 也可记录，形成适用决定时立即记录 |
| URL 与模式 | 主分支缺 URL 提问；特性分支定位真实服务 | 引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的范围和模式 | 抽样不冒充全站；没有 Plan 也可单跑 |
| 可选参考 | 用户选定才读，缺席照常审查 | 按[参考读取](#review-3-1)消费同一 Plan 快照及适用行、所选目录批准与 PNG、所选 HTML 成品 | 读取真错报原错，只缺相应对照；不静默换图 |
| 工作树 | 非 report-only 且发现未提交改动时，在 Setup 问 commit/stash/abort；只要报告不要求 clean | abort 就结束；其余只执行明确选择且获准、可写的动作 | 在 Setup 处理，不自动 stash/提交 |
| 浏览器准备 | Setup 先确认浏览器能力，不提前导航 | 引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 内嵌的 Browser Capability | 实际可用才继续；建报前结束走本轮 stash 恢复出口；继续时先建报告再导航 |
| 导航与登录 | 报告创建后首次导航；受阻用公共 handoff/resume | 以落地 URL 和快照确认目标页 | 仍受阻就略过该页取证，保留已完成的审查 |
| 已有测试 | 先读文档、配置和实际测试证据 | 沿用已知命令；不明时确认，当轮使用确认的命令；非 report-only 且已获准、项目可写时才记入 CLAUDE.md 的 Testing 节；读 2 至 3 个样例 | 不靠猜命令探测、不覆盖既有框架 |
| 无测试基础 | 仅有报告授权就跳过初始化；另获初始化授权且项目可写时，按[测试准备](#review-5-7)执行获准范围；允许 Skip | 研究时搜索不可用则用内置推荐表；最小测试/文档/CI 提案按正文执行；依赖安装调试一次仍失败则撤回依赖改动、告知并继续无测试审查；完整测试集通过后才进入 CI、文档和提交，仍失败撤回全部初始化改动；未检测到 CI 时默认 GitHub Actions | 只处理本次文件；仍失败的新测试修正一次后删除 |
| 多个运行时 | 没有测试基础并进入初始化选择时，询问先处理哪个，也可选择依次初始化 | 按用户选定的运行时和顺序执行获准的初始化 | 核对实际处理范围和顺序与用户选择一致 |
| 拒绝位 | 不需要测试和 Skip 记同一项目配置 | `audit bootstrap-status` 查询，`bootstrap-decline` 记录，`bootstrap-clear` 撤销 | 只跳初始化，不跳既有测试或页面审查 |
| 图片后端 | 测试准备后由本入口检查单图后端 | 按 Browser and Test Preparation 保留实际可用结果 | 不可用跳过可选目标图 |
| 六阶段 | 实际第一印象、系统、十维度、交互、跨页和评分 | 逐页测性能，保存、读取并展示标注图，相关 finding 引用该图定位元素；评分用公共口径；Full/Deep 实走流程；Quick 遵守公共缩减范围 | 未执行不写通过；启发式不当真实满意度 |
| 系统导出 | Phase 2 沿用 Setup 的根规范检查结果 | 按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) 提议或略过，获准且可写才发布 | 成功用规范读回核对目标和全文；失败只影响导出 |
| 系统偏离 | Phase 3 至 5 的问题偏离项目最上层的 DESIGN.md 且没有适用批准 | 记录该问题时提高严重度，Phase 6 评分、baseline 和随后的分类都使用提高后的等级 | 该问题等级高于未偏离时的判断，评分与 baseline 反映这一等级 |
| 回归及同日新审查 | 优先读明确给出的旧基线路径；显式 Regression 只给 URL 时，用 `audit baseline-list` 选择最新同 URL 基线再读；按[基线规则](#review-4-3)处理同路径、不同路径和显式 Regression | 同路径旧基线须等比较节保存后才覆盖；新审查可替换同日同域报告 | 只列复查确认的已解决项；本轮基线未保存则暂缓修复、终评分和发布 |
| 源码核对 | Phase 6 后、分类前引用公共分支 | 实际页面、baseline 观察、适用约束和准确源码路径交 [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 真结果进入分类，不替代页面观察或最终报告 |
| 不可修或未授权 | 明确 deferred 和原因 | 记录实际结果；仅有报告授权时不改应用、测试或 CI | 仍正式交付报告，不伪造 final |
| 最小修复 | CSS 优先；获准逐项提交后复测 | 同页同状态核对操作、快照变化与控制台，保留 before/after | 按[逐项复测](#review-5-2)先把真实处置和实际改过的文件写回原 finding，有真实提交才记提交号，再处理下一项 |
| 目标图 | 获授权修复中的非平凡问题且后端可用才生成；微小或不可用跳过 | 单图后端接收本问题 brief 和准确目标路径；展示真实 before 与目标图后修复 | 一项问题一张目标图，不把目标当 before/after |
| 目标核验 | 仅比较同一问题的目标与同页同状态实拍 after | 按 [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) 将实际结果写入本问题 Fix Result | 无目标略过；有目标缺匹配 after 或调用无效，说明未核验原因；有效不通过记不符合 |
| JS 与 CSS | 已 verified 的 JS 行为修复且有测试基础才补回归；其余按正文跳过/延期 | 读相近测试、复现准确条件，只跑新增测试文件；不改既有测试/CI | 记录实际结果及适用 test commit；仍失败的新测试删除并延期；测试提交不计修复风险 |
| 修复风险 | 每 5 次修复或 revert 计算；超 20% 确认，30 次停止 | 使用 Execution Stages and Scoring 的既定增量 | 无授权不回退；退化警告，不篡改 baseline |
| 报告与索引 | 符合[发布条件](scripts/resolvers/gen-design-review-policy.md#branches)才 finalize；report-only 不虚填 final | 成功直接消费已核对的报告、摘要和索引路径；结果未明才核实 | 显式 Regression 缺比较节不发布；主报告与索引同一事务发布 |
| 已有 TODO | 报告与索引确认后仅处理获准的已有文件；缺席不建，损坏停止待办流程 | check 取规范快照；add 登记新增延期项，annotate-fixed 用准确 ID 标注已修项 | 按写入回执区分实际更新、已有开放项和历史完成项；不逐项追问或例行重读 |
| TODO 来源与重试 | 使用公共格式已有 sourceKey | 同一语义输入重试沿用来源；旧条目按实际内容和证据匹配后使用返回 ID | 不用可覆盖报告路径或重复的 FINDING 编号冒充跨次唯一来源，不误覆盖其他问题 |
| stash 与交付 | 建报前正常结束与报告收尾都只恢复本轮获准创建的 stash；受限时按[项目权限](#permissions-and-resume)待恢复 | 可写时恢复；冲突报告；有报告才交付准确路径和限制 | 不覆盖改动、不操作其他 stash |

### Branch Paths

```text
同轮续做与项目权限 → 已建报告沿原路径继续；只续首个未完步骤；受限项目写入待实际退出且可写后沿原授权执行
长期决定 → 形成适用长期决定时按公共规则立即记录，随后返回当前步骤
URL 与模式 → 主分支缺 URL 提问；特性分支定位真实服务
可选参考 → 选定才读 Plan 及适用四列图、目录批准或正式 HTML 成品；缺席或读取失败不挡独立审查
工作树 → 非 report-only 且发现未提交改动时，在 Setup 问 commit/stash/abort；只要报告不要求 clean
浏览器准备 → Setup 确认能力，不提前导航；建报前正常结束走本轮 stash 恢复出口；继续时先建报告
导航与登录 → 受阻交接，用户确认后 resume → 由落地 URL 和快照确认目标；仍受阻略过该页取证
已有测试 → 读文档、配置和实际测试；使用已确认命令，另获项目写权限才记入文档
无测试基础 → 仅有报告授权就跳过初始化；另获初始化授权且项目可写时按获准范围准备测试；搜索不可用时用内置推荐表；允许 Skip；依赖安装调试一次仍失败则撤回依赖改动并继续无测试审查；完整测试集通过后才进入 CI、文档和提交，仍失败撤回全部初始化改动；未检测到 CI 时默认 GitHub Actions
多个运行时 → 初始化选择时询问先处理哪个，也可选择依次初始化；按用户选定范围和顺序执行
拒绝位 → 不需要测试和 Skip 设置同一项目拒绝位
图片后端 → 测试准备后由本入口检查单图后端
六阶段 → 第一印象、系统、逐页十维度与性能审查（保存标注图、读图展示、相关 finding 引图定位）、交互、跨页与公共口径评分
系统导出 → 沿用 Setup 结果；真错跳过导出，获准发布后取规范读回
系统偏离 → Phase 3 至 5 的问题偏离项目最上层的 DESIGN.md 且没有适用批准时，记录即提高严重度，评分、baseline 和分类使用提高后的等级
回归及同日新审查 → 优先读指定旧基线；显式 Regression 只有 URL 时用 `audit baseline-list` 选择最新同 URL 记录再读 → 按公共分支比较和保存比较节，同路径旧记录此后才覆盖；本轮基线未存暂缓修复、终评分、发布
源码核对 → Phase 6 后、分类前引用公共分支
不可修或未授权 → 明确 deferred 和原因
最小修复 → CSS 优先；提交后同状态复测并记录实际处置；按实际改动记文件，有提交才记提交号，再处理下一项
目标图 → 获授权修复中的非平凡问题生成并展示单张目标；微小或不可用跳过
目标核验 → 同一问题的目标与同页同状态 after 才比较；无目标跳过，有目标缺匹配 after 或调用失败则说明未核验原因
JS 与 CSS → verified 的 JS 行为修复且有测试基础才补回归；未验证、CSS-only 或无框架且拒绝初始化时跳过；仍失败的新测试删除并延期
修复风险 → 每 5 次修复或 revert 计算；超 20% 确认，30 次停止
报告与索引 → 符合模式与基线条件才发布；使用完整发布回执，未明才核实；report-only 不虚填 final
已有 TODO → 确认报告和索引后，按授权处理已有规范文件；缺席或损坏不写，按各项实际回执交付
TODO 来源与重试 → 使用公共格式已有 sourceKey
stash 与交付 → 建报前正常结束或报告收尾，按当前写权限只恢复本轮获准创建的 stash；受限待恢复，冲突报告
```

<a id="review-3"></a>

## Upstream Artifact Boundary

PDR 的交接见 [Artifact Handoff](plan-deisgn-review-doc.md#pdr-23) 和 [Handoff and Exit](plan-deisgn-review-doc.md#pdr-24)。

正式 Plan 的 Approved Mockups 节点、字段和写入规则直接引用 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)。消费对象是当前 `PLAN_FILE` 中的图片关联键和文字约束。

本轮选定正式 Plan 时，复用 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#branches) 的准确 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`；尚未取得快照才对选定路径调用 `parax-plan.ts read-published`。从同一快照取需求和流程；把适用的 `## Eng Review Failure Modes` 用于检查对应页面状态，和需求分开。`proposedDesign` 与 `approvedDesignDirection` 提供设计约束。本入口只读正式 Plan，不创建修订。

批准图片目录通过 `parax-design.ts approval read <design-dir>` 读取。保留 Plan 指定的图片，目录当前批准的另一张图单独对照。两者不一致时说明事实和影响。同一 screen/day 的图片可能被后续写入覆盖；复用路径时须按本次实际读到的像素判断。读不到图或发现实际内容冲突时停止使用该视觉参考，不伪称读过原图。

项目最上层的 DESIGN.md、TODOS.md 与其他 slug 状态目录产物分别按各自生产者合同读写。本入口的日期报告、baseline、截图和索引使用下文规定的固定位置。

HTML 支持 Plan 之外的图片、原型、描述来源；Review 针对真实运行页面。

PDR 评审设计计划，HTML 把选定设计做成页面，Review 检查运行页面，三个入口各自单独运行。Consultation 和 Shotgun 的推荐与交接分别按各自合同执行。
消费者按自己的入口条件读产物。

正式 writer/reader 校验结构和实际文件，不替模型读取或理解正文、PNG 与运行页面。证据须分开：接口存在、生成文本要求调用、实际调用返回完整数据、模型实际消费内容、浏览器及真实模型行为。
沿各生产者的 writer/reader 合同消费产物，不把路径存在或 reader 成功当作已完成语义消费。

<a id="review-3-1"></a>

## Selected Reference Readers

**正式 Plan 与批准图**

- **来源：** 正式 Plan 和 `/plan-design-review`／`/design-shotgun` 写入的 Approved Mockups，**仅当明确选定 Plan**
- **正式读取的结果：** 保留[同一正式快照](plan-doc.md#formal-plan)中 `approvedMockups` 每行的 `path` 原键供 CASE 关联。按 `screen` 匹配当前页面，复用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md#branches) 的 `mockupPaths` 结果，打开原行对应的本地 PNG，以 `direction` 和 `notes` 对照目标方向与实施约束。四列归 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 定义；没有适用行时继续使用有效的 Plan 文字。
- **审查时怎样使用：** Setup 阶段、`audit report-create` 之前取快照并判断图片是否适用；页面审查及最终核验时，将图中可观察约束与**真实浏览器截图**比较。参考图与实测截图分开记录，按图中内容判断适用性。
  报告 `Scope/References` 只记实际读过的 Plan/图片，观察正文对应截图并写明比较限制

**目录批准图**

- **来源：** 明确选定且适用于被审页面的 PDR、`/design-shotgun` 或 `/design-consultation` 目录当前批准
- **正式读取的结果：** 引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 `approval read`，消费所选目录的严格结果并**另读**准确 PNG；保留 Plan 所选图片，差异单列。
- **审查时怎样使用：** 实际页面视觉审查时，以已选图片和反馈作为对照；报告写真实图片路径、相关截图及具体观察，不宣称图片自动获批或已完成可执行比较

**项目最上层的 DESIGN.md**

- **来源：** 已发布的项目最上层的 `DESIGN.md` 与已选 Plan 的设计文字
- **正式读取的结果：** 引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 review 分支，消费系统全文或公共缺失结果；若选 Plan，其设计节点来自同一次完整严格快照。
- **审查时怎样使用：** Setup 时读取，在 Phase 2 页面系统提取及 Phase 3 至 5 一致性判断中作为任务约束，对照对象仍是**运行页面**；Phase 3 至 5 的问题偏离项目设计规范且没有适用批准时，记录时即提高严重度，Phase 6 评分、baseline 和随后的分类都使用提高后的等级。Phase 2 仍从页面提取系统，不用项目设计规范或 Plan 文字替代观察；Phase 2 是否提议导出取决于入口检查结果，按 [Design System Policy](scripts/resolvers/gen-design-system-policy.md#branches) 处理（[Section 5.5](#review-5-5)）

**HTML 成品**

- **来源：** 明确选定的 `/design-html` 成品
- **正式读取的结果：** 按 [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md#branches) 对选定的准确目录调用一次 `parax-design.ts finalized read "<exact-design-dir>"`，消费同一返回的完整 `metadata` 与 `content`，包括保存后用户已改过的源码。
- **审查时怎样使用：** 仅在用户要求使用原型参考时于审查准备阶段读取源码，用于理解运行页面；截图须由浏览器取得，目标图另走批准流程。
  报告 References 只列已消费的正式 Plan 引用和实际读过的文件

**旧审查基线**

- **来源：** 明确给出旧基线逻辑路径时直接调用 `audit baseline-read`。显式 Regression 只给 URL 时，用 `audit baseline-list` 取得按运行日期倒序排列的 `baselines`，每项含 `path`、`date`、`url`。选最新的同 URL 记录，再按 `path` 读取。其他模式遇到同 URL 旧基线时也比较。
- **正式读取的结果：** 通过 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的 `audit baseline-read "<selected-baseline-path>"` 取得旧基线全文；内容结构只在本合同 [Baseline](#review-4-3) 定义。
- **审查时怎样使用：** 按 [Regression Baseline](#review-4-3) 在本轮 `baseline-write` 之前比较旧数据与当前页面证据。不同报告的同名 FINDING-NNN 分别判断。

<a id="review-4-2"></a>

## Audit Artifacts

主报告、基线与索引存入[项目库](db-storage-doc.md#storage-layout)的 `parax_designs`。以下报告和基线路径为 CLI 逻辑定位符，只有截图目录实际落盘：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/design-audit-YYYYMMDD/
  design-audit-<domain>.md
  design-baseline.json
  screenshots/
```

截图都放在本报告的 `screenshots/` 目录。响应式截图按 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 使用“页面状态 + 宽×高”的唯一文件名，覆盖其规定的全部宽度；第一印象、问题修复前后及可选目标图也各用一个未被其他问题或旧报告引用的准确路径，报告只引用实际写成功的路径。Phase 3 逐页保存标注截图（如 `screenshots/<page>-annotated.png`），沿用未占用路径规则。实际读取该图向用户展示；相关 finding 的 Evidence 引用准确图片路径，说明标注元素与观察。目标图是可选产物，不要求每项 finding 必须生图。问题引用的截图按主报告 ID 批量登记到 `parax_assets`。项目索引的逻辑路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>-<branch>-design-audit-<datetime>.md
```

索引是一行审查摘要加完整报告逻辑路径。`audit` 按运行键和域名区分；同日同域新审查先严格读旧记录，再用本轮 Scope 整份覆盖。同轮续做沿用已有报告。不同域名共用日期目录下的截图目录，截图靠唯一路径区分。`baseline` 用日期目录名作运行键，每个项目每天一条。`audit_index` 用索引文件名作运行键，同键覆盖，不同键在同一天也分别保留。索引逻辑路径保留 slugify 处理的登录名、sanitizeBranch 处理的分支及本地 `YYYYMMDD-HHMMSS`，detached HEAD 的分支段写作 `head`。发布时报告和索引在同一事务提交。

主报告和截图目录使用上述项目状态目录中的 designs 位置。报告中的 domain 从实际目标 URL 取得，文件名的 domain 段仅取主机名。

报告逐问题补充 Fix Status（verified / best-effort / reverted / deferred）、Commit SHA（实际有时）、Files Changed、Before/After screenshots；汇总总 findings、verified/best-effort/reverted 数量、deferred、Design/AI Slop baseline→final，以及 PR summary 一行。

每个 finding 至少有一张能定位问题的真实截图，随发现逐项写入报告。`Quick Wins` 节列出 3 至 5 个高影响且预计少于 30 分钟的修复建议；实际不足时按真实数量列出。

<a id="review-4-3"></a>

## Regression Baseline

基线保存以下六个顶层字段；findings 中每项包含四个字段：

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

categoryGrades 示例只列出两个维度，实际记录全部十个技术维度。categoryGrades 记录十个技术维度的等级，评分理由留在报告；十维度的本地键名对应在[Section 4.6](#review-4-6)固定。

Phase 6 记录本轮修复前评分和发现；修复后的成绩只写主报告。按[旧审查基线的来源](#review-3-1)选定准确逻辑路径后读取，核对返回的 URL。与本轮 URL 相同时，按 [Review Policy 的评分与历史比较](scripts/resolvers/gen-design-review-policy.md#branches) 比对旧数据与本轮页面证据并写 `Regression` 节。只有复查了对应页面和状态才列为已解决。旧基线与本轮写入同路时，须等旧数据已读、已比较且比较节保存成功才覆盖；不同路径的历史比较失败，报告原错，仍可保存本轮基线。没有匹配旧基线就跳过比较。

各模式都用 `audit baseline-write` 保存本轮修复前基线，消费返回的准确路径和六字段基线；`date` 用本地 YYYY-MM-DD。基线未保存就保留审查，暂缓修复、终评分和发布；显式 Regression 缺比较节时也暂缓发布。

<a id="review-4-4"></a>

## Reference and Execution Boundaries

可选参考、准确读取、Browser 与交付错误引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)；系统引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)，源码独立意见引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md)。

本 Skill 以真实运行页面为主体，可无 Plan 单跑，不将参考图替代页面观察。mode 只决定实际审查范围，不自动授权改源码、凭证、提交或回退。可选参考缺席直接略过；读取真错保留选择并报告原错，继续独立的页面审查，报告注明哪些对照未完成。

<a id="review-4-5"></a>

## Writers, Readers and Consumption

| Source or output | Public contract | This Skill's responsibility |
|---|---|---|
| 正式 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 与 [Plan Contract](plan-doc.md) | 只消费本次选定的完整快照，按适用行另读 PNG；不为读取创建修订 |
| 目录批准图片 | [Design Runtime](scripts/resolvers/gen-design-runtime.md) | 用准确返回的目录、选择和 PNG；真实读图，不静默换掉 Plan 图片 |
| 项目设计规范 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | 当前页面分析/审查使用完整内容，不把 Plan 提案当项目最上层的 DESIGN.md |
| 目标图与修复后截图 | [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) | 提供同一问题的目标图与同页同状态 after；两张图齐全才传准确路径，将真实核验结果写入该 finding 的 Fix Result |
| 本入口公共输出 | [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) | 传入本轮真实语义和证据，核对实际返回及后续消费；不以 reader 成功证明模型已理解 |
| HTML 成品参考 | [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 只读用户明确选定成品的实际源码和完整元数据，作为页面审查参考 |

<a id="review-4-6"></a>

## Report Structure

本节定义报告的固定节点与更新位置，由 TS writer 维护。主报告的 Markdown 正文存入[审计记录](#review-4-2)的 `content` 列，固定标题/字段名用英文，观察、理由、建议与用户内容按用户语言保存。

| Node | Content | Write timing and reader |
|---|---|---|
| # Design Audit / ## Scope | Setup 的 URL、scope、depth、参考来源和实际覆盖限制 | Setup 建立报告；后续阶段读准确目标与范围，不把认证内容写进报告 |
| ## First Impression | Phase 1 的用途、第一印象、前三项注意点和简短结论 | Phase 1；后续对照第一印象与最终结果 |
| ## Inferred Design System | Phase 2 明列的提取系统 | Phase 2；系统导出提案与后续一致性审查读取 |
| ## Interaction Flows | Phase 4 的真实流程、反馈、恢复及阻力判断 | Phase 4；问题分类/修复读取对应流程证据 |
| ## Cross-Page Consistency | Phase 5 的导航、页脚、同类组件、语气和间距 | Phase 5；问题分类/最终复查读取 |
| ## Findings | Phase 3 至 5 的问题及 FINDING-NNN；独立源码核对合并的实际问题 | 发现时逐项写；问题分类、fix、final audit 按 ID 更新同一项 |
| ## Scores | Phase 6 十类等级/权重、Design Score 和 AI Slop Score 及理由 | Phase 6 写 baseline；Phase 9 写 final，不改修复前值 |
| ## Regression | 分类差异、新增和解决问题 | 有已选可比较旧 baseline 时写；按[基线顺序](#review-4-3)，比较节保存后才覆盖同路径的旧基线 |
| ## Quick Wins | 本轮实际的快速改进建议 | Phase 6 写实际高影响、预计少于 30 分钟的建议；不足 3 条时按实际数量列出 |
| ## Summary | Phase 10 明列的总数、各修复结果、deferred、两类分数变化 | Phase 10；索引消费同一份真实结果 |
| ## PR Summary | Phase 10 的一行 PR 摘要 | Phase 10；从同一份问题结果与分数生成 |

`Scope` 用固定标签 `URL`、`Mode`、`Pages`、`References`、`Limitations` 记录已确定的输入与覆盖事实；References 只列实际读过的 Plan、PNG、成品或项目最上层的 DESIGN.md。`report-create` 核对正式 Plan 引用的项目和编号并关联活行 `plan_id`，其他引用须为实际文件的准确绝对路径，不替模型读取正文；
来源事实须由 Setup 的正式 reader 与 PNG/源码读取建立。页面观察和未覆盖事实写在对应阶段正文。Regression 不适用时不制造旧分数；阻塞或未执行的阶段只说明事实，不写已完成结论。

`Findings` 下每项以独立三级标题 `### FINDING-001` 定位，数字是本报告内的问题编号，更新按编号定位。`Title` 是该项的语义字段。每项固定字段如下：

| Field or node | Content and source | Condition |
|---|---|---|
| Title / Impact / Category | 与 baseline finding 的 title/impact/category 对应；影响为 high、medium、polish | 新问题写入时必需 |
| Page / Evidence | 实际页面 URL、至少一张真实相关截图链接；引用逐页标注图时指出对应元素 | 新问题写入时必需；源码意见单列来源 |
| #### Observation / #### Recommendation | 观察、疑问或有理由的判断，以及具体改进；对应 Design Critique Format | 新问题写入时必需 |
| Fix Status | verified、best-effort、reverted、deferred | 按[逐项复测](#review-5-2)将真实处置写回原编号；尚未处理不预填成功 |
| Files Changed | 本问题实际改过的源码文件 | 有源码改动就记录，即使尚未提交 |
| Commit SHA | 本问题的真实提交号；适用时另记实际的 JS 回归测试提交 | 已有真实提交才填写 |
| Before / After | 本问题真实修复前后截图；after 取自修复后的页面 | 实际实施修复时写；复测失败保留真实失败证据 |
| #### Fix Result | 验证结论、限制、回退/延期原因；适用时记录准确目标图/after 路径、真实核验通过或失败及具体差异，有目标却缺同状态 after 或核验无效时说明原因 | 有处置结果时写；reverted 保留回退事实并作为 deferred 工作跟进 |

字段标签使用 `- Label: value`；Evidence、Files Changed、Before/After 等多项值用该标签下的列表。标题、标签、边界由 writer 生成，模型提交字段内容。正文保留低于当前节点的子标题；同级和更高级的标题作文本转义。Evidence、Before、After 只接受本报告 `screenshots/` 内的 PNG。未纳入页面证据的独立源码意见保留其真实 source/status、file:line 和核验限制，不伪造截图；合并为报告 finding 时补对应页面证据并说明证据能证明什么。

`Scores` 下固定 `### Headline Scores` 和 `### Category Grades`。前者表列为 `Score | Baseline | Final`，两行为 `Design Score`、`AI Slop Score`；后者表列为 `Category | Weight | Baseline | Final`，十类及权重使用[公共评分口径](scripts/resolvers/gen-design-review-policy.md#branches)。Final 在最终审查前留空，不复制 Baseline 冒充复查；
评分理由和 AI slop 简短结论在该节正文保留。首次写 Final 时用空行分隔两阶段理由；此后保留完整 Baseline 评分和理由，只替换 Final 评分和理由。旧终评若有多个空段且未记录两阶段的分界，保留原文并报错。TS 只渲染、定位和校验数据形状，等级由模型按同一公共口径结合本轮实际发现判断。

baseline 的 categoryGrades 与 finding.category 共用如下十个本地键：`hierarchy`、`typography`、`spacing`、`color`、`interaction`、`responsive`、`content`、`aiSlop`、`motion`、`performance`。

它们依次对应 Visual Hierarchy、Typography、Spacing & Layout、Color & Contrast、Interaction States、Responsive、Content Quality、AI Slop、Motion、Performance Feel。

报告表使用对应英文显示名称，reader 返回同一组键，baseline 从 Phase 6 实际评分及当时问题中取六字段，不从修复后 Summary 倒填。

`Regression` 的分类表固定为 `Category | Previous | Current | Change`，保留 `### New Findings` 与 `### Resolved Findings`；问题增减依据实际问题内容和页面核对，各报告独立编号，跨报告须按问题内容匹配。是否可覆盖基线、发布显式 Regression 按[基线规则](#review-4-3)；旧数据缺失或无法比较时说明限制，不填“无退化”。

`Summary` 使用固定标签 `Total findings`、`Fixes applied`、`Deferred findings`、`Design score delta`、`AI slop score delta`；Fixes applied 分列 verified/best-effort/reverted。reverted 不计为已修好，需继续处理的条目按 deferred 跟进，统计总问题时每个 ID 只算一次。TS 从本轮已确认 finding 结果形成数字并用于一行 PR Summary 和索引；
独立源码核对另见[Section 6.3](#review-6-3)；best-effort 不冒称 verified，是否验证成功仍取实际证据，不由格式推断。

<a id="review-5-2"></a>

## Execution Stages and Scoring

| Stage | Data and mechanism |
|---|---|
| 准备 | URL、scope、depth、auth、系统、源码状态、浏览器、测试和可选图片工具、报告目录 |
| 第一印象（First Impression） | 实际页面截图及第一印象证据 |
| 页面设计系统提取 | 从实际页面提取 tokens/布局；可提出导出系统 |
| 逐页视觉审查 | 十维度、导航检查、每页标注截图的保存、读图展示与 finding 引用、各页性能与真实 responsive 观察 |
| 交互流程 | 实际关键流程、状态反馈、恢复能力，不只看静态图 |
| 跨页面一致性 | 跨页面同类组件和导航一致性 |
| 汇总报告与修复前基线 | 汇总、评分、baseline JSON、regression 数据 |
| 独立源码核对 | baseline 后、问题分类前，引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的源码核对；消费真实意见，执行器与宿主规则由公共合同定义 |
| 问题分类与排序 | 按影响排序，不可在源码修的明确 deferred |
| 逐项修复 | 定位最小修改、可选目标图、一问题一 commit、同状态浏览器复测，回写原 finding 的处置、必要 JS 回归测试、风险停止 |
| 最终复查 | 复查受影响页面；已生成目标与同页同状态实拍 after 进入公共两图核验，真实结果回填 finding，再计算最终分数 |
| 正式报告 | 主报告、索引摘要、每项修复证据和计数 |
| 待办与经验记录 | 确认报告和索引后，仅对获准的已有 TODO 使用 check、add 或 annotate-fixed，消费每项写入回执；不逐项询问 Add/Skip |

真实 URL 和选定参考进入审查；正文与像素是约束，运行页面截图和交互形成 finding。Phase 6 修复前基线之后才进行源码核对和问题分类；获授权修复后按同页同状态终审。只要报告时跳过修复，如实记录未修问题，在满足相同发布条件时交付报告。`report-finalize` 成功后直接使用已核对的主报告、摘要和索引路径，再处理获准的已有 TODO。发布结果未明时才按[公共发布规则](scripts/resolvers/gen-design-review-policy.md#branches)按逻辑路径核实准确报告；主报告与索引同一事务发布。

审查使用 Full/Quick/Deep/Diff-aware/Regression 的实际范围；抽查须写清已覆盖页面。十维度是 hierarchy、typography、color/contrast、spacing/layout、interaction、responsive、motion、content、AI slop、performance。

独立源码核对在 三家宿主均在 Phase 6 后、问题分类前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 分支；实际结果进入本 Skill 分类，不用源码意见伪造浏览器观察。

修复前与实际终审都按 [Review Policy 的评分规则](scripts/resolvers/gen-design-review-policy.md#branches)评十个维度、Design Score 和独立的 AI Slop Score，理由取自相应阶段的观察。各等级的含义：A 表示设计意图清楚且完成度高；B 基础扎实但有少量不一致；C 功能可用但过于通用；D 有明显问题或未完成感；F 已妨碍使用、需要大幅改进。

修复风险：每 5 次修复或任意一次 revert 后检查；从 0 开始，revert +15%，CSS-only 文件 +0%，component 文件每个 +5%，第 10 次修复之后每次 +1%，触碰无关文件 +20%；大于 20% 停下确认，30 次修复硬停止。CSS-only 不要求新增 JS 测试，已 verified 的 JS 行为修复且有可用测试基础才进入对应回归测试流程；测试提交不计入修复风险。

提交、stash、revert、付费工具和认证各按原授权执行。先保存本问题 before，再最小修复并提交本问题文件。在同页同状态复测适用的操作，检查快照变化、控制台结果与实拍 after。修好且无新增错误记 `verified`；已改但验证受限记 `best-effort`；发现回归，获准回退本项提交后记 `reverted` 并按延期跟进。把处置与证据写回原 finding，再处理下一项。
没有提交或回退授权时，在对应动作前说明并等待，不替用户执行。

Phase 8e.5 处理 JS 回归：只对已 verified 的 JS 行为修复补测试；修复尚未 verified、CSS-only 或没有测试框架且用户拒绝初始化时跳过。先读与修复最接近的 2 至 3 个测试，沿命名、导入、断言和 setup 惯例；追踪实际触发条件、路径与错误点，测试准确前置状态、操作和正确结果，覆盖追踪中实际发现的相邻边界。按问题选择 unit/integration/component 测试，隔离外部依赖；新增文件沿已有 regression 编号避免覆盖，只运行该新测试文件。通过后才在获授权时提交；测试失败可依据真实原因修正一次，仍失败则说明原因、删除这个新测试并延期；探索超过两分钟则跳过并延期。test commit 不计入修复风险。修复提交以 `style(design): FINDING-NNN` 开头，随后简述改动，回归提交沿 `test(design): regression test for FINDING-NNN`；只暂存本问题实际变更文件，不使用全量暂存。

<a id="review-5-4"></a>

## Audit, Fix and Publication

Setup 确认真实 URL、页面范围、mode 和认证方式。主分支缺 URL 时询问；feature branch 缺 URL 时从改动定位受影响路由及实际开发服务。引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 的五种模式、参考读取、浏览器和报告流程。

本 Skill 可无 Plan 单跑。Plan、目录批准图或 HTML 只有用户选用时读取，准确读法与内容用途见 [Selected Reference Readers](#review-3-1)；不用目录当前批准替换 Plan 图片。报告 References 只记本轮实际读过的来源。读取失败只影响对应比较。

Setup 就检查工作树：用户没有要求 report-only 时，发现未提交改动先停下，提问 commit / stash / abort（推荐 commit），选 abort 就结束本次审查；commit 或 stash 只在有授权且可写时执行，暂受限时按[项目权限](#permissions-and-resume)处理。report-only 不要求干净工作树，也不授权测试框架初始化、CI/测试/应用文档写入、提交、源码修复或复测。

报告产物见 [Audit Artifacts](#review-4-2)、[Report Structure](#review-4-6)。同日同域的新审查建立本轮报告；同轮返回沿用原路径和有效回执。历史比较、本轮基线及显式 Regression 的发布条件见 [Regression Baseline](#review-4-3)。如实记录范围、未覆盖页面和受阻状态。

Phase 1 保留真实首页观察、页面用途和最先注意的内容。Phase 2 从实际页面提取字体及使用次数、颜色及冷暖属性、标题层级、间距、触控与性能，形成 Inferred Design System；系统导出直接引用 [Design System Policy](scripts/resolvers/gen-design-system-policy.md)。Phase 3 对每个已确认的范围内页面采集实际性能，执行导航六问和十维度审查，按[截图产物规则](#review-4-2)保存每页标注图，读图向用户展示，相关 finding 引用该图指出具体元素及位置，浏览器取证依 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)，使用真实返回而非源码推断。

Full 的 Phase 4 实走 2 至 3 条关键流程，Deep 覆盖范围内每个流程；检查反馈、状态、焦点、表单错误与恢复。Phase 5 比较跨页导航、页脚、同类组件、语气和间距节奏。Quick 只执行公共模式的精简范围，明确未执行内容，不把缩减审查说成 Full。

Phase 4 的交互阻力启发式：起点 70；隐藏信息 −15、格式惩罚 −10、多余索取 −10、阻断内容 −15、粗糙表现 −10、选择不清 −5；任务清楚 +10、提前说明限制 +5、减少步骤 +5、错误恢复 +10、适当道歉提示 +5。每个实际步骤展示起点、增减原因和剩余值，再汇总最终值；低于 30 为 critical，30 至 60 为 needs work，高于 60 为 healthy。这是启发式判断而非实测满意度，价值在于找出具体的扣分和加分项；最大的几项扣分和加分作为具体 finding 记录。

finding 在发现时带真实截图、具体问题和改进建议交给公共报告接口，偏离项目最上层的 DESIGN.md 且没有适用批准的问题按提高后的严重度记录，不在末尾编造。Phase 6 汇总十类等级、两项总评分、Quick Wins 和修复前 baseline。随后引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 源码核对分支，将真实意见带入分类；不可在源码修、未获授权或本次不处理的明确 deferred。源码记录只用于问题分类；浏览器证据来自页面，最终报告另行发布。

修复遵守 [Execution Stages and Scoring](#review-5-2) 的提交→复测、结果分类与风险规则。优先 CSS/样式，只改本问题文件；修复阶段只为 JS 回归新建测试，不改既有测试或 CI。每项保留真实 before/after、提交和复测证据；JS 回归遵守上文 verified/测试基础条件，CSS-only 不强制，少而具体的 finding 优先于大量含糊观察。

目标图仅用于获授权修复中的布局、层级或间距等非平凡问题，且 Setup 已确认图片后端可用；微小改色或能力不可用时跳过。完整 brief 说明本问题修好后的页面/组件，并纳入实际适用的 DESIGN.md 约束。Claude 和 AGY 宿主使用已有 `bun ${PARAX_ROOT}/bin/parax-design.ts imagegen --brief '<complete brief>' --output "<exact target PNG>"`；Codex 宿主使用自身 `$imagegen`，把本次选定结果保存到同一准确路径。每项只生成一张目标图，文件名使用 `screenshots/finding-NNN-target.png` 形式；实际路径遵守 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 不覆盖仍被引用证据的规则，冲突时使用其既有未占用截图路径规则。保留实际成功结果，读取图像并与真实 before 一起展示，然后按它修复。生成失败如实说明，不把旧文件当本次成功。before 和 after 均取自实际页面。

最终复查重走范围内所有受影响页面，注明未覆盖处并保存真实 after。同一问题已有目标且取得同页同状态的实拍 after，才按 [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) 比较；把实际判断及具体差异写回原 finding 的 Fix Result。有效 `pass:false` 记不符合；无目标跳过，有目标但缺匹配 after、能力不可用或调用无效则说明未核验原因。核验不替代浏览器复测和最终评分；评分下降时标明该项修复前后的等级，保留原基线。

report-only 仍执行适用页面审查和 Phase 6 baseline，满足[发布条件](#review-4-3)后交付正式报告；未修事项按实际原因 deferred，不编造 final 分数。若另获初始化授权且项目可写，仅执行明确获准的测试准备，按实际写入结果报告。正式发布引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md)，消费成功回执中的报告、摘要与索引路径。

报告与索引确认后，Phase 11 仅处理已获准的根 TODO 后续；report-only 本身不授权改待办。按 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 用 `parax-todos.ts check` 取初始规范快照，缺席就跳过，不创建。用返回的开放项核对本轮问题，已完成项只作历史；其他读取结果沿公共出口处理。不逐项询问 Add／Skip。

只把本轮实际新增的延期问题交给 `parax-todos.ts add`，保留影响、类别、描述及真实页面背景，并使用公共正式格式已有字段和 sourceKey。sourceKey 沿已有来源规则，同一语义输入重试保留原值；同日的报告路径和索引可能覆盖，FINDING-NNN 也会重用，跨轮须按问题内容核对。既有 open 条目依据实际标题、描述和证据判断，不把已经存在的同一待办重新当作新增项。

确实修好的已有条目使用严格 reader 返回的准确 id，将当前 Skill、分支和日期交给 `parax-todos.ts annotate-fixed`；证据不充分或只修一部分时不标注。这里只标记已修复、待发布，不调用 complete 或移动到 Completed。沿用每项成功的 `id/state/changed` 回执，区分本次新增或标注、已在的开放记录、历史完成项；不重写或例行再读。结果未明且确需判明才按公共规则核实准确目标。Context 保留页面和问题描述，不把可覆盖的报告或截图说成永久旧证据。单项失败说明实际停点，保留已发布的审查报告和其他回执，继续独立项。

建报前正常结束和报告收尾都只恢复用户明确授权、本轮实际创建的 stash。恢复按[当前项目写权限](#permissions-and-resume)执行，受限时保留待恢复；冲突如实报告，不覆盖用户改动或动别的 stash。已完成报告时，按 [Contract Dependencies](#dynamic-contracts) 处理适用 Learning，交付准确报告路径、范围、真实结果及限制。

<a id="permissions-and-resume"></a>

### Project Writes and Same-Run Resume

工作树处置、源码修复与提交、测试及 CI、项目说明、根 `DESIGN.md` 和 `TODOS.md` 的改动，各沿原步骤的授权，并遵守 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#flow) 与 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md#flow)。已获准但当前宿主禁止的项目操作保留准确目标、输入及决定，明确标为待执行。先做允许的页面取证、状态目录工作和符合发布条件的报告；如实区分已保存与待写。待写项目不作为退出门槛，本入口不执行规划评审专用退出检查。实际退出且恢复写权限后沿原授权续做。

同轮续做保留准确 URL、范围、选定参考、报告及基线路径、已取得的截图、finding 编号、用户决定和已确认回执，从首个未完成步骤继续。只缺读回就只补原 reader；操作结果未明时按相应公共接口核实，不重建本轮报告，也不重做已完成的取证、修复、发布或待办。

<a id="review-5-5"></a>

## Design System Export

Phase 2 从页面实际提取系统后，沿用 Setup 的 `system check`。仅 `missing` 或 `canonical` 时按 [Design System Policy 的 review 分支](scripts/resolvers/gen-design-system-policy.md#branches)提议导出；入口读取出错就跳过提议和导出，继续审查。

用页面实测语义生成预览，有现行规范时展示完整差异。用户最终确认且项目可写后，消费 `system write` 的 `changed` 和 `approvalMode`，再用 `system check` 的 `canonical` 结果核对获批路径和全文。只缺读回就只补 check；导出失败只影响该项。

<a id="review-5-6"></a>

## Technical Review Criteria

六阶段开始前直接引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 UX 输出，把规则用于运行页面的任务、操作、信息层级和用户流。以下是本 Skill 的十维度审查。

Phase 1 保留真实桌面全页截图、用途、具体第一印象、前三个注意点和一个词的总体描述；Page Area Test 检查每个区域能否在两秒内看懂用途。Phase 2 从实际 computed styles 提取系统：字体/颜色采样前 500 个元素，触控问题展示前 20 项，超过 3 种字体或 12 种非灰色提示一致性问题；注明采样范围。记录采样中各字体的使用次数、调色板的暖色/冷色/混合属性、真实 h1 至 h6 层级、间距和触控/性能，不用项目最上层的 DESIGN.md 代替运行页面提取。

Phase 3 的导航六问分别检查应用身份、页面身份、主要分区、本层选项、当前位置和搜索入口；6 项清楚为 PASS，4 至 5 项为 PARTIAL，至多 3 项为 FAIL，FAIL 记 high finding。对可点击 div 等非常规控件使用浏览器实际可点击元素能力，不只凭 HTML 标签认定没有交互。十维度如下，Quick 仍受其明确缩减范围约束：

**视觉层级（Visual Hierarchy）**

- **要检查什么：** 每视图一个主行动与清楚锚点，阅读动线、竞争噪声、适合内容的密度、z-index/意外重叠、首屏三秒内说明用途、模糊后仍可辨层级、留白是否有意设计

**字体排版（Typography）**

- **要检查什么：** 字体不超过 3 种；字阶比率 1.25/1.333；正文行高约 1.5、标题 1.15 至 1.25；每行 45 至 75 字符、66 为参考；标题不跳级、至少两种字重；
  检查 Papyrus/Comic Sans/Lobster/Impact/Jokerman，Inter/Roboto/Open Sans/Poppins 作为主字体时提示可能过于通用；标题平衡换行、弯引号、真正省略号、数字列 tabular-nums；正文至少 16px、辅助小字至少 12px，小写正文不乱加字距

**颜色与对比度（Color & Contrast）**

- **要检查什么：** 非灰色不超过 12 种、语义色一致；正文对比度至少 4.5:1，大字及适用界面元素至少 3:1；状态不只靠颜色、不只用红绿区别；暗色表面表达层次而非简单反色、文字用近白、主强调色适当降低 10% 至 20% 饱和度、正确 color-scheme；中性色冷暖统一

**间距与布局（Spacing & Layout）**

- **要检查什么：** 各断点网格和对齐一致，4px/8px 间距基准，同类相近异类分开；圆角有层级、内圆角与外圆角/间隙对应；无横向溢出、有最大内容宽和 safe-area；筛选/标签/分页状态反映在 URL；布局用 flex/grid，Pretext 只负责文本测量/排版；断点按 375/768/1024/1440 设置（这是页面设计断点，截图视口另见公共规则）

**交互状态（Interaction States）**

- **要检查什么：** 可交互元素有 hover、focus-visible、active/pressed、disabled 状态，焦点样式有替代才能去原轮廓；disabled 的透明度/指针，loading 骨架与真内容对应，empty 有解释/行动/视觉，error 有原因/下一步，success 有确认/合适自动消退；
  目标至少 44px，可点击元素指针清楚；每个决策点能预知操作结果，需要猜测的选择记 high

**响应式（Responsive）**

- **要检查什么：** 按 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 实测其规定的视口；移动端按内容与任务重新组织布局，触控至少 44px、正文至少 16px、任意视口无横向溢出；响应图片的 srcset/sizes/容器，导航适当折叠，表单输入类型适当且不自动夺取移动端焦点；viewport 不禁缩放，不以 CSS 字串作证

**动效（Motion）**

- **要检查什么：** 进入 ease-out、退出 ease-in、移动 ease-in-out；一般时长 50 至 700ms、页面切换例外；每段动效有状态/注意/空间用途，尊重 reduced motion；明确列 transition 属性而非 all，只对 transform/opacity 做动画、不对布局尺寸/位置做动画

**内容质量（Content Quality）**

- **要检查什么：** 空态解释/行动/视觉；错误说明发生什么、原因和下一步；按钮文案具体，生产页无占位文本，截断/换行妥当，主动语态，loading 使用真正省略号；破坏性操作有确认或撤销；找出空泛欢迎/宣传段和超过一句的说明及其掩盖的交互问题；报告总字数、无信息量文案字数与占比

**模板化设计问题（AI Slop）**

- **要检查什么：** 对照 [PDR AI Slop Blacklist](plan-deisgn-review-doc.md#ai-slop-blacklist) 逐项观察并给独立的总评分，不把有个性等同于堆装饰

**加载与响应体验（Performance Feel）**

- **要检查什么：** 记录每个已确认页面的真实加载/反馈和取得的性能指标；应用页 LCP <2.0s、信息页 <1.5s、CLS <0.1；骨架形状/加载动效，图片 lazy loading/尺寸/WebP或AVIF，字体 swap/preconnect/关键字体预加载和可见 FOUT；缺少观测时标为未测

本 Skill 在真实页面上应用 [PDR Page Type Rules](plan-deisgn-review-doc.md#page-type-rules)、[Hard Rejections](plan-deisgn-review-doc.md#hard-rejections)、[Seven Litmus Checks](plan-deisgn-review-doc.md#seven-litmus-checks) 和 [AI Slop Blacklist](plan-deisgn-review-doc.md#ai-slop-blacklist)。分类和清单只在 PDR 合同定义；这里按实际页面选取适用项、记录浏览器证据，并按本 Skill 的十维度审查、记录观察与评分。

HTML 生成仍使用 [自身的页面内容规则](design-html-doc.md#html-5-3)，不套用本页清单。既有 DESIGN.md 和明确用户方向仍作为实际输入，不自行重写系统。

<a id="review-5-7"></a>

## Browser and Test Preparation

准备工作发生在正式页面审查前；本节只规定 Skill 的准备行为，具体安装、写盘、测试和提交仍需相应授权。

Setup 前半段确认浏览器能力，引用 [Browser Capability](scripts/resolvers/gen-browser-capability-probe.md)（由 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 内嵌），不提前导航。浏览器不可用、拒绝准备等情况按公共合同在建报前结束时，不建报告，走[本轮 stash 恢复](#review-5-4)。默认 Profile 随[浏览器运行目录](browse-doc.md#runtime)按项目和工作树隔离。运行认证沿既有真实会话边界，不读、复制、输出或持久化凭证。

测试准备和单图后端检查完成后，按 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 创建带本轮 Scope 的主报告，随后读取 Prior Learnings 并使用 UX 输出，再首次导航。遇到登录、2FA 等受阻时，沿同一公共规则执行 handoff → 用户确认 → resume；用 resume 返回的落地 URL 与快照确认目标页，再取证；仍受阻就略过该页证据，保留其余审查。URL 与输出脱敏，不用源码推断或伪造截图替代浏览器证据。

测试准备先完整读业务项目 CLAUDE.md 和现有 TESTING.md。已有明确测试命令时直接沿用；否则检查运行时、配置、声明脚本/Make target 和真实测试文件，包括源码内测试。有任意现有测试证据就不 bootstrap：说明证据，命令不明确时向用户确认候选；确认的命令当轮可用；非 report-only 且取得写入授权并可写时，再把它记入 CLAUDE.md 的 `## Testing` 节，避免以后再次询问。再读取 2 至 3 个现有测试学习命名、断言和 setup 方式。检测结果只是候选依据，候选命令先确认，已有框架直接沿用。

确实没有测试基础时才进入初始化分支：确认不明运行时；用搜索研究当前生态的测试方案并比较，搜索不可用时使用下文的内置推荐表，然后提供选择或 Skip。进入初始化选择时，若检测到多个运行时，询问先为哪一个初始化测试，并提供依次初始化的选项；按用户选定的范围和顺序安装依赖、最小配置、测试目录和一个 setup 示例；依赖安装失败时调试一次，仍失败则撤回依赖文件改动、告知用户，并在没有测试的情况下继续审查。再从最近 30 天改动较多的文件中按风险（错误处理、含条件的业务逻辑、接口、纯函数）补 1 至 5 个有意义的测试，测试中不放密钥、API key 或凭证，改用环境变量或测试夹具；逐个运行：通过保留，失败修正一次，仍失败删除该测试。随后运行完整测试集：通过后才进入 CI 准备、TESTING.md、CLAUDE.md 的 Testing 节和 bootstrap commit；失败调试一次，仍失败则撤回本次全部初始化改动并告知用户。这些实际文件改动必须在初始化提案中说明，获准后才做；
已有 `.github/` 或未检测到任何 CI 时，默认创建 GitHub Actions 测试 workflow，使用上一步通过的同一测试命令，在 push 和 pull_request 时触发；检测到非 GitHub CI 时不生成 workflow，并说明需要用户在现有流水线中手动加入测试步骤。已有 CI 配置不被覆盖。TESTING.md 已存在时先读再更新或追加，写明以 100% 测试覆盖为目标、框架与版本、已验证的运行命令、测试分层和命名/断言/setup 约定；CLAUDE.md 已有 `## Testing` 节时跳过，否则追加运行命令与测试目录、TESTING.md 引用，以及以 100% 测试覆盖为目标、新函数配测试、修 bug 写回归测试、错误处理和条件分支都有测试、不提交让既有测试失败的代码这些要求。有改动时才提交本次实际初始化文件，使用 `chore: bootstrap test framework (<framework>)` 格式。

搜索不可用时的内置推荐：

| Runtime | Primary recommendation | Alternative |
|---|---|---|
| Ruby/Rails | minitest + fixtures + capybara | rspec + factory_bot + shoulda-matchers |
| Node.js | vitest + @testing-library | jest + @testing-library |
| Next.js | vitest + @testing-library/react + playwright | jest + cypress |
| Python | pytest + pytest-cov | unittest |
| Django | pytest + pytest-django | Django 自带 `manage.py test`（unittest） |
| Go | stdlib testing + testify | stdlib only |
| JVM (Maven/Gradle) | JUnit 5 + AssertJ | JUnit 5 only |
| Rust | cargo test + mockall | 无 |
| PHP | phpunit + mockery | pest |
| Elixir | ExUnit + ex_machina | 无 |

项目库 `parax_project_configs.no_test_bootstrap` 记录是否拒绝初始化。用 `audit bootstrap-status` 查询；“不需要测试”和 Skip 均用 `audit bootstrap-decline` 置位。用户改变决定时运行 `parax-design.ts audit bootstrap-clear` 撤销后重跑。三条命令都返回 `declined`。写入只更新这一项，保留其他配置及项目库。已有测试证据优先，拒绝位只跳过初始化。初始化失败只撤回本次改动并如实报告。

确实没有测试基础时，按本 Skill 的研究与用户选择准备测试；测试准备后由本入口检查已有单图后端：Claude 和 AGY 宿主检查 `command -v codex`，Codex 宿主确认自身 `$imagegen` 是否可用，保留实际结果供修复阶段选择可选目标图。付费调用另需当前授权；仅在实际生成成功后登记图片。不可用时跳过目标图，不冒充已生成。这个准备步骤只确认单图能力。Setup 完成后、六阶段开始前，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，再使用 UX 输出；不提前到 URL、测试准备或报告目录确定之前。

只要报告时仅检查现有测试状况，不启动测试框架初始化，也不写测试、配置、CI 或文档、更不提交。这是已有“只要报告”授权边界；没有测试基础就记录该限制，继续已获准的页面审查及报告。另行明确授权初始化且项目可写时，才走上文测试准备分支，只执行获准范围，报告实际写入。

测试准备属于本 Skill 的业务步骤。已 verified 的 JS 修复沿已有适用回归方法；未 verified、CSS-only 或无框架且已拒绝初始化时不强行新增测试。

<a id="review-6-3"></a>

## Independent Source Audit Record

三家宿主均在 Phase 6 后、问题分类前引用 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Review 独立源码核对分支，当前入口提供实际页面、baseline 观察、适用设计约束和准确前端源码路径。已选 Plan 的有效约束可以作为输入，核对对象仍为前端源码；没有 Plan 也照常核对源码。文字外审的唯一目标、调用参数、并发、降级、展示、source/status 和审计字段由动态合同定义。

本 Skill 将实际核对结果带入问题分类，区分源码证据与浏览器观察；该记录不替代最终报告。

<a id="review-7"></a>

## Structure and Semantic Evidence

正式 TypeScript reader/writer 保证固定目录、字段、节点与更新位置；每条生产消费链仍须通过真实调用核对。

```text
已确认产物 → 目录/文件名 → 固定结构/字段 → 生产 writer → 严格 reader → 实际消费入口 → 调用步骤 → 对应正常/错误测试
```

正式产物的 TS 实现保证固定位置、必需字段、合法类型、约定枚举、完整读取、指定节点更新和无关内容保留。Design Review 的 `TODOS.md` 收尾按 [Existing TODO Cleanup](#review-5-4) 先取已有规范快照，沿用获准 add、annotate-fixed 的实际回执，结果未明时按需核实。

正式 Markdown 的固定标题/节点、JSON/JSONL 结构由生产代码维护；模型提供语义内容。Shell 只调用 CLI。

<a id="review-7-2"></a>

### Semantic Boundary

TypeScript 校验结构、字段和更新位置。设计判断与截图适用性须结合实际页面核实，批准取自用户决定。语义需要实际输入、用户决定、浏览器证据和独立核对；模型说“已读、已检查、已批准”本身不算证据。

因此最终验收必须分开报告结构正确、流程正确、页面证据和模型语义。未验证的类别逐项标明。

<a id="review-7-3"></a>

## Exact Report Updates

报告、finding、scores、baseline 和索引的公共接口引用 [Design Review Policy](scripts/resolvers/gen-design-review-policy.md) 及其正式依赖。

本 Skill 每次提供本轮准确目标、已执行阶段的语义与真实页面证据，使用 writer 写前完整解析、原子写成功后返回的报告和准确路径，核对本轮目标与无关内容；同轮续做按[原步骤及回执](#permissions-and-resume)处理。Baseline 来自修复前观察，Final 来自真实最终复查；两个阶段分别记录。模板字面或路径检查不替代截图、交互或实际授权。

<a id="review-8"></a>

## Runtime and Host Wiring

主模板和既有 Section 只负责本 Skill 的业务触发点。公共调用逐项见 [Contract Dependencies](#dynamic-contracts)；前言、Section 展开、宿主产物、安装路径与构建验证分别引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)。

<a id="review-9"></a>

## Verification

动态工具自身的验证以 [Contract Dependencies](#dynamic-contracts) 中的独立合同为准；本 Skill 只验证调用位置、真实输入、返回的实际消费，以及自己拥有的业务和产物交接。

<a id="review-9-7"></a>

## Scenario Verification

场景按[参考读取](#review-3-1)核对无 Plan 独立调用、已选 Plan 的需求与设计节点、适用四列图、三类目录批准及 finalized 的同次元数据与源码。核对 handoff/resume 后的落地 URL 和快照、仍受阻页面、逐页性能、各页标注图的实际保存和读图展示、相关 finding 的准确引用、各模式及十维度观察、未经批准的规范偏离提高严重度、根规范真错不导出与成功写后的准确读回。

按[基线](#review-4-3)核对指定旧路径直接读取、显式 Regression 只给 URL 时用 `audit baseline-list` 选择最新同 URL 记录再读、旧基线同路与异路的历史比较、只有复查证据才列为解决、本轮基线未存及显式 Regression 缺节的出口。核对源码意见进入分类、授权最小修复及风险、已改文件即记 Files Changed 且仅真实提交填 Commit SHA、同状态操作/快照/控制台决定处置并回填原 finding、非平凡目标图与微小问题跳过、目标和匹配 after 的有效通过/不符合/缺图或未核验、实际终审和公共评分。JS 回归按适用条件执行或跳过，仍失败的新测试删除并延期，test commit 不计风险；report-only 不虚填 final。

核对浏览器不可用、拒绝准备等建报前正常结束时不建报告，只恢复本轮获准创建的 stash，写受限则待恢复。核对 finalize 成功直接交付及发布未明的恢复，核实报告与索引的事务发布结果。已有 TODO 按整体授权、准确 ID 和实际回执更新：缺席不创建、损坏不覆盖、新增延期项、确证修好的项才标注，已有开放项、历史完成项和未明项分别报告，不逐项提问；验证用同一严格 reader 检查无关条目保留。核对[项目权限与同轮续做](#permissions-and-resume)：项目待写不阻独立页面审查和正常退出，实际可写后只续首个未完步骤；同日新审查、同轮中断恢复分别处理，不重放取证、修复、报告或 TODO。

多运行时项目没有测试基础时，验证初始化前是否让用户选择先处理哪个或依次初始化，并核对实际处理范围和顺序与选择一致；已有测试和拒绝位按正文处理。仅有报告授权就跳过初始化；另获独立初始化授权且项目可写时，仅执行获准范围。初始化获准后，验证研究时搜索不可用改用内置推荐表、依赖安装失败时调试一次、仍失败则撤回依赖改动并继续无测试审查，首批测试从近期改动文件按风险选取且不含凭证，完整测试集通过才进入 CI、文档和提交，仍失败时撤回全部初始化改动，CLAUDE.md 已有 Testing 节时不重复追加；未检测到 CI 时默认创建 GitHub Actions 测试 workflow，检测到非 GitHub CI 时只说明不生成。

<a id="review-11"></a>

## Wiring and Ownership

相同产物由生产者合同定义，消费者写明适用条件、准确 reader、实际内容如何进入判断，以及失败停在哪里。相同公共能力由动态合同定义，Skill 只写调用位置和语义输入输出。

### Template Wiring

主模板使用 tier 2 前言；三个既有分段依次承载准备、审查修复、发布收尾。公共调用直接引用 [Contract Dependencies](#dynamic-contracts)，宿主展开方式引用 [Sections](scripts/resolvers/gen-sections.md)。

| Entry | Placement and responsibility |
|---|---|
| `PREAMBLE` | 入口展开公共环境和权限规则；项目操作按[原步骤](#permissions-and-resume)处理 |
| `PRIOR_DECISIONS`、`CAPTURE_DECISIONS` | 入口读取并载入即时规则；形成适用长期决定时立即按公共规则记录 |
| `DESIGN_SYSTEM_POLICY:review` | Setup 完整读取；Phase 2 提交实际提取的系统语义，沿用 Setup 检查、写入回执和规范读回 |
| `DESIGN_REVIEW_POLICY` | Setup、真实取证、公共评分、目标核验与报告发布回执；内嵌 Browser Capability 负责能力准备 |
| Browser and Test Preparation 正文 | Setup 处理已有测试和拒绝位；仅有报告授权跳过初始化，另获授权且可写时按范围初始化；随后检查单图后端 |
| `PRIOR_LEARNINGS` | Setup 完成后、UX 和六阶段之前 |
| `UX_PRINCIPLES` | 六阶段之前；用于实际页面判断 |
| `SECTION_INDEX:design-review`、`SECTION:intake-and-browser` | 入口索引及准备阶段，区分新建与同轮续做 |
| `SECTION:audit-and-fix` | 六阶段、分类与获准修复；使用本合同链接的 PDR 设计清单 |
| `DESIGN_OUTSIDE_VOICES` | Phase 6 基线后、分类前；将公共 Review 分支的实际源码核对结果带入分类 |
| `SECTION:report-and-followup` | 发布回执、获准的已有 TODO 及本轮 stash 恢复；Setup 建报前正常结束时也沿用该恢复步骤 |
| `CAPTURE_LEARNINGS` | 确认发布回执并完成适用收尾之后、准确交付之前 |

### Command Wiring

| Interface | Call site and consumption |
|---|---|
| 正式 Plan、目录批准、已选 HTML 成品和项目设计规范的现有 reader | 按 [Selected Reference Readers](#review-3-1) 消费选定来源和根规范，以实际内容对照页面 |
| 公共浏览器接口 | Setup 准备能力；报告创建后以落地 URL 和快照确认目标，交接返回仍受阻则略过该页证据。逐页使用真实截图、样式、性能和交互；Phase 3 保存并读取各页标注图向用户展示，相关 finding 引用实得路径 |
| `audit bootstrap-status/bootstrap-decline/bootstrap-clear` | 查询、记录或撤销项目的初始化拒绝位 |
| `audit report-create` | 仅在新审查首次导航前创建带本轮 Scope 的日期主报告 |
| `audit report-finding/report-section/report-scores` | 边查边写问题和阶段正文；Files Changed 据实记源码改动，Commit SHA 只用真实提交号；按同一公共口径在 Phase 6 写修复前评分，实际终审后才写 Final |
| `audit baseline-list/baseline-read/baseline-write` | 优先读明确给出的旧基线；显式 Regression 只有 URL 时用 `audit baseline-list` 选择最新同 URL 记录再读；按[基线规则](#review-4-3)消费比较节和本轮基线回执 |
| Design System Policy 的 review 接口 | Phase 2 提供本轮实际提取结果，用入口检查决定是否提议导出，消费获准写入的回执与 canonical 读回 |
| `parax-design.ts imagegen`／Codex 宿主自身 `$imagegen` | 获准修复中的非平凡问题生成单张目标，展示 before 与目标后修复 |
| [Target Verification](scripts/resolvers/gen-design-review-policy.md#target-verification) 的 `parax-design.ts verify` | 最终复查中核验准确目标与同页同状态实拍 after，真实结果写入同一 finding |
| `git add <only-changed-files>`、`git commit`、`git revert` | 按宿主权限只执行本轮获准的逐项修复、独立测试提交和必要回退；提交后复测和分类，按既定阈值停下 |
| `audit report-finalize` | 成功用返回的报告、摘要和 `indexPath` 交付；结果未明才核实准确报告，之后处理获准的后续 |
| TODO `check/add/annotate-fixed` | 取已有规范快照，对获准的延期项和已修项消费实际写入回执；未明且需判明时按 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 核实 |
