/**
 * @fileoverview 在用户接受计划后选择执行路线，记录范围内的自动决定并在关口或已核实的 PR 停手
 */
import type {Database} from "bun:sqlite";
import {
    applyJobGuard, APPROVAL_GATE, APPROVAL_SOURCE, freezeAnchor, hasFinalApproval, type GoalGate, type Guard, type GuardEvent,
} from "./mode-guard";
import {findJob} from "./runtime-store";
import {JOB_STATUS, type JobSkill} from "./runtime-types";

type DecisionAuditEntry = {
    source: typeof APPROVAL_SOURCE.AUTO_POLICY;
    stage: "autoplan" | Exclude<JobSkill, "plan">;
    reason: string;
    timestamp: string;
};
type AutoEvent = Exclude<GuardEvent, {type: "lock" | "resume" | "approve"}>
    | {type: "decision"; stage: DecisionAuditEntry["stage"]; reason: string; proposal?: Partial<GoalGate["anchor"]>}
    | {type: "delivery"; verified: boolean; prUrl: string};
type AutoRoute = {lane: "single" | "parallel"; audit: DecisionAuditEntry[]};
type AutoResult =
    | {status: typeof JOB_STATUS.BLOCKED | typeof JOB_STATUS.GATE_PENDING}
    | (AutoRoute & (
        | {status: typeof JOB_STATUS.RUNNING | typeof JOB_STATUS.BLOCKED | typeof JOB_STATUS.GATE_PENDING}
        | {status: typeof JOB_STATUS.COMPLETED; prUrl: string}
    ));
type AutoLaunch = {
    explicitParallelDispatch?: boolean;
    assignments?: readonly {agent_code: string; assignment: string}[];
    events?: Iterable<AutoEvent>;
};

/**
 * 启动时选定路线，按交付顺序消费事件，遇到停手条件立即交回当前审计记录
 * @param stateRoot 状态根目录或父控事务连接
 * @param jobId 持有目标关口的作业标识
 * @param launch 启动时的分工约定和本次推进的事件
 */
export function runAuto(stateRoot: string | Database, jobId: string, launch: AutoLaunch = {}): AutoResult {
    const job = findJob(stateRoot, jobId);
    const {guard}: {guard?: Guard} = JSON.parse(job?.result_summary_json ?? "{}");
    if (job?.status === JOB_STATUS.BLOCKED || guard?.stop || guard?.tripped) {
        return {status: JOB_STATUS.BLOCKED};
    }
    if (!guard || job?.status === JOB_STATUS.GATE_PENDING) {
        return {status: JOB_STATUS.GATE_PENDING};
    }
    const anchor = freezeAnchor(guard.anchor);
    if (!guard.approvals.some(a => a.gate === APPROVAL_GATE.PLAN_ACCEPT
        && a.source === APPROVAL_SOURCE.HUMAN_SIGNED && a.gateVersion === anchor.gateVersion)) {
        return {status: JOB_STATUS.GATE_PENDING};
    }

    const lane = launch.explicitParallelDispatch === true && launch.assignments?.length ? "parallel" : "single";
    const audit: DecisionAuditEntry[] = [];
    for (const event of launch.events ?? []) {
        if (event.type === "delivery") {
            // 平台回读由交付层完成，自动档到此结束
            if (!hasFinalApproval(guard) || !event.verified || !URL.canParse(event.prUrl)) {
                return {status: JOB_STATUS.GATE_PENDING, lane, audit};
            }
            return {status: JOB_STATUS.COMPLETED, lane, audit, prUrl: event.prUrl};
        }
        // 内部提案和外部复核共用锚点约束，常规决定不写入人工审批记录
        const result = applyJobGuard(stateRoot, jobId, event.type === "decision"
            ? {type: "outside_review", proposal: event.proposal ?? {}} : event);
        if (result.status === JOB_STATUS.BLOCKED) {
            return {status: JOB_STATUS.BLOCKED, lane, audit};
        }
        if (result.status === JOB_STATUS.GATE_PENDING || result.outcome === "stale_gate_version") {
            return {status: JOB_STATUS.GATE_PENDING, lane, audit};
        }
        if (event.type === "decision") {
            if (!event.reason.trim()) {
                throw new Error("Automatic decision requires an audit reason");
            }
            audit.push({source: APPROVAL_SOURCE.AUTO_POLICY, stage: event.stage, reason: event.reason, timestamp: new Date().toISOString()});
        }
    }
    return {status: JOB_STATUS.RUNNING, lane, audit};
}
