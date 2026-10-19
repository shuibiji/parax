# Implement

## Purpose

`/parax:implement` 把一个已选中的正式 Plan 或用户直接提出的需求实施为代码及相应交付物，完成实际验证，再交给 `/parax:review`。

本 Skill 的职责是实施，不代做需求、设计、BDD 或工程评审；需要上游处理时，按 Planning Gaps 经确认调用对应 Skill，由它按自己的合同交付结果，再返回实施。本 Skill 不代替 Review 的准入结论，也不执行 Ship、推送、创建 PR/MR、合并或发布。

Plan 是有计划实施的主要需求依据；CASE 是可选的补充行为约定。任务列表、工程结论和设计材料分别提供实施安排、技术约束和设计依据，任何一个都不能代替完整 Plan。没有 Plan 时，以用户明确的需求和范围为准，不伪造上游产物。

## Governing Rules

- 以实际实现和本文件引用的产物合同为依据，不凭记忆补命令、字段或状态。
- 上游产物的身份、目录、命名、固定节点和读写接口由其生产者合同定义。本 Skill 消费这些接口，不另定一份格式。
- 基础机制按 gstack 的对应职责核对；同一机制由 TS 保证严格执行，已定实施业务和 ParaX 自有动态构建按各自合同接入。
- Implement 的有计划／直接需求实施、TDD 和共享编码清单属于用户已确认的实施职责。与其他 Skill 的职责边界按 Contract Relations 执行。
- 公共前言与生成器保持封版；仅按各自合同引用现有能力。已有能力不能提供所需接口时报告具体缺口，不新增占位、生成器、命令、状态文件、指纹或兼容解析器。
- 权限分别确认：允许实施不等于允许改 Plan，允许创建分支不等于允许提交，允许本地提交不等于允许推送或发布。遵守项目和用户已明确给出的约束。

## Contract Relations

| Source | Input or rule | Implement responsibility |
|---|---|---|
| [Formal Plan](plan-doc.md#formal-plan) | 准确正式 Plan、完整严格快照及固定节点 | 使用本次选定 Plan 的完整快照；实施期间只读，上游修改后重新严格读取 |
| [Plan Review](plan-review-doc.md) | 同一 Plan 已确认的需求、范围、需求失败模式和任务 | 消费正式正文，不要求它必须先运行，不另读方向提案代替 Plan |
| [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) | `choose`、选择优先级、候选命名、相关性与错误出口 | 保留准确 `PLAN_FILE` 与 `PLAN_SNAPSHOT`，按选择结果进入有计划或无计划路径 |
| [Plan Eng Review](plan-eng-review-doc.md) | 工程结论、工程失败模式、任务和测试要求 | 判断实施条件并落实已确认的工程约束，不把 QA 清单当成 CASE |
| [Plan Case Review](plan-case-review-doc.md) | 独立 CASE、Plan 归属和批准图关联 | 存在时完整读取和校验，转成实际测试；缺失与损坏分别处理 |
| [Autoplan](autoplan-doc.md) / [Tasks Section](scripts/resolvers/gen-tasks-section.md) | 已发布 Plan 的任务节点及已交付的阶段任务来源 | 核对所需最终正式交付后消费；中途已存 CASE 不表示 Autoplan 已完成，不重新运行编排、发布阶段任务或猜测本轮阶段适用性 |
| [Plan Design Review](plan-deisgn-review-doc.md#pdr-15) | `Approved Mockups` 的准确图片路径和文字约束 | 适用时读取实际图片；不拿目录当前批准替换 Plan 中的引用 |
| [Design Consultation](design-consultation-doc.md)、[Design Shotgun](design-shotgun-doc.md) | 已发布根设计系统、Plan 设计文字或获准写回的图片引用 | 从各自正式目标消费；不把临时提案、Board 选择或 Taste 当成已经写回 Plan |
| [Design System Policy](scripts/resolvers/gen-design-system-policy.md) | `consumer`、根系统与 Plan 设计节点 | 严格读取并应用，不创建或覆盖根 `DESIGN.md` |
| [Design HTML](design-html-doc.md) / [Design HTML Policy](scripts/resolvers/gen-design-html-policy.md) | 用户明确选定的成品、实际源码与严格元数据 | 用现有 reader 读取；仅把选定内容接入获准修改的项目 |
| [Design Review](design-review-doc.md) | 已有业务代码修改及实际交付限制 | 从代码与测试核对已有进度，不把设计报告、分数或截图当作代码评审通过 |
| [TDD Contract](tdd-doc.md) | 测试命令与设施、红绿重构、纯重构、例外及测试质量 | 编码前完整加载运行时规则，测试编写和纯重构均在加载后开始；本 Skill 保留需求覆盖、CASE 循环选择、失败归属和实施权限 |
| [Coding Standards](../skills/checklists/SKILL.md.tmpl) | 写代码与 Review 共用的八类清单及选择规则 | 编码前读取，结束前逐项核查，不引入 Review 专属检查轮次 |

工程的 [Test Plan Artifact](plan-eng-review-doc.md#test-plan-artifact) 供 QA／QA-only 使用，不是 Implement 的额外前置文件，也不代替 CASE。合同关联只说明消费关系，不授权自动运行这些 Skill。

## Inputs and Outputs

| Artifact | Location or identity | Read | Write |
|---|---|---|---|
| 正式 Plan | [Formal Plan](plan-doc.md#formal-plan) 定义的准确项目路径与文件名 | `read-published` 返回的完整 `PLAN_SNAPSHOT` | 不写，不勾选任务，不追加报告 |
| 工程证据 | 当前准确 Plan 绑定的 Review Log | 现有 `parax-review-log.ts read`；从严格结果选择证据 | 不写工程通过或风险接受记录 |
| 工程失败模式 | Plan 的 `## Eng Review Failure Modes` | `PLAN_SNAPSHOT.engFailureModes` | 不写；不拿需求评审的失败模式冒充工程输出 |
| 实施任务 | Plan 的 `## Implementation Tasks` | `PLAN_SNAPSHOT.implementationTasks`，结合完整需求理解 | 不替换 Plan 节点，不改写阶段 JSONL |
| 阶段任务来源 | 上游实际交付、属于同一 Plan 的准确文件 | 需要核对来源时用现有 `parax-phase-tasks.ts read` 严格读取 | 不重新 publish 或 aggregate，不把历史文件存在当作本轮批准 |
| CASE | `${PARAX_STATE_ROOT:-$HOME/.parax}/projects/<slug>/<user>--<branch>-case-<YYYYMMDD>-<HHMMSS>.md`；各部分按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 从准确 Plan 文件名取得 | 按准确 Plan 的固定归属取得完整正文，执行已有校验 | 不改 CASE，不创建替代用例文件 |
| 根设计系统 | 项目根 `DESIGN.md` | `parax-design.ts system check` 的完整结果 | 不写 |
| Plan 设计与批准图 | 同一 Plan 快照中的设计节点和 `approvedMockups` | 设计语义用快照，图片用准确路径读取 | 不写批准、Taste 或图片引用 |
| HTML／组件成品 | 用户指定或明确选中的准确设计目录 | `parax-design.ts finalized read "<exact-design-dir>"` 的完整源码与元数据 | 不覆盖原成品及其元数据；业务源码修改限于本次授权 |
| 业务交付物 | 目标项目内与本次需求有关的源码、测试及必要配置或文档 | 先读完整相关实现和调用关系 | 按需求做最小完整修改 |
| 实施证据 | 实际代码差异、测试结果和会话中的覆盖清单 | 恢复时重新核实 | 用实际修改和验证结果核对进度 |
| 公共经验记录 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) 与 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) 管理的原项目存储 | 通过 search 取得并核实；只读到不算已应用 | 仅按既有门槛 log；按公共写入和回读核实结果报告实际保存状态 |
| 公共决定记录 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) 与 [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) 使用的原决定存储 | 问到过去决定时按恢复规则 search，不另加入口全量读取 | 仅在公共提问规则规定的已确认选择发生时 write；不新增独立决定收尾阶段 |
| 测试失败待办 | 项目根 `TODOS.md`，格式归 [TODO Policy](scripts/resolvers/gen-todos-policy.md) | 不新增入口预读；只执行 failure 模式原有步骤 | 确认是既有失败且用户选择 Add 后写；Skip 不写，不代替 Ship 完成条目 |
| 公共设置与恢复信息 | [Preamble](scripts/resolvers/gen-preamble.md) 管理的原配置与项目存储 | 按原会话、首次使用和恢复条件读取 | 只执行公共规则已授权的设置动作；不由 Implement 自动写检查点或另建恢复文件 |

CASE 文件名取自准确正式 Plan 的用户、分支、日期和时间，不根据标题、当前分支或重跑时间另造身份。CASE 归属、已有报告链接的一致性及批准图关联均引用 Case 的生产者合同。

公共记录不改变 Plan、CASE 和设计原件的只读边界。其路径、格式、确认条件和失败处理由对应公共合同拥有，不复制一套 writer，不把一次实施授权扩展成任意记录或配置写入授权。

## Execution Flow

图中公共步骤完整执行所链接合同的分支；这里只规定调用时机、输入与后续去向，不复制或改变公共工具内部规则。任何要求等待或停止的结果都不能继续依赖它的步骤。已有明确决定直接使用，不重复提问。规划缺口或来源实质变化可以在任一步发生，立即进入 Planning Gaps 的停止与重新取证分支，不等到验证结束才处理。所有正常结束或提前结束并交回用户的出口，都先按 Working Tree 处理本次暂存；没有本次暂存则不执行恢复。

```text
调用 Implement
  → 执行二级公共前言，加载本 Skill 使用的公共规则
      ├─ 公共规则要求等待／停止 → 保留实际结果，按对应规则处理
      └─ 可以继续 → 读取历史经验
          ├─ 经验读取失败 → 报错并停止，不当作空历史
          ├─ 无相关有效经验 → 继续，不声称已应用
          └─ 经验相关且核实有效 → 应用于后续工作
  → 入口检查工作区，遵守已有项目规则和用户授权
      ├─ 干净 → 继续
      └─ 有未提交改动 → 展示文件，按已有决定或提问处理
          ├─ 选择提交 → 获准且提交成功、工作区干净后继续
          ├─ 选择暂存 → 获准且暂存成功、工作区干净后继续；暂存内容不计当前进度，结束前恢复
          ├─ 选择退出 → 保留原内容，结束本次
          ├─ 动作被禁止／失败／仍有改动 → 停止，不换选项或绕过 hooks
          └─ 无明确决定 → 等待；无人值守无授权则 BLOCKED
  → 选择需求来源，此时尚未创建或切换分支
      ├─ Plan 选取或读取失败 → 停止，不转成无 Plan
      ├─ 默认目标不符／要求换计划 → 按公共规则选择；不能选择则 BLOCKED
      ├─ 有准确 Plan → 保留准确路径和完整快照，分支变化不重新选择
      └─ 没选 Plan → 按已有决定或提问选择
          ├─ 先 Plan → 结束本次，交回用户
          ├─ 明确直接实施 → 保留直接需求，不造 Plan 或 CASE
          └─ 无法取得明确决定 → 等待；无人值守无授权则 BLOCKED
  → 分支预检，遵守已有项目规则和用户授权
      ├─ 设置损坏、默认分支不明、detached HEAD → 停止生产写入
      ├─ 非保护分支 → 保留当前分支
      └─ 保护分支 → 按 ask／smart 及已有明确决定处理
          ├─ 名称无效、冲突未确认、远端未知 → 不创建或复用
          ├─ 同意创建准确可用名称 → 创建一次
          ├─ 确认复用已有同名分支 → 复用，不重置已有工作
          ├─ 选择留在当前分支且不提交 → 后续实施不提交、不推送
          └─ 选择停止 → 不再操作分支或实施；按出口规则处理本次暂存
  → 按最终分支取得平台与比较基线，不重选 Plan
  → 核对本次需求输入
      ├─ 无 Plan 且已明确直接实施 → 跳过 Plan 专属工程和 CASE 输入
      └─ 有准确 Plan → 阅读完整需求，核对工程证据
          ├─ 明确由 Autoplan 交接但所需最终结果未交付 → 保留已存 CASE 等实际内容，停止相关实施，不当作编排完成
          ├─ Ledger 不可读或损坏 → 停止
          ├─ 最新适用工程记录 issues_open → 停止生产写入，交回工程评审
          ├─ 没有适用记录 → 说明缺失，按已有决定或提问处理
          └─ clean → 核对提交距离与实际内容
              ├─ 证据适用 → 继续
              └─ 可能过期／内容有缺口 → 说明影响，按已有决定或提问处理
          缺失或可能过期时的决定：
              ├─ 先工程评审 → 停止本轮生产写入，交回对应流程
              ├─ 明确仅本轮继续 → 保留限制，不写假的通过记录
              └─ 无法取得明确决定 → 按公共提问规则等待或 BLOCKED
          → 核对同一 Plan 的 CASE
              ├─ 文件存在 → 完整读取；已有链接必须一致；校验结构与批准图关联
              │   ├─ 有效且语义一致 → 作为补充行为约定，不缩减 Plan 范围；文件已存不表示主审或 Autoplan 交接已完成
              │   └─ 校验失败／语义冲突／接口不能提供所需证据 → 停止相关实施，回所属生产者
              ├─ 有引用却无文件／引用错指／文件不可读 → 停止，不视为可选缺失
              └─ 文件和引用都无 → 按已有决定或提问选择
                  ├─ 先补 CASE → 停止相关实施，交回 Case，不在 Implement 执行 BDD 评审
                  ├─ 明确采用经典 TDD → 按完整 Plan 继续
                  └─ 无法取得明确决定 → 等待；无人值守无授权则 BLOCKED
  → 消费本次适用的设计材料
      ├─ 不适用／可选来源正常缺席 → 按需求继续
      ├─ 根系统损坏、选定成品不可读或来源冲突 → 停止相应消费，先解决问题
      ├─ Plan 图片缺失或不可读 → 明示未看过，保留已确认文字要求继续
      └─ 选定 HTML／组件 → 严格读取源码和元数据；业务源码复制／接入留到后面的 TDD 实施单元
          ├─ 不需要包依赖 → 不安装
          └─ 实际需要 Pretext → 现有 installer 处理所属业务包
              ├─ 安装及 lockfile 核对成功 → 保留实际依赖结果，继续核对已有进度
              └─ 未成功 → 报告并停止依赖它的接入，不改设计原件
  → 核对代码结构；按 TDD Contract 的测试命令与设施规则取得项目证据，再核对已有进度：完整 Plan／明确直接需求逐项核对，有 CASE 再核对场景
      ├─ 证据不足 → 按未覆盖处理；用户明确决定的处理如实说明，不伪称已验证
      ├─ CodeGraph 不可用／结果可能过期 → 按公共规则降级并取得实际证据
      ├─ diff 比较基准未知 → 说明未知，用磁盘代码和测试核对，不从头重做
      ├─ 全部已覆盖 → 不重复编码，核对或执行所需验证后进入收尾
      ├─ 部分已覆盖（含 CASE 已通过但 Plan 还有工作）→ 展示剩余内容，确认后只补剩余部分
      └─ 尚未覆盖 → 正常开始实施
  → 编码前读取适用清单和完整 skills/tdd/SKILL.md；测试编写和纯重构均在加载后开始，按 TDD Contract 执行共用规则
      ├─ 清单范围不明 → 按已有规则读全八类；不套 Review 的跳过或并行规则
      ├─ 需要选择库／API／版本 → 执行已有反证规则，不新增外审步骤
      │   ├─ 有疑点 → 展示证据，取得处理决定后再依赖该选择
      │   └─ 文档项目／隐私拒绝／搜索不可用等 → 按公共规则留下真实说明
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
      ├─ 付费／外部等受限验证未获授权 → 等待对应许可，未运行不计通过
      ├─ 本次失败、原因不明或基准未知 → 不放行；处理后重新验证
      ├─ 确认的既有失败 → 按公共规则取得并执行决定
      │   ├─ 现在修复 → 最小修复、重新验证；提交仍受本轮权限约束
      │   ├─ Add → 走既有 failure 待办流程；成功才按其规则继续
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
      │   ├─ /plan 发布用户确认的新 Plan → 严格读取返回的新准确路径，不重扫或继续读旧文件
      │   ├─ 无 Plan 且未交付新 Plan → 重新核对直接需求和用户选定材料，不补造 Plan、工程记录或 CASE
      │   └─ 按实际变化核对所需评审、全部输入和已有进度 → 缺口解决且输入适用才继续；保留仍适用代码，不沿用旧快照或转用旧证据
      └─ 本单元验证完成 → 按已有权限处理本地提交
          ├─ 获准提交且成功 → 继续下一个单元或收尾
          ├─ 未获提交授权／明确禁止 → 保留差异和证据，不擅自提交
          └─ 提交失败 → 停止，不绕过 hooks 或改写历史
  → 收尾自查：逐项列证据、修正适用问题、重跑受影响验证
      ├─ 尚有本次未完成内容／必要验证未运行 → 如实报告停止位置，不宣称完成
      └─ 完整范围及所需验证完成 → 处理本次暂存；提前结束并交回用户时同样处理
          ├─ 没有本次暂存 → 不执行恢复
          ├─ 恢复成功 → 说明恢复的原有改动，不计作本轮已验证内容
          └─ 恢复冲突或失败 → 保留当前内容和暂存，报告并停止，不自动覆盖、删除或重置
  → 按公共门槛处理本轮经验
      ├─ 无值得记录的内容 → 不写，总结中说明
      ├─ 命令报错 → 沿公共规则核实实际保存状态，保留原错误并停止收尾，不自动重写
      └─ 命令成功或无需记录 → 汇报完整覆盖、真实限制、提交与暂存恢复情况
  → 给出 Review 的交接信息，不自动运行 Review、QA 或 Ship
```

## Entry and Repository Safety

### Common Entry

入口使用二级 [Preamble](scripts/resolvers/gen-preamble.md)，完整继承其中的初始化、会话分流、证据、提问、恢复和完成规则。只有公共规则允许继续时才进入依赖它的业务步骤；不另写一套工具失败、无人值守或文字提问退路。涉及过去决定时按已有恢复规则搜索，不因此新增 `PRIOR_DECISIONS` 或独立决定收尾调用。

入口引用 [Prior Learnings](scripts/resolvers/gen-prior-learnings.md)。经验命令失败停止；无相关记录正常继续；相关记录须核实并在本次工作中产生实际作用，才报告已应用。随后依次处理工作区、选择需求来源、处理分支；分支确定后才引用 [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) 取得平台和比较基线，供后续差异与失败归属使用，不自写第二套发现脚本。

### Working Tree

入口使用 `git status --porcelain` 检查实际工作区，在选择需求、创建或切换分支及业务写入前处理。没有未提交改动则继续；有改动时展示相关文件，按已有明确决定或公共提问规则选择 commit／stash／abort，推荐在获准时先提交保存。只执行用户明确选择且已有项目规则允许的动作，不因调用 Implement 默认这些改动属于自己或可以清理。

- 选择提交：提交已展示并获准处理的当前改动，成功且工作区干净后继续；不把这次保存当作改动已验证，也不据此取得后续提交权限。
- 选择暂存：暂存已展示并获准处理的当前改动，成功且工作区干净后继续；暂存内容不参与本轮代码和覆盖核对。本次正常结束或提前结束并交回用户前，恢复本次暂存。
- 选择退出：保留原内容，结束本次，由用户自行处理。
- 所选动作被已有规则禁止、执行失败或处理后仍有未提交改动：报告实际原因并停止，不自动改用另一选项或绕过 hooks。无法取得明确决定时按公共规则等待或 BLOCKED。

只恢复本次暂存，不处理其他暂存。恢复冲突或失败时保留当前内容和未恢复的暂存，报告准确情况，不自动覆盖、删除或重置。恢复的原有改动不计作本轮已验证内容，最终交接须说明这一点。

干净工作区不等于没有实施进度。已提交的分支差异和现有测试仍需完整核对。只读检查可以说明现有进度，但不能借此越过未提交改动的处理或权限决定。

### Mode

在创建或切换分支前，使用 [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) 的 `choose` 确定本次需求来源。显式或上游已交付的准确路径优先；没有路径时才按当时的当前分支执行公共默认选择。不复制发现逻辑，不从工程 QA 清单中选 Plan，不根据文件所在分支猜需求归属。

选中准确 Plan 后保留 `PLAN_FILE` 和完整 `PLAN_SNAPSHOT`，后续分支变化不重新扫描或替换它们。无 Plan 时，用户可以先运行 `/plan`，也可以明确选择按直接需求实施。选择先 Plan 时结束本次，不自动运行完整规划链。无人值守且没有明确直接实施授权时为 `BLOCKED`，不能代替用户选路径。

已选 Plan 读取失败不是无 Plan 出口；需求不相关按公共选择规则处理，不静默换另一份或绕到直接需求路径。上游正式内容改变后的重读按 Planning Gaps 执行，不沿用旧快照。

### Branch

选定 Plan 或明确直接实施后、首次业务代码写入前使用现有 `parax-branch-policy.ts status`。只消费退出 0 或退出 3 所对应的闭集状态 JSON，不直接读取、截取或修补项目设置文件。项目与用户已经明确的限制优先，不重复询问已经决定的事；只有需要新的许可时才按现有分支策略提问。

- 默认分支无法确定或状态数据不可读时，先说明错误，不把当前分支假定为不受保护。
- detached HEAD 需要用户明确处理，不自动创建临时分支。
- 非保护分支继续使用原名称，不因名称不标准而重命名。
- 保护分支按现有 `naming.mode` 执行：`ask` 由用户给完整名称；`smart` 使用已有 suggest 命令，再让用户确认准确结果。
- 用户名称必须经现有 validate 命令核对。名称无效不创建，远端不可确认不声称可用；已有同名分支只有明确获准才复用。
- 创建分支只发生在这次预检中。后续实施不再擅自创建、切换或重命名分支。
- 选择留在当前分支且不提交时，后续实施禁止 commit、push 和创建 PR/MR；后续步骤不能用“完成实施”覆盖这项限制。

分支处理完成后，刷新实际当前分支与权限，再取得比较基线；这些结果供后续代码差异、工程证据适用性和提交使用，不覆盖已选 `PLAN_FILE`。

## Consume the Inputs

### Plan and Engineering

完整阅读当前 Plan 的需求、范围、非目标、约束、验收要求、风险和全部适用评审结果。字段和可选节点的结构有效性由共享 reader 决定，Implement 不另设标题存在检查，不从 REPORT 表格反推完整需求。

工程失败模式使用 `engFailureModes`；需求评审失败模式和其他节点仍按各自实际含义阅读。实施任务使用 `implementationTasks`，但不能把任务列表之外的已确认需求排除在实施范围外。上游已交付阶段文件可用于核对任务来源，不在 Implement 中重做 Autoplan 的阶段选取和聚合。 明确从 Autoplan 接续实施时，核对它实际交付的正式 Plan 和本次所需最终结果；仅 Case 阶段已保存文件而编排仍未交付时，按未完成交接停止相关实施，不从工作稿或历史结果补成完成。用户独立运行 Implement 仍按本 Skill 原有输入规则处理，不新增 Case clean 记录或必跑 Autoplan 的条件。

通过 `parax-review-log.ts read` 取得严格记录及当前 HEAD。Ledger 错误停止；合法空历史按证据缺失处理。选择最近七天内、`plan` 与准确 Plan basename 一致的各类最新记录；存储分支不同不使 Plan 绑定失效，没有 Plan 绑定的记录不算该需求的评审证据。

工程状态按工程合同使用 `clean | issues_open`：

- `clean`：继续核对提交变化和实际评审内容。
- `issues_open`：未解决决定或 critical gap 尚在，先返回工程评审，不开始生产代码。
- 没有适用记录：说明缺少工程证据以及任务、失败模式可能存在的缺口；提议先工程评审或仅本轮明确继续。复用本会话已有明确决定，不写一条假的工程通过或持久风险接受记录。

使用既有 `git rev-list --count <record-commit>..HEAD` 辅助识别过期：大于零时提醒可能过期，零仅表示没有这项提交距离信号；命令失败不是零。存在提交变化、可确认的需求变化或工程内容缺口时，展示具体影响，按已有决定或公共提问规则选择重评或仅本轮继续；选择重评则停止本轮生产写入，无法取得明确决定则等待或按会话规则 BLOCKED。仅凭某个章节缺失不能声称 Plan 在何时被谁改过。允许当前明确继续的分支必须在最终报告保留真实限制。

需求、设计、Case、工程的推荐顺序不是按时间戳比较的额外准入门。前序发生实质变化时，依据实际内容及工程交接约定提示旧工程结论可能过期，不仅因为另一个评审的时间较新就判定工程失效。Implement 自己的未解决工程结论处理保持上述规则。

### CASE

按 [Case Artifact](plan-case-review-doc.md#case-artifact-and-publication) 的固定归属读取独立 CASE，不使用内嵌 CASE，不搜索最新 CASE，不新增 Plan 快照字段或路径占位节。文件与报告引用分别核对：

- 文件与引用都不存在才是正常缺席。
- 文件存在就完整读取并校验；报告尚未收尾不能成为忽略该文件的理由，也不能仅凭文件存在宣称上游交接已完成。
- 已有链接必须指向当前 Plan 的固定 CASE 位置。有引用却无目标、错指其他文件、文件不可读或结构错误都停止相关实施，不能改走“没有 CASE”的分支。

校验调用现有 `parax-case-validate.ts <plan-or-case-body.md>`，正式 Plan 输入的独立文件读取和批准图关联遵守 [Case Preparation](plan-case-review-doc.md#case-preparation-and-independent-review)。独立正文的 `VALID_CASE` 不代表关联已检查；批准图来自所用完整严格 Plan 的 `approvedMockups`，不自行过滤路径或另写解析器。接口不能提供所属合同要求的证据时，报告具体缺口并停止依赖该证据的实施，不宣称通过。

完整 CASE 与完整 Plan 一起指导实施。结构有效不等于场景语义完整，更不等于测试已经存在或执行。图像关联或行为约定与 Plan 冲突时报告准确冲突，交回 Case 或相应规划生产者处理，不选择一份覆盖另一份。

CASE 正常缺席时，有计划路径提议先做 `/plan-case-review` 或明确采用经典 TDD；已有明确选择不重复询问。选择先补 CASE，则停止相关实施并交回 Case，不在 Implement 中执行 BDD 评审；明确采用经典 TDD 才继续。交互中等待决定，无人值守且无授权时 BLOCKED。无 Plan 路径直接使用经典 TDD，不为了实施伪造 Plan 或 CASE。

### Design

设计材料只约束本次实际适用的工作，不成为所有实施的前置条件。

引用现有 [Design System Policy](scripts/resolvers/gen-design-system-policy.md) 的 `consumer` 模式：根 `DESIGN.md` 使用严格 `system check`；Plan 设计节点使用同一快照。正常缺失可以继续，坏文件不可当作缺失。Implement 不把 Plan 提案自动写成根系统，也不更新根系统、设计批准或 Taste；需要这些业务时交回对应设计流程，不增加写入模式。

Plan 批准图以 `approvedMockups` 中的准确路径和文字约束为准。适用图片实际存在时读取；路径缺失或不可读时明确报告 `MISSING_MOCKUP <path>`，继续使用已确认的文字要求，不声称看过缺失图片。文字约束、根系统与本次选择冲突时先明确哪项要求适用，不静默覆盖任何上游产物。

HTML／组件成品仅在用户指定或明确选择准确来源后使用，不自动挑最新成品。使用现有 `finalized read "<exact-design-dir>"` 读取完整源码和元数据，按其中实际记录的 Plan、图片和框架来源核对本次用途；没有来源记录不伪造归属。旧内容不是批准图，也不是运行页面证据。

实际源码需要 Pretext 时，使用现有 `parax-pretext-install.ts install "<existing-target-file-or-owning-package-dir>"` 处理所属业务包，核对其真实结果和 lockfile；未成功时停止依赖它的接入并报告，不把失败当成已经安装。不调用额外的成品依赖命令，不把依赖安装进 ParaX runtime。无该依赖、未选定的成品或独立 HTML 不为此安装包。成品读取及依赖准备完成后，先核对已有进度；尚需执行的业务源码复制／接入留到 [Build and Verify](#build-and-verify)，在完整加载 TDD 后，按适用循环的实现步骤进行，范围限于获准修改的业务文件，不覆盖设计原件。

## Establish Progress

先引用现有 CodeGraph 探测规则，核对相关实现、调用者和依赖；不可用时沿公共退路查找。在这一步按 [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure) 核对项目测试说明、配置、真实测试和实际命令，将取得的证据用于本次进度核对及后续测试。已有设施沿用；情况不明继续核实或询问，确认缺失才进入对应分支。

进度依据是实际代码差异和磁盘上的测试，而不是 Plan 勾选、模型记忆或单独进度文件。

- 能确定 merge-base 时，阅读从该基准到当前工作内容的差异；HEAD 等于基准仅表示没有领先提交，不表示磁盘没有实现。
- 远端和本地基准都无法确定时，明确 diff 未知，阅读实际代码和测试核对覆盖；不能把未知当空、从头覆盖已实现内容。
- 有计划时逐项核对完整 Plan，包括没有写成 CASE 的配置、文件边界和提交要求；有 CASE 时再逐场景核对，不能用场景清单代替 Plan 范围。无 Plan 时逐项核对用户已明确的需求。每项展示 `Scenario / Unit | Test file:line | Evidence | Coverage | Confidence`；不适用测试断言的工作给出实际检查依据，不编造测试位置。
- 覆盖判断是模型对实现和断言的核对，不是机械证明。只有测试文件、函数名或通过计数不足以证明需求被验证。证据不足的项按未覆盖处理，除非用户明确确认相应处理。
- 完整 Plan 或明确直接需求的全部工作及适用 CASE 均已覆盖：不重复编码，核对实际验证结果后再报告完成并交 Review；只有覆盖判断而没有执行证据时，说明仍待验证，继续相应验证流程。部分已覆盖：展示已完成和未完成部分，确认后仅补未完成部分；即使用例都已完成，Plan 中尚未完成的其他要求也列入剩余工作。尚未覆盖：正常开始实施。

## Build and Verify

编码前读取共享 checklists 的实际选择规则，并据任务涉及文件、Plan 范围和非目标选择清单；无 Plan 时使用用户需求对应的修改范围。无法确定时按已有规则读全八类并说明原因。Implement 不读取 Review 专属的 gap-sweep，也不增加独立评审编排。

实际需要选择库、API 或版本时，在依赖该选择之前引用 [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) 的 implement 分支。隐私提问、文档项目、无结果和不可用均按原规则处理并留下真实说明；出现疑点先展示证据并取得决定。这个调用不引入外部评审或新搜索机制。

编码前完整读取 `${PARAX_ROOT}/skills/tdd/SKILL.md`，测试编写和纯重构均在加载后开始。测试命令与设施、RED／GREEN／REFACTOR、纯重构、例外、测试质量及 mock 规则引用 [TDD Contract](tdd-doc.md)；沿用前面已取得的项目证据，不重复猜测命令或搭建设施。本 Skill 按实际输入安排实施：

- 有 CASE 且需要新增或改变行为：用户行为场景使用验收外循环和内部 TDD。先将该场景转为验收测试并实际运行，确认有效 RED 后才执行内部 TDD 实现所需单元；最后重跑该场景的验收测试，验收 GREEN 后才将该场景视为实施完成，未通过仍按本节失败规则处理。验收首次直接通过时按 TDD 合同回到已有进度核对，不补造验收 RED；本轮先完成内部实现再后补验收测试，不算完成此双循环。纯函数、解析器等契约场景使用单循环。场景层级依语义判断，不给 CASE 增加字段或强制 Gherkin 运行器。
- Plan 要求但未写成 CASE 的工作仍须实施；无 CASE 时同样按完整已确认需求执行。新增或改变行为的逻辑单元按 [Test First Cycle](tdd-doc.md#test-first-cycle) 使用经典 TDD；配置、文件边界和提交要求按已确认需求执行和检查，不为了凑场景改写 CASE。设施缺失和例外按 TDD 合同取得对应决定，实施许可不代替这些许可。

选定 HTML／组件的业务源码复制和接入属于上述实施单元，只处理进度核对后仍需完成且获准的部分。在适用循环的实现步骤使用前面已读取的成品及核实的依赖结果，沿用已有安装结果，保护用户有效改动和设计原件。

本次新增或改变的代码覆盖已确认的正常、边界和失败行为。保护用户已有工作；TDD 对本轮试写代码的处理不授权删除他人或既有业务代码。实施中不降低断言、删掉失败测试或绕过验证来制造通过。

TDD 的 RED 与执行错误区分引用 [Test First Cycle](tdd-doc.md#test-first-cycle)；预期 RED 不作为已完成单元的最终失败。每个实施单元仍运行需求的验证命令及受影响测试。失败归属直接引用 [Test Failure Triage](scripts/resolvers/gen-test-failure-triage.md)：本次失败须处理，原因不明不归为既有，真正既有且用户明确延期的失败如实保留；不把有失败的测试输出称为全绿。付费、外部操作及其他受限测试先取得对应授权，未运行不记为通过，不自动重试碰运气。

本地提交只在已有明确权限内执行。允许提交时按完整逻辑单元组织可验证提交，本次失败未处理不能提交；提交失败停在实际错误，不绕过 hooks 或改写历史。禁止提交的分支保留业务差异和验证证据，不通过提交来绕过该限制。本 Skill 不推送。

## Planning Gaps

先区分代码偏差和规划问题：需求与方案仍然正确，只是代码不符合时，在实施范围内修正代码和测试，不通过改 Plan 迁就错误实现；实施遇到需求、方案或上游约定的问题时，停止受影响的生产修改，报告证据、影响和原停点，不把未决定的业务塞进代码。上游已经交付修改结果或用户已明确调整直接需求时，直接进入下述输入核对，不重复调用。

| Problem | Owning workflow | Implement action |
|---|---|---|
| 直接需求已不足以约束工作 | `/plan` | 说明需要明确的需求，提议运行 Plan；沿用已知资料与决定，不自行扩展 |
| Plan 需求、方向或范围错误 | `/plan-review` 或 `/plan`，以及受影响评审 | 需求评审沿既有需求重梳规则修订同一 Plan；用户选择重新运行 `/plan` 时，由 Plan 发布确认后的新文件。按实际交付重新核对工程和 CASE，不强制补跑所有可选阶段 |
| 工程约束、失败模式或任务错误 | `/plan-eng-review` | 交回工程；已有 CASE 受到影响才由 Case 生产者处理，不因为缺 CASE 强制补做 |
| Plan 正确但 CASE 错或缺行为 | `/plan-case-review` | 由 Case 更新独立产物，不在 Implement 修改 BDD |
| 已批准设计需要改变 | 对应设计流程 | 明确变化，回生产者处理，不伪造新批准或覆盖设计原件 |
| 公共 reader／命令不能提供合同接口 | 该公共能力或产物生产者 | 报准确缺口和受影响读取，不新造备用字段、解析器或命令 |

需要所选上游处理时，沿公共提问规则提供“现在运行对应 Skill，完成后返回”和“先停下，稍后处理”两个选择；已有明确执行决定直接沿用，不重复询问。只调用选定的已有入口，不自动串行运行整条规划链。选择稍后处理或不能取得明确决定时，保留现有代码、测试和实际产物，停止相关实施或按公共规则等待；不重复提议，也不把拒绝重梳当作规划缺口已解决。入口没有 Plan 时的选择仍按 Mode，不把正常缺少可选材料改成规划错误。

选择现在运行时，在同一会话读取所选 Skill 的完整文件及其要求的 Section，传入当前问题、准确 Plan（如有）、相关证据和已有进度，保留 Implement 的停点。跳过本会话已执行的公共前言，业务步骤及其确认、发布、严格回读和必要记录仍由该上游按自己的合同完成；不复制 gstack 的通用跳过清单，不省略 ParaX 生产者拥有的发布和记录。内联运行 `/plan` 时沿既有做法跳过其 Phase 6: Handoff，返回 Implement；运行 `/plan-review` 时，需求重梳继续由该入口自己的规则处理，不把其专用生成器直接加给 Implement，也不让 Implement 接管 Plan 修订。所有授权仍按公共与上游合同处理，实施许可不代替上游所需许可。

Skill 或必需 Section 不可读取、用户取消、业务执行失败、所需正式结果未交付，或原缺口仍未解决时，说明实际结果，保留现有工作和已经成功的产物，停止相关实施；不伪称回滚，也不自动恢复代码写入。上游允许的可选步骤缺失按其合同说明限制，不把一次可选复核不可用擅自扩大成整个上游失败。公共接口缺口只报告并停止依赖它的实施，不因此获准修改公共构建或另造接口。

上游返回后，按实际变化与所属合同处理受影响的评审，再返回输入核对步骤。有 Plan 时先确认实际交付的准确路径：评审修订原文件就严格重读原 `PLAN_FILE`；`/plan` 发布用户确认的新文件就使用返回的新路径，不按当前分支重扫、不从 `Supersedes` 代选，也不继续锁定旧文件。重新取得该 Plan 的完整快照，并按其准确身份核对 CASE、设计和工程证据；新 Plan 没有相应产物或记录时走各自原有缺失分支，不把旧 Plan 的产物和通过结论自动转给新 Plan。无 Plan 且没有新 Plan 交付时，只重新核对明确直接需求与用户选定的适用材料，不因恢复而要求补 Plan、工程记录或 CASE。只有相关缺口已处理、输入重新适用时才恢复。重新核对完整范围与实际进度，保留仍适用的代码和测试，不继续实现已取消的要求，不重做仍有效的工作，也不绕过工作区和权限规则。

## Completion and Handoff

完成状态按公共规则报告，不以代码已写、材料已读或用户接受限制冒充实际验证通过。结束前逐份重读本次实际加载的清单，执行两遍核查：第一遍列出与需求和修改文件直接有关的具体检查项及证据；第二遍修正适用问题，重跑受影响测试和需求验证。只写某份清单 PASS、不列检查项和依据，不算完成。重复代码、配置或跨行模式检查覆盖完整修改文件，不只看新增行；不为凑 PASS 添加无关设施或行为。

完成汇报包含：

1. 准确 Plan／直接需求、适用 CASE 和选定设计来源。
2. 完整 Plan 或明确直接需求的每项工作，以及适用 CASE 场景的实现位置、适用测试或检查依据和实际验证结果。
3. 工程证据缺失、用户明确接受的既有失败、缺失图片、未运行验证及其他真实限制。
4. 本次改动、实际提交号或明确的“未提交”，以及停止时的首个未完成单元；入口已有改动的处理和本次暂存是否恢复，不能混为本轮已验证成果。
5. 下一步 `/parax:review`；它同样可以检查无 Plan 的实施，但不因此宣称规划或发布准入已完成。

实施完成取决于完整 Plan 或明确直接需求的全部工作及所需验证是否完成，不只看 CASE 用例是否通过。禁止提交不授权虚报“全部提交”；未提交时如实交付工作区差异和证据。正常结束或提前结束并交回用户前，按 Working Tree 恢复本次暂存；恢复冲突或失败须明确报告并停止，不声称工作区已恢复。必要工作或验证尚未完成时，使用公共 Completion Status 如实报告，不把已写测试当作已执行证明。

最终汇报和交接前，按 [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) 与公共完成规则处理本轮有价值的经验；没有则不写并在总结中说明，写入失败则报告并停止收尾。公共提问触发的决定记录在该问题处理时执行，测试失败待办在用户选 Add 后执行，不挪到最后一起补写；成功或失败都按所属规则如实报告。不中途补建进度文件，不写 Implement 专用 Review Log，不自动运行 Review、QA 或 Ship。

## Branch Table

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 公共入口继续／等待／停止 | 完整执行原会话分支 | 二级前言及其独立合同 | 不自行改写提问、恢复、配置或完成规则 |
| 经验失败／无相关内容／有效 | 停止／继续／核实并应用 | Prior Learnings；预检一次 | 不把错误当空、不把读到当应用 |
| 工作区干净 | 继续选择需求来源 | 入口 git status --porcelain | 不把干净误当没有已有进度 |
| 工作区有改动，选择提交／暂存 | 按明确选择及实际权限处理；成功且干净后继续 | 保存已展示并获准处理的改动；暂存内容不计当前进度 | 不自动操作，不视为已有改动已验证，不取得后续提交权限 |
| 工作区选择退出／无明确决定 | 保留原内容并结束／等待或 BLOCKED | 现有提问与会话规则 | 不创建或切换分支，不清理改动 |
| 工作区动作被禁止／失败／仍有改动 | 报告并停止 | 保留实际结果，不另选动作 | 不绕过 hooks、覆盖或删除原内容 |
| 显式／继承／默认 Plan | 创建或切换分支前按公共优先级选择 | 现有 choose 与完整 reader | 准确路径、目标与完整快照；分支变化不重选 |
| Plan 读取失败／目标不符 | 停止／按选择合同交互 | 不换计划掩盖读取错误 | 无法选择则 BLOCKED；坏 Plan 不转成无 Plan |
| 无 Plan，先规划／直接实施／无决定 | 结束并交回用户／直接实施／等待或 BLOCKED | 沿已有决定或公共提问规则 | 直接实施跳过 Plan 专属工程、CASE 输入，不造材料 |
| 分支设置坏／默认分支未知／detached | 停止生产修改 | 现有 status；报告实际原因 | 不创建分支、不猜保护状态；不与 diff 基准未知混淆 |
| 已有明确分支约束／非保护分支 | 遵守已有决定／保留原分支 | 预检后更新实际分支与权限，不重选 Plan | 不重复确认、不擅自 switch 或 rename |
| 保护分支 ask／smart | 沿已配置策略取得必要决定 | 现有 suggest／validate 与用户确认 | 准确名称、远端结果与碰撞处理 |
| 名称无效／冲突未确认／远端未知 | 不创建或复用 | 显示实际问题 | 未知不当可用 |
| 同意创建／确认复用 | 创建一次／使用准确已有分支 | 已获准的 Git 操作；之后按最终分支取得比较基线 | 不重置已有工作，不覆盖已选 Plan 路径 |
| 留在当前分支不提交／停止 | 保留后续实施限制／结束 | 执行已有明确选择 | 后续不 commit／push／PR |
| 分支处理完成 | 按最终分支取得平台与比较基线 | Base Branch Detect | 后续 diff 和失败归属使用此结果，不沿用换分支前的基线，不重选 Plan |
| Ledger 错误／合法空历史 | 停止／按缺证据处理 | 严格 read | 不使用部分 stdout |
| 最新适用工程 clean／issues_open | 核对适用性／回工程处理 | 同 Plan、七天内最新适用记录 | 不以其他评审、旧状态或错误归属代替工程结论 |
| 工程证据缺失／可能过期／内容缺口 | 说明影响，先评审或仅本轮明确继续 | 提交距离、真实内容、公共提问 | 命令失败不是零距离；不虚构修改历史或通过记录 |
| 工程问题选择重评／本轮继续／无决定 | 停止生产写入／带限制继续／等待或 BLOCKED | 复用已有明确决定 | 不按评审时间先后另设顺序门禁 |
| CASE 文件存在 | 完整读取并核对已有引用、结构、图像与行为 | 准确 Plan 归属及已有校验 | 不因报告未收尾忽略文件，不以 VALID_CASE 代替关联或语义证据 |
| Autoplan 所需最终交付未完成 | 不以中途已存 CASE 认定整轮完成 | 核对正式 Plan、实际交接结果与未完成事项，停止相关实施 | 已存文件仍读取，不改为缺席；独立 Implement 不增 Case clean 或 Autoplan 必跑门槛 |
| CASE 引用错／目标丢失／不可读／校验或语义冲突 | 停止相关实施，回所属生产者 | 报准确文件与问题 | 不当正常缺席，不换目标、不自行改 CASE |
| CASE 文件和引用都无 | 先补 Case／经典 TDD／等待或 BLOCKED | 用户选择先补则停止相关实施；已有经典 TDD 决定不重问 | 不强制所有任务都补 CASE，不在 Implement 执行 BDD 评审 |
| 设计不适用／可选来源正常缺席 | 按需求继续 | 只消费本次适用来源 | 不把设计材料设成全部实施的前置条件 |
| 根系统损坏／选定成品不可读／来源冲突 | 停止相应消费，先解决 | consumer、准确成品 reader 及实际来源 | 不改根 DESIGN，不造批准，不静默替换来源 |
| Plan 图片缺失或不可读 | 明示未完成读图，按确认文字继续 | 实际准确路径与 MISSING_MOCKUP | 不声称看过、视觉通过或取得新批准 |
| HTML 未选／已选 | 无输入／严格读完整成品，实际复制／接入留到 Build and Verify | finalized read；不挑最新；进度核对及完整 TDD 加载后，在适用循环的实现步骤处理尚未完成部分 | 不覆盖成品原件或元数据，保护用户有效改动 |
| 成品无需依赖／需要 Pretext | 不安装／使用现有 installer | 所属业务包、真实结果与 lockfile | 失败停止依赖它的接入，不装进 ParaX runtime |
| CodeGraph 可用／可能过期／不可用 | 使用／核实／按公共顺序降级 | CodeGraph Probe | 关键结论有当前仓库证据，不新建索引机制 |
| diff 比较基准未知 | 说明未知并核对磁盘证据 | 实际代码与测试 | 不当成空、不从头重做；不同于默认分支未知 |
| 全部／部分／没有覆盖 | 验证后收尾／确认后补剩余／开始 | 逐项核对完整 Plan 或明确直接需求，有 CASE 再核对场景 | 用例通过仍须查其余工作；不把文件、函数名或通过计数当完整覆盖证明 |
| 编码清单范围明确／不明 | 按范围读取／读全八类 | 共享 checklists 的编写规则 | 不借 Review 的小差异、命中率或并行规则跳过 |
| 需要库、API 或版本选择 | 使用已有 implement 反证规则 | 依赖该选择前执行 | 疑点先处理；无结果、拒绝与不可用如实说明，不新增外审 |
| 行为变化／纯重构 | 按 TDD 对应分支实施 | [TDD Contract](tdd-doc.md)；编码前完整读取运行时规则，纯重构同样适用 | 区分预期 RED、执行错误与最终验证失败 |
| CASE 场景／未写成 CASE 的工作（含无 CASE） | 新增或改变行为的 CASE 按层级选择验收双循环或单循环；其余工作按需求实施 | 用户行为先验收 RED，再内部 TDD，验收 GREEN 后才完成；首次通过或执行故障按 TDD 分流，后补验收不算完整双循环；配置、文件边界和提交要求按需求检查 | 不漏 Plan 要求，不加场景字段或执行器，不擅自豁免 TDD 例外确认 |
| 已有测试设施 | 沿用，不另搭一套 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure)；进度核对时取得证据，后续沿用 | 源码旁或源码内测试不因缺少测试脚本或指定目录而被漏掉 |
| 测试设施情况不明 | 继续核实或询问 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure) 的未确认分支 | 未确认不等于没有，不猜命令运行 |
| 确认没有测试设施／TDD 例外 | 按 TDD 对应分支取得决定或停止相关动作 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure)、[Pure Refactoring and Exceptions](tdd-doc.md#pure-refactoring-and-exceptions)；使用本轮已确认范围和决定 | 不自动搭设施、不把未执行检查伪称 TDD |
| 受限验证未获授权 | 等待对应许可，不擅自运行 | 已有权限与公共完成规则 | 未运行不计通过，不自动重试碰运气 |
| 本次失败／原因不明／归属基准未知 | 不放行，处理后验证 | Test Failure Triage | 不归为既有问题绕过 |
| 既有失败选择 Fix／Add／Skip | 修复验证／原 failure 待办流程／说明后继续 | 按原确认、写入和失败规则 | 提交受本轮权限约束；Add 成功才按规则继续，Skip 不写 |
| 代码偏离仍正确的需求 | 修正代码和测试，不改方案迁就代码 | 在已确认实施范围内处理 | 不把普通代码修复变成重新规划 |
| 规划缺口尚需上游处理 | 停止相关实施，说明问题、影响与原停点 | 按问题提议现有 Plan／需求评审、工程、Case 或设计流程；现在运行或稍后处理 | 不自动跑全链，不增加入口或生成器，不把可选材料正常缺席当规划错误 |
| 选择现在运行上游 | 执行所选 Skill 后返回 | 同会话读取完整 Skill 与必要 Section，沿用已知证据与准确目标；跳过已执行前言；Plan 跳过 Phase 6: Handoff | 上游保留自己的确认、发布、回读和记录；Implement 不接管修订，不照搬其他流程的跳过清单 |
| 选择稍后处理／不能取得决定 | 保留现有工作，停止相关实施或等待 | 沿公共提问规则；明确决定不重问，拒绝后不重复提议 | 拒绝处理不等于缺口解决，不自动清理、提交或回滚代码 |
| 上游不可读取／取消／业务失败／所需结果未交付／缺口未解决 | 报告实际结果并停止相关实施 | 保留现有代码、测试和成功产物；可选步骤的不可用沿上游原规则处理 | 不伪称成功或回滚，不自动继续；实施许可不代替上游授权 |
| 上游已交付／直接需求已明确变更 | 不重复调用，返回输入核对 | 按实际变化与所属合同处理受影响评审，重新核对完整输入及进度 | 缺口解决且输入适用才恢复；保留仍适用代码，不重做有效工作或继续已取消工作 |
| 公共接口缺口 | 报准确缺口，停止依赖它的实施 | 交由对应能力或产物生产者处理 | 不因回调获得公共构建修改权限，不新造字段、解析器或命令 |
| 评审原地修订／重新发布 Plan | 重读原准确路径／采用返回的新准确路径 | 严格读取完整快照，按该 Plan 核对 CASE、设计和工程证据 | 不重扫、不锁旧文件，不把旧 Plan 的产物和通过结论转给新 Plan |
| 无 Plan 且未交付新 Plan 的来源变化 | 重新核对直接需求及用户选定材料 | 按原有无 Plan 输入规则恢复 | 不因恢复要求补 Plan、工程记录或 CASE |
| 提交获准且成功／无授权或禁止／失败 | 继续／保留差异／停止 | 现有 Git 与 hooks | 不绕过权限，不推送、不改写历史 |
| 自查发现问题／必要工作或验证未完成 | 修正并验证／报告停止位置 | 两遍核查与实际测试 | 不用局部通过代替全部范围 |
| 公共决定写入触发／未触发 | 按原提问规则写／不新增写入 | 该问题处理时执行 | 只记录实际选择，失败不称保存成功 |
| Learning 无内容／成功／失败 | 不写并说明／保留实际结果／停止收尾 | Capture Learnings 与公共完成规则 | 不凑记录，不把失败当成功 |
| 没有本次暂存／恢复成功／恢复失败 | 不恢复／说明原有改动／报告并停止 | 正常结束或提前结束并交回用户前，仅恢复本次暂存 | 不处理其他暂存；冲突或失败保留内容，不自动覆盖、删除或重置，不把原有改动算作本轮验证成果 |
| 范围与验证完成／提前停止 | 准确状态和 Review 交接／准确恢复位置 | 完整需求覆盖、限制、提交及暂存恢复情况 | 不新增持久产物，不自动运行下游 |

## Existing Capabilities

直接占位仅使用下表已有能力。公共规则的内容、内部命令、模式及宿主差异仍由独立合同拥有；本 Skill 只规定使用位置和结果消费，不因复用而新增公共实现。

| Existing capability | Invocation point | Contract |
|---|---|---|
| `PREAMBLE`，二级 | 入口完整初始化与公共规则 | [Preamble](scripts/resolvers/gen-preamble.md) |
| `TEST_FAILURE_TRIAGE` | 加载规则；实施验证失败时执行分类和既有处理 | [Test Failure Triage](scripts/resolvers/gen-test-failure-triage.md) |
| `PRIOR_LEARNINGS` | 预检读取一次，核实后用于当前工作；失败停止 | [Prior Learnings](scripts/resolvers/gen-prior-learnings.md) |
| `BASE_BRANCH_DETECT` | 分支确定后取得平台和比较基线，供差异与失败归属使用 | [Base Branch Detect](scripts/resolvers/gen-base-branch-detect.md) |
| `PLAN_SELECTION_POLICY:choose` | 创建或切换分支前选定准确 Plan 并保留路径，或进入明确的无 Plan 分流 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md) |
| `DESIGN_SYSTEM_POLICY:consumer` | 适用设计材料的严格只读消费 | [Design System Policy](scripts/resolvers/gen-design-system-policy.md) |
| `CODEGRAPH_PROBE` | 核对已有进度和写代码前，取得当前仓库证据 | [CodeGraph Probe](scripts/resolvers/gen-codegraph-probe.md) |
| `ANTI_SHORTCUT` | 约束覆盖判断、编码、测试与完成报告 | [Anti Shortcut](scripts/resolvers/gen-anti-shortcut.md) |
| `COUNTER_EVIDENCE` | 实际选择库、API 或版本并准备依赖该选择前 | [Counter Evidence](scripts/resolvers/gen-counter-evidence.md) |
| `CAPTURE_LEARNINGS` | 最终汇报和交接前，按门槛保存本轮有效经验 | [Capture Learnings](scripts/resolvers/gen-capture-learnings.md) |

### Preamble Rules

下表明确本 Skill 使用的公共分支，不是重写前言，也不表示删掉未单独列出的其他前言节；完整内容与顺序仍由 Preamble 组装。

| Shared rule | Implement use | Contract |
|---|---|---|
| 提问格式、工具失败与无人值守 | 所有确需用户决定的地方；已有明确决定不重问，不能取得许可时不代选 | [Ask User Format](scripts/resolvers/preamble/gen-ask-user-format.md) |
| 中断恢复与过去决定 | 仅当前工作不清楚时检查既有恢复信息；问题涉及过去决定时搜索 | [Context Recovery](scripts/resolvers/preamble/gen-context-recovery.md) |
| 完成状态与经验回顾 | 实际执行证据决定完成状态；Implement 不写 Plan 报告，不执行规划评审页脚门禁 | [Completion Status](scripts/resolvers/preamble/gen-completion-status.md) |
| 项目身份与证据规则 | 公共项目路径和来源分级；不另造 slug、来源记录或证据标准 | [Slug Setup](scripts/resolvers/preamble/gen-slug-setup.md)、[Search Before Building](scripts/resolvers/preamble/gen-search-before-building.md) |

### Indirect Calls

| Caller | Existing shared rule | Boundary |
|---|---|---|
| checklists Skill | `CHECKLIST_SELECTION`；[Checklist Selection](scripts/resolvers/gen-review-parallel-checklists.md) | 只使用编写阶段选择；不在 Implement 重复注入，不调用 Review／Ship 的派发流程 |
| checklists 和 TDD Skill | `MAKE_AI_SPEAK_LIKE_A_HUMAN`；[Natural Expression](scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.md) | 保留这两个既有 Skill 自己的规则，不额外给它们加前言或新生成器 |
| `TEST_FAILURE_TRIAGE` | `TODOS_POLICY:failure`；[TODO Policy](scripts/resolvers/gen-todos-policy.md) | 真实既有失败且用户选 Add 后才执行；不新增入口 TODO 读取或通用 add 占位 |
| 公共提问与恢复规则 | 既有决定 write／search | 使用原有条件和字段，不新增独立 `PRIOR_DECISIONS`／`CAPTURE_DECISIONS` 阶段 |

### Build and Host

模板替换、注册表、前言等级、宿主产物、调用名和安装路径分别引用 [Skill Build](scripts/gen-skill-docs.md)、[Host Config](scripts/host-config.md)、[Host Documents](scripts/host-docs.md)。Claude 与 Codex 使用同一模板源，由公共构建处理宿主差异；不手改生成的 Skill，不新增 Implement 构建器、分段清单或宿主分支。

Plan、工程、Case 和设计的生产者继续拥有其 schema、写入、批准与错误规则。任务与设计交接引用的公共合同只提供已有产物接口，不表示 Implement 要运行任务发布、聚合、图片生成或成品发布流程。

## Workflow Handoffs

| Producer or consumer | Published input or handoff | Implement responsibility | Missing or changed content |
|---|---|---|---|
| Plan | 准确正式 Plan 的完整快照 | 读取全部已确认需求；不写基础节点或勾任务 | 没选 Plan 可明确直接实施；选定 Plan 坏了则停止；重新发布新 Plan 后按新准确路径重新核对输入 |
| Plan Review | 同一 Plan 的范围、需求失败模式、任务与真实评审结果 | 阅读完整正文，需求失败模式不冒充工程失败模式 | 不要求它必须先运行；实质变化按实际影响核对工程和 CASE |
| Plan Design Review | 同一 Plan 的设计文字与当前 Approved Mockups | 使用准确引用，适用时读实际图，不换成目录最新批准 | 设计不是通用前置；缺图明示限制，已取消范围不得自行加回 |
| Design Consultation | 最终确认后的根 DESIGN.md，或同一 Plan 的设计提案和方向 | 按实际发布目标读取，不把 Plan 提案自动写成根系统 | 正常缺席可继续；损坏或来源冲突先处理 |
| Design Shotgun | 获准写回 Plan 的图片引用，或用户明确选定的实际设计来源 | 不把 Board 选择、Taste 或目录批准自动当成 Plan 引用 | 未交付或未选定的材料不强制读取，不代为写回 |
| Plan Case Review | 准确 Plan 对应的独立 CASE 及已有报告链接 | 完整行为约定进入真实测试，不替代完整 Plan 范围；不消费内嵌 CASE | 文件与引用都无才缺席；坏引用、丢目标和冲突停止相关实施 |
| Plan Eng Review | 同一 Plan 的工程内容、engFailureModes、任务和实际 Ledger 结论 | 按实际范围与状态实施，缺少证据不伪造通过 | 按工程证据分支处理；QA 清单不设为 Implement 前置 |
| Autoplan | 最终已发布的同一 Plan、CASE、准确阶段任务及限制 | 消费正式结果，不重选任务阶段、不重新发布聚合 | 不以工作稿、中途保存的 CASE 或历史文件冒充本轮最终交付；所需结果未交付停止相关实施，独立调用不增加 Case clean 门槛 |
| Design HTML | 用户明确选定的成品源码和严格元数据 | 只把所需内容接入业务项目；实际依赖归业务包 | 不要求先生成成品，不自动挑最新，不覆盖设计原件 |
| Design Review | 已有业务代码和实际验证限制 | 纳入进度核对；设计分数、报告和截图不等于代码测试通过 | 不把运行过设计审查设为实施条件；已有改动仍受工作区保护 |
| Review | 需求来源、适用材料、真实代码差异、逐项验证和限制 | 给出交接信息，不自动运行，不代替其准入判断 | 无 Plan 时交明确直接需求；未提交时如实交工作区差异 |
| QA／Ship | 各自所属阶段的输入和授权 | 不由 Implement 预先运行或补造其结果 | 不把实施完成、规划完成或设计结果当成发布许可 |

上游的“下一步可实施”是交接建议，不替代本 Skill 的工程证据、输入完整性、工作区和用户权限检查。中途发现规划缺口时按 Planning Gaps 取得调用决定，由对应上游处理后返回；上游已经交付变化时直接重新核对输入。不增加全链自动重跑或跨产物回滚，不把原停点当作可以跳过输入和进度核对的依据。

## Reference Alignment

下面只引用对应职责的实现，不把整份旧文件整体认定为正确。产物格式、状态、调用时机和完成条件以所属合同为准；旧测试锁定了某段文字，不构成保留该行为的依据。

| Mechanism | Reference evidence | Implement rule and allowed difference |
|---|---|---|
| 规划、实施、审查、交付分工 | gstack `README.md:70–78,195–215` | 实施位于规划与审查交付之间；独立 Implement 入口及既有双模式是用户要求的业务，不把 Ship 整段搬进来 |
| 读取完整分支差异 | gstack `review/SKILL.md.tmpl:73–86` | 已提交与未提交内容不混淆；准确基准失败按 ParaX 既有规则说明未知 |
| 先读实际清单再判断 | gstack `review/SKILL.md.tmpl:53–57,129–143` | 实施使用 ParaX 已有写代码清单，与 Review 共用规则，不复制其评审专属流程 |
| 未提交工作须保护 | gstack `qa/SKILL.md.tmpl:75–91`、`design-review/SKILL.md.tmpl:61–77`；[Design Review](design-review-doc.md#review-5-4) 的 Setup 工作树规则 | 入口先检查，按明确选择和实际权限执行 commit／stash／abort；暂存结束后恢复，失败保留并报告；不搬入其逐问题修复或发布业务 |
| 提交、推送和发布职责 | gstack `ship/SKILL.md.tmpl:6–8,94–96` | Implement 不执行 Ship；分支及提交遵守已有明确权限，推送与发布不从实施权限推导 |
| 独立 CASE、工程节点、设计产物 | 本文件 Contract Relations 中的 ParaX 生产者合同 | 用户要求的业务和既有 TS 产物读写；完整按生产者接口接线，不自造字段或身份 |
| 完整需求与 CASE 的范围 | [Test Coverage Audit](plan-eng-review-doc.md#7-test-coverage-audit) 的完整 Plan 测试覆盖要求；[Case Inputs](plan-case-review-doc.md#upstream-consumption) | 先逐项核对完整 Plan，再核对适用 CASE；配置、文件边界与提交要求不因未写成 BDD 而遗漏 |
| Plan 选择与上游修订 | [Plan Selection Policy](scripts/resolvers/gen-plan-selection-policy.md)、[Formal Plan](plan-doc.md#formal-plan)、[Engineering Inputs](plan-eng-review-doc.md):317–322 | 分支变化前选定并保留准确路径；区分原地修订与新发布文件，重新核对实际交付的完整输入 |
| 经确认调用上游并返回 | gstack `plan-ceo-review/SKILL.md.tmpl:163–179`、`scripts/resolvers/composition.ts:40–47`；[Prerequisite Offer](scripts/resolvers/gen-benefits-from.md):14–23 | 复用提议、读取已有 Skill、完成后返回的做法；只借调用方式，不给 Implement 新增通用调用器或缺 Plan 占位。生产者的发布和记录按 ParaX 合同保留；规划缺口未解决仍按本 Skill 原停止规则处理 |
| 同一 Plan 重梳与独立 Plan 发布 | [Plan Review](plan-review-doc.md#phase-2-foundation-analysis)；[Requirement Clarification](scripts/resolvers/gen-plan-review-requirement-clarification.md):49–78；[Formal Plan](plan-doc.md#formal-plan) | 需求评审调用 Plan 梳理后修订同一目标；独立 Plan 发布新文件。Implement 只交付问题并消费实际返回，不挪用需求评审的写入权限，也不自行新增重梳流程 |
| 分支状态、名称和远端碰撞 | 用户确认的分支策略；ParaX `bin/parax-branch-policy.ts:301–380`、`lib/branch-policy.ts:96–102,184–234` | 复用现有 status／suggest／validate 和闭集结果；不重写命名器，不把建议名称当作创建授权 |
| 同一 Plan 的跨分支工程记录 | ParaX `bin/parax-review-log.ts:526–538,2433–2445`；[Plan Eng Review](plan-eng-review-doc.md) | 保留当前分支普通记录与跨分支 Plan 绑定记录的读取；消费状态与适用条件以工程合同为准 |
| 差异基准与已有进度 | ParaX `skills/implement/SKILL.md.tmpl:278–287` | 沿用远端 merge-base、本地 merge-base、未知三种结果；覆盖对象仍是完整需求，不因 CASE 或空 diff 缩小范围 |
| 完整 TDD 的加载与宿主路径 | ParaX `skills/implement/SKILL.md.tmpl:329–330`、`scripts/gen-skill-docs.ts:356–409` | 编码前完整读取 TDD，包含测试编写和纯重构；由现有公共构建改写宿主路径，不复制一份 TDD 散文或另建宿主实现 |
| TDD 核心、纯重构及例外 | [TDD Contract](tdd-doc.md#sources-and-alignment) | 共用规则及来源归 TDD；Implement 完整加载并用于实际实施，CASE 循环选择、需求覆盖和授权仍归本入口 |
| 测试设施核实与缺失分流 | [Test Command and Infrastructure](tdd-doc.md#test-command-and-infrastructure) | 在进度核对时取得实际项目证据；编码前完整加载 TDD，包含测试编写和纯重构，沿用已有命令和确认结果 |
| Mock 与测试辅助代码 | [Test Quality and Doubles](tdd-doc.md#test-quality-and-doubles) | 按 TDD 合同实际读取既有反模式说明，核对本次测试和辅助代码 |
| 共享编码清单与结束核查 | 用户确认的编写清单；ParaX `skills/checklists/SKILL.md.tmpl:20–56`、`skills/implement/SKILL.md.tmpl:315–327,362–372`；gstack `review/SKILL.md.tmpl:129–143,203–217` | 保留按修改范围选择、实际读取、列检查依据、修正并重测的步骤；不搬入 Review 专属清单或评审编排 |
| 固定依赖的包定位与安装参数 | gstack `design-html/SKILL.md.tmpl:248–256`；ParaX `bin/parax-pretext-install.ts:23–27,35–76` | 沿用所属业务包定位和四种包管理器的固定版本参数；安装结果仍须按 Design 的真实依赖与 lockfile 要求核对，不把整份安装器当作已验证结论 |
| 公共前言与生成器 | 本文件 Existing Capabilities；前序 Skill 的公共合同边界 | 共用 ParaX 已定动态工具，只核对本 Skill 的调用位置、参数与结果消费，不重新与 gstack 对齐内部实现 |

## Verification

验证本 Skill 的入口、实际读写消费、编码顺序、失败出口和交接，不借此运行或改造全部规划、QA、Review、Ship 流程。

- 先读 gstack 同类型测试，再复用本项目已有 Implement、TDD、设计消费者和工程证据测试。没有同名业务测试时按散文、脚本、CLI 和真实模型行为分别选方法，不按测试名字推断覆盖。
- 免费验证覆盖两个入口、分支状态、坏 Plan／Ledger／CASE、工程状态、可选产物缺失、准确来源、差异基准、已有进度、清单选择、[TDD Contract](tdd-doc.md) 的消费分支（已有测试但无测试脚本或指定目录、源码内测试、设施情况不明、确认无设施及获准例外）、提交权限及下游交接。CASE 区分文件与引用均无、文件存在而报告未收尾、有引用但目标丢失、错指与校验失败；公共调用核对直接引用和间接调用的位置、输入、返回及失败出口。所有 CLI 参数和 reader 返回均以真实接口为准。 Autoplan 中途已存 CASE 但所需最终结果未交付时停止相关实施；明确独立调用仍按自身输入和工程规则，不增加 Case clean 前置。
- 场景核对须包含：CASE 用例已通过但 Plan 仍有未完成工作；无 CASE 时完整需求仍实施；默认 Plan 选定后创建或切换分支仍沿用原准确路径，比较基线按最终分支取得；规划缺口的现在运行／稍后处理、读取失败、取消、业务失败、未交付所需结果和成功返回；上游已交付时不重复调用；需求评审重梳仍由原入口拥有，评审原地修订与 `/plan` 发布新文件分别重读正确输入，无 Plan 的材料变化仍走直接需求路径；工作区提交、暂存、退出、授权限制、动作失败及结束恢复，不把恢复的原有改动当成本轮验证成果。
- 付费验证须单独获准，覆盖最短完整实施路径及必要失败分支，核对真实读取、测试红绿顺序、写入边界、实际命令结果和提问。模型返回一个表示“应该这样做”的 JSON，不等于真实执行了 Implement。
- HOME、状态目录和临时目录隔离，保留真实认证边界，不读取、复制或修改操作者认证文件。测试不能改写真实项目分支、Plan、CASE 或状态目录。
- 按既定验收要求，同一版免费和付费各完整通过两轮；失败、跳过和未运行不计通过，不拼接不同版本结果，不自动重试。
- 文本合同整理不等于实现完成，单测通过不等于模型流程通过，Implement 通过不等于下游 Review 或 Ship 已完成。
