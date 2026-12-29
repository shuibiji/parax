# Case Review Contract

## Scope

`/case-review` 是已有 CASE 的可选复审，检查它是否准确表达对应 Plan 已确认的需求。默认只报告问题；用户明确授权后才修正 CASE，并重新检查。首次生成和主审由 `/plan-case-review` 完成，可跳过本复审。

本 Skill 不改变需求，不修改正式 Plan、上游任务、批准图片、主审记录或 Plan 内评审报告，不执行应用测试，不自动调用其他 Skill。CASE 的产品／业务行为用例定义沿 [Case Scope](plan-case-review-doc.md#scope)；用例修正是实现和验收输入的修正，应用实现、自动化测试实现和执行结果各自取证。report-only 不修改 CASE、正式 Plan 及其他业务产物；既有机制所需的受管临时文件和公共经验记录仍按各自规则处理。

结果在当前会话中按已有公共完成规则说明，后续消费者读取实际 CASE。

## Contract Relations

| Subject | Owner | Consumption |
|---|---|---|
| 正式 Plan 及快照 | [Formal Plan](plan-doc.md#formal-plan) | 使用准确引用和完整实际内容 |
| 上游任务、失败模式及图片的消费 | [Primary Inputs](plan-case-review-doc.md#upstream-consumption) | 复用同一读取方式，不另写选择算法 |
| CASE 正文、命名与唯一产物 | [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) | 由正式 Plan 主键取得同一有效记录及实际链接，不生成第二份 |
| 行为检查对象 | [Behavior Review](plan-case-review-doc.md#behavior-review) | 共用结构、来源、覆盖、语义和视觉关联标准 |
| 完成状态与经验 | [Preamble](scripts/resolvers/gen-preamble.md)、[Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 使用既有规则，不另定成功状态 |

新复审先执行公共前言，在调查或首次业务提问前读取[适用决定](scripts/resolvers/gen-prior-decisions.md#flow)，在行为检查前读取并核实[相关经验](scripts/resolvers/gen-prior-learnings.md#flow)。用户提问沿用公共前言。参考 Design Review 的先核对实际产物、报告与修正分离、获准后最小修改及复查顺序；本 Skill 的对象是用例，不把浏览器审查或设计评分搬进来。只复用行为判断标准，不重复主审的反证搜索和独立模型复核，不消费规划任务发布、主审日志或 Plan 报告的写入步骤。

## Flow

```text
Same-run return → verify retained identity / actual content / checks / permission / save results → first unfinished own step
New review → Preamble → Prior Decisions before investigation or the first business question → exact formal Plan
  ├─ Plan missing, or both its CASE and report link absent → explain and stop; do not generate a replacement
  ├─ Wrong link, missing linked target or unreadable required source → report the error; stop dependent work
  ├─ Ownership unclear → ask for the exact input; do not select another record
  └─ Read complete formal Plan and its actual CASE even if the report has no link yet
       → read applicable upstream tasks: read the exact batch by run ID when handed off; separate source view when aggregation is needed
       → Prior Learnings: verify relevant experience → check the entire CASE structure and associations against all approvedMockups
       → review behavior across the whole CASE by default, or state the requested subset and check its semantics and affected relationships
       ├─ Readable malformed CASE, or CASE wrong or outdated against a clear Plan → include actual errors in findings
       ├─ Unpublished primary decision or inconsistent Plan/mockup source → report to the owner; exclude dependent fixes
       └─ Image unavailable → continue semantic checks against confirmed Plan constraints; state the visual limitation
       → findings and limits for the actual review scope
            ├─ No finding → explain the actual checks and limits
            ├─ Requirement change → report for the owning review; do not change Plan
            ├─ Report only, no permission or declined fix → leave formal business artifacts unchanged
            └─ Authorized source-consistent fix → read current complete CASE → complete checks for this save
                 ├─ Still invalid or beyond permission → do not save; explain remaining work
                 └─ Save the same CASE record → compare the stored body with the receipt and recheck; no whole-run copy
       → explain actual findings, saved fixes, open issues and affected earlier Engineering → existing shared learning and completion rules
Publication failure or cancellation → stop subsequent writes, preserve actual results and diagnostics
Continuation:
  writer succeeded / readback pending → only compare the stored body with the receipt and recheck
  review incomplete → retain completed checks and answers, continue remaining scope
  missing identity, decision or required evidence → NEEDS_CONTEXT
  missing permission → report only or wait under the existing question rules
  unreadable input / invalid claimed result → actual error and stop; readable malformed CASE awaiting review remains reviewable
  changed content → show differences, apply existing authority and affected rechecks, no overwrite from old conclusions
  unconfirmed write → owning rule, no blind replay; new review → read current sources afresh
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Missing Plan or absent CASE | 缺 Plan，或对应 CASE 和报告链接都没有时停止 | 说明缺少的输入，不自动生成 | 不转成主审或创建空 CASE |
| Existing CASE | 按正式 Plan 主键取得唯一 CASE 引用；有报告链接时核对指向 | 即使报告尚无链接，也读取已有 CASE 全文 | 不将记录存在当作主审已完成 |
| Broken link, unclear ownership or I/O failure | 链接错指、链接目标缺失或必要记录不可读时报告实际错误，停止依赖步骤；归属不明时询问准确输入 | 保留原引用，不另选记录 | 不按相似标题、mtime、当前分支或复审时间猜来源 |
| Applicable upstream tasks | 按 [Primary Inputs](plan-case-review-doc.md#upstream-consumption) 读取同一 Plan 的适用任务 | 用 `TASK_FILE` 中的 `run_id` 读取交接批次；需要跨阶段汇总时读单独的临时来源视图 | 任务只作行为检查的来源，不覆盖正式 Plan |
| Malformed readable CASE | 错误内容也是评审对象 | 使用原文和现有校验器的真实结果 | 不把格式错当作没有记录 |
| Confirmed scope change | 已取消行为对应的旧用例是审查对象，不因记录仍在而成为现行需求 | 默认报告；获准后更新受影响场景和标记。Plan 或批准图尚未同步时交原生产者，不代写 | 同一 CASE 保留仍有效内容，完整关联校验使用当前 Plan 的全部图片目标，不过滤路径或伪造覆盖 |
| Missing image | 保留已确认语义并说明限制 | 不猜图像，不声称视觉通过 | 不因没有像素证据而编造要求 |
| Full or selected scope | 默认整份，用户指定局部则如实标明 | 即使局部且只出报告，也先按正式 Plan 的完整 approvedMockups 核对图片关联，再将语义检查限定在指定范围及受影响关系 | 写权限不变；局部结论限于已查范围，不缩小图片校验清单 |
| No finding | 不编造问题 | 说明实际检查范围 | 不伪造修正或应用测试结果 |
| Requirement or source conflict | 不替用户决定新需求，也不替未完成主审发布 Plan | 正式来源明确时，普通用例错误按授权修正；涉及未发布业务决定或来源自身矛盾时报告所属评审并停止依赖改写 | 不拿未发布工作稿或旧报告覆盖正式来源，也不把普通用例错误误作禁止修正的来源冲突 |
| Report only or declined fix | 不修改 CASE、正式 Plan 及其他业务产物 | 交付发现和建议；临时文件与公共经验记录按已有规则处理 | 不进入 CASE 保存流程，不扩大其他产物的写入权限 |
| Authorized fix | 只改符合已确认来源的内容 | 重读完整 CASE，检查后保存到同一条记录，读回比对与复查，不留整轮副本 | 未涉及内容保留，正式 Plan 不变 |
| Invalid or excessive change | 不扩大修复权限 | 说明仍需要的决定或修改范围 | 不发布非法完整正文 |
| Failure or cancellation | 不继续未完成写入 | 保留真实结果及诊断 | 不称回滚、不编造已保存报告 |
| Same-run continuation | 只续做本次自身检查与获准修正 | 核对原 Plan／CASE、范围、实际答案和保存结果；保存成功后只补未完成的读回、全文比对与复查 | 不重问已答，不重复成功保存或公共经验记录，不接管主审 Plan／任务／日志／报告 |
| Missing evidence or changed content | 缺必要证据用 NEEDS_CONTEXT，未获授权等待或只报告 | 内容不符则展示差异并按原授权复查；不可读或非法完成结果报错，未确认写入不盲重放 | 成功以实际回执和复查为准；尚待审查的可读坏格式仍可报告 |
| New review | 用户明确重新发起时重读实际来源 | 按本次范围重新检查 | 不用旧结论证明当前记录通过 |
| Completion | 交付发现、修正与剩余问题；说明实际影响的旧工程结论 | 公共完成状态及实际经验处理；受影响时按手动链给建议 | 不写主审记录或改工程清单，不自动重跑，不授予实现或 Ship 准入 |

## Intake and Review

使用主审实际交接或用户明确指定的准确正式 Plan。按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 用当前项目和正式 Plan 的 `plan_key` 定位 `plan_id`，由 `readPlanCase` 读取该项目和 Plan 对应的完整 CASE。交接或用户给出的 CASE 引用、报告已有的链接都须与返回的 `path` 一致。报告尚无链接也照常读取已有记录。不按当前用户或复审时间另选 CASE，也不从 Plan 快照取用例正文。缺少明确来源时先补齐，不把需求覆盖检查降成无来源的格式检查。

读取完整正式 Plan、实际完整 CASE，以及同一 Plan 的适用任务、两类失败模式、设计文字和批准图片。按 [Upstream Consumption](plan-case-review-doc.md#upstream-consumption) 用 `mockupPaths` 按原行顺序解析 `approvedMockups[].path`，逐行打开对应返回路径的 PNG。缺图时说明限制，按已确认文字继续检查；完整关联校验保留全部原键。即使主审尚未完成也可复审已有 CASE；不读取主审尚未发布的工作稿来替代正式要求，也不因旧报告曾通过就跳过当前内容。上游任务按 `run_id` 读取，或使用临时 Plan 聚合视图；不向单批次 reader 传 Plan 引用，不创建新的读取模式。

默认检查整份用例。用户只要求检查部分（包括只出报告的局部复审）时，仍先按正式 Plan 完整的 `approvedMockups` 核对图片关联，再明确局部范围并将语义审查限定在该范围及受影响关系；写权限保持不变，未检查部分不说通过。检查遗漏、擅自增加需求、前后矛盾、含糊预期、重复场景、独立性、抽象层级和视觉关联。

每项问题说明准确场景或原文、对应来源、影响和建议，不强凑数量，不另生成永久问题身份。可读的格式错误使用现有校验器核对，语义问题由实际来源支撑；程序检查通过后仍须检查语义。

## Edit Authority

允许在已有明确需求下补漏、纠正写反的预期、澄清表达、拆分混杂行为、删除已确认的重复或范围外内容、修正编号和标记。当前 Plan 已确认取消部分功能时，仅为这些功能存在的场景移除，仍服务有效行为的场景按新要求改写，保留其他有效内容和用户修改；对应旧视觉标记一并处理。已有授权覆盖这些修改时不重复询问；没有修正授权仍只报告，不把取消需求的决定当作任意改写 CASE 的权限。

范围变化先以当前正式 Plan 为准。正式要求明确且一致，而用例写错、遗漏或过时时，按本节授权修正同一用例；这不需要先改 Plan。已知差异来自主审尚未发布的业务决定，或 Plan 需求正文与批准图引用自身尚未同步时，按主审的 [Upstream Consumption](plan-case-review-doc.md#upstream-consumption) 交原生产者处理，不凭一份已保存用例猜定新需求，也不以旧正式内容擅自撤销尚待所属流程处理的决定。此时只报告实际问题，来源未统一前不保存依赖它的修正；不临时过滤图片列表让检查通过。

不允许借修用例选择新业务规则、权限或错误处理策略，不删除仍有效的义务，不修改正式 Plan 或其他生产者的产物。此类问题只报告，由主审或相应所属评审处理，不自动运行它们。

修改前按同一正式 Plan 重读当前完整 CASE，只整理本次要保存的完整正文，保留未涉及内容和用户修改，不维护整轮副本。保存前检查完整机器结构、正式快照的全部批准图关联和受影响语义；仅获局部授权时须保留其余正文。尚未合法或超出授权时不保存。

获准保存时，在状态根的 `tmp` 目录用 `mktemp` 创建 `case-input.XXXXXXXX`，随机占位符放在末尾。把完整正文写到返回的 `CASE_INPUT`，复用主审 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 的 `savePlanCase`。事务内按项目和 `plan_id` 读取旧记录、核对报告引用，正文相同时复用，变更时一并保存正文和索引。只复用保存步骤，不执行主审的产物生成、反证、双声、Plan／任务发布和收尾。正式 Plan 的需求、任务、引用和评审报告保持不变。复审方用 `readPlanCase` 按同一正式 Plan 读回 CASE，与本次成功回执中的 `body` 全文比对并完成复查，再报告修正。通过后只清理本次保存新建的临时 `CASE_INPUT`，保留正式 CASE、待核输入和失败诊断。

## Review Output

向用户说明实际检查范围、问题及其来源、确实保存的修正、仍未处理的事项和检查限制。没有修改时明确说 CASE 未改，没有运行应用测试时不写测试通过。

复审说明在当前会话中交付，主审日志和 Plan 内报告保持不变。下一次复审仍重新读取实际来源，不把上次的结论当作内容没有变化的证明。旧主审日志和 Plan 报告不因本次修正自动变成新复审结果。[Implement](implement-doc.md#consume-the-inputs) 读取同一实际 CASE 和完整 Plan 指导实施与验收；[工程评审](plan-eng-review-doc.md#test-plan-artifact) 全文读取并校验 CASE，再参考适用行为设计测试。若旧工程结论或 QA 清单与当前确认范围有实质差异，例如漏掉现行行为或仍要求已取消的行为，按 [Later material changes](plan-doc.md#recommended-manual-flow) 说明实际影响并给适用建议，不代改清单或自动重跑。

发生保存错误时报告准确失败步骤及实际已保存内容，保留诊断，不假称回滚。公共 Learning 和完成状态按各自规则处理，不掩盖未完成的工作。

## Same-run Continuation

继续原轮次先核对原准确 Plan、同归属 CASE、本次范围、真实修正授权、已完成检查及实际命令结果。只承接自身检查、决定、同路径保存和读回：检查未完成就接剩余检查；已写成功只差读回或复查就只补后者，与本次保存回执中的 `body` 全文比对，不再次覆盖已保存内容。已回答且仍适用的决定不重复问，已成功的公共经验记录不重复写。

缺当前步骤必需的身份、决定或证据时用既有 NEEDS_CONTEXT 说明缺项；没有修正许可仍只报告或按原提问规则等待。必要记录不可读或拟称已完成的结果非法时报真实错误；可读坏格式且尚待审查的 CASE 仍能进入错误审查。实际内容有变化时展示差异，按原授权和受影响关系复查，不用旧结论覆盖；未知写入不推断未保存并盲目重放。成功消费且按原规则清理的输入不重造。

用户明确重新发起复审时重新读取实际来源和本次范围，不继承旧通过结论。本 Skill 只续做自身检查和获准修正；主审的 Plan、任务、日志或报告续做仍由原流程负责。

## Verification

定向检查准确 Plan 关联的 CASE 引用、实际报告链接、正式 Plan 与已保存用例冲突的处理，以及 report-only 不修改正式业务产物、受管临时文件和公共经验记录遵守既有规则、获准修改不越权、实际用例被读取、上游任务来源准确、坏格式能够被报告、图片不可用如实说明、局部范围不冒充整份通过，以及写入失败和取消时的实际结果。取消部分功能时，获准修正同一 CASE 并保留有效内容；需求或图片引用未同步时只报告归属、不代改来源、不缩小完整校验的图片列表。获准修改保存到同一条 CASE 记录；同轮保存成功只补未完成的读回、全文比对与复查、已答不重问、证据缺失停止、当前内容变化按授权复查，新复审重新读取来源；不加整轮 CASE 副本或主审收尾步骤。

程序行为和模型语义分别验证；先查同类测试，付费单独批准。只在实现和真实验证完成后报告实现完成，不以合同存在、草稿文字或生成器输出冒充工具已经支持。
