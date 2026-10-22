# Question Registry Contract

## Purpose

`scripts/question-registry.ts` 登记实际业务问题的固定编号、所属 Skill、类别、安全分类和稳定选项键。可用于观察开发习惯的问题带可选 signal_key，供 [Plan Tune](../plan-tune-doc.md) 的固定信号计算和相关记忆读取使用。

登记记录的是已经存在的业务问题，不改变所属 Skill 的提问时机、选择数量、用户授权、产物读写或上下游边界。一个选项在不同题目中同名，不代表它影响同一个维度。

## Fields and Consumers

每项包含 id、skill、category、door_type、description，可选 options 和 signal_key。id、skill 为不超过 64 字符的 kebab-case；category 为 approval、clarification、routing、cherry-pick、feedback-loop 之一；door_type 为 one-way 或 two-way。description 用准确的英文说明题义；options 是本题可用的稳定英文键，不是显示字母。

| Consumer | Use |
|---|---|
| gen-question-tuning | 既有生成器按当前 Skill 列出登记编号与选项键，提供运行时登记路径 |
| scripts/one-way-doors.ts | 登记分类优先，未登记题按原有摘要规则判断 |
| lib/registry-load.ts、两个问题 Hook、Codex 日志写入 | 使用同一登记信息取得真实 Skill、准确选项键和安全分类 |
| developer-profile derive/trace | 按 signal_key 与精确 user_choice 取得固定增量 |
| 问答记忆读取 | 按当前真实题目的 signal_key 匹配已确认内容 |

`getQuestion` 只读取登记表自己的属性；constructor、__proto__ 等原型链名字返回 undefined。`listQuestions` 返回全部定义，每项 id 与登记键相同。未知题照实际来源记录，不能依据描述词、显示字母或原型属性临时补一条信号规则。

## Registered Questions

| ID | Skill / Category / Door | Options | Signal | Production Decision |
|---|---|---|---|---|
| plan-publication-approve | plan / approval / two-way | accept、revise、restart | 无 | [Plan](../plan-doc.md) 的完整 Plan 发布确认 |
| plan-review-mode | plan-review / routing / two-way | expand、selective、hold、reduce | scope-appetite | [需求评审范围选择](../plan-review-doc.md)：SCOPE_EXPANSION、SELECTIVE_EXPANSION、HOLD_SCOPE、SCOPE_REDUCTION |
| plan-review-expansion-proposal | plan-review / cherry-pick / two-way | accept、defer、skip | scope-appetite | 需求评审中单项扩展进入本 Plan、延期、跳过 |
| plan-eng-review-scope-reduce | plan-eng-review / routing / two-way | reduce、hold | scope-appetite | [工程评审](../plan-eng-review-doc.md) Step 0 复杂度触发后的缩减或保留范围 |
| plan-eng-review-arch-finding | plan-eng-review / approval / one-way | fix-now、defer、accept-risk | architecture-care | 工程架构 finding 的接受修订、延期、明确接受现状风险 |
| plan-eng-review-test-gap | plan-eng-review / approval / two-way | add-test、defer、skip | test-discipline | 工程 Tests 段普通测试缺口；直接写入的必需回归要求不产生这道问题 |
| plan-design-review-fix | plan-design-review / approval / two-way | fix-now、defer、skip | design-care | [设计评审 finding](../plan-deisgn-review-doc.md#pdr-12) 的 Apply to this Plan、Defer、Keep current behavior |
| qa-bug-fix-scope | qa / approval / two-way | fix-now、defer | code-quality-care | [QA 修复处置](../qa-doc.md#triage-and-repair) 中已有 Fix now/Defer 选择 |
| plan-tune-enable-setup | plan-tune / approval / two-way | enable-setup、enable-only、cancel | 无 | 启用并设置、启用但本次暂不设置、取消 |
| plan-tune-declared-dimension | plan-tune / clarification / two-way | low、balanced、high | 无 | 五项实际自我声明；题面说明当前维度，不作为观察信号 |
| plan-tune-confirm-mutation | plan-tune / approval / two-way | accept、reject | 无 | 声明调整、清除、提案应用或替换的本次明确确认 |

只在题义吻合且对应业务真正需要询问时使用该编号。用户已经决定、不适用、自动完成的步骤不补问、不补造回答。Focus Areas 确认仍是设计评审自己的具体重点选择，不能把它改成另一套深度模式来取得 signal。QA 属于不可自动决定的实际安全操作时按原有安全分支提问，不复用上述双向处置编号。

同一道 finding 的多个发生事件共享 question_id，单次事件靠原有事件编号或工具调用编号区分。Codex 导入按 [Shared Question Log](../plan-tune-doc.md#shared-question-log) 先确认实际问答唯一关联，再使用该身份去重；有事件编号不代表已证明回答属于这道题。用户实际选择需对应本次实际呈现的选项；两项合法选择不因登记了三个键而强加第三项。稳定选项键作为固定 label，解释及代价放在用户语言的 description 中；推荐后缀仍沿公共协议。这样 Claude 的 resolveOptionKey 与 Codex 直接记录可得到相同键，不按位置猜含义。若确需动态方案、不能使用这些稳定选项，使用对应 ad-hoc 问题并保留真实文字，不能把不相干方案硬配到某个键。

Plan Tune 的三个控制题均登记为 two-way，按既有开关、显式偏好、推荐项和安全规则决定正常询问或自动作答。自动决定按真实来源记录，不冒充用户本次亲自回答。其余消费者仍按各自合同处理单向、安全、拆分及未答状态。

## Signal Values

固定信号表由 `scripts/psychographic-signals.ts` 承载，版本为 0.1.0。Dimension 为 scope_appetite、risk_tolerance、detail_preference、autonomy、architecture_care。每次推导先把五维总分置零；以下是可生产到达的精确增量，未列组合返回空增量。

| Signal | Choice | Dimension Delta |
|---|---|---|
| scope-appetite | expand | scope_appetite +0.06 |
| scope-appetite | selective | scope_appetite +0.03 |
| scope-appetite | hold | scope_appetite -0.01 |
| scope-appetite | reduce | scope_appetite -0.06 |
| scope-appetite | accept | scope_appetite +0.04 |
| scope-appetite | defer | scope_appetite -0.01 |
| scope-appetite | skip | scope_appetite -0.03 |
| architecture-care | fix-now | architecture_care +0.05、risk_tolerance -0.02 |
| architecture-care | defer | architecture_care -0.02 |
| architecture-care | accept-risk | architecture_care -0.04、risk_tolerance +0.04 |
| test-discipline | add-test | architecture_care +0.03、detail_preference +0.02 |
| test-discipline | defer | architecture_care -0.01 |
| test-discipline | skip | architecture_care -0.04 |
| design-care | fix-now | architecture_care +0.02 |
| design-care | defer | architecture_care -0.01 |
| design-care | skip | architecture_care -0.03 |
| code-quality-care | fix-now | detail_preference +0.02、architecture_care +0.03 |
| code-quality-care | defer | architecture_care -0.02 |

applySignal 只在登记题的 signal_key 和精确选项同时命中时修改总分，返回本次增量；newDimensionTotals 返回五维零值；normalizeToDimensionValue 使用 `1 / (1 + Math.exp(-total * 3))`。定义、计算和 trace 共用同一表。一个没有匹配贡献的维度维持 0.5 基线；它不是用户真实声明，也不是已经证明的中立偏好。

## Flow

```text
实际业务需要询问 → 依据题义查登记编号
  ├─ 登记表自身有此编号 → 返回完整定义
  │    ├─ 单向问题 → 用户真实决定
  │    └─ 双向问题 → 原有偏好、推荐项和拆分规则
  │    使用本次稳定选项键；动态内容无法对应时回到 ad-hoc
  └─ 未登记或原型链名字 → undefined → 原有 ad-hoc/观察记录
真实答案（Codex 导入先按共享日志合同核对唯一关联）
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
| 登记题 | 返回固定定义 | getQuestion | id、Skill、类别、选项、门类型与实际题义一致 |
| 未登记或原型链名字 | 返回 undefined | Object.hasOwn | constructor/__proto__ 不得到定义 |
| 用户已有决定、步骤不适用或无需询问 | 按业务原流程执行 | 所属 Skill | 不为登记或增加样本额外发问 |
| 单向问题 | 真实用户决定 | 现有 one-way 检查 | 保存偏好不能代答 |
| 双向且满足原自动规则 | 按显式偏好处理 | 原 --check/Hook | 不改其推荐、拆分和权限边界 |
| 本题只有部分已定义选项 | 只呈现适用选项 | key label、自然语言 description | 顺序变化不改变键，不强加业务选项 |
| 题义/动态选项无法精确对应 | 真实 ad-hoc 记录 | 原有日志路径 | 不按字母、词语或相似名称猜权重 |
| 信号和选项匹配 | 返回并累计表中增量 | applySignal | exact-input 测试、真实登记链验证 |
| 无信号、未知选项、未登记题 | 空增量 | 相同计算函数 | 发布确认的 accept 不获得扩展权重 |
| Codex 导入回答归属明确或不明 | 只恢复唯一对应的实际答案，其他保持未恢复 | 共享日志的问答关联规则 | 不用事件编号代替配对证据 |
| 多个同题事件 | 同题编号、不同事件身份 | 共享日志去重协议 | 正常重复选择可记录，重复投递不加样本 |
| 记忆匹配或不匹配 | 相关内容或空上下文 | Plan Tune 记忆读取 | 不由记忆产生选择或授权 |
| 列出全部登记项 | 完整枚举 | listQuestions | 每个 id 可查且有真实生产提问点 |

## Alignment and Verification

参考 `gstack/scripts/question-registry.ts:267–283、313–338、369–376、411–418` 的相同业务问题，以及 `scripts/psychographic-signals.ts` 的对应固定数值。需求评审改用自有 Skill 名；QA 只登记其既有两种处置；PDR finding 对应已有三种决定。`plan-publication-approve` 对应参考 `office-hours-design-doc-approve:255–262`，同样无 signal_key。Plan Tune 三个控制题对应参考登记 `:558–579` 与模板的实际同意/设置/确认流程，同样登记为 two-way，使用既有偏好检查、推荐项和安全规则。

观察只计算上述真实接通的题义；其他业务仍通过原有问答路径记录、展示和使用显式偏好。

保留 `test/question-registry.test.ts` 的完整定义、未知及原型键检查，`test/question-registry-production-wiring.test.ts` 核对登记项在其实际模板或该模板直接消费的生成内容中可达。登记键由既有生成器输出不代表业务已经提问：还须追到本文 Production Decision 对应的真实提问点。信号计算参考 `gstack/test/plan-tune.test.ts` 的精确增量与未知组合断言，推导再按 Plan Tune 的同日志重算和 trace 方法验证。

两个控制来源分别核对：Claude Hook 的实际稳定 label 解析，Codex 的同一事件编号和精确选项键。语义解释用用户语言，机器键保持固定英文。测试仅为未来生产消费作证，不能靠只在测试中登记或调用一张信号表满足接线。
