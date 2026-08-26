# 生成器缺口台账

参照 `~/.cache/parax-gstack-ref` v1.60.1.0。

## 方法（2026-08-05 定，此前的方法是错的）

**独立方读 gstack 列机制清单 → 我拿清单回查 parax。**

此前的做法是我自己挑特征串两边对比 —— 特征串是照着 parax 的机制挑的，
自然全命中，结论必然是「parax 全覆盖、还更严」。那不是审计，是自证。
用户点破：**自己测自己写的东西，测不对。**

每条结论标等级：
- **【机检·已复核】** —— 独立方给的 gstack 清单 + 我的正则回查 + 命中原文人眼复核
- **【机检·未复核】** —— 正则说有/没有，未看命中原文
- **【未读·推理】** —— 只看片段

---

## 1. `REVIEW_COMPLETION_AUDIT` / `SHIP_COMPLETION_AUDIT`

parax `scripts/resolvers/gen-review-completion-audit.ts`（414 行，已通读）
gstack `scripts/resolvers/review.ts:840-1112`（`generatePlanFileDiscovery`
+ `generatePlanCompletionAuditInner`，独立方提取出 111 条机制）

机检 30 条，**parax 缺 9 条**。命中的 12 条已逐条看原文复核，无误报。

### 真缺口（4 条，**已全部修完**）

| # | 缺什么 | 后果 | 修在哪 |
|---|---|---|---|
| 15/16 | **找到计划文件后读前 20 行验证相关性**，不相关就当没找到（gstack `review.ts:865`） | parax 只按文件名消歧（`parax-plan-locate.ts`）。文件名对得上但内容是另一个需求时，parax 直接拿去审计，没有内容层的兜底 | `gen-review-completion-audit.ts` 的 `SHIP_HEAD`：`head -20` + 三分支处置（相关 / 是别的需求当没找到 / 看不出就照走并声明没验成） |
| 67 | **输出分组少两个**：gstack 分 Implementation / Test / Migration / Cross-Repo 四组（`:961,967,971,974`），parax 只有 Implementation / Cross-Repo | 测试项和迁移项混进实现项，读的人看不出"测试写了没""迁移建了没" | 新增 `GROUPING` 常量（两模式逐字共用）+ 两份输出模板各补 `## Test Items` / `## Migration Items` |
| 82 | **UNVERIFIABLE 逐项确认时的推荐默认值**：gstack 规定条目具体易验证推荐 Y，关键路径（auth/DNS/跨仓交付）且用户犹豫推荐 N（`:1013`） | parax 只说"逐项问"，没说推荐哪个 —— 模型每次自己拍，用户拿不到一致的建议 | `REVIEW_GATE` 与 `SHIP_GATE` 各补推荐依据（两侧代价对称写明：错判 Y 漏个洞，错判 N 多复核一轮） |

守卫：`test/completion-audit-gaps.test.ts`（14 条）。6 个变异逐个验过会咬
（脚本在 scratchpad，锚点唯一命中 + 断言落盘 + `try/finally` 还原）。

**这一轮判据自己写坏两次，两次都被变异验证抓出来**：
① 顺序判据全文 `indexOf` 找 `## Migration Items`，命中的是散文里那句而不是模板；
② `/treat (?:it )?as[^\n]{0,30}no plan/` 被同段另一句 `treating as no plan` 顶住，
拆掉真规则后判据仍绿 —— 一条永远不会红的死守卫。都已退成字面串。

### 替代方案，需判断是不是缺口（3 条）

10/11/12 —— gstack 的内容搜索三级回落：按分支名 `grep -l`、按仓库名 `grep -l`、
24 小时内最近修改（`review.ts:857-859`）。parax 改用 `parax-plan-locate.ts`
按文件名 + git 分支列表消歧。

**待判**：parax 的定位命令覆盖不了「计划文件名与分支键对不上」的情况
（比如用户手改过文件名）。gstack 的内容搜索能兜住，parax 会直接报 NO_PLAN。

### 不适用（1 条）

32 —— 忽略 `CEO Review Decisions` 段落。parax 无 CEO 评审业务。

---

---

## 2. `REVIEW_PARALLEL_CHECKLISTS`

parax `scripts/resolvers/gen-review-parallel-checklists.ts`（379 行）
gstack `scripts/resolvers/review-army.ts`（246 行，独立方提取出 114 条机制）

机检 35 条，初判缺 6 条，**逐条核实后真缺口 0**。

| # | 初判 | 核实结果 |
|---|---|---|
| 1 | codex 宿主抹掉 | **假缺口** —— parax 在 `hosts/codex.ts` 的 `suppressedResolvers` 里抑制 `REVIEW_PARALLEL_CHECKLISTS`，机制在，实现位置不同（gstack 写在生成器里判 `ctx.host`） |
| 36 | 性能专家 | **假缺口** —— `skills/checklists/references/performance.md` 在 |
| 43 | 强制旗标 | **假缺口** —— parax 有 `--<name>` / `--all-checklists` |
| 72 | 无效 JSON 行跳过 | **假缺口** —— 原文「skip `NO FINDINGS` and non-JSON lines」 |
| 102 | 红队激活条件 | **假缺口，且 parax 更严** —— gstack 两条触发（>200 行、有 CRITICAL），parax 多一条 `baseState` 解不出时也激活，防"假零 diff" |
| 39 | 设计专家 | **业务不适用** —— parax 9 个清单无 design；parax 无设计评审业务 |

**教训**：6 条初判里 5 条是我的正则搜错。独立方保证了 gstack 那一侧的清单，
**parax 这一侧的回查还是我写的正则** —— 每条"缺失"必须看原文复核才能定。

---

## 3. `REVIEW_ADVERSARIAL_STEP`

parax `scripts/resolvers/gen-review-adversarial-step.ts`（214 行）
gstack `scripts/resolvers/review.ts` 的 `generateAdversarialStep`（L473-610，独立方提取 79 条）

机检 38 条，初判缺 10 条，**逐条核实后真缺口 0**。

10 条里 9 条是我的正则搜错 —— parax 换了说法：
`DIFF_SIZE`→`diffLines`、`not_installed`→`probe 退出码`、
`always runs`→`regardless`、`show-toplevel`→`REPO_ROOT`、
`Models used`→`覆盖/模型`、`synthesis`→`cross-model`。

第 10 条 `#49 临时文件清理` 也是假缺口，但原因不同：**parax 不需要这个机制**。
gstack 裸调 `codex` 命令，自己 `mktemp` 存 stderr、读完 `rm -f`；
parax 把 Codex 调用封进 `bin/parax-codex.ts`，输出 JSON、直接取 `agent_text`，
适配器把临时文件那层收掉了。

---

## 4. `REVIEW_CROSS_DEDUP`

parax `scripts/resolvers/gen-review-cross-dedup.ts`（123 行，已通读）
gstack `scripts/resolvers/review.ts:1185-1225` 的 `generateCrossReviewDedup`
（独立方提取 26 条机制）

**对齐缺口 0。** 26 条逐条对完：17 条直接对上（字面有出入，机制含义一致），
5 条是 parax 的设计差异（gstack 按 `ctx.skillName` 分叉步骤号与来源措辞，
parax 一份无步骤号的文本供两个消费方共用），**3 条 parax 更严**：

| gstack 机制 | parax 怎么做的 | 为什么更严 |
|---|---|---|
| #13/#15 拿记录里的 `commit` + `git diff --name-only` 判文件变没变 | 存 `file_sha`（`git hash-object`），比内容 | 散文 L63-70 写明 gstack 那套在**未提交的活**上两个方向都失灵：没碰过的文件看着像变了；改回提交态的文件看着像没变，把用户从没否决过的发现静默埋掉 |
| #19 压制只要 2 个条件 | 要 4 个，多「同一个文件」「同一份计划上下文」 | 两个不同文件的发现可共用外部给的指纹（`null-check`），gstack 那版会拿 `a.ts` 的跳过压掉 `b.ts` 里用户没见过的真发现 |
| —（gstack 无此路径） | `file_sha` 缺失时 fail-open，举报而不压制 | 不可验证的跳过上静默压制 = 真缺陷消失 |

### 两边共有的缺陷（已点名，未修）

**去重段排在对抗评审之前，覆盖不到对抗评审的发现。**
parax：`skills/review/SKILL.md` 去重在 1490 行，对抗评审在 1762 行，
而对抗评审的发现在 1850 行进的是**同一条 Fix-First 流水线**。
gstack 同病：`review/SKILL.md.tmpl` 顺序是 `{{REVIEW_ARMY}}`:145 →
`{{CROSS_REVIEW_DEDUP}}`:153 → `{{ADVERSARIAL_STEP}}`:269。

**所以这不是对齐缺口。** 修它要动段序或加第二遍去重，是范围问题。
本轮只做一件事：逼散文如实说出边界（此前写「this round's findings」，
读着像全都管），并要求复现的旧发现出声说明。
守卫 `test/cross-dedup-contract.test.ts` 新增 4 条，含一条**守卫的守卫** ——
钉产物里两段的真实先后，哪天有人把洞修了、顺序变了，那句作用域声明就成了错话，
测试当场红。4 个变异逐个验过会咬。

---

## 5. `REVIEW_SCOPE_DRIFT`

parax `scripts/resolvers/gen-review-scope-drift.ts`（71 行，已通读）
gstack `scripts/resolvers/review.ts:430-468` 的 `generateScopeDrift`（39 行，已通读，
列出 28 条机制**后**才看 parax —— 无子代理、codex 无额度，用"先读上游再看本仓"
代替独立提取。比独立方弱，但顺序不倒过来就不是自证）

28 条对完：**真缺口 1 条（已补）**，parax 更严 3 处。

### 缺口（1 条，已补）

gstack `review.ts:440` 有一句 parax 没有：**没有 PR 是常态，不是要报的问题** ——
理由是 /review 跑在 /ship 建 PR 之前。parax 拓扑相同（/review 是 /ship 之前的闸，
PR 由 ship 第 19 步建）却没写这句，模型读不到 PR 时会去翻找或把"没有 PR"当异常报。
已补进第 1 步的回落分支。

### parax 更严（3 处）

| gstack | parax | 差在哪 |
|---|---|---|
| 裸调 `git merge-base origin/<base> HEAD`（`:442`） | 两处都加 `2>/dev/null` + 裸 `<base>` 回落 + 空值兜底 | base 解不出时 gstack 会 `git diff ""`（坏 revision），退成 `git diff HEAD` 更毒 —— 那答的是工作树脏不脏，不是分支改了什么 |
| 「如果有就并进来」（`:444`） | 写死映射：NOT DONE→需求缺失、diff 里对不上计划条目的→范围蔓延 | 不写映射，两个步骤的结论对不上账 |
| 只写 **INFORMATIONAL**（`:465`） | 明写不进 findings 表、不进裁决闸计数 | 那个词描述意图不描述行为，挡不住发现被算进闸 |

### 顺带补上的空白

这 71 行散文此前**实质零守卫** —— 全项目只有 `test/host-suppression.test.ts`
一处提到它，查的是标题在不在。新建 `test/scope-drift-contract.test.ts` 13 条，
8 个变异逐个验过会咬。守的重点是上面那 3 处 parax 单方面加的约束 ——
它们最容易在"向上游看齐"时被当成多余而删掉。

---

## 阶段小结（旧口径 5 / 28；新口径见文末看板）

| 生成器 | 机检条数 | 初判缺 | **真缺口** | 状态 |
|---|---|---|---|---|
| `REVIEW_COMPLETION_AUDIT` | 30 | 9 | **4** | 已修 + 15 条守卫 + 6 变异验过 |
| `REVIEW_PARALLEL_CHECKLISTS` | 35 | 6 | 0 | — |
| `REVIEW_ADVERSARIAL_STEP` | 38 | 10 | 0 | — |
| `REVIEW_CROSS_DEDUP` | 26 | 0 | 0 | parax 更严 3 处；点名 1 处两边共有的缺陷 + 4 条守卫 |
| `REVIEW_SCOPE_DRIFT` | 28 | 1 | **1** | 已补 + 新建 13 条守卫（此前实质零覆盖）+ 8 变异验过 |

**25 条初判缺失里，20 条是我的正则搜错。** 独立方保证了 gstack 那一侧的清单，
parax 这一侧的回查仍是我写的正则 —— 这是当前方法最大的噪音源。

---

## 待办

**分母换过口径**：先前按占位符算（31 个），现按生成器文件算（43 个）——
登记表 `test/helpers/resolver-coverage-registry.ts` 是按文件的，用文件更实。
实时读数跑 `bun run status`，不看这里的手写数。

- 生成器比对：43 个里已比 11 个，剩 27 个
- 第 1 个的 3 条替代方案待判（10/11/12，内容搜索三级回落）
- 全程单声：codex 认证挂了（`Your access token could not be refreshed`，
  2026-08-05 实测），Claude 子代理周额度 8 月 8 日回。**对抗审查一次都没做成。**

---

## 6-11. 第二批（6 个，2026-08-05）

方法同第 5 个：先通读 gstack 那一侧列机制，再看 parax。无子代理、codex 无额度。

| 生成器 | gstack 对应 | 结论 |
|---|---|---|
| `ANTI_SHORTCUT` | `review.ts:204` `generateAntiShortcutClause` | **parax 更严**：gstack 一个变体（绑 ExitPlanMode），parax 三个（review/plan-review/implement），并多禁三条同类偷懒（删测试凑绿、把检查改窄、没干活就打勾）。implement 那个变体 gstack 没有 |
| `BASE_BRANCH_DETECT` | `utility.ts:11` | 0 缺口。gstack 把整条探测链写进散文，parax 收进 `bin/parax-base-branch.ts`，散文指过去。同一条链 |
| `BENEFITS_FROM` | `review.ts:272` | 0 缺口，**parax 更严**。行为有意不同：gstack 的消费方是评审，没文档能退回"标准评审"；parax 四个消费方没计划就没活干，所以选 B 是**停**。parax 另有 gstack 没有的一条：`spawned` 会话压过开场白的提问兜底（那条兜底会自动选推荐项，把没人看着的子会话推进 /plan 的交互提问） |
| `CO_AUTHOR_TRAILER` | `utility.ts:369` | **真缺口 1 条，已修**（见下） |
| `EXIT_PLAN_MODE_GATE` | `review.ts:172` | 0 缺口。逐字移植，五条自检一条不差，只换品牌串 |
| `SLUG_SETUP` | `utility.ts:7` | 0 缺口。gstack 一行 `eval $(gstack-slug) && mkdir -p`；parax 在 `gen-preamble-bash.ts:45` 建目录，本段只声明 `$SLUG` 可用。机制在，位置不同 |

### 真缺口：署名有两个真相源（已修）

`scripts/host-config.ts:103` 声明了 `coAuthorTrailer?: string`，
`hosts/claude.ts:48` 与 `hosts/codex.ts:65` 都填了 —— **没有任何一处消费它**。
而 `gen-co-author-trailer.ts` 自己硬写了同样的两个字符串。

两处今天恰好一致，所以看不出问题。改了宿主配置，产物里的署名不会跟着变，
**而且没有任何报错**：配置改了等于没改。gstack 那边是 `hostConfig.coAuthorTrailer`
直接取的，这是真的对齐缺口。

已改成从宿主配置取；配置漏填时**报错**而不是回退到 Claude 署名 ——
把 codex 构建静默署成 Claude，会让那个宿主产出的每一笔提交都归错人
（理由同 `hosts/index.ts:28` 对未知宿主抛错）。
守卫：每个已登记宿主的输出必须等于它配置里那一行 + 漏填报错 + 未知宿主报错。
变异验过：改 `hosts/codex.ts:65` 后生成器输出跟着变了。

---

## 12-14. 第三批（3 个，2026-08-05）

| 生成器 | gstack 对应 | 结论 |
|---|---|---|
| `CONFIDENCE_CALIBRATION` | `confidence.ts:19` | **真缺口 1 条，已修**：档位表少了「判分依据」那一列 |
| `PRIOR_LEARNINGS` | `learnings.ts:23` `generateLearningsSearch` | **点名 1 条，未修**：跨项目搜索实现了但接不通 |
| `CAPTURE_LEARNINGS` | `learnings.ts:90` `generateLearningsLog` | 0 缺口，**parax 更广** |

### 真缺口：信心分表只说后果，不说判据（已修）

gstack `confidence.ts:22` 的表是 **Meaning + Display rule 两列**：
Meaning 说「什么时候给这个分」，Display rule 说「给了会怎样」。
parax 合并成一列后，9-10 与 7-8 保住了依据，**下三档只剩后果**：

| 档 | gstack 的判分依据 | parax（修前） |
|---|---|---|
| 5-6 | Moderate. Could be a false positive. | 无 |
| 3-4 | Low confidence. Pattern is suspicious but may be fine. | 无 |
| 1-2 | Speculation. | 无 |

**下三档恰恰是压制真正发生的地方。** 分不清 3-4 与 5-6，
要么把真发现压进附录，要么把噪音放进主报告。已补回两列。

顺带修钝了一处判据：加第三列后 `test/review-noise-floor.test.ts` 的
`parseBands` 会把两列并进 `rule`，于是「存在一个压制档」那条会在**依据列**
碰巧出现该措辞时误判为通过。已改成只取最后一列，并新增一条
「每一档都写了判分依据」。

### 点名：跨项目经验搜索实现了，但永远触发不到（未修）

`bin/parax-learning.ts:330` 实现了 `--cross-project`，有测试
（`test/learning-search.test.ts:133-145`），而且 **parax 的版本比 gstack 严** ——
只放行别的项目里 `user-stated` 的条目（信任过滤，gstack 无此限制）。

但：**没有任何技能散文提到它**，也没有 `cross_project_learnings` 配置键。
唯一调用方是 CLI 自己和它的测试。**真实会话里这个功能永远不会被触发。**

gstack `learnings.ts:56-77` 有完整接线：读配置 → 未设过就用 AskUserQuestion
问一次（A/B）→ 落配置 → 带旗标重跑。

**未修，因为要用户拍板**：接上它等于让别的项目的经验流进当前项目，
这个同意不该替用户做。要接的话需要：配置键 + 一次性询问 + 散文提及。

### `CAPTURE_LEARNINGS`：parax 更广

7 种 type（多一个 `investigation`）、key 的格式规矩（小写+字符集，
大小写歪一个字母去重就失效）、confidence 必须整数（7.5 拒收）、
`user-stated`/`cross-model` 不衰减、prune 检查上限 100 条 ——
这些 gstack 都没有。

---

## 15-17. 第四批（3 个，2026-08-05）

| 生成器 | gstack 对应 | 结论 |
|---|---|---|
| `MODEL_OVERLAY` | `model-overlay.ts:46` | 0 缺口。逐字移植：同一个 INHERIT 正则、同样的环路防护、同样的优先级，包装文案只差 `/ship review gates`→`review gates` |
| `REVIEW_DASHBOARD` | `review.ts:21` | 0 缺口，**parax 明显更严** |
| `TASKS_SECTION_EMIT/AGGREGATE` | `tasks-section.ts` | 0 阻断缺口，**点名 1 条省略**；parax 明显更防守 |

### `REVIEW_DASHBOARD`：parax 多三条 gstack 完全没有的

1. **按计划名分域取数** —— 本仓一个分支可挂多份计划。带 `plan` 字段的记录
   （review / plan-review / plan-eng-review）按当前计划 basename 过滤；
   不带的（adversarial-review / outside-voice，分支级）保持全分支取。
   两者混用同一套过滤会把后两行数据静默丢光。gstack 无多计划业务，没这条。
2. **`cases` 验收闸** —— 记录里每个场景必须 `implemented: true` 且 `asserted: true`
   才 CLEARED。`status:"clean"` 覆盖不了这个：那个字段报的是**已存在的代码**有没有
   发现，没人写的场景压根不产生发现。
3. **独立评审不授予计划级准入** —— `plan:"none"` 的记录只是审计痕迹。

gstack 反有一个 parax 没有的 `skip_eng_review` 全局开关（"别烦我"设置，
开了就直接 CLEARED）。**那是逃生口，没有它是更严，不是缺口。**

### `TASKS_SECTION`：parax 更防守的四处

- 损坏文件处置：数清 `fromjson` 丢了几行，把「没有任务」与「任务读不出来」
  分开报 —— 两者的下一步相反（去跑评审 vs 去查文件）
- MALFORMED 记录（缺 id/component/title/priority）→ 拒绝覆盖已有小节
- `OVERWRITE` 闸：只有 AGG 是真任务列表（首行 `- [ ]`）才覆盖；
  任何降级提示都保留 plan-eng-review 写的原内容 —— 朝"保数据"失败，不朝"静默覆盖"
- JSONL 带 `verify` 字段。**gstack 的 JSONL 没有**，所以它聚合之后 Verify 就丢了；
  parax 的聚合渲染得出 Verify（implement 读 Files、plan-case 读 Verify，是下游契约）

### 点名：任务清单没有工作量估计（未修）

gstack 的任务语法是 `**T1 (P1, human: ~2h / CC: ~15min)**`，JSONL 也带
`effort_human` / `effort_cc`（`tasks-section.ts:31,60-61`）。
parax 只有 `**T1 (P1)**`，schema 里也没这两个字段，且**没有任何注释说明为什么去掉**。

后果：一份 12 条 P2 的清单给不出规模感，用户判断不了"现在发还是先修"。

**未修的理由**：gstack 那个估计挂在它 CLAUDE.md 的「AI 压缩比表」上，
parax 没有那张表。补它要先定这张表 —— 是新功能，不是对齐的一行修补。

---

## 18-20. 第五批（3 个，2026-08-05）

| 生成器 | gstack 对应 | 结论 |
|---|---|---|
| `OUTSIDE_VOICE` | `review.ts:321` `generateCodexSecondOpinion` | 0 缺口，parax 更严 |
| `PLAN_FILE_REVIEW_REPORT` | `review.ts:74` | 0 缺口，parax 严两处 |
| `WRITING_STYLE` | `preamble/generate-writing-style.ts` | 0 缺口，一处有意分歧 |

**本批按新规矩执行**：一次比对只有两种正当产出 —— 上游有我们没有就补上；
我们有上游没有就写守卫钉住。查了一遍，**4 处更严零守卫，全部补上并变异验过**。

### `OUTSIDE_VOICE`：parax 更严三处

- 探测按 `bin/parax-codex.ts probe` 的 `exitCode` 分支，不按 `command -v codex`
  —— 后者查不出认证失败和已知坏版本
- 外层 Bash 超时 360000 高于适配器内部 300000，适配器总能返回自己的 JSON 判决
- 落 `type:"outside-voice"` 台账记录（gstack 无）

**codex 宿主抹掉整段**：gstack 在生成器里判 `ctx.host === 'codex'` 返回空串；
parax 声明在 `hosts/codex.ts` 的 `suppressedResolvers`。机制同，位置不同。
**此前全项目零守卫** —— 从名单里删掉，codex 构建就会指示 Codex 去找 Codex
要「独立意见」，独立性归零且不报错。已补守卫。

### `PLAN_FILE_REVIEW_REPORT`：parax 严两处

1. **按当前计划 basename 分域**（gstack 无多计划概念）
2. **点名哪几类记录才带 `unresolved`**：只有 plan-review / plan-eng-review，
   `review` / `codex-review` / `outside-voice` / `adversarial-review` 都没有。
   gstack 写的是「对每个技能的最新行求和」—— **那会让模型去加一个不存在的字段**，
   加出来的数是编的，而遗留决定那一行是报告的最后一行。

两处此前都零守卫，已补。

### `WRITING_STYLE`：有意分歧，有实测依据

gstack 把 80 个名词搬去 `scripts/jargon-list.json` 只留指针（理由：80 词 ×
48 技能 ≈ 80KB）；parax 内联（实测 1051 字节 × 11 产物 = 11.3KB，占产物 1.7%，
不值一次运行时读文件）。翻转条件已记在 `test/preamble-assembly.test.ts` 里。

gstack 有个 parax 没有的**构建期 terse 模式**（`ctx.explainLevel === 'terse'`
时整段换成一行）。parax 的 terse 是运行时跳过，行为等价，只是不缩产物体积；
parax 的 `BuildContext` 里没有 `explainLevel`，那是个构建变体不是机制缺口。

**顺带补一条真漏的守卫**：gstack `generate-writing-style.ts:29` 的
「Gloss curated jargon on first use per skill invocation, **even if the user
pasted the term**」—— parax 有这句（折了行），但**没有任何测试钉住后半句**。
它是承重的：模型的自然反应是「用户自己用了这个词，那他懂」，
而用户粘贴报错或文档里带的术语不代表他懂，粘贴恰恰是最常见的情形。已补。

**（我第一次检查时报它「缺失」，是错的 —— 用单空格字面串去匹配折行文本。
改用折叠空白后重查，7 条规则全在。检查工具也补了自证：编造的句子必须零命中。）**

---

## 21. 第六批（1 个，2026-08-06）

`QUESTION_TUNING` ↔ gstack `question-tuning.ts:22` `generateQuestionTuning`。
**0 缺口，parax 严 5 处，全部此前零守卫，已补并变异验过。**

| parax 的约束 | gstack 怎么做 | 删掉会怎样 |
|---|---|---|
| **钩子是日志的唯一写入方**，模型不许自己记已答问题 | 模型和钩子都写，靠 `(source, tool_use_id)` 去重 | parax 的去重接不住第二次写入，两条都留下，**统计直接翻倍** |
| `AUTO_DECIDE` 跳过工具调用那一支要自己补 `source:"auto-decided"` 记录 | 无此分支 | 那一支没有钩子会触发（工具压根没被调用），被自动答掉的问题在统计里完全不存在 —— 而那正是最该被看见的一类 |
| `--check` 必须带问题摘要 | 只传 id | 摘要喂的是关键词单向闸分类器，挡「撤不回的问题被自动答掉」。少了它，那道闸对所有临时 id 静默失效 |
| 临时 id 写死 `kebab-case ASCII, ≤64 chars` | 只说 `{skill}-{slug}` | 同一道题在不同会话拿到形状不同的 id，偏好按 id 存，存了也永远命不中 |
| 非 claude 宿主只留标记，并写明理由 | 无宿主分支（`binDir` 换个变量而已） | 剥掉标记后，事后回填时问题只剩内容 hash 当 id —— 文字一改 id 就变，用户永远没法说「这题以后别问了」。理由不写，下一个人会顺手把标记一起剥掉 |

守卫：`test/resolver-question-tuning.test.ts` +5。5 个变异逐条验过会咬。

**其中一条首轮报「跳过」**：锚点 `no hook fires — log the auto-decision yourself`
在源码里折了行（`log the\nauto-decision`）。**今天第五次踩换行。**
这次给变异脚本加了诊断：0 命中时按空白弹性再找一次，找到就直接报
「锚点折了行，真实写法是 …」，把一次静默的「跳过」变成一句能照着改的话。

---

## 22. 第七批（1 个，2026-08-06）

`PREAMBLE` ↔ gstack `preamble.ts:79` `generatePreamble`。**0 缺口，parax 更严 1 处。**

gstack 4 档 24 段，parax 2 档 18 段 —— 段数差异是业务差异（它有 iOS/design/
browse/gbrain 那些）。机制逐条对完：

| 机制 | 两边 |
|---|---|
| tier 校验 | gstack 在装配器里 `tier < 1 \|\| tier > 4` 抛错；parax 在解析入口 `scripts/resolvers/index.ts:138`。位置不同，机制同 |
| **未声明 tier 的处置** | gstack `ctx.preambleTier ?? 4` —— **静默按最高档构建**；parax 对 `null` 直接抛错，还多查 `Number.isInteger`。**parax 更严** |
| AUQ 格式排在模型补丁之前 | 两边都有，两边都写了理由（上游 v1.6.4.0 为此出过 bug）。parax 已有守卫 |
| 计划模式段紧跟 bash、排在所有引导闸之前 | 两边同款（gstack `preamble.ts:88-92` 专门写了长注释）。**parax 此前无守卫**，已补 |
| 空段过滤 | gstack 两档统一 `filter(s => s && s.trim())`；**parax 只有 tier2 过滤**。已补 tier1 |

### 一条死守卫，当场换掉

「两档都过滤空段」第一版写成 `not.toMatch(/\n{4,}/)`。**实测拆掉 tier1 的过滤后
产物只差 1 个字符**（10321 → 10322，多一个 `\n\n`，没有连续空行块）——
那条判据拆了也不红，是**永远不会红的死守卫**。

死守卫比没守卫更糟：它读起来像有覆盖。换成查源码写法
（两个装配函数的 `join` 前都必须有 `.filter(Boolean)`），并在注释里
**写明它查的是写法不是输出形状**，免得下一个人误以为它守的是行为。
换完变异验过会咬。

---

## 23-32. 第八批（10 个开场白段，2026-08-06）

九个有直接对应（gstack `scripts/resolvers/preamble/generate-*.ts`），
`PLAN_MODE` 的对应藏在 gstack 的 `generate-completion-status.ts` 里
（`generatePlanModeInfo`）。逐个读完两边原文。

| 段 | 结论 |
|---|---|
| `CONFUSION_PROTOCOL` | **逐字一致** |
| `PLAN_MODE` | **逐字一致**（只换 `$B`/`$D`→`Bash`/`Read`、`~/.gstack/`→`~/.parax/`） |
| `VOICE_DIRECTIVE` | **逐字一致**（只把 "GStack voice: Garry-shaped" 换成中性说法）；AI 词表、Good/Bad 例句、「用户决定」全同 |
| `CONTEXT_HEALTH` | 只差一个 parax 没有的技能名（`/context-save`） |
| `COMPLETION_STATUS` | 四档状态、升级条件、脚注全同。gstack 多遥测与「Operational Self-Improvement」——前者 parax 无此业务，后者的能力在 parax 的 `CAPTURE_LEARNINGS` 里（见下） |
| `SEARCH_BEFORE_BUILDING` | parax 55 行 vs gstack 14 行，**丰富得多**（三层各自的引用要求 + 证据类型表 + 反证边界）。gstack 多一个 eureka 日志流，parax 无此业务 |
| `UPGRADE_CHECK` | gstack 多 PROACTIVE 开关、技能名前缀、功能公告 —— 都是它自己的业务 |
| `FIRST_RUN_GUIDANCE` | 结构、标记、分支全同；gstack 多遥测 |
| `ROUTING_INJECTION` | gstack 多一道 `PROACTIVE_PROMPTED` 闸（它自己的业务）；**parax 反多一道「无人值守会话整段跳过」**，已有守卫 |
| `COMPLETENESS` | **真缺口 1 条，已修**（见下） |

### 同一类缺口，今天第三次：规则留着，校准锚丢了

三处都是「散文读起来照样通顺、测试照样全绿，只是模型每次自己拍一个标准」：

| # | 丢的是什么 | 上游原文 | 状态 |
|---|---|---|---|
| 1 | 信心分下三档的判分依据 | `confidence.ts:22` 的 Meaning 列 | 已修（第三批） |
| 2 | 「什么才算确实无关的活」的例子 | `generate-completeness-section.ts:7` 的 `(rewrites, multi-quarter migrations)` | **本批修** |
| 3 | 记经验的可量门槛 | `learnings.ts:112` 与 `generate-completion-status.ts:60` 的「save 5+ minutes next time」 | **本批修** |

parax 此前只有「Skip filler — 一条真见解胜过十条泛泛之谈」这句告诫 ——
有态度，没有能判的标准。已补成「这条要是上一轮就知道，能省 5 分钟以上吗」。

守卫：`preamble-sections-contract.test.ts` +1、`learnings-wiring.test.ts` +1，
两个变异都验过会咬（其中一个锚点折了行，靠上一批加的空白弹性诊断当场定位）。

### 补：`SEARCH_BEFORE_BUILDING` 漏记的一条（2026-08-06 回补）

第八批写台账时**只写了「parax 丰富得多」，把这条漏了**：两边对第三层的**评价相反**。

- gstack `preamble/generate-search-before-building.ts:7`：
  `Layer 3 (first principles) — **prize above all**`
- parax（修前）：只从证据强弱一个轴讲 —— 「文档没有 → 从原理推 → 标成推断」，
  **一句都没说它值不值得做**

后果是有行为的：模型读下来学到「Layer 3 是差档，躲着走」，
于是宁可去引一篇**其实没解决问题的文档**，也不肯说「文档没覆盖，我从原理推的」。
信心分表还会把 Layer 3 判低分、压进附录 —— 这个激励是叠加的。

已补，并把两个轴分清（免得跟信心分表打架）：
「Layer 3 是**证据**最弱，不是**思考**最差。分级量的是你能主张多少，
不是这份推理值不值得做。」同时挡住反向动作：为了够到高一层而引一篇不解决问题的文档。

### 体积基线重拍 v0.1.0.0 → v0.1.0.0-r2

上面那段 452 字节把 `parax-upgrade` 顶过了 `maxSizeRatio` 1.10（涨到 1.123 倍）。

**这是 `CLAUDE.md` §5.5 预言过、标着「未实测」的那件事**，今天实测到了：
per-skill 上限取 ×1.10 会在正当增长时触发。

处理**照本仓既定政策**（`test/helpers/parity-baseline.ts:32-35`）：
散文合理增长时**主动 rebase**，不是调高上限让它过。
四步齐全：重跑捕获 → 换 tag → 更新 EXPECTED_HASH → 提交信息写明为什么涨。
旧基线 `parity-baseline-v0.1.0.0.json` 留在 fixtures 里做审计轨迹。

上游同款：gstack 基线换过三次，旧文件同样保留（`skill-size-budget.test.ts:8-11`）。

**实测全部 19 个技能相对旧基线的涨幅**：`parax-upgrade` +12.3% 是唯一越线的；
次高 `plan-tune` +8.5%、`implement` +6.9%，其余 ≤6%，四个不带开场白的 0%。
`parax-upgrade` 之所以最高：它是带开场白的技能里最小的（17KB），
共用开场白的绝对增量在它身上占比最大，它自己还挨过两次修。

### 提案（未做，等拍板）

gstack 有一条 parax 没有的：**超标覆盖 + 审计落账** ——
`GSTACK_SIZE_BUDGET_OVERRIDE_REASON="理由"` 可放行一次超标，
但理由会写进 `~/.gstack/analytics/spend-overrides.jsonl`（`skill-size-budget.test.ts:25-28`）。
`CLAUDE.md` §5.5 已经把这条记为缺口。

**没做，因为它不在看板的四个维度里** —— 按「不在看板上的事不做，记成提案」的规矩，
交给你决定要不要开。

---

## 33-38. 第九批（最后 6 个，2026-08-06）—— **第二维归零**

| 生成器 | 上游对应 | 结论 |
|---|---|---|
| `SECTION` / `SECTION_INDEX` | `scripts/resolvers/sections.ts` | 逐字移植。**parax 略好**：manifest 缺失时抛「技能 X 用了占位符但 <路径> 不存在」，上游让裸 ENOENT 冒上去 |
| `PLAN_QUESTION_FORMAT` | 上游散在 `spec` / `office-hours` 的手写散文，不是生成器 | **parax 更严**：Q1（解决什么问题、痛在哪）与 Q2（不做会怎样、要量化）上游**没有对应**；上游 `spec` 的四问只有「什么明确不做」与 parax Q3 重合 |
| `EXPLAIN_PROMPT` | 无 —— 上游的 `explainLevel` 是**构建期 CLI 参数**（`gen-skill-docs.ts:734`），不是运行时问用户 | **parax 独有业务**，无比对对象 |
| `REVIEW_SUPPRESSIONS` | `review/checklist.md:170-180`（9 条） | parax 8 条。**少的第 9 条是故意不要的**（见下） |
| `PARAX_REVIEW_LOG` | 上游内联在各生成器里（如 `review.ts:587`） | 同业务不同包装：parax 抽成共享 token 供两个评审复用 |
| `PLAN_SECTIONS` | `office-hours/sections/design-and-handoff.md.tmpl`（14 节） | 八节对得上。上游多的是创业业务（Demand Evidence / Distribution Plan / The Assignment），parax 多的是 Motivation / Non-goals / Risks & Drawbacks。「验收标准不是文档章节，用例文件才是」是写明了的有意分歧 |

### 抑制清单少的那条：**故意不要，不要来补齐**

上游第 9 条是「实测调出来的评估阈值一直在变，别报」。

**本仓不能收**：这里的同类数字是**守卫上限**（体积比、目录 token 上限、信心档位、
覆盖棘轮），而 `test/helpers/parity-baseline.ts:35` 明写
「禁止的是调高上限让它过」。收了那条，等于让评审对
「有人悄悄把守卫调松」闭嘴 —— 那正是这些上限存在的理由。

**今天就是照这条办的**：体积上限被触发时重拍了基线，没去动 1.10。

已在 `gen-review-suppressions.ts` 的文件头写明「故意不要」+ 理由，
并加**负向守卫**（那条措辞出现在清单里就红）。变异验过会咬。

### 顺带：注释三禁咬了我一次

第一版注释直接点名了外部项目，被 `test/comment-bans.test.ts` 拦下
（`COMMENT_BANS[0]` 禁外部项目引用）。改写成「参照实现」后过。
**这条守卫是有效的** —— 它在我违规的当次就咬住了。

---

## 第二维完成小结（43 / 43）

43 个生成器全部与上游逐条比完。**真缺口共 8 条，全部已修**：

| # | 缺什么 | 在哪批 |
|---|---|---|
| 1-3 | 完成度审计：输出漏两组 / 计划文件不验内容 / UNVERIFIABLE 无推荐依据 | 第 1 批 |
| 4 | 范围漂移：没写「评审时通常没有 PR」 | 第 5 个 |
| 5 | 署名两个真相源，改宿主配置等于没改 | 第二批 |
| 6 | 信心分表下三档丢了判分依据 | 第三批 |
| 7 | Completeness 丢了「什么算确实无关」的例子 | 第八批 |
| 8 | 记经验丢了「省 5 分钟以上」的门槛 | 第八批 |
| 9 | Layer 3 只讲证据弱、不讲值不值得做 | 第八批补 |

**其中 6、7、8、9 是同一个形状**：规则留着，**校准锚丢了** ——
删掉之后散文照样通顺、测试照样全绿，只是模型每次自己拍一个标准。

**另点名 2 条未修**（都要用户拍板）：
- 跨项目经验搜索实现了但接不通（要配置键 + 一次性询问）
- 任务清单没有工作量估计（要先定 AI 压缩比表）

**并补了 30+ 条守卫**钉住「parax 比上游严」的地方 ——
那些是下次「向上游看齐」时最容易被当成多余删掉的。

---

## 第三、四维完成（2026-08-06）—— **看板全部归零**

最后 2 个非生成器零守卫补完，顺带查出一个真缺陷。

### 真缺陷：`--base` 打错了会静默说「没有需要跑的」

`test/helpers/touchfiles.ts:168` 原本是 `if (r.status !== 0) { return []; }` ——
**「git 失败」和「真的没改动」被压成同一个空数组**。

后果：`bun scripts/test-select.ts --base <打错的ref>` 打印
「挑中 0/19 …没有需要跑的」并**退 0**。调用方据此认为不用跑，
真相是**该跑哪些还没算出来** —— 付费用例被静默跳过。两者结论相反。

**而且 `test/touchfiles.test.ts:106` 原判据把这个缺陷钉死了**：
它断言坏 ref 就该返回 `[]`。这正是我今天在上游身上点过名的同一种病
（那边 `Force its confidence to 4-5` 的字面断言把 bug 一起钉住），这次在自己身上。

已修：`getChangedFiles` 失败返回 `null`；`test-select.ts` 收到 `null` 退 1
并说明「这不是『没有改动』」；判据改成断 `null`，另加一条反向的
（`HEAD` 对 `HEAD` 必须是 `[]`，防把 null 和 [] 反过来实现也能过）。

### 两条判据自己写弱了，变异当场抓出

1. **缓存那条是死守卫**：ESM 本身就缓存模块，拆掉 `if (cached)` 后
   两次调用照样返回同一个函数引用 —— 我测的是模块系统本来就保证的东西。
   那个缓存真正管的是**失败路径**（失败的 import 不被 ESM 缓存）。
   判据挪到「坏花名册只报一次」，才咬得动。
2. **`null` 处置那条断的是「退出码 ≠ 0」**，而拆掉处置之后是**崩溃**，
   也满足 ≠ 0。改成断具体退出码 1 + 具体消息 + 「不该打印『没有需要跑的』」。

5 个变异全部咬到。

---

# 看板归零总结（2026-08-06）

| 维度 | 起点 | 终点 |
|---|---|---|
| 生成器零守卫 | 25 | **0** |
| 未跟 gstack 比对 | 43（全部未查） | **0** |
| 非生成器零守卫 | 2 | **0** |
| 付费用例密度 | 3.63（已达标） | 3.63 ≥ 2.76 |

**测试** 1811 → 2058，全程 0 fail。

**真缺口共 9 条，全部已修**（8 条对齐缺口 + 1 条 `getChangedFiles` 的静默空值）。
**另点名 2 条未修**，都要用户拍板：跨项目经验搜索接不通、任务清单无工作量估计。

**这张看板不承诺什么**（原文照抄 `completion-board.ts:15-19`）：
归零表示「每个零件都有守卫、都跟上游比过、付费密度不低于上游」，
**不表示断言够不够，也不表示语义没问题** —— 那两样没有分母，
本仓明确不把它们当任务。

---

## 移植 ①：跨项目经验搜索（2026-08-06，已完成）

先前点名「实现了但接不通」的那条，移植参照实现的接线补上了。

### 移植时踩到的坑：照抄会静默失效

参照实现靠 `get … || echo "unset"` 判断「从没问过」。
**parax 的 `get` 对未设过的键返回默认值**（实测：`false`），永远等不到 "unset" ——
那一次询问就永远不会触发，功能照旧接不通，而且**没有任何报错**。

parax 有对的原语：`is-set`。`bin/parax-config.ts:4-5` 的文件头写着它存在的理由：
「get 的回落让散文层无法区分『未设』和『设为默认值』，引导段靠这个判『要不要问』」。

**所以这不是抄一段散文的事** —— 判断「问没问过」的那一句必须换成本仓的原语，
否则整条链看着接上了、实际一次都不会跑。已在散文里写明为什么不能用 `get`，
免得下一个人顺手改回去。

### 落地的三件

1. `bin/parax-config.ts` 加 `cross_project_learnings` 键，**默认 `false`**
   —— 让别的项目的东西流进当前项目要用户点头
2. `gen-prior-learnings.ts` 接上：`is-set` 判断 → 一次性询问（A/B）→ 落配置 →
   按值决定加不加 `--cross-project`；`spawned`/`headless` 整段跳过（没人能答）
3. 散文写明**跨过来的只有用户亲口说的条目** —— 这是本仓比参照实现严的地方，
   也是用户点头的依据；不写清楚，用户不知道自己同意的是什么

### 守卫 9 条，5 个变异全部咬到

含一条专门钉「用 is-set 不用 get」，并钉住那句解释 ——
措辞被改回 `get` 就红。

## 移植 ②：任务清单的工作量估计（**不做，理由如下**）

参照实现的表在它的 `CLAUDE.md:780-792`，6 行（样板 ~100× / 写测试 ~50× /
实现功能 ~30× / 修 bug ~20× / 架构 ~5× / 调研 ~3×）。

**不抄的理由**：那些数字是**它对自己工作流的实测**。照搬进本仓等于断言
「我们的压缩比跟它一样」—— 这个没测过。

而这一项的目的是给用户规模感。**抄一组没验过的数字，产出的是「自信但错」的估计**
—— 用户看到「~15 分钟」以为是小活，实际不是。**那比没有估计更糟。**

要做的话得先有本仓自己的实测数据。在此之前保持不做，缺口保持点名状态。

---

## 移植 ②：任务清单的规模感（2026-08-06，换了做法）

先前记的是「不做，因为上游那组数字是它自己的实测」。**做法换了：不抄数字，改成算。**

### 问题与解法

问题是「一份 12 条 P2 的单子看不出这堆活多大」。
上游的答案是时间估计（`human: ~2h / CC: ~15min`），挂在它 `CLAUDE.md:780-792` 的
压缩比表上 —— 那张表是**它对自己工作流的实测**。抄进来等于替本仓编一个。

改成从**已有字段**算：任务条数、各优先级条数、去重后的文件数。
渲染结果第一行变成 `**Scope:** N tasks · X … · W files touched`。
**一个数都不是估的**，全在 JSONL 里现成。

它回答「这堆活多大」，不回答「要多久」—— 后者要本仓自己的实测数据，没有之前不编。

### 流程衔接：加汇总行必须同时改下游那道闸

聚合段末尾的 `OVERWRITE` 闸原本判「`$AGG` 首行是不是 `- [ ]`」。
加了汇总行**不一起改**，真任务列表会被判成降级提示 ——
**plan.md 里的任务清单再也不更新，而且不报错**。

这类「改了 A 忘了 B」在纯散文断言下看不出来：两处的字都还在，只是合起来不成立。
所以新建 `test/tasks-aggregate-run.test.ts`，**把那段 bash 抽出来真跑**：
造合成 tasks-*.jsonl → 跑真 bash → 收 `$AGG` 与 `$OVERWRITE` → 断汇总数与闸判。

6 条真跑判据，3 个变异全部咬到，其中一条就是「闸退回只认 `- [ ]`」——
模拟改了渲染忘改闸，当场红。

### 顺带被自家守卫咬了两次

1. **中文写进了模板字符串** —— 那段会渲染进产物，违「散文里不许出现中文」。
   已挪进 TS 注释（不进产物）。
2. **TS 注释里写了裸的优先级编号** —— 撞「注释三禁」的第 5 条
   （`[P1]` 带方括号才放行）。已改写。

两次都是当场咬住的。另外 `tasks-aggregate.txt` 那份字节等价 fixture 重新捕获过
两次（一次因行为有意改变，一次因把中文换成英文），理由写在测试注释里。

---

## 浏览器能力门（2026-08-26）

`gen-browser-capability-probe.ts` 是 ParaX 独有机制，不是上游遗漏。上游 `setup`
已全文读取：`ensure_playwright_browser` 在 `setup:252-266` 做真实 Chromium 启动，
`setup:478-516` 在缺失时安装并再次启动，仍失败就让整个 Setup 退出。它的 Browser
因此不是可选能力，Skill 不需要在运行前再判断。

ParaX 的 Custom Setup 允许不安装 Browser，Browser 缺失也不能影响非 Browser 流程。
所以运行期必须先读 `parax-browser.ts status` 的 `available`，只阻断消费 Browser 的
Skill。守卫在 `test/browser-capability-policy.test.ts`；这条差异来自安装业务不同。

---

## AI 能力定位与产物语言（2026-08-26）

`gen-ai-posture.ts` 与 `gen-artifact-language.ts` 是 ParaX 独有机制。上游全库搜索前先以
`Search Before Building` 自证搜索能命中，并以编造串自证零命中；随后搜索 AI 输出只是
待验证提案、固定英文产物结构、用户语言语义正文、JSONL 英文字段等业务动作，均为零命中。

上游 `ETHOS.md` 的定位相反：强调 AI 辅助开发的压缩能力；它的前言没有 ParaX 这条
“输出不证明理解、判断或正确”的能力边界。上游也有各产物自己的固定格式，但没有一条
公共规则区分机器结构语言与用户语义语言。

因此两段不属于上游遗漏：前者承接 ParaX 根 `PARAX.md` 的 AI 定位，后者统一本仓已经在
DESIGN、TODOS 和 CASE 中采用的结构/内容语言边界。守卫分别在
`test/parax-ethos-contract.test.ts` 与 `test/artifact-language-contract.test.ts`。
