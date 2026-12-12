# gen-autoplan-voice-rules

`CASE_FILE` 保存[用例引用](../../plan-case-review-doc.md#case-artifact-and-publication)，工程按同一方案回读。

## Purpose

`scripts/resolvers/gen-autoplan-voice-rules.ts`：生成 Autoplan 分类、复核和汇总片段。

输入 BuildContext 和必填 fragment。setup、plan-review、eng-review 复用 [Planning Voice Protocol 的 Flow](gen-planning-voice-protocol.md#flow) 生成；setup 的预检结果供本轮适用阶段复用，Claude 宿主的设计外审通过原 Design Runtime 入口使用该结果；其余片段从当前宿主预先列好的片段表选取。未提供宿主时按 Claude 处理；Codex 生成只由当前宿主完成评审、并说明缺少外部复核的内容，不把同模型的另一个实例算成外部模型。

静态片段的内容：

- classification：每项决定都要分类。Mechanical 只有一个明显正确的答案，直接定。Taste 包括各有取舍的可行方案、涉及 3 至 5 个受影响文件或范围还拿不准的提议，以及有理由的不同意见（Claude 宿主上的 Codex 异议，或 Codex 宿主上缺少独立佐证的顾虑）。不改用户方向的 Taste 自动定，在最终关口说明推荐；要改变方向的只提建议，获接受前保留原要求。两路都建议对用户定下的前提、范围或方案作同一项改动（合并、拆分、增加或删除）时，归为 User Challenge，由用户在最终关口决定。Claude 宿主在该关口说明原方向、改动建议、实际来源和理由、可能遗漏之处及判断错的代价。Codex 宿主只有一路，改向建议归 Taste。用户原方向是默认选择；若两路都指出安全或可行性风险，或单宿主复核指出这类风险，在最终关口明确说明，由用户决定。
- phase-order：阶段顺序一行：开始 → 外部复核预检（Codex 宿主上是跨模型可用性）→ 需求评审 → 适用时的设计评审 → Case → 工程评审 → 最终关口。
- user-challenge-trigger：对用户既定方向的同一项具体改动，两路都推荐才触发 User Challenge；只有一路推荐的改动按偏好取舍处理；Codex 宿主上只有单宿主复核一路，它建议改变方向的也按偏好取舍处理。涉及改变用户既定方向时，只提出推荐，最终关口接受前保留原要求。
- eng-architecture-override：架构方案优先选清楚、容易理解的做法；不改变用户方向的不同看法记为偏好取舍（Claude 宿主上是 Codex 有正当理由的不同意见，Codex 宿主上是单宿主自己的合理顾虑）；两路都推荐对用户既定方向作同一项改动时，该改动才记为 User Challenge；只有一路推荐的改动记为偏好取舍。Codex 宿主只有一路复核，它推荐的方向变更也记为偏好取舍。涉及改变用户既定方向时，只提出推荐，最终关口接受前保留原要求。
- outside-skip：Claude 宿主跳过独立需求评审的 `## Phase 5: Outside Voice` 和独立工程评审的 `## Outside Voice — Independent Challenge`，这两个阶段各自运行 Autoplan 复核，只用本阶段实际可用的意见。设计通过 [Design Runtime](gen-design-runtime.md#purpose) 的 Autoplan 分支使用父级预检和前序需求发现，Case 沿自己的复核路径执行。Codex 宿主的独立需求和工程评审均无外审节；两个内联阶段各完整评审一次，不另派本地代理。
- verification：最终关口前逐阶段核对实际产物：需求评审的前提评估、十一项检查的发现（适用项没有发现问题时，简述查了什么，以及为什么判断没有问题）、不在范围和已有内容；无 UI 时记录跳过设计；有 UI 时核对七项检查和实际视觉状态，核对已采用设计图的引用和说明；涉及改变用户既定方向的候选图，在最终关口获用户接受前仍是建议，仅有文字或图片不可用时说明限制；在准确的 `CASE_FILE` 路径核对已保存并复核的完整 CASE、对当前 Plan 的覆盖和适用的图片关联；工程评审的架构发现、测试缺口决定、不在范围和已有内容、实际测试清单路径；最后核对 Plan、CASE、实际存在的批准图、适用的阶段任务和清单彼此一致。复核结果按实际来源核对：Claude 宿主上的需求和工程阶段保留实际外审来源、可用意见及限制，两份意见都可用才核对共识表；适用设计核对已有七项检查对照表及真实来源和降级。Codex 宿主上各阶段标明跨模型复核不可用，使用当前宿主的实际检查结果，不要求双路共识。
- final-summary：决定总数及三类各多少；每个 User Challenge 的原方向、建议及实际来源、理由、可能遗漏、错了的代价；每个偏好取舍写明推荐及理由；有其他可行方案时说明其影响，未找到其他可行方案时，原方案有已知限制才说明；自动决定数；各阶段结果和实际复核来源，Case 列出已保存并复核的实际文件路径及复核限制。Claude 宿主上需求和工程阶段只摘要实际取得的意见并注明来源与限制；两份意见都可用才报告一致数（需求 5 项、工程 6 项），否则共识为 N/A。无 UI 只报设计跳过；有 UI 时展示七项检查的实际结果、视觉状态、复核来源和限制；Codex 宿主上标明跨模型复核不可用。
- audit：复核记录随 [Autoplan 的 Batch Review Input](../../autoplan-doc.md#batch-review-input) 批量事务一起写入，两个 voice 对象按各阶段实际复核结果填写 `status`（`clean` 或 `issues_found`）、`source` 和共识计数；可用意见少于两份时两数均为 0，不从缺席的表取数；Codex 宿主上 source 记 unavailable，两项共识计数为 0。
- important-gates：有争议的前提和所有 User Challenge 都留到唯一的最终业务关口，中途不另加前提确认；加载进来的 Skill 里其余业务提问都按三类决定处理，采用设计图若不改变用户既定方向，按偏好取舍自动决定并在最终关口展示；若会改变既定方向，按 user-challenge-trigger 区分 Taste 和 User Challenge，在最终关口获用户接受前保留原要求。隐私和实际外部动作的授权按 [Autoplan](../../autoplan-doc.md#decisions-and-audit) 引用的所属公共权限规则执行。

## Flow

```text
检查 fragment → 缺失 → 拒绝
              → setup／plan-review／eng-review → 共享协议＋本阶段规则
              → 其他名字 → 当前宿主片段表 → 表中直接定义的片段名 → 返回文本
                                        → 未知或原型链上的属性名 → 拒绝
Claude → 主审＋盲审与带上下文复核；Codex → 只由当前宿主评审＋说明缺少外部复核
阶段 → 需求 → 适用设计 → Case → 工程；需求／工程外部复核在主体检查前，只在两份意见都可用时交共识表
需求交接 → 无失败模式时接受七列表缺席
工程交接 → 取得本轮已保存、读回并审过的 CASE → 使用这份 CASE，无新代码路径时接受五列表缺席
         → 未取得这份 CASE → 只暂停依赖它的工程和发布步骤
有 UI → 视觉步骤结束 → Claude：Design Runtime 的 Autoplan 分支使用父级预检和前序需求发现，再做七项检查
                     → Codex：无外部设计复核，由当前宿主做七项检查并标 Cross-model: N/A
Case → 实际用例准备、保存检查及反证 → 按当前宿主的 Case 协议复核，有上下文复核时只给当时已有的材料 → 完整行为主审
最终业务决定 → Mechanical 自动；Taste 在最终关口呈现，涉及用户既定方向的只推荐、接受前保留原要求；User Challenge 与争议前提一起交到唯一最终业务关口
隐私和实际外部动作授权 → 按所属公共权限规则执行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 缺失或未知片段 | 失败 | 抛错，禁止原型链取值 | 空、未知、constructor、__proto__ |
| 三个规划片段 | 复用共享协议 | 调用 preflight 或 pass | 两宿主分别核对 |
| 静态片段 | 选当前宿主文本，内容见上文各片段 | classification、phase-order、user-challenge-trigger、eng-architecture-override、outside-skip、verification、final-summary、audit、important-gates | 逐片段构建 |
| User Challenge、争议前提或涉及用户既定方向的 Taste | 保留原要求，最终接受前只提出推荐 | 交唯一最终业务关口；其余业务提问按三类决定自动处理 | 两宿主文字断言；单路和单宿主不提前采用方向变更 |
| 隐私和实际外部动作授权 | 按所属公共权限规则执行 | 引用 Autoplan 的权限边界，不作为业务提问自动决定 | 真实授权与图片 Taste 决定分开 |
| 阶段与复核时机 | 片段描述四阶段，主审深度不缩减 | 需求和工程主体检查前复核；需求没有失败模式、工程没有新代码路径时，接受对应表由原 writer 移除的结果；工程使用本轮 Case 主审交接的完整 CASE，没有合法交接时只暂停依赖它的工程和发布步骤；有 UI 时，Claude 在视觉结束后经原设计入口复核再做七项检查，Codex 直接做单宿主七项检查；Case 在实际用例准备和反证后、完整主审前使用自己的复核生成器 | Case 保留宿主降级和完整主审的文字断言 |
| 审计 | 复核记录随批量事务一起写入 | 按实际来源与返回计数填入 write-autoplan 事务的两个 voice 对象 | 两个宿主的 status 均取 clean 或 issues_found；Codex 的来源为 unavailable，两项共识计数为 0 |

## Dependencies

[Autoplan](../../autoplan-doc.md#public-integration-boundary) 消费本生成器的片段；生成器返回文本，不运行模型或写账本。三个规划片段调用 [Planning Voice Protocol](gen-planning-voice-protocol.md#flow)。Claude 宿主的设计复核沿 [Design Runtime](gen-design-runtime.md#purpose) 接入，Codex 宿主的该入口不生成外部设计复核。Case 沿自身协议执行；有带上下文的复核时，只提供当时已有的准备观察、决定和待核问题。

## Tests

- 免费：`test/gen-autoplan-voice-rules.test.ts` 核对两宿主的片段、分类和审计字段；`test/codex-agent-generation.test.ts`、`test/autoplan-never-auto-decide.test.ts` 核对生成文档的宿主规则与最终关口；`test/plan-case-voice-rules.test.ts` 核对阶段与共享协议的衔接；`test/autoplan-dual-voice-checks.test.ts` 用工具事件核对题面配对及返回顺序。
- 付费：`test/skill-e2e-dynamic-generators.test.ts` 区分两路与单路的改向建议、设计图采用和实际外部动作授权；`test/skill-e2e-autoplan-dual-voice.test.ts` 检查需求阶段两路实际返回、共用的严格 Plan 工作稿及路径，以及盲审返回、上下文写入和 Codex 调用的先后顺序。
