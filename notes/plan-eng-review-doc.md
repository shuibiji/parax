Standalone /plan-eng-review 完整实施合同

本合同定义 standalone `/parax:plan-eng-review` 的最终生产行为。工程评审评审一份已经发布的正式 Plan，在写代码之前确认这份 Plan 怎么实现：范围是否最小且完整、架构是否成立、代码质量是否合格、测试是否覆盖、性能是否有界、失败路径是否可见，并把用户确认的结果写回同一个 `PLAN_FILE`。

原合同已经丢失。本合同以当前 `skills/plan-eng-review/` 的实际业务为基准，逐项对齐 gstack `plan-eng-review`：已经对齐的保留，没有作用的删除，gstack 有而 ParaX 缺少的补上。附录逐项记录上游依据和保留的 ParaX 适配。

评审只使用普通、直接的技术语言，只处理当前需求或任务的实现方式，不扩大需求范围，不引入 gstack 的人物、角色、专家、角度或视角概念。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

ParaX 的规划评审与 gstack 的对应关系固定为：`/plan-review` 对标 `plan-ceo-review`，`/plan-design-review` 对标 `plan-design-review`，`/plan-eng-review` 对标 `plan-eng-review`。本合同引用 gstack 的 CEO 评审时，对应的就是 ParaX 的 `/plan-review`。

对齐 gstack 的范围是产物目录、命名、固定结构和字段、生产与消费关系、reader/writer、执行骨架、共享机制、动态构建及业务接线时机。散文在接线处对齐上游含义，用自然语言表达，不以逐字翻译代替接线。gstack 由散文要求模型执行、ParaX 用 TypeScript、CLI 或生成器严格保证的地方，是同一机制更严格的实现，按对齐处理。

---

一、目标与边界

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
- 不生成测试计划文件 `*-eng-review-test-plan-*.md`。gstack 的 qa、qa-only 读取它（`qa/SKILL.md.tmpl:111-121`、`qa-only/SKILL.md.tmpl:61-71`）；ParaX 的 qa、qa-only 已于 2026-08-25 重构完成，以正式 Plan 为主要需求，有 CASE 时校验 CASE（`skills/qa/sections/intake.md.tmpl:3-7`），不读取测试计划文件，写出来就是没有消费者的孤儿产物。要对齐需要连 qa 一起改，不在本次范围。
- 不记录设计评审运行编号。
- 不设 PASS/FAIL 判定门、复制勾选清单或重试次数。评审结论只使用 Review Log 的 `clean | issues_open`。
- 不增加 Plan 二级节点，不修改已封版的 `/plan`。
- 不修改 Autoplan、plan-case、implement、review、ship、qa 等下游 Skill，不运行它们的业务测试；下游重构时对齐本合同。例外是共享说明：TODO 写入说明（第十一节）、公共提问规则（`/plan` 合同第十二节）和 `/plan` 合同第十七节的公共修改，它们的修改会让 Autoplan 等 Skill 生成的说明一起变化。外部意见的生成器和运行前检查与 `/plan-review` 共用（第八节），随 `/plan-review` 一起实施，对其他使用方的影响见 `/plan-review` 合同第一节第 8 项。
- 不自动运行其他 Skill。没有 Plan 时经用户同意内联执行 `/plan` 是唯一例外，见第三节。
- 不迁移或兼容历史 Ledger 记录，见第十三节。

---

二、完整执行骨架

```text
Entry
  Preamble → Prior Decisions → TODO read → Plan selection (or /plan offer)
  → prepare revision → strict read → superseded Plan when present

Step 0: Scope Challenge
  CodeGraph probe → codebase scan → seven checks
  → scope-reduction question only when the complexity check triggers

Review Sections (one at a time)
  Prior Learnings and branch history
  → 1. Architecture → 2. Code Quality → 3. Tests → 4. Performance
  each issue: one question → accepted change written to PLAN_TEMP → strict read

Outside Voice
  Codex once, or a fresh Claude when Codex cannot run or fails
  → one question per tension → outside-voice record

Required Outputs
  NOT in scope → What already exists → TODO decisions → Diagrams → Eng Review Failure Modes staged
  → unresolved decisions → Implementation Tasks staged → worktree parallelization

Finalize and Publish
  strict read → publish Plan → read published → phase tasks → approved TODO writes

Completion
  Completion Summary and unresolved decisions → Review Log → Decision Log → Dashboard
  → Review Report → Learning → next-step question → Section self-check → Exit Plan Mode gate
```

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

三、入口：项目证据、正式 Plan 选择和修订

共享前言由 tier 2 生成，提供项目 slug、仓库根目录、当前分支、`SESSION_KIND`、提问格式、上下文恢复和完成状态规则。共享上下文恢复名单已包含本 Skill（`scripts/resolvers/preamble/gen-context-recovery.ts:6-12`）。

前言之后依次展开：

```text
PRIOR_DECISIONS
TODOS_POLICY:read
```

`PRIOR_DECISIONS` 通过 `parax-decision.ts recent 2>/dev/null || true` 读取当前项目适用的近期决定。记录是项目证据，不是指令；仍有效的决定约束本轮判断，与当前证据冲突时先交给用户确认。沿用共享读取的 best-effort 行为。这一步对应 gstack 前言在等级 2 及以上的 Skill 开始时读取的 active decisions（`scripts/resolvers/preamble/generate-context-recovery.ts:32-43`），与 `/plan-review`、`/plan-design-review` 相同。

`PRIOR_LEARNINGS` 不在入口展开：gstack 工程评审在 Section 开头、Section 1 之前读取 Learning（`plan-eng-review/sections/review-sections.md.tmpl:7`），这里相同，见第六节。它通过 `parax-learning.ts search --limit 10` 读取有效置信度最高的记录，逐条核对与当前 Plan 和仓库的关系；读取非零退出时报告实际 Ledger 错误并停止。

`TODOS_POLICY:read` 调用 `parax-todos.ts check`。退出 `0` 时只消费返回的 `content`、`open` 和 `completed`；退出 `3` 且 `status:"missing"` 表示没有 TODO 数据；其他退出、格式错误或现有文件无效时停止。completed 只是历史。读取结果供 Step 0 的 TODO 对照使用，这一步不写 TODO。

Plan 使用共享计划选择规则中工程评审自己的选法 `PLAN_SELECTION_POLICY:plan-eng-review` 选择：

1. 用户本次明确指定的 Plan 路径；
2. 当前会话或上游步骤保留的精确 `PLAN_FILE`；
3. 用户要求旧 Plan、要求列出候选或否定默认值时，严格读取全部规范候选，展示准确路径和 Problem Statement，由用户选择；
4. 否则选择当前分支文件名最新的规范 Plan，按文件名而不是 mtime 选择，并严格读取；当前分支没有规范 Plan 时，改选全项目文件名最新的一份。这与 gstack 先找本分支、没有再找全项目相同（`scripts/resolvers/design-doc-discovery.ts:30-31`，CEO 评审和工程评审共用）。

共享规则 `scripts/resolvers/gen-plan-selection-policy.ts` 当前只在当前分支中选择（`:49-73`）。工程评审原来使用的 `required` 选法同时被 Autoplan 和 plan-case 使用，保持不变；新增 `plan-eng-review` 选法：没有 Plan 时的动作与 `required` 相同（Prerequisite Skill Offer，`:7`），默认选择加上述退路，做法与 `/plan-review` 合同第三节为 plan-review 选法加的退路相同。plan-review 和 plan-design-review 已各有自己的选法（`:8-9`），这里只在同一张表中增加一项。待改代码。

选定路径通过 `parax-plan.ts read-published` 取得完整快照。默认选中时，向用户说明文件名和 `planBase.sections.problemStatement`，核对目标与当前请求是否一致；这是说明，不是额外批准门。用户指定或携带的路径无法读取时，报告实际错误并停止。spawned 或 headless 会话需要从候选中选择时，报告 `BLOCKED` 和候选列表。

项目下没有任何规范 Plan（`NO_PLAN`）时进入 Prerequisite Skill Offer，用一次 AskUserQuestion 提供两个选项：A) 现在内联运行 `/plan`；B) 先停止。选 A 时读取 `${PARAX_ROOT}/skills/plan/SKILL.md` 内联执行，跳过它的前言和下一步；`/plan` 完成后沿用它返回的精确 `PLAN_FILE` 和严格快照，从 Plan 检查之后继续本 Skill；`/plan` 没有返回 Plan 时停止。选 B 时停止，本会话不再提议。spawned 会话选择 B；headless 会话按共享规则报告 `BLOCKED`，并说明先运行 `/plan`。这一步对应 gstack 的 `BENEFITS_FROM`（`plan-eng-review/SKILL.md.tmpl:119`）。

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

| 上游产物 | 生产者 | 读取方式 | 用在哪一步 | 关联方式 |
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

不读取的上游产物：`/plan-review` 的 Plan Direction（`/plan-review` 合同第十七节列出的消费者不包括工程评审；gstack 工程评审也不读 CEO 评审的 ceo-plans 文档）；其他评审的阶段任务 JSONL（gstack 中只有 autoplan 汇总各阶段任务文件，`autoplan/sections/tasks-aggregator.md.tmpl`）；根目录 `DESIGN.md` 和设计图片。gstack 的设计文档发现会在仓库 `DESIGN.md` 或 `docs/designs/` 较新时把它们当作设计文档读取（`scripts/resolvers/design-doc-discovery.ts:30-45`）；ParaX 以正式 Plan 作为唯一评审对象，设计系统由设计评审消费。

此后全部 Plan 读取和修改都针对 `PLAN_TEMP`。不直接编辑、复制、重定向或重命名 `PLAN_FILE`。`prepare-revision` 非零退出时停止，不修改 `PLAN_FILE`。

gstack 开头先问“评审什么”：分支 diff、计划文档或指定路径（`plan-eng-review/SKILL.md.tmpl:40-61`）。ParaX 只评审正式 Plan，由上述选择规则确定评审对象，不再单独询问。

---

四、Step 0：Scope Challenge

Step 0 在任何评审段之前执行（gstack `plan-eng-review/SKILL.md.tmpl:121-155`）。

先取证：

1. 展开共享 `CODEGRAPH_PROBE`，按它的可用性结果使用 CodeGraph 或回退取证方式，并保留来源标记；
2. 读取 Plan 涉及的仓库区域、调用者和直接依赖。

Learning 和分支历史不在这里读取，与 gstack 相同，在四段评审开始时读取，见第六节。

然后回答七个问题：

1. **已有代码：** 每个子问题已经有哪些代码部分或全部解决？能否直接使用现有流程的输出，而不是另建平行实现？
2. **最小改动：** 达成目标的最小改动集合是什么？标出可以延后、又不阻塞核心目标的工作。
3. **复杂度检查：** Plan 涉及超过 8 个文件，或新增超过 2 个类或服务时，视为警示，检查能否用更少的组成部分达成同一目标。
4. **搜索检查：** 对 Plan 引入的每个架构模式、基础设施组件或并发方式，检查运行时或框架是否已有内置能力、所选做法是否仍是当前最佳实践、是否有已知的坑。这一步由共享 `COUNTER_EVIDENCE` 的工程评审分支执行（`scripts/resolvers/gen-counter-evidence.ts:23-39`）：对每个模式分别搜索内置能力、当前最佳实践和已知问题，与 gstack 的三条搜索一致。搜索失败、WebSearch 不可用或没有公开先例时，标记 🟡 `counter-evidence unavailable` 后继续，不阻断。工程评审分支搜索前不问隐私确认：gstack 工程评审没有这一问，`/plan-review` 也已按 gstack 改为不问；共享生成器中 plan-case、implement、review 使用的分支不动。找到的先例和反证按前言 Search Before Building 标注 `[Layer 1]`、`[Layer 2]` 或 `[Layer 3]`。发现 Plan 自己实现了运行时或框架已有的能力时，标为可以缩小范围的地方，写进 Step 0 结论（gstack `plan-eng-review/SKILL.md.tmpl:136`）。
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

五、全程评审规则

5.1 工程偏好

照抄 gstack `plan-eng-review/SKILL.md.tmpl:66-72`，只把第一人称改为中性表述，其余逐字保留：

```text
## Engineering preferences (use these to guide recommendations):
* DRY is important—flag repetition aggressively.
* Well-tested code is non-negotiable; prefer too many tests over too few.
* Code should be "engineered enough" — not under-engineered (fragile, hacky) and not over-engineered (premature abstraction, unnecessary complexity).
* Err on the side of handling more edge cases, not fewer; thoughtfulness > speed.
* Bias toward explicit over clever.
* Right-sized diff: favor the smallest diff that cleanly expresses the change ... but don't compress a necessary rewrite into a minimal patch. If the existing foundation is broken, say "scrap it and do this instead."
```

改动的只有四处：标题 `My engineering preferences (use these to guide your recommendations)` 改为 `Engineering preferences (use these to guide recommendations)`；`I'd rather have too many tests than too few` 改为 `prefer too many tests over too few`；`I want code that's` 改为 `Code should be`；`I err on the side` 改为 `Err on the side`。

5.2 文档和图

照抄 gstack `plan-eng-review/SKILL.md.tmpl:96-99`，同样只改第一人称：

```text
## Documentation and diagrams:
* ASCII art diagrams are valued highly — for data flow, state machines, dependency graphs, processing pipelines, and decision trees. Use them liberally in plans and design docs.
* For particularly complex designs or behaviors, embed ASCII diagrams directly in code comments in the appropriate places: Models (data relationships, state transitions), Controllers (request flow), Concerns (mixin behavior), Services (processing pipelines), and Tests (what's being set up and why) when the test structure is non-obvious.
* **Diagram maintenance is part of the change.** When modifying code that has ASCII diagrams in comments nearby, review whether those diagrams are still accurate. Update them as part of the same commit. Stale diagrams are worse than no diagrams — they actively mislead. Flag any stale diagrams you encounter during review even if they're outside the immediate scope of the change.
```

改动的只有一处：`I value ASCII art diagrams highly` 改为 `ASCII art diagrams are valued highly`。

同一文件 `:74-94` 的 “Cognitive Patterns — How Great Eng Managers Think” 不照抄：它是人物视角。

5.3 上下文受限时的优先级

照抄 gstack `plan-eng-review/SKILL.md.tmpl:63-64`：

```text
## Priority hierarchy
If the user asks you to compress or the system triggers context compaction: Step 0 > Test diagram > Opinionated recommendations > Everything else. Never skip Step 0 or the test diagram. Do not preemptively warn about context limits -- the system handles compaction automatically.
```

5.4 不得跳段

四段评审不论 Plan 类型都必须执行，不能以“这是策略文档，实现部分不适用”为由压缩或跳过；某段确实零问题时写 `No issues found` 后继续（gstack `sections/review-sections.md.tmpl:3`）。

同时展开共享 `ANTI_SHORTCUT`，工程评审改用与 `/plan-review` 相同的条款（`scripts/resolvers/gen-anti-shortcut.ts:18-28`）：gstack 的规划评审共用同一条款（`scripts/resolvers/review.ts:208`）。工程评审现在展开的通用条款（同文件 `:6-15`）以“记录的 verdict”为对象，判定门删除后这个对象不再存在。

5.5 提问规则

提问规则写在 Section 开头，作用于四段评审、外部第二意见和 TODO 提问（gstack `sections/review-sections.md.tmpl:20-22`、`:70-79`，`plan-eng-review/SKILL.md.tmpl:153`）：

- 一个问题对应一次 AskUserQuestion，不把多个问题合并到一次提问；
- 使用共享提问格式；按发现顺序给问题编号，选项使用 A、B、C；
- 具体描述问题，引用 Plan 原句或代码 `file:line`；
- 给出 2–3 个选项，合理时包含“什么都不做”；每个选项用一行说明工作量（human / CC）、风险和维护负担；完整方案只比捷径多一点工作量时，推荐完整方案；
- 推荐理由用一句话对应到 5.1 的某一条工程偏好；
- 选项在覆盖面上不同时给出 `Completeness: N/10`，在类型上不同时按共享格式写说明；
- 每段最多提出 8 个最重要的问题；
- 提问后停下：用户回答前不进入下一个问题或下一段，不把建议的修改写入 Plan。修正方式再明显，也必须先取得用户决定；只在正文写出推荐、或加载提问工具后不调用，都不算提问；
- 某段零问题时说明 `No issues, moving on` 并继续；
- 以下写入不单独提问：第七节的回归测试，以及第九节的 NOT in scope、What already exists、Failure modes 和 5.7 的未解决决定。它们记录的是 gstack 规定直接写入的要求、已有的用户决定和仓库事实；
- 提问工具不可用或调用失败时，按共享前言的规则处理：interactive 会话用正文提问并等待，headless 会话报告 `BLOCKED`。工具按用户已保存的偏好返回的 AUTO_DECIDE 是用户决定；工具失败后由共享规则自动选用的推荐项不是用户决定，按 5.7 记为未解决决定，不据此修改 Plan；
- 置信度使用共享 `CONFIDENCE_CALIBRATION`，放在 Section 1 之后，与 gstack `sections/review-sections.md.tmpl:24` 位置相同，作用于全部评审段。

5.6 用户决定的处理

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

5.7 未解决决定

用户没有回答、或中途要求跳过的问题，记为未解决决定，不默认选择任何选项。评审结束时列为 `Unresolved decisions that may bite you later`（gstack `sections/review-sections.md.tmpl:223-224`）；在 Required Outputs 中、任务暂存和正式发布之前，按 5.6 写入 `openQuestions`，并计入 Review Log 的 `unresolved`。

---

六、四段评审

| Section | 必须检查的内容 |
|---|---|
| 1. Architecture | 整体系统设计和组件边界；依赖关系和耦合；数据流模式和潜在瓶颈；扩展特性和单点故障；安全架构（认证、数据访问、API 边界）；关键流程是否需要在 Plan 或代码注释中画 ASCII 图；每个新代码路径或集成点的一个真实生产失败场景，以及 Plan 是否已经处理；发布架构：新产物如何构建、发布和更新，CI/CD 是否在 Plan 内 |
| 2. Code Quality | 代码组织和模块结构；重复代码，严格指出；错误处理模式和缺失的边界情况，明确列出；技术债集中点；相对 5.1 工程偏好的过度设计或设计不足；被改动文件中已有的 ASCII 图在改动后是否仍然准确 |
| 3. Tests | 第七节测试覆盖审计；涉及大模型或提示词的改动按第七节确认评测范围 |
| 4. Performance | N+1 查询和数据库访问模式；内存使用；缓存机会；慢路径或高复杂度代码路径 |

检查内容照抄 gstack `sections/review-sections.md.tmpl:9-58`。每段的每个问题按 5.5 提问、按 5.6 处理；每段结束后停顿，再进入下一段。

四段评审开始前，在 Section 开头（`ANTI_SHORTCUT` 之后、Section 1 之前）展开共享 `PRIOR_LEARNINGS`，位置与 gstack 相同（`sections/review-sections.md.tmpl:7`），结果用于四段评审。

分支历史照抄 gstack `sections/review-sections.md.tmpl:159-160`：查看当前分支的 git log；之前有评审驱动的重构或被回退的修改时，说明改了什么、当前 Plan 是否涉及同一区域；对曾经出过问题的区域评审得更严格。这段说明在 Section 中的位置也与 gstack 相同，在 Completion Summary 之后；Section 在 Section 1 之前完整读取，所以它作用于四段评审。

---

七、Section 3：测试覆盖审计

测试段由新的共享生成器 `TEST_COVERAGE_AUDIT_PLAN` 展开（第十八节），内容照抄 gstack `scripts/resolvers/testing.ts` 中 `generateTestCoverageAuditPlan` 的输出（渲染后第 1–148 行），不包含渲染后第 149–180 行的 Test Plan Artifact。具体要求：

1. 目标是 100% 覆盖：Plan 里每条代码路径都要有测试；Plan 缺测试就补进 Plan，让实现时测试和功能代码一起写。
2. 测试框架识别：先读 CLAUDE.md 的 `## Testing` 段；没有时运行 gstack 的自动识别命令（运行时标记、测试配置、test 脚本、make 目标、测试文件数）；识别不到框架时仍画覆盖图，但不生成测试。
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

照抄 gstack `sections/review-sections.md.tmpl:43`：大模型或提示词相关的改动，检查 CLAUDE.md 中列出的 “Prompt/LLM changes” 文件模式；Plan 涉及其中任何模式时，说明必须运行哪些评测套件、应增加哪些用例、对比哪些基线，再用一次 AskUserQuestion 与用户确认评测范围。

---

八、外部第二意见

照 gstack `plan-eng-review` 的外部意见执行（`plan-eng-review/sections/review-sections.md.tmpl:60-68`；生成器 `scripts/resolvers/review.ts:624-751`，CEO 评审和工程评审共用）。ParaX 中 `/plan-review` 和工程评审同样共用生成器 `scripts/resolvers/gen-outside-voice.ts`，步骤与 `/plan-review` 合同第十一节相同，只有下文写明的地方按工程评审的流程替换。

运行时机：四段评审完成、全部接受的修改已写入 `PLAN_TEMP` 并严格回读之后，Required Outputs 之前，自动运行一次，不先询问。当前会话的主评审不算外部意见。

1. `codex_reviews=disabled` 时整段跳过，不换 Claude，并说明重新打开的命令。其他情况提示一句：外部意见是标准步骤，可以用 `codex_reviews=disabled` 关闭。
2. 运行现有的 `bun ${PARAX_ROOT}/bin/parax-codex.ts probe`，由脚本按 gstack 的顺序检查（`scripts/resolvers/constants.ts:122-136`）：会话是否本身运行在 Codex 里、Codex 是否安装、是否已登录、配置的模型能不能用、版本是否可用。退出码为 0 时运行 Codex；其他结果先显示检查命令给出的说明，再改用 Claude 子代理。检查规则与 `/plan-review` 合同第十一节“运行前检查”相同，随 `/plan-review` 一起实现，工程评审直接使用。
3. 组装 prompt：先写现有的文件系统边界说明（`scripts/resolvers/gen-planning-voice-protocol.ts:77`），再写检查要求，最后附上最新 `PLAN_TEMP` 正文（超过 30KB 时只取前 30KB 并注明截断）。检查要求与 `/plan-review` 相同，来自 gstack 的外部意见提示（`scripts/resolvers/review.ts:652-659`）：这份 Plan 已经过主评审，不重复主评审，只找它漏掉的问题：逻辑缺口和没说出来的假设、过度复杂（有没有根本更简单的做法）、主评审默认成立的可行性风险、缺失的依赖或先后顺序问题，以及这件事本身值不值得做；直接、简短，只列问题。不使用 gstack 开头“严厉的技术评审者”的角色设定。工程评审没有 Plan Direction，不附加其他材料。当前工程评审的问话（`scripts/resolvers/gen-planning-voice-protocol.ts:50-51`）出自 gstack autoplan 的工程阶段，不再使用。用 Write 工具把 prompt 写进 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下的临时文件。
4. 检查结果可以运行 Codex 时，用与 `/plan-review` 相同的现有 Codex 调用脚本运行，工程评审现在就用它：

   ```bash
   REPO_ROOT=$(git rev-parse --show-toplevel) bun ${PARAX_ROOT}/bin/parax-codex.ts run review high < "$PROMPT_FILE"
   ```

   Bash 超时设 360000，比脚本内部的 5 分钟多留余量。仓库根目录在同一条命令里算出再传入，与 `/plan-review` 相同。脚本自己处理超时、认证失败和没有内容，返回一段 JSON；只有 `status:"ok"` 且 `agent_text` 非空才算拿到结果。Codex 可以只读查看仓库，与 gstack 相同。用完删除临时文件。脚本的联网搜索参数改成 gstack 的写法，见 `/plan-review` 合同第十一节。
5. 检查结果不能运行 Codex，或者脚本返回的不是可用结果（认证失败、超时、没有内容、运行失败等）时，用 Agent 工具派发一个全新的 Claude 子代理，使用同一份 prompt，最长 5 分钟。子代理也失败或超时时，说明外部意见不可用，继续 Required Outputs。
6. 完整原样展示结果，标题为 `CODEX SAYS (plan review — outside voice):` 或 `OUTSIDE VOICE (Claude subagent):`。
7. 列出外部意见和主评审结论不一致的地方（CROSS-MODEL TENSION），每一处用一次 AskUserQuestion 让用户选择：采纳外部意见、保持当前方案、继续调查后再定、加入 TODOS.md；没有分歧时说明两边一致。外部意见在用户逐条同意之前只是参考，模型认同也不能直接改 Plan（gstack `sections/review-sections.md.tmpl:62-68`）。用户选择保持当前方案时，不再重复争论。
8. 用户接受的修改按 5.6 写入并回读；新内容影响已完成的评审段时，重新检查受影响部分。选择加入 TODOS.md 的条目记为已经决定 Add 的 TODO，在第十一节直接写入，不再询问。
9. 这一步结束时写一条 Plan 绑定的 `outside-voice` 记录，与 gstack 在外部意见这一步里写记录的时机相同（`scripts/resolvers/review.ts:743`），规则见第十三节。外部意见不可用或配置关闭时不写。

Codex 宿主不生成这一段，与 gstack 相同（`scripts/resolvers/review.ts:626`）。

当前工程评审展开的是另一种做法：先跑不看主评审结论的 Claude，再跑看主评审结论的 Codex，提示带 `perspective: blind`、`perspective: contextual` 标签，记录不绑定 Plan（生成文件 `skills/plan-eng-review/sections/review-sections.md:234-355`）。这些按本节替换。`scripts/resolvers/gen-planning-voice-protocol.ts` 中这套做法仍由 Autoplan 和 plan-case 使用，工程评审改后不再调用它，该文件不因工程评审修改。

---

九、Required Outputs

在会话中完整展示 NOT in scope、What already exists、TODO proposals、Diagrams、Failure modes、Implementation Tasks、worktree parallelization、Completion Summary 和 Unresolved decisions（gstack `sections/review-sections.md.tmpl:81-157`、`:223-224`）。正式 Plan 不增加新的二级节点，使用已有字段承载：

| 输出 | 要求 | 最终位置 |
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

失败模式写进正式 Plan 中工程评审自己的一节 `## Eng Review Failure Modes`，不改 `/plan-review` 写的 `## Failure Modes`。gstack 的 CEO 评审和工程评审各自产出失败模式（`plan-ceo-review/sections/review-sections.md:449-455`、`plan-eng-review/sections/review-sections.md:540-546`），并以计划文件作为评审的产出（反捷径条款，`scripts/resolvers/review.ts:208`），这里相同。这一节的结构由 `/plan` 合同第十一节规定：五列 codePath、failure、test（`yes | no`）、errorHandling（`yes | no`）、userSees（`clear | silent`），对应 gstack 对每条失败问的三件事；三项为 `no`、`no`、`silent` 的行是 critical gap。

工程评审用 Write 把本轮全部失败模式的语义记录（JSON 数组）写入受管临时文件 `ENG_FAILURE_MODES_INPUT`，临时文件的建法沿用现有写法（当前 `skills/plan-eng-review/sections/review-sections.md.tmpl:228-234`）；每个值是一个非空表格单元格，不含竖线和换行。然后执行：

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

十、Implementation Tasks、并行拆分和阶段任务

任务节点使用共享 `TASKS_SECTION_EMIT:plan-eng-review`。把本轮最终决定中可实施的工作整理成 closed JSON，用 Write 写入受管 `IMPLEMENTATION_TASKS_INPUT`，再执行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
```

每条任务包含 `checked`、`priority`（`P1 | P2 | P3`）、`component`、`title`、`surfacedBy`（`plan-eng-review — <finding>`）、`effortHuman`、`effortCc`（都使用 `~<positive integer><min|h|d|w>`）、`files`（非空字符串数组）和 `verify`。没有可实施任务时写 `{"tasks":[],"placeholder":"No new tasks from plan-eng-review."}`。被拒绝和延期的问题不成为任务；没有可实施工作时不编造任务。TypeScript 负责节点标题、任务编号、复选框格式和最终字节。

任务节点只保存本轮评审的任务。三个评审共用同一条规则：每次整节替换，不合并前面评审的任务（`scripts/resolvers/gen-tasks-section.ts:22-24`、`:64-69`）。gstack 也是每个评审只写自己的任务，跨评审汇总只在 autoplan 中进行（`scripts/resolvers/tasks-section.ts:22-34`、`autoplan/sections/tasks-aggregator.md.tmpl`）。因此按 `/plan-review` → `/plan-design-review` → `/plan-eng-review` 的顺序单独运行后，Plan 里只有工程评审的任务；前两个评审的任务保存在各自的阶段任务文件中。

并行拆分使用共享 `IMPLEMENTATION_PARALLELISM_ADVISORY` 和现有规则：把每个任务的 `Files` 归并到目录得到模块集合；目录相同或互为祖先即为重叠；`Files` 为空或未知的任务视为未知，总是顺序执行。所有任务的模块集合基本相同、或独立工作流少于 2 个时，写 `Sequential implementation, no parallelization opportunity.`；否则输出依赖表、并行 lane、执行顺序和冲突标记。并行拆分只在会话中展示（gstack `sections/review-sections.md.tmpl:115-140`）。

阶段任务在正式 Plan 发布并 `read-published` 成功后，使用共享 `PHASE_TASKS_PUBLISH:plan-eng-review` 发布：

```bash
bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts publish 'plan-eng-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

发布器严格读取正式 Plan 的任务节点，绑定准确的 Plan basename 和 commit，完成原子发布和严格回读。路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/tasks-plan-eng-review-<YYYYMMDD>-<HHMMSS>.jsonl
```

记录沿用共享固定结构：

```json
{"kind":"phase-complete","phase":"plan-eng-review","plan":"<Plan basename>","commit":"<full commit>","task_count":1}
{"kind":"task","priority":"P1","component":"...","files":["..."],"effort_human":"~2h","effort_cc":"~15min","title":"...","source_finding":"...","verify":"..."}
```

零任务时只有首行且 `task_count:0`。相同 phase、Plan、完整 commit 和全部任务内容的精确重试复用已有产物。发布失败时保留已发布的 Plan 和任务输入，停在 TODO 和 Review Log 之前。

不再因复杂度不输出任务：原 ⑥ 复杂度刹车已由 Step 0 的范围提问取代。

---

十一、正式 Plan 发布和 TODO 写入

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

TODO 写入使用共享 `TODOS_POLICY:add`：按 `${PARAX_ROOT}/docs/TODOS-format.md` 的固定字段和顺序，用 Write 保存单项语义 JSON，以 `plan-eng-review`、准确 Plan 和条目组成稳定 `sourceKey`，把文件路径作为 `TODO_INPUT` 调用：

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
```

保留每项返回的 ID、state 和 `changed`。相同输入的重试沿用共享 no-op 规则。写入失败时显示实际错误并停止；已经发布的 Plan、阶段任务和此前新增的 TODO 保留。

每条 TODO 只问一次：第九节 TODO proposals 中已经选择 Add 的条目在这里直接写入，写入时不再询问 Add 或 Skip（gstack `plan-eng-review/sections/review-sections.md.tmpl:89-100` 只在 TODOS.md updates 中逐项询问一次）。共享 `TODOS_POLICY:add` 当前的写入说明要求逐项再问一次（`scripts/resolvers/gen-todos-policy.ts:81`），与此冲突，按本条修改该共享说明：本轮已经决定的条目直接写入，尚未询问过的条目照常询问一次。

Shell 不直接编辑正式 Plan，不用重定向、复制或 `mv` 管理正式 Plan；结构由 TypeScript writer 管理。

---

十二、Completion Summary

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

十三、Review Log

路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch>-reviews.jsonl
```

工程评审记录：

```json
{"type":"plan-eng-review","ts":"<ISO 8601 timestamp>","status":"clean|issues_open","commit":"<short commit>","plan":"<Plan basename>","unresolved":0,"critical_gaps":0,"issues_found":3,"mode":"FULL_REVIEW|SCOPE_REDUCED"}
```

- `status`：`unresolved=0` 且 `critical_gaps=0` 时为 `clean`，否则为 `issues_open`（gstack `sections/review-sections.md.tmpl:187`）；
- `unresolved`：未解决决定数（5.7）；
- `critical_gaps`：Completion Summary 中 `Failure modes: ___ critical gaps flagged` 的数字，即修正并复查后仍存在的 critical gap；
- `issues_found`：四段评审发现的全部问题（Architecture + Code Quality + Performance + Test gaps），包括本轮已修正的，不重复计算外部第二意见的问题（gstack `sections/review-sections.md.tmpl:190`）；
- `mode`：`FULL_REVIEW` 或 `SCOPE_REDUCED`（第四节）；
- standalone 不写 `via`。

写入沿用工程评审现有的通用写法（生成文件 `skills/plan-eng-review/sections/review-sections.md:618`），与 gstack 用通用日志命令写这条记录相同（`sections/review-sections.md.tmpl:178-181`）。模型提供语义字段和 Plan 文件名，TypeScript 校验字段，并生成 `ts` 和 `commit`：

```bash
echo '{"type":"plan-eng-review","plan":"<basename>","status":"<clean|issues_open>","unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<FULL_REVIEW|SCOPE_REDUCED>"}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

写入失败沿用现有说明：重试一次，仍失败时停止，告诉用户评审记录没有写入，不生成 Dashboard 和 Report（生成文件 `:637-640`）。不新增工程评审专用的写入命令。

外部意见记录在第八节那一步结束时写入，与 gstack 在外部意见这一步里写记录相同（`scripts/resolvers/review.ts:743`）：

```bash
echo '{"type":"outside-voice","status":"clean|issues_found","plan":"<Plan basename>","phase":"plan-eng-review","source":"codex-only|subagent-only","findings":N,"consensus_confirmed":0,"consensus_disagree":0}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
```

规则与 `/plan-review` 合同第十三节相同：使用现有的 `outside-voice` 类型和现有取值，Codex 给出结果时 `source` 为 `codex-only`，换成 Claude 子代理时为 `subagent-only`（gstack 记 codex 或 claude）；`findings` 是实际展示给用户的实质性外部意见数量，同一问题只计一次；`findings=0` 时为 `clean`，大于 0 时为 `issues_found`；只有一份外部意见，两个共识数固定为 0；外部意见不可用或配置关闭时不写。在 Autoplan 中运行时不写这条记录，沿用现有说明（Autoplan 自己记录各阶段）。

字段合同：`bin/parax-review-log.ts` 中 `REVIEW_CONTRACTS["plan-eng-review"]`（`:65-72`）改为 required `plan, unresolved, critical_gaps, issues_found, mode`，optional `via`，statuses `clean, issues_open`；删除 `design_review_run_id` 和 `approved_mockup_run_ids`。工程评审的状态校验（`:996-1005`）改为 `clean | issues_open`。同一文件中目前只认 `phase:"plan-review"` 的 Plan 绑定外部记录规则，同样适用于 `phase:"plan-eng-review"`：必须带 Plan 文件名（`:398-406`），状态由 `findings` 决定（`:1007-1012`），`findings` 必须是非负整数（`:1108-1115`），固定字段顺序（`:1265-1272`）。生成器 `scripts/resolvers/gen-parax-review-log.ts` 的工程评审分支（`:75-100`）按上面的字段修改。

历史记录：不迁移、不兼容旧格式的工程评审记录。严格读取按字段合同校验每条记录（`bin/parax-review-log.ts:679-703`），现有 Ledger 中带运行编号或 `issues_found` 状态的旧工程评审记录会被拒绝；以前工程评审写的不带 Plan 文件名的外部意见记录（`phase:"plan-eng-review"`），在本节规则下同样会被拒绝。读取方按 “Ledger 不合法” 停止。这与 `/plan-review` 合同“不处理历史 Ledger 的迁移与兼容”一致。

Autoplan 写的记录：不为 `via:"autoplan"` 的工程评审记录保留旧字段例外。按用户“先不用管下游，下游重构时对齐我们的业务”的决定，Autoplan 现有的工程评审写入（`:1680-1693`，仍带运行编号和 `issues_found` 状态）在 Autoplan 重构前会被拒绝；Autoplan 重构时按本合同对齐。

---

十四、Decision Log

Review Log 成功后，写一条 branch 范围的工程评审摘要决定（gstack `sections/review-sections.md.tmpl:180-183`），与 `/plan-review` 的摘要决定使用同一机制（`scripts/resolvers/gen-capture-decisions.ts:13-35`）：

```json
{"decision":"Eng review (<MODE>): <ARCH_SUMMARY>","rationale":"<KEY_DECISION>","scope":"branch","source":"skill","confidence":8}
```

`<MODE>` 是本轮 `mode`。`ARCH_SUMMARY` 写实际结果，例如几个问题全部处理、还剩几个未解决；`KEY_DECISION` 写本轮起决定作用的架构选择及其理由。固定前缀 `Eng review (<MODE>):` 使用英文，摘要和理由跟随用户语言。

写入是 best-effort：

```bash
if ! printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts write; then
  printf '%s\n' 'Decision Log write failed; the published Plan remains valid.' >&2
fi
```

失败时显示实际错误，不声称已保存，不回滚已发布的 Plan 和 Review Log，继续 Dashboard、Report、Learning 和下一步。

写完摘要后，按 `/plan` 合同第十节的规则记录本轮用户确认、会约束以后 Plan 或会话的长期决定（架构、范围、选用的工具或供应商、推翻旧决定），没有就不写，与 `/plan-review` 相同（`/plan-review` 合同第十七节）。gstack 工程评审在结尾摘要之外，同样受前言“出现长期决定就记一条”约束（`plan-eng-review/SKILL.md:267`）。

共享提问规则另外记录被接受的捷径，见 `/plan` 合同第十二节。

---

十五、Dashboard 和 Review Report

使用共享 `REVIEW_DASHBOARD` 和 `PLAN_FILE_REVIEW_REPORT`，与 `/plan-review`、`/plan-design-review` 相同：

```bash
bun ${PARAX_ROOT}/bin/parax-review-log.ts render-report "$PLAN_FILE" || exit $?
```

保留返回的完整对象 `REVIEW_OUTPUT`（`{"dashboard":"...","reportPath":"..."}`），先原样显示 Dashboard，再把 `reportPath` 设为 `REVIEW_REPORT_TEMP`，经 `prepare-revision` → `replace-review-report` → `read-revision` → `publish-revision` → `read-published` 发布同一份报告，严格回读后删除报告临时文件。发布报告时不再读取 Ledger，不重新生成内容。

Plan Eng Review 行显示状态和 `<issues_found> issues · <critical_gaps> critical gaps`，对应 gstack `scripts/resolvers/review.ts:97-98`。Ledger 不存在表示空历史；Ledger 损坏、字段不合法或无法读取时停止，不当作空历史。`## PARAX REVIEW REPORT` 是正式 Plan 最后一个 Review 章节；已有 CASE 时位于 CASE 之前。

Outside Voice 行和报告中的 `OUTSIDE VOICE` 摘要，显示当前 Plan 最新一条 `phase:"plan-review"` 或 `phase:"plan-eng-review"` 的外部记录，对齐 gstack 显示 `plan-ceo-review` 和 `plan-eng-review` 中最新一条外部意见的做法（`scripts/resolvers/review.ts:32`），`plan-ceo-review` 对应 `/plan-review`。这改变共享 Dashboard 和 Report 只取 `phase:"plan-review"` 的现有过滤（`bin/parax-review-log.ts:1817-1820`、`:1882-1883`），`/plan-review` 合同第十三节已同步写成这一规则。不这样改，工程评审写入的外部记录就没有任何消费者。

---

十六、Learning

Review Report 发布并严格回读后，展开共享 `CAPTURE_LEARNINGS`，`skill` 为 `plan-eng-review`。只记录可跨任务复用、非通用、能为以后节省时间的经验；没有符合门槛的内容时不写。命令非零退出时报告实际错误并停止。

---

十七、下一步推荐

读取 Dashboard 后，用一次 AskUserQuestion 只列出适用的选项（gstack `sections/review-sections.md.tmpl:206-221`）：

- 有 UI 范围、且当前 Plan 没有有效的设计评审：推荐 `/parax:plan-design-review`；
- 没有有效的 `/plan-review`，且 Plan 新增用户可见的功能、改变需求方向或大幅扩大范围：提及 `/parax:plan-review`。这对应 gstack 对 `plan-ceo-review` 的提及，只是软建议，不催促，其他情况不提；
- 可以进入实现：推荐 `/parax:plan-case`，对应 gstack 的 “Ready to implement”（推荐链中工程评审之后是 `/parax:plan-case`）。

只列这三类选项，与 gstack 相同（`sections/review-sections.md.tmpl:218-221`）。

已有设计评审或 `/plan-review` 的假设被本轮工程评审推翻，或 commit drift 显示明显过期时，说明它可能已经过期。没有其他评审需要时，说明 `All relevant reviews complete.` 并推荐 `/parax:plan-case`。

只推荐，不自动运行用户选择的 Skill。用户选择后，完成 Section self-check 和 Exit Plan Mode gate，并给出要运行的准确命令。

---

十八、Section self-check、Exit Plan Mode gate、动态构建和宿主生成

Section self-check（gstack `plan-eng-review/SKILL.md.tmpl:159-161`）：确认 Claude 已读取 Section index 指向的生成版 `sections/review-sections.md`，Codex 已执行主 Skill 中内联的同一 Section；四段评审、外部第二意见、Required Outputs 和 Review Report 都已完整执行。凭记忆产出问题或报告时，停下并读取 Section。

Exit Plan Mode gate 使用共享 `EXIT_PLAN_MODE_GATE`：用报告发布后的 `read-published` 快照确认只有一个 `## PARAX REVIEW REPORT`、章节顺序正确、表格和 VERDICT、MODE、SCOPE 存在、报告最后一行是 `NO UNRESOLVED DECISIONS` 或 `UNRESOLVED DECISIONS: N`；并确认本轮 `parax-review-log.ts write` 和 `render-report "$PLAN_FILE"` 成功、Dashboard 在报告发布前显示。工程评审继续使用 `scripts/resolvers/gen-exit-plan-mode-gate.ts:16` 中已有的 `write` 写法，不改。

主模板 `skills/plan-eng-review/SKILL.md.tmpl` 的固定顺序：

```text
frontmatter
<!-- parax-decision:route:direct -->
PREAMBLE
intro: staged-revision rule and review instruction
Priority hierarchy
Engineering preferences
Documentation and diagrams
PRIOR_DECISIONS
TODOS_POLICY:read
SECTION_INDEX:plan-eng-review
Entry: PLAN_SELECTION_POLICY:plan-eng-review → prepare-revision → read-revision → superseded Plan when present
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
3. Tests: TEST_COVERAGE_AUDIT_PLAN and the LLM eval rule
4. Performance
OUTSIDE_VOICE (ends with the outside-voice record)
Required Outputs: NOT in scope, What already exists, TODO proposals, Diagrams, Eng Review Failure Modes staged, unresolved decisions to openQuestions
TASKS_SECTION_EMIT:plan-eng-review
Worktree parallelization: IMPLEMENTATION_PARALLELISM_ADVISORY
Publish: read-revision → publish-revision → read-published
PHASE_TASKS_PUBLISH:plan-eng-review
TODOS_POLICY:add
Completion Summary and unresolved decisions
Retrospective learning (branch history)
PARAX_REVIEW_LOG
CAPTURE_DECISIONS
REVIEW_DASHBOARD
PLAN_FILE_REVIEW_REPORT
CAPTURE_LEARNINGS
Next steps question
```

Section manifest `skills/plan-eng-review/sections/manifest.json` 仍是 passive registry，只改 `title` 和 `trigger`：

```text
title:   Architecture/Code/Test/Performance review, outside voice, required outputs, review report
trigger: running the four-section review, outside voice, required outputs, and review report (only after the Step 0 scope decision)
```

生成器改动：

| 文件 | 改动 |
|---|---|
| `scripts/resolvers/gen-test-coverage-audit.ts`（新增） | `genTestCoverageAuditPlan()` 输出第七节内容；在 `scripts/resolvers/index.ts` 注册为 `TEST_COVERAGE_AUDIT_PLAN`。gstack 用同一生成器服务工程评审、ship 和 review 三种模式（`scripts/resolvers/testing.ts:195-213`）；本次只做工程评审使用的 plan 模式，ship、review 的模式在它们重构时加入 |
| `scripts/resolvers/gen-outside-voice.ts` | 与 `/plan-review` 共用，按第八节和 `/plan-review` 合同第十一节改写为 gstack 做法；工程评审分支在这一步结束时写第十三节的外部意见记录；Codex 宿主不生成这一段。`scripts/resolvers/gen-planning-voice-protocol.ts` 中的做法仍由 Autoplan 和 plan-case 使用，工程评审不再调用，该文件不因工程评审修改 |
| `scripts/resolvers/gen-todos-policy.ts` | 共享写入说明（`:81`）改为：本轮已经决定的条目直接写入，尚未询问过的条目照常询问一次（第十一节） |
| `scripts/resolvers/gen-parax-review-log.ts` | 工程评审分支（`:75-100`）保留通用 `write`，字段按第十三节修改：删除设计运行编号，加入 `mode`，状态改为 `clean \| issues_open` |
| `scripts/resolvers/gen-plan-selection-policy.ts` | 新增 `plan-eng-review` 选法：没有 Plan 时的动作同 `required`，默认选择加上当前分支没有时改选全项目最新一份的退路（第三节）；`required` 不变 |
| `scripts/resolvers/gen-capture-decisions.ts` | 增加工程评审摘要分支，与 plan-review 分支同构；两个分支在摘要之后都接 `/plan` 的长期决定规则（第十四节） |
| `scripts/resolvers/gen-anti-shortcut.ts` | `plan-eng-review` 使用与 `plan-review` 相同的条款（5.4） |
| `bin/parax-review-log.ts` | 修改 `REVIEW_CONTRACTS["plan-eng-review"]` 和工程评审状态校验；Plan 绑定外部记录规则以及 Dashboard、Report 的外部记录过滤加入 `phase:"plan-eng-review"`（第十三、十五节）；不新增写入命令 |

宿主产物由 `scripts/gen-skill-docs.ts` 统一生成：Claude 主 Skill 通过 Section pointer 读取外部 `sections/review-sections.md`；Codex 把同一 Section 内联到 `SKILL.md`，并生成 `agents/openai.yaml`。两种宿主包含相同的业务步骤和产物合同；外部第二意见这一段 Codex 宿主不生成（第八节）。模板、Claude 生成物和 Codex 生成物同步，未知或未展开的占位符使生成失败。

固定结构、命令、字段、状态和标题使用英文。用户提供和动态生成的语义正文跟随用户语言。

---

十九、失败、重试和重跑

| Failure | Behavior |
|---|---|
| Plan missing | Prerequisite Skill Offer: run `/plan` inline or stop; spawned chooses stop; headless reports `BLOCKED` |
| Plan candidates need a choice | show strictly read candidates and wait for an exact choice; spawned or headless reports `BLOCKED` with the candidates |
| selected Plan unreadable or malformed | report the exact path and parser error, then stop |
| `prepare-revision` fails | stop without touching `PLAN_FILE` |
| superseded Plan missing or unreadable | report the actual error and continue reviewing the current Plan |
| Prior Learnings or TODO read fails | report the actual error and stop |
| Prior Decisions read fails | best-effort; continue |
| CodeGraph unavailable or stale | use the shared fallback ladder and source marks |
| search fails or WebSearch unavailable | mark 🟡 `counter-evidence unavailable` and continue |
| `update-base`, `replace-eng-failure-modes`, `replace-tasks` or `read-revision` fails | stop; `PLAN_FILE` unchanged; keep the semantic input for diagnosis |
| Codex cannot run, fails or times out | run a fresh Claude subagent with the same prompt; if it also fails or times out, report the outside voice as unavailable, write no outside-voice record and continue; never fabricate outside evidence |
| `publish-revision` fails | stop before phase tasks, TODO, Review Log and Report; report the result without assuming the Plan is unchanged |
| `read-published` fails after publication | keep the published Plan; stop before phase tasks |
| phase task publication fails | keep the published Plan and task input; stop before TODO and Review Log |
| TODO write fails | report the actual error; keep earlier outputs; stop |
| Review Log write fails | retry once; if it still fails, stop before Dashboard and Report and tell the user the ledger was not written |
| Decision Log write fails | report the actual error; continue |
| `render-report` fails | stop; never use a partial result |
| report publication fails | keep the report input; stop |
| Learning write fails | report the actual error and stop |
| AskUserQuestion unavailable or missing a result | follow the shared tool resolution and session rules; an unanswered question is never approval |

重跑规则：

| 停止位置 | 已保留内容 | 重跑行为 |
|---|---|---|
| 正式 Plan 发布前 | 正式 Plan 不变；外部意见那一步已完成时，外部意见记录已经写入 | 重新运行本 Skill，创建新的修订；外部意见重新运行并再写一条记录，看板取最新一条 |
| 正式 Plan 发布后、阶段任务发布前 | Plan 已更新 | 补齐阶段任务、TODO、Review Log 和 Report |
| 阶段任务发布后 | Plan 和任务文件已存在 | 精确重试复用同一任务产物；TODO 使用原输入和 `sourceKey` |
| Review Log 写入后、Report 发布前 | Plan 和 Ledger 已存在 | 从 Ledger 重新运行 `render-report` 并发布 |
| Report 发布后 | 完整结果已存在 | 不重复追加 Review Log、Decision Log 或 Learning |

不增加 checkpoint、恢复队列或持久化恢复状态。失败时保留能够诊断问题的受管临时输入，不通过 Shell 或 Edit 修补正式 Plan。

---

二十、测试合同

获得测试授权后，只运行本合同范围内的定向测试。

免费测试必须证明：

| 范围 | 必须证明 |
|---|---|
| 入口元数据 | frontmatter 与第一节逐字一致：包含 WebSearch 和 Agent，不包含 Edit；description 和 when_to_use 不再出现六维度说法 |
| 生成骨架顺序 | 主模板和 Section 的占位符、步骤按第十八节顺序出现，每项只出现一次 |
| 照抄内容 | 工程偏好、文档和图、优先级三段与 gstack 原文只差合同列出的第一人称改动；测试段与 gstack plan 模式输出第 1–148 行一致，不含 Test Plan Artifact |
| 删除内容 | 生成文件中不再出现 `designEvidence`、按提交数的过期探测、六维度和勾选清单、Verdict Gate 和它的最多重试次数、复杂度刹车、checklist JSON 格式、重复的证据和压制规则、简化阶梯关卡、发现现成能力时单独停下提问、CVE 和反模式的分流规则、`replace-base`、六列失败模式表、`perspective: blind`、`perspective: contextual` 和 “直接改 plan.md” 的说法 |
| Plan 写入 | 从生成文本提取 `update-base`、`replace-eng-failure-modes`、`replace-tasks`、`publish-revision`、`read-published` 命令，在合成 Plan 上用真实 CLI 执行：部分字段更新保留未改章节，每次写入后严格回读；`## Eng Review Failure Modes` 是五列格式，重跑整节替换、不重复，空数组时这一节被移除；`## Failure Modes` 不被工程评审改动 |
| Plan 选择 | `plan-eng-review` 选法：当前分支有 Plan 时选它；当前分支没有时改选全项目文件名最新的一份并告知用户；项目下没有任何 Plan 时进入 Prerequisite Skill Offer；`required` 选法生成的文本不变 |
| 外部第二意见 | 工程评审生成文本与 plan-review 相同：配置关闭时整段跳过；运行现有 Codex 检查（含会话本身在 Codex 里和模型能不能用两项，检查命令的测试见 `/plan-review` 合同），可以运行时只经现有调用脚本跑 Codex，按脚本返回的状态决定，不能运行或出错时只换一个全新的 Claude；prompt 包含 gstack 外部意见提示的检查内容，不含 autoplan 的问话，不含 blind 和 contextual 标签；原样展示、分歧逐条提问；这一步结束时写外部意见记录；Codex 宿主不生成这一段 |
| Review Log | 通用 `write` 写入的工程评审记录：字段闭集、`mode` 取值、`issues_open` 状态规则；带 Plan 文件名和 `phase:"plan-eng-review"` 的外部意见记录：`source` 只有 `codex-only` 或 `subagent-only`、共识数为 0、状态和 `findings` 校验；外部意见不可用时不写；旧格式工程评审记录（包括 Autoplan 写的）和不带 Plan 文件名的旧工程评审外部意见记录被严格读取拒绝 |
| Dashboard 和 Report | Plan Eng Review 行的状态和问题数；Outside Voice 行和 `OUTSIDE VOICE` 摘要显示当前 Plan 最新一条 `plan-review` 或 `plan-eng-review` 外部记录 |
| 反捷径条款 | 工程评审展开的 `ANTI_SHORTCUT` 与 `/plan-review` 相同 |
| 上游输入 | 用依次经 `/plan-review`、`/plan-design-review` 写入过的合成 Plan 运行入口命令：严格快照包含第三节表中各上游节点；Plan 带 `Supersedes` 时能严格读到同目录的旧版，旧版缺失时报告错误并继续；工程评审写入并发布后，`## Failure Modes`、`## Approved Mockups`、两个设计节点和 CASE 保持不变，`## Eng Review Failure Modes` 和任务节点只含本轮内容 |
| Decision Log | 工程评审摘要 JSON 的固定字段；摘要之后接 `/plan` 的长期决定规则；写入失败不影响后续步骤 |
| 阶段任务 | `plan-eng-review` 的有任务、零任务和精确重试 |
| TODO | 提问位置在外部第二意见之后、任务暂存之前；三个选项；写入在阶段任务回读之后；写入步骤不再询问已经决定的条目 |
| Exit gate | 工程评审检查 `parax-review-log.ts write` 和 `render-report "$PLAN_FILE"` |
| 宿主生成 | Claude pointer 和 Codex 内联包含相同业务步骤；没有未展开占位符；生成新鲜度覆盖主 Skill、Section 和宿主元数据 |
| 生产可达性 | 新生成器、新选法和新写入命令 `replace-eng-failure-modes` 都有正式生产调用；删除内容的专用测试一起删除，测试引用不能保活生产孤儿 |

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

二十一、实施范围、删除清单和孤儿审计

当前 `skills/plan-eng-review/SKILL.md.tmpl` 中删除或替换：

| 位置 | 内容 | 处理 |
|---|---|---|
| `:12` | Edit 工具 | 删除；新增 WebSearch |
| `:31-41` | 六维度范围说明和第二意见说明 | 按第一、二节重写 |
| `:43` | 入口处的 `PRIOR_LEARNINGS` | 移到 Section 开头（第六节） |
| `:53` | `PLAN_SELECTION_POLICY:required` | 改为 `PLAN_SELECTION_POLICY:plan-eng-review`（第三节） |
| `:75-79` | 冻结设计评审运行编号 | 删除 |
| `:81-93` | 按提交数做过期探测 | 删除；由四段评审开始时的分支历史（第六节）和 Dashboard 的 commit drift 承担 |
| `:111-142` | Step 0.5 单独关卡和六级简化阶梯 | 删除；`COUNTER_EVIDENCE`（`:144`）作为 Step 0 搜索检查保留 |
| `:146-156` | 发现现成能力时停下提问，以及 CVE 和反模式的分流规则 | 删除；改为第四节：只有复杂度检查触发时停下提问，现成能力写进 Step 0 结论 |
| `:162-167` | 六维度 Section self-check | 按第十八节重写 |
| `:170-174` | Next Steps 文本 | 删除；改为第十七节的提问 |
| `:178`、`:180` | 写在退出门之后的 TODO 写入和 Learning | 移到第十八节的 Section 顺序中 |

当前 `skills/plan-eng-review/sections/review-sections.md.tmpl` 中删除或替换：

| 位置 | 内容 | 处理 |
|---|---|---|
| `:1-80` | 六维度、勾选清单、`① Executable for a developer`、`② ... Project rules compliance`（`:28-30`）、`③ Dependencies & unknowns`、`⑥ Complexity brake`、“直接改 plan.md” 的说法（`:72`、`:78-80`） | 删除；改为第六节四段评审和第五节规则 |
| `:84-92`、`:200-205` | 重复两次的必需输出 | 合并为第九节 Required Outputs |
| `:96-119` | 证据质量分级和压制规则 | 删除；引用要求并入 5.5，置信度使用共享 `CONFIDENCE_CALIBRATION` |
| `:123-165` | checklist 子代理 JSON 格式和展示格式 | 删除 |
| `:173-198` | Verdict Gate 和最多重试 2 次 | 删除 |
| `:210-220` | 用 `replace-base` 集中写入 | 删除；改为 5.6 每个决定后 `update-base` |
| `:222-265` | 5.1 让模型按六个字段整节写 `## Failure Modes`；写入器自 `8eff0aa9` 起要求七个字段（`bin/parax-plan.ts:583-585`），按这份说明写入会被拒绝 | 改为第九节：只写工程评审自己的 `## Eng Review Failure Modes`，五列，每次整节替换；不再写 `## Failure Modes` |
| `:169` 展开的旧外部意见 | 盲审和带上下文写法 | 按第八节替换 |

已知直接受影响的测试文件。实施时逐个完整读取，按本合同确定修改或删除，并对只为删除内容服务的测试做孤儿清理：

```text
test/complexity-brake-contract.test.ts
test/plan-fixed-node-writer-contract.test.ts
test/planning-question-contract.test.ts
test/skill-e2e-planning-question-contract.test.ts
test/plan-eng-review-scope-gate.test.ts
test/review-ledger-schema.test.ts
test/review-ledger-artifact.test.ts
test/review-log-roundtrip.test.ts
test/review-log-project-plan.test.ts
test/ledger-wiring.test.ts
test/exit-plan-mode-gate.test.ts
test/resolver-sections-contract.test.ts
test/section-manifest-consistency.test.ts
test/skill-description-contract.test.ts
test/skill-routing-frontmatter.test.ts
test/codex-agent-generation.test.ts
test/plan-review-staging-contract.test.ts
test/next-steps-chain.test.ts
```

除上述文件外，当前还有其他测试文件提到 `plan-eng-review`，实施时全部核对，不能只按文件名判断。

本次不修改、但会受影响的下游，在它们重构时对齐本合同：

| 下游 | 位置 | 影响 |
|---|---|---|
| Autoplan Phase 3 | `skills/autoplan/SKILL.md.tmpl:339-348`、`:376` | 仍读取不存在的 `designEvidence`，并检查工程评审写入的 `failureModes`；改后工程评审写的是 `engFailureModes` |
| Autoplan Ledger 写入 | `bin/parax-review-log.ts:1680-1693` | 仍按旧字段写 `via:"autoplan"` 的工程评审记录；改动后这条写入被拒绝，Autoplan 重构前不可用（第十三节） |
| plan-case | `skills/plan-case/SKILL.md.tmpl:109`、`:206` | 把 `## Failure Modes` 当作工程评审结果；改后它只是 `/plan-review` 写的，工程评审的失败模式在 `engFailureModes`，plan-case 重构时再接 |
| implement、review | `skills/implement/SKILL.md.tmpl:123`、`skills/review/SKILL.md.tmpl:169` | 读取 `failureModes` 和工程评审 Ledger 字段；工程评审的失败模式改在 `engFailureModes`，重构时再接 |
| implement 的任务来源 | `skills/implement/SKILL.md.tmpl:123` | 只读 Plan 的任务节点，不读各评审的阶段任务文件；三个评审单独运行后，只能看到最后一个评审的任务（第十节） |
| plan-design-review、Autoplan 的 TODO 写入说明 | 共享 `scripts/resolvers/gen-todos-policy.ts:81` | 生成的说明一起变为“本轮已决定的条目直接写入”；PDR 合同本来就这样要求，Autoplan 重构时沿用 |
| 所有 Skill 的提问说明 | 公共提问规则 `scripts/resolvers/preamble/gen-ask-user-format.ts` | 补上“记录被接受的捷径”（`/plan` 合同第十二节） |
| 所有 Skill 的前言、完成规则和产物目录 | `/plan` 合同第十七节 | 涉及旧决定时查决定记录、结束前回顾经验、项目名统一一种算法 |
| Autoplan、plan-case、codex Skill、代码评审的对抗评审 | `bin/parax-codex.ts` 的 `probe` 子命令 | 运行前检查多出“会话本身运行在 Codex 里”和“配置的模型能不能用”两项（`/plan-review` 合同第一节第 8 项、第十一节） |

---

二十二、实施限制

- 直接在 `main` 工作，不创建分支或 worktree。
- 开发过程不使用 Agent、Workflow 或子代理。
- 未经用户明确授权，不实施、不运行测试、不提交、不推送。
- gstack 只读；不修改认证状态，不泄露凭证。
- 不修改已封版的 `/plan` 和下游 Skill；修改共享代码时只改工程评审需要的分支和字段，与本次无关的既有业务保持原状。共享 TODO 写入说明和公共提问规则是例外：它们对所有调用方生效，前者改的是已决定的 TODO 不再重复询问（第十一节），后者补上记录被接受的捷径（`/plan` 合同第十二节）；`/plan` 合同第十七节的公共修改同样对所有调用方生效；运行前检查的两项新检查对 `probe` 子命令的所有使用方生效，随 `/plan-review` 实施。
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

附录：上游对齐表

上游路径相对只读参考 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。“ParaX 适配”指已经确定的取舍，不是本次新增的替代业务。源码核对和合同条文不代表实现、生成产物或测试已经通过。

| 机制 | gstack 依据 | 合同位置 | 对齐方式 |
|---|---|---|---|
| 入口和工具 | `plan-eng-review/SKILL.md.tmpl:1-30` | 第一节 | 前言 tier 2；正式 Plan 由 TypeScript writer 修改，不用 Edit；补 WebSearch；保留 Agent 供内联 `/plan` 和 Claude 外部意见使用 |
| 上游输入 | `plan-eng-review/SKILL.md.tmpl:110-117`、`:137`；`scripts/resolvers/design-doc-discovery.ts:30-45` | 第三节 | gstack 读设计文档、`TODOS.md` 和 `CLAUDE.md`；ParaX 读正式 Plan 的严格快照（含上游各 Skill 写入的固定节点）、TODO、项目决定和 Learning；不读 Plan Direction、其他评审的任务文件和 `DESIGN.md` |
| 评审对象 | `plan-eng-review/SKILL.md.tmpl:40-61`、`:110-117`；`scripts/resolvers/design-doc-discovery.ts:30-31` | 第三节 | ParaX 只评审正式 Plan，由共享选择规则确定，不单独询问评审对象；当前分支没有 Plan 时改选全项目最新一份，与 gstack 的查找顺序相同；带 `Supersedes` 时读取旧版作为背景，与 gstack 工程评审相同 |
| 没有 Plan | `plan-eng-review/SKILL.md.tmpl:119` | 第三节 | 提议内联运行 `/plan`，对应 gstack 提议运行 office-hours |
| 项目决定和 Learning | `scripts/resolvers/preamble/generate-context-recovery.ts:32-43`；`sections/review-sections.md.tmpl:7` | 第三、六节 | 第一个业务问题前读取 Prior Decisions；Prior Learnings 与 gstack 相同，在 Section 开头、Section 1 之前读取 |
| 上下文受限优先级 | `plan-eng-review/SKILL.md.tmpl:63-64` | 5.3 | 照抄 |
| 工程偏好 | `plan-eng-review/SKILL.md.tmpl:66-72` | 5.1 | 照抄，只改第一人称 |
| 工程经理思维模式 | `plan-eng-review/SKILL.md.tmpl:74-94` | — | 不采用：人物视角 |
| 文档和图 | `plan-eng-review/SKILL.md.tmpl:96-99` | 5.2 | 照抄，只改第一人称 |
| Step 0 | `plan-eng-review/SKILL.md.tmpl:121-155` | 第四节 | 七个问题；只有复杂度检查触发时停下提问，现成能力写进 Step 0 结论（`:136`、`:151`）；搜索检查由共享 `COUNTER_EVIDENCE` 执行，三条搜索与 gstack 一致；它搜索前的隐私确认（`scripts/resolvers/gen-counter-evidence.ts:94-95`）gstack 没有，工程评审分支去掉，plan-case、implement、review 的分支不动；标注只用 Layer 1–3，ParaX 前言没有 EUREKA。gstack 前言的复用阶梯（`scripts/resolvers/preamble/generate-search-before-building.ts:9`）不加入 ParaX 共享前言：会改变全部 Skill，包括已封版的 `/plan` |
| 分支历史 | `sections/review-sections.md.tmpl:159-160` | 第六节 | 照抄；在 Section 中的位置与 gstack 相同（Completion Summary 之后），作用于四段评审 |
| 不得跳段 | `sections/review-sections.md.tmpl:3-5`；`scripts/resolvers/review.ts:208` | 5.4 | 照抄规则；`ANTI_SHORTCUT` 改用与 `/plan-review` 相同的条款，gstack 的规划评审共用同一条款 |
| 四段评审 | `sections/review-sections.md.tmpl:9-58` | 第六节 | 照抄检查内容和顺序 |
| 置信度 | `sections/review-sections.md.tmpl:24`；`scripts/resolvers/confidence.ts:29` | 5.5 | 共享 `CONFIDENCE_CALIBRATION`，位置相同；删除工程评审自写的重复规则 |
| 测试段 | `sections/review-sections.md.tmpl:39-47`；`scripts/resolvers/testing.ts:195-213`、`:577` | 第七节 | 新增共享生成器 `TEST_COVERAGE_AUDIT_PLAN` 的 plan 模式；测试计划文件不采用：ParaX 的 qa、qa-only 已于 2026-08-25 重构完成，不读取它 |
| 外部第二意见 | `sections/review-sections.md.tmpl:60-68`；`scripts/resolvers/review.ts:624-751`；`scripts/resolvers/constants.ts:109-134` | 第八节 | 照 gstack：Codex 复核一次，不能运行或出错时换一个全新的 Claude，配置关闭时整段跳过，Codex 宿主不生成；与 `/plan-review` 共用生成器；记录沿用现有 `outside-voice` 类型并绑定 Plan |
| 提问规则 | `sections/review-sections.md.tmpl:70-79`、`:162-166` | 5.5 | 使用共享提问格式；“每个选项一句话”由共享格式取代，保留按顺序编号、A/B/C 选项和每段停顿 |
| 必需输出 | `sections/review-sections.md.tmpl:81-113`；`scripts/resolvers/review.ts:208` | 第九节 | 用 Plan 现有字段承载；失败模式写进工程评审自己的 `## Eng Review Failure Modes`，与 gstack 的 CEO 评审和工程评审各自产出失败模式相同 |
| TODO | `sections/review-sections.md.tmpl:89-102` | 第九、十一节 | 逐项提问，三个选项；实际写入在 Plan 和阶段任务发布之后 |
| 并行拆分 | `sections/review-sections.md.tmpl:115-140` | 第十节 | ParaX 已有适配：从任务的 `Files` 推导，放在任务暂存之后 |
| 实施任务 | `sections/review-sections.md.tmpl:142`；`scripts/resolvers/tasks-section.ts:14`、`:59` | 第十节 | TypeScript 写入任务节点和发布阶段文件；文件名 `tasks-plan-eng-review-*` 与另外两个评审同一规则 |
| 完成汇总 | `sections/review-sections.md.tmpl:144-157` | 第十二节 | 照抄字段；放在 Plan、任务和 TODO 写入之后，与 `/plan-design-review` 相同 |
| Review Log | `sections/review-sections.md.tmpl:168-192` | 第十三节 | 字段和状态规则对齐；与 gstack 一样用通用写日志命令，TypeScript 校验字段并生成时间和 commit；外部意见记录在外部意见那一步写入 |
| Decision Log | `sections/review-sections.md.tmpl:180-183`；`plan-eng-review/SKILL.md:267` | 第十四节 | 一条 branch 范围的摘要决定，与 `/plan-review` 相同机制；摘要之后按 `/plan` 的规则记录用户确认的长期决定 |
| Dashboard 和 Report | `sections/review-sections.md.tmpl:194-196`；`scripts/resolvers/review.ts:32`、`:94-98` | 第十五节 | 共享 `render-report`；Outside Voice 行显示 `/plan-review` 或 `/plan-eng-review` 最新一条外部记录，与 gstack 显示 `plan-ceo-review` 或 `plan-eng-review` 最新一条相同 |
| Learning | `sections/review-sections.md.tmpl:198` | 第十六节 | 共享 `CAPTURE_LEARNINGS` |
| gbrain | `sections/review-sections.md.tmpl:200-204`；`plan-eng-review/SKILL.md.tmpl:34`、`:101` | — | 不采用 |
| 下一步 | `sections/review-sections.md.tmpl:206-221` | 第十七节 | 用提问推荐；gstack 对 `plan-ceo-review` 的软建议对应 `/parax:plan-review`；推荐链下一步是 `/parax:plan-case`；只列三类选项；不自动运行 |
| 未解决决定 | `sections/review-sections.md.tmpl:223-224` | 5.7、第十二节 | 列出并写入 `openQuestions` |
| 自检和退出门 | `plan-eng-review/SKILL.md.tmpl:159-163` | 第十八节 | 四段评审；退出门检查 `parax-review-log.ts write` |
| Section 清单 | `plan-eng-review/sections/manifest.json` | 第十八节 | passive registry，标题和触发说明对齐 |
| 付费测试方法 | `test/skill-e2e-plan-eng-finding-count.test.ts`、`test/skill-e2e-plan-eng-multi-finding-batching.test.ts`、`test/skill-e2e-plan-eng-plan-mode.test.ts` | 第二十节 | 沿用问题数区间、不合并提问和 Step 0 先问后写的测试方法 |

---

附录二：2026-10-03 核对结果和用户决定

2026-10-03 按两边生成后的完整文件逐行核对（gstack `plan-eng-review/SKILL.md`、`sections/review-sections.md` 及其模板；`skills/plan-eng-review/SKILL.md`、`sections/review-sections.md` 及其模板），本合同引用的行号全部准确。用户决定以下各项都对齐 gstack，已写入正文：

1. 外部第二意见照 gstack：Codex 复核一次，不能运行或出错时换一个全新的 Claude，配置关闭时整段跳过，与 `/plan-review` 相同（第八、十三节）。运行前检查同样补上“会话本身运行在 Codex 里”和“配置的模型能不能用”两项，由脚本判断；跑 Codex 用现有的 `parax-codex.ts run`，联网搜索参数改成 gstack 的写法（`/plan-review` 合同第十一节）。此前本合同写的是改用 `/plan-review` 现有的外部意见程序，那个程序只有 plan-review 在用，随 `/plan-review` 改造删除。
2. 当前分支没有 Plan 时改选全项目最新一份，只改工程评审自己的选法（第三节）。
3. Learning 和分支历史按 gstack 的位置读取，作用于四段评审（第三、四、六节）。
4. 不新增工程评审专用的写入命令，沿用通用 `write`（第十三、十八节）；测试段按 gstack 使用单独的生成器（第七、十八节）。
5. 删除 gstack 没有的内容：发现现成能力时单独停下提问，以及同一处的 CVE 和反模式分流规则；完成汇总中多出的一行；下一步多出的“在当前评审结束”（第四、十二、十七节）。
6. 失败模式写回正式 Plan，写在工程评审自己的一节 `## Eng Review Failure Modes`，每次整节替换，不改 `/plan-review` 的 `## Failure Modes`（第九节、`/plan` 合同第十一节）。最初写的是“写进 `## Failure Modes`、保留已有行再加本轮的行”，核对发现工程评审重跑时会重复写同样的行，而 gstack 的两个评审本来就各写各的，用户确认改为单独一节。
7. 测试计划文件仍不生成，理由更正为 qa 已经重构且不读取它（第一节）。
8. 2026-10-03 逐行重新核对时补上：gstack 工程评审的前言要求出现长期决定就记一条（`plan-eng-review/SKILL.md:267`），本合同原来只记摘要。按用户 2026-10-02 对 `/plan` 定的“按 gstack 对齐”，摘要之后接 `/plan` 的长期决定规则（第十四节），与 `/plan-review` 相同，复用现有说明，不加新机制。另外查明现有工程评审的失败模式写入已经不能用：模板让模型给六个字段，写入器自 `8eff0aa9` 起要求七个字段；第九节改为工程评审自己的一节后，这一步整段替换，不另做处理（第二十一节）。
