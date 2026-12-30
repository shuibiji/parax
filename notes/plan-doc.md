# Plan Contract

## 1. Scope

`/parax:plan` 调查一项工程需求，确认前提、比较方案；完整草稿按[调用方式](#invocation-boundaries)获准后，发布一份正式 Plan，交给后续规划评审使用。它只产出正式 Plan，不写代码、不搭项目、不调用实现类 Skill。

<a id="contract-relations"></a>

## Contract Relations

本合同拥有正式 Plan 的生产、固定结构及修订接口。公共动态构建只按下表引用，不通过其他 Skill 的合同继承公共规则。

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan Review](plan-review-doc.md) | 评审需求、范围和系统影响 | 消费准确 Plan，写自己的 Failure Modes 和本轮任务 |
| [Plan Design Review](plan-design-review-doc.md) | 评审 Plan 中的设计 | 消费同一正式 Plan，按自身合同处理设计产物 |
| [Plan Case Review](plan-case-review-doc.md) | 手动可选、Autoplan 包含的产品行为用例评审 | 消费同一正式 Plan，保存独立 CASE，并回写用户确认的需求变化 |
| [Plan Eng Review](plan-eng-review-doc.md) | 工程可实施性评审 | 消费同一正式 Plan；已有 CASE 先全文读取和校验，再采用适用内容，写工程失败模式和独立 QA 清单 |
| [Design Consultation](design-consultation-doc.md) | 设计提案生产者 | 只按自己的合同修改设计节点 |
| [Design Shotgun](design-shotgun-doc.md) | 视觉候选生产者 | 只按自己的合同修改 Approved Mockups |
| [Design HTML](design-html-doc.md)、[Design Review](design-review-doc.md) | 设计内容消费者 | 按各自入口读取需要的正式字段，不改变 Plan 发布职责 |

跨合同引用说明产物归属，不自动启动这些入口。独立调用是否启动下一个 Skill 由 Phase 6 的用户选择决定；父流程借用按 [Invocation Boundaries](#invocation-boundaries) 返回原流程。手动顺序见 [Recommended Manual Flow](#recommended-manual-flow)，各入口仍可独立调用。显式选择 Autoplan 时执行 [Autoplan Contract](autoplan-doc.md) 的需求、适用设计、Case、工程编排。

## Invocation Boundaries

下文各 Phase 描述独立调用的完整流程。父流程借用同一 Skill 时，沿调用方已有的权限和交接规则执行：

| Invocation | Execution | Return and ownership |
|---|---|---|
| 独立调用 | 执行本合同完整调查、确认、发布和收尾 | 返回准确 `PLAN_FILE`、完整 `PLAN_SNAPSHOT`；Phase 6 处理下一评审选择 |
| [受管 autopilot](orchestration-doc.md#m4-automatic-modes) 派发新 Plan | 按原话锁定目标。范围内的前提、方案选择和完整草稿接受用 `auto_policy` 代替手动提问与等待；改向、缺权限、风险签字或降低断言时停下交父控，不代签 | 发布核实后交 `planPath`、`change.ui`、`assumptions` 和 `events`，决定逐项附理由，跳过 Phase 6 |
| 父流程借用并发布新 Plan | [Benefits From](scripts/resolvers/gen-benefits-from.md)，以及 [Implement](implement-doc.md#planning-gaps)、[Review](review-doc.md#planning-problems-and-return) 的规划返回，跳过本会话已执行的前言和 Phase 6 Handoff | Plan 仍完成自己的业务确认、发布、经过校验的快照、适用统计、决定和经验步骤；将本次正式引用与快照交回父流程，由父流程按该引用读取并续做 |
| Plan Review／Autoplan 借用需求重梳 | 使用 [Plan Review Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md)；保留父流程同一 `PLAN_FILE`、唯一 `PLAN_TEMP` 和最新严格内容，执行该合同指定的梳理、复核、完整候选及决定步骤 | 接纳候选只表示采用重梳内容，按原规则更新同一工作稿；本次复核统计由公共重梳步骤负责，父流程不重复写；正式发布、决定、经验、退出和交接由父流程负责。父流程接管的前言、历史读取及收尾不在 Plan 中重复执行 |

父流程明确借用时，完整读取 Plan Skill 和必要 Section 不扩大调用权限。加载失败、候选未采用、取消、更新失败或没有所需正式交付时，按所属调用合同返回或停止，如实说明已有结果和未完成步骤。相关旧 Plan 始终只是证据，不替换父流程已经选定的正式目标。

<a id="contract-dependencies"></a>

## Contract Dependencies

本 Skill 规定调用时机、已有模式、语义输入和结果用途。公共前言及全部生成器，包括只供 `/parax:plan` 使用的生成器，其正文、执行方式、错误处理、记录格式和宿主差异均由下列独立合同拥有。

| Contract | Call Site / Input | Result Use |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | 主模板入口，`plan`、tier 2 | 使用公共运行环境和前言规则 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 本轮每个用户决定 | 执行真实决定；不另定问题格式和工具失败分支 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) | 需要恢复上下文或查询以前决定时 | 把返回内容当证据 |
| [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 结束 | 报告本轮真实状态和经验结果 |
| [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md) | 调查和 Phase 2.75 | 为前提和方案提供有来源的证据 |
| [启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose) | 公共入口 | 复用项目身份，不另定项目目录算法 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | HARD GATE 后、Phase 1 前 | 相关有效决定作为调查约束 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | Phase 1，`read` | 判断哪些已知待办与本需求有关，不写 TODO |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Phase 1 列出已有 Plan 后，读取当前项目经验 | 把核实适用的经验用于本轮调查 |
| [Plan Question Format](scripts/resolvers/gen-plan-question-format.md) | Phase 2，已知证据与仍缺的信息 | 收敛工程需求，不替用户选实现细节 |
| [Plan Independent Review](scripts/resolvers/gen-plan-independent-review.md) | Phase 3 后、Phase 4 前，需求、关键回答、前提、外部证据和仓库概况 | 返回证据进入 independentReviewEvidence，并用于方案比较 |
| [Plan Sections](scripts/resolvers/gen-plan-sections.md) | Phase 4.5，已选方案和确认内容 | 填写其十五个语义字段；reviewerConcerns 由 Phase 5 填写 |
| [Sections](scripts/resolvers/gen-sections.md) | 主模板的索引与 plan-writing 分段 | 在 Phase 5 前取得完整分段正文 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | Accept 发布并取得快照后，`plan` | 把本轮长期决定交由 Capture Decisions 按公共规则筛选和记录，再进入 Handoff |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | Section self-check 后，`plan` | 如实报告经验记录结果 |
| [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 构建主模板和分段 | 生成各宿主产物；不在本合同重写构建和安装规则 |

<a id="flow"></a>

## 2. Flow

公共步骤标明调用位置；其工具选择、失败处理、字段和宿主分支直接引用 [Contract Dependencies](#contract-dependencies)。父流程借用按 [Invocation Boundaries](#invocation-boundaries) 执行对应部分。下列发布、发布后记录和恢复分支适用于独立调用及借用新 Plan；需求重梳的统计和候选决定按其公共合同执行。

```text
Preamble → HARD GATE → Prior Decisions → Phase 1（按正式 Plan 命名列出已有计划，不混入其他产物）
  → Phase 2 / Phase 2.5（需求出现时立即查相关 Plan；按公共澄清结果继续或停下）
  → Phase 2.75（用户未要求跳过且允许搜索）
  → Phase 3 前提确认 → Plan Independent Review → Phase 4 方案选择
  → Phase 4.5 综合 → 取得完整 plan-writing 正文（Claude 读取分段；Codex 和 AGY 使用内联）→ Phase 5 Spec Review
  → 展示完整草稿 → 受管 autopilot 按调用边界处理；手动按 Ask User Format 取得发布决定 → Accept / Revise / Restart
      Accept → publish → 正常返回两项成功输出 / Publication Recovery 确认已发布
             → 有有效复核结果才写统计 → Capture Decisions
             → 独立调用：Phase 6 → Section self-check → Capture Learnings → Important Rules
             → 父流程借用新 Plan：跳过 Phase 6 → 自检和适用收尾 → 返回正式引用和快照
      Revise → 修改并重新展示、确认
      Restart → Phase 2
父流程仅借用需求重梳 → 按公共重梳合同执行适用阶段、复核统计及完整候选决定
  → 采用候选后更新同一 PLAN_TEMP 并严格回读 → 返回父评审；发布和收尾归父流程
```

### Branch Paths

```text
只要求计划 → 调查和发布 Plan，不实施
父流程借用新 Plan → 跳过已执行前言和 Phase 6，完成确认、发布和应做记录，返回父流程
父流程仅借用需求重梳 → 按公共重梳合同完成复核、统计及候选决定，采用后更新同一工作稿，返回父评审
借用未完成或失败 → 按所属调用合同返回或停止，保留真实产物和未完成状态
发现正式 Plan → 查询当前项目的 parax_plans，按 plan_key 生成正式引用；工程清单不参与候选选择
需求已写在请求中 → 在首个澄清问题前查相关 Plan
需求由首个回答给出 → 取得需求后立即查相关 Plan
需求澄清 → 引用 Plan Question Format，消费已确认内容与未决项
首次要求跳过提问 → 按公共条件最多补两个关键问题，跳过 Phase 2.75
第二次拒绝提问 → 不再追问，跳过 Phase 2.75，按公共澄清结果继续或停下
用户给出带证据的完整方案 → 跳过澄清提问，仍做 Phase 3 和 Phase 4
相关 Plan 没有匹配 → 继续本轮需求
相关 Plan 有匹配 → 展示重叠，由用户选延续或重开
相关 Plan 查找失败 → 报告错误，不使用旧 Plan，继续
允许外部搜索 → 搜索后把证据送入前提挑战
拒绝搜索或搜索不可用 → 说明并跳过整个搜索阶段
按证据说明常规做法适用或假设失效；缺少合适先例就保留未决前提
前提得到确认 → 三家宿主都可选一次独立复核，外部目标不可用时由用户选择本家全新子代理或跳过，再比较方案
用户不同意前提 → 修订并重做受影响的调查澄清
用户停止前提讨论 → 结束，不发布
独立复核返回结果或没有结果 → 消费公共步骤的真实结果，进入 Phase 4
方案尚未选定 → 停在 Phase 4
Spec Review 有问题 → 修改草稿，最多三轮
Spec Review 无未解决问题 → 结束复核并展示完整草稿
连续两轮出现相同问题 → 停止复核，将剩余问题写入 reviewerConcerns
三轮结束仍有未解决问题 → 停止复核，将剩余问题写入 reviewerConcerns
Spec Review 不可用 → 说明草稿未复核，继续展示
统计输入暂存失败 → 报告原错，跳过统计，继续交接
Spec Review 统计写入失败 → 保留输入并报告错误；仅清理失败 → 保留回执并报告清理错误；均继续交接
完整草稿已展示但尚未取得发布决定 → 按 Ask User Format 停下等待
用户选择 Accept → 冻结已展示内容并发布
用户选择 Revise → 只改指定部分，不重跑 Spec Review，重展完整草稿并再问
用户选择 Restart → 放弃草稿和方向，回到 Phase 2
发布输入或既有 Plan 结构不合法 → 拒绝发布并报告错误
不在 Git 仓库中发布 → 报告 NOT_GIT_REPOSITORY
同分支已有正式 Plan → 写入 Supersedes，旧 Plan 不改
同秒方案编号冲突 → 按发布器规则顺延；耗尽时报错
发布成功 → 保留正式引用和严格快照，写有效复核统计，再记录决定
发布失败 → 报告原始错误，保留实际写入状态，原因解决前不重试
发布结果未确认 → 保留接受内容及真实返回，取得本轮正式引用后才用 read-published 核实
恢复确认本轮完整 Plan → 使用严格快照，只续未完成步骤，不重新发布或重放已确认记录
恢复时正式引用、归属或内容未确认 → 停止，不把最新记录当作本轮结果，不宣称未写入或成功
确认未写入且原因已解决 → 按原接受内容重试发布
发布后的决定记录返回 → 独立调用继续 Handoff；借用新 Plan 完成应做收尾后返回父流程
spawned 交接 → 只推荐 autoplan 后结束
交互交接选择评审 → 按当前宿主已有调用方式启动所选评审
交互交接选择先不跑 → 结束
分段正文未完整取得 → 先按宿主方式取得全文；无法取得按所属调用合同处理，不凭记忆执行
结束 → 回顾经验并报告实际完成状态
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只要求计划 | 调查和发布 Plan，不实施 | HARD GATE | 没有代码、脚手架或实现类 Skill 调用 |
| 父流程借用新 Plan | 完成新 Plan 后返回原流程 | Invocation Boundaries；跳过已执行前言和 Phase 6，保留确认、发布、经过校验的快照及应做记录 | 返回正式引用与完整快照，不启动推荐链，不重新扫描替换来源 |
| 父流程仅借用需求重梳 | 采用候选后返回原评审 | 公共重梳合同指定步骤及统计；同一 PLAN_FILE、PLAN_TEMP | 候选接纳不冒充发布；不补执行父流程接管的历史读取、发布和收尾；父流程不重复写重梳统计 |
| 借用未完成或失败 | 按所属调用合同返回或停止 | 保留真实产物，说明失败步骤和未完成内容 | 不把加载失败、未采用候选、取消或缺交付说成完成 |
| 正式 Plan 候选 | 只查当前项目的 `parax_plans` | Phase 1、find-related 和公共选择均以 `plan_key` 标识方案 | 工程清单不参与查询；严格读取发现正文损坏时报告错误 |
| 需求已写在请求中 | 在首个澄清问题前查相关 Plan | Phase 2.5 | find-related 先于首问 |
| 需求由首个回答给出 | 取得需求后立即查相关 Plan | Phase 2.5 | find-related 在首答之后 |
| 需求澄清 | 消费已确认内容、未决项及能否继续的结果 | [Plan Question Format](scripts/resolvers/gen-plan-question-format.md) | 未解除的阻塞不靠猜测继续；公共提问条件不另定义 |
| 首次要求跳过提问 | 按公共条件最多补两个关键问题，跳过 Phase 2.75 | Phase 2；Plan Question Format | 不为凑数追问；是否能继续仍按公共条件 |
| 第二次拒绝提问 | 不再追问，跳过 Phase 2.75 | Phase 2；Plan Question Format | 能继续才进入 Phase 3，否则说明缺少的阻塞信息 |
| 用户给出带证据的完整方案 | 跳过澄清提问，仍做 Phase 3 和 Phase 4 | Phase 2 | 前提确认和方案选择仍执行 |
| 相关 Plan 没有匹配 | 继续本轮需求 | find-related | 不编造旧 Plan |
| 相关 Plan 有匹配 | 展示重叠，由用户选延续或重开 | Phase 2.5 | 旧 Plan 不自动成为范围 |
| 相关 Plan 查找失败 | 报告错误，不使用旧 Plan，继续 | Phase 2.5 | 原始错误可见 |
| 允许外部搜索 | 搜索后把证据送入前提挑战 | Phase 2.75 | 查询不带项目名或内部标识 |
| 拒绝搜索或搜索不可用 | 说明并跳过整个搜索阶段 | Phase 2.75 | 拒绝后没有外部搜索 |
| 常规做法适用、前提不成立或缺少先例 | 分别说明适用结论、失效假设或证据缺口 | Phase 2.75 | 后续前提挑战引用实际证据 |
| 前提得到确认 | 进入可选独立复核，再比较方案 | Phase 3 | 确认发生在方案之前 |
| 用户不同意前提 | 修订并重做受影响的调查澄清 | Phase 3 | 修订后的前提再次展示 |
| 用户停止前提讨论 | 结束，不发布 | Phase 3 | 没有正式 Plan |
| 独立复核返回结果或没有结果 | 消费公共步骤的真实结果，进入 Phase 4 | Plan Independent Review | 证据不冒充用户决定；字段按实际结果填写 |
| 方案尚未选定 | 停在 Phase 4 | 宿主提问工具 | 没有提前综合或发布 |
| Spec Review 有问题 | 修改草稿，最多三轮 | Phase 5 | 检查五方面并报告实际轮次 |
| Spec Review 无未解决问题 | 结束复核并展示完整草稿 | Phase 5 | 不为凑三轮重复派发 |
| 连续两轮出现相同问题 | 停止复核，将剩余问题写入 reviewerConcerns | Phase 5 | 未解决问题逐项出现在完整草稿中 |
| 三轮结束仍有未解决问题 | 停止复核，将剩余问题写入 reviewerConcerns | Phase 5 | 不要求问题连续重复，也不派第四轮 |
| Spec Review 不可用 | 说明草稿未复核，继续展示 | Phase 5 | 没有伪造复核结果 |
| 统计输入暂存失败 | 报告暂存原错，跳过统计，继续使用已发布的 Plan | Phase 5 的宿主文件编辑器 | 不调用统计写入器，不尝试清理 |
| Spec Review 统计写入失败 | 保留统计输入，报告原错，继续使用已发布的 Plan | 发布成功后的 parax-spec-review.ts write | 仅在至少一轮有效结果且取得正式 Plan 后尝试；失败不否定发布 |
| 统计写入成功但临时输入清理失败 | 保留写入回执，单独报告清理错误并继续交接 | 仅在统计写入成功后清理 `SPEC_REVIEW_INPUT` | 不重写已追加的记录 |
| 完整草稿已展示但尚未取得发布决定 | 按 Ask User Format 停下等待 | Phase 5 | 工具可用时实际调用；其他情况按公共提问合同；决定返回前不发布、不进入 Handoff |
| 用户选择 Accept | 冻结已展示内容并发布 | parax-plan.ts publish | 输入恰好 title 和十六字段 |
| 用户选择 Revise | 只改指定部分，不重跑 Spec Review，重展完整草稿并再问 | Phase 5 | 不发布未经接受的正式 Plan |
| 用户选择 Restart | 放弃草稿和方向，回到 Phase 2 | Phase 5 | 不发布、不写统计、不记录发布后决定 |
| 发布输入或既有 Plan 结构不合法 | 拒绝发布并报告错误 | Formal Plan | 不写入残缺记录，不伪造快照 |
| 不在 Git 仓库中发布 | 报告 NOT_GIT_REPOSITORY | publish | 没有正式 Plan |
| 同分支已有正式 Plan | 写入 Supersedes，旧 Plan 不改 | publish | 选择编号时间最新的同分支 Plan |
| 同秒方案编号冲突 | 按发布器规则顺延；耗尽时报错 | publish | 最多 60 次；不覆盖已有记录 |
| 发布成功 | 保留正式引用和严格快照，写有效复核统计，再记录决定 | Phase 5 → Capture Decisions | 两项成功输出来自同一次发布；没有有效复核结果则不写统计；恢复成功沿 Publication Recovery |
| 发布失败 | 报告原始错误并区分实际写入状态，原因解决前不重试 | Phase 5；Publication Recovery | 发布尚未确认时不写统计、不执行发布后决定或交接，不推定记录尚未写入 |
| 发布结果未确认 | 保留接受内容和真实返回，核验本轮正式引用 | 既有 read-published；Publication Recovery | 回执缺项即进入恢复分支，不把最新记录当作本轮结果 |
| 恢复确认本轮完整 Plan | 使用严格快照，只续未完成步骤 | 逐项核对归属、接受内容及已执行步骤 | 不重发 Plan；已确认成功的记录不重复，记录结果不明不盲目补写 |
| 恢复时正式引用、归属或内容未确认 | 停止并报告真实限制 | Publication Recovery | 不宣称未写入或成功，不覆盖已有记录 |
| 确认未写入且原因已解决 | 按原接受内容重试发布 | 原 publish | 有明确未写入证据，不以缺少成功输出代替 |
| 发布后的决定记录返回 | 独立调用继续 Handoff；借用新 Plan 完成应做收尾后返回 | Capture Decisions；Invocation Boundaries | 结果如实展示，不否定已发布 Plan |
| spawned 交接 | 只推荐 autoplan 后结束 | Phase 6 | 不提问、不自动启动评审 |
| 交互交接选择评审 | 按当前宿主已有调用方式启动所选评审 | Phase 6 | 传递刚发布的准确 Plan |
| 交互交接选择先不跑 | 结束 | Phase 6 | 没有后续 Skill 调用 |
| 分段正文未完整取得 | 先取得全文；无法取得时按独立或父流程合同处理 | Section self-check；Sections；Invocation Boundaries | Claude 读取分段指针目标，Codex 和 AGY 使用完整内联正文；只核对本次应执行步骤，不凭记忆完成或补跑父流程接管的步骤 |
| 结束 | 回顾经验并报告实际完成状态 | Capture Learnings；Important Rules | 已发布、有顾虑、未发布三种结果不混淆 |

---

## 3. Frontmatter and Tools

```yaml
---
name: plan
description: |
  Turns an engineering requirement into an accepted, evidence-backed Plan.
  Defines explicit scope, premises, alternatives, risks, and verification.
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
  Use for a new system, legacy refactor, existing-feature change, new functionality, feature
  breakdown, or implementation planning. Route here when the user is defining new engineering work.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

Bash 运行共享 CLI、`parax-plan.ts` 和独立复核的 `parax-agent.ts --host <host>`；Read、Glob、Grep 读仓库；Write 写独立复核的 prompt 文件和 Spec Review 统计输入；WebSearch 用于 Phase 2.75；Agent 用于独立复核的本家全新子代理和 Spec Review 复核方；AskUserQuestion 用于交互选项，Phase 3 的前提确认用纯文本。Plan 由 TypeScript 发布，所以没有 Edit。

---

## 4. Phases

### Hard Gate

`This skill produces an engineering Plan, not implementation. Do not write code, scaffold a project, or invoke an implementation skill.`

### Prior Decisions

位于 HARD GATE 之后、Phase 1 之前，引用 [Prior Decisions](scripts/resolvers/gen-prior-decisions.md)。本 Skill 把返回的相关有效决定用于调查和澄清，不在这里重写公共读取、适用范围和失败处理。

### Phase 1: Context Gathering

1. 读 `CLAUDE.md`（存在时）；按 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `read` 模式取得待办。本阶段只消费和需求有关的内容，不写、不标注、不完成任何 TODO；已完成项只作背景。
2. 运行 `git log --oneline -30` 和 `git diff origin/main --stat 2>/dev/null`，了解最近的改动。
3. 用宿主的代码与文件搜索工具找到和需求最相关的代码区域。
4. 列出本项目已有的正式 Plan：

   ```bash
   bun "${PARAX_ROOT}/bin/parax-plan.ts" list || exit $?
   ```

   按编号时间倒序展示 [正式 Plan](#formal-plan) 的 `PLAN_CANDIDATE` 引用、标题和问题陈述。`NO_PLAN` 时略过，查询失败保留诊断。此处只列历史，不替用户选定评审对象。查看某份方案时用 `parax-plan.ts read-published "<exact-plan-ref>"` 严格读取。
5. 列出已有 Plan 后引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，将本项目中经仓库证据核实、与当前任务相关的经验用于调查。
6. 说明对项目和要改的部分的理解。

### Phase 2: Requirement Clarification

本阶段引用 [Plan Question Format](scripts/resolvers/gen-plan-question-format.md)，提供请求、已有回答、仓库证据、测试和文档；把返回的已确认内容与未决项交给前提挑战和 Plan 综合。提问条件、逐项等待和未决项处理由该合同定义。

用户要求跳过提问时，只对仍符合公共提问条件的关键缺口最多补问两项，不为凑数追问，然后跳过 Phase 2.75。用户第二次拒绝时不再追问，并跳过 Phase 2.75；是否能继续、未决项如何保留，仍按 [Plan Question Format](scripts/resolvers/gen-plan-question-format.md) 的结果处理，缺少阻塞信息时保留未决项。公共条件允许不提问时直接使用已有证据；用户给出带证据的完整方案也按此处理。跳过澄清提问后，先在 Phase 3 确认前提，再在 Phase 4 选择方案。

### Phase 2.5: Related Plan Discovery

用户说出需求后立即执行：需求写在请求里时，在 Phase 2 的第一个问题之前执行；否则在 Phase 2 的第一个回答之后执行。从需求中取三到五个关键词，运行：

```bash
bun "${PARAX_ROOT}/bin/parax-plan.ts" find-related '<keyword1>' '<keyword2>' '<keyword3>'
```

TypeScript 保证：关键词 1 至 5 个，每个非空、首尾不带空白、忽略大小写后不重复；一次查询本项目所有分支的有效 [Formal Plan](#formal-plan) 及其前件，再逐份严格解析；其他产物不参与匹配，任何一份正式 Plan 结构不合法都让命令失败；在标题、十四个基础字段、`independentReviewEvidence` 和 `reviewerConcerns` 中做不区分大小写的子串匹配；返回 `{"plans":[<完整快照>...]}`，按 `plan_key` 升序排列。

没有匹配时继续。有匹配时，逐个展示快照的正式引用 `planPath`（含 `plan_key`）和一句重叠说明，问用户基于其中哪一份继续，还是重新开始；选中的旧 Plan 是证据和延续，不自动成为本次范围。命令失败时显示实际错误，说明本次未取得相关 Plan，继续调查本轮需求，不使用未成功读取的旧 Plan 内容。

### Phase 2.75: External Practices

搜索之前用宿主提问工具询问用户：允许用概括性的类别词搜索（不带项目名和内部标识），还是跳过、保持私密。选择跳过时，跳过整个阶段，进入 Phase 3，只用已有的知识和证据，不做外部搜索。搜索不可用时说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过整个阶段。

允许时，搜索和需求直接相关的成熟做法、当前 API 或工具、已知限制和反例，读前 2 至 3 条结果。证据分级和来源要求直接引用 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)；本阶段综合大家已知的成熟做法、搜索和当前讨论提供的信息、常规假设在本次证据下是否成立。

常规做法在这里不成立时，明确说出：大家这样做是因为某个假设，本次讨论的证据说明这个假设在这里不成立，因此会怎样。有适用证据才说明常规做法在这里成立。没有合适先例时如实说明，保留未决前提。搜索结果是 Phase 3 的输入：常规做法不成立的理由成为要挑战的前提；常规做法站得住时，与之矛盾的前提需要更强的证据。

### Phase 3: Premise Challenge

提出方案前，用证据挑战问题定义：

1. 问题定义对不对，换一种定义能否得到更简单的完整结果；
2. 什么都不改会怎样；
3. 现有代码已经解决了哪部分；
4. 哪些现有行为、接口、兼容保证和持久化数据必须保持不变；
5. 结果是新的可分发产物时，用户怎么获得；
6. 哪些证据和当前方向矛盾。

把成立的结论写成前提，每条注明证据，并列出必须保持不变的现有行为：

```text
PREMISES:
1. [statement]: agree/disagree?
2. [statement]: agree/disagree?
```

受管 `autopilot` 按[调用边界](#invocation-boundaries)处理。普通交互用纯文本请用户确认或纠正前提并等待答复，`spawned` 按前言的会话规则执行。用户不同意时修订理解，重做受影响的调查和澄清，再展示修订后的前提。用户停止时结束，不发布。前提确认后才继续。

### Independent Review

位于 Phase 3 之后、Phase 4 之前，引用 [Plan Independent Review](scripts/resolvers/gen-plan-independent-review.md)。传入问题陈述、关键回答与原话、已确认前提、外部发现和仓库概况；使用该步骤实际返回的复核证据及用户决定填入 `independentReviewEvidence`，没有结果时按公共合同处理。

本 Skill 用结果检查前提并帮助 Phase 4 比较方案；用户决定由用户本人确认。受管外审获准后，按[父控交接](scripts/resolvers/gen-planning-voice-protocol.md#managed-review)交出提示，恢复时读取结果。其余提示、执行器、回退、超时、展示和宿主分支沿该公共合同执行。

### Phase 4: Alternatives Generation

提出两到三个真正不同的方案，非简单需求优先三个：

```text
APPROACH A: [Name]
  Summary:  [1-2 sentences]
  Boundary: [what changes and what does not]
  Effort:   [S/M/L/XL]: [concrete reason]
  Risk:     [Low/Med/High]
  Pros:     [2-3 bullets]
  Cons:     [2-3 bullets]
  Reuses:   [existing code and patterns]
  Verify:   [how completion is proven]
  Ships:    [how the change reaches real use]
```

至少有一个改动最小的方案（文件最少、差异最小、最快交付），一个长期最好的方案；差异足够大时，可以再加一个换角度定义问题的方案，独立复核提出的原型可以作为它的起点。写出 `RECOMMENDATION: Choose [X] because [reason].`。受管 `autopilot` 按[调用边界](#invocation-boundaries)选择并记录理由。手动选择时用一次宿主提问工具把每个方案列成编号选项。**STOP**：用户选定之前，不进入 Phase 4.5 或之后的任何步骤。

### Phase 4.5: Plan Synthesis

用本轮选定的方案和每一项已确认的需求、边界、前提、风险、依赖和验证条件，组装 Plan 的标题和字段。语义字段、标题对应、顺序和空值规则引用 [Plan Sections](scripts/resolvers/gen-plan-sections.md)；完整字段映射由该合同对应的 [genPlanSections](../scripts/resolvers/gen-plan-sections.ts) 定义，不在本合同再复制十五字段表。正式引用、方案编号、元数据、固定标题、顺序和发布事务由 TypeScript 负责。

`title` 是一行文字，说明这份 Plan 要做什么，写在第一行 `# Plan: <title>`；使用非空单行文字，首尾不带空白。

本阶段向 [Plan Sections](scripts/resolvers/gen-plan-sections.md) 提供已确认内容，消费它定义的十五个语义字段。发布输入另外包含本节的 `title` 和 Phase 5 填写的 `reviewerConcerns`；后者记录 Spec Review 因连续重复或达到三轮上限而结束时仍未解决的问题。`reviewerConcerns` 有内容时为非空字符串，没有时为 `null` 并省略该节点，不写空字符串或占位内容；语义正文使用用户语言。正式 Plan 的容器、扩展节点归属和通用读写接口见 [Formal Plan](#formal-plan)。

Plan 记录决定，省略对话过程：每个决定写一条，用户给出理由时一并保留，策略决定始终记录理由；讨论中被否掉的方案只写一行；空的、或只是重复已定内容的字段为 `null`。不设篇幅上限，篇幅只能来自真正未决的问题。

### Phase 5: Formal Plan

主 Skill 在 Phase 4.5 之后按 [Sections](scripts/resolvers/gen-sections.md) 取得完整 `plan-writing` 正文：Claude 完整读取分段指针指向的 `sections/plan-writing.md`；Codex 和 AGY 使用同一位置由现有构建内联的完整正文。独立调用执行完整 Phase 5 至 6，父流程借用按 Invocation Boundaries 执行其适用步骤。本节的发布和发布后统计针对新 Plan；仅借用需求重梳时，统计和候选决定直接按 [Plan Review Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) 执行。

Spec Review 在第一次展示草稿之前运行：

- 派一个看不到讨论过程的独立复核方，只给它完整的 Plan 草稿；新 Plan 在 Accept 之前不发布，草稿正文直接放进 prompt。三家宿主是同一段话，不点名派发用的工具。
- 复核方按五个方面检查，每个方面写 PASS，或者列出编号的问题（方面、描述、修改建议），最后给出 1 至 10 的质量分：完整性（需求是否都覆盖，有没有漏掉边界情况）；一致性（有没有互相矛盾）；清晰度（实现的人能否不再提问就动手，有没有含糊的说法）；范围（有没有超出原问题，有没有用不上的东西）；可行性（按所写的方法能否做成，有没有隐藏的复杂度）。
- 有问题时修改草稿，再派一次，总共最多三轮；没有未解决问题时结束复核。连续两轮出现同样的问题，或三轮结束仍有未解决问题时，停止复核，把当时剩余的每一项问题写进 `reviewerConcerns`，随完整草稿展示，不再派第四轮。
- 复核方失败、超时或不可用时跳过，说明 `Spec Review unavailable — the draft below is unreviewed.`
- 结束后告诉用户经过几轮、发现并修正了几个问题、质量分是多少；用户要看时展示复核原文。
- 保留实际复核轮次、问题数和质量分；新 Plan 的统计只在下述正式发布成功后写入，不提前构造新 Plan 引用或写发布后统计。

然后：

1. 按将要写入的样子展示完整的正式 Plan：有内容的节点按固定顺序全部显示，没有内容的节点省略。展示草稿全文，此时不发布。
2. 受管 `autopilot` 按[调用边界](#invocation-boundaries)取得发布决定。手动流程在展示后同一个回复中按 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) 提问：`Complete Plan draft — Accept, Revise, or Restart?`。工具可用时必须实际调用宿主提问工具；工具缺席、调用失败和等待答复均按公共合同处理。尚未取得发布决定时停下等待，不发布、不结束、不进入 Phase 6。
3. Accept（推荐）：冻结展示的内容并发布。Revise：按要求修改指定部分，重新展示完整草稿，再问一次，沿用本轮 Spec Review 结果。Restart：丢弃草稿和已选方向，回到 Phase 2，不发布。
4. 只有 Accept 才发布；发布成功后处理有效复核统计，再执行 Capture Decisions。独立调用进入 Phase 6；父流程借用新 Plan 跳过 Phase 6，完成应做收尾后返回。仅借用需求重梳时按 Invocation Boundaries 由父流程接纳候选和发布，不执行此处独立发布。新 Plan 没有 Accept 时不发布、不写发布后统计，也不执行 Capture Decisions。
5. Accept 后，把接受的字段序列化成一个 JSON 字符串，在同一个 Bash 调用中赋值给 `PLAN_JSON` 并运行：

   ```bash
   printf '%s' "$PLAN_JSON" | bun "${PARAX_ROOT}/bin/parax-plan.ts" publish
   ```

   输入是一个扁平的封闭对象，恰好包含 `title` 和十六个字段，不含 `supersedes` 和 `restorePoint`；不写中间文件。发布失败时报告原始错误，原因解决前不重试；中断或输出不完整时，按 [Publication Recovery](#publication-recovery) 核实实际写入结果。
6. 正常调用只有同时返回 `PLAN_PUBLISHED=<ref>` 和从已校验正文生成的 `PLAN_SNAPSHOT=<json>` 才算发布成功。把这个引用保留为 `PLAN_FILE`，使用返回的快照；不另选 Plan，不从 Markdown 重建快照。发布时的正式引用、`plan_key`、`Supersedes:`、同秒顺延和失败情况见第五节。
7. 至少一轮 Spec Review 有可用结果时，使用上述返回的 `PLAN_FILE` 写一条统计。用宿主文件编辑器把本轮真实的 `{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}` 这样的封闭对象写进 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下的 `SPEC_REVIEW_INPUT`。输入键顺序不限；`iterations` 为 1 至 3，三个问题数是非负整数，`quality_score` 为 1 至 10。暂存失败时报告原错，跳过统计并继续交接；暂存成功后运行：

   ```bash
   bun "${PARAX_ROOT}/bin/parax-spec-review.ts" write plan "$PLAN_FILE" "$SPEC_REVIEW_INPUT" &&
     rm -f -- "$SPEC_REVIEW_INPUT"
   ```

   TypeScript 按当前项目正式引用读取完整 Plan，把统计连同 `plan_id` 写入 `parax_reviews`，类型为 `spec-review`，返回 `{record}`。统计失败保留输入并报告原错；清理失败保留成功回执并单独报告。没有有效复核结果或发布尚未确认时不写统计。


### Publication Recovery

发布失败或回执不全时，保留已接受内容、实际错误和已知引用。取得本次发布的正式引用后才用 `read-published` 核对标题和全部语义字段；吻合后复用该快照，仅继续未完成的步骤。结果未确认时停止，不把最新记录当作本轮结果，也不重复发布。确认尚未写入且原因已解决后，可重试原已接受内容。

### Capture Decisions

位于 Phase 5 之后、Phase 6 之前，引用 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)，当前 Skill 为 `plan`。只在 Accept 发布成功并拿到严格快照之后进入；把本轮长期决定交由 Capture Decisions 按公共规则筛选和记录。独立调用继续 Handoff；借用新 Plan 完成应做收尾后返回父流程；仅借用需求重梳时由父流程记录决定。

Revise、Restart、没有 Accept 的草稿和发布前中断都不执行这一步。决定筛选、字段、命令、作用域、替代、回读和失败处理只由公共合同定义，不在本合同重复。

### Phase 6: Handoff

用户 Accept 并核实正式发布后，可以明确选择[本批交棒模式](orchestration-doc.md#m4-automatic-modes)。`standard` 每步交还用户，`guided` 再由本人批准 Autoplan 最终版，`auto` 用本次用户决定的编号交棒。仅选 Accept 保留原权限。`autopilot` 由用户另行点名，从原话直接启动。未选受管流程时沿用下列手动选择。

独立调用返回 `PLAN_FILE` 和 `PLAN_SNAPSHOT`，然后问用户要不要现在就跑下一个评审。父流程借用跳过本节，按 Invocation Boundaries 返回：

- spawned 会话不问，用一行推荐 `/parax:autoplan` 后结束。
- 其他会话用一次宿主提问工具（公共前言的决定简报格式）：A) 现在跑 `/parax:autoplan`（推荐：按顺序跑 plan-review，有界面改动时跑 plan-design-review，然后跑 plan-case-review，最后跑 plan-eng-review）；B) 现在跑 `/parax:plan-eng-review`；C) 现在跑 `/parax:plan-review`；D) 先不跑。
- 选 A、B、C 时，按当前宿主已有的 Skill 调用或加载执行方式启动所选入口，传入刚发布的准确 `PLAN_FILE` 和 `PLAN_SNAPSHOT`，通过已有生成 Skill 路径取得完整正文并执行其合同；选 D 时结束。

### Recommended Manual Flow

不运行 Autoplan 时，推荐先明确需求和设计，按用户选择补充 BDD，再做工程评审，使工程评审看到前面已经确认的修改。

发布后，首次准备手动工程建议时用 `parax-config.ts get skip_eng_review` 读一次全局值；本轮已有读取结果时复用。仅 `false` 强烈推荐工程评审；`true` 不推荐，读错报告原错并略过工程建议。本轮后续沿用同一结果，不重读。保留已发布的 `PLAN_FILE`、完整 `PLAN_SNAPSHOT`、其余适用选项，以及用户明确选择工程评审的入口。

```text
Published Plan
  → Plan Review: applicable → recommend; user skips → continue
  → UI scope: present → recommend full Plan Design Review
       absent + affected existing mockups → recommend PDR reference update only; otherwise → skip
       related design Skills → use only when needed, under their own contracts
  → Case choice: existing applicable result or explicit choice → honor it; otherwise ask run / skip
       run → BDD CASE and confirmed Plan changes; skip → continue
  → Engineering: reuse this run's setting or read it once; recommend only for false
Standalone reviews → follow the selected review's own contract
```

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Plan Review | 需求、用户可见范围或方向变化时推荐；仍可不执行 | 用户选择后才运行；小修、纯重构或基础设施变动不一律强推 | 用户跳过后仍可按下一入口自身条件继续 |
| UI scope | 有 UI 推荐完整 PDR；无 UI 但已有批准图受已确认范围变化影响时，推荐 PDR 更新原引用，否则跳过 | 引用更新按 [PDR UI Scope](plan-design-review-doc.md#pdr-05)；其他设计 Skill 按实际需要及各自入口使用 | 无 UI 不生图、不做七项设计评审，不把引用更新当作设计主审完成；可选入口不变成强制前置 |
| Case choice | 询问是否执行 plan-case-review，由用户选择 | 有适用的已完成结果或本轮已有明确选择时不重复问；选做才生成或修订 CASE，跳过则继续 | CASE 是采用 BDD 表达的产品／业务行为用例，供实现和验收使用；实现和测试执行另行验证 |
| Engineering | 默认强烈推荐，用户仍可暂不执行 | 读取或复用全局 skip_eng_review；仅 false 时推荐；true 或读错时省略，读错报告原错；按本轮选择运行或结束 | 不伪造已评审记录或 QA 清单；不改变下游自身的准入规则 |

独立调用与后续范围变更由各入口按其合同处理：[Plan Review 入口](plan-review-doc.md#entry)、[PDR 范围判断](plan-design-review-doc.md#pdr-05)、[Case 交接](plan-case-review-doc.md#plan-handoff)、[工程评审入口](plan-eng-review-doc.md#3-entry-and-plan-revision)与[变更后续步骤](plan-eng-review-doc.md#17-next-steps)。选择 Autoplan 时按 [Inline Review Boundary](autoplan-doc.md#inline-review-boundary) 和 [Publication and Handoff](autoplan-doc.md#publication-and-handoff) 执行。

### Section Self-check

位于 `{{SECTION:plan-writing}}` 之后：确认已经按 [Sections](scripts/resolvers/gen-sections.md) 取得完整正文，Claude 读取分段指针目标，Codex 和 AGY 使用内联正文；按 Invocation Boundaries 核对本次应执行的步骤。独立调用核对完整 Phase 5 至 6；借用新 Plan 核对确认、发布、严格快照和返回；需求重梳核对复核、候选决定及父流程的同稿更新。父流程明确跳过或接管的步骤不因自检而补跑。正文未完整取得时先按本宿主方式取得全文，无法取得则按所属调用合同返回或停止，不凭记忆完成。

### Capture Learnings

Section self-check 后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan`；结束前的回顾与状态引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。独立调用和借用新 Plan 如实报告结果；仅借用需求重梳时，经验和完成状态由父流程收尾，候选被采用不表述为正式 Plan 已发布。

### Important Rules

位于主模板末尾：

- 不开始实现，连脚手架也不搭；
- 一次只问一个问题；
- 用户已经给出带证据的完整方案时，跳过 Phase 2 的提问，照样做 Phase 3 和 Phase 4；
- 完成状态：`DONE` 表示 Plan 已发布；`DONE_WITH_CONCERNS` 表示已发布，但还有 Open Questions 或 Reviewer Concerns；`NEEDS_CONTEXT` 表示用户留下的问题没有回答，Plan 没有发布。

---

<a id="formal-plan"></a>

## 5. Formal Plan

正式 Plan 由 `/parax:plan` 产出，也是所有规划评审、设计 Skill、plan-case-review 和下游 Skill 共用的读写对象。结构由 `lib/services/plan.ts` 和 `bin/parax-plan.ts` 保证，模型只提供语义内容。本节拥有整份 Plan 的容器、节点顺序和通用修订接口；基础字段及其标题映射引用 [Plan Sections](scripts/resolvers/gen-plan-sections.md) 对应的现有定义，扩展节点的内容结构引用下表所列生产者合同，不在消费者合同重复定义。

正式引用和可读编号：

```text
parax-plan://<slug>/{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md
```

项目身份使用 [启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose) 提供的 `$SLUG`。`{user}` 是清理后的系统登录名，取不到时为 `unknown`。`{branch}` 是清理后的当前分支名，不在任何分支上时为 `head`。作者与分支之间用 `--` 分隔；两段清理后均不含连续连字符，默认选择和 `Supersedes` 均按 `branch` 列匹配原分支名。显式选择按正式引用严格读取。时间戳用本地时间。不在 git 仓库中运行 `publish` 时报 `PLAN: NOT_GIT_REPOSITORY`。

正式方案只从[单库](db-storage-doc.md#storage-layout)的 `parax_plans` 表按 `project_id` 查询。`plan_key` 是可读编号，内部用 `id` 关联。`list` 只展示摘要；[选择规则](scripts/resolvers/gen-plan-selection-policy.md) 确定目标后取完整快照。工作稿、导出文件和工程清单都不参与发现。

正文第一行是 `# Plan: <title>`，接着是可选的 `Supersedes:`。35 列包含 6 个公共字段、编号、原分支、标题、前件和恢复点主键、任务占位说明及 23 个结构段。四个结构化数组分别存批准图、两类失败模式和任务；末段单存 `review_report`，不另存 Markdown 副本。

发布（`publish`）：

- 在项目写事务内一次查找可用编号，同事务更新正式行和全文索引。
- 当前分支按编号时间及编号倒序取第一份，严格读取并关联 `supersedes_id`，正文显示 `Supersedes: <plan_key>`。
- 同一秒的编号已存在时顺延一秒，最多 60 次，用尽时报 `PLAN: NAME_ALLOCATION_EXHAUSTED`。
- 校验正文并提交，成功回执使用本次写入的正文及解析字段。
- 输出 `PLAN_PUBLISHED=<ref>` 和 `PLAN_SNAPSHOT=<json>`。

文件结构，从上到下：

| Order | Node | Producer | Writer |
|---|---|---|---|
| 1 | `# Plan: <title>` | `/parax:plan` | `publish` |
| 2 | `Supersedes: <canonical filename>`，可选 | `/parax:plan` | `publish` |
| 3 | `<!-- /autoplan restore point: <restore_id> -->`，可选 | Autoplan | `set-restore-point` |
| 4 | 字段 1 至 6：`## Problem Statement` 到 `## Premises` | `/parax:plan`；各评审修订 | `publish`、`update-base`、`replace-base` |
| 5 | `## Independent Review Evidence` | `/parax:plan`；各评审修订 | `publish`、`update-base`、`replace-base` |
| 6 | 字段 8 至 15：`## Approaches Considered` 到 `## Next Steps` | `/parax:plan`；各评审修订 | `publish`、`update-base`、`replace-base` |
| 7 | `## Reviewer Concerns` | `/parax:plan`；各评审修订 | `publish`、`update-base` |
| 8 | `## Proposed DESIGN.md` | design-consultation；[Design System Policy](scripts/resolvers/gen-design-system-policy.md) | `replace-design-proposal` |
| 9 | `## Approved Design Direction` | design-consultation；[Design System Policy](scripts/resolvers/gen-design-system-policy.md) | `replace-design-direction` |
| 10 | `## Approved Mockups` | plan-design-review、design-shotgun；[Approved Mockups](plan-design-review-doc.md#pdr-15) | `replace-mockups` |
| 11 | `## Failure Modes` | plan-review；[Failure Modes](plan-review-doc.md#failure-modes) | `replace-failure-modes` |
| 12 | `## Eng Review Failure Modes` | plan-eng-review；[Engineering Failure Modes](plan-eng-review-doc.md#eng-failure-modes) | `replace-eng-failure-modes` |
| 13 | `## Implementation Tasks` | 四种规划评审与 Autoplan；固定格式见 [Implementation Tasks Format](#implementation-tasks-format)，暂存与阶段发布引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) | `replace-tasks` |
| 14 | `## PARAX REVIEW REPORT`，存在时必须是最后一节 | 各规划评审；[Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | `replace-review-report` |

字节和结构规则：

- UTF-8，只用 LF，不含 NUL，恰好一个结尾换行。
- 只允许上表中的二级标题；未知标题、重复节点、顺序错误都被拒绝。基础文本段缺席用 `NULL`，显式空正文保留标题并存为 `""`，拒绝只含空格、制表符等空白的非空字符串。结构化节点按各自语法校验；正文中的代码围栏必须闭合，围栏内的标题式文本按代码保留，围栏外的一级或二级标题被拒绝。
- 扩展节点的列、字段、取值、空结果和整节更新规则按上表链接执行；本 Plan reader 按这些既有结构校验，不另立第二份 schema。
- `## PARAX REVIEW REPORT` 须有正文，存在时是最后一节。独立 CASE 的位置和归属引用 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)；用例评审结果和准确产物链接由统一 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) 表达。

严格读取（`read-published <PLAN_FILE>`）只接受当前项目的正式引用，按 `project_id` 和 `plan_key` 读取正式记录，拼回完整正文并执行结构检查。独立 CASE 的正文和视觉目标由 Case 的消费与校验步骤检查；Plan 读取成功不代替读取 CASE。成功时输出一个 JSON 快照，字段顺序固定：

```text
planPath, body, planBase, failureModes, engFailureModes, implementationTasks,
approvedMockups, proposedDesign, approvedDesignDirection
```

`planBase` 包含 `title`、`supersedes`、`restorePoint`、`sections`（十四个基础字段）、`independentReviewEvidence` 和 `reviewerConcerns`。标题在发布时写定，修订流程不改它。可为空的字段为 `null` 表示没有这个节点；`approvedMockups` 没有节点时为空数组。

下游修改同一份 Plan 只能走修订流程：

1. `prepare-revision <PLAN_FILE>`：严格读取正式正文，将同一份原文写入 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/plan-revisions/<slug>/<plan-basename>/<uuid>.md` 工作稿及同目录的 `<uuid>.md.original` 基线（均为 0600），输出 `PLAN_PUBLICATION_MODE=revise`、`PLAN_FILE=` 和 `PLAN_TEMP=`。
2. 各节点写入命令只接受当前项目内符合上述命名的工作稿；在锁内检查原文和修订结果，随后原子写回。
3. `read-revision <PLAN_TEMP>` 返回与 `read-published` 同样形状的快照。
4. `publish-revision <PLAN_FILE> <PLAN_TEMP>`：先核对项目与源 Plan，错配即报错。事务内若正式正文与工作稿相同，直接复用；否则将正式正文与制稿基线逐字比对，有差异时报 `PLAN: STALE_REVISION`，保留正式记录、工作稿和基线。一致时按原主键、编号、前件更新正式记录。事务成功后删除工作稿和基线。阶段任务发布也核对正式引用与工作稿的归属。

`update-base <PLAN_TEMP>` 从标准输入读取局部修改：至少一个字段，只允许十四个基础字段、`independentReviewEvidence` 和 `reviewerConcerns`，每个值是非空字符串；给出的字段整体替换，缺失的节点插回固定位置，其他字段不变。`replace-base` 整节替换基础正文；输入的 `supersedes`、`restorePoint` 须与持锁工作稿一致，否则报错并保留原文。

<a id="implementation-tasks-format"></a>

### Implementation Tasks Format

`## Implementation Tasks` 每条任务固定六行：`- [ ] **T<n> (P1|P2|P3)** — <component> — <title>`、`Surfaced by`、`Human effort`、`Claude Code effort`、`Files`、`Verify`；工作量只允许 `~<正整数><min|h|d|w>`；`Verify` 是非空的单行验证说明，可写人工检查步骤或含管道符的命令，如 `bun test | tee results.log`；编号从 T1 连续。没有任务时整节只有一行斜体说明。通用读写也接受已勾选的 `[x]`；新任务和阶段发布须用未勾选的 `[ ]`。

任务的语义输入、暂存、阶段发布和编排聚合仍引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md)，不在本节另写公共执行流程。

---

## 6. Decision Integration

| Call Site | Owned Input / Use | Contract |
|---|---|---|
| HARD GATE 后 | 读取适用决定，作为本次需求调查的约束 | [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) |
| 用户作决定时 | 提供本轮真实选择，使用公共决定记录格式 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) |
| 需要解释以前的决定时 | 查询证据，不把旧记录当指令 | [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) |
| Accept 发布成功后 | 把本轮长期决定交由 Capture Decisions 按公共规则筛选和记录；独立调用进入 Phase 6，借用新 Plan 按调用边界返回 | [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) |

决定日志的事件、存储、作用域和维护命令不属于 `/parax:plan` 自有产物合同。

---

## 7. Template Integration

| File | Content |
|---|---|
| `skills/plan/SKILL.md.tmpl` | frontmatter、`{{PREAMBLE}}`、`# Plan` 与 HARD GATE、`{{PRIOR_DECISIONS}}`、Phase 1（含 `{{TODOS_POLICY:read}}`、列出已有 Plan、`{{PRIOR_LEARNINGS}}`）、`{{SECTION_INDEX:plan}}`、Phase 2（`{{PLAN_QUESTION_FORMAT}}`）、Phase 2.5、Phase 2.75、Phase 3、`{{PLAN_INDEPENDENT_REVIEW}}`、Phase 4、Phase 4.5（`{{PLAN_SECTIONS}}`）、`{{SECTION:plan-writing}}`、Section self-check、`{{CAPTURE_LEARNINGS}}`、Important Rules |
| `skills/plan/sections/plan-writing.md.tmpl` | Phase 5（Spec Review、草稿、确认、发布、有效复核统计）、`{{CAPTURE_DECISIONS}}`、Phase 6 |
| `skills/plan/sections/manifest.json` | 分段索引：`plan-writing`，触发说明为 Phase 5 至 6 |

上表只规定本 Skill 的模板分工和调用位置。占位内容分别见 [Contract Dependencies](#contract-dependencies)；构建与宿主生成分别引用 [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md) 和 [Host Config](scripts/host-config.md)。Spec Review 保留为本 Skill 的 Phase 5 正文。

---

## 8. Verification

只测 `/parax:plan` 自身：从调用开始，到本次交接边界结束。独立调用覆盖 Phase 6；父流程借用覆盖适用步骤及实际返回，不执行父流程余下业务。Autoplan、plan-case-review、implement、review、ship 怎样读取或改写 Plan 属于下游，不混入本 Skill 的测试。验证方法按下表区分确定性检查与真实模型行为。

免费测试：

| Scope | Verification |
|---|---|
| 模板与生成 | 阶段顺序（Phase 2 在 Phase 2.5 之前）；Prior Decisions 在 HARD GATE 之后、Phase 1 之前；Learning 读取在 Phase 1 列出已有 Plan 之后；Capture Decisions 在发布之后、Phase 6 之前；分段边界及 Claude 指针读取、Codex 和 AGY 内联执行；Section self-check 按本宿主方式核对完整正文；Section self-check、Capture Learnings 和 Important Rules 的位置；frontmatter 不含 Edit、前言等级为 2；生成文件与模板同步，没有未解析的占位 |
| Business branches | 第二节每个业务分支与正文一致；独立调用、借用新 Plan、仅借用重梳的确认、发布、记录、自检和返回边界一致；公共内部行为使用其独立合同的测试 |
| Plan 字段 | 发布接口要求 `title` 为非空单行且首尾无空白，拒绝缺字段和未知字段。十六个正文字段（含 `reviewerConcerns`）区分 `null` 与 `""`，拒绝纯空白的非空字符串；已接受的各字段内容与其严格回读结果逐项一致，正文不串入其他节点。公共十五字段的标题、顺序与空值规则引用 [Plan Sections](scripts/resolvers/gen-plan-sections.md#tests) |
| 发布 | 正式引用和 `plan_key`（登录名、`head`）；选中上一版后严格读取；同秒顺延与分配耗尽；原子写入后返回正式引用与来自本次正文的快照；回执不全按 Publication Recovery 处理 |
| Plan 发现与相关搜索 | 历史列表、相关搜索和公共候选只取当前项目 `parax_plans` 中的方案，按 `plan_key` 生成引用；工程清单不参与，严格解析遇到坏正文时报错；关键词校验、全部正式 Plan 严格解析、匹配范围含标题和 `reviewerConcerns`、输出形状保持各自合同 |
| 严格读取与修订 | 快照字段顺序；`planBase` 含 `title` 和 `reviewerConcerns`；基础文本段严格回读时区分缺席和显式空正文，拒绝纯空白正文、未知标题、重复、乱序和表格格式错误；`publish-revision` 拒绝更改正式标题，保留工作稿和原正式记录；闭合代码围栏中的标题式文本保留，未闭合围栏被拒绝；扩展节点按各自产物合同校验；`update-base` 的局部替换和固定位置插入；按两份生产者合同校验失败模式，并验证通用修订不破坏其他节点 |
| Independent review integration | Phase 3 后、Phase 4 前调用；实际证据进入 independentReviewEvidence 和方案比较；工具内部行为见独立合同 |
| Spec Review | 三家宿主是同一段话；第一次展示草稿前运行；五个方面；最多三轮；连续重复或三轮上限后的剩余问题写进 `reviewerConcerns`；不可用时继续；新 Plan 至少一轮有效结果且发布成功后才写统计，`skill` 为 `plan`，记录的 `plan` 取正式引用中的 `plan_key`；未接受、Restart 或发布尚未确认不写新 Plan 的统计；借用重梳的统计归属按其公共合同，不由父流程重复写 |
| Handoff | 四个选项、推荐 `/parax:autoplan`、spawned 只推荐不提问；手动链的适用性、Case 用户选择及工程收尾不改成硬前置；Autoplan 选项准确说明需求、适用设计、Case、工程四阶段，不在本 Skill 执行下游验证 |
| Decision integration | Capture Decisions 只在 Accept 发布成功后执行；独立调用进入 Handoff，借用新 Plan 返回父流程，仅借用重梳由父流程记录；公共记录格式和失败处理由独立合同验证 |
| Project identity | 正式 Plan 和消费的公共产物使用同一入口返回的项目身份 |

付费 E2E 只验证确定性测试替代不了的真实模型行为，每个场景到目标边界即停止：Accept 后逐节点核对；Revise 只改指定节点；Restart 回到 Phase 2，不发布；同分支再次发布形成 `Supersedes`；公共决定记录步骤结束后使用已发布 Plan 交接；独立复核的实际结果正确进入方案比较；Spec Review 返回第一轮结果后停止。公共工具自身的执行分支由其独立合同验证，不重复定义。

测试隔离 HOME、PARAX_STATE_ROOT 和 TMPDIR；付费 E2E 保留真实认证边界，不修改认证状态。

---

## 9. Shared Boundary

公共前言和全部生成器沿各自独立合同提供已有能力，调用关系见 [Contract Dependencies](#contract-dependencies)。本 Skill 消费真实返回值，公共能力及其他 Skill 的构建由各自合同负责。正式 Plan 的 schema 和读写接口由 [Formal Plan](#formal-plan) 定义，公共选择工具按同一规范消费。
