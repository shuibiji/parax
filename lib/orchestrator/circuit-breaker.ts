/**
 * @fileoverview 在作业回执中保存目标关口，分别限制同缺陷修复、规划修订和跨阶段返工
 */
import {ensureLocalIdentity, withParaxDb, withTransaction} from "../db";
import {applyGate, freezeAnchor, type GateEvent, type GoalGate} from "./goal-anchor";
import {findJob, saveSummary, transitionJobStatus} from "./job-store";
import type {JobStatus} from "./job-types";

const planRevisionLimit = 3;

type Repair = {patch: string; failureLog: string};
export type Guard = GoalGate & {
    failures: Record<string, Repair[]>;
    planRevisions: number;
    crossStageReworks: number;
    technicalRetries: number;
    tripped?: "same_defect_limit" | "plan_revision_limit" | "cross_stage_rework_limit";
};
type RoundEvent = GateEvent | ({type: "repair_failed"; caseKey: string; failureKind: string; title: string} & Repair)
    | {type: "cross_stage_rework"} | {type: "technical_retry"; reason: "rate_limited" | "5xx" | "network_error"};
export type GuardResult = Guard & {status: JobStatus; outcome: string};
export type GuardEvent = RoundEvent | {type: "lock"; anchor: GoalGate["anchor"]} | {type: "resume"};

/**
 * 复验失败按已修轮次计，跨阶段返工在动手前扣预算
 * @param guard 当前作业的关口和计数
 * @param event 本次实际发生的业务或技术事件
 */
function advance(guard: Guard, event: RoundEvent) {
    switch (event.type) {
        case "repair_failed": {
            const kind = event.failureKind.trim().toLowerCase().replace(/[\s_-]+/g, "_");
            const attempts = guard.failures[`${event.caseKey}::${kind}`] ??= [];
            attempts.push({patch: event.patch, failureLog: event.failureLog});
            if (attempts.length === 2) {
                guard.tripped = "same_defect_limit";
            }
            break;
        }
        case "cross_stage_rework":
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
 * @param stateRoot 状态根目录
 * @param jobId 当前任务标识
 * @param event 首次锁定、续跑或本轮事件
 */
export function applyJobGuard(stateRoot: string, jobId: string, event: GuardEvent): GuardResult {
    return withParaxDb(stateRoot, db => withTransaction(db, () => {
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
                status = "blocked";
            } else if (outcome === "gate_pending") {
                status = "gate_pending";
            } else if (outcome === "approved" && status === "gate_pending") {
                status = "queued";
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
    }));
}
