/**
 * @fileoverview 定义编排任务、受管调用的状态和进程探活接口
 */
import {join} from "node:path";

export type JobSkill =
    | "plan"
    | "plan-review"
    | "plan-design-review"
    | "plan-case-review"
    | "plan-eng-review"
    | "implement"
    | "review"
    | "qa"
    | "ship";
export type WorkflowMode = "standard" | "guided" | "auto" | "autopilot";
export type ExecutionMode = "current" | "worker_readonly" | "worker_worktree";
export type RunKind = "step" | "review";

// 编排任务从排队到结束的各个状态
export const JOB_STATUS = {
    QUEUED: "queued",
    RUNNING: "running",
    REVIEWING: "reviewing",
    GATE_PENDING: "gate_pending",
    MERGE_PENDING: "merge_pending",
    BLOCKED: "blocked",
    COMPLETED: "completed",
    FAILED: "failed",
    CANCELLED: "cancelled",
} as const;
export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

// 单次受管调用的启动、运行和结束状态
export const RUN_STATUS = {
    STARTING: "starting",
    RUNNING: "running",
    OK: "ok",
    AUTH_FAILED: "auth_failed",
    QUOTA_EXCEEDED: "quota_exceeded",
    RATE_LIMITED: "rate_limited",
    NETWORK_ERROR: "network_error",
    TIMEOUT: "timeout",
    NO_CONTENT: "no_content",
    UNAVAILABLE: "unavailable",
    FAILED: "failed",
    INTERRUPTED: "interrupted",
} as const;
export type RunStatus = (typeof RUN_STATUS)[keyof typeof RUN_STATUS];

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
    [JOB_STATUS.QUEUED]: [
        JOB_STATUS.RUNNING, JOB_STATUS.REVIEWING, JOB_STATUS.GATE_PENDING, JOB_STATUS.BLOCKED, JOB_STATUS.CANCELLED,
    ],
    [JOB_STATUS.RUNNING]: [
        JOB_STATUS.REVIEWING, JOB_STATUS.GATE_PENDING, JOB_STATUS.MERGE_PENDING, JOB_STATUS.BLOCKED,
        JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED,
    ],
    [JOB_STATUS.REVIEWING]: [
        JOB_STATUS.RUNNING, JOB_STATUS.GATE_PENDING, JOB_STATUS.MERGE_PENDING, JOB_STATUS.BLOCKED,
        JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED,
    ],
    [JOB_STATUS.GATE_PENDING]: [JOB_STATUS.QUEUED, JOB_STATUS.BLOCKED, JOB_STATUS.COMPLETED, JOB_STATUS.CANCELLED],
    [JOB_STATUS.MERGE_PENDING]: [
        JOB_STATUS.QUEUED, JOB_STATUS.BLOCKED, JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED,
    ],
    [JOB_STATUS.BLOCKED]: [JOB_STATUS.QUEUED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED],
    [JOB_STATUS.COMPLETED]: [],
    [JOB_STATUS.FAILED]: [],
    [JOB_STATUS.CANCELLED]: [],
};

/**
 * 判断受管进程或进程组是否仍在运行
 * @param pid 进程号
 * @param processGroupId 进程组号
 */
export type ProcessLivenessProbe = (pid: number, processGroupId?: number | null) => boolean;
