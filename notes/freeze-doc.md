# Freeze Contract

## Purpose

`freeze` 把当前宿主会话的文件编辑限制在用户指定的一个目录内。Claude 检查 `Write`、`Edit`；Codex 检查 `apply_patch` 的全部编辑目标。边界外操作直接拒绝，不进入 Careful 的单次批准流程。

它防止误改无关文件，不是操作系统安全边界。Bash、其他未接入的写文件工具和外部进程不受这道编辑检查保护；`PASS` 只表示 Freeze 没有追加限制，不替代宿主权限或用户授权。

本入口可独立运行。输入是用户明确的目录，不依赖 Plan、评审结论、CASE 或其他上游产物；上游未做、只完成部分工作、没有计划，都不改变目录检查。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、两宿主生成目录和构建失败 |
| [Host Documents](scripts/host-docs.md) | 调用名称、frontmatter、安装路径和 Codex 安全 Hook 说明的改写 |
| [Natural Expression](scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.md) | 通过现有 `MAKE_AI_SPEAK_LIKE_A_HUMAN` 占位直接引用自然表达规则 |
| [Careful](careful-doc.md) | Bash 危险命令检查与批准；不替代 Freeze 的编辑边界 |

`unfreeze` 是同一项目边界的显式删除入口，通过现有 `parax-freeze.ts clear` 接线。合同链接用于开发时核对；业务项目实际消费安装后的 Skill、Hook、状态命令及项目状态文件。

## Inputs and Outputs

| Item | Contract |
|---|---|
| Directory | 用户确定的绝对路径或相对于本次请求工作目录的路径；名称中的空格、引号等按原值传递 |
| Project | 使用同一请求上下文的项目标识；显式合法 `SLUG` 优先，否则沿 `deriveSlug` 从 origin、仓库根目录、当前目录依次推导 |
| State root | 默认 `$HOME/.parax`；覆盖值使用宿主启动环境中的绝对 `PARAX_STATE_ROOT`。两宿主的入口、Hook 和状态命令使用同一个固定根；相对覆盖值或无法统一的根停止设置 |
| Session scope | Claude 由本 Skill 的原生 Hook 挂载管理；Codex 由原生事件身份对应的私有会话记录管理。均为当前会话范围，与项目边界文件是否存在分开判断 |
| Codex activation | `activate` 的普通命令结果仅为 `requested=true`；成功依据是当前原生 Hook 返回的 `mode=freeze`、`active=true`、`session_id`、`slug`、`state_root` 确认 |
| Set result | 退出码为零且有效的 JSON：`changed`、`path`、`boundary` |
| Read result | 退出码为零且有效的 JSON：`active`、`path`、`boundary`；`active` 表示项目边界存在，不证明当前会话的 Hook 已启用 |
| Edit decision | Claude 使用嵌套的 `permissionDecision: "deny"`；Codex 使用 `decision: "block"`；放行使用空决定 `{}` |
| User result | 明确显示实际物理目录、受保护的工具和当前会话范围，说明再次 Freeze、Unfreeze 和会话结束的作用 |

## Flow

```text
生成与安装
  ├─ 宿主 frontmatter、命令路径或正文投影不能表达本合同
  │    └─ 停止发布并报告具体不匹配，按公共合同取得必要授权
  └─ Claude 原生 Skill 挂载、Codex 原生注册及各自正文一致 → 进入 Freeze

进入 Freeze（独立运行，不读取规划产物）
  ├─ 原生 Hook 未启用、未获所需信任或挂载失败 → 停止，不宣称已启用
  ├─ 非法项目、相对覆盖根或固定状态根无法统一 → 停止，不写入别处
  └─ 按实际宿主建立当前会话范围
       ├─ Claude → 宿主加载 Skill frontmatter 的 Edit/Write Hook
       │    ├─ 宿主报告挂载不可用 → 停止
       │    └─ 本会话挂载就绪 → 取得用户目录
       └─ Codex → 在询问目录和 set 之前执行 activate
            ├─ 不是规范的独立启用请求 → 不激活，沿原有工具处理
            └─ 原生 PreToolUse(Bash) 取得 session_id、cwd、项目和固定根
                 ├─ 身份或上下文无效、会话记录发布或读回失败
                 │    └─ 拒绝本次请求并说明原因，不输出启用成功确认
                 └─ 写入并读回当前会话的 freeze 记录
                      └─ 原生 additionalContext 返回本次启用确认
            检查本次调用结果
              ├─ 命令失败、只有 requested=true、缺少原生确认或上下文不一致
              │    └─ 停止，不调用 set，不宣称保护已启用
              └─ 命令成功且原生确认匹配 → 取得用户目录

取得用户目录
  ├─ 缺少目录 → 用宿主提问工具收取路径
  │    ├─ 用户取消、未回答或无法取得回答 → 停止，不改变项目边界
  │    └─ 已回答 → 校验输入
  └─ 已明确提供目录 → 校验输入
       ├─ 空值、纯空白、不存在、非目录、物理根目录或无法表示
       │    └─ 报错停止，未发布新边界
       ├─ 项目或固定状态根与本次上下文不一致 → 报错停止
       └─ 项目、固定根和物理目录可确定 → set
            ├─ 旧边界不可读或不合法 → 停止，由用户决定是否 Unfreeze
            ├─ 合法且相同 → changed=false，会话已经启用
            ├─ 缺席或合法但不同 → 加锁、原子替换、读回 → changed=true
            └─ 命令失败、输出无效或发布后确认失败 → read 当前状态
                 ├─ 可读 → 说明实际边界或缺席，仍报告设置未成功确认
                 └─ 不可读 → 说明当前状态无法确认，不承诺回滚
            changed=false/true 且成功 JSON 有效
              └─ 告知真实目录、受保护工具和当前会话范围

后续 Hook 调用
  ├─ 输入不能解析、形状错误或事件范围无法确定 → 有效拒绝，说明检查失败
  └─ 输入有效
       ├─ Codex 的规范 activate 请求 → 返回上述启用流程
       ├─ 其他非编辑事件 → Freeze 不追加限制，其他检查按自身规则处理
       └─ 受保护编辑事件
            ├─ Claude → 由本会话原生 Skill Hook 执行检查
            └─ Codex → 按真实 session_id 读取本会话 freeze 记录
                 ├─ 真正缺席 → 本会话未启用，不读取项目边界、不追加限制
                 ├─ 记录损坏或不可读 → 拒绝，不改报未启用
                 └─ 记录有效 → 本会话已启用
            当前会话已启用 → 严格读取当前项目边界
              ├─ 缺席 → 不追加目录限制
              ├─ 读取失败、格式错误或边界物理位置无法确认 → 拒绝
              └─ 边界有效 → 提取本次全部编辑目标
                   ├─ 目标缺失、类型错误或补丁目标不能完整确定 → 拒绝
                   └─ 解析全部实际受影响位置
                        ├─ 相对路径、空格、符号链接和 .. → 按请求 cwd 与真实文件系统解析
                        ├─ 新文件 → 解析已有父目录，保留尚不存在的后缀
                        ├─ 已有文件写入 → 判断最终文件目标
                        └─ 删除或移动原位置 → 判断目录项位置；Move 同时判断新位置
                        汇总解析结果
                          ├─ 循环、权限错误、非法路径或父路径不是目录 → 拒绝
                          ├─ 全部在边界内或等于边界 → PASS
                          └─ 任一越界 → 拒绝整个编辑，不执行部分补丁
            状态文件作为编辑目标 → 使用相同包含规则
            拒绝之后 → 说明原因，由用户重新 Freeze 或 Unfreeze；不能换工具绕过

边界与会话变化
  ├─ 再次 Freeze → 按本宿主重新进入设置流程；Codex 启用幂等
  ├─ 同会话切换项目 → 会话启用状态保留，读取当前项目边界
  ├─ 用户调用 Unfreeze → clear 当前项目边界，保留会话 Hook/启用范围
  │    ├─ valid → 删除并返回原边界
  │    ├─ corrupt → 显式移除坏边界，boundary=null
  │    ├─ absent → 幂等成功，changed=false
  │    └─ 删除或确认失败 → 报错，不宣称解除
  ├─ Skill 正文结束、普通回复结束或同会话压缩 → 后续轮次继续检查
  ├─ 真正 SessionEnd
  │    ├─ Claude → 宿主结束本会话的 Skill Hook 作用域
  │    └─ Codex → 既有整体会话目录清理删除 freeze 记录
  │    两端均保留项目边界，不影响其他已启用会话
  ├─ 新会话 → 未加载本 Skill/无本会话记录，不因旧边界文件自动启用
  └─ 同项目多个已启用会话 → 每次读取最新共享边界

能力和宿主异常
  ├─ Bash 或其他未接入的写入方式 → 如实说明不受编辑保护，不能借此绕过用户边界
  └─ 宿主报告 Hook 未执行、超时、进程失败或输出无效
       └─ 说明本次保护未确认，按真实工具结果报告，不宣称已拦截或撤销编辑
```

## Setup and Lifecycle

### Claude Activation

Claude 直接采用 Skill 级原生挂载：`skills/freeze/SKILL.md.tmpl` 的 frontmatter 分别声明 `PreToolUse(Edit)`、`PreToolUse(Write)`，两项均调用安装后的 `hosts/claude/hooks/freeze-hook`。挂载来源是本 Skill，生效范围由宿主管理；本会话加载 Freeze 后才参与编辑检查，未加载 Freeze 的其他会话不因项目文件存在而受限。

这是 Claude 的唯一 Freeze 检查挂载点。进入 Skill 即由宿主建立其会话作用域，随后取得用户目录；Claude 的设置流程直接使用 set/read/clear。原生挂载未就绪、被禁用、未获所需信任或宿主报告加载失败时，停止并说明实际原因。不能拿磁盘边界存在当作挂载成功。

Skill 正文结束、普通回复结束和同会话上下文压缩不结束这份作用域；真正会话结束由宿主结束作用域。Unfreeze 删除项目边界后，仍在本会话注册的 Hook 因边界缺席不追加限制。这与参考 Freeze/Unfreeze 的挂载、消费和解除顺序一致。

### Codex Activation

Codex 使用现有 `hooks.json` 原生配置和 `hosts/codex/hooks/safety-hook`。同步 `PreToolUse` 的同一处理声明以 `Bash|apply_patch` 匹配启用请求及后续编辑；`SessionEnd` 沿现有声明调用相同处理器。启用确认来自实际执行的这项原生声明，不以一个不相关 Hook 的成功推断编辑检查可用。原生信任由宿主与用户管理。

Codex 入口在询问目录、set 和任何编辑之前执行：

```bash
bun "${PARAX_ROOT}/bin/parax-freeze.ts" activate
```

`activate` 不接收会话编号、令牌或其他参数。CLI 自身只返回 `{ "requested": true }`，表示发出启用请求。实际激活动作由同步 `PreToolUse(Bash)` 完成：识别安装根中该入口的完整独立调用，从原生事件取得 `session_id`、`cwd`，按既有项目规则取得 `slug`，使用宿主启动环境中的固定绝对状态根。显示命令的文本、其他脚本、复合命令和 set/read/clear 不能被当作 activate；不能只凭命令结尾含某段文字就激活。

处理器把固定 `active\n` 写入本会话的私有 freeze 记录，沿现有原子写入方式发布并读回。重复启用同一会话是幂等操作。身份、项目、根无效，或发布、读回失败时，返回有效拒绝及具体原因，不输出成功确认。写入成功才通过原生 `hookSpecificOutput.additionalContext` 返回下面的 JSON 文本：

```json
{
  "mode": "freeze",
  "active": true,
  "session_id": "<native-session-id>",
  "slug": "<current-project>",
  "state_root": "<fixed-absolute-state-root>"
}
```

外层 Hook 输出的 `hookEventName` 为 `PreToolUse`，`additionalContext` 为包含上述 JSON 的字符串。入口只接受当前 activate 调用的真实 Hook 上下文，字段须与该原生事件一致；普通 stdout、历史反馈、`requested=true` 或 `read.active=true` 都不能代替它。命令非零、没有原生确认、反馈不匹配或宿主报告 Hook 执行失败时，停止后续设置，不宣称开启成功。成功后，状态命令使用确认中的 `slug` 和绝对 `state_root`，目录仍按请求的工作目录解析。

启用记录只表示当前会话开启了 Freeze，不保存边界值，也不为每个项目设置第二层开关。项目由每次原生事件的上下文确定，边界从该项目的唯一文件读取。这样与 Claude 的会话级挂载范围相同，同时保留 ParaX 的项目文件隔离。

### Directory and Lifecycle

宿主会话范围就绪后，取得用户确定的目录。未给出目录时必须提问并允许输入准确路径，不能替用户选择仓库根目录；已明确给出路径时直接使用。提问采用宿主实际支持的输入格式；没有收到回答、用户取消或提问能力不可用时停止，不发布新边界。会话作用域和旧项目边界按各自规则保留，不把取消设置当作 Unfreeze。

目录始终作为一个参数传给 TS 入口，按实际宿主正确引用，不把用户路径当 shell 代码、变量表达式或通配表达式执行。相对目录使用本次请求的真实工作目录；不能用 Hook 包目录、安装目录或旧会话目录代替。目录可位于当前仓库之外，只要这是用户明确选择的合法目录。

`set` 将已有目录解析为物理绝对路径，拒绝空值、纯空白、不存在、非目录、文件系统根目录和状态格式无法表示的路径。目录内部及名称两端的合法空格保留；保存时只有一个结尾 `/` 和一个最终 LF。有效项目标识沿既有校验，不接受会改变项目状态目录层级的值。默认状态根为 `$HOME/.parax`，覆盖根须在宿主启动环境中已是绝对值；相对覆盖值或读写根无法统一时停止，不能在后续工具的不同 cwd 中重新解释。

会话范围与项目配置是两件事。`set` 相同合法边界返回 `changed=false` 时，本次会话仍已通过原生挂载或 activate 启用。一个项目只有一份边界；再次 Freeze 成功后，已启用会话在下一次检查时读取新值，Unfreeze 删除它后不再追加目录限制。改变工作项目时保留本会话启用状态，改读对应项目的边界，不拿另一个项目的文件判断，也不按编辑目标所在目录冒充项目切换。

单个会话结束只结束自身检查，不删除其他会话仍在消费的项目边界。Codex 复用已有 `SessionEnd` 对整个会话目录的清理；Freeze 的启用、重设、解除不主动操作 Careful 的开启、pending 或批准状态。宿主真正结束整个会话时，共同清理其中的会话状态是同一个既有结束动作。

磁盘上的项目边界可以保留，但新会话必须重新调用 Freeze。未结束会话的正文结束、回复结束或压缩都不能代替 SessionEnd；退出或钩子运行异常按宿主真实结果报告，不能假称已经清理或已经拦截。

## State and Commands

唯一项目边界文件为：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt
```

| Artifact | Format | Writer | Consumer |
|---|---|---|---|
| `freeze-dir.txt` | 普通 UTF-8 文件；一行规范物理绝对目录，结尾为 `/` 和恰好一个 LF；最多 4097 字节 | `bin/parax-freeze.ts set` → `writeFreezeBoundary` | 当前会话已启用的 Claude、Codex 编辑 Hook；`read`；`clear` |
| 既有写入锁及原子临时文件 | 由现有文件事务工具管理，不作为生效边界 | `set`、`clear` 的现有事务调用 | 事务工具及本入口的定向临时文件清理 |
| Claude 会话 Hook 作用域 | 原生 Skill 挂载，不写入项目边界正文 | 宿主加载本 Skill 的 frontmatter | 同会话 Edit/Write；宿主会话结束 |
| `${STATE_ROOT}/codex-hooks/sessions/<session-key>/freeze` | 普通文件，固定字节 `active\n`；目录 `0700`、文件 `0600` | 原生 PreToolUse(Bash) 的 activate 分支 | 同会话 apply_patch；既有 SessionEnd 整体目录清理 |

Codex 的 `<session-key>` 直接沿既有 `sessionStateDir(session_id)` 的转换规则，身份来自原生事件。会话记录只把真正缺席视为未启用；记录损坏、不是普通文件、是符号链接或无法读取时，编辑检查拒绝，不能当作新会话。项目和边界不存入这份记录，避免与共享项目文件形成两份配置。

项目边界状态读取只把真正缺席视为未设置。空文件、无最终 LF、多行、多余斜杠、相对目录、`/`、无效 UTF-8、超长内容、状态文件符号链接或非普通文件，都不是缺席。读取或权限错误保留为错误，不能当作未启用而放行。检查时还须确认边界仍对应保存的物理目录；目录无法解析或被符号链接改指时拒绝，不把新的目标默认为获准范围。

状态文件按 `0600`、项目状态目录按 `0700` 管理。`set` 在校验输入后，通过既有锁串行化更新；只有缺席或合法旧状态可以发布新值。相同边界返回 `changed=false`；不同边界通过现有原子替换发布，读回相符才返回 `changed=true`。不能覆盖坏状态来掩盖其存在；用户可通过显式 Unfreeze 处理它。

共享项目边界使用 set/read/clear 三种操作；Codex 的 activate 只请求会话启用。`${PARAX_ROOT}` 指安装根，安装后的命令须能定位对应运行时；`$STATE_ROOT` 是本次已固定的绝对根，`$SLUG` 来自同一个已确定的项目上下文。Claude 沿既有项目与根定位规则取得它们，Codex 使用原生确认中的值；目录占位必须作为一个正确引用的参数传入：

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" set <directory-argument>
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

| Action | Successful JSON | Meaning |
|---|---|---|
| `activate` | `{ "requested": true }` | Codex 内部请求已发出；必须另有当前原生 Hook 的成功确认，不能单凭此结果宣称保护生效 |
| `set` | `{ "changed": true, "path": "<state-file>", "boundary": "<physical-directory>/" }` | 新值已发布并确认；相同合法值用 `changed=false` |
| `read` | `{ "active": true, "path": "<state-file>", "boundary": "<physical-directory>/" }` | 当前存在合法项目配置；缺席时 `active=false`、`boundary=null` |
| `clear` | `{ "changed": true, "path": "<state-file>", "removed": "valid", "boundary": "<previous-directory>/" }` | 删除合法状态；`corrupt` 时边界为 null，`absent` 时 `changed=false` 且边界为 null |

set/read/clear 只有退出零且 JSON、字段类型、状态路径和边界值符合本合同，才使用成功结果。非零退出或无效结果必须报告；发布前失败没有新值，发布后失败则可能已有新值，不能笼统承诺旧边界一定没变。使用现有 `read` 确认实际状态：可读就说明实际边界或缺席，不可读就说明无法确认；读回不把失败的设置自动改报成功，也不自动清除或回滚状态。

`clear` 只删除当前项目的边界状态。`removed=corrupt` 表示既有状态未通过严格读取且已被显式移除，不宣称读取过它的有效边界；删除失败仍是失败。确认解除时核对成功结果及实际缺席。未启用过 Freeze 或文件已不存在时，Unfreeze 是幂等操作。

## Edit Policy

### Event and Input

检查发生在受保护工具执行前。解析完整 JSON 和实际工具输入类型，不从原始文本用正则截取 JSON 字段。Codex 先分发规范的 activate 请求，其余非编辑事件不追加 Freeze 限制，并沿其他安全检查自身的规则处理。Claude 的执行资格来自本 Skill 的原生会话挂载；Codex 按真实 session_id 读取本会话记录，未启用时不读取项目边界。无法解析输入、无法可靠识别事件、会话记录损坏或发生可捕获的检查错误时，输出有效拒绝并说明原因，不能猜作未启用或非编辑事件。

当前会话已启用且项目边界有效时，Claude 的 `Write`、`Edit` 必须有非空字符串 `file_path`。合法非文件事件缺少 `file_path` 不等于编辑事件可以省略目标；已知编辑事件缺少目标或字段类型错误必须拒绝。

Codex 解析实际 `apply_patch` 输入，收集全部 Add、Update、Delete 目标及 Move 的原路径和新路径。相对路径以该事件的 `cwd` 为准；只有宿主未提供且进程工作目录确实代表本次请求时，才用进程目录。保留路径本身的合法空格；不能因为补丁中部分行可识别，就忽略其他无法确定的编辑目标。

### Physical Paths

比较操作实际改变的文件系统位置，不只比较 `resolve` 得到的字面字符串。内容写入解析父目录和最终组件的符号链接，相对链接以链接所在目录为基准；`..` 按实际文件系统路径语义处理，不能先折叠字面组件而跳过符号链接的真实目标。

删除链接或移动原位置时，被改变的是该路径的目录项，须解析其父目录并检查该目录项所在位置，不能只检查它指向的文件。Move 还必须检查新写入位置。按实际操作提取全部受影响位置；不能因为一个边界外链接指向边界内，就允许删除或搬走边界外的链接本身。

目标尚不存在时，解析能够确认的已有父目录，再连接尚不存在的合法后缀；缺失的新文件本身不是越界或读取故障。符号链接无法解析、循环、权限不足、路径非法或已有父路径不能作为目录时，不能据此证明目标在边界内，拒绝并报告。

目标的实际位置等于边界，或位于边界目录树内，才通过。目录分隔符必须完整匹配：`/src-old` 不是 `/src` 的子目录；边界内名为 `..cache` 的正常目录不能仅因名字以两个点开头就被误拒绝。内容写入经边界内链接指向外部时拒绝，经外部链接实际写入边界内时按实际目标判断；删除或移动目录项仍按前述目录项规则判断。

状态文件本身遵循同一包含规则，不因它是控制文件而享有 Write/Edit 或 apply_patch 例外。Freeze 和 Unfreeze 通过已列出的状态命令设置、删除它；这不把 Bash 变成受保护编辑工具。

### Decisions

所有编辑目标都通过才返回空决定；任一目标越界或无法可靠判断，拒绝整次调用，不执行部分补丁。明确区分越界、坏输入、状态错误和路径解析错误，不把权限错误说成“文件为空”。拒绝原因和路径使用真实 JSON 编码，保证引号、换行等不会破坏宿主协议。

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

拒绝之后，模型只能说明实际边界及失败原因。用户可以重新选择目录或显式 Unfreeze；Careful 的命令批准不能放行这次越界编辑，也不能用换到 Bash 写同一文件的方式替用户绕过已要求的边界。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无计划、上游未做或只完成部分工作 | 正常独立处理 | 使用用户目录与当前项目上下文 | 不读取或制造规划产物 |
| 宿主 frontmatter、路径或正文投影与合同不一致 | 停止发布并报告准确缺失 | 沿公共合同处理必要授权 | 不能把旧挂载说明或错误宿主说明装入产物 |
| 原生 Hook 未启用、未获所需信任或挂载失败 | 停止设置并说明具体原因 | 不发布新边界，不宣称已启用 | 原生可用性与会话启用分别确认 |
| Claude 进入 Freeze | 原生挂载 Edit/Write 检查，再取得目录 | 本 Skill frontmatter → 安装后的 freeze-hook | 未调用本 Skill 的会话没有这份挂载 |
| Codex 收到规范 activate | 启用当前会话并返回原生确认 | PreToolUse(Bash) → session_id → 原子写入及读回 freeze 记录 → additionalContext | 原生身份、项目、绝对根与确认一致 |
| 展示文本、其他脚本、复合命令或其他状态操作 | 不当作启用请求 | 只识别完整的规范入口调用 | 命令中出现 activate 字样不能激活 |
| Codex 启用身份或上下文无效、发布或读回失败 | 拒绝请求并报告 | 返回原生拒绝，不输出成功确认 | 失败不能伪装为 active=true |
| Codex 命令失败、只有 requested=true、没有原生确认或反馈不匹配 | 停止设置 | 不执行 set，不宣称保护生效 | 普通 stdout、旧反馈及 read.active 均不能替代本次确认 |
| Codex 重复启用同一会话 | 幂等确认 | 写入并读回同一固定记录 | 不新增另一份会话或项目配置 |
| 缺少目录或已经明确给出目录 | 缺少则询问，已有则使用原值 | 宿主提问工具或已给出的路径 | 使用用户确定的准确目录 |
| 取消、未回答或无法取得回答 | 停止设置 | 不调用 set 改边界 | 项目边界原有字节或缺席状态不变，会话作用域按自身规则保留 |
| 非法项目、相对覆盖根或状态根不能统一确定 | 报错停止 | 不转用另一个项目或根 | writer 与 reader 使用同一个固定绝对根 |
| 目录空白、不存在、非目录、根目录或不能表示 | 报错，不发布 | set 输入及物理目录校验 | 无新边界被发布 |
| 状态缺席、相同合法值、不同合法值 | 分别建立、幂等、替换 | 既有锁、原子写入及成功结果 | changed、规范内容和实际读回相符；changed=false 不取消本次会话启用 |
| 旧状态损坏或不可读 | 停止设置，说明可显式 Unfreeze | 不先删除或覆盖坏状态 | 不能把错误改报缺席 |
| 设置命令或成功结果失败 | 报告并确认当前状态 | read 可读则显示实际值，不可读则保留未知 | 不误称成功或承诺所有失败都回滚 |
| 输入不能解析或事件范围无法确定 | 拒绝 | 宿主能识别的拒绝 JSON | 没有把解析错误当 PASS |
| 规范启用请求之外的合法非编辑事件 | 不追加 Freeze 编辑限制 | 沿原有工具及其他检查处理 | 不把缺少文件字段的非编辑事件误判越界 |
| Codex 本会话记录真正缺席 | 视为未启用 | 不读取项目边界，Freeze 不追加限制 | 另一会话开启及项目旧文件都不能开启本会话 |
| Codex 会话记录损坏、非普通文件、符号链接或不可读 | 拒绝编辑 | 严格读取本会话记录并返回准确错误 | 不把记录错误当成未启用 |
| 已启用会话但项目状态缺席 | 不追加目录限制 | 严格读取返回缺席 | 不混同读失败和缺席 |
| 已启用会话的状态错误或物理边界无法确认 | 拒绝 | 保留准确错误 | 空文件、符号链接、非法编码、失效边界等均不放行 |
| 编辑目标缺失、类型错误或补丁目标不完整 | 拒绝整个调用 | 完整解析工具输入及全部目标 | 不能只检查可识别的部分 |
| 目标包含相对路径、空格、符号链接或 `..` | 按真实目标判断 | 使用请求 cwd 和文件系统解析 | 内部正常文件与真实越界分开 |
| 新文件或新目录后缀尚不存在 | 判断已有父目录与剩余后缀 | 正确处理既有符号链接后做包含检查 | 缺失的新文件不自动拒绝或放行 |
| 删除链接或移动原位置 | 检查实际改变的目录项及移动的新位置 | 解析目录项父目录，不把目标文件当成唯一受影响位置 | 外部链接即使指向内部，也不能在外部被删除或搬走 |
| 路径循环、权限错误、非法路径或父路径不是目录 | 拒绝 | 说明无法判断的原因 | 不用字面路径猜测放行 |
| 所有目标在边界内或等于边界 | PASS | 空决定 | `/src` 与 `/src-old` 区分；内部 `..cache` 正常通过 |
| 任一目标越界，含移动的任一端 | 拒绝整个编辑 | Claude deny 或 Codex block | 没有部分执行，也没有单次越界批准 |
| 状态文件被编辑工具作为目标 | 使用普通包含规则 | 不设置控制文件例外 | 状态文件在边界外时同样拒绝 |
| 再次 Freeze | 走完整设置流程 | 合法新值替换同项目边界 | 已启用会话下次读取最新值 |
| Unfreeze 遇到 valid、corrupt、absent | 显式删除或幂等成功 | clear 的现有字段及缺席确认 | 状态、changed、removed 与事实相符 |
| Unfreeze 删除或确认失败 | 保留失败结果 | 不宣称解除 | 当前状态能够确认或明确报告未知 |
| 同会话切换项目 | 保留会话启用范围，读取当前项目边界 | 原生事件 cwd/合法 SLUG → 对应项目文件 | 不按目标文件位置切换项目，不增加每项目启用开关 |
| Skill 正文结束、普通回复结束或同会话压缩 | 继续检查 | 保留原生作用域或 Codex 会话记录 | 不能将这些事件当作 SessionEnd |
| 真正 SessionEnd | 停止本会话检查，保留项目边界 | Claude 原生作用域结束；Codex 既有整体目录清理 | 不删除其他会话的记录或共享边界；Freeze 无独立结束动作 |
| 新会话面对已有项目边界 | 保持未启用 | Claude 未加载本 Skill；Codex 无本会话记录 | 磁盘边界不能自行激活新会话 |
| 同项目多个已启用会话 | 共同读取项目边界，生命周期各自独立 | Freeze 更新和 Unfreeze 删除共享配置；结束会话只影响自身 | 不用一方退出替其他会话清除配置 |
| Bash 或其他未接入写入方式 | 如实说明覆盖范围 | 沿宿主和调用方授权，不能借换工具绕过用户边界 | 不宣称系统级隔离；Freeze 启用、重设、解除不操作 Careful 状态 |
| 宿主报告 Hook 未执行、超时、进程失败或输出无效 | 说明本次保护未确认 | 按真实工具结果报告，不能撤销已发生的编辑 | 不把 Hook 失败当成成功拦截 |

## Alignment

参考根为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。Claude 的挂载与生命周期直接对应参考生成 Skill `freeze/SKILL.md:13–24、73–101` 和 Unfreeze `unfreeze/SKILL.md.tmpl:42–44`；Codex 使用其真实原生事件承接相同会话保护。

结构逐项对应如下：

| Structure | Reference | ParaX |
|---|---|---|
| frontmatter 身份与版本 | name、version、description | name、metadata.version、description，沿自有文档结构 |
| 调用提示 | triggers；description 内的使用说明 | when_to_use、description 与正文调用说明 |
| 工具 | Bash、Read、AskUserQuestion | 相同工具职责，宿主调用名称按已有投影 |
| Claude Hook | Skill frontmatter 中 Edit、Write 两项 PreToolUse | 相同挂载位置和事件，命令指向现有 TS 边界 Hook |
| sensitive 字段 | 源模板有 sensitive，参考生成 Skill 未保留 | 按现有宿主元数据政策处理，执行授权由宿主控制 |
| 前言 | 无前言 | 无前言 |
| 占位和生成器 | 无直接占位 | 唯一直接占位 MAKE_AI_SPEAK_LIKE_A_HUMAN，沿现有生成器 |
| 目录与状态命令 | cd/pwd、gstack-paths、mkdir/echo、Unfreeze 删除 | TS set/read/clear，沿既有项目路径与文件事务 |
| 编辑检查命令 | check-freeze.sh 与共享 JSON 提取 | Claude 的 freeze-hook 与共享 TS 边界策略；Codex 的 safety-hook |
| Codex 入口 | 该参考模板声明 Claude Skill Hook | 原生配置、Bash activate、会话记录、apply_patch 和 SessionEnd |
| 产品统计 | 内联 skill-usage 统计与 Hook 统计 | 业务产出为边界、启用范围和编辑决定 |

差异只按既定类别处理：去掉人物角色视角、参考产品自身业务、用户明确不要的功能、同一机制的 TS 严格实现、用户要求的业务、自有动态构建。Claude 沿原生 Skill 挂载，Codex 按已要求的宿主适配建立同样的会话范围；两端分别使用本宿主的入口顺序。

| Reference | ParaX Contract | Basis |
|---|---|---|
| `freeze/SKILL.md.tmpl:2–17`：独立目录保护，Bash、Read、AskUserQuestion | 同样独立；使用现有宿主工具对应关系 | 相同入口职责 |
| `:18–29`：Skill 的 Edit/Write Hook | Claude 原样采用本 Skill 的 Edit/Write 原生挂载；Codex 原生配置覆盖 activate 与 apply_patch | Claude 挂载及时机一致；Codex 为已要求宿主的同一保护适配 |
| `:30`：`sensitive` 元数据 | frontmatter 按现有 Host Documents 合同处理，权限仍由宿主控制 | 自有动态构建 |
| `:35–36`：越界阻止而非告警 | 硬拒绝，不使用 Careful 单次批准 | 同一权限结果 |
| `:38–40` 及 Hook 的产品统计调用 | 业务产出为边界配置和编辑决定 | 去掉参考产品自身统计业务 |
| `:45–50`：询问准确目录 | 取得用户已明确给出或提问后确认的目录 | 同一输入责任 |
| `:52–56`：cd、pwd 解析绝对目录 | `set` 解析物理目录并拒绝非法目标 | TS 固定同一目录解析，避免失败值成为根边界 |
| `:58–65`：路径解析、mkdir、echo 保存一行边界 | `freezeStatePath`、严格格式、锁和原子替换 | 同一状态生产；按已定项目目录合同落到 projects/slug |
| `bin/gstack-paths:27–40` 与 `freeze/bin/check-freeze.sh:34–42` 的状态定位 | writer、read、clear 和两宿主 Hook 使用同一固定项目位置 | 保留自有目录合同，不复制不同读写根的歧义 |
| `:68–70、87–96`：重新 Freeze、Unfreeze、会话结束 | 两宿主按会话启用；重设和显式删除项目配置，结束只停止本会话 | 对齐保护生命周期；Codex 的私有记录只承载原生会话范围 |
| `freeze/bin/check-freeze.sh:21–32、62–79`：完整 JSON、坏输入拒绝、非文件输入放行 | 完整解析事件；受保护编辑缺目标拒绝，合法非编辑事件放行 | 同一机制的准确事件识别 |
| `:44–60`：读边界，空值放行 | 严格读取，只有缺席不追加限制；坏状态拒绝 | TS 把参考 fail-closed 目标落实到状态读取 |
| `:81–116`：路径及最终符号链接解析 | 真实目标与新文件父路径解析 | 相同实际路径判断 |
| `:118–134`：完整目录前缀或边界本身匹配 | 等于边界或真实子路径通过，其余拒绝 | 同一包含规则，不误拒绝正常的两点开头名称 |
| `freeze/SKILL.md.tmpl:77–79`：嵌套 deny | Claude 嵌套 deny；Codex block | 既有宿主协议适配 |
| `:94–95`：未覆盖 Read、Bash 等，不是安全边界 | 明确实际覆盖范围并保留用户授权限制 | 相同能力边界 |
| `unfreeze/SKILL.md.tmpl:30–44`：删除边界，Hook 无状态时放行 | 现有 clear，区分 valid、corrupt、absent 和失败 | 同一解除接口，TS 固定状态处理 |
| `investigate/SKILL.md.tmpl:28–39、116–138`：其他入口使用同一 Hook 与边界文件 | 直接调用方沿同一状态接口和会话范围接入，不产生另一种文件格式 | 只核对共用接口；本合同不改变其他入口业务 |
| 参考 Freeze 无前言、无生成器占位 | ParaX Freeze 无前言；唯一直接占位为 `MAKE_AI_SPEAK_LIKE_A_HUMAN` | 自有动态构建 |
| 参考内联 Bash 与共享 JSON 提取脚本 | TS set/read/clear、共享边界判断和已有宿主构建；Codex 入口另执行 activate | TS 固定同一状态与判断；Codex 激活在询问目录和 set 之前，按真实宿主事件接线 |

## Build and Runtime Wiring

Claude 的 Freeze 检查由本 Skill frontmatter 声明并随本会话生效。生成后的两项 Edit/Write 命令均定位安装后的 `hosts/claude/hooks/freeze-hook`，由 TS 调用共享边界策略。Claude 正文对应“原生 Skill 挂载 → 取得目录 → set → 结果说明”，Unfreeze 对应“clear → 当前会话 Hook 因边界缺席不限制”。

Codex 继续通过现有原生注册安装同步 `PreToolUse(Bash|apply_patch)` 和 `SessionEnd`，处理器为 `hosts/codex/hooks/safety-hook`。实际编辑输入的 `tool_name` 为 `apply_patch`，Bash 与补丁都从 `tool_input.command` 读取。其正文对应“activate → 当前原生确认 → 取得目录 → set → 结果说明”，不会把 Claude frontmatter 当作 Codex 的 Hook 注册入口。

会话身份来自宿主事件 `session_id`，项目来自该事件的真实工作上下文，状态根在宿主启动环境中固定。原生事件和输出格式依据 [Codex Native Hooks](https://learn.chatgpt.com/docs/hooks)：PreToolUse、Common input fields、additionalContext 和 SessionEnd。标准 Skill frontmatter 不提供上述注册作用的依据为 [Codex 0.163.0 parser](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/skills/src/parser.rs#L7-L28) 及 [实际 Skill loader](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/ext/skills/src/loader/host.rs#L346-L394)；这不否认 Codex 原生 Hook 能力。

两端均在编辑执行前同步判断。Claude 使用嵌套 deny，Codex 保留原生兼容 block；可捕获错误返回有效拒绝，宿主未执行、超时、进程失败或输出无效按真实结果报告。普通回复结束、上下文压缩或仅切换对话界面不能自行视为 SessionEnd。

`skills/freeze/SKILL.md.tmpl` 的前言等级和直接占位遵循 Skill Build 与 Natural Expression 合同。自然表达直接占位的消费者为 bdd、careful、checklists、context-restore、context-save、freeze、tdd、unfreeze；带前言 Skill 沿公共前言消费同一规则。

构建沿既有流程：模板展开 → 宿主安全说明改写 → 路径、调用名和 frontmatter 处理 → 安装产物。Claude 的 denylist 保留 Skill hooks；Codex 沿自身 allowlist 输出元数据，其原生注册由运行时安装接线承担。源模板把 Claude 的原生挂载说明放在 Setup 最前、取得用户目录之前；Codex 正文在同一位置必须给出 activate 命令和原生确认条件，沿 rewriteCodexSafetySkill 的 Freeze 分支投影。两份正文分别描述本宿主的入口和实际保护工具。Unfreeze 的直接说明对应当前会话仍保留的原生 Hook/启用范围。公共安全说明改写仍须满足唯一锚点的完整替换；挂载来源、入口顺序和生命周期说明必须与本合同一致。

| Responsibility | Wiring |
|---|---|
| Claude 启用与会话范围 | Skill frontmatter 的 Edit/Write Hook → 宿主管理的本会话作用域 |
| Codex 启用请求 | Codex 入口正文 → parax-freeze.ts activate → PreToolUse(Bash) |
| Codex 启用事实与确认 | safety-hook → 原生 session_id 与固定根 → 私有 freeze 记录 → additionalContext |
| 目录询问、执行和结果说明 | skills/freeze/SKILL.md.tmpl → 当前宿主输入工具 → 状态命令的真实结果 |
| 项目边界入口 | bin/parax-freeze.ts 的 set/read/clear |
| 项目标识、边界格式和文件事务 | bin/parax-slug.ts、lib/freeze-policy.ts 与既有文件事务工具 |
| Claude 编辑决定 | 本会话 Skill Hook → hosts/claude/hooks/freeze-hook → TS 共享边界判断 |
| Codex 编辑决定 | PreToolUse(apply_patch) → 本会话 freeze 记录 → 当前项目边界 → 全部目标判断 |
| 显式解除 | skills/unfreeze/SKILL.md.tmpl → 当前项目 clear；会话作用域保留 |
| 会话结束 | Claude 原生作用域结束；Codex 既有 SessionEnd 整体清理 |
| Careful 关系 | 开启、重设、解除各自隔离；宿主真正结束会话时复用共同清理 |

公共动态构建由其独立合同持有。现有投影不能准确表达本合同的挂载来源、启用步骤或生命周期时，报告具体缺失和影响，取得相应授权后处理；不能为保留旧锚点而把错误说明留在模板或生成产物，也不能私加生成器、占位或无用包装。

## Verification

参考同类方法是 `gstack/test/hook-scripts.test.ts:682–902`：向隔离 Hook 子进程喂 JSON，检查真实退出、可解析的决定和具体原因；用临时目录验证空格、目录分隔符和最终符号链接。只把路径与补丁作为检查输入，不实际执行被拒绝的编辑或破坏性命令。

定向验证覆盖 Branches 全部业务：Claude 的原生 Skill 挂载；Codex 的规范启用请求、真实原生确认、会话记录和 changed=false；设置、重设、状态严格读取、写入前后失败、显式解除、会话结束、跨轮和跨会话、切换项目、两宿主输入、补丁全目标及移动两端、真实路径、新文件、坏输入和拒绝协议。目录与状态 CLI 使用隔离 HOME 和 TMPDIR；覆盖根在单个夹具内设置，不能让并行夹具共用真实用户状态。

散文、流程图、分支表、两宿主生成说明和真实生产消费逐项对应；只被测试调用的判断、替换后无生产调用的脚本和旧散文需在实施时核对。合同静态审查不是产品运行验证。没有执行的免费、浏览器或付费测试如实标为未执行；全量和付费 E2E 沿单独授权。
