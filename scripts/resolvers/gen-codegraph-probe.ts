/**
 * @fileoverview 规定查代码结构时怎么查、查不到怎么降级、结论怎么标来源。
 *
 * 好几个 skill 都要摸清代码结构(有哪些模块、谁调用谁、改这里会波及哪)。
 * codegraph 这个外部适配器能直接给出这些事实,比自己 grep 准得多,所以优先用它。
 * 但它不一定装了、装了也可能索引过期,所以这段把三种情况和对应的降级路径写死:
 * 能用就用;索引过期就照用但关键结论要 Read 复核;用不了就退回 Glob + Read + grep。
 * 还有第四种:退出 0 但带 "staleness check skipped" 的 reason —— 探测**没法判断**索引多旧
 * (没有 git 仓库、没有源文件、mtime 读不到)。那不等于"索引是新的",按过期那一档办。
 * codegraph 自己会做可用性探测,调用方不要重复探一遍。
 *
 * 最要紧的一条是标来源:每个事实要么出自 codegraph、要么出自 Read,否则必须
 * 标成"未核实"。降级查来的也要标明是降级来的(比如 grep 出的调用方可能有漏)。
 * 不许编。
 *
 * 模板里写 {{CODEGRAPH_PROBE}},构建时换成这个函数的返回值。
 *
 * 消费方(7 个):
 * - plan
 * - plan-review
 * - plan-design-review
 * - plan-eng-review
 * - autoplan
 * - implement
 * - review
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
