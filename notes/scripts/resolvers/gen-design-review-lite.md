# gen-design-review-lite

`scripts/resolvers/gen-design-review-lite.ts`

## Purpose

`{{DESIGN_REVIEW_LITE}}`，由 ship 使用：发布的差异里有用户能看到的前端文件或设计规范改动时，做一次只看源码的静态设计检查。它不打开浏览器，也不冒充完整的设计评审。

## Flow

```text
差异只涉及后端、文档、测试或生成的元数据 ─▶ 跳过，不写记录
否则：
  bun ${PARAX_ROOT}/bin/parax-design.ts system check
   ├─ 退出 0 且 status=missing ─▶ 没有根目录的设计规范，按没有继续
   ├─ 退出 0 且 status=canonical ─▶ 用返回的 content 和 8 个固定 sections
   └─ 非 0 ─▶ 根目录的规范文件格式错或读不了：停下，不当作没有
  不直接读返回的 target 或根目录的 DESIGN.md
  读改动的组件、样式、模板和相关测试，检查六项：
    1 设计变量、根目录设计规范和 Plan 方向是否一致
    2 语义结构、标签、焦点顺序、键盘可达和明显的对比度问题
    3 响应式规则、溢出、截断、点击区域、固定定位和减少动效
    4 差异改到的加载、空、错误、禁用、悬停、焦点和校验状态
    5 字体、颜色、间距、圆角、阴影和动效的意外漂移
    6 差异是否删掉或绕过了已有的视觉和交互测试
  能证明的机械缺陷 ─▶ 进 Ship 的先修后发流程，重跑受影响的免费测试
  视觉偏好 ─▶ 只凭源码不算缺陷；层次、精细度、跨页面一致和交互手感，指出位置并建议对运行中的页面跑 /design-review
  写一条只属于当前分支的记录：
    echo '{"type":"design-review-lite","status":...,"frontend_files":N,"mechanical_issues":N,"unresolved_visual_recommendations":N}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write
    status 只有没有剩下的机械缺陷时才是 clean；视觉建议单独计数；不带 plan 字段
    不写 plan-design-review 或 design-review 类型，不声称跑过浏览器、截图对比或完整设计评审
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 不涉及前端 | 跳过，不写记录 | `genDesignReviewLite`（`:11`） | `test/gen-design-review-lite.test.ts`：非前端差异跳过且不写记录 |
| 规范缺失、规范有效、规范出错 | 按没有继续、用解析结果、停下 | `parax-design.ts system check` | `test/gen-design-review-lite.test.ts`：三种检查结果的处理 |
| 有机械缺陷 | 进先修后发流程并重跑测试 | 同上 | `test/gen-design-review-lite.test.ts`：机械缺陷进先修流程 |
| 只有视觉偏好 | 不算缺陷，建议跑 /design-review | 同上 | `test/gen-design-review-lite.test.ts`：视觉偏好只给建议 |
| 写记录 | 一条 design-review-lite 记录，不带 plan | `parax-review-log.ts write` | `test/gen-design-review-lite.test.ts`：记录字段和类型 |

## Dependencies

`bin/parax-design.ts system check`（返回 status、target，有效时还有 project、content 和 8 个 sections；格式错时报错退出）；`bin/parax-review-log.ts write`（design-review-lite 类型要求 frontend_files、mechanical_issues、unresolved_visual_recommendations）。

## Tests

`test/gen-design-review-lite.test.ts`。
