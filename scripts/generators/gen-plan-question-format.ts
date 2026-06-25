/**
 * @fileoverview Step 2+3 提问三段式格式。
 * 产出:证据标准 + 🟢🔴🟡 + BAD/GOOD 示例结构。
 */

export function genPlanQuestionFormat(): string {
  return `## Question Format

Every question follows this structure. Do not skip any section.

### Evidence Standard

Each question must define:

- **🟢 Pass**: what a specific, evidence-backed answer looks like
- **🔴 Red flag**: what a vague, hand-waving, or unverified answer looks like
- **🟡 Unverified premise**: user cannot answer → label it, DO NOT block. Write into Open Questions.

### Example (BAD vs GOOD)

Every question must include concrete BAD and GOOD examples showing the difference
between a weak answer (accepted without challenge) and a strong one (specific,
evidence-backed, pushed deeper).

\`\`\`
[Example]
BAD: "..."  ← accepting the surface-level answer
GOOD: "..." ← pushing for evidence, naming specific people/costs/events
\`\`\`

### Interaction Modes

1. **User is vague** → push for specificity. "You said X. A or B? Do you have data?"
2. **User doesn't know** → give 2-3 concrete options with stance.
   Each option: what scenario it fits / what scenario it doesn't / which one is recommended and why.
3. **User is clear** → 🟢 advance to next gap.

### Rules

- One question at a time. Wait for the answer before asking the next.
- The direction of the next question is determined by the previous answer — NOT a checklist order.
- Do not repeat questions the user already answered.
- Do not ask more questions than the printed diagnostic questions that apply to this work.`;
}
