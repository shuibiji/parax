# gen-ask-user-format

`scripts/resolvers/preamble/gen-ask-user-format.ts`

## Purpose

二级前言的 `## AskUserQuestion Format` 告诉 Skill 如何在当前宿主提问、何时等答、怎样处理未展示的问题。`genAskUserFormat(hostName = "claude")` 为 `agy` 和 `codex` 输出各自的提问说明，其余使用 Claude 格式。

## Flow

```text
选择提问方式，展示前保留本题全部真实选项和结束项
  ├─ Claude：已列出的 MCP 版优先，其次是已列出的原生 AskUserQuestion
  │    └─ 五个以上互斥备选先列全，再分批；每批含必要停止项，最多四项
  ├─ Codex：展示前选择提问方式
  │    ├─ 二至三项且选择框适用：在正文解释，同轮用 request_user_input 收答案
  │    └─ 缺选择框、当前模式不可用、选项装不下或需自由输入：按会话处理
  │         交互时一题列全四项及以上的互斥选项；独立范围项列当前四个动作；其他独立问题逐题问；自由输入收原话
  ├─ AGY：步骤写 AskUserQuestion 时也按以下规则提问。说明各项利弊，选择题用 ask_question，选项放不下时先按会话处理
  │    └─ 开放题：交互会话用纯文本问并等答，子会话按授权处理
  └─ 入口要求中立，选择框却强求推荐 → 首次展示前按会话处理
调用工具
  ├─ 有答案 → 用这次答案
  ├─ 用户取消 → 停下这一题
  ├─ 可能已展示 → 只等，不重试、不补发文字
  └─ 确认未展示：先按入口要求停下或转文字；普通故障至多原样重试一次
       └─ 有答案就用，可能已展示就等，仍未展示才按会话处理
工具不可用或确认未展示：入口有停止条件就先停，其余按会话处理
  ├─ interactive（含 SESSION_KIND 为空或缺失）：文字发当前一题，等待回复；计划模式在此结束本轮
  └─ spawned：授权内选推荐项继续；需本人批准的留待用户决定，不发文字题
独立事项逐件决定 → Hold 暂停；先解冲突，再确认组合；改一项后重新确认
用户明确接受长期架构或范围缩减且覆盖评分 ≤ 7 → 立即记录；成功才用返回的 id 标记省略处。模型自行选择时不记作用户决定
```

### Question format

每次调用 Skill 从 `D1` 起依次编号。固定标签、选项键照原样写，其余说明用用户当前的语言。Claude 的普通工具题使用以下格式：

```text
D<N> — 一行标题
Project/branch/task: 一句背景，用启动时 BRANCH 行里的分支名
ELI10: 用两至四句大白话解释问题和利害
Stakes if we pick wrong: 选错的后果
Recommendation: <选项> because <理由>
Completeness: A=X/10, B=Y/10
Pros / cons:
A) 选项 (recommended)
  ✅ 好处一
  ✅ 好处二
  ❌ 代价
Net: 一句话总结取舍
```

有实际取舍时，每个选项至少两条好处、一条代价，每条至少 40 个字符。单向或破坏性操作的确认题中，只有停止项可用生成器规定的固定短句说明没有代价。普通偏好题可标一个推荐的默认项，同时说清选择主要看个人偏好。中立题按入口要求展示，升级题见[升级通知](../../../../skills/upgrade/SKILL.md.tmpl#step-1-choose-whether-to-upgrade)。

Codex 的普通题在正文解释背景、选错的后果、取舍和适用的推荐理由，再用简短选择框收一次答案。AGY 遇到 `AskUserQuestion` 时按本宿主规则提问，用 `ask_question` 收集选项，先讲清利弊和适用的推荐理由，开放题在交互会话中用纯文本收集原话。三家宿主遇到覆盖范围不同的选项用 `Completeness: N/10`：10 为完整覆盖，7 为正常路径，3 为捷径；用途不同用 `Note: options differ in kind, not coverage — no completeness score.`。涉及耗时时同时给人工和 AI 的预计用时。

交互文字题保留当前题号、标题、背景和利害；每个选项用一段、两至四句写明取舍，按题意给分或写不打分说明。普通题给推荐项、标记和理由，最后用 `Net:` 总结，请用户回复选项键；自由输入收原文。在计划模式中，发完文字等答也结束本轮。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude 普通题 | 优先已列出的 `mcp__*__AskUserQuestion`，其次为已列出的原生工具 | 使用上方决策说明；互斥选项超过四个先列全，每批含必要停止项，当前批都不合适才问余项 | `test/auq-format-checks.test.ts`、`test/resolver-ask-user-format.test.ts` |
| Codex 提问 | 二至三项且选择框适用时，在正文解释，同轮用 `request_user_input` 收答案。缺选择框、当前模式不可用、选项装不下或需自由输入时，展示前按会话处理 | 交互会话一题列全四项及以上的互斥选项，保留停止项；独立范围项列当前四个动作，其他独立问题按入口选项逐题问，自由输入收用户原话。spawned 不发文字题 | `test/resolver-ask-user-format.test.ts` |
| AGY 提问 | 将步骤中的 `AskUserQuestion` 映射到本宿主规则，用 `ask_question` 收集选项，保留 D 编号、利弊和适用评分 | 开放题用纯文本等答；选项放不下时展示前按会话处理，子会话不发文字题 | `test/resolver-ask-user-format.test.ts`、`test/preamble-assembly.test.ts` |
| 中立题 | 工具强求推荐时，在展示前按会话规则处理 | 选项按入口要求展示 | `test/resolver-ask-user-format.test.ts`；升级题见 `test/upgrade-skill-contract.test.ts` |
| 工具调用含重试 | 有答案就采用；取消就停；可能已展示就等原答。确认未展示时先按入口要求停下或转文字，普通故障至多原样重试一次 | Codex、AGY 的提问失败 Hook 共用会话规则；Claude 失败 Hook 对轻量入口也尊重调用方；只有 Skill 带公共格式才引用它 | `test/auq-fallback-hook.test.ts`、`test/resolver-ask-user-format.test.ts` |
| 工具缺席、不适用或重试仍未展示 | 入口有停止条件就先停。其余按会话处理：`interactive`（含 `SESSION_KIND` 为空或缺失）发文字等答，计划模式在此结束本轮；`spawned` 在已有授权内选推荐，不发文字题 | Plan 的 Accept 或 Autoplan 最终确认等本人批准处停下等人 | 同上 |
| 文字答复 | 按 D 编号和后缀对应；只回字母且有多个待答题时问清归属 | 不可逆或破坏性操作要说明后果，等用户明确输入选项字母或词；含糊则保持待定并问清 | `test/resolver-ask-user-format.test.ts` |
| 独立事项 | 一次一项。超过六项先问 `D<N>.0`（继续、缩小范围、分批）。`D<N>.k` 说明依赖，给 Include、Defer、Cut、Hold 四动作 | Hold 立即停，用户要求继续或点名下一项再恢复。先解冲突，再用 `D<N>.final` 确认组合及用户接受的后果；改一项只问 `D<N>.revise-<k>`，再确认组合 | 同上；按需读 `docs/askuserquestion-split.md` |
| 用户明确接受长期架构或范围缩减，覆盖评分 ≤ 7 | 模型自行选择时不记作用户决定。用户明确接受才立即以 `scope=repo`、`source=user` 记录，理由写清范围、缺口和补全条件；替代有效决定时传旧 id | 使用当前入口提供的[写入或替代示例](../gen-capture-decisions.md#flow)。写成功，用返回的新 id 在同一次代码修改中标记每个省略处：`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>`；写失败报原错，不加标记 | `test/resolver-ask-user-format.test.ts`；写入与替代见 `test/gen-context-recovery.test.ts` |
| 非 ASCII 文字 | 直接写 UTF-8，保留 JSON 必需的转义 | 按需读 `docs/askuserquestion-cjk.md` | `test/gen-ask-user-format.test.ts` 核对两份指南路径 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印 `SESSION_KIND`、`BRANCH`；Claude 的 `hooks/claude/auq-error-fallback-hook.ts` 只在正常事件查看 `tool_response`。失败事件先看 `is_interrupt`：用户中断只回原事件名，其余有 `error` 才给提示。空输入、坏 JSON 或未知事件安静退出；坏 JSON 沿用本地错误日志。`hooks/codex/question-fallback-hook.ts` 和 `hooks/agy/question-fallback-hook.ts` 共用 `lib/platform/question-fallback.ts`。Hook 从 `PARAX_SESSION_KIND` 区分会话，不代问、不重试。[评审抑制规则](../gen-review-suppressions.md)使用决定 id、范围和升级条件核对已接受的取舍。

[宿主路径改写](../../host-docs.md#flow)处理运行时根目录。选项较多时查[拆题示例](../../../../docs/askuserquestion-split.md)，写中日韩文字时查[字符示例](../../../../docs/askuserquestion-cjk.md)。[恢复说明](gen-context-recovery.md#branches)给出当前入口的决定写入示例或所在位置；命令格式见[决定写入与替代](../gen-capture-decisions.md#design-decisions)。

## Tests

免费测试：

- `test/gen-ask-user-format.test.ts`、`test/resolver-ask-user-format.test.ts`、`test/preamble-assembly.test.ts`：两份指南、三家宿主规则与前言层级。
- `test/auq-format-checks.test.ts`：首题工具输入、逐项评分和选项文字。
- `test/auq-fallback-hook.test.ts`、`test/hermetic-wiring.test.ts`、`test/touchfiles.test.ts`：失败提示、入口覆盖、环境隔离与选测。

付费测试须另行批准，本单不运行：

- `test/skill-e2e-dynamic-gen-ask-user-format.test.ts`：单独载入生成器，检查覆盖题、用途题与文字回退。
- `test/skill-e2e-auq-format.test.ts`、`test/skill-e2e-auq-fallback.test.ts`：检查八个入口的首次工具提问，以及 Implement 缺工具时的两个去向与等答。
- `test/skill-e2e-auq-invocation.test.ts`、`test/skill-e2e-design-auq.test.ts`：检查交互入口和设计入口的实际提问调用。
