// gen-fixed-dimensions.ts — Step 3 检查维度表(纯数据,LLM 对照覆盖)。

export function genFixedDimensions(): string {
  return `## Plan Dimensions

LLM must cover all dimensions for the detected type. These are NOT questions to
recite in order — they are gaps to fill conversationally.

### feature

| # | Dimension | Red Flags |
|---|-----------|-----------|
| F3 | Minimum verifiable version — can you ship a slice smaller than the full feature? | "必须全做完才有用" |
| F4 | Evidence basis — documented source? prior art? or pure inference? | "应该可以""比较流行" |

### change

| # | Dimension | Red Flags |
|---|-----------|-----------|
| C3 | Rollback plan — feature flag? old logic preserved? DB migration reversible? | "改完测一下就行" |
| C4 | Smaller alternative — can you achieve the goal without touching the core logic? | "必须改,没别的办法" |

### refactor

| # | Dimension | Red Flags |
|---|-----------|-----------|
| R3 | Minimum incision — which module/class is most independent and can be done first? | "整个项目一起重构" |
| R4 | Verification — test suite coverage? manual regression checklist? | "等价变换,不会坏" |
`;
}
