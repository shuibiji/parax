// gen-preamble-routing.ts — preamble 段:管线结构(TIER2 管线成员+)。
// gstack 对标:无单独对标——这是 SF 自己的段(管线成员需要知道自己在全链的位置)。
export function genPreambleRouting(_tier: number): string {
  return `## Pipeline

SF gates work through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the requirement folder.

\`plan → autoplan → split → scenarios → implement → review\`

- **plan** — the only writer of the requirement folder + frozen design.md.
- **autoplan** — pure review; produces the autoplan.md Verdict machine line.
- **split** — the ONLY birthplace of the task ledger (tasks.jsonl). Mandatory.
- **scenarios** — per-task Gherkin scenarios (scenarios/{Tnnn}.md).
- **implement** — one task = one branch (group) + one commit tagged [req-Tnnn].
- **review** — per-task verdict file (reviews/{Tnnn}.md); APPROVE unlocks done.

Gates (sf-phase-gate) enforce artifact presence before each phase. Done stamps
require three script-verified pieces of evidence, never LLM self-report.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.`;
}
