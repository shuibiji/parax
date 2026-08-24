# ParaX Design 工作流确定方案

> 状态：Design 业务、入口关系、产物接线、本机浏览器边界和 Pretext 方案已经确定；`TODOS.md` 跨 Skill 审计和推荐合同见 `.notes/todos-mechanism-alignment-audit.md`。尚未开始生产实现。
>
> 方案只保留 gstack 的业务动作、维度、接线、产物和验证方法；不迁移人物、角色、专家、视角、大军或评审员包装。

## 1. 推荐业务范围

保留五个可独立说明的业务动作：

1. `design-consultation`：建立或更新项目级设计系统。
2. `plan-design-review`：开发前评审精确选择的 UI Plan；当前已有。
3. `design-shotgun`：独立探索多个视觉方向。
4. `design-html`：把批准方向或 Plan 做成可运行设计原型。
5. `design-review`：实现后打开真实页面检查、修复和复测。

`design-review-lite` 不是 Skill，只是 Ship 的条件内联检查。

不迁移 `ios-design-review`。不把 gbrain、完整 `$B`、Side Panel、pair-agent、terminal agent 或远程浏览器当成 Design 必须项。

## 2. 真实流程

主开发链不强制运行所有设计 Skill：

```text
可选：design-consultation
          ↓
plan → Autoplan
          └─ UI scope=yes 时自动内联 plan-design-review
                 ↓
          需要在当前 Plan 绑定方案之外做更广视觉探索时，推荐 design-shotgun
          认可方向需要变成可运行原型时，推荐 design-html
                 ↓
plan-case → implement
                 ↓
          UI 实现完成后推荐 design-review
                 ↓
review → ship
           └─ 前端 diff 时内联 design-review-lite
```

只有 `plan-design-review` 是 Autoplan 自动阶段；`design-shotgun`、`design-html`、完整 `design-review` 都是按条件推荐或用户单独调用，不能画成每次自动执行。`plan-design-review` 和 `design-consultation` 可以复用共享的多方案生成、比较板和反馈循环，但这不等于调用 `/design-shotgun` Skill；它们也不调用 `/design-html`。

## 3. 各入口合同

### 3.1 design-consultation

允许 standalone；不依赖既有 Plan。

输入：现有 `DESIGN.md`、项目/产品上下文、已有页面/组件、用户反馈、可选研究和视觉探索。

输出遵循 gstack 已有结构：

```text
# Design System — <project>
## Product Context
## Aesthetic Direction
## Typography
## Color
## Spacing
## Layout
## Motion
## Decisions Log
```

两种模式：

- 非 plan mode：经用户最终确认后写或更新根目录 `DESIGN.md`。
- plan mode：不碰业务文件，把 `## Approved Design Direction` 和 `## Proposed DESIGN.md` 写进精确选择的 Plan；后续由 ParaX `implement` 确定性消费。

不得像 gstack 一样只留一句“implementation time 再写”却没有消费者。`implement` 必须：

1. 检测 Plan 的 `## Proposed DESIGN.md`；
2. 根目录没有 `DESIGN.md` 时，经已记录的用户批准创建；
3. 根目录已有文件且内容冲突时停止并询问，不能静默覆盖；
4. 创建/更新后让 UI 实现读取最终根目录 `DESIGN.md`。

### 3.2 plan-design-review

保持当前 required-plan 和 Autoplan inline 合同，不推倒重做。

补充接线：

- 同时读取根目录 `DESIGN.md` 和 Plan 中尚未落盘的 `## Proposed DESIGN.md`；
- 两者冲突时询问，不自行决定哪个覆盖哪个；
- 无设计系统时只推荐 `design-consultation`，不阻塞；
- 需要更宽视觉探索时推荐 `design-shotgun`；
- 用户需要可操作原型时推荐 `design-html`；
- UI 实现完成后推荐 `design-review`。

现有 `Approved Mockups`、run marker、plan-eng-review、plan-case 和 implement identity 传播保留。

### 3.3 design-shotgun

允许 standalone；Plan 可选，不能再强制 `DESIGN_PLAN`。

入口输入必须明确来自以下一种：用户描述、精确 Plan、现有页面截图、批准的 design run。不得用“目录里最新文件”静默猜。

流程：

1. 读取 `DESIGN.md`、当前输入和同项目 taste profile；
2. 生成 N 个文字方向；
3. 用户确认方向和图片花费；
4. 通过现有 Claude/Codex imagegen 路径生成；
5. 每张图经过媒体校验和明确 inspection；
6. 现有 comparison board 收集 submit/regenerate/remix；
7. 用户确认反馈摘要；
8. 写 `approved.json` 并更新 taste profile；
9. 若绑定精确 Plan，用户选择“写回 Plan”后才更新 `Approved Mockups`。

不使用 gstack 的 Agent 人物包装。并行生成是执行策略，不是“大军”；每个变体读取同一份完整 brief，只改变已确认的设计方向。

### 3.4 design-html

允许 standalone；一次生成一个页面原型。

可接受：精确 design run、Plan `Approved Mockups`、用户图片、Plan、既有原型或文字描述。多个候选必须让用户选，不使用 `ls -t` 自动挑最新。

与 gstack 一样，先检测项目框架并让用户选择：

- 自包含 `finalized.html`；
- `finalized.tsx`、`finalized.svelte` 或 `finalized.vue` 框架组件。

产物写入：

```text
~/.parax/projects/<slug>/designs/<run>/finalized.html
~/.parax/projects/<slug>/designs/<run>/finalized.[tsx|svelte|vue]
~/.parax/projects/<slug>/designs/<run>/finalized.json
```

`finalized.json` 必须记录精确输入、输出类型、输出路径、Pretext 版本和 design run 身份，并由以下消费者读取：

- 后续 `design-html` evolve；
- `implement` 的“按原型实现/复制到项目”入口；
- `design-review` 的原型对照入口。

`design-html` 自己只生产原型，不直接修改业务应用。用户选择“放进项目”时交给 `implement`，由实现流程处理框架依赖、测试和代码审查。

Pretext 已核准为 Cheng Lou 的 `@chenglou/pretext`，上游 MIT 许可证。gstack 在 PR #653 引入的是 `0.0.3` 时代的 30KB bundle；ParaX 使用当前核准的 `0.0.8`，它保留本流程使用的 API，并修复后续文字换行问题。构建时把依赖打成可离线使用的 runtime asset，保留上游 MIT notice；自包含 HTML 内联该 bundle，不使用 CDN fallback。框架组件只生成明确的依赖声明，真正安装和接入业务项目由 `implement` 完成。

浏览器验证必须覆盖真实文字重排、内容高度、卡片/气泡自适应和 375/768/1024/1440 四个宽度，不能只检查文件存在。

### 3.5 design-review

允许 standalone；目标是已经运行的真实页面，不依赖 Plan 才能启动。

有 Plan 时读取 Plan、Approved Mockups、`finalized.json` 和 `DESIGN.md`；无 Plan 时按用户 URL/启动命令和现有项目设计系统运行。

浏览器使用 gstack `$B` 的本机核心机制做 ParaX 适配，不采用当前 `@playwright/cli` 作为替代。保留显式 Chromium 安装/真启动探针、CLI → daemon → Playwright → Chromium、本机持久 Profile、Cookie/storage、标签页、headed/headless、本机 Chrome/CDP、点击/输入、snapshot、Console/network、viewport、截图、进程清理和恢复。命令、状态根和生成接线改为 ParaX 命名；不带已经排除的远程产品能力。

保留 gstack 的业务模式：Full、Quick、Deep、Diff-aware、Regression。检查阶段保留为维度，不包装成人：

1. First Impression；
2. Design System Extraction；
3. Page-by-Page Visual Audit；
4. Interaction Flow；
5. Cross-Page Consistency；
6. Report/Scoring/Regression。

修复模式要求：干净工作树、问题确认、最小修改、一项问题一个提交、真实浏览器 before/after、必要时回归测试、变差立即回退。

输出：截图、design audit report、review log。`TODOS.md` 只走 `.notes/todos-mechanism-alignment-audit.md` 的共享授权和 CLI：修复已有事项时按精确 marker 加 pending-ship 注解；每个新延期问题都先单独询问，只有用户选择 Add 才写入；Skip 不写，完整完成只由 Ship 执行。若从页面推导出新的设计系统，只生成变更提案；经用户批准后通过同一 DESIGN.md writer 落盘，不能由散文随手覆盖。

### 3.6 design-review-lite

内联到 Ship pre-merge review，不建立目录或 Skill。

- 非前端 diff：跳过，不写假记录；
- 前端 diff：读取完整改动文件、`DESIGN.md` 和静态 checklist；
- 可确定的机械问题进入 Ship Fix-First；
- 需要真实视觉判断的只提示完整 `/design-review`；
- 记录 `design-review-lite` 台账类型，但不得冒充完整浏览器审查。

Dashboard 分开显示：

```text
Plan Design Review       plan-design-review
Rendered Design Review   design-review
Ship Design Check        design-review-lite
```

## 4. 产物和消费者

| 产物 | 写方 | 必须读方 |
|---|---|---|
| 根 `DESIGN.md` | 共享 design-system writer，经用户批准 | plan-design-review、design-shotgun、design-html、implement、design-review、Ship lite |
| Plan `Proposed DESIGN.md` | design-consultation plan mode | plan-design-review、implement |
| variant 图片 | imagegen + `parax-design image import` | board、approval、design-html、implement/design-review（有引用时） |
| `feedback.json` / pending | board daemon | 当前调用 Skill |
| `approved.json` | design-consultation/plan-design-review/design-shotgun 共用 approval helper | taste、design-html、Plan 写回、gallery/选择器 |
| `taste-profile.json` | taste helper | design-consultation、design-shotgun |
| Plan `Approved Mockups` | plan-design-review 或用户批准的 shotgun 写回 | plan-eng-review、plan-case、implement、design-review |
| `finalized.html` / `finalized.[tsx\|svelte\|vue]` / `finalized.json` | design-html | design-html evolve、implement、design-review |
| design audit/screenshots | design-review | 用户、review/ship dashboard pointer |
| design review log | plan/full/lite review | dashboard、Ship |
| `TODOS.md` 设计项 | plan/full review | planning、review、Ship、后续 design-review |

不存在只写不读的新增 JSON/Markdown。用户直接查看的 HTML、图片和报告算终端消费，但 metadata 必须有机器读方。

## 5. 复用与代码边界

复用当前：

- `lib/design-artifact.ts`；
- `lib/design-board.ts`；
- `lib/design-daemon*.ts`；
- `bin/parax-design.ts`；
- `bin/parax-codex.ts imagegen`；
- `lib/plan-artifact.ts`；
- 现有 Plan/Autoplan/eng/CASE/implement identity 接线。

需要扩展但不能先做：

- design run schema 增加业务 kind 和可选 Plan，带旧 schema 读取；
- imagegen/board/approval 散文从 plan-design-review 专用 resolver 提取为共享 resolver；
- 共享 DESIGN.md 校验/写入 helper；
- taste profile helper；
- finalized artifact helper；
- design audit/report identity；
- Ship lite resolver/checklist；
- 基于 gstack 本机 `$B` 的 ParaX browser CLI/daemon/runtime 适配；
- `@chenglou/pretext` 离线 bundle、许可证 notice 和版本记录；
- `TODOS.md` 设计事项读写接线（以单独 TODO 审计的共享合同为准）。

不移植 gstack 的 direct OpenAI key store；保留 ParaX 已验证的 Claude/Codex imagegen 路由。Design 图片流程不新增顶层编译 binary；浏览器是否编译成独立可执行文件按 gstack 本机 `$B` 的启动、打包和跨平台测试结果决定，不能把解释执行与编译执行当成无差别。

## 6. 前言、动态构建和安装接线

四个新增用户 Skill（`design-consultation`、`design-shotgun`、`design-html`、`design-review`）均使用 `preamble-tier: 2` 和 `{{PREAMBLE}}`，复用当前项目身份、计划模式、提问、路由、上下文恢复和完成状态协议。不新造 Design 专用前言。`scripts/resolvers/gen-preamble.ts` 的消费者说明和现有 preamble tests 必须覆盖新增 Skill。Ship 的 `design-review-lite` 是内联 resolver，不增加 Skill 或前言。

每个新增 Skill 至少需要：

- `skills/<name>/SKILL.md.tmpl`；
- 按体积需要的 `sections/*.md.tmpl` + `manifest.json`；
- 共享 resolver 单独文件并注册 `scripts/resolvers/index.ts`；
- Claude/Codex 生成产物；
- behavior registry；
- resolver coverage registry；
- touchfiles；
- required reads/carve guard（若分段）；
- consumer matrix；
- size baseline；
- setup/npm dry-run 验证。

`scripts/gen-skill-docs.ts`、`scripts/gen-llms-txt.ts` 和 `setup.ts` 已自动发现 Skill，不为四个名字加手写发现分支。新增共享浏览器和 Pretext runtime 后必须补：

- `package.json` 中稳定 Playwright 与 `@chenglou/pretext` 依赖和 lockfile；不使用 alpha Playwright CLI；
- `setup.ts` 中与 gstack 同构的 Chromium 真启动探针、缺失时显式安装、安装后复验和失败提示；禁止 `postinstall`；
- 浏览器 runtime 的 npm `files`、doctor/repair/uninstall、版本新鲜度和宿主安装接线；
- Pretext 离线 bundle 的构建、许可证 notice、生成产物新鲜度和 npm 包含检查；
- 两宿主生成、setup、npm pack/publish dry-run 和真实命令测试。

runtime 现有 `bin/lib/scripts/skills` 白名单只有在最终浏览器适配新增顶层目录时才需扩展；若代码落在现有目录，不做无意义白名单改动。

## 7. 验证矩阵

### 免费 gate

- 静态业务守卫：入口、缺输入、顺序、跨 Skill 推荐、禁止自动调用；
- 守卫反向注入：删除任一关键接线必须红；
- 完整性元守卫：新增 Skill/resolver/section 自动进入 registries；
- 从生成散文抽 Bash/CLI 命令送真实子进程；
- `DESIGN.md`、approved、taste、finalized、audit schema 真实写读往返；
- daemon/feedback/reload/stale revision/并发/进程身份；
- 真实浏览器比较板 DOM 操作；
- Ship lite 前端/非前端 diff 与 checklist mutation；
- Claude/Codex 生成、setup、npm pack/publish dry-run；
- 仓库、HOME、Profile、Codex credentials symlink 隔离。

### 付费 gate/periodic

- design-consultation：新建、更新、plan mode 提案和冲突；
- design-shotgun：standalone、Plan-bound、反馈、写回、taste；
- design-html：approved/plan/freeform/evolve，真实 HTML 浏览器验证；
- design-review：真实页面发现问题、修改代码、before/after、回归测试、提交和 report；
- Ship lite：真实前端 diff 的散文执行；
- LLM judge：DESIGN.md 和设计报告语义；judge 故障必须 fail/skip，不能默认 pass。

每个付费用例必须断言真实副作用，不能复制 gstack `design-review` 只看 exit reason 的弱断言。

## 8. 已定实现边界和进入正式计划的门

### 已定

1. 浏览器不采用 `@playwright/cli`。实测版本 `0.1.18` 依赖 alpha Playwright，官方仅 3 个集成测试；点击、输入、截图、Console、network、resize、tabs 和显式 state save/load 可用，但持久 Profile 在本轮真实关闭/重开测试中只保留 localStorage、没有保留持久 Cookie。ParaX 以 gstack 经过大量测试的本机 `$B` 机制为基线适配。
2. gstack setup 机制照搬业务含义：稳定 Playwright 依赖、真启动 Chromium 探针、缺失时显式 `playwright install chromium`、复验、构建浏览器命令和宿主 runtime 接线。
3. Pretext 来源为 `https://github.com/chenglou/pretext`，npm 包 `@chenglou/pretext`，MIT。ParaX 使用核准版本 `0.0.8` 并离线打包，保留许可证，不用 gstack 的无版本 CDN fallback。
4. 浏览器和 Pretext 的实现可以与 gstack 文件组织不同，但 Design/QA 所需的本机业务效果、入口、产物和测试必须一致。

### 正式实施计划前仍需完成

1. 把本文件和 `.notes/todos-mechanism-alignment-audit.md` 的推荐合同合并成逐文件、逐测试、先红后绿的正式实施计划，并按项目规定完成计划复核。
2. 未完成正式计划和复核前不修改 Design 或 TODO 生产代码。
