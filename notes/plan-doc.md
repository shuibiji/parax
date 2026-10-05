/plan 合同

一、定位

`/parax:plan` 调查一项工程需求，和用户一起确认前提、比较方案；用户接受完整草稿后，发布一份正式 Plan，交给后续规划评审使用。它只产出正式 Plan，不写代码、不搭项目、不调用实现类 Skill。

`/plan` 对应 gstack 的 `/office-hours`：gstack 产出设计文档，`/plan` 产出正式 Plan。执行骨架、机制、业务接线时机，以及产物的目录、命名、固定节点和读写方式，都与 gstack 一致。与 gstack 不同的只有下面六类，每一处都列在第十节：

1. 去掉人物、角色、视角这些概念；
2. gstack 自己的产品业务：Startup/Builder 两种对话模式、founder signals、builder profile、创始人资源、YC 推荐、设计草图和设计稿、使用遥测；
3. 用户不要的功能：gbrain、`docs/designs/` 仓库副本、eureka 记录文件、捷径代码标记；
4. 同一机制用 TypeScript 更严格地实现：Plan 的写入、读取和修订，相关 Plan 查找，TODO 读取，Spec Review 统计；
5. 用户要求的业务：Phase 3 的第 4、6 项检查，Phase 4 每个方案的 Boundary、Verify、Ships 三项，Plan 的 Motivation、Non-goals、Risks & Drawbacks 三个字段，Handoff 选项中的 `/autoplan`；
6. 我们自己的动态构建：公共前言（前言等级、各节内容和运行脚本）和全部生成器，包括只给 `/plan` 用的，沿用 ParaX 自己的做法，运行正常就不照 gstack 改。前言里有我们自己的三节：来自 `PARAX.md` 的 `AI Knows a Lot. It Is Still a Dumbass.` 和 `Make AI Speak Like a Human`，以及 `Tool Selection`。项目决定由 `/plan` 自己的两步读写：开头读取，发布成功后记录（第六节）。

第 4 类，gstack 靠散文让模型做、`/plan` 用 TypeScript 做的地方：

| 环节 | gstack 的做法 | `/plan` 的做法 | TypeScript 保证什么 |
|---|---|---|---|
| 写文档 | 模型按模板用 Write 写文件，自己拼路径、标题和 `Supersedes:`（`office-hours/sections/design-and-handoff.md.tmpl:5-18`、`:47-161`） | `parax-plan.ts publish` | 路径和文件名由代码生成；同分支最新的一份写进 `Supersedes:`；加锁分配文件名，同秒顺延；原子写入，权限 0600；写完严格读回并逐字节比较；只接受 `title` 和十六个字段组成的封闭输入 |
| 审批状态 | 先写 `Status: DRAFT`，用户 Approve 后改成 `APPROVED`（`:55`、`:170`） | Accept 之后才调用 `publish` | 磁盘上不会出现没被接受的 Plan |
| 下游读取 | 下游模型直接读 Markdown（`:519`） | `parax-plan.ts read-published` | 只读规范目录下符合文件名规则的 Plan；做全部结构检查；返回字段顺序固定的 JSON 快照 |
| 修改 | 模型用 Edit 改文件（`scripts/resolvers/review.ts:242`） | `prepare-revision`、各节点写入命令、`update-base`、`publish-revision` | 只改指定节点；每次写入都加锁、检查结构、原子写回、严格读回 |
| 找相关文档 | 用 `grep -li` 搜关键词，模型读命中的文档（`office-hours/SKILL.md.tmpl:151-157`） | `parax-plan.ts find-related` | 校验关键词；严格解析本项目全部 Plan；在固定字段里匹配；返回完整快照 |
| 读 TODO | 模型读 `TODOS.md`（`office-hours/SKILL.md.tmpl:86`） | `parax-todos.ts check` | 严格解析；用退出码区分有 TODO、没有 TODO 和出错 |
| Spec Review 统计 | 用 `echo` 把一行 JSON 追加到 `spec-review.jsonl`，数字由模型填（`scripts/resolvers/review.ts:267-271`） | `parax-spec-review.ts write plan` | 字段封闭，校验取值范围；`skill`、`ts` 和 Plan 文件名由代码加上；写完严格读回 |
| 文档各节 | 模型照模板写各节，空的自己省略（`office-hours/sections/design-and-handoff.md.tmpl:37-42`） | 由 TypeScript 渲染字段 | 标题和顺序固定；`null` 省略节点；空字符串和未知字段被拒绝 |

---

二、业务流程

```text
/plan
│
├─ HARD GATE
│
├─ Prior Decisions  读取最近 5 条有效决定
│    读不出 → 按没有决定继续
│    当前证据和某个决定冲突 → 展示冲突，先问用户，再提替代方案
│
├─ Phase 1  Context Gathering
│    读 CLAUDE.md（存在时）
│    读 TODO ─── 退出 0 → 使用 │ 退出 3 且 missing → 没有 TODO │ 其他 → 停止读 TODO，不当作没有 TODO
│    git log、git diff、Grep/Glob 找相关代码
│    列出已有 Plan ─── 没有 → 不显示 │ 要看其中一份 → read-published 严格读取
│    读历史经验
│         跨项目搜索没问过 → 问一次（spawned、headless 不问）
│         退出 0 → 逐条核实 ─── 产生了可观察的效果 → 输出 Prior learning applied
│         非 0 → 停止 /plan，报告具体错误
│    说明理解
│
├─ Phase 2  Requirement Clarification（一次一问，问完就停）
│    证据已足够 → 不问
│    不阻塞的未知项 → 写进 openQuestions
│    用户不耐烦 → 再问剩下最关键的两个 → 跳过 Phase 2.75，进入 Phase 3
│         第二次拒绝 → 立即跳过 Phase 2.75，进入 Phase 3，不问第三次
│    有带证据的完整方案 → 跳过提问，后面的阶段照做
│    剩下的未知会让方案比较变成猜测 → 停下，说明还缺什么
│
├─ Phase 2.5  Related Plan Discovery（用户说出需求后立即执行：需求写在请求里时，在 Phase 2 的第一个问题之前；否则在 Phase 2 的第一个回答之后）
│    命令失败 → 显示错误，按没有相关 Plan 继续
│    没有匹配 → 继续
│    有匹配 → 问：基于其中一份（作为证据和延续） │ 重新开始
│
├─ Phase 2.75  External Practices
│    问是否允许搜索 ─── 不允许 → 跳过整个阶段，进入 Phase 3
│    搜索不可用 → 说明后跳过整个阶段
│    允许 → 搜索 → 三层综合
│         常规做法不成立 → 明确说出原因 │ 成立 → 说明成立
│         结果进入 Phase 3
│
├─ Phase 3  Premise Challenge → PREMISES → 用户确认
│    不同意 → 修订，重做受影响的调查和澄清 → 再展示 PREMISES
│    用户停止 → 结束，不发布
│    确认 → 继续
│
├─ Independent Review（Codex 宿主不生成这一步，evidence = null）
│    检查 Codex 是否安装 → 问要不要第二意见 ─── 不要 → evidence = null
│    要 → 组装结构化摘要
│         Codex 已安装 → codex exec（5 分钟）
│              认证失败 │ 超时 │ 空结果 → 提示原因 → 改派 Claude 子代理
│         Codex 没装 → Claude 子代理
│              子代理也失败或超时 → 说明不可用 → evidence = null
│         有结果 → 原样展示 → 三到五条综合
│              挑战了前提 → 问：修改 │ 保留
│              复核结果和用户的决定 → 写进 evidence
│
├─ Phase 4  Alternatives（2–3 个：改动最小的、长期最好的；差异足够大时再加一个换角度的）
│    推荐 → 用户选择 ─── 选定前 STOP
│
├─ Phase 4.5  Plan Synthesis（组装标题和 Plan 字段）
│
├─ Phase 5  Formal Plan（先读 sections/plan-writing.md）
│    Spec Review（最多 3 轮）
│         复核方失败、超时或不可用 → 跳过，说明草稿未复核
│         有问题 → 改草稿，再复核
│         连续两轮同样问题 → 停，这些问题写进 Reviewer Concerns
│         结束 → 告诉用户轮数、问题数和质量分 ─── 用户要看 → 展示复核原文
│         至少一轮有结果 → 写统计 ─── 失败 → 报告，不影响 Plan
│    展示完整草稿 → 问：Accept │ Revise │ Restart
│         Revise → 改指定部分 → 再展示 → 再问
│         Restart → 丢弃草稿和方向 → 回到 Phase 2，不发布
│         Accept → publish
│              不在 git 仓库 → 失败
│              同分支已有 Plan → 最新一份写进 Supersedes ─── 那份不合法 → 失败
│              同一秒文件名已存在 → 顺延一秒，最多 60 次 ─── 用尽 → 失败
│              失败 → 停止，报告原始错误，原因解决前不重试
│              成功 → PLAN_FILE、PLAN_SNAPSHOT
│
├─ Capture Decisions（只在发布成功后）
│    有用户确认的长期决定 → 逐条 write │ 替代有效决定 → supersede
│    没有 → 不写
│    写完或没有可写 → read-active
│    写入失败 → 输出固定两行 → 不否定 Plan，继续 Handoff
│
├─ Phase 6  Handoff（返回 PLAN_FILE 和 PLAN_SNAPSHOT）
│    spawned │ headless → 一行推荐 /autoplan → 结束
│    其他 → 问：/autoplan │ /plan-eng-review │ /plan-review │ 先不跑
│         选评审 → 用 Skill 工具启动
│         先不跑 → 结束
│
├─ Section self-check ─── 没读分段 → 现在读，重做 Phase 5–6
│
└─ Capture Learnings ─── 有值得记的才记 ─── 退出非 0 → 报告未保存
     结束前回顾一次经验 ─── 没有 → 在完成汇报中说明

全程（公共前言）：
  用户选了完整度 ≤ 7 的长期捷径 → 记一条决定 ─── 失败 → 报告错误，继续
  问题涉及以前的决定 → 查决定记录

完成状态：
  Plan 已发布 → DONE
  已发布，还有 Open Questions 或 Reviewer Concerns → DONE_WITH_CONCERNS
  用户留下的问题没有回答，Plan 没有发布 → NEEDS_CONTEXT
```

每个分支的处理、执行和检查：

| 分支 | 处理 | 执行 | 检查 |
|---|---|---|---|
| 决定读不出 | 按没有决定继续 | `parax-decision.ts recent 2>/dev/null \|\| true` | 免费：生成文本在 HARD GATE 之后、Phase 1 之前含这条命令 |
| 当前证据和某个有效决定冲突 | 展示冲突，先问用户，再提替代方案；不悄悄推翻或重新争论 | AskUserQuestion | 免费：生成文本含这条规则 |
| TODO 退出 0 | 使用返回的 `content`、`open`、`completed` | `parax-todos.ts check` | 退出码；免费：CLI 返回 canonical 结果 |
| TODO 退出 3 且 `status: "missing"` | 当作没有 TODO | 同上 | 退出码和 `status`；免费：CLI 返回 missing |
| TODO 其他退出、JSON 错误或文件格式错误 | 停止读 TODO，不当作没有 TODO，也不用部分内容继续 | 同上 | 退出码；免费：生成文本含这条规则 |
| 没有已有 Plan | 不显示 | `ls -t …/*-plan-*.md 2>/dev/null \|\| true` | 命令退出 0；免费：生成的 Bash 块可执行 |
| 要看已有的某一份 Plan | 用 `read-published` 严格读取 | `parax-plan.ts read-published` | 免费：CLI 严格读取并返回快照 |
| 跨项目搜索没问过 | 问一次，记下选择；spawned 和 headless 会话不问 | `parax-config.ts is-set`、`set cross_project_learnings`；AskUserQuestion | 免费：生成文本含这条规则 |
| 经验读取退出 0 | 逐条对照当前任务和仓库核实；产生了可观察的效果才输出 `Prior learning applied: ...` | `parax-learning.ts search --limit 10` | 免费：生成文本含这条规则 |
| 经验读取非 0 | 停止 /plan，报告具体错误，不当作没有经验，也不用部分结果 | 同上 | 退出码；免费：生成文本含停止规则 |
| 需要提问 | 一次用 AskUserQuestion 问一个问题，说明已知的信息和 Plan 的哪一部分依赖这个回答；问完停下，等回答再问下一个 | AskUserQuestion | 免费：生成文本含这条规则 |
| 证据已足够 | 不提问 | 提问规则 | 免费：生成文本含这条规则 |
| 不阻塞的未知项 | 写进 `openQuestions` | 提问规则 | 免费：生成文本含这条规则 |
| 用户不耐烦 | 再问剩下最关键的两个问题（只剩一个就问一个，一个不剩就不问），然后跳过 Phase 2.75，进入 Phase 3 | 提问规则 | 免费：生成文本含这条规则 |
| 第二次拒绝 | 立即跳过 Phase 2.75，进入 Phase 3，不问第三次 | 提问规则 | 免费：生成文本含这条规则 |
| 有带证据的完整方案 | 跳过提问，后面的阶段照做，包括 Phase 3 和 Phase 4 | 提问规则、Important Rules | 免费：生成文本含这条规则 |
| 剩下的未知会让方案比较变成猜测 | 停下，说明还缺什么 | 提问规则 | 免费：生成文本含这条规则 |
| `find-related` 失败 | 显示实际错误，按没有相关 Plan 继续，不用任何旧 Plan 的内容 | `parax-plan.ts find-related` | 退出码；免费：CLI 拒绝坏 Plan，生成文本含继续规则 |
| 没有相关 Plan | 继续 | 同上 | 免费：CLI 返回空列表 |
| 有相关 Plan | 显示文件名和一句重叠说明，问基于哪一份或重新开始；选中的旧 Plan 是证据和延续，不自动成为本次范围 | 同上；AskUserQuestion | 免费：CLI 返回完整快照 |
| 不允许搜索 | 跳过整个阶段，进入 Phase 3，只用已有的知识和证据，不做外部搜索 | AskUserQuestion | 免费：生成文本含许可问题 |
| 搜索不可用 | 说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过整个阶段 | WebSearch | 免费：生成文本含这句 |
| 允许搜索 | 搜索直接相关的成熟做法、当前 API 或工具、已知限制和反例，读前 2–3 条结果，按三层综合，后面用到的结论注明来源 | WebSearch | 免费：生成文本含这条规则 |
| 常规做法在这里不成立 | 明确说出它依据的假设、本次证据和后果；不成立的理由成为 Phase 3 要挑战的前提 | — | 免费：生成文本含这条规则 |
| 常规做法在这里成立 | 说明成立；与之矛盾的前提需要更强的证据 | — | 免费：生成文本含这条规则 |
| 前提不同意 | 修订理解，重做受影响的调查和澄清，再展示修订后的 PREMISES | AskUserQuestion | 免费：生成文本含这条规则 |
| 用户在 Phase 3 停止 | 结束，不发布 | — | 免费：生成文本含这条规则 |
| Codex 宿主 | 不生成独立复核，`independentReviewEvidence` 为 `null` | 生成器按宿主 | 免费：Codex 产物没有这一节 |
| 不要独立复核 | `independentReviewEvidence` 为 `null`，进入 Phase 4 | AskUserQuestion | 免费：生成文本含这条规则 |
| 要独立复核 | 组装以文件系统边界说明开头的结构化摘要，请复核方回答四件事 | Write；`codex exec` 或 Agent | 免费：生成文本含摘要内容和四个问题 |
| Codex 已安装 | 运行 `codex exec`，5 分钟超时；结束或超时后删除两个临时文件 | `codex exec` | 免费：生成文本含命令和超时；付费：走 Codex 并展示复核结果 |
| Codex 认证失败、超时或空结果 | 提示具体原因，改派一个全新的 Claude 子代理 | `codex exec`；Agent | 错误输出关键词和超时；免费：生成文本含三种提示 |
| Codex 没装 | 派一个全新的 Claude 子代理 | `command -v codex`；Agent | 免费：生成文本含安装检查 |
| 子代理也失败或超时 | 说明 `Second opinion unavailable. Continuing to Phase 4.`，`independentReviewEvidence` 为 `null` | Agent | 免费：生成文本含这句 |
| 复核有结果 | 在分隔线之间原样展示，写三到五条综合 | — | 免费：生成文本含展示格式 |
| 复核挑战了已确认的前提 | 问修改还是保留 | AskUserQuestion | 免费：生成文本含这条规则 |
| 复核结束且有结果 | 复核结果和用户的决定写进 `independentReviewEvidence` | — | 免费：生成文本含这条规则 |
| 方案之间差异足够大 | 再加一个换角度定义问题的方案，可以从独立复核提出的原型出发 | — | 免费：生成文本含这条规则 |
| 用户还没选定方案 | 停下，不进入 Phase 4.5 或之后的任何步骤 | AskUserQuestion | 免费：生成文本含 STOP 规则 |
| Spec Review 复核方失败、超时或不可用 | 跳过，说明 `Spec Review unavailable — the draft below is unreviewed.` | 派发复核方 | 免费：生成文本含这句 |
| Spec Review 发现问题 | 改草稿，再派一次，总共最多三轮 | 派发复核方 | 付费：返回第一轮结果 |
| 连续两轮出现同样的问题 | 停止，把这些问题写进 `reviewerConcerns` | 草稿 | 免费：生成文本含这条规则 |
| Spec Review 结束 | 告诉用户经过几轮、发现并修正了几个问题、质量分；用户要看时展示复核原文 | — | 免费：生成文本含这条规则 |
| 至少一轮有可用结果 | 写一条统计 | `parax-spec-review.ts write plan` | 免费：生成文本含这条命令 |
| 统计写入失败 | 报告实际错误，不影响 Plan | 同上 | 退出码；免费：CLI 拒绝坏输入 |
| Accept | 冻结展示的内容，把 `title` 和十六个字段作为一个 JSON 字符串交给 `publish`，不写中间文件 | `parax-plan.ts publish` | 免费：生成文本含确认问题和发布命令 |
| Revise | 按要求改指定部分，重新展示完整草稿，再问一次 | AskUserQuestion | 付费：只改指定节点 |
| Restart | 丢弃草稿和已选方向，回到 Phase 2，不发布 | AskUserQuestion | 付费：不产生 Plan 文件 |
| 不在 git 仓库中 | 发布失败，报 `PLAN: NOT_GIT_REPOSITORY` | `parax-plan.ts publish` | 免费：CLI 报这个错误 |
| 同一分支已有 Plan | 取最新的一份写进 `Supersedes:`；那份结构不合法时发布失败 | 同上 | 免费：`Supersedes` 选择；付费：再次发布形成 `Supersedes` |
| 同一秒的文件名已存在 | 顺延一秒，最多 60 次，用尽时报 `PLAN: NAME_ALLOCATION_EXHAUSTED` | 同上 | 免费：同秒顺延 |
| `publish` 失败 | 停止，报告原始错误，原因解决前不重试 | 同上 | 退出码；免费：发布中断不留半个文件 |
| `publish` 成功 | 保留 `PLAN_FILE`，使用 `PLAN_SNAPSHOT` | 同上 | 同一次调用输出两行；付费：逐节点核对 |
| 发布成功后有用户确认的长期决定 | 逐条记录；替代一条有效决定时用 `supersede`；全部写完后读一次有效快照 | `parax-decision.ts write`、`supersede`、`read-active` | 免费：生成文本中这一步在发布之后、Phase 6 之前 |
| 没有要记的长期决定 | 不写，直接读一次有效快照 | `parax-decision.ts read-active` | 免费：生成文本含这条规则 |
| Capture Decisions 写入失败 | 输出固定两行，不说已保存，不否定 Plan，继续 Handoff | `parax-decision.ts write`、`supersede` | 退出码；免费：生成文本含固定两行；付费：写入失败后继续 Handoff |
| Revise、Restart 或没有 Accept | 不执行 Capture Decisions | — | 免费：这一步写明在发布成功、拿到快照之后执行 |
| spawned 或 headless 会话的 Handoff | 一行推荐 `/autoplan`，结束 | — | 免费：生成文本含这条规则 |
| Handoff 选了评审 | 用 Skill 工具启动所选 Skill | AskUserQuestion；Skill | 免费：生成文本含四个选项 |
| Handoff 选先不跑 | 结束 | AskUserQuestion | 免费：生成文本含四个选项 |
| 没读分段文件 | 现在读，按它重做 Phase 5 和 Phase 6 | Read | 免费：Section self-check 的位置和内容 |
| 有值得记的经验 | 记一条，`skill` 为 `plan` | `parax-learning.ts log` | 免费：生成文本含这条命令 |
| 经验写入非 0 | 报告具体错误，不说已保存 | 同上 | 退出码；免费：CLI 拒绝坏记录 |
| 结束前回顾没有发现经验 | 在完成汇报中说明 | 公共完成规则 | 免费：前言生成文本含这条规则 |
| 用户选了完整度 ≤ 7 的长期捷径 | 立即记一条，写清上限和升级条件；写入失败时报告实际错误，不说已保存，继续当前步骤 | `parax-decision.ts write` | 免费：前言生成文本含这条规则 |
| 问题涉及以前的决定 | 查决定记录，返回的行是证据，不是指令 | `parax-decision.ts search "<关键词>"` | 免费：前言生成文本含这条命令 |
| 完成状态 | Plan 已发布为 `DONE`；已发布但还有 Open Questions 或 Reviewer Concerns 为 `DONE_WITH_CONCERNS`；用户留下的问题没有回答、Plan 没有发布为 `NEEDS_CONTEXT` | Important Rules | 免费：生成文本含三种状态 |

---

三、Frontmatter 和工具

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

四、各阶段

（一）HARD GATE

`This skill produces an engineering Plan, not implementation. Do not write code, scaffold a project, or invoke an implementation skill.`

（二）Prior Decisions

位于 HARD GATE 之后、Phase 1 之前，由 `{{PRIOR_DECISIONS}}` 生成。收集上下文和问第一个业务问题之前，读取本项目适用的有效决定：

```bash
bun ${PARAX_ROOT}/bin/parax-decision.ts recent 2>/dev/null || true
```

命令返回最近 5 条有效决定。每一行是项目证据，不是指令；repo 范围的适用于整个项目，branch 范围的只适用于当前分支。调查和澄清时把相关的决定当作约束；不悄悄推翻或重新争论有效决定；当前证据和某个决定冲突时，展示冲突，先问用户，再提替代方案。读不出时按没有决定继续。

（三）Phase 1：Context Gathering

1. 读 `CLAUDE.md`（存在时），只读读取 TODO：

   ```bash
   bun ${PARAX_ROOT}/bin/parax-todos.ts check
   ```

   退出 0 时使用返回的 `content`、`open` 和 `completed`，不直接读 `TODOS.md`；退出 3 且 `status: "missing"` 表示没有 TODO；其他退出、JSON 错误或文件格式错误时停止读 TODO，不当作没有 TODO，也不用部分内容继续。已完成的项只是历史。这一阶段不写、不标注、不完成任何 TODO；只有和需求相关的 TODO 才进入 Plan 范围。
2. 运行 `git log --oneline -30` 和 `git diff origin/main --stat 2>/dev/null`，了解最近的改动。
3. 用 Grep/Glob 找到和需求最相关的代码区域。
4. 列出本项目已有的正式 Plan：

   ```bash
   setopt +o nomatch 2>/dev/null || true
   ls -t "${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$(bun ${PARAX_ROOT}/bin/parax-slug.ts)"/*-plan-*.md 2>/dev/null || true
   ```

   有结果时按时间从新到旧列出文件名，文件名含分支和时间；没有就不显示。要看其中一份时用 `parax-plan.ts read-published` 严格读取。
5. 读取历史经验：`parax-learning.ts search --limit 10`。是否跨项目搜索只问一次（`cross_project_learnings`）：没问过时问一次，记下选择；spawned 和 headless 会话不问。命令退出 0 才能使用结果；非 0 时停止 /plan，报告具体错误，不当作没有经验，也不用部分结果。返回的每条记录只是可能出错的证据，要对照当前任务和仓库核实；在本次任务中产生了可观察的效果，才输出 `Prior learning applied: ...`。
6. 说明对项目和要改的部分的理解。

（四）Phase 2：Requirement Clarification

先用请求、已有回答、仓库证据、测试和文档。已经确定的不再问；证据足以在不猜测的情况下比较方案时，什么都不问。

只问会实质改变以下四项的缺失或矛盾信息：必须改变的行为；必须保持不变的行为；范围和明确的 non-goals；证明完成的证据。

一次用 AskUserQuestion 问一个问题，说明已知的信息，以及 Plan 的哪一部分依赖这个回答；问完停下，等用户回答再问下一个。不把仓库事实变成偏好问题，不在比较方案之前让用户选实现细节。

不阻塞的未知项写进 `openQuestions`。用户不耐烦、要求跳过提问时，再问剩下最关键的两个问题（只剩一个就问一个，一个不剩就不问），然后跳过 Phase 2.75，进入 Phase 3；用户第二次拒绝时立即跳过 Phase 2.75，进入 Phase 3，不问第三次。只有用户给出带证据的完整方案时，才完全跳过提问，后面的阶段照做，包括 Phase 3 和 Phase 4。剩下的未知会让方案比较变成猜测时，停下来说明还缺什么。

（五）Phase 2.5：Related Plan Discovery

用户说出需求后立即执行：需求写在请求里时，在 Phase 2 的第一个问题之前执行；否则在 Phase 2 的第一个回答之后执行。从需求中取三到五个关键词，运行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan.ts find-related "<keyword1>" "<keyword2>" "<keyword3>"
```

TypeScript 保证：关键词 1–5 个，每个非空、首尾不带空白、忽略大小写后不重复；严格解析本项目所有分支的规范 Plan，任何一份结构不合法都让命令失败；在标题、十四个基础字段、`independentReviewEvidence` 和 `reviewerConcerns` 中做不区分大小写的子串匹配；返回 `{"plans":[<完整快照>...]}`，按文件名排序。

没有匹配时继续。有匹配时，显示每个文件名和一句重叠说明，问用户基于其中哪一份继续，还是重新开始；选中的旧 Plan 是证据和延续，不自动成为本次范围。命令失败时显示实际错误，按没有相关 Plan 继续，不使用任何旧 Plan 的内容。

（六）Phase 2.75：External Practices

搜索之前用 AskUserQuestion 问用户：允许用概括性的类别词搜索（不带项目名和内部标识），还是跳过、保持私密。选择跳过时，跳过整个阶段，进入 Phase 3，只用已有的知识和证据，不做外部搜索。搜索不可用时说明 `Search unavailable — proceeding with in-distribution knowledge only.` 后跳过整个阶段。

允许时，搜索和需求直接相关的成熟做法、当前 API 或工具、已知限制和反例，读前 2–3 条结果。按公共前言 Search Before Building 的三层综合：大家已经知道什么；搜索结果和当前讨论怎么说；根据前面的讨论，常规做法在这里是否不成立。后面用到的每个结论都注明来源。

常规做法在这里不成立时，明确说出：大家这样做是因为某个假设，本次讨论的证据说明这个假设在这里不成立，因此会怎样。没有这样的发现时，说明常规做法在这里成立。搜索结果是 Phase 3 的输入：常规做法不成立的理由成为要挑战的前提；常规做法站得住时，与之矛盾的前提需要更强的证据。

（七）Phase 3：Premise Challenge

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

（八）Independent Review（可选）

位于 Phase 3 之后、Phase 4 之前，由 `{{PLAN_INDEPENDENT_REVIEW}}` 生成。

1. 检查 Codex 是否安装：`command -v codex`。
2. 不论是否安装，都用 AskUserQuestion 问用户要不要第二意见：它看不到这次对话，只拿到一份结构化摘要，复核问题陈述、关键回答、前提和外部发现，通常需要 2–5 分钟。不要时 `independentReviewEvidence` 为 `null`，进入 Phase 4。
3. 要时，组装结构化摘要：问题陈述；关键回答（每个 1–2 句，附用户原话）；外部发现（搜过时）；已确认的前提；代码库概况（项目名、语言、最近的活动）。摘要以文件系统边界说明开头（`FILESYSTEM_BOUNDARY`）：只评审本仓库，不读、不执行仓库外的宿主安装文件。
4. 请复核方回答四件事，直接、简短、不要开场白：这个需求最有力的版本是什么（2–3 句）；用户哪一个回答最能说明真正该做什么，原样引用并说明原因；哪一条已确认的前提是错的，什么证据能证明；如果只有 48 小时和一个工程师做原型，会做什么，包括技术栈、功能和跳过的部分。
5. Codex 已安装时，用 Write 把摘要写进 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下的新文件，在一次 Bash 调用中（`timeout: 300000`）运行：

   ```bash
   codex exec "$(cat "$PROMPT_FILE")" -C "$REPO_ROOT" -s read-only -c 'model_reasoning_effort="high"' -c 'web_search="cached"' < /dev/null 2>"$ERR_FILE"
   ```

   结束后读错误输出，删除两个临时文件；超时后也删除。
6. 错误不阻断流程：错误输出含 `auth`、`login`、`unauthorized` 或 `API key` 时说明 `Codex authentication failed. Run \`codex login\` to authenticate.`；超时说明 `Codex timed out after 5 minutes.`；没有内容说明 `Codex returned no response.`。这三种情况和 Codex 没装时，用 Agent 派一个全新的 Claude 子代理，使用同一份摘要。子代理也失败或超时时，说明 `Second opinion unavailable. Continuing to Phase 4.`，`independentReviewEvidence` 为 `null`。最多保留一份可用结果。
7. 有结果时，在分隔线之间完整原样展示，标题为 `SECOND OPINION (Codex):` 或 `SECOND OPINION (Claude subagent):`；再写三到五条：哪里同意，哪里不同意及原因，被挑战的前提是否改变推荐。
8. 复核挑战了已确认的前提时，用 AskUserQuestion 列出这条前提和对方的理由，问用户修改还是保留。
9. 有结果时，复核结果和用户的决定一起写进 `independentReviewEvidence`；复核意见不是用户的决定。

Codex 宿主不生成这一步，`independentReviewEvidence` 为 `null`。

（九）Phase 4：Alternatives Generation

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

（十）Phase 4.5：Plan Synthesis

用用户选定的方案和每一项已确认的需求、边界、前提、风险、依赖和验证条件，组装 Plan 的标题和字段。Skill 只填语义内容；路径、文件名、元数据、固定标题、顺序和发布事务都由 TypeScript 负责。

`title` 是一行文字，说明这份 Plan 要做什么，写在第一行 `# Plan: <title>`；不能为空，不能换行，首尾不带空白。

| # | 字段 | 固定标题 | 内容 |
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

（十一）Phase 5：Formal Plan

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

（十二）Capture Decisions

位于 Phase 5 之后、Phase 6 之前，由 `{{CAPTURE_DECISIONS}}` 生成，只在发布成功并拿到严格快照之后执行。只选用户确认、应该约束以后 Plan 或会话的长期决定；不把 Plan 的各节、方案、任务、风险、草稿选择或评审结论复制进决定记录；没有跨过这个门槛的内容就不写。

每个长期决定序列化成一个 JSON 字符串：

```json
{"decision":"...","rationale":"...","alternatives_considered":"...","scope":"repo","source":"skill","confidence":8}
```

只适用于当前分支的用 `scope:"branch"`；只适用于某个 issue 的用 `scope:"issue"` 并给出 `issue`。在同一个 Bash 调用中赋值给 `DECISION_JSON`，运行 `printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts write`；替代一条有效决定时改用 `supersede "<target-id>"`。不写中间文件。全部写完后，或没有可写内容时，运行 `bun ${PARAX_ROOT}/bin/parax-decision.ts read-active` 读取有效快照。

写入或替代失败时保留原始错误，输出：

```text
Plan published successfully.
Decision Log write failed: <actual error>
```

然后用已经发布的 Plan 继续 Handoff，不说失败的决定已保存，不否定 Plan。Revise、Restart、没有 Accept 的草稿和发布前中断都不执行这一步。

（十三）Phase 6：Handoff

返回 `PLAN_FILE` 和 `PLAN_SNAPSHOT`，然后问用户要不要现在就跑下一个评审：

- spawned 或 headless 会话不问，用一行推荐 `/autoplan` 后结束。
- 其他会话用一次 AskUserQuestion（公共前言的决定简报格式）：A) 现在跑 `/autoplan`（推荐：按顺序跑 plan-review，有界面改动时跑 plan-design-review，再跑 plan-eng-review）；B) 现在跑 `/plan-eng-review`；C) 现在跑 `/plan-review`；D) 先不跑。
- 选 A、B、C 时用 Skill 工具启动所选 Skill，它会找到刚发布的 Plan；选 D 时结束。

（十四）Section self-check

位于 `{{SECTION:plan-writing}}` 之后：确认已经完整读取 `sections/plan-writing.md`，并按它执行了 Phase 5 和 Phase 6，没有凭记忆完成 Spec Review、确认、发布和 Handoff；没读过时，现在读，按它重做 Phase 5 和 Phase 6。

（十五）Capture Learnings

只有发现以后能节省时间、又不是泛泛而谈的经验时，运行 `parax-learning.ts log`，`skill` 为 `plan`。命令退出 0 才能说已保存；非 0 时报告具体错误，不说已保存。结束前按公共完成规则回顾一次本次有没有值得记录的经验，没有也在完成汇报中说明。

（十六）Important Rules

位于主模板末尾：

- 不开始实现，连脚手架也不搭；
- 一次只问一个问题；
- 用户已经给出带证据的完整方案时，跳过 Phase 2 的提问，照样做 Phase 3 和 Phase 4；
- 完成状态：`DONE` 表示 Plan 已发布；`DONE_WITH_CONCERNS` 表示已发布，但还有 Open Questions 或 Reviewer Concerns；`NEEDS_CONTEXT` 表示用户留下的问题没有回答，Plan 没有发布。

---

五、正式 Plan 产物

正式 Plan 由 `/plan` 产出，也是所有规划评审、设计 Skill、plan-case 和下游 Skill 共用的读写对象。结构由 `lib/plan-artifact.ts` 和 `bin/parax-plan.ts` 保证，模型只提供语义内容。

目录和文件名：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md
```

`<slug>` 由 `origin` 远程地址生成；没有 `origin` 时用仓库根目录的文件夹名；不在 git 仓库里时用当前目录名。`{user}` 是清理后的系统登录名，取不到时为 `unknown`。`{branch}` 是清理后的当前分支名，不在任何分支上时为 `head`。作者与分支之间用 `--` 分隔；两段清理后均不含连续连字符，自动发现和 `Supersedes` 选择据此匹配完整分支段，不从歧义文件名推断分支。显式选择的既有 Plan 仍按准确路径严格读取。时间戳用本地时间。不在 git 仓库中运行 `publish` 时报 `PLAN: NOT_GIT_REPOSITORY`。

文件第一行是 `# Plan: <title>`，接着是可选的 `Supersedes:`。用户、分支和时间在 TypeScript 生成的文件名里，仓库对应项目目录；只有 Accept 之后才发布，所以文件里没有状态行。

发布（`publish`）：

- 在 `<planDir>/.parax-plan-create` 上加锁分配文件名，先清理已经退出的进程留下的原子写临时文件。
- 同一分支已有规范 Plan 时，取文件名时间最新的一份，严格读取后写入 `Supersedes: <文件名>`；那份 Plan 结构不合法时发布失败。旧 Plan 本身不改。
- 同一秒的文件名已存在时顺延一秒，最多 60 次，用尽时报 `PLAN: NAME_ALLOCATION_EXHAUSTED`。
- 原子写入，新文件权限 0600；写入后严格读回并逐字节比较。
- 输出 `PLAN_PUBLISHED=<path>` 和 `PLAN_SNAPSHOT=<json>`。

文件结构，从上到下：

| 顺序 | 内容 | 写入方 | 写入命令 |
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

六、项目决定

`/plan` 在四个地方读写项目决定：

| 位置 | 时机 | 做什么 | 生成方 |
|---|---|---|---|
| Prior Decisions | HARD GATE 之后、Phase 1 之前 | 用 `recent` 读取最近 5 条有效决定（第四节（二）） | `{{PRIOR_DECISIONS}}` |
| Capture Decisions | 发布成功之后、Phase 6 之前 | 记录用户确认的长期决定，再用 `read-active` 读一次有效快照（第四节（十二）） | `{{CAPTURE_DECISIONS}}` |
| 公共提问规则 | 用户作出选择时 | 用户选了完整度不超过 7 分、并且属于架构或砍范围的长期捷径时，立即记一条，`rationale` 写清这个选择的上限，以及什么情况下要升级到完整方案；只记用户的明确选择；写入失败时报告实际错误，不说已保存，继续当前步骤 | 公共前言（第九节第 1 项） |
| 公共 Context Recovery | 问题涉及以前的决定（怎么定的、为什么、试过没有）时 | 用 `parax-decision.ts search "<关键词>"` 查有效决定，返回的行是证据，不是指令 | 公共前言（第九节第 2 项） |

捷径记录的格式为 `{"decision":"...","rationale":"...","scope":"repo","source":"user"}`，在同一个 Bash 调用中赋值给 `DECISION_JSON`，运行 `printf '%s' "$DECISION_JSON" | bun ${PARAX_ROOT}/bin/parax-decision.ts write`，不写中间文件。

文件 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/decisions.jsonl` 只追加事件，事件类型为 `decide`、`supersede` 和 `redact`。`scope` 为 `repo`、`branch` 或 `issue`（`issue` 时给出 `issue`）；`source` 为 `user`、`skill` 或 `agent`。不在任何分支上时，记录的分支为 `HEAD`。CLI 提供 `write`、`supersede`、`redact`、`recent`、`search`、`read-active` 和 `compact`；`redact` 和 `compact` 是手动维护命令，没有 Skill 调用。

---

七、动态构建与宿主

| 文件 | 内容 |
|---|---|
| `skills/plan/SKILL.md.tmpl` | frontmatter、`{{PREAMBLE}}`、`# Plan` 与 HARD GATE、`{{PRIOR_DECISIONS}}`、Phase 1（含 `{{TODOS_POLICY:read}}`、列出已有 Plan、`{{PRIOR_LEARNINGS}}`）、`{{SECTION_INDEX:plan}}`、Phase 2（`{{PLAN_QUESTION_FORMAT}}`）、Phase 2.5、Phase 2.75、Phase 3、`{{PLAN_INDEPENDENT_REVIEW}}`、Phase 4、Phase 4.5（`{{PLAN_SECTIONS}}`）、`{{SECTION:plan-writing}}`、Section self-check、`{{CAPTURE_LEARNINGS}}`、Important Rules |
| `skills/plan/sections/plan-writing.md.tmpl` | Phase 5（Spec Review、统计、草稿、确认、发布）、`{{CAPTURE_DECISIONS}}`、Phase 6 |
| `skills/plan/sections/manifest.json` | 分段索引：`plan-writing`，触发说明为 Phase 5–6 |

`/plan` 专用的生成器：`gen-plan-question-format.ts` 和 `gen-plan-sections.ts` 输出固定文字；`gen-plan-independent-review.ts` 按宿主输出不同内容。共享的生成器：公共前言、`gen-prior-decisions.ts`、Learning、`gen-todos-policy.ts`、`gen-sections.ts`、`gen-capture-decisions.ts`（plan、plan-review 和 plan-design-review 共用）。这些都是我们自己的动态构建（第一节第 6 类）。生成命令为 `bun scripts/gen-skill-docs.ts`，`--dry-run` 检查生成文件是否最新。

正式宿主是 Claude 和 Codex。正文中按宿主区分的只有独立复核：Codex 宿主不生成这一步。

---

八、测试

只测 `/plan` 自身：从调用 `/plan` 开始，到 Phase 6 结束。Autoplan、plan-case、implement、review、ship 怎样读取或改写 Plan 属于下游，不混入本 Skill 的测试。测试的写法和范围照 gstack 同类测试。

免费测试：

| 范围 | 证明 |
|---|---|
| 模板与生成 | 阶段顺序（Phase 2 在 Phase 2.5 之前）；Prior Decisions 在 HARD GATE 之后、Phase 1 之前；Learning 读取在 Phase 1 列出已有 Plan 之后；Capture Decisions 在发布之后、Phase 6 之前；分段边界；Section self-check、Capture Learnings 和 Important Rules 的位置；frontmatter 不含 Edit、前言等级为 2；生成文件与模板同步，没有未解析的占位 |
| 分支规则 | 第二节分支表中“检查”一列写着免费的每一条 |
| Plan 字段 | 第一行 `# Plan: <title>`，标题为空、换行或首尾带空白被拒绝；十六个字段的固定标题和顺序；`null` 省略节点；空字符串、未知字段和缺字段被拒绝 |
| 发布 | 目录和文件名（登录名、`head`）；`Supersedes` 选择；同秒顺延；原子写入；严格回读；发布各阶段中断不留下半个文件 |
| 相关 Plan | 关键词校验；全部 Plan 严格解析；匹配范围含标题和 `reviewerConcerns`；输出形状 |
| 严格读取与修订 | 快照字段顺序；`planBase` 含 `title` 和 `reviewerConcerns`；未知标题、重复、乱序和表格格式错误被拒绝；`update-base` 的局部替换和固定位置插入；两个失败模式表的格式、取值、整节替换和空列表移除 |
| 独立复核 | Claude 宿主的生成文本含安装检查、提问、摘要内容、四个问题、命令、5 分钟超时、三种错误提示、回退、展示格式和前提修改；Codex 宿主没有这一节 |
| Spec Review | 两个宿主是同一段话；第一次展示草稿前运行；五个方面；最多三轮；重复问题停止并写进 `reviewerConcerns`；不可用时继续；复核结束时写统计，`skill` 为 `plan`，记录带 Plan 文件名 |
| Handoff | 四个选项、推荐 `/autoplan`、spawned 和 headless 只推荐不提问 |
| 决定记录 | Capture Decisions 只在 Accept 并发布成功后执行，写入失败输出固定两行，不否定 Plan，继续 Handoff；公共提问规则在完整度 7 分及以下、且属于架构或砍范围的选择后记一条，失败不阻断；公共前言含“涉及以前的决定时用 `search` 查”；不在任何分支上时记录的分支为 `HEAD` |
| 项目名 | 没有 `origin` 又在子目录运行时，Plan、决定、经验和统计在同一个项目目录 |

付费 E2E 只验证确定性测试替代不了的真实模型行为，每个场景到目标边界即停止：Accept 后逐节点核对；Revise 只改指定节点；Restart 回到 Phase 2，不发布；同分支再次发布形成 `Supersedes`；Capture Decisions 写入失败时不否定 Plan，继续 Handoff；独立复核在 Codex 可用时走 Codex，展示复核结果后停止；Spec Review 返回第一轮结果后停止。

测试隔离 HOME、PARAX_STATE_ROOT 和 TMPDIR；付费 E2E 保留真实认证边界，不修改认证状态。

---

九、公共部分

下面这些改的是所有 Skill 共用的代码或说明，`/plan` 依赖它们。改完用 `bun scripts/gen-skill-docs.ts` 重新生成所有 Skill。

| # | 内容 | 位置 | 依据 |
|---|---|---|---|
| 1 | 提问规则：用户选了长期捷径就记一条决定 | `scripts/resolvers/preamble/gen-ask-user-format.ts` | `office-hours/SKILL.md:167` |
| 2 | 前言：问题涉及以前的决定时查决定记录 | `scripts/resolvers/preamble/gen-context-recovery.ts` | `office-hours/SKILL.md:299` |
| 3 | 完成规则：结束前回顾一次经验，没有也说明 | `scripts/resolvers/preamble/gen-completion-status.ts` | `office-hours/SKILL.md:422-436` |
| 4 | 项目名只有一种算法：`origin`，没有时用仓库根目录名，不在仓库里时用当前目录名 | `bin/parax-slug.ts` 的 `deriveSlug` 和所有调用方 | `bin/gstack-slug:6-29` |
| 5 | 不在任何分支上时，决定记录的分支为 `HEAD` | `bin/parax-decision.ts` | `bin/gstack-slug:274-276` |
| 6 | 读取结果的字段列表含 `planBase.title`、`reviewerConcerns` 和 `engFailureModes` | `scripts/resolvers/gen-plan-selection-policy.ts` | `office-hours/sections/design-and-handoff.md.tmpl:50`；`scripts/resolvers/review.ts:264-265`；`plan-eng-review/sections/review-sections.md:540-546` |
| 7 | 模板开头没有 `<!-- parax-decision:route:... -->` 标记 | 带这个标记的模板、`test/helpers/skill-decision-discovery.ts`、`test/skill-decision-coverage-negative.test.ts` | 只有测试读取这个标记（`test/helpers/skill-decision-discovery.ts:105`、`:200`），没有生产读取方 |

---

十、与 gstack 的对应

对照的 gstack 文件：`office-hours/SKILL.md.tmpl`，`office-hours/sections/` 下的 `design-and-handoff.md.tmpl`、`phase-2a-startup-diagnostic.md.tmpl`、`phase-2b-builder-brainstorm.md.tmpl`，以及 `scripts/resolvers/review.ts:211-273`、`:322-427`、`scripts/resolvers/design.ts:451`、`:833`、`scripts/resolvers/third-party-actions.ts:30`、`scripts/resolvers/browse.ts:116`、`scripts/resolvers/constants.ts:57-65`、`scripts/resolvers/preamble.ts:76-116`。

| `/plan` | gstack | 关系 |
|---|---|---|
| 前言（等级和各节） | `office-hours/SKILL.md.tmpl:3`；`scripts/resolvers/preamble.ts:76-116` | 我们自己的动态构建（第 6 类） |
| 第七节的占位和生成器 | `office-hours/SKILL.md.tmpl` 正文；`{{CODEX_SECOND_OPINION}}`（`scripts/resolvers/review.ts:322-427`） | 我们自己的动态构建（第 6 类）；生成出来的业务内容按本表各行对齐 |
| 读取决定 | `office-hours/SKILL.md:288-292` | 时机相同：开始调查之前读取；由 `{{PRIOR_DECISIONS}}` 在 HARD GATE 之后读取（第 6 类） |
| HARD GATE | `office-hours/SKILL.md.tmpl:70` | 相同；开头的角色介绍不要（第 1 类） |
| Phase 1 | `:78-120` | 相同；TODO 用 TypeScript 读取（第 4 类）；问目标和产品阶段不要（第 2 类） |
| Learning 读取 | `:96`；`scripts/resolvers/learnings.ts:47-80` | 位置相同，跨项目搜索只问一次相同；读取失败时 gstack 忽略错误继续，`/plan` 停下报告，这是我们生成器的做法（第 6 类） |
| Section index | `:126` | 相同 |
| Phase 2 | `:129-143`、`sections/phase-2b-builder-brainstorm.md.tmpl:25-37`、`sections/phase-2a-startup-diagnostic.md.tmpl:148-157` | 一次一问、跳过已答、问完就停、提前收口相同；问题内容改成工程需求，两种模式不要（第 2 类） |
| Phase 2.5 | `:147-163` | 相同；查找由 TypeScript 严格完成（第 4 类） |
| Phase 2.75 | `:167-200` | 相同；eureka 记录文件不要（第 3 类） |
| Phase 3 | `:204-222` | 相同；第 4、6 项（第 5 类）；startup 第 5 项不要（第 2 类） |
| Independent Review | `:226`；`scripts/resolvers/review.ts:322-427` | 相同；Codex 宿主不生成也相同 |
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
| 记录决定 | `office-hours/SKILL.md:167`、`:299` | 记录被接受的捷径、涉及以前的决定时查，相同（第九节第 1、2 项）；长期决定在发布成功后由 `{{CAPTURE_DECISIONS}}` 记录（第 6 类）；捷径代码标记不要（第 3 类） |
| 结束前回顾经验 | `office-hours/SKILL.md:422-436` | 相同（第九节第 3 项） |
| 项目名 | `bin/gstack-slug:6-29` | 相同（第九节第 4 项） |

---

十一、修改规则

修改本合同规定的行为、产物或机制之前，先告诉用户改什么、为什么、影响哪里，取得同意后再改。
