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

## 阶段小结（3 / 28）

| 生成器 | 机检条数 | 初判缺 | **真缺口** | 状态 |
|---|---|---|---|---|
| `REVIEW_COMPLETION_AUDIT` | 30 | 9 | **4** | 已修 + 14 条守卫 + 6 变异验过 |
| `REVIEW_PARALLEL_CHECKLISTS` | 35 | 6 | 0 | — |
| `REVIEW_ADVERSARIAL_STEP` | 38 | 10 | 0 | — |

**25 条初判缺失里，20 条是我的正则搜错。** 独立方保证了 gstack 那一侧的清单，
parax 这一侧的回查仍是我写的正则 —— 这是当前方法最大的噪音源。

---

## 待办

- 25 个生成器还没比对
- 第 1 个的 3 条替代方案待判（10/11/12，内容搜索三级回落）
- 全程单声：codex 认证挂了（`Your access token could not be refreshed`，
  2026-08-05 实测），Claude 子代理周额度 8 月 8 日回。**对抗审查一次都没做成。**
