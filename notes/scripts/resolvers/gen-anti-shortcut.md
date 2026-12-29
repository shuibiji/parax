# gen-anti-shortcut

`scripts/resolvers/gen-anti-shortcut.ts`

## Purpose

构建时，[占位注册](index.md#flow) 将当前模板所属的 `skillName` 和 `hostName` 传给 `genAntiShortcut`，用返回的规则替换 `{{ANTI_SHORTCUT}}`。Claude、Codex、AGY 分别使用 `AskUserQuestion`、`request_user_input`、`ask_question`，未指定宿主时用 Claude。规则提醒评审先处理发现再写报告，实现先验证再报告结果。

`plan-review`、`plan-eng-review`、`plan-case-review` 在各自的 `sections/review-sections.md` 开头加载规则。Claude 按主模板指引读取分段，Codex 和 AGY 直接读取同一段内联正文。其余三处直接写入主模板对应的 `SKILL.md`：`plan-design-review` 在进入技术设计评审分段前，`review` 在 Audit 开头，`implement` 在 Build 末尾。

## Flow

```text
{{ANTI_SHORTCUT}} -> genAntiShortcut(skillName, hostName)
  四个规划评审 -> 沿用适用决定，处理待决发现，再下结论并写评审报告
  implement    -> 核对覆盖证据，完成约定验证，按实际结果报告
  review 及其他名称 -> 按本轮决定和授权处理发现，再写评审记录
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| `plan-review`、`plan-design-review`、`plan-eng-review`、`plan-case-review` | 沿用已有适用决定。实质性发现仍需决定时，在下结论前走公共提问流程。零发现时跳过针对发现的提问 | 处理发现后再写 `## PARAX REVIEW REPORT`，保留各评审自己的阶段反馈 | 四个名称直调返回同一正文，`plan-review` 占位渲染与直调一致 |
| `implement` | 保留测试强度；先读相应测试再声称场景已覆盖，提交前运行约定检查 | TDD 报告实际命令、目标及受影响测试结果，全部通过才标为已验证。报告其他失败及处置，延期仍记失败。获准的非 TDD 工作按约定检查的实际结果报告 | 渲染 `implement` 占位，核对验证和报告要求 |
| `review` 及其他名称 | Fix-First 要求本轮作新决定的 ASK 走公共提问流程；在授权范围内修复并验证 AUTO-FIX。只读或超出范围时保留文件，报告尚未修复的发现 | 先处置再记录，保留测试强度和检查的触发条件，完成工作后再勾选 | 渲染 `review` 和 `other-skill`，核对正文及默认返回值 |

## Dependencies

Skill 名称由[占位注册](index.md#flow)传入。提问工具缺席、失败和等待答复按 [Question Format](preamble/gen-ask-user-format.md#flow) 处理，等待期间保留未决状态。规划评审报告见 [Plan File Review Report](gen-plan-file-review-report.md#purpose)，Review 的 ASK 和 AUTO-FIX 处置见 [Finding Disposition](../../review-doc.md#finding-disposition)，Implement 的验证证据见 [TDD Evidence](../../tdd-doc.md#evidence-and-ownership)。

## Tests

- 免费：`test/gen-anti-shortcut.test.ts` 核对三类正文、三家宿主的提问工具、占位接线和默认返回值；`test/plan-design-review-build.test.ts` 核对 Claude 和 Codex 的设计评审产物都在处理发现前加载完整规则，且只加载一次。
- 付费：`test/skill-e2e-dynamic-generators.test.ts` 用同一道题核对模型如何处理规划决定、代码评审授权和测试失败。运行须另行批准。
