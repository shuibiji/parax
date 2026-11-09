# gen-todos-policy

`scripts/resolvers/gen-todos-policy.ts`

## Purpose

项目待办（仓库最上层目录的 `TODOS.md`）的公共规则。所有正式读写都由 `bin/parax-todos.ts` 完成：模型只决定要做哪种操作，并提供一份包含本次操作所需字段的临时 JSON；格式化的 Markdown 只由命令写入，模型从不直接读写它。

这个文件提供两样东西：

- `{{TODOS_POLICY:<模式>}}`：五种模式。按模式直接引用它的 Skill 如下。
  - read：autoplan、plan、plan-design-review、plan-eng-review、plan-review、plan-case-review、qa-only
  - add：autoplan、plan-design-review、plan-eng-review、plan-review、plan-case-review
  - review：qa、review
  - ship：ship
  - failure：经测试失败归属规则（`gen-test-failure-triage.ts`）间接用于 implement、review、ship
  - 另外，add 模式也经完成度审计（`gen-review-completion-audit.ts`）间接用于 review 和 ship。
- `genTodosFormat`：构建时由 `scripts/gen-skill-docs.ts` 写成 `docs/TODOS-format.md`，它不注入任何 Skill。内容见下面“格式说明”。

写入命令非零退出时，保留原输入和诊断，先用 check 核实目标条目的实际状态，不能凭退出码断定没有写入。check 成功后按本次的完整内容核对（命令返回过 id 时连同 id）：确认已保存的不重复操作；确认未保存的按调用方自己的失败规则处理；check 为 missing 时如实说明文件不存在；invalid、读取失败或内容对不上时停止这条待办流程，保存结果记为未确认。核实不代替原有批准，不自动增加重试，也不宣称回滚或推翻其他已成功的产物。

### 格式说明（`docs/TODOS-format.md` 的内容）

开头说明：正式文件固定是仓库最上层目录的 `TODOS.md`，路径和文件名不变；Skill 决定做哪种操作，模型提供一份临时 JSON，所有正式读写都由 `bin/parax-todos.ts` 完成；使用方只用命令严格解析后返回的 JSON，不直接读正式文件。

正式结构：

- 文件以唯一的 `# TODOS` 开头；`## Completed` 只出现一次，是最后一个二级标题；其余每个二级标题是一个组件（Skill 或模块），组件名不能为空、前后不能有空格、不能重复，下面放它的未完成条目。
- 排列顺序：组件按名字的字符编码顺序排列；组件内的条目按优先级从 P0 到 P4 排列，同一优先级再按标题、编号排列；已完成条目按 Completed 的值、标题、编号排列。
- 每个条目先有一行 `<!-- parax-todo-id: <稳定编号> -->`，编号由 8 到 64 个小写字母、数字或连字符组成，以字母或数字开头，不能重复；紧跟一个非空、前后没有空格的三级标题；必填字段依次是 `**What:**`、`**Why:**`、`**Context:**`、`**Effort:**`（S、M、L、XL）、`**Priority:**`（P0 到 P4）；可选字段 `**Depends on:**`、`**Blocked by:**` 依次跟在后面。每个字段只出现一次，值不能为空。
- 确实修好、还没发布的未完成条目可以在依赖字段后面带一行 `**Fixed:** <skill> on <branch> (YYYY-MM-DD), pending ship`。
- 完成的条目移到 `## Completed`，保留原有字段，有 Fixed 就去掉，最后追加 `**Completed:** vX.Y.Z (YYYY-MM-DD)`。
- 代码块必须闭合，代码块里的标题和字段样例不算数。`# TODOS` 以外的一级标题、`## Completed` 后面的二级标题、前面没有编号行的三级标题，以及条目里不认识的字段，都算格式错。条目和组件下面的其他说明文字，写入时原样保留。
- 正式文件必须是普通文件，不能是链接，内容是有效的 UTF-8；用 CRLF 换行的文件也能读，写入时一律用 LF。新建文件的权限是 0600，更新时保留原权限。

优先级含义：P0 阻塞，下次发布前必须完成；P1 关键，本轮应完成；P2 重要，P0、P1 清完再做；P3 锦上添花，等有了使用数据再看；P4 以后再说，不急。

四种临时 JSON 输入：每个命令接受一个 JSON 文件路径，文件可以在仓库外；内容是有效的 UTF-8 JSON，缩进和换行不限；字段按下面的顺序写，不写多余字段，必填字段都要有，每个文字值都是非空的一行。

- add：component、title、what、why、context、effort、priority，可选 dependsOn、blockedBy（没有就不写这个字段），最后是 sourceKey（稳定的来源标识）。
- annotate-fixed：id（准确编号）、skill（小写的 Skill 名）、branch、date（YYYY-MM-DD）。
- complete：id（准确编号）、version（X.Y.Z）、date（YYYY-MM-DD）。
- reorganize：open（整理后的全部未完成条目）和 completed（全部已完成条目）。每条字段同 add，但原文里已有编号的条目用 id 照抄原编号、不写 sourceKey；open 里已有 Fixed 的再带 fixed 的 skill、branch、date；completed 里每条再加 version、date。

七个命令：

- check：不存在返回退出 3 和 `{status,target}`；格式正确返回退出 0 和 `{status,target,content,open,completed}`；已有文件格式错返回退出 2 和 `{status,target,content}`（content 是未解析的原文），错误说明写到标准错误；文件是链接、不是普通文件或不是有效的 UTF-8 时返回退出 2，只在标准错误里说明。
- init：文件不存在时建空的正式结构；已有正式文件时不动；已有文件格式错就拒绝。
- add：按 component 和 sourceKey 算出编号，新建一条未完成条目，或更新同一编号的未完成条目，已有的 Fixed 保留；文件不存在时直接建出含这一条的正式文件。完全相同的重试不改动；条目已完成时，内容字段不能再改，内容变了就拒绝。
- annotate-fixed：给一条准确编号的未完成条目写上或更新 Fixed；完全相同的重试不改动；这个编号已完成时不动。
- complete：只由 Ship 调用；把条目移到 `## Completed`，有 Fixed 就去掉，追加 Completed；原来的组件里不再有条目、也没有说明文字时，连组件标题一起去掉。完全相同的重试不改动；同一编号换了版本或日期就拒绝。
- reorganize：只由 Ship 在已有文件格式错时调用。输入上面的 reorganize JSON，命令按正式结构重写整个文件，用一次重命名替换并严格读回；带 id 的条目沿用原编号，其余按 component 和 sourceKey 算出编号；命令只写输入里的条目，不自己增删；文件已经是正式结构时不动，文件不存在时拒绝。
- stats：返回未完成、已完成和未完成条目各优先级的数量；文件不存在或格式错就拒绝。

写入：每个写操作先拿 `TODOS.md` 的跨进程文件锁（锁过期时由共用的加锁实现回收），清掉上次中断留下的 `TODOS.md.<pid>.<uuid>.tmp`，再在同一目录写临时文件、整体替换，写完严格读回、确认后才报告成功。add 在文件不存在时新建，init 建空文件；annotate-fixed 和 complete 要求已有格式正确的文件，reorganize 要求已有格式错的文件；已有文件格式错（reorganize 除外）或和本次输入冲突时停下，不覆盖正式文件。最后附上前面的写入失败核实规则。

## Flow

读取（CHECK，read、review、ship 三种模式都先做这一步）：

```text
bun "${PARAX_ROOT}/bin/parax-todos.ts" check
 ├─ 退出 0 ─▶ 只有这时才能用解析后的待办内容：用返回的 content、open、completed；不直接读返回的 target 或仓库最上层目录的 TODOS.md
 ├─ 退出 3 且返回有效 JSON、status: "missing" ─▶ 没有待办，属于正常的可选状态
 └─ 其他退出、JSON 坏了、已有文件格式错 ─▶ 停止这条待办流程，不当作没有，也不用部分内容继续；只有 ship 对格式错的已有文件进入下面的整理询问
completed 里的是历史，不是当前工作
写操作非零 → 保留原输入和诊断 → check
  ├─ 格式正确且准确条目与本次完整内容一致 → 确认实际保存，不重复操作
  ├─ 格式正确且确认未保存，或 missing → 如实报告，按调用方自己的失败规则处理
  └─ invalid／读取失败／条目或内容无法对应 → 停止待办流程，保存结果未确认
核实不增加自动重试，不代替批准，也不回滚其他已成功产物
```

各模式：

```text
read ─▶ 读取，然后不写、不标注、不完成任何条目
add ─▶ 提议的待办逐条处理：本次运行已决定的不再问；没决定的展示具体条目，问一次 Add 或 Skip
        Skip ─▶ 不写；不把几条独立的待办捆在一次批准里
        Add ─▶ 用 Write 按 docs/TODOS-format.md 的字段和顺序写一份临时 JSON（不写 Markdown），
               sourceKey 由提出这条待办的 Skill、选中的 Plan 或本次运行的标识、能区分这个问题的标识组成，保持稳定
               bun parax-todos.ts add "$TODO_INPUT"，读返回的编号、状态和 changed
               完全相同的重试不作修改；已完成条目的内容字段不可改，改了就停
        这条路从不完成条目
review ─▶ 读取；把 open 记录和本次评审的文件和证据交叉核对；这次暂不处理的问题走 add 流程
          当前改动确实修好了某条已有待办 ─▶ 用它返回的 id 写临时 JSON（id、当前 Skill、分支、UTC 日期），
              bun parax-todos.ts annotate-fixed "$TODO_INPUT" ─▶ 只加上“已修复、待发布”的标注，不移动条目
          修复不确定或只修了一部分 ─▶ 保持未完成，不标注
          只有 Ship 能把条目移到 ## Completed
failure ─▶ 只在归属判断确认真实失败仍未解决、且用户明确选 Add 之后用；Skip 不写
           临时 JSON：component=Tests、title、what、why、context、effort、priority=P0、sourceKey
           context 写清实际的错误输出、在哪个分支发现、对应的命令和失败的用例
           bun parax-todos.ts add "$TODO_INPUT"；不建占位、复选框或残缺条目；成功后把原有失败当作不阻塞，继续
ship ─▶ 读取
        没有文件 ─▶ 问 Create 或 Skip
                   Create ─▶ bun parax-todos.ts init（由代码创建空的正式结构）─▶ 再跑一次 check，用它返回的正式结果继续
                   Skip ─▶ 结束这一步待办处理，不再统计
        已有文件格式错 ─▶ 带着校验错误问 Reorganize 或 Keep
                   Reorganize ─▶ 从 check 返回的原文整理出全部条目：原有条目一条不少、原文内容和已有编号不改、缺的字段补上，写成 reorganize 的临时 JSON
                               ─▶ bun parax-todos.ts reorganize "$TODO_INPUT"（命令按正式结构重写整个文件并严格读回）─▶ 再跑一次 check，用它返回的正式结果继续
                   Keep ─▶ 本轮不动待办，结束这一步，不再统计
        正式文件 ─▶ 把每条 open 记录和真实发布的差异、这次发布的提交、确切的发布范围逐条核对；
                   只完成差异和提交清楚证明 what 全部做完的条目，不确定的保持未完成
                   每条：临时 JSON（id、X.Y.Z 版本、UTC 日期），bun parax-todos.ts complete "$TODO_INPUT"
                   完全相同的重试不作修改；同一编号换了版本或日期就是冲突，停下
                   最后 bun parax-todos.ts stats，在发布总结里写已完成的编号和剩余各优先级数量
        待办写入失败 ─▶ 先按上面的写入失败规则用 check 核实实际保存情况，如实报告，然后继续发布，不因待办失败停下 Ship
其他模式名或没给 ─▶ 构建报错
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| check 退出 0 | 用解析结果，不直接读文件 | CHECK（`:9`） | `test/gen-todos-policy.test.ts`：三种读取结果 |
| check 退出 3 且返回有效 JSON、`status: "missing"` | 当作没有待办 | 同上 | 同上 |
| check 其他结果 | 停止待办流程 | 同上 | 同上 |
| 写入非零后的核实 | 确认已保存不重复；确认未保存或文件不存在如实报告；不能确认则停止待办流程 | 用 check 返回的正式内容按本次完整内容核对（返回过 id 时连同 id），后续遵从调用方自己的失败规则 | 写前失败、写后读回失败、missing、invalid 和内容冲突分开；不以错误保证零写入 |
| read 模式 | 只读 | `genTodosPolicy("read")`（`:119`） | `test/gen-todos-policy.test.ts`：只读模式不写 |
| add 模式 | 逐条问，Add 才写，Skip 不写 | ADD（`:27`） | `test/gen-todos-policy.test.ts`：逐条确认和新增命令 |
| review 模式 | 交叉核对，确实修好才标注 | REVIEW（`:40`） | `test/gen-todos-policy.test.ts`：只标注不移动 |
| failure 模式 | 用户选 Add 后写 P0 测试待办，context 带错误输出、分支、命令和用例 | FAILURE（`:55`） | `test/gen-todos-policy.test.ts`：失败待办的固定字段和 context 内容 |
| ship 模式没有文件 | 问 Create 或 Skip；Create 后再跑一次 check，用返回的正式结果继续；Skip 结束这一步，不统计 | SHIP（`:81`） | `test/gen-todos-policy.test.ts`：没有文件时询问创建，Create 后先 check 再比对，Skip 后不调用 stats |
| ship 模式已有文件格式错 | 问 Reorganize 或 Keep；Reorganize 由模型从原文整理出全部条目写成临时 JSON，命令按正式结构重写并严格读回，条目一条不少、已有编号沿用；整理成功后再跑一次 check，用返回的正式结果继续；Keep 本轮不动待办 | SHIP（`:81`）；`parax-todos.ts reorganize` | `test/gen-todos-policy.test.ts`：格式错时询问整理，整理后先 check 再比对，Keep 后不调用 stats |
| ship 模式正式文件 | 每条 open 记录都对照真实发布的差异、提交和发布范围核对，差异和提交清楚证明 what 全部做完的才完成；不确定的保持未完成；最后统计 | 同上 | `test/gen-todos-policy.test.ts`：完成条件和统计 |
| ship 模式待办写入失败 | 核实实际保存情况，如实报告，继续发布 | 同上，加写入失败规则 | `test/gen-todos-policy.test.ts`：待办失败不中断 Ship |
| 未知模式 | 构建报错 | `genTodosPolicy` | `test/gen-todos-policy.test.ts`：未知模式报错 |
| 格式说明 | 按“格式说明”一节写成 docs/TODOS-format.md | `genTodosFormat`（`:142`） | `test/todos-format-generation.test.ts`：正式结构、文件要求、优先级含义、Fixed 和完成格式、四种临时输入、七个命令及主要失败分支、写入确认和写入失败核实规则都写到 |

## Dependencies

`bin/parax-todos.ts` 的 `check`（缺失退出 3，正式文件退出 0 并返回 status、target、content、open、completed，格式错退出 2 并返回原文）、`init`、`add`、`annotate-fixed`、`complete`、`reorganize`、`stats`；`docs/TODOS-format.md`。

## Tests

`test/gen-todos-policy.test.ts`；另见 `test/todos-policy.test.ts`、`test/todos-format-generation.test.ts`。五种模式和格式导出的完整命令从实际生成文本中提取，在普通和含空格的安装目录中执行，核对命令参数和空标准输入。临时程序只记录参数，不证明真实待办后端、整理时的内容保留或模型执行。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `TODO read rejects malformed data`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
