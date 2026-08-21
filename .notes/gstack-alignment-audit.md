# gstack 测试验证体系对齐审计

> **Historical audit record.** Counts, file lines, open items, and artifact claims below describe
> earlier repository states and are not the current contract. Use `.notes/mechanism-alignment.md`,
> `.notes/skill-full-coverage-inventory.md`, and `.notes/workflow-acceptance-matrix.md` for the
> current 21-skill business/mechanism result. This file remains only as evidence of which upstream
> sources and test methods were read.

**方法约定（每次续做都照这条）**：只写读过原文、能指行号的结论。凡是靠文件名、
靠一句描述、靠推理得出的，一律标 `【未读·推理】`，不得当作事实排进计划。
gstack 未建 codegraph 索引，只能用 Read 完整读；parax 侧用 codegraph。

规则全文见记忆 `gstack-alignment-rules.md`（每次会话自动加载，压缩后靠它接续）。

**对齐范围（用户逐项定的，本审计当前覆盖情况）**：

| 范围项 | 本审计覆盖 |
|---|---|
| 项目骨架、目录结构 | ✅ 已比（test/ 三层目录一致，只差 providers/ 且不该抄） |
| 机制、业务机制接线 | ✅ 已比（12 类验证手法逐项统计） |
| 动态构建 | ⚠️ **未比** —— resolver/模板/产物生成链只比过 resolver 消费矩阵 |
| **所有 19 个 skills 的业务流程** | ⚠️ 只比了正向/异常/破坏三类场景分布，**未逐技能比流程本身** |
| 产物的结构、内容的结构 | ⚠️ **未比** —— 待办 D（黄金基线）正是干这个 |
| 文件命名（相似但不同） | ✅ 已定：按内容比不按名字 |
| 散文上涉及机制的含义 | ⚠️ **未比** —— 13308 行散文只抽查过 AUQ 契约与台账契约 |
| 业务逻辑自洽（parax 内部） | ⚠️ 只查出一处（risk_accepted 断链，已修） |

**基线**：gstack 272 个测试文件 / 63791 行；parax 73 个。
剔除 parax 无此业务（gbrain/cso/ios/browse/make-pdf/diagram/design/gemini/
benchmark/review-army/plan-ceo|design|devex/office-hours/spec/artifact/openclaw）
后，需比对 166 个。

---

## 一、已读完原文、结论确定

### 1. 并发/竞态 —— 不用抄 ✅已定

- 读：`test/cache-concurrent-refresh.test.ts` 全文 153 行
- gstack 测的是 `bin/gstack-brain-cache` 的 `withRefreshLock`：4 个规划技能同时
  命中同一 digest 冷缓存，靠锁文件让只有 1 个真去拉。**brain 缓存是 gbrain 业务。**
- parax 侧读：`gen-review-parallel-checklists.ts:219-356`。并行派子代理属实
  （`:219` "launch all LOADed checklist subagents in one message"），但
  **子代理不写文件** —— 输出契约是每行一个 JSON 打到 stdout（`:248-258`），
  主上下文收集合并（`:264-304`），台账只在合并后写一次（`:352-356`）。
- **结论：扇出算、扇入写，只有一个写者，没有并发写同一文件的场景。不抄。**
- 附带纠正：早先按关键词扫出"并发 38 vs 3 差距最大"是**假信号** —— 那 38 个里
  绝大多数只是用 `Promise.all` 并行跑测试，不是测并发本身。

### 2. 防泄密 —— 不是缺测试，是没有这个产品能力 ✅已定

- 读：`test/redact-engine.test.ts` 全文 454 行
- gstack 有 `lib/redact-engine.ts` + `lib/redact-patterns.ts`：30+ 凭据模式
  （AWS/GitHub/Anthropic/OpenAI/Stripe/Slack/GitLab/HF/npm/DO/GCP/PEM/JWT/Bearer）、
  三档严重度（HIGH 阻断 exit 3）、Luhn/香农熵/RFC1918 校验器、占位符抑制、
  零宽字符归一化、超限失败关闭（NaN/负数上限回落默认，不得静默禁用守卫）、
  `redactFindingSpans` 机器出口打码（标记类模式如 PEM 返回 null，因为只匹配到
  头部，splice 会把密钥体放出去）。
- parax 侧读：`lib/jsonl-store.ts` 只有 `hasInjection` —— 13 条**提示注入**正则。
  **方向不同**：那是防"读回来的内容操纵 AI"，不是防"密钥写出去"。
- gstack 那套是为 `document-release`（对外发布文档）+ gbrain 跨机同步设计的，
  **parax 两者都没有**。
- **结论：这是"要不要新建 800+ 行产品能力"，不是补测试。当前不做。**
- 附带纠正：早先把它排在建议第一位，理由"parax 零覆盖" —— 那个理由错了，
  零覆盖是因为没有这个功能。

### 3. 命名冲突哨兵 —— 风险已被前缀机制挡住 ✅已定

- 读：`test/skill-collision-sentinel.test.ts` 1-140 行
- 起因是真事故：2026-04 Claude Code 上线 `/checkpoint` 作为 `/rewind` 别名，
  静默遮蔽了 gstack 的同名技能，用户以为存了状态其实没存。
- 机制：枚举全部 `SKILL.md.tmpl` 的 `name:`，对每个宿主的内置命令名单交叉检查；
  另有 `KNOWN_COLLISIONS_TOLERATED`（必须写理由）和通用动词观察名单（只警告）。
- parax 侧实测：19 个技能里 **`plan` 和 `review` 确实撞内置名单**。
  但盘上注册成 `parax-plan` / `parax-review`（`~/.claude/skills/parax-*`），
  调用是 `/parax-plan`。**前缀机制已经规避。**
- **结论：不抄这条。但值得加一道守卫钉住"前缀不能丢" —— 前缀一旦丢失，
  撞名立刻复现。** → 见"待办 B"

### 4. 分段清单一致性 —— parax 真缺一部分 ✅已定

- 读：`test/section-manifest-consistency.test.ts` 全文 108 行
- gstack 三级孤儿分类：
  1. 生成孤儿（`sections/X.md` 无 `X.md.tmpl`）→ FAIL
  2. 手改产物（`X.md` 缺 AUTO-GENERATED 头）→ FAIL
  3. manifest 孤儿（`.md.tmpl` 未登记）→ WARN（v2.0，v2.1 转 FAIL）
  另有：manifest 被动契约（禁 `applies_when`/`required_for`，只许 id/file/title/trigger）、
  section id 唯一、每条 manifest 项必须同时有 `.md.tmpl` 与生成的 `.md`。
- parax 侧读：`test/helpers/carve-guard-checks.ts`
  - 已有：手改产物检查（`:128-129`）、manifest 行格式校验（`:63`）、
    file 重复检查（`:67`）、`readUnion` 只并登记在册的分段（`:24-26` 注释说明
    为什么不并盘上所有 .md）
  - **缺**：① 生成孤儿检查 —— 全文**不碰 `.tmpl`**，查不出"有 .md 没 .md.tmpl"
    ② manifest 被动契约（禁 applies_when/required_for）—— 全仓无此守卫
    ③ section id 唯一 —— 只查了 file 重复，没查 id
- 实测当前盘面：无生成孤儿（但无守卫，随时可能出现）
- **结论：抄这三项。** → 见"待办 A"

### 5. 技能覆盖矩阵门 —— parax 有等价物，缺一维 ✅已定

- 读：`test/skill-coverage-matrix.test.ts` 全文 72 行
- gstack 四项：登记表非空且形状对（gate/periodic 都是数组，gate 非空，
  路径以 `test/` 开头 `.test.ts` 结尾）、盘上每个技能有条目、
  登记表不引用不存在的技能。
- parax 侧读：`test/skill-coverage.test.ts` 有两条 —— "登记表与盘上双向对账,
  且表内自洽"、"每个 skill 都至少有一条登记"。双向对账已覆盖。
- **缺**：**分档维度**（gate/periodic）—— parax 的 SKILL_COVERAGE 没有按档
  登记，也就无法断言"每个技能至少有一条 gate 档测试"。
- **结论：值得补分档维度。** → 见"待办 C"

### 6. 黄金基线 —— 机制清楚，parax 完全没有 ✅已定

- 读：`test/parity-suite.test.ts` 全文 60 行 + `test/helpers/parity-harness.ts`
  的 `PARITY_INVARIANTS`（`:207-272`）
- 机制：把当前 SKILL.md 产出对一份带版本号的黄金基线 JSON
  （`test/fixtures/parity-baseline-v1.57.7.0.json`）比：
  - `mustContain`（关键短语必须还在）
  - `mustHaveHeadings`（`## Preamble` / `## When to invoke`）
  - `maxSizeRatio`（体积不得超基线 1.05~1.09，防散文膨胀）
  - `minBytes`（不得低于下限，防内容被删空）
  - 分段技能额外有 `maxSkeletonBytes`（骨架不得变胖）
- 基线会**主动 rebase**：注释记着 v1.44.1 → v1.53.0.0 → v1.57.7.0 三次，
  每次都写明为什么涨（carving、AUQ 回退、决策日志前言等），旧基线留在
  fixtures 里做审计轨迹。
- parax 侧：**完全没有**。CARVE_GUARDS 里有 `expectedSections`/`requiredReads`/
  `staticInvariants`，但没有体积比、没有关键短语、没有带版本的基线快照。
- **结论：这是 parax 13308 行散文唯一没有的守卫。值得抄。** → 见"待办 D"

---

### 7. autoplan 阶段顺序 —— gstack 靠散文里的机器标记，parax 的散文没有 ✅已定

`skill-e2e-autoplan-chain.test.ts` **两边都读完了**（gstack 176 行全文 + parax 侧
autoplan 散文相关段落）。结论是一个**产品散文层面的对齐缺口**，不只是测试缺口：

- gstack 的 autoplan 散文给了**逐字模板**（本机副本在 `autoplan/SKILL.md:1248-1251`）：
  ```
  **PHASE 1 COMPLETE.** Emit phase-transition summary:
  > **Phase 1 complete.** Codex: [N concerns]. Claude subagent: [N issues].
  > Consensus: [X/6 confirmed, Y disagreements → surfaced at gate].
  > Passing to Phase 2.

  Do NOT begin Phase 2 until all Phase 1 outputs are written to the plan file
  and the premise gate has been passed.
  ```
  四处：:1249、:1334、:1454、:1560。它的测试起 PTY 轮询屏幕，记下每个标记
  **首次出现的时刻**，比时刻先后 —— 这才是执行时序。
- parax **有这个动作、没有这个形式**。`skills/autoplan/SKILL.md:604-605` 写着
  "Between each phase, emit a phase-transition summary and verify that all required
  outputs from the prior phase are written before starting the next." —— 但没给
  逐字模板，各阶段交界处（如 :841 的 `**Phase 1 outputs:**`）也没有固定串。
  模型爱怎么写怎么写，测试就抓不住。**差的是固定形式，不是差这个环节。**

由此连着踩空两版判据，都是读完原文才发现的：

1. **拿台账顺序当执行顺序 —— 不成立。** 两条记录不是各阶段结束时写的,而是
   §3.2（`skills/autoplan/SKILL.md:1072`，标题写着 "after 3.1"）在 **Phase 3
   最终批准闸、用户选完 A/B 之后**一次性批量写下，两条 echo 还是相邻两行
   （:1080、:1081）。顺序只反映"模型先敲了哪条 echo"，接成并行照样是对的。
2. **拿"读了谁的 SKILL.md"当阶段执行 —— 实测不成立。** 真转录（idx22-26）显示
   代理把散文**全部前置读完**再开工：读 plan-review/SKILL.md → 读
   plan-eng-review/SKILL.md → **一条 Bash 同时 ls 两个 sections 目录** → 读两份
   分段。文件读取块整个发生在任何阶段执行之前，无法归属阶段。
   （那条同时碰两个目录的 Bash 也证明：任何"不交错"断言都会假红。）

**最终落地的判据（付费实跑验过，$4.107 / 59 轮 / 767s，7 pass 0 fail）**：
锚在**外部声音子代理的派发时刻**。两个阶段各派一个 Claude 子代理
（`skills/autoplan/SKILL.md:824`、`:868`），散文给两边规定了逐字不同的追问语
（`:831-833` vs `:874-876`）。实测两次派发命中 4/4 与 6/6、**零交叉**，
下标 28 与 30 之间还隔着一条 Bash —— 分属不同 assistant 消息，是串行不是并排。
另加一条"两个 Agent 不得挤在同一条 assistant 消息里"，那是"并行跑阶段"的确定形状。

那次跑的转录已存成夹具 `test/fixtures/autoplan-chain-transcript.ndjson`（20K，
只留 assistant 的 tool_use，Agent 的 prompt 留全），免费层用**真实模型输出**回放
同一套判据，以后改判据不用再花 $4 验。

实测顺带确认两件事：
- 台账 4 条 = §3.2 两条（`plan-review`/`plan-eng-review`）+ §3.3 两条
  `autoplan-voices`，完全合契约。
- 文件读取触碰下标 pr=[22,24,25,42] / eng=[23,24,26]，**不交错=false** ——
  第二版判据的废弃理由由真数据确认，不是推测。

**待定夺（产品改动，不擅自做）**：要让 parax 的阶段顺序可验，两条路 ——
(a) 给 :604-605 那句已有的"emit a phase-transition summary"补一个**逐字模板**
    （照 gstack 的形状），两处交界各一条。改动小、有先例，且 `claude -p` 就能验，
    不用 PTY；
(b) 建 PTY 运行器（gstack 那套 2000 行）。
推荐 (a)：它把"已经要求做的事"写成可观测的形式，不是新增一道流程。
但**改的是产品散文，等用户定夺**。

---

### 8. PTY 运行器 —— 读完 2213 行全文，查出 parax 一个**契约完全没验**的缺口 ✅已定

读：`test/helpers/claude-pty-runner.ts` **全文 2213 行**（此前一行没读，却已据此
下过"parax 不用 PTY 也能验"的结论 —— 那是踩了硬规则第二条）。
另有它自己的单测 `claude-pty-runner.unit.test.ts` 1064 行（未读），
**20+ 个测试文件依赖它**。

#### 它为什么存在（文件头 :6-15、:1533-1536 两处都写死了）

> "Replaces the SDK-based `runPlanModeSkillTest` … which never worked because
> plan mode doesn't use the AskUserQuestion tool — it uses its own TTY-rendered
> native confirmation UI. … so `canUseTool` never fired and the assertion
> counted zero questions."

即：**plan 模式下的确认框是 TTY 原生渲染的，SDK 的 `canUseTool` 永远看不到。**

#### parax 的缺口（自查证实，不是推理）

- **3 个技能带 `## EXIT PLAN MODE GATE (BLOCKING)` 契约**：
  `skills/plan-review/SKILL.md:709`、`plan-eng-review/SKILL.md:755`、
  `codex/SKILL.md:967`。三处内容**完全相同**。
  **更正（双声对抗查出的我的错）**：我原先写"4 个"，把 `autoplan/SKILL.md:722`
  也算了进去。Claude 那把声音只拿到片段就指出"这读起来像跳过清单不像执行清单，
  但我判不了，需要看引导句"。查证属实 —— 引导句在 `skills/autoplan/SKILL.md:700-701`：
  "**Section skip list — when following a loaded review skill, SKIP these (autoplan
  handles them itself):**"，而 `## EXIT PLAN MODE GATE` 就在这张**跳过清单**里。
  **autoplan 明确跳过这道门。**
  原文："Before calling ExitPlanMode, run this self-check. If any item fails,
  do the missing work — do NOT call ExitPlanMode."
- **parax 没有任何 plan 模式的真跑测试。** 全仓搜 `permissionMode: "plan"`
  只命中 `test/agent-sdk-runner.test.ts:197`，那是拿 `makeStub` 打桩的**运行器单测**，
  只断言选项被透传（`expect(stub.calls[0].options.permissionMode).toBe("plan")`），
  没有真代理。
- 而 parax 已实测记录 `claude -p` 的 43 个工具里**没有 AskUserQuestion**
  （`test/skill-e2e-auq-invocation.test.ts:12`、`skill-e2e-review-finding-floor.test.ts:22`）。

**结论：这 4 个技能的退出闸契约，目前一条验证都没有，而且按 gstack 的实测经验，
用 parax 现有的 SDK/`claude -p` 手段根本验不了。** 这不是"测试没写"，是**手段缺失**。

#### 另一条直接影响现有付费用例的发现

`isProseAUQVisible`（:536-619，五种模式）解决的问题是：**当
`--disallowedTools AskUserQuestion` 时，模型会把问题渲染成散文**（字母/数字选项的
纯文本），gstack 把这也算作合法的 "asked"。而 parax 几乎所有付费用例都设
`disallowedTools: ["AskUserQuestion"]` 并在提示词里写"AskUserQuestion 不可用，自行裁决"
—— 也就是说 parax 的技能在付费跑里**很可能正以散文形式提问，而 parax 没有任何检测器
能看见**。这条尚未在 parax 转录上验证，标【未读·推理】。

#### 它的架构（值得借鉴的分层，parax 已有同构的一半）

1. 纯检测器（对 stripAnsi 后的文本跑正则）：`isTrustDialogVisible` / `isPlanReadyVisible` /
   `isAutoDecidedVisible` / `isNumberedOptionListVisible` / `isProseAUQVisible` /
   `isPermissionDialogVisible`
2. 解析器：`parseNumberedOptions` / `parseQuestionPrompt` / `auqFingerprint` /
   `extractPlanFilePath`
3. **纯分类器 `classifyVisible`（:816-910）—— 分支顺序本身就是契约**，
   注释明说抽出来是为了"让单测用合成字符串跑真实分支顺序，谁重排分支由单测抓，
   不靠随机的 E2E 跑"。**parax 的 `test/e2e-harness.test.ts` 是同一个思路**
   （合成转录测纯函数），只是 parax 的检测对象是 NDJSON 工具调用，不是 TTY 帧。
4. **LLM 评委 `judgePtyState`（:401-500）** —— 这是审计第二栏里记的"LLM 评委"的
   **第二处实现**，不在 `llm-judge.ts` 里。做法：`claude -p --model claude-haiku-4-5
   --max-turns 1`，把 TTY 尾 4KB 喂进去判 waiting/working/hung，按快照哈希缓存、
   记 `~/.gstack/analytics/pty-judge.jsonl`，约 $0.0005/次。只在正则连续 60 秒
   分不出来后才兜底调用。
5. 三个真跑循环：`runPlanSkillObservation`（观察首个结局）/ `runPlanSkillCounting`
   （数 Step0 与评审阶段各提了几个问题）/ `runPlanSkillFloorCheck`（只验"有没有提过问"，
   gate 档用，早退）。

**待定夺**：要不要给 parax 建 PTY 运行器。这不是"抄 2213 行"——
`runPlanSkillFloorCheck` 那种早退观察器约 150 行就能起步，够验 EXIT PLAN MODE GATE。
但它是新增一整套测试手段，**等用户定**。

---

## 二、【未读·推理】—— 不得排进计划，要做先读

- **LLM 评委（`llm-judge.ts` 那一处）**（`test/llm-judge-recommendation.test.ts` 185 行 +
  `test/helpers/llm-judge.ts` 321 行）：只读过它 import `@anthropic-ai/sdk`
  且需 `ANTHROPIC_API_KEY`（本机无）。**实现没读。**
  更正：gstack 有**两处** LLM 评委，另一处 `judgePtyState` 在 PTY 运行器里
  （已读完，见第 8 条），走 `claude -p --model claude-haiku-4-5` 订阅认证、
  **不需要 API key**。早先"本机无 key 所以跑不了"的判断只对 llm-judge.ts 那处成立。
- **PTY 运行器自己的单测** `claude-pty-runner.unit.test.ts` 1064 行：**未读**。
  运行器本体已读完全文。
- **其余 10 个防泄密测试**：只读了 `redact-engine`。`redact-audit-log`、
  `redact-pattern-lint`、`gstack-redact-cli`、`document-skills-redaction`、
  `gstack-config-redact-keys`、`ship-template-redaction`、
  `redact-doc-resolver`、`redact-engine-autoredact`、`secret-sink-harness`
  （只读过文件头 6 行）—— **均未读**。
- ~~`parity-sectioned` / `parity-baseline-integrity`~~ **已读完并移植**（`a5e7173`）：
  前者→`test/parity-checker.test.ts`（合成夹具测检查器自身，9 条该红的都验了）；
  后者→`parity-baseline.test.ts` 加 SHA256 防篡改 + tag 一致。
  实测确认价值：变异时故意改得「自洽」（同步调总数），自洽检查放行，只有哈希门拦住。
- **166 个里剩下约 140 个**：只读过各自 `@fileoverview` 的一两句，
  **没有逐条比断言**。所谓"parax 已有对等能力"的判断建立在这个层面上，
  不是逐条验证过的。

---

## 二之二、历史会话捞回的结论（2026-07-28 清理时提取，逐条对当前代码复验）

07-26 那批 18 个子代理转录（本会话 `377d5103/subagents/`，约 25 MB）此前从未回看。
提取后逐条对**当前**代码复验，绝大多数已被后续工作修掉：

**已修，不再跟进：**
- `block6-foundation` **F1 [P1]** —— 曾判 freeze/careful 钩子输出扁平
  `{permissionDecision,message}`，官方契约要求嵌套在 `hookSpecificOutput` 内，
  据此推断 freeze 整体 fail-OPEN、careful 变 no-op。**当前已是嵌套形态**
  （`hosts/claude/hooks/freeze-hook.ts:49`、`careful-hook.ts:88`），
  且 :45-46 留了注释"a top-level permissionDecision is ignored"。
  附带情报：**gstack 同样是坏的**（`check-freeze.sh:77`/`check-careful.sh:109`
  用同一扁平 schema）—— 这条**不许照抄 gstack**，要依官方文档。
- `block4-plan-case` **D1** —— 曾判 implement 拿台账 ISO 串直接比 case 文件
  epoch mtime。**当前散文已明写** "compare in the SAME unit (epoch seconds),
  never string-compare"，还顺带防了 ts 注入（管道进 bun，不碰 shell 语法）。
- `block5-learnings` **D1** —— learn 散文把注入检查错挂在 `appendJsonl` 名下。
  当前那几行已不存在。

**仍开着（当初就降级为"观察"，非缺陷）：**
- `block3-plan-doc` **D-1 KEY_COLLISION 守卫不对称**：守卫只在 `plan`
  （`skills/plan/SKILL.md.tmpl:104`、:108 两处），而 **7 个下游技能**
  （autoplan / plan-review / plan-eng-review / codex / review / implement /
  plan-case）用同一个 glob `ls -t *-${branch_safe}-plan-*.md | head -1` 定位
  却无守卫。沙箱实证 glob 会撞键（`*-foo-plan-*` 命中 `alice-bar-foo-plan-`）。
  降级理由：plan 写时守卫对称，正常流程难触发；只有撞键文件绕过 /plan
  （手工/旧文件/外部工具）时才静默误定位。**gstack 无此机制**（它的设计文档
  非分支键），不可抄，修法要 parax 自定。

**方法学价值（这批子代理最值得留的东西）**：它们每条结论都带 file:line + 实测，
且多次**推翻**主会话的初判 —— 例如 `claude-slugplan` 推翻"gstack 没错"
（找到 `office-hours/sections/design-and-handoff.md:8` vs `:16` 的反例）、
`73ae8f5f` 推翻"log 走 stdin 对齐 gstack"（gstack 两个 log 工具都是位置参数
`$1`，一个读 stdin 的都没有）。这正是双声对抗该有的样子，见记忆
`dual-voice-same-evidence`。

---

## 三、待办

### 已完成（推到 e6ae451，14 个变异全部咬中、源码全部还原）

- ✅ **A 分段三项** `bd0a8dc` — 生成孤儿 / manifest 被动契约 / section id 唯一。
  原守卫**完全不碰 .tmpl**，查不出"有 .md 无来源模板"。
- ✅ **B 技能名前缀防线** `bd0a8dc` — 实测 `plan`/`review` 确实撞内置命令，
  靠 `setup.ts:53` 的 `parax-` 前缀规避。守三处：配置开关、安装器拼接、codex 产物名。
- ✅ **C 分档转正** `692b5e5` — `proposedTier` → `tier`，加双向约束
  （非 static 必填、static 不许填）。实测 25 条登记里对应关系零例外。
- ✅ **D 黄金基线** `3522dd3` — 真实捕获 19 技能 / 868022 字节 / tag v0.1.0.0。
  四轴 + 基线自洽检查。**轴 1 拦的正是本轮查出的 risk_accepted 断链。**
  一处有意偏离：通用判据由 frontmatter 推导，不手写 19 份清单
  （实测 13 个声明 preamble-tier 的技能恰好都有那几个前言标题，零例外）。
- ✅ **10 个交互技能的提问通路** `e6ae451` — 用各技能共有的真实决策点（缺路由规则时
  的征询，`skills/plan-tune/SKILL.md:405-416`）。顺带修了审计门自己的盲点：
  它只认 `skillName: "字面量"`，表驱动写法整批漏掉。

- ✅ **转录落点外置**（本轮）— `SkillFixture` 加 `logDir`，落在样例根之外
  （`${root}-logs`），`cleanup()` 只删样例根。改了 16 处：14 个付费文件用 `fx.logDir`，
  `skill-e2e-routing`（自己 mkdtemp）与 `helpers/auq-capture`（只拿得到 `root: string`）
  用同名规则。**起因是真事故**：此前所有付费用例都把日志放 `fx.root/.e2e-logs`，
  用例一失败 `cleanup()` 把现场一起删掉，只能再烧一次钱重跑。
  守卫在 `test/e2e-harness.test.ts`「转录落点:失败现场必须活过清理」，两个变异都咬中。
- ✅ **F(部分) autoplan 阶段顺序**（本轮，付费实跑 $4.107）— 详见上面第 7 条。
  同时修了自己测试里的两个真缺陷：台账 `read` 输出形状误读（假红烧掉 $2.87）、
  漏掉 `usedForbiddenTools` 断言。

**测试 471 → 570，全套全绿（0 fail / 64 skip）。**

### 仍未做（按"坏了会怎样"排）

- **E. 各技能业务内部的提问点**（付费，大）：上面那条只证明"提问通路是活的"，
  **不证明** review 的裁决闸、ship 的发布确认这些真会开口 —— 各自要摆完整前置。
  散文里 410 处提问点，目前验过的是格式（auq-format）+ 通路（auq-invocation）两层。
- **F. 跨技能串跑的其余部分**（付费，估 $8-15）：
  plan→autoplan→plan-case→implement→review→ship。autoplan 内部两阶段已验（见第 7 条），
  但"上一段产物喂给下一段"这条链还没走过。
  gstack 的 `skill-e2e-autoplan-chain.test.ts` 已读完全文并移植。
- **G. CODEX_HOME 8 处写死**（产品改动，等定夺）：详见记忆
  `codex-host-ignores-codex-home.md`。
- **H. autoplan 阶段小结缺逐字模板**（产品改动，等定夺）：见第 7 条末尾的 (a)。

## 四、当前状态

- 上次推送 `a5e7173`；本轮改动**未提交**（22 个改动文件 + 2 个新文件）。
- `bun test`：**570 pass / 0 fail / 64 skip / 77 文件**。typecheck 0。
- ⚠️ **lint 不覆盖 `test/`** —— 实测 `bunx eslint test/...` 全部报
  "File ignored because no matching configuration was supplied"。
  所以测试侧的死导入、未用变量没有任何自动检查（本轮靠手工 grep 确认）。待办。
- 付费用例全部默认关（需 `PARAX_EVALS=1` + 档位）。已真跑过的：
  auq-invocation 15 条（~$3.6）、autoplan-chain 1 条（$4.107）。
  其余付费用例**仍未真跑过**（写完即绿是因为默认 skip）。
