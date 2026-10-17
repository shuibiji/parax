# gen-ask-user-format

`scripts/resolvers/preamble/gen-ask-user-format.ts`

## Purpose

生成 “AskUserQuestion Format” 一节，只在二级前言里：每次向用户提问用同一种决策说明格式，以及提问工具不可用或失败时怎么办。

## Flow

```text
选工具：工具列表里有 mcp__*__AskUserQuestion 就优先用它，否则用原生工具
提问
 ├─ 结果里有 [plan-tune auto-decide] <编号> → <选项> ─▶ 已按保存的偏好自动作答，照选项继续，不重试、不改成文字
 ├─ 没有工具，或调用报错、没有结果
 │    ├─ 问题可能已经展示 ─▶ 保持等待中，不重试，也不另发文字版问题
 │    └─ 确认问题尚未展示
 │         ├─ 工具存在且调用报错 ─▶ 原样重试一次；得到答案就使用；可能已展示就等待
 │         └─ 工具缺席，或重试后仍失败且未展示 ─▶ 按 SESSION_KIND：
 │              spawned ─▶ 选推荐项；不可撤回或破坏性的选择不自动选，交给上级会话确认
 │              headless ─▶ BLOCKED，停下等待
 │              interactive ─▶ 用文字版问题：D<N> 标题、说明提问失败并请用户回复字母、
 │                             问题的大白话说明、推荐行、每个选项一段（带 (recommended)、Completeness 分数和 2-4 句理由）、
 │                             Net 行，然后停下等回复
 └─ 正常 ─▶ 按格式发出问题；超过四项先展示全部选择
              ├─ 互斥备选 ─▶ 先选组再选组内选项；每次至多四项，含调用方要求的结束选项
              └─ 独立范围事项 ─▶ 逐项 Include／Defer／Cut／Hold，再确认整体
文字版回复对应：每个问题有固定编号 D<N> 或 D<N>.k；只回一个字母时对应最近一个没回答的问题；
  同时有多个没回答的就问清是哪一个
不可撤回或破坏性的确认用文字时：要用户明确打出选项字母或词，说明什么不可撤回；含糊的回复不算，重新问
```

格式（固定标签和选项键不变，其余文字用用户当前的语言）：

```text
D<N> — 一行标题
Project/branch/task: 一句背景（用 _BRANCH）
ELI10: 2-4 句大白话，说清利害
Stakes if we pick wrong: 选错会坏什么
Recommendation: <选项> because <理由>
Completeness: A=X/10, B=Y/10（或：选项是种类不同，不打分）
Pros / cons: 每个选项至少 2 条 ✅ 和 1 条 ❌，每条至少 40 个字符；推荐项带 (recommended)
Net: 一句话总结取舍
```

其他规则：

- D 编号：每次调用 Skill 从 D1 开始自己递增。
- 中立推荐：写明是口味问题，`(recommended)` 仍放在默认选项上。
- 用户选了 Completeness ≤ 7 且影响长期范围（架构或砍范围）的选项时，马上用 `parax-decision.ts write` 记一条决定（scope=repo，source=user），只记用户明确的选择；写失败要如实报告，不能说已保存。
- 涉及工作量的选项同时写人工和 AI 两种耗时。
- 超过 4 个选项：先展示全部真实选择。互斥备选分组，每组列清成员，先选组再选组内选项；选组不等于批准其中某项。每次最多四个选项，调用方要求的结束选择在每次提问中保留并计入上限，不以拒绝前四项为展示后续选项的条件。互相独立的逐个问，每个给 Include、Defer、Cut、Hold 四个选项，最后用 D<N>.final 确认整体；超过 6 个先问一次怎么处理；拆开问的编号是 `<skill>-split-<选项>`，不能设成不再询问；细节按需读 `${PARAX_ROOT}/docs/askuserquestion-split.md`。
- 非 ASCII 文字（中日韩等）直接写，不转成 `\uXXXX`；细节按需读 `${PARAX_ROOT}/docs/askuserquestion-cjk.md`。
- 发出前按清单自查。
- 提问失败 hook 与本节采用同一分流：可能已经展示的问题保持等待，不再重复工具调用或另发文字问题；spawned 的不可撤回或破坏性选择交上级会话确认。hook 不能用通用的自动选择或文字回退指令覆盖这两项例外。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有 MCP 版提问工具 | 优先用它 | `genAskUserFormat`（`:14`） | `test/resolver-ask-user-format.test.ts` |
| 已按偏好自动作答 | 照选项继续 | 同上 | 同上 |
| 调用报错且确认未展示 | 原样重试一次；重试仍未展示且失败才进入会话分流 | 同上 | 同上 |
| 问题可能已展示 | 保持等待，不重复调用、不另发文字问题 | 本节及提问失败 hook 遵守同一规则 | 已显示但结果丢失不能造成重复提问 |
| spawned、headless、interactive 的失败处理 | 仅在确认没有待答问题时，分别为自动选（破坏性的交给上级）、BLOCKED、文字版 | 同上；实际提问失败 hook 不覆盖这两项安全例外 | 生成规则和 hook 分别核对已展示问题与破坏性选择 |
| 文字版的回复对应和破坏性确认 | 按编号对应；破坏性的要明确确认 | 同上 | 同上 |
| 正常提问 | 按固定格式 | 同上 | 同上 |
| 用户接受了不完整且影响长期范围的选项 | 记一条决定 | `parax-decision.ts write` | 同上 |
| 超过 4 个选项 | 先展示全部；互斥备选选组后选项，保留调用方要求的结束选择；独立事项逐个问后确认整体 | 每次至多四项，选组不批准具体选项 | 生成说明与引用文档一致，全部第二层前言调用方保留该规则 |
| 非 ASCII 文字 | 直接写 | 同上 | 同上 |
| 引用的两份说明文档 | 文件存在 | `docs/askuserquestion-split.md`、`docs/askuserquestion-cjk.md` | `test/gen-ask-user-format.test.ts`：引用的文档存在 |

## Dependencies

启动脚本打印的 `SESSION_KIND`、`BRANCH`；提问偏好钩子输出的自动作答标记（`hosts/claude/hooks/question-preference-hook.ts`）；提问失败钩子 `hosts/claude/hooks/auq-error-fallback-hook.ts` 及其已注册 wrapper；`bin/parax-decision.ts write`（scope 为 repo、branch、issue 之一，source 为 user、skill、agent 之一）；`bin/parax-question-preference.ts` 对拆分问题不允许不再询问；`docs/askuserquestion-split.md`、`docs/askuserquestion-cjk.md`。

## Tests

`test/resolver-ask-user-format.test.ts`、`test/gen-ask-user-format.test.ts`；实际失败 hook 另由 `test/auq-fallback-hook.test.ts` 核对同样的等待与破坏性选择分支，不把生成文字断言当作 hook 已遵守。

独立付费测试：`test/skill-e2e-dynamic-gen-ask-user-format.test.ts`。仅载入本生成器，捕获真实 AskUserQuestion 调用，分别核对覆盖差异和种类差异的提问格式；工具不可用时核对 headless 的 BLOCKED 和 interactive 的完整文字提问。文字版的问题解释及等待回复按原有语义覆盖检查器核对，不额外强制 ELI10 字面标签或某一种回复句式；固定格式仍做确定性断言。不运行整份 Skill，不把模型自述“会提问”当作已调用工具。运行须另行批准。
