# gen-review-adversarial-step

## Purpose

`scripts/resolvers/gen-review-adversarial-step.ts`：生成有效代码差异的对抗复核流程。

无参数。有效差异包含分支提交、已暂存、未暂存和未跟踪文件：已跟踪改动从目标分支与 HEAD 的共同祖先比到当前工作树，只统计每个 diff hunk 内的新增和删除行，排除文件头，不漏掉以 ++ 或 -- 开头的真实内容；未跟踪文件另计全文行数。算不出共同祖先或读不到差异都不等于零差异。先读 Codex 开关并探测可用性，再执行各轮检查：Claude 子代理和 Codex 对抗检查各自独立审查同一份有效差异，互不传递对方或主评审的结论；Codex 结构化检查是同一来源的附加检查，不是第三票。Codex 宿主不生成这一步。

Claude 子代理和 Codex 对抗检查读同一份材料、看同一份有效差异，材料开头写只读边界：Claude 那一路非测试、非 fixture 的源码读完整改动，测试和 fixture 只看改了哪些、覆盖什么，并在输出里写明是摘要阅读；Codex 对抗检查读完整差异和每个未跟踪文件的全文。复核方要找生产环境里会出错的地方：边界情况、竞态、安全漏洞、资源泄漏、失败路径、数据坏了却没有报错、悄悄算错的逻辑、吞掉错误的处理和把不可信输入当成可信数据使用的地方。两路对抗检查的最后一行都写 `Recommendation: <动作> because <具体发现或无需修改的理由>`。Claude 子代理的每条发现标 FIXABLE（知道怎么修）或 INVESTIGATE（要人判断）：FIXABLE 进入统一的 Fix-First 问题处置流程，INVESTIGATE 作为信息展示。Codex 对抗检查的输出原样展示，只作信息。

Codex 结构化检查用 Codex 自带的评审命令 `codex review --base <目标分支>`，在生成的步骤里直接调用，最多 9 分钟，使用缓存搜索。它覆盖分支提交和已暂存、未暂存的已跟踪改动，不含未跟踪文件；不附加提示，也不读两路共用的材料。退出码非零（含超时）或输出为空算检查失败；输出里有 `[P1]` 标记算发现 P1，这时问用户：A 现在调查并修（推荐），B 继续，评审照常完成；选 A 修完后重跑结构化检查核实，Ship 里还要重跑测试。

综合按来源算，不按检查轮数：两路都提出的发现标 CONFIRMED，优先修；两路看法相反的标 DISAGREE，把两边的看法都列出来；只有一方提出的按那一路的规则处置。同一 Codex 的两轮检查不互相确认，只有一个来源时两个共识计数都为零。主评审自己的发现也一并列入综合：主评审、Claude 子代理、Codex 中不止一方提出的发现优先修，并分别列出只有主评审、只有 Claude 子代理、只有 Codex 提出的发现；两个共识计数仍只比较 Claude 子代理和 Codex。

记录：所有可用的检查都没有发现记 clean，任一轮有发现记 issues_found；来源只记实际取得可用结果的一方或双方，失败的尝试如实说明但不算来源；结构化检查完成时 gate 按有没有 P1 记 fail 或 pass；差异确定不到 200 行且用户没要求结构化复核时不执行，记 skipped，不论 Codex 是否可用；需要执行结构化检查而 Codex 关闭、不可用或检查失败时记 informational；所有检查都失败就不写记录。Claude 失败而 Codex 可用时照常使用 Codex 的结果。

## Flow

```text
Codex 宿主 → 不生成这一步
Claude 宿主：
探测差异 → 从目标分支与 HEAD 的共同祖先比到当前工作树：hunk 内新增/删除行＋未跟踪全文行数；文件头不计，++/-- 内容照计
         → 无差异 → 不派发不记账
         → 无法解析（算不出共同祖先或读不到差异）→ 执行所有可用的复核步骤；真实有差异 → 前两轮检查，>=200 或用户要求加第三轮
读 Codex 开关／probe → 写两路共用的完整材料 → Claude 子代理独立审查；Codex 可用时对抗检查独立审查，不带 Claude 或主评审的结论
结构化检查 → 不到 200 行且用户没要求：不执行，skipped（不论 Codex 是否可用）；需要执行：Codex 关闭、不可用 informational；否则直接调用 codex review --base <目标分支>（不含未跟踪文件，不带提示）→ 退出码非零或无输出 informational；有 [P1] fail → 问用户修或继续，修完重跑结构化检查；无 [P1] pass
所有尝试结束 → 按来源而不是检查轮数综合，主评审的发现也列入 → 两路都提出的 CONFIRMED 优先修；看法相反的 DISAGREE 列出两边看法；不止一个来源提出的优先修
发现 → Claude 的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 作为信息展示；Codex 对抗检查输出原样展示，只作信息
有可用结果 → 写记录：都没发现 clean，任一轮有发现 issues_found，来源只记取得可用结果的；全失败 → 展示 unavailable、不写记录
保存复核证据后删除本次生成的提示文件；删除失败只报告
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 不生成这一步 | 宿主配置屏蔽 REVIEW_ADVERSARIAL_STEP | Codex 输出不含这一步 |
| 两路独立 | Claude 子代理和 Codex 对抗检查各自审查同一份有效差异 | 给两路的材料都不含对方输出或主评审结论 | 提示内容核对 |
| 已跟踪文本行数 | hunk 内按实际新增和删除计数，不把 ++/-- 代码当文件头 | 生成的统计指令只数 hunk 内的新增和删除行 | 隔离 Git 中 50/200 行反例，执行生成 Bash 并对照 numstat |
| 无差异 | 用户强制也不派发 | `baseState` 为 `no-diff` | 规则和现有脚本测试 |
| 工作树或分支差异 | 从共同祖先比到当前工作树，按实际规模计数 | 未跟踪计入；200 行阈值 | 生成 Bash 与门槛 |
| 无法解析 | 算不出共同祖先或读不到差异，不能返回无问题 | 执行所有可用的复核步骤和 review-integrity | 失败规则 |
| Codex 关闭或失败 | 保留可用 Claude | 开关先于各轮检查读取，同时影响第二、三轮 | 降级分支 |
| Claude 失败 | 照常使用可用的 Codex 结果 | 单一来源 | 降级分支 |
| 发现处置 | Claude 的 FIXABLE 进统一的 Fix-First 问题处置流程，INVESTIGATE 只展示；Codex 对抗检查输出原样展示，只作信息 | Claude 每条发现带分类；两路末行都给 Recommendation，理由可以是具体发现或无需修改 | 分类与去向 |
| P1 关卡 | 问用户：调查并修（推荐）或继续 | 选修复则修完重跑结构化检查，Ship 还重跑测试 | 关卡选项与复查 |
| 结构化检查范围 | Codex 自带评审对目标分支：分支提交和已跟踪的未提交改动，不含未跟踪文件；不附加提示，不读共用材料 | 生成步骤直接调用 `codex review --base <目标分支>`，最多 9 分钟，缓存搜索 | 用假 codex 执行生成命令，核对参数里没有提示 |
| 结构化结果 | 退出码、输出和 `[P1]` 标记联合判断 | 完成时按有无 `[P1]` 记 fail/pass；不到 200 行且用户没要求时不执行，记 skipped，不论 Codex 是否可用；需要执行而 Codex 关闭、不可用，或退出码非零、超时、无输出时记 informational | 用假 codex 执行生成命令：有 P1、无 P1、失败，以及没有超时工具时挂起到时终止 |
| 综合与记录 | 同一 Codex 的两轮检查不互相确认 | 两路都提出的 CONFIRMED 优先修，看法相反的 DISAGREE 列出两边看法；主评审的发现也列入综合，不止一个来源提出的优先修，共识计数只比两路；都没发现 clean、有发现 issues_found；来源只记取得可用结果的；没有可用结果时不写记录；只有一个来源时共识计数为零 | 来源和状态规则 |

## Dependencies

Git 差异与未跟踪清单；parax-config.ts、parax-codex.ts（可用性探测和对抗检查）、parax-review-log.ts；Codex CLI 的 review 命令；Codex 宿主配置的屏蔽名单。

## Tests

test/gen-review-adversarial-step.test.ts（含用假 codex 执行结构化检查命令和真跑差异规模统计）、test/adversarial-step-resolver.test.ts；这些测试不调用模型，也不派发代理。
