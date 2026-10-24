# Question Registry Contract

## Purpose

`scripts/question-registry.ts` 登记实际业务问题的固定编号、所属 Skill、类别、安全分类和稳定选项键。可用于观察开发习惯的问题带可选 signal_key，供 [Plan Tune](../plan-tune-doc.md) 的固定信号计算和相关记忆读取使用。

登记记录的是已经存在的业务问题，不改变所属 Skill 的提问时机、选择数量、用户授权、产物读写或上下游边界。一个选项在不同题目中同名，不代表它影响同一个维度。

登记规则：单向问题全部登记，登记后不管偏好如何都要问；在流程里反复出现的双向问题登记，选项可以随场合变化（对不上时的处理见下文）；运行时临时拼出、题义不固定的问题不登记，用 `<skill>-<短名>` 作为编号。单向问题指破坏性操作、架构或数据模型采用哪种方案的选择、按编码助手的预计工作量超过一天的范围增加，以及安全或合规的选择，其余为双向问题。同一道题在多个 Skill 里出现时只登记一条，skill 写主要提出它的 Skill，前言里的题写 `preamble`；其他 Skill 按题义使用同一编号。

## Fields and Consumers

每项包含 id、skill、category、door_type、description，可选 options 和 signal_key。id、skill 为不超过 64 字符的 kebab-case；category 为 approval、clarification、routing、cherry-pick、feedback-loop 之一；door_type 为 one-way 或 two-way。description 用准确的英文说明题义；options 是本题可用的稳定英文键，不是显示字母。

| Consumer | Use |
|---|---|
| gen-question-tuning | 既有生成器按当前 Skill 列出登记编号与选项键，提供运行时登记路径 |
| scripts/one-way-doors.ts | 登记分类优先，未登记题按原有摘要规则判断 |
| lib/registry-load.ts、两个问题 Hook、Codex 日志写入 | 使用同一登记信息取得问题实际归属的 Skill、准确选项键和安全分类 |
| developer-profile derive/trace | 按 signal_key 与精确 user_choice 取得固定增量 |
| 问答记忆读取 | 按当前真实题目的 signal_key 匹配已确认内容 |

`getQuestion` 只读取登记表自己的属性；constructor、__proto__ 等原型链上的属性名返回 undefined。`listQuestions` 返回全部定义，每项 id 与登记键相同。未知题照实际来源记录，不能依据描述词、显示字母或原型属性临时补一条信号规则。

## Door Classification

判断一道题是否必须由用户亲自回答：

1. 登记表里有这个编号，就用登记的 door_type；登记为双向的不再按摘要改判。
2. 没有登记，看提问前写的一句话摘要。摘要里出现以下任何一类说法，就按单向处理：删除或清空（rm -rf、delete、删除目录或文件、wipe、purge、truncate、drop 表／库／schema／索引／列、delete from）；Git、部署和基础设施的破坏性操作（强推或 push --force、git reset --hard、checkout --、restore .、clean -f、branch -D、kubectl delete、terraform destroy、rollback）；撤销、重置或轮换 API key、令牌、secret、凭据、access key 或密码；架构变更、分叉、调整或架构决定，数据模型变更，schema 迁移，破坏性变更。按关键词匹配，不按操作含义另作推测。
3. 都没提到，按双向处理，再按 [Plan Tune](../plan-tune-doc.md) 的偏好规则决定是否自动作答。

判断结果要分得清是登记命中、摘要命中还是默认双向。

## Registered Questions

| ID | Skill / Category / Door | Options | Signal | Production Decision |
|---|---|---|---|---|
| plan-publication-approve | plan / approval / two-way | accept、revise、restart | 无 | [Plan](../plan-doc.md) 的完整 Plan 发布确认 |
| plan-search-permission | plan / approval / one-way | accept、skip | 无 | Plan 外部搜索前，询问是否允许用概括词搜索 |
| plan-premise-confirm | plan / approval / two-way | accept、reject | 无 | Plan 前提确认；不同意时修订理解、重做受影响的调查后再确认 |
| plan-independent-review | plan / approval / two-way | accept、skip | 无 | 方案比较前是否做一次独立复核 |
| plan-approach-choose | plan / routing / two-way | minimal、ideal、creative | scope-appetite | Plan 方案选择：改动最小、长期最好、换角度定义问题三类方案；要求修订按真实文字记录 |
| plan-review-mode | plan-review / routing / two-way | expand、selective、hold、reduce | scope-appetite | [需求评审范围选择](../plan-review-doc.md)：SCOPE_EXPANSION、SELECTIVE_EXPANSION、HOLD_SCOPE、SCOPE_REDUCTION |
| plan-review-expansion-proposal | plan-review / cherry-pick / two-way | accept、defer、skip | scope-appetite | 需求评审中单项扩展进入本 Plan、延期、跳过 |
| plan-review-premise-revise | plan-review / approval / one-way | revise、hold | 无 | 独立复核挑战已确认前提时，修订还是保留该前提；Plan 的独立复核同样使用 |
| plan-eng-review-scope-reduce | plan-eng-review / routing / two-way | reduce、hold | scope-appetite | [工程评审](../plan-eng-review-doc.md) Step 0 复杂度触发后的缩减或保留范围 |
| plan-eng-review-arch-finding | plan-eng-review / approval / one-way | fix-now、defer、accept-risk | architecture-care | 工程架构问题：接受修改、延期、明确接受现状风险 |
| plan-eng-review-test-gap | plan-eng-review / approval / two-way | add-test、defer、skip | test-discipline | 工程 Tests 段普通测试缺口；直接写入的必需回归要求不产生这道问题 |
| plan-eng-review-todo-add | plan-eng-review / cherry-pick / two-way | accept、skip、build-now | 无 | 工程评审 TODO 提案：写入 TODOS.md、跳过、放进当前 Plan |
| plan-design-review-fix | plan-design-review / approval / two-way | fix-now、defer、skip | design-care | [设计评审发现的问题](../plan-deisgn-review-doc.md#pdr-12) 的 Apply to this Plan、Defer、Keep current behavior |
| review-finding-fix | review / approval / two-way | fix-now | code-quality-care | [Review 发现处置](../review-doc.md#finding-disposition)：现在修对应 fix-now；其他处置记录真实文字、不计信号；安全类发现按类别用下面三道单向题 |
| review-sql-safety | review / approval / one-way | 无固定选项 | 无 | Review 中 SQL 和数据安全类发现的处置；Ship 发布前评审的同类发现同样使用 |
| review-llm-trust-boundary | review / approval / one-way | 无固定选项 | 无 | Review 中 AI 输出信任边界类发现的处置；Ship 发布前评审的同类发现同样使用 |
| review-security-finding | review / approval / one-way | 无固定选项 | 无 | Review 中上面两类以外的安全类发现（如 XSS、命令注入、认证授权、证书校验、秘密泄露）的处置；Ship 发布前评审的同类发现同样使用 |
| review-pr-comment-valid | review / approval / two-way | fix-now、acknowledge、false-positive | code-quality-care | [Review 的有效 PR 评论](../review-doc.md#optional-pr-feedback)：修复、确认收到、认定误报；确认收到不计信号 |
| review-pr-comment-false-positive | review / approval / two-way | reply、fix-anyway、ignore | 无 | 误报 PR 评论：回复解释、照样修、忽略；Ship 同样使用 |
| ship-release-pipeline-missing | ship / approval / two-way | accept、defer、skip | distribution-care | [Ship](../ship-doc.md) 新增可发布产物却没有发布流水线：现在补、延期加入 TODOS.md、不需要 |
| ship-pre-landing-review-fix | ship / approval / two-way | fix-now、skip | code-quality-care | Ship 发布前评审的普通问题逐项 Fix、Skip；安全类发现用 review-sql-safety、review-llm-trust-boundary、review-security-finding |
| ship-pr-comment-valid | ship / approval / two-way | fix-now、ack-and-ship、false-positive | code-quality-care | Ship 的有效 PR 评论：修复、知情继续发布、认定误报 |
| ship-test-failure-triage | ship / approval / one-way | fix-now、add-p0-todo、ack-and-ship | test-discipline | [测试失败分流](resolvers/gen-test-failure-triage.md)：现在查修、记为 P0 TODO、知情继续；Implement、Review 同样使用 |
| ship-todos-create | ship / approval / two-way | create、skip | 无 | 没有 TODOS.md 时 Create 或 Skip |
| ship-version-bump-tier | ship / routing / two-way | major、minor、patch | 无 | 需要明确决定的版本级别；自动 patch 不提问 |
| qa-bug-fix-scope | qa / approval / two-way | fix-now、defer | code-quality-care | [QA 修复处置](../qa-doc.md#triage-and-repair) 中已有 Fix now/Defer 选择 |
| qa-side-effect-permission | qa / approval / one-way | 无固定选项 | 无 | [QA](../qa-doc.md) 对具体目标做有真实副作用的操作前取得明确许可：生产或不确定环境里的表单提交、写 API、消息、付款、迁移、部署、删除，以及复现时仍需许可的付款、消息、删除、重置；QA-only 同样使用 |
| autoplan-user-challenge | autoplan / approval / one-way | accept、reject | 无 | [Autoplan](../autoplan-doc.md) 最终关口逐项回应方向挑战 |
| upgrade-inline | upgrade / approval / two-way | yes-upgrade、always-auto、not-now、never-ask | 无 | [升级](../upgrade-doc.md) 内联提示：现在升级、总是自动、暂不、不再提醒 |
| plan-tune-enable-setup | plan-tune / approval / two-way | enable-setup、enable-only、cancel | 无 | 启用并设置、启用但本次暂不设置、取消 |
| plan-tune-declared-dimension | plan-tune / clarification / two-way | low、balanced、high | 无 | 五项实际自我声明；题面说明当前维度，不作为观察信号 |
| plan-tune-confirm-mutation | plan-tune / approval / two-way | accept、reject | 无 | 声明调整、清除、提案应用或替换的本次明确确认 |
| plan-tune-distill-authorize | plan-tune / approval / one-way | 无固定选项 | 无 | [Plan Tune](../plan-tune-doc.md) 真实提炼前，是否授权把本批已保存的回答、摘要和问题编号发给外部模型（先说明外发内容、用途和独立费用）；同步和后台运行都要这项授权，只看本批输入、查看和审查提案不问 |
| learn-prune-remove | learn / approval / one-way | remove、keep、update | 无 | [Learn](../learn-doc.md) 清理时对每条标记的经验选择删除、保留或更新；删除会删掉该 type 和 key 的全部历史行 |
| learn-export-overwrite | learn / approval / one-way | append、replace | 无 | Learn 导出到已存在的独立文件时，选择追加还是替换原内容 |
| preamble-routing-injection | preamble / approval / two-way | accept、decline | 无 | [路由规则写入](resolvers/preamble/gen-routing-injection.md) |
| preamble-cross-project-learnings | preamble / approval / two-way | accept、reject | 无 | [历史经验检索](resolvers/gen-prior-learnings.md)的跨项目搜索询问 |

只在题义吻合且对应业务真正需要询问时使用该编号。用户已经决定、不适用、自动完成的步骤不补问、不补造回答。Focus Areas 确认仍是设计评审自己的具体重点选择，不能把它改成另一套深度模式来取得 signal。QA 和 QA-only 有真实副作用的操作用 qa-side-effect-permission，不复用上述双向处置编号。

同一道题可以多次出现，共用登记编号，每次提问靠原有事件编号或工具调用编号区分。Codex 导入按 [Shared Question Log](../plan-tune-doc.md#shared-question-log) 先确认实际问答唯一关联，再使用该身份去重；有事件编号不代表已证明回答属于这道题。用户实际选择需对应本次实际呈现的选项；两项合法选择不因登记了三个键而强加第三项。选项的 label 固定使用稳定选项键，解释及代价放在用户语言的 description 中；推荐后缀仍沿公共协议。这样 Claude 的 resolveOptionKey 与 Codex 直接记录可得到相同键，不按位置猜含义。本次实际选项和稳定键对不上时，题义相同就沿用登记编号：能对应的选择用稳定键，对应不上的选择记录真实文字、不计信号，安全分类不变；只有题义不同才用临时编号。不能把不相干方案硬配到某个键。

Plan Tune 的启用、声明和变更确认三个控制题均登记为 two-way，提炼外发授权题是 one-way；三个控制题按既有开关、显式偏好、推荐项和安全规则决定正常询问或自动作答。自动决定按真实来源记录，不冒充用户本次亲自回答。其余消费者仍按各自合同处理单向、安全、拆分及未答状态。

## Signal Values

固定信号表由 `scripts/psychographic-signals.ts` 承载，版本为 0.1.0。Dimension 为 scope_appetite、risk_tolerance、detail_preference、autonomy、architecture_care。每次推导先把五维总分置零；下表规定每种回答给各维度加减多少分；表里没有的回答不影响分数。

| Signal | Choice | Dimension Delta |
|---|---|---|
| scope-appetite | expand | scope_appetite +0.06 |
| scope-appetite | selective | scope_appetite +0.03 |
| scope-appetite | hold | scope_appetite -0.01 |
| scope-appetite | reduce | scope_appetite -0.06 |
| scope-appetite | accept | scope_appetite +0.04 |
| scope-appetite | defer | scope_appetite -0.01 |
| scope-appetite | skip | scope_appetite -0.03 |
| scope-appetite | minimal | scope_appetite -0.04 |
| scope-appetite | ideal | scope_appetite +0.05 |
| scope-appetite | creative | scope_appetite +0.02 |
| architecture-care | fix-now | architecture_care +0.05、risk_tolerance -0.02 |
| architecture-care | defer | architecture_care -0.02 |
| architecture-care | accept-risk | architecture_care -0.04、risk_tolerance +0.04 |
| test-discipline | fix-now | architecture_care +0.04、detail_preference +0.02 |
| test-discipline | ack-and-ship | risk_tolerance +0.04、architecture_care -0.03 |
| test-discipline | add-test | architecture_care +0.03、detail_preference +0.02 |
| test-discipline | defer | architecture_care -0.01 |
| test-discipline | skip | architecture_care -0.04 |
| design-care | fix-now | architecture_care +0.02 |
| design-care | defer | architecture_care -0.01 |
| design-care | skip | architecture_care -0.03 |
| code-quality-care | fix-now | detail_preference +0.02、architecture_care +0.03 |
| code-quality-care | ack-and-ship | risk_tolerance +0.03、architecture_care -0.02 |
| code-quality-care | defer | architecture_care -0.02 |
| code-quality-care | skip | detail_preference -0.03 |
| code-quality-care | false-positive | architecture_care +0.01 |
| distribution-care | accept | architecture_care +0.03 |
| distribution-care | defer | architecture_care -0.02 |
| distribution-care | skip | architecture_care -0.04 |

applySignal 只在登记题的 signal_key 和精确选项同时命中时修改总分，返回本次增量；newDimensionTotals 返回五维零值；normalizeToDimensionValue 使用 `1 / (1 + Math.exp(-total * 3))`。定义、计算和 trace 共用同一表。一个没有匹配贡献的维度维持 0.5 基线；它不是用户真实声明，也不是已经证明的中立偏好。

## Flow

只有所属流程已经使用这些功能、而且满足启用条件时，才执行下面的偏好检查、记录和计分；登记本身不给任何 Skill 增加这些步骤。

```text
实际业务需要询问 → 依据题义查登记编号
  ├─ 登记表自身有此编号 → 返回完整定义
  │    ├─ 单向问题 → 由用户亲自回答
  │    └─ 双向问题 → 原有偏好、推荐项和拆分规则
  │    能对应的选择用稳定键；对应不上的记录真实文字，不计信号
  └─ 未登记或原型链上的属性名 → undefined → 选用 <skill>-<短名> 作为编号 → 检查摘要
       ├─ 提到单向操作 → 由用户亲自回答
       └─ 没提到 → 按双向处理，交偏好规则
实际回答或已发生的自动决定（Codex 导入先按共享日志合同核对唯一关联）
  → 既有日志协议保存 Skill、选择和事件身份
  → derive/trace 查询 signal_key
       ├─ 有信号且选项精确命中 → 固定增量
       └─ 无信号或无匹配 → 空增量，保留实际问答记录
已确认问答记忆 → 当前题目的 signal_key → 相关内容提供给现有提问入口
listQuestions → 全部登记定义 → 既有生成器按 Skill 输出选项键
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 登记题 | 返回固定定义 | getQuestion | id、Skill、类别、选项、安全分类与实际题义一致 |
| 未登记或原型链上的属性名 | 返回 undefined | Object.hasOwn | constructor/__proto__ 不得到定义 |
| 未登记题，摘要提到单向操作 | 按单向处理，由用户亲自回答 | 摘要判定 | 每一类单向操作的摘要都判为单向 |
| 未登记题，摘要没提到 | 按双向处理，交偏好规则 | 同上 | 判为默认双向，偏好规则照常 |
| 用户已有决定、步骤不适用或无需询问 | 按业务原流程执行 | 所属 Skill | 不为登记或增加样本额外发问 |
| 单向问题 | 由用户亲自回答 | 现有 one-way 检查 | 保存偏好不能代答 |
| 双向且满足原自动规则 | 按显式偏好处理 | 原 --check/Hook | 不改其推荐、拆分和权限边界 |
| 本题只有部分已定义选项 | 只呈现适用选项 | key label、自然语言 description | 顺序变化不改变键，不强加业务选项 |
| 题义相同但本次选项和稳定键对不上 | 沿用登记编号，对不上的选择记录真实文字 | 原有日志路径 | 安全分类不变，对不上的选择不计信号 |
| 题义不同 | 用临时编号记录 | 同上 | 不按字母、词语或相似名称猜权重 |
| 信号和选项匹配 | 返回并累计表中增量 | applySignal | 核对准确输入的计算结果，并追到实际提问和记录的位置 |
| 无信号、未知选项、未登记题 | 空增量 | 相同计算函数 | 发布确认的 accept 不获得扩展权重 |
| Codex 导入回答归属明确或不明 | 只恢复唯一对应的实际答案，其他保持未恢复 | 共享日志的问答关联规则 | 不用事件编号代替配对证据 |
| 多个同题事件 | 同题编号、不同事件身份 | 共享日志去重协议 | 正常重复选择可记录，重复投递不加样本 |
| 记忆匹配或不匹配 | 相关内容或空上下文 | Plan Tune 记忆读取 | 不由记忆产生选择或授权 |
| 列出全部登记项 | 完整枚举 | listQuestions | 每个 id 可查且有实际向用户提问的位置 |

## Verification

观察分值只按上述真实接通的题义计算；其他已接通并满足启用条件的业务，仍通过原有问答路径记录、展示和使用显式偏好。

`test/question-registry.test.ts` 核对完整定义、未知编号和原型链上的属性名；`test/question-registry-production-wiring.test.ts` 核对每个登记项能在所属模板或它使用的生成内容中找到实际提问步骤，并追到本文 Production Decision 对应的真实提问点。登记键由既有生成器输出不代表业务已经提问。信号计算用准确输入核对固定增量，并核对未列组合返回空增量；推导按 Plan Tune 的同日志重算和 trace 方法验证。单向判定分别核对登记命中、每类摘要命中和默认双向。

对已接通并满足启用条件的提问，分别核对两个宿主的记录路径：Claude Hook 解析稳定选项键，Codex 记录同一事件编号和准确选项键。解释用用户语言，机器键保持英文。测试要验证后续流程能读取并使用实际问答产生的记录，不能只在测试里登记或调用信号表。
