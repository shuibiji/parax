# Design: SF 评审管线 = gstack「角色→方法论」版（generator 落地）+ BDD/TDD 增量

**Author:** wjq  **Created:** 2026-06-19
**Supersedes:** wjq-main-553283-design-20260613-001315.md（评审系三 skill 对齐 gstack，本稿是其完整化）
**Type:** refactor
**Session:** review 系完整照抄收尾——8 个角色概念全部 resolver 化 + 闭环 + 修现状 5 问

---

## Problem & Direction

- **Problem:** SF 要忠实照抄 gstack 的 review 方法论，但前几轮抄成了「inline 散文塞进每个评审模板」，导致：①同一件事（怎么调 codex）出现 3 套互相矛盾的写法（drift）；②gstack 用 resolver 共享的段落，SF 抄成了 N 份重复；③有的概念（codex-doc-review）根本没落到非代码路径；④对抗审查在 review 里排到了裁决之后，发现进不了 verdict。根因是没认清 gstack 的真实形制。

- **Direction（一句话）：** SF 评审管线 = gstack 管线，把 gstack 的「角色/persona」抽象拆成**方法论**，以 **SF generator（`scripts/generators/*.ts` + `{{占位符}}`）** 落地——这正是 gstack 自己的形制（resolver），所以是「抄对」不是「重构」。**唯一区别**：SF 额外加了 `bdd`/`scenarios` 和 `tdd`/`implement` 两条我们独有的写代码前/中流程。

- **Direction verification（源 + 实据）：**
  - gstack clone 在 `/tmp/gstack-verify`（`github.com/garrytan/gstack`，shallow）。
  - 用户点名的 8 个里，`plan-ceo-review`/`plan-eng-review`/`autoplan`/`review` 是**顶层 skill 目录**；`adversarial-review`/`codex-plan-review`/`codex-doc-review`/`design-outside-voices` **没有同名 skill**，全是 `scripts/resolvers/review.ts`（+`review-army.ts`）里的**函数**，生成 markdown 段落，build 时注入 skill 模板的 `{{占位符}}`。
  - **复用实据（这是「为什么做成 generator」的决定性证据）：** `{{CODEX_PLAN_REVIEW}}`（Outside Voice）被 **6 个**评审 skill 注入；`{{ADVERSARIAL_STEP}}`、`{{REVIEW_ARMY}}` 各被 review + ship **2 个** skill 注入。gstack 做成 resolver 就是为了不抄 6 份、不各自漂移。
  - SF 已有同款机制：`scripts/generators/` + `{{占位符}}`，且已用于 `{{CONFIDENCE_CALIBRATION}}`、`{{OUTSIDE_VOICE}}` 等。

---

## Premises

- ✅ confirmed（用户拍板）：这 4+ 段在 SF 做成 generator（占位符注入），不 inline。源：本会话用户明确「对，做成 generator」。
- ✅ confirmed：gstack 的这些是 resolver 函数不是 skill。源：`scripts/resolvers/review.ts` 16 个 `export function`、`index.ts` RESOLVERS 注册表、6:2:2 复用实据。
- ✅ confirmed：「抄对」= resolver 化；inline 反而是「抄错」（gstack 不 inline）。源：复用实据 + SF 已踩到的 drift。
- ✅ confirmed：SF 独有增量 = bdd/scenarios + tdd/implement；gstack 无独立 implement skill，写代码靠 `ship/` + `testing.ts` + frontmatter `triggers:` 自动触发。源：gstack 目录无 implement；`ship/SKILL.md` frontmatter `triggers: [ship it, create a pr...]` + “Proactively invoke”。
- ✅ confirmed：review 之后的流程（ship/land-and-deploy/PR）**不要**。源：用户「review 之后的流程不要」。
- ⚠️ revised：用户原话点名「8 个角色」，实际 gstack 里 codex-plan-review 与 design-outside-voices 指向**同一个** `generateCodexPlanReview`（"Outside Voice — Independent Plan Challenge"）；名字是模糊概念，不 1:1。落地按真实函数走，不按名字凑数。

---

## Evidence Trail

| Claim | Source | Level | Known Issues |
|-------|--------|-------|--------------|
| 4 概念是 resolver 非 skill | `review.ts:472/613/743` + `review-army.ts:233`；`index.ts:71-86` 注册 | L1（读源码） | 名字与函数非 1:1 |
| Outside Voice 被 6 skill 共用 | `grep {{CODEX_PLAN_REVIEW}}`：plan-ceo/eng/devex/design-review + design-consultation + design-review | L1 | — |
| Adversarial/ReviewArmy 被 review+ship 共用 | `grep {{ADVERSARIAL_STEP}}/{{REVIEW_ARMY}}`：review/SKILL + ship/sections | L1 | — |
| SF 有同款 generator 机制 | `scripts/generators/index.ts` RESOLVERS（14 键，含 OUTSIDE_VOICE/CONFIDENCE_CALIBRATION） | L1 | OUTSIDE_VOICE 内容是坏的（见下） |
| gstack 写代码无独立 skill，靠 ship+triggers | gstack 目录无 implement；`ship/SKILL.md` frontmatter triggers + “Proactively invoke” | L1 | SF 选择保留独立 gated implement（刻意不同） |
| 官方三件套有效 | Claude Skill Best Practices — Workflows and feedback loops（checklist copy-and-check-off / MUST / 裁决前闸） | L2（官方文档） | 仍是 LLM 指令，非机器强制，需真跑测 |
| confidence 校准已是 gstack resolver | `scripts/resolvers/confidence.ts`（含 1539 pre-emit gate） | L1 | SF 已抄为 gen-confidence ✓ |

---

## Approaches Considered

- **Option A（选中）：** 把 gstack review 系 resolver 逐个移植成 SF generator（`scripts/generators/gen-*.ts`），bash 调用改 SF 纯 TS bin，剥 gstack 命名；评审 skill 模板用 `{{占位符}}` 注入；官方三件套写进 checklist 段。
  - source：gstack resolver 形制；SF 已有 generator 机制。
  - 优点：一份源多注入，drift 由构造消除；非代码路径补上 codex-doc-review；忠实 gstack。
  - known issues：generator 数量增加（~6 个新文件），build 期注入点要逐一接对。

- **Option B（弃）：** inline 抄进每个模板，以后再抽。
  - known issues：gstack 不 inline；4-5 份重复；已踩 drift 会重现。用户已否。

**Selected: A** — gstack 本身 resolver 形制，做成 generator 才是「抄对」。

---

## What We Discussed —— gstack→SF 完整映射（本设计的肉）

### 一、gstack review 系 resolver 全清单 → SF 落点

| gstack resolver 函数（文件:行） | 生成的方法论段 | gstack 注入对象 | **SF 新 generator** | **SF 注入对象** |
|---|---|---|---|---|
| `generateAdversarialStep`（review.ts:472） | Adversarial review (always-on)：Claude 子代理 + codex challenge + codex structured(≥200) + cross-model synthesis + persist | review, ship | `gen-adversarial-step.ts` → `{{ADVERSARIAL_STEP}}` | **review**（代码路径），**scenarios**（场景双声复用） |
| `generateReviewArmy`（review-army.ts:233） | Review Army — Specialist Dispatch：并行专家子代理 + 自适应门控 + findings merge + red-team | review, ship | `gen-review-army.ts` → `{{REVIEW_ARMY}}`（**可选/二期**，见 Open Q） | review（重型对抗，二期） |
| `generateCodexPlanReview`（review.ts:613） | Outside Voice — Independent Plan Challenge：codex 独立挑战计划 | 6 个 plan/design review skill | **改造现有** `OUTSIDE_VOICE`（gen 化）→ `{{OUTSIDE_VOICE}}` | **plan-review、eng-review** |
| `generateCodexDocReview`（review.ts:743） | Codex Documentation Review：codex 审文档产物 | document-release | `gen-codex-doc-review.ts` → `{{CODEX_DOC_REVIEW}}` | **review 非代码路径(Step 2-doc)**，**plan-review 非代码** ← 补缺口 C |
| `generateCodexSecondOpinion`（review.ts:321） | Cross-Model Second Opinion | office-hours | 折入 adversarial/outside-voice 的 cross-model synthesis 小节，不单列 | （随宿主） |
| `generateScopeDrift`（review.ts:430） | Scope Drift Detection：实现是否超出计划范围 | review/ship | `gen-scope-drift.ts` → `{{SCOPE_DRIFT}}` | **review**（代码路径） |
| `generateAntiShortcutClause`（review.ts:204） | 反偷懒条款（禁绕过检查/删测试凑绿） | 多 skill | `gen-anti-shortcut.ts` → `{{ANTI_SHORTCUT}}` | review、implement、scenarios |
| `generateSpecReviewLoop`（review.ts:208） | Spec Review Loop：派子代理审→修→再派→持久化指标 | spec | 折入 scenarios 的对抗循环（SF 已有 max-3-cycle 雏形），不单列 | （scenarios） |
| `generateConfidenceCalibration`（confidence.ts） | 信心 1-10 + pre-emit 引用闸 | review 系 | 已有 `gen-confidence.ts` → `{{CONFIDENCE_CALIBRATION}}` ✓ | review、eng-review、plan-review |

> 注：`generateReviewDashboard`/`generatePlanFileReviewReport`/`generateExitPlanModeGate`/`generatePlanCompletionAudit*`/`generateCrossReviewDedup` 是 gstack 特有的产物/门禁形态，SF 已有等价物（decisions.jsonl + phase-gate + AskUserQuestion gate），**不照搬**，只在 Open Questions 记录差异。

### 二、SF 评审 skill 注入矩阵（哪个 skill 注入哪些 generator）

| SF skill | 注入的 generator（含新增） |
|---|---|
| **plan-review** | `{{OUTSIDE_VOICE}}`(改造)、`{{CONFIDENCE_CALIBRATION}}`、`{{CODEX_DOC_REVIEW}}`(非代码分支)、`{{CODE_LOG}}` |
| **eng-review** | `{{OUTSIDE_VOICE}}`(改造)、`{{CONFIDENCE_CALIBRATION}}`、`{{CODE_LOG}}` |
| **review** | `{{ADVERSARIAL_STEP}}`(新)、`{{SCOPE_DRIFT}}`(新)、`{{CODEX_DOC_REVIEW}}`(新，非代码 Step 2-doc)、`{{ANTI_SHORTCUT}}`(新)、`{{CONFIDENCE_CALIBRATION}}`、`{{CODE_LOG}}` |
| **scenarios** | `{{ADVERSARIAL_STEP}}`(复用，场景双声)、`{{ANTI_SHORTCUT}}`(新) |
| **implement** | `{{ANTI_SHORTCUT}}`(新)；TDD 走 `/tdd` skill |
| **autoplan** | 合成 decisions.jsonl，调子评审；codex 调用统一走 bin（修断契约） |

### 三、ts+bash → 纯 ts 的转换规则（移植 resolver 时逐条照做）

gstack resolver 散文里嵌的是 bash + gstack 专属 bin。SF 纯 TS，移植时：

1. **命令替换**：`~/.claude/skills/gstack/bin/gstack-xxx` → `bun ${CLAUDE_PLUGIN_ROOT}/bin/xxx.ts`。
2. **codex 调用统一**：所有 `Skill tool: skill=codex` / gstack codex bin → SF `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run <review|challenge>`。**这是唯一权威调法**，灭掉现状 3 套矛盾。
3. **探活降级**：gstack 的 `CODEX_MODE: ready` 判断 → SF `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts probe` → 不可用则 single-voice 不阻断。
4. **持久化**：gstack 的 review-log/timeline bash → SF `bun ${CLAUDE_PLUGIN_ROOT}/bin/decisions.ts log <plan-dir> <type> <status>`。
5. **命名/注释剥离**：散文里 `gstack`/`GSTACK REVIEW REPORT`/gstack 专属路径 → SF 术语（`decisions.jsonl`、SF 产物名）；generator 的 TSDoc 注释**不得**出现 gstack 字样（CLAUDE.md COMMENT_BANS 机器强制）。

### 四、官方三件套（Claude Skill Best Practices — Workflows and feedback loops）

落到**每个**评审 skill 的 checklist 段，gstack resolver 本身已部分体现，SF 要补全：

1. **checklist copy-and-check-off**：审查清单前置「**Copy this checklist into your response and tick each box.**」，强制逐项打勾。
2. **MUST 强措辞**：关键步骤 `MUST cite file:line` / `MUST read the applicable checklist` / `MUST NOT proceed with any box unticked`。
3. **裁决前反馈闸（blocking gate）**：进 verdict 前一道「全部打勾才放行，否则回退补完」；未打勾不准裁决。
- 诚实边界：仍是 LLM 指令非机器强制，最终需「Tested with real usage」（真跑测）；但比「靠自觉」可靠性显著提升。

### 五、本次要修的现状 5 问（都被上面方案覆盖）

| # | 现状问题 | 修法 |
|---|---|---|
| A | `review` 对抗审查排在 Step 4 裁决+落盘之后，发现进不了 verdict；且有重复「Step 4」标题 | `{{ADVERSARIAL_STEP}}` 注入点移到**裁决前**；修重复编号 |
| B | `OUTSIDE_VOICE` resolver 仍写 `Skill tool: skill=codex`（已删 skill）；autoplan/scenarios 同样断契约 | 改造为 `bun codex.ts run`；三处统一 |
| C | 非代码路径（review Step 2-doc）无任何 codex/外部声 | 注入 `{{CODEX_DOC_REVIEW}}` |
| D | 无 `{{ADVERSARIAL_STEP}}` generator，3-pass 全 inline 在 review | 抽成 generator |
| E | 同一 codex 调法 3 套互相矛盾（drift） | 转换规则 #2 统一为单一权威调法 |

---

## Success Criteria

- **SC-1**: gstack review 系每个被复用的 resolver（adversarial-step、outside-voice、codex-doc-review、scope-drift、anti-shortcut）在 SF 有对应 `gen-*.ts`，注入矩阵（§二）全部接通，`bun scripts/build-skills.ts` 重建后 `{{占位符}}` 无残留。
- **SC-2**: 全仓 codex 调用只有一种写法 `bun ${CLAUDE_PLUGIN_ROOT}/bin/codex.ts run <mode>`；`grep -rn "skill=codex" skills/` 零命中。
- **SC-3**: `review` 的对抗审查（`{{ADVERSARIAL_STEP}}`）在裁决闸**之前**；无重复 Step 标题；BLOCKED 不写 review 文件的语义保留。
- **SC-4**: 非代码路径（review Step 2-doc、plan-review 非代码分支）注入 `{{CODEX_DOC_REVIEW}}`，有外部声。
- **SC-5**: 每个评审 skill 的 checklist 段含官方三件套（copy-and-check-off + MUST + 裁决前 blocking gate）。
- **SC-6**: implement 保留 gated（需 phase-gate 过）+ 消费上游产物（plan.md/decisions/eng-review/scenarios）+ 代码路径走 `/tdd`；非代码路径直接产出。
- **SC-7**: 所有新 generator 的 TSDoc 注释无 gstack/外部项目名/历史痕迹/规格编号（COMMENT_BANS 通过）。
- **SC-8**: `bun test` 全绿（基线待跑），`bun scripts/repo-check.ts` 通过，e2e 闭环断言通过。
- **SC-9**: 输出一张**新**全管线流程图，标出 generator 注入点 + decisions.jsonl 闭环。

## Constraints

- **C1**: review 之后的流程（ship/land/deploy/PR）不做；`{{REVIEW_ARMY}}`、`generateReviewDashboard` 等 gstack 特有形态不照搬（SF 已有 decisions+phase-gate 等价物）。
- **C2**: 不参考 tailor 的设计/实现；外部对照只认 gstack 原文（已 clone）。
- **C3**: 纯 TS；gstack bash 一律转 `bun .../bin/*.ts`。注释中文详尽、无 gstack 痕迹（CLAUDE.md 规约，curly:all，top-down 函数序）。
- **C4**: 不改 SF 已稳定的产物模型（decisions.jsonl schema、phase-gate 契约、plan-id 格式）；本次只加 generator + 改注入点 + 修 5 问。
- **C5**: 先出设计（本稿），**不写代码**；动手前按 SF 流程走（plan-review/autoplan 评审本设计）。

## Dependencies

- gstack clone `/tmp/gstack-verify` 在本机可读（移植期需逐段读源）。看完可 `rm -rf` 回滚。
- `bun bin/codex.ts` probe/run 已实现（探活/降级/JSONL 解析在 `lib/codex.ts`）——是所有 outside-voice/adversarial generator 的运行时底座。
- `bun bin/decisions.ts log`、`phase-gate.ts`、`scripts/build-skills.ts` 已实现（闭环底座）。

## Open Questions

- **OQ-1（Review Army 二期？）**：`{{REVIEW_ARMY}}`（并行专家子代理 + 自适应命中率门控）是 gstack 最重的对抗机制，依赖 `gstack-specialist-stats` 统计底座。SF 一期先上 `{{ADVERSARIAL_STEP}}`（单 Claude 子代理 + codex 双声）够用；review-army 留二期，待真需求触发。需用户拍板一期是否纳入。
- **OQ-2（Spec Review Loop 归并）**：gstack `generateSpecReviewLoop`（派子代理审→修→再派→持久化指标）与 SF scenarios 现有 max-3-cycle 对抗循环重叠。建议折入 scenarios 不单列 generator；待确认。
- **OQ-3（autoplan 怎么消费新声）**：autoplan 合成时读 decisions.jsonl，新增的 adversarial/outside-voice 发现是否要进 autoplan 汇总表？建议进（cross-model section），待确认。
- **OQ-4（main 未推送）**：当前 main 比 origin/main 领先若干提交未推送；本设计落地后是否一起推、何时推，待用户授权。

---

## Next

`/tailor-autoplan` 评审本设计（plan-review 视角校方向/前提/范围），再 `/tailor-case` 设计验收场景，再 `/tailor-execute` 落地。

---

# 实现落地记录（2026-06-19）

## 落地的 generator（10 个新建/改造）
scope-drift · anti-shortcut · adversarial-step · outside-voice（改造坏的 OUTSIDE_VOICE）·
codex-doc-review · plan-completion-audit · review-dashboard · spec-review-loop ·
cross-review-dedup · review-army。底座新增 `bin/specialist-stats.ts` + `specialist-stats.jsonl`。

## 实现中对原设计的订正（读源码 + 自检得出，非原计划）
1. **eng-review = 计划文档评审，不碰 diff。** 原计划想给 eng-review 注 scope-drift，错；gstack
   的 plan-eng-review 不注入 SCOPE_DRIFT/ADVERSARIAL/REVIEW_ARMY（那些只给 review/ship）。
   eng-review 由 8 维代码审计 → gstack 真·四维（Architecture/Code quality/Test/Performance），
   剥掉 5 个错位代码步骤，1169→425 行，清 39 处 gstack 正文泄漏。
2. **adversarial-step / review-army / scope-drift / plan-completion-audit / cross-review-dedup
   只进 /review**（都需要 diff）。
3. **cross-review-dedup 改读结构化台账**：`decisions.jsonl` 支持 `findings[]`，每条记录
   `fingerprint/action/file`；只用 `action:"skipped"` 且相关文件未变的发现做未来压制。
   `fixed/auto-fixed` 只作审计记录，后续评审必须可重新检查。
4. **review-army 复用 SF 现有 `references/` 6 个 checklist** 当并行专家，不新造 8 个文件。
5. **不抄**：ExitPlanModeGate（SF 用 decisions.jsonl+phase-gate）、GSTACK REVIEW REPORT 格式、
   CodexSecondOpinion（折入 cross-model synthesis）、BenefitsFrom。

## 新全管线流程图（generator 注入点 + decisions.jsonl 闭环）

```
  /plan ──writes──> plan.md (frozen)
    └ inject: OUTSIDE_VOICE(可选计划自检)

  ┌─────────────── 计划评审（写代码前） ───────────────┐
  │ /plan-review (总是)        /eng-review (有代码才跑)   │
  │  inject:                    inject:                   │
  │   SPEC?  no                  SPEC_REVIEW_LOOP         │
  │   OUTSIDE_VOICE              四维(Arch/CQ/Test/Perf)  │
  │   CONFIDENCE                 OUTSIDE_VOICE            │
  │   ANTI_SHORTCUT             CONFIDENCE/ANTI_SHORTCUT  │
  │   裁决闸(MUST+checklist)     REVIEW_DASHBOARD         │
  │      │                          │                    │
  │      └── decisions.ts log ◄──────┘                   │
  │            (clean|issues + optional findings[])       │
  └────────────────────┬─────────────────────────────────┘
                       │
                  /autoplan  ── 读 decisions.jsonl 合成 ── 用户拍板
                       │            (codex 第二声: bun codex.ts run)
                       │            decisions.ts log 子评审(via=autoplan)
                       ▼
            ┌── phase-gate.ts scenarios ──┐   读 decisions.jsonl
            │   plan-review=clean          │   → PASS 才放行
            ▼
       /scenarios ── 4 组场景 + 双声对抗 + 完成闸(copy-tick+MUST)
                       │
                       ▼
            ┌── phase-gate.ts implement ──┐   读 decisions.jsonl
            ▼
       /implement ── 消费 plan/eng-review/scenarios ── TDD(/tdd)
            inject: ANTI_SHORTCUT          ── tagged [plan-id] commits
                       │
                       ▼
       /review (写代码后)
         inject(代码路径,裁决前全跑):
           SCOPE_DRIFT → PLAN_COMPLETION_AUDIT → CROSS_REVIEW_DEDUP
           → Step2 审计(references/ 6 checklist, copy-tick+MUST)
           → ADVERSARIAL_STEP(Claude 子代理 + codex 双声)
           → REVIEW_ARMY(大 diff: 并行专家 + specialist-stats 门控)
           → ANTI_SHORTCUT → 裁决闸 → 写 review-*.md
           非代码路径: CODEX_DOC_REVIEW(产物外部声)
         inject: CONFIDENCE / REVIEW_DASHBOARD / CODE_LOG
           │
           └── decisions.ts log review (clean=APPROVE, findings[]=actions) ──┐
                                                          │
   闭环: 所有评审 → decisions.jsonl ◄── phase-gate 读 ────┘
         specialist-stats.jsonl ◄── review-army 回写命中率(自适应门控自我学习)
```

## 闭环验证
- 写侧：plan-review/eng-review/autoplan/review 各自 `decisions.ts log`。
- 读侧：phase-gate.ts(scenarios/implement 前)+ autoplan 合成 + review-dashboard 全读 decisions.jsonl。
- 自学习：review-army 回写 specialist-stats.jsonl，下次评审据命中率门控。
- 基线：247 测试全绿(含新 specialist-stats 7 例)，全仓零 gstack 泄漏，未提交。
