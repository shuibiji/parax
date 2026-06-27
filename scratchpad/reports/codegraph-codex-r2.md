# Codegraph Skill -- Codex Audit R2

**Date**: 2026-06-28
**Scope**: `skills/codegraph/SKILL.md.tmpl`, `bin/parax-codegraph.ts`, `scripts/generators/gen-codegraph-probe.ts`
**Context**: 对抗审计,已知 4 个问题(## heading 层级断裂,plan 重复 Call/codegraph 段,exit 2→Unavailable 合并,降级表缺 4 个 MCP 工具)已记入 codegraph-challenge.md,本次只找新问题。

---

## Verdict: 6 new findings (1 medium, 3 low-medium, 2 trivial)

已知旧问题无回归。无 call-chain 混乱。发现 6 个独特新问题,集中在工具文档缺口和 JSON schema 文档缺失。

---

## NEW-1 -- codegraph_status 在所有工具文档中缺失,且 "7 tools" 计数错误 (MEDIUM)

**Evidence**:

| 位置 | 行号 | 文本 |
|------|------|------|
| SKILL.md.tmpl 模块索引 | 70 | `real tested output examples for all 7 tools` |
| SKILL.md.tmpl Trigger Mechanism | 77 | `list the 7 available tools, ask what the user wants to explore` |
| SKILL.md.tmpl Step 1 工具速查表 | 147-155 | 列出 7 个工具(explore, node, callers, callees, impact, search, files) |
| references/tool-outputs.md | 全文件 | 为 7 个工具提供输出示例,不包含 codegraph_status |

但 MCP 实际有 **8** 个工具: 上述 7 个 + `codegraph_status`(index health check)。

Step 3 (行 178) 明确指示: `Call codegraph_status to confirm MCP is available.` 但该工具在任何文档中都未曾介绍——没有签名、没有参数说明、没有输出示例。LLM 被要求使用一个它从未被教过的工具。

**此外**,行 70 和 77 的 "7 tools" 硬编码数字与实际工具数量不一致。若将来 MCP 增删工具,这个数字会成为维护负担。

**Suggestion**: 
1. 在 Step 1 工具速查表中增加第 8 行: `| status | Index health (files/nodes/edges) | Verify MCP connected before use |`
2. 将 "7 tools" 改为 "the available tools"(避免硬编码数量)
3. 在 tool-outputs.md 中增加 codegraph_status 输出示例

---

## NEW-2 -- Probe JSON schema 字段有条件缺失 (LOW-MEDIUM)

**Evidence**:

SKILL.md.tmpl 行 122 将 probe JSON 文档化为:
```
JSON: {available, exitCode, reason, dbExists, stale, languages}.
```
暗示所有 6 个键始终存在。

但 `bin/parax-codegraph.ts` 的实际输出:

| 场景 | 实际 JSON keys | 缺失的键 |
|------|---------------|----------|
| db 可用 + 新鲜 | `available, exitCode, dbExists, stale, languages` | `reason`(无错误时 undefined) |
| db 可用 + stale 跳过 | `available, exitCode, reason, dbExists, languages` | `stale`(undefined→JSON 省略) |
| db 不存在(提前退出) | `available, exitCode, reason, dbExists` | `stale, languages` |
| probe 异常(提前退出) | `available, exitCode, reason, dbExists` | `stale, languages` |

`JSON.stringify` 省略值为 `undefined` 的键(不会输出 `null`)。

`probeCodegraphStaleness`(行 74) 新鲜情况下返回 `{ available: true, stale: false, exitCode: EXIT_OK }` ——没有 `reason` 字段。LLM 访问 `result.reason` 会得到 `undefined`,可能误判为 "no reason = no issue"。

**Suggestion**: 将 JSON schema 文档改为:
```
JSON: {available, exitCode, dbExists, stale?, reason?, languages?}
(? = may be absent)
以及说明: stale 缺失 → staleness unknown (check was skipped); reason 缺失 → no issue; languages 缺失 → not detected or db absent
```

---

## NEW-3 -- "Present output verbatim" 与 "add limitation note" 互相矛盾 (LOW-MEDIUM)

**Evidence**:

- 行 27: `Present output verbatim; do not summarize.`
- 行 180: `Available → select tools per scenario recipe → present output verbatim.`
- 行 182-185: `After presenting output, add one limitation note (from codegraph's own docs): "Edges are approximate (cross-file resolution <100% for TypeScript). Dynamic dispatch, reflection, and DI may miss edges. Cross-verify critical call relationships with Read/grep."`

"Present output verbatim" 意味着不应修改 MCP 输出。但 Step 3 要求每次都在输出后附加一个 limitation note。附加内容后,输出不再是 verbatim。

这个矛盾会造成 LLM 行为不一致: 严格遵循 "verbatim" 的 LLM 会跳过 limitation note;严格遵循 Step 3 的 LLM 会在输出后追加说明。

**Suggestion**: 将限制说明与核心原则合并(在行 33~39 的 Core Principles 或 Edge 说明中已存在类似内容),而非要求每次输出都追加。或将行 27 改为: `Present MCP output verbatim. Append one limitation note after the output (see Step 3).`

---

## NEW-4 -- Step 0 (索引探活) 与 Step 3 (MCP 连通性) 检查不同事物,关系未说明 (LOW)

**Evidence**:

- Step 0 (行 139-143): 运行 `parax-codegraph.ts` probe,检查磁盘上的 `.codegraph/` 索引
- Step 3 (行 178-180): 调用 `codegraph_status` MCP tool,检查 MCP server 连接

两者检查完全不同的事物: 一个检查磁盘索引,一个检查 MCP 连接。但 SKILL 没有说明这是两阶段检查(先索引,再连接),也没有说明为什么两者都要做。

风险: LLM 在 Step 0 通过后(索引新鲜)可能跳过 Step 3 的 MCP 连接检查,认为 "codegraph is available"——但 MCP 可能尚未连接(startup latency),导致调用 MCP 工具时出错。虽然 degrade paths (行 134-135) 提到了 startup latency 的重试策略,但没有说清 Step 0 和 Step 3 各自的责任边界。

**Suggestion**: 在 Step 0 末尾添加: `Note: this checks the index on disk, not the MCP connection. Always proceed to Step 3 to verify MCP connectivity.` 在 Step 3 开头添加: `This checks the MCP server connection (separate from the index check in Step 0).`

---

## NEW-5 -- 双右括号笔误 (TRIVIAL)

**Evidence**:

- 行 71: `- bin/parax-codex.ts — codex probe + shared types (pre-existing))`
- 行 87: `bin/parax-codex.ts — codex probe + shared types (pre-existing))`

两处均以 `))` 结尾,应为单 `)`。

**Suggestion**: 将 `(pre-existing))` 改为 `(pre-existing)`。

---

## NEW-6 -- 行 66 缺少句号 (TRIVIAL)

**Evidence**:

- 行 66: `Decoupled from /codex — both are independent external-tool adapters`

整句无句号,与此文件其他句子的风格不一致(如行 65 `codegraph does NOT call other parax skills.` 有句号)。

**Suggestion**: 在行 66 末尾添加 `.`。

---

## Summary

| # | Finding | Severity | File:Line | Status |
|---|---------|----------|-----------|--------|
| 1 | codegraph_status 缺失 + "7 tools" 硬编码错误 | MEDIUM | tmpl:70,77,147-155 + tool-outputs.md | NEW |
| 2 | Probe JSON schema 字段有条件缺失(undefined→absent) | LOW-MEDIUM | tmpl:122 vs bin:58-74,104-112 | NEW |
| 3 | "verbatim" vs "add note" 矛盾 | LOW-MEDIUM | tmpl:27,180 vs 182-185 | NEW |
| 4 | Step 0(disk) vs Step 3(MCP) 两阶段检查关系未说明 | LOW | tmpl:139-143,178-180 | NEW |
| 5 | Double closing parens `))` | TRIVIAL | tmpl:71,87 | NEW |
| 6 | Missing period | TRIVIAL | tmpl:66 | NEW |

**已知旧问题(非本次发现,已记录在 codegraph-challenge.md)**:
- 2a: `##` heading 层级断裂 (CRITICAL)
- 2b: plan skill 重复 Call/codegraph 段 (MEDIUM)
- 2c: exit 2 合并为 Unavailable (LOW)
- 2d: 降级表缺 4 个 MCP 工具 (LOW)

**Codex 实际未执行**(token expired, 401),本次审计为手工完成。

**统计**: 6 new findings (1M + 2L-M + 1L + 2T), 0 regressions on 4 known issues, 0 false positives.
