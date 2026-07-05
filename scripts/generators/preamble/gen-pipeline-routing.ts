/**
 * @fileoverview preamble 段:管线结构(TIER2 管线成员+)。
 * 管线成员需要知道自己在全链的位置:各阶段职责一句话 + 产物衔接。
 */
export function genPipelineRouting(_tier: number): string {
    return `## Pipeline

parax work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts (flat files) in the project dir
\`~/.parax/projects/<slug>/\`.

\`plan → autoplan → case → implement → review\`

- **plan** — the only writer of the plan file.
- **autoplan** — dispatches sub-reviews inline; writes unified \`## PARAX REVIEW REPORT\` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **arch-review** — 6-dimension technical audit; same interactive Edit pattern.
- **case** — writes the per-branch case file.
- **implement** — one plan = one branch.
- **review** — code review: pipeline mode (plan exists) closes the requirement;
  standalone mode (no plan, diff-first — reference-aligned) is a diff audit only
  and closes nothing. Writes review-{branch_safe}-{ts}.md.

On high-risk ambiguity (architecture choices, data model decisions, destructive
operation scope, missing critical context): stop immediately, state the ambiguity
in one sentence, present 2-3 options with trade-offs, and ask the user.`;
}
