# Orchestration contract

<!-- @fileoverview 约定单路与并行编排的任务交接、并发槽位和回执归属 -->

## Entry points

[公共 CLI](../bin/parax.ts) 共 14 项命令：`setup`、`config`、`branch`、`doctor`、`upgrade`、`uninstall`、`recovery`、`search`、`export`、`orchestrate`、`status`、`stop`、`resume`、`monitor`。下表列出编排相关的五项。

```mermaid
flowchart TD
    A[orchestrate] --> B[Create batch]
    B --> C{Claim and reserve}
    S[status] --> T[Read snapshot and return]
    M[monitor] --> V[Refresh read-only snapshots until exit]
    P[stop] --> Q[Stop dispatch, reap process tree and retain work]
    Q --> X[Finish run and block job]
    R[resume] --> D{Reconcile process and artifacts}
    D -->|Live or waiting| T
    D -->|Done| E[Record verified outcome]
    D -->|Unfinished and authorized| C
    C -->|Full or lost CAS| T
    C -->|Claimed| F[Start supervised CLI]
    F --> G{Verify exit, native result and artifacts}
    G -->|Stopped| X
    G -->|Needs approval| H[Release slot and wait at gate]
    G -->|Review or continuation| I[Finish run and release slot]
    I --> C
    G -->|Passed| J[Finish run and check ownership]
    J -->|Old receipt| T
    J -->|Current and last| E
    J -->|Current with next step| K[Complete job and queue next atomically]
    K --> C
```

| Entry | Behavior |
|---|---|
| `parax orchestrate` | 按本批确认的模式和分工建批。只有拉起受管 CLI 才认领槽位 |
| `parax status [--batch <id>] [--json]` | 只读模式、进度、实报模型与档位、占槽、关口和日志尾部，直接返回，不认领、不回收。单路 `--batch` 仅在整批任务都归当前项目时读取日志并返回批次详情，否则只返回全机占槽数和空的任务、调用列表 |
| `parax stop <job-or-batch-id>` | 四档均先停派发，再回收进程树、排空输出，记录真实退出情况，置 `blocked` 并保留工作树和日志。`--cancel` 仅用于[支持取消的并行批次](#baseline-and-cleanup) |
| `parax resume <job-or-batch-id>` | 先核对进程、规划与关口版次、已发布阶段批次、实施树与测试、QA、提交、推送、PR 和账本。仍活只观察，确认死亡才补终态，已完成只补账。仅未完成且获准的步骤重新认领；恢复操作不产生批准 |
| `parax monitor [--batch <id>]` | 在交互终端只读查看当前项目，指定批次时仅显示该批任务。手动打开不读写自动分屏开关 |

## Monitor and log viewers

[监视器](../lib/orchestrator/monitor-view.ts) 在后台线程启动时立即采样，随后每秒尝试一次，前次尚未返回就跳过，展示全机槽位、项目任务、复核状态和选中任务的双流日志尾部。`live` 表示当前 tmux 会话中有该任务的活动 viewer。方向键上下选任务，`m` 折叠或展开，`B` 切换放大，Esc 返回，Ctrl+C 退出监视器。参数错误退出 2；手动查看要求标准输入和输出均为 TTY，否则提示 `parax status --json` 并退出 1。

| Condition | Pane lifecycle |
|---|---|
| [自动分屏](config-doc.md#global-settings) | `monitor_enabled` 默认关闭。开启后，顶层 `orchestrate` 和 `resume` 按批复用监视器；嵌套调用不再开监视器。自动打开的父监视器还显示同项目中由父控派发的并行子批，手动 `--batch` 仍只看指定批次。并行派发拿到真实批次编号或实际恢复时才打开，预览、空派发、`unmatched`、`observe_live` 跳过。`status` 和 `stop` 不开窗 |
| [分屏条件](../lib/orchestrator/monitor-tmux.ts) | 原生 Windows、无 tmux、窗格已放大、宽度低于 80 列或高度低于 20 行时跳过分屏，任务照常在后台运行。不抢焦点，不撤销用户放大 |
| `step` | 认领成功并启动受管进程后，在写事务外异步为每个任务打开或复用一个只读 viewer。保留原有两个输出管道，viewer 从两个日志的偏移 0 开始，每 200 ms 跟读新增字节，去除 ANSI 并标明 `[stdout]`、`[stderr]`。同任务续主步时，原窗格切换到本轮的两个日志文件。关闭 viewer 或分屏失败不改变任务状态和退出码 |
| `review`, `bypass_current`, `full`, `conflict` | 均不开 viewer。外审照常占槽，已有会话直做不占槽 |
| `completed`, `cancelled` | 批次结清后，只关闭 `@parax_batch` 匹配且 `@parax_role` 为 `monitor` 或 `viewer` 的窗格。viewer 用 `@parax_job` 关联任务。自动档由父控决定同批收窗。运行中关闭自动开窗后，本进程已打开或复用的窗格仍按批收尾 |
| `blocked`, `failed`, `gate_pending`, `merge_pending`, `observe_live` | 保留窗格和日志供排查或续接 |

## Workflow modes

| Mode | Handoff |
|---|---|
| `standard` | 默认单路，完成一步即交还用户，QA 修复后也停手 |
| `guided` | 用户先接受 Plan 并批准 Autoplan 终版，再交棒给 `guided`。[程序核验发布结果](#m4-automatic-modes)后接管实施、评审、QA 和交付到 PR，QA 有修复提交时回 Review |
| `auto` | 用户接受方向、排除项与验收后交棒，范围内自动决策，越界交人 |
| `autopilot` | 显式指定，首步锁定目标，沿用 Autoplan 评审链，公开自动决定 |

模式只锁本批。`auto` 与 `autopilot` 的自动裁决见[自动模式](#m4-automatic-modes)。Autoplan 编排子步骤，不另占技能枚举。人工关口按版本核对答复；缺权、目标冲突或需本人签字时停下。

## Runtime tables

[单库](db-storage-doc.md#connection-flow)的两张本机运行表都以 `id`、`created_by`、`created_at`、`updated_by`、`updated_at` 开头。审计时间使用毫秒 UTC。两表不导出，不进入 15 张项目产物表的查询入口。原始输出写项目日志目录。

| Table | Fields after audit columns | Ownership |
|---|---|---|
| `parax_jobs` (20) | `project_id`, `batch_id`, `job_no`, `skill_name`, `workflow_mode`, `assignment`, `execution_mode`, `agent_code`, `model_override`, `effort_override`, `allowed_paths_json`, `worktree_branch`, `worktree_path`, `status`, `result_summary_json` | 同批限一个项目和模式。`job_no` 从 1 递增，批内唯一。工具取 `claude`、`codex`、`agy`；模型和档位跟随工具时留空。隔离写任务记录授权路径数组、分支和目录。短回执为 JSON 对象，保存进程归属、停点、关口版次、已纳入成果、返工计数或失败原因 |
| `parax_job_runs` (15) | `job_id`, `run_no`, `run_kind`, `agent_code`, `reported_model`, `reported_effort`, `cli_session_id`, `status`, `exit_code`, `finished_at` | 每次受管拉起一行。`run_no` 从 1 递增，任务内唯一；`step` 为主步，`review` 为只读复核。按实记工具、披露值、结算时返回的原生会话 ID 和退出码，未知值留空。同线程续接也分配新序号 |

[编排类型](../lib/orchestrator/runtime-types.ts)限定 `plan`、`plan-review`、`plan-design-review`、`plan-case-review`、`plan-eng-review`、`implement`、`review`、`qa`、`ship`。执行方式为当前会话 `current`、只读会话 `worker_readonly` 或隔离写会话 `worker_worktree`。

## State transitions

`JOB_TRANSITIONS` 限定任务转移。`transitionJobStatus` 按主键和原状态执行 CAS，非法转移或未命中即报错。`completed`、`failed`、`cancelled` 为终态，均无出口。

| From | To |
|---|---|
| `queued` | `running`, `reviewing`, `gate_pending`, `blocked`, `cancelled` |
| `running` | `reviewing`, `gate_pending`, `merge_pending`, `blocked`, `completed`, `failed`, `cancelled` |
| `reviewing` | `running`, `gate_pending`, `merge_pending`, `blocked`, `completed`, `failed`, `cancelled` |
| `gate_pending` | `queued`, `blocked`, `completed`, `cancelled` |
| `merge_pending` | `queued`, `blocked`, `completed`, `failed`, `cancelled` |
| `blocked` | `queued`, `failed`, `cancelled` |

调用处于 `starting` 或 `running` 时 `finished_at` 为空。其余十态 `ok`、`auth_failed`、`quota_exceeded`、`rate_limited`、`network_error`、`timeout`、`no_content`、`unavailable`、`failed`、`interrupted` 均须同时写 `finished_at`，立即释槽。

## Store protocol

[运行表存取](../lib/orchestrator/runtime-store.ts)负责批次、任务、调用和槽位。写入使用 `withParaxDb` 的连接，统一走 [withTransaction](db-storage-doc.md#transactions-and-records)。外层 `BEGIN IMMEDIATE`，每次写入都要求 `changes === 1`，包括熔断器在状态不变时保存回执。多步写入失败整笔回滚。

写事务内，`findJob`、`readBatchSnapshot` 和 `listActiveJobRuns` 直接使用当前 `db`，可见本事务尚未提交的更新。事务外按绝对路径 `stateRoot` 查询运行表时使用[只读快照](db-storage-doc.md#connection-flow)，仅查看已提交的数据。定位并行批次的项目归属也使用只读快照。

[业务证据查询](../lib/orchestrator/runtime-evidence.ts)只使用调用方传入的连接，读取项目、方案、阶段任务、CASE、评审、QA 和测试凭证。分工确认随建批事务读回，Ship QA 复用通过 [`withProjectRead`](../lib/db/records.ts) 读取 CASE 时间。

| API | Contract and consumer |
|---|---|
| `createJobBatch` | 建批时传项目、模式和任务列表，库内生成 `batch_id`。同事务按输入顺序编号，默认 `queued`，也可从 `gate_pending` 起步。返回本批任务 |
| `readBatchSnapshot`, `findJob`, `listProjectJobs`, `listJobRuns` | 查询与对账。按目录读取批次时，在一次只读事务内返回 `{jobs, runs}`。缺库时，快照与单条查询返回 `null`，列表返回 `[]`，不建库；版本检查由[连接层](db-storage-doc.md#connection-flow)执行 |
| `countActiveJobRuns`, `listActiveJobRuns` | 在全机跨项目统计和枚举活跃调用。缺库时分别返回 `0`、`[]`。由调度方按任务回执核对进程归属和存活情况，确认死亡才用 `finishJobRun` 补 `interrupted` |
| `claimJobForRun` | 同事务读取当前用户的 `max_concurrency`（默认 4）和全机活跃数。满载返回 `full`，保留排队状态。同任务仍占槽或 CAS 落败返回 `conflict`，只展示现状。认领成功将任务改为 `running` 或 `reviewing`，插入 `max(run_no) + 1` 的 `starting` 占位，返回 `claimed` 和运行行，提交后才拉起进程 |
| `markJobRunRunning`, `finishJobRun` | 以 `(job_id, run_no)` 定位调用。启动时传必填 `summary` 登记进程归属，退出时才写原生会话 ID、终态和实报值。仅最新序号且任务仍处于对应执行阶段时可写任务回执；结束接口返回该判断，旧调用返回 `false` |
| `completeJobAndEnqueueNext` | 父控先核实退出码、原生终态及业务表或 Git 产物。成功时同事务写调用 `ok` 和结束时间、任务 `completed` 与回执；有下一步则在同批末尾追加 `queued`，末步省略。迟到的旧 `run_no` 只给原调用补终态证据，返回 `false`，保留新调用和任务原状，跳过入队 |
| `transitionJobStatus` | 处理关口、停派、恢复和等待合并。父控在回执中保存同缺陷修复、跨阶段返工、规划修订和技术重试四类计数，状态不变时由 `saveSummary` 更新回执。传入回执时整体替换，调用方保留仍需的字段；省略时沿用原值 |

并行批次的 `current` 由已有主会话直接执行，不占槽。单路 `current` 可以启动受管子进程，启动前照常认领槽位。

等待、审批、退避、终端视图、已有会话直做和手动外审均不占受管槽位。即使 `max_concurrency = 1`，主步也先保存待审产物与会话 ID，退出释槽后再认领只读复核；外声退出释槽后再以新序号续主步。并行任务申请外审时，若外审已关闭、主会话 ID 缺失或待审文件缺失，直接阻塞，跳过路由查询。每次认领都重新检查容量。单路与并行在认领事务内回收全机已确认死亡的调用；非波次单路的父控 `supervisorPid` 仍活时留给它验收结清，波次任务只看各自的进程和进程组。

`ProcessLivenessProbe = (pid: number, processGroupId?: number | null) => boolean` 由进程探针实现，单路和并行调度共用该类型，不互相导入调度实现。

## Single-step receipts

| Step | Handoff and recovery |
|---|---|
| Planning | 阶段回执按 `planId`、`phase` 和 `runId` 定位原批次，保留空批和原样复用。[任务发布与读回](scripts/resolvers/gen-tasks-section.md)规定了核对内容。设计、用例和工程评审须在严格读回后交 `checkpoint.readBack: true`，用例审还须交独立取得的发布时完整提交 `checkpoint.publicationCommit`。受管阶段更新正式 Plan 后中断时，父控按原回执文件时间或已归档主步的结算时间核对本阶段版次，停派不延长该时段。核实原批次属于所选方案和当前阶段；设计审清理旧图并正式发布读回后以 `{ui:false}` 交接，无需批次。已发布但交接未完时沿原编号续读或核对提交，不重新发布，不拿后来 HEAD 作证。回执之后另行改版仍阻断续跑 |
| External review | 主步交 `reviewPath` 后退出释槽，父控按 `eventRun` 先收本次决定，包括附有范围内 `proposal` 的决定。原主步续接时消费 `reviewLog`，只报新事件 |
| Implement checkpoint | `guided` 首次派发即传锁定的 `batches`。实施检查点交 `kind: "implement"`、`label`、`command` 和可选的 `cwd`。目录按[测试入口](ship-doc.md#test-run-records)填写，省略指仓根 `.`，子目录如 `packages/web`。正常验收和恢复都只查同项目、分支、目录和标签的最新记录。错目录时，正常验收报 `Missing current unit test evidence`；恢复按原授权从 `unit_tests` 续接，交接保留目录、标签和命令，不跨目录补账 |
| Implement completion | `standard`、`guided`、`auto`、`autopilot` 的受管实施完成回执都须交 `verificationSummary`，写明关键结果、覆盖范围和未完成项。正常结算和补账先验单测、补丁和工作树，再验摘要。测试时工作树有改动，须在测试前保存包含新文件的 `git diff --binary HEAD`，回执交绝对路径 `testedPatch`。结算时仍有改动，须为 `standard` 正常结算、HEAD 与测试时相同且无未跟踪文件；已干净时，HEAD 须为测试时提交的直接子提交。两路都核对补丁时间和非空差异，差异须与补丁逐字节一致。测试时干净则结算时也须干净且 HEAD 不变。缺失、类型非字符串或 `trim()` 后为空时，报 `Missing implementation verification summary`，任务置 `blocked`，不写实施证据，不排队或调用 Review。通过后 `standard` 完成即停；后续 Review 的 `verification` 带上摘要原文、`testId`、`cwd`、命令、退出码和已有日志位置 |
| Review | 取本轮同分支最新记录前先限定已选方案，再核对当前提交和外审后的记录编号 |
| QA | 普通 QA 回执在顶层交当前 `targetRevision`，未知填 `null`。按正式方案当前 CASE 和批准图核对选择。提交前复测的 PASS 若保留执行期 `dirty`，即使修复已提交且工作树已干净，账本仍为 `current=false`，禁止直接交付。`standard` 报 `QA not cleared` 并进入 `blocked`；其他模式核实修复提交且其余检查通过后，`guided` 回 Review，自动子步交父控决定返工 |
| Ship | 先核所选方案归属，再判同案 QA 时效。补账时先限定方案和 QA 运行，再取本轮同分支最新记录。保留获准的基线同步，禁止合并 PR/MR、合回主干、强推和发布 |

## M3 parallel dispatch

只有单独获批的并行批次，或启动 `auto` 时显式指定 `--parallel <file> --approve`，才拆分任务。`auto` 默认单路，`autopilot` 仅单路执行。[工程评审并行建议](scripts/resolvers/gen-implementation-parallelism-advisory.md)（`gen-implementation-parallelism-advisory`）只展示建议，不派发任务。

### Waves and dependencies

[排班类型](../lib/orchestrator/batch-planner.ts)以批内唯一的 `taskKey` 标识任务，`dependsOn` 列出直接前置任务的键。[planExecutionWaves](../lib/orchestrator/batch-planner.ts) 每波按输入顺序扫描剩余任务，只选前置任务都已排入更早波次、且与本波已选任务的写路径互不重叠的项。其余顺延。重复键、未知依赖或剩余任务成环时报错。`wave` 从 1 递增，`jobNo` 按波次和波内顺序从 1 连续编号，对应建批时的 `job_no`。

`allowedPaths` 使用仓库内的 POSIX 相对路径，归一化后比较完整路径段。相同路径和祖先目录都算重叠，`.` 覆盖全仓。排班时 `lib/db` 包含 `lib/db/schema.ts`，与 `lib/db2` 分开。集成门按授权检查，`lib/db` 仅精确匹配，`lib/db/` 才涵盖后代，`.` 覆盖全仓。空数组不占写路径，仍须等前置任务通过。

### Guided confirmation

| Gate | Action |
|---|---|
| Preview | `--parallel <file>` 和 `--parallel=<file>` 均接收 `{planKey, phases: [{phase, runId}], tasks, build?, regression}`。调度器按项目和 `planKey` 只读查询 SQLite，从正式 Plan 的未完成任务取标题、优先级和授权路径，无需工作稿或阶段输入文件。排班时每个选中的 P3 任务都追加所有已选非 P3 任务作为前置依赖。[预览](../lib/orchestrator/batch-planner.ts)列出正式版次 `planVersion`、`phases`、`phaseRuns`、`baseSha`、序号、波次、任务、依赖、执行方式、工具、模型、档位和授权路径。未指定的覆盖显示 `Follow`，入库为 `NULL` |
| Approved | 批准已展示的分工时，用预览返回的分工文件，事务内核对 `planVersion`，版次变化则重新确认。保留直接批准原始分工的入口。明确批准且有任务时，调度器在同一写事务内读取正式 Plan、排班并执行 `readBackApproved`。Plan 分支须为当前分支，需求审、用例审、工审齐全，有设计字段时还须设计审。每个阶段的最新发布批次须匹配 `runId` 和完整 `baseSha`。同项目、Plan 和分支的最新工审须为 `clean`，提交匹配 `git rev-parse --short HEAD`，且距今至多七天。全部通过才按预览顺序一次建批，以 `guided`、`queued` 入库，任一行写入失败整批回滚 |
| Cancelled or unmatched | 取消、拒绝、空任务或读回不一致时返回 `null`，不写分工，保留已存 Plan、CASE、工程清单和阶段任务 |

### Baseline and cleanup

建批时每项的 `result_summary_json` 保存 `{taskKey, wave, dependsOn, baseSha}`。`baseSha` 是当前目标分支的提交，整批以同一基线起排。同波都通过后，主控才刷新下一波的 `baseSha` 并放行。后续替换短回执时保留排班字段。

| Execution mode | Handoff |
|---|---|
| `current` | 已有主会话直做，不占新槽，不合码。`evidencePath` 指向 JSON 回执，`kind` 为 `current_receipt`，`planKey` 和 `taskKey` 匹配当前任务，`status` 为 `completed`，`summary` 为非空白字符串。若提供 `batchId` 或 `jobId`，须与本批或本任务一致。缺失或无效则阻塞整波 |
| `worker_readonly` | 只读取证，交回主控验收，不合码 |
| `worker_worktree` | 派发和合入均按[项目分支策略](config-doc.md#commands-and-storage)拒绝内置保护分支、生效基线、附加保护分支和基线未知的仓库。从本波统一基线建独立工作树，按授权路径写入。写工接收 Implement 指令、所选方案、阶段批次和验证命令，自动档另传目标锚点；先由父控按写工调用编号收取一次事件。普通停派后保留失败调用已写出的回执；确认进程退出后，重派、拒绝旧版分工或签字换版前均先交账。同波已有待签修订时，后到的硬停仍优先，禁止合入；其他事件留到签字后按原顺序处理。写工调用 `ok`、无逃逸后代且没有待外审请求时，完成回执须交非空白字符串 `verificationSummary`，缺失或无效就停止合入。申请外审的中间回执和只读工免交。摘要通过且归属有效、未停派才标记 `ready`，后续 Review 从 `workers` 取得摘要。通过集成门后由唯一集成端按 `job_no` 串行合入并组合复验，合入前在写锁内确认仍为 `merge_pending` |

`resume` 遇到 `failed` 任务直接返回 `failed`，恢复 `ready` 任务时须核对该任务最后一次调用为 `ok` 才进入合入队列。失败、越界、冲突、断网或普通 `parax stop` 都保留工作树、分支与证据供 `resume` 对账。独立并行批次支持 `parax stop <parallel-job-or-batch-id> --cancel`，传入并行任务 ID 或批次 ID 都会取消整批。仅在成果已合入目标分支且组合复验通过，或用户明确取消且子进程已全部退出时，清理本批自建的临时工作树和临时分支。删树前取浏览器目录键，事务提交后停止该树的守护进程并移除 `browser/worktrees/<key>/`，保留主树浏览器、共享 `designs/`、`qa-runs/` 和 `parax.db`。

## M4 automatic modes

[四档入口](../lib/orchestrator/mode-router.ts)只锁本批。默认 `standard` 完成一步即交还用户。`guided` 的人工交棒前置见[运行模式](#workflow-modes)。`--assignment` 带正式 Plan URI 时，[单路入口](../lib/orchestrator/runtime-runner.ts)将其写入 `state.planPath`；缺少 URI 时，[guided 准入](../lib/orchestrator/mode-guided.ts)从同批 `source=user` 的决定中取正式 Plan URI。程序核验已发布的 Plan、适用的 Autoplan 评审与阶段批次、CASE（如有）和七天内的 clean 工审，续跑时核对版本。`Plan Accept <PLAN_FILE>` 决定格式用于 `auto`。

两种自动档的父任务用 `current` 保存关口，不占工作槽。`status --batch <id>` 只读批首、子步骤和运行行。`standard`、`guided` 单路和两种自动档父控只接受普通 `stop <job-or-batch-id>`，停派后由原调度回收进程，保留工作树与证据供 `resume` 按原停点对账。运行状态只写[两张运行表](#runtime-tables)。

```mermaid
flowchart TD
    A[auto] --> B{Current user Plan Accept?}
    B -->|No| H[Return to user]
    B -->|Yes| C[Lock goal and select lane]
    C -->|Explicit parallel| X[Verify published reviews and approved dispatch]
    X --> W[Run parallel batch]
    W --> Q[Review]
    D[autopilot] --> E[Lock request and publish Plan with change.ui]
    E --> G[Plan Review]
    C -->|Single lane| G
    G --> F{Skip design per Review order below?}
    F -->|Yes| O[Case Review]
    F -->|No| P[Design Review]
    P --> O
    O --> R[Engineering Review]
    R --> I{Current final approval and clean engineering?}
    I -->|No| H
    I -->|Yes| J[Implement]
    J --> Q
    Q -->|Rework within budget| J
    Q -->|Pass| K[QA]
    K -->|Repair within budget| Q
    K -->|Limit reached| H
    Q -->|Limit reached| H
    K -->|Pass| M[Ship and verify open PR]
    M -->|Verified| N[Record and stop]
    M -->|Unverified| H
    S[Plan revision] --> T{Signed current Plan or direct successor?}
    T -->|No| H
    T -->|First planning step on same Plan| V[Resume current stage]
    T -->|Otherwise| U{New version or substantive change?}
    U -->|No| V
    U -->|Yes| Y[Choose earlier of affected and unfinished stages; include missing earlier reviews]
    Y -->|Successor, scope or unknown| G
    Y -->|Design| P
    Y -->|Behavior| O
    Y -->|Architecture| R
```

| Entry or gate | Action |
|---|---|
| `parax orchestrate --mode auto --accept <decision-id>` | [Plan 交棒](plan-doc.md#phase-6-handoff)使用本项目有效的 `source=user`、`decision=Plan Accept <PLAN_FILE>`，`rationale` 保存用户原话。核对分支与决定时间，早于当前正式版的决定失效。项目级 `repo` 决定适用，分支级决定须匹配任务分支。首次正式 Plan 另核对分支。缺少决定时保留 `gate_pending`，用户答复以批次 ID 为 `session` 写入同样的决定后再 `resume`。此项和用户签署的新版本记作 `plan_accept` 的 `human_signed` |
| [Auto](../lib/orchestrator/mode-auto.ts) | 默认单路执行需求、适用设计、用例和工程评审。只替代锚点内的评审取舍及 [Autoplan 最终关口](autoplan-doc.md#final-approval-and-revisions)，逐项记 `auto_policy`、阶段、理由与时间。工审须为本分支当前提交、七天内的最新 clean 记录。两档均不在中途弹分工表 |
| `auto --parallel <dispatch.json> --approve` | 仅启动时显式点名并确认分工，保留当次分工输入。对已发布且工审通过的同一 Plan，复用已发布评审，由[并行调度](#m3-parallel-dispatch) 读回正式 Plan 与各阶段批次并执行。父控登记 `workerPid` 失败或发现父任务已停派时，终止刚启动的子进程并等它退出。并行完成后接 Review、QA、Ship |
| `parax orchestrate --mode autopilot --assignment "<request>"` | [Autopilot](../lib/orchestrator/mode-autopilot.ts) 先锁用户原话再派发 Plan。范围内的 Plan 发布和最终评审批准均记 `auto_policy`，不记人工签字。按 Plan 回执的 `change.ui` 判断设计适用性，收集 `assumptions` 和决定 |
| Review order | `auto` 和 `autopilot` 只自动处理选择。单路按 `plan-review → plan-design-review → plan-case-review → plan-eng-review` 执行。首次 `autopilot` 在 Plan 回执 `change.ui === false` 时略过设计审。`auto` 和范围修订后的 `autopilot` 仅在 Plan Review 回报 `ui === false` 且正式 Plan 无 `approvedMockups` 时略过；有旧图则交设计审核对并按确认结果更新引用。缺失、`undefined`、`null` 均保留设计审。设计审明确无 UI 时交 `{ui:false}`，不发布阶段批次或设计完成记录，不接受虚构批次 |
| Managed publication | 设计、用例和工程评审更新正式 Plan 的 `## Implementation Tasks` 时，保留前序评审的任务，合入本阶段任务。工审零任务也保留上游任务。`parax-phase-tasks.ts publish` 按阶段筛选，只发布本阶段任务。单路父控推进前核对 `parax_reviews` 同项目、Plan、分支和阶段的记录，时间从 `reviewSince` 或批次创建时算起；无 UI 设计审直接退出时免查 |
| Revision | `plan_revision` 带 `gateVersion`，可附 `changeType`。签字按项目或任务分支匹配。首次规划尚在 `plan` 且仍为同案时续原步。签字可指向原 Plan 或本项目直接接替它的新 Plan。新 Plan 的 `supersedes_id` 须指向原 Plan 主键，无关方案保留待签关口。新签字须覆盖所选正式版的更新时间。换版时更新 `planPath`、释放旧步骤，从需求审重走适用评审和完整交付。两种签字均同步正式版次、目标、排除项和验收，保留原话。评审中途或 `implement`、`review`、`qa`、`ship` 期间，正式 Plan 版次未变且仅格式或措辞调整（`wording`）时续当前步，保留可恢复的业务停点和原会话；已通过的终审按新关口版次记明沿用理由。`updated_at` 改变优先于 `wording`。正式版次改变或有实质变更时，按 [Autoplan 修订表](autoplan-doc.md#final-approval-and-revisions)从最早受影响或尚未完成的阶段重走：目标、前提、范围、验收（`scope`）及未分类变更从需求审起，设计（`design`）从设计审起，行为（`behavior`）从用例审起，架构（`architecture`）从工审起。范围或未分类变更重新判断 UI，剩余决定仍按原步骤记账。取受影响阶段与当前未完阶段中较早者；终审前若更早的适用阶段缺记录，则前移补审。工审最后，随后重走 `implement → review → qa → ship` |
| Delivery | 交付各步均须本版 `autoplan_final_approve`。并行终审先读回获批分工，通过后才记批准。并行结束后 `parallelBatch` 留作监控，脏树和阻塞恢复沿用单路规则。实质换版转回单路时将 `lane` 复位为 `single`，按 `reviewSince` 或批次创建时间判断本轮首次实施，启动前重新核对工审；同轮返工沿用已核实的准入。获准的实施或交付切支由父任务传给后续步骤。两档均先处理关口再记 `shipped`，仅 `autopilot` 核对 PR 披露 |
| [目标关口](../lib/orchestrator/mode-guard.ts) | 冻结原话、目标、排除项、验收与版次。子步骤在回执 `events` 返回决定或外审提案，无权批准、代签或宣告交付。硬停、修订、越界、修复失败和跨阶段返工须先交父控，再进行外审、续跑、重试或交付。父控在同一写事务记录关口、状态、待签、剩余事件、调用位置和待办。外审改向、删减排除或验收、目标冲突、方向不可行、缺权、未知脏树、需本人接受风险或降低断言时，按硬停或漂移进入 `blocked`。有效修订未触限时递增版次并进入 `gate_pending`，未答保留关口；旧版提案返回 `stale_gate_version`，版次不变，父任务进入 `gate_pending` 等待当前版签字。新答复须为同批用户在关口后给出的 `Plan Accept v<version> <PLAN_FILE>` |
| [熔断](../lib/orchestrator/mode-guard.ts) | `repair_failed` 按原 CASE 或验收键与归一化失败特征归并，改名沿用计数；第二轮复验仍失败即停，保留两轮补丁、日志与工作树。`cross_stage_rework` 按全批累计，QA 改码回 Review、Review 打回 Implement 等合计最多两轮，第三次请求在改码前停。规划修订三轮封顶，任一先触限即停。限流、5xx、断网另记技术重试，单路按游标后的调用状态和 stderr 归集，并行写工通过回执上报，续跑沿用原账 |
| [PR 终点](ship-doc.md#documentation-and-pr) | 自动档沿用既有测试、外审、推送和交付权限。`autopilot` 每次创建或更新前把全部假设和事件写入 `receiptPath`，以该路径为末参执行 `prHeaderCommand`，将 stdout 原样放在 Summary 前。前言将自推前提、自动决定、略过设计审的理由置于原文最前。父控只接收单路交付核实的开放 PR/MR 地址，核实后记账并停手；无平台回读交人。严禁自动合入 main、强推或自动发版 |
