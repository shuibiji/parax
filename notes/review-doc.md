# Review Contract

## Purpose

`/review` 审查当前实现是否满足已确认需求，查明真实代码问题，按授权修复并验证，最后交付结论和机器记录。重新规划、发布和浏览器审查各有独立入口。

有正式 Plan 时，以完整 Plan 为需求依据，并核对存在的独立 CASE、工程约束和适用设计材料；无 Plan 时，可以根据明确请求和实际差异独立审查，不强制补跑规划链，也不授予某份 Plan 的发布准入。

Review 的结论和机器记录针对本次实际目标；技术清单、规划和发布按各自合同执行。

## Governing Rules

- 本合同定义 Review 的最终流程、输入输出、直接消费边界及验证要求，不扩展为其他 Skill 或公共机制的重构合同。
- 公共能力各自拥有调用参数和返回协议；Review 消费实际结果，不另建接口。
- Plan、CASE 和设计产物的生产者继续拥有其格式、修订、批准和发布权限。Review 只读这些产物，不为通过检查修改需求、降低验收标准或伪造批准。
- 代码修复只在本轮授权范围内进行；明确的只读、文件边界和对外写入限制优先。不创建分支或工作树；本入口不提交、推送、创建 PR、运行 Ship 或改变认证。执行公共步骤时也遵守这些权限。
- 结构合法、命令成功、模型意见一致和业务验证通过分别报告。公共工具的独立验证不代替本 Skill 的运行验证。

## Contract Relations

| Producer or consumer | Contract | Review boundary |
|---|---|---|
| Formal Plan | [Plan](plan-doc.md#formal-plan) | 消费准确引用和完整严格快照；新发布与原地修订按生产者规则区分 |
| Requirement review | [Plan Review](plan-review-doc.md) | 消费已写回 Plan 的需求、范围和需求失败模式；不另读 Plan Direction 代替正式需求 |
| Design planning | [Approved Mockups](plan-deisgn-review-doc.md#pdr-15) | 消费同一 Plan 每屏最终采用的一行，以准确 PNG 和同行方向、备注核对实现 |
| CASE producer | [Plan Case Review](plan-case-review-doc.md#case-artifact-and-publication) | 同一 Plan 的独立 CASE；主审结果和应用实现、测试证据分开 |
| Optional CASE audit | [Case Review](case-review-doc.md) | 可选复审不替代主审，不作为代码 Review 的准入前置 |
| Engineering review | [Plan Eng Review](plan-eng-review-doc.md#test-plan-artifact) | 消费工程失败模式、任务和真实记录；工程及 [Ship 四节清单](ship-doc.md#ship-test-plan-artifact) 供 QA／QA-only 使用，不代替 CASE 或实际测试 |
| Implementation | [Implement](implement-doc.md#completion-and-handoff) | 按准确来源接收实际改动、已提交与未提交范围、验证命令、退出状态、关键输出及未完成项；与本轮要求逐项对应 |
| Design references | [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | 只消费实际获准且仍适用的输出，不借消费取得写回或批准权限 |
| Prototype | [Design HTML](design-html-doc.md) | 仅用户选用时读取准确成品及源码；运行效果与批准图各取对应来源 |
| Running-page audit | [Design Review](design-review-doc.md#audit-artifacts) | 消费准确报告、截图和基线 |
| QA evidence | [QA](qa-doc.md#handoff) | 读取实际交接或选中的 QA run；引用报告证据时读对应正文；不代替完整需求、代码审查或设计判断 |
| Ship clearance | [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) | Review 写真实记录；下游自己判断准入，不把推荐 Ship 当作授权 |

## Inputs and Outputs

| Artifact | Location and identity | Read or write |
|---|---|---|
| Formal Plan | `parax.db:parax_plans`，以 `parax-plan://<slug>/<plan_key>` 引用；命名、选择和快照以 Plan 合同为准 | 通过严格 reader 读取；不直接编辑 |
| CASE | `parax.db:parax_cases` 按 `project_id` 和 `plan_id` 关联正式方案；按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 使用 `parax-case://<slug>/<plan_key>` | 读全文，核对已有报告链接、结构和图片关联；不写 |
| Engineering and implementation constraints | 同一 Plan 的 `failureModes`、`engFailureModes`、`implementationTasks` 及完整正文 | 分别消费，不混用所属职责 |
| 阶段任务 | `parax.db:parax_phase_tasks`，仅使用上游交付且本次核查需要的 `run_id` | 沿用有效读回，缺时用 `parax-phase-tasks.ts read <run_id>`；不生成或聚合任务 |
| Design system | 仓库根目录 `DESIGN.md` | `DESIGN_SYSTEM_POLICY:consumer`；不创建、不补写 |
| Approved images and prototypes | Plan 的批准图原键和 `mockupPaths` 解析出的本地 PNG、`parax.db:parax_designs` 中对应的批准记录和用户选定的 finalized 成品记录 | 使用生产者的读取接口；不按最新记录替换所选参考 |
| Design audit | `parax.db:parax_designs` 中的 `audit` 报告、`baseline` 记录及对应的截图文件 | `audit_index` 仅提供摘要和报告引用；读取准确选定报告及实际证据；不写 |
| QA run | `parax.db:parax_qa_runs` 的运行行和 `report` | 读取选定运行；引用报告证据时按需读同一报告，按 [QA](#qa) 核对当前性；不运行 QA 补记录，不写 [Ship 测试账本](ship-doc.md#test-run-records) |
| Project TODOs | 仓库根目录 `TODOS.md` | 只经既有 check/add/annotate-fixed；不直接拼改 Markdown，不 complete |
| Review result | 会话结论；`parax.db:parax_reviews` 中本项目的记录 | 模型提供语义 JSON，`parax-review-log.ts write` 补齐身份，按固定格式原子保存，返回 `parax.db` 路径 `ledgerPath` 和已校验的记录 |
| Public step records | 既有对抗复核记录、经验和决定记录 | 各公共步骤按独立合同写入，不加一份 Review 汇总副本 |

项目最上层目录与 slug 状态目录遵守项目既定位置合同。

## Execution Flow

公共节点包含所链接独立合同的适用分支；下图规定本入口的执行位置和返回位置，不重新定义公共内部状态。正文、图和 Branch Table 使用同一业务分支。

```text
Entry
  ├─ 同轮续做 → 保留准确目标、已有决定与成功回执，直接回到首个未完成步骤；来源有变只复核受影响部分
  └─ 首次审查 → tier 2 Preamble → Base Branch Detect → SECTION_INDEX:review（仅 Claude） → parax-branch-guard.ts status
      ├─ 策略/默认分支/HEAD 不可确认 → 报告并停止
      └─ 可确认 → 按探测来源确定 BASE_BRANCH，更新可用基线；当前宿主或会话禁止写 Git 元数据时跳过 fetch，说明限制并沿用已有可解析的基线，无可用基线走下方差异未知分支；在范围与完成度审计前取得基点和授权范围内的补丁、未跟踪清单及正文，保留真实读取错误
          ├─ 确认无差异 → 结束；未开始审查，不写 review 行
          ├─ 差异未知或目标读取失败 → 留存原错及完整性限制，不重读同一失败材料；独立可判的项照查，缺证据的比较留空
          └─ 分支提交/暂存/未暂存/未跟踪变化 → 在当前分支继续
  → 采用本轮主要需求；补充材料不解除既有 Plan 约束
      ├─ 明确按直接需求或准确非 Plan 来源独立审查 → 直接使用，不发现历史 Plan
      └─ 其余需要选择或发现 Plan → PLAN_SELECTION_POLICY:standalone
          ├─ 正式 Plan → 完整快照与准确引用
          ├─ 公共结果允许独立继续 → 独立代码审查，保留真实读取错误
          └─ 必需来源尚未取得 → 只停依赖它的检查
  → Scope Drift → plan-completion Section
      ├─ 无可用意图来源 → 按公共规则跳过该审计
      ├─ 差异/未做/不可验证 → 公共完成度处理；真实未决进入最终结论
      └─ 已核对 → 继续
  → Read core checklist
      └─ 文件缺失/不可读 → 保留原错并停止代码审查；针对实际目标已开始范围判断的，直接转 BLOCKED 与记录收尾
  → 按实际目标沿用此前的补丁、未跟踪内容和诊断，补读尚缺的已改文件全文；目标有变只更新受影响证据
      ├─ 目标不可完整读取 → review-integrity；结论为 BLOCKED
      └─ 完整目标 → 核对本轮输入
          ├─ 有 Implement 交接 → 对照准确目标、实际测试命令、退出结果及覆盖范围，保留未完成项
          ├─ 有 Plan → 完整需求；分别核对两类失败模式及本轮任务，需核对阶段来源才按交付的 run_id 读取阶段任务
          │   ├─ CASE 记录与引用都无 → 省场景检查，不省完整需求
          │   ├─ CASE 存在 → 全文、归属、结构、完整批准图关联
          │   └─ CASE 错引用/缺目标/不可读/坏结构 → 保留实际问题，停依赖它的检查，其余代码照审
          ├─ 无工程记录/可选规划阶段未跑 → 略过相应背景，不新增前置门
          ├─ DESIGN_SYSTEM_POLICY:consumer；设计参考未选/不存在 → 不补造；必要要求缺证据仍未验证
          ├─ 适用 Plan 图片 → 保留 CASE 原键，按 screen 最终行下标读 mockupPaths 解析的 PNG，使用同行 direction、notes；选定目录批准图读实际批准及图；独立图直读；HTML 成品取元数据与源码，审计报告取实际证据
          ├─ 没有选定 QA 或查无相关候选 → not_attached，不据此阻断
          └─ 已有准确 QA 目录直接使用；要选来源才查候选 → 读准确 run，引用报告证据才读正文；对照当前需求归属及目标，按已有部署版本依据 check-current
              ├─ 当前 PASS → 只作辅助证据
              ├─ FAIL/过期/UNVERIFIED → 保留实际状态和影响
              └─ 选中运行但证据不可用 → 报错误或未封存限制，不伪造 NOT_APPLICABLE；只有缺必需证据才阻断
  → Version queue advice
      ├─ 无适用版本/离线/平台或读取不可用 → 不输出占位结论
      └─ 有有效信号 → 一行提示；不改版本，不阻断
  → Prior Learnings：正常无记录略过，报真实读取错误，保留有效经验继续 → Anti Shortcut / suppressions
  → 完整需求与 CASE 合规 → 实现边界 → 核心 CRITICAL / INFORMATIONAL
  → Counter Evidence → Confidence Calibration
  → quality-checks Section：现有技术清单、合并、评分、条件漏项复查
  → Fix-First
      ├─ 只报告／范围外 → 保留发现；已授权但宿主暂限 → 保留原输入与决定，待可写后续做，不挡退出或其余检查
      ├─ AUTO-FIX → 在实际授权内机械修正并验证；简化建议走 ASK
      ├─ ASK 代码问题
      │   ├─ 附 test_stub → 展示拟测试文件路径和代码，采用或跳过沿用户决定
      │   ├─ 批准纯机械简化 → 按现有证据验证改前和改后的行为，不制造 RED
      │   ├─ 批准行为修复 → TDD；预期目标行为失败只确认 RED，然后继续 GREEN
      │   │   └─ 执行错误或非预期失败 → 不算有效 RED，进入 TEST_FAILURE_TRIAGE
      │   ├─ 明确接受不修 → skipped；不伪称修好或测试覆盖
      │   └─ 未决定/未解决 → 保持未决
      ├─ AUTO-FIX/ASK 的验证失败 → TEST_FAILURE_TRIAGE 的归属及用户选择
      │   ├─ 本分支失败或归属未知 → T2 停止依赖验证的修复，保留命令、输出和限制，转 BLOCKED 与 Ledger
      │   └─ 选择修复既有失败 → 修复并重测，保留工作树改动；本入口不提交
      ├─ ASK 规划问题
      │   ├─ 现在运行对应上游 → 保留停点，执行该入口
      │   │   ├─ 有正式结果且缺口已处理 → 按实际引用重读输入，复核受影响范围
      │   │   └─ 取消/失败/没有结果/问题未解决 → 保留工作，问题仍未解决
      │   └─ 稍后处理/未决定 → 不自动串链；保持未决或按明确接受记录
      └─ 公共接口不满足合同 → 报准确缺口；不新增备用机制
  → Evidence check：核实安全性、已有处理和测试覆盖等主张，展示有据发现及未验证限制
  → TODOS_POLICY:review → Documentation check
      ├─ 待办缺席或读取失败 → 按 TODO 公共 review 分支分别处理；保留实际诊断，无根文档略过文档检查
      ├─ 有获准延期或已修好待办 → 按公共处置结果交接；获准项目写入受限时待可写，不挡独立检查和退出
      └─ 过期根文档 → 仅以 INFORMATIONAL 报告准确差异，建议后续按适用文档流程更新，直接继续独立复核；不重放已成功的待办
  → 独立复核分段（三家执行）
      ├─ 按公共规则省略/不可用 → 说明实际覆盖；不写成功外审
      ├─ 有意见 → 按公共分流展示；仅需处理的发现回原处置，已处理的 P1 沿用决定，修复后更新受影响证据
      └─ 已完成 → 保留真实结果
  → Verdict Gate
      ├─ 全部适用检查完成、无未解决发现 → APPROVE
      └─ 未解决/检查不完整/目标不可读 → BLOCKED
  → 已选 QA 且上次核对后工作树有变化（含待办写入）→ 在展示前更新 QA 当前性
  → 展示真实结论、发现及覆盖限制，包括实际 Plan/CASE/QA 结果
  → 已开始审查且 Ledger 可写 → 用同一份结果严格写 review 行，两种结论都记录
      → CASE / QA 实际证据未取得 → 省相应可选字段，如实交接原因；必需检查未成才纳入阻断
      ├─ 保存或回读失败 → 按 Review Log 处理原错及实际保存状态；只停依赖未确认记录的准入
      └─ 成功 → 使用实际回执
  → Capture Learnings → 交接实际证据、保存状态和未完步骤，单条经验失败照常交接
```

## Entry and Review Target

入口只展开一次二级前言。`BASE_BRANCH_DETECT` 提供平台和基线，随后仅 Claude 展示 `SECTION_INDEX:review`，再调用既有 `parax-branch-guard.ts status`；只消费其合法退出码和闭集结果，策略损坏、默认分支不明或 detached HEAD 时停止。不由 Review 配置分支策略、切分支或创建工作树。

保护分支有真实待审工作时仍可以审查。是否有工作由分支提交、暂存、未暂存和未跟踪文件共同决定；干净保护分支结束，非保护分支也不因名称自动认定存在差异。批准代码质量不替代 Ship 自己的分支要求。

保留选定的 PR/MR 目标或实际探测到的基线。只有探测器在 stderr 报告 `BASE_SOURCE: fallback`、默认的 `main` 无可解析基线且 `status.base` 可解析时，才改用 `status.base`。每个 shell 都将 `BASE_BRANCH` 设为最终选定的分支短名，供 fetch、merge-base 和版本队列提示共用。

入口用 fetch 更新可用远端基线。仅当当前宿主或会话禁止写入 Git 元数据时跳过 fetch，说明限制并沿用已有可解析的本地基线。fetch 失败保留错误和本地基线限制，不伪称已同步。与 HEAD 求 merge-base 时先用 `"refs/remotes/origin/$BASE_BRANCH"`，失败再用 `"refs/heads/$BASE_BRANCH"`，避免同名标签干扰。

比较目标是 merge-base 到当前工作树的补丁，另加未跟踪文件全文。限定读取范围时，将授权的仓库相对路径逐个作为位置参数传给入口命令块，`git diff` 与 `git ls-files` 都按字面路径筛选。只有获准全仓读取时才省略路径。范围检查、补读、清单派发和外审都沿用同一边界；命令会越界时跳过该命令，保留可用证据并说明未审范围。

`git diff --exit-code` 退出 0 表示无差异，1 表示有差异；其他退出码、未跟踪清单读取失败和基线未知都按目标未知处理。审查开始时把取得的补丁和未跟踪正文或实际读取失败交给随后两项范围检查。同一目标复用这些结果；目标变化时才更新相应检查。

确认无有效差异时，不运行清单、独立复核或写成功 review 行。目标未知时保留 `review-integrity` 问题；公共质量检查和独立复核按各自防御分支执行，保留已知范围和错误。最终仍取不到完整目标时结论为 BLOCKED。

用户明确按直接需求或准确非 Plan 来源独立审查时，直接使用本次输入；补充材料仍受已选主要 Plan 约束。其余情况按 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md#flow) 的 `standalone` 结果处理：保留准确引用和完整快照；必需输入未取得只停相应检查；可选资料正常缺席略过，真读取失败报告原错并继续独立工作。用户明确换主来源时只重做受影响范围的意图、证据和结论，不把旧来源的记录转给新来源。

## Scope, Completion and Preparation

取得本轮差异、未跟踪内容和可用诊断，选定模式后进行 `REVIEW_SCOPE_DRIFT`，再执行 `plan-completion` Section 内的 `REVIEW_COMPLETION_AUDIT`。范围漂移保持提示性质；完成度的来源、前 50 项上限、后备来源、手工确认、真实 TODO 和最终结论影响完全引用其公共合同。超出上限的需求仍须核对；完整 Plan 合规仍是本 Skill 的职责。

随后完整读取主清单 `skills/review/checklist.md`。缺失或不可读时保留原错，转本次已开始审查的未完成收尾，不用旧记忆、生成摘要或并行结果替代主清单。沿用现有差异和正文，补读核心审查尚缺的文件；前后目标变化时，更新依赖该目标的检查，不继续沿用不适用的完成度结论。

核对下节材料后，按实际可用的分支与基线版本信息给出队列提示，再引用 `PRIOR_LEARNINGS`，然后进入核心检查。只使用与本轮边界、检查或修复判断相关的经验。正常查无经验直接继续；查询失败保留原错和已取得的有效结果。

## Consume the Inputs

### Plan and Engineering

正式 Plan 只通过生产者的严格读取结果消费。快照形状引用 [Formal Plan](plan-doc.md#formal-plan)，使用完整 `body` 和真实节点；不另写宽松 Markdown 解析器，不消费 `caseReport` 或增设 CASE 路径字段。

`failureModes` 是需求评审的失败模式，`engFailureModes` 是工程评审的失败模式，`implementationTasks` 是实施任务。各自缺席按可选节点处理；始终以完整需求为准，也不因现状风险、`TEST?=no` 或某项尚无测试就把错误行为当作目标行为。对照 [Implement 交接](implement-doc.md) 中实际改动、验证命令、退出状态、关键输出与原有限制，核实适用范围；只补尚缺的验证，不把旧结果用在变动后的实现。

读取既有 `parax-review-log.ts read` 的严格数组和同次 HEAD trailer，保存这一读取结果供本阶段使用；允许准确 Plan 绑定的跨存储分支记录，不因 `parax_reviews.branch` 与当前分支不同就排除它。工程 `clean | issues_open`、`FULL_REVIEW | SCOPE_REDUCED` 及状态含义遵守工程与公共 Ledger 合同。记录说明实际评审结果，不替代 Plan 正文或代码证据。

没有工程记录或阶段任务来源时略过该背景；实际读取失败只停依赖该结果的核对，报告原错。需要核对任务来源时，按上游交付的 `run_id` 读取阶段任务记录，使用严格读回结果中的 `metadata.phase`、`metadata.plan` 和完整 `tasks`，结合 `files`、`verify` 查当前范围内的实现与验证。P3 后续项不作本次漏项；任务清单不缩小完整需求，Review 不发布任务。

### CASE

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 从 `parax.db:parax_cases` 读取与选定 Plan 的 `plan_id` 关联的记录，核对统一 Plan 报告中的已有普通链接是否指向 `parax-case://<slug>/<plan_key>`。不搜索最新 CASE，不使用其他 Plan 的记录。只有记录和引用都不存在才是可选缺席；记录已存在但报告尚未收尾时也必须读取。

存在 CASE 时，取得完整正文，执行既有结构检查和 `checkCaseVisualTargets` 所代表的图片关联校验。图片集合来自当前完整 `approvedMockups`，逐项核对 `path` 原键，保留 CASE 视觉目标的原始身份。错链接、缺目标、不可读、坏结构和残留错误视觉关联均如实报告，不降级为缺席或用部分场景继续。

每个场景分别查实际实现和真实测试断言，保留场景 ID、代码/测试位置和执行证据。`implemented` 取决于实际代码行为。核实 `asserted` 时须定位约束该场景结果的断言，排除无关绿测。能够证明测试实际约束该场景的 Then 才记为 true；未实现、无相应断言或证据不足记 false，不遗漏该场景。

CASE 没有覆盖到的需求仍逐项检查。CASE 与 Plan 冲突时，问题交生产者处理，Review 不选择较容易通过的一份作为标准，也不自行修订 BDD。

### Design

根设计系统经 `DESIGN_SYSTEM_POLICY:consumer` 只读。Plan 的 `proposedDesign`、`approvedDesignDirection`、`approvedMockups` 分别按真实含义消费；提案与批准结果分别核对，目录批准不替代 Plan 选定的准确图片，运行效果以实际页面证据为准。将当前状态根、Plan 的 `slug` 和按原行顺序排列的全部 `path` 键传给 `mockupPaths`，一次解析本地 PNG。按每个适用 `screen` 最终行的下标打开对应文件，使用同行 `direction` 和 `notes` 核对本次实现；没有适用行时沿用有效文字。只选了准确设计目录时，沿用该目录的批准结果，缺少结果再用 `approval read` 并读获批 PNG；不替换正式 Plan 的选定行。用户明确选用独立 Shotgun PNG 时直接读该图及随图交付的约束。用户选定 HTML 或组件时，以 `finalized read` 返回的 `metadata` 和完整 `content` 对照本次变更。缺图或读取真失败报实际限制，只停依赖该来源的判断。

只有用户指定、上游准确交接或经确认选定的报告才进入设计证据消费。`audit_index` 提供摘要和报告引用线索，先确定报告引用，再用它读取正式报告。使用既有 `parax-design.ts audit report-read <report>`，需要旧基线时使用 `audit baseline-read <baseline>`。读取报告及实际引用的截图，核对 URL、范围、页面、处置结果和本轮实现是否相关。多个候选须确认准确来源；报告坏了不当作没有。

报告、baseline 和截图可能随同一路径上的新审查更新。同日覆盖、目标不符、旧像素不可取得或实现已变时，说明适用限制，并重新核实该路径现有内容。报告中的 `verified`、`best-effort`、`reverted`、`deferred` 各按真实证据解释，不重新推导成统一 PASS。

本入口通过上述正式 reader 消费选定的设计报告、基线及实际图片。共享视觉比较能力由其实际生产者和消费者拥有，按准确输入和对应合同消费。

没有可选页面报告可以继续代码审查；Plan 明确要求的视觉结果缺少证据时，仍是未验证要求，按完成度和发现处置处理。可以建议相应设计入口补证据，但不自动启动浏览器、生成图片、更新批准、写根 DESIGN 或把源码推断说成真实页面验证。

### QA

用户指定或上游已准确交接 run 时直接使用该目录，不为取同一目录重新发现。需要选来源时才使用现有严格列表和本次已有的 Ledger 关联：没有相关候选就略过，一个适用来源沿用，多个需选时展示候选；不按更新时间代选。沿用或取得所选目录的 `parax-qa-run.ts read` 结果；引用报告证据时使用同一回执的 `report.body`，只有 finalized 运行提供封存结论；open 只说明进度。真实读取错误保留原错，不伪称没有 QA。

对选定运行使用 `QA_RUN_DIR=<exact-run-dir> bun ${PARAX_ROOT}/bin/parax-qa-run.ts check-current`；有当前部署版本依据时传入 `QA_TARGET_REVISION`，新依据未纳入先前结果才重查。退出 0/current=true、3/current=false 与实际 JSON 配对使用；读取或解析错误报告原错，只停依赖项。核对运行绑定的 Plan、独立 CASE、适用设计、checkout 与本轮目标；部署版本未知时披露实际覆盖，不另行探测。

先将 run 绑定的准确 Plan（或无 Plan 来源）、目标与本次需求对照；归属或范围不符时只披露差别，不把它当本轮通过依据。归属适用且当前的 PASS 只是辅助证据。实际 FAIL 作为发现核对；过期或 UNVERIFIED 说明覆盖限制，若本轮明确要求依赖该证据则保持未验证。没有选定 run 时记录 `not_attached / NOT_APPLICABLE / false`，不据此强制先跑 QA；该值只表示未附加，不宣称项目没有 QA 历史。

修复代码或上游产物变化后，重新检查已经选用的 QA 是否仍适用。展示结论前，若已选 QA 且上次核对后工作树有变化，包括待办写入返回 `changed:true`，再对同一运行执行 `check-current`。保留封存结果，结论和 Ledger 都用最新的 `qa_current`。本轮仍须对照批准设计和真实页面证据，QA visual 供参考；Review 不接管 QA 的测试清单生产或执行流程。

## Advisory Checks

版本队列提示复用既有 `parax-next-version.ts`：提供已确认基线、实际版本来源及 patch 级别，读取它返回的版本、claimed、offline、host 和 warnings。无适用版本、离线、平台未知、命令失败或不可解析时没有可靠队列信号，不把它写成零占用或空闲。有效时只给本分支所声明版本、排队数量和是否需要在 Ship 重新协调的一行提示；按版本数值比较，不按字符串比较。Review 不 bump、不预占版本、不创建工作区，也不改变 Ship 的版本策略。

范围漂移和版本队列提示单独展示，普通未解决缺陷另计。公共完成度与核心/技术清单发现的处理仍按各自合同。

## Core Review and Fix-First

### Review Sequence

在完整输入和经验准备后引入 `ANTI_SHORTCUT` 和 `REVIEW_SUPPRESSIONS`。先检查完整需求与可选 CASE，再检查明确边界；核心清单按 CRITICAL、INFORMATIONAL 两遍执行。新增 enum、状态或常量时追踪差异以外的消费者，不把 diff 范围当作依赖边界；排除无关部署、纯风格及公共抑制明确允许的项目。

核心检查后、准备推荐修法时引用 `COUNTER_EVIDENCE`，随后 `CONFIDENCE_CALIBRATION`，再进入 `quality-checks` Section。反证的项目类型、拒绝、不可用和无结果分支完全沿用公共合同。后续产生的新修复建议仍遵守相同证据规则，不凭早先检索宣布所有方案已验证。

Section 使用 `REVIEW_PARALLEL_CHECKLISTS` 的 review 分支。选择、小差异、强制项、未知规模、历史命中率、宿主派发、漏项复查、失败降级、合并和质量分由公共生成器拥有。本 Skill 按 [Checklists Contract](checklists-doc.md) 引用共享清单及评审专用材料，并按既有输出字段及评分协议消费结果；不把可选派发失败当作成功的零发现。

合并后按本轮实际普通发现输出分级汇总，简化建议单列，沿公共清单的 ASK 处置，然后进入 Fix-First。

### Finding Disposition

代码缺陷必须有准确文件/行和触发它的原文。声称“这里安全”“其他地方已经处理”“测试已经覆盖”时同样提供实际代码或测试证据。缺少引用的代码缺陷按公共置信度规则降级，不编造高置信度绕过证据要求。必需审查命令失败导致证据缺失、目标不可读或必需审查未能完成，是审查完整性问题，使用实际退出结果、目标和缺失检查作证，作为未解决问题进入 BLOCKED；不因没有可引用的代码行把读取失败压成可忽略的猜测。

主清单的 Fix-First heuristic 是 AUTO-FIX 与 ASK 的判定依据。机械修复直接在授权范围实施并验证；影响行为、安全、并发、设计、删除功能或存在实质选择时先问。所有严重级别都要有处置，不只处理 CRITICAL。已有明确决定不重复询问，公共反捷径要求的交互必须在发现处置中完成，实际处置完成后才写记录。宿主暂禁项目写入时，已批准的代码或测试修改保留目标、原输入与决定，继续仍可做的检查，退出后实际可写再续做。未改未验的结果不记 fixed。

有 ASK 项时集中提问；三项及以内也可逐项讨论，没有 ASK 项不发起提问，清楚展示每项证据、建议、代价；有 `test_stub` 时展示按项目惯例定位的测试文件和拟用代码，由用户决定采用或跳过。含 `test_stub` 的发现必须 ASK；以建议身份展示，并标明尚未创建或运行。纯机械简化获批后，先运行现有行为测试，确认通过后再修改，改后复跑同一组测试，不制造 RED。用户批准行为修复后，在当前会话使用现有 TDD 方法：RED、确认预期失败、最小 GREEN、确认通过、必要重构和受影响验证。采用已批准的测试建议时，在其实际目标文件补相应测试。先查实际项目测试命令，不猜命令或为了通过削弱测试。预期的目标行为失败只用于确认 RED，随后继续 GREEN，不进入测试失败分流；测试执行错误和与目标行为不符的失败须另查原因。

非预期失败和修复后的验证失败进入 `TEST_FAILURE_TRIAGE`，按其归属、用户决定和 TODO 分支处理；本分支失败或归属未知都进 T2，停止依赖验证通过的修复，保留失败命令、输出、归属依据或未知原因及覆盖限制，回到已启动审查的 BLOCKED 结论与 Ledger 步骤，不标为已修复。Review 的禁提交边界优先于该通用步骤中的单独提交指令：选择修复既有失败时，在本轮授权范围内查明根因、最小修复并重跑测试，改动保留在当前工作树，不执行 `git commit`，也不把提交作为继续审查的条件。这里只限定 Review 的副作用，不改公共生成器或其他消费者。

获准延期的项保留实际测试状态；未解决的本轮失败不被旧绿色记录覆盖。修复后复查受影响的需求/CASE、QA、设计证据和文档，不仅检查编辑已经落盘。

明确接受不修时记录 `skipped`，保留原因和实际文件路径。未回答、取消提问或仅表示以后再看，不自动视为风险接受。真实未决保持未决；需求取消或范围变化由生产者正式处理，不在会话中口头删掉验收项后继续声称完整符合 Plan。

### Planning Problems and Return

先区分代码偏差与规划错误。Plan 正确、代码不符合时修代码；保留正确需求作为验收依据。需要上游处理时说明证据、影响和当前停点，沿既有提问规则提供“现在运行对应入口并返回”和“稍后处理”，已有明确决定直接沿用。

| Problem | Owning workflow | Return rule |
|---|---|---|
| 无 Plan 且直接需求不足，或用户选择重新规划 | `/plan` | 由 Plan 自己确认和发布；返回实际新引用，不称为原地修订 |
| 已有需求、方向或范围问题 | `/plan-review`；重新规划另由用户选择 `/plan` | 需求评审修订同一 Plan；完整重梳归其自身流程 |
| 工程约束、失败模式、实施任务问题 | `/plan-eng-review` | 消费实际工程修订；CASE 真受影响时交其生产者，不强制补 Case |
| Plan 正确但用例错误或遗漏 | `/plan-case-review` | 更新同一独立 CASE；Review 不写 BDD |
| 用户选做的独立 CASE 复审 | `/case-review` | 按其授权仅报告或修同一 CASE；不代替主审或改 Plan |
| 已批准设计需要改变 | 对应设计生产者 | 获得实际获准产物，不伪造批准或由 Review 覆盖原件 |
| reader 或命令不满足已定合同 | 对应能力或产物生产者 | 报准确缺口，停止依赖；不造兼容字段、旁路解析器或新命令 |

选择现在运行时，在同一会话读取所选 Skill 的完整生成文件及必要 Section，传入准确 Plan、问题、已有决定和证据，保留 Review 停点。只跳过本会话已执行的公共前言；发布、严格回读和记录仍由上游完成。内联 `/plan` 跳过其 Phase 6 Handoff 后返回，不自动接下一个推荐入口；不让 Review 直接引用需求重梳专用生成器。

上游取消、执行失败、必需 Section 读不到、没有正式交付或缺口未解决时，保留成功产物和现有代码，保持相关问题未决。上游允许的可选复核不可用只说明限制，不擅自扩大为整个上游失败。

成功返回后，用实际交付身份重读：原地修订重读原引用，新 Plan 使用返回的新引用，不重扫分支、不由 Supersedes 代选。重新取得完整 Plan，并重新核对独立 CASE、设计、工程和选定 QA；不把旧 Plan 的记录或场景结果转给新 Plan。无 Plan 且没有新 Plan 交付时，继续依据用户确认的直接需求，不自动补规划链。同一引用的 CASE 已修订时重读该 CASE 并核对适用关联及受影响断言。

只有相关缺口确实解决、输入重新适用且受影响代码已复核，才把该发现记为 resolved。转交上游后保持未决，直至取得修复证据。有效代码和验证保留，已取消要求不继续检查为当前缺陷，不无故重跑无关阶段。

## TODOs, Documentation and Independent Review

Fix-First 后先展示实际发现并复查证据。随后执行 [TODO Policy 的 review 分支](scripts/resolvers/gen-todos-policy.md#flow)：沿用适用于本轮的 check、既有标注回执和延期决定，根据公共结果报告关联的开放事项、本次已修好项和延期项。不直接读目标 Markdown，不 complete。读取和写入真失败报实际错误，只停受影响的待办处置；获准项目写入受宿主暂限时保留原决定和输入，退出后可写再续做。

随后检查根文档与实际变更是否一致。没有文档就跳过；文档过时只作为 INFORMATIONAL 提示，指出哪份文档的描述与哪项实际变更不符，建议后续按适用的文档更新流程处理，然后继续独立复核。该提示不进入 Fix-First 或未解决缺陷计数，Review 不为此修改或创建文档。

三家宿主在 Verdict Gate 前执行 `adversarial` Section。本家全新子代理与 `parax-agent.ts --host <host>` 的唯一外部目标独立复核。仅选中且可用的 Codex 按条件执行 `codex review --base`；Claude 或 AGY 目标执行完整 challenge，结构化门禁记 `gate: skipped`。该 Section 只展开 `REVIEW_ADVERSARIAL_STEP`；差异规模、共同输入、可用来源、宿主调用、结构化遍数、综合、分歧、记录和清理均按公共合同，不改成规划评审的单份外审。

父会话保留完整 Plan、存在的独立 CASE、准确目标和已完成发现供综合；独立渠道按公共合同取得各自的材料，不把已有发现交给盲审，也不往结构化命令额外传参。无 Plan 时如实说明该模式。真实不可用保留限制，不落成功外审记录；使用[公共外审](scripts/resolvers/gen-review-adversarial-step.md#flow)给出的分流：展示项只作信息，需处置的发现才回到相同 Fix-First，结构化检查沿其既有结果和决定，只处理新增或变化的项目，修复后更新受影响的验证、QA、设计、TODO 和文档结果。只有公共步骤明确要求的复查才按其规则运行，不自动重派全部清单和外审，也不另设两次或固定次数的总循环。

## Verdict and Ledger

### Verdict Gate

适用检查完整完成，发现已经验证修好或被用户明确接受，且不存在未解决问题时，结论为 `APPROVE`。仍有未解决发现、必需检查未完成或完整目标不可读取时为 `BLOCKED`。即使接受 skip，读取失败的范围仍标为未审。

Scope Drift 和版本队列提示不直接阻断；公共完成度、核心检查、技术清单、漏项复查的普通缺陷以及独立复核分流后需处置的实际发现进入处置。低置信度按公共规则展示，不把附录猜测当成已确认缺陷。

全部适用评审和新增发现处置结束后，先呈现结论、真实发现及限制，包括实际 Plan、CASE、QA 和覆盖情况，再以同一份结果写机器记录。外审步骤自身的记录仍留在公共步骤内部，不与最终 Review 行混为一项。已经在发现处理中完成必要交互的，不在结尾无条件再问一次批准；遗漏必要决定时回到那个真实问题，不用统一“允许结束吗”代替。没有新增结束确认、计数 Stop 钩子或两次重试门。

### Review Record

两种结论都使用既有 `parax-review-log.ts write`。把模型给出的真实语义 JSON 通过标准输入传给 `write`，命令补齐时间和 commit，校验字段后按固定格式原子保存，返回 `parax.db` 路径 `ledgerPath` 和已校验的记录；Shell 不直接写库。固定输入字段如下，未适用的可选数组整项省略：

| Field | Meaning |
|---|---|
| `type` | `review` |
| `plan` | 准确 Plan basename；无 Plan 为 `none` |
| `status` | 无未解决发现为 `clean`；否则 `issues_found`，与 severity 剩余计数一致 |
| `issues_found` | 修复及最终独立复核之后，剩余未解决发现总数；等于本轮 `critical + informational` |
| `critical`, `informational` | 剩余未解决发现的真实分类；已修复或明确接受的项不再算未解决 |
| `quality_score` | 使用[技术清单的评分结果](scripts/resolvers/gen-review-parallel-checklists.md#findings-protocol)，没有清单轮次时取公共结果 10.0 并省略 `checklists`；该分数只覆盖清单轮次，修复后沿用原值 |
| `checklists` | 公共步骤的真实派发及命中统计；没有轮次时省略，不将失败计作成功零发现 |
| `findings` | 实际有处置记录时保留；action 为 fixed/auto-fixed/skipped，confidence 为 1 到 10 的整数；skipped 必须记录实际 file 路径，其他 action 如提供 file 也须为非空路径 |
| `cases` | 已取得合法 CASE 且完整目标可审时，每个场景一条 `id/implemented/asserted`；无遗漏，false 不省。真实缺席或必要证据未取得时省略整项，不写空数组；错误导致的省略同时保留 BLOCKED 及实际原因，不说成没有 CASE |
| `qa_run_id`, `qa_result`, `qa_current` | 能取得真实结果或明确未选时三项共同提供；未选时为 `not_attached / NOT_APPLICABLE / false`。已选运行读取失败、未取得真实字段时整组省略并记录原错与影响；仅当本轮依赖该证据的必要要求未验证时记阻断，不编造结果或改称未选 |

修好的发现仍在会话和适用 findings 记录中展示，但不因此把 `issues_found` 改为规划评审的“本轮所有发现数”。同一问题来自多个渠道只计一次，保留来源；公开提示单列。用户跳过仍不改变实际 CASE 布尔值、QA 结果或测试失败事实。

真实审查开始前退出，例如确认无 diff 或未选定合法输入，不写 review 行。纯环境和选择预检不算审查；已经针对实际目标开始范围、完成度或代码判断后，中途失败按已开始审查收尾。已经开始后必需检查未完成时，保留失败和已完成范围；Ledger 可用时写真实未解决问题和 `issues_found`，不伪填没做过的清单、场景或外审。普通写入用 [Review Log](scripts/resolvers/gen-parax-review-log.md#flow) 的 `write` 回执 `ledgerPath` 和 `records`，不另行写入。保存或读回出错时沿公共规则核实；已有实际成功记录即复用。未确认不称已记账，只停依赖该行的准入，继续独立经验和交接。

### Handoff

受管模式遵循[编排合同](orchestration-doc.md)。外审点先保存待审产物和会话，交父控释槽、只读复核并续接主步。`standard` 完成本步即停；`guided` 由父控读回本轮评审结论，需本人接受风险时停在关口，通过后接 QA。[并行调度](orchestration-doc.md#m3-parallel-dispatch)按合入结果交接；`auto` 和 `autopilot` 由父控按[自动模式](orchestration-doc.md#m4-automatic-modes)核对回执并决定后续步骤。

最后按 `CAPTURE_LEARNINGS` 的门槛处理本轮经验，再交付实际结论、修复与未解决项、验证及覆盖限制、准确 Plan/CASE 和实际用到的证据。没有长期经验不凑记录，保存失败如实说明。同轮返回从首个未完步骤续做，沿用仍适用的材料和成功回执；只缺读回就补相应 reader，已验证的修改、TODO、外审与最终 Ledger 不重放。

本 Skill 不直接展开 Dashboard、Plan File Review Report 或规划评审的退出门。其 review 行由下游按 [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) 消费。保留真实 CASE 布尔值和 QA 结果，供后续按各自规则判断。Review 不代下游宣告 `CLEARED`；独立调用的 `plan:none` 不给某一 Plan 准入。

可以推荐 `/ship`，不自动运行、不提交或发布；不把 Review 的记录代替 Ship 对实际提交、CASE、QA 和发布范围的检查。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Entry or branch evidence invalid | 停止，不改分支策略 | Preamble/Base Branch/parax-branch-guard.ts 既有接口 | 合法退出与 JSON；失败即停 |
| Detected or fallback base | 按[入口规则](#entry-and-review-target)选择基线 | 仅默认回退的 `main` 无法解析时才考虑可解析的 `status.base` | fetch、merge-base 与版本提示使用同一选择 |
| Protected or feature branch with work | 审授权范围内的实际工作树 | Git 元数据禁写时跳过 fetch，披露限制并采用已有可解析基线；解析失败按目标未知处理。用完整分支引用取共同祖先，核对补丁和未跟踪全文 | 分支提交、暂存、未暂存、未跟踪分别覆盖 |
| Confirmed no diff | 提前结束，不落成功行 | 真实空差异与空未跟踪清单 | 不派发清单/外审，不写 review |
| Unknown or unreadable target | 不当零差异；结论为 BLOCKED | 公共防御分支和 review-integrity | 不用 HEAD 差异顶替，不假报无问题 |
| Plan selection or source change | 明确独立来源直接使用，补充资料保留原主 Plan；选择或换来源只影响对应范围 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) 的实际结果 | 必需/可选失败分开，不把旧记录转给新来源 |
| Completion no sources / gaps / unverifiable | 跳该审计 / 按公共处置 | Scope Drift 与 completion Section | 来源、手工检查、实际 TODO 和未决一致 |
| More than 50 completion items | 说明审计不完整 | 公共顺序与上限 | 不将未列需求视为豁免 |
| Core checklist missing | 停依赖检查，已开始的审查报告 BLOCKED 并按实际结果收尾 | 读取准确主清单 | 不派发一轮清单冒充主审完成 |
| Optional planning record absent | 无记录直接继续；已给任务来源时按需严格读取 | 精确 Plan 范围的严格 Ledger | 不强制补 Case/工程/设计或时间顺序门 |
| CASE truly absent | 只省场景核对 | 核对 CASE 记录与报告引用均缺席 | 完整需求仍全部审查 |
| CASE present | 全文、结构、图片和逐场景检查 | 核对选定 Plan 的 CASE 记录与已有引用，执行既有校验 | 每个 ID 都有真实实现/断言结果 |
| CASE broken reference, missing target or invalid body | 停止依赖，交生产者 | 不宽松解析或改用其他记录 | 不省略错误、不按缺席继续 |
| Design reference absent or unselected | 不补造 | 正式可选输入规则 | 必要视觉要求缺证据仍未验证 |
| Selected design reference valid / invalid / stale | 消费实际证据 / 停止读取 / 说明限制 | Plan 批准图原键、最终行对应的本地 PNG 及同行方向、备注；选定独立图与成品、报告用相应 reader | 核对实际报告与图片，不伪称浏览器操作 |
| QA unselected | 零候选或未选择直接略过；记未附加 | 三个既有未附加值 | 不冒称全项目无 QA |
| QA selected PASS / FAIL / stale / UNVERIFIED | 辅助 / 发现 / 覆盖限制 | 核对准确 run 归属，按需引用报告，按已有目标版本作 check-current；之后工作树有变则在展示前按 [QA](#qa) 复核 | 封存结果不变，结论与 Ledger 引用同一当前性结果 |
| QA reader or identity invalid | 停止依赖并报告 | 不用部分结果或旧内嵌 CASE 兜底 | 保留原错 |
| Evidence verified / unverified | 提供实际依据；缺证据如实标明，不冒充已验证 | Fix-First 之后核对并展示 | 不先发布未经核实的安全性、已有处理或测试覆盖主张 |
| Queue offline, invalid or inapplicable | 无可靠信号，不作结论 | parax-next-version 既有只读入口 | 不把失败当 Slot free，不改版本 |
| Queue valid | 一行 advisory | 实际 claimed 和版本数值 | 不进入阻断或质量分 |
| Prior learning or counter-evidence branches | 按各自公共合同 | 准确关键词；无结果与不可用出口 | 不将读取当应用、不以零结果证明不存在 |
| Quality checks small / forced / unknown / failed | 公共选择和降级 | quality-checks Section | 真派发统计；失败不算成功零发现 |
| Read-only or path-limited authorization | 读取、派发和外审限于获准路径，披露未审范围；只读时仅报告 | 获准写入受宿主暂限时待可写后续做，先做独立工作 | 建议不记作已修复；记录真实未处理状态 |
| AUTO-FIX | 机械修复与验证 | 主清单判定和既有测试 | 没有验证不声称修好 |
| ASK code approved / accepted / unanswered | 纯机械简化按现有证据在改前和改后验证，行为修复走 TDD / skipped / 未决 | 展示 test_stub 的实际目标与代码，使用真实用户决定 | test_stub 记为测试建议；拒绝不冒充接受 |
| Expected TDD RED | 确认目标行为失败后继续 GREEN | 现有 TDD，不调用失败分流 | 执行错误和无关失败不算有效 RED |
| Unexpected or verification test failure | 真实归属和公共选择；本分支或归属未知按 T2 停止相关修复，保留证据转 BLOCKED 与 Ledger | TEST_FAILURE_TRIAGE | 不削弱测试；延期不冒称通过 |
| Pre-existing failure fix approved | 查根因、最小修复并重测，保留工作树改动 | 既有分流的修复与验证，受 Review 禁提交边界约束 | 不执行 git commit，不以提交作为继续条件 |
| Planning handoff now / later | 所选上游执行后返回 / 保留停点 | 同会话完整 Skill 和 Section | 不自动整链；不越权修 Plan/CASE |
| Upstream success / failure / optional degradation | 重读实际引用再审 / 未决 / 如实限制 | 同 Plan 修订与新 Plan 发布分开 | 转交后保留未决项，不搬旧身份结果 |
| Shared interface cannot satisfy contract | 报准确缺口，停止依赖 | 对应能力或生产者 | 不新增模式、生成器、旁路 reader |
| TODO missing / invalid / fixed / deferred | 使用 [TODO Policy](scripts/resolvers/gen-todos-policy.md#flow) 的 review 结果，保留延期决定及实际标注 | 沿用仍适用的 check/写入回执，不绕过其分流 | 不直接读写目标，不 complete；获准但宿主暂限时只待办相应写入 |
| Root docs missing / stale | 跳过 / 仅报 INFORMATIONAL 后继续独立复核 | 报准确差异，建议后续按适用文档流程更新 | 不进 Fix-First，不改或创建文档 |
| Adversarial not run / unavailable / new findings | 三家宿主按公共分流省略、展示、保持 gate 或处置；只把需修的发现交 Fix-First | adversarial Section | 不假记成功；修复后更新受影响证据 |
| Verdict clean / unresolved or incomplete | APPROVE / BLOCKED；先展示结论及真实限制 | 全部评审和新增发现处置后汇总 | 展示在最终 review 行写入之前；不追加固定结束确认或两次重试 |
| Partial review with unreadable CASE or QA | 报真实错误，只停依赖项；缺必需证据时 BLOCKED，可选 QA 取不到只报覆盖限制 | 无真实字段时省对应 cases 或 QA 三字段整组 | 不冒称无 CASE、未选 QA 或已通过缺失的必需检查 |
| Ledger success / failure / resume | 用实际回执；失败报原错，结果未明按公共 writer 核实 | [Review Log](scripts/resolvers/gen-parax-review-log.md#flow)，已记账不重写，待核实只停依赖的收尾 | 不把未确认写入当作已保存或取得准入 |
| Capture or handoff | 按门槛保存并交真实结果 | 公共经验和准确产物 | 不凑经验，不把推荐当执行授权 |
| Same-run continuation | 从准确停点只做未完部分 | 已成功的验证、TODO、独立复核和记录分别沿用；结果不明先核实 | 不重复已完成副作用；受限项目写入可写后按原决定续做 |

## Shared Building Blocks

本表完整列出本入口直接使用的公共能力。公共内部脚本、枚举、降级、宿主派发和失败出口均引用所列独立合同，不在 Skill 再复制一套；实际副作用受本入口权限边界约束，测试分流的调用条件与禁提交边界见 Finding Disposition。

| Existing capability | Invocation and consumer | Contract |
|---|---|---|
| `PREAMBLE` | tier 2 / review，入口一次 | [Preamble](scripts/resolvers/gen-preamble.md) |
| `BASE_BRANCH_DETECT` | 前言之后、差异及范围检查之前 | [Base Branch](scripts/resolvers/gen-base-branch-detect.md) |
| `PLAN_SELECTION_POLICY:standalone` | 独立来源已明确时直接使用；其余在范围和完成度前选择 Plan | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) |
| `REVIEW_SCOPE_DRIFT` | 模式和准确 Plan 已知后 | [Scope Drift](scripts/resolvers/gen-review-scope-drift.md) |
| `SECTION_INDEX:review`, `SECTION` | 仅 Claude 在基线探测之后、分支检查之前展示索引；到达三个固定触发点才执行对应分段 | [Sections](scripts/resolvers/gen-sections.md) |
| `REVIEW_COMPLETION_AUDIT` | plan-completion Section / review | [Completion Audit](scripts/resolvers/gen-review-completion-audit.md) |
| `DESIGN_SYSTEM_POLICY:consumer` | 完整输入准备中的只读设计系统消费 | [Design System](scripts/resolvers/gen-design-system-policy.md) |
| `PRIOR_LEARNINGS` | 完整材料和 advisory 后、核心检查前 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| `ANTI_SHORTCUT` | 核心规则部分，约束发现处置到结论 | [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) |
| `REVIEW_SUPPRESSIONS` | 核心检查之前 | [Suppressions](scripts/resolvers/gen-review-suppressions.md) |
| `COUNTER_EVIDENCE` | 核心发现形成后、推荐修法及独立复核之前 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) |
| `CONFIDENCE_CALIBRATION` | 核心检查后、技术清单之前，继续约束后续发现 | [Confidence](scripts/resolvers/gen-confidence-calibration.md) |
| `REVIEW_PARALLEL_CHECKLISTS` | quality-checks Section / review | [Quality Checklists](scripts/resolvers/gen-review-parallel-checklists.md) |
| `TEST_FAILURE_TRIAGE` | 修复段加载；非预期或验证失败时执行，排除预期 RED，服从本入口禁提交边界 | [Test Failure](scripts/resolvers/gen-test-failure-triage.md) |
| `TODOS_POLICY:review` | 修复和证据核对后、文档检查前 | [TODO Policy](scripts/resolvers/gen-todos-policy.md) |
| `REVIEW_ADVERSARIAL_STEP` | adversarial Section，TODO/文档检查后、最终结论前 | [Adversarial Review](scripts/resolvers/gen-review-adversarial-step.md) |
| `CAPTURE_LEARNINGS` | 最终 review 记账处置后、最终交接前 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

### Preamble and Indirect Calls

| Caller or rule | Review use | Boundary |
|---|---|---|
| 公共前言提问、恢复、证据和完成状态 | 真实用户决定、既有决定核对、来源分级和真实完成说明 | 完整前言沿用，不借此添加固定结束确认 |
| completion audit → TODO add | 高影响缺口获准延期时 | 有写权限时使用实际 ID；宿主暂限保留获准输入，退出后可写再办，不在主流程额外复制 add 生成器 |
| TEST_FAILURE_TRIAGE → TODO failure | 真实既有失败的获准处置 | 未选 Add 不写，不在入口预先执行 |
| quality checklists → 八类共享参考、简化与 gap-sweep 评审专用材料 | 实际选择、派发和合并 | 不另运行 checklists Skill 的编写选择流程 |
| Fix-First → TDD | 获准的行为修复 | 预期 RED 不进入失败分流；不重跑公共前言或另造测试机制 |
| 上游回调 → 对应 Skill 的公共能力 | 上游自己拥有修订、发布和记录 | 不把上游专用生成器直接加入 Review |
| Review Ledger → 下游 Dashboard | 准确 Plan、真实 CASE 和当前代码记录 | 不在 Review 添加规划 Dashboard/报告生成阶段 |

提问、恢复和身份分别引用 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md)、[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md)、[启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose)、[Completion Status](scripts/resolvers/preamble/gen-completion-status.md) 及 [Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md)。直接调用和经分段调用时，遇到失败都按相应合同处理。

## Template and Host Wiring

| Surface | Final responsibility |
|---|---|
| `skills/review/SKILL.md.tmpl` | frontmatter、二级前言、基线/索引/分支和首次差异、Plan 及范围检查；触发完成度分段；读取核心清单、沿用差异补齐主审材料及产物、advisory、经验、核心检查、反证和置信度；触发质量分段；修复、证据复查及发现展示、TODO/文档；触发独立复核；结论、严格 Ledger、经验及交接 |
| `skills/review/checklist.md` | 核心 CRITICAL/INFORMATIONAL、证据格式、Fix-First heuristic；不复制公共技术清单派发或反捷径生成器 |
| `skills/review/sections/plan-completion.md.tmpl` | 只承载既有 REVIEW_COMPLETION_AUDIT，处于范围检查后、核心清单读取前 |
| `skills/review/sections/quality-checks.md.tmpl` | 只承载既有 REVIEW_PARALLEL_CHECKLISTS，处于核心检查/置信度后、Fix-First 前 |
| `skills/review/sections/adversarial.md.tmpl` | 只承载既有 REVIEW_ADVERSARIAL_STEP，三家在 TODO/文档后、结论前执行 |
| `skills/review/sections/manifest.json` | 登记三个准确 id/file 和自然语言读取触发条件；不承担自动分支决策，不加机器条件字段 |
| Claude / Codex / AGY generated documents | 同一模板源；Claude 按指针完整 Read，Codex 和 AGY 执行内联正文；不维护第二套业务 |

主流程与公共生成器已有步骤引用保持一致，包括 `Step 2.3` 核心检查、`Step 2.4` 技术清单、`Step 2.5` Fix-First 和 `Step 4` 记录。分段只改变正文承载位置，不为改编号修改公共生成器。核心、技术清单、修复、TODO/文档和独立复核的实际先后顺序以本合同为准。

Claude 到达分段指针就读取完整生成文件；Codex 和 AGY 使用已内联的适用分段；返回后确认对应业务确已执行，不凭索引、摘要或记忆直接下结论。构建沿用 [Skill Build](scripts/gen-skill-docs.md)、[Host Config](scripts/host-config.md) 和 [Host Documents](scripts/host-docs.md)，工具声明覆盖实际 Read/Write/Edit/Bash、搜索、提问及公共宿主派发。新增分段使用既有 SECTION 参数机制，不新增占位类型、独立构建器或宿主协议。

## Commands and Existing Capabilities

| Business operation | Existing execution surface | Contract use |
|---|---|---|
| git branch/fetch/merge-base/diff/ls-files | 既有 Git 命令；parax-branch-guard.ts status | 真实目标与工作树；不切分支，不用失败降级为空 |
| Formal Plan | parax-plan read-published | 使用完整快照；生产者契约不由 Review 重定义 |
| CASE structural/visual check | `readPlanCase` 读取准确 CASE；`checkPlanCaseBody` 核对正文及图片关联 | 固定独立产物；校验与语义覆盖分开 |
| Phase tasks | `parax-phase-tasks read` | 按交付的运行编号核对阶段任务 |
| Plan images | `mockupPaths` | 保留原键，按原行顺序解析本地 PNG |
| Selected design references | parax-design approval read / finalized read / audit report-read / baseline-read | 按准确选定来源调用实际适用的 reader |
| Selected QA | parax-qa-run read / list / check-current | 真正的 run 和独立 CASE 身份，不改变 QA 记录结构 |
| Version queue | parax-next-version | 复用已有只读分配建议，不调用 version-bump |
| Learning | parax-learning 的公共调用 | 由相应生成器提供语义及失败规则 |
| TODO | parax-todos check/add/annotate-fixed | 不使用 complete，不直接改 Markdown |
| Scope/quality selection and statistics | parax-diff-scope、parax-checklist-stats 及公共清单输出 | 不另写 scope 或统计文件 |
| Adversarial evidence | 公共 gen-review-adversarial-step 的 config/外部目标/宿主与 Ledger 调用 | 原样引用现有机制，不新建双路执行器 |
| Review log | parax-review-log read/write | 固定结构、真实计数、严格读取回写，不直接写库 |

## Verification

合同检查先逐项对照本文件正文、Execution Flow、Branch Table、上游产物合同及本入口实际命令。检查每项都有真实输入、适用条件、执行位置、输出消费者和失败出口；没有正文依据的图节点或分支不保留，正文改变时图表同步。公共占位、生成器、命令、前言等级和宿主承载逐项对照实际正文。

实施验证先读参考项目对同类散文、脚本、CLI 和 Skill 的真实测试方法，再写本入口的定向测试；不让自造测试反向改变业务。正式产物经生产 writer 和 reader 走通，不用测试手拼“正确记录”代替生产接线，也不把字符串命中当模型执行。

| Verification area | Required evidence |
|---|---|
| Build and sequence | 同一模板源的三家宿主产物；仅 Claude 展示索引，位置在分支检查前，三个 Section 在准确位置；经验、反证、置信度、修复后证据复查、TODO 和外审先后；没有新生成器/占位类型或手改生成文档 |
| Entry and effective target | 独立隔离仓库中的保护分支、分支提交、暂存、未暂存、未跟踪、真实空差异及读取失败；不操作真实仓库分支 |
| Plan and CASE | 准确 Plan、完整快照、两类失败模式；独立 CASE 真缺席、记录存在但报告未收尾、错引用、缺目标、坏结构、完整图片关联与逐场景覆盖 |
| Design and QA | 核对批准图原键与解析后的 PNG，消费真实报告/截图/元数据；无可选材料仍可审代码；错误和旧证据不当缺席；独立 CASE 变化及修复后 QA 的实际 currentness |
| Optional inputs | 队列离线/有效信号 |
| Core and shared checks | 主清单真实读取、完整需求不被 CASE 缩小；公共派发/评分/去重输出进入正确位置；失败不伪报成功或零发现 |
| Fix-First | AUTO-FIX 的实际验证，ASK 的真实决定，test_stub 不冒充测试；预期 RED 继续 GREEN 且不触发分流，执行错误不算有效 RED；非预期失败的归属与明确接受分开；获准修复既有失败后重测，不执行提交 |
| Planning return | 正确生产者、现在/稍后、原记录修订与新记录发布、取消和部分失败；按返回的准确引用重读；无旧身份转移、无整链强制重跑 |
| TODO and documents | check 返回结果、missing/invalid、准确 id、只标 fixed、不 complete；文档缺席与过时分别处理 |
| Verdict and persistence | 全部评审与处置后先展示结论，再由同一份结果真实落盘，最后经验及交接；外审记录与最终 review 行分开；剩余计数、分数来源、checklists、findings、cases 和 QA 一致；写入回读失败不宣称记录成功；APPROVE 不冒充下游 CLEARED |
| Reachability and cleanup | 变更引起的代码、脚本、散文、生成文件及测试 helper 均有真实使用方；生产可达性以真实生产调用点为据；不顺带清理无关模块 |

模型行为与确定性执行分开取证。免费测试验证生产命令、结构、脚本与接线；获准的付费场景验证真实阅读、提问、处置、回调和记录行为。真实不可用是相应业务分支，不伪造外部意见；测试跳过、失败、没跑或缺少事件均按实记录。模型漏问如实判失败，不追加防漏问门禁。

只运行本合同及必要直接交接的定向范围，测试环境隔离实际 HOME、状态目录和临时目录，保持真实认证边界。付费须另行批准；同一版代码上免费、付费各完整通过两轮才认定 Skill 实现完成，不拼凑批次，不为补证据自动重试付费。合同静态核对、实现验收与真实测试分别取证。
