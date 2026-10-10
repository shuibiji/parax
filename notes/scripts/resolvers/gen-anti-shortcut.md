# gen-anti-shortcut

`scripts/resolvers/gen-anti-shortcut.ts`

## Purpose

`{{ANTI_SHORTCUT}}`，由 implement、plan-case-review、plan-design-review、plan-eng-review、plan-review、review 使用：禁止走捷径。按 Skill 给三种写法。

## Flow

```text
plan-review ─▶ ## PARAX REVIEW REPORT 是交互评审的结果，不能代替交互评审：
               有任何不轻微的发现，必须经过提问才能下结论；只有每个方面都没有发现才能跳过提问
implement ─▶ 不为让测试变绿去删或削弱测试；提交前不跳过验证；没读过证明它的测试就不说场景已覆盖；
             没跑真实测试命令、没看到通过就不说做完
其他 Skill ─▶ 记录的结论是交互评审的结果：有发现必须先经过提问；
              同样禁止删或削弱测试、把检查改得再也触发不了、没做事就打勾
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| plan-review | 评审报告版 | `genAntiShortcut("plan-review")`（`:44`） | `test/gen-anti-shortcut.test.ts`：三种写法按 Skill 区分 |
| implement | 实现版 | `genAntiShortcut("implement")` | 同上 |
| 其他 | 通用版 | `genAntiShortcut(...)` | 同上 |

## Dependencies

无。

## Tests

`test/gen-anti-shortcut.test.ts`。
