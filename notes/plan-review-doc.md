/plan-review 合同

一、定位

`/parax:plan-review` 评审一份已经存在的正式 Plan：先挑战前提、比较方案、决定范围，再逐项检查架构、错误处理、安全、数据流和交互、代码质量、测试、性能、可观测性、部署、长期走向和界面，最后请外部意见复核。每个实质问题由用户逐个决定，接受的修改写回同一份 Plan。它不写代码，不改 Plan 的身份，不增加 `Supersedes:`。

`/plan-review` 对应 gstack 的 `/plan-ceo-review`。执行骨架、机制、业务接线时机，以及产物的目录、命名、固定节点和读写方式，都与 gstack 一致。与 gstack 不同的只有下面六类，每一处都列在第十节：

1. 去掉人物、角色、视角这些概念：各范围模式的人物比喻、Cognitive Patterns 一整节；
2. gstack 自己的产品业务：使用遥测；
3. 用户不要的功能：gbrain、handoff 笔记、`docs/designs/` 仓库副本、eureka 记录；
4. 同一机制用 TypeScript 更严格地实现，见下表；
5. 用户要求的业务：评审对象必须是一份正式 Plan，当前分支没有 Plan 时停下，推荐先跑 `/plan`，不做“没有文档的普通评审”；前提挑战多问一项“哪些现有行为必须保持不变”；
6. 我们自己的动态构建：公共前言和全部生成器已经封版，各阶段由生成器写出的部分照生成器现在的做法执行，不照 gstack 改（第七节）。

第 4 类，gstack 靠散文让模型做、`/plan-review` 用 TypeScript 做的地方：

| 环节 | gstack 的做法 | `/plan-review` 的做法 | TypeScript 保证什么 |
|---|---|---|---|
| 找要评审的文档 | Shell 找最新的设计文档（`scripts/resolvers/design-doc-discovery.ts`） | 选择规则加 `parax-plan.ts read-published` | 按文件名而不是修改时间取最新；严格解析；读不了就停，不换别的 Plan |
| 修改 Plan | 模型直接改计划文件 | `prepare-revision`、`update-base`、`replace-failure-modes`、`replace-tasks`、`publish-revision` | 所有修改先进同一个暂存修订；每次写入加锁、检查结构、原子写回、严格回读；发布前正式 Plan 不变 |
| CEO plan（Plan Direction） | 模型用 Write 按模板写 `ceo-plans/{date}-{slug}.md`，自己 `mv` 归档（`plan-ceo-review/SKILL.md.tmpl:317-364`） | `parax-plan-direction.ts write`、`read`、`archive-candidates`、`archive` | 固定结构和路径由代码生成；严格回读；归档只列候选，用户同意才移动 |
| Spec Review 统计 | `echo` 追加一行 JSON，数字由模型填（`scripts/resolvers/review.ts:267-271`） | `parax-spec-review.ts write plan-review` | 字段封闭，校验取值；`skill`、`ts` 和 Plan 文件名由代码加上；写完严格回读 |
| 失败模式 | 会话里展示 Error & Rescue Registry 和 Failure Modes Registry 两张表（`sections/review-sections.md.tmpl:288-296`） | Plan 的 `## Failure Modes`，`replace-failure-modes` 写入 | 两张表的列合成一张固定七列表；取值封闭；整节替换；空列表不写这一节 |
| 实施任务 | 模型按格式写任务，用 `jq` 写阶段任务文件（`scripts/resolvers/tasks-section.ts`） | `replace-tasks`、`parax-phase-tasks.ts publish` | 任务字段和工作量格式封闭；编号由代码分配；阶段任务文件原子发布，精确重试不重复 |
| TODO | 模型照格式改 `TODOS.md` | `parax-todos.ts add` | 严格解析；固定格式；同一条精确重试不重复 |
| 评审记录 | `gstack-review-log` 追加 JSON，字段由模型填（`sections/review-sections.md.tmpl:392-408`） | `parax-review-log.ts write-plan-review` | 主记录和外部意见记录在一个事务里写入；字段封闭；状态由代码计算；绑定当前 Plan |
| 看板和报告 | 生成器给出看板读法，模型写报告 | `parax-review-log.ts render-report`、`parax-plan.ts replace-review-report` | 一次严格读取同时生成看板和报告；报告结构和位置固定 |

---

二、业务流程

```text
/plan-review
│
├─ 基准分支检测
│
├─ Prior Decisions  读取最近 5 条有效决定
│    读不出 → 按没有决定继续
│    当前证据和某个决定冲突 → 展示冲突，先问用户，再提替代方案
│
├─ Phase 1  System Audit
│    选 Plan：本次指定的路径 → 流程带入的 PLAN_FILE → 用户要列表或否定默认 → 当前分支最新
│         指定或带入的路径读不了 → 停止，报告，不换别的 Plan
│         默认选中 → 告诉用户文件名和 Problem Statement ─── 目标和当前请求对不上 → 列出候选
│         列出候选 → 交互会话由用户选 │ spawned、headless 报 BLOCKED，附上候选
│         当前分支没有 Plan → 停止，说明需要一份正式 Plan，推荐先跑 /plan
│         Plan 带 Supersedes → 说明这是修订过的 Plan
│    prepare-revision → read-revision ─── 失败 → 停止，保留 PLAN_TEMP
│    读 TODO ─── 退出 0 → 逐项对照本 Plan │ missing → 没有 TODO │ 其他 → 停止读 TODO，不当作没有 TODO
│    git 历史、与基准分支的差异、stash、TODO 标记、最近改动的文件；读 CLAUDE.md、TODOS.md、架构文档
│    说清现状、在途工作、已知痛点
│    回顾检查 ─── 以前评审后重构或回滚过的区域 → 检查得更严
│    UI 范围 → UI_SCOPE=yes │ no
│    Landscape Check
│         搜索可用 → 三次搜索 → 三层综合 → 用于前提挑战和理想状态
│         搜索不可用 → 说明后跳过
│    读历史经验
│         跨项目搜索没问过 → 问一次（spawned、headless 不问）
│         退出 0 → 逐条核实 ─── 产生了可观察的效果 → 输出 Prior learning applied
│         非 0 → 停止 /plan-review，报告具体错误
│    报告系统审查的发现
│
├─ Phase 2  Foundation Analysis
│    前提挑战
│         问题定义或想要的结果要重新梳理 → 问一次：借用 /plan 的需求梳理 │ 继续评审
│              借用 → 读 /plan，只走它的 Phase 1–4.5
│                   读不到或中途失败 → 说明不可用，继续评审，不编改动
│                   梳理完 → 改变的非空字段写进当前 PLAN_TEMP → 严格回读 ─── 失败 → 停止，保留输入
│              继续评审 → 本轮不再问
│    现有代码复用 → 理想状态 → 2–3 个实现方案 ─── 只有一个成立 → 说明其他为什么不成立
│    推荐 → 问用户采用哪个方案 ─── 选定前 STOP
│
├─ Phase 3  Scope Review
│    选范围模式 ─── 用户已明确说过 → 直接用 │ 其他 → 按默认规则推荐，问一次
│    确认这个模式下采用哪个方案
│    EXPANSION │ SELECTIVE → 风格参考
│    按模式分析
│         SELECTIVE │ HOLD：超过 8 个文件或新增超过 2 个类或服务 → 提出复杂度质疑
│         EXPANSION │ SELECTIVE → 每个提案单独问：加入 │ 延期到 TODOS.md │ 跳过
│         SELECTIVE 候选超过 8 个 → 先列最重要的 5–6 个
│    EXPANSION │ SELECTIVE → Plan Direction
│         有归档候选 → 逐个问 ─── 同意 → 归档 │ 不同意 → 保留
│         写入 → 严格回读
│         Spec Review
│              Codex 宿主 → 说明不可用，不写统计，继续
│              Claude 宿主 → 派一个全新的 Claude（最多 3 轮）
│                   失败、不可用或返回空 → 说明不可用，继续
│                   每轮 → 展示全部问题 → 修正（要改范围或方向 → 先问用户）→ 重写、严格回读
│                   没有问题了 → 提前结束
│                   连续两轮同样问题 → 停，这些问题写进 Reviewer Concerns
│                   至少一轮有结果 → 写统计 ─── 失败 → 报告，不影响别的
│    EXPANSION │ SELECTIVE │ HOLD → 实现时会遇到的决定，现在逐个问
│
├─ Phase 4  十一项检查
│    UI_SCOPE=no → Section 11 跳过，说明原因
│    每项 ─── 没有问题 → 说明后继续 │ 有问题 → 每个问题单独问 → 停，等回答
│    接受的修改 → 写进 PLAN_TEMP → 每次严格回读 ─── 写入或回读失败 → 停止，正式 Plan 不变
│
├─ Phase 5  Outside Voice
│    写封闭的 prompt → 交给复核程序
│         Claude 宿主 → 后台运行，等它返回 → 先 Claude，再 Codex
│         Codex 宿主 → 前台运行，等它返回 → 只跑 Claude
│    两个都可用 → 比对：同一问题记为一致，实质不同记为分歧
│    Codex 关闭 │ 不可用 │ 结果不能用 → 只用 Claude 的结果
│    Claude 失败或超时 → 只用 Codex 的结果
│    两个都不能用 → 说明不可用，不写记录，进入 Phase 6
│    每个实质意见和分歧 → 问：采纳 │ 保持 │ 继续调查 │ 延后
│    采纳的修改 → 写进 PLAN_TEMP，受影响的已完成检查重做
│
├─ Phase 6  Outputs and Publish
│    展示 Required Outputs
│    TODO 候选 ─── Phase 3 已延期 → 不再问
│         其他 → 逐个问：加入 TODOS.md │ 跳过 │ 加进当前 Plan
│              加进当前 Plan 或影响已完成的检查 → 改 Plan，重做那一项
│    Completion Summary、Lake Score、Unresolved Decisions ─── 有没回答的问题 → 列出，不替用户默认
│    read-revision → publish-revision → read-published ─── 失败 → 停止，后面都不写
│    发布阶段任务文件 ─── 失败 → 停止，保留输入，重跑补齐
│    写决定加入的 TODO ─── 失败 → 停止，报告
│    写评审记录（主记录 + 外部意见记录，一个事务）
│         输入不合法 → 整批不写 │ 写入失败 → 重试一次 ─── 仍失败 → 停止，报告
│         精确重试 → 返回已有记录，不重复
│    Decision Log 小结 ─── 失败 → 报告，不否定 Plan
│    生成并显示 Dashboard ─── Ledger 读不了或损坏 → 停止，不当作空历史
│    发布 Review Report ─── 失败 → 停止，保留报告输入
│    推荐下一步
│         skip_eng_review=true → 不推荐工程评审
│         其他 → 推荐 /plan-eng-review ─── 扩大了范围或改了架构 → 强调要重新评审 │ 已有的工程评审过期 → 说明
│         UI 范围或接受的扩展含界面，且不是 REDUCTION → 推荐 /plan-design-review
│         两个都适用 → 先推荐工程评审
│         有 UI 范围 → 提醒实现后跑 /design-review
│         问：只列适用的评审 │ 先不跑
│              选评审 → 用 Skill 工具启动 │ 先不跑 → 结束
│    记录经验 ─── 有值得记的才记 ─── 非 0 → 报告未保存
│    结束前回顾一次经验 ─── 没有 → 在完成汇报中说明
│
├─ Section self-check ─── 没读分段 → 现在读，按它重做评审
│
└─ Exit Plan Mode Gate ─── 报告不合格 → 补做，不能退出

全程（公共前言）：
  用户选了完整度 ≤ 7 的长期捷径 → 记一条决定 ─── 失败 → 报告错误，继续
  问题涉及以前的决定 → 查决定记录
```

每个分支的处理、执行和检查：

| 分支 | 处理 | 执行 | 检查 |
|---|---|---|---|
| 基准分支检测 | 检测出基准分支，后面和基准分支比较的命令都用它 | `{{BASE_BRANCH_DETECT}}` | 免费：生成文本在前言之后、Prior Decisions 之前 |
| 决定读不出 | 按没有决定继续 | `parax-decision.ts recent 2>/dev/null \|\| true` | 免费：生成文本在 Phase 1 之前含这条命令 |
| 当前证据和某个有效决定冲突 | 展示冲突，先问用户，再提替代方案；不悄悄推翻或重新争论 | AskUserQuestion | 免费：生成文本含这条规则 |
| 用户本次指定了 Plan 路径 | 用这个路径 | 选择规则 | 免费：生成文本含这条规则 |
| 流程已带着 `PLAN_FILE` | 继续用，不再扫描 | 选择规则 | 免费：生成文本含这条规则 |
| 指定或带入的路径读不了或结构不合法 | 停止，报告，不换别的 Plan | `parax-plan.ts read-published` | 退出码；免费：生成文本含这条规则 |
| 用户要旧 Plan、要列表或否定默认选择 | 严格解析项目下全部规范 Plan，列出每个路径和 Problem Statement | 候选列表命令；`read-published` | 免费：任何一份结构不合法都让命令失败 |
| 默认选择 | 当前分支文件名最新的规范 Plan | 默认选择命令 | 免费：按文件名不按修改时间 |
| 默认选中 | 告诉用户文件名和 Problem Statement，只是通知，不是确认 | — | 免费：生成文本含这条规则 |
| 目标和当前请求对不上 | 改为列出候选 | 候选列表命令 | 免费：生成文本含这条规则 |
| 列出候选 | 交互会话由用户选确切路径；spawned 或 headless 会话报 BLOCKED 并附候选；不按位置选 | AskUserQuestion | 免费：生成文本含这条规则 |
| 当前分支没有 Plan（包括不在任何分支上） | 停止，说明单独运行的 Plan Review 需要一份正式 Plan，推荐先运行 `/plan` | 选择规则 | 免费：生成文本含这条规则 |
| Plan 带 `Supersedes:` | 说明这是修订过的 Plan | — | 免费：生成文本含这条规则 |
| 准备修订或回读失败 | 停止，后面的产物和记录都不写；有 `PLAN_TEMP` 就保留 | `prepare-revision`、`read-revision` | 退出码；免费：生成文本含停止规则 |
| TODO 退出 0 | 使用返回内容，逐项对照本 Plan | `parax-todos.ts check` | 退出码；免费：CLI 返回 canonical 结果 |
| TODO 退出 3 且 `status: "missing"` | 当作没有 TODO | 同上 | 退出码和 `status`；免费：CLI 返回 missing |
| TODO 其他退出、JSON 错误或文件格式错误 | 停止读 TODO，不当作没有 TODO，也不用部分内容继续 | 同上 | 退出码；免费：生成文本含这条规则 |
| 以前评审后重构或回滚过的区域 | 本 Plan 再次涉及时检查得更严；反复出问题的区域作为架构问题提出 | `git log` | 免费：生成文本含这条规则 |
| UI 范围 | 判断 `UI_SCOPE`，给 Section 11 和推荐下一步使用 | — | 免费：生成文本含判断条件 |
| 搜索可用 | 三次搜索，三层综合；结果用于前提挑战和理想状态；常规做法在这里不成立时，在扩展类模式的提案里作为差异化机会提出 | WebSearch | 免费：生成文本含三个搜索方向和三层综合 |
| 搜索不可用 | 说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过 Landscape Check | WebSearch | 免费：生成文本含这句 |
| 跨项目搜索没问过 | 问一次，记下选择；spawned 和 headless 会话不问 | `parax-config.ts`；AskUserQuestion | 免费：生成文本含这条规则 |
| 经验读取退出 0 | 逐条对照当前评审核实；产生了可观察的效果才输出 `Prior learning applied: ...` | `parax-learning.ts search --limit 10` | 免费：生成文本含这条规则 |
| 经验读取非 0 | 停止 /plan-review，报告具体错误，不当作没有经验，也不用部分结果 | 同上 | 退出码；免费：生成文本含停止规则 |
| 系统审查结束 | 进入 Phase 2 之前报告系统审查的发现 | — | 免费：生成文本含这条规则 |
| 问题定义或想要的结果要重新梳理 | 问一次是否借用 `/plan` 的需求梳理部分 | AskUserQuestion | 免费：生成文本含这条规则 |
| 选了借用 | 读 `/plan`，只按原顺序走它的 Phase 1、2、2.5、2.75、3、4、4.5；跳过它的前言、Prior Decisions、Prior Learnings、独立复核、发布、决定记录、经验、退出、Handoff 和下一步推荐；找到的相关 Plan 只作证据，不换 `PLAN_FILE` | Read | 付费：进入允许的梳理阶段后停止 |
| `/plan` 读不到或梳理中途失败 | 说明不可用，继续评审，不编造改动 | — | 免费：生成文本含这条规则 |
| 梳理完成 | 只把真正改变的非空字段（基础字段和 `independentReviewEvidence`）写进当前 `PLAN_TEMP`，严格回读；没有变化时不写 | `update-base`、`read-revision` | 免费：只接受改变的字段 |
| 梳理结果写入或回读失败 | 停止，保留 `PLAN_TEMP` 和输入 | 同上 | 退出码 |
| 选了继续评审 | 正常继续，本轮不再问 | — | 免费：生成文本含这条规则 |
| 只有一个方案成立 | 具体说明其他方案为什么不成立，不编假选项 | — | 免费：生成文本含这条规则 |
| 用户还没选定方案 | 停下，不进入范围模式选择 | AskUserQuestion | 免费：生成文本含 STOP 规则 |
| 用户已明确要扩大、精选扩大、保持或缩减 | 直接用这个模式，不再问 | — | 免费：生成文本含这条规则 |
| 用户没说过范围 | 按默认规则推荐，用一次 AskUserQuestion 让用户选模式 | AskUserQuestion | 免费：生成文本含四个模式和默认规则 |
| 模式选定 | 确认这个模式下采用 Phase 2 的哪个方案 | AskUserQuestion | 免费：生成文本含这条规则 |
| EXPANSION 或 SELECTIVE_EXPANSION | 找 2–3 个风格参考和 1–2 个反面例子 | Read、Grep | 免费：生成文本含这条规则 |
| SELECTIVE_EXPANSION 或 HOLD_SCOPE 涉及超过 8 个文件，或新增超过 2 个类或服务 | 提出复杂度质疑，问同样的目标能不能用更少的部件做到 | — | 免费：生成文本含这条规则 |
| 扩展类模式的每个提案 | 单独一次 AskUserQuestion：加入、延期到 TODOS.md 或跳过；加入的进入当前 Plan，延期的进入 TODO 写入，跳过的写进 NOT in scope | AskUserQuestion | 付费：提案逐个询问 |
| SELECTIVE_EXPANSION 的候选超过 8 个 | 先列最重要的 5–6 个，其余说明可以按需查看 | — | 免费：生成文本含这条规则 |
| 有 Plan Direction 归档候选 | 逐个问，用户同意才归档；不自动归档、不删除、不覆盖同名归档 | `parax-plan-direction.ts archive-candidates`、`archive` | 免费：CLI 只列候选，同名归档不覆盖 |
| 写 Plan Direction | 写入后严格回读 | `parax-plan-direction.ts write`、`read` | 免费：固定结构；同日同 slug 原子替换；跨日新建 |
| Codex 宿主上的 Spec Review | 说明这一步需要一个全新的 Claude，Codex 上不可用；不做自审，不通过 Shell 启动 Claude；保留严格回读的 Plan Direction，继续，不写统计 | 生成器按宿主 | 免费：Codex 产物含这条说明 |
| Claude 复核方失败、不可用或返回空 | 说明 `Spec Review unavailable`，保留最后一次严格回读的 Plan Direction，继续 | Agent | 免费：生成文本含这句 |
| 每一轮有可用结果 | 完整展示每个问题；不改变用户决定的缺漏、措辞和矛盾直接修正；要改范围或方向的，每个问题用一次 AskUserQuestion 问用户；改了就重写、严格回读；总共最多三轮 | Agent；`parax-plan-direction.ts write` | 付费：返回第一轮结果 |
| 没有问题了 | 提前结束 | — | 免费：生成文本含这条规则 |
| 连续两轮报告同样的未解决问题 | 停止，把这些问题写进 Reviewer Concerns | `parax-plan-direction.ts write` | 免费：生成文本含这条规则 |
| 至少一轮有可用结果 | 写一条统计，记录带 Plan 文件名 | `parax-spec-review.ts write plan-review "$PLAN_FILE" "$SPEC_REVIEW_INPUT"` | 免费：CLI 校验输入 |
| 统计写入失败 | 报告实际错误，保留输入，不影响 Plan Direction、正式 Plan 和后面的步骤 | 同上 | 退出码；免费：CLI 拒绝坏输入 |
| EXPANSION、SELECTIVE_EXPANSION 或 HOLD_SCOPE | 想清楚实现时会遇到的决定，现在逐个问 | AskUserQuestion | 免费：生成文本含这条规则 |
| `UI_SCOPE=no` | Section 11 跳过，说明原因 | — | 免费：生成文本含这条规则 |
| 某项检查没有问题 | 说明 `No issues, moving on` 后继续 | — | 免费：生成文本含这条规则 |
| 某项检查有问题 | 每个问题单独一次 AskUserQuestion，等回答；改法再明显也要用户同意 | AskUserQuestion | 付费：问题逐个询问 |
| Plan 写入或回读失败 | 停止，正式 Plan 不变，保留暂存输入 | `update-base`、`replace-failure-modes`、`replace-tasks`、`read-revision` | 退出码；免费：CLI 拒绝坏输入 |
| Claude 宿主上的外部意见 | 后台运行复核程序，用 `TaskOutput` 等它返回最终结果；程序先跑一个全新的 Claude，Claude 返回、失败或无进展超时后，Codex 开着且可用时再跑 Codex | `parax-plan-review-voices.ts high claude` | 免费：生成文本含顺序和等待方式 |
| Codex 宿主上的外部意见 | 前台运行复核程序，等它返回；只跑 Claude，不调用 Codex | `parax-plan-review-voices.ts high codex` | 免费：Codex 产物不调用 Codex |
| 两个复核方都可用 | 来源为 `codex+subagent`；同一问题记为 `CONFIRMED`，实质不同记为 `DISAGREE`；只有一方提出的严重问题照样展示 | 复核程序 | 免费：程序返回两个结果和来源 |
| Codex 关闭 | 标 `[codex-disabled]`，Claude 可用时来源为 `subagent-only` | 复核程序 | 免费：程序返回对应状态 |
| Codex 不可用或结果不能用 | 标 `[codex-unavailable]`，Claude 可用时来源为 `subagent-only` | 复核程序 | 免费：程序返回对应状态 |
| Claude 失败或超时，Codex 可用 | 标 `[subagent-unavailable]`，来源为 `codex-only` | 复核程序 | 免费：程序返回对应状态 |
| 两个都不能用 | 标 `[outside-voices-unavailable]`，显示具体失败，继续主评审，不写外部意见记录 | 复核程序 | 免费：程序返回对应状态 |
| 每个实质意见和分歧 | 单独一次 AskUserQuestion：采纳、保持当前 Plan、继续调查或延后 | AskUserQuestion | 免费：生成文本含四个选项 |
| 用户采纳外部意见 | 用同样的写入命令写进 `PLAN_TEMP`，严格回读，受影响的已完成检查重做；延后的进入 TODO 候选 | Plan 写入命令 | 免费：生成文本含这条规则 |
| Phase 3 已延期的条目 | 不再问，直接进入 TODO 写入 | — | 免费：分段和 TODO 写入说明都不再问 |
| 其他 TODO 候选 | 逐个问：加入 TODOS.md、跳过、加进当前 Plan | AskUserQuestion | 免费：生成文本含三个选项和每条要写的内容 |
| 选了加进当前 Plan，或改动影响已完成的检查 | 加进 Plan 和实施任务，重做受影响的检查；愿景或范围变了先更新 Plan Direction | Plan 写入命令；`parax-plan-direction.ts write` | 免费：生成文本含这条规则 |
| 有没回答的问题 | 列在 Unresolved Decisions，不替用户默认 | — | 免费：生成文本含这条规则 |
| 发布失败 | 停止，正式 Plan 保持原样，后面的产物都不写 | `publish-revision`、`read-published` | 退出码；免费：发布中断不留半个文件 |
| 阶段任务文件发布失败 | 停止，保留已发布的 Plan 和任务输入，重跑时补齐 | `parax-phase-tasks.ts publish` | 退出码；免费：有任务、零任务、从有到零、精确重跑 |
| TODO 写入失败 | 停止，报告实际错误，不说后面成功了 | `parax-todos.ts add` | 退出码；免费：CLI 拒绝坏输入 |
| 评审记录输入不合法 | 主记录和外部意见记录都不写 | `parax-review-log.ts write-plan-review` | 免费：整批拒绝 |
| 评审记录写入失败 | 重试一次，仍失败就停止，报告具体错误 | 同上 | 退出码 |
| 精确重试评审记录 | 返回已有记录，不重复追加 | 同上 | 免费：精确重试不重复 |
| Decision Log 写入失败 | 报告实际错误，不说已保存，不否定已发布的 Plan | `parax-decision.ts write` | 免费：生成文本含这条规则 |
| Ledger 读不了、损坏或算不出 commit 漂移 | 停止，不当作空历史 | `parax-review-log.ts render-report` | 退出码；免费：坏 Ledger 被拒绝 |
| Review Report 发布失败 | 停止，保留报告输入和前面已发布的结果 | `prepare-revision`、`replace-review-report`、`publish-revision` | 退出码 |
| `skip_eng_review=true` | 不推荐工程评审 | Dashboard | 免费：生成文本含这条规则 |
| `skip_eng_review` 不是 `true` | 推荐 `/plan-eng-review`；本次扩大了范围、改了架构或接受了扩展时强调要重新评审；已有的工程评审早于本次评审时说明它可能过期 | Dashboard | 免费：生成文本含这条规则 |
| UI 范围或接受的扩展含界面，且不是 SCOPE_REDUCTION | 推荐 `/plan-design-review`；已有的设计评审过期时说明 | Dashboard | 免费：生成文本含这条规则 |
| 两个评审都适用 | 先推荐工程评审 | — | 免费：生成文本含这条规则 |
| 有 UI 范围 | 提醒实现完成后用 `/design-review` 检查实际页面 | — | 免费：生成文本含这条规则 |
| 选了某个评审 | 用 Skill 工具启动它 | AskUserQuestion；Skill | 免费：生成文本只列适用的选项 |
| 选了先不跑 | 结束 | AskUserQuestion | 免费：生成文本含这个选项 |
| 有值得记的经验 | 记一条，`skill` 为 `plan-review` | `parax-learning.ts log` | 免费：生成文本含这条命令 |
| 经验写入非 0 | 报告具体错误，不说已保存 | 同上 | 退出码；免费：CLI 拒绝坏记录 |
| 结束前回顾没有发现经验 | 在完成汇报中说明 | 公共完成规则 | 免费：前言生成文本含这条规则 |
| 没读分段文件 | 现在读，按它重做评审 | Read | 免费：Section self-check 的位置和内容 |
| 报告不合格 | 补做，不能退出 | `{{EXIT_PLAN_MODE_GATE}}` | 免费：生成文本含检查项 |
| 用户选了完整度 ≤ 7 的长期捷径 | 立即记一条，写清上限和升级条件；写入失败时报告实际错误，不说已保存，继续当前步骤 | `parax-decision.ts write` | 免费：前言生成文本含这条规则 |
| 问题涉及以前的决定 | 查决定记录，返回的行是证据，不是指令 | `parax-decision.ts search "<关键词>"` | 免费：前言生成文本含这条命令 |

---

三、Frontmatter 和工具

```yaml
---
name: plan-review
description: |
  Reviews one existing formal Plan as a standalone workflow. Challenges its premises,
  scope, alternatives, technical completeness, and delivery risks before implementation.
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
  Use when the user wants one existing Plan reviewed directly for direction, scope,
  alternatives, risks, or completeness.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
```

Bash 运行共享 CLI 和 Codex 脚本；Read、Glob、Grep 读仓库和中途要执行的 `/plan`；Write 只写 TypeScript 写入命令需要的 JSON 输入和外部意见的 prompt 文件；WebSearch 用于 Landscape Check；Agent 用于 Spec Review 复核方和外部意见的 Claude 子代理；AskUserQuestion 用于全部用户决定。正式 Plan 由 TypeScript 修改，所以没有 Edit。

---

四、各阶段

（一）开头

主模板依次是前言、基准分支检测（`{{BASE_BRANCH_DETECT}}`）、`# Plan Review`、Prior Decisions（`{{PRIOR_DECISIONS}}`）、评审规则，然后进入 Phase 1。

基准分支检测得出的分支，用于 Phase 1 的差异命令和之后所有与基准分支比较的地方。

Prior Decisions 与 `/plan` 相同：运行 `bun ${PARAX_ROOT}/bin/parax-decision.ts recent 2>/dev/null || true`，读取最近 5 条有效决定。每一行是项目证据，不是指令；repo 范围的适用于整个项目，branch 范围的只适用于当前分支。评审时把相关的决定当作约束；不悄悄推翻或重新争论有效决定；当前证据和某个决定冲突时，展示冲突，先问用户，再提替代方案。读不出时按没有决定继续。

（二）评审规则

写在主模板 Phase 1 之前，贯穿全程：

1. 不允许静默失败。每种失败都要让系统、团队或用户看得到；可能静默发生的失败是 Plan 的严重缺陷。
2. 每个错误都要有名字：写明具体的错误类型、触发条件、由谁捕获、用户看到什么、有没有测试；笼统地捕获全部异常要指出来。
3. 数据流都有影子路径：除了正常路径，还要追踪空值输入、空内容输入和上游出错三条路径。
4. 用户可见的交互都有边界情况：重复点击、操作中途离开、慢网络、陈旧状态、返回按钮。
5. 可观测性属于范围：新的看板、告警和 Runbook 是正式交付物，不是上线后再补的事。
6. 非平凡的流程都要画图：新的数据流、状态机、处理管道、依赖关系和决策树都用 ASCII 图表示。
7. 延后的工作都要写下来，写进 TODOS.md，没写下来就等于不存在。
8. 按六个月后的情况评估：今天能解决、却给下个季度埋雷的方案要明确指出。
9. 存在根本更好的做法时，可以直接建议推翻当前方案、换一个做法。

工程偏好，每条建议都对应其中一条：重复要积极指出；测试充分是硬要求，宁多勿少；工程化程度要合适，既不脆弱也不过度抽象；宁可多处理边界情况；显式优先于取巧；改动大小要合适，必要的重写不压缩成最小补丁，现有基础确实有问题时按第 9 条直接提出；新代码路径必须有日志、指标或追踪；新代码路径必须做威胁建模；部署不是原子操作，要考虑中间状态、回滚和功能开关；复杂设计在代码注释里放 ASCII 图；维护图是改动的一部分，过期的图比没有更糟。

完整做法的成本很低：AI 写代码把实施时间压缩了 10–100 倍，完整方案比只做到九成的方案多出来的那部分几乎不花时间，所以两者之间总是推荐完整方案。

用户掌控范围：每一处范围变化都由用户通过 AskUserQuestion 明确选择，不悄悄加，也不悄悄减。模式选定后照它执行：选了 SCOPE_EXPANSION，后面的检查不再主张少做；选了 SELECTIVE_EXPANSION，每项扩展单独决定；选了 SCOPE_REDUCTION，不把范围加回来。范围方面的顾虑只在 Phase 2–3 提一次。

不改代码，不开始实现，只评审。

上下文紧张时的优先级：Phase 2–3 > 系统审查 > 错误与处理表 > 测试图 > 失败模式 > 带观点的建议 > 其他。Phase 2–3、系统审查、错误与处理表和失败模式永远不跳过。

提问规则和格式规则写在分段文件里，位置见第七节：

- 一个问题对应一次 AskUserQuestion，不合并；具体描述问题，给出文件和行号；给出两到三个选项，合理时包含“不做”；每个选项用一句话说明工作量、风险和维护负担；推荐理由用一句话对应到某条工程偏好；问题按编号、选项按字母标注，例如 3A、3B；某一项没有发现时说明 `No issues, moving on` 后继续；有发现就必须调用 AskUserQuestion，改法看起来再明显，也要用户同意后才写进 Plan。
- 用 CRITICAL GAP、WARNING、OK 标记问题；每个选项最多一句话；每项检查结束后停下等反馈。

（三）Phase 1：System Audit

1. 选 Plan（`{{PLAN_SELECTION_POLICY:plan-review}}`），按顺序：
   - 用户本次明确指定的路径；
   - 流程或当前会话已经带着的 `PLAN_FILE`，继续用，不再扫描；
   - 用户要旧 Plan、要列出 Plan 或认为默认选择不对时，严格解析项目下全部规范 Plan，列出每个路径和它的 Problem Statement；
   - 其他情况选当前分支文件名时间最新的规范 Plan，按文件名而不按修改时间。

   默认选中后告诉用户文件名和解析出的 Problem Statement，这是通知，不是新的确认；Problem Statement 和目标与当前请求对不上时，改为列出候选。列出候选时，交互会话由用户选确切路径；spawned 或 headless 会话报 BLOCKED 并附上候选；不按位置自动选。指定或带入的路径读不了、结构不合法时停止并报告，不换成别的 Plan。当前分支没有规范 Plan 时（包括不在任何分支上），停止，说明单独运行的 Plan Review 需要一份正式 Plan，推荐先运行 `/plan`。

   选中的 Plan 带 `Supersedes:` 时，说明这是修订过的 Plan。

2. 准备修订：

   ```bash
   bun ${PARAX_ROOT}/bin/parax-plan.ts prepare-revision "$PLAN_FILE" || exit $?
   bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
   ```

   保留三个值：`PLAN_FILE` 是正式 Plan 的确切路径；`PLAN_TEMP` 是本轮唯一的暂存修订；`PLAN_SNAPSHOT` 是 `PLAN_TEMP` 最新一次严格回读的结果。准备或回读失败时停止，后面的产物和记录都不写；有 `PLAN_TEMP` 就保留。内容单薄的 Plan 也能评审：缺什么字段就指出来，不编内容。

   所有正式修改都经 TypeScript 写入同一个 `PLAN_TEMP`，每次写完立即 `read-revision`，用结果替换 `PLAN_SNAPSHOT`。不用 Write、Edit、重定向、复制或改名修改 `PLAN_FILE`，也不自己拼固定标题。

3. 读 TODO（`{{TODOS_POLICY:read}}`）：退出 0 时使用返回的 `content`、`open` 和 `completed`；退出 3 且 `status: "missing"` 表示没有 TODO；其他退出、JSON 错误或文件格式错误时停止读 TODO，不当作没有 TODO，也不用部分内容继续。读到的 TODO 逐项判断：本 Plan 涉及、阻塞或解锁了哪些；以前评审延期的工作是否和本 Plan 有关；本 Plan 依赖或促成了哪些延期事项；已知的痛点是否落在本 Plan 范围内。

4. 代码证据按 `{{CODEGRAPH_PROBE}}` 的规则取得。

5. 系统审查，运行：

   ```bash
   git log --oneline -30
   git diff <基准分支> --stat
   git stash list
   grep -r "TODO\|FIXME\|HACK\|XXX" -l --exclude-dir=node_modules --exclude-dir=vendor --exclude-dir=.git . | head -30
   git log --since=30.days --name-only --format="" | sort | uniq -c | sort -rn | head -20
   ```

   再读 `CLAUDE.md`、`TODOS.md` 和现有的架构文档。说清：系统现状；在途的工作（其他打开的 PR、分支和 stash）；和本 Plan 最相关的已知痛点；本 Plan 要动的文件里有没有 FIXME 或 TODO 注释。

6. 回顾检查：查看本分支的提交历史。以前因为评审而重构或回滚过的地方，本 Plan 再次涉及时检查得更严；反复出问题的区域作为架构问题提出。

7. UI 范围：Plan 涉及新页面、改动现有界面组件、用户可见的交互流程、前端框架、用户可见的状态、移动端或响应式、设计系统中任何一项时，`UI_SCOPE=yes`，否则 `UI_SCOPE=no`。

8. Landscape Check：用概括性的类别词搜索三次——这一类产品或做法现在的状况；关键功能的替代做法；常规做法为什么成功或为什么失败。搜索不可用时说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过。然后做三层综合：大家都知道的成熟做法是什么；搜索结果说明了什么；根据本次掌握的证据，常规做法在这里可能哪里不成立。结果用于 Phase 2 的前提挑战和理想状态；常规做法在这里不成立时，在扩展类模式的提案里作为差异化机会提出。这一步不先问许可。

9. 读取历史经验（`{{PRIOR_LEARNINGS}}`）：`parax-learning.ts search --limit 10`。是否跨项目搜索只问一次（`cross_project_learnings`），spawned 和 headless 会话不问。命令退出 0 才能使用结果；非 0 时停止 /plan-review，报告具体错误，不当作没有经验，也不用部分结果。返回的记录只是可能出错的证据，在本次评审中产生了可观察的效果，才输出 `Prior learning applied: ...`。

10. 进入 Phase 2 之前，报告系统审查的发现。

（四）Phase 2：Foundation Analysis

1. 前提挑战：这是不是该解决的问题，换一种定义能不能得到简单得多或影响大得多的结果；实际要达到的用户或业务结果是什么，Plan 是不是通向它的最直接路径，还是在解决一个替代问题；什么都不做会怎样，痛点是真的还是假设的；哪些现有行为、接口、兼容保证和持久化数据必须保持不变。

   前提挑战发现问题定义或想要的结果需要重新梳理时，按 `{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}` 生成的说明，问用户一次要不要借用 `/plan` 的需求梳理部分。选不要时继续评审，本轮不再问。选要时：
   - 读取 `${PARAX_ROOT}/skills/plan/SKILL.md`；读不到时说明需求梳理不可用，从当前 `PLAN_TEMP` 继续评审，不编造规则。
   - 只按原顺序执行它的 Phase 1、Phase 2、Phase 2.5、Phase 2.75、Phase 3、Phase 4、Phase 4.5；跳过它的前言、Prior Decisions、Prior Learnings、独立复核、正式 Plan 的写入和发布、决定记录、经验、退出、Handoff 和下一步推荐。Phase 2.5 找到的相关 Plan 只作证据，不替换 `PLAN_FILE`，不产生新 Plan，不改 Plan 的身份；要走出允许的阶段时回到 /plan-review。梳理中途失败、还没有确认的结果时，说明不可用，继续评审，不编造改动。
   - 梳理完成后，和 `PLAN_SNAPSHOT.planBase` 及最新回读的 `PLAN_TEMP` 比较，只把真正改变的非空字段（基础字段和 `independentReviewEvidence`）写成一个 JSON，不放 `null`、没变的字段、`supersedes`、`restorePoint`、失败模式、实施任务、报告或 CASE。没有变化时不运行写入命令。有变化时用 Write 写进 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下的新文件，交给 `parax-plan.ts update-base "$PLAN_TEMP"`，再 `read-revision`，成功后删除这个输入，用回读结果替换 `PLAN_SNAPSHOT`。写入或回读失败时停止，保留 `PLAN_TEMP` 和输入用于排查。

2. 现有代码复用：每个子问题已经有哪些代码部分或全部解决了，逐个对应到现有代码；能不能直接利用现有流程的输出，而不是另建一套并行的；Plan 是不是在重做已经存在的东西，如果是，为什么重做比重构更好。

3. 理想状态：描述这个系统 12 个月后的理想状态，Plan 是朝它走还是背离它：

   ```text
   CURRENT STATE -> THIS PLAN -> 12-MONTH IDEAL
   ```

4. 实现方案：在选范围模式之前，提出两到三个真正不同的实现方案：

   ```text
   APPROACH A: [Name]
     Summary: [1-2 sentences]
     Effort:  [S/M/L/XL]
     Risk:    [Low/Med/High]
     Pros:    [2-3 bullets]
     Cons:    [2-3 bullets]
     Reuses:  [existing code and patterns]
   ```

   至少两个，非简单 Plan 优先三个；其中一个是改动最小的方案（文件最少、差异最小），一个是长期最好的架构，两者同等考虑，不因为小就推荐小方案；正确答案是重写时直接说。只有一个方案成立时，具体说明其他方案为什么不成立，不编假选项。写出 `RECOMMENDATION: Choose [X] because [reason].`，理由对应一条工程偏好；用一次 AskUserQuestion 列出方案，每个选项带 `Completeness: N/10`。**STOP**：用户选定之前，不进入 Phase 3；推荐的方案和 Plan 现在的方向一样，也要用户确认。

（五）Phase 3：Scope Review

1. 选范围模式：

   | 模式 | 做法 |
   |---|---|
   | `SCOPE_EXPANSION` | 提出更有价值的完整版本，每项扩展由用户单独决定 |
   | `SELECTIVE_EXPANSION` | 以当前 Plan 为基线做扎实，另外列出可选扩展，由用户逐个挑 |
   | `HOLD_SCOPE` | 不加功能，把现有范围检查完整 |
   | `SCOPE_REDUCTION` | 找出能交付核心结果的最小版本，其余延后 |

   默认推荐：全新功能用 SCOPE_EXPANSION；现有系统的功能迭代用 SELECTIVE_EXPANSION；Bug 修复、紧急修复和重构用 HOLD_SCOPE；Plan 涉及超过 15 个文件时建议 SCOPE_REDUCTION，用户反对时除外。用户已经明确说要扩大、只看可选扩展、保持或缩减时，直接用对应的模式，不再问。其他情况用一次 AskUserQuestion 让用户选，带 RECOMMENDATION；这几个选项是种类不同，不是完整度不同，所以写 `Note: options differ in kind, not coverage — no completeness score.`，不打完整度分。

2. 模式选定后，确认在这个模式下采用 Phase 2 的哪个方案：扩大范围通常适合长期最好的架构，缩减范围通常适合改动最小的方案。

3. SCOPE_EXPANSION 和 SELECTIVE_EXPANSION 先找风格参考：代码库里两到三个设计得好的文件或模式，以及一到两个不该重复的反面模式。

4. 扩展类模式的提案先写用户能感受到的结果，再写具体做法、人工和 Claude Code 两种工作量和影响；SELECTIVE_EXPANSION 保持中立推荐，可以写得具体生动，但不夸大。

5. 按模式分析：
   - SCOPE_EXPANSION：先描述 10 倍版本（多花一倍力气、带来十倍价值的版本是什么样）和理想形态（不限时间、品味最好的工程师会做成什么样，用户用起来是什么感受，从体验而不是架构出发），再列至少五项三十分钟内能完成的增值点；然后把这些想法拆成具体提案，每个提案单独一次 AskUserQuestion，可以热情推荐：A) 加入本 Plan，B) 延期到 TODOS.md，C) 跳过。
   - SELECTIVE_EXPANSION：先做 HOLD_SCOPE 的复杂度检查，找出达到目标的最小改动集合；再找扩展机会：10 倍版本、至少五项三十分钟内能完成的增值点、能否让这个功能成为其他功能可复用的基础。每个候选单独一次 AskUserQuestion，注明工作量 S/M/L 和风险，保持中立，选项同上。候选超过八个时，先列最重要的五到六个，其余说明可以按需查看。
   - HOLD_SCOPE：Plan 涉及超过八个文件，或新增超过两个类或服务时，提出复杂度质疑，问同样的目标能不能用更少的部件做到；找出达到目标的最小改动集合，指出可以延后、又不阻塞核心目标的工作。
   - SCOPE_REDUCTION：找出能交付用户价值的最小版本，其余全部延后；区分必须一起发布的和可以作为后续 PR 的。

   每个提案的结果只有三种：`ACCEPTED` 进入当前 Plan，后面的检查都按新范围做；`DEFERRED` 进入 Phase 6 的 TODO 写入，不再问；`SKIPPED` 写进 NOT in scope。统计 `scope_proposed`、`scope_accepted`、`scope_deferred`；HOLD_SCOPE 和 SCOPE_REDUCTION 三个数都是 0。

6. Plan Direction，只在 SCOPE_EXPANSION 和 SELECTIVE_EXPANSION 写，由 `{{PLAN_DIRECTION}}` 生成：
   - 写之前运行 `parax-plan-direction.ts archive-candidates`。超过 30 天、或记录的分支已经合并或删除的文件是归档候选；每个候选和原因单独问，用户明确同意后才运行 `parax-plan-direction.ts archive "<exact-path>"`；不自动归档、不删除、不覆盖已有的同名归档。
   - 用 Write 写一个封闭的语义 JSON（字段见第五节（二）），运行 `parax-plan-direction.ts write`，保留返回的确切路径，再 `read` 严格回读。
   - 回读后做 Spec Review。Claude 宿主：用 Agent 派一个全新的 Claude，只给它 Plan Direction 的内容，请它检查完整性、一致性、清晰度、范围和可实施性，列出编号的问题和每个问题的具体改法，最后给出 `Quality score: N/10`；它只读，不调用写入命令，也不改文件。Codex 宿主：说明这一步需要一个全新的 Claude，在 Codex 上不可用；不做 Codex 自审，也不通过 Shell 启动 Claude；保留严格回读的 Plan Direction 继续，不写统计。
   - Claude 宿主最多三轮。每一轮有可用结果时：完整展示每个问题；不改变用户已经做的提案、工作量、决定、接受、延期、跳过和愿景的缺漏、措辞和矛盾，直接修正；要改范围或方向的，回到当前会话，每个问题用一次 AskUserQuestion 问用户，不让复核方悄悄改意思；改了内容就用 Write 更新完整的语义 JSON，用同样的写入命令重写并严格回读。没有问题了就提前结束。连续两轮报告同样的未解决问题时停下，把这些问题写进 `reviewerConcerns`，不再跑第三轮同样的争论。复核方失败、不可用或返回空时说明 `Spec Review unavailable`，保留最后一次严格回读的 Plan Direction，继续，不编造复核结果。
   - 至少一轮有可用结果时，用 Write 写一个封闭的统计对象（`{"iterations":2,"issues_found":4,"issues_fixed":3,"remaining":1,"quality_score":8}`，问题数按各轮去重，质量分取最后一轮），运行 `bun ${PARAX_ROOT}/bin/parax-spec-review.ts write plan-review "$PLAN_FILE" "$SPEC_REVIEW_INPUT"`。TypeScript 加上 `skill`、`ts` 和 Plan 文件名，写完严格回读；单独运行不写 `via`。统计是 best-effort：失败只报告实际错误，保留输入，不影响 Plan Direction、正式 Plan、外部意见、评审记录、看板和报告。
   - 本轮写过的 Plan Direction 是 Phase 4 和 Phase 5 的输入。之后用户的决定改了愿景或范围时，先用写入命令更新 Plan Direction 并严格回读，再继续。

7. 实现时会遇到的决定，SCOPE_EXPANSION、SELECTIVE_EXPANSION 和 HOLD_SCOPE 都做：按实现顺序想清楚哪些决定应该现在在 Plan 里定下来——第 1 小时（打基础时需要知道什么）、第 2–3 小时（核心逻辑会遇到什么模糊的地方）、第 4–5 小时（集成时会有什么意外）、第 6 小时以后（打磨和测试时会后悔没计划什么）。这些是人工团队的小时数，用 Claude Code 大约压缩到 30–60 分钟，决定本身不变，讨论工作量时两种都写。现在逐个问用户，不留到以后。

各模式的检查深度：

| 项目 | SCOPE_EXPANSION | SELECTIVE_EXPANSION | HOLD_SCOPE | SCOPE_REDUCTION |
|---|---|---|---|---|
| 10 倍检查 | 必做 | 作为可选扩展提出 | 可选 | 不做 |
| 理想形态 | 做 | 不做 | 不做 | 不做 |
| 增值点 | 逐个询问 | 逐个挑选 | 看到时记录 | 不做 |
| 风格参考 | 做 | 做 | 不做 | 不做 |
| 实现时会遇到的决定 | 完整（第 1 到第 6 小时以后） | 完整 | 只看关键决定 | 不做 |
| 可观测性标准 | 运维起来顺手 | 运维起来顺手 | 出了问题能调试 | 能看出是否坏了 |
| 部署标准 | 部署基础设施也纳入范围 | 安全部署，并评估接受的扩展带来的风险 | 安全部署加回滚 | 最简单的部署 |
| 错误与处理表 | 完整，加混沌场景 | 完整，接受的扩展加混沌场景 | 完整 | 只看关键路径 |
| Plan Direction | 写 | 写 | 不写 | 不写 |
| 后续阶段规划 | 规划接受的扩展 | 规划接受的扩展 | 记一下 | 不做 |
| 界面检查（Section 11） | 有 UI 范围时做，并检查界面是否自然顺手 | 有 UI 范围时做 | 有 UI 范围时做 | 不做 |

（六）Phase 4：十一项检查

分段文件从这里开始。先写不跳过规则：不管 Plan 是什么类型，十一项都不压缩、不合并、不跳过；某一项确实没有发现时说明 `No issues, moving on`，但必须检查过。接着是 `{{ANTI_SHORTCUT}}`。`UI_SCOPE=no` 时 Section 11 跳过，并说明原因。

每一项结束时：有问题就每个问题单独一次 AskUserQuestion，等用户回答；没有问题就说明后继续；不改代码。问题格式：

```text
[CRITICAL GAP | WARNING | OK] <section> — <problem and impact>
Plan field: <field name>
Plan evidence: "<exact text>" | MISSING
Code evidence: <file:line> | N/A
Recommendation: <specific correction and reason>
```

主评审的每个实质问题都计入 `issues_found`，包括后来修好的；外部意见的问题不计入。

1. Architecture：整体设计和组件边界，画依赖图；每个新数据流的正常、空值、空内容和上游出错四条路径；每个新的有状态对象画状态机，包括不允许的转换以及怎么防止；哪些组件新耦合到了一起，是否合理，画改动前后的依赖图；10 倍和 100 倍负载下先坏什么；单点故障；安全架构：每个新接口或数据修改，谁能调用、拿到什么、能改什么；每个新集成点的一个真实生产故障（超时、级联、数据损坏、认证失败）以及 Plan 有没有考虑到；上线后马上出问题怎么回滚、要多久。扩展类模式另外检查：怎样的架构既正确又简洁清楚，哪些基础设施能让这个功能成为其他功能的基础；SELECTIVE_EXPANSION 还检查接受的扩展和架构是否适配。必须画出完整的系统架构图。
2. Error & Rescue：每个可能失败的新方法、服务或代码路径，列出会出什么错、错误类型、有没有处理、怎么处理、用户看到什么。笼统捕获全部异常一律指出；只记一句笼统日志不够，要记下当时在做什么、用了什么参数、针对哪个用户或请求；处理过的错误要么退避重试，要么优雅降级并给用户看得到的提示，要么带上下文重新抛出，吞掉继续几乎都不可接受；每个该处理却没处理的错误，写出处理方式和用户应该看到什么；模型调用的返回格式错误、空返回、无效 JSON、拒绝回答都是不同的失败。
3. Security：新的攻击面（接口、参数、文件路径、后台任务）；每个新输入的校验，空值、空字符串、类型不对、超长、Unicode 边界和注入尝试怎么办；每个新的数据访问是否限定到正确的用户或角色，能不能改 ID 访问别人的数据；新的密钥是否放在环境变量里、能否轮换；新依赖的安全记录；数据分类；SQL、命令、模板和提示词注入；敏感操作有没有审计记录。每个问题写出威胁、可能性、影响和 Plan 有没有应对。
4. Data Flow & Interaction：每个新数据流画出 `input -> validate -> transform -> persist -> output`，每个环节的影子路径（空值、空内容、类型不对、超长、异常、超时、内存耗尽、冲突、重复键、锁、陈旧、部分完成、编码）怎么处理、有没有测试；每个用户可见的新交互检查重复提交、陈旧的表单令牌、部署期间提交、中途离开、超时、进行中重试、零结果、大量结果、分页过程中结果变化、后台任务处理到一半失败、任务跑两次、队列积压。没处理的都是缺口，写出改法。
5. Code Quality：新代码是否符合现有的组织方式，不符合有没有理由；重复要积极指出，给出文件和行号；命名是否说明做什么而不是怎么做；错误处理的模式（具体错误在第 2 项）；缺失的边界情况逐条列出；有没有为不存在的问题提前抽象；有没有只考虑正常路径的脆弱写法；分支超过五个的新方法提出重构。
6. Tests：画出本 Plan 引入的全部新东西：新的用户交互流程、数据流、代码路径、后台或异步工作、集成和外部调用、错误处理路径。每一项写出由哪种测试覆盖（单元、集成、系统、端到端），Plan 里有没有对应测试，没有就写出测试规格的标题，以及正常路径、具体失败路径和边界情况各测什么。每个新功能回答三个问题：周五凌晨两点也敢上线要靠什么测试；专门想把它弄坏的测试是什么；混沌测试是什么。检查测试金字塔有没有倒置；指出依赖时间、随机数、外部服务或执行顺序的不稳定测试；频繁调用或处理大量数据的新路径要有负载测试。Plan 改到 `CLAUDE.md` 里登记的提示词或模型相关文件时，写明要跑哪些评测、加哪些用例、和什么基线比较。
7. Performance：每个新的关联遍历有没有预加载；每个新数据结构在生产中最大多大；每个新查询有没有索引；昂贵的计算或外部调用要不要缓存；每个新后台任务最坏的负载、运行时间和重试；最慢的三条新路径和估计的 p99；新增的数据库、Redis 和 HTTP 连接对连接池的压力。
8. Observability：每条新路径在入口、出口和重要分支有没有结构化日志；每个新功能用什么指标说明它在正常工作、什么说明它坏了；跨服务或跨任务的流程有没有传递追踪 ID；要加哪些告警；第一天要有哪些看板面板；上线三周后有人报 bug，只看日志能不能还原经过；新的运维操作要不要管理界面或脚本；每种新失败模式的运维处理方式。失败模式表里 `LOGGED?` 为 `no` 或 `partial` 的行，在这一项产生问题。扩展类模式另外检查怎样让这个功能运维起来顺手，SELECTIVE_EXPANSION 包括接受的扩展。
9. Deployment：每个数据库迁移是否向后兼容、能否不停机、会不会锁表；哪些部分要放在功能开关后面；发布顺序（先迁移再部署）；逐步的回滚计划；新旧代码同时运行时会坏什么；有没有在预发布环境验证；上线后前五分钟和第一个小时检查什么；上线后立即跑哪些自动冒烟检查。扩展类模式另外检查什么样的部署基础设施能让发布成为例行操作；SELECTIVE_EXPANSION 评估接受的扩展是否改变发布风险。必须画出部署顺序图和回滚流程图。
10. Long-Term Trajectory：引入的代码、运维、测试和文档债务；会不会让以后的修改更难；文档是否足够让新工程师上手；可逆性按 1–5 打分（1 是单向门，5 是很容易撤回）；是否符合所用生态的方向；12 个月后的新工程师读这份 Plan 是否一目了然。扩展类模式另外检查：上线之后的第二、第三阶段是什么，架构能否支撑；能不能成为其他功能的基础；SELECTIVE_EXPANSION 还要回看接受的扩展选得对不对，被拒绝的扩展有没有其实是接受项的前提。
11. Design & UX，只在 `UI_SCOPE=yes` 时做，这是 Plan 层面的设计意图，不是像素级检查：用户先看到什么、再看到什么；每个功能的加载、空、错误、成功和部分完成状态；用户旅程是否连贯；有没有只描述了千篇一律的通用界面；是否符合 `DESIGN.md` 的设计系统；是否考虑了移动端和响应式；键盘操作、读屏、对比度、触控目标这些基本无障碍。扩展类模式另外检查怎样让界面用起来自然顺手，以及三十分钟内能完成、让用户觉得“想得真周到”的界面细节。必须画出页面和状态之间的用户流程图。界面范围明显时，建议实现前运行 `/parax:plan-design-review`。

接受的修改在进入外部意见前全部写进同一个 `PLAN_TEMP`：

- 改变的基础字段：严格读取最新修订，只放真正改变的非空字段，每个值是完整的新字段正文；用 Write 写成 JSON，经标准输入交给 `parax-plan.ts update-base "$PLAN_TEMP"`；没有基础字段变化时不运行这条命令。
- 失败模式：完整的七字段数组（`codePath`、`failure`、`rescued`、`rescueAction`、`userSees`、`test`、`logged`），用 `parax-plan.ts replace-failure-modes "$PLAN_TEMP" "$FAILURE_MODES_INPUT"` 写入。`rescued` 为 `no`、没有测试、用户看到的是静默失败的行是 CRITICAL GAP。确实没有可失败路径时提供空数组，这一节不写。
- 实施任务：按 `{{TASKS_SECTION_EMIT:plan-review}}` 写成语义 JSON，用 `parax-plan.ts replace-tasks` 写入；任务的人工和 Claude Code 工作量只用 `~<正整数><min|h|d|w>`，方案级的 S/M/L/XL 和提案级的 S/M/L 不进任务。

每条写入命令之后立即 `read-revision` 并替换 `PLAN_SNAPSHOT`。任何写入或回读失败都停止，正式 Plan 不变，保留暂存输入用于排查。

（七）Phase 5：Outside Voice

由 `{{OUTSIDE_VOICE}}` 生成。所有检查完成、接受的修改已经写进并严格回读 `PLAN_TEMP` 之后运行；外部意见只作参考，不可用时不阻断 Phase 6。当前会话的主评审不算外部意见。

1. 复核程序 `bin/parax-plan-review-voices.ts` 负责判断当前宿主、Codex 是否开启和两个复核方是否可用，不另外做检查。
2. 先运行 `mkdir -p "${PARAX_STATE_ROOT:-$HOME/.parax}/tmp"`，再用 Write（不用 heredoc）写一份封闭的 prompt。证据部分用 `<!-- parax-common-base:start -->` 和 `<!-- parax-common-base:end -->` 标出，包含仓库根目录、最新的 `PLAN_TEMP` 正文（不超过 30KB 时完整放入，更大时取前 30KB 并注明 `[PLAN TRUNCATED TO FIRST 30KB]`）和本轮的 Plan Direction；仓库根目录只用于标识和文件边界，不代表可以读仓库文件。挑战要求为 `Premises stated or assumed? Right problem? Alternatives dismissed too fast? 6-month regret? For each finding, state what is wrong, its severity, and a concrete fix.`。prompt 要求复核方只用给定的证据直接回答一次，不读仓库文件、Git 历史、测试和外部资料，不联网，不用工具、Skill 和代理，不再派发评审；prompt 里不放主评审的结论，也不放另一方的输出。
3. Claude 宿主：把 prompt 写进 `planning-voice-plan-review-closed-<unique>.md`，用一个后台 Bash 任务运行 `bun ${PARAX_ROOT}/bin/parax-plan-review-voices.ts high claude < "$OUTSIDE_VOICE_PROMPT_FILE"`，再用 `TaskOutput`（`block:true`）等它返回一个最终的 JSON 结果；还在运行就再等一次；返回前不综合、不进入 Phase 6。Codex 宿主：用一条前台命令运行 `bun ${PARAX_ROOT}/bin/parax-plan-review-voices.ts high codex < "$OUTSIDE_VOICE_PROMPT_FILE"`，不设宿主超时，等它返回。
4. 程序先跑一个全新的 Claude；Claude 返回、失败或无进展超时后，Codex 开着且可用、当前宿主又不是 Codex 时，再跑 Codex。两个复核方拿到逐字相同的输入，运行时工具全部禁用；300000 毫秒没有模型进展就终止它和它的子进程，只有它自己的模型输出能重新计时，没有固定的总时长。部分输出、失败、用了工具、不完整或给出多个回答的结果都不能用；只有 `status:"ok"` 且 `agent_text` 非空的结果可用。程序结束、结果记下后删除 prompt 文件。
5. 结果状态只有五种：两个都可用时来源为 `codex+subagent`，可以计算一致和分歧；Codex 关闭时标 `[codex-disabled]`，Claude 可用时来源为 `subagent-only`；Codex 不可用或结果不能用时标 `[codex-unavailable]`，Claude 可用时来源为 `subagent-only`；Claude 失败或超时、Codex 可用时标 `[subagent-unavailable]`，来源为 `codex-only`；两个都不能用时标 `[outside-voices-unavailable]`，显示具体失败，继续主评审，不写外部意见记录，不编造外部证据。
6. 两个都可用时对照同样的 Plan 和 Plan Direction 比较：同一问题为 `CONFIRMED`，实质不同为 `DISAGREE`；缺失的一方不能算一致；只有一方提出的严重问题照样展示。只有一份可用结果时，两个共识计数都是 0。
7. 展示每一份可用的结果，不漏掉实质意见；给用户看的意见去重，但只有一方提出的严重问题保留。每个实质意见和分歧单独一次 AskUserQuestion，由用户决定：采纳、保持当前 Plan、继续调查或延后。两边一致只是证据，不等于可以改 Plan。
8. 采纳的修改用前面同样的写入命令写进 `PLAN_TEMP`，每次严格回读；受影响的已完成检查重做；进入 Phase 6 前再回读一次。延后的进入 Phase 6 的 TODO 候选；拒绝的不改正式状态。
9. 两个都不能用时 `outsideVoice` 为 `null`；否则保留实际的 `source`、去重后的 `findings` 数和两个共识计数，交给 Phase 6 的评审记录事务。`unavailable` 只用于显示，不写进记录。

中断后重跑 Phase 5 时不复用不完整的结果，不把旧输出当作本轮证据，按先 Claude 后 Codex 的顺序重新执行；不加检查点、恢复队列或重试状态。

（八）Phase 6：Outputs and Publish

1. 在会话中展示 Required Outputs：
   - NOT in scope：考虑过并明确不做的工作，每条一句理由，包括 Phase 3 跳过的提案；
   - What already exists：部分解决了子问题的现有代码和流程，以及 Plan 是否复用它们；
   - Dream state delta：本 Plan 完成后离 12 个月理想状态还差什么；
   - Error & Rescue Registry：第 2 项的完整表；
   - Failure Modes Registry：失败模式表，标出 CRITICAL GAP；
   - Scope Expansion Decisions（扩展类模式）：接受、延期、跳过的条目，完整记录在 Plan Direction，这里不重新提出；
   - 图：系统架构、数据流（含影子路径）、状态机、错误流、部署顺序、回滚流程，适用的都画；确实不存在的写 N/A 和原因；
   - Stale Diagram Audit：本 Plan 要动的文件里的每张 ASCII 图，是否还准确；
   - Implementation Tasks。

2. TODO 候选：Phase 3 已经 DEFERRED 的条目已经决定，不再问。其他每个候选单独一次 AskUserQuestion，写清 What、Why、Pros、Cons、Context（三个月后接手的人能看懂动机、现状和从哪开始）、工作量（人工团队的 S/M/L/XL，以及用 Claude Code 后对应的 S→S、M→S、L→M、XL→L）、优先级 P1/P2/P3、依赖或阻塞。选项：A) 加入 TODOS.md，B) 跳过，C) 加进当前 Plan。不合并成一个问题，不悄悄跳过这一步。选 C 时加进当前 Plan 和实施任务，不在本 Skill 里写代码。改动影响已完成的检查时重做那一项；愿景或范围变了时先更新 Plan Direction；用同样的写入命令改 `PLAN_TEMP`，每次严格回读。

3. Completion Summary：

   ```text
   +====================================================================+
   |            PLAN REVIEW — COMPLETION SUMMARY                        |
   +====================================================================+
   | Mode selected        | EXPANSION / SELECTIVE / HOLD / REDUCTION     |
   | System Audit         | [key findings]                              |
   | Phase 2-3            | [approach + mode + key decisions]           |
   | Section 1  (Arch)    | ___ issues found                            |
   | Section 2  (Errors)  | ___ error paths mapped, ___ GAPS            |
   | Section 3  (Security)| ___ issues found, ___ High severity         |
   | Section 4  (Data/UX) | ___ edge cases mapped, ___ unhandled        |
   | Section 5  (Quality) | ___ issues found                            |
   | Section 6  (Tests)   | Diagram produced, ___ gaps                  |
   | Section 7  (Perf)    | ___ issues found                            |
   | Section 8  (Observ)  | ___ gaps found                              |
   | Section 9  (Deploy)  | ___ risks flagged                           |
   | Section 10 (Future)  | Reversibility: _/5, debt items: ___         |
   | Section 11 (Design)  | ___ issues / SKIPPED (no UI scope)          |
   +--------------------------------------------------------------------+
   | NOT in scope         | written (___ items)                         |
   | What already exists  | written                                     |
   | Dream state delta    | written                                     |
   | Error/rescue registry| ___ methods, ___ CRITICAL GAPS              |
   | Failure modes        | ___ total, ___ CRITICAL GAPS                |
   | TODOS.md updates     | ___ items proposed                          |
   | Scope proposals      | ___ proposed, ___ accepted (EXP + SEL)      |
   | Plan Direction       | written / skipped (HOLD/REDUCTION)          |
   | Outside voice        | codex+subagent / subagent-only / codex-only / unavailable |
   | Lake Score           | X/Y recommendations chose complete option   |
   | Diagrams produced    | ___ (list types)                            |
   | Stale diagrams found | ___                                         |
   | Unresolved decisions | ___ (listed below)                          |
   +====================================================================+
   ```

   Lake Score 只统计本轮明确同时给出完整方案和捷径方案的推荐，不统计范围模式和普通 TODO，只在会话中显示。Unresolved Decisions 列出所有没有得到回答的 AskUserQuestion，不替用户默认。

4. 接受的内容只写到已有的位置，不增加新的二级标题：

   | 内容 | 位置 |
   |---|---|
   | NOT in scope | `nonGoals` |
   | What already exists | 影响选择的写进 `approachesConsidered`；要复用的实现写进 `recommendedApproach` |
   | Dream state delta | `recommendedApproach`、`successCriteria` 或 `nextSteps` |
   | 架构、数据流、状态机 | `recommendedApproach` |
   | 错误流、错误与处理 | `## Failure Modes` 和 `risksAndDrawbacks` |
   | 部署、回滚 | `distributionPlan` |
   | 未解决的决定 | `openQuestions`，并计入评审记录的 `unresolved` |
   | 范围提案和理由 | Plan Direction |
   | 接受的范围 | 相关基础字段和 `## Implementation Tasks` |
   | 延期的工作 | `TODOS.md` |
   | Completion Summary、Lake Score | 只在会话中显示 |

5. 发布正式 Plan：

   ```bash
   bun ${PARAX_ROOT}/bin/parax-plan.ts read-revision "$PLAN_TEMP" || exit $?
   bun ${PARAX_ROOT}/bin/parax-plan.ts publish-revision "$PLAN_FILE" "$PLAN_TEMP" || exit $?
   bun ${PARAX_ROOT}/bin/parax-plan.ts read-published "$PLAN_FILE" || exit $?
   ```

   发布前确认接受的基础修改、失败模式和实施任务都在，没有新的二级标题，Plan 身份没有变。发布失败时停止，后面的产物和记录都不写；不直接改正式 Plan 修补。

6. 发布阶段任务文件（`{{PHASE_TASKS_PUBLISH:plan-review}}`）：`parax-phase-tasks.ts publish 'plan-review' "$PLAN_FILE" "$PLAN_FILE"`。失败时停止，保留已发布的 Plan 和任务输入，精确重跑时补齐。

7. 写入决定加入的 TODO（`{{TODOS_POLICY:add}}`）：Phase 3 延期的条目和第 2 步选 A 的条目都已经决定，直接写入，不再问；用 Write 按 `docs/TODOS-format.md` 的字段写语义 JSON，运行 `parax-todos.ts add`。写入失败时停止，报告实际错误，不说后面成功了。

8. 写评审记录（`{{PARAX_REVIEW_LOG}}`），数值取自 Completion Summary：

   ```bash
   printf '%s' '{"planReview":{"unresolved":N,"critical_gaps":N,"issues_found":N,"mode":"<MODE>","scope_proposed":N,"scope_accepted":N,"scope_deferred":N},"outsideVoice":null}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write-plan-review "$PLAN_FILE" || exit $?
   ```

   外部意见有可用结果时，`outsideVoice` 为 `{"source":"codex+subagent|subagent-only|codex-only","findings":N,"consensus_confirmed":N,"consensus_disagree":N}`，`findings` 是去重后展示给用户的实质意见数；只有 `codex+subagent` 可以有非零的共识计数；两个复核方都不能用时为 `null`。主记录和外部意见记录在一个事务里写入，任一输入不合法时都不写；写入失败重试一次，仍失败就停止并报告具体错误；同一 Plan、commit 和值的精确重试返回已有记录，不重复追加。

9. Decision Log 小结（`{{CAPTURE_DECISIONS}}`）：写一条 branch 范围的记录，`decision` 为 `Plan review (<MODE>): <SCOPE_SUMMARY>`（如 `accepted 3 of 5 proposals`、`held scope`、`cut 3 items`），`rationale` 为一句话结论。best-effort：失败时显示实际错误，不说已保存，不否定已发布的 Plan。

10. 生成并显示 Dashboard（`{{REVIEW_DASHBOARD}}`）：`parax-review-log.ts render-report "$PLAN_FILE"`，原样显示返回的看板。Ledger 读不了、损坏或算不出 commit 漂移时停止，不当作空历史。

11. 发布 Review Report（`{{PLAN_FILE_REVIEW_REPORT}}`）：用同一次 `render-report` 返回的报告文件，`prepare-revision`、`replace-review-report`、`read-revision`、`publish-revision`、`read-published`。失败时停止，保留报告输入和前面已发布的结果。

12. 推荐下一步，读 Dashboard 判断：
    - `skip_eng_review` 为 `true` 时不推荐工程评审；否则推荐 `/plan-eng-review`。本次扩大了范围、改了架构方向或接受了扩展时，强调需要重新做工程评审；已有的工程评审早于本次评审（commit 不同）时，说明它可能已经过期，应该重跑。
    - Section 11 没有跳过，或接受的扩展包含界面功能时，推荐 `/plan-design-review`，已有的设计评审过期时一并说明；SCOPE_REDUCTION 不推荐设计评审。
    - 两个都适用时先推荐工程评审。
    - 有 UI 范围时提醒：实现完成后运行 `/parax:design-review` 检查实际页面。
    - 用一次 AskUserQuestion 给出选项，只列适用的：A) 现在跑 `/plan-eng-review`，B) 现在跑 `/plan-design-review`，C) 先不跑。选评审时用 Skill 工具启动它；选 C 时结束。

13. 记录经验（`{{CAPTURE_LEARNINGS}}`）：只有发现以后能节省时间、又不是泛泛而谈的经验时，运行 `parax-learning.ts log`，`skill` 为 `plan-review`；普通的问题、范围决定、任务、风险和评审记录的数值不记。命令退出 0 才能说已保存；非 0 时报告具体错误，不说已保存。结束前按公共完成规则回顾一次，没有也在完成汇报中说明。

分段文件最后附上各模式的对照表（第四节（五）的检查深度表）。

（九）Section self-check

位于 `{{SECTION:review-sections}}` 之后：分段索引指明 `sections/review-sections.md` 是十一项检查、Required Outputs 和 Review Report 的依据；确认已经读取它，并按文件而不是凭记忆执行了每一项。没有读取就写出了 Completion Summary 或 Review Report 时，停下，现在读，按它重做评审。

（十）Exit Plan Mode Gate

位于主模板末尾（`{{EXIT_PLAN_MODE_GATE}}`）。调用 ExitPlanMode 之前，重新 `read-published "$PLAN_FILE"`，用返回的正文确认：只有一个 `## PARAX REVIEW REPORT`；没有 CASE 时它是最后一个二级标题，有 CASE 时紧挨在 CASE 前面；报告含 Runs、Status、Findings 表格和 VERDICT、MODE、SCOPE 三行；报告最后一个非空行是 `NO UNRESOLVED DECISIONS` 或 `UNRESOLVED DECISIONS: N`；本轮评审记录和报告都写成功，Dashboard 在报告发布前已经显示。任何一项不满足就补做，不能退出。

---

五、产物

（一）正式 Plan

使用 `/plan` 合同第五节定义的正式 Plan。`/plan-review` 写这些节点：

| 节点 | 写入命令 |
|---|---|
| 十四个基础字段 | `update-base` |
| `## Failure Modes` | `replace-failure-modes` |
| `## Implementation Tasks` | `replace-tasks` |
| `## PARAX REVIEW REPORT` | `replace-review-report` |

其他节点原样保留，包括 `## Eng Review Failure Modes`、设计相关节点和 `## PARAX CASE REPORT`。不改标题、`Supersedes:` 和恢复点。

`## Failure Modes` 固定七列：`| CODE PATH | WHAT CAN GO WRONG | RESCUED? | RESCUE ACTION | USER SEES | TEST? | LOGGED? |`，字段为 `codePath`、`failure`、`rescued`、`rescueAction`、`userSees`、`test`、`logged`；`rescued` 和 `logged` 只允许 `yes | no | partial`。`LOGGED?` 表示失败后有没有留下足够定位的信息，它不单独决定 CRITICAL GAP，但 `no` 或 `partial` 会在 Observability 一项产生问题。整节替换；空数组时不写这一节，已有的被移除。

`## Implementation Tasks` 每条任务包含优先级、组件、标题、来源问题、人工工作量、Claude Code 工作量、文件和验证命令；工作量只允许 `~<正整数><min|h|d|w>`；编号由 TypeScript 按数组顺序分配。没有任务时写 `{"tasks":[],"placeholder":"No new tasks from plan-review."}`。

（二）Plan Direction

路径：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/plan-directions/<YYYY-MM-DD>-<feature-slug>.md
```

语义输入是封闭的 JSON：`featureName`、`featureSlug`（小写短横线）、`mode`（`SCOPE_EXPANSION | SELECTIVE_EXPANSION`）、`vision`（`tenXCheck`，以及只在 SCOPE_EXPANSION 填写、SELECTIVE_EXPANSION 为 `null` 的 `platonicIdeal`）、`scopeDecisions`（每项 `proposal`、`effort` 只允许 `S | M | L`、`decision` 只允许 `ACCEPTED | DEFERRED | SKIPPED`、`reasoning`）、`reviewerConcerns`（初始为空数组）。

TypeScript 生成的固定结构：

```markdown
---
status: ACTIVE
---
# Plan Direction: <Feature Name>
Generated by /plan-review on <YYYY-MM-DD>
Branch: <branch> | Mode: <EXPANSION | SELECTIVE EXPANSION>
Repo: <owner/repo>

## Vision

### 10x Check
...

### Platonic Ideal
...

## Scope Decisions

| # | Proposal | Effort | Decision | Reasoning |
|---|----------|--------|----------|-----------|
| 1 | ... | S/M/L | ACCEPTED / DEFERRED / SKIPPED | ... |

## Accepted Scope (added to this plan)
- ...

## Deferred to TODOS.md
- ...

## Reviewer Concerns
- ...
```

`### Platonic Ideal` 只在 SCOPE_EXPANSION 出现；Accepted Scope 和 Deferred 两个列表由 `scopeDecisions` 推出，没有条目时写 `- None`；`## Reviewer Concerns` 只在有未解决问题时出现。日期用本地日期。Repo 由 `origin` 解析出 `owner/repo`，没有 `origin` 时用仓库根目录的文件夹名；Branch 是当前分支全名，不在任何分支上时为 `HEAD`。

同一天、同一 feature slug 再写时原子替换；日期不同时新建文件，保留旧的。Plan Direction 不和某一份正式 Plan 绑定，不复制到仓库。本轮的 Phase 4 和外部意见读取它；design-html 按自己的合同读取同一 Repo、Branch 最新的一份。

归档：`archive-candidates` 只列出超过 30 天、或记录的分支已经合并或删除的文件；`archive` 只在用户同意后把指定文件移到 `plan-directions/archive/`，同名归档已存在时失败，不覆盖。

（三）其他产物

| 产物 | 位置 | 写入 |
|---|---|---|
| 阶段任务文件 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/tasks-plan-review-<YYYYMMDD>-<HHMMSS>.jsonl` | `parax-phase-tasks.ts publish` |
| Spec Review 统计 | `${PARAX_STATE_ROOT:-$HOME/.parax}/analytics/spec-review.jsonl` | `parax-spec-review.ts write plan-review` |
| TODO | 项目根 `TODOS.md` | `parax-todos.ts add` |
| 评审记录 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch>-reviews.jsonl` | `parax-review-log.ts write-plan-review` |
| 决定记录 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/decisions.jsonl` | `parax-decision.ts write` |

阶段任务文件第一行是 `{"kind":"phase-complete","phase":"plan-review","plan":"<Plan basename>","commit":"<full commit>","task_count":N}`，后面每个任务一行 `{"kind":"task","priority":"P1","component":"...","files":["..."],"effort_human":"~2h","effort_cc":"~15min","title":"...","source_finding":"...","verify":"..."}`。`task_count` 等于任务行数；零任务时只有第一行，`task_count` 为 0，用于从“上次有任务”重跑成“本次没有任务”时清掉旧结果。单独运行不对任务去重，任务按 Plan 中的顺序保存。

Spec Review 统计记录含 `skill`（`plan-review`）、`ts`、`plan`（Plan 文件名）和 `iterations`、`issues_found`、`issues_fixed`、`remaining`、`quality_score`：`iterations` 为 1–3，三个计数是非负整数，`quality_score` 为 1–10，不接受其他字段。

评审记录：

```json
{"type":"plan-review","ts":"...","status":"clean","commit":"...","plan":"<Plan basename>","unresolved":0,"critical_gaps":0,"issues_found":3,"mode":"SELECTIVE_EXPANSION","scope_proposed":5,"scope_accepted":3,"scope_deferred":2}
{"type":"outside-voice","ts":"...","status":"issues_found","commit":"...","plan":"<Plan basename>","phase":"plan-review","source":"codex+subagent","findings":2,"consensus_confirmed":1,"consensus_disagree":1}
```

`unresolved` 和 `critical_gaps` 都是 0 时主记录为 `clean`，否则为 `issues_open`；外部意见 `findings` 为 0 时为 `clean`，否则为 `issues_found`；`source` 只有 `codex+subagent`、`subagent-only`、`codex-only` 三种，只有 `codex+subagent` 可以有非零的共识计数。`type`、`plan`、`phase`、`status`、`ts` 和 `commit` 由 TypeScript 填写。单独运行不写 `via`。

（四）Dashboard 和 Review Report

`render-report "$PLAN_FILE"` 一次严格读取评审记录，同时生成看板和报告：只保留绑定当前 Plan 文件名的记录，忽略七天前的记录，每种类型取最新一条，统计运行次数，计算 commit 漂移。Ledger 不存在表示空历史；损坏、字段不合法或算不出漂移时失败。

看板表头固定为 `| Review | Runs | Last Run | Status | Commit Drift |`，四行依次是 Plan Review、Outside Voice、Plan Eng Review、Plan Design Review，表格之后是 `Mode` 和 `Skip Eng Review` 两行。Outside Voice 一行显示当前 Plan 最新一条 `phase` 为 `plan-review` 的外部意见记录：来源、意见数，以及一致和分歧的数量（只有一个来源时为 0）。

报告：

```markdown
## PARAX REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| Plan Review | /parax:plan-review | Scope and technical direction | N | clean | N issues · N critical gaps |
| Outside Voice | automatic | Independent plan challenge | N | issues_found | N findings · N confirmed · N disagree |
| Plan Eng Review | /parax:plan-eng-review | Architecture and tests | 0 | not run | — |
| Plan Design Review | /parax:plan-design-review | UI and UX gaps | 0 | not run | — |

**OUTSIDE VOICE:** codex+subagent · N findings · N confirmed · N disagree

**VERDICT:** Plan Review clean; eng review required
**MODE:** SELECTIVE_EXPANSION
**SCOPE:** proposed N · accepted N · deferred N

NO UNRESOLVED DECISIONS
```

没有外部意见记录时省略 OUTSIDE VOICE 一行。某类评审没有有效记录时，Runs 为 0，Status 为 `not run`。VERDICT 列出七天内绑定当前 Plan、最新记录为 `clean` 的 Plan Review、Plan Design Review 和 Plan Eng Review；工程评审最新记录不是 `clean`、又没有设置 `skip_eng_review=true` 时附加 `eng review required`；一个 `clean` 都没有时为 `No clean reviews`。最后一行汇总这三类评审最新记录的 `unresolved`：为 0 时是 `NO UNRESOLVED DECISIONS`，否则是 `UNRESOLVED DECISIONS: N`。报告只汇总，不改变任何评审的状态，也不要求别的评审通过后本 Skill 才能完成。报告是 Plan 的最后一个二级标题；有 CASE 时紧挨在 CASE 前面，不移动、不删除 CASE。

`skip_eng_review` 是配置项，取值 `true | false`，默认 `false`，看板显示当前值；它不改变 Plan Review 的 `clean | issues_open`，也不是权限或门禁。

---

六、中断与重跑

| 中断位置 | 已保留的内容 | 重跑 |
|---|---|---|
| Plan Direction 写入前 | 正式 Plan 不变 | 重新生成 Plan Direction |
| Plan Direction 写入后、正式 Plan 发布前 | Plan Direction，可能还有 Spec Review 统计 | 同一天同一 slug 再写时替换；正式 Plan 从原内容开始 |
| 正式 Plan 发布后、阶段任务发布前 | Plan 已更新 | 补齐阶段任务、TODO、评审记录和报告 |
| 评审记录写入后、报告发布前 | Plan 和评审记录 | 从评审记录重新生成报告 |
| 报告发布后 | 完整结果 | 精确重跑不重复任务、TODO 或评审记录 |

不加检查点、恢复队列或交接文件。失败时保留能诊断问题的暂存输入，不用 Shell 或直接编辑修补正式 Plan。

---

七、动态构建与宿主

| 文件 | 内容 |
|---|---|
| `skills/plan-review/SKILL.md.tmpl` | frontmatter、`{{PREAMBLE}}`、`{{BASE_BRANCH_DETECT}}`、`# Plan Review`、`{{PRIOR_DECISIONS}}`、评审规则、Phase 1（含 `{{PLAN_SELECTION_POLICY:plan-review}}`、`{{TODOS_POLICY:read}}`、`{{CODEGRAPH_PROBE}}`、系统审查、回顾检查、UI 范围、Landscape Check、`{{PRIOR_LEARNINGS}}`）、`{{SECTION_INDEX:plan-review}}`、Phase 2（含 `{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}`）、Phase 3（含 `{{PLAN_DIRECTION}}`）、`{{SECTION:review-sections}}`、Section self-check、`{{EXIT_PLAN_MODE_GATE}}` |
| `skills/plan-review/sections/review-sections.md.tmpl` | 不跳过规则、`{{ANTI_SHORTCUT}}`、十一项检查、写入接受的修改（含 `{{TASKS_SECTION_EMIT:plan-review}}`）、`{{OUTSIDE_VOICE}}`、外部意见只作参考的规则、实现后的设计检查提醒、提问规则、Required Outputs、TODO 候选、Completion Summary、发布、`{{PHASE_TASKS_PUBLISH:plan-review}}`、`{{TODOS_POLICY:add}}`、`{{PARAX_REVIEW_LOG}}`、`{{CAPTURE_DECISIONS}}`、`{{REVIEW_DASHBOARD}}`、`{{PLAN_FILE_REVIEW_REPORT}}`、推荐下一步、格式规则、`{{CAPTURE_LEARNINGS}}`、各模式对照表 |
| `skills/plan-review/sections/manifest.json` | 分段索引：`review-sections`，标题和触发说明为十一项检查、外部意见、Required Outputs、发布和 Review Report，在 Phase 3 之后读取 |

这些占位和生成器都是我们自己的动态构建（第一节第 6 类）。生成命令为 `bun scripts/gen-skill-docs.ts`，`--dry-run` 检查生成文件是否最新。

正式宿主是 Claude 和 Codex。正文中按宿主区分的有两处：Spec Review 在 Codex 宿主上说明不可用、不写统计；外部意见在 Claude 宿主上后台运行复核程序、先 Claude 后 Codex，在 Codex 宿主上前台运行、只跑 Claude。

---

八、测试

只测 `/plan-review` 自身：从调用开始，到推荐下一步和记录经验结束。Autoplan、plan-case 和下游 Skill 怎样读取本 Skill 的产物，不混入本 Skill 的测试。测试的写法和范围照 gstack 同类测试。

免费测试：

| 范围 | 证明 |
|---|---|
| 模板与生成 | 基准分支检测在前言之后、Prior Decisions 之前；Learning 读取在 Landscape Check 之后、分段索引之前；Phase 2–3 在主模板，十一项检查到推荐下一步在分段文件；Plan Direction 在提案确认之后、实现决定之前；Section self-check 和 Exit Plan Mode Gate 的位置；frontmatter 不含 Edit；生成文件与模板同步，没有未解析的占位 |
| 分支规则 | 第二节分支表中“检查”一列写着免费的每一条 |
| 选 Plan | 指定、带入、列表、当前分支最新的顺序；按文件名不按修改时间；读不了时停止；当前分支没有 Plan 时停止并推荐 `/plan` |
| 借用 `/plan` 梳理 | 只走允许的七个阶段；只提交真正改变的非空字段；写入后严格回读；读不到时继续评审 |
| Plan 写入 | 基础字段的局部替换；七列失败模式的取值、整节替换和空数组移除；任务的工作量格式和编号；保留 `## Eng Review Failure Modes` 和 CASE；非法字段和非法顺序被拒绝 |
| Plan Direction | 固定结构；两种模式；同日重写替换、跨日新建；严格回读；没有 `origin` 和不在分支上时的取值；归档只列候选、同名不覆盖 |
| Spec Review | Claude 宿主最多三轮；重复问题停止并写进 Reviewer Concerns；不可用时继续；Codex 宿主说明不可用、不写统计；统计字段和取值校验，记录带 Plan 文件名 |
| 阶段任务 | 有任务、零任务、从有到零、`task_count` 一致、精确重跑 |
| 外部意见 | Claude 宿主先 Claude 后 Codex；Codex 关闭、不可用或结果不能用时只用 Claude；Claude 失败时只用 Codex；都不能用时不写记录；Codex 宿主只跑 Claude；两个复核方输入逐字相同；工具禁用；无进展超时 |
| 评审记录 | Plan 绑定；`source` 只有 `codex+subagent`、`subagent-only`、`codex-only` 三种；只有 `codex+subagent` 可以有非零共识计数；整批写入；不可用时不写外部意见记录；精确重试不重复 |
| 看板和报告 | 同一次读取；七天窗口；只取当前 Plan；commit 漂移；外部意见一行只取 plan-review 的记录；报告的位置 |
| TODO | 已决定的条目写入时不再询问 |

付费 E2E 只验证确定性测试替代不了的真实模型行为，每个场景到目标边界即停止：

1. HOLD_SCOPE、没有 UI：Claude 和 Codex 都可用，外部意见拿到两份结果并展示，清理临时文件后停止。
2. SCOPE_EXPANSION、有 UI：选定模式，写入并严格读取 Plan Direction，拿到第一份可用的 Spec Review 结果后停止。
3. 前提挑战中用户选择借用 `/plan` 梳理：读取 `/plan`，进入允许的梳理阶段、绑定当前 `PLAN_TEMP` 后停止。
4. 前提挑战中用户拒绝借用 `/plan`：继续评审，本轮不再问，形成继续执行的证据后停止。
5. Codex 不可用：外部意见只用 Claude 的结果，展示后停止。

测试隔离 HOME、PARAX_STATE_ROOT 和 TMPDIR；付费 E2E 保留真实认证边界，不修改认证状态。

---

九、公共部分

下面这些改的是多个 Skill 共用的代码或说明，`/plan-review` 依赖它们。改完用 `bun scripts/gen-skill-docs.ts` 重新生成所有 Skill。

| # | 内容 | 位置 | 依据 |
|---|---|---|---|
| 1 | TODO 写入说明：本轮已经决定的条目不再问，没决定的问一次 | `scripts/resolvers/gen-todos-policy.ts:81` | `plan-ceo-review/sections/review-sections.md.tmpl:298-311` |
| 2 | Plan Direction 没有 `origin` 时 Repo 用仓库根目录的文件夹名，不在分支上时 Branch 为 `HEAD` | `bin/parax-plan-direction.ts` | `bin/gstack-slug:27-29`；`plan-ceo-review/SKILL.md.tmpl:140` |
| 3 | 分段索引的标题和触发说明 | `skills/plan-review/sections/manifest.json` | `plan-ceo-review/SKILL.md.tmpl:416-418` |

---

十、与 gstack 的对应

对照的 gstack 文件：`plan-ceo-review/SKILL.md.tmpl`、`plan-ceo-review/sections/review-sections.md.tmpl`，以及 `scripts/resolvers/review.ts:211-273`（Spec Review）、`:275-320`（前置 Skill 提议）、`:624-751`（外部意见）、`scripts/resolvers/design-doc-discovery.ts`、`scripts/resolvers/composition.ts`、`scripts/resolvers/tasks-section.ts`。表中 `SKILL:N` 指 `plan-ceo-review/SKILL.md.tmpl` 第 N 行，`sections:N` 指 `plan-ceo-review/sections/review-sections.md.tmpl` 第 N 行，其他文件写全路径。

| `/plan-review` | gstack | 关系 |
|---|---|---|
| 前言（等级和各节） | `SKILL:3`、`SKILL:54` | 我们自己的动态构建（第 6 类） |
| 第七节的占位和生成器 | 各 resolver | 我们自己的动态构建（第 6 类），已封版，不照 gstack 改 |
| 基准分支检测 | `SKILL:56` | 相同 |
| 读取决定 | 前言开头读取 | 时机相同：开始评审之前；由 `{{PRIOR_DECISIONS}}` 读取（第 6 类） |
| 人物定位、各模式的人物比喻 | `SKILL:58-69` | 不要（第 1 类）；各模式的做法和“用户掌控范围”“完整做法成本很低”“不改代码”保留 |
| 评审规则 | `SKILL:71-93` | 相同 |
| Cognitive Patterns | `SKILL:95-118` | 不要（第 1 类） |
| 上下文紧张时的优先级 | `SKILL:120-122` | 相同 |
| 系统审查 | `SKILL:124-134`、`SKILL:181-191` | 相同 |
| 找要评审的文档 | `SKILL:136-143`；`scripts/resolvers/design-doc-discovery.ts` | gstack 先找本分支、再找全项目；`/plan-review` 只找当前分支，由 `{{PLAN_SELECTION_POLICY:plan-review}}` 生成（第 6 类）；仓库内 `docs/designs/` 和 `DESIGN.md` 不作为评审对象（第 3、5 类）；读取由 TypeScript 严格完成（第 4 类） |
| handoff 笔记 | `SKILL:145-159`、`sections:371-380` | 不要（第 3 类） |
| 没有文档时 | `SKILL:161`；`scripts/resolvers/review.ts:275-320` | gstack 问要不要先跑 office-hours，跳过就做普通评审；`/plan-review` 停下，推荐先跑 `/plan`（第 5 类） |
| 中途重新梳理需求 | `SKILL:163-179`；`scripts/resolvers/composition.ts` | gstack 完整跑 office-hours，再接着评审新文档；`/plan-review` 只借用 `/plan` 的 Phase 1–4.5，改动写回当前 Plan，由 `{{PLAN_REVIEW_REQUIREMENT_CLARIFICATION}}` 生成（第 6 类） |
| 回顾检查、UI 范围 | `SKILL:193-197` | 相同 |
| 风格参考 | `SKILL:199-201` | 相同；gstack 写在系统审查里，但只在扩展类模式做，`/plan-review` 在选定模式后做 |
| Landscape Check | `SKILL:203-217` | 相同；eureka 记录不要（第 3 类） |
| Learning 读取 | `SKILL:219` | 位置相同；读取失败时 gstack 忽略错误继续，`/plan-review` 停下报告（第 6 类） |
| gbrain 读取和写回 | `SKILL:221-223`、`sections:449-453` | 不要（第 3 类） |
| Section index | `SKILL:225` | 相同 |
| 前提挑战 | `SKILL:227-232` | 相同；多问“哪些现有行为必须保持不变”（第 5 类） |
| 现有代码复用、理想状态 | `SKILL:234-243` | 相同 |
| 实现方案和确认 | `SKILL:245-279` | 相同 |
| 提案写法 | `SKILL:281-291` | 相同 |
| 按模式分析和提案确认 | `SKILL:293-315` | 相同；被跳过的提案写进 NOT in scope 相同 |
| CEO plan | `SKILL:317-364` | 对应 Plan Direction；写入、读取和归档由 TypeScript 完成（第 4 类）；标题 `# CEO Plan` 对应 `# Plan Direction` |
| Spec Review | `SKILL:366-368`；`scripts/resolvers/review.ts:211-273` | 由 `{{PLAN_DIRECTION}}` 生成（第 6 类）：Codex 宿主上不做；每轮完整展示问题；要改用户范围决定的修正先问用户；统计记录带 Plan 文件名 |
| 实现时会遇到的决定 | `SKILL:370-383` | 相同 |
| 选范围模式 | `SKILL:385-410` | 相同；按 `SKILL:274` 的要求，模式选择在实现方案确认之后、按模式分析之前 |
| 分段 | `SKILL:412`、`sections:1` | 相同：十一项检查及之后的内容放在分段文件里 |
| 十一项检查 | `sections:1-252` | 相同；用 Plan 字段和代码位置描述问题 |
| 外部意见 | `sections:254`；`scripts/resolvers/review.ts:624-751` | gstack 只找一个（先 Codex，不行再换 Claude），Codex 宿主不生成；`/plan-review` 由 `{{OUTSIDE_VOICE}}` 生成（第 6 类）：先 Claude、再 Codex，两个都跑，两边输入逐字相同、只看给定材料；Codex 宿主上只跑 Claude |
| 外部意见只作参考 | `sections:256-262` | 相同 |
| 实现后的设计检查提醒 | `sections:264-265` | 相同 |
| 提问规则 | `sections:267-275` | 相同 |
| Required Outputs | `sections:277-329` | 相同；失败模式两张表的列合成 Plan 中的一张七列表（第 4 类） |
| TODO | `sections:298-311` | 相同；写入由 TypeScript 完成（第 4 类） |
| 实施任务 | `sections:330`；`scripts/resolvers/tasks-section.ts` | 相同；写入和阶段任务文件由 TypeScript 完成（第 4 类） |
| Completion Summary、Unresolved Decisions | `sections:332-369` | 相同；外部意见一行显示实际来源 |
| 评审记录 | `sections:382-408` | 相同；记录绑定 Plan，多一个 `issues_found`，由 TypeScript 事务写入（第 4 类）；外部意见记录的来源和共识计数按我们的生成器（第 6 类） |
| Decision Log 小结 | `sections:394-397` | 相同；记录里多一个 `alternatives_considered`（第 6 类） |
| 看板和报告 | `sections:410-412` | 相同；由 TypeScript 生成（第 4 类）；外部意见一行只取 plan-review 的记录（第 6 类） |
| 推荐下一步 | `sections:414-427` | 相同 |
| `docs/designs/` 推广 | `sections:429-438` | 不要（第 3 类） |
| 格式规则 | `sections:440-445` | 相同 |
| Capture Learnings | `sections:447` | 相同 |
| 各模式对照表 | `sections:455-492` | 相同 |
| Section self-check | `SKILL:414-421` | 相同 |
| Exit Plan Mode Gate | `SKILL:424` | 相同 |
| codegraph 代码证据规则 | 无 | 我们自己的动态构建（第 6 类） |
| 遥测 | 前言里的事件记录 | 不要（第 2 类） |

---

十一、修改规则

修改本合同规定的行为、产物或机制之前，先告诉用户改什么、为什么、影响哪里，取得同意后再改。
