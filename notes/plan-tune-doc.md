# Plan Tune Contract

## Purpose

`plan-tune` 管理当前项目的提问偏好和问答记录。用户可以直接说想做什么，也可以使用简短入口。

本入口独立运行。Plan、CASE、设计、工程评审、QA 和发布产物都不是前置输入；这些流程尚未做、只做了一部分或完全没有计划时，仍可管理已有问答记录。是否自动回答某道问题，由用户明确保存的该题偏好及安全规则决定。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 二级前言、模板展开、两宿主生成和外部宿主的工具名替换 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 公共前言各节、运行脚本与顺序 |
| [Host Documents](scripts/host-docs.md) | 安装路径和宿主元数据 |
| [Question Tuning](scripts/resolvers/preamble/gen-question-tuning.md) | 提问前检查、两宿主记录分工、事件编号和 inline-user 来源 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 提问工具、失败回退、拆分问题及实际用户决定 |
| [Question Registry](scripts/question-registry.md) | 固定题义、选项键和安全分类 |

本合同同时定义问题日志和偏好变更记录的运行时接口。公共前言按 Preamble 合同生成；问题登记的数据通过 `listQuestions` 读取。模式路由属于本 Skill 正文。

## Inputs and State

| User Intent | Handling |
|---|---|
| review、最近问了什么 | 问题频次、跟随与反对推荐的统计，最多 20 项 |
| stop asking、always ask、tune | 设置某道问题的偏好 |
| enable、disable | 开启或关闭 question_tuning |
| stats | 偏好、问答来源和标记覆盖统计 |
| audit | 频次最高的十个未标记问题 |
| 最近自动替我作了哪些决定 | 最近十条 auto-decided；可明确改成 always-ask |
| 清除某题或全部偏好 | 说明当前值和范围，明确确认后用 --clear |
| 意图或目标不清楚 | 用自然语言说明可选操作，取得选择后执行 |

状态目录记为 `STATE=${PARAX_STATE_ROOT:-$HOME/.parax}`，项目状态目录记为 `PROJECT=$STATE/projects/$SLUG`。SLUG 按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) 的项目标识算法推导；同次调用、Hook 和 CLI 使用同一业务 cwd 与项目标识；Codex 会话导入例外，逐份按会话记录的工作目录确定项目，该目录不存在时用本次调用的工作目录。目录定位错误不能换到 unknown 或安装仓库继续写入。

| Path | Scope | Producer | Consumer |
|---|---|---|---|
| 配置项 question_tuning | 用户全局开关，默认 false | `parax-config.ts` get/set | 前言、问答 Hook、偏好检查 |
| `$STATE/.question-tuning-prompted` | 用户全局启用询问标记 | 本 Skill 的启用询问 | Consent gate |
| `$PROJECT/question-preferences.json` | 项目逐题偏好 | preference --write/--clear | --check、Hook、查看与统计 |
| `$PROJECT/question-events.jsonl` | 项目偏好变更记录 | preference --write 成功后追加 | 用户核对偏好的设置来源 |
| `$PROJECT/question-log.jsonl` | 项目问答记录 | question-log 追加 | 查看、统计 |

项目机器产物放在固定项目状态目录；用户全局开关及其询问标记是全局的。项目之间的偏好、日志和统计相互独立。

## Flow

```text
进入 Plan Tune → 二级前言 → 取得真实开关与当前项目
  ├─ 定位、配置或所需正式状态无效 → 报告准确错误，停止依赖分支
  └─ 所有请求先按当前状态做启用检查，再执行尚未满足的用户请求
       启用检查
          ├─ true → 接着处理用户请求
          └─ false → 读取启用标记
               ├─ 已有标记 → 接着处理用户请求
               └─ 标记缺席 → 询问是否启用（按当前开关与已保存的偏好正常询问或自动决定）
                    ├─ 启用 → 保存启用标记、开启
                    ├─ 取消 → 保存启用标记、保持关闭，结束
                    └─ 未答或无法取得决定 → 等待或停止，不伪造选择
       启用检查完成后执行尚未完成的用户请求；同次已完成的开关不重复
         ├─ 意图不清楚 → 问清后路由；无答复停在当前状态
         ├─ enable/disable → config set → 回读并说明真实状态
         ├─ review/auto-decisions/audit → 日志逐行读取、跳过坏行 → 本地聚合 → 限量展示
         ├─ stats → 偏好和日志分别读取
         │    ├─ 该部分成功 → 展示结果，接着处理另一部分
         │    └─ 该部分失败 → 报告具体错误，接着处理另一部分，保留失败结果
         ├─ 设置偏好 → 明确题目和意图 → 来源和安全分类检查
         │    ├─ 非用户来源，或单向题设 never-ask、ask-only-for-one-way → 拒绝写入，说明原因
         │    └─ 通过 → --write 并追加偏好变更记录 → 回读确认
         └─ 清除偏好 → 明确目标及确认 → --clear → 回读确认

偏好读取 → 校验 JSON 对象及每个问题编号和偏好值
  ├─ 内容合法 → 使用整张表，接受键序、空白和换行差异
  └─ 内容无效或读取失败 → 报告错误，停止依赖操作

问答生产与后续消费
  开关关闭 → 停止自动问答记录和自动决定；历史状态仍可显式管理
  开关开启 → 提问前检查/Hook → 明确偏好与安全规则 → 正常问或自动决定
    → 各宿主的单一记录者 → 追加/去重，已有行原样保留
       ├─ 新记录发布成功 → 供查看和统计使用
       ├─ 重复事件 → DEDUP，保留原记录
       └─ 记录失败 → 如实报告，不伪造记录或整轮成功
  Claude 提问后的答案对象 → 先按问题原文匹配，未匹配时合并空白并忽略大小写再匹配
    ├─ 匹配成功 → 用同一键读取答案和注释，再记录
    └─ 仍未匹配 → 单题单答时配对；其余记为 __unknown__
  Codex 显式导入 → 逐份按会话记录的工作目录确定项目（目录不存在时用本次调用的目录）
    → 逐个找带登记标记或 D 编号标题的提问 → 取其后下一条用户消息
    ├─ 回答非空 → 按字母或选项开头文字取选项，对不上记回答前 64 字符 → 按事件身份记录及去重
    └─ 没有用户消息或回答为空 → 跳过这道题
```

## Consent

先读取真实开关和项目，再执行尚未满足的用户意图。开关为 false 时读取启用标记，缺席时询问是否启用；开关为 true 时直接处理请求。明确的 enable 或 disable 请求同样遵循这个顺序。

启用询问说明本地问答记录和显式逐题偏好。提供启用、取消两项。得到明确选择后保存全局启用询问标记；启用就开启，取消保持关闭并结束。未收到回答不等于取消。

本入口的启用题和清除确认题登记为 two-way，按当前开关和公共 Question Tuning 处理。本合同中的确认可以来自用户本次回答或符合这些规则的自动决定；模型建议不能自行授权。单向、安全和拆分规则照常适用。无法取得有效决定时停止；已有可确认的当前决定直接沿用。普通提问失败遵从公共工具回退。

开启和关闭均调用 `parax-config.ts set question_tuning true|false`，成功后 get 回读并输出准确的新 `QUESTION_TUNING: true|false`，更新本次调用判断开关时使用的值；显式开启同时保存启用标记。该输出只更新本 Skill 已明确改变的状态，不重跑公共前言、首次提示或配置流程。关闭不删除历史数据。关闭时仍能显式查看和预存偏好；告知偏好处于已保存但未生效状态。

## Question Inspection and Preferences

问题统计使用 `parax-question-log.ts --stats`：对象只含 status、log_path、record_count、question_count、rows 这几个字段。status 只有 absent 或 ready。每行是 question_id、count、skill、question_summary、followed、overridden、auto_decided；按 count 降序、question_id 字面升序。模型只接收需要展示的前 20 项，长日志留在本地处理。

展示次数、跟随/反对推荐数量及自动决定数量。follow-rate 的分母是 followed+overridden，分母为零显示未知；未知选择不计作反对。多次反对只是建议用户调整的线索，不直接写偏好。无日志说明未记录过，不把关闭状态下的未来记录说成必然发生。

明确题目与偏好时直接执行；题目不清楚时列前五项及摘要，偏好不清楚时复述拟设结果并等待确认。三种值固定为 always-ask、never-ask、ask-only-for-one-way。写入用 `--write`，输入为 question_id、preference、source 和可选 free_text；本入口 source=plan-tune，其他 Skill 的当前用户消息发起的调整为 inline-user。来源标签只是一项校验，调用者还须确认真实用户意图。偏好写入后向 `question-events.jsonl` 追加一行变更记录，字段依次为 ts、event_type=preference-set、question_id、preference、source 和可选 free_text。

用户文本通过 JSON.stringify 与参数数组或标准输入传递，不能直接插入 Shell 单引号或 Bun 源码。包装命令传播子进程失败；退出零并用 --read 回读目标值后才确认保存。被判定为非用户来源的退出 2 不重试。free_text 使用原意，遵循长度与注入校验，不为通过校验编造别的话。

one-way 始终询问。对登记为 one-way 的问题，写入 never-ask 或 ask-only-for-one-way 返回明确错误；always-ask 可以保存。拆分链始终询问；hash-only 的 hook-… 只用于观察，不能宣称给它保存偏好就会生效。偏好 Hook 只对带 `<parax-qid:…>` 标记的问题使用偏好；它和 --check 对登记题用登记分类，对未登记题按摘要关键词分类，判为单向的照常询问。推荐项缺失、歧义、多题中任一项不适用自动决定时，让实际问题到达用户。Claude 的 PreToolUse 提问 Hook 自动决定时使用 deny 协议并提供准确决定原因，正常提问时退出零且 stdout 为空。

偏好文件保存问题编号到三种偏好值的映射，写出时按 question_id 排序。读取时校验整个 JSON 对象及每个问题编号和偏好值，接受合法 JSON 的键序、空白和换行差异；按 Object.hasOwn 取值、不取原型链上的值。写入使用文件锁与原子发布；真缺席视为空映射。同值写入可保持文件不变。显式清除单题或全部须先展示准确范围并确认，用 --clear；未存在的题保持 NOOP，不能把坏文件当空表覆盖。

## Shared Question Log

正式日志使用 UTF-8、LF、逐行紧凑 JSON 和恰好一个最终 LF。持久字段顺序固定如下；可选值缺席就省略：

```text
skill, question_id, question_summary, source,
tool_use_id?, question_event_id?, free_text?, category?, door_type?, options_count?,
user_choice, recommended?, followed_recommendation?, session_id?, ts
```

skill 和 question_id 为不超过 64 字符的 kebab-case。question_summary 非空、最多 200 字符；user_choice 非空、最多 64；recommended 最多 64；session_id 最多 64；tool_use_id 最多 128；free_text 最多 300。输入规范化把 LF 换成空格并截到相应上限，拒绝 NUL/CR；持久读取必须已经是规范值。摘要经过共享注入检查。options_count 为 1–26 整数，category 和 door_type 可选，取值限于登记表的类型。时间由程序写为含毫秒的 UTC ISO-8601。

skill 由记录者填写：模型在 Claude 和 Codex 上写日志时记当前 Skill；Claude 的两个问题 Hook 判断不了正在运行的 Skill，记 unknown；Codex 会话导入记 codex。不从自然语言猜 Skill 名称。选项键通过 resolveOptionKey 或模型记录规则取得；显示文字无法准确匹配时保留实际原文。followed_recommendation 由 user_choice 与 recommended 去除末尾推荐标记后比较产生；推荐缺席或 choice 为 __unknown__ 时该键缺席。

Claude 提问后的 answers 对象先按问题原文查找，未匹配时将空白合并为一个空格、去掉首尾空白并忽略大小写再查找；仍未匹配时，仅单题单答直接配对，其余记为 __unknown__。答案和 annotations 中的注释使用同一匹配键。

| Source | Producer and Use |
|---|---|
| hook | Claude PostToolUse 记录实际选项 |
| auq-other | Claude PostToolUse 提供的真实自由回答或注释，同时带 free_text |
| auto-decided | Hook 拦截时由 Hook 写；模型在调用工具前自动决定时由模型写 |
| agent | 模型按 Question Tuning 规则写：Codex 正常提问取得回答后写，带提问前生成的 question_event_id；Claude 没有通过提问工具拿到回答、改用文字取得能对应这道题的回答后写 |
| codex-import-marker、codex-import-pattern | Codex 会话导入补录：带登记标记的提问记 codex-import-marker；其余按摘要和选项生成 hook- 编号，记 codex-import-pattern；导入记录不带 free_text |

Codex 会话导入按每份会话记录的工作目录确定写进哪个项目的日志，该目录不存在时用本次调用的工作目录；然后逐个找带登记标记或 D 编号标题的提问，取它后面的第一条用户消息作为回答；没有用户消息或这条消息去掉首尾空白后为空，就跳过这道题。回答以字母开头时按字母取对应选项，否则取开头文字出现在回答里的选项，都对不上就记回答的前 64 个字符；登记题再把选项文字换成登记的选项键。提问带事件编号标记时一并记录 question_event_id，与模型当时写的记录按下面的规则去重。

question_event_id 为 UUID v4；有它时按该值跨来源去重，否则有 tool_use_id 时按 source+tool_use_id 去重，没有两者时按真实新记录追加。一次调用里问了多道题时，每道题各自取得独立的调用编号，分别去重；Codex 会话导入用会话编号和该提问在会话中的位置得到稳定的调用编号，同一会话重复导入得到同一编号。去重检查完整日志，不覆盖已有行。普通写入接收上述语义字段和可选 ts，不接收 followed_recommendation。

所有读取者使用同一逐行解析规则，包含 --read 和 --stats。空行忽略；解析不了，或字段缺少、多出、类型或取值不合上面的规则、派生值不符的行跳过，其余照常使用；键顺序或空格不同的合法 JSON 照常读取。真缺席是无记录；文件读不了（如权限错误）是错误，不能冒充缺席。统计用完整日志，不先截尾。

追加使用日志锁，读取最新完整状态后原子发布并回读本次写入的行；已有行（包括跳过的坏行）原样保留，不改写也不删除。

正式 JSON 写出时采用固定字段顺序、两空格缩进和一个最终 LF；问题日志和偏好变更记录为 JSONL，写入器每行写一个规范 JSON 对象。这两个日志都逐行读取：解析不了或字段不合各自规则的行跳过，其余照常使用；追加时已有行原样保留。各文件分别加锁、原子写入并读回，不把多个文件称为一个事务。无效输出保留具体错误及实际落盘情况，不自动重试或用 Shell 修补正式状态。

## Statistics

stats 分别读取偏好 --stats 和日志 --read/--stats，各自成功时展示结果；一部分读取失败时报告具体错误，另一部分照常读取和展示，保留本次统计的失败结果。在固定 Bash/Bun 片段中聚合：总记录、六种 source 的数量、非 hook-… 的 marked 数量与百分比和自动决定数量。marked 表示带稳定编号，不等于已登记或可自动决定。零记录时 marked 百分比为零。偏好统计包括 TOTAL、ALWAYS_ASK、NEVER_ASK、ASK_ONLY_ONE_WAY、INERT_ONE_WAY；单向题上保存的 never-ask 或 ask-only-for-one-way 算 inert，不计作有效自动偏好。

自动决定列表取日志中 source=auto-decided 的最后十条并倒序，展示时间、问题、选项和摘要；用户确认后可改成 always-ask。audit 对 hook-… 分组计数，按频次降序取十项，展示摘要与能确认的来源；只建议应在哪道实际问题处补稳定标记，不修改其他 Skill。无匹配记录与读取失败分开说明。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan、上游缺席或部分完成 | 独立管理本项目记录 | 同一项目定位 | 照常管理本项目的问答记录 |
| 配置、定位、目录或必需文件无效 | 停止依赖操作 | 严格读取及真实错误 | 不用空状态掩盖失败 |
| 两个控制题需要决定 | 按当前开关和已存偏好正常询问或自动决定 | Question Tuning 与提问规则 | 取得有效决定后，执行与决定对应的业务分支 |
| 开关已开启 | 直接处理尚未满足的请求 | 跳过启用标记读取 | 标记不可用时仍可查看和关闭 |
| 首次关闭且无启用标记 | 询问两项选择 | Consent gate | 实际选择后才写标记和开关 |
| 启用、取消 | 分别开启、关闭结束 | 按顺序做入口检查 | 下次检查按真实文件判断 |
| 已明确 enable/disable | 先按条件做启用检查，再执行尚未满足的开关请求 | config set/get；开启写启用标记 | 开关请求不提前，同次已完成的决定不重复执行 |
| 意图、问题或偏好不明 | 问清后继续 | 模式菜单或前五问题 | 未答不代选 |
| 明确设置偏好 | 正确来源写入并追加变更记录 | --write 后 --read | 值、来源和开关状态准确 |
| 合法偏好 JSON 的排版或键序不同 | 按内容读取 | 校验对象及全部键值 | 查看、检查、统计、写入和清除照常使用；修改后规范写出 |
| 明确清除偏好 | 先展示范围并确认，再清除 | --clear 后 --read | 范围和清除结果准确 |
| 非用户来源、单向题设 never-ask 或 ask-only-for-one-way | 拒绝写入 | 来源检查与 one-way 分类 | 退出 2 不重试；不得声称生效 |
| hash-only、拆分链、无唯一推荐、多题混合 | 如实说明适用性，保留提问 | --check 与 Hook | 不据保存值跳过必须提问 |
| 带标记的未登记题 | 按摘要关键词分类：单向照常询问，双向按偏好处理 | --check 与 Hook | 两处分类一致 |
| Claude answers 对象的键有变化 | 依次按原文、规范化文字、单题单答配对 | 答案和注释使用同一键 | 多题未匹配时保留未知选择 |
| 日志缺席、全是有效记录、含坏行、文件读不了 | 分别无记录、聚合、跳过坏行后聚合、报错 | 同一逐行 reader | 坏行在任何位置都跳过；追加保留坏行 |
| Codex 导入：下一条用户消息含有回答 | 记为这道题的回答 | 下一条用户消息；字母或选项开头文字匹配，对不上记前 64 字符 | 按事件身份去重，重复导入不多记 |
| Codex 导入：没有后续用户消息或第一条为空 | 跳过 | 不再向后寻找回答 | 不制造答案 |
| Codex 导入：会话属于不同项目 | 会话记录的工作目录存在时写进它所属项目的日志；不存在时写进本次调用目录对应的项目 | 逐份按会话记录的工作目录或本次调用的目录确定项目 | 按实际写入的项目计入统计 |
| 同事件重复或真实新事件 | DEDUP 或追加 | 事件编号/来源调用编号、写锁 | 计数不重复，已记录行原样保留 |
| 问答记录或偏好写入失败 | 如实报告 | 保留具体错误及实际落盘情况 | 不伪造记录或保存成功，不自动重试 |
| stats 的偏好或日志读取失败 | 报告具体错误，继续另一部分 | 两部分独立读取和展示，整体保留失败结果 | 成功结果保留，失败部分如实说明 |
| stats、自动决定、audit 为零或有结果 | 按各自范围展示 | 本地聚合及 20/10/10 上限 | 来源、分母如实 |
| 明确关闭 | 停自动记录和自动决定 | 保留历史文件 | 管理入口仍可用，不说偏好已生效 |

## Build and Runtime Wiring

源模板为 `skills/plan-tune/SKILL.md.tmpl`，模板开头是 PREAMBLE。前言为二级；生成和宿主路径按 [Skill Build](scripts/gen-skill-docs.md) 与 [Host Documents](scripts/host-docs.md)。frontmatter 写 `name: plan-tune`、`preamble-tier: 2`，工具声明为 Bash、Read、AskUserQuestion，固定读写都通过下面的 TS 入口完成。

运行入口为 `parax-config.ts`、`parax-question-log.ts`、`parax-question-preference.ts`、`parax-codex-session-import.ts`。统计聚合在固定 Bash/Bun 片段中按各文件的读取规则调用共享的读取和事务函数；读取、校验、锁与序列化由 CLI、Hook 和片段共用。

两宿主的运行时目录包含 bin、lib、scripts、hosts；生产 dependencies 及其传递依赖由 setup 复制交付。内联 Bun 程序显式取得宿主改写后的运行目录，与同段 Shell 命令调用同一套运行文件。公共 Question Tuning 按登记表输出选项键并调用检查和日志命令。登记题只绑定对应 Skill 实际会问的问题，接线以 Question Registry 合同为准。

## Verification

启用条件：在隔离状态下检查条件、标记和模板文字。问题日志和偏好按 `test/question-log.test.ts`、`test/question-preference.test.ts`、`test/question-hooks.test.ts` 的做法，用实际 CLI/Hook 输入并读回文件。

自然语言查看：调用入口并核对输出。Hook 和导入：用真实命令并读回文件。启用和偏好：用真实宿主事件和正式读回结果核对。全部 Branches 逐项覆盖，重点核对两宿主来源差异、Codex 导入的下一条用户消息配对与去重分开检查、偏好变更记录随写入追加、失败时如实报告实际落盘。

测试隔离 HOME、TMPDIR 和各自测试的状态目录。用实际 CLI 核对合法 JSON 排版和全部键值校验，用 Hook 输入核对答案与注释的关联；在两宿主默认目录和显式目录下执行正文片段，核对已开启时跳过启用标记、统计一部分失败时另一部分仍可展示。
