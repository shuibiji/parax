/**
 * @fileoverview preamble 段:管线结构(TIER2 管线成员+)。
 * 管线成员需要知道自己在全链的位置:各阶段职责一句话 + 产物衔接。
 */
export function genPipelineRouting(_tier: number): string {
    return `## Pipeline

parax work flows through a fixed-phase pipeline. Each phase has a corresponding
skill and consumes specific artifacts (flat files) in the project dir
\`~/.parax/projects/<slug>/\`. The branch's plan is the pipeline switch: plan
present → phases couple as below; no plan → implement and review still run
standalone (build/audit only — nothing closes), plan-case does not generate.

\`plan → autoplan → plan-case → implement → review\`

- **plan** — creates the plan file (the only skill that does).
- **autoplan** — dispatches sub-reviews inline; writes unified \`## PARAX REVIEW REPORT\` to plan.md.
- **plan-review** — 7-dimension audit; each finding → AskUserQuestion → Edit plan.md directly.
- **plan-arch-review** — 6-dimension technical audit; same interactive Edit pattern.
- **plan-case** — writes the per-branch case file.
- **implement** — one plan = one branch (pipeline); builds bare requests standalone (closes nothing).
- **review** — code review: pipeline mode (plan exists) closes the requirement;
  standalone mode (no plan, diff-first — reference-aligned) is a diff audit only
  and closes nothing. Writes \`review-<ts>.md\` in pipeline mode;
  \`review-{branch_safe}-<ts>.md\` in standalone mode.`;
}
