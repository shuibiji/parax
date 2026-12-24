/**
 * @fileoverview 锁定作业目标和审批版本，限制重复修复、规划修订和跨阶段返工
 */
import type {Database} from "bun:sqlite";
import {ensureLocalIdentity, withParaxDb, withTransaction} from "../db";
import {findJob, saveSummary, transitionJobStatus} from "./runtime-store";
import {JOB_STATUS, type JobStatus} from "./runtime-types";

type GoalAnchor = Readonly<{
    rawPrompt: string;
    goals: readonly string[];
    exclusions: readonly string[];
    acceptanceCriteria: readonly string[];
    gateVersion: number;
}>;

// 关口审批记录中的签字来源
export const APPROVAL_SOURCE = {
    HUMAN_SIGNED: "human_signed",
    AUTO_POLICY: "auto_policy",
} as const;

// 需要按版次核对的审批关口
export const APPROVAL_GATE = {
    PLAN_ACCEPT: "plan_accept",
    AUTOPLAN_FINAL_APPROVE: "autoplan_final_approve",
} as const;

// 各执行路线交回的修复、返工和修订事件
export const GUARD_EVENT = {
    REPAIR_FAILED: "repair_failed",
    CROSS_STAGE_REWORK: "cross_stage_rework",
    PLAN_REVISION: "plan_revision",
} as const;

type Approval = {gate: (typeof APPROVAL_GATE)[keyof typeof APPROVAL_GATE]; gateVersion: number} & (
    | {source: typeof APPROVAL_SOURCE.HUMAN_SIGNED}
    | {source: typeof APPROVAL_SOURCE.AUTO_POLICY; reason: string}
);
type HardStop = {
    type: "hard_stop";
    reason:
        | "infeasible"
        | "missing_permission"
        | "unknown_dirty_tree"
        | "goal_conflict"
        | "accept_risk"
        | "weaken_assertions";
};

export type GoalGate = {anchor: GoalAnchor; approvals: Approval[]; stop?: HardStop | {type: "drift_blocked"}};
type GateEvent =
    | HardStop
    | {type: "outside_review"; proposal: Partial<GoalAnchor>}
    | {type: typeof GUARD_EVENT.PLAN_REVISION; gateVersion: number; changeType?: "scope" | "design" | "behavior" | "architecture" | "wording"}
    | {type: "approve"; decision: Approval};

/**
 * 首次锁定和读回时都冻结锚点及其各项清单
 * @param anchor 当前版次的原始约定
 */
export function freezeAnchor(anchor: GoalAnchor): GoalAnchor {
    return Object.freeze({
        rawPrompt: anchor.rawPrompt, gateVersion: anchor.gateVersion, goals: Object.freeze([...anchor.goals]),
        exclusions: Object.freeze([...anchor.exclusions]), acceptanceCriteria: Object.freeze([...anchor.acceptanceCriteria]),
    });
}

/**
 * 外审可以补充意见，原话与目标须保持原意，排除项和验收项须全部保留
 * @param anchor 已锁定的约定
 * @param proposal 外审提议替换的字段
 */
function conflicts(anchor: GoalAnchor, proposal: Partial<GoalAnchor>) {
    const {rawPrompt, goals, exclusions, acceptanceCriteria} = proposal;
    return (rawPrompt !== undefined && rawPrompt !== anchor.rawPrompt)
        || (goals && (goals.some(goal => !anchor.goals.includes(goal)) || anchor.goals.some(goal => !goals.includes(goal))))
        || (exclusions && anchor.exclusions.some(item => !exclusions.includes(item)))
        || (acceptanceCriteria && anchor.acceptanceCriteria.some(item => !acceptanceCriteria.includes(item)));
}

/**
 * 处理当前版关口，旧版审批只留作审计
 * @param gate 作业回执中的关口
 * @param event 改稿、复核、审批或停手请求
 */
export function applyGate(gate: GoalGate, event: GateEvent) {
    const {anchor} = gate;
    if (event.type === "hard_stop") {
        gate.stop = event;
        return "hard_stop";
    }
    if (event.type === "outside_review") {
        if (conflicts(anchor, event.proposal)) {
            gate.stop = {type: "drift_blocked"};
            return "drift_blocked";
        }
        return "reviewed";
    }
    if (event.type === GUARD_EVENT.PLAN_REVISION) {
        gate.anchor = freezeAnchor({...anchor, gateVersion: anchor.gateVersion + 1});
        return "gate_pending";
    }
    const decision = event.decision;
    if (decision.source === APPROVAL_SOURCE.AUTO_POLICY && !decision.reason.trim()) {
        throw new Error("Automatic approval requires an audit reason");
    }
    gate.approvals.push(decision);
    return "approved";
}

const planRevisionLimit = 3;

type Repair = {patch: string; failureLog: string};
export type Guard = GoalGate & {
    failures: Record<string, Repair[]>;
    planRevisions: number;
    crossStageReworks: number;
    technicalRetries: number;
    tripped?: "same_defect_limit" | "plan_revision_limit" | "cross_stage_rework_limit";
};
type RoundEvent =
    | GateEvent
    | ({type: typeof GUARD_EVENT.REPAIR_FAILED; caseKey: string; failureKind: string; title: string} & Repair)
    | {type: typeof GUARD_EVENT.CROSS_STAGE_REWORK}
    | {type: "technical_retry"; reason: "rate_limited" | "5xx" | "network_error"};
export type GuardResult = Guard & {status: JobStatus; outcome: string};
export type GuardEvent = RoundEvent | {type: "lock"; anchor: GoalGate["anchor"]} | {type: "resume"};

/**
 * 复验失败按已修轮次计，跨阶段返工在动手前扣预算
 * @param guard 当前作业的关口和计数
 * @param event 本次实际发生的业务或技术事件
 */
function advance(guard: Guard, event: RoundEvent) {
    switch (event.type) {
        case GUARD_EVENT.REPAIR_FAILED: {
            const kind = event.failureKind.trim().toLowerCase().replace(/[\s_-]+/g, "_");
            const attempts = guard.failures[`${event.caseKey}::${kind}`] ??= [];
            attempts.push({patch: event.patch, failureLog: event.failureLog});
            if (attempts.length === 2) {
                guard.tripped = "same_defect_limit";
            }
            break;
        }
        case GUARD_EVENT.CROSS_STAGE_REWORK:
            if (guard.crossStageReworks === 2) {
                guard.tripped = "cross_stage_rework_limit";
            } else {
                guard.crossStageReworks++;
            }
            break;
        case "technical_retry":
            guard.technicalRetries++;
            break;
        default: {
            const outcome = applyGate(guard, event);
            if (outcome === "gate_pending" && ++guard.planRevisions === planRevisionLimit) {
                guard.tripped = "plan_revision_limit";
            }
            return outcome;
        }
    }
    return "recorded";
}

/**
 * 合并作业回执并在触限时停手，跨阶段交接时由下一步沿用回执中的 guard
 * @param stateRoot 状态根目录或父控事务连接
 * @param jobId 当前任务标识
 * @param event 首次锁定、续跑或本轮事件
 */
export function applyJobGuard(stateRoot: string | Database, jobId: string, event: GuardEvent): GuardResult {
    if (typeof stateRoot !== "string") {
        return applyJobGuardTx(stateRoot, jobId, event);
    }
    return withParaxDb(stateRoot, db => withTransaction(db, () => applyJobGuardTx(db, jobId, event)));
}

/**
 * 在父控写事务内更新关口和作业状态
 * @param db 当前写连接
 * @param jobId 当前任务标识
 * @param event 当前关口事件
 */
export function applyJobGuardTx(db: Database, jobId: string, event: GuardEvent): GuardResult {
    const job = findJob(db, jobId);
    if (!job) {
        throw new Error(`Job not found: ${jobId}`);
    }
    const summary: {guard?: Guard} = JSON.parse(job.result_summary_json ?? "{}");
    let guard = summary.guard;
    let status = job.status;
    let outcome: string;
    if (event.type === "lock") {
        if (guard) {
            throw new Error("Goal anchor already locked");
        }
        guard = {
            anchor: freezeAnchor(event.anchor), approvals: [], failures: {},
            planRevisions: 0, crossStageReworks: 0, technicalRetries: 0,
        };
        outcome = "locked";
    } else {
        if (!guard) {
            throw new Error("Goal anchor not locked");
        }
        guard.anchor = freezeAnchor(guard.anchor);
        let reply;
        if (event.type === "approve") {
            reply = event.decision;
        } else if (event.type === "outside_review") {
            reply = event.proposal;
        } else {
            reply = event;
        }
        if ("gateVersion" in reply && reply.gateVersion !== guard.anchor.gateVersion) {
            return {...guard, status, outcome: "stale_gate_version"};
        }
        if (event.type === "resume" || guard.stop || guard.tripped) {
            return {...guard, status, outcome: guard.stop?.type ?? (guard.tripped ? "tripped" : "resumed")};
        }
        outcome = advance(guard, event);
        if (outcome === "reviewed") {
            return {...guard, status, outcome};
        }
        if (guard.stop || guard.tripped) {
            status = JOB_STATUS.BLOCKED;
        } else if (outcome === "gate_pending") {
            status = JOB_STATUS.GATE_PENDING;
        } else if (outcome === "approved" && status === JOB_STATUS.GATE_PENDING) {
            status = JOB_STATUS.QUEUED;
        }
    }
    const json = JSON.stringify({...summary, guard});
    if (status !== job.status) {
        transitionJobStatus(db, jobId, job.status, status, json);
    } else {
        // 状态表没有原地流转，单纯记账时沿用当前事务的写锁
        saveSummary(db, jobId, json, ensureLocalIdentity(db).userId);
    }
    return {...guard, status, outcome: guard.tripped ? "tripped" : outcome};
}

/**
 * 核对当前版次的最终评审批准
 * @param gate 本批目标关口
 */
export function hasFinalApproval(gate: GoalGate) {
    return gate.approvals.some(a => a.gate === APPROVAL_GATE.AUTOPLAN_FINAL_APPROVE && a.gateVersion === gate.anchor.gateVersion);
}
