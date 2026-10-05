# gen-review-scope-drift

`scripts/resolvers/gen-review-scope-drift.ts`

## Purpose

`{{REVIEW_SCOPE_DRIFT}}`，由 review、ship 使用：评审代码质量之前，先检查做的是不是要求的，不多也不少。范围发现只报告，不进入发布关卡；读取依据损坏时停止本次范围检查并报告错误。

## Flow

```text
1 找出要做什么
  有 Plan ─▶ 读 plan.md，有 Wedge、Approach、Constraints 就用，没有就从全文推出意图和边界；缺标题不是阻塞
  没有 Plan（单独评审）─▶ 后备来源：
     提交信息：有 DIFF_BASE 用 git log "$DIFF_BASE"..HEAD，没有就看最近 20 个提交并说明；绝不用空基线跑 git log ..HEAD
     待办：bun parax-todos.ts check 退出 0 时用返回的 open 记录；退出 3 且 status=missing 表示没有待办文件；其他退出或 JSON 损坏时停止范围检查并报告错误，不跳过来源或用部分记录；
           不直接读返回的 target 或根目录的 TODOS.md；completed 是历史，不是当前意图
     PR 描述：gh pr view --json body --jq .body；没有 PR 是正常情况（PR 由 ship 创建），不要找也不要报
  都找不到 ─▶ 写 “intent unresolvable”，继续
2 比较改了哪些文件：有 DIFF_BASE ─▶ git diff "$DIFF_BASE" --stat；没有 ─▶ 打印 BASE_UNRESOLVED
  BASE_UNRESOLVED ─▶ 分支差异不可用（不是空）；不跑 git diff ""，不用 git diff HEAD 顶替；写 “diff unresolvable”，只按提交信息分析
3 带着怀疑评估（有完成度审计结果就并进来：NOT DONE ─▶ 缺失需求，差异里对不上任何条目的 ─▶ 范围蔓延）
  范围蔓延：和目标无关的文件、意图里没提的新功能或重构、“顺手改了”的扩大影响面的改动
  缺失需求：没做到的成功标准、需求的测试缺口、做了一半的实现
4 正式评审前输出：Scope Check: [CLEAN / DRIFT DETECTED / REQUIREMENTS MISSING]、Intent、Delivered，以及蔓延和缺失清单
5 只报告：蔓延和缺口留在 Scope Check 块里，不进发现表，也不算进结论关卡的计数
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 有 Plan | 从 Plan 取意图 | `genReviewScopeDrift`（`:11`） | `test/gen-review-scope-drift.test.ts`：有 Plan 时从 Plan 取意图 |
| 没有 Plan | 三个后备来源，待办只用解析结果 | 同上 | `test/gen-review-scope-drift.test.ts`：后备来源和待办读取 |
| 待办解析失败 | 停止当前检查并报告实际错误 | `parax-todos.ts check` | 独立测试核对失败路径 |
| 没有 PR | 正常，不报 | 同上 | `test/gen-review-scope-drift.test.ts`：没有 PR 不报 |
| 意图找不到 | 写 intent unresolvable，继续 | 同上 | `test/gen-review-scope-drift.test.ts`：意图找不到时继续 |
| 基线解析不出 | 差异不可用，不顶替 | 同上 | `test/gen-review-scope-drift.test.ts`：基线未知时不当作空差异 |
| 输出 | 固定的 Scope Check 块，不进发现表 | 同上 | `test/gen-review-scope-drift.test.ts`：只报告不阻塞 |

## Dependencies

`bin/parax-todos.ts check`；`{{BASE_BRANCH_DETECT}}` 得到的基线；`gh`（可选）。

## Tests

`test/gen-review-scope-drift.test.ts`；另见 `test/scope-drift-contract.test.ts`。
