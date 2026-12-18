/**
 * @fileoverview 按用户原话直启全自动作业，裁剪评审并在 PR 顶部披露自动决定
 */
import {applyJobGuard, type GuardEvent, type GuardResult} from "./circuit-breaker";
import type {GoalGate} from "./goal-anchor";
import {findJob} from "./job-store";
import type {JobSkill, WorkflowMode} from "./job-types";

// 文件数和变更行数都在上限内才算小修
export const AUTOPILOT_PRUNE_THRESHOLDS = {maxFiles: 3, maxChangedLines: 120} as const;

type Change = {
    files: number; changedLines: number; ui: boolean;
    architecture?: boolean; schema?: boolean; publicApi?: boolean;
};
type PolicyNote = {source: "auto_policy"; text: string};
type PrunedReview = {source: "auto_policy"; review: JobSkill; reason: string};
type AutopilotResult = GuardResult
    | (GuardResult & {source: "auto_policy"; lane: "single" | "parallel"; promptForDispatch: false})
    | (GuardResult & {source: "auto_policy"; reviews: JobSkill[]; prunedReviews: PrunedReview[]})
    | (GuardResult & {action: "stop"; verifiedPrUrl: string})
    | (GuardResult & {assumptions: PolicyNote[]; autoDecisions: PolicyNote[]; prBody: string});
export type AutopilotEvent = Exclude<GuardEvent, {type: "lock" | "approve"}>
    | ({type: "start"; mode?: WorkflowMode; explicitParallelDispatch?: boolean}
        & Partial<Omit<GoalGate["anchor"], "gateVersion">>)
    | {type: "approve"; gate: GoalGate["approvals"][number]["gate"]; gateVersion: number; reason: string}
    | {type: "reviews"; change: Change}
    | {type: "prepare_pr"; lane: "single" | "parallel"; reviews: readonly JobSkill[]; prunedReviews: readonly PrunedReview[];
        assumptions: readonly string[]; autoDecisions: readonly string[]; prBody: string}
    | {type: "verified_pr"; url: string};

/**
 * 根据实际改动选择评审，为每个省略项留下理由
 * @param change 文件和行数统计及受影响的范围
 */
function selectReviews(change: Change) {
    const {maxFiles, maxChangedLines} = AUTOPILOT_PRUNE_THRESHOLDS;
    const small = change.files <= maxFiles && change.changedLines <= maxChangedLines
        && !change.architecture && !change.schema && !change.publicApi;
    const reviews: JobSkill[] = [];
    const prunedReviews: PrunedReview[] = [];
    const reason = `Small fix (${change.files} files, ${change.changedLines} changed lines) without architecture, schema or public API changes`;
    const candidates = [
        ["plan-review", small && reason],
        ["plan-design-review", !change.ui && "No UI changes"],
        ["plan-case-review", small && reason],
    ] as const;
    for (const [review, skipReason] of candidates) {
        if (skipReason) {
            prunedReviews.push({source: "auto_policy", review, reason: skipReason});
        } else {
            reviews.push(review);
        }
    }
    reviews.push("plan-eng-review", "qa");
    return {reviews, prunedReviews};
}

/**
 * 把全自动作业的假设、裁决和裁剪理由置于原始 PR 正文之前
 * @param assumptions 自推前提
 * @param autoDecisions 自动决定及关口理由
 * @param prunedReviews 略过的评审及原因
 * @param prBody 原始正文
 */
export function formatAutopilotPrHeader(assumptions: readonly PolicyNote[], autoDecisions: readonly PolicyNote[],
    prunedReviews: readonly PrunedReview[], prBody: string) {
    return [
        "## Autopilot (auto_policy, no human sign-off)",
        "### Assumptions", ...assumptions.map(item => `- ${item.text}`),
        "### Automatic decisions", ...autoDecisions.map(item => `- ${item.text}`),
        "### Skipped reviews", ...prunedReviews.map(item => `- ${item.review}: ${item.reason}`),
        "", prBody,
    ].join("\n");
}

/**
 * 为自动推断和决定标明来源
 * @param text 写入 PR 的说明
 */
function policyNote(text: string): PolicyNote {
    return {source: "auto_policy", text};
}

/**
 * 首步锁定原话，后续沿用作业关口，收到平台核实的 PR 地址后停手
 * @param stateRoot 状态根目录
 * @param jobId 当前作业标识
 * @param event 启动请求、实际改动、关口事件或交付回执
 */
export function applyAutopilot(stateRoot: string, jobId: string, event: AutopilotEvent): AutopilotResult {
    if (findJob(stateRoot, jobId)?.workflow_mode !== "autopilot") {
        throw new Error("Autopilot requires an autopilot job");
    }
    if (event.type === "start") {
        const {rawPrompt, goals, exclusions = [], acceptanceCriteria = []} = event;
        if (event.mode !== "autopilot" || !rawPrompt?.trim()) {
            throw new Error("Explicit autopilot mode and a non-empty prompt are required");
        }
        const guard = applyJobGuard(stateRoot, jobId, {type: "lock", anchor: {
            rawPrompt, goals: goals ?? [rawPrompt], exclusions, acceptanceCriteria, gateVersion: 1,
        }});
        const lane = event.explicitParallelDispatch === true ? "parallel" : "single";
        return {...guard, source: "auto_policy", lane, promptForDispatch: false} as const;
    }
    if (event.type === "approve") {
        const {gate, gateVersion, reason} = event;
        return applyJobGuard(stateRoot, jobId, {type: "approve", decision: {gate, gateVersion, reason, source: "auto_policy"}});
    }
    if (event.type !== "reviews" && event.type !== "prepare_pr" && event.type !== "verified_pr") {
        return applyJobGuard(stateRoot, jobId, event);
    }
    const guard = applyJobGuard(stateRoot, jobId, {type: "resume"});
    if (guard.stop || guard.tripped || guard.status === "blocked" || guard.status === "gate_pending") {
        return guard;
    }
    if (event.type === "reviews") {
        const {reviews, prunedReviews} = selectReviews(event.change);
        return {...guard, source: "auto_policy", reviews, prunedReviews} as const;
    }
    if (event.type === "verified_pr") {
        if (!event.url.trim()) {
            throw new Error("A verified PR URL is required");
        }
        return {...guard, action: "stop", verifiedPrUrl: event.url} as const;
    }
    const assumptions = event.assumptions.map(policyNote);
    const autoDecisions = [
        policyNote(`Execution lane: ${event.lane}`), policyNote(`Selected reviews: ${event.reviews.join(", ")}`),
        ...event.autoDecisions.map(policyNote),
    ];
    for (const approval of guard.approvals) {
        if (approval.source === "auto_policy") {
            autoDecisions.push(policyNote(`${approval.gate} (v${approval.gateVersion}): ${approval.reason}`));
        }
    }
    const prBody = formatAutopilotPrHeader(assumptions, autoDecisions, event.prunedReviews, event.prBody);
    return {...guard, assumptions, autoDecisions, prBody};
}
