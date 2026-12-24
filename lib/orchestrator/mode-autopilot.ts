/**
 * @fileoverview 按用户原话直启全自动作业，选择适用评审并在 PR 顶部披露自动决定
 */
import type {Database} from "bun:sqlite";
import {existsSync, readFileSync} from "node:fs";
import {PLAN_REVIEW_PHASES} from "../artifacts/plan-artifact";
import {
    applyGate, applyJobGuard, APPROVAL_SOURCE, GUARD_EVENT, hasFinalApproval, type GoalGate, type GuardEvent, type GuardResult,
} from "./mode-guard";
import {findJob, readBatchSnapshot} from "./runtime-store";
import {JOB_STATUS, type JobSkill, type WorkflowMode} from "./runtime-types";

type Change = {ui?: boolean | null};
type PolicyNote = {source: typeof APPROVAL_SOURCE.AUTO_POLICY; text: string};
type PrunedReview = {source: typeof APPROVAL_SOURCE.AUTO_POLICY; review: JobSkill; reason: string};
type AutopilotResult =
    | GuardResult
    | (GuardResult & {
        source: typeof APPROVAL_SOURCE.AUTO_POLICY;
        lane: "single";
        promptForDispatch: false;
    })
    | (GuardResult & {
        source: typeof APPROVAL_SOURCE.AUTO_POLICY;
        reviews: JobSkill[];
        prunedReviews: PrunedReview[];
    })
    | (GuardResult & {action: "stop"; verifiedPrUrl: string})
    | (GuardResult & {
        assumptions: PolicyNote[];
        autoDecisions: PolicyNote[];
        prBody: string;
    });
type PreparePrEvent = {
    type: "prepare_pr";
    lane: "single" | "parallel";
    reviews: readonly JobSkill[];
    prunedReviews: readonly PrunedReview[];
    assumptions: readonly string[];
    autoDecisions: readonly string[];
    prBody: string;
};
export type AutopilotEvent =
    | Exclude<GuardEvent, {type: "lock" | "approve"}>
    | ({type: "start"; mode?: WorkflowMode}
        & Partial<Omit<GoalGate["anchor"], "gateVersion">>)
    | {
        type: "approve";
        gate: GoalGate["approvals"][number]["gate"];
        gateVersion: number;
        reason: string;
    }
    | {type: "reviews"; change: Change}
    | PreparePrEvent
    | {type: "verified_pr"; url: string};

/**
 * 仅在明确无界面改动时略过设计评审
 * @param change 方案回执中的界面适用性
 */
function selectReviews(change: Change) {
    const noUi = change?.ui === false;
    const reviews: JobSkill[] = PLAN_REVIEW_PHASES.filter(phase => phase !== "plan-design-review" || !noUi);
    reviews.push("qa");
    const prunedReviews: PrunedReview[] = noUi
        ? [{source: APPROVAL_SOURCE.AUTO_POLICY, review: "plan-design-review", reason: "No UI changes"}] : [];
    return {reviews, prunedReviews};
}

/**
 * 把全自动作业的假设、裁决和裁剪理由置于原始 PR 正文之前
 * @param assumptions 自推前提
 * @param autoDecisions 自动决定及关口理由
 * @param prunedReviews 略过的评审及原因
 * @param prBody 原始正文
 * @param approvals 本批关口的实际批准记录
 */
export function formatAutopilotPrHeader(assumptions: readonly PolicyNote[], autoDecisions: readonly PolicyNote[],
    prunedReviews: readonly PrunedReview[], prBody: string, approvals: GoalGate["approvals"] = []) {
    const signed = approvals.filter(a => a.source === APPROVAL_SOURCE.HUMAN_SIGNED).map(a => `${a.gate} v${a.gateVersion}`);
    return [
        signed.length ? `## Autopilot (auto_policy, human_signed: ${signed.join(", ")})` : "## Autopilot (auto_policy, no human sign-off)",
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
    return {source: APPROVAL_SOURCE.AUTO_POLICY, text};
}

/**
 * 首步锁定原话，后续沿用作业关口，收到平台核实的 PR 地址后停手
 * @param stateRoot 状态根目录或父控事务连接
 * @param jobId 当前作业标识
 * @param event 启动请求、实际改动、关口事件或交付回执
 */
export function applyAutopilot(stateRoot: string | Database, jobId: string, event: AutopilotEvent): AutopilotResult {
    if (findJob(stateRoot, jobId)?.workflow_mode !== "autopilot") {
        throw new Error("Autopilot requires an autopilot job");
    }
    if (event.type === "start") {
        const {rawPrompt, goals, exclusions = [], acceptanceCriteria = []} = event;
        if (event.mode !== "autopilot" || !rawPrompt?.trim()) {
            throw new Error("Explicit autopilot mode and a non-empty prompt are required");
        }
        const initialGuard = applyJobGuard(stateRoot, jobId, {type: "lock", anchor: {
            rawPrompt, goals: goals ?? [rawPrompt], exclusions, acceptanceCriteria, gateVersion: 1,
        }});
        return {...initialGuard, source: APPROVAL_SOURCE.AUTO_POLICY, lane: "single", promptForDispatch: false};
    }
    if (event.type === "approve") {
        const {gate, gateVersion, reason} = event;
        return applyJobGuard(stateRoot, jobId, {
            type: "approve", decision: {gate, gateVersion, reason, source: APPROVAL_SOURCE.AUTO_POLICY},
        });
    }
    if (event.type !== "reviews" && event.type !== "prepare_pr" && event.type !== "verified_pr") {
        return applyJobGuard(stateRoot, jobId, event);
    }
    const guard = applyJobGuard(stateRoot, jobId, {type: "resume"});
    // 披露被拒后仍可重算前言，实际交付须先恢复作业
    if (guard.stop || guard.tripped || guard.status === JOB_STATUS.GATE_PENDING
        || (guard.status === JOB_STATUS.BLOCKED && event.type !== "prepare_pr")) {
        return guard;
    }
    if (event.type === "reviews") {
        const {reviews, prunedReviews} = selectReviews(event.change);
        return {...guard, source: APPROVAL_SOURCE.AUTO_POLICY, reviews, prunedReviews};
    }
    if (event.type === "verified_pr") {
        if (!hasFinalApproval(guard)) {
            return guard;
        }
        if (!event.url.trim()) {
            throw new Error("A verified PR URL is required");
        }
        return {...guard, action: "stop", verifiedPrUrl: event.url};
    }
    const assumptions = event.assumptions.map(policyNote);
    const autoDecisions = [
        policyNote(`Execution lane: ${event.lane}`), policyNote(`Selected reviews: ${event.reviews.join(", ")}`),
        ...event.autoDecisions.map(policyNote),
    ];
    for (const approval of guard.approvals) {
        if (approval.source === APPROVAL_SOURCE.AUTO_POLICY) {
            autoDecisions.push(policyNote(`${approval.gate} (v${approval.gateVersion}): ${approval.reason}`));
        }
    }
    const prBody = formatAutopilotPrHeader(assumptions, autoDecisions, event.prunedReviews, event.prBody, guard.approvals);
    return {...guard, assumptions, autoDecisions, prBody};
}

type ShipState = Pick<PreparePrEvent, "lane" | "reviews" | "prunedReviews" | "assumptions"> & {
    audit: {reason: string}[];
    guard?: GoalGate;
    lastRun?: string;
};
export type ManagedEvent = Exclude<GuardEvent, {type: "approve" | "lock" | "resume"}>
    | {type: "decision"; reason: string; proposal?: Partial<GoalGate["anchor"]>};
type ShipReceipt = {
    planPath?: string;
    reviewPath?: string;
    assumptions?: string[];
    events?: ManagedEvent[];
    body?: string;
    checkpoint?: {kind: string};
};

/**
 * 在关口副本上预判交付提案，正式裁决留给父控
 * @param state 批首已锁定的目标
 * @param receipt Ship 当前回执
 */
export function hasShipGate(state: ShipState, receipt: ShipReceipt) {
    return receipt.events?.some(event => {
        if (event.type === "decision" || event.type === "outside_review") {
            const proposal = event.proposal;
            return proposal && (("gateVersion" in proposal && proposal.gateVersion !== state.guard!.anchor.gateVersion)
                || applyGate({...state.guard!}, {type: "outside_review", proposal}) === "drift_blocked");
        }
        return event.type === "hard_stop" || event.type === GUARD_EVENT.PLAN_REVISION;
    });
}

/**
 * 派发和验收共用披露格式，发送前补入 Ship 尚未交回的假设和决定
 * @param stateRoot 状态根目录或父控事务连接
 * @param jobId 批首任务编号
 * @param state 已归档的交付材料
 * @param receipt 发送前的 Ship 回执
 */
export function shipHeader(stateRoot: string | Database, jobId: string, state: ShipState, receipt: ShipReceipt = {}) {
    const decisions = receipt.events?.filter(event => event.type === "decision") ?? [];
    const prepared = applyAutopilot(stateRoot, jobId, {
        type: "prepare_pr", lane: state.lane, reviews: state.reviews, prunedReviews: state.prunedReviews,
        assumptions: [...state.assumptions, ...receipt.assumptions ?? []],
        autoDecisions: [...state.audit, ...decisions].map(d => d.reason), prBody: "",
    });
    if (!("prBody" in prepared)) {
        throw new Error("Autopilot stopped before PR disclosure");
    }
    return prepared.prBody;
}

/**
 * 单路续跑前交回关口和熔断事件，交付记账前核对最新披露
 * @param stateRoot 状态根目录
 * @param stepId 受管步骤编号
 * @param resuming 父控正在对账尚未完成的步骤
 */
export function checkManagedReceipt(stateRoot: string, stepId: string, resuming = false) {
    const step = findJob(stateRoot, stepId)!;
    if (step.workflow_mode !== "autopilot" && step.workflow_mode !== "auto") {
        return;
    }
    const {receiptPath, receipt: archived, eventRun, planPath} = JSON.parse(step.result_summary_json!);
    if (receiptPath && !existsSync(receiptPath)) {
        return;
    }
    const receipt: ShipReceipt | undefined = receiptPath ? JSON.parse(readFileSync(receiptPath, "utf8")) : archived;
    if (!receipt) {
        return;
    }
    const {jobs, runs} = readBatchSnapshot(stateRoot, step.batch_id)!;
    const job = jobs[0]!;
    const state: ShipState = JSON.parse(job.result_summary_json!);
    const calls = runs.filter(run => run.job_id === stepId);
    const fresh = calls.slice(calls.findIndex(run => run.id === state.lastRun) + 1);
    const recorded = state.lastRun && (!fresh.length || (!receiptPath && eventRun && !fresh.some(run => run.id === eventRun)));
    // 首次发布时，父控须先按正式排除项和验收条件裁决提案
    const firstProposal = step.skill_name === "plan" && (receipt.planPath ?? planPath) && receipt.reviewPath
        && receipt.events?.some(event => (event.type === "decision" || event.type === "outside_review") && event.proposal);
    if (!recorded && (firstProposal || hasShipGate(state, receipt)
        || receipt.events?.some(event => event.type === GUARD_EVENT.REPAIR_FAILED || event.type === GUARD_EVENT.CROSS_STAGE_REWORK))) {
        return receipt;
    }
    if (step.skill_name !== "ship" || step.workflow_mode !== "autopilot") {
        return;
    }
    // 签字后先对账提交、推送和平台状态，补账前再核对披露
    if (resuming && recorded && receipt.checkpoint?.kind !== "ledger"
        && receipt.events?.some(event => event.type === GUARD_EVENT.PLAN_REVISION)) {
        return;
    }
    if (receipt.body || receipt.checkpoint?.kind === "pr" || receipt.checkpoint?.kind === "ledger") {
        // 父控已记过本次决定时，补账只需带上验收后才归档的假设
        const header = shipHeader(stateRoot, job.id, state, recorded ? {assumptions: receipt.assumptions} : receipt);
        if (!receipt.body?.startsWith(header)) {
            throw new Error("Missing verified PR or disclosure");
        }
    }
}
