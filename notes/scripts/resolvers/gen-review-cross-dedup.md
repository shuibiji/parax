# gen-review-cross-dedup

## Purpose

`scripts/resolvers/gen-review-cross-dedup.ts`：避免重复提示用户已经跳过且文件未变的发现。

无参数，返回 review 和 ship 的跨轮去重规则。读取严格账本，只使用 findings 数组里的 skipped。去重同时比较 fingerprint、准确文件、当前文件内容 hash 与跳过时 file_sha、父行 plan。已有内容 hash 用于比较用户真正看到的工作树，不是无目的校验。

## Flow

```text
严格读账本 → 失败 → 停止报告
            → 无历史／无 findings 数组 → 静默跳过
            → 取 skipped → 读取当前文件 hash → 无法读取／已变 → 保留发现
                           → 同 fingerprint＋同文件＋同 hash＋同 plan → 抑制
剩余发现 → 分级 → 用户跳过 → 当时保存 file_sha
               → 修好 → fixed／auto-fixed；已抑制的不重复记录
后置对抗评审再次发现同项 → 说明来历，不冒充新发现
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 账本读失败 | 不当作空历史 | 停止，保留真实错误 | 严格读取断言 |
| 无可用历史 | 不输出噪声 | 静默继续 | 空数组文字规则 |
| 重复候选 | 四个条件全满足才抑制 | 同指纹、文件、工作树内容、plan | 逐条件断言 |
| 文件变化或不可读 | 重新展示 | 不回退父记录 commit | fail-open 规则 |
| 写本轮记录 | 只记录实际用户处理 | skipped 保存 file_sha；fixed 和 auto-fixed 不驱动抑制 | 动作和写入规则 |
| 后置对抗复核 | 本步骤不提前过滤 | 标注历史跳过后再次提出 | 范围断言 |

## Dependencies

parax-review-log.ts read/write；git hash-object；清单合并采用同一 fingerprint 规则。

## Tests

test/gen-review-cross-dedup.test.ts 与现有跨轮去重测试；免费仅证明规则，不将字符串匹配当成模型执行。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `cross-review dedup requires all four identity and content conditions`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
