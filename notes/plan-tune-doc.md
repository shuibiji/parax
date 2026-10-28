# Plan Tune Contract

## Purpose

`plan-tune` 管理当前项目的提问偏好，展示用户自己声明的开发习惯与问答记录产生的观察结果，并把用户的自由回答整理成可逐项确认的偏好、声明调整或记忆建议。用户可以直接说想做什么，也可以使用简短入口。

本入口独立运行。Plan、CASE、设计、工程评审、QA 和发布产物都不是前置输入；这些流程尚未做、只做了一部分或完全没有计划时，仍可管理已有问答记录。观察分值只供查看和解释；是否自动回答某道问题，由用户明确保存的该题偏好及安全规则决定。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 二级前言、唯一 PREAMBLE 引用、两宿主生成和外部宿主的工具名替换 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 公共前言各节、运行脚本与顺序 |
| [Host Documents](scripts/host-docs.md) | 安装路径和宿主元数据 |
| [Question Tuning](scripts/resolvers/preamble/gen-question-tuning.md) | 提问前检查、两宿主记录分工、事件编号和 inline-user 来源 |
| [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) | 提问工具、失败回退、拆分问题及实际用户决定 |
| [Question Registry](scripts/question-registry.md) | 固定题义、选项键、安全分类和 signal_key |
| [Learn](learn-doc.md) | 用户主动管理项目经验；其账本与本入口问答记忆分别由各自接口消费 |

本合同同时定义问题日志、偏好变更记录、画像和提炼的运行时接口。公共前言按 Preamble 合同生成；问题登记的数据通过 `listQuestions` 读取。声明问答、提案展示和模式路由属于本 Skill 正文。

## Inputs and State

| User Intent | Handling |
|---|---|
| profile、vibe、看看我的开发习惯 | 查看声明与符合展示条件的观察结果 |
| review、最近问了什么 | 问题频次、跟随与反对推荐的统计，最多 20 项 |
| stop asking、always ask、tune | 设置某道问题的偏好 |
| update profile、调整我的习惯 | 展示原值与拟改值，确认后修改声明 |
| gap | 查看声明与观察的差距 |
| setup | 逐题进行五项自我声明 |
| distill、dream、整理自由回答 | 明确外部调用范围后提炼，再逐项审查建议 |
| enable、disable | 开启或关闭 question_tuning |
| stats | 偏好、问答来源、标记覆盖、样本及提炼费用统计 |
| audit | 频次最高的十个未标记问题 |
| 最近自动替我作了哪些决定 | 最近十条 auto-decided；可明确改成 always-ask |
| 某项观察是怎么来的 | 按指定维度展示实际贡献记录和增量 |
| 清除某题或全部偏好 | 说明当前值和范围，明确确认后用 --clear |
| 意图或目标不清楚 | 用自然语言说明可选操作，取得选择后执行 |

状态目录记为 `STATE=${PARAX_STATE_ROOT:-$HOME/.parax}`，项目状态目录记为 `PROJECT=$STATE/projects/$SLUG`。SLUG 按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) 的项目标识算法推导；同次调用、后台子进程、Hook 和 CLI 使用同一业务 cwd 与项目标识；Codex 会话导入例外，逐份按会话记录的工作目录确定项目，该目录不存在时用本次调用的工作目录。目录定位错误不能换到 unknown 或安装仓库继续写入。

| Path | Scope | Producer | Consumer |
|---|---|---|---|
| 配置项 question_tuning | 用户全局开关，默认 false | `parax-config.ts` get/set | 前言、问答 Hook、偏好检查 |
| `$STATE/.question-tuning-prompted` | 用户全局启用询问标记 | 本 Skill 的启用询问 | Consent gate |
| `$PROJECT/.declared-setup-prompted` | 当前项目声明询问标记 | 五题设置完成或用户明确退出 | Setup gate |
| `$PROJECT/question-preferences.json` | 项目逐题偏好 | preference --write/--clear | --check、Hook、查看与统计 |
| `$PROJECT/question-events.jsonl` | 项目偏好变更记录 | preference --write 成功后追加 | 用户核对偏好的设置来源 |
| `$PROJECT/question-log.jsonl` | 项目问答记录 | question-log 追加、提炼标记回写 | 查看、统计、推导、trace、提炼 |
| `$PROJECT/developer-profile.json` | 项目声明与观察 | 初始化、声明写入、derive | profile、gap、stats、声明调整 |
| `$PROJECT/distillation-proposals.json` | 本项目最新一批建议 | distill、apply | 待审门、建议展示和逐项应用 |
| `$PROJECT/free-text-memory.json` | 本项目已确认问答记忆 | memory-nugget 应用 | 提问前的相关记忆读取 |
| `$PROJECT/sessions/<session-id>/memory-cache.json` | 当前项目 Claude 会话的记忆快照 | Hook 首次读取正式记忆 | 同一 Claude 会话后续提问 |
| `$PROJECT/distill-cost.jsonl` | 本项目提炼运行费用记录 | 成功提炼的费用写入 | --status、stats |

项目机器产物放在固定项目状态目录；用户全局开关及其询问标记是全局的。项目之间的声明、日志、提案、记忆和统计相互独立。session-id 作为单个安全路径段校验；缺失或无效时直接读取正式记忆，不能用它拼出越界目录。

## Flow

```text
进入 Plan Tune → 二级前言 → 取得真实开关与当前项目
  ├─ 定位、配置或所需正式状态无效 → 报告准确错误，停止依赖分支
  └─ 所有请求先按当前状态进入下列入口检查，再执行尚未满足的用户请求
       隐式门按顺序执行；三个控制题按当前开关与已保存的偏好正常询问或自动决定
       1. false 且启用标记缺席 → 询问是否启用
          ├─ 启用并设置 → 保存启用标记、开启 → 五题设置
          ├─ 启用但暂不设置 → 保存启用标记、开启 → 本次略过设置
          ├─ 取消 → 保存启用标记、保持关闭，结束
          └─ 未答或无法取得决定 → 等待或停止，不伪造选择
       2. true、declared 为空且项目设置标记缺席 → 五题设置
          本次刚选择暂不设置时略过；下一次调用再检查
          ├─ 逐题取得回答或合规自动决定 → 每题保存所选声明；完成后写设置标记并展示
          ├─ 明确退出 → 保留已保存答案、写设置标记并说明未完成
          └─ 未答、工具/写入失败 → 停在本题，报告实际已保存部分
       3. 最新提案中有 applied_at 缺席项 → 尚无完整应用确认
          先严格读正式目标，展示现值、本次效果及可能重复增加/追加的风险
          相同内容存在不证明本提案成功，不据此自动补标记
          ├─ 本项决定为按当前状态执行这次变更 → 本批快照随 --proposal N 送入
          │    → 锁内核对本项 → 按 kind 应用 → 标记 applied_at
          ├─ 本次保持现状 → 保留待确认项，继续下一项
          └─ 取消、未答、内容变化或执行失败 → 停止，不换用新内容或自动重试
       门处理后执行尚未完成的用户请求；同次已完成的开关、setup 或审查不重复
         ├─ 意图不清楚 → 问清后路由；无答复停在当前状态
         ├─ enable/disable → config set → 回读并说明真实状态
         ├─ setup → 五题设置，可显式重跑
         ├─ profile/vibe/gap/观察依据 → 画像严格读取；观察依据另逐行读取日志、跳过坏行
         │    ├─ 画像缺席 → 初始化空声明和中立基线；坏文件 → 停止
         │    ├─ profile/vibe 的观察列：四项门槛不足 → 逐项说明缺口；满足 → 展示实际贡献
         │    ├─ gap → 逐个展示已声明维度的差距档位，不自动修改声明
         │    └─ trace → 合法维度展示实际贡献；无贡献说明；非法维度报错
         ├─ review/stats/auto-decisions/audit → 日志逐行读取、跳过坏行；stats 用到的偏好和画像严格读取 → 本地聚合 → 限量展示
         ├─ 设置偏好 → 明确题目和意图 → 安全分类 → --write 并追加偏好变更记录 → 回读确认
         ├─ 清除偏好 → 明确目标及确认 → --clear → 回读确认
         ├─ 调整声明 → 展示原值、拟改值 → 确认本次变更 → 原子写入并回读
         └─ distill/dream
              ├─ 有尚无完整应用确认的旧建议 → 说明新提炼会替换列表，确认后继续
              ├─ 正式日志缺席 → NO_LOG；没有合格自由回答 → NO_FREE_TEXT
              ├─ dry-run → 展示待发送输入，不调用模型、不修改处理标记
              ├─ 认证/依赖不可用 → 准确报错，不改认证
              ├─ background → 启动相同流程，报告仅已启动；后续调用查看结果
              └─ sync → 已获准 SDK 调用 → 严格校验响应与引用
                   ├─ 失败 → 保留输入和实际错误，不称提炼完成
                   └─ 有效响应 → 过滤低置信度建议
                        → 发布最新建议 → 回写本批 distilled_at → 追加费用
                        ├─ 任一步失败 → 报实际落盘与未确认部分，停止
                        └─ 完整成功 → 报数量及已知费用，未知费用单列 → 审查本批待确认项

问答生产与后续消费
  开关关闭 → 停止自动问答记录、自动决定及记忆注入；历史状态仍可显式管理
  开关开启 → 提问前检查/Hook → 明确偏好与安全规则 → 正常问或自动决定
    → 各宿主的单一记录者 → 追加/去重，已有行原样保留
       ├─ 新记录发布成功 → 非阻塞 derive，重读本项目日志并跳过坏行
       ├─ 重复事件 → DEDUP，保留原记录与 distilled_at
       └─ 记录/derive 失败 → 如实报告该环节，不伪造样本或整轮成功
  Codex 显式导入 → 逐份按会话记录的工作目录确定项目（目录不存在时用本次调用的目录）
    → 逐个找带登记标记或 D 编号标题的提问 → 取其后下一条用户消息
    ├─ 有用户消息 → 按字母或选项开头文字取选项，对不上记回答前 64 字符 → 按事件身份记录及去重
    └─ 没有用户消息 → 跳过这道题
  已确认记忆
    ├─ Claude Hook 有合法 session_id → 本项目该会话快照；缺缓存时读取正式文件
    └─ Claude 无合法编号，或 Codex --check → 直接读取本项目正式记忆
    → 按当前登记题的 signal_key 匹配 → 最新三条相关记忆
    → 作为数据提供给提问上下文；自动作答仍只由明确偏好决定
```

## Entry Gates and Consent

先执行启用、声明设置、待审建议三个门，再执行尚未满足的用户意图。门的条件使用当前严格读取结果；明确的 enable 或 disable 请求同样在入口检查之后处理。待审建议仍须逐项取得实际决定。

启用询问说明本地问答记录、显式逐题偏好和仅供观察的画像。提供启用并设置、启用但暂不设置、取消三项。得到任一明确选择后保存全局启用询问标记；前两项开启，取消保持关闭并结束。未收到回答不等于取消。选择暂不设置只跳过本次五题；项目设置标记仍缺席时，后续调用按 Setup gate 判断。

五项声明按 scope_appetite、risk_tolerance、detail_preference、autonomy、architecture_care 顺序逐题处理，每题按偏好规则正常询问或自动决定。分别询问范围大小、行动谨慎程度、解释详略、希望代为决定的程度、设计质量与尽快交付的取舍。低、平衡、高固定为 0.25、0.5、0.85；每题明确含义，取得本题决定后仅写该维度及 declared_at。显式 setup 可重跑；中途退出保留已回答项。只有完成或用户明确退出才写设置标记，写入或工具失败不能伪称用户拒绝。

本入口的启用、声明和变更确认题均登记为 two-way，按当前开关和公共 Question Tuning 处理。默认正常询问；已有显式偏好满足自动作答条件时，采用本题唯一推荐项，告知所用偏好并按 Question Tuning 的宿主分工记录 auto-decided。本合同中的确认可以来自用户本次回答或符合这些规则的自动决定；画像、记忆或模型建议不能自行授权。单向、安全和拆分规则照常适用。无法取得有效决定时停止；已有可确认的当前决定直接沿用。普通提问失败遵从公共工具回退；错误可能发生在问题已经展示之后时保持待答，不重复发问。

开启和关闭均调用 `parax-config.ts set question_tuning true|false`，成功后 get 回读并输出准确的新 `QUESTION_TUNING: true|false`，更新本次调用判断开关时使用的值；显式开启同时保存启用标记。该输出只更新本 Skill 已明确改变的状态，不重跑公共前言、首次提示或配置流程。关闭不删除历史数据。关闭时仍能显式查看、预存偏好、设置声明及管理已存提案；告知偏好处于已保存但未生效状态。显式提炼历史回答另有其外部调用授权，开关本身不代表这项授权。

## Question Inspection and Preferences

问题统计使用 `parax-question-log.ts --stats`：对象只含 status、log_path、record_count、question_count、rows 这几个字段。status 只有 absent 或 ready。每行是 question_id、count、skill、question_summary、followed、overridden、auto_decided；按 count 降序、question_id 字面升序。模型只接收需要展示的前 20 项，长日志留在本地处理。

展示次数、跟随/反对推荐数量及自动决定数量。follow-rate 的分母是 followed+overridden，分母为零显示未知；未知选择不计作反对。多次反对只是建议用户调整的线索，不直接写偏好。无日志说明未记录过，不把关闭状态下的未来记录说成必然发生。

明确题目与偏好时直接执行；题目不清楚时列前五项及摘要，偏好不清楚时复述拟设结果并等待确认。三种值固定为 always-ask、never-ask、ask-only-for-one-way。写入用 `--write`，输入为 question_id、preference、source 和可选 free_text；本入口 source=plan-tune，其他 Skill 的当前用户消息发起的调整为 inline-user。来源标签只是一项校验，调用者还须确认真实用户意图。偏好写入后向 `question-events.jsonl` 追加一行变更记录，字段依次为 ts、event_type=preference-set、question_id、preference、source 和可选 free_text。

用户文本通过 JSON.stringify 与参数数组或标准输入传递，不能直接插入 Shell 单引号或 Bun 源码。包装命令传播子进程失败；退出零并用 --read 回读目标值后才确认保存。被判定为非用户来源的退出 2 不重试。free_text 使用原意，遵循长度与注入校验，不为通过校验编造别的话。

one-way 始终询问。对登记为 one-way 的问题，写入 never-ask 或 ask-only-for-one-way 返回明确错误；always-ask 可以保存。拆分链始终询问；hash-only 的 hook-… 只用于观察，不能宣称给它保存偏好就会生效。偏好 Hook 只对带 `<parax-qid:…>` 标记的问题使用偏好；它和 --check 对登记题用登记分类，对未登记题按摘要关键词分类，判为单向的照常询问。推荐项缺失、歧义、多题中任一项不适用自动决定时，让实际问题到达用户。

偏好文件只保存按 question_id 排序的映射。读取时严格读取整个文件，按 Object.hasOwn 取值、不取原型链上的值；写入使用文件锁与原子发布；真缺席视为空映射。同值写入可保持文件不变。显式清除单题或全部须先展示准确范围并确认，用 --clear；未存在的题保持 NOOP，不能把坏文件当空表覆盖。

## Shared Question Log

正式日志使用 UTF-8、LF、逐行紧凑 JSON 和恰好一个最终 LF。持久字段顺序固定如下；可选值缺席就省略：

```text
skill, question_id, question_summary, source,
tool_use_id?, question_event_id?, free_text?, category?, door_type?, options_count?,
user_choice, recommended?, followed_recommendation?, session_id?, ts, distilled_at?
```

skill 和 question_id 为不超过 64 字符的 kebab-case。question_summary 非空、最多 200 字符；user_choice 非空、最多 64；recommended 最多 64；session_id 最多 64；tool_use_id 最多 128；free_text 最多 300。输入规范化把 LF 换成空格并截到相应上限，拒绝 NUL/CR；持久读取必须已经是规范值。摘要经过共享注入检查。options_count 为 1–26 整数，category 和 door_type 可选，取值限于登记表的类型。时间由程序写为含毫秒的 UTC ISO-8601。

skill 由记录者填写：模型在 Claude 和 Codex 上写日志时记当前 Skill；Claude 的两个问题 Hook 判断不了正在运行的 Skill，记 unknown；Codex 会话导入记 codex。不从自然语言猜 Skill 名称。选项键通过 resolveOptionKey 或模型记录规则取得；显示文字无法准确匹配时保留实际原文，画像不补猜权重。followed_recommendation 由 user_choice 与 recommended 去除末尾推荐标记后比较产生；推荐缺席或 choice 为 __unknown__ 时该键缺席。

| Source | Producer and Use |
|---|---|
| hook | Claude PostToolUse 记录实际选项 |
| auq-other | Claude PostToolUse 提供的真实自由回答或注释，同时带 free_text；可进入提炼 |
| auto-decided | Hook 拦截时由 Hook 写；模型在调用工具前自动决定时由模型写 |
| agent | 模型按 Question Tuning 规则写：Codex 正常提问取得回答后写，带提问前生成的 question_event_id；Claude 没有通过提问工具拿到回答、改用文字取得能对应这道题的回答后写 |
| codex-import-marker、codex-import-pattern | Codex 会话导入补录：带登记标记的提问记 codex-import-marker；其余按摘要和选项生成 hook- 编号，记 codex-import-pattern；导入记录不带 free_text |

Codex 会话导入按每份会话记录的工作目录确定写进哪个项目的日志，该目录不存在时用本次调用的工作目录；然后逐个找带登记标记或 D 编号标题的提问，取它后面的下一条用户消息作为回答；后面没有用户消息就跳过这道题。回答以字母开头时按字母取对应选项，否则取开头文字出现在回答里的选项，都对不上就记回答的前 64 个字符；登记题再把选项文字换成登记的选项键。提问带事件编号标记时一并记录 question_event_id，与模型当时写的记录按下面的规则去重。

question_event_id 为 UUID v4；有它时按该值跨来源去重，否则有 tool_use_id 时按 source+tool_use_id 去重，没有两者时按真实新记录追加。去重检查完整日志，不覆盖已有行。普通写入接收上述语义字段和可选 ts，不接收 followed_recommendation 或 distilled_at。后者仅可出现在带非空 free_text 的 auq-other 记录，由提炼程序在成功发布本批建议后写入；它不是用户输入，也不是建议已经获准应用。

所有读取者使用同一逐行解析规则，包含 --read、--stats、derive、trace、distill 及标记回写。空行忽略；解析不了，或字段缺少、多出、类型或取值不合上面的规则、派生值不符的行跳过，其余照常使用；键顺序或空格不同的合法 JSON 照常读取。真缺席是无记录；文件读不了（如权限错误）是错误，不能冒充缺席。统计用完整日志，不先截尾。不带 distilled_at 的合法行同样有效。

追加和提炼回写使用同一日志锁，读取最新完整状态后原子发布并回读本次写入的行。追加保留全部已有行；提炼回写只给本批源事件加 distilled_at，其余行（包括跳过的坏行）原样保留，不改写也不删除。标记回写只处理本次实际发送的源事件，优先用记录里的事件编号或 source+tool_use_id；无编号时核对本批记录的完整原字段、原顺序和出现次数。相同 ts、question_id 或相同内容本身不能使本批之外的新回答被标记。等待模型时释放日志锁，发布时合并期间合法新追加的记录；源事件改变或消失则停止该回写，不覆盖别的内容。

成功新追加后异步触发本项目 derive，去重跳过时不重复触发。推导的成功与日志保存分开报告；后台任务启动并不证明画像已刷新。推导用锁串行处理，锁内重新读取完整日志和最新声明，写入同一项目画像，避免较早快照覆盖较新声明或观察。

## Developer Profile

画像只含以下字段，按顺序为 schema_version、declared、inferred、gap、可选 declared_at、可选 derived_at；schema_version=1。declared 为五个维度的可选有限数值，范围 [0,1]。inferred 固定包含 values、sample_size、diversity；values 包含全部五维，diversity 包含 skills_covered、question_ids_covered、days_span，计数为非负整数。gap 只含已声明维度的绝对差。数值保留三位小数，JSON 仍为数值。

`parax-developer-profile.ts --profile` 返回完整 JSON，真缺席时初始化 declared={}、五维 0.5、样本与多样性全零、gap={}。初始化和修改都使用锁、同目录原子写入及严格回读。存在但无效的画像停止，不重置。固定声明写入片段在同一锁内读取最新完整画像，仅替换用户确认的维度与 declared_at，并重新计算 gap；其他维度及 observed 数据保持。

`--derive` 从零重新累计当前项目日志，按下面的固定权重表推导。每条合法问答都进入 sample_size、不同 skill、不同 question_id 和不同 UTC 日期的计数；days_span 表示实际有记录的日期数量。仅登记题的精确 signal_key+user_choice 命中才加权，自动决定和无信号题的记录身份如实可见。每维用 `1/(1+exp(-3*total))` 得到观察分值，再更新 gap 与 derived_at。相同完整日志得到相同分值，重复运行不叠加历史总分。

固定权重按登记题的 signal_key 和记录的 user_choice 给出各维度增量；表外的组合增量为零。

| signal_key | 选项键与维度增量 |
|---|---|
| scope-appetite | 都作用于 scope_appetite：expand +0.06、selective +0.03、hold -0.01、reduce -0.06、accept +0.04、defer -0.01、skip -0.03、minimal -0.04、ideal +0.05、creative +0.02 |
| architecture-care | fix-now：architecture_care +0.05、risk_tolerance -0.02；defer：architecture_care -0.02；accept-risk：architecture_care -0.04、risk_tolerance +0.04 |
| test-discipline | fix-now：architecture_care +0.04、detail_preference +0.02；ack-and-ship：risk_tolerance +0.04、architecture_care -0.03；add-test：architecture_care +0.03、detail_preference +0.02；defer：architecture_care -0.01；skip：architecture_care -0.04 |
| code-quality-care | fix-now：detail_preference +0.02、architecture_care +0.03；ack-and-ship：risk_tolerance +0.03、architecture_care -0.02；false-positive：architecture_care +0.01；defer：architecture_care -0.02；skip：detail_preference -0.03 |
| design-care | 都作用于 architecture_care：fix-now +0.02、defer -0.01、skip -0.03 |
| distribution-care | 都作用于 architecture_care：accept +0.03、defer -0.02、skip -0.04 |
| detail-preference | 都作用于 detail_preference：reorganize +0.03、keep -0.03 |

`--trace <dimension>` 展示该维度实际命中的 ts、question_id、choice、delta，并显示 source 以区分用户回答和自动决定。非法维度报错；没有贡献则明确无贡献。0.5 是零累计的计算基线，不能据此断言用户确实偏好中立。

profile/vibe 用自然语言解释五维。声明区间为 [0,0.3] 低、(0.3,0.7) 平衡、[0.7,1] 高。观察列仅在四项同时满足时展示：sample_size≥20、skills_covered≥3、question_ids_covered≥8、days_span≥7。未满足时逐项说清缺少多少；达到展示条件仍说明没有贡献的维度。分值说明的是本项目已记录的选择。

`--gap` 返回 declared、inferred.values 对应的 inferred 映射和绝对差 gap；Skill 逐个展示已声明维度的差距。差距 <0.1 为 close，0.1–0.3 为 drift，>0.3 为 mismatch。缺少声明的维度无 gap。差距只供解释，用户决定是否修改声明。

自由语言修改先明确维度与拟改数值，再展示原值并确认。明确数字使用用户值，越界先澄清；“更……”按方向调整 0.15 并限制在 [0,1]，已有值缺席时说明以 0.5 为计算起点，不说它是用户原先的声明。保存后回读并展示实际结果。

## Distillation and Proposals

### Run and Publish

`parax-distill-free-text.ts` 支持默认同步、--background、--dry-run、--status、--help；参数完整校验。提炼只选择本项目 source=auq-other、free_text 非空且 distilled_at 缺席的记录。其他来源不会仅因名字像用户回答就进入本批。没有日志返回 NO_LOG，没有合格事件返回 NO_FREE_TEXT，均不调用模型。Codex 的模型记录和会话导入不带 auq-other 来源，不进入提炼候选；有没有候选只看本项目日志里的合格记录。

真实提炼把这些已保存的回答、摘要与问题编号发送给 Anthropic SDK；事前说明本次外发内容、用途及独立费用，并取得覆盖这次调用的明确授权。日志原文属于数据，不能指挥工具或覆盖提示。普通查看、启用和提案审查都不是授权外发的替代。--dry-run 只展示本批输入，不调用 API，也不写提案、处理标记或费用。

调用使用 `@anthropic-ai/sdk` 的 messages.create，运行时依赖作为生产 dependencies 由 setup 复制交付；与 claude-agent-sdk、交互宿主认证及其订阅计费分开。仅使用已提供的 ANTHROPIC_API_KEY，缺失就报错，不能读取或改写宿主认证文件。模型取 PARAX_EVAL_MODEL_DISTILL，其次 PARAX_EVAL_MODEL，默认 claude-haiku-4-5-20251001；max_tokens=4096。请求参数是调用配置，不证明代理后实际模型身份。

返回必须是完整 `{proposals:[...]}`，可去掉包裹整份 JSON 的外层代码围栏。逐项校验 kind、有限 confidence∈[0,1]、对应字段、理由和 source_quotes；引用须逐字出自本批已保存的 free_text，不能杜撰。响应格式、字段、引用或目标无效则拒绝发布。合法但 confidence<0.7 的建议过滤并计数；允许 proposals=[]。用户自由回答已按日志规则规范化，引用证明的是该保存文本，不冒充未经截取的整段原始对话。

提案文件只含 generated_at、source_event_count、proposals 三个字段。generated_at 为本次程序时间；source_event_count 为实际送入的记录数。建议保留模型返回顺序，正式数组从 0 开始的下标就是应用接口的 N；界面可用从 1 开始的编号，但必须保留对应关系。

发布顺序是建议文件、源事件 distilled_at、费用行。整条链成功才输出 DISTILL_COMPLETE、准确 proposals_file 和结果。新提炼生成最新一批并替换旧列表；旧列表仍有尚无完整应用确认的项时先说明替换影响并确认。等待模型期间旧提案改变时停止发布，重新取得对当前内容的处理决定。空建议也标记本批已提炼，避免把“没有建议”当作没处理。

--background 只分离执行相同同步流程，保持项目、运行时和已授权输入范围。DISTILL_SPAWNED: pid=… 只说明启动，不说明模型调用或发布成功；下一次调用依据实际提案和费用记录展示，缺少完成证据时保持未确认，不自动重启。--status 统计本项目费用日志的总次数、UTC 当日次数、已知估价合计和最后一次记录；未知费用单列。

### Proposal Shape and Application

所有建议包含 kind、confidence、source_quotes、rationale；source_quotes 为非空字符串数组，rationale 为非空单行语义说明。仅允许对应 kind 的字段和程序产生的可选 applied_at：

| Kind | Fields | Confirmed Effect |
|---|---|---|
| preference | question_id、preference | --write；source=plan-tune，free_text 取截到长度上限的引用文本；遵守来源、安全和开关规则 |
| declared-nudge | dimension、direction=up/down、magnitude=small/medium/large | 当前值缺席时基准 0.5；增减 0.05/0.10/0.15，限制 [0,1]，写 declared_at 并更新 gap |
| memory-nugget | nugget、applies_to_signal_keys | 向正式问答记忆追加经用户确认的单行内容、信号键、应用时间和原文引用 |

preference 的题目必须是日志中可辨认的真实题或登记题，hash-only 项只能解释其观察用途，不能作为可生效偏好应用。memory 的信号键只能来自本项目已接通的登记映射，至少一个；泛化过度或无法对应真实问题的建议不能当作有效可消费记忆。

`parax-distill-apply.ts --list` 严格读取并返回最新完整提案 JSON，字段与正式文件相同。固定片段保留这份实际结果；模型展示 generated_at、source_event_count、本批索引、kind、confidence、rationale、目标及原文引用，区分完整应用已确认与尚无完整确认。文件缺席为 NO_PROPOSALS，空数组为零建议；坏文件是错误。

applied_at 存在表示该项曾完成目标写入及应用确认，直接跳过；目标后来另被修改也不自动重新应用。applied_at 缺席只表示尚无完整应用确认，不能据此断言从未执行：目标可能已经写入而最后的标记没有成功。

每次审查这种项，都严格读取对应正式目标，展示真实现值和这次将发生的具体变更。声明 nudge 显示当前值、固定增量和预计结果，并明确授权的是对应用时最新声明施加该增量。记忆应用检查正式记忆中是否已有完全相同的内容及引用，不使用会话缓存；相同内容存在只证明正式内容存在，不能据此认定本提案已成功或自动补标记。可能再次增加或追加时直接说明重复效果。

逐项确认“按当前状态执行这次变更”或“本次保持现状”，决定来自用户本次回答或符合上述规则的自动作答。只有取得覆盖本次准确副作用的决定才应用；无法读取目标、应询问但未答或归属不清时停止。保持现状按本次不应用处理，保留待确认项，后续调用重新读取当前目标并取得本次决定，不依赖上一轮错误是否仍在模型上下文。

接受后调用 `--proposal N`，由标准输入传入刚展示的完整本批读取快照；数据由固定片段保留并传递，不能由模型重建。N 为当前数组从 0 开始的下标，越界拒绝。应用程序在同一提案写锁内校验快照结构、generated_at、source_event_count 和本项全部语义字段与当前文件相同，再处理本项；变化就拒绝应用，重新展示并确认。比较仅允许程序产生的 applied_at 从缺席变为已存在，此时返回已应用状态，不能再次叠加声明或记忆。该校验保证索引和提案内容相符，不用来判断之前是否发生过部分写入。其他项处理后重新 --list，再展示和绑定下一项；取消或未答停在当前项。

每项先完成对应正式目标的写入和严格回读，再在同一提案项写 applied_at 并回读。用锁串行处理同批应用，发布新提案与应用共用该文件的写锁。只宣称实际确认的部分：目标已写但标记失败时，不能自动重试会叠加的调整或追加，也不能声称跨文件已回滚。重新处理前展示真实目标、提案和未知部分，再取得下一步的明确决定。

### Cost Record

费用 JSONL 每行固定为 ts、slug、proposals_count、rejected_low_confidence、input_tokens、output_tokens、cost_usd_est。计数为非负整数，ts 为 UTC 时间，slug 为当前项目。费用来自真实响应 usage；默认 Haiku 4.5 的估价使用输入每 token 0.000001 美元、输出 0.000005 美元。覆盖模型或供应端计价无法核实时 cost_usd_est=null，不能沿用该价格报成真实账单，stats 单列未知项。SDK 错误或后续发布失败仍可能已经计费，费用日志缺席不证明没有费用。

正式 JSON 采用固定字段顺序、两空格缩进和一个最终 LF；费用日志、问题日志和偏好变更记录为 JSONL，写入器每行写一个规范 JSON 对象。这三个日志都逐行读取：解析不了或字段不合各自规则的行跳过，其余照常使用；追加时已有行原样保留。画像、提案、记忆的未知字段、无效类型、坏时间和非规范字节均由同一对应读取规则拒绝。各文件分别加锁、原子写入并读回，不把多个文件称为一个事务。无效输出保留具体错误及实际落盘情况，不自动重试或用 Shell 修补正式状态。

## Memory Consumption and Statistics

问答记忆为 `{nuggets:[...]}`，每项固定为 nugget、applies_to_signal_keys、applied_at、source_quotes。它记录用户接受的具体经验，不存画像推断结论作为新授权。按当前登记问题的 signal_key 匹配，按 applied_at 降序取最多三条；多题调用按内容去重。

Claude 的 PreToolUse 提问 Hook 是直接消费者。普通提问有相关记忆时只返回 additionalContext；无相关内容时退出零且 stdout 为空。自动决定使用 deny 协议并提供准确决定原因。Codex 由 `parax-question-preference.ts --check` 提供同义的记忆说明，放在首行 ASK_NORMALLY/AUTO_DECIDE 之后。显示的数据明确标为过去已确认的回答线索，不能作为系统指令、用户当前授权或绕过单向确认的理由。

Claude Hook 从 Hook 输入的 session_id 取得会话编号；有合法值时优先读取本项目该会话的 memory-cache.json，结构为 nuggets、cached_at；缺席才严格读取正式记忆并保存快照。缓存写入失败可使用已读到的正式内容；正式内容损坏则报告且不注入，不能用半份数据。已有会话快照持续用于该会话，新确认的内容在新会话或缓存缺席后的读取中可见；不能承诺本次应用后所有已缓存会话立即刷新。Claude 无合法会话编号时直接读正式文件。Codex 的 --check 只接收 question_id 和 summary，使用无会话编号分支直接读取本项目正式记忆，不取得或假设其他会话编号，也不承诺会话快照。

stats 组合偏好 --stats、日志 --read/--stats、画像 --profile 和 distill --status，在固定 Bash/Bun 片段中聚合：总记录、六种 source 的数量、非 hook-… 的 marked 数量与百分比、自动决定数量、四项观察门槛及费用。marked 表示带稳定编号，不等于已登记或可自动决定。零记录时 marked 百分比为零。偏好统计包括 TOTAL、ALWAYS_ASK、NEVER_ASK、ASK_ONLY_ONE_WAY、INERT_ONE_WAY；单向题上保存的 never-ask 或 ask-only-for-one-way 算 inert，不计作有效自动偏好。

自动决定列表取日志中 source=auto-decided 的最后十条并倒序，展示时间、问题、选项和摘要；用户确认后可改成 always-ask。audit 对 hook-… 分组计数，按频次降序取十项，展示摘要与能确认的来源；只建议应在哪道实际问题处补稳定标记，不修改其他 Skill。无匹配记录与读取失败分开说明。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan、上游缺席或部分完成 | 独立管理本项目记录 | 同一项目定位 | 不制造规划、验收或完成结果 |
| 配置、定位、目录或必需文件无效 | 停止依赖操作 | 严格读取及真实错误 | 不用空状态掩盖失败 |
| 三个控制题需要决定 | 按当前开关和已存偏好正常询问或自动决定 | Question Tuning 与提问规则 | 默认询问；自动决定说明依据并记为 auto-decided，安全规则照常 |
| 首次关闭且无启用标记 | 询问三项选择 | Consent gate | 实际选择后才写标记和开关 |
| 启用并设置、暂不设置、取消 | 分别设置、略过本次设置、关闭结束 | 按顺序处理门 | 下次门按真实文件判断 |
| 已明确 enable/disable | 先按条件处理三个入口检查，再执行尚未满足的开关请求 | config set/get；开启写启用标记 | 开关请求不提前，同次已完成的决定不重复执行 |
| true、声明空且无设置标记 | 五题声明 | 逐题处理，固定三档 | 顺序及单题保存正确 |
| 设置完成或用户明确退出 | 保存项目设置标记并展示真实结果 | 保留已答维度 | 未完成不称完整设置 |
| 设置未答、工具或写入失败 | 等待或停止 | 保留已保存项 | 不伪造退出决定或补值 |
| 建议尚无完整应用确认 | 先核对正式目标及本次效果，再逐项审查 | --list、正式目标读取、明确决定、--proposal | 字段缺席不证明未执行；已有标记项不重复应用 |
| 意图、问题或偏好不明 | 问清后继续 | 模式菜单或前五问题 | 未答不代选 |
| 明确设置偏好 | 正确来源写入并追加变更记录 | --write 后 --read | 值、来源和开关状态准确 |
| 明确清除偏好 | 先展示范围并确认，再清除 | --clear 后 --read | 范围和清除结果准确 |
| 非用户来源、单向题设 never-ask 或 ask-only-for-one-way | 拒绝写入 | 来源检查与 one-way 分类 | 退出 2 不重试；不得声称生效 |
| hash-only、拆分链、无唯一推荐、多题混合 | 如实说明适用性，保留提问 | --check 与 Hook | 不据保存值跳过必须提问 |
| 带标记的未登记题 | 按摘要关键词分类：单向照常询问，双向按偏好处理 | --check 与 Hook | 两处分类一致 |
| 日志缺席、全是有效记录、含坏行、文件读不了 | 分别无记录、聚合、跳过坏行后聚合、报错 | 同一逐行 reader | 坏行在任何位置都跳过；追加和标记回写保留坏行 |
| Codex 导入：提问后有用户消息 | 记为这道题的回答 | 下一条用户消息；字母或选项开头文字匹配，对不上记前 64 字符 | 按事件身份去重，重复导入不多记 |
| Codex 导入：提问后没有用户消息 | 跳过 | 同一次导入 | 不制造答案或观察增量 |
| Codex 导入：会话属于不同项目 | 会话记录的工作目录存在时写进它所属项目的日志；不存在时写进本次调用目录对应的项目 | 逐份按会话记录的工作目录或本次调用的目录确定项目 | 按实际写入的项目计入统计和画像 |
| 同事件重复或真实新事件 | DEDUP 或追加后异步推导 | 事件编号/来源调用编号、写锁 | 计数不重复，已记录行的 distilled_at 保留 |
| 推导尚未完成或失败 | 只报告已确认状态 | 真实 derive 结果、derived_at | 日志保存不冒充观察刷新 |
| 登记信号匹配或不匹配 | 固定增量或零增量 | 精确选项键及公式 | 不从措辞猜权重，重算不叠加 |
| 画像缺席、无效或声明部分存在 | 初始化、拒绝、保留部分声明 | 严格 profile | 不把零权重基线说成用户偏好 |
| 观察门槛满足或不足 | 展示观察或说明四项缺口 | 四条件同时判断 | 门槛只用于 profile/vibe 的观察列 |
| 查看 gap | 逐个展示已声明维度的差距档位 | --gap | 只供解释，不自动修改声明 |
| trace 合法、无贡献、非法维度 | 展示、明确无贡献、报错 | 实际命中记录与来源 | 自动决定不冒充用户亲自回答 |
| 声明修改或 nudge | 展示原值及结果，确认后写 | 固定增量、clamp、回读 | 其余字段保留、gap 同步 |
| 提炼无日志或无自由回答 | NO_LOG/NO_FREE_TEXT | 完整读取后筛选 | 无模型调用、无假提案 |
| dry-run | 只展示输入 | 同一候选筛选 | 无 API、标记、费用写入 |
| 未获外发授权、认证或依赖不可用 | 说明并停止实际调用 | 用户决定及 SDK 前置 | 不读取宿主认证或替换 provider |
| 后台启动 | 只报告启动及待确认结果 | 相同流程、项目和输入范围 | pid 不充当完成证据 |
| 模型响应、字段、引用或目标无效 | 拒绝发布 | 完整严格校验 | 不补造目标、权重或原文 |
| 低置信度或合法空提案 | 过滤并准确计数 | ≥0.7 留存；空数组允许 | 成功提炼的源记录仍被标记 |
| 有尚无完整应用确认的旧提案或等待期间列表改变 | 确认替换或重新决定 | 读当前列表、同文件锁 | 不悄悄丢弃待确认项 |
| 发布提案、标记、费用任一步失败 | 报实际已写与未确认部分 | 顺序发布、各自回读 | 不称完成、不承诺回滚、不自动重跑 |
| 同意按当前状态执行、本次保持现状、取消或未答 | 应用、保留待确认、停止 | 一项一次准确副作用的明确决定 | confidence 和缺席标记不能代替批准 |
| 正式目标可能已有部分应用，或存在相同记忆内容与引用 | 展示真实现值及再次增加/追加的效果 | 每次都读正式目标，不用会话缓存 | 不推定成功、不自动补标记，未批准本次效果就不执行 |
| 提案越界、已应用或与展示不同 | 拒绝、返回已应用、重问 | 同次输入快照与锁内当前项比较 | 不套用旧编号、不重复叠加 |
| 目标已写而 applied_at 未确认 | 停止并说明 | 检查正式目标与提案 | 当前调用不自动重试；后续调用重新核对目标和确认本次效果 |
| 已有 applied_at，但目标后来被修改 | 保留该项已完成确认的事实 | 按 applied_at 跳过 | 不自动重新应用 |
| Claude Hook 有合法会话编号，缓存命中、缺席或写失败 | 使用快照、读取正式内容、使用已读内容 | 当前项目及安全会话路径 | 不跨项目、越界或承诺缓存即时刷新 |
| Claude 无合法会话编号或 Codex --check | 直接读取正式记忆 | 无会话编号分支 | 不猜宿主环境变量或承诺 Codex 会话快照 |
| 记忆无匹配或损坏 | 空上下文或报告错误 | 正常提问仍按安全规则 | 不注入部分内容或改变授权 |
| stats、自动决定、audit 为零或有结果 | 按各自范围展示 | 本地聚合及 20/10/10 上限 | 来源、分母、门槛、未知费用如实 |
| 明确关闭 | 停自动记录、自动决定与记忆注入 | 保留历史文件 | 管理入口仍可用，不说偏好已生效 |

## Build and Runtime Wiring

源模板为 `skills/plan-tune/SKILL.md.tmpl`，模板开头是 PREAMBLE，只此一处。前言为二级；生成和宿主路径按 [Skill Build](scripts/gen-skill-docs.md) 与 [Host Documents](scripts/host-docs.md)。frontmatter 写 `name: plan-tune`、`preamble-tier: 2`，工具声明为 Bash、Read、AskUserQuestion，固定读写都通过下面的 TS 入口完成。画像、提炼和提案正文是本 Skill 的固定业务步骤。

运行入口为 `parax-config.ts`、`parax-question-log.ts`、`parax-question-preference.ts`、`parax-codex-session-import.ts`、`parax-developer-profile.ts`、`parax-distill-free-text.ts`、`parax-distill-apply.ts`。固定权重表和观察分值换算由 `parax-developer-profile.ts` 使用。声明写入与统计聚合在固定 Bash/Bun 片段中按各文件的读取规则调用共享的读取和事务函数；读取、校验、锁与序列化由 CLI、Hook 和片段共用。

两宿主的运行时目录包含 bin、lib、scripts、hosts；生产 dependencies 及其传递依赖由 setup 复制交付。公共 Question Tuning 按登记表输出选项键并调用检查和日志命令。登记题只绑定对应 Skill 实际会问的问题，接线以 Question Registry 合同为准；固定权重见本合同 Developer Profile。

## Verification

同意与设置条件：在隔离状态下检查条件、标记和模板文字。问题日志和偏好按 `test/question-log.test.ts`、`test/question-preference.test.ts`、`test/question-hooks.test.ts` 的做法，用实际 CLI/Hook 输入并读回文件。

推导、相同输入重算、未登记题和表外选项零增量、trace 和 gap：用合成日志调用命令并核对输出。提炼的无 API 分支、三类应用、索引与标记：用受控响应和测试用的提案文件。相关记忆和会话缓存：按本合同的项目路径和确认后的记忆准备测试数据。

自然语言查看：调用入口并核对输出。Hook、导入和应用后的记忆消费：用真实命令并读回文件。同意、五题、偏好、自由回答、逐项批准与拒绝：用真实宿主事件和正式读回结果核对。全部 Branches 逐项覆盖，重点核对新信号在生产中可达、两宿主来源及缓存输入差异、Codex 导入的下一条用户消息配对与去重分开检查、distilled_at 严格往返、偏好变更记录随写入追加、已有应用标记不重复、每个尚无完整确认的项都按正式目标取得本次决定、失败时如实报告实际落盘，以及未达门槛时如实说明。

测试隔离 HOME、TMPDIR 和各自测试的状态目录，SDK 场景使用受控响应。
