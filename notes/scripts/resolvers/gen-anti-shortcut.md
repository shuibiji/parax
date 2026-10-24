# gen-anti-shortcut

`scripts/resolvers/gen-anti-shortcut.ts`

## Purpose

`{{ANTI_SHORTCUT}}`，由 implement、plan-case-review、plan-design-review、plan-eng-review、plan-review、review 使用：禁止走捷径。按 Skill 给三种写法：四个计划评审共用评审报告版，implement 用实现版，review 用代码评审版。

## Flow

```text
plan-review、plan-design-review、plan-eng-review、plan-case-review
  ─▶ ## PARAX REVIEW REPORT 是交互评审的结果，不能代替交互评审：
     有任何实质性问题，必须经过提问才能下结论；只有各项检查都没发现问题时，才可以跳过提问
implement ─▶ 不为让测试变绿去删或削弱测试；提交前不跳过验证；没读过能验证该场景的测试就不说场景已覆盖；
             没完成适用的真实验证就不说做完：正常 TDD 要有真实测试命令和通过结果，
             获准的非 TDD 工作按约定的检查如实报告，不说成测试全绿
review ─▶ 需要决定的发现（ASK）必须先经过提问才能下结论；机械修复（AUTO-FIX）直接改并验证；
          不能把发现直接写进记录代替处置；同样禁止删或削弱测试、把检查改得再也触发不了、没做事就打勾
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 四个计划评审（plan-review、plan-design-review、plan-eng-review、plan-case-review） | 评审报告版 | `genAntiShortcut(<Skill 名>)` | `test/gen-anti-shortcut.test.ts`：三种写法按 Skill 区分，四个计划评审得到同一段 |
| implement | 实现版：适用的真实验证完成才说做完 | `genAntiShortcut("implement")` | 同上 |
| review | 代码评审版：ASK 先问，AUTO-FIX 直接修并验证 | `genAntiShortcut("review")` | 同上 |

## Dependencies

无。

## Tests

`test/gen-anti-shortcut.test.ts`。
