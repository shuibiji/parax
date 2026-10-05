# Plan Design Review Upstream Audit

## Scope and Result

本次只读梳理以 gstack 的实际机制为基准，不以 ParaX 尚未重构的下游实现为依据。范围是 standalone `plan-design-review` 的六阶段业务、直接使用的图片与 Comparison Board 机制、反馈和批准、共享偏好机制，以及合同全文的结构和职责一致性。没有继续查询 HTML、Implement、Review、QA 或 Ship 的实际用途。

结论：合同的六阶段主流程可以保留，不需要推翻。当前需要补清的是 daemon 的所有连接分支、重新加载失败的结果、人工与 Claude Code 工作量的固定格式、同日覆盖的失败边界，以及批准与长期偏好的职责分离。gstack 的偏好机制本身还存在输入、读取和计算问题，不能原样照搬，也不能把这些问题改造成 Plan Design Review 批准步骤里的新身份或新状态。

本文件给出核实结果、最小解决办法和可核对的合同拟改文字。拟改文字尚未合入原合同；没有修改生产代码，没有新增偏好 CLI 或数据结构，没有改 gstack、认证、权限或安装状态。

## Evidence Baseline

- gstack checkout：`/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`
- gstack HEAD：`07b59e396c6be5a86619a43151cb9ed62a15ae69`
- ParaX checkout：`/media/wjq/WUS4BB076D7P3E3/Documents/Library/skills/parax`
- ParaX HEAD：`8eff0aa9f9db07c7dcc8deaa6dffb5390ed24ae8`
- 原合同：`/media/wjq/WUS4BB076D7P3E3/Documents/Library/skills/parax/notes/plan-deisgn-review-doc.md`
- 本次核对的合同 SHA-256：`4237509c09ac347439c10ef7f87a9ba86aab7b557163fcd89bfb046f8023f44b`
- 以下 `gstack/...` 路径相对上述 gstack checkout；`ParaX/...` 路径相对上述 ParaX checkout；“合同行号”相对上述未修改合同

完整读取了 gstack 的 Plan Design Review 主模板与 Review Section、`scripts/resolvers/design.ts`、共享设计常量与 resolver 注册、Board 页面、daemon/client/state、图片 variants/check/brief/generate、Taste CLI 与 slug 脚本，以及两份 daemon 直接测试。Dashboard、Report 和 Exit gate 按该 Skill 使用的完整生成函数核对，没有把同文件里的其他流程扩展成当前审计范围。

## Upstream Mechanism Map

| Mechanism | Upstream evidence | Contract disposition |
|---|---|---|
| 评审对象与边界 | `gstack/plan-design-review/SKILL.md.tmpl:33–59`：输出是改进后的 Plan；上游也允许指定 diff/page/doc | 合同 3、11、266–273 行明确收窄为已发布正式 Plan。这是已定范围，不把上游其他入口搬进来 |
| 项目调查与 UI gate | 同文件 133–160 行：提交、diff、Plan、CLAUDE、DESIGN、TODO、历史评审与 UI 判定 | 合同 250–372 行将共享决定、Learning、严格 Plan/TODO 读取和 CodeGraph 放在评估之前；无 UI 不留下评审产物 |
| 初始评分与 focus | 同文件 173–192 行：初始分数、10/10 标准、DESIGN 状态、复用、等待 focus 决定 | 合同 376–406 行保留该顺序；scope/premise 不足时停止并推荐 Plan Review，不自己扩大需求 |
| 视觉方案先于七项检查 | 同文件 194–265 行：默认 mockups、允许明确 text-only、全部 screen 选择结束后独立检查 | 合同 468–785 行保留。图片后端按已确认边界使用 Codex `$imagegen`，不照搬 gstack 的独立 OpenAI API 认证 |
| A/B/C 三个方向 | `gstack/design/src/variants.ts:29–32,180–186`：原 brief、bold、calm | 合同 488–504 行准确保留三个方向和固定 PNG 输出 |
| 顺序生成 | 上游主模板 231–234 行要求 sequential，但 `variants.ts:177–199` 实际交错启动 Promise 并等待全部 | 合同明确一张完成后再生成下一张，消除散文与执行机制不一致；不引入额外并发机制 |
| 图片质量检查 | `gstack/design/src/check.ts:44–55,65–85`：可读文字、元素完整、像真实 UI；部分 API 不可用返回带警告的 pass | 合同 514–544 行保留三项检查和 skipped 警告，明确 skipped 不是图片质量证据；10/10 示例只留临时目录 |
| Board 生成 | `gstack/design/src/compare.ts:20–49,633–638`：读取真实图片并内嵌，自包含 HTML | 合同 555–587 行保留 Large/Grid、评分、评论、选择与重新生成；固定为 A/B/C |
| 短发布进程与长期 daemon | `gstack/design/src/cli.ts:151–175,341–363`：生成 HTML、确保 daemon、发布、输出 URL、打开浏览器，然后 publisher 退出 | 合同 561–573、1549–1565 行与真实默认实现一致；不照搬 resolver 中“命令一直阻塞/需后台 &”的旧描述 |
| 同目录再次发布 | `gstack/design/src/daemon.ts:310–322` 拒绝 active 同目录；`daemon-client.ts:199–205` 却返回旧地址 | 合同 563、1565 行已经解决：新 HTML 验证成功后替换全部旧 Board；失败不能伪装成功 |
| daemon 生命周期 | `gstack/design/src/daemon.ts:138–150,209–229,368–372`：有效操作重置空闲；GET 不重置；24h 加最多四次 1h | 合同 573 行保留容量及退出规则，建议明确“空闲”的起点和哪些操作重置计时 |
| 反馈的来源 | `gstack/design/src/daemon.ts:388–399` 写入 boardId/publishedAt；`scripts/resolvers/design.ts:951–965` 只按文件存在读取 | 合同 595–606 行已经解决：准确目录加当前 Board ID，当前 submitted 优先，再 pending，最后 null；错误不当作缺失 |
| 未选择时重新生成 | `gstack/design/src/compare.ts:568–580,602–622`：preferred 可为 null，regenerateAction 表达要求 | 合同 624–660 行保留；不能把 null pending 当没有反馈 |
| 最终选择门禁 | 同文件 583–599 行没有阻止 preferred=null 的最终提交；daemon 375–421 行也不完整校验业务字段 | 合同 587、622、694 行已经补上最终必须选择 A/B/C、固定反馈结构和批准输入校验 |
| 反馈确认与批准 | `gstack/scripts/resolvers/design.ts:1009–1025`：总结、用户确认、五字段批准记录 | 合同 664–706 行保留顺序，改为受管三字段输入、TS 派生 date/branch、原子写和严格回读；不加入 run/session/revision/hash |
| 两份可选独立检查 | `gstack/scripts/resolvers/design.ts:541–726`：Claude 两份检查；Codex 省略；结果进入七项检查；独立日志 | 合同 714–785 行补全“两边终态后才综合”和实际 source；拒绝不写日志，审计记录不参与状态汇总 |
| 七项检查与逐问题决定 | `gstack/plan-design-review/sections/review-sections.md.tmpl:9–88` | 合同 789–916 行保留七项、重新评分、零 finding 证据、一问题一决定；语义由模型判断，结构由 TS 写入 |
| 检查后更新图片 | 同文件 73–79 行：重要变化后一次 regenerate 决定，使用同目录 | 合同 920–938 行明确 regenerate 重走确认；Keep current 只合并 Notes，不重复批准 |
| Approved Mockups | 同文件 145–157 行：四列表、路径、方向、约束 | 合同 991–1054 行改为准确绝对路径、完整列表合并和 TS 渲染；不是新增设计身份 |
| 阶段任务 | `gstack/scripts/resolvers/tasks-section.ts:22–91`：从 finding 得出任务、人工/CC 工时、独立 JSONL、零任务仍有产物 | 合同 1058–1127 行保留业务，使用共享 TS publisher；Plan 先发布，任务不改 Plan 的 Implementation Tasks 节点 |
| Completion 与评分日志 | `gstack/plan-design-review/sections/review-sections.md.tmpl:114–180` | 合同 1198–1279 行保留初末分数、决定、未决，固定 clean 阈值；数字先冻结再写日志 |
| Dashboard、Report 与 Exit | `gstack/scripts/resolvers/review.ts:23–205` 中三个完整生成函数 | 合同 1283–1380、1481 行复用一次严格 Ledger 结果，由 TS 汇总并发布；保留 ParaX 已有 CASE 位置，不照搬上游“Report 必为最后二级标题” |
| Section 与宿主差异 | `gstack/scripts/resolvers/sections.ts:56–96`：Claude 外部 pointer，其他宿主内联；manifest 被动登记 | 合同 1485–1596 行保留此机制；宿主不同不减少七项检查 |

## Problems Already Resolved in the Contract

以下问题已有明确处理，不再新增第二套规则。

1. **发布失败返回旧 Board。** 上游 client 返回旧 id/url，CLI 随即打印发布成功并打开旧页面。合同要求新发布响应才能成功，不能仅换 ID 或打印成功标记；测试还要检查实际页面里的新图片字节。
2. **已完成的旧 Board 仍可能影响同目录。** 上游只阻止 active 同目录发布，done Board 仍在内存。合同要求同目录新发布使全部旧 Board 失效，且异步请求在写入前重新验证有效性。
3. **反馈文件与当前 Board 没有匹配。** 上游 daemon 已附来源，但 resolver 没消费这个来源。合同已有当前 Board reader，不能再用文件存在或 mtime 选反馈。
4. **没有选择也能最终提交。** 合同把最终 preferred 与重新生成 preferred:null 分开，不会为了修最终提交而破坏“不选方案也能要求重做”。
5. **批量生成实现与 sequential 散文不一致。** 合同已明确三个方向逐张生成，不照搬 `variants()` 的内部交错并行。
6. **任务结构由 Shell 拼接且缺工具时跳过。** 合同已由共享 TS 发布独立 JSONL，零任务用 phase-complete，不引入另一个任务发布链。
7. **日志、Dashboard、Report 各算一次状态。** 合同已有一次 render-report、共享筛选结果和最终 unresolved 汇总，不能再让模型自行重算状态。

## Newly Verified Runtime Problems

### Daemon Discovery and Connection

`gstack/design/src/daemon-state.ts:89–94` 把不存在、不可读和 JSON 损坏都返回 null。`daemon-client.ts:96–169` 会将 null 当作没有 daemon 的发现信息继续启动。已有文件损坏并不证明原 daemon 已停止；据此覆盖发现信息可能把仍运行的 daemon 留在一边。

`daemon-state.ts:123–139` 的 health reader 只确认 ok/version，没有确认 activeBoards。`daemon-client.ts:104–117` 随后用 `health.activeBoards > 0` 决定是否拒绝重启。缺字段不等于零，但该表达式会得到 false。

`daemon-client.ts:129–143` 的锁等待分支只要读到可用 health 就返回，没有再次核对期望版本。初始连接分支有的版本限制在这里被绕过。

**最小解决办法：** 继续使用现有 discovery、health 和启动锁。现有发现文件读坏时停止；收到的 health 响应缺少作出生命周期判断所需的字段时停止，不能当作没有 active Board。初始读取、锁等待、锁内重读、启动后确认都使用相同的版本与活动 Board 判断。版本冲突且有 active Board 时不报 attach 成功、不自动终止旧 daemon；不能确认活动数量时也不能按零处理。本条不另改已确认进程不存在、连接无响应或版本不一致且活动数量为零时的原有处理规则。

**验证方法：** 上游 `design/test/daemon-discovery.test.ts:235–284` 使用子进程断言 active 版本冲突不杀旧进程，509–543 行检查同版本并发启动汇合；本轮只读这些测试，没有执行。应沿用同类型方法，补不同版本锁等待、坏 discovery 和不完整 health；同时保留正常首次启动及同版本 attach 的正向用例。

### Reload Failure

`gstack/design/src/daemon.ts:424–453` 在校验并完整读取新 HTML 后才更新页面与 serving 状态。合同 658–659 行却只写发送 reload 然后再次等待，失败表没有明确普通 reload 读取失败或 HTTP 失败的处理。

**最小解决办法：** 等待 reload 成功响应后才宣布更新并进入下一轮 Board 等待。服务端在替换前读取或校验失败时，保留原托管 HTML 和原状态；客户端未取得响应时，只能报告结果未确认，不能声称页面必定没变。不自动发布新 Board、换 URL 或重复请求。这只是补齐当前 reload 的成功、服务端失败与响应未确认三种结果，不建立新的持久状态或恢复队列。

## Taste Mechanism

### Ownership

必须分清业务归属，不能把“共享文件里存在 Taste”推成“每次批准都必须写 Taste”。

| Upstream entry | Actual behavior | Evidence |
|---|---|---|
| Plan Design Review | 当前主模板、Review Section 和它调用的三个设计动态块没有 Taste 更新步骤；批准只写五字段记录 | `gstack/plan-design-review/SKILL.md.tmpl:255–265`；`scripts/resolvers/design.ts:912–1025` |
| Design Consultation | 读取持久偏好作为设计提案参考，不把它当不可违背的约束 | `gstack/design-consultation/SKILL.md.tmpl:138–146` |
| Design Shotgun | 读取持久偏好与近期批准记录；选择和明确拒绝分别调用偏好更新 | `gstack/design-shotgun/SKILL.md.tmpl:151–175` |
| Taste CLI | 独立 approved/rejected 更新；四维 approved/rejected 桶；保留最近 50 条 session；show 做读取时衰减 | `gstack/bin/gstack-taste-update:36–63,172–256` |

ParaX HEAD 的 `bin/parax-design.ts:1120–1123` 也只对 consultation/shotgun 收集 tasteEvidence，并不是 Plan Design Review 的固有批准步骤。这里引用 HEAD 只为确认没有把历史事实说反，不用该旧接线决定新方案。

### Verified Problems and Minimal Corrections

| Problem | Evidence | Minimal correction |
|---|---|---|
| 正式调用不提供四维信号 | Shotgun 模板 172–175 行调用不带 reason；Taste CLI 172–183 行没有 reason 就返回空对象；223–230 行仍追加 session | 保留独立偏好更新，但让对应调用明确提供用户确认的字体、颜色、布局、风格信号。没有可确认信号只记录实际选择，不编造四维值；不能宣称维度已更新 |
| 拒绝的置信度一直为零 | Taste CLI 193–201 行在 rejected 桶只增加 rejected_count，却总用 approved_count 作分子 | confidence 表示所在桶的信号强度：approved 桶用 approved_count，rejected 桶用 rejected_count；保留现有计数与两桶，不新增身份或合并机制 |
| 实际读取绕过衰减 | `scripts/resolvers/design.ts:1032–1038` 直接读原文件；衰减只在 Taste CLI 234–236 行的 show 路径执行 | Skill 消费完成读取时衰减的结果，而不是原始文件；读取不写回，不新增定时任务 |
| producer 与 reader 可能使用不同项目目录 | Taste CLI 66–76 行取 git root basename；共享 slug 的 221–248 行可取 owner-repo，且还支持 override/cache | writer 与 reader 复用同一项目 slug 与状态根，不单独重新推导身份。不为此增加自动搬迁旧数据的机制 |
| 损坏 profile 可能被后续保存覆盖为空数据 | Taste CLI 93–113 行将 parse 错误当 emptyProfile，cmdUpdate 随后 save | 区分没有文件和坏文件；坏文件停止当前偏好更新，保留原文件，报告错误。不自动“修复”为新的空 profile |

“同一个路径被重复调用是否要去重”不能继续沿用 ParaX 旧 runId 倒推。gstack 的实际机制是每次 update 追加一条 session，没有跨调用去重。当前合同没有授权新的去重身份，也没有批准自动重放失败的偏好更新。本次不添加这些机制。

### In-memory Verification

从完整读取的上游文件提取原函数，使用 Bun Transpiler 去除 TypeScript 类型后在内存执行。提取锚点有断言，信号提取同时设置正向和空输入控制。没有执行上游 CLI，没有网络请求、文件写入、daemon 启动或进程信号。

| Exact source evaluation | Observed result |
|---|---|
| extractSignals 不传 reason | `{}` |
| extractSignals 传四个明确维度 | 返回 fonts/colors/layouts/aesthetics 四项 |
| 同一字体连续 approved 三次 | confidence = 0.75 |
| 同一字体连续 rejected 三次 | confidence = 0 |
| 对一周前 confidence=0.75 的信号调用 applyDecay | 约 0.7125；原对象未变 |
| readStateFile 读取损坏 JSON | null |
| healthCheck 收到只有 ok/version 的响应 | 被接受；activeBoards 为 undefined，`> 0` 为 false |
| ensureDaemon 请求 newer，锁等待后读到 older 且 activeBoards=1 | 返回 older 的 attach 成功结果；没有作出版本冲突拒绝 |

这些是原函数的确定性验算，不是已运行完整生产流程，也不算两轮免费矩阵或付费 E2E。

## Proposed Contract Deltas

以下文字均为待确认差异，原合同未改。没有重排章节、改名或借机修改下游合同。

### Daemon Connection Rules

**原文：合同 571、573 行中的相关句子。**

> 固定字段为 `pid`、`port`、`startedAt`、`version`、`serverPath` 和 `cmdlineMarker`。该文件只用于发现并核对本机后台进程，不保存 Board 业务内容。
>
> 没有 active Board 且空闲达到 24 小时时自动退出；存在 active Board 时最多延长四次、每次一小时，达到 28 小时硬上限后退出。普通关闭在存在 active Board 时拒绝执行。运行时版本不一致且仍有 active Board 时，不杀死旧 daemon，返回实际错误并等待用户处理。

**拟在 573 行之后补入：**

> Daemon 的启动与连接复用现有发现文件、health 检查和启动锁。发现文件不存在与现有文件不可读或格式错误必须分开；现有文件读取失败时报告实际错误并停止，不把它当作没有 daemon。收到 health 响应后，先验证运行版本和 active Board 数量；数量缺失或无效时停止当前连接判断，不视为零，也不据此覆盖发现文件或终止进程。初次检查、等待其他进程启动、锁内重读和启动后确认使用相同规则，只对满足期望版本的服务返回连接成功。版本不一致且存在 active Board 时，不终止旧进程，也不返回连接成功。本条不另改已确认进程不存在、连接无响应或版本不一致且活动数量为零时的原有处理规则。
>
> 空闲计时从最近一次成功发布、成功保存当前有效 Board 的反馈或成功 reload 开始；没有发生过这些操作时从 daemon 启动开始。页面 GET 和 progress polling 不重置空闲计时。24 小时与最多四次一小时延长属于同一段连续空闲时间，不是 daemon 启动后无条件只能运行 28 小时。

**依据：** 上述 discovery/health/锁等待问题及 `daemon.ts:138–140,209–229,368–372` 的真实空闲机制。

**影响：** 保留当前目录、字段、状态和容量，不增加存储或队列；让“不能误报 attach、不能误杀 active daemon”覆盖全部分支。定向测试补坏文件、不完整 health、不同版本并发及 GET 不续期。

### Reload Success and Failure

**原文：合同 658–659 行。**

> 6. 向当前 `<BOARD_URL>api/reload` 发送 `{"html":"$_DESIGN_DIR/design-board.html"}`，reload 当前 Board；
> 7. 使用同一个 Board URL 再次等待；

**拟改为：**

> 6. 向当前 `<BOARD_URL>api/reload` 发送 `{"html":"$_DESIGN_DIR/design-board.html"}`。Daemon 完成路径校验和新 HTML 的完整读取后才替换托管页面并返回 reload 成功；替换前读取或校验失败时，保留原托管页面及原状态；
> 7. 只有取得成功响应后，才说明方案已更新并使用同一个 Board URL 再次等待。服务端报错或客户端未取得响应时，报告实际错误并停止当前成功路径，不自动发布另一个 Board或重复请求。未取得响应不证明服务端未执行，不声称页面必定没变；

**失败表拟增加：**

| Failure | Behavior |
|---|---|
| reload fails before the hosted HTML is replaced | preserve the hosted HTML and state; report the actual error; do not publish another Board |
| reload response is not received | report the result as unconfirmed; do not claim success or unchanged server state; do not automatically retry or publish another Board |

**依据：** 上游 `daemon.ts:424–453` 与 `design/test/feedback-roundtrip-daemon.test.ts:143–207` 的同 URL reload 机制。客户端丢失响应不能证明服务端未执行，是请求与响应先后关系的推论，不是本轮已复现的网络故障。

**影响：** 不改变反馈→重新生成→同 ID reload 的順序，只补足结果表达。服务端读取失败用例断言原页面与状态不变；丢失响应的用例只断言客户端未报成功、未自动重试或发布新 Board，不断言服务端一定没更新。

### Effort Format

**原文：合同 1086–1087、1110 行。**

```json
{"effortHuman":"~2h","effortCc":"~15min"}
```

以上是任务示例中的两个字段，完整示例还包含其他任务字段。

> TypeScript publisher 严格读取正式 Plan 和任务输入，绑定准确的 Plan basename 与 commit，生成 JSONL，完成原子发布和严格回读。零任务运行发布一条 `task_count:0` 的 `phase-complete` 记录。

**拟在任务 JSON 示例之后补入：**

> 每条任务分别提供 `effortHuman` 和 `effortCc`，两者均为必填的具体时间，格式固定为 `~<positive integer><min|h|d|w>`，例如 `~30min`、`~2h`、`~1d`、`~1w`。不接受零、负数、小数、范围或仅有大小等级的估算。TypeScript 在输入解析和正式 JSONL 回读时校验同一格式，分别写入 `effort_human` 和 `effort_cc`；展示和发布使用同一份值，不在发布时另行折算。

**依据：** 上游任务机制保留人工与 CC 两项估算；ParaX 已有共享格式位于 `lib/plan-artifact.ts:77–86`，无需新建解析器或格式。

**影响：** 明确原有双工作量要求，不改变任务节点或业务顺序。免费测试证明任一项缺失/非法即失败，以及两项从输入到严格回读不丢失。

### Image Replacement Failure Boundary

**原文：合同 1414 行。**

> 新的调用是一轮新的评审，不复用旧 `PLAN_TEMP`。同一 target 在同一自然日复用相同的 `<screen-name>-<YYYYMMDD>` 目录。A/B/C 图片和 `design-board.html` 使用固定文件名，新写入的同名文件替换原文件；`feedback-pending.json`、`feedback.json` 和 `approved.json` 继续使用各自固定文件名。Review Log 追加保留历次评审记录。

**拟在 1414 行之后补入：**

> 同日同目录覆盖不保存旧图片快照。仍按本节失败表决定停止、提供重新生成或继续 text-only，不因本条改变这些出口。停止后不承诺回滚已经写入的图片或撤销已经完成的批准、Plan、阶段任务及日志写入；报告必须指出最后成功步骤和已经改变的产物。生成失败时，目录中恰好存在的旧同名文件不能作为本轮生成成功的证据，不得据此继续新的 Board 发布或批准。已经批准图片的 Notes-only 更新不重新生成图片，也不重复批准。

**依据：** 上游 `variants.ts:115–137,186–199` 失败不保证删除旧同名文件；当前合同已经选择固定目录覆盖与逐产物发布，而不是图片事务。

**影响：** 明确已选方案的代价，不添加 history、快照、图片事务、hash 身份或恢复状态。不能同时宣称“同名图片直接覆盖”与“失败后全部旧图片仍原样保存”。若以后需要后一个承诺，必须另行修改前一个约束，不能偷偷补机制。

### Approval and Taste Responsibilities

**原文：合同 197、1730 行。** 范围表另列 `lib/design-taste.ts`，见 1720 行，但正文没有定义 Taste 的职责与更新规则。

> 所有消费者统一从正式 Plan 字段、准确设计目录和准确图片路径读取设计事实。这里只适配输入、字段和路径，不改变各 Skill 的业务顺序。
>
> 只有实际读取或写入本合同设计字段、目录、图片、Board、feedback 或 approval 的行可以修改。生成 `.md` 和宿主产物与对应 `.tmpl` 同步。列表中的文件如果在最终调用链中没有生产消费者，则删除文件及其只为该文件存在的调用和测试，不为保留文件而建立替代业务。

**拟在实施范围内补入独立说明，不插入 Phase 3 批准步骤：**

> Standalone Plan Design Review 的批准只保存本次选择和确认反馈，不读取或更新长期 Taste profile。通用 `approval write` 不隐式执行偏好更新，五字段 `approved.json` 不增加 Taste 输入、run、revision 或其他身份。
>
> 共享偏好业务与批准记录分开处理：按 gstack 的对应业务，Design Consultation 读取偏好作为参考；Design Shotgun 读取偏好，并在用户作出选择或明确拒绝时独立更新。不是所有未选方案都算拒绝，也不能从图片路径猜字体、颜色、布局或风格。相关 Skill 和入口尚未进入重构时，不能依据临时没有接通而删除偏好代码；也不能为了保留旧代码而给 Plan Design Review 新增偏好步骤。
>
> 对应偏好机制重构时，保留已有四维和 approved/rejected 两类信号，修正实际信号输入、读取时衰减和拒绝信号置信度。读取与写入必须使用同一项目 slug 和状态根；坏 profile 不当作空 profile 覆盖。不新增自动迁移、自动重放或跨调用去重身份。

**依据：** 上面的 upstream ownership 与五项已核实问题。

**影响：** 明确当前 PDR 不承担 Taste，防止批准接口再次被旧 run 机制绑住。偏好机制的具体 ParaX 命令与输入接线应在对应业务重构时单独明确，本次不新增入口，也不拿未重构调用方来决定合同。上游问题已经明确，但不能把这段职责说明冒充偏好业务已经实施完成。

## Whole-contract Consistency Review

对合同 28 节全部通读；对 17 个 JSON fenced block 逐个做了 JSON/JSONL 解析与字段形状检查。样例语法有效，但这不等于生产 parser 已经实现或测试通过。

| Check | Result |
|---|---|
| 范围 | 单正式 Plan、只做本需求 UI/UX 评审；无 UI 提前退出，与六阶段目标一致 |
| 顺序 | 项目决定/Learning→Plan 修订→系统审计→UI gate→评分/focus→视觉选择→独立检查→七项检查→一次 post-pass→发布→完成，顺序明确 |
| 人与程序职责 | 设计判断、语义合并、用户决定由模型和用户完成；固定结构、字段、写入与回读交 TS。没有把自然语言判断硬编码成 parser |
| Plan 修订 | 业务修改使用同一 PLAN_TEMP；报告发布单独创建新的完整修订。两者用途已明确，不是两个业务 Plan |
| 图片与批准 | 三字段语义输入生成五字段批准；四列表通过准确路径绑定，不需要旧 run 身份 |
| Board 身份 | Board ID 只控制当前网页、feedback 来源和 reload，不进入 Plan 或设计评审 Ledger |
| 用户决定 | 正常 Board 不二次问选哪张；反馈总结必须确认；一 finding 一问题；Keep current 与 Defer 有不同语义 |
| Approved Mockups 合并 | 未涉及 screen 保留；新批准替换对应项；Notes-only 保持路径与方向；删除需明确同意。不能把整表发布误写成只提交本轮新增项 |
| 任务与 TODO | 阶段任务不改正式 Plan 的 Implementation Tasks；Plan 先发布；TODO 决定先做、写入后做；双工作量需补显式格式 |
| 评分与未决数 | Completion 冻结当前数；clean 是 overall>=8 且 unresolved=0；design-complete 要求七项最终都>=8，两者用途不同，不应强行合并 |
| 独立检查日志 | 只保留取得结果的来源与问题状态；不进入 Dashboard/Report/门禁；本轮主评审仍完成七项检查 |
| 总报告 | 同一次严格 Ledger 读取，按 Plan 和七天窗口选择最新记录；当前与其他评审未决数由 TS 汇总；不因当前 clean 隐藏其他未决 |
| 失败边界 | 已有分步失败顺序合理，但需补 daemon 未知状态、reload 失败和“没有全流程回滚”的明确文字 |
| 宿主 | Claude 外部 Section 与可选双检查；Codex 内联并省略双检查；两个宿主都完成七项检查；图片继续用 Codex imagegen |
| 验证 | 机械规则用定向免费验证；六类 paid lane 验模型行为；两轮要求保留。不把尚未迁移下游的失败当本阶段完成度判据 |
| 共享业务边界 | 原合同只列 Taste 文件，没有说明业务归属；需补职责，不能由文件名或临时调用断接决定保留/删除 |

综合判断：六阶段主方案是可执行的，补文不需要新增目录、身份、状态机或跨文件事务。原合同不宜直接称为“全部闭合”：上述连接与失败出口应写清；Taste 则需要明确归属并与本次批准拆开。尚未重构的下游不作为此次评判依据。

## Verification Plan

当前没有运行 Bun 单元测试、Browser 测试、构建、类型检查或 paid E2E。只完成源码阅读、合同样例解析与上游纯函数的内存验算。

后续当前机制的定向验证应沿用 gstack 对应类型的方法，而不是用测试名称证明完成：

- daemon discovery：真实短子进程，检查启动/attach 数量、版本、原 PID 存活和错误输出；补锁等待不同版本与坏 health。测试 HOME、状态根、TMPDIR 隔离。
- Board：实际生成内嵌 PNG 的页面，通过 HTTP 发布/反馈/reload；比较返回 URL 页面里的真实图片内容，不只比较 ID。
- 失效请求：暂停在读取请求体阶段，再发布替换 Board，释放旧请求，核对当前反馈与 HTML 没被覆盖。
- reload：成功沿用同 ID/URL；失败保留原托管 HTML，不出现新 Board 成功结果。
- approval：三字段受管输入到五字段产物；Board、直接反馈和 server startup fallback 走同一个 writer；严格回读后才允许 Plan 写入。
- Plan：完整列表更新、未涉及项保留、Notes-only 保持原路径方向、用户明确删除；每次 writer 之后严格读取。
- tasks：human/CC 两项从 closed 输入、校验、JSONL 发布到回读；零任务仍有 phase-complete；正式 Plan 任务节点字节不变。
- 日志与报告：冻结分数和决定数；一次 Ledger 读取生成 Dashboard/Report；报告对多评审未决数汇总但不改各自状态。
- paid：仅原合同六类模型行为 lane，不扩张成图片/Board/全部后续 Skill 的巨型一条龙。

## Delivery Boundary

本轮已经完成上述范围的上游机制与合同纸面梳理，并给出了具体拟改文字。尚未完成的是用户对这些合同差异的确认、实际合入以及之后的生产实施和两轮验证；没有把这三者说成已经完成。

原合同、gstack 和生产代码保持不动。先前对尚未重构下游的调查不作为本报告的缺陷依据，也不触发删代码、兼容分支或恢复旧身份。
