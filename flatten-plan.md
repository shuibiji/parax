# 砍掉 plan-id 目录系统方案

## 现状

project-paths.ts 残存 6 个函数:
- isPlanId — 校验 USER-BRANCH-YYYYMMDD-HHMMSS 格式
- planDir — slug + planId → 计划夹路径
- sanitizeBranch — git 分支名 → kebab
- planBranch — planId → 取 BRANCH 段
- planIdFromDir — 路径末段取 planId
- assertAbsolutePlanDir — 路径非绝对就抛

被 6 个 bin 文件引用,共 24 处。

## 改动:从"per-plan 目录"变成"per-project 平铺"

产物布局:
```
改前:  ~/.tenet/projects/<slug>/<USER-BRANCH-YYYYMMDD-HHMMSS>/plan.md
       ~/.tenet/projects/<slug>/<USER-BRANCH-YYYYMMDD-HHMMSS>/journal.jsonl
       ~/.tenet/projects/<slug>/<USER-BRANCH-YYYYMMDD-HHMMSS>/scenarios.md
       ~/.tenet/projects/<slug>/<USER-BRANCH-YYYYMMDD-HHMMSS>/tasks-*.jsonl

改后:  ~/.tenet/projects/<slug>/plan-YYYYMMDD-HHMMSS.md
       ~/.tenet/projects/<slug>/journal.jsonl          (一份,plan_id 字段区分)
       ~/.tenet/projects/<slug>/scenarios-YYYYMMDD-HHMMSS.md
       ~/.tenet/projects/<slug>/tasks-YYYYMMDD-HHMMSS.jsonl
```

## 逐文件改动

### parax-plan.ts
```
删: buildPlanId / getLatestPlanId / latestPlanForBranch /
    makePlanDir / bumpSeconds / createPlan / sanitizeUser /
    readPlanDirNames / PlanIdParts / PLAN_SECTIONS / isPlanId /
    sanitizeBranch / planBranch / planDir (不再需要)

改: init → 生成 plan-YYYYMMDD-HHMMSS.md 到项目夹
    current → ls plan-*.md | sort | tail -1
    list → ls plan-*.md (不再有 branch 筛选)
    hash → 不变(读 plan.md 内容算 SHA256)

新增: 文件名时间戳碰撞处理(同秒重试,最多 3 次)
```

### parax-journal.ts
```
改: scanJournal → 从 scanJournal(planDirPath) 变为 scanJournal(slug)
    读项目下的 journal.jsonl(唯一一份),按 plan_id 字段隔离各计划
    logEntry → 从 logEntry(planDirPath, record) 变为 logEntry(slug, planId, record)
    自动注入 plan_id 字段,不再从目录名提取

删: planIdFromDir / isPlanId / assertAbsolutePlanDir 的调用
    改为直接读 projectDir(slug)/journal.jsonl
    plan_id 由调用方传入,不再从路径反解
```

### parax-task.ts
```
改: 路径从 <plan-dir>/tasks-<phase>-<ts>.jsonl 
    变为 <slug>/tasks-<ts>.jsonl (文件名含 plan_id 或 timestamp)
    emitTask → emitTask(slug, planId, phase, record)
    aggregateTasks → aggregateTasks(slug) 读全部 tasks-*.jsonl

删: planIdFromDir / assertAbsolutePlanDir 调用
```

### parax-checklist.ts
```
改: readProjectDispatches → 不再下探 plan 子目录
    直接读 journal.jsonl 唯一文件
    不再需要 isPlanId 过滤(没有子目录了)

删: isPlanId 调用
```

### parax-scope.ts
```
改: computePlanScope → isPlanId 校验改为检查文件存在性
    或保留校验但正则简化为 ^\d{8}-\d{6}$ (纯时间戳)

删: isPlanId 导入
```

### parax-checklist-select.ts
```
改: --plan 参数校验 → 不再用 isPlanId,校验是否为合法 plan 文件名
```

### project-paths.ts
```
文件本身删除。只被 bin 引用的 plan-id 函数全部移除。
DATA_ROOT 和 projectDir 已迁至 parax-slug.ts。
```

## 受影响的外部引用

### SKILL.md / .tmpl 中 plan-dir 路径引用
```
改前: ~/.tenet/projects/<slug>/<USER-BRANCH-YYYYMMDD-HHMMSS>/plan.md
改后: ~/.tenet/projects/<slug>/plan-YYYYMMDD-HHMMSS.md

改前: <plan-dir>/journal.jsonl
改后: ~/.tenet/projects/<slug>/journal.jsonl

改前: <plan-dir>/scenarios.md
改后: ~/.tenet/projects/<slug>/scenarios-YYYYMMDD-HHMMSS.md
```

### 生成器中的 journal-log / journal-status 引用
需更新路径参数——从传 plan-dir 变为传 slug(+planId)。

### e2e-walk.ts
planDirPath 函数需重写,从 plan-id 目录变为 projectDir 平铺。

## 执行顺序
1. 先改 parax-plan.ts(核心,其他都依赖它能正常创建计划)
2. 再改 parax-journal.ts(路径契约变化)
3. 然后 parax-task.ts(同路径契约)
4. parax-checklist.ts(去掉 isPlanId)
5. parax-scope.ts + parax-checklist-select.ts(去掉 isPlanId)
6. 更新所有 SKILL.md.tmpl 路径引用
7. 重建 SKILL.md
8. 更新 e2e-walk.ts
9. 删除 project-paths.ts + plan-timestamp.ts
10. typecheck + lint + skill-check 全绿

## 风险
- journal 从 per-plan 变成 per-project(一份文件),日志量变大但查找变简单
- 计划命名从 USER-BRANCH-YYYYMMDD-HHMMSS 变为 YYYYMMDD-HHMMSS,丢失 user/branch 信息
- 如果用户关心"某分支有哪些计划",新方案无法筛选(文件名只有时间戳)
- 可在 plan.md 内容里记录分支名,或用 git tag 关联
