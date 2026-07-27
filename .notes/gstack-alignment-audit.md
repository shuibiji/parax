# gstack 测试验证体系对齐审计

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
  调用是 `/parax:plan`。**前缀机制已经规避。**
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

## 二、【未读·推理】—— 不得排进计划，要做先读

- **LLM 评委**（`test/llm-judge-recommendation.test.ts` 185 行 +
  `test/helpers/llm-judge.ts` 321 行）：只读过它 import `@anthropic-ai/sdk`
  且需 `ANTHROPIC_API_KEY`（本机无）。**实现没读。**
- **其余 10 个防泄密测试**：只读了 `redact-engine`。`redact-audit-log`、
  `redact-pattern-lint`、`gstack-redact-cli`、`document-skills-redaction`、
  `gstack-config-redact-keys`、`ship-template-redaction`、
  `redact-doc-resolver`、`redact-engine-autoredact`、`secret-sink-harness`
  （只读过文件头 6 行）—— **均未读**。
- **`parity-sectioned` / `parity-baseline-integrity`**（88 + 145 行）：
  只读了 `parity-suite`。这两个未读。
- **166 个里剩下约 140 个**：只读过各自 `@fileoverview` 的一两句，
  **没有逐条比断言**。所谓"parax 已有对等能力"的判断建立在这个层面上，
  不是逐条验证过的。

---

## 三、待办（只列已确认的，按"坏了会怎样"排）

- **A. 分段三项**（免费，小）：生成孤儿、manifest 被动契约、section id 唯一。
  加进 `test/helpers/carve-guard-checks.ts` + 反面用例。
- **B. 技能名前缀守卫**（免费，小）：钉住产物注册名带 `parax-` 前缀。
  `plan`/`review` 撞内置，前缀一丢就复现 gstack 那个真事故。
- **C. 覆盖矩阵分档维度**（免费，小）：SKILL_COVERAGE 加 gate/periodic，
  断言每技能至少一条 gate。
- **D. 黄金基线**（免费，中）：建 `test/fixtures/parity-baseline-<版本>.json`，
  比 mustContain / headings / maxSizeRatio / minBytes / maxSkeletonBytes。
  parax 13308 行散文目前无任何防改坏守卫。

## 四、当前已知未闭环（与本审计并列）

- `test/auq-harness-audit.test.ts` 报红：11 个交互技能只有 `plan` 有
  `canUseTool` 覆盖。门是对的，缺口是真的。
- `test/skill-e2e-auq-invocation.test.ts` 首航挂过（12 轮不够，代理跑去读
  node_modules），已改 30 轮 + "轮次耗尽≠没问"分开报，**尚未重跑验证**。
- 这两个文件**未提交**（门红，提交会让 CI 常红）。
