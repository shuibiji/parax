/**
 * @fileoverview 在用户接受计划后选择执行路线，记录范围内的自动决定并在关口或已核实的 PR 停手
 */
import {applyJobGuard, type Guard, type GuardEvent} from "./circuit-breaker";
import {freezeAnchor, type GoalGate} from "./goal-anchor";
import {findJob} from "./job-store";
import type {JobSkill} from "./job-types";

type DecisionAuditEntry = {
    source: "auto_policy";
    stage: "autoplan" | Exclude<JobSkill, "plan">;
    reason: string;
    timestamp: string;
};
type AutoEvent = Exclude<GuardEvent, {type: "lock" | "resume" | "approve"}>
    | {type: "decision"; stage: DecisionAuditEntry["stage"]; reason: string; proposal?: Partial<GoalGate["anchor"]>}
    | {type: "delivery"; verified: boolean; prUrl: string};
type AutoRoute = {lane: "single" | "parallel"; audit: DecisionAuditEntry[]};
type AutoResult = {status: "blocked" | "gate_pending"}
    | (AutoRoute & ({status: "running" | "blocked" | "gate_pending"} | {status: "completed"; prUrl: string}));
type AutoLaunch = {
    explicitParallelDispatch?: boolean;
    assignments?: readonly {agent_code: string; assignment: string}[];
    events?: Iterable<AutoEvent>;
};

/**
 * 启动时选定路线，按交付顺序消费事件，遇到停手条件立即交回当前审计记录
 * @param stateRoot 状态根目录
 * @param jobId 持有目标关口的作业标识
 * @param launch 启动时的分工约定和本次推进的事件
 */
export function runAuto(stateRoot: string, jobId: string, launch: AutoLaunch = {}): AutoResult {
    const job = findJob(stateRoot, jobId);
    const {guard}: {guard?: Guard} = JSON.parse(job?.result_summary_json ?? "{}");
    if (job?.status === "blocked" || guard?.stop || guard?.tripped) {
        return {status: "blocked"} as const;
    }
    if (!guard || job?.status === "gate_pending") {
        return {status: "gate_pending"} as const;
    }
    const anchor = freezeAnchor(guard.anchor);
    if (!guard.approvals.some(a => a.gate === "plan_accept" && a.source === "human_signed" && a.gateVersion === anchor.gateVersion)) {
        return {status: "gate_pending"} as const;
    }

    const lane = launch.explicitParallelDispatch === true && launch.assignments?.length ? "parallel" : "single";
    const audit: DecisionAuditEntry[] = [];
    for (const event of launch.events ?? []) {
        if (event.type === "delivery") {
            // 平台回读由交付层完成，自动档到此结束
            if (!event.verified || !URL.canParse(event.prUrl)) {
                return {status: "gate_pending", lane, audit} as const;
            }
            return {status: "completed", lane, audit, prUrl: event.prUrl} as const;
        }
        // 内部提案和外部复核共用锚点约束，常规决定不写入人工审批记录
        const result = applyJobGuard(stateRoot, jobId, event.type === "decision"
            ? {type: "outside_review", proposal: event.proposal ?? {}} : event);
        if (result.status === "blocked") {
            return {status: "blocked", lane, audit} as const;
        }
        if (result.status === "gate_pending" || result.outcome === "stale_gate_version") {
            return {status: "gate_pending", lane, audit} as const;
        }
        if (event.type === "decision") {
            if (!event.reason.trim()) {
                throw new Error("Automatic decision requires an audit reason");
            }
            audit.push({source: "auto_policy", stage: event.stage, reason: event.reason, timestamp: new Date().toISOString()});
        }
    }
    return {status: "running", lane, audit} as const;
}
