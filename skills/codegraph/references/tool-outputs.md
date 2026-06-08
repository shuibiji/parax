# CodeGraph Tool Output Examples

Real tested output from each MCP tool (session: 2026-06-09, SF repo, 56 files indexed).

## explore

Input: `codegraph_explore(query: "probeCodexBinary external-check")`

Output: "Found 13 symbols across 3 files." Includes:
- Blast radius section — what depends on these symbols, test coverage warnings
- Source Code blocks — verbatim, line-numbered, grouped by file with symbol names
- Note: "The code below is the verbatim, current on-disk source — read from disk
  on this call and line-numbered, byte-for-byte identical to what the Read tool
  returns. Do not Read a file shown here."

## search

Input: `codegraph_search(query: "CheckResult")`

Output: "Search Results (5 found)"
- CheckResult (interface) — lib/external-check.ts:13
- probeCodexBinary (function) — lib/external-check.ts:24 (+ signature)
- probeCodexAuth (function) — lib/external-check.ts:36 (+ signature)
- probeCodexVersion (function) — lib/external-check.ts:55 (+ signature)
- ../lib/external-check.ts (import) — test/codex-check.test.ts:3 (+ full import line)

## callers

Input: `codegraph_callers(symbol: "parseDesignHeader")`

Output: "Callers of parseDesignHeader (1 found)"
- upsertYamlHeader (function) — lib/design-header.ts:197

Note: cross-file callers may be incomplete (TypeScript resolution is not 100%).

## callees

Input: `codegraph_callees(symbol: "upsertYamlHeader")`

Output: "Callees of upsertYamlHeader (4 found)"
- parseDesignHeader (function) — lib/design-header.ts:54
- hasClosedFrontmatter (function) — lib/design-header.ts:188
- serializeHeader (function) — lib/design-header.ts:154
- DesignHeader (interface) — lib/design-header.ts:14

## impact

Input: `codegraph_impact(symbol: "deriveCode")`

Output: "Impact: "deriveCode" affects 2 symbols"
- lib/design-header.ts: deriveCode:41, design-header.ts:1

Format: file-level grouping with symbol names and line numbers. Does not show
transitive impact (only direct dependents).

## node

Input: `codegraph_node(symbol: "deriveCode", includeCode: true)`

Output: Includes name (kind), location, full signature, source code block
(line-numbered), and a "Trail" section listing callees/relationships for
further exploration.

## files

Input: `codegraph_files(path: "lib", format: "tree")`

Output: "Project Structure (16 files)"
- Tree view with (language, symbol count) per file
- Available formats: tree (hierarchical), flat (simple list), grouped (by language)
