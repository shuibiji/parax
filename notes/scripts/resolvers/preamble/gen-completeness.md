# gen-completeness

`scripts/resolvers/preamble/gen-completeness.ts`

## Purpose

生成 “Completeness” 一节，只在二级前言里。

有 AI 辅助，补齐边界情况和测试的成本很低。默认版要求用最简单够用的方案覆盖已确认的行为、边界情况和错误路径，并逐项测试。两版都写明 `Skip checks and fallbacks for imagined failures.`，不为假想故障加检查或兜底；范围外的工作只报告，不实现。

`gpt-5.6-sol` 版按用户明确给出的目标、允许改动的文件或系统及验收标准划定范围，在范围内覆盖相关测试、边界情况和错误路径。相关但用不上的重构、额外防护、清理和迁移也属于范围外的工作。

选项覆盖程度不同时写 `Completeness: X/10`：10 分表示覆盖全部边界情况（Sol 版按范围内全部相关边界情况算），7 分表示只覆盖正常路径，3 分表示走捷径。选项的用途或方向不同时，写固定说明句 “Note: options differ in kind, not coverage — no completeness score.”。两版都不编分数；Sol 版也不为抬高分数扩大范围。

## Flow

```text
按构建的模型类别选版本
 ├─ gpt-5.6-sol ─▶ 用户明确给的目标、允许改的范围和验收标准就是边界
 │    ─▶ 覆盖范围内的测试、边界情况和错误路径
 └─ 其他 ─▶ 用最简单够用的方案覆盖已确认的行为、边界情况和错误路径，并逐项测试
两版都不为假想故障加检查或兜底；范围外的工作只报告，不实现
比较选项
 ├─ 覆盖程度不同 ─▶ Completeness: X/10；10 分表示覆盖全部边界情况（Sol 版是覆盖任务范围内全部相关边界情况），7 是正常路径，3 是捷径
 └─ 用途或方向不同 ─▶ 写上面的不评分说明句，不打分
所有分支都不编分数；Sol 不为抬高分数扩大范围
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 选项覆盖程度不同 | 打 Completeness 分 | `genCompleteness`（`:11`） | `test/gen-completeness.test.ts`：分数含义 |
| 选项用途或方向不同 | 写固定说明句，不打分 | 同上 | `test/gen-completeness.test.ts`：不评分说明句 |
| 两个版本 | 不为假想故障加检查或兜底；范围外的工作只报告，不实现 | 同上 | `test/gen-completeness.test.ts`：两版的范围和假想故障要求 |
| 默认版 | 用最简单够用的方案覆盖已确认的行为、边界情况和错误路径，并逐项测试 | 同上 | `test/gen-completeness.test.ts`：默认版的完整度要求 |
| 模型类别是 gpt-5.6-sol | 按目标、允许改动的范围和验收标准划界；按范围内的覆盖程度打分，不为抬分扩大范围 | 同上，按构建的模型类别 | `test/gen-completeness.test.ts`：Sol 版本的边界和打分 |

## Dependencies

无。

## Tests

`test/gen-completeness.test.ts`。
