# gen-design-review-lite

`scripts/resolvers/gen-design-review-lite.ts`

## Purpose

`{{DESIGN_REVIEW_LITE}}`，由 ship 使用：发布的差异涉及前端文件时，做一次只看源码的静态设计检查。检查依据是源码，不打开浏览器。差异不涉及前端文件（只有后端、文档、测试或生成的元数据）时跳过，不写记录。

先用 `bun ${PARAX_ROOT}/bin/parax-design.ts system check` 读仓库最上层的 DESIGN.md：退出 0 且 status=missing 表示项目没有设计规范，按通用设计原则检查；退出 0 且 status=canonical 时按返回的完整设计规范逐项核对，规范里明确认可的写法不报；非 0 表示规范文件格式错或读不了，停下，不当作没有。不直接读返回的 target 或 DESIGN.md。

读改动的前端文件全文（不只看差异片段）和相关测试，按六类检查：

1. 套路化设计：紫蓝渐变、三列“彩色圆圈图标加标题加两行说明”、装饰性的彩色圆圈图标、几乎全部居中、所有元素统一的大圆角、空泛的主视觉文案。
2. 字体：正文小于 16px、改动里新增超过 3 种字体、标题层级跳级、使用黑名单字体（Papyrus、Comic Sans、Lobster、Impact、Jokerman）。
3. 间距与布局：DESIGN.md 定了间距值时不符合约定的间距、固定宽度没有响应式处理、正文容器没有最大宽度、新增 `!important`、溢出和截断、固定定位。
4. 交互、状态和可访问性：可交互元素缺 hover 或 focus 状态、去掉 outline 却没有替代的焦点样式、点击区域小于 44px；差异改到的加载、空、错误、禁用和校验状态；语义结构、标签、焦点顺序、键盘可达、明显的对比度问题，以及用户选择减少动画时页面是否有相应处理。
5. 与 DESIGN.md 不符（有规范时）：不在色板里的颜色、不在字体表里的字体、不符合约定的间距，以及未经确认的字体、颜色、间距、圆角、阴影和动效变化。
6. 差异是否删掉或绕过了已有的视觉和交互测试。

不报：DESIGN.md 明确认可的写法、第三方或 vendor 样式、CSS reset 或 normalize、测试用的样例文件、生成或压缩的样式。

发现分三路。机械缺陷，即无需设计取舍、能明确判断并按固定办法修复的问题（去掉 outline 却没有替代焦点样式、新增 `!important`、正文小于 16px），归为 AUTO-FIX；有依据但修法需要设计取舍的问题（套路化设计、字体结构、间距选择、交互状态缺口、与 DESIGN.md 不符）归为 ASK；两类一起交给 Ship 统一的 Fix-First 问题处置流程：AUTO-FIX 由它自动修复并重跑受影响的免费测试，ASK 作为需要用户决定的问题提出并给推荐修法；只能推测视觉意图的，指出位置并建议对运行中的页面跑 /design-review，不自动修。

Claude 宿主上 Codex 可用时，自动用现有 Codex 适配器只读调用一次轻量设计检查：对这次差异逐项回答七项设计判断（litmus，是或否），列出触发的硬性拒绝项，给出最多 5 条最重要的设计问题并引用 file:line；推理强度设为 `high`、缓存搜索（`web_search="cached"`）、最多 5 分钟。认证失败、超时、空结果或其他错误都不阻断，简单说明后继续。结果和上面的检查发现合并展示，按同样规则处置。Codex 宿主不生成这一段。七项设计判断和硬性拒绝项沿用 [Plan Design Review](../../plan-deisgn-review-doc.md#seven-litmus-checks) 的定义。

静态检查并分类之后、可选的 Codex 检查之前，写一条只属于当前分支的记录：findings 是本轮静态检查发现总数（机械缺陷、需要设计取舍的问题和视觉建议都算），mechanical_issues 是截至写记录时实际已自动修复的机械缺陷数（修复在后面的统一 Fix-First 里做，写记录时还没修的不算），unresolved_visual_recommendations 是只能推测视觉意图的建议数；findings 为 0 才是 clean，否则 issues_found；不带 plan 字段。这条记录只统计 Codex 检查前的静态检查结果，Codex 的新发现交后续处置，不回填。

## Flow

```text
差异不涉及前端文件 ─▶ 跳过，不写记录
否则：
  bun ${PARAX_ROOT}/bin/parax-design.ts system check
   ├─ 退出 0 且 status=missing ─▶ 按通用设计原则检查
   ├─ 退出 0 且 status=canonical ─▶ 按返回的完整设计规范逐项核对，认可的写法不报
   └─ 非 0 ─▶ 规范文件格式错或读不了：停下，不当作没有
  读改动的前端文件全文和相关测试 ─▶ 六类检查；第三方、reset、测试用的样例文件、生成样式不报
  发现分三路：机械缺陷 ─▶ AUTO-FIX；需要设计取舍 ─▶ ASK；只能推测视觉意图 ─▶ 视觉建议
  写一条只属于当前分支的记录：
    echo '{"type":"design-review-lite","status":...,"frontend_files":N,"findings":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
    findings 为 0 才是 clean，否则 issues_found；不带 plan 字段
  Claude 宿主且 Codex 可用 ─▶ 轻量 Codex 设计检查：litmus、硬性拒绝、最多 5 条发现，缓存搜索，5 分钟
       └─ 出错 ─▶ 简单说明后继续
  合并发现（含 Codex 发现）─▶ 机械缺陷 ─▶ Ship 统一 Fix-First 的 AUTO-FIX，自动修复并重跑受影响的免费测试
                        ─▶ 需要设计取舍 ─▶ Ship 统一 Fix-First 的 ASK，给推荐修法
                        ─▶ 视觉建议 ─▶ 指出位置并建议对运行中的页面跑 /design-review
  修复、提交和重跑按 Ship 已有规则进行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 不涉及前端文件 | 跳过，不写记录 | `genDesignReviewLite`（`:11`） | `test/gen-design-review-lite.test.ts`：非前端差异跳过且不写记录 |
| 规范缺失、规范有效、规范出错 | 按通用原则继续、用解析结果校准、停下 | `parax-design.ts system check` | `test/gen-design-review-lite.test.ts`：三种检查结果的处理 |
| 六类检查与豁免 | 读改动文件全文；第三方、reset、测试用的样例文件、生成样式不报 | 生成的检查说明，由主流程执行 | `test/gen-design-review-lite.test.ts`：检查范围和豁免 |
| Codex 设计检查 | Claude 宿主且 Codex 可用时自动跑一次，出错不阻断；Codex 宿主不生成 | 现有 Codex 适配器，缓存搜索，5 分钟 | `test/gen-design-review-lite.test.ts`：两宿主和出错分支 |
| 机械缺陷 | 归为 AUTO-FIX，交 Ship 统一 Fix-First 自动修复并重跑测试 | Ship 统一的 Fix-First | `test/gen-design-review-lite.test.ts`：机械缺陷进自动修复 |
| 需要设计取舍 | 进 Fix-First 作为需要用户决定的问题，给推荐修法 | Ship 统一的 Fix-First | `test/gen-design-review-lite.test.ts`：设计取舍问题交处置并提问 |
| 只能推测视觉意图 | 指出位置并建议跑 /design-review | 主流程展示建议 | `test/gen-design-review-lite.test.ts`：视觉建议只给建议 |
| 写记录 | 静态检查并分类后、Codex 检查前写一条 design-review-lite 记录：findings、mechanical_issues、unresolved_visual_recommendations，findings 为 0 才 clean，不带 plan；只统计 Codex 前的静态结果，Codex 新发现不回填 | `parax-review-log.ts write` | `test/gen-design-review-lite.test.ts`：记录字段、状态和写入时机 |

## Dependencies

`bin/parax-design.ts system check`（返回 status、target，有效时还有 project、content 和 8 个 sections；格式错时报错退出）；现有 Codex 适配器；[Plan Design Review](../../plan-deisgn-review-doc.md#seven-litmus-checks) 的 7 项 litmus 和硬性拒绝项；`bin/parax-review-log.ts write`（design-review-lite 类型要求 frontend_files、findings、mechanical_issues、unresolved_visual_recommendations）。

## Tests

`test/gen-design-review-lite.test.ts`。
