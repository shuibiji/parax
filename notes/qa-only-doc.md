# QA-only Contract

## Purpose

QA-only 在真实运行边界检查需求并交付问题报告，业务代码、测试、配置、文档、TODOS.md 和 Git 状态保持不变。检查结果使用现有 QA 运行、报告、证据与 Ledger，owner 为 `qa-only`。

QA 与 QA-only 都可以独立运行，可以没有 Plan。只报告请求使用本入口；需要修复或初始化测试框架时交给 QA，由用户明确选择。推荐上游提供检查依据，历史通过不替代本轮执行。

## Governing Rules

- 与 [QA Contract](qa-doc.md#shared-inspection-duties) 共同承接检查模式、六阶段、页面检查、复现确认、报告和真实产物消费，各自保持自己的权限。
- 固定结构和读写边界沿既有 TS、CLI 和严格 reader；语义要求、实际覆盖及用户批准分别核对。实际输入或返回结果不满足所属合同的完整要求时，报告具体错误并停止依赖。
- 使用现有前言、占位、生成器和分段构建。公共动态构建保持封版；本合同规定业务阶段中的调用与消费。
- DESIGN.md、TODOS.md 位于业务项目根目录；Plan、CASE、清单、QA 运行及封存报告和评审账本按项目存入 `parax.db`；报告工作稿和证据附件保存在 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/qa-runs/<uuid>/`。正式路径、运行身份和持久格式由既有命令确定。
- 报告和运行记录按实际结果保存；工具退出、业务断言、结构校验和语义完整性分别判断。

## Contract Relations

| Producer or consumer | Contract | QA-only responsibility |
|---|---|---|
| QA | [Shared Inspection Duties](qa-doc.md#shared-inspection-duties) | 完整承接共同检查，使用同一报告结构；需要修复时交准确问题和证据 |
| Plan / Plan Review | [Formal Plan](plan-doc.md#5-formal-plan)、[Plan Review](plan-review-doc.md) | 完整正式快照、需求、范围、验收及失败模式 |
| Plan Design Review | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 同一 Plan 的设计文字和准确批准图片 |
| Plan Case Review / Case Review | [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)、[Case Review](case-review-doc.md) | 独立 CASE、完整场景及图片关联，复审结果只作来源 |
| Plan Eng Review | [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) | 完整工程要求和准确四节工程 QA 清单 |
| Autoplan | [Publication and Handoff](autoplan-doc.md#publication-and-handoff) | 消费正式交付，区分候选、恢复点和中间保存 |
| Consultation / Shotgun | [Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md) | 适用根设计系统、Plan 设计内容及明确选定的批准来源 |
| Design HTML / Design Review | [Source Readers](design-html-doc.md#source-readers)、[Selected Reference Readers](design-review-doc.md#selected-reference-readers) | 严格读取选定成品或报告，源码和历史截图只是输入或线索 |
| Implement | [Workflow Handoffs](implement-doc.md#workflow-handoffs) | 实际需求、代码及验证限制，本轮检查另取执行证据 |
| Review | [QA Input](review-doc.md#qa) | 交准确 owner、run 和报告，消费者自行核对当前性 |
| Ship | [Plan Verification](scripts/resolvers/gen-review-completion-audit.md)、[Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)、[Shared QA Methodology](scripts/resolvers/gen-qa-methodology.md) | Ship 在 Step 8.1 的 Plan Verification 内联使用只读检查；QA-only 消费 Ship 交付的四节清单；历史只报告结果只作辅助，Ship 自行执行有界验证 |

## Inputs and Outputs

| Material | Identity and location | Consumption |
|---|---|---|
| 直接需求、目标、范围和许可 | 当前请求与本轮准确决定 | 必需；确定实际预期、环境及副作用边界 |
| 正式 Plan | `parax.db:parax_plans`，引用为 `parax-plan://<slug>/<plan_key>` | 可选；`parax-plan.ts read-published` 返回完整快照 |
| 独立 CASE | `parax.db:parax_cases`，引用为 `parax-case://<slug>/<plan_key>` | 沿用同一 Plan 的 `readPlanCase` 回执，核对报告链接及全部 `approvedMockups` 原键 |
| 工程 QA 清单 | `parax.db:parax_test_plans`，`source=eng-review` | 经生产者 `parax-test-plan.ts read <id>` 读取四节内容 |
| Ship QA 清单 | `parax.db:parax_test_plans`，`source=ship` | 同一 read 校验来源、元数据及完整四节；实际结果取自本轮执行 |
| 设计与选定历史材料 | 根 DESIGN.md、Plan 图片、成品、报告、旧 QA run | 各用所属 reader，按实际相关性消费 |
| 当前 checkout | 实际仓库、HEAD、工作树和 Git 状态 | 读取现有工作作为本轮起点，并保持该状态 |
| 本轮运行与报告 | `parax.db:parax_qa_runs` 的 `report` 与运行目录下的 `report.md` 工作稿 | owner=qa-only；初始化创建报告、持续更新、封存后用 `read` 回执的 `report.body` |
| 永久证据 | 同一 run 的 `evidence/executions/`、`evidence/visual/` | 实际结果、脱敏输出和本轮图片 |
| QA Ledger | `parax.db:parax_reviews` | 封存且有合法 currentness 后用现有 writer 写 type=qa、owner=qa-only |
| TODO 与经验 | 根 TODOS.md 的 check 返回；既有经验接口 | TODO 只读，经验按既有规则检索和保存 |

## Execution Flow

```text
入口 → 公共前言 → 基线分支 → Section index → Setup
  ├─ 同轮恢复 → 从首个未完成处续做；指定 open run 时先沿用该运行的准确 Plan 或 null，再补缺少的输入；已封存只余收尾时直接转入尚未完成的消费，不再初始化
  ├─ 目标、预期、范围或许可不明 → 取得决定；未决定停相关执行
  ├─ 开始检查 → 留取可读的 checkout 状态和文件内容供收尾对照，说明缺项，保留原有工作
  ├─ 请求修复或测试初始化 → 保存现有结果，按明确选择交 QA；当前入口保持只报告
  └─ 范围明确 → 选择检查模式
       ├─ Full → 系统检查选定范围
       ├─ Quick → 核心冒烟，保留明确要求及 CASE 检查
       ├─ Diff-aware → 准确差异及邻接入口；有页面但差异无法定位时回落 Quick，再按已有许可实际操作发现的控件；纯后端用真实边界
       └─ Regression → 准确 finalized 基线，按 Full 检查后比较；读取失败或不可比停比较依赖
  → Browser 与已有测试准备
       ├─ 非页面 → 使用 command/http，不造页面证据或评分
       ├─ 需要 Browser → status；不可用停 Browser 路径，提示既有 setup
       ├─ 已有测试和明确命令 → 只运行符合目标与 checkout 只读边界的检查
       ├─ 命令或副作用不明 → 确认；执行受阻的边界为 UNVERIFIED
       └─ 没有测试框架 → 报告限制，推荐 QA 初始化，继续仍可执行的检查
  → 经验检索 → TODO check → 完整输入
       ├─ 经验读取失败 → 报原错，保留此前成功结果，继续独立检查
       ├─ TODO check → 相关 open 项纳入实际检查，completed 作历史；missing 略过，读取失败只停待办依赖
       ├─ 指定 open run → 从该运行取原 Plan 来源；原值为 null 时按直接需求继续，不另发现 Plan。新检查允许独立继续时也用 null
       ├─ 工程或 Ship 清单 → 沿用指定或交接的清单 ID 和适用的四节 reader 结果；发现时坏候选报原错并继续，其余无相关候选略过，选定必需清单失败停依赖
       ├─ 新检查的 Plan 待选／测试清单多相关候选 → 按所属规则选择；未决定停选择依赖
       ├─ 准确 Plan → 使用本轮仍适用的完整快照、工程要求及对应独立 CASE；缺少所需输入才读
       │    ├─ CASE 记录和报告链接都无 → NOT_PROVIDED，继续已有要求
       │    ├─ CASE 存在 → 采用已核对完整正文或补读；核对普通链接、结构和全部批准图；每个场景及每个 Then 映射实际断言，报告未收尾也读取
       │    └─ 错链／引用目标丢失／不可读／校验失败 → init 报原错，不创建正式运行目录；主会话只报告无需该目录的独立检查结果
       ├─ 可选上游未做／产物真缺席 → 使用已有要求并说明限制
       ├─ 所需正式结果未发布／材料坏或冲突／预期未定 → 停相关依赖并交所属方
       ├─ 设计系统真缺席 → 继续；无正式 CASE 且某屏缺 Plan 批准图 → 跳过正式比较，该屏视觉项记 UNVERIFIED；正式 CASE 缺必需映射 → 整组视觉比较记 UNVERIFIED。文字和行为仍可检查
       ├─ 选定成品／报告 → 严格读取，作为输入或线索
       └─ 清单需修订 → 按generatedBy交工程评审或Ship；Ship先交接，明确完整调用后才取得新清单 ID
  → Phase 1 Initialize：首次调用取 help；复用准确 open run 或有效列表，缺选择依据才 list/read
       ├─ 多个匹配候选尚未决定 → 只选择一次；列表或所需读取失败停依赖，不当空列表
       ├─ 同 owner、需求、Plan／CASE／Design、目标及版本、范围、基线和 checkout 均匹配 → 从原停点恢复，缺所需记录或报告内容时才读
       ├─ 确认无匹配 open 或要对变化后的输入／checkout 做新检查 → 新建 owner=qa-only 运行，旧 run 保留
       ├─ init → 用 init.runDir、init.run.runId 建同一 report.md；创建结果未明且后续需要时先按原输入核实，确认未创建才重试
       │    └─ 已确认创建且未执行，首次报告尚未写或确认未保存 → 只补建报告
       └─ help／列表／reader／init／报告创建或读回失败 → 停依赖，保留诊断
  → Phase 2 Authenticate：真实会话与落点
       └─ 登录／SSO／2FA／CAPTCHA 受阻 → handoff/resume；未恢复则等待或 UNVERIFIED
  → Phase 3 Orient：真实入口、初始状态、框架和导航；页面采集初始截图及 viewport
  → Phase 4 Explore：按依赖顺序执行所选边界，实际检查的各页面均采集视觉检查所需截图
       ├─ Full → 按 QA Page Exploration Checklist 实际检查，包括表单边界、导航、状态、响应式和获准认证状态
       ├─ Quick → 首页及主要导航检查加载、console、可见坏链；Diff-aware 回落再按已有许可操作发现的控件；明确要求和 CASE 仍实际检查
       ├─ 已识别适用框架 → 按 QA Framework Checks 完整逐项检查，受阻项说明未验证原因
       ├─ 框架未识别／不适用 → 继续通用页面检查，说明专项覆盖范围
       ├─ 实际断言成立／不成立 → PASS／FAIL
       ├─ 执行受阻／真实不适用 → UNVERIFIED／NOT_APPLICABLE
       ├─ 正式 CASE 有必需视觉映射 → 对应状态和 viewport 的本轮截图整组比较，缺必需映射整组 UNVERIFIED；无正式 CASE／无必需映射则略过比较，普通检查继续
       ├─ 工具启动／传输失败 → 沿公共重试规则，先分清是否已执行；确定性错误先处理原因
       └─ record 结果未明且后续依赖 → 按执行 ID 核实；已执行不重发，保留证据，只停依赖该记录的封存和交付
  → Phase 5 Document：与执行穿插，初次观察和证据立即写入同一报告
       ├─ 初次证据已保存，产品异常且安全获准重复 → 同样条件再确认一次
       │    ├─ 再次出现 → 保存两次结果和复现步骤，同一问题只计一次
       │    └─ 未再现 → 保留两次结果及原 FAIL，说明尚未稳定复现
       ├─ 重复操作有副作用／许可不足／确认受阻 → 说明未完成确认
       └─ 保存失败或未明 → 保留证据，先停该问题的复现及依赖步骤，继续独立检查；只补确认未保存的内容
  → Phase 6 Wrap Up：完整报告、严重程度数量、主要问题、console 及适用页面评分
       ├─ 页面分项 → 沿 QA 现行分档直接计分，实际可算分项写现有 Findings；观察不足说明限制，不另问口径
       └─ Regression → 同一报告比较已修、新增、仍在、未验证及评分变化；可比评分下降在 Fixes and Regression 列前后值并提示
  → 同一报告的必需更新已保存、每个选定 scope 有终态、整轮有必需终态 → 按公共规则填写 Final Status，主会话比对 refs、索引及可取得的文件内容
       ├─ checkout 改变 → 停依赖，保留原运行、报告和差异，由用户处理
       └─ checkout 未变 → 调用 finalize 核对 commit 和 dirty，按回执判断是否封存
            ├─ 准确 runId、state=finalized、overall 对应 0 PASS／2 FAIL／3 UNVERIFIED → 已封存
            └─ 写前被拒保留诊断；结果未明且后续需用时才 read 本次准确 run
                 ├─ 确认 finalized → 保持封存
                 ├─ 确认 open → 按原恢复规则只补未完成步骤
                 └─ 不可读／无法确认 → 停依赖并说明结果未确认
       → 同轮已封存 → 续做首个未完成消费；对准确 run 执行 check-current；有当前部署版本依据传 QA_TARGET_REVISION，已有结果未包含新依据时重查，未知只披露范围
            ├─ 合法 current=true／false → 按真实结果写 QA Ledger，使用 writer 回执 → 经验 → 交接；已保存不重写
            ├─ currentness 命令失败或结果非法 → 停 Ledger 依赖，保留正式结果
            └─ Ledger 写入失败或结果未明 → 按 Review Log Flow 处理核实和补写；只在原 Plan、分支和提交上沿用有效输入及原重试次数；经验保存失败报错略过，独立交接继续

各阶段实际页面交互 → 每次之后读取 console
  ├─ 成功 → 保存新增错误和对应动作，页面未显示的 JS 错误也作为发现
  └─ 失败 → 保存诊断，按证据失败规则处理，不称没有错误
实际截图产出 → 逐张查看并展示，响应式多图全部处理；读取或展示受阻说明限制
运行中 checkout 改变 → 停依赖并保留原运行及差异，由用户处理；后续新检查用新运行
上游要求需要修订 → 交准确输入、问题和停点；明确转交后由所属 Skill 处理
  └─ 返回 → 重读准确正式输入，变化则新建，保留旧记录
中断／取消 → 保留报告和执行记录；沿首个未完步骤恢复，缺当前所需正文时才读原报告，损坏或缺失停依赖
  └─ 明确删除准确 open → 既有 discard；finalized 保留
公共接口与产物合同冲突 → 报准确缺口，停止依赖
```

## Entry and Read-only Boundary

先确认只报告需求、预期、目标、环境、范围和许可。检查前保留当前分支、HEAD、refs、本地 Git 配置、索引及已跟踪和原有未跟踪文件的可读内容，供[封存前对照](#finalization-and-handoff)；取不到的部分如实说明。可以读取项目材料定位入口和启动命令、了解已有测试，也可读取用户选定的 HTML 作为预期材料。纯页面故障以实际观察、影响、复现和证据报告，不作源码诊断或提出修法。QA-only 保持业务 checkout 和 Git 状态不变，不提交、暂存、撤回或覆盖已有工作。

通过 `BASE_BRANCH_DETECT` 消费真实基线，再使用实际 Git 差异和提交意图定位范围。Git 或 merge-base 失败必须报告，保留原诊断。需要改变源码、测试、配置、文档或待办时，保存现有结果并交由有相应权限的入口；QA-only 的运行 owner 始终保持 qa-only。

目标发现只检查当前项目的 local/test 环境；外部目标由用户明确指定。所有环境的目标与 checkout 全程只读。需写入目标的表单、API 或其他检查交 `/parax-qa`，或记 UNVERIFIED。HTTP 只读方法为 GET、HEAD、OPTIONS。

使用文档、配置和真实就绪信号确定启动与检查命令。命令未知先确认；可能写业务 checkout 且无法沿已有选项保持只读的命令不执行，将受影响检查记为未验证。模型不改项目配置或重写命令来掩盖副作用。

检查模式沿 [Inspection Modes](qa-doc.md#inspection-modes)。明确目标默认 Full；功能分支未给目标或明确要求时按 Diff-aware。普通 Quick 在首页和至多五个主要导航目标核对加载、console 和可见坏链；Diff-aware 有页面但差异无法定位时回落 Quick，并按已有许可实际操作发现的控件。明确需求和正式 CASE 仍需覆盖，纯非页面用真实边界。Regression 按 Full 做当前检查后再比准确旧 finalized run；基线读取失败或不可比只停比较。

## Browser and Test Preparation

页面范围使用既有 `parax-browser.ts status`、Profile、daemon 和操作能力。不可用时停止 Browser 路径并说明 setup 指引，其他不依赖 Browser 的边界可继续。纯非页面范围使用真实 command/http。

先读业务项目 CLAUDE.md、TESTING.md、真实配置、声明脚本、Make target 和现有测试，包括源码内测试。有测试基础时沿用适用且明确的命令；命令不明先确认。没有框架时，在报告摘要说明缺少测试基础，推荐由 QA 初始化，继续可执行的 Browser、HTTP 或既有命令检查。QA-only 不安装依赖、生成测试或改动 CI、测试说明和拒绝标记。

认证复用真实可达的现有会话。受阻时沿既有 handoff/resume，用户完成后再验证实际恢复；以实际业务页面核对可达性。凭证不进入 Plan、CASE、命令参数、报告、截图或证据；认证文件不由本入口读取、复制或修改。获准 Cookie 导入仍服从既有目标和认证边界。

准备后使用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md#flow)，正常无记录就继续；读取失败报原错，保留已成功的结果，继续当前检查。通过 `TODOS_POLICY:read` 使用已有的有效 check 结果，缺少时才查。相关 open 项进入实际检查，completed 仅作历史；missing 略过，坏文件或读取失败只停待办依赖并报告。全程不写 TODO。

## Inputs and Partial Upstream Work

完整采用 [Consume the Inputs](qa-doc.md#consume-the-inputs) 的来源选择与语义消费规则；只报告权限按本合同执行。恢复指定 open run 时先用该运行记录中的准确 Plan 引用或 `null`；若只有 ID，按下文 Phase 1 的首次调用规则读取该 ID 的记录。再补本次缺少的输入，原为 `null` 的运行不另发现 Plan。新检查按下表在初始化前选择来源。

| Input state | Handling and consumption |
|---|---|
| 公共选择结果允许独立继续 | 使用既有 planPath=null，从明确需求设计真实断言，保留真实缺席或错误说明 |
| 需要选择 Plan | 沿用已选准确引用和仍适用的完整快照，缺所需快照时严格读取；其余选择、相关性和失败出口沿 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) |
| 准确 Plan／只有部分评审 | 使用本次完整九字段正式快照，缺少时才读；核对适用需求、验收、工程约束及两类失败模式；任务列表仅供定位 |
| 可选上游没有做／真正缺少产物 | 从已有 Plan 或直接需求继续，说明本次证据和覆盖限制 |
| 必需预期未定／选定材料损坏或冲突／正式结果未发布 | 停止依赖该输入的检查，报告准确问题，不自行换源或当作缺席 |
| 独立 CASE 记录与报告链接都无 | `readPlanCase` 返回 `null`，记 NOT_PROVIDED，继续验证已有要求，不声称正式 CASE 覆盖 |
| 独立 CASE 存在／报告未收尾 | 复用同一 Plan 的 `readPlanCase` 回执，缺回执时再读。使用原 `path` 和完整 `body`，核对报告链接、结构和同一 Plan 的全部 `approvedMockups` 原键，每个场景、每个 Then 对应真实断言 |
| 绑定 Plan 的 CASE 错链、引用目标丢失、不可读或校验失败 | `parax-qa-run.ts init` 报告原错，不创建正式 QA 运行目录。保留所选 Plan；主会话只报告无需正式运行目录的独立检查结果。核对图片关联时使用完整批准图集合 |
| 工程或 Ship 清单存在／多候选／缺席 | 指定 ID 或本轮交接优先，缺席才用 `parax-test-plan.ts list` 发现候选，沿用该清单有效完整 reader 结果。reader 核对来源列和 generatedBy，并核对实际相关性；发现中的坏候选报原错再看其余；多个相关候选尚未选定才问，选定必需清单读错只停依赖项；没有相关清单则继续 |
| 根设计系统／Plan 设计 | `DESIGN_SYSTEM_POLICY:consumer` 只读适用根文件与同一 Plan 节点；根文件真缺席可继续，坏文件停相关依赖。按 [Design and Implementation Evidence](qa-doc.md#design-and-implementation-evidence) 用 `mockupPaths` 按原行解析批准图，按每屏最终行的下标打开返回的 PNG，CASE 关联仍用原键 |
| Plan 批准图缺失 | 无正式 CASE 时跳过正式比较，缺图屏的视觉要求记 `UNVERIFIED`；正式 CASE 缺必需映射时整组视觉比较记 `UNVERIFIED`，无必需映射则略过正式比较。文字和行为照常检查 |
| 明确选定 HTML／Design Review 报告 | 经 finalized read／audit report-read 读取真实源码或正文，只作预期材料或问题线索 |
| 既有 Implement／Review／QA 结果 | 使用实际交付作为线索或准确旧基线，重新验证当前范围 |

工程和 Ship 两种测试清单的选择及读法完整引用 [Test Plan Context](qa-doc.md#test-plan-context)；QA-only 不代写、不改来源，也不因收到清单就自动执行其生产者。测试清单的 Affected Pages/Routes、Key Interactions to Verify、Edge Cases、Critical Paths 必须实际用于检查；非页面入口按真实 API、CLI、worker 或库边界理解。CASE、设计批准、工程要求和正式发布仍由所属生产者负责。

需求或材料本身需要修订时，保留具体冲突与证据，停止受影响断言；明确转交对应上游后，由该 Skill 取得自己的批准并交付。测试清单按generatedBy分流：工程来源交工程评审，Ship来源先交准确清单与冲突，完整Ship调用由用户另行明确请求，权限和正式返回沿 [Planning Problems and Return](qa-doc.md#planning-problems-and-return)。返回时读取准确正式结果；输入改变后用新的只报告运行，旧报告和证据保留。无 Plan 的直接运行不会因此被强制改成规划链。

## Six-phase Inspection

### Phase 1 Initialize

首次 runtime 调用前读一次 help，使用真实命令和字段。按 [Inputs and Recovery](scripts/resolvers/gen-qa-methodology.md#inputs-and-recovery) 沿用本次已选的准确 open run 与当前记录，未选则使用已有有效列表，缺列表才 list。多项匹配且尚未决定才选；列表失败保留原错，不当空列表。只恢复同 owner、需求、Plan／CASE／Design、目标及版本、基线、范围和 checkout 均匹配的运行。指定 open run 的 Plan 来源在输入阶段已沿用，不重新选择；从原停点继续，只补缺少的记录或原报告内容。新检查无匹配 open 时建 owner=qa-only 的新运行；同轮已封存且只余收尾直接续未完成的消费。

新建使用 `init.runDir`、`init.run.runId`，按 [Fixed Report](qa-doc.md#fixed-report) 在同一目录建八节 report.md。创建结果未明且后续需要运行身份时，按本次准确输入核对已有列表，必要时读准确记录；确认未创建才重试。已创建且尚未执行，首次报告还没开始写或写入确认未保存时仅在原目录补建。其他恢复缺所需正文时读原报告，损坏、缺失或读错保留诊断，不覆盖。临时输入放仓库外私有位置，运行行由 QA 命令维护。

### Phase 2 Authenticate

按真实会话和实际恢复结果确认获准目标可达；受阻时等待用户或明确 UNVERIFIED。成功的登录或其他前置写操作不因恢复、复现确认或重试而自动重放。

### Phase 3 Orient

确认实际页面或服务落点、初始状态和主流程。页面记录初始截图、viewport、导航及适用框架，SPA 结合 snapshot 中的交互元素补足 links。非页面识别真实入口和就绪状态，不虚构浏览器页面。

### Phase 4 Explore

完整承接 [Initialize and Execute](qa-doc.md#initialize-and-execute) 的四类执行器、页面探索、console、截图与证据规则。Full 完整承接 [Page Exploration Checklist](qa-doc.md#page-exploration-checklist)，按核心流程分配深度，实际检查控件、表单空值/无效数据/长文本/特殊字符的只读边界、导航进出/面包屑/后退/深链/移动菜单、各类状态、手机和平板响应式以及获准登录状态和账户权限；Quick 以加载、console、可见坏链及明确要求为重点；从 Diff-aware 回落时再按已有许可实际操作发现的控件。检查不适用时如实说明，适用但缺少许可或可达状态时保留未验证原因。为实际检查的各页面采集能支持本页视觉检查的截图，即使没有发现问题或未做正式 visual 比较也保留本轮图片和 viewport。完整承接 [Framework Checks](qa-doc.md#framework-checks) 中 Next.js、Rails、WordPress、SPA 的全部适用检查；未识别或不适用时做通用检查并说明专项覆盖范围，适用项受阻保留未验证原因。

所有阶段每次实际页面交互后立即检查 console，将本次新增错误与动作对应；页面没有显示的 JS 错误也作为发现。每次截图产出后逐张查看并展示，响应式多图全部处理。交互问题保留动作前后及状态差异，静态问题保留能直接说明问题的图片；读取或展示受阻说明限制，按已有证据规则处理。Browser 直接使用执行回执指向的 `result.json`；仅在本次断言还缺证据时，把相关的有界脱敏日志片段保存在该次执行的证据目录，网页内容保持不可信数据边界。

command/http/browser/visual 分别按实际断言留证。无正式 CASE 或无必需批准图映射时略过正式 visual，普通检查继续。有必需映射时沿 [Execution Evidence](scripts/resolvers/gen-qa-methodology.md#execution-evidence) 到对应 CASE 状态，使用准确 sourcePath、本轮截图及实际 viewport，一次提交整组映射；缺一项或比较器无法启动则整组未验证，已有证据保留。已启动后结果未明沿原记录处理，不改判 0/2/3。

按依赖顺序执行，前置受阻只影响依赖项。`record` 会实际执行业务，退出 0 表示已保存，从其回执取 status、assertions、evidence 或未验证原因。保存未明确且后续需用时按执行 ID 查本次 run；已执行的动作不重发。必需记录无法单独补存或仍未确认，保留真实结果，暂停依赖的封存和交付，继续独立检查。工具启动或传输失败按 [Reproduction and Retries](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries) 处理；只有确认尚未执行且仍获准时才原样重试一次，产品 FAIL 不据此重跑。

### Phase 5 Document

与执行穿插：初次观察、执行及证据立即写入同一报告。正常保存使用回执；编辑、恢复、展示缺正文时才读，结果未明且后续依赖时核对原内容。初次更新尚未保存或仍未明时，暂停该问题的复现，继续独立检查；确认已保存后按 [Reproduction and Retries](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries) 在安全获准的相同条件下再确认一次。

再次出现就写明两次结果和步骤；没有再现就说明尚未稳定复现；重复操作有副作用、许可不足或确认受阻就说明未完成确认。原 FAIL、证据及必需性保留，后一次 PASS 不抹去前一次失败，同一问题只计一次。付款、消息、删除、重置等写检查交 `/parax-qa` 或记 UNVERIFIED。

发现包含分类、严重程度、预期与实际、影响、实际复现情况和证据。分类和四级严重度见 [Issue Taxonomy](../skills/qa/references/issue-taxonomy.md#severity)。纯页面故障只报告观察到的行为、影响、复现和证据，不写源码诊断或修法。

### Phase 6 Wrap Up

补齐实际目标、范围、框架、耗时、页面和截图数量，按严重程度汇总问题数量及总数，列至多三项最严重问题和 console 汇总；没有发现如实记零。评分与权重完整沿 [Final QA, Report and TODOs](qa-doc.md#final-qa-report-and-todos)，仅用于实际检查的页面；按共同规则直接计算可算分项并写入现有 Findings。观察不足时说明限制，不澄清已定分档或改变机器状态。

Regression 比较准确旧 run 与本轮的真实已修、新增、仍在、未验证及评分变化。通过内容和证据识别同一问题，不只比编号；旧问题已不出现不表示本轮实施了修复，当前运行也不重演旧修复历史来凑执行记录。不可比或现有接口无法表达真实比较时停止比较依赖并说明限制。

报告采用 [Fixed Report](qa-doc.md#fixed-report) 的格式与字节校验，read/list 无写锁。仅记录普通发现；修复类注记归 `/parax-qa`。使用同一八节报告：Fixes and Regression 如实说明本轮未修复及适用的旧基线比较，Deferred Work 记录未解决问题和原因，TODO 保持只读；open 阶段说明停点，封存时 Final Status 的首个正文值与机器终态一致。报告完整内容向用户展示，同时给出报告路径。

## Finalization and Handoff

封存前，主会话对照检查开始时的状态，逐项比对 HEAD、Git 引用（refs）、本地 Git 配置、索引，以及能取得的已跟踪文件和原有未跟踪文件的内容。对 `owner` 非 `qa` 的运行，`record` 在执行前和写入记录前分别将 `commit`、`dirty` 与初始化记录比对。执行前发现变化就拒绝执行；执行后发现变化就拒绝写入。`finalize` 封存时再核对一次。运行中发现变化就停止依赖并保留差异；不自行 reset、clean、stash 或覆盖。由用户处理后，变化的当前代码使用新只报告运行，旧 run 和证据保留。

按 [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle)，每个选定 scope 有终态、整轮至少一条必需终态，按必需终态 FAIL 优先、其次 UNVERIFIED、其余 PASS 填同一报告的 Final Status。必需更新已保存才用 `QA_RUN_DIR` 和同目录 `QA_REPORT` 调用 finalize。只消费准确 runId、state=finalized 且 overall 与 0/PASS、2/FAIL、3/UNVERIFIED 对应的回执。明确写前被拒就保留诊断；其余结果未明且后续需用才 read 准确 run。已封存直接续未完成的消费，open 才按原停点续做，未确认只停依赖。已完成操作不重放。

对准确 run 按 [Finalization and Ledger](qa-doc.md#finalization-and-ledger) 检查当前性。沿用仍适用的实际结果；有当前部署版本依据时传 `QA_TARGET_REVISION`，新取得的依据未纳入上次检查时重查。0/current=true、3/current=false 的合法结果和 reasons 如实使用；命令失败或结果非法只停 Ledger 依赖。未知远端版本如实披露覆盖范围，不把本地提交当远端版本。

经 `parax-review-log.ts write` 写既有 type=qa 行：owner=qa-only，run_id 为准确 run ID，qa_result 为实际终态，PASS/FAIL/UNVERIFIED 分别对应 clean/issues/unverified；unverified 来自必需且仍为终态的未验证记录，current 用真实结果。有 Plan 仅写准确 basename，无 Plan 省略 plan 字段。时间与提交由 writer 取得，使用 writer 的严格回执核对准确 run_id 与本次业务字段。写入失败、结果未明及补写均按 [Review Log 的 Flow](scripts/resolvers/gen-parax-review-log.md#flow) 处理：核实用原分支、本次 run 与完整字段；补写沿用原 Plan、分支、提交和同一有效输入，次数沿用公共通用写入规则。

同轮从未完成的 Ledger、经验或交付步骤续做，不重跑检查、不重写已保存的行。Ledger 保存失败及补写沿用上述 Flow；经验保存失败报原错，保留正式结果继续独立交接。取消或中断保留本次运行，只有明确删除准确 open run 才 discard，finalized 保留。

交付准确 run、owner、报告、输入来源、目标及已知版本、覆盖、发现、未验证和 checkout/currentness 结果。需要修复或框架初始化时推荐 QA；用户明确选择后交准确问题和证据，由 QA 使用自己的运行和权限。请求改变时先保存现有结果，能合法封存就封存，否则交接准确 open 停点。Review 自行读取准确产物及 currentness，Ship 自行执行有界验证；只报告结果不授予代码或发布准入。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 目标／预期／许可未定 | 先取得决定 | Setup 核对准确范围和副作用 | 未决定停相关执行 |
| 初始 checkout | 保留已有工作 | 按[入口规则](#entry-and-read-only-boundary)留取可用对照，不提交或暂存 | 封存前逐项比对，说明缺项 |
| 请求修复／初始化 | 保存现有结果，按明确选择交 QA | 合法时封存，否则交准确 open 停点 | owner 不改名，无未获准项目写入 |
| Full／Quick／Diff-aware | 沿共同模式检查 | Quick 查首页及主要导航可见坏链、加载和 console；差异无法定位页面时回落 Quick，并按已有许可操作发现的控件 | 明确要求及 CASE 不漏，纯非页面走真实边界 |
| Regression | 准确旧 finalized run 作比较 | 当前 Full 后对照真实问题和评分 | 不可比停依赖，不重演旧错误，不冒称本轮修复 |
| Browser 不可用／非页面 | 停 Browser 路径／使用真实边界 | status、setup 指引或 command/http | 未启动不当产品 FAIL |
| 测试基础存在／命令不明／没有框架 | 沿用只读检查／确认／报告并推荐 QA | 读实际配置和测试，检查命令副作用 | 不安装或改配置，执行受阻为 UNVERIFIED |
| 经验查询失败／TODO missing 或错误 | 保留成功经验并继续／略过／报错只停待办依赖 | 相关 open 项进入检查，使用有效 check 返回 | 不当空历史，TODO 只读 |
| 无 Plan／部分上游／真缺席 | 从直接需求或已有正式材料检查 | null 分支或完整 strict read | 不强制补跑上游，不伪造覆盖 |
| Plan 待选／清单多候选 | 按所属规则准确选择 | 显式或携带的 Plan 引用、清单 ID 优先，清单核对内容 | 未决定停选择，不以 mtime 代选 |
| 坏材料／冲突／必需预期未定／未发布 | 停相关依赖，交所属方 | 准确输入、错误和停点 | 不换源或当缺席，返回后重读，变化新建 |
| CASE 记录与报告链接均缺席／存在／错链、引用目标丢失或校验失败 | 真缺席记 NOT_PROVIDED；有效时完整读取；错误时 `init` 报原错，不创建正式运行目录 | 按所选 Plan 核对记录、报告链接和完整批准图 | 有效 CASE 的每个 Then 对应实际断言；建档失败时只报告无需正式运行目录的独立检查结果 |
| 工程或 Ship 清单缺席／可选候选出错／必需来源出错 | 继续／报错再看其余／停相关依赖 | 沿用指定或交接的四节 reader 结果，没有已选来源时才发现并按内容核对 | 不代写，不把清单当执行结果 |
| 工程或Ship测试清单需修订 | 按准确来源交实际生产者 | 工程来源交工程评审；Ship来源只先交接，另有明确请求才运行完整Ship | 新清单 ID 返回后核对输入，清单纠错不授权完整发布 |
| 设计缺席／缺图／选定成品或报告 | 继续适用检查／无正式 CASE 时跳过正式比较，缺图屏视觉项记 UNVERIFIED；正式 CASE 缺必需映射时整组记 UNVERIFIED；文字与行为继续／严格读取 | consumer 与所属 reader | 历史图片和源码不当本轮运行证据 |
| 已选 open／有列表／无列表 | 指定 open run 先取原 Plan 引用或 null，再补缺少的输入；沿用本次有效选择和记录，缺有效列表才 list；多个匹配但未定才选 | 同 owner、需求、Plan／CASE／Design、目标及版本、基线、范围和 checkout 一致，首个未完步骤续做 | 不重放已完成步骤 |
| 已封存仅余收尾／要检查新输入、变化的 checkout 或其他 owner | 直接续未完成消费／新建本 owner 运行 | 不混用旧身份或证据 | 旧记录保留 |
| init 结果未明／初次报告尚未写或未保存／恢复需用的原报告坏或丢失 | 依赖身份时先按原输入核实／确认已建且未执行才原处补建／停依赖 | 使用 init.runDir、init.run.runId；确认未创建才重试 init | 不覆盖旧报告或另建运行掩盖错误 |
| 认证可达／受阻 | 真实会话／用户接管 | handoff/resume 及实际落点 | 无凭证泄露或假可达 |
| 断言成立／失败／执行受阻／不适用 | 保留四种实际状态 | 对应 executor、record 与断言 | 业务结果取自实际断言，依赖失败不制造产品 FAIL |
| Full 逐页检查／Quick／不适用或受阻 | 完整实际操作／核心冒烟／说明范围和限制 | 承接 QA Page Exploration Checklist 的全部适用项及表单、导航边界 | 不扩大目标许可，受阻不冒充边界覆盖 |
| 页面实际交互／console 读取失败 | 每次之后检查／保留诊断 | 保存新增错误与动作 | 另查 console 中的 JS 错误，读失败不当空 |
| 初始页面／逐页检查／截图展示受阻 | Orient 和 Explore 实际采集，逐张展示／说明限制 | 初始图及各检查页面图片保存为本轮证据，真实 viewport，查看全部响应式输出 | 无发现也采集，采集或读取失败按证据规则处理，不漏图、不只列路径 |
| 适用框架／未识别或不适用／受阻 | 完整专项检查／通用检查并说明范围／保留未验证原因 | 按 QA Framework Checks 承接四类框架全部适用项 | 保持实际目标、权限和性能预算，无凭空专项通过 |
| 正式 visual／无正式 CASE 或无必需映射／缺必需映射 | 按整组比对／略过正式比较／整组未验证 | 准确 CASE 状态、映射、本轮截图和 viewport；保留实际 0/2/3 | 不另交子集，普通观察照常，展示失败不改已得结果 |
| 工具启动或传输失败／初次出现产品异常 | 工具按公共重试规则，已执行不重发；初次证据先保存再在已有许可内确认 | 结果未明先核实；只对确认未执行且仍获准的工具动作重试 | 业务 FAIL 不改成工具失败 |
| 再次出现／未再现／确认受阻 | 保存两次结果／说明不稳定／说明限制 | 各次执行对应同一发现，报告即时更新 | 原 FAIL、证据和必需性保留，问题只计一次 |
| 命令、记录或报告保存未明／实际出错 | 保留诊断和成功部分；后续需用才按执行 ID 或准确报告核实 | 已执行动作不重发，确认能单独补存才补；初次更新未保存只停该问题复现，必需更新未保存不封存 | 继续独立检查 |
| 页面有观察／观察不足／无发现 | 按现行 QA 分档在 Findings 存实际分项／说明限制／如实记零 | 可比基线分数下降时于 Fixes and Regression 提示并列前后值 | 不问评分口径，不改机器状态 |
| 运行中 checkout 改变 | 停依赖，保留原运行、报告和差异，由用户处理 | 既有只读校验及诊断；后续新检查使用新运行 | 不 reset、clean、stash 或覆盖现场 |
| finalize 成功／写前被拒／结果未明 | 只消费准确 runId、state 与退出码相符的 overall；拒绝保留诊断；未明确且后续需用才 read | 已确认 finalized 继续交接，open 才恢复 | 每个 scope 有终态且整轮有必需终态，必需报告更新已保存 |
| current true/false／非法或失败 | 如实消费状态和原因／停 Ledger 依赖 | 现有目标版本依据传 QA_TARGET_REVISION；新依据未纳入时重查，沿用仍适用结果 | 未知版本披露实际范围 |
| Ledger 回执可用／写入失败或结果未明／经验保存失败 | 沿用回执／沿用 [Review Log Flow](scripts/resolvers/gen-parax-review-log.md#flow) 核实和补写／报错跳过 | 补写沿原 Plan、分支、提交、有效输入及已有次数，独立交接继续 | 不删正式 run，不重跑检查 |
| 中断／取消／删除请求 | 保留／保留／仅明确指定的 open | 原报告与执行证据、既有 discard | finalized 保留，恢复不重放成功副作用 |
| 公共接口与合同冲突 | 报缺口并停依赖 | 生产者严格 reader 和既有运行接口 | 保留未接通的依赖 |
| 下游交接 | 准确结果及权限分别交接 | QA、Review、Ship 按各自合同消费 | 不自动修复或取得发布准入 |

## Shared Building Blocks

| Existing capability | Invocation | Contract |
|---|---|---|
| PREAMBLE | tier 2 / qa-only，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| BASE_BRANCH_DETECT | 前言后、实际差异前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| SECTION_INDEX:qa-only / SECTION | 基线后展示；准备和执行触发点完整读取 | [Sections](scripts/resolvers/gen-sections.md)，沿 intake、execute-and-report 两段 |
| PRIOR_LEARNINGS | Browser 与已有测试准备后、输入及初测前 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| PLAN_SELECTION_POLICY:standalone | 指定 open run 沿用原 Plan 或 null；新检查未选来源或用户明确要求重选时才选择 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) |
| DESIGN_SYSTEM_POLICY:consumer | 适用设计输入准备 | [Design System](scripts/resolvers/gen-design-system-policy.md) |
| TODOS_POLICY:read | 准备时用相关 open 项确定实际要检查的行为 | [TODO Policy](scripts/resolvers/gen-todos-policy.md) |
| QA_METHODOLOGY:baseline | 完整输入确定后，创建或恢复运行并执行 | [QA Methodology](scripts/resolvers/gen-qa-methodology.md) |
| CAPTURE_LEARNINGS | 真实结果与 Ledger 处理后 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

主模板保持薄入口与完整阶段顺序。intake 承载范围、只读准备和上游输入；execute-and-report 完整承接六阶段、逐次 console、全部截图展示、报告和收尾。Claude 按触发点读取完整生成分段，其他宿主内联同源正文；前言和生成器内部沿独立合同。

Frontmatter 保留 qa-only、tier 2 和现有版本归属，描述只报告的真实四类边界。Claude 保留 `allowed-tools` 中的 Bash、Read、Write、AskUserQuestion 和 WebSearch；Codex 和 AGY 按各自的字段白名单生成，不带 `allowed-tools`。网页搜索仅用于获准检查所需的公开资料，不据此增加安装、修复或认证动作。工具缺失按实际依赖说明限制。各宿主由既有主构建器生成，分段实际执行情况在收尾核对。

## Verification

结构和分段展开核对现有主模板、占位与直接使用方；语义和运行验证分别使用实际决定、执行及产物读回。

| Coverage | Required verification |
|---|---|
| 两入口共同业务 | 两份合同、参考全文、全部占位、绑定生成器、调用命令和前言等级逐项配对；相同检查在两份执行分段均可达 |
| 正文、图、表 | 每个分支的处理、执行和失败出口一致；方案引用落实为完整业务正文 |
| 只报告与目标副作用 | 已有 dirty checkout 保留，源码/配置/测试/文档/TODO/Git 不变；目标和 checkout 全程只读，需写目标的检查交 `/parax-qa` 或记 UNVERIFIED |
| 上游组合 | 无 Plan、只有 Plan、部分评审、CASE 存在但未收尾、真缺席、错链、坏 reader、缺图、测试清单歧义、所需产物未发布 |
| 实际执行 | 四种边界及混合范围，准确断言、状态、认证与依赖失败；Orient 采集初始图、Explore 各检查页面无发现也取图，完整逐页实际操作、表单/导航边界、响应式/认证及框架专项，不适用或受阻说明限制；所有阶段逐次 console、逐张查看并展示全部截图 |
| 复现与报告 | 初次更新已保存再按许可确认一次；未再现或受阻时保留原 FAIL 和证据，同一问题只计一次；写入沿用回执，恢复或展示缺正文才读 |
| 恢复与保存失败 | 沿用准确 open 及其所需输入；新目标或基线按新检查建 run。创建、保存或封存结果未明且后续需用时才核实；写前被拒直接保留诊断，已执行动作不重放 |
| 只报告收尾 | 按实际可算分项和严重程度汇总，在同一报告保留评分变化；实际封存并取得 currentness 后沿用 Ledger 回执。封存后续做不重启检查、不改项目文件 |
| 下游与措辞 | 准确结果交 QA/Review/Ship，权限不继承；实现正文说明实际动作与边界，清理无关排除说明及因此失去生产消费者的遗留内容 |

产品运行单独验收。实施阶段先做本合同定向免费验证；Browser、全量和付费 E2E 另按明确授权执行。完成按同一版代码的免费及获准付费各两轮完整通过确认，未执行、失败、跳过和超时如实记录。
