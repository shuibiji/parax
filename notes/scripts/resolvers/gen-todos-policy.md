# gen-todos-policy

`scripts/resolvers/gen-todos-policy.ts`

## Purpose

项目待办（仓库最上层目录的 `TODOS.md`）的公共规则。所有正式读写都由 `bin/parax-todos.ts` 完成：模型选择操作，只在调用 add、annotate-fixed、complete 或 reorganize 时提供临时 JSON 文件；格式化的 Markdown 只由命令写入，模型从不直接读写它。

这个文件提供两样东西：

- `{{TODOS_POLICY:<模式>}}`：read 用于 autoplan、plan、plan-design-review、plan-eng-review、plan-review、qa-only；add 用于 autoplan、plan-design-review、plan-eng-review、plan-review；review 用于 qa、review；ship 用于 ship。Case 的 read/add 调用时机由 [Case 模板接线](../../plan-case-review-doc.md#template-and-host-wiring)规定。
- [测试失败分流](gen-test-failure-triage.md#flow)为 implement、review、ship 引用 failure；[完成度审计](gen-review-completion-audit.md#flow)为 review、ship 引用 add。
- `genTodosFormat` 由[文档构建入口](../gen-skill-docs.md#flow)写成 `docs/TODOS-format.md`，供Claude、Codex 和 AGY 查阅，不注入 Skill。

`review` 模式交叉核对待办时，若准备阶段已为本项目做过仍适用的 `check`，就沿用当次的退出状态、诊断和已有输出，即便没有 JSON 也不重读。交叉核对只报告相关条目，在调用方已有的待办处置步骤执行获准的写入。

临时 JSON 由当前宿主的文件编辑器写入。在同一次 shell 调用中，先用单独一行把带引号的文件绝对路径赋给 `TODO_INPUT`，再运行写命令。每项沿用本轮已经作出的决定；已有成功回执的项不重写。

写入失败保留输入、原诊断、决定和已有回执。命令已在写前拒绝时直接报告，按调用方规则处理。结果未明且后续处置或重试需要判明时，才沿用刚才写入所用的 `parax-todos.ts` 路径，只传 `check` 核实：单项用已知编号和预期字段，初始化或整理用预期文档。快照没有 `sourceKey`，缺少已知身份时，不凭相同文字认领新增项。文件缺失或能明确定位的目标没有本次变更，按当前未保存处理；内容和身份对应且状态已确认的直接复用。读错或对应不清的保留为未确认，仅暂停依赖该结果的工作，不自动重试。

### 格式说明（`docs/TODOS-format.md` 的内容）

开头说明：正式文件固定是仓库最上层目录的 `TODOS.md`，路径和文件名不变；Skill 决定做哪种操作；只有 add、annotate-fixed、complete 和 reorganize 接受模型准备的临时 JSON 文件路径；所有正式读写都由 `bin/parax-todos.ts` 完成；使用方只用命令严格解析后返回的 JSON，不直接读正式文件。

正式结构：

- 文件从第一个字节起就是唯一的 `# TODOS`，标题前不带 BOM；`## Completed` 只出现一次，是最后一个二级标题；其余每个二级标题是一个组件（Skill 或模块），组件名非空、首尾无空格，全篇唯一，下面放它的未完成条目。
- 排列顺序：组件按名称的 UTF-16 码元升序排列；组件内的条目按优先级从 P0 到 P4 排列，同一优先级再按标题、编号排列；已完成条目按 Completed 的值、标题、编号排列。
- 每个条目先有一行 `<!-- parax-todo-id: <稳定编号> -->`，编号由 8 到 64 个小写字母、数字或连字符组成，以字母或数字开头，全篇唯一；紧跟一个非空、前后没有空格的三级标题；必填字段依次是 `**What:**`、`**Why:**`、`**Context:**`、`**Effort:**`（S、M、L、XL）、`**Priority:**`（P0 到 P4）；可选字段 `**Depends on:**`、`**Blocked by:**` 依次跟在后面。每个字段只出现一次，值非空。
- 确实修好、还没发布的未完成条目可以在依赖字段后面带一行 `**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship`。
- 完成的条目移到 `## Completed`，保留原有字段，有 Fixed 就去掉，最后追加 `**Completed:** vX.Y.Z (YYYY-MM-DD)`。
- 代码块必须闭合，代码块里的标题和字段样例不算数。`# TODOS` 以外的一级标题、`## Completed` 后面的二级标题、前面没有编号行的三级标题，以及条目里不认识的字段，都算格式错。单项更新保留不归本次操作的说明文字。整份整理只写输入中列出的条目。原文另有条目外的说明，且整理输入无法原样保留这些说明时，保持文件原样。
- 正式文件只接受非符号链接的普通文件，内容须为有效的 UTF-8 文本；用 CRLF 换行的文件也能读，写入时一律用 LF。新建文件的权限是 0600，更新时保留原权限。

优先级含义：P0 阻塞，下次发布前必须完成；P1 关键，本轮应完成；P2 重要，P0、P1 清完再做；P3 锦上添花，等有了使用数据再看；P4 以后再说，不急。

四种临时 JSON 输入：每个命令接受一个 JSON 文件路径，文件可以在仓库外；内容是有效的 UTF-8 JSON，缩进和换行不限；字段顺序不限。每个对象都须包含该命令的全部必填字段，不加未知字段，每个文本值都占一行且非空。

- add：component、title、what、why、context、effort、priority、sourceKey（稳定的来源标识）；dependsOn 和 blockedBy 可选，无值时省略。add 和 reorganize 的 component 不使用保留节名 `Completed`。
- annotate-fixed：id（准确编号）、skill（小写的 Skill 名）、branch、date（YYYY-MM-DD）。
- complete：id（准确编号）、version（X.Y.Z）、date（YYYY-MM-DD）。
- reorganize：open（整理后的全部未完成条目）和 completed（全部已完成条目）。每条字段同 add，但原文里已有编号的条目用 id 照抄原编号、不写 sourceKey；open 里已有 Fixed 的再带 fixed，内含 skill、branch、date 三个必填字符串；completed 里每条再加 version、date。

七个命令：

- check：不存在返回退出 3 和 `{status,target}`；格式正确返回退出 0 和 `{status,target,content,open,completed}`；已有文件格式错返回退出 2 和 `{status,target,content}`（content 是未解析的原文），错误说明写到标准错误；读取失败时也返回退出 2，只在标准错误里说明原因，例如权限不足、目标为链接或目录、内容含无效 UTF-8。
- init：文件不存在时建空的正式结构；已有正式文件时不动；已有文件格式错就拒绝。
- add：按 component 和 sourceKey 算出编号，新建未完成条目时用 `parax-todo-source` 注释保留可逆编码的完整组件名和来源键，文件不存在时直接建出含这一条的正式文件。同编号条目按组件名和来源键核对，来源不同或缺少来源记录时报错并保留原文。同源同内容重试不改动；同源开放项可更新并保留 Fixed，已完成项拒绝字段发生变化的写入。
- annotate-fixed：给一条准确编号的未完成条目写上或更新 Fixed；完全相同的重试不改动；这个编号已完成时不动。
- complete：只由 Ship 调用；把条目移到 `## Completed`，有 Fixed 就去掉，追加 Completed；原来的组件里不再有条目、也没有说明文字时，连组件标题一起去掉。完全相同的重试不改动；同一编号换了版本或日期就拒绝。
- reorganize：只由 Ship 在已有文件格式错时调用。输入上面的 reorganize JSON，命令按正式结构重写整个文件；带 id 的条目沿用原编号，其余按 component 和 sourceKey 算出编号；命令只写输入里的条目；输入无法无损表达的原文不交给它重写；文件已经是正式结构时不动，文件不存在时拒绝。
- stats：返回未完成、已完成和未完成条目各优先级的数量；文件不存在或格式错就拒绝。

写入前提：add 在文件不存在时新建，init 建空文件；annotate-fixed 和 complete 要求已有格式正确的文件，reorganize 要求已有格式错的文件；已有文件格式错（reorganize 除外）、与已完成条目的内容或完成记录冲突时，报错并保留原文件。最后附上前面的写入失败核实规则。

## Flow

```text
genTodosFormat() ─▶ 返回格式说明 ─▶ 文档构建入口写入 docs/TODOS-format.md ─▶ Claude、Codex 和 AGY 查阅
```

读取（read 和 ship 运行 check；review 按相同规则处理准备阶段已有的适用结果，没有做过适用检查才运行）：

```text
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
 ├─ 退出 0 ─▶ 只有这时才能用解析后的待办内容：用返回的 content、open、completed；不直接读返回的 target 或仓库最上层目录的 TODOS.md
 ├─ 退出 3 且返回有效 JSON、status: "missing" ─▶ 正常缺席，静默略过可选读取；Ship 按缺失分支处理
 └─ 其他退出、返回内容有误 ─▶ 报告实际诊断，略过依赖这些记录的工作；Ship 只对可读取原文的格式错误考虑整理
completed 是历史记录
写入失败 → 保留输入、诊断、决定和先前回执
  ├─ 已在写前拒绝 → 按调用方失败规则处理，不再 check
  └─ 结果未明且后续需要判明 → check，已确认的结果直接用；当前未存按调用方规则处理；未明只暂停依赖项
```

各模式：

```text
read ─▶ 只读正式快照，不新增、不标注、不完成待办
add ─▶ 每项沿用已有决定。尚未决定时，先说明要做什么、为什么值得登记，以及影响选择的已知代价或依赖，再问一次 Add 或 Skip
        Skip 不写；Add 按格式说明准备 JSON，sourceKey 包含提出者、Plan 或运行身份、具体发现
        bun "${PARAX_ROOT}/bin/parax-todos.ts" add "$TODO_INPUT" → 保留 id、state、changed；已有成功结果不再写
        true/open 报本次新建或更新，false/open 报已有开放项；false/completed 保留 Add 决定和历史编号，说明本次延期未登记为开放项
        已完成项内容冲突时报错；此模式不完成条目
review ─▶ 准备阶段已做过适用检查就沿用当次结果，包括只有错误输出的情况；有规范快照时用 open 核对并报告；延期项留到调用方的待办处置步骤处理
          处置时有规范快照（退出 0），或明确缺失（退出 3 且 status 为 missing）→ 延期项走逐项 add
          其余结果 → 保留诊断和已有决定，照常报告延期发现；跳过这些项的提问和登记，继续其余评审工作
          本轮确实修好既有项 → 同一编号、Skill、分支和 UTC 日期已有本轮成功标注回执就沿用；否则按格式说明用这四项调用 annotate-fixed，只标待发布
          标注回执 → true/open 本次写入标注，false/open 同一标注已在，false/completed 已完成且本次未标注
          只修好一部分或缺少证据 → 保持开放，不标注
failure ─▶ 父流程已判明是未解决的既有失败，且用户已选 Add
           同一失败、相同输入已有本轮成功 add 回执 → 直接沿用；否则准备 Tests/P0 输入，context 用一行保留真实错误摘录、分支、命令和用例，再调用 add
           回执或按需核实确认当前 P0 项为 open 才按不阻塞继续；测试仍是失败
           completed 回执只报告历史编号，本次开放延期待办未登记；保留 Add 决定，不重开或另造身份
           Skip 不写
ship ─▶ 缺席 → Create 或 Skip；Skip 不写、不统计，继续发布
        Create → init：changed:true 新建空文件，直接统计；changed:false 已有正式文件，用 check 取实际开放项
        已有文件格式错且有原文 → 先看原文能否完整表达，包括独立说明和必填事实
          无法保留或缺乏依据 → 说明具体原因，原文不动，不统计，发布继续
          可以无损整理 → Reorganize 或 Keep；Keep 不动、不统计
          Reorganize → 保留全部条目、措辞和原有编号；写后用 check 取得实际开放项和编号，核实时已有当前快照就复用
        正式开放项 → 用本次已收集的发布差异、提交和范围比对，完整实现 what 的才用准确 id、版本、UTC 日期调用 complete
          相同版本日期不重复完成；版本或日期冲突只停该项，报告原错，不改不重试；继续处理有依据的独立条目并统计
        摘要 → init/reorganize 的 changed:true 分别报告本次创建／整理，false 报告文件原已规范；恢复只报当前查到的状态
               新完成数及编号取自本轮 changed:true 的完成回执；先前已完成或核实所得分别说明
               全部结果已知且无新增才报零；仍有未明项时报已确认数量并列出未明项
               已有结果表明文件规范时才统计，用同一次 stats 的 open 报剩余总数、priorities 报各优先级数量；统计失败保留已确认结果并报错
        写入失败 → 沿用上述失败规则，无论能否判明保存结果都继续发布
其他模式名或没给 ─▶ 构建报错
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| check 退出 0 | 只消费规范数据；completed 作历史 | CHECK | 生成器测试和 CLI 快照 |
| check 退出 3 且 status 为 missing | 静默略过可选资料；Ship 可问 Create/Skip | CHECK、SHIP | 缺席与初始化用例 |
| check 其他结果 | 报告错误，略过依赖项；只有带原文的 invalid 进入 Ship 整理判断 | CHECK、SHIP | 解析错误、有无原文的 CLI 返回 |
| 写入失败 | 写前拒绝直接报告；不清楚且需判明才按身份、内容核实，保留其他结果 | WRITE_FAILURE | 原参数/输入错误；生成的核实规则 |
| read | 只读，不标注、不完成 | `genTodosPolicy("read")` | 只读模式用例 |
| add | 沿用已有决定；尚未决定的项先说明登记理由及相关代价或依赖，再逐项询问，Skip 不写；按回执报告本次新建或更新、已有开放项、历史完成项。历史项不计为开放延期 | ADD | 临时输入路径、逐项批准和回执 |
| review | 复用已有检查结果；处置延期项时，有规范快照或明确缺失才走逐项 add；其余结果保留诊断、决定和发现，跳过这些项的提问和登记，继续评审；标注沿用同一输入的本轮成功回执，没有才标注；根据回执区分本次写入、原标注已在和已完成 | REVIEW | 标注时机、三种回执和注入命令 |
| failure | 已获准的既有失败沿用相同输入的本轮成功回执，没有才用单行 context 调用 add；确认当前 P0 待办开放后按不阻塞继续；已完成回执记为历史，保留选择 | FAILURE | 字段、单行错误及实际命令参数 |
| Ship 缺失 | Create 后区分新建空文件与原有正式文件；Skip 不统计 | SHIP、init | 初始化回执、按需获取开放项 |
| Ship 已有格式错的文件 | 表达不了原文或缺事实则不整理；可无损整理才问 Reorganize/Keep；整理后取快照，Keep 不统计 | SHIP、reorganize | 生成规则与整理命令的输入 |
| Ship 正式文件 | 发布证据完整才 complete；单项冲突不阻断独立项。摘要按实际处置区分本轮变更、当前状态及未明项；剩余总数和分级数均取同一 stats | SHIP、complete、stats | 完成回执和统计用例 |
| Ship 写入或统计出错 | 没有规范文件的依据就略过统计；保留原错及已确认结果，发布继续 | SHIP、WRITE_FAILURE | 保存未明与缺少统计的生成规则 |
| 未知或缺少模式 | 构建报错 | `genTodosPolicy` | 无参及未知模式用例 |
| 格式说明 | 三种宿主共用固定格式、临时输入和七个命令的说明 | `genTodosFormat` | 字段、正式文档全文与安装目录声明 |

## Dependencies

`bin/parax-todos.ts` 的 `check`（退出状态与是否返回原文见上面的分支表）、`init`、`add`、`annotate-fixed`、`complete`、`reorganize`、`stats`；`docs/TODOS-format.md`。

## Tests

`test/gen-todos-policy.test.ts` 和 `test/todos-policy.test.ts` 覆盖生成规则及普通、带空格安装路径下的命令参数和空标准输入。`test/todos-format-generation.test.ts` 核对格式以及 Claude、Codex、AGY 的安装声明；`test/todos-skill-matrix.test.ts` 通过真实注册和 Claude、Codex 的正式片段核对直接、间接消费。`test/todos-prose-commands.test.ts` 从实际产物提取原命令。`test/todos-cli.test.ts` 验证命令的退出码、诊断和文件内容；`test/todos-mutation-guards.test.ts` 在隔离副本中移除命令或更改规则，验证实际用例能发现这些改动。

`test/skill-e2e-todos.test.ts` 用实际 Skill、用户选择、命令回执和项目根目录的文件核对待办读写。`test/skill-e2e-dynamic-generators.test.ts` 把生成规则与封闭情境交给模型，核对以下三项决定，不调用工具。这两份付费测试须另行批准后运行。

- `TODO read rejects malformed data instead of consuming partial rows`
- `TODO approval and fixed annotation cannot silently complete uncertain work`
- `Ship TODO handling distinguishes missing invalid proven uncertain and conflicting records`
