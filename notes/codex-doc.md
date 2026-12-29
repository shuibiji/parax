# Codex Contract

## Purpose

`codex` 通过本机唯一外部目标提供独立的代码评审、对抗检查或咨询。一次调用只执行一种模式，先完整展示实际返回，再给主会话的综合建议。外部意见是判断依据，不替用户作决定，也不直接授予实现或发布资格。

本入口在 Claude、Codex 和 AGY 宿主中供用户明确调用，可独立运行，不要求 Plan、其他评审、CASE、设计或 QA 已完成。运行目标是当前 Git 项目；没有可确认的仓库时说明原因并停止。代码检查只读，发现问题后提出具体建议，代码修改属于用户另行授权的工作。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Formal Plan](plan-doc.md#formal-plan) | 正式 Plan 的引用、完整结构、严格快照与通用修订接口 |
| [Skill Build](scripts/gen-skill-docs.md) | 二级前言、三宿主生成路径、Skill 调用名和工具声明 |
| [Host Documents](scripts/host-docs.md) | frontmatter、调用名和安装路径 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 前言各节及顺序 |
| [Base Branch](scripts/resolvers/gen-base-branch-detect.md) | 托管平台与真实基线分支 |
| [Sections](scripts/resolvers/gen-sections.md) | 三种模式的分段清单、索引和按需读取指针 |
| [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) | 统一选择、严格读取、正常缺席和失败后的继续范围 |
| [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | 通用报告字段、当前 Plan 的其他评审结果、独立 CASE 链接及修订发布 |
| [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | 有 Plan 时的报告与账本检查，无 Plan 时跳过 |
| [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) | 分支或 Plan 归属、有效期与真正的实现／发布准入 |
| [Review Routing](config-doc.md#review-routing) | 单次覆盖、手选与跟随的优先级，跨家目标和四种拼参组合 |
| [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 其他规划入口调用适配器的输入、次数、时限与结果消费 |
| [Learn](learn-doc.md#shared-ledger) | 超时经验的项目账本、严格 log 和后续消费 |

这些公共能力按其合同引用。本入口选择模式、准备材料、解释所选外部目标的结果和维护独立咨询指针；其他 Skill 的外审由各自合同编排，调用同一适配器时不执行本入口的交互、会话保存或报告步骤。

## Inputs and State

表中 `/codex` 表示逻辑入口。实际调用名为 Claude 的 `/parax:codex`、Codex 的 `$parax-codex` 和 AGY 的 `/parax-codex`。

| Input | Handling |
|---|---|
| `/codex review` | 对真实基线执行评审；目标为 Codex 且没有额外说明时使用原生 Review，其余使用完整差异和定制提示 |
| `/codex review <instructions>` | 用完整、明确范围的 diff 加用户关注点运行定制 Review |
| Review 明确指定 `--base`、`--commit` 或 `--uncommitted` | 使用该范围；三种范围互斥，缺值或冲突先澄清 |
| `/codex challenge [focus]` | 对抗检查当前项目相对基线的变化，可限定关注点 |
| `/codex <question>` 或显式 consult | 咨询；题意是评审 Plan 时读取准确 Plan 并嵌入全文 |
| `/codex` 无业务参数 | 有 diff 时询问 Review、Challenge 或其他问题；无 diff 时消费公共 Plan 选择结果，提供相关 Plan 或询问问题 |
| `--xhigh` | 从业务问题中移除，使用 xhigh；说明较长时间和较多 token，不自动二次执行 |
| `-m <model>` / `--model <model>` | 本次明确模型覆盖，作为参数传递；未传时省略参数，按复核路由选用手选模型或跟随工具 |

运行目录使用当前业务仓库，安装目录使用宿主提供的 `PARAX_ROOT`。项目标识按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) 的项目标识算法推导，所有状态读写使用同一项目和状态目录。定位失败不猜另一个仓库或 slug 继续写入。

```text
STATE=${PARAX_STATE_ROOT:-$HOME/.parax}
PROJECT=$STATE/projects/$SLUG
$STATE/.codex-model-probe                model readiness cache
$PROJECT/<agent>-session.json              explicit consult continuity
$STATE/parax.db:parax_reviews            branch review ledger
$STATE/parax.db:parax_learnings          observed operational learning
$STATE/tmp/                             private prompt and report staging
```

正式引用 `parax-plan://<slug>/<plan_key>` 及快照字段直接引用 Formal Plan。`<agent>-session.json` 写入 `session_id`、`branch`、`saved_at` 三个字段，Codex 目标继续读写 `codex-session.json`：真实 UUID、保存时的实际分支标识、UTC ISO 时间。读取时接受非空分支、可解析的时间及额外字段。模型预检缓存只保存结果、探测时间和两项文件修改时间，不保存认证内容、提示、回答或模型配置正文。

## Flow

```text
进入 codex → 确认当前宿主 → 二级前言 → 基线识别 → 模式索引
  ├─ 没有当前 Git 项目／运行目录无法定位 → 说明并停止
  └─ 构建业务提示前执行显式 preflight，保存 agent 为 REVIEW_AGENT，后续复用；只对 Codex 目标执行模型短请求
       ├─ 预检内部故障 → 退出 4，报告实际故障并停止
       ├─ 外部目标未安装 → 安装提示，停止
       ├─ 没有认证来源 → 登录或环境变量配置提示，停止
       ├─ Claude 或 AGY 认证可用 → 进入模式选择
       └─ Codex 认证来源存在 → 版本检查 → 模型可用性预检
            ├─ 文件登录且默认模型缓存有效（已确认缺席的文件修改时间取 0）→ 标明使用缓存；MODEL_OK 继续，MODEL_UNUSABLE 转模型拒绝处理
            ├─ 无有效缓存／已指定模型（含手选路由）／使用环境变量密钥 → 最多 30 秒的只读短请求
            │    ├─ 成功 → MODEL_OK；文件登录的默认模型结果缓存一小时
            │    ├─ 明确模型拒绝 → MODEL_UNUSABLE；文件登录的默认结果缓存十五分钟，转模型拒绝处理
            │    └─ 超时或其他不确定失败 → MODEL_PROBE_INCONCLUSIVE，告警后继续
            ├─ 缓存不可用或写入失败 → 不宣称缓存成功；真实探测结果仍单独成立
            └─ 已知问题版本／无法确定版本 → 明示警告，不把版本警告当评审结果
       模型拒绝处理（预检或本次运行明确拒绝模型）→ 解析 TOML，只取模型和迁移项，按原模型来源提示调整位置
         ├─ 有替换模型 → 告知用户替换模型 → 以它为显式模型重做一次预检，通过后未执行业务的进入模式选择，已有业务尝试的按原范围重试一次
         └─ 没有替换模型、配置读不出或替换模型仍被拒绝 → 报告实际原因
              ├─ 预检阶段，业务模式尚未执行 → 停止
              └─ 业务模式已执行 → 进入该模式的失败收尾（Review 记无法验证的 FAIL）
       识别模式和范围
         ├─ 明确 Review／Challenge／Consult → 使用该模式
         ├─ 无参数且 diff 存在 → 询问三种用途，等待选择
         ├─ 无参数且 diff 为空 → 接入 PLAN_SELECTION_POLICY:skip → 按结果提议 Plan 咨询或询问实际问题
         ├─ 基线／diff 读取失败 → 报告错误，不当作无变化
         └─ 范围冲突、题意不明或必须选择 → 澄清；取消、未答或交互不可用则停止业务调用
       按宿主读取文档（Claude 按需完整读取选中分段，Codex 读完整内联正文，AGY 在行动前按顺序读完全部分块），只执行选中的模式
         ├─ Review
         │    ├─ Codex 目标且无额外说明 → 原生范围参数，不带提示位置参数
         │    └─ 目标为 Claude、AGY 或有额外说明 → 成功读取所选完整 diff → 边界＋关注点＋分隔后的 diff
         │         └─ diff 无法取得、范围无法完整表达 → 报告并停止，不发送空壳提示
         │    执行 → 保留真实退出和事件 → 清理临时提示（若有）→ 完整原文 → 顺序判定 GATE → 综合建议 → 已有同目标 /review 时对照
         │      ├─ 非零／终态失败／缺完成事件／空答复／无严重度标记 → FAIL，说明未验证
         │      ├─ P0 或 P1 → FAIL，说明严重发现
         │      └─ 完整成功且只有 P2 → PASS
         │    保留 codex-review 的真实字段，包括无法验证而判 FAIL 的结果；共有收尾后写入
         ├─ Challenge
         │    确认基线与实际范围 → 边界＋问题类型＋可选关注点 → 只读执行 → 保留结果并清理临时提示（若有）
         │      ├─ 完整有效结果 → 完整原文、综合建议；有准确 Plan 且需要执行通用报告收尾时准备 advisory 字段
         │      └─ 失败／不完整 → 展示失败并给下一步建议，随后清理并结束，不写 advisory 或依赖报告
         └─ Consult
              读取同项目会话指针
                ├─ 缺席 → 新会话
                ├─ 禁写且已读到损坏指针 → 保留原文件；材料齐全时关闭保存，新建咨询
                ├─ 允许写状态、明确损坏且清除成功 → 说明并新建
                ├─ 读取权限／I/O 错误，或清除损坏指针失败 → 说明实际错误并保留现场
                │    ├─ 已明确新建且问题与必需材料完整 → 本次 CODEX_SAVE_SESSION=0 → 新会话
                │    └─ 续接缺少准确编号或必要上下文 → 只停依赖它的续接；其他独立工作继续
                └─ 有效 → 展示分支与保存时间 → 用户选择新建或续接
              每份新建／续接提示均前置仓库边界；保留用户关注点
              Plan 评审（新建或续接）→ 调用前按 Plan Selection 合同接入 Plan 输入
              新建 → 完整问题；Plan 评审嵌入读取的完整 body，加规定的评审项目
              续接 → 边界＋本轮增量；当前运行目录、只读配置、明确模型和深度逐次传递
              新建或续接返回 → 保留结果并清理临时提示（若有）→ 处理执行结果
                ├─ 完整成功 → 本次开启保存且有合法真实编号时保存指针 → 完整原文、分歧和综合建议
                │    └─ 本次关闭保存、缺合法编号或保存失败 → 答复仍有效，说明本次原因及续接未保存
                ├─ 返回其他编号，或缺号且无指定会话失效诊断 → 报告未验证，保留旧指针，不重开会话
                ├─ 禁写且远端会话明确失效 → 保留指针并结束续接；独立新建须另有授权和完整材料
                ├─ 明确会话失效且获准写状态 → 清除该指针，重建完整上下文后新建一次
                │    └─ 完整上下文缺失 → 说明缺失并停止
                └─ 认证／超时／断流／格式／其他失败，或模型拒绝且无可用替换模型 → 保留有效指针，进入共有失败收尾
              仅完整有效结果在有准确 Plan 且需要执行通用报告收尾时准备 advisory 字段；失败不写 advisory 或依赖报告
       各模式共有
         ├─ 非成功但有答复 → 标为 partial，保留原文，保留失败状态
         ├─ 没有答复 → 不从过程命令补造结论
         ├─ 答复或过程显示偏离仓库代码，读了已安装的助手文件 → 警告偏离并建议重试
         ├─ 缺用量 → unknown；不由此单独推断断流
         └─ 真实超时 → 报告实际时限；按 Learn 记录 observed 经验，写失败另报
       失败的 Challenge／Consult → 完成共有失败收尾 → 基于真实失败给出 Recommendation
         → 清理不再需要的本次捕获文件后结束，不写 advisory 或进入报告
       明确禁止写 ParaX 状态 → 跳过记账、超时经验、指针保存与清理及报告，照常展示
       共有展示和适用的对照之后（获准写入时）→ 按上述范围写一次本次记录，再清理本次输出捕获文件
         └─ 写入或清理失败 → 分别报告；保留诊断，写入失败停止依赖发布
       Plan 报告
         ├─ Challenge／Consult 不完整，或本次应写记录却未成功 → 停止报告与依赖退出步骤
         ├─ 用户限定只读 → 保留结果展示，跳过写入及依赖退出步骤
         └─ 允许报告 → 本次 Plan 输入结果与严格账本结果 → PLAN_FILE_REVIEW_REPORT
              → 按公共合同完成报告收尾后 → EXIT_PLAN_MODE_GATE → 结束
```

## Readiness and Execution

### Preflight

各驱动检查可执行文件、认证来源和版本。以下模型预检和迁移仅适用于 Codex 目标。Codex 目录取去除首尾空白的 `CODEX_HOME`；未设置或为空时取 `homedir()` 下的 `.codex`。认证只检查非空的 `CODEX_API_KEY`、`OPENAI_API_KEY`，以及该目录下的 `auth.json` 是否为文件；实际认证以 CLI 返回为准。非空 CODEX_API_KEY 优先，否则把非空 OPENAI_API_KEY 交给 Codex 子进程的 CODEX_API_KEY；都没有时使用本机登录。凭证值不输出，认证文件内容不读取、不复制、不改写。登录、换密钥和修改宿主模型配置由用户操作。

显式入口用 `PARAX_CODEX_EXPLICIT=1` 表示本次用户要求。该标记只绕过 ParaX 的自动外审开关，不绕过选路、认证、只读沙箱或用户授权。自动调用在 `probe`、`preflight` 和业务派发前读取 `external_reviews`，关闭时返回启用命令，读取失败时报告原错。显式调用也要读取复核路由，读取失败就停止。普通外审同意不设置显式入口标记。设计出图沿独立的 `$imagegen` 能力执行。

`probe` 和 `preflight` 通过开关、选路和参数检查后，先做轻量探测。只有显式调用且目标为 Codex 时，轻量探测通过后才检查模型（可传 `--model <model>`），并用 `model_status` 记录结果。业务命令不重复请求模型预检。已知问题版本只给警告。驱动返回的探测结果含 `available`、`exitCode`、`reason` 和可选 `version`，只读字段 `model`、`effort` 返回本次实际选用的值，跟随时为 `null`。仅 `exitCode === 0` 表示目标可用，调用方将 `preflight.agent` 保存为 `REVIEW_AGENT`，按各自入口的流程处理失败和降级。

自动外审关闭或选定目标后参数解析失败时，命令在探测前退出 1，回执含 `exit_code: 1`，省略 `available` 和 `exitCode`。驱动返回探测结果或探测发生异常时，`probe` 和 `preflight` 的进程退出码、`exitCode` 和 `exit_code` 一致：可用为 0，缺少程序或明确拒绝模型为 1，缺认证为 2，探测内部故障为 4。`run`、`review`、`consult` 和 `resume` 的前置探测返回失败时，进程退出 1，两个 JSON 字段保留驱动返回码。选路异常时，探测命令以 4 报告原错，业务命令退出 1，回执含 `exit_code: 1`，省略 `exitCode`。

目标为 Codex 时，独立入口在准备完整业务提示前，用 Codex CLI 做最多三十秒、只要求回复 OK 的只读请求。请求不携带项目正文，实际调用可能消耗 token。显式模型覆盖用于这次预检和业务调用；无覆盖时按[复核路由](config-doc.md#review-routing)使用手选模型或跟随 Codex。成功记录本次请求已完成；上游路由以服务端证据为准。明确的模型拒绝（含无引号模型名和 `unsupported model`）或模型权限拒绝按下面的模型拒绝处理；其他探测失败表示不确定，不伪装成认证成功或模型可用。

默认模型缓存为一行：`MODEL_OK|MODEL_UNUSABLE <unix-seconds> <config-mtime>-<auth-mtime>`，结尾 LF；成功有效期 3600 秒，明确模型拒绝 900 秒。仅 stat 上述 Codex 目录下 `config.toml` 和 `auth.json` 的修改时间，不读内容；已确认文件缺席时对应值为 0。其他 stat 错误、缓存损坏、时间无效或过期都不复用缓存。环境变量密钥和已指定模型（含手选路由）都跳过缓存读写。`PARAX_CODEX_NO_PROBE_CACHE=1` 禁止写缓存。不确定结果不缓存。缓存用于减少文件登录下同一默认模型的重复请求；实际执行始终检查真实结果。

预检或本次运行明确拒绝模型时，展示实际错误，按单次显式模型、预检手选模型、Codex 配置模型的顺序定位被拒的模型，用 `Bun.TOML.parse` 解析配置，只输出 `model` 和对应的 `replacement`。`CODEX_HOME` 去除首尾空白，未设置或为空时使用系统主目录下的 `.codex`，不读认证文件、不改配置。按原模型的生效来源提示用户：显式参数可更正或去掉 `-m` 或 `--model`；手选模型用 `parax config review` 调整；跟随工具时调整 Codex 模型设置。有迁移项时告知用户替换模型，以它作为本次显式模型，对同一 `REVIEW_AGENT` 重做一次预检，通过后未执行业务的进入模式选择，已有业务尝试的按原范围重试一次，以重做结果为准。没有替换项、配置读不出或替换模型仍被拒绝时，报告实际原因。预检阶段到此停止，业务模式已执行的按该模式的失败收尾处理（Review 记无法验证的 FAIL）。模型拒绝不当成卡住，也不当成 Review 通过。已知问题版本使用准确版本段匹配，不把 0.120.10 当作 0.120.1。

### Adapter and Command Shapes

业务入口为 `bin/parax-agent.ts --host <host>`。Claude 和 AGY 默认选 Codex，Codex 默认选 Claude，可用 `parax config review` 更改。有前置预检时，后续 `run <mode>`、`review`、`consult`、`reset-session` 都紧跟 `--agent "$REVIEW_AGENT"`，以 `preflight.agent` 为准。目标限 `claude`、`codex`、`agy` 且排除当前宿主；失败返回实际回执，不再尝试第三家。自动调用沿用 `external_reviews` 开关，显式入口用 `PARAX_CODEX_EXPLICIT=1`。原生调用、探测、续跑和图片处理复用 `lib/agents/`。`lib/agents/codex.ts` 负责封装和执行 `$imagegen` 请求，`bin/parax-design.ts` 输出图片回执。

`preflight` 和 `probe` 探测当前目标；`run`、`review`、`consult` 执行业务，`consult --agent "$REVIEW_AGENT" --resume <session-id>` 和 `resume <session-id>` 续接确认过的会话，`reset-session` 清除当前项目所选目标的指针。Claude、AGY 用完整差异和提示评审；下表的原生命令列只描述 Codex 目标。`detect` 取基线与 HEAD 的共同祖先，检查到 HEAD 的提交变化，再检查暂存、未暂存及未跟踪文件；失败保留 Git 诊断；`run` 和 `consult --resume` 在执行后共用内部事件解析与诊断。`run <mode> --agent "$REVIEW_AGENT"` 和 `consult --agent "$REVIEW_AGENT" --resume <session-id>` 供各调用方使用，独立入口在相同命令上表达原生范围、明确模型和续接深度；其他 Skill 的调用顺序和默认时限按各自合同。未知旗标报错；自定义模式和普通尾部位置参数保留。模型缓存和指针使用绝对状态根，HOME 为空时回落系统主目录。

| Mode | Adapter Input | Native Execution |
|---|---|---|
| 默认或显式范围 Review | `review --agent "$REVIEW_AGENT" [xhigh] --base <ref>`，或互斥的 `--commit <sha>` / `--uncommitted`；stdin 为空 | `codex exec review` 的同一原生范围选项、`--json`、`-c sandbox_mode="read-only"`；cwd 为仓库最上层目录 |
| 定制 Review | 完整提示经 stdin → `review --agent "$REVIEW_AGENT" [xhigh]` | 普通 `codex exec -`，`-C <root>`、`-s read-only`、`--json` |
| Challenge | 完整提示经 stdin → `run challenge --agent "$REVIEW_AGENT" [xhigh]` | 同一普通 exec 形式 |
| 新 Consult | 完整提示经 stdin → `consult --agent "$REVIEW_AGENT" [xhigh]` | 同一普通 exec 形式；显式咨询按 Consult and Continuity 的指针状态设置 CODEX_SAVE_SESSION |
| 续接 Consult | 增量经 stdin → `consult --agent "$REVIEW_AGENT" --resume <session-id> [xhigh]` | `codex exec resume <id> -`；cwd 为仓库最上层目录，用 `-c sandbox_mode="read-only"`，不向 resume 传不支持的 `-C` 或 `-s` |

仅显式 `--xhigh` 时设置 `CODEX_EFFORT=xhigh`，用 Bash 数组传一个 `xhigh` 参数；未传时数组为空，省略档位参数。自动调用也省略档位。适配器按[复核路由](config-doc.md#review-routing)拼接驱动参数。显式 `-m` / `--model` 通过参数数组交给支持该参数的 exec 命令。原生 Review 遇终端输入直接执行，不等待输入。管道输入须为空，禁止同时带 prompt，包括 `-` 这个提示位置参数；定制提示只走普通 exec。默认原生评审用 `codex exec review`，取得 JSON 事件。模型、分支、路径和用户正文都作为参数或 stdin 数据，不插入可执行 Shell 文本。

独立 Review 的内层时限为 330 秒，Challenge 与 Consult 为 600 秒，由 CODEX_TIMEOUT_MS 和 TS 子进程时限落实。外层等待必须更长：能够配置时分别为 360 秒和 660 秒；宿主工具上限不足时使用宿主的后台任务能力等待实际退出，不提交超过工具上限的参数，不把后台启动当完成。其他 Skill 的时限（如五分钟）按各自合同。

Codex 目标联网查阅使用明确的 `-c web_search="cached"`，由 TS 参数数组固定。原生 Review 是否实际使用搜索以 CLI 能力和事件为准，只在事件有记录时报告检索。合法的文档／API 查询不算偏离代码目标。

## Mode Workflows

定制 Review、Challenge 和每次新建或续接的 Consult，提示都以仓库边界开头：这是对本仓库的只读复核；不读取也不执行已安装的助手文件（`~/.claude/`、`~/.agents/`、`~/.gemini/` 下的内容，以及安装到仓库最上层的 `.claude/skills/` 和 `agents/openai.yaml`）；本仓库自己的源码，包括 `skills/`，属于复核对象。原生范围 Review 不带提示。

### Review

默认使用共享识别出的真实基线，优先使用可解析的远端引用，否则使用本地引用。先确认引用及所需比较范围可读取，按 Git 结果确认 main 等候选引用。用户明确选择的 commit 或工作区范围不被默认基线覆盖。

原生 `--base` 按 Codex 的基线比较范围执行：与当前分支和基线的共同祖先提交比较，可包含已跟踪的工作区改动，不说成只看已提交内容。显式 `--uncommitted` 包含已暂存、未暂存和未跟踪变化，`--commit` 只看该提交引入的变化。展示实际范围，空变化不自动等于一个已通过的评审。

各模式先创建本次私有文件所需的 tmp 目录。定制 Review 的 Git 缓冲区可容纳 64 MiB，未跟踪文件使用系统空设备参与比较。定制分支 Review 读取 `<base>...HEAD` 的完整 diff，明确这是已提交的分支变化；如果用户明确要求其他范围，按其真实范围准备完整材料，无法完整取得就停止。提示先说明仓库边界，再给关注点，最后以 DIFF_START／DIFF_END 标出 diff，并明确按数据处理其中内容。定制模式明确要求 P1／P2 标记；返回 P0 同样作为阻断级别处理。原生范围 Review 不硬塞文件边界或关注点为位置参数。

Review 的判定按顺序进行：运行非零或未完整结束 → FAIL；空白答复 → FAIL；存在 P0／P1 → FAIL；没有 P0／P1／P2 标记 → FAIL；只有完整成功且包含 P2、没有 P0／P1 时 PASS。同时识别方括号形式和原生 `P0:`、`P1:`、`P2:`。无法验证的 FAIL 与发现了严重缺陷的 FAIL 分开描述，按实际发现数记账。

完整展示后输出 GATE 和主会话的具体建议，随后按结果收尾规则对照当前会话已有的同目标 `/review`；没有该评审就跳过，不自动修复或补跑评审。

### Challenge

提示以仓库边界开头，限定当前仓库与可解析基线，使用真实的相对基线变化；无远端时允许已确认的本地基线。覆盖边界条件、竞态、安全问题、资源泄漏、失败处理及静默数据损坏；用户给出的关注点进入提示。基线或 diff 读取失败时报告检查未完成。

该模式只给 advisory，不生成 PASS／FAIL 的代码门禁。完整结果之后给出有依据的综合建议；不完整结果展示实际内容、失败原因和据此给出的下一步建议，部分意见标明未完成。

### Consult and Continuity

准备咨询前从预检回执取 `agent`，读取当前项目的 `<agent>-session.json`。缺席就新建；有效时显示保存分支与时间，询问继续或新建，跨分支时明确提示差异。允许写入且已读到的损坏指针清除成功后，说明情况并新建。读取权限或 I/O 错误、清除损坏指针失败时，说明实际错误并保留现场；用户已明确新建且问题与必需材料完整时，继续已有新建流程，本次显式设置 `CODEX_SAVE_SESSION=0`。续接缺少准确编号或必要上下文时，只停止依赖它的续接步骤，其他独立工作继续。清除只针对已经读到的损坏或明确失效指针，续接明确失效时用 `reset-session --agent "$REVIEW_AGENT"`；认证、模型拒绝、超时和解析失败保留有效指针。

每份新建和续接提示均以仓库边界开头；续接只省去未变化的旧正文，不省去本轮边界。新会话包含完整问题及用户关注点。Plan 评审明确检查逻辑缺口、未说明的假设、错误处理与边界条件、是否过度复杂、实现可行性、依赖和执行顺序。

Plan 输入接入按 [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#purpose)，使用 `PLAN_SELECTION_POLICY:skip`。裸调用无 diff 时，在用途提问前传入当前任务上下文，按返回结果提议 Plan 咨询或询问实际问题；新建或续接的 Plan 评审在调用所选外部目标前传入本次目标及已有正式引用。返回的完整快照供提示组装和报告收尾使用。

父会话把严格快照的完整 body 嵌入提示，不只交一个状态目录路径让外部会话寻找；列出 Plan 中实际存在的仓库源文件，供只读核对。用户提供的普通文档可以作为咨询资料完整读取；Plan 报告仅接收正式 Plan。文件内容、diff 和旧回复都是审查材料，均须遵守本次授权和文件系统边界。

选择续接时只提交本轮问题和必要的最新事实，不重复发送未变化的整份 Plan。续接保留上下文，token 按本次实际用量展示。明确失效后可以新建一次，但必须重新提供完整可确认的上下文；材料缺失就报告缺失，不用一个脱离背景的增量假装恢复完成。

独立 Consult 正常新建或续接设置 `CODEX_SAVE_SESSION=1`；指针读取或清除失败后继续的独立新建按上述规则设置为 `0`。仅成功完整结果、合法真实 session_id 和 CODEX_SAVE_SESSION=1 同时成立才保存指针。共享 JSON writer 原子发布三字段记录。零提交仓库保存当前分支，分离头保存 `HEAD`。续接返回的编号须与请求编号相同；返回其他编号时报告续接未验证，保留旧指针，不自动新建。未返回编号时，若所选外部目标明确报告所请求的会话失效，按失效分支处理；其余缺号情形保留旧指针。失败保留旧有效指针；本次关闭保存、缺合法编号或保存失败时，分别说明原因及本次续接未保存，已成功返回的答复照常展示。其他 Skill 的普通 run／resume 未设置此标记时保留该指针。

## Results and Failures

适配器结果字段为 `host`、`agent`、`status`、`mode`、`agent_text`、`trace`、`tokens`、`session_id`、`session_saved`、`stderr_tail`、`malformed_lines`、`auth_failed`、`exit_code` 和 `reason`。成功为 ok，失败为 auth_failed、timeout、no_content、failed、unavailable。先判断真实 status，再消费可选字段。

Codex 事件流解析分别确认完成事件、终态失败、答复与用量，不把“有一条 agent_message”当成完整成功，也允许顶层 error 后出现完整答复与完成事件；turn.failed、未恢复的错误和非零退出均保留失败。保留真实命令退出、错误事件和有限错误尾部。本入口直接依据答复中的严重度标记判定门禁。出图复用同一次事件解析，分别报告超时、认证拒绝、终态故障和标记错误。

`agent_text` 保留实际答复全文。`trace` 只展示 CLI 公开返回的过程说明和命令行，不转发命令输出；遵守不泄露秘密的边界。过程记录如有截断必须明确标记，正式答复须保留全文。token 字段有效就按实际数字显示；缺失或形状未知显示 unknown，缺用量时保留未知状态。计费与上游路由以服务端记录为准；没有可核实的价格和计费模型时只报告 token，不编造美元费用。

Review 在综合建议之后，对照当前会话已完成的同目标 `/review`：按症状及位置匹配双方都发现、只有所选外部目标、只有主会话的项目；用交集和去重并集计算一致率，零并集显示不适用。没有该评审就跳过，不补跑来凑双声。Consult 在完整展示之后、综合建议之前，说明与主会话已有理解之间有依据的分歧及具体原因；没有已有判断时不虚构分歧。

各模式在 CLI 返回并保留真实退出、事件和所需输出后，先清理本次实际创建的临时提示文件，再展示完整原文及必要过程、实际用量与完整性；答复或过程显示外部目标读了已安装的助手文件（`~/.claude/`、`~/.agents/`、`~/.gemini/` 下的内容，以及安装到仓库最上层的 `.claude/skills/` 和 `agents/openai.yaml`）且偏离仓库代码时，警告偏离并建议重试，仓库自己的 `skills/` 源码和合法的文档／API 查询不算偏离。Review 随后输出 GATE、主会话的综合建议及适用的 `/review` 对照；Challenge 给出综合建议；Consult 先说明有依据的分歧，再给综合建议。本次记录在相应展示步骤之后写入，再清理本次输出捕获文件；保留需要诊断的失败材料，清理失败单独报告，不改变调用结果。综合建议使用 `Recommendation: <action> because <specific reason>`，理由指向具体发现并比较可行替代；这是主会话建议，不冒充外部目标的原话。外部目标没给清晰建议时如实说明，仍可根据已展示事实给主会话自己的判断。

未验证或非零退出后留下的文字只作为 partial 展示；Review 仍为 FAIL，Challenge／Consult 不宣称完成。执行失败仍须完成展示和建议：展示实际部分内容、完整性和用量，真实超时记录经验，再按相同 Recommendation 格式给出基于已证实失败的下一步建议，不以未完成的检查推导结论。失败的 Challenge／Consult 清理不再需要的本次捕获文件后结束，不进入评审账本与报告；Review 则先处理失败记录写入，再清理输出捕获文件。没有答复时不从 trace 命令、日志中的措辞或未执行的检查推导发现。输出格式变化保留解析诊断，不自动换模型、延长时限或重跑。超时按单调时钟到达时限且收到 SIGKILL 判定；其他信号单独报告。预检超时标明 30 秒。CODEX_TIMEOUT_MS 须为有限正数。

真实超时用 `parax-learning.ts log` 经 stdin 提交一条项目经验：`type=operational`、`key=<agent>-hang-<unix-seconds>`、`confidence=8`、`source=observed`、`skill=codex`；模式和时限均须非空，insight 只记录实际模式和时限，不猜 API、网络或认证是根因。`ts` 与 `trusted` 由 Shared Ledger 的 writer 产生。写入失败另行说明，不掩盖本次超时。

## Ledger and Plan Report

记录沿用 `codex-review` 类型，并带上实际 `host` 和 `agent`。

普通只读代码评审保留已授权的记账。若用户明确禁止 ParaX 状态写入，从前言起跳过会落盘的步骤，只读推导项目标识，沿原路径读取已有输入。保留原状态根 `PARAX_STATE_ROOT`，使评审配置和路由仍可读取。预检时同时设置 `PARAX_CODEX_EXPLICIT=1` 和 `PARAX_CODEX_NO_PROBE_CACHE=1`，禁止写入预检缓存。私有临时目录仅存放本次输入输出，调用结束后清理。跳过 Review 记账、超时经验、Consult 指针保存与清除、Plan 报告及依赖退出步骤，照常展示实际结果。

Review 在获准的实际尝试后写一条 `type=codex-review`。输入字段为 type、status、gate、findings、findings_fixed、host、agent；写入器生成 ts、取得当前 commit，将 Git 返回的当前分支名写入 `parax_reviews.branch`，记录不添加 plan 或 mode。gate 为 pass、fail 或 advisory，findings 与 findings_fixed 为非负整数且 fixed 不超过 findings。

Review PASS 对应 clean，FAIL 对应 issues_found。运行失败、空输出或无标记时按无法验证判 FAIL，允许记 `gate=fail, findings=0, findings_fixed=0`，表示评审未验证。实际有明确问题时记录真实数量；本只读入口没有修复就写 fixed=0。advisory 有问题为 issues_found，没有问题为 clean；clean 在此只表示这条辅助记录的状态，不替代其他准入。Challenge／Consult 只有完整有效且有准确 Plan、需要执行通用报告收尾时才记录 advisory；没有 Plan 的普通咨询不制造一次代码评审运行。失败或不完整时展示实际内容与诊断，不以零发现写 clean advisory，也不借旧记录满足本次 write 要求；停止依赖本次有效记录的报告发布与退出步骤。

write 和 read 在 `parax.db:parax_reviews` 中按 `project_id` 区分项目。调用方只传规定的业务字段。write 在项目事务中校验已有记录并插入本次评审，事务内出错则回滚。read 只读查询，逐条解析 `details_json` 并校验字段，有效空数组表示没有适用记录。当前分支无法确定、数据库读写失败、记录无效或命令非零退出时，报告原错并停止依赖步骤。

报告接入按 [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md#purpose)：本入口在结果展示及适用的本次记录写入后，传入本次 Plan 输入接入的结果和严格账本结果。用户明确只读时保留展示，说明未写报告，跳过写入及依赖退出步骤。

报告收尾后接入 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md#purpose)，使用 Codex 通用版。报告和退出检查的各分支均按对应合同执行。外部意见及两路一致仅供本入口综合建议使用，后续实现或发布仍按各自准入要求执行。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 三家宿主、无 Plan 或上游只完成部分 | 独立运行相应模式 | 当前 Git 项目、真实输入 | 不补造上游产物或通过状态 |
| 非 Git、项目或运行目录不明 | 说明并停止 | 入口上下文检查 | 不启动嵌套入口或换目录继续 |
| 预检内部故障 | 显示原错并停止 | 退出 4 | 区分缺少程序与内部错误 |
| 未安装、无认证来源 | 给出对应提示并停止 | 轻量存在性检查 | 不构建或发送业务提示，不读凭证内容 |
| 显式调用与自动开关关闭 | 本次显式请求可执行 | PARAX_CODEX_EXPLICIT=1 | 不更改持久开关，其他调用方仍受开关约束 |
| Codex 默认模型有效缓存 | MODEL_OK 继续，MODEL_UNUSABLE 转模型拒绝处理 | 状态、时间、修改时间均有效；已确认缺席的文件取 0 | 明示缓存，不说本轮已实测 |
| Codex 无有效缓存、显式模型、环境变量密钥或缓存错误 | 限时的实际探测 | 同一模型、只读、30 秒 | 不泄露配置；覆盖模型不污染默认缓存 |
| Codex 模型探测成功／明确模型拒绝／不确定失败 | 继续／模型拒绝处理／告警继续 | MODEL_OK／MODEL_UNUSABLE／MODEL_PROBE_INCONCLUSIVE | 仅文件登录的默认模型缓存成功一小时、拒绝十五分钟；不确定不缓存 |
| Codex 模型被拒且配置的迁移表有替换模型／没有替换或仍被拒绝 | 按原模型来源提示调整参数、复核配置或工具设置；告知替换模型并重做一次预检，通过后未执行业务的进入模式选择，已有业务尝试的按原范围重试一次／报告实际原因；预检阶段停止，业务模式已执行的进入该模式的失败收尾 | 解析 config.toml，仅输出所选模型和替换项，替换模型作为显式模型 | 不读认证文件、不改配置，不当成卡住或 Review 通过 |
| 缓存保存失败、版本未知或已知问题版本 | 单独说明警告 | 保留实际探测结果 | 不伪装缓存成功，不用版本警告替代评审结果 |
| 明确模式、--xhigh 或模型覆盖 | 只执行对应模式一次；模型被拒且有替换模型时按模型拒绝处理再做一次 | 复用预检目标；仅显式参数逐次传入，缺省交适配器处理 | 不暗中加深、换模型或多跑模式；换用替换模型先告知用户 |
| 裸调用 | 有 diff 时询问用途；无 diff 时按 Plan 输入接入结果提议咨询或询问问题 | 真实 diff；[Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#purpose)，mode=skip | 模式选择消费公共结果，Git 错误保留实际诊断 |
| 范围冲突、题意不明、选择取消／未答／不可交互 | 澄清或停止 | 宿主的提问与回退规则 | 不代选，不执行未选择的业务模式；此前可能已经做过限时的模型预检 |
| Codex 目标原生 Review | 使用原生范围，不带提示参数 | exec review、JSON、只读配置、实际 cwd | --base／--commit／--uncommitted 互斥，模型参数被准确传递 |
| 定制 Review | 边界、关注点、完整 diff | 经 stdin 交给适配器，由所选外部目标执行 | 不同时向原生 Review 塞 scope 和 prompt；失败不发送空 diff |
| 基线不解析、diff 读取失败、材料无法完整取得 | 报告并停止 | 检查实际引用与命令退出 | 不退成 git diff HEAD，不声称没有问题 |
| 本次实际创建了临时提示或输出捕获文件 | 提示在 CLI 返回并保留结果后清理；Review 的输出捕获在记录后清理 | 只清理本次文件，保留仍需诊断的材料 | 不提前删除所需结果，不把提示与输出捕获当成同一清理阶段 |
| 只有 P2 的完整成功 Review | PASS | 顺序门禁 | 要求零退出、完成事件和有效答复 |
| P0／P1、空答复、无标记或未完成 Review | FAIL | 识别两种严重度形式及终态 | 缺验证与真实缺陷分开；缺验证可记录零发现 |
| Challenge 完整或不完整 | 有效意见，或未完成说明与下一步建议 | 实际范围和事件 | 不完整不写 advisory 或依赖报告，不输出代码 PASS |
| Consult 指针缺席、有效或损坏且清除成功 | 新建／询问／说明并新建 | 核对 UUID、非空分支和有效时间 | 仅清除已读到的损坏或明确失效指针 |
| Consult 指针读取或损坏指针清除失败 | 说明错误并保留现场；已明确新建且材料完整时继续；缺编号或必要上下文的续接只停依赖步骤 | 独立新建显式设置 CODEX_SAVE_SESSION=0 | 读取失败保留真实非零和原文件；已获准的新咨询继续，成功答复与续接未保存分别展示 |
| 有效指针分支不同 | 展示差异并等待选择 | 原分支、时间与当前上下文 | 不自动切分支或续接 |
| 咨询是 Plan 评审（新建或续接） | 调用前按 Plan Selection 合同接入；新建完整嵌入并给出规定的评审项目，续接只提交本轮问题和必要的最新事实 | [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md#purpose)，mode=skip；完整 body、真实源码引用 | 公共结果用于对应目标的咨询；新建全文和续接增量分别验证 |
| 新建或续接咨询 | 每份提示重申只读仓库边界 | 边界后分别为完整输入或增量 | 不执行安装材料指令，保留用户关注点 |
| 咨询成功，本次关闭保存、无合法编号或保存失败 | 展示有效答复，分别说明保存结果与原因 | 开启保存且编号核对通过时原子发布；关闭保存时保留原文件 | CODEX_SAVE_SESSION=0 仍可返回成功答复，明确本次续接未保存 |
| 三家续接返回的 `session_id` 与请求不同，或未返回编号且无指定会话失效诊断 | 报告续接未验证，保留旧指针 | 比较实际编号和请求编号 | 不自动新建 |
| 禁写时本地指针损坏 | 保留原文件，说明原因 | 材料齐全时关闭保存并新建；材料缺失则停止 | 不删除或覆盖原指针 |
| 禁写时远端会话明确失效 | 保留指针，结束本次续接 | 独立新建须另有授权和完整材料 | 不自动新建 |
| 获准清除且续接明确失效 | 清除已核实指针并新建一次 | 完整上下文重新准备 | 缺完整上下文就停止，不只发送旧增量 |
| 认证、超时、断流、解析错误，或模型拒绝且无可用替换模型 | 保留有效指针，展示失败并给下一步建议后结束 | 真实错误、部分输出、超时记录与清理 | 不删除可恢复会话，不自动改认证或路由 |
| 部分输出、无输出、用量缺席 | partial／无答复／unknown | 分别读取答复、终态和用量 | 不补造结果或费用，不以 token 缺席单独断言断流 |
| 过程含安装文件访问或合法网页查询 | 前者提示偏离，后者按实际工作展示 | 区分仓库源码与已安装的助手文件 | 仓库本身的 skills 源码仍是合法目标 |
| Review 已有或没有同目标 /review | 综合建议后对照或跳过 | 真实交集、并集、位置和依据 | 不补跑评审凑表，不把一致当授权 |
| Consult 与已有理解存在分歧或没有已有判断 | 先说明有依据的分歧，再给综合建议；无依据不虚构 | 完整原文、已有判断和具体理由 | 不套用 Review 的发现对照表 |
| 超时经验或临时输入清理失败 | 单独报告 | Learn log，只清理本次文件 | 不改变模型调用的真实成败 |
| Review、完整有效且带 Plan 并需要执行通用报告收尾的其他模式、无 Plan 或用户限定只读的其他模式 | fail/pass 记录、advisory 记录、无代码评审记录 | 账本 write，类型和字段按 Ledger and Plan Report | 不为失败凑发现，不误记修复，不重复共享调用方的记录 |
| Challenge／Consult 失败或不完整 | 失败展示和下一步建议后结束，不写 advisory 或依赖报告 | 先部分输出、用量、超时经验和建议，再清理不再需要的捕获文件 | 不制造 clean 零发现记录，不借旧行满足本次退出检查 |
| write/read 失败或分支歧义 | 保留错误，停止依赖发布 | 共享严格账本 | 不消费部分行，不把坏文件当空历史 |
| 明确禁止写 ParaX 状态 | 跳过账本、超时经验、指针保存与清理及报告 | 保留已有状态 | 照常展示实际结果与建议 |
| 用户限定只读 | 保留展示，跳过报告写入及依赖退出步骤 | 消费本次用户授权 | 展示与写入范围分别核对 |
| Plan 报告与退出收尾 | 按对应公共合同处理本次输入及执行结果 | [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md#purpose) 后接 [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md#purpose) 的 Codex 通用版 | 核对调用时机、Plan 输入结果与严格账本结果的交接 |

## Build and Runtime Wiring

源入口为 `skills/codex/SKILL.md.tmpl`，三个分段为 `skills/codex/sections/{review-mode,challenge-mode,consult-mode}.md.tmpl`，分段清单 `skills/codex/sections/manifest.json` 按 [Sections](scripts/resolvers/gen-sections.md) 登记；选哪个模式由入口判断。frontmatter 写 `name: codex`、`preamble-tier: 2`、`metadata.version`、宿主工具声明，以及英文 description 和 when_to_use，说明在三家宿主用预检选定的外部目标做评审、对抗检查或咨询。生成路径、Skill 调用名和 frontmatter 中的工具声明按 [Skill Build](scripts/gen-skill-docs.md) 与 [Host Documents](scripts/host-docs.md)。

模板依次使用 PREAMBLE、BASE_BRANCH_DETECT、SECTION_INDEX:codex，再是 review-mode、challenge-mode、consult-mode 三个 SECTION，最后是 PLAN_FILE_REVIEW_REPORT 和 EXIT_PLAN_MODE_GATE；第一次需要选 Plan 的位置使用一处 PLAN_SELECTION_POLICY:skip，之后复用选出的路径。缓存搜索参数由适配器在 TS 内固定。

设计出图独立使用 Codex `$imagegen`。文本适配器服务规划外审、代码评审和 Ship 等调用方；这些调用方的 run／resume 输入和时限按各自合同，调用时不触发本入口的模式提问、默认模型预检、咨询指针或账本记录。

## Verification

用受控环境和假 Codex 可执行文件核对真实参数与退出，同时检查入口和分段的源模板与生成产物。认证使用隔离假数据，核对已配置与实际有效的区别、已知版本精确匹配、范围和提示互斥、只读配置、内外时限及无法验证时判 FAIL。JSON 输入覆盖完整结束、终态失败、非终态警告、部分输出、空输出和真实用量形状。

模型预检用假 CLI 核对实际调用次数、两个有效期、修改时间变化、不确定结果不缓存，以及模型被拒后按迁移表换用替换模型；公开参数用真实 CLI 的 help 核对，不调用模型。

真实入口验证用隔离仓库、已知 diff 和实际宿主调用，分别覆盖三种模式、按宿主读取文档且只执行选中模式、完整输出、真实终态及用户选择。

逐项覆盖 Branches；正式 Plan、账本和指针使用真实 writer／reader 的隔离往返，验证无 Plan、上游可选节点缺席、坏 Plan、报告唯一末尾、CASE 链接保留、无法验证时记零发现、续接失败保留有效指针、其他适配器调用不覆盖指针。测试隔离 HOME、TMPDIR 及对应测试的状态目录，不读取或复制真实认证。
