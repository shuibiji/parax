/**
 * @fileoverview 构建代码结构查询的探测降级与来源标记规则
 */

/**
 * 生成代码分析阶段的 Codegraph 探测规则
 *
 * 由以下 Skills 消费
 * - autoplan
 * - implement
 * - plan
 * - plan-design-review
 * - plan-eng-review
 * - plan-review
 * - review
 * @returns Codegraph 的可用性探测降级与来源标记规则
 */
export function genCodegraphProbe(): string {
    return `**Codegraph Probe Rules**

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available (exit 0) → index is current; use all codegraph structured data. This branch
  covers both "no \`reason\`" and a \`reason\` that does NOT end in "staleness check
  skipped" — grammar detection can fail on an index that is itself current
- Age unknown (exit 0 WITH a \`reason\` ending "staleness check skipped") → the probe could
  not judge the index age (no git repo, no source files, or no readable mtime). This is NOT
  "current". Treat it like exit 2: use the data, but cross-verify anything load-bearing
  with Read
- Stale (exit 2) → data may be behind the working tree; use existing data with caution;
  cross-verify critical findings with Read
- Unavailable (exit 1) → codegraph outputs "unavailable", degrade to Glob + Read + grep
- Do NOT re-run codegraph's own probe (but do execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (fix) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"`;
}
