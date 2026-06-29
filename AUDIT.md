# SF Skills 全量业务审计报告

> 生成日期: 2026-06-30 | 审计范围: 15 skill × gstack 对标 | 每项经 codex/Claude 双声对抗

## 一、审计覆盖

| # | Skill | gstack 对应 | 类型 |
|---|-------|-----------|------|
| 1 | plan | office-hours(部分) | SF 独有(plan 创建) |
| 2 | autoplan | autoplan | 忠实端口 |
| 3 | plan-review | plan-ceo-review | 架构分叉 |
| 4 | arch-review | plan-eng-review | 忠实端口 |
| 5 | case | spec | 完全不同概念 |
| 6 | implement | ship(Steps 3-6) | 部分端口 |
| 7 | review | review | 忠实端口 |
| 8 | learn | learn | 忠实端口 |
| 9 | careful | careful | 忠实端口(SF 更全) |
| 10 | freeze | freeze | 忠实端口 |
| 11 | unfreeze | unfreeze | 忠实端口 |
| 12 | codegraph | 无 | SF 独有 |
| 13 | bdd | 无 | SF 独有 |
| 14 | coding-standards | 无 | SF 独有 |
| 15 | tdd | 无 | SF 独有 |

## 二、核心发现:每个 skill 自闭环状态

### 管线技能(需要前置)

| Skill | 前置条件 | 产出 | 自闭环? |
|-------|---------|------|---------|
| plan | git repo + bun | plan.md | ✅ 第一环节 |
| autoplan | plan.md(来自/plan) | REVIEW REPORT + reviews.jsonl + tasks-*.jsonl | ⚠️ 需要 plan |
| case | plan.md(经autoplan充实) | {branch}-case.md | ⚠️ 需要 plan+autoplan |
| implement | plan.md + arch-review(clean) + case.md(可选) | commits | ⚠️ 需要 plan+review |
| review | plan.md + git diff + case.md | review-ts.md + jsonl | ⚠️ 需要 plan+代码 |

### 辅助技能(独立)

| Skill | 前置条件 | 自闭环? |
|-------|---------|---------|
| learn | learnings.jsonl | ✅ |
| careful | parax-hooks.ts | ✅ |
| freeze | 用户提供路径 | ✅ |
| unfreeze | freeze-dir.txt | ✅ |
| codegraph | MCP server | ✅ |
| bdd | 无 | ✅ |
| coding-standards | references/文件 | ✅ |
| tdd | 项目构建配置 | ✅ |

## 三、差异分类汇总

### 完全对齐(MATCH)

- autoplan: 6 条决策原则完全相同
- review: 步骤结构、specialist 派发、裁决门、闭环概念全部对齐
- learn: 衰减公式、prune 逻辑(文件存在性+矛盾)、错误回退完全一致
- freeze/unfreeze: 状态文件读/写/清架构一致
- careful: 破坏性模式覆盖(SF 更全)
- hasInjection: 两边 13 模式一致
- searchLearnings: type filter+衰减排序一致

### SF 基于 gstack 做了增量

- review: 证据门("每个发现必须引用 file:line")、裁决门(8 项自检清单)、前置信度校验门
- arch-review: 证据规则、置信度校准、裁决门(详细的 PASS/FAIL/CONDITIONAL)、机器台账(JSON 校验+陈旧检测)
- learn: 文档化的 _effectiveConfidence、明确的"永不自删"声明
- 管线闭环: 统一的 PRIOR_LEARNINGS→work→CAPTURE_LEARNINGS 双层学习

### SF 缺失(gstack 有,SF 没抄)

- autoplan: 恢复点(plan 前完整备份)、codex 文件系统边界指令、串行执行声明、阶段间检查清单、设计/DX 评审
- review: 无覆盖率测量、进度检测纯 LLM 判断无机械校验
- implement: 无 VERSION/CHANGELOG/PR/push(刻意拆到用户手动)
- learn: 缺 trusted 字段和跨项目信任门
- arch-review: 缺 Scope Challenge(gstack Step 0 硬门)

### SF 有意不做(非遗漏)

- gstack /ship 的发布阶段(VERSION/CHANGELOG/PR): SF 管线止于/review,刻意
- gstack plan-design-review + plan-devex-review: SF 在 plan-review/arch-review 维度内覆盖
- gstack 的 gbrain 生态系统: SF 无等价物
- autoplan 子 agent 派发 vs 内联: SF 刻意选内联

### 需要修复的真实问题

| # | Skill | 问题 | 严重度 |
|---|-------|------|--------|
| 1 | plan | 硬门矛盾:"只产出 plan.md"但 DEFER 写 deferred.md,且 preamble/learnings 写副作用文件 | 中 |
| 2 | plan | Step 4 引用写 plan.md 但 Step 6.2 才创建文件 | 低 |
| 3 | autoplan | 无恢复点(改 plan.md 前不备份) | 中 |
| 4 | autoplan | 无 codex 文件系统边界指令 | 低 |
| 5 | autoplan | 无串行执行声明 | 低 |
| 6 | arch-review | 缺少 Step 1(直接从 0 跳到 2) | 低 |
| 7 | arch-review | Outside Voice 物理位置在 Step 2-3 之间但说"review 完成后" | 低 |
| 8 | learn | 缺 trusted 字段和跨项目信任门 | 中 |
| 9 | careful | Hook 无 statusMessage(用户无反馈) | 低 |
| 10 | codegraph | case skill 没调 codegraph(但 Usage Scope 声称调了) | 低 |
| 11 | codegraph | CODEGRAPH_PROBE token 3 个 caller 用,3 个自己手写(不一致) | 中 |
