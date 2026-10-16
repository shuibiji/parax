# Ship Contract

## Purpose

`/ship` 检查当前交付范围，完成测试、覆盖审计、发布前评审、版本与变更说明、提交、推送及 PR/MR 交付。终点是实际交付到代码托管平台的 PR/MR，不是合并、部署或应用商店发布，也不把需求标成内部“已完成”。

本入口可以独立运行。有正式 Plan 时核对完整需求和实际存在的独立 CASE；没有 Plan 时依据用户要求、实际改动和项目规则完成检查，不要求先补跑规划链。已有 Review、QA 或设计报告是本轮输入，不能代替 Ship 对当前代码和最终发布状态的核对。

## Governing Rules

- 固定目录、命名、Markdown 节点、JSON/JSONL 字段、状态及正式读写归对应 TypeScript 能力；模型负责理解、判断和用户决定的语义，不手工修补正式记录。
- 公共前言使用 tier 2，公共动态构建按独立合同和既有接口引用。产物身份和正式读写由所属能力管理。
- 正式 Plan、CASE、设计报告、测试清单和 QA run 各有生产者。读取失败、内容冲突、接口不满足合同不是“没有产物”，停止依赖该输入的步骤并报告准确原因。
- 正常 `/ship` 请求授权约定的普通交付动作；项目或本轮明确限制优先。保护分支、行为取舍、重大版本、冲突、破坏性操作和额外付费仍遵守真实权限。
- 只按具名文件暂存和提交，不全量暂存，不使用 force push，不提交秘密、临时证据或无关改动。
- 区分实际通过、实际失败、未验证、不适用和执行失败。用户接受风险不改变原始结果，历史绿色不覆盖本轮失败。
- 对外内容先组成准确文件、检查一次，再发送同一内容；可能公开的 PR 不夹带认证信息、内部秘密或不可公开的证据。

## Contract Relations

| Producer or consumer | Contract | Ship responsibility |
|---|---|---|
| Plan | [Plan](plan-doc.md#formal-plan) | 冻结准确正式路径，完整读取九字段快照，核对完整需求 |
| Plan Review | [Plan Review](plan-review-doc.md) | 消费已正式写回的需求、范围和失败处理，不强制前序全跑 |
| PDR and design producers | [PDR](plan-deisgn-review-doc.md)、[Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md) | 使用选定 Plan 的批准方向、准确图片和文字约束，不更改批准 |
| Engineering Review | [Engineering](plan-eng-review-doc.md) | 消费工程失败模式、Implementation Tasks 及实际交付的工程清单 |
| CASE | [Case Planning](plan-case-review-doc.md)、[Case Review](case-review-doc.md) | 读取准确独立 CASE，逐场景核实现与断言 |
| Autoplan | [Autoplan](autoplan-doc.md#publication-and-handoff) | 使用正式交接的准确路径；中间保存不冒充整轮完成 |
| Implement | [Implement](implement-doc.md) | 核对实际代码和执行证据，不以实施总结替代检查 |
| Review | [Review](review-doc.md) | 读取相关记录，发布前重新审当前范围；APPROVE 不代替当前检查 |
| Design HTML and Review | [HTML](design-html-doc.md)、[Design Review](design-review-doc.md) | 只消费明确选用且相关的源码、报告和截图，区分原型、静态检查及运行页面证据 |
| QA and QA-only | [QA](qa-doc.md)、[QA-only](qa-only-doc.md) | 历史结果作辅助；有 CASE 时发起本轮 owner=ship 有界只读检查；交付 Ship 测试清单供后续检查使用 |
| TODOs | [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 经 ship 分支核实并完成实际交付的待办，fixed 不等于 shipped |
| PR/MR and Ledger | 本合同的交付与记录规则 | 使用本轮真实结果，保留部分成功；Ledger 不决定是否 bump、push 或创建 PR |

## Inputs and Outputs

| Item | Identity and location | Consumption |
|---|---|---|
| Repository scope | 当前仓库、准确分支、实际 base、提交及工作树改动 | 分支安全、合并、测试、完整差异、最终验证和交付 |
| Formal Plan | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md` | 同一次严格快照的完整正文和结构字段 |
| Independent CASE | 同一正式文件名只将末尾产物类型 `plan` 替换为 `case` | 完整场景及每个 Then，不是 Plan 快照的附加字段 |
| Engineering test plan | 上游交付的准确 `*-eng-review-test-plan-*.md` | 完整四节内容只作相关依据，不改名成 Ship 产物 |
| Design evidence | 选定报告、索引所指报告、baseline、PNG 或明确选用的 HTML | 各自 reader 和实际内容，核对范围及适用性 |
| Coverage audit | 本轮私有临时 JSON 的 `coverage_pct/gaps/diagram/tests_added` | 真实覆盖、实际新增测试和 PR 原样插入 |
| Ship test plan | 项目状态目录的 `<user>-<branch>-ship-test-plan-<datetime>.md` | 覆盖审计后生成，QA、QA-only 通过同一正式 reader 读取 |
| Completion audit | 私有临时 JSON 的计数和 `summary`，或真实 `audit_failed/reason` | 全 Plan 完成度、Verify、PR 和 Ship 记录 |
| Ship QA | `projects/<slug>/qa-runs/<uuid>/run.json`、同目录 `report.md` 和 `evidence/` | 准确 owner、源输入、执行结果和 currentness |
| Release files | 既有版本路径、项目根 package.json（存在时）、CHANGELOG.md、根 TODOS.md | 所属 writer 和真实交付差异 |
| Review and Ship records | 项目状态目录的既有 `<branch>-reviews.jsonl` | `parax-review-log.ts write/read`，以严格写入和回读为准 |
| Delivery | 远端实际提交及准确 PR/MR URL | 查询远端和平台核实，不从本地 Ledger 推定 |

根 DESIGN.md、TODOS.md 固定在项目根目录，其余正式产物按所属 slug 状态目录合同。临时审计 JSON、日志和 PR 正文只服务本轮，不是第二套正式存储，不提交到仓库。

## Execution Flow

```text
进入 /ship：tier 2 前言、真实项目约束、base、Section 索引
  ├─ 只做方案或禁止所需写入 → 不执行真实交付
  ├─ 明确商店、部署或 registry 目标 → 区分目标；无完整获准流程则停止该交付
  └─ 仓库交付 → 选择 Plan 并冻结模式和准确路径
      ├─ 合法且相关 Plan → pipeline，一次完整严格读取
      ├─ 真无 Plan或公共规则允许明确不选 → standalone
      ├─ 歧义／不相关／用户改选 → 公共选择，未决定不继续选择依赖
      └─ 显式目标缺失／未发布／坏结构／读取失败 → 停止，不降级无 Plan
    → 分支与范围
      ├─ detached／base 未知／策略错误 → 停止
      ├─ 保护分支 → 按既有命名策略确认并校验；冲突复用须明确确认
      ├─ 项目限制不允许所需动作 → 停止，不绕过
      ├─ dirty／untracked／范围变化 → 核对归属，不全收、丢弃或自动 stash
      └─ 无差异、未推提交或 PR 更新 → 无交付内容，不造版本或 shipped 行
    → 完整输入与 Dashboard
      ├─ CASE 真缺席 → 仍审完整 Plan
      ├─ CASE 存在 → 正式读取、全部批准图、逐场景和 Then
      ├─ 可选清单／设计／历史 QA 缺席 → 按已有合法材料继续
      ├─ 部分上游／未收尾报告／旧证据 → 消费合法内容并保留适用限制
      └─ 选定输入坏了／悬空引用／reader 不足 → 停依赖
    → 分发流水线
      ├─ 已有或不适用 → 继续
      └─ 缺失 → 明确补充／延期记 PR／不需要，补充只在获准范围
    → fetch 实际 base并 merge → 失败或冲突停止，成功才测试
    → tests Section
      ├─ 已有测试 → 项目真实命令和已有写法
      ├─ 命令或运行时不明 → 取得准确输入，不猜着探跑
      ├─ 无测试且拒绝 bootstrap → 如实未测试，不造 PASS
      └─ 同意 bootstrap → 最小配置、真实样例、验证、文档、获准提交
          ├─ 安装或验证失败 → 只处理本轮改动，保留用户内容和真实失败
          └─ CI 不支持 → 说明人工接线，不另装平台
    → 真实测试
      ├─ 通过 → coverage
      └─ 失败 → TEST_FAILURE_TRIAGE
          ├─ 本轮造成或归属不明 → 停发布
          └─ 确认既有失败 → 公共修复／TODO／明确跳过；不改写成通过
    → coverage：有新路径则审计、画图、补最小通过测试；无新路径仍保留审计依据
      ├─ 无框架且已拒绝bootstrap → 只分析和画图，明确未生成测试
      ├─ 纯测试差异 → 跳过整步覆盖审计及本轮Ship清单，直达完成度
      ├─ 派发不可用／失败／非法 JSON → inline；仍不完整则报告未知和缺口
      └─ 合法覆盖结果 → 保存原始 JSON及 diagram
          → 覆盖率决定：项目Minimum/Target，缺省60%/80%
            ├─ 达Target → 继续
            ├─ 达Minimum未达Target → 明确补测／接受风险／有意不覆盖
            ├─ 低于Minimum → 明确补测／override
            ├─ 补测 → 生成合计最多两轮，包含首次；仍不足则明确决定，不无限重试
            └─ 百分比未知 → 说明跳过比例门，保留未知；实际决定写入PR
    → Ship Test Plan：覆盖分析后生成四节清单，严格回读并展示准确路径
      ├─ 无 Plan／无 CASE／无新测试或无缺口 → 仍写真实适用检查，不适用写原因
      └─ writer缺失／写入或回读失败／同名冲突 → 停止，不冒充工程清单
    → plan-completion
      ├─ standalone → 不派完成度，计数0，Verify skipped，Ship QA NOT_APPLICABLE
      └─ pipeline → 完整 Plan完成度
          ├─ 派发失败 → inline；仍失败由用户明确跳过或停止，未知计数-1
          ├─ NOT DONE／PARTIAL／UNVERIFIABLE → 按公共规则逐项处置
          ├─ 上游范围或产物错误 → 返回准确生产者；未正式解决保留未决
          └─ Verify → 实际 pass／fail／skipped
              ├─ FAIL → 先停止，把条目改NOT DONE并返回完成度最高优先级处置；按公共决定继续时仍保留本轮fail
              └─ 已完成适用处置 → 后续检查
              → CASE有界QA
                ├─ 真无CASE → NOT_APPLICABLE，不造run
                └─ 有CASE → owner=ship、同一八节报告、准确映射的只读执行
                    ├─ 需写操作／缺条件 → UNVERIFIED
                    ├─ 执行与证据产生 → 更新同一报告并读回
                    ├─ finalize错误或无合法输出 → 保留open，停止依赖
                    ├─ 功能／安全／数据FAIL → 停发布
                    └─ UNVERIFIED → 明确风险决定；未接受停，接受仍非PASS
    → 两种模式都加载经验和 Scope Drift
    → pre-merge-review：完整主清单、Plan／CASE、置信度
      → design-review-lite，在技术清单和统一修复之前
        ├─ 非前端 → 跳过且不写记录
        ├─ 根规范missing／canonical／invalid → 通用原则／完整结果／停止
        ├─ 机械缺陷 → 同一Fix-First
        └─ 视觉判断 → 建议实际页面检查；无设计报告不构成额外发布门
      → 技术清单、去重、Fix-First
        ├─ 必需清单或完整目标不可读 → 停止
        ├─ AUTO-FIX → 授权内修复并验证
        ├─ ASK → 用户修复或明确接受，未回答不放行
        ├─ 有修复 → 具名提交、重测重审；最多三轮，第3轮仍修则停止
        └─ 一轮无新增修复且必要处置完成 → 真实via=ship review记录
    → 可选PR反馈
      ├─ 无PR／读取或保护失败／无相关评论 → 跳过，不裸读
      ├─ 有效问题 → 同一处置和受影响验证
      └─ 误报／已修／抑制／回复无权限／POST或历史半写 → 按Review既有合同
    → adversarial：既有公共独立复核
      ├─ 不可用 → 保留限制，不造成功记录
      └─ 有效新发现 → 同一处置，更新受影响证据，不新增外审轮次
    → 按本分支主功能再次检索经验（一个字母数字或连字符关键词，limit 5）
      ├─ 合法命中 → 核对适用性，仅采用适用且未被反证的教训；没有适用项则说明并继续
      ├─ 无命中 → 如实继续
      └─ 查询非零或结果非法 → 报实际错误，停止版本及CHANGELOG处理
    → version classify
      ├─ FRESH → 兼容性判级：patch自动，minor／major明确决定；从base排号
      ├─ ALREADY_BUMPED → 从base核队列；变化则明确重排或保留
      ├─ DRIFT_STALE_PKG → repair，不再bump或排号
      └─ DRIFT_UNEXPECTED／非法结果 → 停止
      → queue：成功用真实槽位；usage错误停；真offline本地计算并警告
      → 活跃其他工作区冲突：明确前移或停止同步
      → write失败或半写：保留真实状态，重新classify走合法路径
    → CHANGELOG：同版本更新同一节，不重复
    → TODOS_POLICY:ship：missing明确Create/Skip；Create后init，Skip不写
      → invalid停路径；准确what全满足且已有fixed的项才complete
      → 相同完成重试无改动，版本或日期冲突停止，最后stats进入汇总
    → 逻辑拆分及具名提交；失败或新变化停止，保留现场
    → 最终Verification Gate
      ├─ 代码变化 → 重跑真实测试；有build则运行
      ├─ 必要验证失败或未完成 → 不push
      ├─ 所需Ship QA已不current → 最终checkout新只读run，走相同结果分支
      └─ currentness错误 → 停止，不手改身份
    → 再次分支检查及普通push
      ├─ 远端同SHA → 不重复push
      ├─ 成功 → 回查实际远端
      └─ 拒绝／失败／保护状态变化／不一致 → 停止，禁止force
    → push后、PR前的可选文档同步
      ├─ 完整入口可用且获准 → 完整执行；新提交重新核对交付与证据
      ├─ 无变化 → 不造文档节
      └─ 不可用／失败／非法结果 → 警告，保留部分成功，不冒称同步
    → PR/MR
      ├─ 开放条目已有／确认没有 → 更新／创建
      ├─ 查询失败／正文插入错误 → 停平台写入，不当不存在
      ├─ 无CLI → 交付实际已推分支和人工创建方法，交接部分成功；PR/MR未核实完成前不写shipped
      └─ 写入或必需回读失败 → 保留实际结果并交接部分成功，只补失败动作；未核实完成前不写shipped
    → 实际PR/MR交付及必需平台核实完成 → 正式Ship记录：真实字段、严格write/read
      ├─ schema不接通／写读失败 → 报记录未完成，不回滚已交付结果
      └─ 成功 → Section自检、适用plan-tune提示、经验、准确交接
    → 中断恢复读准确停点；新一次调用重审，版本／push／PR按真实状态幂等
      ├─ 只读QA输入或checkout变化／已finalized → 新run，不改旧身份
      └─ 只补报告、Ledger或平台保存 → 不重放成功检查和副作用
```

## Entry and Input Consumption

### Selection, Branch and Scope

引用 `BASE_BRANCH_DETECT`、`PLAN_SELECTION_POLICY:standalone` 和 `SECTION_INDEX:ship`。选定Plan后向现有消费者传递 `SHIP_MODE=pipeline`、准确绝对路径 `PLAN_PATH` 和该路径的basename `PLAN_BASE`；standalone传递 `SHIP_MODE=standalone`、空 `PLAN_PATH` 与 `PLAN_BASE=none`，后续阶段复用同一组值。Plan 选择按公共规则的显式路径、本轮准确交接、规范候选及相关性执行，按文件名时间而非 mtime；显示准确文件名和 Problem Statement。不相关或歧义取得真实选择，冻结后不重扫或由 Supersedes 换目标。

`parax-branch-policy.ts status` 的合法闭集结果控制保护分支、命名与校验。detached、未知base、命令错误或未知远端不当普通分支。ask由用户给名称，smart才用既有suggest；validate的无效名称、查询失败、已存在名称分开处理，复用须确认。项目禁止建分支时不换worktree绕过。

读取完整staged、unstaged、untracked差异和分支提交，核对归属。用户改动不丢弃、不自动stash、不因“ship all”收进未知或无关文件。无差异、未推提交或PR更新时说明无交付内容，不制造版本或shipped行。Dashboard只作准备信息，缺Review不跳过本轮评审，已有clean也不能代替它。

新独立CLI、库或工具按实际发行要求检查流水线，不强迫每个应用改动新增发布系统。缺失时明确补充、延期记PR或不需要；补充只在批准范围，不借此写回Plan或执行发行。在测试前fetch实际base并merge；fetch失败不声称已更新，冲突保留现场，不改写历史。

明确商店、部署或registry发布目标时先区分交付类型；没有对应完整获准流程就说明限制，不拿PR冒充发行。普通Apple项目的仓库交付仍走本合同。

### Plan and Partial Upstream Work

通过 `parax-plan.ts read-published` 获取完整严格快照：`planPath/body/planBase/failureModes/engFailureModes/implementationTasks/approvedMockups/proposedDesign/approvedDesignDirection`。正文、约束和验收都要消费，任务不是完整需求替代，快照仅使用上述九字段，CASE和测试清单作为独立产物消费。

已发布的需求、设计及工程修改按实际内容使用，不因推荐链未跑完一律拒绝，也不以中途文件存在宣布上游完成。工程问题、失败模式和限制进入实际发布判断，Implement的准入不机械复制成Ship入口门。Autoplan只交接实际正式路径，不用工作稿或候选替代。

工程清单从显式路径、准确交接或经确认相关的候选取得，用 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) 的正式read消费完整四节。分支、时间不能证明Plan归属。真缺席可据其他材料检查，选定文件错误或reader不足就停依赖，不改名、不代写。

### Independent CASE

从准确正式Plan文件名取得同一用户、完整分支、日期和时间，只替换末尾产物类型，使用Case合同的正式reader。校验使用完整approvedMockups，不筛掉不匹配行。文件存在就完整读，不因报告未收尾而忽略；文件和引用都无才是真缺席。错链、悬空引用、坏结构、不可读或图关联错误均停依赖，工作稿不冒充正式文件。

每场景和每个Then分别核实现与真实断言，保存 `id/implemented/asserted`；false保留为发现，不抄历史true。CASE之外的要求仍由完整Plan完成度承担。

### Design and QA Evidence

消费所选Plan的设计文字、批准方向、准确PNG和适用根系统。Plan提案不是根规范，目录当前批准不替换Plan图片，同一路径不证明旧像素还在。

页面报告只取明确选用或准确交接的产物；`parax-design.ts audit report-read <report>`读取完整报告，需要旧基线才用 `audit baseline-read <baseline>`，另读真实截图。核对URL、页面、范围、实现和各项 `verified/best-effort/reverted/deferred`，不从分数或文件存在推导PASS。HTML仅在选作参考时读真实源码和元数据，不当截图，不自动生图或改批准。

没有可选设计报告不构成额外发布门。完整Plan明确要求的视觉验收仍进入完成度、发现处置及适用QA；设计报告按真实来源和内容消费。静态检查、运行页面审查和QA视觉执行分别保留真实意义。

历史QA/QA-only使用明确选定run、同一报告和既有check-current核对，没选历史run不强制补QA。FAIL是实际发现，过期或UNVERIFIED保留限制；修复或产物变化后不沿用旧current=true。历史owner不改成ship，有CASE时仍须本轮Ship检查。读取或currentness错误停依赖，不从部分字段凑成功。

## Tests, Coverage and Test Plan

### Test Preparation

先读项目CLAUDE.md、适用TESTING.md和实际命令。配置、真实测试文件、包脚本、make目标或语言内建测试均是已有测试证据，不能因缺某目录重新bootstrap，也不探跑猜测命令来检测。命令不明时取得准确命令，读已有测试学习写法。

确实无测试时按实际运行时和既有拒绝标记处理；拒绝只表示未测试，不造PASS。同意bootstrap才装最小配置、写有意义样例、验证、更新已读文档和获准CI；非支持CI说明人工接线。失败只处理本轮改动，不整文件回滚用户内容。试建样例错误与真实产品回归分开，不能删除证明缺陷的测试换绿色。

执行真实测试并保留命令、退出和结果。失败用 `TEST_FAILURE_TRIAGE`：本轮或归属不明停止，确认既有失败才按公共修复、TODO或明确跳过。延期不是通过，最终验证实际失败仍不push。付费、真实服务和破坏性测试按项目及本轮授权。

### Coverage Audit

使用 `SHIP_SUBAGENT_PROTOCOL:coverage-dispatch/collect`。只在允许的当前工作区协议下派发；要求隔离、不可用、失败或非法结果则inline，不新建worktree。任务只授权测试文件，不借审计改生产行为、push或建PR。

检查当前差异的完整代码、调用路径和用户流程，区分已测、缺口、未知、不适用。跨组件、mock遮蔽边界及认证、付款、删除按现有规则考虑E2E，不将mock通过说成真实集成。保留既有审计和探索上限，超出明确未审。

框架缺失且已拒绝bootstrap时，只作覆盖分析和图，说明没有生成测试；需要补测而须初始化时，回准备阶段取得相应批准。新增测试必须真实通过才提交；生产缺陷回同一发现处置，不删除真实失败改善比例。未知覆盖是-1，不是0。无新路径仍说明审计依据，不说全项目满覆盖。纯测试差异沿整步快速出口跳过覆盖审计和本轮Ship清单，交接明确本轮没有产生清单。合法结果保存私有JSON的 `coverage_pct/gaps/diagram/tests_added`，diagram原样供PR插入。派发失败inline；仍不完整则说明范围，不造成功对象。

### Coverage Decision

读取项目CLAUDE.md的Test Coverage节中Minimum与Target，缺省分别60%和80%，比例来自本轮覆盖图。达到Target直接继续；达到Minimum但低于Target时，明确选择补测、接受风险或有意不覆盖；低于Minimum时明确选择补测或override。测试生成合计最多两轮，包含首次生成；总轮数用尽后仍未达要求就再次取得真实风险决定，未决定停止发布。

PR保留实际比例和用户接受、intentionally uncovered或OVERRIDDEN的决定，不能因接受改写覆盖值。无法得到可信百分比时说明跳过比例门，覆盖值保持未知；这不取消其他真实检查或把审计失败变成成功。纯测试差异按整步快速出口处理。

### Ship Test Plan Artifact

在本轮实际执行覆盖审计并完成覆盖率决定后、Plan完成度之前生成QA清单。依据本轮完整要求、准确Plan和CASE（存在时）、实际受影响代码及测试、适用设计约束和已确认决定，写到哪里检查、操作什么、应观察到什么。工程清单只能作为相关输入，不能机械复制或覆盖它；清单不代表测试已写或执行通过。无Plan、无CASE、无新测试或无覆盖缺口都不取消产出；非页面使用真实API、CLI、worker或库入口，不适用项写N/A及原因。

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>-<branch>-ship-test-plan-<datetime>.md
```

```markdown
# Test Plan
Generated by /ship on <YYYY-MM-DD>
Branch: <actual-branch>
Repo: <owner/repo>

## Affected Pages/Routes
- <entry, scope and reason>

## Key Interactions to Verify
- <operation and observable behavior>

## Edge Cases
- <applicable boundary or error>

## Critical Paths
- <critical end-to-end flow>
```

共享 [TypeScript Writer and Reader](plan-eng-review-doc.md#typescript-writer-and-reader) 的四数组closed JSON、路径规则、固定格式和完整回读。Ship调用 `parax-test-plan.ts write --source ship`；工程评审调用同一write的 `--source eng-review`。来源为闭集，TS据此生成规范文件名和generatedBy；模型不填时间、路径或Markdown结构，不添加Plan绑定字段。

同一 `read <file.md>` 接受这两种规范来源，校验文件名、generatedBy、项目目录、三行元数据、四节和条目的一致性，返回完整快照。writer使用既有文件锁和原子写入，成功后严格回读比对；同名冲突、非法输入、读写或回读失败停止并报告，不静默覆盖、加随机编号或返回成功。

成功后展示实际返回的 `TEST_PLAN_FILE` 和内容。后续修复、范围决定或基线变化影响检查重点时，返回覆盖分析，按相同writer生成当前清单并保留最后一次成功路径；没有变化不为保存重跑业务。清单保存失败保留已成功审计，只补保存，不自动重复测试提交。

QA和QA-only都按准确来源与实际相关性消费这两种清单。显式路径、本轮交接优先；候选经正式reader读取，再核对实际入口与预期，歧义由用户选择，不能以最新时间证明Plan归属。Ship清单用于后续或再次QA，不自动触发QA，也不代替本轮有界Ship QA的准确CASE映射。

## Completion, Verification and Bounded QA

standalone不派完成度，计数0、Verify skipped、Ship QA NOT_APPLICABLE；仍做经验、Scope Drift、代码评审和交付。pipeline以 `SHIP_COMPLETION_AUDIT` 和completion三片段只读审完整Plan、CASE及差异；分类遵守公共DONE/PARTIAL/NOT DONE/CHANGED/UNVERIFIABLE定义。存在只证明存在要求，超过上限不豁免完整需求。

合法结果保存 `total_items/done/partial/not_done/changed/unverifiable/summary`，summary原样保留。派发失败inline，仍失败时明确跳过或停止；跳过时未知计数-1，不伪装没有Plan。NOT DONE、PARTIAL和UNVERIFIABLE沿公共规则逐项处理；范围变化由生产者正式处理。`SHIP_PLAN_VERIFICATION`真实执行适用Verify；任一FAIL先停止，把对应条目改为NOT DONE并返回公共最高优先级关卡。只有公共规则允许且用户已明确完成处置后才继续，记录仍保留本轮fail；无执行为skipped，全通过才pass。

`QA_METHODOLOGY:ship`在Verify之后。standalone或合法Plan真无CASE不建run，使用 `none/NOT_APPLICABLE/0`；有CASE每次新建owner=ship、report-only运行，仅执行准确CASE映射，不探索整个站点。复用QA正式init/read/record/annotate/finalize/check-current和browser/http/command/visual能力，需写操作或缺条件的映射保留UNVERIFIED，不借检查改源码、测试、TODO、Git、部署或迁移。

init后立即在同一report.md建立Run Identity、Requested Behavior and Scope、Scenario Coverage、Executions、Findings、Fixes and Regression、Deferred Work、Final Status八节，随执行和证据更新并读回，最后finalize同一报告。合法退出0/2/3分别PASS/FAIL/UNVERIFIED；其他退出、无合法输出或保存失败保留open，停依赖。功能、安全、数据完整性FAIL阻发布；UNVERIFIED须明确风险决定，接受仍保留原结果、数量、原因及缓解。

只读运行期间checkout不变。其后代码、版本提交、源产物或工作树变化按现有check-current判断；失效则在最终checkout新建只读运行，不人为豁免版本文件、不改source/checkout、不带旧true放行。只补报告或消费者保存失败时，不为补档重跑成功检查。

## Pre-Landing Review and Findings

### Order and Disposition

两种模式都在核心评审前使用 `PRIOR_LEARNINGS`、`REVIEW_SCOPE_DRIFT`。读取完整主清单，按CRITICAL和INFORMATIONAL两遍检查当前完整差异、依赖消费者、完整Plan及CASE。必需清单或完整目标不可读停止，不当零发现。

使用 `REVIEW_SUPPRESSIONS` 和 `CONFIDENCE_CALIBRATION`，缺陷提供准确文件行、触发原文和实际后果，框架生成字段追实际来源。实际命令失败和必需检查未完成也不能压成可忽略猜测。

design-review-lite Section位于技术清单与统一Fix-First之前，引用现有 `DESIGN_REVIEW_LITE`。非前端跳过且不写行；根规范经正式check，合法missing用通用原则、canonical用完整结果、invalid停止。机械问题并入同一处置，视觉偏好建议真实页面检查，不制造浏览器或截图通过。它不写设计主审记录。

随后执行 `REVIEW_PARALLEL_CHECKLISTS` 和 `REVIEW_CROSS_DEDUP`，选择、强制项、小差异、统计、宿主派发、失败降级、质量分和去重沿公共合同，不把失败派发记成功。

按主清单AUTO-FIX/ASK区分机械修复与真实决定；行为、安全、并发、设计、删除或test_stub先问，未回答不是批准。获准修复最小实现并验证，不削弱测试。需求、CASE或批准设计错误按 [Planning Problems and Return](review-doc.md#planning-problems-and-return) 返回生产者，不由Ship直接改正式文件。

有修复时按准确文件提交，然后同次调用重跑测试和发布前评审，最多三轮修复；第三轮仍有修复停止并报告未收敛，不要求用户重新输入Ship。无新增修复且必要处置完成才继续。已接受且公共去重仍有效的决定不重复问。

上游返回成功按实际路径重读：原地修订读原路径，新Plan读实际新路径，重新核CASE、设计、工程清单、Ship清单及QA；不由目录最新或Supersedes换目标。失败、取消或无正式交付保留未决和成功结果，不假装跨文件回滚。

### Records, PR Feedback and Independent Review

发布前Review写 `type=review/via=ship`，其他字段沿 [Review Record](review-doc.md#review-record)。计数是剩余未决，已接受项按skipped保存但CASE false、QA限制和测试失败不改写。质量分和清单统计取公共真实结果，不制造评分。

可选PR反馈位于发布前评审后、独立复核前，完整复用 [Optional PR Feedback](review-doc.md#optional-pr-feedback)：既有gh读取、确定性不可信包装、有效/已修/误报/抑制分类、决定、回复和五列历史。无PR、获取或保护失败、无适用评论跳过，不裸读、不装服务或改认证。有效问题回同一处置；回复须真实授权，只引用真实提交。POST和历史半写分别保留，不重发成功动作。

adversarial Section先展开 `REVIEW_ADVERSARIAL_STEP`。输入含准确目标、完整Plan、存在的独立CASE及本轮发现；规模、来源、遍数、分歧和记录归公共合同，不换成规划评审单份意见。不可用保留限制、不造成功行；有效新发现回相同处置，更新受影响验证和清单，不自动重派所有阶段或新增总循环。

外审及其发现处置完成后、版本分类和 CHANGELOG 之前，从本分支交付的主功能、模块或改动二进制提取一个关键词，只含字母、数字和连字符；其他字符简化为词干。沿本地正文调用既有 `bun ${PARAX_ROOT}/bin/parax-learning.ts search --query "<keyword>" --limit 5`，再次检索针对本次功能的经验。返回合法记录时核对当前任务与仓库证据，只将适用且未被反证的具体教训用于版本选择或 CHANGELOG 表述，并说明实际影响；只有读过或命中不算已应用。合法无命中或返回项均不适用时，如实说明并继续。查询非零或结果非法时报告准确错误，停止版本和 CHANGELOG 处理，不消费部分或损坏记录。此处与核心评审前的经验准备各有自己的输入和时机。

## Version, Changelog and Commits

`parax-version-bump.ts classify --base <base>`的合法JSON是状态来源。版本路径由既有`.parax/version-path`或默认VERSION确定，根package.json支持范围不冒称涵盖所有嵌套包与锁文件。

| State | Handling |
|---|---|
| FRESH | 按兼容性选级，从未变化baseVersion排号后write |
| ALREADY_BUMPED | 从baseVersion重核期望槽位，变化时明确重排或保留，不重复加一次 |
| DRIFT_STALE_PKG | repair同步根package.json，不bump、不排号 |
| DRIFT_UNEXPECTED | 停止并报告VERSION/base/package.json的实际矛盾 |

patch用于兼容修复、文档或配置；minor兼容新增和major破坏性或里程碑须明确决定，行数不定级。只用major/minor/patch并沿用本轮已有选择。next-version以baseVersion为基础并排除本分支PR，usage exit2不当offline；真离线才本地计算并警告。展示真实队列，其他活跃工作区冲突明确前移或停止同步，不改对方工作区。

版本写入只用既有write，失败或半写报告实际状态，重新classify处理，不承诺跨文件回滚。额外manifest、锁文件和版本生成按项目已存在的发布约束核实；能力不足停相关写入，不新造参数、钉子或writer。

changelog Section依据所有实质提交、diff和修复写同一版本节，日期YYYY-MM-DD；同版本已有则更新，不重复头，不把元数据、延期或未实现工作当功能。随后 `TODOS_POLICY:ship` 只消费严格check结果：missing时明确选择Create或Skip，Create才调用init，Skip不写；invalid停路径。正式文件中，准确id的what全部满足、有fixed标注且属于实际交付范围时才complete，不确定或缺fixed保持open。相同完成重试无改动，同一id的版本或日期不同是冲突；最后stats的完成id和剩余优先级数量进入汇总。

提交按逻辑依赖拆分，行为与对应测试一起，版本及CHANGELOG元数据放适当最后一组；引用 `CO_AUTHOR_TRAILER` 的实际宿主结果。具名文件和staged diff逐一核对，失败保留index和工作树。

## Final Verification and Delivery

### Verification and Push

最终验证针对实际推送内容，测试后代码变化就重跑真实测试，有build则运行；发布元数据也满足真实项目约束。必要失败停止，旧日志或“改动小”不放行。重核完整输入、测试清单和本轮QA适用性；所需QA失效则最终checkout新只读run，currentness错误停止，不放宽身份校验。

新鲜证据使用实际输出、Git差异和已有currentness；公共去重与运行身份校验按所属职责执行。

push前重核分支政策、base、分支和HEAD；准确远端ref同SHA就不重复，否则普通push。拒绝、失败、保护变化或不一致停止，禁止force；成功后回查远端SHA。

### Documentation and PR

文档同步在push后、PR创建前，完整入口真实可用且获准才沿其完整流程执行，不用简化内联摘要冒充。无变化省略文档节；不可用、失败或非法结果警告继续，保留实际部分成功。产生新提交时重新核HEAD、远端、所需QA和受影响验证，再生成PR。

平台查询成功但无开放条目才创建，已有则更新；认证、网络、命令或JSON失败停平台写入，不变成NO_PR。正文以本轮结果重建，覆盖所有实质提交，按适用性保留Summary、Test Coverage、Pre-Landing Review、Adversarial Review、Scope Drift、Plan Completion、Verification Results、QA Evidence、Test plan；准确Ship清单路径在交接中提供，私有本地路径不伪装成可公开访问的附件。

coverage diagram和completion summary由确定性替换从合法JSON原样插入，每个适用token恰好一次且不残留 `__PARAX_STEP`。standalone用无Plan的真实说明；缺结果、JSON坏了或替换失败停发送，不让模型重写审计绕过。最终正文读回检查秘密，用同一文件内容传gh/glab。未运行不填“无问题”“全覆盖”，测试节只列真实命令、结果和限制。

标题 `v<version> <type>: <summary>` 用 `parax-pr-title-rewrite.ts`，写后回读，不符按既有规则补一次，仍失败报告。创建、正文及标题分别核实，部分成功只补失败动作。无CLI时交付实际已推分支、远端及人工创建方法，说明本轮只有部分成功，不造URL、不称PR已完成，也不写shipped。只有实际PR/MR交付及必需平台核实完成后，才进入正式Ship记录；查询、创建、更新或必需回读尚未完成时，同样保留实际停点。

## Ledger, Recovery and Handoff

### Ship Record

实际PR/MR交付及必需平台核实完成后，使用既有 `parax-review-log.ts write/read` 写入shipped；只有推送成功或平台动作尚未核实时，交接部分成功和待补动作。正式时间、commit、目录、闭集与序列化归CLI，模型不追加JSONL。Ship语义字段如下：

| Field | Source |
|---|---|
| type, status | ship、shipped；仅记录已核实的PR/MR交付，不等于PR合并或服务上线 |
| plan | 冻结的正式basename，standalone为none |
| version | 实际版本，不猜测 |
| coverage_pct | 真实百分比，未知-1 |
| plan_items_total, plan_items_done | 实际总数、DONE+CHANGED；无Plan为0，无法审计为-1 |
| verification_result | 真实pass/fail/skipped |
| qa_run_id, qa_result, qa_unverified | 准确Ship run和终态、未验证数；只在不适用时none/NOT_APPLICABLE/0 |

字段无来源、schema不接通或写读失败停止记录，明确未完成，不删除校验或伪造输入。已push或建PR不因Ledger失败回滚；恢复先核实际平台和记录，只补保存。新一次完整Ship可追加相同plan/version/commit审计行，该行不决定外部动作幂等。

### Recovery

同轮恢复读准确已选路径、临时审计、清单、报告、run和真实Git/平台状态，从实际停点续做；无法确认保存成功先查询。只读QA源输入或checkout变化新建run，finalized不续写，不改初始身份。只有推送成功或平台步骤部分成功时，先核实实际PR/MR和必需平台动作，完成缺项后才写正式shipped记录。只补报告、清单、Ledger或平台保存时不重放成功测试、提交或外部动作。

新一次Ship重新做本轮选择、base、测试、覆盖和清单、完成度、评审及有界QA；版本、push、PR依真实外部状态幂等，不靠旧clean或PR存在跳检查。

### Handoff

交付真实到达阶段、版本、验证与限制、准确Plan/CASE/Ship清单/QA路径、远端提交及PR/MR URL。只有推送成功或平台动作尚未核实则交接部分成功，不写shipped；无URL、文档失败、正式记录未完成明确写出，不把push等同PR完成。Section自检确认适用段确实已读执行，漏读回准确阶段但不盲目重放已成功动作。成功后沿既有marker及配置显示适用plan-tune提示，最后按 `CAPTURE_LEARNINGS` 保存有价值经验，无内容不凑，失败如实说明。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 方案或禁止写入／非仓库发行目标 | 不越权或冒充发布 | 入口约束与实际完整流程 | 无未授权Git、部署、商店动作 |
| 合法Plan／真无Plan／歧义／坏输入 | pipeline／standalone／选择／停止 | 公共选择和read-published | 完整九字段、准确路径，不降级错误 |
| detached／未知base／策略错／保护分支或冲突 | 停止或明确选合法分支 | status/suggest/validate | 不绕过项目禁令、不自动复用冲突 |
| dirty、untracked或范围变化／无交付内容 | 核归属／说明无事可发 | 完整Git状态与PR状态 | 不全收、丢弃或造版本记录 |
| 部分上游／未收尾／可选产物缺席 | 用合法实际材料并保留限制 | 各生产者reader | 不强制全链、不冒称上游完成 |
| CASE存在／真缺席／错误 | 全文场景／全Plan／停依赖 | 正式reader与全部批准图 | 每Then及false保留，不筛图 |
| 工程清单或选定设计、历史QA有效／错误 | 相关消费／停依赖 | 正式read、实际图片、currentness | 不改来源、不拿时间或路径证明适用 |
| 设计报告未选或真缺席／Plan明确视觉要求 | 无额外audit门／完整要求检查 | 静态检查、完成度及适用QA | 不制造旧运行编号或视觉PASS |
| 分发流水线已有或不适用／缺失 | 继续／明确补充、延期、不需要 | 实际CI及获准操作 | 不写回Plan或自动发行 |
| fetch或merge失败、冲突 | 停止并保留现场 | 实际base操作 | 成功后才测试 |
| 已有测试／命令或运行时不明／拒绝bootstrap | 使用／取得准确输入／如实未测试 | 文档、真实测试和既有规则 | 不猜探跑、不造PASS |
| bootstrap获准／失败／CI不支持 | 最小搭建／只处理本轮／人工接线 | 验证、文档、具名提交 | 不覆盖用户内容或删真实回归 |
| 本轮或不明测试失败／确认既有失败 | 停止／公共决定 | TEST_FAILURE_TRIAGE | 延期不改写成通过 |
| 覆盖成功／不可派发或失败／未知或上限 | 真结果／inline／保留限制 | coverage协议和完整代码 | 合法JSON、原样图、真实通过测试 |
| 无框架且已拒绝bootstrap | 只分析和画图，说明未生成测试 | 需要初始化补测时回准备阶段取得批准 | 不擅自安装框架或虚报测试 |
| 纯测试差异 | 跳过整步覆盖和本轮Ship清单，进入完成度 | 既有快速出口 | 不冒称本轮生成清单 |
| 达Target／达Minimum未达Target／低于Minimum | 继续／明确补测、接受或有意不覆盖／明确补测或override | 项目阈值，缺省60%/80%；生成合计最多两轮，包含首次 | PR保留真实比例与决定，未决定停止 |
| 比例未知／两轮补测后仍不足 | 说明跳过比例门／再次取得风险决定 | 真实覆盖结果与轮数 | 未知不写0，其他检查不因此取消 |
| Ship清单有或无Plan、CASE、新测试、缺口 | 覆盖后仍产出真实四节 | write --source ship及严格回读 | 文件名、generatedBy、四节和准确path |
| 清单无适用项／接口缺失、坏输入、冲突或保存失败 | N/A原因／停止 | 同一writer/reader | 不冒充工程产物、不覆写或加随机名 |
| 后续变化影响清单／只是补保存 | 回覆盖更新清单／只补保存 | 同一固定格式，最后成功路径 | 不自动重做已成功测试提交 |
| QA读取两种清单／多候选／无相关清单 | 准确消费／真实选择／按已有要求 | 同一read，内容相关性 | 清单不是执行结果、不自动启动QA |
| standalone完成度／pipeline | 0和skipped／完整审计 | completion三片段、公共审计 | 经验与Scope Drift仍执行 |
| 完成度派发及inline失败 | 明确跳过或停止 | 公共决定 | 未知计数-1，不说成无Plan |
| NOT DONE、PARTIAL、UNVERIFIABLE／Verify结果 | 逐项处置；Verify FAIL先停止并回NOT DONE最高优先级关卡 | 公共完成度与验证；获准继续仍保留本轮fail | 不越过失败处置，保留skipped及未决 |
| 无CASE的Ship QA／有CASE | 不建run／新owner=ship只读run | QA_METHODOLOGY:ship | 仅准确映射和真实NOT_APPLICABLE |
| QA需写或缺条件／保存或finalize失败 | UNVERIFIED／保留open停依赖 | 同一八节报告和实际退出 | 无越权、无伪造终态 |
| QA功能安全数据FAIL／UNVERIFIED | 阻发布／明确风险决定 | 原始证据和缓解 | 接受不改成PASS |
| 必需清单或目标不可读 | 停止 | 主清单与完整输入 | 不算零问题 |
| 静态设计非前端／规范missing、canonical、invalid | 跳过／通用、完整结果、停止 | DESIGN_REVIEW_LITE | 无浏览器假证据或额外audit门 |
| 机械发现／视觉判断 | 同一Fix-First／页面检查建议 | 静态设计及技术清单 | 时机在统一处置前 |
| AUTO-FIX／ASK／未回答 | 最小验证修复／决定／不放行 | 主清单、权限和公共去重 | 保留真实skipped及CASE false |
| 有修复／零新修复／第三轮仍修 | 同轮提交重测重审／继续／停止 | 最多三轮修复 | 不要求重输Ship、不跳验证 |
| 上游成功／失败取消 | 按实际身份重读／保留未决 | 对应生产者及准确交接 | 不篡改正式文件或沿用旧绑定 |
| PR反馈不可读或不安全／有效、误报、已修、抑制 | 跳过／完整既有处置 | Review反馈合同 | 无裸读、无越权回复、真实历史 |
| 回复或历史部分失败 | 保留成功、补失败 | 实际API和文件结果 | 不重发或假原子回滚 |
| 外审不可用／有效新发现 | 限制无成功行／相同处置 | REVIEW_ADVERSARIAL_STEP | 不新增轮次，更新受影响清单证据 |
| 主功能经验命中／无命中／查询失败 | 核实后采用／如实继续／停止版本和CHANGELOG处理 | 外审及处置后，以一个合法关键词调用现有search --query、limit 5 | 只采用真实适用且未被反证的记录，无适用项说明后继续；未产生实际影响不称已应用，失败不当作无命中 |
| 版本四状态／非法结果 | 版本表分流／停止 | classify/write/repair | 真实根版本一致性 |
| patch／minor、major／队列变化或冲突 | 自动／决定／明确重排保留或停 | 兼容性及baseVersion排号 | 不以行数定级，不重复加号 |
| queue usage错误／真offline／版本半写 | 停止／本地并警告／重新classify | 既有工具退出和实际状态 | 不藏错、不承诺跨文件回滚 |
| 额外版本来源不受支持 | 停相关写入 | 项目既有发布约束 | 不自造参数、钉子或writer |
| CHANGELOG同版／TODO missing、invalid、满足、未满足 | 更新／Create或Skip、停、complete、保留 | Create才init，what全满足且有fixed才complete；最后stats | 相同完成重试无改动，版本或日期冲突停止，真实汇总 |
| 逻辑提交／失败或新变化 | 具名代码与测试一起／保留现场 | staged diff、真实署名 | 不改写用户历史或吞无关内容 |
| 最终代码变化、build存在／验证失败 | 真实执行／不push | Verification Gate | 新鲜完整适用结果 |
| Ship QA不current／currentness错误 | 新只读run／停止 | 既有检查 | 不改身份、不加版本豁免 |
| 远端同SHA／不同／push失败或状态变 | 不重复／普通push／停止 | ref查询和成功回查 | 无force，真实远端 |
| 文档入口可用／无变化／不可用失败 | 完整获准流程／省节／警告 | push后PR前 | 不冒充同步，新提交重核证据 |
| 开放PR已有／确认无／查询失败 | 更新／创建／停写 | gh/glab真实结果 | 不把错误当NO_PR |
| 审计插入非法／无CLI／部分平台失败 | 停发送／人工交接部分成功／只补失败动作 | 确定性替换及同一正文、真实平台查询与回读 | 未核实PR/MR及必需平台动作完成前不写shipped；无残留token、假URL或成功声明 |
| 标题正确／不符／回读仍失败 | 不改／helper修正／报告 | 写后核对、最多补一次 | 真实版本前缀 |
| PR/MR及必需平台动作已核实完成 | 写本轮真实shipped记录 | 既有正式write/read | 推送成功本身不足以进入本分支 |
| Ledger无来源、schema不通或写读失败 | 停记录、保留已交付结果 | 正式write/read | 不造字段、不重复外部动作 |
| 同轮恢复／新调用／只读QA变化或finalized | 准确续做／重审／新run | 真实产物、Git、平台 | 平台缺项完成并核实后才写shipped；幂等外部动作，不改旧身份 |
| 漏读Section／成功提示／无经验或保存失败 | 回准确阶段／marker规则／如实说明 | 现有分段、配置、学习 | 不重放成功动作、不凑记录 |

## Shared Building Blocks

| Existing capability | Invocation | Contract |
|---|---|---|
| PREAMBLE | tier 2，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| BASE_BRANCH_DETECT | 差异和合并前 | [Base](scripts/resolvers/gen-base-branch-detect.md) |
| PLAN_SELECTION_POLICY:standalone | 冻结模式与路径 | [Selection](scripts/resolvers/gen-plan-selection-policy.md) |
| SECTION_INDEX:ship, SECTION | 索引及九个分段触发点 | [Sections](scripts/resolvers/gen-sections.md) |
| REVIEW_DASHBOARD | 准备信息 | [Dashboard](scripts/resolvers/gen-review-dashboard.md) |
| SHIP_SUBAGENT_PROTOCOL | coverage-dispatch/collect，completion-standalone/dispatch/collect | [Protocol](scripts/resolvers/gen-ship-subagent-protocol.md) |
| SHIP_COMPLETION_AUDIT, SHIP_PLAN_VERIFICATION | 全Plan审计及Verify | [Completion](scripts/resolvers/gen-review-completion-audit.md) |
| QA_METHODOLOGY:ship | Verify后、最终失效仍按相同规则 | [QA](scripts/resolvers/gen-qa-methodology.md) |
| PRIOR_LEARNINGS, REVIEW_SCOPE_DRIFT | 两种模式核心评审前 | [Learnings](scripts/resolvers/gen-prior-learnings.md)、[Scope](scripts/resolvers/gen-review-scope-drift.md) |
| 既有parax-learning.ts search本地调用 | 外审及处置后、版本和CHANGELOG前，主功能关键词、limit 5 | [Learnings](scripts/resolvers/gen-prior-learnings.md) 的读取与实际应用规则；本合同规定此处输入及调用时机 |
| REVIEW_SUPPRESSIONS, CONFIDENCE_CALIBRATION | 核心判断及后续输出 | [Suppressions](scripts/resolvers/gen-review-suppressions.md)、[Confidence](scripts/resolvers/gen-confidence-calibration.md) |
| DESIGN_REVIEW_LITE | 技术清单和Fix-First前 | [Design Lite](scripts/resolvers/gen-design-review-lite.md) |
| REVIEW_PARALLEL_CHECKLISTS, REVIEW_CROSS_DEDUP | 技术清单及处置前去重 | [Checklists](scripts/resolvers/gen-review-parallel-checklists.md)、[Dedup](scripts/resolvers/gen-review-cross-dedup.md) |
| TEST_FAILURE_TRIAGE | 真实非预期测试失败 | [Failure](scripts/resolvers/gen-test-failure-triage.md) |
| REVIEW_ADVERSARIAL_STEP | PR反馈后、版本前 | [Adversarial](scripts/resolvers/gen-review-adversarial-step.md) |
| TODOS_POLICY:ship | CHANGELOG后、最终提交前 | [TODO](scripts/resolvers/gen-todos-policy.md) |
| CO_AUTHOR_TRAILER, CAPTURE_LEARNINGS | 提交署名、最后经验 | [Co-author](scripts/resolvers/gen-co-author-trailer.md)、[Capture](scripts/resolvers/gen-capture-learnings.md) |

主模板、九组Section模板、manifest和实际生成正文一起核对。manifest只登记；Claude读指针、Codex既有构建内联，同一业务、各自真实宿主能力。分段保持tests/test-coverage/plan-completion/pre-merge-review/design-review-lite/adversarial/changelog/todos/pr-body；设计分段由发布前评审在合并发现之前触发。Ship清单通过本地覆盖正文调用已定writer，不增加生成器或占位。

前言间接的slug、base、配置、会话、升级、路由、问题偏好、决定和上下文能力由公共前言统一管理。公共内容和运行时reader必须实际满足正式Plan、独立CASE、报告及QA合同；仅构建成功不证明接通。无法满足时报告并停依赖，不以旁路解析、兼容字段或重复散文冒充实现。

## Reference Alignment

对照对象是gstack Ship主模板、生成正文、manifest及九组分段模板和生成正文。双方占位、实际绑定、命令、前言等级和跨Skill消费者从源文件枚举，不只看名称。允许差异仅为去角色视角、参考自己的产品业务、明确不要的功能、同一机制用TS收紧、已要求业务及ParaX公共动态构建。

### Flow and Artifact Pairing

| Reference | ParaX | Boundary |
|---|---|---|
| 主入口、base、Dashboard、分支及分发检查 | Entry、准确Plan与branch-policy | 正式输入和真实项目权限 |
| tests及bootstrap、failure triage | 既有tests正文和公共分流 | 不重写公共构建，使用项目命令 |
| coverage、原样PR图 | 覆盖正文、既有派发、临时JSON | 同一机制，原样插入 |
| test-coverage.md:221-249的Ship清单 | Ship Test Plan Artifact | 相同目录形状、命名、四节、生成时机；同一TS writer/read收紧结构 |
| qa:111-122、qa-only:61-72的清单消费 | 两种来源的正式read及实际相关性选择 | 准确路径与内容校验，不以时间证明归属 |
| plan-completion、Verify | 完整Plan、独立CASE、公共审计 | 已要求的有界Ship QA独立执行 |
| review-army和设计静态检查 | pre-merge-review、Design Lite、技术清单 | 去角色，设计在统一修复前 |
| 同轮修复重测重审、最多三轮 | Fix-First | 不要求用户重新调用 |
| greptile、adversarial及主功能经验检索 | Review既有反馈合同、公共独立复核、现有learning search | 外审后按主功能关键词再次查经验，再进入版本和CHANGELOG；查询失败停止后续依赖 |
| version、changelog、TODO、bisectable commits | 现有工具与对应阶段 | 三段SemVer、正式根TODO、真实版本来源 |
| verification、push | 实际执行、既有currentness、普通push | 实际执行与已有currentness，普通push及回查 |
| document-release、PR | 完整入口可用则执行，否则真实警告；最终PR | 时机保持push后PR前，不造缩水流程 |
| metrics、提示、经验 | 正式Ship行、marker和CAPTURE_LEARNINGS | 真实交付记录、适用提示及经验 |

### Placeholder Pairing

| Reference placeholder | ParaX placeholder or existing location |
|---|---|
| PREAMBLE, BASE_BRANCH_DETECT | 同名能力，前言tier 2 |
| SECTION_INDEX:ship | SECTION_INDEX:ship |
| SECTION:tests/test-coverage/plan-completion/adversarial/changelog/pr-body | 同名六分段 |
| SECTION:review-army | SECTION:pre-merge-review |
| SECTION:greptile | 可选反馈正文，复用Review合同 |
| REVIEW_DASHBOARD, CO_AUTHOR_TRAILER | 同名能力 |
| ADVERSARIAL_STEP, LEARNINGS_LOG | REVIEW_ADVERSARIAL_STEP、CAPTURE_LEARNINGS |
| CHANGELOG_WORKFLOW | 既有changelog正文 |
| PLAN_COMPLETION_AUDIT_SHIP, PLAN_VERIFICATION_EXEC | SHIP_COMPLETION_AUDIT、completion三片段、SHIP_PLAN_VERIFICATION |
| LEARNINGS_SEARCH:query=release ship version changelog merge pr | PRIOR_LEARNINGS |
| SCOPE_DRIFT, CONFIDENCE_CALIBRATION | REVIEW_SCOPE_DRIFT、CONFIDENCE_CALIBRATION |
| DESIGN_REVIEW_LITE | 同名公共能力及既有设计分段 |
| REVIEW_ARMY, CROSS_REVIEW_DEDUP | REVIEW_PARALLEL_CHECKLISTS、REVIEW_CROSS_DEDUP |
| TEST_COVERAGE_AUDIT_SHIP | 覆盖正文、coverage两片段及本地清单writer调用 |
| TEST_BOOTSTRAP, TEST_FAILURE_TRIAGE | tests正文、TEST_FAILURE_TRIAGE |
| ParaX独有Plan选择、QA、抑制、TODO分段 | PLAN_SELECTION_POLICY:standalone、QA_METHODOLOGY:ship、REVIEW_SUPPRESSIONS、SECTION:todos、TODOS_POLICY:ship |

### Command Pairing

| Reference responsibility | ParaX consumer |
|---|---|
| base、slug、config、分支 | parax-base-branch、parax-slug、parax-config、parax-branch-policy |
| Plan搜索、正文、CASE | 公共选择、parax-plan read-published、Case正式reader |
| 日志、范围、统计、清单派发 | parax-review-log、parax-diff-scope、parax-checklist-stats、现有公共协议 |
| 外部复核 | parax-codex和公共宿主协议 |
| 设计规范、报告和图片 | parax-design正式system/approval/audit readers及实际读图 |
| QA执行与视觉结果 | parax-qa-run、已有执行器及所属视觉输入合同 |
| 测试清单文件写读 | parax-test-plan write --source eng-review或ship；同一read |
| 测试、build、bootstrap | 项目真实命令和既有tests正文 |
| 版本及PR标题 | parax-version-bump、parax-next-version、parax-pr-title-rewrite |
| TODO | parax-todos与公共ship分支 |
| Git、gh/glab | 同类普通操作、真实权限、平台响应及回读 |
| document-release | 完整入口真实可用才调用，不伪造同步 |
| 主功能经验再次检索 | 现有parax-learning.ts search --query "<keyword>" --limit 5；本地adversarial正文，位于版本及CHANGELOG前 |
| 学习、提示和前言间接能力 | parax-learning、parax-config、既有marker及Preamble合同 |

## Verification

合同静态核对和产品运行分开，文件存在、构建、正式返回、模型消费及真实发布各有证据，不合并声称完成。

| Area | Required verification |
|---|---|
| Contract consistency | 正文、流程图、分支表一致；共享内部分支引用所属合同 |
| Alignment | 双方主模板、所有分段、实际展开、占位、绑定、命令、消费者和前言层级逐项配对 |
| Upstream combinations | 无Plan、Plan无CASE、部分上游、未收尾、坏引用、缺图、错来源、未发布、reader失败真实区分 |
| Full consumption | 完整九字段、独立CASE所有Then、完整批准图、选定报告截图、两种测试清单的实际用途 |
| Test plan roundtrip | 两种source闭集、路径和generatedBy匹配、三行元数据、四节、全部快照字段、同名冲突、结构错误、读写失败；两QA消费者接受Ship清单且不当执行结果 |
| Review sequence | 不重复bootstrap；设计在统一处置前；同轮修复重测重审；三轮未收敛停止；可选页面报告与明确视觉要求分开；外审及处置后、版本前执行主功能关键词经验检索，合法命中须核实采用，无命中继续，失败停止 |
| Ship QA | 准确owner、只读映射、同一八节报告、真实退出、UNVERIFIED决定、最终currentness与新run |
| Release | 四版本状态、base排号、usage与offline、半写、具名逻辑提交、真实远端、PR更新与查询失败、原样正文和标题回读 |
| Records and recovery | 真实闭集字段与计数；严格回读；部分成功只补失败保存；新调用重审但外部动作幂等 |
| Public integration | 不改冻结生成器；消费者和runtime reader须按产物合同接通；生产及测试各查孤儿，不以只有测试调用认作生产使用 |

实施时先读参考同类测试再做定向验证，不用自造断言逼出新机制。全量单测、Browser和付费E2E按真实授权；同版免费和付费各完整两轮才是产品验收，失败、跳过和没跑不拼成完成。本合同静态核查不算产品测试轮次。
