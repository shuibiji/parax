# gstack 忠实重抄计划

> 起因:多轮排查发现 SF 有一批"读懂 gstack 业务后自己推理造出来、gstack 实际没有"的东西
> (已确认:`phase-gate.ts` 硬门;疑似:`select-checklists.ts`、`checklist-stats.ts`、
> `status` 枚举里的 `skipped`/`autoplan-voices`)。用户裁定:**砍掉错误推理的,照 gstack 重抄。**

## 铁律(每一步都受约束,违反即停)

1. **抄机制,不抄字面**:抄的是"一个 skill 跑完写什么产物 / 消费什么产物 / 读写衔接逻辑",
   产物结构大致对齐即可。产物名 SF 可不同;字段名用 SF 既有的。
2. **gstack 有、SF 用得上 → 抄;SF 没有的业务(如评分 quality_score 的 CEO scope 那套)→ 不抄;
   枚举状态先验适用性再抄,不乱造。**
3. **写一处先读一处 gstack 真源码**(`/tmp/gstack-study`,github garrytan/gstack),照着写,
   绝不"知道大概业务就推理一版"。
4. **做一个抄一个**:抄一个点 → 给用户看 → 认可 → 下一个。不一次铺一堆。
5. **脚本化往后放**:先把机制抄对、确认无误;之后才谈"哪些 LLM 判断能抽成脚本"。
   抄的阶段不掺脚本化。
6. **动核心代码 / 不可逆动作前**:说人话报"动哪、多大、为什么",等点头。

## 执行节奏(用户定的）

```
1. 计划落盘(本文件)
2. 重新完整梳理一遍 gstack 业务逻辑(从源码重读,不依赖此前零碎结论)
3. 砍掉错误推理造的东西(逐个确认是自造 → 砍)
4. 照 gstack 重抄(写一处读一处,做一个抄一个)
5. 抄完一段 → 再梳理验证没抄错 → 下一段
6. 全部抄完确认无误 → 才谈脚本化抽取
```

## 第 2 步产物:gstack 业务逻辑全景

> 全部来自 clone 源码 `/tmp/gstack-study`,带 file:line,可逐条核对。
> 范围:SF 管线相关的细抠;SF 没有的(office-hours/spec/ship 等)只记其链上位置与产物,防脱节。

### 2.1 数据布局(产物落哪)

- 状态根 `~/.gstack/projects/<slug>/`(`bin/gstack-paths`)。
- **项目级**(跨 plan/branch 共享):`learnings.jsonl` · `timeline.jsonl` · `decisions.jsonl` · `question-log.jsonl`。
- **分支级**:`$BRANCH-reviews.jsonl` ← **评审判决账本,本次核心**。
- **散 md 产物**:`ceo-plans/*.md` · `*-design-*.md` · `*-$BRANCH-ceo-handoff-*.md` ·
  `*-test-plan-*.md` · `checkpoints/*.md` · `retros/*.md`。
- **tasks 账本**:`tasks-<phase>-<dt>.jsonl`(各评审产出,autoplan 聚合)。

### 2.2 整条链(骨架 — 含 SF 没有的,防脱节)

```
office-hours(SF无)  → 产出 design doc(*-design-*.md) + ceo-handoff   [开头有 HARD GATE:只准产出设计文档,禁写码]
  spec(SF无)        → 产出 GitHub issue / backlog spec
    ↓ design doc 作为下游 source of truth
plan 系评审(SF: plan-review/eng-review 对应):
  /plan-ceo-review   读 design doc → 写 ceo-plans/*.md + review-log 一条 + decision-log
  /plan-eng-review   读 plan 文件  → 写 test-plan md + tasks jsonl + review-log 一条
  /plan-design-review(SF无,UI 用)
  /plan-devex-review (SF无,DX 用)
  /autoplan          inline 重跑上面几个 review + 双声 + 聚合 tasks + 批准后补写 review-log(via:autoplan)
    ↓
implementation(gstack 无独立 skill,直接写码)
    ↓
/review(SF: review 对应)  读 branch diff → 写 review-log 一条(skill:review)
    ↓
/ship(SF无)  读 $BRANCH-reviews.jsonl → readiness dashboard(软提醒,never block)→ 自己再跑一遍 review → 开 PR
```

### 2.3 写侧:每个评审跑完写什么(SF 要抄的核心)

- **机制**:每个评审 skill 末尾有 `## Review Log` 段,**ALWAYS RUN** → 调 `gstack-review-log '{...}'`
  往 `$BRANCH-reviews.jsonl` 追加**一条**判决记录。**单独跑就写,不依赖 autoplan。**
  - ceo:`plan-ceo-review/sections/review-sections.md:598-623`
  - eng:`plan-eng-review/sections/review-sections.md:654-679`
  - review(代码):`review/SKILL.md.tmpl:273-291`
- **记录形状**:`{skill, timestamp, status, <各评审专属计数字段>, commit}`。`skill` 字段值=评审名。
- **额外产物**(SF 大多没有,不抄):eng 还写 test-plan md(`:282-292`)+ tasks jsonl(`:585-595`);
  ceo 还写第二条 `gstack-decision-log`(`:610`)。

### 2.4 消费侧:谁读这个 jsonl

- **`gstack-review-read`(唯一读脚本,全文 12 行)**:`cat $BRANCH-reviews.jsonl` + 读 `skip_eng_review` 配置 + 读 HEAD。**纯读纯打印,无判断、无退出码拦阻。**
- **`/ship`**(`ship/SKILL.md.tmpl:86-100`):把上面读出的内容做成 **Review Readiness Dashboard**,
  判 CLEARED/NOT CLEARED(`review-sections.md:665-669`:7 天内有 eng status=clean,或 skip_eng_review=true)。
  **NOT CLEARED 也只打印提醒,`do NOT block`、`never block`,继续走。**
- **autoplan**:不靠 jsonl 判过没过,它 inline 重读 plan 文件重跑评审 + 聚合 tasks jsonl。

### 2.5 关键结论(直接定本次方向)

1. **gstack 无任何 gate/phase/block 脚本**(`ls bin/ | grep gate` = 空)。"把关"完全靠 `/ship` 的
   dashboard 用人话提醒,可被 `skip_eng_review` 配置关掉,且 `never block`。
   → **SF 的 `phase-gate.ts`(exit 1 硬拦 scenarios/implement)在 gstack 无对应物 = SF 自造。**
2. gstack 确实用 "gate" 一词,但指的是 **office-hours 的 `HARD GATE`(`:68`:约束 LLM 自己"只准产出设计文档、禁写码")**——是 skill 内对自身行为的约束,**不是**读账本拦下一个 skill。性质与 phase-gate 完全不同。
3. **status 枚举真值 = `clean` / `issues_found`(≈`issues_open`,gstack 自身两词混用)**。
   评审"没跑"用**记录缺失 + dashboard 7 天窗口**表达,**不是** `status:skipped`。
   无 `status:autoplan-voices`——`autoplan-voices` 是 `skill`(type)字段的值,status 照填 clean。
   → SF 的 `skipped`(悬空)、`autoplan-voices`(占 status)两个值在 gstack 无依据。

## 重要纠正(读构建产物后推翻的前期错判)

**"SF 评审不自写 jsonl、只有 autoplan 写" —— 这个贯穿多轮的判断是错的。**
真相(skills/plan-review/SKILL.md:476、eng-review/SKILL.md:619,构建产物核实):
- 三个评审模板都有 `{{CODE_LOG}}`(plan-review.tmpl:229 / eng-review:326 / review:217),
  展开成"### Persist decision:写完 verdict 后 log 机器记录" → **单独跑就自写 jsonl**。
- autoplan 调度时,子代理 prompt"只写 verdict 文件"抑制自写,autoplan 改写 `via:"autoplan"`。
- **这正是 gstack 模型**(单独自写无 via;autoplan 写带 via)。**SF 此处本就 gstack-faithful,无需改。**
- 错因:前期 grep `.tmpl` 字面找 `reviews.ts log` 没命中(命令来自宏展开),没读构建产物就下结论。

## 待砍清单(每条砍前必须再次对 gstack 源码确认)

| SF 物件 | 复核结论 | gstack 对应 | 处置 |
|---|---|---|---|
| `phase-gate.ts` 硬门 | **真自造** | gstack 无 gate 脚本;ship dashboard 软提醒不拦 | ✅ 已砍(eefaafa+34596b8) |
| 评审自写 jsonl | **本就对**(上方纠正) | gstack 评审自写 | 不动 |
| `status:"skipped"` | 无模板真写它(在用的 skipped 是 finding action) | gstack 无 skipped status,用记录缺失表达没跑 | ✅ 已删(7065487) |
| `status:"autoplan-voices"` | autoplan 写 type+status 同值;gstack 只 type 用此名 | gstack status 照填 clean,靠 skill 名区分审计 | 待办(D):随 autoplan 重抄一起 |
| `checklist-stats.ts` | **忠实拷贝**(读核实),非抄歪 | `bin/gstack-specialist-stats`(逻辑逐行一致,仅 specialist→checklist 改名) | 不动 |
| `select-checklists.ts` | **gstack 机制的脚本化**,非自造 | gstack 选择在 review skill 内由 LLM 按 scope+stats 做;SF 抽成确定性脚本(对齐 script-first) | 不动 |

## 核查总结(读 gstack 源码后)

本会话把"疑似 SF 自造"的几项逐个对 gstack 源码核实,结论:
- **真自造(无 gstack 依据)= 仅 `phase-gate.ts` 硬门** → 已砍。
- **其余全是忠实的**:评审自写 jsonl(我误判)、checklist-stats(逐行拷贝 specialist-stats)、
  select-checklists(gstack LLM 选择的脚本化)、status clean/issues_found 枚举。
- 教训:多处"疑似自造"实为我前期没读 gstack 源码的误判。**核查必须读源码,不凭印象。**

剩余真待办:**D — status:autoplan-voices**(随 autoplan 重抄处理)。

## autoplan 对齐 gstack inline(用户已拍板:要 auto-decide)

用户确认:autoplan 改成 gstack 的"自动拍板"模型(inline 跑评审 + 6 决策原则 auto-decide,
不派子代理做主评审、不留 per-review verdict 文件)。

**gstack→SF 映射(SF 只有 plan-review/eng-review,无 CEO/Design/DX):**
| gstack autoplan 段 | SF 适配 |
|---|---|
| 6 Decision Principles | 照抄(通用),tiebreaker 改 plan-review/eng-review 两相 |
| Decision Classification(Mechanical/Taste/User Challenge) | 照抄 |
| What Auto-Decide Means | 照抄,引用改 SF 段名 |
| Phase 0:载入 skill + skip-list | 载入 SF plan-review/eng-review;skip-list 改 SF 段名(Preamble/CODE_LOG/Completion Status) |
| Phase 0.5 codex preflight | 复用 SF `codex.ts probe`(SF 已有) |
| Phase 1 CEO | → SF **plan-review** inline + auto-decide + 双声 |
| Phase 2 Design | **删**(SF 无 UI 评审) |
| Phase 3 Eng | → SF **eng-review** inline(仅 code)+ auto-decide + 双声 |
| Phase 3.5 DX | **删**(SF 无 DX 评审) |
| Decision Audit Trail | 照抄,写进 plan 文件 |
| Pre-Gate Verification | 照抄,清单改 SF 两相 |
| Phase 4 Final Gate | 照抄(taste + user challenge) |
| Completion: Write Review Logs | 照抄;**status:autoplan-voices→clean/issues_found(修 D)** |

**执行顺序(做一个抄一个,每段标注 照抄/SF适配)**:
1. 基础框架(6 原则 + 分类 + auto-decide 定义)
2. Phase 0(载入 + skip-list)+ Phase 0.5(codex)
3. Phase 1(plan-review inline)
4. Phase 2(eng-review inline,仅 code)
5. Decision Audit Trail + Pre-Gate 校验
6. Final Gate
7. Completion logs(含修 D)
8. build + repo-check + e2e + commit

**保留的 SF 现状**:双声机制(SF 已有 codex+subagent);standalone plan-review/eng-review
仍自写 verdict + jsonl(不受影响,只有"经 autoplan"这条路改成 inline)。

## 诚实边界

- SF 有 phase-gate 这道硬门,本是 SF "比 gstack 更严(enforcement-over-docs)" 的取向。
  砍它 = 放弃这道强约束,SF 退回 gstack 那种"靠自觉 + 软提醒"。**这是产品取向决定,
  非纯技术对齐**,需用户明确拍板,不由"对齐 gstack"自动推出。
- SF 无 `/ship`。gstack 的"软提醒不拦"有 ship 在落地前兜底重跑;SF 砍硬门后无此兜底。
  这个结构缺口在第 3 步处置时必须摆给用户。
