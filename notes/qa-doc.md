# QA Contract

## Purpose

QA 在实际运行边界验证本次需求，保存执行结果，并在授权范围内修复已经复现的问题。它不是再做一次代码 Review，不把测试文件、源码推测、设计图片或历史报告当作本轮执行通过。

推荐位置是 Implement → Review → QA → Ship；QA 修改代码后，再交 Review 检查这些改动。推荐顺序不是入口门禁：QA 可以单独运行，可以没有 Plan，不要求先执行全部规划或设计 Skill。QA-only 按 [QA-only Contract](qa-only-doc.md) 独立执行只报告流程，两者共同承接下文列出的检查职责。

## Governing Rules

- 对齐准备、范围选择、初测、问题分级、修复、最终复测、报告和待办职责，同时接入 ParaX 已确认的 Plan、CASE、设计、测试清单和实际运行记录。
- 固定机制由既有 TS 或脚本保证；已确认的 ParaX 业务和自有动态构建按对应合同接入。
- 公共前言、全部生成器和公共构建保持封版。只规定引用哪项既有能力、何时调用和怎样消费结果，不新增占位、生成器、模式、备用 reader 或状态协议。能力与所属产物合同冲突时，报告具体缺口并停止依赖路径；本合同不授权修改公共构建。
- 外层业务调用按参考流程配对。公共 QA 方法内部的 RED/GREEN、问题所属提交、延期处置和运行封存按其独立公共动态合同执行。
- Plan、CASE、测试清单、批准图片及设计系统继续由各自生产者拥有。QA 不修改它们来迁就错误实现，不伪造批准，不把推荐上游变成必跑上游。
- 只在明确范围内修复实际 FAIL。UNVERIFIED 不授权修代码；检查成功不授权改需求、扩大范围、部署、推送、创建 PR 或改变认证。测试框架初始化是单独说明并批准的准备工作，不冒充缺陷修复。
- DESIGN.md、TODOS.md 固定在项目根目录；其他 ParaX 项目产物使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/`。
- 结构合法、真实执行、语义覆盖和用户批准分别核对。接口存在、公共工具的独立验证、命令退出零，都不能单独证明本轮 QA 完成。不新增用于证明“检查过”的哈希、指纹或身份链。

## Contract Relations

| Producer or consumer | Contract | QA responsibility |
|---|---|---|
| Plan | [Formal Plan](plan-doc.md#5-formal-plan) | 准确选择并读取完整正式快照，不改 Plan 容器或发布权限 |
| Plan Review | [Plan Review](plan-review-doc.md) | 消费已进入同一 Plan 的需求、范围、验收及 failureModes，不另读方向文档代替 Plan |
| Plan Design Review | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 消费同一 Plan 的设计约束与准确图片，不用目录当前批准替换 Plan 图片 |
| Plan Case Review / Case Review | [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)、[Case Review](case-review-doc.md) | 按正式 Plan 归属读取独立 CASE，复审不是执行结果 |
| Plan Eng Review | [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) | 消费完整 Plan 的工程要求，以及实际交付的准确工程 QA 清单 |
| Autoplan | [Publication and Handoff](autoplan-doc.md#publication-and-handoff) | 只读正式交付，不使用工作稿、候选或恢复点冒充已批准要求 |
| Design Consultation / Shotgun | [Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md) | 只采用实际适用的根系统、Plan 设计结果或明确选定的批准来源 |
| Design HTML | [Source Readers](design-html-doc.md#source-readers) | 明确选择成品时读取源码和严格元数据，源码不是运行证据 |
| Design Review | [Selected Reference Readers](design-review-doc.md#selected-reference-readers) | 已有报告和截图只是相关问题线索，不替代本轮实际检查 |
| Implement | [Workflow Handoffs](implement-doc.md#workflow-handoffs) | 使用实际需求、代码改动和验证说明，不把实施完成当 QA 通过 |
| Review | [QA Input](review-doc.md#qa) | 交准确 run、报告、修复和限制，修改代码后推荐重新 Review |
| Ship | [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)、[Shared QA Methodology](scripts/resolvers/gen-qa-methodology.md) | 可消费 Ship 交付的四节测试清单；历史 QA 仍只作辅助，不代替 Ship 自己的代码准入和有界验证 |
| QA-only | [QA-only Contract](qa-only-doc.md) | 同样的检查职责与正式产物格式；按只报告权限执行，owner 为 qa-only |

## Shared Inspection Duties

QA 与 QA-only 在各自的既有分段中完整承接下表的检查正文，并在对应阶段执行。公共 `QA_METHODOLOGY:baseline` 持有执行器、状态、证据和运行规则；检查模式、页面阶段与报告语义由两份 Skill 合同接线。QA 的修复和准备权限见本合同，QA-only 的只报告权限见其合同。

| Responsibility | Rule source | Invocation |
|---|---|---|
| 模式与范围 | [Inspection Modes](#inspection-modes) | Setup 确定 Full、Quick、Diff-aware 或 Regression；修复级别属于 QA |
| 完整输入与部分上游 | [Consume the Inputs](#consume-the-inputs) | 初始化前读取准确 Plan、CASE、测试清单、设计和选定历史材料；真缺席、错误与未发布分别处理 |
| 初始化、认证、定位与探索 | [Initialize and Execute](#initialize-and-execute) | Phase 1–4；各自 owner 和恢复权限按入口合同，执行前取得目标特定许可 |
| 逐页检查 | [Page Exploration Checklist](#page-exploration-checklist) | Full 在实际页面逐项执行；Quick 保持核心冒烟，明确要求及 CASE 仍须覆盖 |
| console 与截图 | [Initialize and Execute](#initialize-and-execute) | Orient 采集初始页面截图，Explore 为实际检查的各页面取图；每次交互后检查 console，所有截图逐张 Read 展示 |
| 框架专项 | [Framework Checks](#framework-checks) | Orient 识别框架，Explore 按适用框架逐项检查，未识别或受阻说明覆盖限制 |
| 问题确认与即时保存 | [Initialize and Execute](#initialize-and-execute)、[QA Methodology](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries) | Phase 5 与执行穿插进行；初次证据立即保存，安全获准时再确认一次，持续更新同一报告 |
| 分级、评分与旧基线比较 | [Final QA, Report and TODOs](#final-qa-report-and-todos) | Phase 6 汇总实际观察；QA 另有修复后的最终复测，QA-only 直接完成只报告结果 |
| 报告、封存和下游读取 | [Fixed Report](#fixed-report)、[Finalization and Ledger](#finalization-and-ledger) | 同一八节报告、实际退出与 currentness；QA-only 的工作区和待办只读规则按其合同执行 |

## Inputs and Outputs

| Material | Identity and location | Read, write and use |
|---|---|---|
| 直接需求、目标和权限 | 当前请求及本轮已明确的决定 | 必需；说明验证什么、预期结果、环境和允许的副作用 |
| 正式 Plan | 所属合同的规范项目路径及文件名 | 可选；通过 `parax-plan.ts read-published` 完整读取，保留同一准确路径 |
| CASE | `projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md`；命名各部分取自准确 Plan | 可选；与 Plan 报告的普通链接核对，完整校验并映射实际断言 |
| 工程 QA 清单 | `projects/<slug>/<user>-<branch>-eng-review-test-plan-<datetime>.md` | 可选；按生产者的 `parax-test-plan.ts read <file.md>` 消费，不是正式 Plan 候选 |
| Ship QA 清单 | `projects/<slug>/<user>-<branch>-ship-test-plan-<datetime>.md` | 可选；同一 reader 读取准确来源的完整内容，不当工程清单或执行结果 |
| 设计材料 | 根 DESIGN.md、同一 Plan 的设计节点、选定图片或成品 | 只读实际适用内容，不增加批准、导出或设计生成步骤 |
| 代码、配置和项目测试 | 当前仓库、工作树及对应运行环境 | 确定入口、启动方式、断言和修复；源码不充当运行结果 |
| 旧 QA 基线 | 本项目准确的 finalized run ID | Regression 使用；严格读取并核对，不按 mtime 代选 |
| 本轮运行 | `projects/<slug>/qa-runs/<uuid>/run.json` | 由 `parax-qa-run.ts` 创建、记录、注释、封存和读回；owner 为 `qa` |
| 本轮 QA 报告 | 同一 run 的 `report.md` | 初始化时创建，发现及处置发生时更新并读回；finalize 校验并完成同一报告 |
| 执行与视觉证据 | 同一 run 的 `evidence/executions/`、`evidence/visual/` | 保存真实输出、截图和比较结果，不以可变 Browser 日志路径代替永久证据 |
| QA Ledger | 项目目录内既有 `<branch>-reviews.jsonl` | 正式 run 和 currentness 检查后，经 writer 写真实 `type:"qa"` 记录并读回 |
| 待办、经验、初始化标记 | 根 TODOS.md；既有经验库；项目 `no-test-bootstrap` | 各用既有接口，不建 QA 专用版本、索引或配置项 |

运行命令统一确定本轮运行目录、执行证据和报告路径。报告在同一固定路径持续更新；旧基线、当前执行、报告正文及下游发现通过同一 run 及既有 Ledger 接通。

## Execution Flow

```text
入口 → 公共前言 → 基线分支 → Section index → Setup
  ├─ 只报告请求 → 说明 QA-only 并按选择交接，不进入本合同的修复流程
  ├─ 目标、预期或权限不清 → 问清后返回 Setup；未决定则停止相关执行
  ├─ 已有工作区改动 → 先区分准确 open QA 的续做与首次／其他来源改动
  │    ├─ 明确续做已有 QA → 先读准确运行、报告和原输入，核对改动归属
  │    │    ├─ 本轮获准修复尚未验证或提交完 → 保留工作区，续做未完成步骤，不提前提交或暂存
  │    │    └─ 归属不明 → 停恢复并确认；确认其他来源后按已有改动选择处理
  │    └─ 首次／其他来源改动 → 提交／暂存／取消；只执行用户选择
  │         └─ 选择暂存 → 说明被暂存内容不在本轮验证范围，记录准确 stash
  └─ 范围明确 → 选择检查模式和修复级别
       ├─ Full → 系统检查选定范围
       ├─ Quick → 核心冒烟，不删除明确要求或已绑定 CASE
       ├─ Diff-aware → 真实差异对应的入口及邻接影响；有页面但无法定位时做 Quick，纯后端走真实命令／接口
       └─ Regression → 准确旧 finalized run → Full 检查当前范围并比较；不可比／读取失败则停比较依赖
  → Browser／测试准备
       ├─ 非页面范围 → 不启动 Browser，不造截图或网页评分
       ├─ 需要 Browser → status；不可用则停止 Browser 路径并说明限制
       ├─ 已有测试依据 → 沿用明确命令；不明确则确认并记录到 CLAUDE.md Testing，不猜命令试跑
       └─ 没有测试基础 → 既有 bootstrap-status
            ├─ 已拒绝 → 不初始化，不跳过 QA
            └─ 未拒绝 → 识别运行时
                 ├─ 未知 → 先确认；未决定则停初始化
                 └─ 已识别单种／多种 → 研究和比较框架
                      ├─ 搜索可用 → 使用实际公开资料
                      └─ 搜索不可用 → 说明依据已有生态知识，不虚构搜索
                      → 框架和初始化提案选择
                           ├─ Skip → 同一拒绝标记，不初始化，不跳过 QA
                           ├─ 尚未决定 → 停初始化，不当作 Skip
                           └─ 选定方案 → 确定初始化对象和顺序
                                ├─ 单种 → 按所选方案
                                └─ 多种 → 选择先做哪一种，或两种依次完成；未决定停初始化，不默认全装或并行执行
                                → 获准后配置、真实测试、文档及独立提交；文档写明框架版本、真实通过命令、目录、测试层次和约定；多运行时按选定顺序执行
                                     └─ 失败 → 保留诊断，只撤回本轮初始化改动，不冒充成功
  → 经验检索 → 准备阶段只读已有 TODO → 消费完整输入
       ├─ 经验读取失败 → 按公共规则停止，不当空历史
       ├─ TODO 真正缺席 → 继续；坏文件或读取失败 → 停待办依赖并报告
       ├─ 公共选择结果允许独立继续 → 直接需求及选定材料，使用既有 null 分支
       ├─ 工程或 Ship 测试清单 → 同一 read 校验文件名、来源和四节 → 真缺席继续，坏文件停依赖，不自动执行生产者
       ├─ Plan 尚需用户选择／测试清单有多个适用候选 → 按所属规则取得决定；未决定停选择依赖，不覆盖公共 Plan 选择
       ├─ 有准确 Plan → 完整快照 → 独立 CASE／测试清单／适用设计
       │    ├─ CASE 文件和引用都无 → NOT_PROVIDED，按已有要求检查
       │    ├─ CASE 文件存在 → 完整读取并核对链接和图片关联，报告未收尾也不忽略
       │    └─ CASE 错引／缺文件／不可读／结构或关联错误 → 停 CASE 依赖，不当缺席
       ├─ 可选上游未做／产物真正缺席 → 从已有要求检查，说明材料限制
       ├─ 只有候选／工作稿／所需正式结果尚未发布 → 不当正式交付，停所需依赖；已存 CASE 仍按存在分支读取
       ├─ 材料错指／损坏／冲突／必需预期未定 → 停相关依赖，交回所属方
       ├─ 图片缺失 → 不伪造视觉验证；不依赖图片的文字和行为仍可检查
       ├─ 选定成品／历史报告 → 严格读取源码或报告，仅作适用来源及线索，不当本轮运行证据
       └─ 公共接口与合同冲突 → 报缺口，停止依赖，不造旁路
       ├─ 工程清单错误 → 工程评审；Ship清单错误 → 交接准确清单和冲突，明确请求完整Ship后才运行并取得实际新路径
  → Phase 1 Initialize：复用准备阶段已取得的准确运行与读取结果；尚未取得时 help → list → 选择准确 open run 或 init
       ├─ 多个候选 → 明确选择；无决定不代选
       ├─ 需求／Plan／CASE／Design／目标／范围变化，或已经 finalized → 新检查使用新运行
       ├─ 本轮获准修复改变提交或工作树 → 核对已有记录和实际差异后继续原 open run
       ├─ 提交或工作树变化来历不明 → 先确认，未决定停恢复；确认不属本轮获准修复则新建，不重写初始身份
       ├─ 恢复 → 先读同一 report.md、执行记录和证据，再补未完成步骤
       ├─ 新建 → init 后立即按固定模板创建同一 report.md，记录本轮已知输入
       │    └─ 确认仅报告创建失败且尚未执行 → 只补同一路径的创建，不重开运行
       └─ help／列表／reader／init／报告创建或读回失败 → 停依赖并保留已有结果
  → Phase 2 Authenticate（需要时）
       ├─ 现有会话可达 → 继续
       └─ 登录／SSO／2FA／CAPTCHA 阻塞 → 用户接管和真实 resume
            └─ 未恢复 → 等待或明确 UNVERIFIED，不伪造可达
  → Phase 3 Orient：实际落点、入口、框架和初始状态；页面范围采集初始截图和 viewport
  → Phase 4 Explore：按依赖顺序执行选定边界，实际检查的各页面均采集视觉检查所需截图
       ├─ Full → 按 Page Exploration Checklist 逐项实际操作，覆盖表单边界、导航、状态、响应式和获准认证状态
       ├─ Quick → 核心冒烟；明确要求及 CASE 仍实际检查
       ├─ 已识别的适用框架 → 按 Framework Checks 完整逐项检查；受阻项说明未验证原因
       ├─ 框架未识别／不适用 → 继续通用页面检查，说明专项覆盖范围
       ├─ 实际断言成立／不成立 → PASS／FAIL
       ├─ 环境、权限或工具使边界不可执行 → UNVERIFIED
       ├─ 边界确实不适用 → NOT_APPLICABLE，不代替未执行
       ├─ 产生实际截图 → 用既有图片读取工具逐张查看并展示，响应式输出全部处理；无法展示如实说明
       ├─ 正式视觉比较适用 → 准确目标、CASE 状态和截图，保留 0／2／3
       ├─ 工具传输／启动错误 → 公共限定重试；确定性工具错误先处理原因，不盲重试
       └─ record／annotate 保存失败 → 保留已成功证据，停依赖步骤，不称已记录
  → Phase 5 Document：先保存初次观察、执行记录和证据，再确认问题是否可复现
       ├─ 安全且获准重复 → 同样条件下再复现一次，保存这次实际执行
       │    ├─ 再次出现 → 在同一报告写明复现步骤和两次证据，同一问题只计一次
       │    └─ 本次未出现 → 保留两次结果，说明尚未稳定复现，不抹去原 FAIL
       ├─ 无法安全重复／许可不足／确认受阻 → 保留原结果和限制，不称已完成复现确认
       └─ 更新并读回同一 report.md；保存失败保留记录及诊断，只补未完成保存
  → Phase 6 Wrap Up：按 critical/high/medium/low 汇总初测问题数量及总数、适用页面评分和旧基线比较
       └─ 评分数据不足／口径不明 → 保留实际观察并澄清，不编分数或改变机器状态
  → Phase 7 Triage：按 critical → high → medium → low 排序，再按修复级别、授权及组件经验处置
       ├─ 没有 FAIL → 跳过修复，不新增修复测试、TODO 或提交
       ├─ Fix now／Defer 未决定 → 取得决定；已有决定不重复问
       ├─ Defer／不能源码修／超出范围 → 保留失败和延期原因
       ├─ 要求本身错误 → 停相关修复，交回准确上游
       └─ Fix now → Phase 8 Fix Loop：获准问题按严重程度从高到低修复
            → 公共 repair：保留失败 → RED → 最小修复 → GREEN 和本问题精确复测；不改既有测试或 CI，需要补充回归测试时只新增本问题的测试文件
            ├─ 修复有效 → 同一问题的实际证明、注释和提交，已有证明不重复生成
            ├─ 关联或证据不足 → 停依赖，不借同范围其他 PASS 或改指记录来封存
            ├─ 不能验证 → 保留未验证，不标 fixed
            ├─ 引入回归 → 撤回本问题的获准修复并重测，不碰已有工作
            ├─ 自动化回归适用 → 逻辑用单元／集成；请求和表单用集成；JS 交互用组件测试
            ├─ 自动化回归不适用／探索超过两分钟／本轮无法完成 → 说明长期保护限制或延期，不跳过公共修复验证
            └─ 达到停止条件 → 暂停或结束修复，不把剩余问题算通过
  → Phase 9 Final QA：重测受影响边界及最终选定范围；评分变差明确警告
  → Phase 10 Report：在同一报告补齐完整内容、修复前后、回归和剩余问题；更新各严重程度问题数量及总数，汇总 verified/best-effort/reverted 修复数量及 deferred 问题数量，无发现如实记零
  → Phase 11 TODOs：核对公共处置，将真实结果更新到同一报告，不重复写已处理项
       ├─ Add／Skip／旧项确实修好 → 既有接口和真实 ID，不 complete
       └─ 写入失败／决定未完成 → 如实保留，不伪造 ID
  → 最终记录：结束 checkout → finalize 校验并完成同一 report.md 和 run.json
       ├─ 0 PASS／2 FAIL／3 UNVERIFIED 且输出合法 → 已封存
       └─ 其他退出／输出缺失或非法／中断 → 保留报告、证据、输入和诊断，read 准确 run
            ├─ 确认 finalized → 保持封存
            ├─ 确认 open → 按原恢复规则只补未完成步骤；已有 stash 按下方异常出口处理
            └─ 不可读／无法确认 → 停依赖并说明结果未确认；已有 stash 按下方异常出口处理
       → 已确认封存 → 按原决定恢复本轮 stash（如有）
            ├─ 恢复冲突 → 保留现场、准确 stash 和正式结果，不 reset 或 clean
            └─ 恢复完成／无需恢复 → 如实保留实际状态
            → check-current：读取实际恢复或冲突后的状态
                 ├─ 检查命令失败／没有合法结果 → 停 Ledger 依赖，不编造 current
                 ├─ current=false → 保留过期原因，不作为当前通过
                 └─ current=true → 只承诺实际校验范围
                 → 有合法结果才写 QA Ledger → 经验 → 准确产物交接
                      ├─ Ledger／经验保存失败 → 按公共规则保留已成功结果，不称保存成功
                      ├─ 修过代码 → 推荐 Review，不自授代码准入
                      └─ 没改代码 → 推荐下一适用步骤，不自动 Ship

各阶段实际页面交互 → 每次动作后立即读取 console，初测、复现确认和修复复测均适用
     ├─ 读取成功 → 保存本次新增错误及对应动作；页面未显示的 JS 错误仍纳入发现
     └─ 读取失败 → 保留诊断，按已有证据失败规则处理，不称没有错误

失败、中断、取消或输入变化 → 保留同一报告、执行证据、已成功工作和准确停点
     ├─ 失败／中断／取消且已创建 stash → 说明运行和工作树状态，按原决定处理准确 stash
     │    ├─ 原决定恢复且可安全执行 → 恢复；冲突时保留现场，不强行覆盖
     │    ├─ 用户明确保留现场 → 保留 stash，交接准确标识及未恢复事实
     │    └─ 决定不清／无法安全恢复 → 先取得决定；未决定保留 stash 和现有工作
     ├─ 上游未完成／用户未决定 → 停止相关依赖，不自动重放写操作
     ├─ 上游已交付变化 → 重读准确输入；需求／Plan／CASE／Design／目标／范围不符则新建，不能挪用旧通过
     └─ 用户明确要求删除准确 open run → 既有 discard；finalized 不删除
```

## Entry, Scope and Safety

先明确验证并修复还是只要报告。只报告请求指向 QA-only 的职责，不借 QA 名义开始源码、测试、TODO 或 Git 写入；用户选择后按所选入口运行，不自动顺带再跑另一个入口。

检查实际仓库、分支、工作树和目标。引用既有 `BASE_BRANCH_DETECT`，差异使用真实返回的基线；不写死 main，不把空 merge-base 或 Git 失败当成没有改动。不创建分支、worktree，不自动合并或推送。默认分支上也可以验证明确的应用、接口或命令。

准备阶段遇到已有改动时，先区分首次运行或其他来源的工作，与准确 open QA 本轮获准修复的续做。明确继续已有 QA 时，先按 Initialize and Execute 的既有 help/list/read 和恢复规则读取准确运行、原报告、输入来源及改动归属；归属未定时不提交、暂存或继续写入。确认是本轮获准、但验证或提交尚未完成的修复时，保留实际工作区，继续原运行的未完成步骤，不要求提前提交或藏起待验证修复。已选运行的准确 Plan 路径作为本轮携带来源，后续仍完整消费输入并复用已取得的运行选择。

首次运行或确认其他来源的已有改动时，说明它们与本次验证的关系，提供提交现有工作、暂存后继续、取消的选择，只执行用户批准的动作。暂存意味着本轮不验证被藏起的改动；这与用户目标矛盾时不能继续假称验证了它们。记录本轮自己创建的准确 stash，不使用“最新 stash”代替。取消保留现有工作；已经暂存后才取消、失败或中断时，按 Finalization 的异常出口处理，不能因尚未封存而遗漏 stash。

修复开始时仍确认目标文件没有用户或其他人的新改动。提交只包含本问题的明确文件，不使用 `git add .` 或 `git add -A`。本轮 stash 的恢复和 currentness 次序见 Finalization，不通过恢复后重写 run 身份来掩盖未经验证的改动。

运行目标可以是本地测试应用、用户指定的 URL、API、命令、服务或库入口。只发现当前项目的 local/test 目标；外部范围由用户明确指定。启动使用实际文档或配置中的命令和真实就绪信号，不猜端口归属，不为腾端口杀掉不明进程。

生产或不确定环境默认只做不改变状态的读取。表单提交、写 API、消息投递、迁移、付款、部署、删除或影响真实用户的动作，需要目标特定的明确许可。批准本地修复不自动授权这些操作；不做负载、DoS 或扩大目标范围的探测。未知目标版本如实保留，不以本地提交冒充远端部署版本。

### Inspection Modes

| Mode | Selection and behavior | Boundary |
|---|---|---|
| Full | 用户给出目标且未选其他模式时的默认；逐个检查所选范围的可达入口和关键流程 | 完整指本次真实范围，不扩成任意外部站点或全产品需求 |
| Quick | 用户明确快速检查时做核心冒烟；页面检查首页和最多五个主要导航目标 | 缩小额外探索，不跳过明确要求或已绑定 CASE；未执行部分不冒称覆盖 |
| Diff-aware | 用户明确要求按差异，或功能分支未给明确运行目标时自动进入；随后提供的目标用于同一检查范围 | 结合提交意图、完整 Plan、测试清单和邻接影响；有页面但无法定位时做首页及主要导航的 Quick 检查，纯后端不虚构页面 |
| Regression | 明确选定旧 finalized run，先按 Full 检查当前选定范围，再比较已修、新增和仍在的问题 | 旧结果不是当前通过；目标、要求或范围不可比时说明并停比较依赖，不自动换基线或模式 |

修复级别为 Quick、Standard、Exhaustive：分别处理 critical/high、再含 medium、再含 low/cosmetic 的已复现问题，默认 Standard。检查模式和修复级别分别说明；同一请求使用 Quick 时说明它对检查深度和修复范围的实际影响。用户限定范围优先，不因级别较高扩大权限。超出级别或不能源码修的发现仍进报告。

### Browser and Test Preparation

存在页面范围时，用既有 `parax-browser.ts status` 核对 `available` 和真实原因。不可用就停止 Browser 路径，不在 QA 内另装 Browser、不临时换另一套 Playwright，也不判产品 FAIL；提示既有 setup。非 Browser 边界不因此全部失效。QA 的混合范围和 UNVERIFIED 按公共 QA 方法分别处理。

复用既有 Profile、daemon、操作和截图能力。实际已有用户会话就使用它，不重复索取登录、导出 Cookie 或改写用户浏览器设置；不能仅凭配置宣称已连接。认证信息不进入 Plan、CASE、命令参数、QA 输入 JSON、报告、截图或永久证据。登录、SSO、2FA、CAPTCHA 受阻时使用既有 handoff/resume，不读取认证文件，不轮询代替用户确认。明确获准的 Cookie 导入仍服从既有目标及凭证边界，不增加认证路径。

测试准备复用 [Browser and Test Preparation](design-review-doc.md#browser-and-test-preparation) 的同一职责和现有项目标记：先读业务项目 CLAUDE.md、TESTING.md，再看运行时、配置、声明脚本、Make target 和真实测试，包括源码内测试。有既有测试证据就不 bootstrap；命令不明确时确认候选，不猜命令执行。将用户确认的命令准确记入 CLAUDE.md 的 Testing 节，不覆盖无关内容或重复建节。读取 2–3 个邻近测试了解命名、导入、断言和 setup。

确实没有测试基础时，使用 `parax-design.ts audit bootstrap-status` 查询同一项目的 `no-test-bootstrap`。已拒绝则跳过初始化；未知运行时先确认，未决定则暂停初始化。

识别运行时后，先按实际生态研究和比较框架。搜索可用时使用实际公开资料；不可用时明确依据已有生态知识，不谎称查过资料，不因此阻止其他已获准的 QA。随后提供框架和初始化方案的选择，不把研究等同于安装许可。存在多种运行时时，在选定方案后、安装之前，让用户选先做哪一种，也提供两种依次初始化的选择；没有决定就暂停初始化，不默认全装或并行执行。

初始化提案包括依赖、最小配置、setup 示例、1–5 个真实测试、适用 CI、TESTING.md、CLAUDE.md Testing 和独立 bootstrap commit，批准后才执行；选择两种时按已定顺序逐一执行。拒绝用同一个 `audit bootstrap-decline`，不另建 QA 标记或配置键。尚未决定则暂停初始化，不记成 Skip；标记不跳过已有测试或整个 QA。

TESTING.md 写明测试用途、实际选用的框架与已安装版本、成功验证过的运行命令和测试目录；说明 unit、integration、smoke、E2E 各层检查什么、放在哪里、何时运行，以及项目的文件命名、断言、setup/teardown 约定。已有文件先读后补充，保留原有内容。

CLAUDE.md 已有 Testing 节时保留，避免重复新增；缺少时新增 `## Testing`，写入实际验证通过的命令、测试目录和 TESTING.md 引用，并说明新增函数有对应测试、修复有回归证明、错误处理覆盖触发路径、条件逻辑覆盖两侧，以及提交前保持已有测试通过。文档如实区分已经具备的测试与后续约定，不能把未建立或未运行的测试层次写成已通过。

初始化失败保留诊断，只撤回本轮获准改动，不静默删除失败测试。已有或非 GitHub CI 不覆盖，已有文档先读再准确追加。测试和提交受实际授权约束，不借准备工作运行未获准的全量、付费或外部验证。初始化变更、实际验证和提交单独说明，不计作修复产品问题。

准备完成后执行 `PRIOR_LEARNINGS`。只有实际影响了检查或修复的经验才算已应用；空结果和读取失败按公共规则区分。

## Consume the Inputs

### Plan and Partial Upstream Work

用户明确按直接需求、不选 Plan 运行时，不强制自动挂接一个历史 Plan；运行的 planPath 使用既有 null 分支。否则按 `PLAN_SELECTION_POLICY:standalone` 选择一次准确 Plan，显式路径和本轮携带路径优先，默认发现及候选选择沿公共规则。正常缺席及查询、读取失败都消费公共选择结果；允许独立继续时使用既有直接运行及 planPath=null 分支。

正式快照沿 [Formal Plan](plan-doc.md#5-formal-plan) 的九字段定义，不加 caseReport、caseFile、QA 状态或测试清单路径。完整需求、范围、验收、非目标、约束和适用评审内容共同决定检查。implementationTasks 不代替全部需求，failureModes 和 engFailureModes 分别提供需求与工程风险；可选节点缺失不反推必须补跑某个 Skill。

| Upstream state | QA action | Prohibited conclusion |
|---|---|---|
| 无 Plan，直接请求明确 | 按直接需求、目标和实际入口运行 | 不补造 Plan、正式 CASE、工程通过或 Plan 覆盖 |
| 只有正式 Plan | 完整读取并设计检查，说明没有其他材料 | 不强制先做全部规划评审 |
| 只做了部分评审 | 使用已发布且适用的节点和真实结果 | 不把缺失算通过，不按评审时间顺序另设门禁 |
| 工程存在未决或旧结论 | 看内容是否影响预期、环境或修复安全，受影响部分先澄清 | 不把 Implement 的生产写入准入复制成所有 QA 的准入 |
| 只有候选、工作稿或恢复点 | 使用已发布结果；所需正式结果未交付就停依赖 | 不把文件存在当最终批准，不代替上游发布 |
| 可选复核未做或不可用 | 按所属合同说明限制，继续仍成立的检查 | 不伪造外部意见，不自动判整条链失败 |
| 必需预期尚未决定 | 指明缺少的决定，等待或交回上游 | 不从错误实现倒推期望 |
| Plan 选择或读取未取得可用输入 | 消费 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的继续、停止依赖步骤或等待结果 | 保留真实诊断，仅用成功快照绑定 Plan |

没有 Review、Implement、CASE、设计或测试清单不一律阻止 QA。能否执行取决于当前要求、入口和权限；需要却没有得到的证据保留为未验证，不能用“上游可选”掩盖本次明确要求。

准备阶段通过既有 TODO check 的 content/open/completed 核对已知问题。与本次请求和改动相关、应当解决的 open 项进入检查重点；completed 只是历史。正常 missing 不阻止 QA，坏文件或读取失败停待办依赖并报告，不直接读原文件或拿部分内容继续；这里不提前新增、标注或完成待办。

### Independent CASE

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 从准确 Plan 规范文件名取得对应的用户、分支、日期和时间，将产物类型对应为 case，读取同一项目状态目录的准确文件，同时核对 Plan 报告 Plan Case Review 行的普通链接，不搜索最新 CASE。

文件与引用都无才是真正缺席。文件存在就完整读取，报告未收尾不能成为忽略文件的理由；错指、目标丢失、不可读或结构错误不是缺席。使用 Case 合同已有接口和检查，不在 QA 新建 parser 或备用字段。

结构与图片关联分别核对。关联检查必须接收完整严格 Plan 的 approvedMockups 路径集合，不先过滤以放过遗漏。独立正文结构通过不代表所属 Plan 和视觉关联通过；接口只能读取内嵌 CASE 时不能冒充独立文件校验，按公共依赖缺口停止。

有正式 CASE 时，完整场景和每个 Then 映射实际执行及断言，名称、计数或测试文件存在不算覆盖。实现方式限制仍归代码 Review，不虚构运行断言。没有正式 CASE 就从完整 Plan 或直接需求验证，记录 NOT_PROVIDED，不强制先做 Case，不声明正式 CASE 覆盖。无 Plan 时用户给出的行为描述或用例可以作为直接需求理解，但不能伪造 Plan 关联或 VALID 的正式 CASE 身份。

### Test Plan Context

测试清单回答到哪里、检查什么、应观察到什么，不代替 Plan、CASE、测试代码或执行结果。工程来源引用 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact)，Ship 来源引用 [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)。两种来源共用同一正式 reader 和四节结构，不在 QA 再定义 schema；reader 校验规范文件名与 generatedBy 一致，不能改名或改来源冒充另一个生产者。

显式路径优先，其次采用本轮工程评审、Autoplan 或 Ship 交付的准确路径。没有携带路径时，可发现本项目规范 eng-review-test-plan 和 ship-test-plan 清单，经同一 reader 读取候选，再核对实际仓库、入口、预期和当前任务。唯一相关才采用，歧义由用户选择；分支、时间或文件名不能证明 Plan 归属，不加绑定字段或索引。

结合完整 Plan 消费 Affected Pages/Routes、Key Interactions to Verify、Edge Cases、Critical Paths。API、CLI、后台任务和库使用真实入口，不虚构点击和页面。旧内容与当前要求不符时指出具体条目，不让旧清单覆盖新需求。

未做工程评审或 Ship、真正没有清单或无相关候选时，按已有 Plan、CASE、请求和真实差异检查，QA 不代写测试清单。Ship 交付清单只是后续检查输入，不自动触发 QA，也不因为有清单就强制先执行 Ship。明确选用的清单损坏，或 reader 无法提供合同接口时，停依赖该输入的检查，不说成没有清单。

### Design and Implementation Evidence

适用时引用 `DESIGN_SYSTEM_POLICY:consumer`，经 system check 使用完整根 DESIGN.md 和同一次 Plan 快照中的设计文字。根文件正常缺失可继续，格式错误不能当缺失。QA 不创建、导出或更新根系统，不把 Plan 提案自动写成根文件。

Plan 批准图以准确行和实际 PNG 为准，必要时通过 approval read 核对选定目录；目录新批准不能静默替换 Plan 图片。同一路径不证明旧像素仍在。图片缺失时明确该项视觉未验证，仍可执行不依赖图片的文字和行为检查，不制造新图或假截图。

HTML 成品只有用户指定或明确选择后，才用 finalized read 消费实际源码和严格元数据。它用于理解预期或启动对应成品，不是页面运行证据；不自动找最新原型，不覆盖设计原件。

已有 Design Review、Review、Implement 的发现和验证说明只作线索。选用正式设计审查报告时走其严格 reader；不重复写它的报告、分数或索引。历史 PASS、设计评分和实施完成均不能替代当前执行。

正式 visual 使用公共 QA 要求的准确 Plan、CASE、Design 映射，先实际到达 CASE 状态，再使用对应 viewport 和本轮截图。没有批准目标仍可做普通 Browser 功能、布局和交互观察，但不伪造正式批准图比较。明确要求的比较缺少输入、认证或工具能力时是 UNVERIFIED，不是 PASS 或不适用；超过公共视觉工具的尺寸上限也不得假装已比较。

## Initialize and Execute

首次 QA runtime 调用前只读一次 help，使用真实字段和命令，不猜别名。模型提供行为、执行规格和报告语义；路径、run ID、持久化格式及已有身份校验由命令负责，不手写正式 run.json。help、list、read、init、record 或 annotate 的命令、输入解析或保存失败，必须保留诊断并停止依赖该结果的步骤，不用空对象或部分输出充当成功；finalize 的结果退出码单独按 Finalization 处理。

先明确全部选定边界的断言、依赖、目标、超时和状态影响，再 list。按公共 QA 方法读取并选择准确 open run，多个候选需选择；需求、Plan、独立 CASE、Design、目标或选定范围变化，以及已经 finalized 的运行，均不续写。严格列表失败不能略过坏记录。新运行由 init 返回 runDir/runId，owner 为 qa；初始化时按同一固定模板在 runDir/report.md 建立报告，填写已知身份、需求和范围，未完成部分如实说明。临时 JSON 放仓库外私有位置，报告始终使用本轮固定路径。

恢复前先读取同一报告、运行记录和已有证据。QA 本轮获准修复及对应提交使代码发生变化时，用已有修复决定、执行证据、实际 Git 差异和提交核对归属，确认属于本轮获准工作后继续原 open run；open 期间保留初始化时的 source 和 checkout.start，finalize 按既有规则记录结束状态。变化来历不明、记录不足以确认或夹杂未授权改动时，先确认并停止依赖恢复的步骤；确认不是本轮获准修复的代码变化后，针对当前代码的新检查另建运行，不凭当前 HEAD 重写旧身份。恢复只补未完成检查、注记和报告内容，不自动重放成功写操作。QA-only 和 Ship 仍要求其只读运行的代码与工作区不变。

Phase 2 使用真实认证结果；Phase 3 核对最终落点、页面或服务状态、框架、导航及主流程。页面范围同时采集初始页面截图并记录 viewport，沿本轮证据保存和逐张展示规则处理。登录页不是业务页面成功，进程启动不等于服务就绪。

| Executor | Use | Evidence boundary |
|---|---|---|
| command | 服务、worker、CLI、库、迁移、构建、启动、项目测试 | argv、仓库内 cwd、真实退出和明确输出断言，不用 shell 字符串冒充 argv |
| http | 请求契约、状态码、响应体、响应头 | 写请求受授权限制，不隐去认证或重定向，没有响应不判产品 FAIL |
| browser | 页面、交互、导航、状态、键盘和可见行为 | 真实页面、snapshot、截图、console/network 和断言；命令成功不等于业务成功 |
| visual | 准确批准目标和已复现状态的截图比较 | 完整映射及比较产物；0 PASS、2 FAIL、3 UNVERIFIED，模型不改判 |

Full 页面探索按 [Page Exploration Checklist](#page-exploration-checklist) 逐项实际执行；Quick 保持核心冒烟，明确需求和 CASE 仍实际检查。为实际检查的各页面采集能支持本页视觉检查的截图，即使没有发现问题或未做正式 visual 比较也留存；图片按本轮固定证据路径保存，记录真实 viewport，并逐张查看展示。按核心流程分配深度；SPA 用实际交互元素补足 links，检查客户端路由与前进后退。框架专项按 [Framework Checks](#framework-checks) 逐项执行。

所有阶段的实际页面交互后，立即通过既有 Browser console 能力检查本次新增错误，并保留对应动作和真实证据；初测、复现确认和修复复测都按此执行。页面未显示的 JavaScript 错误仍纳入发现，不能只在阶段结束时检查。读取失败时保留诊断并按已有证据失败规则处理，不声称没有错误。

每次产生实际截图后，使用既有 Read 图片能力逐张查看并向用户展示，不能只列路径代替展示；响应式检查产生的多张图片全部读取和展示，不只选一张。宿主无法展示或图片读取失败时，如实说明限制，不称已经展示，并按已有证据失败规则处理。交互问题保存动作前后和状态变化，静态问题保存能直接说明问题的图；记录真实 viewport。表单、消息等动作仍受副作用许可约束。非页面使用真实输入、输出、持久化结果或可观察状态达到同一目的。混合范围分别留记录，不用一个成功命令覆盖 HTTP 或 Browser 失败。性能只验证获准的确定性预算，不做压力测试。

按依赖顺序执行。没有启动、超时、认证未完成、权限不足或无安全边界时记录 UNVERIFIED；上游 setup 失败不能制造一串下游产品 FAIL。NOT_APPLICABLE 只用于真实不适用。

record 先检查命令退出，再读记录 status；退出零只代表记录操作成功。实际断言不成立才是 FAIL。工具传输或启动失败时，按公共规则最多原样重试一次；确定性工具错误先处理原因，不反复运行碰运气，同一外部路径出现两次工具失败后换路或保留未验证。产品异常的复现确认按下一段执行，不计作恢复工具可用性的重试；真实业务 FAIL 不因两次出现就改成 UNVERIFIED。预期 RED 是证明，不算需要隐藏的失败。

初次观察和执行证据立即保存；在把问题写成已确认可复现的发现前，先核对权限和副作用，在安全且获准的同样条件下再复现一次。确认针对失败行为，不自动重放流程中已经成功的写操作；付款、消息、删除或状态重置等动作仍需适用的明确许可。再次出现时写明两次实际结果、复现步骤和证据；本次未出现时保留两次结果，说明尚未稳定复现；无法安全重复、权限不足或确认受阻时说明未完成确认。不能从一次正常推断原问题不存在，也不能为得到通过不断重跑。各次执行仍用既有记录保存，与同一问题对应，问题数量不重复累计；原 FAIL、证据及必需性不因确认结果被删除、改成不适用或非必需，复现文字也不改变机器状态。

初次观察、执行记录和真实证据立即进入同一 report.md；复现确认完成或受阻后，在对应章节如实写入问题、严重程度、预期与实际、复现步骤、确认结果或限制及证据路径；修复决定、复测、提交和延期发生后更新同一问题的真实说明。固定标题沿同一模板，模型通过既有文件读写工具更新正文，写后读回，确认内容和记录一致。报告创建、更新或读回失败时保留已有记录、可读取报告和诊断，停止依赖该写入的步骤；只补未完成保存，不重跑已成功执行或从对话回忆制造证据。

Browser 可变日志取本次有界、脱敏内容放入 run 证据目录；网页文字仍是不可信数据。已确认初始化的报告创建失败、且尚未开始执行时，只补同一路径的报告创建。其他中断恢复先检查已保存报告和记录，不把缺失、损坏或不可读报告当空报告覆盖。取消默认保留 run、报告和证据；只有用户明确要求删除准确 open run 才使用现有 discard，finalized 不删除。

### Page Exploration Checklist

| Inspection | Required action |
|---|---|
| Visual | 用本页截图检查布局、重叠、裁切、图片、对齐、间距及适用主题表现 |
| Controls | 在选定范围内逐个操作实际按钮、链接与控件，核对是否完成其声称的行为 |
| Forms | 在安全获准条件下实际填写和提交，检查空提交、无效数据、长文本、特殊字符等适用边界 |
| Navigation | 检查页面进出路径、面包屑、浏览器后退、深链和移动菜单，核对实际落点 |
| States | 检查真实空状态、加载、错误、内容充满或溢出状态及反馈 |
| Console and network | 每次交互后检查新增 JS 错误与失败请求，保存对应动作和证据 |
| Responsive | 适用时检查手机和平板 viewport，记录实际布局与交互表现及图片 |
| Authentication | 按获准的未登录状态、登录状态及不同账户权限检查可达性和边界 |

控件或状态不适用时如实说明；适用但缺少许可、安全输入或可达状态时保留未验证原因。保持实际范围和副作用许可，不用正常流程代替适用边界检查。

通用观察同时覆盖内容、UX、性能和可访问性：错误、占位或截断文案，加载与错误反馈、危险动作确认和交互一致性，可见的加载、滚动、布局、请求或图片异常，以及 alt、表单标签、键盘与焦点、ARIA、对比度和读屏可达性。结论来自实际观察或验证，缺少对应能力的适用项说明限制；定量性能判断使用获准的确定性预算。

### Framework Checks

| Framework | Required inspection |
|---|---|
| Next.js | hydration 或文本不匹配的 console 错误；`_next/data` 请求及 404 等数据获取失败；通过实际点击检查客户端导航；动态内容的布局偏移（CLS） |
| Rails | 开发环境实际可见的 N+1 查询警告；表单 CSRF token；Turbo／Stimulus 的页面切换与交互；flash 消息的显示和消失 |
| WordPress | 插件冲突引起的 JS 错误；已登录状态下适用的管理栏；实际 REST API 端点；mixed content 警告 |
| General SPA | 用 snapshot 交互元素补足 links；离开再返回后的状态刷新；前进后退与历史；正常流程持续使用后的 console 异常或内存泄漏迹象 |

已识别的适用框架按所选范围逐项检查；未识别或不适用时继续通用页面检查，并说明专项覆盖范围。适用项无法执行时保留未验证原因。布局偏移和持续使用异常只报告实际观察，定量性能结论仍受获准的确定性预算约束。

## Triage and Repair

初测后区分实际 FAIL、无法验证和不适用。每个问题连接记录、预期、实际结果、影响和证据，并说明实际复现情况；未稳定复现或未完成确认不称已确认可复现。源码只帮助解释失败，不能凭源码创造 FAIL。

保留 functional、contract、data-integrity、security、reliability、accessibility、visual、performance、environment 分类。页面的内容、UX、链接和 console 问题进入对应发现和报告维度，不为此扩展运行 JSON。严重程度在报告语义中使用 critical/high/medium/low，不增加机器终态。critical 是核心流程被阻断、数据丢失或应用崩溃；high 是重大功能不可用且无替代办法；medium 是功能仍能用但有明显问题且存在替代办法；low 是轻微外观或细节问题。分级依据实际影响，不根据计划里写的优先级自动判定。

先将发现按 critical → high → medium → low 排序，再根据修复级别及实际授权列出 Fix now/Defer；获准修复也按此顺序进行，已有决定不重复问。第三方、基础设施、范围外或无法安全修改的问题保留原因，不扩成另一个实施任务。修复前按组件重新查询适用经验，使用现有学习接口，不另做经验库。

没有 FAIL 就跳过修复。存在真实 FAIL 时，在初测和分级之后引用 `QA_METHODOLOGY:repair`，按公共规则取得或沿用 Fix now/Defer 决定；只有 Fix now 才在 Phase 8 开始源码修改：保存原失败和证据、准确 supersede、有意义的 RED 回归或验收证明、最小修复、GREEN、原边界及邻接复测，再注释和提交。只 supersede 已决定修复的准确失败，不处理延期项，不靠 non-terminal 隐去问题。同一问题的首次和确认执行均进入其处置与证明核对，不只处理其中一次而漏报另一项失败。RED/GREEN、修复、复测和提交必须对应同一问题；同类型或同 scope 下其他检查的 PASS 不能代替本问题的复测。关联或证据不足时保留真实结果并停止依赖，不为通过封存而改指记录。

按 [Checklists Contract](checklists-doc.md) 选择并完整读取实际修改范围的写时检查材料，不修改无关文件。修复阶段不修改既有测试或 CI 配置；需要补充回归测试时，只创建本问题的新测试文件。框架初始化属于单独批准的准备工作，不能混入修复提交。问题所属提交使用 `fix(qa): <issue-id> — <summary>`，仅包含实际修复和证明，不把多项修复打包，不伪造提交编号。

回归证明沿项目现有习惯：先读邻近测试，追真实触发路径，断言预期行为而非存在性。已有有效证明就不重复生成；需要新增测试时使用不覆盖现有文件的项目命名，采用参考的递增 regression 文件方式，并以明确测试命令运行该文件。逻辑错误、console 异常采用单元或集成测试；表单、API 和数据流采用请求/响应集成测试；有 JS 行为的视觉交互采用组件测试；纯 CSS 由实际页面复测覆盖。外部依赖在这种回归单测中隔离，不把替身测试说成真实外部 E2E。测试注释只说明测试作用，不写发现日期、修复历史或调查流水账。

未验证修复、纯 CSS、无框架且已拒绝初始化时，不强造自动化回归；已有可执行验收仍按公共 repair 验证，缺少长期自动化保护如实说明。新增测试出现真实问题时先修正原因；无法在本轮范围内完成就延期并保留诊断，不静默删除证据，不降低断言后报绿。自动化回归测试的实现探索超过两分钟时，停止该测试的继续探索并说明延期；这不是测试执行超时，也不省略公共 repair 要求的 RED/GREEN、精确复测或真实证据。实际修复及证明仍使用公共 repair 的问题所属提交，不另建独立测试提交。 自动化回归延期或跳过时，在现有 Fixes and Regression 中说明相关问题、已知触发条件、动作、预期和原因，不称测试已生成或通过。

真实复测成立才称修复已验证。只能说明改了代码但无法确认行为的，保留实际改动及 UNVERIFIED，不标 fixed。引入回归就撤回本轮属于该问题的获准变更；已提交时 revert 准确问题提交，不对不明 HEAD 回退。撤回后重测、记录延期，不删除原证据或其他人的工作。

每五个修复或每次撤回后，从本轮实际事件评估停止条件：起点 0%，每次撤回加 15%，单次修复超过三个文件加 5%，第十五个以后每个修复加 1%，剩余全为低优先级加 10%，触及无关文件加 20%。测试提交不计修复次数，同一事件不重复累计。超过 20% 停下说明并取得继续决定；最多五十个修复，达到上限停止。该评估不是 QA 通过率、持久状态或发布门槛；无关修改不会因计分而获准。无法取得决定则保持暂停，不把剩余问题算通过。

## Planning Problems and Return

| Problem | Owner | QA action |
|---|---|---|
| 无 Plan 且直接需求不足 | 用户或 Plan | 说明缺少预期，停相关断言和修复，不强制所有直接 QA 改为规划 |
| Plan 需求、范围或验收错误 | Plan Review 或 Plan | 不改代码迁就未确认需求，不自行修改 Plan |
| 工程约束或工程来源测试清单不适用 | Plan Eng Review | 交准确清单、入口、预期和冲突条目，由工程生产者处理 |
| Ship 来源测试清单不适用 | Ship | 交准确清单和冲突，本轮QA停相关依赖；用户另行明确请求完整Ship后才运行 |
| Plan 正确但 CASE 错或缺行为 | Plan Case Review；Case Review 按自身授权 | 由生产者改独立 CASE，不改 Given/When/Then 来过测试 |
| 批准设计需要改变 | 对应设计入口 | 保留准确来源和差异，不改批准或覆盖图片 |
| 公共 reader 或规则不能满足合同 | 公共能力或产物生产者 | 报缺口并停依赖，不解封、不造兼容层 |

只有用户明确选择现在运行对应上游时才调用，携带准确输入、问题、证据和停点。表中的Ship分支先交接准确清单与冲突；只有用户另行明确请求完整Ship、确认实际发布范围和权限后才进入其完整流程，返回时消费实际交付的新清单路径。其余上游按表中所属职责运行。对方自己完成确认、发布及严格回读；重复公共前言按已有会话规则处理，业务确认和正式交付不能跳过。取消、失败或所需结果未交付，不等于缺口已解决。

返回后按实际交付核对：评审修订原 Plan 就重读原路径，Plan 发布了新文件就使用准确返回路径，不按 Supersedes 或目录最新代选。重新核对 CASE、测试清单、设计和完整范围。无 Plan 且没有新 Plan 交付时继续按直接需求，不因恢复强制补规划。

需求、Plan、独立 CASE、Design、目标或选定范围变化时，保留旧报告和记录，新建匹配本次输入的运行，不复制旧 PASS。仅本轮获准修复及对应提交改变代码时，按 Initialize and Execute 核对已有记录后继续准确 open run，不因正常修复另开运行，也不改写初始身份。无法确认的工作区变化先澄清，确认不属本轮获准修复则新建；成功外部写操作不自动重放，已经取消的要求不继续验证为当前范围。

## Final QA, Report and TODOs

Phase 9 重新执行受影响边界及最终选定范围，确认没有邻接回归。逐项核对完整要求和 CASE 的实际断言；scopeLabels 有记录只是结构检查，不证明场景、Then 和语义覆盖完整。

Phase 6 初测汇总分别列出 critical/high/medium/low 问题数量和总数。Phase 10 按实际发现与处置更新这些数量，并分别汇总 verified/best-effort/reverted 修复数量及 deferred 问题数量；没有发现时如实记零，不把 best-effort 或 reverted 算成已验证修复。这些数量写入现有报告章节，不增加运行字段或机器状态。

页面范围给出初测、最终健康评分、至多三项最高严重程度问题、console 汇总和修复前后证据；最终评分变差时明确警告。没有真实问题就报告没有，不为凑数量创造发现。评分只描述实际检查的页面，不换算 PASS、不放过必需 FAIL，不给纯后端造网页分数。

页面评分分类和执行 taxonomy 分开：Console 权重 15%，Links 10%，Visual 10%，Functional 20%，UX 15%，Performance 10%，Content 5%，Accessibility 15%；总分为各分类分数乘权重后相加，不新设通过阈值。Links 从 100 起，每个坏链接减 15，最低 0。其余六类从 100 起，按实际分类问题扣 critical 25、high 15、medium 8、low 3，最低 0，不反推分数制造问题。

Console 无错误为 100，1–3 条为 70，4–9 条为 40，超过 10 条为 10。恰好 10 条时先按已有提问规则澄清计分口径；未明确前保留实际错误数和评分限制，不给确定总分。其他分类没有足够观察时也不默认满分、不重新分配权重。评分不能确定不改变实际 PASS/FAIL/UNVERIFIED，不阻止其他仍可执行的检查。下表的完整内容不能只用一个分数代替。

Regression 使用选定旧 run 的实际结果，比较相同要求、可比边界的已修、新增、仍在及未验证问题。通过内容和证据识别同一问题，不只看编号。旧 run 包含修复前失败和修复后成功，不要求当前代码再次产生旧错误凑齐历史；接口不能支持真实比较时报告限制，不伪造失败、删除历史或自动换基线。

### Fixed Report

初始化时使用同一固定模板建立 `# QA Report` 和以下八个二级章节。报告内容随检查和处置更新到对应正文、表格或三级标题；open 阶段只写已知事实和未完成事项，最终状态按实际封存结果填写。run.json 仍使用既有字段和状态。

| Fixed section | Required content |
|---|---|
| Run Identity | 实际 run、owner、源提交、已知目标版本、Plan/CASE/Design、旧基线；未知如实说明 |
| Requested Behavior and Scope | 需求依据、实际来源、目标、模式、级别、所选边界、许可及未覆盖范围；页面适用时含实际框架、耗时、页面和截图数量 |
| Scenario Coverage | 有 CASE 时逐场景每个 Then 的真实映射；无正式 CASE 为 NOT_PROVIDED，仍说明需求覆盖 |
| Executions | 每条边界、required、断言、退出、证据和原始状态，不漏失败或无法执行项 |
| Findings | 分类、严重程度、预期/实际、影响、复现确认结果或限制、证据；critical/high/medium/low 各级问题数量及总数、主要问题及适用页面的 console 汇总 |
| Fixes and Regression | 问题、文件、RED/GREEN、复测、实际提交和前后证据；verified/best-effort/reverted/deferred 的真实说明及 verified/best-effort/reverted 修复数量汇总、自动化回归限制及延期或跳过时的触发条件/动作/预期/原因、旧基线比较 |
| Deferred Work | deferred 问题数量、延期原因、真实 TODO ID、Add/Skip 或尚未完成处置；没加就说明没加 |
| Final Status | open 阶段说明停点、未完成事项和当前结果，不宣告整轮通过；封存时首个正文值为机器实际 PASS/FAIL/UNVERIFIED，随后解释剩余问题、限制和适用页面分数变化，给可供 PR 使用的一句真实摘要但不创建 PR |

固定结构、实际文件和机器终态由 TS 校验，模型负责语义。open 报告用于记录和恢复，不代表 finalized 结果；最终校验要求八节内容完整，Final Status 与机器终态一致。报告校验成功不证明每个映射、修复说明、严重程度或评分正确。展示完整实际结果，不用只打印路径代替报告内容。

Phase 10 在已有报告中补齐完整内容，Phase 11 核对 TODO 处置并更新同一报告。使用 `TODOS_POLICY:review` 的 check/add/annotate-fixed，不直接读写根文件，不调用 complete。本轮获准修复完全满足已有准确项时才标 pending Ship，不把早已存在的工作算作本轮修复；没有 FAIL 不写修复待办或标注，Fix now 不新建 TODO；明确延期按 Add/Skip，已有决定或已写项不再问、不重复加。check 的 missing 是合法缺席，坏文件或失败停 TODO 路径，不伪造空清单。

公共 repair 内已经发生的 TODO 动作以真实返回为准，收尾核对而不重做。真实 ID 或明确 Skip 进入本轮处置和已有报告，写入失败不能造 ID，尚未决定不能写成 Skip。所有处置结束后，finalize 校验并完成同一路径的报告、证据、处置和结束 checkout；完成后按 finalized 的既有只读规则交付。

### Finalization and Ledger

获准修复提交及本轮处置结束后，由既有命令捕捉结束 checkout，finalize 校验并完成当前 report.md 和 run.json，不另换报告路径。输出 0/2/3 分别为正式 PASS/FAIL/UNVERIFIED；其他退出、缺少合法输出、结构校验失败或中断时，保留报告、证据、输入和诊断，用既有 read 核实准确 run：确认 finalized 就保持封存，按下述 stash、currentness、Ledger 和交接规则只补未完成消费；确认 open 才按原恢复规则补未完成步骤；不可读或无法确认则停止依赖并说明结果未确认。已封存运行不改回 open，不重跑已完成业务。至少有一个必需边界；未执行必须如实 UNVERIFIED，不能仅靠一组 NOT_APPLICABLE 取得 PASS。

如果准备阶段创建了 stash，正常收尾先在实际验证的 checkout 上完成 finalize，再按原决定恢复准确 stash，然后 check-current。恢复冲突保留现场、准确 stash 和已完成结果，不 reset、clean 或覆盖；check-current 读取实际恢复或冲突后的状态，不能把未经验证的工作写回 run.source 来造 current=true。恢复改变工作树时，如实向下游交付 current=false 及所验证的原状态。

已创建 stash 后发生命令失败、中断或取消，先说明实际停点、已保存的运行及工作树变动，再按原恢复决定处理该 stash。用户明确选择保留现场时，保留 stash 并交接准确标识及尚未恢复的事实；原决定不清或当前改动使恢复无法安全执行时，先取得决定，未决定不强行恢复或删除 stash。恢复遇到冲突仍保留现场，不把一次失败或取消写成已经恢复。未完成封存时保留 open、报告和证据，不为恢复工作区而伪造正式结果；再次继续按准确输入、已有修复记录和实际 checkout 判断能否恢复原 run。

对准确 run 执行 check-current，消费真实退出和 JSON。退出 0 与合法的 current=true、退出 3 与合法的 current=false 都是可消费结果；命令失败、格式错误或没有合法结果则停止 Ledger 依赖，不编造布尔值。Plan、独立 CASE、适用设计、提交、工作树、目标版本及证据各按实际校验范围说明；内嵌 CASE 校验不能代替独立文件，路径不变不能证明像素不变，未知远端版本不能说成本地提交。必要证据达不到所属合同就报告并停依赖，不用临时 parser、模型手算 hash 或旁路补成 true。

current=false 保留原因，不作为当前通过；代码或输入改变后不能沿用旧 true。补充输入是否仍适用还要核对内容，不新增身份字段。调用成功和本次实际状态分别保留，不能为了写出一条绿色记录篡改返回值。

通过现有 `parax-review-log.ts write` 写真实 type=qa 行：owner=qa，run_id 来自本轮命令，qa_result 为实际终态，status 按 PASS→clean、FAIL→issues、UNVERIFIED→unverified 映射；unverified 从必需且仍为终态的 UNVERIFIED 记录计算，current 用实际结果。有 Plan 只给准确 basename，没有 Plan 省略整个 plan 字段，不写 plan:none。时间和提交由 writer 取得，不让模型编写正式 JSONL。

写后严格读回并确认准确 run ID。Ledger 失败不删 finalized、不重跑 QA，只处理未完成记录。学习捕获按 `CAPTURE_LEARNINGS` 的真实结果及失败规则处理，不把保存失败报为已保存。

## Handoff

交付准确 run ID、目录、正式报告、目标、源提交和已知目标版本、实际输入来源、覆盖、问题、修复、提交、TODO 和未验证项。执行失败是执行结果，保存失败是未完成步骤，分别说明。本轮有 stash 时，交接准确标识、是否恢复及冲突或保留原因，不把尚未恢复说成已经恢复。

改过代码就推荐 Review 检查实际改动，QA 不给自己代码准入。没有改代码且下一步是发布时可推荐 Ship，但不自动运行、不保证发布条件已满足。下游必须按自己的合同读取准确产物并核对当前代码，不只信总结或历史 Ledger。

Ship 自己发起 owner=ship 的有界验证，不把本轮 owner=qa 改名复用。QA-only 仍是只报告入口，不因共用执行器继承修复、bootstrap、TODO 或提交权限。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只报告请求 | 不隐含修复或初始化 | 说明 QA-only 及实际入口选择 | 无未获准源码、测试、TODO、Git 写入 |
| 目标或权限不明 | 决定前不做相关副作用 | 明确预期、环境、目标和写入范围 | 请求与实际目标一致 |
| 已有改动／续做未完成修复 | 先核对准确 open QA 与改动归属；本轮获准修复保留工作区续做 | 复用既有 help/list/read、报告和原输入；归属不明停恢复；首次或其他来源才进入提交／暂存／取消 | 不强制提前提交或藏起待验证修复，不覆盖现有工作；后续复用准确运行与 Plan 来源 |
| 暂存与恢复 | 使用准确本轮 stash | 正常收尾在所验证 checkout 封存后恢复，再按实际恢复或冲突后的状态查 current | 冲突保留；不改 source 伪造当前性 |
| 暂存后失败／中断／取消 | 不遗漏 stash，不以封存成功为处置前提 | 说明停点及现有工作，按原决定恢复；明确保留则交接准确标识，决定不清或无法安全恢复则先确认 | 未决定保留 stash 和现有工作，冲突不强行覆盖，不伪造正式结果或已恢复事实 |
| Full／Quick／Diff-aware | 明确真实范围与默认条件 | 有目标默认 Full；功能分支无目标或明确要求则 Diff-aware；页面定位失败做 Quick，纯后端用真实边界 | 不静默省略已定要求或正式 CASE |
| Regression | 准确旧结果只作比较 | 先严格选择，按 Full 执行当前范围，再比较真实问题 | 不可比则停依赖，不强迫重演历史失败 |
| 非页面／Browser 不可用 | 不造页面；停 Browser 路径 | 实际 command/http；既有 status 和 setup 指引 | 不另装、不替换、不判产品 FAIL |
| 已有测试／命令不明 | 不 bootstrap，不猜命令 | 读文档、源码内测试和真实配置；必要时确认并记入 CLAUDE.md Testing | 不装第二套框架，不覆盖无关文档或重复建节 |
| 无测试且拒绝／运行时未知 | 复用标记或先确认 | bootstrap-status/decline；未知运行时先问，未决定停初始化 | 不跳过已有测试或整个 QA |
| 搜索可用／不可用 | 真实研究或明确知识依据 | 识别运行时后先比较框架；搜索不可用时说明采用已有生态知识，再进入方案选择 | 不虚构搜索，不把研究当安装许可，不阻止其他已获准 QA |
| 多种运行时 | 在研究后的方案选择环节确定初始化对象和顺序 | 选定方案后、安装前，选择先做哪一种或两种依次完成 | 未决定停初始化，不默认全装，不并行初始化 |
| 初始化获准／Skip／未决定／失败 | 仅批准的准备工作 | 研究后选方案与运行时顺序，再做最小框架、真实验证、文档和独立提交；Skip 写同一标记，未决定停初始化 | TESTING.md 含框架版本、已验证命令、目录、层次及约定；新建 Testing 节含引用和测试要求；保留旧文档及已有 Testing，不盖 CI 或诊断 |
| 公共选择结果允许独立继续 | 直接需求运行，保留真实缺席或错误说明 | planPath=null，现有字段不扩展 | 无假 Plan、正式 CASE 或工程通过 |
| 有 Plan／部分上游 | 完整消费已发布且适用内容 | strict read 和各生产者接口 | 无新的全链必跑门禁或假通过 |
| Plan 待选／测试清单多候选 | 先按所属规则确定准确输入 | Plan 仅在公共规则要求选择时提问；测试清单有多个适用候选由用户选定，未决定停选择依赖 | 不覆盖公共 Plan 默认选择，不以时间或分支证明测试清单相关 |
| 只有候选／工作稿 | 不当正式交付 | 等待所需生产者发布 | 候选、恢复点不冒充批准 |
| 材料损坏／冲突／预期未定 | 停相关依赖 | 报准确错误，交回所属方或等待决定 | 不当缺席、不换最新、不造 reader |
| CASE 真缺席 | 继续已有要求 | 文件及引用都无，NOT_PROVIDED | 不声称正式 CASE 覆盖 |
| CASE 存在／报告未收尾／引用错误 | 文件存在就读取，坏引用或内容停止 | 独立文件、准确链接、完整批准图集合；报告未收尾不忽略已存文件 | 每场景每个 Then 对应实际断言，不把读取错误当缺席 |
| 工程或 Ship 测试清单缺席／存在／坏文件或来源不符 | 从已有要求检查／消费／停依赖 | 同一 read 校验准确来源、路径、四节内容并核对相关性 | 不误当 Plan 或执行结果，不代写、改名、加绑定字段或强制执行生产者 |
| 测试清单需要修订 | 按generatedBy交实际生产者 | 工程来源交工程评审；Ship来源先交接，完整Ship另需明确请求 | 返回准确新路径后核对输入并按运行规则恢复 |
| 设计缺席／缺图 | 保留已有文字与行为检查 | consumer、准确来源、真实图片 | 不造批准、截图或视觉通过 |
| 选定成品／历史报告 | 只作适用来源及线索 | 严格 reader 和实际源码／正文 | 不当本轮运行证据 |
| 认证可达／受阻 | 用真实会话或等待 | handoff/resume 和实际落点 | 不读凭证，不假定成功 |
| 断言成立／不成立 | PASS／FAIL 原样保留 | executor 与 record | 记录命令成功不等于业务成功 |
| 不可执行／不适用 | UNVERIFIED／NOT_APPLICABLE 分开 | 实际原因和 scope | 不用不适用掩盖必需未执行 |
| Full 逐页检查／Quick／不适用或受阻 | 完整逐项操作／核心冒烟／说明真实范围与限制 | Page Exploration Checklist 的表单边界、导航、状态、响应式和认证等实际动作 | 已获准范围内执行，适用但受阻为未验证，不用正常流程代表边界覆盖 |
| 实际页面交互／console 读取失败 | 所有阶段每次交互后检查；失败保留限制 | 用既有 Browser console 读取，保存本次新增错误及对应动作；读取失败按已有证据规则处理 | 初测、复现确认、修复复测都执行，不等阶段结束，不因页面未显示错误就忽略 JS 错误，不把读取失败当无错误 |
| 初始页面／逐页检查／截图展示受阻 | Orient 与 Explore 实际采集，逐张展示；受阻如实说明 | 初始图及各检查页面图片进入本轮证据，记录 viewport；Read 全部图片，响应式多图逐张处理 | 无发现也采集，采集或读取失败按证据规则处理，不只列路径、不漏图 |
| 适用框架／未识别或不适用／受阻 | 逐项专项检查／通用检查并说明范围／保留未验证原因 | Framework Checks 的 Next.js、Rails、WordPress、SPA 各项按实际目标执行 | 无凭空专项通过，布局偏移及持续使用只按真实观察和获准预算判断 |
| 正式视觉比较／能力不足 | 准确映射执行或未验证 | CASE 状态、目标、viewport、截图和 0/2/3 | 包括尺寸限制，模型不改判 |
| 工具传输或启动／确定性工具错误 | 公共限定重试／先处理原因 | 最多一次原样工具重试；同外部路径按公共失败次数处理 | 产品复现确认与工具重试分开，不自动重放成功写操作 |
| 产品异常再次复现／未再次出现／不能安全确认 | 问题记录前在安全获准条件下确认一次，或保留限制 | 初次证据立即保存；同样条件下再执行一次，按实际结果更新同一报告 | 原 FAIL 和证据不删除，不能凭后一次 PASS 冲掉；同一问题不重复计数，不新增状态或放宽副作用许可 |
| 没有 FAIL | 跳过修复 | 不新增修复测试、TODO 或提交 | UNVERIFIED 不授权源码修改 |
| Fix now／Defer／未决定 | 严重程度从高到低排序，沿用或取得实际决定 | 按级别和授权处置，获准问题按同一顺序进入公共 repair，其余保留失败和延期 | 不 supersede 延期项，不重复问 |
| 修复有效／未验证／回归／关联不足 | 验证后记录／保留限制／撤回本次修复／停依赖 | 同一问题的 RED/GREEN、精确复测、准确提交或 revert；修复阶段不修改既有测试或 CI 配置 | 不借同范围其他 PASS，不改指记录，不假 fixed，不动已有工作 |
| 自动化回归适用／不适用／探索超过两分钟／无法完成 | 按行为选类型，或说明长期保护限制和延期 | 复用已有有效证明；需要补充时只新增本问题的测试文件；逻辑单元/集成、请求集成、JS 组件，CSS 页面复测，探索超过两分钟停止，保留诊断 | 不改既有测试，不把探索时限当测试执行超时，不跳过公共修复验证，不强造测试或假绿 |
| 达到停止条件 | 暂停或结束修复 | 每五次或撤回检查，超过 20% 决定，五十次上限 | 测试提交不计数，剩余问题不算通过 |
| 要求错误／上游变化 | 不改要求来过测试 | 获准上游处理，返回后重读准确交付 | 新身份不挪用旧通过 |
| open 恢复／输入变化／finalized | 读取准确报告和记录后恢复；输入变化或 finalized 则新建 | list/read/init，多个候选明确选择；核对 需求/Plan/CASE/Design/目标/范围 | 不忽略坏记录、坏报告，不改旧身份，不复制旧 PASS |
| 本轮修复改变提交或工作树／变化无法确认 | 获准修复核实后续做原 run；无法确认先停恢复并澄清，确认其他来源变化则新建 | 读取已有修复决定、执行证据和真实 Git 差异及提交，只补未完成步骤 | 保留 source/checkout.start；QA-only/Ship 仍保持只读，成功写操作不自动重放 |
| 报告初始化／增量更新／写入或读回失败 | 新运行即有固定报告，发现和处置即时写入；失败保留已有结果并停依赖 | 同一 report.md 和八节模板，更新正文后读回；确认初始化仅创建失败且尚未执行时补创建，其余恢复先读原报告 | open 不冒充完成；缺失或坏报告不当空报告覆盖，只补未完成保存 |
| 取消／删除请求 | 默认保留运行、报告及证据，已有 stash 按异常出口处理 | 用户明确指定准确 open 才 discard；stash 不因取消或删除 run 而自动删除 | finalized 不删除，未恢复事实准确交接 |
| 最终复测／分数变差／评分不能确定 | 查回归、警告或说明评分限制 | 最终范围；足够观察和明确口径才计算，歧义先澄清 | 不造分数、不改权重，不代替机器状态或准入 |
| 问题与修复结果汇总 | 逐项内容与分项数量都保留，无发现如实记零 | Phase 6 汇总 critical/high/medium/low 及总数；Phase 10 更新数量，并汇总 verified/best-effort/reverted 修复数量及 deferred 问题数量 | 数量对应实际发现和处置，不把 best-effort 或 reverted 算成已验证修复；只写现有报告章节，不增加运行字段或机器状态 |
| TODO 准备读取／Add／Skip／旧项修好／失败 | 准备只读相关 open 项，处置只记真实结果 | check/add/annotate-fixed，已处理不重复 | completed 是历史，missing 与错误分开，无假 ID，无 complete |
| finalize 成功／异常 | 合法 0/2/3 保持实际封存终态；异常先 read 准确 run | 确认 finalized 只补已有消费者步骤；确认 open 按原规则恢复；不可读或无法确认停依赖；已有 stash 按原决定处理 | 同一报告和运行，finalized 不改回 open，不重跑已完成业务 |
| current=false／证据不足／检查失败 | 不作为当前通过；无合法结果停 Ledger 依赖 | 实际退出、JSON、原因和校验范围 | 不沿用旧 true，不造布尔值或目标版本 |
| 经验检索失败／Ledger 或经验保存失败 | 按所属规则停止对应步骤，保留已成功工作 | 检索错误不当空，保存只补未完成记录 | 不重测、不删 run、不谎称读取或保存成功 |
| 运行命令、解析或保存失败 | 停依赖步骤并保留已有成功结果 | help/list/read/init/record/annotate 实际诊断，不用部分输出 | 无假 run、假记录；finalize 结果码单独解释 |
| 公共接口冲突 | 停依赖并报告 | 不改冻结构建，不新增旁路 | 公共独立验证不代表 QA 接通 |
| 下游交接 | 各自按合同运行 | 准确产物、限制及 stash 处置事实，只推荐不自动执行 | 不自授准入，不给 QA-only 写权限，不假称 stash 已恢复 |

## Shared Building Blocks

| Existing capability | Invocation and consumer | Contract |
|---|---|---|
| PREAMBLE | tier 2 / qa，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md)，内部不改 |
| BASE_BRANCH_DETECT | 前言后、差异前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| SECTION_INDEX:qa / SECTION | 基线后展示；到准备、执行、修复、报告触发点完整读取 | [Sections](scripts/resolvers/gen-sections.md)，被动 manifest |
| PRIOR_LEARNINGS | Browser/测试准备后、初测前；修复前按组件再查询 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| PLAN_SELECTION_POLICY:standalone | 未明确排除 Plan 时的输入消费，初始化前 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md)，消费公共选择结果 |
| DESIGN_SYSTEM_POLICY:consumer | 适用设计材料准备 | [Design System](scripts/resolvers/gen-design-system-policy.md)，只读 |
| QA_METHODOLOGY:baseline | 执行分段，完整输入确定后开始 run | [QA Methodology](scripts/resolvers/gen-qa-methodology.md)，状态和证据沿既有能力 |
| QA_METHODOLOGY:repair | 初测、分级后有实际 FAIL 时处置；Fix now 才写源码，Defer 按公共规则处理 | 同一公共合同，内部证明、提交、延期不另写一套 |
| TODOS_POLICY:review | 修复处置与收尾；准备时只消费其 check 结果 | [TODO Policy](scripts/resolvers/gen-todos-policy.md)，只有 Ship complete |
| CAPTURE_LEARNINGS | 实际结果与 Ledger 处理后 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

公共前言的提问、证据、恢复和完成状态继续按独立合同执行。间接调用不扩大副作用权限。

Browser 准备直接使用既有运行时 status 和会话能力。测试初始化复用同一项目标记，准备正文负责框架选择及授权。生产接口若不满足所属合同，走 Public Integration Boundary，不把合同引用当作已实施证明。

### Template and Host Wiring

主模板保留薄入口和完整阶段顺序。现有 intake 承载准备和输入，execute-and-evidence 承载六阶段执行，repair-and-regression 承载分级与修复，report-and-todos 承载最终复测及报告收尾。

Frontmatter 保留 qa 名称、tier 2 和现有版本归属；描述真实四类边界及有条件修复。工具声明使用 Bash、Read、Write、Edit、AskUserQuestion、WebSearch；文件定位和命令执行沿本项目工具规则。WebSearch 用于测试初始化方案的公开资料研究，安装等写入仍须批准；不虚构工具调用或把搜索能力变成 QA 通过前置。工具不可用时按研究的真实降级处理。

使用已有主构建器、宿主路径及 SECTION 机制。Claude 到步骤时读完整生成分段，其他宿主执行内联同源正文；收尾确认所有适用段实际执行，未执行说明原因。不只改一个宿主产物，不手改生成文件，不把 manifest 当自动决策引擎。

### Public Integration Boundary

输入格式、发现、批准和发布权继续归各生产者。QA runtime 的 Plan/CASE/Design reader、视觉入口和 currentness 必须实际消费所属合同规定的材料；不能因为某函数或命令存在就称接口已接通。

遇到公共输出仍指向另一种产物格式，或者直接 reader 无法给出规定的完整结果时，指出准确规则、输入和影响，停止相应依赖。没有批准不修改公共生成器，也不在 QA 里补一套隐藏 parser、兼容读取、身份字段或检查命令。正常缺少可选产物、现有实现未满足新合同、用户尚未决定是三种不同情况，分别报告。

## Reference Alignment

参考根目录为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。下列源路径相对该目录，仅作合同依据，不进入生产代码、测试或生成散文。

### Flow and Artifact Pairing

| Reference | QA behavior | Allowed difference and boundary |
|---|---|---|
| qa/SKILL.md.tmpl:33-45 | 前言、基线、索引 | ParaX 自有动态构建，按本合同的技术验证职责执行 |
| :49-91 | 模式、级别、目标、会话及工作区决定 | 已定技术任务和四类执行边界，固定项目输出目录 |
| :95-105；scripts/resolvers/browse.ts:116-158 | Browser 和测试准备、输出准备 | 复用现有 Browser，安装归 setup；run 目录由既有命令创建 |
| scripts/resolvers/testing.ts:3-188 | 已有测试检测、研究与搜索降级、框架及初始化方案选择、多运行时先后选择、拒绝标记、验证、文档和独立提交 | 复用已定 TS 标记；先研究再选择，多运行时顺序在选定方案后、安装前确定；权限和真实失败按本项目规则，不新增生成器 |
| qa/SKILL.md.tmpl:109-122 | 经验、工程或 Ship 测试清单在初测之前 | 完整 Plan、独立 CASE、准确清单；严格读取和语义采用分开 |
| scripts/resolvers/utility.ts:105-158 | Diff-aware、Full、Quick、Regression | 非页面 QA 与完整正式要求是已定业务；不机械套浏览器专用行为 |
| utility.ts:164-241 | Initialize、Authenticate、Orient、Explore | 初始化即建立同一报告；既有 run/record、Browser 和报告正文共同保存实际执行 |
| utility.ts:243-295 | 发现即留证并更新同一报告、初测总结及各严重程度数量、旧基线比较 | 同一 run、报告和执行证据；旧基线按准确已完成 run 读取 |
| utility.ts:299-334；qa/templates/qa-report-template.md | 页面健康摘要及变化 | 不代替机器状态，不给非页面造评分 |
| utility.ts:338-379；qa/references/issue-taxonomy.md | 框架、逐页清单、每次页面交互后检查 console、问题记录前再复现一次、截图逐张读取及向用户展示、增量证据 | 技术范围可读源码定位；安全获准的复现确认与工具失败重试分开，原始结果保留 |
| qa/SKILL.md.tmpl:153-175 | 严重程度从高到低排序、修复决定、组件经验 | 实际 FAIL 及授权先于修复；复用公共提问 |
| :179-281 | 按严重程度修复、定位、最小修复、问题提交、准确复测、分类、回归保护及两分钟探索时限 | 冻结 repair 内部使用 RED→修复→GREEN→问题所属提交；证明及提交沿公共内部顺序，保留回归测试两分钟探索时限，不拆成两个提交 |
| :282-298 | 停止检查和五十次上限 | 按实际修复事件执行停止判断，使用中性业务表述 |
| :302-337 | 最终 QA、评分警告、完整报告、各修复结果及延期数量、前后对比、一句交付摘要 | 同一 run/report 及 Ledger；分项数量写在对应报告章节 |
| :341-346 | TODO 结果和收尾核对 | 公共 Add/Skip、pending Ship 和已发生动作保留，真实 ID 在最终封存前保存 |
| :350-360 | 经验及结束边界；修复阶段不修改既有测试和 CI，只新增所需回归测试文件 | 使用既有经验检索和捕获能力，修复沿公共规则，不自动发布；初始化仍是单独批准的准备工作 |

### Placeholder Pairing

| Reference placeholder | ParaX use | Boundary |
|---|---|---|
| PREAMBLE，tier 4 | PREAMBLE，tier 2 | 自有动态构建，不改内部 |
| BASE_BRANCH_DETECT | BASE_BRANCH_DETECT | 实际差异前 |
| SECTION_INDEX:qa | SECTION_INDEX:qa | 索引职责相同，保留现有四段 |
| BROWSE_SETUP | 既有 status、setup 指引、会话规则 | 按实际页面范围准备既有 Browser 能力 |
| SECTION:test-bootstrap / TEST_BOOTSTRAP | intake 准备正文、bootstrap-status/decline | 准备正文复用同一项目拒绝标记 |
| LEARNINGS_SEARCH | PRIOR_LEARNINGS，修复前组件 query | 相同准备及具体问题检索时机 |
| SLUG_EVAL / SLUG_SETUP | 公共前言已有 slug | 不造第二个项目身份 |
| SECTION:qa-patterns / QA_METHODOLOGY | execute-and-evidence、QA_METHODOLOGY:baseline | 六阶段业务和既有执行配合；名字相同不等于内容相同 |
| 修复与提交散文 | QA_METHODOLOGY:repair、repair-and-regression | RED→修复→GREEN→问题所属提交；延期按公共规则处理 |
| 报告和 TODO 散文 | report-and-todos、TODOS_POLICY:review | 固定报告、既有 writer，不另造镜像或状态 |
| LEARNINGS_LOG | CAPTURE_LEARNINGS | 实际结果之后 |
| ParaX 计划输入 | PLAN_SELECTION_POLICY:standalone | 已定业务，可无 Plan，不增准入 |
| ParaX 设计约束 | DESIGN_SYSTEM_POLICY:consumer | 已定只读消费，不增加写入 |

### Command Pairing

下表的运行命令与上游接口按所属产物合同消费完整输入，实际失败按 Public Integration Boundary 处理。

| Reference command or responsibility | ParaX command or producer contract | Boundary |
|---|---|---|
| Git status、diff、log；BASE_BRANCH_DETECT | parax-base-branch；Git status/diff/log | 使用真实基线，不照抄 main；只读取实际范围和已有改动 |
| SLUG_EVAL / SLUG_SETUP | 公共前言的 parax-slug 和既有项目目录准备 | 沿公共能力，不创建第二个项目身份 |
| 工程或 Ship 测试清单的 ls -t / head，以及对话中的准确交付 | 同一 parax-test-plan read 校验两种来源 | 按准确来源及内容选择，不以时间证明相关性；接口不足停止依赖 |
| 测试清单和请求之外的已定 Plan 输入 | parax-plan read-published | 完整九字段；QA 不修订 Plan |
| ParaX 已定 CASE 输入 | parax-case-validate；既有结构和图关联检查 | 必须消费独立产物及完整关联，不加 fallback |
| ParaX 已定设计来源 | parax-design system check / approval read / finalized read / audit report-read | 只读适用或明确选定的系统、批准图、成品和报告 |
| 浏览器可执行文件探测、./setup 及依赖安装 | parax-browser status；既有 setup 指引 | Browser 安装由既有 setup 管理，QA 消费真实可用状态 |
| $B status、goto、snapshot、links、console、screenshot、viewport、responsive、js | parax-browser 的现有操作；QA browser/http/command 执行器 | 读取实际接口而非照抄 argv；页面检查不被单测代替，非页面不造 Browser 范围 |
| $B fill/click、cookie-import 及真实会话 | 既有 Profile、Browser 操作和 handoff/resume | 只用获准目标及现有认证边界，不读认证文件，不扩大写操作权限 |
| setopt、文件存在性、ls/grep、git ls-files/git grep 检测测试基础 | 业务准备正文按文档、配置、声明命令、测试文件和源码内测试识别 | 检测标记不是试跑命令；有测试不安装第二套框架 |
| no-test-bootstrap 标记读写 | parax-design audit bootstrap-status/bootstrap-decline | 同一项目标记，不因此启动设计审查或新增配置 |
| WebSearch、生态选定的安装与测试命令、CI 和文档写入 | 既有研究工具与业务项目真实命令 | 初始化单独批准；记录实际测试和命令，不猜候选试跑 |
| mkdir、报告模板复制、增量报告和截图、baseline.json | parax-qa-run help/list/init/read/record/annotate/finalize/check-current；既有文件工具更新固定报告正文 | 初始化报告、随查更新并读回，最后完成同一报告；旧基线按准确已完成 run 读取 |
| ParaX 已有 open run 删除职责 | parax-qa-run discard | 仅准确目标及明确删除决定，不自动清理历史 |
| 截图观察之外的已定批准图比较 | 既有 visual executor、parax-visual-compare | 同一 run 的准确映射，能力不足不造结果 |
| 本地报告与项目 test-outcome 写入 | lib/qa-artifact.ts 的报告格式与 finalize；parax-review-log read/write | 持续更新的同一报告，完成后进入既有 Ledger；严格读回不替模型证明语义 |
| 参考报告后的 TODOS.md 核对和写入 | parax-todos check/add/annotate-fixed | 公共规则持有真实决定和 ID；不 complete，不重复已处理项 |
| LEARNINGS_SEARCH、组件 gstack-learnings-search、LEARNINGS_LOG | parax-learning search/log | 按公共规则及实际时机检索保存，失败不当空历史或成功 |
| git add/commit/stash/revert；单独 test(qa) 提交 | 精确文件的 Git add/commit/stash/revert | 获准动作及准确目标；公共 repair 使用问题所属提交，不推送、不回退他人工作 |

## Verification

参考测法是 `test/skill-validation.test.ts:466-483,1150-1155,1218-1223` 的结构检查，`test/gen-skill-docs.test.ts:568-581` 的模板展开，`test/skill-llm-eval.test.ts:309-348` 的语义评估，以及 `test/skill-e2e-qa-workflow.test.ts` 的实际 QA、修复、只读和 bootstrap 场景。借鉴职责和证据类型，不照抄产品名称，不把参考允许的未完成退出当完整通过。

| Coverage | Required verification |
|---|---|
| 骨架和动态引用 | 两边主模板、分段、全部占位、生成器调用、命令、前言等级配对；既有公共能力按所属独立合同引用，宿主同源 |
| 正文、图、表 | 对照实际来源逐项核对处理、执行、检查及失败出口；不是从合同抄一份预期再证明自己 |
| 上游组合 | 无 Plan、只有 Plan、部分评审、有无 CASE/清单/设计、候选未发布、明确跳过可选上游 |
| 读写 | 准确目录、命名、固定字段、实际写入和严格回读；坏文件、链接、字段、写入失败不当缺席或成功 |
| 执行 | 四类及混合范围，真实状态、权限、认证、启动和依赖失败；产品异常在安全许可内再复现一次，未再现或无法确认说明限制，原 FAIL 保留，同一问题不重复计数；工具重试单独按既有次数边界；Orient 有真实初始截图，Explore 的各检查页面无发现也取图；Full 按 Page Exploration Checklist 检查实际表单边界、导航、响应式、认证及其他适用项；适用框架按 Framework Checks 完整执行，未知或受阻说明限制；所有阶段每次页面交互后检查 console，保留新增错误及动作，读取失败不称无错误；实际截图用 Read 逐张展示，响应式多图不漏，受阻如实说明；不使用伪造证据 |
| 语义覆盖 | 完整要求、每场景每个 Then、工程重点和设计实际进入断言，标题或数量不能证明消费 |
| 修复 | 无 FAIL 不修、严重程度顺序、决定不重复、Defer 不 supersede、同一问题的 RED/GREEN 与复测和提交、两分钟回归探索、最小修复、回归撤回及停止条件；修复阶段不改既有测试或 CI，需要补充回归测试时只新增本问题的测试文件；同范围其他 PASS 不替代准确复测 |
| 初始化 | 已有测试、未知命令、未知或多种运行时、搜索可用或降级、拒绝、未决定、批准及失败；先研究再选择方案，多运行时顺序在选定方案后、安装前确定，获准后依次执行；TESTING.md 和新建 Testing 节包含规定的已验证命令、目录、层次、约定及测试要求；同一标记和接口，不重复造框架 |
| 基线 | 准确选择、不可比范围、真实已修/新增/仍在；旧修复历史不强迫新运行重演错误 |
| 恢复 | Setup 先区分本轮未完成修复与其他改动，不强制提前提交或暂存；先读准确 open 报告、记录和证据；输入变化新建，本轮获准修复及提交可核实后续做原 run，来源不明变化先澄清；保留初始身份，成功写操作不自动重放，finalized 不续写，QA-only/Ship 不放宽只读；stash 各出口均准确处置，不伪造当前性；finalize 异常后先 read，确认 open 才按原规则恢复，不可读或无法确认则停依赖 |
| 最终产物 | 初始化即有八节报告，问题及处置即时更新并读回，中断后能读取已有问题正文；最后完成同一报告，open 不冒充最终结果；各严重程度数量、修复及延期数量与实际记录一致，评分不改状态；报告、TODO、Ledger 一致，保存失败只补未完成步骤；封存已成功但后续读回、输出或进程异常时，经 read 确认后保持 finalized，只补未完成消费，不重跑已完成业务 |
| 下游 | Review 消费准确 run/currentness；修复后旧结论不沿用；QA 不替代 Ship 或扩张 QA-only 权限 |
| 生产可达性 | 保留的 helper、命令、模板和测试有真实生产消费者；只有单测调用不凭存在认定必须保留 |

静态检查只证明结构和字面，语义评估只证明被评材料的解释与决定，实际调用才证明执行、读写和交接。公共独立结果、局部绿色及历史记录均不替代完整验收。

默认只运行本合同相关的定向免费验证；Browser、其他模型、全量及付费 E2E 按实际授权，隔离环境并保留真实认证边界。实施完成要求同一版代码免费及获准付费完整通过两轮；失败、跳过、超时、未执行都不能算通过，不拼接不同版本和范围。合同整理与静态复核不是这项运行验收，也不因此运行产品测试。
