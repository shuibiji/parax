# 重组方案共识审核报告

审核人: Skeptic A(找遗漏/矛盾) + Skeptic B(gstack 对齐度/过度设计) 双人共识合并
审核目标: `/media/wjq/WUS4BB076D7P3E3/Documents/Library/skills/strictest-father/restructure-plan.md`
审核方法: 所有结论经直接读源码 + grep 确认,无推测

---

## 一、总体裁决:需修正

方案方向正确——37→13 文件、平铺布局、engine/store 后缀消灭、bin-per-business——但**5 处必须修复的实质缺口**和**3 处双方命中的关切**使得当前方案不可直接执行。

Skeptic B 确认 6 个业务域确实对齐了 gstack(配置/审查统计/学习库/scope 分类/slug/I/O 基元),但 checklist-select 迁移幅度、journal/scope/codex 过度工程延续、以及删除顺序导致的构建中断是硬伤。

---

## 二、共识问题(双方均确认)

### 1. checklist-select 迁移过于激进:代码→散文丢失确定性逻辑

Skeptic A: 252 行确定性 TS(7 条规则表、`undetermined` 回落、旗标解析、文件系统名册读、规则-名册一致性警告)压缩为 ~25 词散文,仅命名 2 条规则。\
Skeptic B: checklist 阈值逻辑对齐 gstack,但 LLM 散文无机制读实际历史统计以确定 GATE_CANDIDATE 状态。

以下三项是纯确定性逻辑,LLM 散文无法替代:

- **undetermined 回落**(空 scope + base 未解析 → 全 LOAD, `bin/parax-checklist-select.ts` L98-100):没有这个回落机制,空 diff(新项目/空分支)会跳过所有清单
- **GATE_CANDIDATE 判定**依赖 `computeChecklistStats(slug)` 读 `journal.jsonl` 实际数据(`bin/parax-checklist-select.ts` L11):散文写的 LLM 无法读取 jsonl 统计数据
- **旗标覆盖**(`--no-X`/`--all-checklists`/`--plan`/`--from-files`, `bin/parax-checklist-select.ts` L120-157):LLM 无法解析 CLI 旗标

### 2. journal/scope/codex 过度工程随文件合并延续

Skeptic A: codex 子命令槽位不够(detect/parse 无对应位置 → `bin/parax-codex-detect.ts` 是纯 git 工具、`bin/parax-codex-parse.ts` 是独立 JSONL 解析器)、scope `computeFileScope` 无清晰入口。\
Skeptic B: journal 430 行 vs gstack 33 行(13x)、scope 480 行 vs gstack 93 行(5x,含 stack 检测+测试框架+plan-diff+file-scope 四种额外模式)。

综合:文件合并但功能未裁剪,以新文件名带走全部复杂度。方向对但幅度不够。

### 3. 依赖删除顺序导致构建中断(4 处)

Skeptic A 列出,经 grep 全部证实:

1. `delete lib/skill-roster.ts` 在 `update build-skills.ts & gen-routing-setup.ts` 之前 → `build-skills.ts:11+L76` import+call `reconcileSkillRoster`; `gen-routing-setup.ts:5` import `ROUTING_PHASES`
2. `delete lib/plan-timestamp.ts` 在 `absorb plan-engine.ts/task-store.ts` 之前 → `plan-engine.ts:9` import `getTimestamp`+`isValidTimestamp`; `task-store.ts:7` import `getTimestamp`
3. `delete old bin files` 在 `update SKILL.md.tmpl` 之前 → 15+ 模板文件有 `parax-plan-list.ts`/`parax-learning-search.ts`/`parax-learning-log.ts`/`parax-codex-check.ts`/`parax-codex-run.ts` 等旧命令引用
4. `delete lib files` 在 `create new bin files` 之前 → 新 bin 全部从 `lib/files.ts` import

---

## 三、确认的问题(仅一方提出,经核验确认)

### 3a. 必须修复

| # | 提出方 | 问题 | 确认证据 |
|---|--------|------|----------|
| 1 | A | `skill-roster.ts` 不是"无消费者":`gen-routing-setup.ts:5` 引 `ROUTING_PHASES`;`build-skills.ts:11+L76` 引 `reconcileSkillRoster` | 源码直接读 |
| 2 | A | `codex-detect.ts`(纯 git 工具,无 codex-probe import)、`codex-parse.ts`(独立 JSONL 解析器)——不属于 probe/run 子命令 | `bin/parax-codex-detect.ts`:只调 `execFileSync("git",...)`;`bin/parax-codex-parse.ts`:读 `/dev/stdin` 调 `analyzeCodexStreams` |
| 3 | A | `parax-plan-list.ts <slug> <branch>` 的 branch 筛选项在 parax-plan.ts `list` 子命令中未提及,但 3+ 模板按此调用 | `skills/plan/SKILL.md.tmpl:162` 等 |
| 4 | B | `lib/files.ts appendJsonl()` 无 `line.includes('\n')` 校验——多行记录静默破坏一行一条的 JSONL 不变式,与 gstack 不一致 | `files.ts L90-94` 与 gstack `jsonl-store.ts L63-69` 对比 |
| 5 | B | `scripts/skill-check.ts` 缺少 gstack 的动态 skill 发现、snapshot-flag 验证、host 感知多配置新鲜度。方案说"同名同功能"但不符 | plan 描述 3 道 vs gstack 实际 157 行 3 道 |

### 3b. 部分确认

| # | 提出方 | 原问题 | 部分确认内容 | 驳回部分 |
|---|--------|--------|-------------|----------|
| 1 | A | `readRoster()`/`warnInconsistencies()` 丢失 | `warnInconsistencies`(规则名→文件存在性验证)确属丢失 | `readRoster`(读目录)LLM 可替代——skill 目录结构已知 |
| 2 | A | 7 条规则只剩 2 条,5 条丢失 | `undetermined` 回落是真实损失(已在共识 1 中覆盖) | correctness→code、engineering→code、performance→{backend,frontend}、data-migration→{db} 是 LLM 可合理推断的领域规则 |
| 3 | B | journal 三态推导+自矛盾检测可 defer 到 LLM | 自矛盾检测(校 clean 记录的非零 unresolved 数)可 defer | 三态推导是确定性检查(读记录→判 clean/issues/none),LLM 做不准确,留在代码里正确 |
| 4 | B | scope stack 检测+测试框架+plan-diff+file-scope 可 defer 到 LLM | 测试框架探测(5 框架+config 文件探测)可 defer | stack 检测(按构建文件→语言的三级回落、13 种语言)适合确定性代码 |

### 3c. 驳回(可接受差异)

| # | 提出方 | 原问题 | 驳回理由 |
|---|--------|--------|----------|
| 1 | B | codex 架构差异(gstack 是 sourced library,我们是独立 runner+spawner) | 不同架构角色是刻意选择,非偏差。只要 CLI 契约明确即可 |
| 2 | B | learning prune/export/stats 是多余便利操作 | 无害便利操作,不增加维护负担 |
| 3 | A | parax-plan.ts `current` 用了 shell 语法违反原则 6 | 确认但非实质问题——改为 TS `readdirSync+filter+sort+at(-1)` 即可,不改变结果 |
| 4 | B | codex 6 态退出分类(auth_failed/timeout/failed/no_content/ok)可 defer 到 LLM | 不可 defer——退出态是确定性分类,LLM 无法从 JSONL 输出的特征决定 exit code |

---

## 四、双方都漏掉的问题(补充)

### 4a. parax-plan.ts `init` 缺少时间戳碰撞处理

当前 `lib/plan-engine.ts` 的 `createPlan()`(L183-189)有 `bumpSeconds` 重试最多 3 次。方案说"5 行时间戳内联,不抽 lib"——但没有碰撞处理,在 CI 或并发场景下同一秒创建两个计划时静默失败。

### 4b. parax-scope.ts 缺少 CLI 接口契约

方案只说"单一入口(不再拆 file/plan 两种)",但:
- `computeFileScope(files, root)` — 被 `parax-checklist-select --from-files` 调用,不做 git
- `computePlanScope(planId, root)` — 被 `parax-checklist-select --plan` 调用,做 `git log --grep`
两者有效性守卫不同(`baseResolved` 旗标)。没有子命令消费者不知如何调用。

### 4c. 超过 40 处 SKILL.md/SKILL.md.tmpl 旧命令引用的协同更新

方案只说"技能改动"但未给出完整旧→新命令映射表。经 grep 统计至少有:
- `parax-plan-list.ts <slug> <branch>` — 3 处
- `parax-learning-search.ts <slug> <query>` — 7 处
- `parax-learning-log.ts <slug> <json>` — 6 处
- `parax-codex-check.ts` — 2 处
- `parax-codex-run.ts <mode>` — 2 处
- `parax-codex-detect.ts` — 2 处(HTML 注释)
- `parax-codex-parse.ts [stderrPath]` — 2 处(HTML 注释)
- `parax-checklist-select.ts <slug>` — 2 处

生成器比删 bin 先跑则生成的 SKILL.md 全是断链。

---

## 五、修正后的方案差异

### 5a. 方案原文须改的 10 点

| # | 原文位置 | 问题 | 改为 |
|---|----------|------|------|
| 1 | 删除清单:skill-roster.ts | "删(无消费者)"不成立——gen-routing-setup.ts 和 build-skills.ts 有消费 | 先外移 ROUTING_PHASES(gen-routing-setup.ts 改为从内联源或 RESOLVERS 读)、替代 reconcileSkillRoster(build-skills.ts),再删 |
| 2 | 删除清单:plan-timestamp.ts | "每个 bin 自写 5 行"但 plan-engine.ts 和 task-store.ts 先于 plan-timestamp.ts 被吸收 | 加执行顺序:先吸 plan-engine/task-store 入 bin→确认时间戳内联→再删 plan-timestamp.ts |
| 3 | 删除清单:checklist-select | 选择逻辑进散文丢失 undetermined 回落、GATE_CANDIDATE stats 获取、旗标解析 | 方案 A:保留 `parax-checklist.ts select` 子命令(规则表+回落+旗标保留在代码中;改为 ~260 行)。方案 B:散文扩至覆盖回落机制、stats 获取、旗标 |
| 4 | parax-codex.ts subcommand | 缺少 detect(纯 git 工具)和 parse(独立 JSONL 解析器) | 加 2 子命令: `detect`(git diff 判 review/ask)、`parse`(stdin→JSONL) |
| 5 | parax-plan.ts `current` | "ls plan-*.md | sort | tail -1" 是 shell 语法 | 改 TS:`readdirSync + filter(/^plan-\d{8}-\d{6}\.md$/) + sort + at(-1)`;无文件→空串|
| 6 | parax-plan.ts `list` | 无 branch 筛选,但技能以 `parax-plan-list.ts <slug> <branch>` 调用 | 加 `--branch` 旗标,按 plan 文件名的 branch 段筛选 |
| 7 | parax-scope.ts | "单一入口(不再拆 file/plan 两种)"无 CLI 契约 | 加子命令:`file <file...>`(调 computeFileScope)和 `plan <plan-id>`(调 computePlanScope) |
| 8 | parax-plan.ts `init` | "5 行时间戳内联"无碰撞处理 | 追加 bumpSeconds(同秒重试最多 3 次),或明确"并发→静默失败不做处理" |
| 9 | lib/files.ts appendJsonl() | 无 `\n` 校验与 gstack 不一致 | 追加:JSON.stringify 含 `\n` → throw Error |
| 10 | scripts/skill-check.ts | 说"同名同功能"但深度不匹配(缺动态发现+snapshot-flag+host 感知) | 补齐至 gstack 深度,或明确标注"比 gstack 少 X/Y 功能" |

### 5b. 方案补充内容

**执行顺序时间线:**
1. 创建 12 个新 bin 文件(含增强版 `files.ts`)
2. 更新所有 SKILL.md.tmpl 旧→新命令引用(用映射表逐文件替换)
3. 更新 `gen-routing-setup.ts` 和 `build-skills.ts` 移除对 `skill-roster.ts` 的依赖
4. 跑 `build-skills` → 确认生成的 SKILL.md 无断裂引用
5. **再**删除旧 bin 文件(18 个,非一步到位)
6. 删除被吸收的 lib 文件(从无消费者的开始;`skill-roster.ts` 最后、`plan-timestamp.ts` 在确认所有时间戳内联到位后)
7. 跑 `skill-check` + `typecheck` + `lint` 全绿后合并

**旧→新命令映射表:**

| 旧命令 | 新命令/子命令 | 模板引用数 |
|--------|--------------|-----------|
| `parax-plan-list.ts <slug> <branch>` | `parax-plan.ts list --branch <branch> <slug>` | ~3 |
| `parax-learning-search.ts <slug> <query>` | `parax-learning.ts search <slug> <query>` | ~7 |
| `parax-learning-log.ts <slug> <json>` | `parax-learning.ts log <slug> <json>` | ~6 |
| `parax-codex-check.ts` | `parax-codex.ts probe` | ~2 |
| `parax-codex-run.ts <mode>` | `parax-codex.ts run <mode>` | ~2 |
| `parax-codex-detect.ts` | `parax-codex.ts detect` | ~2(注释) |
| `parax-codex-parse.ts [stderrPath]` | `parax-codex.ts parse [stderrPath]` | ~2(注释) |
| `parax-checklist-select.ts <slug> (flags)` | `parax-checklist.ts select <slug> (flags)` | ~2 |
| `parax-journal-log.ts` | `parax-journal.ts log` | 0(仅代码) |
| `parax-journal-status.ts` | `parax-journal.ts status` | 0(仅代码) |

---

## 六、最终目录和文件清单(修正后)

```
bin/ (12 files)
├── parax-slug.ts              ~35行  slugify + projectDir
├── parax-config.ts            ~120行 get/set/list,闭集校验+默认回落
├── parax-checklist.ts         ~260行 stats + select(保留规则表+回落+旗标),或 ~160行 stats-only + 详细散文
├── parax-codex.ts             ~320行 probe/run/detect/parse 四个子命令
├── parax-codegraph.ts         ~160行 probe + 新鲜度 + 语言检测
├── parax-journal.ts           ~430行 log/status,三态推导+自矛盾检测
├── parax-learning.ts          ~270行 log/search, CRUD+去重+衰减+检索
├── parax-plan.ts              ~120行 init(含 bumpSeconds)/current/list(--branch)/hash
├── parax-scope.ts             ~480行 file/plan 两个子命令
├── parax-scenario.ts          ~180行 validate/coverage
├── parax-task.ts              ~240行 emit/list
└── parax-hooks.ts             ~240行 freeze+careful(CLI 入口 stdin)

lib/ (1 file)
├── files.ts                   ~110行 追加 newline 校验(L~93-95)

scripts/
├── skill-check.ts             ~120行 补齐动态发现+host 感知,或 80行+注明精简范围
├── build-skills.ts            (不动,改 reconcileSkillRoster 的替代方案)
├── generators/
│   ├── index.ts               (不动)
│   └── preamble/
│       └── gen-routing-setup.ts  (ROUTING_PHASES 改为内联或从 RESOLVERS 读)
```

与原案差异汇总:

| 维度 | 原案 | 修正后 |
|------|------|--------|
| parax-checklist.ts | ~160 行,stats-only | ~260 行(+select 子命令保留回落/旗标)或 stats+补充散文 |
| parax-codex.ts | ~280 行,probe/run | ~320 行,+detect/parse 子命令 |
| parax-plan.ts | ~90 行,无 branch/碰撞处理 | ~120 行,+bumpSeconds+--branch+错误处理 |
| parax-scope.ts | "单一入口"无子命令 | file/plan 两个子命令 |
| files.ts | ~110 行,无 newline 校验 | +~3 行 newline 拒绝 |
| skill-check.ts | ~80 行,"同名同功能" | ~120 行补齐;或 80 行+注明精简 |
| skill-roster.ts | "删(无消费者)" | 改消费者后删,或保留 |
| plan-timestamp.ts | "直接删" | 确认时间戳内联到 bin 再删 |
| 执行顺序 | 未指定 | 7 步时间线 |
| 旧命令映射 | 未提供 | 8 组 + 40+ 引用 |
