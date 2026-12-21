/**
 * @fileoverview 定义编排任务、受管调用的状态和进程探活接口
 */
export type JobSkill = "plan" | "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review"
    | "implement" | "review" | "qa" | "ship";
export type WorkflowMode = "standard" | "guided" | "auto" | "autopilot";
export type ExecutionMode = "current" | "worker_readonly" | "worker_worktree";
export type JobStatus = "queued" | "running" | "reviewing" | "gate_pending" | "merge_pending" | "blocked"
    | "completed" | "failed" | "cancelled";
export type RunKind = "step" | "review";
export type RunStatus = "starting" | "running" | "ok" | "auth_failed" | "quota_exceeded" | "rate_limited"
    | "network_error" | "timeout" | "no_content" | "unavailable" | "failed" | "interrupted";

// 主步与复核交替占槽，关口和阻塞解除后重新排队
export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
    queued: ["running", "reviewing", "gate_pending", "blocked", "cancelled"],
    running: ["reviewing", "gate_pending", "merge_pending", "blocked", "completed", "failed", "cancelled"],
    reviewing: ["running", "gate_pending", "merge_pending", "blocked", "completed", "failed", "cancelled"],
    gate_pending: ["queued", "blocked", "completed", "cancelled"],
    merge_pending: ["queued", "blocked", "completed", "failed", "cancelled"],
    blocked: ["queued", "failed", "cancelled"],
    completed: [],
    failed: [],
    cancelled: [],
};

/**
 * 判断受管进程或进程组是否仍在运行
 * @param pid 进程号
 * @param processGroupId 进程组号
 */
export type ProcessLivenessProbe = (pid: number, processGroupId?: number | null) => boolean;
