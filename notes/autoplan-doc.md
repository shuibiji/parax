# Autoplan Contract

## Scope and Rules

Autoplan 对一份已有正式 Plan 执行完整规划评审，再由用户确认最终结果。本入口编排 Plan Review、适用的 Plan Design Review、Plan Case Review 和 Plan Eng Review；不是另一个 Plan 生产者，不实现应用，不运行可选 Case Review、Design HTML、实际页面 Review、QA 或 Ship。

本入口使用现有 TS 保证严格读写，保留已定业务并引用 ParaX 自有动态构建。Case 主审维护采用 BDD 表达的产品／业务行为用例，按自己的合同作为独立行为评审接入四阶段编排。

公共能力沿用现有接口并引用自己的独立合同；本合同只规定它们在 Autoplan 中的输入、调用位置和消费责任。公共能力不能表达本合同要求时，先确认必要的既有能力修订，不用模板里的相反说明掩盖冲突。

## Contract Relations

| Producer or owner | Autoplan use | Handoff and boundary |
|---|---|---|
| [Plan](plan-doc.md#formal-plan) | 选择一个准确正式路径，取得完整快照和修订 | 同一 Plan 从入口贯穿到最终交付；不创建替代 Plan |
| [Plan Review](plan-review-doc.md) | 完整需求、范围、方案及十一项检查 | 已接受修改进入工作稿；七列 Failure Modes 不改成工程表 |
| [Plan Design Review](plan-deisgn-review-doc.md) | 核对受影响的原图片引用；有 UI 时执行完整设计流程和七项检查 | 引用与设计语义进入同一工作稿；无 UI 只做必要的原引用更新，不产生设计任务或主审结果 |
| [Plan Case Review](plan-case-review-doc.md) | 每轮包含完整 BDD 主审 | 同一 Plan 的已保存并读回复查的独立 CASE、需求变化、任务和真实主审结果；不要求先有工程结果 |
| [Plan Eng Review](plan-eng-review-doc.md) | 最后评审最新工作稿及本轮准确实际 CASE | 五列工程失败模式、工程任务及独立 Test Plan Artifact |
| [Case Review](case-review-doc.md) | 不自动调用 | 它是用户另选的复审，不是 Autoplan 完成的前置 |
| Consultation / Shotgun | 仅使用 Plan 和 PDR 已实际采用的产物 | 不因引用设计合同而嵌套运行两个独立 Skill |
| 后续 Implement、Review、QA、Ship | 交准确已发布产物和真实限制 | 不设计或执行它们的内部流程；规划完成不是实现完成或发布准入 |

手动逐个评审仍遵守 [Recommended Manual Flow](plan-doc.md#recommended-manual-flow)，其中 Case 可由用户选择。用户选择 Autoplan 表示选择本合同的四阶段编排，不能沿用手动链的可选 Case 推荐而漏掉本阶段。`skip_eng_review` 不把显式调用的完整 Autoplan 变成省略工程的流程，也不修改该配置。

## Flow and Branches

```text
Same-run return → Same-run Continuation → parent resumes the first unfinished step
New review → Entry → required Plan Selection → exact formal Plan
  NO_PLAN (no candidate / default candidate does not match the goal) → Benefits From → user accepts Plan → take exact returned path
                            user declines / no returned Plan → stop
  selection error / selected Plan unreadable, malformed or wrong ownership → stop with actual error
  valid → one PLAN_TEMP → restore capture/read → set restore metadata → strict snapshot
        → current context / scope / applicable full Skill and Section documents
        → shared outside-voice availability
        → Plan Review: investigation / premises
              clarification needed → existing Plan shaping / optional Independent Review / Spec Review
                   usable Spec Review completed → owning clarification step records actual statistics
                   parent decisions → adopt permitted changes in the same draft; otherwise retain existing content
                   unavailable opinion → state limitation; update/readback failure → stop
              return → explicit scope mode or SELECTIVE_EXPANSION → mode-specific outputs → shared phase outside voices → full checks / decisions / tasks
        → phase handoff: verify current outputs and retained task input, show actual result before the next phase
        → PDR checks existing mockups against confirmed scope; necessary reference changes stay in the shared draft
              unresolved scope/reference conflict → owning decision handling; no inconsistent CASE publication
        → UI scope: yes → PDR scope / Focus → per-group choice and final group per screen, or text-only/unavailable
                     → direction change stays a proposal → inline outside review → seven passes / post-pass → adopted PNG, direction and Notes per screen / tasks
                    no → retain shared draft / actual reference update; no visual review, design tasks or design completion record
        → phase handoff: verified design outputs or actual no-UI/reference-only result
        → Plan Case Review: latest Plan + applicable sources + exact existing CASE → prepare the actual case artifact
             existing CASE → read fully, handle readable malformed content in preparation; missing file and no link → draft; broken link/read error → stop dependent steps
             unchanged and still applicable → use checked file; new/authorized changes → same-path save / readback / recheck
             counter-evidence → independent review of the actual CASE → full Section / Anti Shortcut / Learning
             full structure / coverage / semantic checks and outside findings → authorized changes → same-path save / readback / recheck
             unreadable / wrong reference → stop; no defined behavior / no lawful reviewed current CASE → stop dependent engineering and publication
        → phase handoff: verified actual CASE, review result and retained Case task input
        → Plan Eng Review: latest Plan + current CASE → scope challenge (retain scope unless user accepts reduction) → shared outside voices → four sections
             Tests → coverage analysis / accepted requirements → four-section Test Plan Artifact (write --source eng-review)
             later change → revisit affected analysis and checklist
        → phase handoff: verified engineering outputs, final checklist and retained task input
        → check applicable outputs (no failure modes / no new code paths: corresponding table absent) → missing review output → at most two completion attempts
             required input or write/read unavailable → stop dependent steps; other review gaps after two attempts → disclose at gate
        → current applicable phases and retained task inputs
             no-UI skip → exclude design history from this aggregation; retain files, no design completion record
             required phase incomplete → stop; do not treat it as skipped or use an old result
             completed phases, including real zero-task results → retain each phase's task input
        → preview applicable phase inputs in the working Plan → check the merged implementationTasks against the final decisions
        → present final state → ask for explicit decision at Final Approval Gate
             A or explicitly accepted B → reread the actual CASE and checklist against the accepted working Plan
                     → publish and read each applicable phase's task JSONL → merge the published tasks and compare with the approved preview
                     → publish and read the Plan; keep the saved CASE in place
                     → approved TODO: add if permitted; otherwise retain pending input → parent writes real phase records; Case via=autoplan
                     → one report render: current Engineering items / cross-model line; other phase counts from the ledger
                     → Dashboard / shared Plan report publish/read → learning / self-check / handoff / exit → permitted pending TODO add with original input
             Override / accepted challenge / Revise → substantive: affected phase(s), Engineering last → verify and aggregate → gate (max three revision cycles)
                                                   or wording/format only: check affected content and structure → gate
             Interrogate → explain evidence → same gate
             rejected challenge → keep user's direction → same gate
             Reject → leave the formal Plan, phase task JSONL and final review records unchanged; retain the saved CASE and other completed outputs
Phase handoff missing an output → complete the original phase; unavailable required input stops dependent phases
Image choice → parent decision rules for each group and final group per screen; proposed direction changes wait for explicit acceptance
At any stage: privacy / external-action permissions follow their owning public rules
A durable decision forms → loaded phase Capture Decisions rule → return to the current step
Outside voice unavailable → recorded degradation, continue primary analysis; never invent consensus
Business artifact read/write failure → stop subsequent dependent writes, retain actual successes and diagnostics
Decision / learning / metrics failure → follow the owning public continuation or stop rule; do not erase successful business publication
Same-run continuation → same identity / parent / original paths / inputs / decisions / counters / command outcomes
  ├─ Evidence missing → NEEDS_CONTEXT; unreadable required artifact or invalid claimed result → actual error and stop
  ├─ Current contents changed → existing earliest-affected-phase review, Engineering last
  ├─ Invocation active → wait for original terminal result; unconfirmed write → owning rule, no blind replay
  ├─ Writer succeeded / reader pending → only readback and comparison, including original restore metadata
  ├─ Phase incomplete → continue its unfinished checks; completed Case → verify actual CASE and continue Engineering
  ├─ Task preview unfinished → use the retained phase inputs and working Plan; do not publish
  ├─ Final approval missing → wait at original gate; revised → affected rechecks; rejected → end this review
  └─ Approved content unchanged → resume unfinished phase task publication, readback or merge, then Plan publication, records, report, completion or post-exit TODO
Explicit new review → new formal-Plan intake; do not reuse old completion claims
Continuation never rebuilds an existing shared draft/restore point, resets limits or repeats successful records
```

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| No Plan | 使用 required 选择结果 | 仅 NO_PLAN（无候选或自动候选目标不符）进入 Benefits From | 实际返回的准确 Plan 严格读回后继续，不重新扫描替换 |
| Bad required input | 保留错误与指定目标 | 枚举失败、候选全不可读或选定路径读取失败，报告原错 | 列候选时按公共规则保留其余可读项；不另挑文件代替读坏的指定 Plan |
| Restore | 首次修改前保存原 Plan | 首次用既有 capture 和 set-restore-point；同轮已成功则沿原路径补未完元数据或读回 | 原正文、项目、分支、路径及回读吻合；不重建备份、不自动恢复 |
| Requirement clarification | 同一工作稿内完成已有规划业务及复核，决定仍归父流程 | 经 Plan Review 调用既有 Requirement Clarification；适用 Independent Review、Spec Review、候选采用及严格回读 | 不另发 Plan，不增加中途业务确认；拒绝、加载失败、未采用及复核不可用沿公共出口，写入失败停止；不替代阶段外审 |
| Clarification statistics | 由重梳步骤记录本次实际复核结果 | 沿 Requirement Clarification 的统计步骤，不等待候选采用或正式发布 | 无有效结果不写；父流程不重复写，失败处理归公共合同；不混入阶段 voice 或批量主审字段 |
| UI scope | 有 UI 执行完整 PDR，无 UI 不做视觉和七项评审 | 根据最新 Plan 和仓库证据使用 PDR 判据，必要的原批准图引用更新仍由 PDR 写入共享稿 | 需求改变后重新核对；只更新引用不计作设计阶段完成，无设计任务或主审记录 |
| Phase handoff | 每个适用阶段完成后、下一阶段开始前核对本轮产物 | 检查最新共享稿、该阶段实际外部产物及保留任务输入，展示完成范围、未决、复核来源与下一阶段；缺项回原阶段补齐 | 不把摘要代替产物，不在缺少必需输入时启动依赖阶段；无 UI 如实说明未运行，不提前做独立发布或收尾 |
| Mechanical | 明确答案自动决定 | 默认推荐项，六原则处理无推荐和并列情况 | 仍做完整分析并逐条记录 |
| Taste | 不改既定方向的偏好自动选并展示；涉及改向的只推荐 | 说明推荐理由、其他可行选择及影响；改向等最终关口明确接受 | 按公共分类处理改向建议，最终接受前保留原方向 |
| User challenge or disputed premise | 原方向保持不变 | 排队到最终关口，不在阶段中另设前提确认关口 | 明确用户原话、理由、未知背景和判断错误的代价 |
| Public permission | 不由自动决定替代授权 | 隐私和实际外部动作按公共合同 | 沉默、旧批准和工具缺失均不等于同意 |
| Image choice and approval | 逐组选择后，依父级决定规则确定同屏最终采用组 | 沿 PDR 原批准回执取准确 PNG、方向与 Notes，每屏只交最终采用的一行 | 改既定方向的图仅作建议；接受后回 PDR，未接受不进采用列表、CASE 或工程输入 |
| Outside voices | 同一基础材料，固定上下文差异 | 复用各自公共协议；设计经原 Design Runtime 入口消费父级预检及前序需求发现；适用调用只做一次 | 真实终态、降级和来源；缺一方无双路共识 |
| No UI or no image | 不伪造视觉证据 | 无 UI 只保留实际需要的 PDR 原引用写回；有 UI 的 text-only/unavailable 沿 PDR 出口 | Case 使用同步后的完整图片目标和确认文字；不猜像素，不从旧图恢复取消功能 |
| Existing CASE | 准确路径读取全文并检查当前适用性 | 未变且适用则复用已检查的实际文件；需修正时按原决定保存并读回复查 | 两条路径都做反证、独立复核和完整主审；不重写未变正文或用旧结论代替本轮检查 |
| Missing CASE | 准确文件与原报告引用均无时从确认行为起草 | 准备阶段完整检查、同路径保存并读回复查后再反证与独立复核 | 没有明确行为不造空文件；有引用却缺文件按断链报错 |
| Bad CASE | 区分内容问题和 I/O/归属问题 | 可读格式错误先处理准备阶段的保存阻塞，再进入完整主审；错引用或不可读停止 | 不把错误文件当不存在 |
| Case completion | 必须完成主审，不用可选复审或文件存在代替 | 先产物准备及反证、独立复核，再完整主审结构、来源、覆盖、语义及视觉关联；交准确实际 CASE，无本轮合法且完成应做检查的文件就停依赖工程和发布 | 不用旧文件顶替；用例产出不证明测试已实现、覆盖或执行通过 |
| Engineering changes behavior | 不让旧 CASE 充当修改后的行为约定 | 受影响内容交回 Case；涉及范围或设计时从更早阶段处理；工程再次最后执行 | Plan、CASE 和最后清单描述同一最终要求 |
| Test Plan Artifact | Tests 段生成，后续变化更新受影响部分 | 工程合同既定 write/read | 非 UI、无测试框架也不省略；最后交准确成功路径 |
| Zero tasks | 零工作也是实际阶段结果 | 保留零任务输入用于预览，最终批准后照常发布该阶段文件 | 不为场景、图片、日志或报告本身制造实施任务 |
| Task aggregation | 同一阶段适用性同时决定运行与本轮任务入选 | 按本轮适用阶段的保留输入预览；最终批准后才逐阶段发布、读回，再按相同阶段汇总 | 不另加聚合器或聚合后删改，不把历史入选当作本轮批准 |
| Skipped phase history | 本轮无 UI 就不把旧设计任务纳入本轮汇总 | 现有聚合选取使用编排已确定的阶段适用性；历史文件保留 | 跳过不写设计完成记录，不伪造零任务，不影响独立来源读取 |
| Required phase incomplete | 必跑阶段未完成不能当作跳过 | 缺少本轮阶段输入或发布失败时停止聚合，说明未完成项 | 不从旧历史补成已完成，也不静默缩小必跑阶段 |
| Incomplete outputs | 按阶段适用性核对，合法缺席不补做 | 可补的缺项最多两次，仍缺如实列明；必需输入未取得只停依赖步骤 | 需求无失败模式、工程无新代码路径时接受对应表已移除；不把缺少必需产物批准成成功 |
| Approve | 只接受最终展示并核对的版本 | 重读实际 CASE 与最终共享稿核对，再按 Publication 依次发布阶段任务及正式 Plan；Case 主审按公共记账规则传入 Autoplan 来源；不再次复制 CASE | 如实记录未决事项；结构校验失败就停止发布 |
| Override or revision | 改了实质内容就重做受影响检查 | 按 Revisions 表；实质改动重评时工程最后，仅格式或说明核对直接变化 | 不只改摘要或沿用旧 CASE/清单，最多三个修订循环 |
| Interrogate | 只解释，不代替批准 | 给准确证据后重新展示关口 | 不写最终主审记录 |
| Reject | 正式 Plan、阶段任务 JSONL 和最终主审记录保持不变 | 保留已经保存的 CASE 和其他真实产物，说明已改内容和未完成项；临时输入按原规则处理 | 保留已保存的 CASE；用户只说“继续”时，仍须取得明确批准再发布 |
| Durable decision | 内联阶段的即时规则贯穿本轮 | 真正形成长期决定时按 Capture Decisions 处理，随后回到当前步骤 | 暂定自动选择不写成长期决定；不等 Plan 或报告发布，不重复已保存决定 |
| Public record failure | 不扩大公共失败规则 | 决定、Learning、工具统计分别按所属合同继续或停止 | 不把辅助记录失败说成业务产物被回滚 |
| Partial publication | 保留实际成功结果，不承诺整体回滚 | 停止后续依赖写入并说明准确停点 | 不重放已确认成功的写入，不宣称完整交接 |
| Same-run continuation | 原父级确认同一项目、分支、Plan 和调用关系 | 用原路径、决定、输入、计数、命令结果和实际文件定位首个未完成步骤 | 不重建共享稿或恢复点，不重置三轮修订和缺项补做次数，不转独立 Case 收尾 |
| Writer succeeded or invocation active | 只补原读回，或等待原调用终态 | Plan、CASE、恢复点、任务和报告各沿原路径；外审用原实际调用 | 不重放成功写入或外审，未确认写入只沿所属工具规则处理 |
| Missing evidence or changed content | 缺必要证据用 NEEDS_CONTEXT；不可读或非法完成结果报错 | 明示缺项；内容不符时按原决定和最早受影响阶段复查，工程最后 | 不凭文件存在认定完成，不重造成功清理的输入，不用旧批准发布新内容 |
| Phase or aggregation unfinished | 只补该阶段或聚合的剩余步骤 | 已完成 Case 重读实际文件后继续工程；任务用原保留输入、准确阶段路径和原 TS 聚合 | 不重跑全部阶段补输入，不用历史结果顶替，不重复已完成阶段发布 |
| Gate or records unfinished | 未答等原关口；修订回受影响步骤；明确拒绝则本轮结束 | 批准后仅补未完发布、日志、同次报告；根 TODO 原先禁写时保留输入，实际退出后按原决定 add | 不重放成功写入、不重问已准事项；待写 TODO 不挡独立收尾和退出 |
| New review | 用户明确重新发起才新建一轮 | 从正式 Plan 新入口，重读同归属实际 CASE | 不沿用旧轮通过结论，CASE 身份不随临时稿或重跑时间改变 |
| Completion | 交真实产物与限制 | 报告以本轮最后工程阶段为当前评审，只传工程逐项未决及适用对照，其他阶段未决沿账本汇总；同次报告、经验和准确路径交付 | 不重复汇总未决，不自动运行下游，不把 Autoplan 记录当 Ship 准入 |

各阶段内部的业务分支和公共工具失败分支由引用合同完整定义；这里的阶段节点包含这些适用分支，不另复制一套规则。

### Branch Paths

```text
No Plan → 使用 required 选择结果 → 仅 NO_PLAN（无候选或自动候选目标不符）进入 Benefits From → 检查：实际返回的准确 Plan 严格读回后继续，不重新扫描替换
Bad required input → 保留错误与指定目标 → 枚举失败、候选全不可读或选定路径读取失败，报告原错 → 检查：列候选时按公共规则保留其余可读项；不另挑文件代替读坏的指定 Plan
Restore → 首次修改前保存原 Plan → 首次用既有 capture 和 set-restore-point；同轮已成功则沿原路径补未完元数据或读回 → 检查：原正文、项目、分支、路径及回读吻合；不重建备份、不自动恢复
Requirement clarification → 同一工作稿内完成已有规划业务及复核，决定仍归父流程 → 经 Plan Review 调用既有 Requirement Clarification；适用 Independent Review、Spec Review、候选采用及严格回读 → 检查：不另发 Plan，不增加中途业务确认；拒绝、加载失败、未采用及复核不可用沿公共出口，写入失败停止；不替代阶段外审
Clarification statistics → 由重梳步骤记录本次实际复核结果 → 沿 Requirement Clarification 的统计步骤，不等待候选采用或正式发布 → 检查：无有效结果不写；父流程不重复写，失败处理归公共合同；不混入阶段 voice 或批量主审字段
UI scope → 有 UI 执行完整 PDR，无 UI 不做视觉和七项评审 → 根据最新 Plan 和仓库证据使用 PDR 判据，必要的原批准图引用更新仍由 PDR 写入共享稿 → 检查：需求改变后重新核对；只更新引用不计作设计阶段完成，无设计任务或主审记录
Phase handoff → 每个适用阶段完成后、下一阶段开始前核对本轮产物 → 检查最新共享稿、该阶段实际外部产物及保留任务输入，展示完成范围、未决、复核来源与下一阶段；缺项回原阶段补齐 → 检查：不把摘要代替产物，不在缺少必需输入时启动依赖阶段；无 UI 如实说明未运行，不提前做独立发布或收尾
Mechanical → 明确答案自动决定 → 默认推荐项，六原则处理无推荐和并列情况 → 检查：仍做完整分析并逐条记录
Taste → 不改既定方向的偏好自动选并展示；涉及改向的只推荐 → 说明推荐理由、其他可行选择及影响；改向等最终关口明确接受 → 检查：按公共分类处理改向建议，最终接受前保留原方向
User challenge or disputed premise → 原方向保持不变 → 排队到最终关口，不在阶段中另设前提确认关口 → 检查：明确用户原话、理由、未知背景和判断错误的代价
Public permission → 不由自动决定替代授权 → 隐私和实际外部动作按公共合同 → 检查：沉默、旧批准和工具缺失均不等于同意
Image choice and approval → 逐组选择后，依父级决定规则确定同屏最终采用组 → 沿 PDR 原批准回执取准确 PNG、方向与 Notes，每屏只交最终采用的一行 → 检查：改既定方向的图仅作建议；接受后回 PDR，未接受不进采用列表、CASE 或工程输入
Outside voices → 同一基础材料，固定上下文差异 → 复用各自公共协议；设计经原 Design Runtime 入口消费父级预检及前序需求发现；适用调用只做一次 → 检查：真实终态、降级和来源；缺一方无双路共识
No UI or no image → 不伪造视觉证据 → 无 UI 只保留实际需要的 PDR 原引用写回；有 UI 的 text-only/unavailable 沿 PDR 出口 → 检查：Case 使用同步后的完整图片目标和确认文字；不猜像素，不从旧图恢复取消功能
Existing CASE → 准确路径读取全文并检查当前适用性 → 未变且适用则复用已检查的实际文件；需修正时按原决定保存并读回复查 → 检查：两条路径都做反证、独立复核和完整主审；不重写未变正文或用旧结论代替本轮检查
Missing CASE → 准确文件与原报告引用均无时从确认行为起草 → 准备阶段完整检查、同路径保存并读回复查后再反证与独立复核 → 检查：没有明确行为不造空文件；有引用却缺文件按断链报错
Bad CASE → 区分内容问题和 I/O/归属问题 → 可读格式错误先处理准备阶段的保存阻塞，再进入完整主审；错引用或不可读停止 → 检查：不把错误文件当不存在
Case completion → 必须完成主审，不用可选复审或文件存在代替 → 先产物准备及反证、独立复核，再完整主审结构、来源、覆盖、语义及视觉关联；交准确实际 CASE，无本轮合法且完成应做检查的文件就停依赖工程和发布 → 检查：不用旧文件顶替；用例产出不证明测试已实现、覆盖或执行通过
Engineering changes behavior → 不让旧 CASE 充当修改后的行为约定 → 受影响内容交回 Case；涉及范围或设计时从更早阶段处理；工程再次最后执行 → 检查：Plan、CASE 和最后清单描述同一最终要求
Test Plan Artifact → Tests 段生成，后续变化更新受影响部分 → 工程合同既定 write/read → 检查：非 UI、无测试框架也不省略；最后交准确成功路径
Zero tasks → 零工作也是实际阶段结果 → 保留零任务输入用于预览，最终批准后照常发布该阶段文件 → 检查：不为场景、图片、日志或报告本身制造实施任务
Task aggregation → 同一阶段适用性同时决定运行与本轮任务入选 → 按本轮适用阶段的保留输入预览；最终批准后才逐阶段发布、读回，再按相同阶段汇总 → 检查：不另加聚合器或聚合后删改，不把历史入选当作本轮批准
Skipped phase history → 本轮无 UI 就不把旧设计任务纳入本轮汇总 → 现有聚合选取使用编排已确定的阶段适用性；历史文件保留 → 检查：跳过不写设计完成记录，不伪造零任务，不影响独立来源读取
Required phase incomplete → 必跑阶段未完成不能当作跳过 → 缺少本轮阶段输入或发布失败时停止聚合，说明未完成项 → 检查：不从旧历史补成已完成，也不静默缩小必跑阶段
Incomplete outputs → 按阶段适用性核对，合法缺席不补做 → 可补的缺项最多两次，仍缺如实列明；必需输入未取得只停依赖步骤 → 检查：需求无失败模式、工程无新代码路径时接受对应表已移除；不把缺少必需产物批准成成功
Approve → 只接受最终展示并核对的版本 → 重读实际 CASE 与最终共享稿核对，再按 Publication 依次发布阶段任务及正式 Plan；Case 主审按公共记账规则传入 Autoplan 来源；不再次复制 CASE → 检查：如实记录未决事项；结构校验失败就停止发布
Override or revision → 改了实质内容就重做受影响检查 → 按 Revisions 表；实质改动重评时工程最后，仅格式或说明核对直接变化 → 检查：不只改摘要或沿用旧 CASE/清单，最多三个修订循环
Interrogate → 只解释，不代替批准 → 给准确证据后重新展示关口 → 检查：不写最终主审记录
Reject → 正式 Plan、阶段任务 JSONL 和最终主审记录保持不变 → 保留已经保存的 CASE 和其他真实产物，说明已改内容和未完成项；临时输入按原规则处理 → 检查：保留已保存的 CASE；用户只说“继续”时，仍须取得明确批准再发布
Durable decision → 内联阶段的即时规则贯穿本轮 → 真正形成长期决定时按 Capture Decisions 处理，随后回到当前步骤 → 检查：暂定自动选择不写成长期决定；不等 Plan 或报告发布，不重复已保存决定
Public record failure → 不扩大公共失败规则 → 决定、Learning、工具统计分别按所属合同继续或停止 → 检查：不把辅助记录失败说成业务产物被回滚
Partial publication → 保留实际成功结果，不承诺整体回滚 → 停止后续依赖写入并说明准确停点 → 检查：不重放已确认成功的写入，不宣称完整交接
Same-run continuation → 原父级确认同一项目、分支、Plan 和调用关系 → 用原路径、决定、输入、计数、命令结果和实际文件定位首个未完成步骤 → 检查：不重建共享稿或恢复点，不重置三轮修订和缺项补做次数，不转独立 Case 收尾
Writer succeeded or invocation active → 只补原读回，或等待原调用终态 → Plan、CASE、恢复点、任务和报告各沿原路径；外审用原实际调用 → 检查：不重放成功写入或外审，未确认写入只沿所属工具规则处理
Missing evidence or changed content → 缺必要证据用 NEEDS_CONTEXT；不可读或非法完成结果报错 → 明示缺项；内容不符时按原决定和最早受影响阶段复查，工程最后 → 检查：不凭文件存在认定完成，不重造成功清理的输入，不用旧批准发布新内容
Phase or aggregation unfinished → 只补该阶段或聚合的剩余步骤 → 已完成 Case 重读实际文件后继续工程；任务用原保留输入、准确阶段路径和原 TS 聚合 → 检查：不重跑全部阶段补输入，不用历史结果顶替，不重复已完成阶段发布
Gate or records unfinished → 未答等原关口；修订回受影响步骤；明确拒绝则本轮结束 → 批准后仅补未完发布、日志、同次报告；根 TODO 原先禁写时保留输入，实际退出后按原决定 add → 检查：不重放成功写入、不重问已准事项；待写 TODO 不挡独立收尾和退出
New review → 用户明确重新发起才新建一轮 → 从正式 Plan 新入口，重读同归属实际 CASE → 检查：不沿用旧轮通过结论，CASE 身份不随临时稿或重跑时间改变
Completion → 交真实产物与限制 → 报告以本轮最后工程阶段为当前评审，只传工程逐项未决及适用对照，其他阶段未决沿账本汇总；同次报告、经验和准确路径交付 → 检查：不重复汇总未决，不自动运行下游，不把 Autoplan 记录当 Ship 准入
```

## Entry and Restore

前言使用本项目 tier 2。随后使用已有 Base Branch Detect、Prior Decisions、required Plan Selection；沿 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#flow) 使用指定或已交接路径；要求列出或更换时沿公共选取分支，只有返回 `NO_PLAN` 才进入 Benefits From。新一轮取得准确 `PLAN_FILE` 后创建本轮唯一完整 `PLAN_TEMP`，严格读取其快照；身份和最终发布目标始终是 `PLAN_FILE`，评审语义始终来自最新 `PLAN_TEMP`，不拿正式文件中的旧正文覆盖工作稿。 同轮返回先执行 Same-run Continuation，不重复入口或重新准备已有共享稿。

在首次内容修改之前使用 `parax-plan-restore.ts capture "$PLAN_FILE"`。恢复点位于 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch>-autoplan-restore-<YYYYMMDD>-<HHMMSS>.md`，保留命令实际返回的准确路径。固定结构为 `/autoplan Restore Point`、Captured/Branch/Commit、Re-run Instructions、Original Plan State；由现有 writer 分配名字、保留完整原文、原子保存并严格回读。使用 `parax-plan.ts set-restore-point` 把准确路径放入工作稿已有元数据位置。 同轮 capture 已成功时保留原恢复点，只补尚未完成的元数据写入或严格读回，不以当前中途内容重建原 Plan 备份。

恢复点是原 Plan 的人工恢复依据，不包含 CASE、图片、任务或账本的完整备份，不声称可以回滚整条流程。恢复指令按用户明确决定执行。

读取项目说明、已有 TODO、最近提交、基线差异、当前准确 Plan 的相关评审历史及适用经验；代码取证使用当前仓库源码，相关调用者和直接依赖的证据供各内联阶段复用并按需补齐。历史是背景，不代替本轮分析。读取相关产物按各自 reader，不重新混选其他 Plan，不把工程清单识别成 Plan。

完整读取适用 Skill 的生成文档及其 Section；Claude 读取索引指向的完整分段，其他宿主执行同一模板内联内容。主审在当前会话串行完成，不把四个主审并行分派给代理。外部独立复核按自身公共协议执行，与主审串行顺序分开。

每个适用阶段结束后、下一阶段开始前，核对该阶段按内联职责应当写入的最新共享稿内容、实际外部产物和保留任务输入，展示实际完成范围、未决、外部复核来源或降级，以及下一阶段。需要读回的产物沿所属 reader 核对，不用摘要、文件存在或历史结果代替。缺项先回原阶段补齐；无法补齐时沿既有缺项与依赖失败规则处理，不启动缺少必需输入的后续阶段。无 UI 时说明设计未运行及实际引用处理结果，不写设计完成结论。阶段交接不提前执行归父流程的正式 Plan 发布、阶段任务发布、TODO、主审日志、报告或退出。

## Decisions and Audit

六原则保留：完整解决；在本次修改的文件及直接引用这些文件的调用方范围内处理小规模连带工作；务实；复用而非重复；明确而非巧妙；推进而非无止境讨论。范围扩展同时满足影响范围内、低于一天 CC 工作量、少于五个文件且不新增基础设施，才属于通常可自动推荐的扩展；用户已明确排除的范围不能据此加回。两种扩展模式都默认跳过重复提案（`SKIPPED`）；其他有价值但不在本次影响范围内的建议默认延期（`DEFERRED`）。需求阶段以完整性和影响范围为先，设计以明确和完整为先，工程以明确和务实为先；Case 使用同一六原则，不另造一组规则。

默认使用当前问题的推荐项；没有推荐或并列时用六原则。原则与推荐项冲突时，若建议不改变用户既定方向，则记录为 Taste 并在最终关口说明；若建议改变既定方向，则按下段的公共规则分类。不静默改用其他规则。Mechanical 也必须留下决定与理由，不等于不分析或不记录。

明确错误或有争议的前提、改变用户已定方向的建议均留到最终关口，不自动写成已接受要求。改向建议沿用 [Autoplan Voice Rules](scripts/resolvers/gen-autoplan-voice-rules.md#purpose) 的分类结果，在用户明确接受前保留原方向。安全或可行性问题明确说明其性质，用户仍看到实际证据及未决影响。

每个决定增量记入工作稿的 `reviewerConcerns` 语义正文，使用三级 `### Decision Audit Trail` 和七列 `# / Phase / Decision / Classification / Principle / Rationale / Rejected`。通过现有 `update-base` 写回完整该字段，保留已有有效 Reviewer Concerns；不新增二级 Plan 节点或独立 Autoplan 报告。记录是本轮业务语义，不冒充长期决定日志。正式 Plan 的标题、节点位置、允许字段和原子读写仍由 Plan writer 保证；内容正确性靠实际评审，不由结构检查冒充。

隐私和实际外部动作继续遵守所属公共合同。图片选择和批准属于本轮设计业务决定，使用 [Autoplan Voice Rules](scripts/resolvers/gen-autoplan-voice-rules.md) 区分沿用方向的自动选择与改向建议，按 [Plan Design Review](#plan-design-review) 交最终关口展示；PDR 仍通过 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的原接口保存和读回实际批准结果，不增加中途图片确认。首次适用反证搜索的隐私选择在本轮复用，拒绝不伪造搜索。

## Inline Review Boundary

| Loaded step | Autoplan execution |
|---|---|
| Preamble、base branch、Plan selection、Benefits From | 由入口执行一次；阶段不重复选择目标或启动 Plan |
| standalone Plan prepare/publish，以及无 UI 的独立 PDR 发布或清理 | 阶段共用 `PLAN_TEMP`；只在最终接受后发布业务 Plan。无 UI 时必要的原引用修订保留在共享稿，不删除该稿、不单独发布，也不生成设计任务或完成记录 |
| 业务调查、检查、图表、失败模式、反证和 Required Outputs | 完整执行；不把整个 Step 0 或某个编号一概跳掉 |
| Plan Review 内按需重梳需求 | 经既有 Requirement Clarification 完整执行 Plan 的梳理、适用 Independent Review 和 Spec Review；仍用同一工作稿。业务提问和候选确认按本流程决定规则，公共授权不被替代；不执行 Plan 独立发布、交接或下一 Skill 启动；实际复核统计由公共重梳步骤处理，父流程不重复写 |
| 中间业务问题与段末反馈 | 自动决定或排队最终关口；记录依据，不跳过分析 |
| 外部复核 | 需求在前提、备选和范围判断后、十一项检查前；工程在 Scope Challenge 后、四节检查前，使用 Autoplan 公共双路规则，跳过 standalone 末尾的 Outside Voice。Case 在实际用例准备及反证后、完整行为主审前复核；PDR 在视觉步骤结束后、七项检查前，经 Design Runtime 的 Autoplan 分支消费父级已有预检和前序需求发现，替代独立 PDR 的并行外审；每处只执行一次。按需重梳中的 Plan 独立复核和 Spec Review 有各自职责，沿其公共规则执行，不替代本阶段外审，不套用跳过 standalone Outside Voice 的规则省掉它们 |
| 任务 emit 和 Case 的任务来源视图 | 各阶段只产生本阶段任务并保留准确语义输入；Case 读取本轮需求和适用设计输入，历史来源聚合不能代替本轮阶段。下一阶段覆盖 Plan 任务节点不丢掉前一阶段输入 |
| Case 的产物保存、读回及同轮续做 | Case 阶段沿用已核对且未变的实际 CASE，新建或获准修正时走同一保存步骤，工程读取本轮交付的实际文件；父级持有续做停点，不新建独立业务稿或让 Case 独立收尾 |
| standalone 任务 publish、TODO 写入、主审日志、Dashboard、Plan report、交接与退出 | 由本合同统一编排，不在每个阶段重复收尾；工具自身真实调用记录不冒充最终主审通过 |
| 学习与长期决定 | 入口消费已有内容；内联阶段已载入的 Capture Decisions 即时规则贯穿本轮，真正形成长期决定时按公共规则处理；暂定自动选择只留本轮审计。适用经验在收尾处理 |

## Review Phases

### Plan Review

按需求评审合同完成系统调查、前提挑战、复用、理想状态、备选方案、范围及十一项检查。需要重梳时，经 [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) 复用 Plan 的完整梳理、适用独立复核及 Spec Review，返回同一 `PLAN_TEMP` 再继续范围和主体评审。自动决定不能擅自改变用户原方向；未决挑战留到最终关口，实际外部授权仍遵守公共规则。候选确认不提前发布、不增加业务关口；只按公共权限更新真实需求、独立复核证据和 Spec Review 顾虑，合并并保留 Decision Audit Trail。用户已明确范围模式时沿用，否则用 `SELECTIVE_EXPANSION`；按 [Scope Review](plan-review-doc.md#phase-3-scope-review) 的模式深度和 UI 分支做检查，仅两种扩展模式在提案决定后产出 Plan Direction。按[本轮决定规则](#decisions-and-audit)逐项处理扩展提案，只把本轮采用的内容列入范围；`DEFERRED` 留给父级收尾按原授权处理 TODO，`SKIPPED` 不写 TODO。Plan Direction 仍由其已有生产者负责，不变成工程或 Case 的必需输入，也不因生成了方向文档就表示最终 Plan 已批准。

需求的系统调查、前提、备选和范围判断完成后，在十一项检查之前执行 Autoplan 既有盲审与带上下文复核；输入使用此时的最新工作稿，带上下文一侧只取得此时实际已有的调查和判断，不能虚构尚未进行的检查结论。随后将真实外部问题带入相应检查，不在 standalone Outside Voice 的收尾位置再跑一遍。确认的业务修改写入同一工作稿，按[需求失败模式](plan-review-doc.md#failure-modes)更新七列表，确无失败模式时接受原 writer 移除该节。保留每段实际检查、自动决定、未决和本阶段任务，输出阶段交接说明。

### Plan Design Review

依据最新 Plan 和仓库证据使用 PDR 的 UI 判据，并按 [PDR UI Scope](plan-deisgn-review-doc.md#pdr-05) 核对已有批准图是否仍属于当前确认范围。必要的原引用修改由 PDR 沿已有完整列表 writer 写入同一工作稿并严格回读；没有 UI 也不把过时引用直接交给 Case。无 UI 时不加载视觉 Section、不生成图片、Board、设计任务或设计主审记录，保留共享稿及实际引用修改，不执行独立 PDR 的发布或清理。仅引用更新不算设计阶段运行，`DESIGN_REVIEW_TASKS_INPUT=none`，最终 `designReview=null`。有 UI 时完整执行系统审计、Focus、适用视觉流程、独立意见、七项检查、post-pass 和 Required Outputs。

各组选择及每屏最终采用决定完成，或视觉步骤按文本出口结束后，设计外审由 PDR 的 `DESIGN_OUTSIDE_VOICES` 接入 [Design Runtime](scripts/resolvers/gen-design-runtime.md) 的 Autoplan 分支，提供最新完整工作稿、准确正式 Plan 身份、父级保留的预检结果和需求阶段实际发现。消费返回的真实意见、七项检查对照表及来源，把问题带入后续检查，并在阶段交接和最终关口说明实际限制。

真实图片、批准接口和不可用出口沿 Design Runtime；按 [PDR Board and Approval](plan-deisgn-review-doc.md#pdr-09) 逐组核对原批准回执；单组直接采用符合当前方向的批准图，同屏多组各自选完后按父级 Taste 确定最终采用组，不重开 Board、不另行出图或询问。仅 Board 渲染或发布失败时，沿 Design Runtime 用本轮有效图继续选择。选图或选组涉及改变用户既定方向时，仅在最终关口提出建议，未获接受前保留当前采用内容；接受后按修订流程回 PDR。仍适用目标变化时按 PDR 的 regenerate / keep Notes 分支处理；已确认取消的目标按 PDR 原引用移除规则写回，不删除原图片、撤销批准或新增状态。[Approved Mockups](plan-deisgn-review-doc.md#pdr-15) 在七项检查及 post-pass 后按 screen 合入最终采用组的准确批准 PNG、方向与 Notes，每屏最多一行，保留未受影响且仍有效的页面；不能因旧目录或旧阶段结果仍在而加回取消项。Case 使用最新工作稿中的完整列表核验关联，工程按当前要求消费适用设计文字和引用。

### Plan Case Review

本阶段位于设计之后、工程之前。消费最新严格 Plan 工作稿、当前已确认需求、适用设计和已有来源，并实际读取本轮保留的需求及适用设计任务语义输入；没有工程记录或五列工程表是正常情况，不为运行 Case 先跑工程，不从 QA 清单反推 BDD。前序任务按 Case 的 [Upstream Consumption](plan-case-review-doc.md#upstream-consumption) 读取；尚未发布阶段文件时不从旧正式 Plan 和历史任务聚合假定取得本轮结果。

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 从准确正式 Plan 文件名取得唯一用例名，使用同一用户、分支、日期和时间，直接存于项目状态目录；不以本轮编排时间另起文件。仅文件与引用均无才起草；有引用却找不到文件、引用错指或读取失败时保留原错，只停依赖步骤。已有正文先完整读取，未变且仍适用时沿用已检查的实际文件，不为留痕重写；主模板按已确认要求准备实际用例；首次合法正文和每次获准修正都沿同一完整保存检查、同路径写入、实际读回及复查步骤执行。结构及视觉关联使用现有校验，图片来自最新共享稿的完整列表。准备就绪后反证和独立复核，再进入完整 Section，先反捷径和经验，再完成完整行为覆盖、语义与外部发现检查；不存在贯穿整轮的第二份 CASE。

需求修改按允许字段先进入 `PLAN_TEMP` 并严格读回，再保存受影响 CASE。中间决定沿 Mechanical／Taste／User Challenge，尚未接受的挑战不能进入已采用的行为，不另加 CASE 保存确认关口。工程读取本轮主审交付的准确实际 CASE 及完整正文，不重新发现旧文件。没有明确行为、归属错误或没有本轮合法且完成应做复核的 CASE 时，说明未完成并停止依赖它的工程和发布；不造占位场景，不拿文件存在或旧主审结果冒充本轮完成。需要上游更新时由父级回到同一共享稿的所属阶段，不另开独立流程发布正式 Plan 后续旧稿。

独立复核复用 `PLAN_CASE_ADVERSARIAL_REVIEW` 和其公共协议，在本阶段完整主审前使用同一最新 Plan 与实际 CASE 基础材料；准备后已有的观察、真实决定和待核问题只进入规定的上下文一侧，不喂给盲审，不伪造尚未形成的 Case 主审结论。预检结果按公共规则在本轮复用，不额外再启动一套 Autoplan Case 双声。用例任务仅来自真实实施发现，不按每个场景制造任务；保存独立阶段语义输入供统一聚合。

### Plan Eng Review

工程始终最后执行，重新取得最新严格工作稿并消费本轮主审已核对并交付的准确实际 CASE。依[工程 Scope Challenge](plan-eng-review-doc.md#4-scope-challenge) 完成复杂度检查，保留用户已定范围；本阶段提出的缩减只在父级关口由用户决定，接受并完成相应重评才记 `SCOPE_REDUCED`，保留范围记 `FULL_REVIEW`。再执行 Autoplan 既有盲审与带上下文复核，然后依次执行 Architecture、Code Quality、Tests、Performance。外部结果进入对应检查，不能用前序阶段总结或外部回答代替实际代码与测试取证。CASE 是产品／业务行为用例，定义实现与验收目标；测试实现、实际覆盖和执行结果仍需各自的真实证据。

Tests 段按 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) 在覆盖分析和测试要求处理后调用 `parax-test-plan.ts write --source eng-review`，消费 writer 已严格读回的四节清单，从返回快照的 `path` 取得 `TEST_PLAN_FILE`；最后成功的路径供 QA／QA-only 用 `read` 读取。后面的 Performance、外部意见或已接受变更影响检查范围时，回到受影响部分并更新清单；最终交最后一次成功的结果。工程失败模式使用自己的五列表，无新代码路径时由原 writer 移除该节，不覆盖需求七列表。

外部复核在上述位置沿 Autoplan 公共盲审与上下文协议执行，跳过 standalone 四节检查之后的单份 Outside Voice，不能两套都跑。工程提出的实际行为变化若影响 CASE，不能直接宣布 BDD 仍覆盖；按 Revisions 处理。阶段总结保留真实未决、发现、critical gaps、mode 和任务。用户接受有未决的规划结果不等于工程 clean，更不等于获得实现或发布准入。四阶段的任务保留输入用于最终合并，不另作为独立工程评审的历史任务来源。

## Tasks and Pre-Gate Verification

四种阶段沿既有 emit 输入，保留各自准确路径；PDR 未运行时保留既有 `DESIGN_REVIEW_TASKS_INPUT=none`。Case 是本轮阶段，不把它的任务放进工程输入，不让当前 Plan 任务节点冒充四阶段合计。

最终关口前，`TASKS_SECTION_AGGREGATE` 将本轮适用阶段的名称和保留的任务输入交给 `aggregate-staged`，只更新 Plan 工作稿，用于预览。命令返回 `tasks` 或 `empty`；向用户展示的任务取自合并后的严格快照 `implementationTasks`，没有这份快照时用 `read-revision` 读取。此时正式 Plan、阶段任务 JSONL 和最终评审记录均保持原状。

编排的阶段适用性同时用于运行阶段和选取本轮汇总任务。Autoplan 把已经确定的本轮适用阶段交给现有聚合选取；不让聚合器重新猜 UI 范围，也不以历史文件存在推断本轮需要该阶段。本轮无 UI 时，设计阶段不运行，其历史任务不进入本轮汇总，历史文件保持不变。这个限制属于本轮 Autoplan 调用，不改变独立 Case 按既有规则读取历史任务的用途。阶段适用性只在当前调用中使用。

在适用阶段内继续使用准确 Plan、最近提交、各阶段最新结果、优先级、去重和排序规则；阶段顺序为需求、设计、Case、工程，不添加任务文件种类或第二套聚合算法。真实运行后零任务也要纳入预览，最终批准并发布后才取代该阶段旧结果；跳过的阶段不写零任务或完成记录。必跑阶段未完成或缺少本轮输入时停止预览，不用旧结果补齐。

本轮各阶段输入必须反映最终决定，汇总后仍核对最新 Plan 和阶段结果。其他语义不一致按准确来源报告并回到所属业务及既有重评流程处理；不在聚合之后由模型手删任务，不删除历史，也不把结构合法等同于业务已经一致。

从严格快照和实际外部文件核对：需求完整检查与七列失败模式；适用 PDR 的七项检查、设计与图片真实状态；完整合法 CASE 和复核限制；工程四节、架构图、覆盖图、五列失败模式及真实清单；各阶段任务、逐条决定和跨阶段矛盾。需求无失败模式或工程无新代码路径时，接受对应 writer 移除该节点的结果，不列缺项。零发现须说明检查了什么，N/A 须给原因，语义未完成不写通过。可补齐的评审输出最多补做两次；仍有缺项就在关口列明。必需输入缺失或写读失败时，按所属接口停止依赖步骤并保留诊断。结构错误、错误归属或保存失败不能被用户批准改写成成功。

## Final Approval and Revisions

最终展示 Plan 摘要、全部 User Challenges、Taste 与影响、自动决定及审计位置、各阶段结果和复核来源、至少两个阶段的外审独立指出的共同问题及来源（转述前序意见不重复计入）、当前实际保存的完整 CASE 及已保存产物的影响、工程清单、汇总任务、延期 TODO 和实际未决。展示后按前言的 [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md#flow) 提问，等待用户明确决定；未答停在同一关口，不推定批准。零挑战或零偏好时不造条目；一至七项平铺，八项以上按阶段分组并提醒歧义较多。

| Choice | Handling | Execution | Verification |
|---|---|---|---|
| Approve | 接受最终展示内容 | 进入 Publication | 状态仍由真实阶段结果决定，不强行全部 clean |
| Approve with overrides | 用户指出具体改动 | 按下表核对或重评受影响内容，重新展示 | 不是直接发布修改前已审版本 |
| Challenge responses | 对每项挑战明确接受或拒绝 | 拒绝保留原方向；接受改变内容后按下表重评 | 处理挑战本身不是最终批准，重新展示并等待明确批准 |
| Interrogate | 回答具体问题 | 给原始依据、理由和影响，再展示 | 不产生最终记录 |
| Revise | 修改 Plan 本身 | 实质修改从最早受影响阶段处理，工程最后；仅格式或措辞按下表直接核对 | 最多三个修订循环，不无限自动重跑 |
| Reject | 结束本轮评审 | 正式 Plan、阶段任务 JSONL 和最终评审记录均保持不变 | 保留已保存的 CASE、图片、工程清单和恢复点，说明哪些内容已保存、哪些未发布 |

| Accepted change | Review again | Required synchronization |
|---|---|---|
| 目标、前提、范围或验收行为 | Plan Review，PDR 核对受影响原引用并按 UI 适用性评审，Case，Engineering | 包括取消 UI 或部分功能；同一工作稿的当前范围、有效图片列表、同一 CASE、任务和最新工程清单一致；无 UI 引用更新不产生设计完成记录 |
| 交互、设计约束或批准图 | PDR，受影响 Case，Engineering | 准确图和 Notes、视觉关联、行为及清单 |
| BDD 的目标行为或边界 | Case，Engineering；涉及上游范围则先回所属阶段 | 同一 CASE、当前 Plan 要求及清单 |
| 工程架构、测试范围或失败恢复 | Engineering；改变行为则先回 Case 或更早阶段 | 工程五列表、测试要求及最新清单 |
| 仅格式、解释或不改变语义的措辞 | 核对直接受影响内容和结构 | 不声称重新做了全阶段，不为无影响文字变化重跑所有模型 |

重评后重新核对受影响结果、任务与最后清单，再展示最终关口。拒绝挑战时不因模型一致而改用户方向。达到三个修订循环后说明实际未完成内容并停止追加自动重评，由用户决定另起评审或结束；不因此强行通过。

## Publication and Handoff

只有用户选择 A，或在选择 B 后明确接受重新展示的最终版本，且拟发布内容合法，才执行：

1. 重读实际 CASE 和工程清单，对照用户接受的工作稿与任务预览核对内容。CASE 沿用 Case 阶段保存的文件，不另行复制。
2. 按需求、适用的设计、Case、工程的顺序，用各阶段保留的输入更新工作稿任务节点，逐阶段调用 `publish` 发布正式任务 JSONL，按回执路径 `read` 核对归属、任务数量和顺序。用同一组适用阶段调用 `aggregate-staged` 重新汇总，读回工作稿；`implementationTasks` 与用户批准的预览一致后，再发布并严格读回正式 Plan。各产物分别保存。需求重梳的复核统计由原步骤处理，这里不重复写。
3. 业务 Plan 成功发布后清理已消费的临时任务输入。汇集各阶段获准延期的 TODO，Skip 不写。当前宿主允许写仓库根目录 `TODOS.md` 时按[公共 add](scripts/resolvers/gen-todos-policy.md#flow)逐条保存，按实际回执报告。若[实际 Plan Mode 禁写非 Plan 项目文件](scripts/resolvers/preamble/gen-plan-mode.md#flow)，保留原决定、语义输入及已有回执，标明尚未写入，继续独立的评审记录、看板、报告、自查与退出；实际退出且可写后只补原 add，不重问、不重写。add 真失败按公共规则处理，只停依赖该结果的事项。
4. 保留现有 `parax-review-log.ts write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"` 批量入口，提交需求、适用设计、工程及需求/工程双路结果。已有 `planReview`、`planReviewVoice`、`designReview`、`engineeringReview`、`engineeringReviewVoice` 五个对象保持各自职责；无 UI 时 designReview 为 null。需求结果的 mode、范围计数、实际发现及状态按需求评审合同表达完整，不以编排来源为由丢掉已定义字段；工程使用既定 mode、critical_gaps、issues_found 和 unresolved；设计按公共合同的 Autoplan 字段，不制造 standalone 分数。保留既有批内校验、准确 Plan 绑定、原子写入和严格回读，不退回模型手写 JSONL。Case 主审按[公共记账规则](scripts/resolvers/gen-parax-review-log.md)另经标准输入交给通用 `write`，传入 `via:"autoplan"`，不扩成第六个嵌套 Case 输入对象。两个保存步骤分别报告真实结果，不伪称它们属于同一原子事务。
5. 需求和工程的既有 `autoplan-voices` 行由上一步同一批量入口写入，不重复单写；Case 外部结果使用其既定 `outside-voice` 归属和有效性规则。没有有效结果不制造共识或 Case 外部记录。设计工具自身的真实调用记录不替代设计主审结果；统一报告不把编排双声混成 standalone Outside Voice。
6. 全部应写主审结果成功后，使用本轮最后完成的工程阶段作为报告的当前评审，调用已有 TS 接口 `parax-review-log.ts render-report "$PLAN_FILE" --review plan-eng-review --cross-model "$CROSS_MODEL"`。只把本轮工程阶段实际未决逐项作为 `--unresolved "<item>"` 参数传给这次调用；需求、设计和 Case 的未决由已有账本汇总，不把全阶段未决重复塞进工程输入。`CROSS_MODEL` 按公共报告规则提供该工程阶段实际可见的一行对照，不满足条件时传空值。保留完整 REVIEW_OUTPUT，原样展示 dashboard，再把同次返回的 reportPath 通过既有 Plan report 修订链写入同一 Plan 并严格回读。报告仍覆盖同一 Plan 的各阶段真实结果和准确 CASE 链接，不在 Autoplan 下展开通用 Ship 准入块，不由模型另算报告，也不等下一次独立评审补报告。这是已发布业务 Plan 的报告更新，不声称整轮只能发生一次文件写入。
7. 按公共规则完成适用经验和各阶段已有的收尾摘要；长期决定仍按已载入的即时规则处理，收尾不重复写入已经保存的决定。执行阶段 Section self-check，交付准确 Plan、CASE、阶段任务和工程清单路径、恢复点位置、实际未决与限制。推荐后续实施，不再把 Case 当作必跑的下一独立阶段，也不自动运行 Implement、Review、QA 或 Ship。

合法但存在未决的结果只能按实际情况完成并说明顾虑；没有完成的业务、无效文件或失败的写入不能伪造完成。业务产物、阶段任务、主审账本或报告保存失败时停止后续依赖写入，说明哪些已经成功、哪些未完成，保留诊断；恢复时先核实实际成功结果，只处理所属工具允许继续的未完成步骤。决定日志、Learning 和工具内部统计的失败按各自公共合同执行；其中明确允许报告后继续的分支不扩大成业务产物回滚或否定已发布 Plan。

### Batch Review Input

`write-autoplan` 的批量根仍按既有次序包含 `planReview`、`planReviewVoice`、`designReview`、`engineeringReview`、`engineeringReviewVoice`。`planReview` 直接采用需求评审已经定义的七个语义字段及次序：`unresolved`、`critical_gaps`、`issues_found`、`mode`、`scope_proposed`、`scope_accepted`、`scope_deferred`；计数和范围模式来自本轮实际阶段结果。它不另收模型手填的 status，写入器按需求评审规则计算 clean / issues_open，写成同一完整需求主审记录，再附既有 via=autoplan。via 只表示编排来源，不另立缺少范围字段或沿用不同状态的主审格式。

另外四个对象继续使用已有 Autoplan 字段和校验；designReview 仅在无 UI 时为 null。两个 voice 对象仍由当前公共协议提供真实来源、状态和共识计数；它们不是 standalone outsideVoice 对象，不能套入该对象来替换双路记录。准确 Plan、时间、提交绑定仍由现有 writer 负责；批内原子保存、严格回读和同一输入重试规则不变。Case 的主审和适用外部记录仍使用独立的既有通用 write，不加入此批量输入。

## Same-run Continuation

继续原轮次先确认同一项目、分支、准确正式 Plan 和父级调用关系，用原路径、用户答案、阶段输入、实际命令结果、严格快照及原计数定位首个未完成步骤。沿 [Case Same-run Continuation](plan-case-review-doc.md#same-run-continuation) 的证据与成功不重放规则，不创建第二份共享稿、恢复点、状态文件或父子恢复接口。原恢复点仍只保存原 Plan，不备份或回滚 CASE、图片、任务或账本。

| Stopping point | Handling and execution | Verification |
|---|---|---|
| Entry or restore partly complete | 沿已取得的准确 Plan 和共享稿继续；capture 成功后只补未完元数据写入或读回 | 不重选目标、不重建已有稿或原恢复点 |
| Case or Engineering partly complete | 回原阶段未完检查；Case 已完成则核对实际文件后继续工程 | 文件存在不等于阶段完成；已完成检查和外审不重做，实际变化按最早受影响阶段重评且工程最后 |
| Phase tasks or aggregation partly complete | 关口前用原输入补完预览；批准后按原输入和回执补未完成的发布、读回或汇总 | 已发布的任务只补读回；核对汇总结果与批准的预览一致，不用历史文件替代本轮输入 |
| Final gate unanswered, revised or rejected | 未答复就等原关口；修订就按变更类型接续直接核对或最早受影响阶段；明确 Reject 结束本轮 | 不把“继续”当批准，不重开已拒绝的关口，不清零补做及修订次数 |
| Approved, business Plan publication unfinished | 核对实际内容仍与批准版本一致，只补未完发布或正式读回 | 不用旧批准覆盖后来修改／拒绝；已发布后不复活旧稿 |
| Main or outside records partly saved | 分别核对 write-autoplan 批量结果、Case 通用 write 和各有效外声结果，只做未完保存 | 不把分开保存当作一个可整体重放事务，不重复成功日志 |
| Report or completion unfinished | 沿原完整 REVIEW_OUTPUT、报告输入及报告稿补未完写读，再完成经验、交接、自查和退出 | 看板与报告同次来源，成功清理输入不重造，成功经验不再追加；根 TODO 仍待写时不挡退出，实际可写后只补原 add 并保留回执 |

外部调用尚在运行时等原终态，不因中断重新派发。缺当前步骤所需的父级输入、决定、路径、计数或成功证据时，按已有 `NEEDS_CONTEXT` 列清缺项；不可读文件或非法完成结果报实际错误并停止依赖。未知写入不推定没写入，只沿所属工具已有重试规则处理。当前内容与保留决定不符时展示差异，按原授权和受影响复查处理，不用旧结论覆盖实际文件；按原规则已经成功消费并清理的输入不要求重造。

用户明确重新发起时才重新从正式 Plan 建立一轮并核对实际 CASE，不沿用旧轮完成结论。继续原轮次不重复已答问题、不重跑已完成阶段，不转成独立 Case 替父级收尾。停止时说明已变文件、正式 Plan 状态、最后成功步骤与未完成项，保留真实成功结果；公共辅助记录允许报告后继续的例外不变。

## Artifact Ownership

状态根为 `${PARAX_STATE_ROOT:-$HOME/.parax}`，项目目录为其 `projects/<slug>/`。文件名由所属 TS 接口产生，不由模型猜测。

| Artifact | Location / identity | Producer and consumer |
|---|---|---|
| 正式 Plan | `{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`，仍是选中的同一文件 | Plan 定义容器；四阶段用各自节点 writer；后续 strict reader |
| Plan 工作稿 | 状态根 `tmp/` 下 prepare-revision 返回的准确路径 | 四阶段共同更新；最终 Plan publisher 消费 |
| 恢复点 | 项目目录 `<branch>-autoplan-restore-<YYYYMMDD>-<HHMMSS>.md` | 现有 restore writer；Plan 元数据和用户人工恢复 |
| CASE | 项目目录 `<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md`，各部分沿准确正式 Plan 文件名 | Case 主审保存；Case 阶段同路径保存读回；工程读本轮准确实际文件，最终 Implement 按正式归属消费 |
| 工程清单 | 项目目录 `<user>-<branch>-eng-review-test-plan-<datetime>.md` | 工程 Tests 的 eng-review writer 严格读回四节；Autoplan 交最后成功路径给 QA／QA-only |
| 阶段任务 | 项目目录 `tasks-<phase>-<YYYYMMDD>-<HHMMSS>.jsonl` | 当前四阶段输入；现有 publisher、reader、aggregator |
| 决定审计 | 当前 Plan 的 Reviewer Concerns 语义正文 | 本轮逐条记录；最终关口和后续读 Plan，不是新日志文件 |
| 评审账本 | 项目目录 `<branch>-reviews.jsonl` | 现有 Review Log writer/read；记录身份和字段归所属合同 |
| 统一报告 | 同一 Plan 最后的 `## PARAX REVIEW REPORT` | 同一次 render-report 和 Plan report writer；含准确 CASE 普通链接 |
| 设计图片、方向文档、临时清单 | 各已有生产者返回的准确路径 | 不因文件已生成就视为最终 Plan 已批准，不建 Autoplan 副本 |
| DESIGN.md / TODOS.md | 项目根目录 | 系统只按实际需要读；待办按已确认 Add 及宿主实际权限写，待写与成功分开报告 |

## Shared Capability Wiring

| Existing capability | Input and timing | Actual consumption |
|---|---|---|
| [Preamble](scripts/resolvers/gen-preamble.md)、[Host Config](scripts/host-config.md)、[Host Documents](scripts/host-docs.md) | tier 2 / autoplan；入口及构建 | 保留本项目宿主、前言、路径和工具边界 |
| [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md)、[Prior Decisions](scripts/resolvers/gen-prior-decisions.md) | 入口一次 | 当前仓库基线及真实有效决定 |
| [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md)、[Benefits From](scripts/resolvers/gen-benefits-from.md) | required；明确 NO_PLAN 才提议前置 | 准确 PLAN_FILE 与完整快照，不增加 discovery 命令 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)、[TODO Policy](scripts/resolvers/gen-todos-policy.md) read | 入口上下文 | 真实约束与未完成待办，不用异常当空历史 |
| [Autoplan Voice Rules](scripts/resolvers/gen-autoplan-voice-rules.md) | 现有十二个 fragment；对应分类、顺序、预检、需求/工程复核、验证、汇总和审计 | 片段与四阶段编排及最终关口保持一致，不新增 case fragment |
| [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 最新完整基础材料；复用本轮 preflight | 保留盲审/上下文输入、固定次序、宿主降级和真实来源 |
| [Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md) | 通过 Plan Review 的原占位按需调用，不额外展开 | 既有 Plan 梳理及复核返回同一工作稿；本入口接管业务决定和最终发布；统计由重梳步骤负责，本入口不重复写 |
| [Case Independent Review](scripts/resolvers/gen-plan-case-adversarial-review.md) | 用例准备完成后的同一实际 CASE 和最新 Plan 完整正文，位于完整主审之前 | 复用既有 Case 复核，不借需求阶段名称运行 |
| [Design Runtime](scripts/resolvers/gen-design-runtime.md) | PDR 原调用位置；图片决定按父流程规则；外审按其 Autoplan 分支，提供父级预检和需求阶段实际发现 | 组内批准走原接口；每屏交最终采用图，改向建议待最终决定；外审真实结果、设计对照表和来源进入检查与汇总 |
| [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 各阶段 emit；展示最终关口前 aggregate | 四份适用输入与同一 Plan；零任务、严格发布/读取/聚合不变 |
| [Review Log](scripts/resolvers/gen-parax-review-log.md) | 最终批准及业务产物保存后 | 保留 write-autoplan 及批内严格读写；阶段结果按所属合同完整表达；Case 沿现有通用 write，不另加批量对象 |
| [Dashboard](scripts/resolvers/gen-review-dashboard.md)、[Plan Report](scripts/resolvers/gen-plan-file-review-report.md) | 最终记录后，同一准确 Plan | 以本轮最后工程阶段及其实际未决和适用对照调用 render-report；其他阶段未决沿账本汇总；直接消费同次 dashboard/reportPath 和既有修订 writer，不展开通用 Ship 准入块 |
| [Capture Decisions](scripts/resolvers/gen-capture-decisions.md) | 内联阶段已有即时规则；贯穿本轮 | 真正形成长期决定时消费实际保存结果，随后回到当前步骤；暂定自动选择不写成长期决定，不在收尾重复追加 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 收尾的实际经验 | 符合公共标准才写，不照抄自动决定审计 |
| [Sections](scripts/resolvers/gen-sections.md)、[Skill Build](scripts/gen-skill-docs.md) | 读取和生成阶段 | 同一模板源；完整执行适用 Skill 分段，不新建加载框架 |

### Public Integration Boundary

本入口复用已有工具的实际能力。正式 Plan、恢复点、阶段任务、批量日志、Case 校验及报告接口继续各自拥有格式与读写；Autoplan 只负责按正确顺序调用、传递准确输入并消费真实结果。

`AUTOPLAN_VOICE_RULES` 中的阶段顺序、验证项目、汇总和业务确认说明必须描述本合同的四阶段；仍使用现有 fragment 名。需求及工程外部复核放在各自前置调查之后、主体检查之前；Case 的独立复核在实际用例准备及反证之后、完整行为主审之前；设计在视觉步骤结束后、七项检查前通过原 `DESIGN_OUTSIDE_VOICES` 消费 Design Runtime 的 Autoplan 分支。真实意见交后续检查，不追加另一套复核。最终业务确认集中一次，公共工具自身的真实授权不被覆盖。宿主、预检、调用、等待和降级由对应公共合同定义，本入口只提供调用位置、准确材料并消费结果。Plan Review 的按需重梳仅经其已有专用生成器复用 Plan 业务及复核；Autoplan 保持父流程的决定和发布责任，不新增 fragment，也不重定义通用复核、统计或产物读写接口。

`TASKS_SECTION_AGGREGATE` 消费本轮适用阶段的保留输入，并把同一阶段适用性用于现有 TS 聚合选取；未运行且不适用的阶段不进入本轮汇总，必跑未完成则停止。Case 与其他阶段使用同一任务字段、发布、读取和聚合规则。Case 的阶段身份、独立 CASE 路径、校验保存、日志类型和统一报告行均由 Case 及其公共合同定义，Autoplan 不再定义一份。 Case 保存发生在本轮 Case 阶段，续做依据原输入和成功结果，不修改聚合接口或另加恢复参数。

统一报告使用既有 TS 的 render-report 和 Plan report 修订接口，当前评审取本轮实际最后完成的工程阶段，逐项未决只来自该阶段，其他阶段由账本汇总；不以 Autoplan 名义展开通用 Ship 准入散文。长期决定沿内联阶段的即时规则处理，不把暂定自动选择保存为用户长期决定。

## Placeholder and Command Wiring

| Placeholder or loaded capability | Timing and consumption |
|---|---|
| `PREAMBLE` / tier 2 | 入口一次，使用 autoplan 上下文 |
| `BASE_BRANCH_DETECT`、`PRIOR_DECISIONS` | 入口取得基线和有效决定 |
| `PLAN_SELECTION_POLICY:required`、`BENEFITS_FROM` | 选择准确正式 Plan；明确 NO_PLAN 才提议前置 |
| `PRIOR_LEARNINGS`、`TODOS_POLICY:read` | 入口读取实际经验和待办，供后续阶段消费 |
| `AUTOPLAN_VOICE_RULES:classification`、`user-challenge-trigger`、`important-gates` | 决定分类、原方向保护及最终业务关口 |
| `AUTOPLAN_VOICE_RULES:phase-order`、`outside-skip` | 串行阶段顺序及内联职责边界 |
| `AUTOPLAN_VOICE_RULES:setup` | 阶段复核前共享预检，本轮复用 |
| `AUTOPLAN_VOICE_RULES:plan-review` | 需求前置调查后、十一项检查前 |
| `AUTOPLAN_VOICE_RULES:eng-architecture-override`、`eng-review` | 工程前置调查后、四节检查前，消费本轮最新工作稿和实际材料 |
| `AUTOPLAN_VOICE_RULES:verification`、`final-summary`、`audit` | 关口前核对与汇总；最终记录使用实际复核结果 |
| `TASKS_SECTION_AGGREGATE` | 展示最终关口之前，消费本轮各适用阶段的保留任务输入 |
| `TODOS_POLICY:add`、`CAPTURE_LEARNINGS` | 最终接受后，有权限才写获准待办；暂禁写不挡经验和退出，退出后沿用原输入 |
| 内联阶段的 `CAPTURE_DECISIONS` | 沿各阶段已载入的即时规则处理真实长期决定，父流程不延后或重复记录 |
| PDR 的 `DESIGN_OUTSIDE_VOICES` | 视觉步骤结束后、七项检查前，沿公共 Autoplan 分支使用父级预检和前序需求发现，消费实际设计意见与来源 |
| Case 的 `PLAN_CASE_ADVERSARIAL_REVIEW` | 经 Case 既有能力消费，位于实际用例准备和反证后、完整主审前 |
| Plan Review 的 `PLAN_REVIEW_REQUIREMENT_CLARIFICATION` | 经需求阶段原占位间接消费，同一工作稿内重梳及复核；统计归重梳步骤 |
| 内联 Skill 的 Section | 按各阶段实际加载规则取得完整正文，由公共分段机制处理宿主差异 |

| Operation | Existing interface | Owner and consumer |
|---|---|---|
| Plan 选择与修订 | `read-published / prepare-revision / read-revision / update-base` 及节点 writer | Plan 容器和各节点生产者；四阶段消费最新工作稿 |
| 恢复点和元数据 | `parax-plan-restore.ts capture`、`set-restore-point` | 原 Plan 恢复点及工作稿中的准确引用 |
| 外部复核 | 既有配置、Codex 适配器和公共协议 | 各阶段提供准确材料，消费实际终态和来源 |
| 阶段任务和聚合 | `parax-phase-tasks.ts publish / read / aggregate-staged`、`replace-tasks` | 四阶段输入及最终汇总 |
| 工程清单 | `parax-test-plan.ts write --source eng-review`、`read <file.md>` | 工程 Tests 生产，Autoplan 交付最后准确路径 |
| BDD 主审及保存 | 既有 Case 校验、文件锁和原子保存 | Case 主模板准备并保存读回，外部意见后完成主审，获准修正同路径保存 |
| 评审记录 | `write-autoplan "$PLAN_FILE" "$AUTOPLAN_REVIEW_INPUT"`、通用 `write`（stdin）及 `read` | 五对象批量结果及独立 Case 记录 |
| 最终报告 | `render-report`，当前评审为本轮工程阶段；`replace-review-report` 及既有修订发布链 | 同次 REVIEW_OUTPUT 的 dashboard/reportPath，同一正式 Plan |
| TODO 延期 | 既有 `check / add` | 公共 TODO 接口及已确认 Add 的条目 |

## Verification

验证依据是本合同的真实业务路径，不把当前模板存在、占位名齐全或构建成功当成流程正确。按职责验证单阶段和必要的相邻交接，真实全流程的执行证据与局部检查分开记录。

| Scenario | Required evidence |
|---|---|
| 精确 Plan、无 Plan、坏 Plan、错归属 | 显式路径与列出选择、默认候选目标不符、真实 reader、前置提议及原文件未被替换 |
| 需求重梳 | 原步骤及适用两类复核完整执行；同一工作稿和正式身份；无额外业务关口；授权、拒绝、加载或复核不可用、候选采用及更新失败沿公共规则；证据、顾虑和决定审计不互相覆盖 |
| 重梳 Spec Review 统计 | 公共重梳步骤记录实际有效结果，不等待采用或发布，父流程不重复写；无有效结果不写，统计失败沿公共规则处理，不伪称业务回滚 |
| 长期决定调用 | 内联阶段的即时规则贯穿全程，真实长期决定形成时处理；暂定自动选择不写，最终收尾不重复已保存记录，失败返回原业务步骤 |
| UI / 非 UI / 文本视觉出口 | 实际适用阶段、准确图、无虚构设计记录和任务；有 UI 变为无 UI 时只按已确认取消处理旧引用，共享稿不删除、不提前发布，设计输入为 none 且主审对象为 null |
| 需求 → 设计 → Case → 工程，以及需求 → Case → 工程 | 应用指定的需求模式或编排默认值；各阶段用最新修订，失败模式表允许所属 writer 的合法空结果；Case 在工程前；Case 准备时复用合法原文或保存获准变化，工程看到本轮审过的实际文件，外审不读整轮副本 |
| 首次 CASE、已有 CASE、可读坏格式、错链接、不可读、无明确行为 | 从准确 Plan 派生命名；断链不当缺席，未变且适用不重写；新建或修正时先准备保存，再反证／独立复核，最后完整主审；真实正文、保留规则和停止／完成边界 |
| 阶段交接 | 每个适用阶段在下一阶段开始前展示实际交接并核对共享稿、外部产物和本轮任务输入；缺少必需输入不进入依赖阶段；无 UI 不伪造设计完成，最终统一发布顺序不变 |
| Case 或设计改变后再次工程 | 新增、修改或取消要求后更新同一 CASE 和适用图片引用，工程重新最后执行；最新 BDD、失败模式、清单和任务一致，仍有效内容保留，旧产物不恢复取消项 |
| 零任务、旧阶段任务、重复任务、跨 Plan、近期提交 | 无 UI 时旧设计任务不入选且历史保留；有 UI 的有效设计任务正常入选；真实零任务替代旧项，必跑未完成不能伪装跳过；原有归属、提交窗口、去重和排序不变 |
| 独立任务来源读取 | Autoplan 的本轮阶段限制不改变独立 Case 的历史来源聚合及严格读取规则 |
| Case 读取本轮阶段任务 | 最新工作稿与保留语义输入实际进入用例判断，旧独立阶段文件不冒充本轮结果 |
| 图片选择与批准 | 逐组实际看图和批准，各组完成后每屏只有最终采用组的准确 PNG、方向与 Notes 进入共享稿和 CASE；涉及改向的图在最终接受前仅作建议；不伪造人工反馈、不另开 Board；覆盖时重评 |
| 原方向挑战、偏好覆盖、询问、修改、拒绝、三轮上限 | 没有未经批准的方向变更；工程审的是最终修改后的要求 |
| 预检关闭、不可用、单路失败、两路失败及不同宿主 | 四阶段均消费父级已有预检；设计经原入口走公共 Autoplan 分支，前序需求发现只交规定的上下文一侧；真实次数、完整输入、等待终态、来源和降级，不重复外审或制造共识 |
| 清单生成及后续范围变化 | Tests 用 eng-review 来源生成并读回四节，最终成功路径交 QA／QA-only；关口的汇总任务取合并后的最新快照 |
| CASE / Plan / TODO / 日志 / 报告中途失败 | 实际 Plan Mode 禁写根 TODO 时保留原决定与输入，日志和报告继续；退出后只补原 add。真失败保留真实成功、未完成写入及诊断；不伪造整体事务 |
| 取消、最终拒绝或尚未最终批准 | 已存 CASE 和其他实际产物保留；正式 Plan、阶段任务 JSONL 和最终主审记录均保持原状 |
| 同轮续做与新评审 | 逐个停点核对原共享稿、恢复点、答案、次数、任务输入和原调用终态；成功 writer 只补 reader，已成功阶段、批量日志、Case write 与报告不整体重放；明确 Reject 后同轮结束；缺证据停止，已清理成功输入不重造；新评审重新检查当前内容 |
| 正常收尾 | 正式 Plan、CASE、阶段任务、清单、主审记录和报告的实际生产消费证据；报告使用真实最后工程阶段、只传工程逐项未决及适用对照，其他阶段未决由账本汇总，同次 dashboard/reportPath 消费且无重复计数 |
| 生成与孤儿检查 | 模板、宿主、公共 fragment 和 CLI 的生产调用；不保留只被测试调用的旧入口来假装有消费者 |

免费检查固定结构、参数与命令、分支、真实 TS 文件操作和生成接线；付费检查模型是否真的完整评审、遵守决定和消费正确材料。付费须另行批准。完成标准沿项目约定：同一版代码上免费和付费完整通过两轮，失败、跳过、未跑或不同版本拼接都不算；合同梳理不冒充这些运行证据。
