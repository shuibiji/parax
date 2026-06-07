# 流水线流程 — 单一事实来源

记录每个 skill 的流程:入口、门禁、分支、异常处理、每一步调用哪个命令/库、产出/追加/更新哪个产物、产物如何命名。
来源:`skills/*/SKILL.md.tmpl` + `bin/*`(命令层)+ `lib/*.ts`(共享库:design-header/sections/traceability/jsonl/gate-contract/artifact-name/file-helpers/paths/git-diff/write-guard/skill-routing)。
**单消费者的命令逻辑内联在各自的 `bin/sf-*.ts` 里**(Option B),共享库才留在 `lib/`。

> 用 `bun run check` 一条命令核对现实:测试 + 类型 + 构建(SC-6 对账)+ SKILL.md 同步 + 无死命令。

> 双声音对抗 = 纯 prose(对标 gstack:无 codex 的 TS 包装层)。codex skill 直接跑 `codex exec`,
> 第二声音用 Agent 工具开子 agent,LLM 自己合并共识。(已落地:Path B 删除了 codex.ts/outside-voice.ts。)

---

## 产物命名(契约)

**`.md` 产物** — `bin/sf-artifact-name.ts <type> <datetime> <pid> <user> <branch>` → stdout 文件名
`{datetime}-{pid}-{user}-{branch}-{type}.md`(底层 `artifact-name.buildArtifactName`):
- `type=design`    → `{dt}-{pid}-{user}-{branch}-design.md`(plan 写)
- `type=scenarios` → `{dt}-{pid}-{user}-{branch}-scenarios.md`(case-review 写)
- 非法 type / 空 datetime → 抛 RangeError → 非零退出。

**JSONL 存储**(固定语义名,位于 `~/.strictest-father/projects/{slug}/`):
- `profile.jsonl`              — plan 追加(每会话一条)
- `timeline.jsonl`            — gate-event | review-audit(plan/autoplan/review 追加)
- `learnings.jsonl`            — reflect 写;learn 读/维护
- `tasks-tech-review-{pid}.jsonl` — tech-review 产出
- `tasks-aggregated-{pid}.jsonl`  — autoplan 聚合(implement 读)
- `routing-declined`            — 标记文件:用户拒绝过首次路由注入(offer-once 状态)

**设计文档段落**(`## ` 标题;生产者写入,供阅读与追溯):
| 段落 | 生产者 | 对应 status 档位(门禁实判) |
|---|---|---|
| `## Approach Assessment` | plan-review | status → reviewed(autoplan 盖) |
| `## Scenarios`(指针) | case-review | status → scenarios-ready |
| `## Technical Assessment` + `## Test Plan` | tech-review | (参考) |
| `## Reviewer Concerns` + `## Decision Audit Trail` | autoplan | (用户否决) |
| `## Implementation Notes` | implement | status → implemented |
| `## Code Review` | review(仅放行时写) | status → review-passed |
| `## Retrospective` | reflect | (终点) |

> **门禁判据 = YAML 头的 `status`(单调序),不扫这些段是否在场。** 段落由各阶段写入,
> 是给人读和追溯用的;`status` 才是机器闸门(无头 → FAIL,无 section 回退)。

**退出码契约(统一):** 0 = PASS/继续 · 1 = 门禁 FAIL(打印提示) · 2 = 路径读不了。

**首次路由注入(tier-2+ preamble):** 项目根 CLAUDE.md 无 `## Skill routing` 且无 `routing-declined` 标记
→ 询问是否把 `sf-routing` 输出(命名空间 `/strictest-father:<skill>`)追加到 ./CLAUDE.md(对标 gstack,项目级)。
frontmatter 自动发现 + 这块显式路由 = 两层保障。

---

## 流程图(生产者 → 消费者)

```
/plan
  │ 解析 slug(sf-slug);加载 prior learnings(sf-learnings-search search)
  │ 写: {dt}-{pid}-{user}-{branch}-design.md  (sf-artifact-name design)
  │ ★ 双声音对抗(可选,见下节)— 挑战方向/前提
  │ 追加: profile.jsonl (sf-profile-log) + timeline.jsonl gate-event (sf-timeline-log)
  ▼
/autoplan ──── sf-code-detect <doc> → {code,...}
  │ 串行派发,每个子评审都跑 ★双声音对抗:
  │   ├─ plan-review (恒) ─ 写 ## Approach Assessment ; 前提挑战为评审判断(无机器门禁)
  │   ├─ tech-review (代码) ─ 写 ## Technical Assessment + ## Test Plan
  │   │                        产 tasks-tech-review-{pid}.jsonl ; sf-diff-scope <base>
  │   └─ case-review (代码, D3) ─ (见下)
  │ 写 ## Reviewer Concerns (+ ## Decision Audit Trail)
  │ sf-tasks-aggregate tasks-*-{pid}.jsonl → tasks-aggregated-{pid}.jsonl
  │ 追加 timeline.jsonl review-audit (sf-timeline-log)
  │           ┌─ code=false ──────────────► /reflect (非代码门禁: status ≥ reviewed)
  ▼           │
/case-review (仅代码) ──── sf-phase-gate case-review <doc>  (0/1/2)
  │ 按 ## Scenarios 分支: 无→GENERATE | 有→VALIDATE-REFRESH
  │ 写 {dt}-{pid}-{user}-{branch}-scenarios.md  (sf-artifact-name scenarios)
  │ + 设计文档里加 ## Scenarios 指针
  │ ★双声音对抗:挑战已写场景(覆盖/业务保真/开放挑战)
  │ 校验: sf-scenario-validate <scenariosFile>  (0 通过 / 1 有结构错)
  ▼
/implement ──── sf-phase-gate implement <doc> [--code]  (0/1/2)
  │ 读: 设计文档 + tasks-aggregated-{pid}.jsonl + scenarios + tdd 规则
  │ 每个 task 循环: RED→GREEN→REFACTOR ; 代码+测试写进 git 仓库
  │ 更新 ## Implementation Notes(按 task 行,可断点续)
  ▼
/review ──── sf-phase-gate review <doc>  (0/1/2)   [无文档 → 冷模式,只报告]
  │ 线 A: sf-trace-coverage <doc> <scenariosFile> → {covered,uncovered}
  │ 线 B: 质量/安全/测试/运维 + ★双声音对抗(可选,codex 第二意见)
  │ 阻断 → fix-task 进 tasks-aggregated (phase=review-fix) → 退回 implement (≤3) → 复审
  │ 放行 → 写 ## Code Review ; 追加 timeline review-audit
  ▼
/reflect ──── sf-phase-gate reflect <doc> [--code]  (0/1/2)
  │ 对比 planned vs delivered ; sf-learnings-log <slug> <json>(逐条学习)
  │ 写 ## Retrospective ; 追加 learnings.jsonl
  ▼
(learnings → 下个 initiative 的 Prior-Learnings 加载)

/learn (非流水线阶段): sf-learnings-search <search|stats|export|prune> <slug> 或 sf-learnings-log <slug> <json>
回退边(有界 ≤3,LLM 指令约束,非引擎计数):
  review → implement (review-fix) ; review → autoplan (选项C:改 SC/scope) ; autoplan 重跑

★ = 双声音对抗步骤(横切,见下节)
```

---

## 双声音对抗(Outside Voice)— 横切步骤【本次补全】

**这是流程图里那些 `★` 的展开。** 它不是独立阶段,而是 **plan / autoplan(各子评审)/ case-review / review** 在各自关键点调用的同一套机制。目的:用两个独立模型互相对抗,降低单模型盲点。

### 触发点(哪些步骤会跑它)
| skill | 在哪一步 | 对抗什么 |
|---|---|---|
| plan | Step 4 主权前 | 方向 / 3-5 条前提是否成立 |
| autoplan | 派发的每个子评审(plan-review / tech-review) | 该评审的 findings |
| case-review | Step 3 对抗校验 | 已写场景的覆盖/业务保真 |
| review | 线 B(可选) | 代码评审的 findings |

### 流程步骤(纯 prose,对标 gstack)
```
1. 声音一 = Claude 子 agent
   用 Agent 工具开一个【独立、无上游上下文】的子 agent,套用本评审的 rubric,产出逐维度判断。
2. 声音二 = codex(外部 CLI)
   先探活: codex --version + codex login status。
     ├─ 可用 → 跑 `codex exec <加守护前缀的 prompt>`,拿回逐维度判断
     │         (守护前缀: "不许读/执行任何 SKILL.md 或 skills/ 下的文件")
     └─ 不可用(没装/没登录/超时)→ 降级:只用声音一,标 single-voice,【不阻断】
3. 合并成共识(逐维度比对两边判断):
     ├─ 两边一致           → CONFIRMED(高信度,直接采纳)
     ├─ 两边分歧           → DISAGREE(交用户逐条拍板)
     └─ codex 缺席         → single-voice(降级提示,继续)
4. 关键约束: 两个模型【各跑一次】。DISAGREE【不触发再审】——一次定性,
   分歧丢给用户决定,【绝不进模型互怼的无限循环】,也【绝不自动采纳】。
```

### 为什么是纯 prose(对标 gstack)
- **纯 prose**:LLM 用 Agent 工具开子 agent、用 Bash 跑 `codex exec`、自己合并共识。**gstack 也是这样——没有 codex 的 TS 包装层。**
- **历史**:早期 SF 曾有 `lib/codex.ts` + `lib/outside-voice.ts`(包 codex CLI + 合并共识),但它们没接线(无命令运行)、且共识用字符串相等判断确定性低。Path B 已删除这两个 TS、回归纯 prose,与 gstack 一致。

---

## 各 skill 流程详解

### plan(preamble-tier 3)
- **入口:** "规划功能" / "拆需求" / 裸 `/plan`。
- **铁律:** 设计文档先在内存里建,校验段名 + SC/CN 格式(contracts),仅在 (a) 校验通过 + (b) 用户批准 时才落盘;否则什么都不写。无"半成品"状态。
- **步骤:**
  1. 载入上下文 — 读 CLAUDE.md + 最新 `profile.jsonl`(直接读,缺=空 F1);列已有设计文档(store/paths);有则问用户:续作基线 vs 重开。**分支。**
  2. 搜索 — 裸 `/plan`→问;归类诉求;**隐私门**(泛化搜索 y/n);`sf-code-detect <doc>`;方向裁决(可行/需调/有问题);挑战 3-5 条前提。
  3. 收敛 — 现状成本 → 最小可验证单元 → 风险 → 2-3 个方案。
  4. 主权 — 复述理解;问 SC / 约束 / 依赖。**★ 双声音对抗(可选)。**
  5. 落盘 — `sf-artifact-name design …` → 文件名;写各段;`sf-profile-log` + `sf-timeline-log` gate-event。
- **异常:** 校验失败 / 用户拒绝 → 什么都不写;profile 缺 → 空。
- **产出:** design `.md`(新)。**追加:** profile.jsonl、timeline.jsonl。**闭环:** → autoplan。

### autoplan(tier 3)— 编排器
- **入口:** "评审计划" / "autoplan"。
- **Step 1:** 找最新文档(store;无 → 停,提示 /plan);`sf-code-detect <doc>`。**分支:** code=true → 派发 tech-review + case-review;code=false → 跳过它们、可直奔 reflect。plan-review 恒跑。
- **Step 2:** 串行派发;每个子评审跑 **★ 双声音对抗**(见上节)。**给每条 finding 分桶:** 动 SC/CN/scope(主干)→ 桶B 问用户;无歧义 → 桶A 就地改 + 记 `## Decision Audit Trail` 行;见仁见智 → taste 暂挂到最终门禁。
- **Step 3:** 写 `## Reviewer Concerns`;`sf-tasks-aggregate … → tasks-aggregated-{pid}.jsonl`;`sf-timeline-log` review-audit。
- **Step 4(代码):** 派发 case-review。**Step 5:** 最终门禁 — taste + Decision Audit Trail 逐行否决;重跑共享**全局上限 3**。
- **异常:** codex 挂 → 单声音(不停);DISAGREE → 一次定性交用户(不再审)。
- **产出:** `## Reviewer Concerns`、`## Decision Audit Trail`。**追加:** timeline review-audit、tasks-aggregated。**闭环:** → implement(非代码则 → reflect)。

### plan-review(tier 2)
- **入口:** autoplan 派发(双声音)或单独调用(单声音、逐条问用户、不自动改)。
- **门禁:** 需有设计文档。**Step 2:** 问评审范围(全量/增量)。
- **Step 3 检查清单(每项 → 一条 Concern 或通过):** D0 复用现成 / D0-bis 方向再验 / D1 错误路径 / D2 边界 / **D3 前提挑战(已折叠进 Approaches/Risks,✅/⚠️/❌ 标记;未挑战→评审判断 flag,非机器硬停)** / D4 范围蔓延 / D5 内部一致 / D5-bis 方向 / D6 时序。
- **Step 4:** 写 `## Approach Assessment`;单独调用且改了主干 → 给下游盖"陈旧,建议复审"章,不自动重跑。
- **产出:** `## Approach Assessment`。**闭环:** 把 Concerns 返回 autoplan。

### tech-review(tier 3)— 仅代码
- **入口:** 派发(code=true)或单独调用。
- **门禁:** 需文档;子类型 via `sf-diff-scope <base>` → DiffScope JSON(确定性,非 LLM)。
- **Step 2:** S1 架构 / S2 质量 / S3 安全 / **S4 测试(改了现有行为且没覆盖 → 回归测试强制,无 override)** / S5 性能。置信度 1-10 + pre-emit 门。
- **Step 3:** 先解桶 → 写 `## Technical Assessment` + `## Test Plan`;产 `tasks-tech-review-{pid}.jsonl`;返回 autoplan。
- **产出:** `## Technical Assessment`、`## Test Plan`、tasks-tech-review jsonl。

### case-review(tier 2)— 仅代码,恒 BDD
- **入口:** "写测试场景" / 派发。
- **铁律:** 建好 → `sf-scenario-validate <file>`(0 通过 / 1 有错)再落盘;改 fix 就地覆写目标 `### 块`,不留旧块。
- **门禁:** `sf-phase-gate case-review <doc>`(0/1/2)。需 status ≥ reviewed。**按 `## Scenarios` 分支:** 无→GENERATE | 有→VALIDATE-REFRESH(只重生成 Traces 变了的 SC)。
- **Step 2:** 每个 SC-N 写 `### 标题`+G/W/T+Traces(bdd 规则);`sf-artifact-name scenarios …` → 文件;设计文档加 `## Scenarios` 指针。
- **Step 3 ★ 双声音对抗校验:** ① 覆盖 ② 业务保真 ④ 开放挑战。用例级问题→就地改;SC 级→问用户→改 SC→增量重生成(≤3)。
- **产出:** scenarios `.md` + `## Scenarios` 指针。**闭环:** → implement。

### implement(tier 3)— 恒 TDD
- **门禁:** `sf-phase-gate implement <doc> [--code]`(0 继续 / 1 FAIL 提示 / 2 路径读不了)。判据走 YAML 头 status(≥reviewed;代码型需 ≥scenarios-ready);无头→FAIL。无冷模式。
- **Step 2:** 载入 设计 + `tasks-aggregated` + scenarios + tdd 规则;查 git(git.ts,缺则降级不阻断)。
- **Step 3 每 task 循环:** task↔SC↔scenario 配对 → RED(场景→失败测试;review-fix→回归测试)→ GREEN → REFACTOR → 按行更新 `## Implementation Notes`(可续)。独立 task(diff-scope/tasks 判)→ 并行子 agent。
- **Step 4:** 代码+测试写进 git;`## Implementation Notes`;只动这一段,绝不动 SC/CN(主干冻结)。
- **产出:** 代码+测试(git 仓库)+ `## Implementation Notes`。**闭环:** → review。

### review(tier 3)
- **Step 1 入口分流:** 无文档 → **冷模式**(只跑线 B 对 diff,只报告,不写/不退回/不解锁,timeline 标 mode=cold)。有文档 → 流水线模式:`sf-phase-gate review <doc>` 需 status ≥ implemented(无头→FAIL)。
- **Step 2:** 载入 `## Implementation Notes` + git diff(git.ts 降级)+ scenarios。
- **Step 3:** 线 A `sf-trace-coverage <doc> <scenariosFile>` → {covered,uncovered} + 场景符合 + 跑偏检查;线 B 质量/安全/测试/运维 + **★ 双声音对抗(可选)**。
- **Step 4:** 阻断 → fix-task 进 tasks-aggregated(phase=review-fix, source_finding)→ **退回 implement(≤3)** → 复审(线 A 全量重算,线 B 只算改动范围)。到上限:用户 A 豁免 / B 再授权一轮 / C 改 SC(→autoplan)。
- **Step 5:** 仍阻断 → 不写 `## Code Review`,写 fix-tasks + timeline review-audit。放行 → 写 `## Code Review`(+ timeline review-audit)= "已审且放行"。
- **产出(放行时):** `## Code Review`。**追加:** timeline review-audit。**闭环:** → reflect。

### reflect(tier 2)
- **门禁:** `sf-phase-gate reflect <doc> [--code]`(0/1/2)。code=true 需 status ≥ review-passed;code=false 需 status ≥ reviewed。
- **Step 2 收集:** 恒读 Problem/Approaches/SC-CN/Approach Assessment;有则读 Technical Assessment/Decision Audit Trail/Implementation Notes/Code Review/timeline。code=false → 代码专属段自动跳过。
- **Step 3 对比:** code=true delivered = Impl Notes+Code Review+测试结果;code=false = Approach Assessment 是否守住。
- **Step 4:** 逐条 `sf-learnings-log <slug> <json>`(schema 校验;非法→非零)。
- **Step 5:** 写 `## Retrospective`(4 段)。**产出:** `## Retrospective`;**追加:** learnings.jsonl。**闭环:** 终点;learnings → 下个 initiative。

### learn(辅助,非阶段)
- Step 1 解析模式(默认 browse)。Step 2 `sf-learnings-search <search|stats|export|prune> <slug> 或 sf-learnings-log <slug> <json>`(文件缺=空 F1)。Step 3 呈现。

---

## 辅助 skill(逐个)

非流水线阶段 — 无设计文档门禁、无 SC/CN。是守卫、适配器、规则集,按需或被流水线调用。

### codex(第二意见适配器)
- **入口:** "问 codex" / "第二意见" / 或被 plan/autoplan/review 作为 ★双声音 注入。
- **当前形态:** prose 引用 `lib/codex.probe`/`invoke`(探活 + 跑 codex exec)+ `lib/outside-voice.buildConsensus`(合并)。
- **形态(纯 prose,对标 gstack):** 无 TS——LLM 直接 Agent 开子 agent + Bash 跑 `codex exec` + 自己合并共识(见上"双声音对抗"节)。codex.ts/outside-voice.ts 已由 Path B 删除。

### careful(Bash 安全守卫 — 装好即一直生效)
- **入口:** 无(它是 hook,不被"调用")。注册在 `hooks/hooks.json` → PreToolUse(Bash)。
- **执行:** 每条 Bash → `bun ${CLAUDE_PLUGIN_ROOT}/bin/sf-hook.ts careful-check` → `lib/write-guard.checkCareful(command)`。
  **分支:** 无命令/非 Bash → PASS `{}`;破坏性模式 → `{permissionDecision:"ask",message}`(软,用户可继续)。`rm -rf` 仅对构建产物白名单放行(node_modules/dist/.next/build);任何真实路径 / `..` / shell 操作符 → ask。`--force-with-lease` 不拦。
- **性能约束:** sf-hook + safety 极简(不 import 整引擎 — 每条命令跑一次)。
- **调用:** `bin/sf-hook.ts` + `lib/write-guard.ts`。

### freeze(目录写冻结 — fail-closed)
- **入口:** "冻结目录" / "lock dir"。
- **Step 1 设边界:** 从消息取目标目录或问;解析绝对路径 + 验证存在(node:path + fs.existsSync)。**异常:** 非法/解析不了 → 停,什么都不写。
- **Step 2 写状态:** 在 `~/.strictest-father/` 下写 `freeze-dir.txt`(单条绝对路径)(lib/file-helpers.ts)。告知边界 + Bash 绕过限制 + 如何解除。
- **执行:** 每条 Write/Edit → `sf-hook.ts freeze-check` → `lib/write-guard.checkFreeze`:无状态→PASS;损坏/`/`/相对边界→**DENY(fail-closed)**;状态文件本身→PASS;界内→PASS;界外→**DENY(用户无法 override)**。诚实限制:Bash 写(echo >、cp、sed -i)拦不住。
- **产出:** `freeze-dir.txt`。**调用:** file-helpers.ts、write-guard.ts、sf-hook.ts。

### unfreeze(解除冻结 — 幂等)
- **入口:** "解冻" / "unfreeze"。
- **Step 1:** 读 `freeze-dir.txt`(file-helpers.ts;缺=空)。**Step 2:** 无状态 → no-op;否则删 `freeze-dir.txt` → hook 之后放行所有路径。告知已解除、即时生效。
- **更新:** 删 `freeze-dir.txt`。**调用:** file-helpers.ts。

### bdd(BDD 规则集 — 只读参考)
- **入口:** "BDD 规则" / 被 case-review Step 2+3 查阅。**无步骤、无产物、无流程。**
- **内容:** 两层模型(契约级 vs 验收级)、`### 块`格式契约(校验单元;`## SC-N` 可选装饰)、通用 +(验收)规则、反模式、checklist。来源:AutomationPanda Gherkin Guidelines(MIT)+ Cucumber BRIEF。
- **被谁用:** case-review(生成/校验场景时套用)。

### tdd(TDD 规则集 — 只读参考)
- **入口:** "TDD" / "先写测试" / 被 implement Step 3 查阅。**无步骤、无产物、无流程。**
- **内容:** 铁律(没有失败测试就不写生产代码)、RED→GREEN→REFACTOR(强制 Verify)、借口反驳表、red flags。Test Command 段(别假设 runner;本项目 bun test)。配套 `testing-anti-patterns.md`。来源:Obra superpowers(照搬)。
- **被谁用:** implement(每 task RED→GREEN→REFACTOR)。

---

## 主流程串联(各阶段怎么连)

流水线是**围绕一份设计文档的门禁链** + 旁路存储。每个阶段只有在上一阶段写了它门禁要读的段时才解锁。
握手永远是:*上阶段把 status 推进一档(sf-header-set)→ 下阶段 `sf-phase-gate` 读 header.status 判(exit 0/1/2)→ 继续或停下提示。段落仍写,供阅读与追溯,但不再是门禁判据。*

1. **plan → autoplan。** plan 写 `design.md`(sf-artifact-name)含 SC/CN + 追加 profile/timeline。两者间无门禁,只要"设计文档存在";autoplan 找最新文档(store)。
2. **autoplan 扇出 → plan-review(恒)+ tech-review/case-review(仅代码)。** `sf-code-detect` 判 code。子评审**串行 + ★双声音**;各自写回:plan-review→`## Approach Assessment`,tech-review→`## Technical Assessment`+`## Test Plan`+tasks jsonl。autoplan 写 `## Reviewer Concerns`+`## Decision Audit Trail`,聚合 tasks(`sf-tasks-aggregate`→`tasks-aggregated-{pid}.jsonl`),追加 timeline review-audit。
3. **autoplan → case-review(代码, Step 4)。** status 达 reviewed,case-review 的 `sf-phase-gate case-review` 通过;写 `scenarios.md` + `## Scenarios` 指针。**分支:** 非代码 → autoplan 直奔 reflect。
4. **case-review → implement。** `sf-phase-gate implement` 需 status ≥ scenarios-ready(代码型)。implement 读 `tasks-aggregated` + scenarios,逐 task TDD,写 `## Implementation Notes`。
5. **implement → review。** `sf-phase-gate review` 需 status ≥ implemented。review 判线 A(`sf-trace-coverage`)+ 线 B。**回退边:** 阻断 → fix-task 进 `tasks-aggregated`(phase=review-fix)→ **退回 implement** → 复审(线 A 全量重算)。有界 ≤3。放行 → 写 `## Code Review`(= 已审且放行)。
6. **review → reflect。** `sf-phase-gate reflect` 需 status ≥ review-passed(代码)或 ≥ reviewed(非代码)。reflect 对比 planned vs delivered,记 learnings(`sf-learnings-log`),写 `## Retrospective`。终点。learnings.jsonl 喂下个 initiative 的 Prior-Learnings 加载。

**横切(每个阶段):** 入口解析一次 `slug`(sf-slug);加载 prior learnings(sf-learnings-search search);可选 **★ 双声音对抗**(见专节)。**守卫**(careful/freeze)作为 hook 正交地在每条 Bash/Write/Edit 上跑,与阶段无关。

**回退边(有界 ≤3):** review→implement(review-fix)、review→autoplan(选项C:改 SC/scope → 主干复审)、autoplan 重跑(taste/Decision-Audit 否决)。共享一个全局上限。
