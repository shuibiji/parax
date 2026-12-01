# gen-anti-shortcut

`scripts/resolvers/gen-anti-shortcut.ts`

## Purpose

`{{ANTI_SHORTCUT}}` 提醒调用方先处理发现、做好实际验证，再报告结果。plan-review、plan-design-review、plan-case-review 和 plan-eng-review 的模板都引用规划评审版，构建后写入各自的评审正文。implement 引用实现版，review 引用代码评审版。

## Flow

```text
plan-review、plan-design-review、plan-eng-review、plan-case-review
  ─▶ ## PARAX REVIEW REPORT 是交互评审的结果，不能代替交互评审：
     先真实处置发现；已有适用决定直接沿用，尚待决定的实质性发现按公共提问流程处理后再下结论；零发现无需提问
     提问的工具缺席、失败和等待沿公共流程处理，不把待答当同意
implement ─▶ 不为让测试变绿去删或削弱测试；提交前不跳过验证；没读过能验证该场景的测试就不说场景已覆盖；
             没完成适用的真实验证就不说做完：正常 TDD 报告实际命令及目标、受影响测试的结果，相关测试须通过才能说已验证。其他失败按已有分流报告，获准延期的失败仍记为失败；
             获准的非 TDD 工作按约定的检查如实报告，不说成测试全绿
review ─▶ Fix-First 判定本轮仍需新决定的 ASK 才走公共提问流程；机械修复（AUTO-FIX）在本轮授权内直接改并验证；只读或超出文件范围时保留原文件，报告尚未修复的发现；
          不能把发现直接写进记录代替处置；不得为了让测试通过而删除或削弱测试；也不得把检查改得再也触发不了，或在没做事时打勾
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 四个计划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review） | 评审报告版：复用已有适用决定，待决定的实质性发现走公共提问流程，零发现无需提问 | `genAntiShortcut(<Skill 名>)` | `test/gen-anti-shortcut.test.ts`：三种写法按 Skill 区分，四个计划评审得到同一段 |
| implement | 实现版：按目标和受影响测试的实际结果报告，其他失败及获准非 TDD 的检查分别说明 | `genAntiShortcut("implement")` | 同上 |
| review | 代码评审版：本轮仍待决定的 ASK 走公共提问流程，AUTO-FIX 在本轮授权内修复并验证；只读或越界时不动文件，报告发现 | `genAntiShortcut("review")` | 同上 |
| 公共提问工具缺席、失败或仍在等待 | 消费公共流程的有效结果及对应出口，不把待答当同意 | [Question Format](preamble/gen-ask-user-format.md#flow) | `test/gen-anti-shortcut.test.ts`：两种评审沿用公共提问流程 |

## Dependencies

提问调用按 [Question Format](preamble/gen-ask-user-format.md#flow)；规划评审报告按 [Plan File Review Report](gen-plan-file-review-report.md#purpose)；Review 的 ASK/AUTO-FIX 处置按 [Finding Disposition](../../review-doc.md#finding-disposition)；Implement 的验证证据按 [TDD Evidence](../../tdd-doc.md#evidence-and-ownership)。

## Tests

`test/gen-anti-shortcut.test.ts` 验证三种输出、已有决定复用、待决定事项与公共提问出口，以及 Implement 的真实验证要求。生成文字断言覆盖指令内容；模型交互由对应业务评测验证。
