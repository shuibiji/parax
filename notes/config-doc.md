# Config Contract

## Entry

Claude 的 `/parax:config`、Codex 的 `$parax-config` 和 AGY 的 `/parax-config` 在当前会话调用子命令，管理全局偏好、跨家复核、并发上限与当前项目的分支策略、附加规则和测试初始化偏好。读取实际调用中入口名后面的参数；不依赖宿主插值。不占用宿主的 `/config`，也不启动终端 `parax config` 的交互编辑器。

[模板](../skills/config/SKILL.md.tmpl) 不使用公共前言。宿主名称、运行时路径和 frontmatter 按[文档构建规则](scripts/host-docs.md#purpose)处理。各命令都在调用者的工作目录运行，保留原项目归属和环境。

终端 `parax config` 有参数时直接运行子命令。无参数时，stdin 与 stdout 都是 TTY 才打开 Clack 编辑器，否则提示可用子命令并退出 1。

1. `Local tools`：逐家查 `--version`，展示安装状态和版本。未安装或执行失败时标明原因，不查登录、不落库。`show` 另列模型和档位。
2. `Cross-host review`：列出三家复核路由。模型和档位分别跟随或从清单手选，档位从低到高排列，无档位时略过该题。
3. `Global settings`：七键及来源、全局附加规则条数、并发上限。`Skip engineering review prompts & Dashboard gate` 只略过手动建议与 Dashboard 门槛，Autoplan 仍做工程评审。
4. `Current project`：仅在 Git 工作树中列出第 12 至 17 项。仓外和裸仓隐藏整块和 `Project` 组。

按 `Global / Routes / Project / Refresh` 分组选改。Clack 多行输入保留规则原文。选择原值、无变更、未确认或任一步按 Esc 时零写入。`Changes` 一次确认，`saveChanges` 在同一连接、同一事务内依次处理刷新、路由、全局七键及规则、项目和并发。三个独立项目写入口各自开事务，共用 `mergeProjectSettings` 读取一行、合并选中列、保存一次。任一写入失败整批回滚。

## Global settings

[配置清单](../bin/parax-config.ts) `CONFIG_ITEMS` 的顺序决定编号、范围、标签、选项和动作。共 18 项，含 9 项全局设置、3 条路由和 6 项项目设置。第 1 至 6 项和第 18 项分别取自[设置库](../lib/config/settings.ts)的 `CONFIG_SETTINGS` 和 `MONITOR_SETTING`。设置库据此生成 `CONFIG_KEYS`，只有这七项映射到用户配置列。`list`、`defaults` 和 `show.settings` 都只列这七键。增删配置时同步清单、读写、下表及[独立合同预期](../test/config-skill-contract.test.ts)，由[业务列测试](../test/config.test.ts)核对实际表列与宿主。

| ID | Key | Default / source | Choices / action |
|---|---|---|---|
| 1 | `routing_declined` | `false` | `true`, `false` |
| 2 | `branch_naming_default` | `ask` | `ask`, `smart` |
| 3 | `update_check` | `true` | `true`, `false` |
| 4 | `claude_api_recovery` | `true` | `true`, `false` |
| 5 | `codex_reviews` | `enabled` | `enabled`, `disabled` |
| 6 | `skip_eng_review` | `false` | `true`, `false` |
| 7 | `global.careful_patterns` | 内置加全局，显示条数 | `careful-patterns` 指定 `--global` |
| 8 | `max_concurrency` | 4 | 1/2/4/8 或自定正整数 |
| 9 | `review codex` | Claude | 另两家或 `--reset` |
| 10 | `review claude` | Codex | 另两家或 `--reset` |
| 11 | `review agy` | Codex | 另两家或 `--reset` |
| 12 | `base_branch` | `auto` 或 `override` | 单选本地分支、手填或清除 |
| 13 | `branch_naming_mode` | `follow global` 或 `override` | `ask`、`smart` 或恢复继承 |
| 14 | `branch_naming_pattern` | `unset` 或 `override` | 设置或清除格式 |
| 15 | `protected_branches` | 内置加附加，另保护生效基线 | 多选附加分支、填通配模式或清空 |
| 16 | `no_test_bootstrap` | 默认 `false`，拒绝后 `true` | `audit bootstrap-decline` 或 `audit bootstrap-clear` |
| 17 | `project.careful_patterns` | 内置和全局规则再加项目规则，显示本项目条数 | `careful-patterns` 指定 `--project` |
| 18 | `monitor_enabled` | `false` | `true`, `false` |

第 18 项 `monitor_enabled` 默认关闭。运行 `parax config set monitor_enabled true` 后，受管批次可在 tmux 中自动打开监视器，已启动的主步可打开只读日志 viewer。批次完成或取消时收窗，失败或阻塞时留窗。原生 Windows 或无 tmux 时任务照常在后台运行。手动执行 `parax monitor [--batch <id>]` 不受开关影响。它是 [14 项公共命令](orchestration-doc.md#entry-points)之一，具体分屏条件见[窗格生命周期](orchestration-doc.md#monitor-and-log-viewers)。

## Chat

`currentConfigMenuSpecs()` 仅读当前环境，按清单原序（1 至 18）给出 `number`、`key`、`scope`、`label`、`current`、`source`、`values`、`action`。全局枚举另带默认值，路由区分目标、手选和跟随。项目用 `deriveSlug(cwd, false, env)` 取本次代号，登记查询走只读快照。第 16 项的 `slug` 作为 `PARAX_PROJECT_SLUG` 传给 `bin/parax-design.ts`。快照读取原始覆盖和生效值，命名即使与全局相同也按原列判来源。规则计数忽略空白行和首字符为 `#` 的行。

- 完整命令直接执行。自然语言或 `<编号|键名> <值>` 只映射唯一明确的闭集动作，参数按数据传给 argv 或 stdin，不求值、不重试、不弹窗。
- 裸编号、键名或 `review H` 仅在 Skill 层识别。只问该项一次。Claude 用 `AskUserQuestion`（含 MCP，至多四项），Codex 用 `request_user_input`，AGY 用 `ask_question`。并发用四个预设加宿主自带输入。路由手选模型和档位须一次给齐，不连问。
- 空参零弹窗，分组列出 18 项的编号、现值、来源和选项。三个标题各占一行：`[Global]`（1 至 8、18）、`[Routes]`（9 至 11）、`[Project]`（12 至 17）。仓内另读 `branch status` 展示生效策略。交互可写时以文字提示收尾：回 `<编号|键名> <值>` 直接改，或只回 `<编号|键名>` 弹那 1 项选项。受管 `spawned` 和只读场景仅展示。

候选按需用固定参数 `git for-each-ref --format=%(refname:lstrip=2) refs/heads` 查询，不访问远端，游离 HEAD 照列，空仓可手输或清除。保护项保留已有通配模式和非本地附加项，内置只读。13 和 14 合成一个 `branch_naming`：单改保留另一项，只设格式用当前有效模式，清格式保留模式，整项 `null` 才恢复继承。

## Commands and storage

3.1 配置中心的 `parax config` 共 11 个子命令：`get`、`set`、`reset`、`list`、`defaults`、`is-set`、`careful-patterns`、`show`、`review`、`refresh`、`concurrency`。H 代表宿主，T 代表复核工具，取值均为 `claude`、`codex`、`agy`。[设置库](../lib/config/settings.ts)的 `publicKey` 将列名转为公开键，两组键名互通：`claude_api_recovery` 与 `api_recovery_enabled`、`codex_reviews` 与 `external_reviews`。每组共用一列、一个显式设置标记，列表各占一项。项目分支操作由独立 CLI 处理。

| Input | CLI and result |
|---|---|
| `list` / `defaults` | `bin/parax-config.ts` 返回七项 `{key,value,source}` / `{key,value}`；`source` 为 `set` 或 `default`。 |
| `get KEY` / `is-set KEY` | 原样返回生效值或显式设置标记；`false` 也是成功（退出 0）。 |
| `set KEY VALUE` / `reset KEY` | 设置一个显式值，或删除该键覆盖、恢复默认。成功可无 stdout，以退出 0 为准。直接调用支持全部七键，包括 `routing_declined`。 |
| `careful-patterns` | 按下文的全局或项目范围读取、设置或清空附加规则。 |
| `show [--agent H] [--json]` | 只读展示实时工具状态、已存清单、三行复核、全局设置与并发上限。过滤只收窄工具与宿主行。文本和 JSON 区分推荐项、跟随和手选，工具实时值未知时保留未知。 |
| `review H T` / `review H --reset` | 仅切到目标 T 或恢复宿主 H 的静态目标，两项均跟随。 |
| `review H T M [E]` / `review H T --effort E` | 指定目标模型 M，可同时指定档位 E；单独指定档位时用 T 的推荐模型定位档位，运行时省略模型。只改 H 的复核选择。 |
| `refresh [H\|all]` | 刷新单家或全部清单，省略范围等同 `all`。 |
| `concurrency [N]` | 省略 N 时只读并打印当前上限，缺省为 4；指定 N 时接受正整数，更新当前用户的 `max_concurrency` 和修改信息，保留其余偏好和 `explicit_keys_json`。 |
| `branch status` | 工作树内运行 `bin/parax-branch-policy.ts status`，读取 `{current,detached,base,protected,protectedPatterns,naming}`。退出 0 表示 base 已知；退出 3 且有 JSON 时保留已知字段，说明 base 未知。内置或附加保护规则命中时 `protected` 仍为 `true`。Git 当前分支查询失败时返回实际错误，成功且分支名为空才记作 detached。 |
| `branch configure <JSON object>` | 工作树内运行同一 CLI 的 `configure`，完整 JSON 经 stdin 送达并关闭，CLI 在同一写事务内合并后返回 `{changed,path,settings}`，其中 `settings` 是这次保存的项目设置。`changed:false` 表示无变化；参数或 JSON 错误报告 stderr 和退出码 2。 |

完整全局命令保留原 argv，包括多余参数、帮助和错误输入。由原 CLI 解释命令、键和值；逐个按数据传入，不把用户文本当作 shell 源码。`branch` 只接受表中的两种形式，不转发 `--project`、`--slug` 或其他 action。

两套 CLI 复用 `paraxStateRoot(env)`，非空 `PARAX_STATE_ROOT` 必须是绝对路径，空串或缺席时使用 `$HOME/.parax`。连接与身份由[单库底座](db-storage-doc.md#transactions-and-records)管理。冷读不建库、不登记身份。缺库或缺有效行时用默认值。读写错误按实际原因报告，损坏的库保留原状。配置只从 `<stateRoot>/parax.db` 读取。

`parax_local_state` 的 `current_user_id` 键指向当前用户。`parax_user_configs` 每个用户最多一行，共 16 列：五列审计字段、`user_id`、六个带取值约束的非空开关、`careful_patterns`（默认空串）、`explicit_keys_json`（默认 `[]`）、`max_concurrency`（正整数，默认 4）和 `monitor_enabled`（0 或 1，默认 0）。[设置库](../lib/config/settings.ts)的 `validatedSettings` 校验该行的七个配置值。只读 v2、v3、v4 的旧行时缺少监控列，按 `false` 读取；已存标志值非法时仍报错。并发上限独立于七键，缺库或当前用户缺配置行时取 [DEFAULT_MAX_CONCURRENCY](../lib/orchestrator/runtime-types.ts)（4）。

`explicit_keys_json` 记录显式设置的数据库列名。`claude_api_recovery` 对应 `api_recovery_enabled`，`codex_reviews` 对应 `external_reviews`，其余五键与列同名。`explicitValue` 优先按公开键取值，找不到时再按列名取值。布尔值存 0 或 1，命名和外审偏好存文本。`set` 写实际值并加入列名，值与默认值相同也记作 `set`。`reset` 写回表中对应的真实默认值，只移除该列名；尚无配置行时保持缺席。`list`、`is-set` 和菜单按列名是否在数组内判断来源。批量写入先校验全部输入，在同一事务内合并选中列与显式键，一次插入或更新，值和来源都相同时保留更新时间。

恢复 Hook 和 worker 通过[设置库](../lib/config/settings.ts)的 `getConfigValue` 按传入环境读取开关，读取失败时停用恢复。worker 监听状态根下的 `parax.db` 与 `parax.db-wal`，任一发生变更就重读开关。关闭时移除当前进程持有的等待会话，恢复中的进程不再发起下一次重试。轮询会话时不查库。

`parax config careful-patterns <get|set|clear> <--global|--project>` 独立于七键。必须指定一个范围：`--global` 选当前用户，`--project` 按工作目录定位当前项目，身份未知时报错。`get` 原样输出该范围的 `careful_patterns`，缺席输出空串；`set` 从 stdin 读到 EOF，保留换行并整段替换；`clear` 写入空串。匹配规则见 [Careful](careful-doc.md#additive-patterns)。

分支 CLI 优先使用 `--slug`，省略时按[项目识别顺序](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug)从 `--project` 指定目录或调用目录推导。`status`、`suggest`、`validate` 不写缓存，`configure` 可更新缓存。首次写项目配置时按代号在 `parax_projects` 登记项目，选定目录有远端时记录最外层 origin。已有项目沿用原标识和远端。按 `project_id` 在单库读写 `parax_project_configs`。已认仓的授权写入从 Git 工作树列表取首个非裸仓路径，在同一连接、同一事务内先向 `ensureProject` 传 `localPath`，再更新配置。已有项目只补空的 `local_path`，已有路径保持原值；纯读和受管临时树不回填。按原始调用目录和受管目录的实际路径判断归属，Windows 下忽略目录名大小写。嵌套 Git 仓库都没有 origin 时，从最外层 Git 仓库取主仓路径。当前 origin 与已登记的主仓或镜像均不匹配时，省略主仓路径。Windows 缓存键统一盘符、大小写与路径分隔符后按 URI 组件编码，区分目录分隔符与原有下划线。已设项目命名时用项目值；需继承时才读取全局 `branch_naming_default`，缺值用 `ask`，非法值报错。

分支回执 `path` 指 `parax.db`，`settings` 只含 `version: 1` 和有效分支设置。`base_branch`、`branch_naming_mode`、`branch_naming_pattern` 清除后为 `NULL`，`protected_branches_json` 只存去重后的附加列表，空列表存 `[]`，回执省略空列表。等义补丁返回 `changed:false` 并保留更新时间。`readProjectNoTestBootstrap` 缺值返回 `false`，`setProjectNoTestBootstrap` 用 `true` 记录拒绝、`false` 撤销。分支、拒绝标记和附加规则各自局部更新。

显式 `branch configure` 至少要有一个项目字段，空对象 `{}` 退出 2。项目 patch 只交用户选中的字段：`base_branch`（按字面校验的 Git 分支名）、`branch_naming`（`mode` 为 `ask` 或 `smart`，可有 `pattern`）、`protected_branches`（完整的附加保护列表）。省略保留，顶层 `null` 清除覆盖，恢复继承、探测或内置策略。命名对象和列表都按整项替换；只改模式且用户要保留原 pattern 时须带上该 pattern。不要把生效的 status 对象或含内置项的 `protectedPatterns` 写回。

## Review routing

[三张字典表](db-storage-doc.md#review-dictionary)共用本机单库，均无 `machine_id`，不存工具安装状态、版本或任务分工。冷库的 `parax_agents` 可以为空，首次保存复核路由或刷新清单后才按宿主写入三行，模型只归工具，档位只归模型。`is_default = 1` 标记清单推荐项，跟随时由工具实时决定生效值。`review_model_manual` 和 `review_effort_manual` 仅供程序判断，界面展示跟随或手选。

[路由读写](../lib/agents/routes.ts)复用[宿主列表和默认映射](../lib/agents/driver.ts)。缺库、只读 v2 或 v3 至 v5 的字典仍为空时，Claude 和 AGY 找 Codex，Codex 找 Claude，两位均为 0。读配置不建库、不升级、不写身份键、不拉清单。模型和档位分别按单次显式参数（`-m`、`--xhigh`）、手选、跟随的顺序取值。跟随时省略对应参数，兼容 `cc-switch`，薄壳和驱动均不补 `medium` 或 `high`。无独立档位的模型允许零条档位记录，`review_effort_id = NULL` 时恒省略档位。

| Model / effort | Driver arguments |
|---|---|
| `0/0` | 两项都省略 |
| `1/0` | 只传模型代码 |
| `0/1` | 只传档位名 |
| `1/1` | 同时传模型代码和档位名 |

自动调用先读 `external_reviews`，`disabled` 时不外呼。显式 `/parax:codex` 的 `PARAX_CODEX_EXPLICIT=1` 仅绕过此开关。三家原生 Hook 和 Codex `$imagegen` 独立于文本外审开关。每次预检锁定一个目标，多阶段复用，失败按消费方合同处理，不级联第三家。

| Guard | Handling |
|---|---|
| Write | 同一写事务内核实宿主、目标与模型归属。模型的 `agent_id` 必须匹配目标且与宿主 `id` 不同；非空档位须属于该模型，空档位只接受跟随。非法选择拒写。 |
| Dispatch | 预检按实际宿主与最终目标排除自审，含单次显式指定的目标。 |
| Ledger | 记录外声前按实际来源和宿主排除自审。有效意见与来源写入 `parax_reviews.details_json`，缺有效意见时不记通过。 |

## Catalog lifecycle

首次配置复核路由且字典缺席时，事务外获取一次三家清单。终端在首次选择宿主时备选，确认后才播种。普通偏好、项目配置和并发保存均不拉清单。Codex 只取本机缓存中 `visibility = "list"` 的模型和逐模型档位，AGY 用 `agy models`，Claude 和本机缺清单的工具用随包官方清单。获取清单零付费，不调用 `probeModel`，不读认证文件。按[字典外键顺序](db-storage-doc.md#review-dictionary)一次播种三表，初始路由取静态跨家目标的推荐模型与推荐档位或 `NULL`，两位清零，再应用本次选择。已有字典直接使用，禁止手动添加模型和档位。

主动 `refresh` 在事务外按范围获取完整清单。获取失败报原错，保留旧数据。空库首次刷新先备齐三家。TUI 先预览迁移再确认，明确命令直接执行。差集在同一事务处理：

1. 按工具内模型代码、模型内档位名匹配，保留在册主键和有效手选，补入新增项。每组先确定唯一推荐项，撤销旧标记再设置新标记。无档位模型略过档位推荐。
2. 逐行迁移受影响的复核引用。模型下线时改指同家新推荐模型及其推荐档位或 `NULL`，两位清零。仅档位下线时保留原模型及模型手选位，档位改指推荐项或 `NULL`，清除档位手选位。`0/1` 跟随的推荐模型变更时，优先在新模型下重绑同名手选档，缺同名档时改为跟随。
3. 所有引用迁完再物理删除失效档位，最后删除下线模型。写入失败整批回滚并报告原错，提交后列出增删项与受影响宿主的选择变化。

## Flow

```text
终端无参数 → 双 TTY 展示概览并分组选改，否则退出 1
  ├─ 无变更、取消或未确认 → 零写入
  └─ Changes 确认 → 同事务整批提交，失败回滚
会话调用 → 只读或 spawned 仅展示
  ├─ 空参 → 分三组列出 18 项，交互可写时提示文字回复
  ├─ 裸项 → 单题或一次文字降级，取消、未答或歧义时停下
  └─ 完整命令或明确选择 → 对应命令执行一次
终端带参或会话明确操作
  ├─ 查看 → 只读，show 另查工具版本
  ├─ 全局偏好、规则或并发 → 合并当前用户设置，不拉清单
  ├─ review 或 refresh → 首次路由或主动刷新才备清单，事务内保存
  └─ 会话项目操作 → Git 工作树守卫 → 读取或按授权合并项目字段
```

## Branches

| Condition | Handling |
|---|---|
| 终端无参数 | 按[入口规则](#entry)判断双 TTY，展示实时状态、复核选择、全局偏好及工作树内的项目设置。 |
| `show` 和只读请求 | 只读，缺字典按[默认映射](#review-routing)展示，已有清单不自动刷新。 |
| `review` | 按[路由规则](#review-routing)查验归属，单家设置、跟随或重置均保留其他宿主与总开关。 |
| 首次配置路由或 `refresh` | 按[清单规则](#catalog-lifecycle)区分懒加载和主动差集更新。 |
| `concurrency` | 零、负数、非整数或非数字拒写，合法值只改当前用户。 |
| 会话无参数 | 按[聊天入口](#chat)展示 18 项和仓内生效策略，零弹窗；工具 stdout 不代替可见答复。 |
| 终端裸键或未知命令、未知键 | 退出 1。六类原命令保留尾参语义，其他五类按原语法解析，参数错误先于工具探测。 |
| 全局设置与重置 | 按[存储约定](#commands-and-storage)更新单个显式列名，保留其他键和附加规则。 |
| 项目配置写入 | 新项目登记，已有项目仅补缺失的主仓路径；受管临时树或远端不匹配时省略路径。需补主仓路径时，Git 工作树查询失败则报告原错，回滚这次写入。 |
| 附加规则 | 独立命令按[命令与存储](#commands-and-storage)处理，范围缺失或冲突时退出 1。 |
| 显式配置补丁为空或含未知字段 | `configure` 退出 2，不写项目设置。合法补丁按[命令表](#commands-and-storage)返回本次设置。 |
| 普通仓外或裸仓 | `git rev-parse --is-inside-work-tree` 未得到 `true`，不调用项目 CLI。终端隐藏项目，会话正常展示第 1 至 11 项和第 18 项，仅第 12 至 17 项标明需要工作树；直接请求项目操作时提示进入工作树。直接与交互共用同一个含 Git 判断的 `configure` 命令块。 |
| Git 或某一侧读取出错 | 报告实际错误，停用依赖该结果的操作，保留另一侧已读信息。全局直达不受 Git 影响。 |
| 交互会话裸项 | 按[聊天入口](#chat)仅问该项，文字可给出完整值或列表。 |
| 受管子会话 | `PARAX_SESSION_KIND=spawned` 时展示设置后停下，保留缺少的选择，不发题、不改设置。 |
| 交互会话工具缺席、容量或输入方式受限、确认未展示 | 用文字给出相同选择并等答。已展示或送达情况未知时保持待答，不补发。 |
| 只读、禁止写入、取消、未答或缺少必要选择 | 不调用写命令，不设会话偏好。只读限制也适用于明确给出的写命令。 |
| 明确写入或重置 | 对所选键或字段写一次。全局看退出码，项目看实际 `changed`、`path`、`settings`。失败时保留原 stderr 和状态，不声称已写入或仍是原状，不自动重试。 |
