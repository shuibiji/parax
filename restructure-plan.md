# 重组方案 v3

## 原则

1. 业务代码住 bin,一个文件一个业务(gstack 模式)
2. lib 只放共享 I/O 基元(≈ gstack jsonl-store)
3. 产物平铺(≈ gstack 平铺),砍 plan-id 目录系统
4. 脚本改名 scripts/skill-check.ts(≈ gstack 同名)
5. 时间戳每个 bin 自写 5 行,不抽 lib
6. TS 栈,不硬学 bash

## 产物布局(平铺)

```
~/.tenet/
├── config.json
└── projects/
    └── <slug>/
        ├── plan-20260627-120000.md
        ├── plan-20260627-140000.md
        ├── journal.jsonl
        ├── scenarios-20260627-120000.md
        ├── tasks-20260627-120000.jsonl
        ├── review-20260627-120000.md
        └── learnings.jsonl
```

## 目录(改后)

```
bin/ (12 files)
├── parax-slug.ts             项目身份:slugify + projectDir
├── parax-config.ts           配置管理:get/set/list
├── parax-checklist.ts        审查清单:stats(命中率+门控标签)
├── parax-codex.ts            codex 适配:probe/run
├── parax-codegraph.ts        codegraph 适配
├── parax-journal.ts          台账:log/status
├── parax-learning.ts         经验库:log/search
├── parax-plan.ts             计划管理:init/current/list/hash
├── parax-scope.ts            diff 分析:scope+stack
├── parax-scenario.ts         场景:validate/coverage
├── parax-task.ts             任务:emit/list
├── parax-hooks.ts            钩子:freeze+careful

lib/ (1 file)
├── files.ts                  I/O 基元:read/write JSONL,注入检测,tilde 展开

scripts/
├── skill-check.ts            3道:命令校验/模板同步/新鲜度
├── build-skills.ts
├── generators/
```

## 每个文件改动明细

### 删除清单(37 文件 → 已删除 6 个,剩 31 个再删)

**删除 bin (13 个):**
- parax-config-get.ts → 并入 parax-config.ts
- parax-config-set.ts → 同上
- parax-checklist-select.ts → 选择逻辑进 review/SKILL.md 散文
- parax-checklist-stats.ts → 并入 parax-checklist.ts
- parax-codex-check.ts → 并入 parax-codex.ts
- parax-codex-detect.ts → 同上
- parax-codex-parse.ts → 同上
- parax-codex-run.ts → 同上
- parax-journal-log.ts → 并入 parax-journal.ts
- parax-journal-status.ts → 同上
- parax-learning-log.ts → 并入 parax-learning.ts
- parax-learning-search.ts → 同上
- parax-diff-scope.ts → 并入 parax-scope.ts
- parax-scenario-coverage.ts → 并入 parax-scenario.ts
- parax-scenario-validate.ts → 同上
- parax-task-emit.ts → 并入 parax-task.ts
- parax-task-list.ts → 同上
- parax-freeze.ts → 并入 parax-hooks.ts
- parax-careful.ts → 同上

**删除 bin (3 个,plan 线合并):**
- parax-plan-current.ts → 并入 parax-plan.ts
- parax-plan-list.ts → 同上
- parax-plan-init.ts → 同上

**保留 bin (4 个,原样不动):**
- parax-slug.ts → 吸收 project-paths 的 projectDir + DATA_ROOT
- parax-plan-hash.ts → 并入 parax-plan.ts
- parax-codegraph.ts → 吸收 codegraph-probe
- parax-config-set.ts → (已被列入删除,和 config-get 一并入 parax-config)

**删除 lib (14 个):**
- checklist-engine.ts → 并入 parax-checklist.ts
- config-store.ts → 并入 parax-config.ts
- codex-probe.ts → 并入 parax-codex.ts
- codegraph-probe.ts → 并入 parax-codegraph.ts
- journal-engine.ts → 并入 parax-journal.ts
- learning-store.ts → 并入 parax-learning.ts
- plan-engine.ts → plan-id 系统砍掉,hash 并入 parax-plan.ts
- scope-engine.ts → 并入 parax-scope.ts
- scenario-checks.ts → 并入 parax-scenario.ts
- task-store.ts → 并入 parax-task.ts
- hook-guards.ts → 并入 parax-hooks.ts
- skill-roster.ts → 删(无消费者)
- plan-timestamp.ts → 删,每个 bin 自写 5 行
- project-paths.ts → slugify+projectDir 进 parax-slug,其余全删

**重命名:**
- scripts/repo-check.ts → scripts/skill-check.ts

### 新建文件(12 个 bin 文件,合并后)

每个 bin 文件结构:导入 files.ts → 类型定义 → 纯函数 → dispatch → main()

**parax-slug.ts** (~35 行)
- slugify(原 bin/parax-slug.ts)
- DATA_ROOT + projectDir(原 lib/project-paths.ts)

**parax-config.ts** (~120 行)
- 吸收 lib/config-store.ts:闭集校验 + 默认回落 + JSON 读写
- 吸收 bin/parax-config-get.ts + bin/parax-config-set.ts
- subcommand: get / set / list

**parax-checklist.ts** (~160 行)
- 吸收 lib/checklist-engine.ts:命中率聚合 + 门控标签
- 吸收 bin/parax-checklist-stats.ts
- subcommand: stats
- (选择逻辑进 skills/review/SKILL.md 散文 ~25 行)

**parax-codex.ts** (~280 行)
- 吸收 lib/codex-probe.ts:探活链 + 输出解析 + 5 态分类
- 吸收 4 个 bin(codex-check/detect/parse/run)
- subcommand: probe / run

**parax-codegraph.ts** (~160 行)
- 吸收 lib/codegraph-probe.ts:db 探针 + 新鲜度 + 语言检测
- 吸收 bin/parax-codegraph.ts

**parax-journal.ts** (~430 行)
- 吸收 lib/journal-engine.ts:读写验证 + 三态推导 + 自矛盾检测
- 吸收 bin/parax-journal-log.ts + bin/parax-journal-status.ts
- subcommand: log / status
- 路径从 <plan-dir>/journal.jsonl 变为 <slug>/journal.jsonl

**parax-plan.ts** (~90 行)
- init: 生成 plan-YYYYMMDD-HHMMSS.md(5 行时间戳内联)
- current: ls plan-*.md | sort | tail -1
- list: ls plan-*.md 按时间戳排序
- hash: plan.md SHA256(原 bin/parax-plan-hash.ts)
- 不再需要 plan-id 格式校验 / planDir / sanitizeBranch

**parax-learning.ts** (~270 行)
- 吸收 lib/learning-store.ts:CRUD + 去重 + 置信衰减 + 检索
- 吸收 bin/parax-learning-log.ts + bin/parax-learning-search.ts
- subcommand: log / search

**parax-scope.ts** (~480 行)
- 吸收 lib/scope-engine.ts:diff 分析 + scope 分类 + stack 检测
- 吸收 bin/parax-diff-scope.ts
- 单一入口(不再拆 file/plan 两种)

**parax-scenario.ts** (~180 行)
- 吸收 lib/scenario-checks.ts:结构校验 + 覆盖对账
- 吸收 bin/parax-scenario-validate.ts + bin/parax-scenario-coverage.ts
- subcommand: validate / coverage

**parax-task.ts** (~240 行)
- 吸收 lib/task-store.ts:emit 校验 + 去重 + 聚合渲染
- 吸收 bin/parax-task-emit.ts + bin/parax-task-list.ts
- subcommand: emit / list

**parax-hooks.ts** (~240 行)
- 吸收 lib/hook-guards.ts:freeze 判定 + careful 判定
- 吸收 bin/parax-freeze.ts + bin/parax-careful.ts
- CLI 入口:stdin 读 hook JSON,调判定函数,输出决策

### 技能改动

```
skills/review/SKILL.md.tmpl     + 清单选择规则 (~25 行,吸收 checklist-select)
                                "跑 parax-checklist stats → 读 scope → 
                                 testing=always, security=auth+backend,
                                 GATE_CANDIDATE 除非 insurance → 跳过"
                                
skills/plan/SKILL.md.tmpl       产物路径更新(planDir → slug 下平铺)
skills/implement/SKILL.md.tmpl  同上
skills/autoplan/SKILL.md.tmpl   同上
skills/learn/SKILL.md.tmpl      已内联 ✓ (上一轮完成)
```

### Skill-check.ts(scripts/skill-check.ts)

3 道检查(和 gstack skill-check 对齐):
1. 命令校验 — SKILL.md 引用的 bin 是否存在
2. 模板同步 — SKILL.md 和 .tmpl 是否一致
3. 新鲜度 — build-skills 是否已跑

typecheck 和 lint 独立(`bun run typecheck` / `bun run lint`),不进 skill-check。

## 与 gstack 重叠业务对比

| 业务 | gstack | 改后我们 | 差别 |
|---|---|---|---|
| 配置 | gstack-config bash 451行 YAML | parax-config.ts TS 120行 JSON | 语言/格式。gstack 更重(brain 集成) |
| 审查统计 | gstack-specialist-stats bash 65行 | parax-checklist.ts TS 160行 | 语言。阈值/标签逻辑一致 |
| 审查选择 | SKILL.md 散文 20行 | SKILL.md 散文 25行 | 无差别 |
| 经验库 | learnings-log+search bash 253行 | parax-learning.ts TS 270行 | 语言。我们合二为一 |
| Diff分析 | gstack-diff-scope bash 93行 | parax-scope.ts TS 480行 | 语言。我们多了 stack 检测 |
| 台账 | review-log+read bash 33行 | parax-journal.ts TS 430行 | 语言。我们多了三态推导 |
| Codex | gstack-codex-probe bash 102行 | parax-codex.ts TS 280行 | 语言。我们多了 spawn+5态 |
| 项目身份 | gstack-slug+paths bash 120行 | parax-slug.ts TS 35行 | 语言。我们更少 |
| I/O基元 | jsonl-store.ts TS 97行 | files.ts TS 110行 | 无实质差别 |
| 门禁 | skill-check.ts TS 157行 | skill-check.ts TS 80行 | 同名同功能 |
| 产物布局 | ~/.gstack/ 平铺 | ~/.tenet/ 平铺 | 无差别 |

## 与 gstack 业务逻辑差异

**一样的:**
- 审查统计: 10 次派发 0 发现 → GATE_CANDIDATE, security/data-migration → NEVER_GATE
- 审查选择: scope 命中 → 加载, GATE_CANDIDATE 非保险 → 跳过
- 经验检索: token-OR 匹配 + 置信度排序 + limit
- 经验写入: JSON 校验 + 注入检测 + append
- Slug: git remote URL → owner/repo, 回退 basename

**我们多做的("严谨性"):**
- 台账: 读回记录后做三态推导(clean/issues/none) + 自矛盾检测, gstack 留给 LLM
- 经验库: 置信衰减公式(写入天数/30 降低权重), gstack 不做
- Diff: 除了 scope 还检测技术栈(React/Go/Java...), gstack 不做
- Codex: 5 态退出分类(auth_failed/timeout/failed/no_content/ok), gstack 只做 probe

## 汇总

| 维度 | 改前 | 改后 |
|---|---|---|
| bin/ | 25 | 12 |
| lib/ | 15 | 1 |
| 总代码文件 | 40 | 13 |
| -engine/-store 后缀 | 7 | 0 |
| plan-id 目录系统 | 存在 | 砍掉 |
| 产物布局 | 每计划一个文件夹 | 平铺 |
| 门禁 | 15道 repo-check | 3道 skill-check |
