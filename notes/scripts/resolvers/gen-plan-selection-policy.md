# gen-plan-selection-policy

## Purpose

`scripts/resolvers/gen-plan-selection-policy.ts`：选择正式计划并保留严格读取结果。

调用方允许独立执行，且用户已明确本次按直接需求或准确非 Plan 来源独立完成时，沿用该入口已有的独立分支和输入。已经采用的主要 Plan 继续约束其所属任务；补充非 Plan 材料沿调用方已有的输入规则消费，保留原 Plan 约束。用户明确改变需求来源时，按调用方已有的来源变更规则处理。其余需要选择 Plan 的情况使用下述公共流程。专门评审或编排正式 Plan 的入口保留原有的必需输入要求。

输入模式为 `required`、`plan-review`、`plan-design-review`、`choose`、`standalone`、`explicit` 或 `skip`。`explicit` 供 Shotgun 写回，只用明确获准的正式引用；没有指定目标时列出候选供用户选择，省去默认选择块。其余模式按以下顺序处理：

1. 用户指定了正式引用时，直接严格读取该方案。
2. 用户要求列出、换选或查看旧计划时，即使上游已有引用，也用 `list` 列出候选。`PARAX_PLAN_CANDIDATE_LIST_BEGIN/END` 之间的命令按编号中的时间、完整编号倒序返回 `PLAN_CANDIDATE=<ref>` 和含引用、标题及问题陈述的摘要 JSON。展示正式引用和 `planBase.sections.problemStatement`。用户选定后再严格读取，列表位置、更新时间和 `Supersedes` 都不代替用户选择。
3. 没有换选要求时，严格读取上游或本次会话带入的 `PLAN_FILE`，不再查找。
4. 没有带入引用时，运行 `select-default`。优先使用 `_BRANCH`，缺省时查询当前 Git 分支，游离时使用 `HEAD`。按库中原分支名精确匹配，当前分支优先，其次是全项目；组内按 `updated_at`、`plan_key` 倒序取第一份。返回 `PLAN_SELECTED=<ref>` 和严格快照。核对问题陈述和当前目标：匹配就说明所选引用与目标，复用快照；不符就走无计划出口，不打开列表。

正式引用、可读编号和完整快照见 [Formal Plan](../../plan-doc.md#formal-plan)。只从 `parax_plans` 查询当前项目的候选，用 `plan_key` 组成正式引用。项目缺席或查询成功且未找到候选时返回 `NO_PLAN`。查询失败保留原诊断和退出码，舍弃部分结果，不转成缺席或改选。

明确指定、上游带入或用户点选的 `PLAN_FILE` 共用 `read-published` 严格读取块。失败时保留命令的 stderr 和退出码，另在 stderr 打印 `Plan read failed: <PLAN_FILE>`。默认选择由命令内部严格读取，失败时保留原错误。采用方案后沿用同一 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`，不重复读取。可选材料读取失败时，略过该材料，继续已有独立工作；直接需求缺必要信息时只补问该信息。必需方案缺席或读取失败时，保留已确认的需求和目标，只停依赖该方案的步骤。未采用方案的独立工作沿用调用方已有的空引用、null 或 none，略过依赖该方案的检查、报告和写回。

## Flow

```text
构建时检查 mode → 非法则拒绝构建
明确独立输入且调用方允许独立执行 → 沿用独立分支
主要 Plan 已采用 → 补充材料保留原约束；改变来源交调用方处理
选择方案 → 明确指定 → 严格读取
         → 要求列出或换选，或 explicit 缺目标 → list → 展示摘要 → 用户选择 → 严格读取
         → 上游已带入 → 严格读取
         → 其余 → select-default → 分支优先，再按更新时间及编号倒序 → 严格快照
                → 目标匹配 → 告知引用和目标；不匹配 → 无计划出口
无候选 → 按 mode 的无计划出口处理，保留本次任务必需输入要求
查询或读取失败 → 保留诊断和退出码 → 可选材料略过；必需方案只停依赖步骤
采用方案 → 保留完整快照和正式引用，传给后续阶段
独立工作 → 保留空字段，略过依赖该方案的检查、报告和写回
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法 mode | 拒绝构建 | 抛出 unknown plan selection mode | 参数反例含原型链上的属性名 |
| 独立输入 | 允许且用户明确选定独立来源时沿用原分支 | 不自动挂接历史方案 | 必需方案的入口保留原要求 |
| 补充材料 | 已采用的 Plan 保持约束 | 来源改变沿用调用方规则 | 补充图片不解除原需求 |
| 显式或已有引用 | 不重新发现 | `read-published` | 读取错误保留原诊断和准确引用 |
| 用户换选 | 列出引用和问题陈述，点选后读全文 | `list` 后执行严格读取块 | 摘要可列，正文损坏的方案选中后报错 |
| 默认选择 | 原分支优先，无匹配再取全项目 | `select-default` 按更新时间及编号倒序 | 游离分支、跨作者、同时间、同尾分支名、编号时间与更新时间不同 |
| 目标不符 | 走无计划出口 | 不展开列表 | 核对 Problem Statement |
| 无计划 | required 提议前置 Skill；两种专用评审停止并建议先运行 `/parax-plan`；choose 交调用方 | standalone 允许独立执行，skip 跳过报告，explicit 保留图片并跳过写回 | 必需输入缺失时只停依赖步骤 |
| 查询或读取失败 | 保留原错误，舍弃部分结果 | 可选材料略过，必需方案只停依赖步骤 | 原退出码，保留需求，不改选，不输出 NO_PLAN |
| 成功快照 | 采用完整对象及正式引用 | 默认选择复用快照，其他选择严格读取一次 | 两种专用评审在阶段间传递，其余模式同时交下游 |

## Dependencies

注册表只传 mode。调用方提供 `PARAX_ROOT` 和可选的 `_BRANCH`。`bin/parax-plan.ts` 按当前项目执行 `list`、`select-default` 和 `read-published`。`required` 的无计划出口见 [Prerequisite Skill Offer](gen-benefits-from.md#flow)。

## Tests

`test/gen-plan-selection-policy.test.ts` 验证非法参数，核对七种模式的无计划出口，比较六种默认模式的 Bash 块，并核对 `explicit` 只使用获准目标或列选，并在真实夹具中执行发现、列选和正式引用读取，核对所选引用、快照、错误输出和退出码。`test/plan-selection-prose.test.ts` 比较六种模式的公共正文，分别核对六个无计划出口和两类引用交接。`test/plan-discovery.test.ts` 验选择优先级，并通过公共渲染接口核对全部 14 处模板及其模式：

| Mode | Consumers |
|---|---|
| `required` | autoplan、plan-case-review、plan-eng-review |
| `plan-review`、`plan-design-review` | 各自的同名入口 |
| `choose` | implement、design-consultation 的 intake-and-system 分段 |
| `explicit` | design-shotgun 的 feedback-and-approval 分段，只用获准引用或用户选择的候选 |
| `standalone` | design-html、review、ship、qa 和 qa-only 的 intake 分段 |
| `skip` | codex |

`test/resolver-consumer-matrix.test.ts` 从实际模板核对注册和消费名单，检查产物中的严格读取及快照交接。`test/touchfiles.test.ts` 核对生成器改动会选中哪些付费套件。

`test/skill-e2e-dynamic-generators.test.ts` 单独把生成文字和封闭情境交给模型，核对五类决定：分支优先与全项目回退、默认目标不符时走无计划出口、独立输入与主要 Plan 的补充材料、可选 Plan 失败后继续独立工作、必需 Plan 失败时只停依赖步骤。这些情境核对模型返回的 JSON，不调用工具。

`test/skill-e2e-exception-branches.test.ts` 检查必需 Plan 缺失时的处理、显式引用读取失败时保留诊断且不改代码，以及用户点选前展示候选引用和对应目标、不准备修订。`test/skill-e2e-no-plan-branches.test.ts` 用生成块标记、`NO_PLAN` 和夹具的准确目录识别默认查找，检查 spawned 会话未获独立实施授权时停止。这两份测试核对真实 Skill 行为；付费测试须另行获准后运行。
