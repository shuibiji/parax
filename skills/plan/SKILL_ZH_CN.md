<!-- 本文件是 skills/plan/SKILL.md 的中文阅读版，不参与宿主识别、动态构建或运行 -->

---
name: plan
description: |
  调查通用工程需求，补齐真正缺失的信息，比较可行方案，并在用户接受完整草稿后
  发布一份有证据支撑的正式 Plan。
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Write
  - Edit
  - WebSearch
  - Agent
  - AskUserQuestion
when_to_use: |
  适用于新系统开发、遗留代码重构、已有功能调整、新增功能、功能拆解和实施方案制定。
  用户直接调用，或宿主识别到新的工程需求时进入。
metadata:
  version: "1.0.0"
---

## 文件用途

运行时业务源是 `skills/plan/SKILL.md.tmpl`。本文件只方便中文阅读，不参与构建，也不能作为宿主执行入口。

构建时，`{{PREAMBLE}}`、Plan 字段说明、提问规则和独立复核规则由 `scripts/resolvers/` 生成。正式运行产物为：

- Claude：`skills/plan/SKILL.md`
- Codex：`.agents/skills/parax-plan/SKILL.md`

两份产物使用相同的业务顺序、语义字段和正式 Plan 结构，只在宿主调用方式上不同。

## 通用前言和职责边界

ParaX 通用前言先提供项目、slug、分支、宿主、配置、提问、工具选择和上下文能力。`/plan` 直接使用这些能力，不在业务流程中重新定义。

Skill 和模型负责：

- 理解工程需求；
- 调查代码和当前行为；
- 补齐会影响方案的重要缺失信息；
- 查找相关旧 Plan；
- 在用户允许时调查外部常见做法和现有方案；
- 整理并确认工程前提；
- 运行一次可选独立复核；
- 比较两到三个工程方案并取得用户选择；
- 整理和展示完整语义草稿。

TypeScript 负责：

- 正式目录和文件名；
- 当前分支和 `Supersedes`；
- 固定标题、顺序和节点数量；
- 闭合输入校验；
- Plan 文件锁；
- 完整写入、文件同步和目录同步；
- 正式文件的严格读回。

模型只提供语义正文，不能自行拼接、重命名或直接管理正式 Plan Markdown。

## 正式产物和通用状态

一次 Accept 新建一份正式 Plan。除此之外，运行中还会使用 ParaX 通用状态：

| 内容 | 位置 | `/plan` 的使用方式 | 后续消费者 |
|---|---|---|---|
| 正式 Plan | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/{user}-{branch}-plan-{YYYYMMDD}-{HHMMSS}.md` | Accept 后由 TypeScript 新建并严格读回 | Related Plan Discovery、`/autoplan`、`/plan-case`、`/implement`、`/review`、`/ship` |
| 项目 TODO | 项目根目录 `TODOS.md` | 只读取已有内容 | 其他需要 TODO 的 Skill |
| 学习记录 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/learnings.jsonl` | 开始时读取；结束后有可复用经验时追加 | 后续匹配到相关经验的 Skill 和 `/learn` |
| 问题日志 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/question-log.jsonl` | 实际提问或自动决定时追加；`/plan` 不读取 | `/plan-tune` |
| 问题偏好 | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/question-preferences.json` | 提问前读取；用户明确调整时写入 | 所有接入通用提问机制的 Skill |
| ParaX 配置 | `${PARAX_STATE_ROOT:-$HOME/.parax}/config.json` | 前言读取；用户明确修改设置时写入 | ParaX 通用前言和相关 Skill |
| 上下文检查点 | 项目 slug 对应的检查点目录 | 需要恢复上下文时读取 | 通用上下文保存和恢复机制 |

按业务交付计算，一次成功的 `/plan` 只有一份正式 Plan。问题日志、学习记录、问题偏好、配置和上下文检查点属于通用状态，不是额外的 `/plan` 业务产物。

正式 Plan 不保存完整问答过程，只保存问答最终形成的需求、范围、前提和方案。

## Step 0：开始执行并读取共享上下文

1. 用户直接调用 `/plan`，或者宿主根据路由规则识别到新的工程需求后进入。
2. 运行通用前言，取得项目、slug、分支、宿主、配置、提问和上下文能力。
3. 读取用户完整需求，保留所有明确要求、排除项、兼容条件和完成条件。
4. 读取并核对相关历史学习。
5. 通过共享只读合同检查项目 TODO。TODO 只提供背景，不自动扩大本次范围。

正式 Plan 此时还不存在。最终 Accept 之前，所有业务语义都留在会话草稿中。

## Step 1：调查需求、代码和当前行为

主动查清：

- 相关模块和公开入口；
- 当前实现、分支、错误处理、持久化、配置和测试；
- 调用方、下游消费者和影响范围；
- 能够复用的现有函数、类型、模式和依赖；
- 必须保持不变的仓库规则和现有行为。

代码能够回答的内容直接使用 `file:line` 证据，不再让用户重复说明。动态调用或其他无法确认的事实必须明确标记为未解决，不能猜测。

## Step 2：补齐真正缺失的信息

调查完成后只检查四件事：

1. 最终要改变什么行为；
2. 哪些行为必须保持不变；
3. 本次 Plan 包含到哪里；
4. 怎样验证已经完成。

先使用用户请求、前序回答、代码、测试、文档和当前行为。已有证据能够回答时不提问。只有答案缺失或相互冲突，并且会实质改变 Plan 时，才通过 AskUserQuestion 一次询问一个决定。

如果某个未解决问题不妨碍方案比较，把它记录到 `openQuestions`。如果缺失信息使负责任的方案比较无法进行，明确说明还缺什么并停止等待。

## Step 3：查找相关旧 Plan

需求已经足够清楚后，从行为、范围和子系统中提取三到五个关键词，运行：

```bash
bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts related-durable \
  "authentication" "session" || exit $?
```

示例关键词必须替换成当前实际关键词。TypeScript 会严格解析每份规范 Plan，再从基础语义中匹配。任何损坏候选都会停止发现流程。

没有匹配时继续。找到匹配时，展示文件名和简短重合说明，让用户决定是否选择其中一份帮助本次讨论。这个选择只影响讨论，不参与 `Supersedes` 计算。

## Step 4：调查外部常见做法和现有方案

外部搜索前先征得用户允许，并只使用不包含项目名和内部标识的通用关键词。

用户允许时，调查与当前工程需求直接相关的常见做法、现有方案、当前 API 或工具、已知限制和可信反例。区分官方资料、当前实践和第一性推理，后续使用的每项结论都给出来源。

用户拒绝或搜索不可用时，只使用用户和仓库证据继续。

## Step 5：整理并确认工程前提

综合以下证据形成简洁的工程前提：

- 用户需求；
- 仓库和当前行为证据；
- 用户选择用于讨论的相关旧 Plan；
- 用户允许取得的外部资料。

每条前提只表达一个会影响后续方案比较的条件，并说明证据来源。展示全部前提，让用户确认或纠正。

用户纠正时更新会话中的需求或范围，并重新展示。纠正导致问题发生实质变化时，重新执行受影响的调查和缺失信息检查。用户停止时结束，不发布正式 Plan。

## Step 6：运行一次可选独立复核

位置固定在工程前提确认之后、方案比较之前。

先把需求、仓库证据、用户选择的相关旧 Plan、允许使用的外部资料和已确认前提写入一个完整临时复核包。复核者返回：

1. 对需求最有力的理解；
2. 最重要的遗漏证据；
3. 被挑战的已确认前提，或 `none`；
4. 对后续方案比较的工程影响。

Claude 宿主先调用 Codex。只有 Codex 没有返回可用结果时，才调用一个新的 Claude 子代理。Codex 宿主先调用一个新的 Codex 子代理；结果不可用时，仅在当前会话确实提供 Claude 子代理能力的情况下使用一次。

最多保留一份可用结果。得到一份后不再调用其他复核者。没有可用结果时，`independentReviewEvidence` 为 `null`，继续流程且不声称取得独立证据。

复核结果会实质影响已确认前提时，把证据交给用户，让用户保留前提、修正前提或继续调查。用户决定写入会话草稿，不再次运行独立复核。

## Step 7：比较方案并等待用户选择

主动整理两到三个真正不同的工程方案。每个方案都说明：

- 具体改动边界；
- 复用的现有代码、模式或依赖；
- 优点和缺点；
- 主要风险和兼容影响；
- 怎样验证完成；
- 怎样进入真实使用环境。

给出有证据支撑的推荐理由，然后通过 AskUserQuestion 等待用户选择或要求修改。用户没有选择方向前，不进入完整草稿。

## Step 8：整理并确认完整草稿

根据用户选择和全部已确认信息整理完整语义草稿。每个适用字段都填入正文，不适用时使用 `null`。语义正文沿用用户语言。

展示完整草稿后，询问最终决定：

- **Accept**：冻结当前语义并进入发布；
- **Revise**：只修改会话中的草稿，重新完整展示并再次确认；
- **Reject**：结束，不改变正式 Plan 状态。

会话在 Accept 前结束时，正式 Plan 状态保持不变。

## Step 9：发布并严格读回

Accept 后，在正式 Plan 目录之外创建一次性语义 JSON。根对象只能包含 `sections` 和 `independentReviewEvidence`：

```json
{
  "sections": {
    "problemStatement": null,
    "motivation": null,
    "constraints": null,
    "narrowestWedge": null,
    "nonGoals": null,
    "premises": null,
    "approachesConsidered": null,
    "recommendedApproach": null,
    "risksAndDrawbacks": null,
    "dependencies": null,
    "openQuestions": null,
    "successCriteria": null,
    "distributionPlan": null,
    "nextSteps": null
  },
  "independentReviewEvidence": null
}
```

每个值只能是语义正文字符串或 `null`。正文可以使用普通 Markdown、表格、图和三级以下标题，但不能包含一级或二级标题。

发布命令为：

```bash
# PARAX_PLAN_PUBLISH_BEGIN
: "${PLAN_INPUT:?set PLAN_INPUT after user acceptance}"
PLAN_PUBLISH_OUTPUT=$(bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts new-publish \
  "$PLAN_INPUT") || exit $?
printf '%s\n' "$PLAN_PUBLISH_OUTPUT"
case "$PLAN_PUBLISH_OUTPUT" in
  PLAN_PUBLISHED=*)
    PLAN_FILE=${PLAN_PUBLISH_OUTPUT#PLAN_PUBLISHED=}
    ;;
  *)
    echo "PLAN: INVALID_PUBLICATION_OUTPUT"
    exit 1
    ;;
esac
PLAN_SNAPSHOT=$(bun ${PARAX_ROOT}/bin/parax-plan-artifact.ts \
  snapshot-durable "$PLAN_FILE") || exit $?
printf '%s\n' "$PLAN_SNAPSHOT"
rm -f -- "$PLAN_INPUT"
# PARAX_PLAN_PUBLISH_END
```

`new-publish` 负责确定当前分支、计算 `Supersedes`、取得 Plan 文件族锁、生成完整 Markdown、写入同目录临时文件、同步文件、原子重命名并同步目录。随后 `snapshot-durable` 严格解析正式文件。

严格读回成功后，向用户返回规范路径和解析快照。读回失败时保留一次性输入并停止。发布在重命名前中断时没有新正式 Plan；重命名后中断时，应先用共享 Plan 定位器和 `snapshot-durable` 恢复，不能盲目重复发布。

## 正式目录、命名和继承关系

正式目录：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/
```

文件名：

```text
{user}-{branch}-plan-{YYYYMMDD}-{HHMMSS}.md
```

当前分支已经存在规范 Plan 时，新 Plan 在标题后记录：

```markdown
Supersedes: <previous-plan-filename>
```

每次 Accept 都创建新文件。旧 Plan 保持不变。TypeScript 只根据当前分支最近修改的一份规范 Plan 计算继承关系。

## 正式 Plan 的固定节点

固定顺序为：

```markdown
# Plan

Supersedes: <previous-plan-filename>

## Problem Statement
## Motivation
## Constraints
## Narrowest Wedge
## Non-goals
## Premises
## Independent Review Evidence
## Approaches Considered
## Recommended Approach
## Risks & Drawbacks
## Dependencies
## Open Questions
## Success Criteria
## Distribution Plan
## Next Steps
```

字段为 `null` 时不生成对应二级节点。字段有正文时，TypeScript 按上面的固定标题和位置生成一次。

| 语义字段 | 正式节点 | 保存内容 |
|---|---|---|
| `problemStatement` | `## Problem Statement` | 当前工程问题和现有行为 |
| `motivation` | `## Motivation` | 修改原因和维持现状的代价 |
| `constraints` | `## Constraints` | 技术限制、兼容要求和必须保持的行为 |
| `narrowestWedge` | `## Narrowest Wedge` | 最小但完整且能够独立验证的范围 |
| `nonGoals` | `## Non-goals` | 本次明确不包含的内容 |
| `premises` | `## Premises` | 用户确认的工程前提 |
| `independentReviewEvidence` | `## Independent Review Evidence` | 一次可选独立复核的有效结论 |
| `approachesConsidered` | `## Approaches Considered` | 比较过的两到三个方案 |
| `recommendedApproach` | `## Recommended Approach` | 用户选择的方案和理由 |
| `risksAndDrawbacks` | `## Risks & Drawbacks` | 选中方案的风险、代价和限制 |
| `dependencies` | `## Dependencies` | 实施依赖 |
| `openQuestions` | `## Open Questions` | 发布时仍未解决的问题 |
| `successCriteria` | `## Success Criteria` | 可验证的完成条件 |
| `distributionPlan` | `## Distribution Plan` | 改动进入实际使用环境的方式 |
| `nextSteps` | `## Next Steps` | 正式 Plan 完成后的下一步 |

## 提问时机

流程只在以下情况停下来提问：

1. 缺少会影响方案的重要信息；
2. 找到相关旧 Plan；
3. 准备进行外部搜索；
4. 确认工程前提；
5. 独立复核实质影响已确认前提；
6. 用户选择工程方案；
7. 用户对完整草稿作 Accept、Revise 或 Reject 决定。

问题由通用问题机制记录。正式 Plan 只保存最终形成的语义。

## 下一步

正式 Plan 发布并严格读回后，进入 `/autoplan` 完成后续规划评审链。
