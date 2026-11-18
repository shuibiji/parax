# gen-anti-shortcut

`scripts/resolvers/gen-anti-shortcut.ts`

## Purpose

`{{ANTI_SHORTCUT}}`，由 implement、plan-case-review、plan-design-review、plan-eng-review、plan-review、review 使用：禁止走捷径。按 Skill 给三种写法：四个计划评审共用评审报告版，implement 用实现版，review 用代码评审版。

## Flow

```text
plan-review、plan-design-review、plan-eng-review、plan-case-review
  ─▶ ## PARAX REVIEW REPORT 是交互评审的结果，不能代替交互评审：
     先真实处置发现；已有适用决定直接沿用，尚待决定的实质性发现按公共提问流程处理后再下结论；零发现无需提问
     提问的工具缺席、失败和等待沿公共流程处理，不把待答当同意
implement ─▶ 不为让测试变绿去删或削弱测试；提交前不跳过验证；没读过能验证该场景的测试就不说场景已覆盖；
             没完成适用的真实验证就不说做完：正常 TDD 要有真实测试命令和通过结果，
             获准的非 TDD 工作按约定的检查如实报告，不说成测试全绿
review ─▶ 需要决定的发现（ASK）按公共提问流程处理后再下结论；机械修复（AUTO-FIX）直接改并验证；
          不能把发现直接写进记录代替处置；同样禁止删或削弱测试、把检查改得再也触发不了、没做事就打勾
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 四个计划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review） | 评审报告版：复用已有适用决定，待决定的实质性发现走公共提问流程，零发现无需提问 | `genAntiShortcut(<Skill 名>)` | `test/gen-anti-shortcut.test.ts`：三种写法按 Skill 区分，四个计划评审得到同一段 |
| implement | 实现版：适用的真实验证完成才说做完 | `genAntiShortcut("implement")` | 同上 |
| review | 代码评审版：ASK 走公共提问流程，AUTO-FIX 直接修并验证 | `genAntiShortcut("review")` | 同上 |
| 公共提问工具缺席、失败或仍在等待 | 消费公共流程的有效结果及对应出口，不把待答当同意 | [Question Format](preamble/gen-ask-user-format.md#flow) | `test/gen-anti-shortcut.test.ts`：两种评审沿用公共提问流程 |

## Dependencies

提问调用按 [Question Format](preamble/gen-ask-user-format.md#flow)；规划评审报告按 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；Review 的 ASK/AUTO-FIX 处置按 [Finding Disposition](../../review-doc.md#finding-disposition)；Implement 的验证证据按 [TDD Evidence](../../tdd-doc.md#evidence-and-ownership)。

## Tests

`test/gen-anti-shortcut.test.ts` 验证三种输出、已有决定复用、待决定事项与公共提问出口，以及 Implement 的真实验证要求。生成文字断言覆盖指令内容；模型交互由对应业务评测验证。
