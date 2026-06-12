// gen-ask-user-format.ts — AUQ 标准格式,跨 skill 共享。
// 适配自 gstack generate-ask-user-format.ts,简化为 SF 专用(单 host,claude)。

export function genAskUserFormat(): string {
  return `## AskUserQuestion Format

### Tool resolution (read first)

"AskUserQuestion" can resolve to two tools at runtime: the **host MCP variant**
or the **native** Claude Code tool.

**Rule:** if any \`mcp__*__AskUserQuestion\` variant is in your tool list, prefer it.
If AskUserQuestion is unavailable OR a call to it fails, do NOT silently auto-decide.
Follow the **failure fallback** below.

### When AskUserQuestion is unavailable or a call fails

- **spawned** → auto-choose the recommended option. Never prose, never BLOCKED.
- **headless** → BLOCKED; stop and wait.
- **interactive** → **prose fallback**: render the decision as markdown paragraphs
  (not ✅/❌ bullets). Must include: ELI10 of the issue, per-choice Completeness
  score, and the Recommendation with \`(recommended)\` marker.

### Format

Every AskUserQuestion is a decision brief sent as tool_use, not prose:

\`\`\`
D<N> — <one-line question title>
Project/branch/task: <1 short grounding sentence>
ELI10: <plain English, 2-4 sentences, name the stakes>
Stakes if we pick wrong: <one sentence on what breaks>
Recommendation: <choice> because <one-line reason>
Completeness: A=X/10, B=Y/10

Pros / cons:
A) <option label> (recommended)
  ✅ <pro — concrete, ≥40 chars>
  ❌ <con — honest, ≥40 chars>
B) <option label>
  ✅ <pro>
  ❌ <con>
Net: <one-line synthesis>
\`\`\`

D-numbering: first question in a skill invocation is \`D1\`; increment yourself.`;
}
