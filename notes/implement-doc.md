# Implement

## Purpose

`/parax:implement` 把一个已选中的正式 Plan 或用户直接提出的需求实施为代码及相应交付物，完成实际验证，再交给 `/parax:review`。

本 Skill 的职责是实施，不代做需求、设计、BDD 或工程评审；需要上游处理时，按 Planning Gaps 经确认调用对应 Skill，由它按自己的合同交付结果，再返回实施。本 Skill 不代替 Review 的准入结论，也不执行 Ship、推送、创建 PR/MR、合并或发布。

Plan 是有计划实施的主要需求依据；CASE 是可选的补充行为约定。任务列表、工程结论和设计材料分别提供实施安排、技术约束和设计依据，实施仍须读取完整 Plan。没有 Plan 时，以用户明确的需求和范围为准，不伪造上游产物。

## Governing Rules

- 以实际实现和本文件引用的产物合同为依据，不凭记忆补命令、字段或状态。
- 上游产物的身份、目录、命名、固定节点和读写接口由其生产者合同定义。本 Skill 消费这些接口，不另定一份格式。
- Implement 的有计划／直接需求实施、TDD 和共享编码清单属于用户已确认的实施职责。与其他 Skill 的职责边界按 Contract Relations 执行。
- 公共前言与生成器保持封版；仅按各自合同引用现有能力。现有接口缺少所需能力时报告具体缺口，不新增占位、生成器、命令、状态文件、指纹或兼容解析器。
- 权限分别确认：实施、修改 Plan、创建分支、本地提交、推送和发布各需对应授权。遵守项目和用户已明确给出的约束。

## Contract Relations

| Source | Input or rule | Implement responsibility |
|---|---|---|
| [Formal Plan](plan-doc.md#formal-plan) | 准确正式 Plan、完整严格快照及固定节点 | 使用本次选定 Plan 的完整快照；实施期间只读，上游修改后重新严格读取 |
| [Plan Review](plan-review-doc.md) | 同一 Plan 已确认的需求、范围、需求失败模式和任务 | 消费正式正文，不要求它必须先运行，不另读方向提案代替 Plan |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | `choose`、选择优先级、候选命名、相关性与错误出口 | 保留准确 `PLAN_FILE` 与 `PLAN_SNAPSHOT`，按选择结果进入有计划或无计划路径 |
| [Plan Eng Review](plan-eng-review-doc.md) | 工程结论、工程失败模式、任务和测试要求 | 判断实施条件并落实已确认的工程约束，不把 QA 清单当成 CASE |
| [Plan Case Review](plan-case-review-doc.md) | 独立 CASE、Plan 归属和批准图关联 | 存在时完整读取和校验，转成实际测试；缺失与损坏分别处理 |
| [Autoplan](autoplan-doc.md) / [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 已发布 Plan 的任务节点及已交付的阶段任务来源 | 核对所需最终正式交付后消费；中途已存 CASE 不表示 Autoplan 已完成，不重新运行编排、发布阶段任务或猜测本轮阶段适用性 |
| [Plan Design Review](plan-design-review-doc.md#pdr-15) | 正式 Plan 每屏最终采用的一行 | 保留原键，按 `screen` 读取解析后对应的 PNG，结合 `direction` 与 `notes` 实施，不改用目录当前批准 |
| [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | 已发布根设计系统、Plan 设计文字、获准写回的图片引用或用户选定的独立 PNG | 从各自正式目标消费；不把临时提案、Board 选择或 Taste 当成已经写回 Plan |
| [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | `consumer`、根系统与 Plan 设计节点 | 严格读取并应用，不创建或覆盖根 `DESIGN.md` |
| [Design HTML](design-html-doc.md) / [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 用户明确选定的成品、实际源码与严格元数据 | 用现有 reader 读取；仅把选定内容接入获准修改的项目 |
| [Design Review](design-review-doc.md) | 已有业务代码修改及实际交付限制 | 从代码与测试核对已有进度，不把设计报告、分数或截图当作代码评审通过 |
| [TDD Contract](tdd-doc.md) | 测试命令与设施、红绿重构、纯重构、例外及测试质量 | 首个实施改动前完整读取运行时规则，含获批配置例外、非 TDD 和复用红测；本 Skill 保留需求覆盖、CASE 循环选择、失败归属和实施权限 |
| [Coding Standards](checklists-doc.md) | 写代码与 Review 共用的八类清单及选择规则 | 编码前读取，结束前逐项核查，不引入 Review 专属检查轮次 |

工程的 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) 供 QA／QA-only 使用，Implement 不要求这份清单，也不把它当作 CASE。合同关联只说明消费关系，不授权自动运行这些 Skill。

## Inputs and Outputs

| Artifact | Location or identity | Read | Write |
|---|---|---|---|
| 正式 Plan | [Formal Plan](plan-doc.md#formal-plan) 定义的项目引用与可读编号 | `select-default` 或 `read-published` 返回的完整 `PLAN_SNAPSHOT`，沿用 `parax-plan://<slug>/<plan_key>` 正式引用 | 不写，不勾选任务，不追加报告 |
| 工程证据 | `parax.db:parax_reviews` 中当前项目绑定本 Plan 的工程记录 | `parax-review-log.ts read` 的严格数组与同次 `---HEAD---` 后的 HEAD；选 `type=plan-eng-review` | 不写工程通过记录，不生成 Dashboard 或改写 Plan 末尾报告 |
| 工程失败模式 | Plan 的 `## Eng Review Failure Modes` | `PLAN_SNAPSHOT.engFailureModes` | 不写；不拿需求评审的失败模式冒充工程输出 |
| 实施任务 | Plan 的 `## Implementation Tasks` | `PLAN_SNAPSHOT.implementationTasks`，结合完整需求理解 | 不替换 Plan 节点，不改写阶段任务批次 |
| 阶段任务来源 | `parax.db:parax_phase_tasks`，使用上游交付的 `run_id` | 需要核对时用 `parax-phase-tasks.ts read <run_id>`，核对返回的 `path`（`run_id`）、`metadata.phase`、`metadata.plan`（`plan_key`）及完整 `tasks` | 不重新发布或聚合，不从历史记录猜本轮批准 |
| CASE | `parax-case://<slug>/<plan_key>`；按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 核对选定 Plan 的引用 | 按 `project_id` 和 `plan_id` 从 `parax.db:parax_cases` 取得完整正文，执行已有校验 | 不改 CASE，不创建替代记录 |
| 根设计系统 | 项目根 `DESIGN.md` | `parax-design.ts system check` 的完整结果 | 不写 |
| Plan 设计与批准图 | 同一正式快照的 `proposedDesign`、`approvedDesignDirection` 与 `approvedMockups` | 取适用设计文字、每屏最终采用行、原始视觉目标键及按行解析的本地 PNG | 不写批准、Taste 或图片引用 |
| 独立设计图 | 用户明确选定的 [Shotgun 交付图](design-shotgun-doc.md#shotgun-publication) | 读取准确 PNG，采用随图交付的适用约束 | 不写回 Plan 或更改批准 |
| HTML／组件成品 | 用户指定或明确选中的准确设计目录 | `parax-design.ts finalized read "<exact-design-dir>"` 的完整源码与元数据 | 不覆盖原成品及其元数据；业务源码修改限于本次授权 |
| 业务交付物 | 目标项目内与本次需求有关的源码、测试及必要配置或文档 | 先读完整相关实现和调用关系 | 按需求做最小完整修改 |
| 实施证据 | 实际代码差异、验证命令、退出状态、关键输出及会话覆盖清单 | 续做时沿用仍适用的结果 | 用实际修改和验证结果核对进度 |
| 公共经验记录 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 与 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) 管理的原项目存储 | 通过 search 取得并核实；只读到不算已应用 | 仅按既有门槛 log；用原命令的实际结果说明是否保存 |
| 公共决定记录 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) 与 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) 的决定存储 | 按公共恢复条件读取；涉及过去决定时 search | 按公共规则在长期决定形成或被取代时记录，沿用提问已写成的同一记录和 id，不增收尾步骤 |
| 测试失败待办 | 项目根 `TODOS.md`，格式归 [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 不新增入口预读；只执行 failure 模式原有步骤 | 确认是既有失败且用户选择 Add 后写；Skip 不写，不代替 Ship 完成条目 |
| 公共设置与恢复信息 | [Preamble](scripts/resolvers/gen-preamble.md) 管理的原配置与项目存储 | 按当前会话和公共恢复规则读取 | 只执行公共规则已授权的设置动作；不由 Implement 自动写检查点或另建恢复文件 |

CASE 归属、报告链接和批准图关联见 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication)。

公共记录不改变 Plan、CASE 和设计原件的只读边界。其路径、格式、确认条件和失败处理由对应公共合同拥有，不复制一套 writer，不把一次实施授权扩展成任意记录或配置写入授权。

## Execution Flow

图中公共步骤完整执行所链接合同的分支；这里只规定调用时机、输入与后续去向，不复制或改变公共工具内部规则。遇到等待或停止结果，暂停依赖该结果的步骤。已有明确决定直接使用，不重复提问。规划缺口或来源实质变化可以在任一步发生，立即进入 Planning Gaps 的停止与重新取证分支，不等到验证结束才处理。同轮续做和各出口的暂存恢复均按 [Host Permissions and Continuation](#host-permissions-and-continuation) 处理。

```text
新调用从入口开始；同轮续做从原首个未完步骤继续，不重放成功动作
  → 执行二级公共前言，加载本 Skill 使用的公共规则
      ├─ 公共规则要求等待／停止 → 保留实际结果，按对应规则处理
      └─ 可以继续 → 读取历史经验
          ├─ 本项目经验读取失败 → 报原错，丢弃失败输出，保留已有有效结果，继续独立工作
          ├─ 无相关有效经验 → 继续，不声称已应用
          └─ 经验相关且核实有效 → 应用于后续工作
  → 入口检查工作区，列全未跟踪文件，遵守已有项目规则和用户授权
      ├─ 干净 → 继续
      └─ 有未提交改动 → 展示文件，按已有决定或提问处理
          ├─ 选择提交 → 获准且提交成功、工作区干净后继续
          ├─ 选择暂存 → 获准且暂存成功、工作区干净后继续；暂存内容不计当前进度，结束前恢复
          ├─ 选择退出 → 保留原内容，结束本次
          ├─ 项目规则禁止所选动作／执行失败／仍有改动 → 停止，不换选项或绕过 hooks
          └─ 无明确决定 → 等待
  → 已准项目操作若被当前宿主暂限 → 保留原输入、目标及决定，标待执行；先做允许的独立工作，正常退出，实际可写后续原步骤
  → 选择本次需求来源，此时尚未创建或切换分支
      ├─ 已明确独立按直接需求／非 Plan 来源实施 → 按指定范围继续，不发现历史 Plan；只补缺少的必要信息
      ├─ 已采用主要 Plan 后补材料 → 保留 Plan 约束；明确改变主要来源才重新核对受影响范围
      ├─ Plan 查询或读取失败 → 消费公共选择结果，只停依赖步骤或继续既有独立输入
      ├─ 默认目标不符／要求换计划 → 分别消费公共无计划出口或候选选择结果
      ├─ 有准确 Plan → 保留准确引用和完整快照，分支变化不重新选择
      └─ 没选 Plan → 按已有决定或提问选择
          ├─ 先 Plan → 结束本次，交回用户
          ├─ 明确直接实施 → 保留直接需求，不造 Plan 或 CASE
          └─ 尚未取得明确决定 → 等待
  → 分支预检，遵守已有项目规则和用户授权
      ├─ 设置损坏、默认分支不明、detached HEAD → 停止生产写入
      ├─ 非保护分支 → 保留当前分支
      └─ 保护分支 → 按 ask／smart 及已有明确决定处理
          ├─ validate 参数或配置错误 → 报告 stderr 原错并停止
          ├─ 名称无效、冲突未确认、远端未知 → 不创建或复用
          ├─ 同意创建准确可用名称 → 创建一次
          ├─ 确认复用已有同名分支 → 复用，不重置已有工作
          ├─ 选择留在当前分支且不提交 → 后续实施不提交、不推送
          └─ 选择停止 → 不再操作分支或实施；按出口规则处理本次暂存
  → 按最终分支取得平台与比较基线，不重选 Plan
  → 核对本次需求输入
      ├─ 无 Plan 且已明确直接实施 → 跳过 Plan 专属工程和 CASE 输入
      └─ 有准确 Plan → 阅读完整需求，核对工程证据
          ├─ 明确由 Autoplan 交接但所需最终结果未交付 → 按准确 Plan 全文读取并校验已存 CASE，说明实际部分成果，停止相关实施
          ├─ Ledger 不可读或损坏 → 报原错，只停依赖工程证据的工作
          ├─ 最新适用工程记录 issues_open → 停止生产写入，交回工程评审
          ├─ 没有适用记录 → 说明缺失，按已有决定或提问处理
          └─ clean → 核对提交距离与实际内容
              ├─ 证据适用 → 继续
              └─ 可能过期／内容有缺口 → 说明影响，按已有决定或提问处理
          缺失或可能过期时的决定：
              ├─ 先工程评审 → 停止本轮生产写入，交回对应流程
              ├─ 明确仅本轮继续 → 保留限制，不写假的通过记录
              └─ 尚未取得明确决定 → 按公共提问规则等待或 BLOCKED
          → 核对同一 Plan 的 CASE
              ├─ 记录存在 → 完整读取；已有链接必须一致；校验结构与批准图关联
              │   ├─ 有效且语义一致 → 作为补充行为约定，不缩减 Plan 范围；记录已存时仍须另行核实主审或 Autoplan 交接是否完成
              │   └─ 校验失败／语义冲突／接口缺少所需证据 → 停止相关实施，回所属生产者
              ├─ 有引用却无记录／引用错指／记录不可读 → 报实际错误，停止相关实施
              └─ 记录和引用都无、工程等实施条件满足 → 已选先做 Case 则交回 Case；其余在已有实施授权内按完整 Plan 走经典 TDD，不追问
          → 需要核对阶段任务时沿用上游交付的 `run_id` 及仍有效的严格读回结果；没有补充来源略过，读错只停依赖该项的核对，按本轮范围处理 P1/P2，P3 留作后续
  → 消费本次适用的设计材料
      ├─ 不适用／可选来源正常缺席 → 按需求继续
      ├─ 根系统损坏、选定成品不可读或来源冲突 → 停止相应消费，先解决问题
      ├─ 使用 Plan 批准图的 screen → 保留 CASE 视觉目标原键，按 Plan 的 slug 和原行顺序一次解析 PNG，读取各屏最终采用行对应的文件，用 direction 和 notes 指导实施；缺图报实际限制，保留适用文字
      ├─ 明确选定 Shotgun 独立图 → 读取准确 PNG，按画面及随图交付的方向、反馈和适用约束实施；读图失败只停依赖该图的工作
      └─ 选定 HTML／组件 → 读取准确目录的完整源码和元数据，本步不安装依赖或接入业务代码
  → 核对代码结构；按 TDD Contract 的测试命令与设施规则取得项目证据，再核对已有进度：逐项核对完整 Plan／明确需求中的本轮范围，有 CASE 再核对适用场景
      ├─ 证据不足 → 按未覆盖处理；用户明确决定的处理如实说明，不伪称已验证
      ├─ diff 比较基准未知 → 说明未知，用磁盘代码和测试核对，不从头重做
      ├─ 全部已覆盖 → 不重复编码，核对或执行所需验证后进入收尾
      ├─ 部分已覆盖（含 CASE 已通过但 Plan 还有工作）→ 展示剩余内容，沿用已有决定，尚未确认才问，只补本轮剩余部分
      └─ 尚未覆盖 → 正常开始实施
  → 首个实施改动前读取适用清单并读全 skills/tdd/SKILL.md，含获批配置例外、非 TDD 和复用红测，按 TDD Contract 执行共用规则
      ├─ 选定成品确需接入 → 无依赖或固定版本可用就不安装；须改包和锁文件时，说明改动，获准且可写才用原 installer；失败只停依赖它的接入
      ├─ 清单范围不明 → 按已有规则读全八类；不套 Review 的跳过或并行规则
      ├─ 需要选择库／API／版本 → 执行已有反证规则，不新增外审步骤
      │   ├─ 技术疑点用已有证据解决就继续；仍需用户取舍才展示证据并取得决定
      │   └─ 无需核对技术时效的纯文档／已拒绝搜索／搜索不可用等 → 按公共规则留下真实说明
      ├─ 已有测试设施 → 沿用；命令不明先确认，不另搭一套
      ├─ 测试设施情况不明 → 继续核实或询问，不判作无设施
      ├─ 确认没有测试设施／申请 TDD 例外 → 按 TDD Contract 的对应分支取得明确决定；无授权不继续相关动作
      ├─ 纯重构 → 按 TDD Contract 的纯重构分支验证
      ├─ 有 CASE 且需要新增或改变行为 → 按场景层级处理
      │   ├─ 用户行为场景 → 先实际运行场景验收测试
      │   │   ├─ 有效 RED → 内部 TDD → 重跑场景验收，验收 GREEN 才完成该场景
      │   │   └─ 首次直接通过／执行故障等 → 按 TDD 分流，保留已有进度与真实证据，不冒称完整双循环
      │   └─ 函数／契约场景 → 单循环
      └─ 未写成 CASE 的已确认工作（含无 CASE）→ 行为使用经典 TDD；配置、文件边界和提交要求按需求检查
  → 每个实施单元执行所需验证，按失败归属处理
      ├─ 付费／外部等受限验证未获授权 → 只停该项验证，继续独立工作，未运行不计通过
      ├─ 本次失败、原因不明或基准未知 → 不放行；处理后重新验证
      ├─ 确认的既有失败 → 按公共规则取得并执行决定
      │   ├─ 现在修复 → 最小修复、重新验证；提交仍受本轮权限约束
      │   ├─ Add → 按 failure 待办流程处理，取得本轮开放 P0 的证据才算已登记；受限只留待写，测试仍失败
      │   └─ Skip → 不写待办，保留真实失败与用户决定
      ├─ 代码偏离仍正确的需求 → 按原需求修正代码和测试，不为迁就代码改方案
      ├─ 规划缺口／来源实质改变 → 停止相关实施，说明证据、影响和原停点
      │   ├─ 公共接口缺口 → 报告并停止依赖它的实施，不借调用上游修公共工具
      │   ├─ 尚需上游处理 → 按问题选择 Plan／需求评审、工程、Case 或设计流程
      │   │   ├─ 选择现在运行 → 读取所选已有 Skill，按它的合同执行并返回
      │   │   │   ├─ 不可读取／取消／业务失败／所需结果未交付／缺口未解决 → 保留现有工作，停止相关实施
      │   │   │   └─ 所需正式结果可用 → 返回输入核对
      │   │   └─ 选择稍后处理／没有明确决定 → 保留现有工作，停止相关实施或按公共规则等待
      │   └─ 上游已交付／直接需求已明确变更 → 返回输入核对，不重复调用
      │   返回输入核对：
      │   ├─ 评审原地修订 → 严格重读原准确 Plan
      │   ├─ /parax:plan 发布用户确认的新 Plan → 按返回的准确引用严格读取新记录，不重扫或继续读旧记录
      │   ├─ 更换主要来源 → 核对新来源、完整范围及受影响材料；仅同一 CASE 获准修正 → 重读该记录全文并校验，保留有效 Plan 快照
      │   ├─ 无 Plan 且未交付新 Plan → 重新核对直接需求和用户选定材料，不补造 Plan、工程记录或 CASE
      │   └─ 按实际变化核对所需评审、全部输入和已有进度 → 缺口解决且输入适用才继续；保留仍适用的代码、快照和证据，来源改变的部分按新内容核对
      └─ 本单元验证完成 → 按已有权限处理本地提交
          ├─ 获准提交且成功 → 继续下一个单元或收尾
          ├─ 未获提交授权／明确禁止 → 保留差异和证据，不擅自提交
          └─ 提交失败 → 停止，不绕过 hooks 或改写历史
  → 收尾自查：逐项列证据、修正适用问题、重跑受影响验证
      ├─ 终检确有代码改动，重测完成且原提交授权覆盖 → 仅将收尾改动交回上述本地提交分支，按处理结果转入暂存收尾
      └─ 尚有本次未完成内容／必要验证未运行 → 如实报告停止位置，不宣称完成
  → 各出口均处理本次暂存
          ├─ 没有本次暂存 → 不执行恢复
          ├─ 恢复受宿主暂限 → 保留原暂存和决定、标待恢复，不挡退出；实际可写再恢复
          ├─ 恢复成功 → 说明恢复的原有改动，不计作本轮已验证内容
          └─ 恢复冲突或失败 → 保留当前内容和暂存，报告并停止，不自动覆盖、删除或重置
  → 按公共门槛处理本轮经验
      ├─ 无值得记录的内容 → 不写，总结中说明
      ├─ 写入失败 → 报实际错误，只跳过该条记录，继续交接
      └─ 如实区分已保存、未保存和无需记录 → 汇报完整覆盖、真实限制、提交与暂存恢复情况
  → 给出 Review 的交接信息，不自动运行 Review、QA 或 Ship
```

## Entry and Repository Safety

### Common Entry

入口使用二级 [Preamble](scripts/resolvers/gen-preamble.md)，完整继承其中的初始化、会话分流、证据、提问、恢复和完成规则。只有公共规则允许继续时才进入依赖它的业务步骤；不另写一套工具失败或文字提问退路。涉及过去决定时按已有恢复规则搜索，不因此新增 `PRIOR_DECISIONS` 或独立决定收尾调用。

入口引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md#flow)。读取本项目经验时出错，报告原错，丢弃这次失败的输出，保留此前取得的有效结果，继续独立工作；没有相关记录正常略过。只将已核实且实际影响实施的经验报为已应用。随后依次处理工作区、确定需求来源、处理分支；分支确定后才按 [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) 取得平台和比较基线。

### Working Tree

新调用在入口使用 `git status --porcelain -uall` 检查实际工作区，逐一列出未被忽略的未跟踪文件，在选择需求、创建或切换分支及业务写入前处理。提交或暂存后用同一命令确认工作区干净。没有未提交改动则继续；有改动时展示相关文件，按已有明确决定或公共提问规则选择 commit／stash／abort，推荐在获准时先提交保存。只执行用户明确选择且已有项目规则允许的动作，不因调用 Implement 默认这些改动属于自己或可以清理。

- 选择提交：提交已展示并获准处理的当前改动，成功且工作区干净后继续；不把这次保存当作改动已验证，也不据此取得后续提交权限。
- 选择暂存：暂存已展示并获准处理的当前改动，成功且工作区干净后继续；暂存内容不参与本轮代码和覆盖核对。本次正常结束或提前结束并交回用户前，按当前宿主写权限恢复本次暂存。
- 选择退出：保留原内容，结束本次，由用户自行处理。
- 所选动作被项目或用户禁止、执行失败或处理后仍有未提交改动：报告实际原因并停止，不自动改用另一选项或绕过 hooks。尚未取得明确决定时按公共规则等待或 BLOCKED。

只恢复本次暂存，不处理其他暂存。恢复冲突或失败时保留当前内容和未恢复的暂存，报告准确情况，不自动覆盖、删除或重置。恢复的原有改动不计作本轮已验证内容，最终交接须说明这一点。宿主暂时禁止恢复时按下节留待恢复。

即使工作区干净，也要核对已提交的分支差异和现有测试。只读检查可以说明现有进度，仍须遵守未提交改动的处理或权限决定。

### Host Permissions and Continuation

实际宿主处于 Plan Mode 时，遵守 [Plan Mode](scripts/resolvers/preamble/gen-plan-mode.md#flow) 和 [Completion Status](scripts/resolvers/preamble/gen-completion-status.md#flow)。已授权但暂时禁止的项目操作，包括工作树处置、分支、源码、测试、包及锁文件、根 `TODOS.md`、提交和恢复本轮暂存，保留准确目标、原输入及决定，注明待执行。继续允许的读取、取证和其他独立工作，待写不挡正常退出；已知业务 STOP 仍停在原处。实际退出且可写后，在原步骤依既有授权执行。没有对应授权的动作仍不执行。本入口不执行规划评审专用的退出检查。

同轮续做沿用原准确需求、分支、工作树处置、适用快照与已读材料、当前单元、已运行测试、提交和暂存结果，从首个未完成步骤继续。已识别的本轮修改留在工作树；不按新调用重新要求提交或暂存，不重问已答问题或重放成功动作。只缺读回时只补原 reader；动作结果未明且需判明时用原接口或实际工作树核实。需求、源码或输入确有变化时只复核受影响的内容和验证。

### Mode

分支预检前先确定主要需求。用户已明确独立按直接需求或准确非 Plan 来源实施，就使用现有独立入口，不扫描历史 Plan，只补问缺少的必需信息。已有主要 Plan 时，补充图片或成品仍保留该 Plan 的约束。需要选择 Plan 时才按 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md#flow) 的 `choose` 取得准确引用和完整快照；显式或已交接的准确引用不做默认发现。

选中准确 Plan 后保留 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`，后续分支变化不重新扫描或替换它们。无 Plan 时，用户可以先运行 `/parax:plan`，也可以明确选择按直接需求实施。选择先 Plan 时结束本次，不自动运行完整规划链。路径由用户选择。

Plan 查询、读取失败和相关性结果按 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 处理。有计划路径消费成功快照；公共结果允许独立继续时，使用本次明确的直接需求和既有独立分支。用户明确改变主要来源或上游正式内容改变后的重读按 Planning Gaps 执行，不沿用旧快照。

### Branch

选定 Plan 或明确直接实施后、首次业务代码写入前使用现有 `parax-branch-guard.ts status`。只消费退出 0 或退出 3 所对应的闭集状态 JSON。项目分支设置保存在 [当前状态根](config-doc.md#commands-and-storage)下的 `parax.db`（优先使用非空绝对路径 `PARAX_STATE_ROOT`），统一通过 `parax-branch-guard.ts` 读取和更新。禁止直接查询或修改数据库，也不用 shell 文本工具截取部分设置。项目与用户已经明确的限制优先，不重复询问已经决定的事；只有需要新的许可时才按现有分支策略提问。

- 默认分支尚未确定或状态数据不可读时，先说明错误，不把当前分支假定为不受保护。
- detached HEAD 需要用户明确处理，不自动创建临时分支。
- 非保护分支继续使用原名称，不因名称不标准而重命名。
- 保护分支按现有 `naming.mode` 执行：`ask` 由用户给完整名称；`smart` 使用已有 suggest 命令，再让用户确认准确结果。
- 用户名称必须经现有 validate 命令核对。退出 2 且 stdout JSON 含 `valid: false` 时提示名称无效，不创建。参数或配置错误同样退出 2，按 stderr 原错报告并停止。退出 3 或远端状态未知时不创建、不复用；已有同名分支只有明确获准才复用。
- 创建分支只发生在这次预检中。后续实施不再擅自创建、切换或重命名分支。
- 选择留在当前分支且不提交时，后续实施禁止 commit、push 和创建 PR/MR；实施完成后该限制仍然有效。

分支处理完成后，刷新实际当前分支与权限，再取得比较基线；这些结果供后续代码差异、工程证据适用性和提交使用，不覆盖已选 `PLAN_FILE`。

## Consume the Inputs

### Plan and Engineering

完整阅读当前 Plan 的需求、范围、非目标、约束、验收要求、风险和全部适用评审结果。字段和可选节点的结构有效性由共享 reader 决定，Implement 不另设标题存在检查，不从 REPORT 表格反推完整需求。

工程失败模式使用 `engFailureModes`；需求评审失败模式和其他节点仍按各自实际含义阅读。实施任务使用 `implementationTasks`，任务列表之外的已确认需求同样纳入实施范围。按 [Tasks Section](scripts/resolvers/gen-tasks-section.md#purpose) 将适用任务带入本轮范围，P3 后续项留待以后，不因其未做判本轮未完。需要核对来源且上游已交付 `run_id` 时，复用仍适用的严格读回结果；尚未取得则用 `parax-phase-tasks.ts read <run_id>` 读取该批记录；从完整任务中取 `files` 确定影响面、`verify` 指导实际验证。未交付可选来源时略过，读取失败保留诊断，只停依赖该来源的核对，不在 Implement 中重做 Autoplan 的阶段选取和聚合。明确从 Autoplan 接续实施时，核对它实际交付的正式 Plan 和本次所需最终结果；Case 阶段已保存记录但编排仍未交付时，按准确 Plan 读取并校验已存 CASE，报告部分成果，停止相关实施，不从工作稿或历史结果补成完成。用户独立运行 Implement 仍按本 Skill 原有输入规则处理，不新增 Case clean 记录或必跑 Autoplan 的条件。

通过 `parax-review-log.ts read` 取得严格记录及当前 HEAD。Ledger 错误报告原错，只停依赖工程证据的实施；合法空历史按证据缺失处理。选择最近七天内、`plan` 与准确 Plan basename 一致的各类最新记录；存储分支不同不使 Plan 绑定失效，没有 Plan 绑定的记录不算该需求的评审证据。

工程状态按工程合同使用 `clean | issues_open`：

- `clean`：继续核对提交变化和实际评审内容。
- `issues_open`：未解决决定或 critical gap 尚在，先返回工程评审，不开始生产代码。
- 没有适用记录：说明缺少工程证据以及任务、失败模式可能存在的缺口；提议先工程评审或仅本轮明确继续。复用本会话已有明确决定，不写一条假的工程通过或持久风险接受记录。

使用既有 `git rev-list --count <record-commit>..HEAD` 辅助识别过期：大于零时提醒可能过期，零仅表示没有这项提交距离信号；命令失败时报告原错。存在提交变化、可确认的需求变化或工程内容缺口时，展示具体影响，按已有决定或公共提问规则选择重评或仅本轮继续；选择重评则停止本轮生产写入，尚未取得明确决定则等待或按会话规则 BLOCKED。判断 Plan 的修改人和修改时间须有实际记录。允许当前明确继续的分支必须在最终报告保留真实限制。

需求、设计、Case、工程按推荐顺序开展，不另设时间戳准入条件。前序发生实质变化时，依据实际内容及工程交接约定提示旧工程结论可能过期，不仅因为另一个评审的时间较新就判定工程失效。Implement 自己的未解决工程结论处理保持上述规则。

### CASE

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 从 `parax.db:parax_cases` 读取当前项目通过 `plan_id` 关联正式 Plan 的独立 CASE，不使用内嵌 CASE，不搜索最新 CASE，不新增 Plan 快照字段或引用占位节。记录与报告引用分别核对：

- 记录与引用都不存在才是正常缺席。
- 记录存在就完整读取并校验，即使报告尚未收尾；交接状态按实际交付核对。
- 已有链接必须指向当前 Plan 的 `parax-case://<slug>/<plan_key>`。有引用却无记录、错指其他 Plan、记录不可读或结构错误都停止相关实施，不得改走“没有 CASE”的分支。

校验调用现有 `parax-case-validate.ts <plan-or-case-body.md>`，正式 Plan 引用对应的 CASE 记录读取和批准图关联遵守 [Case Preparation](plan-case-review-doc.md#case-preparation-and-independent-review)。实施时传入 `parax-plan://<slug>/<plan_key>`，一次校验独立 CASE 的结构及其与 `approvedMockups` 的关联。单独传入 CASE 正文时，`VALID_CASE` 只覆盖正文结构和视觉标记格式。不自行过滤路径或另写解析器。接口缺少所属合同要求的证据时，报告具体缺口并停止依赖该证据的实施，不宣称通过。

完整 CASE 与完整 Plan 一起指导实施。结构校验后，还须核对场景语义、测试内容和执行记录。图像关联或行为约定与 Plan 冲突时报告准确冲突，交回 Case 或相应规划生产者处理，不选择一份覆盖另一份。

CASE 记录与引用都无时，已有明确的先做 `/parax:plan-case-review` 决定就交回该入口；否则在工程等实施条件已满足且已有实施授权时，按完整 Plan 走经典 TDD，包括首次独立调用且从未选择 Case 或 TDD 的情况。不为缺席再次提问。无 Plan 路径按明确直接需求走经典 TDD，不造 Plan 或 CASE。

### Design

设计材料只约束本次实际适用的工作，不成为所有实施的前置条件。

引用现有 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 `consumer` 模式：根 `DESIGN.md` 使用严格 `system check`；Plan 设计节点使用同一快照。正常缺失可以继续，坏文件不可当作缺失。Implement 不把 Plan 提案自动写成根系统，也不更新根系统、设计批准或 Taste；需要这些业务时交回对应设计流程，不增加写入模式。

采用 Plan 批准图时，保留 `approvedMockups[].path` 原值作为 CASE 视觉目标键。用当前状态根、正式 Plan 的 `slug` 和按原行顺序排列的全部键调用一次 `lib/services/plan.ts` 的 `mockupPaths(...)`。按每个适用 `screen` 最终采用行的下标读取对应的本地 PNG，以画面、`direction` 和 `notes` 指导该屏实施。同屏多组仅用正式行，不另选 Board 或目录最新图。图片缺失或不可读时报告 `MISSING_MOCKUP <path>` 及实际原因，继续使用适用文字，不宣称看过图片；已取消的范围不因旧图保留而恢复。来源冲突只停相应消费，沿已知选择处理，仍需取舍才问。

用户明确选用 [Design Shotgun 交付的独立 PNG](design-shotgun-doc.md#shotgun-publication) 时，直接读取该路径的图片，结合画面、随图交付的方向、确认反馈和仍适用的约束实施。不查找候选、不重新批准，也不要求先写回 Plan。读取失败时报告准确路径与原错，只停依赖该图的工作。

HTML／组件成品仅在用户指定或明确选择准确来源后使用，不自动挑最新成品。使用现有 `finalized read "<exact-design-dir>"` 读取完整源码和元数据，按其中实际记录的 Plan、图片和框架来源核对本次用途；没有来源记录不伪造归属。批准图以正式记录为准，运行页面以实际观察为准。

本步只核对成品来源，包依赖和业务源码写入留到 [Build and Verify](#build-and-verify)。

## Establish Progress

先查当前仓库源码，核对相关实现、调用者和依赖；关键结论用准确源码核实。在这一步按 [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure) 核对项目测试说明、配置、真实测试和实际命令，将取得的证据用于本次进度核对及后续测试。已有设施沿用；情况不明继续核实或询问，确认缺失才进入对应分支。

按实际代码差异和磁盘上的测试核对进度，不采信 Plan 勾选、模型记忆或单独进度文件。

- 在当前 shell 将 `BASE_BRANCH` 设为最终分支对应的基线名。先取 `"refs/remotes/origin/$BASE_BRANCH"` 与 HEAD 的 merge-base，失败再取 `"refs/heads/$BASE_BRANCH"` 与 HEAD 的 merge-base。取得基准时，阅读从该基准到当前工作内容的差异；HEAD 等于基准仅表示没有领先提交，不表示磁盘没有实现。
- 远端和本地基准都尚未确定时，明确 diff 未知，阅读实际代码和测试核对覆盖；保留已有实现，不按空差异从头覆盖。
- 有计划时逐项核对完整 Plan，包括没有写成 CASE 的配置、文件边界和提交要求；有 CASE 时再逐场景核对，Plan 范围仍以完整需求为准。无 Plan 时逐项核对用户已明确的需求。每项展示 `Scenario / Unit | Test file:line | Evidence | Coverage | Confidence`；不适用测试断言的工作给出实际检查依据，不编造测试位置。
- 判断覆盖时，核对实现和断言是否直接验证该项需求，给出具体证据。证据不足的项按未覆盖处理，除非用户明确确认相应处理。
- 完整 Plan 或明确直接需求中本轮应做的工作及适用 CASE 均已覆盖：不重复编码，核对实际验证结果后再报告完成并交 Review；只有覆盖判断而没有执行证据时，说明仍待验证，继续相应验证流程。部分已覆盖：展示已完成和未完成部分，复用本轮已有确认，没有决定才询问，随后仅补未完成部分；即使用例都已完成，Plan 中尚未完成的其他本轮要求也列入剩余工作。尚未覆盖：正常开始实施。

## Build and Verify

编码前读取共享 checklists 的实际选择规则，并据任务涉及文件、Plan 范围和非目标选择清单；无 Plan 时使用用户需求对应的修改范围。尚未确定时按已有规则读全八类并说明原因。Implement 不读取 Review 专属的 gap-sweep，也不增加独立评审编排。

实际需要选择库、API 或版本时，在依赖该选择之前引用 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的 implement 分支。沿用仍适用的查询和搜索决定，不另问搜索许可；无需核对技术时效的纯文档、已拒绝搜索、无匹配及工具出错按原规则处理。技术疑点用已有证据解决后继续，确需用户取舍才展示证据并取得决定。这个调用不引入外部评审或新搜索机制。

首个实施改动前完整读取 `${PARAX_ROOT}/skills/tdd/SKILL.md`，写测试、纯重构、获批配置例外、非 TDD 和复用红测都遵守这个时点。测试命令与设施、RED／GREEN／REFACTOR、纯重构、例外、测试质量及 mock 规则引用 [TDD Contract](tdd-doc.md)；沿用前面已取得的项目证据，不重复猜测命令或搭建设施。本 Skill 按实际输入安排实施：

- 有 CASE 且需要新增或改变行为：用户行为场景使用验收外循环和内部 TDD。先将该场景转为验收测试并实际运行，确认有效 RED 后才执行内部 TDD 实现所需单元；最后重跑该场景的验收测试，验收 GREEN 后才将该场景视为实施完成，未通过仍按本节失败规则处理。验收首次直接通过时按 TDD 合同回到已有进度核对，不补造验收 RED；本轮先完成内部实现再后补验收测试，不算完成此双循环。纯函数、解析器等契约场景使用单循环。场景层级依语义判断，不给 CASE 增加字段或强制 Gherkin 运行器。
- Plan 要求但未写成 CASE 的工作仍须实施；无 CASE 时同样按完整已确认需求执行。新增或改变行为的逻辑单元按 [Test First Cycle](tdd-doc.md#test-first-cycle) 使用经典 TDD；配置、文件边界和提交要求按已确认需求执行和检查，不为了凑场景改写 CASE。设施缺失和例外按 TDD 合同取得对应决定，实施许可不代替这些许可。

选定成品只接入进度核对后尚需完成的获准部分。在本单元首次实际需要时，无包依赖或所属包和对应锁条目都固定 `@chenglou/pretext@0.0.8` 且组件可导入就不安装；需安装或调版本时说明所属包与锁文件改动，已有授权就沿用，否则取得批准，可写后用 `parax-pretext-install.ts install "<existing-target-file-or-owning-package-dir>"`，核对实际结果及 lockfile，失败只停依赖它的接入。独立 HTML 不装包，不改设计原件或 ParaX runtime。写测试、使用 mock 或测试辅助代码时按 [Test Quality and Doubles](tdd-doc.md#test-quality-and-doubles) 读取适用的测试写法说明。

本次新增或改变的代码覆盖已确认的正常、边界和失败行为。保护用户已有工作；TDD 对本轮试写代码的处理不授权删除他人或既有业务代码。实施中不降低断言、删掉失败测试或绕过验证来制造通过。

TDD 的 RED 与执行错误区分引用 [Test First Cycle](tdd-doc.md#test-first-cycle)；预期 RED 不作为已完成单元的最终失败。每个实施单元仍运行需求的验证命令及受影响测试。失败归属直接引用 [Test Failure Triage](scripts/resolvers/gen-test-failure-triage.md)：本次失败须处理，原因不明不归为既有，真正既有且用户明确延期的失败如实保留；不把有失败的测试输出称为全绿。付费、外部操作及其他受限测试先取得对应授权，未运行不记为通过，不自动重试碰运气。

本地提交只在已有明确权限内执行。允许提交时按完整逻辑单元组织可验证提交，先处理本次失败再提交；提交失败停在实际错误，不绕过 hooks 或改写历史。禁止提交的分支保留业务差异和验证证据，不通过提交来绕过该限制。本 Skill 不推送。

## Planning Gaps

先区分代码偏差和规划问题：需求与方案仍然正确，只是代码不符合时，在实施范围内修正代码和测试，不通过改 Plan 迁就错误实现；实施遇到需求、方案或上游约定的问题时，停止受影响的生产修改，报告证据、影响和原停点，不把未决定的业务塞进代码。上游已经交付修改结果或用户已明确调整直接需求时，直接进入下述输入核对，不重复调用。

| Problem | Owning workflow | Implement action |
|---|---|---|
| 直接需求已不足以约束工作 | `/parax:plan` | 说明需要明确的需求，提议运行 Plan；沿用已知资料与决定，不自行扩展 |
| Plan 需求、方向或范围错误 | `/parax:plan-review` 或 `/parax:plan`，以及受影响评审 | 需求评审沿既有需求重梳规则修订同一 Plan；用户选择重新运行 `/parax:plan` 时，由 Plan 发布确认后的新记录。按实际交付重新核对工程和 CASE，不强制补跑所有可选阶段 |
| 工程约束、失败模式或任务错误 | `/parax:plan-eng-review` | 交回工程；已有 CASE 受到影响才由 Case 生产者处理，不因为缺 CASE 强制补做 |
| Plan 正确但 CASE 错或缺行为 | `/parax:plan-case-review` | 由 Case 更新独立产物，不在 Implement 修改 BDD |
| 已批准设计需要改变 | 对应设计流程 | 明确变化，回生产者处理，不伪造新批准或覆盖设计原件 |
| 公共 reader／命令缺少合同接口 | 该公共能力或产物生产者 | 报准确缺口和受影响读取，不新造备用字段、解析器或命令 |

需要所选上游处理时，沿公共提问规则提供“现在运行对应 Skill，完成后返回”和“先停下，稍后处理”两个选择；已有明确执行决定直接沿用，不重复询问。只调用选定的已有入口，不自动串行运行整条规划链。选择稍后处理或尚无明确决定时，保留现有代码、测试和实际产物，停止相关实施或按公共规则等待；不重复提议，也不把拒绝重梳当作规划缺口已解决。入口没有 Plan 时的选择仍按 Mode，不把正常缺少可选材料改成规划错误。

选择现在运行时，在同一会话读取所选 Skill 的完整文件及其要求的 Section，传入当前问题、准确 Plan（如有）、相关证据和已有进度，保留 Implement 的停点。跳过本会话已执行的公共前言，业务步骤及其确认、发布、严格回读和必要记录仍由该上游按自己的合同完成。内联运行 `/parax:plan` 时沿既有做法跳过其 Phase 6: Handoff，返回 Implement；运行 `/parax:plan-review` 时，需求重梳继续由该入口自己的规则处理，不把其专用生成器直接加给 Implement，也不让 Implement 接管 Plan 修订。所有授权仍按公共与上游合同处理，实施许可不代替上游所需许可。

Skill 或必需 Section 不可读取、用户取消、业务执行失败、所需正式结果未交付，或原缺口仍未解决时，说明实际结果，保留现有工作和已经成功的产物，停止相关实施；不伪称回滚，也不自动恢复代码写入。上游允许的可选步骤缺失按其合同说明限制，不把一次可选复核不可用擅自扩大成整个上游失败。公共接口缺口只报告并停止依赖它的实施，不因此获准修改公共构建或另造接口。

上游返回后，按实际变化与所属合同处理受影响的评审，再返回输入核对步骤。有 Plan 时先确认实际交付的准确引用：评审修订原记录就按原 `PLAN_FILE` 严格重读；`/parax:plan` 发布用户确认的新记录就使用返回的新引用，不按当前分支重扫、不从 `Supersedes` 代选，也不继续锁定旧记录。Plan 确有修订或新发布时使用相应严格快照，并按其准确身份核对 CASE、设计和工程证据；新 Plan 没有相应产物或记录时走各自原有缺失分支，不把旧 Plan 的产物和通过结论自动转给新 Plan。无 Plan 且没有新 Plan 交付时，只重新核对明确直接需求与用户选定的适用材料，不因恢复而要求补 Plan、工程记录或 CASE。只有相关缺口已处理、输入重新适用时才恢复。重新核对完整范围与实际进度，保留仍适用的代码和测试，不继续实现已取消的要求，不重做仍有效的工作，也不绕过工作区和权限规则。

用户明确更换主要需求来源时，从原停点按 [Mode](#mode) 使用新来源，核对变更范围、材料、已有代码与测试；仅补充材料时仍受原主要需求约束。[Case Review](case-review-doc.md#review-output) 获准修正并读回同一 CASE 后，即使 Plan、报告和原链接未变，也重读该准确 CASE 全文并完成结构、归属和全部图片关联校验。保留仍适用的 Plan 快照和无关证据，复核受影响的实现、断言和工程结论，从首个未完单元继续。

## Completion and Handoff

受管模式遵循[编排合同](orchestration-doc.md)。`standard` 完成本步即停；`guided`、[自动模式](orchestration-doc.md#m4-automatic-modes)下的 `auto` 和 `autopilot` 按父控验收结果交接。按[单步回执](orchestration-doc.md#single-step-receipts)提交 `checkpoint`、测试时有改动所需的 `testedPatch` 和非空 `verificationSummary`。[并行写工](orchestration-doc.md#m3-parallel-dispatch)遵守各自工作树和授权范围。

完成状态按公共规则报告，不以代码已写、材料已读或用户接受限制冒充实际验证通过。结束前逐份重读本次实际加载的清单，执行两遍核查：第一遍列出与需求和修改文件直接有关的具体检查项及证据；第二遍修正适用问题，重跑受影响测试和需求验证。只写某份清单 PASS、不列检查项和依据，不算完成。重复代码、配置或跨行模式检查覆盖完整修改文件，不只看新增行；不为凑 PASS 添加无关设施或行为。

终检确实改了代码时，先重跑受影响的验证；验证完成且原提交授权覆盖这些改动时，按 [Build and Verify](#build-and-verify) 的本地提交规则处理收尾差异，再处理本轮暂存。无相应授权时保留差异，宿主暂限仍按原规则待执行。

完成汇报包含：

1. 准确 Plan／直接需求、适用 CASE 和选定设计来源。
2. 本轮完整范围内各项需求、适用 CASE 场景及其 Then 对应的实现位置、实际测试断言或检查依据，连同验证命令、退出状态和关键输出；P3 后续项单列。
3. 工程证据缺失、用户明确接受的既有失败、缺失图片、未运行验证及其他真实限制。
4. 本次改动、实际提交号或明确的“未提交”，以及停止时的首个未完成单元；入口已有改动的处理和本次暂存是否恢复，与本轮已验证成果分开列出。
5. 下一步 `/parax:review`；它同样可以检查无 Plan 的实施，但不因此宣称规划或发布准入已完成。

实施完成取决于完整 Plan 或明确直接需求中本轮应做的全部工作及所需验证是否完成，不只看 CASE 用例是否通过。禁止提交不授权虚报“全部提交”；未提交时如实交付工作区差异和证据。正常或提前退出前，按当前宿主权限处理本轮暂存，受限时标待恢复、不挡退出；恢复冲突或失败须明确报告并停止，不声称工作区已恢复。必要工作或验证尚未完成时，使用公共 Completion Status 如实报告，不把已写测试当作已执行证明。

最终汇报和交接前，按 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) 与公共完成规则处理本轮有价值的经验；没有则不写并在总结中说明，写入失败则报原错，只跳过该条记录，照常交接。长期决定按公共恢复及提问规则在形成或取代时记录，已有同一决定的成功回执直接沿用，测试失败待办在用户选 Add 后执行，不挪到最后一起补写；成功或失败都按所属规则如实报告。不中途补建进度文件，不写 Implement 专用 Review Log，不自动运行 Review、QA 或 Ship。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 公共入口继续／等待／停止 | 完整执行原会话分支 | 二级前言及其独立合同 | 不自行改写提问、恢复、配置或完成规则 |
| 可选经验读取失败／无记录／有效经验 | 报原错并保留已有有效结果，继续独立工作／略过／核实后应用 | Prior Learnings | 不把读错当空，不把读到当应用 |
| 工作区干净 | 继续选择需求来源 | 入口及提交或暂存后的 `git status --porcelain -uall` | 不因本地配置漏掉未跟踪文件，仍核对已有进度 |
| 工作区有改动，选择提交／暂存 | 按明确选择及实际权限处理；成功且干净后继续 | 保存已展示并获准处理的改动；暂存内容不计当前进度 | 不自动操作，不视为已有改动已验证，不取得后续提交权限 |
| 工作区选择退出／无明确决定 | 保留原内容并结束／等待或 BLOCKED | 现有提问与会话规则 | 不创建或切换分支，不清理改动 |
| 工作区动作被业务规则禁止／失败／仍有改动 | 报告并停止 | 保留实际结果，不另选动作 | 不绕过 hooks、覆盖或删除原内容 |
| 明确独立需求／主要 Plan 加补充材料／显式、继承或默认 Plan | 独立时直接使用已明确的需求，不发现旧 Plan；补充资料保留主要 Plan；需选 Plan 才用 `choose` | 创建或切换分支前确定来源 | 只补缺少的必要信息；成功快照直接复用，分支变化不重选 |
| Plan 查询或读取失败／目标不符 | 按公共选择结果继续独立输入、停止依赖步骤或等待选择 | 消费 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md)，保留真实错误 | 成功快照才进入有计划路径；独立路径使用明确直接需求 |
| 无 Plan，先规划／直接实施／无决定 | 结束并交回用户／直接实施／等待或 BLOCKED | 沿已有决定或公共提问规则 | 直接实施跳过 Plan 专属工程、CASE 输入，不造材料 |
| 分支设置坏／默认分支未知／detached | 停止生产修改 | 现有 status；报告实际原因 | 不创建分支、不猜保护状态；不与 diff 基准未知混淆 |
| 已有明确分支约束／非保护分支 | 遵守已有决定／保留原分支 | 预检后更新实际分支与权限，不重选 Plan | 不重复确认、不擅自 switch 或 rename |
| 保护分支 ask／smart | 沿已配置策略取得必要决定 | 现有 suggest／validate 与用户确认 | 准确名称、远端结果与碰撞处理 |
| validate 参数或配置错误 | 报原错并停止 | 退出 2，stderr 给出错误 | 不按名称无效处理 |
| 名称无效／冲突未确认／远端未知 | 不创建或复用 | 显示实际问题 | 未知不当可用 |
| 同意创建／确认复用 | 创建一次／使用准确已有分支 | 已获准的 Git 操作；之后按最终分支取得比较基线 | 不重置已有工作，不覆盖已选 Plan 引用 |
| 留在当前分支不提交／停止 | 保留后续实施限制／结束 | 执行已有明确选择 | 后续不 commit／push／PR |
| 分支处理完成 | 按最终分支取得平台与比较基线 | Base Branch Detect | 后续 diff 和失败归属使用此结果，不沿用换分支前的基线，不重选 Plan |
| Ledger 错误／合法空历史 | 只停依赖工程证据的步骤／按缺证据处理 | 严格 read | 不使用部分 stdout |
| 最新适用工程 clean／issues_open | 核对适用性／回工程处理 | 同 Plan、七天内最新适用记录 | 不以其他评审、旧状态或错误归属代替工程结论 |
| 工程证据缺失／可能过期／内容缺口 | 说明影响，先评审或仅本轮明确继续 | 提交距离、真实内容、公共提问 | 命令失败时报告原错，不填零距离；不虚构修改历史或通过记录 |
| 工程问题选择重评／本轮继续／无决定 | 停止生产写入／带限制继续／等待或 BLOCKED | 复用已有明确决定 | 不按评审时间先后另设顺序门禁 |
| CASE 记录存在 | 完整读取并核对已有引用、结构、图像与行为 | 准确 Plan 归属及已有校验 | 正式 Plan 输入同时校验结构和批准图关联；独立正文只校结构和标记格式，场景语义按完整 Plan 核对 |
| Autoplan 所需最终交付未完成 | 不以中途已存 CASE 认定整轮完成 | 核对正式 Plan、实际交接结果与未完成事项，停止相关实施 | 已存 CASE 记录仍读取，不改为缺席；独立 Implement 不增 Case clean 或 Autoplan 必跑门槛 |
| CASE 引用错／目标丢失／不可读／校验或语义冲突 | 停止相关实施，回所属生产者 | 报告准确的 CASE 引用与具体问题 | 不当正常缺席，不换目标、不自行改 CASE |
| CASE 记录和引用都无 | 已明确先做 Case 则交回；其余在已有实施授权且工程等条件满足时按完整 Plan 走经典 TDD | 首次独立调用尚无 Case/TDD 决定也沿用此默认项 | 不因可选 CASE 记录缺席发问，不把坏引用降为缺席 |
| 设计不适用／可选来源正常缺席 | 按需求继续 | 只消费本次适用来源 | 不把设计材料设成全部实施的前置条件 |
| 根系统损坏／选定成品不可读／来源冲突 | 停止相应消费，先解决 | consumer、准确成品 reader 及实际来源 | 不改根 DESIGN，不造批准，不静默替换来源 |
| Plan 图片缺失或不可读 | 明示未完成读图，按确认文字继续 | 对应 screen 最终采用行的原键与解析后的本地 PNG、direction、notes 与 MISSING_MOCKUP | 不声称看过、视觉通过或取得新批准 |
| 选定 Shotgun 独立 PNG | 读取该图，结合方向、反馈与适用约束实施 | 使用已选交付路径，不另找或批准候选 | 读图失败报告原错，只停依赖该图的工作 |
| HTML 未选／已选 | 无输入／严格读完整成品，实际复制／接入留到 Build and Verify | finalized read；不挑最新；进度核对及完整 TDD 加载后，在适用循环的实现步骤处理尚未完成部分 | 不覆盖成品原件或元数据，保护用户有效改动 |
| 成品无需依赖／所属包和锁条目均固定目标版本且组件可导入／须安装或调整 | 不安装／复用／说明包和锁文件改动，已有授权沿用，缺授权才申请 | 进度核对后、实际需要该包时，按宿主权限执行所属业务包 installer | 不改无关包；受限待写，失败只停相应接入 |
| diff 比较基准未知 | 说明未知并核对磁盘证据 | 实际代码与测试 | 不当成空、不从头重做；不同于默认分支未知 |
| 全部／部分／没有覆盖 | 验证后收尾／沿用已有确认、只补本轮剩余／开始 | 逐项核对完整 Plan 或明确直接需求，有 CASE 再核对场景 | 用例通过仍须查其余工作；不把文件、函数名或通过计数当完整覆盖证明 |
| 编码清单范围明确／不明 | 按范围读取／读全八类 | 共享 checklists 的编写规则 | 不借 Review 的小差异、命中率或并行规则跳过 |
| 需要库、API 或版本选择 | 执行已有反证规则 | 现有证据能解决就继续；真需取舍才提问 | 无结果、已拒绝与查询失败按公共规则处理，不新增许可或外审 |
| 行为变化／纯重构 | 按 TDD 对应分支实施 | [TDD Contract](tdd-doc.md)；编码前完整读取运行时规则，纯重构同样适用 | 区分预期 RED、执行错误与最终验证失败 |
| CASE 场景／未写成 CASE 的工作（含无 CASE） | 新增或改变行为的 CASE 按层级选择验收双循环或单循环；其余工作按需求实施 | 用户行为先验收 RED，再内部 TDD，验收 GREEN 后才完成；首次通过或执行故障按 TDD 分流，后补验收不算完整双循环；配置、文件边界和提交要求按需求检查 | 不漏 Plan 要求，不加场景字段或执行器，不擅自豁免 TDD 例外确认 |
| 已有测试设施 | 沿用，不另搭一套 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure)；进度核对时取得证据，后续沿用 | 源码旁或源码内测试不因缺少测试脚本或指定目录而被漏掉 |
| 测试设施情况不明 | 继续核实或询问 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure) 的未确认分支 | 继续核实设施，不猜命令运行 |
| 确认没有测试设施／TDD 例外 | 按 TDD 对应分支取得决定或停止相关动作 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure)、[Pure Refactoring and Exceptions](tdd-doc.md#pure-refactoring-and-exceptions)；使用本轮已确认范围和决定 | 不自动搭设施、不把未执行检查伪称 TDD |
| 受限验证未获授权 | 只停该项验证，继续独立工作，不擅自运行 | 已有权限与公共完成规则 | 未运行不计通过，不自动重试碰运气 |
| 本次失败／原因不明／归属基准未知 | 不放行，处理后验证 | Test Failure Triage | 不归为既有问题绕过 |
| 既有失败选择 Fix／Add／Skip | 修复验证／原 failure 待办流程／说明后继续 | 按原确认、写入和失败规则 | 提交受本轮权限约束；确认当前 P0 开放才按规则继续，待写或历史 completed 不作已登记，Skip 不写 |
| 代码偏离仍正确的需求 | 修正代码和测试，不改方案迁就代码 | 在已确认实施范围内处理 | 不把普通代码修复变成重新规划 |
| 规划缺口尚需上游处理 | 停止相关实施，说明问题、影响与原停点 | 按问题提议现有 Plan／需求评审、工程、Case 或设计流程；现在运行或稍后处理 | 不自动跑全链，不增加入口或生成器，不把可选材料正常缺席当规划错误 |
| 选择现在运行上游 | 执行所选 Skill 后返回 | 同会话读取完整 Skill 与必要 Section，沿用已知证据与准确目标；跳过已执行前言；Plan 跳过 Phase 6: Handoff | 上游保留自己的确认、发布、回读和记录；Implement 不接管修订，不照搬其他流程的跳过清单 |
| 选择稍后处理／尚无决定 | 保留现有工作，停止相关实施或等待 | 沿公共提问规则；明确决定不重问，拒绝后不重复提议 | 拒绝后保留未解决的缺口，不自动清理、提交或回滚代码 |
| 上游不可读取／取消／业务失败／所需结果未交付／缺口未解决 | 报告实际结果并停止相关实施 | 保留现有代码、测试和成功产物；可选步骤的不可用沿上游原规则处理 | 不伪称成功或回滚，不自动继续；实施许可不代替上游授权 |
| 上游已交付／直接需求已明确变更 | 不重复调用，返回输入核对 | 按实际变化与所属合同处理受影响评审，重新核对完整输入及进度 | 缺口解决且输入适用才恢复；保留仍适用代码，不重做有效工作或继续已取消工作 |
| 公共接口缺口 | 报准确缺口，停止依赖它的实施 | 交由对应能力或产物生产者处理 | 不因回调获得公共构建修改权限，不新造字段、解析器或命令 |
| 评审修订原记录／重新发布 Plan | 按原引用重读／采用返回的新引用 | 严格读取完整快照，按该 Plan 核对 CASE、设计和工程证据 | 不重扫、不锁定旧记录，不把旧 Plan 的产物和通过结论转给新 Plan |
| 无 Plan 且未交付新 Plan 的来源变化 | 重新核对直接需求及用户选定材料 | 按原有无 Plan 输入规则恢复 | 不因恢复要求补 Plan、工程记录或 CASE |
| 提交获准且成功／无授权或禁止／失败 | 继续／保留差异／停止 | 现有 Git 与 hooks | 不绕过权限，不推送、不改写历史 |
| 自查发现问题／必要工作或验证未完成 | 修正并验证／报告停止位置 | 终检改了代码，重测完成且原授权覆盖时，按原提交分支处理收尾改动，再处理本轮暂存 | 不用局部通过代替全部范围 |
| 公共长期决定／取代原决定／仅本轮选择 | 按公共前言就地写入／按原 id 取代／不写 | 提问已记同一决定时沿用原记录 | 写入失败报原错，不重复登记，继续独立工作 |
| Learning 无内容／成功／失败 | 不写并说明／保留实际结果／报原错并继续交接 | Capture Learnings 与公共完成规则 | 不凑记录，不把失败当成功 |
| 没有本轮暂存／已恢复／宿主暂限／恢复失败 | 不恢复／说明原改动／待恢复且不挡退出／保留内容报错停止 | 仅恢复本轮实际创建且获准的暂存，受限时待实际可写后续做 | 不重放已成功恢复，不把原有改动算作本轮验证 |
| 范围与验证完成／提前停止 | 准确状态和 Review 交接／准确恢复位置 | 完整需求覆盖、限制、提交及暂存恢复情况 | 不新增持久产物，不自动运行下游 |
| 同轮续做／宿主暂禁已准操作 | 从首个未完步骤继续／保留原目标、输入、决定和实际结果，继续独立工作 | 按 [Host Permissions and Continuation](#host-permissions-and-continuation)；只缺回读就补原 reader，操作未明先核实 | 成功不重放，待写不挡退出，实际可写后沿原授权执行；无权或业务禁止仍不执行 |
| 阶段任务及来源变化 | 核对本轮范围与适用优先级，P3 留作后续；准确来源变化只复核受影响内容 | 需要时按上游交付的 `run_id` 严格读取阶段任务记录；同一引用的 CASE 获准修改后重读全文、校验关联再对照实际实现 | 可选来源缺席略过，读错只停依赖项；不从旧引用或日志推断内容未变 |

## Existing Capabilities

直接占位仅使用下表已有能力。公共规则的内容、内部命令、模式及宿主差异仍由独立合同拥有；本 Skill 只规定使用位置和结果消费，不因复用而新增公共实现。

| Existing capability | Invocation point | Contract |
|---|---|---|
| `PREAMBLE`，二级 | 入口完整初始化与公共规则 | [Preamble](scripts/resolvers/gen-preamble.md) |
| `TEST_FAILURE_TRIAGE` | 加载规则；实施验证失败时执行分类和既有处理 | [Test Failure Triage](scripts/resolvers/gen-test-failure-triage.md) |
| `PRIOR_LEARNINGS` | 预检读取一次，核实后用于当前工作；失败保留原错和有效结果，继续独立工作 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| `BASE_BRANCH_DETECT` | 分支确定后取得平台和比较基线，供差异与失败归属使用 | [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) |
| `PLAN_SELECTION_POLICY:choose` | 需要选 Plan 时在分支操作前取得准确引用，明确独立需求时沿用直接入口 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) |
| `DESIGN_SYSTEM_POLICY:consumer` | 适用设计材料的严格只读消费 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md) |
| `ANTI_SHORTCUT` | 约束覆盖判断、编码、测试与完成报告 | [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) |
| `COUNTER_EVIDENCE` | 实际选择库、API 或版本并准备依赖该选择前 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) |
| `CAPTURE_LEARNINGS` | 最终汇报和交接前，按门槛保存本轮有效经验 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

### Preamble Rules

下表列出本 Skill 使用的公共分支；Preamble 按原顺序组装完整前言，包括表外各节。

| Shared rule | Implement use | Contract |
|---|---|---|
| 提问格式与工具失败 | 所有确需用户决定的地方；已有明确决定不重问，尚无许可时不代选 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) |
| 中断恢复与过去决定 | 新会话或压缩恢复按公共条件使用已有信息，涉及过去决定时搜索；长期决定沿公共规则就地记录 | [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) |
| 完成状态与经验回顾 | 实际执行证据决定完成状态；Implement 不写 Plan 报告，不执行规划评审页脚门禁 | [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) |
| 项目身份与证据规则 | 统一项目身份 `SLUG` 和来源分级；不另造 slug、来源记录或证据标准 | [启动前言](scripts/resolvers/preamble/gen-preamble-bash.md#purpose)、[Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md) |

### Indirect Calls

| Caller | Existing shared rule | Boundary |
|---|---|---|
| checklists Skill | `CHECKLIST_SELECTION`；[Checklist Selection](scripts/resolvers/gen-review-parallel-checklists.md) | 只使用编写阶段选择；不在 Implement 重复注入，不调用 Review／Ship 的派发流程 |
| `TEST_FAILURE_TRIAGE` | `TODOS_POLICY:failure`；[TODO Policy](scripts/resolvers/gen-todos-policy.md) | 真实既有失败且用户选 Add 后才执行；不新增入口 TODO 读取或通用 add 占位 |
| 公共提问与恢复规则 | 既有决定 write／supersede／search | 使用原有条件和字段，不新增独立 `PRIOR_DECISIONS`／`CAPTURE_DECISIONS` 阶段 |

### Build and Host

模板替换、注册表、前言等级、宿主产物、调用名和安装路径分别引用 [Skill Build](scripts/gen-skill-docs.md)、[Host Config](scripts/host-config.md)、[Host Documents](scripts/host-docs.md)。Claude、Codex 和 AGY 使用同一模板源，由公共构建处理宿主差异；不手改生成的 Skill，不新增 Implement 构建器、分段清单或宿主分支。

Plan、工程、Case 和设计的生产者继续拥有其 schema、写入、批准与错误规则。任务与设计交接引用的公共合同只提供已有产物接口，不表示 Implement 要运行任务发布、聚合、图片生成或成品发布流程。

## Workflow Handoffs

| Producer or consumer | Published input or handoff | Implement responsibility | Missing or changed content |
|---|---|---|---|
| Plan | 准确正式 Plan 的完整快照 | 读取全部已确认需求；不写基础节点或勾任务 | 没选 Plan 可明确直接实施；选定 Plan 读错只停依赖它的工作，保留准确目标和约束；重新发布新 Plan 后按新准确引用重新核对输入 |
| Plan Review | 同一 Plan 的范围、需求失败模式、任务与真实评审结果 | 阅读完整正文，需求失败模式不冒充工程失败模式 | 不要求它必须先运行；实质变化按实际影响核对工程和 CASE |
| Plan Design Review | 同一正式 Plan 每屏最终采用的 `approvedMockups` 行 | 保留原键，按 screen 最终行下标读取解析后的 PNG，结合 direction 和 notes；目录批准不替代该行 | 无适用行沿用文字；缺图明示限制，不恢复已取消范围 |
| Design Consultation | 最终确认后的根 DESIGN.md，或同一 Plan 的设计提案和方向 | 按实际发布目标读取，不把 Plan 提案自动写成根系统 | 正常缺席可继续；损坏或来源冲突先处理 |
| Design Shotgun | 获准写回 Plan 的图片引用，或用户明确选定的实际设计来源 | 不把 Board 选择、Taste 或目录批准自动当成 Plan 引用 | 未交付或未选定的材料不强制读取，不代为写回 |
| Plan Case Review／获准修正的 Case Review | 准确 Plan 对应的独立 CASE 及已有报告链接 | 完整行为约定进入真实测试，不替代完整 Plan 范围；不消费内嵌 CASE | 记录与引用都无才缺席；坏引用、丢目标和冲突停止相关实施 |
| Plan Eng Review | 同一 Plan 的工程内容、engFailureModes、任务和实际 Ledger 结论 | 按实际范围与状态实施，缺少证据不伪造通过 | 按工程证据分支处理；QA 清单不设为 Implement 前置 |
| Autoplan | 最终已发布的同一 Plan、CASE、准确阶段任务及限制 | 消费正式结果，不重选任务阶段、不重新发布聚合 | 不以工作稿、中途保存的 CASE 或历史记录冒充本轮最终交付；所需结果未交付停止相关实施，独立调用不增加 Case clean 门槛 |
| Design HTML | 用户明确选定的成品源码和严格元数据 | 只把所需内容接入业务项目；实际依赖归业务包 | 不要求先生成成品，不自动挑最新，不覆盖设计原件 |
| Design Review | 已有业务代码和实际验证限制 | 纳入进度核对；设计分数、报告和截图单列；代码测试列实际运行结果 | 不把运行过设计审查设为实施条件；已有改动仍受工作区保护 |
| Review | 需求来源、适用材料、真实代码差异、逐项验证命令、退出状态、关键输出和限制 | 给出交接信息，不自动运行，不代替其准入判断 | 无 Plan 时交明确直接需求；未提交时如实交工作区差异 |
| [受管实施](orchestration-doc.md#single-step-receipts) | 当前任务和授权范围 | 交实施检查点、适用的测试补丁和非空验证摘要 | 父控按模式验收及交接 |
| QA／Ship | 工程及 [Ship 四节清单](ship-doc.md#ship-test-plan-artifact)供 QA 检查；`parax.db:parax_qa_runs` 保存 QA 运行及报告，[`parax.db:parax_test_evidence` 与 `logs/`](ship-doc.md#test-run-records) 保存 Ship 的项目测试记录和日志 | 仅交本次实际需求、代码和验证结果，不读取这些产物充作本轮测试或代写下游记录 | 不把实施完成、规划完成或设计结果当成发布许可 |

上游的“下一步可实施”是交接建议，不替代本 Skill 的工程证据、输入完整性、工作区和用户权限检查。中途发现规划缺口时按 Planning Gaps 取得调用决定，由对应上游处理后返回；上游已经交付变化时直接重新核对输入。不增加全链自动重跑或跨产物回滚，不把原停点当作可以跳过输入和进度核对的依据。

## Verification

验证本 Skill 的入口、实际读写消费、编码顺序、失败出口和交接，不借此运行或改造全部规划、QA、Review、Ship 流程。

- 复用本项目已有 Implement、TDD、设计消费者和工程证据测试。没有同名业务测试时按散文、脚本、CLI 和真实模型行为分别选方法，不按测试名字推断覆盖。
- 免费验证覆盖两个入口、分支状态、坏 Plan／Ledger／CASE、工程状态、可选产物缺失、准确来源、差异基准、已有进度、清单选择、[TDD Contract](tdd-doc.md) 的消费分支（已有测试但无测试脚本或指定目录、源码内测试、设施情况不明、确认无设施及获准例外）、提交权限及下游交接。CASE 区分记录与引用均无、记录存在但报告未收尾、有引用但目标丢失、错指与校验失败；公共调用核对直接引用和间接调用的位置、输入、返回及失败出口。所有 CLI 参数和 reader 返回均以真实接口为准。Autoplan 中途已存 CASE 但所需最终结果未交付时停止相关实施；明确独立调用仍按自身输入和工程规则，不增加 Case clean 前置。验证工程等条件满足时，已有实施授权、CASE 正常缺席且从未选过 Case/TDD 直接按完整 Plan 走经典 TDD，已明确先做 Case 则按原决定交回；两者均不重问。
- 场景核对须包含：CASE 用例已通过但 Plan 仍有未完成工作；无 CASE 时完整需求仍实施；默认 Plan 选定后创建或切换分支仍沿用原引用，比较基线按最终分支取得；规划缺口的现在运行／稍后处理、读取失败、取消、业务失败、未交付所需结果和成功返回；上游已交付时不重复调用；需求评审重梳仍由原入口拥有，评审修订原记录与 `/parax:plan` 发布新记录时分别按准确引用重读，无 Plan 的材料变化仍走直接需求路径；工作区提交、暂存、退出、授权限制、动作失败及结束恢复，不把恢复的原有改动当成本轮验证成果。
- 同轮续做核对工作树、测试、提交、暂存恢复与读回回执，成功不重放；项目待写不挡独立工作和正常退出，实际可写后续原步骤。区分 P0 待登记和已开放；核对一个可选经验读取或保存失败时仍交接已有结果。
- 核对已明确的独立来源优先、主要 Plan 加补充材料及明确换源、同一引用下的 CASE 修正、阶段任务记录归属及 P3 后续项、批准图原键、按 Plan 的 slug 批量解析后每屏最终行对应的 PNG 与方向备注、已固定依赖复用与实际接入前的安装授权。检查技术疑点与用户取舍分流、长期决定原回执复用，以及 Review 收到真实验证命令、退出和关键输出。
- 付费验证须单独获准，覆盖最短完整实施路径及必要失败分支，核对真实读取、测试红绿顺序、写入边界、实际命令结果和提问。模型流程以实际工具调用和结果为据，不采信仅描述预期动作的 JSON。
- HOME、状态目录和临时目录隔离，保留真实认证边界，不读取、复制或修改操作者认证文件。测试不得改写真实项目分支、Plan、CASE 或状态目录。
- 按既定验收要求，同一版免费和付费各完整通过两轮；失败、跳过和未运行不计通过，不拼接不同版本结果，不自动重试。
- 合同、实现、单测、模型流程及下游 Review、Ship 分别按各自的验证结果报告。
