# Freeze Contract

## Purpose

`freeze` 把当前宿主会话的文件编辑限制在用户指定的一个目录内。Claude 检查 `Write`、`Edit`；Codex 检查 `apply_patch` 的全部编辑目标；AGY 检查 `write_file`、`edit_file`。边界外操作直接拒绝，不进入 Careful 的单次批准流程。

它防止误改无关文件，保护范围限于已接入的编辑工具。Bash、其他未接入的写文件工具和外部进程不受这道编辑检查保护；`PASS` 只表示 Freeze 没有追加限制，不替代宿主权限或用户授权。

本入口可独立运行。输入是用户明确的目录，不依赖 Plan、评审结论、CASE 或其他上游产物；上游未做、只完成部分工作、没有计划，都不改变目录检查。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、各宿主生成目录和构建失败 |
| [Host Documents](scripts/host-docs.md) | 调用名称、frontmatter、安装路径和 Codex 安全 Hook 说明的改写 |
| [Careful](careful-doc.md) | Bash 危险命令检查与批准；不替代 Freeze 的编辑边界 |

[Unfreeze](unfreeze-doc.md#state-and-commands) 是同一项目边界的显式删除入口，通过 `parax-freeze.ts clear` 接线。

## Inputs and Outputs

| Item | Contract |
|---|---|
| Directory | 用户确定的绝对路径或相对于本次请求工作目录的路径；名称中的空格、引号等按原值传递 |
| Project | 使用同一请求上下文的项目标识；显式合法 `SLUG` 优先，否则按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) 的项目标识算法推导；Freeze 命令与各宿主 Hook 均通过 `freezeProjectSlug` 只读推导，不写 `slug-cache`。推导失败返回 `unknown` 时停止；显式指定的 `SLUG=unknown` 或 `PARAX_PROJECT_SLUG=unknown` 仍可使用 |
| State root | 宿主启动时 `PARAX_STATE_ROOT` 未设置或为空串，使用 `$HOME/.parax`；非空值须为绝对路径。各宿主的入口、Hook 和状态命令使用同一个状态目录，位置不一致时停止设置 |
| Session scope | Claude 由本 Skill 的原生 Hook 挂载管理；Codex、AGY 由原生事件身份对应的私有会话记录管理。均为当前会话范围，与项目边界文件是否存在分开判断 |
| Codex activation | `activate` 的普通命令结果仅为 `requested=true`；成功依据是当前原生 Hook 返回的 `mode=freeze`、`active=true`、`session_id`、`slug`、`state_root` 确认 |
| AGY activation | `PreToolUse(run_command)` 写入会话记录，通过 `overwrite.CommandLine` 追加 `--confirmed-session <conversationId>`；只接受本次 CLI 核对标记后返回的 `mode=freeze`、`active=true`、`conversationId`、`slug`、`state_root` |
| Set result | 退出码为零且有效的 JSON：`changed`、`path`、`boundary` |
| Read result | 退出码为零且有效的 JSON：`active`、`path`、`boundary`；`active` 表示项目边界存在，会话启用情况另查宿主挂载或原生回执 |
| Edit decision | Claude 使用嵌套的 `permissionDecision: "deny"`；Codex 使用 `decision: "block"`；这两者放行使用空决定 `{}`；AGY 返回 `decision: "deny"` 或 `decision: "allow"` |
| User result | 明确显示实际物理目录、受保护的工具和当前会话范围，说明再次 Freeze、Unfreeze 和会话结束的作用 |

## Flow

```text
生成与安装（模板展开和宿主改写按 Skill Build 和 Host Documents）→ Claude 原生 Skill 挂载、Codex 和 AGY 原生注册及各自正文 → 进入 Freeze

进入 Freeze（独立运行）
  ├─ 原生 Hook 未启用、未获所需信任或挂载失败 → 停止，不宣称已启用
  └─ 按实际宿主建立当前会话范围
       ├─ Claude → 宿主加载 Skill frontmatter 的 Edit/Write Hook
       │    ├─ 宿主报告挂载不可用 → 停止
       │    └─ 本会话挂载就绪 → 取得用户目录后推导项目
       ├─ AGY → 询问和 set 前独立调用 activate → run_command 检查会话、项目与状态目录
       │    ├─ 成功写入 freeze → overwrite.CommandLine 追加会话参数 → CLI 核对本次回执 → 取得用户目录
       │    └─ 身份、写入、执行或确认失败 → 停止，不设置项目边界
       └─ Codex → 在询问目录和 set 之前执行 activate
            ├─ 请求不符合独立启用格式 → 不激活，命令按普通 Bash 处理
            └─ 原生 PreToolUse(Bash) 取得 session_id、cwd、项目和固定的状态目录
                 ├─ 身份或上下文无效、会话记录发布失败
                 │    └─ 拒绝本次请求并说明原因，不输出启用成功确认
                 └─ 原子写入当前会话的 freeze 记录
                      └─ 原生 additionalContext 返回本次启用确认
            检查本次调用结果
              ├─ 命令失败、只有 requested=true、缺少原生确认或上下文不一致
              │    └─ 停止，不调用 set，不宣称保护已启用
              └─ 命令成功且原生确认匹配 → 取得用户目录

取得用户目录
  ├─ 有目录选项 → 用宿主提问工具让用户选择，工具缺失或失败就停止
  ├─ 需要自由输入路径 → interactive 用纯文本询问并等待；spawned 直接停止
  ├─ 用户取消或未回答 → 停止，不改变项目边界
  └─ 已经给出或选定目录 → 校验输入与本宿主的项目、状态目录
       ├─ 项目标识非法、推导失败、状态根为非空相对路径或读写位置不一致 → 停止，不写入别处
       ├─ 空值、纯空白、不存在、非目录、无法表示或解析为文件系统根目录
       │    └─ 报错停止，原边界保持不变
       ├─ 项目或状态目录与本次上下文不一致 → 报错停止
       └─ 项目、状态目录和物理目录可确定 → set
            ├─ 合法且相同 → changed=false，会话已经启用
            ├─ 缺席、读不了、不合法或与新目录不同 → 锁内原子替换 → changed=true
            └─ 命令失败、输出无效或宿主未确认执行结果 → read 当前状态
                 ├─ 可读 → 说明实际边界或缺席，仍报告设置未成功确认
                 └─ 不可读 → 说明当前状态无法确认，不承诺回滚
            changed=false/true 且成功 JSON 有效
              └─ 告知真实目录、受保护工具和当前会话范围

后续 Hook 调用
  ├─ 输入解析失败、形状错误或事件范围无法确定 → 有效拒绝，说明检查失败
  └─ 输入有效
       ├─ AGY、Codex 的规范 activate 请求 → 返回上述启用流程
       ├─ 其他非编辑事件 → Freeze 不追加限制，其他检查按自身规则处理
       └─ 受保护编辑事件
            ├─ Claude → 由本会话原生 Skill Hook 执行检查
            └─ Codex 用 session_id，AGY 用 conversationId → 读取本会话 freeze 记录
                 ├─ 真正缺席 → 本会话未启用，不读取项目边界、不追加限制
                 ├─ 记录损坏或不可读 → 拒绝，不改报未启用
                 └─ 记录有效 → 本会话已启用
            当前会话已启用 → 严格读取当前项目边界
              ├─ 缺席 → 不追加目录限制
              ├─ 读取失败、格式错误或边界物理位置无法确认 → 拒绝
              └─ 边界有效 → 提取本次全部编辑目标
                   ├─ AGY → write_file、edit_file 读取 toolCall.args.Path 或 TargetFile
                   ├─ 目标缺失、类型错误或补丁目标不明确 → 拒绝
                   └─ 解析全部实际受影响位置
                        ├─ 相对路径、空格、符号链接和 .. → 按请求 cwd 与真实文件系统解析
                        ├─ 新文件 → 解析已有父目录，保留尚不存在的后缀
                        ├─ 已有文件写入 → 判断最终文件目标
                        └─ 删除或移动原位置 → 判断目录项位置；Move 同时判断新位置
                        汇总解析结果
                          ├─ 循环、权限错误、非法路径或父路径为普通文件等非目录项 → 拒绝
                          ├─ 全部在边界内或等于边界 → PASS，AGY 返回 allow
                          └─ 任一越界 → 拒绝整个编辑，不执行部分补丁
            状态文件作为编辑目标 → 使用相同包含规则
            拒绝之后 → 说明原因，interactive 询问是否重新 Freeze 或 Unfreeze，spawned 报告后停止；保留拒绝结果

边界与会话变化
  ├─ 再次 Freeze → 按本宿主重新进入设置流程；Codex、AGY 启用幂等
  ├─ 同会话切换项目 → 会话启用状态保留，读取当前项目边界
  ├─ 用户调用 Unfreeze → clear 当前项目边界，保留会话 Hook/启用范围
  │    ├─ valid → 删除并返回原边界
  │    ├─ corrupt → 显式移除坏边界，boundary=null
  │    ├─ absent → 幂等成功，changed=false
  │    └─ 删除失败或结果无效 → 报错，不宣称解除
  ├─ Skill 正文结束、普通回复结束或同会话压缩 → 后续轮次继续检查
  ├─ AGY SessionStart → 受管会话跳过清理；非受管会话清理超过七天未使用的其他会话目录，不动项目边界
  ├─ 真正 SessionEnd
  │    ├─ Claude → 宿主结束本会话的 Skill Hook 作用域
  │    └─ Codex → SessionEnd 删除整个会话目录（含 freeze 记录）
  │    两端均保留项目边界，不影响其他已启用会话
  ├─ 新会话 → 未加载本 Skill/无本会话记录，不因旧边界文件自动启用
  └─ 同项目多个已启用会话 → 每次读取最新共享边界

能力和宿主异常
  ├─ Bash 或其他未接入的写入方式 → 如实说明不受编辑保护，仍须遵守用户边界
  ├─ AGY 编辑包装器启动失败、运行失败或无输出 → 退出零并返回 deny
  └─ 宿主报告 Hook 未执行、超时、进程失败或输出无效
       └─ 说明本次保护未确认，按真实工具结果报告，不宣称已拦截或撤销编辑
```

## Setup and Lifecycle

### Claude Activation

Claude 直接采用 Skill 级原生挂载：`skills/freeze/SKILL.md.tmpl` 的 frontmatter 分别声明 `PreToolUse(Edit)`、`PreToolUse(Write)`，两项均调用安装后的 `hooks/claude/freeze-hook`（Windows 用 `.cmd` 包装器）。挂载来源是本 Skill，生效范围由宿主管理；本会话加载 Freeze 后才参与编辑检查，未加载 Freeze 的其他会话不因项目文件存在而受限。

这是 Claude 的唯一 Freeze 检查挂载点。进入 Skill 即由宿主建立其会话作用域，随后取得用户目录；Claude 的设置流程直接使用 set/read/clear。原生挂载未就绪、被禁用、未获所需信任或宿主报告加载失败时，停止并说明实际原因。挂载状态以本次宿主反馈为准。

Skill 正文结束、普通回复结束和同会话上下文压缩不结束这份作用域；真正会话结束由宿主结束作用域。Unfreeze 删除项目边界后，仍在本会话注册的 Hook 因边界缺席不追加限制。

### Codex Activation

Codex 使用 `hooks.json` 原生配置和 `hooks/codex/safety-hook`。同步 `PreToolUse` 的同一处理声明以 `Bash|apply_patch` 匹配启用请求及后续编辑；`SessionEnd` 声明调用相同处理器。启用确认来自实际执行的这项原生声明，不以一个不相关 Hook 的成功推断编辑检查可用。原生信任由宿主与用户管理。

Codex 入口在询问目录、set 或编辑前，先把示例中的 `${PARAX_ROOT}` 换成实际安装目录的绝对路径，用引号括住整个脚本路径，再单独执行这条命令。Hook 读取的是 Shell 展开变量前的命令原文。

```bash
bun "${PARAX_ROOT}/bin/parax-freeze.ts" activate
```

Codex 调用 `activate` 时不接收会话编号、令牌或其他参数。CLI 自身只返回 `{ "requested": true }`，表示发出启用请求。实际激活动作由同步 `PreToolUse(Bash)` 完成：识别安装目录中该入口的完整独立调用，从原生事件取得 `session_id`、`cwd`，按项目识别规则取得 `slug`，使用宿主启动环境中固定的绝对状态目录。显示命令的文本、其他脚本、复合命令和 set/read/clear 均按普通 Bash 请求处理。

处理器把固定 `active\n` 写入本会话的私有 freeze 记录，原子发布。重复启用同一会话是幂等操作。身份、项目或状态目录无效，或发布失败时，返回有效拒绝及具体原因，不输出成功确认。写入成功才通过原生 `hookSpecificOutput.additionalContext` 返回下面的 JSON 文本：

```json
{
  "mode": "freeze",
  "active": true,
  "session_id": "<native-session-id>",
  "slug": "<current-project>",
  "state_root": "<fixed-absolute-state-root>"
}
```

外层 Hook 输出的 `hookEventName` 为 `PreToolUse`，`additionalContext` 为包含上述 JSON 的字符串。入口只接受当前 activate 调用的真实 Hook 上下文，字段须与该原生事件一致；核验时只采用本次原生回执。命令非零、没有原生确认、反馈不匹配或宿主报告 Hook 执行失败时，停止后续设置，不宣称开启成功。成功后，状态命令使用确认中的 `slug` 和绝对 `state_root`，目录仍按请求的工作目录解析。

启用记录只表示当前会话开启了 Freeze，不保存边界值，也不为每个项目设置第二层开关。项目由每次原生事件的上下文确定，边界从该项目的唯一文件读取。

### AGY Activation

通过 `run_command` 独立执行与 Codex 相同的 `bun "${PARAX_ROOT}/bin/parax-freeze.ts" activate`，先换成运行时的绝对路径。`hooks/agy/careful-hook` 将 `PreToolUse(run_command)` 交给 `safety-hook.ts`。它核对安装入口、`conversationId`、`cwd`、项目及状态目录，原子写入本会话的 `freeze` 标记，再通过 `overwrite.CommandLine` 追加 `--confirmed-session <conversationId>`。该参数由宿主改写，调用方不得自行拼接。非独立调用按普通命令检查。

CLI 核对对应会话的普通文件和 `active` 加换行的内容后，返回 `mode=freeze`、`active=true`、`conversationId`、`slug` 和 `state_root`。要求本次执行退出零、身份及项目上下文相符；只有 `requested=true`、缺少原生改写、执行失败或回执无效时，停止询问与设置，报告未确认。使用本次确认的项目和状态目录执行 set 与 read。有目录选项时用 `ask_question`；自由输入路径按下节处理。

`hooks/agy/freeze-hook` 把 `PreToolUse(write_file|edit_file)` 交给相同处理器。已启用且项目边界存在时按 `toolCall.args.Path ?? toolCall.args.TargetFile` 取目标，以事件 `cwd` 解析真实写入位置。`run_command` 写文件不在编辑保护范围内。`SessionStart` 清理规则见 [Careful](careful-doc.md#agy-activation)，不删除项目边界。

### Directory and Lifecycle

宿主会话范围就绪后，取得用户确定的目录。用户已明确给出路径时直接使用。需要从已有选项中选择时，使用宿主提问工具，工具缺失或失败就停止。需要用户自由输入路径时，`interactive` 会话用纯文本询问并等待准确路径，`spawned` 会话直接停止。用户取消或未回答时停止，不发布新边界。会话作用域和旧项目边界按各自规则保留。Claude 在用户选定目录后才为 set 取得 `SLUG`；无显式值时，在请求目录运行 `PARAX_STATE_ROOT="$STATE_ROOT" bun "${PARAX_ROOT}/bin/parax-slug.ts"`，将已确定的绝对状态目录传给本次调用，沿用该命令的缓存规则。推导失败时停止，不把回退值 `unknown` 再当作显式项目传给状态命令。取消提问时不运行它。Hook、状态命令与 Codex、AGY 原生启用均以只读方式推导项目。

目录始终作为一个参数传给 TS 入口，按实际宿主正确引用，不把用户路径当 shell 代码、变量表达式或通配表达式执行。相对目录以本次请求的工作目录为准，不使用 Hook 包、安装程序或旧会话的目录。用户可以明确选择仓库外的目录。若目录解析为文件系统根目录（含 Windows 盘符根目录），`set` 会拒绝设置，原边界保持不变。

`set` 将已有目录解析为物理绝对路径，拒绝空值、纯空白、不存在、非目录和状态格式无法表示的路径。目录内部及名称两端的合法空格保留；保存时只有一个结尾 `/` 和一个最终 LF。项目标识按项目识别规则校验，不接受会改变项目状态目录层级的值。宿主启动时 `PARAX_STATE_ROOT` 未设置或为空串，使用 `$HOME/.parax`；非空值须为绝对路径，纯空格也按相对路径拒绝。各工具须使用同一绝对位置，读写位置不一致时停止。

会话范围与项目配置是两件事。`set` 相同合法边界返回 `changed=false` 时，本次会话仍已通过原生挂载或 activate 启用。一个项目只有一份边界；再次 Freeze 成功后，已启用会话在下一次检查时读取新值，Unfreeze 删除它后不再追加目录限制。改变工作项目时保留本会话启用状态，改读对应项目的边界，不拿另一个项目的文件判断，也不按编辑目标所在目录冒充项目切换。

单个会话结束只结束自身检查，不删除其他会话仍在消费的项目边界。Codex 的 `SessionEnd` 删除整个会话目录，其中的 Freeze 记录和 Careful 状态一起清理；Freeze 的启用、重设、解除不操作 Careful 的开启、pending 或批准状态。

磁盘上的项目边界可以保留，但新会话必须重新调用 Freeze。正文结束、回复结束或压缩后会话依然有效；退出或钩子运行异常按宿主真实结果报告。

## State and Commands

唯一项目边界文件为：

```text
$STATE_ROOT/projects/$SLUG/freeze-dir.txt
```

| Artifact | Format | Writer | Consumer |
|---|---|---|---|
| `freeze-dir.txt` | 普通 UTF-8 文件；一行规范物理绝对目录，结尾为 `/` 和恰好一个 LF；最多 4097 字节 | `bin/parax-freeze.ts set` → `writeFreezeBoundary` | 当前会话已启用的 Claude、Codex、AGY 编辑 Hook；`read`；`clear` |
| 写入锁及原子临时文件 | 由文件事务工具管理，不作为生效边界 | `set`、`clear` 的事务调用 | 文件事务工具；Freeze 不扫描历史临时文件 |
| Claude 会话 Hook 作用域 | 原生 Skill 挂载，不写入项目边界正文 | 宿主加载本 Skill 的 frontmatter | 同会话 Edit/Write；宿主会话结束 |
| `${STATE_ROOT}/agy-hooks/sessions/session-<conversationId>/freeze` | 普通文件，固定字节 `active\n` | 原生 run_command 的 activate 分支 | CLI 回执和同会话编辑；有效读取更新会话活跃时间 |
| `${STATE_ROOT}/codex-hooks/sessions/<session-key>/freeze` | 普通文件，固定字节 `active\n`；目录 `0700`、文件 `0600` | 原生 PreToolUse(Bash) 的 activate 分支 | 同会话 apply_patch；SessionEnd 删除整个会话目录 |

Codex 的 `<session-key>` 按 `sessionStateDir(session_id)` 的转换规则，身份来自原生事件。会话记录只把真正缺席视为未启用；遇到损坏记录、非普通文件、符号链接或读取错误时，编辑检查拒绝并报告原因。项目和边界不存入这份记录。

项目边界状态读取只把真正缺席视为未设置。空文件、无最终 LF、多行、多余斜杠、文件系统根目录、相对目录、无效 UTF-8、超长内容、状态文件符号链接或非普通文件均按状态错误处理。读取或权限错误同样拒绝编辑。检查时还须确认边界仍对应保存的物理目录；目录无法解析或被符号链接改指时拒绝，不把新的目标默认为获准范围。

发布边界时项目目录设为 `0700`，新文件以 `0600` 写入。`set` 在校验输入后，通过文件事务锁串行化更新。旧状态是相同的合法边界时返回 `changed=false`；旧状态缺席、读不了、不合法或与新目录不同时，原子替换成功即返回 `changed=true`。

共享项目边界使用 set/read/clear 三种操作；Codex 的 activate 只请求会话启用。`${PARAX_ROOT}` 指安装目录，安装后的命令须能定位对应运行时；`$STATE_ROOT` 是本次已固定的绝对状态目录，`$SLUG` 来自同一个已确定的项目上下文。Claude 按项目与状态目录的定位规则取得它们，Codex、AGY 使用本次确认中的值；目录占位必须作为一个正确引用的参数传入：

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" set <directory-argument>
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

| Action | Successful JSON | Meaning |
|---|---|---|
| `activate` | `{ "requested": true }` | Codex 内部请求已发出；必须另有当前原生 Hook 的成功确认 |
| `activate --confirmed-session <conversationId>` | AGY 改写后返回上述确认字段 | 当前会话 freeze 标记核对成功 |
| `set` | `{ "changed": true, "path": "<state-file>", "boundary": "<physical-directory>/" }` | 新值已发布；相同合法值用 `changed=false` |
| `read` | `{ "active": true, "path": "<state-file>", "boundary": "<physical-directory>/" }` | 当前存在合法项目配置；缺席时 `active=false`、`boundary=null` |
| `clear` | `{ "changed": true, "path": "<state-file>", "removed": "valid", "boundary": "<previous-directory>/" }` | 删除合法状态；`corrupt` 时边界为 null，`absent` 时 `changed=false` 且边界为 null |

set/read/clear 只有退出零且 JSON、字段类型、状态路径和边界值符合本合同，才使用成功结果。非零退出或无效结果必须报告；以同一上下文的实际状态解释失败。用 `read` 确认实际状态：可读就说明实际边界或缺席，不可读就说明无法确认；读回不把失败的设置自动改报成功，也不自动清除或回滚状态。

`clear` 只删除当前项目的边界状态。`removed=corrupt` 表示当时的状态文件未通过严格读取且已被显式移除，不宣称读取过它的有效边界；删除失败仍是失败。项目目录缺席时直接返回 absent，不建目录、不改权限、不取锁。已有目录在锁内读取；移除成功即返回，无删后回读。

## Edit Policy

### Event and Input

检查发生在受保护工具执行前。解析完整 JSON 和实际工具输入类型，不从原始文本用正则截取 JSON 字段。Codex 先分发规范的 activate 请求，其余非编辑事件不追加 Freeze 限制，并沿其他安全检查自身的规则处理。AGY 按 `conversationId` 核对当前会话标记，有效时更新活跃时间并读取项目边界，标记缺席则略过。Claude 的执行资格来自本 Skill 的原生会话挂载；Codex 按真实 session_id 读取本会话记录，未启用时不读取项目边界。无法解析输入、无法可靠识别事件、会话记录损坏或发生可捕获的检查错误时，输出有效拒绝并说明原因。

当前会话已启用且项目边界有效时，Claude 的 `Write`、`Edit` 必须有非空字符串 `file_path`。合法非编辑事件无需 `file_path`；已知编辑事件缺少目标或字段类型错误必须拒绝。

Codex 解析实际 `apply_patch` 输入，收集全部 Add、Update、Delete 目标及 Move 的原路径和新路径。相对路径以该事件的 `cwd` 为准；只有宿主未提供且进程工作目录确实代表本次请求时，才用进程目录。按宿主规则去掉标记行末空白，保留路径内部空格。文件段头可有缩进；Update 正文保留前导空格，`*** End of File` 结束该段，紧随 Update 头的 Move 标记接受两端空白。目标解析不完整时拒绝整份补丁。

### Physical Paths

比较操作实际改变的文件系统位置，不只比较 `resolve` 得到的字面字符串。内容写入解析父目录和最终组件的符号链接，相对链接以链接所在目录为基准；`..` 按实际文件系统路径语义处理，先解析链接，再处理随后出现的父目录组件。

删除链接或移动原位置时，被改变的是该路径的目录项，须解析其父目录并检查该目录项所在位置。Move 还必须检查新写入位置。按实际操作提取全部受影响位置；边界外的链接即使指向内部，其目录项也受外部位置的限制。

目标尚不存在时，解析能够确认的已有父目录，再连接尚不存在的合法后缀；新文件按实际落点判断。符号链接无法解析、循环、权限不足、路径非法或已有父路径为非目录项时，拒绝并报告。

目标的实际位置等于边界，或位于边界目录树内，才通过。目录分隔符必须完整匹配：`/src-old` 位于 `/src` 之外；边界内名为 `..cache` 的正常目录照常放行。内容写入经边界内链接指向外部时拒绝，经外部链接实际写入边界内时按实际目标判断；删除或移动目录项仍按前述目录项规则判断。

状态文件本身遵循同一包含规则，不因它是控制文件而享有 Write/Edit 或 apply_patch 例外。Freeze 和 Unfreeze 通过已列出的状态命令设置、删除它；这不把 Bash 变成受保护编辑工具。

### Decisions

每次编辑仅核实一次已保存的物理边界，随后逐目标判断。所有编辑目标都通过才放行；任一目标越界或无法可靠判断，拒绝整次调用，不执行部分补丁。明确区分越界、坏输入、状态错误和路径解析错误，不把权限错误说成“文件为空”。拒绝原因和路径使用真实 JSON 编码，保证引号、换行等不会破坏宿主协议。

AGY 的 PASS 返回 `{"decision":"allow"}`，保留宿主权限。越界、无效目标、坏记录、身份错误及检查异常返回 `decision=deny` 和具体原因。编辑包装器启动失败、运行失败或无输出时退出零并返回 `deny`。

Claude 的拒绝形状：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "<specific reason>"
  }
}
```

Codex 的拒绝形状：

```json
{ "decision": "block", "reason": "<specific reason>" }
```

Claude 包装器故障返回 `[freeze]` deny，退出 0。AGY 越界及包装器故障返回 `[freeze]` deny，检查异常返回 `[parax]` deny，均退出 0。Codex 用 `[freeze]` 报告确定越界，`[parax]` 报告共享入口或检查失败。Codex 包装器启动或运行失败写 stderr 并退出 2；SessionEnd 清理失败写 stderr 并退出 1。拒绝后说明原因，spawned 报告后停止，interactive 请用户选择其他边界或显式 Unfreeze。Careful 批准与 Bash 权限均不改变用户选定的范围。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无计划、上游未做或只完成部分工作 | 正常独立处理 | 使用用户目录与当前项目上下文 | 照常按用户目录设置边界 |
| 原生 Hook 未启用、未获所需信任或挂载失败 | 停止设置并说明具体原因 | 不发布新边界，不宣称已启用 | 原生可用性与会话启用分别确认 |
| Claude 进入 Freeze | 原生挂载 Edit/Write 检查，再取得目录 | 本 Skill frontmatter → 安装后的 freeze-hook | 未调用本 Skill 的会话没有这份挂载 |
| AGY 收到独立 activate | 原子写会话记录并改写命令 | CLI 核对标记并返回本次会话、项目和状态目录 | 启用失败或缺回执时停止，不执行 set |
| AGY write_file 或 edit_file | 按 Path 或 TargetFile 核对真实位置 | 正常通过用 allow，越界、解析或包装器故障用 deny | 既有授权继续生效，无越界批准 |
| AGY SessionStart | 受管会话跳过，非受管会话清理超过七天未使用的其他会话 | 保留当前和近期会话 | 共享项目边界不变 |
| Codex 收到规范 activate | 启用当前会话并返回原生确认 | PreToolUse(Bash) → session_id → 原子写入 freeze 记录 → additionalContext | 原生身份、项目、绝对状态目录与确认一致 |
| 展示文本、其他脚本、复合命令或其他状态操作 | 不当作启用请求 | 只识别完整的规范入口调用 | 只接受完整独立调用 |
| Codex 启用身份或上下文无效、发布失败 | 拒绝请求并报告 | 返回原生拒绝，不输出成功确认 | 无启用回执 |
| Codex 命令失败、只有 requested=true、没有原生确认或反馈不匹配 | 停止设置 | 不执行 set，不宣称保护生效 | 启用以本次原生回执为准 |
| Codex 重复启用同一会话 | 幂等确认 | 原子写入同一固定记录 | 会话记录仍是同一份 |
| 已明确目录或有目录选项 | 已有路径直接使用；有选项时由用户选择 | 选择题用宿主工具，工具失败就停止 | 使用用户确定的准确目录 |
| 需要自由输入路径 | `interactive` 用纯文本询问并等待，`spawned` 停止 | 后者不在聊天中提问，也不设置边界 | 已有边界在用户回答前保持不变 |
| 项目推导失败 | 停止启用、设置、读取或解除 | 拒绝推导失败的 `unknown`，interactive 询问明确标识，spawned 报告后停止 | 显式 `unknown` 可正常设置、读取和解除 |
| 取消、未回答或无法取得回答 | 停止设置 | 不调用 set 改边界 | 项目边界保持取消前的内容或缺席状态，会话作用域按自身规则保留 |
| 非法项目、状态根为非空相对路径或读写位置不一致 | 报错停止 | 不转用另一个项目或状态目录 | writer 与 reader 使用同一个绝对状态目录 |
| 目录空白、不存在、非目录、无法表示或解析为文件系统根目录（含 Windows 盘符根目录） | 报错，不发布 | `set` 校验输入并解析物理路径 | 原边界保持不变 |
| 状态缺席、相同合法值、不同合法值 | 分别建立、幂等、替换 | 文件事务锁、原子写入及成功结果 | changed 与实际写入结果相符；changed=false 不取消本次会话启用 |
| 旧状态损坏或不可读 | 用新目录直接替换 | 文件事务锁、原子替换 | 替换失败按失败出口报告，不宣称设置成功 |
| 设置命令或成功结果失败 | 报告并确认当前状态 | read 可读则显示实际值，不可读则保留未知 | 不误称成功或承诺所有失败都回滚 |
| 输入解析失败或事件范围无法确定 | 拒绝 | 宿主能识别的拒绝 JSON | 没有把解析错误当 PASS |
| 规范启用请求之外的合法非编辑事件 | 不追加 Freeze 编辑限制 | 由该工具及其他检查自己处理 | 不把缺少文件字段的非编辑事件误判越界 |
| Codex、AGY 本会话记录真正缺席 | 视为未启用 | 不读取项目边界，Freeze 不追加限制 | 会话启用独立于其他会话与项目文件 |
| Codex 或 AGY 会话记录损坏、非普通文件、符号链接或不可读 | 拒绝编辑 | 严格读取本会话记录并返回准确错误 | 不把记录错误当成未启用 |
| 已启用会话但项目状态缺席 | 不追加目录限制 | 严格读取返回缺席 | 不混同读失败和缺席 |
| 已启用会话的状态错误或物理边界无法确认 | 拒绝 | 保留准确错误 | 空文件、符号链接、非法编码、失效边界等均不放行 |
| 编辑目标缺失、类型错误或补丁目标不完整 | 拒绝整个调用 | 完整解析工具输入及全部目标 | 整份补丁拒绝 |
| 目标包含相对路径、空格、符号链接或 `..` | 按真实目标判断 | 使用请求 cwd 和文件系统解析 | 内部正常文件与真实越界分开 |
| 新文件或新目录后缀尚不存在 | 判断已有父目录与剩余后缀 | 正确处理既有符号链接后做包含检查 | 缺失的新文件不自动拒绝或放行 |
| 删除链接或移动原位置 | 检查实际改变的目录项及移动的新位置 | 解析目录项父目录，不把目标文件当成唯一受影响位置 | 外部链接即使指向内部，仍拒绝移除外部目录项 |
| 路径循环、权限错误、非法路径或父路径为普通文件等非目录项 | 拒绝 | 说明无法判断的原因 | 不用字面路径猜测放行 |
| 所有目标在边界内或等于边界 | PASS | AGY 返回 allow，其他宿主返回空决定 | `/src` 与 `/src-old` 区分；内部 `..cache` 正常通过 |
| 任一目标越界，含移动的任一端 | 拒绝整个编辑 | Claude、AGY deny 或 Codex block | 没有部分执行，也没有单次越界批准 |
| 状态文件被编辑工具作为目标 | 使用普通包含规则 | 不设置控制文件例外 | 状态文件在边界外时同样拒绝 |
| 再次 Freeze | 走完整设置流程 | 合法新值替换同项目边界 | 已启用会话下次读取最新值 |
| Unfreeze 遇到 valid、corrupt、absent | 显式删除或幂等成功 | clear 的退出码与结果字段 | 状态、changed、removed 与事实相符 |
| Unfreeze 删除失败或结果无效 | 保留失败结果 | 不宣称解除 | 当前状态能够确认或明确报告未知 |
| 同会话切换项目 | 保留会话启用范围，读取当前项目边界 | 原生事件 cwd/合法 SLUG → 对应项目文件 | 不按目标文件位置切换项目，不增加每项目启用开关 |
| Skill 正文结束、普通回复结束或同会话压缩 | 继续检查 | 保留原生作用域或 Codex、AGY 会话记录 | 会话继续生效 |
| 真正 SessionEnd | 停止本会话检查，保留项目边界 | Claude 原生作用域结束；Codex 删除整个会话目录 | 不删除其他会话的记录或共享边界；Freeze 无独立结束动作 |
| 新会话面对已有项目边界 | 保持未启用 | Claude 未加载本 Skill；Codex、AGY 无本会话记录 | 新会话仍需主动开启 |
| 同项目多个已启用会话 | 共同读取项目边界，生命周期各自独立 | Freeze 更新和 Unfreeze 删除共享配置；结束会话只影响自身 | 不用一方退出替其他会话清除配置 |
| Bash 或其他未接入写入方式 | 如实说明覆盖范围 | 沿宿主和调用方授权，沿用用户选定的范围 | 不宣称系统级隔离；Freeze 启用、重设、解除不操作 Careful 状态 |
| 宿主报告 Hook 未执行、超时、进程失败或输出无效 | 说明本次保护未确认 | 按真实工具结果报告，如实说明已发生的编辑 | 不把 Hook 失败当成成功拦截 |

## Build and Runtime Wiring

Claude 的 Freeze 检查由本 Skill frontmatter 声明并随本会话生效。生成后的两项 Edit/Write 命令均定位安装后的 `hooks/claude/freeze-hook`（Windows 用 `.cmd` 包装器），由 TS 调用共享边界策略。Claude 正文对应“原生 Skill 挂载 → 取得目录 → set → 结果说明”，Unfreeze 对应“clear → 当前会话 Hook 因边界缺席不限制”。

Codex 通过原生注册安装同步 `PreToolUse(Bash|apply_patch)` 和 `SessionEnd`，处理器为 `hooks/codex/safety-hook`。实际编辑输入的 `tool_name` 为 `apply_patch`，Bash 与补丁都从 `tool_input.command` 读取。其正文对应“activate → 当前原生确认 → 取得目录 → set → 结果说明”，不会把 Claude frontmatter 当作 Codex 的 Hook 注册入口。

Codex 的会话身份来自宿主事件 `session_id`，项目来自该事件的真实工作上下文，状态目录在宿主启动环境中固定。原生事件和输出格式按 [Codex Native Hooks](https://developers.openai.com/codex/hooks) 的 PreToolUse、Common input fields、additionalContext 和 SessionEnd。

各宿主均在编辑执行前同步判断。AGY 使用原生 deny，Claude 使用嵌套 deny，Codex 保留原生兼容 block；可捕获错误返回有效拒绝，宿主未执行、超时、进程失败或输出无效按真实结果报告。普通回复结束、上下文压缩或切换对话界面均保留会话作用域。

`skills/freeze/SKILL.md.tmpl` 按 [Skill Build](scripts/gen-skill-docs.md) 的等级表不带前言。

模板展开和宿主改写按 [Skill Build](scripts/gen-skill-docs.md)、[Host Documents](scripts/host-docs.md)；Claude 产物保留本 Skill frontmatter 的 Edit/Write Hook，Codex 的原生注册由运行时安装接线承担。源模板在 Setup 开头说明 AGY 的启用与检查方式，随后说明 Claude 的原生挂载。Codex 由 rewriteCodexSafetySkill 的 Freeze 分支把 Claude 段落替换为 activate 命令和原生确认条件。各宿主都先确认启用，再取得用户目录。各宿主正文分别描述本宿主的入口和实际保护工具，挂载来源、入口顺序和生命周期说明与本合同一致。

| Responsibility | Wiring |
|---|---|
| Claude 启用与会话范围 | Skill frontmatter 的 Edit/Write Hook → 宿主管理的本会话作用域 |
| AGY 启用与编辑 | `hooks/agy/safety-hook.ts` → 通过改写命令确认启用；读取 `write_file`、`edit_file` 的实际写入目标 |
| Codex 启用请求 | Codex 入口正文 → parax-freeze.ts activate → PreToolUse(Bash) |
| Codex 启用事实与确认 | safety-hook → 原生 session_id 与固定的状态目录 → 私有 freeze 记录 → additionalContext |
| 目录询问、执行和结果说明 | skills/freeze/SKILL.md.tmpl → 路径原值、选项或自由输入 → 状态命令的真实结果 |
| 项目边界入口 | bin/parax-freeze.ts 的 set/read/clear |
| 项目标识、边界格式和文件事务 | lib/config/settings.ts、lib/safety/freeze.ts 与文件事务工具 |
| Claude 编辑决定 | 本会话 Skill Hook → hooks/claude/freeze-hook → TS 共享边界判断 |
| Codex 编辑决定 | PreToolUse(apply_patch) → 本会话 freeze 记录 → 当前项目边界 → 全部目标判断 |
| 显式解除 | skills/unfreeze/SKILL.md.tmpl → 当前项目 clear；会话作用域保留 |
| 会话结束 | Claude 原生作用域结束；Codex SessionEnd 删除整个会话目录 |
| Careful 关系 | 开启、重设、解除各自隔离；宿主真正结束会话时复用共同清理 |

## Verification

向隔离 Hook 子进程喂 JSON，检查真实退出、可解析的决定和具体原因；用临时目录验证空格、目录分隔符和最终符号链接。只把路径与补丁作为检查输入，不实际执行被拒绝的编辑或破坏性命令。

定向验证覆盖 Branches 全部业务：Claude 的原生 Skill 挂载；Codex 的规范启用请求、真实原生确认、会话记录和 changed=false；设置、重设、状态严格读取、发布及清理失败、显式解除、会话结束、跨轮和跨会话、切换项目、各宿主输入、补丁全目标及移动两端、真实路径、新文件、坏输入和拒绝协议。目录与状态 CLI 使用隔离 HOME 和 TMPDIR；`PARAX_STATE_ROOT` 只在单个测试内设置，各测试独立使用临时状态目录。
