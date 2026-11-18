# gen-design-html-policy

## Purpose

`scripts/resolvers/gen-design-html-policy.ts`：生成单页原型的来源选择、实现、预览和交付规则。占位不带参数；宿主名只转交给 [Browser Capability Probe](gen-browser-capability-probe.md)，以便在第一次浏览器操作前使用对应的探测规则。

用户指定的准确来源、流程已选定的 Plan 优先。采用 Plan 时消费同一份完整快照。没有指定来源才分别查询批准记录、成品、正式 Plan 和未批准的变体。按 `approved.json`、成品记录的 `metadata.html_file`、变体 PNG 各自的修改时间选同类候选；清单顺序、目录日期和 `finalized.json` 的修改时间都不参与成品排序。成功查询没有候选就略过。变体运行一次 `find`；没有输出且诊断明确指出查询根目录缺失时，静默略过。其余非零结果保留原诊断，不把未知当缺失。查询出错时保留其他查询结果和用户已选的来源；只有已知满足条件才进入默认分支。

A 有批准图：选中列表行时用它的准确目录和五个批准字段；只给目录且没有这份结果时，用 `approval read` 读取。另看实际批准 PNG，结合反馈和适用 Plan。只有同一任务有旧成品才问 Evolve 或 Start fresh。Evolve 在选定后读准确目录的最新 `metadata` 和完整 `content`，保留后来的手改；直接给的普通原型读源码。Start fresh 沿用选好的批准图和适用 Plan。B 已知无批准图、有 Plan 或变体：提供 Shotgun、已有正式 Plan 时按 Plan 生成，或使用用户给的 PNG。C 已知无批准图、Plan 和变体：推荐前置设计或按自由描述生成。一条变体路径不产生批准。来源属于不同任务时先说明路径和用途，再请用户选择。

一次只做一页。展示时保留原页面名和用户给出的路径写法，`finalized prepare` 与保存输入的 `screen` 共用一个由小写字母、数字和连字符组成的标识，如 `Queue details` 对应 `queue-details`；缺少页面名才问。保存目录以 `prepare` 返回的 `designDir` 为准。

先选本页的 Pretext 方案并说明理由。简单布局、卡片网格用 `prepare` 和 `layout` 的测量结果；聊天页面用 `walkLineRanges` 的回调计行；内容密集的页面用 `layoutNextLine` 从 `line.end` 继续；后两种都先用 `prepareWithSegments`。复杂排版用 `layoutWithLines`，按行序号和行高放置每一行；返回行数乘行高是这些行的总高度。然后检测 React、Svelte 或 Vue：没有就生成独立 HTML；有就问生成独立 HTML（推荐）还是该框架组件，选组件才问 TypeScript 或 JavaScript。

独立 HTML 在模板中放一处 `<!-- PARAX_PRETEXT_BUNDLE -->`，由 `parax-design-html.ts inline` 内联运行时已提交的 `assets/pretext/pretext.js`（同目录保留 LICENSE），使用返回的 `targetPath` 预览。仅当 bundle 缺失或不可读时，改从 `https://esm.sh/@chenglou/pretext` 导入，并在 `<!-- FALLBACK: ... -->` 中注明实际原因。模板标记或写入出错就报告该错误、处理对应步骤。框架组件先说明项目依赖和锁文件的改动、取得批准，再用锁文件对应的包管理器（bun、pnpm、yarn；没有就用 npm）固定安装 `@chenglou/pretext@0.0.8`，从 `@chenglou/pretext` 正常导入。

生成、预览和 Iterate 都使用独立工作稿，沿用所选格式的扩展名。Evolve 以选定源码为起点；只有批准后的 writer 发布 `finalized.*`，同页当天再次准备目录也不提前覆盖正式源码。向用户提供真实预览。每轮反馈提问前展示本轮采用的准确 PNG；没有采用图片就跳过展示。局部修改及 Iterate 返回也按这个顺序。未运行的视口检查如实说明。

页面批准后，沿用入口的根规范结果。仅 `missing` 时在保存成品前给出导出机会，按 [Design System Policy 的 html 分支](gen-design-system-policy.md#branches) 处理；读取或可选导出失败只影响依赖规范的步骤，已批准页面照常保存。成品保存失败也保留已成功的规范导出。

`finalized write` 接收 `source_mockup`、`source_plan`、`mode`、`pretext_tier`、`framework`、`iterations`、`screen`。两个来源字段只记实际采用文件的规范化绝对路径，在选源读取时解析一次，未采用的填 null。approved-mockup 记录本轮明确采用的 PNG（包括用户自带的图）及实际采用的正式 Plan 或 null；不新建上游批准。plan-driven 只有正式 Plan；freeform 两项均为 null；evolve 各自记录本轮继续采用的图和 Plan，其余为 null。`framework` 为 vanilla、react、svelte 或 vue，`iterations` 只计本次初稿之后实际修改的轮数。

writer 在设计目录写入 `finalized.html` 或 `finalized.tsx`、`.jsx`、`.svelte`、`.vue` 及同目录 `finalized.json`，补齐 `html_file`、`date`、`branch`。消费它在锁内严格读回的 `designDir`、十字段 `metadata` 和完整 `content`：核对目录、本次保存信息与获批源码，交付 `metadata.html_file`。成功后无需另起 reader。保存明确失败就报原错，保留此前的成果，不交付旧文件充作本次保存；写入结果未明才读准确目录核实，再决定是否重试。

## Flow

```text
有准确来源或已选 Plan → 使用选定输入；否则分别发现批准、成品、Plan 和变体
  → 成功的空结果、无候选且明确缺少变体根目录：略过；其他查询失败 → 报原错并保留其他结果，只走条件已知的分支
  → A 有批准图：准确批准记录＋PNG；同任务有旧成品 → Evolve 读取最新源码／Start fresh 沿用所选图
  → B 无批准图，有 Plan 或变体：Shotgun／按已有 Plan 生成／用户给图；C 都没有：前置设计／自由描述
确认本页来源 → 用保存标识准备目录 → 分析 → 选排版方案 → 确定独立 HTML 或组件及语言
  → 独立 HTML 内联 bundle，缺失或不可读才用 CDN；组件说明依赖改动，获准后安装固定版本
生成并预览独立工作稿（Iterate 继续改工作稿）→ 浏览器可用：四宽度和交互检查；不可用：沿用用户预览，说明未执行项
  → 展示本轮采用的图（无图跳过）→ 询问反馈 → 局部修订后回到预览；十轮时问继续或结束
页面批准 → 根规范缺失才给导出机会，跳过或导出失败均继续 → 用实际采用的绝对来源路径保存工作稿，用 writer 的读回结果交付
  → Copy 单独批准；Iterate 保留模式、回到预览；Done 不改项目源码
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 来源发现 | 准确来源优先；各项独立，失败时保留有效结果 | 分别消费两份列表、变体路径和 Plan 选择；单次变体查询按原诊断区分根目录缺失与访问失败；批准查询失败不走默认无批准分支 | 实际退出状态、原诊断和保留的来源 |
| 来源选择 | 按 A/B/C 及同任务条件选择；冲突先确认 | 选中行给批准字段，实际 PNG 给像素；Plan 行沿用记录路径；Start fresh 保留所选图 | 准确路径、反馈和采用的参考 |
| Evolve | 保留用户修改及本次实际采用的来源 | 选中成品后读最新严格结果；普通原型读文件；所选来源读取失败只停依赖它的步骤 | 完整源码及后续手改 |
| 准备与实现 | 准备、保存共用标识；先选排版，再选框架 | 内联成功用实际目标，只有 bundle 不可读才回退；组件安装先获准 | 标识、真实目录、排版接口与生成路径 |
| 预览与反馈 | 浏览器不可用时沿用已有预览；修订与 Iterate 均展示采用的 PNG | 预览独立工作稿；可用时检查 375/768/1024/1440、交互、Console、网络和 DOM；无图直接提问 | 探测位置、四宽度和反馈顺序 |
| 规范导出 | 页面确认后仅根规范缺失才给机会 | 引用公共 html 分支；读取及可选导出失败跳过相应步骤，独立保存页面 | 导出时机、失败出口和保留结果 |
| 保存 | 七项输入加三项派生字段；非空来源是实际采用的绝对路径，正式成品由 writer 发布 | 对照 writer 返回的目录、十字段与全文，交付准确路径；结果未明才读目录 | 正常返回、明确失败、独立读取后来的改动 |
| 后续 | 新建或修改项目文件都要单独批准 | Copy 只对已有目标先读旧内容；Iterate 保留模式，只计实际修订；Done 不动源码 | 权限与停止点；不写 TODOS.md，只推荐 Review |

## Dependencies

[Browser Capability Probe](gen-browser-capability-probe.md)；[Design System Policy](gen-design-system-policy.md#branches) 的 html 分支；parax-design.ts 的 approval/finalized/system；parax-design-html.ts；parax-browser.ts。

## Tests

`test/gen-design-html-policy.test.ts`、`test/design-html-consumption.test.ts`；生产 writer 与 Pretext 测试提供接口依据。生成规则的验证不启动浏览器或设计模型。
