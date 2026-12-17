# Config Contract

## Entry

Claude 的 `/parax:config` 和 Codex 的 `$parax-config` 在当前会话查看、设置或重置 ParaX 全局配置与当前项目的分支策略。读取实际调用中入口名后面的参数；不依赖宿主插值。不占用宿主的 `/config`，也不启动终端 `parax config` 的交互编辑器。

[模板](../skills/config/SKILL.md.tmpl) 不使用公共前言。宿主名称、运行时路径和 frontmatter 按[文档构建规则](scripts/host-docs.md#purpose)处理。两个 CLI 都在调用者的工作目录运行，保留原项目归属和环境。

终端 `parax config` 是独立入口：无参数时，stdin 与 stdout 都是 TTY 才打开批量编辑器，否则提示可用子命令并退出 1。编辑器选回原值时略过该项，取消任一项时放弃整批，不进入保存确认。确认后一次保存全部变更。有参数时直接运行子命令。

## Global settings

CLI 配置值均为字符串。直接命令接受表内六键；会话和终端菜单只展示五个公开项，标签、当前值与来源都取自 CLI 元数据。

| Key | Default | Accepted values | Menu |
|---|---|---|---|
| `routing_declined` | `false` | `true`, `false` | Hidden |
| `branch_naming_default` | `ask` | `ask`, `smart` | Public |
| `update_check` | `true` | `true`, `false` | Public |
| `claude_api_recovery` | `true` | `true`, `false` | Public |
| `codex_reviews` | `enabled` | `enabled`, `disabled` | Public |
| `skip_eng_review` | `false` | `true`, `false` | Public |

## Commands and storage

| Input | CLI and result |
|---|---|
| `list` / `defaults` | `bin/parax-config.ts` 返回六项 `{key,value,source}` / `{key,value}`；`source` 为 `set` 或 `default`。 |
| `get KEY` / `is-set KEY` | 原样返回生效值或显式设置标记；`false` 也是成功（退出 0）。 |
| `set KEY VALUE` / `reset KEY` | 设置一个显式值，或删除该键覆盖、恢复默认。成功可无 stdout，以退出 0 为准。直接调用支持全部六键，包括 `routing_declined`。 |
| `branch status` | 工作树内运行 `bin/parax-branch-policy.ts status`，读取 `{current,detached,base,protected,protectedPatterns,naming}`。退出 0 表示 base 已知；退出 3 且有 JSON 时保留已知字段，说明 base 未知。内置或附加保护规则命中时 `protected` 仍为 `true`。Git 当前分支查询失败时返回实际错误，成功且分支名为空才记作 detached。 |
| `branch configure <JSON object>` | 工作树内运行同一 CLI 的 `configure`，完整 JSON 经 stdin 送达并关闭，CLI 在同一写事务内合并后返回 `{changed,path,settings}`，其中 `settings` 是这次保存的项目设置。`changed:false` 表示无变化；参数或 JSON 错误报告 stderr 和退出码 2。 |

带参全局请求保留原 argv，包括多余参数、帮助和错误输入。由原 CLI 解释命令、键和值；逐个按数据传入，不把用户文本当作 shell 源码。项目入口只接受表中的两种形式，不转发 `--project`、`--slug` 或其他 action。

两套 CLI 复用 `paraxStateRoot(env)`，非空 `PARAX_STATE_ROOT` 必须是绝对路径，空串或缺席时使用 `$HOME/.parax`。连接与身份由[单库底座](db-storage-doc.md#transactions-and-records)管理。冷读不建库、不登记身份。缺库或缺有效行时用默认值，读写错误按实际原因报告，损坏的库保留原状。配置只从 `<stateRoot>/parax.db` 读取。

`parax_local_state` 的 `current_user_id` 键指向当前用户。`parax_user_configs` 每个用户最多一行，共 15 列：五列审计字段、`user_id`、六个带取值约束的非空开关、`careful_patterns`（默认空串）、`explicit_keys_json`（默认 `[]`）和 `max_concurrency`（正整数，默认 4）。CLI 只开放表中的六键及独立的附加规则命令。

`explicit_keys_json` 记录显式设置的数据库列名。`claude_api_recovery` 对应 `api_recovery_enabled`，`codex_reviews` 对应 `external_reviews`，其余四键同名。布尔值存 0 或 1，命名和外审偏好存文本。`set` 写实际值并加入列名，值与默认值相同也记作 `set`。`reset` 写回表中对应的真实默认值，只移除该列名；尚无配置行时保持缺席。`list`、`is-set` 和菜单按列名是否在数组内判断来源。批量写入先校验全部输入，在同一事务内合并选中列与显式键，一次插入或更新，值和来源都相同时保留更新时间。

恢复 Hook 和 worker 按传入环境读取开关，读取失败时停用恢复。worker 监听状态根下的 `parax.db` 与 `parax.db-wal`，任一发生变更就重读开关。关闭时移除当前进程持有的等待会话，恢复中的进程不再发起下一次重试。轮询会话时不查库。

`parax config careful-patterns <get|set|clear> <--global|--project>` 独立于六键和菜单。必须指定一个范围：`--global` 选当前用户，`--project` 按工作目录定位当前项目，身份未知时报错。`get` 原样输出该范围的 `careful_patterns`，缺席输出空串；`set` 从 stdin 读到 EOF，保留换行并整段替换；`clear` 写入空串。匹配规则见 [Careful](careful-doc.md#additive-patterns)。

分支 CLI 优先使用 `--slug`，省略时按[项目识别顺序](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug)从 `--project` 指定目录或调用目录推导。`status`、`suggest`、`validate` 不写缓存，`configure` 可更新缓存。首次写项目配置时按代号在 `parax_projects` 登记项目，选定目录有远端时记录最外层 origin。已有项目沿用原标识和远端。按 `project_id` 在单库读写 `parax_project_configs`。已认仓的授权写入从 Git 工作树列表取首个非裸仓路径，在同一连接、同一事务内先向 `ensureProject` 传 `localPath`，再更新配置。已有项目只补空的 `local_path`，已有路径保持原值；纯读和受管临时树不回填。按原始调用目录和受管目录的实际路径判断归属，Windows 下忽略目录名大小写。嵌套 Git 仓库都没有 origin 时，从最外层 Git 仓库取主仓路径。当前 origin 与已登记的主仓或镜像均不匹配时，省略主仓路径。Windows 缓存键统一盘符、大小写与路径分隔符后按 URI 组件编码，区分目录分隔符与原有下划线。已设项目命名时用项目值；需继承时才读取全局 `branch_naming_default`，缺值用 `ask`，非法值报错。

分支回执 `path` 指 `parax.db`，`settings` 只含 `version: 1` 和有效分支设置。`base_branch`、`branch_naming_mode`、`branch_naming_pattern` 清除后为 `NULL`，`protected_branches_json` 只存去重后的附加列表，空列表存 `[]`，回执省略空列表。等义补丁返回 `changed:false` 并保留更新时间。`readProjectNoTestBootstrap` 缺值返回 `false`，`setProjectNoTestBootstrap` 用 `true` 记录拒绝、`false` 撤销。分支、拒绝标记和附加规则各自局部更新。

显式 `branch configure` 至少要有一个项目字段，空对象 `{}` 退出 2。项目 patch 只交用户选中的字段：`base_branch`（按字面校验的 Git 分支名）、`branch_naming`（`mode` 为 `ask` 或 `smart`，可有 `pattern`）、`protected_branches`（完整的附加保护列表）。省略保留，顶层 `null` 清除覆盖，恢复继承、探测或内置策略。命名对象和列表都按整项替换；只改模式且用户要保留原 pattern 时须带上该 pattern。不要把生效的 status 对象或含内置项的 `protectedPatterns` 写回。

## Flow

```text
收到调用
  ├─ 带参数 → 直接处理对应命令，不再开菜单或确认
  │    ├─ careful-patterns → 按范围读取、整段替换或清空附加规则
  │    ├─ 全局 → 原 CLI 处理帮助、参数和结果；set / reset 同步更新列值和显式列名，不查 Git
  │    └─ 项目 → 仅 status / configure；configure 缺字段时退出 2，其他用法提示语法后结束
  └─ 无参数 → 读全局菜单元数据和当前项目 status
       → 在提问前向用户展示五个公开项的生效值与来源，以及仓内生效的分支策略
       ├─ 只看或禁止写入 → 展示后结束
       ├─ 子会话缺选择 → 展示后停下，不开菜单、不改设置
       └─ 交互会话可修改 → 宿主提问；工具缺席或确认未展示时，用文字等答
            ├─ 取消、未答或选择未齐 → 不写
            └─ 明确选齐 → 对所选一项调用对应写命令一次
项目命令 → 同一 Bash 块先判断当前 Git 工作树 → 仓内才调用 status 或 configure
  ├─ 只读 → 不建库、不建行、不回填主仓路径
  └─ 授权写 → 同事务登记项目、按需补主仓路径、合并配置
写命令 → 只读时不执行；其余按实际退出码和回执说明结果
```

## Branches

| Condition | Handling |
|---|---|
| 无参数 | 从安装的全局模块读取 `currentInteractiveConfigSpecs()` 的五项 `{key,label,current,defaultValue,source,values}`；按返回值提供选项，不另列枚举表。仓内同时说明生效的命名模式、已有 pattern、base 与保护策略。先在用户可见的答复中列全，再提问，工具 stdout 不代替展示。 |
| 全局设置与重置 | 按[存储约定](#commands-and-storage)更新单个显式列名，保留其他键和附加规则。 |
| 项目配置写入 | 新项目登记，已有项目仅补缺失的主仓路径；受管临时树或远端不匹配时省略路径。需补主仓路径时，Git 工作树查询失败则报告原错，回滚这次写入。 |
| 附加规则 | 独立命令按[命令与存储](#commands-and-storage)处理，范围缺失或冲突时退出 1。 |
| 显式配置补丁为空或含未知字段 | `configure` 退出 2，不写项目设置。合法补丁按[命令表](#commands-and-storage)返回本次设置。 |
| 普通仓外或裸仓 | `git rev-parse --is-inside-work-tree` 未得到 `true`，不调用项目 CLI。菜单不列项目项；直接请求项目操作时提示进入工作树。直接与交互共用同一个含 Git 判断的 `configure` 命令块。 |
| Git 或某一侧读取出错 | 报告实际错误，停用依赖该结果的操作，保留另一侧已读信息。全局直达不受 Git 影响。 |
| 交互会话可以修改 | Claude 用可用的 AskUserQuestion（含同名 MCP 工具），Codex 用 `request_user_input`，AGY 用 `ask_question`。按宿主容量分组提问；文字可补全值或完整列表。 |
| 子会话无参数 | `PARAX_SESSION_KIND=spawned` 时展示设置后停下，保留缺少的选择，不发题、不改设置。 |
| 交互会话工具缺席或调用失败且确认未展示 | 用文字给出相同选择并等答。已展示或送达情况未知时保持待答，不补发。 |
| 只读、禁止写入、取消、未答或缺少必要选择 | 不调用写命令，不设会话偏好。只读限制也适用于明确给出的写命令。 |
| 明确写入或重置 | 对所选键或字段写一次。全局看退出码，项目看实际 `changed`、`path`、`settings`。失败时保留原 stderr 和状态，不声称已写入或仍是原状，不自动重试。 |
