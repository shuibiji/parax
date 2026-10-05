# gen-design-html-policy

## Purpose

`scripts/resolvers/gen-design-html-policy.ts`：生成单页原型来源选择、实现、预览和交付规则。

无参数。准确指定的源或已有 Plan 优先；否则独立发现批准图片、已有成品、Plan 和未批准图片。使用准确读取结果，不把目录或图片存在当批准。每次只做一页。

## Flow

```text
准确源 → 按该源读取；无准确源 → 分别发现四类来源
A 已批准图 → 读五字段和 PNG → 有旧成品才选 Evolve／Start fresh
B Plan 或未批准图 → Shotgun／有 Plan 的直做／用户 PNG
C 均无 → 前置设计／自由描述；不同任务的源 → 先确认
准备目录 → 分析源与交互 → 确认框架／语言 → 选择 Pretext 策略 → 生成
预览 → 编译真实框架／加载 HTML → 四宽度＋交互＋Console／网络／DOM → 修订
十轮 → 问继续或结束；批准页 → 可选缺失根系统导出 → write／read 成品
交付 → Copy 要单独批准；Iterate 保留模式递增轮数；Done 不改项目源码
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 来源路由 | 不把发现等同批准，不混任务 | A/B/C 与显式源规则 | 来源条件断言 |
| Evolve | 完整读取真实源，保留用户改动 | 历史元数据坏了即停止，不绕过 | 读取与保留规则 |
| 实现 | 一页、真实框架、真实交互 | Pretext 0.0.8；vanilla 本地 bundle，无 CDN 回退 | 版本和 API 规则 |
| 预览 | 静态文件不代表已渲染 | 375/768/1024/1440，真实交互与无障碍 | 浏览器探测和四宽度 |
| 保存 | 只保存实际用过的来源 | 七个语义字段，writer 派生三字段；严格完整读回 | 字段和命令顺序 |
| 后续 | 复制需批准，不写 TODO，不自动调用 Review | Copy／Iterate／Done | 权限与停止点 |

## Dependencies

gen-browser-capability-probe.ts；parax-design.ts 的 approval/finalized/system；parax-design-html.ts；parax-browser.ts。

## Tests

test/gen-design-html-policy.test.ts，生产 writer 与 Pretext 测试提供命令证据；此测试不启动浏览器或图像模型。
