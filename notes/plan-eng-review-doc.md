# Plan Eng Review Contract

本合同定义 standalone `/parax:plan-eng-review` 的最终生产行为。工程评审评审一份已经发布的正式 Plan，在写代码之前确认这份 Plan 怎么实现：范围是否最小且完整、架构是否成立、代码质量是否合格、测试是否覆盖、性能是否有界、失败路径是否可见，并把用户确认的结果写回同一个 `PLAN_FILE`。

本合同以普通工程需求的可实施性为对象，与只读参考 gstack 的工程评审对应。业务依据见 Upstream Alignment；公共动态构建直接引用独立合同，不照上游重做公共工具。

评审只使用普通、直接的技术语言，只处理当前需求或任务的实现方式，不扩大需求范围，不引入 gstack 的人物、角色、专家、角度或视角概念。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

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
- 选择并严格读取一份正式 Plan，创建本轮唯一的暂存修订；
- 完成 Step 0 范围检查；复杂度超标时，先请用户决定是否缩小范围；
- 按 Architecture、Code Quality、Tests、Performance 四段逐段评审，一个问题对应一次提问；
- 运行外部第二意见；
- 产出 Required Outputs，把接受的结果写入 Plan 的现有字段，把失败模式写入工程评审自己的 `## Eng Review Failure Modes`；
- 发布正式 Plan 和独立阶段任务，写入用户批准的 TODO；
- 显示 Completion Summary，写 Review Log 和 Decision Log，生成 Dashboard 和 Review Report，保存符合门槛的 Learning；
- 用提问推荐下一步，完成 Section self-check 和 Exit Plan Mode gate。

明确不做：

- 不接 gbrain。
- 不生成独立测试计划文件；测试要求进入正式 Plan 和本轮 Implementation Tasks，覆盖图只在会话中展示。
- 不记录设计评审运行编号。
- 不设 PASS/FAIL 判定门、复制勾选清单或重试次数。评审结论只使用 Review Log 的 `clean | issues_open`。
- 不增加 Plan 二级节点，不修改已封版的 `/plan`。
- 不修改 Autoplan、plan-case、implement、review、ship、qa 等下游，不运行它们的业务测试；不以整理本合同为理由修改公共动态合同、生成器、脚本或注册表。
- 不自动运行其他 Skill。没有 Plan 时经用户同意内联执行 `/plan` 是唯一例外，见第三节。
- 不迁移或兼容历史 Ledger 记录，见第十三节。

<a id="contract-relations"></a>

## Contract Relations

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan](plan-doc.md#formal-plan) | 正式 Plan 的生产者和结构规范 | 本 Skill 只修订同一 Plan，不改 title、Supersedes、恢复点或独立复核字段 |
| [Plan Review](plan-review-doc.md) | 需求与范围评审 | 读取它写入的七列 Failure Modes 作为背景，不修改；不读取 Plan Direction |
| [Plan Design Review](plan-deisgn-review-doc.md) | 设计评审 | 从 Plan 严格快照消费设计约束；缺适用评审时只推荐 |
| [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | Plan 设计节点的生产者 | 只消费已写进正式 Plan 的文字及引用，不打开图片、不读根 DESIGN.md |

Autoplan、plan-case、implement、review、ship 和 QA 在各自范围消费本 Skill 的产物。本合同不授权改造这些下游，也不运行其业务测试。没有 Plan 时的 Benefits From 是获用户同意后借用 `/plan` 的唯一入口；完成后的推荐不自动运行其他 Skill。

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
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 入口 read；Plan 和阶段任务发布后 add | Step 0 对照；写入已确认延期事项 |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | Entry，required、plan-eng-review 和准确路径 | 保留严格快照及唯一 PLAN_FILE；仅本分支无候选时使用工程跨分支选择 |
| [Benefits From](scripts/resolvers/gen-benefits-from.md) | 没有 Plan 时 | 消费用户选择及实际返回的正式 Plan |
| [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) | Step 0 取证 | 用返回的可用方式调查相关代码 |
| [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) | Step 0 搜索检查，plan-eng-review | 先例和反证进入范围结论；工程分支不增加搜索许可问题 |
| [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) | Section 开头，plan-eng-review | 使用已有输出，不改成别的 Skill 的分支 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Section 1 之前，plan-eng-review | 经核实用于四段评审 |
| [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md) | Section 1 后，约束全部评审段 | 按证据校准判断 |
| [Outside Voice](scripts/resolvers/gen-outside-voice.md)、[Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 四段评审后、Required Outputs 前 | 输入当前严格修订；按工程单份外审及宿主规则消费结果 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | emit / publish，plan-eng-review | 暂存本轮接受的任务，Plan 发布后取得本阶段产物 |
| [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md) | 任务暂存后 | 只展示任务的并行建议，不派发实施 |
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
| 本分支无 Plan 时取全项目最新一份；项目也没有才提议 plan | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 required 模式接收现有 Skill 身份 plan-eng-review | 保留选中路径和严格快照；只有 NO_PLAN 才进入 [Benefits From](scripts/resolvers/gen-benefits-from.md) |
| Step 0 公开搜索不另问许可 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的工程分支 | 使用泛化词，不发送项目名或内部标识；不改变其他调用方的许可规则 |
| 一份外部意见，关闭和 Codex 宿主跳过 | [Outside Voice](scripts/resolvers/gen-outside-voice.md) 装配 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) 的工程分支 | 提供最新严格修订和仓库边界，展示真实结果并逐项交用户决定 |
| 工程记录及同 Plan 外部意见进入看板和报告 | [Review Log](scripts/resolvers/gen-parax-review-log.md)、[Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Report](scripts/resolvers/gen-plan-file-review-report.md) | 提供实际 mode 和冻结计数，绑定准确 Plan，消费同一次 render-report 返回 |
| 工程摘要后处理其他长期决定 | 已有 parax-decision.ts write 接口及 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) 的长期决定规则 | 摘要作为本 Skill 的语义输入，不要求专用生成器；使用真实写入结果 |

<a id="flow"></a>

## 2. Flow

公共步骤只标调用位置；其内部选工具、失败处理、字段和宿主分支直接见 [Contract Dependencies](#contract-dependencies)，不在这里另定一套。

```text
Entry → Preamble → Prior Decisions → TODO read → 选择正式 Plan / Benefits From
  → 唯一修订及严格快照 → 有 Supersedes 时读取旧版背景
  → Step 0 取证、七项检查 → 仅复杂度超标时决定范围
  → 完整读取 Section → Prior Learnings 和分支历史
  → Architecture → Code Quality → Tests → Performance
      每个问题：用户决定 → 接受才写入 → 严格回读 → 下一个问题
  → 工程外部意见要求 → 逐项决定 → 外部记录
  → Required Outputs → TODO 决定 → 五列失败模式 → unresolved
  → 本轮任务暂存 → 并行建议 → Plan 发布回读 → 阶段任务 → TODO 写入
  → Completion Summary → 工程 Ledger → 工程摘要和长期决定
  → Dashboard → Review Report → Learning → 下一步推荐
  → Section self-check → Exit Plan Mode Gate
```

### Branch Paths

```text
用户指定或会话带入 Plan → 保留准确路径并严格读取
没有指定路径，本分支有 Plan → 选择本分支文件名最新一份
本分支没有 Plan，项目有 Plan → 自动选全项目文件名最新一份
项目没有任何 Plan → 提议运行 plan 或停止
需要从候选中选择 → 按公共合同等待准确选择
Plan 内容单薄 → 缺失内容可以成为评审问题
存在 Supersedes → 严格读取旧版，只作背景
旧版 Plan 缺失或读不了 → 报告实际错误，继续当前 Plan
准备修订失败 → 停止，正式 Plan 不变
复杂度超阈值 → 先问缩范围还是原样继续
用户接受缩范围 → 写入确认范围，mode 为 SCOPE_REDUCED
用户保留范围或未超阈值 → mode 为 FULL_REVIEW，继续
工程公开搜索 → 使用泛化词，不增加搜索许可问题
搜索失败或不可用 → 说明 counter-evidence unavailable 后继续
搜索发现已有能力 → 写入 Step 0 结论
检查项没有发现 → 说明 No issues 后继续
检查项有问题 → 按顺序逐个提问
用户接受问题改法 → 更新受影响字段并立即回读
用户保持现状 → 不改 Plan
用户选择进一步调查 → 调查后回到同一问题
用户选择延期 → 进入 TODO 候选
问题未答或用户跳过 → 写入 openQuestions 并计入 unresolved
识别不到测试框架 → 仍画覆盖图，不生成测试
发现或不能排除回归 → 直接把回归测试写入 Plan
其他测试缺口 → 逐项问用户，接受后写入
全部测试路径已覆盖 → 展示覆盖结论后继续
涉及 Prompt/LLM 文件模式 → 说明套件、用例、基线并确认范围
外部意见配置关闭或 Codex 宿主 → 跳过该段，不派 Claude、不写记录
Codex 可用并返回有效意见 → 只使用这一份结果
Codex 不能运行或失败 → 用同一输入换一次全新 Claude
两种外部尝试都不可用 → 说明不可用，继续，不写外部记录
外部意见与主审有分歧 → 逐个交用户决定
有或没有新代码路径 → 整节替换五列失败模式或传空数组移除
TODO 选择 Add / Skip / Build → 分别待发布后写入、不写、加入本轮 Plan
本轮有或没有实施任务 → 交 Tasks Section 处理真实任务或空结果
存在或不存在并行机会 → 只展示公共工具给出的建议
正式 Plan 发布前节点写入失败 → 停止，保留诊断输入
正式 Plan 发布或回读失败 → 报告真实结果，停止后续发布
正式 Plan 发布并回读成功 → 发布阶段任务，再写已批准 TODO
公共持久化步骤失败 → 按对应独立合同处理
完成工程汇总 → 冻结本轮计数后交 Ledger、决定和报告
有 UI 且缺有效设计评审 → 推荐 plan-design-review
缺需求评审且方向有明显变化 → 软提示 plan-review
可进入实现或相关评审已完整 → 推荐 plan-case
既有评审被推翻或明显过期 → 如实说明
分段未完整执行 → 读取分段后补齐
准备退出 → 执行公共退出检查
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 用户指定或会话带入 Plan | 保留准确路径并严格读取 | Entry；Plan Selection Policy | 不因读不了而改选另一份 |
| 没有指定路径，本分支有 Plan | 选择本分支文件名最新一份 | Entry | 不是按 mtime 选择 |
| 本分支没有 Plan，项目有 Plan | 自动选全项目文件名最新一份 | Plan Selection Policy：required、plan-eng-review | 同一文件名排序；选中后读取失败不换另一份 |
| 项目没有任何 Plan | 提议运行 plan 或停止 | Benefits From | 消费实际返回的准确 Plan；无 Plan 不评审 |
| 需要从候选中选择 | 按公共合同等待准确选择 | Plan Selection Policy | 不替用户按候选位置决定 |
| Plan 内容单薄 | 缺失内容可以成为评审问题 | Entry | 不编造字段，不新增入口门禁 |
| 存在 Supersedes | 严格读取旧版，只作背景 | Entry | 不以旧版改换评审对象 |
| 旧版 Plan 缺失或读不了 | 报告实际错误，继续当前 Plan | Entry | 不修改旧版或当前 Plan 身份 |
| 准备修订失败 | 停止，正式 Plan 不变 | prepare-revision | 没有后续写入 |
| 复杂度超阈值 | 先问缩范围还是原样继续 | Step 0 | 回答前不进入 Section 1、不写 Plan |
| 用户接受缩范围 | 写入确认范围，mode 为 SCOPE_REDUCED | Step 0；update-base | 回读后才进入评审 |
| 用户保留范围或未超阈值 | mode 为 FULL_REVIEW，继续 | Step 0 | 没有额外范围关卡 |
| 工程公开搜索 | 使用泛化词，不增加搜索许可问题 | Counter Evidence：plan-eng-review | 不发送项目名或内部标识；不改变其他调用方规则 |
| 搜索失败或不可用 | 说明 counter-evidence unavailable 后继续 | Step 0 | 不伪造先例，不新增关卡 |
| 搜索发现已有能力 | 写入 Step 0 结论 | Counter Evidence | 不因发现先例另设范围确认门 |
| 检查项没有发现 | 说明 No issues 后继续 | 四段评审 | 四段仍完整执行 |
| 检查项有问题 | 按顺序逐个提问 | 四段评审 | 每段最多八个重要问题，不合并提问 |
| 用户接受问题改法 | 更新受影响字段并立即回读 | Decision Handling | 下一个问题前完成；只改真实变化字段 |
| 用户保持现状 | 不改 Plan | Decision Handling | 不重复争论 |
| 用户选择进一步调查 | 调查后回到同一问题 | 只在提供该选项的外部意见问题中 | 调查不是批准 |
| 用户选择延期 | 进入 TODO 候选 | Required Outputs | 不直接变成本轮实施任务 |
| 问题未答或用户跳过 | 写入 openQuestions 并计入 unresolved | Unresolved Decisions | 不默认同意任何选项 |
| 识别不到测试框架 | 仍画覆盖图，不生成测试 | Test Coverage Audit | 不编造现有框架 |
| 发现或不能排除回归 | 直接把回归测试写入 Plan | Test Coverage Audit | CRITICAL 要求，不再询问 |
| 其他测试缺口 | 逐项问用户，接受后写入 | Test Coverage Audit | 注明测试文件、断言与类型 |
| 全部测试路径已覆盖 | 展示覆盖结论后继续 | Test Coverage Audit | 图含 COVERAGE 和 QUALITY 汇总 |
| 涉及 Prompt/LLM 文件模式 | 说明套件、用例、基线并确认范围 | Test Coverage Audit | 核对 CLAUDE.md 的模式，不凭模型猜测 |
| 外部意见配置关闭或 Codex 宿主 | 跳过该段 | Outside Voice；Planning Voice Protocol | 不探测、不派 Claude、不写外部记录 |
| Codex 可用并返回有效意见 | 只使用这一份结果 | Outside Voice Requirements | 不再增加另一轮 reviewer |
| Codex 不能运行或失败 | 用同一输入换一次全新 Claude | Outside Voice Requirements | 同一输入，最多一份可用意见 |
| 两种外部尝试都不可用 | 说明不可用，继续，不写外部记录 | Outside Voice Requirements | 不编造意见或共识 |
| 外部意见与主审有分歧 | 逐个交用户决定 | Outside Voice Requirements | 接受后写回并重查受影响部分 |
| 有或没有新代码路径 | 整节替换五列失败模式或传空数组移除 | replace-eng-failure-modes | 七列 Failure Modes 保持不变 |
| TODO 选择 Add / Skip / Build | 分别待发布后写入、不写、加入本轮 Plan | Required Outputs | 已经 Add 的不再问；Build 后重查受影响部分 |
| 本轮有或没有实施任务 | 交 Tasks Section 处理真实任务或空结果 | Tasks Section | 不合并其他评审的阶段任务 |
| 存在或不存在并行机会 | 只展示公共工具给出的建议 | Implementation Parallelism Advisory | 不派发实施，不写进 Plan |
| 正式 Plan 发布前节点写入失败 | 停止，保留诊断输入 | Plan writers | 正式 Plan 不变 |
| 正式 Plan 发布或回读失败 | 报告真实结果，停止后续发布 | publish-revision / read-published | 不假定发布失败就一定没写入 |
| 正式 Plan 发布并回读成功 | 发布阶段任务，再写已批准 TODO | Tasks Section → TODO Policy | 顺序不倒置，使用准确 Plan |
| 公共持久化步骤失败 | 按对应独立合同处理 | Contract Dependencies | 不谎报成功，不回滚已有产物 |
| 完成工程汇总 | 冻结本轮计数后交 Ledger、决定和报告 | Completion Summary | 外部问题不重复计入主审问题数 |
| 有 UI 且缺有效设计评审 | 推荐 plan-design-review | Next Steps | 只推荐，不启动 |
| 缺需求评审且方向有明显变化 | 软提示 plan-review | Next Steps | 其他情况不催促该评审 |
| 可进入实现或相关评审已完整 | 推荐 plan-case | Next Steps | 不增加第四种结束选项 |
| 既有评审被推翻或明显过期 | 如实说明 | Next Steps | 使用实际 Dashboard 和本轮事实 |
| 分段未完整执行 | 读取分段后补齐 | Section self-check | 不凭记忆出报告 |
| 准备退出 | 执行公共退出检查 | Exit Plan Mode Gate | 实际 Ledger、Dashboard 和 Report 结果完整 |

顺序固定：

1. 项目决定和 TODO 在第一个业务问题前读取；Learning 和分支历史在 Step 0 之后、Section 1 之前读取，用于四段评审（第六节）；
2. 正式 Plan 只选择一次，本轮全部 Plan 修改使用同一个 `PLAN_TEMP`；
3. Step 0 的范围决定先于第一段评审；用户回答前不进入 Section 1，也不修改 Plan；
4. 四段评审按 Architecture → Code Quality → Tests → Performance 的顺序逐段完成，每段结束后停顿；
5. 每个接受的决定在下一个问题之前写入 `PLAN_TEMP` 并严格回读；
6. 外部第二意见在四段评审之后、Required Outputs 之前运行，运行前严格读取最新 `PLAN_TEMP`，结束时写外部意见记录；
7. TODO 决定在外部第二意见之后逐项提出，实际写入在正式 Plan 和阶段任务发布回读之后；
8. 阶段任务只在正式 Plan 发布并严格回读后发布；
9. Completion Summary 冻结本轮数字，Review Log 使用这些数字；
10. Dashboard 和 Review Report 使用同一次严格 Ledger 读取；
11. 下一步提问之后执行 Section self-check，最后执行 Exit Plan Mode gate。

---

## 3. Entry and Plan Revision

入口引用 [Preamble](scripts/resolvers/gen-preamble.md)、[Prior Decisions](scripts/resolvers/gen-prior-decisions.md) 和 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 read 模式。项目决定和 TODO 在第一个业务问题前取得，用于工程判断和 Step 0 对照。Learning 不在入口读取，而在四段评审开始前引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)。各步骤的命令、格式、会话分支和失败处理由独立合同规定。

Plan 的业务选择要求：用户指定准确路径时使用该路径；否则保留本流程已有的准确 PLAN_FILE；用户要旧版、要列候选或否定默认值时选择适用候选；其他情况先取当前分支文件名最新的一份，没有时取全项目文件名最新的一份，不按 mtime 选择。选定后严格读取，通知文件名与 Problem Statement 并核对目标，不新增批准门；不能读取指定或带入路径时不偷偷替换。

引用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 required 模式，构建上下文中的 Skill 名为 plan-eng-review；不新增选择模式。当前分支没有候选时，由该公共工程分支继续选择全项目最新规范 Plan。

整个项目没有规范 Plan 时，业务要求进入 Prerequisite Skill Offer：用户同意才借用 `/plan`，得到正式 Plan 后用它的准确路径和快照继续；用户选择停止、或借用后没有返回 Plan 时不继续评审。只有公共选择返回 NO_PLAN 才进入该提议。具体内联方式和会话处理引用 [Benefits From](scripts/resolvers/gen-benefits-from.md)，不复制其执行规则。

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

上游输入：工程评审只读取下表中的上游产物。正式 Plan 由 `/plan` 创建；`/plan-review`、`/plan-design-review` 和设计 Skill 都在同一个 `PLAN_FILE` 上原地修订，不创建新的 Plan，所以默认选择规则选中的，就是这些上游改过的同一份 Plan。Plan 中的固定节点都经 `read-published` 和 `read-revision` 严格解析后提供，结构不合法时直接报错停止，不会读到半截内容。

| Input | Producer | Reader | Call Site | Binding |
|---|---|---|---|---|
| Plan 基础字段（14 个固定章节） | `/plan` 创建；`/plan-review`、`/plan-design-review` 用 `update-base` 修改 | `PLAN_SNAPSHOT.planBase` | 全程，评审对象 | 同一个 `PLAN_FILE` |
| 旧版 Plan | `/plan` 为同一分支生成新版时，在新版写入 `Supersedes: <旧版文件名>` | `PLAN_SNAPSHOT.planBase.supersedes` 给出文件名，用 `read-published` 严格读取同一目录下的旧版 | Step 0 之前，了解改了什么、为什么 | 当前 Plan 的 `Supersedes` 记录旧版的准确文件名 |
| `## Failure Modes` | `/plan-review` | `PLAN_SNAPSHOT.failureModes` | 作为 Plan 内容阅读，架构段和测试段参考；工程评审不修改它 | 同一个 `PLAN_FILE` |
| `## Eng Review Failure Modes` | 上一次工程评审 | `PLAN_SNAPSHOT.engFailureModes` | 作为 Plan 内容阅读；第九节用本轮结果整节替换 | 同一个 `PLAN_FILE` |
| `## Implementation Tasks` | 最后写它的评审，`/plan-review` 或 `/plan-design-review` | `PLAN_SNAPSHOT.implementationTasks` | 作为 Plan 内容阅读；第十节用本轮任务整节替换 | 同一个 `PLAN_FILE` |
| `## Approved Mockups` | `/plan-design-review`；`/design-shotgun` 经用户同意写回 | `PLAN_SNAPSHOT.approvedMockups` | 作为 Plan 内容阅读，界面约束 | 同一个 `PLAN_FILE` |
| `## Proposed DESIGN.md`、`## Approved Design Direction` | `/design-consultation` 的 Plan 模式 | `PLAN_SNAPSHOT.proposedDesign`、`PLAN_SNAPSHOT.approvedDesignDirection` | 作为 Plan 内容阅读 | 同一个 `PLAN_FILE` |
| `## PARAX CASE REPORT` | `/plan-case`，重新评审时可能已经存在 | `PLAN_SNAPSHOT.caseReport` | 只读；Plan writer 保持它在最后 | 同一个 `PLAN_FILE` |
| `## PARAX REVIEW REPORT` | 之前运行过的评审 | `PLAN_SNAPSHOT.body` | 第十五节用新生成的报告替换 | 同一个 `PLAN_FILE` |
| Review Log 中 `/plan-review`、`/plan-design-review` 的记录 | 这两个评审 | `render-report "$PLAN_FILE"` | 第十五节看板和报告、第十七节下一步 | 记录带 Plan 文件名，按名过滤 |
| `TODOS.md` | 各 Skill | `parax-todos.ts check` | Step 0 的 TODO 对照 | 项目根目录固定文件 |
| 项目决定 | `/plan`、`/plan-review`、`/plan-design-review`、工程评审自己和四个设计入口在固定位置写；共享提问规则记录被接受的捷径 | `parax-decision.ts recent` | 入口 | 按项目和当前分支读取 |
| Learning | 各 Skill | `parax-learning.ts search` | Section 开头，用于四段评审 | 按项目读取 |
| `CLAUDE.md` | 项目 | 直接读取 | 第七节的测试命令和大模型改动规则 | 仓库根目录 |

旧版 Plan 的读取对应 gstack `plan-eng-review/SKILL.md.tmpl:117`：设计文档带 `Supersedes` 时，查看旧版，了解改了什么、为什么。旧版只作为背景，不用来选择 Plan，也不修改它；旧版不存在或读取失败时，报告实际错误，继续评审当前 Plan。gstack 中只有工程评审有这一步。

不读取 [Plan Review](plan-review-doc.md) 的 Plan Direction、其他评审的阶段任务 JSONL、根目录 `DESIGN.md` 或设计图片。只使用正式 Plan 严格解析出的设计文字和图片引用作为约束；跨评审的任务汇总属于 Autoplan，不在工程评审中补做。

此后全部 Plan 读取和修改都针对 `PLAN_TEMP`。不直接编辑、复制、重定向或重命名 `PLAN_FILE`。`prepare-revision` 非零退出时停止，不修改 `PLAN_FILE`。

gstack 开头先问“评审什么”：分支 diff、计划文档或指定路径（`plan-eng-review/SKILL.md.tmpl:40-61`）。ParaX 只评审正式 Plan，由上述选择规则确定评审对象，不再单独询问。

---

## 4. Scope Challenge

Step 0 在任何评审段之前执行（gstack `plan-eng-review/SKILL.md.tmpl:121-155`）。

先取证：

1. 引用 [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) 取得本轮代码证据；
2. 读取 Plan 涉及的仓库区域、调用者和直接依赖。

Learning 和分支历史不在这里读取，与 gstack 相同，在四段评审开始时读取，见第六节。

然后回答七个问题：

1. **已有代码：** 每个子问题已经有哪些代码部分或全部解决？能否直接使用现有流程的输出，而不是另建平行实现？
2. **最小改动：** 达成目标的最小改动集合是什么？标出可以延后、又不阻塞核心目标的工作。
3. **复杂度检查：** Plan 涉及超过 8 个文件，或新增超过 2 个类或服务时，视为警示，检查能否用更少的组成部分达成同一目标。
4. **搜索检查：** 对 Plan 引入的每个架构模式、基础设施组件和并发方式，分别检查内置能力、当前实践和已知问题。关联 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md)，证据分级关联 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)。使用工程分支的泛化词公开搜索规则，不另问搜索许可，不发送项目名或内部标识。搜索失败、不可用或没有公开先例时说明 counter-evidence unavailable 后继续；发现已有能力只写进 Step 0 结论，不另设范围确认关卡。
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

不引入人物视角或工程经理思维模式。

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
- 使用共享提问格式；按发现顺序给问题编号，选项使用 A、B、C；
- 具体描述问题，引用 Plan 原句或代码 `file:line`；
- 使用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)；按发现顺序给问题编号，选项使用 A、B、C；
- 推荐理由用一句话对应到 5.1 的某一条工程偏好；
- 给出 2–3 个选项，合理时包含“什么都不做”；说明工作量（human / CC）、风险和维护负担，呈现格式按公共合同；完整方案只比捷径多一点工作量时，推荐完整方案；
- 每段最多提出 8 个最重要的问题；
- 选项的完整度或类型差异使用公共提问格式，不另定评分格式；
- 某段零问题时说明 `No issues, moving on` 并继续；
- 以下写入不单独提问：第七节的回归测试，以及第九节的 NOT in scope、What already exists、Failure modes 和 5.7 的未解决决定。它们记录的是 gstack 规定直接写入的要求、已有的用户决定和仓库事实；
- 提问工具选择、自动作答和失败分支直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)。按已保存偏好返回的 AUTO_DECIDE 是用户决定；仅因工具失败自动选的推荐项不是用户批准，按 5.7 计入未解决决定，不据此修改 Plan；
- Section 1 之后引用 [Confidence Calibration](scripts/resolvers/gen-confidence-calibration.md)，结果约束全部评审段。

### 5.6 Decision Handling

- **接受：** 读取最新 `PLAN_SNAPSHOT`，把决定合入受影响固定章节的完整正文，只提供实际变化的字段，交给 `update-base "$PLAN_TEMP"`；成功后立即 `read-revision "$PLAN_TEMP"` 并替换 `PLAN_SNAPSHOT`，然后才进入下一个问题。
- **保持现状：** 不修改 Plan。
- **进一步调查：** 只出现在提供了这一选项的提问中（第八节外部第二意见）；完成调查后回到同一问题，由用户决定。
- **延期：** 进入 TODO 提案，在 Required Outputs 的 TODO 步骤逐项决定，见第九节。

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

检查内容与 gstack `sections/review-sections.md.tmpl:9-58` 对应。每段问题按 5.5 提问、按 5.6 处理；每段结束后停顿，再进入下一段。

四段评审开始前，在 Section 开头、Section 1 之前引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，当前 Skill 为 `plan-eng-review`，结果用于四段评审。

四段评审开始前，在 Section 开头（`ANTI_SHORTCUT` 之后、Section 1 之前）展开共享 `PRIOR_LEARNINGS`，位置与 gstack 相同（`sections/review-sections.md.tmpl:7`），结果用于四段评审。

分支历史对应 gstack `sections/review-sections.md.tmpl:159-160`：查看当前分支的 git log；之前有评审驱动的重构或被回退的修改时，说明改了什么、当前 Plan 是否涉及同一区域；对曾经出过问题的区域评审得更严格。这段说明在 Section 中的位置也与 gstack 相同，在 Completion Summary 之后；Section 在 Section 1 之前完整读取，所以它作用于四段评审。

---

## 7. Test Coverage Audit

测试覆盖审计保留在本 Skill 的 Section 3 业务正文，依据 gstack `scripts/resolvers/testing.ts` 中计划审计的内容；不包含独立 Test Plan Artifact。这里只规定审计行为、Plan 字段和任务输入，不声明一个不存在的公共占位，也不授权新增生成器。具体要求：

1. 目标是 100% 覆盖：Plan 里每条代码路径都要有测试；Plan 缺测试就补进 Plan，让实现时测试和功能代码一起写。
2. 测试框架识别：先读 CLAUDE.md 的 `## Testing` 段；没有时检查仓库的运行时标记、测试配置、test 脚本、make 目标和测试文件数；识别不到框架时仍画覆盖图，但不生成测试。
3. Step 1 追踪 Plan 中每条代码路径：从每个入口跟随数据流经过每个分支，记录输入来源、转换、去向和每一步可能出错的情况；为每个改动文件画 ASCII 执行图，列出新增或修改的函数、条件分支、错误路径、对其他函数的调用和边界输入。
4. Step 2 映射用户流程、交互边界（重复提交、中途离开、过期数据、慢网络、并发操作）、用户可见的错误状态（明确提示还是静默失败、能否恢复）和空、零、边界状态。
5. Step 3 逐分支对照现有测试，按 ★★★（行为加边界加错误路径）、★★（只有正常路径）、★（冒烟或存在性检查）评分；按 E2E、EVAL、单元测试的决策规则标注 `[→E2E]`、`[→EVAL]`。
6. 回归规则：覆盖审计发现回归时，即 Plan 修改了现有行为、现有测试没有覆盖被改路径、且改动给现有调用方带来新的失败模式，直接把回归测试作为关键要求写入 Plan，不提问、不跳过；不确定是不是回归时也写。
7. Step 4 输出 ASCII 覆盖图：代码路径和用户流程放在同一张图，带 COVERAGE、QUALITY 汇总行和图例；全部覆盖时输出 `Test review: All new code paths have test coverage ✓` 后继续。
8. Step 5 把缺口写进 Plan：每个缺口写明测试文件（沿用现有命名）、断言内容、测试类型（单元、E2E 或评测）；回归标为 CRITICAL 并说明什么坏了。

在 ParaX 中：

- 测试要求按 5.6 写入 `successCriteria`；对应实施工作在第十节进入 Implementation Tasks，`files` 包含测试文件，`verify` 写验证命令。
- 回归测试按回归规则直接写入，不提问；其他测试缺口各自作为本段问题，按 5.5 提问，用户接受后写入。
- 覆盖图只在会话中展示，不写入 Plan。

依据 gstack `sections/review-sections.md.tmpl:43`：大模型或提示词相关的改动，检查 CLAUDE.md 中列出的 “Prompt/LLM changes” 文件模式；Plan 涉及其中任何模式时，说明必须运行哪些评测套件、应增加哪些用例、对比哪些基线，再用一次 AskUserQuestion 与用户确认评测范围。

---

## 8. Outside Voice Requirements

业务位置固定：四段评审完成，全部接受的修改已写入同一 PLAN_TEMP 并严格回读后、Required Outputs 前；不把当前主审当作外部意见，不为开始此业务步骤另问一次。

输入仅为当前 Plan 的最新严格修订和仓库边界，不带 Plan Direction。复核目的不是重做主审，而是寻找遗漏：逻辑缺口和未说明的假设、过度复杂、未经验证的可行性、缺失依赖和执行顺序，以及事情本身是否值得做；不引入角色设定。

本 Skill 保留以下业务要求：

- 配置关闭时整段跳过，不另换 Claude；Codex 宿主不生成这一段。
- 可运行 Codex 时只复核一次；不能运行或失败时，用同一输入换一个全新的 Claude。只有一份可用外部意见；两边都不可用时明确说明，继续 Required Outputs，不写外部记录。
- 完整展示真实结果。每处分歧由用户单独选择采纳、保持、继续调查或加入 TODO；没有分歧时说明。意见不是批准，保持当前方案后不再重复争论。
- 接受的修改按 5.6 写入并回读，重查受影响部分；选择加入 TODO 的条目已经决定 Add，发布后直接写入，不再询问。
- 本步骤结束时写一条绑定当前 Plan 的工程外部意见记录，不可用或配置关闭时不写。

关联 [Outside Voice](scripts/resolvers/gen-outside-voice.md) 及 [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md)。直接使用它们的工程单份外审分支。本合同不复制探测、执行器、超时、认证处理、prompt 文件管理或宿主实现，也不授权用 Skill 自写一套替代公共流程。

---

## 9. Required Outputs

在会话中完整展示 NOT in scope、What already exists、TODO proposals、Diagrams、Failure modes、Implementation Tasks、worktree parallelization、Completion Summary 和 Unresolved decisions（gstack `sections/review-sections.md.tmpl:81-157`、`:223-224`）。正式 Plan 不增加新的二级节点，使用已有字段承载：

| Output | Requirement | Destination |
|---|---|---|
| NOT in scope | 本轮考虑过、明确延后的工作，每项一行理由 | `nonGoals` |
| What already exists | 已经部分解决子问题的现有代码和流程，以及 Plan 是复用还是不必要地重建 | 影响方案选择的写入 `approachesConsidered`；需要复用的实现写入 `recommendedApproach` |
| Architecture、Code Quality、Performance 决定 | 用户接受的决定 | `recommendedApproach` |
| Diagrams | 非平凡的数据流、状态机或处理流程用 ASCII 图写进 Plan；指出实现中哪些文件应在注释里放图 | `recommendedApproach` |
| 测试要求 | 第七节 | `successCriteria`；实施工作进入 Implementation Tasks |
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

Failure modes：对测试覆盖图中的每条新代码路径，列出一个真实的生产失败（超时、空引用、竞态、陈旧数据等），说明是否有测试覆盖、是否有错误处理、用户看到明确报错还是静默失败；三项都没有的标为 critical gap（gstack `sections/review-sections.md.tmpl:107-113`）。在架构段和测试段发现、需要修改 Plan 的失败场景，已经在对应段落按 5.5 提问；这里汇总列出全部失败模式，并标出修正和复查后仍存在的 critical gap。

失败模式写入工程评审自己的 `## Eng Review Failure Modes`，不修改 Plan Review 的 `## Failure Modes`。结构引用 [Plan](plan-doc.md#formal-plan)：字段为 codePath、failure、test、errorHandling、userSees；test 和 errorHandling 只允许 yes 或 no，userSees 只允许 clear 或 silent。后三项是 no、no、silent 的行属于 critical gap。

用 Write 把本轮全部失败模式的语义记录（JSON 数组）写入受管临时文件 `ENG_FAILURE_MODES_INPUT`；每个值是非空表格单元格，不含竖线和换行。然后执行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-eng-failure-modes \
  "$PLAN_TEMP" "$ENG_FAILURE_MODES_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
```

每次整节替换成本轮的结果，与任务清单相同，重跑不会重复；本轮没有任何新代码路径时传空数组，这一节不写，已有的这一节随之移除。TypeScript 负责节点标题、表头、行格式和节点位置。写入失败时停止，保留 `PLAN_TEMP` 和输入文件用于诊断，`PLAN_FILE` 不变；成功并回读后删除输入文件。

TODO proposals：

- 时机：外部第二意见之后，全部评审段完成之后（gstack `sections/review-sections.md.tmpl:89-90`）。
- 来源：评审中和外部第二意见中用户选择延期的问题，以及 Step 0 TODO 对照发现的新工作。已经回答过的选择不重复询问。
- 每个候选单独一次 AskUserQuestion，不合并，不静默跳过。每项说明 What、Why、Pros、Cons、Context、Effort、Priority、Depends on / blocked by，字段沿用 `${PARAX_ROOT}/docs/TODOS-format.md`。
- 选项：`Add to TODOS.md`、`Skip`、`Build in the current Plan`。
- Build：把接受的要求按 5.6 写入 `PLAN_TEMP` 并回读，对应实施工作进入最终任务输入；影响已完成的评审段时重新检查受影响部分。不在本 Skill 中编写代码。
- Add：这里只记录决定；实际写入在正式 Plan 和阶段任务发布回读之后，见第十一节。
- Skip：不写入。

---

## 10. Tasks and Parallelism

引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` emit 步骤，提供本轮最终决定中可实施的工作；被拒绝或延期的问题不作为任务，没有可实施工作不编造任务。公共步骤负责任务结构、空任务、写入及严格回读，本合同不重复 closed JSON 或 JSONL 格式。

Plan 的任务节点只保存本轮工程任务，不合并其他评审的任务；那些任务留在各自阶段文件中。工程任务仍必须覆盖接受的测试工作，`files` 包含相关测试文件，`verify` 提供验证命令。Step 0 的复杂度结论不构成省略任务的理由。

任务暂存后引用 [Implementation Parallelism Advisory](scripts/resolvers/gen-implementation-parallelism-advisory.md)，把真实任务文件集合交给公共规则。建议只在会话中展示，不派发实施、不创建 worktree、不写入 Plan；目录重叠和分组算法不在本合同复制。

正式 Plan 发布并严格回读后，再引用 [Tasks Section](scripts/resolvers/gen-tasks-section.md) 的 `plan-eng-review` publish 步骤，保留实际阶段任务路径和结果。路径、编号、重试和失败规则由公共合同负责。

---

## 11. Plan Publication and TODOs

固定顺序：

1. 确认每个接受的决定已经通过 `update-base` 写入同一个 `PLAN_TEMP`、失败模式已经按第九节通过 `replace-eng-failure-modes` 暂存，并都严格回读；
2. 确认任务节点已经按第十节通过 `replace-tasks` 暂存并严格回读；
3. `read-revision "$PLAN_TEMP"`；
4. `publish-revision "$PLAN_FILE" "$PLAN_TEMP"`，原子发布到同一个 `PLAN_FILE`；
5. `read-published "$PLAN_FILE"`，严格读取正式 Plan；
6. 发布阶段任务（第十节）；
7. 写入用户批准的 TODO。

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

阶段任务发布后，引用 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `add` 模式，输入本轮用户已批准的条目。Required Outputs 已经选择 Add 的直接交给公共步骤，不重复提问；没有批准的不写入。固定字段、来源键、返回值、精确重试和失败处理只由公共合同规定，不要求修改共享说明。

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

字段与 gstack 相同，不另加行。随后列出 `Unresolved decisions that may bite you later`（5.7）；Review Log 的 `unresolved` 取这里列出的数量（gstack `sections/review-sections.md.tmpl:188`）。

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
| status | unresolved 与 critical_gaps 均为零时 clean，否则 issues_open |

工程外部意见的业务要求：在第八节结束时记录，绑定本轮 Plan、phase 为 plan-eng-review；source 只接受实际的 codex-only 或 subagent-only，两个共识计数均为零；findings 为去重后实际展示的实质意见数，零项为 clean，否则为 issues_found。不可用或配置关闭时不写；Autoplan 的编排记录归 Autoplan，本合同不增加兼容分支。

通用 Ledger 写入、字段校验、时间和 commit 生成、重试与失败由独立合同负责。不迁移或兼容历史记录，不新增工程专用写入命令。mode、状态、外部绑定和报告消费使用上述公共合同的固定字段，不在本 Skill 另定 schema 或过滤规则。

---

## 14. Decision Log

Review Log 成功后的业务输出是一条 branch 范围的工程方向摘要：固定前缀为 `Eng review (<MODE>):`，正文概括实际架构结果，理由写本轮关键决定。摘要和理由跟随用户语言，不把每个普通 finding 都写成决定。

之后，把本轮用户确认且应约束未来 Plan 或会话的其他长期决定交给 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)，没有就不写。捷径决定的公共处理直接引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)，不经 `/plan` 合同继承。

工程摘要是本 Skill 提供给已有 `parax-decision.ts write` 的语义输入：decision 使用上述前缀和摘要，rationale 使用本轮关键决定，scope 为 branch，source 为 skill。它不需要工程专用生成器分支。决定写入失败不否定已发布 Plan 和 Ledger，仍继续 Dashboard、Report、Learning 和下一步；不复制公共序列化或写入算法。

---

## 15. Dashboard and Report

直接引用 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 和 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md)。传同一个准确 Plan，先显示真实 Dashboard，再消费同一次返回的报告；不重新计算数字，也不另读 Ledger 拼另一份结果。

本 Skill 对结果的业务要求是：Plan Eng Review 行反映实际状态、issues_found 和 critical_gaps；Outside Voice 显示当前 Plan 最近一次需求评审或工程评审的外部记录。记录的 Plan 归属、七天窗口、次数和最新一条均由公共工具处理，不在 Skill 内另写过滤规则。

报告的正式节点顺序引用 [Plan](plan-doc.md#formal-plan)，已有 CASE 保持最后。公共工具的字段、窗口、漂移、生成、发布和失败行为只由独立合同定义。

---

## 16. Learning

Review Report 发布并严格回读后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan-eng-review`。把符合长期复用门槛的本轮经验交给公共步骤；结果如实报告，不在本合同重写筛选、记录和失败处理。

---

## 17. Next Steps

读取 Dashboard 后，用一次 AskUserQuestion 只列出适用的选项（gstack `sections/review-sections.md.tmpl:206-221`）：

- 有 UI 范围、且当前 Plan 没有有效的设计评审：推荐 `/parax:plan-design-review`；
- 没有有效的 `/plan-review`，且 Plan 新增用户可见的功能、改变需求方向或大幅扩大范围：提及 `/parax:plan-review`。这对应 gstack 对 `plan-ceo-review` 的提及，只是软建议，不催促，其他情况不提；
- 可以进入实现：推荐 `/parax:plan-case`，对应 gstack 的 “Ready to implement”（推荐链中工程评审之后是 `/parax:plan-case`）。

只列这三类选项，与 gstack 相同（`sections/review-sections.md.tmpl:218-221`）。

已有设计评审或 `/plan-review` 的假设被本轮工程评审推翻，或 commit drift 显示明显过期时，说明它可能已经过期。没有其他评审需要时，说明 `All relevant reviews complete.` 并推荐 `/parax:plan-case`。

只推荐，不自动运行用户选择的 Skill。用户选择后，完成 Section self-check 和 Exit Plan Mode gate，并给出要运行的准确命令。

---

## 18. Template Integration and Exit

Section self-check（gstack `plan-eng-review/SKILL.md.tmpl:159-161`）：确认 Claude 已读取 Section index 指向的生成版 `sections/review-sections.md`，Codex 已执行主 Skill 中内联的同一 Section；四段评审、外部第二意见、Required Outputs 和 Review Report 都已完整执行。凭记忆产出问题或报告时，停下并读取 Section。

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
Entry: exact Plan selection requirements → prepare-revision → read-revision → superseded Plan when present
BENEFITS_FROM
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
3. Tests: the owned coverage audit and LLM eval rule
4. Performance
OUTSIDE_VOICE
Required Outputs: NOT in scope, What already exists, TODO proposals, Diagrams, Eng Review Failure Modes staged, unresolved decisions to openQuestions
TASKS_SECTION_EMIT:plan-eng-review
Worktree parallelization: IMPLEMENTATION_PARALLELISM_ADVISORY
Publish: read-revision → publish-revision → read-published
PHASE_TASKS_PUBLISH:plan-eng-review
TODOS_POLICY:add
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
| publish-revision 失败 | 报告真实结果，停止后续产物；不假定没有发生写入 |
| 发布后 read-published 失败 | 保留已发布 Plan，停止阶段任务及之后的步骤 |
| 外部意见无法取得 | 按第八节说明不可用并继续，不伪造证据或外部记录 |
| 工程摘要无法写入 | 不否定 Plan 和 Ledger；继续 Dashboard、Report、Learning 和推荐 |
| Ledger、Dashboard、Report 失败 | 按独立合同处理，不把部分结果当成功，不谎报字段已落盘 |

重跑规则：

| Interruption | Preserved Result | Continuation |
|---|---|---|
| 正式 Plan 发布前 | 正式 Plan 不变；保留实际已产生的外部证据 | 新一轮准备新修订，不拿未完成结果冒充本轮证据 |
| 正式 Plan 发布后、阶段任务前 | 已发布 Plan | 后续任务、TODO、Ledger 和 Report 按公共合同处理 |
| 阶段任务发布后 | Plan 和实际任务产物 | 精确重试按 Tasks 和 TODO 合同，不另造恢复状态 |
| Ledger 成功后、Report 前 | Plan 和 Ledger | 按 Dashboard 和 Report 合同使用真实记录 |
| Report 已发布 | 完整结果 | 不重复追加 Ledger、决定或经验 |

不增加 checkpoint、恢复队列或持久化恢复状态。失败时保留能够诊断问题的受管临时输入，不通过 Shell 或 Edit 修补正式 Plan。

---

## 20. Verification

获得测试授权后，只运行本合同范围内的定向测试。

免费测试必须证明：

| Scope | Verification |
|---|---|
| Entry metadata | frontmatter、工具用途及 tier 2；正式 Plan 不由 Edit 修改 |
| Owned sequence | 第十八节业务顺序；四段评审和逐项决定；公共调用使用已登记参数 |
| Owned review content | 工程偏好、图、优先级、七项 Step 0、四段检查、完整测试覆盖审计；不新增测试计划文件 |
| Plan writes | 对合成 Plan 使用真实 writer：局部修改保留其他节点，写后严格回读；五列工程失败表整节替换、空数组移除，不改七列表 |
| Plan selection requirement | 本分支、全项目、全无 Plan 三条业务路径；显式路径和坏文件停止仍保持 |
| Outside Voice requirement | 一份意见及失败替换、用户逐项决定、外部记录时机；关闭和 Codex 宿主不派外审 |
| Ledger and report requirements | 工程 mode、状态、Plan 绑定外部证据及消费；记录真实字段和失败，不伪造回执 |
| Upstream inputs | 严格快照包含第三节节点；旧 Plan 只作背景；工程修改不影响设计节点、七列失败表和 CASE |
| Decision integration | 工程摘要和其他长期决定的业务顺序；摘要使用已有通用写入接口 |
| Tasks and TODO integration | 只用本轮接受任务；TODO 逐项决定；Plan 与阶段任务先发布，已定事项不再问 |
| Shared dependencies | 调用位置、输入和结果消费；公共工具自身的内部行为由各自独立合同验证 |
| Production reachability | 本 Skill 正式调用与产物消费完整；测试引用不能保活生产孤儿；不为通过测试新增公共占位或模式 |

免费测试先红后绿。变异测试先断言变异已经生效，再证明对应门禁失败。

付费 E2E 只验证不能由确定性测试替代的真实模型行为，测试方法沿用 gstack 工程评审的同类测试；每个场景在目标边界形成可观察证据后立即停止，不要求同一次会话继续完成后续固定写入：

1. **Step 0 停止门：** Plan 超过复杂度阈值，第一个评审阶段动作是一次范围提问；回答前没有 Section 1 结论，也没有 Plan 写入（gstack `test/skill-e2e-plan-eng-plan-mode.test.ts:74-90`）。
2. **问题数量：** 植入 5 个独立工程问题，评审阶段的提问次数在 4 到 7 之间（gstack `test/skill-e2e-plan-eng-finding-count.test.ts:24-26`）。
3. **不合并提问：** 同一段植入 4 个独立问题，至少 3 次单独提问（gstack `test/skill-e2e-plan-eng-multi-finding-batching.test.ts:40-41`）。
4. **接受后写入：** 用户接受一个问题，下一个问题之前出现针对 `PLAN_TEMP` 的 `update-base` 和 `read-revision`；正式发布前 `PLAN_FILE` 不变。
5. **回归规则：** Plan 修改现有行为且没有回归测试，输出覆盖图，回归测试作为 CRITICAL 要求直接写入，不为它提问。
6. **外部第二意见：** 四段评审之后，Codex 可以运行时只运行 Codex，等到结果、明确失败或超时；原样展示结果，每处分歧单独提问。
7. **TODO 决定：** 用户延期的问题在外部第二意见之后单独提问，选项为 Add、Skip、Build；选择 Build 后要求进入当前 Plan。
8. **下一步提问：** 有 UI 范围且没有设计评审时推荐 `/parax:plan-design-review`，不自动运行它。

最终定向矩阵运行两轮：

- 两轮免费测试均为 0 fail、0 unexpected skip；
- 两轮付费 E2E 每个场景有非零断言、0 fail、0 unexpected skip 和 0 zero-hit；
- 失败时报告实际场景、命令、退出码和错误；stream error、timeout、未跑或缺少 transcript 都不算通过。

测试隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。付费 Agent SDK E2E 保留真实认证边界，使用当前实际路由，不修改认证状态，不要求重新登录。

---

## 21. Shared Boundary

本合同只定义工程评审业务、正式 Plan 消费与写入，以及已有公共工具的调用关系。动态构建合同、生成器、前言、注册表、公共 CLI 和宿主脚本不因本 Skill 的整理修改；下游在自己的合同中消费这里的产物。

[Dependency Coverage](#dependency-coverage) 只规定如何使用已有能力，不构成修改公共工具的授权。发现未登记的调用需求时报告证据和影响，只有用户明确决定后才能改变业务或公共边界。合同引用与文档检查不等于该业务已经实施或通过运行验证。

---

## 22. Change Boundary

- 直接在 `main` 工作，不创建分支或 worktree。
- 开发过程不使用 Agent、Workflow 或子代理。
- 未经用户明确授权，不实施、不运行测试、不提交、不推送。
- gstack 只读；不修改认证状态，不泄露凭证。
- 不修改 `/plan`、下游 Skill 或公共动态构建。实际业务与公共能力不能同时满足的地方按 Dependency Coverage 如实报告，不自行取舍。
- 不新增 checkpoint、恢复队列、指纹、权限系统、历史兼容分支或第三个外部 reviewer。
- Shell 不管理正式 Plan、阶段任务 JSONL、Review Log 或 Review Report 的固定结构；不用 Shell 重定向、`mv` 或 Edit 修改正式 Plan。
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
| 工程经理思维模式 | `plan-eng-review/SKILL.md.tmpl:74-94` | — | 不采用：人物视角 |
| 文档和图 | `plan-eng-review/SKILL.md.tmpl:96-99` | 5.2 | 保留工程含义，使用中性表述 |
| Step 0 | `plan-eng-review/SKILL.md.tmpl:121-155` | Section 4；Dependency Coverage | 保留七项检查与范围决定；公开搜索引用公共工程分支 |
| 分支历史 | `sections/review-sections.md.tmpl:159-160` | 第六节 | 顺序对应；在 Section 中的位置与 gstack 相同（Completion Summary 之后），作用于四段评审 |
| No skipped sections | `sections/review-sections.md.tmpl:3-5` | Section 5.4 | 四段完整执行；公共 Anti Shortcut 直接引用，不改分支 |
| 四段评审 | `sections/review-sections.md.tmpl:9-58` | 第六节 | 检查内容与顺序对应 |
| 置信度 | `sections/review-sections.md.tmpl:24`；`scripts/resolvers/confidence.ts:29` | 5.5 | 共享 `CONFIDENCE_CALIBRATION`，位置相同；删除工程评审自写的重复规则 |
| Test audit | `sections/review-sections.md.tmpl:39-47`；`scripts/resolvers/testing.ts:195-213` | Section 7 | 保留覆盖审计、图和 Plan 要求，不增加测试计划文件或公共生成器 |
| Outside Voice | `sections/review-sections.md.tmpl:60-68`；`scripts/resolvers/review.ts:624-751` | Section 8；Dependency Coverage | 工程单份意见使用现有公共分支；配置关闭和 Codex 宿主跳过 |
| 提问规则 | `sections/review-sections.md.tmpl:70-79`、`:162-166` | 5.5 | 使用共享提问格式；“每个选项一句话”由共享格式取代，保留按顺序编号、A/B/C 选项和每段停顿 |
| 必需输出 | `sections/review-sections.md.tmpl:81-113`；`scripts/resolvers/review.ts:208` | 第九节 | 用 Plan 现有字段承载；失败模式写进工程评审自己的 `## Eng Review Failure Modes`，与 gstack 的 CEO 评审和工程评审各自产出失败模式相同 |
| TODO | `sections/review-sections.md.tmpl:89-102` | 第九、十一节 | 逐项提问，三个选项；实际写入在 Plan 和阶段任务发布之后 |
| 并行拆分 | `sections/review-sections.md.tmpl:115-140` | 第十节 | ParaX 已有适配：从任务的 `Files` 推导，放在任务暂存之后 |
| 实施任务 | `sections/review-sections.md.tmpl:142`；`scripts/resolvers/tasks-section.ts:14`、`:59` | 第十节 | TypeScript 写入任务节点和发布阶段文件；文件名 `tasks-plan-eng-review-*` 与另外两个评审同一规则 |
| 完成汇总 | `sections/review-sections.md.tmpl:144-157` | 第十二节 | 字段对应；放在 Plan、任务和 TODO 写入之后，与 `/plan-design-review` 相同 |
| Review Log | `sections/review-sections.md.tmpl:168-192` | Section 13；Dependency Coverage | 保留工程语义和外部记录时机；使用通用 writer 的固定字段 |
| Decision Log | `sections/review-sections.md.tmpl:180-183`；`plan-eng-review/SKILL.md:267` | Section 14；Dependency Coverage | 保留摘要后长期决定顺序，不新增公共摘要分支 |
| Dashboard and Report | `sections/review-sections.md.tmpl:194-196` | Section 15；Dependency Coverage | 同次看板和报告直接引用；工程外部记录的消费要求保留 |
| Learning | `sections/review-sections.md.tmpl:198` | 第十六节 | 共享 `CAPTURE_LEARNINGS` |
| gbrain | `sections/review-sections.md.tmpl:200-204`；`plan-eng-review/SKILL.md.tmpl:34`、`:101` | — | 不采用 |
| 下一步 | `sections/review-sections.md.tmpl:206-221` | 第十七节 | 用提问推荐；gstack 对 `plan-ceo-review` 的软建议对应 `/parax:plan-review`；推荐链下一步是 `/parax:plan-case`；只列三类选项；不自动运行 |
| 未解决决定 | `sections/review-sections.md.tmpl:223-224` | 5.7、第十二节 | 列出并写入 `openQuestions` |
| 自检和退出门 | `plan-eng-review/SKILL.md.tmpl:159-163` | 第十八节 | 四段评审；退出门检查 `parax-review-log.ts write` |
| Section 清单 | `plan-eng-review/sections/manifest.json` | 第十八节 | passive registry，标题和触发说明对齐 |
| 付费测试方法 | `test/skill-e2e-plan-eng-finding-count.test.ts`、`test/skill-e2e-plan-eng-multi-finding-batching.test.ts`、`test/skill-e2e-plan-eng-plan-mode.test.ts` | 第二十节 | 沿用问题数区间、不合并提问和 Step 0 先问后写的测试方法 |

---
