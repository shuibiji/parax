# Orchestration contract

<!-- @fileoverview 约定单路编排的任务交接、并发槽位和回执归属 -->

## Entry points

```mermaid
flowchart TD
    A[run] --> B[Create batch]
    B --> C{Claim and reserve}
    S[status] --> T[Read snapshot and return]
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
| `parax run` | 按本批确认的模式和分工建批。只有拉起受管 CLI 才认领槽位 |
| `parax status` | 只读模式、进度、实报模型与档位、占槽、关口和日志尾部，直接返回，不认领、不回收 |
| `parax stop` | 先停派发，再回收进程树、排空输出，记录真实退出情况，置 `blocked` 并保留工作树和日志 |
| `parax resume` | 先核对进程、规划与关口版次、已发布阶段批次、实施树与测试、QA、提交、推送、PR 和账本。仍活只观察，确认死亡才补终态，已完成只补账。仅未完成且获准的步骤重新认领；恢复操作不产生批准 |

## Workflow modes

| Mode | Handoff |
|---|---|
| `standard` | 默认单路，完成一步即交还用户 |
| `guided` | 用户接受 Plan 并批准 Autoplan 最终关口，读回发布结果后托管实施、评审、QA 和交付到 PR |
| `auto` | 用户接受方向、排除项与验收后交棒，范围内自动决策，越界交人 |
| `autopilot` | 显式指定，首步锁定目标，按改动面安排评审，保留工审和验收，公开自动决定 |

模式只锁本批。M2 先接 `guided`，`auto` 与 `autopilot` 的自动裁决由 M4 负责。Autoplan 编排子步骤，不另占技能枚举。人工关口按版本核对答复；缺权、目标冲突或需本人签字时停下。

## Runtime tables

[单库 v4](db-storage-doc.md#connection-flow)的两张本机运行表都以 `id`、`created_by`、`created_at`、`updated_by`、`updated_at` 开头。审计时间使用毫秒 UTC。两表不导出，不进入 15 张项目产物表的查询入口。原始输出写项目日志目录。

| Table | Fields after audit columns | Ownership |
|---|---|---|
| `parax_jobs` (20) | `project_id`, `batch_id`, `job_no`, `skill_name`, `workflow_mode`, `assignment`, `execution_mode`, `agent_code`, `model_override`, `effort_override`, `allowed_paths_json`, `worktree_branch`, `worktree_path`, `status`, `result_summary_json` | 同批限一个项目和模式。`job_no` 从 1 递增，批内唯一。工具取 `claude`、`codex`、`agy`；模型和档位跟随工具时留空。隔离写任务记录授权路径数组、分支和目录。短回执为 JSON 对象，保存进程归属、停点、关口版次、已纳入成果、返工计数或失败原因 |
| `parax_job_runs` (15) | `job_id`, `run_no`, `run_kind`, `agent_code`, `reported_model`, `reported_effort`, `cli_session_id`, `status`, `exit_code`, `finished_at` | 每次受管拉起一行。`run_no` 从 1 递增，任务内唯一；`step` 为主步，`review` 为只读复核。按实记工具、披露值、原生会话 ID 和退出码，未知值留空。同线程续接也分配新序号 |

[编排类型](../lib/orchestrator/types.ts)限定 `plan`、`plan-review`、`plan-design-review`、`plan-case-review`、`plan-eng-review`、`implement`、`review`、`qa`、`ship`。执行方式为当前会话 `current`、只读会话 `worker_readonly` 或隔离写会话 `worker_worktree`。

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

[存取接口](../lib/orchestrator/store.ts)的查询接收绝对路径 `stateRoot`，写入接收 `withParaxDb` 的连接，统一走 [withTransaction](db-storage-doc.md#transactions-and-records)。外层 `BEGIN IMMEDIATE`，每次写入都要求 `changes === 1`。多步写入失败整笔回滚。

| API | Contract and consumer |
|---|---|
| `createJobBatch` | M2 建批时传项目、模式、可选 `batch_id` 和任务列表。同事务按输入顺序编号，默认 `queued`，也可从 `gate_pending`、`blocked` 起步。返回本批任务 |
| `readBatchSnapshot`, `findJob`, `listProjectJobs`, `listJobRuns` | M2 查询与对账。批次快照在一次只读事务内返回 `{jobs, runs}`。缺库或版本低于 4 时，快照与单条查询返回 `null`，列表返回 `[]`，不建库、不升级 |
| `countActiveJobRuns`, `listActiveJobRuns` | M3-3 在全机跨项目统计和枚举活跃调用。缺库或版本低于 4 时分别返回 `0`、`[]`。由调度方按任务回执核对进程归属和存活情况，确认死亡才用 `finishJobRun` 补 `interrupted` |
| `claimJobForRun` | 同事务读取当前用户的 `max_concurrency`（默认 4）和全机活跃数。满载返回 `full`，保留排队状态。同任务仍占槽或 CAS 落败返回 `conflict`，只展示现状。认领成功将任务改为 `running` 或 `reviewing`，插入 `max(run_no) + 1` 的 `starting` 占位，返回 `claimed` 和运行行，提交后才拉起进程 |
| `markJobRunRunning`, `finishJobRun` | M2 以 `(job_id, run_no)` 定位调用。启动后登记会话与进程归属，退出后写终态和实报值。仅最新序号且任务仍处于对应执行阶段时可写任务回执；结束接口返回该判断，旧调用返回 `false` |
| `completeJobAndEnqueueNext` | 父控先核实退出码、原生终态及业务表或 Git 产物。成功时同事务写调用 `ok` 和结束时间、任务 `completed` 与回执；有下一步则在同批末尾追加 `queued`，末步省略。迟到的旧 `run_no` 只给原调用补终态证据，返回 `false`，保留新调用和任务原状，跳过入队 |
| `transitionJobStatus` | M2 处理关口、停派和恢复，M3-3 等待合并，M4-1 在短回执保存同缺陷连续修复与跨阶段返工两项计数。传入回执时整体替换，调用方保留仍需的字段；省略时沿用原值 |

等待、审批、退避、终端视图、已有会话直做和手动外审均不占受管槽位。即使 `max_concurrency = 1`，主步也先保存待审产物与会话 ID，退出释槽后再认领只读复核；外声退出释槽后再以新序号续主步。每次认领都重新检查容量。

`ProcessLivenessProbe = (pid: number, pgid?: number | null) => boolean` 由 M2-2 实现、M2-4 注入、M3-3 复用，各路共用类型，不互相导入调度实现。
