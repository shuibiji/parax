# DB Storage Contract

<!-- @fileoverview 约定本机单库的结构、连接、事务和项目隔离规则 -->

业务代码从 [lib/db](../lib/db/index.ts) 导入，向 `bun:sqlite` 同步入口传入绝对路径 `stateRoot`。状态根优先取 `PARAX_STATE_ROOT`，缺省为展开后的 `~/.parax`。[建表语句](../lib/db/schema.ts)定义 `PARAX_SCHEMA_VERSION = 2` 和 `PARAX_DDL`，共 22 表、292 列、20 个硬外键，不计 SQLite 内部表和 FTS5 影子表。

## Storage layout

| Location | Contents |
|---|---|
| `paraxDbPath(stateRoot)` | 唯一数据库 `<stateRoot>/parax.db`，存放全局记录、项目产物与全文索引 |
| Worktree root | `DESIGN.md`、`TODOS.md` 随 Git 工作树保存，直接读文件 |
| `projectStateDir(stateRoot, slug)` | `<stateRoot>/projects/<slug>/` 保存图片、设计文件、QA 证据和日志，表内只记定位信息 |
| Host and export | 宿主指令保留各自文件，单文档导出写到标准输出 |
| Local runtime | 缓存、临时稿、恢复现场、受管工作树和旧库底稿留盘；SQLite 自行维护 `-wal`、`-shm` |

`assertProjectSlug(slug)` 限单段英文字母、数字、点、下划线和短横线，拒绝空段、纯点段和路径。两个路径函数都只计算路径，拒绝相对状态根。

[业务行](../lib/db/types.ts)以 `AuditFields` 五列开头，依次为 `id`、`created_by`、`created_at`、`updated_by`、`updated_at`。15 张项目产物表的第六列均为 `project_id`，外键指向 `parax_projects.id`。成员表另有项目、用户两个外键，设备、用户配置和进度存档各有一个用户外键，均指向 `parax_users.id`。业务记录物理删除，设备身份单独登记。

| Global table | Columns | Purpose and constraints |
|---|---:|---|
| `parax_projects` | 11 | `slug` 唯一，主仓和镜像共同决定远端归属；`local_path` 允许 `NULL`，有值时非空且唯一 |
| `parax_project_members` | 7 | `(project_id, user_id)` 唯一，反向按用户、项目查找 |
| `parax_users` | 6 | 用户主键和用户名 |
| `parax_machines` | 12 | 按 `user_id` 查本机设备及运行环境 |
| `parax_user_configs` | 15 | 每用户一行。六项默认值依次为 `0`、`ask`、`1`、`1`、`enabled`、`0`，均非空；`careful_patterns` 默认空串，`explicit_keys_json` 默认 `[]` 且为数组，`max_concurrency` 为正整数，默认 4 |
| `parax_local_state` | 3 | `state_key` 为主键，另存 `state_value`、`updated_at`，只登记当前用户和设备两个身份键 |

| Project table | Columns | Purpose and constraints |
|---|---:|---|
| `parax_plans` | 35 | `(project_id, plan_key)` 唯一；章节缺席用 `NULL`，空正文用空串 |
| `parax_plan_restores` | 11 | `plan_id` 必填，保留捕获时的原文 |
| `parax_plan_directions` | 14 | 仅 `status = 'active'` 时按项目、日期、功能代号唯一，允许同一方向多次归档 |
| `parax_cases` | 8 | 每个 `(project_id, plan_id)` 一条用例集 |
| `parax_phase_tasks` | 21 | `(run_id, task_order)` 唯一；`empty-run` 序号为 0，`task` 序号为正 |
| `parax_learnings` | 14 | 主题可重复，文件清单可空，`is_trusted` 默认 0 |
| `parax_decisions` | 19 | 按项目、范围和决策时间查找；`idx_decisions_supersedes` 按项目反查非空前件，清理时保留被引用的决定 |
| `parax_reviews` | 14 | 按项目、分支和类别查找；`spec-review` 的状态、分支、提交可空 |
| `parax_test_plans` | 11 | 按项目和分支查找，保存来源、仓库、日期与正文 |
| `parax_test_evidence` | 15 | 仅追加，显式写脱敏标记；按项目、分支和标签取 `rowid` 最大的记录再判断结果 |
| `parax_designs` | 15 | `taste` 每项目一条；`audit` 按项目、运行键和域名唯一；其余六类按项目、类别和运行键唯一。除 `taste` 外运行键必填，`audit` 还需域名 |
| `parax_qa_runs` | 18 | 运行标识作主键，提交和 `source_dirty` 必填，后者取 0 或 1；未写报告为 `NULL` |
| `parax_project_configs` | 12 | 每项目一条配置，分支命名模式可空 |
| `parax_context_checkpoints` | 14 | 按项目、`user_id`、存档键唯一，查询与搜索均限本人 |
| `parax_assets` | 11 | 记录本机相对路径、媒体类型、字节数和所属记录，允许同名文件 |
| `parax_search_fts` | 6 | FTS5 虚表。前三列 `project_id`、`source_table`、`source_id` 均为 `UNINDEXED`，仅索引 `title`、`content`、`tags` |

## Connection flow

```mermaid
flowchart TD
    A[Absolute state root] --> B{Read only?}
    B -->|Yes| C{Database exists?}
    C -->|Missing| L{Legacy database present?}
    L -->|Access error| R[Propagate error without creating a database]
    L -->|No| D[Return null]
    L -->|Yes| A1[Request an authorized write for migration]
    C -->|Yes| E[Standard read-only connection and version check]
    E -->|Read-only directory and no WAL| F[Immutable URI and version check]
    E -->|Supported| Q[Read callback]
    F -->|Supported| Q
    B -->|No| M{Migration needed?}
    M -->|Access error| R
    M -->|Yes| T[Preflight, build temporary database, check and rename]
    T -->|Error| Y[Stop without creating an empty database]
    T -->|Success| G[Open or create private database]
    M -->|No| G
    G --> H{BEGIN IMMEDIATE and check version}
    H -->|Zero| K[Create schema and set version 2]
    H -->|Current| I[Commit and enable WAL, NORMAL, foreign keys]
    K --> I
    I --> W[Write callback]
    E -->|Newer| X[Reject]
    F -->|Newer| X
    H -->|Other| X
    Q --> Z[Close connection]
    W --> Z
    X --> Z
```

| Branch | Behavior |
|---|---|
| Cold read | `withParaxDbReadOnly(stateRoot, fn)` 遇正式库 `ENOENT` 时检查旧库。新旧库都缺席才返回 `null`，跳过回调，不建目录、数据库、身份或缓存。旧文本文件不读不删。其他文件错误原样抛出 |
| Legacy discovery | 正式库缺席时，读写共用 [legacyDatabases](../lib/db/migrate.ts) 探测 `account.db` 和 `projects/<slug>/index.db`。旧库文件路径遇 `ENOENT` 或 `ENOTDIR` 视为缺席，遇 `EACCES` 等访问错误原样抛出，停止建库和迁入 |
| Legacy read | 检出旧库时，`withParaxDbReadOnly` 报错提示先授权写入以迁入旧库，不建库、不迁移。迁入前的[项目代号匹配](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug)只读旧账号库中的远端归属 |
| Read | 先以 `readonly: true` 连接，`busy_timeout=10000`、`foreign_keys=ON`。即使打开时没有日志，也按标准 WAL 规则读取并发提交，不切换日志模式、不回填路径 |
| Read-only directory | 仅当打开后的版本查询等初始化操作遇 `SQLITE_READONLY_DIRECTORY` 且没有 `-wal` 时，关闭原连接，用 `immutable=1` 文件 URI 重开，应用相同的只读设置和版本门。回调只执行一次 |
| Migration | `withParaxDb` 打开或创建正式库前调用 [migrateLegacyDatabasesIfNeeded](../lib/db/migrate.ts)。正式库优先；新旧库都缺席时直接初始化。只有旧库时先取迁移锁，缺账号库则报错。预检通过后在 `DELETE` 模式的临时库搬运记录、补齐成员、重建全文索引，核对外键并写入版本 2，关闭后原子改名。旧库原样保留；失败原样抛错，不创建空正式库 |
| Write | `withParaxDb(stateRoot, fn)` 新目录 `0700`，新文件 `0600`。设置 `busy_timeout=10000`，在 `BEGIN IMMEDIATE` 取得写锁后检查版本，提交后启用 `journal_mode=WAL`、`synchronous=NORMAL` 和 `foreign_keys=ON`。切换 WAL 遇 `SQLITE_BUSY` 每隔 10 毫秒重试，预算 5 秒，其余错误原样抛出 |
| Version | 读写均拒绝高于目标的 `user_version`。写事务仅在版本为 0 时执行 DDL 并写入版本 2，失败回滚；版本 2 跳过建表，未知旧版本报错，保留原结构和版本 |
| Close | 连接仅在同步回调内有效，正常返回和异常退出都在 `finally` 关闭 |

## Transactions and records

```mermaid
flowchart TD
    A[Planning operation] --> B{Read only?}
    B -->|Yes| R[Deferred snapshot: project and current user]
    R -->|Found| Q[Read project records]
    R -->|Missing| N[Return null]
    B -->|No| W[BEGIN IMMEDIATE]
    W --> I[Resolve identity and project]
    I -->|New| M[Insert project and initiating member]
    I -->|Existing| P[Keep membership and fill missing main path if supplied]
    M --> T[Write records and index on the same connection]
    P --> T
    T -->|Success| C[COMMIT]
    T -->|Uncaught error| X[ROLLBACK]
```

| Branch | Behavior |
|---|---|
| Transaction | `withTransaction(db, fn)` 按连接记深度，外层用 `BEGIN IMMEDIATE`，嵌套用 `SAVEPOINT`。内层失败回滚并释放当前保存点，外层捕获后可继续；错误传到顶层时整批回滚 |
| Audit | `utcNow()` 返回带毫秒的 UTC 时间，`newId()` 分配 UUIDv4，`newAuditFields(actorId, now)` 生成主键和四列创建、修改信息 |
| Identity | `ensureLocalIdentity(db)` 复用 `current_user_id`、`current_machine_id`。首次在同一事务写入用户、设备和两条 KV，返回 `{userId, machineId}`。用户名依次取 `USER`、`USERNAME` 或 `local`，版本缺失或为空记为 `unknown` |
| Project | `findProject(db, slug)` 纯读，缺席返回 `null`。`ensureProject(db, input)` 校验代号并在同一事务确认远端归属。新项目登记发起人为成员，复用项目保留原成员。省略主仓或镜像时保留对应地址，首次缺省为 `NULL` 和 `[]` |
| Local path | 调用方仅在授权写入时传主仓绝对路径 `localPath`，受管临时树省略该值。拒绝空串、纯空白与相对路径。新项目可留空，已有项目只在 `local_path IS NULL` 且传入路径时同连接回填，已有路径保持原值 |
| Remote ownership | `normalizeGitRemote(raw)` 去协议、用户信息和 `.git` 后缀，主机名小写，路径保留大小写，SSH 简写分隔符转为斜杠，保留端口。一次查询检查其他项目的主仓和镜像，按输入顺序报首个冲突 |
| Project records | `findProjectRowById(db, table, projectId, id)` 仅接受上述 15 张项目产物表，按项目和主键查询，缺席返回 `null`。成员表、全局表和全文索引均排除 |
| Planning | [规划入口](../lib/plan-artifact.ts)的 `writePlanning` 与 `readPlanning` 均传 `(db, projectId, userId)`。写入时身份、项目、成员、方案和索引共用一次事务；读取时用同一只读快照。按项目取前件、修订原行及定位附图，未命中修订目标时不写索引 |
| Plan reference | `formatPlanRef(slug, planKey)` 生成 `parax-plan://<slug>/<plan_key>`，`parsePlanRef(ref)` 返回 `{slug, planKey}`。两段均遵循项目代号字符规则。POSIX 和 Win32 均可用 `basename` 取编号，用 `basename(dirname(ref))` 取项目代号 |
| Full text | 正文和索引同事务维护。`deleteFts(db, projectId, sourceTable, sourceId)` 按三列撤下记录；`refreshFts(db, row)` 按同一组键先删后插，检索时同样限定项目 |
