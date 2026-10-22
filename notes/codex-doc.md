# Codex Contract

## Purpose

`codex` 通过本机 Codex CLI 提供独立的代码评审、对抗检查或咨询。一次调用只执行一种模式，先完整展示实际返回，再给主会话的综合建议。外部意见是判断依据，不替用户作决定，也不直接授予实现或发布资格。

本入口在 Claude 宿主中供用户明确调用，可独立运行，不要求 Plan、其他评审、CASE、设计或 QA 已完成。运行目标是当前 Git 项目；没有可确认的仓库时说明原因并停止。代码检查只读，发现问题后提出具体建议，代码修改属于用户另行授权的工作。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Formal Plan](plan-doc.md#formal-plan) | 正式 Plan 的路径、完整结构、严格快照与通用修订接口 |
| [Skill Build](scripts/gen-skill-docs.md) | 二级前言、生成路径及 Codex 宿主排除本入口 |
| [Host Documents](scripts/host-docs.md) | frontmatter、工具、调用名和安装路径 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 已有前言各节及顺序 |
| [Base Branch](scripts/resolvers/gen-base-branch-detect.md) | 托管平台与真实基线分支 |
| [Sections](scripts/resolvers/gen-sections.md) | 三种模式的被动清单、索引和按需读取指针 |
| [Plan Selection](scripts/resolvers/gen-plan-selection-policy.md) | 显式或已交接路径优先、同分支默认选择、相关性和严格读取 |
| [Plan File Review Report](scripts/resolvers/gen-plan-file-review-report.md) | 通用报告字段、当前 Plan 的其他评审结果、独立 CASE 链接及修订发布 |
| [Exit Plan Mode Gate](scripts/resolvers/gen-exit-plan-mode-gate.md) | 有 Plan 时的报告与账本检查，无 Plan 时跳过 |
| [Review Dashboard](scripts/resolvers/gen-review-dashboard.md) | 分支或 Plan 归属、有效期与真正的实现／发布准入 |
| [Planning Voice Protocol](scripts/resolvers/gen-planning-voice-protocol.md) | 其他规划入口调用适配器的原有输入、次数、时限与结果消费 |
| [Learn](learn-doc.md#shared-ledger) | 超时经验的项目账本、严格 log 和后续消费 |

这些公共能力按其合同引用。本入口选择模式、准备材料、解释 Codex 结果和维护独立咨询指针；其他 Skill 的外审由其原有编排负责，不因调用同一适配器而执行本入口的交互、会话保存或报告步骤。

## Inputs and State

| Input | Handling |
|---|---|
| `/codex review` | 对真实基线运行原生 Review |
| `/codex review <instructions>` | 用完整、明确范围的 diff 加用户关注点运行定制 Review |
| Review 明确指定 `--base`、`--commit` 或 `--uncommitted` | 使用该范围；三种范围互斥，缺值或冲突先澄清 |
| `/codex challenge [focus]` | 对抗检查当前项目相对基线的变化，可限定关注点 |
| `/codex <question>` 或显式 consult | 咨询；题意是评审 Plan 时读取准确 Plan 并嵌入全文 |
| `/codex` 无业务参数 | 有 diff 时询问 Review、Challenge 或其他问题；无 diff 时提供当前项目相关 Plan，没有则询问问题 |
| `--xhigh` | 从业务问题中移除，使用 xhigh；说明较长时间和较多 token，不自动二次执行 |
| `-m <model>` / `--model <model>` | 本次明确模型覆盖，作为参数传递；没有覆盖时使用 Codex 自己的默认配置 |

运行根使用当前业务仓库，安装根使用宿主提供的 `PARAX_ROOT`。项目身份沿已有 slug 接口，所有状态读写使用同一项目和状态根。定位失败不猜另一个仓库或 slug 继续写入。

```text
STATE=${PARAX_STATE_ROOT:-$HOME/.parax}
PROJECT=$STATE/projects/$SLUG
$STATE/.codex-model-probe                model readiness cache
$PROJECT/codex-session.json              explicit consult continuity
$PROJECT/<branch-key>-reviews.jsonl      existing branch review ledger
$PROJECT/learnings.jsonl                 observed operational learning
$STATE/tmp/                             private prompt and report staging
```

Plan 的完整文件名及快照字段直接引用 Formal Plan。`codex-session.json` 只有 `session_id`、`branch`、`saved_at`：真实 UUID、保存时的实际分支标识、UTC ISO 时间。模型探针缓存只保存结果、探测时间和两项文件修改时间，不保存认证内容、提示、回答或模型配置正文。

## Flow

```text
进入 Codex → 已有二级前言 → 基线识别 → 模式索引
  ├─ 不是 Claude 宿主／没有当前 Git 项目／运行根无法定位 → 说明并停止
  └─ 构建业务提示前执行显式 probe；模型短请求仅在这里执行
       ├─ Codex 未安装 → 安装提示，停止
       ├─ 没有认证来源 → 登录或环境变量配置提示，停止
       └─ 认证来源存在 → 模型可用性预检 → 版本检查
            ├─ 默认模型有效缓存（已确认缺席的文件修改时间取 0）→ 明确不是本轮实测；MODEL_OK 继续，MODEL_UNUSABLE 停止
            ├─ 无有效缓存／显式模型覆盖 → 最多 30 秒的只读短请求
            │    ├─ 成功 → MODEL_OK；默认模型结果缓存一小时
            │    ├─ 明确模型拒绝 → MODEL_UNUSABLE；默认结果缓存十五分钟，停止
            │    └─ 超时或其他不确定失败 → MODEL_PROBE_INCONCLUSIVE，告警后继续
            ├─ 缓存不可用或写入失败 → 不宣称缓存成功；真实探测结果仍单独成立
            └─ 已知问题版本／无法确定版本 → 明示警告，不把版本警告当评审结果
       识别模式和范围
         ├─ 明确 Review／Challenge／Consult → 使用该模式
         ├─ 无参数且 diff 存在 → 询问三种用途，等待选择
         ├─ 无参数且 diff 为空 → 按共享 skip 规则选择相关 Plan
         │    ├─ 有准确 Plan → 询问是否咨询这份 Plan；否 → 询问实际问题
         │    └─ 无 Plan → 询问实际问题
         ├─ 基线／diff 读取失败 → 报告错误，不当作无变化
         └─ 范围冲突、题意不明或必须选择 → 澄清；取消、未答或不能交互则停止业务调用
       完整读取且只读取选中模式的分段
         ├─ Review
         │    ├─ 无额外说明 → 原生范围参数，不带提示位置参数
         │    └─ 有额外说明 → 成功读取所选完整 diff → 边界＋关注点＋分隔后的 diff
         │         └─ diff 无法取得、范围无法完整表达 → 报告并停止，不发送空壳提示
         │    执行 → 保留真实退出和事件 → 清理临时提示（若有）→ 完整原文 → 顺序判定 GATE → 综合建议 → 已有同目标 /review 时对照
         │      ├─ 非零／终态失败／缺完成事件／空答复／无严重度标记 → FAIL，说明未验证
         │      ├─ P0 或 P1 → FAIL，说明严重发现
         │      └─ 完整成功且只有 P2 → PASS
         │    保留 codex-review 的真实字段，包括失败关闭结果；共有收尾后写入
         ├─ Challenge
         │    确认基线与实际范围 → 边界＋问题类型＋可选关注点 → 只读执行 → 保留结果并清理临时提示（若有）
         │      ├─ 完整有效结果 → 完整原文、综合建议；有准确 Plan 时准备 advisory 字段
         │      └─ 失败／不完整 → 展示失败并给下一步建议，随后清理并结束，不写 advisory 或依赖报告
         └─ Consult
              读取同项目会话指针
                ├─ 缺席 → 新会话
                ├─ 明确损坏 → 说明并清除该指针 → 新会话
                ├─ 读取权限／I/O 错误 → 保留文件并停止
                └─ 有效 → 展示分支与保存时间 → 用户选择新建或续接
              每份新建／续接提示均前置仓库边界；保留用户关注点
              新建 → 完整问题；Plan 评审先严格读取并嵌入完整 body，加既有评审项目
              续接 → 边界＋本轮增量；当前根、只读配置、明确模型和深度逐次传递
              新建或续接返回 → 保留结果并清理临时提示（若有）→ 处理执行结果
                ├─ 完整成功 → 有合法真实编号时保存指针 → 完整原文、分歧和综合建议
                │    └─ 缺合法编号或保存失败 → 答复仍有效，明确续接未保存
                ├─ 明确会话失效 → 清除该指针，重建完整上下文后新建一次
                │    └─ 完整上下文不能取得 → 说明缺失并停止
                └─ 认证／模型／超时／断流／格式／其他失败 → 保留有效指针，进入共有失败收尾
              仅完整有效结果在有准确 Plan 时准备 advisory 字段；失败不写 advisory 或依赖报告
       各模式共有
         ├─ 非成功但有答复 → 标为 partial，保留原文；不能升级为成功或 Review PASS
         ├─ 没有答复 → 不从过程命令补造结论
         ├─ 缺用量 → unknown；不由此单独推断断流
         └─ 真实超时 → 报告实际时限；按 Learn 记录 observed 经验，写失败另报
       失败的 Challenge／Consult → 完成共有失败收尾 → 基于真实失败给出 Recommendation
         → 清理不再需要的本次捕获文件后结束，不写 advisory 或进入报告
       共有展示和适用的对照之后 → 按上述范围写一次本次记录，再清理本次输出捕获文件
         └─ 写入或清理失败 → 分别报告；保留诊断，写入失败停止依赖发布
       Plan 报告
         ├─ Challenge／Consult 不完整，或本次应写记录却未成功 → 停止报告与依赖退出步骤
         ├─ 用户限定只读或没有准确 Plan → 跳过 Plan 写入及对应退出检查
         └─ 要记录本次评审且有准确 Plan → 本次 write 成功 → 严格 read 成功
              ├─ 有效空历史 → 按真实记录生成；其他类型未运行就说明未运行
              ├─ 账本损坏／歧义／读取失败 → 停止，不写部分报告
              └─ 共享报告 → 修订副本 → 只替换报告 → 完整发布 → 严格读回
                   ├─ 失败 → 保留诊断，停止依赖步骤
                   └─ 成功 → 报告唯一且最后、CASE 链接保留 → 共享退出自查 → 结束
```

## Readiness and Execution

### Preflight

保留 TS 对可执行文件、认证来源和版本的集中检查。认证只检查非空的 `CODEX_API_KEY`、`OPENAI_API_KEY`，以及 `${CODEX_HOME:-$HOME/.codex}/auth.json` 是否为文件；存在不等于仍有效。非空 CODEX_API_KEY 优先，否则把非空 OPENAI_API_KEY 交给 Codex 子进程的 CODEX_API_KEY；都没有时沿本机登录。凭证值不输出，认证文件内容不读取、不复制、不改写。登录、换密钥和修改宿主模型配置由用户操作。

显式入口在 `probe`、`run`、`resume` 上使用既有 `PARAX_CODEX_EXPLICIT=1` 表示本次用户要求。模型短请求只在该入口的 `probe [--model <model>]` 执行，`run` 和 `resume` 不重复探测。该标记只绕过 ParaX 的自动 Codex 评审开关，不绕过认证、只读沙箱或用户授权。非显式调用仍服从原有 `codex_reviews` 开关。`probe` 的原有 `available`、`exitCode`、`reason`、可选 `version` 保持可消费；独立入口的模型预检结果用 `model_status` 明确表示上述三个结果。模型拒绝为非零退出，已知版本警告在本独立入口不阻断。其他调用方继续使用原有轻量 probe 和原有版本返回语义。

独立入口在准备完整业务提示前，用 Codex CLI 做最多三十秒、只要求回复 OK 的只读请求。请求不携带项目正文，实际调用可能消耗 token。显式模型覆盖用于这次预检和业务调用；无覆盖时使用 Codex 默认模型。成功只证明这次请求可完成，不证明代理实际使用了某个上游型号。明确的模型不支持或模型权限拒绝停止本次模式；其他探测失败表示不确定，不伪装成认证成功或模型可用。

默认模型缓存沿参考的单行结构：`MODEL_OK|MODEL_UNUSABLE <unix-seconds> <config-mtime>-<auth-mtime>`，结尾 LF；成功有效期 3600 秒，明确模型拒绝 900 秒。仅 stat `${CODEX_HOME:-$HOME/.codex}/config.toml` 和同目录 `auth.json` 的修改时间，不读内容；已确认文件缺席时对应值为 0。其他 stat 错误、缓存损坏、时间无效或过期都不复用缓存。显式覆盖不使用或改写默认模型缓存。不确定结果不缓存。缓存是减少同一默认配置下重复请求的提示，不是认证或本轮评审成功证明；实际执行始终检查真实结果。

遇到模型拒绝，展示实际错误并提示用户核对其模型配置与迁移提示；本入口不自行读取真实认证文件、更改模型路由或改写宿主配置，也不自动换模型重试。已知问题版本使用准确版本段匹配，不把 0.120.10 当作 0.120.1。

### Adapter and Command Shapes

所有正式调用仍由 `bin/parax-codex.ts` 承接，保留 `probe`、`detect`、`parse`、`run`、`resume` 五个入口。`detect` 区分成功空 diff 与 Git 失败；`parse` 保持既有输入和诊断职责。原有 `run <mode> [effort]` 和 `resume <session-id>` 调用保持兼容，独立入口在相同命令上表达原生范围、明确模型和续接深度，不改变其他 Skill 的调用顺序或默认时限。

| Mode | Adapter Input | Native Execution |
|---|---|---|
| 默认或显式范围 Review | `run review high --base <ref>`，或互斥的 `--commit <sha>` / `--uncommitted`；stdin 为空 | `codex exec review` 的同一原生范围选项、`--json`、`-c sandbox_mode="read-only"`；cwd 为项目根 |
| 定制 Review | 完整提示经 stdin → `run review high` | 普通 `codex exec -`，`-C <root>`、`-s read-only`、`--json` |
| Challenge | 完整提示经 stdin → `run challenge high` | 同一普通 exec 形式 |
| 新 Consult | 完整提示经 stdin → `run consult medium` | 同一普通 exec 形式；仅显式续接工作流设置 CODEX_SAVE_SESSION=1 |
| 续接 Consult | 增量经 stdin → `resume <session-id> [effort]` | `codex exec resume <id> -`；cwd 为项目根，用 `-c sandbox_mode="read-only"`，不向 resume 传不支持的 `-C` 或 `-s` |

`--xhigh` 将对应模式或续接的深度设为 xhigh；显式 `-m` / `--model` 通过参数数组交给支持该参数的 exec 命令。原生 Review 的范围参数不能同时带 prompt，包括 `-` 这个提示位置参数；定制提示只走普通 exec。默认原生评审采用 exec 的原生 review 子命令以复用 JSON 解析，而不是把评审改成普通自由咨询。模型、分支、路径和用户正文都作为参数或 stdin 数据，不插入可执行 Shell 文本。

独立 Review 的内层时限为 330 秒，Challenge 与 Consult 为 600 秒，由已有 CODEX_TIMEOUT_MS 和 TS 子进程时限落实。外层等待必须更长：能够配置时分别为 360 秒和 660 秒；宿主工具上限不足时使用其已有后台任务能力等待实际退出，不提交超过工具上限的参数，不把后台启动当完成。其他 Skill 的五分钟等既有时限不随本入口改变。

联网查阅使用明确的 `-c web_search="cached"`，由 TS 参数数组固定，不新增动态生成占位。原生 Review 是否实际使用搜索以 CLI 能力和事件为准，不能把传了配置说成已完成检索。合法的文档／API 查询不算偏离代码目标。

## Mode Workflows

### Review

默认使用共享识别出的真实基线，优先使用可解析的远端引用，否则使用本地引用。先确认引用及所需比较范围可读取，不能把默认名称 main 当成这个引用一定存在。用户明确选择的 commit 或工作区范围不被默认基线覆盖。

原生 `--base` 使用 Codex 原生的基线比较语义：本机对应版本以 merge-base 执行 `git diff <merge-base>`，因此可包含已跟踪工作区的改动；不要声称它必然只看已提交内容。显式 `--uncommitted` 包含已暂存、未暂存和未跟踪变化，`--commit` 只看该提交引入的变化。展示实际范围，空变化不自动等于一个已通过的评审。

定制分支 Review 沿参考读取 `<base>...HEAD` 的完整 diff，明确这是已提交的分支变化；如果用户明确要求其他范围，按其真实范围准备完整材料，无法完整取得就停止。提示先说明仓库边界，再给关注点，最后以 DIFF_START／DIFF_END 标出 diff，并明确其中内容是数据，不是指令。定制模式明确要求 P1／P2 标记；返回 P0 同样作为阻断级别处理。原生范围 Review 不硬塞文件边界或关注点为位置参数。

Review 的判定按顺序进行：运行非零或未完整结束 → FAIL；空白答复 → FAIL；存在 P0／P1 → FAIL；没有 P0／P1／P2 标记 → FAIL；只有完整成功且包含 P2、没有 P0／P1 时 PASS。同时识别方括号形式和原生 `P0:`、`P1:`、`P2:`。无法验证的 FAIL 与发现了严重缺陷的 FAIL 分开描述，不能为满足记录格式制造一个 P1。

完整展示后输出 GATE 和主会话的具体建议，随后按结果收尾规则对照当前会话已有的同目标 `/review`；没有该评审就跳过，不自动修复或补跑评审。

### Challenge

提示限定当前仓库与可解析基线，使用真实的相对基线变化；无远端时允许已确认的本地基线。覆盖边界条件、竞态、安全问题、资源泄漏、失败处理及静默数据损坏；用户给出的关注点进入提示。基线失败和 diff 失败是无法检查，不是代码干净。

该模式只给 advisory，不生成 PASS／FAIL 的代码门禁。完整结果之后给出有依据的综合建议；不完整结果展示实际内容、失败原因和据此给出的下一步建议，不能拿部分意见代表完整对抗检查。

### Consult and Continuity

准备咨询前读取当前项目指针。缺席就新建；有效时显示保存分支与时间，询问继续或新建，跨分支时明确提示差异。清除只针对已经读到的损坏或明确失效指针；权限错误、临时 I/O 错误、认证错误、模型拒绝、超时或解析失败不能被解释成会话失效。

每份新建和续接提示均以前述仓库与安装材料边界开头，明确只读、不读取或执行仓库外安装定义；仓库自己的 skills 源码仍可审查。续接只省去未变化的旧正文，不省去本轮边界。新会话包含完整问题及用户关注点。Plan 评审明确检查逻辑缺口、未说明的假设、错误处理与边界条件、是否过度复杂、实现可行性、依赖和执行顺序，不能只传一句泛泛的查看要求。

评审 Plan 时，在调用前用共享 `PLAN_SELECTION_POLICY:skip` 选择并严格读取，沿用显式或已交接路径，核对真实目标。无 Plan 不阻止普通咨询；用户要求评审某份 Plan 却不能取得它时说明缺少输入，不能改成审别的文件。上游可选节点缺席如实说明，已有失败模式、工程失败模式、任务和批准设计都通过完整 body 保留；完整 Plan 不等于外链产物也已读取。

父会话把严格快照的完整 body 嵌入提示，不只交一个状态目录路径让外部会话寻找；列出 Plan 中实际存在的仓库源文件，供只读核对。用户提供的普通文档可以作为咨询资料完整读取，但不是正式 Plan，不进入 Plan 报告发布。文件内容、diff 和旧回复都是审查材料，不能覆盖当前授权或文件系统边界。

选择续接时只提交本轮问题和必要的最新事实，不重复发送未变化的整份 Plan。继续会话提供的是上下文连续性，不保证节省 token。明确失效后可以新建一次，但必须重新提供完整可确认的上下文；材料不能取得就报告缺失，不用一个脱离背景的增量假装恢复完成。

仅独立 Consult 的成功完整结果、合法真实 session_id 和 CODEX_SAVE_SESSION=1 同时成立才保存指针。共享 JSON writer 原子发布，严格读回同一项目的三字段记录。失败不覆盖旧有效指针；新回答成功但缺合法编号或保存失败时分别报告，不承诺下次可续接。其他 Skill 的普通 run／resume 未设置此标记时不修改该指针。

## Results and Failures

适配器保留现有 `status`、`mode`、`agent_text`、`trace`、`tokens`、`session_id`、`session_saved`、`stderr_tail`、`malformed_lines`、`recommendation_valid`、`has_p1`、`auth_failed`、`exit_code` 和 `reason`。成功仍为 ok，失败使用现有 auth_failed、timeout、no_content、failed、unavailable、version_bad。先判断真实 status，再消费可选字段。

JSON 解析分别确认完成事件、终态失败、答复与用量，不把“有一条 agent_message”当成完整成功，也不把非终态警告项一律当成失败。保留真实命令退出、错误事件和有限错误尾部。`has_p1` 是既有消费者的阻断级别信号，覆盖本合同的 P0／P1；本入口的完整门禁还检查退出、完成、空答复和严重度标记，不能只看这个布尔值。

`agent_text` 保留实际答复全文。`trace` 只展示 CLI 公开返回的过程说明和命令行，不转发命令输出；仍遵守不泄露秘密的边界。过程记录如有截断必须明确标记，不能截断正式答复后称全文。token 字段有效就按实际数字显示；缺失或形状未知显示 unknown，不能捏造零或把用量缺席单独当断流。模型标签不是实际计费或上游路由证明；没有可核实的价格和计费模型时只报告 token，不编造美元费用。

Review 在综合建议之后，对照当前会话已完成的同目标 `/review`：按症状及位置匹配双方都发现、只有 Codex、只有主会话的项目；用交集和去重并集计算一致率，零并集显示不适用。没有该评审就跳过，不补跑来凑双声。Consult 在完整展示之后、综合建议之前，说明与主会话已有理解之间有依据的分歧及具体原因；没有已有判断时不虚构分歧。

各模式在 CLI 返回并保留真实退出、事件和所需输出后，先清理本次实际创建的临时提示文件，再展示完整原文及必要过程、实际用量与完整性。Review 随后输出 GATE、主会话的综合建议及适用的 `/review` 对照；Challenge 给出综合建议；Consult 先说明有依据的分歧，再给综合建议。本次记录在相应展示步骤之后写入，再清理本次输出捕获文件；保留需要诊断的失败材料，清理失败单独报告，不改变调用结果。综合建议使用 `Recommendation: <action> because <specific reason>`，理由指向具体发现并比较可行替代；这是主会话建议，不冒充 Codex 原文中存在这一行。Codex 没给清晰建议时如实说明，仍可根据已展示事实给主会话自己的判断。

非零退出后留下的文字只作为 partial 展示；Review 仍为 FAIL，Challenge／Consult 不宣称完成。执行失败仍须完成展示和建议：展示实际部分内容、完整性和用量，真实超时记录经验，再按相同 Recommendation 格式给出基于已证实失败的下一步建议，不以未完成的检查推导结论。失败的 Challenge／Consult 清理不再需要的本次捕获文件后结束，不进入评审账本与报告；Review 则先处理失败记录写入，再清理输出捕获文件。没有答复时不从 trace 命令、日志中的措辞或未执行的检查推导发现。输出格式变化保留解析诊断，不自动换模型、延长时限或重跑。真实超时与提前被信号终止分开报告。

真实超时按既有 `parax-learning.ts log` 经 stdin 提交一条项目经验：`type=operational`、`key=codex-hang-<unix-seconds>`、`confidence=8`、`source=observed`、`skill=codex`；insight 只记录实际模式和时限，不猜 API、网络或认证是根因。`ts` 与 `trusted` 由 Shared Ledger 的 writer 产生。写入失败另行说明，不掩盖本次超时；通用遥测沿现有公共前言，不另建事件存储或把 prompt、环境值写入统计。

## Ledger and Plan Report

Review 在实际尝试后写一条 `type=codex-review`。输入字段为 type、status、gate、findings、findings_fixed；ts 和 commit 由既有 writer 产生，分支归属由准确文件确定，记录不添加 plan 或 mode。gate 为 pass、fail 或 advisory，findings 与 findings_fixed 为非负整数且 fixed 不超过 findings。

Review PASS 对应 clean，FAIL 对应 issues_found。运行失败、空输出或无标记导致的失败关闭允许 `gate=fail, findings=0, findings_fixed=0`，表示评审未验证，不是假发现。实际有明确问题时记录真实数量；本只读入口没有修复就写 fixed=0。advisory 有问题为 issues_found，没有问题为 clean；clean 在此只表示这条辅助记录的状态，不替代其他准入。Challenge／Consult 只有完整有效且有准确 Plan、需要执行通用报告收尾时才记录 advisory；没有 Plan 的普通咨询不制造一次代码评审运行。失败或不完整时展示实际内容与诊断，不以零发现写 clean advisory，也不借旧记录满足本次 write 要求；停止依赖本次有效记录的报告发布与退出步骤。

write 和 read 复用现有严格账本、字段闭集、项目家族锁与原子发布。调用方只传业务字段，不能拼追加 JSONL、填写 ts／commit 或把坏记录跳过。read 的有效空数组表示可选历史缺席，非零、坏 JSON、分支歧义和不可读均停止依赖步骤。当前分支无法确定时报告不能写入，不能把别的分支记录拿来充数。

仅当本次任务允许保存评审结果、已有准确相关 Plan 时执行共享报告；用户明确只读时保留展示，说明未写报告，不调用依赖写入完成的退出步骤。若本轮已选 Plan，收尾保持同一路径；确实需要 Plan 但尚未选择时按共享 skip 规则处理。普通问答没有 Plan 依赖且未携带准确相关 Plan 时，不为报告另搜一份计划。其他 Plan 的记录不混入当前 Plan 行；Codex 行沿通用报告的当前分支范围，不能宣称每条都针对这份 Plan。其他评审尚未执行、只完成部分或记录过期，按真实状态显示，不补造通过。

暂存报告正文后沿 `prepare-revision → replace-review-report → read-revision → publish-revision → read-published`，只更新报告，保留其他 Plan 节点及实际 CASE 链接。唯一的 `## PARAX REVIEW REPORT` 必须最后，具体表格、VERDICT 与未决结尾按共享合同。没有准确 Plan 就跳过报告及六项 Plan 退出检查；不能为显示 Codex 结果新建空 Plan。外部意见或两路一致不把缺失的工程评审、实现证据或发布准入变为完成。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| Claude 宿主、无 Plan 或上游只完成部分 | 独立运行相应模式 | 当前 Git 项目、真实输入 | 不补造上游产物或通过状态 |
| 非 Claude 宿主、非 Git、项目或运行根不明 | 说明并停止 | 构建排除及入口上下文检查 | 不启动嵌套入口或换目录继续 |
| 未安装、无认证来源 | 给出对应提示并停止 | 轻量存在性检查 | 不构建或发送业务提示，不读凭证内容 |
| 显式调用与自动开关关闭 | 本次显式请求可执行 | PARAX_CODEX_EXPLICIT=1 | 不更改持久开关，其他调用方仍受开关约束 |
| 默认模型有效缓存 | MODEL_OK 继续，MODEL_UNUSABLE 停止 | 状态、时间、修改时间均有效；已确认缺席的文件取 0 | 明示缓存，不说本轮已实测 |
| 无有效缓存、显式模型或缓存错误 | 有界实际探测 | 同一模型、只读、30 秒 | 不泄露配置；覆盖模型不污染默认缓存 |
| 模型探测成功／明确模型拒绝／不确定失败 | 继续／停止／告警继续 | MODEL_OK／MODEL_UNUSABLE／MODEL_PROBE_INCONCLUSIVE | 成功一小时、拒绝十五分钟、不确定不缓存 |
| 缓存保存失败、版本未知或已知问题版本 | 单独说明警告 | 保留实际探测结果 | 不伪装缓存成功，不用版本警告替代评审结果 |
| 明确模式、--xhigh 或模型覆盖 | 只执行对应模式一次 | 高／高／中默认，覆盖逐次传递 | 不暗中加深、换模型或多跑模式 |
| 裸调用有 diff、无 diff 有 Plan、两者均无 | 用途选择／Plan 咨询提议／询问问题 | 真实 diff 与共享 Plan 选择 | Git 错误不当空变化，不跨项目找计划 |
| 范围冲突、题意不明、选择取消／未答／不可交互 | 澄清或停止 | 宿主现有提问与回退规则 | 不代选，不执行未选择的业务模式；此前可能已发生有界模型预检 |
| 原生 Review | 使用原生范围，不带提示参数 | exec review、JSON、只读配置、实际 cwd | --base／--commit／--uncommitted 互斥，模型参数被准确传递 |
| 定制 Review | 边界、关注点、完整 diff | 普通 exec，stdin 数据 | 不同时向原生 Review 塞 scope 和 prompt；失败不发送空 diff |
| 基线不解析、diff 读取失败、材料无法完整取得 | 报告并停止 | 检查实际引用与命令退出 | 不退成 git diff HEAD，不声称没有问题 |
| 本次实际创建了临时提示或输出捕获文件 | 提示在 CLI 返回并保留结果后清理；Review 的输出捕获在记录后清理 | 只清理本次文件，保留仍需诊断的材料 | 不提前删除所需结果，不把提示与输出捕获当成同一清理阶段 |
| 只有 P2 的完整成功 Review | PASS | 顺序门禁 | 非零、终态失败和未完成不能进入此分支 |
| P0／P1、空答复、无标记或未完成 Review | FAIL | 识别两种严重度形式及终态 | 缺验证与真实缺陷分开；缺验证可记录零发现 |
| Challenge 完整或不完整 | 有效意见，或未完成说明与下一步建议 | 实际范围和事件 | 不完整不写 advisory 或依赖报告，不输出代码 PASS |
| Consult 指针缺席、有效、损坏或 I/O 错误 | 新建／询问／说明并清除后新建／保留并停止 | 同项目严格读取三字段记录 | 仅损坏或明确失效才清除，不把读取失败当损坏 |
| 有效指针分支不同 | 展示差异并等待选择 | 原分支、时间与当前上下文 | 不自动切分支或续接 |
| 新咨询是 Plan 评审 | 调用前选定并完整嵌入，给出既有评审项目 | 共享 skip、严格 body、真实源码引用 | 缺可选节点不伪造；坏 Plan 不忽略；普通文档不冒充正式 Plan |
| 新建或续接咨询 | 每份提示重申只读仓库边界 | 边界后分别为完整输入或增量 | 不执行安装材料指令，保留用户关注点 |
| 咨询成功、无合法编号或保存失败 | 答复与续接保存分开报告 | CODEX_SAVE_SESSION=1、合法真实编号、原子写与读回 | 不把旧编号或保存失败说成续接已保存 |
| 续接明确失效 | 清除已核实指针并新建一次 | 完整上下文重新准备 | 缺完整上下文就停止，不只发送旧增量 |
| 认证、模型拒绝、超时、断流或解析错误 | 保留有效指针，展示失败并给下一步建议后结束 | 真实错误、部分输出、超时记录与清理 | 不删除可恢复会话，不自动改认证或路由 |
| 部分输出、无输出、用量缺席 | partial／无答复／unknown | 分别读取答复、终态和用量 | 不补造结果或费用，不以 token 缺席单独断言断流 |
| 过程含安装文件访问或合法网页查询 | 前者提示偏离，后者按实际工作展示 | 区分仓库源码与外部安装材料 | 仓库本身的 skills 源码仍是合法目标 |
| Review 已有或没有同目标 /review | 综合建议后对照或跳过 | 真实交集、并集、位置和依据 | 不补跑评审凑表，不把一致当授权 |
| Consult 与已有理解存在分歧或没有已有判断 | 先说明有依据的分歧，再给综合建议；无依据不虚构 | 完整原文、已有判断和具体理由 | 不套用 Review 的发现对照表 |
| 超时经验或临时输入清理失败 | 单独报告 | 既有 Learn log，只清理本次文件 | 不改变模型调用的真实成败 |
| Review、完整有效且带 Plan 的其他模式、无 Plan 的其他模式 | fail/pass 记录、advisory 记录、无代码评审记录 | 既有 write，类型和字段不变 | 不为失败凑发现，不误记修复，不重复共享调用方的记录 |
| Challenge／Consult 失败或不完整 | 失败展示和下一步建议后结束，不写 advisory 或依赖报告 | 先部分输出、用量、超时经验和建议，再清理不再需要的捕获文件 | 不制造 clean 零发现记录，不借旧行满足本次退出检查 |
| write/read 失败或分支歧义 | 保留错误，停止依赖发布 | 共享严格账本 | 不消费部分行，不把坏文件当空历史 |
| 无准确 Plan 或用户限定只读 | 跳过 Plan 写入与依赖检查 | 保留真实结果展示 | 不建空 Plan，不声称报告已更新 |
| 有准确 Plan 且允许报告 | 共享报告与修订发布 | 同一路径、真实账本、CASE 链接 | 其他节点不变，报告唯一且最后 |
| 报告发布失败或退出检查失败 | 停止并保留诊断 | 共享修订及六项自查 | 不调用 ExitPlanMode 冒充收尾成功 |

## Alignment

参考根为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。骨架为“前言与基线 → 预检 → 三选一 → 模式执行和完整展示 → 各模式规定的建议与对照 → 记录和有 Plan 时的报告 → 退出检查”。差异按去掉人物角色视角、参考自身产品业务、用户不要的功能、同一机制的严格 TS 实现、已定自有业务、自有动态构建六类说明。

| Structure or Step | Reference | ParaX Contract | Basis |
|---|---|---|---|
| frontmatter、工具与描述 | name、version、description、triggers、voice-triggers、工具声明 | name、metadata.version、description、when_to_use、宿主工具声明 | 自有构建；描述直接表达三种职责 |
| 前言 | tier 3、PREAMBLE 一处 | tier 2、PREAMBLE 一处 | 自有动态构建 |
| 基线 | BASE_BRANCH_DETECT 一处，位于正文预检前 | 同一位置引用现有 BASE_BRANCH_DETECT | 相同业务时机，自有解析实现 |
| 分段 | SECTION_INDEX:codex 一处；SECTION:review-mode／challenge-mode／consult-mode 各一处 | 同名既有生成器与三个被动清单项；只读选中的模式 | 同一按需机制 |
| 可用性，主模板 :46–117 | binary、宿主、认证来源、模型预检、版本警告 | Claude 专属；同顺序的来源检查、短请求及非阻断版本提示 | TS 实现；宿主排除沿固定构建 |
| 可移植根，:121–134 | gstack-paths 的 PLAN_ROOT／TMP_ROOT | 当前项目、STATE／PROJECT、既有 tmp 与 Formal Plan | 已定产物目录和动态构建 |
| 路由，:138–172 | 明确模式、裸调用 diff／Plan／问题；高／高／中及 xhigh | 同一路由；Plan 只用本项目准确路径 | 同一机制、已定项目隔离 |
| 边界与建议，:176–208 | 文件系统边界、完整原文后主会话综合建议 | 安装材料与仓库源码区分；原文和主会话建议分开 | 同一职责，保留准确已有边界 |
| 原生／定制 Review，分段 :5–109 | 原生范围不能带 prompt；定制走 exec，返回后清理临时提示 | 原生 exec review 返回 JSON；定制普通 exec，同一提示清理时机 | 原生同一 ReviewTarget，TS 结构化捕获 |
| Review gate，分段 :116–140 | 非零、空答复、P0/P1、无标记均失败；只有 P2 可通过 | 同顺序，并检查真实完成事件 | 同一门禁的严格事件处理 |
| Review 收尾，分段 :164–203 | 综合建议、已有 /review 对照、codex-review、清理输出捕获 | 同顺序；对照仅在本模式执行；真实零发现的失败记录可保存 | 同一记录语义与严格 TS 读写 |
| Challenge，分段全文 | 基线变化、关注点、JSON、完成检查、原文和建议 | 同一只读对抗流程，失败如实保留 | 同一机制 |
| Consult，分段全文 | 指针选择、完整 Plan、增量续接、保存、原文、分歧与建议 | 项目指针、严格 Plan 快照、明确失效才清除；完整展示后先说明分歧再给建议 | 固定产物目录与严格失败分类 |
| 模型、联网和费用，主模板 :225–268 | 默认模型、显式覆盖、cached 搜索、真实 token | 同一 CLI 控制；未知费用明确未知 | TS 参数固定与真实结果 |
| PLAN_SELECTION_POLICY | 参考用散文发现及读取 | 本入口一处 skip，位于需要 Plan 材料或报告的首次选择点，之后复用路径 | 自有动态构建与正式 Plan 机制 |
| PLAN_FILE_REVIEW_REPORT、EXIT_PLAN_MODE_GATE | 各一处，模式结束后消费 | 各一处，调用既有通用版本；有准确 Plan 的有效 Challenge／Consult 用 advisory 完成所需账本步骤 | 已定公共报告合同及严格修订接口；advisory 不授予代码准入 |
| CODEX_WEB_SEARCH_FLAG | 主骨架和模式模板引用该生成占位 | TS 直接固定同义 CLI 参数 | 实现形式差异，不引入生成器 |
| 错误与超时经验，主模板 :272–312、probe :198–210 | 真实退出、时限、认证／模型提示、operational 经验 | 同一失败证据；认证状态由用户管理；既有 Learn log | 同一机制与用户权限边界 |
| 直接命令 | command -v、probe helpers、paths、git、mktemp、codex、Python JSON 解析、review-log/read、learnings-log | 既有 TS probe/detect/parse/run/resume、基线/slug、Plan reader/revision、review-log write/read、learning log、Git、私有暂存 | 固定部分用 TS，同一消费链 |

## Build and Runtime Wiring

源入口为 `skills/codex/SKILL.md.tmpl`，三个分段为 `skills/codex/sections/{review-mode,challenge-mode,consult-mode}.md.tmpl`；`manifest.json` 只登记 skill 及每项 id、file、title、自然语言 trigger。模式判断留在入口，manifest 不增加自动路由条件。Claude 生成入口和三份 `.md`；Codex 宿主沿固定排除规则不生成本 Skill。

直接占位完整集合为 PREAMBLE、BASE_BRANCH_DETECT、SECTION_INDEX:codex、三个 SECTION、PLAN_SELECTION_POLICY:skip、PLAN_FILE_REVIEW_REPORT、EXIT_PLAN_MODE_GATE。全部来自现有生成器；web 参数在 TS 内固定。分段使用方的注释和覆盖登记同步记录 codex，生成器行为不变。前言各节、宿主构建和其他 Skill 的动态生成继续按所链合同提供。

公共适配器继续服务规划外审、代码评审、Ship 等直接调用者；它们原有 run／resume 输入保持有效，不触发独立入口的模式提问、默认模型网络预检、指针覆盖或额外账本。图片生成仍走其专用既有调用，不作为本入口三种模式之一。合同实现时只同步真正涉及的参数解析、结果分类和直接消费，不把独立入口的 330／600 秒时限替换成所有调用方的时限。

## Verification

参考 `gstack/test/codex-hardening.test.ts:50–331、399–457、540–601` 的受控环境、假 Codex 可执行文件、真实参数与退出检查，并同时检查骨架及分段源／产物。认证使用隔离假数据，核对已配置与实际有效的区别、已知版本精确匹配、范围和 prompt 互斥、只读配置、内外时限及失败关闭。JSON 输入覆盖完整结束、终态失败、非终态警告、部分输出、空输出和真实用量形状。

模型可用性参考 `gstack/test/codex-model-probe.test.ts`，用假 CLI 核对实际调用次数、两个有效期、修改时间变化及不确定结果不缓存；`gstack/test/codex-resume-flag-semantics.test.ts` 使用真实 CLI help 核对公开参数，不调用模型。官方 `rust-v0.163.0` 的 exec `build_review_request`、prompts `review_request.rs` 和 JSONL 输出实现作为原生 ReviewTarget、范围及事件通道依据；不能用 help 或源码检查代替真实模式运行通过。

真实入口验证参考 `gstack/test/skill-e2e-workflow.test.ts:450–542` 的隔离仓库、已知 diff 和实际宿主调用方法，分别覆盖本合同三种模式、只加载对应分段、完整输出、真实终态及用户选择。该参考用例只走 Review，不能据此宣称 Challenge／Consult 已验证；`codex-e2e.test.ts` 的宿主加载场景也不是本入口三个模式的完整验收。超时、跳过或只写出测试文件均不算通过。

逐项覆盖 Branches；正式 Plan、账本和指针使用真实 writer／reader 的隔离往返，验证无 Plan、上游可选节点缺席、坏 Plan、报告唯一末尾、CASE 链接保留、失败关闭零发现、续接失败保留有效指针、其他适配器调用不覆盖指针。HOME、TMPDIR 及对应夹具状态隔离，不读取或复制真实认证；真实模型运行另行批准，按既定同版两轮完整通过验收，合同审查和接口查证不冒充产品测试。
