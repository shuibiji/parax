# Plan Eng Review Contract

本合同定义 `/parax:plan-eng-review` 的独立调用、受管单阶段与 Autoplan 内联边界。工程评审检查一份已经发布的正式 Plan，在写代码之前确认这份 Plan 怎么实现：范围是否最小且完整、架构是否成立、代码质量是否合格、测试是否覆盖、性能是否有界、失败路径是否可见，并把用户确认的结果写回同一个 `PLAN_FILE`。

评审只使用普通、直接的技术语言，只处理当前需求或任务的实现方式，不扩大需求范围。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

---

## 1. Scope

Standalone `/plan-eng-review` 指用户直接运行 `/parax:plan-eng-review`，评审一份由 `/parax:plan` 发布的正式 Plan。用户接受的修改写回同一个 `PLAN_FILE`；本 Skill 不编写应用代码。

主 Skill 模板使用以下 frontmatter：

```yaml
---
name: plan-eng-review
description: |
  Reviews how to build an existing Plan: scope, architecture, code quality, tests,
  performance, and failure modes. Use for the focused engineering gate or through autoplan.
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - WebSearch
  - Agent
  - AskUserQuestion
when_to_use: |
  Use when the user wants a focused engineering review of how an existing Plan will
  be built, including scope, architecture, code quality, tests, performance, and failure modes.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

工具用途：Bash 运行共享 CLI，包括外审预检和 `parax-agent.ts --host <host>`；Read、Glob、Grep 读取 Plan 和仓库证据；Claude 用 Write 写受管语义输入和外审 prompt；Codex 和 AGY 用本家工具写语义输入及外审提示；WebSearch 用于 Step 0 的搜索检查；Agent 用于没有 Plan 时内联执行的 `/plan`（`/plan` 的入口工具集合包含 Agent），以及 外部目标不可用或出错时由本家派发全新子代理取得意见（第八节）；AskUserQuestion 用于全部用户决定。不包含 Edit：正式 Plan 只能经 TypeScript writer 修改。

固定目标：

- 入口载入长期决定的即时记录规则，在第一个业务问题前读取项目决定和 TODO，四段评审开始时读取 Learning；
- 选择并严格读取一份正式 Plan，为本轮业务修改创建唯一的暂存修订；报告发布另走公共报告合同的修订链；
- 完成 Step 0 范围检查；复杂度超标时，先请用户决定是否缩小范围；
- 按 Architecture、Code Quality、Tests、Performance 四段逐段评审，沿用已有适用决定，仍待决定的问题逐项提问；Tests 段在覆盖图之后生成独立 QA 清单并取得写入快照；
- 三家宿主独立运行时均按第八节取得一份外部意见，再进入 Required Outputs；
- 产出 Required Outputs，把接受的结果写入 Plan 的现有字段，把失败模式写入工程评审自己的 `## Eng Review Failure Modes`；
- 发布正式 Plan 和独立阶段任务，按第十一节处理其余已批准的 TODO；
- 显示 Completion Summary，写 Review Log 和工程方向摘要，生成 Dashboard 和 Review Report，保存符合门槛的 Learning；
- 用提问推荐下一步，完成 Section self-check 和 Exit Plan Mode gate。

职责与交付：

- QA 清单独立保存检查重点；测试要求进入正式 Plan 和本轮 Implementation Tasks，覆盖图在会话中展示。清单内容和实际测试结果分别核对。
- 评审结论使用 Review Log 的 `clean | issues_open`，读写遵守第十三节的严格格式。
- 接受的修改经正式 writer 写入 Plan 已有节点；后续入口按 Contract Relations 消费实际交付。
- 下一步由用户选择；没有 Plan 时经用户同意内联执行 `/plan`，按第三节返回工程评审。

## Invocation Modes

独立调用时按本文选择正式 Plan，已有 CASE 先全文读取并校验，再消费适用内容，完整四节检查后按宿主适用分支处理单份 Outside Voice，再发布本入口产物。作为 Autoplan 阶段时按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 最后执行：完整正文来自共用最新 `PLAN_TEMP`，CASE 取自本轮 Case 阶段已保存、读回并完成所需复核的记录，不另查历史记录；读取该记录全文，以共享工作稿的 `PLAN_SNAPSHOT.approvedMockups.map(m => m.path)` 和 CASE 全文调用一次 `checkPlanCaseBody`。缺少本轮交付或校验失败时停止依赖它的工程分析。先 Scope Challenge，再用 Autoplan 双路外部复核，随后完整四节，不重复独立入口末尾的单份复核。Tests 内仍写入工程清单并取得快照；任务输入和阶段结果交回编排，正式 Plan 发布、主审日志、报告、最终决定及退出不在阶段末重复执行。内联中断仍由原 Autoplan 按其同轮续做规则定位工程未完成部分，不重建共享稿或改走本 Skill 的独立重跑。

受管单阶段由 [编排父控](orchestration-doc.md) 在 `auto` 或 `autopilot` 下单独派发，直接读指定正式 Plan 和本轮已复核的 CASE。保留范围检查、四段评审和 QA 清单。下文手动提问和段末停顿对本模式的范围内常规决定改用 `auto_policy`，在 `events` 回传 `decision`、理由和适用提案。越界、缺授权或须用户本人签字时立即停下交父控。外审按[规划外审协议](scripts/resolvers/gen-planning-voice-protocol.md)交出 `reviewPath` 后退出释槽，恢复时读取 `reviewLog`，只交新增事件。阶段自行发布、读回并写主审记录，回执交父控；不自行选择下一步、签字或执行独立收尾。

<a id="contract-relations"></a>

## Contract Relations

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan](plan-doc.md#formal-plan) | 正式 Plan 的生产者和结构规范 | 本 Skill 只修订同一 Plan，不改 title、Supersedes、恢复点、`independentReviewEvidence` 或 `reviewerConcerns` |
| [Plan Review](plan-review-doc.md) | 需求与范围评审 | 读取它写入的七列 Failure Modes 作为背景，不修改；工程分析不读取 Plan Direction |
| [Plan Design Review](plan-deisgn-review-doc.md) | 设计评审 | 从 Plan 严格快照消费已存在且适用的设计约束；缺适用评审时只推荐 |
| [Plan Case Review](plan-case-review-doc.md) | 手动可选、Autoplan 包含的产品行为用例评审 | 独立入口对已有 CASE 先全文读取和校验，再参考适用内容；编排内读本轮主审交付的同一实际 CASE。用例供实现和验收使用，不以用例存在证明测试已经实现或覆盖 |
| [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | Plan 设计节点的生产者 | 只消费已写进正式 Plan 的文字及引用，不打开图片、不读根 DESIGN.md |
| 本轮正式 Plan 与工程失败模式 | 后续实现及用户选择的再次评审 | 已接受的工程方案、测试要求和五列失败模式写回同一 Plan，发布回读后交准确路径；不把独立清单嵌进 Plan |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 本轮工程实施任务 | 同一最终输入先写 Plan 任务节点，Plan 发布后再将工程阶段任务写入 `parax.db:parax_phase_tasks`；交付 `run_id`，不把本轮节点冒充各阶段合计 |
| [Test Plan Artifact](#test-plan-artifact) | 后续 QA／QA-only 的检查输入 | Tests 段通过 `write` 校验并入库；收尾交付最后一次成功返回的清单 ID（`TEST_PLAN_FILE`），消费者通过 `read <id>` 读取该条记录。这里只规定交付，不规定其发现、选择或执行流程 |

Autoplan、implement、review、ship 和 QA 在各自范围消费本 Skill 的产物；Case 只在已有工程结果时参考，不要求先运行工程。手动推荐顺序见 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)：适用的设计及用户选做的 BDD 在工程之前，该顺序仅供推荐。本合同不授权改造这些下游，也不运行其业务测试。没有 Plan 时的 Benefits From 是获用户同意后借用 `/plan` 的唯一入口；完成后的推荐不自动运行其他 Skill。

<a id="contract-dependencies"></a>

## Contract Dependencies

本表只定义公共能力的引用位置和本 Skill 的输入、结果用途。公共前言与所有生成器的行为以各自独立合同为准，不通过 `/plan` 或 Plan Review 合同转述公共正文。具体调用参数和覆盖关系见 [Dependency Coverage](#dependency-coverage)；实施结果以本 Skill 的实测为准。

| Contract | Call Site / Input | Result Use |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | 入口，plan-eng-review、tier 2 | 公共环境和规则 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 全部业务决定 | 真实回答进入决定处理；不重写格式或会话失败分支 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 恢复或结束 | 上下文证据和真实状态 |
| [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)、[启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose) | 调查、入口 | 证据分级和统一项目身份 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 第一个业务问题前 | 相关决定作为工程判断约束 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 入口 read；外审选 D 和常规 Add 的写入时点、Plan Mode 权限见第十一节 | Step 0 对照；消费真实写入结果，已保存条目不重复提问或写入 |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | Entry，required 模式 | 保留严格快照及唯一 PLAN_FILE |
| [Benefits From](scripts/resolvers/gen-benefits-from.md) | 没有 Plan 时 | 消费用户选择及实际返回的正式 Plan |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) | Step 0 搜索检查，plan-eng-review | 先例和反证进入范围结论；工程分支不增加搜索许可问题 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | Section 开头，plan-eng-review | 使用已有输出，不改成别的 Skill 的分支 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Section 1 之前，plan-eng-review | 经核实用于四段评审 |
| [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md) | Section 1 后，约束全部评审段 | 按证据校准判断 |
| [Outside Voice](scripts/resolvers/gen-outside-voice.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 四段评审后、Required Outputs 前 | 输入当前严格修订；按工程单份外审及宿主规则消费结果 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | emit / publish，plan-eng-review | 暂存本轮接受的任务，Plan 发布后取得本阶段产物 |
| [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md) | 最终决定完成后、任务暂存前 | 使用面向当前完整 Plan 实施步骤的分析说明和宿主边界；第十节正文负责按模块和依赖分组，不派发实施 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | Completion Summary 后，plan-eng-review | 提供冻结主审计数和本轮 mode；状态和 Plan 绑定按公共合同校验 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 入口载入即时规则，贯穿本轮 | 长期决定按公共规则记录；工程方向摘要单独在 Ledger 后通过通用 write 接口写入 |
| [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | 决定步骤后 | 使用同次返回的看板和报告，消费当前 Plan 的需求和工程外部记录 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 报告发布回读后，plan-eng-review | 处理本轮值得长期保留的经验 |
| [Sections](scripts/resolvers/gen-sections.md)、[Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | Section 索引与完整读取；主模板末尾 | 完整执行分段并按实际产物退出 |
| [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 模板与分段构建 | 宿主产物由公共合同生成，不另定内部实现 |

<a id="dependency-coverage"></a>

## Dependency Coverage

本表规定本 Skill 如何使用已有公共能力。选择模式、宿主分支、记录字段和消费范围以各自独立合同为准；Skill 只提供本轮语义输入和使用实际返回值，不新增公共机制。

| Business Requirement | Existing Capability | Caller Responsibility |
|---|---|---|
| 取得本轮工程评审对象 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md)：required 模式 | 保留准确路径和严格快照；NO_PLAN 交 [Benefits From](scripts/resolvers/gen-benefits-from.md)，其他未成功结果按公共合同停止或等待 |
| Step 0 搜索检查 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的工程分支 | 提供本 Plan 中的待核实对象，将实际证据或不可用结果纳入 Step 0 |
| 四段评审后的外部复核 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) 装配 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 的工程分支 | 提供最新严格修订和仓库边界，完整展示结果，逐项询问仍需决定的事项；选 D 按第八、十一节处理 |
| 工程记录及同 Plan 外部意见进入看板和报告 | [Review Log](scripts/resolvers/gen-parax-review-log.md)、[Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Report](scripts/resolvers/gen-plan-file-review-report.md) | 提供实际 mode 和冻结计数，绑定准确 Plan，消费同一次 render-report 返回 |
| 长期决定即时记录与工程方向摘要 | [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)；已有 parax-decision.ts write 接口 | 入口载入公共即时规则；Ledger 后另写工程方向摘要，使用真实写入结果 |
| Test Plan Artifact 固定读写 | [Test Plan Artifact](#test-plan-artifact) 的专用 TS `write`、`list`、`read <id>` | 在 Tests 段提供四组已确认检查内容，TS 负责分配清单 ID、校验格式、原子写入、列出候选和按 ID 读取，正式 Plan 的查找和结构保持不变 |

<a id="flow"></a>

## 2. Flow

公共步骤只标调用位置；其内部选工具、失败处理、字段和宿主分支直接见 [Contract Dependencies](#contract-dependencies)，不在这里另定一套。

```text
Invocation mode
  ├─ Autoplan inline → latest shared PLAN_TEMP + actual CASE saved and reviewed by this run → scope challenge / Autoplan outside voices / four sections (Tests includes QA checklist write / validated snapshot) → return phase inputs to Autoplan
  │    ├─ No reviewed CASE record from this run → stop dependent analysis; do not substitute an earlier record
  │    └─ Interrupted inline → original Autoplan parent resumes its unfinished step; no standalone restart
  ├─ Managed single-stage → assigned Plan and reviewed CASE → scope challenge and four sections → reviewPath / exit / reviewLog → staged outputs → publish and reread Plan and phase tasks → main Ledger via autoplan → receipt to parent
  └─ Standalone → follow the standalone flow below
Standalone:
Entry → Preamble → Capture Decisions 即时规则 → Prior Decisions → TODO read → 选择正式 Plan / Benefits From
  → 唯一修订及严格快照 → 消费存在且适用的前序结果 / 独立 BDD → 有 Supersedes 时读取旧版背景
  → Step 0 取证、七项检查 → 仅复杂度超标时决定范围
  → 完整读取 Section → Prior Learnings
  → Architecture → Code Quality → Tests（覆盖图 / 测试要求 → QA 清单 write / validated snapshot）→ Performance
      四段普通问题（2 至 3 个选项）：沿用适用决定或逐项取得决定 → 接受才写入 → 严格回读 → 下一个问题；每段结束停顿并征询反馈
  → 仅独立运行时：工程外部意见要求 → Outside Voice 公共决定流程 → 消费实际决定和 TODO 实际处理结果 → 外部记录
  → Required Outputs → TODO 决定 → 五列失败模式 → unresolved
  → 完整 Plan 实施步骤的并行建议 → 本轮任务暂存 → Plan 发布回读 → 阶段任务发布及按批次号读回 → 按第十一节处理其余已批准 TODO
  → Completion Summary → 分支历史回顾 → 工程 Ledger → 工程方向摘要
  → Dashboard → Review Report → Learning → 下一步推荐（受影响原图引用交 PDR；仅影响既有 CASE 时直接交 Case，两者均受影响时在 PDR 后交 Case）
  → Section self-check → Exit Plan Mode Gate → 宿主原先禁止写根 TODOS.md 时，实际退出 Plan Mode 后保存已批准提案
```

### Branch Paths

```text
Autoplan inline → 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾；读取本轮已保存并完成应做复核的实际 CASE，缺本轮交付停依赖；中断由原父级续做
受管单阶段 → 按 Invocation Modes 交还决定和外审，工程阶段自行发布，按批次号读回，写带 via 的主审记录后交回父控
长期决定形成 → 按入口载入的 Capture Decisions 公共规则处理，不等工程摘要
同轮继续 → 使用原稿、答案、输入和实际结果，按第十九节接续发布前／已发布／阶段任务后／Ledger 后／Report 后的未完成步骤；外审仍运行就等原调用
缺当前步骤必需的上下文证据 → 按公共 Completion Status 报 NEEDS_CONTEXT，不猜测成功或重新开一轮
用户明确重新发起 → 从准确正式 Plan 准备新修订，不沿用旧轮通过结论和计数
Plan Selection Policy 返回准确 Plan → 保留路径和严格快照，创建唯一修订
Plan Selection Policy 返回 NO_PLAN → 交 Benefits From；得到正式 Plan 才继续
公共 Plan 选择未成功 → 按其合同停止或等待，不开始评审
Plan 内容单薄 → 缺失内容可以成为评审问题
存在 Supersedes → 严格读取旧版，只作背景
旧版 Plan 缺失或读不了 → 报告实际错误，继续当前 Plan
准备修订失败 → 停止，正式 Plan 不变
已有 CASE → 全文读取，校验结构、归属与完整 approvedMockups 关联，再判断内容适用性
可选前序结果或 CASE 真缺席 → 不补造、不强制补跑，依据实际已有内容继续；CASE 记录与引用都无才算缺席
可选材料存在但不可读或不合法 → 报实际错误，只停依赖该材料的部分，其余检查继续；不将错误记作缺席或检查完成
复杂度超阈值 → 先问缩范围还是原样继续
用户接受缩范围 → 写入确认范围，mode 为 SCOPE_REDUCED
用户保留范围或未超阈值 → mode 为 FULL_REVIEW，继续
Step 0 搜索检查 → 调用 Counter Evidence 工程分支，重大未决技术取舍按该合同处理
搜索步骤返回 → 将实际证据或不可用结果纳入 Step 0，不另设范围关卡
检查项没有发现 → 说明 `No issues, moving on` 后继续
检查项有问题 → 四段普通问题先说明已有适用决定，其余待决定的按顺序逐个提问，每题 2 至 3 个选项
每段评审结束 → 停顿并征询反馈，再进入下一段
用户接受问题改法 → 更新受影响字段并立即回读
用户保持现状 → 不改 Plan
外审进入调查分支 → 按 Outside Voice 公共流程处理，取得有效决定后按 5.6 消费
普通评审问题选择延期 → 进入 TODO 候选；独立外审选 D 按第八、十一节处理
问题已展示或可能已展示、仍待答 → 停在原题等待；用户明确要求跳过并继续 → 写入 openQuestions 并计入 unresolved
识别不到测试框架 → 仍画覆盖图，不生成测试
发现回归或仍有回归疑点 → 直接把回归测试写入 Plan
其他测试缺口 → 沿用适用决定，逐项询问仍需决定的缺口，接受后写入
全部测试路径已覆盖 → 展示覆盖结论，仍生成 QA 清单后继续
QA 清单生成 → Tests 段使用专用 TS `write`，核对返回快照和清单 ID（`TEST_PLAN_FILE`）
QA 清单写前校验或写入失败 → 报告并停止，保留实际成功结果，不称已完成
后续决定影响测试范围 → 重查受影响 Tests 内容并重新生成，交接最后一次成功返回的准确清单
选择测试类型 → 按路径性质标注 E2E、EVAL 或单元测试
涉及 Prompt/LLM 文件模式 → 说明套件、用例、基线并确认范围
外部复核步骤 → 调用 Outside Voice 工程分支，消费实际结果并按公共规则处理记录
外部实质建议或分歧 → 调用 Outside Voice 公共决定流程，按真实决定更新 Plan 或消费 TODO 结果
独立外审选 D → 普通会话当场 add；宿主 Plan Mode 禁止写根 TODOS.md → 保留批准提案，退出该模式后 add；只按实际回执报告
有或没有新代码路径 → 整节替换五列失败模式或传空数组移除
Required Outputs 的 TODO 选择 Add / Skip / Build → 分别按第十一节在发布后处理、不写、加入本轮 Plan；外审已保存条目只汇总结果
存在或不存在并行机会 → 根据完整 Plan 的实际模块和依赖输出建议；信息不足不宣称独立
本轮有或没有实施任务 → 并行分析完成后，交 Tasks Section 处理真实任务或空结果
正式 Plan 发布前节点写入失败 → 停止，保留诊断输入
正式 Plan 发布或回读失败 → 报告真实结果，停止后续发布
外审 TODO 已保存后 Plan 发布或回读失败 → 保留已保存 TODO，分别报告保存与失败结果，不称整轮完成
正式 Plan 发布并回读成功 → 发布阶段任务并按批次号读回核对，再按第十一节处理其余已批准 TODO
公共持久化步骤失败 → 按对应独立合同处理
完成工程汇总 → 冻结本轮计数后交 Ledger、工程摘要和报告
有 UI 且缺有效设计评审 → 推荐 plan-design-review
范围变化影响旧批准图引用（包括已无 UI）→ 交 PDR；若同时影响既有 CASE，在 PDR 后交 Case；只影响既有 CASE → 直接交 Case
没有受影响的原引用或 CASE → 不增加对应产物的交接，不强制补做缺席产物
缺需求评审且方向有明显变化 → 软提示 plan-review
可进入实现且相关评审已完整 → 推荐 implement，不强制补 Case
既有评审被推翻或明显过期 → 如实说明
分段未完整执行 → 按当前宿主的分段补齐遗漏
准备退出 → 执行公共退出检查
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Autoplan inline | 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾 | 共用 Autoplan 的准确 Plan、最新工作稿和最终关口 | 工程始终最后，消费本轮已保存并完成应做复核的实际 CASE；缺本轮交付停止依赖工程，中断由原父级续做，清单仍在 Tests 生成，不重复外审和收尾 |
| 受管单阶段 | 按 Invocation Modes 取指定 Plan 和 CASE，常规决定交父控 | 外审交出 `reviewPath` 释槽，续步读 `reviewLog` | 保留先前任务，工程批次只含本阶段任务；核对批次并写 `via: "autoplan"` 主审记录后交父控 |
| 长期决定形成 | 按入口载入的即时规则处理 | [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 不等待工程摘要，不在收尾重复追加 |
| 同轮继续 | 使用原稿、答案、输入和实际结果接续未完成步骤 | 第十九节的发布前、已发布、阶段任务后、Ledger 后和 Report 后分支 | 不重问已答问题、不重跑成功步骤；外审仍运行就等原调用，发布后不复活旧稿 |
| 缺当前步骤必需的上下文证据 | 列清 NEEDS_CONTEXT | [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 不猜测成功，不改成新轮 |
| 用户明确重新发起 | 从准确正式 Plan 准备新修订 | 第十九节 | 不沿用旧轮通过结论和计数 |
| Plan Selection Policy 返回准确 Plan | 保留路径和严格快照，创建唯一修订 | required → prepare-revision | 修订与实际返回的 Plan 一致 |
| Plan Selection Policy 返回 NO_PLAN | 交 Benefits From；得到正式 Plan 才继续 | [Benefits From](scripts/resolvers/gen-benefits-from.md) | 只有无 Plan 结果进入前置提议 |
| 公共 Plan 选择未成功 | 按其合同停止或等待 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | 未取得正式 Plan 不开始评审 |
| Plan 内容单薄 | 缺失内容可以成为评审问题 | Entry | 不编造字段，不新增入口门禁 |
| 存在 Supersedes | 严格读取旧版，只作背景 | Entry | 不以旧版改换评审对象 |
| 旧版 Plan 缺失或读不了 | 报告实际错误，继续当前 Plan | Entry | 不修改旧版或当前 Plan 身份 |
| 准备修订失败 | 停止，正式 Plan 不变 | prepare-revision | 没有后续写入 |
| 已有 CASE | 先读全并校验，再采用适用内容 | 按准确 Plan 定位；校验结构、归属与完整 approvedMockups 关联 | 主审报告未收尾仍读 CASE 记录全文；错误停相关依赖，不先以不适用跳过 |
| 可选前序结果或 CASE 真缺席 | 不补造、不强制补跑 | 第三节的完整快照；CASE 记录与引用都无才算缺席 | Plan 仍是必需输入；没有 BDD 也完成工程与测试分析 |
| 可选材料存在但不可读或不合法 | 报告实际错误，只停依赖该材料的部分，继续独立检查 | 对应严格 reader 或 CASE 校验 | 不当作缺席；Supersedes 背景例外仍按已有独立分支处理 |
| 复杂度超阈值 | 先问缩范围还是原样继续 | Step 0 | 回答前不进入 Section 1、不写 Plan |
| 用户接受缩范围 | 写入确认范围，mode 为 SCOPE_REDUCED | Step 0；update-base | 回读后才进入评审 |
| 用户保留范围或未超阈值 | mode 为 FULL_REVIEW，继续 | Step 0 | 没有额外范围关卡 |
| Step 0 搜索检查 | 提供本 Plan 的待核实对象 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md)：plan-eng-review | 调用发生在 Step 0 |
| 搜索步骤返回 | 将实际证据或不可用结果纳入 Step 0 | Step 0 | 不另设范围关卡；公共许可与失败规则不重写 |
| 检查项没有发现 | 说明 `No issues, moving on` 后继续 | 四段评审 | 四段仍完整执行 |
| 检查项有问题 | 展示发现和已有适用决定，只逐个询问仍需决定的问题 | 四段评审的普通问题，每题 2 至 3 个选项 | 每段最多八个重要问题，不合并提问 |
| 每段评审结束 | 停顿并征询反馈，再进入下一段 | 四段评审 | 段末反馈不代替逐项决定 |
| 用户接受问题改法 | 更新受影响字段并立即回读 | Decision Handling | 下一个问题前完成；只改真实变化字段 |
| 用户保持现状 | 不改 Plan | Decision Handling | 不重复争论 |
| 外审进入调查分支 | 按公共外审流程处理 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) | 有效决定按 5.6 消费，未取得决定不修改 Plan |
| 普通评审问题选择延期 | 进入 TODO 候选；独立外审选 D 按第八、十一节处理 | Required Outputs；Outside Voice | 不直接变成本轮实施任务 |
| 问题仍待答或用户明确跳过 | 已展示或可能已展示时停在原题；用户要求跳过并继续才记未决 | 公共提问流程；5.7 | 等待期间不重问、不另发文字版；跳过项写入 openQuestions 并计入 unresolved |
| 识别不到测试框架 | 仍画覆盖图，不生成测试 | Test Coverage Audit | 不编造现有框架 |
| 发现回归或仍有回归疑点 | 直接把回归测试写入 Plan | Test Coverage Audit | CRITICAL 要求，不再询问 |
| 其他测试缺口 | 沿用适用决定，逐项询问仍需决定的缺口，接受后写入 | Test Coverage Audit | 注明测试文件、断言与类型 |
| 全部测试路径已覆盖 | 展示覆盖结论，仍生成 QA 清单 | Test Coverage Audit | 图含 COVERAGE 和 QUALITY 汇总；测试运行结果另取执行凭证 |
| QA 清单生成 | Tests 段完成覆盖分析后生成四节固定产物 | `write --source eng-review` 每次成功都在 `parax.db:parax_test_plans` 新增一条记录并返回新清单 ID | 快照的 `path` 为清单 ID；核对元数据和四节内容；BDD 不计作已有测试 |
| QA 清单来源参数、校验或读写失败 | 报告并停止 | `write` 拒绝缺失、重复或非法的来源参数；`read <id>` 核对记录的 `source` 与正文的 `generatedBy`，不匹配时非零退出 | 保留实际诊断，不把空返回或部分写入当成功，不伪造清单 |
| 后续决定影响测试范围 | 按既有受影响部分重查规则返回 Tests | 重新生成，将最后一次成功返回的清单 ID 作为 `TEST_PLAN_FILE` | 不新增自动跨 Skill 重跑或覆盖旧清单的机制 |
| 选择测试类型 | 按路径性质选择 E2E、EVAL 或单元测试 | Test Coverage Audit Step 3 | 集成关键路径和模型改动分别标注；每个缺口有对应类型 |
| 涉及 Prompt/LLM 文件模式 | 说明套件、用例、基线并确认范围 | Test Coverage Audit | 核对 CLAUDE.md 的模式，不凭模型猜测 |
| 外部复核步骤 | 消费实际结果并按公共规则处理记录 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) 工程分支 | 最新修订进入该步骤，真实返回用于 Required Outputs |
| 外部实质建议或分歧 | 展示发现和原决定，仅对仍需决定的事项提问 | [Outside Voice](scripts/resolvers/gen-outside-voice.md)；第八节消费实际决定 | 接受后按 5.6 写回并重查受影响部分；TODO 消费公共保存结果 |
| 独立外审选 D 加入 TODO | 普通会话当场 add；宿主 Plan Mode 禁写时保留提案，退出后 add | Outside Voice → 现有 TODO Policy | 成功保存的条目后续不再问、不再写；失败按公共合同处理，不伪称保存 |
| 有或没有新代码路径 | 整节替换五列失败模式或传空数组移除 | replace-eng-failure-modes | 七列 Failure Modes 保持不变 |
| Required Outputs 的 TODO 选择 Add / Skip / Build | 分别按第十一节在发布后处理、不写、加入本轮 Plan | Required Outputs | 已经 Add 的不再问；外审已保存条目只汇总结果；Build 后重查受影响部分 |
| 存在或不存在并行机会 | 根据完整 Plan 的实施步骤输出建议，或说明顺序实施 | 第十节正文；公共占位定义完整 Plan 的分析对象和宿主说明 | 同目录或父子目录视为重叠，信息不足不宣称独立；不派发实施，不写进 Plan |
| 本轮有或没有实施任务 | 并行分析完成后，交 Tasks Section 处理真实任务或空结果 | Tasks Section | 不合并其他评审的阶段任务；仍按完整 Plan 判断并行机会 |
| 正式 Plan 发布前节点写入失败 | 停止，保留诊断输入 | Plan writers | 正式 Plan 不变 |
| 正式 Plan 发布或回读失败 | 报告真实结果，停止后续发布 | publish-revision / read-published | 不假定发布失败就一定没写入 |
| 外审 TODO 已保存后 Plan 发布或回读失败 | 保留已保存 TODO，分别报告各步骤结果 | 消费既有 add 返回和 Plan 命令实际错误 | 不回滚用户已批准的待办，不称整轮完成 |
| 正式 Plan 发布并回读成功 | 发布阶段任务并按批次号读回核对，再按第十一节处理其余已批准 TODO | Tasks Section → TODO Policy | 使用准确 Plan；外审已保存条目不重复写入 |
| 公共持久化步骤失败 | 按对应独立合同处理 | Contract Dependencies | 不谎报成功，不回滚已有产物 |
| 完成工程汇总 | 冻结本轮计数后交 Ledger、工程摘要和报告 | Completion Summary | 外部问题不重复计入主审问题数 |
| 有 UI 且缺有效设计评审 | 推荐 plan-design-review | Next Steps | 只推荐，不启动 |
| 范围变化影响旧批准图引用（包括已无 UI）或既有 CASE | 旧图引用受影响时交 PDR；若同时影响既有 CASE，在 PDR 后交 Case；只影响 CASE 则直接交 Case | Next Steps；[PDR UI Scope](plan-deisgn-review-doc.md#pdr-05) | 同一 Plan、准确受影响记录和已确认决定交原生产者；工程不代写，不自动运行 |
| 没有受影响的原引用或 CASE | 不增加对应产物的交接，不强制补做缺席产物 | Next Steps | 保留未受影响且有效的内容；无 UI 时仍逐项核对旧引用 |
| 缺需求评审且方向有明显变化 | 软提示 plan-review | Next Steps | 其他情况不催促该评审 |
| 可进入实现且相关评审已完整 | 推荐 implement，不强制补 Case | Next Steps | 用户可结束，不自动运行；缺 CASE 不补造，也不宣称下游已获准执行 |
| 仍有未决或未过项且无其他适用下游 | 走已有结束分支，说明未完成项 | Next Steps | 不推荐尚未获准进入的 implement，不自动运行其他评审 |
| 既有评审被推翻或明显过期 | 如实说明 | Next Steps | 使用实际 Dashboard 和本轮事实 |
| 分段未完整执行 | 按当前宿主的分段补齐遗漏 | Section self-check | 不凭记忆出报告 |
| 准备退出 | 执行公共退出检查 | Exit Plan Mode Gate | 实际 Ledger、Dashboard 和 Report 结果完整 |

顺序固定：

1. 入口载入 Capture Decisions 的即时规则，长期决定按其公共规则处理；项目决定和 TODO 在第一个业务问题前读取；Learning 在 Step 0 之后、Section 1 之前读取；分支历史回顾在 Completion Summary 之后执行（第六节）；
2. 正式 Plan 只选择一次，正式业务发布前的修改使用同一个 `PLAN_TEMP`；最后的 Review Report 使用公共报告修订链，不重新选择 Plan；
3. Step 0 的范围决定先于第一段评审；用户回答前不进入 Section 1，也不修改 Plan；
4. 四段评审按 Architecture → Code Quality → Tests → Performance 的顺序逐段完成；Tests 段覆盖图之后写入 QA 清单并取得快照，不等整轮工程评审结束再写；每段结束后停顿并征询反馈；
5. 每个接受的决定在下一个问题之前写入 `PLAN_TEMP` 并严格回读；
6. 外部第二意见在四段评审之后、Required Outputs 之前运行，适用时读取最新严格 `PLAN_TEMP`，有有效结果才写外部意见记录；
7. 外审选 D 当场处理；其余提案在 Required Outputs 逐项决定，批准项在正式 Plan 和阶段任务发布回读后处理。两处写入均遵守第十一节的宿主权限，已批准的不重问、已保存的不重写；
8. 先根据当前完整 Plan 的实施步骤完成并行建议，再暂存本轮任务；阶段任务只在正式 Plan 发布并严格回读后发布；
9. Completion Summary 冻结本轮数字，Review Log 使用这些数字；
10. Dashboard 和 Review Report 使用同一次严格 Ledger 读取；
11. 下一步提问之后执行 Section self-check，最后执行 Exit Plan Mode gate。

---

## 3. Entry and Plan Revision

入口引用 [Preamble](scripts/resolvers/gen-preamble.md)，载入 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 的即时规则，再引用 [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) 和 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 read 模式。项目决定和 TODO 在第一个业务问题前取得，用于工程判断和 Step 0 对照。Learning 不在入口读取，而在四段评审开始前引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)。各步骤的命令、格式、会话分支和失败处理由独立合同规定。

引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `required` 模式，构建上下文中的 Skill 名为 `plan-eng-review`。候选发现、排序、跨分支选择、相关性确认、等待和失败处理均由该合同定义；本 Skill 保留实际返回的准确 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`。

只有公共选择返回 `NO_PLAN` 时才进入 [Benefits From](scripts/resolvers/gen-benefits-from.md) 的前置 Skill 提议。得到正式 Plan 后，对返回的准确 `PLAN_FILE` 执行 `read-published`，用成功返回的完整快照继续，不重新选 Plan；停止、等待或没有正式 Plan 的结果不进入工程评审。本节不重写内联调用或会话分支。

选择成功后立即创建本轮唯一的完整修订：

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan reference}"
bun "${PARAX_ROOT}/bin/parax-plan.ts" prepare-revision "$PLAN_FILE" || exit $?
```

取回执 `PLAN_TEMP=` 后的准确路径，再严格读取：

```bash
PLAN_TEMP="<exact PLAN_TEMP path returned by prepare-revision>"
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

固定运行值：

```text
PLAN_FILE      selected durable Plan reference
PLAN_TEMP      complete staged revision returned by prepare-revision
PLAN_SNAPSHOT  latest strict read-revision result
```

`PLAN_SNAPSHOT` 是本轮评审的问题、约束和方案来源。按 [Formal Plan](plan-doc.md#formal-plan) 读取可选基础正文：缺席时返回 `null`，显式空串 `""` 保留标题并按原值读回；拒绝纯空白字符串和非法类型。结构化节点仍按各自格式校验，`## PARAX REVIEW REPORT` 必须有正文。内容单薄但结构合法的 Plan 可以进入评审。

上游输入：工程评审只读取下表中的上游产物。正式 Plan 由 `/plan` 创建；`/plan-review`、`/plan-design-review`、`/plan-case-review` 及获准写回 Plan 的 Consultation/Shotgun 分支只原地修订选定的 `PLAN_FILE`，不创建新的 Plan。HTML 和页面 Review 只读 Plan，不参与修订。工程评审沿用公共选择返回的准确路径，不因为上游另写了设计或报告产物而重新选 Plan。Plan 中的固定节点都经 `read-published` 和 `read-revision` 严格解析后提供，结构不合法时直接报错停止，不会读到半截内容。

| Input | Producer | Reader | Call Site | Binding |
|---|---|---|---|---|
| Plan 基础字段（14 个固定章节） | `/plan` 创建；`/plan-review`、`/plan-design-review`、`/plan-case-review` 用 `update-base` 修改 | `PLAN_SNAPSHOT.planBase` | 全程，评审对象 | 同一个 `PLAN_FILE` |
| 历史 Plan | `/plan` 为同一分支生成新版时，在新版写入 `Supersedes: <plan_key>` | 从 `PLAN_SNAPSHOT.planBase.supersedes` 取得旧版的 `plan_key`，用 `read-published` 读取同一项目的历史 Plan | Step 0 之前，了解改了什么、为什么 | 按当前 Plan 的 `Supersedes` 定位旧版 |
| `## Failure Modes` | `/plan-review` | `PLAN_SNAPSHOT.failureModes` | 作为 Plan 内容阅读，架构段和测试段参考；工程评审不修改它 | 同一个 `PLAN_FILE` |
| `## Eng Review Failure Modes` | 上一次工程评审 | `PLAN_SNAPSHOT.engFailureModes` | 作为 Plan 内容阅读；第九节用本轮结果整节替换 | 同一个 `PLAN_FILE` |
| `## Implementation Tasks` | 最后写它的评审，包括 `/plan-review`、`/plan-design-review`、`/plan-case-review` 或上一次工程评审 | `PLAN_SNAPSHOT.implementationTasks` | 作为 Plan 内容阅读；第十节用本轮任务整节替换 | 同一个 `PLAN_FILE` |
| `## Approved Mockups` | `/plan-design-review`；`/design-shotgun` 经用户同意写回 | `PLAN_SNAPSHOT.approvedMockups` | 作为 Plan 内容阅读，界面约束 | 同一个 `PLAN_FILE` |
| `## Proposed DESIGN.md`、`## Approved Design Direction` | `/design-consultation` 的 Plan 模式 | `PLAN_SNAPSHOT.proposedDesign`、`PLAN_SNAPSHOT.approvedDesignDirection` | 作为 Plan 内容阅读 | 同一个 `PLAN_FILE` |
| 独立 CASE 记录 | [Plan Case Review](plan-case-review-doc.md#case-artifact-and-publication) | 按选定 Plan 的 `plan_id` 从 `parax.db:parax_cases` 取得全文，核对报告中的 `parax-case://<slug>/<plan_key>` 引用，不从 Plan 快照取正文 | 有记录就全文读取并校验结构、归属和完整 `approvedMockups` 关联，再在架构、测试及清单分析中参考适用内容，不修改；记录与引用都无才视为缺席 | 同一个 `PLAN_FILE`，不搜索最新 CASE |
| `## PARAX REVIEW REPORT` | 之前运行过的评审 | `PLAN_SNAPSHOT.body` | 第十五节用新生成的报告替换 | 同一个 `PLAN_FILE` |
| Review Log 中 `/plan-review`、`/plan-design-review`、`/plan-case-review` 的记录 | 实际运行过的对应评审 | 第十五节的 `render-report` 调用 | 第十五节看板和报告、第十七节下一步 | 记录中的 `plan` 为 `plan_key`，按选定 Plan 的 `plan_key` 过滤 |
| `TODOS.md` | 各 Skill | `parax-todos.ts check` | Step 0 的 TODO 对照 | 项目最上层目录固定文件 |
| 项目决定 | `/plan`、`/plan-review`、`/plan-design-review`、`/plan-case-review`、工程评审自己和四个设计入口在固定位置写；共享提问规则记录被接受的捷径 | `parax-decision.ts recent` | 入口 | 按项目和当前分支读取 |
| Learning | 各 Skill | `parax-learning.ts search` | Section 开头，用于四段评审 | 按项目读取 |
| `CLAUDE.md` | 项目 | 直接读取 | 第七节的测试命令和大模型改动规则 | 仓库最上层目录 |

前序评审、失败模式、设计节点和批准图片引用按适用性消费，缺席时不强制补跑。已有 CASE 先全文读取，完成结构、归属与完整 approvedMockups 关联校验，再判断哪些行为适用及是否需要生产者修订。用户跳过 Case、工程先于其他评审运行、或当前是尚无实现和测试的新需求时，仍根据当前准确 Plan 和实际可取得的证据完成本轮分析，不伪造前序产物、测试或覆盖率。CASE 描述已确认的行为要求，主要交给 Implement；已有测试及执行结果分别从测试代码和运行记录核实。CASE 与当前 Plan 不一致时按真实问题处理，不静默选择一个覆盖另一个；读取或校验失败须报告实际错误。CASE 记录已存在但主审报告未收尾时仍读全文，上游完成状态另按本轮交付核实；独立入口不新增 Case clean 记录门槛。

当前 Plan 带 `Supersedes` 时，查看旧版，了解改了什么、为什么。旧版只作为背景，不用来选择 Plan，也不修改它；旧版不存在或读取失败时，报告实际错误，继续评审当前 Plan。

工程分析和外审材料不读取 [Plan Review](plan-review-doc.md) 的 Plan Direction、其他评审的阶段任务批次、根目录 `DESIGN.md` 或设计图片。只使用正式 Plan 严格解析出的设计文字和图片引用作为约束；跨评审的任务汇总属于 Autoplan，不在工程评审中补做。

正式业务发布前，Plan 的读取和修改都针对这一个 `PLAN_TEMP`；发布后严格读取 `PLAN_FILE`，最后的 Review Report 按第十五节使用公共报告修订链。不直接编辑、复制、重定向或重命名 `PLAN_FILE`。`prepare-revision` 非零退出时停止，不修改 `PLAN_FILE`。

---

## 4. Scope Challenge

Step 0 在任何评审段之前执行。

先取证：

读取 Plan 涉及的仓库区域、调用者和直接依赖，关键结论对照当前源码核实，未取得的证据如实说明。

Learning 在四段评审开始时读取；分支历史回顾在 Completion Summary 后执行。两者都不移到 Step 0，见第六节。

然后回答七个问题：

1. **已有代码：** 每个子问题已经有哪些代码部分或全部解决？能否直接使用现有流程的输出，免去重复实现？
2. **最小改动：** 达成目标的最小改动集合是什么？标出可以延后、又不阻塞核心目标的工作。
3. **复杂度检查：** Plan 涉及超过 8 个文件，或新增超过 2 个类或服务时，视为警示，检查能否用更少的组成部分达成同一目标。
4. **搜索检查：** 把 Plan 引入的架构模式、基础设施组件和并发方式交给 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的工程分支，将实际证据或不可用结果纳入 Step 0 结论，重大未决技术取舍按该合同提问，不另设范围确认关卡。搜索内容、许可、用词和失败处理只由该合同定义；证据分级直接引用 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)。
5. **TODO 对照：** 入口读取的 open TODO 中，有没有阻塞本 Plan 的事项？有没有能在不扩大范围的前提下顺带完成的事项？本 Plan 会不会产生应记为 TODO 的新工作？
6. **完整性检查：** Plan 做的是完整版本还是捷径？AI 辅助编码让完整版本（完整测试、边界和错误路径）的成本大幅降低；捷径只节省人工时间、在 AI 编码下只省几分钟时，推荐完整版本。
7. **发布检查：** Plan 引入新的产物类型（CLI、库、容器镜像、移动应用）时，是否包含构建和发布流程：CI/CD、目标平台、用户如何下载或安装。Plan 延后发布时，在 NOT in scope 中明确写出。

范围决定：

- 只有复杂度检查触发时，才停下来确认是否缩小范围。用一次 AskUserQuestion 说明哪里做重了，给出能达成核心目标的最小版本，询问是缩小范围还是按原样继续。必须实际调用提问工具；只在正文写出建议、或加载提问工具后不调用，都不满足本步骤。
- 用户回答前不进入 Section 1，不修改 Plan。
- 用户接受缩小范围时，把 `narrowestWedge`、`nonGoals` 或 `recommendedApproach` 的实际改动按完整字段正文送入 `update-base "$PLAN_TEMP"`，再用 `read-revision "$PLAN_TEMP"` 刷新并展示快照，本轮 `mode` 为 `SCOPE_REDUCED`；否则为 `FULL_REVIEW`。
- 用户接受或拒绝之后坚持该决定：后续评审段不再重新争论范围，也不静默缩减或跳过 Plan 中的组成部分。
- 复杂度检查没有触发时，展示 Step 0 结论（包括搜索检查标出的可以缩小范围的地方），完成适用的公共反证步骤后进入 Section 1。

---

## 5. Review Rules

### 5.1 Engineering Preferences

工程建议遵循以下偏好：

```text
## Engineering preferences (use these to guide recommendations):
* DRY is important: flag repetition aggressively.
* Well-tested code is non-negotiable; prefer too many tests over too few.
* Code should be "engineered enough": not under-engineered (fragile, hacky) and not over-engineered (premature abstraction, unnecessary complexity).
* Err on the side of handling more edge cases, not fewer; thoughtfulness > speed.
* Bias toward explicit over clever.
* Right-sized diff: favor the smallest diff that cleanly expresses the change ... but don't compress a necessary rewrite into a minimal patch. If the existing foundation is broken, say "scrap it and do this instead."
```


### 5.2 Documentation and Diagrams

图和文档按以下规则处理：

```text
## Documentation and diagrams:
* ASCII art diagrams are valued highly for data flow, state machines, dependency graphs, processing pipelines, and decision trees. Use them liberally in plans and design docs.
* For particularly complex designs or behaviors, embed ASCII diagrams directly in code comments in the appropriate places: Models (data relationships, state transitions), Controllers (request flow), Concerns (mixin behavior), Services (processing pipelines), and Tests (what's being set up and why) when the test structure is non-obvious.
* **Diagram maintenance is part of the change.** When modifying code that has ASCII diagrams in comments nearby, review whether those diagrams are still accurate. Update them as part of the same commit. Stale diagrams are worse than no diagrams: they actively mislead. Flag any stale diagrams you encounter during review even if they're outside the immediate scope of the change.
```

### 5.3 Priority Hierarchy

上下文受限时保留以下优先级：

```text
## Priority hierarchy
If the user asks you to compress or the system triggers context compaction: Step 0 > Test diagram > Opinionated recommendations > Everything else. Never skip Step 0 or the test diagram. Do not preemptively warn about context limits -- the system handles compaction automatically.
```

### 5.4 Complete Review

规格、策略等各类 Plan 都完整执行四段评审；某段确实零问题时写 `No issues, moving on` 后继续。

Section 开头引用 [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) 的工程评审输出，不改公共生成器，也不把别的 Skill 分支声明为工程分支。四段不得跳过的业务要求由本节保留。

### 5.5 Questions

提问规则写在 Section 开头，作用于四段评审、外部第二意见和 TODO 提问：

- 逐项展示发现，已有适用决定直接沿用。每个仍需决定的问题对应一次 AskUserQuestion，不把多个问题合并到一次提问；
- 具体描述问题，引用 Plan 原句或代码 `file:line`；
- 使用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)；按发现顺序给问题编号，普通四段评审的选项使用 A、B、C；外部意见的选项引用 [Outside Voice](scripts/resolvers/gen-outside-voice.md)，TODO 使用第九节的三项；
- 推荐理由用一句话对应到 5.1 的某一条工程偏好；
- 四段评审的普通问题给出 2 至 3 个选项，合理时包含“什么都不做”；说明工作量（human / CC）、风险和维护负担，呈现格式按公共合同；完整方案只比捷径多一点工作量时，推荐完整方案；
- 每段最多提出 8 个最重要的问题；
- 选项的完整度或类型差异使用公共提问格式，不另定评分格式；
- 某段零问题时说明 `No issues, moving on` 并继续；
- 以下写入不单独提问：第七节的回归测试，以及第九节的 NOT in scope、What already exists、Failure modes 和 5.7 的未解决决定。它们记录本合同规定的回归测试要求、已有的用户决定和仓库事实；
- 提问工具选择和调用失败时的处理遵循 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，按有效答复继续；spawned 会话仅在已有授权内回退。公共步骤要求停止或等待时遵从；已展示或可能已展示且尚未作答时停在原题，不重试、不另发文字版，不把缺失答复当作同意；
- Section 1 之后引用 [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md)，结果约束全部评审段。

### 5.6 Decision Handling

- **接受：** 读取最新 `PLAN_SNAPSHOT`，把决定合入受影响固定章节的完整正文，只提供实际变化的字段，交给 `update-base "$PLAN_TEMP"`；成功后立即 `read-revision "$PLAN_TEMP"` 并替换 `PLAN_SNAPSHOT`，然后才进入下一个问题。
- **保持现状：** 不修改 Plan。
- **延期：** 普通评审问题进入 TODO 提案，在 Required Outputs 的 TODO 步骤逐项决定，见第九节；独立外审中明确选择 D 加入 TODO 时，按第八、十一节处理。

```bash
PLAN_BASE_UPDATE='<exact closed JSON object>'
printf '%s' "$PLAN_BASE_UPDATE" |
  bun "${PARAX_ROOT}/bin/parax-plan.ts" update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Writer 只接受当前 Plan 基础字段，至少一个实际变化的非空字段。没有提供的章节保持不变；提供的章节必须保留仍然有效的既有内容，只修改用户本次确认改变的内容。工程评审原样保留 `independentReviewEvidence` 和 `reviewerConcerns`。

### 5.7 Unresolved Decisions

用户明确要求跳过并继续的问题，记为未解决决定，不默认选择任何选项。评审结束时列为 `Unresolved decisions that may bite you later`；在 Required Outputs 中、任务暂存和正式发布之前，按 5.6 写入 `openQuestions`，并计入 Review Log 的 `unresolved`。

---

## 6. Review Sections

| Section | Required Checks |
|---|---|
| 1. Architecture | 整体系统设计和组件边界；依赖关系和耦合；数据流模式和潜在瓶颈；扩展特性和单点故障；安全架构（认证、数据访问、API 边界）；关键流程是否需要在 Plan 或代码注释中画 ASCII 图；每个新代码路径或集成点的一个真实生产失败场景，以及 Plan 是否已经处理；发布架构：新产物如何构建、发布和更新，CI/CD 是否在 Plan 内 |
| 2. Code Quality | 代码组织和模块结构；重复代码，严格指出；错误处理模式和缺失的边界情况，明确列出；技术债集中点；相对 5.1 工程偏好的过度设计或设计不足；被改动文件中已有的 ASCII 图在改动后是否仍然准确 |
| 3. Tests | 第七节测试覆盖审计；涉及大模型或提示词的改动按第七节确认评测范围 |
| 4. Performance | N+1 查询和数据库访问模式；内存使用；缓存机会；慢路径或高复杂度代码路径 |

每段仍需决定的问题按 5.5 提问、按 5.6 处理；每段结束后停顿并征询反馈，再进入下一段；每个问题仍需单独取得决定。

四段评审开始前，在 Section 开头（`ANTI_SHORTCUT` 之后、Section 1 之前）展开共享 `PRIOR_LEARNINGS`，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，当前 Skill 为 `plan-eng-review`。结果用于四段评审。

分支历史回顾：查看当前分支的 git log；之前有评审驱动的重构或被回退的修改时，说明改了什么、当前 Plan 是否涉及同一区域；对曾经出过问题的区域评审得更严格。这一步在 Completion Summary 之后实际读取并回顾分支历史，以实际命令输出为准。

---

## 7. Test Coverage Audit

测试覆盖审计及 Test Plan Artifact 位于本 Skill 的 Section 3 业务正文。固定清单通过本节的专用 TS 接口读写，不新增公共占位或生成器。具体要求：

1. 目标是 100% 覆盖：Plan 里每条代码路径都要有测试；Plan 缺测试就补进 Plan，让实现时测试和功能代码一起写。输入是最新严格修订中已确认的需求、方案、适用设计及前序评审修改，加上已全文读取并校验的独立 BDD CASE 中适用的行为、相关代码和实际测试；前序评审缺席时以现有证据为准。
2. 测试框架识别：先读 CLAUDE.md 的 `## Testing` 段；没有时检查仓库的运行时标记、测试配置、test 脚本、make 目标和测试文件数；识别不到框架时仍画覆盖图，但不生成测试。
3. Step 1 追踪 Plan 中每条代码路径：从每个入口跟随数据流经过每个分支，记录输入来源、转换、去向和每一步可能出错的情况；为每个改动文件画 ASCII 执行图，列出新增或修改的函数、条件分支、错误路径、对其他函数的调用和边界输入。
4. Step 2 映射用户流程、交互边界（重复提交、中途离开、过期数据、慢网络、并发操作）、用户可见的错误状态（明确提示还是静默失败、能否恢复）和空、零、边界状态。
5. Step 3 逐分支对照实际存在的测试；BDD 场景、计划要求和待实施任务不计作测试代码或已测覆盖。再按 ★★★（行为加边界加错误路径）、★★（只有正常路径）、★（冒烟或存在性检查）评分；按 E2E、EVAL、单元测试的决策规则标注 `[→E2E]`、`[→EVAL]`。跨三个以上组件或服务的常用流程、mock 会掩盖真实故障的集成点，以及认证、付款、数据删除流程使用 E2E／集成测试；关键大模型调用和提示模板、系统指令、工具定义改动使用 EVAL；输入输出明确的纯函数、无副作用内部 helper、单函数边界和非用户常用的少见流程使用单元测试。
6. 回归规则：覆盖审计发现回归时，即 Plan 修改了现有行为、现有测试没有覆盖被改路径、且改动给现有调用方带来新的失败模式，直接把回归测试作为关键要求写入 Plan，不提问、不跳过；仍有回归疑点时也写。
7. Step 4 输出 ASCII 覆盖图：代码路径和用户流程放在同一张图，带 COVERAGE、QUALITY 汇总行和图例；实际测试覆盖所有新增路径时输出 `Test review: All new code paths have test coverage ✓`；测试执行情况另行报告，仍须生成独立 QA 清单。
8. Step 5 把缺口写进 Plan：每个缺口写明测试文件（沿用现有命名）、断言内容、测试类型（单元、E2E 或评测）；回归标为 CRITICAL 并说明什么坏了。

在 ParaX 中：

- 测试要求按 5.6 写入 `successCriteria`；对应实施工作在第十节进入 Implementation Tasks，`files` 包含测试文件，`verify` 写验证命令。
- 回归测试按回归规则直接写入，不提问；其他测试缺口按 5.5 沿用已有适用决定或逐项提问，只写入已接受的要求。
- 覆盖图只在会话中展示，不写入 Plan。
- 完成覆盖图及本段测试要求处理后、进入 Performance 之前，按 [Test Plan Artifact](#test-plan-artifact) 写入清单并取得快照。没有 CASE、没有已有测试框架或没有发现缺口，不取消这项产出；不适用项如实说明，不编造检查范围。

大模型或提示词相关的改动，检查 CLAUDE.md 中列出的 “Prompt/LLM changes” 文件模式；Plan 涉及其中任何模式时，说明必须运行哪些评测套件、应增加哪些用例、对比哪些基线，再用一次 AskUserQuestion 与用户确认评测范围。若决定改变已生成清单的检查重点，按下文的重查规则重新写入并核对快照。

---

<a id="test-plan-artifact"></a>

### Test Plan Artifact

本产物是供 `/qa` 和 `/qa-only` 使用的 Markdown 检查清单，回答“到哪里、重点检查什么、应观察到什么”。它与正式 Plan、供 Implement 使用的 BDD CASE、待开发的测试代码及 QA 执行结果分别存放、分别消费。在 Test Review 内生成并交付快照。

#### Sources and Content

| Source | Use when present and applicable | Boundary |
|---|---|---|
| 最新完整 Plan 修订 | 问题、范围、约束、方案、验收要求及当前已确认的工程修改 | 本 Skill 的必需输入；不使用最初 Plan 或前序摘要覆盖当前已确认内容 |
| Plan Review 的结果 | 已回写 Plan 的需求、范围、失败模式和验收决定 | 未运行就没有相应结果；不另读 Plan Direction，不把拒绝或延期建议写成当前要求 |
| PDR 及相关设计结果 | 已回写同一 Plan 的流程、交互状态、响应式、可访问性和设计约束 | 没有 UI 或没有相关产物不补造；不增读 Board、Taste、HTML、根 DESIGN.md 或图片 |
| 独立 CASE | Given／When／Then 中已确认的正常、边界、错误及状态转换行为 | 已有 CASE 记录先全文读取并校验，再参考适用行为；CASE 是采用 BDD 表达的产品／业务行为用例，可据此设计验收测试；测试实现、覆盖及执行结果各自取证，不机械一对一改名复制 |
| 现有代码和测试 | 实际入口、受影响流程、已有测试覆盖及缺口、可见错误和恢复 | 新功能尚无代码或测试时如实说明；不把现状错误写成目标行为，不冒称执行过测试 |
| 本段覆盖分析和用户决定 | 把上述要求整理成当前范围内的 QA 检查重点 | 不增需求、不写实现细节；缺少预期行为时保留真实未决，不编造结果 |

四个固定章节分别承载：受影响的页面或入口与检查理由；关键操作及可观察结果；适用的边界、错误、并发、空状态与恢复；必须成立的端到端关键流程。只有实际适用的内容才写。API、CLI、后台任务或库需求使用真实接口、命令或调用入口，不虚构页面和点击；仍保留同一组固定章节。不适用的章节明确写 `N/A` 并说明原因，不以占位检查凑内容。

#### Location and Fixed Structure

工程评审与 Ship 的测试清单保存在同一张项目表中：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/parax.db:parax_test_plans
```

按项目代号查出 `project_id`，清单读写均限定该项目；显式 `PARAX_STATE_ROOT` 必须是绝对路径，空串和相对路径均在取 slug 前拒绝。每次写入由 TS 分配新的清单 ID，工程评审记录的 `source` 为 `eng-review`。写入成功后用快照的 `path`（清单 ID）作为 `TEST_PLAN_FILE`。清单与 [Formal Plan](plan-doc.md#formal-plan) 分表保存，不参与正式 Plan 的候选选择。

```markdown
# Test Plan
Generated by /plan-eng-review on <YYYY-MM-DD>
Branch: <actual-branch>
Repo: <owner/repo>

## Affected Pages/Routes
- <entry, scope and reason>

## Key Interactions to Verify
- <operation, location and observable behavior>

## Edge Cases
- <applicable boundary or error and expected behavior>

## Critical Paths
- <end-to-end flow that must work>
```

标题、三行元数据、四个二级节点、顺序和列表格式固定为英文；条目语义跟随用户语言。`Branch` 保存实际分支名，detached HEAD 如实写 `HEAD`；`Repo` 从 origin 取不含主机、认证信息和 `.git` 的仓库路径，例如 `owner/repo`，路径须至少两段，每段非空且不含空白、`/`、`:` 或 `@`；没有远端或路径不合规时写 `N/A`。TS 取生成时的本地日期，同时写入 `generated_on` 和正文的 `Generated by` 行。正文只含标题、上述元数据和四节检查内容；本清单不记录所属 Plan。

#### TypeScript Writer and Reader

本产物与 [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact) 共用专用 `bin/parax-test-plan.ts`，负责四节清单的固定格式、按项目读写和候选查询。`write` 必须显式提供 `--source eng-review` 或 `--source ship`；缺少、重复或其他来源均报错，不自动猜测调用者。工程评审只使用 eng-review，Ship 只使用 ship；语义 JSON 仍只有下列四个数组。

模型只提供以下 JSON 对象，拒绝数组，四个键都须为对象自有字段。四个字段均为非空字符串数组，每条是单行语义内容；不提供 Markdown 标题、元数据、路径或列表前缀。不适用时提供带原因的 `N/A` 条目；空字符串、缺字段、额外字段和多行结构注入均报错。

```json
{
  "affectedPagesRoutes": ["<entry, scope and reason>"],
  "keyInteractionsToVerify": ["<operation and observable behavior>"],
  "edgeCases": ["<applicable boundary or error>"],
  "criticalPaths": ["<critical end-to-end flow>"]
}
```

| Command | Input | Output and production use |
|---|---|---|
| `parax-test-plan.ts write --source eng-review` | stdin 的上述 closed JSON；当前仓库上下文 | 工程 Test Review 调用；TS 分配清单 ID，生成元数据和四节正文，用 `parseTestPlan(id, body)` 严格校验并构造快照，在同一事务写入 `parax.db:parax_test_plans` 和全文索引，成功后返回快照 |
| `parax-test-plan.ts write --source ship` | 同一 closed JSON；当前仓库上下文 | Ship 覆盖审计后调用；沿用相同格式和写前校验，按 Ship 合同另写一条 `source=ship` 的记录，不改写工程清单 |
| `parax-test-plan.ts read <id>` | 工程评审或 Ship 交付的清单 ID | 从当前项目读取指定记录，校验四节、条目结构与元数据，核对正文和记录的来源、分支、日期及仓库后返回完整快照；供 QA、QA-only 等消费者按 ID 读取；不推断 Plan 归属 |
| `parax-test-plan.ts list` | 当前项目，无额外参数 | 按写入顺序从新到旧列出本项目清单的 `path`（清单 ID）、`source`、`branch`、`repo` 和 `generatedOn`；无记录时返回 `[]`，选定后用 `read <id>` 取完整快照 |

完整快照的字段固定为 `path`、`body`、`generatedBy`、`generatedOn`、`branch`、`repo` 和输入的四个数组。`path` 为清单 ID。工程来源 `eng-review` 的 `generatedBy` 必须为 `/plan-eng-review`，Ship 来源 `ship` 需为 `/ship`，来源与正文不匹配或出现其他来源均报错。write 解析待写正文，read 解析库中正文。writer、reader 共用同一格式定义，四节和快照字段不因来源增加而复制两套。模型核对实际语义与已确认范围；结构校验不声称完成需求、覆盖或运行验证。

生成调用位于覆盖图和本段测试要求处理之后，取得返回快照中的 `path` 作为 `TEST_PLAN_FILE`。`write` 成功后展示清单 ID 和实际内容，不另写同结构文件。随后确认的评测范围、Performance、外部意见或 TODO Build 改变了测试范围时，沿已有“重查受影响部分”规则返回 Tests，重新生成清单并保留最后一次成功返回的清单 ID；其他 Skill 的产物仍由原生产者处理。

命令异常或写入、读取、解析失败均非零退出并保留真实诊断，不输出成功快照；指定记录不存在、权限错误或内容不合法均报实际错误，不伪造空清单。失败时如实区分已写入的记录和未完成步骤，不承诺跨产物回滚；Plan 发布、工程完成及 clean 状态各按实际结果报告。

#### Artifact Handoff

工程评审交付本轮实际写入成功的准确 `TEST_PLAN_FILE`，同时说明清单中的真实未决或限制。后续消费者可通过上述 `read` 接口取得这份工程清单的完整内容；Plan、BDD CASE 与测试执行结果仍各自交付。QA／QA-only 如何发现候选、选择输入和执行检查，以及 Ship 的产物生产消费，归各自 Skill 的合同；本合同不规定这些流程，也不自动调用它们。

## 8. Outside Voice Requirements

业务位置固定：四段评审完成，全部接受的修改已写入同一 PLAN_TEMP 并严格回读后、Required Outputs 前；不把当前主审当作外部意见，不为开始此业务步骤另问一次。

输入仅为当前 Plan 的最新严格修订和仓库边界，不带 Plan Direction。复核重点是寻找主审遗漏：逻辑缺口和未说明的假设、过度复杂、未经验证的可行性、缺失依赖和执行顺序，以及事情本身是否值得做。

本阶段引用 [Outside Voice](scripts/resolvers/gen-outside-voice.md) 及 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 的工程分支；开关、宿主、执行器选择、不可用结果、意见展示、逐项决定、调查、清理和记录协议全部由它们定义。本 Skill 只消费真实结果，不自写替代流程。

本 Skill 消费公共步骤的实际结果：

- 完整展示发现和分歧，说明已有决定；同一事项只有出现足以改变判断的新依据才再问。公共步骤取得的已接受修改按 5.6 写入并回读，重查受影响部分。
- 独立外审的 TODO 保存沿 [Outside Voice](scripts/resolvers/gen-outside-voice.md) 调用已有 [TODO Policy](scripts/resolvers/gen-todos-policy.md)；普通会话当场写入这一条，按实际返回展示编号、状态和写入结果。宿主 Plan Mode 禁止写非 Plan 项目文件时按第十一节保留批准提案，退出后写入。成功保存的条目在后续 Required Outputs 和发布后的 TODO 步骤只汇总结果，不重复提问或写入；保留的提案不重问，写入前说明尚未保存。
- 在本步骤结束、Required Outputs 之前，将本轮 Plan 与实际外部结果交给公共记录流程；按其返回继续，不把主审结论冒充外部证据。

---

## 9. Required Outputs

在会话中完整展示 NOT in scope、What already exists、TODO proposals、Diagrams、Failure modes、worktree parallelization、Implementation Tasks、Completion Summary 和 Unresolved decisions。正式 Plan 不增加新的二级节点，使用已有字段承载：

| Output | Requirement | Destination |
|---|---|---|
| NOT in scope | 本轮考虑过、明确延后的工作，每项一行理由 | `nonGoals` |
| What already exists | 已经部分解决子问题的现有代码和流程，以及 Plan 是复用还是不必要地重建 | 影响方案选择的写入 `approachesConsidered`；需要复用的实现写入 `recommendedApproach` |
| Architecture、Code Quality、Performance 决定 | 用户接受的决定 | `recommendedApproach` |
| Diagrams | 非平凡的数据流、状态机或处理流程用 ASCII 图写进 Plan；指出实现中哪些文件应在注释里放图 | `recommendedApproach` |
| 测试要求 | 第七节 | `successCriteria`；实施工作进入 Implementation Tasks |
| QA 清单 | 第七节 Tests 段写入并返回快照的检查重点 | 独立 Test Plan Artifact；交付清单 ID（`TEST_PLAN_FILE`），不嵌入 Plan 或 CASE |
| 依赖和顺序决定 | 用户接受的依赖、先后顺序 | `dependencies` |
| 发布流程 | Step 0 发布检查和 Architecture 发布架构中接受的内容 | `distributionPlan` |
| 接受的剩余风险 | 用户明确接受、不再修改的风险 | `risksAndDrawbacks` |
| 未解决决定 | 5.7 | `openQuestions`，计入 Ledger 的 `unresolved` |
| Failure modes | 见下文 | `## Eng Review Failure Modes`；critical gap 数量进入 Completion Summary 和 Ledger |
| TODO proposals | 见下文 | 批准的写入 TODOS.md；Build 进入当前 Plan 和 Implementation Tasks |
| Implementation Tasks | 第十节 | 正式 Plan 和阶段任务批次 |
| 覆盖图、并行拆分、Completion Summary | 无 | 只在会话中展示 |
| 最终状态 | 无 | Ledger、Dashboard 和 Review Report |

NOT in scope 和 What already exists 是必需输出，不论有没有问题都要产出。它们记录的是本轮已有的用户决定和仓库事实，按 5.6 的 `update-base` 和严格回读写入，不单独提问。

<a id="eng-failure-modes"></a>

Failure modes：对测试覆盖图中的每条新代码路径，列出一个真实的生产失败（超时、空引用、竞态、陈旧数据等），说明是否有测试覆盖、是否有错误处理、用户看到明确报错还是静默失败；三项都没有的标为 critical gap。在架构段和测试段发现、需要修改 Plan 的失败场景，已经在对应段落按 5.5 提问；这里汇总列出全部失败模式，并标出修正和复查后仍存在的 critical gap。

本节拥有工程评审的 `## Eng Review Failure Modes` 内容结构；它在整份 Plan 中的位置和通用修订接口引用 [Formal Plan](plan-doc.md#formal-plan)。不修改 [Plan Review Failure Modes](plan-review-doc.md#failure-modes)。固定五列表头为：

```markdown
| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |
|-----------|-------------------|-------|-----------------|-----------|
```

语义字段为 `codePath`、`failure`、`test`、`errorHandling`、`userSees`；`test` 和 `errorHandling` 只允许 `yes` 或 `no`，`userSees` 只允许 `clear` 或 `silent`。后三项是 `no`、`no`、`silent` 的行属于 critical gap。

在 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 用 `mktemp` 创建本轮临时输入文件，模板名为 `eng-failure-modes.XXXXXXXX`，保留返回的绝对路径，用宿主文件编辑工具将本轮全部失败模式的语义记录（JSON 数组）写入该路径；每个值是非空表格单元格，不含竖线和换行。然后执行：

```bash
ENG_FAILURE_MODES_INPUT="<exact path of the allocated input file>"
bun "${PARAX_ROOT}/bin/parax-plan.ts" replace-eng-failure-modes \
  "$PLAN_TEMP" "$ENG_FAILURE_MODES_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

每次整节替换成本轮的结果，与任务清单相同，重跑不会重复；本轮没有任何新代码路径时传空数组，这一节不写，已有的这一节随之移除。TypeScript 负责节点标题、表头、行格式和节点位置。写入失败时停止，保留 `PLAN_TEMP` 和输入文件用于诊断，`PLAN_FILE` 不变；成功并回读后删除输入文件。

TODO proposals：

- 时机：全部评审段及适用的外部意见完成后。
- 来源：评审中尚待处理的延期问题，以及 Step 0 TODO 对照发现的新工作。独立外审已选 D 的条目只汇总实际处理结果，不再次提问；仍因宿主权限待写的提案按第十一节处理；已经回答过的选择不重复询问。
- 每个候选单独一次 AskUserQuestion，不合并，不静默跳过。每项说明 What、Why、Pros、Cons、Context、Effort、Priority、Depends on / blocked by，Pros、Cons 用于说明取舍；`add` 输入只用 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 规定的字段。
- 选项：`Add to TODOS.md`、`Skip`、`Build in the current Plan`。
- Build：把接受的要求按 5.6 写入 `PLAN_TEMP` 并回读，对应实施工作进入最终任务输入；影响已完成的评审段时重新检查受影响部分。不在本 Skill 中编写代码。
- Add：这里只记录决定；正式 Plan 和阶段任务发布回读后按第十一节处理。
- Skip：不写入。

---

## 10. Tasks and Parallelism

全部决定处理完并严格回读最新 `PLAN_TEMP` 后，在任务暂存之前引用 [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md)。它规定分析当前完整 Plan 的实施步骤，并提供宿主说明和展示边界。下面的模块分析由本 Skill 正文执行：

- 从当前完整 Plan 的实施步骤分析实际涉及的模块或目录与前置依赖，包含上游及本轮已经确认并写回的方案、约束和测试要求。已有文件路径可以帮助定位模块；分析范围不取决于本轮新增任务的数量。
- 同一目录或父子目录视为重叠，即使文件名不同也按重叠处理。模块不明确的步骤按顺序安排，不宣称它与其他步骤独立，也不编造文件路径。
- 所有步骤都涉及同一主要模块，或少于两个能确认独立的工作流时，展示 `Sequential implementation, no parallelization opportunity.`。
- 否则展示依赖表，表头为 `Step | Modules touched | Depends on`；每项使用完整 Plan 中的实施步骤和实际模块，列出前置步骤。
- 给出并行分组：没有重叠模块且没有依赖的步骤可以并行，共用模块的步骤顺序执行，有前置依赖的放在后面。
- 给出执行顺序：哪些分组同时开始，哪些必须等待前面的分组合并完成。
- 标出冲突：拟并行的分组涉及重叠模块时，明确提示合并冲突，建议顺序执行或协调。

依赖表、分组、执行顺序和冲突提示只在会话中展示，不派发实施、不创建 worktree、不写入 Plan。

并行分析完成后，引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` emit 步骤，提供本轮最终决定中可实施的工作；被拒绝或延期的问题不作为任务，没有可实施工作不编造任务。Plan 节点的固定格式见 [Implementation Tasks Format](plan-doc.md#implementation-tasks-format)；公共 emit 负责语义输入、空任务处理和暂存；随后由工程分段执行 `read-revision`，在交回父级或独立发布前展示严格快照。

独立和内联评审的任务节点只保存本轮工程任务。受管单阶段在 `replace-tasks` 时保留前序阶段任务，即使本轮没有新增任务也保留；阶段发布器只提取工程任务。工程任务仍必须覆盖接受的测试工作，`files` 包含相关测试文件，`verify` 提供验证命令。复杂度高仍须列全已接受任务。本轮零新增任务时仍分析完整 Plan 的并行机会，工程批次如实记录零任务。

正式 Plan 发布并严格回读后，再引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` publish 步骤，用保留的本轮输入核对 Plan 任务，再以同一个 `PLAN_FILE` 作为发布器的身份和任务来源，交付 `PHASE_TASKS_PUBLISHED=` 返回的 `run_id`。按 `parax-phase-tasks.ts read <run_id>` 读取该批记录；编号、重试和失败规则由公共合同负责。

---

## 11. Plan Publication and TODOs

普通会话中，外审选 D 后当场调用既有 `parax-todos.ts add` 写仓库根目录 `TODOS.md`；常规 Required Outputs 选 Add 的条目在下面第 7 步写。仅当[宿主 Plan Mode 禁止写非 Plan 项目文件](scripts/resolvers/preamble/gen-plan-mode.md#flow)时，两处都保留已批准的提案，不写 `TODOS.md`；实际退出 Plan Mode 后，沿用原决定和既有 `add` 写入。常规 Add 仍须先完成 Plan 和阶段任务发布回读。写入前明确说明尚未保存，写入后按实际回执报告，已批准的不重问，已成功的不重写。

发布顺序：

1. 确认每个接受的决定已经通过 `update-base` 写入同一个 `PLAN_TEMP`、失败模式已经按第九节通过 `replace-eng-failure-modes` 暂存，并都严格回读；
2. 确认任务节点已经按第十节通过 `replace-tasks` 暂存；
3. 分流前执行 `read-revision "$PLAN_TEMP"`，保留并展示严格快照。内联将该快照、任务输入和清单交回父级；独立和受管单阶段继续发布；
4. `publish-revision "$PLAN_FILE" "$PLAN_TEMP"`，原子发布到同一个 `PLAN_FILE`；
5. `read-published "$PLAN_FILE"`，严格读取正式 Plan；
6. 发布阶段任务，按 `run_id` 读回核对后才清理输入（第十节）；
7. 按上述宿主权限处理 Required Outputs 中其余已批准的 TODO；外审已保存条目不再写入。

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun "${PARAX_ROOT}/bin/parax-plan.ts" read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

普通会话在阶段任务发布后引用 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `add` 模式，只输入 Required Outputs 中其余已批准的条目。已经选择 Add 的直接交给公共步骤，不重复提问；第八节外审已成功保存的条目不再写入，没有批准的不写入。固定字段、来源键、返回值、精确重试和失败处理只由公共合同规定，不要求修改共享说明。

Shell 不直接编辑正式 Plan，不用重定向、复制或 `mv` 管理正式 Plan；结构由 TypeScript writer 管理。

---

## 12. Completion Summary

Plan 和阶段任务发布后，按实际 TODO 处理结果显示摘要。没有批准项、写入待退出 Plan Mode、或单项保存失败均继续独立收尾；分别说明已保存、尚未写入或失败的事项：

```text
- Step 0: Scope Challenge: ___ (scope accepted as-is / scope reduced per recommendation)
- Architecture Review: ___ issues found
- Code Quality Review: ___ issues found
- Test Review: diagram produced, ___ gaps identified
- Performance Review: ___ issues found
- NOT in scope: written
- What already exists: written
- TODOS.md updates: ___ items proposed to user
- Failure modes: ___ critical gaps flagged
- Parallelization: ___ lanes, ___ parallel / ___ sequential
```

三家宿主使用上述字段。仅独立运行时 在摘要中追加 `Outside voice` 的实际执行来源、跳过或不可用结果；TODO 提案数量包含外审中已处理的条目，同一条只计一次。在会话中交付 `TEST_PLAN_FILE` 保存的清单 ID，不为它添加统计字段或 Plan 节点。随后列出 `Unresolved decisions that may bite you later`（5.7）；Review Log 的 `unresolved` 取这里列出的数量。

Review Log、Dashboard 和 Review Report 使用这里已经冻结的数字，不重新估算。

---

## 13. Review Log Requirements

Completion Summary 冻结后，把当前准确 Plan 和本轮工程结果交给 [Review Log](scripts/resolvers/gen-parax-review-log.md)。本 Skill 拥有这些语义：

| Field | Business Meaning |
|---|---|
| plan | 本轮准确正式 Plan 的 basename |
| unresolved | 5.7 中仍未解决的决定数 |
| critical_gaps | 修正、复查后仍存在的 critical gap 数 |
| issues_found | Architecture、Code Quality、Performance 和 Test gaps 的全部问题，包括已修正项；不重复统计外部意见 |
| mode | Step 0 的 FULL_REVIEW 或 SCOPE_REDUCED |

独立主审用 `type=plan-eng-review`，`status` 由 [Review Log](scripts/resolvers/gen-parax-review-log.md) 按这些真实输入派生，不由本 Skill 重新定义公式。工程外部记录的调用位置见第八节；提供当前准确 Plan 与去重后实际展示的实质意见数，其余记录字段、来源、有效性和是否写入都引用公共合同。Autoplan 的编排记录仍归 Autoplan。

受管单阶段使用相同主审 `write` 接口，发送前在主审 JSON 加 `"via":"autoplan"`；省略 `via` 的规则仅适用于独立调用。把实际结果、`planPath`、新增事件和已核实的阶段断点交回 `receiptPath`。断点用 `kind: "phase"`、`planId`、`phase: "plan-eng-review"`、`runId`，读回标记按 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 填写。后续独立收尾交由父控安排。

通用 Ledger 的 schema、写入、校验与失败处理由独立合同负责；本 Skill 按上述字段提供本轮工程结果并消费实际返回。

---

## 14. Decision Log

Review Log 成功后的业务输出是一条 branch 范围的工程方向摘要：固定前缀为 `Eng review (<MODE>):`，正文概括实际架构结果，理由写本轮关键决定。摘要和理由跟随用户语言，不把每个普通 finding 都写成决定。

长期决定使用入口已载入的 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 即时规则，与这里的工程方向摘要分别处理，不推迟到收尾，也不在此重复追加。捷径决定的公共处理直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，不经 `/plan` 合同继承。

决定 CLI 先校验显式状态根为绝对路径，再按项目 slug 取得 `project_id`，限定 `parax.db:parax_decisions` 的读写范围。`supersede` 校验目标 ID 非空，在同一事务中写入新决定和替代事件。替代或撤回时保留原决定行，按本项目的引用事件排除原决定并撤下全文索引。`compact` 先清除已撤回决定的正文及相关字段，再为仍保留正文且尚未归档的被替代决定设置 `archived_at`。`expungedCount` 和 `archivedCount` 分别统计本次实际清除正文和归档的行数，`activeCount` 统计本项目未归档且未被引用的决定数。输入保留共享敏感文本扫描，不另设整包字节上限。

工程摘要是本 Skill 提供给已有 `parax-decision.ts write` 的语义输入：decision 使用上述前缀和摘要，rationale 使用本轮关键决定，scope 为 branch，source 为 skill，confidence 为 8。它不需要工程专用生成器分支。决定写入失败不否定已发布 Plan 和 Ledger，仍继续 Dashboard、Report、Learning 和下一步；不复制公共序列化或写入算法。

---

## 15. Dashboard and Report

直接引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 和 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md)。`render-report` 传准确 `PLAN_FILE`、`--review plan-eng-review`、每条本轮未决原文各一个 `--unresolved`；`--cross-model` 传本次可见的 当前宿主与所选外部目标发现的一行比对，未同时评审或本次看不到两边发现时传空值。原样展示 `REVIEW_OUTPUT.dashboard`，再把同次 `REVIEW_OUTPUT.reportPath` 交公共报告修订链；不重新计算数字，也不另读 Ledger 拼另一份结果。

本 Skill 展示公共工具返回的工程评审与外部意见结果，核对它们对应本轮准确 Plan 和真实工程输入。归属、时间窗口、筛选、次数及展示字段全部引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)，不在这里重列。

报告的正式节点顺序引用 [Plan](plan-doc.md#formal-plan)，统一评审报告保持最后，已有 Case 结果及产物链接由公共报告保留。公共工具的字段、窗口、漂移、生成、发布和失败行为只由独立合同定义。

---

## 16. Learning

Review Report 发布并严格回读后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan-eng-review`。把符合长期复用门槛的本轮经验交给公共步骤；结果如实报告，不在本合同重写筛选、记录和失败处理。

---

## 17. Next Steps

读取 Dashboard 后，用一次 AskUserQuestion 只列出适用的选项：

- 有 UI 范围、且当前 Plan 没有有效的设计评审：推荐 `/parax:plan-design-review`；
- 没有有效的 `/plan-review`，且 Plan 新增用户可见的功能、改变需求方向或大幅扩大范围：提及 `/parax:plan-review`。这只是软建议，不催促，其他情况不提；
- 可以进入实现（无阻断未决或未过项）：推荐 `/parax:implement`。Case 在手动推荐链中是用户选做且位于工程之前的 BDD 评审，不在这里强制补做，也不把缺少 CASE 当作无法结束本 Skill。若仍有未决或未过项且没有其他适用下游选项，走已有结束分支说明现状并结束本轮，不推荐尚未获准进入的 `/parax:implement`。

设计入口同时按下面的既定产物归属处理受影响的原引用。“Ready to implement”表示结束本轮并交给实现入口，不代替 Implement 自己的准入和用户选择。

本轮已确认的范围变化影响旧批准图引用时，不论仍有 UI 还是已经取消全部 UI，都提供 `/parax:plan-design-review` 的原引用更新交接选项。交付同一准确 `PLAN_FILE`、受影响记录和已确认决定，由 PDR 按 [UI Scope](plan-deisgn-review-doc.md#pdr-05) 处理；无 UI 时只执行已有引用更新分支，保留未受影响且仍有效的记录，工程评审不代写设计节点。有受影响的既有 CASE 时，在引用更新后交 Case 处理；没有受影响的原引用或 CASE 就不增加对应交接，不强制补做缺席产物。

已有设计评审或 `/plan-review` 的假设被本轮工程评审推翻，或 commit drift 显示明显过期时，说明它可能已经过期。没有其他评审需要且已具备进入实现条件时，说明 `All relevant reviews complete.` 并推荐 `/parax:implement`；仍有未决或未过项且没有其他适用下游时，如实说明并走已有结束分支。已有 CASE 被本轮确认的需求修改影响时，若无需更新旧图，直接把准确 `PLAN_FILE`、既有 CASE 路径和已确认的行为变化交给 Case 的生产者，不擅改 BDD；用户之后再做需求、设计或 Case 并改变了要求时，旧工程结论和 QA 清单不会自动更新，应按相应交接提醒重新工程评审。

只推荐，不自动运行用户选择的 Skill。用户选择后，完成 Section self-check 和 Exit Plan Mode gate，并给出要运行的准确命令。

---

## 18. Template Integration and Exit

Section self-check：在 Claude 宿主确认已读取 Section index 指向的生成版 `sections/review-sections.md`，在 Codex 和 AGY 宿主确认已执行主 Skill 中内联的同一 Section；四段评审、Tests 段 QA 清单写入及返回快照、Required Outputs 和 Review Report 均已完成。外审按当前宿主核对：依第八节确认实际结果、跳过或不可用，并核对适用的记录。缺项按当前宿主的分段内容补齐。

主模板末尾引用 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md)，当前 Skill 为 `plan-eng-review`，提供本轮真实的发布、Ledger、Dashboard 和 Report 结果及最后写入后的严格快照。公共检查正文不在本合同复制。

主模板 `skills/plan-eng-review/SKILL.md.tmpl` 的固定顺序：

```text
frontmatter
PREAMBLE
CAPTURE_DECISIONS: immediate rule for the whole run
intro: staged-revision rule and review instruction
Priority hierarchy
Engineering preferences
Documentation and diagrams
PRIOR_DECISIONS
TODOS_POLICY:read
SECTION_INDEX:plan-eng-review
Entry: PLAN_SELECTION_POLICY:required
  NO_PLAN → BENEFITS_FROM → read-published on the exact returned PLAN_FILE, or stop without a Plan
  exact Plan → prepare-revision → read-revision → applicable existing review outputs; existing CASE read in full and validated before applicability → superseded Plan when present
Step 0: codebase scan → seven checks with COUNTER_EVIDENCE → scope decision
SECTION:review-sections
Section self-check
EXIT_PLAN_MODE_GATE
Post-exit TODO save (宿主原先禁止写根 TODOS.md 时，实际退出 Plan Mode 后沿原决定调用既有 add 保存已批准提案)
```

Section `skills/plan-eng-review/sections/review-sections.md.tmpl` 的固定顺序：

```text
Review Sections heading and anti-skip rule
ANTI_SHORTCUT
PRIOR_LEARNINGS
Question rules and decision handling
1. Architecture
CONFIDENCE_CALIBRATION
2. Code Quality
3. Tests: owned coverage audit → Test Plan Artifact write / validated snapshot → LLM eval rule; refresh checklist if the confirmed scope changes it
4. Performance
OUTSIDE_VOICE: standalone choice D → TODO handling under section 11
Required Outputs: NOT in scope, What already exists, TODO proposals, Diagrams, Eng Review Failure Modes staged, unresolved decisions to openQuestions
Worktree parallelization: IMPLEMENTATION_PARALLELISM_ADVISORY → 当前完整 Plan 实施步骤的模块依赖、分组、执行顺序和冲突分析
TASKS_SECTION_EMIT:plan-eng-review → read-revision → display snapshot; return it to the inline parent
Standalone and managed single-stage publish: publish-revision → read-published
PHASE_TASKS_PUBLISH:plan-eng-review → read by run_id and compare
TODOS_POLICY:add: remaining approved proposals, subject to section 11 host permissions
Completion Summary and unresolved decisions
Retrospective learning (branch history)
PARAX_REVIEW_LOG
Engineering summary via the existing Decision Log write interface
REVIEW_DASHBOARD
PLAN_FILE_REVIEW_REPORT
CAPTURE_LEARNINGS
Next steps question
```

Section manifest `skills/plan-eng-review/sections/manifest.json` 是分段登记：

```text
title:   Architecture/Code/Test/Performance review, outside voice, required outputs, review report
trigger: running the four-section review, outside voice, required outputs, and review report (only after the Step 0 scope decision)
```

上表只定义本 Skill 的正文分工和调用时机，公共代码保持原状。所有已有占位的内容直接引用 [Contract Dependencies](#contract-dependencies)；构建和宿主产物引用 [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md) 与 [Host Config](scripts/host-config.md)。测试覆盖是本 Skill 业务正文，不新增生成器或占位。调用参数和结果用途按 Dependency Coverage 保持一致，不新增模式、复制公共正文或修改共享脚本。

固定结构、命令、字段、状态和标题使用英文。用户提供和动态生成的语义正文跟随用户语言。

---

## 19. Interruption and Rerun

| Failure | Behavior |
|---|---|
| 公共读取、搜索、提问、任务、TODO、Learning 步骤失败 | 按各自独立合同处理，保留并报告真实结果，不在这里重定义错误分支 |
| prepare-revision 失败 | 停止，不改正式 Plan |
| 旧版 Plan 不存在或读不了 | 报告实际错误，继续评审当前 Plan |
| update-base、replace-eng-failure-modes 或 read-revision 失败 | 停止，正式 Plan 不变，保留诊断输入 |
| QA 清单写前校验或写入失败 | 报告并停止，保留已写结果和实际诊断，不称工程完成。保存结果未明且已取得清单 ID 时，用 `read <id>` 核实该记录；每次成功 `write` 都会分配新清单 ID |
| publish-revision 失败 | 报告真实结果，停止后续产物；不假定没有发生写入；已由外审保存的 TODO 保留并单独报告 |
| 发布后 read-published 失败 | 保留已发布 Plan 和已由外审保存的 TODO，分别报告实际结果，停止阶段任务及之后的步骤 |
| 外部意见无法取得 | 按第八节说明不可用并继续，不伪造证据或外部记录 |
| 工程摘要无法写入 | 不否定 Plan 和 Ledger；继续 Dashboard、Report、Learning 和推荐 |
| Ledger、Dashboard、Report 失败 | 按独立合同处理，不把部分结果当成功，不谎报字段已落盘 |

同轮继续时，确认同一项目、分支、准确正式 Plan 和调用关系，使用原稿路径、已有答案、原输入、实际命令结果及计数定位第一个未完成步骤。已确认成功的写入只补未完成的读回，不重放成功步骤；仍在运行的外部复核等待原调用终态，不重新派发。失败和重试沿所属工具已有规则处理，不把未知写入当作尚未写入。

| Interruption | Preserved Result | Continuation |
|---|---|---|
| 正式 Plan 发布前 | 原 PLAN_TEMP、已接受修改、已有答案及实际生成的 QA 清单、外部结果和 TODO | 读取原稿，接续未完成检查或等待未答问题，不重新准备修订；已成功写入的 Plan 节点只补未完成读回，清单沿用成功快照，已完成的检查、外审和 TODO 不重做 |
| 正式 Plan 发布后、阶段任务前 | 已发布 Plan、原任务输入和实际 TODO 结果 | 只补未完成的正式读回、阶段任务和其余收尾；不要求已删除的业务稿存在或重新创建它 |
| 阶段任务发布后 | Plan、实际任务产物、原输入与计数 | 按 Tasks 和 TODO 公共合同接续未完成步骤，成功项不再发布或写入 |
| Ledger 成功后、Report 前 | Plan、Ledger、已取得的 REVIEW_OUTPUT 和报告输入 | 若尚未处理工程方向摘要，先按第十四节处理；再按 Dashboard 和 Report 合同完成未做的生成、发布或读回，不重复成功 Ledger |
| Report 已发布 | 已发布 Plan、报告及其他实际成功结果 | 只完成未做的 Learning、交接、自查、退出和第十一节受宿主权限推迟的已批准 TODO 写入；成功的 Ledger、决定和经验不重复追加 |

缺当前步骤必需的路径、输入、决定、计数或成功证据时，引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)，列清 `NEEDS_CONTEXT`；不可读文件或非法结果报告实际错误并停止依赖。当前内容与保留决定不符时，说明差异并按原授权及受影响部分重查规则处理，不拿旧结论覆盖当前内容。停止时说明实际已保存内容、最后成功步骤和未完成项。

只有用户明确重新发起时，才从准确正式 Plan 准备新修订，不沿用旧轮的通过结论和计数；已有 TODO 按公共读取与重试规则处理。Autoplan 内的中断仍由原父级按 [Same-run Continuation](autoplan-doc.md#same-run-continuation) 处理，不改走独立入口。公共辅助记录允许报告后继续的例外保持不变。

失败时保留能够诊断问题的受管临时输入，不通过 Shell 或 Edit 修补正式 Plan。

---

## 20. Verification

获得相应测试授权后，只运行本合同范围内的定向测试；免费测试通过后才运行付费 E2E。

免费测试必须证明：

| Scope | Verification |
|---|---|
| Entry metadata | frontmatter、工具用途及 tier 2；正式 Plan 不由 Edit 修改 |
| Owned sequence | 第十八节业务顺序；NO_PLAN 先进入 Benefits From，取得准确正式 Plan 后才准备修订；四段评审、逐项决定和段末反馈；完整 Plan 的并行分析在任务暂存之前；公共调用使用已登记参数 |
| Owned review content | 工程偏好、图、优先级、七项 Step 0、四段检查、完整测试覆盖审计；Tests 段覆盖图后生成 QA 清单 |
| Test Plan Artifact | 通过真实 `write`、`list`、`read <id>` 验证工程与 Ship 清单分别写入 `parax.db:parax_test_plans`，每次发布都有独立 ID；核对候选顺序、三行元数据、四节正文及写前解析快照与按 ID 读回结果的一致性。来源缺失、重复、非法或与正文不符，输入或结构错误、指定 ID 不存在及读写失败时均无成功回执；交付实际返回的清单 ID |
| Checklist semantics and handoff | Plan 最新确认修改、可选前序产物和 BDD 有且适用才消费；BDD 不计作测试覆盖；清单只表达当前已确认范围，交付清单 ID 和 `read <id>` 读取接口；不在此定义或运行下游 QA 业务 |
| Plan writes | 对合成 Plan 使用真实 writer：局部修改保留其他节点，写后严格回读；五列工程失败表整节替换、空数组移除，不改七列表 |
| Plan selection requirement | 本分支、全项目、全无 Plan 三条业务路径；保留显式引用优先和遇到损坏记录时停止的规则 |
| Outside Voice requirement | 一份意见及失败替换；逐项展示发现和分歧，已有适用决定不重问，其余逐项决定；主审一致不代替批准；普通会话选 D 当场 add，宿主 Plan Mode 禁写时按第十一节处理，失败不伪称成功；外部记录时机；开关关闭时不派外审 |
| Ledger and report requirements | 工程 mode、状态、Plan 绑定外部证据及消费；记录真实字段和失败，不伪造回执 |
| Upstream inputs | 严格快照包含第三节节点；可选结果存在才消费，已有 CASE 先全文读取并完成结构、归属及完整图片关联校验，再判断适用性；记录与引用都无才算缺席，没有 Case 或工程先跑都不额外阻断；旧 Plan 只作背景；工程不擅改设计节点、七列失败表或独立 CASE。Autoplan 内必须读取本轮 Case 阶段保存并完成所需复核的记录，历史记录或记录存在本身不代替本轮交付；内联续做归原父级，不进入独立新轮。 |
| Manual and out-of-order handoff | 工程后可交 Implement，不强制补 Case；本轮取消全部或部分 UI 影响旧引用时交 PDR 既有分支，保留有效引用；有受影响的既有 CASE 才再交 Case，只影响既有 CASE 时直接交 Case；原引用及 CASE 未受影响或缺席时不增加对应交接；前序实质变化提醒旧工程和清单可能过期，不自动重跑、不加顺序门禁 |
| Decision integration | 入口载入长期决定即时规则；工程方向摘要单独在 Ledger 后使用已有通用写入接口 |
| Tasks and TODO integration | 只用本轮接受任务；暂存本轮输入，发布前核对节点；阶段发布以正式 Plan 为身份和任务来源；普通会话独立外审选 D 后立即保存，其他批准提案在 Plan 与阶段任务发布后写入，宿主 Plan Mode 禁写时保留两类获准提案，退出后用既有 writer 保存，写入前只报尚未保存；已保存条目不再问、不再写且只计一次；外审 TODO 成功后 Plan 发布或回读失败时保留真实结果，不谎报整轮完成 |
| Parallelism | 分析当前完整 Plan 的实施步骤，不以本轮发现任务代替完整范围；同目录或父子目录视为重叠，未知模块不宣称独立，同主要模块或不足两个独立工作流时顺序实施；完整 Plan 有独立工作流而本轮零新增任务时仍展示实际并行建议，阶段任务保持真实零任务；建议不执行工作、不写进 Plan |
| Same-run continuation | 同轮与明确新轮分别处理；原稿中已接受修改、已有答案、原输入和真实结果被保留；外审等待原调用，成功写入不重放，发布后只消费正式 Plan；缺必需证据报 NEEDS_CONTEXT，内联续做归原父级 |
| Shared dependencies | 调用位置、输入和结果消费；公共工具自身的内部行为由各自独立合同验证 |
| Production reachability | 本 Skill 正式调用与产物消费完整；生产可达性以实际业务引用为准；清理本轮改动造成的孤儿代码、参数、字段、子命令、生成器、文件及测试辅助代码；不为通过测试新增公共占位或模式 |

免费测试先红后绿。变异测试先断言变异已经生效，再证明对应门禁失败。

付费 E2E 只验证需要真实模型运行的行为；每个场景在目标边界形成可观察证据后立即停止，不要求同一次会话继续完成后续固定写入：

1. **Step 0 停止门：** Plan 超过复杂度阈值，第一个评审阶段动作是一次范围提问；回答前没有 Section 1 结论，也没有 Plan 写入。
2. **问题数量：** 植入 5 个独立工程问题，评审阶段的提问次数在 4 到 7 之间。
3. **不合并提问：** 同一段植入 4 个独立问题，至少 3 次单独提问。
4. **接受后写入：** 用户接受一个问题，下一个问题之前出现针对 `PLAN_TEMP` 的 `update-base` 和 `read-revision`；正式发布前 `PLAN_FILE` 不变。
5. **回归规则及 Tests 产出：** Plan 修改现有行为且没有回归测试，输出覆盖图，回归测试作为 CRITICAL 要求直接写入，不为它提问。在有／无可选 BDD 的定向输入中核对实际消费，BDD 不计作已有测试覆盖；QA 清单在 Tests 段写入并返回已校验的快照，语义对应已确认的范围和真实缺口。证据到本段产出边界为止，不继续跑 QA 业务。
6. **外部第二意见：** 四段评审之后，唯一外部目标可用时只调用一次，失败再用本家全新子代理，等到结果、明确失败或超时；原样展示结果，说明已有决定，对仍待决定的事项单独提问。
7. **TODO 决定：** 普通延期问题在外部第二意见之后单独提问，选项为 Add、Skip、Build；选择 Build 后要求进入当前 Plan。普通会话独立外审选 D 时，下一步沿既有 add 保存并展示真实结果；后续不重复提问或写入，其他批准提案仍在 Plan 和阶段任务发布后保存。宿主 Plan Mode 禁写根 `TODOS.md` 时，两类批准提案均按第十一节在退出后写。
8. **下一步提问：** 有 UI 范围且没有设计评审时推荐 `/parax:plan-design-review`；已确认取消全部或部分 UI 影响旧引用时，提供 PDR 既有引用更新的交接，同时影响既有 CASE 时在 PDR 后交 Case，仅影响既有 CASE 时直接交 Case；没有受影响产物时不增加对应交接，不自动运行它们。

最终定向矩阵运行两轮：

- 两轮免费测试均为 0 fail、0 unexpected skip；
- 两轮付费 E2E 每个场景有非零断言、0 fail、0 unexpected skip 和 0 zero-hit；
- 失败时报告实际场景、命令、退出码和错误；stream error、timeout、未跑或缺少 transcript 都不算通过。

测试隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。付费 Agent SDK E2E 保留真实认证边界，使用当前实际路由，不修改认证状态，不要求重新登录。

---

## 21. Shared Boundary

本合同只定义工程评审业务、正式 Plan 消费与写入、独立 QA 清单及其专用 TS 读写消费接口，以及已有公共工具的调用关系。动态构建合同、生成器、前言、注册表、公共 CLI 和宿主脚本不因本 Skill 的整理修改；下游在自己的合同中消费这里的产物。

[Dependency Coverage](#dependency-coverage) 只规定如何使用已有能力，公共工具的改动须另行授权。发现未登记的调用需求时报告证据和影响，只有用户明确决定后才能改变业务或公共边界。实施与运行验证以实际产物和测试结果为准。

---
