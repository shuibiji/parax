# 还缺什么 · 按优先级

2026-07-28 整理。数字都是当场查的，标了出处；查不准的标"待核"，不拿它下结论。

**已完成的不在此列**（见 `.notes/gstack-alignment-audit.md`）。

---

## P0 —— 花钱之前必须先有的

### 0.1 评测结果存储与查看（`eval-store` + 6 个命令）

**为什么最优先**：现在跑完一次付费用例，结果只在 stderr 打一行就没了。
今天 $4.107 那次 autoplan 串跑的数据，除了贴在对话里，**哪儿都没存**，
没法跟下次比、没法看趋势。不修这个，后面每一次付费跑的钱都留不下东西。

| gstack 有 | 行数 | parax |
|---|---|---|
| `test/helpers/eval-store.ts` | 786 | 无 |
| `scripts/eval-list.ts` | 117 | 无 |
| `scripts/eval-compare.ts` | 97 | 无 |
| `scripts/eval-summary.ts` | 188 | 无 |
| `scripts/eval-watch.ts` | 172 | 无 |
| `scripts/eval-select.ts` | 86 | 无 |

命令入口对比：gstack 21 个（含 `eval:bg` `eval:list` `eval:compare` `eval:summary`
`eval:watch` `eval:select`），parax 5 个（`test` `test:gate` `test:periodic`
`test:codex` `test:select`）。

**做法**：先读完 gstack 那 786 行 + 5 个脚本，再动手。不照名字猜。

---

## P1 —— 免费，最可能藏着真缺陷

### 1.1 动态构建：44 个生成器，30 个零测试

这些生成器造出 19 个技能全部 13308 行散文。今天查出的退出闸零测试
（`gen-exit-plan-mode-gate.ts`）就是这 30 个里的一个，**是查别的事顺手撞上的**。

零测试清单（当场查的）：
```
gen-anti-shortcut  gen-base-branch-detect  gen-benefits-from
gen-capture-learnings  gen-co-author-trailer  gen-codegraph-probe
gen-confidence-calibration  gen-counter-evidence  gen-plan-question-format
gen-plan-sections  gen-prior-learnings  gen-review-adversarial-step
gen-review-completion-audit  gen-review-scope-drift  gen-review-suppressions
gen-test-failure-triage
preamble/: gen-completeness  gen-completion-status  gen-confusion-protocol
gen-context-health  gen-explain-prompt  gen-first-run-guidance  gen-plan-mode
gen-preamble-bash  gen-question-tuning  gen-search-before-building
gen-slug-setup  gen-upgrade-check  gen-voice-directive  gen-writing-style
```

**两边的组织方式不同**（已查实，别按文件名配对）：
- 顶层：gstack **按领域分文件**（`review.ts` / `learnings.ts` / `testing.ts`…22 个），
  parax **一个生成器一个文件**（26 个）
- preamble 层：一一对应，只差前缀（`generate-` vs `gen-`）。
  11 个同名、13 个只有 gstack、6 个只有 parax

**已比完 1 个**：`preamble-bash`（gstack 139 行 / parax 106 行）。
差异里遥测、gbrain、Conductor、检查点、仓库模式、vendored、SKILL_PREFIX、
MODEL_OVERLAY 回显 —— **parax 全无这些业务，不算缺口**（当场查过 scripts/ bin/
skills/ hosts/ 全无相关字样）。
`_SESSIONS` 那段 gstack 自己是死代码（07-26 子代理查实），**没抄是对的**。
**唯一存疑**：gstack 开场白会自动加载经验库（>5 条就自动搜 3 条喂给模型，
`generate-preamble-bash.ts:84-93`），parax 开场白不做 —— 而 parax **有**经验库
（`gen-prior-learnings.ts`）。是不是缺口要再查它在别处做没做。**标【未核】**。

**还剩 43 个没比。**

### 1.2 读完 gstack 剩下的测试

166 个需比对的里，**约 140 个只读过 `@fileoverview` 一两句**。
今天读完一个（`claude-pty-runner.ts` 2213 行）就查出一个真缺口 + 推翻我两个错判。

已知未读的重点：
- `claude-pty-runner.unit.test.ts` 1064 行（本体已读完）
- 10 个防泄密测试（只读过 `redact-engine`）
- `llm-judge.ts` 321 行 + `llm-judge-recommendation.test.ts` 185 行

### 1.3 骨架层：gstack 有而 parax 没有的助手

当场查的（`test/helpers/` 下）：

| 助手 | parax | 说明 |
|---|---|---|
| `eval-store` | 无 | → 见 P0 |
| `codex-session-runner`（297 行） | 无 | gstack 有 6 个 codex 测试用它，parax 只有 2 个 codex 测试 |
| `required-reads` | 无 | 验"该读的文件读了没有" |
| `skill-parser` | 无 | 解析技能文件 |
| `tool-map` | 无 | 工具映射 |
| `llm-judge` | 无 | → 见 1.2，先读再定 |
| `secret-sink-harness` | 无 | 防泄密，**已定不抄**（parax 无此产品能力） |
| `claude-pty-runner` | 无 | **已定不抄**（双声对抗判"证据不足"，理由不适用） |
| `parity-harness` | **有等价物** | parax 的 `parity-baseline.ts` |

### 1.4 19 个技能的业务流程逐个对

两边一次都没逐个对过。范围表里这一项至今空白。

**注意**：按 `skillName: "字面量"` grep 出来的"每技能付费用例数"**不可靠** ——
表驱动写法（如 `skill-e2e-review-finding-floor.test.ts` 用 `item.skill`）抓不到。
这个坑在审计门上踩过一次。要数得先修数法。**本项开工前先把统计方法弄对。**

---

## P2 —— 花钱的（用户已说先不做）

### 2.1 六阶段串跑（$8–15）

plan → autoplan → plan-case → implement → review → ship。
每段单独验过，"上一段产物喂给下一段"这条链**从没走通过**。
**依赖 P0**：否则跑完结果留不下来。

### 2.2 410 处提问点的业务内部验证

只验过两层：格式（auq-format）、通路（auq-invocation）。
**不证明** review 的裁决闸、ship 的发布确认真会开口。

---

## P3 —— 卡在未知上

### 3.1 退出闸的两条运行时契约

「写完要重读文件」「不合格不许退出」—— 都要观测 `ExitPlanMode` 调用。
三次探针（$0.48）没能让代理调用它，**SDK 侧能否观测至今未定**。
gstack 对这条契约同样无运行时验证，所以不算落后。

---

## P4 —— 几分钟的零碎

- `setup.ts:13` 那句"宿主差异全部来自配置"过度承诺（gstack 不这么说）
- `package.json` 的 `test` 链头要不要摘掉 `skill:check`（gstack 没挂；
  现在它已不写盘，挂着无害）
- `test/` 不在 eslint 覆盖范围（"no matching configuration"），未查是有意还是漏配
- `skills/codex` 的退出闸只有静态守卫，行为从没验过（另两个验了）

---

## 执行顺序

**P0 → P1.1（穿插 P1.2）→ P1.3 → P1.4 → P2**

P0 做完之前不碰 P2。P4 随手做掉。P3 等手段。

---

## 进度与已查实的结论（2026-07-28）

### P0 已完成

`test/helpers/eval-store.ts` + 三个命令（`eval:list` / `eval:compare` / `eval:summary`）
+ 接线函数。修掉 gstack 一个 bug：结果文件名只到分钟，同一分钟跑两次会互相覆盖，
改到秒 + 撞名加序号。12 个变异全咬中。

### P1.1 进度：43 个生成器，已按内容比完 3 个

对应地图在 `.notes/resolver-map.md`（29 个已定位）。

| 已比完 | 结论 |
|---|---|
| `preamble-bash` | 内容对得上。gstack 多出的遥测/gbrain/Conductor/检查点等，parax 无这些业务 |
| `ask-user-format` | 内容对得上，parax 更全。补了 32 条静态守卫；抓出文件头写"10 个消费方"实为 11 个（漏 ship），判据已改为按 `preamble-tier` 推导 |
| `test-failure-triage` | **parax 比 gstack 更严**，见下 |

### review.ts 那一族：点验完毕，没漏内容

gstack `scripts/resolvers/review.ts` 1225 行 / 15 个导出，parax 拆成 12 个文件。
逐个配对：**10 个配上，5 个没配上 —— 那 5 个全是 parax 没有的业务**：

| gstack 函数 | 占位符 | 谁消费 | parax |
|---|---|---|---|
| `generateSpecReviewLoop` | `SPEC_REVIEW_LOOP` | plan-ceo-review | 无 spec 技能 |
| `generateCodexSecondOpinion` | `CODEX_SECOND_OPINION` | office-hours | 无此技能 |
| `generateCodexPlanReview` | `CODEX_PLAN_REVIEW` | gstack 分段 | 两边 codex 技能消费的占位符**完全一致** |
| `generateCodexDocReview` | `CODEX_DOC_REVIEW` | gstack 分段 | 同上 |
| `generatePlanVerificationExec` | `PLAN_VERIFICATION_EXEC` | gstack 分段 | 同上 |

**结论：不需要为对齐而把 12 个文件合回一个。** 拆开反而让这次点验成为可能 ——
若也堆成 1225 行一个文件，无从逐项点数。

### test-failure-triage：parax 更严，不是抄漏

标题写法不同（`### T1 — Classify` vs `### Step T1: Classify`，四个步骤名一字不差），
正文 116 行差异，方向是 parax 加固：gstack 用一行
`git diff origin/<base>...HEAD --name-only`；parax 先 `merge-base` 探基线，
探不到打 `BASE_UNRESOLVED`，并明写**"未知不等于空，未知时全部按 in-branch 处理"**。
补的是一个静默失效的洞。

### search-before-building：三层含义不动，两样东西记档

- **三层含义两边不同但各自自洽，不改。** gstack 是选型指导（Layer 3 第一性原理
  "prize above all"）；parax 是证据分级（Layer 3 = 文档缺失时的推断，可信度最低）。
  parax 下游 13 个技能都在用这套分级配合"寻找反证"那一步，改了断链。
- **Eureka 落盘**（第一性原理与常识冲突时点名存档）：parax 无，经验库 7 种类型无对应语义。
  **用户已定：收益不大，先不做。**
  （更正早先审计：判"EUREKA 属 office-hours 技能、不适用"是错的，它就在这个生成器里。）
- **ETHOS.md**（7892 字节价值观，gstack 自称"自动注入每个工作流技能的开场白"）：parax 无。
  **用户已定：价值观本身要，但要重新设计、还要加别的内容 → 独立立项，不是对齐补丁。**
  压缩比表那类"人 2 天 / AI 15 分钟"的内容对 parax 无意义。

### 方法教训

一天内四次断言"gstack 没有 X"，四次全错。已存记忆
`never-claim-gstack-lacks-without-searching`。三步法：抽输出特征串全库搜 →
搜不到先怀疑特征串 → 再查它服务什么业务、parax 有没有那个业务。
