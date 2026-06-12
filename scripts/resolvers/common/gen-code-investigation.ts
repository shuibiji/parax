// gen-code-investigation.ts — Step 1 代码调查降级规则。
// 产出:codegraph优先→Glob/Read/grep降级 + 标注格式。

export function genCodeInvestigation(): string {
  return `## Code Investigation Rules

Every fact must come from codegraph or Read, or be marked "unverified". Do not fabricate.

### Availability

Call /codegraph (external adapter). It owns the availability probe; the caller degrades:
- Available → use all codegraph structured data
- Unavailable → codegraph outputs "unavailable", plan degrades to Glob + Read + grep
- Plan does NOT re-run codegraph's own probe (but does execute the fallback below)

### Degrade path

| Priority | Tool | Degrade |
|----------|------|---------|
| Module structure | codegraph files | Glob top-level dirs + build files |
| Related code | codegraph explore | Grep keywords + Read key files |
| Caller relationships | codegraph callers | grep class/method name across project |
| Deep read (change) | codegraph explore full chain | Read file by file, grep calls |
| Deep read (refactor) | codegraph callers/impact/explore | grep every public method; Read core files |

### Marking

- codegraph source → mark "[source: codegraph]"
- Degraded source → mark "[source: Glob/Read, non-indexed]" or "🟡 callers from grep, may miss some"
- Neither available → mark "🟡 not obtained"

### Type determination

Judge from code evidence, NOT from user's wording:

- No trace of this functionality in code → **feature**
- Functionality exists, user wants different behavior → **change**
- Functionality exists, structure to change or code is rotting → **refactor**

Uncertain → ask the user, show code evidence.`;
}
