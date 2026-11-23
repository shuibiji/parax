# gen-ask-user-format

`scripts/resolvers/preamble/gen-ask-user-format.ts`

## Purpose

生成 “AskUserQuestion Format” 一节，只在二级前言里：每次向用户提问用同一种决策说明格式，以及提问工具不可用或失败时怎么办。

## Flow

```text
选工具：有 mcp__*__AskUserQuestion 就优先用它，否则用工具列表里的原生版本；两者都没有才算工具缺席
提问
 ├─ 结果里有 [plan-tune auto-decide] <编号> → <选项> ─▶ 已按保存的偏好自动作答，照选项继续，不重试、不改成文字
 ├─ 没有工具，或调用报错、没有结果
 │    ├─ 没有答案，且问题可能已经展示 ─▶ 保持等待中，不重试，也不另发文字版问题
 │    └─ 确认问题尚未展示
 │         ├─ 工具存在，调用报错或没有结果 ─▶ 原样重试一次；拿到答案或偏好选项就采用；仍没有答案且可能已展示就等待
 │         └─ 工具缺席，或重试后仍失败且未展示 ─▶ 按 SESSION_KIND：
 │              spawned ─▶ 选推荐项，在已有授权内继续；调用方要求用户亲自批准的操作仍按其合同处理
 │              interactive（SESSION_KIND 为空或缺失时也走此分支） ─▶ 超过四项时沿用下方的分批或拆分流程，只用文字发当前一题：D<N> 标题、说明工具不可用或没有返回答案，请用户回复字母、
 │                             问题的大白话说明、推荐行、每个选项各用一段（只有推荐项带 (recommended)；覆盖不同的选项在各自段内写分数，用途不同则给固定的不打分说明；2-4 句理由）、
 │                             Net 行，然后停下等回复
 └─ 正常 ─▶ 按格式发出问题；超过四项先展示全部选择
              ├─ 互斥备选 ─▶ 每题最多四项，含调用方要求的结束选项；当前备选都不合适，再问剩余的
              └─ 可以分别决定是否纳入本次工作的事项 ─▶ 超过6项先用 D<N>.0 问继续、缩小范围还是分批处理 ─▶ 拆开前先查选项之间的依赖，写进各项说明 ─▶ 逐项 Include／Defer／Cut／Hold
                   ├─ 选 Hold ─▶ 立即停下这条提问链先讨论；用户说继续或点名下一项再接着问
                   └─ 整条链问完 ─▶ 有依赖冲突先单独问，再用 D<N>.final 确认组合和用户明确接受的后果；要改其中一项 ─▶ 用 D<N>.revise-<k> 只重问这一项，再确认更新后的组合
文字版每次只问当前一题，使用它原有的 D 编号（含拆分题的后缀）。互斥备选还有下一批时，告诉用户也可回复“这批都不合适”查看余项。只回一个字母时对应最近一个没回答的问题；
  同时有多个没回答的就问清是哪一个
不可撤回或破坏性的确认用文字时：要用户明确打出选项字母或词，说明什么不可撤回；含糊的回复不算，重新问
用户明确选择 Completeness ≤ 7 且会长期影响架构或工作范围的选项 ─▶ 立即记录决定；写入失败就报告实际错误，不说已保存
  实施该选项时 ─▶ 只有取得决定 id，才在同一次修改里标记每个省略处
```

格式（固定标签和选项键不变，其余文字用用户当前的语言）：

```text
D<N> — 一行标题
Project/branch/task: 一句背景（用启动时 BRANCH 行打印的分支名）
ELI10: 2-4 句大白话，说清利害
Stakes if we pick wrong: 选错会坏什么
Recommendation: <选项> because <理由>
Completeness: A=X/10, B=Y/10
Pros / cons: 每个选项至少 2 条 ✅ 和 1 条 ❌，每条至少 40 个字符；单向问题（按[提问登记表](../../question-registry.md#door-classification)判定，由用户按调用方合同亲自回答）和破坏性操作确认都只有停止选项可以写 ✅ No cons — this is a hard-stop choice；推荐项带 (recommended)
Net: 一句话总结取舍
```

其他规则：

- D 编号：每次调用 Skill 从 D1 开始自己递增。
- 中立推荐：写明这主要看用户偏好、没有明显优劣，`(recommended)` 仍放在默认选项上。
- Completeness 只在选项覆盖范围不同时打：10 是覆盖全部边界情况，7 只覆盖正常路径，3 是走捷径；选项的用途或方向不同、不能按覆盖程度比较时，用固定的不打分说明句替换整行评分：“Note: options differ in kind, not coverage — no completeness score.”。
- 用户选了 Completeness ≤ 7 且会长期影响架构或工作范围的选项时，马上记一条决定（新决定用 `parax-decision.ts write`，取代某条仍有效的决定时用 `parax-decision.ts supersede <那条的 id>`；scope=repo，source=user），rationale 写清这个选择能做到哪一步、哪些没覆盖，以及什么情况下要补成完整做法。实现这个选项时，在同一次修改里给每个省掉的地方加一行注释标记 `parax-shortcut(<决定 id>): <能做到哪一步>, upgrade when <补全条件>`（用该语言的注释写法），不另外提问。只记用户明确的选择，模型不主动加；写失败要如实报告，不能说已保存，没拿到决定 id 就不加标记。
- 涉及工作量的选项同时写人工和 AI 两种耗时。
- 超过 4 个选项：先展示全部真实选择。互斥备选每次最多问四项，调用方要求的结束选项占其中一项；当前备选都不合适，再问剩余的。互相独立的逐个问，拆开前先查选项之间的依赖并写进各项说明，每个给 Include、Defer、Cut、Hold 四个选项；选 Hold 就立即停下这条提问链先讨论，用户说继续或点名下一项再接着问；整条链问完后用 D<N>.final 核对选出的组合，有依赖冲突先就冲突单独提问，整体确认时写明用户明确接受的后果；要改其中一项时用 D<N>.revise-<k> 只重问这一项，再确认更新后的组合；要逐项问的事项超过 6 个时，先问继续、缩小范围还是分批；每个逐项问题用 `D<N>.k` 显示题号并对应用户回复；偏好检查使用 `question_id`，格式为 `<skill>-split-<option-slug>`，用小写 ASCII 字母和数字命名，单词间用短横线连接，整个标识最长 64 个字符，重名时加 `-2`、`-3` 等后缀；偏好检查对这类标识一律返回正常提问，不再询问和只在单向时问两种偏好都不能跳过拆开的问题；细节按需读 `${PARAX_ROOT}/docs/askuserquestion-split.md`。
- 非 ASCII 文字（中日韩等）直接写，不转成 `\uXXXX`；细节按需读 `${PARAX_ROOT}/docs/askuserquestion-cjk.md`。
- 发出前按清单自查。
- 提问失败 hook 与本节采用同一分流：可能已经展示的问题保持等待，不再重复工具调用或另发文字问题。hook 不能用通用的自动选择或文字回退指令覆盖这项例外。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 选择提问工具 | 有 MCP 版就优先用它，否则用工具列表里的原生版本；两者都没有才按工具缺席处理 | `genAskUserFormat` | `test/resolver-ask-user-format.test.ts` |
| 已按偏好自动作答 | 照选项继续 | 同上 | 同上 |
| 工具存在，调用报错或没有结果，且确认未展示问题 | 原样重试一次；得到答案就采用；没有答案且可能已展示就等；确认重试仍失败且未展示才按会话处理 | 同上 | 同上 |
| 问题可能已展示 | 保持等待，不重复调用、不另发文字问题 | 本节及提问失败 hook 遵守同一规则 | 已显示但结果丢失不能造成重复提问 |
| spawned、interactive 的失败处理 | 仅在确认没有待答问题时，spawned 在已有授权内选推荐项，interactive 用文字提问；SESSION_KIND 为空或缺失时按 interactive 处理 | 同上；实际提问失败 hook 不覆盖待答保护 | 生成规则和 hook 分别核对已展示问题的处理 |
| 文字版的回复对应和破坏性确认 | 按编号对应；破坏性的要明确确认 | 同上 | 同上 |
| 正常提问 | 按固定格式 | 同上 | 同上 |
| Completeness 打分 | 覆盖范围不同才打分，按 10、7、3 的含义；用途或方向不同写不打分说明句 | 同上 | 同上 |
| 用户明确选择 Completeness ≤ 7 且会长期影响架构或工作范围的选项 | 记一条决定，理由写清能做到哪一步和什么情况下补全；写入失败就报告实际错误，不说已保存；实现时在每个省掉的地方加 `parax-shortcut(<决定 id>)` 注释标记，没拿到 id 不加标记 | `parax-decision.ts write` 或 `supersede` 返回的决定 id；代码注释 | 同上 |
| 单向问题或破坏性操作确认 | 只有停止选项可以使用固定的 No cons 说明；单向题按提问登记表判定 | `genAskUserFormat` 生成格式说明，模型按此提问 | 核对生成文字中 No cons 说明的适用范围 |
| 超过 4 个选项 | 先展示全部；互斥备选每批至多四项，含调用方要求的结束选项；当前都不合适，再问剩余的；独立事项逐个问后确认整体 | 每次至多四项 | 生成说明与引用文档一致，全部第二层前言调用方保留该规则 |
| 拆开提问的事项超过 6 个 | 先用 `D<N>.0` 询问继续、缩小范围还是分批处理，再按选择处理后续提问 | 同上 | `test/resolver-ask-user-format.test.ts`：生成说明保留超过6项时先问的规则；正文、流程图和本表一致 |
| 逐项提问中选 Hold、选出的组合有依赖冲突，或确认整体时要改其中一项 | 拆开前先查选项之间的依赖并写进各项说明；Hold 立即停下提问链先讨论，用户说继续或点名下一项再接着问；依赖冲突单独问，`D<N>.final` 确认实际选择和用户明确接受的后果；改一项只用 `D<N>.revise-<k>` 重问这一项，再确认更新后的组合，不重跑整条链 | 同上 | `test/resolver-ask-user-format.test.ts`：Hold 写明停下提问链；事先查依赖和冲突重问；子编号、整体确认和单项修订编号 |
| 非 ASCII 文字 | 直接写 | 同上 | 同上 |
| 引用的两份说明文档 | 文件存在 | `docs/askuserquestion-split.md`、`docs/askuserquestion-cjk.md` | `test/gen-ask-user-format.test.ts`：引用的文档存在 |

## Dependencies

启动脚本打印的 `SESSION_KIND`、`BRANCH`；提问偏好钩子输出的自动作答标记（`hosts/claude/hooks/question-preference-hook.ts`）；提问失败钩子 `hosts/claude/hooks/auq-error-fallback-hook.ts` 及其已注册 wrapper，按本节区分待答问题和未展示的问题；`bin/parax-decision.ts write`、`supersede <id>`（本节使用 `scope=repo`、`source=user`，用返回的决定 id 标记省略处）；`bin/parax-question-preference.ts` 对拆分问题不允许不再询问；`docs/askuserquestion-split.md`、`docs/askuserquestion-cjk.md`。

## Tests

`test/resolver-ask-user-format.test.ts`、`test/gen-ask-user-format.test.ts`、`test/auq-format-checks.test.ts`；实际失败 hook 另由 `test/auq-fallback-hook.test.ts` 核对同样的等待保护和两种会话的失败处理，不把生成文字断言当作 hook 已遵守。

独立付费测试：`test/skill-e2e-dynamic-gen-ask-user-format.test.ts`。仅载入本生成器，捕获真实 AskUserQuestion 调用，分别核对覆盖差异和种类差异的提问格式；工具不可用时核对 interactive 的完整文字提问。文字版的问题解释及等待回复按语义覆盖检查器核对，不额外强制 ELI10 字面标签或某一种回复句式；固定格式仍做确定性断言。不运行整份 Skill，不把模型自述“会提问”当作已调用工具。运行须另行批准。
