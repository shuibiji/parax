/**
 * @fileoverview 读写本机编排批次，在同一事务内认领槽位或交接任务
 */
import type {Database} from "bun:sqlite";
import {
    ensureLocalIdentity, newId, utcNow, withParaxDbReadOnly, withTransaction, type JobRow, type JobRunRow, type UserConfigRow,
} from "../db";
import {JOB_TRANSITIONS, type JobStatus, type RunKind, type RunStatus} from "./types";

type Batch = Pick<JobRow, "project_id" | "batch_id" | "workflow_mode">;
type JobSpec = Pick<JobRow, "skill_name" | "execution_mode" | "agent_code" | "assignment">
    & Partial<Pick<JobRow, "model_override" | "effort_override" | "allowed_paths_json" | "worktree_branch" | "worktree_path" | "result_summary_json">>;
type RunKey = Pick<JobRunRow, "job_id" | "run_no">;
type Receipt = Pick<JobRunRow, "exit_code"> & Partial<Pick<JobRunRow, "reported_model" | "reported_effort" | "cli_session_id">>
    & {result_summary_json?: string};
type RunEnd = Receipt & {status: Exclude<RunStatus, "starting" | "running">};

/**
 * 在已有运行表上读取快照，缺库或低版本时跳过查询
 * @param stateRoot 状态根目录
 * @param read 运行表查询
 */
function readRuntime<T>(stateRoot: string, read: (db: Database) => T) {
    return withParaxDbReadOnly(stateRoot, (db, version) => version < 4 ? null : read(db), "snapshot");
}

/**
 * 按批内序号读取任务
 * @param db 当前连接
 * @param batchId 批次标识
 */
function batchJobs(db: Database, batchId: string) {
    return db.query<JobRow, [string]>("SELECT * FROM parax_jobs WHERE batch_id = ? ORDER BY job_no").all(batchId);
}

/**
 * 在同一只读快照中读取批次任务和历次调用
 * @param stateRoot 状态根目录
 * @param batchId 批次标识
 */
export function readBatchSnapshot(stateRoot: string, batchId: string) {
    return readRuntime(stateRoot, db => db.transaction(() => {
        const jobs = batchJobs(db, batchId);
        if (!jobs.length) {
            return null;
        }
        const runs = db.query<JobRunRow, [string]>(`SELECT r.* FROM parax_job_runs r JOIN parax_jobs j ON j.id = r.job_id
            WHERE j.batch_id = ? ORDER BY j.job_no, r.run_no`).all(batchId);
        return {jobs, runs};
    }).deferred());
}

/**
 * 按主键读取任务
 * @param stateRoot 状态根目录
 * @param jobId 任务标识
 */
export function findJob(stateRoot: string, jobId: string) {
    return readRuntime(stateRoot, db => db.query<JobRow, [string]>("SELECT * FROM parax_jobs WHERE id = ?").get(jobId));
}

/**
 * 按写入顺序列出项目任务
 * @param stateRoot 状态根目录
 * @param projectId 项目标识
 */
export function listProjectJobs(stateRoot: string, projectId: string) {
    return readRuntime(stateRoot, db => db.query<JobRow, [string]>(
        "SELECT * FROM parax_jobs WHERE project_id = ? ORDER BY rowid").all(projectId)) ?? [];
}

/**
 * 按调用序号列出任务的执行记录
 * @param stateRoot 状态根目录
 * @param jobId 任务标识
 */
export function listJobRuns(stateRoot: string, jobId: string) {
    return readRuntime(stateRoot, db => db.query<JobRunRow, [string]>(
        "SELECT * FROM parax_job_runs WHERE job_id = ? ORDER BY run_no").all(jobId)) ?? [];
}

// 与活跃槽位部分索引共用相同条件
const ACTIVE = "status IN ('starting','running')";

/**
 * 在当前事务内统计全机占槽数
 * @param db 当前连接
 */
function activeCount(db: Database) {
    return db.query<{n: number}, []>(`SELECT count(*) AS n FROM parax_job_runs WHERE ${ACTIVE}`).get()!.n;
}

/**
 * 读取跨项目占槽总数
 * @param stateRoot 状态根目录
 */
export function countActiveJobRuns(stateRoot: string) {
    return readRuntime(stateRoot, activeCount) ?? 0;
}

/**
 * 列出全机待核实进程存活情况的占位记录
 * @param stateRoot 状态根目录
 */
export function listActiveJobRuns(stateRoot: string) {
    return readRuntime(stateRoot, db => db.query<JobRunRow, []>(`SELECT * FROM parax_job_runs WHERE ${ACTIVE} ORDER BY rowid`).all()) ?? [];
}

/**
 * 要求单行写入恰好命中一条记录
 * @param changes 本次写入影响的行数
 */
function checkWrite(changes: number) {
    if (changes !== 1) {
        throw new Error("Job or run state changed");
    }
}

/**
 * 在批次内登记任务及其授权范围
 * @param db 写连接
 * @param batch 批次归属
 * @param jobNo 批内序号
 * @param job 执行约定
 * @param status 初始状态
 * @param userId 操作人标识
 */
function insertJob(db: Database, batch: Batch, jobNo: number, job: JobSpec, status: JobStatus, userId: string) {
    checkWrite(db.run(`INSERT INTO parax_jobs (id, created_by, created_at, updated_by, updated_at, project_id, batch_id,
        job_no, skill_name, workflow_mode, assignment, execution_mode, agent_code, model_override, effort_override,
        allowed_paths_json, worktree_branch, worktree_path, status, result_summary_json)
        VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)`,
    [newId(), userId, utcNow(), batch.project_id, batch.batch_id, jobNo, job.skill_name, batch.workflow_mode,
        job.assignment, job.execution_mode, job.agent_code, job.model_override ?? null, job.effort_override ?? null,
        job.allowed_paths_json ?? null, job.worktree_branch ?? null, job.worktree_path ?? null, status, job.result_summary_json ?? null]).changes);
}

/**
 * 在同一项目和模式下按输入顺序建批
 * @param db 写连接
 * @param input 批次归属和初始任务
 */
export function createJobBatch(db: Database, input: Omit<Batch, "batch_id"> & {
    batch_id?: string; jobs: readonly (JobSpec & {status?: "queued" | "gate_pending" | "blocked"})[];
}) {
    return withTransaction(db, () => {
        const batch = {...input, batch_id: input.batch_id ?? newId()};
        const {userId} = ensureLocalIdentity(db);
        input.jobs.forEach((job, index) => insertJob(db, batch, index + 1, job, job.status ?? "queued", userId));
        return batchJobs(db, batch.batch_id);
    });
}

/**
 * 按原状态比较并交换任务状态，保留未替换的回执
 * @param db 写连接
 * @param jobId 任务标识
 * @param from 预期状态
 * @param to 目标状态
 * @param userId 操作人标识
 * @param summary 新回执
 */
function changeJob(db: Database, jobId: string, from: JobStatus, to: JobStatus, userId: string, summary?: string) {
    if (!JOB_TRANSITIONS[from].includes(to)) {
        throw new Error(`Invalid job transition: ${from} to ${to}`);
    }
    return db.run(`UPDATE parax_jobs SET status = ?, updated_by = ?, updated_at = ?,
        result_summary_json = coalesce(?, result_summary_json) WHERE id = ? AND status = ?`,
    [to, userId, utcNow(), summary ?? null, jobId, from]).changes;
}

/**
 * 在人工关口、等待和结案时按原状态推进任务
 * @param db 写连接
 * @param jobId 任务标识
 * @param from 预期状态
 * @param to 目标状态
 * @param summary 新回执
 */
export function transitionJobStatus(db: Database, jobId: string, from: JobStatus, to: JobStatus, summary?: string) {
    withTransaction(db, () => checkWrite(changeJob(db, jobId, from, to, ensureLocalIdentity(db).userId, summary)));
}

/**
 * 持有写锁时检查并发上限、认领任务并登记启动槽位
 * @param db 写连接
 * @param jobId 任务标识
 * @param from 认领前的预期状态
 * @param kind 主步或只读复核
 * @param agent 实际执行工具
 */
export function claimJobForRun(db: Database, jobId: string, from: JobStatus, kind: RunKind, agent: JobRunRow["agent_code"]):
    {status: "claimed"; run: JobRunRow} | {status: "full" | "conflict"} {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const limit = db.query<Pick<UserConfigRow, "max_concurrency">, [string]>(
            "SELECT max_concurrency FROM parax_user_configs WHERE user_id = ?").get(userId)?.max_concurrency ?? 4;
        if (activeCount(db) >= limit) {
            return {status: "full"};
        }
        const busy = db.query(`SELECT 1 FROM parax_job_runs WHERE job_id = ? AND ${ACTIVE}`).get(jobId);
        if (busy || changeJob(db, jobId, from, kind === "step" ? "running" : "reviewing", userId) !== 1) {
            return {status: "conflict"};
        }
        const id = newId();
        checkWrite(db.run(`INSERT INTO parax_job_runs (id, created_by, created_at, updated_by, updated_at,
            job_id, run_no, run_kind, agent_code, status)
            SELECT ?1, ?2, ?3, ?2, ?3, ?4, coalesce(max(run_no), 0) + 1, ?5, ?6, 'starting'
            FROM parax_job_runs WHERE job_id = ?4`, [id, userId, utcNow(), jobId, kind, agent]).changes);
        return {status: "claimed", run: db.query<JobRunRow, [string]>("SELECT * FROM parax_job_runs WHERE id = ?").get(id)!};
    });
}

/**
 * 仅让最新调用在对应执行阶段写任务回执
 * @param db 写连接
 * @param run 调用定位键
 */
function currentJob(db: Database, run: RunKey) {
    return db.query<JobRow, [string, number]>(`SELECT j.* FROM parax_jobs j JOIN parax_job_runs r ON r.job_id = j.id
        WHERE j.id = ?1 AND r.run_no = ?2 AND r.run_no = (SELECT max(run_no) FROM parax_job_runs WHERE job_id = ?1)
        AND j.status = CASE r.run_kind WHEN 'step' THEN 'running' ELSE 'reviewing' END`).get(run.job_id, run.run_no);
}

/**
 * 写入当前调用的进程归属或阶段回执
 * @param db 写连接
 * @param jobId 任务标识
 * @param summary 结构化回执
 * @param userId 操作人标识
 */
function saveSummary(db: Database, jobId: string, summary: string, userId: string) {
    checkWrite(db.run("UPDATE parax_jobs SET result_summary_json = ?, updated_by = ?, updated_at = ? WHERE id = ?",
        [summary, userId, utcNow(), jobId]).changes);
}

/**
 * 将启动占位置为运行中并登记已知的会话和进程信息
 * @param db 写连接
 * @param run 调用定位键
 * @param sessionId 工具原生会话标识
 * @param summary 含进程归属的回执
 */
export function markJobRunRunning(db: Database, run: RunKey, sessionId?: string, summary?: string) {
    withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        checkWrite(db.run(`UPDATE parax_job_runs SET status = 'running', cli_session_id = ?, updated_by = ?, updated_at = ?
            WHERE job_id = ? AND run_no = ? AND status = 'starting'`, [sessionId ?? null, userId, utcNow(), run.job_id, run.run_no]).changes);
        if (summary !== undefined && currentJob(db, run)) {
            saveSummary(db, run.job_id, summary, userId);
        }
    });
}

/**
 * 结清指定调用，允许旧调用补交退出证据
 * @param db 写连接
 * @param run 调用定位键
 * @param end 终态和实报信息
 * @param userId 操作人标识
 */
function endRun(db: Database, run: RunKey, end: RunEnd, userId: string) {
    checkWrite(db.run(`UPDATE parax_job_runs SET status = ?1, exit_code = ?2, reported_model = ?3, reported_effort = ?4,
        cli_session_id = coalesce(?5, cli_session_id), updated_by = ?6, updated_at = ?7, finished_at = ?7
        WHERE job_id = ?8 AND run_no = ?9 AND (${ACTIVE} OR run_no < (SELECT max(run_no) FROM parax_job_runs WHERE job_id = ?8))`,
    [end.status, end.exit_code, end.reported_model ?? null, end.reported_effort ?? null, end.cli_session_id ?? null,
        userId, utcNow(), run.job_id, run.run_no]).changes);
    return currentJob(db, run);
}

/**
 * 释放已退出或确认死亡的槽位，返回调用是否仍属当前步骤
 * @param db 写连接
 * @param run 调用定位键
 * @param end 终态和实报信息
 */
export function finishJobRun(db: Database, run: RunKey, end: RunEnd) {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const job = endRun(db, run, end, userId);
        if (job && end.result_summary_json !== undefined) {
            saveSummary(db, job.id, end.result_summary_json, userId);
        }
        return job !== null;
    });
}

/**
 * 结清已验收的调用并在同一事务内完成任务、排入下一步
 * @param db 写连接
 * @param run 调用定位键
 * @param receipt 已核实的成功回执
 * @param next 下一步执行约定，末步省略
 */
export function completeJobAndEnqueueNext(db: Database, run: RunKey, receipt: Receipt, next?: JobSpec) {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const job = endRun(db, run, {...receipt, status: "ok"}, userId);
        if (!job) {
            return false;
        }
        checkWrite(changeJob(db, job.id, job.status, "completed", userId, receipt.result_summary_json));
        if (next) {
            const {n} = db.query<{n: number}, [string]>("SELECT max(job_no) + 1 AS n FROM parax_jobs WHERE batch_id = ?").get(job.batch_id)!;
            insertJob(db, job, n, next, "queued", userId);
        }
        return true;
    });
}
