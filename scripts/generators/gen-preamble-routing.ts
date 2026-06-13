// gen-preamble-routing.ts — preamble 段:管线结构(TIER2 管线成员+)。
// 管线成员需要知道自己在全链的位置:各阶段职责一句话 + 门禁原则。
export function genPreambleRouting(_tier: number): string {
  return `## Pipeline

SF gates work through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts in the requirement folder.

\`plan → autoplan → scenarios → implement → review\`

- **plan** — the only writer of the requirement folder + frozen design.md.
- **autoplan** — dispatches sub-reviews and writes the summary verdict to autoplan.md.
- **scenarios** — writes per-requirement behavior scenarios (scenarios.md).
- **implement** — one requirement = one branch + commits tagged [<req-id>].
- **review** — per-requirement verdict file (review.md); APPROVE unlocks done.

Gates (sf-phase-gate) enforce artifact presence before each phase. Done stamps
require script-verified evidence, never LLM self-report.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.`;
}
