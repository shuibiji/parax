# Plan Contract

## 1. Scope

`/parax:plan` 调查一项工程需求，和用户一起确认前提、比较方案；用户接受完整草稿后，发布一份正式 Plan，交给后续规划评审使用。它只产出正式 Plan，不写代码、不搭项目、不调用实现类 Skill。

`/plan` 对应 gstack 的 `/office-hours`：gstack 产出设计文档，`/plan` 产出正式 Plan。执行骨架、机制、业务接线时机，以及产物的目录、命名、固定节点和读写方式，都与 gstack 一致。与 gstack 不同的只有下面六类，每一处都列在第十节：

1. 去掉人物、角色、视角这些概念；
2. gstack 自己的产品业务：Startup/Builder 两种对话模式、founder signals、builder profile、创始人资源、YC 推荐、设计草图和设计稿、使用遥测；
3. 用户不要的功能：gbrain、`docs/designs/` 仓库副本、eureka 记录文件、捷径代码标记；
4. 同一机制用 TypeScript 更严格地实现：Plan 的写入、读取和修订，相关 Plan 查找，TODO 读取，Spec Review 统计；
5. 用户要求的业务：Phase 3 的第 4、6 项检查，Phase 4 每个方案的 Boundary、Verify、Ships 三项，Plan 的 Motivation、Non-goals、Risks & Drawbacks 三个字段，Handoff 选项中的 `/autoplan`；
6. 我们自己的动态构建：公共前言和全部生成器沿用独立合同；只在本 Skill 指定的时机引用，见 [Contract Dependencies](#contract-dependencies)。

第 4 类，gstack 靠散文让模型做、`/plan` 用 TypeScript 做的地方：

| Stage | Upstream | Plan | TypeScript Contract |
|---|---|---|---|
| 写文档 | 模型按模板用 Write 写文件，自己拼路径、标题和 `Supersedes:`（`office-hours/sections/design-and-handoff.md.tmpl:5-18`、`:47-161`） | `parax-plan.ts publish` | 路径和文件名由代码生成；同分支最新的一份写进 `Supersedes:`；加锁分配文件名，同秒顺延；原子写入，权限 0600；写完严格读回并逐字节比较；只接受 `title` 和十六个字段组成的封闭输入 |
| 审批状态 | 先写 `Status: DRAFT`，用户 Approve 后改成 `APPROVED`（`:55`、`:170`） | Accept 之后才调用 `publish` | 磁盘上不会出现没被接受的 Plan |
| 下游读取 | 下游模型直接读 Markdown（`:519`） | `parax-plan.ts read-published` | 只读规范目录下符合文件名规则的 Plan；做全部结构检查；返回字段顺序固定的 JSON 快照 |
| 修改 | 模型用 Edit 改文件（`scripts/resolvers/review.ts:242`） | `prepare-revision`、各节点写入命令、`update-base`、`publish-revision` | 只改指定节点；每次写入都加锁、检查结构、原子写回、严格读回 |
| 找相关文档 | 用 `grep -li` 搜关键词，模型读命中的文档（`office-hours/SKILL.md.tmpl:151-157`） | `parax-plan.ts find-related` | 校验关键词；严格解析本项目全部 Plan；在固定字段里匹配；返回完整快照 |
| 读 TODO | 模型读 `TODOS.md`（`office-hours/SKILL.md.tmpl:86`） | `parax-todos.ts check` | 严格解析；用退出码区分有 TODO、没有 TODO 和出错 |
| Spec Review 统计 | 用 `echo` 把一行 JSON 追加到 `spec-review.jsonl`，数字由模型填（`scripts/resolvers/review.ts:267-271`） | `parax-spec-review.ts write plan` | 字段封闭，校验取值范围；`skill`、`ts` 和 Plan 文件名由代码加上；写完严格读回 |
| 文档各节 | 模型照模板写各节，空的自己省略（`office-hours/sections/design-and-handoff.md.tmpl:37-42`） | 由 TypeScript 渲染字段 | 标题和顺序固定；`null` 省略节点；空字符串和未知字段被拒绝 |

<a id="contract-relations"></a>

## Contract Relations

本合同拥有正式 Plan 的生产、固定结构及修订接口。公共动态构建只按下表引用，不通过其他 Skill 的合同继承公共规则。

| Contract | Relationship | Handoff |
|---|---|---|
| [Plan Review](plan-review-doc.md) | 评审需求、范围和系统影响 | 消费准确 Plan，写自己的 Failure Modes 和本轮任务 |
| [Plan Design Review](plan-deisgn-review-doc.md) | 评审 Plan 中的设计 | 消费同一正式 Plan，按自身合同处理设计产物 |
| [Plan Eng Review](plan-eng-review-doc.md) | 工程可实施性评审 | 消费同一正式 Plan，写自己的 Eng Review Failure Modes |
| [Design Consultation](design-consultation-doc.md) | 设计提案生产者 | 只按自己的合同修改设计节点 |
| [Design Shotgun](design-shotgun-doc.md) | 视觉候选生产者 | 只按自己的合同修改 Approved Mockups |
| [Design HTML](design-html-doc.md)、[Design Review](design-review-doc.md) | 设计内容消费者 | 按各自入口读取需要的正式字段，不改变 Plan 发布职责 |

跨合同引用说明产物归属，不自动启动这些入口。实际是否启动下一个 Skill 只由 Phase 6 的用户选择决定；Autoplan 等下游消费不属于本合同的验证范围。

<a id="contract-dependencies"></a>

## Contract Dependencies

本 Skill 只规定调用时机、已有模式、语义输入和结果用途。下列合同拥有公共正文、执行方式、错误处理、记录格式和宿主差异；包括只供 `/plan` 使用的生成器，也不在本合同复制其规则，不因整理本 Skill 修改它们。

| Contract | Call Site / Input | Result Use |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md) | 主模板入口，`plan`、tier 2 | 使用公共运行环境和前言规则 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 本轮每个用户决定 | 执行真实决定；不另定问题格式和工具失败分支 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) | 需要恢复上下文或查询以前决定时 | 把返回内容当证据 |
| [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 结束 | 报告本轮真实状态和经验结果 |
| [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md) | 调查和 Phase 2.75 | 为前提和方案提供有来源的证据 |
| [Slug Setup](scripts/resolvers/preamble/gen-slug-setup.md) | 公共入口 | 复用项目身份，不另定项目目录算法 |
| [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | HARD GATE 后、Phase 1 前 | 相关有效决定作为调查约束 |
| [TODO Policy](scripts/resolvers/gen-todos-policy.md) | Phase 1，`read` | 判断哪些已知待办与本需求有关，不写 TODO |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | Phase 1 列出已有 Plan 后，`plan` | 把核实适用的经验用于本轮调查 |
| [Plan Question Format](scripts/resolvers/gen-plan-question-format.md) | Phase 2，已知证据与仍缺的信息 | 收敛工程需求，不替用户选实现细节 |
| [Plan Independent Review](scripts/resolvers/gen-plan-independent-review.md) | Phase 3 后、Phase 4 前，需求、关键回答、前提、外部证据和仓库概况 | 返回证据进入 independentReviewEvidence，并用于方案比较 |
| [Plan Sections](scripts/resolvers/gen-plan-sections.md) | Phase 4.5，已选方案和确认内容 | 填写其十五个语义字段；reviewerConcerns 由 Phase 5 填写 |
| [Sections](scripts/resolvers/gen-sections.md) | 主模板的索引与 plan-writing 分段 | 在 Phase 5 前取得完整分段正文 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | Accept 发布并取得快照后，`plan` | 保存本轮用户确认的长期决定，再进入 Handoff |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | Section self-check 后，`plan` | 如实报告经验记录结果 |
| [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md)、[Host Config](scripts/host-config.md) | 构建主模板和分段 | 生成各宿主产物；不在本合同重写构建和安装规则 |

<a id="flow"></a>

## 2. Flow

公共步骤只标调用位置；其内部选工具、失败处理、字段和宿主分支直接见 [Contract Dependencies](#contract-dependencies)，不在这里另定一套。

```text
Preamble → HARD GATE → Prior Decisions → Phase 1
  → Phase 2 / Phase 2.5（需求出现时立即查相关 Plan）
  → Phase 2.75（用户未要求跳过且允许搜索）
  → Phase 3 前提确认 → Plan Independent Review → Phase 4 方案选择
  → Phase 4.5 综合 → 完整读取 plan-writing → Phase 5 Spec Review
  → 展示完整草稿 → Accept / Revise / Restart
      Accept → publish → 严格快照 → Capture Decisions → Phase 6
      Revise → 修改并重新展示、确认
      Restart → Phase 2
  → Section self-check → Capture Learnings → Important Rules
```

### Branch Paths

```text
只要求计划 → 调查和发布 Plan，不实施
需求已写在请求中 → 在首个澄清问题前查相关 Plan
需求由首个回答给出 → 取得需求后立即查相关 Plan
已知信息足以比较方案 → 不重复提问
缺失或矛盾信息会改变方案 → 问清后再继续
未知项不阻塞 → 保留到 openQuestions
首次要求跳过提问 → 最多补两个关键问题，跳过 Phase 2.75
第二次拒绝提问 → 立即跳过 Phase 2.75，进入 Phase 3
用户给出带证据的完整方案 → 跳过澄清提问，仍做 Phase 3 和 Phase 4
相关 Plan 没有匹配 → 继续本轮需求
相关 Plan 有匹配 → 展示重叠，由用户选延续或重开
相关 Plan 查找失败 → 报告错误，不使用旧 Plan，继续
允许外部搜索 → 搜索后把证据送入前提挑战
拒绝搜索或搜索不可用 → 说明并跳过整个搜索阶段
常规做法适用或前提不成立 → 分别说明适用结论或失效假设
前提得到确认 → 进入可选独立复核，再比较方案
用户不同意前提 → 修订并重做受影响的调查澄清
用户停止前提讨论 → 结束，不发布
独立复核返回结果或没有结果 → 消费公共步骤的真实结果，进入 Phase 4
方案尚未选定 → 停在 Phase 4
Spec Review 有问题 → 修改草稿，最多三轮
连续两轮出现相同问题 → 停止复核，写入 reviewerConcerns
Spec Review 不可用 → 说明草稿未复核，继续展示
Spec Review 统计写入失败 → 报告错误，不阻断 Plan
完整草稿已展示但尚未回答 → 停下等发布决定
用户选择 Accept → 冻结已展示内容并发布
用户选择 Revise → 只改指定部分，重展完整草稿并再问
用户选择 Restart → 放弃草稿和方向，回到 Phase 2
发布输入或既有 Plan 结构不合法 → 拒绝发布并报告错误
不在 Git 仓库中发布 → 报告 NOT_GIT_REPOSITORY
同分支已有正式 Plan → 写入 Supersedes，旧 Plan 不改
同秒文件名冲突 → 按发布器规则顺延；耗尽时报错
发布成功 → 保留准确路径和严格快照，再记录决定
发布失败 → 报告原始错误，原因解决前不重试
发布后的决定记录返回 → 使用已发布 Plan 继续 Handoff
spawned 或 headless 交接 → 只推荐 autoplan 后结束
交互交接选择评审 → 用 Skill 工具启动所选评审
交互交接选择先不跑 → 结束
分段没有完整读取 → 读分段，按其执行 Phase 5–6
结束 → 回顾经验并报告实际完成状态
```

### Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只要求计划 | 调查和发布 Plan，不实施 | HARD GATE | 没有代码、脚手架或实现类 Skill 调用 |
| 需求已写在请求中 | 在首个澄清问题前查相关 Plan | Phase 2.5 | find-related 先于首问 |
| 需求由首个回答给出 | 取得需求后立即查相关 Plan | Phase 2.5 | find-related 在首答之后 |
| 已知信息足以比较方案 | 不重复提问 | Phase 2；Plan Question Format | 已答事实没有变成新问题 |
| 缺失或矛盾信息会改变方案 | 问清后再继续 | Phase 2 | 回答前不凭猜测比较方案 |
| 未知项不阻塞 | 保留到 openQuestions | Phase 2 | 没有多加确认关卡 |
| 首次要求跳过提问 | 最多补两个关键问题，跳过 Phase 2.75 | Phase 2 | 只剩一个问一个，没有则不问 |
| 第二次拒绝提问 | 立即跳过 Phase 2.75，进入 Phase 3 | Phase 2 | 不问第三次 |
| 用户给出带证据的完整方案 | 跳过澄清提问，仍做 Phase 3 和 Phase 4 | Phase 2 | 前提确认和方案选择仍执行 |
| 相关 Plan 没有匹配 | 继续本轮需求 | find-related | 不编造旧 Plan |
| 相关 Plan 有匹配 | 展示重叠，由用户选延续或重开 | Phase 2.5 | 旧 Plan 不自动成为范围 |
| 相关 Plan 查找失败 | 报告错误，不使用旧 Plan，继续 | Phase 2.5 | 原始错误可见 |
| 允许外部搜索 | 搜索后把证据送入前提挑战 | Phase 2.75 | 查询不带项目名或内部标识 |
| 拒绝搜索或搜索不可用 | 说明并跳过整个搜索阶段 | Phase 2.75 | 拒绝后没有外部搜索 |
| 常规做法适用或前提不成立 | 分别说明适用结论或失效假设 | Phase 2.75 | 后续前提挑战引用实际证据 |
| 前提得到确认 | 进入可选独立复核，再比较方案 | Phase 3 | 确认发生在方案之前 |
| 用户不同意前提 | 修订并重做受影响的调查澄清 | Phase 3 | 修订后的前提再次展示 |
| 用户停止前提讨论 | 结束，不发布 | Phase 3 | 没有正式 Plan |
| 独立复核返回结果或没有结果 | 消费公共步骤的真实结果，进入 Phase 4 | Plan Independent Review | 证据不冒充用户决定；字段按实际结果填写 |
| 方案尚未选定 | 停在 Phase 4 | AskUserQuestion | 没有提前综合或发布 |
| Spec Review 有问题 | 修改草稿，最多三轮 | Phase 5 | 检查五方面并报告实际轮次 |
| 连续两轮出现相同问题 | 停止复核，写入 reviewerConcerns | Phase 5 | 顾虑出现在完整草稿中 |
| Spec Review 不可用 | 说明草稿未复核，继续展示 | Phase 5 | 没有伪造复核结果 |
| Spec Review 统计写入失败 | 报告错误，不阻断 Plan | parax-spec-review.ts write | 至少一轮有效结果才尝试记录 |
| 完整草稿已展示但尚未回答 | 停下等发布决定 | Phase 5 | 确认是工具调用；不发布、不进入 Handoff |
| 用户选择 Accept | 冻结已展示内容并发布 | parax-plan.ts publish | 输入恰好 title 和十六字段 |
| 用户选择 Revise | 只改指定部分，重展完整草稿并再问 | Phase 5 | 没有未获接受的正式文件 |
| 用户选择 Restart | 放弃草稿和方向，回到 Phase 2 | Phase 5 | 不发布、不记录发布后决定 |
| 发布输入或既有 Plan 结构不合法 | 拒绝发布并报告错误 | Formal Plan | 没有半份文件或伪造快照 |
| 不在 Git 仓库中发布 | 报告 NOT_GIT_REPOSITORY | publish | 没有正式 Plan |
| 同分支已有正式 Plan | 写入 Supersedes，旧 Plan 不改 | publish | 选择文件名时间最新的同分支 Plan |
| 同秒文件名冲突 | 按发布器规则顺延；耗尽时报错 | publish | 最多 60 次；不覆盖旧文件 |
| 发布成功 | 保留准确路径和严格快照，再记录决定 | Phase 5 → Capture Decisions | 两项成功输出来自同一次发布 |
| 发布失败 | 报告原始错误，原因解决前不重试 | Phase 5 | 没有发布后决定或 Handoff |
| 发布后的决定记录返回 | 使用已发布 Plan 继续 Handoff | Capture Decisions | 结果如实展示，不否定已发布 Plan |
| spawned 或 headless 交接 | 只推荐 autoplan 后结束 | Phase 6 | 不提问、不自动启动评审 |
| 交互交接选择评审 | 用 Skill 工具启动所选评审 | Phase 6 | 传递刚发布的准确 Plan |
| 交互交接选择先不跑 | 结束 | Phase 6 | 没有后续 Skill 调用 |
| 分段没有完整读取 | 读分段，按其执行 Phase 5–6 | Section self-check | 不凭记忆补做 |
| 结束 | 回顾经验并报告实际完成状态 | Capture Learnings；Important Rules | 已发布、有顾虑、未发布三种结果不混淆 |

---

## 3. Frontmatter and Tools

```yaml
---
name: plan
description: |
  Investigates a general engineering requirement and turns it into an accepted, evidence-backed
  Plan with explicit scope, premises, alternatives, risks, and verification.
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

Bash 运行共享 CLI、`parax-plan.ts` 和独立复核的 Codex 命令；Read、Glob、Grep 读仓库；Write 写独立复核的 prompt 文件和 Spec Review 统计输入；WebSearch 用于 Phase 2.75；Agent 用于独立复核的 Claude 子代理和 Spec Review 复核方；AskUserQuestion 用于全部用户决定。Plan 由 TypeScript 发布，所以没有 Edit。

---

## 4. Phases

### Hard Gate

`This skill produces an engineering Plan, not implementation. Do not write code, scaffold a project, or invoke an implementation skill.`

### Prior Decisions

位于 HARD GATE 之后、Phase 1 之前，引用 [Prior Decisions](scripts/resolvers/gen-prior-decisions.md)。本 Skill 把返回的相关有效决定用于调查和澄清，不在这里重写公共读取、适用范围和失败处理。

### Phase 1: Context Gathering

1. 读 `CLAUDE.md`（存在时）；按 [TODO Policy](scripts/resolvers/gen-todos-policy.md) 的 `read` 模式取得待办。本阶段只消费和需求有关的内容，不写、不标注、不完成任何 TODO；已完成项只作背景。
2. 运行 `git log --oneline -30` 和 `git diff origin/main --stat 2>/dev/null`，了解最近的改动。
3. 用 Grep/Glob 找到和需求最相关的代码区域。
4. 列出本项目已有的正式 Plan：

   ```bash
   setopt +o nomatch 2>/dev/null || true
   ls -t "${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$(bun ${PARAX_ROOT}/bin/parax-slug.ts)"/*-plan-*.md 2>/dev/null || true
   ```

   有结果时按时间从新到旧列出文件名，文件名含分支和时间；没有就不显示。要看其中一份时用 `parax-plan.ts read-published` 严格读取。
5. 列出已有 Plan 后引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)，消费经当前任务和仓库核实适用的经验。读取、跨项目询问、失败和应用说明均由该合同规定。
6. 说明对项目和要改的部分的理解。

### Phase 2: Requirement Clarification

引用 [Plan Question Format](scripts/resolvers/gen-plan-question-format.md)，使用请求、已有回答、仓库证据、测试和文档。澄清目标是确定必须改变和保持的行为、范围与 non-goals、完成证据；已有证据够用就不重复提问，不在比较方案前让用户选实现细节。

不阻塞的未知项写进 `openQuestions`。用户不耐烦、要求跳过提问时，再问剩下最关键的两个问题（只剩一个就问一个，一个不剩就不问），然后跳过 Phase 2.75，进入 Phase 3；用户第二次拒绝时立即跳过 Phase 2.75，进入 Phase 3，不问第三次。只有用户给出带证据的完整方案时，才完全跳过提问，后面的阶段照做，包括 Phase 3 和 Phase 4。剩下的未知会让方案比较变成猜测时，停下来说明还缺什么。

### Phase 2.5: Related Plan Discovery

用户说出需求后立即执行：需求写在请求里时，在 Phase 2 的第一个问题之前执行；否则在 Phase 2 的第一个回答之后执行。从需求中取三到五个关键词，运行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts find-related "<keyword1>" "<keyword2>" "<keyword3>"
```

TypeScript 保证：关键词 1–5 个，每个非空、首尾不带空白、忽略大小写后不重复；严格解析本项目所有分支的规范 Plan，任何一份结构不合法都让命令失败；在标题、十四个基础字段、`independentReviewEvidence` 和 `reviewerConcerns` 中做不区分大小写的子串匹配；返回 `{"plans":[<完整快照>...]}`，按文件名排序。

没有匹配时继续。有匹配时，显示每个文件名和一句重叠说明，问用户基于其中哪一份继续，还是重新开始；选中的旧 Plan 是证据和延续，不自动成为本次范围。命令失败时显示实际错误，按没有相关 Plan 继续，不使用任何旧 Plan 的内容。

### Phase 2.75: External Practices

搜索之前用 AskUserQuestion 问用户：允许用概括性的类别词搜索（不带项目名和内部标识），还是跳过、保持私密。选择跳过时，跳过整个阶段，进入 Phase 3，只用已有的知识和证据，不做外部搜索。搜索不可用时说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过整个阶段。

允许时，搜索和需求直接相关的成熟做法、当前 API 或工具、已知限制和反例，读前 2–3 条结果。证据分级和来源要求直接引用 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)；本阶段综合大家已知的成熟做法、搜索和当前讨论提供的信息、常规假设在本次证据下是否成立。

常规做法在这里不成立时，明确说出：大家这样做是因为某个假设，本次讨论的证据说明这个假设在这里不成立，因此会怎样。没有这样的发现时，说明常规做法在这里成立。搜索结果是 Phase 3 的输入：常规做法不成立的理由成为要挑战的前提；常规做法站得住时，与之矛盾的前提需要更强的证据。

### Phase 3: Premise Challenge

提出方案前，用证据挑战问题定义：

1. 问题定义对不对，换一种定义能不能得到更简单的完整结果；
2. 什么都不改会怎样；
3. 现有代码已经解决了哪部分；
4. 哪些现有行为、接口、兼容保证和持久化数据必须保持不变；
5. 结果是新的可分发产物时，用户怎么获得；
6. 哪些证据和当前方向矛盾。

把成立的结论写成前提，每条注明证据，并列出必须保持不变的现有行为：

```text
PREMISES:
1. [statement] — agree/disagree?
2. [statement] — agree/disagree?
```

用 AskUserQuestion 确认。用户不同意时修订理解，重做受影响的调查和澄清，再展示修订后的前提。用户停止时结束，不发布。前提确认后才继续。

### Independent Review

位于 Phase 3 之后、Phase 4 之前，引用 [Plan Independent Review](scripts/resolvers/gen-plan-independent-review.md)。传入问题陈述、关键回答与原话、已确认前提、外部发现和仓库概况；使用该步骤实际返回的复核证据及用户决定填入 `independentReviewEvidence`，没有结果时按公共合同处理。

本 Skill 用结果检查前提并帮助 Phase 4 比较方案；复核意见不能冒充用户决定。不在这里重新规定提示问题、执行器、回退、超时、展示格式或宿主分支。

### Phase 4: Alternatives Generation

提出两到三个真正不同的方案，非简单需求优先三个：

```text
APPROACH A: [Name]
  Summary:  [1-2 sentences]
  Boundary: [what changes and what does not]
  Effort:   [S/M/L/XL] — [concrete reason]
  Risk:     [Low/Med/High]
  Pros:     [2-3 bullets]
  Cons:     [2-3 bullets]
  Reuses:   [existing code and patterns]
  Verify:   [how completion is proven]
  Ships:    [how the change reaches real use]
```

至少有一个改动最小的方案（文件最少、差异最小、最快交付），一个长期最好的方案；差异足够大时，可以再加一个换角度定义问题的方案，独立复核提出的原型可以作为它的起点。写出 `RECOMMENDATION: Choose [X] because [reason].`，然后用一次 AskUserQuestion 把每个方案列成编号选项。**STOP**：用户选定之前，不进入 Phase 4.5 或之后的任何步骤。

### Phase 4.5: Plan Synthesis

用用户选定的方案和每一项已确认的需求、边界、前提、风险、依赖和验证条件，组装 Plan 的标题和字段。字段说明引用 [Plan Sections](scripts/resolvers/gen-plan-sections.md)；下面保留 `/plan` 作为正式产物生产者拥有的输入与节点对应关系，不另写一份生成器正文。路径、文件名、元数据、固定标题、顺序和发布事务由 TypeScript 负责。

`title` 是一行文字，说明这份 Plan 要做什么，写在第一行 `# Plan: <title>`；不能为空，不能换行，首尾不带空白。

| Order | Field | Fixed Heading | Content |
|---|---|---|---|
| 1 | `problemStatement` | `## Problem Statement` | 从请求和仓库确认的工程问题和当前行为 |
| 2 | `motivation` | `## Motivation` | 为什么要改，不改的代价 |
| 3 | `constraints` | `## Constraints` | 技术限制、兼容要求和必须保持不变的行为 |
| 4 | `narrowestWedge` | `## Narrowest Wedge` | 解决问题的最小完整实现 |
| 5 | `nonGoals` | `## Non-goals` | 明确排除的工作 |
| 6 | `premises` | `## Premises` | 用户确认的前提 |
| 7 | `independentReviewEvidence` | `## Independent Review Evidence` | 独立复核的结果和用户的决定 |
| 8 | `approachesConsidered` | `## Approaches Considered` | 比较过的方案；被否掉的方案只写一行名字和理由 |
| 9 | `recommendedApproach` | `## Recommended Approach` | 用户选定的方案和理由 |
| 10 | `risksAndDrawbacks` | `## Risks & Drawbacks` | 所选方案的风险、成本和限制 |
| 11 | `dependencies` | `## Dependencies` | 实施所需的依赖 |
| 12 | `openQuestions` | `## Open Questions` | 发布时仍未解决的问题 |
| 13 | `successCriteria` | `## Success Criteria` | 可验证的完成条件 |
| 14 | `distributionPlan` | `## Distribution Plan` | 改动如何进入真实使用环境 |
| 15 | `nextSteps` | `## Next Steps` | 发布后先做什么 |
| 16 | `reviewerConcerns` | `## Reviewer Concerns` | Spec Review 因连续两轮出现同样的问题而停止时，这些问题写在这里，在 Phase 5 填写 |

每个字段是非空字符串或 `null`：`null` 省略整个节点；不写空字符串、空标题或 `None.` 这类占位。后来的修订让某个字段从无到有时，节点回到固定位置。语义内容用用户的语言。

Plan 是决定记录，不是对话记录：每个决定写一条并附上理由；讨论中被否掉的方案只写一行；空的、或只是重复已定内容的字段为 `null`。不设篇幅上限，篇幅只能来自真正未决的问题。

### Phase 5: Formal Plan

主 Skill 在 Phase 4.5 之后停下，完整读取 `sections/plan-writing.md` 再执行。

Spec Review 在第一次展示草稿之前运行：

- 派一个看不到讨论过程的独立复核方，只给它完整的 Plan 草稿；Accept 之前不写文件，所以草稿正文直接放进 prompt。两个宿主是同一段话，不点名派发用的工具。
- 复核方按五个方面检查，每个方面写 PASS，或者列出编号的问题（方面、描述、修改建议），最后给出 1–10 的质量分：完整性（需求是否都覆盖，有没有漏掉边界情况）；一致性（有没有互相矛盾）；清晰度（实现的人能否不再提问就动手，有没有含糊的说法）；范围（有没有超出原问题，有没有用不上的东西）；可行性（按所写的方法能否做成，有没有隐藏的复杂度）。
- 有问题时修改草稿，再派一次，总共最多三轮。连续两轮出现同样的问题时停下，把这些问题写进 `reviewerConcerns`。
- 复核方失败、超时或不可用时跳过，说明 `Spec Review unavailable — the draft below is unreviewed.`
- 结束后告诉用户经过几轮、发现并修正了几个问题、质量分是多少；用户要看时展示复核原文。
- 至少一轮有可用结果时，复核结束就写一条统计：用 Write 把 `{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}` 这样的封闭对象写进临时文件，然后运行：

  ```bash
  bun ${PARAX_ROOT}/bin/parax-spec-review.ts write plan "$PLAN_FILE" "$SPEC_REVIEW_INPUT"
  ```

  TypeScript 加上 `skill`、`ts` 和 Plan 文件名，写进 `${PARAX_STATE_ROOT:-$HOME/.parax}/analytics/spec-review.jsonl`。统计是 best-effort：失败只报告实际错误，不影响 Plan。

然后：

1. 按将要写入的样子展示完整的正式 Plan：有内容的节点按固定顺序全部显示，没有内容的节点省略。这是完整草稿，不是摘要，此时不发布。
2. 展示后在同一个回复中调用一次 AskUserQuestion：`Complete Plan draft — Accept, Revise, or Restart? <parax-qid:plan-publication-approve>`。确认必须是工具调用；调用后停下等待，决定返回前不发布、不结束、不进入 Phase 6。
3. Accept（推荐）：冻结展示的内容并发布。Revise：按要求修改指定部分，重新展示完整草稿，再问一次。Restart：丢弃草稿和已选方向，回到 Phase 2，不发布。
4. 只有 Accept 才发布，然后执行 Capture Decisions，再进入 Phase 6；没有 Accept 时不发布 Plan，也不执行 Capture Decisions。
5. Accept 后，把接受的字段序列化成一个 JSON 字符串，在同一个 Bash 调用中赋值给 `PLAN_JSON` 并运行：

   ```bash
   printf '%s' "$PLAN_JSON" | bun ${PARAX_ROOT}/bin/parax-plan.ts publish
   ```

   输入是一个扁平的封闭对象，恰好包含 `title` 和十六个字段，不含 `supersedes` 和 `restorePoint`；不写中间文件。发布失败时停下，报告原始错误，原因解决前不重试。
6. 同一次调用同时返回 `PLAN_PUBLISHED=<path>` 和严格回读后的 `PLAN_SNAPSHOT=<json>` 才算发布成功。把这个路径保留为 `PLAN_FILE`，使用返回的快照；不另选 Plan，不从 Markdown 重建快照。发布时的目录、文件名、`Supersedes:`、同秒顺延和失败情况见第五节。

### Capture Decisions

位于 Phase 5 之后、Phase 6 之前，引用 [Capture Decisions](scripts/resolvers/gen-capture-decisions.md)，当前 Skill 为 `plan`。只在 Accept 发布成功并拿到严格快照之后进入；把本轮用户确认、应约束未来工作的信息交给公共步骤处理，再用已发布的 Plan 继续 Handoff。

Revise、Restart、没有 Accept 的草稿和发布前中断都不执行这一步。决定筛选、字段、命令、作用域、替代、回读和失败处理只由公共合同定义，不在本合同重复。

### Phase 6: Handoff

返回 `PLAN_FILE` 和 `PLAN_SNAPSHOT`，然后问用户要不要现在就跑下一个评审：

- spawned 或 headless 会话不问，用一行推荐 `/autoplan` 后结束。
- 其他会话用一次 AskUserQuestion（公共前言的决定简报格式）：A) 现在跑 `/autoplan`（推荐：按顺序跑 plan-review，有界面改动时跑 plan-design-review，再跑 plan-eng-review）；B) 现在跑 `/plan-eng-review`；C) 现在跑 `/plan-review`；D) 先不跑。
- 选 A、B、C 时用 Skill 工具启动所选 Skill，它会找到刚发布的 Plan；选 D 时结束。

### Section Self-check

位于 `{{SECTION:plan-writing}}` 之后：确认已经完整读取 `sections/plan-writing.md`，并按它执行了 Phase 5 和 Phase 6，没有凭记忆完成 Spec Review、确认、发布和 Handoff；没读过时，现在读，按它重做 Phase 5 和 Phase 6。

### Capture Learnings

Section self-check 后引用 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md)，当前 Skill 为 `plan`；结束前的回顾与状态引用 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md)。结果如实进入本轮完成汇报。

### Important Rules

位于主模板末尾：

- 不开始实现，连脚手架也不搭；
- 一次只问一个问题；
- 用户已经给出带证据的完整方案时，跳过 Phase 2 的提问，照样做 Phase 3 和 Phase 4；
- 完成状态：`DONE` 表示 Plan 已发布；`DONE_WITH_CONCERNS` 表示已发布，但还有 Open Questions 或 Reviewer Concerns；`NEEDS_CONTEXT` 表示用户留下的问题没有回答，Plan 没有发布。

---

<a id="formal-plan"></a>

## 5. Formal Plan

正式 Plan 由 `/plan` 产出，也是所有规划评审、设计 Skill、plan-case 和下游 Skill 共用的读写对象。结构由 `lib/plan-artifact.ts` 和 `bin/parax-plan.ts` 保证，模型只提供语义内容。

目录和文件名：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md
```

项目身份使用 [Slug Setup](scripts/resolvers/preamble/gen-slug-setup.md) 提供的 `$SLUG`。`{user}` 是清理后的系统登录名，取不到时为 `unknown`。`{branch}` 是清理后的当前分支名，不在任何分支上时为 `head`。作者与分支之间用 `--` 分隔；两段清理后均不含连续连字符，自动发现和 `Supersedes` 选择据此匹配完整分支段，不从歧义文件名推断分支。显式选择的既有 Plan 仍按准确路径严格读取。时间戳用本地时间。不在 git 仓库中运行 `publish` 时报 `PLAN: NOT_GIT_REPOSITORY`。

文件第一行是 `# Plan: <title>`，接着是可选的 `Supersedes:`。用户、分支和时间在 TypeScript 生成的文件名里，仓库对应项目目录；只有 Accept 之后才发布，所以文件里没有状态行。

发布（`publish`）：

- 在 `<planDir>/.parax-plan-create` 上加锁分配文件名，先清理已经退出的进程留下的原子写临时文件。
- 同一分支已有规范 Plan 时，取文件名时间最新的一份，严格读取后写入 `Supersedes: <文件名>`；那份 Plan 结构不合法时发布失败。旧 Plan 本身不改。
- 同一秒的文件名已存在时顺延一秒，最多 60 次，用尽时报 `PLAN: NAME_ALLOCATION_EXHAUSTED`。
- 原子写入，新文件权限 0600；写入后严格读回并逐字节比较。
- 输出 `PLAN_PUBLISHED=<path>` 和 `PLAN_SNAPSHOT=<json>`。

文件结构，从上到下：

| Order | Node | Producer | Writer |
|---|---|---|---|
| 1 | `# Plan: <title>` | `/plan` | `publish` |
| 2 | `Supersedes: <canonical filename>`，可选 | `/plan` | `publish` |
| 3 | `<!-- /autoplan restore point: <path> -->`，可选 | Autoplan | `set-restore-point` |
| 4 | 字段 1–6：`## Problem Statement` 到 `## Premises` | `/plan`；各评审修订 | `publish`、`update-base`、`replace-base` |
| 5 | `## Independent Review Evidence` | `/plan`；各评审修订 | `publish`、`update-base` |
| 6 | 字段 8–15：`## Approaches Considered` 到 `## Next Steps` | `/plan`；各评审修订 | `publish`、`update-base`、`replace-base` |
| 7 | `## Reviewer Concerns` | `/plan`；各评审修订 | `publish`、`update-base` |
| 8 | `## Proposed DESIGN.md` | design-consultation | `replace-design-proposal` |
| 9 | `## Approved Design Direction` | design-consultation | `replace-design-direction` |
| 10 | `## Approved Mockups` | plan-design-review、design-shotgun | `replace-mockups` |
| 11 | `## Failure Modes` | plan-review | `replace-failure-modes` |
| 12 | `## Eng Review Failure Modes` | plan-eng-review | `replace-eng-failure-modes` |
| 13 | `## Implementation Tasks` | plan-review、plan-design-review、plan-eng-review；Autoplan 汇总 | `replace-tasks` |
| 14 | `## PARAX REVIEW REPORT` | 各规划评审 | `replace-review-report` |
| 15 | `## PARAX CASE REPORT`，必须是最后一节 | plan-case | `replace-case-report` |

字节和结构规则：

- UTF-8，只用 LF，不含 NUL，恰好一个结尾换行，不超过 16 MiB。
- 只允许上表中的二级标题；未知标题、重复节点、顺序错误都被拒绝。语义正文不能包含一级或二级标题。
- `## Failure Modes` 固定七列表头 `| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |`，`RESCUED?` 和 `LOGGED?` 只允许 `yes | no | partial`。整节替换；空列表时不写这一节，已有的被移除。
- `## Eng Review Failure Modes` 固定五列表头 `| CODE PATH | WHAT CAN GO WRONG | TEST? | ERROR HANDLING? | USER SEES |`，`TEST?` 和 `ERROR HANDLING?` 只允许 `yes | no`，`USER SEES` 只允许 `clear | silent`；`no`、`no`、`silent` 的行是严重缺口。整节替换；空列表时不写这一节，已有的被移除。两个失败模式表分别由 plan-review 和 plan-eng-review 写，互不改动。
- `## Implementation Tasks` 每条任务固定六行：`- [ ] **T<n> (P1|P2|P3)** — <component> — <title>`、`Surfaced by`、`Human effort`、`Claude Code effort`、`Files`、`Verify`；工作量只允许 `~<正整数><min|h|d|w>`；编号从 T1 连续。没有任务时整节只有一行斜体说明。
- `## Approved Mockups` 固定四列表头，路径是绝对路径，同一屏幕不重复。
- `## PARAX REVIEW REPORT` 不能为空；没有 CASE 时是最后一节，有 CASE 时紧挨在 CASE 前面。

严格读取（`read-published <PLAN_FILE>`）只接受当前项目规范目录下符合文件名规则的 Plan，在文件锁内读取，清理这份文件留下的原子写临时文件，完成全部结构检查；有 CASE 时还检查 CASE 结构和视觉目标。成功时输出一个 JSON 快照，字段顺序固定：

```text
planPath, body, planBase, failureModes, engFailureModes, implementationTasks,
caseReport, approvedMockups, proposedDesign, approvedDesignDirection
```

`planBase` 包含 `title`、`supersedes`、`restorePoint`、`sections`（十四个基础字段）、`independentReviewEvidence` 和 `reviewerConcerns`。标题在发布时写定，修订流程不改它。可为空的字段为 `null` 表示没有这个节点；`approvedMockups` 没有节点时为空数组。

下游修改同一份 Plan 只能走修订流程：

1. `prepare-revision <PLAN_FILE>`：检查结构后把正文复制到 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/plan-revision-<pid>-<uuid>.md`（权限 0600），输出 `PLAN_PUBLICATION_MODE=revise`、`PLAN_FILE=` 和 `PLAN_TEMP=`。
2. 各节点写入命令只接受这个目录下符合命名规则的 `PLAN_TEMP`；每次写入都在锁内检查结构、原子写回并严格回读。
3. `read-revision <PLAN_TEMP>` 返回与 `read-published` 同样形状的快照。
4. `publish-revision <PLAN_FILE> <PLAN_TEMP>`：两边都通过检查后，内容有变化才原子写回 `PLAN_FILE`，然后删除 `PLAN_TEMP`。

`update-base <PLAN_TEMP>` 从标准输入读取局部修改：至少一个字段，只允许十四个基础字段、`independentReviewEvidence` 和 `reviewerConcerns`，每个值是非空字符串；给出的字段整体替换，缺失的节点插回固定位置，其他字段不变。`replace-base` 只用于整份基础正文的完整渲染。

---

## 6. Decision Integration

| Call Site | Owned Input / Use | Contract |
|---|---|---|
| HARD GATE 后 | 读取适用决定，作为本次需求调查的约束 | [Prior Decisions](scripts/resolvers/gen-prior-decisions.md) |
| 用户作决定时 | 提供本轮真实选择，不额外造一套捷径记录格式 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) |
| 需要解释以前的决定时 | 查询证据，不把旧记录当指令 | [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) |
| Accept 发布成功后 | 提供本轮确认的长期决定；结束后进入 Phase 6 | [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) |

决定日志的事件、存储、作用域和维护命令不属于 `/plan` 自有产物合同。

---

## 7. Template Integration

| File | Content |
|---|---|
| `skills/plan/SKILL.md.tmpl` | frontmatter、`{{PREAMBLE}}`、`# Plan` 与 HARD GATE、`{{PRIOR_DECISIONS}}`、Phase 1（含 `{{TODOS_POLICY:read}}`、列出已有 Plan、`{{PRIOR_LEARNINGS}}`）、`{{SECTION_INDEX:plan}}`、Phase 2（`{{PLAN_QUESTION_FORMAT}}`）、Phase 2.5、Phase 2.75、Phase 3、`{{PLAN_INDEPENDENT_REVIEW}}`、Phase 4、Phase 4.5（`{{PLAN_SECTIONS}}`）、`{{SECTION:plan-writing}}`、Section self-check、`{{CAPTURE_LEARNINGS}}`、Important Rules |
| `skills/plan/sections/plan-writing.md.tmpl` | Phase 5（Spec Review、统计、草稿、确认、发布）、`{{CAPTURE_DECISIONS}}`、Phase 6 |
| `skills/plan/sections/manifest.json` | 分段索引：`plan-writing`，触发说明为 Phase 5–6 |

上表只规定本 Skill 的模板分工和调用位置。占位内容分别见 [Contract Dependencies](#contract-dependencies)；构建与宿主生成分别引用 [Skill Docs](scripts/gen-skill-docs.md)、[Host Docs](scripts/host-docs.md) 和 [Host Config](scripts/host-config.md)。Spec Review 保留为本 Skill 的 Phase 5 正文，不新增动态占位或生成器。

---

## 8. Verification

只测 `/plan` 自身：从调用 `/plan` 开始，到 Phase 6 结束。Autoplan、plan-case、implement、review、ship 怎样读取或改写 Plan 属于下游，不混入本 Skill 的测试。测试的写法和范围照 gstack 同类测试。

免费测试：

| Scope | Verification |
|---|---|
| 模板与生成 | 阶段顺序（Phase 2 在 Phase 2.5 之前）；Prior Decisions 在 HARD GATE 之后、Phase 1 之前；Learning 读取在 Phase 1 列出已有 Plan 之后；Capture Decisions 在发布之后、Phase 6 之前；分段边界；Section self-check、Capture Learnings 和 Important Rules 的位置；frontmatter 不含 Edit、前言等级为 2；生成文件与模板同步，没有未解析的占位 |
| Business branches | 第二节每个业务分支与正文一致；公共内部行为使用其独立合同的测试，不在本 Skill 另造规范 |
| Plan 字段 | 第一行 `# Plan: <title>`，标题为空、换行或首尾带空白被拒绝；十六个字段的固定标题和顺序；`null` 省略节点；空字符串、未知字段和缺字段被拒绝 |
| 发布 | 目录和文件名（登录名、`head`）；`Supersedes` 选择；同秒顺延；原子写入；严格回读；发布各阶段中断不留下半个文件 |
| 相关 Plan | 关键词校验；全部 Plan 严格解析；匹配范围含标题和 `reviewerConcerns`；输出形状 |
| 严格读取与修订 | 快照字段顺序；`planBase` 含 `title` 和 `reviewerConcerns`；未知标题、重复、乱序和表格格式错误被拒绝；`update-base` 的局部替换和固定位置插入；两个失败模式表的格式、取值、整节替换和空列表移除 |
| Independent review integration | Phase 3 后、Phase 4 前调用；实际证据进入 independentReviewEvidence 和方案比较；工具内部行为见独立合同 |
| Spec Review | 两个宿主是同一段话；第一次展示草稿前运行；五个方面；最多三轮；重复问题停止并写进 `reviewerConcerns`；不可用时继续；复核结束时写统计，`skill` 为 `plan`，记录带 Plan 文件名 |
| Handoff | 四个选项、推荐 `/autoplan`、spawned 和 headless 只推荐不提问 |
| Decision integration | Capture Decisions 只在 Accept 发布成功后执行；它结束后用同一正式 Plan 进入 Handoff；公共记录格式和失败处理由独立合同验证 |
| Project identity | 正式 Plan 和消费的公共产物使用同一入口返回的项目身份 |

付费 E2E 只验证确定性测试替代不了的真实模型行为，每个场景到目标边界即停止：Accept 后逐节点核对；Revise 只改指定节点；Restart 回到 Phase 2，不发布；同分支再次发布形成 `Supersedes`；公共决定记录步骤结束后使用已发布 Plan 交接；独立复核的实际结果正确进入方案比较；Spec Review 返回第一轮结果后停止。公共工具自身的执行分支由其独立合同验证，不重复定义。

测试隔离 HOME、PARAX_STATE_ROOT 和 TMPDIR；付费 E2E 保留真实认证边界，不修改认证状态。

---

## 9. Shared Boundary

公共前言和全部生成器直接引用 [Contract Dependencies](#contract-dependencies)。本合同不要求因 `/plan` 的整理修改它们的正文、模式、注册表、脚本或独立合同，也不要求顺带重建其他 Skill。公共工具返回的事实必须真实消费，不能用手写副本替代。正式 Plan 的 schema 和读写接口由 [Formal Plan](#formal-plan) 定义；公共选择工具只是其消费者，不能反过来变成第二份 Plan 结构规范。

---

## 10. Upstream Alignment

对照的 gstack 文件：`office-hours/SKILL.md.tmpl`，`office-hours/sections/` 下的 `design-and-handoff.md.tmpl`、`phase-2a-startup-diagnostic.md.tmpl`、`phase-2b-builder-brainstorm.md.tmpl`，以及 `scripts/resolvers/review.ts:211-273`、`:322-427`、`scripts/resolvers/design.ts:451`、`:833`、`scripts/resolvers/third-party-actions.ts:30`、`scripts/resolvers/browse.ts:116`、`scripts/resolvers/constants.ts:57-65`、`scripts/resolvers/preamble.ts:76-116`。

| Plan | Upstream | Relationship |
|---|---|---|
| Preamble | `office-hours/SKILL.md.tmpl:3`；`scripts/resolvers/preamble.ts:76-116` | 第 6 类；直接引用 Preamble 合同 |
| Dynamic dependencies | `office-hours/SKILL.md.tmpl` 正文及 `{{CODEX_SECOND_OPINION}}` | 第 6 类；完整依赖见 Contract Dependencies，不复制上游生成器 |
| Prior Decisions | `office-hours/SKILL.md:288-292` | 开始调查之前引用 Prior Decisions，消费适用决定 |
| HARD GATE | `office-hours/SKILL.md.tmpl:70` | 相同；开头的角色介绍不要（第 1 类） |
| Phase 1 | `:78-120` | 相同；TODO 用 TypeScript 读取（第 4 类）；问目标和产品阶段不要（第 2 类） |
| Prior Learnings | `office-hours/SKILL.md.tmpl:96`；`scripts/resolvers/learnings.ts:47-80` | Phase 1 对应位置引用 Prior Learnings，内部行为属第 6 类 |
| Section index | `:126` | 相同 |
| Phase 2 | `:129-143`、`sections/phase-2b-builder-brainstorm.md.tmpl:25-37`、`sections/phase-2a-startup-diagnostic.md.tmpl:148-157` | 一次一问、跳过已答、问完就停、提前收口相同；问题内容改成工程需求，两种模式不要（第 2 类） |
| Phase 2.5 | `:147-163` | 相同；查找由 TypeScript 严格完成（第 4 类） |
| Phase 2.75 | `:167-200` | 相同；eureka 记录文件不要（第 3 类） |
| Phase 3 | `:204-222` | 相同；第 4、6 项（第 5 类）；startup 第 5 项不要（第 2 类） |
| Independent Review | `office-hours/SKILL.md.tmpl:226`；`scripts/resolvers/review.ts:322-427` | Phase 3 后、Phase 4 前；执行规则直接引用 Plan Independent Review，属第 6 类 |
| Phase 4 | `:230-262` | 相同；Boundary、Verify、Ships（第 5 类） |
| 设计草图、设计稿和配套的浏览器设置 | `:62-64`、`:266-268` | 不要（第 2 类） |
| Phase 4.5 | `:272-312` | founder signals 和 builder profile 不要（第 2 类）；组装 Plan 字段对应设计文档模板 |
| Plan 字段 | `sections/design-and-handoff.md.tmpl:47-161` | 对应设计文档各节；Motivation、Non-goals、Risks & Drawbacks（第 5 类）；Reviewer Concerns 相同 |
| 精简规则 | `sections/design-and-handoff.md.tmpl:37-42` | 相同 |
| 产物目录、命名、`Supersedes` | `sections/design-and-handoff.md.tmpl:5-18` | 目录与各段含义相同；用户段取登录名、分支段 detached 为 `head`；作者／分支之间用 `--` 消除连字符歧义 |
| 标题 | `sections/design-and-handoff.md.tmpl:50` | 相同：`# Design: {title}` 对应 `# Plan: <title>` |
| 文件开头的日期、分支、仓库、状态 | `sections/design-and-handoff.md.tmpl:52-57` | 由 TypeScript 写进文件名和目录，Accept 后才发布（第 4 类） |
| 仓库副本 | `sections/design-and-handoff.md.tmpl:20-35` | 不要（第 3 类） |
| Spec Review | `sections/design-and-handoff.md.tmpl:165`；`scripts/resolvers/review.ts:211-273` | 相同；Accept 前不写文件，所以草稿直接放进 prompt，不可用时提示草稿未复核；统计由 TypeScript 写入（第 4 类） |
| 确认 | `sections/design-and-handoff.md.tmpl:169-172` | 相同；Plan 在 Accept 后由 TypeScript 发布（第 4 类） |
| Handoff | `sections/design-and-handoff.md.tmpl:470-519` | 相同；选项中的 `/autoplan`（第 5 类）；关系式结尾、创始人资源和遥测不要（第 2 类） |
| Section self-check | `office-hours/SKILL.md.tmpl:318-320` | 相同 |
| Capture Learnings | `:324` | 相同 |
| Important Rules | `:326-335` | 相同；“每次都要布置作业”不要（第 2 类） |
| Decision integration | `office-hours/SKILL.md:167`、`:299` | 调用位置见第六节；公共内容引用独立合同，属第 6 类；捷径代码标记不要（第 3 类） |
| Completion review | `office-hours/SKILL.md:422-436` | 结束时引用 Completion Status，属第 6 类 |
| Project identity | `bin/gstack-slug:6-29` | 引用 Slug Setup，属第 6 类 |

---

## 11. Change Boundary

修改本合同规定的行为、产物或机制之前，先告诉用户改什么、为什么、影响哪里，取得同意后再改。
