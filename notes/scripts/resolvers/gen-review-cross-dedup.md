# gen-review-cross-dedup

## Purpose

`scripts/resolvers/gen-review-cross-dedup.ts`：避免重复提示用户已经跳过且文件未变的发现。

无参数，返回 review 和 ship 的跨轮去重规则。比较对象是本轮进入 Fix-First 分类前的核心检查发现和已合并的清单发现（含已并入的漏项复查结果）。用评审记录读取命令读取并校验历史记录，只取当前分支记录里 findings 数组中的 skipped。四个条件都相同才本轮不再提示：发现标识（规则见 [Parallel Checklists](gen-review-parallel-checklists.md) 的 Findings Protocol）、同一个文件（按路径比较）、当前文件内容的哈希与跳过时保存的 file_sha、包含这条发现的评审记录中的 plan。跳过时保存文件内容的哈希，下一轮与当前文件内容的哈希比较，用来判断用户跳过后文件有没有变。有发现被去掉时说明去掉了几条，再按实际剩下的普通发现输出分级汇总，简化建议仍单列。

## Flow

```text
用评审记录读取命令读取并校验历史记录 → 失败 → 停止后续步骤，并报告账本读取错误
            → 无历史／无 findings 数组 → 静默跳过
            → 只取当前分支记录里的 skipped → 读取当前文件 hash → 无法读取／已变 → 保留发现
                           → 同标识＋同文件＋同哈希＋同 plan → 本轮不再提示
说明去掉了几条 → 剩余发现分级汇总 → 用户跳过 → 当时保存 file_sha
               → 修好 → fixed／auto-fixed；已抑制的不重复记录
后置对抗评审再次发现同项 → 说明来历，不冒充新发现
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 账本读失败 | 不当作空历史 | 停止，保留真实错误 | 严格读取断言 |
| 无可用历史 | 不输出噪声 | 静默继续 | 空数组文字规则 |
| 重复候选 | 历史只取当前分支的记录，四个条件全满足才本轮不再提示 | 同标识、文件、工作树内容、plan；比较对象含核心检查和已合并清单发现 | 逐条件断言 |
| 去掉之后的输出 | 说明去掉的条数，按剩余普通发现分级汇总 | 简化建议单列 | 数量与实际保留条目一致 |
| 文件变化或不可读 | 重新展示 | 不改用所属评审记录的 `commit` 判断文件是否变化 | 无法确认文件未变时仍展示发现 |
| 写本轮记录 | 只记录已经实际完成的处置 | skipped 保存 file_sha；fixed 和 auto-fixed 不驱动抑制 | 动作和写入规则 |
| 后置对抗复核 | 本步骤不提前过滤 | 标注历史跳过后再次提出 | 范围断言 |

## Dependencies

parax-review-log.ts read/write；git hash-object；[Parallel Checklists](gen-review-parallel-checklists.md) 的发现标识规则。

## Tests

test/gen-review-cross-dedup.test.ts 与现有跨轮去重测试；不调用付费模型的测试只检查生成的规则文本，不把字符串匹配当成模型执行。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `cross-review dedup requires all four identity and content conditions`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
