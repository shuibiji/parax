# CLAUDE.md

## Karpathy Inspired

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

## 5. 主线要求：对齐 gstack

参照仓库在 `~/.cache/parax-gstack-ref/`。**这是本项目的主线，不是可选的加分项。**
不是「照抄它的技能正文」，而是把下面这些层逐层对齐，并且**验证方法也从它那里学** ——
它那个体量的代码不可能靠人肉认定对没对齐。

### 5.1 对齐的范围

骨架 · 目录结构 · 机制 · 业务接线 · 动态构建（生成器）· 全部 22 个技能 ·
产物结构 · 命名 · 散文的**机制含义** · 自洽性。

只比技能正文比不出机制有没有偏 —— 22 个技能共用同一套机制，判据是**机制本身**。
已做的对齐审计在 `.notes/mechanism-alignment.md`、`.notes/gstack-alignment-audit.md`。

### 5.2 对齐的三条硬规则

1. **不能只看文件名，要读内容。** 两边的组织方式不同：gstack 按领域塞一个大文件
   （`scripts/resolvers/review.ts` 1225 行 15 个导出），parax 一个生成器一个文件。
2. **读完整，不先入为主。**
3. **猜的必须标【未读·推理】，不得排进计划。**

### 5.3 配对按业务动作，不按名字

特征串要选**业务动作**。开场白里的通用词（`Search Before Building`）命中全部 54 个
技能，没有鉴别力。三步搜：抽特征串全库搜 → 搜不到先怀疑自己的特征串 →
再查它服务什么业务、parax 有没有那块业务。

结果（`.notes/mechanism-alignment.md`）：13 对配上、6 个 parax 独有
（`implement`/`tdd`/`plan-case`/`bdd`/`checklists`/`codegraph` —— gstack 没有实现阶段，
**不是缺口**）、41 个 gstack 独有（iOS/design/browser/gbrain/QA 等，parax 没有那些业务）。

### 5.4 验证方法按**类型**找，不按业务

要验散文，就去看 gstack 怎么验散文 —— **不要问它有没有这块业务**。
七类手段（详表在 `.notes/prose-testing-methods.md`）：

| 手段 | 花不花钱 | parax 现状 |
|---|---|---|
| ① 静态守卫（有/没有某串、顺序对不对） | 免费 | 有 |
| ② 守卫的守卫（证明守卫真会咬） | 免费 | 有 |
| ③ 完整性元守卫（新增的自动被覆盖，清单不过期） | 免费 | 有 |
| ④ 把散文里的 bash / `bun -e` 抽出来真跑 | 免费 | 有，19 个文件（按命令数据流核准） |
| ⑤ 合成记录喂真逻辑（假 transcript / 假钩子载荷 / 桩 SDK） | 免费 | 有，含 required-reads |
| ⑥ 尺寸/预算回归 | 免费 | 有（`parity-baseline`），四条齐 |
| ⑦ LLM 判官 | 花钱 | 有（`test/helpers/llm-judge.ts` + 4 处用它） |

每个测试要标 **tier + 成本 + 手段**（gate/periodic × free/paid）。
parax 的对应机制：`test/helpers/e2e-fixture.ts` 的 `evalsEnabled(tier)`。

### 5.5 按上面方法已查出、尚未补的缺口

- ~~④ 散文 bash 抽出来真跑~~ **已补**：19 个测试文件。判据 = 从生成技能、模板或
  resolver 产出的散文中取出 bash / `bun -e` 命令，并把同一段命令送进真实子进程；
  只在同一文件里「读过散文」和「跑过 Bash」不计。
- ~~⑤ `required-reads`~~ **已补**：`test/required-reads.test.ts` 用手造的工具调用记录
  喂 `missingRequiredReads`（`test/helpers/transcript-analysis.ts`），并把付费用例
  各自硬写的名单收归 `CARVE_GUARDS[*].requiredReads` 一份。
  注意 `carve-guard-checks.ts:231-238` 验的是**登记表自洽**，不是「跑的时候读了没有」。
- ~~⑥ 缺三条~~ **说法有误 + 已补**。逐条核准（自证过的搜法：已知存在的串要命中、
  编造的串要零命中）：
  - 目录 token 上限：**本来就有**，`test/parity-baseline.test.ts` 那条
    「技能目录的常驻 token 不许失控」。当初报「缺」是因为 `grep -E` 里写了 `\|`
    当或号 —— `-E` 下或号是 `|`，`\|` 匹配不到任何东西（6.1 点名过的错法）。
  - 总语料回归门：**真缺，已补**。原先 `totalCorpusBytes` 只被用于验基线自洽
    和两次采集一致，**没有一处拿当前跟基线比**。上限取 ×1.25 并写明推导
    （19 个技能均 48.7KB，新增一个即 ×1.053；1.10 容不下正当扩张，1.50 放过一半真膨胀）。
  - 超标覆盖 + 审计落账：**真缺，已补**。`test/helpers/budget-override.ts`，
    `PARAX_SIZE_BUDGET_OVERRIDE_REASON="理由"` 放行一次并追加到
    `~/.parax/analytics/spend-overrides.jsonl`。总语料门与目录门都接上了。
  - 每技能上限 parax 取 ×1.10、上游取 ×1.50 —— **仍未实测 parax 是否已误报过**。
- ~~⑦ LLM 判官~~ **已补**：`test/helpers/llm-judge.ts`，4 个测试文件在用。

---

## 6. 执行卫生

这些是这个仓库里**真犯过错**之后定下的，不是通用建议。每条后面是那次犯错的位置。
逐项自查清单在 `.notes/pre-commit-self-check.md`（27 条，更细）。

### 6.1 说「没有 X」之前必须真搜，按机制不按名字

搜机制名（`NEVER_GATE`），不搜散文措辞（`never gated`）。搜不到先怀疑自己的特征串，
再查它服务什么业务、本项目有没有那个业务。跨库对比时按内容搜，不搜品牌字面。
占位符要连 `sections/` 一起扫 —— 消费方常常写在分段模板里。
（2026-07-28 一天判错四次；本轮又因 `grep -E` 里写 `\|`、漏 `sections/`、zsh 通配吞变量、
frontmatter 正则不匹配，连出四批假的「0 命中」。**检查工具本身先自证有效**。）

### 6.2 报数字前先看见输出；变异前先断言变异生效

不许把「预计的」测试结果当成已知数报出去。变异验证要写独立脚本：锚点唯一命中、
断言改动真的落到磁盘**并到达被测产物**、`try/finally` 还原、结尾核对 `git status`。
锚点没唯一命中要报「**跳过**」，不能报「守卫没咬」——两者结论相反。
改了 `hosts/*.ts` 不跑 `PARAX_HOST=<host> bun run build`，变异到不了产物，绿是假的。

### 6.3 双声：两边读**逐字同一份**题面，且两边都回来才提交

题面组装成一个变量、两边都读同一份。少一边就不是对抗，是各说各话。
它们的发现是**假设**，不是结论 —— 逐条自己复现再改。审查中途不改被审文件。
外部通道两次没回报就换实现（如直接 `codex exec`），不重启同一条坏路。

### 6.4 静态判据只承诺逐字与结构，语义交评审

散文黑名单（正则词表扫「反话」）**不收敛**：改了六轮仍有新变体，放宽到词素就误伤
正常散文，连**重申规则**的正确句子都判违规。措辞检查退成逐条登记的字面串，
并在注释里写明它不认否定、不认 Markdown、不认改写。
判断信号：连续两轮修补后新一轮仍能轻易举出新变体 → 不收敛，当场收口，不修第三轮。

### 6.5 说人话，指实到文件行号

不许自造代号（`P1.4`、`A1`、`B 类`）、不许用「有个零件/这段文字」。
提到什么就给路径 + 行号 + 原文，否则整份汇报作废。散文里不许出现中文
（`SKILL.md` / `.tmpl` / resolver 输出），TS 测试注释可以。

### 6.6 既有缺陷要点名，不许粉饰

发现「默认值把真实测量静默清零」「这个检查根本不可能触发」这类问题，
明说它是坏的，不要绕着它建、也不要说成「现有约定」。修不修是范围问题，
点名是必须的。

**引用要跟着代码走。** 这一节原本举的例子是「`parax-upgrade-check.ts` 把一次**失败的**
检查按 `UP_TO_DATE` 缓存 60 分钟 —— 已点名，未修」。下一个提交就把它修了
（拆成 `CHECK_FAILED` / `IDENTITY_MISMATCH` 两个 token），于是这句话的两半同时作废：
「未修」不再成立，行号也指到了别的代码上。**修了缺陷就要回来改点名它的那句话**，
否则按 6.5 的标准，这份文件自己就成了一份错引用。

### 6.7 提交与推送

只 `git add` 这次任务碰过的文件，逐个加，不用 `git add <目录>`。
`git push` 不许进管道（`push | tail` 的退出码是 `tail` 的）；推完独立跑
`git rev-parse origin/main` 对一遍。先记基线再报增量，「没有回归」要有一个真跑出来的数去减。

---
