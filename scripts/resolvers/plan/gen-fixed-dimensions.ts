// gen-fixed-dimensions.ts — Step 3 检查维度表(纯数据,LLM 对照覆盖)+ wedge 楔子狠问。

export function genFixedDimensions(): string {
  return `## Plan Dimensions

LLM must cover all dimensions for the detected type. These are NOT questions to
recite in order — they are gaps to fill conversationally.

### feature

| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Wedge — what is the smallest version that pays off THIS WEEK? Push hard. | "必须全做完才有用" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "应该可以""比较流行" |

### change

| # | Dimension | Red Flags |
|---|-----------|-----------|
| C3 | Rollback plan — feature flag? old logic preserved? DB migration reversible? | "改完测一下就行" |
| C4 | Smaller alternative — can you achieve the goal without touching the core logic? | "必须改,没别的办法" |

### refactor

| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Wedge — which independent slice hurts most and pays off this week if cut first? | "整个项目一起重构" |
| R4 | Verification — test suite coverage? manual regression checklist? | "等价变换,不会坏" |

### Wedge follow-through (F3 / R3)

Counter ready when the user resists: "做小了没价值 = 价值没想清楚,不是必须做大."
- User narrows → scope locks to the wedge. The cut-off part has NO record
  mechanism — say so plainly: it stays in your head; run /plan again when its
  time comes. Do not pretend it is tracked.
- User insists on full scope → fine, scope = everything; digestion happens at
  /split (groups + tasks), not by silently shrinking the plan.
`;
}
