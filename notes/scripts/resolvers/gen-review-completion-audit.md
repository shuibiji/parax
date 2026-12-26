# gen-review-completion-audit

`scripts/resolvers/gen-review-completion-audit.ts`

## Purpose

计划完成度审计，四个占位：

- `{{REVIEW_COMPLETION_AUDIT}}`：review 用，`genCompletionAudit("review")`；
- `{{SHIP_COMPLETION_AUDIT}}`：`genCompletionAudit("ship")` 生成子任务只读题面，注册表逐行加引用标记。题面中的 Bash 示例使用波浪线围栏，按引用正文提取后检查语法；
- `{{SHIP_COMPLETION_GATE}}`：`SHIP_GATE` 供 Ship 父流程在派发或内联审计成功后处理门禁和待办；
- `{{SHIP_PLAN_VERIFICATION}}`：ship 用，`genShipPlanVerification`，用只读 QA 实际执行 Plan 里的验证内容。

两个阶段共用四段：条目提取、验证方式、对照差异、分组输出。按当前目标已有的证据核实条目。当前文件内容已经能回答要求时，直接据此判断。Review 按父流程是否选定正式 Plan 选择意图来源；Ship 独立模式未选 Plan，跳过完成度审计和 Plan 验证，流水线模式沿用父流程选定的正式 Plan 引用与同次快照。输出汇总的分母是实际列出的条目总数，各状态数量与逐项标记一致；Review 示例为 4/11 DONE，Ship 示例为 4/10 DONE。

## Flow

共用部分：

```text
条目提取：复选框、实现小节下的编号步骤、直接要求新增、修改或删除内容的句子、文件级说明、测试要求、数据模型改动
  忽略：背景、问题和未定项、评审报告、明确推迟的（带 Future:、Out of scope:、NOT in scope:、P2:、P3:、P4: 这类推迟标签的条目，以及 Non-goals）
  Implementation Tasks 按任务优先级处理：P1、P2 要在本分支完成，照常提取；P3 留作后续待办
  选中的 Plan 里提取不出条目 ─▶ 跳过审计，输出 `The selected Plan has no actionable items. Skipping the completion audit.`
  最多 50 条，按 Plan 里出现的顺序取前 50 条；超出时在完成度汇总行末注明 “Showing first 50 of N plan items.”，这次审计不完整
验证方式：
  DIFF-VERIFIABLE ─▶ 先用当前工作树已有的证据判断；仍需比较分支改动时才对照差异
  CROSS-REPO ─▶ 在授权范围内核实兄弟仓库中的要求；仓库不可达时记 UNVERIFIABLE，列出待核实的内容
  EXTERNAL-STATE ─▶ UNVERIFIABLE，写明用户要手工查的系统和检查
  已给具体路径 ─▶ 沿用本次已经确认的路径或文件内容；仍需确认文件在不在且仓库可达时才用 [ -f 路径 ]
    只要求文件存在：确认存在为 DONE，确认缺失为 NOT DONE；只要求删除文件：确认已删为 DONE，文件仍在为 NOT DONE
    同一条还有其他要求时，路径检查只回答文件在不在；内容、格式和功能按各自要求核实。仍缺少判定整条所需的证据时，记 UNVERIFIABLE
  CONTENT-SHAPE（在别的仓库）─▶ 先用该文件的当前内容或已有的适用结果判断约定；还判不出时，才按目标仓库 package.json 找获准运行且确实检查这个文件和约定的只读校验器
    多目标检查只跑一次，逐项取结果。条目只要求格式时，确认符合约定为 DONE，确认违反为 NOT DONE，证据仍无定论为 UNVERIFIABLE。同一条还有其他要求时，格式检查只回答这部分，结合其余证据判整条。格式仍待核实时写明文件和约定；读取或校验出错时报告原错
对照差异：沿用同一目标已有的基点（包括空值）、补丁和分支日志，已报告的读取失败不重试。Review 第 0 步已标 N/A 的项不再进入此分支，保留父流程的 BLOCKED
  确需基点且尚未查过 ─▶ 将已知基线分支作为当前 shell 的 BASE_BRANCH，先查 refs/remotes/origin/$BASE_BRANCH，再查 refs/heads/$BASE_BRANCH；两处都失败时保留末次诊断和退出码，打印 DIFF_BASE（可为空）供后续 shell 使用
  有基点 ─▶ 仅在需要且尚未读过时读取 git diff "$DIFF_BASE" -p 或 git log "$DIFF_BASE"..HEAD --oneline；读取失败报告原错、弃用该次部分输出，保留独立证据
  基点为空 ─▶ 差异未知，不用 git diff HEAD 顶替；仍依赖该差异的条目标 UNVERIFIABLE（Review 已为 N/A 的维持原处置），独立条目照常核实
  结果：按整条要求给出一个状态。若已核实有一部分交付、还有一部分未完成，记 PARTIAL；有证据确认所要求的工作没有交付，才记 NOT DONE。其余状态是 DONE、CHANGED（换了做法但目标达成）、UNVERIFIABLE；DONE 要严，CHANGED 可以宽，UNVERIFIABLE 要诚实
分组：TEST ─▶ Test Items；MIGRATION ─▶ Migration Items；CODE、CONFIG、DOCS ─▶ Implementation Items；
     CROSS-REPO 或 EXTERNAL-STATE ─▶ Cross-Repo / External Items；空组不输出
汇总：按逐项状态计数，分母为实际列出的总条目数
Review 和 Ship：先将选项 B 作为所列条目的 Add 决定，再按调用方写权限使用共享 add 规则。Review 在 Scope Check 汇报登记结果，Ship 在 PR 的 Plan Completion 小节列出推迟项
```

Review 读取后备来源时，直接用[范围检查](gen-review-scope-drift.md#flow)取得的结果，包括空缺和读取错误。仅对尚未查过的来源按该流程读一次，其他来源仍可用。

```text
沿用 Review 第 0 步已读的跟踪差异和未跟踪文件内容；父流程已报告 REVIEW_DIFF_UNRESOLVABLE 时，保留其 BLOCKED 结论和依赖差异项的 N/A，不重读失败材料
选来源：父流程已选定正式 Plan ─▶ 沿用选定的正式引用，从已有的 PLAN_SNAPSHOT.body 提取，提取不出条目按共用部分跳过；未选定 Plan ─▶ 从后备来源提取
后备意图：从提交描述的实际工作、本分支相关的 open 待办和 PR 描述中提取交付意图；略过 WIP 等无关提交
  没有可用意图 ─▶ 各来源正常空缺时输出 `No intent sources — skipping completion audit.`；有来源读错则保留先前的诊断，只说明本审计跳过，两种情况都不向结论关卡添加发现
两个来源在提取后汇合，每条记录文本、类别和来源标签 (plan) 或 (fallback)。核实后先按组输出清单，再调查缺口、记录经验、补充范围检查，最后处理关卡
PARTIAL、NOT DONE 的条目沿用已读的日志和代码，缺证据才查相关代码；有证据就说明原因，没有就写原因未知。输出 DISCREPANCY、INVESTIGATION、IMPACT 三行
经验：来源是 plan ─▶ 在 insight 中用一行写明所选正式 Plan 引用和已核实的交付差距。files 只列真实仓内路径，没有相关文件就省略该字段。将整条记录序列化为单行 JSON，经标准输入交给 parax-learning.ts log，记为 pitfall；推测原因留在 INVESTIGATION
  记录结果 ─▶ 按 Capture Learnings 的 Flow 处理，用于审计汇报
  来源是 fallback ─▶ 不记
和范围检查结合：只补入证据支持的缺项或越界；保留对完整已知意图的判断。后备推断或前 50 项里没匹配到某个改动，单凭这一点不报越界；Source 只列完成度条目的实际来源。父流程选定了直接需求时，Intent 沿用该需求，后备材料只用于说明它，保持原范围。证据不足时范围状态留空
关卡：完成度结果通常只作信息展示。缺口和 HIGH 影响都有证据时，按条目来源处理：
  后备来源 ─▶ 在 Scope Check 写明来源、缺口和影响，继续 Review；不为这项推断提问或登记 P1 待办
  正式 Plan ─▶ 沿用对同一条目和证据仍适用的决定；仍需新决定时才在本轮授权内提问：
    A 现在补上，B 继续并按共享 add 规则逐条登记 P1 推迟项、注明所选 Plan 和实际结果，C 在本次 Scope Check 中注明有意放弃的条目
  输出与范围检查均列出尚有缺口的条目。PARTIAL 和 NOT DONE 逐项列明来源、缺什么及调查结果，HIGH 缺口还要写明影响；UNVERIFIABLE 列明来源和具体手工检查，不在 Review 里逐条确认。只有证据表明某项改动超出已知范围时才列为越界，并写明依据
```

ship：

```text
沿用父流程冻结的 PLAN_PATH（parax-plan:// 正式引用）和同次严格快照的 PLAN_SNAPSHOT.body
独立上下文缺少快照时，用 parax-plan.ts read-published "$PLAN_PATH" 读取同一引用；不按文件读取，不重新选 Plan
Plan 读不了 ─▶ 不输出计数，报告原因，由父流程走 audit_failed
提取条目后记下文本和类别，再用这个工作树已有的补丁和文件内容判断。仍缺证据时，Plan 写明路径就查该路径；没写路径就找对应的实现或测试，包括未跟踪文件。读取补丁或目标文件出错时保留原错，可读的工作树证据能判定的项照常判定；只有仍依赖缺失证据的项记 UNVERIFIABLE
准确 Plan 对应的独立 CASE 场景由 Step 9 单独检查，这里不读取嵌入 CASE，也不重复计数
没有可提取的条目 ─▶ 跳过并说明
生成清单后，父流程编写 PR 时将清单的 COMPLETION 汇总行原样放入 `## Plan Completion`，保留超出 50 项时的范围说明
子任务只返回分类、清单和证据，末行交回 JSON。父流程收到成功结果后（含内联审计）沿用同一项和当前证据下仍适用的决定或手工确认；只对未决项在本轮授权内提问，记录获准的待办和 PR 说明：
  1 有 NOT DONE ─▶ 提问：A 先补；B 照样发布：每条推迟的条目按 TODO 规则的 add 模式记成 P1 待办（写明 Deferred from plan 和 Plan 路径），PR 里列出推迟的条目；
       C 有意去掉：PR 里写明有意去掉的条目；1-2 条小的推荐 B，核心功能缺失推荐 A
  2 有 UNVERIFIABLE ─▶ 沿用已有确认，只问仍待确认的项。默认逐项问，写明具体的手工检查：Y 已做（写明核实了什么），N 没做（按 NOT DONE 处理），D 有意去掉；
       推荐 Y 还是 N 按条目定（容易核实的推荐 Y，关键路径且用户犹豫的推荐 N）
       任何 N ─▶ 停，列出没做的条目；全是 Y 或 D ─▶ 继续，PR 里列出每个 Y 的证据和每个 D
       仍待手工确认的超过 5 条 ─▶ 先给这些项编号列出，问逐条确认（默认、推荐）、停下缩小范围，还是明确接受一次性确认（附风险提醒）
  3 有 PARTIAL，且没有 NOT DONE 或 UNVERIFIABLE ─▶ 在 PR 里注明还缺什么并继续；清单里也可以有 DONE 或 CHANGED
  4 全部 DONE 或 CHANGED ─▶ 只有审完整份计划才报告全部通过；超过 50 条时保留汇总行的范围说明，继续后续步骤
```

`genShipPlanVerification` 生成与 Step 8 同级的 `## Step 8.1: Plan Verification`，下设五个 `###` 小节。第 2 节收集目标线索，第 3 节按 QA-only 的 [Entry and Read-only Boundary](../../qa-only-doc.md#entry-and-read-only-boundary) 确认目标归属与只读许可。Plan 验证单独汇总；后续 `owner=ship` 的有界 QA 按 [Completion, Verification and Bounded QA](../../ship-doc.md#completion-verification-and-bounded-qa) 交付自己的结果。

```text
1. 收集验证项：沿用同一 PLAN_PATH 的快照。Plan 读不了就说明实际原因，跳过本步并记 verification_result 为 skipped。可读取时提取本轮的 Success Criteria、P1 和 P2 任务的 Verify 行、验证或测试小节的检查，包括只写了预期结果的项
   其他小节的地址、页面和操作只在用于验证时纳入；略过明确推迟的项、Non-goals 和 P3 后续任务
   没有验证项 ─▶ 跳过，说明 `No verification steps found in plan — skipping auto-verification.`
2. 查找页面目标：同一项已有明确、仍适用的确认目标就沿用；缺地址才依次查项目说明（Claude 用 CLAUDE.md，Codex 和 AGY 用 AGENTS.md；读取其中的开发地址或开发命令指定的地址、端口）、该 Plan 验证项写明的地址、常用本地端口
   端口探针用 curl 依次检查 3000、8080、5173、4000、4321、8000；连接被拒（7）继续，curl 无法执行（126、127）保留原错并以原码退出；其他请求错误保留诊断后继续
   首个 HTTP 响应 ─▶ 输出 DEV_SERVER: <地址> (<状态码>)，退出 0，即使前一端口报错也将此地址作为候选交第 3 节；此处不提问、不用候选访问页面
   未得到响应 ─▶ 全部连接被拒时输出 NO_SERVER，退出 0；有其他请求错误时返回最后一次该类错误的退出码。按无服务或实际错误只跳过依赖探针的项，保留独立命令和另有明确地址的检查
3. 只读执行：还有待验项就读取 qa-only Skill，包括只剩依赖端口候选的页面项；已无待验项才直接去第 5 节。读取失败则说明 `Could not load /parax-qa-only — skipping plan verification.` 并附原错
   从 QA-only 的 intake 开始，沿用 Ship Step 1 确定的平台和基线，跳过 QA-only 的前言及其后的独立基线探测。只读执行收集到的 Plan 验证项，不修复、不扩展到整站；沿用仍适用的目标决定，缺决定才在 intake 问一次
   确认候选属于当前项目且有相应许可 ─▶ 才用该地址解析相对路径、导航或取页面证据；归属未确认或属于其他项目 ─▶ 只跳过依赖该候选的项，继续独立命令和另有明确地址的检查
4. 处理结果：有 FAIL ─▶ 展示失败和证据，页面检查附已有截图或其位置。沿用同一失败仍适用的决定；仍待决定才问 A 先修再发布（功能问题推荐）或 B 在 PR 列明已知问题后发布（外观问题推荐）；两种选择都保留本轮 FAIL
   全部适用项 PASS ─▶ 继续；无 FAIL 但有未验证项 ─▶ 披露跳过项并继续
5. 填 PR 和台账：执行过验证，在 PR 的 ## Verification Results 写 Verification: N PASS, M FAIL, K SKIPPED；每个未验证项在 K 中只计一次并注明原因，包括 QA 的 UNVERIFIED 和已跳过的依赖项。保留 QA 原记录，引用已封存报告时取所选运行回执的 `report.body`；整步跳过就写实际原因
   verification_result：有真实 FAIL ─▶ fail；否则有未验证项或全未执行 ─▶ skipped；其余全部适用项通过 ─▶ pass
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 超过 50 条 | 只取前 50 条，在汇总行注明已审范围；不报告整份计划通过 | `EXTRACTION_MATCHERS` | `test/gen-review-completion-audit.test.ts`：50 条上限和顺序 |
| 只要求文件存在 | 确认存在为 DONE，确认缺失为 NOT DONE | 沿用已有路径证据，仓库可达且仍需确认存在性时才用 [ -f ] | 两种模式的生成规则覆盖存在、缺失和可达条件 |
| 只要求删除文件 | 确认已删为 DONE，文件仍在为 NOT DONE | 依据该路径在目标工作树或获准核实的兄弟仓库中的实际状态 | 两种模式的生成规则覆盖删除要求 |
| 同一条要求交付多项内容 | 合起来判一个状态；有一部分已交付、另一部分确认缺失，整条记 PARTIAL | 路径检查只核实文件在不在，其他要求按各自证据判断 | 两种模式都用 README 已加入口、指南仍缺的例子核对整条分类 |
| 要求内容格式或功能 | 验证实际要求，不只查文件是否存在 | 沿用各自验证规则，存在不覆盖失败或不可验证 | 两种模式的输出规则反例 |
| 外库文件格式检查 | 只要求格式时按符合、违反或仍待核实，分别记 DONE、NOT DONE 或 UNVERIFIABLE；还有其他要求时，格式结果只是整条分类的一项依据 | 已有内容或结果能判定就不再查；需要时在授权内运行适用的只读脚本，多目标按项取结果 | 直接测试核对检查范围、仅要求格式和同时有其他要求的判法 |
| 访问不到兄弟仓库 | 判 UNVERIFIABLE 并给需检查的内容 | 不冒充路径已验证 | 逐句核对生成文本 |
| 输出汇总 | 分母和各状态数均来自所列条目；Ship 有清单时将原汇总行交给父流程用于 PR 的 `## Plan Completion` | Review 示例 4/11 DONE；Ship 示例 4/10 DONE | 两种生成输出逐行统计，不只匹配固定数字 |
| 基线解析不出 | Review 第 0 步已判 N/A 的保持；其他仍依赖未知差异的条目标 UNVERIFIABLE，独立项继续 | `CROSS_REFERENCE` | `test/gen-review-completion-audit.test.ts`：基线未知时不当作空差异 |
| 选中的 Plan 提取不出条目 | 跳过审计并说明 | 两种模式共用的提取规则 | `test/gen-review-completion-audit.test.ts`：Plan 没有条目时跳过，不改用后备来源 |
| Review 未选定正式 Plan | 从提交、本分支相关的 open 待办和 PR 描述推断意图 | [范围检查的取证流程](gen-review-scope-drift.md#flow)；[待办读取接口](gen-todos-policy.md#flow) | `test/gen-review-completion-audit.test.ts`：后备来源与待办记录的消费 |
| 一路后备资料不可用，其他来源仍有意图 | 继续审计其他来源提供的条目 | REVIEW_HEAD | 直接测试核对来源读错后保留其他结果 |
| 没有可用后备意图 | 正常无资料时跳过；若有读取失败，保留该来源已报告的诊断并说明审计跳过。两种情况都不向结论关卡添加发现 | 同上 | `test/gen-review-completion-audit.test.ts`：没有来源时跳过 |
| 来源是 plan 的差异 | 记一条 pitfall，记录结果按 [Capture Learnings 的 Flow](gen-capture-learnings.md#flow) 处理，用于审计汇报 | REVIEW_TAIL 及 `parax-learning.ts log` | `test/gen-review-completion-audit.test.ts`：只为 plan 来源记经验；记录失败时核对 log 的非零退出码、原错误、旧记录和测试 Shell 的后续输出 |
| Review 正式 Plan 的高影响缺口选 B | B 即所列条目的 Add 决定；按调用方写权限使用[共享 add 规则](gen-todos-policy.md#flow)，在 Scope Check 汇报结果 | `REVIEW_TAIL` | `test/gen-review-completion-audit.test.ts`：推迟时嵌入 add 规则 |
| review 关卡 | 只作信息展示；只有正式 Plan 的高影响缺口已经核实且仍需新决定才问 A/B/C，选 C 时在 Scope Check 注明有意放弃的条目；后备来源的高影响缺口在 Scope Check 写明影响后继续，不为此提问或登记 P1 待办；Scope Check 沿用直接需求主导的 Intent，按条目标来源，逐项写明 PARTIAL、NOT DONE 的来源、缺口及调查结果；UNVERIFIABLE 写明来源及手工检查，不逐条确认；越界改动列出证据 | `REVIEW_GATE` | `test/gen-review-completion-audit.test.ts`：review 关卡 |
| ship 读父流程确定的 Plan | 优先用父流程的严格快照，缺快照才按同一引用读，Plan 读不了不输出计数；已有补丁和文件内容仍答不出才补读，读取失败保留原错和可判定的结果 | `SHIP_HEAD` | `test/gen-review-completion-audit.test.ts`：ship 只读父流程确定的 Plan |
| Ship 的 CASE 场景 | 交 Step 9 读取并检查这份 Plan 对应的独立 CASE，本审计不重复计数 | 按独立 CASE 的来源和职责分工 | 不要求嵌入 PARAX CASE REPORT，不将同一场景重复计入完成度 |
| Ship 父流程收到成功回执 | 在成功分支按以下四级门禁处理，子任务只读并返回结果 | `SHIP_COMPLETION_GATE` | `test/resolver-render-matrix.test.ts` 核对三家宿主的子任务引用块和父流程成功分支 |
| ship 关卡四级 | 按优先级处理，沿用仍适用的同项选择和手工确认；B 推迟的逐条记 P1 待办并列进 PR，C、D 有意去掉的写进 PR；尚待手工确认的 UNVERIFIABLE 项默认逐条问，剩余超过 5 条时先列出这些项再选确认方式；任何 N 按 NOT DONE 停下；有 PARTIAL 且没有 NOT DONE 或 UNVERIFIABLE 时，在 PR 注明缺口并继续 | `SHIP_GATE` | `test/gen-review-completion-audit.test.ts`：ship 关卡顺序 |
| Ship 计划验证 | 从冻结的 Plan 收集本轮 Success Criteria、P1/P2 Verify 和验证或测试检查；其他小节只收用于验证的内容，排除推迟项、Non-goals 和 P3 | `genShipPlanVerification` 生成 Step 8.1 及五个小节；无验证项直接说明原因 | 核对生成文本的标题层级、顺序和验证范围 |
| Step 8.1 的 Plan 读不了 | 说明实际原因，整步跳过 | 沿用同一路径的快照，台账记 `skipped` | 直接单测核对跳过原因和台账值 |
| 页面目标 | 沿用同项仍适用的确认目标；缺地址才看当前宿主的项目说明、该 Plan 验证项、常用端口 | 首个响应只产出 `DEV_SERVER` 候选；前一端口报错仍保留诊断 | 三家宿主渲染各自只列一份说明；实际运行探针，核对候选地址、状态码、诊断及退出码 |
| 无服务或探针失败 | 区分 `NO_SERVER` 与原错，只跳过依赖探针的项；独立命令和另有明确地址的检查继续 | 已无待验项才略过 qa-only 加载并报告原因 | 执行探针核对连接被拒、请求错误和 curl 执行失败；核对生成文本的依赖范围 |
| QA-only 接手 | 即使只剩依赖候选的页面项也进入 intake；沿用已有决定，缺决定才问一次。归属和许可确认后才用候选解析相对路径、导航、取证；归属未确认或属于别处只跳过依赖项 | 第 3 节读取 qa-only，读取失败附原错；从 intake 开始，沿用 Ship Step 1 的平台和基线，跳过 QA-only 的前言和独立基线探测。只报告不修复，只验 Plan 项 | 核对生成文本指定的入口、复用的基线、先确认后用址和独立项继续；实际询问次数看模型运行记录 |
| 验证结果与交付 | 有 FAIL 展示证据及已有截图，未决才问先修或披露后发布，均保留 fail；否则有未验证项或全未执行记 skipped，全部适用项通过记 pass | 有执行时 PR 按项计 N/M/K，未验证项注明原因且每项只进 K 一次；整步跳过写实际原因。台账取本次 Verify 结果 | 核对生成文本中 FAIL 与未验证项并存时仍计 K 且整轮记 fail；与后续有界 QA 分开 |

## Dependencies

[`RESOLVERS`](../../../scripts/resolvers/index.ts) 将四个占位转给本生成器。Review 的 [plan-completion 分段](../../../skills/review/sections/plan-completion.md.tmpl) 在 Step 0 和范围检查后使用；Ship 的[同名分段](../../../skills/ship/sections/plan-completion.md.tmpl) 使用完成度清单与 Step 8.1 验证说明。项目说明文件名由 [Codex](../../../hosts/codex.ts) 和 [AGY](../../../hosts/agy.ts) 的宿主配置改写。

[Scope Drift](gen-review-scope-drift.md#flow) 提供后备证据；推迟项使用[待办规则](gen-todos-policy.md#flow)的 add 模式；`bin/parax-learning.ts log` 及 [Capture Learnings 的 Flow](gen-capture-learnings.md#flow) 的记录结果处理；`{{BASE_BRANCH_DETECT}}` 得到的基线。Ship 的 CASE 来源遵守 [QA Methodology](gen-qa-methodology.md) 与独立 CASE 产物合同，不在完成度审计里另设读取流程。Ship 计划验证第 3 节读取 `${PARAX_ROOT}/skills/qa-only/SKILL.md` 内联执行。

## Tests

`test/gen-review-completion-audit.test.ts` 核对两个入口的顺序、来源、分类、门禁、四处注册和三家宿主文件名；实跑基点命令、经验写入和端口探针（含 curl 缺少执行权限时的退出码 126）。`test/completion-audit-gaps.test.ts` 核对分组、截断及生成物。`test/gen-resolvers-index.test.ts`、`test/todos-skill-matrix.test.ts`、`test/learning-application-contract.test.ts` 和 `test/resolver-coverage{,-negative}.test.ts` 覆盖相邻接口与测试登记。

`test/skill-e2e-dynamic-generators.test.ts` 用 Review 和 Ship 的两道既有题分别核对存在性、格式符合或违规、证据缺失、文件缺失、仓库不可达，以及格式符合但另一项交付缺失时的 PARTIAL。两题都只读情境，不执行命令。

`test/skill-e2e-ship-subagent-steps.test.ts` 的免费夹具发布四项任务；两道付费题分别检查派发与内联的 Step 8 回执，逐项核对拒绝路径和单测已交付、固定窗口计数器和 README 说明缺失。`test/helpers/touchfiles.ts` 和 `test/touchfiles.test.ts` 核对生成器变动会选中动态题、Ship 子代理步骤和完整 Ship 套件。付费题的模型行为需另行授权实测。
