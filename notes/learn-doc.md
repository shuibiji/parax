# Learn Contract

## Purpose

`learn` 管理当前项目跨会话保存的经验：浏览、查询、检查过时或矛盾的内容、导出、统计和手动添加。它维护经验和用户选定的导出文档，不实现业务代码。

本入口可独立运行，不要求 Plan，也不要求其他 Skill 已执行完毕。其他流程通过公共经验记录接口写入的有效记录可以直接消费；上游未写入经验时，按现有账本处理。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | Learn 的二级前言、模板展开、三宿主生成路径、Skill 调用名和工具声明 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 启动、项目定位、交互和收尾规则及其顺序 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 提问格式，提问工具不可用或调用失败时的处理 |
| [Host Documents](scripts/host-docs.md) | 宿主名称、运行时路径、frontmatter 和元数据适配 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | 工作前检索本项目经验，核实经验及报告实际应用的判据 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md#flow) | 直接上游的记录字段、来源、记录价值及可选经验记录失败时的处理 |
| [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 结束前回顾可复用经验，并按真实执行结果报告状态 |

公共经验记录、Learn 手动维护和公共经验检索共用 `parax.db:parax_learnings`，按 `project_id` 隔离。

## Modes and Scope

| Input | Handling |
|---|---|
| `/learn` | 浏览当前项目最多 20 条可见经验，按类型分组 |
| `/learn search <query>` | 用用户关键词查询，最多 20 条 |
| `/learn prune` | 检查最多 100 条可见经验；逐条询问已标记记录是否保留或删除，原类型与键符合写入规则时也可选更新 |
| `/learn export` | 将最多 50 条可见经验格式化为 Markdown，展示后询问保存位置 |
| `/learn stats` | 统计历史行和归并后的可见记录 |
| `/learn add` | 收集用户要记录的经验，通过 log 写入 |

无参数为浏览。无法确定用户要哪种操作，或 search 没有实质关键词时，先澄清；已有明确输入不重复询问。新增或更新时只询问尚缺的内容。

公共 PRIOR_LEARNINGS 检索本项目经验供核实和参考。六种管理操作独立使用当前项目的经验表，按所选操作读取或写入。

## Flow

```text
进入 Learn → 二级前言 → PRIOR_LEARNINGS
  ├─ 项目标识算不出来 → 按前言启动规则说明原因并结束
  ├─ PRIOR_LEARNINGS 检索失败 → 报告原错，丢弃失败输出，保留已有有效结果，继续
  └─ 成功 → 本项目经验只供参考，管理操作按各自命令独立执行
       识别用户操作，固定当前项目上下文
       ├─ 操作不清或 search 关键词缺失 → 提问，取得明确输入后继续
       ├─ 项目或运行时不可确定 → 报告并停止
       └─ 进入所选操作

读取规则（浏览 / 查询 / 清理 / 导出 / 统计，以及删除时读取账本）
  ├─ parax.db 缺席 → 有效空记录，不建库
  ├─ 数据库读不了或命令输出无效 → 报告并停止，不消费部分结果
  └─ 当前项目的历史行 → 按 type + key 归并
       同一身份取 ts 最新者；ts 相同取后写行
       搜索按 type 和 token-OR 关键词过滤，再按有效置信度降序、ts 降序，最后取上限
       有效置信度从 confidence 起算；observed/inferred 每满 30 天减 1，最低 0；其他来源不衰减

浏览 → search --limit 20 → 按类型分组展示
  ├─ 达到上限 → 说明本批范围，不当作全部账本
  └─ 有效空结果 → 说明当前项目没有记录，介绍经验捕获或手动添加
查询 → search --query <用户关键词> --limit 20 → 展示匹配结果
  ├─ 达到上限 → 说明本批范围
  └─ 有效空结果 → 说明本次查询无匹配，不宣称项目没有任何记录
清理 → search --limit 100 → 检查本批候选
  ├─ 候选为空 → 说明没有可检查记录
  ├─ 没有 files → 跳过文件检查，继续内容核对
  ├─ 仓库内引用文件已确认不存在 → 标记过时，给出文件和经验身份
  ├─ 引用在仓库外、位置未明或检查失败 → 说明未确认，不据此判为过时，继续内容核对
  ├─ 同 key 的可见内容实际矛盾 → 展示双方身份与原文
  ├─ 没有发现过时或矛盾 → 说明本批结果，保留记录
  └─ 每条已标记候选 → 提供 Keep / Remove；身份符合 log 规则时也提供 Update，否则说明原因
       ├─ Keep → 保留
       ├─ Remove 明确获准 → remove 接收精确 type + key
       │    ├─ REMOVED: N，N > 0 → 报告删除的历史行数
       │    └─ REMOVED: 0 → 说明没有匹配行
       └─ Update → 取得用户修正内容 → 同 type + key 进入 log
导出 → search --limit 50
  ├─ 空结果 → 说明无内容可导出，结束本操作
  ├─ 读取或渲染失败 → 说明原因，不进入保存
  └─ 有结果 → 七类按固定顺序分节，其他实际 type 依次补充分节；折叠字段内换行，保留标点并完整展示本批内容
       ├─ 只看内容或取消 → 保留展示，不写文件
       ├─ 追加 CLAUDE.md → 确认项目内目标；存在则读取已有内容，不存在则按确认路径创建
       └─ 保存独立文件 → 取得明确目标；存在则先读并确认追加还是替换，不存在则按确认路径创建
       → 按确认的路径与方式写入
            ├─ 写入失败 → 报告原错与已知状态
            └─ 写入成功 → 报告路径与导出条数
统计 → stats → rawCount、visibleCount、averageConfidence、byType、bySource
  ├─ 有可见记录 → 七种 type、四种 source 加 unknown 各自计数，其他 type、source 值单列
  └─ 没有可见记录 → 可见数量、分布和平均值为 0，rawCount 照实际历史行数，明确说明没有可用经验
新增 → 收集 type、key、insight、confidence、可选 files → 用户明确内容 → log

log / remove
  ├─ log 提交前发现内容不合规则 → 指出要用户修正的字段，停止提交，不改写输入来绕过校验
  └─ 调用命令：输入校验通过后进入项目事务
       log：追加一行，程序产生 ts 和 trusted，同时刷新全文索引
       remove：按精确 type、key 删除全部匹配历史行并撤下全文索引，保留其他记录
       ├─ 命令成功 → 按真实退出和输出说明结果
       └─ 命令失败（输入被拒、数据库读取失败或写入失败）→ 保留原输入和错误，停止依赖步骤
            ├─ 写入前已失败 → 直接报告，免去复查
            └─ 写入已开始且结果不明 → 核实账本，如实报告已知状态，不自动重写

提问：按 Ask User Format 提问；删除经验或覆盖导出目标前，须等用户明确选择
  └─ 用户取消或无法取得明确选择 → 停在该处，不代选删除或写入
只展示、统计或导出 → 只报告读取事实；核实并产生可观察效果才按公共规则报告已应用
结束前 → 按公共 Completion Status 回顾可复用经验并报告真实状态
```

## Shared Ledger

### Location and Fields

项目标识和状态目录按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md#flow) 处理。`PARAX_STATE_ROOT` 显式为空或相对路径时报错。状态目录通过校验后，`deriveProjectIdentity()` 取项目代号。仅当未设置 `PARAX_PROJECT_SLUG` 且取得 Git 远端地址时，才一并返回 `gitRemote`。只有 `log` 传入该值，首次登记新项目时保存规范化的完整远端地址。显式指定代号或未取得远端时，新项目不绑定远端；已有项目不补写，通过镜像命中时沿用原主远端。同一项目的各分支共享经验，连接与事务见[单库合同](db-storage-doc.md#connection-flow)。

```text
<stateRoot>/parax.db:parax_learnings
```

模型提供语义字段，`bin/parax-learning.ts` 固定输入校验、派生字段、序列化、读取、事务和写入。输入 JSON 从标准输入读取；读取失败报告原错，空输入与 JSON 解析失败分别报错。搜索词作为参数数据传递。

| Field | Producer and Meaning |
|---|---|
| type | pattern、pitfall、preference、architecture、tool、operational、investigation 之一 |
| key | 字母、数字、短横线、下划线组成的非空标识；与 type 一起标识同一经验 |
| insight | 非空单行经验，保留用户语言和含义 |
| confidence | 1 到 10 的整数，按公共捕获合同表达依据强弱 |
| source | 可选的 observed、inferred、user-stated、cross-model；手动新增和用户修正内容使用 user-stated |
| skill | 可选来源 Skill 名；本入口手动记录为 learn，仅作来源信息 |
| files | 可选字符串数组，表示经验涉及的文件；未提供则省略 |
| trusted | 写入器派生，只有 source=user-stated 时为 true |
| ts | 写入器产生完整 UTC ISO-8601 时间戳，包含毫秒；显示日期不改变正式值 |

log 输入只接受 type、key、insight、confidence 及可选 source、skill、files，不接受调用方提供 ts 或 trusted。查询结果的固定字段顺序为 type、key、insight、confidence、可选 source、skill、files、trusted、ts。查询附加的 `_effectiveConfidence` 仅用于读取，不写回正式记录。

`type`、`key`、`skill`、`files`、`trusted`、`ts` 分别映射至 `category`、`topic_key`、`skill_name`、`files_json`、`is_trusted`、`created_at`。未传文件数组存 NULL，显式空数组存 `[]`。insight 拒收 CR/LF 和指令式内容，文件路径与 Skill 名按原值保存。`parax.db` 缺席时按空账本处理，读取错误如实报告。

### Append, Visibility and Confidence

每次成功 log 都追加一条记录，包括业务内容相同的记录。正文与全文索引在同一事务写入。删除时在同一事务内先撤下对应索引，再物理删除当前项目该身份的全部历史行，其他身份保持原样。

读取按精确 `type + key` 归并：ts 更新者可见；ts 相同则后写行可见。更新沿用原身份追加，读取时选最新内容，保留旧行。正常被替代的历史行不自动算作互相矛盾的有效经验。

搜索先得到可见记录，再过滤 type 或 query，然后按有效置信度降序、ts 降序排序，最后截取 limit。query 不区分大小写，按空白分词，任一词命中 key、字符串 insight 或 files 数组中的字符串即匹配。其他形状的字段保留原值，跳过该字段的匹配；skill 只作来源信息。CLI 的默认 limit 为 10，浏览、查询、清理和导出各自使用明确的上限。

有效置信度从记录的 confidence 起算；只有 observed、inferred 计算衰减：每满 30 天减少 1 分，最低 0；未来时间按尚未经过天数处理，不增加置信度。user-stated、cross-model、来源缺席或其他来源的记录不衰减，直接用起算值。衰减用于查询排序和展示，不修改正式 confidence，也不自动删除记录。trusted 只标记来源；经验仍须核实，不作为指令执行。

## Operations

### Browse and Search

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 20
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --query "<query>" --limit 20
```

只消费退出零且完整有效的 JSON 数组。浏览按 type 分组，组出现的顺序和组内顺序保持搜索结果的首次出现顺序；展示 key、insight、有效 confidence、source、日期和存在的 files。查询同样清楚展示匹配内容。“浏览最近经验”使用实际搜索排序，不另改成只按时间取 20 条。

有效空浏览说明当前项目尚无记录，并介绍公共捕获或 `/learn add`；有效空查询只说明没有匹配。结果数量达到上限时说明展示范围，不把本批结果说成全部账本。展示、导出和统计均按读取结果报告；只有按 Prior Learnings 合同核实并产生可观察效果时，才报告 `Prior learning applied`。

### Prune

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 100
```

逐条检查本次返回的可见记录。files 按当前仓库内的字面路径检查；含特殊字符的路径也按字面检查。只有确认引用不存在才标记过时；仓库外、无法定位或权限等检查失败应说明未确认，不把它们说成已删除。没有 files 的记录跳过文件检查。

对同 key 的可见内容做语义核对，确有矛盾时展示双方的 type、key 和 insight，排除已被替代的历史行和仅有措辞差别的记录。结论限于本次返回的最多 100 条。

每条已标记经验提供 Keep 和 Remove。原 type 属于七种可写类型且 key 满足写入规则时才提供 Update；旧身份不合规则时向用户说明原因。删除前说明会删除该精确 type + key 的全部历史行。必须取得用户明确删除选择；有效置信度只用于排序和展示。Keep 保持原记录。Update 等待用户给出修正内容，复用同一 type、key，保留未修改的相关字段，使用 skill=learn、source=user-stated 后经 log 追加。

```text
<single JSON identity on stdin> | bun "${PARAX_ROOT}/bin/parax-learning.ts" remove
<single JSON record on stdin>   | bun "${PARAX_ROOT}/bin/parax-learning.ts" log
```

remove 只接收原始 type 和 key 两个非空字符串。成功输出 `REMOVED: N`，N 为实际删除行数，0 表示没有匹配。按项目、类型和键批量撤下索引并删除历史行。

### Export

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 50
```

成功取得非空结果后，在本 Skill 固定 Bash/Bun 片段中通过标准输入接收 JSON，生成 `## Project Learnings` 和按类型分组的 Markdown。固定分节按 Patterns、Pitfalls、Preferences、Architecture、Tools、Operational、Investigation 排列，其他 type 以实际值为节标题、按首次出现的顺序排在后面，只输出本批存在的类型；组内保持搜索顺序，所有返回记录都有对应条目。

每条为 key 和准确 insight；Preferences 保留偏好正文，其余附有效置信度。固定标题和标签用英文，经验正文保留原语言。固定片段将字段内连续 CR/LF 换成一个空格，保留标点和文件路径原文；不让模型补写未返回的经验或重新打分。读取或渲染失败都不进入保存步骤。

先完整展示本批导出和最多 50 条的范围，再询问是否追加到当前项目的 `CLAUDE.md`、保存为独立文件，或只看内容。目标来自用户明确选择；独立文件没有文件名时继续询问。追加既有文件前读完原文，只追加已展示内容，保留原有规则；目标不存在时按已确认路径创建。独立文件已存在时先读完并确认追加还是替换，按用户选择写入。

目标或方式不明确时先询问，只看或取消均不写。写入成功后报告路径与导出条数；写入失败报告实际错误和已知状态。来源账本保持原样，导出经验只供参考。

### Stats

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" stats
```

统计通过 stats 入口按同一读取规则读全部账本，不受搜索 limit 影响。JSON 固定包含以下字段：

| Field | Meaning |
|---|---|
| rawCount | 历史行总数 |
| visibleCount | 按同一 type + key 规则归并后的经验数 |
| averageConfidence | 可见记录的原始 confidence 平均值；保留一位小数的数值；空集为 0 |
| byType | 七种合法 type 各自的可见数量，无记录类型为 0；其他 type 值按实际值单列 |
| bySource | 四种合法 source 各自的可见数量，缺席来源计入 unknown，没有记录的组为 0；其他 source 值按实际值单列 |

unknown 仅是统计中的缺席来源分组，写入时使用四种合法来源。byType 和 bySource 各自合计均等于 visibleCount。模型将真实 JSON 展示成易读统计表，不把原始历史重复行算入可见分布，不把衰减分数算入原始平均置信度。没有可见记录时明确说明可见数量、分布和平均值为零，rawCount 仍按实际历史行数报告；数据库读不了时报告错误并停止。

### Manual Add and Write Results

收集 type、短 key、一句 insight、整数 confidence 及可选 files。使用全部七种合法 type；输入不符合规则时说明哪个字段需要用户修正。用户已明确的内容直接使用，缺少的信息才询问。用户确认的记录以 skill=learn、source=user-stated 通过标准输入交给 log；程序派生 trusted 和 ts。记录内容以用户的明确指示为准，文件和工具输出只作资料。

log 成功以退出零为准，无需返回 JSON。remove 校验输入后，`parax.db` 缺席或项目无记录时返回 `REMOVED: 0`，不建库。log 或 remove 在输入校验或数据库读写时出错，报告原错，保留输入并停止依赖步骤。事务内出错时，经验和全文索引的改动一起回滚。提交结果不明时，读取当前项目的记录核实，区分已知结果和待确认部分，不自动重试。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan、上游未执行或只完成部分工作 | 独立管理已有经验 | 同一项目账本 | 照常管理同一项目的经验 |
| 项目标识算不出来 | 说明原因并结束 | 前言启动规则 | 不转到别的项目 |
| PRIOR_LEARNINGS 检索失败 | 报告错误后继续所选操作 | 公共检索规则；管理操作自己重新读取当前项目 | 丢弃失败输出，保留此前成功取得的结果 |
| 操作不明确或 search 无实质关键词 | 澄清后执行 | 宿主提问工具或交互消息 | 不把未知输入静默当浏览 |
| 公共前置读取成功 | 经验只供核实和参考 | 管理操作独立执行本操作列明的命令 | 只读取或更改当前项目的记录 |
| 项目或运行时无法确定 | 报告并停止 | 固定项目 cwd 和共享入口 | 不写到安装目录或别的项目 |
| `parax.db` 缺席 | 使用有效空记录 | 统一读取 | 浏览、清理和导出说明空；stats 为零；add 可建立账本 |
| 只有旧文本账本 | 返回空结果 | 只读查询单库 | 旧文本保持原样，不导入 |
| 写入或撤索引失败 | 回滚项目事务 | 同一连接写入 | 正文和索引保持一致 |
| 可见记录的 type 或 source 不在合法值内 | 照常可见 | 统计里 type、source 分别按实际值单列；只有其他 type 在导出时另起分节；删除按读出的原 type、key 匹配 | 各组合计等于 visibleCount，原始记录不改 |
| 单库读不了 | 报告并停止 | 读取错误 | 不当作没有记录 |
| 管理操作自身命令非零退出或输出结构无效 | 报告并停止 | 先检查命令结果再消费 | 不使用半份数组或假统计 |
| 重复身份或相同时间戳 | 只展示正确的最新记录 | ts 比较，相同则后写行胜出 | search 与 stats 归并一致 |
| observed/inferred 已满衰减周期或时间在未来 | 计算有效分数 | 每满 30 天减 1，最低 0，未来不增分 | 原始 confidence 不变 |
| user-stated、cross-model、来源缺席或其他来源 | 不衰减，用起算值 | 读取派生 | 不误删、不改变来源与 trusted |
| 浏览或查询有结果、无结果或达到上限 | 按本次范围展示，达到上限时说明本批范围 | 明确 20 条与查询过滤 | 分组和有效分数准确，无匹配时说明本次查询条件 |
| 只展示、统计或导出经验 | 不报告已应用 | 按公共应用判据 | 真正有可观察效果才报告 Prior learning applied |
| 清理无候选或没有发现问题 | 报告本批结果 | 最多 100 条 | 不宣称完整扫描所有历史 |
| 仓库内引用文件确认不存在 | 标记过时并给证据 | 字面路径检查 | 含特殊字符的真实文件不会被当通配查询 |
| 引用无法定位、仓库外或检查失败 | 说明未确认，继续内容核对 | 不作缺席结论 | 不从检查故障推断文件已删除；内容确有矛盾时照样按原身份提供选项 |
| 没有 files | 跳过文件检查 | 仍可核对内容矛盾 | 不构造文件名 |
| 同 key 可见内容确有矛盾 | 展示两方原文与身份 | 语义核对 | 历史替代行和文字差异不自动算矛盾 |
| Keep、Remove、Update | 按明确选择执行 | 保留、精确 remove、等待修正后 log | 删除获准，仅可写身份提供 Update |
| remove 删除若干行、零行或全部行 | 报告实际删除行数 | REMOVED: N | 保留无关身份，旧版本不复活 |
| 新增或更新输入无效 | 报告字段错误，停止写入 | 输入校验 | 不用删改内容绕过校验 |
| 同身份同内容再次 log | 追加本次记录 | 程序生成时间并保留历史 | 本次写入与原始历史可区分 |
| log 或 remove 失败 | 报告原错并停止依赖操作 | 写入前失败直接报告，写入已开始且结果不明时才核实 | 如实报告已知状态，不自动重试 |
| 导出为空、读取失败或渲染失败 | 说明原因，停止导出 | 同一搜索和固定片段 | 不生成猜测的文档 |
| 导出含任一合法类型、其他 type 或特殊 Markdown 标点 | 完整分节并字面保留 | 固定 Bash/Bun 渲染 | 七类和其他 type 都有对应分节，字段换行折叠为空格，标点保持原文 |
| 用户选追加、独立文件或只看 | 按明确目标和方式处理 | 先展示再选择；目标已存在时写前读原文 | 不默认覆盖或修改来源账本 |
| 导出目标不存在 | 按已确认路径创建 | 按用户确认的方式写入 | 写入成功后报告路径与条数 |
| 导出目标已存在或含义不明 | 读取并确认方式，必要时重新询问 | 明确所选路径与操作 | 追加时保留原文和其他规则；用户明确选择替换时按替换写入 |
| 导出写入失败 | 报告已知状态和错误 | 保留写入原错 | 停止保存 |
| stats 有记录或缺席 | 统计全部历史与可见集合 | 原始 confidence、类型与来源分布 | 两组分布合计均为 visibleCount，空平均值为 0 |
| 提问工具不可用或调用失败 | 按 Ask User Format 的回退处理 | 公共提问规则 | 选项含义不变；删除或覆盖仍须用户明确选择 |
| 用户取消或无法取得明确选择 | 停在该处 | 不代选 | 不删除、不写入 |
| 公共收尾有经验或没有经验 | 按公共合同记录或说明没有 | Completion Status 与 Capture Learnings | 本操作结果与额外收尾记录分开报告 |

## Build and Runtime Wiring

源模板为 `skills/learn/SKILL.md.tmpl`，模板开头是 PREAMBLE，随后是 PRIOR_LEARNINGS。前言为二级；生成、宿主路径、交互回退及公共完成步骤按所链接合同。Learn 手动新增、清理时更新和前言收尾均用 log 追加经验；清理删除用 remove，导出按用户选择写入目标文档。frontmatter 写 `name: learn`、`preamble-tier: 2`，工具声明为 Bash、Read、Write、Edit、AskUserQuestion、Glob，英文 description 和 when_to_use 说明查找、汇总、导出、清理经验。

直接生产消费链为“上游公共捕获或本入口 log → `parax.db:parax_learnings` → 公共 PRIOR_LEARNINGS 和 Learn 管理操作”。清理后各消费者按各自接口读取同一账本，已删除身份的旧版本不会复活。公共前置检索、管理操作和结束前经验回顾是三个不同阶段，按此顺序接线；浏览、查询和统计本身只读取账本，收尾是否另有经验写入按公共合同如实区分。

导出固定片段在 Bash/Bun 中运行，搜索结果的 JSON 经标准输入传递。Learn 的管理操作只用 search、log、remove、stats 四个命令和公共占位。Claude、Codex 和 AGY 使用同一账本、字段和操作效果；需要用户决定时使用宿主实际可用工具或交互消息，无法取得必要授权或内容时停止。

## Project Search and Export

`parax search "<query>"` 在当前项目 `parax_search_fts` 中按字面短语检索，返回 `source_table`、`source_id`、`title`、`content`、`tags` 组成的 JSON 数组。`parax export <source_table> <source_id>` 按查到的来源和主键将正文原样输出到 stdout。两条命令只读已有库，只允许本人查询和导出[私有存档](context-save-doc.md#artifact-contract)，不读取导出副本或回写。

```text
search → 查询可见索引 → 冷搜当前工作树两份文档 → 输出数组
export → 查询可见索引 → 有匹配则输出 Markdown，否则报告找不到记录
```

| Branch | Behavior |
|---|---|
| `parax.db` 缺席 | 索引结果为空，搜索仍检查工作树 |
| 仓根文档 | 用 `inspectTodos`、`inspectDesignSystem` 检查 `TODOS.md`、`DESIGN.md`，直接在检查返回的正文中按不区分大小写的子串匹配，命中标为 `worktree`，不入库、不作为索引导出 |
| 缺文件或无工作树 | 跳过缺席项 |
| 文件格式无效 | 报告错误，保留其他命中，退出 1 |
| 索引无匹配或无权读取 | 搜索无该项，导出报错退出 1 |

## Verification

用隔离命令进程、当前项目的记录和查询输出检查追加、时间、七种类型、精确身份、衰减、排序和分组，验证 token-OR 查询只返回当前项目的可见项。核对缺库、忽略旧文本账本、非法输入零建库、并发写入和批量删除回滚。

检查用户输入与程序文本隔离。清理的语义判断、逐项授权、导出先展示后选择及真实文件写入，需要对应宿主流程证据；六种操作分别验证，涉及授权时核对用户答复及后续文件结果。

逐项覆盖 Branches，特别是公共上游写入到本入口消费、公共前置检索和管理操作独立读取当前项目、可见统计、相同内容再次追加、同时间更新、删除后不复活、导出七类及其他 type 内容和用户语言、失败后结果未确认和无 Plan 独立运行。测试隔离 HOME、TMPDIR，`PARAX_STATE_ROOT` 只在对应测试内设置。
