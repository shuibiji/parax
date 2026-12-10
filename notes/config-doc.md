# Config Contract

## Entry

Claude 的 `/parax:config` 和 Codex 的 `$parax-config` 在当前会话查看、设置或重置 ParaX 全局配置与当前项目的分支策略。读取实际调用中入口名后面的参数；不依赖宿主插值。不占用宿主的 `/config`，也不启动终端 `parax config` 的交互编辑器。

[模板](../skills/config/SKILL.md.tmpl) 不使用公共前言。宿主名称、运行时路径和 frontmatter 按[文档构建规则](scripts/host-docs.md#purpose)处理。两个 CLI 都在调用者的工作目录运行，保留原项目归属和环境。

终端 `parax config` 是独立入口：无参数时，stdin 与 stdout 都是 TTY 才打开批量编辑器，否则提示可用子命令并退出 1。编辑器选回原值时略过该项，取消任一项时放弃整批，不进入保存确认。确认后一次保存全部变更。有参数时直接运行子命令。

## Global settings

配置值均为字符串。直接命令接受表内六键；会话和终端菜单只展示五个公开项，标签、当前值与来源都取自 CLI 元数据。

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
| `branch configure <JSON object>` | 工作树内运行同一 CLI 的 `configure`，完整 JSON 经 stdin 送达并关闭，CLI 在同一次锁内合并中返回 `{changed,path,settings}`，其中 `settings` 是这次保存的项目设置。`changed:false` 表示无变化；参数或 JSON 错误报告 stderr 和退出码 2。 |

带参全局请求保留原 argv，包括多余参数、帮助和错误输入。由原 CLI 解释命令、键和值；逐个按数据传入，不把用户文本当作 shell 源码。项目入口只接受表中的两种形式，不转发 `--project`、`--slug` 或其他 action。

两套 CLI 复用 `lib/project-settings.ts` 的 `paraxStateRoot()`：状态根由现有解析器决定，默认在用户主目录的 `.parax`。全局 CLI 读写 `$STATE/config.json`，保存时只序列化已知键，旧的未知键随合法保存滤除。锁内将已读原文与待保存文本比较，内容相同时保留原文件和 inode。文件缺席时使用默认值；读取失败、JSON 损坏或已知键的值非法时报告错误，不覆盖原文件。项目 CLI 读写 `$STATE/projects/<slug>/config.json`，实际写入位置以回执的 `path` 为准。纯读取保留原文件字节，公共分支 CLI 优先使用 `--slug`，省略时沿用解析器的显式环境覆盖 `PARAX_PROJECT_SLUG`。两者都未指定时，从 `--project` 指定的目录推导项目代号；未传 `--project` 时沿用调用目录。`status`、`suggest`、`validate` 均不写 slug 缓存，只有 `configure` 可更新缓存。入口不自行拼写入路径，不直接改文件。

项目设置文件是带 `version: 1` 的 JSON 对象。校验字段、类型和值，接受紧凑排版、CRLF、不同键序和合法尾空白。纯读或等义补丁都保留原文；已有文件损坏时拒绝覆盖。已设项目命名策略时直接用项目值；需要继承时读取全局 `branch_naming_default`，文件或键缺席才用 `ask`，读取、解析或取值出错时报告错误。

显式 `branch configure` 至少要有一个项目字段，空对象 `{}` 退出 2。项目 patch 只交用户选中的字段：`base_branch`（按字面校验的 Git 分支名）、`branch_naming`（`mode` 为 `ask` 或 `smart`，可有 `pattern`）、`protected_branches`（完整的附加保护列表）。省略保留，顶层 `null` 清除覆盖，恢复继承、探测或内置策略。命名对象和列表都按整项替换；只改模式且用户要保留原 pattern 时须带上该 pattern。不要把生效的 status 对象或含内置项的 `protectedPatterns` 写回。

## Flow

```text
收到调用
  ├─ 带参数 → 直接处理对应命令，不再开菜单或确认
  │    ├─ 全局 → 原 CLI 处理帮助、参数和结果，不查 Git
  │    └─ 项目 → 仅 status / configure；configure 缺字段时退出 2，其他用法提示语法后结束
  └─ 无参数 → 读全局菜单元数据和当前项目 status
       → 在提问前向用户展示五个公开项的生效值与来源，以及仓内生效的分支策略
       ├─ 只看或禁止写入 → 展示后结束
       ├─ 子会话缺选择 → 展示后停下，不开菜单、不改设置
       └─ 交互会话可修改 → 宿主提问；工具缺席或确认未展示时，用文字等答
            ├─ 取消、未答或选择未齐 → 不写
            └─ 明确选齐 → 对所选一项调用对应写命令一次
项目命令 → 同一 Bash 块先判断当前 Git 工作树 → 仓内才调用 status 或 configure
写命令 → 只读时不执行；其余按实际退出码和回执说明结果
```

## Branches

| Condition | Handling |
|---|---|
| 无参数 | 从安装的全局模块读取 `currentInteractiveConfigSpecs()` 的五项 `{key,label,current,defaultValue,source,values}`；按返回值提供选项，不另列枚举表。仓内同时说明生效的命名模式、已有 pattern、base 与保护策略。先在用户可见的答复中列全，再提问，工具 stdout 不代替展示。 |
| 显式配置补丁为空或含未知字段 | `configure` 退出 2，不写项目设置。合法补丁按[命令表](#commands-and-storage)返回本次设置。 |
| 普通仓外或裸仓 | `git rev-parse --is-inside-work-tree` 未得到 `true`，不调用项目 CLI。菜单不列项目项；直接请求项目操作时提示进入工作树。直接与交互共用同一个含 Git 判断的 `configure` 命令块。 |
| Git 或某一侧读取出错 | 报告实际错误，停用依赖该结果的操作，保留另一侧已读信息。全局直达不受 Git 影响。 |
| 交互会话可以修改 | Claude 用可用的 AskUserQuestion（含同名 MCP 工具），Codex 用 `request_user_input`。按宿主容量分组提问；文字可补全值或完整列表。 |
| 子会话无参数 | `PARAX_SESSION_KIND=spawned` 时展示设置后停下，保留缺少的选择，不发题、不改设置。 |
| 交互会话工具缺席或调用失败且确认未展示 | 用文字给出相同选择并等答。已展示或送达情况未知时保持待答，不补发。 |
| 只读、禁止写入、取消、未答或缺少必要选择 | 不调用写命令，不设会话偏好。只读限制也适用于明确给出的写命令。 |
| 明确写入或重置 | 对所选键或字段写一次。全局看退出码，项目看实际 `changed`、`path`、`settings`。失败时保留原 stderr 和状态，不声称已写入或仍是原状，不自动重试。 |
