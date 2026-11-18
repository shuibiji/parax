# gen-review-adversarial-step

## Purpose

`scripts/resolvers/gen-review-adversarial-step.ts`：生成有效代码差异的对抗复核流程。

生成器无参数。运行生成的命令时，目标分支取前一步输出的 `BASE_BRANCH`，按一个 shell 参数传入。从仓库根目录探测和读取本次改动，一次 Git 比较同时取得文件变更记录和无颜色的内置补丁，不调用外部差异查看器。只要有文件变更记录，即使补丁没有增删行，也按有改动处理。有效差异包含分支提交、已暂存、未暂存和未跟踪文件：已跟踪改动从目标分支与 HEAD 的共同祖先比到当前工作树，只统计每个 diff hunk 内的新增和删除行，排除文件头，不漏掉以 ++ 或 -- 开头的真实内容；未跟踪文件另计全文行数。未跟踪的符号链接按 Git 记录的链接文本计行，复核时也只看链接本身，不打开目标文件。算不出共同祖先或读不到差异都不等于零差异。先读 Codex 开关并探测可用性，再执行各轮检查：Claude 子代理和 Codex 对抗检查各自独立审查同一份有效差异，互不传递对方或主评审的结论；Codex 结构化检查是同一来源的附加检查，不是第三票。Codex 宿主不生成这一步。

Claude 子代理和 Codex 对抗检查读同一份材料、看同一份有效差异。两路读取已跟踪改动的正文时都用 Git 内置补丁，材料开头写只读边界：Claude 那一路非测试、非 fixture 的源码读完整改动，测试和 fixture 只看改了哪些、覆盖什么，并在输出里写明是摘要阅读；Codex 对抗检查读完整差异和每个未跟踪文件的全文。复核方要找生产环境里会出错的地方：边界情况、竞态、安全漏洞、资源泄漏、失败路径、数据坏了却没有报错、悄悄算错的逻辑、吞掉错误的处理和把不可信输入当成可信数据使用的地方。两路对抗检查的最后一行都写 `Recommendation: <动作> because <具体发现或无需修改的理由>`。Claude 子代理的每条发现标 FIXABLE（知道怎么修）或 INVESTIGATE（要人判断）：FIXABLE 进入统一的 Fix-First 问题处置流程，INVESTIGATE 作为信息展示。Codex 对抗检查的输出原样展示，只作信息。

Codex 结构化检查用 Codex 自带的评审命令 `codex review --base <目标分支>`，在生成的步骤里直接调用，最多 9 分钟，使用缓存搜索。它覆盖分支提交和已暂存、未暂存的已跟踪改动，不含未跟踪文件；不附加提示，也不读两路共用的材料。退出码非零（含超时）或输出为空算检查失败；输出里有 `[P1]` 标记算发现 P1，这时问用户：A 现在调查并修（推荐），B 继续，评审照常完成；选 A 修完后重跑结构化检查核实。Ship 的项目测试遵循[项目测试设置](../../ship-doc.md#project-test-setting)：开启且获准时重跑，否则说明修复后未重跑项目测试。

综合按来源算，不按检查轮数：两路都提出的发现标 CONFIRMED，优先修；两路看法相反的标 DISAGREE，把两边的看法都列出来；只有一方提出的按那一路的规则处置。同一 Codex 的两轮检查不互相确认，只有一个来源时两个共识计数都为零。主评审自己的发现也一并列入综合：主评审、Claude 子代理、Codex 中不止一方提出的发现优先修，并分别列出只有主评审、只有 Claude 子代理、只有 Codex 提出的发现；两个共识计数仍只比较 Claude 子代理和 Codex。

记录：所有可用的检查都没有发现记 clean，任一轮有发现记 issues_found；来源只记实际取得可用结果的一方或双方，失败的尝试如实说明但不算来源；结构化检查完成时 gate 按有没有 P1 记 fail 或 pass；差异确定不到 200 行且用户没要求结构化复核时不执行，记 skipped，不论 Codex 是否可用；需要执行结构化检查而 Codex 关闭、不可用或检查失败时记 informational；所有检查都失败就不写记录。Claude 失败而 Codex 可用时照常使用 Codex 的结果。

## Artifacts

共用提示由调用本步骤的主会话用 Write 创建，目录为 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`，名称为 `adversarial-review-<unique>.md`。内容依次是只读边界、本次仓库与差异目标、两路各自的阅读范围、测试样本作为数据的规则、检查维度和 Recommendation 要求。仓库根目录、差异状态和已取得的共同祖先直接取自本次探测的输出。主会话准备本次材料后，Claude 按准确绝对路径读取，Codex 对抗检查通过 stdin 读取同一文件。启动 Codex 对抗检查时，将本次探测输出的仓库根目录作为 `REPO_ROOT` 传入；为空时由适配器使用当前目录。两路只读使用材料。材料缺失或不可读时按对应复核失败处理，不用旧材料代替本次目标；结构化检查按自身条件执行。所有尝试完成且证据保存后，由主会话删除本次提示；删除失败只报告，已完成结果保留。

结构化检查取不到仓库根目录或进不了该目录时，输出 `STRUCTURED_REVIEW: failed | exit: 1`，保留错误信息并以 1 退出，不启动 Codex。进入仓库后，在同一 tmp 目录通过 mktemp 创建 `codex-review-XXXXXXXX` 和 `codex-review-err-XXXXXXXX`，分别接收 stdout 和 stderr。同一命令块读取正文，结合退出码、非空输出和 P1 标记产生 `STRUCTURED_REVIEW: failed | exit: <code>` 或 `STRUCTURED_REVIEW: ok | has_p1: <true|false>`；失败时读取 stderr 末 20 行。主会话用这些真实结果按结构化检查规则形成 gate；临时输出处理后删除。

复核账本由 `parax-review-log.ts write` 保存到 `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<branch-key>-reviews.jsonl`，项目、分支文件名、时间和提交信息由现有工具确定。主会话提交 `type: adversarial-review`、`status`、`source`、`consensus_confirmed`、`consensus_disagree` 和 `gate`，取值按前述记录规则；工具负责写入、校验和回读，成功返回 `ledgerPath` 和 `records`。主会话据实际返回说明本次记录，后续读取方通过 `parax-review-log.ts read` 消费对应记录；写入或回读失败时保留已有复核结果和诊断，不宣称保存成功。目标变化时按新目标准备本次材料，只综合本轮实际完成的结果；部分完成按已有来源降级规则处理。

## Flow

```text
Codex 宿主 → 不生成这一步
Claude 宿主：
探测差异 → 在仓库根目录从目标分支与 HEAD 的共同祖先比到当前工作树：hunk 内新增/删除行＋未跟踪全文行数（符号链接计链接文本）；文件头不计，++/-- 内容照计；输出状态、行数、仓库根目录及已取得的共同祖先供本轮使用
         → 无差异 → 不派发不记账
         → 无法解析（算不出共同祖先或读不到差异）→ 执行所有可用的复核步骤；真实有差异 → 前两轮检查，>=200 或用户要求加第三轮
读 Codex 开关／probe → 主会话用 Write 创建本次 tmp/adversarial-review-<unique>.md 并保留绝对路径 → Claude 按路径、可用的 Codex 对抗检查按 stdin 独立读取，不带 Claude 或主评审的结论
共用材料缺失或不可读 → 按对应复核失败处理，结构化检查仍按自身条件执行
结构化检查 → 不到 200 行且用户没要求：不执行，skipped（不论 Codex 是否可用）；需要执行：Codex 关闭、不可用或无法进入仓库根目录时记 informational；进入仓库后分配本次 tmp 目录的 stdout/stderr 文件，直接调用 codex review --base <目标分支>（不含未跟踪文件，不带提示）→ 读取输出和状态，处理后删除临时输出 → 退出码非零或无输出 informational；有 [P1] fail → 问用户修或继续，修完重跑结构化检查，Ship 按本轮设置和权限处理项目测试；无 [P1] pass
所有尝试结束 → 按来源而不是检查轮数综合，主评审的发现也列入 → 两路都提出的 CONFIRMED 优先修；看法相反的 DISAGREE 列出两边看法；不止一个来源提出的优先修
发现 → Claude 的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 作为信息展示；Codex 对抗检查输出原样展示，只作信息
有可用结果 → 通过 write 写记录：都没发现 clean，任一轮有发现 issues_found，来源只记取得可用结果的 → 成功使用返回的 ledgerPath/records，后续通过 read 消费；写入或回读失败保留结果和诊断，不称保存成功；全失败 → 展示 unavailable、不写记录
目标变化 → 按新目标准备本次材料；部分完成 → 只综合本轮实际完成的来源
保存复核证据后删除本次生成的提示文件；删除失败只报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 不生成这一步 | 宿主配置屏蔽 REVIEW_ADVERSARIAL_STEP | Codex 输出不含这一步 |
| 两路独立 | Claude 子代理和 Codex 对抗检查各自审查同一份有效差异 | 给两路的材料都不含对方输出或主评审结论 | 提示内容核对 |
| 共用提示 | 主会话准备本次材料，两路只读消费；缺失或不可读按对应复核失败处理 | Write 创建 tmp 下的 adversarial-review-<unique>.md；Claude 按绝对路径、Codex 按 stdin 读取 | 目录命名、内容顺序和两路消费规则 |
| 已跟踪文本行数 | hunk 内按实际新增和删除计数，不把 ++/-- 代码当文件头 | 生成的统计指令只数 hunk 内的新增和删除行 | 隔离 Git 中 50/200 行反例，执行生成 Bash 并对照 numstat |
| 无差异 | 用户强制也不派发 | `baseState` 为 `no-diff` | 规则和脚本测试 |
| 工作树或分支差异 | 从仓库根目录比到当前工作树，按实际规模计数 | 未跟踪文件计入，符号链接只计链接文本；200 行阈值 | 从子目录启动核对全仓改动，并比较同一链接暂存前后的行数 |
| 无法解析 | 算不出共同祖先或读不到差异，不能返回无问题 | 执行所有可用的复核步骤和 review-integrity | 失败规则 |
| Codex 关闭或失败 | 保留可用 Claude | 开关先于各轮检查读取，同时影响第二、三轮 | 降级分支 |
| Claude 失败 | 照常使用可用的 Codex 结果 | 单一来源 | 降级分支 |
| 发现处置 | Claude 的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 只展示；Codex 对抗检查输出原样展示，只作信息 | Claude 每条发现带分类；两路末行都给 Recommendation，理由可以是具体发现或无需修改 | 分类与去向 |
| P1 关卡 | 问用户：调查并修（推荐）或继续 | 选修复则重跑结构化检查；Ship 的项目测试按既有设置与权限处理 | 关卡选项与复查 |
| 结构化检查范围 | Codex 自带评审对目标分支：分支提交和已跟踪的未提交改动，不含未跟踪文件；不附加提示，不读共用材料 | 生成步骤直接调用 `codex review --base <目标分支>`，最多 9 分钟，缓存搜索 | 用假 codex 执行生成命令，核对参数里没有提示 |
| 结构化结果 | 退出码、输出和 `[P1]` 标记联合判断 | 完成时按有无 `[P1]` 记 fail/pass；不到 200 行且用户没要求时不执行，记 skipped，不论 Codex 是否可用；需要执行而 Codex 关闭、不可用，或退出码非零、超时、无输出时记 informational | 用假 codex 执行生成命令：有 P1、无 P1、失败，以及没有超时工具时挂起到时终止 |
| 临时结构化输出 | 本次命令写 stdout/stderr，主会话按真实输出和状态判断；处理后删除 | 同一 tmp 目录下的 codex-review-XXXXXXXX、codex-review-err-XXXXXXXX；失败读取错误末 20 行 | 生成命令及模拟 Codex 输出 |
| 提示清理 | 所有尝试结束且证据已保存后删除；失败只报告并保留结果 | 主会话清理本次准确路径 | 清理时机规则 |
| 目标变化或部分完成 | 使用本次目标和实际完成结果 | 新目标重新准备材料，部分来源沿已有降级规则 | 本次输入及来源规则 |
| 账本写读 | 工具保存项目当前分支账本，主会话只据真实返回说明保存成功 | write 接收 type 及记录语义字段，工具写入校验回读后返回 ledgerPath/records，后续通过 read 消费；失败保留结果和诊断 | 字段及既有 writer/reader 接口核对 |
| 综合与记录 | 同一 Codex 的两轮检查不互相确认 | 两路都提出的 CONFIRMED 优先修，看法相反的 DISAGREE 列出两边看法；主评审的发现也列入综合，不止一个来源提出的优先修，共识计数只比两路；都没发现 clean、有发现 issues_found；来源只记取得可用结果的；没有可用结果时不写记录；只有一个来源时共识计数为零 | 来源和状态规则 |

## Dependencies

Git 差异与未跟踪清单；parax-config.ts、parax-codex.ts（可用性探测和对抗检查）、parax-review-log.ts；Codex CLI 的 review 命令；Codex 宿主配置的屏蔽名单。

## Tests

test/gen-review-adversarial-step.test.ts（含用模拟 codex 执行结构化检查命令、真跑差异规模统计、未跟踪清单读取失败及含空格路径的命令参数和 stdin）、test/adversarial-step-resolver.test.ts。生成文字断言只验证输出规则；模拟程序只验证生成命令，不证明模型遵循或真实后端成功。这些测试不调用模型，也不派发代理。
