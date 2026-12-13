# gen-design-review-lite

`scripts/resolvers/gen-design-review-lite.ts`

## Purpose

Ship 用无参占位 `{{DESIGN_REVIEW_LITE}}` 生成静态设计检查。沿用本轮已取得的差异和实际改动路径，包括未跟踪的前端源码；前端范围标记也可能命中测试文件。确定没有前端实现改动时静默略过，不写记录。差异读取失败时报原错，本轮不入账。检查只用源码，不打开浏览器。

用 `bun "${PARAX_ROOT}/bin/parax-design.ts" system check` 读取根设计规范，沿用[设计规范读取规则](gen-design-system-policy.md#purpose)。`missing` 时按通用原则检查；`canonical` 时使用同一结果的完整 `content` 和八个 `sections`，规范明确认可的写法不报。读取失败时报告原错，暂缓依赖规范的判断和修复，继续有独立证据的检查，例如差异是否删掉已有的交互测试。不另读返回的 `target` 或根 `DESIGN.md`。

现存前端文件读全文，已删除的文件看本轮差异中被移除的内容。未跟踪文件按新增读。参考已有的相关测试；没有可选测试就略过。必需源码或已知相关测试读错时报告原错，只暂缓依赖它的判断和修复，保留其他发现并继续独立检查。只报本次差异引入或加重的问题。检查六类内容：

1. 套路化设计：紫色、紫罗兰色或靛色渐变背景，蓝紫配色，三栏重复“彩色圆圈图标、粗体标题和两行说明”，装饰性的彩色圆圈图标，以及空泛的主视觉文案。在本轮改动的文件里，超过 60% 的文本容器居中，或超过 80% 的圆角声明使用同一个至少 16px 的值，都要标出。
2. 字体：正文小于 16px、改动里新增超过 3 种字体、标题层级跳级、使用黑名单字体（Papyrus、Comic Sans、Lobster、Impact、Jokerman）。
3. 间距与布局：固定宽度没有响应式处理、新增 `!important`、溢出和截断、固定定位。正文容器未设最大宽度时也看外层是否已经限宽。只标出缺少约束、容易让一行文字过长的情况，例如一行可超过 75 个字符。
4. 交互、状态和可访问性：可交互元素缺 hover 或 focus 状态、去掉 outline 却没有替代的焦点样式、点击区域小于 44px；差异改到的加载、空、错误、禁用和校验状态；语义结构、标签、焦点顺序、键盘可达、明显的对比度问题，以及用户选择减少动画时页面是否有相应处理。
5. 与 DESIGN.md 不符（有规范时）：不在色板里的颜色、不在字体表里的字体、不符合约定的间距，以及未经确认的字体、颜色、间距、圆角、阴影和动效变化。
6. 差异是否删掉或绕过了已有的视觉和交互测试。

不报：DESIGN.md 明确认可的写法、第三方或 vendor 样式、CSS reset 或 normalize、测试用的样例文件、生成或压缩的样式。

在 Design Review 中先给发现总数，以及可直接修复的 CSS 问题、需用户决定的问题和页面核实建议各有多少项，再逐项列出 `file:line`、问题和处理方式。同一处问题只计一次。只有证据明确、修法确定且无需设计取舍的机械 CSS 问题归 AUTO-FIX。其余已查实的问题归 ASK，并给推荐修法。本次改动删除或绕过已有视觉或交互测试，导致测试覆盖减少时，也交 ASK。若源码只提供了线索，例如三栏图标布局的实际效果、圆形图标是否纯属装饰或点击区域的实际大小还要看页面，就注明位置，建议对运行页面做设计评审，不自动修。展示实际覆盖范围，适用检查做完且没有发现时才报告无问题。

在可选外部意见之前，通过 `parax-review-log.ts write` 写当前分支的静态结果：`frontend_files` 是实际变更的前端实现文件数，读错或没有发现的文件也计入，`findings` 是三路发现的合计，`mechanical_issues` 只数写入时实际已修的机械 CSS 问题，`unresolved_visual_recommendations` 只数视觉建议。范围明确且有发现就写 `issues_found`，有未判项时在现有输出中说明。适用检查已完成且零发现才写 `clean`；还有未判项且零发现时不写行。不带 `plan`，不回填后续外审的发现。成功使用返回的 `ledgerPath` 和 `records`；保存失败报告原错，保留发现、可选意见和后续处置。

三家宿主统一用 `bin/parax-agent.ts --host <host> run consult high` 征求一次只读源码意见。适配器按 `codex_reviews` 开关决定是否执行，关闭时保留静态结论。Claude 和 AGY 只调 Codex（缓存搜索），Codex 只调 Claude；不尝试第三家。外审内部限时 300000ms，外层 360000ms。stdin 先写[文件系统边界](gen-planning-voice-protocol.md#purpose)，再传入 Ship 已取的比较起点，并将前端相对路径及其中未跟踪的路径分别作为紧凑的单行 JSON 数组传入，空数组为 `[]`。Claude 只有文件读取工具，Codex 宿主还须将同一起点到当前工作树的已跟踪前端差异全文（含删除内容）作为单行 JSON 字符串传入，只有未跟踪文件时传 `""`。同一份提示带上本轮已有的根规范结果，用单行 JSON 传入：有效时给 `status` 和完整 `content`，缺失时给 `missing` 状态，读取失败时给原始诊断字符串。顾问按上述规则读取删除项和未跟踪文件，先用已有规范校准并排除豁免项，再挑选发现。规范缺失时按通用原则判断，读取失败只暂缓依赖规范的判断。检查同一范围的已提交、暂存、未暂存和未跟踪改动。按[七项设计判断](../../plan-deisgn-review-doc.md#seven-litmus-checks)逐项答是或否，第一项看首屏。顾问读取必需证据失败时报告原错并指出受影响的项，只将这些项留作未答，其余照常回答。依据可读证据列出适用的[硬性拒绝项](../../plan-deisgn-review-doc.md#hard-rejections)，最多给五条设计发现，引用文件和行号。适配器自行判断可用性；未安装就略过，认证失败、超时、空响应等真实错误说明原因。只消费 `status:"ok"` 且有 `agent_text` 的意见，按实际目标在 `CODEX (design):` 或 `CLAUDE (design):` 下与静态发现一起展示，沿用相同范围、豁免和分流。外审不可用时只用静态结果。

将 AUTO-FIX 和 ASK 交给 Ship [统一处置](../../ship-doc.md#order-and-disposition)。修复本身需要的验证按已有授权执行。

## Flow

```text
本轮差异不可用 → 报原错，不写行；已知没有前端实现改动 → 静默略过，不写行
有前端实现改动 → system check
  missing → 通用原则；canonical → 用返回的全文和八节校准
  读取失败 → 报原错，暂缓依赖规范的判断和修复，独立检查继续
文件读全文、删除项看被移除的内容、未跟踪文件按新增读；结合相关测试 → 给总数和三路小计，再展示位置、问题、处置和覆盖限制
  必需源码或已知相关测试读错 → 报原错，只暂缓相关判断和修复，其余继续；可选测试缺失 → 略过
  有发现 → issues_found；检查完成且零发现 → clean；未完成且零发现 → 不写行
  保存成功 → 使用返回记录；保存出错 → 报错、保留发现
codex_reviews 关闭 → 只用静态结果；启用 → Claude 和 AGY 调 Codex，Codex 调 Claude 时附已跟踪前端差异全文（含删除内容）
  → 一次可选源码意见（实际比较起点、前端路径、未跟踪子集、本轮根规范结果）；先排除豁免项再选最多五条；必需证据读错只留受影响项未答，其他项继续；未安装略过，调用出错说明原因
  → 不可用时只用静态发现，不转第三家
合并发现 → 机械 CSS 修复归 AUTO-FIX，其余已查实的问题归 ASK，交统一处置；视觉建议交运行页面评审
修复后按已有授权验证
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 差异不可用／无前端实现改动 | 报读取错误／静默略过；均不写行 | 复用 Ship 差异和实际路径 | 测试路径与有效前端改动区分 |
| 规范缺失／有效／读取失败 | 通用原则／完整规范和豁免／报原错、只暂缓依赖项 | `parax-design.ts system check` | 三种结果、独立检查 |
| 六类检查 | 文件读全文、删除项看差异、未跟踪文件按新增读；只报本轮问题，排除豁免来源 | 生成的静态检查说明 | 分类、响应式检查与豁免 |
| 必读文件出错／无可选测试 | 报原错、保留其他发现并继续／略过 | 读取当前范围内的源码和已有测试 | 只暂缓受影响的判断和修复 |
| 机械 CSS 缺陷／其他已查实问题（含测试覆盖减少）／视觉建议 | AUTO-FIX／ASK 并给推荐修法／源码证据不足时建议核实运行页面 | Ship 统一处置前给出总数、三路小计及逐项说明 | 三家宿主的三路处置及获准的修复验证 |
| 本轮分支记录 | 仅统计本次静态发现，按覆盖程度写实际结果；无 `plan`、不回填 | `parax-review-log.ts write` | 写入时机、计数、状态和回执 |
| 保存失败 | 报原错并继续独立工作 | `parax-review-log.ts write` | 失败保留发现并继续 |
| Claude、AGY 调 Codex／Codex 调 Claude | 关闭只用静态结果，启用在已选范围内征求一次意见，先按已有根规范和豁免筛选再取最多五条，读错只留依赖项未答；未安装就略过；仅在 `status:"ok"` 且 `agent_text` 非空时合并展示；调用失败或响应为空时说明原因，保留静态发现并继续，不转第三家 | `parax-agent.ts --host <host> run consult high` | 核对替身收到的 stdin 以[文件系统边界](gen-planning-voice-protocol.md#purpose)开头，Claude 收到含删除内容的已跟踪前端差异全文，并核对参数、范围、七项判断、拒绝项和时限 |

## Dependencies

`bin/parax-design.ts system check`、`bin/parax-review-log.ts write` 和 `bin/parax-agent.ts --host <host> run consult high`。分支记录供[评审看板](gen-review-dashboard.md#purpose)读取；运行页面设计评审和 Plan 设计评审各有自己的记录。

## Tests

`test/gen-design-review-lite.test.ts` 检查三家宿主的规则与实际生成的外审命令；`test/design-review-lite.test.ts` 比对 Claude 与 Codex 的完整生成片段，`test/design-review-ledger.test.ts` 检查分支记账命令及 `frontend_files` 的写入和读回。
