import type {BuildContext} from "./index.ts";
import {genDesignRuntime} from "./gen-design-runtime.ts";

function modeInstructions(): string {
    return `## Standalone and Autoplan Modes

**Standalone invocation:** run this skill's plan selection, UI-scope gate, artifact publication,
ledger write, report replacement, and ExitPlanMode gate in order.

**Autoplan Phase 2:** Autoplan has already frozen the exact plan path and performed intake. Skip this
skill's plan-selection offer, standalone ledger/report/dashboard/ExitPlanMode footer, and next-step
handoff. Run the same UI-scope analysis, design runtime, seven passes, plan-body edits, and task
emission. Autoplan owns the final ledger rows and task aggregation after Phase 4 approval. A no-UI
Phase 2 writes only its explicit skipped marker, never a design review record.`;
}

export function genPlanDesignReview(ctx: BuildContext, fragment?: string): string {
    if (fragment === "runtime") {
        return genDesignRuntime(ctx, "plan-review");
    }
    if (fragment === "mode") {
        return modeInstructions();
    }
    throw new Error(`PLAN_DESIGN_REVIEW requires runtime or mode — got ${fragment ?? "(none)"}`);
}
