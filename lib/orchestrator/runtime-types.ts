/**
 * @fileoverview 定义编排任务、受管调用的状态和进程探活接口
 */
import {join} from "node:path";

export type JobSkill = "plan" | "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review"
    | "implement" | "review" | "qa" | "ship";
export type WorkflowMode = "standard" | "guided" | "auto" | "autopilot";
export type ExecutionMode = "current" | "worker_readonly" | "worker_worktree";
export type JobStatus = "queued" | "running" | "reviewing" | "gate_pending" | "merge_pending" | "blocked"
    | "completed" | "failed" | "cancelled";
export type RunKind = "step" | "review";
export type RunStatus = "starting" | "running" | "ok" | "auth_failed" | "quota_exceeded" | "rate_limited"
    | "network_error" | "timeout" | "no_content" | "unavailable" | "failed" | "interrupted";

// 标准档允许直接启动的技能
export const JOB_SKILLS: readonly JobSkill[] = [
    "plan", "plan-review", "plan-design-review", "plan-case-review", "plan-eng-review", "implement", "review", "qa", "ship",
];
// 用户未配置时的全机并发上限
export const DEFAULT_MAX_CONCURRENCY = 4;
// 工程评审结论的有效期为七天
export const ENG_REVIEW_MAX_AGE_MS = 7 * 86400000;
// 与活跃槽位部分索引共用相同条件
export const ACTIVE_RUN_STATUS_SQL = "status IN ('starting','running')";
// 从失败调用的错误日志中识别瞬时故障
export const TRANSIENT_FAILURE_PATTERN = /\b(?:50[0234]|overloaded|server_error)\b/;
// 每份日志默认读取的末尾字节数
export const LOG_TAIL_BYTES = 1024;
// 强制终止前等待进程自行退出的毫秒数
export const TERMINATE_GRACE_MS = 5000;

/**
 * 按调用编号和输出流定位受管日志
 * @param dir 日志目录
 * @param runId 调用编号
 * @param stream 标准输出或错误流
 */
export function runLogPath(dir: string, runId: string, stream: "stdout" | "stderr"): string {
    return join(dir, `${runId}.${stream}.log`);
}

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
