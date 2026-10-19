# BDD Contract

## Purpose

`/bdd` 提供 Given／When／Then 的行为描述、抽象层级和场景质量规则。用户可以直接查阅这些规则或用它们检查已有场景；`/plan-case-review` 在准备用例前完整读取规则，并在完整行为主审中继续使用。

BDD 是规则参考，输出是规则说明、场景表达或对实际文本的质量意见。正式 Plan 的选择、需求决定、完整覆盖、独立 CASE 的保存、图片关联、评审记录和发布由 [Plan Case Review](plan-case-review-doc.md) 负责。场景写得清楚或结构合法，不代表已经实现行为或执行测试。

## Inputs and Consumption

| Input or output | Responsibility |
|---|---|
| 直接询问写法 | 解释适用规则；没有具体需求或场景时不声称完成用例审查 |
| 给定需求与场景 | 按需求层级检查实际文本，给出具体问题及表达建议；通用规则查阅不要求先创建 Plan |
| Plan Case Review 的已确认要求 | 主流程提供最新完整要求及实际 CASE，准备前加载规则，主审时核对所有适用行为 |
| 表达问题与未决定的行为 | 能准确表达已有要求的，按规则整理；预期行为尚未决定的，说明缺项，由主流程按原 finding 决定处理，不填猜测的 Then |
| 正式 CASE | 正文格式按本文；目录、文件名、Plan 身份、实际读取、图片关联、保存与回读按 [Case Artifact and Publication](plan-case-review-doc.md#case-artifact-and-publication) |

## Flow

```text
用户直接使用 BDD，或 Plan Case Review 在准备场景前加载规则
  → 完整读取规则及本次实际提供的材料
    ├─ 必要内容不可读 → 报告实际限制，停止依赖该内容的判断
    ├─ 只问写法 → 说明适用规则，不宣称已审具体场景
    └─ 有需求或场景 → 按要求的抽象层级检查
        ├─ Contract / function → 直接表达函数、解析器或规则的输入输出
        └─ Feature / acceptance → 业务行为与可观察状态；路径本身是行为时保留必要操作
      → 按 Scenario Rules 逐项核对
        ├─ 只是文件、提交或构建等交付要求 → 留给主流程的 Plan 与代码审查
        ├─ 多个行为、阶段反复或 Or 分支 → 拆成独立场景
        ├─ 同一行为需要多组输入 → Scenario Outline / Examples；正式 CASE 仍用扁平场景结构
        ├─ 同一阶段的多项条件、同一终态的断言或一组输入 → And / 适量 But、数据表或 doc-string
        ├─ 步骤过长或数据重复 → 拆行为或使用表格，保留必要前提
        ├─ 错误路径 → 函数层按已确认契约断言错误返回值或异常及约定信息，不补造细节；验收层写可观察的拒绝或错误结果
        ├─ 需要说明启用条件 → config.key=value 或 Always active
        └─ 其余质量问题 → 按规则指出原文和具体改法
      → 核对目标行为是否已明确
        ├─ 未决定 → 说明缺项，交回调用方的既有决定步骤，不猜 Then
        └─ 已明确 → 只整理已确认的行为表达
      → 用于正式 CASE 时核对 Case Body Format
        ├─ 编号、阶段、分组或正文结构错误 → 指明错误，按调用方权限处理
        └─ 结构合法 → 仍保留语义和整份覆盖检查
      → 交付规则说明或实际文本的质量结果
        ├─ 直接使用 → 在当前会话给出说明或建议
        └─ Plan Case Review → 准备、完整主审继续引用；保存与发布回所属合同
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 只问规则／提供实际文本 | 说明写法／检查给定内容 | 读取本次必要材料 | 不把规则说明说成已经完成场景审查 |
| 必要内容不可读 | 说明限制并停依赖判断 | 保留实际读取错误 | 不推断缺失内容或假称读过 |
| Contract / function | 直接写代码层行为 | 函数、解析器或规则的真实输入输出 | 不强加用户故事、页面或点击流程 |
| Feature / acceptance | 写业务行为和可观察状态 | 优先描述状态；交互路径本身是行为时保留必要操作 | 非必要 UI、API、数据库及选择器细节不进入步骤 |
| 只有交付约束 | 保留在 Plan 与代码审查范围 | 文件、提交、发布流程及 build/lint/typecheck 由主流程核对 | 不凑成产品行为场景 |
| 多行为、反复阶段或 Or | 拆分独立场景 | 每个场景只说明一个行为，阶段保持顺序 | 各场景独立，不依赖前一场景留下的状态 |
| 同行为多输入／输入不产生有效变体 | 使用 Outline 与 Examples／普通场景 | 只保留有行为价值的输入变化 | Examples 保留在所属扁平场景内 |
| 同阶段多项内容／列表或结构化内容 | And、适量 But／数据表或 doc-string | 条件、动作与断言分别表达 | 不把多个动作或断言挤进一个步骤 |
| 过长场景或重复数据 | 拆分行为或使用表格 | 目标少于十步，表格保持一屏可读 | 不删掉必要前提和结果 |
| 错误行为或启用条件 | 按抽象层级写错误结果，按既有形式说明启用 | 约定的错误返回值／异常类型及约定消息／用户可见结果；未约定细节不补造；config.key=value 或 Always active | 结果可核验，不只有“成功”“调用了服务”等说法 |
| 其余质量问题 | 按 Scenario Rules 给出具体改法 | 核对措辞、数据、词汇、标题及可观察结果 | 不用模糊词掩盖未决定的行为 |
| 预期未决定／已有确认要求 | 交调用方决定／准确表达 | 沿主流程原有 finding 权限，不替用户定需求 | 不编造 Then，不重复已确认决定 |
| 正式 CASE 结构错误／合法 | 指明错误／继续语义与覆盖检查 | 使用下文格式及主流程既有校验职责 | 示例围栏及 doc-string 不冒充正式场景；结构通过不等于行为完整 |
| 直接交付／主流程消费 | 会话说明或建议／回原调用位置继续 | 准备前完整加载，主审按规则检查；正式读写归 Case Artifact | 质量意见由调用方消费，正式产物沿用 Case 合同 |

## Abstraction Levels

Given／When／Then 对应 Arrange／Act／Assert，两种层级都采用后面的通用规则。

| Level | Writing rule |
|---|---|
| Contract / function | 要求描述纯函数、解析器或规则检查时，行为本身就在代码层。直接写函数、输入、输出及错误，保持轻量；按要求本来的层级表达 |
| Feature / acceptance | 要求描述用户可见功能时，使用业务语言，优先描述状态而不是逐次点击；只有操作路径或技术边界本身就是被要求的行为时，才保留相应细节 |

层级依被覆盖的要求判断。`acceptance` 专用规则只约束功能／验收层，不能把非 UI 的要求改写成页面操作。

## Scenario Rules

| Rule | Required expression |
|---|---|
| 行为与独立性 | 写系统做什么，而不是实现步骤；一个场景一个行为，单行标题聚焦该行为。标题把多个行为用 and／且连接时拆分，各场景独立，读者能顺序理解并执行 |
| 行为与交付证据 | 文件清单、修改边界、提交形态、评审发布流程、构建及静态检查命令属于交付要求，留在 Plan 中由代码审查核对；不把这些要求包装成行为场景 |
| Given | 只写理解该行为所需的最小充分前提，去掉无关设置；验收层优先描述已有状态 |
| When | 表达触发该行为的一次动作，说明有意义的动作而不是每个机械子步骤 |
| Then | 对同一 Given／When 写一个可核验的终态：返回值、抛出错误、状态、用户所见或系统报告；相关断言用 And 延续。不能只写“正常”“成功”或“调用服务”而不说明如何观察 |
| 阶段与连接词 | 严格 Given → When → Then，每阶段只出现一次。And 延续同一阶段，But 只在必要对比时使用；多个动作或断言分成步骤。Or 表示的不同分支拆成场景，同一行为的输入变化用下述变体规则 |
| 语言 | 第三人称、现在时、明确主谓关系；结果不使用 should／probably／generally／应该／可能／视情况等模糊措辞。固定关键字用英文，标题和语义步骤跟随用户语言，未要求翻译或改写时保留用户原文 |
| 数据 | 使用具体合理的姓名、数量、金额、日期或标识，不用 foo／bar／lorem 等填充；场景本来就在检查通用、非法或无意义输入时，可以把这些值作为真实输入 |
| 字符串与结构化值 | 字符串参数使用双引号；多行内容、JSON、XML、邮件等用 doc-string（`"""`），列表或输入集合用步骤数据表；表头简洁并用 kebab-case |
| 长度与变体 | 场景目标少于十步，过长时拆行为或使用一屏可读的表格。同一行为需要多组输入才使用 Scenario Outline 与 Examples；无有效输入变化时用普通场景，不生成无行为价值的重复行 |
| 错误路径 | 函数／契约层按已确认契约断言可观察的错误结果：返回错误时检查约定的返回值或结构；抛异常时检查约定的异常类型及消息，相关断言用 And 延续；未约定的细节不补造。功能／验收层写用户可见的错误、拒绝结果或其他可观察状态 |
| 启用条件 | 场景需要说明行为如何启用时，使用 `config.key=value` 或 `Always active` |
| 统一词汇 | 角色、领域对象和状态使用同一套词汇；只有业务确实区分的概念才使用不同名称 |

交付前逐项核对上述规则。Then 写成动作、多行为混在一起、无关的 Given、模糊断言、填充数据、同义词漂移、验收场景泄漏无关自动化细节及滥用 Outline，均按对应规则处理。

## Case Body Format

正式 CASE 正文使用扁平的 `### S<n>: <title>` 场景序列，从 `S1` 连续编号，首个场景前没有正文，不插入二级分组标题或评审记录子节。每场景恰有一次按顺序排列的 Given、When、Then；And、But、数据表、doc-string 及同一行为的 Examples 都保留在所属场景中，不改变顶层结构。

固定场景标识和关键字使用英文，标题与步骤语义跟随用户语言。编号表示本轮排列，不是跨轮永久问题身份。Markdown 围栏和 doc-string 内的示例标题或步骤不算正式场景，也不计作覆盖。

结构由主流程既有 `parax-case-validate.ts <plan-or-case-body.md>` 校验职责检查；命令的正式 Plan 输入、独立文件定位及完整图片关联仍引用 [Case Preparation and Independent Review](plan-case-review-doc.md#case-preparation-and-independent-review)。模型核对标题、抽象层级、可观察结果与实际需求，机器结构合法不代替这些判断。

正常、边界、错误及非法输入是整份用例的适用覆盖目标，不是必须插入的分组标题。`/plan-case-review` 对最新完整 Plan 承担来源、覆盖、重复、矛盾及未决问题检查，不能只审格式。

## Entry and Shared Wiring

| Surface | Contract |
|---|---|
| Skill identity | `name: bdd`，工具声明为 `Read`；英文 description 和 when_to_use 说明规则查阅及场景质量用途，正式用例生产者为 `/plan-case-review` |
| Rule source | `skills/bdd/SKILL.md.tmpl` 维护规则，`skills/bdd/SKILL.md` 是公共构建生成的运行时读取目标 |
| Dynamic content | 沿用唯一的 `{{MAKE_AI_SPEAK_LIKE_A_HUMAN}}`，由现有 `genMakeAiSpeakLikeAHuman` 生成自然表达规则；当前参考入口不展开 PREAMBLE |
| Host generation | 模板生成、宿主路径与名称改写引用 [Skill Build](scripts/gen-skill-docs.md) 和 [Host Documents](scripts/host-docs.md)；两宿主消费同一规则源 |
| Case call site | 主模板准备场景前完整读取 `${PARAX_ROOT}/skills/bdd/SKILL.md`；后续完整主审继续按规则核对实际 CASE，调用时机不因拆分合同改变 |

独立使用以实际给定材料为准；主流程通过自己的准确 Plan、实际 CASE 和既有读取接口提供材料。BDD 的语言及质量意见不取得 Plan 修改、正式保存或发布权限，这些动作沿调用方合同执行。

## Sources and Alignment

| Responsibility | Source | Boundary |
|---|---|---|
| 只读规则入口、双层抽象及质量规则 | `skills/bdd/SKILL.md.tmpl:6–34,59–143`；[Plan Case Review](plan-case-review-doc.md#case-preparation-and-independent-review) 的既定规则消费 | 保留已确认的 BDD 业务与写法，独立维护共用规则 |
| 扁平场景格式和示例边界 | `skills/bdd/SKILL.md.tmpl:40–51`；Plan Case Review 的完整结构与图片关联职责 | 固定正文结构与模型语义分开，CASE 的独立文件及 Plan 关联由生产者拥有 |
| 写作规则来源 | 现有模板的 Provenance：Automation Panda 的 Gherkin Guidelines、Cucumber BRIEF、Specification by Example 及 BDD 层级说明 | 保留既有来源归属，用自然语言表达同一规则，不因拆分发明新写法 |
| 业务骨架与共享机制 | Plan Case Review 的 [Shared Alignment](plan-case-review-doc.md#shared-alignment)；公共构建独立合同；现有自然表达占位 | 主流程保留自己的编排与 gstack 对齐依据；BDD 保持规则参考职责，公共前言和生成器按既有合同引用 |

## Verification

| Area | Required check |
|---|---|
| Rule preservation | 两种抽象层级、行为与交付要求、独立性、标题、阶段、语言、数据、表格、变体、错误、启用条件及词汇逐项保留 |
| Body format | 连续场景号、固定阶段及顺序、扁平结构、用户语言、围栏和 doc-string 示例边界一致；图片关联仍归 Case 主流程 |
| Direct consumption | 准备前完整读取，主审继续使用；完整需求覆盖、真实决定、保存、回读和发布职责不因引用而丢失 |
| Standalone and limits | 规则查阅可独立进行；具体场景只审实际材料，缺内容或未决定行为如实说明，质量意见不冒充实现或测试通过 |
| Contract consistency | 正文、流程图及分支表一致；共用规则集中于本合同，主流程保留自己的时机、输入、消费和产物责任 |
| Shared build | 核对现有单占位、真实绑定、Read 工具及宿主生成引用；公共动态构建保持原有职责 |

本合同核对不计作产品测试或实现验收。实际规则、校验器或消费者改造时，再按获准范围执行对应验证。
