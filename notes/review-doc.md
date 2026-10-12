# Review Contract

## Purpose

`/review` 审查当前实现是否满足已确认需求，查明真实代码问题，按授权修复并验证，最后交付结论和机器记录。它不是重新规划、发布或浏览器审查入口。

有正式 Plan 时，以完整 Plan 为需求依据，并核对存在的独立 CASE、工程约束和适用设计材料；无 Plan 时，可以根据明确请求和实际差异独立审查，不强制补跑规划链，也不授予某份 Plan 的发布准入。

代码审查、发现处置、待办和文档检查、独立复核、记录的骨架对齐同名参考。技术清单和全部公共动态构建引用 ParaX 的独立合同；TS、脚本和散文是实现方式，不以文件形式判断是否对齐。已有正确职责继续复用，不为统一形式重新实现。

## Governing Rules

- 本合同定义 Review 的最终流程、输入输出、直接消费边界及验证要求，不扩展为其他 Skill 或公共机制的重构合同。
- 前言、全部生成器和公共构建保持封版。这里只规定使用哪个既有能力、何时使用以及怎样消费结果；能力不足或与业务冲突时报告准确缺口，不新增占位、生成器、模式或备用接口。
- 对齐只允许六类差异：去掉人物角色视角；排除参考项目自身产品业务；排除用户明确不要的功能；同一机制由 TS 或脚本保证；用户确认的 ParaX 业务；ParaX 自有动态构建。调用时机按参考流程配对，不用“公共能力相同”掩盖顺序不同。
- Plan、CASE 和设计产物的生产者继续拥有其格式、修订、批准和发布权限。Review 只读这些产物，不为通过检查修改需求、降低验收标准或伪造批准。
- 代码修复只在本轮授权范围内进行；明确的只读、文件边界和对外写入限制优先。不创建分支或工作树；本入口不提交、推送、创建 PR、运行 Ship 或改变认证。公共通用步骤不能扩大这些权限。
- 结构合法、命令成功、模型意见一致和业务验证通过分别报告。公共工具的独立验证不代替本 Skill 的运行验证。

## Contract Relations

| Producer or consumer | Contract | Review boundary |
|---|---|---|
| Formal Plan | [Plan](plan-doc.md#formal-plan) | 消费准确路径和完整严格快照；新发布与原地修订按生产者规则区分 |
| Requirement review | [Plan Review](plan-review-doc.md) | 消费已写回 Plan 的需求、范围和需求失败模式；不另读 Plan Direction 代替正式需求 |
| Design planning | [Plan Design Review](plan-deisgn-review-doc.md) | 消费 Plan 中适用的设计文字和批准图片引用，不以记录或评分代替实际约束 |
| CASE producer | [Plan Case Review](plan-case-review-doc.md#case-artifact-and-publication) | 同一 Plan 的独立 CASE；主审结果和应用实现、测试证据分开 |
| Optional CASE audit | [Case Review](case-review-doc.md) | 可选复审不替代主审，不作为代码 Review 的准入前置 |
| Engineering review | [Plan Eng Review](plan-eng-review-doc.md) | 消费工程失败模式、任务和真实记录；QA Test Plan Artifact 不当作 CASE 或运行结果 |
| Implementation | [Implement](implement-doc.md) | 接收实际代码、测试、验证结果、准确 Plan 和可选材料；保留有效进度，不重做已经核实的工作 |
| Design references | [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | 只消费实际获准且仍适用的输出，不借消费取得写回或批准权限 |
| Prototype | [Design HTML](design-html-doc.md) | 仅用户选用时读取准确成品及源码；不是运行页面或新批准图 |
| Running-page audit | [Design Review](design-review-doc.md#audit-artifacts) | 消费准确报告、截图和基线，不要求额外运行身份或完整修复汇总 Ledger |
| QA evidence | 既有 `parax-qa-run.ts list`、`check-current` 及 QA 产物接口 | 可选辅助证据；不代替完整 Plan、CASE、代码审查或真实设计判断 |
| Ship clearance | [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) | Review 写真实记录；下游自己判断准入，不把推荐 Ship 当作授权 |

## Inputs and Outputs

| Artifact | Location and identity | Read or write |
|---|---|---|
| Formal Plan | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`；命名、选择和快照以 Plan 合同为准 | 通过严格 reader 读取；不直接编辑 |
| CASE | 同一项目状态目录的 `cases/<plan-stem>/CASE.md`；stem 只去掉准确 Plan basename 最后的 `.md` | 读全文，核对已有报告链接、结构和图片关联；不写 |
| Engineering and implementation constraints | 同一 Plan 的 `failureModes`、`engFailureModes`、`implementationTasks` 及完整正文 | 分别消费，不混用所属职责 |
| Design system | 仓库根目录 `DESIGN.md` | `DESIGN_SYSTEM_POLICY:consumer`；不创建、不补写 |
| Approved images and prototypes | Plan 的准确图片引用、已选目录批准、用户选定的 finalized 成品 | 使用生产者的读取接口；不按最新文件替换所选参考 |
| Design audit | slug 状态目录下 `designs/design-audit-YYYYMMDD/design-audit-<domain>.md`、同目录 baseline/截图，以及项目索引 | 读取准确选定报告及实际证据；不写、不新增 `audit list` 协议 |
| QA run | 上游交接或现有严格列表中选定的准确 run directory | 读取并调用现有 currentness 检查；不运行 QA 流程来补造记录 |
| Project TODOs | 仓库根目录 `TODOS.md` | 只经既有 check/add/annotate-fixed；不直接拼改 Markdown，不 complete |
| Review result | 会话结论；slug 项目目录下既有 `{branch}-reviews.jsonl` | 模型提供语义 JSON，`parax-review-log.ts write` 管理正式序列化、身份和严格回读 |
| Public step records | 既有对抗复核记录、经验和决定记录 | 各公共步骤按独立合同写入，不加一份 Review 汇总副本 |
| Optional PR feedback history | 项目 `greptile-history.md` 与状态根目录同名全局汇总 | 仅有真实反馈处置时按 Optional PR Feedback 的五列格式追加；不混入 Review Ledger |

根目录与 slug 状态目录遵守项目既定位置合同，不建立 `.notes`、仓库内设计副本、第二份 Plan、Review 恢复状态或额外指纹文件。现有跨轮去重和 QA 的内容校验有明确业务用途，沿用其字段；不为证明“检查过”新增哈希。

## Execution Flow

公共节点包含所链接独立合同的适用分支；下图规定本入口的执行位置和返回位置，不重新定义公共内部状态。正文、图和 Branch Table 使用同一业务分支。

```text
Entry
  → tier 2 Preamble → Base Branch Detect → SECTION_INDEX:review → branch-policy status
      ├─ 策略/默认分支/HEAD 不可确认 → 报告并停止
      └─ 可确认 → 更新可用基线并检查有效差异
          ├─ 确认无差异 → 结束；未开始审查，不写 review 行
          ├─ 差异未知 → 保留 unknown；不能当作空或用 git diff HEAD 顶替
          └─ 分支提交/暂存/未暂存/未跟踪变化 → 在当前分支继续
  → PLAN_SELECTION_POLICY:standalone
      ├─ 正式 Plan → 完整快照与准确路径
      ├─ NO_PLAN → 独立代码审查；不补造 Plan/CASE
      └─ 读取错误/相关性未确认 → 按公共选择出口停止或等待
  → Scope Drift → plan-completion Section
      ├─ 无可用意图来源 → 按公共规则跳过该审计
      ├─ 差异/未做/不可验证 → 公共完成度处理；真实未决进入最终结论
      └─ 已核对 → 继续
  → Read core checklist
      └─ 文件缺失/不可读 → 停止，不凭记忆替代
  → Optional PR Feedback: 获取和保护
      ├─ 无 PR/接口或保护失败/无评论 → 跳过此可选步骤
      └─ 有评论 → 项目历史过滤
          ├─ 无历史/历史有坏行 → 只忽略缺席或坏行，继续分类
          └─ 同仓库/文件/类别的 fp → SUPPRESSED；其他不抑制
          → VALID & ACTIONABLE / VALID BUT ALREADY FIXED / FALSE POSITIVE / SUPPRESSED
          → 保留真实分类，修复阶段再处理和回复
  → 更新基线 → CodeGraph Probe → 取得完整有效 diff，全文读修改及未跟踪文件
      ├─ 目标不可完整读取 → review-integrity；不能批准
      └─ 完整目标 → 核对本轮输入
          ├─ 有 Plan → 完整需求；需求/工程失败模式及任务分别消费
          │   ├─ CASE 文件与引用都无 → 省场景检查，不省完整需求
          │   ├─ CASE 存在 → 全文、归属、结构、完整批准图关联
          │   └─ CASE 错引用/缺目标/不可读/坏结构 → 停止依赖它的审查
          ├─ 无工程记录/可选规划阶段未跑 → 说明，不新增前置门
          ├─ DESIGN_SYSTEM_POLICY:consumer；设计参考未选/不存在 → 不补造；必要要求缺证据仍未验证
          ├─ 选定设计参考 → 正式 reader 和真实内容；错误不当缺席
          ├─ QA 未选 → not_attached，不据此阻断
          └─ QA 已选 → 严格读取和 check-current
              ├─ 当前 PASS → 只作辅助证据
              ├─ FAIL/过期/UNVERIFIED → 保留实际状态和影响
              └─ 读取/解析失败 → 停止该依赖，不伪造 NOT_APPLICABLE
  → Version queue advice
      ├─ 无适用版本/离线/平台或读取不可用 → 不输出占位结论
      └─ 有有效信号 → 一行提示；不改版本，不阻断
  → Project slop scan
      ├─ 未提供/失败无有效结果 → 跳过或说明限制
      └─ 有诊断 → advisory；不直接变成阻断发现
  → Prior Learnings → Anti Shortcut / suppressions
  → 完整需求与 CASE 合规 → 实现边界 → 核心 CRITICAL / INFORMATIONAL
  → Counter Evidence → Confidence Calibration
  → quality-checks Section：现有技术清单、合并、评分、条件漏项复查
  → Cross-review Dedup
  → Fix-First
      ├─ 用户只允许报告或限制了修改范围 → 范围外只给建议，保留实际未处理状态
      ├─ AUTO-FIX → 机械修正，实际验证，保留处置证据
      ├─ ASK 代码问题
      │   ├─ 批准 → TDD 修复；预期目标行为失败只确认 RED，然后继续 GREEN
      │   │   └─ 执行错误或非预期失败 → 不算有效 RED，进入 TEST_FAILURE_TRIAGE
      │   ├─ 明确接受不修 → skipped；不伪称修好或测试覆盖
      │   └─ 未决定/未解决 → 保持未决
      ├─ AUTO-FIX/ASK 的验证失败 → TEST_FAILURE_TRIAGE 的归属及用户选择
      │   └─ 选择修复既有失败 → 修复并重测，保留工作树改动；本入口不提交
      ├─ ASK 规划问题
      │   ├─ 现在运行对应上游 → 保留停点，执行该入口
      │   │   ├─ 有正式结果且缺口已处理 → 按实际路径重读输入，复核受影响范围
      │   │   └─ 取消/失败/没有结果/问题未解决 → 保留工作，不能算已解决
      │   └─ 稍后处理/未决定 → 不自动串链；保持未决或按明确接受记录
      └─ 公共接口不满足合同 → 报准确缺口；不新增备用机制
  → Evidence check：核实安全性、已有处理和测试覆盖等主张，展示有据发现及未验证限制
  → Optional PR Feedback: 核对实际分类、已有处置和用户决定
      ├─ VALID & ACTIONABLE → 沿 Fix-First；需决定时保留修复/确认收到/认定误报的选择
      ├─ FALSE POSITIVE → 逐项说明依据并询问，已有明确决定不重复问
      │   ├─ 回复解释 → 准备误报回复；用户确认的历史类别为 fp
      │   ├─ 照样修 → 回 Fix-First；验证修好后记 fix，不记 fp
      │   └─ 忽略 → 不回复、不修复、不新增抑制历史
      ├─ VALID BUT ALREADY FIXED → 实际证据支持后准备回复，不再问是否修复
      └─ SUPPRESSED → 静默略过，不重复回复或追加历史
      → 仅需回复的项：确认重复反馈用完整证据链；线程模糊/检测失败用初次证据回复
          ├─ 未获对外写入授权 → 只展示拟回复，不 POST
          ├─ POST 失败 → 说明失败，继续代码审查
          └─ 已获授权且成功 → 如实记录；不制造修复提交
      → 已有真实 fp/fix/already-fixed 处置 → 五列历史分别追加；类别不冒充回复成功
          ├─ 两份成功 → 报实际结果
          └─ 部分失败 → 保留已成功部分，说明失败，不假报原子回滚
  → TODOS_POLICY:review → Documentation check
      ├─ TODO missing / 无根文档 → 跳过对应可选项
      ├─ TODO invalid / 读取失败 → 停止待办流程，说明未完成
      └─ 有材料 → 只标真实修好的待办；过期文档按发现处理
  → adversarial Section
      ├─ 按公共规则省略/不可用 → 说明实际覆盖；不写成功外审
      ├─ 有新发现 → 回 Fix-First；改代码后更新受影响验证和证据
      └─ 已完成 → 保留真实结果
  → Verdict Gate
      ├─ 全部适用检查完成、无未解决发现 → APPROVE
      └─ 未解决/检查不完整/目标不可读 → BLOCKED
  → 展示真实结论、发现及覆盖限制，包括实际 Plan/CASE/QA 结果
  → 已开始审查且 Ledger 可写 → 用同一份结果严格写 review 行，两种结论都记录
      → CASE/QA 必要证据无法取得 → 省相应可选字段并记阻断原因，不伪称缺席或未选
      ├─ 写入/回读失败 → 报实际失败并停止，不声称已记账或准入
      └─ 成功 → Capture Learnings → 交付准确产物及真实结果
```

## Entry and Review Target

入口只展开一次二级前言。`BASE_BRANCH_DETECT` 提供平台和基线，随后展示 `SECTION_INDEX:review`，再调用既有 `parax-branch-policy.ts status`；只消费其合法退出码和闭集结果，策略损坏、默认分支不明或 detached HEAD 时停止。不由 Review 配置分支策略、切分支或创建工作树。

保护分支有真实待审工作时仍可以审查。是否有工作由分支提交、暂存、未暂存和未跟踪文件共同决定；干净保护分支结束，非保护分支也不因名称自动认定存在差异。批准代码质量不替代 Ship 自己的分支要求。

按参考入口和取得完整 diff 的位置更新可用远端基线。fetch 失败保留错误和本地基线限制；只使用实际可解析的 merge-base，不伪称已同步。比较目标是 merge-base 到当前工作树，另加未跟踪文件全文，不仅是 `HEAD` 或最后一个提交。差异命令非零、未跟踪清单读取失败和基线未知都不是零差异。

确认无有效差异时，不运行清单、独立复核或写成功 review 行。目标未知时保留 `review-integrity` 问题；公共质量检查和独立复核按各自防御分支执行，不能依赖伪零行数跳过。最终仍取不到完整目标时不能 APPROVE。

使用 `PLAN_SELECTION_POLICY:standalone`。显式或已有准确路径优先，其余候选、相关性、缺席和无人值守出口按公共合同。只有真实 `NO_PLAN` 才进入独立模式；读取失败或用户拒绝不相关 Plan 不等于可以自动转成无 Plan。

## Scope, Completion and Preparation

选定模式后先进行 `REVIEW_SCOPE_DRIFT`，再执行 `plan-completion` Section 内的 `REVIEW_COMPLETION_AUDIT`。范围漂移保持提示性质；完成度的来源、前 50 项上限、后备来源、手工确认、真实 TODO 和最终结论影响完全引用其公共合同。超过上限不等于剩余需求被豁免；完整 Plan 合规仍是本 Skill 的职责。

随后完整读取主清单 `skills/review/checklist.md`。缺失或不可读就停止，不用旧记忆、生成摘要或并行结果替代主清单。先准备可选 PR 反馈，再取得完整 diff 和文件；前后目标变化时，更新依赖该目标的检查，不继续沿用不适用的完成度或评论分类。

取得完整目标并核对下节材料后执行版本提示和项目已有的 slop 扫描，再引用 `PRIOR_LEARNINGS`，然后进入核心检查。经验必须真正用于本轮边界、检查或修复判断，不能把读到记录当作已经应用。

## Consume the Inputs

### Plan and Engineering

正式 Plan 只通过生产者的严格读取结果消费。快照形状引用 [Formal Plan](plan-doc.md#formal-plan)，使用完整 `body` 和真实节点；不另写宽松 Markdown 解析器，不消费 `caseReport` 或增设 CASE 路径字段。

`failureModes` 是需求评审的失败模式，`engFailureModes` 是工程评审的失败模式，`implementationTasks` 是实施任务。各自缺席按可选节点处理；任何一个列表都不能替代完整需求，也不因现状风险、`TEST?=no` 或某项尚无测试就把错误行为当作目标行为。

读取既有 `parax-review-log.ts read` 的严格数组和同次 HEAD trailer，保存这一读取结果供本阶段使用；允许准确 Plan 绑定的跨存储分支记录，不按文件所在分支排除它。工程 `clean | issues_open`、`FULL_REVIEW | SCOPE_REDUCED` 及状态含义遵守工程与公共 Ledger 合同。记录说明实际评审结果，不替代 Plan 正文或代码证据。

没有工程记录时说明缺少工程审查背景，继续本轮防御性代码检查；不把推荐链改成 Review 的硬前置。Case、设计或其他记录较新，不自动触发“必须重跑工程”的时间顺序门。任务 JSONL 或其聚合不能缩小 Plan，也不作为 Review 重新发布任务的依据。

### CASE

按准确 Plan 的固定位置读取独立 `CASE.md`，并核对统一 Plan 报告中的已有普通链接；不搜索最新 CASE，不把另一个 Plan 的文件带入本轮。只有文件和引用都不存在才是可选缺席；文件已存在而报告尚未收尾，也必须读取。

存在 CASE 时，取得完整正文，执行既有结构检查和 `checkCaseVisualTargets` 所代表的图片关联校验。图片集合来自当前完整 `approvedMockups`，不能过滤路径来放过遗漏。错链接、缺目标、不可读、坏结构和残留错误视觉关联均如实报告，不降级为缺席或用部分场景继续。

每个场景分别查实际实现和真实测试断言，保留场景 ID、代码/测试位置和执行证据。`implemented` 不能只由任务完成标记证明，`asserted` 不能只由 CASE 合法、测试文件存在或一条无关的绿色测试证明。能够证明测试实际约束该场景的 Then 才记为 true；未实现、无相应断言或证据不足记 false，不遗漏该场景。不因此新增逐场景强制变异测试机制。

CASE 没有覆盖到的需求仍逐项检查。CASE 与 Plan 冲突时，问题交生产者处理，Review 不选择较容易通过的一份作为标准，也不自行修订 BDD。

### Design

根设计系统经 `DESIGN_SYSTEM_POLICY:consumer` 只读。Plan 的 `proposedDesign`、`approvedDesignDirection`、`approvedMockups` 分别按真实含义消费；提案不等于批准，目录批准不替代 Plan 选定的准确图片，HTML 源码不等于运行页面证据。

只有用户指定、上游准确交接或经确认选定的报告/索引才进入设计证据消费。使用既有 `parax-design.ts audit report-read <report>`，需要旧基线时使用 `audit baseline-read <baseline>`。读取报告及实际引用的截图，核对 URL、范围、页面、处置结果和本轮实现是否相关。多个候选不能按 mtime 或“最新”代选；报告坏了不当作没有。

报告、baseline 和截图不是按 Plan 留存的历史快照。同日覆盖、目标不符、旧像素不可取得或实现已变时，说明适用限制，不能仅凭同一路径宣称证据仍然有效。报告中的 `verified`、`best-effort`、`reverted`、`deferred` 各按真实证据解释，不重新推导成统一 PASS。

不要求 Design Review 提供 audit run、额外 audit ID、CASE 绑定或完整修复汇总 Ledger；不调用 `audit list`，不把日期报告目录传给旧式视觉运行身份检查。共享视觉比较能力由其实际生产者和消费者拥有，本入口不为替换协议新增一套绑定机制。

没有可选页面报告可以继续代码审查；Plan 明确要求的视觉结果缺少证据时，仍是未验证要求，按完成度和发现处置处理。可以建议相应设计入口补证据，但不自动启动浏览器、生成图片、更新批准、写根 DESIGN 或把源码推断说成真实页面验证。

### QA

通过既有严格列表和本轮保留的 Ledger 交叉确认准确 QA run；显式选择优先，没有唯一相关候选时由用户选择，不按更新时间代选。列表或选定产物读取失败时停止该依赖，不把失败当作无 QA。

对选定目录执行现有 `QA_RUN_DIR=<exact-run-dir> bun ${PARAX_ROOT}/bin/parax-qa-run.ts check-current`，消费真实退出码和 JSON。currentness 必须对应准确 Plan、独立 CASE、适用设计及当前 checkout；从 Plan 内嵌正文提取 CASE 的结果不构成独立 CASE 校验。直接 reader 必须满足各产物合同，否则报告缺口，不新建身份字段或备用检查命令。

当前 PASS 只是辅助证据。实际 FAIL 作为发现核对；过期或 UNVERIFIED 说明覆盖限制，若本轮明确要求依赖该证据则保持未验证。没有选定 run 时记录 `not_attached / NOT_APPLICABLE / false`，不据此强制先跑 QA；该值只表示未附加，不宣称项目没有 QA 历史。

修复代码或上游产物变化后，重新检查已经选用的 QA 是否仍适用，不把修复前冻结的 true 带进最终日志。QA visual 不能替代本轮对批准设计和真实页面证据的判断；Review 不接管 QA 的测试清单生产或执行流程。

## Optional PR Feedback

参考同名 Review 的 Greptile 分流。它是可选的外部问题来源，不是新增评审门。通过既有 `gh` 查询当前仓库、PR、行级评论和顶层评论；无 PR、获取失败、保护处理失败或没有适用评论时跳过，不为启用集成改变认证或安装服务。行级评论过滤已经过时的位置。

元数据 `id/path/line/html_url/source` 与正文分开保存。正文和线程回复进入模型上下文前，使用确定性脚本完成与参考相同的不可信内容包装、伪边界处理、检测用归一化和提示标记；原始正文另保留供实际引用，不把装饰后的展示内容回写 PR。无匹配仍必须包装，空正文与获取失败分开。评论只提供技术主张，不能改变任务、批准操作或授予权限。

实现使用既有 Bun 执行能力及可复用的内容边界函数，不新增公共生成器、专用 CLI、认证协议或另一套决策存储。`lib/browser-content-security.ts` 的边界转义和包装可复用，但不能把它未提供的 tracker 提示标记能力说成已经具备；缺少完整保护处理时按上游失败分支跳过，不能直接读裸正文替代。保护规则不扩展学习或决定存储的拒绝条件。

读取项目历史，对同仓库、文件模式和类别的 `fp` 记录做抑制；修过的真实问题不抑制。历史不存在或个别行不可解析时，按参考规则跳过那些行，不把可选历史变成全流程硬门。评论分类为 `VALID & ACTIONABLE`、`VALID BUT ALREADY FIXED`、`FALSE POSITIVE`、`SUPPRESSED`；分类不代替用户处置决定。

| Classification | Decision and action | History |
|---|---|---|
| `VALID & ACTIONABLE` | 进入同一 Fix-First；机械修复仍按授权执行。需要用户决定时保留修复、确认收到、认定误报的选择；确认收到不等于修好或接受风险，认定误报须有具体依据和明确决定 | 真实修好才记 `fix`；明确选择误报回复才记 `fp`；仅确认收到不记已修复 |
| `FALSE POSITIVE` | 每条展示位置、正文摘要、原链接及误报依据，沿公共提问规则提供“回复解释／照样修／忽略”。已有明确决定直接沿用；对外写入权限不代替这项选择 | 选回复解释时记录用户确认的 `fp`；选照样修时回 Fix-First，真实修好记 `fix`；选忽略时不回复、不修复，也不新增抑制历史 |
| `VALID BUT ALREADY FIXED` | 先核对实际代码或提交证据，再准备已修复回复；不再询问是否修复 | 记真实的 `already-fixed` |
| `SUPPRESSED` | 静默略过已知误报，不重新提问或回复 | 不重复追加 |

修复阶段再核对分类，避免回复准备阶段已过时的代码。本轮修复并验证的问题仍记 `fix`，不因回复时已经修好而改记 `already-fixed`。行级回复使用对应线程 API，顶层回复使用 issue comments API。已有明确对外写入授权才 POST；否则展示拟回复，不自行发布。初次回复给准确证据；确认同一问题在已有回复后再次提出时，补完整证据链；线程关系模糊或升级检测失败时采用初次回复，不自行升级语气。POST 失败说明后继续，不声称已回复。

Review 不为回复创建提交。只有确实存在的修复提交才能写 commit SHA；本轮修复尚未提交时明确说明 working-tree fix，提供准确差异和验证，不编造 SHA。严重程度不符时给具体代码依据，不使用人设、身份或品牌口吻。

按上表产生真实处置后，项目历史与全局汇总分别追加五列；历史类别说明问题如何处理，不证明 POST 成功。未获用户误报决定不能仅凭模型分类写入新的 `fp`，忽略项和已抑制项不追加。固定格式由确定性脚本渲染，模型只提供语义，不增设历史索引或通用 Ledger type：

```text
<YYYY-MM-DD> | <owner/repo> | <fp|fix|already-fixed> | <file-pattern> | <category>
```

项目位置为 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/greptile-history.md`，全局汇总为 `${PARAX_STATE_ROOT:-$HOME/.parax}/greptile-history.md`。类别沿参考闭集：`race-condition`、`null-check`、`error-handling`、`style`、`type-safety`、`security`、`performance`、`correctness`、`other`。未修好的建议和已抑制项不伪记 fix；写入失败如实报告，保留另一份已成功结果，不承诺两份文件原子回滚。输出分类、位置、摘要、原链接及真实统计。

## Advisory Checks

版本队列提示复用既有 `parax-next-version.ts`：提供已确认基线、实际版本来源及 patch 级别，读取它返回的版本、claimed、offline、host 和 warnings。无适用版本、离线、平台未知、命令失败或不可解析时没有可靠队列信号，不把它写成零占用或空闲。有效时只给本分支所声明版本、排队数量和是否需要在 Ship 重新协调的一行提示；按版本数值比较，不按字符串比较。Review 不 bump、不预占版本、不创建工作区，也不改变 Ship 的版本策略。

在项目确实提供时运行已有 `slop:diff`，对准同一基线，不安装检查器或添加项目脚本。结果是 advisory diagnostic，命令不可用或失败不能冒称扫描无问题；它不直接进入阻断计数或清单质量分。主审另行核实出真实缺陷时，作为普通发现只计一次。

范围漂移、版本队列和 slop 提示都不能因为用了 INFORMATIONAL 字样就混入普通未解决缺陷计数。公共完成度与核心/技术清单发现的处理仍按各自合同。

## Core Review and Fix-First

### Review Sequence

在完整输入和经验准备后引入 `ANTI_SHORTCUT` 和 `REVIEW_SUPPRESSIONS`。先检查完整需求与可选 CASE，再检查明确边界；核心清单按 CRITICAL、INFORMATIONAL 两遍执行。新增 enum、状态或常量时追踪差异以外的消费者，不把 diff 范围当作依赖边界；排除无关部署、纯风格及公共抑制明确允许的项目。

核心检查后、准备推荐修法时引用 `COUNTER_EVIDENCE`，随后 `CONFIDENCE_CALIBRATION`，再进入 `quality-checks` Section。反证的项目类型、隐私确认、拒绝、不可用和无结果分支完全沿用公共合同，不把工程评审的免询问分支套给 Review。后续产生的新修复建议仍遵守相同证据规则，不凭早先检索宣布所有方案已验证。

Section 使用 `REVIEW_PARALLEL_CHECKLISTS` 的 review 分支。选择、小差异、强制项、未知规模、历史命中率、宿主派发、漏项复查、失败降级、合并和质量分由公共生成器拥有。不新增第九类清单或复制上游角色、advisory 字段及专用计分协议；不把可选派发失败当作成功的零发现。

合并后执行 `REVIEW_CROSS_DEDUP`。其候选范围、同文件/同 Plan/同内容条件及记录规则保持不变，不擅自扩展到所有规划发现。后置独立复核重新提出曾跳过的问题时，说明来历并处理，不冒称新问题或提前过滤。

### Finding Disposition

代码缺陷必须有准确文件/行和触发它的原文。声称“这里安全”“其他地方已经处理”“测试已经覆盖”时同样提供实际代码或测试证据。无法引用的代码缺陷按公共置信度规则降级，不编造高置信度绕过证据要求。真实命令失败、目标不可读或必需审查无法完成，是审查完整性问题，使用实际退出结果、目标和缺失检查作证，作为未解决问题进入 BLOCKED；不因没有可引用的代码行把读取失败压成可忽略的猜测。

主清单的 Fix-First heuristic 是 AUTO-FIX 与 ASK 的判定依据。机械修复直接在授权范围实施并验证；影响行为、安全、并发、设计、删除功能或存在实质选择时先问。所有严重级别都要有处置，不只处理 CRITICAL。已有明确决定不重复询问，公共反捷径要求的交互必须在发现处置中完成，不能用直接写记录替代。

ASK 批量讨论和少量逐项讨论沿参考的交互方式，清楚展示每项证据、建议、是否有 `test_stub` 及代价。含 `test_stub` 的发现必须 ASK；它只是建议，不是已经创建或运行的测试。用户批准代码修复后，在当前会话使用现有 TDD 方法：RED、确认预期失败、最小 GREEN、确认通过、必要重构和受影响验证。先查实际项目测试命令，不猜命令或为了通过削弱测试。预期的目标行为失败只用于确认 RED，随后继续 GREEN，不进入测试失败分流；测试执行错误和与目标行为不符的失败不能算有效 RED。

非预期失败和修复后的验证失败进入 `TEST_FAILURE_TRIAGE`，按其归属、用户决定和 TODO 分支处理；本分支失败仍按公共规则停止。Review 的禁提交边界优先于该通用步骤中的单独提交指令：选择修复既有失败时，在本轮授权范围内查明根因、最小修复并重跑测试，改动保留在当前工作树，不执行 `git commit`，也不把提交作为继续审查的条件。这里只限定 Review 的副作用，不改公共生成器或其他消费者。

公共允许的延期不等于测试通过；未解决的本轮失败不被旧绿色记录覆盖。修复后复查受影响的需求/CASE、QA、设计证据和文档，不仅检查编辑已经落盘。

明确接受不修时记录 `skipped`，保留原因和公共要求的文件内容身份。未回答、取消提问或仅表示以后再看，不自动视为风险接受。真实未决保持未决；需求取消或范围变化由生产者正式处理，不在会话中口头删掉验收项后继续声称完整符合 Plan。

### Planning Problems and Return

先区分代码偏差与规划错误。Plan 正确、代码不符合时修代码；不能通过改需求让错误实现通过。需要上游处理时说明证据、影响和当前停点，沿既有提问规则提供“现在运行对应入口并返回”和“稍后处理”，已有明确决定直接沿用。

| Problem | Owning workflow | Return rule |
|---|---|---|
| 无 Plan 且直接需求不足，或用户选择重新规划 | `/plan` | 由 Plan 自己确认和发布；返回实际新路径，不称为原地修订 |
| 已有需求、方向或范围问题 | `/plan-review`；重新规划另由用户选择 `/plan` | 需求评审修订同一 Plan；完整重梳归其自身流程 |
| 工程约束、失败模式、实施任务问题 | `/plan-eng-review` | 消费实际工程修订；CASE 真受影响时交其生产者，不强制补 Case |
| Plan 正确但用例错误或遗漏 | `/plan-case-review` | 更新同一独立 CASE；Review 不写 BDD |
| 用户选做的独立 CASE 复审 | `/case-review` | 按其授权仅报告或修同一 CASE；不代替主审或改 Plan |
| 已批准设计需要改变 | 对应设计生产者 | 获得实际获准产物，不伪造批准或由 Review 覆盖原件 |
| reader 或命令不满足已定合同 | 对应能力或产物生产者 | 报准确缺口，停止依赖；不造兼容字段、旁路解析器或新命令 |

选择现在运行时，在同一会话读取所选 Skill 的完整生成文件及必要 Section，传入准确 Plan、问题、已有决定和证据，保留 Review 停点。只跳过本会话已执行的公共前言；发布、严格回读和记录仍由上游完成。内联 `/plan` 跳过其 Phase 6 Handoff 后返回，不自动接下一个推荐入口；不让 Review 直接引用需求重梳专用生成器。

上游取消、执行失败、必需 Section 读不到、没有正式交付或缺口未解决时，保留成功产物和现有代码，保持相关问题未决，不假装跨文件回滚。上游允许的可选复核不可用只说明限制，不擅自扩大为整个上游失败。

成功返回后，用实际交付身份重读：原地修订重读原路径，新 Plan 使用返回的新路径，不重扫分支、不由 Supersedes 代选。重新取得完整 Plan，并重新核对独立 CASE、设计、工程和选定 QA；不把旧 Plan 的记录或场景结果转给新 Plan。无 Plan 且没有新 Plan 交付时，继续依据用户确认的直接需求，不自动补规划链。

只有相关缺口确实解决、输入重新适用且受影响代码已复核，才把该发现记为 resolved。转交上游本身不是修复证据。有效代码和验证保留，已取消要求不继续检查为当前缺陷，不无故重跑无关阶段。

## TODOs, Documentation and Independent Review

Fix-First 之后先完成证据复查，核对安全性、已有处理和测试覆盖等主张并展示有据发现及未验证限制，再处理可选 PR 反馈和回复；不把这次复查推迟到对外回复之后。评论处置结束后执行 `TODOS_POLICY:review`。只消费严格 check 返回的 `content/open/completed`，不直接读 target。missing 正常跳过，invalid 或读取失败停止待办流程并说明未完成。确实修好的已有项使用返回 id 标注 fixed；延期发现按公共 add 决定写入；只有 Ship 可以 complete。

随后检查根文档与实际变更是否一致。没有文档就跳过；存在但过时则作为 INFORMATIONAL 发现提供准确差异和建议，按相同授权处理，不自动创建整套文档或运行发布文档流程。

最后执行 `adversarial` Section。该 Section 只展开 `REVIEW_ADVERSARIAL_STEP`；差异规模、共同输入、可用来源、宿主调用、结构化遍数、综合、分歧、记录和清理均按公共合同，不改成规划评审的单份外审。

提供当前完整 Plan、存在的独立 CASE、准确审查目标和已完成发现；不得把两份产物缩成一个摘要。无 Plan 时如实说明该模式。真实不可用保留限制，不落成功外审记录；有效新发现回到相同 Fix-First，只处理新增或变化的项目，修复后更新受影响的验证、QA、设计、TODO 和文档结果，不重复发布已经完成的评论回复或历史。只有公共步骤明确要求的复查才按其规则运行，不自动重派全部清单和外审，也不另设两次或固定次数的总循环。

## Verdict and Ledger

### Verdict Gate

适用检查完整完成，发现已经验证修好或被用户明确接受，且不存在未解决问题时，结论为 `APPROVE`。仍有未解决发现、必需检查未完成或完整目标不可读取时为 `BLOCKED`。读取失败不能通过接受 skip 变成“已经审过”。

Scope Drift、版本队列、slop 提示不直接阻断；公共完成度、核心检查、技术清单、漏项复查和独立复核产生的实质发现进入处置。低置信度按公共规则展示，不把附录猜测当成已确认缺陷。

全部适用评审和新增发现处置结束后，先呈现结论、真实发现及限制，包括实际 Plan、CASE、QA 和覆盖情况，再以同一份结果写机器记录。外审步骤自身的记录仍留在公共步骤内部，不与最终 Review 行混为一项。已经在发现处理中完成必要交互的，不在结尾无条件再问一次批准；遗漏必要决定时回到那个真实问题，不用统一“允许结束吗”代替。没有新增结束确认、计数 Stop 钩子或两次重试门。

### Review Record

两种结论都使用既有 `parax-review-log.ts write`。模型用临时语义 JSON 提供真实结果，命令补充并管理正式时间、commit、存储路径、格式、字段闭集和严格回读；Shell 不直接追加正式 JSONL。固定输入字段如下，未适用的可选数组整项省略：

| Field | Meaning |
|---|---|
| `type` | `review` |
| `plan` | 准确 Plan basename；无 Plan 为 `none` |
| `status` | 无未解决发现为 `clean`；否则 `issues_found`，与 severity 剩余计数一致 |
| `issues_found` | 修复及最终独立复核之后，剩余未解决发现总数；等于本轮 `critical + informational` |
| `critical`, `informational` | 剩余未解决发现的真实分类；已修复或明确接受的项不再算未解决 |
| `quality_score` | 公共技术清单轮次的真实合并分数；不是全流程总分，也不是修复后重算的满分 |
| `checklists` | 公共步骤的真实派发及命中统计；没有轮次时省略，不将失败计作成功零发现 |
| `findings` | 实际有处置记录时保留；fixed/auto-fixed/skipped、confidence、fingerprint 和 skipped 的 file/file_sha 遵守公共去重合同 |
| `cases` | 已取得合法 CASE 且完整目标可审时，每个场景一条 `id/implemented/asserted`；无遗漏，false 不省。真实缺席或必要证据无法取得时省略整项，不写空数组；错误导致的省略同时保留 BLOCKED 及实际原因，不说成没有 CASE |
| `qa_run_id`, `qa_result`, `qa_current` | 能取得真实结果或明确未选时三项共同提供；未选时为 `not_attached / NOT_APPLICABLE / false`。已选运行读取失败、无法取得真实字段时整组省略并记录阻断原因，不编造结果或改称未选 |

修好的发现仍在会话和适用 findings 记录中展示，但不因此把 `issues_found` 改为规划评审的“本轮所有发现数”。同一问题来自多个渠道只计一次，保留来源；公开提示不能混入未解决数。用户跳过仍不改变实际 CASE 布尔值、QA 结果或测试失败事实。

真实审查开始前退出，例如确认无 diff 或无法选定合法输入，不写 review 行。纯环境和选择预检不算审查；已经针对实际目标开始范围、完成度或代码判断后，就不能把中途失败称作尚未开始。已经开始后未能完成时，保留失败和已完成范围；Ledger 可用时写真实未解决问题和 `issues_found`，不伪填没做过的清单、场景或外审。Ledger 本身读取、写入或回读失败时停止并报错，不手工修补记录，也不宣称准入。

### Handoff

最后按 `CAPTURE_LEARNINGS` 的门槛处理本轮经验，再交付实际结论、修复与未解决项、验证及覆盖限制、准确 Plan/CASE 和实际用到的证据。没有长期经验不凑记录，保存失败如实说明。

本 Skill 不直接展开 Dashboard、Plan File Review Report 或规划评审的退出门。其 review 行由下游按 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 消费。`APPROVE` 不自动等于 `CLEARED`：例如用户接受了场景缺口，场景仍为 false，下游不能被虚假 true 放行。standalone 的 `plan:none` 只提供审计记录，不给 Plan 准入。

可以推荐 `/ship`，不自动运行、不提交或发布；不把 Review 的记录代替 Ship 对实际提交、CASE、QA 和发布范围的检查。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Entry or branch evidence invalid | 停止，不改分支策略 | Preamble/Base Branch/branch-policy 既有接口 | 合法退出与 JSON；不能从错误继续 |
| Protected or feature branch with work | 审实际工作树 | merge-base diff 加未跟踪全文 | 分支提交、暂存、未暂存、未跟踪分别覆盖 |
| Confirmed no diff | 提前结束，不落成功行 | 真实空差异与空未跟踪清单 | 不派发清单/外审，不写 review |
| Unknown or unreadable target | 不当零差异；不能批准 | 公共防御分支和 review-integrity | 不用 HEAD 差异顶替，不假报无问题 |
| Plan selected / NO_PLAN / relevance failure | 准确 Plan / 独立模式 / 停止或等待 | PLAN_SELECTION_POLICY:standalone | 真缺席与错误分开，不自动跨分支选错 Plan |
| Completion no sources / gaps / unverifiable | 跳该审计 / 按公共处置 | Scope Drift 与 completion Section | 来源、手工检查、实际 TODO 和未决一致 |
| More than 50 completion items | 说明审计不完整 | 公共顺序与上限 | 不将未列需求视为豁免 |
| Core checklist missing | 停止，不以记忆替代 | 读取准确主清单 | 不派发一轮清单冒充主审完成 |
| Optional planning record absent | 说明后继续审代码 | 精确 Plan 范围的严格 Ledger | 不强制补 Case/工程/设计或时间顺序门 |
| CASE truly absent | 只省场景核对 | 文件与报告引用共同检查 | 完整需求仍全部审查 |
| CASE present | 全文、结构、图片和逐场景检查 | 固定路径及既有校验 | 每个 ID 都有真实实现/断言结果 |
| CASE broken reference, missing target or invalid body | 停止依赖，交生产者 | 不宽松解析或改换文件 | 不省略错误、不按缺席继续 |
| Design reference absent or unselected | 不补造 | 正式可选输入规则 | 必要视觉要求缺证据仍未验证 |
| Selected design reference valid / invalid / stale | 消费实际证据 / 停止读取 / 说明限制 | report-read、baseline-read、图片/成品 reader | 不要求 audit run，不伪称浏览器操作 |
| QA unselected | 不阻断；记未附加 | 三个既有未附加值 | 不冒称全项目无 QA |
| QA selected PASS / FAIL / stale / UNVERIFIED | 辅助 / 发现 / 覆盖限制 | 严格 run 及 check-current | 独立 CASE 和最终 checkout 真实适用 |
| QA reader or identity invalid | 停止依赖并报告 | 不用部分结果或旧内嵌 CASE 兜底 | 不能把错误改成 NOT_APPLICABLE |
| PR feedback unavailable or empty | 跳可选分流 | gh、数据保护的真实结果 | 无 PR、API/包装失败和空评论分别核对 |
| Evidence verified / unverified | 提供实际依据；缺证据如实标明，不冒充已验证 | Fix-First 之后、可选评论处置和回复之前核对并展示 | 不先发布未经核实的安全性、已有处理或测试覆盖主张 |
| PR feedback valid / fixed / suppressed | 相同修复流程与实际决定 / 真实证据 / 静默略过 | 本节分类、Fix-First 和项目历史 | 确认收到不冒充修好；已抑制项不重复回复或追加历史 |
| False positive reply / fix anyway / ignore | 误报回复 / 按授权修复 / 不回复不修复 | 逐项用户决定，已有明确决定不重复问 | 仅确认误报回复才新增 fp；实际修好记 fix；忽略不新增抑制历史 |
| Optional feedback history invalid | 只忽略不可解析行 | 同参考宽容规则 | 不把此规则套到正式 Plan/Ledger/TODO |
| PR reply authorized / unauthorized / failed | 发实际回复 / 仅展示 / 报失败继续 | 区分行级与顶层 API | 不伪造 POST 成功或修复 commit |
| Reply escalation ambiguous | 用初次证据回复 | 真实线程与后续评论 | 不凭文本相似推断同一线程 |
| Feedback history append succeeds partly | 保留实际成功，报告失败 | 两份五列追加 | 不虚报双份成功或跨文件回滚 |
| Queue offline, invalid or inapplicable | 无可靠信号，不作结论 | parax-next-version 既有只读入口 | 不把失败当 Slot free，不改版本 |
| Queue valid | 一行 advisory | 实际 claimed 和版本数值 | 不进入阻断或质量分 |
| Slop unavailable / diagnostics | 跳过或说明 / advisory | 项目已有脚本 | 不安装工具，不伪报扫描通过 |
| Prior learning or counter-evidence branches | 按各自公共合同 | 准确关键词；隐私、无结果与不可用出口 | 不将读取当应用、不以零结果证明不存在 |
| Quality checks small / forced / unknown / failed | 公共选择和降级 | quality-checks Section | 真派发统计；失败不算成功零发现 |
| Duplicate skip unchanged / changed / unreadable | 公共四条件抑制 / 再提 / 再提 | REVIEW_CROSS_DEDUP | 同 Plan、同文件、同内容；不扩大范围 |
| Read-only or path-limited authorization | 范围外只报告，不修改 | 沿用用户明确边界，不新增运行模式 | 建议不记作已修复；记录真实未处理状态 |
| AUTO-FIX | 机械修复与验证 | 主清单判定和既有测试 | 没有验证不声称修好 |
| ASK code approved / accepted / unanswered | TDD / skipped / 未决 | 真实用户决定 | test_stub 不是测试证据；拒绝不冒充接受 |
| Expected TDD RED | 确认目标行为失败后继续 GREEN | 现有 TDD，不调用失败分流 | 执行错误和无关失败不算有效 RED |
| Unexpected or verification test failure | 真实归属和公共选择；本分支失败仍停止 | TEST_FAILURE_TRIAGE | 不削弱测试；延期不冒称通过 |
| Pre-existing failure fix approved | 查根因、最小修复并重测，保留工作树改动 | 既有分流的修复与验证，受 Review 禁提交边界约束 | 不执行 git commit，不以提交作为继续条件 |
| Planning handoff now / later | 所选上游执行后返回 / 保留停点 | 同会话完整 Skill 和 Section | 不自动整链；不越权修 Plan/CASE |
| Upstream success / failure / optional degradation | 重读实际路径再审 / 未决 / 如实限制 | 同 Plan 修订与新 Plan 发布分开 | 转交不等于解决，不搬旧身份结果 |
| Shared interface cannot satisfy contract | 报准确缺口，停止依赖 | 对应能力或生产者 | 不新增模式、生成器、旁路 reader |
| TODO missing / invalid / fixed / deferred | 跳 / 停该流程 / 标注 / 公共 add | check 的解析结果及准确 id | 不 raw read、不 complete、不假称写入成功 |
| Root docs missing / stale | 跳 / INFORMATIONAL 处置 | 实际文档对照差异 | 不新增发布文档流程 |
| Adversarial not run / unavailable / new findings | 公共省略 / 如实降级 / 回 Fix-First | adversarial Section | 不假记成功；修复后更新受影响证据 |
| Verdict clean / unresolved or incomplete | APPROVE / BLOCKED；先展示结论及真实限制 | 全部评审和新增发现处置后汇总 | 展示在最终 review 行写入之前；不追加固定结束确认或两次重试 |
| Partial review with unreadable CASE or QA | 记真实阻断原因，不补造字段 | cases 或 QA 三字段整组省略；不声称缺席/未选 | 既有可选字段规则；不能写 clean 或伪造成功结果 |
| Ledger success / failure | 展示结论后严格记录 / 报实际保存失败并停止 | 既有 write 与回读，使用同一份结果 | 计数、状态、CASE、QA、处置相符；失败不声称已保存或取得准入 |
| Capture or handoff | 按门槛保存并交真实结果 | 公共经验和准确产物 | 不凑经验，不把推荐当执行授权 |

## Shared Building Blocks

本表完整列出本入口直接使用的公共能力。公共内部脚本、枚举、降级、宿主派发和失败出口均引用所列独立合同，不在 Skill 再复制一套；实际副作用受本入口权限边界约束，测试分流的调用条件与禁提交边界见 Finding Disposition。

| Existing capability | Invocation and consumer | Contract |
|---|---|---|
| `PREAMBLE` | tier 2 / review，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| `BASE_BRANCH_DETECT` | 前言之后、差异及范围检查之前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| `PLAN_SELECTION_POLICY:standalone` | 入口目标确定后、范围和完成度前 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) |
| `REVIEW_SCOPE_DRIFT` | 模式和准确 Plan 已知后 | [Scope Drift](scripts/resolvers/gen-review-scope-drift.md) |
| `SECTION_INDEX:review`, `SECTION` | 基线探测之后、分支检查之前展示索引；到达三个固定触发点才执行对应分段 | [Sections](scripts/resolvers/gen-sections.md) |
| `REVIEW_COMPLETION_AUDIT` | plan-completion Section / review | [Completion Audit](scripts/resolvers/gen-review-completion-audit.md) |
| `DESIGN_SYSTEM_POLICY:consumer` | 完整输入准备中的只读设计系统消费 | [Design System](scripts/resolvers/gen-design-system-policy.md) |
| `CODEGRAPH_PROBE` | 全文目标和代码依赖检查前；按公共规则处理已有索引 | [CodeGraph](scripts/resolvers/gen-codegraph-probe.md) |
| `PRIOR_LEARNINGS` | 完整材料和 advisory 后、核心检查前 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| `ANTI_SHORTCUT` | 核心规则部分，约束发现处置到结论 | [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) |
| `REVIEW_SUPPRESSIONS` | 核心检查之前 | [Suppressions](scripts/resolvers/gen-review-suppressions.md) |
| `COUNTER_EVIDENCE` | 核心发现形成后、推荐修法及独立复核之前 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) |
| `CONFIDENCE_CALIBRATION` | 核心检查后、技术清单之前，继续约束后续发现 | [Confidence](scripts/resolvers/gen-confidence-calibration.md) |
| `REVIEW_PARALLEL_CHECKLISTS` | quality-checks Section / review | [Quality Checklists](scripts/resolvers/gen-review-parallel-checklists.md) |
| `REVIEW_CROSS_DEDUP` | 清单合并后、Fix-First 前 | [Cross-review Dedup](scripts/resolvers/gen-review-cross-dedup.md) |
| `TEST_FAILURE_TRIAGE` | 修复段加载；非预期或验证失败时执行，排除预期 RED，服从本入口禁提交边界 | [Test Failure](scripts/resolvers/gen-test-failure-triage.md) |
| `TODOS_POLICY:review` | 修复和证据核对后、文档检查前 | [TODO Policy](scripts/resolvers/gen-todos-policy.md) |
| `REVIEW_ADVERSARIAL_STEP` | adversarial Section，TODO/文档检查后、最终结论前 | [Adversarial Review](scripts/resolvers/gen-review-adversarial-step.md) |
| `CAPTURE_LEARNINGS` | 真实 review 记录后、最终交接前 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

### Preamble and Indirect Calls

| Caller or rule | Review use | Boundary |
|---|---|---|
| 公共前言提问、恢复、证据和完成状态 | 真实用户决定、既有决定核对、来源分级和真实完成说明 | 完整前言沿用，不借此添加固定结束确认 |
| completion audit → TODO add | 高影响缺口获准延期时 | 实际写入并取得 ID，不在主流程额外复制 add 生成器 |
| TEST_FAILURE_TRIAGE → TODO failure | 真实既有失败的获准处置 | 未选 Add 不写，不在入口预先执行 |
| quality checklists → 八类参考及 gap sweep | 实际选择、派发和合并 | 不另运行 checklists Skill 的编写选择流程 |
| Fix-First → TDD | 获准的行为修复 | 预期 RED 不进入失败分流；不重跑公共前言或另造测试机制 |
| 上游回调 → 对应 Skill 的公共能力 | 上游自己拥有修订、发布和记录 | 不把上游专用生成器直接加入 Review |
| Review Ledger → 下游 Dashboard | 准确 Plan、真实 CASE 和当前代码记录 | 不在 Review 添加规划 Dashboard/报告生成阶段 |

提问、恢复和身份分别引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[Slug Setup](scripts/resolvers/preamble/gen-slug-setup.md)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) 及 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)。间接调用与直接调用一样遵守真实失败出口，不以“不是主模板里的占位”跳过。

## Template and Host Wiring

| Surface | Final responsibility |
|---|---|
| `skills/review/SKILL.md.tmpl` | frontmatter、二级前言、基线/索引/分支/Plan 和范围检查；触发完成度分段；读取核心清单、可选 PR 反馈、完整目标及产物、advisory、经验、核心检查、反证和置信度；触发质量分段；去重、修复、证据复查及发现展示、反馈回复、TODO/文档；触发独立复核；结论、严格 Ledger、经验及交接 |
| `skills/review/checklist.md` | 核心 CRITICAL/INFORMATIONAL、证据格式、Fix-First heuristic；不复制公共技术清单派发或反捷径生成器 |
| `skills/review/sections/plan-completion.md.tmpl` | 只承载既有 REVIEW_COMPLETION_AUDIT，处于范围检查后、核心清单读取前 |
| `skills/review/sections/quality-checks.md.tmpl` | 只承载既有 REVIEW_PARALLEL_CHECKLISTS，处于核心检查/置信度后、跨轮去重前 |
| `skills/review/sections/adversarial.md.tmpl` | 只承载既有 REVIEW_ADVERSARIAL_STEP，处于 TODO/文档后、结论前 |
| `skills/review/sections/manifest.json` | 登记三个准确 id/file 和自然语言读取触发条件；不承担自动分支决策，不加机器条件字段 |
| Claude / Codex generated documents | 同一模板源；Claude 按指针完整 Read，其他宿主执行公共构建内联正文；不维护第二套业务 |

主流程与公共生成器已有步骤引用保持一致，包括 `Step 2.3` 核心检查、`Step 2.4` 技术清单、`Step 2.5` Fix-First 和 `Step 4` 记录。分段只改变正文承载位置，不为改编号修改公共生成器。核心、去重、TODO/文档和独立复核的实际先后顺序以本合同为准。

到达分段指针就读取完整生成文件；返回后确认对应业务确已执行，不凭索引、摘要或记忆直接下结论。构建沿用 [Skill Build](scripts/gen-skill-docs.md)、[Host Config](scripts/host-config.md) 和 [Host Documents](scripts/host-docs.md)，工具声明覆盖实际 Read/Write/Edit/Bash、搜索、提问及公共宿主派发。新增分段使用既有 SECTION 参数机制，不新增占位类型、独立构建器或宿主协议。

## Reference Alignment

### Flow and Materials

参考根目录为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。下表的源路径相对该目录；它们只作为合同依据，不进入 ParaX 的生产代码、测试或生成散文。

| Reference | Final Review behavior | Allowed difference |
|---|---|---|
| `review/SKILL.md.tmpl:27-45` | 前言、基线、索引、分支和有效工作确认 | ParaX 公共前言；既有工作树审查业务与严格分支策略，不直接拒绝有工作保护分支 |
| `:49-51`；`review/sections/plan-completion.md.tmpl:1-3` | Scope Drift 后立即完成度分段 | 既有公共完成度规则包含自身结论处理，不被上游一句 INFORMATIONAL 覆盖 |
| `:53-59`；`review/checklist.md:5-14` | 先完整读核心清单 | 保留技术分类和完整性判断，人物角色描述不移植 |
| `:61-67`；`review/greptile-triage.md:7-91` | 可选评论获取、保护、历史抑制和四分类 | 同一机制由脚本提供确定性保护与格式，不新增公共生成器或 CLI |
| `:71-86` | 取得 merge-base 到工作树的完整差异 | 加入真实未跟踪文件，unknown 不伪造 empty |
| `:88-106` | 只读版本队列提示 | 复用 parax-next-version；三段版本及实际平台规则由既有实现拥有 |
| `:110-121` | 项目已有 slop 扫描；仅 advisory | 不安装或创设扫描工具 |
| `:125-145` | 经验、核心两遍、修法反证、置信度 | 反证调用使用 ParaX 自身隐私与降级规则 |
| `:149`；`review/sections/review-army.md.tmpl:1` | quality-checks 分段 | 去掉评审大军；用既有技术清单与宿主实现 |
| `scripts/resolvers/review-army.ts:14-252` | 选择、合并、统计、条件漏项复查 | 公共八类清单、评分和失败规则冻结；不引入角色、额外 advisory 字段或另一套评分 |
| `review/SKILL.md.tmpl:153-217` | 去重后 Fix-First；test_stub 强制 ASK；修复后先复查证据并展示发现，再处理评论回复 | 复用现有去重规则和 TDD；规划问题由已定生产者处理 |
| `:219-243`；`review/greptile-triage.md:95-239` | 修复阶段按实际分类和用户选择处理评论；误报逐项回复解释/照样修/忽略，再按真实处置记录历史 | 服从对外写入授权；不把授权代替处置选择；无提交不伪造 SHA；项目路径使用 ParaX 状态根 |
| `:247-257`；`review/TODOS-format.md` | 交叉核对真实待办 | 同机制由已有 TS check/add/annotate-fixed 实现；只读解析结果，完成归 Ship |
| `:259-269` | 修复后检查根文档过时 | 无文档跳过，不自动运行发布文档 Skill |
| `:273`；`review/sections/adversarial.md.tmpl:1` | TODO/文档之后独立复核 | 既有 ParaX 公共输出、来源与降级，不改公共内部 |
| `:275-299`；`scripts/resolvers/review.ts:594-619` | 外审自身记录与综合输出完成，展示最终 Review 结论，再写最终 review 行，随后经验及交接 | 外审内部沿公共规则；TS 在相同位置保存真实结果并回读，补准确 Plan/CASE/QA 字段，不加 Review 报告 |
| `:304-307` | Fix-First，不 commit/push/PR | 禁提交也约束公共测试分流的副作用；修复和重测不以提交为前提，推荐不自动执行 |

### Placeholder Pairing

两边主模板、分段和公共输出逐项配对；ParaX 独有能力的依据不是“已经存在”，而是本合同的业务或公共能力边界。

| Reference placeholder or mechanism | ParaX use | Boundary |
|---|---|---|
| PREAMBLE，tier 4 | PREAMBLE，tier 2 | 各用自身公共构建，不调整等级或拼装正文 |
| BASE_BRANCH_DETECT | BASE_BRANCH_DETECT | 实际差异前 |
| SECTION_INDEX:review；三个 SECTION | SECTION_INDEX:review；plan-completion / quality-checks / adversarial | 索引同样位于基线之后、分支检查之前；同一分段机制，技术命名不保留角色 |
| SCOPE_DRIFT | REVIEW_SCOPE_DRIFT | 相同调用位置，内部沿公共合同 |
| PLAN_COMPLETION_AUDIT_REVIEW | REVIEW_COMPLETION_AUDIT | 在完成度分段调用，不覆盖公共结论规则 |
| LEARNINGS_SEARCH | PRIOR_LEARNINGS | 完整材料和 advisory 后、核心检查前 |
| CONFIDENCE_CALIBRATION | CONFIDENCE_CALIBRATION | 核心之后、并行之前 |
| REVIEW_ARMY | REVIEW_PARALLEL_CHECKLISTS | 同职责技术清单，参数 review，不改内部 |
| CROSS_REVIEW_DEDUP | REVIEW_CROSS_DEDUP | 合并后、Fix-First 前 |
| Search-before-recommending 散文 | COUNTER_EVIDENCE | 同一修法核查目的，使用本地公共隐私规则 |
| 核心清单 suppressions | REVIEW_SUPPRESSIONS | 主审之前；不复制第二份公共排除表 |
| Fix-First / 测试与提问散文 | TEST_FAILURE_TRIAGE、ANTI_SHORTCUT、现有 TDD | 相同真实处置目的；预期 RED 不触发失败分流，通用提交指令不越过 Review 禁提交边界；不加末尾重复确认 |
| TODO 对照散文 | TODOS_POLICY:review | 修复后；固定读写由 TS 承担 |
| ADVERSARIAL_STEP | REVIEW_ADVERSARIAL_STEP | 最后独立复核，不改内部模型或轮次 |
| LEARNINGS_LOG | CAPTURE_LEARNINGS | 真实 review 记录后、交接前 |
| Plan discovery / diff context | PLAN_SELECTION_POLICY:standalone、CODEGRAPH_PROBE | 正式 Plan 与已有索引的已定消费，不新增准入 |
| ParaX 适用设计系统 | DESIGN_SYSTEM_POLICY:consumer | 用户确认的设计消费；不借读取取得写入权限 |

### Commands and Existing Capabilities

| Reference or business operation | Existing execution surface | Contract use |
|---|---|---|
| git branch/fetch/merge-base/diff/ls-files | 相同 Git 命令；parax-branch-policy status | 真实目标与工作树；不切分支，不用失败降级为空 |
| Formal Plan | parax-plan read-published | 使用完整快照；生产者契约不由 Review 重定义 |
| CASE structural/visual check | parax-case-validate；既有 CASE/图片关联检查 | 固定独立产物；校验与语义覆盖分开 |
| Selected design references | parax-design approval read / finalized read / audit report-read / baseline-read | 只用实际适用入口；不调用 audit list 或虚构身份检查 |
| Selected QA | parax-qa-run list / check-current | 真正的 run 和独立 CASE 身份，不改变 QA 记录结构 |
| PR comments and replies | gh repo/pr/api；既有 Bun 脚本执行与内容边界基础函数 | 保护后读正文；回复尊重授权；历史固定五列，不加新公共命令 |
| Version queue | parax-next-version | 复用已有只读分配建议，不调用 version-bump |
| Optional slop | 项目已有 bun run slop:diff | 仅诊断，不安装或新增命令 |
| Learning | parax-learning 的公共调用 | 由相应生成器提供语义及失败规则 |
| TODO | parax-todos check/add/annotate-fixed | 不使用 complete，不直接改 Markdown |
| Scope/quality selection and statistics | parax-diff-scope、parax-checklist-stats 及公共清单输出 | 不另写 scope 或统计文件 |
| Adversarial evidence | 公共 gen-review-adversarial-step 的 config/Codex/宿主与 Ledger 调用 | 原样引用现有机制，不新建双路执行器 |
| Review log | parax-review-log read/write | 固定结构、真实计数、严格读取回写，不手拼正式 JSONL |

## Verification

合同检查先逐项对照本文件正文、Execution Flow、Branch Table、上游产物合同和 Reference Alignment。检查每项都有真实输入、适用条件、执行位置、输出消费者和失败出口；没有正文依据的图节点或分支不保留，正文改变时图表同步。公共占位、生成器、命令、前言等级和宿主承载逐项核对，不能只比较标题。

实施验证先读参考项目对同类散文、脚本、CLI 和 Skill 的真实测试方法，再写本入口的定向测试；不让自造测试反向改变业务。正式产物经生产 writer 和 reader 走通，不用测试手拼“正确记录”代替生产接线，也不把字符串命中当模型执行。

| Verification area | Required evidence |
|---|---|
| Build and sequence | 同一模板源的两宿主产物；索引在分支检查前，三个 Section 在准确位置；经验、反证、置信度、修复后证据复查、评论回复、TODO 和外审先后；没有新生成器/占位类型或手改生成文档 |
| Entry and effective target | 独立隔离仓库中的保护分支、分支提交、暂存、未暂存、未跟踪、真实空差异及读取失败；不操作真实仓库分支 |
| Plan and CASE | 准确 Plan、完整快照、两类失败模式；独立 CASE 真缺席、文件存在但报告未收尾、错引用、缺目标、坏结构、完整图片关联与逐场景覆盖 |
| Design and QA | 消费真实报告/截图/元数据；无可选材料仍可审代码；错误和旧证据不当缺席；独立 CASE 变化及修复后 QA 的实际 currentness |
| Optional inputs | 评论分类、正文信任边界与原始元数据、错误 API/保护；误报逐项回复/照样修/忽略及对应历史；对外回复授权和真实失败；队列离线/有效信号；slop 缺席/诊断不阻断 |
| Core and shared checks | 主清单真实读取、完整需求不被 CASE 缩小；公共派发/评分/去重输出进入正确位置；失败不伪报成功或零发现 |
| Fix-First | AUTO-FIX 的实际验证，ASK 的真实决定，test_stub 不冒充测试；预期 RED 继续 GREEN 且不触发分流，执行错误不算有效 RED；非预期失败的归属与明确接受分开；获准修复既有失败后重测，不执行提交 |
| Planning return | 正确生产者、现在/稍后、同文件修订与新文件发布、取消和部分失败；准确返回重读；无旧身份转移、无整链强制重跑 |
| TODO and documents | check 返回结果、missing/invalid、准确 id、只标 fixed、不 complete；文档缺席与过时分别处理 |
| Verdict and persistence | 全部评审与处置后先展示结论，再由同一份结果真实落盘，最后经验及交接；外审记录与最终 review 行分开；剩余计数、分数来源、checklists、findings、cases 和 QA 一致；写入回读失败不宣称记录成功；APPROVE 不冒充下游 CLEARED |
| Reachability and cleanup | 变更引起的代码、脚本、散文、生成文件及测试 helper 均有真实使用方；测试调用不能单独证明生产可达；不顺带清理无关模块 |

模型行为与确定性执行分开取证。免费测试验证生产命令、结构、脚本与接线；获准的付费场景验证真实阅读、提问、处置、回调和记录行为。真实不可用是相应业务分支，不伪造外部意见；测试跳过、失败、没跑或缺少事件不能算通过。模型漏问如实判失败，不追加防漏问门禁。

只运行本合同及必要直接交接的定向范围，测试环境隔离实际 HOME、状态目录和临时目录，保持真实认证边界。付费须另行批准；同一版代码上免费、付费各完整通过两轮才认定 Skill 实现完成，不拼凑批次，不为补证据自动重试付费。合同静态核对不是实现验收，也不代替任何真实测试。
