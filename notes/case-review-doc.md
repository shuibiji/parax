# Case Review Contract

## Scope

`/case-review` 是已有 CASE 的可选复审，检查它是否准确表达对应 Plan 已确认的需求。默认只报告问题；用户明确授权后才修正 CASE，并重新检查。它不是首次生成入口，也不是 `/plan-case-review` 完成主审的必经步骤。

本 Skill 不改变需求，不修改正式 Plan、上游任务、批准图片、主审记录或 Plan 内评审报告，不执行应用测试，不自动调用其他 Skill。CASE 的产品／业务行为用例定义沿 [Case Scope](plan-case-review-doc.md#scope)；用例修正是实现和验收输入的修正，不等于应用或自动化测试已经实现，也不是执行通过证据。report-only 不修改 CASE、正式 Plan 及其他业务产物；既有机制所需的受管临时文件和公共经验记录仍按各自规则处理。

不增加 Case 专用报告文件、报告发布命令、JSON 输入协议、问题编号体系或统计格式。结果在当前会话中按已有公共完成规则说明，不另造可供下游判断准入的正式记录。

## Contract Relations

| Subject | Owner | Consumption |
|---|---|---|
| 正式 Plan 及快照 | [Formal Plan](plan-doc.md#formal-plan) | 使用准确路径和完整实际内容 |
| 上游任务、失败模式及图片的消费 | [Primary Inputs](plan-case-review-doc.md#upstream-consumption) | 复用同一读取方式，不另写选择算法 |
| CASE 正文及唯一产物要求 | [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) | 检查同一份 CASE，不生成第二份 |
| 行为检查对象 | [Behavior Review](plan-case-review-doc.md#behavior-review) | 共用结构、来源、覆盖、语义和视觉关联标准 |
| 完成状态与经验 | [Preamble](scripts/resolvers/gen-preamble.md)、[Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 使用既有规则，不另定成功状态 |

前言、[适用决定](scripts/resolvers/gen-prior-decisions.md)、[经验](scripts/resolvers/gen-prior-learnings.md)和用户提问沿用现有公共内容。参考 Design Review 的先核对实际产物、报告与修正分离、获准后最小修改及复查顺序；本 Skill 的对象是用例，不把浏览器审查或设计评分搬进来。只复用行为判断标准，不重复主审的反证搜索和独立模型复核，不消费规划任务发布、主审日志或 Plan 报告的写入步骤。

## Flow

```text
Entry → existing preparation → exact Plan and existing CASE
  ├─ Missing input → explain and stop; do not generate a replacement
  ├─ Unconfirmed ownership or unreadable required source → stop or ask for the exact input
  └─ Read complete sources (existing managed temporary files permitted) → existing structure and behavior checks
       ├─ Readable malformed CASE → audit the actual errors, not an absent file
       ├─ Confirmed scope change → review outdated scenarios and markers; unresolved Plan/mockup source conflict → report the owning review, no dependent save
       ├─ Image unavailable → use confirmed Plan constraints and state the visual limitation
       └─ Actual review scope → findings
            ├─ No finding → explain the actual checks and limits
            ├─ Requirement change → report for the owning review; do not change Plan
            ├─ Report only, no permission or declined fix → leave formal business artifacts unchanged
            └─ Authorized source-consistent fix → candidate → validate and recheck
                 ├─ Still invalid or beyond permission → do not publish; explain remaining work
                 └─ Shared CASE save step → read back and recheck
       → explain actual findings, saved fixes, open issues and affected earlier Engineering → existing shared learning and completion rules
Publication failure or cancellation → stop subsequent writes, preserve actual results and diagnostics
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Missing Plan or CASE | 不自动生成 | 说明缺少的准确输入 | 不转成主审或创建空 CASE |
| Unconfirmed ownership or I/O failure | 不换另一份文件凑数 | 等待准确输入或报告错误 | 不根据相似标题、mtime 或当前分支猜来源 |
| Malformed readable CASE | 错误内容也是评审对象 | 使用原文和现有校验器的真实结果 | 不把格式错当作没有文件 |
| Confirmed scope change | 已取消行为对应的旧用例是审查对象，不因文件仍在而成为现行需求 | 默认报告；获准后更新受影响场景和标记。Plan 或批准图尚未同步时交原生产者，不代写 | 同一 CASE 保留仍有效内容，完整关联校验使用当前 Plan 的全部图片目标，不过滤路径或伪造覆盖 |
| Missing image | 保留已确认语义并说明限制 | 不猜图像，不声称视觉通过 | 不因没有像素证据而编造要求 |
| Full or selected scope | 默认整份，用户指定局部则如实标明 | 检查指定范围及受影响关系 | 局部通过不等于完整通过 |
| No finding | 不编造问题 | 说明实际检查范围 | 不伪造修正或应用测试结果 |
| Requirement change | 不替用户决定新需求 | 列出冲突、影响和所属评审 | Plan、任务和图片不变 |
| Report only or declined fix | 不修改 CASE、正式 Plan 及其他业务产物 | 交付发现和建议；临时文件与公共经验记录按已有规则处理 | 不进入 CASE 保存流程，不扩大其他产物的写入权限 |
| Authorized fix | 只改符合已确认来源的内容 | 候选检查、共用 CASE 保存步骤、读回复查 | 未涉及内容保留，正式 Plan 不变 |
| Invalid or excessive candidate | 不扩大修复权限 | 说明仍需要的决定或修改范围 | 不发布非法完整正文 |
| Failure or cancellation | 不继续未完成写入 | 保留真实结果及诊断 | 不称回滚、不编造已保存报告 |
| Completion | 交付发现、修正与剩余问题；说明实际影响的旧工程结论 | 公共完成状态及实际经验处理；受影响时按手动链给建议 | 不写主审记录或改工程清单，不自动重跑，不授予实现或 Ship 准入 |

## Intake and Review

使用主审实际交接或用户明确指定的 Plan 与 CASE 路径，核对它们的准确关联。按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 的准确 Plan 对应位置读取独立文件，并核对已有报告链接；不从 Plan 快照取用例正文，不搜索最新 CASE，也不能仅凭主审曾经成功就不读实际内容。缺少明确来源时先补齐，不把需求覆盖检查降成无来源的格式检查。

读取完整 Plan、完整 CASE，以及同一 Plan 的适用任务、两类失败模式、设计文字和批准图片。上游任务使用准确文件读取或临时 Plan 聚合视图，不给单任务文件 reader 传 Plan 路径，不创建新的读取模式。

默认检查整份用例。用户只要求检查部分时，明确范围并检查受影响的关系；未检查部分不说通过。检查遗漏、擅自增加需求、前后矛盾、含糊预期、重复场景、独立性、抽象层级和视觉关联。

每项问题说明准确场景或原文、对应来源、影响和建议，不强凑数量，不另生成永久问题身份。可读的格式错误使用现有校验器核对，语义问题由实际来源支撑；程序检查通过不等于语义检查完成。

## Edit Authority

允许在已有明确需求下补漏、纠正写反的预期、澄清表达、拆分混杂行为、删除已确认的重复或范围外内容、修正编号和标记。当前 Plan 已确认取消部分功能时，仅为这些功能存在的场景移除，仍服务有效行为的场景按新要求改写，保留其他有效内容和用户修改；对应旧视觉标记一并处理。已有授权覆盖这些修改时不重复询问；没有修正授权仍只报告，不把取消需求的决定当作任意改写 CASE 的权限。

范围变化先以当前正式 Plan 为准；需求正文或批准图引用尚未同步时，按主审的 [Upstream Consumption](plan-case-review-doc.md#upstream-consumption) 交原生产者处理，不临时过滤图片路径让候选通过。可读但过时的场景和视觉标记仍可报告；来源未统一前不保存依赖它的修正。

不允许借修用例选择新业务规则、权限或错误处理策略，不删除仍有效的义务，不修改正式 Plan 或其他生产者的产物。此类问题只报告，由主审或相应所属评审处理，不自动运行它们。

修改前读取当前完整 CASE，形成受管候选，保留未涉及内容和用户修改。候选必须通过完整机器结构检查及受影响的语义复查；局部授权不能变成整份重写权。尚未合法或超出授权时不发布。

保存复用主审合同的同一 CASE 校验、锁、原子写入和读回步骤，不新增另一个发布入口，不改变固定位置或产物关联。正式 Plan 的需求、任务、引用和评审报告保持不变。真正保存并读回复查后，才说问题已修正；草稿改了、保存失败或没有复查证据，都不算修好。

## Review Output

向用户说明实际检查范围、问题及其来源、确实保存的修正、仍未处理的事项和检查限制。没有修改时明确说 CASE 未改，没有运行应用测试时不写测试通过。

这份说明不是新的正式产物，不规定另一个 case-review 文件、机器字段、问题编号或统计状态，不复制完整 BDD，不修改主审日志或 Plan 内报告。下一次复审仍重新读取实际来源，不把上次的结论当作内容没有变化的证明。旧主审日志和 Plan 报告不因本次修正自动变成新复审结果；后续实际读取保存后的 CASE。若修正揭示旧工程清单未覆盖的已确认行为，按 [Later material changes](plan-doc.md#recommended-manual-flow) 说明影响并给适用建议，不改写工程清单或自动重跑。

发生保存错误时报告准确失败步骤及实际已保存内容，保留诊断，不假称回滚。公共 Learning 和完成状态按各自规则处理，不掩盖未完成的工作。

## Verification

定向检查 report-only 不修改正式业务产物、受管临时文件和公共经验记录遵守既有规则、获准修改不越权、实际用例被读取、上游任务来源准确、坏格式能够被报告、图片不可用如实说明、局部范围不冒充整份通过，以及写入失败和取消时的实际结果。取消部分功能时，获准修正同一 CASE 并保留有效内容；需求或图片引用未同步时只报告归属、不代改来源、不缩小完整校验的图片列表。

程序行为和模型语义分别验证；先查同类测试，付费单独批准。只在实现和真实验证完成后报告实现完成，不以合同存在、草稿文字或生成器输出冒充工具已经支持。
