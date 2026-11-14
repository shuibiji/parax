# Question Registry Contract

## Purpose

`scripts/question-registry.ts` 登记实际业务问题的固定编号、所属 Skill、类别、安全分类和稳定选项键。

登记记录的是已经存在的业务问题，不改变所属 Skill 的提问时机、选择数量、用户授权、产物读写或上下游边界。

登记规则：单向问题全部登记，登记后不管偏好如何都要问；在流程里反复出现的双向问题登记，选项可以随场合变化（对不上时的处理见下文）；运行时临时拼出、题义不固定的问题不登记，用 `<skill>-<短名>` 作为编号。单向问题指破坏性操作、架构或数据模型采用哪种方案的选择、按编码助手的预计工作量超过一天的范围增加，以及安全或合规的选择，其余为双向问题。同一道题在多个 Skill 里出现时只登记一条，skill 写主要提出它的 Skill，前言里的题写 `preamble`；其他 Skill 按题义使用同一编号。

## Fields and Consumers

每项包含 id、skill、category、door_type、description，可选 options。id、skill 为不超过 64 字符的 kebab-case；category 为 approval、clarification、routing、cherry-pick、feedback-loop 之一；door_type 为 one-way 或 two-way。description 用一句准确的英文说明题义，不超过 200 个字符、不换行；options 是本题可用的稳定英文键，不是显示字母。

| Consumer | Use |
|---|---|
| gen-question-tuning | 按当前 Skill 列出登记编号与选项键，提供运行时登记路径 |
| scripts/one-way-doors.ts | 登记分类优先，未登记题按摘要关键词判断 |
| lib/registry-load.ts、两个问题 Hook、Codex 日志写入 | 使用同一登记信息取得准确选项键和安全分类 |

`getQuestion` 只读取登记表自己的属性；constructor、__proto__ 等原型链上的属性名返回 undefined。`listQuestions` 返回全部定义，每项 id 与登记键相同。未知题照实际来源记录。

## Door Classification

判断一道题是否必须由用户亲自回答：

1. 登记表里有这个编号，就用登记的 door_type；登记为双向的不再按摘要改判。
2. 没有登记，看提问前写的一句话摘要。摘要里出现以下任何一类说法，就按单向处理：删除或清空（rm -rf、delete、删除目录或文件、wipe、purge、truncate、drop 表／库／schema／索引／列、delete from）；Git、部署和基础设施的破坏性操作（强推或 push --force、git reset --hard、checkout --、restore .、clean -f、branch -D、kubectl delete、terraform destroy、rollback）；撤销、重置或轮换 API key、令牌、secret、凭据、access key 或密码；架构变更、分叉、调整或架构决定，数据模型变更，schema 迁移，破坏性变更。摘要跟随用户的语言，中文摘要按对应的中文说法匹配：删除、清空、drop 表／库／索引／列、强推或强制推送、回滚，撤销／重置／轮换令牌、密钥、凭据或密码（也认 API key、token、secret、access key），架构变更／分叉／调整／决定，数据模型变更，schema 迁移，破坏性变更。按关键词匹配，不按操作含义另作推测。
3. 都没提到，按双向处理，再按 [Plan Tune](../plan-tune-doc.md) 的偏好规则决定是否自动作答。

判断结果要分得清是登记命中、摘要命中还是默认双向。

## Registered Questions

| ID | Skill / Category / Door | Options | Production Decision |
|---|---|---|---|
| plan-publication-approve | plan / approval / two-way | accept、revise、restart | [Plan](../plan-doc.md) 的完整 Plan 发布确认 |
| plan-search-permission | plan / approval / one-way | accept、skip | Plan 外部搜索前，询问是否允许用概括词搜索 |
| plan-premise-confirm | plan / approval / two-way | accept、reject | Plan 前提确认；不同意时修订理解、重做受影响的调查后再确认 |
| plan-independent-review | plan / approval / two-way | accept、skip | 方案比较前是否做一次独立复核 |
| plan-approach-choose | plan / routing / two-way | minimal、ideal、creative | Plan 方案选择：改动最小、长期最好、换角度定义问题三类方案；要求修订按真实文字记录 |
| plan-review-mode | plan-review / routing / two-way | expand、selective、hold、reduce | [需求评审范围选择](../plan-review-doc.md)：SCOPE_EXPANSION、SELECTIVE_EXPANSION、HOLD_SCOPE、SCOPE_REDUCTION |
| plan-review-expansion-proposal | plan-review / cherry-pick / two-way | accept、defer、skip | 需求评审中单项扩展进入本 Plan、延期、跳过 |
| plan-review-premise-revise | plan-review / approval / one-way | revise、hold | 独立复核挑战已确认前提时，修订还是保留该前提；Plan 的独立复核同样使用 |
| plan-eng-review-scope-reduce | plan-eng-review / routing / two-way | reduce、hold | [工程评审](../plan-eng-review-doc.md) Step 0 复杂度触发后的缩减或保留范围 |
| plan-eng-review-arch-finding | plan-eng-review / approval / one-way | fix-now、defer、accept-risk | 工程架构问题：接受修改、延期、明确接受现状风险 |
| plan-eng-review-test-gap | plan-eng-review / approval / two-way | add-test、defer、skip | 工程 Tests 段普通测试缺口；直接写入的必需回归要求不产生这道问题 |
| plan-eng-review-todo-add | plan-eng-review / cherry-pick / two-way | accept、skip、build-now | 工程评审 TODO 提案：写入 TODOS.md、跳过、放进当前 Plan |
| plan-design-review-fix | plan-design-review / approval / two-way | fix-now、defer、skip | [设计评审发现的问题](../plan-deisgn-review-doc.md#pdr-12) 的 Apply to this Plan、Defer、Keep current behavior |
| review-finding-fix | review / approval / two-way | fix-now | [Review 发现处置](../review-doc.md#finding-disposition)：现在修对应 fix-now；其他处置记录真实文字；安全类发现按类别用下面三道单向题 |
| review-sql-safety | review / approval / one-way | 无固定选项 | Review 中 SQL 和数据安全类发现的处置；Ship 发布前评审的同类发现同样使用 |
| review-llm-trust-boundary | review / approval / one-way | 无固定选项 | Review 中 AI 输出信任边界类发现的处置；Ship 发布前评审的同类发现同样使用 |
| review-security-finding | review / approval / one-way | 无固定选项 | Review 中上面两类以外的安全类发现（如 XSS、命令注入、认证授权、证书校验、秘密泄露）的处置；Ship 发布前评审的同类发现同样使用 |
| review-pr-comment-valid | review / approval / two-way | fix-now、acknowledge、false-positive | [Review 的有效 PR 评论](../review-doc.md#optional-pr-feedback)：修复、确认收到、认定误报 |
| review-pr-comment-false-positive | review / approval / two-way | reply、fix-anyway、ignore | 误报 PR 评论：回复解释、照样修、忽略；Ship 同样使用 |
| ship-release-pipeline-missing | ship / approval / two-way | accept、defer、skip | [Ship](../ship-doc.md) 新增可发布产物却没有发布流水线：现在补、延期加入 TODOS.md、不需要 |
| ship-pre-landing-review-fix | ship / approval / two-way | fix-now、skip | Ship 发布前评审的普通问题逐项 Fix、Skip；安全类发现用 review-sql-safety、review-llm-trust-boundary、review-security-finding |
| ship-pr-comment-valid | ship / approval / two-way | fix-now、ack-and-ship、false-positive | Ship 的有效 PR 评论：修复、知情继续发布、认定误报 |
| ship-test-failure-triage | ship / approval / one-way | fix-now、add-p0-todo、ack-and-ship | [测试失败分流](resolvers/gen-test-failure-triage.md)：现在查修、记为 P0 TODO、知情继续；Implement、Review 同样使用 |
| ship-todos-create | ship / approval / two-way | create、skip | 没有 TODOS.md 时 Create 或 Skip |
| ship-todos-reorganize | ship / approval / two-way | reorganize、keep | 已有 TODOS.md 格式错时 Reorganize 或 Keep |
| ship-version-bump-tier | ship / routing / two-way | major、minor、patch | 需要明确决定的版本级别；自动 patch 不提问 |
| qa-bug-fix-scope | qa / approval / two-way | fix-now、defer | [QA 修复处置](../qa-doc.md#triage-and-repair) 中的 Fix now/Defer 选择 |
| qa-side-effect-permission | qa / approval / one-way | 无固定选项 | [QA](../qa-doc.md) 对具体目标做有真实副作用的操作前取得明确许可：生产或不确定环境里的表单提交、写 API、消息、付款、迁移、部署、删除，以及复现时仍需许可的付款、消息、删除、重置；QA-only 同样使用 |
| autoplan-user-challenge | autoplan / approval / one-way | accept、reject | [Autoplan](../autoplan-doc.md) 最终关口逐项回应方向挑战 |
| upgrade-inline | upgrade / approval / two-way | yes-upgrade、always-auto、not-now、never-ask | [升级](../upgrade-doc.md#inline-choice) 内联提示：现在升级、总是自动、暂不、不再提醒 |
| plan-tune-enable | plan-tune / approval / two-way | enable、cancel | 启用、取消 |
| plan-tune-confirm-mutation | plan-tune / approval / two-way | accept、reject | 清除偏好的本次明确确认 |
| learn-prune-remove | learn / approval / one-way | remove、keep、update | [Learn](../learn-doc.md) 清理时对每条标记的经验选择删除、保留或更新；删除会删掉该 type 和 key 的全部历史行 |
| learn-export-overwrite | learn / approval / one-way | append、replace | Learn 导出到已存在的独立文件时，选择追加还是替换原内容 |
| preamble-routing-injection | preamble / approval / two-way | accept、decline | [路由规则写入](resolvers/preamble/gen-routing-injection.md) |
| preamble-cross-project-learnings | preamble / approval / two-way | accept、reject | [历史经验检索](resolvers/gen-prior-learnings.md)的跨项目搜索询问 |

只在题义吻合且对应业务真正需要询问时使用该编号。用户已经决定、不适用、自动完成的步骤不补问、不补造回答。QA 和 QA-only 有真实副作用的操作用 qa-side-effect-permission，不复用上述双向处置编号。

同一道题可以多次出现，共用登记编号，每次提问靠事件编号或工具调用编号区分。Codex 导入把题目后面的下一条用户消息当作这道题的回答，再按事件编号去重。用户实际选择需对应本次实际呈现的选项；两项合法选择不因登记了三个键而强加第三项。选项的 label 固定使用稳定选项键，解释及代价放在用户语言的 description 中；推荐后缀仍沿公共协议。这样 Claude 的 resolveOptionKey 与 Codex 直接记录可得到相同键，不按位置猜含义。本次实际选项和稳定键对不上时，题义相同就沿用登记编号：能对应的选择用稳定键，对应不上的选择记录真实文字，安全分类不变；只有题义不同才用临时编号。不能把不相干方案硬配到某个键。

Plan Tune 的启用和变更确认两个控制题均登记为 two-way，按当前开关、显式偏好、推荐项和安全规则决定正常询问或自动作答。自动决定按真实来源记录，不冒充用户本次亲自回答。其余消费者仍按各自合同处理单向、安全、拆分及未答状态。

## Flow

只有所属流程已经使用这些功能、而且满足启用条件时，才执行下面的偏好检查和记录；登记本身不给任何 Skill 增加这些步骤。

```text
实际业务需要询问 → 依据题义查登记编号
  ├─ 登记表自身有此编号 → 返回完整定义
  │    ├─ 单向问题 → 由用户亲自回答
  │    └─ 双向问题 → 已保存的偏好、推荐项和拆分规则
  │    能对应的选择用稳定键；对应不上的记录真实文字
  └─ 未登记或原型链上的属性名 → undefined → 选用 <skill>-<短名> 作为编号 → 检查摘要
       ├─ 提到单向操作 → 由用户亲自回答
       └─ 没提到 → 按双向处理，交偏好规则
实际回答或已发生的自动决定（Codex 导入把题目后面的下一条用户消息当作回答）
  → 按共享问题日志保存 Skill、选择和事件身份
listQuestions → 全部登记定义 → gen-question-tuning 按 Skill 输出选项键
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 登记题 | 返回固定定义 | getQuestion | id、Skill、类别、选项、安全分类与实际题义一致 |
| 未登记或原型链上的属性名 | 返回 undefined | Object.hasOwn | constructor/__proto__ 不得到定义 |
| 未登记题，摘要提到单向操作 | 按单向处理，由用户亲自回答 | 摘要判定 | 每一类单向操作的中文和英文摘要都判为单向 |
| 未登记题，摘要没提到 | 按双向处理，交偏好规则 | 同上 | 判为默认双向，偏好规则照常 |
| 用户已有决定、步骤不适用或无需询问 | 按业务自己的流程执行 | 所属 Skill | 不为登记或增加样本额外发问 |
| 单向问题 | 由用户亲自回答 | one-way 检查 | 保存偏好不能代答 |
| 双向且满足自动作答规则 | 按显式偏好处理 | --check/Hook | 不改其推荐、拆分和权限边界 |
| 本题只有部分已定义选项 | 只呈现适用选项 | key label、自然语言 description | 顺序变化不改变键，不强加业务选项 |
| 题义相同但本次选项和稳定键对不上 | 沿用登记编号，对不上的选择记录真实文字 | 共享问题日志 | 安全分类不变 |
| 题义不同 | 用临时编号记录 | 同上 | 不按字母、词语或相似名称套用登记编号 |
| Codex 导入 | 题目后面的下一条用户消息算这道题的回答，按事件编号去重 | `bin/parax-codex-session-import.ts` | 取题目后面的下一条用户消息作回答 |
| 多个同题事件 | 同题编号、不同事件身份 | 共享日志去重协议 | 正常重复选择可记录，重复投递不加样本 |
| 列出全部登记项 | 完整枚举 | listQuestions | 每个 id 可查且有实际向用户提问的位置 |

## Verification

已接通并满足启用条件的业务，按公共 Question Tuning 规则记录、展示和使用显式偏好。

`test/question-registry.test.ts` 核对完整定义、未知编号和原型链上的属性名；`test/question-registry-production-wiring.test.ts` 核对每个登记项能在所属模板或它使用的生成内容中找到实际提问步骤，并追到本文 Production Decision 对应的真实提问点。登记键由 gen-question-tuning 输出不代表业务已经提问。单向判定分别核对登记命中、每类摘要命中和默认双向。

对已接通并满足启用条件的提问，分别核对两个宿主的记录路径：Claude Hook 解析稳定选项键，Codex 记录同一事件编号和准确选项键。解释用用户语言，机器键保持英文。测试要验证后续流程能读取并使用实际问答产生的记录，不能只在测试里登记。
