# gen-design-html-policy

## Purpose

`scripts/resolvers/gen-design-html-policy.ts`：生成单页原型来源选择、实现、预览和交付规则。

占位不带参数；生成时从构建上下文取宿主名，只转交给 [Browser Capability Probe](gen-browser-capability-probe.md)，由它给出对应宿主的浏览器能力探测。用户明确指定的来源或已有 Plan 优先；否则独立发现批准图片、已有成品、Plan 和未批准图片。使用准确读取结果，不把目录或图片存在当批准。每次只做一页。

生成前按页面类型选 Pretext 排版方案并说明原因：简单布局、卡片网格用 prepare 加 layout；聊天界面用 prepareWithSegments 加 walkLineRanges；内容密集的页面用 prepareWithSegments 加 layoutNextLine；复杂排版用完整引擎和 layoutWithLines。然后看项目里有没有 React、Svelte、Vue：没有就生成独立 HTML，不提问；有就问生成独立 HTML（推荐）还是该框架的组件，选组件再问 TypeScript 还是 JavaScript。独立 HTML 读取运行时目录里提交的 `assets/pretext/pretext.js`（同目录保留它的 LICENSE）内联进页面：模板里只放一处 `<!-- PARAX_PRETEXT_BUNDLE -->` 标记，由 `parax-design-html.ts inline` 换成脚本；读不到就改用 `https://esm.sh/@chenglou/pretext` 网上导入，并加 `<!-- FALLBACK: ... -->` 注释说明本地文件缺失。框架组件按项目的锁文件选包管理器（bun、pnpm、yarn，都没有就用 npm）把 `@chenglou/pretext` 加进依赖，用标准方式导入。

页面批准后，仓库最上层目录没有 DESIGN.md 时，问是否从成品提取设计规范；选创建就按 [Design System Policy](gen-design-system-policy.md) 的 html 分支完整预览、确认后写入并读回，然后再保存成品。成品是 `finalized.html`，或框架组件 `finalized.tsx`、`.jsx`、`.svelte`、`.vue`；同目录的 `finalized.json` 存十个字段：调用方给 `source_mockup`、`source_plan`、`mode`、`pretext_tier`、`framework`、`iterations`、`screen`，写入命令补 `html_file`、`date`、`branch`。`mode` 有四种：approved-mockup（`source_mockup` 是选中的 PNG，`source_plan` 是实际用到的正式 Plan 或 null）、plan-driven（`source_mockup` 为 null，`source_plan` 是正式 Plan）、freeform（两者都为 null）、evolve（分别记录本次实际读取并继续采用的 PNG 和正式 Plan，未采用的为 null）。`framework` 取 vanilla、react、svelte、vue；`iterations` 是本次调用里生成后实际修改的轮数。保存后读回完整元数据和源码核对。

## Flow

```text
用户明确指定的来源或流程已有的准确 Plan → 使用选定来源及其读取结果；两者都没有 → 分别发现四类来源
A 已批准图 → 读五字段和 PNG → 有旧成品才选 Evolve／Start fresh
B Plan 或未批准图 → Shotgun／已有 Plan 时直接按 Plan 生成／用户给的 PNG
C 均无 → 前置设计／自由描述；发现的来源属于不同任务 → 先确认
准备目录 → 分析来源与交互 → 选 Pretext 排版方案 → 检测框架：没有用独立 HTML；有就问独立 HTML 或组件，组件再问语言
  → 生成：独立 HTML 内联提交的 pretext.js，读不到改网上导入并加 FALLBACK 注释；组件按锁文件安装 @chenglou/pretext
预览 → 编译所选框架的组件并打开实际预览／加载 HTML → 浏览器可用：四宽度＋交互＋Console／网络／DOM；不可用：说明未执行自动检查，用已有预览方式让用户查看和反馈 → 修订
十轮 → 问继续或结束；用户确认页面后 → 仓库最上层没有 DESIGN.md 时问是否导出，选创建按 Design System Policy 的 html 分支预览、确认后写入
  → write／read 成品和十个字段
交付 → Copy 要单独批准；Iterate 保留模式递增轮数；Done 不改项目源码
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 来源路由 | 不把发现等同批准，不混任务 | A/B/C 与显式源规则 | 来源条件断言 |
| Evolve | 完整读取真实源，保留用户改动 | 历史元数据坏了即停止，不绕过 | 读取与保留规则 |
| 实现 | 一页，实际编译和预览所选框架，真实交互 | 先选 Pretext 排版方案，再定独立 HTML 或框架组件；独立 HTML 内联提交的 pretext.js，读不到改网上导入并加 FALLBACK 注释；组件按锁文件安装 `@chenglou/pretext` | 排版方案、框架分支和 Pretext 来源 |
| 预览 | 静态文件不代表已渲染 | 浏览器可用时 375/768/1024/1440、真实交互与无障碍；不可用时说明未执行自动检查，用户通过已有预览查看、反馈和确认后再进入导出和保存 | 浏览器探测、四宽度和不可用分支 |
| 设计规范导出 | 仓库最上层没有 DESIGN.md 才问；页面批准不等于规范批准 | 选创建按 Design System Policy 的 html 分支完整预览、确认后写入并读回 | 只在缺失时提供，确认后才写 |
| 保存 | 只保存实际用过的来源；写入失败就停在实际错误，不再读回 | 调用方给七个字段，写入命令补 html_file、date、branch；四种 mode 的来源规则；保存后读回完整元数据和源码 | 字段、mode 和命令顺序；写入失败时整块非零退出、不执行读回 |
| 后续 | 复制需批准，不写 TODO，不自动调用 Review | Copy／Iterate／Done | 权限与停止点 |

## Dependencies

gen-browser-capability-probe.ts；[Design System Policy](gen-design-system-policy.md) 的 html 分支；parax-design.ts 的 approval/finalized/system；parax-design-html.ts；parax-browser.ts。

## Tests

test/gen-design-html-policy.test.ts，生产 writer 与 Pretext 测试提供命令证据；此测试不启动浏览器或图像模型。
