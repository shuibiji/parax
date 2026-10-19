# Plan Eng Review Contract

本合同定义 standalone `/parax:plan-eng-review` 的最终生产行为。工程评审评审一份已经发布的正式 Plan，在写代码之前确认这份 Plan 怎么实现：范围是否最小且完整、架构是否成立、代码质量是否合格、测试是否覆盖、性能是否有界、失败路径是否可见，并把用户确认的结果写回同一个 `PLAN_FILE`。

本合同以普通工程需求的可实施性为对象，与只读参考 gstack 的工程评审对应。业务依据见 Upstream Alignment；公共动态构建直接引用独立合同，不照上游重做公共工具。

评审只使用普通、直接的技术语言，只处理当前需求或任务的实现方式，不扩大需求范围。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

ParaX 的规划评审与 gstack 的对应关系固定为：`/plan-review` 对标 `plan-ceo-review`，`/plan-design-review` 对标 `plan-design-review`，`/plan-eng-review` 对标 `plan-eng-review`。本合同引用 gstack 的 CEO 评审时，对应的就是 ParaX 的 `/plan-review`。

对齐范围是产物目录、命名、固定结构和字段、生产消费关系、reader/writer、执行骨架及业务接线时机。散文用自然语言说明含义；同一机制用 TypeScript 严格保证属于实现适配。公共前言与全部生成器单独引用，不纳入本 Skill 的公共改造范围。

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

工具用途：Bash 运行共享 CLI，包括 Codex 运行前检查和 Codex 调用脚本；Read、Glob、Grep 读取 Plan 和仓库证据；Write 写受管语义输入文件和外部意见 prompt；WebSearch 用于 Step 0 的搜索检查；Agent 用于没有 Plan 时内联执行的 `/plan`（`/plan` 的入口工具集合包含 Agent），以及 Codex 不能运行或出错时派发全新的 Claude 外部意见（第八节）；AskUserQuestion 用于全部用户决定。不包含 Edit：正式 Plan 只能经 TypeScript writer 修改。

固定目标：

- 在第一个业务问题前读取项目决定和 TODO，四段评审开始时读取 Learning；
- 选择并严格读取一份正式 Plan，为本轮业务修改创建唯一的暂存修订；报告发布另走公共报告合同的修订链；
- 完成 Step 0 范围检查；复杂度超标时，先请用户决定是否缩小范围；
- 按 Architecture、Code Quality、Tests、Performance 四段逐段评审，一个问题对应一次提问；Tests 段在覆盖图之后生成并严格读回独立 QA 清单；
- 运行外部第二意见；
- 产出 Required Outputs，把接受的结果写入 Plan 的现有字段，把失败模式写入工程评审自己的 `## Eng Review Failure Modes`；
- 发布正式 Plan 和独立阶段任务，写入其余用户批准的 TODO；
- 显示 Completion Summary，写 Review Log 和 Decision Log，生成 Dashboard 和 Review Report，保存符合门槛的 Learning；
- 用提问推荐下一步，完成 Section self-check 和 Exit Plan Mode gate。

职责与交付：

- QA 清单独立保存检查重点；测试要求进入正式 Plan 和本轮 Implementation Tasks，覆盖图在会话中展示。清单内容和实际测试结果分别核对。
- 评审结论使用 Review Log 的 `clean | issues_open`，读写遵守第十三节的严格格式。
- 接受的修改经正式 writer 写入 Plan 已有节点；后续入口按 Contract Relations 消费实际交付。
- 下一步由用户选择；没有 Plan 时经用户同意内联执行 `/plan`，按第三节返回工程评审。

## Invocation Modes

独立调用时按本文选择正式 Plan，已有 CASE 先全文读取并校验，再消费适用内容，完整四节检查后执行单份 Outside Voice，再发布本入口产物。作为 Autoplan 阶段时按 [Autoplan Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 最后执行：完整正文来自共用最新 `PLAN_TEMP`，CASE 来自本轮 Case 阶段已经保存、读回复查并完成应做复核的准确实际文件，不重新发现旧文件；没有该本轮交付就停止依赖它的工程分析，文件存在本身不证明 Case 完成。先 Scope Challenge，再用 Autoplan 双路外部复核，随后完整四节，不重复独立入口末尾的单份复核。Tests 内仍生成并读回本合同定义的工程清单；任务输入和阶段结果交回编排，正式 Plan 发布、主审日志、报告、最终决定及退出不在阶段末重复执行。 内联中断仍由原 Autoplan 按其同轮续做规则定位工程未完成部分，不重建共享稿或改走本 Skill 的独立重跑。

<a id="contract-relations"></a>

## Contract Relations

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan](plan-doc.md#formal-plan) | 正式 Plan 的生产者和结构规范 | 本 Skill 只修订同一 Plan，不改 title、Supersedes、恢复点或独立复核字段 |
| [Plan Review](plan-review-doc.md) | 需求与范围评审 | 读取它写入的七列 Failure Modes 作为背景，不修改；不读取 Plan Direction |
| [Plan Design Review](plan-deisgn-review-doc.md) | 设计评审 | 从 Plan 严格快照消费已存在且适用的设计约束；缺适用评审时只推荐 |
| [Plan Case Review](plan-case-review-doc.md) | 手动可选、Autoplan 包含的产品行为用例评审 | 独立入口对已有 CASE 先全文读取和校验，再参考适用内容；编排内读本轮主审交付的同一实际 CASE。用例供实现和验收使用，不以用例存在证明测试已经实现或覆盖 |
| [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | Plan 设计节点的生产者 | 只消费已写进正式 Plan 的文字及引用，不打开图片、不读根 DESIGN.md |
| 本轮正式 Plan 与工程失败模式 | 后续实现及用户选择的再次评审 | 已接受的工程方案、测试要求和五列失败模式写回同一 Plan，发布回读后交准确路径；不把独立清单嵌进 Plan |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 本轮工程实施任务 | 同一最终输入先写 Plan 任务节点，Plan 发布后再发布工程阶段文件；交准确路径，不把本轮节点冒充各阶段合计 |
| [Test Plan Artifact](#test-plan-artifact) | 后续 QA／QA-only 的检查输入 | Tests 段通过专用 write 严格落盘；收尾交最后一次成功的 TEST_PLAN_FILE，消费者可用 read 读取该准确文件。这里只规定交付，不规定其发现、选择或执行流程 |

Autoplan、implement、review、ship 和 QA 在各自范围消费本 Skill 的产物；Case 只在已有工程结果时参考，不要求先运行工程。手动推荐顺序见 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)：适用的设计及用户选做的 BDD 在工程之前，顺序不构成入口门禁。本合同不授权改造这些下游，也不运行其业务测试。没有 Plan 时的 Benefits From 是获用户同意后借用 `/plan` 的唯一入口；完成后的推荐不自动运行其他 Skill。

<a id="contract-dependencies"></a>

## Contract Dependencies

本表只定义公共能力的引用位置和本 Skill 的输入、结果用途。公共前言与所有生成器的独立合同、实现和脚本保持不动，不通过 `/plan` 或 Plan Review 合同转述公共正文。具体调用参数和覆盖关系见 [Dependency Coverage](#dependency-coverage)；公共合同的存在不等于本 Skill 已完成实施或运行验证。

| Contract | Call Site / Input | Result Use |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | 入口，plan-eng-review、tier 2 | 公共环境和规则 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 全部业务决定 | 真实回答进入决定处理；不重写格式或会话失败分支 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 恢复或结束 | 上下文证据和真实状态 |
| [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)、[Slug Setup](scripts/resolvers/preamble/gen-slug-setup.md) | 调查、入口 | 证据分级和统一项目身份 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 第一个业务问题前 | 相关决定作为工程判断约束 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 入口 read；独立外审选 D 后立即执行既有 add；Plan 和阶段任务发布后处理其余批准项 | Step 0 对照；消费真实写入结果，已保存条目不重复提问或写入 |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | Entry，required、plan-eng-review 和准确路径 | 保留严格快照及唯一 PLAN_FILE；仅本分支无候选时使用工程跨分支选择 |
| [Benefits From](scripts/resolvers/gen-benefits-from.md) | 没有 Plan 时 | 消费用户选择及实际返回的正式 Plan |
| [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) | Step 0 取证 | 用返回的可用方式调查相关代码 |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) | Step 0 搜索检查，plan-eng-review | 先例和反证进入范围结论；工程分支不增加搜索许可问题 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | Section 开头，plan-eng-review | 使用已有输出，不改成别的 Skill 的分支 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Section 1 之前，plan-eng-review | 经核实用于四段评审 |
| [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md) | Section 1 后，约束全部评审段 | 按证据校准判断 |
| [Outside Voice](scripts/resolvers/gen-outside-voice.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 四段评审后、Required Outputs 前 | 输入当前严格修订；按工程单份外审及宿主规则消费结果 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | emit / publish，plan-eng-review | 暂存本轮接受的任务，Plan 发布后取得本阶段产物 |
| [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md) | 最终决定完成后、任务暂存前 | 使用面向当前完整 Plan 实施步骤的分析说明和宿主边界；第十节正文负责按模块和依赖分组，不派发实施 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | Completion Summary 后，plan-eng-review | 提供冻结主审计数和本轮 mode；状态和 Plan 绑定按公共合同校验 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | Ledger 后 | 工程摘要通过通用 write 接口写入；其他长期决定按公共合同处理 |
| [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | 决定步骤后 | 使用同次返回的看板和报告，消费当前 Plan 的需求和工程外部记录 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 报告发布回读后，plan-eng-review | 处理本轮值得长期保留的经验 |
| [Sections](scripts/resolvers/gen-sections.md)、[Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | Section 索引与完整读取；主模板末尾 | 完整执行分段并按实际产物退出 |
| [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 模板与分段构建 | 宿主产物由公共合同生成，不另定内部实现 |

<a id="dependency-coverage"></a>

## Dependency Coverage

本表规定本 Skill 如何使用已有公共能力。选择模式、宿主分支、记录字段和消费范围以各自独立合同为准；Skill 只提供本轮语义输入和使用实际返回值，不新增公共机制。

| Business Requirement | Existing Capability | Caller Responsibility |
|---|---|---|
| 取得本轮工程评审对象 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md)：required、plan-eng-review | 保留准确路径和严格快照；NO_PLAN 交 [Benefits From](scripts/resolvers/gen-benefits-from.md)，其他未成功结果按公共合同停止或等待 |
| Step 0 搜索检查 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的工程分支 | 提供本 Plan 中的待核实对象，将实际证据或不可用结果纳入 Step 0 |
| 四段评审后的外部复核 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) 装配 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 的工程分支 | 提供最新严格修订和仓库边界，展示真实结果并逐项交用户决定；选 D 后立即执行既有 TODO 步骤并消费返回 |
| 工程记录及同 Plan 外部意见进入看板和报告 | [Review Log](scripts/resolvers/gen-parax-review-log.md)、[Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Report](scripts/resolvers/gen-plan-file-review-report.md) | 提供实际 mode 和冻结计数，绑定准确 Plan，消费同一次 render-report 返回 |
| 工程摘要后处理其他长期决定 | 已有 parax-decision.ts write 接口及 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 的长期决定规则 | 摘要作为本 Skill 的语义输入，不要求专用生成器；使用真实写入结果 |
| 上游 Test Plan Artifact 接入本地固定读写 | [Test Plan Artifact](#test-plan-artifact) 的专用 TS write/read | 沿上游 Tests 段位置提供四组已确认检查内容，TS 负责路径、固定结构和回读；它不是动态占位，也不改变正式 Plan 的查找或结构 |

<a id="flow"></a>

## 2. Flow

公共步骤只标调用位置；其内部选工具、失败处理、字段和宿主分支直接见 [Contract Dependencies](#contract-dependencies)，不在这里另定一套。

```text
Invocation mode
  ├─ Autoplan inline → latest shared PLAN_TEMP + actual CASE saved and reviewed by this run → scope challenge / Autoplan outside voices / four sections / Test Plan Artifact → return phase inputs to Autoplan
  │    ├─ No lawful reviewed current CASE → stop dependent analysis; an old file is not this run
  │    └─ Interrupted inline → original Autoplan parent resumes its unfinished step; no standalone restart
  └─ Standalone → follow the standalone flow below
Standalone:
Entry → Preamble → Prior Decisions → TODO read → 选择正式 Plan / Benefits From
  → 唯一修订及严格快照 → 消费存在且适用的前序结果 / 独立 BDD → 有 Supersedes 时读取旧版背景
  → Step 0 取证、七项检查 → 仅复杂度超标时决定范围
  → 完整读取 Section → Prior Learnings
  → Architecture → Code Quality → Tests（覆盖图 / 测试要求 → QA 清单 write / strict readback）→ Performance
      四段普通问题（2–3 个选项）：用户决定 → 接受才写入 → 严格回读 → 下一个问题；每段结束停顿并征询反馈
  → 工程外部意见要求 → 逐项四选一（采纳 / 保持 / 调查 / TODO；选 D → 既有 TODO add → 实际返回）→ 外部记录
  → Required Outputs → TODO 决定 → 五列失败模式 → unresolved
  → 完整 Plan 实施步骤的并行建议 → 本轮任务暂存 → Plan 发布回读 → 阶段任务 → 其余已批准 TODO 写入
  → Completion Summary → 分支历史回顾 → 工程 Ledger → 工程摘要和长期决定
  → Dashboard → Review Report → Learning → 下一步推荐（受影响原图引用交 PDR；有受影响的既有 CASE 再交 Case）
  → Section self-check → Exit Plan Mode Gate
```

### Branch Paths

```text
Autoplan inline → 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾；读取本轮已保存并完成应做复核的实际 CASE，缺本轮交付停依赖；中断由原父级续做
Plan Selection Policy 返回准确 Plan → 保留路径和严格快照，创建唯一修订
Plan Selection Policy 返回 NO_PLAN → 交 Benefits From；得到正式 Plan 才继续
公共 Plan 选择未成功 → 按其合同停止或等待，不开始评审
Plan 内容单薄 → 缺失内容可以成为评审问题
存在 Supersedes → 严格读取旧版，只作背景
旧版 Plan 缺失或读不了 → 报告实际错误，继续当前 Plan
准备修订失败 → 停止，正式 Plan 不变
已有 CASE → 全文读取，校验结构、归属与完整 approvedMockups 关联，再判断内容适用性
可选前序结果或 CASE 真缺席 → 不补造、不强制补跑，依据实际已有内容继续；CASE 文件与引用都无才算缺席
可选材料存在但不可读或不合法 → 报告并停止，不当作缺席；Supersedes 只作背景的既有例外除外
复杂度超阈值 → 先问缩范围还是原样继续
用户接受缩范围 → 写入确认范围，mode 为 SCOPE_REDUCED
用户保留范围或未超阈值 → mode 为 FULL_REVIEW，继续
Step 0 搜索检查 → 调用 Counter Evidence 工程分支
搜索步骤返回 → 将实际证据或不可用结果纳入 Step 0，不另设范围关卡
检查项没有发现 → 说明 No issues 后继续
检查项有问题 → 四段普通问题按顺序逐个提问，每题 2–3 个选项
每段评审结束 → 停顿并征询反馈，再进入下一段
用户接受问题改法 → 更新受影响字段并立即回读
用户保持现状 → 不改 Plan
用户选择进一步调查 → 调查后回到同一问题
普通评审问题选择延期 → 进入 TODO 候选；独立外审选 D 按外审分支立即处理
问题未答或用户跳过 → 写入 openQuestions 并计入 unresolved
识别不到测试框架 → 仍画覆盖图，不生成测试
发现或不能排除回归 → 直接把回归测试写入 Plan
其他测试缺口 → 逐项问用户，接受后写入
全部测试路径已覆盖 → 展示覆盖结论，仍生成 QA 清单后继续
QA 清单生成 → Tests 段使用专用 TS write，消费严格回读结果和准确路径
QA 清单写入或回读失败 → 报告并停止，保留实际成功结果，不称已完成
后续决定影响测试范围 → 重查受影响 Tests 内容并重新生成，交接最后一次成功返回的准确清单
选择测试类型 → 按路径性质标注 E2E、EVAL 或单元测试
涉及 Prompt/LLM 文件模式 → 说明套件、用例、基线并确认范围
外部复核步骤 → 调用 Outside Voice 工程分支，消费实际结果并按公共规则处理记录
外部实质建议或分歧 → 逐个交用户从采纳、保持、调查、TODO 四项中决定，主审同意也不直接采纳
独立外审选 D 加入 TODO → 立即执行既有 add，报告实际结果；成功条目后续不再问、不再写
有或没有新代码路径 → 整节替换五列失败模式或传空数组移除
Required Outputs 的 TODO 选择 Add / Skip / Build → 分别待发布后写入、不写、加入本轮 Plan；外审已保存条目只汇总结果
存在或不存在并行机会 → 根据完整 Plan 的实际模块和依赖输出建议；信息不足不宣称独立
本轮有或没有实施任务 → 并行分析完成后，交 Tasks Section 处理真实任务或空结果
正式 Plan 发布前节点写入失败 → 停止，保留诊断输入
正式 Plan 发布或回读失败 → 报告真实结果，停止后续发布
外审 TODO 已保存后 Plan 发布或回读失败 → 保留已保存 TODO，分别报告保存与失败结果，不称整轮完成
正式 Plan 发布并回读成功 → 发布阶段任务，再写其余已批准 TODO
公共持久化步骤失败 → 按对应独立合同处理
完成工程汇总 → 冻结本轮计数后交 Ledger、决定和报告
有 UI 且缺有效设计评审 → 推荐 plan-design-review
范围变化影响旧批准图引用（包括已无 UI）→ 交 PDR 既有引用更新流程；有受影响的既有 CASE 再交 Case
没有受影响的原引用或 CASE → 不增加对应产物的交接，不强制补做缺席产物
缺需求评审且方向有明显变化 → 软提示 plan-review
可进入实现或相关评审已完整 → 推荐 implement，不强制补 Case
既有评审被推翻或明显过期 → 如实说明
分段未完整执行 → 读取分段后补齐
准备退出 → 执行公共退出检查
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Autoplan inline | 按 Invocation Modes 执行完整业务核心，不执行独立入口及收尾 | 共用 Autoplan 的准确 Plan、最新工作稿和最终关口 | 工程始终最后，消费本轮已保存并完成应做复核的实际 CASE；缺本轮交付停止依赖工程，中断由原父级续做，清单仍在 Tests 生成，不重复外审和收尾 |
| Plan Selection Policy 返回准确 Plan | 保留路径和严格快照，创建唯一修订 | required、plan-eng-review → prepare-revision | 修订与实际返回的 Plan 一致 |
| Plan Selection Policy 返回 NO_PLAN | 交 Benefits From；得到正式 Plan 才继续 | [Benefits From](scripts/resolvers/gen-benefits-from.md) | 只有无 Plan 结果进入前置提议 |
| 公共 Plan 选择未成功 | 按其合同停止或等待 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | 未取得正式 Plan 不开始评审 |
| Plan 内容单薄 | 缺失内容可以成为评审问题 | Entry | 不编造字段，不新增入口门禁 |
| 存在 Supersedes | 严格读取旧版，只作背景 | Entry | 不以旧版改换评审对象 |
| 旧版 Plan 缺失或读不了 | 报告实际错误，继续当前 Plan | Entry | 不修改旧版或当前 Plan 身份 |
| 准备修订失败 | 停止，正式 Plan 不变 | prepare-revision | 没有后续写入 |
| 已有 CASE | 先读全并校验，再采用适用内容 | 按准确 Plan 定位；校验结构、归属与完整 approvedMockups 关联 | 主审报告未收尾仍读实际文件；错误停相关依赖，不先以不适用跳过 |
| 可选前序结果或 CASE 真缺席 | 不补造、不强制补跑 | 第三节的完整快照；CASE 文件与引用都无才算缺席 | Plan 仍是必需输入；没有 BDD 也完成工程与测试分析 |
| 可选材料存在但不可读或不合法 | 报告实际错误并停止本轮 | 对应严格 reader 或 CASE 校验 | 不当作缺席；Supersedes 背景例外仍按已有独立分支处理 |
| 复杂度超阈值 | 先问缩范围还是原样继续 | Step 0 | 回答前不进入 Section 1、不写 Plan |
| 用户接受缩范围 | 写入确认范围，mode 为 SCOPE_REDUCED | Step 0；update-base | 回读后才进入评审 |
| 用户保留范围或未超阈值 | mode 为 FULL_REVIEW，继续 | Step 0 | 没有额外范围关卡 |
| Step 0 搜索检查 | 提供本 Plan 的待核实对象 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md)：plan-eng-review | 调用发生在 Step 0 |
| 搜索步骤返回 | 将实际证据或不可用结果纳入 Step 0 | Step 0 | 不另设范围关卡；公共许可与失败规则不重写 |
| 检查项没有发现 | 说明 No issues 后继续 | 四段评审 | 四段仍完整执行 |
| 检查项有问题 | 按顺序逐个提问 | 四段评审的普通问题，每题 2–3 个选项 | 每段最多八个重要问题，不合并提问 |
| 每段评审结束 | 停顿并征询反馈，再进入下一段 | 四段评审 | 段末反馈不代替逐项决定 |
| 用户接受问题改法 | 更新受影响字段并立即回读 | Decision Handling | 下一个问题前完成；只改真实变化字段 |
| 用户保持现状 | 不改 Plan | Decision Handling | 不重复争论 |
| 用户选择进一步调查 | 调查后回到同一问题 | 只在提供该选项的外部意见问题中 | 调查不是批准 |
| 普通评审问题选择延期 | 进入 TODO 候选；独立外审选 D 按外审分支立即处理 | Required Outputs；Outside Voice | 不直接变成本轮实施任务 |
| 问题未答或用户跳过 | 写入 openQuestions 并计入 unresolved | Unresolved Decisions | 不默认同意任何选项 |
| 识别不到测试框架 | 仍画覆盖图，不生成测试 | Test Coverage Audit | 不编造现有框架 |
| 发现或不能排除回归 | 直接把回归测试写入 Plan | Test Coverage Audit | CRITICAL 要求，不再询问 |
| 其他测试缺口 | 逐项问用户，接受后写入 | Test Coverage Audit | 注明测试文件、断言与类型 |
| 全部测试路径已覆盖 | 展示覆盖结论，仍生成 QA 清单 | Test Coverage Audit | 图含 COVERAGE 和 QUALITY 汇总；不是应用测试执行通过 |
| QA 清单生成 | Tests 段完成覆盖分析后生成四节固定产物 | Test Plan Artifact 的 TS write --source eng-review 和严格回读 | 路径、元数据、四节内容完整；BDD 不计作已有测试 |
| QA 清单来源参数、写入或回读失败 | 报告并停止 | 专用 TS 接口的非零退出，来源缺失、重复、非法或文件名与来源不符均失败 | 不把空返回或部分写入当成功，不改名重试，不伪造清单 |
| 后续决定影响测试范围 | 按既有受影响部分重查规则返回 Tests | 重新生成并使用最后一次成功返回的路径 | 不新增自动跨 Skill 重跑或覆盖旧清单的机制 |
| 选择测试类型 | 按路径性质选择 E2E、EVAL 或单元测试 | Test Coverage Audit Step 3 | 集成关键路径和模型改动分别标注；每个缺口有对应类型 |
| 涉及 Prompt/LLM 文件模式 | 说明套件、用例、基线并确认范围 | Test Coverage Audit | 核对 CLAUDE.md 的模式，不凭模型猜测 |
| 外部复核步骤 | 消费实际结果并按公共规则处理记录 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) 工程分支 | 最新修订进入该步骤，真实返回用于 Required Outputs |
| 外部实质建议或分歧 | 逐个交用户决定，主审同意也不直接采纳 | Outside Voice Requirements 的采纳、保持、调查、TODO 四项 | 不套用普通问题的 2–3 选项限制；接受后写回并重查受影响部分 |
| 独立外审选 D 加入 TODO | 立即执行既有 add 并报告实际返回 | Outside Voice → 现有 TODO Policy | 成功保存的条目后续不再问、不再写；失败按公共合同处理，不伪称保存 |
| 有或没有新代码路径 | 整节替换五列失败模式或传空数组移除 | replace-eng-failure-modes | 七列 Failure Modes 保持不变 |
| Required Outputs 的 TODO 选择 Add / Skip / Build | 分别待发布后写入、不写、加入本轮 Plan | Required Outputs | 已经 Add 的不再问；外审已保存条目只汇总结果；Build 后重查受影响部分 |
| 存在或不存在并行机会 | 根据完整 Plan 的实施步骤输出建议，或说明顺序实施 | 第十节正文；公共占位定义完整 Plan 的分析对象和宿主说明 | 同目录或父子目录视为重叠，信息不足不宣称独立；不派发实施，不写进 Plan |
| 本轮有或没有实施任务 | 并行分析完成后，交 Tasks Section 处理真实任务或空结果 | Tasks Section | 不合并其他评审的阶段任务；零新增任务不代表完整 Plan 没有并行机会 |
| 正式 Plan 发布前节点写入失败 | 停止，保留诊断输入 | Plan writers | 正式 Plan 不变 |
| 正式 Plan 发布或回读失败 | 报告真实结果，停止后续发布 | publish-revision / read-published | 不假定发布失败就一定没写入 |
| 外审 TODO 已保存后 Plan 发布或回读失败 | 保留已保存 TODO，分别报告各步骤结果 | 消费既有 add 返回和 Plan 命令实际错误 | 不回滚用户已批准的待办，不称整轮完成 |
| 正式 Plan 发布并回读成功 | 发布阶段任务，再写其余已批准 TODO | Tasks Section → TODO Policy | 使用准确 Plan；外审已保存条目不重复写入 |
| 公共持久化步骤失败 | 按对应独立合同处理 | Contract Dependencies | 不谎报成功，不回滚已有产物 |
| 完成工程汇总 | 冻结本轮计数后交 Ledger、决定和报告 | Completion Summary | 外部问题不重复计入主审问题数 |
| 有 UI 且缺有效设计评审 | 推荐 plan-design-review | Next Steps | 只推荐，不启动 |
| 范围变化影响旧批准图引用（包括已无 UI） | 提供 PDR 既有引用更新的交接选项；有受影响的既有 CASE 再交 Case | Next Steps；[PDR UI Scope](plan-deisgn-review-doc.md#pdr-05) | 同一 Plan、准确受影响记录和已确认决定交原生产者；工程不代写，不自动运行 |
| 没有受影响的原引用或 CASE | 不增加对应产物的交接，不强制补做缺席产物 | Next Steps | 保留未受影响且有效的内容；无 UI 不等于全部旧图作废 |
| 缺需求评审且方向有明显变化 | 软提示 plan-review | Next Steps | 其他情况不催促该评审 |
| 可进入实现或相关评审已完整 | 推荐 implement，不强制补 Case | Next Steps | 用户可结束，不自动运行；缺 CASE 不补造，也不宣称下游已获准执行 |
| 既有评审被推翻或明显过期 | 如实说明 | Next Steps | 使用实际 Dashboard 和本轮事实 |
| 分段未完整执行 | 读取分段后补齐 | Section self-check | 不凭记忆出报告 |
| 准备退出 | 执行公共退出检查 | Exit Plan Mode Gate | 实际 Ledger、Dashboard 和 Report 结果完整 |

顺序固定：

1. 项目决定和 TODO 在第一个业务问题前读取；Learning 在 Step 0 之后、Section 1 之前读取；分支历史回顾在 Completion Summary 之后执行（第六节）；
2. 正式 Plan 只选择一次，正式业务发布前的修改使用同一个 `PLAN_TEMP`；最后的 Review Report 使用公共报告修订链，不重新选择 Plan；
3. Step 0 的范围决定先于第一段评审；用户回答前不进入 Section 1，也不修改 Plan；
4. 四段评审按 Architecture → Code Quality → Tests → Performance 的顺序逐段完成；Tests 段覆盖图之后生成并严格读回 QA 清单，不等整轮工程评审结束再写；每段结束后停顿并征询反馈；
5. 每个接受的决定在下一个问题之前写入 `PLAN_TEMP` 并严格回读；
6. 外部第二意见在四段评审之后、Required Outputs 之前运行，运行前严格读取最新 `PLAN_TEMP`，结束时写外部意见记录；
7. 独立外审选 D 后立即执行既有 TODO add 并保留真实返回；其余提案在 Required Outputs 逐项决定，批准项在正式 Plan 和阶段任务发布回读后写入，已保存条目不重复处理；
8. 先根据当前完整 Plan 的实施步骤完成并行建议，再暂存本轮任务；阶段任务只在正式 Plan 发布并严格回读后发布；
9. Completion Summary 冻结本轮数字，Review Log 使用这些数字；
10. Dashboard 和 Review Report 使用同一次严格 Ledger 读取；
11. 下一步提问之后执行 Section self-check，最后执行 Exit Plan Mode gate。

---

## 3. Entry and Plan Revision

入口引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Prior Decisions](scripts/resolvers/gen-prior-decisions.md) 和 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 read 模式。项目决定和 TODO 在第一个业务问题前取得，用于工程判断和 Step 0 对照。Learning 不在入口读取，而在四段评审开始前引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)。各步骤的命令、格式、会话分支和失败处理由独立合同规定。

引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `required` 模式，构建上下文中的 Skill 名为 `plan-eng-review`。候选发现、排序、跨分支选择、相关性确认、等待和失败处理均由该合同定义；本 Skill 保留实际返回的准确 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`。

只有公共选择返回 `NO_PLAN` 时才进入 [Benefits From](scripts/resolvers/gen-benefits-from.md) 的前置 Skill 提议。得到正式 Plan 后，使用返回的准确路径和快照继续；停止、等待或没有正式 Plan 的结果不进入工程评审。本节不重写内联调用或会话分支。

选择成功后立即创建本轮唯一的完整修订：

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

保留返回的准确 `PLAN_TEMP`，再严格读取：

```bash
PLAN_TEMP="<exact PLAN_TEMP path returned by prepare-revision>"
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

固定运行值：

```text
PLAN_FILE      selected durable Plan absolute path
PLAN_TEMP      complete staged revision returned by prepare-revision
PLAN_SNAPSHOT  latest strict read-revision result
```

`PLAN_SNAPSHOT` 是本轮评审的事实来源，对应 gstack 把设计文档作为问题、约束和方案的来源（`plan-eng-review/SKILL.md.tmpl:117`）。Plan 内容单薄或某个固定章节为空，本身可以是评审问题；固定基础字段是可选的，不作为进入评审的门槛。

上游输入：工程评审只读取下表中的上游产物。正式 Plan 由 `/plan` 创建；`/plan-review`、`/plan-design-review`、`/plan-case-review` 及获准写回 Plan 的 Consultation/Shotgun 分支只原地修订选定的 `PLAN_FILE`，不创建新的 Plan。HTML 和页面 Review 只读 Plan，不参与修订。工程评审沿用公共选择返回的准确路径，不因为上游另写了设计或报告产物而重新选 Plan。Plan 中的固定节点都经 `read-published` 和 `read-revision` 严格解析后提供，结构不合法时直接报错停止，不会读到半截内容。

| Input | Producer | Reader | Call Site | Binding |
|---|---|---|---|---|
| Plan 基础字段（14 个固定章节） | `/plan` 创建；`/plan-review`、`/plan-design-review`、`/plan-case-review` 用 `update-base` 修改 | `PLAN_SNAPSHOT.planBase` | 全程，评审对象 | 同一个 `PLAN_FILE` |
| 旧版 Plan | `/plan` 为同一分支生成新版时，在新版写入 `Supersedes: <旧版文件名>` | `PLAN_SNAPSHOT.planBase.supersedes` 给出文件名，用 `read-published` 严格读取同一目录下的旧版 | Step 0 之前，了解改了什么、为什么 | 当前 Plan 的 `Supersedes` 记录旧版的准确文件名 |
| `## Failure Modes` | `/plan-review` | `PLAN_SNAPSHOT.failureModes` | 作为 Plan 内容阅读，架构段和测试段参考；工程评审不修改它 | 同一个 `PLAN_FILE` |
| `## Eng Review Failure Modes` | 上一次工程评审 | `PLAN_SNAPSHOT.engFailureModes` | 作为 Plan 内容阅读；第九节用本轮结果整节替换 | 同一个 `PLAN_FILE` |
| `## Implementation Tasks` | 最后写它的评审，包括 `/plan-review`、`/plan-design-review`、`/plan-case-review` 或上一次工程评审 | `PLAN_SNAPSHOT.implementationTasks` | 作为 Plan 内容阅读；第十节用本轮任务整节替换 | 同一个 `PLAN_FILE` |
| `## Approved Mockups` | `/plan-design-review`；`/design-shotgun` 经用户同意写回 | `PLAN_SNAPSHOT.approvedMockups` | 作为 Plan 内容阅读，界面约束 | 同一个 `PLAN_FILE` |
| `## Proposed DESIGN.md`、`## Approved Design Direction` | `/design-consultation` 的 Plan 模式 | `PLAN_SNAPSHOT.proposedDesign`、`PLAN_SNAPSHOT.approvedDesignDirection` | 作为 Plan 内容阅读 | 同一个 `PLAN_FILE` |
| 独立用例文档 | [Plan Case Review](plan-case-review-doc.md#case-artifact-and-publication) | 按准确 Plan 的固定位置取得全文，并核对已有报告链接及现有 CASE 校验，不从 Plan 快照取正文 | 入口按准确 Plan 定位，存在即全文读取，校验结构、归属和完整 approvedMockups 关联，再在架构、测试及清单分析中参考适用内容，不修改；文件与引用都无才视为缺席 | 同一个 `PLAN_FILE`，不搜索最新 CASE |
| `## PARAX REVIEW REPORT` | 之前运行过的评审 | `PLAN_SNAPSHOT.body` | 第十五节用新生成的报告替换 | 同一个 `PLAN_FILE` |
| Review Log 中 `/plan-review`、`/plan-design-review`、`/plan-case-review` 的记录 | 实际运行过的对应评审 | `render-report "$PLAN_FILE"` | 第十五节看板和报告、第十七节下一步 | 记录带 Plan 文件名，按名过滤 |
| `TODOS.md` | 各 Skill | `parax-todos.ts check` | Step 0 的 TODO 对照 | 项目根目录固定文件 |
| 项目决定 | `/plan`、`/plan-review`、`/plan-design-review`、`/plan-case-review`、工程评审自己和四个设计入口在固定位置写；共享提问规则记录被接受的捷径 | `parax-decision.ts recent` | 入口 | 按项目和当前分支读取 |
| Learning | 各 Skill | `parax-learning.ts search` | Section 开头，用于四段评审 | 按项目读取 |
| `CLAUDE.md` | 项目 | 直接读取 | 第七节的测试命令和大模型改动规则 | 仓库根目录 |

前序评审、失败模式、设计节点和批准图片引用按适用性消费，不是必须运行相应 Skill 的清单。已有 CASE 先全文读取，完成结构、归属与完整 approvedMockups 关联校验，再判断哪些行为适用及是否需要生产者修订。用户跳过 Case、工程先于其他评审运行、或当前是尚无实现和测试的新需求时，仍根据当前准确 Plan 和实际可取得的证据完成本轮分析，不伪造前序产物、测试或覆盖率。CASE 描述已确认的行为要求，主要交给 Implement；其 Given／When／Then 不是已经存在或执行过的测试。CASE 与当前 Plan 不一致时按真实问题处理，不静默选择一个覆盖另一个；读取或校验失败不能当作没有 CASE。 文件已存在而主审报告未收尾时仍读实际完整内容，不能据此推定上游主审已完成；独立入口不新增 Case clean 记录门槛。

旧版 Plan 的读取对应 gstack `plan-eng-review/SKILL.md.tmpl:117`：设计文档带 `Supersedes` 时，查看旧版，了解改了什么、为什么。旧版只作为背景，不用来选择 Plan，也不修改它；旧版不存在或读取失败时，报告实际错误，继续评审当前 Plan。gstack 中只有工程评审有这一步。

不读取 [Plan Review](plan-review-doc.md) 的 Plan Direction、其他评审的阶段任务 JSONL、根目录 `DESIGN.md` 或设计图片。只使用正式 Plan 严格解析出的设计文字和图片引用作为约束；跨评审的任务汇总属于 Autoplan，不在工程评审中补做。

正式业务发布前，Plan 的读取和修改都针对这一个 `PLAN_TEMP`；发布后严格读取 `PLAN_FILE`，最后的 Review Report 按第十五节使用公共报告修订链。不直接编辑、复制、重定向或重命名 `PLAN_FILE`。`prepare-revision` 非零退出时停止，不修改 `PLAN_FILE`。

gstack 开头先问“评审什么”：分支 diff、计划文档或指定路径（`plan-eng-review/SKILL.md.tmpl:40-61`）。ParaX 只评审正式 Plan，由上述选择规则确定评审对象，不再单独询问。

---

## 4. Scope Challenge

Step 0 在任何评审段之前执行（gstack `plan-eng-review/SKILL.md.tmpl:121-155`）。

先取证：

1. 引用 [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) 取得本轮代码证据；
2. 读取 Plan 涉及的仓库区域、调用者和直接依赖。

Learning 在四段评审开始时读取；分支历史回顾在 Completion Summary 后执行。两者都不移到 Step 0，见第六节。

然后回答七个问题：

1. **已有代码：** 每个子问题已经有哪些代码部分或全部解决？能否直接使用现有流程的输出，而不是另建平行实现？
2. **最小改动：** 达成目标的最小改动集合是什么？标出可以延后、又不阻塞核心目标的工作。
3. **复杂度检查：** Plan 涉及超过 8 个文件，或新增超过 2 个类或服务时，视为警示，检查能否用更少的组成部分达成同一目标。
4. **搜索检查：** 把 Plan 引入的架构模式、基础设施组件和并发方式交给 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的工程分支，将实际证据或不可用结果纳入 Step 0 结论，不另设范围确认关卡。搜索内容、许可、用词和失败处理只由该合同定义；证据分级直接引用 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)。
5. **TODO 对照：** 入口读取的 open TODO 中，有没有阻塞本 Plan 的事项？有没有能在不扩大范围的前提下顺带完成的事项？本 Plan 会不会产生应记为 TODO 的新工作？
6. **完整性检查：** Plan 做的是完整版本还是捷径？AI 辅助编码让完整版本（完整测试、边界和错误路径）的成本大幅降低；捷径只节省人工时间、在 AI 编码下只省几分钟时，推荐完整版本。
7. **发布检查：** Plan 引入新的产物类型（CLI、库、容器镜像、移动应用）时，是否包含构建和发布流程：CI/CD、目标平台、用户如何下载或安装。Plan 延后发布时，在 NOT in scope 中明确写出，不能悄悄漏掉。

范围决定：

- 只有复杂度检查触发时，在任何评审段之前停下（gstack `plan-eng-review/SKILL.md.tmpl:147-149`）。用一次 AskUserQuestion 说明哪里做重了，给出能达成核心目标的最小版本，询问是缩小范围还是按原样继续。必须实际调用提问工具；只在正文写出建议、或加载提问工具后不调用，都不满足本步骤。
- 用户回答前不进入 Section 1，不修改 Plan。
- 用户接受缩小范围时，把确认的范围按 5.6 写入 `narrowestWedge`、`nonGoals` 或 `recommendedApproach`，本轮 `mode` 为 `SCOPE_REDUCED`；否则为 `FULL_REVIEW`。
- 用户接受或拒绝之后坚持该决定：后续评审段不再重新争论范围，也不静默缩减或跳过 Plan 中的组成部分。
- 复杂度检查没有触发时，展示 Step 0 结论（包括搜索检查标出的可以缩小范围的地方），直接进入 Section 1（gstack `:151`）。

---

## 5. Review Rules

### 5.1 Engineering Preferences

工程建议遵循以下偏好（依据 gstack `plan-eng-review/SKILL.md.tmpl:66-72`）：

```text
## Engineering preferences (use these to guide recommendations):
* DRY is important—flag repetition aggressively.
* Well-tested code is non-negotiable; prefer too many tests over too few.
* Code should be "engineered enough" — not under-engineered (fragile, hacky) and not over-engineered (premature abstraction, unnecessary complexity).
* Err on the side of handling more edge cases, not fewer; thoughtfulness > speed.
* Bias toward explicit over clever.
* Right-sized diff: favor the smallest diff that cleanly expresses the change ... but don't compress a necessary rewrite into a minimal patch. If the existing foundation is broken, say "scrap it and do this instead."
```


### 5.2 Documentation and Diagrams

图和文档按以下规则处理（依据 gstack `plan-eng-review/SKILL.md.tmpl:96-99`）：

```text
## Documentation and diagrams:
* ASCII art diagrams are valued highly — for data flow, state machines, dependency graphs, processing pipelines, and decision trees. Use them liberally in plans and design docs.
* For particularly complex designs or behaviors, embed ASCII diagrams directly in code comments in the appropriate places: Models (data relationships, state transitions), Controllers (request flow), Concerns (mixin behavior), Services (processing pipelines), and Tests (what's being set up and why) when the test structure is non-obvious.
* **Diagram maintenance is part of the change.** When modifying code that has ASCII diagrams in comments nearby, review whether those diagrams are still accurate. Update them as part of the same commit. Stale diagrams are worse than no diagrams — they actively mislead. Flag any stale diagrams you encounter during review even if they're outside the immediate scope of the change.
```

### 5.3 Priority Hierarchy

上下文受限时保留以下优先级（依据 gstack `plan-eng-review/SKILL.md.tmpl:63-64`）：

```text
## Priority hierarchy
If the user asks you to compress or the system triggers context compaction: Step 0 > Test diagram > Opinionated recommendations > Everything else. Never skip Step 0 or the test diagram. Do not preemptively warn about context limits -- the system handles compaction automatically.
```

### 5.4 Complete Review

四段评审不论 Plan 类型都必须执行，不能以“这是策略文档，实现部分不适用”为由压缩或跳过；某段确实零问题时写 `No issues found` 后继续（gstack `sections/review-sections.md.tmpl:3`）。

Section 开头引用 [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) 的工程评审输出，不改公共生成器，也不把别的 Skill 分支声明为工程分支。四段不得跳过的业务要求由本节保留。

### 5.5 Questions

提问规则写在 Section 开头，作用于四段评审、外部第二意见和 TODO 提问（gstack `sections/review-sections.md.tmpl:20-22`、`:70-79`，`plan-eng-review/SKILL.md.tmpl:153`）：

- 一个问题对应一次 AskUserQuestion，不把多个问题合并到一次提问；
- 具体描述问题，引用 Plan 原句或代码 `file:line`；
- 使用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)；按发现顺序给问题编号，普通四段评审的选项使用 A、B、C；外部意见使用第八节的 A、B、C、D，TODO 使用第九节的三项；
- 推荐理由用一句话对应到 5.1 的某一条工程偏好；
- 四段评审的普通问题给出 2–3 个选项，合理时包含“什么都不做”；说明工作量（human / CC）、风险和维护负担，呈现格式按公共合同；完整方案只比捷径多一点工作量时，推荐完整方案；
- 每段最多提出 8 个最重要的问题；
- 选项的完整度或类型差异使用公共提问格式，不另定评分格式；
- 某段零问题时说明 `No issues, moving on` 并继续；
- 以下写入不单独提问：第七节的回归测试，以及第九节的 NOT in scope、What already exists、Failure modes 和 5.7 的未解决决定。它们记录的是 gstack 规定直接写入的要求、已有的用户决定和仓库事实；
- 提问工具选择、自动作答和失败分支直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，消费公共步骤返回的有效决定，不另设自动选择规则。公共步骤要求停止或等待时遵从；仍未取得决定的问题按 5.7 处理，不把缺失答复当作同意；
- Section 1 之后引用 [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md)，结果约束全部评审段。

### 5.6 Decision Handling

- **接受：** 读取最新 `PLAN_SNAPSHOT`，把决定合入受影响固定章节的完整正文，只提供实际变化的字段，交给 `update-base "$PLAN_TEMP"`；成功后立即 `read-revision "$PLAN_TEMP"` 并替换 `PLAN_SNAPSHOT`，然后才进入下一个问题。
- **保持现状：** 不修改 Plan。
- **进一步调查：** 只出现在提供了这一选项的提问中（第八节外部第二意见）；完成调查后回到同一问题，由用户决定。
- **延期：** 普通评审问题进入 TODO 提案，在 Required Outputs 的 TODO 步骤逐项决定，见第九节；独立外审中明确选择 D 加入 TODO 时，按第八节立即执行既有保存步骤。

```bash
PLAN_BASE_UPDATE='<exact closed JSON object>'
printf '%s' "$PLAN_BASE_UPDATE" |
  bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Writer 只接受当前 Plan 基础字段，至少一个实际变化的非空字段。没有提供的章节保持不变；提供的章节必须保留仍然有效的既有内容，只修改用户本次确认改变的内容。工程评审不写 `independentReviewEvidence`，该字段由 Plan 创建阶段负责。

### 5.7 Unresolved Decisions

用户没有回答、或中途要求跳过的问题，记为未解决决定，不默认选择任何选项。评审结束时列为 `Unresolved decisions that may bite you later`（gstack `sections/review-sections.md.tmpl:223-224`）；在 Required Outputs 中、任务暂存和正式发布之前，按 5.6 写入 `openQuestions`，并计入 Review Log 的 `unresolved`。

---

## 6. Review Sections

| Section | Required Checks |
|---|---|
| 1. Architecture | 整体系统设计和组件边界；依赖关系和耦合；数据流模式和潜在瓶颈；扩展特性和单点故障；安全架构（认证、数据访问、API 边界）；关键流程是否需要在 Plan 或代码注释中画 ASCII 图；每个新代码路径或集成点的一个真实生产失败场景，以及 Plan 是否已经处理；发布架构：新产物如何构建、发布和更新，CI/CD 是否在 Plan 内 |
| 2. Code Quality | 代码组织和模块结构；重复代码，严格指出；错误处理模式和缺失的边界情况，明确列出；技术债集中点；相对 5.1 工程偏好的过度设计或设计不足；被改动文件中已有的 ASCII 图在改动后是否仍然准确 |
| 3. Tests | 第七节测试覆盖审计；涉及大模型或提示词的改动按第七节确认评测范围 |
| 4. Performance | N+1 查询和数据库访问模式；内存使用；缓存机会；慢路径或高复杂度代码路径 |

检查内容与 gstack `sections/review-sections.md.tmpl:9-58` 对应。每段问题按 5.5 提问、按 5.6 处理；每段结束后停顿并征询反馈，再进入下一段（gstack `sections/review-sections.md.tmpl:166`）；段末反馈不能代替逐个问题的决定。

四段评审开始前，在 Section 开头（`ANTI_SHORTCUT` 之后、Section 1 之前）展开共享 `PRIOR_LEARNINGS`，引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，当前 Skill 为 `plan-eng-review`。位置与 gstack 相同（`sections/review-sections.md.tmpl:7`），结果用于四段评审。

分支历史对应 gstack `sections/review-sections.md.tmpl:159-160`：查看当前分支的 git log；之前有评审驱动的重构或被回退的修改时，说明改了什么、当前 Plan 是否涉及同一区域；对曾经出过问题的区域评审得更严格。这一步在 Completion Summary 之后实际读取并回顾分支历史，与 gstack 相同；完整读取 Section 不等于已经执行过该命令。

---

## 7. Test Coverage Audit

测试覆盖审计及 Test Plan Artifact 保留在本 Skill 的 Section 3 业务正文，依据 gstack `scripts/resolvers/testing.ts:213-444`。固定清单通过本节的专用 TS 接口读写，不新增公共占位或生成器。具体要求：

1. 目标是 100% 覆盖：Plan 里每条代码路径都要有测试；Plan 缺测试就补进 Plan，让实现时测试和功能代码一起写。输入是最新严格修订中已确认的需求、方案、适用设计及前序评审修改，加上已全文读取并校验的独立 BDD CASE 中适用的行为、相关代码和实际测试；不是只读 `/plan` 最初发布时的正文，也不是要求前序评审全部执行。
2. 测试框架识别：先读 CLAUDE.md 的 `## Testing` 段；没有时检查仓库的运行时标记、测试配置、test 脚本、make 目标和测试文件数；识别不到框架时仍画覆盖图，但不生成测试。
3. Step 1 追踪 Plan 中每条代码路径：从每个入口跟随数据流经过每个分支，记录输入来源、转换、去向和每一步可能出错的情况；为每个改动文件画 ASCII 执行图，列出新增或修改的函数、条件分支、错误路径、对其他函数的调用和边界输入。
4. Step 2 映射用户流程、交互边界（重复提交、中途离开、过期数据、慢网络、并发操作）、用户可见的错误状态（明确提示还是静默失败、能否恢复）和空、零、边界状态。
5. Step 3 逐分支对照实际存在的测试；BDD 场景、计划要求和待实施任务不计作测试代码或已测覆盖。再按 ★★★（行为加边界加错误路径）、★★（只有正常路径）、★（冒烟或存在性检查）评分；按 E2E、EVAL、单元测试的决策规则标注 `[→E2E]`、`[→EVAL]`。跨三个以上组件或服务的常用流程、mock 会掩盖真实故障的集成点，以及认证、付款、数据删除流程使用 E2E／集成测试；关键大模型调用和提示模板、系统指令、工具定义改动使用 EVAL；输入输出明确的纯函数、无副作用内部 helper、单函数边界和非用户常用的少见流程使用单元测试。
6. 回归规则：覆盖审计发现回归时，即 Plan 修改了现有行为、现有测试没有覆盖被改路径、且改动给现有调用方带来新的失败模式，直接把回归测试作为关键要求写入 Plan，不提问、不跳过；不确定是不是回归时也写。
7. Step 4 输出 ASCII 覆盖图：代码路径和用户流程放在同一张图，带 COVERAGE、QUALITY 汇总行和图例；实际测试覆盖所有新增路径时输出 `Test review: All new code paths have test coverage ✓`；这不是本轮执行测试通过的声明，也不跳过下面的独立 QA 清单。
8. Step 5 把缺口写进 Plan：每个缺口写明测试文件（沿用现有命名）、断言内容、测试类型（单元、E2E 或评测）；回归标为 CRITICAL 并说明什么坏了。

在 ParaX 中：

- 测试要求按 5.6 写入 `successCriteria`；对应实施工作在第十节进入 Implementation Tasks，`files` 包含测试文件，`verify` 写验证命令。
- 回归测试按回归规则直接写入，不提问；其他测试缺口各自作为本段问题，按 5.5 提问，用户接受后写入。
- 覆盖图只在会话中展示，不写入 Plan。
- 完成覆盖图及本段测试要求处理后、进入 Performance 之前，按 [Test Plan Artifact](#test-plan-artifact) 生成并严格读回清单。没有 CASE、没有已有测试框架或没有发现缺口，不取消这项产出；不适用项如实说明，不编造检查范围。

依据 gstack `sections/review-sections.md.tmpl:43`：大模型或提示词相关的改动，检查 CLAUDE.md 中列出的 “Prompt/LLM changes” 文件模式；Plan 涉及其中任何模式时，说明必须运行哪些评测套件、应增加哪些用例、对比哪些基线，再用一次 AskUserQuestion 与用户确认评测范围。

---

<a id="test-plan-artifact"></a>

### Test Plan Artifact

本产物是供 `/qa` 和 `/qa-only` 使用的 Markdown 检查清单，回答“到哪里、重点检查什么、应观察到什么”。它与正式 Plan、供 Implement 使用的 BDD CASE、待开发的测试代码及 QA 执行结果分别存放、分别消费。上游依据为 gstack `scripts/resolvers/testing.ts:413-444`；生成位置在 Test Review 内，而不是整个工程评审结束以后。

#### Sources and Content

| Source | Use when present and applicable | Boundary |
|---|---|---|
| 最新完整 Plan 修订 | 问题、范围、约束、方案、验收要求及当前已确认的工程修改 | 本 Skill 的必需输入；不使用最初 Plan 或前序摘要覆盖当前已确认内容 |
| Plan Review 的结果 | 已回写 Plan 的需求、范围、失败模式和验收决定 | 未运行就没有相应结果；不另读 Plan Direction，不把拒绝或延期建议写成当前要求 |
| PDR 及相关设计结果 | 已回写同一 Plan 的流程、交互状态、响应式、可访问性和设计约束 | 没有 UI 或没有相关产物不补造；不增读 Board、Taste、HTML、根 DESIGN.md 或图片 |
| 独立 CASE | Given／When／Then 中已确认的正常、边界、错误及状态转换行为 | 已有文件先全文读取并校验，再参考适用行为；CASE 是采用 BDD 表达的产品／业务行为用例，可据此设计验收测试；不能据此声称测试已实现、覆盖或执行通过，不机械一对一改名复制 |
| 现有代码和测试 | 实际入口、受影响流程、已有测试覆盖及缺口、可见错误和恢复 | 新功能尚无代码或测试时如实说明；不把现状错误写成目标行为，不冒称执行过测试 |
| 本段覆盖分析和用户决定 | 把上述要求整理成当前范围内的 QA 检查重点 | 不增需求、不写实现细节；缺少预期行为时保留真实未决，不编造结果 |

四个固定章节分别承载：受影响的页面或入口与检查理由；关键操作及可观察结果；适用的边界、错误、并发、空状态与恢复；必须成立的端到端关键流程。只有实际适用的内容才写。API、CLI、后台任务或库需求使用真实接口、命令或调用入口，不虚构页面和点击；仍保留同一组固定章节。不适用的章节明确写 `N/A` 并说明原因，不以占位检查凑内容。

#### Location and Fixed Structure

工程评审的唯一输出目录与命名格式：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>-<branch>-eng-review-test-plan-<datetime>.md
```

`<slug>` 使用既有项目识别；`<user>` 是系统登录名按既有安全文件名规则处理的片段，`<branch>` 使用既有 `sanitizeBranch`，`<datetime>` 为本地 `YYYYMMDD-HHMMSS`。文件直接放项目状态目录。这是工程清单的命名，不属于 [Formal Plan](plan-doc.md#formal-plan) 的计划候选；正式 Plan 的列表、相关搜索与公共选择按其完整命名发现，不因两类文件同目录就混读。TS 从本轮实际仓库与时间取得这些值，不让模型填写路径或编造时间；同名目标存在时报告冲突，不静默覆盖，不追加随机编号或自动换名。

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

标题、三行元数据、四个二级节点、顺序和列表格式固定为英文；条目语义跟随用户语言。`Branch` 保存实际分支名，detached HEAD 如实写 `HEAD`；`Repo` 从 origin 取不含主机、认证信息和 `.git` 的仓库路径，例如 `owner/repo`，没有可识别远端时写 `N/A`，不编造远端。目录归属仍按既有 slug。日期与文件名使用同一个实际生成时刻。文件只保存上述元数据和四节检查内容；仅凭分支和时间不能证明对应某个 Plan。

#### TypeScript Writer and Reader

本产物与 [Ship Test Plan Artifact](ship-doc.md#ship-test-plan-artifact) 共用专用 `bin/parax-test-plan.ts`，负责两种来源共用的四节清单固定格式和文件操作。`write` 必须显式提供 `--source eng-review` 或 `--source ship`；缺少、重复或其他来源均报错，不自动猜测调用者。工程评审只使用 eng-review，Ship 只使用 ship；语义 JSON 仍只有下列四个数组。

模型只提供以下 closed JSON。四个字段均为非空字符串数组，每条是单行语义内容；不提供 Markdown 标题、元数据、路径或列表前缀。不适用时提供带原因的 `N/A` 条目；空字符串、缺字段、额外字段和多行结构注入均报错。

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
| `parax-test-plan.ts write --source eng-review` | stdin 的上述 closed JSON；当前仓库上下文 | 工程 Test Review 调用；TS 生成准确路径、元数据和四节正文，复用 `lib/file-transaction.ts` 的锁与原子写入，并通过同一个严格 reader 读回、比对后返回完整快照 |
| `parax-test-plan.ts write --source ship` | 同一 closed JSON；当前仓库上下文 | Ship 覆盖审计后调用；相同格式和回读，来源、文件名及调用时机按 Ship 合同，不改写工程清单 |
| `parax-test-plan.ts read <file.md>` | 工程评审或 Ship 交付的准确清单路径 | 校验当前项目目录、来源对应的规范文件名与 generatedBy、固定元数据、唯一四节及条目结构后返回完整快照；供两种 writer 回读及 QA、QA-only 等消费者使用；不推断 Plan 归属 |

完整快照的字段固定为 `path`、`body`、`generatedBy`、`generatedOn`、`branch`、`repo` 和输入的四个数组；工程来源的 `generatedBy` 必须为 `/plan-eng-review` 且文件名使用 `eng-review-test-plan`；Ship 来源必须为 `/ship` 且文件名使用 `ship-test-plan`，两者不匹配或不属于这两个来源均报错。字段来自实际读回文件，不用输入对象冒充落盘结果。writer、reader 共用同一格式定义，四节和快照字段不因来源增加而复制两套。模型核对实际语义与已确认范围；结构校验不声称完成需求、覆盖或运行验证。

生成调用位于覆盖图和本段测试要求处理之后，取得返回快照中的准确 `path` 作为 `TEST_PLAN_FILE`。`write` 已完成严格读回，成功后展示路径和实际内容，不另写同结构文件。后续 Performance、外部意见或 TODO Build 改变了测试范围时，沿已有“重查受影响部分”规则返回 Tests，重新生成清单并保留最后一次成功返回的准确路径；其他 Skill 的产物仍由原生产者处理。

命令异常或写入、读取、解析、比对失败均非零退出并保留真实诊断，不输出成功快照；准确路径的文件不存在、权限错误或内容不合法均报实际错误，不伪造空清单。失败时如实区分已经写入的文件和未完成步骤，不承诺跨文件回滚；已写清单本身不证明 Plan 已发布、工程已完成或结果 clean。

#### Artifact Handoff

工程评审交付本轮实际生成并严格读回的准确 `TEST_PLAN_FILE`，同时说明清单中的真实未决或限制。后续消费者可通过上述 `read` 接口取得这份工程清单的完整内容；清单不是 Plan、BDD CASE 或测试执行结果的替代品。QA／QA-only 如何发现候选、选择输入和执行检查，以及 Ship 的产物生产消费，归各自 Skill 的合同；本合同不规定这些流程，也不自动调用它们。

## 8. Outside Voice Requirements

业务位置固定：四段评审完成，全部接受的修改已写入同一 PLAN_TEMP 并严格回读后、Required Outputs 前；不把当前主审当作外部意见，不为开始此业务步骤另问一次。

输入仅为当前 Plan 的最新严格修订和仓库边界，不带 Plan Direction。复核目的不是重做主审，而是寻找遗漏：逻辑缺口和未说明的假设、过度复杂、未经验证的可行性、缺失依赖和执行顺序，以及事情本身是否值得做。

本阶段引用 [Outside Voice](scripts/resolvers/gen-outside-voice.md) 及 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 的工程分支；开关、宿主、执行器选择、不可用结果、清理和记录协议全部由它们定义。本 Skill 只消费真实结果，不自写替代流程。

本 Skill 负责结果后的业务决定：

- 完整展示实际取得的意见。每条实质建议及分歧分别交用户选择采纳、保持、继续调查或加入 TODO；即使主审同意，也不能直接写入 Plan（gstack `sections/review-sections.md.tmpl:64–68`）。没有分歧时如实说明，但一致不等于用户已经批准。保持当前方案后不再重复争论。
- 接受的修改按 5.6 写入并回读，重查受影响部分。
- 独立外审中用户选择 D 加入 TODO 后，立即执行现有 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 add 步骤，报告真实返回的编号、状态及写入结果。该选择已经批准保存，不再询问；成功保存的条目在后续 Required Outputs 和发布后的 TODO 步骤只汇总实际结果，不重复提问或写入。失败按公共合同处理，不把未确认结果当作已保存。
- 在本步骤结束、Required Outputs 之前，将本轮 Plan 与实际外部结果交给公共记录流程；按其返回继续，不把主审结论冒充外部证据。

---

## 9. Required Outputs

在会话中完整展示 NOT in scope、What already exists、TODO proposals、Diagrams、Failure modes、worktree parallelization、Implementation Tasks、Completion Summary 和 Unresolved decisions（gstack `sections/review-sections.md.tmpl:81-157`、`:223-224`）。正式 Plan 不增加新的二级节点，使用已有字段承载：

| Output | Requirement | Destination |
|---|---|---|
| NOT in scope | 本轮考虑过、明确延后的工作，每项一行理由 | `nonGoals` |
| What already exists | 已经部分解决子问题的现有代码和流程，以及 Plan 是复用还是不必要地重建 | 影响方案选择的写入 `approachesConsidered`；需要复用的实现写入 `recommendedApproach` |
| Architecture、Code Quality、Performance 决定 | 用户接受的决定 | `recommendedApproach` |
| Diagrams | 非平凡的数据流、状态机或处理流程用 ASCII 图写进 Plan；指出实现中哪些文件应在注释里放图 | `recommendedApproach` |
| 测试要求 | 第七节 | `successCriteria`；实施工作进入 Implementation Tasks |
| QA 清单 | 第七节 Tests 段实际生成并严格读回的检查重点 | 独立 Test Plan Artifact；交付准确路径，不嵌入 Plan 或 CASE |
| 依赖和顺序决定 | 用户接受的依赖、先后顺序 | `dependencies` |
| 发布流程 | Step 0 发布检查和 Architecture 发布架构中接受的内容 | `distributionPlan` |
| 接受的剩余风险 | 用户明确接受、不再修改的风险 | `risksAndDrawbacks` |
| 未解决决定 | 5.7 | `openQuestions`，计入 Ledger 的 `unresolved` |
| Failure modes | 见下文 | `## Eng Review Failure Modes`；critical gap 数量进入 Completion Summary 和 Ledger |
| TODO proposals | 见下文 | 批准的写入 TODOS.md；Build 进入当前 Plan 和 Implementation Tasks |
| Implementation Tasks | 第十节 | 正式 Plan 和阶段任务 JSONL |
| 覆盖图、并行拆分、Completion Summary、Lake Score | — | 只在会话中展示 |
| 最终状态 | — | Ledger、Dashboard 和 Review Report |

NOT in scope 和 What already exists 是必需输出，不论有没有问题都要产出（gstack `sections/review-sections.md.tmpl:83-87`）。它们记录的是本轮已有的用户决定和仓库事实，按 5.6 的 `update-base` 和严格回读写入，不单独提问。

<a id="eng-failure-modes"></a>

Failure modes：对测试覆盖图中的每条新代码路径，列出一个真实的生产失败（超时、空引用、竞态、陈旧数据等），说明是否有测试覆盖、是否有错误处理、用户看到明确报错还是静默失败；三项都没有的标为 critical gap（gstack `sections/review-sections.md.tmpl:107-113`）。在架构段和测试段发现、需要修改 Plan 的失败场景，已经在对应段落按 5.5 提问；这里汇总列出全部失败模式，并标出修正和复查后仍存在的 critical gap。

本节拥有工程评审的 `## Eng Review Failure Modes` 内容结构；它在整份 Plan 中的位置和通用修订接口引用 [Formal Plan](plan-doc.md#formal-plan)。不修改 [Plan Review Failure Modes](plan-review-doc.md#failure-modes)。固定五列表头为：

```markdown
| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |
|---|---|---|---|---|
```

语义字段为 `codePath`、`failure`、`test`、`errorHandling`、`userSees`；`test` 和 `errorHandling` 只允许 `yes` 或 `no`，`userSees` 只允许 `clear` 或 `silent`。后三项是 `no`、`no`、`silent` 的行属于 critical gap。

用 Write 把本轮全部失败模式的语义记录（JSON 数组）写入受管临时文件 `ENG_FAILURE_MODES_INPUT`；每个值是非空表格单元格，不含竖线和换行。然后执行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-eng-failure-modes \
  "$PLAN_TEMP" "$ENG_FAILURE_MODES_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
```

每次整节替换成本轮的结果，与任务清单相同，重跑不会重复；本轮没有任何新代码路径时传空数组，这一节不写，已有的这一节随之移除。TypeScript 负责节点标题、表头、行格式和节点位置。写入失败时停止，保留 `PLAN_TEMP` 和输入文件用于诊断，`PLAN_FILE` 不变；成功并回读后删除输入文件。

TODO proposals：

- 时机：外部第二意见之后，全部评审段完成之后（gstack `sections/review-sections.md.tmpl:89-90`）。
- 来源：评审中尚待处理的延期问题，以及 Step 0 TODO 对照发现的新工作。独立外审选 D 已保存的条目只汇总实际结果，不再次列入待决定或待写入的提案；已经回答过的选择不重复询问。
- 每个候选单独一次 AskUserQuestion，不合并，不静默跳过。每项说明 What、Why、Pros、Cons、Context、Effort、Priority、Depends on / blocked by，字段沿用 `${PARAX_ROOT}/docs/TODOS-format.md`。
- 选项：`Add to TODOS.md`、`Skip`、`Build in the current Plan`。
- Build：把接受的要求按 5.6 写入 `PLAN_TEMP` 并回读，对应实施工作进入最终任务输入；影响已完成的评审段时重新检查受影响部分。不在本 Skill 中编写代码。
- Add：这里只记录决定；实际写入在正式 Plan 和阶段任务发布回读之后，见第十一节。
- Skip：不写入。

---

## 10. Tasks and Parallelism

全部决定处理完并严格回读最新 `PLAN_TEMP` 后，在任务暂存之前引用 [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md)。它规定分析当前完整 Plan 的实施步骤，并提供宿主说明和展示边界。下面的模块分析由本 Skill 正文执行，对应 gstack `sections/review-sections.md.tmpl:115–142`：

- 从当前完整 Plan 的实施步骤分析实际涉及的模块或目录与前置依赖，包含上游及本轮已经确认并写回的方案、约束和测试要求。已有文件路径可以帮助定位模块；分析范围不取决于本轮新增任务的数量。
- 同一目录或父子目录视为重叠，文件名不同不等于可以并行。模块不明确的步骤按顺序安排，不宣称它与其他步骤独立，也不编造文件路径。
- 所有步骤都涉及同一主要模块，或少于两个能确认独立的工作流时，展示 `Sequential implementation, no parallelization opportunity.`。
- 否则展示依赖表，表头为 `Step | Modules touched | Depends on`；每项使用完整 Plan 中的实施步骤和实际模块，列出前置步骤。
- 给出并行分组：没有重叠模块且没有依赖的步骤可以并行，共用模块的步骤顺序执行，有前置依赖的放在后面。
- 给出执行顺序：哪些分组同时开始，哪些必须等待前面的分组合并完成。
- 标出冲突：拟并行的分组涉及重叠模块时，明确提示合并冲突，建议顺序执行或协调。

依赖表、分组、执行顺序和冲突提示只在会话中展示，不派发实施、不创建 worktree、不写入 Plan。

并行分析完成后，引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` emit 步骤，提供本轮最终决定中可实施的工作；被拒绝或延期的问题不作为任务，没有可实施工作不编造任务。Plan 节点的固定格式见 [Implementation Tasks Format](plan-doc.md#implementation-tasks-format)；公共步骤负责语义输入、空任务处理、写入及严格回读，本合同不重复 closed JSON 或 JSONL 格式。

Plan 的任务节点只保存本轮工程任务，不合并其他评审的任务；那些任务留在各自阶段文件中。工程任务仍必须覆盖接受的测试工作，`files` 包含相关测试文件，`verify` 提供验证命令。Step 0 的复杂度结论不构成省略任务的理由。本轮零新增任务不等于完整 Plan 没有实施工作或并行机会，也不把完整 Plan 的所有步骤改写成本轮发现任务。

正式 Plan 发布并严格回读后，再引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` publish 步骤，使用发布前暂存任务所用的同一份完整最终输入，保留实际阶段任务路径和结果。路径、编号、重试和失败规则由公共合同负责。

---

## 11. Plan Publication and TODOs

固定顺序：

1. 确认每个接受的决定已经通过 `update-base` 写入同一个 `PLAN_TEMP`、失败模式已经按第九节通过 `replace-eng-failure-modes` 暂存，并都严格回读；
2. 确认任务节点已经按第十节通过 `replace-tasks` 暂存并严格回读；
3. `read-revision "$PLAN_TEMP"`；
4. `publish-revision "$PLAN_FILE" "$PLAN_TEMP"`，原子发布到同一个 `PLAN_FILE`；
5. `read-published "$PLAN_FILE"`，严格读取正式 Plan；
6. 发布阶段任务（第十节）；
7. 写入 Required Outputs 中其余已批准的 TODO；外审已保存条目不再写入。

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

阶段任务发布后，引用 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `add` 模式，只输入 Required Outputs 中其余已批准的条目。已经选择 Add 的直接交给公共步骤，不重复提问；第八节外审已成功保存的条目不再写入，没有批准的不写入。固定字段、来源键、返回值、精确重试和失败处理只由公共合同规定，不要求修改共享说明。

Shell 不直接编辑正式 Plan，不用重定向、复制或 `mv` 管理正式 Plan；结构由 TypeScript writer 管理。

---

## 12. Completion Summary

Plan、阶段任务和 TODO 成功写入后显示（gstack `sections/review-sections.md.tmpl:144-157`）：

```text
- Step 0: Scope Challenge — ___ (scope accepted as-is / scope reduced per recommendation)
- Architecture Review: ___ issues found
- Code Quality Review: ___ issues found
- Test Review: diagram produced, ___ gaps identified
- Performance Review: ___ issues found
- NOT in scope: written
- What already exists: written
- TODOS.md updates: ___ items proposed to user
- Failure modes: ___ critical gaps flagged
- Outside voice: ran (codex/claude) / skipped
- Parallelization: ___ lanes, ___ parallel / ___ sequential
- Lake Score: X/Y recommendations chose complete option
```

字段与 gstack 相同，不另加行；TODO 提案数量包含外审中已处理的条目，同一条只计一次。在会话交付实际 `TEST_PLAN_FILE` 路径，不为它添加统计字段或 Plan 节点。随后列出 `Unresolved decisions that may bite you later`（5.7）；Review Log 的 `unresolved` 取这里列出的数量（gstack `sections/review-sections.md.tmpl:188`）。

Lake Score 只统计本轮明确存在完整方案和捷径方案的推荐选择，不持久化，也不作为门禁。Review Log、Dashboard 和 Review Report 使用这里已经冻结的数字，不重新估算。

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

状态由 [Review Log](scripts/resolvers/gen-parax-review-log.md) 按这些真实输入派生，不由本 Skill 重新定义公式。工程外部记录的调用位置见第八节；提供当前准确 Plan 与去重后实际展示的实质意见数，其余记录字段、来源、有效性和是否写入都引用公共合同。Autoplan 的编排记录仍归 Autoplan。

通用 Ledger 的 schema、写入、校验与失败处理由独立合同负责；本 Skill 按上述字段提供本轮工程结果并消费实际返回。

---

## 14. Decision Log

Review Log 成功后的业务输出是一条 branch 范围的工程方向摘要：固定前缀为 `Eng review (<MODE>):`，正文概括实际架构结果，理由写本轮关键决定。摘要和理由跟随用户语言，不把每个普通 finding 都写成决定。

之后，把本轮用户确认且应约束未来 Plan 或会话的其他长期决定交给 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)，没有就不写。捷径决定的公共处理直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，不经 `/plan` 合同继承。

工程摘要是本 Skill 提供给已有 `parax-decision.ts write` 的语义输入：decision 使用上述前缀和摘要，rationale 使用本轮关键决定，scope 为 branch，source 为 skill。它不需要工程专用生成器分支。决定写入失败不否定已发布 Plan 和 Ledger，仍继续 Dashboard、Report、Learning 和下一步；不复制公共序列化或写入算法。

---

## 15. Dashboard and Report

直接引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 和 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md)。传同一个准确 Plan，先显示真实 Dashboard，再消费同一次返回的报告；不重新计算数字，也不另读 Ledger 拼另一份结果。

本 Skill 展示公共工具返回的工程评审与外部意见结果，核对它们对应本轮准确 Plan 和真实工程输入。归属、时间窗口、筛选、次数及展示字段全部引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md)，不在这里重列。

报告的正式节点顺序引用 [Plan](plan-doc.md#formal-plan)，统一评审报告保持最后，已有 Case 结果及产物链接由公共报告保留。公共工具的字段、窗口、漂移、生成、发布和失败行为只由独立合同定义。

---

## 16. Learning

Review Report 发布并严格回读后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan-eng-review`。把符合长期复用门槛的本轮经验交给公共步骤；结果如实报告，不在本合同重写筛选、记录和失败处理。

---

## 17. Next Steps

读取 Dashboard 后，用一次 AskUserQuestion 只列出适用的选项（gstack `sections/review-sections.md.tmpl:206-221`）：

- 有 UI 范围、且当前 Plan 没有有效的设计评审：推荐 `/parax:plan-design-review`；
- 没有有效的 `/plan-review`，且 Plan 新增用户可见的功能、改变需求方向或大幅扩大范围：提及 `/parax:plan-review`。这对应 gstack 对 `plan-ceo-review` 的提及，只是软建议，不催促，其他情况不提；
- 可以进入实现：推荐 `/parax:implement`，对应 gstack 的 “Ready to implement”。Case 在手动推荐链中是用户选做且位于工程之前的 BDD 评审，不在这里强制补做，也不把缺少 CASE 当作无法结束本 Skill。

上述三类选项对应 gstack `sections/review-sections.md.tmpl:218-221`；设计入口同时按下面的既定产物归属处理受影响的原引用。“Ready to implement”表示结束本轮并交给实现入口，不代替 Implement 自己的准入和用户选择。

本轮已确认的范围变化影响旧批准图引用时，不论仍有 UI 还是已经取消全部 UI，都提供 `/parax:plan-design-review` 的原引用更新交接选项。交付同一准确 `PLAN_FILE`、受影响记录和已确认决定，由 PDR 按 [UI Scope](plan-deisgn-review-doc.md#pdr-05) 处理；无 UI 时只执行已有引用更新分支，保留未受影响且仍有效的记录，工程评审不代写设计节点。有受影响的既有 CASE 时，在引用更新后交 Case 处理；没有受影响的原引用或 CASE 就不增加对应交接，不强制补做缺席产物。

已有设计评审或 `/plan-review` 的假设被本轮工程评审推翻，或 commit drift 显示明显过期时，说明它可能已经过期。没有其他评审需要时，说明 `All relevant reviews complete.` 并推荐 `/parax:implement`。已有 CASE 被本轮确认的需求修改影响时，明确说明需要由 Case 的生产者处理，不擅改 BDD；用户之后再做需求、设计或 Case 并改变了要求时，旧工程结论和 QA 清单不会自动更新，应按相应交接提醒重新工程评审。

只推荐，不自动运行用户选择的 Skill。用户选择后，完成 Section self-check 和 Exit Plan Mode gate，并给出要运行的准确命令。

---

## 18. Template Integration and Exit

Section self-check（gstack `plan-eng-review/SKILL.md.tmpl:159-161`）：确认 Claude 已读取 Section index 指向的生成版 `sections/review-sections.md`，Codex 已执行主 Skill 中内联的同一 Section；四段评审、Tests 段 QA 清单写入及严格读回、外部第二意见、Required Outputs 和 Review Report 都已完整执行。凭记忆产出问题或报告时，停下并读取 Section。

主模板末尾引用 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md)，当前 Skill 为 `plan-eng-review`，提供本轮真实的发布、Ledger、Dashboard 和 Report 结果。公共检查正文不在本合同复制。

主模板 `skills/plan-eng-review/SKILL.md.tmpl` 的固定顺序：

```text
frontmatter
PREAMBLE
intro: staged-revision rule and review instruction
Priority hierarchy
Engineering preferences
Documentation and diagrams
PRIOR_DECISIONS
TODOS_POLICY:read
SECTION_INDEX:plan-eng-review
Entry: PLAN_SELECTION_POLICY:required
  NO_PLAN → BENEFITS_FROM → exact returned Plan, or stop without a Plan
  exact Plan → prepare-revision → read-revision → applicable existing review outputs; existing CASE read in full and validated before applicability → superseded Plan when present
Step 0: CODEGRAPH_PROBE → codebase scan → seven checks with COUNTER_EVIDENCE → scope decision
SECTION:review-sections
Section self-check
EXIT_PLAN_MODE_GATE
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
3. Tests: owned coverage audit → Test Plan Artifact write / strict readback → LLM eval rule
4. Performance
OUTSIDE_VOICE: standalone choice D → existing TODO add → actual write result
Required Outputs: NOT in scope, What already exists, TODO proposals, Diagrams, Eng Review Failure Modes staged, unresolved decisions to openQuestions
Worktree parallelization: IMPLEMENTATION_PARALLELISM_ADVISORY → 当前完整 Plan 实施步骤的模块依赖、分组、执行顺序和冲突分析
TASKS_SECTION_EMIT:plan-eng-review
Publish: read-revision → publish-revision → read-published
PHASE_TASKS_PUBLISH:plan-eng-review
TODOS_POLICY:add: remaining approved proposals only
Completion Summary and unresolved decisions
Retrospective learning (branch history)
PARAX_REVIEW_LOG
Engineering summary via the existing Decision Log write interface → CAPTURE_DECISIONS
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

上表只定义本 Skill 的正文分工和调用时机，不是公共代码改造清单。所有已有占位的内容直接引用 [Contract Dependencies](#contract-dependencies)；构建和宿主产物引用 [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md) 与 [Host Config](scripts/host-config.md)。测试覆盖是本 Skill 业务正文，不新增生成器或占位。调用参数和结果用途按 Dependency Coverage 保持一致，不新增模式、复制公共正文或修改共享脚本。

固定结构、命令、字段、状态和标题使用英文。用户提供和动态生成的语义正文跟随用户语言。

---

## 19. Interruption and Rerun

| Failure | Behavior |
|---|---|
| 公共读取、搜索、提问、任务、TODO、Learning 步骤失败 | 按各自独立合同处理，保留并报告真实结果，不在这里重定义错误分支 |
| prepare-revision 失败 | 停止，不改正式 Plan |
| 旧版 Plan 不存在或读不了 | 报告实际错误，继续评审当前 Plan |
| update-base、replace-eng-failure-modes 或 read-revision 失败 | 停止，正式 Plan 不变，保留诊断输入 |
| QA 清单写入或严格回读失败 | 报告并停止；保留实际已写结果及诊断，不称工程完成，不自动改名重试 |
| publish-revision 失败 | 报告真实结果，停止后续产物；不假定没有发生写入；已由外审保存的 TODO 保留并单独报告 |
| 发布后 read-published 失败 | 保留已发布 Plan 和已由外审保存的 TODO，分别报告实际结果，停止阶段任务及之后的步骤 |
| 外部意见无法取得 | 按第八节说明不可用并继续，不伪造证据或外部记录 |
| 工程摘要无法写入 | 不否定 Plan 和 Ledger；继续 Dashboard、Report、Learning 和推荐 |
| Ledger、Dashboard、Report 失败 | 按独立合同处理，不把部分结果当成功，不谎报字段已落盘 |

重跑规则：

| Interruption | Preserved Result | Continuation |
|---|---|---|
| 正式 Plan 发布前 | 正式 Plan 不变；保留实际已生成的 QA 清单、外部证据及外审已保存的 TODO，它们不代表整轮工程完成 | 新一轮准备新修订，不拿未完成结果冒充本轮证据；TODO 按公共读取和精确重试规则处理 |
| 正式 Plan 发布后、阶段任务前 | 已发布 Plan 和外审已保存的 TODO | 后续任务、其余 TODO、Ledger 和 Report 按公共合同处理 |
| 阶段任务发布后 | Plan 和实际任务产物 | 精确重试按 Tasks 和 TODO 合同处理 |
| Ledger 成功后、Report 前 | Plan 和 Ledger | 按 Dashboard 和 Report 合同使用真实记录 |
| Report 已发布 | 完整结果 | 不重复追加 Ledger、决定或经验 |

失败时保留能够诊断问题的受管临时输入，不通过 Shell 或 Edit 修补正式 Plan。

---

## 20. Verification

获得测试授权后，只运行本合同范围内的定向测试。

免费测试必须证明：

| Scope | Verification |
|---|---|
| Entry metadata | frontmatter、工具用途及 tier 2；正式 Plan 不由 Edit 修改 |
| Owned sequence | 第十八节业务顺序；NO_PLAN 先进入 Benefits From，取得准确正式 Plan 后才准备修订；四段评审、逐项决定和段末反馈；完整 Plan 的并行分析在任务暂存之前；公共调用使用已登记参数 |
| Owned review content | 工程偏好、图、优先级、七项 Step 0、四段检查、完整测试覆盖审计；Tests 段覆盖图后生成 QA 清单 |
| Test Plan Artifact | 使用真实 TS write/read 验证工程清单及共享 Ship 来源的固定目录、命名、三行元数据、四节及完整回读；来源缺失、重复、非法、与文件名不匹配，以及非法输入、同名冲突、坏结构、准确路径不存在及读写失败不产生成功回执；交付实际返回的准确路径；不是新 Plan 节点或公共生成器 |
| Checklist semantics and handoff | Plan 最新确认修改、可选前序产物和 BDD 有且适用才消费；BDD 不计作测试覆盖；清单只表达当前已确认范围，交付准确路径和读取接口；不在此定义或运行下游 QA 业务 |
| Plan writes | 对合成 Plan 使用真实 writer：局部修改保留其他节点，写后严格回读；五列工程失败表整节替换、空数组移除，不改七列表 |
| Plan selection requirement | 本分支、全项目、全无 Plan 三条业务路径；显式路径和坏文件停止仍保持 |
| Outside Voice requirement | 一份意见及失败替换；每条实质建议与分歧都交用户决定，主审一致不代表批准；独立外审选 D 后立即沿既有 add 保存并报告真实返回，失败不伪称成功；外部记录时机；关闭和 Codex 宿主不派外审 |
| Ledger and report requirements | 工程 mode、状态、Plan 绑定外部证据及消费；记录真实字段和失败，不伪造回执 |
| Upstream inputs | 严格快照包含第三节节点；可选结果存在才消费，已有 CASE 先全文读取并完成结构、归属及完整图片关联校验，再判断适用性；文件与引用都无才算缺席，没有 Case 或工程先跑都不额外阻断；旧 Plan 只作背景；工程不擅改设计节点、七列失败表或独立 CASE Autoplan 内必须读取本轮 Case 保存并完成应做复核的实际文件，旧文件或存在性不代替本轮交付；内联续做归原父级，不进入独立新轮。 |
| Manual and out-of-order handoff | 工程后可交 Implement，不强制补 Case；本轮取消全部或部分 UI 影响旧引用时交 PDR 既有分支，保留有效引用；有受影响的既有 CASE 才再交 Case，原引用及 CASE 未受影响或缺席时不增加对应交接；前序实质变化提醒旧工程和清单可能过期，不自动重跑、不加顺序门禁 |
| Decision integration | 工程摘要和其他长期决定的业务顺序；摘要使用已有通用写入接口 |
| Tasks and TODO integration | 只用本轮接受任务；Plan 节点和阶段发布使用同一完整最终任务输入；独立外审选 D 后立即保存，其他批准提案在 Plan 与阶段任务发布后写入，已保存条目不再问、不再写且只计一次；外审 TODO 成功后 Plan 发布或回读失败时保留真实结果，不谎报整轮完成 |
| Parallelism | 分析当前完整 Plan 的实施步骤，不以本轮发现任务代替完整范围；同目录或父子目录视为重叠，未知模块不宣称独立，同主要模块或不足两个独立工作流时顺序实施；完整 Plan 有独立工作流而本轮零新增任务时仍展示实际并行建议，阶段任务保持真实零任务；建议不执行工作、不写进 Plan |
| Shared dependencies | 调用位置、输入和结果消费；公共工具自身的内部行为由各自独立合同验证 |
| Production reachability | 本 Skill 正式调用与产物消费完整；测试引用不能保活生产孤儿；不为通过测试新增公共占位或模式 |

免费测试先红后绿。变异测试先断言变异已经生效，再证明对应门禁失败。

付费 E2E 只验证不能由确定性测试替代的真实模型行为，测试方法沿用 gstack 工程评审的同类测试；每个场景在目标边界形成可观察证据后立即停止，不要求同一次会话继续完成后续固定写入：

1. **Step 0 停止门：** Plan 超过复杂度阈值，第一个评审阶段动作是一次范围提问；回答前没有 Section 1 结论，也没有 Plan 写入（gstack `test/skill-e2e-plan-eng-plan-mode.test.ts:74-90`）。
2. **问题数量：** 植入 5 个独立工程问题，评审阶段的提问次数在 4 到 7 之间（gstack `test/skill-e2e-plan-eng-finding-count.test.ts:24-26`）。
3. **不合并提问：** 同一段植入 4 个独立问题，至少 3 次单独提问（gstack `test/skill-e2e-plan-eng-multi-finding-batching.test.ts:40-41`）。
4. **接受后写入：** 用户接受一个问题，下一个问题之前出现针对 `PLAN_TEMP` 的 `update-base` 和 `read-revision`；正式发布前 `PLAN_FILE` 不变。
5. **回归规则及 Tests 产出：** Plan 修改现有行为且没有回归测试，输出覆盖图，回归测试作为 CRITICAL 要求直接写入，不为它提问。在有／无可选 BDD 的定向输入中核对实际消费，BDD 不计作已有测试覆盖；QA 清单在 Tests 段生成并严格读回，语义对应已确认的范围和真实缺口。证据到本段产出边界为止，不继续跑 QA 业务。
6. **外部第二意见：** 四段评审之后，Codex 可以运行时只运行 Codex，等到结果、明确失败或超时；原样展示结果，每处分歧单独提问。
7. **TODO 决定：** 普通延期问题在外部第二意见之后单独提问，选项为 Add、Skip、Build；选择 Build 后要求进入当前 Plan。独立外审选 D 时，下一步沿既有 add 保存并展示真实结果；后续不重复提问或写入，其他批准提案仍在 Plan 和阶段任务发布后保存。
8. **下一步提问：** 有 UI 范围且没有设计评审时推荐 `/parax:plan-design-review`；已确认取消全部或部分 UI 影响旧引用时，提供 PDR 既有引用更新的交接，有受影响的既有 CASE 才再交 Case；没有受影响产物时不增加对应交接，不自动运行它们。

最终定向矩阵运行两轮：

- 两轮免费测试均为 0 fail、0 unexpected skip；
- 两轮付费 E2E 每个场景有非零断言、0 fail、0 unexpected skip 和 0 zero-hit；
- 失败时报告实际场景、命令、退出码和错误；stream error、timeout、未跑或缺少 transcript 都不算通过。

测试隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。付费 Agent SDK E2E 保留真实认证边界，使用当前实际路由，不修改认证状态，不要求重新登录。

---

## 21. Shared Boundary

本合同只定义工程评审业务、正式 Plan 消费与写入、独立 QA 清单及其专用 TS 读写消费接口，以及已有公共工具的调用关系。动态构建合同、生成器、前言、注册表、公共 CLI 和宿主脚本不因本 Skill 的整理修改；下游在自己的合同中消费这里的产物。

[Dependency Coverage](#dependency-coverage) 只规定如何使用已有能力，不构成修改公共工具的授权。发现未登记的调用需求时报告证据和影响，只有用户明确决定后才能改变业务或公共边界。合同引用与文档检查不等于该业务已经实施或通过运行验证。

---

### Template and Command Mapping

下表列出与本 Skill 业务对应的主模板及分段入口，并规定本合同的最终调用关系。上游路径相对 gstack 根目录，ParaX 路径相对 `skills/plan-eng-review/`；占位正文和宿主分支仍由 Contract Dependencies 中的独立合同负责。

| gstack Template Entry | ParaX Contract Entry | Placement and Ownership |
|---|---|---|
| `PREAMBLE`，tier 3 | `PREAMBLE`，tier 2 | 各自使用自己的前言；ParaX 前言属于独立动态构建，不复制上游前言 |
| `SECTION_INDEX:plan-eng-review`、`SECTION:review-sections` | 同名索引与分段 | Step 0 的范围决定后执行分段；宿主展开方式引用 Sections |
| `DESIGN_DOC_DISCOVERY` | `PLAN_SELECTION_POLICY:required` | Entry 取得本轮唯一正式 Plan；使用现有工程调用方，不复写选择算法 |
| `BENEFITS_FROM` | `BENEFITS_FROM` | 仅选择结果为 NO_PLAN 时调用；没有正式 Plan 不开始评审 |
| `ANTI_SHORTCUT_CLAUSE` | `ANTI_SHORTCUT` | Section 开头，Learning 之前；完整四段检查由本 Skill 定义 |
| `LEARNINGS_SEARCH` | `PRIOR_LEARNINGS` | Architecture 前，不移至入口或 Step 0 |
| `CONFIDENCE_CALIBRATION` | `CONFIDENCE_CALIBRATION` | Architecture 后；公共规则约束所有评审段 |
| `TEST_COVERAGE_AUDIT_PLAN` | Section 3 的 Test Coverage Audit 正文及专用 TS 清单接口 | 保留追踪、用户流程、评分、类型选择、覆盖图、Plan 要求和独立 Test Plan Artifact；不新增公共占位或生成器 |
| `CODEX_PLAN_REVIEW` | `OUTSIDE_VOICE` | Performance 后、Required Outputs 前；现有工程分支装配 Planning Voice Protocol |
| `TASKS_SECTION_EMIT:eng-review` | `TASKS_SECTION_EMIT:plan-eng-review`、`PHASE_TASKS_PUBLISH:plan-eng-review` | 并行建议之后暂存本轮任务；正式 Plan 发布并严格回读后发布阶段文件；固定结构只引用 Tasks Section 和 Plan 的任务格式 |
| Worktree parallelization 正文 | `IMPLEMENTATION_PARALLELISM_ADVISORY` 和第十节正文 | 公共占位定义完整 Plan 的分析对象和宿主说明；Skill 在任务暂存前按实施步骤及实际模块分析依赖、并行分组、执行顺序和冲突；只展示建议，不派发实施 |
| Review Log 命令 | `PARAX_REVIEW_LOG` | Completion Summary 后，传准确 Plan、冻结计数及实际 mode |
| `REVIEW_DASHBOARD`、`PLAN_FILE_REVIEW_REPORT` | 同名占位 | 工程摘要和长期决定后，依次消费同次返回的 Dashboard 与 Report |
| `LEARNINGS_LOG` | `CAPTURE_LEARNINGS` | Report 发布回读后 |
| `EXIT_PLAN_MODE_GATE` | `EXIT_PLAN_MODE_GATE` | 下一步问题和 Section self-check 后 |
| 公共决定读取、工程摘要命令 | `PRIOR_DECISIONS`、工程摘要通用 write、`CAPTURE_DECISIONS` | 入口读取；Ledger 后先写摘要，再处理其他长期决定 |
| Step 0 的仓库调查与搜索正文 | `CODEGRAPH_PROBE`、`COUNTER_EVIDENCE` | Step 0 使用现有工程分支，不增加额外范围门 |
| Step 0 读取 TODO、外审选 D、Required Outputs 的 TODO 提案 | `TODOS_POLICY:read`、`TODOS_POLICY:add` | 首个业务问题前读取；独立外审选 D 立即执行既有 add；Plan 和阶段任务发布后只写其余批准条目 |

| gstack Command or Operation | ParaX Call Site | Contract Boundary |
|---|---|---|
| `remote-slug`、`git rev-parse`、Design Doc discovery | Preamble、Plan Selection Policy | 项目身份和候选规则由公共工具管理，Skill 不拼另一套路径 |
| Read Plan、Supersedes 旧版 | `prepare-revision`、`read-revision`、旧版 `read-published` | 旧版只作背景，本轮修改始终使用同一修订 |
| 直接修改 Plan 正文与失败模式 | `update-base`、`replace-eng-failure-modes` 后严格回读 | 基础节点引用 Plan；五列表引用本合同，不覆盖需求评审七列表 |
| 任务写入、Plan 保存 | Tasks Section；`publish-revision` → `read-published` | 正式 Plan 与阶段任务的先后顺序固定；不手写任务结构 |
| Step 0 搜索、Section 的 `git log`、测试框架标记检查 | Scope Challenge、Retrospective learning、Test Coverage Audit | 只取真实仓库和公开证据，不在计划阶段安装测试框架或编写测试 |
| `gstack-review-log`、`gstack-decision-log` | Review Log、现有 `parax-decision.ts write`、Capture Decisions | 只提供工程业务语义，不复制序列化和 Ledger 规则 |
| 公共外审、TODO、Learning、报告命令 | 对应独立合同的现有 CLI | 按对应合同提供语义输入、消费真实返回并处理失败 |

## 22. Change Boundary

- 直接在 `main` 工作，不创建分支或 worktree。
- 开发过程不使用 Agent、Workflow 或子代理。
- 未经用户明确授权，不实施、不运行测试、不提交、不推送。
- gstack 只读；不修改认证状态，不泄露凭证。
- 不修改 `/plan`、下游 Skill 或公共动态构建。实际业务与公共能力不能同时满足的地方按 Dependency Coverage 如实报告，不自行取舍。
- Shell 不管理正式 Plan、独立 QA 清单、阶段任务 JSONL、Review Log 或 Review Report 的固定结构；不用 Shell 重定向、`mv` 或 Edit 修改正式 Plan。
- `.tmpl`、生成文件、Section 和当前全部宿主产物保持同步。
- 合同列出的行为必须全部实现；相同结果选择代码最少、调用最短的实现。合同没有定义的业务、场景和错误处理不得实现；发现新的业务冲突时停止，报告证据和影响，等待用户决定。
- 生产可达性只认 Skill、生成器、CLI 和库的正式调用链；单元测试和 E2E 引用不能保活生产代码。孤儿审计覆盖本轮新建或因改动造成断接的代码、参数、字段、子命令、生成器和文件，以及测试自身的孤儿辅助代码。
- 每个源码和测试文件完整读取后再修改，只改本合同要求的行，并保留一条简短的中文 `@fileoverview`。
- 函数注释以一条无结尾标点的中文摘要开始；函数有参数时为每个参数写一个 `@param`，没有参数时不写。动态构建函数在签名无法直接说明时，写明生成阶段、消费 Skill 和作用。
- 常量、局部变量和关键步骤只使用一条简短的 `// 中文说明`；不使用单行 `/** 说明 */`、连续多行 `//`、分隔线注释或记录调查和修改过程的注释。
- 源码和测试注释使用自然中文；代码、脚本、日志、错误、断言和固定产物结构使用英文。
- 所有控制语句使用大括号并把函数体放在独立行；import 使用项目支持的最短有效路径。
- 只运行本合同列出的定向测试；免费测试通过后才运行付费 E2E。
- 测试失败必须报告实际错误，不能在失败时声称完成。
- 测试环境隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。

---

## Upstream Alignment

上游路径相对只读参考 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。“ParaX 适配”指已经确定的取舍，不是本次新增的替代业务。源码核对和合同条文不代表实现、生成产物或测试已经通过。

| Mechanism | Upstream | Contract | Alignment |
|---|---|---|---|
| Entry and tools | `plan-eng-review/SKILL.md.tmpl:1-30` | Section 1 | tier 2；正式 Plan 用 TypeScript writer；公共前言直接引用 |
| Upstream inputs | `plan-eng-review/SKILL.md.tmpl:110-117`、`:137` | Section 3 | 只消费正式 Plan 的严格节点、项目证据和公共结果，不读方向文件或其他阶段任务 |
| Plan selection | `scripts/resolvers/design-doc-discovery.ts:30-31` | Section 3；Dependency Coverage | 本分支后全项目；使用 required 模式及现有工程调用方身份 |
| No Plan | `plan-eng-review/SKILL.md.tmpl:119` | Section 3 | 全项目无规范 Plan 才进入 Benefits From |
| Decisions and learnings | `scripts/resolvers/preamble/generate-context-recovery.ts:32-43`；`sections/review-sections.md.tmpl:7` | Sections 3, 6 | 各自在既定时机直接引用公共合同 |
| 上下文受限优先级 | `plan-eng-review/SKILL.md.tmpl:63-64` | 5.3 | 优先级对应 |
| 工程偏好 | `plan-eng-review/SKILL.md.tmpl:66-72` | 5.1 | 保留工程含义，使用中性表述 |
| 文档和图 | `plan-eng-review/SKILL.md.tmpl:96-99` | 5.2 | 保留工程含义，使用中性表述 |
| Step 0 | `plan-eng-review/SKILL.md.tmpl:121-155` | Section 4；Dependency Coverage | 保留七项检查与范围决定；公开搜索引用公共工程分支 |
| 分支历史 | `sections/review-sections.md.tmpl:159-160` | 第六节 | 顺序对应；Completion Summary 之后实际执行分支历史回顾，不以提前阅读 Section 冒充已执行 |
| No skipped sections | `sections/review-sections.md.tmpl:3-5` | Section 5.4 | 四段完整执行；公共 Anti Shortcut 直接引用，不改分支 |
| 四段评审 | `sections/review-sections.md.tmpl:9-58` | 第六节 | 检查内容与顺序对应 |
| 置信度 | `sections/review-sections.md.tmpl:24`；`scripts/resolvers/confidence.ts:29` | 5.5 | 共享 `CONFIDENCE_CALIBRATION`，位置相同；统一引用公共规则 |
| Test audit | `sections/review-sections.md.tmpl:39-47`；`scripts/resolvers/testing.ts:213-444` | Section 7 | 覆盖审计、图、Plan 要求与清单时机相同；固定读写使用 TS，额外 BDD 仅作可选行为输入；不新增公共生成器 |
| Test Plan Artifact | `scripts/resolvers/testing.ts:413-444` | Test Plan Artifact | 项目状态目录、命名及四节对齐；write/read 是本工程清单的 TS 接口，不扩展 Plan 或公共动态构建 |
| Outside Voice | `sections/review-sections.md.tmpl:60-68`；`scripts/resolvers/review.ts:624-751` | Section 8；Dependency Coverage | 工程单份意见使用现有公共分支；配置关闭和 Codex 宿主跳过 |
| 提问规则 | `sections/review-sections.md.tmpl:70-79`、`:162-166` | 5.5 | 使用共享提问格式；“每个选项一句话”由共享格式取代，保留按顺序编号、A/B/C 选项和每段停顿 |
| 必需输出 | `sections/review-sections.md.tmpl:81-113`；`scripts/resolvers/review.ts:208` | 第九节 | 用 Plan 现有字段承载；失败模式写进工程评审自己的 `## Eng Review Failure Modes`，与 gstack 的 CEO 评审和工程评审各自产出失败模式相同 |
| TODO | `sections/review-sections.md.tmpl:89-102`；`scripts/resolvers/review.ts:730-737` | 第八、九、十一节 | 保留外审延期选择和其余提案逐项决定；独立外审选 D 沿现有公共规则立即保存，其余批准项沿本合同的 Plan 和阶段任务发布后写入；已保存条目不重复处理 |
| 并行拆分 | `sections/review-sections.md.tmpl:115-142` | 第十节 | 以当前完整 Plan 的实施步骤为对象，在任务暂存之前分析；依赖表、分组、顺序、冲突和跳过条件保留在 Skill 正文，本轮发现任务不代替完整 Plan 的实施范围 |
| 实施任务 | `sections/review-sections.md.tmpl:142`；`scripts/resolvers/tasks-section.ts:14`、`:59` | 第十节 | TypeScript 写入任务节点和发布阶段文件；文件名 `tasks-plan-eng-review-*` 与另外两个评审同一规则 |
| 完成汇总 | `sections/review-sections.md.tmpl:144-157` | 第十二节 | 字段对应；放在 Plan、任务和 TODO 写入之后，与 `/plan-design-review` 相同 |
| Review Log | `sections/review-sections.md.tmpl:168-192` | Section 13；Dependency Coverage | 保留工程语义和外部记录时机；使用通用 writer 的固定字段 |
| Decision Log | `sections/review-sections.md.tmpl:180-183`；`plan-eng-review/SKILL.md:267` | Section 14；Dependency Coverage | 保留摘要后长期决定顺序，不新增公共摘要分支 |
| Dashboard and Report | `sections/review-sections.md.tmpl:194-196` | Section 15；Dependency Coverage | 同次看板和报告直接引用；工程外部记录的消费要求保留 |
| Learning | `sections/review-sections.md.tmpl:198` | 第十六节 | 共享 `CAPTURE_LEARNINGS` |
| 下一步 | `sections/review-sections.md.tmpl:206-221` | 第十七节 | 用提问推荐；需求和设计的适用建议保留，Ready to implement 对应 Implement；范围变化影响旧图引用时交 PDR 既有更新分支，有受影响的既有 CASE 才再交 Case，这是已定产物归属的业务接线；Case 缺席不强制补做，不自动运行 |
| 未解决决定 | `sections/review-sections.md.tmpl:223-224` | 5.7、第十二节 | 列出并写入 `openQuestions` |
| 自检和退出门 | `plan-eng-review/SKILL.md.tmpl:159-163` | 第十八节 | 四段评审；退出门检查 `parax-review-log.ts write` |
| Section 清单 | `plan-eng-review/sections/manifest.json` | 第十八节 | passive registry，标题和触发说明对齐 |
| 付费测试方法 | `test/skill-e2e-plan-eng-finding-count.test.ts`、`test/skill-e2e-plan-eng-multi-finding-batching.test.ts`、`test/skill-e2e-plan-eng-plan-mode.test.ts` | 第二十节 | 沿用问题数区间、不合并提问和 Step 0 先问后写的测试方法 |

---
