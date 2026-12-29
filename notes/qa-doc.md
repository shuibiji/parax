# QA Contract

## Purpose

QA 在实际运行边界验证本次需求，保存执行结果，并在授权范围内修复已经复现的问题。源码和历史报告可帮助定位检查；本轮通过须有实际执行证据。

推荐位置是 Implement → Review → QA → Ship；QA 修改代码后，再交 Review 检查这些改动。QA 可以单独运行，可以没有 Plan，不要求先执行全部规划或设计 Skill。QA-only 按 [QA-only Contract](qa-only-doc.md) 独立执行只报告流程，两者共同承接下文列出的检查职责。

## Governing Rules

- 对齐准备、范围选择、初测、问题分级、修复、最终复测、报告和待办职责，同时接入 ParaX 已确认的 Plan、CASE、设计、测试清单和实际运行记录。
- 固定机制由既有 TS 或脚本保证；已确认的 ParaX 业务和自有动态构建按对应合同接入。
- 公共能力按 [Shared Building Blocks](#shared-building-blocks) 接入；缺少所需接口时说明影响，只暂停依赖该接口的工作。
- 公共 QA 方法持有运行状态、证据、修复及封存规则；本合同定义检查范围、实际页面检查、修复分级和 QA 报告内容。
- Plan、CASE、测试清单、批准图片及设计系统继续由各自生产者拥有。QA 不修改它们来迁就错误实现，不伪造批准，不把推荐上游变成必跑上游。
- 只修复 [Repair](scripts/resolvers/gen-qa-methodology.md#repair) 允许且本轮已获准的问题。测试框架初始化另行取得授权；不随 QA 部署、推送、创建 PR 或改变认证。
- DESIGN.md、TODOS.md 固定在项目根目录；Plan、CASE、清单、QA 运行及封存报告和评审账本按项目存入 `parax.db`；报告工作稿和证据附件保存在 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/qa-runs/<uuid>/`。
- 结构、实际执行、语义覆盖和用户决定分别依据正式产物、执行断言和本轮授权核对。

## Contract Relations

| Producer or consumer | Contract | QA responsibility |
|---|---|---|
| Plan | [Formal Plan](plan-doc.md#5-formal-plan) | 准确选择并读取完整正式快照，不改 Plan 容器或发布权限 |
| Plan Review | [Plan Review](plan-review-doc.md) | 消费已进入同一 Plan 的需求、范围、验收及 failureModes，不另读方向文档代替 Plan |
| Plan Design Review | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 读取同一 Plan 每屏最终采用的准确 PNG、方向和备注，转成适用的检查与断言 |
| Plan Case Review / Case Review | [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)、[Case Review](case-review-doc.md) | 按正式 Plan 归属读取独立 CASE，复审结论供本轮选取检查 |
| Plan Eng Review | [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) | 消费完整 Plan 的工程要求，以及实际交付的准确工程 QA 清单 |
| Autoplan | [Publication and Handoff](autoplan-doc.md#publication-and-handoff) | 只读正式交付，不使用工作稿、候选或恢复点冒充已批准要求 |
| Design Consultation / Shotgun | [Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md) | 只采用实际适用的根系统、Plan 设计结果或明确选定的批准来源 |
| Design HTML | [Source Readers](design-html-doc.md#source-readers) | 明确选择成品时读取源码和严格元数据，运行证据须另行取得 |
| Design Review | [Selected Reference Readers](design-review-doc.md#selected-reference-readers) | 已有报告和截图只是相关问题线索，不替代本轮实际检查 |
| Implement | [Workflow Handoffs](implement-doc.md#workflow-handoffs) | 使用实际需求、代码改动和验证说明，不把实施完成当 QA 通过 |
| Checklists | [Checklists](checklists-doc.md) | 修复前按改动范围选取编写阶段适用的清单，写入时逐项核对 |
| Review | [QA Input](review-doc.md#qa) | 交准确 run、报告、修复和限制，修改代码后推荐重新 Review |
| Ship | [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)、[Test Run Records](ship-doc.md#test-run-records) | 可消费 Ship 交付的四节清单；QA 交本轮 run/report，Ship 自己记录发布阶段的项目测试，不借用 QA PASS |
| QA-only | [QA-only Contract](qa-only-doc.md) | 同样的检查职责与正式产物格式；按只报告权限执行，owner 为 qa-only |

## Shared Inspection Duties

QA 与 QA-only 在各自的既有分段中完整承接下表的检查正文，并在对应阶段执行。公共 `QA_METHODOLOGY:baseline` 持有执行器、状态、证据和运行规则；检查模式、页面阶段与报告语义由两份 Skill 合同接线。QA 的修复和准备权限见本合同，QA-only 的只报告权限见其合同。

| Responsibility | Rule source | Invocation |
|---|---|---|
| 模式与范围 | [Inspection Modes](#inspection-modes) | Setup 确定 Full、Quick、Diff-aware 或 Regression；修复级别属于 QA |
| 完整输入与部分上游 | [Consume the Inputs](#consume-the-inputs) | 初始化前沿用或取得准确 Plan、CASE、测试清单和实际适用设计；已明确待比较的旧运行保留准确身份 |
| 初始化、认证、定位与探索 | [Initialize and Execute](#initialize-and-execute) | Phase 1 至 4；各自 owner 和恢复权限按入口合同，执行前取得目标特定许可 |
| 逐页检查 | [Page Exploration Checklist](#page-exploration-checklist) | Full 在实际页面逐项执行；Quick 保持核心冒烟，明确要求及 CASE 仍须覆盖 |
| console 与截图 | [Initialize and Execute](#initialize-and-execute) | Orient 采集初始页面截图，Explore 为实际检查的各页面取图；每次交互后检查 console，所有截图逐张 Read 展示 |
| 框架专项 | [Framework Checks](#framework-checks) | Orient 识别框架，Explore 按适用框架逐项检查，未识别或受阻说明覆盖限制 |
| 问题确认与即时保存 | [Initialize and Execute](#initialize-and-execute)、[QA Methodology](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries) | Phase 5 与执行穿插进行；初次证据立即保存，安全获准时再确认一次，持续更新同一报告 |
| 分级、评分与旧基线比较 | [Final QA, Report and TODOs](#final-qa-report-and-todos) | Phase 6 汇总初测；本轮修复待验证才统一最终复验；完成当前检查与处置后比较已选旧基线 |
| 报告、封存和下游读取 | [Fixed Report](#fixed-report)、[Finalization and Ledger](#finalization-and-ledger) | 八节报告、实际封存和 currentness；QA-only 按自身合同执行 |

## Inputs and Outputs

| Material | Identity and location | Read, write and use |
|---|---|---|
| 直接需求、目标和权限 | 当前请求及本轮已明确的决定 | 必需；说明验证什么、预期结果、环境和允许的副作用 |
| 正式 Plan | [Formal Plan](plan-doc.md#formal-plan) 的 `parax-plan://<slug>/<plan_key>` 引用 | 可选；沿用本轮准确 PLAN_FILE 与完整 PLAN_SNAPSHOT，尚无快照才 `parax-plan.ts read-published <PLAN_FILE>` |
| CASE | `parax.db:parax_cases`，按项目和正式 Plan 读取，引用为 `parax-case://<slug>/<plan_key>` | 可选；与 Plan 报告的普通链接核对，完整校验并映射实际断言 |
| 工程 QA 清单 | `parax.db:parax_test_plans`，`source=eng-review` | 可选；按生产者的 `parax-test-plan.ts read <id>` 消费，与正式 Plan 分开选择 |
| Ship QA 清单 | `parax.db:parax_test_plans`，`source=ship` | 可选；同一 reader 读取准确来源的完整内容，不当工程清单或执行结果 |
| 设计材料 | 根 DESIGN.md、同一 Plan 的设计节点、选定图片或成品 | 只读适用内容；有批准图时按每屏最终采用行的路径、方向和约束使用 |
| 代码、配置和项目测试 | 当前仓库、工作树及对应运行环境 | 确定入口、启动方式、断言和修复；源码不充当运行结果 |
| 旧 QA 基线 | 本项目准确的 finalized run ID | Regression 使用；严格读取并核对，不按 mtime 代选 |
| 本轮运行 | `parax.db:parax_qa_runs` | 由 `parax-qa-run.ts` 创建、记录、注释、封存和读回；owner 为 `qa` |
| 本轮 QA 报告 | 运行目录内的 `report.md` 工作稿与同行 `report` 正文 | 初始化时按模板建立，观察及处置发生时更新；使用写入回执，编辑、恢复或展示缺少所需正文时才读原报告，finalize 校验并保存同一报告，后续使用 `report.body` |
| 执行与视觉证据 | 同一 run 的 `evidence/executions/<record-id>/`、`evidence/visual/` | 消费执行回执与实际证据；Browser、HTTP、项目命令和正式视觉结果分别记录 |
| QA Ledger | `parax.db:parax_reviews` | 封存并取得合法 currentness 后，`parax-review-log.ts write` 在事务中保存 `type:"qa"` 行并返回正式回执，供 Review 定位运行 |
| 待办、经验、初始化标记 | 根 TODOS.md；既有经验库；项目配置 `no_test_bootstrap`，恢复提示用 `parax-design.ts audit bootstrap-clear` | 各用既有接口，不建 QA 专用版本、索引或配置项 |

QA 执行项目测试时，由本轮 `parax-qa-run.ts record` 的 command 执行器保存实际命令、退出、断言和证据；Browser 结果单独记录。`parax.db:parax_test_evidence` 与 `logs/` 属 [Ship Test Run Records](ship-doc.md#test-run-records)：Ship 在自己的项目测试阶段用 `parax-evidence.ts run` 执行并登记，最终验证用 `check` 消费。QA 不读写这份账本；两种记录互不代替。

## Execution Flow

```text
入口 → 公共前言 → 基线分支 → Section index → Setup
  ├─ 已明确只报告 → 交 QA-only，沿用原目标和范围，不启动可写 QA
  ├─ 目标、预期或权限不清 → 只补缺少的决定；其余明确工作继续
  ├─ 宿主实际 Plan Mode 限制非 Plan 项目写入 → 保留已获准操作的输入、目标和原停点；先做可执行检查与状态目录记录，不挡退出，可写后续做
  ├─ 同轮已封存，仅余收尾 → 直达下方首个未完成的收尾步骤；stash 已恢复且只剩 Ledger 时不进入工作区改动选择
  ├─ 其余已有工作区改动 → 区分准确 open QA 的续做与首次／其他来源改动
  │    ├─ 明确续做已有 QA → 用已有准确运行、报告和原输入核对改动归属，缺所需内容才读
  │    │    ├─ 本轮获准修复尚未验证或提交完 → 保留工作区，续做未完成步骤，不提前提交或暂存
  │    │    └─ 归属不明 → 停恢复并确认；确认其他来源后按已有改动选择处理
  │    └─ 首次／其他来源改动 → 提交／暂存／取消；只执行用户选择
  │         └─ 选择暂存 → 说明被暂存内容不在本轮验证范围，记录准确 stash
  └─ 范围明确 → 选择检查模式和修复级别
       ├─ Full → 系统检查选定范围
       ├─ Quick → 核心冒烟，不删除明确要求或已绑定 CASE
       ├─ Diff-aware → 真实差异对应的入口及邻接影响；有页面但未定位时做 Quick，并按已有许可实际操作发现的控件；纯后端走真实命令／接口
       └─ Regression → 指定准确旧 finalized run → Full 检查当前范围；检查及处置完毕后比较，基线错误只停比较
  → Browser／测试准备
       ├─ 非页面范围 → 不启动 Browser，不造截图或网页评分
       ├─ 需要 Browser → status；不可用则停止 Browser 路径并说明限制
       ├─ 已有测试依据 → 沿用明确命令；命令不明才确认，当轮即可用；获准且可写才保存 CLAUDE.md Testing
       └─ 无测试基础 → 查询同项目 bootstrap-status，用户明确要求恢复提示时先执行 `parax-design.ts audit bootstrap-clear`，否则沿用已有拒绝，跳过初始化；未知运行时先确认
            → 研究与方案选择、搜索不可用时采用内置推荐；多运行时按选定顺序，未知运行时明确无需测试或选 Skip 都记录同一拒绝，未决定只停初始化
            → 获准且可写才按 Browser and Test Preparation 执行；真实测试通过后处理适用 CI、文档和提交；失败保留诊断及真实处置
  → 经验检索 → 准备阶段只读已有 TODO → 消费完整输入
       ├─ 经验查询真失败 → 报原错，保留其他已得经验，继续 QA
       ├─ 已有适用 TODO check 则沿用；missing 正常略过，读取错误只影响相关待办输入
       ├─ 恢复指定运行 → 先匹配原 run ID、qa owner 及 open 状态，沿用原 Plan 或 null
       ├─ 明确只按直接需求或指定非 Plan 来源运行 → 不发现 Plan，使用 null；已有主要 Plan 时补充材料仍受该 Plan 约束
       ├─ 工程或 Ship 测试清单 → 先用指定或本轮交付的 ID，两者皆无才用 list 发现候选；按 ID 用 read 核对来源和四节，唯一相关就采用，多项相关再问 → 真缺席继续，坏记录停依赖，不自动执行生产者
       ├─ Plan 尚需用户选择／测试清单有多个适用候选 → 按所属规则取得决定；未决定停选择依赖，不覆盖公共 Plan 选择
       ├─ 有准确 Plan → 沿用完整快照 → 独立 CASE／测试清单／每屏最终采用图及文字约束
       │    ├─ CASE 记录和引用都无 → NOT_PROVIDED，按已有要求检查
       │    ├─ CASE 记录存在 → 沿用或取得准确全文及链接、图片关联核对；报告未收尾也不忽略
       │    └─ CASE 错引／引用的记录缺失／不可读／结构或关联错误 → 停 CASE 依赖，不当缺席
       ├─ 可选材料真正缺席 → 按已有要求检查；只说明实际受影响的覆盖
       ├─ 只有候选／工作稿／所需正式结果尚未发布 → 不当正式交付，停所需依赖；已存 CASE 仍按存在分支读取
       ├─ 材料错指／损坏／冲突／必需预期未定 → 停相关依赖，交回所属方
       ├─ 图片缺失 → 不伪造视觉验证；不依赖图片的文字和行为仍可检查
       ├─ 选定成品／历史报告 → 严格读取源码或报告，仅作适用来源及线索，不当本轮运行证据
       ├─ 接口缺少必需结果 → 报缺口，只停依赖
       └─ 清单需改 → 工程来源交工程评审；Ship 来源交准确清单 ID 与冲突，另行明确请求完整 Ship 才进入其流程
  → Phase 1 Initialize：沿用本次已选运行及记录；首次使用 runtime 读 help；尚未选定时使用已有有效列表，没有才 list
       ├─ 多个可恢复候选且尚未选定 → 由用户选；已有准确选择直接沿用
       ├─ 新检查的输入变化或旧 run 已封存 → 新建；同轮仅余封存后的交接则沿用原结果
       ├─ owner、需求、Plan／CASE／Design、目标及版本、基线和范围匹配的 open run → 本轮获准修复改变 checkout，核对归属后继续
       ├─ 提交或工作树变化来历不明 → 先确认，未决定停恢复；确认不属本轮获准修复则新建，不重写初始身份
       ├─ 恢复 → 沿用准确 run、原报告和已得证据；缺后续所需内容才读，续做首个未完成步骤
       ├─ 新建 → init.runDir、init.run.runId；在同一目录建立八节报告
       │    └─ 确认初始化成功、尚未执行且首报未写成 → 只补同一路径的创建
       └─ 结果未明且续做需要 → 按公共方法核实原操作；已成功不重放，未明确只停依赖
  → Phase 2 Authenticate（需要时）
       ├─ 现有会话可达 → 继续
       └─ 登录／SSO／2FA／CAPTCHA 阻塞 → 用户接管和真实 resume
            └─ 未恢复 → 仅依赖该会话的步骤等待或记 UNVERIFIED，独立检查继续
  → Phase 3 Orient：实际落点、入口、框架和初始状态；页面范围采集初始截图和 viewport
  → Phase 4 Explore：按依赖顺序执行选定边界，实际检查的各页面均采集视觉检查所需截图
       ├─ Full → 按 Page Exploration Checklist 逐项实际操作，覆盖表单边界、导航、状态、响应式和获准认证状态
       ├─ Quick → 核心冒烟；明确要求及 CASE 仍实际检查
       ├─ 已识别的适用框架 → 按 Framework Checks 完整逐项检查；受阻项说明未验证原因
       ├─ 框架未识别／不适用 → 继续通用页面检查，说明专项覆盖范围
       ├─ 实际断言成立／不成立 → PASS／FAIL
       ├─ 环境、权限或工具使边界不可执行 → UNVERIFIED
       ├─ 边界确实不适用 → NOT_APPLICABLE，不代替未执行
       ├─ 产生实际截图 → 逐张 Read 展示，响应式全部处理；仅展示失败说明限制，保留实际比较结果
       ├─ 正式视觉比较适用 → 按准确 CASE 映射一次提交完整组，保留真实 0／2／3；缺必需映射不交子集
       ├─ 工具传输／启动错误 → 已知未执行且仍获准才有限重试，结果未明按实际依赖核实
       └─ 执行或注记保存未明 → 沿已有回执按需核实，保留已执行动作，不用 record 重发
  → Phase 5 Document：先保存初次观察、执行记录和证据，再确认问题是否可复现
       ├─ 安全且获准重复 → 同样条件下再复现一次，保存这次实际执行
       │    ├─ 再次出现 → 在同一报告写明复现步骤和两次证据，同一问题只计一次
       │    └─ 本次未出现 → 保留两次结果，说明尚未稳定复现，不抹去原 FAIL
       ├─ 缺少安全复测条件／许可不足／确认受阻 → 保留原结果和限制，不称已完成复现确认
       └─ 同一 report.md 正常写入用回执；保存未成或未明，只暂停依赖该记录的步骤
  → Phase 6 Wrap Up：汇总初测问题和适用的页面评分；已选旧基线留到本轮检查及处置完成后比较
       └─ 缺实际评分数据 → 保留观察、说明限制，机器状态仍依实际执行
  → Phase 7 Triage：按 critical → high → medium → low 排序，再按修复级别、授权及组件经验处置
       ├─ 无本次 open QA 的已复现必需 FAIL → 只报告实际结果，不改代码、测试或 Git
       ├─ 符合修复条件且 Fix now／Defer 未决定 → 取得决定；已有决定不重复问
       ├─ Defer／缺少源码修复条件／超出范围 → 保留失败和延期原因
       ├─ 要求本身错误 → 停相关修复，交回准确上游
       └─ Fix now → Phase 8 Fix Loop：获准问题按严重程度从高到低修复
            → 公共 repair：本问题批准修复的准确失败记录 supersede 生效 → RED → 最小修复 → GREEN、精确复测和邻接检查
            ├─ 修复有效 → 同一问题的实际证明、注释和提交，已有证明不重复生成
            ├─ 关联或证据不足 → 停依赖，不借同范围其他 PASS 或改指记录来封存
            ├─ 验证受阻 → 保留未验证，不标 fixed
            ├─ 引入回归 → 撤回本问题的获准修复并重测原失败和回归边界，不碰已有工作
            ├─ 自动化回归适用 → 逻辑用单元／集成；请求和表单用集成；JS 交互用组件测试
            ├─ 本轮新增的补充测试文件自身有错 → 修正一次并重跑该文件；仍失败就撤回该文件并延期补测，保留执行证据和延期原因。自动化回归不适用／探索超过两分钟／本轮未能完成 → 说明长期保护限制或延期，不跳过公共修复验证
            └─ 达到停止条件 → 暂停或结束修复，不把剩余问题算通过
  → Phase 9 Final QA：仅本轮有修复待验证时统一复验一次最终选定范围；最终发现回归按相同撤回规则处理。无代码变化沿用实际结果
  → Phase 10 Report：检查和处置结束后比较已选基线，记录可比评分下降警告；在同一报告汇总修复前后、回归和剩余问题，各严重程度及 verified/best-effort/reverted/deferred 数量，无发现记零
  → Phase 11 TODOs：按公共 review 模式核对已有处置，沿用 check 与成功回执，不重复已办项
       ├─ 待办可登记 → 按原决定 Add／Skip；旧项确由本轮完全修好才标 pending Ship
       └─ 该模式要求跳过延期登记 → 保留发现与诊断，不问 Add/Skip；写入未成或未明如实交接
  → 最终记录：补齐八节及 Final Status 首值，必需更新已保存 → 结束 checkout → 原目录 finalize
       ├─ 回执 runId 匹配、state=finalized 且 overall 与退出 0 PASS／2 FAIL／3 UNVERIFIED 一致 → 按实际结果交接
       └─ 明确写前被拒 → 保留诊断；封存结果未明且交付或重试需要 → read 准确 run
            ├─ 确认 finalized → 保持封存
            ├─ 确认 open → 按原恢复规则只补未完成步骤；已有 stash 按下方异常出口处理
            └─ 不可读／尚未确认 → 停依赖并说明结果未确认；已有 stash 按下方异常出口处理
       → 已确认封存 → 按原决定恢复尚未恢复的本轮 stash（如有）；恢复获准但宿主受限则保留待恢复，实际可写后从此步继续
            ├─ 恢复冲突 → 保留现场、准确 stash 和正式结果，不 reset 或 clean
            └─ 恢复完成／无需恢复 → 如实保留实际状态
            → check-current：在实际恢复或冲突后的状态检查，已有当前部署版本依据时通过 QA_TARGET_REVISION 传入；同次续做沿用仍适用的结果
                 ├─ 检查命令失败／没有合法结果 → 停 Ledger 依赖，不编造 current
                 ├─ current=false → 保留过期原因，不作为当前通过
                 └─ current=true → 只承诺实际校验范围
                 → 首次有合法结果才写 QA Ledger；同轮续做沿用已保存记录 → 经验 → 准确产物交接
                      ├─ Ledger 或经验保存失败 → 报原错并保留真实结果，独立交接继续
                      ├─ 修过代码 → 推荐 Review，不自授代码准入
                      └─ 没改代码 → 推荐下一适用步骤，不自动 Ship

各阶段实际页面交互 → 每次动作后立即读取 console，初测、复现确认和修复复测均适用
     ├─ 读取成功 → 保存本次新增错误及对应动作；页面未显示的 JS 错误仍纳入发现
     └─ 读取失败 → 保留诊断，按已有证据失败规则处理，不称没有错误

失败、中断、取消或输入变化 → 保留同一报告、执行证据、已成功工作和准确停点
     ├─ 失败／中断／取消且已创建 stash → 说明运行和工作树状态，按原决定处理准确 stash
     │    ├─ 原决定恢复且可安全执行 → 恢复；冲突时保留现场，不强行覆盖
     │    ├─ 用户明确保留现场 → 保留 stash，交接准确标识及未恢复事实
     │    └─ 决定不清／缺少安全恢复条件 → 先取得决定；未决定保留 stash 和现有工作
     ├─ 上游未完成／用户未决定 → 停止相关依赖，不自动重放写操作
     ├─ 上游已交付变化 → 使用准确交付，按实际变化重新核对；需要验证新输入才新建
     └─ 用户明确要求删除准确 open run → 既有 discard；finalized 不删除
```

## Entry, Scope and Safety

明确只报告时，直接沿用目标、范围和已有决定交 [QA-only](qa-only-doc.md)，不进入可写流程。仅在用户意图确实不清时补问。实际宿主处于 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#flow) 时，按该节的写入限制区分可执行的取证和 ParaX 状态目录写入，与受限的非 Plan 项目写入。已有批准的源码、测试、CI、项目说明、根 TODOS.md、工作树及 Git 操作仍受宿主限制；保留准确对象、输入、授权和原停点，说明待执行，先完成独立检查。待写项目不挡退出；实际恢复可写后从原步骤按原决定续做，不重问、不重放。QA 不执行规划评审的退出检查。

检查实际仓库、分支、工作树和目标。引用既有 `BASE_BRANCH_DETECT`，差异使用真实返回的基线；不写死 main，不把空 merge-base 或 Git 失败当成没有改动。不创建分支、worktree，不自动合并或推送。默认分支上也可以验证明确的应用、接口或命令。

同轮运行已封存且只余收尾时，直接按 [Finalization and Ledger](#finalization-and-ledger) 续做首个未完成步骤，不对刚恢复的 stash 再问提交或暂存。其余有工作区改动时，先区分本轮 open QA 的获准修复与首次或其他来源工作。明确继续已有 QA 时，按 [Inputs and Recovery](scripts/resolvers/gen-qa-methodology.md#inputs-and-recovery) 沿用当前记录、报告和已有输入，缺本次所需信息时才读。已确认属于本轮待验证或待提交的修复，保留现场，从原停点续做；归属不明先澄清，不提前提交或暂存。若只给运行 ID，从当前列表匹配准确 ID、qa owner 与 open 状态，再取该运行原有的 Plan 引用或 null；匹配失败停恢复。null 跳过 Plan 查找。

首次运行或确认其他来源的已有改动时，说明它们与本次验证的关系，提供提交现有工作、暂存后继续、取消的选择，只执行用户批准的动作。暂存意味着本轮不验证被藏起的改动；若用户要验证其中的改动，先重新确认选择。记录本轮自己创建的准确 stash，不使用“最新 stash”代替。取消保留现有工作；已经暂存后才取消、失败或中断时，按 Finalization 的异常出口处理，保留待恢复的 stash。

修复开始时仍确认目标文件没有用户或其他人的新改动。提交只包含本问题的明确文件，不使用 `git add .` 或 `git add -A`。本轮 stash 的恢复和 currentness 次序见 Finalization，不通过恢复后重写 run 身份来掩盖未经验证的改动。

运行目标可以是本地测试应用、用户指定的 URL、API、命令、服务或库入口。只发现当前项目的 local/test 目标；外部范围由用户明确指定。启动使用实际文档或配置中的命令和真实就绪信号，不猜端口归属，不为腾端口杀掉不明进程。

生产或不确定环境默认只做不改变状态的读取。表单提交、写 API、消息投递、迁移、付款、部署、删除或影响真实用户的动作，需要目标特定的明确许可。批准本地修复不自动授权这些操作；不做负载、DoS 或扩大目标范围的探测。未知目标版本如实保留，不以本地提交冒充远端部署版本。

### Inspection Modes

| Mode | Selection and behavior | Boundary |
|---|---|---|
| Full | 用户给出目标且未选其他模式时的默认；逐个检查所选范围的可达入口和关键流程 | 完整指本次真实范围，不扩成任意外部站点或全产品需求 |
| Quick | 用户明确快速检查时做核心冒烟；在首页和最多五个主要导航目标检查页面加载、console 错误和可见坏链 | 缩小额外探索，不跳过明确要求或已绑定 CASE；未执行部分不冒称覆盖 |
| Diff-aware | 用户明确要求按差异，或功能分支未给明确运行目标时自动进入；随后提供的目标用于同一检查范围 | 结合提交意图、完整 Plan、测试清单和邻接影响；有页面但未定位时做 Quick 检查，并在许可范围内操作发现的控件；纯后端不虚构页面 |
| Regression | 明确选定旧 finalized run；先按 Full 检查当前范围，待本轮检查与处置完成再比较 | 旧结果仅供比较；材料不可比或读取失败只停比较，不换基线或模式 |

修复级别为 Quick、Standard、Exhaustive：分别处理 critical/high、再含 medium、再含 low/cosmetic 的已复现问题，默认 Standard。检查模式和修复级别分别说明；同一请求使用 Quick 时说明它对检查深度和修复范围的实际影响。用户限定范围优先，不因级别较高扩大权限。超出级别或缺少源码修复条件的发现仍进报告。

### Browser and Test Preparation

存在页面范围时，用既有 `parax-browser.ts status` 核对 `available` 和真实原因。不可用就停止 Browser 路径，不在 QA 内另装 Browser、不临时换另一套 Playwright，也不判产品 FAIL；提示既有 setup。非 Browser 边界不因此全部失效。QA 的混合范围和 UNVERIFIED 按公共 QA 方法分别处理。

复用既有 Profile、daemon、操作和截图能力。实际已有用户会话就使用它，不重复索取登录、导出 Cookie 或改写用户浏览器设置；连接状态以实际会话为准。认证信息不进入 Plan、CASE、命令参数、QA 输入 JSON、报告、截图或永久证据。登录、SSO、2FA、CAPTCHA 受阻时使用既有 handoff/resume，不读取认证文件，不轮询代替用户确认。明确获准的 Cookie 导入仍服从既有目标及凭证边界，不增加认证路径。

测试准备采用 [Browser and Test Preparation](design-review-doc.md#browser-and-test-preparation) 的检测顺序、内置方案、初始化、验证、CI、文档和独立提交。QA 沿用本项目已知命令；已有测试且命令不明时才确认，确认后当轮使用，仅在获准且可写时记入项目 CLAUDE.md 的 `## Testing`。邻近项目测试用于理解回归证明的习惯，不充当执行结果。

确实没有测试基础时，`parax-design.ts audit bootstrap-status` 查询项目配置 `no_test_bootstrap`；已拒绝就跳过初始化。用户要恢复提示时运行 `parax-design.ts audit bootstrap-clear`，只清除该标记。未知运行时明确答复本项目无需测试，或选 Skip，都用同一 `audit bootstrap-decline`；尚未决定保留停点，不跳过其他获准 QA。初始化只在单独批准的范围和宿主允许下执行；失败保留实际测试、诊断和已采取的撤回措施，不计作产品修复或测试通过。

Browser 与测试准备完成后执行 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)；正常无结果略过，实际错误保留原诊断及此前成功结果。随后按下文只读检查 TODO，再选择本轮输入。

## Consume the Inputs

### Plan and Partial Upstream Work

用户明确只按直接需求或指定非 Plan 来源（如准确 Ship 清单）运行时，沿 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) 的独立出口，不另发现 Plan，planPath=null。已采用的主 Plan 继续约束补充材料，明确更换来源时才改用新输入。恢复时先匹配指定 open run，再复用其 Plan 或 null。仅新运行使用 standalone 模式，复用准确 PLAN_FILE 和仍适用的完整快照；只有选定引用尚无快照才严格读取。可选材料读错报原错，只停依赖必需材料的步骤。

正式快照沿 [Formal Plan](plan-doc.md#formal-plan)。完整需求、范围、验收、非目标、约束和适用评审内容共同决定检查。`implementationTasks` 和已交付的阶段任务批次 ID 只作定位线索；不逐批扫描任务记录或用其取代完整需求。failureModes 与 engFailureModes 分别提供需求与工程失败模式；上游可选结果缺席不触发补跑。

| Upstream state | QA action | Prohibited conclusion |
|---|---|---|
| 无 Plan，直接请求明确 | 按直接需求、目标和实际入口运行 | 不补造 Plan、正式 CASE、工程通过或 Plan 覆盖 |
| 只有正式 Plan | 使用完整快照设计检查 | 不强制先做全部规划评审 |
| 只做了部分评审 | 使用已发布且适用的节点和真实结果 | 不把缺失算通过，不按评审时间顺序另设门禁 |
| 工程存在未决或旧结论 | 看内容是否影响预期、环境或修复安全，受影响部分先澄清 | 不把 Implement 的生产写入准入复制成所有 QA 的准入 |
| 只有候选、工作稿或恢复点 | 使用已发布结果；所需正式结果未交付就停依赖 | 不把文件存在当最终批准，不代替上游发布 |
| 可选复核未做或不可用 | 按所属合同说明限制，继续仍成立的检查 | 不伪造外部意见，不自动判整条链失败 |
| 必需预期尚未决定 | 指明缺少的决定，等待或交回上游 | 不从错误实现倒推期望 |
| Plan 选择或读取未取得可用输入 | 消费 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的继续、停止依赖步骤或等待结果 | 保留真实诊断，仅用成功快照绑定 Plan |

没有 Review、Implement、CASE、设计或测试清单不一律阻止 QA。能否执行取决于当前要求、入口和权限；需要却没有得到的证据保留为未验证，报告本次明确要求的覆盖缺口。

准备阶段沿 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 的 read 模式消费本项目仍适用的 check 结果，尚无结果才查；相关 open 项进入检查，completed 用作历史。正常 missing 不影响 QA，真实错误保留原诊断，不直接读文件或用部分输出替代；这里不提前写待办。

### Independent CASE

依照 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)，`readPlanCase` 按当前项目和正式 Plan 的 `plan_key` 从单库 `parax_cases` 读取关联正文。核对 Plan 报告中 Plan Case Review 行的链接是否指向 `parax-case://<slug>/<plan_key>`。沿用本轮该引用仍适用的完整正文及已完成的核对，缺少时读全；结构校验用 `parax-case-validate.ts "$PLAN_FILE"`，图片关联用完整批准图集合。

记录与引用都无才是真正缺席。已有记录就完整读取，报告未收尾也要使用现有正文；错指、目标丢失、不可读或结构错误均按错误处理。使用 Case 合同已有接口和检查，不在 QA 新建 parser 或备用字段。

结构与视觉关联分别核对；`checkCaseVisualTargets(caseBody, approvedPaths)` 使用同一正式 Plan 的全部 `approvedMockups[].path` 原键，不筛选或替换成解析后的路径。

有正式 CASE 时，完整场景和每个 Then 映射实际执行及断言，名称、计数或测试文件存在不算覆盖。实现方式限制仍归代码 Review，不虚构运行断言。没有正式 CASE 就从完整 Plan 或直接需求验证，记录 NOT_PROVIDED，不强制先做 Case，不声明正式 CASE 覆盖。无 Plan 时用户给出的行为描述或用例可以作为直接需求理解，不伪造 Plan 关联或 VALID 的正式 CASE 身份。

### Test Plan Context

测试清单回答到哪里、检查什么、应观察到什么，不代替 Plan、CASE、测试代码或执行结果。工程来源引用 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact)，Ship 来源引用 [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)。两种来源共用同一正式 reader 和四节结构，不在 QA 再定义 schema；reader 校验来源、分支、仓库、生成日期与正文一致，保留清单 ID 和来源。

显式选定的 ID 优先，其次用本轮工程评审、Autoplan 或 Ship 已交付的 `path` 主键；已有同一清单仍适用的完整 reader 结果就沿用。只有没有指定或携带来源时才用 `parax-test-plan.ts list` 发现本项目两类候选，用同一 reader 结合仓库、入口、预期和当前任务判断。唯一相关才采用；多个相关由用户选择。某个可选候选读错就报原错并继续其余候选，选定的必需清单读错只停依赖项。

结合完整 Plan 消费 Affected Pages/Routes、Key Interactions to Verify、Edge Cases、Critical Paths。API、CLI、后台任务和库使用真实入口，不虚构点击和页面。旧内容与当前要求不符时指出具体条目，不让旧清单覆盖新需求。

未做工程评审或 Ship、真正没有清单或无相关候选时，按已有 Plan、CASE、请求和真实差异检查，QA 不代写测试清单。Ship 交付清单只是后续检查输入，不自动触发 QA，也不因为有清单就强制先执行 Ship。明确选用的清单损坏，或 reader 未提供合同接口时，停依赖该输入的检查，不说成没有清单。

### Design and Implementation Evidence

适用时引用 `DESIGN_SYSTEM_POLICY:consumer`，经 system check 使用完整根 DESIGN.md 和同一次 Plan 快照中的设计文字。根文件正常缺失可继续，格式错误停相关依赖。QA 不创建、导出或更新根系统，不把 Plan 提案自动写成根文件。

按 [Upstream Consumption](plan-case-review-doc.md#upstream-consumption)，用所选 Plan 的项目代号调用 `mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))`，一次按原行顺序解析全部图片。每屏取 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 最终采用行，按该行下标打开返回路径对应的 PNG，结合 Direction 和 Notes 中仍适用的实施约束检查。同屏其他已批准组、候选图和目录后来选中的图都不替换该行；只有当前检查需要额外的批准信息时才用 approval read。缺图时该项视觉未验证，其他文字和行为照常检查。

HTML 成品只有用户指定或明确选择后，才用 finalized read 消费实际源码和严格元数据。它用于理解预期或启动对应成品，实际页面需另行验证；不自动找最新原型，不覆盖设计原件。

已有 Design Review、Review、Implement 的发现和验证说明只作线索。选用正式设计审查报告时走其严格 reader；不重复写它的报告、分数或索引。历史 PASS、设计评分和实施完成仅供选择当前检查。

正式 visual 在复现对应 CASE 状态后按 [Execution Evidence](scripts/resolvers/gen-qa-methodology.md#execution-evidence) 使用原键对应的本地 `sourcePath`、viewport 和本轮截图，一次提交全部必需批准映射。缺必需映射保留证据并按整组未验证处理，不提交子集；无正式 CASE 或无此类映射略过比较，正常页面检查继续。

## Initialize and Execute

首次使用 QA runtime 时读 help 一次。使用既有命令提供的字段、回执和运行目录，不直接写库；操作真失败报原错，只停依赖该结果的步骤。

冻结本次选定范围、断言、依赖、目标、版本、基线和许可；按 [Inputs and Recovery](scripts/resolvers/gen-qa-methodology.md#inputs-and-recovery) 沿用已选 owner=qa 的 open run 与当前执行记录，未选时用仍适用的有效列表，没有才 list。列表或所需读取失败保留诊断，只停依赖，不作无候选；成功且无匹配项才 init；用 `init.runDir`、`init.run.runId` 在同一目录建立报告。创建结果不明且续做、交付或重试需要时才依原依据核实。确认未创建才重试 init。工作输入放仓库外私有位置。

同轮恢复先定位准确运行、报告和已有证据；缺当前所需内容时才读。按 [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) 从首个未完成的检查、处置、封存或下游消费继续；变化确属本轮获准修复时继续原 open run，record 合并执行前后的 dirty，finalize 将结束提交写入 source.commit 并保留累计 dirty。输入或其他代码变化需验证当前状态时另开运行；归属未明先澄清，成功操作不重放。

运行目录使用绝对状态根，命令工作目录按 Git 仓根核对。执行前遇已登记的 ID 就返回冲突，按 ID 读取原结果；有意复测使用新 ID。断言先比对原始输出，再将脱敏文字写入记录、附件和回执。HTTP 只读方法为 GET、HEAD、OPTIONS，其他方法走目标写入授权。普通记录均为终态；仅 qa 可登记修复、回归、TODO、提交、fixed 问题和 supersede。复测须在对应失败后执行并登记。

Phase 2 使用真实认证结果；Phase 3 核对最终落点、页面或服务状态、框架、导航及主流程。页面范围同时采集初始页面截图并记录 viewport，沿本轮证据保存和逐张展示规则处理。分别核实业务页面可达和服务就绪信号。

| Executor | Use | Evidence boundary |
|---|---|---|
| command | 服务、worker、CLI、库、迁移、构建、启动、项目测试 | argv、仓库内 cwd、真实退出和明确输出断言，不用 shell 字符串冒充 argv |
| http | 请求契约、状态码、响应体、响应头 | 写请求受授权限制，不隐去认证或重定向，没有响应不判产品 FAIL |
| browser | 页面、交互、导航、状态、键盘和可见行为 | 真实页面、snapshot、截图、console/network 和断言；业务结果以断言为准 |
| visual | 准确批准目标和已复现状态的截图比较 | 完整映射及比较产物；0 PASS、2 FAIL、3 UNVERIFIED，模型不改判 |

Full 页面探索按 [Page Exploration Checklist](#page-exploration-checklist) 逐项实际执行；Quick 按 [Inspection Modes](#inspection-modes) 检查首页及主要导航的加载、console 和可见坏链；从 Diff-aware 回落时还要在许可范围内实际操作发现的控件。明确需求和 CASE 仍实际检查。为实际检查的各页面采集能支持本页视觉检查的截图，即使没有发现问题或未做正式 visual 比较也留存；图片按本轮固定证据路径保存，记录真实 viewport，并逐张查看展示。按核心流程分配深度；SPA 用实际交互元素补足 links，检查客户端路由与前进后退。框架专项按 [Framework Checks](#framework-checks) 逐项执行。

所有阶段的实际页面交互后，立即通过既有 Browser console 能力检查本次新增错误，并保留对应动作和真实证据；初测、复现确认和修复复测都按此执行。页面未显示的 JavaScript 错误仍纳入发现，每次操作都要及时检查。读取失败时保留诊断并按已有证据失败规则处理，不声称没有错误。

实际截图逐张查看并展示，响应式图片全部处理；仅展示失败说明限制，保留已得证据和实际比较结果。交互检查（包括 Diff-aware、复现和修复复测）用操作前后的真实页面快照、差异及截图核对状态断言；普通快照漏掉实际可点击控件时，用现有 Browser 的交互元素信息定位。静态问题用能说明问题的图，记录实际 viewport。非页面使用真实输入、输出或可观察状态，混合范围分别留证，性能只验证获准预算。

按依赖顺序执行。浏览器、项目测试分别报告：实际运行且断言成立为 PASS；实际运行而断言不成立为 FAIL，保留命令、真实退出或失败动作及证据；适用但未启动、认证未完成、权限不足或无可用边界，保存原因为 UNVERIFIED；真正不适用才用 NOT_APPLICABLE。上游受阻只影响依赖项。

`record` 会实际执行；退出 0 表示已保存，从该执行回执取 status、assertions、evidence 和原因。回执或保存未明确时依 [Execution Evidence](scripts/resolvers/gen-qa-methodology.md#execution-evidence) 和 [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) 处理，不重发已经执行的动作。工具重试仅按 [Reproduction and Retries](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries)；业务 FAIL 和预期 RED 原样保留。

初次观察和执行证据立即保存；在把问题写成已确认可复现的发现前，先核对权限和副作用，在安全且获准的同样条件下再复现一次。确认针对失败行为，不自动重放流程中已经成功的写操作；付款、消息、删除或状态重置等动作仍需适用的明确许可。再次出现时写明两次实际结果、复现步骤和证据；本次未出现时保留两次结果，说明尚未稳定复现；缺少安全复测条件、权限不足或确认受阻时说明未完成确认。确认一次后保留实际结果。各次执行仍用既有记录保存，与同一问题对应，问题数量不重复累计；原 FAIL、证据及必需性不因确认结果被删除、改成不适用或非必需，复现文字也不改变机器状态。

报告按 [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) 在同一 `report.md` 即时记录初次观察、证据、复现结果或限制，随后更新该问题的决定、复测、提交和延期。写入成功用已有回执；编辑、恢复或展示缺少所需正文时才读。初次保存未成功或仍未明时先暂停该问题的复现与处置，继续独立检查；必需记录或报告更新尚未保存时不封存。

Browser 使用执行回执指向的 `result.json`，断言还需额外日志时才在本次执行证据目录保留相关的有界脱敏片段。已确认初始化成功、尚未检查且首报还没开始写或写入失败未保存时，在原目录补建；已有报告缺失、损坏或读错时保留诊断，不当空报告覆盖。取消保留运行与证据；用户明确要求删除且已确认 open 的准确运行才 discard。

### Page Exploration Checklist

| Inspection | Required action |
|---|---|
| Visual | 用本页截图检查布局、重叠、裁切、图片、对齐、间距及适用主题表现 |
| Controls | 在选定范围内操作真实控件；普通列表漏掉可点击元素时用现有页面检查能力补查，用动作前后实际状态核对断言 |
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

已识别的适用框架按所选范围逐项检查；未识别或不适用时继续通用页面检查，并说明专项覆盖范围。适用项未能执行时保留未验证原因。布局偏移和持续使用异常只报告实际观察，定量性能结论仍受获准的确定性预算约束。

## Triage and Repair

初测后区分实际 FAIL、未验证和不适用。每个问题连接记录、预期、实际结果、影响和证据，并说明实际复现情况；未稳定复现或未完成确认不称已确认可复现。源码只帮助解释失败，FAIL 取自真实执行。

保留 functional、contract、data-integrity、security、reliability、accessibility、visual、performance、environment 分类。页面的内容、UX、链接和 console 问题进入对应发现和报告维度，不为此扩展运行 JSON。严重程度在报告语义中使用 critical/high/medium/low，不增加机器终态。四级定义见 [Issue Taxonomy](../skills/qa/references/issue-taxonomy.md#severity)。分级依据实际影响，不根据计划里写的优先级自动判定。

先按 critical → high → medium → low 排序，在符合修复条件且已获准开始的项中优先处理严重者。第三方、基础设施、范围外或不适合改源码修复的发现只报告原因；修复前按组件查询适用经验。

只有 owner=qa、open、有证据且已确认复现的必需 FAIL 才进入 [Repair](scripts/resolvers/gen-qa-methodology.md#repair)。非必需、未稳定复现或确认受阻的失败保留原 FAIL 和证据，不授权改源码。沿用或取得 Fix now/Defer 决定；Fix now 按公共规则确认本问题准确失败的 supersede 已生效，才进 RED、最小修复、GREEN、精确复测和邻接检查。Defer 保留 FAIL。首次与确认执行分别留证；按同一问题关联，其他 PASS 不代替本问题复测。

按 [Checklists](checklists-doc.md) 选取修改范围的写时检查。修复不修改既有测试或 CI；补充回归测试时只新建本问题的文件。问题提交格式、提交归属和已有改动均按 [Repair](scripts/resolvers/gen-qa-methodology.md#repair) 执行，只含本问题的修复和证明，保留其他暂存内容。

回归证明沿项目现有习惯：先读邻近测试，追真实触发路径，断言预期行为而非存在性。已有有效证明就不重复生成；需要新增测试时使用不覆盖现有文件的项目命名，按已有编号递增命名 regression 文件，并以明确测试命令运行该文件。逻辑错误、console 异常采用单元或集成测试；表单、API 和数据流采用请求/响应集成测试；有 JS 行为的视觉交互采用组件测试；纯 CSS 由实际页面复测覆盖。外部依赖在这种回归单测中隔离，不把替身测试说成真实外部 E2E。测试注释只说明测试作用，不写发现日期、修复历史或调查流水账。

未验证修复、纯 CSS、无框架且已拒绝初始化时，不强造自动化回归；已有可执行验收仍按公共 repair 验证，缺少长期自动化保护如实说明。如果是本轮新增的补充测试文件自身有错，修正一次并重跑该文件；仍失败就撤回该新增文件，延期补测，保留执行证据、诊断及延期原因。其他在本轮范围内未能完成的补测也如实延期，不降低断言后报绿。自动化回归测试的实现探索超过两分钟时，停止该测试的继续探索并说明延期；测试执行超时另计，仍须完成公共 repair 要求的 RED/GREEN、精确复测或真实证据。实际修复及证明仍使用公共 repair 的问题所属提交，不另建独立测试提交。 自动化回归延期或跳过时，在现有 Fixes and Regression 中说明相关问题、已知触发条件、动作、预期和原因，不称测试已生成或通过。

本问题实际精确复测成立才称已验证。改过代码但受阻时保留实际改动、原 FAIL 证据及 UNVERIFIED，issue 不标 fixed。修复引入回归按 [Repair](scripts/resolvers/gen-qa-methodology.md#repair) 撤回本问题获准变更，重测原失败和发现回归的检查，将两次实际结果与延期写入原 run。

每五个修复或每次撤回后，从本轮实际事件评估停止条件：起点 0%，每次撤回加 15%，单次修复超过三个文件加 5%，第十五个以后每个修复加 1%，剩余全为低优先级加 10%，触及无关文件加 20%。测试提交不计修复次数，同一事件不重复累计。超过 20% 停下说明并取得继续决定；最多五十个修复，达到上限停止。该评估只用于决定是否继续修复；无关修改不会因计分而获准。未取得决定则保持暂停，不把剩余问题算通过。

## Planning Problems and Return

| Problem | Owner | QA action |
|---|---|---|
| 无 Plan 且直接需求不足 | 用户或 Plan | 说明缺少预期，停相关断言和修复，不强制所有直接 QA 改为规划 |
| Plan 需求、范围或验收错误 | Plan Review 或 Plan | 不改代码迁就未确认需求，不自行修改 Plan |
| 工程约束或工程来源测试清单不适用 | Plan Eng Review | 交准确清单、入口、预期和冲突条目，由工程生产者处理 |
| Ship 来源测试清单不适用 | Ship | 交准确清单和冲突，本轮QA停相关依赖；用户另行明确请求完整Ship后才运行 |
| Plan 正确但 CASE 错或缺行为 | Plan Case Review；Case Review 按自身授权 | 由生产者改独立 CASE，不改 Given/When/Then 来过测试 |
| 批准设计需要改变 | 对应设计入口 | 保留准确来源和差异，不改批准或覆盖图片 |
| 公共 reader 或规则缺少合同要求的能力 | 公共能力或产物生产者 | 报缺口并停依赖，不解封、不造兼容层 |

只有用户明确选择现在运行对应上游时才调用，携带准确输入、问题、证据和停点。表中的Ship分支先交接准确清单与冲突；只有用户另行明确请求完整Ship、确认实际发布范围和权限后才进入其完整流程，返回时消费实际交付的新清单的 `path` 主键。其余上游按表中所属职责运行。对方自己完成确认、发布及严格回读；重复公共前言按已有会话规则处理，保留业务确认和正式交付。取消、失败或所需结果未交付时保留原缺口。

返回后按实际交付核对：评审修订原 Plan 就按原引用重读，Plan 发布了新记录就使用返回的正式引用，不按 Supersedes 或时间代选。重新核对 CASE、测试清单、设计和完整范围。无 Plan 且没有新 Plan 交付时继续按直接需求，不因恢复强制补规划。

需求、Plan、独立 CASE、Design、目标或选定范围变化时，保留旧报告和记录，新建匹配本次输入的运行，不复制旧 PASS。仅本轮获准修复及对应提交改变代码时，按 Initialize and Execute 核对已有记录后继续准确 open run，不因正常修复另开运行，也不改写初始身份。尚未确认的工作区变化先澄清，确认不属本轮获准修复则新建；成功外部写操作不自动重放，已经取消的要求不继续验证为当前范围。

## Final QA, Report and TODOs

Phase 9 有本轮修复待验证时，在原授权内统一执行一次最终选定范围，不重放已生效的前置写操作；最终发现回归同样撤回并重测原问题和回归边界。未改代码或全部延期且代码不变时沿用初测结果。逐项核对需求及每个 CASE 的实际断言。

Phase 6 初测汇总分别列出 critical/high/medium/low 问题数量和总数。Phase 10 按实际发现与处置更新这些数量，并分别汇总 verified/best-effort/reverted 修复数量及 deferred 问题数量；没有发现时如实记零，不把 best-effort 或 reverted 算成已验证修复。这些数量写入现有报告章节，不增加运行字段或机器状态。

页面范围在 Findings 按分类保存初测和最终检查实际可算的分项分数，给出适用的初测、最终健康评分、至多三项最高严重程度问题、console 汇总和修复前后证据；本次修复前后或已选旧基线的可比评分变差时，在 Fixes and Regression 明确警告并列出前后分数。没有真实问题就报告没有，不为凑数量创造发现。评分只描述实际检查的页面，不换算 PASS、不放过必需 FAIL，不给纯后端造网页分数。

页面评分分类和执行 taxonomy 分开：Console 权重 15%，Links 10%，Visual 10%，Functional 20%，UX 15%，Performance 10%，Content 5%，Accessibility 15%；总分为各分类分数乘权重后相加，不新设通过阈值。Links 从 100 起，每个坏链接减 15，最低 0。其余六类从 100 起，按实际分类问题扣 critical 25、high 15、medium 8、low 3，最低 0，不反推分数制造问题。

Console 无错误为 100 分，1 至 3 条为 70 分，4 至 10 条为 40 分，11 条及以上为 10 分，直接按实际错误数计分，不提问。其他分类观察不足时说明限制，不默认满分或重新分配权重。页面评分不改变实际执行结果。

检查和处置完成后，Regression 再用准确旧 finalized run 和所需报告比较同要求、可比边界的已修、新增、仍在及未验证问题，记录评分变化。复用已取得结果；选定基线读错或不可比保留原错和当前检查，不换基线、不重演历史失败。

### Fixed Report

初始化时使用同一固定模板建立 `# QA Report` 和以下八个二级章节。报告内容随检查和处置更新到对应正文、表格或三级标题；open 阶段只写已知事实和未完成事项，最终状态按实际封存结果填写。`report.md` 供编辑和恢复使用，正式报告取自已封存行。

| Fixed section | Required content |
|---|---|
| Run Identity | 实际 run、owner、源提交、已知目标版本、Plan/CASE/Design、旧基线；未知如实说明 |
| Requested Behavior and Scope | 需求依据、实际来源、目标、模式、级别、所选边界、许可及未覆盖范围；页面适用时含实际框架、耗时、页面和截图数量 |
| Scenario Coverage | 有 CASE 时逐场景每个 Then 的真实映射；无正式 CASE 为 NOT_PROVIDED，仍说明需求覆盖 |
| Executions | 分别列出 Browser、项目测试及其他选定边界的 required、实际断言、退出、证据与原状态；适用但未跑的记原因，不用一种通过覆盖另一种 |
| Findings | 分类、严重程度、预期/实际、影响、复现确认结果或限制、证据；critical/high/medium/low 各级问题数量及总数、主要问题及适用页面的 console 汇总、初测与最终检查实际可算的分项分数 |
| Fixes and Regression | 问题、文件、RED/GREEN、复测、实际提交和前后证据；verified/best-effort/reverted/deferred 的真实说明及 verified/best-effort/reverted 修复数量汇总、自动化回归限制及延期或跳过时的触发条件/动作/预期/原因、旧基线比较 |
| Deferred Work | deferred 问题数量、延期原因、真实 TODO ID、Add/Skip 或尚未完成处置；没加就说明没加 |
| Final Status | open 阶段说明停点、未完成事项和当前结果，不宣告整轮通过；封存前按必需终态准备首个正文值，封存后与回执核对： PASS/FAIL/UNVERIFIED，随后解释剩余问题、限制和适用页面分数变化，给可供 PR 使用的一句真实摘要但不创建 PR |

`read/list` 只读，缺库时不建库。`parax_qa_runs.id` 取 runId，初始化必填 `commit_sha` 和 `source_dirty`，`details_json` 保存脱敏目标、执行和处置等结构化明细。`report` 初始为 `NULL`。工作稿为非空、无 NUL 的 UTF-8 常规文件，接受 LF、CRLF 和末尾空行或无末尾换行。封存事务同时写入报告正文、最终来源、结果和时间；重复封存核对原正文。视觉比较取同行 `visual_comparison_json`，截图与 `result.json` 留在 `projects/<slug>/qa-runs/<uuid>/evidence/`。

固定结构和机器终态由 TS 校验，模型负责正文语义。open 报告记录实际进度；封存时八节齐全，Final Status 与真实终态一致。展示实际结果和证据，不用路径代替正文。

Phase 10 补齐原报告；Phase 11 使用 [TODO Policy](scripts/resolvers/gen-todos-policy.md#branches) 的 review 模式核对处置，沿用准备阶段仍适用的 check 和成功回执。本轮完全修好的准确旧项才 annotate-fixed 标 pending Ship；Fix now 不新增 TODO。允许登记的延期项沿用 Add/Skip 决定，缺决定才问；公共模式要求跳过延期登记时，保留发现、原错和已有决定，不再问 Add/Skip。只用既有 check/add/annotate-fixed，不 complete 或直接读写根文件。

公共 repair 已完成的 TODO 动作以实际回执为准，收尾沿用结果。真实 ID、明确 Skip 或待写原样记入原报告；有未完成的必需处置只停依赖封存，不影响独立交接或退出。符合条件时 finalize 校验并封存同一路径的报告与运行；封存后不再修改。

### Finalization and Ledger

封存按 [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle)：每个选定 scope 有终态、整轮至少一条必需终态；按必需终态 FAIL 优先、其次 UNVERIFIED、其余 PASS，将首值写入同一报告的 Final Status，必需更新已保存才用 `QA_RUN_DIR` 和 `QA_REPORT="$QA_RUN_DIR/report.md"` 调用 finalize，捕捉结束 checkout。仅消费本次准确 runId、state=finalized 且 overall 对应 0/PASS、2/FAIL、3/UNVERIFIED 的回执。写前被拒保留诊断；结果未明且后续需用时才 read 准确 run，确认 finalized 就续做尚缺消费，确认 open 才补未完成步骤，仍未明只停依赖项。

如果准备阶段创建了 stash，正常收尾先在实际验证的 checkout 上完成 finalize，再按原决定、宿主可写时恢复准确 stash，然后 check-current；原决定恢复但受限时明确标待恢复，不宣称已处于恢复后的状态，实际可写再从该步继续。恢复冲突保留现场、准确 stash 和已完成结果，不 reset、clean 或覆盖；check-current 读取实际恢复或冲突后的状态，保留 run.source 中实际验证的状态。恢复改变工作树时，如实向下游交付 current=false 及所验证的原状态。

stash 后失败、中断或取消时保留准确停点、已有结果及工作树，按原决定处置该 stash。明确保留就交接准确标识；原决定不清或现场阻止恢复时，先取得必要决定，未决定时保留现场。恢复冲突不强行覆盖。运行状态取实际回执；同轮恢复需要且状态未明时按准确目录核实。

对准确 run 执行 `check-current`。初始化时，明确的相对文件目标按仓库根目录解析并记录绝对路径。带空格的相对目标在初始化时按实际文件区分路径和命令标签。检查时用已记录的路径核对 Git 跟踪状态；仓外文件缺少当前目标版本时记 `current=false`，移走文件后仍沿用该判定。有当前目标版本依据时，通过 `QA_TARGET_REVISION` 传入该版本。新取得的版本依据未纳入上次检查时，用它重新检查，消费真实退出和 JSON。0/current=true、3/current=false 是可消费结果，真实错误或无合法输出只停 Ledger 依赖。沿用仍适用的结果，恢复 stash 或输入、代码有变时按实际状态检查；说明 Plan、独立 CASE、设计、checkout、目标及证据的实际覆盖，未知远端版本保持未知。

current=false 保留原因，不作为当前通过；代码或输入改变后重新核对。补充输入是否仍适用还要核对内容，不新增身份字段。调用成功和本次实际状态分别保留，如实登记返回值。

通过现有 `parax-review-log.ts write` 写真实 type=qa 行：owner=qa，run_id 来自本轮命令，qa_result 为实际终态，status 按 PASS→clean、FAIL→issues、UNVERIFIED→unverified 映射；unverified 从必需且仍为终态的 UNVERIFIED 记录计算，current 用实际结果。有 Plan 只给准确 basename，没有 Plan 省略整个 plan 字段，不写 plan:none。时间和提交由 writer 取得，不让模型编写正式评审记录。

writer 在事务提交成功后返回正式回执 `ledgerPath` 和 `records`，QA 直接用回执核对单库路径、准确 `run_id` 与实际业务字段。保存未明且后续需要时，依 [Review Log](scripts/resolvers/gen-parax-review-log.md#flow) 在原分支用 `parax-review-log.ts read --branch` 核对本次运行、原提交、Plan（如有）及完整字段；保留原错和正式产物，只补确认未完成的消费。经验保存错误按 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) 报错，跳过该条并继续交接。

## Handoff

受管模式遵循[编排合同](orchestration-doc.md)。`standard` 完成本步即停；`guided` 由父控核实本轮封存结论和未结问题，改码后交回 Review，验证通过且无需复审才接 Ship。[自动模式](orchestration-doc.md#m4-automatic-modes)下，`auto` 和 `autopilot` 中 QA 改码回 Review 计入全批 `cross_stage_rework` 的两轮上限，达到上限后父控将 QA 限为只读验证。

交付准确 run ID、目录、正式报告、目标、源提交和已知目标版本、实际输入来源、覆盖、问题、修复、提交、TODO 和未验证项。执行失败是执行结果，保存失败是未完成步骤，分别说明。本轮有 stash 时，交接准确标识、是否恢复及冲突或保留原因，不把尚未恢复说成已经恢复。

改过代码就推荐 [Review](review-doc.md#qa) 检查实际改动；Review 在附加时定位选定 run 并检查当前性，QA 结果仅辅助代码评审。QA 不生成规划 Dashboard，不改 Plan 的 Review Report。没改代码且下一步为发布时可推荐 Ship，不自动启动。

Ship 自己发起 owner=ship 的有界验证，不把本轮 owner=qa 改名复用。QA-only 仍是只报告入口，不因共用执行器继承修复、bootstrap、TODO 或提交权限。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 明确只报告／意图未明 | 已明确直接交 QA-only，意图未明才问 | 沿用原目标和范围，不进入可写 QA | 不重复选入口，不写源码、测试、TODO 或 Git |
| 宿主实际 Plan Mode／目标或权限未定 | 保留准确输入、决定和停点，仅暂停受限步骤 | 可做的检查及状态目录记录继续；已获准项目写入待实际可写从原步骤续做 | 待写与已写分开，不挡退出，也不补执行规划退出检查 |
| 已有改动／续做未完成修复 | 先核对准确 open QA 与改动归属；本轮获准修复保留工作区续做 | 复用既有 help/list/read、报告和原输入；归属不明停恢复；首次或其他来源才进入提交／暂存／取消 | 不强制提前提交或藏起待验证修复，不覆盖现有工作；后续复用准确运行与 Plan 来源 |
| 暂存与恢复 | 使用准确本轮 stash | 正常收尾在所验证 checkout 封存后恢复，再按实际恢复或冲突后的状态查 current | 冲突保留；不改 source 伪造当前性 |
| 暂存后失败／中断／取消 | 不遗漏 stash，不以封存成功为处置前提 | 说明停点及现有工作，按原决定恢复；明确保留则交接准确标识，决定不清或缺少安全恢复条件则先确认 | 未决定保留 stash 和现有工作，冲突不强行覆盖，不伪造正式结果或已恢复事实 |
| Full／Quick／Diff-aware | 明确真实范围与默认条件 | 有目标默认 Full；功能分支无目标或明确要求则 Diff-aware；有页面但差异未定位时做 Quick，并按已有许可实际操作发现的控件；纯后端用真实边界 | 不静默省略已定要求或正式 CASE |
| Regression | 准确旧结果只作比较 | 先严格选择，按 Full 执行当前范围，再比较真实问题 | 不可比则停依赖，不强迫重演历史失败 |
| 非页面／Browser 不可用 | 不造页面；停 Browser 路径 | 实际 command/http；既有 status 和 setup 指引 | 不另装、不替换、不判产品 FAIL |
| 已有测试／命令不明 | 不 bootstrap，不猜命令 | 有现成命令直接用；否则确认后当轮使用，获准且可写才保存到项目说明 | 不重复问，不把命令确认记为测试通过 |
| 无测试且拒绝／运行时未知 | 复用标记或先确认 | bootstrap-status/decline；未知运行时先问；明确无需测试与 Skip 共用 decline，未决定停初始化 | 不跳过已有测试或整个 QA |
| 搜索可用／不可用 | 真实研究或用内置推荐 | 沿测试准备所属合同比较方案再选择 | 不虚构搜索，不把研究当安装许可 |
| 多种运行时 | 在研究后的方案选择环节确定初始化对象和顺序 | 选定方案后、安装前，选择先做哪一种或两种依次完成 | 未决定停初始化，不默认全装，不并行初始化 |
| 初始化获准／Skip／未决定／失败 | 只执行已批准且可写的准备 | 按测试准备所属合同执行配置、真实测试、适用 CI、文档及独立提交；Skip 用同项目标记，未决定只停初始化 | 失败保留诊断与实际处置；结果不计作产品修复 |
| 明确只按非 Plan 来源／公共选择允许独立继续 | 用已选材料，不另找历史 Plan | planPath=null；补充材料时保留已采用的主要 Plan | 不补造 Plan、正式 CASE 或工程通过 |
| 有 Plan／部分上游 | 使用本轮仍适用的完整快照和已交付来源 | 按直属 reader 取得尚缺的内容；阶段任务只帮助定位 | 无全链必跑门禁，不以阶段任务替代需求 |
| Plan 待选／测试清单多候选 | 先按所属规则确定准确输入 | Plan 仅在公共规则要求选择时提问；测试清单有多个适用候选由用户选定，未决定停选择依赖 | 不覆盖公共 Plan 默认选择，不以时间或分支证明测试清单相关 |
| 只有候选／工作稿 | 不当正式交付 | 等待所需生产者发布 | 候选、恢复点不冒充批准 |
| 材料损坏／冲突／预期未定 | 停相关依赖 | 报准确错误，交回所属方或等待决定 | 不当缺席、不换最新、不造 reader |
| CASE 真缺席 | 继续已有要求 | 记录及引用都无，NOT_PROVIDED | 不声称正式 CASE 覆盖 |
| CASE 存在／报告未收尾／引用错误 | 已有记录就读取，坏引用或内容停止 | 单库正文、准确的 `parax-case://` 引用、完整批准图集合；报告未收尾也使用已存正文 | 每场景每个 Then 对应实际断言，不把读取错误当缺席 |
| 工程或 Ship 测试清单缺席／存在／坏记录或来源不符 | 从已有要求检查／消费／停依赖 | 同一 read 校验准确来源、ID、四节内容并核对相关性 | 不误当 Plan 或执行结果，不代写、改名、加绑定字段或强制执行生产者 |
| 测试清单需要修订 | 按generatedBy交实际生产者 | 工程来源交工程评审；Ship来源先交接，完整Ship另需明确请求 | 返回新清单的准确 `path` 主键后核对输入并按运行规则恢复 |
| 每屏有多组批准图／设计缺席／缺图 | 用正式 Plan 每屏最终采用行，保留准确 PNG、方向与备注 | 选定图缺失只影响依赖图片的检查，不用同屏其他组替代 | 不造批准、截图或视觉通过 |
| 选定成品／历史报告 | 只作适用来源及线索 | 严格 reader 和实际源码／正文 | 不当本轮运行证据 |
| 认证可达／受阻 | 用真实会话或等待 | handoff/resume 和实际落点 | 不读凭证，不假定成功 |
| 浏览器及项目测试已执行／适用但未运行 | 各边界按本轮证据分别记录 | 实际断言成立 PASS、不成立 FAIL，未执行保留原因 UNVERIFIED | `record` 成功指已保存；Ship 的 `parax_test_evidence` 不参与 QA 判定 |
| 不可执行／不适用 | UNVERIFIED／NOT_APPLICABLE 分开 | 实际原因和 scope | 不用不适用掩盖必需未执行 |
| Full 逐页检查／Quick／不适用或受阻 | 完整逐项操作／核心冒烟／说明真实范围与限制 | Page Exploration Checklist 的表单边界、导航、状态、响应式和认证等实际动作 | 已获准范围内执行，适用但受阻为未验证，不用正常流程代表边界覆盖 |
| 实际页面交互／console 读取失败 | 所有阶段每次交互后检查；失败保留限制 | 用既有 Browser console 读取，保存本次新增错误及对应动作；读取失败按已有证据规则处理 | 初测、复现确认、修复复测都执行，不等阶段结束，不因页面未显示错误就忽略 JS 错误，不把读取失败当无错误 |
| 初始页面／逐页检查／截图展示受阻 | Orient 与 Explore 实际采集，逐张展示；受阻如实说明 | 初始图及各检查页面图片进入本轮证据，记录 viewport；Read 全部图片，响应式多图逐张处理 | 无发现也采集，采集或读取失败按证据规则处理，不只列路径、不漏图 |
| 适用框架／未识别或不适用／受阻 | 逐项专项检查／通用检查并说明范围／保留未验证原因 | Framework Checks 的 Next.js、Rails、WordPress、SPA 各项按实际目标执行 | 无凭空专项通过，布局偏移及持续使用只按真实观察和获准预算判断 |
| 正式视觉比较／缺少必需映射 | 正式 CASE 的全部必需批准映射一次提交；缺项整组未验证 | 用实际状态、准确目标与本轮截图，消费真实结果 | 无映射正常略过，缺图不交子集，普通检查独立继续 |
| 工具失败或操作结果未明 | 按公共重试及恢复规则处理 | 已知未执行且获准才有限重试；已执行但缺少单独补存途径或仍未明确时，不重发动作 | 保留证据和原诊断，只停依赖该记录的封存、交接 |
| 产品异常再次复现／未再次出现／确认受阻 | 先保存初次观察和证据，再在安全获准条件下确认一次，受阻时说明限制 | 初次证据立即保存；同样条件下再执行一次，按实际结果更新同一报告 | 原 FAIL 和证据不删除，后一次 PASS 单独保留；同一问题不重复计数，不新增状态或放宽副作用许可 |
| 无可修的必需 FAIL | 无 FAIL、未复现、非必需或确认受阻只报告实际结果 | 只处置有证据、已复现且获准的 owner=qa open run 必需 FAIL | UNVERIFIED 不授权修源码，原 FAIL 不被覆盖 |
| Fix now／Defer／未决定 | 严重程度从高到低排序，沿用或取得实际决定 | 按级别和授权处置，获准问题按同一顺序进入公共 repair，其余保留失败和延期 | 不 supersede 延期项，不重复问 |
| 修复有效／未验证／回归／关联不足 | 验证后记录／保留原因／撤回本问题改动／停依赖 | 本问题的 RED/GREEN、精确复测和获准提交；回归撤回后重测原失败及回归边界 | 不借其他 PASS，不碰既有工作或改 CI |
| 自动化回归适用／不适用／探索超过两分钟／未能完成 | 按行为选类型，或说明长期保护限制和延期 | 复用已有有效证明；需要补充时只新增本问题的测试文件；逻辑单元/集成、请求集成、JS 组件，CSS 页面复测。新增文件自身修正一次、重跑仍失败就撤回该文件并延期，保留执行证据及原因；探索超过两分钟停止，保留诊断 | 不改既有测试，不把探索时限当测试执行超时，不跳过公共修复验证，不强造测试或假绿 |
| 达到停止条件 | 暂停或结束修复 | 每五次或撤回检查，超过 20% 决定，五十次上限 | 测试提交不计数，剩余问题不算通过 |
| 要求错误／上游变化 | 不改要求来过测试 | 获准上游处理，返回后重读准确交付 | 新身份不挪用旧通过 |
| open 恢复／新检查输入变化／已封存 | 续做本次首个未完成步骤；要验证新输入才另建 | 用现有运行、输入和报告；缺所需状态时读准确目录，未选且无有效列表才 list，多候选未定才问 | 同轮已封存且仅余消费时直接继续，不重开或重复检测；stash 已恢复、只剩 Ledger 时跳过工作区改动选择 |
| 本轮修复改变提交或工作树／变化尚未确认 | 获准修复核实后续做原 run；尚未确认先停恢复并澄清，确认其他来源变化则新建 | 读取已有修复决定、执行证据和真实 Git 差异及提交，只补未完成步骤 | 以 source 记录结束提交及累计 dirty；QA-only/Ship 仍保持只读，成功写操作不自动重放 |
| 报告初始化／更新／保存错误 | 原目录建八节报告，有观察即时写入 | 正常保存用回执，尚缺编辑、恢复或展示所需内容才读；确认尚未执行且首报未写成才补建 | 不覆盖缺失或损坏的原报告，不为补存证据重发已执行的 record |
| 取消／删除请求 | 默认保留运行、报告及证据，已有 stash 按异常出口处理 | 用户明确指定准确 open 才 discard；stash 不因取消或删除 run 而自动删除 | finalized 不删除，未恢复事实准确交接 |
| 最终复验／比较及评分 | 有本轮修复待验证才统一复验；全延期且未改代码沿用原结果 | 最终发现回归按修复规则撤回复测；结束后比较已选旧基线，若可比评分下降则警告 | 无足够观察只说明限制，不编分数或改变机器状态 |
| 问题与修复结果汇总 | 逐项内容与分项数量都保留，无发现如实记零 | Phase 6 汇总 critical/high/medium/low 及总数；Phase 10 更新数量，并汇总 verified/best-effort/reverted 修复数量及 deferred 问题数量 | 数量对应实际发现和处置，不把 best-effort 或 reverted 算成已验证修复；只写现有报告章节，不增加运行字段或机器状态 |
| TODO 准备核对／收尾登记或标注 | 沿用适用 check、已有决定及成功回执 | 按公共 review 模式 Add/Skip 或只跳过延期登记；获准且可写才标注本轮完全修好的旧项 | 不重复问写、不伪造 ID、不 complete |
| finalize 成功／异常 | 以准确 ID、封存状态、overall 与 0/2/3 对应的回执为准 | 写前被拒不重复读；结果未明且续做需要才 read，已封存只补消费，open 才补原步骤 | 不根据异常推定 open，不重跑成功业务 |
| current=false／证据不足／检查失败 | 不作为当前通过；无合法结果停 Ledger 依赖 | 实际退出、JSON、原因和校验范围 | 不沿用旧 true，不造布尔值或目标版本 |
| 经验查询／Ledger 或经验保存失败 | 报告真实错误，跳过受影响项 | 沿用成功回执；Ledger 结果未明且续做依赖时按原分支核实本次 run | 保留封存结果，其他经验与独立交接继续 |
| 运行命令、解析或保存失败 | 停依赖步骤并保留已有成功结果 | help/list/read/init/record/annotate 实际诊断，不用部分输出 | 无假 run、假记录；finalize 结果码单独解释 |
| 公共接口冲突 | 停依赖并报告 | 不改冻结构建，不新增旁路 | QA 接通情况单独验证 |
| 下游交接 | 各自按合同运行 | 准确产物、限制及 stash 处置事实，只推荐不自动执行 | 不自授准入，不给 QA-only 写权限，不假称 stash 已恢复 |

## Shared Building Blocks

| Existing capability | Invocation and consumer | Contract |
|---|---|---|
| PREAMBLE | tier 2 / qa，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md)，内部不改 |
| BASE_BRANCH_DETECT | 前言后、差异前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| SECTION_INDEX:qa / SECTION | 基线后展示；到准备、执行、修复、报告触发点完整读取 | [Sections](scripts/resolvers/gen-sections.md)，被动 manifest |
| PRIOR_LEARNINGS | intake 分段；Browser/测试准备后、初测前；修复前按组件再查询 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| PLAN_SELECTION_POLICY:standalone | 未明确只按非 Plan 来源运行时，初始化前采用或选择主 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow)，补充材料不解除已有主 Plan |
| DESIGN_SYSTEM_POLICY:consumer | 适用设计材料准备 | [Design System](scripts/resolvers/gen-design-system-policy.md)，只读 |
| QA_METHODOLOGY:baseline | 执行分段；复用已确定的输入、范围及同轮状态 | [QA Methodology](scripts/resolvers/gen-qa-methodology.md#inputs-and-recovery) |
| QA_METHODOLOGY:repair | 初测分级后，处理本次 open QA 的已复现必需 FAIL | [Repair](scripts/resolvers/gen-qa-methodology.md#repair) 持有证明、复测、提交与延期规则 |
| TODOS_POLICY:read / TODOS_POLICY:review | 准备阶段用 read；修复处置与收尾用 review，复用仍适用的 check 结果 | [TODO Policy](scripts/resolvers/gen-todos-policy.md)，只有 Ship complete |
| CAPTURE_LEARNINGS | 主模板；实际结果与 Ledger 处理后 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

公共前言的提问、证据、恢复和完成状态继续按独立合同执行。间接调用不扩大副作用权限。

Browser 直接使用既有 status 和会话能力；测试准备只消费同一项目标记及已获准的初始化。与生产者的接线限于 [Inputs and Outputs](#inputs-and-outputs) 中的实际输入和结果。

### Template and Host Wiring

主模板保留薄入口和完整阶段顺序。现有 intake 承载准备和输入，execute-and-evidence 承载六阶段执行，repair-and-regression 承载分级与修复，report-and-todos 承载最终复测及报告收尾。

Frontmatter 保留 qa 名称、tier 2 和现有版本归属；描述真实四类边界及有条件修复。工具声明使用 Bash、Read、Write、Edit、AskUserQuestion、WebSearch；文件定位和命令执行沿本项目工具规则。WebSearch 用于测试初始化方案的公开资料研究，安装等写入仍须批准；不虚构工具调用或把搜索能力变成 QA 通过前置。工具不可用时按研究的真实降级处理。

使用已有主构建器、宿主路径及 SECTION 机制。Claude 到步骤时读完整生成分段，其他宿主执行内联同源正文；收尾确认所有适用段实际执行，未执行说明原因。不只改一个宿主产物，不手改生成文件，不把 manifest 当自动决策引擎。

### Public Integration Boundary

输入格式、发现、批准和发布权继续归各生产者。QA runtime 的 Plan/CASE/Design reader、视觉入口和 currentness 必须实际消费所属合同规定的材料；读取真实回执及适用证据。

遇到公共输出仍指向另一种产物格式，或者直接 reader 未给出规定的完整结果时，指出准确规则、输入和影响，停止相应依赖。没有批准不修改公共生成器，也不在 QA 里补一套隐藏 parser、兼容读取、身份字段或检查命令。正常缺少可选产物、现有实现未满足新合同、用户尚未决定是三种不同情况，分别报告。

## Verification

结构检查核模板、分段与宿主展开；语义评审核分支选择、权限和覆盖，真实运行核执行与产物消费。合同审查不执行产品操作。

| Coverage | Required verification |
|---|---|
| 骨架和动态引用 | 核主模板、四个分段、占位参数、命令和前言等级；公共规则在所属合同维护，宿主使用同源正文 |
| 正文、图、表 | 核对实际触发条件、操作、结果、受影响范围及原停点 |
| 上游组合 | 直接需求／完整 Plan／独立 CASE、阶段任务与两种四节清单；无可选材料继续，选定来源已具备不重复发现；多组批准图只用每屏最终行的 PNG、方向、备注 |
| 读写 | 同次准确目录、嵌套运行 ID、报告与记录；正常写用回执，只在消费需要且结果未明时核实，报错保留已有成果；Ship 项目测试账本与 QA 证据分开 |
| 执行 | command/http/browser/visual 及混合范围分别验证真实状态。页面初始和逐页取证，交互前后用实际快照与断言检查变化、补查遗漏控件、检查 console；全部截图逐张展示，仅展示失败不改比较结果。适用框架和逐页检查按正文。正式 visual 无必需映射略过，缺一项整组未验证。初次失败、获准再现或确认受阻分别留证，工具重试不重发已执行的动作 |
| 语义覆盖 | 准确完整要求及每个 Then 对应实际断言，工程和 Ship 清单只指导检查，Browser 和项目测试分别保留已跑／未跑／失败事实 |
| 修复 | 只修本次已获准且已复现的必需 FAIL；supersede 已生效才进入 RED；回归撤回后重测两项；有修复待验证才统一最终复验，其他情况保留初测 |
| 初始化和宿主 | 已有命令、确认命令、无框架、已拒绝、搜索降级、多运行时与真实失败按准备合同；已批准项目写入受宿主限制时保留原输入，从原步骤续做，不挡独立工作和退出 |
| 基线 | 准确选择、不可比范围、真实已修/新增/仍在；旧修复历史不强迫新运行重演错误 |
| 恢复 | 续做原运行首个未完成步骤，不重复成功选择、读取或写入；输入变化与本轮获准修复区分。stash 正常及异常出口如实处理；封存状态、报告、执行或注记仅在后续工作确需时核实 |
| 最终产物 | 同一八节报告，发现和处置即时保存；必需更新完成才封存，正式状态与回执匹配，原目录继续尚缺消费；不为后续记录失败重跑 QA。写入及消费 `type=qa` 的结果与 Ship 项目测试记录区分 |
| 下游 | Review 附加准确 run 并检查 currentness；QA 不生成规划看板/报告，不替代 Ship 项目测试或扩大 QA-only 权限 |
| 生产可达性 | 保留的 helper、命令、模板和测试有真实生产消费者；只有单测调用不凭存在认定必须保留 |

静态检查只证明结构和字面，语义评估只证明被评材料的解释与决定，实际调用才证明执行、读写和交接。公共独立结果、局部绿色及历史记录均不替代完整验收。

默认只运行本合同相关的定向免费验证；Browser、其他模型、全量及付费 E2E 按实际授权，隔离环境并保留真实认证边界。实施完成要求同一版代码免费及获准付费完整通过两轮；失败、跳过、超时、未执行逐项记录，不拼接不同版本和范围。合同整理与静态复核单独交付，产品测试按授权运行。
