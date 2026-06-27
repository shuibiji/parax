# Codegraph Skill — Claude Adversarial Review

**Date**: 2026-06-28
**Basis**: challenge report `codegraph-challenge.md` (same date) + source re-verification
**Scope**: `skills/codegraph/SKILL.md.tmpl`, `bin/parax-codegraph.ts`, `scripts/generators/gen-codegraph-probe.ts`, `skills/codegraph/references/tool-outputs.md`
**Method**: 只读对抗复审 — 对 challenge report 每项结论做独立举证验证，并补充遗漏点。

---

## 0. Prerequisite check

`scratchpad/review-brief.md` 和 `review-brief-addendum.md` **均不存在**。直接从 challenge report + 源码开始。

---

## 1. Challenge findings re-verified

### 1.1 Call-chain separation (challenge: PASS)

**确认**: PASS 维持。`parax-codegraph.ts` 在全文中仅作为探活脚本被引用，无一例将其误标为 MCP 工具提供者。Resource Layering 三层分离清晰。

### 1.2 Heading-level mismatch — 2a (challenge: CRITICAL)

**确认: 已修复。** `genCodegraphProbe()` 当前输出以 `**Codegraph Probe Rules**`（加粗文本）开头，子节用 `###`（h3）。不再注入 `##` h2 破坏 caller 层级。

在 `plan/SKILL.md:450-474` 验证: 注入块以 `**Codegraph Probe Rules**` 粗体起始，`### Availability`/`### Degrade path`/`### Marking` 三个 h3 正确嵌套在 `## Step 1 -- Code Investigation` 之下。

**结论: challenge 2a 已结案。无需操作。**

### 1.3 Duplication in plan — 2b (challenge: MEDIUM)

**确认: 仍存在。** `plan/SKILL.md` 中有两处 "Call /codegraph"：

| 行号 | 来源 | 内容 |
|------|------|------|
| 453 | `{{CODEGRAPH_PROBE}}` 注入 | `Call /codegraph (external adapter). It owns the availability probe...` |
| 476-478 | plan 模板硬编码 | `### 1.1 Call /codegraph` → `Call /codegraph skill (external adapter...)` |

两处相隔 23 行，语义完全重复（都包含 exit 0/1/2 映射 + degrade 指令）。措辞略有不同但功能等价。

**结论: challenge 2b 仍待修复。** 建议删除 plan 模板中硬编码的 `### 1.1 Call /codegraph` 整节（476-481 行），因为 `{{CODEGRAPH_PROBE}}` 已覆盖。

### 1.4 Exit 2 collapse — 2c (challenge: LOW)

**确认: 已修复。** `genCodegraphProbe()` 当前输出明确三态:

```
- Available (exit 0) → use all codegraph structured data
- Stale (exit 2) → data may be behind the working tree; use existing data with caution
- Unavailable (exit 1) → codegraph outputs "unavailable", degrade to Glob + Read + grep
```

三态与 `bin/parax-codegraph.ts` 的 exit 0/1/2 完全对齐。

**结论: challenge 2c 已结案。无需操作。**

### 1.5 Degrade table gaps — 2d (challenge: LOW)

**确认: 仍存在。** 降级表仍只覆盖 `files`/`explore`/`callers` 三个 MCP 工具，`callees`/`impact`(独立)/`node`/`search` 无显式降级映射。

**结论: challenge 2d 仍待修复。** 严重性维持 LOW —— LLM 实践中能自行推断降级路径（callees→grep, node→Read, search→grep, impact→explore+Read）。

### 1.6 Rename residuals (challenge: PASS)

**确认: PASS 维持。** 在全部 codegraph 文件中 grep `tenet`/`tailor`/`\bSF\b`/`sf-` 零命中。

---

## 2. New findings (challenge report missed)

### 2.1 codegraph_status 未收录进 tool-outputs.md (LOW)

**证据**: 
- `skills/codegraph/references/tool-outputs.md` 涵盖 7 个 MCP 工具: `codegraph_explore`, `codegraph_search`, `codegraph_callers`, `codegraph_callees`, `codegraph_impact`, `codegraph_node`, `codegraph_files`
- `codegraph_status` 在 SKILL.md.tmpl Step 3 被明确调用来确认 MCP 可用性: "Call codegraph_status to confirm MCP is available."
- MCP system-reminder 确认 `codegraph_status` 是真实存在的第 8 个工具，支持 `projectPath` 参数
- SKILL.md.tmpl:70 写 "real tested output examples for all 7 tools" —— 应为 8

**影响**: Step 3 的 codegraph_status 调用缺乏输出样例参考。LLM 无法从 tool-outputs.md 了解其返回格式。

**建议**: 在 `tool-outputs.md` 添加 `codegraph_status` 的输出样例；Module Index 和 Trigger Mechanism 中 "7 tools" 改为 "8 tools"（或 "7 data tools + codegraph_status"）。

### 2.2 缺少 EXIT_STALE 常量 (LOW)

**证据** (`bin/parax-codegraph.ts`):
```ts
const EXIT_OK = 0;       // line 15
const EXIT_MISSING = 1;  // line 16
// EXIT_STALE = 2  —— 缺失!
```
`exitCode: 2` 在 `probeCodegraphStaleness()` 第 72 行被硬编码。`EXIT_OK` 被引用 9 次，`EXIT_MISSING` 被引用 3 次 —— 模式已建立但 exit 2 未遵循。

**建议**: 添加 `const EXIT_STALE = 2;` 并在 `probeCodegraphStaleness` 和 `main()` 中使用。

### 2.3 函数缺 TSDoc 注释 (MEDIUM)

**证据** (`bin/parax-codegraph.ts`):

| 函数 | 行 | JSDoc? |
|------|-----|--------|
| `probeCodegraphDb` | 18 | **无** |
| `defaultNewestSrcMtime` | 30 | **无** |
| `probeCodegraphStaleness` | 51 | **无** |
| `probeCodegraphLanguages` | 77 | **无** |
| `main` | 93 | **无** |

文件有 `@fileoverview`（line 2）—— 符合规范。但 4 个导出函数均无 JSDoc。

**违反**: CLAUDE.md 要求 "Comments use TSDoc (`/** */`): one-line purpose; `@param`/`@returns` where they add value"。benchmark: `bin/parax-slug.ts` 有 `/** 规范数据根... */` 在 `export const DATA_ROOT` 上，且导出函数有 JSDoc。

**建议**: 为 4 个导出函数各加一行 `/** 用途 */` JSDoc，带 `@param root` 和 `@returns`。

### 2.4 括号笔误 `(pre-existing))` (TRIVIAL)

**证据**: `SKILL.md.tmpl` 两处出现 `(pre-existing))`——多了一个右括号:
- Line 71: `- bin/parax-codex.ts — codex probe + shared types (pre-existing))`
- Line 87: `bin/parax-codex.ts — codex probe + shared types (pre-existing))`

同样存在于 built `SKILL.md` line 188, 204。

**建议**: 删除多余的 `)`。

### 2.5 Consumer 看到的 exit code 语言不可观测 (LOW)

**证据** (`genCodegraphProbe()` 注入的散文):

```
Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available (exit 0) → ...
- Stale (exit 2) → ...
- Unavailable (exit 1) → ...
```

Caller（plan/autoplan/implement）调用 `/codegraph` skill，后者返回**文本**（"unavailable" 或结构化输出），而非 exit code。Exit code 是 `/codegraph` 内部 Step 0 跑 `bin/parax-codegraph.ts` 的产物，caller 永远观测不到。

**影响**: LLM 读到 "Available (exit 0) → use all..." 可能试图解析一个不存在的 exit code，而非根据 `/codegraph` 的实际文本返回来分支。

**建议**: 将 exit code 引用替换为 `/codegraph` 实际返回的行为描述:
```
- /codegraph returns structured data → use all codegraph tools
- /codegraph returns "unavailable" → degrade to Glob + Read + grep  
- /codegraph warns "stale index" → use existing data with caution; cross-verify with Read
```

### 2.6 "external adapter" 标签不精确 (TRIVIAL)

**证据**: `genCodegraphProbe()` 散文写 "Call /codegraph (external adapter)"。`/codegraph` 是 parax 内部 skill（`skills/codegraph/SKILL.md.tmpl`），它**包裹**外部的 codegraph MCP，但自身是内部 adapter。SKILL.md.tmpl 前端描述正确: "A soft MCP adapter"。

实际三层关系:
- **External**: codegraph MCP (`npx @colbymchenry/codegraph`)
- **Internal adapter**: `/codegraph` skill（parax 维护）
- **Consumer**: plan/autoplan/implement 等 pipeline skill

称 `/codegraph` 为 "external adapter" 混淆了这个层级。

**建议**: s/external adapter/internal MCP adapter/ 或直接删除 "external"。

---

## 3. 未发现的问题（覆盖确认）

| 检查项 | 结论 | 证据 |
|--------|------|------|
| 降级链散文 vs SKILL.md.tmpl 一致性 | PASS | 二者降级路径吻合: no .codegraph/→init, stale→sync, MCP absent→Read/grep, incomplete→cross-verify |
| MCP 工具名真实性 | PASS | tool-outputs.md 中 7 个工具名全部在 MCP system-reminder 中存在 |
| 孤儿导出 | PASS | `genCodegraphProbe` 被 `scripts/generators/index.ts:71` 的 `CODEGRAPH_PROBE` resolver 引用；所有 bin 函数被 `main()` 调用 |
| 过度设计 | PASS | probe 脚本职责清晰（db/新鲜度/语言 三步），每个函数单一职责，无可合并的抽象 |
| 改名残留 | PASS | codegraph 全部文件零 `tenet`/`tailor`/`sf-`/`SF` 残留 |
| `execFileSync` 异常安全 | PASS | `defaultNewestSrcMtime` 中 git 命令异常由 `probeCodegraphStaleness` 的 try/catch 兜底；`main()` 顶层 try/catch 兜底所有意外 |
| `readdirSync` 使用 | PASS | 在 `probeCodegraphLanguages` 中正确使用，被 try/catch 包裹 |
| `import.meta.main` 入口 | PASS | 正确使用，与其他 bin 脚本一致 |

---

## 4. Summary

| # | 发现 | 严重性 | 来源 | 建议 |
|---|------|--------|------|------|
| 1 | 2b: plan 中 "Call /codegraph" 重复（challenge 遗留） | MEDIUM | plan/SKILL.md:453,476-478 | 删除硬编码 `### 1.1 Call /codegraph` 节 |
| 2 | 2d: 降级表缺 4 工具（challenge 遗留） | LOW | gen-codegraph-probe.ts | 补 callees/impact/node/search 降级行 |
| 3 | codegraph_status 未收录进 tool-outputs.md | LOW | tool-outputs.md | 添加 codegraph_status 输出样例 |
| 4 | 函数缺 TSDoc（4 个导出函数） | MEDIUM | bin/parax-codegraph.ts | 各加 `/** */` JSDoc |
| 5 | `EXIT_STALE = 2` 常量缺失 | LOW | bin/parax-codegraph.ts:72 | 添加常量，替换硬编码 |
| 6 | `(pre-existing))` 双括号 | TRIVIAL | SKILL.md.tmpl:71,87 | 删多余 `)` |
| 7 | Consumer 散文引用不可观测的 exit code | LOW | gen-codegraph-probe.ts | 改 exit code 引用为返回值行为描述 |
| 8 | "external adapter" 标签不精确 | TRIVIAL | gen-codegraph-probe.ts | s/external/internal/ |

**已修复（challenge report 提出后）**: 2a (heading 层级)、2c (exit 2 坍缩为 Unavailable)

**open 问题中建议优先处理**: #1（重复）和 #4（TSDoc）—— 均 MEDIUM，且是实打实的规范违反。
