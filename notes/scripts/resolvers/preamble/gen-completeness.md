# gen-completeness

`scripts/resolvers/preamble/gen-completeness.ts`

## Purpose

生成 “Completeness” 一节，只在二级前言里。

内容：有 AI 辅助，补齐测试、边界情况和错误处理的成本很低，所以目标是做完整的东西，建议完整覆盖（测试、边界情况、出错时的处理）；在用户已确认的任务范围内做完整。遇到与任务确实无关的工作，例如重写或跨季度的迁移，单独列出。任务本身该做的事，不要借口超出范围就省掉。最简单够用的方案和完整实现并不冲突：简单是去掉任务不需要的复杂度，完整是覆盖每一个确认过的行为、边界和失败路径，但不扩展到无关的工作。选项覆盖程度不同时写 `Completeness: X/10`（10 分表示覆盖全部边界情况，7 分只有正常路径，3 分是捷径）；选项的用途或方向不同、不能按覆盖程度比较时写固定的说明句 “Note: options differ in kind, not coverage — no completeness score.”；不编分数。

模型类别是 gpt-5.6-sol 时用限定范围的版本：用户明确给的目标、允许改的文件或系统、验收标准就是边界；在边界内覆盖相关测试、边界情况和失败路径；相关但不必要的重构、额外防护、清理和迁移是另外的范围，只报告、不实现；打分按边界内的覆盖算（10 是任务范围内全部相关边界情况），不编分数，也不为抬高分数扩大范围。

构建时简洁模式下不输出这一节（见[前言](../gen-preamble.md#purpose)）。

## Flow

```text
构建时简洁模式 ─▶ 不输出
否则按构建的模型类别选版本
 ├─ gpt-5.6-sol ─▶ 用户明确给的目标、允许改的范围和验收标准就是边界
 │    ─▶ 边界内覆盖相关测试、边界情况和失败路径；相关但不必要的重构、额外防护、清理和迁移只报告
 └─ 其他 ─▶ 确认的任务范围
      ─▶ 用最简单够用的方案覆盖行为、测试、边界和失败路径；无关重写或迁移单列，不顺手实现
比较选项
 ├─ 覆盖程度不同 ─▶ Completeness: X/10；10 分表示覆盖全部边界情况（Sol 版是覆盖任务范围内全部相关边界情况），7 是正常路径，3 是捷径
 └─ 用途或方向不同，不能按覆盖程度比较 ─▶ 写上面的不评分说明句，不打分
所有分支都不编分数；Sol 不为抬高分数扩大范围
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 选项覆盖程度不同 | 打 Completeness 分 | `genCompleteness`（`:11`） | `test/gen-completeness.test.ts`：分数含义 |
| 选项用途或方向不同，不能按覆盖程度比较 | 写固定说明句，不打分 | 同上 | `test/gen-completeness.test.ts`：不能按覆盖程度比较时的说明句 |
| 简单和完整 | 两者兼顾，不扩展到无关工作 | 同上 | `test/gen-completeness.test.ts`：简单够用和完整并存 |
| 模型类别是 gpt-5.6-sol | 用限定范围的版本，相关但不必要的工作只报告 | 同上，按构建的模型类别 | `test/gen-completeness.test.ts`：Sol 版本的边界和打分 |
| 构建时简洁模式 | 不输出这一节 | `genCompleteness` 在判断模型前返回空字符串 | `test/gen-completeness.test.ts`：简洁模式下指定 Sol 也返回空字符串；`test/preamble-assembly.test.ts`：简洁构建没有这一节 |

## Dependencies

无。

## Tests

`test/gen-completeness.test.ts`。
