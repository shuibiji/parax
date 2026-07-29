# 机制层对齐：骨架 / 动态构建 / 接线

2026-07-29。判据是**机制本身**，不是它产出的文字——19 个技能共用同一套机制，
逐个读技能正文比不出机制有没有偏。

每条都标了出处。没读全文就下的结论标【未读·推理】，本篇没有这类结论。

---

## 一、技能映射（13 配上 / 6 parax 独有 / 41 gstack 独有）

按内容配对，不按名字。特征串选各自的**业务动作**，不用开场白里的通用词
（"Search Before Building" 在开场白里，命中全部 54 个技能，无鉴别力）。

### 名字与业务都对上（10）

`autoplan` `careful` `codex` `freeze` `learn` `plan-eng-review` `plan-tune`
`review` `ship` `unfreeze`

### 名字不同但业务对上（3）

| parax | gstack | 判据 |
|---|---|---|
| `parax-upgrade` | `gstack-upgrade` | `latest version` 只命中它 |
| `plan-review` | `plan-ceo-review` | `premise challenge` / `6-month regret` / `Alternatives` 都命中它 |
| `plan` | `office-hours` | 用户认定：产物 design doc ↔ plan.md。**两边业务差别大**（它 1697 行做创业咨询，我们 989 行做需求转计划），是否真该对齐存疑，未按它改 |

### parax 独有（6）——**gstack 没有实现阶段**

三步搜都做完了：抽特征串搜 → 换串再搜 → 查它服务什么业务。

| parax | 零命中的特征串 |
|---|---|
| `implement` | `write the code` / `implement the` / `Implementation Contract` |
| `tdd` | `test-first`（`failing test` 只命中 land-and-deploy/health/ship，是"测试挂了怎么办"不是"先写失败测试"） |
| `plan-case` | `Gherkin` / `Scenario:` / `Given/When/Then` |
| `bdd` | 同上 |
| `checklists` | `coding standard` |
| `codegraph` | `codegraph` |

**结论：不是缺口。** gstack 的流水线是"想清楚 → 评审 → 发布"，
中间写代码那段不在它的技能里。parax 补上了这一段。

### gstack 独有（41）

iOS 一族 6 个、design 一族 5 个、browser 一族 6 个、gbrain 同步 3 个、QA 3 个、
spec / skillify / retro / canary / scrape 等。全是 parax 没有的业务。

---

## 二、前言分层：层数不同，parax 写了理由

| | gstack | parax |
|---|---|---|
| 声明的层数 | 4（`preamble.ts:80-83` 校验 1-4） | 2（`gen-preamble.ts:102`） |
| 第 3 层内容 | `repo-mode` + `search-before-building`（`preamble.ts:120`） | 不做 |
| 第 4 层内容 | **与第 3 层完全相同**——`preamble.ts:72` 自己写着 "same as T3"，`TEST_FAILURE_TRIAGE` 是独立占位符不走前言 | 不适用 |

parax 的理由在 `gen-preamble.ts:17-18`：查证纪律已在第 1 层
（`gen-preamble.ts:67` 的 `genSearchBeforeBuilding` 确在 tier1），
仓库协作模式这插件不管。

**判断：不是缺口。** gstack 第 4 层实际是空档；它第 3 层的一半 parax 提到了第 1 层，
另一半是 parax 没有的业务。

---

## 三、段落顺序约束：同一个约束，两种实现

两边都要求"提问格式排在模型补丁之前"，理由文字几乎相同：

- gstack `preamble.ts:103-106`：注明反了会让 plan-review 提问节奏退化（v1.6.4.0 bug）
- parax `gen-preamble.ts:13-15`：同样的话

做法不同：parax 的 tier1 里带 `genModelOverlay`，所以 tier2 要**先传 undefined 抑制它**、
再在 AUQ 之后单独注入一次（`gen-preamble.ts:82,84`）。gstack 的 tier1 不带，不用绕。

**判断：结果一致，parax 的实现多绕一圈。记档，不算缺口。**

---

## 四、宿主抑制：机制同构，gstack 多一层动态覆盖

两边都是 `host-config.ts` 声明 `suppressedResolvers?: string[]`
（parax `:76` / gstack `:75`），构建器读它建 Set。

gstack 多一个 `--respect-detection` 开关（`gen-skill-docs.ts:30-72`）：
探测到本机装了 gbrain 就把 `GBRAIN_*` 两个 resolver 从抑制集里摘出来。

**判断：不是缺口。** parax 没有 gbrain 业务，没有可动态开关的对象。

---

## 五、构建器命令面：parax 少几个开关，其中一个是换了写法

| 开关 | gstack | parax |
|---|---|---|
| `--dry-run` | 有 | 有 |
| `--model` | 有 | 有 |
| `--host` | 有 | **无**——改用环境变量 `PARAX_HOST`（`gen-skill-docs.ts:205`） |
| `--respect-detection` | 有 | 无（gbrain 业务） |
| `--catalog-mode` | 有 | 无（**待查**：它做 frontmatter 描述裁剪 + 产 proactive-suggestions.json） |
| `--out-dir` / `--explain-level` / `--hard` / `--is-ok` | 有 | 无（**待查**） |

**`--host` 判断：同一件事的两种写法，不是缺口。**
其余四个标**待查**——本轮没读它们的实现，不下结论。

---

## 六、占位符注册表：结构同构，规模差一倍

| | gstack | parax |
|---|---|---|
| 条目数 | 62 | 31 |
| 条目形态 | 支持裸函数 + 带闸条目 `{resolve, appliesTo}` | 只有裸函数 |

**带闸条目实际零使用**：`appliesTo` 在 gstack 全库只出现 1 次，且在**注释里**
（`resolvers/index.ts:6-7`），没有任何条目真的用它。是留的口子。

**判断：不是缺口。** 条目数差一倍对应的是技能数差（54 vs 19）与业务差。

---

## 七、分段（sections）：机制同构

两边都是 `<skill>/sections/<id>.md.tmpl` 单独渲染成 `.md`，运行时按需读。
parax 10 个分段，gstack 16 个。

parax 有一处有意偏离，写在 `gen-skill-docs.ts:167`：
**外宿主不产 sections/ 文件**，SECTION 解析器对非 claude 宿主直接内联，主文件即全集。

---

## 八、计划文件发现：不抄上游的内容搜索，理由是文件名约定不同

**这一条是读完原文后下的**：`gstack review/SKILL.md:891-919` 全文、
`gstack office-hours/SKILL.md:662`、`parax skills/plan/SKILL.md:637`。

| | 计划文件名 | 于是怎么找 |
|---|---|---|
| gstack | 任意 `*.md`（`office-hours:662` 用 `-name "*.md"` + `ls -t` 取最近三个）——**不带分支信息** | 只能 grep 文件内容：`:907` 按分支名 grep → `:908` 按仓库名 grep → `:909` 取 24 小时内改过的 |
| parax | `*-${branch_safe}-plan-*.md`（`plan/SKILL.md:637`）——**分支键在文件名里** | glob 一次精确命中 |

**结论：不抄。** 逐条：

1. **"按内容 grep"不抄。** 上游需要它，是因为它无从从文件名判断归属。
   parax 的 glob 要么命中要么不命中，没有猜的空间；改成 grep 内容反而更容易认错。
2. **三级降级尤其不抄。** 第三级 `find -mmin -1440` 是拿"24 小时内改过的任意 .md"
   当计划——那是在猜。
3. **`:915` 的"读前 20 行验证相关性"也不需要。** 原文自己写明它只约束
   内容搜出来的结果（"not conversation context"）——上游知道内容搜会搜错。
   parax 没有内容搜，没有要验的对象。
4. **多目录（`~/.claude/plans`、`~/.codex/plans`、`.gstack/plans`）：无从验证。**
   实查这台机器，三个目录都不存在，`~/.claude/` 下也没有任何计划文件。
   所以"用户的计划可能落在别处"这个前提，目前拿不到证据。真出现时，
   走的是"会话里点名"那条路——那一级已经能接任意路径。

**由此，散文里"文件可能不在默认位置"那句要读准**：它说的是"你可以点名别处的文件"，
不是"扫盘会去别处找"。扫盘只管默认目录，这是文件名约定带来的设计，不是缺口。

---

## 本轮没查的（不下结论）

- 构建器四个开关的实现：`--catalog-mode` / `--out-dir` / `--explain-level` / `--hard`
- **业务接线**：技能之间怎么串（谁写台账谁读、闸门在哪）——这是原计划的第 4 层，本轮没做
- gstack 约 140 个测试的内容
