# gen-review-parallel-checklists

## Purpose

`scripts/resolvers/gen-review-parallel-checklists.ts`：生成八类清单选择、派发、合并和命中统计规则。

genChecklistSelection 输出同一张编写/评审选择表；genReviewParallelChecklists 仅支持 review/ship，注入各自步骤引用和 Claude/Codex 派发方式。编写阶段从不按命中率或小差异跳过适用清单。已跟踪差异只统计每个 diff hunk 内的新增和删除行，排除文件头，不漏掉以 ++ 或 -- 开头的真实内容；未跟踪文件另计全文行数。

## Flow

```text
消费者校验 → 非 review/ship → 拒绝
选择 → 检测技术栈、框架、范围和有效差异
      → hunk 内新增/删除行＋未跟踪全文行数；文件头不计，++/-- 内容照计
      → no-diff → 不派发、不记 checklists
      → unresolvable → 8 项全部加载并防御执行
      → <50 → 内联；强制项顺序执行
      → >=50 → 三项必选＋五项范围选择 → 条件项历史门控 → 最后强制包含
父级和审查方完整读准确路径 → 宿主并行派发 → 等终态 → 合并与置信度
合并 → 仅本轮清单计算质量分 → >200／critical／不可解析时 gap sweep → Fix-First
账本 → 实际成功派发计数；失败记 error、不当零发现；不适用 gap 不记
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 已跟踪文本行数 | hunk 内按实际新增和删除计数，不把 ++/-- 代码当文件头 | 原生成 Bash 的 awk 计数 | 隔离 Git 中 50/200 行反例，执行生成 Bash 并对照 numstat |
| 八类范围 | Testing/Maintainability/Engineering 常开，其他按范围 | 统一表驱动两种选择说明 | 表和实际清单文件 |
| 小差异与无差异 | <50 内联，no-diff 不可强制 | 有强制才出现 checklists 对象 | 边界断言 |
| 无法解析 | 不以 fake zero 跳过 | 全部加载并输出 integrity 发现 | 失败文字与脚本测试 |
| 历史门控 | 0 发现且>=10次才候选 | 仅条件项；security/data-migration 永不门控 | 条件规则 |
| 宿主 | Claude 多个前台 Agent；Codex spawn 后循环 wait 终态 | 父级和匹配审查方都完整读文件 | 两宿主输出 |
| 合并和分数 | 同指纹最高置信度再加一，封顶10 | 仅清单轮次算 10-(2*critical+0.5*info) | 规则断言 |
| gap sweep | >200 或 critical 或不可解析 | 有结果才合并；失败不记成功零发现 | 门槛和统计 |
| 命中统计 | 全项目所有分支，原账本持有 | error/scope/gated/small-diff 不算真实派发 | 统计字段 |

## Dependencies

八份 references 清单与 gap-sweep；parax-diff-scope.ts、parax-checklist-stats.ts、parax-learning.ts；既有宿主代理接口。

## Tests

test/gen-review-parallel-checklists.test.ts 与现有清单差异执行测试；不为免费测试派发真实代理。
