# gen-design-runtime

## Purpose

`scripts/resolvers/gen-design-runtime.ts`：生成设计图片、Board 反馈、批准、设计偏好记录和独立意见流程。

五个导出分别负责组合、出图准备与检查、Board 循环、独立意见、用户行为规则。组合模式只允许 consultation 和 shotgun。图片后端固定 Codex `$imagegen`，沿用当前宿主已有的认证方式；本工具触发的 Codex 命令行调用（Claude 宿主上的出图入口和独立意见）都使用缓存搜索（`web_search="cached"`）。

设计图片、Board、反馈和批准都放在当前项目 slug 状态目录 `designs/` 下这一次的设计目录里；设计偏好记录是同一项目目录下的 `taste-profile.json`。出图分两段。入口阶段只检查图片能力并保留结果；完整的设计说明、准确设计目录和原标签与路径列表确认之后，才执行出图和检查，复用本轮已成功的能力检查。Claude 宿主用 `parax-design.ts imagegen` 调 Codex `$imagegen`，Codex 宿主用自身的 `$imagegen`；Shotgun 并行生成：每个方案各起一个子代理（用当前宿主的出图入口），各自完成生成、看图检查和有限重试（限流时等几秒再试，最多 3 次；命令成功但输出缺失或为空再试一次；检查没过再生成一次），全部方案都失败时改为逐张顺序生成并告诉用户；Consultation 的几张图一起发出生成，限流时同样最多重试 3 次；PDR 逐张顺序生成，限流时等几秒再试，最多重试 3 次；每张生成后都对照完整设计说明看图检查：文字可读、没有拼写错误，要求的元素齐全，布局和界面连贯、像真实产品界面而不是拼贴；查出具体问题时，Shotgun 和 Consultation 按失败处理、重新生成；PDR 标出这张图和问题，问用户是否重新生成，用户不重新生成就保留这张图，照常进 Board。检查方式不可用时明确说明跳过了检查，不宣称质量。用户明确选文本路径就跳过出图；Revisit 从确认过的已有图片列表开始，不重新生成。能力不可用时说明实际原因：Shotgun 停在未完成的出图步骤；Consultation 交回调用方，用户没有跳过预览时由调用方写 HTML 预览，跳过时进入文本确认；PDR 继续文本评审；都不产生新的图片批准。重试用尽仍失败的图片，Shotgun 经用户同意可以从当前列表去掉失败项并保留其余原标签和路径；Consultation 的 A、B、C 必须全部成功并检查完才进 Board；PDR 的 A、B、C 必须全部生成成功，没通过检查、用户不重新生成的图照常进 Board。

Board 用本轮实际保留的图片列表发布，带着 URL 等用户；服务起不来才改为直接展示图片、在对话里收反馈。反馈严格读取：坏反馈就停；读到空结果且用户没有直接决定就继续等；用户在对话里直接给出的选择也算。重新生成时只处理当前这次请求：保留请求内容，删除当前待处理请求，在原路径重新生成并检查，刷新同一个 Board，不重放已经成功的动作。最终决定前展示 Preferred、Ratings、Comments、Direction 的实际摘要，经用户确认才保存批准。

批准：调用方给 `approved_variant`（保留的标签）、`feedback`（确认的反馈）、`screen` 三个字段，写入命令补 `date` 和 `branch`，保存为本次准确设计目录下的 `approved.json` 并严格读回；读回与确认的标签、反馈、screen 一致后，用目录加 `variant-<approved_variant>.png` 定位获批图片；Shotgun 先处理设计偏好记录（和已有强偏好冲突时先问更新还是只用这一次，要写的写入并读回），然后才把批准、获批图片、确认的方向和仍有效的约束交回调用方，其他入口直接交回。

设计偏好记录只有 Shotgun 写，Consultation 和 PDR 只读。`taste show` 返回用户喜欢和明确不喜欢的字体、配色、布局和风格（fonts、colors、layouts、aesthetics 四类），置信度在读取时按时间衰减。用户明确拒绝某张展示过的图片并确认后，写 rejected；本轮批准严格读回后，写 approved。用户可以给理由，只有写成 `fonts: …; colors: …; layouts: …; aesthetics: …` 的部分会带上维度信息，否则只记这一次选择。没选中、评分低、出图失败和重新生成本身都不算拒绝；读取旧批准作为输入也不算一次新批准。本轮批准和已有的强偏好冲突时，写入前先说明冲突并问用户：更新长期偏好，还是只用这一次。只用这一次就照常保存批准、不写长期偏好；更新或没有冲突就写 approved，写后用 `taste show` 读回。

独立意见在 Codex 宿主不生成。Design Review 在 Phase 6 修复前基线之后、问题分类之前自动运行；PDR 在视觉目标定下或文本路径结束后、七遍检查之前，Consultation 在产品背景和可选研究之后、完整提案之前，都先问用户，用户拒绝就跳过调用和记录，继续主流程。

- PDR：两路都读当前完整 Plan 工作稿。Codex 按硬性拒绝项、七项设计判断（litmus）和页面类型规则作答，给出具体问题、对用户的影响和修改；Claude 子代理独立看信息层级，加载、空、错误、成功和部分完成状态，用户旅程，设计是否具体，以及实现时仍需猜测的设计细节。
- Design Review：两路看相关前端源码和已有页面观察。Codex 按间距、字体、颜色、响应式、可访问性、动效和卡片这些设计硬规则，以及 litmus 和硬性拒绝项检查，每条引用 file:line；Claude 子代理看跨文件的一致性。
- Consultation：两路都拿完整任务背景、确认的产品特点、系统约束、设计偏好和研究证据（Plan 输出模式另带 Plan 路径和适用约束），各自提出具体的视觉方向、字体、色值、CSS 变量、布局和至少两处刻意区别于同类产品常见做法的设计；Codex 用中等推理，其余入口用高推理。

三个入口在进入独立意见前（PDR 和 Consultation 是用户同意后）先查 Codex 是否可用：可用才同时发出两路；不可用就说明原因，来源记 unavailable，继续主流程。已发出的 Codex 最多 5 分钟，认证失败、超时或空结果算不可用，保留可用的 Claude 结果并标明只有一路；等已发出的两路都取得实际结果（成功、失败、超时或空结果）后再综合，不伪造共识。PDR 和 Design Review 用七项检查对照表综合：两路一致记 CONFIRMED，不同记 DISAGREE，缺证据记 NOT SPEC'D，缺一路不算共识；发现带 `[codex]`、`[subagent]`、`[cross-model]` 标记，交调用方核实后处置。Consultation 把一致的建议用进提案，分歧作为可选方案并说明推荐理由。两路结束后写一条 design-outside-voices 记录：status 为 clean 或 issues_found，source 为 codex+subagent、codex-only、subagent-only 或 unavailable；PDR 绑定当前准确正式 Plan；Consultation 在 Plan 输出模式绑定选定目标，项目文件输出不绑定；Design Review 读到准确正式 Plan 时绑定该 Plan，否则不绑定。写入后使用命令严格读回并返回的本次记录。这条记录只作独立意见的审计，不进入评审状态表（Dashboard），也不决定后续流程能否继续。

用户行为规则（固定文字，不调用模型）：界面要不言自明；用户扫读，靠标题、分组和强调传达意思；用户选第一个看起来对的选项，要让正确操作最好找；用户沿用第一次成功的做法，每一步都要清楚；说明要简短、及时、放在操作处；让人一眼看懂怎么操作，比少点几次更重要；能删一半的字就删，去掉欢迎语和宣传性的填充；用熟悉的 logo、导航、搜索和可点击样式，每块区域两秒内说清用途，控件不靠悬停才能发现；减少互相抢的强调，清楚易懂和一致性冲突时优先清楚易懂；导航可见、标出当前位置，深层页面给面包屑；隐藏价格或限制、苛刻的格式要求、无关问题、强制引导和粗糙呈现都会损害信任，要说明错误并提供恢复办法；移动端保留可发现的操作，点击区域至少 44px。

失败时保留已经成功的图片、批准和设计偏好记录，停在实际错误；只有写入已确认成功、只剩读取时才只补读取；写入结果未确认时不重复写入。

## Flow

```text
组合 → 校验模式（consultation／shotgun）→ 出图准备＋Board 循环
出图准备 → 入口：只检查图片能力，保留结果
        → 输入确认后：Claude 用 parax-design.ts imagegen／Codex 用自身 $imagegen
        → Shotgun → 每方案一个子代理并行生成、看图检查、有限重试（限流最多 3 次、空输出 1 次、检查没过 1 次）→ 全部失败 → 改逐张顺序生成并告知
        → Consultation → 几张一起发出生成（限流最多重试 3 次）→ 看图检查
        → PDR → 逐张生成（限流最多重试 3 次）并看图检查，没过就标出并问是否重新生成，不重新生成就保留这张图进 Board
        → 文本路径 → 跳过出图；Revisit → 用确认过的已有图片列表
        → 能力不可用 → Shotgun 停止／Consultation 交回调用方（HTML 预览或文本确认）／PDR 文本评审
        → 重试用尽仍失败 → Shotgun 经同意可去掉失败项并保留原标签；Consultation 的 A/B/C 必须全部完成；PDR 的 A/B/C 必须全部生成成功
Board 循环 → 实际保留的图片列表 → 发布 Board → 带 URL 等用户 → 严格读反馈
     → 服务起不来 → 直接展示图片，在对话里收反馈
     → 明确拒绝 → Shotgun 确认后写 rejected 设计偏好记录；其他入口不写 → 继续当前反馈
     → 重新生成 → 保留请求、删除当前待处理请求 → 原路径重新生成并检查 → 刷新同一 Board
     → 空结果且没有直接决定 → 继续等；最终决定 → 展示摘要并确认 → approval write／read（五个字段）
     → 定位 variant-<标签>.png → Shotgun：和已有强偏好冲突 → 先问更新长期偏好还是只用这一次
          → 只用这一次 → 不写长期偏好；更新或没有冲突 → 写 approved 并 taste show 读回
     → 交回调用方
独立意见 → Codex 宿主：空；Claude：Design Review 在 Phase 6 基线之后、问题分类之前自动运行／PDR 和 Consultation 先问，拒绝 → 跳过调用和记录
        → 同意或自动运行 → 查 Codex：可用才发两路；不可用 → 记 unavailable，继续
        → 已发出的 Codex 最多 5 分钟；等已发出的两路取得实际结果
        → 两路可用 → 计分表或建议综合；一路可用 → 单路结果，不算共识；都不可用 → 说明并继续
        → 写一条 design-outside-voices 审计记录，使用命令严格读回的本次记录
          PDR → 绑定当前准确正式 Plan
          Consultation → Plan 输出绑定选定目标；项目文件输出不绑定
          Design Review → 读到准确正式 Plan 时绑定；否则不绑定
用户行为规则 → 固定文字，不调用模型
失败 → 保留已成功步骤；写入已成功只剩读取 → 只补读取；写入结果未确认 → 不重复写入
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 出图两段 | 入口只检查能力；输入确认后才生成，复用能力检查 | Claude 用 imagegen 命令，Codex 用自身 $imagegen；Shotgun 并行（每方案一个子代理，含有限重试，全部失败改顺序）；Consultation 几张一起发出并带限流重试；PDR 逐张顺序并带限流重试；都对照设计说明看图检查（文字可读、元素齐全、界面连贯），没过时 Shotgun 和 Consultation 重新生成，PDR 标出并问是否重新生成，不重新生成就保留这张图进 Board | 两宿主和三个调用方 |
| 能力不可用 | Shotgun 停止；Consultation 交回调用方做 HTML 预览或文本确认；PDR 文本评审 | 说明实际原因，不产生图片批准 | 三个调用方的出口 |
| 失败图片 | 不让旧文件冒充本次成功 | 重试用尽后 Shotgun 才可经用户同意去掉失败项；Consultation 的 A/B/C 必须完整；PDR 的 A/B/C 必须全部生成成功，没过检查、用户不重新生成的图照常进 Board | 差异规则 |
| 检查不可用 | 明确跳过，不宣称质量 | 返回 `pass:true`，并在 issues 里说明这次跳过了检查 | 边界文字 |
| Board 失败与反馈 | 服务起不来才转对话反馈；坏反馈停止 | 准确 Board 编号、目录和标签；空结果继续等 | 读命令和条件 |
| 重新生成 | 只处理当前请求，保留原标签与来源 | 在原路径重新生成，刷新同一 Board，未确认不重放 | 复用与错误规则 |
| 批准 | 选择摘要不是批准；读取旧批准不算新批准 | 三个字段写入，命令补 date、branch，读回五个字段并定位获批图片；Shotgun 完成设计偏好处理后才交回调用方：只用这一次就跳过长期偏好写入，要写的完成写入和读回 | 字段、读回比对和交回顺序 |
| 设计偏好记录 | 只有 Shotgun 写；明确拒绝才写 rejected；没选中不算拒绝 | taste approved／rejected 后 taste show；理由里带维度的部分才计维度；本轮批准和强偏好冲突时先问更新还是只用这一次，只用这一次不写 approved；rejected 照常写并读回 | Shotgun 写入；Consultation／PDR 不生成写入命令 |
| 独立意见 | 不代替浏览器或七遍检查；缺一路不造共识 | 三个调用方各自的输入和综合；PDR／Consultation 拒绝就跳过；三个入口都是 Codex 可用才发两路，不可用记 unavailable 继续；Codex 最多 5 分钟；缓存搜索 | 各分支直接生成 |
| 独立意见记录 | 只作审计，不进入评审状态表 | design-outside-voices，status 和 source 按实际结果；PDR 绑定当前准确正式 Plan；Consultation 仅 Plan 输出绑定选定目标，项目文件输出不绑定；Design Review 读到准确正式 Plan 时绑定，否则不绑定；写入后使用命令严格读回的本次记录 | 记录字段、绑定与返回消费 |
| 成功后的失败 | 不撤销图片、批准或设计偏好记录，不重复写 | 写入已成功只剩读取时只补读取；结果未确认不重复写入 | 重试边界 |

## Dependencies

parax-design.ts 的 imagegen、compare、board、feedback、approval、taste；parax-review-log.ts 的 write-design-outside-voices；Codex 调用（缓存搜索）和 Agent；[Plan Design Review](../../plan-deisgn-review-doc.md#seven-litmus-checks) 的七项设计判断（litmus）、硬性拒绝项和页面类型规则，其中 Design Review 源码核对用的七项判断和硬性拒绝清单与 [Design Review Lite](gen-design-review-lite.md) 共用同一份。

## Tests

test/gen-design-runtime.test.ts；分别检查 Shotgun 的批准与明确拒绝会生成设计偏好写入，Consultation／PDR 的同类视觉决定不生成设计偏好写入。实际图片与并发模型不在免费测试内；付费单点场景需另行批准。
