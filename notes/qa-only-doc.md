# QA-only Contract

## Purpose

QA-only 在真实运行边界检查需求并交付问题报告，业务代码、测试、配置、文档、TODOS.md 和 Git 状态保持不变。检查结果使用现有 QA 运行、报告、证据与 Ledger，owner 为 `qa-only`。

QA 与 QA-only 都可以独立运行，可以没有 Plan。只报告请求使用本入口；需要修复或初始化测试框架时交给 QA，由用户明确选择。推荐上游提供检查依据，历史通过不替代本轮执行。

## Governing Rules

- 与 [QA Contract](qa-doc.md#shared-inspection-duties) 共同承接检查模式、六阶段、页面检查、复现确认、报告和真实产物消费，各自保持自己的权限。
- 固定结构和读写边界沿既有 TS、CLI 和严格 reader；语义要求、实际覆盖及用户批准分别核对。实际输入或返回结果不满足所属合同的完整要求时，报告具体错误并停止依赖。
- 使用现有前言、占位、生成器和分段构建。公共动态构建保持封版；本合同规定业务阶段中的调用与消费。
- DESIGN.md、TODOS.md 位于业务项目根目录；运行及其他项目产物使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/`。正式路径、运行身份和持久格式由既有命令确定。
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
| Implement | [Workflow Handoffs](implement-doc.md#workflow-handoffs) | 实际需求、代码及验证限制，实施完成不等于当前检查通过 |
| Review | [QA Input](review-doc.md#qa) | 交准确 owner、run 和报告，消费者自行核对当前性 |
| Ship | [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact)、[Shared QA Methodology](scripts/resolvers/gen-qa-methodology.md) | 消费 Ship 交付的四节清单；历史只报告结果只作辅助，Ship 自行执行有界验证 |

## Inputs and Outputs

| Material | Identity and location | Consumption |
|---|---|---|
| 直接需求、目标、范围和许可 | 当前请求与本轮准确决定 | 必需；确定实际预期、环境及副作用边界 |
| 正式 Plan | 生产者的规范项目路径与文件名 | 可选；`parax-plan.ts read-published` 返回完整九字段 |
| 独立 CASE | `projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md` | 从准确 Plan 文件名取得身份，核对普通链接及完整 approvedMockups |
| 工程 QA 清单 | `projects/<slug>/<user>-<branch>-eng-review-test-plan-<datetime>.md` | 经生产者 `parax-test-plan.ts read <file.md>` 读取四节内容 |
| Ship QA 清单 | `projects/<slug>/<user>-<branch>-ship-test-plan-<datetime>.md` | 同一 read 校验来源、规范文件名及完整四节；不是执行结果 |
| 设计与选定历史材料 | 根 DESIGN.md、Plan 图片、成品、报告、旧 QA run | 各用所属 reader，按实际相关性消费 |
| 当前 checkout | 实际仓库、HEAD、工作树和 Git 状态 | 读取现有工作作为本轮起点，并保持该状态 |
| 本轮运行与报告 | `projects/<slug>/qa-runs/<uuid>/run.json`、同目录 `report.md` | owner=qa-only；初始化创建报告、持续更新、最后封存同一路径 |
| 永久证据 | 同一 run 的 `evidence/executions/`、`evidence/visual/` | 实际结果、脱敏输出和本轮图片 |
| QA Ledger | 项目目录的既有 `<branch>-reviews.jsonl` | 正式结果及 currentness 后，经 writer 保存 type=qa、owner=qa-only |
| TODO 与经验 | 根 TODOS.md 的 check 返回；既有经验接口 | TODO 只读，经验按既有规则检索和保存 |

## Execution Flow

```text
入口 → 公共前言 → 基线分支 → Section index → Setup
  ├─ 目标、预期、范围或许可不明 → 取得决定；未决定停相关执行
  ├─ 已有未提交工作 → 保留原状态，明确本轮实际检查的内容
  ├─ 请求修复或测试初始化 → 保存现有结果，按明确选择交 QA；当前入口保持只报告
  └─ 范围明确 → 选择检查模式
       ├─ Full → 系统检查选定范围
       ├─ Quick → 核心冒烟，保留明确要求及 CASE 检查
       ├─ Diff-aware → 准确差异及邻接入口；有页面但定位不清做 Quick，纯非页面走真实边界
       └─ Regression → 准确 finalized 基线，按 Full 检查后比较；读取失败或不可比停比较依赖
  → Browser 与已有测试准备
       ├─ 非页面 → 使用 command/http，不造页面证据或评分
       ├─ 需要 Browser → status；不可用停 Browser 路径，提示既有 setup
       ├─ 已有测试和明确命令 → 只运行符合 checkout 只读边界的检查
       ├─ 命令或副作用不明 → 确认；不能安全执行的边界为 UNVERIFIED
       └─ 没有测试框架 → 报告限制，推荐 QA 初始化，继续仍可执行的检查
  → 经验检索 → TODO check → 完整输入
       ├─ 经验读取失败 → 按公共规则停止，不当空历史
       ├─ TODO missing → 继续；坏文件或读取失败 → 停待办依赖并报告
       ├─ 公共选择结果允许独立继续 → 直接需求，既有 null 分支
       ├─ 工程或 Ship 测试清单 → 同一 read 校验来源、规范文件名及四节；真缺席继续，坏文件或来源不符停依赖
       ├─ Plan 待选／测试清单多相关候选 → 按所属规则选择；未决定停选择依赖
       ├─ 准确 Plan → 完整快照、工程要求及独立 CASE
       │    ├─ CASE 文件和引用都无 → NOT_PROVIDED，继续已有要求
       │    ├─ CASE 存在 → 完整读取，核对链接、结构及全部批准图，报告未收尾也读取
       │    └─ 错链／缺文件／不可读／结构或关联错误 → 停 CASE 依赖
       ├─ 可选上游未做／产物真缺席 → 使用已有要求并说明限制
       ├─ 所需正式结果未发布／材料坏或冲突／预期未定 → 停相关依赖并交所属方
       ├─ 设计系统真缺席 → 继续；缺图 → 视觉比较未验证，文字与行为仍可检查
       └─ 选定成品／报告 → 严格读取，作为输入或线索
       ├─ 清单需修订 → 按generatedBy交工程评审或Ship；Ship先交接，明确完整调用后才取得实际新路径
  → Phase 1 Initialize：help → list/read → 准确运行
       ├─ 多个可恢复候选 → 选择；未决定停恢复
       ├─ 同 owner 的准确 open、输入及 checkout 均未变 → 读原报告和记录，补未完成步骤
       ├─ 输入或 checkout 已变化／finalized／其他 owner → 新检查使用新 owner=qa-only 运行
       ├─ 新建 → init 返回身份 → 同一固定模板创建 report.md
       │    └─ 确认仅初次创建失败且尚未执行 → 只补创建
       └─ help／列表／reader／init／报告创建或读回失败 → 停依赖，保留诊断
  → Phase 2 Authenticate：真实会话与落点
       └─ 登录／SSO／2FA／CAPTCHA 受阻 → handoff/resume；未恢复则等待或 UNVERIFIED
  → Phase 3 Orient：真实入口、初始状态、框架和导航；页面采集初始截图及 viewport
  → Phase 4 Explore：按依赖顺序执行所选边界，实际检查的各页面均采集视觉检查所需截图
       ├─ Full → 按 QA Page Exploration Checklist 实际检查，包括表单边界、导航、状态、响应式和获准认证状态
       ├─ Quick → 核心冒烟；明确要求及 CASE 仍实际检查
       ├─ 已识别适用框架 → 按 QA Framework Checks 完整逐项检查，受阻项说明未验证原因
       ├─ 框架未识别／不适用 → 继续通用页面检查，说明专项覆盖范围
       ├─ 实际断言成立／不成立 → PASS／FAIL
       ├─ 不能安全执行／真实不适用 → UNVERIFIED／NOT_APPLICABLE
       ├─ 正式视觉比较 → 准确目标、CASE 状态、viewport 和截图；保留 0／2／3
       ├─ 工具传输／启动失败 → 公共限定重试；确定性错误先处理原因
       └─ 记录保存失败 → 保留已有证据，停依赖
  → Phase 5 Document：与执行穿插，初次观察和证据立即写入同一报告
       ├─ 产品异常且安全获准重复 → 同样条件再确认一次
       │    ├─ 再次出现 → 保存两次结果和复现步骤，同一问题只计一次
       │    └─ 未再现 → 保留两次结果及原 FAIL，说明尚未稳定复现
       ├─ 不能安全重复／许可不足／确认受阻 → 说明未完成确认
       └─ 报告更新或读回失败 → 停依赖并保留记录，只补未完成保存
  → Phase 6 Wrap Up：完整报告、严重程度数量、主要问题、console 及适用页面评分
       ├─ 观察不足／评分口径不明 → 说明限制并澄清，不编造分数
       └─ Regression → 比较真实已修、新增、仍在、未验证及评分变化
  → ending checkout
       ├─ checkout 改变 → 停依赖，保留原运行、报告和差异，由用户处理
       └─ checkout 未变 → finalize
            ├─ 0 PASS／2 FAIL／3 UNVERIFIED 且输出合法 → 已封存
            └─ 其他退出／输出缺失或非法／中断 → 保留报告、证据、输入和诊断，read 准确 run
                 ├─ 确认 finalized → 保持封存
                 ├─ 确认 open → 按原恢复规则只补未完成步骤
                 └─ 不可读／无法确认 → 停依赖并说明结果未确认
       → 已确认封存 → check-current
            ├─ current=true／false → 如实写 QA Ledger 并读回 → 经验 → 交接
            ├─ currentness 命令失败或结果非法 → 停 Ledger 依赖，保留正式结果
            └─ Ledger／经验保存失败 → 只补未完成保存，不重跑已完成检查

各阶段实际页面交互 → 每次之后读取 console
  ├─ 成功 → 保存新增错误和对应动作，页面未显示的 JS 错误也作为发现
  └─ 失败 → 保存诊断，按证据失败规则处理，不称没有错误
实际截图产出 → Read 逐张查看并展示，响应式多图全部处理；读取或展示受阻说明限制
运行中 checkout 改变 → 停依赖并保留原运行及差异，由用户处理；后续新检查用新运行
上游要求需要修订 → 交准确输入、问题和停点；明确转交后由所属 Skill 处理
  └─ 返回 → 重读准确正式输入，变化则新建，保留旧记录
中断／取消 → 保留报告和执行记录；恢复先读原报告，损坏或缺失停依赖
  └─ 明确删除准确 open → 既有 discard；finalized 保留
公共接口与产物合同冲突 → 报准确缺口，停止依赖
```

## Entry and Read-only Boundary

先确认只报告需求、预期、目标、环境、范围和许可。已有未提交文件属于本轮初始状态，明确实际检查的是哪个 checkout；源码、配置和测试可以为入口、启动命令和断言提供依据。QA-only 保持业务 checkout 和 Git 状态不变，不提交、暂存、撤回或覆盖已有工作。

通过 `BASE_BRANCH_DETECT` 消费真实基线，再使用实际 Git 差异和提交意图定位范围。Git 或 merge-base 失败必须报告，不能当空差异。需要改变源码、测试、配置、文档或待办时，保存现有结果并交由有相应权限的入口；QA-only 的运行 owner 始终保持 qa-only。

目标发现只检查当前项目的 local/test 环境；外部目标由用户明确指定。生产或不确定目标默认非变更读取。表单提交、写 API、消息、付款、迁移、删除和其他真实副作用需要目标特定的明确许可；这项许可不放宽 checkout 只读边界。不能安全执行的必需检查为 UNVERIFIED。

使用文档、配置和真实就绪信号确定启动与检查命令。命令未知先确认；可能写业务 checkout 且无法沿已有选项保持只读的命令不执行，将受影响检查记为未验证。模型不改项目配置或重写命令来掩盖副作用。

检查模式沿 [Inspection Modes](qa-doc.md#inspection-modes)：提供目标时默认 Full；功能分支无目标或用户明确要求时 Diff-aware；Quick 限核心冒烟和首页及至多五个主要导航目标，明确需求和正式 CASE 仍需覆盖。Regression 使用准确旧 finalized run，先按 Full 检查当前范围再比较；读取失败或范围不可比时停止比较依赖。

## Browser and Test Preparation

页面范围使用既有 `parax-browser.ts status`、Profile、daemon 和操作能力。不可用时停止 Browser 路径并说明 setup 指引，其他不依赖 Browser 的边界可继续。纯非页面范围使用真实 command/http。

先读业务项目 CLAUDE.md、TESTING.md、真实配置、声明脚本、Make target 和现有测试，包括源码内测试。有测试基础时沿用适用且明确的命令；命令不明先确认。没有框架时，在报告摘要说明缺少测试基础，推荐由 QA 初始化，继续可执行的 Browser、HTTP 或既有命令检查。QA-only 不安装依赖、生成测试或改动 CI、测试说明和拒绝标记。

认证复用真实可达的现有会话。受阻时沿既有 handoff/resume，用户完成后再验证实际恢复；不能以登录页可见当业务页面可达。凭证不进入 Plan、CASE、命令参数、报告、截图或证据；认证文件不由本入口读取、复制或修改。获准 Cookie 导入仍服从既有目标和认证边界。

准备完成后执行 `PRIOR_LEARNINGS`；空结果与读取失败分别处理。随后通过 `TODOS_POLICY:read` 的 check 返回理解相关 open 项，completed 只是历史；missing 是正常缺席，坏文件或读取失败停止待办依赖并报告。整个入口只消费 TODO，不新增、标注或完成条目。

## Inputs and Partial Upstream Work

完整采用 [Consume the Inputs](qa-doc.md#consume-the-inputs) 的来源选择与语义消费规则；只报告权限按本合同执行。下面的分支均在初始化前处理。

| Input state | Handling and consumption |
|---|---|
| 公共选择结果允许独立继续 | 使用既有 planPath=null，从明确需求设计真实断言，保留真实缺席或错误说明 |
| 需要选择 Plan | `PLAN_SELECTION_POLICY:standalone` 选择一次；选择、相关性、缺席和失败处理均消费 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) 的结果 |
| 准确 Plan／只有部分评审 | 读取正式完整九字段，使用适用需求、验收、工程约束及两类失败模式；任务列表不是全部需求 |
| 可选上游没有做／真正缺少产物 | 从已有 Plan 或直接需求继续，说明本次证据和覆盖限制 |
| 必需预期未定／选定材料损坏或冲突／正式结果未发布 | 停止依赖该输入的检查，报告准确问题，不自行换源或当作缺席 |
| 独立 CASE 文件与引用都无 | NOT_PROVIDED，继续验证已有要求，不声称正式 CASE 覆盖 |
| 独立 CASE 存在／报告未收尾 | 按准确 Plan 文件名取得同一 CASE，全文读取，核对普通链接、结构和完整 approvedMockups 集合 |
| CASE 错链、引用目标丢失、不可读或关联错误 | 停 CASE 依赖；完整图片集合不先过滤，每个场景、每个 Then 对应真实断言 |
| 工程或 Ship QA 清单存在／多候选／缺席 | 显式或准确交接路径优先；同一 reader 校验文件名和 generatedBy 并读取四节，核对实际相关性，多相关候选由用户选；真缺席继续已有要求 |
| 根设计系统／Plan 设计 | `DESIGN_SYSTEM_POLICY:consumer` 只读适用根文件与同一 Plan 节点；根文件真缺席可继续，坏文件停相关依赖 |
| Plan 图片缺失 | 正式视觉比较为未验证，仍可执行不依赖图片的文字和行为检查 |
| 明确选定 HTML／Design Review 报告 | 经 finalized read／audit report-read 读取真实源码或正文，只作预期材料或问题线索 |
| 既有 Implement／Review／QA 结果 | 使用实际交付作为线索或准确旧基线，重新验证当前范围 |

工程和 Ship 两种测试清单的选择及读法完整引用 [Test Plan Context](qa-doc.md#test-plan-context)；QA-only 不代写、不改来源，也不因收到清单就自动执行其生产者。测试清单的 Affected Pages/Routes、Key Interactions to Verify、Edge Cases、Critical Paths 必须实际用于检查；非页面入口按真实 API、CLI、worker 或库边界理解。CASE、设计批准、工程要求和正式发布仍由所属生产者负责。

需求或材料本身需要修订时，保留具体冲突与证据，停止受影响断言；明确转交对应上游后，由该 Skill 取得自己的批准并交付。测试清单按generatedBy分流：工程来源交工程评审，Ship来源先交准确清单与冲突，完整Ship调用由用户另行明确请求，权限和正式返回沿 [Planning Problems and Return](qa-doc.md#planning-problems-and-return)。返回时读取准确正式结果；输入改变后用新的只报告运行，旧报告和证据保留。无 Plan 的直接运行不会因此被强制改成规划链。

## Six-phase Inspection

### Phase 1 Initialize

首次 runtime 调用前读一次 help，使用真实命令和字段。通过 list/read 选择同 owner 的准确 open run；多个候选先选定。恢复要求需求、Plan、独立 CASE、Design、目标、范围及 checkout 一致，先读同一报告和已有记录，只补未完成步骤。其他 owner、输入或 checkout 已变化、finalized 均使用新的 owner=qa-only 运行，不改旧身份。

新运行由 init 返回 runDir/runId，并按 [QA Report](qa-doc.md#fixed-report) 在同一路径创建八节 report.md。open 阶段填写已知事实和未完成事项。确认只是初次报告创建失败且尚未开始执行时，只补创建；其他恢复遇到报告缺失、损坏或不可读时停止依赖，保留诊断。临时执行输入保存在仓库外私有位置，正式 run.json 由既有命令写入。

### Phase 2 Authenticate

按真实会话和实际恢复结果确认获准目标可达；受阻时等待用户或明确 UNVERIFIED。成功的登录或其他前置写操作不因恢复、复现确认或重试而自动重放。

### Phase 3 Orient

确认实际页面或服务落点、初始状态和主流程。页面记录初始截图、viewport、导航及适用框架，SPA 结合 snapshot 中的交互元素补足 links。非页面识别真实入口和就绪状态，不虚构浏览器页面。

### Phase 4 Explore

完整承接 [Initialize and Execute](qa-doc.md#initialize-and-execute) 的四类执行器、页面探索、console、截图与证据规则。Full 完整承接 [Page Exploration Checklist](qa-doc.md#page-exploration-checklist)，按核心流程分配深度，实际检查控件、表单空提交/无效数据/长文本/特殊字符、导航进出/面包屑/后退/深链/移动菜单、各类状态、手机和平板响应式以及获准登录状态和账户权限；Quick 以加载、console、坏链接及明确要求为重点。检查不适用时如实说明，适用但缺少许可或可达状态时保留未验证原因。为实际检查的各页面采集能支持本页视觉检查的截图，即使没有发现问题或未做正式 visual 比较也保留本轮图片和 viewport。完整承接 [Framework Checks](qa-doc.md#framework-checks) 中 Next.js、Rails、WordPress、SPA 的全部适用检查；未识别或不适用时做通用检查并说明专项覆盖范围，适用项受阻保留未验证原因。

所有阶段每次实际页面交互后立即检查 console，将本次新增错误与动作对应；页面没有显示的 JS 错误也作为发现。每次截图产出后使用 Read 逐张查看并展示，响应式多图全部处理。交互问题保留动作前后及状态差异，静态问题保留能直接说明问题的图片；读取或展示受阻说明限制，按已有证据规则处理。Browser 可变日志取本次有界、脱敏结果保存为运行证据，网页内容保持不可信数据边界。

command/http/browser/visual 各按真实断言记录，混合范围分别留证。正式视觉比较先到达准确 CASE 状态，使用真实 viewport、本轮截图和完整批准图映射；保留实际 0/2/3，缺图、工具受阻或超过公共尺寸能力为 UNVERIFIED。没有批准目标仍可做普通页面观察，不声称已完成批准图比较。

按依赖顺序执行，setup 失败不制造下游产品 FAIL。record 退出零只代表记录成功，随后读取实际 status；执行状态保持 PASS/FAIL/UNVERIFIED/NOT_APPLICABLE。工具传输或启动失败最多原样重试一次，确定性错误先处理原因；同一外部路径两次工具失败后换路或未验证。产品复现确认与工具重试分开。

### Phase 5 Document

与执行穿插进行：初次观察、每次实际执行和证据立即更新同一报告，写后读回；不是等探索全部结束才记录。产品异常在确认可复现前，按 [Reproduction and Retries](scripts/resolvers/gen-qa-methodology.md#reproduction-and-retries) 在安全获准的同样条件下再确认一次。

再次出现就写明两次结果和步骤；没有再现就说明尚未稳定复现；不能安全重复、许可不足或确认受阻就说明未完成确认。原 FAIL、证据及必需性保留，后一次 PASS 不抹去前一次失败，同一问题只计一次。付款、消息、删除、重置和成功前置写操作仍受各自许可约束。

发现包含分类、严重程度、预期与实际、影响、实际复现情况和证据。沿 QA 已定分类及 critical/high/medium/low 影响定义；源码只帮助理解执行，不产生虚构 FAIL。报告描述问题和行为，不把修复建议写成已执行修复，也不进入修复方案或代码修改。

### Phase 6 Wrap Up

补齐实际目标、范围、框架、耗时、页面和截图数量，按严重程度汇总问题数量及总数，列至多三项最严重问题和 console 汇总；没有发现如实记零。评分与权重完整沿 [Final QA, Report and TODOs](qa-doc.md#final-qa-report-and-todos)，仅用于实际检查的页面；观察不足或 console 恰好十条的口径不明时保留实际数据并澄清，不编造总分或改变机器状态。

Regression 比较准确旧 run 与本轮的真实已修、新增、仍在、未验证及评分变化。通过内容和证据识别同一问题，不只比编号；旧问题已不出现不表示本轮实施了修复，当前运行也不重演旧修复历史来凑执行记录。不可比或现有接口无法表达真实比较时停止比较依赖并说明限制。

使用同一八节报告：Fixes and Regression 如实说明本轮未修复及适用的旧基线比较，Deferred Work 记录未解决问题和原因，TODO 保持只读；open 阶段说明停点，封存时 Final Status 的首个正文值与机器终态一致。报告完整内容向用户展示，路径不能替代结果正文。

## Finalization and Handoff

执行结束后由既有命令捕捉 ending checkout，核对 HEAD、refs、本地 Git 配置、index、tracked 和已有 untracked 内容与初始化状态。运行中发现变化就停止依赖并保留差异；不自行 reset、clean、stash 或覆盖。由用户处理后，变化的当前代码使用新只报告运行，旧 run 和证据保留。

全部适用检查及报告完成后 finalize：0 为 PASS，2 为 FAIL，3 为 UNVERIFIED；其他退出、缺少合法输出、结构校验失败或中断时，保留报告、证据、输入和诊断，用既有 read 核实准确 run：确认 finalized 就保持封存，按下述 currentness、Ledger 和交接规则只补未完成消费；确认 open 才按原恢复规则补未完成步骤；不可读或无法确认则停止依赖并说明结果未确认。已封存运行不改回 open，不重跑已完成业务。整轮至少有一个必需边界，真实未执行不能以全 NOT_APPLICABLE 取得 PASS。封存完成后，报告和 run 沿既有只读规则交付。

对准确 run 执行 check-current。退出 0 且合法 current=true，或退出 3 且合法 current=false，才可作为实际结果消费；命令失败、输出缺失或结构错误停止 Ledger 依赖。过期结果说明原因，不作为当前通过；远端目标版本未知时如实说明，不能冒充本地提交。

经 `parax-review-log.ts write` 写既有 type=qa 行：owner=qa-only，run_id 为准确 run ID，qa_result 为实际终态，PASS/FAIL/UNVERIFIED 分别对应 clean/issues/unverified；unverified 来自必需且仍为终态的未验证记录，current 用真实结果。有 Plan 仅写准确 basename，无 Plan 省略 plan 字段。时间与提交由 writer 取得，写后严格读回准确 run ID。

Ledger 或经验保存失败只处理未完成写入，保留正式 QA 结果。`CAPTURE_LEARNINGS` 在实际结果及 Ledger 处理后按既有规则执行；保存失败如实说明。取消或中断保留运行、报告和证据；只有用户明确要求删除准确 open run 才使用 discard，finalized 保留。

交付准确 run、owner、报告、输入来源、目标及已知版本、覆盖、发现、未验证和 checkout/currentness 结果。需要修复或框架初始化时推荐 QA；用户明确选择后交准确问题和证据，由 QA 使用自己的运行和权限。请求改变时先保存现有结果，能合法封存就封存，否则交接准确 open 停点。Review 自行读取准确产物及 currentness，Ship 自行执行有界验证；只报告结果不授予代码或发布准入。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 目标／预期／许可未定 | 先取得决定 | Setup 核对准确范围和副作用 | 未决定停相关执行 |
| 已有工作区改动 | 保留作为起点 | 读取真实 checkout，不提交或暂存 | 结果指向实际被检查状态 |
| 请求修复／初始化 | 保存现有结果，按明确选择交 QA | 合法时封存，否则交准确 open 停点 | owner 不改名，无未获准项目写入 |
| Full／Quick／Diff-aware | 沿共同模式检查 | 默认条件、准确基线、核心冒烟或相关入口 | 明确要求与 CASE 不漏，非页面不造 Browser |
| Regression | 准确旧 finalized run 作比较 | 当前 Full 后对照真实问题和评分 | 不可比停依赖，不重演旧错误，不冒称本轮修复 |
| Browser 不可用／非页面 | 停 Browser 路径／使用真实边界 | status、setup 指引或 command/http | 未启动不当产品 FAIL |
| 测试基础存在／命令不明／没有框架 | 沿用只读检查／确认／报告并推荐 QA | 读实际配置和测试，检查命令副作用 | 不安装或改配置，不能安全执行为 UNVERIFIED |
| 经验读取失败／TODO missing 或错误 | 沿公共规则停止／继续／停待办依赖 | search 与 check 的实际返回 | 不当空历史或空清单，TODO 全程只读 |
| 无 Plan／部分上游／真缺席 | 从直接需求或已有正式材料检查 | null 分支或完整 strict read | 不强制补跑上游，不伪造覆盖 |
| Plan 待选／清单多候选 | 按所属规则准确选择 | 显式或携带路径优先，清单核对内容 | 未决定停选择，不以 mtime 代选 |
| 坏材料／冲突／必需预期未定／未发布 | 停相关依赖，交所属方 | 准确输入、错误和停点 | 不换源或当缺席，返回后重读，变化新建 |
| CASE 真缺席／存在／错误 | NOT_PROVIDED／完整消费／停依赖 | 准确 Plan 对应文件、普通链接、完整批准图 | 未收尾也读，每个 Then 对应实际断言 |
| 工程或 Ship 测试清单缺席／存在／reader 失败或来源不符 | 继续已有要求／消费四节／停依赖 | 同一 read、来源与文件名、真实相关性和准确入口 | 不代写、不改名、不自动调用生产者，不把接口失败当缺席或清单当执行结果 |
| 工程或Ship测试清单需修订 | 按准确来源交实际生产者 | 工程来源交工程评审；Ship来源只先交接，另有明确请求才运行完整Ship | 准确新路径返回后核对输入，清单纠错不授权完整发布 |
| 设计缺席／缺图／选定成品或报告 | 继续适用检查／视觉未验证／严格读取 | consumer 与所属 reader | 历史图片和源码不当本轮运行证据 |
| 多 open 候选／准确可恢复 open | 选择／读原报告后补未完成 | 同 owner、输入与 checkout 一致 | 不重放成功写操作 |
| 输入或 checkout 变化／finalized／其他 owner | 新运行 | init owner=qa-only，旧记录保留 | 不改旧身份、不复用其他 owner |
| 初始化报告创建失败／既有报告坏或丢失 | 确认未执行才补创建／停依赖 | 同一路径及实际诊断 | 不覆盖旧报告，不重开运行掩盖保存失败 |
| 认证可达／受阻 | 真实会话／用户接管 | handoff/resume 及实际落点 | 无凭证泄露或假可达 |
| 断言成立／失败／不能执行／不适用 | 保留四种实际状态 | 对应 executor、record 与断言 | CLI 成功不等于业务通过，依赖失败不制造产品 FAIL |
| Full 逐页检查／Quick／不适用或受阻 | 完整实际操作／核心冒烟／说明范围和限制 | 承接 QA Page Exploration Checklist 的全部适用项及表单、导航边界 | 不扩大目标许可，受阻不冒充边界覆盖 |
| 页面实际交互／console 读取失败 | 每次之后检查／保留诊断 | 保存新增错误与动作 | 无可见错误不等于无 JS 错误，读失败不当空 |
| 初始页面／逐页检查／截图展示受阻 | Orient 和 Explore 实际采集，逐张展示／说明限制 | 初始图及各检查页面图片保存为本轮证据，真实 viewport，Read 全部响应式输出 | 无发现也采集，采集或读取失败按证据规则处理，不漏图、不只列路径 |
| 适用框架／未识别或不适用／受阻 | 完整专项检查／通用检查并说明范围／保留未验证原因 | 按 QA Framework Checks 承接四类框架全部适用项 | 保持实际目标、权限和性能预算，无凭空专项通过 |
| 正式 visual／缺输入或能力 | 准确比较／UNVERIFIED | CASE 状态、完整映射、本轮截图、viewport、0/2/3 | 模型不改判，批准图缺失不造通过 |
| 工具失败／产品异常 | 限定工具重试／安全获准时再确认一次 | 两种目的分开，成功写操作不重放 | 真实 FAIL 不因次数改状态 |
| 再次出现／未再现／不能确认 | 保存两次结果／说明不稳定／说明限制 | 各次执行对应同一发现，报告即时更新 | 原 FAIL、证据和必需性保留，问题只计一次 |
| 命令、记录、报告保存或读回失败 | 停依赖并保留成功部分 | 只补未完成步骤 | 不从回忆或输入 JSON 编造成功 |
| 分数不明／缺观察／无发现 | 澄清／说明限制／如实记零 | 原权重、实际数量和观察 | 不造总分、不覆盖机器状态 |
| 运行中 checkout 改变 | 停依赖，保留原运行、报告和差异，由用户处理 | 既有只读校验及诊断；后续新检查使用新运行 | 不 reset、clean、stash 或覆盖现场 |
| finalize 0/2/3／其他异常 | 合法终态保持封存；异常先 read 准确 run | 同一报告与运行；确认 finalized 只补已有消费者步骤，确认 open 按原规则恢复，不可读或无法确认则停依赖 | 八节完整，至少一个必需边界；finalized 不改回 open，不重跑已完成业务 |
| current true/false／非法或失败 | 如实消费／停 Ledger 依赖 | 实际退出、JSON 与检查范围 | 旧 true 不沿用，目标版本不编造 |
| Ledger／经验保存失败 | 只补保存 | writer、严格读回和既有经验接口 | 不删正式 run、不重跑已完成检查 |
| 中断／取消／删除请求 | 保留／保留／仅明确指定的 open | 原报告与执行证据、既有 discard | finalized 保留，恢复不重放成功副作用 |
| 公共接口与合同冲突 | 报缺口并停依赖 | 生产者严格 reader 和既有运行接口 | 停止不是接通成功 |
| 下游交接 | 准确结果及权限分别交接 | QA、Review、Ship 按各自合同消费 | 不自动修复或取得发布准入 |

## Shared Building Blocks

| Existing capability | Invocation | Contract |
|---|---|---|
| PREAMBLE | tier 2 / qa-only，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| BASE_BRANCH_DETECT | 前言后、实际差异前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| SECTION_INDEX:qa-only / SECTION | 基线后展示；准备和执行触发点完整读取 | [Sections](scripts/resolvers/gen-sections.md)，沿 intake、execute-and-report 两段 |
| PRIOR_LEARNINGS | Browser 与已有测试准备后、输入及初测前 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| PLAN_SELECTION_POLICY:standalone | 完整输入消费时选择一次 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) |
| DESIGN_SYSTEM_POLICY:consumer | 适用设计输入准备 | [Design System](scripts/resolvers/gen-design-system-policy.md) |
| TODOS_POLICY:read | 准备时理解相关 open 项 | [TODO Policy](scripts/resolvers/gen-todos-policy.md) |
| QA_METHODOLOGY:baseline | 完整输入确定后，创建或恢复运行并执行 | [QA Methodology](scripts/resolvers/gen-qa-methodology.md) |
| CAPTURE_LEARNINGS | 真实结果与 Ledger 处理后 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

主模板保持薄入口与完整阶段顺序。intake 承载范围、只读准备和上游输入；execute-and-report 完整承接六阶段、逐次 console、全部截图展示、报告和收尾。Claude 按触发点读取完整生成分段，其他宿主内联同源正文；前言和生成器内部沿独立合同。

Frontmatter 保留 qa-only、tier 2 和现有版本归属，描述只报告的真实四类边界。使用 Bash、Read、Write、AskUserQuestion；WebSearch 仅用于获准检查所需的公开资料，不据此增加安装、修复或认证动作。工具缺失按实际依赖说明限制。各宿主由既有主构建器生成，分段实际执行情况在收尾核对。

## Reference Alignment

参考根目录为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`，下列路径相对该目录，仅作为合同依据。

### Flow and Artifact Pairing

| Reference | QA-only responsibility | Allowed difference |
|---|---|---|
| qa-only/SKILL.md.tmpl:1-30 | 前言、入口与只报告定位 | ParaX tier 2；去掉角色叙述，真实四类执行边界 |
| :32-55 | 目标、模式、范围、认证及 Browser 准备 | 固定项目产物目录、已有 Browser；已有 checkout 保留 |
| :59-72 | 经验及工程、Ship 两种测试清单在初测之前 | 完整 Plan、独立 CASE、测试清单和设计按生产者合同消费 |
| :76；qa/sections/qa-patterns.md:3-58 | Full、Quick、Diff-aware、Regression | 准确基线及真实非页面入口，既有严格 run 作为旧基线 |
| qa/sections/qa-patterns.md:64-112 | Initialize、Authenticate、Orient | 同一 run/report 初始化、现有会话及真实接管恢复 |
| :114-171 | Explore、即时 Document | 各自既有分段承接业务，公共执行器保存真实结果；获准安全范围 |
| :173-261 | Wrap Up、分级、评分、基线和适用框架 | 同一八节报告；纯非页面不造评分，歧义与限制如实报告 |
| :266-279 | 复现确认、凭证保护、逐次 console、截图展示 | 已定非页面业务以真实输入输出留证；源码帮助定位入口，不充当执行 |
| qa-only/SKILL.md.tmpl:80-105 | 完整报告、截图和跨会话结果 | 固定 run/report/evidence 及已有 QA Ledger，不以源码或路径清单替代结果 |
| :109 | 实际结果后保存经验 | 既有 CAPTURE_LEARNINGS |
| :111-114 | 只发现与报告；无测试框架时提示 QA | 只读项目和 Git；完整只报告权限由既有 owner 校验配合 |

### Placeholder and Generator Pairing

| Reference placeholder | ParaX binding | Stage |
|---|---|---|
| PREAMBLE → generatePreamble，tier 4 | PREAMBLE → genPreamble，tier 2 | 入口 |
| BROWSE_SETUP → generateBrowseSetup | 既有 Browser status、会话与 setup 指引 | Setup |
| LEARNINGS_SEARCH → generateLearningsSearch | PRIOR_LEARNINGS → genPriorLearnings | 准备后、初测前 |
| SLUG_EVAL / SLUG_SETUP | 公共前言已有 slug 与项目目录 | 输入发现及固定产物路径 |
| QA_METHODOLOGY → generateQAMethodology | QA_METHODOLOGY:baseline → genQaMethodology；两份既有 SECTION 的业务正文 | 六阶段；业务顺序由本合同接线 |
| LEARNINGS_LOG → generateLearningsLog | CAPTURE_LEARNINGS → genCaptureLearnings | 结果之后 |
| 参考差异检查中的基线职责 | BASE_BRANCH_DETECT → genBaseBranchDetect | 实际 diff 前 |
| ParaX 正式 Plan 输入 | PLAN_SELECTION_POLICY:standalone → genPlanSelectionPolicy | 输入阶段 |
| ParaX 设计输入 | DESIGN_SYSTEM_POLICY:consumer → genDesignSystemPolicy | 适用材料准备 |
| 参考已知问题检查 | TODOS_POLICY:read → genTodosPolicy | 准备阶段只读 |
| ParaX 分段读取 | SECTION_INDEX:qa-only → genSectionIndex；SECTION:intake / execute-and-report → genSection | 相应触发点完整读取 |

### Command Pairing

| Reference command or responsibility | ParaX command or capability | Consumption |
|---|---|---|
| git diff/log、运行目标识别 | parax-base-branch、Git 只读命令、项目真实启动与检查命令 | 准确基线、意图、入口及真实就绪 |
| ls -t/head 发现工程、Ship 测试清单及对话交付 | 同一 parax-test-plan read 校验两种来源 | 准确来源与内容相关性，不以时间证明归属 |
| ParaX 正式输入 | parax-plan read-published、parax-case-validate 及既有关联检查 | 完整 Plan、独立 CASE、全部批准图片 |
| ParaX 设计来源 | parax-design system check / approval read / finalized read / audit report-read | 适用或明确选定的实际产物 |
| 浏览器探测与 setup | parax-browser status、既有 setup 指引 | 消费实际 available 与原因 |
| goto/snapshot/links/console/viewport/screenshot/responsive/js、fill/click | 既有 Browser 操作、QA browser/http/command/visual 执行器、Read | 真实页面行为及获准副作用；逐次检查、逐图展示 |
| Cookie 导入与交互登录 | 既有 Profile、获准导入、handoff/resume | 真实会话及目标特定认证边界 |
| mkdir、模板复制、增量报告、baseline.json | parax-qa-run help/list/read/init/record/finalize/check-current，既有报告文件工具 | 初始化和持续更新同一路径；准确 finalized run 作基线 |
| ParaX 明确删除 open | parax-qa-run discard | 仅准确目标和明确决定 |
| 项目结果保存 | parax-review-log write/read | type=qa、owner=qa-only 与真实状态 |
| TODOS.md 的已知问题 | parax-todos check | 只用解析后的 content/open/completed |
| 经验检索与保存 | parax-learning search/log | 实际检索和保存结果 |

reader、执行器、报告、只读校验和 Ledger 按所属合同处理完整输入与实际返回；缺少必要材料、结构错误或执行失败时停止相应依赖并保留诊断。

## Verification

参考职责检查沿 `test/skill-validation.test.ts`、`test/gen-skill-docs.test.ts` 的结构与展开检查，语义沿 `test/skill-llm-eval.test.ts`，实际只报告行为沿 `test/skill-e2e-qa-workflow.test.ts`。先核实对应测试的真实职责，再使用相同证据类型。

| Coverage | Required verification |
|---|---|
| 两入口共同业务 | 两份合同、参考全文、全部占位、绑定生成器、调用命令和前言等级逐项配对；相同检查在两份执行分段均可达 |
| 正文、图、表 | 每个分支的处理、执行和失败出口一致；方案引用落实为完整业务正文 |
| 只报告与目标副作用 | 已有 dirty checkout 保留，源码/配置/测试/文档/TODO/Git 不变；目标授权不能放宽 checkout 只读 |
| 上游组合 | 无 Plan、只有 Plan、部分评审、CASE 存在但未收尾、真缺席、错链、坏 reader、缺图、测试清单歧义、所需产物未发布 |
| 实际执行 | 四种边界及混合范围，准确断言、状态、认证与依赖失败；Orient 采集初始图、Explore 各检查页面无发现也取图，完整逐页实际操作、表单/导航边界、响应式/认证及框架专项，不适用或受阻说明限制；所有阶段逐次 console、全部截图 Read 展示 |
| 复现与报告 | 安全获准再确认一次、未再现或受阻、原 FAIL 保留、同一问题计数；同一报告初始化、增量写入和读回 |
| 恢复与保存失败 | 同 owner 的准确 open 恢复；输入、checkout、owner 不符或需对 finalized 开展新检查时新建；初次创建失败与已有坏报告区分；成功写操作不重放；finalize 异常后先 read，确认 open 才按原规则恢复，不可读或无法确认则停依赖 |
| 只报告收尾 | 无修复声明或 TODO 写入，真实评分及数量、旧基线比较、只读 checkout、finalize 0/2/3、currentness、Ledger 读回及失败只补保存；封存已成功但后续读回、输出或进程异常时，经 read 确认后保持 finalized，只补未完成消费，不重跑已完成业务 |
| 下游与措辞 | 准确结果交 QA/Review/Ship，权限不继承；实现正文说明实际动作与边界，清理无关排除说明及因此失去生产消费者的遗留内容 |

静态审查不是产品运行验收。实施阶段先做本合同定向免费验证；Browser、全量和付费 E2E 另按明确授权执行。完成按同一版代码的免费及获准付费各两轮完整通过确认，未执行、失败、跳过和超时如实记录。
