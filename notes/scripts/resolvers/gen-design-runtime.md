# gen-design-runtime

## Purpose

`scripts/resolvers/gen-design-runtime.ts`：生成设计图片、Board 反馈、批准、设计偏好记录和独立意见流程。

`DESIGN_RUNTIME` 按传入的 `consultation` 或 `shotgun` 模式组合 `DESIGN_SETUP`（出图准备与检查）和 `DESIGN_SHOTGUN_LOOP`（Board 循环），保留原宿主；缺少模式或模式无效就报错。`DESIGN_OUTSIDE_VOICES` 生成独立意见流程，`UX_PRINCIPLES` 生成用户行为规则。图片后端固定 Codex `$imagegen`，沿用当前宿主已有的认证方式；Board 通过 `parax-design.ts compare` 比较多图，页面单目标用 [`parax-design.ts verify`](gen-design-review-policy.md#target-verification) 核图。Codex 命令行调用使用缓存搜索（`web_search="cached"`）。Claude 和 AGY 出图的 `--brief` 和 Shotgun 偏好命令的 `--reason` 都按一个单引号包裹的 shell 参数传入已确认的原文；未确认理由时直接执行 `taste approved`，不传 `--reason`，也不做写前偏好查询。

设计目录为 `<stateRoot>/projects/<slug>/designs/<run_key>`。图片和 `design-board.html` 留在目录中，守护进程仍用 `design.json`。按[存储合同](../../db-storage-doc.md#storage-layout)，`parax.db` 的 `parax_designs` 表按项目和运行键分别保存批准、正式反馈和待处理反馈；项目偏好为 `taste` 单例，运行键为空。`approval list` 一次读取本项目批准，返回 `approvals`，逐项含 `designDir`、五字段 `approval` 和更新时间 `mtimeMs`，按更新时间和目录降序排列。未批准的独立图片不创建记录。

Shotgun、Consultation 和 Design Review 在入口用 `DESIGN_CAPABILITY` 检查图片能力并保留结果。[Design Review](../../design-review-doc.md) 只在获准修复时按需生成单张目标图，不进入多图生成和 Board 流程。

Shotgun、Consultation 和 PDR 通过 `DESIGN_SETUP` 处理多图生成，PDR 在 UI 范围确认后先按该段检查能力。完整的设计说明、准确设计目录和原标签与路径列表确认之后，才执行出图和检查，复用本轮已成功的能力检查。Claude 和 AGY 用 `parax-design.ts imagegen` 经 `lib/agents/codex.ts` 调 Codex `$imagegen`，Codex 宿主用自身的 `$imagegen`；Shotgun 并行生成：每个方案各起一个子代理（用当前宿主的出图入口），各自完成生成、看图检查和有限重试（限流时等几秒再试，最多 3 次；目标图缺失或为零字节时，Claude 和 AGY 在 `imagegen` 退出码为 1 且标准输出 JSON 的 `exit_code` 为 0 时再试一次，Codex 在自身出图调用成功时再试一次；检查没过再生成一次），全部方案都失败时改为逐张顺序生成并告诉用户；Consultation 的几张图一起发出生成，限流时同样最多重试 3 次；PDR 逐张顺序生成，限流时等几秒再试，最多重试 3 次；每张生成后都对照完整设计说明看图检查：文字可读、没有拼写错误，要求的元素齐全，布局和界面连贯、像真实产品界面，避免拼贴感；查出具体问题时，Shotgun 和 Consultation 各重画一次，再检查结果；PDR 标出这张图和问题；独立 PDR 问用户是否重新生成，用户不重新生成就保留这张图，照常进 Board；Autoplan 内按父流程决定规则处理。检查方式不可用时，在 `issues` 中说明已跳过检查，保留该图供比较，不宣称已经核实图片质量。用户明确选文本路径就跳过出图；Revisit 第一次比较直接用确认过的已有图片；只有之后要求重画才需要出图能力。能力不可用时说明实际原因：需要出图的 Shotgun 停在未完成的出图步骤；Consultation 交回调用方，用户没有跳过预览时由调用方写 HTML 预览，跳过时进入文本确认；PDR 继续文本评审。只有依赖出图且未完成时才暂停新批准。Revisit 无需重画时可直接比较已有图片并重新批准。重试用尽仍失败的图片，Shotgun 经用户同意可以从当前列表去掉失败项并保留其余原标签和路径；Consultation 和 PDR 都要等 A、B、C 三张图生成成功。Consultation 中实际检查失败的图仍需重画；独立 PDR 把用户决定保留的图放进 Board，Autoplan 内把父流程决定保留的图放进 Board。

Board 用本轮实际保留的图片列表发布。首发和重载都用 `node:path.join` 在设计目录下拼出 `design-board.html` 的本机路径。独立调用按[宿主提问规则](preamble/gen-ask-user-format.md)带着 URL 等用户，Codex 和 AGY 在对话里展示 URL 并等 Board 反馈；选择与保存确认时，Claude 用 `AskUserQuestion`，Codex 用 `request_user_input` 或前言回退，AGY 用 `ask_question`；服务起不来才改为直接展示图片、在对话里收反馈；这条路径不等待 URL、不读 Board 反馈。按 `boardId` 一次查询，正式提交优先。其他看板的记录跳过，当前看板的字段有错就停；评分可以只含部分原标签，已提供的评分须属于本轮保留的图片，缺项按未提供处理，0 表示未评分。读到空结果时，直接回复里已选图就进入最终确认，已要求重画就进入重新生成，两者都没有就继续等。重新生成时先保留完整反馈、原设计说明、原标签和用户同意移除的项；调用 `feedback clear-pending <design-dir> <board-id>` 仅物理删除当前 Board 的待处理记录，返回 `cleared`。直接回复无需清除。请求指定了各元素取自哪张图时，按原标签把这些选择写进设计说明，再在原路径重新生成并检查；已有 Board 时刷新原页面，重载成功后沿用原 URL 收反馈；没有 Board 就在对话里展示新图并继续收反馈。最终决定前展示 Preferred、Ratings、Comments、Direction 的实际摘要，经用户确认才保存批准。

Autoplan 内的 PDR 图片选择、Board 反馈决定和摘要确认沿 [Autoplan Voice Rules](gen-autoplan-voice-rules.md) 的已有 Taste 规则自动处理，不等待人工填写 Board 或再次确认；先看本轮实际图片，再把选定图片、理由及影响交最终关口展示。如果只有 Board 渲染或发布失败，报告原错，用本轮有效图片和原标签继续自动选图，不等 Board URL。使用同一 `approval write` 保存并取得五字段批准回执，`feedback` 如实说明自动选择及理由，不伪造用户评分或留言。涉及改变用户既定方向的建议仍沿父流程的决定规则处理。图片生成、实际检查、原标签、目录、字段和工具权限不变；独立 PDR、Consultation 和 Shotgun 继续使用上面的真实用户反馈与确认流程。

批准：先用 `bun -e` 在状态目录的 `tmp/` 下以 `wx` 独占创建唯一的 `.json` 输入文件，返回路径供宿主的文件编辑器填写；目录或文件创建失败就返回原错误和退出码，保留图片，不交出空路径。调用方给 `approved_variant`（保留的标签）、`feedback`（按当前调用方式取得的反馈或自动决定说明）、`screen` 三个字段，写入命令补 `date` 和 `branch`，在同一事务保存本次 `approval` 并将获批 PNG 登记到 `parax_assets`，用批准行主键关联。写命令原子保存并直接返回五个字段；核对返回的标签、反馈、screen 后，用目录加 `variant-<approved_variant>.png` 定位获批图片；Shotgun 先处理设计偏好记录（和已有强偏好冲突时先问更新还是只用这一次，消费偏好写入回执），然后才把批准、获批图片、确认的方向和仍有效的约束交回调用方，其他入口直接交回。消费已有批准时用 `approval read`。

设计偏好记录只有 Shotgun 写，Consultation 和 PDR 只读。`taste show` 返回用户喜欢和明确不喜欢的字体、配色、布局和风格（fonts、colors、layouts、aesthetics 四类），置信度在读取时按时间衰减，展示各类前三项。已确认批准理由时，写前用 `taste show --reason` 只读核对全部原始记录，按返回的 `conflicts` 判断是否需要提问。无确认理由时跳过写前查询，直接运行不带 `--reason` 的 `taste approved`。概念阶段和 Consultation 保留只读的 `taste show`。用户明确拒绝某张展示过的图片并确认后，写 rejected；本轮收到批准回执后，写 approved。用户可以给理由，只有写成 `fonts: …; colors: …; layouts: …; aesthetics: …` 的部分会带上维度信息，否则只记这一次选择。没选中、评分低、出图失败和重新生成本身都不算拒绝；读取旧批准作为输入也不算一次新批准。本轮批准和已有的强偏好冲突时，写入前先说明冲突并问用户：更新长期偏好，还是只用这一次。只用这一次就照常保存批准、不写长期偏好；更新或没有冲突就写 approved，直接使用返回的 `profile` 和 `conflicts`。冲突判断所需的读取、偏好写入失败时报告原错，略过剩余的长期偏好操作。正式批准和选图照常交回；明确拒绝也照常进入重画或最终确认。

三家宿主都为 PDR、Consultation 和 Design Review 生成独立意见指令，其他入口返回空。文字外审通过 `bin/parax-agent.ts --host <host>` 按[复核路由](../../config-doc.md#review-routing)选唯一目标。独立流程和编排流程均保存预检回执的 `agent` 为 `REVIEW_AGENT`，在同一次 shell 调用中设置该值并执行 `run review --agent "$REVIEW_AGENT"`。模型和档位由适配器决定，只有 Codex 目标使用缓存搜索。目标不可用时保留本宿主的全新子代理，不尝试第三家。Claude 用 Agent，Codex 用 `spawn_agent`（`fork_turns: "none"`），AGY 用 `invoke_subagent`；都等本次任务的真实终态。选择题按[宿主提问规则](preamble/gen-ask-user-format.md)使用 `AskUserQuestion`、`request_user_input` 或 `ask_question`。

Design Review 在 Phase 6 修复前基线之后、问题分类之前自动运行；PDR 在视觉目标定下或文本路径结束后、七遍检查之前，Consultation 在产品背景和可选研究之后、完整提案之前使用。独立调用的 PDR 和 Consultation 先问用户，拒绝就跳过调用和记录，继续主流程；Autoplan 内的 PDR 通过同一 `DESIGN_OUTSIDE_VOICES` 自动执行下述编排分支。

- PDR：两路都读当前完整 Plan 工作稿。外部目标 按硬性拒绝项、七项设计判断（litmus）和页面类型规则作答，给出具体问题、对用户的影响和修改；本宿主子代理独立看信息层级，加载、空、错误、成功和部分完成状态，用户旅程，设计是否具体，以及实现时仍需猜测的设计细节。Autoplan 内只有 外部目标 额外取得前序需求阶段的实际发现和分歧；本宿主盲审不取得主会话分析、前序总结或另一份回答，外部目标 也不取得本阶段盲审输出。
- Design Review：两路看相关前端源码和已有页面观察。外部目标 按间距、字体、颜色、响应式、可访问性、动效和卡片这些设计硬规则，以及 litmus 和硬性拒绝项检查，第 1 项看首屏能否立即识别应用、服务或页面用途，每条引用 file:line；本宿主子代理看跨文件的一致性。
- Consultation：两路都拿完整任务背景、确认的产品特点、系统约束、设计偏好和研究证据（Plan 输出模式另带选定的正式 Plan 引用 `parax-plan://<slug>/<plan_key>` 和适用约束），各自提出具体的视觉方向、字体、色值、CSS 变量、布局和至少两处刻意区别于同类产品常见做法的设计。外部目标说明首屏怎样构图，以及背景、容器、主要文字、次要文字和强调色各用什么颜色；本宿主子代理说明自己的方案希望用户在最初三秒有什么感受。

独立调用的 PDR、Consultation 和 Design Review 在进入独立意见前（前两者是用户同意后）先读 external_reviews：关闭或读取失败均不探测、不派任何一路，说明关闭或报告原错，按不可用出口继续主审。启用后用 `preflight` 探测，仅回执的 `exitCode === 0` 才并行派发两路，先派本宿主再同轮发外审。预检失败说明原因，只派本宿主子代理。独立调用和 Autoplan 编排都将[文件系统边界](gen-planning-voice-protocol.md#purpose)放在设计题面之前，经 stdin 交给适配器 run review。独立调用时适配器限时 5 分钟；宿主支持 6 分钟前台超时就用该时限，否则在后台启动并等同一次调用结束。保留适配器退出码，reason 和 stderr_tail 作诊断，成功状态和非空正文由适配器核实，成功后用 `jq -er '.agent_text'` 取正文，再从 `$DESIGN_RESULT` 用 `jq` 提取 `.agent | ascii_upcase`，在 `CODEX SAYS:`、`CLAUDE SAYS:` 或 `AGY SAYS:` 下逐行引用正文；没有这段回答就按无可用意见处理，失败时不采用部分正文。已发出的外审 最多 5 分钟，认证失败、超时或空结果算不可用，保留可用的本宿主结果并标明只有一路；等已发出的两路都取得实际结果（成功、失败、超时或空结果）后再综合。

Autoplan 内的 PDR 复用父级按 [Planning Voice Protocol](gen-planning-voice-protocol.md) 已保留的开关和预检结果。先发起全新本宿主盲审，等其返回或失败，再在外部目标可用时准备带上下文的提示，沿同一外审入口调用，最多十分钟。宿主支持 720000ms 前台超时就用这个时限，否则在后台启动并等同一次调用结束。关闭或不可用时跳过外部调用，仍运行盲审；某一路失败、超时或返回空结果时只使用实际可用的一路，两路都无可用结果时说明限制并继续七项检查。当前调用关系决定使用哪种规则，编排内不再执行独立 PDR 的选做提问、二进制检查和并行派发。

两种 PDR 调用方式使用同一设计题面、对照表和记录接口，等实际发起的调用结束后才综合。PDR 和 Design Review 用七项检查对照表综合，第 1 项看首屏用途是否清楚，第 6 项看动效是否改善层级或氛围：两路一致记 CONFIRMED，不同记 DISAGREE，缺证据记 NOT SPEC'D，缺一路不算共识；发现按目标带 `[codex]`、`[claude]` 或 `[agy]`、`[subagent]`、`[cross-model]` 标记，交调用方核实后处置。Consultation 把一致的建议用进提案，分歧作为可选方案并说明推荐理由。按当前入口和 Plan 绑定条件选择一条审计命令，直接传入本次结果的 JSON，写一条 design-outside-voices 记录：status 为 clean 或 issues_found，source 为 `<agent>+subagent`、`<agent>-only`、`subagent-only` 或 `unavailable`，`<agent>` 取实际外部目标名；PDR 绑定当前准确正式 Plan；Consultation 在 Plan 输出模式绑定选定目标，项目文件输出不绑定；Design Review 读到准确正式 Plan 时绑定该 Plan，否则不绑定。直接使用写入命令返回的 `ledgerPath` 和 `records`；写入失败或结果未确认时报告原错并继续主流程，不再追加。这条记录只作独立意见的审计，不进入评审状态表（Dashboard）、报告或完成关口。

用户行为规则（固定文字，不调用模型）：界面要不言自明；用户扫读，靠标题、分组和强调传达意思；用户选第一个看起来对的选项，要让正确操作最好找；用户沿用第一次成功的做法，每一步都要清楚；说明要简短、及时、放在操作处；让人一眼看懂怎么操作，比少点几次更重要；能删一半的字就删，去掉欢迎语和宣传性的填充；用熟悉的 logo、导航、搜索和可点击样式，每块区域两秒内说清用途，控件不靠悬停才能发现；减少互相抢的强调，清楚易懂和一致性冲突时优先清楚易懂；导航可见、标出当前位置，深层页面给面包屑，单看导航也能认出应用、当前页和主要区域；隐藏价格或限制、苛刻的格式要求、无关问题、强制引导和粗糙呈现都会损害信任，要说明错误并提供恢复办法；移动端保留可发现的操作，点击区域至少 44px；急用的操作要容易触达，其他操作也要有清楚的路径。

失败时保留已经成功的图片、批准和设计偏好记录，只停依赖失败结果的步骤；外审审计写入或 Board 重载结果未确认时不重复写入或重放。

## Flow

```text
DESIGN_RUNTIME → consultation／shotgun：按该模式生成出图准备和 Board 循环
               → 缺少模式或其他值：报错，停止组合
出图准备 → 入口只检查图片能力，保留结果
        → Design Review：仅获准修复时按需生成单张目标图，不进入 Board
多图生成 → Shotgun、Consultation 和 PDR 使用 DESIGN_SETUP
        → 输入确认后：Claude 和 AGY 用 parax-design.ts imagegen／Codex 用自身 $imagegen
        → Shotgun → 每方案一个子代理并行生成、看图检查、有限重试（限流最多 3 次；目标图缺失或为零字节时，Claude 和 AGY 看外层退出 1 且底层 exit_code 为 0，Codex 看原生出图成功，满足对应条件再试 1 次；检查没过再生成 1 次）→ 全部失败 → 改逐张顺序生成并告知
        → Consultation → 几张一起发出生成（限流最多重试 3 次）→ 验图失败再生成一次
        → PDR → 逐张生成（限流最多重试 3 次）并看图检查，没过就标出；独立 PDR 问用户是否重新生成，不重新生成就保留这张图进 Board；Autoplan 内按父流程决定规则处理
        → 看图检查方式不可用 → 在 `issues` 中说明跳过，保留已生成的图供比较
        → 文本路径 → 跳过出图；Revisit → 用确认过的已有图片直接比较并重新批准，重画时才需出图能力
        → 出图能力不可用 → Shotgun 停止／Consultation 交回调用方（HTML 预览或文本确认）／PDR 文本评审
        → 重试用尽仍失败 → Shotgun 经同意可去掉失败项并保留原标签；Consultation 和 PDR 都要生成 A/B/C；Consultation 中实际检查失败的图仍待重画
Board 循环 → 按平台拼接看板路径，按实际保留列表发布。验图失败后，独立 PDR 按用户决定保留，Autoplan 内按父流程决定保留
     → 独立调用 → 带 URL 等用户 → 严格读反馈
     → Autoplan 内 PDR（发布成功，或仅 Board 渲染、发布失败且已报告原错）→ 实际看图 → 按父流程自动选择和确认，保留真实自动决定说明 → 同一批准写入回执 → 交最终关口展示
     → 独立调用时服务起不来 → 直接展示图片，在对话里收反馈，不用 Board 的 URL 或编号
     → 明确拒绝 → Shotgun 确认后写 rejected 设计偏好记录；其他入口不写 → 继续当前反馈
     → 重新生成 → 保留完整反馈、原设计说明、标签及同意移除的项；仅对当前 Board 执行 feedback clear-pending，直接回复跳过 → 原路径重新生成并检查 → 有 Board 刷新原页面；没有 Board 在对话里展示新图
     → 独立调用读到空结果 → 直接选图进最终确认，直接要求重画进重新生成，没有决定就继续等
     → 最终决定 → 展示摘要并取得用户确认
     → 独占创建受管 .json 批准输入：失败 → 保留图片，返回原错；成功 → 消费 approval write 返回的五个字段
     → 定位 variant-<标签>.png → Shotgun：有理由时用 taste show --reason 读完整偏好冲突 → 有冲突 → 先问更新长期偏好还是只用这一次
          → 只用这一次 → 不写长期偏好；更新或没有冲突 → 写 approved，使用返回的偏好结果
     → 偏好操作失败：报告原错，保留选择 → 交回调用方
独立意见 → 三个设计入口以外的调用：空
        → 文字外审经 parax-agent.ts --host <host>：按 preflight.agent 派发，不尝试第三家
        → 独立 PDR／Consultation 先问，拒绝 → 跳过调用和记录；Design Review 在 Phase 6 基线后、分类前自动运行
            → 关闭或读错 → 两路都跳过；启用 → preflight 失败只派本宿主子代理；成功并行派两路，外审最多 5 分钟，成功且非空的正文单列引用
        → Autoplan 内 PDR → 原入口消费父级预检 → 先做本宿主盲审
            → 外部目标可用：盲审返回后准备上下文提示，只给外部目标前序需求发现 → 适配器最多 10 分钟，宿主前台 720000ms 或后台等待同一次调用
            → 外审关闭或不可用：只运行盲审
        → 等实际发起的调用结束后综合
        → 两路可用 → 计分表或建议综合；一路可用 → 单路结果，不算共识；都不可用 → 说明并继续
        → 写一条 design-outside-voices 审计记录，直接使用写入命令返回的 ledgerPath 和 records；写入失败或结果未确认时报告原错并继续主流程，不再追加
          PDR → 绑定当前准确正式 Plan
          Consultation → Plan 输出绑定选定目标；项目文件输出不绑定
          Design Review → 读到准确正式 Plan 时绑定；否则不绑定
用户行为规则 → 固定文字，不调用模型
失败 → 保留已成功步骤，只停依赖失败结果的动作；外审审计写入或 Board 重载结果未确认 → 不重放
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 组合模式 | `DESIGN_RUNTIME` 以模式决定入口，沿用当前宿主 | `consultation` 和 `shotgun` 分别生成对应的准备与 Board 循环；缺少模式或值无效时报错 | 模式和调用方名称不同、非法模式 |
| 单图检查 | Design Review 在准备阶段只检查能力 | `DESIGN_CAPABILITY`；获准修复时按需生成单张目标图，不进入 Board | 目标图与页面证据分开 |
| 多图生成 | 入口只检查能力；输入确认后才生成，复用能力检查 | Claude 和 AGY 用 imagegen 命令，Codex 用自身 $imagegen；Shotgun 并行（每方案一个子代理，含有限重试，全部失败改顺序）；Consultation 几张一起发出并带限流重试；PDR 逐张顺序并带限流重试；都对照设计说明看图检查（文字可读、元素齐全、界面连贯），没过时 Shotgun 和 Consultation 重新生成，PDR 标出问题；独立 PDR 问用户是否重新生成，不重新生成就保留这张图进 Board；Autoplan 内按父流程决定规则处理 | 三家宿主和三个调用方 |
| 出图能力不可用 | Shotgun 所需的出图步骤停止，Revisit 无需重画时仍可比较并重新批准已有图；Consultation 交回调用方做 HTML 预览或文本确认；PDR 文本评审 | 说明实际原因；依赖出图且未完成时暂停新批准 | 三个调用方的出口 |
| 失败图片 | 不让旧文件冒充本次成功 | 重试用尽后 Shotgun 才可经用户同意去掉失败项；Consultation 和 PDR 都要生成 A/B/C；实际检查失败时，Consultation 重画，独立 PDR 保留用户决定不重画的图，Autoplan 内保留父流程决定留下的图 | 差异规则 |
| 检查不可用 | 明确跳过，不宣称质量 | 保留 `pass:true`，在 `issues` 中说明跳过，已生成的图照常进入比较板 | 边界文字 |
| Board 失败与反馈 | 独立调用仅在服务起不来时转对话反馈并跳过 Board 命令；其他看板跳过，当前看板字段错误时停止 | 先判 Board 编号，再核字段；使用准确目录，核对反馈中实际提供的标签，允许只评部分图片；独立调用读到空结果时，直接选图进最终确认，直接要求重画进重新生成，没有决定就继续等，Autoplan 内 PDR 按父流程处理图片决定 | 读命令和条件 |
| Autoplan 内 PDR | 图片选择和摘要确认按父流程已有 Taste 规则自动决定，最终关口展示 | 仅 Board 渲染或发布失败时报告原错，仍按本轮有效图片和原标签选图；实际看图，使用同一批准输入和写命令的批准回执；反馈如实说明自动决定，不等待人工 Board 反馈或再问一次 | 不伪造用户评分或留言，不加字段、接口或中途确认；独立调用规则不变 |
| 重新生成 | 保留完整反馈、原设计说明、原标签及同意移除的项，只清除当前 Board 的待处理记录，直接回复跳过；请求指定元素来源时，按对应标签更新设计说明 | 在原路径重新生成，有 Board 就刷新原页面，在原 URL 收下一轮反馈；没有 Board 就在对话里继续，重载未确认时不重放 | 复用与错误规则 |
| 批准 | 无需重画的 Revisit 可重新批准；独立调用取得用户确认，Autoplan 内 PDR 按上述父流程规则决定；读取旧批准不算新批准 | 独占创建受管 `.json` 输入失败返回原退出码，保留图片；成功后写三个字段，命令补 date、branch，直接消费写命令返回的五个字段并定位获批图片；Shotgun 完成设计偏好处理后才交回调用方：只用这一次就跳过长期偏好写入，写入后消费偏好回执，偏好失败不挡选图交付 | 字段、回执和交回顺序 |
| 设计偏好记录 | 只有 Shotgun 写；明确拒绝才写 rejected；没选中不算拒绝 | taste approved／rejected 直接返回 profile 和 conflicts；理由里带维度的部分才计维度；有批准理由时按 `taste show --reason` 返回的 `conflicts` 判断，有冲突先问更新还是只用这一次，只用这一次不写 approved；rejected 使用写入回执；实际失败只影响长期偏好 | Shotgun 写入；Consultation／PDR 不生成写入命令 |
| 独立意见 | 仅三个设计入口生成；复用预检目标，不转第三家；不代替浏览器或七遍检查；缺一路不造共识 | 独立 PDR／Consultation 拒绝就跳过；这两者及 Design Review 关闭或读错时不派发；启用后预检失败只派本宿主，`exitCode === 0` 时并行派两路；外审最多 5 分钟；Codex 用缓存搜索；保留原始诊断和退出码，仅展示成功的非空正文 | 各入口原分支及其输入、综合 |
| Autoplan 设计外审 | 同一 PDR 入口按父级调用关系执行，复用已有预检 | 先盲审，再在外部目标可用时准备上下文提示并通过既有适配器复核，最多 10 分钟，宿主前台 720000ms 或后台等待同一次调用；前序需求发现只交外部目标；关闭或不可用仍跑盲审，失败只用实际可用结果 | 复用父级预检，不执行独立 PDR 的并行派发；原题面、设计对照表、四种来源及同一审计记录 |
| 独立意见记录 | 只作审计，不进入评审状态表 | design-outside-voices，每条命令都直接传入本次 status 和 source 的 JSON，只执行适用的一条；PDR 绑定当前准确正式 Plan；Consultation 仅 Plan 输出绑定选定目标，项目文件输出不绑定；Design Review 读到准确正式 Plan 时绑定，否则不绑定；直接使用写入命令返回的 `ledgerPath` 和 `records`；写入失败或结果未确认时报告原错并继续主流程，不再追加 | 记录字段、绑定与返回消费 |
| 成功后的失败 | 不撤销图片、批准或设计偏好记录，不重复写 | 外审审计写入或 Board 重载结果未确认时不重放 | 重试边界 |

## Dependencies

parax-design.ts 的 imagegen、compare、board、feedback、approval、taste 和 [verify](gen-design-review-policy.md#target-verification)；parax-review-log.ts 的 write-design-outside-voices；`parax-config.ts get external_reviews` 读取开关，`bin/parax-agent.ts --host <host>` 的 `preflight` 和 `run review` 负责探测和文字外审，`FILESYSTEM_BOUNDARY` 来自 [Planning Voice Protocol](gen-planning-voice-protocol.md)；[Plan Design Review](../../plan-design-review-doc.md#seven-litmus-checks) 的七项设计判断（litmus）、硬性拒绝项和页面类型规则，其中 Design Review 源码核对用的七项判断和硬性拒绝清单与 [Design Review Lite](gen-design-review-lite.md) 共用同一份。

## Tests

`test/gen-plan-independent-review.test.ts` 覆盖开关预检，`test/plan-design-review-build.test.ts` 核对宿主产物，`test/design-review-ledger.test.ts` 检查写入回执的 `ledgerPath`、`records` 与实际台账。`test/gen-design-runtime.test.ts` 覆盖组合模式、三家宿主的出图入口、文字外审目标和重试条件、外层等待及计分表，也分别检查 Shotgun 的批准与明确拒绝会生成设计偏好写入，Consultation／PDR 的同类视觉决定不生成设计偏好写入。调用方式分别核对：独立 PDR、Consultation 和 Shotgun 仍取得真实用户反馈和确认；Autoplan 内 PDR 自动处理图片决定并交最终关口，沿同一批准字段和接口，不伪造用户反馈。设计外审另核对独立与编排分支：父级预检复用、盲审和上下文顺序、前序需求输入隔离、十分钟及单路降级、同一设计记录；`external_reviews` 读取失败时命令非零退出，且不探测外部目标；独立 PDR 验图失败询问用户，Autoplan 内按父流程决定规则处理。实际图片与并发模型不在免费测试内；付费单点场景需另行批准。
