# Context Save Contract

## Purpose

`context-save` 保存当前工作的 Git 状态、已作决定、剩余步骤和有用备注，让后续会话可以通过 `context-restore` 继续了解上下文。它记录采集时的工作事实，后续会话结合当前项目状态使用这些上下文。

本入口独立运行，不要求已有 Plan 或完成其他上游流程。只读取工作状态、准备私有输入并保存检查点，或只列出检查点；不实现代码、修改业务产物、运行测试、提交或切换分支。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 二级前言、模板展开、三宿主生成路径、Skill 调用名和工具声明 |
| [Host Documents](scripts/host-docs.md) | 调用名称、路径、frontmatter 和宿主元数据处理 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 二级前言各节及顺序 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 提问格式，提问工具不可用或调用失败时的处理 |
| [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md#flow) | 二级前言在新会话开始或压缩后，通过共享读取库消费本合同的检查点，生成进度提醒 |

`context-restore` 是正式检查点的直接消费者，通过同一 `list --all` 和 `read` 接口取得已解析数据；它的选择、展示和后续动作由其自身流程负责。保存产物和读取接口按本合同统一，恢复入口负责将候选编号绑定到原引用、选择记录、展示上下文和询问后续意图。

## Modes and Inputs

| Input | Mode | Handling |
|---|---|---|
| `/context-save` | Save | 根据当前工作推断简短标题 |
| `/context-save <title>` | Save | 使用用户标题，保留原文与语言 |
| `/context-save list` | List | 只显示当前分支的检查点 |
| `/context-save list --all` | List | 显示当前项目全部分支的检查点 |
| `/context-save resume` 或 `/context-save restore` | Redirect | 提示使用 context-restore 后停止，不自动调用 |

项目标识统一按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug) 合同取得，保存、列表和读取使用同一项目标识、工作目录和状态目录。状态目录为 `${PARAX_STATE_ROOT-$HOME/.parax}`；未设置时使用默认目录；显式覆盖须是非空绝对路径，结尾斜杠、重复斜杠先规范化再使用。项目标识无效、状态目录覆盖值为空或为相对路径，或无法确定安装命令时，报告原因并停止，不转到别的项目或目录。

## Flow

```text
进入 Context Save（独立运行，不改变项目文件或 Git 状态）→ 二级前言
  状态目录覆盖值为空或为相对路径时停止，带结尾或重复斜杠时先规范化再用
  ├─ resume / restore → 提示 Context Restore，停止
  ├─ list / list --all → 进入 List
  └─ 无参数或标题 → 进入 Save

Save
  ├─ 项目、状态目录、工作目录或运行时无法确定 → 报告并停止
  └─ 读取当前工作状态
       ├─ Git 仓库 → 分支、状态、未暂存/已暂存 diff stat、最近 10 条提交
       │    ├─ 尚无提交 → 最近提交为空，保留真实具名分支与工作状态
       │    ├─ detached HEAD → 分支标识为 HEAD，不编造分支名
       │    └─ 实际读取失败 → 报告并停止，不把错误说成干净仓库
       └─ 确认在 Git 仓库外 → 分支 unknown，Git 改动清单为空；说明 Git 信息不适用
       结合对话与以上事实准备交接内容
         ├─ 用户已给标题 → 保留准确标题
         ├─ 未给标题且可推断 → 使用简短标题，不反复询问
         └─ 确实无法推断 → 按 Ask User Format 提问；取消或无法取得标题则停止
         Summary / Decisions Made / Remaining Work / Notes → 只写有依据的当前上下文
       尝试取得会话时长
         ├─ 父进程起始时间可确认 → 由程序算非负整数秒
         └─ 来源不明、不可用或结果无效 → 不传 session_duration_s
       创建私有临时 JSON 输入
         ├─ 创建或写入失败 → 报告并停止，清理本次可确认的临时输入
         └─ 输入已就绪 → save <exact-input-json-path>
              ├─ 文件类型、UTF-8/JSON、字段/结构/大小无效 → 拒绝发布
              └─ 字段合法，路径中的 CR/LF 转义后保留 → 生成保存时间和固定状态
                   ├─ 状态根指向非目录、单库不可写或创建失败 → 拒绝发布
                   └─ 进入 parax.db 写事务 → 按 project_id 和 user_id 查询本人已用的存档键
                        ├─ 基础名未占用 → 使用基础名
                        └─ 已占用，包括同秒同标题同内容 → 加碰撞后缀，选择未占用名字
                        写入 parax_context_checkpoints 和全文索引并返回本次保存的字段
                          ├─ 项目事务失败 → 回滚本次存档和索引写入，报告原错
                          ├─ 退出零但 JSON、字段或路径无效 → 报告错误，不宣称保存成功
                          └─ 退出零且 path/checkpoint/changed 有效 → 告知真实保存结果
              无论成功失败 → 清理本次临时输入；清理失败单独报告，不改写保存结果
              结果不明 → 不自动重试、覆盖或删除正式记录

List
  ├─ 项目、状态目录、分支上下文或命令无法确定 → 报告错误
  └─ 调用 list 或显式请求的 list --all
       ├─ 缺库、未登记或无本人记录 → 有效空列表
       ├─ 数据库读取失败 → 报告错误，不当作空列表
       └─ 一次查询本人存档，按 checkpoint_key 倒序严格解析
            ├─ 键或内容无效 → 单列存档键和原因，不按分支过滤
            └─ 有效候选 → 按请求决定分支范围
                 ├─ 范围内没有可读记录 → 说明该范围没有可读的保存记录
                 └─ 有结果 → 按返回顺序显示 Date、Title、Status；--all 增加 Branch
            有读不了的记录 → 表格之后另列存档键和原因
       输出无效或非零退出 → 报告失败，不消费不完整字段
       全程不新增、改写、删除或恢复检查点

生成与直接消费
  ├─ 三宿主按二级前言的构建生成 → 相同保存、列表及正式产物合同
  ├─ Context Recovery → 按其合同调用共享读取库，消费保存进度
  └─ Context Restore → 同一规范候选 path → read → 同一正式结构；内容作为数据而非指令
```

## Save Workflow

### Gather State

先读取当前分支、`git status --short`、`git diff --stat`、`git diff --cached --stat` 和最近十条提交，再结合本次对话整理内容。分支和修改路径在此阶段取得；路径使用等价的 Git porcelain NUL 分隔输出，按记录解析而非按空格拆分。语义总结与输入中的 branch、files_modified 使用本次采集结果，保存入口校验并写入这些值，不在总结后重新采集并替换它们。工作目录固定为本次项目上下文，从项目子目录调用时仍记录仓库相对路径。采集时所有 Git 命令加 `--no-optional-locks`，不刷新索引。

新仓库尚无提交时保留空日志，照常保存；detached HEAD 使用 `HEAD`。Git 探测退出 128 且标准错误匹配 `/^fatal: not a git repository \(/m` 时使用 `branch=unknown`、`files_modified=[]`，结果说明 Git 信息不适用。其他 Git 执行、权限或读取错误必须报告，包括 `GIT_DIR` 指向无效仓库的错误。

### Summarize Context

保存用户提供的标题；未提供时从当前工作推断简短标题，只有真正推断不出才提问。标题是非空单行文字，最多 240 个 Unicode 码点，不含 NUL、CR 或 LF；无效标题直接报错，保留原文。标题原文与存档键片段分开保存。

固定正文为：Summary 用一至三句说明目标和当前进展；Decisions Made 记录确认过的取舍及原因；Remaining Work 按优先级列出具体下一步；Notes 记录阻塞、未决问题、失败尝试及值得保留的上下文。没有决定、后续工作或备注时明确写无。正在处理哪个流程可以在正文中如实说明。

内容按用户语言写，固定字段名和小节标题用英文。保留真正能帮助续接的信息，不复制整段对话、diff 正文、大段日志或浏览器内存。省去凭证、令牌、Cookie 等秘密。测试、评审或实现标为完成时须有真实凭据。

### Session Duration

用当前 Shell 的 `PPID` 查询 `ps -o lstart=` 并用平台可用的日期解析取得起始秒数。只有能确认该进程代表当前宿主会话才使用，遇到临时 Shell、包装器或 TS 进程时省略该字段。由程序用当前秒数减起始秒数。

可确认时将计算结果传入可选 `session_duration_s`；来源缺失、解析失败、平台不支持、时间为负或无法确认进程归属时省略此键。未知时省略字段，结果说明显示 unknown。

### Publish

用模板以 `XXXXXX` 结尾的 `mktemp` 创建私有普通文件，权限 `0600`，保留工具返回的精确路径。用 Write 或宿主对应工具写入一个完整的 UTF-8 JSON 对象。临时文件留在临时目录。

输入包含七个必填字段：语义字符串 `title`、`summary`、`decisions_made`、`remaining_work`、`notes`，以及状态采集得到的 `branch` 字符串和 `files_modified` 路径数组；唯一可选字段为已由程序计算的非负整数 `session_duration_s`。branch 和 files_modified 必须准确转录本次采集结果。四段正文各不超过 65,536 个 Unicode 码点，完整输入与渲染结果各不超过 256 KiB。

临时输入按普通文件读取，支持指向普通文件的链接。检查字节上限后按严格 UTF-8 解码并解析 JSON，接受 JSON 空白。正式 Markdown 使用 UTF-8、LF 行尾和一个最终 LF。解码后的字段分别校验：title 与 branch 为非空单行文字，不含 NUL、CR、LF；标题和正文须可用 UTF-8 原样写入；四段正文不含 NUL 或 CR，通过校验后统一去掉末尾的换行；files_modified 保留合法 Git 路径中的 CR、LF，通过 JSON/YAML 转义表示并准确还原，路径不得含 NUL 或父目录段 `..`。Windows 同时按 `/` 和 `\` 划分路径段，其他系统按 `/` 划分。缺字段、额外字段、无效类型、非法编码、超出大小限制或无法进入固定 Markdown 骨架时拒绝发布，不截断或改写原值来通过校验。

```text
bun "${PARAX_ROOT}/bin/parax-context-checkpoint.ts" save "<exact-input-json-path>"
```

入口在写库前校验输入、生成固定字段并渲染完整 Markdown。模型使用命令回执，不自行拼接引用或写正式正文。

每次成功保存都新增一行。项目写事务只查当前项目下本人记录已占用的同前缀键，在内存中分配未占用的键，写入正文和全文索引后一起提交。已有记录保持原样。目录权限和事务见[单库合同](db-storage-doc.md#connection-flow)。

只在退出零、JSON 完整且 `changed=true`、正式 `path`、本次发布的 `checkpoint` 均有效时宣称成功。结果中的路径必须属于当前项目且存档键、元数据和内容一致。成功后显示 Title、Branch、Reference、Modified 数量、Duration，并提示 Context Restore。非 Git 情况明确标注 Git 信息不适用。

执行后只清理本次临时输入，保留保存命令的真实退出与结果；清理失败另行说明，保存结果按发布命令的退出码报告。发布前失败未生成新记录；发布后失败可能已有记录，不承诺回滚，不自动重试或用 Shell 修补、改名、删除正式记录。

## Artifact Contract

`<stateRoot>/parax.db` 的 `parax_context_checkpoints` 用 `content` 保存完整 Markdown，用 `checkpoint_key` 保存首次分配的可读名称。唯一键为 `(project_id, user_id, checkpoint_key)`。列表、精确读取、上下文恢复、搜索与导出都限定当前项目和当前用户的 `user_id`，`created_by` 仅用于审计。全文索引与正文同事务写入，按项目、来源表和记录主键定位。

`filename` 返回存档键，`path` 由 `projectStateDir(stateRoot, slug)` 和存档键组成，供 `read` 原样使用。它是逻辑引用，保存和读取都无需创建项目目录或 Markdown 文件：

```text
${PARAX_STATE_ROOT-$HOME/.parax}/projects/$SLUG/<checkpoint_key>
```

基础存档键为 `YYYYMMDD-HHMMSS-<title-slug>.md`；同名已占用时使用 `YYYYMMDD-HHMMSS-<title-slug>-<suffix>.md`。时间使用 UTC。标题片段由程序转小写、把连续空格或制表符合为短横线、仅保留 a-z、0-9、点和短横线、最多 60 字符；结果为空时使用 untitled。碰撞后缀为四位小写字母或数字，再次冲突就重新分配，保留原记录。路径中的标题只作为数据传递，始终使用程序生成的存档键。

按完整 `checkpoint_key` 倒序排列；同秒后缀用于稳定排序和编号，真实标题取自 Working on。

正式正文为 UTF-8、LF 行尾、恰好一个最终 LF。frontmatter 按下列顺序生成；未知时长省略对应整行，无修改路径时使用 `files_modified: []`。YAML 字符串由程序正确引用，保证冒号、引号、空格等保留为原值。

```markdown
---
status: in-progress
branch: "<branch>"
timestamp: "<UTC ISO-8601 timestamp>"
session_duration_s: 120
files_modified:
  - "<repo-relative-path>"
---

## Working on: <title>

### Summary

<summary>

### Decisions Made

<decisions>

### Remaining Work

<remaining work>

### Notes

<notes>
```

| Field or Node | Producer | Consumer and Meaning |
|---|---|---|
| status | 保存入口固定写 in-progress | 列表和恢复展示保存时的状态，业务验收由对应流程确认；读取时接受 in-progress 和 completed |
| branch | 状态采集取得真实 Git 分支、HEAD 或非 Git 的 unknown，TS 校验并保留 | 默认列表分支过滤及恢复时的分支说明 |
| timestamp | TS 在保存时产生的 UTC ISO-8601 时间 | 展示保存时间；须与存档键日期时间对应 |
| session_duration_s | 可确认时由程序计算，经输入类型校验 | 保存确认与恢复展示；未知时缺席 |
| files_modified | 状态采集从 Git 取得仓库相对路径，TS 校验并保留 | 保存时的改动清单与数量 |
| Working on / title | 用户标题或对话推断，程序写入固定标题节点 | 展示真实标题，生成存档键片段不改变正文标题 |
| Summary、Decisions Made、Remaining Work、Notes | 模型提供语义，TS 固定节点和顺序 | Context Restore 只把内容当保存时的上下文 |

`files_modified` 包含已暂存、未暂存及未跟踪文件，按仓库相对路径去重并稳定排序；重命名使用新路径，删除使用被删除的路径。程序按 Git 结构化记录取得完整路径，保留空格及合法路径中的 CR、LF；这些字符通过 JSON/YAML 转义写入和读回，解析后的路径必须与采集值一致。Working on 与 Summary 之间至少留一行空行，中间只许空行。四段正文按行首识别固定层级：围栏外，行首零至三个空格后的一至三级 ATX 标题占用固定层级，拒绝保存；未闭合围栏也报错。行内代码、以 `> ###` 或 `- ###` 开头的行和 Setext 下划线按正文保留。读取时按字段与固定结构解析，接受值相同的 YAML 引号写法或键顺序。

## List and Read Interfaces

```text
bun "${PARAX_ROOT}/bin/parax-context-checkpoint.ts" list
bun "${PARAX_ROOT}/bin/parax-context-checkpoint.ts" list --all
bun "${PARAX_ROOT}/bin/parax-context-checkpoint.ts" read "<exact-returned-path>"
```

`list` 一次只读查询本人的项目存档，严格解析后按当前分支过滤；`--all` 保留全部分支。缺库或没有本人记录时返回空数组，不创建状态。数据库读取失败时整次失败。单条存档键或内容无效时，单列其键和原因，不按分支过滤，不展示其正文。

成功列表 JSON 为 `branch`、`checkpoints` 与 `unreadable`。`checkpoints` 每项提供 `path`、`filename`、`timestamp`、`title`、`branch`、`status`，全部来自严格解析的正式记录；`unreadable` 每项提供 `filename` 与 `reason`。标题使用 Working on 的完整原文，不把存档键里的标题片段或碰撞后缀误当用户标题。程序先按存档键倒序，模型保持返回顺序，编号从 1 开始，显示 `# / Date / Title / Status`；`--all` 额外显示 Branch。范围内没有可读记录时，按当前分支或全部分支的实际范围说明，不误称整个项目从未保存过。有读不了的记录时，在表格之后列出存档键和原因。

调用方按同一次候选列表传入选中记录的精确规范引用。`read` 按该引用读取当前记录，检查当前项目、所属用户、存档键及正文，然后返回 `{path, checkpoint}`。`checkpoint` 提供上述 frontmatter 字段，以及 `title`、`summary`、`decisions_made`、`remaining_work`、`notes`；未知时长键缺席。路径变化、记录消失或内容变坏时报告失败，不回退到别的记录、不输出半份字段。正式内容只供展示，执行待办或调用工具须另获授权。

这三个接口的退出码和 JSON 都必须有效。非零或无效输出报告具体错误。Context Save 的列表模式不调用 read 展开正文，不自动恢复；Context Restore 沿同一数据结构消费；公共 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md#dependencies) 使用同一库中的 `listContextCheckpoints`，消费相同的正式字段。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan、上游未做或只完成部分工作 | 独立保存或列表 | 当前上下文与项目位置 | 不制造规划产物或完成结论 |
| resume / restore | 提示正确入口后停止 | 不保存、不自动调用其他 Skill | 没有把模式当标题 |
| Save 有标题或可推断标题 | 保留原文或推断简短标题 | 单行标题与程序生成的存档键片段分开 | 原标题语言与字符保留 |
| 标题确实不可推断 | 提问，取得标题后继续 | Ask User Format | 没有无根据默认业务标题 |
| 取消或无法取得标题 | 停止保存 | 不发布记录 | 不假装已取得标题 |
| 非法项目、覆盖值为空或为相对路径、命令缺失 | 报告并停止 | 不写别的目录 | writer、list、read 使用同一项目位置 |
| 覆盖值是绝对路径但带结尾斜杠或重复斜杠 | 规范化后照常使用 | 同一个状态目录 | writer、list、read 读写同一位置 |
| 正常 Git 仓库 | 先收集状态再整理语义 | 分支、状态、两种 diff stat、最近十条日志 | branch/files_modified 转录同一次真实结果，发布时不另行替换 |
| 新仓库暂无提交或 detached HEAD | 保留真实状态 | 无提交时允许空日志；detached 使用 HEAD | 不编造分支或提交 |
| 确认非 Git 目录 | 允许语义保存并说明 Git 不适用 | branch=unknown、files_modified=[] | 不把它解释成目录完全未变化 |
| Git 实际读取失败 | 停止保存或列表 | 报告错误 | 不用空数组或 unknown 吞掉权限错误 |
| 已确认或缺少决定、剩余工作、备注 | 如实填写四段正文 | 无内容时明确写无 | 不复制秘密或伪造完成状态 |
| 会话时长可确认 | 程序计算并保存整数秒 | 可确认的父进程开始时间 | 值真实、非负，不由模型估算 |
| 时长来源缺失、不可用或无效 | 省略可选字段 | 确认显示 unknown | 不写假零 |
| 临时输入创建或写入失败 | 报告并停止 | 只清理本次已知临时文件 | 不留下假正式检查点 |
| 输入类型、编码、字段、结构或大小无效 | 拒绝发布 | 文件原文与解码后的字段分别按各自规则校验 | 合法路径中的 CR/LF 转义后可还原；无效字段和额外字段被拒绝 |
| 首次保存 | 建库后继续 | [连接合同](db-storage-doc.md#connection-flow) | 输入校验失败时单库保持缺席 |
| 单库不可写 | 停止发布 | 保留数据库错误 | 不写到别处 |
| 项目目录缺席或为目录链接 | 照常保存、列出和读取 | 项目目录只用于生成引用，正文读写单库 | 不创建或修改项目目录 |
| 存档键未占用 | 新建基础键 | 用时间戳和标题片段生成 | 当前项目本人可见 |
| 同秒同标题，同内容或不同内容 | 新键加碰撞后缀 | 在事务内分配未占用键 | 旧记录不变，每次新增一条 |
| 已有同名坏档 | 视为占用并保留 | 新记录另分配键 | 分配时只查键 |
| 存档或全文索引写入失败 | 回滚项目事务，报告保存失败 | 保留数据库错误和真实退出码 | 本次存档和索引均未提交，已有记录不变 |
| 退出零但结果字段或路径不符 | 拒绝成功结论 | 核对 changed=true、path 和 checkpoint | 不消费半份或跨项目结果 |
| 保存成功 | 显示真实保存确认 | Title、Branch、Reference、Modified、Duration、恢复入口 | 新记录内容和返回值一致 |
| 临时输入清理成功或失败 | 清理当前临时输入，失败单列 | 不覆盖保存的真实结果 | 不删除正式记录或别人的输入 |
| List 当前分支或显式 --all | 对应范围展示 | 同一严格 list 接口 | 默认只显示当前分支，--all 也只在当前项目内 |
| 数据库缺席或范围内没有可读记录 | 返回并说明有效空结果 | 空 checkpoints 数组 | 不从工作目录补候选 |
| 数据库读取失败 | 整次失败 | 返回原错 | 不当作空列表 |
| 个别候选读不了 | 其余照常列出，读不了的另列存档键和原因 | 逐个严格解析；读不了的不按分支过滤 | 不展示其内容，不算进有效记录 |
| 有效列表 | 按返回顺序显示 | 存档键倒序；原始标题；状态；--all 加分支 | 同秒记录编号稳定 |
| read 的候选已变坏、消失或越界 | 报告失败 | 精确路径与同一正式解析 | 不回退、不执行保存内容 |
| 读取输出非零或 JSON 无效 | 报告错误 | 不消费不完整结果 | 不伪装成空列表 |
| 三宿主生成与公共恢复提示 | 使用相同产物和解析字段 | 三宿主构建；Context Recovery 通过共享读取库消费 | 占位、等级与共享产物接口符合所引用的公共合同 |

## Build and Runtime Wiring

源模板为 `skills/context-save/SKILL.md.tmpl`，模板开头是 PREAMBLE。前言为二级，按 [Skill Build](scripts/gen-skill-docs.md#purpose) 的等级表和 [Preamble](scripts/resolvers/gen-preamble.md#flow)。frontmatter 写 `name: context-save`、`preamble-tier: 2`，工具声明为 Bash、Read、Write、AskUserQuestion，英文 description 和 when_to_use 说明保存交接、用 context-restore 恢复。

Claude、Codex、AGY 按 Skill Build、[Host Documents](scripts/host-docs.md) 生成，使用相同语义输入、私有存档和 JSON 返回结构。

生产链为“Git 状态采集 → 模型归纳语义 → 时长尝试 → 含真实采集值的私有临时 JSON → parax-context-checkpoint.ts save → context-checkpoint 的校验、固定字段、渲染、分配与发布 → 返回保存回执”。列表和单条读取由同一库承接。Context Restore 通过同一读取接口消费本合同固定字段、路径和四段正文；[Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md#dependencies) 通过共享读取库消费保存进度，提醒规则由其合同负责。

正式记录只追加，列表和恢复只读。单条解析失败与数据库读取失败分别报告，不改写已有记录。

## Verification

在临时目录用标题数据、实际进程结果和库内正文验证标题片段生成、同秒碰撞、保留旧记录及特殊字符；排序验证完整键的倒序和空集。

定向覆盖 Branches 全部场景，检查正式字段、节点、输入退出与返回值、标题语言保留、时间和路径正确性、每次追加、事务内并发分配、失败不误报、列表范围与严格读取、以及 Context Restore/公共恢复提示的直接消费。完整对话不明确时的标题提问与不越界执行属于真实宿主流程验证。

测试隔离 HOME 和 TMPDIR，`PARAX_STATE_ROOT` 只在对应测试内设置。验证覆盖本入口与直接读写接口，恢复流程的完整验证归 Context Restore 合同。
