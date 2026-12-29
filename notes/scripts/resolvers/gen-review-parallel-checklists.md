# gen-review-parallel-checklists

## Purpose

`scripts/resolvers/gen-review-parallel-checklists.ts`：生成八类共享清单、评审专用简化建议及漏项复查的选择、派发、合并和命中统计规则。

`genChecklistSelection` 为 Claude、Codex 和 AGY 生成同一张八类编写与评审选择表。`genReviewParallelChecklists` 只接受 `review` 和 `ship`，其他调用方报错。Review 和 Ship 都在核心检查之后按同一套规则选择清单、合并发现并记账；需要独立检查时，使用当前宿主的派发和收集方式。

编写阶段从不按命中率或小差异跳过适用清单。范围分类、行数统计和补丁读取都以同一个共同祖先为基点，从仓库根目录比较当前工作树。同一目标已有 `DIFF_BASE` 就原样传给选择步骤，包括已报告的空值和诊断；尚未取得结果时才依次查询 `refs/remotes/origin/<base>` 和 `refs/heads/<base>`。全仓探测和取材只适用于获准读取全仓的目标。限定路径时，选择、顺序检查、领域派发和漏项复查都沿用父流程的授权范围及对应证据，列明未审范围。用 Git 的增删行数统计已跟踪文本，零行的文件变更仍是评审目标；未跟踪普通文件计全文，符号链接只计链接文本。

`CHECKLIST_SELECTION` 保持八类共享编写标准；`REVIEW_PARALLEL_CHECKLISTS` 在评审阶段同时承接简化建议。简化材料由 `${PARAX_ROOT}/skills/checklists/references/simplification.md` 提供，与后置的 gap-sweep 分开，均由所属的评审流程调用。

## Selection

八类共享清单的选择表：

| Checklist | 编写阶段读取（按 Plan 涉及的文件） | 评审阶段派发（按差异范围） |
|---|---|---|
| Testing | 总是 | 总是 |
| Maintainability | 总是 | 总是 |
| Engineering | 总是 | 总是 |
| Correctness | 涉及后端代码或 API | 后端或 API 范围 |
| Security | 涉及认证、前端，或预计超过 100 行的后端改动 | 认证或前端范围，或后端范围且差异超过 100 行 |
| Performance | 涉及后端或前端 | 后端或前端范围 |
| Data Migration | 涉及数据库 | 迁移范围 |
| API Contract | 涉及 API 或公开接口 | API 范围 |

编写阶段从不按命中率或小差异跳过适用清单；范围不明或没有文件清单时读全部八类。评审阶段：差异少于 50 行时领域清单不并行派发，由主审内联检查；出现 CRITICAL 仍可触发漏项复查；按历史命中情况跳过条件项（派发至少 10 次且 0 发现，security 和 data-migration 永不跳过，常开三类不参与）；`--<name>` 和 `--all-checklists` 最后强制包含，小差异下被强制选中的清单按顺序执行；根目录或基点为空时按下文记录完整性错误；两者都有且行数统计失败时全选八类清单和简化材料。范围命令实际退出非零时报告错误，丢弃残缺信号，只按已知条件、规模和强制项选择。仅在已按范围选中、仍可能被历史筛掉的条件项存在时，读取实际需要的统计。即使为其他候选项读到了统计，常开项、豁免项和强制项也不列入按历史跳过的名单。统计读取失败时报告原错，只略过历史筛选；正常无历史时照常继续。选完输出已选和跳过的清单名单。

## Findings Protocol

并行评审前，发起方读全每份入选清单，把全文交给对应的独立审查方。审查方按收到的全文检查真实差异，使用检测到的技术栈、测试框架和适用经验，不接收核心检查或其他清单的结论。Bun 测试框架以 `package.json` 的 `scripts.test` 明确调用 `bun test` 为依据，命令可以单独成行，也可以接在 `&&` 后；前面的变量赋值和后面的重定向不改变运行的命令。只在变量值或脚本注释里提到 `bun test` 不算调用。这里只读脚本文字，不执行脚本；Bun 锁文件只表明依赖管理方式。发起评审的会话在并行派发前按清单查询一次适用经验，只传成功取得的有效记录。查无记录时照常派发，查询失败时由发起方报告原错，丢弃残缺输出，这份清单仍照常检查。选择步骤把仓库根目录和已解析的 `DIFF_BASE` 交给普通清单和漏项复查；两者从同一根目录直接使用该基线取正文，按 Git 给出的完整未跟踪路径读取，符号链接读取链接文本。

`baseState` 为 `unresolvable` 时保留选择步骤的原始诊断，并区分两种情况：

- `REPO_ROOT` 或 `DIFF_BASE` 为空：父级只报一条 CRITICAL `review-integrity`，说明缺少哪个输入，保留诊断和已知退出码。八类领域清单和简化检查各记 `error`。不读清单材料、不查经验、不派任务，漏项复查不启动也不记键。
- 两者都有，仅行数统计失败：全选八类清单和简化材料，按同一根目录和基点检查，并保留漏项复查。选择步骤返回的零是占位值。

读取目标时若 `REPO_ROOT` 或 `DIFF_BASE` 为空，向 stderr 报缺失输入，stdout 输出 `REVIEW_DIFF_UNRESOLVABLE`，退出 1。读取目标的命令执行失败时，保留 `REVIEW_DIFF_UNRESOLVABLE` 标记和失败命令的退出码。普通清单和漏项复查都用现有 `path` 写失败目标、`evidence` 写原始诊断和已知的实际退出结果，保留 CRITICAL 和该清单的 `error`，按父入口已有规则处理（Review 不批准，Ship 停止），不列入普通修复或跳过选项。小差异下，主审对同一基点的补丁和未跟踪内容逐份执行强制选中的清单。已读的目标内容直接复用，缺的部分按同一读法取得；目标读失败沿用上述完整性处理。每份清单材料都要读全，一份材料读失败只报该项原错、记 `error`，继续其余清单；结果按同一协议合并、记账。

### Dispatch and Collection

Claude 通过前台 `Agent` 派发独立检查，使用 `subagent_type` 和 `run_in_background:false`，检查方使用 `Read` 读取未跟踪文件的内容。Codex 使用可用的只读文件工具或 shell 从 `REPO_ROOT` 读全目标，遇到符号链接读取链接文本。Codex 的领域检查和漏项复查都在发给子任务的 `message` 中明确说明：只读检查当前差异和必要源码，只返回发现与建议；修改文件和执行测试由父流程按原有授权处理。

Codex 为每份可派发的领域清单调用一次 `spawn_agent`，同一批全部发出后再等待。每个任务使用 `fork_turns:"none"` 和互不相同的 `task_name`，例如 `checklist_testing`。`message` 含该清单全文、`REPO_ROOT`、`DIFF_BASE`、`baseState`、选择时的诊断、技术栈、测试框架、范围信号、查到的有效经验，以及这份清单的输出格式。发起方记下工具实际返回的规范任务名及其对应的清单。

收集时先处理已经到达的 `FINAL_ANSWER`：用 `Sender` 匹配规范任务名，将 `Payload` 交给对应清单解析，按归属处理乱序回复。仍有任务运行时，使用 `wait_agent` 等待，`timeout_ms` 设为 `300000`。一次等待到期、状态摘要、普通 `MESSAGE` 或无关任务的更新都不结束检查，也不启动替代检查。有用户输入时优先处理，按要求暂停、停止或调整；其余情况继续等待原任务，不反复轮询。派发未创建任务，或任务本身已失败、超时、取消或结束却没有可用的最终正文时，报告实际原因，该项记 `{dispatched:false, reason:"error"}`。保留其他清单的结果，所有已派任务结束后再合并。

AGY 对每份可派发的清单用 `invoke_subagent` 单独派发，使用全新上下文，交付完整提示和结果格式，记下每个子代理标识与清单的对应关系。整批发出后再等待。检查方用 `run_command` 只读取差异，用 `read_file` 读全文件，修改和测试留给父流程。收到 `send_message` 或事件唤醒时，按标识收集对应任务的终态，优先响应用户的暂停、停止或调整要求。进度、等待到期和无关消息都继续等原任务，不轮询或另派。未建任务、失败、任务超时、取消或终态无可用正文时报告原因，仅该项记 `error`，保留有效发现。收齐终态或记下失败后才合并。

漏项复查在领域轮合并和计分后决定是否派发：根目录和基点都非空时，差异超过 200 行、任一清单报 CRITICAL 或行数统计失败，满足任一条件就复查一次。Claude 使用前台 `Agent`；Codex 使用独立的 `spawn_agent`（如 `checklist_gap_sweep`），沿用上述新上下文、规范任务名和收集规则。AGY 单独用 `invoke_subagent` 派发一次，沿用领域轮的只读和终态收集规则。三家宿主都传入已解析的漏项清单绝对路径、合并后的普通发现和保留 `advisory` 属性的建议，以及相同的差异命令和所需上下文。复查方按路径读全材料，在统一 Fix-First 前交回结果；失败时记录该项错误并保留领域轮结果。

### Results

每条发现输出一行 JSON：必需 `severity`（CRITICAL 或 INFORMATIONAL）、`confidence`、`path`、`category`、`summary`、`checklist`；可选 `line`、`fix`、`evidence`、`test_stub`。能写出抓住这个问题的测试时，用检测到的测试框架在 `test_stub` 给最小骨架，架构或纯设计的发现不写。没有发现时只输出 `NO FINDINGS`。只有检查成功且整份回复只有这一行，发起方才记零发现。其他回复逐行解析，保留有效的 JSON 发现，跳过非 JSON 行；没有有效发现时报告已有的错误，按 `error` 记账。检查执行失败时保留可用发现，该项仍记 `error`。

本轮同一位置的同一实际问题合并为一条，保留最高置信度；至少两份不同清单都提出这个问题时，记下这些清单，置信度加一、最高 10。发表前按 [Confidence Calibration](gen-confidence-calibration.md) 核对触发发现的源码引文。缺少引文的发现固定为 4 分，只进附录；多清单加分也遵守此规则。其余发现按五档展示，漏项复查沿用相同规则。

质量分 = max(0, 10 − (2 × critical + 0.5 × informational))，只计漏项复查前由领域清单合并得出的普通代码缺陷。漏项复查的发现进入 Fix-First 和裁决，不回算质量分。简化建议和 `review-integrity` 读取失败都不计普通缺陷数、不扣分；读取失败仍按 CRITICAL 报告并交父入口裁决；根目录和基点都非空时才触发漏项复查。整轮成功且零发现时也得 10.0，账本保留各项真实结果。只有本轮没有尝试检查、也没有应记的错误时，才按无轮次记 10.0 并省略 `checklists`。

## Simplification Advice

### Selection and Reading

规模可知且 `diffLines > 100` 时选择简化检查，随后和其他条件项一样按历史命中情况决定是否跳过。`--simplification` 和 `--all-checklists` 沿用最后强制包含的规则；小差异下被强制选中的清单顺序执行。真正 no-diff 时不派发；规模未知时按 [Findings Protocol](#findings-protocol) 区分缺少目标输入和行数统计失败。

并行检查时，发起方按 [Findings Protocol](#findings-protocol) 把简化清单全文、目标信息、技术栈和适用经验交给审查方。审查方按给定的仓库根目录和基点读取差异。执行失败走 error 分支；只有实际完成且没有建议时，才能返回 `NO FINDINGS`。

### Scope and Findings

简化检查只对当前差异中未经需求要求的结构提出建议。材料职责见 [Review-only Materials](../../checklists-doc.md#review-only-materials)，五类建议、应保留的行为和示例见 [simplification.md](../../../skills/checklists/references/simplification.md#categories)。审查方直接按收到的清单全文执行。

发起方在合并顺序或并行检查的结果时，按[抑制规则](gen-review-suppressions.md#flow)和本轮已有决定核对简化建议。被抑制的建议不进入展示、预计减行、漏项复查输入或 ASK；完成清单的命中仍按实际返回记录。功能、安全、兼容和数据缺陷由相应领域清单检查。

每条建议输出一行 JSON。必需字段为 `severity`、`confidence`、`path`、`category`、`summary`、`advisory`、`checklist`；其中 `severity` 固定为 `INFORMATIONAL`，`advisory` 固定为 `true`，`checklist` 固定为 `simplification`，`category` 使用材料定义的五类。可选字段为 `line`、`fix`、`evidence`、`lines_removable`；最后一项给出采纳建议后预计净减少的行数。没有建议时只输出 `NO FINDINGS`。

### Merge, Score and Action

结果按本轮问题位置、实际问题和置信度规则合并，保留建议属性。独立的真实缺陷照常计入缺陷数，简化建议单列。

普通缺陷按原严重程度和置信度展示。简化建议在其后单列，以 `[ADVISORY]` 标识；它们不进入本轮普通发现总数、critical/informational 汇总和质量分。计分范围和公式见 [Findings Protocol](#findings-protocol)。

先应用抑制和置信度规则，再把报告中实际展示的建议所给的 `lines_removable` 相加，显示 `net: -N lines possible`。检查成功且只返回 `NO FINDINGS` 时显示 `Simplification: lean already — nothing to cut.`。收到建议但没有可展示的减行估计、未选中或执行失败（含只返回完整性失败）时，两行都不显示。实际修改以获准后的执行结果为准。

后置漏项复查仍在统一 Fix-First 之前；触发时接收已合并的普通发现和简化建议，保留各自属性。纯简化建议使用 ASK 处置，即使只是无需取舍的机械改动也先取得决定，获准后才按调用方权限修改和验证。未回答就保持未决定，不记成 fixed 或 skipped。普通缺陷使用 AUTO-FIX/ASK 规则。

### Records and Consumption

每份实际完成的清单（含顺序执行的强制项和已完成的漏项复查），都在 `checklists` 中记 `dispatched:true` 及实际的 `findings`、`critical`、`informational`。跳过项记 `dispatched:false`，按范围、历史或小差异跳过分别记 `reason:"scope"`、`"gated"` 或 `"small-diff"`。读取目标或材料失败、派发未创建任务，以及任务执行或结果收集出现上述错误时，受影响的每项都记 `dispatched:false, reason:"error"`，完整性失败的 CRITICAL 照常报告。漏项复查未触发时省略该键。简化检查的全部建议都计入该项 `findings`，按 informational 统计命中。

先记录应记的错误，再判断是否省略整个对象。例如，小差异已强制选中清单，却在读材料或派发前就读目标失败，每个受影响的强制项仍须留一条 `error`。有检查尝试或应记错误就保留完整 `checklists`，即使全部失败也照实记录。没有尝试且没有错误时，才在需要写入的评审记录中省略整个字段，不传 `{}`。Review 确认无目标即结束，不写评审记录；Ship 到达记账步骤时按同一规则填写 `quality_score` 和 `checklists`。

`advisory` 和 `lines_removable` 属于本轮检查结果，正式账本按 `parax-review-log.ts` 的字段记录。把实际处理结果写入正式记录的 `findings` 时，记录 action、file 和 confidence；action 为 fixed、auto-fixed 或 skipped，confidence 为 1 到 10 的整数，skipped 必须有实际文件路径；未决定的建议不写入已处置记录。由 `parax-review-log.ts` writer/reader 校验并保存记录，`parax-checklist-stats.ts` 按实际派发和全部发现数计数，供下一轮按历史命中情况跳过条件项时使用。

## Flow

```text
编写选择 → 八类选择表 → 按范围完整读取；范围不明读全八类（三家宿主相同）
评审选择 → 仅接受 review 或 ship，其他调用方报错
三家宿主都在核心检查后选择清单：
  → 限定路径时沿用父流程的基点和授权差异，按授权范围选择和派发，注明未审范围
  → 获准读取全仓时从仓库根目录检测技术栈和测试框架（Bun 按实际测试脚本识别）；沿用入口已报告的基点，包括空值，未报告才用 BASE_BRANCH 查找；基点非空时用它判断范围、统计行数
  → Git 文本增删数＋未跟踪文件行数（链接只计链接文本）；清单成功后追加 NUL 空记录，读到它才采用总数；文件有变更但行数为零仍有目标
  ├─ no-diff → 即使有强制项也不检查。Review 不写评审记录；Ship 到达记账步骤时按无轮次处理
  ├─ unresolvable，根目录或基点为空 → 父级只报一次 CRITICAL review-integrity，八类清单和简化检查各记 error；跳过材料、经验查询、派发和漏项复查
  ├─ unresolvable，两者都有且仅行数统计失败 → 保留原错，全选八类清单和简化检查，进入并行检查，并保留漏项复查
  └─ 规模可知 → 八类按范围选择；diffLines > 100 时另选简化检查
       → 有可按历史筛选的入选项才读统计，读取失败只略过该筛选 → 最后强制包含 → 列出已选和跳过的清单
       ├─ <50 → 主审内联检查。有强制项时顺序检查同一完整目标；目标读错则每个受影响项记 error，材料读错只记该项，其余结果照常合并
       └─ >=50 → 并行检查入选清单
并行检查：
  → 发起方为每个独立任务准备清单全文、目标、选择和环境信息；材料读错只给该项记 error，经验读错只略过该次经验
  ├─ Claude → 同批派发前台 Agent
  ├─ AGY → 同批用 invoke_subagent 派发，按清单保存标识，子代理用 run_command 和 read_file 只读检查
  └─ Codex → 同批用 spawn_agent 派发只读任务，记下工具返回的规范任务名；未建任务时报告原错，该项记 error
  → 检查方从同一根目录和基点读全目标；目标读错时按 CRITICAL 报告路径、诊断和已知退出结果，受影响项记 error
  ├─ Claude → 收取各前台 Agent 的结果
  ├─ AGY → 收到 send_message 或事件唤醒后按标识收终态，未建任务记 error
  └─ Codex → 先收已有的 FINAL_ANSWER，按 Sender 将 Payload 交给对应清单；其余活动任务用 wait_agent 等待 300000 毫秒
       → 等待到期、状态摘要、普通消息或无关更新都不结案；优先处理用户输入，按要求调整，否则继续等待原任务
       → 任务终态失败、超时、取消或缺少可用正文时，报告原错并仅给该项记 error
汇总顺序或并行检查：
  → 收齐结果，成功且整份回复只有 NO FINDINGS 才记零；其他回复保留有效发现，执行失败或没有有效发现时记 error
  → 发起方按公共抑制规则处理顺序和并行结果，简化建议沿用本轮的决定证据；被抑制的建议不展示、不交后续复查和 ASK
  → 合并本轮同一位置的同一实际问题，至少两份不同清单提出的置信度加一、最高 10；发表前缺源码引文的固定 4 分进附录，其余按五档展示
  → 普通缺陷：问题数和质量分 max(0, 10−(2×critical+0.5×informational))；简化建议和读取失败都不计入二者，读取失败仍进入裁决
  → 简化建议以 [ADVISORY] 展示，仅汇总展示出来的减行估计；成功且只返回 NO FINDINGS 才显示无可简化项；没有可展示的估计、未运行或失败时不报减行数
  → 根目录和基点都非空，且超过 200 行、任一清单报 CRITICAL 或仅行数统计失败时，按宿主协议做一次漏项复查
       → 复查方按绝对路径读全材料，结合已合并的缺陷和建议核对同一差异；Codex、AGY 消息仍要求只读并仅返回结果
       → 有效发现进入 Fix-First，不回算质量分；失败时保留领域轮结果，复查项记 error；未触发则不记该键
  → 统一 Fix-First
       ├─ 普通缺陷 → AUTO-FIX/ASK
       └─ 简化建议 → ASK → 获准后修改验证／接受不改／未决定保持未决定
  → 记账：有检查尝试或应记错误就保留完整 checklists，包括全部失败的情况；简化建议按真实命中统计
       → 没有尝试也没有错误时，才在需要写入的记录中用 10.0 并省略整个 checklists
  → 统计读取 → 下一轮按历史命中情况跳过条件项
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 读取受限 | 仅使用获准的补丁和未跟踪清单，报告未审范围 | 普通清单和漏项复查都带上准确路径，省略全仓命令 | 检查选择和两份派发提示 |
| 变更规模 | 沿用同一目标已报告的基点（含空值），未报告才查；从仓库根目录按 Git 增删数计文本，计入未跟踪文件和链接自身 | 把根目录、基点和已有诊断交给检查方 | 入口已有基点、已报告空值、子目录、括号分支、未跟踪链接及 50/200 行用例 |
| 八类范围及框架 | Testing/Maintainability/Engineering 常开，其他按选择表的范围；范围命令失败只使用已知条件 | 由同一张表生成两种选择说明；按明确的测试脚本识别 Bun 测试框架 | 八类表和实际材料；用 Bun 管理依赖、用 Vitest 跑测试与明确使用 bun test 的两种返回 |
| 简化范围 | 仅评审，规模可知且 >100 时选择；八类编写表不变 | REVIEW_PARALLEL_CHECKLISTS 读取 simplification 材料 | 100/101 行，编写阶段与评审阶段分别核对 |
| 简化强制选择 | 最后强制包含；小差异下顺序执行 | --simplification 或 --all-checklists；no-diff 仍不派发 | 小差异、普通规模、按历史跳过及真正空差异 |
| 小差异与无差异 | <50 内联，no-diff 不可强制 | 小差异没有强制项时省略 checklists；有强制项时复用同一基点的完整目标，缺的部分按同一读法取得；目标读失败按完整性失败处理。顺序检查中成功的记实际数量，失败的记 error 并继续，其余因规模跳过的记 small-diff | 边界、单项 error 和结果交接 |
| 目标输入缺失 | `unresolvable` 且根目录或基点为空 | 父级只报一次 CRITICAL `review-integrity` 并保留诊断，八类清单和简化检查各记 `error`；不读材料、不查经验、不派任务、不启动复查 | 核对空基点的选择结果及三家宿主生成的处理指令 |
| 仅行数统计失败 | 根目录和基点都非空，保留原诊断，输出的 0 不作实际行数 | 全选八类清单和简化材料，保留复查；实际目标读失败时用 `path`、`evidence` 报告 | 已跟踪行数求和失败时仍按规模未知处理；读取命令失败时保留原错和退出码 |
| 按历史跳过 | 仅有可被历史筛掉的入选项时才取统计；读取失败只略过历史筛选 | 0 发现且派发至少 10 次才筛掉条件项，包含简化；常开、强制及 security/data-migration 不因历史而跳过 | 候选条件和实际返回的命中数 |
| Claude 派发 | 领域清单各用一个前台 `Agent`，触发漏项复查时再用一个 | 领域任务接收清单全文，复查任务按绝对路径读全材料；两者按相同基点读取目标 | 核对 Review、Ship 的前台参数、读法和材料交接 |
| Codex 派发 | 领域任务用不同的 `task_name` 在同一批调用 `spawn_agent`；漏项复查单独派发一次 | 两类 `message` 都明确只读检查、只返回发现和建议，使用 `fork_turns:"none"`；领域传全文，复查传绝对路径。保存工具返回的规范任务名 | 分别核对 Review 2.4 与 Ship Step 9 的两类消息及任务参数 |
| Codex 收集 | 先按 `Sender` 将已有 `FINAL_ANSWER` 的 `Payload` 归回对应清单，再用 `wait_agent` 等待仍在运行的任务，`timeout_ms` 为 `300000` | 等待到期、状态摘要、普通消息或无关更新都不结案，先处理用户输入，再按要求继续等待或调整。未建任务、任务终态失败、超时、取消或缺少可用正文时，只给对应清单记 `error`，不另行代查 | 核对乱序回复、继续等待、终态错误和其他清单结果的归属 |
| AGY 派发与收集 | `invoke_subagent` 整批派发领域清单，漏项复查另派一次；用 `run_command` 和 `read_file` 只读检查 | `send_message` 或事件唤醒后按标识核对终态；优先处理用户要求，进度和等待到期不重派，未建任务或终态无有效结果记 `error` | `test/gen-review-parallel-checklists.test.ts` 核对 Review、Ship 的两类派发、工具名和收集条件 |
| 独立审查与发现格式 | 并行派发的清单各自独立执行，不带核心检查或其他清单的结论；小差异强制项由主审顺序检查 | 一行一条 JSON，必需和可选字段固定；成功且整份只有 NO FINDINGS 才记零；能写测试时给 test_stub | 字段、NO FINDINGS 与逐行解析 |
| 读经验失败 | 不算这份清单执行失败 | 派发者报告错误，不传残缺输出，照常派发 | 失败分支文字 |
| 普通缺陷合并和分数 | 同一位置的同一问题保留最高置信度；至少两份不同清单提出才加一，最高 10；发表前缺源码引文的固定 4 分进附录，其余按五档展示 | 领域清单在漏项复查前合并，只有该阶段的普通代码缺陷计入本轮清单汇总和质量分。读取失败仍报 CRITICAL，交父入口裁决；没有清单轮次为 10.0 | 分开核对普通问题、完整性失败和简化建议 |
| 简化建议输出 | 五种 category，固定 INFORMATIONAL、advisory:true、checklist:simplification；只出建议，不报缺陷 | 独立 JSON 行；没有建议时为 NO FINDINGS | 有效字段和无结果两种输出，不把已存在保障当冗余 |
| 简化展示 | 发起方按公共抑制规则核对本轮决定；留下的建议在普通缺陷后单列，不扣分、不计普通问题数 | [ADVISORY]；仅汇总展示建议给出的减行数；成功且只返回 NO FINDINGS 才报无建议；收到建议但没有可展示的估计时两行均省略 | 合并次序、有效决定、预计减行与清单原始命中分开 |
| 简化处置 | 一律先 ASK | 获准后修改验证；接受不改记为 skipped；未回答不伪造 action | 机械建议也不自动修改，真实缺陷不降级 |
| 漏项复查 | 根目录和基点都非空，且差异超过 200 行、任一清单报 CRITICAL 或行数统计失败时触发一次 | 按本宿主的派发和收集规则交接材料路径、同一差异和已合并的结果，保留建议属性；在 Fix-First 前并入有效发现，不回算质量分 | 核对触发条件、次数和先后顺序；复查失败保留领域轮结果并记 `error`，未触发省略该键 |
| 命中统计 | 全项目所有分支，账本持有 | 每份实际完成的清单（含已完成的漏项复查）记 dispatched:true 和实际数量；scope/gated/small-diff/error 记 dispatched:false，不算真实派发，只返回完整性失败的清单记 error；漏项复查没触发不记；简化检查记它的全部建议，建议算 informational | 建议不扣分但不丢命中，零发现和失败分别处理，完整性失败记 error |
| 正式记录 | 有尝试或有应记错误时保留完整 `checklists`；小差异强制项在派发前读目标或材料失败也记 `error` | 无尝试且无错误才按无轮次取 10.0 并省略字段；Review 无目标不写记录，Ship 到达记账步骤时写 `via:ship`。writer 将实际结果写入 `parax.db:parax_reviews`，reader 按项目和分支读回；未决定的建议不写已处置 | 区分全失败、成功零发现及无轮次；核对 Ship writer 回执、同分支的 `quality_score` 和 `checklists` |

## Dependencies

八份共享 references、simplification 与 gap-sweep；parax-diff-scope.ts、parax-checklist-stats.ts、parax-learning.ts；Claude 的前台 `Agent` 和 Codex 的 `spawn_agent`、`wait_agent`，AGY 的 `invoke_subagent`、`send_message`、`run_command` 和 `read_file`；构建上下文的宿主名。正式记录按 `parax-review-log.ts` 的 checklists 与 findings 合同。

## Tests

`test/gen-review-parallel-checklists.test.ts` 和 `test/checklists-selection-rules.test.ts` 核对三家宿主在 Review、Ship 中的选择规则、清单交接和结果处理：领域任务收到全文，漏项复查收到绝对路径和已合并结果。小差异强制项即使在派发前读取目标或材料失败，也须留下 `error`。`test/host-suppression.test.ts` 与 `test/codex-agent-generation.test.ts` 分别核对宿主选择和最终注入的正文。检查 Codex 时，分别取 Review 2.4 和 Ship Step 9 的清单段，核对两类消息的只读要求、派发与等待、乱序回复的归属及局部失败；Claude 仍使用原有前台参数和目标读法。免费测试核对生成的指令，不派发真实子任务。

差异读取用例提取实际生成的 Bash，在隔离 Git 项目中核对差异规模；用模拟命令核对已跟踪行数求和失败、未跟踪枚举失败和目标读取退出码，并检查普通及含空格安装路径的参数。Ship 记账用例从最终 Codex Step 9 取出带引号的 writer 调用，在含空格的运行时目录和隔离 Git 项目中输入合法的 `type:review, via:ship` 记录，再核对实际回执 `{ledgerPath,records}` 和同一分支读回的 `quality_score` 与 `checklists`。

`test/gen-review-parallel-checklists.test.ts` 检查评审中经验读取失败的处理，`test/ship-design-evidence.test.ts` 逐宿主核对 Ship 逐项询问修复或跳过，以及刷新经验失败时继续交付的规则。`test/quality-score-formula.test.ts` 检查质量分计算及其消费。选择、步骤引用、建议字段、普通缺陷计分、ASK、成功提示及命中统计规则按生成文本和清单材料核对。

`test/skill-e2e-checklist-consumption.test.ts` 的编写题核对八份清单的完整读取及实现结果；评审题核对领域任务收到全文、漏项任务按路径读全材料，并比对各项原始命中、主报告的合并普通缺陷和写入回执中的质量分。普通缺陷按清单、文件和级别对应到领域任务的返回，双方都给出行号时也要对上；各档展示数量是合并汇总的下限，原始命中数量是上限，允许跨清单合并和附录分流。漏项和符合材料协议的建议各记各的命中，不参与领域轮扣分。评审夹具提供了完整目标，清单返回完整性错误时该题失败。

`test/skill-e2e-checklists-entry.test.ts:243-282` 的两题分别检查多余封装能否产生具体建议，以及已简洁的实现能否保留输入校验、错误路径和自检。付费题另行批准后执行。
