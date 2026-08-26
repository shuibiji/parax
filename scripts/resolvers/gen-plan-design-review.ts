/**
 * @fileoverview 构建计划设计评审阶段的运行说明
 */

import type {BuildContext} from "./index.ts";
import {genDesignRuntime} from "./gen-design-runtime.ts";

/**
 * 生成计划设计评审的运行模式说明
 *
 * 由 plan-design-review Skill 直接消费并在 autoplan 第二阶段复用
 * @returns 独立运行和 Autoplan 运行的分支说明
 */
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

/**
 * 生成计划设计评审阶段的指定说明片段
 *
 * 由 plan-design-review Skill 的 PLAN_DESIGN_REVIEW 占位符消费
 * @param ctx 构建上下文
 * @param fragment 需要生成的说明片段
 * @returns 设计运行说明或运行模式说明
 */
export function genPlanDesignReview(ctx: BuildContext, fragment?: string): string {
    if (fragment === "runtime") {
        return genDesignRuntime(ctx, "plan-review");
    }
    if (fragment === "mode") {
        return modeInstructions();
    }
    throw new Error(`PLAN_DESIGN_REVIEW requires runtime or mode — got ${fragment ?? "(none)"}`);
}
