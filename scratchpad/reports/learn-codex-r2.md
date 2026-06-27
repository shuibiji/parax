# learn skill -- codex adversarial audit R2

**Date:** 2026-06-28
**Scope:** `skills/learn/SKILL.md.tmpl` + `bin/parax-learning.ts` + `lib/jsonl-store.ts`
**Method:** manual adversarial audit (codex exec unavailable -- expired refresh token)
**Known-baseline:** 5 issues from R1 (ghost subcommands, junk text, empty-slug→unknown, effectiveConfidence NaN/non-monotonic, JSON single-quote escape)

## Summary

**2 HIGH / 3 MEDIUM / 3 LOW** -- 8 new unique findings beyond the R1 baseline.

---

## HIGH

### H1. search 省略 query 时 --type/--limit 标志被误当作查询词

- **File:** `bin/parax-learning.ts`
- **Line:** 165 (query position), 151-163 (flag parsing loop)
- **Evidence:** `process.argv[4] ?? ""` 硬编码为 query 位置。执行 `bun parax-learning.ts search myslug --type pattern` 时, argv[4]=`"--type"`, 成为查询词; 标志解析从 i=5 开始, argv[5]=`"pattern"` 不是 `--limit` 或 `--type` 前缀, 类型过滤被跳过。用户本想按类型过滤, 实际却在搜索字面 "--type"。
- **Suggestion:** 在取 query 前先扫描 argv 中的标志, 将 query 设为第一个非标志参数; 或引入简单的 getopt 式解析 (flag 优先, 剩余 positional 为 query)。

### H2. 排序 tiebreaker 可返回 NaN

- **File:** `bin/parax-learning.ts`
- **Line:** 119
- **Evidence:** `new Date(b.ts).getTime() - new Date(a.ts).getTime()` — 当两条记录的 `ts` 字段都是无效日期字符串时, 减法结果为 `NaN - NaN = NaN`。`effectiveConfidence` 在 line 89 已防御 NaN ts (直接返回 `rec.confidence`), 但 tiebreaker 没有。若两条记录 primary key (effectiveConfidence) 相等且 ts 均无效, JavaScript `Array.sort` 收到 NaN comparator 行为未定义 (V8 可能不排序或不稳定)。
- **Suggestion:** tiebreaker 也加 NaN 防御: `(new Date(b.ts).getTime() || 0) - (new Date(a.ts).getTime() || 0)`。

---

## MEDIUM

### M1. `--limit 0` 被 JS falsy 规则转为 10

- **File:** `bin/parax-learning.ts`
- **Line:** 153
- **Evidence:** `parseInt(process.argv[i+1]!, 10) || 10` — `parseInt("0", 10)` 返回 `0`, 但 `0 || 10` 因 JS falsy 规则求值为 `10`。用户传 `--limit 0` 期望零结果, 实际返回 10 条。
- **Suggestion:** 用 `parseInt(..., 10)` 后以 `Number.isNaN()` 判断, 而非依赖 `||` 的 falsy 语义: `const n = parseInt(...); limit = Number.isNaN(n) ? 10 : n;`

### M2. jsonl-store.ts 声称注射消毒但 write 路径未强制执行

- **File:** `lib/jsonl-store.ts`
- **Lines:** 2 (fileoverview), 84-91 (appendJsonl body)
- **Evidence:** fileoverview 声明 "JSONL I/O + injection sanitization", 模块导出 `hasInjection` 但不导出含检查的 write wrapper。实际注射检查在 `parax-learning.ts` 的 `validateLearning` (line 48) 中执行 — 即调用方自行负责。若任何其他代码直接调用 `appendJsonl`, 注射保护不存在。库的声明与其 API 表面对不齐。
- **Suggestion:** 选项 A: `appendJsonl` 增加可选 `sanitize` 参数, 内部调用 `hasInjection`; 或选项 B: 将 fileoverview 改为 "JSONL I/O primitives; injection sanitization exported for callers"。

### M3. SKILL.md.tmpl browse 行引导用户到不存在的 export 命令

- **File:** `skills/learn/SKILL.md.tmpl`
- **Line:** 52
- **Evidence:** `| Browse recent | No `browse` subcommand exists — run `search` with an empty query (returns all, sorted), or `export` for a readable digest. |` — `export` 也是幽灵子命令 (已知问题 #1)。用户按照文档的 workaround 执行 `/learn export` 会得到 "unknown subcommand" 错误, 比原始的 `browse` 不存在更令人困惑 (文档声称有效的替代方案实际也无效)。
- **Suggestion:** 删掉 `, or `export` for a readable digest`, 只保留 `search` with empty query 作为 browse 替代。

---

## LOW

### L1. 无 --help 或 usage 输出

- **File:** `bin/parax-learning.ts`
- **Lines:** 168-170
- **Evidence:** default 分支仅输出 `"learning: unknown subcommand (log | search)"`, 不列出有效子命令、不提示可用标志 (`--type`, `--limit`), 也不提示 `--help`。`parax-learning.ts --help` 同样返回 "unknown subcommand"。
- **Suggestion:** 增加 `--help` 子命令或默认在 unknown subcommand 消息后追加 usage 摘要。

### L2. appendJsonl 嵌入换行检查是死代码

- **File:** `lib/jsonl-store.ts`
- **Lines:** 86-87
- **Evidence:** `if (line.includes("\n"))` 检查 `JSON.stringify(record)` 的输出是否含字面换行符 (0x0A)。但 `JSON.stringify` 不带 space 参数时, 所有控制字符 (含换行) 均被转义为 `\n` (二字序列 `\` + `n`), 不会产出一个真实的 0x0A 字节。此检查永不为真。
- **Suggestion:** 保留作为防御性代码 (未来若有人加 `JSON.stringify(record, null, 2)` 会触发), 但应加注释说明它是针对 pretty-print 的防护, 当前路径下为 dead code。

### L3. appendJsonl 每次写入都调 mkdirSync

- **File:** `lib/jsonl-store.ts`
- **Line:** 90
- **Evidence:** `mkdirSync(dirname(real), { recursive: true })` 在每次 `appendJsonl` 调用时执行。目录在首次写入后必定存在, 后续调用中这是无意义的文件系统 syscall。高频写入 (如批量导入) 时累积开销不可忽略。
- **Suggestion:** 缓存已创建的目录路径 (module-level `Set`), 或在调用前 `existsSync` 检查。

---

## Audit completeness

| Axis | Coverage |
|------|----------|
| `bin/parax-learning.ts` (182 lines) | Full -- dispatch, log/search, validate, searchLearnings, effectiveConfidence, loadLearnings, isWellFormedLearning |
| `lib/jsonl-store.ts` (93 lines) | Full -- readJsonl, appendJsonl, hasInjection, parseJsonlLines, expandTilde |
| `skills/learn/SKILL.md.tmpl` (90 lines) | Full -- preamble, operations table, script details, manual add flow |
| `bin/parax-slug.ts` (73 lines) | Partial -- slugify, projectDir traced for empty-slug behavior (confirms known #3) |

**Not re-reported (R1 baseline):** ghost subcommands (stats/export/prune), junk text `search (read) + ... log (write)`, empty-slug→unknown, effectiveConfidence NaN/non-monotonic sort, JSON single-quote escaping.

**Blind spots:** interaction with actual `~/.parax/projects/*/learnings.jsonl` files on disk (concurrent writes, partial lines from crashed writes); `search` output missing trailing newline when piped to shell.
