# 散文验证方法 · 当前事实

这份文件记录 parax 怎样验证 `SKILL.md`、模板、resolver 输出和模型是否按散文执行。
参考仓库是 `~/.cache/parax-gstack-ref/`。对应关系按测试实际喂入什么、执行什么、检查什么建立，
不按文件名或业务名称配对。

## 一、七类方法

| 方法 | gstack 的对应测试 | parax 当前对应 |
|---|---|---|
| ① 静态逐字与顺序检查 | `test/carve-section-ordering.test.ts:20-22` | 分段顺序、承重短语、标题、resolver 消费关系等静态断言 |
| ② 反向改动证明检查会失败 | `test/carve-guards-negative.test.ts:63-100` | 分段顺序、散文规则、resolver 覆盖和技能覆盖的反向测试 |
| ③ 登记表与盘面完整性检查 | `test/carve-guard-completeness.test.ts:18-20`、`test/skill-coverage-matrix.test.ts:25-54` | 自动发现技能和分段，并与唯一登记表求差集 |
| ④ 抽出散文命令真实执行 | `test/context-save-hardening.test.ts:77-349`、`test/ship-version-sync.test.ts:119-224`、`test/learnings-injection.test.ts:7-62` | 19 个测试文件把散文里的 bash / `bun -e` 命令送进真实子进程 |
| ⑤ 合成记录喂生产逻辑 | `test/required-reads.test.ts:13-41`、`test/question-log-hook.test.ts:83-285`、`test/agent-sdk-runner.test.ts:229-826`、`test/transcript-section-logger.test.ts:25-136` | 手造 transcript、hook 载荷和桩结果，调用真实解析与判断函数 |
| ⑥ 尺寸与预算回归 | `test/skill-size-budget.test.ts:58-235` | 每技能、分段骨架、总语料和技能目录常驻 token 四类比较 |
| ⑦ LLM 语义判断 | `test/llm-judge-recommendation.test.ts:39-185`、`test/helpers/llm-judge.ts` | `test/helpers/llm-judge.ts` 加四个外部调用方及 helper 自测 |

七类方法在 parax 都有实现。这里的“有实现”只说明验证手段已经接上，不等于每条业务路径都已经
跑过真实代理端到端测试。具体业务覆盖仍由 `test/helpers/skill-coverage-registry.ts` 和对应测试负责。

## 二、每类方法证明什么

### ① 静态逐字与顺序检查

适合验证能够机械判定的事实：

- 某个标题、固定字段或承重短语存在。
- A 在 B 之前，STOP 指令在延迟加载内容之前。
- 模板占位符有 resolver，resolver 有真实消费方。
- 生成产物与模板一致。

parax 的主要实现包括：

- `test/carve-section-ordering.test.ts`
- `test/helpers/carve-guard-checks.ts`
- `test/static-guards.test.ts`
- `test/resolver-consumer-matrix.test.ts`
- `test/resolver-render-matrix.test.ts`
- `test/parity-baseline.test.ts:122-174`

静态断言只承诺逐字和结构。它不能可靠判断否定、Markdown 语境或同义改写，语义问题不能继续扩张成
正则黑名单，应交给代码执行、真实运行或 LLM 判断。

### ② 反向改动证明检查会失败

一条检查自己能通过，不代表它真的能发现错误。反向测试要故意删掉或打乱被保护内容，确认生产检查
返回失败。当前例子包括：

- `test/carve-section-ordering-negative.test.ts`
- `test/prose-guards-negative.test.ts`
- `test/resolver-coverage-negative.test.ts`
- `test/skill-behavior-coverage-negative.test.ts`
- `test/skill-command-contract-negative.test.ts`
- `test/skill-coverage-negative.test.ts`

涉及写盘或重新构建的反向验证还必须做到：锚点唯一命中、改动确实写入磁盘、改动到达被测产物、
`try/finally` 恢复，并核对 Git HEAD、refs 和工作区状态没有变化。锚点不唯一时只能报告跳过，不能把
它说成“检查没有发现问题”。

### ③ 登记表与盘面完整性检查

这类测试防止“新文件没有被任何测试登记”。gstack 用盘上分段技能集合对比 `CARVE_GUARDS`，并用
覆盖矩阵检查每个技能都有测试策略。parax 的对应机制是：

- `test/helpers/skill-coverage-registry.ts:55-206`：`SKILL_COVERAGE` 登记技能、运行模式、方法和层级。
- `test/helpers/skill-coverage-registry.ts:208-303`：`CARVE_GUARDS` 登记分段顺序、必读分段和真实测试归属。
- `test/carve-section-ordering.test.ts`：盘上分段与登记表自洽。
- `test/skill-coverage.test.ts`：盘上技能与覆盖登记自洽。
- `test/required-reads.test.ts:93-145`：必读清单、真实测试归属和消费者接线自洽。
- `test/parity-baseline.test.ts:222-226`：基线覆盖盘上每个技能。

完整性检查验证“都被登记”，不替代每一项自己的行为断言。

### ④ 抽出散文命令真实执行

计数采用数据流判据，不采用同文件关键词共现：测试必须从生成技能、模板或 resolver 产出的散文中
取得 bash / `bun -e` 命令，并把同一段命令送进真实子进程。只在同一个测试文件里读过 `SKILL.md`
又另外跑过 Bash，不计入这一类。

当前严格核准为 19 个文件：

1. `test/autoplan-aggregation-run.test.ts`
2. `test/codex-session.test.ts`
3. `test/context-checkpoint-flow.test.ts`
4. `test/diff-scale-run.test.ts`
5. `test/freeze-setup-run.test.ts`
6. `test/implement-case-staleness-run.test.ts`
7. `test/implement-progress-detect-run.test.ts`
8. `test/plan-collision-guard-run.test.ts`
9. `test/plan-tune-stats-run.test.ts`
10. `test/preamble-bash-execution.test.ts`
11. `test/resolver-question-tuning.test.ts`
12. `test/ship-merge-base-run.test.ts`
13. `test/ship-release-bash-run.test.ts`
14. `test/skill-bash-executable.test.ts`
15. `test/skill-behavior-coverage.test.ts`
16. `test/tasks-writer-reader-run.test.ts`
17. `test/test-framework-detect.test.ts`
18. `test/upgrade-identity-run.test.ts`
19. `test/upgrade-install-repair.test.ts`

`test/pipeline-handoff-chain.test.ts` 不计入：它读取 plan-case、implement 和 ship 的技能散文，也执行
独立构造的 shell 命令，但没有把读出的散文命令送进 shell。它验证的是产物交接，不是散文命令执行。

这类测试能发现 shell 语法、引号、环境变量、时间比较、路径和真实 CLI 接线问题；仅做字符串包含
断言发现不了这些问题。

### ⑤ 合成记录喂生产逻辑

当被测机制的输入是 transcript、hook 事件、JSONL 或 SDK 事件流时，测试应手造真实输入形状，再调用
生产解析函数，不要在测试里重写一套判断逻辑。

required-reads 的当前接线是：

- `test/helpers/transcript-analysis.ts:64-98` 的 `extractSectionReads` 和 `missingRequiredReads` 是合成记录与真实代理测试共用的判断函数。
- `test/required-reads.test.ts:53-90` 覆盖全读、漏读、全部漏读、Read 失败、错误路径和额外读取。
- `test/helpers/skill-coverage-registry.ts:208-300` 的 `CARVE_GUARDS[*].requiredReads` 是唯一名单。
- `test/required-reads.test.ts:93-145` 检查真实代理测试从该名单取值并调用 `missingRequiredReads`。
- `test/skill-e2e-main-workflows.test.ts` 和 `test/skill-e2e-ship-section-loading.test.ts` 消费真实运行记录。

因此，登记表自洽和“代理运行时真的读了分段”是两件不同的检查，两者都需要。

### ⑥ 尺寸与预算回归

`test/parity-baseline.test.ts` 当前检查：

- 每技能总内容不超过基线的 1.10 倍，且不少于基线的 85%：`test/parity-baseline.test.ts:153-173`。
- 分段技能的常驻骨架不超过基线的 1.10 倍：`test/parity-baseline.test.ts:168-173`。
- 全部技能总语料不超过基线的 1.25 倍：`test/parity-baseline.test.ts:230-255`。
- frontmatter description 估算出的常驻目录成本不超过 7000 token：`test/parity-baseline.test.ts:258-286`。

正当超标通过 `PARAX_SIZE_BUDGET_OVERRIDE_REASON="理由"` 放行；
`test/helpers/budget-override.ts:35-109` 会把理由和实测数字追加到
`~/.parax/analytics/spend-overrides.jsonl`。测试必须隔离 `HOME`，不能写用户真实目录。

### ⑦ LLM 语义判断

逐字和结构断言先跑；只有“换一种说法是否仍表达同一规则”“一份报告是否覆盖了所有语义项”这类
问题才交给模型。

parax 的共用实现是 `test/helpers/llm-judge.ts`：

- `judgeConsistency` 在来源少于两份或抽取为空时不调用模型，直接失败：`test/helpers/llm-judge.ts:309-339`。
- `judgeCoverage` 拒绝空清单，空文本按全部漏掉处理：`test/helpers/llm-judge.ts:458-483`。
- 被判文本包装为不可信输入，不能成为判官的新指令。
- 无法解析的模型回复按失败处理，不得静默报绿。
- 返回分数会钳制到合法范围。

四个外部直接调用方是：

- `test/cross-file-rule-consistency.test.ts`
- `test/ship-changelog-coverage.test.ts`
- `test/skill-e2e-carve-ab.test.ts`
- `test/skill-e2e-ship-changelog-coverage.test.ts`

`test/llm-judge.test.ts` 用桩调用者验证 helper 本身，不花模型费用。真实模型调用仍是显式开启的测试，
普通 `bun test` 不应悄悄产生费用。

## 三、层级、成本和方法要分开写

测试头部使用三项元数据：

```text
Tier: gate | periodic
Cost: free | paid
Method: <它实际怎样验证>
```

- `gate` / `periodic` 表示运行频率。
- `free` / `paid` 表示是否调用外部模型或收费服务。
- `Method` 说明输入从哪里来、经过哪段生产代码、最后检查什么。

三项不能互相代替。`gate` 也可能是付费的轻量语义判断，`periodic` 也可能是免费的长时测试。
真实模型测试统一经过 `test/helpers/e2e-fixture.ts:112-123` 的 `evalsEnabled(tier)`：没有
`PARAX_EVALS` 时跳过；`PARAX_EVALS_TIER` 选择层级；`PARAX_EVALS_ALL=1` 才同时启用两层。

## 四、选择方法的顺序

1. 能逐字或按结构判定的，先写静态断言。
2. 静态断言要有反向改动，证明错误输入确实会失败。
3. 有登记表的机制，要自动对比盘面，防止新增内容漏登记。
4. 散文里有可执行命令，就抽取同一段命令真实运行。
5. 输入是 transcript、hook、JSONL 或 SDK 事件流，就手造真实形状喂生产逻辑。
6. 体积和常驻成本用版本化基线比较。
7. 只有不能稳定机械判定的语义问题才调用 LLM，并先验证判官能识别完整样例和故意删项的样例。

选择方法按被测内容的类型，不按 parax 与 gstack 是否有同名业务。没有同名技能，不代表没有可参考的
测试方法；有同名文件，也不代表机制相同。
