# gen-prior-learnings

`scripts/resolvers/gen-prior-learnings.ts`

## Purpose

`{{PRIOR_LEARNINGS}}` 为 Claude、Codex 和 AGY 生成相同的本项目经验检索说明。12 个入口在主模板引用：autoplan、case-review、design-html、design-review、design-shotgun、implement、learn、plan、plan-design-review、plan-review、qa、review。另有 5 个入口在分段引用：design-consultation 的 `intake-and-system`、plan-case-review 和 plan-eng-review 的 `review-sections`、qa-only 的 `intake`、ship 的 `plan-completion`。Ship 在该处保留发布相关的搜索词 `release ship version changelog merge pr`。

## Flow

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10
 ├─ 读取失败 → 报告原错，丢弃本次失败的输出，保留此前取得的有效结果，继续当前工作
 ├─ 没有记录或没有匹配 → 继续当前工作
 └─ 有结果 → 按当前任务筛选；无关的略过，相关的对照仓库证据核实
      ├─ 未核实，或只读到了记录 → 不报告应用
      └─ 核实后实际改变了本次产物、代码、用例或评审发现 → 报告具体效果和位置
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 查询本项目 | 三种宿主都按有效置信度取前 10 条；需要限定主题时加 `--query "关键词"` | `parax-learning.ts search --limit 10` | 在两个项目都有记录时，只返回当前项目的结果 |
| 无记录或无匹配 | 正常继续 | 查询返回空数组 | 不报告已应用 |
| 读取失败 | 报告原错，只丢弃这次失败的输出，保留已有有效结果，继续独立工作 | 查询非零退出 | 读取错误按失败报告 |
| 有匹配 | 记录只作参考；对照仓库证据核实并实际影响本次工作时，才报告应用 | `Prior learning applied: [key] (confidence N/10, from [date]) — [concrete effect and file/section]` | N 取 `_effectiveConfidence`；日期取 `ts` 的日期部分，没有时间戳时省略日期 |

## Search Interface

`bin/parax-learning.ts search` 按当前项目的 `project_id` 查询 `parax.db:parax_learnings`。`--query`、`--type`、`--limit`、可见记录的归并和排序见[项目经验记录](../../learn-doc.md#append-visibility-and-confidence)。本节在入口需要参考本项目经验时查询前 10 条。

## Tests

`test/gen-prior-learnings.test.ts`；`test/learning-search.test.ts`；`test/learning-cli-contract.test.ts`；`test/learning-application-contract.test.ts`；使用入口见 `test/learnings-wiring.test.ts`；关联付费测试见 `test/skill-e2e-dynamic-generators.test.ts`、`test/skill-e2e-learning-consumption.test.ts`、`test/skill-e2e-plan-common-mechanisms.test.ts`。
