# gen-design-review-policy

## Purpose

`scripts/resolvers/gen-design-review-policy.ts`：生成真实运行页面的设计审计规则。

`{{DESIGN_REVIEW_POLICY}}` 不带参数，构建时只把宿主名传给 [Browser Capability Probe](gen-browser-capability-probe.md#purpose)。审查需要真实运行的页面；Plan、批准图和原型按用户选择读取。模式决定检查范围，修改源码、提交和需要用户完成的浏览器操作各按原有授权执行。

## Flow

```text
确定运行目标和范围；已有目标但未选模式时默认 Full → 读取选定参考，Plan 图片保留原键并按原行打开解析后的 PNG；读错或读到与 Plan 批准约束冲突的图片，只影响相应对照
→ 探测浏览器能力 → 可用后按本轮 Scope 建主报告
→ 逐页审查：先核对落地 URL 和快照；每确认一项问题就连同截图写入报告，每完成一节就写入该节
  ├─ 目标页可用 → 三档截图结束或中途失败后，若已改变视口则恢复已知的原尺寸；查看并向用户展示拍到的图片
  │              → 独立读取控制台及网络结果，用对应截图核对选定参考，按约定范围检查真实交互
  └─ 需要用户操作 → handoff 并展示返回的 URL → 等用户确认 → 单独 resume
                    → 用返回的 URL 和快照确认目标；仍受阻就保留已做的审查，不采集该页证据
→ 本轮页面审查结束后写修复前评分
→ 有同 URL 的选定旧基线时，沿用已读回的匹配结果或先读全文，再比较并写 Regression 节；旧问题只在本轮有对应复查证据时记为已解决。没有同 URL 旧基线就跳过读取和比较；旧基线正是本轮写入目标时，读取旧基线或保存比较节失败都保留原记录，暂缓覆盖
→ 可以写入时，各模式都保存本轮基线；基线未保存就保留审查，暂缓本轮修复、终评分和发布。显式 Regression 缺比较节时仍不发布
  ├─ 获准修复 → 在干净工作区按影响从高到低逐项修复、复测；源码解决不了的项记 deferred 和原因
  │            → 最终复查约定范围内所有受影响页面，注明未覆盖处；目标图和对应状态的 after 图齐全才做两图核验
  │            → 结果写回原问题；实际评过分才写 final，评分下降时标明本轮修复前后的等级
  └─ report-only → 不改源码、不做修复后复查，未修项写 deferred 和原因
→ 必需节、基线和每项处置齐全后 finalize，使用返回的主报告、摘要和索引路径交付
→ 已有根 TODOS.md 的获准后续单独执行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 五种模式 | 沿用指定模式和较小的页面范围；已有目标但未指定模式或深度时默认 Full，在 Scope 写明准确模式名称 | Full：5-8 页和关键流程；Quick：首页加两个关键页、第一印象、设计系统及缩减清单；Deep：10-15 页和范围内全部交互；Diff-aware：特性分支未给目标时按前端改动定位路由和共享影响；若运行地址未知，先在常用的本地开发端口查找该项目；找不到时只问运行 URL，沿用已定模式和页面范围。用实际运行地址解析路由，得到 Scope 和导航所用的页面 URL；模式未定时选 Diff-aware；Regression：本轮完整审查加同 URL 历史比较 | 模式决定审查范围和必需报告节；主分支未给目标时询问运行 URL |
| 参考 | 只用选定的材料；读取失败保留选择、报原错，继续独立的页面审查，受影响的对照记为未完成 | 正式 Plan 保留同一快照中每行 `path` 原键供 CASE 关联。`paraxStateRoot` 来自 `lib/config/settings.ts`，`mockupPaths` 来自 `lib/services/plan.ts`。用该 Plan 的 `slug` 调用 `mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))`，一次解析全部行，按适用行的原下标打开返回的本地 PNG；同一项对照的两份已读批准记录指向不同图片时，即使对照未完成，也说明路径分歧及其影响；保留 Plan 记录图，实际采用时注明准确路径。读到的像素与 Plan 批准约束确有冲突时，说明冲突、停用该图对照，继续使用已读 Plan。选定目录批准时用对应 PNG 和反馈。用真实页面同状态截图对照选定的适用约束，在报告写具体观察和覆盖限制；正式原型使用同一次读取返回的完整 `metadata` 和 `content` 作实现参考 | Scope 的 `references` 仅列已消费的当前项目正式 Plan 引用和实际读取文件的准确绝对路径 |
| 建报告 | 浏览器探测通过后，按 `url, mode, pages, references, limitations` 建本轮 Scope | `report-create` 自行校验同日同域旧报告，返回本次 `reportPath`；不沿用旧问题或评分 | 真实写入错误只停依赖该写入的步骤，不换日期或覆盖旧证据 |
| 页面确认与交接 | 默认 Profile、守护进程状态和日志随[浏览器运行目录](../../browse-doc.md#runtime)按项目和工作树隔离；仅用户选定时使用绝对路径 `--profile`。先核对落地 URL 和页面快照；仅用户能解决的阻塞才交接同一浏览器上下文 | 展示 `handoff` 返回，等用户确认后另行 `resume`，用其 URL 和快照判断是否到达目标 | 仍受阻就报告该页状况，不轮询登录，不拿受阻页截图作目标页证据 |
| 响应式截图 | 每个已确认的页面在 375×812、768×1024、1280×720 三个视口各截一张整页图 | 先取得原视口，再逐档设置尺寸、截图；截图结束或中断时，最后成功设置的尺寸与已知原尺寸不同时才恢复。取不到原尺寸只略过恢复；设尺寸或截图失败就停该组。已确认且仍可检查的页面分别读取控制台和网络结果，单项失败不丢其他结果；问题及修复前后按对应状态另取证 | 查看每张实得 PNG 时同时给用户展示；三张都拍到就都展示，部分成功就展示已有图片。使用返回的准确路径，不覆盖已引用的图 |
| 逐项记录 | 新问题给本报告内的下一个 `FINDING-NNN`，后续沿同一编号更新 | 新增时给 `title, impact, category, page, evidence, observation, recommendation`；`impact` 取 `high`、`medium` 或 `polish`，`category` 用 `categoryGrades` 的十个键之一；`evidence` 及提供时的 `before, after` 都用非空的绝对 PNG 路径数组 | 每项在发布前有实际的 `fixStatus` 和 `fixResult` |
| 评分与历史比较 | 修复前评分和实际评出的终评分采用同一口径：每类从 A 起，每个 high 问题降一档，medium 降半档，polish 不扣分，最低 F。Design Score 中，hierarchy、typography、spacing 各占 15%，color、interaction、responsive、content 各占 10%，aiSlop、motion、performance 各占 5%。AI Slop Score 单独评级并说明理由。先写修复前的两项评分、十类等级和理由；Regression 及其他模式遇到同 URL 旧基线时，消费选定旧基线后才覆盖本轮固定目标 | 复用已通过 `baseline-read` 读回的同 URL 结果（显式 Regression 只给 URL 时通过 `baseline-list` 选同 URL 的最新逻辑路径；未读过的选定记录先执行 `baseline-read`） → 按旧问题的标题、类别和本轮页面证据对照，写 `Regression`：`categories` 每类给 `previous, current, change`，`newFindings` 和 `resolvedFindings` 给正文 → `baseline-write` 写本轮六字段基线 | 旧基线每项仅有 `id, title, impact, category`，不跨报告按编号配对。本轮复查到对应页面和状态才据实记为已解决，未覆盖就写限制。读取旧基线或保存比较节失败时，报实际错误并保留本轮审查。旧基线与本轮写入目标同路时，保留原记录，直到旧基线已读、已比较且比较节保存成功；路径不同时，只略过这次历史比较，本轮基线仍可保存。显式 Regression 缺比较节时保留本轮结果、不发布。本轮基线写入失败就报原错，保留审查、暂缓本轮修复、终评分和发布，不换路径 |
| 获准修复及核验 | 修复前先确认问题，获准项按 high、medium、polish 的顺序处理。有该项修复目标图时，参照它修改；每修完一项就回到受影响的页面复测，把结果写回原问题后再做下一项；源码解决不了的项记 deferred 和原因。最终复查约定范围内所有受影响页面，注明未覆盖处；有该问题的目标图和同页同状态的实际 after 截图才执行[两图核验](#target-verification) | 沿原编号更新实际修复、文件、证据和处置；已有真实提交号才写 `commitSha`，实际改过的文件用 `filesChanged` 记录，提供时须为非空列表且每条路径都含非空白字符；实际复查评分后才写 final；两项总评中有下降的，在报告里标明该项修复前后的等级 | 有效 `pass:false` 记不符合；无目标时跳过；有目标但缺同页同状态的 after 图时，跳过比较并在原问题的 Fix Result 写明缺图原因；命令失败或返回无效记未核验原因 |
| report-only | 不改源码，不做修复后复查 | 未修项记 `deferred` 和实际原因；没有实际评估就保留空的 final | 有效的本轮基线和报告仍可独立完成 |
| 发布与后续 | 所有模式需 First Impression、Inferred Design System、Scores、Quick Wins；除 Quick 外还需 Interaction Flows、Cross-Page Consistency；Regression 还需比较节 | `report-finalize` 核对本轮持久基线及各项处置，在同一事务保存项目库主报告和索引。成功后交付本次写入索引的同一份摘要，并使用返回的报告路径、全文、各节、问题、评分及 `indexPath` | 结果未明才用 `report-read` 核实准确报告。发布后才按授权处理已有根 TODOS.md，缺失就略过，其读写失败保留已发布报告 |

<a id="target-verification"></a>

## Target Verification

两图核验使用 `bun "${PARAX_ROOT}/bin/parax-design.ts" verify --mockup "<exact target PNG>" --screenshot "<exact actual screenshot>"`。输入只有准确目标图与真实截图。

接口复用 Codex 图片比较执行逻辑和真实认证边界，读取两张实际图片，比较布局、字体、颜色、间距和元素，忽略抗锯齿等渲染微差；使用 Codex 比较执行器，调用时使用缓存搜索（`web_search="cached"`），不在本工具复制凭证。

成功时返回 `pass`、`matchScore`、`diff`；`diff` 保留 `differences`、`summary`、`matchScore`，差异项为 `area`、`description`、`severity`。使用实际模型结果，分数为 0-100，严重程度为 high、medium、low；仅当分数至少 70 且没有 high 差异时 pass 为 true，否则为 false。TS 校验分析结构并计算同一条件，不由主模型另报一个通过结论。未取得有效分析时走错误出口，不填假分数、空差异或伪造的 pass。

调用发生在最终页面复查时，输入必须属于同一问题和对应页面状态。调用这一步的流程把准确两图路径、实际通过/失败与具体差异写入已有 finding 的 Fix Result；没有目标时不强制调用，实际不可用、调用失败或无效返回时写明未核验原因。结果不代替浏览器复测、最终评分和用户授权。

## Dependencies

gen-browser-capability-probe.ts；`parax-plan.ts read-published`；`parax-design.ts approval read`；`parax-design.ts finalized read`；parax-design.ts audit/verify；Codex 图片比较执行逻辑；parax-browser.ts；共享设计系统 writer。

## Tests

test/gen-design-review-policy.test.ts，以及设计 CLI 与两图比较的定向测试。覆盖准确两图输入、无 Plan/CASE/QA 独立调用、70 分边界、高严重度差异、正常不符合与调用失败的区分、结果进入原 finding；QA 行为由 QA 的验证覆盖。真实浏览器、图片生成和模型比较不在免费文本断言内，实际付费场景另行批准。
