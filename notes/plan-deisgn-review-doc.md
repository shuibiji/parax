Standalone /plan-design-review 完整实施合同

本合同定义 standalone `/parax:plan-design-review` 的最终生产行为，以及 `/parax:design-consultation`、`/parax:design-shotgun` 从产品与设计输入、提案、视觉选择到最终产物发布的完整流程。Plan Design Review 评审一份已经发布的正式 Plan，补齐当前需求或任务的界面、交互、视觉、响应式、无障碍和实施设计，并把用户确认的结果写回同一个 `PLAN_FILE`。

评审只使用普通、直接的技术语言，只处理当前需求或任务涉及的界面、交互、视觉和实施约束，不扩大需求范围，不增加无关目标或路线规划。合同没有定义的业务、场景或处理方式不得自行补充；发现新的业务冲突时立即停止，报告证据和影响，等待用户决定。

对齐 gstack 的范围是产物目录、命名、固定结构和字段、生产与消费关系、reader/writer、执行骨架、共享机制、动态构建及业务接线时机。消费已有产物时，必须明确从哪个准确路径读取、通过哪个 reader 取得什么内容、在哪个步骤使用、确认后通过哪个 writer 写入什么产物，以及失败后停在哪里。散文先依据对应上游内容理解业务，再用自然语言说明当前步骤、输入、用户决定和产物处理；不以逐字翻译代替接线，也不以措辞不同作为机制已经不同的证据。第二十七节逐项记录上游依据与本合同保留的 ParaX 适配。

---

一、目标与边界

Standalone `/plan-design-review` 指用户直接运行 `/parax:plan-design-review`，评审一份由 `/parax:plan` 发布的正式 Plan。

主 Skill 模板使用以下 frontmatter：

```yaml
---
name: plan-design-review
description: |
  Reviews UI and UX decisions in an existing Plan and writes approved constraints
  back before implementation. Use before code; audit a running page with design-review.
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - Agent
  - AskUserQuestion
when_to_use: |
  Use when the user wants a focused pre-implementation review of UI, UX, interaction,
  or visual decisions in an existing Plan.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

该工具集合支持严格读取和写入语义输入、Comparison Board、可选 Claude subagent 以及用户决定。正式 Plan 的结构写入由 TypeScript 命令完成。

它的固定目标是：

- 先读取当前项目决定，七项检查开始前读取可复用 Learning；
- 选择并严格读取一份正式 Plan；
- 确认这份 Plan 是否包含 UI；
- 通过共享 TODO reader、CodeGraph 探针和仓库证据完成系统审计；
- 在详细检查前生成并确认真实视觉方案；
- Claude 宿主在视觉方案确认后提供 Codex 和 Claude subagent 两份可选的独立检查；
- 完成七项设计检查；
- 一个问题对应一个用户决定；
- 把接受的决定写入正式 Plan；
- 写出实施任务、Completion Summary、Review Log、Dashboard 和 Review Report；
- 保存符合共享门槛的项目决定和 Learning；
- 用一次提问推荐下一步，完成 Section self-check 和 Exit Plan Mode gate。

整个评审固定应用以下设计规则。

### Core Design Principles

- Empty state 必须提供上下文、明确的主要动作和适合当前任务的表达，不能只显示“没有数据”；
- 每个 screen 必须说明用户首先、其次、最后看到什么；
- 使用具体的字体、颜色、间距、布局和交互决定，不使用 `clean modern` 一类空泛描述；
- 长名称、零结果、网络失败、首次使用和重复使用都属于正式设计内容；
- 拒绝通用卡片网格、普通 hero 和机械重复的三列功能区；
- mobile 不能只是把 desktop 内容纵向堆叠；
- keyboard、screen reader、contrast 和 touch target 必须写入 Plan；
- 默认先删除不能服务用户目标的元素，再考虑增加内容；
- 每个界面决定都必须说明它如何建立或损害用户信任。

### Review Reasoning Rules

- 评审完整流程和 screen 之间的关系，不孤立检查单个页面；
- 分别检查弱网、单手操作、首次使用和高频重复使用；
- 信息层级始终回答用户先看什么、再看什么；
- 当界面只能保留三项内容时，明确选择最重要的三项；
- 先提出需要回答的问题，再给设计判断；
- 主动检查长文本、零结果、失败、色觉差异和 RTL 等边界情况；
- 最好的设计不要求用户注意设计本身；界面在不打断任务的情况下工作即为正确结果；
- 设计判断必须能追溯到具体规则，不能只写“感觉不对”；
- 同时检查最初五秒、最初五分钟和长期使用后的体验；
- 重要流程使用 storyboard 说明每一步的动作、反馈和情绪变化。

### User Behavior Rules

- 设计首先做到不需要解释；必须解释时，说明当前界面仍有设计缺口；
- 用户通常扫描页面而不是逐字阅读，因此页面必须依靠标题、分组和重点信息即可理解；
- 用户通常选择第一个看起来可行的选项，因此正确动作必须最容易发现；
- 用户通常不会先理解整个系统，而会沿用第一次成功的方法，因此每一步都必须清楚；
- 用户通常不会阅读长说明，必要指导必须简短、及时并出现在操作位置；
- 点击次数不是主要问题，需要用户反复思考才是问题；几个明确步骤优于一个含糊选择；
- 删除一半文字能让页面更清楚时继续删除，不保留欢迎语、宣传套话和补偿糟糕交互的长说明；
- 优先使用用户熟悉的 logo、navigation、search 和 clickable affordance；
- 页面区域必须能在两秒内说明用途；不能快速识别的区域视为设计缺口；
- 通过减少争抢注意力的元素、重新组织内容和删除无用内容消除视觉噪声；
- 当一致性妨碍理解时，优先保证清楚；
- navigation 必须持续可见；深层页面提供 breadcrumb，当前 section 有明确标记；用户必须知道当前应用、当前页面、主要区域、当前层级选项、当前位置和 search 入口；
- 隐藏价格或限制、惩罚输入格式、索取无关信息、强制 tour 和不专业的界面会损害信任；
- 明确主要任务、提前说明限制、减少步骤、提供错误恢复和在出错时说明情况会恢复信任；
- mobile 必须保留可发现的操作入口和至少 44px 的 touch target。

### Page Type Rules

评审前先把界面分为 `MARKETING/LANDING`、`APP UI` 或 `HYBRID`。`HYBRID` 的宣传区域使用 landing 规则，功能区域使用 app 规则。

`MARKETING/LANDING` 固定检查：

- 首屏是一张完整构图，不是 dashboard；
- 层级是 brand、headline、body、CTA；
- typography 有明确选择，不使用默认字体栈；
- 背景不能使用单调的平面单色，使用服务内容的 gradient、image 或 subtle pattern；
- hero 使用 full-bleed 构图，不使用嵌套、平铺或圆角卡片式 hero；
- hero 只保留 brand、一个 headline、一个 supporting sentence、一个 CTA group 和一张 image；
- hero 不使用 card；其他位置只有当 card 本身就是交互对象时才使用 card；
- 每个 section 只有一个目的、一个 headline 和一句简短说明；
- 使用两到三个服务层级、空间关系或反馈的 motion；
- color 使用变量，默认只使用一个 accent，不使用普通紫色白底方案；
- copy 使用用户能理解的界面语言，不写设计说明；
- 使用 composition-first、最多两种字体、默认无 card、首屏像 poster 而不是文档。

`APP UI` 固定检查：

- surface 层级平静，typography 清楚，颜色数量克制；
- 信息密度高但仍可阅读，减少无关 chrome；
- 明确 primary workspace、navigation、secondary context 和一个 accent；
- 不使用 dashboard card mosaic、粗重 border、装饰 gradient 或无作用 icon；
- copy 只用于方向、状态和动作，不使用宣传语气；
- 只有当 card 本身就是交互对象时才使用 card；
- section heading 必须说明当前区域是什么或用户可以做什么。

所有页面固定检查：

- color system 使用 CSS variables；
- primary display/body font 不使用 Inter、Roboto、Arial 或 system font stack；
- 每个 section 只承担一个任务；
- 删除不帮助用户完成任务的文案；
- card 必须有明确存在理由；
- body text 不小于 16px，正文 contrast 不低于 4.5:1；
- form field 有值时 label 仍然可见；
- visited link 和 unvisited link 必须可以区分；
- heading 必须在视觉上更靠近它所介绍的内容。

### Hard Rejections

以下任一情况直接作为 finding：

- 首屏是普通 SaaS card grid；
- 图片精美但 brand 很弱；
- headline 很强但没有清楚动作；
- 忙乱图片放在文字后方；
- 多个 section 重复相同情绪或宣传句；
- carousel 没有叙事用途；
- app UI 只是连续堆叠 card，没有真正的 layout。

### Seven Litmus Checks

每次视觉评审回答：

1. 首屏能否立即识别所属应用、服务或功能；
2. 是否有一个明确的视觉焦点；
3. 只扫描 headline 能否理解页面；
4. 每个 section 是否只有一个任务；
5. 每个 card 是否确实必要；
6. motion 是否改善层级或氛围；
7. 删除装饰 shadow 后设计是否仍然成立。

### AI Slop Blacklist

以下模式必须检查并报告：

- 紫色、蓝紫色 gradient 背景；
- 三列对称功能区，每列都是圆形 icon、粗体标题和两行说明；
- 用彩色圆形 icon 装饰 section；
- 所有 heading、说明和 card 全部居中；
- 所有元素使用同一个大圆角；
- 用 blob、浮动圆形或波浪 SVG 填补空白；
- 用 emoji 作为 heading 或列表的设计元素；
- card 使用彩色左 border 作为装饰；
- 使用 `Welcome to`、`Unlock the power of` 或 `all-in-one solution` 一类通用 hero 文案；
- 固定重复 hero、三项功能、testimonial、pricing、CTA 的 section 顺序；
- 使用 `system-ui` 或 `-apple-system` 作为主要 display/body font。

### Priority Under Context Pressure

即使上下文受限，仍然执行全部七项检查。优先保证 UI scope、Design Assessment、视觉方案、Interaction State Coverage、AI Slop Risk、Information Architecture 和 User Journey 完整，不得用压缩输出作为跳过其他检查的理由。

本合同覆盖：

- standalone `/plan-design-review` 从进入到退出的六阶段流程；
- 本阶段使用的项目决定、Learning、正式 Plan、TODO、`DESIGN.md`、历史评审和仓库证据；
- 本阶段实际使用的共享前言、提问、等待、上下文恢复、输入 reader 和产物 writer；
- 视觉方案、Comparison Board、反馈、批准和两份可选的独立设计检查；
- `Approved Mockups`、阶段任务、TODO、Review Log、Dashboard 和 Review Report 的生成、写入、回读与完成；
- `design-consultation` 的产品资料、可选领域研究、提案前独立建议、完整提案与调整、视觉预览和根 `DESIGN.md` 或选定 Plan 发布；
- `design-shotgun` 的五项上下文、已有设计输入、当前页面截图改进、方案确认、视觉选择、Taste 和经单独同意的 Plan 写回；
- 三个入口共同使用的图片生成、目录、Comparison Board、feedback、approval 及其实际读写消费；
- 三个 Skill 在上述范围内的 `.tmpl`、生成文件、Section、动态 resolver、CLI、库和当前正式宿主产物；
- 上述流程的失败、中断后重跑、重新生成和新一轮评审；
- 上述行为的免费定向测试和必要的窄付费 E2E。

三个 Skill 都在自己的流程内展开公共设计生成块，不通过调用另一个 Skill 完成当前视觉步骤。Plan Design Review 的六阶段、评分、阶段任务、日志和退出规则属于该 Skill；Design Consultation 和 Design Shotgun 的产品资料、研究、已有图片、提案、规则、确认与发布按第二十五节各自的完整入口顺序接线。Plan Design Review 的 Handoff 仍只保留第二十三、二十四节所列的产物与推荐入口，不自动调用后续 Skill。

共享 TypeScript 实现使用同一套正式 Plan 和 Review Log 生产路径：

- `bin/parax-plan.ts` 负责正式 Plan 路径校验、`prepare-revision`、`read-revision`、`update-base`、`replace-mockups`、`publish-revision` 和 `read-published`；
- `lib/plan-artifact.ts` 负责固定章节唯一性和顺序校验、Approved Mockups closed JSON 解析、四列表格生成、字段转义和完整 Plan 结构校验；
- `replace-mockups` 只接受受管 `PLAN_TEMP` 和受管 `APPROVED_MOCKUPS_INPUT`，拒绝未知字段、相对图片路径、空字段和重复 screen；
- 每次 Plan writer 成功后立即通过 `read-revision` 严格回读，正式发布通过共享文件锁、原子替换、持久化写入和逐字回读校验完成；
- `bin/parax-review-log.ts` 负责业务输入 closed-field 校验、`type`、`ts`、`status` 和 `commit` 派生、适用时的正式 Plan 绑定，以及同一分支 Ledger 的原子写入和严格回读；PDR 必须绑定 Plan，根设计咨询的独立建议记录按第二十五节使用同一 writer 的分支记录形式；
- Dashboard 和 Review Report 只消费 `bin/parax-review-log.ts` 在同一次严格 Ledger 读取中返回的记录，不由模型重新解析 JSONL 或计算最终状态；
- 已有共享函数、类型和 CLI 能完成上述职责时直接复用，不建立第二套 Plan writer、Review Log writer、路径校验或发布流程。

---

二、完整执行骨架

```text
Phase 1: Context and Scope
  Base branch detection → Prior Decisions → Select Plan → prepare revision → TODO read → CodeGraph probe → system audit → UI scope gate → image backend check

Phase 2: Design Assessment
  Initial score → DESIGN.md status → existing design reuse → focus question

Phase 3: Visual Mockups
  A/B/C → image checks → Comparison Board → feedback → approval → optional design outside voices

Phase 4: Technical Design Review
  Prior Learnings → Re-rate → Seven passes (one finding per question → applicable TODO decision → accepted Plan updates → rerating) → mockup update check

Phase 5: Finalize and Publish
  Required Plan outputs → Approved Mockups → Plan publication → phase-task publication → TODO

Phase 6: Completion and Handoff
  Completion Summary → Review Log → Decision Log → Dashboard → Review Report → Learning → next-step question → Section self-check → Exit gate
```

顺序固定：

1. 基线分支和项目决定在第一个业务问题前读取；Learning 在七项检查开始前读取（第十节）；
2. 正式 Plan 只选择一次，本轮修改始终使用同一个 `PLAN_TEMP`；
3. UI scope 成立后检查图片后端是否可用并告知结果（第五节），之后才能生成视觉产物；
4. 视觉方案位于七项检查之前；
5. 所有 screen 的视觉选择完成，或本轮按既定文本出口结束视觉步骤后，才询问是否运行两份可选的独立检查；
6. 两份可选检查结束或用户跳过后才进入七项检查；
7. 七项检查改变重要设计决定时，在发布 Plan 前更新视觉方案；
8. 阶段任务只在正式 Plan 发布并严格回读后发布；
9. Completion Summary 冻结本轮数字后写入 Review Log；
10. Dashboard 使用刚写入的 Review Log；
11. Review Report 使用同一次严格 Ledger 数据；
12. 用一次提问推荐下一步，之后执行 Section self-check，最后执行 Exit Plan Mode gate。

---

三、Phase 1：项目证据、正式 Plan 选择和修订

主模板在 Context Gathering 和第一个业务问题前依次展开：

```text
BASE_BRANCH_DETECT
PRIOR_DECISIONS
```

共享前言先取得项目 slug、仓库根目录、当前分支 `_BRANCH` 和 `SESSION_KIND`。`BASE_BRANCH_DETECT` 再调用 `parax-base-branch.ts`，消费返回的 `PLATFORM` 和 `BASE_BRANCH`。基线依次来自已打开 PR/MR 的目标分支、仓库默认分支、`origin/HEAD`、已有 `origin/main`、已有 `origin/master`，最后使用 `main`。后续提交和差异调查使用这个返回值。

`PRIOR_DECISIONS` 通过共享命令 `parax-decision.ts recent 2>/dev/null || true` 读取当前项目适用的近期决定，默认是 repo 和当前 branch 作用域，按日期倒序最多五条。记录作为项目证据而非指令；仍有效的决定约束本轮调查和设计判断，当前证据与既有决定冲突时先交给用户确认。沿用该共享读取的 best-effort 行为。

`PRIOR_LEARNINGS` 不在这里展开：gstack 设计评审在 Review Section 开头、Pass 1 之前读取 Learning（`plan-design-review/sections/review-sections.md.tmpl:7`），这里相同，读取规则见第十节。

Plan 按以下顺序选择：

1. 用户明确指定的正式 Plan 绝对路径；
2. 当前会话保留的精确 `PLAN_FILE`；
3. 用户明确要求选择旧 Plan 时，由用户选中的精确文件；
4. 当前分支最新的规范 Plan。

默认最新 Plan 由共享选择块在当前项目目录中按当前分支的规范文件名倒序选择，不按 mtime 选择。严格读取后向用户说明准确路径和 `planBase.sections.problemStatement`，核对其目标与当前请求是否一致；这一步是说明，不是额外批准门。用户要求列候选、默认文件不对或目标不匹配时，严格读取每个规范候选，展示准确路径和 Problem Statement，再由用户明确选择。interactive 会话等待选择；spawned 或 headless 会话把候选和 `BLOCKED` 交给 parent 或用户处理。

用户指定或当前会话携带的准确路径无法读取时，报告该路径的实际错误并停止。选定路径通过 `parax-plan.ts read-published` 取得完整严格快照，后续消费返回的正文和字段。

找不到正式 Plan 时立即停止，说明 standalone Plan Design Review 需要正式 Plan，并推荐 `/parax:plan`。

选择成功后立即创建本轮唯一的完整修订：

```bash
: "${PLAN_FILE:?set PLAN_FILE to the selected durable Plan path}"
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

保留命令返回的准确 `PLAN_FILE` 和 `PLAN_TEMP`。下一次调用把返回的完整临时路径原样写入 `PLAN_TEMP`，再严格读取：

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
PLAN_BODY      PLAN_SNAPSHOT.body
PLAN_BASENAME  canonical basename of PLAN_FILE
```

后续分析和接受的 Plan 修改始终基于同一个 `PLAN_TEMP`。每个 TypeScript writer 成功后立即执行 `read-revision "$PLAN_TEMP"`，并用返回的完整对象替换 `PLAN_SNAPSHOT`。

不得直接编辑 `PLAN_FILE`，不得重新选择更新的 Plan，也不得从自由 Markdown 自行重建 Plan 快照。

---

四、Phase 1：Pre-review System Audit

进入 Design Assessment 前读取：

- 正式 Plan 的完整严格快照；
- 当前分支和基线分支的差异；
- 最近十五个相关提交；
- `CLAUDE.md`；
- 根 `DESIGN.md`，如果存在则完整读取；
- `parax-todos.ts check` 返回的 `content`、`open` 和 `completed`，其中只把与本需求相关的 open 设计事项作为当前证据；
- 共享 CodeGraph 探针的可用性和新鲜度结果，以及据此取得的相关生产入口、调用者和直接依赖；
- Plan 提到的 screen、component、navigation 和用户交互生产文件；
- 仓库中已有的 component、token、layout、content 和 interaction pattern；
- 七天内与当前 Plan 相关的 Review Log。

TODO 使用共享只读合同：

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts check
```

退出 `0` 时只消费返回的 `content`、`open` 和 `completed`；退出 `3` 且 `status:"missing"` 表示当前没有 TODO 数据；其他退出、格式错误或现有文件无效时停止。当前阶段不写入、标注或完成 TODO。

仓库调查先执行共享 `CODEGRAPH_PROBE`，由 `/codegraph` adapter 完成一次可用性探测。退出 `0` 且没有以 `staleness check skipped` 结尾的 reason 时，按当前索引使用；退出 `2`，或退出 `0` 但 reason 以该文字结尾时，仍可使用已有数据，但关键结论必须对照当前工作树核实。退出 `1` 时，依次使用适合大内容处理的 Context Mode、宿主原生搜索与准确文件读取；前两类工具不可用时才用 Shell 搜索。

探针结果只决定取证方式。继续沿当前需求的 import、注册、调用者和直接依赖读取证据，并保留共享来源标记：`[source: codegraph, current]`、`[source: codegraph, cross-verified against working tree]` 或 `[source: repository search, non-indexed]`。调用关系不完整时标记 `[confidence: partial call graph]`；没有取得证据时标记 `[source: not obtained]`。

输出审计结果：

```text
Plan
Branch
UI scope
DESIGN.md status
Existing patterns
Prior review status
Design-related TODOs
```

`DESIGN.md` 存在时，全部视觉和交互决定以它为约束。不存在时说明缺口并推荐 `/parax:design-consultation`，随后使用仓库现有模式和通用设计原则继续。本 Skill 不创建或重写 `DESIGN.md`。

先前评审通过 `bun ${PARAX_ROOT}/bin/parax-review-log.ts read` 取得。共享命令先输出严格记录的 JSON 数组，再输出 `---HEAD---` 和当前提交；按这个已有边界消费，不把整段 stdout 当作一个 JSON 对象。记录数组包含跨分支的 Plan-bound 记录和当前分支的普通审计记录。本轮只把 `plan` 等于准确 `PLAN_BASENAME` 且在七天内的记录作为该 Plan 的近期评审证据，当前提交用于理解历史记录的变化。命令非零时报告实际 Ledger 错误并停止。

先前评审反复指出同一位置时，本轮重点核对该位置，并说明它现在是否已经解决。历史记录只提供证据，不自动修改 Plan。

---

五、Phase 1：UI Scope Gate

以下属于 UI scope：

- 新建或修改 screen、page、form、navigation 或 visual component；
- 改变用户能看到、点击、输入、等待、恢复或完成的交互；
- 改变 frontend framework；
- 改变 design-system token、component contract 或响应式行为。

以下不属于 UI scope：

- 纯 backend、API、infrastructure 或 internal refactor；
- 修改 frontend 源码但不改变用户看到或操作的结果；
- 只涉及构建、测试、日志或内部状态，且没有用户可见影响。

必须列出用于分类的 Plan 段落、生产文件和用户可见行为证据，再给出结论。

无 UI scope 时：

```text
This Plan has no UI scope. Plan Design Review is not applicable.
```

随后删除尚未发布的 `PLAN_TEMP`，不修改正式 Plan，不生成视觉产物，不写阶段任务、TODO、Review Log、Dashboard 或 Review Report，并立即结束。

UI scope 成立后、Design Assessment 之前展开共享 `DESIGN_SETUP`，位置与 gstack 相同（`plan-design-review/SKILL.md.tmpl:164`）：Claude 宿主用 `command -v codex` 检查图片后端是否可用，Codex 宿主检查当前内置 `$imagegen` 是否可用；说明设计产物固定写入第七节的设计目录，并把检查结果告诉用户。可用时第八节默认生成视觉方案；不可用时第八节按既定规则继续完整文本评审，第十节不提供示例图。逐张出图、图片检查、Board、反馈和批准仍在第八、九节的出图位置执行。待改代码。

---

六、Phase 2：Design Assessment

UI scope 成立后列出有序 review targets。每一项是一个 screen 或 section。

每项说明：

- screen 或 screen set 名称；
- 用户入口；
- primary action；
- 用户首先、其次和最后看到什么；
- navigation 和其他 screen 的关系；
- 相关 Plan 字段；
- 相关生产文件；
- 可复用 component、token 和 interaction pattern；
- 需要视觉方案表达的内容。

给整个 Plan 的 design completeness 打 0–10 分，并用当前需求的具体内容说明 10/10 是什么。

依次输出：

```text
Initial Design Rating
DESIGN.md Status
Existing Design Leverage
Review Targets
Focus Areas
```

使用一次 AskUserQuestion 确认 focus areas，默认推荐完整执行七项检查。等待用户回答后才能继续。

---

七、Phase 3：设计目录和文件

设计产物固定写入：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/
```

每个 screen 或 section 使用一个独立目录：

```text
<screen-name>-<YYYYMMDD>/
```

`<screen-name>` 使用能够识别当前 screen 或 section 的 kebab-case 名称，例如：

```text
homepage-variants-20260907/
settings-page-20260907/
onboarding-flow-20260907/
```

每个 target 在生成图片前创建目录：

```bash
_DESIGN_DIR="${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/designs/<screen-name>-$(date +%Y%m%d)"
mkdir -p "$_DESIGN_DIR"
printf 'DESIGN_DIR: %s\n' "$_DESIGN_DIR"
```

本节的目录和 A/B/C 文件清单对应 Plan Design Review 的单个 target。三个入口的数量、标签及已有图片复用规则统一见第二十五节；共享文件结构不把另外两个入口限制成同一种业务。

每个目录可包含：

```text
variant-A.png
variant-B.png
variant-C.png
design-board.html
feedback-pending.json
feedback.json
approved.json
```

文件职责：

| File | Writer | Reader | Purpose |
|---|---|---|---|
| `variant-A.png`–`variant-C.png` | Codex `$imagegen` through the current host path | current host and Comparison Board | three visual directions |
| `design-board.html` | `parax-design.ts compare` | browser and Board server | Large/Grid chooser for A/B/C |
| `feedback-pending.json` | Comparison Board | current Skill through `parax-design.ts feedback read` | regenerate request from the current Board |
| `feedback.json` | Comparison Board | current Skill through `parax-design.ts feedback read` | submitted preference and comments from the current Board |
| `approved.json` | `parax-design.ts approval write` after feedback confirmation | current Skill through `parax-design.ts approval read` | approved choice and confirmed feedback for this directory |

当前 Skill 把准确的 `$_DESIGN_DIR` 交给 `approval write` 和 `approval read`，消费严格回读的选择与确认反馈，把对应的准确图片路径和约束合入 Approved Mockups。

这些是用户状态产物，不写入源码目录、`docs/designs/`、正式 Plan 目录或系统临时目录。Skill 使用明确的设计目录和批准字段读取结果，不通过文件名猜测批准结果。

---

八、Phase 3：Visual Mockups

如果 Plan 有 UI 且 Codex `$imagegen` 可用，默认生成视觉方案，不另问是否生成。用户明确要求 text-only 时遵从。

Codex `$imagegen` 是唯一图片后端：

- Claude 宿主通过 `parax-design.ts imagegen` 调用 Codex `$imagegen`；
- Codex 宿主直接使用当前宿主内置的 `$imagegen`；
- 两种宿主都把最终图片写入当前 `$_DESIGN_DIR`；
- 图片生成沿用当前 Codex 认证边界。

每次只处理一个 review target。针对该 target，从以下内容构建设计 brief：

- 当前 `PLAN_SNAPSHOT` 中已经批准的范围和约束；
- `DESIGN.md`，如果存在；
- 仓库已有 component、token 和 interaction pattern；
- 用户已经确认的设计决定。

未确认 finding、延期事项和模型新增范围不能进入 brief。

每个 target 生成三个固定方向：

- A：完全按原始 brief 生成；
- B：在原始 brief 上使用更大胆的视觉风格、更强的对比度和更大的字体；
- C：在原始 brief 上使用更克制的视觉风格、更充足的留白和更柔和的颜色。

Claude 宿主对 A、B、C 分别执行：

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts imagegen \
  --brief "<complete direction brief>" \
  --output "$_DESIGN_DIR/variant-A.png" || exit $?
```

`parax-design.ts imagegen` 内部调用 Codex `$imagegen`。Codex 先使用内置图片工具生成一张图片，再把选定结果移动或复制到 `--output` 指定的路径；TypeScript 校验该路径中的实际图片后返回准确路径。

Codex 宿主使用同一份完整 brief 直接调用当前 `$imagegen`，再把选定结果移动或复制到准确的目标路径。完成一张并确认文件存在后才能生成下一张。

两种宿主都以本次图片生成调用的实际成功结果确认该方向已经生成，再校验该结果已经写入准确目标路径。目录中已有同名文件不能单独证明本次生成成功。A/B/C 全部完成后才进入三图检查和 Comparison Board 流程；生成失败仍按本合同既定失败行为处理。

同日同 screen 的目录是当前工作区。每张图片成功写入时就已经覆盖对应路径；例如 A 已写入而 B 失败，A 的新内容会保留，B/C 是否仍是旧文件要按实际结果说明。停止评审、用户取消或正式 Plan 尚未发布，都不会恢复已经覆盖的图片。旧 Plan 引用相同路径时也会读取新内容；仍存在的 `approved.json` 只说明其中记录的选择与反馈，不能证明旧图片内容仍然保留。Board daemon 保留的旧托管 HTML 内嵌旧图片，也不等于磁盘上的旧图片仍在。

固定输出：

```text
variant-A.png
variant-B.png
variant-C.png
```

三个方向生成后，当前宿主读取每张实际图片，对照原始 brief 固定检查：

1. 所有标题、标签和正文是否清楚可读，是否存在拼写错误；
2. brief 要求的元素是否全部出现，布局是否完整；
3. 画面是否连贯并且像真实可用的界面，而不是拼贴画或普通 AI 图片。

每张图片的检查结果使用固定字段：

```json
{"pass":true,"issues":""}
```

检查发现问题时：

```json
{"pass":false,"issues":"<concrete issue>"}
```

每张图片都运行检查。失败结果说明具体问题，并提供重新生成失败方案的选择。检查服务不可用时使用非阻塞结果：返回 `pass:true`，同时在 `issues` 中明确说明检查已经跳过；这个结果只允许流程继续，不代表图片质量已经得到证明。文件存在、生成命令成功或文件名正确都不能替代已经实际完成的图片检查。Board 正常时，图片 Read 只用于评审，方案选择通过 Comparison Board 完成；Board server 启动失败时按既定的聊天选择流程处理。

Codex `$imagegen` 不可用时说明实际原因，继续完整文本评审，并把本轮视觉结果记录为 unavailable。

---

九、Phase 3：Comparison Board 和 Feedback Loop

每个 review target 使用自己的 Comparison Board。本节 A/B/C 命令和 JSON 示例对应 Plan Design Review；公共 Board、feedback reader 和 approval writer 按第二十五节的实际方案列表工作，Design Consultation 使用三张，Design Shotgun 使用本次确认的一至八张。

生成并启动 Board：

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts compare \
  --images "$_DESIGN_DIR/variant-A.png,$_DESIGN_DIR/variant-B.png,$_DESIGN_DIR/variant-C.png" \
  --output "$_DESIGN_DIR/design-board.html" \
  --serve || exit $?
```

`compare --serve` 读取当前目录中的 `variant-A.png`、`variant-B.png` 和 `variant-C.png`，生成自包含的 `design-board.html`，启动或连接后台 Board server，发布当前 Board，自动打开浏览器，并返回 `/boards/<boardId>/` URL。Skill 通过 AskUserQuestion 再次显示这个 URL并等待用户提交。Board daemon 只在内存中维护 `serving|regenerating|done` 状态；同一个设计目录同时只能有一个 active Board。`boardId` 只用于当前 Board URL、feedback 来源和 reload，不进入正式 Plan。

每次 `compare --serve` 发布当前目录的新 Board。Daemon 先完整读取本次 HTML，并完成路径和容量等发布检查，再使新 Board 生效、使同一准确设计目录中的全部旧 Board 失效；旧 Board 是否已经完成提交不影响替换。新 Board 生效前的读取或校验失败不使旧 Board 失效。成功返回本次新 Board 的准确 `id`、`url` 和 `sourceDir`，不把旧 Board 信息作为本次发布成功的结果。替换只改变后台托管的网页，不删除或重写图片、HTML、反馈、批准记录或 Plan，也不关闭其他设计目录的 Board。

每个项目共用一个 Board daemon。连接信息写入：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/design.json
```

固定字段为 `pid`、`port`、`startedAt`、`version`、`serverPath` 和 `cmdlineMarker`。该文件只用于发现并核对本机后台进程，不保存 Board 业务内容。

连接信息文件不存在时按原有首次启动流程处理；现有文件无法读取或解析时，报告实际错误并停止本次操作，保留原文件和原服务，不把它当作文件不存在，不自动删除或覆盖，也不据此另行启动服务。

Daemon 最多保留 50 个 Board，优先清理已完成且最久未使用的 Board；发布后的未完成 Board 数不得超过 50，计算时先扣除同目录即将被替换的未完成 Board，再计入本次新 Board。同目录替换不重复占用名额，也不为替换淘汰其他目录的 Board。没有 active Board 且空闲达到 24 小时时自动退出；存在 active Board 时最多延长四次、每次一小时，达到 28 小时硬上限后退出。普通关闭在存在 active Board 时拒绝执行。运行时版本不一致且仍有 active Board 时，不杀死旧 daemon，返回实际错误并等待用户处理。

空闲计时从最近一次成功发布 Board、成功保存 Board 反馈或成功 reload 开始；尚未发生这些操作时从 daemon 启动开始。每次上述操作成功后重新计时，并把延期次数清零。页面 GET 和 progress 查询不重置空闲计时。24 小时与最多四次一小时延长属于同一段连续空闲时间，28 小时不是 daemon 从启动算起的总运行时长上限。

版本检查覆盖首次连接、等待其他进程启动、取得启动锁后的重新检查和新进程启动后的确认。每条路径在返回连接成功前都必须确认实际运行版本与本次调用要求的版本一致；版本不一致且仍有 active Board 时，统一返回实际错误并等待用户处理，保留原 daemon 和已有 Board，不返回连接成功。

收到 Board daemon 的响应后，如果其中未提供有效的 active Board 数量，必须报告实际错误并停止本次操作，保留原 daemon 和已有 Board。不得把缺失或无效的数量当作零，也不得把这类响应当作服务未响应而自动关闭或重启。

Board 默认以 Large 模式逐张显示本次完整方案列表，并允许切换到每行最多三列的 Grid；方案超过三张时换行，不截掉其余方案。每张图片的标题和控件沿用其 `variant-<LABEL>.png` 中的标签，不按数组位置重新编号。它固定支持：

- 从当前 Board 实际显示的方案中选择唯一的 preferred；
- 每个方案 1–5 星评分；
- 每个方案单独评论；
- More like this；
- overall feedback；
- Totally different；
- Match my design；
- 自由填写重新生成要求；
- Take my feedback and continue →。

最终提交按钮只有在用户选中当前 Board 中的一项后才可用；Plan Design Review 的可选项仍固定为 A/B/C。最终提交固定生成 `feedback.json`，其中 `preferred` 是已选择的原标签。重新生成控件写入 `feedback-pending.json`，继续使用各自的 regenerate action。

Daemon 成功保存反馈后才更新当前 Board 状态并返回 `received:true`：最终提交进入 `done`，重新生成进入 `regenerating`。网页收到该成功响应后才禁用输入并显示提交完成或重新生成画面。没有取得成功响应时不显示提交成功，显示本次输入的反馈，供用户复制到当前对话；随后仍按当前 Board reader 和直接回复规则处理。

当前有效 Board 处于 `done` 时，daemon 拒绝该 Board 随后发来的所有网页反馈，包括再次提交最终选择和要求重新生成。检查使用已有的 `done` 状态，放在请求体读取完成之后、实际写入之前，沿用现有同步处理顺序；请求即使更早到达，只要等待期间另一个请求已成功将该 Board 置为 `done`，也按此规则拒绝。返回 HTTP `409` 和现有错误对象 `{"error":"This Board has already received a final choice."}`，不返回 `received:true`，不删除或改写两个反馈文件，也不改变 Board 状态。网页通过已有错误展示路径说明这次反馈没有被接受，不显示提交成功或正在生成。

这条检查适用于共用该 daemon 的所有 Board，不只当前 Skill。提交最终选择之前的反馈和重新生成继续按原有规则处理；Board ID、URL、反馈字段、reader 的 submitted 优先顺序，以及已有 reload 行为保持不变。

重新生成画面每两秒查询当前 Board 的 `api/progress`。返回 `serving` 时停止查询并刷新同一网页；等待计数达到 150 次时停止查询并显示等待失败，连接失败时停止查询并显示连接中断。该查询只用于网页等待重新生成结果，不代替 Skill 的 AskUserQuestion 等待和 `feedback read`。

保留 `compare --serve` 返回的准确 `id` 和 `url`，分别作为当前 target 的 `BOARD_ID` 和 `BOARD_URL`。同一 Board 的重新生成和 reload 继续使用这两个返回值，不执行新 Board 发布替换；处理另一个 target 或发布另一个 Board 时，使用对应命令返回的值。

已失效 Board 的页面请求返回过期结果，反馈和 reload 请求返回明确错误，不得写入 `feedback.json`、`feedback-pending.json` 或更新托管 HTML。请求即使已经进入后台、正在排队或读取请求体，也必须在等待结束、实际写入或更新 HTML 前重新核对该 Board 仍由 daemon 托管；有效性检查到对应写入或更新完成之间，不能插入使该 Board 失效的发布替换。旧请求被拒绝时不删除或改写任何反馈文件。当前有效 Board 的反馈继续使用原有业务字段，并在写入前执行上面的 `done` 检查；reload 继续使用原有业务字段与处理顺序。

Board 正常时，AskUserQuestion 只负责等待，不在对话中重复询问选哪张。Comparison Board 是方案选择器。

用户响应后调用只读 TypeScript reader：

```bash
BOARD_ID="<exact id returned by compare --serve>"
DESIGN_FEEDBACK=$(bun ${PARAX_ROOT}/bin/parax-design.ts feedback read \
  "$_DESIGN_DIR" "$BOARD_ID") || exit $?
printf '%s\n' "$DESIGN_FEEDBACK"
```

`feedback read <design-dir> <board-id>` 只读取准确设计目录中的两个固定反馈文件。先检查 `feedback.json`，只有其 `boardId` 等于当前 `BOARD_ID` 时才返回；不存在或属于其他 Board 时，再检查 `feedback-pending.json`，同样只返回当前 Board 的反馈。reader 严格解析所采用反馈的固定结构，原样返回该 JSON 对象，不改变字段、不删除或重写文件；两个文件都没有当前 Board 的反馈时返回 JSON `null`。读取或解析失败时报告实际错误并停止，不能把错误当作没有反馈。

Skill 只消费 reader 返回的当前反馈，不自行读取两个文件后判断来源。返回 `regenerated:false` 时进入最终反馈确认，返回 `regenerated:true` 时进入重新生成；返回 `null` 时使用用户在 AskUserQuestion 中直接输入的反馈，没有明确选择或重新生成要求时继续等待用户操作。

`feedback.json` 由 Comparison Board 写入，固定字段为：

```json
{
  "preferred": "A",
  "ratings": {"A":4,"B":3,"C":2},
  "comments": {"A":"Love the spacing"},
  "overall": "Go with A, bigger CTA",
  "regenerated": false,
  "boardId": "b-<timestamp>-<suffix>",
  "publishedAt": "<ISO 8601 timestamp>"
}
```

Board 提交的业务字段是 `preferred`、`ratings`、`comments`、`overall` 和 `regenerated`。`preferred` 是当前方案列表中已经选择的一项；`ratings` 恰好包含该列表所有原标签，每项为 0–5 整数，0 表示尚未评分；`comments` 只保存这些标签中的非空评论；`overall` 接受非空文本或 `null`；submitted feedback 的 `regenerated` 固定为 `false`。Plan Design Review 和 Design Consultation 的 ratings 键固定为 A/B/C；Design Shotgun 的键来自本次实际列表。Daemon 在写盘时附加 `boardId` 和 `publishedAt`，用于说明反馈来自哪个已发布 Board；这两个字段只用于当前 Board 的反馈归属判定。

`feedback-pending.json` 始终保存 `preferred`、`ratings`、`comments`、`overall`、`regenerated` 和 `regenerateAction`。用户已经选择方案时，`preferred` 为当前列表中的原标签；尚未选择方案时固定为 `null`，仍可通过 `regenerateAction` 提出重新生成要求。ratings、comments 和 overall 使用与 submitted feedback 相同的规则，`regenerated` 固定为 `true`。reader 接受 `preferred:null` 的 pending feedback 并返回完整对象，不把它当作没有当前反馈。未选择方案的重新生成反馈示例：

```json
{
  "preferred": null,
  "ratings": {"A":4,"B":3,"C":2},
  "comments": {"A":"Keep this hierarchy"},
  "overall": "Try a quieter header",
  "regenerated": true,
  "regenerateAction": "different",
  "boardId": "b-<timestamp>-<suffix>",
  "publishedAt": "<ISO 8601 timestamp>"
}
```

`regenerateAction` 接受：

```text
different
match
more_like_<variant>
custom
<user-provided custom feedback>
```

Daemon 在写盘时附加 `boardId` 和 `publishedAt`。`more_like_<variant>` 中的 variant 必须是当前列表中的原标签；自由文字不能代替一个无效的 `more_like_` 标签。

公共 TypeScript 解析接受 A–H 中一至八个不同的 ratings 键，并校验 preferred、comments 和 `more_like_` 引用都属于这些键；pending 的 preferred 另允许 `null`。Board 按交给 `compare` 的准确图片列表生成控件和反馈。当前 Skill 收到 `feedback read` 的严格结果后，再核对 ratings 键集合与本轮保留的 Board 方案列表完全相同，才消费偏好、评论或重做要求；不一致时说明实际差异并停止，不重新编号或用目录里的其他图片补齐。reader 的公开参数仍只有设计目录和 Board ID，当前列表保留在调用上下文中。

reader 返回当前 Board 的 pending feedback 时：

1. 消费返回的重新生成要求，并删除当前目录中已经消费的 `feedback-pending.json`；
2. 把该要求和原始 brief 合并成下一轮 brief；
3. Claude 宿主通过 `parax-design.ts imagegen`，Codex 宿主通过当前 `$imagegen`，在同一设计目录中按保留的实际方案列表重新生成；每个标签继续写入原 `variant-<LABEL>.png`，Plan Design Review 和 Design Consultation 仍生成完整 A/B/C，Design Shotgun 只按第二十五节处理经确认的失败方案移除；
4. 逐张读取并完成图片检查；
5. 通过 `parax-design.ts compare --images "..." --output "$_DESIGN_DIR/design-board.html"` 重新生成同一目录中的 `design-board.html`；
6. 调用下面的 `board reload` 命令，向当前 `<BOARD_URL>api/reload` 发送 `{"html":"$_DESIGN_DIR/design-board.html"}`。Daemon 完成路径校验和新 HTML 的完整读取后才替换托管 HTML 和状态；替换前失败时保留原 HTML 和状态，返回实际错误；
7. 命令取得 reload 成功响应后，由 TypeScript 复用现有打开浏览器的实现，打开传入的同一个 `BOARD_URL`。Skill 说明新方案已可通过该地址查看，再通过 AskUserQuestion 等待反馈；服务端报错或客户端未收到响应时不执行打开动作，仍按实际失败或结果未确认停止；
8. 重复直到收到 submitted feedback 或用户停止。

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts board reload \
  "$_DESIGN_DIR" "$BOARD_ID" --open "$BOARD_URL" || exit $?
```

`board reload <design-dir> <board-id>` 默认只更新当前 Board，不打开浏览器；本 Skill 显式传入可选的 `--open <board-url>`，其值是 `compare --serve` 已返回并保留的准确 `BOARD_URL`。该调用使用同一地址完成 reload 和成功后的打开动作，沿用当前 Board 的目录、ID 和有效性检查；HTTP 输入与成功响应仍为原有结构。其他调用不传该参数时行为不变。

取得成功响应后，stdout 仍只输出 `{"reloaded":true}`；打开浏览器的实际调用结果在 stderr 报告。浏览器启动失败时，报告实际错误并给出准确 URL，reload 仍按已确认成功返回，用户可手动打开该地址；不因此重新生成图片、重复 reload 或发布另一个 Board。浏览器可能新开标签页，不承诺原标签已经刷新，也不把启动浏览器成功当成用户已经看到新图。reload 报错或响应未确认时，仍使用非零退出码，不自动重试。

Board server 启动失败时，向用户展示实际图片并通过 AskUserQuestion 收集选择和反馈。Board 返回的最终反馈、没有当前反馈文件时用户直接回复的明确选择，以及 server 启动失败后的聊天选择，都进入同一个反馈确认与批准流程。使用直接回复时不要求存在 feedback 文件，也不伪造结构化反馈。

收到任一路径的最终反馈后显示：

```text
Preferred
Ratings
Comments
Direction
```

使用 AskUserQuestion 确认理解。确认的选择必须属于本次已展示并检查的实际方案列表；新生成图片须有本次成功结果，明确复用已有图片则须完成第二十五节的复用确认。三条反馈路径都在调用 writer 前核对所选原标签、准确图片路径及该确认，不因同名旧 PNG 存在而通过。确认后，模型提供只包含固定业务字段的 closed JSON；下例为 Plan Design Review：

```json
{
  "approved_variant":"<A|B|C>",
  "feedback":"<CONFIRMED_FEEDBACK>",
  "screen":"<SCREEN>"
}
```

把完整 JSON 通过 Write 工具写入 ParaX 临时目录中的受管 `DESIGN_APPROVAL_INPUT`，再把准确文件路径交给 TypeScript writer：

```bash
DESIGN_APPROVAL_INPUT="<exact managed approval input path>"
bun ${PARAX_ROOT}/bin/parax-design.ts approval write \
  "$_DESIGN_DIR" "$DESIGN_APPROVAL_INPUT" || exit $?
DESIGN_APPROVAL=$(bun ${PARAX_ROOT}/bin/parax-design.ts approval read "$_DESIGN_DIR") || exit $?
printf '%s\n' "$DESIGN_APPROVAL"
rm -f -- "$DESIGN_APPROVAL_INPUT"
```

公共 `approval write` 只接受 `approved_variant`、`feedback` 和 `screen`，拒绝未知字段、空反馈、空 screen 和 A–H 之外的选择；当前入口及本轮列表的限制由上述调用前核对负责，扩大公共合法标签不扩大 Plan Design Review 或 Design Consultation 的三张规则。TypeScript 严格读取受管输入文件，从当前仓库派生 `branch`（不在任何分支上时写 `HEAD`，与 /plan 合同第十一节相同，gstack `bin/gstack-slug:274-276`；当前 `bin/parax-design.ts:499–505` 把空分支交给 `lib/design-artifact.ts:976` 后报错，待改代码），使用当前 ISO 时间生成 `date`，校验所选 `variant-<LABEL>.png` 位于准确设计目录且为有效 PNG，原子写入 `$_DESIGN_DIR/approved.json`，再严格回读并逐字段核对。`approval read` 使用相同的 A–H 标签和五字段结构，验证所选实际图片；现有文件格式错误时停止，不能把错误解释为没有批准记录。调用方核对严格结果与刚确认的标签、screen 和 feedback 一致后，才进行依赖本次批准的后续写入。

最终 `approved.json` 的五字段结构固定如下。A/B/C 是本 Skill 的值域示例；Design Shotgun 可保存本次确认的 A–H 原标签：

```json
{
  "approved_variant":"<A|B|C>",
  "feedback":"<CONFIRMED_FEEDBACK>",
  "date":"<ISO_8601_TIMESTAMP>",
  "screen":"<SCREEN>",
  "branch":"<CURRENT_BRANCH>"
}
```

固定路径：

```text
$_DESIGN_DIR/approved.json
```

### Design Outside Voices

全部 review targets 完成视觉选择，或本轮已按明确 text-only／图片后端不可用结束视觉步骤后、进入七项检查前，Claude 宿主使用一次 AskUserQuestion 询问是否运行 Codex 和 Claude subagent 两份独立检查。用户拒绝时直接进入 Phase 4。

用户同意后用 `command -v codex` 检查 Codex 是否可用。可用时同时运行以下两份检查；Codex 不可用（包括没有安装）时只运行第 2 份，按单份结果处理，与 gstack “Codex 出错时只用 Claude subagent 的结果”相同（`scripts/resolvers/design.ts:715`）：

1. Codex 读取完整 Plan，按 Hard Rejections、Seven Litmus Checks 和 Page Type Rules 给出问题、影响和具体修正；
2. 独立 Claude subagent 只读取完整 Plan，不读取主评审结论，检查 information hierarchy、interaction states、user journey、design specificity 和 unresolved decisions。

这次可选 Codex 检查以当前仓库根目录为工作目录，使用 read-only sandbox、`model_reasoning_effort="high"`、联网搜索参数 `-c 'web_search="cached"'`（gstack `scripts/resolvers/design.ts:700`、`scripts/resolvers/constants.ts:65`）和五分钟超时（`300000ms`）。命令结束后读取实际 stderr，再删除该 stderr 临时文件。认证失败、timeout 和空响应分别说明实际原因，均不阻断主七项检查。模型选择、provider 和认证继续沿用共享调用边界。

同时派发后等待两边都进入成功、失败、timeout 或空响应中的一个终态。两份实际输出分别放在固定标题下展示：Codex 的在 `CODEX SAYS (design critique):` 下，Claude subagent 的在 `CLAUDE SUBAGENT (design completeness):` 下（gstack `scripts/resolvers/design.ts:718-719`）。两边都返回可用结果时进行综合，使用固定表格：

```text
DESIGN OUTSIDE VOICES — LITMUS SCORECARD

Check                                      Claude  Codex  Consensus
Application or screen purpose unmistakable         —      —       —
One strong visual anchor                      —      —       —
Scannable by headlines only                   —      —       —
Each section has one job                      —      —       —
Cards actually necessary                      —      —       —
Motion improves hierarchy                     —      —       —
Works without decorative shadows              —      —       —
Hard rejections triggered                      —      —       —
```

表格按两份实际输出填写。`CONFIRMED` 表示两边判断一致，`DISAGREE` 表示两边判断不同，`NOT SPEC'D` 表示信息不足以判断；不能把未回答的检查填成通过。

综合结果按以下方式进入七项检查：

- 两边一致的问题直接带入对应 pass；
- 两边不同的判断在对应 pass 中同时列出；
- Hard Rejection 放在 Pass 1 最前面；
- 两份独立检查不能替代七项检查，也不能直接修改 Plan。

两份独立检查的主评审继续规则：

- 两边结果都可用时，`source` 为 `codex+subagent`，完成共识综合；
- 只有 Codex 结果可用时，`source` 为 `codex-only`，按单模型结果进入对应 pass；
- 只有 Claude subagent 结果可用时，`source` 为 `subagent-only`，结果标 `[single-model]`（gstack `scripts/resolvers/design.ts:715`），按单模型结果进入对应 pass；
- 两边结果都不可用时，`source` 为 `unavailable`，说明实际失败并继续主评审。

Codex 宿主省略该步骤。用户拒绝两份可选检查或 Codex 宿主省略该步骤时，不写 `design-outside-voices` 记录。Claude 宿主的用户接受两份可选检查后，无论最终取得两份、一份或零份结果，都向当前分支的同一个 Review Log 追加一条 `design-outside-voices` JSONL 记录。该记录是该 Review Log 中的一行。

`status` 使用固定值，只记录实际取得的检查结果是否提出设计问题：

- 任一可用结果提出一个或多个设计问题时，`status` 为 `issues_found`；
- 其余情况为 `clean`。

`source` 使用 `codex+subagent`、`codex-only`、`subagent-only` 或 `unavailable` 记录实际取得的结果。

固定记录：

```json
{
  "type":"design-outside-voices",
  "ts":"<ISO 8601 timestamp>",
  "status":"clean|issues_found",
  "source":"codex+subagent|codex-only|subagent-only|unavailable",
  "plan":"<Plan basename>",
  "commit":"<short commit>"
}
```

业务字段通过 closed stdin 写入，`type`、`ts`、`plan` 和 `commit` 由 TypeScript 根据当前正式 Plan 和仓库派生；`commit` 使用共享 Review Log 的当前短提交格式：

```bash
DESIGN_OUTSIDE_VOICES_INPUT='{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}'
printf '%s' "$DESIGN_OUTSIDE_VOICES_INPUT" |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-design-outside-voices "$PLAN_FILE" || exit $?
```

该记录与 `plan-design-review`、`plan-review` 和其他评审记录共用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch>-reviews.jsonl`。它只保留本轮额外检查的来源和结果，作为可回读的普通审计记录；Dashboard、Review Report 与完成状态使用正式评审记录。额外检查发现的问题已经进入对应的七项检查，由最终 `plan-design-review` 记录反映整个评审结果。

完成两份可选检查后才进入 Phase 4。

---

十、Phase 4：0–10 Rating Method

七项检查开始前，在 Review Section 开头的反捷径条款之后、Pass 1 之前展开共享 `PRIOR_LEARNINGS`，位置与 gstack 相同（`plan-design-review/sections/review-sections.md.tmpl:7`），结果用于七项检查。它通过 `parax-learning.ts search --limit 10` 读取有效置信度最高的记录。需要收窄时使用实际内容关键词；逐条核对与当前任务和仓库的关系，应用后说明具体影响的文件或 Plan 字段。读取非零退出时报告实际 Ledger 错误并停止。

Cross-project 读取沿用共享选择：interactive 会话通过 `config is-set cross_project_learnings` 确认是否已经问过；未问过时询问一次并保存决定，已设置时读取现有值。只有启用时才向 search 传入 `--cross-project`；spawned 和 headless 会话跳过这项交互。

Pass 1–6 每项都执行：

1. 给当前 Plan 的该项设计完整度打 0–10 分；
2. 用当前需求说明为什么是这个分数；
3. 说明这项达到 10/10 需要什么；
4. 对每个 finding 分别询问用户；需要提出 TODO 时，按第十七节当场完成该项 TODO 决定；
5. 把接受的决定写入同一个 `PLAN_TEMP`；
6. 严格回读完整 Plan；
7. 重新评分；
8. 重复直到达到 10，或用户明确接受当前结果并继续。

Pass 7 不打分：逐项列出未决定的设计问题，每项按第十二节单独询问并写入 Plan，最后记录已解决和延期的数量（gstack `plan-design-review/sections/review-sections.md.tmpl:61-71、127`）。

所有七项都必须执行。零 finding 的检查必须列出实际检查的 screen、state、生产文件和 Plan 字段，再说明没有发现问题。

重新运行 `/parax:plan-design-review` 时，先重新评分 Pass 1–6。本轮评分达到 8 分及以上的项目执行快速检查，确认原有结论仍符合当前 Plan、仓库和视觉证据；低于 8 分的项目和不打分的 Pass 7 执行完整检查。快速检查仍然是一项正式检查，必须给出本轮证据和分数；发现新问题时恢复完整 finding 流程。

Pass 1–6 中某一项低于 7/10 且第五节检查到图片后端可用时，使用一次 AskUserQuestion 询问是否生成一个“达到 10/10”的视觉示例（gstack `plan-design-review/SKILL.md.tmpl:281-294`）。用户同意后，Claude 宿主执行：

```bash
bun ${PARAX_ROOT}/bin/parax-design.ts imagegen \
  --brief "<description of what 10/10 looks like for this dimension>" \
  --output "${TMPDIR:-/tmp}/parax-ideal-<dimension>.png" || exit $?
```

Codex 宿主使用同一 brief 和输出路径调用当前 `$imagegen`。`<dimension>` 使用当前检查名称的 kebab-case。当前宿主通过 Read 向用户展示实际图片。这张图片只说明该检查达到 10/10 时的视觉结果，属于临时文件，不写入 `designs/`、Approved Mockups 或 `approved.json`。用户接受其中的设计方向时，把确认的要求写入 Plan；正式图片仍通过 A/B/C、Comparison Board 和批准流程产生。

---

十一、Phase 4：Seven Technical Design Review Passes

### Pass 1: Information Architecture

检查：

- 每个 screen 的页面目的；
- 用户首先、其次和最后看到什么；
- primary action 和 supporting context；
- navigation 位置和 screen 关系；
- 可以删除的界面元素。

写入信息层级和 ASCII screen/navigation diagram。如果首屏只能保留三项，Plan 必须指出这三项及理由。

### Pass 2: Interaction State Coverage

为每项用户可见功能定义 loading、empty、error、success 和 partial：

```text
FEATURE | LOADING | EMPTY | ERROR | SUCCESS | PARTIAL
--------|---------|-------|-------|---------|--------
...     | ...     | ...   | ...   | ...     | ...
```

每个状态描述用户看到什么。Empty state 提供上下文和主要动作；错误说明发生了什么以及如何恢复。

### Pass 3: User Journey and Emotional Arc

检查 Plan 是否说明用户完成主要流程时的体验变化，并写出用户旅程：

```text
STEP | USER DOES | USER FEELS | PLAN SPECIFIES?
-----|-----------|------------|----------------
...  | ...       | ...        | ...
```

同时检查最初五秒、最初五分钟和长期重复使用当前功能时的体验，确认 Plan 是否给出了支持这些体验的具体设计。

### Pass 4: AI Slop Risk

先把 screen 分类为 marketing/landing、app UI 或 hybrid，再检查 Plan 是否给出了具体、有意图的界面设计，而不是通用模板。

拒绝不能服务当前需求的通用套模板：

- decorative card grid；
- centered-everything layout；
- 没有具体约束的 `clean modern`；
- 没有层级作用的装饰 gradient；
- 重复 section rhythm；
- 没有清晰动作的 hero；
- 只作为布局容器的 card。

Plan 必须具体说明 typography、color、spacing、layout、content hierarchy 和 motion。表单字段有值时 label 仍可见，body text 至少 16px，正文满足 WCAG AA 对比度。

如果生成了 mockups，读取每张实际图片并按这些规则评估。发现问题时提供具体修改方向并询问是否重新生成。

### Pass 5: Design System Alignment

`DESIGN.md` 存在时，把 proposed token 和 component 映射到现有设计系统。不存在时，使用仓库现有模式并把当前 Plan 的局部约束写清楚。

写复用表，列出已有 component、token、interaction pattern 和文件。新增元素必须说明现有实现为什么不能满足需求。

### Pass 6: Responsive and Accessibility

分别说明 mobile 和 tablet 布局中的元素如何移动、收起、改变优先级或滚动，不能只写“在移动端堆叠”。

同时说明：

- keyboard navigation；
- screen-reader behavior；
- ARIA landmarks；
- color contrast；
- 至少 44px touch target。

### Pass 7: Unresolved Design Decisions

Pass 7 不打 0–10 分。列出所有可能让两个实现者构建出明显不同用户体验的歧义，并写出固定表格（gstack `plan-design-review/sections/review-sections.md.tmpl:61-71`）：

```text
DECISION NEEDED | IF DEFERRED, WHAT HAPPENS
----------------|--------------------------
...             | ...
```

每项说明：

- 需要决定什么；
- 延期后用户会看到什么；
- 推荐方案；
- 可行备选。

已生成并批准的图片作为提出这些决定的证据，例如图片显示了侧边导航而 Plan 没有说明它在手机上的行为。Approved Mockups 不能替代 Plan 中缺失的交互或响应式行为。每项决定使用一次 AskUserQuestion，决定后立即写入 Plan。

---

十二、finding 和用户决定

一个 finding 对应一次 AskUserQuestion。所有问题使用当前共享 AskUserQuestion 格式；本 Skill 按发现顺序为 finding 编号，并在问题内使用 A、B、C 选项。

每个 finding 显示：

- 具体 Plan 字段或生产文件证据；
- 用户会看到、失去、等待或无法恢复的结果；
- 推荐修正及原因，并点名它对应的 Design Principle；
- 每个选项现在完成规格说明所需的成本；
- 每个选项延期后留下的风险；
- 两到三个可行选项。

一次 AskUserQuestion 只处理一个 finding。即使修正方式明显，也必须先取得用户对该 finding 的决定，再把接受的改动写入 Plan。用户回答前停在当前 finding；评分、图片检查和模型判断只提供证据。

用户决定后：

- **Apply to this Plan**：先读取最新 `PLAN_SNAPSHOT`，把本次决定合入受影响固定章节的完整正文；仍有效的既有内容原样保留，只有被本次决定改变的内容才修改。把只包含实际变化字段的 closed JSON 交给 `update-base "$PLAN_TEMP"`，成功后立即执行 `read-revision "$PLAN_TEMP"` 并替换 `PLAN_SNAPSHOT`；
- **Defer**：实施前仍必须决定的内容进入 Open Questions；当前 Plan 之外的工作进入 TODO 提案，在当前 finding 的处理过程中按第十七节单独询问并取得 TODO 决定，再继续当前检查；
- **Keep current behavior**：保留当前 Plan，把用户接受的结果和理由写入对应 Plan 字段。

Board wait 和 feedback-summary confirmation 是流程门禁，不计入 design finding 或 `decisions_made`。

---

十三、Phase 4：Post-pass Mockup Update

七项检查及其中各项 TODO 决定完成后，比较最终 Plan 决定和已批准图片。纳入本次 Plan 的要求已经在对应检查中处理，再执行这唯一一次 post-pass。以下变化需要更新视觉方案：

- information architecture 或 navigation 改变；
- 新增或删除 loading、empty、error、success、partial 状态；
- primary action、form、layout 或 content priority 改变；
- typography、color、spacing 或 motion 改变；
- mobile、tablet、desktop 或 wide 行为改变；
- accessibility 决定改变图片表达的控件或交互。

没有重要变化时，确认当前批准图片仍然适用。本轮为明确 text-only 或图片后端 unavailable 时，这一步只核对已有图片记录与最终文字约束：有仍保留的图片则按用户确认更新 Notes，没有图片则说明没有可更新的 mockup；保持本轮文本出口，不重新进入图片生成。以下重新生成选择适用于本轮仍执行视觉方案的路径。

存在重要变化时，使用一次 AskUserQuestion 询问是否重新生成：

- **Regenerate**：Claude 宿主通过 `parax-design.ts imagegen`，Codex 宿主通过当前 `$imagegen`，在相同 screen 目录中生成更新方案，重新完成图片检查、Board feedback 和批准；
- **Keep current mockups**：保留当前批准图片和方向，把用户已经确认、但图片没有表达的最终约束合入 Plan 中该记录的 Notes；仍有效的既有约束保留。只更新文字说明，不重新生成图片，也不重复批准当前图片。

这是一次更新，不再嵌套新的 post-pass 循环。

---

十四、正式 Plan 输出

评审结果写入当前正式 Plan。

Required Outputs：

- `Not in scope`；
- `What already exists`；
- information hierarchy 和 navigation diagram；
- interaction-state table；
- user journey and emotional arc；
- design-system reuse；
- responsive 和 accessibility requirements；
- resolved 和 unresolved design decisions；
- Approved Mockups，如果存在；
- 独立阶段任务清单；
- Review Report。

`Not in scope` 列出本轮经用户确认不纳入当前 Plan 的设计事项，每项说明一句理由。仍须在实施前决定的事项保留在 Open Questions，不因暂时未解决就改写成范围之外；既有 `nonGoals` 中仍然有效的内容保持不变。`What already exists` 指明可复用的 `DESIGN.md`、UI pattern 和 component，并说明当前 Plan 如何使用它们。

ParaX 正式 Plan 使用已有字段承载这些内容：

| Review output | Plan location |
|---|---|
| Not in scope | `nonGoals` |
| What already exists | `approachesConsidered` and `recommendedApproach` |
| Information Architecture | `recommendedApproach` |
| Interaction State Coverage | `recommendedApproach` |
| User Journey and Emotional Arc | `recommendedApproach` |
| Design System Alignment | `recommendedApproach` |
| Responsive and Accessibility | `recommendedApproach` and `constraints` |
| Accepted residual risk | `risksAndDrawbacks` |
| Unresolved Design Decisions | `openQuestions` |
| Measurable design acceptance | `successCriteria` |
| Approved images | `## Approved Mockups` |
| Build work | `## Implementation Tasks` and standalone `tasks-plan-design-review-*.jsonl` |

每个 `Apply to this Plan` 决定都使用只包含本次实际变化字段的 closed JSON。每个字段的值是该固定章节合入本次决定后的完整正文：

```bash
PLAN_BASE_UPDATE='<exact closed JSON object>'
printf '%s' "$PLAN_BASE_UPDATE" |
  bun ${PARAX_ROOT}/bin/parax-plan.ts update-base "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Writer 只接受当前 Plan base fields，至少包含一个实际变化的非空字段。没有提供的章节保持不变；提供的章节必须保留仍然有效的既有内容，只修改用户本次确认改变的内容。每次写入后完整严格回读。

---

十五、Approved Mockups

本轮有用户批准的视觉方案时，正式 Plan 使用一个固定章节：

```markdown
## Approved Mockups

| Screen/Section | Mockup Path | Direction | Notes |
|----------------|-------------|-----------|-------|
| <screen> | <absolute-design-directory>/<approved-image>.png | <direction> | <constraints> |
```

固定规则：

- 每个 screen 或 section 最多一行；
- `Mockup Path` 保存图片生成成功结果对应的实际绝对路径。新增或替换图片时，当前 Skill 用严格读回的 `approved_variant` 和准确 `$_DESIGN_DIR` 确认所选 `variant-<LABEL>.png`；本 Skill 新生成的标签仍为 A/B/C，Design Shotgun 的可选写回使用其实际批准标签。保留已有图片时沿用原路径。两种宿主均使用实际路径，不保存 `~`、`$HOME` 或 `${PARAX_STATE_ROOT}` 文字；
- `Direction` 是批准方向的一句话说明；
- `Notes` 保存七项检查和 post-pass 更新带来的实施约束；
- 图片必须经过用户选择和最终反馈确认。正常时通过 Comparison Board 选择；reader 返回 `null` 时可以使用用户直接回复的明确选择；Board server 启动失败时，通过展示实际图片和 AskUserQuestion 选择。所有允许的反馈路径都使用同一份固定业务输入调用 `approval write`，批准成功并严格回读后才能写入 Approved Mockups；
- 没有新批准图片时不创建新的 Approved Mockups 章节；
- 已有 Approved Mockups 只按用户确认的结果替换批准图片、更新 Notes 或移除记录；保留图片时保持原图片路径和方向。

模型先读取最新 `PLAN_SNAPSHOT.approvedMockups`，再按 `screen` 合入本轮用户确认的结果。没有涉及的 screen 保留原记录；同一 screen 有新批准图片时，用新批准结果替换原记录；用户保留当前图片时，保持该记录的 `screen`、`path` 和 `direction`，只把本轮确认的实施约束合入 `notes`，保留仍有效的既有约束。Notes 更新沿用当前图片的已有批准结果，不重复调用 `approval write`。只有用户明确确认移除时才从最终列表删除。closed JSON 中的 `mockups` 是写入后应当存在的完整最终列表：

```json
{
  "mockups":[
    {
      "screen":"...",
      "path":"<exact-approved-image-path>",
      "direction":"...",
      "notes":"..."
    }
  ]
}
```

写入受管 `APPROVED_MOCKUPS_INPUT` 后执行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-mockups \
  "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

TypeScript 严格解析 JSON，根据完整最终列表生成 heading、四列表格、字段转义和固定位置，并替换 `PLAN_TEMP` 中唯一的 Approved Mockups 章节。Plan 的其他章节保持不变。写入成功并严格回读后删除输入文件。

`read-revision` 和 `read-published` 的完整返回对象包含以下 `approvedMockups` 字段；下例只展示该字段：

```json
{
  "approvedMockups":[
    {
      "screen":"...",
      "path":"...",
      "direction":"...",
      "notes":"..."
    }
  ]
}
```

Approved Mockups 的正式身份是当前 `PLAN_FILE` 中的准确图片路径和文字约束。

---

十六、阶段任务

每个可实施 finding 转成一条独立阶段任务：

```markdown
## Implementation Tasks

- [ ] **T1 (P1)** — <component> — <imperative title>
  - Surfaced by: plan-design-review — <specific finding>
  - Human effort: ~2h
  - Claude Code effort: ~15min
  - Files: <path>, <path>
  - Verify: <command or manual check>
```

这个 Markdown 清单由共享 TypeScript writer 写入 Plan 的 `## Implementation Tasks` 节点，再显示给用户。Standalone `/plan-design-review` 在正式 Plan 发布前完整替换暂存 Plan 中的任务节点，不追加任务或合并其他阶段的任务；正式 Plan 发布并严格回读成功后，再从该节点发布独立阶段任务文件。

任务优先级沿用上游含义：P1 是发布前必须解决的实施工作，P2 应在同一分支完成，P3 是后续 TODO。这里标记实施工作的优先级，不改变设计评审本身不阻塞 Ship 的规则。finding 没有产生可实施工作时不编造任务，零任务仍按下文发布阶段完成记录。

模型使用 closed JSON 提供任务：

```json
{
  "tasks":[
    {
      "checked":false,
      "priority":"P1",
      "component":"...",
      "title":"...",
      "surfacedBy":"plan-design-review — <finding>",
      "effortHuman":"~2h",
      "effortCc":"~15min",
      "files":["..."],
      "verify":"..."
    }
  ],
  "placeholder":null
}
```

每条任务分别提供 `effortHuman` 和 `effortCc`，两者均沿用共享 `ImplementationEffort` 格式：`~<positive integer><min|h|d|w>`，例如 `~30min`、`~2h`、`~1d`、`~1w`。两项都必须提供；输入和 Plan 写入复用 `isImplementationEffort` 校验，Plan 严格回读使用同一固定格式，正式 JSONL 回读也复用该校验。正式 Plan 中的 `Human effort`、`Claude Code effort` 和 JSONL 中的 `effort_human`、`effort_cc` 使用这两项原值，不在发布时重新估算。

零任务使用：

```json
{"tasks":[],"placeholder":"No new tasks from plan-design-review."}
```

把 closed JSON 写入 ParaX 临时目录中的 `IMPLEMENTATION_TASKS_INPUT`，再通过共享 writer 暂存任务并严格回读：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-tasks \
  "$PLAN_TEMP" "$IMPLEMENTATION_TASKS_INPUT" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

确认完整快照中的任务和两项工作量与语义输入一致，再发布正式 Plan 并通过 `read-published` 严格回读。之后从正式 Plan 的任务节点发布本阶段任务：

```bash
bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts publish \
  'plan-design-review' "$PLAN_FILE" "$PLAN_FILE" || exit $?
```

成功输出 `PHASE_TASKS_PUBLISHED=<exact-path>`。保留该准确路径，再使用共享 reader 取得完整任务产物：

```bash
PHASE_TASKS_FILE="<exact path returned by PHASE_TASKS_PUBLISHED>"
PHASE_TASKS_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-phase-tasks.ts read "$PHASE_TASKS_FILE") || exit $?
printf '%s\n' "$PHASE_TASKS_SNAPSHOT"
rm -f -- "$IMPLEMENTATION_TASKS_INPUT"
```

`read` 返回 `path`、`metadata` 和 `tasks`。本 Skill 核对返回的 phase、Plan basename、commit、任务数量和任务内容，使用这份严格结果显示任务和准确路径。

TypeScript publisher 严格读取正式 Plan 的 Implementation Tasks 节点，绑定准确的 Plan basename 与 commit，生成 JSONL，完成原子发布和严格回读。零任务运行发布一条 `task_count:0` 的 `phase-complete` 记录。相同 phase、Plan、完整 commit 和全部任务内容的原样重试复用已有产物并返回原路径；多个相同发布结果按共享 publisher 的实际错误停止。

阶段任务路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/tasks-plan-design-review-<YYYYMMDD>-<HHMMSS>.jsonl
```

记录沿用共享固定结构：

```json
{"kind":"phase-complete","phase":"plan-design-review","plan":"<Plan basename>","commit":"<full commit>","task_count":1}
{"kind":"task","priority":"P1","component":"...","files":["..."],"effort_human":"~2h","effort_cc":"~15min","title":"...","source_finding":"...","verify":"..."}
```

阶段任务文件是本次 standalone review 的独立结果。当前 Skill 向用户显示严格回读的任务清单和准确任务文件路径。

阶段任务只记录应用实施工作。图片生成、Board、反馈、Review Log 和 Report 不是应用实施任务。

---

十七、TODO

在处理 finding 时，每个拟延期到当前 Plan 之外的设计工作当场使用一次独立 AskUserQuestion，取得该项 TODO 决定后再继续当前检查。保留 finding 问题和 TODO 问题各自的用户决定，不合并问题，也不在七项检查或 post-pass 结束后再次提出已经回答的 TODO 选择。实施前仍必须决定而进入 Open Questions 的内容，继续按第十二节处理。

每项说明：

```text
What
Why
Pros
Cons
Context
Effort
Priority
Depends on / blocked by
```

选项：

```text
Add to TODOS.md
Skip
Build in the current Plan
```

`Build in the current Plan` 表示在当前 finding 的处理过程中，把接受的设计决定写入同一个 `PLAN_TEMP`，严格回读，并沿用现有检查和重新评分步骤处理该要求，再结束当前检查；对应实施工作纳入最终阶段任务输入。已经取得的决定不重复询问，原有七项检查仍全部执行；不在 `/plan-design-review` 中编写应用代码。

TODO 决定在对应 finding 的检查过程中完成，实际 TODO 写入仍在正式 Plan 和阶段任务都发布并严格回读后执行。`Add to TODOS.md` 使用共享 `TODOS_POLICY:add`：按 `${PARAX_ROOT}/docs/TODOS-format.md` 的固定字段和顺序，通过 Write 保存单项语义 JSON，以 `plan-design-review`、准确 Plan 和 finding 组成稳定 `sourceKey`，把文件的准确路径作为 `TODO_INPUT` 调用：

```bash
bun ${PARAX_ROOT}/bin/parax-todos.ts add "$TODO_INPUT"
```

保留每项返回的 ID、state 和 `changed`。同一输入的原样重试沿用共享 no-op 规则；`Skip` 不写入。TODO reader 返回的 completed 项只作为历史，当前评审只新增用户批准的延期工作。写入失败时显示实际错误并停止，已经成功发布的 Plan、阶段任务和此前新增的 TODO 保留，重跑规则见第二十二节。

---

十八、Phase 5：Finalize and Publish

固定顺序：

1. 完成七项检查及检查过程中已作出的 TODO 决定，再完成唯一一次 post-pass mockup update；
2. 确认每个 `Apply to this Plan` 和 `Build in the current Plan` 决定已经通过 `update-base` 写入同一个 `PLAN_TEMP` 并严格回读，相关检查和评分已完成；Finalize 不重复写基础字段；
3. 必要时使用 `replace-mockups` 把完整最终 Approved Mockups 列表写入 `PLAN_TEMP` 并回读；
4. 再次严格读取完整 `PLAN_TEMP`；
5. 原子发布到同一个 `PLAN_FILE`；
6. 使用 `read-published` 读取完整正式 Plan；
7. 根据本轮最终决定整理独立任务输入，发布本阶段任务文件，保留返回的准确路径并通过 `parax-phase-tasks.ts read` 严格回读；
8. 写入用户批准的 TODO；
9. 生成 Completion Summary；
10. 写 Review Log；
11. 写入符合共享门槛的项目决定；
12. 调用一次共享 `render-report`，保留完整 `REVIEW_OUTPUT`，原样显示其中的 Dashboard；
13. 使用 `REVIEW_OUTPUT.reportPath` 发布已经生成的 Review Report；
14. 写入符合共享门槛的 Learning；
15. 用一次 AskUserQuestion 推荐下一步；
16. 执行 Section self-check；
17. 执行 Exit Plan Mode gate。

Plan 发布：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$PLAN_TEMP" || exit $?
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
```

Shell 不直接编辑正式 Plan，不用重定向、复制或 `mv` 管理正式 Plan。结构由 TypeScript writer 管理。

---

十九、Phase 6：Completion Summary

Plan、阶段任务和 TODO 成功写入后显示 Completion Summary：

```text
DESIGN PLAN REVIEW — COMPLETION SUMMARY

System Audit         | DESIGN.md status, UI scope
Design Assessment    | initial rating, focus areas
Pass 1 (Info Arch)   | initial/10 → final/10 after fixes
Pass 2 (States)      | initial/10 → final/10 after fixes
Pass 3 (Journey)     | initial/10 → final/10 after fixes
Pass 4 (AI Slop)     | initial/10 → final/10 after fixes
Pass 5 (Design Sys)  | initial/10 → final/10 after fixes
Pass 6 (Responsive)  | initial/10 → final/10 after fixes
Pass 7 (Decisions)   | N resolved, N deferred
NOT in scope         | written (N items)
What already exists  | written
TODOS.md updates     | N items proposed
Approved Mockups     | N generated, N approved
Decisions made       | N added to plan
Decisions deferred   | N (listed below)
Overall design score | initial/10 → final/10
```

行和每行内容与 gstack 相同（`plan-design-review/sections/review-sections.md.tmpl:114-137`），gstack 的 Step 0 在本 Skill 是 Phase 2 Design Assessment。延期和未回答的决定列在摘要下方，不替用户默认选择（`:142-143`）。

`initial_score` 是 Phase 2 的整体 design completeness 分数。`overall_score` 是七项检查和 post-pass update 完成后的整体分数。两者都是 0–10 的整数。

`decisions_made` 只统计已经由用户决定并写入正式 Plan 的设计决定。`unresolved` 统计仍未回答或明确延期到实施前的设计决定。

Pass 1–6 的最终分数都至少为 8 时可以显示（gstack 的 “all passes 8+” 指打分的各项，`:139`）：

```text
Plan is design-complete.
After implementation, run /parax:design-review for visual QA.
```

任一项低于 8 时列出未解决内容和用户决定，不使用 design-complete。

Review Log、Dashboard 和 Review Report 使用 Completion Summary 中已经冻结的数字，不重新估算。

---

二十、Phase 6：Review Log

Review Log 路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch>-reviews.jsonl
```

Standalone Plan Design Review 记录：

```json
{
  "type":"plan-design-review",
  "ts":"<ISO 8601 timestamp>",
  "status":"clean|issues_open",
  "plan":"<Plan basename>",
  "initial_score":4,
  "overall_score":9,
  "unresolved":0,
  "decisions_made":3,
  "commit":"<short commit>"
}
```

业务字段通过 closed stdin 提供，`type`、`ts`、`plan`、`status` 和 `commit` 由 TypeScript 根据精确 `PLAN_FILE` 和当前仓库派生；`commit` 使用共享 Review Log 的当前短提交格式：

```bash
PLAN_DESIGN_REVIEW_INPUT='{"planDesignReview":{"initial_score":N,"overall_score":N,"unresolved":N,"decisions_made":N}}'
printf '%s' "$PLAN_DESIGN_REVIEW_INPUT" |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-plan-design-review "$PLAN_FILE" || exit $?
```

状态规则：

- `clean`：`overall_score >= 8` 且 `unresolved = 0`；
- `issues_open`：其他情况。

No UI 路径不写 Review Log。写入失败时不生成 Dashboard 或 Report。

Review Log 成功后展开共享 `CAPTURE_DECISIONS`。只记录会约束未来 Plan 或会话的用户确认决定；没有达到该门槛时直接读取有效决定，不为本轮评审凑一条记录。使用共享的 `decision`、`rationale`、`alternatives_considered`、`scope`、`source` 和 `confidence` 业务字段；repo、branch 或带准确 issue 的作用域由实际决定适用范围确定。

在同一次 Bash 调用中把完整序列化 JSON 赋给 `DECISION_JSON`，通过 stdin 调用 `parax-decision.ts write`；替换已有有效决定时，把该记录的准确 ID 交给 `supersede`。保留成功返回的事件，所有写入尝试结束后调用 `parax-decision.ts read-active` 读取有效决定。Plan 正文、备选方案、任务、风险、draft choice 和普通 finding 留在各自输出中。

Decision Log 写入失败时，报告实际错误和对应决定；不能确认保存结果时，明确说明“保存结果未确认”。已经发布的 Plan 和 Review Log 保持有效，随后继续完成 Dashboard、Report、Learning 和 Handoff。

这一步对应 gstack 公共前言“出现长期决定就记一条”（`office-hours/SKILL.md:299`；gstack 设计评审带有同一段前言），PDR 在 Review Log 之后的固定位置执行。被接受的捷径另由共享提问规则记录（`/plan` 合同第十二节）。2026-10-02 确定的其他公共修改见 `/plan` 合同第十七节，会让本 Skill 生成的说明一起变化，按 `/plan` 合同实施。

---

二十一、Phase 6：Dashboard 和 Review Report

Dashboard 和 Review Report 共用一次严格日志读取。现有报告入口按准确 `PLAN_FILE` 读取评审记录，忽略超过七天的记录，每种 review type 取最新有效记录，并用同一份筛选结果生成状态表和报告正文：

```bash
bun ${PARAX_ROOT}/bin/parax-review-log.ts render-report "$PLAN_FILE" || exit $?
```

保留命令返回的完整对象作为 `REVIEW_OUTPUT`。固定返回结构为：

```json
{
  "dashboard":"<complete generated Dashboard text>",
  "reportPath":"<exact managed Review Report temporary path>"
}
```

TypeScript 生成完整 Dashboard，并把报告正文写入已有的受管临时报告文件，严格回读后返回。两份输出在同一次调用中共用日志读取和筛选结果；当前流程不再单独调用 `dashboard`，后续发布报告也不再读取日志。生成失败时报告实际错误并停止，不使用部分结果继续。

Dashboard 保持当前 ParaX 的固定五列表格：

```markdown
| Review | Runs | Last Run | Status | Commit Drift |
|--------|------|----------|--------|--------------|
| Plan Design Review | <runs> | <last-run> | <clean|issues_open>; score <initial_score> → <overall_score>; <unresolved> unresolved; <decisions_made> decisions | <drift> |
```

Plan Design Review 的分数、未解决数量和决定数量固定写入该行的 `Status` 单元格，不增加只供这一行使用的新列。

设计评审的分数和未决问题用于说明规格完整度；当前 Skill 按自己的输出、严格回读和退出检查完成评审。

当前 Skill 先原样显示 `REVIEW_OUTPUT.dashboard`，再通过共享 Plan 修订流程发布 `REVIEW_OUTPUT.reportPath` 对应的报告。报告发布只消费这份已经生成并严格回读的文件，不重新生成内容。

Plan Design Review 的 Findings 文本固定为：

```text
score: <initial_score>/10 → <overall_score>/10, <decisions_made> decisions
```

正式表格：

```markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review | `/parax:plan-review` | Scope and technical direction | ... |
| Outside Voice | automatic | Independent plan challenge | ... |
| Plan Eng Review | `/parax:plan-eng-review` | Architecture and tests | ... |
| Plan Design Review | `/parax:plan-design-review` | UI and UX gaps | ... |
```

`Outside Voice` 行显示当前 Plan 最新一条由 `/parax:plan-review` 或 `/parax:plan-eng-review` 写入的 `outside-voice` 记录，与 gstack 显示 CEO 评审和工程评审中最新一条外部意见的做法相同（工程评审合同第十五节）；当前代码只取 `/parax:plan-review` 的，随工程评审改造一起修改。两份可选设计检查使用 `design-outside-voices` 审计记录，不进入这一行。

表格之后由 TypeScript 输出适用的 `OUTSIDE VOICE` 摘要，以及固定的 `VERDICT`、`MODE` 和 `SCOPE`。`VERDICT` 列出当前有效且状态为 `clean` 的 Plan Review、Plan Design Review 和 Plan Eng Review；Eng Review 未达到 `clean` 且没有全局跳过时附加 `eng review required`。

这份报告汇总当前 Plan 的各项评审，不只总结当前运行的 Skill。`/plan-review` 和其他调用方使用同一套共享汇总规则；某项评审通过时，报告仍然显示其他评审尚未解决的问题。汇总不修改各项评审自己的状态，不自动运行其他 Skill，也不要求其他评审全部通过后当前 Skill 才能完成。

报告最后汇总七天窗口内与当前 Plan 绑定的评审。Plan Review、Plan Design Review 和 Plan Eng Review 各取最新一条记录，再把三条记录的 `unresolved` 相加。刚写入的本轮 Plan Design Review 记录属于这次汇总；缺失的评审按零计算，过期记录不参与。

总数为零时，报告的最后一个非空行固定为：

```text
NO UNRESOLVED DECISIONS
```

总数大于零时，最后一个非空行固定为：

```text
UNRESOLVED DECISIONS: <N>
```

Review Report 的最终 unresolved 数量由 TypeScript 从当前评审和其他最新有效评审记录中汇总，不由模型重新列举或估算。

Review Report 使用共享发布链。先把 `REVIEW_OUTPUT.reportPath` 返回的准确路径写入 `REVIEW_REPORT_TEMP`，再创建一份新的完整 Plan 修订：

```bash
REVIEW_REPORT_TEMP="<exact reportPath returned by render-report>"
bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
```

保留 `prepare-revision` 返回的准确 `PLAN_TEMP`，把该完整路径作为本轮 `REPORT_PLAN_TEMP`，再执行：

```bash
REPORT_PLAN_TEMP="<exact PLAN_TEMP path returned by prepare-revision>"
bun ${PARAX_ROOT}/bin/parax-plan.ts replace-review-report \
  "$REPORT_PLAN_TEMP" "$REVIEW_REPORT_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$REPORT_PLAN_TEMP" || exit $?
bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision \
  "$PLAN_FILE" "$REPORT_PLAN_TEMP" || exit $?
REPORT_PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE") || exit $?
printf '%s\n' "$REPORT_PLAN_SNAPSHOT"
rm -f -- "$REVIEW_REPORT_TEMP"
```

`## PARAX REVIEW REPORT` 是正式 Plan 的最后一个 Review 章节。已有 CASE 时保持 Plan 固定章节顺序，Review Report 位于 CASE 之前。

Review Report 发布并严格回读后展开共享 `CAPTURE_LEARNINGS`。只记录可跨任务复用、非通用且能为未来会话节省至少五分钟的经验；没有符合门槛的内容时不写。通过 stdin 把共享 JSON 交给 `parax-learning.ts log`：保留 `type`、短小写 `key`、`insight`、1–10 整数 `confidence`、实际 `source`、`skill:"plan-design-review"`，以及适用时的 `files`。类型和来源使用共享枚举，相同 key 与 type 的更新沿用已有 supersede 规则。

置信度反映实际证据：已核实的源码经验为 8–9，不确定推理为 4–5，用户明确陈述为 10。Plan 内容、设计决定、finding、mockup、任务、TODO、分数和 Review Log 字段保留在各自正式位置。命令退出 `0` 后才报告 Learning 已保存；非零退出时报告实际校验或 Ledger 错误并停止。

---

二十二、失败、重试和恢复

下表描述 Plan Design Review 的完整失败出口，并由另两个入口复用适用的共享步骤。Design Consultation 的文本提案出口与 Design Shotgun 的视觉停止位置见第二十五节，不把“继续文本评审”套用到没有七项评审的入口。

固定失败行为：

| Failure | Behavior |
|---|---|
| Plan missing | stop and recommend `/parax:plan` |
| Plan candidates need a choice | show strictly read candidates and wait for an exact selection; spawned or headless sessions report `BLOCKED` with the candidates |
| selected Plan unreadable or malformed | report the exact path and parser error, then stop |
| No UI scope | discard staged revision and exit without durable review output |
| `DESIGN.md` missing | continue and report the gap |
| Consultation optional research is unavailable or incomplete | report the actual available evidence and continue the proposal from project context and existing knowledge; do not present inaccessible pages as inspected |
| Shotgun current-page input is unavailable | stop at the source image; accept an exact user-provided image, a confirmed switch to text-based exploration, or stop |
| optional design-advice audit write or strict read fails | preserve the returned suggestions, report the actual error and stop before dependent proposal publication; an unconfirmed write is not replayed |
| Codex `$imagegen` unavailable | continue text-only review |
| image generation fails | report the real failure and changed paths; offer regeneration without treating old files as successful output; fixed-three callers do not publish an incomplete Board; only Shotgun permits explicitly confirmed removal while retaining original labels |
| image quality check fails | explain the concrete issue and offer regeneration; a failed image does not enter the Board unless it is regenerated and checked successfully; Shotgun may instead remove it under the same confirmed-removal rule |
| variant count, path or label list is invalid | report the actual mismatch and stop before Board generation; do not clamp the count, rename labels or substitute residual PNGs |
| current feedback labels differ from the retained Board list | report the exact label sets and stop before regeneration or approval |
| image quality check is unavailable | continue with `pass:true` and an explicit skipped warning |
| Board server fails to start | show actual images and collect the choice through AskUserQuestion; confirm and save through the same approval writer |
| Board capacity or active-version conflict | report the actual daemon error and stop Board publication |
| Board HTML read or publication validation fails | report the actual error; do not invalidate the existing Board or return its URL as a successful new publication |
| expired Board feedback or reload request | reject before writing or updating HTML, including requests already queued or reading their body; preserve design files and other Boards |
| feedback arrives while the Board is `done` | reject both another final submission and a regeneration request with HTTP 409 and the existing error object; preserve both feedback files and Board state; show the actual rejection instead of success or regeneration |
| current-Board pending feedback returned | consume and delete it, regenerate from the updated brief, reload the same Board and wait again |
| reload fails before replacing the hosted HTML | preserve the hosted HTML and state; report the actual error and stop; do not automatically retry or publish another Board |
| reload response is not received | report the result as unconfirmed and stop; do not open the browser, claim success or unchanged server state, automatically retry or publish another Board |
| browser opening fails after confirmed reload success | preserve reload success, report the actual opening error and exact Board URL for manual opening; do not regenerate images, repeat reload or publish another Board |
| feedback read fails | report the exact read or parse error and stop before regeneration or approval |
| no current-Board feedback returned | use the user’s direct response or keep waiting for a choice or regenerate request; do not fabricate JSON |
| approval write or strict read fails | stop before the approved Taste update, design-system output, Approved Mockups and formal Plan publication that depend on this approval; preserve prior successful outputs and report the exact error |
| Business Plan writer or pre-publication strict read fails | stop before publishing the business revision and report the exact error |
| published business Plan strict read fails | preserve the published Plan; stop before phase tasks, TODO and Review Log |
| phase task publication or strict read fails | preserve the published Plan, any published task file and retained task input; stop before TODO and Review Log |
| business Plan publication fails | stop before phase tasks, TODO and Review Log; report the publication result without assuming the Plan is unchanged |
| TODO, Review Log, Dashboard or Report fails | report the last successful stage and actual error; keep the completed outputs and stop at the failed stage |
| Decision Log write fails | report the actual error and the affected decision; state when the save result is unconfirmed; preserve the published Plan and Review Log and continue the remaining completion steps |
| Learning read or write fails | report the actual validation or Ledger error and stop |
| AskUserQuestion unavailable or missing a result | follow the shared tool-resolution and session rules below; do not treat an unanswered confirmation as approval |

### Questions and Waiting

Focus、finding、TODO、产品资料、研究选择、提案与调整、生成数量、原图切换、可选检查和反馈确认都使用 tier 2 共享提问规则：先说明当前项目、分支和具体问题，再说明各选项的结果、成本、风险与推荐理由。优先使用宿主提供的 MCP AskUserQuestion；没有该变体时使用 native 工具。共享工具返回已存偏好对应的 auto-decide 结果时，按该结果继续并保留其真实来源。

工具存在但调用报错，且能够确认问题尚未展示给用户时，原调用最多重试一次；如果问题可能已经展示，则保留为待回答问题，等待原答复。工具不可用时，interactive 会话用相同决定内容的正文提问并停止等待，headless 会话报告 `BLOCKED`。spawned 会话沿用共享推荐选项处理，破坏性或不可逆选择交给 parent 明确确认。工具失败后自行选择的推荐项，与工具按用户已存偏好返回的 auto-decide 结果分开处理；前者不能补足本合同明确要求的用户确认，缺少设计修改或最终批准的确认时，仍停在该决定并说明所缺答复。

正文答复按共享 `D<N>` 对应问题；单个字母只对应唯一的最近未回答问题，有多个待回答问题时先澄清。Board 等待只显示当前 URL 并等待操作，用户响应后先调用当前 Board 的 `feedback read`，再按第九节处理。已经取得的选择和确认保留在本轮上下文中，继续时不重复询问同一决定。

### 重跑

| 停止位置 | 已保留内容 | 重跑行为 |
|---|---|---|
| 正式 Plan 发布前 | 正式 Plan 不变；已经写下的设计图片、`approved.json` 和可选检查记录保持各自的写入结果 | 重新运行本 Skill，创建新的修订；同一天同一 screen 使用同一个设计目录，旧同名图片不算本次生成成功（第八节和下文 New Review and Same-day Replacement）；可选检查重新运行并再写一条记录 |
| 正式 Plan 发布后、阶段任务发布前 | Plan 已更新 | 补齐阶段任务、TODO、Review Log 和 Report |
| 阶段任务发布后 | Plan 和任务文件已存在 | 精确重试复用同一任务产物；TODO 使用原输入和 `sourceKey` |
| Review Log 写入后、Report 发布前 | Plan 和 Ledger 已存在 | 从 Ledger 重新运行 `render-report` 并发布 |
| Report 发布后 | 完整结果已存在 | 不重复追加 Review Log、Decision Log 或 Learning |

与 `/plan-review` 合同第十六节、`/plan-eng-review` 合同第十九节相同，不增加 checkpoint、恢复队列或持久化恢复状态。失败时保留能够诊断问题的受管临时输入，不通过 Shell 或 Edit 修补正式 Plan。gstack 设计评审没有中途恢复机制。待改代码。

### Context Recovery and Completion Status

新会话或压缩后，仅当前工作不清楚时，展开共享 Context Recovery 提示，调用 `parax-context-checkpoint.ts list --all`。退出 `0` 且返回合法的空 `checkpoints` 表示没有保存的上下文；存在合法 checkpoint 时提示可用并推荐 `/context-restore`。读取非零时报告实际错误，保留原文件。checkpoint 用于补足上下文，本阶段是否完成仍按实际产物和成功结果判断；当前会话已经清楚时跳过这项读取。

长流程沿用 Context Health 的简短 `[PROGRESS]`，说明完成项、下一步和意外情况。重复同一诊断或失败尝试时停止重新判断。结束使用共享 `DONE`、`DONE_WITH_CONCERNS`、`BLOCKED` 或 `NEEDS_CONTEXT`；需要升级处理时说明 `STATUS`、`REASON`、`ATTEMPTED` 和 `RECOMMENDATION`。无 UI 是有证据的适用性退出；正常评审只有完成本合同后置步骤才报告完成，Decision Log 保存失败等允许继续的情况如实列为 concern。

### New Review and Same-day Replacement

用户重新发起评审时开始新一轮，重新选择并严格读取正式 Plan、创建新的业务修订，并按第十节重新评分。同一 target 在同一自然日复用 `<screen-name>-<YYYYMMDD>` 目录；日期变化时使用新日期目录。A/B/C、`design-board.html`、两个 feedback 文件和 `approved.json` 各自保持固定文件名，并由各自步骤写入。

每个文件在自己的写入步骤成功时生效。后续生成、Board、批准、Plan、任务或日志失败时，报告最后成功步骤、已经改变的准确产物和仍未完成的部分。已经覆盖的图片不会因后续停止而恢复，已经发布的 Plan、任务和日志也继续保留。仍按失败表提供重新生成、text-only 或停止的既有去向；旧同名文件不能作为新生成成功的证据。Review Log 保留各次实际完成写入的记录。

---

二十三、交接产物

当前 Skill 向用户交付准确 `PLAN_FILE`、严格回读的 Approved Mockups 和独立阶段任务路径。再次评审时，仍通过 `read-published` 和 `read-revision` 取得当前 Plan 的字段、图片路径、方向与约束。

Design Shotgun 和 Design Consultation 单独运行时读取当前分支的正式 Plan 作为背景（第二十五节）；Design Shotgun 在最后的提问中选择写回 Plan 时，把批准图片合并进这份 Plan 的 Approved Mockups。这些属于本轮范围，Plan Design Review 的 Handoff 本身不执行它们。

---

二十四、Handoff

先显示第二十三节的准确路径，再读取 Dashboard 和 `skip_eng_review`，用一次 AskUserQuestion 只列出适用的选项（gstack `plan-design-review/sections/review-sections.md.tmpl:194-215`）：

- `skip_eng_review=false`：推荐 `/parax:plan-eng-review`，它是必经的工程评审。本次设计评审增加了重要的交互规格、新的用户流程，或改变了信息架构时，强调工程评审需要验证这些改动对架构的影响；已有的工程评审早于本次设计评审时，说明它可能已过期，应重新运行（gstack `plan-design-review/sections/review-sections.md.tmpl:198`）。待改代码：当前代码在工程评审“当前有效”时不推荐它；
- `skip_eng_review=true`：推荐 `/parax:plan-case`；
- 只有本次设计评审暴露出根本性的需求方向问题时，才建议 `/parax:plan-review`：设计总分一开始低于 4/10、信息架构有重大结构问题，或者评审中出现了“是否在解决正确的问题”的疑问，并且看板上还没有 plan-review 记录；多数设计评审不应触发这一建议。工程评审和 plan-review 都适用时，先推荐工程评审（`:200-202`）。待改代码；
- 本次评审发现的视觉问题值得探索新方向时：推荐 `/parax:design-shotgun`；
- 已有批准图片需要变成可操作 HTML 时：推荐 `/parax:design-html`；
- 始终提供在当前评审结束的选项。

实现完成后运行 `/parax:design-review` 做视觉 QA 的提醒在 Completion Summary 中给出（第十九节），缺少 `DESIGN.md` 时推荐 `/parax:design-consultation` 在系统审计中给出（第四节），与 gstack 的位置相同，不列入这一步。

只推荐，不自动运行用户选择的 Skill。用户选择后，完成 Section self-check 和 Exit Plan Mode gate，并给出要运行的准确命令。待改代码。

Section self-check 与 gstack 相同（`plan-design-review/SKILL.md.tmpl:298-300`）：确认 Claude 已读取 Section index 指向的生成版 `sections/review-sections.md`，Codex 已执行主 Skill 中内联的同一 Review Section；七项检查、Required Outputs 和 Review Report 都已完整执行。凭记忆产出问题或报告时，停下并读取 Section。流程顺序由各步骤本身规定，报告和日志另由 Exit Plan Mode gate 检查。待改代码。

self-check 通过后展开共享 `EXIT_PLAN_MODE_GATE`，严格读取报告发布后的正式 Plan，检查唯一 Review Report、固定章节顺序、表格、VERDICT、MODE、SCOPE 和最终 unresolved-decisions 状态，并确认 `write-plan-design-review` 与本轮 `render-report` 成功、返回的 Dashboard 已显示、对应报告已发布后再退出 Plan mode。

---

二十五、动态构建和宿主生成

业务源和生成产物保持同步：

```text
skills/plan-design-review/SKILL.md.tmpl
skills/plan-design-review/SKILL.md
skills/plan-design-review/sections/review-sections.md.tmpl
skills/plan-design-review/sections/review-sections.md
skills/plan-design-review/sections/manifest.json
skills/design-consultation/SKILL.md.tmpl
skills/design-consultation/SKILL.md
skills/design-consultation/sections/intake-and-system.md.tmpl
skills/design-consultation/sections/intake-and-system.md
skills/design-consultation/sections/visual-and-publication.md.tmpl
skills/design-consultation/sections/visual-and-publication.md
skills/design-consultation/sections/manifest.json
skills/design-shotgun/SKILL.md.tmpl
skills/design-shotgun/SKILL.md
skills/design-shotgun/sections/exploration.md.tmpl
skills/design-shotgun/sections/exploration.md
skills/design-shotgun/sections/feedback-and-approval.md.tmpl
skills/design-shotgun/sections/feedback-and-approval.md
skills/design-shotgun/sections/manifest.json
scripts/resolvers/gen-design-runtime.ts
scripts/resolvers/gen-design-system-policy.ts
bin/parax-design.ts
$HOME/.codex/parax/codex-skills/parax-plan-design-review/SKILL.md
$HOME/.codex/parax/codex-skills/parax-plan-design-review/agents/openai.yaml
$HOME/.codex/skills/parax-plan-design-review -> $HOME/.codex/parax/codex-skills/parax-plan-design-review/
```

Codex 构建器先在隔离的 `PARAX_GENERATED_ROOT/.agents/skills/parax-plan-design-review/` 中生成产物。安装器把生成目录复制到 `$HOME/.codex/parax/codex-skills/parax-plan-design-review/`，再从 `$HOME/.codex/skills/parax-plan-design-review` 建立符号链接。三个 Skill 均复用这套 Codex 构建和安装路径；Design Consultation 和 Design Shotgun 的目录与发现链接分别使用 `parax-design-consultation` 和 `parax-design-shotgun`，并同步生成各自的 `SKILL.md` 与 `agents/openai.yaml`。

宿主产物由 `scripts/gen-skill-docs.ts` 调用 `scripts/host-docs.ts` 和 `hosts/claude.ts`、`hosts/codex.ts` 的现有配置生成。模板中的 `preamble-tier` 先用于展开共享前言，再从宿主 frontmatter 移除。Claude 保留其余模板字段，Skill 调用使用 `/parax:plan-design-review`；Codex frontmatter 只保留 `name` 和 `description`，名称为 `parax-plan-design-review`，Skill 调用使用 `$parax-plan-design-review`。跨 Skill 路径和运行时路径由共享宿主转换处理。

Codex 的同一生成目录包含 `SKILL.md` 和 `agents/openai.yaml`。元数据固定使用 `interface.display_name`、`interface.short_description`、`interface.default_prompt` 和 `policy.allow_implicit_invocation`；展示名称和短说明由共享生成器从 Skill 名称与 description 生成，`default_prompt` 为 `Use $parax-plan-design-review for this task.`，`allow_implicit_invocation` 为 `true`。`setup.ts` 复制完整生成目录，元数据与内联 Section 的 `SKILL.md` 一起安装，由同一个发现链接访问。

Claude 由 `setup.ts` 把生成版主 Skill 和 `sections/review-sections.md` 安装到 `$HOME/.parax/runtime/claude-plugin/skills/plan-design-review/`，并把运行资源复制到 `$HOME/.parax/runtime/`。安装后的 `${PARAX_ROOT}` 固化为该运行时根目录，外部 Section pointer 指向其中的 `skills/plan-design-review/sections/review-sections.md`。`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/parax` 指向 `$HOME/.parax/runtime/claude-plugin/`，由插件发现主 Skill，运行到 Section trigger 时再读取完整外部正文。

Plan Design Review 主 Skill 模板负责：

- 固定 frontmatter、preamble tier 和运行时工具集合；
- Base Branch、Prior Decisions 和 Phase 1 的正式 Plan 选择、修订、证据读取、UI scope gate 与图片后端检查；
- Phase 2 的 Design Assessment；
- Phase 3 的 Visual Mockups、Comparison Board、feedback、approval 和两份可选的独立设计检查；
- Section index、Section 读取位置、Section self-check 和 Exit Plan Mode gate。

Plan Design Review 的 Review Section 负责：

- Phase 4 开头的 Prior Learnings，以及 0–10 rating method、低于 7 分时的可选示例图、重新评审规则、七项检查、finding 决定和 post-pass mockup update；
- Phase 5 的 Required Outputs、Plan 字段、Approved Mockups、独立阶段任务、正式 Plan 发布和 TODO；
- Phase 6 的 Completion Summary、Review Log、Decision Log、Dashboard、Review Report、Learning 和 Handoff。

Plan Design Review 主 Skill 模板在固定位置展开三个设计动态块：

```text
DESIGN_SETUP
DESIGN_SHOTGUN_LOOP
DESIGN_OUTSIDE_VOICES
```

`DESIGN_SETUP` 只检查图片后端是否可用并说明设计目录，位置与 gstack 相同：PDR 在 UI scope gate 之后、Design Assessment 之前（第五节）；Design Consultation 和 Design Shotgun 在入口开头，并同时用现有 `parax-browser.ts status` 检查浏览器，后续研究和截图步骤使用这次结果（gstack 的 `DESIGN_SETUP` 同时检查设计工具和浏览器，`design-consultation/SKILL.md.tmpl:101`、`design-shotgun/SKILL.md.tmpl:59`；PDR 不使用浏览器，不做这一项）。`DESIGN_SHOTGUN_LOOP` 在实际出图位置展开，包含逐张出图、图片检查、Comparison Board、feedback 和 approval 流程；`DESIGN_OUTSIDE_VOICES` 在 PDR 全部视觉选择完成或既定文本出口结束视觉步骤后，生成 Claude 宿主的两份可选检查。Design Consultation 使用同一独立建议生成器，但在产品上下文与可选研究结束后、正式提案形成前展开；按父 Skill 名称选择输入、执行参数、综合方式和日志 Plan 绑定。两个入口在 Codex 宿主均返回空文本。三个动态块都由 `scripts/resolvers/gen-design-runtime.ts` 构建并直接注册。

`DESIGN_SETUP` 的检查和 `DESIGN_SHOTGUN_LOOP` 的公共出图流程同时供 Design Consultation 与 Design Shotgun 消费。入口为公共段提供已确认的完整 brief、准确设计目录和本次带原标签及目标路径的方案列表；Shotgun 的原图改进 brief 还包含实际读取原图得到的画面分析、保留项和已确认修改要求；这些是生成前输入，公共段执行生成、检查、Board、反馈及批准读写，并保留每一步的实际结果。公共段只使用这些明确输入，不直接读取 `PLAN_SNAPSHOT`，不自行接入 Approved Mockups 合并、七项检查、评分、Plan 发布或退出门。Plan Design Review 在调用前从最新 Plan 快照整理 brief，在全部 target 完成视觉选择或按既定文本出口结束视觉步骤后，进入其专属后置步骤。两个设计 Skill 在各自确认方案后接入相同公共段，批准回读后回到各自的产物消费步骤。各入口在生成前按下文固定数量规则确认列表，公共段不另猜数量或另造方向。Plan Design Review 和 Design Consultation 的 A/B/C 都按原样、更大胆、更克制三个方向形成：PDR 按第八节，Design Consultation 用同一页面套用确认的设计系统（gstack `design-consultation/sections/proposal-and-preview.md.tmpl` Path A 一份 brief 加 `--count 3`，方向见 `design/src/variants.ts:29-32`）；Design Shotgun 的 brief 由各自概念形成，不套用这三个方向。Board 只消费已经成功生成并检查的当前列表，或用户明确确认复用并检查的已有图片列表。Design Consultation 和 Design Shotgun 在图片检查完成后、发布 Board 前，先在对话中逐张展示实际图片（gstack `design-consultation/sections/proposal-and-preview.md.tmpl` Path A、`design-shotgun/SKILL.md.tmpl` Step 3d 与 Important Rules 第 2 条）；Plan Design Review 不在对话中展示，直接用 Board 选择（gstack `plan-design-review/SKILL.md.tmpl` Step 0.5）。

两个入口在形成提案或 briefs 前调用 `taste show` 读取偏好。只有 Design Shotgun 写入 Taste（gstack 只有 shotgun 调用 taste 更新，`design-shotgun/SKILL.md.tmpl` Step 2；consultation 只读）：在公共反馈消费位置，用户明确拒绝准确图片且该反馈已经确认后，调用 `taste rejected` 并读取结果，再继续当前重新生成或最终批准步骤；在最终 `approval read` 成功后调用 `taste approved` 并读取结果，再回到产物输出。同一次反馈确认已经包含明确拒绝及其 reason 时不重复提问，尚未确认则先取得确认。反馈文件本身不是拒绝决定，公共 TypeScript reader/writer 不推断 Taste；Plan Design Review 和 Design Consultation 不因共用生成器而加入这两项 Taste 写入。

模板、Section、resolver 注册与模式分派共同确定运行顺序。`DESIGN_RUNTIME:consultation`、`DESIGN_RUNTIME:shotgun` 按父 Skill 上下文展开本入口的公共视觉流程，`DESIGN_SETUP` 另在入口开头展开；实际生成使用同一套目录、数量、批准字段和公开命令。独立建议由 `DESIGN_OUTSIDE_VOICES` 在各自明确的步骤展开。

动态设计 resolver 负责：

- Codex `$imagegen` 可用性检查；
- Claude 宿主的 `parax-design.ts imagegen` 命令；
- Codex 宿主的当前 `$imagegen` 调用说明；
- Claude 宿主的 PDR 后置独立检查和 Consultation 提案前独立建议，分别使用 high 和 medium reasoning 并带缓存联网参数，Codex 不可用时只运行 Claude subagent，以及 Codex 宿主的省略规则；
- 图片读取和质量检查说明；
- `parax-design.ts compare` 命令、Board URL，以及显式传入 `--open <board-url>` 的 `parax-design.ts board reload` 调用；
- `parax-design.ts feedback read` 的当前 Board 反馈读取，以及 `parax-design.ts approval write|read` 的严格批准流程。

`bin/parax-design.ts` 是 ParaX 的公开设计 CLI，负责 Claude 宿主的图片生成接线、Comparison Board 生成、Board daemon 接线、当前 Board 反馈读取和批准结果的严格读写。Claude 宿主的 `imagegen` 子命令内部调用 Codex `$imagegen`；Codex 宿主直接使用当前 `$imagegen`。Feedback 由 Board 写入，TypeScript reader 按准确目录和当前 Board 编号返回有效反馈；Skill 不自行判断文件来源。用户确认后，当前 Skill 把受管 closed JSON 文件交给 `approval write`，由 TypeScript 派生字段并写入 `approved.json`；网页选择和允许的聊天选择复用同一份输入结构及 writer。

三个 Skill 共用以下公开设计命令；表中的 A/B/C 示例对应 Plan Design Review，另外两个入口传入本次确认的实际方案列表：

| Command | Host | Input | Output |
|---|---|---|---|
| `imagegen --brief <text> --output <path>` | Claude | complete direction brief and exact output path | one image at the exact output path |
| `compare --images <paths> --output <path> [--serve]` | Claude and Codex | comma-separated paths of the current confirmed variants and exact HTML path | `design-board.html`; `--serve` also publishes the Board and opens its URL |
| `board reload <design-dir> <board-id> [--open <board-url>]` | Claude and Codex | exact design directory and current Board id; this Skill supplies the exact returned Board URL with `--open` | existing `{"reloaded":true}` response; explicitly requested browser opening follows confirmed reload success; default reload does not open a browser |
| `feedback read <design-dir> <board-id>` | Claude and Codex | exact design directory and current Board id returned by `compare --serve` | current-Board submitted feedback, otherwise current-Board pending feedback, otherwise JSON `null`; read-only |
| `approval write <design-dir> <input.json>` | Claude and Codex | managed closed JSON input file with approved variant, confirmed feedback and screen | atomic `approved.json` and strict readback |
| `approval read <design-dir>` | Claude and Codex | exact design directory | strictly parsed `approved.json` and validation of its selected image |

`compare --serve` 先输出 HTML 生成结果：

```json
{"outputPath":"<design-dir>/design-board.html","variants":3}
```

其中 `variants` 为此次明确传入且完整渲染的图片数量；3 是 Plan Design Review 和 Design Consultation 的示例，Design Shotgun 使用实际一至八张的数量，不按目录中 PNG 总数计算。

Board 发布成功后再输出发布结果：

```json
{
  "id":"b-<timestamp>-<suffix>",
  "url":"http://127.0.0.1:<port>/boards/<boardId>/",
  "sourceDir":"<design-dir>"
}
```

Daemon 状态和 Board URL 分别通过 `DAEMON_STARTED|DAEMON_ATTACHED`、`BOARD_PUBLISHED`、`BOARD_URL` 和 `SERVE_STARTED` stderr 行报告。两个 stdout 对象是两次独立输出，不合并成一个 JSON 文档。不带 `--serve` 时只输出 HTML 生成结果。CLI 只把本次新 Board 的成功发布响应作为发布成功结果，并打开该响应中的准确 URL；错误响应携带旧 Board 信息时仍按失败处理，不转换为成功返回值。未取得发布成功响应时，不输出 Board 成功 JSON 或 `BOARD_PUBLISHED`、`BOARD_URL`、`SERVE_STARTED`，也不打开旧 Board；此前已经输出的 HTML 生成结果不代表 Board 发布成功。命令失败时使用非零退出码并输出实际错误。Codex 宿主直接调用 `$imagegen` 是宿主内置能力，不是第二个 ParaX 设计入口。

### Shared Design Artifacts and Direct Consumers

三个入口共用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/designs/`。Plan Design Review 和 Design Shotgun 使用 `<screen-name>-<YYYYMMDD>/`；Design Consultation 的设计系统预览使用 `design-system-<YYYYMMDD>/`。每个目录中的方案图片名为 `variant-<LABEL>.png`，其余公共固定文件为 `design-board.html`、`feedback-pending.json`、`feedback.json`、`approved.json`。Shotgun 的当前页面改进另保存一张输入截图 `current.png`；它供画面分析使用，不属于 Board 的方案列表。

#### Variant Count and Image Labels

| Entry | New visual generation | Labels and failure choice |
|---|---|---|
| Plan Design Review | exactly 3 per target | A/B/C with the three directions in Phase 3; no removal to reduce the count |
| Design Consultation | exactly 3 for the confirmed design-system proposal | A/B/C: one realistic screen with the confirmed system in the original, bolder and calmer directions, as in Plan Design Review; no two-image path and no removal to reduce the count |
| Design Shotgun | positive integer from 1 to 8; default 3, confirmed with the briefs before generation | assign A through the Nth letter once; explicitly confirmed removal of a failed variant may leave a nonempty subset with its original labels |

Shotgun 的默认三张和上限八张来自上游入口；正整数及下界一张沿用上游通用 variants 的输入校验含义，不把通用三种风格的上限套给 Shotgun。零、负数、非整数或超过八张时说明有效范围，等待更正，不静默截断或限幅。三个入口都逐张生成，不改变既定 Codex `$imagegen` 后端和认证边界。

调用方在生成前保留每个原标签、完整 brief 和准确目标路径。`compare --images` 显式传入这份列表中的准确路径，不用目录 glob 或残留 PNG 补足本轮结果。公共比较实现从固定文件名 `variant-<LABEL>.png` 取 A–H 标签，按原标签展示；输入必须是一至八个不同标签的有效 PNG，位于本次准确设计目录，标签或路径不合法时整体报错，不静默过滤。页面标题、单选值、ratings、comments、`more_like_<variant>`、批准选择和所选 PNG 都使用这个原标签。只改变传入顺序或删去失败方案不能改变任何图片的字母。

新生成列表中的每张图片都须有本次成功结果，并完成实际图片检查。部分失败时先报告成功、失败及已经覆盖的准确路径。Plan Design Review 和 Design Consultation 只能补齐三张、选择各自已定义的文本出口或停止，不能以两张冒充三张成功。Shotgun 可重新生成失败方案，或由用户明确同意将它从当前列表移除；不删除磁盘旧文件，不重新编号，剩余列表不得为空，并在生成 Board 前展示保留的原标签。Shotgun 零张成功时不能发布 Board 或批准图片，只能重新生成或停止。质量检查失败的方案按同一规则处理；检查不可用但明确带 skipped 警告的非阻塞结果仍沿用第八节。

例如 Shotgun 的 A、C 成功而 B 失败，即使目录中存在同日旧 `variant-B.png`，未经本次成功生成也不能把它加入新列表。用户明确同意移除 B 后，Board 只显示 A、C，ratings 也只有 A、C；选 C 最终批准并消费 `variant-C.png`，不能把 C 显示成 B。下一次重新生成沿用保留的 A、C 标签，不恢复已移除的 B。Plan Design Review 和 Design Consultation 在相同失败情景中停在三张未齐的边界。

#### Existing Design Inputs

Design Shotgun 的已有批准候选（对应 gstack shotgun Step 0 的 Session Detection）从当前项目 `designs/` 下两级深度内、上述命名的设计目录中的 `approved.json` 发现。发现只列准确路径，沿用上游路径逆序展示最近五个候选的方式，不按 mtime 自动选中。每个展示候选都通过 `approval read <design-dir>` 取得 `date`、`screen`、`approved_variant`、`feedback` 和 `branch`，再让用户选择准确目录或新探索；发现顺序不是批准时间排序的证明。设计根不存在或没有批准文件时表示没有候选；发现失败或已有候选读取、解析失败时说明准确位置并停止，不跳过错误后称没有历史。

选用已有目录作为新探索的输入时，严格读批准，再读取它选中的实际 PNG，将确认反馈、图片中可确认的设计信息和本次用户要求合入 brief。复用输入不会自动产生本轮新批准或重复写 Taste。Design Consultation 不提供已有批准图或 Plan 图片的参考选择，gstack consultation 没有这一步。

Shotgun 的 Revisit 使用用户选定目录当前磁盘上的图片，不生成新图。列出该目录实际 `variant-<LABEL>.png`，读取并检查图片，展示原标签和准确路径，让用户明确确认要重新比较的非空列表后，再用 `compare --serve` 发布新 Board，进入同一反馈确认与批准流程。这是明确复用已有图片，不是本轮生成成功；图片可能来自不同次同日写入，不能仅靠旧 `approved.json` 或文件存在声称恢复了上次整套图片。

三个入口的 Board、当前反馈、反馈确认、重新生成、reload、允许的聊天反馈和失败边界复用第八、九、二十二节的公共机制。重新生成使用当前准确目录、Board ID、URL 和原标签列表；列表因 Shotgun 经确认移除失败项而变化时，新的 HTML 和随后消费的反馈使用同一份更新后的列表，reload ID 与 URL 不变。同日同路径覆盖的结果不因调用方不同而改变。用户要求文本或图片后端不可用时，Plan Design Review 继续完整文本评审，Design Consultation 进入完整提案的文本确认和选定目标发布；两者均不创建本轮图片批准或 approved Taste。Shotgun 保留已确认 briefs 并停在未完成的视觉步骤，不把无图结果当作完成的设计方案。Board server 启动失败的聊天选择只使用已成功生成或明确复用并检查的图片；其他 Board 错误仍停止，不能转入该出口。

`approved.json` 的固定字段只有 `approved_variant`、`feedback`、`date`、`screen`、`branch`。模型提供三个语义字段 `approved_variant`、`feedback`、`screen`；TypeScript 验证所选标签对应的实际图片、派生 `date` 和当前 `branch`、原子写入并严格回读。调用方只消费这五个字段，通过准确设计目录和 `approved_variant` 得到 `variant-<LABEL>.png`，通过 `feedback` 得到确认后的方向与约束，通过 `date` 得到批准时间。调用方当前上下文决定正在执行哪个 Skill，不把这些上下文补成批准文件字段。

| Consumer | Input and wiring time | Consumption and publication |
|---|---|---|
| Plan Design Review | Phase 3 前由最新严格 Plan 快照、项目证据和已确认 scope 整理每个 target 的 brief | 严格批准与准确图片路径进入第十五节的完整 Approved Mockups 合并；全部 target 完成后才进入可选检查，最终按六阶段发布 |
| Design Consultation | 入口开头的图片后端与浏览器检查 → 根资料与上游 Plan 背景 → 产品和研究选择确认 → Taste（只读） → 可选研究 → Claude 可选独立建议 → 完整提案与必要调整 → 同一页面三个方向的预览 | 严格读取批准和实际 PNG，从选中图片取得可确认的 typography、color、spacing 等设计值，与提案的理由及上下文合并；展示完整结果并取得最终确认后，写根 `DESIGN.md` 或选定 Plan 中的提案，只写本轮选定目标 |
| Design Shotgun | 入口开头的图片后端与浏览器检查 → 确认五项上下文和准确输入，消费所选批准图片、上游 Plan 背景（若存在）、`DESIGN.md` 与 Taste；形成概念前读取 UX 规则；原图改进先取得实际图片分析，再确认完整 briefs 与数量，串行生成 | 严格批准及实际 PNG 形成最终设计结果；批准后更新 Taste。最后用一次提问提供继续迭代、`/parax:design-html`、写回 Plan、结束四个选项；只有选择写回 Plan 时，才合并完整 Approved Mockups 并通过共享 Plan writer 发布；否则不修改 Plan |

Design Shotgun 的已有目录输入按上文发现、严格读取五字段批准和实际 PNG 消费顺序执行。引用历史图片不构成本轮新批准，不写 approved Taste；需要新批准的视觉结果仍走正常选择和确认。明确选定的输入或图片不可读时报告实际错误并停在该输入。上游 Plan 只作为背景读取（见下文两个入口），不提供 Approved Mockups 中的图片作为生成输入，gstack shotgun 没有这一种输入。

#### Design Consultation: Intake, Research and Proposal

入口先执行共享前言、图片后端与浏览器检查（`DESIGN_SETUP`）、`PRIOR_LEARNINGS`（读取与失败边界见第十节）和 `PRIOR_DECISIONS`（读法与第三节相同），再读取上游 Plan 背景并确定本轮输出目标。上游 Plan 背景对应 gstack 在第 0 步自动读取 office-hours 产物预填产品背景（`design-consultation/SKILL.md.tmpl` Phase 0；ParaX 的 `/plan` 对应 office-hours）：用户直接给出准确 Plan 时读取它；否则展开共享 `PLAN_SELECTION_POLICY:standalone`，当前分支有正式 Plan 时严格读取它作为产品背景，没有时继续，不做 Plan 相关检查。读到的 Plan 只作为背景，不因此成为输出目标。用户明确给出正式 Plan 作为本轮提案目标，或要求把提案写入 Plan 时，按既有选择规则确认准确 `PLAN_FILE`，通过 `read-published` 读取完整快照；否则输出项目根 `DESIGN.md`。用户直接指定准确 Plan 时说明采用 Plan 模式及准确输出目标；用户明确说明仅把它作为参考时，读取同一严格快照而保持根输出。提案前的资料读取不创建 Plan 修订；修订在最终文档确认后的发布步骤创建。待改代码。

按以下顺序执行：

1. 读取项目 `CLAUDE.md`、`README`、前端 package 信息、现有页面与组件、样式和资产；仓库检索沿用 CodeGraph 的现有取证入口。代码库为空且产品目的不清楚时，建议先运行 `/parax:plan`（对应 gstack 建议先运行 /office-hours，`design-consultation/SKILL.md.tmpl` Phase 0）。`system check` 返回 `canonical` 时消费其准确 `target` 的完整设计系统，返回 `missing` 时说明待建立，读取或解析失败则停止。已有系统存在时让用户选择按现有系统调整、重新提出设计方向或取消；重新提出方向仍保留原文件和 Decisions Log，直到最终确认与正常发布。读到的 Plan 的产品问题、用户、范围、设计节点通过严格快照消费；根系统和读到的 Plan 为本轮提案提供上下文，拟修改的设计内容与用户确认。
2. 在第一次产品问题中预填已经取得的产品用途、目标用户、领域及产品类型，同时询问是否进行领域研究。用户只补齐或更正缺项。随后用一个具体问题确认最希望用户记住的产品特点或体验；已有明确答复时直接使用。该答复进入完整提案的差异化理由。使用入口已读取的 Learning，并在形成提案前通过 `taste show` 取得实际偏好及冲突，不重复询问资料里已经明确的信息。
3. 只有用户选择研究时进入下述研究步骤；研究结束或用户选择跳过后，进入可选独立建议。
4. Claude 宿主在这里展开 `DESIGN_OUTSIDE_VOICES`；完成、拒绝或该宿主省略后，读取 `visual-and-publication` Section，形成完整提案。提案同时说明 aesthetic、decoration、layout、palette、typography、spacing、motion 及相互配合的理由；字体建议说明具体用途，颜色提供候选 hex。列出二至三项符合本领域惯例的选择和至少两项有意的差异，逐项说明收益、代价及与产品特点的关系。形成提案时使用 gstack 提案分段中的设计知识与协调性检查（`design-consultation/sections/proposal-and-preview.md.tmpl` 的 Your Design Knowledge 与 Coherence Validation）：风格方向、装饰与布局、颜色、动效的几种做法，各用途推荐字体，字体黑名单，不作主字体的过度使用字体（Inter、Roboto、Arial、Helvetica、Open Sans、Lato、Montserrat、Poppins、Space Grotesk，用户点名时才用并说明代价），同一项目多次生成不重复同一套选择，AI 套路清单，以及调整一项后检查整体是否仍然协调；这些只用于形成提案，不以表格展示。待改代码。
5. 用户可接受提案并生成预览、调整某一部分、要求其他差异化选择、重新提出方向，或跳过图片并确认文本。需要调整时一次聚焦一个问题：字体提供三至五个具体候选，颜色提供二至三套具体 palette，layout/spacing/motion 说明实际取舍；决定后检查它与其余部分的搭配并更新完整提案。有意选择非常规搭配时说明影响并遵从最终决定。视觉预览默认提供，生成前确认完整提案和同一页面三个方向的 briefs；已确认的决定直接沿用。
6. 视觉路径进入共享串行生成、实际图片检查、三图 Board、反馈确认和批准；文本路径进入完整文档确认。最终按下文发布根 `DESIGN.md` 或选定 Plan，记录用户确认的长期决定（`CAPTURE_DECISIONS`），完成共享 Learning 处理并向用户交付准确路径、确认的方向和仍需注意的约束；本轮产出了页面级图片时建议 `/parax:design-html`（gstack `proposal-and-preview.md.tmpl` Phase 6 末尾），不自动调用。

**可选研究的真实接线：**先用宿主 WebSearch 寻找五至十个同领域产品。访问页面时使用入口开头 `parax-browser.ts status` 的 `available` 与 `reason`。可用时选择三至五个相关网站，逐站使用同一个浏览器入口：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts goto "<exact-reference-url>"
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-research-png>"
bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot
```

研究截图使用既有浏览器受管目录 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-research-<site-name>.png`；这是上游临时研究截图在 ParaX 既有浏览器路径边界内的落点。保存成功后实际 Read 图片，并消费 snapshot 的可见文字与结构。把准确 URL、观察到的内容和实际截图路径保留在本轮资料中，供提案引用；这些截图不是设计方案或批准图片。每站分别记录是否真正打开、截图和读取成功，实际可访问网站少于目标数量时说明实际数量。

站点需要登录或阻拦访问时跳过该站并说明；单站命令失败记录实际失败和已取得的证据。浏览器返回不可用时仅使用搜索结果；搜索工具也不可用或本轮搜索失败时，说明没有取得当前网络证据，再根据已读项目资料与已有知识提出建议。`status` 调用报错或返回无法解析时说明探测失败，不当作成功；该轮研究使用已经取得的其他证据。用户选择不研究时直接跳过搜索和浏览器步骤。综合时分清通用设计规律、本轮实际观察、对本产品的具体建议；提案中的参考 URL 只列本轮实际取得的来源。研究证据不足不阻断咨询，但必须在提案依据中如实说明。

**提案前的独立建议：**Claude 宿主使用一次 AskUserQuestion 取得同意后，按第九节相同的可用性、并行派发、两边终态等待和错误报告方式运行两份独立建议。输入是完整产品上下文、已确认特点、现有设计约束、Taste 和本轮实际研究结果；Plan 模式同时提供准确 Plan 路径与其中适用的约束，根模式直接提供上述完整资料。每份建议给出具体视觉方向、字体、颜色、CSS variables、布局及差异化依据。Codex 使用当前仓库根、read-only sandbox、`model_reasoning_effort="medium"`、`-c 'web_search="cached"'`、`300000ms` 超时并读取实际 stderr；两份结果分别放在 `CODEX SAYS (design direction):` 和 `CLAUDE SUBAGENT (design direction):` 标题下展示（gstack `scripts/resolvers/design.ts:718-719`）；运行失败、timeout、空结果和单份可用沿用第九节的非阻塞处理。

取得的具体建议在完整提案中综合：说明实际一致点，把分歧作为用户可比较的具体选择，给出当前推荐及理由。没有可用结果时按已有资料继续提案。这里产出设计建议，PDR 则在视觉完成后检查 Plan；两者分别消费结果。用户拒绝或 Codex 宿主省略时直接进入提案。

接受并执行过可选建议后，向同一分支 `<branch>-reviews.jsonl` 写一条 `design-outside-voices` 普通审计记录。它使用第九节的相同 closed stdin、状态和 source；有效建议指出设计问题时为 `issues_found`，其余为 `clean`，可用份数由 source 表达。复用 `write-design-outside-voices [<plan.md>]`：Plan 模式传入准确 `PLAN_FILE`，由 writer 验证正式 Plan 并派生 basename；根模式不传 Plan 参数，writer 只派生当前项目、分支、时间和提交。根模式记录的完整字段如下：

```json
{
  "type":"design-outside-voices",
  "ts":"<ISO 8601 timestamp>",
  "status":"clean|issues_found",
  "source":"codex+subagent|codex-only|subagent-only|unavailable",
  "commit":"<short commit>"
}
```

根模式的实际调用使用与 PDR 相同的语义输入：

```bash
DESIGN_OUTSIDE_VOICES_INPUT='{"designOutsideVoices":{"status":"<clean|issues_found>","source":"<source>"}}'
printf '%s' "$DESIGN_OUTSIDE_VOICES_INPUT" |
  bun ${PARAX_ROOT}/bin/parax-review-log.ts write-design-outside-voices || exit $?
```

同一个 Review Log parser、canonical serializer、原子 writer 与严格 reader 接受上述五字段形式，或带合法 `plan` 的六字段形式；PDR 调用始终传入正式 Plan。该命令的业务输入仍只有 `designOutsideVoices.status` 和 `designOutsideVoices.source`，调用方提供的真实 Plan 参数决定是否绑定。写入成功后消费 writer 的严格回读结果；日志失败时保留已取得的建议、报告失败并停止当前发布流程。日志只是审计资料，建议本身通过本轮上下文进入提案。

#### Design Shotgun: Context, Concepts and Current-page Input

入口先执行共享前言和图片后端与浏览器检查（`DESIGN_SETUP`），读取 `PRIOR_DECISIONS`（读法与第三节相同），不读取 Prior Learnings（gstack shotgun 不读取），再区分新的视觉探索、以原图为依据的改进，以及 Existing Design Inputs 中的 Revisit。三者都可独立运行。新探索与原图改进先取得五项上下文：谁使用、要完成的任务、当前实现、进入和离开页面的用户流、空/加载/错误/长内容等边界状态。读取现有页面与组件、通过 `system check` 消费根 `DESIGN.md`，并按 Design Consultation 相同的方式读取上游 Plan 背景（对应 gstack shotgun Step 1 自动读取 office-hours 产物）；已有批准输入按上文 strict reader 和实际 PNG 顺序消费。已有资料预填，补问最多两轮，随后明示仍未确认的假设；准确输入、生成数量和费用确认仍是生成前必需的决定。默认遵守既有系统，用户明确同意的偏离进入所有相关 briefs。

在 `exploration` Section 中、写任何方案概念或 brief 前展开共享 `UX_PRINCIPLES`，按页面主要任务、信息层级、交互状态和用户流使用这些规则。`taste show` 在概念形成前读取。每个概念明确名称、主要布局和与其他概念的差异；每个方案的字体家族、配色和布局都必须不同，两个方案互换标题后仍能明显分辨，过于相似时重做较弱的一个（gstack `design-shotgun/SKILL.md.tmpl` Step 3a）。每个最终 brief 完整包含 screen、产品任务、内容和主行动、布局、响应式、字体、语义颜色、交互状态、无障碍与 motion、固定约束以及本方案的差异。把本轮数量、原标签和完整 briefs 一起确认；用户增减或修改概念后先更新并确认列表，再开始生成。

用户明确表示“改进现在这个页面”时，先取得准确页面 URL 或用户提供的准确原图。使用运行中页面时，使用入口开头 `parax-browser.ts status` 的结果，可用时 `goto "<exact-current-url>"`，消费 snapshot 确认当前页面和状态，再截图。浏览器截图先写入其既有受管路径，成功后复制到本次设计目录的固定输入 `current.png`：

```bash
bun ${PARAX_ROOT}/bin/parax-browser.ts screenshot "<exact-browser-input-png>" || exit $?
cp -- "<exact-browser-input-png>" "$_DESIGN_DIR/current.png" || exit $?
```

`<exact-browser-input-png>` 使用 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/browser/design-current.png`。复制后实际读取 `$_DESIGN_DIR/current.png`，确认文件可读且画面确实对应本次目标；命令失败时旧同名文件不是本次截图。用户直接提供图片时，先读取其准确路径；若该输入 PNG 与本轮 `variant-<LABEL>.png` 目标重合，生成前先复制到 `current.png` 并读取副本，保留与目标分离的原图。该路径从用户明确选定的输入得出，不从目录残留图片自动选择。

画面分析必须来自实际图片内容，包括总体布局、可见内容、层级、颜色、字体特征、间距和对齐，以及用户要求保留与修改的部分。不能确定的精确字体和数值按观察或待确认项表达。把分析内容本身连同原图准确路径、明确修改要求和保留约束写入每个完整 brief，再展示并确认最终 briefs；只写一个图片路径不算完成原图消费。原图读取或分析不能完成时停在输入步骤，让用户提供可读图片或明确选择新的文字探索，不把文字猜测称为已经分析的截图。

这条链按上游 `evolve` 的“实际截图分析 → 分析加修改要求 → 生成新图”执行。Claude 宿主继续通过 `parax-design.ts imagegen --brief <complete-text> --output <exact-path>`，由 `execCodexImagegenToStdout(prompt, outputPath, repoRoot)` 将完整文本交给 Codex `$imagegen`；Codex 宿主用相同完整内容调用当前 `$imagegen`。送入生成步骤的是已经读取原图得到的具体分析，不假定路径文字本身会成为图片附件。所有方案都以这份实际原图分析为基础，保留既有布局结构并施加各自确认的修改；用户明确要求改变结构时以该决定为准。

原图获取成功后，当前一轮保持同一输入和画面分析。重新生成在该分析、原 briefs 与已确认反馈上更新要求，仍使用当前原标签和相同 Board reload 链；不重新截取已经变化的页面或把某张新方案自动当成原图。用户明确更换原图时重新执行原图读取、分析和 brief 确认，再生成。`current.png` 和浏览器输入截图不进入 `compare --images`、ratings、批准或 Approved Mockups。Revisit 在首次比较时直接检查用户确认的已有图片列表；用户随后要求重新生成时，先确认这些图片的参考用途和完整 briefs，再进入新生成或原图改进步骤。

浏览器不可用、页面不可达、需要登录、截图失败、复制失败或图片读取失败时，报告实际位置，保留已确认的上下文与 briefs，停在原图输入；用户可以提供准确图片、明确改选文字探索或停止。两轮上下文补问上限不会把缺失原图转换为已完成。生成后的检查、失败项处理、Board、Taste、批准和可选 Plan 写回沿用下文的公共流程；记录用户确认的长期决定（`CAPTURE_DECISIONS`）并完成共享 Learning 处理后，交付批准目录、准确 PNG、确认反馈及实际已发布的 Plan 路径（若有）。

Design Consultation 的根输出固定为项目根 `DESIGN.md`，标题为 `# Design System — <Project Name>`，二级章节依次为 `Product Context`、`Aesthetic Direction`、`Typography`、`Color`、`Spacing`、`Layout`、`Motion`、`Decisions Log`；最后一节的固定表头为 `Date | Decision | Rationale`。复用 `system check`、`system render`、`system write` 及 `lib/design-system-artifact.ts` 的语义输入、既有内容保护、原子发布和严格回读。

交给 `DESIGN_SYSTEM_STAGED` 的受管 JSON 沿用 `DesignSystemInput`：`project`、`product_context`、`aesthetic_direction`、`typography`、`color`、`spacing`、`layout`、`motion` 均为语义字符串，`decision` 只有 `date`、`decision`、`rationale`。TypeScript 的 `parseDesignSystemInput` 校验闭合字段和日期，`renderDesignSystemInput` 生成上述固定章节与决定表；正文由模型合并仍有效的既有内容和本轮已确认要求。各章节的内容覆盖如下：

| Section | Content supplied by the confirmed proposal |
|---|---|
| Product Context | product purpose, intended users, industry and product type |
| Aesthetic Direction | direction, decoration, intended feel and actual research references when available |
| Typography | display, body, labels, data and code uses; font-loading strategy and concrete type scale |
| Color | approach, primary/secondary/neutrals, semantic states, intended use and dark-mode strategy |
| Spacing | base unit, density and named spacing scale |
| Layout | layout approach, columns by breakpoint, maximum content width and hierarchical radius scale |
| Motion | purpose, easing, duration ranges and reduced-motion behavior |
| Decisions Log | date, confirmed decision and rationale; existing rows retained in order |

`system render` 使用 `DESIGN_SYSTEM_STAGED` 返回准确目标、完整预览和固定 sections。根模式最终确认该预览后，`system write` 消费同一语义输入：视觉路径通过 `DESIGN_APPROVAL_RUN_DIR` 提供准确批准目录，文本路径通过 `DESIGN_SYSTEM_TEXT_APPROVED=true` 提供明确文本批准，二者择一。这些变量只传递当前调用输入。writer 以五字段批准读取结果校验图片，保留 Decisions Log，写入后比较完整内容；不另设内容摘要确认或批准身份。project 是展示名称，按本轮确认内容渲染，不作为不可修改的身份字段。

视觉路径的顺序是：五字段批准严格回读 → 读取批准 PNG 的实际内容 → 将可确认的设计值与提案理由及产品上下文合并 → 展示完整文档并取得最终确认 → 只向选定目标发布。不能从栅格图片准确确定的字体名称、色值、间距或其他数值，先提出具体问题；经用户确认的值按确认决定写入，不称为图片中精确提取的事实。用户不确认最终文档时保留已完成的图片和批准，等待修改或停止，不写根文件或 Plan。文本路径直接以完整提案取得最终文档确认，不创建本轮图片批准、图片方向或 approved Taste。

根文件模式先通过 `system check` 判断现有文件，前述最终文档展示使用 `system render` 渲染相同语义输入；这就是一次最终文档确认，不重复询问已经确认的内容。两种输出的最终确认都列出全部决定，并标出用了默认值、没有经过用户明确确认的地方（gstack `proposal-and-preview.md.tmpl` Q-final）。确认后交给 `system write`；writer 的严格回读成功后，再通过 `system check` 消费正式结果，核对准确目标和完整内容与确认预览相同。现有文件不合法、writer 失败或回读不符时报告实际错误并停止，不宣布发布成功。视觉批准输入使用准确批准目录，writer 通过五字段 reader 核对选中图片；文本批准使用既有明确文本批准输入，不从批准文件取得调用方身份。原 Decisions Log 顺序及仍有效的内容保持。

Plan 模式只操作用户明确选定的准确 `PLAN_FILE`：`read-published` → `prepare-revision` 并保留返回的 `PLAN_TEMP` → `read-revision` → `replace-design-proposal` → `read-revision`；视觉路径随后用同一份严格批准及实际设计值构成 Approved Design Direction 输入，执行 `replace-design-direction` → `read-revision`；最终 `publish-revision` → `read-published`。文本路径不新增或替换图片方向，原有相关节点按既有 Plan writer 保留，不宣称它是本轮新视觉批准。Plan 提案输入沿用上文的 `DesignSystemInput` closed JSON，保存为 `DESIGN_PROPOSAL_INPUT` 并调用 `replace-design-proposal "$PLAN_TEMP" "$DESIGN_PROPOSAL_INPUT"`。该 CLI 经 `readDesignSystemInputFile` 解析，再用 `renderDesignSystemInput` 以快照中的既有 `proposedDesign` 为基础生成完整规范；`replaceProposedDesign(text, body)` 写入唯一 `## Proposed DESIGN.md` 节点，并用四个波浪号的 markdown 围栏封装设计系统，保持外层 Plan 二级结构。最终确认的内容包含该 Plan 仍有效的设计正文和按顺序保留的 Decisions Log，回读结果与此核对。

Approved Design Direction 使用现有非空正文输入，不使用设计系统 JSON。模型在受管临时文本 `DESIGN_DIRECTION_INPUT` 中写本次准确设计目录、`variant-<LABEL>.png` 完整路径、确认反馈和已确认的 typography/color/spacing 等具体设计值，合并仍有效的方向约束；不自行写 Plan 的二级标题。调用 `replace-design-direction "$PLAN_TEMP" "$DESIGN_DIRECTION_INPUT"`，由 `replaceApprovedDesignDirection(text, body)` 管理唯一 `## Approved Design Direction` 节点，`read-revision` 返回的 `approvedDesignDirection` 用于核对同一图片和约束。写入或回读内容与最终确认不一致时停止并报告差异，不发布未确认的替代内容。确认后只发布这个 Plan，不同时写根 `DESIGN.md`。

Design Shotgun 在本轮图片批准及 approved Taste 严格消费后，独立运行时用一次 AskUserQuestion 提供四个选项（gstack `design-shotgun/SKILL.md.tmpl` Step 6）：A 继续迭代，按用户的具体反馈回到公共生成与 Board 流程，重新完成反馈确认和批准；B 推荐 `/parax:design-html`，不自动调用；C 写回 Plan；D 结束。只有选择 C 才执行下述写回；即使此前把 Plan 当作背景读取，也不能视为获得写回同意。按已有选择规则明确唯一 `PLAN_FILE`，依次 `read-published`、`prepare-revision` 并保留返回路径、`read-revision`，再使用 `replace-mockups "$PLAN_TEMP" "$APPROVED_MOCKUPS_INPUT"`。输入是第十五节的 closed `{"mockups":[{"screen":"...","path":"...","direction":"...","notes":"..."}]}` 对象，包含保留、替换或经确认移除后的完整最终列表。它消费最新严格 Plan 快照，不用仅含本次图片的局部列表覆盖其他 screen；写后立即 `read-revision`，再 `publish-revision` 和 `read-published`。这项直接消费沿用既有 Plan 结构和发布流程，不改变 `/plan` 的其他业务。

### Taste Artifact and Wiring

Taste 的正式产物固定为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/taste-profile.json`，按上游 `bin/gstack-taste-update` 的正常更新结构对齐：

- 根字段为 `version`、`updated_at`、`dimensions`、`sessions`，`version` 为 `1`；
- `dimensions` 只有 `fonts`、`colors`、`layouts`、`aesthetics`，每一维包含 `approved` 和 `rejected` 两个数组；
- 每个偏好条目的字段为 `value`、`confidence`、`approved_count`、`rejected_count`、`last_seen`；
- 每个 session 的字段为 `ts`、`action`、`variant` 和可选 `reason`，`action` 为 `approved` 或 `rejected`，`variant` 保存准确图片路径；保留最近 50 条 session；
- TypeScript 在当前 action 对应的数组中按 value 不区分大小写查找或创建条目；approved 只增加该条目的 `approved_count`，rejected 只增加 `rejected_count`，并更新 `last_seen`，另一数组中的历史保留；
- 写入时 `total = approved_count + rejected_count`；approved 条目的 `confidence = approved_count / (total + 1)`，rejected 条目的 `confidence = rejected_count / (total + 1)`。两种 action 的权重均反映各自实际次数；
- `taste show` 按 `last_seen` 的经过周数计算 `confidence * 0.95^weeks`，只衰减读取结果，不改计数、不重写正式文件；写入更新以未衰减的已存计数重新计算 confidence，不能把读侧衰减结果写回；
- 历史偏好按衰减后的 `confidence * approved_count`、拒绝偏好按衰减后的 `confidence * rejected_count` 各自降序，每维各取前三项供提案参考；更新时，另一数组同值条目的总计数至少三次且已存 confidence 至少 0.6 时提示冲突，保留两边历史，由当前用户决定取舍。

例如同一值连续被明确拒绝一、二、三次且此前没有该条目，未衰减 confidence 依次为 `1/2`、`2/3`、`3/4`，拒绝排序权重依次为 `1/2`、`4/3`、`9/4`；approved 的对应序列相同。该公式不改变正式字段或数组结构。

ParaX 仍通过唯一设计 CLI 暴露 `taste show`、`taste approved <variant-path> [--reason <text>]` 和 `taste rejected <variant-path> [--reason <text>]`，由 `lib/design-taste.ts` 负责固定结构、解析、写入与回读。正式写入使用 TypeScript 原子 writer；文件缺失时按空 version 1 profile 读取，只读不创建文件；已有文件读坏时停止，不当作没有历史。`taste show` 返回经严格解析和读取时衰减的结果，供两个设计 Skill 在形成新提案或 briefs 前消费。已有偏好是需要说明的历史依据，当前用户决定优先；两者冲突时明确展示，不静默改变本轮需求。

正常 Taste 更新的业务输入是 action、准确 variant 路径和用户确认的可选 reason。仅当 reason 明确包含 `fonts: ...; colors: ...; layouts: ...; aesthetics: ...` 中相应维度时，解析实际提供的值并更新该维度；没有可提取维度时只记录本次 session，不要求用户补齐四维证据才能批准图片。reason 只保留用户确认的内容，模型不为提高权重补出维度。未选中、评分低、请求重生成或生成失败都不等于用户明确拒绝。Design Shotgun 在用户明确拒绝已展示的准确图片并确认对应 reason 后记录 `rejected`；拒绝记录不依赖另一张图片获批，也不创建图片批准。`approved` 则只在本轮最终图片批准成功并严格回读后记录，使用同一原标签对应的准确 PNG 和已确认的可选 reason。Taste 不从 PNG 或五字段批准文件自动推断未提供的偏好，不因只读取已有批准输入而追加 session。每次记录后通过 `taste show` 消费实际结果，再回到当前尚未完成的反馈循环、正式输出或交接。

批准写入或回读失败时，不进入依赖该批准的 approved Taste、设计系统或 Plan 写回；此前明确拒绝且已成功保存的 rejected 历史不回滚。任一 Taste 写入或回读失败时，保留已经成功的图片、批准及历史，报告准确失败步骤，不把 Taste 宣称为成功，也不继续当前循环或后续发布。设计系统或 Plan 发布失败时，保留已成功的前置产物，按各自受管 writer 的边界报告；不会为了后面的失败重做已成功的图片批准。

两个入口中断后重新运行入口，不从中途恢复，与第二十二节的重跑规则相同：已经成功的图片、批准、Taste、设计系统或 Plan 写入各自保持生效，重新运行时由各自的严格 reader 读取，Design Shotgun 可按 Existing Design Inputs 明确选用已有批准作为输入；已经确认成功的写入不重复追加。不增加 checkpoint、恢复队列或持久化恢复状态。

Plan Design Review 使用的其他共享 resolver 负责：

```text
BASE_BRANCH_DETECT
PRIOR_DECISIONS
PLAN_SELECTION_POLICY:plan-design-review
TODOS_POLICY:read
CODEGRAPH_PROBE
SECTION_INDEX:plan-design-review
SECTION:review-sections
ANTI_SHORTCUT
PRIOR_LEARNINGS
TASKS_SECTION_EMIT:plan-design-review
PHASE_TASKS_PUBLISH:plan-design-review
TODOS_POLICY:add
PARAX_REVIEW_LOG
CAPTURE_DECISIONS
REVIEW_DASHBOARD
PLAN_FILE_REVIEW_REPORT
CAPTURE_LEARNINGS
EXIT_PLAN_MODE_GATE
```

共享前言仍由 `scripts/resolvers/gen-preamble.ts` 的 tier 2 生成。主 Skill 消费既有的项目和宿主初始化、提问格式、Context Health、Completion Status 及上下文恢复提示；这些说明在进入 Phase 1 前展开。本 Skill 中断后的重跑规则采用第二十二节。

公共接线的具体职责和位置如下：

| Generator | Position | Consumption |
|---|---|---|
| `preamble/gen-ask-user-format.ts` | tier 2 preamble | 全部提问使用同一工具选择、格式、条件重试和等待规则 |
| `preamble/gen-context-recovery.ts` | tier 2 preamble | `CONTEXT_RECOVERABLE_SKILLS` 包含 `plan-design-review`、`design-consultation` 和 `design-shotgun`（gstack 前言级别 2 及以上都带，`scripts/resolvers/preamble.ts:103-104`），仅上下文不清楚时提示已有 checkpoint |
| `preamble/gen-context-health.ts` and `preamble/gen-completion-status.ts` | tier 2 preamble and completion | 进度、停止空转、实际完成状态；Plan Design Review 的报告退出规则指向共享 Exit gate |
| `gen-base-branch-detect.ts`, `gen-prior-decisions.ts` | Phase 1 before Plan selection | 依次取得基线和当前适用决定，各自保留其错误处理 |
| `gen-prior-learnings.ts` | Review Section start, after `ANTI_SHORTCUT` and before Pass 1 | 取得可复用 Learning 用于七项检查；读取失败停止 |
| `gen-plan-selection-policy.ts` | Phase 1 before `prepare-revision` | `plan-design-review` 模式使用第三节的固定选择顺序、完整严格 Plan 快照和缺 Plan 出口 |
| `gen-todos-policy.ts` in `read` mode and `gen-codegraph-probe.ts` | Phase 1 before system audit | TODO 严格结果及仓库取证方式进入本轮审计 |
| `gen-tasks-section.ts` | Phase 4–5 | 从 finding 生成单独任务输入；正式 Plan 发布并回读后才发布和读取任务产物 |
| `gen-todos-policy.ts` in `add` mode | Phase 5 after phase tasks | 使用此前用户批准的单项输入，消费返回的 ID、state 和 changed |
| `gen-parax-review-log.ts` | Phase 6 after Completion Summary | 消费冻结数字，生成第二十节的 `write-plan-design-review` 调用、固定评分字段和状态规则 |
| `gen-capture-decisions.ts` | Phase 6 after Review Log | 使用通用长期决定门槛；写入失败后继续位置是 Dashboard，而不是跳过报告直接结束 |
| `gen-review-dashboard.ts` and `gen-plan-file-review-report.ts` | Phase 6 after Decision Log | 一次 `render-report`、原样显示 Dashboard、消费同一 reportPath 发布并回读 |
| `gen-capture-learnings.ts` | Phase 6 after Review Report | 使用本 Skill 名称和共享经验门槛；成功后或没有可记录内容时进入 Handoff |
| `gen-exit-plan-mode-gate.ts` | after Handoff and Section self-check | 检查本轮日志、报告生成、显示、发布及严格回读后结束 |

表中 generator 路径均相对 `scripts/resolvers/`。`scripts/resolvers/index.ts` 把各 token 的参数交给对应 generator；Plan selection 的模式分派和 Context Recovery 的 Skill 名单必须实际覆盖本 Skill。Plan reader 的返回字段以共享 TypeScript 严格快照为准，包含第十五节的 `approvedMockups`；生成块消费完整对象，不单独重建快照。涉及本 Skill 的 Completion Status 页脚沿用唯一 Review Report 和 CASE 前位置的规则。

`REVIEW_DASHBOARD` 调用一次 `render-report "$PLAN_FILE"`，接收完整 `REVIEW_OUTPUT` 并显示 `dashboard`；`PLAN_FILE_REVIEW_REPORT` 只消费其中的 `reportPath` 完成 Plan 修订发布。`EXIT_PLAN_MODE_GATE` 检查本轮日志写入、该次报告生成、Dashboard 显示和报告发布是否完成。这些职责通过现有共享分支实现，本阶段按表中顺序接入。

Section manifest 是 passive registry，只声明 `id`、`file`、`title` 和 `trigger`。Claude 在 trigger 位置读取外部 Section；Codex 把同一 Section template 内联。两种宿主产物包含相同业务阶段、检查、输出和门禁。

Section 生成沿用主 Skill 的生成上下文，包括 Skill 名称、preamble tier 和当前宿主；不把 `sections` 目录当作另一个 Skill。主模板与 Section 使用同一套动态块解析流程。Codex 内联 Section 后继续展开其中的动态块；未知或未完成展开的占位符使生成失败，不作为正文发布。Claude 的主 Skill 和外部 Section 都纳入生成产物的新鲜度检查。

宿主实现差异体现在图片调用、图片读取、Board 打开方式、Section pointer/inline 和可选独立建议。同一 Skill 的目录、正式字段、确认和发布规则保持一致。Plan Design Review 与 Design Consultation 在 Claude 宿主分别提供后置检查和提案前建议，在 Codex 宿主省略这些可选步骤；PDR 的两种宿主都执行完整七项检查。

两个设计入口的动态位置固定如下，Section trigger 与实际主模板位置一致：

| Entry | Owning template or Section | Ordered execution |
|---|---|---|
| Design Consultation | main → `intake-and-system` | shared preamble, image-backend and browser check, Prior Learnings, Prior Decisions → upstream Plan context and output target → exact project/system reads → product and research choices → memorable characteristic → Taste (read only) → optional research |
| Design Consultation | main after intake, before `visual-and-publication` | `DESIGN_OUTSIDE_VOICES` with Consultation context and medium reasoning on Claude; then the proposal Section |
| Design Consultation | `visual-and-publication` | complete proposal with the design knowledge rules → requested drill-downs → preview confirmation → shared visuals shown in chat before the Board → approved image values → final document confirmation listing defaults → selected publication → Capture Decisions → Learning and exact-path handoff |
| Design Shotgun | main → `exploration` | shared preamble and image-backend and browser check, Prior Decisions → exact input/Revisit choice → five context items, system and upstream Plan context reads → Taste and `UX_PRINCIPLES` before concepts → actual source-image analysis when applicable → confirmed briefs and count |
| Design Shotgun | `feedback-and-approval` | shared generation or confirmed image reuse → checks → images shown in chat → Board/feedback → confirmed rejection Taste when applicable → final approval read → approved Taste → next-step question (iterate, design-html, Plan writeback, done) → Capture Decisions → Learning and exact-path handoff |

`UX_PRINCIPLES` 由 `scripts/resolvers/gen-design-runtime.ts` 中的 `genUXPrinciples` 生成并在 `scripts/resolvers/index.ts` 直接注册，内容采用第一节的 User Behavior Rules，保持同一份自然语言规则。PDR 在主模板原 User Behavior Rules 位置展开，Shotgun 按 `design-shotgun` 父上下文在 `exploration` 的概念前展开；两处生成同一正文。浏览器步骤直接复用 `parax-browser.ts status/goto/screenshot/snapshot`；Consultation 根据实际研究能力继续已有资料提案，Shotgun 当前页面路径需要真实截图后才生成。两个入口的 Claude frontmatter 包含实际使用的 Bash、Read、Glob、Grep、Write、AskUserQuestion；Consultation 另包含 WebSearch 与 Agent，以覆盖研究和可选独立建议。Codex 继续按共享宿主构建规则生成工具能力与内联正文。第一节的 Page Type Rules、Hard Rejections、Seven Litmus Checks、AI Slop Blacklist 由一个共享生成器给 PDR 主模板和 Design Review 展开，与 gstack 同一个 `generateDesignHardRules` 两处共用相同（`scripts/resolvers/design.ts:730–785`）：把 PDR 主模板现有静态正文（`skills/plan-design-review/SKILL.md.tmpl:56–108`）原样移入，PDR 生成结果不变；Review 侧见 design-html-review 合同第 5.6 节。待改代码。Design Consultation 和 Design Shotgun 补上 /plan 合同第十二节留给“其余 Skill 在核对到它们时处理”的两步（`plan-doc.md` 第 407、412 行）：gstack 这两个 Skill 的前言都会读最近 5 条有效决定，并在出现长期决定时记一条（`scripts/resolvers/preamble/generate-context-recovery.ts:32-43`）。两个入口开头展开 `PRIOR_DECISIONS`，读法与第三节相同；主产物发布并严格回读后（Consultation 在根 `DESIGN.md` 或 Plan 发布后，Shotgun 在批准和可选的 Plan 写回后）展开 `CAPTURE_DECISIONS`，只记录用户确认、会约束以后工作的长期决定，没有就不写，写入失败如实报告，不影响已发布的产物。现有 `scripts/resolvers/gen-capture-decisions.ts:36–38` 的开头只写了“发布 Plan 之后”，给不发布 Plan 的入口改成“主产物保存之后”的说法，命令和字段不变；design-html 和 design-review 同样处理，见 design-html-review 合同第 8 节。待改代码。

固定结构、命令、字段、状态和标题使用英文。用户提供和动态生成的语义正文跟随用户语言。

---

二十六、测试合同

获得测试授权后，运行 Plan Design Review 从进入到退出的定向矩阵，以及第二十五节已纳入的 Design Consultation、Design Shotgun 共享生产与直接消费。前者包括实际消费的共享输入、Plan reader/writer、设计产物、阶段任务、TODO、Review Log、Dashboard、Report、上下文恢复和生成接线；后两者覆盖各自生成版入口、产品与设计输入、可选研究、提案前独立建议、原图分析、概念前规则、共享设计命令和批准后的 Taste、设计系统及可选 Plan 写回。Handoff 验证当前 Skill 实际显示的推荐与准确路径。

免费测试必须证明：

| Area | Evidence |
|---|---|
| Plan selection | exact selection order, strict read and one staged revision |
| Skill entry | exact frontmatter, preamble tier, runtime tool set and `Agent` availability for the optional Claude subagent |
| Shared context | PDR base branch and applicable Prior Decisions run before the first business question, and Prior Learnings run at the Review Section start before Pass 1; Design Consultation reads its shared Prior Learnings before its first input question and Design Shotgun reads none; both design entries read Prior Decisions at entry; Decisions keep best-effort reading, Learning errors stop; TODO consumes only strict content/open/completed results; CodeGraph distinguishes current, stale, age-unknown and unavailable evidence |
| Shared questions and context recovery | tier 2 resolves the host question tool and includes this Skill and both design entries in Context Recovery; a possibly displayed question stays pending, interactive prose waits, and missing confirmation cannot become approval; validated checkpoints only supply context; completion uses the existing status protocol |
| Rerun | interruption before Plan publication reruns with a new revision and same-day directory reuse, while earlier image, approval and optional-check writes remain; after publication, missing phase tasks, TODO, Review Log and Report are completed; task exact retry returns the same artifact and TODO exact retry preserves the existing item; completed Review Log, Decision Log and Learning writes are not repeated; no checkpoint or persistent recovery state is added |
| UI scope | UI path and no-UI hard exit |
| System audit | Plan, repo, DESIGN.md, TODO and prior reviews are read before assessment |
| Design assessment | initial score, DESIGN.md status, reuse, targets and focus gate |
| Design rules | core principles, user behavior, page classification, hard rejections, seven litmus checks, AI Slop blacklist and priority order are all present |
| Artifact location | project slug `designs/<screen>-<date>/` only, including same-date replacement semantics |
| Partial image replacement | a successful A write remains when a later direction fails; an older Plan referencing that exact path observes the new bytes; old approval fields and retained hosted HTML do not prove old disk-image contents; the remaining workflow reports changed files and follows the existing failure choice |
| Visual variants | A uses the original brief, B is bolder, C is calmer; each direction has a successful current generation result written to its exact PNG path; all three directions complete before image checks and Board publication, and a pre-existing same-name file alone is not generation-success evidence |
| Image backend | Claude reaches Codex `$imagegen` through `parax-design.ts imagegen`; Codex uses the current `$imagegen`; both preserve the current Codex authentication boundary |
| Public design surface | every ParaX design command used by this Skill is a `parax-design.ts` subcommand |
| Image checks | every variant uses `pass` and `issues`; a skipped unavailable check is non-blocking and carries an explicit warning |
| 10/10 example | a below-7 dimension offers one optional image at `${TMPDIR:-/tmp}/parax-ideal-<dimension>.png`; it is shown through Read and never enters `designs/`, Approved Mockups or approval |
| Board loop | `compare --serve`, two stdout result objects, stderr Board URL, automatic browser open, Large/Grid, 1–5 ratings, comments, More like this, regenerate, submit, HTTP reload and fallback; feedback is saved before `received:true` and the `done` or `regenerating` transition; the page shows success or regeneration only after that response, otherwise displays the submitted input for copying into the current conversation; regeneration progress uses two-second polling, refreshes the same page on `serving`, and stops at the 150th wait tick or on connection failure |
| Board daemon | one daemon per project, 50-board cap and one active Board per directory; initial attach, concurrent-start waiting, locked recheck and post-spawn confirmation all verify the expected version; active-version conflicts preserve the existing daemon; a received response with a missing or invalid active count stops instead of being treated as zero or no response; a missing discovery file follows first startup, while an unreadable or malformed existing file stops without replacement |
| Board idle timing | successful publication, feedback save and reload each restart the idle timer and clear extension count; page GET and progress reads do not; 24 hours without active Boards exits, while active Boards permit four one-hour extensions within that uninterrupted idle period; recent successful activity prevents a shutdown based solely on total daemon age |
| Board replacement | every successful `compare --serve` returns a new Board displaying the exact supplied image bytes, including explicitly confirmed reuse, not just a different ID; same-directory publication invalidates all previous Boards, including submitted Boards and Boards left active after chat approval; other-directory Boards and all design files remain unchanged by replacement; replacing an active Board at the 50-board cap succeeds without extra capacity or unrelated eviction; pre-publication HTML read or validation failure preserves the existing Board and reports failure; missing successful publication response never becomes an old-Board success result |
| Expired Board requests | feedback and reload requests from replaced Boards fail before writing, including requests paused while queued or reading the body; neither submitted nor pending current feedback can be overwritten by an expired request; rejected requests leave existing files unchanged; current-Board submission before final completion and same-ID regeneration/reload retain their existing behavior |
| Submitted Board feedback | after one page successfully submits a final choice, another page submitting a final choice or requesting regeneration receives HTTP 409 with the specified error instead of `received:true`; requests already queued or reading their body recheck `done` before writing; rejected requests preserve both feedback files and Board state, and the page displays the rejection without entering success or regeneration; the shared daemon applies this rule to every Board, while submission and regeneration before final completion and existing reload behavior remain unchanged |
| Board reload | successful reload preserves the Board ID, URL and existing HTTP JSON shapes; default reload does not open a browser; the explicit `--open <board-url>` call opens that exact URL only after confirmed reload success, including when page polling has stopped or regeneration follows direct chat feedback; reopening the URL must return the new embedded image bytes, not merely a recorded opener invocation; path validation or HTML read failure preserves hosted HTML and state; a missing response remains unconfirmed; neither failure opens a browser, retries or publishes another Board; an opening failure or interruption after confirmed reload success preserves that success and supplies the exact URL without another reload |
| Feedback schema | final Submit requires one selected current-list direction, exactly A/B/C for PDR; pending feedback always includes `preferred`, using a selected current label or `null` when no direction is selected; regeneration is allowed without a selection and may repeat until final submission or user stop; submitted and pending feedback use their fixed fields; current-Board pending feedback is consumed once |
| Feedback reader | TypeScript receives the exact target directory and returned Board id; current submitted feedback takes precedence over current pending feedback; pending feedback with `preferred:null` returns the complete object and enters regeneration, not the no-feedback path; other-Board files remain unchanged and are ignored; absent current feedback returns JSON `null`; read and parse failures stop; same-directory re-review does not consume the previous Board’s submission, and ten targets each use their own directory and returned Board id |
| Approval | the PDR caller confirms its A/B/C choice before passing a managed closed JSON input file passed to `approval write <design-dir> <input.json>`; TypeScript derives date and branch, validates the selected image, atomically writes and strictly re-reads the exact design-directory `approved.json`; the current Skill consumes `approval read` and merges the same image path, direction and confirmed constraints into Approved Mockups |
| Board failure approval | server startup failure shows the actual variants and obtains the choice through AskUserQuestion; user-confirmed chat input uses the same closed approval input, writer and Approved Mockups publication as the Board path, without requiring a feedback file |
| Direct feedback approval | when the reader returns JSON `null`, an explicit choice in the user's direct response goes through the same final confirmation, approval writer and Approved Mockups publication; an unclear response keeps waiting and does not create approval |
| Optional design checks | Claude asks once; rejection writes no extra row; acceptance launches Codex and an independent Claude subagent together when Codex is available, and only the Claude subagent when Codex is unavailable or not installed; Codex uses the repository root, read-only sandbox, high reasoning, cached web search and a 300000ms timeout, with actual stderr handling; both outputs are shown under their fixed CODEX SAYS and CLAUDE SUBAGENT headings; both dispatched results reach a terminal outcome before synthesis; scorecard cells come from actual outputs and distinguish agreement, disagreement and insufficient information; one `design-outside-voices` row is appended to the same Review Log for two, one or zero available results, including an accepted request when Codex is unavailable, whose source is `subagent-only` when the Claude result is usable; actual findings produce `issues_found`, otherwise `clean`, and `source` records which results were available; Codex host omits the step |
| Seven passes | all passes run; Passes 1–6 are scored and Pass 7 records resolved and deferred decisions with the fixed DECISION NEEDED table; one finding per question, including gaps with an obvious fix; accepted Plan changes follow the user's decision; zero-finding evidence; reruns re-rate Passes 1–6, use quick checks at 8+ and full checks below 8 and for Pass 7 |
| Post-pass update | changed design triggers one regenerate decision; keeping current mockups preserves the approved image and direction, merges confirmed final constraints into Notes without losing still-valid constraints, and does not regenerate or reapprove the image |
| Plan fields | accepted decisions enter existing Plan fields; confirmed out-of-scope design items each retain a one-line rationale in `nonGoals`, while decisions still needed before implementation remain in `openQuestions`; reuse identifies existing DESIGN.md, UI patterns and components; still-valid existing field content is preserved |
| Approved Mockups | one four-column section with exact approved paths; complete-list publication preserves untouched screens, replaces newly approved screens, permits confirmed Notes-only updates while preserving screen/path/direction, and removes a record only after explicit confirmation |
| Plan association | exact image paths and text constraints only; internal Board identity stays outside the Plan |
| Plan writers | each accepted decision updates only affected base fields in the same `PLAN_TEMP`, preserves still-valid existing content, strictly reads after every writer, and publishes the complete revision atomically once before downstream outputs |
| Phase tasks | the closed task input remains private until the formal Plan publishes; standalone publication writes one independent strict JSONL artifact without changing the Plan task node; P1/P2/P3 retain the stated implementation priorities without making design review a shipping gate, and tasks derive only from actionable findings; both effort fields are required and use the shared `ImplementationEffort` format and `isImplementationEffort` validation on input and strict readback; displayed and published human/CC values remain unchanged; zero tasks still publish the phase-complete record |
| Completion Summary | the gstack rows and value shapes are shown, with Design Assessment in place of Step 0; initial/final scores, decisions, unresolved, TODO proposal and mockup counts are frozen before the Review Log write; design-complete requires Passes 1–6 at 8+ and includes the post-implementation `/parax:design-review` visual-QA reminder |
| TODO | each proposed deferred item gets its own decision within the corresponding finding before that review pass finishes; Build enters the same staged Plan and existing checks/rerating before the single post-pass, and final task input includes the accepted work; answered choices are not asked again; Add and Skip retain their meanings; approved Add inputs use the shared schema and stable sourceKey, run after phase-task readback, and return ID/state/changed; Skip writes nothing, and completed history is not current work |
| Decision and Learning | durable user-confirmed decisions are captured after Review Log and their active snapshot is read; Design Consultation and Design Shotgun capture them after their main artifact is saved, with the non-Plan wording when no Plan is published; a failed Decision write is reported while completion continues; reusable Learning is captured after Review Report with the current Skill name and shared evidence/confidence rules, and a failed Learning command stops |
| Review Log | fixed Plan Design Review field set and `clean|issues_open` rule; accepted optional design checks append one `design-outside-voices` row to the same branch ledger with fixed `clean|issues_found` and source derivation; the row remains audit-only |
| Dashboard/Report | one `render-report` call strictly reads and filters the Ledger once, returns the generated `dashboard` and verified temporary `reportPath`, displays the Dashboard before publishing that report, and does not reread the Ledger during publication; latest seven-day rows, score findings, final unresolved status, Outside Voice from the latest `plan-review` or `plan-eng-review` record, and no `design-outside-voices` row |
| Shared report summary | the current Skill consumes the shared multi-review summary; a clean design review does not hide other unresolved Plan decisions; a missing Eng Review produces the configured reminder without changing any review's own status or requiring another Skill to run before the current review can finish |
| Handoff | the current Skill shows exact Plan, approved-image and phase-task paths, asks one next-step question listing only the applicable options (Eng Review or Plan Case by `skip_eng_review`, Plan Review only for fundamental direction gaps, Design Shotgun, Design HTML, end), then completes the gstack-aligned Section self-check and Exit gate |
| Dynamic generation | `DESIGN_SETUP` expands after the UI scope gate and before Design Assessment, and at the start of both design entries; `DESIGN_SHOTGUN_LOOP` and `DESIGN_OUTSIDE_VOICES` expand at their fixed Phase 3 positions; all come from `gen-design-runtime.ts`; Claude uses the Section pointer and optional dual checks, while Codex inlines the Section and omits `DESIGN_OUTSIDE_VOICES`; Section generation inherits the parent Skill context and uses the same resolver path as the main template; inlined nested blocks fully expand, unknown or unresolved placeholders fail generation, and freshness checks cover both the main Skill and Claude Section outputs |
| Shared design callers | generated Design Consultation and Design Shotgun commands reach the same setup, image, Board, feedback and five-field approval implementation; the common block receives each caller's confirmed briefs, directory and variant list without requiring Plan Design Review context or post-approval steps; both callers read Taste before proposal or briefs; only Shotgun records a confirmed explicit rejection and the final approval, and neither PDR nor Consultation writes Taste; Consultation and Shotgun show checked images in chat before the Board, while PDR does not |
| Shared variant counts | PDR and Consultation require exactly A/B/C; Shotgun defaults to 3 and accepts confirmed integer counts 1 through 8; zero, negative, fractional and over-limit requests do not silently clamp or start generation; a three-style helper does not cap Shotgun at 3 |
| Variant image identity | compare uses the label in each exact variant PNG filename, not input position; eight-image and reordered-input Boards retain all labels across Large/Grid, ratings, comments, more-like actions, approval and selected image bytes; duplicate, invalid or absent paths fail before Board publication |
| Partial variant list | an A/C success with a failed B and an older B PNG requires fixed-three callers to stop or regenerate; only explicitly confirmed Shotgun removal permits an A/C Board, with A/C feedback and approval of the exact C PNG; no silent relabeling or residual-file inclusion; regeneration/reload keeps the retained labels and an empty list cannot publish |
| Shared feedback validation | TypeScript accepts one through eight A–H rating keys and checks cross-field label membership; the generated caller compares the strict feedback label set to its retained Board list before consuming it; wrong-list feedback stops even when a matching old PNG exists; PDR and Consultation cannot use extra shared labels to bypass their three-image rule |
| Shared artifact inputs | path discovery finds the screen-date and design-system-date directories, lists at most five reverse-path candidates and strictly reads approval before display; Shotgun consumes the explicitly selected approval and actual PNG; both entries read the upstream Plan only as context through the standalone selection, and no Approved Mockups image becomes a generation input; missing selected input or malformed existing input stops |
| Shotgun revisit | the chosen directory's actual PNGs are read, checked and shown with original labels; the user confirms the exact nonempty reuse list before a new Board publication; old approval does not prove a prior image set was restored; simple input reuse does not write approval or Taste |
| Consultation publication | strict visual approval precedes actual-image value consumption; uncertain numeric or font values require confirmation rather than invented extraction; final document confirmation lists all decisions, flags unconfirmed defaults and precedes publication; root mode consumes system check/render/write/readback and compares the exact target and complete confirmed content; Plan mode reads before revision creation, reads after each proposal/direction writer and reads after publication; text-only does not create image approval, a new image direction or approved Taste; cancelled confirmation preserves prior successes without publishing a document |
| Shotgun publication | final approval records the exact image and feedback; Taste consumes the confirmed action and image; the final next-step question offers iterate, design-html, Plan writeback and done; Plan writeback runs only when chosen and uses the closed complete mockups object, preserving other screens and using the actual shared writer signatures |
| Taste artifact | upstream-aligned fixed fields, exact variant path and optional confirmed reason; missing profile is an empty read without creating a file; only explicit confirmed rejection records rejected, independently of another image approval; unselected, low-rated, failed or regenerated variants do not imply rejection; approved requires strict image-approval readback; no extracted dimensions still records a session; input reuse does not append history; malformed existing data stops |
| Taste weight | one, two and three same-value rejections produce raw confidence 1/2, 2/3 and 3/4 and positive increasing rejected weight; approved retains the corresponding sequence; counts update only the action bucket with case-insensitive value matching; opposite history remains and the existing three-observation/0.6 conflict threshold can be reached from either action; each dimension ranks by its own decayed confidence times action count; read-time weekly 5% decay changes neither disk bytes nor counts; sessions retain only the latest 50 |
| Shared caller failures | source-intake failures stop the source-dependent path while optional research reports actual evidence and continues; approval failure blocks dependent approved Taste and publication while preserving earlier rejected history; Taste failure stops the current loop or publication and preserves prior successes; DESIGN.md or Plan failure preserves successful prior artifacts; a rerun keeps successful writes and reads them through the strict readers; independent runs need no Plan; missing evidence reports NEEDS_CONTEXT and unconfirmed writes are not replayed |
| Shared no-image exits | the image-backend result is reported at each entry's start; unavailable imagegen or an explicit text-only request leads PDR to its full text review and Consultation to final proposal confirmation without image approval; Shotgun stops at the unfinished visual step; only server startup failure with checked actual images permits the common chat-choice path |
| Shared host generation | all three Skills use the registered shared design blocks through their actual main/Section entry points; Claude pointers and Codex inline outputs preserve each caller's wiring order; generation freshness and isolated installation cover all affected main, Section and host metadata outputs |
| Consultation intake and research | root mode completes without a Plan; the current-branch Plan is read as context through the standalone selection when present, and a directly supplied Plan uses read-published; product and research questions are prefilled; existing-system adjustment/redirection/cancel preserves the file until final publication; research=yes searches 5–10 products, uses the entry's browser status and inspects 3–5 accessible sites with real screenshots and snapshots; no-research skips network actions; unavailable search/browser, blocked sites, individual failures and fewer actual sources are reported without invented observations |
| Consultation proposal timing | optional advice is offered after context/research and before the full proposal; Claude dispatches available checks together using medium reasoning, cached web search, read-only and 300000ms, and runs only the Claude subagent when Codex is unavailable; accepted zero/one/two results derive the real source; refusals and Codex host omit it; actual agreement and alternatives enter the proposal, adjustments recheck coherence, and confirmed briefs for one screen in the original, bolder and calmer directions precede three-image generation |
| Standalone advice audit | generated root invocation passes no Plan and writes the exact five-field design-outside-voices record; Plan mode and PDR pass a valid exact Plan and write six fields; closed stdin, parser, serializer, writer and strict reader agree; no Plan selection is imposed on root mode; journal failure stops publication, and completed writes are not repeated on rerun |
| Shared UX generation | UX_PRINCIPLES is registered and expands the same User Behavior Rules in the PDR main rule position and Shotgun exploration before concepts; both hosts fully expand it with the parent Skill context |
| Text-only post-pass | explicit text-only or unavailable-image paths only reconcile retained mockup Notes, or report no mockup when none exists; the post-pass does not restart image generation or require a new image approval |
| Shotgun context and rules | five context items are prefilled, missing-context questions stop after two rounds with explicit assumptions, and UX_PRINCIPLES plus Taste are consumed before concepts; concepts differ in font family, palette and layout; confirmed system exceptions, complete briefs and the valid count enter actual generated commands |
| Screenshot-to-brief consumption | browser status/goto/snapshot establishes the target; screenshot uses the existing browser directory, then copies to current.png; the actual image is read and its layout/content analysis plus requested changes appear in the actual imagegen prompt; a path-only prompt fails the consumption assertion; generation and regeneration retain the same source analysis and original labels, and changing source requires a new read and brief confirmation |
| Screenshot boundaries | unavailable browser, navigation/login/capture/copy/read failures stop source-dependent generation and preserve prior successes; a failed capture does not consume old same-name PNGs; a source PNG overlapping an output is copied and read before replacement; current.png and research screenshots stay outside Board, approval and Plan mockups; Revisit initially performs no generation and later generation first confirms its input and briefs |
| Consultation document input | system and Plan proposal semantic JSON use the exact DesignSystemInput fields and nested decision fields; the Plan proposal preserves its own existing Decisions Log inside the dedicated four-tilde fence, while Approved Design Direction uses nonempty semantic text with the exact approved PNG and confirmed values; both nodes are compared with the confirmed content after strict readback; render preview and write consume the same semantic input, with the exact target and complete content compared after publication; visual/text approval inputs are mutually exclusive; exact final headings, complete per-section content and existing decision order survive strict readback |
| Entry rerun | an interrupted entry reruns from its start; successful image, approval, Taste, system and Plan writes remain and are read by strict readers; completed writes are not repeated; no checkpoint or persistent recovery state is added |
| Production reachability | every new CLI, resolver, field and artifact has a production caller; every affected existing caller uses the current production signature and consumed schema |

生产 reachability 从三个已纳入入口的 Skill、生成器、CLI 和库的真实调用链计算，单元测试和 E2E 只提供验证证据。本轮新建或因改动造成断接的函数、参数、字段、子命令与文件，逐项确认是否仍有正式生产消费者；真实调用方的断接必须修复，由本次改动产生的孤儿连同专用测试一起处理。共享文件中与本次共享机制调整无关的其他既有业务保持原状。

两个设计 Skill 的定向验证必须从实际生成文本提取并执行对应命令，检查真实 reader/writer 的输入、退出码、产物字节和后续消费，而不只对库函数构造孤立输入。测试图片后端可用明确的免费替身，不能把替身结果报告为真实模型图片质量或认证验证。涉及本次改动的生产调用必须通过类型检查并与正式参数及字段一致；只通过 Plan Design Review 测试，不能证明本合同全部完成。

测试审计对应本矩阵的实际行为：新测试和辅助代码须有调用并产生有效断言；本轮修改或替换的测试继续覆盖相应输入、产物和失败出口。

免费测试先红后绿。变异测试先断言变异已生效，再证明对应门禁失败。

付费 E2E 只覆盖模型行为：

1. **No UI**：合法 backend-only Plan 走 hard exit；
2. **Finding floor**：三个独立设计缺口产生三次独立 AskUserQuestion；
3. **Zero finding**：完整 Plan逐项给出证据，不编造 finding；
4. **Text-only accepted change**：接受的决定写入允许的 Plan 字段；覆盖 finding 提出 TODO 后选择 `Build in the current Plan`，核对决定、写入、严格回读、相关检查和评分均在当前检查结束前完成，最终任务包含该工作；
5. **Post-pass update**：信息架构改变后询问是否更新 mockups；覆盖 TODO 选择纳入当前 Plan 的设计变化，验证唯一一次 post-pass 消费完成检查后的最终要求，不在其后重复提出已回答的 TODO 问题；
6. **Optional design checks**：Claude 宿主接受后同时取得 Codex 和独立 Claude 结果，两边返回后综合并写 audit-only 记录；Codex 宿主不出现该问题。
7. **Consultation proposal**：根模式无需 Plan，分别覆盖不研究和部分研究可用的资料说明，提案前独立建议进入具体选择；修改一项后重检整体搭配，最终确认前不发布。
8. **Shotgun image input**：用含可辨认布局和文字的输入截图，核对实际图片内容进入完整 brief、保留项和改进项进入生成请求，重生成仍消费同一原图分析；真实图片后端只在专门的窄 lane 中调用。

Finding floor 和 finding count 使用一个 finding 对应一次独立 AskUserQuestion 的测试方法。付费 E2E 不承担固定 TypeScript 机制的一条龙验证。

最终定向矩阵运行两轮：

- 两轮免费测试均为 0 fail、0 unexpected skip；
- 两轮付费 E2E 每个 lane 有非零断言、0 fail、0 unexpected skip 和 0 zero-hit；
- 失败时报告实际 lane、命令、exit 和错误。

测试隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。付费 Agent SDK E2E 保留真实认证边界。

---

二十七、实施范围

| Area | Responsibility |
|---|---|
| `/plan-design-review` Skill | Plan selection, audit, UI gate, visuals, seven passes, outputs and handoff |
| Review Section | seven passes, post-pass update, required outputs and summary |
| `/design-consultation` | product and system intake, optional research and proposal advice, complete proposal and adjustments, shared visuals, Taste, image values, selected publication and handoff |
| `/design-shotgun` | five-item context, exact input and Revisit, UX rules before concepts, source-image analysis, confirmed briefs, shared visuals, Taste and separately approved Plan writeback |
| Plan Writer | staged Plan updates, four-column Approved Mockups and strict publication |
| Design runtime | single public `parax-design.ts` entry and one shared implementation for all three callers: Codex `$imagegen`, caller-specific counts, stable PNG labels, visual directory, board, feedback and five-field approval flow |
| Design system and Taste | fixed upstream artifact structure, strict readers/writers and each caller's confirmed post-approval consumption |
| Phase Tasks | independent task JSONL publication from the durable Plan identity and closed task input |
| Review Log | Plan-bound PDR record and audit-only optional design-advice row; the advice writer binds a supplied Plan and otherwise records the root consultation on the same branch ledger |
| Dashboard/Report | display design score, decisions and unresolved status using the shared multi-review summary consumed by this Skill |
| Shared context and interaction | project evidence, question format, waiting, context recovery and completion status used by this Skill |
| Dynamic generation | templates, Section, resolvers and current hosts |
| Focused tests | deterministic matrix and narrow Paid E2E |

生产接线与本轮改动的孤儿审计从以下入口沿真实调用展开：

```text
skills/plan-design-review/SKILL.md.tmpl
skills/plan-design-review/SKILL.md
skills/plan-design-review/sections/review-sections.md.tmpl
skills/plan-design-review/sections/review-sections.md
skills/plan-design-review/sections/manifest.json
skills/design-consultation/SKILL.md.tmpl
skills/design-consultation/SKILL.md
skills/design-consultation/sections/intake-and-system.md.tmpl
skills/design-consultation/sections/intake-and-system.md
skills/design-consultation/sections/visual-and-publication.md.tmpl
skills/design-consultation/sections/visual-and-publication.md
skills/design-consultation/sections/manifest.json
skills/design-shotgun/SKILL.md.tmpl
skills/design-shotgun/SKILL.md
skills/design-shotgun/sections/exploration.md.tmpl
skills/design-shotgun/sections/exploration.md
skills/design-shotgun/sections/feedback-and-approval.md.tmpl
skills/design-shotgun/sections/feedback-and-approval.md
skills/design-shotgun/sections/manifest.json
scripts/resolvers/index.ts
scripts/resolvers/gen-preamble.ts
scripts/resolvers/preamble/gen-ask-user-format.ts
scripts/resolvers/preamble/gen-context-recovery.ts
scripts/resolvers/preamble/gen-context-health.ts
scripts/resolvers/preamble/gen-completion-status.ts
scripts/resolvers/gen-base-branch-detect.ts
scripts/resolvers/gen-prior-decisions.ts
scripts/resolvers/gen-prior-learnings.ts
scripts/resolvers/gen-plan-selection-policy.ts
scripts/resolvers/gen-todos-policy.ts
scripts/resolvers/gen-codegraph-probe.ts
scripts/resolvers/gen-design-runtime.ts
scripts/resolvers/gen-design-system-policy.ts
scripts/resolvers/gen-tasks-section.ts
scripts/resolvers/gen-parax-review-log.ts
scripts/resolvers/gen-capture-decisions.ts
scripts/resolvers/gen-review-dashboard.ts
scripts/resolvers/gen-plan-file-review-report.ts
scripts/resolvers/gen-capture-learnings.ts
scripts/resolvers/gen-exit-plan-mode-gate.ts
bin/parax-design.ts
bin/parax-plan.ts
bin/parax-phase-tasks.ts
bin/parax-review-log.ts
lib/plan-artifact.ts
lib/design-artifact.ts
lib/design-system-artifact.ts
lib/design-taste.ts
lib/design-board.ts
lib/design-daemon.ts
lib/design-daemon-client.ts
lib/design-daemon-state.ts
```

共享代码只修改 Plan Design Review 及第二十五节已纳入的 Design Consultation、Design Shotgun 直接生产消费所需的分支与字段；已经满足合同的公共入口直接复用。三个 Skill 的生成 `.md`、Section 和宿主产物与对应 `.tmpl` 同步。孤儿审计针对本次改动新建或造成断接的代码，按 Skill、生成器、CLI 和库的正式调用确认去留；有真实调用的函数先接通，不能当作孤儿删除。与本次共享机制调整无关的其他既有业务及其专用代码保持原状。

`/plan` 的其他字段、节点、文件命名、Supersedes 和新 Plan 发布流程保持不变。

本次对齐需要从生产文本中删除的内容，删除时同步处理只为它们存在的测试和生成产物：Review Section 开头“提出 finding 前用完整 Plan 核对、假想实现不构成缺口、歧义须导致不同用户结果”这一段（`skills/plan-design-review/sections/review-sections.md.tmpl:15-19`），合同和上游都没有，同节开头“只评当前需求、不自己编业务”的规则来自本合同开头的边界说明，保留；Phase 2 末尾“前提不足就停止”的规则（`skills/plan-design-review/SKILL.md.tmpl:241`）；PDR 主模板的 `## Same-run Continuation`（`skills/plan-design-review/SKILL.md.tmpl:302` 起）和 Shotgun Revisit 中的同轮继续句，改用第二十二节的重跑表；Handoff 中的 design-review 和 design-consultation 选项；Design Consultation 和 Design Shotgun 主模板的 Section self-check（gstack 这两个 Skill 没有自检）；Design Consultation 的 Existing Image References 与 Taste 写入；两个入口从 Plan 的 Approved Mockups 选择参考图片的输入；Design Shotgun 入口的 Prior Learnings。

### Upstream Alignment Map

本表核对 standalone 计划设计评审、Design Consultation、Design Shotgun 的入口到完成流程，以及它们实际使用的上游资料和共享机制。上游路径均相对只读参考 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`；合同位置指本文件前述章节。表中的“保留既定适配”指保留正文已有取舍，不是在本次对齐中新增替代业务。源码核对和合同补文不代表生产实现、生成产物或测试已经通过。

| Mechanism | Upstream evidence | Contract location | Alignment |
|---|---|---|---|
| Review target and output | `plan-design-review/SKILL.md.tmpl:33–59`：评审结果是改进后的 Plan，上游也允许其他明确目标 | 第一、三节：正式 Plan 与选择顺序 | 保留评审并改进 Plan 的目的；按既定范围只消费 `/parax:plan` 发布的正式 Plan |
| Entry and tool boundary | `plan-design-review/SKILL.md.tmpl:1–23、69–70`：frontmatter、工具集合和不开始实施 | 第一节：固定 frontmatter；第二十八节：实施限制 | 保留既定 tier 2、受管语义输入与 TypeScript writer；不把计划评审变成应用实施 |
| Context and audit | `plan-design-review/SKILL.md.tmpl:133–162`：Plan、提交、diff、CLAUDE、DESIGN、TODO、历史评审和 UI 判定 | 第三、四节：基线、项目决定、Learning、严格 Plan/TODO 读取、CodeGraph 和系统审计 | 同类证据在评估前读取；复用 ParaX 已有共享输入入口 |
| UI scope gate | `plan-design-review/SKILL.md.tmpl:133–162`：没有 UI 时不进入设计评审 | 第五节：分类证据与无 UI 出口 | 保留 UI 门；因 ParaX 已创建暂存修订，无 UI 时丢弃该修订，不发布评审产物 |
| Design principles and user behavior | `plan-design-review/SKILL.md.tmpl:93–131`；`scripts/resolvers/design.ts:1071–1157` 的 `generateUXPrinciples` | 第一、二十五节：设计原则与共享 User Behavior Rules 的生成和调用 | 保留设计技术含义，以普通、直接的技术语言表达；UX_PRINCIPLES 在 PDR 规则位置与 Shotgun 概念前由同一生成器展开 |
| Page rules, rejections and litmus checks | `scripts/resolvers/design.ts:730–785` 的 `generateDesignHardRules`；`plan-design-review/sections/review-sections.md.tmpl:38–48` | 第一节：Page Type Rules、Hard Rejections、Seven Litmus Checks、AI Slop Blacklist；第十一节 Pass 4 | 保留页面分类及对应规则；实际 mockup 也纳入检查；与 Design Review 共用一个生成器（第二十五节，待改代码） |
| Context pressure | `plan-design-review/SKILL.md.tmpl:128–131`；`plan-design-review/sections/review-sections.md.tmpl:3`：`Never condense, abbreviate, or skip any review pass` | 第一节：Priority Under Context Pressure；第十节：全部七项 | 优先级只决定注意力分配，不允许省略检查 |
| Initial assessment and focus | `plan-design-review/SKILL.md.tmpl:173–192`：初始评分、10/10 标准、DESIGN、复用和 focus | 第六节：Design Assessment | 保留先评估再等待 focus 决定的顺序；需求方向的根本问题在评审结束时按第二十四节推荐 `/parax:plan-review`，评审中途不停止 |
| Visual-first ordering | `plan-design-review/SKILL.md.tmpl:194–265`：默认视觉方案，允许明确 text-only，全部视觉选择先于七项检查 | 第二、八、九节 | 保留默认视觉和顺序；只把图片后端适配为既定 Codex `$imagegen` |
| Directory and fixed files | `plan-design-review/SKILL.md.tmpl:213–250`；`scripts/resolvers/design.ts:788–831` 的 `generateDesignSetup` | 第七节；第二十二节同日覆盖规则 | 保留项目设计目录、screen 加日期和固定文件；使用 ParaX 状态根及 slug |
| Three directions and generation success | `design/src/variants.ts:29–32、115–137、180–228`：原 brief、bold、calm，本次成功结果进入 `paths` | 第八节：A/B/C、本次实际成功、准确目标路径 | 保留三个方向和本次成功要求；旧同名文件不是本次成功证明 |
| Sequential generation | `plan-design-review/SKILL.md.tmpl:231–234` 要求逐张生成；`design/src/variants.ts:177–199` 内部实际交错启动 | 第八节：完成一张后再生成下一张 | 保留已定的真正串行生成，不照搬上游散文与执行之间的不一致 |
| Quality checks | `design/src/check.ts:44–55、65–85`：文字、元素完整、真实 UI；不可用时带 skipped 警告 | 第八节：每张图片的 `pass` 和 `issues`；第二十二节失败表 | 保留三项和非阻塞警告；按既定宿主读取实际图片，不更换图片 provider 或认证 |
| Optional 10/10 illustration | `plan-design-review/SKILL.md.tmpl:281–294`：低于 7 分时询问是否生成示例 | 第十节：临时 `parax-ideal-<dimension>.png` | 位置与上游相同，放在打分方法中；示例不成为正式批准图片 |
| Self-contained chooser | `design/src/compare.ts:20–49、633–638`：实际图片内嵌，但字母按数组位置分配；`scripts/resolvers/design.ts:940–949`：Board 用于选择 | 第九、二十五节：Comparison Board、实际原标签、Large/Grid、反馈控件 | 保留自包含 Board 和网页选择；明确修正删减或重排图片后的字母错配：按固定 PNG 文件名取标签，所有控件和批准使用同一原标签；正常路径不在聊天里再次询问选哪张 |
| Publisher and daemon | `design/src/cli.ts:151–175、341–363`：生成 HTML、连接 daemon、发布、打开 URL | 第九、二十五节：`compare --serve` 和两次 stdout 输出 | 按实际短发布进程与长期 daemon 对齐，不把 HTML 生成成功当成 Board 发布成功 |
| Same-directory publication | `design/src/daemon.ts:310–322` 拒绝同目录 active Board；`design/src/daemon-client.ts:199–205` 返回旧信息 | 第九节：新发布先校验、再替换全部同目录旧 Board | 保留既定修正：失败不返回旧 URL 冒充成功；其他目录不受替换影响 |
| Discovery and version checks | `design/src/daemon-state.ts:89–94、123–139`；`design/src/daemon-client.ts:96–169`：发现文件、health 和启动锁 | 第九节：六字段 discovery、全部连接路径版本检查 | 保留已确认差异：读坏停止、active 数量无效停止、每条连接路径都核对版本 |
| Capacity, idle time and shutdown | `design/src/daemon.ts:138–150、209–229、310–372`：容量、有效操作续期、24 小时和四次延期 | 第九节：50 个 Board、连续空闲、普通关闭与 active 冲突 | 保留连续空闲含义；同目录替换按既定规则先扣旧 Board，不额外占名额 |
| Feedback persistence and page state | `design/src/daemon.ts:375–421`：保存反馈后进入 `done` 或 `regenerating`，未按 `done` 拒绝后续反馈；`design/src/compare.ts:430–622`：成功响应和网页等待 | 第九、二十二、二十六节：保留成功顺序，写入前检查已有 `done` 状态 | 保留实际成功响应顺序和网页等待；已确认的有意修正是共享 daemon 拒绝 `done` Board 的后续反馈，让页面显示拒绝而非正在生成；反馈字段、读取优先级和 reload 行为不变 |
| Current feedback selection | `design/src/daemon.ts:388–399` 附加 `boardId`、`publishedAt`；`scripts/resolvers/design.ts:951–965` 仅按文件存在读取 | 第九节：`feedback read <design-dir> <board-id>` | 保留既定当前 Board reader：submitted、pending、null；读坏不当缺失，旧来源不消费 |
| Pending and final feedback | `design/src/compare.ts:568–622`：重新生成可不选方案，最终提交另一路径 | 第九、二十五节：pending 允许 `preferred:null`，submitted 必须属于当前方案列表 | 保留无选择重做；公共反馈标签覆盖 A–H，调用方核对当前列表，PDR 与 Consultation 仍限定 A/B/C；不把两个业务混为一类 |
| Regeneration and reload | `scripts/resolvers/design.ts:983–997`：重做后假定自动刷新；`design/src/compare.ts:522–554`：查询停止后不再自动刷新；`design/src/daemon.ts:424–453`：更新托管 HTML；`design/src/cli.ts:341–362`：首次发布后打开 URL | 第九、二十二、二十五节：现有 `board reload` 入口及显式打开参数 | 保留同 ID/URL 和 reload 失败边界；本 Skill 取得更新成功响应后由 CLI 复用打开浏览器的实现，其他调用默认不打开；不把托管内容更新等同于原标签已刷新 |
| Expired requests | `design/src/daemon.ts:375–453`：反馈和 reload 写入位置 | 第九节：实际写入前再次核对 Board 有效性 | 保留已定旧请求保护，包括已在读取请求体的请求；不改变反馈业务字段 |
| Confirmation and approval | `scripts/resolvers/design.ts:1001–1025`：直接回复、server 失败出口、反馈确认和五字段批准 | 第九节：三字段受管输入、`approval write` 与 `approval read` | 三条允许的反馈路径统一先确认再批准；固定结构由既有 TypeScript 路径写入 |
| Shared design generation | `design-consultation/SKILL.md.tmpl:99–105`、`design-consultation/sections/proposal-and-preview.md.tmpl:124–156`：count 3；`design-shotgun/SKILL.md.tmpl:59、145、183、283–308`：默认 3、最多 8、失败报告及动态图片列表；`design/src/variants.ts:163–171`：正整数、默认 3、下界 1，通用风格上限另定；`scripts/resolvers/index.ts:68、70` | 第一、九、二十五节：公共生成块、数量与原标签 | PDR 与 Consultation 固定三张；Shotgun 一至八张且默认三张，不受通用三风格上限约束；保留串行与 Codex 后端；不照搬扫描残留 PNG 或按位置编号，只有 Shotgun 经明确同意可移除失败方案且保留原标签 |
| Consultation product intake | `design-consultation/SKILL.md.tmpl:61–97、111–140`：项目资料、已有产品文档、预填问题、产品特点、Taste | 第二十五节：Intake, Research and Proposal | 产品语义由 ParaX 根资料与当前分支或用户指定 Plan 的严格快照承接，对应上游读取 office-hours 产物；根模式独立，现有系统修改与取消在发布前确认 |
| Optional domain research | `design-consultation/SKILL.md.tmpl:150–194`：5–10 产品、3–5 站点、screenshot/snapshot、阻拦与能力退化、分层综合 | 第二十二、二十五节：可选研究 | 复用 WebSearch 与 ParaX Browser，截图落在已有受管 browser 目录；只把实际取得的证据写进提案依据 |
| Consultation proposal and drill-downs | `design-consultation/sections/proposal-and-preview.md.tmpl:1–34、90–110、114–152`：完整选择、差异化理由、单项调整与默认预览 | 第二十五节：提案与调整、固定三张预览 | 以产品具体选择和自然语言说明理由；预览前确认完整 briefs，文本出口沿用既定适配 |
| Consultation independent advice | `design-consultation/SKILL.md.tmpl:198–201`；`scripts/resolvers/design.ts:541–555、613–639、674–725`：提案前执行、medium、建议综合、普通日志 | 第二十五节：提案前建议与同一日志 writer | 按父 Skill 分派时机和输入；根模式使用无 Plan 的普通审计记录，选定 Plan 时绑定，复用同一字段解析与写读链 |
| Shotgun context and doctrine | `design-shotgun/SKILL.md.tmpl:97–156、189–230`；`design-shotgun/sections/doctrine.md.tmpl:1` | 第二十五节：Context, Concepts and Current-page Input | 五项上下文、至多两轮补问、Taste、概念前 UX 规则、具体差异和生成前完整确认 |
| Design entries decisions | `scripts/resolvers/preamble/generate-context-recovery.ts:32–43` | 第二十五节 | Consultation 和 Shotgun 开头读最近决定，主产物发布后记录用户确认的长期决定，沿用 PDR 的 `PRIOR_DECISIONS` 与 `CAPTURE_DECISIONS`（/plan 合同第十二节） |
| Screenshot evolution | `design-shotgun/SKILL.md.tmpl:129–137、232–277`；`design/src/evolve.ts:13–53、109–148`：current.png、实际截图分析后生成 | 第二十五节：原图路径、实际画面分析、brief 与重生成 | 通过现有 Browser 受管截图再复制到设计目录；主宿主读取像素后将分析与修改要求交给既定 Codex imagegen 文本接口；失败停在原图输入 |
| Design entry Sections | `design-consultation/sections/manifest.json:7–12`；`design-shotgun/sections/manifest.json:7–12` | 第二十五节：入口专属 Section 接线表 | 沿用 ParaX intake/visual 与 exploration/feedback 命名；保留研究后提案、概念前规则的真实 trigger 和父 Skill 上下文 |
| Consultation design-system consumption | `design-consultation/sections/proposal-and-preview.md.tmpl:154–161、210–270`：批准图片设计值、提案理由、固定 DESIGN.md 章节、Plan 与根输出 | 第二十五节：Design Consultation 直接消费 | 批准 PNG 真正进入设计值，不只保存批准 JSON；最终确认后写选定目标，复用 ParaX 结构化 writer 与严格回读 |
| Shotgun input and output | `design-shotgun/SKILL.md.tmpl:63–85、149–175、308–331`：批准路径候选、Revisit 已有图片、Taste、公共批准和调用方消费 PNG | 第二十三、二十五节：准确输入、显式复用与批准输出 | 对齐目录发现后读取批准和实际 PNG；保留 ParaX 明确选择、严格 reader、复用列表确认；Plan 四列写回作为结尾提问中的一个选项，发现次序不等于自动选择或时间证明 |
| Taste structure and normal updates | `bin/gstack-taste-update:11–61、141–170、172–260`：profile、衰减、action 分桶、统一 approved 分子及按拒绝次数排序；`scripts/resolvers/design.ts:1028–1067` | 第二十五节：Taste Artifact and Wiring | 保留字段、session 上限、reason 提取、计数、衰减、排序和冲突门槛；明确修正 confidence 分子为所属 action 的计数，避免 rejected 权重恒为零；保留 ParaX 原子写入、严格回读与读坏停止 |
| Independent design checks | `scripts/resolvers/design.ts:541–726`：宿主条件、Codex 可用性、并行派发、执行参数、共识与日志 | 第九节 Design Outside Voices | 保留 Claude opt-in、Codex 可用时同时派发、Codex 宿主省略；Codex 不可用时只运行 Claude subagent；带缓存联网参数，两份结果按固定标题展示；实际结果决定 source，不取代七项检查 |
| Seven passes and rerating | `plan-design-review/sections/review-sections.md.tmpl:9–71`；`plan-design-review/SKILL.md.tmpl:267–294` | 第十、十一节 | 保留七项；Pass 1–6 前后评分，Pass 7 按上游只记已解决和延期的决定并写固定表格；8 分以上重跑快速检查，低于 8 分和 Pass 7 完整检查；零 finding 输出 |
| Finding decisions | `plan-design-review/sections/review-sections.md.tmpl:81–88`：`One issue = one AskUserQuestion call`，明显修正也需批准 | 第十二节：一 finding 一决定、成本、风险、推荐依据和接受后的完整章节合并 | 使用 ParaX 共享提问格式与 TypeScript writer；模型判断本身不授权 Plan 修改 |
| Post-pass update | `plan-design-review/sections/review-sections.md.tmpl:73–79`：重要变更后一次更新，同一目录 | 第十三节 | 保留一次更新，不嵌套新循环；Keep current 按既定规则只合并 Notes |
| Scope and reuse outputs | `plan-design-review/sections/review-sections.md.tmpl:93–97`：`one-line rationale each`，已有 DESIGN、pattern、component | 第十四节：`nonGoals`、`approachesConsidered`、`recommendedApproach` | 补清排除项理由和具体复用内容；不增加固定 Plan 章节 |
| Approved Mockups | `plan-design-review/sections/review-sections.md.tmpl:145–157`：四列表、完整图片路径、方向和约束 | 第十五节 | 保留四列语义；按既定 TS writer 写完整最终列表、准确绝对路径和确认后的 Notes |
| Phase tasks | `scripts/resolvers/tasks-section.ts:22–91`：finding 转任务、P1/P2/P3、human/CC 工时和 JSONL | 第十六节 | 保留可实施任务和双工时；用共享 TS publisher，正式 Plan 发布后写独立 JSONL，零任务有阶段完成记录 |
| TODO decisions | `plan-design-review/sections/review-sections.md.tmpl:73–79、99–110`：post-pass 后逐项询问 TODO，仍允许 Build | 第十、十二、十三、十七、十八节 | 保留逐项问题和三个选项；将 TODO 决定前移到对应 finding 内，Build 在该项检查结束前处理，最后再执行唯一一次 post-pass；实际 TODO 写入仍在 Plan 和阶段任务发布回读后 |
| Completion and review log | `plan-design-review/sections/review-sections.md.tmpl:114–180`：初末评分、决定、未决数和 clean 阈值 | 第十九、二十节 | 保留 design-complete 与 clean 各自含义；冻结数字后由共享 TS writer 写 Plan-bound Ledger |
| Dashboard, report and exit | `scripts/resolvers/review.ts:23–205` 的 `generateReviewDashboard`、`generatePlanFileReviewReport`、`generateExitPlanModeGate` | 第二十一、二十四节 | 保留日志驱动汇总和退出检查；使用已定的一次 `render-report`、ParaX 表格与 CASE 前的位置 |
| Learning and project decisions | `plan-design-review/sections/review-sections.md.tmpl:7、186`：读取和保存 Learning | 第十、二十、二十一节 | Learning 在 Review Section 开头读取，位置与上游相同，按 ParaX 已有门槛复用；项目决定使用既定独立共享机制，不把 finding 或任务当长期经验 |
| Handoff and self-check | `plan-design-review/sections/review-sections.md.tmpl:194–215`；`plan-design-review/SKILL.md.tmpl:298–302` | 第二十四节 | 用一次提问列出适用下一步，选项与上游相同，另按 ParaX 推荐链在跳过工程评审时推荐 plan-case；Section self-check 与上游同为一段；只推荐，不运行后续 Skill |
| Resolver registration | `scripts/resolvers/index.ts:23、54–70、91、98–101`：设计、报告、任务及 Section 的直接注册 | 第二十五节：三个设计动态块和共享 resolver 清单 | 同类共享机制直接注册并在固定位置展开；不以独立检查省略为由省略其他阶段 |
| Section and host generation | `scripts/resolvers/sections.ts:56–96`；`plan-design-review/sections/manifest.json:5–12`；`scripts/gen-skill-docs.ts:700–768、921–961、1047–1082` | 第二十五节：passive manifest、父 Skill 上下文、pointer/inline、嵌套展开和新鲜度 | 补清实际生成链；使用 ParaX 已定的构建和安装目录，不修改宿主认证或安装状态 |
| Host packaging and installation | `scripts/gen-skill-docs.ts:774–829`：外部宿主转换和 `agents/openai.yaml`；`setup:881–908、916–974、1135–1179`：Claude 运行资源和生成版 Codex Skill 的安装 | 第二十五节：宿主 frontmatter、调用名称、伴生元数据、Claude Section 安装和 Codex 整目录安装 | 复用 ParaX 的 `scripts/host-docs.ts`、宿主配置和 `setup.ts`；Section self-check 按已定的 Claude 外部读取与 Codex 内联执行分别表述 |
| Design setup timing | `plan-design-review/SKILL.md.tmpl:164`；`design-consultation/SKILL.md.tmpl:101`；`design-shotgun/SKILL.md.tmpl:59`：开头检查设计工具和浏览器 | 第五、二十五节 | 三个入口在上游位置检查并告知；PDR 不用浏览器不检查；出图命令留在共用出图流程 |
| Design entries context recovery | `scripts/resolvers/preamble.ts:103-104`：前言级别 2 及以上都带上下文恢复 | 第二十五节 | 把 consultation 和 shotgun 加入现有名单，不改名单机制 |
| Upstream Plan context for design entries | `design-consultation/SKILL.md.tmpl` Phase 0、`design-shotgun/SKILL.md.tmpl` Step 1：自动读取 office-hours 产物预填背景 | 第二十三、二十五节 | 复用 `PLAN_SELECTION_POLICY:standalone` 读当前分支正式 Plan 作背景；输出目标与写回仍由用户明确 |
| Consultation preview, knowledge and Taste | `design-consultation/sections/proposal-and-preview.md.tmpl`：一份 brief 三个风格、设计知识、Q-final 标默认值、只建议 design-html；consultation 只读 Taste | 第二十五节 | 同一页面原样、更大胆、更克制；补设计知识；只读 Taste；不提供已有批准图参考 |
| Consultation CLAUDE.md pointer | `design-consultation/sections/proposal-and-preview.md.tmpl` Phase 6 向 `CLAUDE.md` 追加 `## Design System` | 第二十五节 | 不搬：需要新增写用户项目说明文件的机制；ParaX 的 PDR、Shotgun、design-html、design-review 和 implement 通过 `system check` 读取 `DESIGN.md` |
| Shotgun learnings, concepts and ending | `design-shotgun/SKILL.md.tmpl`：不读 Learning；Step 3a 反收敛硬要求；Step 6 四选项提问；Step 3d 先展示图片 | 第二十五节 | 不读 Learning；字体家族、配色、布局都不同；结尾一次提问，写回 Plan 作为选项；图片先在对话中展示 |

第七、九、十五、十六、二十和二十一节分别定义 Plan Design Review 产物的生成、写入与消费；第二十二节定义中断后的重跑和同日覆盖结果；第二十五节补全两个设计 Skill 的公共产物、读写消费和接线时机。对齐依据服务这些实际步骤，实施与验证范围包含 Plan Design Review 的完整执行和两个设计 Skill 在本次共享调整中的直接生产消费。

---

二十八、实施限制

- 直接在 `main` 工作，不创建分支或 worktree。
- 开发过程不使用 Agent、Workflow 或子代理。
- 未经用户明确授权，不实施、不运行测试、不提交、不推送。
- gstack 只读，不修改认证状态，不泄露凭证。
- 保持正式 Plan 的既有二级结构。
- Shell 不管理正式 Plan、阶段任务 JSONL、Review Log 或 Review Report 的固定结构。
- 不用 Shell 重定向或 `mv` 修改正式 Plan，不直接 Edit `PLAN_FILE`。
- `.tmpl`、生成文件、Section 和当前正式宿主产物保持同步。
- 合同列出的行为必须全部实现；相同结果选择代码最少、调用最短的实现，生产调用链只包含合同定义的入口、状态和产物。
- 合同没有定义的业务、场景和错误处理不得实现；发现新的业务冲突时停止，报告证据和影响，等待用户决定。
- 生产 reachability 只认 Skill、生成器、CLI 和库的正式调用链，单元测试和 E2E 不能保活生产代码。
- 孤儿审计限于本轮新建或因改动造成断接的代码分支、常量、类型、函数、参数、CLI 子命令、resolver、字段和文件；三个已纳入入口的真实共享调用方必须接通，共享文件中与本次调整无关的其他既有业务保持原状。
- 测试审计覆盖本轮新增、修改或替换的测试函数、辅助函数和文件，确认调用、有效断言及对应合同场景；只清理由本次改动产生的孤儿。
- 每个源码和测试文件完整读取后再修改，只改本合同要求的行，并保留一条简短的中文 `@fileoverview`。
- 每个函数注释以一条无结尾标点的中文摘要开始；函数有参数时为每个参数写一个 `@param`，没有参数时不写 `@param`。
- 动态构建函数在签名无法直接说明时，同时写明生成阶段、消费 Skill 和作用，使用与普通函数相同的 JSDoc 结构。
- 常量、局部变量和关键步骤只使用一条简短的 `// 中文说明`；导出 API 或确实需要背景时使用多行 JSDoc。
- 不使用单行 `/** 说明 */`、连续多行 `//`、分隔线注释或记录调查和修改过程的注释。
- 源码和测试注释使用自然中文，代码、脚本、日志、错误、断言和固定产物结构使用英文。
- 所有控制语句使用大括号，import 使用项目支持的最短有效路径。
- 只运行本合同列出的定向测试；免费测试通过后才能运行付费 E2E。
- 测试失败必须报告实际错误，不能在失败时声称完成。
- 测试环境隔离 `HOME`、`PARAX_STATE_ROOT` 和 `TMPDIR`。

合同边界：standalone `/plan-design-review` 消费一份正式 Plan。它按固定业务顺序完成项目证据读取、范围检查、设计评估、A/B/C 视觉方案、图片质量检查、Comparison Board、Claude 宿主的两份可选独立设计检查、七项设计检查、post-pass visual update、Required Outputs、Completion Summary、Review Log、Decision Log、Dashboard、Review Report、Learning、Handoff、Section self-check 和 Exit Plan Mode gate。Codex `$imagegen` 是图片后端，`bin/parax-design.ts` 是 ParaX 的公开设计入口。正式 Plan 通过批准图片的精确路径和文字约束保存视觉证据；设计目录中的文件服务三个已纳入入口的图片生成、Board 反馈和批准结果；Design Consultation 的产品与研究输入、提案前建议、完整提案和发布，以及 Design Shotgun 的上下文、原图分析、概念前规则、完整 briefs 和发布，都必须与共同使用的 Taste、设计系统、Board、批准和可选 Plan 写回一起接通并验证。生产实现必须另获明确授权。

---

附录：Focus 确认的执行层检查（不采用）

本附录记录一个没有采用的方案，不属于上文合同的实施范围，不修改代码、生成产物或测试。

**问题**

第六节要求输出 Focus Areas 后使用一次 AskUserQuestion 确认 focus areas，取得回答后才能继续。当前这一步只由主模板散文执行（`skills/plan-design-review/SKILL.md.tmpl` Phase 2 的 `### Focus Confirmation`），执行层没有检查。Focus 散文改写后的付费回归中，Focus 入口共完成 6 次，其中 1 次没有发出提问：text-only Build 场景读到了 Focus 指令，AskUserQuestion 在可用工具中，模型输出 Focus Areas 后以正常 `end_turn` 结束，`test/skill-e2e-plan-design-review.test.ts:826` 判定失败。改写前的散文版本出现过同样的漏问。散文修改不能让模型每次都发出这次调用。

gstack 的对应步骤同样只有 AskUserQuestion 散文和 STOP（`plan-design-review/SKILL.md.tmpl:189–192`）；它的 UI 场景测试出现任一编号问题或 `plan_ready` 即判通过（`test/skill-e2e-plan-design-with-ui.test.ts:104–132`），不要求 Focus 这一问出现。gstack 没有针对这一步的执行层检查。

**方案**

Claude 宿主增加一个 Stop 检查：独立运行的 Plan Design Review 停在 Focus 确认步骤准备结束回合，而本回合在 Focus Areas 之后没有 AskUserQuestion 调用时，阻止结束，并要求模型立即发出 Focus 提问。

| Item | Basis and rule |
|---|---|
| Blocking reference | gstack `bin/gstack-verify-gate` 是 Stop 钩子，以 exit 2 阻止回合结束（`:2、214`）；Claude Code 在阻止后以 `stop_hook_active=true` 再次运行 Stop 钩子（`:137`），该钩子连续阻止上限为 3 次（`:171、200`） |
| Registration reference | ParaX 插件 `hooks/hooks.json` 已为 Stop 注册 `recovery-hook`；它在每次回合结束运行，没有本会话记录时直接忽略（`lib/claude-recovery.ts:1031–1040`） |
| Hook input | Stop 输入提供 `session_id`、`transcript_path`、`last_assistant_message`（`lib/claude-recovery.ts:92–104`）和 `stop_hook_active`（`node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts:6771–6773`） |
| Active Skill | 现有 `paraxSkill()` 只识别插件斜杠命令 `/parax:plan-design-review`（`lib/claude-recovery.ts:618–636`），路由触发的 Skill 调用需要另外识别；autoplan Phase 2 内联执行本 Skill，并用六项原则代替中间提问（`skills/autoplan/SKILL.md.tmpl:304、313–315`），不纳入检查 |
| Focus step | 以第六节固定输出块 `Initial Design Rating`、`DESIGN.md Status`、`Existing Design Leverage`、`Review Targets`、`Focus Areas` 判断回合停在 Focus 步 |
| Repeat guard | `stop_hook_active=true` 的同一次结束不再阻止 |

以下情况不阻止：

- 共享偏好返回 AUTO_DECIDE，按推荐结果继续，不调用提问工具；
- AskUserQuestion 不可用或调用失败后，interactive 会话改用正文提问并等待；
- headless 会话报告 `BLOCKED`；
- 无 UI 出口，它发生在 Phase 2 之前，不输出 Focus Areas。

**影响范围**

- 正常流程：模型按要求提问时检查直接放行，用户看不到变化；其他 Skill 的会话立即放行。
- 钩子注册：Claude 插件 `hooks/hooks.json` 当前有 10 个条目、12 个命令。作为独立钩子注册时，需要同步 `test/claude-local-plugin.test.ts:194` 和 `test/npm-install-setup.test.ts:472–488` 中固定的条目、事件和命令数量；放进现有 `recovery-hook` 时不改 `hooks.json`，但检查会和恢复功能的会话记录及 `claude_api_recovery` 开关（`lib/claude-recovery.ts:414–430`）绑在一起。
- Codex 宿主：ParaX 安装的 Codex 钩子只有 Bash、apply_patch 的 PreToolUse 和 SessionEnd（`lib/codex-hooks.ts:230–245`），没有 Stop；Codex 宿主仍只由散文执行这一步。
- 付费测试：现有付费 E2E 不加载任何 ParaX 钩子（`test/helpers/agent-sdk-runner.ts:321` 的 `settingSources: []`），并让模型读取 `SKILL.md` 执行，而不是调用 Skill（`test/helpers/design-e2e-stage.ts:261`）。只加生产检查，现有付费测试仍会因 Focus 漏问失败；验证这项检查需要测试加载该钩子，并标记当前运行的 Skill。

**状态**

不采用（2026-10-04）。该问没问不只出现在 Focus：`/plan` 发布前的“接受、修改还是重来”在 2026-09-04 和 09-06 的付费测试中也漏问过。gstack 同样只靠散文，并在散文里点名这种失败（`office-hours/SKILL.md.tmpl:262`、`plan-eng-review/sections/review-sections.md.tmpl:22`），没有执行层检查。只给 Focus 加检查只能覆盖其中一处；要覆盖全部，就是一套新的执行层机制，而且 ParaX 装给 Codex 的钩子里没有 Stop（`lib/codex-hooks.ts:230–245`）。按用户 2026-09-06 的决定（保持散文，重新跑两轮）、2026-09-27 的完成条件（同一版代码上免费和付费各完整通过两轮，漏问照常判失败）和不加新机制的要求，不做。
