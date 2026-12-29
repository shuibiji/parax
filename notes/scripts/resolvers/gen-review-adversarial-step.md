# gen-review-adversarial-step

## Purpose

`scripts/resolvers/gen-review-adversarial-step.ts`：生成有效代码差异的对抗复核流程。

生成器按当前宿主生成，review 和 ship 通过各自的 `adversarial` 分段消费。外审先用 `parax-agent.ts --host <host> preflight` 探测，直调才执行 `run challenge --agent "$REVIEW_AGENT"`，受管第二轮交给父控。两种方式沿用[唯一目标和本家派发规则](gen-planning-voice-protocol.md#purpose)。探测使用父流程最终选定的目标分支，包括 Review 选用的 `status.base`。仅在获准读取全仓时运行全仓探测，先用 `refs/remotes/origin/<base>` 与 HEAD 求共同祖先，失败再试 `refs/heads/<base>`。输出仓库根目录 `REPO_ROOT`、共同祖先 `DIFF_BASE`、本次比较引用 `DIFF_BASE_REF`、状态和行数。两次都失败时保留本地引用和最后一次 Git 诊断。

限定路径时沿用父流程的根目录、基点和授权范围内的差异证据，按该范围计数，列明未审范围。两路提示和第二轮补充材料都保留原授权路径，取材命令限定到这些路径。结构化检查需要全仓读取授权，路径受限时不执行，原本需要执行的 Codex 检查记 `informational`。

全仓探测在仓库根目录用 `git diff --numstat` 比较共同祖先和当前工作树，累加已跟踪文件的增删行数。用 Git 的未跟踪清单逐个统计新增行，符号链接按一行计，不打开目标。`git ls-files` 成功后追加一条空记录，读到它才算清单完整。文件有变动且行数为零时照常复核。无差异时直接结束；共同祖先、统计或清单读取失败时规模未知，按大差异执行可用检查并报告未读范围。其余情况先读外审开关 `external_reviews`，成功得到 `enabled` 才探测可用性。保存 JSON 的 `agent` 为 `REVIEW_AGENT`，仅 `exitCode === 0` 可用。挑战不覆盖模型和档位，署名 `<AGENT> ADVERSARIAL REVIEW:` 取目标名的大写形式。开关读取失败时报告实际错误，继续本家子代理复核。

本家子代理和外部目标对抗检查独立读取同一份材料，材料开头使用[共用文件系统边界](./gen-planning-voice-protocol.md#purpose)。两路从仓库根目录审查已跟踪差异及未跟踪路径，报告读取错误。遇到未跟踪的符号链接时只读链接文本。本家子代理按项目测试目录、fixture 目录和命名习惯分组：用 Git 排除测试和 fixture 后读完整源码补丁，对测试和 fixture 用对应路径的 `--stat` 摘要。未跟踪源码读全文，未跟踪测试和 fixture 只看路径和大小，在结果中列明摘要范围。外部目标对抗检查读完整补丁和未跟踪文件，包括测试和 fixture。

两路检查生产环境里的边界情况、竞态、安全漏洞、资源泄漏、失败路径、静默的数据损坏或计算错误、吞掉的错误，以及对不可信输入的误用。结尾写 `Recommendation: <动作> because <具体发现或无需修改的理由>`。本家子代理的 FIXABLE 进入 Fix-First，INVESTIGATE 仅展示。直调须命令成功、`status:"ok"` 且 `agent_text` 非空；受管第二轮须父控确认原生调用成功，并从日志中读到非空回答。意见原样展示。直调失败时报告实际退出码及原因或诊断，无 JSON 时使用标准错误，其他检查照常进行。受管调用的阻断和恢复由父控处理。

只有获准读取全仓且选定目标为可用的 Codex 时才按规模或用户要求执行结构化检查。第二轮已返回 `auth_failed` 或 `unavailable` 时，不再调用 Codex；第三轮原本需要执行时记 `informational`。目标为 Claude 或 AGY 时保留完整的第二轮 challenge，结构化门禁记 `gate: skipped`。Codex 结构化检查用 Codex 自带的评审命令 `codex review --base "$DIFF_BASE_REF"`，在生成的步骤里直接调用，用 `-c 'sandbox_mode="read-only"'` 指定只读沙箱，最多 9 分钟，使用缓存搜索。它覆盖分支提交和已暂存、未暂存的已跟踪改动，不含未跟踪文件；不附加提示，也不读两路共用的材料。退出码非零（含超时）或输出为空算检查失败；检查成功时，输出含 `[P0]`、`[P1]`、`P0:` 或 `P1:` 就记 `has_p1: true`。冒号格式须位于行首，或紧跟在字母、数字、下划线以外的字符后。其余输出记 `has_p1: false`。命中时沿用对同一发现仍适用的决定，只读或超出文件范围的发现报告为未修复。授权范围内仍需决定时才问：A 现在调查并修（推荐），B 继续。选 A 后修复获准的发现；Ship 先按已有授权运行验证修复所需的测试。随后重跑结构化检查，以新结果更新 gate。选 B 保留未修复的发现和失败的 gate，进入最终裁定。

综合按来源算，不按检查轮数：两路都提出的发现标 CONFIRMED，优先处置；两路看法相反的标 DISAGREE，把两边的看法都列出来；只有一方提出的按那一路的规则处置。同一 Codex 的两轮检查不互相确认，只有一个来源时两个共识计数都为零。主评审自己的发现也一并列入综合：主评审、本家子代理、外部目标中不止一方提出的发现优先处置；沿用已有决定和本轮授权，不因多方都发现了同一问题再次提问或擅自修复。分别列出只有主评审、只有本家子代理、只有外部目标提出的发现；两个共识计数仍只比较本家子代理和外部目标。

记录：所有可用的检查都没有发现记 clean，任一轮有发现记 issues_found；来源只记实际审过改动并给出可用意见的一方或双方。只返回读取失败的诊断时保留 review-integrity，该路不计来源；读取错误不计代码发现或共识，其他轮次实际审过的改动照常计入。本次同一目标的清单或结构化结果明确显示没有已跟踪改动可审时，照报其范围内的 gate，这一轮不计来源；第二轮有可用意见仍计外部目标。仅有结构化检查可用时，说明该轮未审未跟踪文件。失败的尝试如实说明；结构化检查完成时，`has_p1: true` 记 fail，`has_p1: false` 记 pass；差异确定不到 200 行且用户没要求结构化复核时不执行，记 skipped，不论 Codex 是否可用；需要执行结构化检查而缺少全仓读取授权、外审关闭、Codex 不可用或检查失败时记 informational；没有可用的复核意见就不写记录。本家子代理失败而外部目标可用时照常使用外部目标的结果。

## Artifacts

共用材料由主会话用宿主的文件编辑器写入 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/adversarial-review-<unique>.md`。依次写明只读边界、本次仓库与差异目标、两路阅读范围、测试样本只作数据、检查维度和 Recommendation 要求。材料中不带主评审、清单或另一方的结论。本家子代理按绝对路径实读，直调的外部目标对抗检查从 stdin 读取共用材料或下述第二轮专用副本；传入本次 `REPO_ROOT`，为空时由适配器使用当前目录。材料读写失败只影响使用它的检查。目标改变时准备新材料，所有尝试完成并记录证据后删除本次文件，清理失败只报告。

直调 Codex 使用共用提示。直调 Claude、AGY 及所有受管外审均由父流程准备第二轮专用副本，用授权范围内的完整补丁、未跟踪清单和链接文本替换取材命令。未跟踪普通文件在受管时附上全文，直调时只交获准路径供目标阅读全文。第一轮沿用原提示，测试与样本限读摘要。直调在记录结果后删除副本。

受管单阶段的 `review` 和 `ship` 仅在第二轮外审可用且提示已保存时交接。主步跳过直接调用，将第二轮提示的绝对路径作为 `reviewPath`，连同本次事件写入 `receiptPath`，保留提示并退出释放槽位。受管目标均使用带补丁的专用副本，不执行命令。Ship 省略 `checkpoint`（含 `kind:"qa"`）和 `body`。原生调用失败或空答时，父控阻断任务，不交付本轮 `reviewLog`。成功续步时，从父控的 `reviewLog` 提取实际回答（Codex 最终 `agent_message` 的正文、Claude 的 `result` 或 AGY 的 `response`），不按适配器 JSON 解析，不重跑。回答不可用时只报告回答中的实际诊断，标记 `[external-unavailable]` 并继续处理其他结果。记录结果后才清理副本，回执省略 `reviewPath`，只交新增事件。第三轮仍按原条件执行结构化检查。

Codex 宿主固定 `gate: skipped`，不生成结构化命令。Claude 和 AGY 宿主仅在 `REVIEW_AGENT = codex` 且满足上述执行条件时使用结构化命令。把预检回执的 `model`、`effort` 分别存入 `REVIEW_MODEL`、`REVIEW_EFFORT`，`null` 留空。基础数组为 `codex review --base "$DIFF_BASE_REF" -c 'web_search="cached"' -c 'sandbox_mode="read-only"'`。只为非空值依次追加 `-c` 和 `model="<M>"`、`-c` 和 `model_reasoning_effort="<E>"`。值由 `jq` 编为带引号的字符串，不用 `--model`。四种组合遵守[复核路由](../../config-doc.md#review-routing)。

结构化检查在新 shell 中使用探测交出的 `DIFF_BASE_REF` 和 `REPO_ROOT`。执行命令前按探测顺序将 `$HOME/.local/bin`、`$HOME/.codex/bin` 加到 PATH 开头。根目录为空时重新定位，取不到或进不去就报 `STRUCTURED_REVIEW: failed | exit: 1`，不启动 Codex。在同一 tmp 目录用 mktemp 创建标准输出文件，标准错误写入其 `.err` 文件；准备失败时报告实际退出码。超时工具优先用 `gtimeout`，其次用 `timeout`，均缺失时用后台计时终止复核。上限 540 秒，超时记 124，提前结束保留 CLI 退出码。输出正文后另起一行写 `STRUCTURED_REVIEW: failed | exit: <code>` 或 `STRUCTURED_REVIEW: ok | has_p1: <true|false>`，失败时附标准错误末 20 行。处理后删除临时输出。

复核账本由 `parax-review-log.ts write` 按 `project_id` 保存到 `parax.db:parax_reviews`，项目、分支原名、时间和提交信息由现有工具确定。`<agent>` 取预检目标名（`codex`、`claude`、`agy`），无回执时省略 `agent`。主会话提交 `type: adversarial-review`、`status`、`host`、`agent`、`source`、`consensus_confirmed`、`consensus_disagree` 和 `gate`。双方均有可用意见时，`source` 写 `<agent>+subagent`；仅本家子代理有可用意见写 `subagent-only`，仅外部目标有可用意见写 `<agent>-only`。双方均无可用意见时只在报告中展示 `unavailable`，不写账本。其余字段按前述记录规则填写。工具负责写入、校验和回读，成功返回 `ledgerPath` 和 `records`。主会话据实际返回说明本次记录，后续读取方通过 `parax-review-log.ts read` 消费对应记录；写入或回读失败时保留已有复核结果和诊断，不宣称保存成功。目标变化时按新目标准备本次材料，只综合本轮实际完成的结果；部分完成按已有来源降级规则处理。

## Flow

```text
三家宿主 → 本家子代理＋唯一外部目标
探测差异 → 限定路径时复用父流程的授权差异，按范围取材，报告未审范围；原需执行的 Codex 结构化检查记 informational
         → 获准读取全仓时使用父流程选定目标，优先比较远端引用，失败再用本地引用；输出根目录、共同祖先、比较引用、状态和行数
         → 无差异 → 不派发不记账
         → 规模未知 → 报告实际诊断，执行所有可用检查，说明未读范围
         → 规模已知且有差异 → 前两轮检查；达到 200 行或用户要求时加第三轮
读外审开关 `external_reviews` → enabled 才 preflight，保存 agent、model 和 effort；disabled 或读取失败只跳过外部目标，失败报告实际诊断 → 主会话用宿主的文件编辑器创建本次 tmp/adversarial-review-<unique>.md 并保留绝对路径 → 本家子代理按路径、可用的外部目标对抗检查按直调或受管交接方式独立读取（直调 Claude、AGY 和全部受管目标用第二轮专用副本），不带本家子代理或主评审的结论
共用材料缺失或不可读 → 按对应复核失败处理，结构化检查仍按自身条件执行
结构化检查 → 选中 Claude 或 AGY：skipped；选中 Codex → 有可读改动、实测少于 200 行且用户未要求结构化检查：不执行，skipped（不论 Codex 是否可用）；需要执行：外审关闭、开关读取失败、Codex 不可用或无法进入本次仓库根目录时记 informational；进入仓库后分配本次 tmp 目录的 stdout/stderr 文件，准备失败只结束本轮；成功才在只读沙箱调用 codex review --base "$DIFF_BASE_REF"（不含未跟踪文件，不带提示）→ 读取输出和状态，处理后删除临时输出 → 退出码非零或无输出 informational；has_p1: true 记 fail → 沿用已有决定，越界只报告，范围内尚待决定才问修或继续；选继续保留发现和 fail，选修复后 Ship 先按已有授权运行验证修复所需的测试，再重跑结构化检查；has_p1: false 记 pass
所有尝试结束 → 按实际审过改动的模型来源综合，主评审的发现也列入 → 两路都提出的 CONFIRMED 优先处置；看法相反的 DISAGREE 列出两边看法；不止一个来源提出的优先处置，沿用原授权和决定
发现 → 本家子代理的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 作为信息展示；外部目标对抗检查输出原样展示，只作信息
有可用结果 → 通过 write 写记录：都没发现 clean，任一轮有发现 issues_found，来源只记实际审过相应改动的，只回读取失败的诊断不计来源或共识；当前清单或结构化结果明确没有已跟踪改动，只报其 gate → 成功使用返回的 ledgerPath/records，后续通过 read 消费；写入或回读失败保留结果和诊断，不称保存成功；无可用意见 → 展示 unavailable、不写记录
目标变化 → 准备新材料；部分完成 → 只综合本轮可用结果；仅第三轮有效时说明该轮未审未跟踪文件
保存复核证据后删除本次生成的提示文件；删除失败只报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 三家宿主 | 本家全新子代理和外部目标独立检查 | 只有选定且可用的 Codex 支持第三步，其他目标保留挑战、记 skipped | 三家命令与来源 |
| 两路独立 | 本家子代理和外部目标对抗检查各自审查同一份有效差异 | 给两路的材料都不含对方输出或主评审结论；直调 Claude、AGY 和全部受管目标用带完整授权证据的专用副本，副本只交第二轮 | 提示内容核对 |
| 读取受限 | 复用授权范围内的差异，列明未审范围 | 两路提示和补充材料只交获准路径；需要全仓的结构化检查停在授权边界 | 核对探测、共用提示、第二轮和门禁条件 |
| 受管第二轮 | 提示保存后交接，续步读取实际回答 | `receiptPath` 交 `reviewPath`，续步消费 `reviewLog`，不重复派发 | 三家宿主核对专用副本、Ship 省略字段和清理时序 |
| 共用提示 | 主会话准备本次材料，两路只读消费；缺失或不可读按对应复核失败处理 | 用宿主的文件编辑器创建 tmp 下的 adversarial-review-<unique>.md；本家子代理按绝对路径、直接调用时外部目标按 stdin 读取 | 目录命名、内容顺序和两路消费规则 |
| 已跟踪行数 | 累加 Git 报出的新增和删除行数 | 读取 `git diff --numstat`；有记录且行数为零仍按有改动处理 | 隔离 Git 中的空文件、50 行和 200 行改动 |
| 未跟踪行数 | 符号链接计一行，其余路径按 Git 新增行数统计 | 读到清单末尾的空记录才采用总数 | 目录软链、失效软链、完整清单与中途失败的清单 |
| 无差异 | 用户强制也不派发 | `baseState` 为 `no-diff` | 规则和脚本测试 |
| 工作树或分支差异 | 从仓库根目录比到当前工作树 | 合计已跟踪与未跟踪变更行数 | 从子目录运行探测，核对分支、暂存区和未跟踪文件 |
| 规模未知 | 报告错误并运行可用检查 | 共同祖先、统计或未跟踪清单读取失败时记 unresolvable | 基点缺失、清单失败及文件读错 |
| 外部目标关闭或失败 | 保留可用本家子代理 | 成功读到 enabled 才探测；开关读取失败、探测或直调失败时说明实际原因，继续独立工作；受管调用失败由父控阻断并处理恢复 | 降级分支和开关顺序 |
| 本家子代理失败 | 照常使用可用的外部目标结果 | 单一来源 | 降级分支 |
| 发现处置 | 本家子代理的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 只展示；外部目标对抗检查输出原样展示，只作信息 | 本家子代理每条发现带分类；两路末行都给 Recommendation，理由可以是具体发现或无需修改 | 分类与去向 |
| 高优先级关卡 | 沿用已有决定，只读或越界报告未修复；有授权且需新决定时问修或继续 | 选继续保留发现和 fail；选修复时 Ship 先按已有授权运行验证修复所需的测试，再重跑结构化检查 | 关卡选项与复查 |
| 结构化检查范围 | Codex 自带评审对目标分支：分支提交和已跟踪的未提交改动，不含未跟踪文件；不附加提示，不读共用材料 | 生成步骤直接调用 `codex review --base "$DIFF_BASE_REF"`，使用只读沙箱和缓存搜索，最多 9 分钟 | 用假 codex 执行生成命令，核对实际引用、只读沙箱、缓存搜索、四种手选组合和无提示参数 |
| 结构化结果 | 选中 Codex 时按退出码、输出和高优先级标记联合判断 | 完成时按 `has_p1` 记 fail/pass；有可读改动、实测少于 200 行且用户未要求结构化检查时不执行，记 skipped，不论 Codex 是否可用；需要执行时，若外审关闭、Codex 不可用，或命令退出码非零、超时、无输出，则记 informational | 用假 codex 执行生成命令：四种高优先级标记、较低优先级标记和标识符内的冒号格式，以及失败和缺少超时工具时的超时 |
| 临时结构化输出 | 依据本次 stdout、stderr 和退出码判断 | 在 tmp 下分配本次输出，失败取 stderr 末 20 行，处理后删除 | 用假 Codex 核对输出和失败状态 |
| 提示清理 | 所有尝试结束且证据已保存后删除；失败只报告并保留结果 | 主会话清理本次准确路径 | 清理时机规则 |
| 目标变化或部分完成 | 使用本次目标和实际完成结果 | 新目标重新准备材料，仅第三轮可用时说明未审未跟踪文件 | 本次目标与未审范围的生成规则 |
| 账本写读 | 工具保存项目当前分支账本，主会话只据真实返回说明保存成功 | write 接收 type 及记录语义字段，工具写入校验回读后返回 ledgerPath/records，后续通过 read 消费；失败保留结果和诊断 | 字段及既有 writer/reader 接口核对 |
| 综合与记录 | 同一 Codex 的两轮检查不互相确认 | 两路都提出的 CONFIRMED 优先处置，看法相反的 DISAGREE 列出两边看法；主评审的发现也列入综合，不止一个来源提出的优先处置，沿用原授权和决定，共识计数只比两路；都没发现 clean、有发现 issues_found；清单或结果明确显示结构化范围无改动时不计该轮来源；没有可用意见时不写记录；只有一个来源时共识计数为零 | 来源和状态规则 |

## Dependencies

Git 差异与未跟踪清单；parax-config.ts（external_reviews）、parax-agent.ts（可用性探测和对抗检查）、parax-review-log.ts；Codex CLI 的 review 命令。

## Tests

[生成命令测试](../../../test/gen-review-adversarial-step.test.ts)在隔离 Git 仓库核对规模、远端与本地引用的选择和传参、清单失败、超时、带空格的路径、stdin 和台账字段。[分流测试](../../../test/adversarial-step-resolver.test.ts)核对生成的状态、来源与处置规则。

[Review 双声测试](../../../test/skill-e2e-review-dual-voice.test.ts)覆盖 pipeline 和 standalone 的两路读取与主审综合；[Ship 子任务测试](../../../test/skill-e2e-ship-subagent-steps.test.ts)覆盖 Step 11 的复核与记账。两套均为付费 E2E，未获批准不运行。
