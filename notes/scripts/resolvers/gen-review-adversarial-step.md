# gen-review-adversarial-step

## Purpose

`scripts/resolvers/gen-review-adversarial-step.ts`：生成有效代码差异的对抗复核流程。

无参数。有效差异包含分支提交、已暂存、未暂存和未跟踪文件。已跟踪差异只统计每个 diff hunk 内的新增和删除行，排除文件头，不漏掉以 ++ 或 -- 开头的真实内容；未跟踪文件另计全文行数。不可读差异不等于零差异。先 Claude 盲审，后可用 Codex 带上下文；结构化 Codex 是同一来源的附加遍，不是第三票。

## Flow

```text
探测差异 → hunk 内新增/删除行＋未跟踪全文行数；文件头不计，++/-- 内容照计
         → 无差异 → 不派发不记账
         → 无法解析 → 全遍数防御；真实有差异 → 前两遍，>=200 或用户要求加第三遍
写共同基础与盲审输入 → Claude 返回 → Codex 开关／probe → 可用才写上下文并执行
所有尝试结束 → 按来源而非遍数综合 → 实质分歧交用户
结构化状态 → 失败 informational；ok 有 P1 fail；ok 无 P1 pass
有可用结果 → 真实审计行；全失败 → 展示 unavailable、不落成功行
保留证据后清提示；清理失败只报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 已跟踪文本行数 | hunk 内按实际新增和删除计数，不把 ++/-- 代码当文件头 | 原生成 Bash 的 awk 计数 | 隔离 Git 中 50/200 行反例，执行生成 Bash 并对照 numstat |
| 无差异 | 用户强制也不派发 | baseState no-diff | 规则和现有脚本测试 |
| 工作树或分支差异 | 实际规模计数 | 未跟踪计入；200 行阈值 | 生成 Bash 与门槛 |
| 无法解析 | 不能返回无问题 | 全遍数和 review-integrity | 失败规则 |
| Codex 关闭或失败 | 保留可用 Claude | 开关同时影响第二三遍 | 降级分支 |
| 结构化结果 | 状态和 has_p1 联合判断 | gate informational/fail/pass | 字段规则 |
| 综合与记录 | 同一 Codex 两遍不互相确认 | 零声不落盘；单声共识零 | 来源规则 |

## Dependencies

Git 差异与未跟踪清单；parax-config.ts、parax-codex.ts、parax-review-log.ts。

## Tests

test/gen-review-adversarial-step.test.ts 与现有 diff-scale 执行测试；免费不派发代理。
