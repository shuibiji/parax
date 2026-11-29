# gen-ask-user-format

`scripts/resolvers/preamble/gen-ask-user-format.ts`

## Purpose

二级前言的 `## AskUserQuestion Format` 告诉 Skill 如何在当前宿主提问、何时等答、怎样处理未展示的问题。`genAskUserFormat(hostName = "claude")` 只为 `codex` 输出 Codex 的说明，其余使用 Claude 格式。

## Flow

```text
选择提问方式，展示前保留本题全部真实选项和结束项
  ├─ Claude：已列出的 MCP 版优先，其次是已列出的原生 AskUserQuestion
  │    └─ 五个以上互斥备选先列全，再分批；每批含必要停止项，最多四项
  ├─ Codex：二至三选一先在正文解释，同轮用 request_user_input 收答案
  │    └─ 四项以上的互斥题、逐项四动作、缺工具或当前模式无工具 → 按会话处理
  └─ 中立升级题：三项平等；选择框强求推荐 → 首次展示前按会话处理
调用工具
  ├─ 有答案 → 用这次答案
  ├─ 可能已展示 → 只等，不重试、不补发文字
  └─ 确认未展示：调用方指定文字 → 直接按会话处理；其余原样重试一次
       └─ 有答案就用，可能已展示就等，仍未展示才按会话处理
按会话处理没有合适工具或确认未展示的问题
  ├─ interactive（含空值或缺失）：完整文字发当前一题，等待明确回复
  └─ spawned：授权内选推荐项继续；需本人批准的留待用户决定，不发文字题
独立事项逐件决定 → Hold 暂停；先解冲突，再确认组合；改一项后重新确认
用户明确接受长期架构或范围缩减且覆盖评分 ≤ 7 → 立即记录；成功才用返回的 id 标记省略处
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

有实际取舍时，每个选项至少两条好处、一条代价，每条至少 40 个字符。单向或破坏性操作的确认题中，只有停止项可用 `✅ No cons — this is a hard-stop choice`。普通偏好题可标一个推荐的默认项，同时说清选择主要看个人偏好。升级通知例外，`Upgrade now`、`Not now`、`Never ask again` 均不推荐、不预选、不打分。未收到明确选择，不安装、不保存偏好。

Codex 的普通题在正文解释背景、选错的后果、取舍和适用的推荐理由，再用简短选择框收一次答案。两宿主遇到覆盖范围不同的选项用 `Completeness: N/10`：10 为完整覆盖，7 为正常路径，3 为捷径；用途不同用 `Note: options differ in kind, not coverage — no completeness score.`。涉及耗时时同时给人工和 AI 的预计用时。

交互文字题保留当前题号、标题、背景和利害；每个选项用一段、两至四句写明取舍，按题意给分或写不打分说明。普通题给推荐项、标记和理由，最后用 `Net:` 总结，请用户回复选项键；自由输入收原文。在计划模式中，发完文字等答也结束本轮。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude 普通题 | 优先已列出的 `mcp__*__AskUserQuestion`，其次为已列出的原生工具 | 使用上方决策说明；互斥选项超过四个先列全，每批含必要停止项，当前批都不合适才问余项 | `test/auq-format-checks.test.ts`、`test/resolver-ask-user-format.test.ts` |
| Codex 普通题或选择框装不下 | 二至三项在正文解释，同轮用 `request_user_input`；四项以上、逐项四动作或当前模式缺工具，首次就按会话处理 | 交互会话用一题展示全部互斥选项，独立事项只展示当前一项的全部动作 | `test/resolver-ask-user-format.test.ts` |
| 升级通知 | 保持三项中立；工具强求默认时首次就按会话处理 | 沿用[升级通知](../../../../skills/upgrade/SKILL.md.tmpl)的明确选择，无答不安装、不存偏好 | 同上 |
| 工具调用含重试 | 有答案即采用；可能已展示就只等；确认未展示且调用方要求文字则直接按会话处理，其余至多原样重试一次 | Claude 失败 Hook 对轻量入口也尊重调用方；只有 Skill 带公共格式才引用它 | `test/auq-fallback-hook.test.ts`、`test/resolver-ask-user-format.test.ts` |
| 工具缺席、不适用或重试仍未展示 | interactive 发完整文字等答。spawned 在已有授权内选推荐，不发文字题 | Plan 的 Accept 或 Autoplan 最终确认等本人批准处停下等人 | 同上 |
| 文字答复 | 按 D 编号和后缀对应；只回字母且有多个待答题时问清归属 | 不可逆或破坏性操作要说明后果，等用户明确输入选项字母或词；含糊则保持待定并问清 | `test/resolver-ask-user-format.test.ts` |
| 独立事项 | 一次一项。超过六项先问 `D<N>.0`（继续、缩小范围、分批）。`D<N>.k` 说明依赖，给 Include、Defer、Cut、Hold 四动作 | Hold 立即停，用户要求继续或点名下一项再恢复。先解冲突，再用 `D<N>.final` 确认组合及用户接受的后果；改一项只问 `D<N>.revise-<k>`，再确认组合 | 同上；按需读 `docs/askuserquestion-split.md` |
| 用户明确接受长期架构或范围缩减，覆盖评分 ≤ 7 | 立即以 `scope=repo`、`source=user` 记录，理由写清范围、缺口和补全条件；替代有效决定时传旧 id | 沿用[恢复段的写入与替代](gen-context-recovery.md#decision-queries)。写成功，用返回的新 id 在同一次代码修改中标记每个省略处：`parax-shortcut(<decision id>): <how far it goes>, upgrade when <trigger>`；写失败报原错，不加标记 | `test/resolver-ask-user-format.test.ts`；写入与替代见 `test/gen-context-recovery.test.ts` |
| 非 ASCII 文字 | 直接写 UTF-8，保留 JSON 必需的转义 | 按需读 `docs/askuserquestion-cjk.md` | `test/gen-ask-user-format.test.ts` 核对两份指南路径 |

## Dependencies

启动脚本打印 `SESSION_KIND`、`BRANCH`；Claude 的 `hosts/claude/hooks/auq-error-fallback-hook.ts` 在工具失败时提示等答或回退。[评审抑制规则](../gen-review-suppressions.md)使用决定 id、范围和升级条件核对已接受的取舍。

## Tests

生成说明、指南引用、默认格式和 Hook 的免费测试见分支表。`test/skill-e2e-dynamic-gen-ask-user-format.test.ts` 单独载入默认生成器，捕获真实工具提问及交互文字回退；运行这项模型测试须另行批准。
