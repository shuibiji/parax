# codegraph 放弃决定

> 日期:2026-07-06 · 状态:已定

## 决定
放弃 codegraph MCP 集成,删除 `skills/codegraph/` 技能及相关引用(probe、bin 工具、模板 token)。

## 理由
1. **不是必须**:parax 核心流程不依赖 codegraph。代码分析靠 Claude Code 原生 Read/Grep/Glob 已够用。
2. **依赖高危**:(自行验证)@colbymchenry/codegraph 是个人维护的小众包,存在删包/停维护风险。npm-shim.js 只是引导下载器,真引擎从 GitHub Releases 下载预编译 Rust 二进制(~20MB),依赖 GitHub 可达+网络。离线环境直接不可用。
3. **实际很少真用**:现有 probe 逻辑=能用则用/不可用退 grep fallback,绝大多数场景走 grep 分支,MCP 强能力很少真正兑现。

## 未来方向
"计划×代码对撞"检查(对标 gstack plan-eng-review Feasibility & Conflicts)用 **Read/Grep/Glob** 结构化实现,无外部依赖。删除 codegraph 不是放弃代码审查能力,而是换一个零依赖、更可靠的实现方式。

## 技术执行
删除方案:`docs/codegraph-removal-plan.md`。整体 roadmap:`docs/roadmap.md`。
