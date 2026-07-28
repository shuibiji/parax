# 方案 v2：codex 问答回填 + 开发者画像 + 会话历史

2026-07-28 立，同日经一轮双声对抗后重写。**所有数字都是当场读原文查的**，出处写在每条后面。

对齐基准：`~/.cache/parax-gstack-ref/`（下称 gstack）。

## v1 被驳回的 9 条（本版逐条处理）

| # | 谁抓的 | 问题 | 本版怎么改 |
|---|---|---|---|
| 1 | Claude | 记号指示在 codex 宿主整段不发，回填第一层永远命中不了 | 见「决策 D1」，改生成器拆分发送 |
| 2 | Claude | 回填事件顶开展示闸但零信号贡献 → 假观测值 0.50 判成"不符" | 推导按 source 排除回填事件；展示闸只数有信号的事件 |
| 3 | 两声 | `--derive` 的触发没落到任何一步 | 明确归入第 1 步，与 ALLOWED_SOURCES 同批改 |
| 4 | 两声 | 把 `--read` 说成"旧兼容层" | 改：`--read` 现役消费方是 plan-tune，**要抄** |
| 5 | Claude | 不抄 `--read` 却要照抄调用它的三节 | 同上，已消解 |
| 6 | Codex | 连续两条问题会绑到同一条回答 | 配对加约束：中间夹 agent_message 即跳过 |
| 7 | Claude | 画像存全局但按单项目取数，换项目会互相覆盖 | 见「决策 D2」 |
| 8 | Codex | "信号表整张不能照抄"表述过强 | 改为逐条比对，非整表推翻 |
| 9 | 两声 | 排期依赖方向反了；第 4 步没有被第 3 步完全阻塞 | 排期表重排 |

另有 v1 未点名的两条缺陷，本版一并处理：
- `skill: "codex"` 硬写死 → 记号路径恢复出的 plan/implement 问题也会记成 codex
- gstack 只在"偏好键"一处设了 D18 围栏，推导那一侧没有同样围栏

---

## 待用户拍板的两个决策

### 决策 D1：codex 宿主要不要发"埋记号"这一句

**现状**（`scripts/resolvers/preamble/gen-question-tuning.ts:34-39`）：
整个 Question Tuning 段落对非 claude 宿主返回空串，理由写在注释里——
"这套偏好机制的执法/记账半边全靠 Claude 的钩子，其他宿主没有钩子机制，
把这段发过去只剩'钩子会自动答/自动记'的空头支票"。

**影响**：codex 版技能里没有任何一句要求埋 `<parax-qid:>` 记号，
回填工具的记号层（稳定 id）永远命中不了，只剩 hash 兜底层。
hash id 按 gstack D18 规则永不用作偏好键 → 回填只剩流水账，无法设"这题别问了"。

**选项 A（推荐）**：把段落拆成两半，codex 宿主只发"埋记号"那一句。

理由：那句注释的判断对**执法/记账**成立，对**埋记号**不成立。
埋记号只是在问题文本尾部加一个标记，不承诺任何自动行为；
谁来读这个记号是另一回事（Claude 侧钩子读，codex 侧由回填工具事后读）。
把不涉及承诺的一句一起砍掉，是连坐。

代价：改 `gen-question-tuning.ts` 的宿主判断，从"整段返回空串"改成
"非 claude 宿主返回仅含埋记号一节的短版"。需同步改现有测试的期望值。

**选项 B**：不改。接受回填只有审计价值，明确写进文档，
并把第一件的目标从"能设偏好"降级为"能看流水账"。

代价：第一件的价值缩水；`/plan-tune` 里 codex 来源的问题永远只能看不能调。

### 决策 D2：画像存哪一级

**现状**：gstack 画像文件在 `~/.gstack/developer-profile.json`（全局），
但 `--derive` 与 `--trace` 取数是 `~/.gstack/projects/$SLUG/question-log.jsonl`（单项目）。
换一个项目跑 `--derive`，会用新项目的计数覆盖同一份全局画像。

**这是 gstack 的缺陷，不是设计**——它没有跨项目汇总的取数路径，
也没有把画像降到项目级。抄它就是把缺陷一起抄。

**选项 A（推荐）**：画像降到项目级 `~/.parax/projects/<slug>/developer-profile.json`。

理由：与取数范围一致，语义自洽（"你在这个项目里的习惯"）；
parax 现无跨项目检索能力（`bin/parax-learning.ts:22-23` 明写没有跨项目检索），
先做项目级不制造新的跨项目依赖。

代价：换项目要重新攒数据；与 gstack 的文件位置不一致（有意偏离，记档）。

**选项 B**：保持全局，`--derive` 改成扫 `projects/*/question-log.jsonl` 汇总。

代价：要动取数逻辑（gstack 无此实现，需自建）；跨项目汇总的语义要另定
（不同项目的技能分布不同，skills_covered 怎么算）。

---

## 第一件：codex 问答回填

### 解决什么

用户在 codex 宿主里跑 parax 技能，codex 无 AskUserQuestion 工具，
问题以散文形式打出（`D<N> — 标题` + `A) 选项` 行），用户打字回答。
这些问答不进日志——Claude 侧的 PostToolUse 钩子抓不到 codex 会话。

**目标随 D1 而定**：选 A 则"能记录且能设偏好"；选 B 则仅"能记录"。

### 做什么

新建 `bin/parax-codex-session-import.ts`，两层恢复策略：

1. **记号层**：从 agent 消息抓 `<parax-qid:xxx>` → 稳定 id，`source=codex-import-marker`
2. **兜底层**：`D<N> —` 标题 + **字母标签选项行**（`A)` `B)`，不是数字编号）
   → sha1 前 10 位，`source=codex-import-pattern`

> v1 这里写的是"编号选项"，抄自 gstack 自己第 65 行那句与代码不符的注释
> （代码正则是 `/^([A-Z])\)\s+/gm`，认字母）。按代码走，不按注释走。

三种调用方式：不带参数取最新会话 / 指定文件 / `--since <ISO>`。

写盘一律经 `bin/parax-question-log.ts`。

### 相对 gstack 的四处修正

**修正 1 — 配对约束**（对应驳回 #6）

gstack 的配法是"往后找第一条 user_message"。若连续两条 agent_message
都含问题，两者会绑到同一条回答。

parax 改为：从问题往后扫，**遇到下一条 agent_message 就停止**（不配对）；
只有紧邻的 user_message 才算这个问题的回答。宁可漏配，不可错配——
错配会把用户对 B 题的回答记成 A 题的选择，直接污染统计。

**修正 2 — 技能归属**（对应 v1 未点名的缺陷）

gstack 把 `skill: "codex"` 硬写死。记号层恢复出的问题其实来自 plan / implement 等，
记成 codex 会让按技能的统计与 `skills_covered` 一起失真。

parax 改为：记号层从 `question-registry` 反查该 id 的 `skill` 字段；
查不到、以及兜底层，才记 `skill: "codex"`。

**修正 3 — `--since` 的实现**（对应上一轮"证据不足"）

gstack 用 `find -newer <(date -u -d "$SINCE_ISO")`，依赖 GNU date 与进程替换。
parax 改用 TS 读文件 mtime 比较。

**已知不等价点**：mtime 是文件最后写入时间，会话内 `e.timestamp` 是事件发生时间，
两者不同源。一个跨越 `--since` 边界的长会话，两种实现的取舍不同。
本方案按 mtime 实现并在 `--help` 里写明"按文件修改时间筛选，非按会话内事件时间"。

**修正 4 — 排除回填事件参与推导**（对应驳回 #2）

见第二件 2c 的推导规则。回填工具本身不变，排除逻辑放在推导侧。

### 改动清单

| 文件 | 改什么 |
|---|---|
| `bin/parax-codex-session-import.ts` | 新建（纯 TS） |
| `bin/parax-question-log.ts:16` | ALLOWED_SOURCES 加 `codex-import-marker` / `codex-import-pattern` |
| `bin/parax-question-log.ts`（写盘后） | **新增**：fire-and-forget 触发 `parax-developer-profile --derive`，可用环境变量关掉（对应驳回 #3） |
| `scripts/resolvers/preamble/gen-question-tuning.ts` | 仅当 D1 选 A：拆分宿主判断 |
| `test/` | 夹具会话 → 断言两层恢复的 id 与 source；断言连续两问不会绑同一答；断言记号层的 skill 归属正确 |

**注**：`--derive` 触发放在第 1 步，但此时 `parax-developer-profile` 还不存在。
实现方式：触发处做存在性检查，命令不存在时静默跳过。
第 2 步交付该命令后触发自动生效，无需回头改。

### 对齐程度

结构照抄；四处有意偏离（配对约束、技能归属、`--since` 实现、bash→TS），
其中前两处是修 gstack 的缺陷，后两处是实现差异。

---

## 第二件：开发者画像

### 五个维度

（出处 `scripts/psychographic-signals.ts:32-36`）

| 维度 | 0 端 | 1 端 |
|---|---|---|
| scope_appetite | 小步快跑 | 一次做完整 |
| risk_tolerance | 保守、先问 | 快、自己定 |
| detail_preference | 简短，直接干 | 详细讲清理由 |
| autonomy | 每步问我 | 放手让它干 |
| architecture_care | 能发就行 | 要做对 |

**这跟"AI 扮演某个专家角色"是两回事**——它描述的是使用者本人。
parax 技能散文里零角色设定（当场 grep 无命中）；gstack 才有
（`design-consultation/SKILL.md:827`、`design-review/SKILL.md:807`、`review-army.ts` 的 specialist），
那三处对应的技能 parax 都没有。

### 2a 信号表 `scripts/psychographic-signals.ts`

照抄结构：`SIGNAL_MAP[signal_key][user_choice] → [{dim, delta}]`，
增减 ±0.01~0.06，sigmoid `1/(1+e^(-total*3))`。

**内容逐条比对，不整表推翻**（对应驳回 #8）。gstack 的 10 个 signal_key：

| signal_key | parax 可用性 |
|---|---|
| `scope-appetite` | 部分：`expand/selective/hold/reduce` 来自 plan-ceo-review（parax 无此技能），`minimal/ideal/creative` 来自 office-hours（对应 plan）→ 选项键要重定 |
| `architecture-care` | 可用：`fix-now/defer/accept-risk` 是评审通用键 |
| `code-quality-care` | 可用：同上 |
| `test-discipline` | 可用：ship 的测试失败分诊，parax 有对应 |
| `detail-preference` | 可用：`accept/skip` 通用 |
| `design-care` | 不可用：对应 plan-design-review，parax 无 |
| `devex-care` | 不可用：对应 plan-devex-review，parax 无 |
| `distribution-care` | 待定：对应 ship 的发布流水线问题，parax 的 ship 有无对应问法需查 |
| `decision-autonomy` | 可用：`accept/reject/review-first/proceed/apply-fix/show-diff` 通用 |
| `session-mode` | 不可用：office-hours 的 6 种会话模式，parax 的 plan 无此概念 |

**结论**：10 个里 5 个可直接用、2 个要重定选项键、2 个不可用、1 个待查。

### 2b 标签表 `scripts/archetypes.ts` —— 完全照抄

8 个标签 + Polymath 兜底，五维欧氏距离，阈值 0.55，按 tightness 缩放。

### 2c 画像读写 `bin/parax-developer-profile.ts`（TS）

| 抄 | 不抄 | 理由 |
|---|---|---|
| `--profile` | `--migrate` | parax 无 `builder-profile.jsonl` 历史文件（当场查全库无此文件名） |
| `--derive` | `--narrative` | gstack 该子命令实现是一行 echo 占位（`gstack-developer-profile:478-480`） |
| `--gap` | `--check-mismatch` | gstack 自己只有测试调 |
| `--vibe` | `--trace` | 同上 |
| **`--read`** | | **要抄**（对应驳回 #4/#5）：现役消费方是 plan-tune，且 `plan-tune/SKILL.md:971` 在五问设置里调它来确保画像文件存在 |
| `--log-session` | | → 第三件用 |

**推导规则的两处加固**（对应驳回 #2）：

1. **回填的兜底层事件不参与推导**：`source === "codex-import-pattern"` 的记录
   在 `--derive` 循环里直接 `continue`，不计入 `sample_size` / `skills_covered` /
   `question_ids_covered` / `days_span`，也不参与 `applySignal`。

   理由：这类事件的 `question_id` 是内容 hash，花名册里永远查不到，
   对分数零贡献却对四个闸门有贡献。不排除，就会出现"闸开了、分数全 0、
   sigmoid 给出 0.50、被判成与 declared 不符"的假结论。

   gstack 只在"不得用作偏好键"一处设了围栏（`gstack-codex-session-import:19`），
   推导那一侧没有同样的围栏——**这是 gstack 的漏洞，parax 补上**。

2. **展示闸只数有信号贡献的事件**：`sample_size` 改为"命中花名册且有 signal_key 的
   事件数"，而不是"所有日志行数"。

   理由同上：闸门的语义是"攒够了能说明问题的数据"，而不是"日志够长"。
   这是对 gstack 语义的修正，属有意偏离，记档。

**画像存哪**：见决策 D2。

### 2d 花名册扩容 `scripts/question-registry.ts`

现状 3 条、0 个 signal_key；gstack 53 条、21 个 signal_key、覆盖 15 个技能。

**这是工作量大头且需用户参与**：要逐条判"这题选 A 说明这人偏哪个方向"。

**硬约束**（对应驳回 #2 的第二半）：展示闸要求 `question_ids_covered >= 8`，
且按上面的加固，这 8 个必须是**有 signal_key 的登记问题**。
所以花名册至少要有 8 条带 signal_key 的条目，否则观察值永远显示不出来。
本方案把"至少 8 条带 signal_key"作为 2d 的验收标准。

### 2e plan-tune 三节

照抄 `plan-tune/SKILL.md:856-1045`：同意闸 / 五问设置 / 看画像。

parax `gen-question-tuning.ts` 现有的四步（提问前 `--check`、埋记号、
钩子记账、`tune:` 来源闸）不动，三节是新增。

**对账**（对应驳回 #5）：三节里出现的所有 `parax-developer-profile` 子命令调用，
必须在 2c 的抄写清单里。已知调用点：`:971` 的 `--read`、`:1009` 的 `--profile`、
`:1039` 的 `--vibe`。三个都在清单里。

---

## 第三件：会话历史

plan 技能收工时调 `--log-session` 记一条，写进 `developer-profile.json` 的 `sessions[]`。

**先决条件**（对应驳回 #B6）：记录里的 `mode` 与 `signals` 两个字段，
其取值集合 parax 目前**一个都不存在**：

- gstack 的 `mode` 取值来自 office-hours 的 6 种会话模式
  （startup / intrapreneur / hackathon / oss-research / learning / fun），
  parax 的 plan 无此概念
- gstack 的 `signals` 是 office-hours 现场判定的信号词表

**所以第三件不是"接一个调用"，而是"先定义两套取值集合"**，需用户参与，
与 2d 同性质。v1 排期把它标成"只需定 plan.md 路径"是错的。

---

## 排期（重排，对应驳回 #9）

| 序 | 事项 | 依赖 | 要用户拍板 |
|---|---|---|---|
| 0 | **决策 D1 / D2** | 无 | **是** |
| 1 | codex 回填 + ALLOWED_SOURCES + `--derive` 触发 | D1 | 无（D1 定后） |
| 2 | 2d 花名册扩容（≥8 条带 signal_key）+ 2a 信号表 | 无 | **是** |
| 3 | 2b 标签表 + 2c 画像读写 | 2 | 无 |
| 4 | 2e plan-tune 三节 | 3 | 无 |
| 5 | 第三件：先定义 mode / signals 取值集，再接调用 | 3 | **是** |

**依赖方向修正**：v1 写"第 3 步依赖第 2 步"是反的。
`--derive` 的取数是 `QUESTIONS[id].signal_key` + `applySignal(totals, signal_key, ...)`，
花名册与信号表是它的**输入**，必须先有。故花名册/信号表提到第 2 步，画像读写降到第 3 步。

**第 4 步不被完全阻塞**：`plan-tune/SKILL.md:1035-1037` 规定数据不足时显示
"还不够，再攒 N 条"，`:1039-1041` 规定 declared 填了就能显示标签。
所以第 4 步在第 3 步交付后即可做，只是观察值那一列先显示降级文案。

---

## 已知风险

1. **signal_key 的取值是主观判断**。gstack 自己写"v1 是最佳猜测的起点，
   v2 拿真实数据重新校准"（`psychographic-signals.ts:8-9`）。parax 同样只能先猜。
2. **展示闸要 7 天跨度**。做完之后短期内只有 declared 那一列，这是设计如此。
3. **codex 会话文件格式**依赖 codex 版本。gstack 有 `docs/spikes/codex-session-format.md`
   记录格式，parax 抄的时候要重新验证当前 codex 版本是否一致——
   本方案把"用真实 codex 会话文件跑通一次"列为第 1 步的验收条件。
4. **D1 选 A 会改动 19 个技能的 codex 版产物**，需跑散文黄金基线确认差异符合预期。
