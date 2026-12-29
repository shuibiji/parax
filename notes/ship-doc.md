# Ship Contract

## Purpose

`/ship` 检查当前交付范围，完成测试、覆盖审计、发布前评审、版本与变更说明、提交、推送及 PR/MR 交付。终点是实际交付到代码托管平台的 PR/MR。

本入口可以独立运行。有正式 Plan 时核对完整需求和实际存在的独立 CASE；没有 Plan 时依据用户要求、实际改动和项目规则完成检查，不要求先补跑规划链。已有 Review、QA 或设计报告是本轮输入；Ship 仍需核对当前代码和最终发布状态。

## Governing Rules

- 固定目录、命名、Markdown 节点、记录字段、状态及正式读写归对应 TypeScript 能力；模型负责理解、判断和用户决定的语义，不手工修补正式记录。
- 公共前言使用 tier 2，公共动态构建按独立合同和既有接口引用。产物身份和正式读写由所属能力管理。
- 正式产物由各自生产者管理。可选材料缺席正常略过；真错误保留原诊断，跳过受影响的可选输入或暂停必需输入所依赖的步骤，其余工作继续。
- 正常 `/ship` 请求授权约定的普通交付动作；项目或本轮明确限制优先。保护分支、行为取舍、重大版本、冲突、破坏性操作和额外付费仍遵守真实权限。
- 只按具名文件暂存和提交，不全量暂存，不使用 force push，不提交秘密、临时证据或无关改动。
- 区分实际通过、实际失败、未验证、不适用和执行失败。用户接受风险不改变原始结果，历史绿色不覆盖本轮失败。
- 对外内容先组成准确文件、检查一次，再发送同一内容；可能公开的 PR 不夹带认证信息、内部秘密或不可公开的证据。

## Contract Relations

| Producer or consumer | Contract | Ship responsibility |
|---|---|---|
| Plan | [Plan](plan-doc.md#formal-plan) | 冻结准确正式引用，完整读取九字段快照，核对完整需求 |
| Plan Review | [Plan Review](plan-review-doc.md) | 消费已正式写回的需求、范围和失败处理，不强制前序全跑 |
| PDR and design producers | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15)、[Consultation](design-consultation-doc.md)、[Shotgun](design-shotgun-doc.md) | 使用选定 Plan 每屏最终采用行的准确 PNG、方向和备注，不更改批准 |
| Engineering Review | [Engineering](plan-eng-review-doc.md) | 消费工程失败模式、Implementation Tasks 及实际交付的工程清单 |
| CASE | [Case Planning](plan-case-review-doc.md)、[Case Review](case-review-doc.md) | 读取准确独立 CASE，逐场景核实现与断言 |
| Autoplan | [Autoplan](autoplan-doc.md#publication-and-handoff) | 使用正式交接的准确引用；中间保存不冒充整轮完成 |
| Implement | [Implement](implement-doc.md) | 核对实际代码和执行证据，不以实施总结替代检查 |
| Review | [Review](review-doc.md) | 读取相关记录，发布前重新审当前范围；APPROVE 不代替当前检查 |
| Design HTML and Review | [HTML](design-html-doc.md)、[Design Review](design-review-doc.md) | 只消费明确选用且相关的源码、报告和截图，区分原型、静态检查及运行页面证据 |
| QA and QA-only | [QA](qa-doc.md)、[QA-only](qa-only-doc.md) | 历史结果作辅助；有 CASE 时发起本轮 owner=ship 有界只读检查；交付 Ship 测试清单供后续检查使用 |
| TODOs | [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 经 ship 分支核实并完成实际交付的待办，实际交付后才记 shipped |
| PR/MR and Ledger | 本合同的交付与记录规则 | 使用本轮真实结果，保留部分成功；Ledger 不决定是否 bump、push 或创建 PR |

## Inputs and Outputs

| Item | Identity and location | Consumption |
|---|---|---|
| Repository scope | 当前仓库、准确分支、实际 base、提交及工作树改动 | 分支安全、合并、测试、完整差异、最终验证和交付 |
| Test run records | `parax.db:parax_test_evidence` 及 `logs/` | `parax-evidence.ts run/check`；测试阶段记录，最终验证检查准确命令和内容是否仍适用 |
| Formal Plan | `parax.db:parax_plans`，以 `parax-plan://<slug>/<plan_key>` 引用 | 同一次严格快照的完整正文和结构字段 |
| Independent CASE | `parax.db:parax_cases` 按 `project_id` 和 `plan_id` 关联正式方案，以 `parax-case://<slug>/<plan_key>` 引用 | 独立保存完整场景及每个 Then |
| Phase tasks | 可选的 `parax.db:parax_phase_tasks` 记录，见[阶段产物](autoplan-doc.md#artifact-ownership) | 需要追溯任务时使用交接的 `run_id` 及 `parax-phase-tasks.ts read <run_id>` 快照，核对 `metadata.plan`、`metadata.phase`、`tasks`、相关文件与 Verify；不发布或重新聚合 |
| Engineering test plan | `parax.db:parax_test_plans` 中 `source=eng-review` 的清单 ID | 完整四节内容只作相关依据，不改名成 Ship 产物 |
| Design evidence | 选定报告、索引所指报告、baseline、PNG 或明确选用的 HTML | 各自 reader 和实际内容，核对范围及适用性 |
| Coverage audit | 本轮私有临时 JSON 的 `coverage_pct/gaps/diagram/tests_added` | 真实覆盖、实际新增测试和 PR 原样插入 |
| Ship test plan | `parax.db:parax_test_plans` 中 `source=ship` 的清单 ID | 覆盖审计后生成，QA、QA-only 通过同一正式 reader 读取 |
| Completion audit | 私有临时 JSON：成功回执保留 `total_items/done/partial/not_done/changed/unverifiable/summary`，失败回执保留 `audit_failed/reason` | [Step 8](#completion-verification-and-bounded-qa) 决定后续 Verify、PR 正文和 Ship 记录使用的计数 |
| Ship QA | `parax.db:parax_qa_runs` 和 `qa-runs/<uuid>/evidence/` | 准确 owner、源输入、执行结果和 currentness |
| Release files | 项目版本来源、指定或固定的 npm manifest 及其已有 npm 锁文件、CHANGELOG.md、根 TODOS.md | 在适用且获准的版本写入和具名提交阶段使用 |
| Review and Ship records | `parax.db:parax_reviews` | `parax-review-log.ts write` 返回事务回执 `ledgerPath/records`，仅结果未明且需要时补读 |
| Delivery | 远端实际提交及准确 PR/MR URL | 消费本次实际平台回执；仅在结果未明且需用时查询，不从 Ledger 推定 |

DESIGN.md、TODOS.md 固定在项目根目录。正式 Plan、CASE、清单、测试与 QA 运行记录及评审账本按项目存入 `parax.db`。QA 报告工作稿、证据附件及测试日志保存在 `projects/<slug>/` 下；私有审计 JSON 和 PR 正文使用临时文件。版本文件、CHANGELOG 和根 TODO 的获准变更按具名提交处理。

## Execution Flow

```text
进入 /ship：同轮续做先定位首个未完步骤，沿用准确输入、决定和回执；新调用执行 tier 2 前言，按项目约束办理
  ├─ 只要求方案 → 仅交方案；已授权但宿主暂限项目写入 → 待写，先做独立检查，实际可写后续原步骤
  ├─ 只要求商店上架或第三方代办 → 说明范围，不代做也不改为仓库交付
  └─ 仓库交付 → 明确直接需求沿 standalone；需要选择 Plan 才用公共选择
      ├─ 合法且相关 Plan → pipeline，复用完整严格快照
      ├─ 公共选择结果允许独立继续 → standalone，保留真实缺席或错误说明
      ├─ 需用户选定目标 → 沿公共候选选择，未决定停选择依赖
      └─ 公共选择结果要求停止或等待 → 只停依赖该 Plan 的步骤
    → 在入口分支冻结 Plan 或 standalone → SECTION_INDEX:ship → Step 1 首项：按下文预检规则检查分支
      ├─ detached／策略基线未知／策略错误／项目不允许所需动作 → 停止
      ├─ 当前分支允许交付 → 留在原分支
      └─ 当前分支受保护 → 创建或复用前读候选回执；仅 protected=false 可确认创建或明确确认复用
          ├─ 其余候选或名称无效 → 换名或停止；远端未知 → 停在预检
          └─ 获准且切换成功 → 继续；未切换成功 → 停在预检
    → Step 1 的三级基线子节：在实际交付分支探测一次，传入已校验的 status.base，直接采用输出的平台和基线
    → git status -uall → 首次 diff/log（用 refs/heads/<base>，只有远端跟踪引用时用 refs/remotes/origin/<base>；无可比较引用则报 Git 原错，不提前 fetch）
      ├─ dirty／untracked／范围变化 → 核对归属，不全收、丢弃或自动 stash
      └─ 既无交付差异、也无待推提交和 PR 更新 → 无交付内容，不造版本或 shipped 行
    → 完整输入与 Dashboard
      ├─ CASE 真缺席 → 仍审完整 Plan
      ├─ CASE 存在 → 复用本轮完整 CASE 正文及对同一 Plan 完整批准列表的关联校验结果，只补缺项；按场景和 Then 审代码及断言
      ├─ 可选清单／设计／历史 QA 缺席 → 略过；选定来源读取失败报原错，只停受影响的核对
      ├─ 部分上游／未收尾报告／旧证据 → 消费仍适用内容；有阶段任务交接时按需用 `run_id` 读取该批记录，设计按每屏最终采用行
      └─ 选定输入坏了／悬空引用／reader 不足 → 停依赖
    → 分发流水线：按已确认的全部交付路径核实新增入口，含未跟踪文件
      ├─ 已有或不适用 → 继续
      └─ 缺失 → 明确补充／延期登记根 TODO／不需要，补充只在获准范围
    → fetch 实际 base 并 merge → 仅在权限内处理无歧义的简单冲突；失败、复杂或有歧义保留现场，合并成功才测试
    → tests Section：合并后的代码上准备项目测试，读取项目文档及真实测试证据
      ├─ 有测试 → 使用已有命令，仍不明确才询问；无测试 → 按 QA 测试准备分支和实际权限处理，保留已有 CI
      └─ 真失败或受限 → 报实际原因，只停依赖项；已有测试和成功回执照常使用
    → 有适用且获准的测试套件就经 run 分别执行和记录；无测试或无许可保留未执行
      ├─ 工具参数错误 → 修正调用，不当作测试退出；环境继承，不自动加载认证文件
      ├─ 命令敏感或安全扫描受阻 → 遮蔽入账文本，不保存原敏感命令
      ├─ 日志或记录保存失败 → 警告，保留命令真实结果，不伪称已保存
      ├─ 日志截断或旧日志 → 0600、2MiB及仅30天前测试日志清理，保留真实限制
      ├─ 测试中内容变化 → 保留退出和日志，不认证变化后的代码
      ├─ 启动失败 → 127及真实诊断，不当作测试通过
      ├─ 通过 → 进入项目评测
      └─ 失败 → TEST_FAILURE_TRIAGE：本轮造成或归属不明则停发布
          └─ 确认既有失败 → 按公共规则修复、登记 TODO 或明确跳过；处置完保留真实失败和决定，进入项目评测
    → 项目评测：执行受影响且已获准的既有套件，失败停发布；无适用套件、未获准或评测通过则进入 coverage。PR 保留真实结果、未执行原因及已有费用
    → coverage：按实际差异审计和画图；按权限补测，按下文覆盖审计上限执行并说明未审范围
      ├─ 纯测试差异 → 跳过整步覆盖审计及本轮Ship清单，直达完成度
      ├─ 派发或收集依公共协议走 inline 时 → 执行同一审计；仍不完整则报告未知和缺口
      └─ 实际审计 → 交接补测权限、准确命令和标签；记录补测前测试文件数，逐路径标记覆盖、缺口和测试质量
          ├─ 发现本次改动造成的回归 → 获准时优先写回归测试；真实失败仍回处置
          ├─ 跨组件或 mock 遮蔽真实边界等 → 标记 E2E，获准才补测，其他保留未执行
          ├─ 提示词、系统指令、工具定义或关键LLM调用 → 标记EVAL
          │   ├─ 有项目评测框架且获准 → 按已有框架补充并执行
          │   └─ 无框架或未获准 → 保留人工待评测或未执行说明，进入图和 PR
          ├─ 无框架且已拒绝bootstrap → 只分析和画图，明确未生成测试
          ├─ 补测需要初始化 → 返回测试准备，取得批准再执行
          ├─ 执行新增测试 → 保留实际通过结果供父流程具名提交；失败只修正一次
          │   └─ 仍失败 → 错误试建只撤本轮改动并标缺口；真实产品失败保留并回发现处置
          └─ 汇总前后测试文件数、逐路径质量及实际缺口 → 保存原始 JSON 及完整 diagram；父流程用 gaps 汇报缺口，按 tests_added 与通过结果具名提交
          → 覆盖率决定：项目Minimum/Target，缺省60%/80%
            ├─ 达Target → 继续
            ├─ 达Minimum未达Target → 明确补测／接受风险／有意不覆盖
            ├─ 低于Minimum → 明确补测／override
            ├─ 获准补测 → 生成合计最多两轮，包含首次；仍不足则明确决定，不无限重试
            └─ 百分比未知 → 说明跳过比例门，保留未知；实际决定写入PR
    → Ship Test Plan：覆盖分析后生成四节清单，写前校验，原子保存并展示回执中的清单 ID（`path` 主键）
      ├─ 无 Plan／无 CASE／无新测试或无缺口 → 仍写真实适用检查，不适用写原因
      └─ writer 缺失／校验或写入失败 → 保留审计，只停清单依赖
    → Step 8：按本轮模式处理完成度
      ├─ standalone → 不做审计，摘要参数为空，计数 0/0；Verify skipped，Ship QA 不建 run
      └─ pipeline → 审入口冻结的完整 Plan，需要时按公共协议内联执行
          ├─ 审计成功（含内联成功）→ 从回执取计数和摘要，处置完成度；零条目保留跳过原文，部分审计说明范围
          │   └─ 上游范围或产物错误 → 返回准确生产者；未正式解决保留未决
          └─ 子任务不可用或失败，内联仍失败 → 保留原回执；明确选 A 则计数 -1/-1、摘要参数为空；选 B 或尚未决定则停在审计，不进 PR 或记账
        → Step 8.1：审计成功并完成处置或双失败选 A 后，独立执行 Plan Verify
          ├─ 按下文链接的 Step 8.1 入口规则进入 QA-only intake，复用 Step 1 的平台和基线
          └─ 取实际 pass／fail／skipped 和逐项结果；保留真实 FAIL，沿用或取得先修／披露继续的决定
        → 完成 Verify 处置后，另做 CASE 有界 QA
          ├─ 真无 CASE → NOT_APPLICABLE，不造 run
          └─ 有 CASE → owner=ship、同一八节报告、准确映射的只读执行
              ├─ 需写操作／缺条件 → UNVERIFIED；真实执行和证据进入同一报告
              ├─ 报告或封存出错 → 沿公共 QA 保存规则只补未完成项；结果未明且需用才核实
              ├─ finalized 且仍适用 → 消费同一结果；open 且仍适用 → 续做；状态未明仅停依赖
              └─ FAIL 按同一结果的先修／披露继续决定；UNVERIFIED 披露数量和原因后继续
    → 两种模式都加载经验和 Scope Drift
    → pre-merge-review：完整主清单、Plan／CASE、置信度
      → design-review-lite，在技术清单和统一修复之前
        ├─ 非前端 → 跳过且不写记录
        ├─ 根规范 missing／canonical／读取错误 → 通用原则／完整结果／只缓依赖项，继续有独立依据的检查
        ├─ 机械缺陷 → 同一Fix-First
        └─ 视觉判断 → 建议实际页面检查；缺少可选报告时直接继续
      → 技术清单、去重、Fix-First
        ├─ 必需清单或完整目标不可读 → 停止
        ├─ AUTO-FIX → 授权内修复并验证
        ├─ ASK → 用户修复或明确接受，未回答不放行
        ├─ 有修复 → 具名提交，验证修复并同轮重审；最多三轮，第 3 轮仍修则停止
        └─ 一轮无新增修复且必要处置完成 → 真实via=ship review记录
    → adversarial：三家宿主均按公共独立复核执行
      ├─ 不可用 → 保留限制，不造成功记录
      └─ 按公共结果区分展示与需处置项；更新受影响证据，复查仅依公共规则
    → 按本分支主功能再次检索经验（一个字母数字或连字符关键词，limit 5）
      ├─ 合法命中 → 核对适用性，仅采用适用且未被反证的教训；没有适用项则说明并继续
      ├─ 无命中 → 如实继续
      └─ 查询非零或结果非法 → 报实际错误，跳过失败材料，继续版本及CHANGELOG处理
    → ParaX 在 GitHub Releases 首次正式发布成功前的普通 Ship → 沿用当前版本，不排号、不自动改版，直接按实际版本进入 CHANGELOG；首次正式发布准备使用 1.0.0，实际对外发布另需最终批准
    → 其余适用版本流程：version classify
      ├─ FRESH → 破坏性变更或里程碑询问 major；否则有新增功能信号或差异达到 500 行时询问 patch 或 minor，其余兼容修复、文档或配置用 patch；从 base 排号
      ├─ ALREADY_BUMPED → 沿用本轮级别，缺失时按首个变化的版本分量取级别；从 base 核队列，变化则明确重排或保留
      ├─ DRIFT_STALE_PKG → repair 对应的 manifest 与已有 npm 锁文件，不再 bump 或排号
      └─ DRIFT_UNEXPECTED／非法结果 → 停止
      → queue：用法错误即停；成功时直接采用返回的 `version` 和 `warnings`，离线成功也遵循此规则
      → 活跃其他工作区冲突：明确前移或停止同步
      → write失败或半写：保留真实状态，重新classify走合法路径
      → FRESH成功写入版本后、CHANGELOG前 → 既有decision write记录实际版本、级别和理由，保留写入回执
          ├─ 写入成功 → 使用实际记录继续
          └─ 写入未确认 → 报告停点，保留真实版本并继续
      → ALREADY_BUMPED或repair → 跳过常规发布决定记录
    → CHANGELOG：同版本更新同一节，不重复
    → TODOS_POLICY:ship：按公共缺席／格式错／正式开放项分流；用本次交付和完整 what 核对并按编号 complete
      → 只停失败的待办操作，继续独立项和发布；用实际回执与 stats 汇总
    → 按逻辑具名提交；本轮改过的正式 TODO 和版本、CHANGELOG 放最终组，失败保留现场
    → 最终Verification Gate
      ├─ 在各套测试的原启动目录按预期标签及准确命令调用 check；已知真实失败沿原处置，不用过期掩盖
      ├─ check 参数错误 → 按原退出处理并纠正调用
      ├─ 本轮同套未落盘回执仍适用 → 按该次真实退出判断，不为补存重跑；非零阻止推送
      ├─ FRESH → 复用；有效 MISSING 或可补跑的 STALE，退出为 null 或 0 → 按原授权补跑该套一次；补跑失败不推送
      ├─ 记录读取出错 → 报原错；无可用回执时停依赖判断
      └─ 确无测试或初始化已拒绝 → 如实未测试，不虚构预期标签
      ├─ 有build → 按项目及本轮权限单独执行
      ├─ 必要验证失败或未完成 → 不push；记录保存失败本身不改写真实测试结果
      ├─ Ship QA 退出 3、current=false → 保留原因和原 overall
      │    ├─ 输入、范围、工作区或目标确有变化且仍需验证 → 新开只读运行，按实际结果处置
      │    └─ 输入未变，仅缺执行时的输入正文 → 保留未核实，不重跑
      └─ currentness 检查出错 → 报原错，停依赖判断，不手改身份
    → 再次分支检查及普通push
      ├─ 远端指向同一提交 → 不重复 push
      ├─ 首次推送建立 upstream；成功 → 确认准确远端结果
      └─ 拒绝／失败／保护状态变化／不一致 → 停止，禁止force
    → push后、PR前的可选文档同步
      ├─ 完整入口可用且获准 → 完整执行；按文档回执的文件和提交核对受影响验证；沿用实际推送结果，再准备 PR
      ├─ 无变化 → 不造文档节
      └─ 不可用／失败／非法结果 → 警告，保留部分成功，不冒称同步
    → Step 19：沿用 Step 1 的平台和基线，组装同一份 PR/MR 正文，不加固定署名
      ├─ 有界 QA 换过运行 → 用最终适用的封存回执更新运行目录与三项 QA 字段，供 PR/MR 和 Step 20 共用
      ├─ Step 7 有覆盖图 → 原样插入；合法跳过 → 披露原因
      ├─ Step 8 成功 → 原样插入摘要一次；双失败选 A → 从原回执取 reason 写入正文；standalone → 使用独立交付固定句
      ├─ 相同源仓、源分支及目标基线的开放条目已有／确认没有 → 用已检查的正文更新／创建；缺必需字段或仍有占位符则停发送
      ├─ 查询失败／正文插入错误 → 停平台写入，不当不存在
      ├─ 无CLI → 交付实际已推分支和人工创建方法，交接部分成功；PR/MR未核实完成前不写shipped
      └─ 更新遇指定平台退役错误 → 同一权限及内容走既有平台替代接口；其他平台写入或回读失败只补未完成动作，不写 shipped
    → 平台回读确认 PR/MR 及必需动作完成 → Step 20：以本轮完成度、Verify 和独立 Ship QA 结果写正式记录，核对写入事务回执 `ledgerPath/records`，仅结果未明且需要时补读
      ├─ schema不接通／写读失败 → 停止记录，不重开 PR 或补造成功行；直接交付真实 PR/MR URL、原错和账本停点
      └─ 成功 → Section self-check：按各步骤提供的完整分段核对执行情况，漏项从首个未完成动作补起 → 经验、准确交接
    → 同轮从首个未完步骤续做；新调用按当前来源重审，版本、push、PR 依实际状态幂等
      ├─ 同次仍适用的 finalized → 直接消费；输入或 checkout 已变且需验证当前状态 → 新 run
      └─ 只补报告、Ledger或平台保存 → 不重放成功检查和副作用
```

## Entry and Input Consumption

### Selection, Branch and Scope

新调用先区分[实际宿主模式](scripts/resolvers/preamble/gen-plan-mode.md#flow)和本轮业务授权。只要求方案时仅做方案；项目政策禁止的操作不执行。已授权的源码、测试、版本、根 TODO、Git 或交付操作受宿主暂限时，保留准确目标、原输入、决定和停点；先做许可内的读取、检查与状态目录记录，待写不挡正常退出。实际可写后回原步骤按既有授权续做，不重问、不重放；不执行规划评审的退出门。

在入口分支选定并冻结 Plan 或 standalone。已明确按直接需求或准确非 Plan 来源独立交付时直接使用该输入；已有主要 Plan 再补材料仍受原 Plan 约束。其余用 `PLAN_SELECTION_POLICY:standalone` 按 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) 消费已有来源与完整快照。pipeline 传 `SHIP_MODE=pipeline`、准确 `PLAN_PATH` 与 basename `PLAN_BASE`；standalone 传 `SHIP_MODE=standalone`、空 `PLAN_PATH` 与 `PLAN_BASE=none`。确认改用新来源时，按实际交付引用严格读取，一次更新 `SHIP_MODE/PLAN_PATH/PLAN_BASE` 及快照；新来源只影响相关下游。冻结后仅 Claude 展开[分段索引](scripts/resolvers/gen-sections.md#flow) `SECTION_INDEX:ship`，再进入 Step 1。

Step 1 首项运行 `parax-branch-guard.ts status`。detached、策略基线未知或策略命令错误就停止；项目禁止的分支操作不改用 worktree 绕过。当前分支允许交付就留在原处。受保护时，`ask` 只接受用户给出的完整名称并校验；`smart` 可给出建议，用户另给的名称仍须校验。

Ship 从 `suggest` 读取 smart 建议，从 `validate` 读取手输名称的校验结果。仅在候选名称有效且远端状态已知时，回执中的 `protected` 表示该名称是否命中 `status` 所用的有效策略基线或保护模式；基线未知时，命中已知保护模式返回 `true`，其余返回 `null`。名称是否合法、是否已存在仍看各自字段。只有 `protected: false` 才可请用户确认创建，或在已重名时明确确认复用；获准后才创建并切换或切到已有分支。其余候选沿用换名或停止的选择。`status` 的非预期失败按设置或 Git 原错停止。`validate` 仅退出 2 且 stdout 返回 `valid:false` 时换名，其余退出 2 报 stderr 原错并停止，远端未知（退出 3）停止。只有 Ship 使用候选的 `protected`；Implement 不读取它。

原分支已获准，或获准切换且实际成功后，在同一步的 `### Detect platform and base branch` 中展开一次 `BASE_BRANCH_DETECT`。按[基线探测](scripts/resolvers/gen-base-branch-detect.md#flow)用 `--fallback-base` 传入入口已校验的 `status.base`，直接使用输出的 `PLATFORM` 和 `BASE_BRANCH`。

接着用 `git status -uall` 列出已暂存、未暂存和未跟踪的文件；检查交付范围时按需读取未跟踪文件的实际内容。首次 `git diff <comparison-ref>...HEAD --stat` 和 `git log <comparison-ref>..HEAD --oneline` 用完整引用 `refs/heads/<base>`，仅有远端跟踪引用时用 `refs/remotes/origin/<base>`；无可比较引用就报告 Git 原错，不提前 fetch。Step 3 成功合入 `refs/remotes/origin/<base>` 后，以该完整引用作为 `<comparison-ref>` 和完成度审计（含子任务）、范围检查的 `DIFF_BASE`，覆盖审计、CHANGELOG 和 PR 摘要都按这次合入的远端基线比较，排除上游提交。fetch、后续版本和 Step 19 PR/MR 都沿用同一个基线分支名，平台参数不带 `origin/`。

用户改动不丢弃、不自动 stash。不把未知或无关改动加入交付。只有既无待交付差异、也无待推提交和 PR 更新时，才结束。按[通用 Dashboard](scripts/resolvers/gen-review-dashboard.md#flow) 读取实际账本，仅以准确 Plan 或独立分支的结果作准备信息；保留本轮对同一 Plan 和 CASE 已取得的完整正文与关联校验结果，供下游直接使用。缺工程记录说明本轮仍做预审，大差异按实际范围提示工程评审；相关前端缺设计记录说明本轮静态检查及可选页面审查。不写规划 Dashboard 或改写 Plan Review Report，历史 clean 不代替本轮评审。

分发检查覆盖确认交付的全部已提交、已暂存、未暂存和未跟踪路径，不截断列表。新独立 CLI、库或工具按实际发行要求检查流水线。缺失时选择在授权内补充、延期登记根 TODO 或不需要。延期按已批准的决定使用[根 TODO writer](scripts/resolvers/gen-todos-policy.md#flow)，只在 PR 说明实际保存结果；不借此写回 Plan 或执行发行。在测试前 fetch 实际 base 并 merge；只在已有授权内处理无歧义的简单冲突；fetch 失败、复杂或有歧义的冲突保留现场，不改写历史。

Ship 的交付是代码托管平台 PR/MR。商店上架和第三方网站代办不在本入口范围；仅请求这些目标时说明范围，不自行改为仓库交付。混合请求只办理已授权的仓库部分。ParaX 实际发布到 GitHub Releases 须最终批准；其他项目执行 `npm publish` 仍需另获最终批准。

### Plan and Partial Upstream Work

沿用选定 Plan 时 `parax-plan.ts read-published` 返回的[完整快照](plan-doc.md#formal-plan)，读取正文、完整需求、约束、验收和实际节点，分别处理 `failureModes` 与 `engFailureModes`。`implementationTasks` 与已交接的阶段任务仅辅助定位；CASE 和清单独立消费。

已发布的需求、设计及工程修改按实际内容使用，不因推荐链未跑完一律拒绝，也不以中途记录存在宣布上游完成。工程问题、失败模式和限制进入实际发布判断，Implement的准入不机械复制成Ship入口门。Autoplan只交接实际正式路径，不用工作稿或候选替代。

工程清单从显式 ID、准确交接或经确认相关的候选取得，用 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) 的 `read <id>` 读取。按交接的清单 ID、完整四节正文及当前需求核对适用性，不按时间或分支推断 Plan 归属。真缺席可据其他材料检查，选定记录有误或读取失败就停依赖，不改名、不代写。

### Independent CASE

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 通过正式 Plan 的 `plan_id` 定位 `parax.db:parax_cases` 记录，核对报告中的普通链接是否指向 `parax-case://<slug>/<plan_key>`。记录和引用均无才按缺席；有记录时即使报告没有链接也使用它。沿用本轮 Dashboard 已取得的同一 CASE 全文及对该 Plan 完整 `approvedMockups` 的关联校验结果。缺全文才读该条记录，缺关联结果才按[正式关联校验](plan-case-review-doc.md#case-preparation-and-independent-review)使用 `parax-case-validate.ts`；摘要不代全文，不筛图放行。错链、悬空引用、坏结构或不可读只停相关依赖，工作稿不冒充正式记录。

每场景和每个Then分别核实现与真实断言，保存 `id/implemented/asserted`；false保留为发现，不抄历史true。CASE之外的要求仍由完整Plan完成度承担。

### Design and QA Evidence

消费选定 Plan 的设计文字和适用根系统；按 [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 保留全部原始 `path` 供 CASE 关联。从 `lib/config/settings.ts` 导入 `paraxStateRoot`，用 `mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))` 按选定 Plan 的项目和原行顺序解析。每屏按最终采用行的下标打开返回的 PNG，结合该行方向和 Notes 核对。同屏其他批准组、目录后来选中的图片均不替代该行。缺图时保留该项未验证，独立文字和行为照常检查；正式 CASE 的关联校验仍用完整列表。

页面报告只取明确选用或准确交接的产物；`parax-design.ts audit report-read <report>`读取完整报告，需要旧基线才用 `audit baseline-read <baseline>`，另读真实截图。核对URL、页面、范围、实现和各项 `verified/best-effort/reverted/deferred`，不从分数或文件存在推导PASS。HTML仅在选作参考时读真实源码和元数据，不当截图，不自动生图或改批准。

可选设计报告缺席时继续发布检查。完整Plan明确要求的视觉验收仍进入完成度、发现处置及适用QA；设计报告按真实来源和内容消费。静态检查、运行页面审查和QA视觉执行分别保留真实意义。

历史 QA/QA-only 只取准确选定运行；引用报告证据才读取同一报告。按 [Finalization and Ledger](qa-doc.md#finalization-and-ledger) 对已知目录消费 `check-current` 与适用的 `QA_TARGET_REVISION`，保留实际目标、版本和覆盖限制。真实 FAIL 作发现，过期或 UNVERIFIED 保留限制；读取或当前性错误只停依赖该证据的核对。有 CASE 时仍须本轮 Ship 检查，不改历史 owner。

## Tests, Coverage and Test Plan

### Test Run Records

Ship在merge之后的测试阶段实际执行并记录目标项目的测试；上游Implement、Review或QA的总结不替代这次执行。首次测试、实际补测和获准重跑使用同一工具，最终验证才检查结果是否仍适用。每套应执行的测试使用独立稳定标签和准确命令，例如 `unit`、`integration`；多运行时各自列出，不用一套绿色结果覆盖另一套失败或缺失。无测试、初始化被拒绝及未获执行许可分别保留真实原因，不制造运行行。

```text
bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts" run --label <label> -- "<exact-command>"
bun --no-env-file "${PARAX_ROOT}/bin/parax-evidence.ts" check --label <label> --expect-cmd "<exact-command>" [--label <label> --expect-cmd "<exact-command>"] --max-age 24 [--allow-paths <csv>]
```

`run` 在实际项目工作目录执行：单字符串按 `bash -c`，多参数按原argv；标准输入继承，标准输出及错误流实时转发，真实子进程退出码原样返回，启动失败为127。工具自身参数错误为2；运行后的退出2仍是被测命令退出，按子命令及真实输出区分。工具用 `--no-env-file` 启动，保留调用者显式环境，不自动注入、读取或复制真实认证文件，不替被测命令决定环境加载方式。

`run` 在 `parax.db:parax_test_evidence` 中按 `project_id` 追加测试记录，分支保留原名。`run` 和 `check` 都用 `git rev-parse --show-prefix` 取启动目录相对仓根的路径，去掉行尾换行和末尾 `/`，空串记为 `.`。从仓根执行 `cd api && bun test` 时，目录仍记为 `.`，命令保留 `cd api && bun test`。每次的日志文件单独保存在 `projects/<slug>/logs/` 下，回执保留 `ledger=<paraxDbPath> log=<logPath>`。

| Field | Source and meaning |
|---|---|
| created_at, branch, cwd, label | 实际结束时间、分支、测试入口目录和测试标签 |
| command, is_redacted | 准确命令的安全显示文本；敏感内容遮蔽时显式写 1，其余写 0 |
| exit_code, duration_s | 真实退出码和耗时 |
| commit_sha, is_dirty | 可取得时的实际提交及待测工作树状态，用于解释已有变更证据 |
| log_rel_path | 相对项目目录的日志路径，检查回执的 `log_path` 返回绝对路径 |

命令入账复用既有 `scanSensitive`，有HIGH发现或安全扫描受阻时保存遮蔽文本和 `is_redacted=1`，不写原敏感命令。日志及账本权限0600，日志正文最多2MiB，截断或保存失败明确说明，控制台输出继续；原规则仅清理超过30天的测试日志。日志不自动上传或进入PR，交付前仍按保密规则检查。保存失败只警告，不改变真实测试退出码，也不宣称记录完整。交付者负责核查实际披露内容。

`check` 只读，缺库时不建库。单次查询按 `(project_id, branch, cwd, label)` 分别取 `ORDER BY rowid DESC LIMIT 1`，再核对退出码、脱敏标记、命令、时效和工作树。`created_at` 只用于计算年龄，默认窗口为 0 至 24 小时。最近一次失败时保留该结果，禁止回选旧成功记录。用本轮已经取得的测试范围和 Git 差异判断适用性，包括已暂存、未暂存和未忽略的新文件；同内容提交可复用，已知测试中改动、未经验证的差异、遮蔽后匹配失败的命令或缺少适用依据均不判 FRESH。只用注册的命令文本及实际差异，不生成另一个内容标识。

无记录为 MISSING，超时或已不适用为 STALE，失败行保留真实退出和原因。不可读、坏记录或 Git 读取失败报原错，保留未知；不当作正常缺席。所有指定标签 FRESH 退出 0，有 STALE/MISSING 或不可验证退出 1，调用参数错误退出 2。`--all` 只枚举同项目、同分支、同目录的已有标签，无标签时标准输出为空，退出 1。Ship 显式列预期套件；报告逐标签给出结果、时间、日志及限制。

仅发布元数据变化时，可以用 `--allow-paths` 列入本轮实际版本文件、CHANGELOG.md 及根 package.json；已有差异包含脚本、依赖或行为变化时不豁免。此例外不适用于 QA。最终是否补跑与真实失败的处置见 [Verification and Push](#verification-and-push)。

### Test Preparation

测试准备引用 [Browser and Test Preparation](qa-doc.md#browser-and-test-preparation) 的项目测试分支：已有套件先查项目说明、脚本、构建目标和真实测试，命令仍不明确才询问并沿用本轮答案，得到写入许可才保存到 CLAUDE.md。需初始化时使用同一项目的 bootstrap-status/decline、方案和批准。保留已有 CI，非 GitHub CI 只说明如何接入测试；仅在缺测试工作流且获准时创建 GitHub Actions 工作流。实际执行、文档和具名提交受本轮权限约束，保留未运行原因、各自回执及独立工作。

经 `parax-evidence.ts run` 执行真实测试并保留命令、退出和结果；各套测试分别记录。失败用 `TEST_FAILURE_TRIAGE`：本轮或归属不明停止，确认既有失败才按公共修复、TODO或明确跳过。延期保留未通过状态，最终验证实际失败仍不push。付费、真实服务和破坏性测试按项目及本轮授权。

测试后、覆盖前，若改动影响已有项目评测，按项目的真实依赖选择受影响套件；本轮获准才执行，失败即停，未获付费许可明确标未执行。PR 列套件、真实结果和可得的实际费用。没有适用评测就略过；与覆盖阶段为新路径补充评测分开。

### Coverage Audit

使用 [Ship Subagent Protocol](scripts/resolvers/gen-ship-subagent-protocol.md#flow) 的 `coverage-dispatch/collect`；按所属宿主协议决定派发、收集及需要的 inline，不另建 worktree。派发时传入测试写入和执行权限、Step 5 的记录命令及各套测试的 `LABEL`、`TEST_COMMAND` 和相对仓根的工作目录 `SUITE_CWD`（仓根记为 `.`）。任务只授权测试文件，不改生产行为、push 或建 PR。末行 JSON 前逐套交回测试文件、标签、命令、工作目录、实际退出和回执或保存错误，未执行时说明原因。`tests_added` 每个通过的补测文件只列一次，长度按文件数报告；实际未补测时 `tests_added=[]`。

检查当前差异的完整代码、调用路径和用户流程，逐路径标记已测、缺口、未知、不适用及对应测试。测试质量按实际断言区分：★★★覆盖行为及边界、错误路径；★★只覆盖正常行为；★只有冒烟、存在性或简单不报错检查。补测前后按同一口径统计已跟踪测试文件数，汇总质量分布及实际缺口。最多审计 30 条代码路径；代码和用户流程合计最多新增 20 个测试。每个测试的探索时间最多 2 分钟，超出上限的范围注明未审或未补测。

跨组件、mock遮蔽边界及认证、付款、删除按现有规则标记E2E，不将mock通过说成真实集成。关键LLM调用、提示词、系统指令和工具定义的改动标记EVAL，核对实际效果是否达到质量要求。有项目评测框架且获准时使用该框架；没有框架则标记人工待评测，未获执行授权则保留未执行原因，相关说明进入覆盖图和PR。普通单测通过不替代这类效果证据。

一旦确认原本正常的行为因本次改动发生回归，获准时立即优先编写回归测试，不等覆盖率选择再处理；未获执行许可时保留发现、影响和待补测试，不自动编写或执行，真实产品失败仍回发现处置。新增测试沿邻近测试写法，检查真实行为；经同一 run 记录实际执行结果，交给父流程确定提交文件，失败只修正一次。仍失败时，错误试建仅撤回本轮获准改动并在图中保留缺口；真实产品失败保留测试和证据，回同一发现处置，验证通过后才按原规则提交。

框架缺失且已拒绝bootstrap时，只作覆盖分析和图，说明没有生成测试；需要补测而须初始化时，回准备阶段取得相应批准。未知覆盖记为 -1。无新路径仍说明审计依据，不说全项目满覆盖。纯测试差异沿整步快速出口跳过覆盖审计和本轮Ship清单，交接明确本轮没有产生清单。合法结果保存私有JSON的 `coverage_pct/gaps/diagram/tests_added`；父流程用 `gaps` 向用户汇报缺口，用 `tests_added` 和对应的通过结果确定具名提交文件。逐路径覆盖、质量汇总、测试文件数前后变化及E2E/EVAL缺口合入现有diagram文本，原样供PR插入。按公共协议执行后仍不完整则说明范围，不造成功对象。

### Coverage Decision

读取项目CLAUDE.md的Test Coverage节中Minimum与Target，缺省分别60%和80%，比例来自本轮覆盖图。达到Target直接继续；达到Minimum但低于Target时，明确选择补测、接受风险或有意不覆盖；低于Minimum时明确选择补测或override。明确选择补测时按原权限回测试准备。测试生成合计最多两轮，包含首次生成；总轮数用尽后仍未达要求就再次取得真实风险决定，未决定停止发布。

PR保留实际比例和用户接受、intentionally uncovered或OVERRIDDEN的决定，接受风险后仍保留原值。未取得可信百分比时说明跳过比例门，覆盖值保持未知；这不取消其他真实检查或把审计失败变成成功。纯测试差异按整步快速出口处理。

### Ship Test Plan Artifact

在本轮实际执行覆盖审计并完成覆盖率决定后、Plan完成度之前生成QA清单。依据本轮完整要求、准确Plan和CASE（存在时）、实际受影响代码及测试、适用设计约束和已确认决定，写到哪里检查、操作什么、应观察到什么。保留工程清单原件，按当前要求单独生成 Ship 清单；测试实现及执行结果各有独立凭证。无Plan、无CASE、无新测试、无覆盖缺口都不取消产出；非页面使用真实API、CLI、worker或库入口，不适用项写N/A及原因。

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/parax.db:parax_test_plans
```

使用 [TypeScript Writer and Reader](plan-eng-review-doc.md#typescript-writer-and-reader) 的四数组语义 JSON 通过 stdin 交入 `parax-test-plan.ts write --source ship`。使用写前校验、原子保存成功后返回的快照 `path`（清单主键）作为 `TEST_PLAN_FILE`，`body` 作为清单正文，交付完整四节及准确 ID；两种来源共用 `parax-test-plan.ts read <id>`，按 `list` 回执发现候选，不改写工程清单。适用路径、操作预期、边界和关键流程内容按本轮真实范围生成。

校验或写入失败报告原错；保留已完成审计，只暂停依赖清单的步骤。结果未明且需补交时按原 ID 核实，只补未完成保存。范围、修复或基线变化影响检查重点才更新清单。[QA](qa-doc.md#test-plan-context) 与 [QA-only](qa-only-doc.md#inputs-and-partial-upstream-work) 按准确交接及实际相关性使用清单；它不自动触发 QA，也不替代本轮 Ship QA 的 CASE 映射。

## Completion, Verification and Bounded QA

Step 8 的父流程沿用入口冻结的模式，向审计传入正式引用 `PLAN_PATH`、`PLAN_BASE` 和同次严格快照 `PLAN_SNAPSHOT`，用[派发协议](scripts/resolvers/gen-ship-subagent-protocol.md#flow)的 completion 三片段处理独立交付、派发和收集。pipeline 按[完成度审计](scripts/resolvers/gen-review-completion-audit.md#flow)核对完整 Plan，保留实际审计范围；独立 CASE 留给预审和有界 QA。`STEP8_AUDIT_FILE` 保留原审计回执，`STEP8_SUMMARY_FILE` 只向 Step 19 传成功回执的路径。

| Step 8 result | Handoff to Step 19 | Verify and ledger counts |
|---|---|---|
| pipeline 审计成功，含内联成功 | 设 `STEP8_SUMMARY_FILE="$STEP8_AUDIT_FILE"`，不另存副本；仅此分支读取计数字段、按公共规则处理完成度，并保留适用的手工确认证据 | 完成处置后运行 Step 8.1；从成功回执取 `total_items` 作为 `PLAN_TOTAL`，取 `done + changed` 作为 `PLAN_DONE` |
| 子任务不可用或失败，内联仍失败，用户明确选 A 继续 | 保留 `audit_failed/reason` 原回执，摘要路径置空；Step 19 从该回执取原因写入正文 | Step 8.1 照常；计数 `-1/-1` |
| 双失败，选 B 或尚未决定 | 停在审计处理，不进入 PR | 不写 shipped |
| 入口已冻结 `SHIP_MODE=standalone` | 跳过审计，摘要路径置空；Step 19 用独立交付固定句 | Verify `skipped`，计数 `0/0`，Ship QA 为 `none/NOT_APPLICABLE/0`；经验、Scope Drift、评审和交付照常 |

已读完 Plan 且确实没有可提取条目时，沿用成功回执，完成度为 `0/0`，`summary` 保留[公共提取规则](scripts/resolvers/gen-review-completion-audit.md#flow)的跳过原文。只审完部分内容时，汇总写明已审和未审范围。两者都由 Step 19 逐字插入，不编造完成清单。读取 Plan 失败则走内联及其失败分支。

Step 8.1 验证同一 `PLAN_PATH`，按[计划验证的入口规则](scripts/resolvers/gen-review-completion-audit.md#flow)进入 QA-only intake，复用 Step 1 的 `PLATFORM` 和 `BASE_BRANCH`。PR 的 `Verification Results` 取 Verify 的 PASS、FAIL、SKIPPED 和原因，每个未验证项只计一次；Step 20 取同次 `verification_result`。Verify FAIL 沿用或取得先修／披露后继续的决定，不回填完成度再问一次。

完成 Verify 处置后，按 [QA Methodology](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) 的 Ship 分支另做有界 QA。有合法 CASE 的新一次 Ship 创建 `owner=ship` 只读运行，使用 init 回执的 `runDir` 和 `run.runId`，按实际依赖顺序检查每个映射和 Then，限定在已授权目标，不探索整站或修改项目。无 Plan 或合法 Plan 真无 CASE 时不建 run，三项取 `none/NOT_APPLICABLE/0`；错引或读取错误只停依赖。

在同一目录创建并更新 [QA 八节报告](qa-doc.md#fixed-report)，执行和证据进同一 run；按公共报告生命周期处理写入、恢复与封存。正常消费准确 finalized 回执和对应 0/PASS、2/FAIL、3/UNVERIFIED。明确写前拒绝保留诊断；仅结果未明且需续做才读取准确目录。仍适用的 finalized 直接消费，open 且工作区未变才从原停点续做。FAIL 沿同一结果已选的先修或披露继续，未决定才问；UNVERIFIED 直接披露数量和原因并继续。PR 和 Ledger 取同一封存运行的 ID、overall、必需终态未验证数，即使总体 FAIL 仍保留实际数量。

最终待交付的 checkout、源产物或部署版本依据变化时，按[当前性接口](qa-doc.md#finalization-and-ledger)判断；旧结果失效且需验证当前状态才新建只读 run。Step 16 或文档提交后的复验换用新运行时，保留旧身份和证据，从最终适用的封存回执一起更新 `SHIP_QA_RUN_DIR`、`qa_run_id`、`qa_result` 和 `qa_unverified`，PR 与 Ledger 共用该结果。只补保存时不重做已成功检查。

## Pre-Landing Review and Findings

### Order and Disposition

两种模式都在核心评审前使用 `PRIOR_LEARNINGS`、`REVIEW_SCOPE_DRIFT`。读取完整主清单，按CRITICAL和INFORMATIONAL两遍检查当前完整差异、依赖消费者、完整Plan及CASE。必需清单或完整目标不可读停止，不当零发现。

使用 `REVIEW_SUPPRESSIONS` 和 `CONFIDENCE_CALIBRATION`，缺陷提供准确文件行、触发原文和实际后果，框架生成字段追实际来源。如实列出实际命令失败和未完成的必需检查。

在技术清单与统一 Fix-First 前调用 [Design Review Lite](scripts/resolvers/gen-design-review-lite.md#flow)。沿用实际前端范围、同次规范结果和公共静态记录。无前端实现变更不写行；规范或相关材料读取失败仅暂缓依赖判断。将有据的机械修复、需决定的发现与运行页面建议分别交给后续处置，不把静态检查当运行页面证据，不写设计主审记录。

随后执行 `REVIEW_PARALLEL_CHECKLISTS`，共享清单及评审专用材料引用 [Checklists Contract](checklists-doc.md)；选择、强制项、小差异、统计、宿主派发、失败降级、质量分和本轮发现合并沿公共合同，不把失败派发记成功。按实际普通发现输出分级汇总，简化建议单列。

按 Step 9 第 1 项读取的主清单 AUTO-FIX/ASK 区分机械修复与真实决定；行为、安全、并发、设计、删除或test_stub先问，未获答复时暂停相关修复。获准修复最小实现并验证，不削弱测试。需求、CASE或批准设计错误按 [Planning Problems and Return](review-doc.md#planning-problems-and-return) 返回生产者，不由 Ship 直接改正式记录。

有修复时按准确文件提交，然后同次调用重新做发布前评审；修复本身要求的验证按原授权经同一 run 执行。适用Plan验收、只读QA和build仍按各自规则更新。最多三轮修复；第三轮仍有修复停止并报告未收敛，不要求用户重新输入Ship。无新增修复且必要处置完成才继续。本次调用内已确认且仍适用的决定继续沿用。

上游成功交付后按实际引用重读：修订原记录时沿用原引用，发布新 Plan 时使用返回的新引用，重新核对 CASE、设计、工程清单、Ship 清单及 QA；不按最新记录或 `Supersedes` 换目标。失败、取消或无正式交付时保留未决事项和已成功的结果，不假装跨产物回滚。

### Records and Independent Review

预审本阶段完成就写 `type=review/via=ship`，字段形状沿 [Review Record](review-doc.md#review-record)。只统计本阶段仍未解决的实际问题，已接受项保留 skipped；CASE 布尔值、QA 三项和测试结果保留实情。质量分和清单统计取公共结果。消费 [Review Log](scripts/resolvers/gen-parax-review-log.md#flow) 的严格写入回执 `ledgerPath/records`；结果未明且需要时按原分支 `read --branch` 核本次身份，旧同值行不作本次回执；外审记录归外审流程，PR 汇总后续发现，不用阶段 clean 代替最终交付。

adversarial Section 展开 [Independent Review](scripts/resolvers/gen-review-adversarial-step.md#flow)。三家宿主均经 `parax-agent.ts --host <host>` 执行外部 challenge，仅选中且可用的 Codex 按条件运行 `codex review --base`；目标为 Claude 或 AGY 时记 `gate: skipped`。父流程保留完整 Plan、CASE 和本轮发现用于综合；独立渠道按公共合同取得各自输入，不向盲审泄露主审结论或给结构化命令另加参数。仅处置公共分流中需行动的新发现，展示项仅披露。修复后更新受影响证据和清单，结构化 P1 已选择修复时，按原授权运行验证修复所需的测试；结构化复查仍按公共步骤执行。不可用保留限制。PR 汇总各阶段实际结果，前一阶段 clean 不替代后续判断。

外审及其发现处置完成后、版本分类和 CHANGELOG 之前，从本分支交付的主功能、模块或改动二进制提取一个关键词，只含字母、数字和连字符；其他字符简化为词干。沿本地正文调用既有 `bun "${PARAX_ROOT}/bin/parax-learning.ts" search --query "<keyword>" --limit 5`，再次检索针对本次功能的经验。返回合法记录时核对当前任务与仓库证据，只将适用且未被反证的具体教训用于版本选择或 CHANGELOG 表述，并说明实际影响；只有读过或命中不算已应用。合法无命中或返回项均不适用时，如实说明并继续。查询非零或结果非法时报告准确错误，舍弃失败或部分结果，继续版本和 CHANGELOG 处理。此处与核心评审前的经验准备各有自己的输入和时机。

## Version, Changelog and Commits

ParaX 在 GitHub Releases 首次正式发布成功前，普通开发、提交、推送和 Ship 均沿用当前真实版本；不自动排号、升版、repair 或记录未发生的版本决定。首次正式发布版本为 `1.0.0`；显式准备首发时按该版本准备，普通 Ship、版本准备、push 和 PR 均不授权对外发布，实际发布须取得最终批准。项目已有的发行决定或正式发布结果作为依据，不用 VERSION 或 package.json 已写 1.0.0 推定发布成功。

其余适用常规版本流程时，`parax-version-bump.ts classify --base <base>` 的合法 JSON 是状态来源。版本路径依次取显式 `--version-path`、`.parax/version-path` 和默认 `VERSION`，npm manifest 以本轮明确指定或项目固定的单个路径为准，未指定使用根 package.json；只同步该 manifest 及其已有的 package-lock.json、npm-shrinkwrap.json，不创建缺席锁文件或遍历多包。

| State | Handling |
|---|---|
| FRESH | 按下述常规规则确定级别，从未变化baseVersion排号后write |
| ALREADY_BUMPED | 沿用本轮已选的 `BUMP_LEVEL`，缺失时取 `baseVersion` 和 `currentVersion` 首个不同的分量（`major/minor/patch`）。从 `baseVersion` 重核期望槽位，变化时明确重排或保留，不重复加一次 |
| DRIFT_STALE_PKG | repair 同步实际 manifest 及相应已有 npm 锁文件，不 bump、不排号 |
| DRIFT_UNEXPECTED | 停止并报告实际冲突路径和值。除版本文件、基线和所选 manifest 外，分别核对已有的 `package-lock.json` 和 `npm-shrinkwrap.json` 顶层与根包版本。任一锁偏离且 `currentVersion <= baseVersion` 即属此态，已高于基线时归 `DRIFT_STALE_PKG` |

常规 `FRESH` 流程只用 `major/minor/patch`，沿用本轮已有的级别决定。需要选级时，破坏性变更或里程碑先询问是否选 `major`；其余变更有新增功能信号或差异达到 500 行，就请用户选 `patch` 或 `minor`，不按行数自动升 `minor`。未触发这些条件的兼容修复、文档或配置改动用 `patch`。`next-version` 按 `baseVersion` 排号并排除本分支 PR。退出 2 是用法错误；成功时直接使用返回的槽位和告警，离线也沿用该结果。用 `git worktree list --porcelain -z` 发现同仓登记的其他工作树，排除当前工作树。工具内部未给诊断的缺席项直接略过，沿用返回的候选号；已有可见错误或告警如实披露。展示真实队列，其他活跃工作区冲突明确前移或停止同步，不改对方工作区。

版本写入使用版本 writer；失败或半写报告实际状态，从 classify 返回的状态处理。现有 writer 未支持项目明确的目标或对应已有锁文件时，说明准确路径和能力缺口，只停依赖这次版本写入的动作，不声称已同步。

FRESH路径成功完成版本写入后、进入CHANGELOG前，在Ship本地正文通过既有 `parax-decision.ts write` 保存一条发布意图：`{"decision":"Ship <version> (<level>)","rationale":"<actual-reason>","scope":"repo","source":"skill","confidence":9}`。版本、级别和理由取本次真实结果，自动patch仍是Skill判断；时间及id由writer取得。保留写入回执；写入未确认时说明实际状态，警告后继续CHANGELOG，保留已经写入的版本；不自动重复写入或再次bump。ALREADY_BUMPED和repair路径跳过这条常规记录。该记录只说明实际版本选择。

changelog Section 依据实质提交、差异和修复写实际版本节，日期 YYYY-MM-DD；同版本已有则更新同一节，不把延期或元数据当交付功能。随后使用 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 的 ship 分支处理缺席、格式错及开放项。仅按本次交付完整满足的 what 完成准确编号；新完成编号取 `complete` 的实际回执，剩余总数和优先级取 `stats`。保留失败和未知，继续独立项及发布。

按逻辑依赖拆分提交，行为与对应测试一起。本轮实际变更的版本、CHANGELOG 和根 TODOS.md 放在最后一组；版本说明和 `CO_AUTHOR_TRAILER` 使用最终组的实际宿主结果。暂存和提交只取获准的具名内容，不夹带已有其他暂存或同文件无关改动；失败保留 index 和工作树。

## Final Verification and Delivery

### Verification and Push

最终验证针对实际待推内容。在各套测试的原启动目录，按预期标签与准确命令调用 [Test Run Records](#test-run-records) 的 `check`。参数错误先纠正调用；读取出错保留原诊断。本轮同套未落盘的回执若目录、命令、时间和内容仍适用，优先按该次真实退出判断。否则复用 FRESH；仅在收到有效的 MISSING 或可补跑的 STALE 且退出为 null 或 0 时，按原授权补跑该套一次。没有合法记录的读取错误只停依赖判断。未解决的真实失败（含 STALE 非零退出）或补跑失败都阻止推送，不用补跑覆盖失败。确无测试、初始化已拒绝或未获许可时保留真实限制。

有 build 按项目及本轮权限运行；必要验证失败、未完成，或测试后待推代码再次变化尚未验证，不 push。沿用当前有效的输入、清单和 QA 结果，涉及变化才更新；测试记录的元数据例外不扩到 QA。记录保存失败保留当次真实执行结果，不为保存重复测试。

push 前核对分支政策、base 和待推提交；远端准确 ref 已指向同一提交则不重复，否则对准确远端普通 push，首次推送建立 upstream，并确认实际远端结果。拒绝、失败、保护变化或不一致停止，不 force。

### Documentation and PR

[受管自动档](orchestration-doc.md#m4-automatic-modes)沿用原交付授权。`autopilot` 每次创建或更新前都把全部假设与事件保存到 `receiptPath`，以该路径为末参执行 `prHeaderCommand`，把最新 stdout 原样插在 Summary 前，以 `auto_policy` 标明自推前提、自动决定与略过的评审及理由。检查、发送、平台回读使用同一份完整正文。受管子步将 Step 20 的 `ledger` 输入随回执交还，父控核实 PR/MR 和关口后执行 Step 20 记账并停手，不合主干、不强推、不发版。独立 Ship 权限不变。

文档同步在 push 后、PR 创建前，已授权且有完整入口才执行；不可用或失败报实际限制并继续。有文档改动时，父流程按回执的 `files_updated` 报告实际改动的文档，使用 `commit_sha` 对应的新提交核对受影响的验证和 QA。依 `pushed` 衔接既有推送：已推到目标远端就沿用结果，不重复推送；尚未推送则完成必要验证及普通 push，确认远端后再交付 PR。无改动的回执为 `files_updated=[]`、`commit_sha=null`、`pushed=false`、`documentation_section=null`，直接继续 PR，不为文档另行提交、推送或生成文档节。

Step 19 沿用 Step 1 的平台和基线。按目标仓库、目标基线及来源仓库和分支筛选开放条目。查询成功且无匹配时才创建，已有则更新；认证、网络、命令或 JSON 失败停平台写入，不变成 NO_PR。正文不加固定署名，以本轮结果重建，覆盖所有实质提交，按适用性保留 Summary、Test Coverage、Pre-Landing Review、Adversarial Review、Scope Drift、Plan Completion、Verification Results、QA Evidence、Test plan；准确 Ship 清单 ID 在交接中提供，私有本地路径不伪装成可公开访问的附件。适用时一并列出设计、项目评测、TODO 汇总，以及文档同步返回的 `documentation_section` 原文；无变化省略对应文档节。

覆盖图从 `STEP7_AUDIT_FILE` 的 `diagram` 原样插入；纯测试差异等合法跳过覆盖审计的情形说明实际原因，部分审计保留实际范围。`## Plan Completion` 沿用 [Step 8 的决定](#completion-verification-and-bounded-qa)。成功时在正文放一个 `__PARAX_STEP8_SUMMARY__`，逐字保留摘要中的完成清单、无条目说明或部分审计范围，另附适用的手工确认证据；双失败选 A 时，组装正文的命令从 `STEP8_AUDIT_FILE` 读取 `reason` 写入本节；standalone 逐字使用 [PR 正文模板的独立交付固定句](../skills/ship/sections/pr-body.md.tmpl#L72)。后两种正文均不放摘要占位符。

将 `"$PR_BODY_FILE" "${STEP7_AUDIT_FILE:-}" "${STEP8_SUMMARY_FILE:-}"` 三个实参交给 Bun 插入器；第三个非空就从该文件严格读取 `summary`，连同空白原样插入，空参数跳过摘要插入。每个适用的占位符只出现一次，缺少必需字段、插入出错或仍有占位符时停发送。仅在 GitHub 更新遇已知 `repository.pullRequest.projectCards` 退役错误时，在原授权内用 GitHub REST 更新同一已检查的正文或标题，沿原回执继续，其他错误不套此分支。创建和更新都检查实际标题与最终正文，从同一文件发送完整正文，保留末尾换行。测试节列出实际执行的套件、真实失败及每项未验证的具体原因。

标题 `v<version> <type>: <summary>` 用 `parax-pr-title-rewrite.ts`，写后回读，不符按既有规则补一次，仍失败报告。创建、正文及标题分别核实，部分成功只补失败动作。无CLI时交付实际已推分支、远端及人工创建方法，说明本轮只有部分成功，不造URL、不称PR已完成，也不写shipped。只有实际PR/MR交付及必需平台核实完成后，才进入正式Ship记录；查询、创建、更新或必需回读尚未完成时，同样保留实际停点。

## Ledger, Recovery and Handoff

### Ship Record

Step 20 只在平台回读确认 PR/MR 已交付且必需动作已完成后，按 [Review Log](scripts/resolvers/gen-parax-review-log.md#flow) 的通用 `write` 保存 shipped。消费该 writer 在写入事务内返回的正式回执 `ledgerPath/records`；失败及结果未明按公共规则处理，不额外重复读取。只有 push 或平台未核实时交接部分成功。正式时间、commit、目录和序列化归 CLI。

| Field | Source |
|---|---|
| type, status | ship、shipped；仅记录已核实的PR/MR交付，合并和上线分别核实 |
| plan | 冻结的正式basename，standalone为none |
| version | 实际版本，不猜测 |
| coverage_pct | 真实百分比，未知-1 |
| plan_items_total, plan_items_done | 沿用冻结模式和 [Step 8 交接](#completion-verification-and-bounded-qa)：standalone 为 `0/0`；pipeline 成功取回执的 `total_items`、`done + changed`，仅双失败且明确选 A 继续时为 `-1/-1`，选 B 或待决时不写 `shipped` |
| verification_result | Plan Verify的真实pass/fail/skipped；不代替项目测试结果 |
| qa_run_id, qa_result, qa_unverified | 取 PR 所用的最终适用封存 Ship run 的 runId、overall 和必需且仍为终态的 UNVERIFIED 数；无适用 QA 时 none/NOT_APPLICABLE/0 |

字段无来源、schema不接通或写读失败停止记录，明确未完成，不删除校验或伪造输入。已push或建PR不因Ledger失败回滚；恢复先核实际平台和记录，只补保存。新一次完整Ship可追加相同plan/version/commit审计行，该行不决定外部动作幂等。

### Recovery

同轮从首个未完成步骤续做，沿用仍适用的路径、模式、授权、审计、清单、报告、QA 状态和 Git/平台回执。输入改变或保存未明且依赖时才核实准确对象。当前仍适用的 finalized QA 直接消费，不续写。平台动作部分完成时，只补缺项，核实后才写 shipped；只补报告、清单、账本或平台保存不重放已成功的测试、提交和外部操作。

每次 Ship 重新选择输入和基线，按本轮授权执行测试，再做覆盖和清单。pipeline 先核对完成度，再做 Verify，适用时执行有界 QA；standalone 跳过这三项。随后执行本轮预审。版本、推送和 PR/MR 操作按真实外部状态续做，既有记录不替代检查。

### Handoff

受管模式遵循[单路编排合同](orchestration-doc.md)。`standard` 沿用普通交付授权，完成即停；`guided` 同样保留测试、外审和交付授权。仅复用同轮仍适用的 Ship 封存结果，须验当前态且已过期时另起只读运行。父控核实远端和开放 PR 后记账交还用户，不自动合并、强推或发版。

交付真实到达阶段、版本、验证与限制、准确的 Plan 和 CASE 引用、Ship 清单 ID 与 QA 运行目录、远端提交及PR/MR URL。只有推送成功或平台动作尚未核实则交接部分成功，不写shipped；无URL、文档失败、正式记录未完成明确写出。平台已交付但账本写读失败时，仍交付真实 URL、原错和账本停点，不把push等同PR完成。记账后的 `Section self-check` 对所有宿主使用同一段说明：逐个核对适用步骤实际提供的完整分段是否已执行；有遗漏就回到首个未完成动作，保留已成功的操作。版本写入仍用 `parax-version-bump`。最后按 `CAPTURE_LEARNINGS` 保存有价值经验，无内容不凑，失败如实说明。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只要方案／商店或第三方代办／宿主暂限已准操作 | 仅交方案／说明范围／保留原输入、权限和待写步骤 | 先做允许的独立检查，不挡退出 | 实际可写后续原步骤，不重放 |
| 同轮续做／明确独立来源／Plan 选择或明确换源 | 原停点／standalone／按公共选择结果使用准确主要来源 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) | 补充材料不换主来源；仅对变化的下游更新准确参数和快照 |
| 入口分支允许／detached、策略基线未知、策略错误或项目禁止所需动作 | 留在原分支／停止 | 冻结主要来源、展开索引后，Step 1 首项查 `status` | 不用另一工作树绕过禁令 |
| 入口受保护，需创建或复用 | 按[预检的候选回执规则](#selection-branch-and-scope)，仅 `protected: false` 进入确认；创建和复用均须获准 | smart 读 `suggest`，手输名读 `validate`，确认在切换前 | 其余候选或无效名换名或停；远端未知停在预检；冲突不自动复用 |
| 原分支允许交付／已获准并成功切换 | Step 1 三级子节只探测一次，传入已校验的 `status.base` | 按[基线探测](scripts/resolvers/gen-base-branch-detect.md#flow)直接用输出，再看工作区、首次 diff/log 和 Dashboard | 完整引用比较，仅有远端跟踪引用时用 `refs/remotes/origin/<base>`；无可比较引用报 Git 原错，不提前 fetch |
| dirty、untracked或范围变化／无交付内容 | 核归属／说明无事可发 | 完整Git状态与PR状态 | 不全收、丢弃或造版本记录 |
| 部分上游／材料缺席或可选读取失败 | 复用准确路径和有效快照；缺席略过，真失败报原错只停受影响项 | 各生产者 reader | 不强制规划全链或新加报告门 |
| CASE存在／真缺席／错误 | 全文场景／全Plan／停依赖 | 复用本轮全文及完整批准列表的校验结果，只补缺项 | 每Then及false保留，不筛图 |
| 阶段任务、工程清单或选定设计、历史 QA | 沿用准确交接和 reader；可选缺席略过，错误仅停依赖项 | 运行编号、清单 ID 或实际文件路径、来源、相关性与运行当前性 | 不发布阶段任务，不混淆两种清单及真实执行结果 |
| 多组批准图／无报告／缺图 | 正式 Plan 每屏只采用最终一行的 PNG、方向和备注；缺图不影响独立文字和行为 | 实际读图和有界 QA | 不用其他组替代或制造视觉 PASS |
| 分发流水线已有或不适用／缺失 | 继续／明确补充、延期登记根 TODO 或不需要 | 实际流水线、授权和 TODO 回执 | PR 只披露实际结果，不自动发行 |
| fetch 或 merge 失败／简单冲突／复杂或有歧义 | 报错／在已有权限内解决／保留现场等决定 | 实际 base 操作 | 确认合并完成才测试，不擅改用户工作 |
| run成功／实际失败／启动失败 | 真实结果／失败处置／127及诊断 | 按标签执行准确命令，流式输出及实际退出 | 参数错误2与子进程退出2按子命令和输出区分 |
| 记录或日志保存失败／截断／旧日志清理 | 警告并保留真实命令结果及限制 | 0600、2MiB、仅30天前测试日志 | 不改测试退出、不假称完整记录、不自动上传 |
| 多套测试／命令、代码或待推范围变化 | 按目录和标签核对命令和实际变更；同内容提交可复用；依据不足保留未验证 | 用已取得的 Git 差异及测试范围，包括新增未忽略源码 | 一套绿色不遮盖其他失败，最终内容仍在变化不推送 |
| command含HIGH信息或扫描失败／环境继承 | 遮蔽命令／保留调用者环境 | 既有scanSensitive及--no-env-file | 不保存原敏感命令，不读复制真实认证文件 |
| 测试准备：已有命令、命令不明、需初始化、已拒绝或受限 | 沿 [QA 测试准备](qa-doc.md#browser-and-test-preparation) 处理，保留真实许可、拒绝标记和结果 | 仅在 Ship 授权范围准备并执行 | 不重复 bootstrap；没有实际运行就不报通过 |
| 本轮或不明测试失败／确认既有失败 | 停止／公共决定 | TEST_FAILURE_TRIAGE | 延期不改写成通过 |
| 覆盖审计派发、降级、未知或上限 | 按公共分流处理真实审计范围，未补测则新增数量为 0 | 真实覆盖 JSON 与原样图 | 静态有测试不算本轮通过 |
| 实际路径已有测试／存在缺口 | 核对覆盖及三档质量，记录前后测试文件数 | 实际断言、同口径统计、质量汇总和diagram | 冒烟不当完整行为覆盖，统计和PR原样内容一致 |
| 本次改动造成回归 | 获准时优先写回归测试；未获准保留发现与待补项 | 真实失败回发现处置 | 不因比例接受而清除 FAIL |
| 受影响的已有 EVAL／覆盖审计发现 E2E 或 EVAL 缺口 | 已有套件在普通测试后按权限执行；新缺口按原覆盖规则处理 | 受影响套件和实际执行证据；无框架或未获准注明 | 已执行评测失败停发布，PR 保留真实结果、限制和可得费用 |
| 新增测试通过／失败／修正一次仍失败 | 提交／修正一次／按真实原因处置 | 错误试建只撤本轮改动；产品失败保留并回发现处置 | 保留缺口和失败证据，不为绿色删除真实回归 |
| 无框架且已拒绝bootstrap | 只分析和画图，说明未生成测试 | 需要初始化补测时回准备阶段取得批准 | 不擅自安装框架或虚报测试 |
| 纯测试差异 | 跳过整步覆盖和本轮Ship清单，进入完成度 | 既有快速出口 | 不冒称本轮生成清单 |
| 达Target／达Minimum未达Target／低于Minimum | 继续／明确补测、接受或有意不覆盖／明确补测或override | 优先使用项目阈值，缺省时 Minimum 为 60%、Target 为 80%；生成合计最多两轮含首次 | PR保留真实比例与决定，未决定停止 |
| 比例未知／两轮补测后仍不足 | 说明跳过比例门／再次取得风险决定 | 真实覆盖结果与轮数 | 未知不写0，其他检查不因此取消 |
| 覆盖审计已执行，有无 Plan、CASE、新测试或缺口 | 输出真实四节 | write --source ship | 使用写前校验并原子保存后的 path、body |
| 清单无适用项／接口缺失或保存失败 | N/A 原因／停依赖 | 沿共享 writer/reader | 不冒充工程清单，不为补档重做审计 |
| 清单需更新／保存结果未明且需用 | 范围变化回覆盖／按已知清单 ID（`path` 主键）只核实所需清单 | 已有成功快照直接消费 | 不重做成功的测试和提交 |
| QA读取两种清单／多候选／无相关清单 | 准确消费／真实选择／按已有要求 | 同一read，内容相关性 | 清单供 QA 参考，执行需独立授权和凭证 |
| standalone | 不做完成度审计，摘要参数为空，PR 用固定句 | Verify skipped，完成度 `0/0`；无 Ship QA run | 经验、Scope Drift 和交付照常 |
| pipeline 审计成功，含内联成功 | 有条目按公共上限审计并披露范围，确无条目保留跳过原文；完成处置后做 Verify | [Step 8](#completion-verification-and-bounded-qa) 用同一成功回执交接摘要和计数 | 逐字插入摘要；总数 `total_items`，完成数 `done + changed` |
| 子任务不可用或失败，内联仍失败 | A 明确继续：摘要参数为空，保留失败回执，照常做 Verify；B 或尚未决定：停在审计 | A 的 PR 正文从原回执读取原因，完成度 `-1/-1` | A 不放摘要占位符；B 或未决定不进 PR、不写 shipped |
| Step 8.1 计划验证 | 按[计划验证的入口规则](scripts/resolvers/gen-review-completion-audit.md#flow)进入 QA-only intake | 复用 Step 1 的平台和基线 | 每个未验证项只计一次 SKIPPED，保留实际原因 |
| Verify 有 FAIL／无 FAIL 但有未验证项或全未执行／全部适用项通过 | 按公共处置保留 `fail`／`skipped`／`pass` | PR 和 Ledger 使用同次 Verify 结果 | 不回填完成度；有界 QA 另取自身回执 |
| 无CASE的Ship QA／有CASE | 不建run／新owner=ship只读run | QA_METHODOLOGY:ship | 仅准确映射和真实NOT_APPLICABLE |
| QA需写或缺条件 | UNVERIFIED | 同一八节报告及准确映射 | 无越权、无伪造终态 |
| QA 报告或封存失败 | 明确写前拒绝保留原错；结果未明且需用才读准确 run | [Report Lifecycle](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) | ID、finalized、overall 及退出一致才消费 |
| 同轮 finalized／open／状态未明 | 仍适用直接消费／输入未变续原步骤／仅停依赖 | 输入或 checkout 已变且需测新状态才新建 | 不重放成功检查 |
| 封存 FAIL／UNVERIFIED | 按公共决定先修或披露继续／不追问，披露原因 | Ledger 与 PR 消费同一运行三项字段 | 原结果、未验证数及原因保留 |
| 必需清单或目标不可读 | 停止 | 主清单与完整输入 | 不算零问题 |
| 静态设计非前端／规范 missing、canonical、读取错误 | 略过／通用原则、完整结果、仅缓依赖项 | DESIGN_REVIEW_LITE | 继续独立检查，不造浏览器证据或额外发布门 |
| 机械发现／视觉判断 | 同一Fix-First／页面检查建议 | 静态设计及技术清单 | 时机在统一处置前 |
| AUTO-FIX／ASK／未回答 | 最小验证修复／决定／不放行 | 主清单、权限和公共去重 | 保留真实skipped及CASE false |
| 有修复／零新修复／第三轮仍修 | 同轮具名提交、验证修复并重审／继续／停止 | 最多三轮修复 | 不重问、不清除真实失败 |
| 上游成功／失败取消 | 按实际身份重读／保留未决 | 对应生产者及准确交接 | 不篡改正式文件或沿用旧绑定 |
| 外审不可用／展示项／需处置项 | 保留限制不落成功行／展示／按公共分流处理 | REVIEW_ADVERSARIAL_STEP | 结构化 P1 处置和复查归公共步骤，更新受影响的清单和证据 |
| 主功能经验命中／无命中／查询失败 | 核实后采用／如实继续／报错并跳过失败材料后继续 | 外审及处置后，以一个合法关键词调用现有search --query、limit 5 | 只采用真实适用且未被反证的记录，无适用项说明后继续；未产生实际影响不称已应用，失败不当作无命中 |
| ParaX 在 GitHub Releases 首次正式发布成功前／其余适用常规版本流程 | 普通 Ship 沿用真实版本，不自动升；首次正式发布准备为 1.0.0／按版本四状态处理 | 常规交付、首发准备和对外发布权限分开 | 实际对外发布须最终批准；日常不排号、不写升版决定 |
| 常规 FRESH 选级／队列变化或冲突 | 破坏性变更或里程碑询问 major；否则有新增功能信号或差异达到 500 行时询问 patch 或 minor，其余兼容修复、文档或配置用 patch／明确重排、保留或停止 | 沿用本轮已有决定，从 baseVersion 排号 | 不因行数自动升 minor，不重复加号 |
| 排号用法错误／离线成功／版本半写 | 停止／直接使用返回的 `version` 和 `warnings`／重新执行 `classify` | 既有工具退出和实际状态 | 不藏错、不承诺跨文件回滚 |
| 项目使用明确或固定的 npm manifest／writer 未覆盖所需目标 | 仅同步选定包和对应已有 npm 锁，不新建缺席锁文件／停相关写入 | 既有版本 writer，报告实际路径 | 不假称完成，不遍历多包 |
| 常规 FRESH 成功写版／已改版或 repair | 保存实际版本决定／跳过常规记录 | decision write 的事件与 ID | 不重复记录 |
| 版本决定已保存／写入结果未明 | 保留实际写入回执／说明未确认 | 两者都继续 CHANGELOG | 不重写或再次 bump |
| 同版本 CHANGELOG／根 TODO 缺席、格式错、可完成项及写入失败 | 更新同一版本节／沿公共 ship 分流；失败只影响该项 | 实际变更及完整 what；complete 回执和 stats | 新完成编号和剩余数量各取对应结果，独立项及发布继续 |
| 逻辑提交／失败或新变化 | 具名代码与测试一起／保留现场 | staged diff、真实署名 | 不改写用户历史或吞无关内容 |
| 本轮未落盘的回执仍适用／FRESH／有效 MISSING 或可补跑 STALE（退出 null 或 0）／未解决的真实失败 | 用本轮真实退出／复用成功记录／按原授权补跑该套一次／保留失败，不推送 | 同目录逐标签、准确命令、0 至 24 小时和实际内容依据 | 不为补存重跑，不覆盖失败；补跑成功后核对待推内容 |
| check 参数错误、记录不可读或无合法输出／确无套件或初始化拒绝 | 报原错、停依赖判断／保留未测试原因 | 区分工具错误、真实退出和正常缺席 | 不当 FRESH，不虚构执行授权 |
| 仅发布元数据变化／包含行为变化 | 核实后准确文件例外／不列入例外 | 实际版本文件、CHANGELOG.md、根package.json | 不用整目录放宽，不改变QA currentness |
| build 存在／必要验证失败或未完成 | 按原授权单独运行／不推送 | Verification Gate | 不覆盖既有FAIL，不把build、QA或Plan Verify冒充项目测试 |
| Ship QA 退出 3、`current=false`／检查出错 | 输入、范围、工作区或目标确有变化且仍需验证才新开只读运行；输入未变但缺执行时的输入正文则保留未核实；检查出错停依赖判断 | `check-current` 保留原因和原 `overall` | 不改身份、不加版本豁免 |
| 远端同一提交／不同／push失败或状态变 | 不重复／普通push／停止 | ref查询和成功回查 | 无force，真实远端 |
| 文档入口可用／无变化／不可用失败 | 完整获准流程／省节／警告 | push后PR前 | 不冒充同步，新提交重核证据 |
| 开放 PR 已有／确认无／查询失败 | 用同一份已检查的正文更新／创建／停写 | 沿用 Step 1 的平台和基线，正文无固定署名 | 不把错误当 NO_PR，Git 提交署名照旧 |
| 正文需插图或摘要／必需字段缺失或占位符残留／平台部分成功 | 按 Step 7 和 Step 8 回执插入／停发送／只补失败动作 | 使用 [Step 19 正文组装](#documentation-and-pr)的实际参数 | 不编造审计结果或 URL；平台回读确认前不写 shipped |
| 标题正确／不符／GitHub 更新特定 GraphQL 退役错误 | 不改／helper 修正／以同一权限和已检查内容走 REST | 原平台核实与部分成功规则 | 分开保留标题、正文回执，其他错误不套此替代路径 |
| PR/MR及必需平台动作已核实完成 | 写本轮真实shipped记录 | 写入事务回执 `ledgerPath/records`，仅结果未明且需要时补读 | 推送成功本身不足以进入本分支 |
| Ledger无来源、schema不通或写读失败 | 停记录，交接已有真实 URL、原错和停点 | 正式write/read | 不造字段、不重复外部动作 |
| 同轮恢复／新调用 | 续首个未完成步骤／按真实输入重审 | 已有准确回执优先；必要时核实状态 | 只补未完成操作，仍适用的封存 QA 不重建；真实交付后才写 shipped |
| 分段有未完成动作／无经验或保存失败 | 从首个漏项补起／如实说明 | 记账后统一核对各适用步骤所提供的完整分段；沿用版本命令 | 不重放成功动作、不凑记录 |

## Shared Building Blocks

| Existing capability | Invocation | Contract |
|---|---|---|
| PREAMBLE | tier 2，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| PLAN_SELECTION_POLICY:standalone | 在入口分支冻结模式与路径 | [Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) |
| SECTION_INDEX:ship, SECTION | 冻结后展开索引；在各适用步骤执行相应分段 | [Sections](scripts/resolvers/gen-sections.md#flow) |
| BASE_BRANCH_DETECT | Step 1 分支准入及获准切换后、工作区和首次比较前，传已校验的 `status.base`，采用输出的平台和基线 | [Base](scripts/resolvers/gen-base-branch-detect.md#flow) |
| REVIEW_DASHBOARD | 范围预检消费通用 read 的状态表和诊断；不生成规划报告 | [Dashboard](scripts/resolvers/gen-review-dashboard.md#flow) |
| SHIP_SUBAGENT_PROTOCOL | coverage-dispatch/collect，completion-standalone/dispatch/collect | [Protocol](scripts/resolvers/gen-ship-subagent-protocol.md#flow) |
| SHIP_COMPLETION_AUDIT, SHIP_COMPLETION_GATE, SHIP_PLAN_VERIFICATION | Step 8 按冻结的 Plan 只读审计，派发或内联审计成功后由父流程处理门禁和待办；Step 8.1 独立验证，随后才做有界 QA | [Completion and Verify](scripts/resolvers/gen-review-completion-audit.md#flow) |
| QA_METHODOLOGY:ship | Verify 后；同轮续做和最终当前性沿 Ship 分支 | [QA](scripts/resolvers/gen-qa-methodology.md#report-lifecycle) |
| PRIOR_LEARNINGS, REVIEW_SCOPE_DRIFT | 两种模式核心评审前 | [Learnings](scripts/resolvers/gen-prior-learnings.md)、[Scope](scripts/resolvers/gen-review-scope-drift.md) |
| 既有parax-learning.ts search本地调用 | 外审及处置后、版本和CHANGELOG前，主功能关键词、limit 5 | [Learnings](scripts/resolvers/gen-prior-learnings.md) 的读取与实际应用规则；本合同规定此处输入及调用时机 |
| REVIEW_SUPPRESSIONS, CONFIDENCE_CALIBRATION | 核心判断及后续输出 | [Suppressions](scripts/resolvers/gen-review-suppressions.md)、[Confidence](scripts/resolvers/gen-confidence-calibration.md) |
| DESIGN_REVIEW_LITE | 技术清单和Fix-First前 | [Design Lite](scripts/resolvers/gen-design-review-lite.md) |
| REVIEW_PARALLEL_CHECKLISTS | 技术清单及本轮发现合并 | [Checklists](scripts/resolvers/gen-review-parallel-checklists.md) |
| TEST_FAILURE_TRIAGE | 真实非预期测试失败 | [Failure](scripts/resolvers/gen-test-failure-triage.md) |
| REVIEW_ADVERSARIAL_STEP | 发布前评审后、版本前 | [Adversarial](scripts/resolvers/gen-review-adversarial-step.md) |
| 既有 parax-decision.ts write 本地调用 | 适用常规 FRESH 路径成功写入版本后、CHANGELOG 前 | 本合同 Version 阶段；沿真实版本决定与回执 |
| TODOS_POLICY:ship | CHANGELOG后、最终提交前 | [TODO](scripts/resolvers/gen-todos-policy.md) |
| CO_AUTHOR_TRAILER, CAPTURE_LEARNINGS | 提交署名、最后经验 | [Co-author](scripts/resolvers/gen-co-author-trailer.md)、[Capture](scripts/resolvers/gen-capture-learnings.md) |

主模板、九组 Section 模板、manifest 和实际成品一起核对。manifest 只登记；按[分段展开规则](scripts/resolvers/gen-sections.md#flow)，`SECTION_INDEX:ship` 仅 Claude 输出，Codex 和 AGY 省略。Claude 在适用步骤依指针读完整分段，Codex 和 AGY 在同一步执行内联正文。记账后的自检使用同一段文字，不要求回入口索引读文件。分段保持tests/test-coverage/plan-completion/pre-merge-review/design-review-lite/adversarial/changelog/todos/pr-body；设计分段由发布前评审在合并发现之前触发。Ship清单通过本地覆盖正文调用已定writer；parax-evidence 的 run/check也在Ship本地正文按上述阶段调用，沿用这些Section及既有占位。

前言使用的 slug、base、配置、会话、升级、路由、决定和上下文能力由公共前言统一管理。公共内容和运行时reader必须实际满足正式Plan、独立CASE、报告及QA合同；按实际读写结果验收。未满足时报告并停依赖。

## Verification

合同静态核对和产品运行分开，文件存在、构建、正式返回、模型消费及真实发布各有证据，不合并声称完成。

| Area | Required verification |
|---|---|
| Contract consistency | 正文、流程图、分支表一致；共享内部分支引用所属合同 |
| Stage wiring | 主模板、适用分段、三家宿主展开和真实能力与上述接线一致 |
| Branch preflight | `test/branch-guard-cli.test.ts` 执行 CLI，核对手输保护名、命中保护模式且尚未创建的 smart 候选、普通名、冲突和远端未知的实际 JSON 与退出码。`test/branch-guard.test.ts` 核对指令顺序：创建或复用前消费候选回执，Step 17 推送前仍检查实际分支 |
| Delivery base | `test/branch-guard.test.ts` 核对入口冻结、索引、分支准入及获准切换、一次探测、工作区和首次比较的顺序。按[基线验证](scripts/resolvers/gen-base-branch-detect.md#tests)，`test/gen-base-branch-detect.test.ts` 执行生成命令核对传参，`test/base-branch.test.ts` 执行实际 CLI 核对命中和链尾回退 |
| Plan Verify | `test/gen-review-completion-audit.test.ts` 按[生成器合同](scripts/resolvers/gen-review-completion-audit.md#tests)执行生成的端口探针，核对生成指令中 intake 先于用址及混合结果的计数；模型是否按需询问，以实际会话为据 |
| Completion receipt | `test/ship-ledger-correlation.test.ts` 执行生成分段里的 Step 8 路径赋值、Step 19 取值和正文组装，以及带实际参数的完整 Bash 调用。成功摘要与 Step 7 图逐字保留；A 的原因由组装命令从失败夹具取出，standalone 用固定句，两者第三实参均为空；成功回执缺摘要或正文残留占位符时停发送 |
| Host closeout | 按 `test/ship-design-evidence.test.ts` 的读取方法核对三家宿主真实成品：Claude 的 `skills/ship/SKILL.md` 保留步骤指针及收尾，`skills/ship/sections/pr-body.md` 无固定署名；`codexSkillPath("ship")` 单文件和 `agySkillText("ship")` 拼接正文的 Step 19 无固定署名，收尾不要求读取缺席的索引。公共展开由 `test/section-mechanism.test.ts` 核对 |
| Upstream combinations | 无Plan、Plan无CASE、部分上游、未收尾、坏引用、缺图、错来源、未发布、reader失败真实区分 |
| Full consumption | 完整九字段、独立CASE所有Then、完整批准图、选定报告截图、两种测试清单的实际用途；逐一对接Plan、需求/设计/工程评审、Autoplan、Case及Case Review、Implement、Review、设计HTML/Review、QA/QA-only合同，完整及部分交付都核对 |
| Test plan roundtrip | 两种source闭集、来源列和 generatedBy 匹配、三行元数据、四节、全部快照字段、同秒多次写入、结构错误、读写失败；两QA消费者接受Ship清单且不当执行结果 |
| Final project tests | 执行最终验证命令，核对各套件的补跑次数和出口：有效未存回执或 FRESH 零补跑，有效缺失或可补跑过期按原授权补跑一次，未解决的失败不补跑且阻止推送；保留检查错误 |
| Test run records | 实际命令、退出、每套独立记录及日志、同标签跨目录隔离、多标签、24 小时、命令与差异适用性；遮蔽后的命令或待测内容缺少匹配依据时不判 FRESH，确认同内容可复用；保存失败保留当次结果 |
| Test preparation | 已有测试、未知命令、未知或多运行时、搜索可用或降级、拒绝与未决定、同一标记及读写失败；研究后选择方案，再决定多运行时先后；批准后真实测试、已验证文档及独立提交；已有文档保留、缺少时创建规定内容 |
| Coverage detail | 逐路径证据、三档质量及汇总、同口径前后计数、立即回归证明、单测失败只修一次、错误试建与真实产品失败分开；已有上限及超出说明；E2E/EVAL、无框架人工退路及未授权不执行；完整diagram经原JSON进入PR |
| Review sequence | 不重复bootstrap；设计在统一处置前；同轮修复重测重审；三轮未收敛停止；可选页面报告与明确视觉要求分开；外审及处置后、版本前执行主功能关键词经验检索，合法命中须核实采用，无命中继续，查询失败报告后跳过材料并继续 |
| Ship QA | 只读 CASE 映射；同一八节报告；准确封存回执、三项字段与当前性；FAIL 依原决定、UNVERIFIED 如实披露，正常回执和封存结果不重读或重放 |
| Release | ParaX 在 GitHub Releases 首次正式发布 1.0.0、成功前日常不自动升版、实际对外发布须最终批准；其余常规流程按四状态、队列、半写、决定回执及版本文件归属；具名提交及真实远端和 PR 回执 |
| Records and recovery | 真实闭集字段与计数；核对写入事务回执 `ledgerPath/records`，仅结果未明且需要时补读；部分成功只补失败保存；新调用重审但外部动作幂等 |
| Public integration | 公共生成内容与运行时 reader 按各自合同接入 Ship；生产及测试各查孤儿，不以只有测试调用认作生产使用 |

实施时先核对同类测试的真实输入、步骤和断言，再做定向验证。全量单测、浏览器和付费 E2E 按实际授权；同版免费和已批付费测试各完整两轮才是产品验收。合同静态核查不计产品测试轮次。
