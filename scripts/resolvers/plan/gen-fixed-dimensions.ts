// gen-fixed-dimensions.ts — Step 3 检查维度表(纯数据,LLM 对照覆盖)+ wedge 楔子狠问。

export function genFixedDimensions(): string {
  return `## Plan Dimensions

LLM must cover all dimensions for the detected type. These are NOT questions to
recite in order — they are gaps to fill conversationally.

### feature

| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Wedge — what is the smallest version that pays off THIS WEEK? Push hard. | "it is only useful once ALL of it is done" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "should work" / "it is popular" |

### change

| # | Dimension | Red Flags |
|---|-----------|-----------|
| C3 | Rollback plan — feature flag? old logic preserved? DB migration reversible? | "just test it after the change" |
| C4 | Smaller alternative — can you achieve the goal without touching the core logic? | "must change it, no other way" |

### refactor

| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Wedge — which independent slice hurts most and pays off this week if cut first? | "refactor the whole project at once" |
| R4 | Verification — test suite coverage? manual regression checklist? | "equivalent transformation, cannot break" |

### Wedge follow-through (F3 / R3)

Counter ready when the user resists: "if the small version has no value, the value is not thought through — it does not mean it must be big."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its
  time comes. Do not pretend it is tracked.
- User insists on full scope → fine, scope = everything; digestion happens at
  /split (groups + tasks), not by silently shrinking the plan.
`;
}
