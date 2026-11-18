# gen-test-failure-triage

`scripts/resolvers/gen-test-failure-triage.ts`

## Purpose

`{{TEST_FAILURE_TRIAGE}}`，由 implement、review、ship 使用：测试失败时先判断失败是不是本分支的改动引起的，而不是直接停下。登记为待办这一步复用 TODO 规则（`gen-todos-policy.ts` 的 failure 模式）。

## Flow

```text
T1 对每个失败分类
   将基线探测输出的 BASE_BRANCH 作为变量传入。先找远端基线的共同祖先，失败再试本地基线
   按仓库根目录列出从共同祖先到当前工作树的变更（改名列出新旧路径），以及未被忽略的未跟踪文件
   找不到共同祖先或读取清单失败 ─▶ 打印 BASE_UNRESOLVED
   BASE_UNRESOLVED 表示文件列表未知，不是空：所有失败都当本分支的（T2），并说明无法归属
   本分支的：测试文件被改过，或输出指向改过的代码，或能追到分支差异里的改动
   多半是原有的：测试和被测代码都没改，且和任何分支改动无关
   拿不准 ─▶ 当本分支的（拿不准就先停下，以免带着没解决的测试失败继续发布）
T2 本分支的失败 ─▶ 停下，展示，不继续
T3 原有的失败 ─▶ 先逐条列出本组失败的文件:行号和简短错误说明；本轮同组已有明确选择就沿用，其余按公共提问格式每组问一次：
   A 现在查并修（推荐，Completeness 10/10）  B 记成 P0 待办，分支合并后修（Completeness 7/10）  C 跳过这组失败，继续当前流程（Completeness 3/10）
T4 执行选择
   A ─▶ 先找根因，最小修复；重跑测试确认通过。入口和本轮都允许提交时，仅将这项修复单独提交，说明为 “fix: pre-existing test failure in <test-file>”；否则将修复保留在工作树，继续原流程
   B ─▶ 按 TODO 规则的 failure 模式登记
   C ─▶ 继续，并输出 “Pre-existing test failure skipped: <test-name>”
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 找不到基线或读取清单失败 | 全部当本分支的 | `genTestFailureTriage`（`:18`） | `test/gen-test-failure-triage.test.ts`：基线未知时全部归本分支 |
| 本分支的失败 | 停下 | 同上 | `test/gen-test-failure-triage.test.ts`：本分支失败就停 |
| 拿不准 | 当本分支的 | 同上 | `test/gen-test-failure-triage.test.ts`：拿不准按本分支 |
| 原有的失败 | 列出各项位置和错误，沿用本轮同组已选的处置；尚未决定时给三个选项，各标 Completeness，推荐 A | 同上 | `test/gen-test-failure-triage.test.ts`：失败清单、三个选项和推荐 |
| 选修复 | 先重测，确认通过且获准才单独提交 | 同上 | `test/gen-test-failure-triage.test.ts`：先重测，仅在获准时单独提交 |
| 选登记待办 | 按 TODO 规则登记 | `genTodosPolicy("failure")` | `test/gen-test-failure-triage.test.ts`：嵌入 failure 模式的 TODO 规则 |
| 选跳过 | 继续并输出说明 | 同上 | `test/gen-test-failure-triage.test.ts`：跳过时的说明 |

## Dependencies

[TODO 规则的 failure 模式](gen-todos-policy.md#flow)负责登记；[基线探测](gen-base-branch-detect.md#flow)输出 `BASE_BRANCH`。

## Tests

`test/gen-test-failure-triage.test.ts`；另见 `test/test-failure-triage.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。核对模型对测试变更、源码变更、确定无关、归属不明和基线未知的实际分类。测试只使用本生成器生成的内容和隔离的测试场景，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
