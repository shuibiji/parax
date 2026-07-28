# 生成器对应地图（parax ↔ gstack）

2026-07-28 建。**按内容搜出来的，不是按文件名猜的。**

## 为什么要这张表

第一版我按文件名分了"两边都有 / 只有 gstack / 只有 parax"三类，用户一质疑就全塌了 ——
我说"parax 独有"的 6 个（model-overlay、plan-mode、question-tuning、slug-setup、
explain-prompt、completeness），**gstack 全都有**，只是装在别处。

两边的装法根本不同：

| | gstack | parax |
|---|---|---|
| 顶层 | **按领域分文件**（`review.ts` 一个文件塞好几个生成器）22 个 | **一个生成器一个文件** 26 个 |
| preamble 层 | `generate-*.ts` 24 个 | `gen-*.ts` 17 个 |

目录路径本身是对齐的（`scripts/resolvers/` + `resolvers/preamble/`，
提交 `f8bdb43` "rename generators/ to resolvers/, **matching upstream**"）。
**不对齐的是文件怎么切**，而这不影响运行 —— 生成器是纯函数，
`index.ts` 那张表把占位符映射到函数，跟函数住哪无关。

**结论：不建议为对齐而重构文件组织。** 动 26 个文件 + 映射表，风险不小，
换来的只是"看起来更像"，构建产物零变化。真问题（比对困难）由这张表解决。

## 做法

抽每个生成器**输出**里的特征串（markdown 小标题、加粗短语、环境变量名），
拿去 gstack 的 `scripts/` 与 `test/` 全库 `grep -F`。搜到 = 有对应物。

## 对应关系（29 个已定位）

### 顶层生成器

| parax | gstack 落点 |
|---|---|
| `gen-anti-shortcut` | `resolvers/review.ts` |
| `gen-base-branch-detect` | `resolvers/index.ts`（注册表层） |
| `gen-benefits-from` | `resolvers/review.ts` |
| `gen-capture-learnings` | `resolvers/learnings.ts` |
| `gen-co-author-trailer` | `resolvers/index.ts` |
| `gen-codegraph-probe` | 只在 test 命中；gstack 无 codegraph 业务，**待人工判** |
| `gen-confidence-calibration` | `resolvers/confidence.ts` |
| `gen-exit-plan-mode-gate` | `resolvers/review.ts` ✅ 已比完并补守卫 |
| `gen-parax-review-log` | `resolvers/review.ts` + `preamble/generate-completion-status.ts` |
| `gen-plan-file-review-report` | `resolvers/review.ts`（3 处命中） |
| `gen-plan-sections` | `resolvers/review.ts` |
| `gen-preamble` | `resolvers/index.ts` + `scripts/gen-skill-docs.ts` |
| `gen-review-completion-audit` | `resolvers/review.ts` |
| `gen-review-dashboard` | `resolvers/review.ts` |
| `gen-review-parallel-checklists` | `resolvers/review-army.ts` |
| `gen-review-scope-drift` | `resolvers/review-army.ts` + `resolvers/testing.ts` |
| `gen-sections` | `resolvers/sections.ts` |
| `gen-tasks-section` | `resolvers/tasks-section.ts`（3 处命中） |

**注意 `review.ts` 一个文件对应 parax 至少 7 个生成器** —— 这就是"按领域切"
与"一个一个切"的差别，也是按文件名比必然误判的原因。

### preamble 层

| parax | gstack 落点 |
|---|---|
| `gen-ask-user-format` | `preamble/generate-ask-user-format.ts` ✅ 已比完并补守卫 |
| `gen-completeness` | `preamble/generate-completeness-section.ts` |
| `gen-completion-status` | `preamble/generate-completion-status.ts` |
| `gen-confusion-protocol` | `preamble/generate-confusion-protocol.ts` |
| `gen-context-health` | `preamble/generate-context-health.ts` |
| `gen-explain-prompt` | 散在 `generate-ask-user-format.ts` + `generate-preamble-bash.ts` |
| `gen-first-run-guidance` | `preamble/generate-first-run-guidance.ts` |
| `gen-model-overlay` | `resolvers/model-overlay.ts`（**gstack 在顶层，parax 在 preamble/**） |
| `gen-plan-mode` | 内联在 `generate-completion-status.ts` / `generate-preamble-bash.ts` |
| `gen-preamble-bash` | `preamble/generate-preamble-bash.ts` ✅ 已比完（差异均为 parax 无此业务） |
| `gen-question-tuning` | `resolvers/question-tuning.ts`（**gstack 在顶层**） |
| `gen-routing-injection` | `preamble/generate-routing-injection.ts` |
| `gen-upgrade-check` | `preamble/generate-upgrade-check.ts` |
| `gen-voice-directive` | `preamble/generate-voice-directive.ts` |
| `gen-writing-style` | `preamble/generate-writing-style.ts` |

## 搜不到对应物（10 个）—— 逐个要人工判，**不得据此断言"独有"**

搜不到有三种可能：真独有 / 特征串选得不好 / gstack 用完全不同的措辞实现同一件事。
**必须逐个读两边原文才能定，这里只记"自动搜没搜到"。**

- `gen-counter-evidence`
- `gen-outside-voice`
- `gen-review-adversarial-step`
- `gen-review-cross-dedup`
- `gen-review-suppressions`
- `gen-test-failure-triage` ← gstack 有 `preamble/generate-test-failure-triage.ts`，
  **名字对得上但特征串没命中** → 很可能内容差异大，优先比
- `preamble/gen-search-before-building` ← 同上，gstack 有
  `preamble/generate-search-before-building.ts`
- `preamble/gen-slug-setup`
- `gen-plan-question-format`
- `gen-prior-learnings`

## 下一步怎么用这张表

按表逐个比内容。优先级：

1. **名字对得上但特征串没命中的 2 个**（`test-failure-triage`、
   `search-before-building`）—— 最可能是"抄来之后改动很大"，风险最高
2. **`review.ts` 那一族 7 个** —— 一个 gstack 文件对应 parax 7 个，
   最容易在拆分时漏掉内容
3. 其余按 `.notes/remaining-plan.md` 的顺序

## 已比完的（2 个）

- `preamble-bash`：内容对得上。gstack 多出的遥测/gbrain/Conductor/检查点/
  仓库模式/vendored/SKILL_PREFIX/MODEL_OVERLAY 回显，**parax 全无这些业务**
  （当场查过 scripts/ bin/ skills/ hosts/），不算缺口。
  唯一存疑：gstack 开场白自动加载经验库（`generate-preamble-bash.ts:84-93`，
  >5 条就自动搜 3 条），parax 不做而 parax **有**经验库。**【未核】**
- `ask-user-format`：内容对得上，parax 更全（201 行 vs 128 行，多出双尺度工时、
  子会话不可逆保护、CJK、回复对号）。补守卫时当场抓出生成器文件头写"10 个消费方"
  而实为 11 个（漏 `ship`）—— 判据已改为按 `preamble-tier` 推导，不用手写清单。
