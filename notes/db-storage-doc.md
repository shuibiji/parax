# DB Storage Contract

<!-- @fileoverview 约定本机双库的结构、连接、事务和记录操作 -->

一期使用 `bun:sqlite`，两库的 `user_version` 均为 `1`。业务代码从 [lib/db](../lib/db/index.ts) 导入，传入绝对路径 `stateRoot`，通常为 `~/.parax` 展开后的路径。连接只在同步回调内使用，回调返回查询结果，连接由入口关闭。

## Storage layout

| Database | Path | Access |
|---|---|---|
| Account | `<stateRoot>/account.db` | `accountDbPath(root)`、`withAccountDb(root, fn)`、`withAccountDbReadOnly(root, fn)` |
| Project | `<stateRoot>/projects/<slug>/index.db` | `projectDbPath(root, slug)`、`withProjectDb(root, slug, fn)`、`withProjectDbReadOnly(root, slug, fn)` |

[建表语句](../lib/db/schema.ts)定义列顺序、默认值、约束和索引，[行类型](../lib/db/types.ts)按数据库列名返回数据。`AuditFields` 含 `id`、`created_by`、`created_at`、`updated_by`、`updated_at`、`deleted_by`、`deleted_at`。`AccountFields` 再加 `machine_id`、`sync_status` 和 `server_seq`，共 10 列。`ProjectFields` 再加 `project_id`，共 11 列。同步标记默认为 `pending`，序号默认为 `0`。未删行的 `deleted_at IS NULL`。

| Account table | Columns | Purpose and constraints |
|---|---:|---|
| `parax_projects` | 15 | 未删 `slug` 唯一；主仓和镜像共同决定远端归属 |
| `parax_users` | 12 | `id` 标识用户，`machine_id`、`email` 可空 |
| `parax_machines` | 17 | `id` 标识设备，按 `user_id` 查找，省去 `machine_id`；`agents_json` 默认 `[]` |
| `parax_user_configs` | 18 | 每位用户一条未删配置；六项开关可空，空值表示使用默认值 |
| `parax_sync_state` | 3 | `state_key` 为非空主键，另存 `updated_at`、`state_value`；本机身份仅存于账号库 |

| Project table | Columns | Purpose and constraints |
|---|---:|---|
| `parax_plans` | 40 | 未删 `(project_id, plan_key)` 唯一；章节缺席用 `NULL`，空正文用空串 |
| `parax_plan_restores` | 16 | `plan_id` 必填，保留捕获时的原文 |
| `parax_plan_directions` | 19 | 未删行按项目、状态、日期、功能代号唯一 |
| `parax_cases` | 13 | 每个 `plan_id` 一条未删用例集 |
| `parax_phase_tasks` | 26 | 未删 `(run_id, task_order)` 唯一；`empty-run` 序号为 0，`task` 序号为正 |
| `parax_learnings` | 19 | 主题可重复；文件清单可空，`is_trusted` 默认 0 |
| `parax_decisions` | 24 | 按项目、范围和决策时间查找，撤回事件与正文清理分开处理 |
| `parax_reviews` | 19 | 14 种记录；`spec-review` 的状态、分支、提交可空，完成统计排除这一类 |
| `parax_test_plans` | 17 | 按项目和分支查找，保存来源、仓库、日期与正文 |
| `parax_test_evidence` | 20 | 仅追加，显式写脱敏标记；按项目、分支和标签取 `rowid` 最大的记录再判断结果 |
| `parax_designs` | 20 | 未删 `taste` 每项目一条；`audit` 按项目、运行键和域名唯一；其余六类按项目、类别和运行键唯一。除 `taste` 外运行键必填，`audit` 还需域名 |
| `parax_qa_runs` | 23 | 运行标识作主键，提交和 `source_dirty` 必填，后者取 0 或 1；未写报告为 `NULL` |
| `parax_project_configs` | 17 | 每项目一条未删配置，分支命名模式可空 |
| `parax_checkpoints` | 18 | 未删行按项目、创建者、存档键唯一，读取和搜索均限本人 |
| `parax_assets` | 18 | 附件以 `id` 定位，记录归属与本机相对路径，允许同名文件 |
| `parax_search_fts` | 5 | FTS5 虚表；`source_table`、`source_id` 用于定位，仅索引 `title`、`content`、`tags` |

## Connection flow

```mermaid
flowchart TD
    A[Account or project path] --> B{Absolute root and valid path?}
    B -->|No| E[Throw]
    B -->|Yes| C{Read only?}
    C -->|Yes| S[statSync database]
    S -->|ENOENT| N[Return null]
    S -->|Other error| E
    S -->|Exists| L{WAL present?}
    L -->|Yes| R[Read only with WAL]
    L -->|No| I[Read only immutable URI]
    I --> P[Busy timeout and foreign keys]
    R --> P
    C -->|No| D[Private directory and database]
    D --> W[Busy timeout then WAL then foreign keys]
    W --> T[BEGIN IMMEDIATE]
    T --> V{user_version is zero?}
    V -->|Yes| G[Create schema and set version 1]
    V -->|No| K[COMMIT]
    G --> K
    G -->|Error| F[ROLLBACK and throw]
    K --> X[Synchronous callback]
    P --> X
    X --> Z[Close in finally]
    F --> Z
```

| Branch | Behavior |
|---|---|
| Relative root | 六个路径与连接入口均抛 `ParaX state root must be absolute`。项目代号为单段，字符限英文字母、数字、点、下划线和短横线，拒绝空段和纯点段 |
| Missing file | 先 `statSync`，仅 `ENOENT` 返回 `null`，跳过回调，目录和数据库均保持缺席。其他错误原样抛出 |
| Read with WAL | 用 `readonly: true` 打开，读取已提交的日志页，隔离另一连接的未提交数据 |
| Read without WAL | 用 `SQLITE_OPEN_READONLY` 和 `SQLITE_OPEN_URI` 打开 `immutable=1` 文件快照，可写目录和 `0555` 目录都无需创建 `-wal`、`-shm` |
| Read settings | `busy_timeout=5000`，`foreign_keys=ON`。只查询，跳过建表、身份登记和日志模式切换 |
| Write | 递归建目录 `0700`，打开 SQLite，新文件设 `0600`；依次设 `busy_timeout=5000`、`journal_mode=WAL`、`foreign_keys=ON`。并发切换 WAL 遇 `SQLITE_BUSY` 时每隔 10 毫秒重试，等待预算 5 秒，其他错误直接抛出 |
| Initialization | 每个写连接在 `BEGIN IMMEDIATE` 后读取 `user_version`，为 0 才执行本库 DDL 和设置版本 1。提交后调用业务回调；初始化失败整体回滚 |
| Close | 打开成功后，无论初始化、查询或回调结果如何，均在 `finally` 关闭连接 |

## Transactions and records

```mermaid
flowchart TD
    A[withTransaction] --> B{Connection depth}
    B -->|Zero| C[BEGIN IMMEDIATE]
    B -->|Nested| D[SAVEPOINT]
    C --> E[Synchronous operation followed by COMMIT or RELEASE]
    D --> E
    E -->|Success| F[Restore depth and return]
    E -->|Failure| G[ROLLBACK or ROLLBACK TO and RELEASE]
    G --> H[Restore depth and rethrow]
```

| Branch | Behavior |
|---|---|
| Transaction | `withTransaction(db, fn)` 用 `WeakMap` 按连接记深度。嵌套失败仅回滚当前保存点，外层捕获后可继续；错误传到顶层时整批回滚。跨库各自提交 |
| Audit | `utcNow()` 返回 24 位 UTC 时间，`newId()` 分配 UUIDv4。`newAuditFields(actorId, now)` 同时生成主键和审计列，`touchAuditFields(actorId, now)` 只提供更新者和更新时间 |
| Active lookup | `findActiveById(db, table, id)` 仅接受 19 张业务表，按主键查询未删行，缺席返回 `null`。KV、全文索引和任意表名均拒绝 |
| Local identity | `ensureLocalIdentity(accountDb)` 在写事务中复用 `current_user_id`、`current_machine_id`。首次一并写入用户、设备和两条 KV，返回 `{userId, machineId}`。用户名依次取非空的 `USER`、`USERNAME` 或 `local`，版本文件缺失或内容为空时记为 `unknown`。设备登记使用本机信息，工具列表为空，跳过 PATH 扫描、外部命令和认证文件 |
| Project lookup | `findProject(accountDb, slug)` 只读未删项目，缺席返回 `null`。`ensureProject(accountDb, input)` 在写入前按 `projectDbPath` 的单段规则校验 `slug`，非法代号拒绝登记，不占用远端。合法代号复用已有主键，首次可给 `name`、`description`；省略 `gitRemote` 或 `mirrorRemotes` 时保留对应地址，首次缺省为 `NULL` 和 `[]` |
| Remote ownership | `normalizeGitRemote(raw)` 去掉协议、用户信息和 `.git` 后缀，主机名小写，仓库路径保留大小写，SSH 简写中分隔仓库路径的冒号转为斜杠，`host:port/path` 的端口在重复规范化时保留。写入前在同一事务检查其他未删项目的主仓和镜像，发现占用就抛错 |
| Plan reference | `formatPlanRef(slug, planKey)` 生成 `parax-plan://<slug>/<plan_key>`；`parsePlanRef(ref)` 返回 `{slug, planKey}`。两段均遵循项目代号字符规则，拒绝本地绝对路径、空段、纯点段和额外路径段。POSIX 和 Win32 均可用 `basename` 取编号，用 `basename(dirname(ref))` 取项目代号 |
| Full text | 业务写者在同一事务内更新正文和索引。`refreshFts(projectDb, row)` 按来源表和主键先删后插；`deleteFts(projectDb, entityType, entityId)` 按这两个键撤下文档 |
| Soft delete | `softDeleteRow(projectDb, table, id, actorId, entityType?)` 限项目业务表，排除仅追加的测试凭证。仅对未删行同步设置更新和删除信息，并在同一事务撤下索引。来源默认取表名，撤索引失败时回滚行变更 |

## Scope

本机存储只包含上列 5 张账号表和 16 张项目表。两库都启用外键检查，项目与账号的关联由调用方按标识解析。正式方案引用供业务交接，内部关联使用 `plan_id`。工作稿、附件正文及当前工作树根目录的 `TODOS.md`、`DESIGN.md` 留在文件系统。业务查询、个人归属过滤、搜索展示与导出由各调用方负责。底座不迁移旧文件，不接入远程同步、登录服务或额外存储层。
