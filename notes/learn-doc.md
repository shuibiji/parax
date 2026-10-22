# Learn Contract

## Purpose

`learn` 管理当前项目跨会话保存的经验：浏览、查询、检查过时或矛盾的内容、导出、统计和手动添加。它维护经验和用户选定的导出文档，不实现业务代码。

本入口可独立运行，不要求 Plan，也不要求其他 Skill 已执行完毕。其他流程通过公共经验记录接口写入的有效记录可以直接消费；上游未执行、未发现值得记录的内容或只完成部分工作，都不等于经验文件损坏，也不由本入口补造上游成果。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | Learn 的一级前言、模板展开和两宿主生成路径 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 既有启动、项目定位、交互和收尾规则及其顺序 |
| [Host Documents](scripts/host-docs.md) | 宿主名称、工具声明、运行时路径、frontmatter 和元数据适配 |
| [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) | 工作前检索经验、跨项目读取设置、核实及实际应用的判据 |
| [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) | 直接上游的记录字段、来源、记录价值和失败后核实规则 |
| [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) | 结束前回顾可复用经验，并按真实执行结果报告状态 |

公共经验记录、Learn 手动维护和公共经验检索使用同一 `learnings.jsonl`。Learn 不从 Plan、Review Report 或其他业务产物推断出未经记录的经验；经验也不是那些业务已经完成或验收通过的证明。

## Modes and Scope

| Input | Handling |
|---|---|
| `/learn` | 浏览当前项目最多 20 条可见经验，按类型分组 |
| `/learn search <query>` | 用用户关键词查询，最多 20 条 |
| `/learn prune` | 检查最多 100 条可见经验，逐项取得保留、删除或更新决定 |
| `/learn export` | 将最多 50 条可见经验格式化为 Markdown，展示后询问保存位置 |
| `/learn stats` | 统计当前项目全部有效记录及去重后的可见记录 |
| `/learn add` | 收集用户要记录的经验，通过现有 log 写入 |

无参数为浏览。无法确定用户要哪种操作，或 search 没有实质关键词时，先澄清；已有明确输入不重复询问。新增或更新时只询问尚缺的内容。

六种管理操作均以当前项目为范围。公共 PRIOR_LEARNINGS 可以按其自身设置额外读取其他项目，但它的结果只供核实和参考，不混入本次管理候选、统计、导出或删除对象。管理命令使用本节明确列出的当前项目参数。

## Flow

```text
进入 Learn → 既有一级前言 → 既有 PRIOR_LEARNINGS
  ├─ 公共启动或必要读取失败 → 按对应公共合同报告并停止
  └─ 成功 → 公共跨项目结果只作参考，管理操作重新读取当前项目候选
       识别用户操作，固定当前项目上下文
       ├─ 操作不清或 search 关键词缺失 → 提问，取得明确输入后继续
       ├─ 项目或运行时不可确定 → 报告并停止
       └─ 进入所选操作

读取规则（浏览 / 查询 / 清理 / 导出 / 统计，以及写入前读取账本）
  ├─ 文件真正缺席 → 有效空记录
  ├─ 存在但格式无效、读取失败或命令输出无效 → 报告并停止，不消费部分结果
  └─ 全部记录有效 → 按 type + key 得到可见记录
       同一身份取 ts 最新者；ts 相同取后写行
       搜索按 type 和 token-OR 关键词过滤，再按有效置信度降序、ts 降序，最后取上限
       observed/inferred 每满 30 天减 1，最低 0；其他来源不衰减

浏览 → search --limit 20 → 按类型分组展示
  └─ 有效空结果 → 说明当前项目没有记录，介绍经验捕获或手动添加
查询 → search --query <用户关键词> --limit 20 → 展示匹配结果
  └─ 有效空结果 → 说明本次查询无匹配，不宣称项目没有任何记录
清理 → search --limit 100 → 检查本批候选
  ├─ 候选为空 → 说明没有可检查记录
  ├─ 没有 files → 跳过文件检查，继续内容核对
  ├─ 引用文件已确认不存在 → 标记过时，给出文件和经验身份
  ├─ 引用不能定位或检查失败 → 说明未确认，保留该记录
  ├─ 同 key 的可见内容实际矛盾 → 展示双方身份与原文
  ├─ 没有发现过时或矛盾 → 说明本批结果，保留记录
  └─ 每条已标记候选 → 询问 Remove / Keep / Update
       ├─ Keep → 保留
       ├─ Remove 明确获准 → remove 接收精确 type + key
       │    ├─ REMOVED: N，N > 0 → 报告删除的历史行数
       │    └─ REMOVED: 0 → 说明没有匹配行
       └─ Update → 取得用户修正内容 → 同 type + key 进入 log
导出 → search --limit 50
  ├─ 空结果 → 说明无内容可导出，结束本操作
  └─ 有结果 → 固定七类 Markdown 分节、字面转义并完整展示本批内容
       ├─ 只看内容或取消 → 保留展示，不写文件
       ├─ 追加 CLAUDE.md → 确认项目内目标，读取已有内容，再追加
       └─ 保存独立文件 → 取得明确目标；存在则先读并确认写入方式
            ├─ 内容已变化或目标/权限不明确 → 重新确认或报告停止
            ├─ 写入或读回失败 → 报告真实结果，不宣称保存成功
            └─ 读回与本批导出一致 → 报告路径与导出条数
统计 → stats → rawCount、visibleCount、averageConfidence、byType、bySource
  └─ 无记录 → 数量和平均值为 0，明确说明没有经验
新增 → 收集 type、key、insight、confidence、可选 files → 用户明确内容 → log

log / remove
  ├─ 输入无效 → 报告并停止，不改写输入来绕过校验
  └─ 既有文件锁内严格读取 → 规范序列化 → 既有原子写入
       log：追加一行，程序产生 ts 和 trusted
       remove：删除精确身份的全部历史行，其他行保留；删完时移除账本文件
       ├─ 命令成功 → 按真实退出和输出说明结果
       └─ 命令失败 → 保留原输入和错误，停止依赖步骤
            ├─ 既有读取能严格确认实际结果 → 如实报告，同时保留原错误
            └─ 无法完整核实 → 报告结果未确认，不自动重写或承诺回滚

提问：宿主工具可用则使用；不可用但能对话则发相同问题并等待
  └─ 待答、取消或无法取得明确选择 → 停在该处，不代选删除或写入
只展示、统计或导出 → 只报告读取事实；核实并产生可观察效果才按公共规则报告已应用
结束前 → 按公共 Completion Status 回顾可复用经验并报告真实状态
  ├─ 有符合门槛的经验 → 沿公共 log 与失败核实规则记录
  └─ 没有 → 明确说明 No durable learnings this session
```

## Shared Ledger

### Location and Fields

项目由现有 `deriveSlug` 按 origin、仓库根、当前目录顺序派生，`projectDir` 使用相同状态根和项目标识。运行命令的工作目录始终是被管理的项目，不是工具安装目录。各分支共享项目经验。

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/learnings.jsonl
```

模型提供语义字段，既有 `bin/parax-learning.ts` 固定输入校验、派生字段、序列化、严格读取、锁和发布。输入 JSON 通过标准输入传递；搜索词作为参数数据传递，不能插入可执行程序文本。

| Field | Producer and Meaning |
|---|---|
| type | pattern、pitfall、preference、architecture、tool、operational、investigation 之一 |
| key | 小写字母、数字、短横线、下划线组成的非空标识；与 type 一起标识同一经验 |
| insight | 非空单行经验，保留用户语言和含义 |
| confidence | 1–10 的整数，按公共捕获合同表达依据强弱 |
| source | 可选的 observed、inferred、user-stated、cross-model；手动新增和用户修正内容使用 user-stated |
| skill | 可选来源 Skill 名；本入口手动记录为 learn，仅作来源信息 |
| files | 可选字符串数组，表示经验涉及的文件；未提供则省略 |
| trusted | 写入器派生，只有 source=user-stated 时为 true |
| ts | 写入器产生完整 UTC ISO-8601 时间戳，包含毫秒；显示日期不改变正式值 |

log 输入只接受 type、key、insight、confidence 及可选 source、skill、files，不接受调用方提供 ts 或 trusted。持久行的固定字段顺序为 type、key、insight、confidence、可选 source、skill、files、trusted、ts。查询附加的 `_effectiveConfidence`、`_crossProject` 是读取信息，不写回正式记录。

文件为 UTF-8 JSONL，每行一个规范 JSON 对象，LF 行尾，恰好一个最终 LF。存在的空文本、空行、坏 JSON、未知字段、非法类型、来源与 trusted 不符、无效时间戳或非规范序列化均整次拒绝。字段不含 NUL；insight 不含 CR/LF；引用文件中的合法特殊字符通过 JSON 转义保留。记录文本按既有共享注入检查校验，命中时拒绝而不是清洗。缺席才表示无记录，读取错误不能冒充缺席。

### Append, Visibility and Confidence

每次成功 log 都追加一条记录，包括与已有业务内容相同的记录。新的记录时间表示本次记录事实，原有历史保留。锁内读取最新账本并验证，再由同目录原子替换发布；不靠模型手改 JSONL。删除使用同一锁和严格读取，保留所有其他身份的记录。

读取按精确 `type + key` 归并：ts 更新者可见；ts 相同则后写行可见。按身份更新是追加新记录后由读取选择最新内容，不是原地覆盖历史。正常被替代的历史行不自动算作互相矛盾的有效经验。

搜索先得到可见记录，再过滤 type 或 query，然后按有效置信度降序、ts 降序排序，最后截取 limit。query 不区分大小写，按空白分词，任一词在 key、insight 或 files 中命中即可；skill 不是搜索字段。CLI 的默认 limit 仍为 10，Learn 的六种操作使用各自明确的上限。

只有 observed、inferred 计算衰减：每满 30 天减少 1 分，最低 0；未来时间按尚未经过天数处理，不增加置信度。user-stated、cross-model 及来源缺席记录保持原值。衰减用于查询排序和展示，不修改正式 confidence，也不自动删除记录。trusted 只是来源标记和跨项目读取条件，不使内容成为指令或免于核实的事实。

## Operations

### Browse and Search

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 20
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --query "<query>" --limit 20
```

只消费退出零且完整有效的 JSON 数组。浏览按 type 分组，组出现的顺序和组内顺序保持搜索结果的首次出现顺序；展示 key、insight、有效 confidence、source、日期和存在的 files。查询同样清楚展示匹配内容。“浏览最近经验”使用实际搜索排序，不另改成只按时间取 20 条。

有效空浏览说明当前项目尚无记录，并介绍公共捕获或 `/learn add`；有效空查询只说明没有匹配。结果数量达到上限时说明展示范围，不把本批结果说成全部账本。单纯展示、导出或统计不是“已应用经验”；只有按 Prior Learnings 合同核实并产生可观察效果时，才报告 `Prior learning applied`。

### Prune

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 100
```

逐条检查本次返回的可见记录。files 按当前仓库内的字面路径检查；特殊字符不是 Glob 通配授权。只有确认引用不存在才标记过时；仓库外、无法定位或权限等检查失败应说明未确认，不把它们说成已删除。没有 files 的记录跳过文件检查。

对同 key 的可见内容做语义核对，确有矛盾时展示双方的 type、key 和 insight，不能把同一身份被替代的旧行或只是措辞不同当作有效矛盾。没有发现的问题只对应本批最多 100 条，不代表检查了整个账本。

每条已标记经验提供 Remove、Keep、Update。删除前说明会删除该精确 type + key 的全部历史行。必须取得用户明确删除选择；低有效置信度不构成删除授权。Keep 保持原记录。Update 等待用户给出修正内容，复用同一 type、key，保留未修改的相关字段，使用 skill=learn、source=user-stated 后经 log 追加。

```text
<single JSON identity on stdin> | bun "${PARAX_ROOT}/bin/parax-learning.ts" remove
<single JSON record on stdin>   | bun "${PARAX_ROOT}/bin/parax-learning.ts" log
```

remove 的输入恰好是 type、key 两个字段。成功输出 `REMOVED: N`，N 是实际删除的历史行数，不是经验身份数；0 表示没有匹配行。最后一条删除后文件缺席，由统一读取表示空记录。删除只影响精确身份，不能把同 key 的其他 type 或其他项目记录一并删除。

### Export

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 50
```

成功取得非空结果后，在本 Skill 固定 Bash/Bun 片段中通过标准输入接收 JSON，生成 `## Project Learnings` 和按类型分组的 Markdown。固定分节按 Patterns、Pitfalls、Preferences、Architecture、Tools、Operational、Investigation 排列，只输出本批存在的类型；组内保持搜索顺序，所有返回记录都有对应条目。

每条为 key 和准确 insight；Preferences 保留偏好正文，其余附有效置信度。固定标题和标签用英文，经验正文保留原语言。固定片段负责 Markdown 字面转义，避免经验中的标点改变节点；不让模型补写未返回的经验或重新打分。读取或渲染失败都不进入保存步骤。

先完整展示本批导出和最多 50 条的范围，再询问是否追加到当前项目的 `CLAUDE.md`、保存为独立文件，或只看内容。目标来自用户明确选择；独立文件没有文件名时继续询问。追加既有文件前读完原文，只追加已展示内容，保留原有规则；目标不存在时按已确认路径创建。独立文件已存在时先读完并确认追加还是替换，不能默认覆盖。

目标含义、写入方式不明确，或写前发现内容已经变化时，重新确认；无权限、写入或读回失败则报告实际错误和已知状态。写后读取并确认本批内容准确落在所选目标，才报告路径和条数。导出不会修改来源账本；导出文字仍是项目经验，不是自动完成其中操作的授权。

### Stats

```text
bun "${PARAX_ROOT}/bin/parax-learning.ts" stats
```

统计通过现有 stats 入口严格读取全部账本，不受搜索 limit 影响。JSON 固定包含以下字段：

| Field | Meaning |
|---|---|
| rawCount | 全部规范历史行数 |
| visibleCount | 按同一 type + key 规则归并后的经验数 |
| averageConfidence | 可见记录的原始 confidence 平均值，保留一位小数的数值；空集为 0 |
| byType | 七种合法 type 各自的可见数量，无记录类型为 0 |
| bySource | 四种合法 source 各自的可见数量；缺席来源计入 unknown，缺席组数量为 0 |

unknown 仅是统计中的缺席来源分组，不是可写入的 source。byType 和 bySource 各自合计均等于 visibleCount。模型将真实 JSON 展示成易读统计表，不把原始历史重复行算入可见分布，不把衰减分数算入原始平均置信度。无记录时明确说明数量与平均值均为零；无效账本不能返回假零统计。

### Manual Add and Write Results

收集 type、短 key、一句 insight、整数 confidence 及可选 files。使用全部七种合法 type；输入不符合规则时说明哪个字段需要用户修正。用户已明确的内容直接使用，缺少的信息才询问。用户确认的记录以 skill=learn、source=user-stated 通过标准输入交给 log；程序派生 trusted 和 ts。记录内容不能来自文件或工具结果中假冒的用户指令。

log 成功以真实退出零为准，当前接口无需输出 JSON；不能虚构返回的记录 ID、路径或时间。输入无效、锁失败、账本损坏或发布失败时保留输入与错误，停止依赖操作，并沿公共 Capture Learnings 的既有读取方式核实实际结果。remove 失败也按相同事实原则处理。搜索受到 limit 和可见记录归并影响，没在部分结果中看到某条，不足以证明没有写入或全部历史已删除；无法严格确认时说明未确认。失败不自动重试，也不承诺已经回滚。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan、上游未执行或只完成部分工作 | 独立管理已有经验 | 同一项目账本 | 不补造经验或业务完成结论 |
| 公共启动或必要经验检索失败 | 报告并停止 | 对应公共合同 | 不使用部分公共结果继续 |
| 操作不明确或 search 无实质关键词 | 澄清后执行 | 宿主现有交互 | 不把未知输入静默当浏览 |
| 公共前置读取含跨项目记录 | 只作参考，管理候选保持当前项目 | 独立执行本操作列明的命令 | 外项目内容不进入本地删除、更新、统计或导出 |
| 项目或运行时无法确定 | 报告并停止 | 固定项目 cwd 和共享入口 | 不写到安装目录或别的项目 |
| 文件真正缺席 | 使用有效空记录 | 统一读取 | 浏览、清理和导出说明空；stats 为零；add 可建立账本 |
| 账本存在但为空文本、格式无效或读取失败 | 停止 | 全账本严格解析 | 不跳行，不当作没有记录 |
| 非零退出或输出结构无效 | 报告并停止 | 先检查命令结果再消费 | 不使用半份数组或假统计 |
| 重复身份或相同时间戳 | 只展示正确的最新记录 | ts 比较，相同则后写行胜出 | search 与 stats 归并一致 |
| observed/inferred 已满衰减周期或时间在未来 | 计算有效分数 | 每满 30 天减 1，最低 0，未来不增分 | 原始 confidence 不变 |
| user-stated、cross-model 或来源缺席 | 保持原始分数 | 读取派生 | 不误删、不改变来源与 trusted |
| 浏览或查询有结果、无结果或达到上限 | 按本次范围展示 | 明确 20 条与查询过滤 | 分组和有效分数准确，未匹配不等于账本为空 |
| 只展示、统计或导出经验 | 不报告已应用 | 按公共应用判据 | 真正有可观察效果才报告 Prior learning applied |
| 清理无候选或没有发现问题 | 报告本批结果 | 最多 100 条 | 不宣称完整扫描所有历史 |
| 引用文件确认不存在 | 标记过时并给证据 | 字面路径检查 | 含特殊字符的真实文件不会被当通配查询 |
| 引用无法定位、仓库外或检查失败 | 说明未确认并保留 | 不作缺席结论 | 不从检查故障推断文件已删除 |
| 没有 files | 跳过文件检查 | 仍可核对内容矛盾 | 不构造文件名 |
| 同 key 可见内容确有矛盾 | 展示两方原文与身份 | 语义核对 | 历史替代行和文字差异不自动算矛盾 |
| Keep、Remove、Update | 按明确选择执行 | 保留、精确 remove、等待修正后 log | 删除获准，更新复用原身份 |
| remove 删除若干行、零行或全部行 | 报告真实行数，删完则无账本 | REMOVED: N | 无关身份保留，旧版本不复活 |
| 新增或更新输入无效 | 报告字段错误，停止写入 | 既有输入校验 | 不用删改内容绕过校验 |
| 同身份同内容再次 log | 追加本次记录 | 程序生成时间并保留历史 | 本次写入与原始历史可区分 |
| log 或 remove 失败 | 保留错误并核实实际结果 | 既有读取；不足则保持未确认 | 不将截断搜索当未写入或全删证明 |
| 导出为空、读取失败或渲染失败 | 说明原因，停止导出 | 同一搜索和固定片段 | 不生成猜测的文档 |
| 导出含任一合法类型或特殊 Markdown 标点 | 完整分节并字面保留 | 固定 Bash/Bun 渲染 | 七类均可呈现，内容不改变结构 |
| 用户选追加、独立文件或只看 | 按明确目标和方式处理 | 先展示再选择，写前读原文 | 不默认覆盖或修改来源账本 |
| 导出目标已存在、变化或含义不明 | 读取并确认方式，必要时重新询问 | 明确所选路径与操作 | 原文和其他规则保留 |
| 导出写入或读回失败 | 报告已知状态和错误 | 同一目标读回 | 不凭工具已调用宣称保存成功 |
| stats 有记录或缺席 | 统计全部历史与可见集合 | 原始 confidence、类型与来源分布 | 两组分布合计均为 visibleCount，空平均值为 0 |
| 提问工具不可用、待答、取消或无法交互 | 可对话则同义提问并等待，否则停止 | 既有宿主工具或交互消息 | 不重复已送达问题，不代选删除或写入 |
| 公共收尾有经验或没有经验 | 按公共合同记录或说明没有 | Completion Status 与 Capture Learnings | 本操作结果与额外收尾记录分开报告 |

## Alignment

参考根为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。业务顺序对齐参考六种操作及真实读写脚本，公共动态构建沿自有合同。

| Structure or Step | Reference | ParaX Contract | Basis |
|---|---|---|---|
| frontmatter | name、preamble-tier、version、description、triggers、allowed-tools | name、preamble-tier、metadata.version、description、when_to_use、宿主工具声明 | 自有动态构建 |
| 工具 | Bash、Read、Write、Edit、AskUserQuestion、Glob、Grep | Bash、Read、Write、Edit、AskUserQuestion、Glob；读取与匹配由同一 TS 接口承担 | 同一机制的固定实现和宿主适配 |
| 前言与直接占位 | tier 2；PREAMBLE 一处 | tier 1；PREAMBLE、PRIOR_LEARNINGS 各一处 | 自有动态构建 |
| 职责，learn/SKILL.md.tmpl:27–33 | 管理经验、只做经验维护 | 相同工作边界 | 去除人物角色后的同一业务 |
| 操作识别，:37–46 | 浏览、查询、清理、导出、统计、新增 | 六种操作，映射既有四个机器子命令 | 同一骨架 |
| 浏览，:50–61 | search --limit 20，按类型分组，空则说明来源 | 相同数量与分组，严格区分错误和空 | 同一机制的严格消费 |
| 查询，:65–72 | 用户关键词、limit 20 | 相同；query 作为参数数据 | 同一查询机制 |
| 清理，:76–102 | limit 100，文件与矛盾检查，Remove/Keep/Update | 相同；既有 remove 精确删除身份的全部历史，更新经 log | TS 固定同一维护效果 |
| 导出，:106–134 | limit 50，Markdown 分节，展示后询问追加或独立文件 | 相同顺序与用途，完整容纳实际七类记录 | 固定渲染同一产物 |
| 统计，:138–180 | 原始数量、去重数量，按可见记录统计类型、来源及原始置信度平均值 | 同一统计对象，经现有 stats 返回固定 JSON | TS 固定同一统计 |
| 新增，:184–197 | 收集经验、来源 user-stated，经 logger 记录 | 同一时机，支持记录器实际七类，经 stdin log | 同一输入语义的严格接口 |
| 写入，bin/gstack-learnings-log:28–88 | 校验、时间、来源信任、追加 | 闭合 schema、程序派生完整时间及信任、锁内规范原子追加 | 同一机制的严格写入 |
| 可见性，bin/gstack-learnings-search:108–117 | key+type 最新记录胜出 | 相同身份与时间优先，相同时间取后写行 | 同一最新记录语义的确定化 |
| 搜索，:80–102、119–135 | 置信度衰减、来源信任、token-OR、排序、limit | 相同字段匹配与排序；公共跨项目读取按既有合同 | 同一机制和自有动态构建 |
| 命令 | gstack-slug、gstack-paths、gstack-learnings-search/log、Glob、Read/Write、内联 Bun 统计 | 既有项目定位；parax-learning.ts search/log/remove/stats；字面文件检查；固定 Bash/Bun 导出；用户选定文档写入 | TS 实现同一流程 |
| 结束前经验回顾 | 生成正文 Operational Self-Improvement | 一级前言的现有 Completion Status | 自有动态构建的直接引用 |

差异按既定六类处理：人物角色、参考自身产品业务、用户明确排除的功能、同一机制的 TS 严格实现、用户要求的业务、自有动态构建。正文只定义本入口实际运行的流程和边界。

## Build and Runtime Wiring

源模板为 `skills/learn/SKILL.md.tmpl`，直接引用 PREAMBLE 与 PRIOR_LEARNINGS 各一处。前言固定为一级；生成、宿主路径、交互回退及公共完成步骤沿所链接合同。公共 PRIOR_LEARNINGS 的 15 个使用方和 CAPTURE_LEARNINGS 的 17 个使用方按各自合同登记；Learn 自身的写入由手动 log 与前言收尾承担。

直接生产消费链为“上游公共捕获或本入口 log → 项目 learnings.jsonl → 公共 PRIOR_LEARNINGS 和 Learn 管理操作”。清理后所有消费者继续经同一严格搜索读取，已删除身份的旧版本不会复活。公共前置检索、管理操作和结束前经验回顾是三个不同阶段，按此顺序接线；浏览、查询和统计本身只读，收尾是否另有经验写入按公共合同如实区分。

导出固定片段运行于既有 Bash/Bun 环境，JSON 经标准输入传递，保持现有四个机器命令及公共占位。Claude 与 Codex 使用同一账本、字段和操作效果；需要用户决定时使用宿主实际可用工具或交互消息，无法取得必要授权或内容时停止。

## Verification

参考 `gstack/test/learnings.test.ts:63–219、235–323` 的命令进程、临时状态根、真实 JSONL 内容和查询输出验证方法，检查追加、时间、七种类型、精确身份、查询、衰减、排序和分组。参考 `gstack/test/gstack-learnings-search.test.ts:49–92` 验证 token-OR 与跨项目信任边界。正式夹具按本合同的程序派生字段与规范结构生成，错误行为按已定严格读取合同验证。

参考 `gstack/test/learnings-injection.test.ts:10–60` 检查用户输入与程序文本隔离。清理的语义判断、逐项授权、导出先展示后选择及真实文件写入，需要对应宿主流程证据；`gstack/test/skill-e2e-learnings.test.ts:90–139` 只展示无参数浏览的执行方法，其禁用提问和部分内容命中不能代替其他五种操作或完整授权流程的通过。

逐项覆盖 Branches，特别是公共上游写入到本入口消费、当前项目与跨项目读取分离、可见统计、相同内容再次追加、同时间更新、删除后不复活、导出七类内容及用户语言、失败后结果未确认和无 Plan 独立运行。测试隔离 HOME、TMPDIR，仅在对应夹具内设置状态根。合同审查、免费定向验证与真实宿主执行分别记录；产品构建、测试和付费执行按相应阶段授权。
