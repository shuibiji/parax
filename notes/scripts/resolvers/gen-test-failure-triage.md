# gen-test-failure-triage

`scripts/resolvers/gen-test-failure-triage.ts`

## Purpose

implement、review 和 ship 通过 `{{TEST_FAILURE_TRIAGE}}` 引入同一套规则：先根据测试输出和分支改动判断失败归属，再按归属处理。

## Flow

```text
T1 沿用测试输出和对同一基线、当前工作树仍有效的变更证据。已符合下述任一本分支判据的失败标为 T2，不为这些失败补查路径
   还有失败待判时，本批共用一份变更清单。已有完整清单就直接用，包括成功读取的空清单
   只补缺少的部分：跟踪路径可从完整补丁取得，否则按需查从共同祖先到当前工作树的差异；未跟踪路径只在缺少时查。路径从仓库根目录算起，改名保留新旧路径，未跟踪文件排除已忽略项，中文文件名直接显示
   比较跟踪路径需要基点时，在执行 diff 的 shell 里使用已有基点；已知基点为空就按清单未知处理，不再查一次。尚未查过才将已知 BASE_BRANCH 传入当前 shell，先求 HEAD 与 refs/remotes/origin/$BASE_BRANCH 的共同祖先，失败再试 refs/heads/$BASE_BRANCH
   找不到共同祖先或必要的清单读取失败 ─▶ 保留 Git 的实际诊断，弃用失败读取的部分输出；完整查询打印 BASE_UNRESOLVED。已有同一目标的失败结果时不重读
   BASE_UNRESOLVED 表示清单未知。已有证据指向本分支的失败保留原判断；其余失败按 T2 停止，说明缺少哪些变更路径信息
   本分支的：测试文件被改过，或输出指向改过的代码，或能追到分支差异里的改动
   多半是原有的：测试和被测代码都没改，且和任何分支改动无关
   归属未知 ─▶ 转 T2，保留未知原因
T2 停止依赖本次验证通过的步骤，按入口要求报告实际失败。按 T1 判为本分支的，指出判断所依据的具体改动；若已定位根因，再指出需要修复的位置。归属未知的，说明原因
T3 原有的失败 ─▶ 现有证据指向同一个既有问题的失败归为一组，互不相关的问题分开处理。逐条列出本组失败的文件:行号和简短错误说明；本轮同组已有明确选择就沿用，其余按公共提问格式每组问一次：
   A 现在查并修（推荐，Completeness 10/10）  B 记成 P0 待办，分支合并后修（Completeness 7/10）  C 跳过这组失败，继续当前流程（Completeness 3/10）
T4 执行选择
   A ─▶ 先找根因，最小修复；重跑相关测试，确认本组的测试通过后再继续。其他组保留实际结果，按各自的决定处理。入口和本轮都允许提交时，仅将这项修复单独提交，说明为 “fix: pre-existing test failure in <test-file>”；否则将修复保留在工作树
   B ─▶ 将本组失败交给内嵌的 TODO 规则（failure 模式）处理
   C ─▶ 继续，并输出 “Pre-existing test failure skipped: <test-name>”
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 当前目标已有变更证据 | 先标出已符合本分支判据的失败；其余失败共用清单，只补缺项，成功读取的空清单也有效 | T1 | 取证规则，以及隔离 Git 的空清单、改名和中文路径 |
| 找不到基线或读取清单失败 | 保留实际错误，不重试同一失败读取；按 T2 停止，已判明的指出改动，仍待判的说明原因 | T1、T2 | 隔离 Git 分别触发基线查询失败、未跟踪路径读取失败；保留末次基线查询或路径读取给出的诊断，只输出 BASE_UNRESOLVED 标记，不输出部分路径 |
| 本分支的失败 | 停止依赖本次验证通过的步骤，按入口要求报告失败和判定归属所依据的改动；已定位根因时，指出修复位置 | T2 | `test/gen-test-failure-triage.test.ts`：停止、归属依据和已知的修复位置 |
| 归属未知 | 停止依赖本次验证通过的步骤，按入口要求报告失败并说明未知原因 | T2 | 同上：归属不明时的停止规则 |
| 原有的失败 | 同一既有问题归一组、独立问题分开；列出位置和错误，沿用本轮同组决定。仍未决定时给三个选项，各标 Completeness，推荐 A | T3 | 同上：分组条件、三个选项和推荐 |
| 选修复 | 重测确认本组通过，保留其他组的实际结果和决定；仅在获准时单独提交 | T4 | `test/gen-test-failure-triage.test.ts`：按组验证，先验证后提交 |
| 选登记待办 | 将选定的失败组交给共享的待办登记规则处理 | T4、`genTodosPolicy("failure")` | `test/gen-test-failure-triage.test.ts`：按组委托，完整嵌入共享规则 |
| 选跳过 | 继续并输出说明 | T4 | `test/gen-test-failure-triage.test.ts`：跳过时的说明 |

## Dependencies

[TODO 规则的 failure 模式](gen-todos-policy.md#flow)负责登记；[基线探测](gen-base-branch-detect.md#flow)输出 `BASE_BRANCH`；T3 按[提问格式](preamble/gen-ask-user-format.md#flow)向用户列出选项。

Claude 产物为 `skills/implement/SKILL.md`、`skills/review/SKILL.md` 和 `skills/ship/sections/tests.md`。Codex 构建会改写宿主路径，并将完整分流规则嵌入输出目录下 `.agents/skills/` 中 `parax-implement`、`parax-review`、`parax-ship` 各自的 `SKILL.md`。AGY 也内联完整规则，按插件路径改写，长正文按入口链接顺序读取。

## Tests

- `test/gen-test-failure-triage.test.ts` 验证取证条件、T2 停步和三种选择；在临时 Git 仓库实跑生成的命令，区分远端优先、本地回退和读取失败。
- `test/test-failure-triage.test.ts` 验证四步顺序、分类依据、未知清单和延期后的失败状态，并逐份核对 Claude 和 Codex 的完整分流段。
- `test/touchfiles.test.ts` 验证生成器变更会选中待办付费套件。

付费测试须另行批准：`test/skill-e2e-dynamic-generators.test.ts` 只给模型分流规则和五组证据，分别核对本分支、原有、未知和停在 T2 的用例编号。`test/skill-e2e-todos.test.ts` 使用 Implement 夹具的两个真实失败，先为一组选 Add，再为另一组选 Skip；回答 Add 前检查待办文件尚未创建，结束后回读唯一开放的 P0 记录、各字段、错误、分支、命令和用例名，并检查已完成列表为空。
