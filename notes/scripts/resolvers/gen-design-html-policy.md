# gen-design-html-policy

## Purpose

`scripts/resolvers/gen-design-html-policy.ts`：生成单页原型的来源选择、实现、预览和交付规则。模板按步骤显式传入 `DESIGN_HTML_POLICY:source`、`:build`、`:preview`、`:save`，分别对应选源、构建、预览和保存。宿主名只转交给 [Browser Capability Probe](gen-browser-capability-probe.md)，以便在第一次浏览器操作前使用对应的探测规则。

Step 0 消费选择规则，再选来源；构建、预览、保存分别在对应步骤展开。用户指定的准确来源、流程已选定的 Plan 优先。采用 Plan 时消费同一份完整快照。没有指定来源才分别查询批准记录、成品、正式 Plan 和未批准的变体。批准按项目库更新时间，成品按 `metadata.html_file` 的修改时间，变体按 PNG 修改时间选同类候选；两份列表分别一次批量查询，按对应时间降序，同值按完整路径降序。批准列表返回 `designDir`、`approval` 及 批准更新时间 `mtimeMs`；成品列表返回 `designDir`、`metadata` 及 `metadata.html_file` 的 `mtimeMs`，不含源码全文。项目库或记录缺席时返回空列表。单条损坏或源码为空文件时告警并跳过，全部候选损坏或数据库查询失败时报错。成功查询没有候选就略过。变体运行一次 `find`；没有输出且诊断明确指出查询根目录缺失时，静默略过。其余非零结果保留原诊断，不把未知当缺失。查询出错时保留其他查询结果和用户已选的来源；只有已知满足条件才进入默认分支。

A 有批准图：选中列表行时用它的准确目录和五个批准字段；只给目录且没有这份结果时，用 `approval read` 读取。另看实际批准 PNG，结合反馈和适用 Plan。同一任务有旧成品时，用户已说要接着改或从头做，就按这个选择继续；没选才问 Evolve 或 Start fresh。Start fresh 沿用选好的批准图和适用 Plan。从批准图新建页面时，按图还原布局和尺寸，不为简化代码改变设计；用户明确要求的修改照做，系统级样式沿用适用的根规范。B 已知无批准图、有 Plan 或变体：若找到候选变体，先把选中的 PNG 展示给用户，它仍是未批准的参考。提示用户可选 Shotgun 或提供自己的 PNG；只有已有正式 Plan 时才提供按 Plan 生成。C 已知无批准图、Plan 和变体：推荐 `/parax-design-consultation`、`/parax-design-shotgun`，或取得正式 Plan 后使用 `/parax-plan-design-review`，也可按自由描述生成。B 选 Shotgun 或 C 选前置设计时，告诉用户先运行所选入口，完成后再回来；本次到此结束，不询问页面名或准备目录。一条变体路径不产生批准。打算合用的资料有冲突时，沿用用户已明确的选择；用户还没说清楚用哪几份，才列出各自的准确路径和用途，请用户选择。

Evolve 使用选定页面的最新源码。无论用户直接给出正式成品，还是从候选中选了它，都用 `finalized read "<exact-design-dir>"` 从准确目录一次取回 `metadata` 和完整 `content`，保留用户后来改过的内容。正式成品读取失败时，报告原错，只停止依赖该页源码的步骤。普通原型直接读完整源码。

一次只做一页。展示时保留原页面名和用户给出的路径写法，`finalized prepare` 与保存输入的 `screen` 共用一个由小写字母、数字和连字符组成的标识，如 `Queue details` 对应 `queue-details`；用户和所选来源都没给页面名时才问。保存目录以 `prepare` 返回的 `designDir` 为准。

先选本页的 Pretext 方案并说明理由。简单布局、卡片网格用 `prepare` 和 `layout` 的测量结果；聊天页面用 `walkLineRanges` 的回调计行；内容密集的页面用 `layoutNextLine` 从 `line.end` 继续；后两种都先用 `prepareWithSegments`。复杂排版用 `layoutWithLines`，按行序号和行高放置每一行；返回行数乘行高是这些行的总高度。独立 HTML 的文字可直接编辑；编辑后按所选的 Pretext 方案重新测量新文字并排版。Evolve 沿用所选源码的格式和语言，用户明确要求转换时才改。新建页面时检测 React、Svelte 或 Vue：没有就生成独立 HTML；有就按用户指定的格式生成，没选格式才问要独立 HTML（推荐）还是该框架的组件。生成组件时，用户和所选源码都没定语言才问 TypeScript 或 JavaScript。

独立 HTML 在模板中放一处 `<!-- PARAX_PRETEXT_BUNDLE -->`，由 `parax-design-html.ts inline` 内联运行时已提交的 `assets/pretext/pretext.js`（同目录保留 LICENSE），成功时使用全局 `Pretext` 和返回的 `targetPath` 预览。仅当 bundle 缺失或不可读时，改从 `https://esm.sh/@chenglou/pretext` 导入，聊天场景需要行文本时一并导入 `materializeLineRange`，直接预览回退工作稿，在 `<!-- FALLBACK: ... -->` 中注明实际原因。模板标记或写入出错就报告该错误、处理对应步骤。组件工作稿留在外部设计目录，预览构建器从业务包的 `node_modules` 解析 `@chenglou/pretext`。项目已将该依赖固定为 `0.0.8` 且组件可直接导入时，沿用现有依赖。需要安装或调整版本时，先说明项目依赖和锁文件会有哪些改动，获准后安装 `@chenglou/pretext@0.0.8`。项目有 bun、pnpm 或 yarn 锁文件时用对应的包管理器，其余情况用 npm，包括只有 `package-lock.json` 或没有锁文件的项目。

生成、预览和 Iterate 都使用独立工作稿，沿用所选格式的扩展名。Evolve 以选定源码为起点；只有批准后的 writer 发布 `finalized.*`，同页当天再次准备目录也不提前覆盖正式源码。向用户提供真实预览。预览命令在项目 `browser/` 下创建本轮临时目录，次工作树中的 `responsive` 会把截图写到[当前工作树的浏览器运行目录](../../browse-doc.md#runtime)。按 `result.captures[]` 中的 `width` 匹配四个宽度，用同一项返回的 `path` 打开并展示截图，不从请求目录推算文件位置。首次询问反馈前，内联展示已经取得的视口截图。每轮反馈提问前展示本轮采用的准确 PNG；没有采用图片就跳过这张参考图。局部修改及 Iterate 返回也按这个顺序。用户已认可页面就进入保存；实际修改满十轮、用户还没决定时才问继续还是结束。未运行的视口检查如实说明。Iterate 沿用当前预览；最终离开预览时，只停止本次启动的临时预览服务。

页面批准后沿用已有的根规范读取结果。只有读到 `missing` 且本次调用中用户尚未选择时，才在保存成品前询问是否导出，按 [Design System Policy 的 html 分支](gen-design-system-policy.md#branches) 处理。同一次调用再次保存时，成功导出就沿用已有的 `canonical` 读回；用户选过 Skip 且未改变主意时不再询问。读取或可选导出失败只影响依赖规范的步骤，已批准页面照常保存。成品保存失败也保留已成功的规范导出。

`finalized write` 接收 `source_mockup`、`source_plan`、`mode`、`pretext_tier`、`framework`、`iterations`、`screen`。保存时核对 `source_plan` 的 `parax-plan://<slug>/<plan_key>` 项目归属和正式编号，只关联活行 `plan_id`，不重读正文。已选方案撤下时保留原引用，关联留空。`source_mockup` 用实际采用的 PNG 规范化绝对路径，未采用的来源填 null。approved-mockup 记录本轮明确采用的 PNG（包括用户自带的图）及实际采用的正式 Plan 或 null；不新建上游批准。plan-driven 只有正式 Plan；freeform 两项均为 null；evolve 各自记录本轮继续采用的图和 Plan，其余为 null。`framework` 为 vanilla、react、svelte 或 vue，`iterations` 只计本次初稿之后实际修改的轮数。

writer 在设计目录写入 `finalized.html` 或 `finalized.tsx`、`.jsx`、`.svelte`、`.vue`，按运行键将元数据写入项目库 `finalized`，补齐 `html_file`、`date`、`branch`。使用写入命令直接返回的 `designDir`、十字段 `metadata` 和完整 `content`：核对目录、本次保存信息与获批源码，交付 `metadata.html_file`。成功后无需另起 reader。保存明确失败就报原错，保留此前的成果；同格式覆盖后若数据库提交失败，writer 恢复原稿。交付时不拿旧文件充作本次保存；写入结果未明才读准确目录核实，再决定是否重试。用户已经说了这次保存后要做什么，就沿用这个选择；没选才问要复制到项目、继续修改还是结束。

## Flow

```text
有准确来源或已选 Plan → 使用选定输入；否则分别发现批准、成品、Plan 和变体
  → 成功的空结果、无候选且明确缺少变体根目录：略过；其他查询失败 → 报原错并保留其他结果，只走条件已知的分支
  → A 有批准图：准确批准记录＋PNG；同任务有旧成品 → 沿用已选的 Evolve 或 Start fresh，没选才问；Start fresh 沿用所选图
  → B 无批准图，有 Plan 或变体：先展示已有的候选 PNG → Shotgun／用户给图；有正式 Plan 才提供按 Plan 生成；C 都没有：前置设计／自由描述
  → B 选 Shotgun 或 C 选前置设计：告知所选入口，结束本次 HTML 流程；其余选择继续
准备合用的来源有冲突 → 已有选择就沿用；未决定才说明路径和用途，请用户选择
选定 Evolve 来源 → 正式成品从准确目录一次取回元数据和全文（读取失败时报原错，只停止依赖该页源码的步骤）；普通原型读完整源码
确定本页来源和名称（用户和来源都没给名称才问）→ 用保存标识准备目录 → 分析 → 选排版方案 → Evolve 沿用源码格式和语言，除非用户要求转换；新建按项目框架选格式，只问未定项
  → 独立 HTML 内联 bundle，缺失或不可读才用 CDN；组件直接复用已固定且可用的版本；需要安装或调整版本时，说明改动并获准后再安装
生成并预览独立工作稿（Iterate 继续改工作稿）→ 浏览器可用：按返回宽度找到各档截图，按返回路径读图并做交互检查；不可用：沿用用户预览，说明未执行项
  → 首次提问前展示已有视口截图；每轮展示采用的参考图（无参考图跳过）→ 询问反馈 → 局部修订后回到预览；已批准就进入保存，满十轮仍未决定才问继续或结束
根规范读取失败 → 报原错，跳过依赖根规范的步骤（含导出）；页面获批后照常保存
页面批准 → 沿用已有根规范读取结果，根规范缺失且尚未作选择才询问导出；再次保存沿用成功导出的读回或已选的 Skip，跳过或导出失败均继续 → 保存工作稿：未采用的来源填 null，`source_mockup` 非空时用实际采用的 PNG 规范化绝对路径，`source_plan` 非空时用当前项目选定的 `parax-plan://<slug>/<plan_key>` 引用
  → 成功：核对 writer 直接返回的写入回执后交付；明确失败：报原错，保留已有成果，不交付旧文件
  → 结果未明：读准确目录，核对元数据和全文；匹配就交付、不重写，否则再决定是否重试
交付后 → 沿用用户选的去向，未选才问；Copy 单独批准；Iterate 保留模式和当前预览，实际修改才计数；Done 不改项目源码
最终离开预览 → 只停止本次启动的临时预览服务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 来源发现 | 准确来源优先；各项独立，失败时保留有效结果 | 分别消费两份列表、变体路径和 Plan 选择；单次变体查询按原诊断区分根目录缺失与访问失败；批准查询失败不走默认无批准分支 | 实际退出状态、原诊断和保留的来源 |
| 来源选择 | 按 A/B/C 选源；同任务有旧成品时沿用已选模式，没选才问；要合用的来源冲突且取舍未定时，说明路径和用途再问 | 选中行给批准字段，实际 PNG 给像素；Plan 行沿用记录路径；Start fresh 保留所选图；B 先展示已有候选图，仅有正式 Plan 才提供按 Plan 生成；选 Shotgun 或前置设计就告知入口，本次在准备目录前结束 | 准确路径、所选来源或前置入口 |
| Evolve | 保留用户修改及本次实际采用的来源 | 正式成品无论直接指定还是从候选中选定，都从准确目录一次读取元数据和全文；普通原型直接读源码；读取失败只停依赖它的步骤 | 完整源码及后续手改 |
| 准备与实现 | 用户和来源都没给页面名才问；准备、保存共用标识；先选排版，再确定输出格式 | Evolve 沿用源码格式和语言，除非用户要求转换；其余只问未定项；内联成功用实际目标，只有 bundle 缺失或不可读才回退；组件复用已固定且可用的依赖，需要安装或调整版本时才申请安装批准 | 标识、真实目录、排版接口与生成路径 |
| 预览与反馈 | 浏览器不可用时沿用已有预览；修订与 Iterate 均展示采用的 PNG | 预览独立工作稿；可用时按 `result.captures[]` 的 `width` 和 `path` 读取 375/768/1024/1440 的实得截图，检查交互、Console、网络和 DOM；独立 HTML 的交互检查中临时改长一处可编辑文字，查看换行后有无裁切，恢复该处原文后再展示预览；首次提问前展示已有视口截图，无参考图就跳过参考图展示；已批准就保存，满十轮仍未决定才问 | 探测位置、四宽度和反馈顺序 |
| 规范导出 | 页面批准后，根规范缺失且尚未选择才询问 | 再次保存沿用成功导出的 `canonical` 或本轮仍有效的 Skip；引用公共 html 分支；读取及可选导出失败跳过相应步骤，独立保存页面 | 导出时机、失败出口和保留结果 |
| 保存 | 七项输入加三项派生字段；未采用的来源填 null，`source_mockup` 非空时用实际采用的 PNG 规范化绝对路径，`source_plan` 非空时用当前项目选定的 `parax-plan://<slug>/<plan_key>` 引用，正式成品由 writer 发布 | 成功时核对 writer 返回的目录、十字段与全文后交付；明确失败就报原错，保留已有成果，不交付旧文件；结果未明才读准确目录，比对匹配就交付、不重写 | 正常返回、明确失败、独立读取后来的改动 |
| 后续 | 这次保存后做什么，未选才问；新建或修改项目文件都要单独批准 | Copy 只对已有目标先读旧内容；Iterate 保留模式和当前预览，只计实际修订；Done 不动源码；最终离开预览时只停止本次启动的临时服务 | 权限与停止点；不写 TODOS.md，只推荐 Review |

## Dependencies

[Browser Capability Probe](gen-browser-capability-probe.md)；[Design System Policy](gen-design-system-policy.md#branches) 的 html 分支；parax-design.ts 的 approval/finalized/system；parax-design-html.ts；parax-browser.ts。

## Tests

`test/gen-design-html-policy.test.ts`、`test/design-html-consumption.test.ts`；生产 writer 与 Pretext 测试提供接口依据。生成规则的验证不启动浏览器或设计模型。
