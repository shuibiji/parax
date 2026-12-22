/**
 * @fileoverview 读写本机编排批次，在同一事务内认领槽位或交接任务
 */
import type {Database} from "bun:sqlite";
import {
    ensureLocalIdentity, newId, utcNow, withParaxDbReadOnly, withTransaction, type JobRow, type JobRunRow, type UserConfigRow,
} from "../db";
import {
    ACTIVE_RUN_STATUS_SQL, DEFAULT_MAX_CONCURRENCY, JOB_STATUS, JOB_TRANSITIONS, RUN_STATUS,
    type JobStatus, type RunKind, type RunStatus,
} from "./runtime-types";

type Batch = Pick<JobRow, "project_id" | "batch_id" | "workflow_mode">;
type JobSpec = Pick<JobRow, "skill_name" | "execution_mode" | "agent_code" | "assignment">
    & Partial<Pick<JobRow, "model_override" | "effort_override" | "allowed_paths_json"
        | "worktree_branch" | "worktree_path" | "result_summary_json">>;
export type RunClaim = {status: "claimed"; run: JobRunRow} | {status: "full" | "conflict"};
type RunKey = Pick<JobRunRow, "job_id" | "run_no">;
export type RunReceipt = Pick<JobRunRow, "exit_code"> & Partial<Pick<JobRunRow, "reported_model" | "reported_effort" | "cli_session_id">>
    & {result_summary_json?: string};
export type RunEnd = RunReceipt & {
    status: Exclude<RunStatus, typeof RUN_STATUS.STARTING | typeof RUN_STATUS.RUNNING>;
};

/**
 * 复用当前连接，传入目录时只读已有运行表的快照
 * @param source 状态根目录或事务连接
 * @param read 运行表查询
 */
function readRuntime<T>(source: string | Database, read: (db: Database) => T) {
    if (typeof source !== "string") {
        return read(source);
    }
    return withParaxDbReadOnly(source, (db, version) => version < 4 ? null : read(db), "snapshot");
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
 * 在同一连接读取批次任务和历次调用
 * @param db 当前连接
 * @param batchId 批次标识
 */
function batchSnapshot(db: Database, batchId: string) {
    const jobs = batchJobs(db, batchId);
    if (!jobs.length) {
        return null;
    }
    const runs = db.query<JobRunRow, [string]>(`SELECT r.* FROM parax_job_runs r JOIN parax_jobs j ON j.id = r.job_id
        WHERE j.batch_id = ? ORDER BY j.job_no, r.run_no`).all(batchId);
    return {jobs, runs};
}

/**
 * 写事务内沿用当前连接，按目录查询时在同一只读快照中读取整批
 * @param source 状态根目录或事务连接
 * @param batchId 批次标识
 */
export function readBatchSnapshot(source: string | Database, batchId: string) {
    if (typeof source !== "string") {
        return batchSnapshot(source, batchId);
    }
    return readRuntime(source, db => db.transaction(() => batchSnapshot(db, batchId)).deferred());
}

/**
 * 按主键读取任务
 * @param source 状态根目录或事务连接
 * @param jobId 任务标识
 */
export function findJob(source: string | Database, jobId: string) {
    return readRuntime(source, db => db.query<JobRow, [string]>("SELECT * FROM parax_jobs WHERE id = ?").get(jobId));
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

/**
 * 在当前事务内统计全机占槽数
 * @param db 当前连接
 */
function activeCount(db: Database) {
    return db.query<{n: number}, []>(`SELECT count(*) AS n FROM parax_job_runs WHERE ${ACTIVE_RUN_STATUS_SQL}`).get()!.n;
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
 * @param source 状态根目录或事务连接
 */
export function listActiveJobRuns(source: string | Database) {
    return readRuntime(source, db => db.query<JobRunRow, []>(`SELECT * FROM parax_job_runs WHERE ${ACTIVE_RUN_STATUS_SQL} ORDER BY rowid`).all()) ?? [];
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
        job.allowed_paths_json ?? null, job.worktree_branch ?? null, job.worktree_path ?? null,
        status, job.result_summary_json ?? null]).changes);
}

/**
 * 在同一项目和模式下按输入顺序建批
 * @param db 写连接
 * @param input 批次归属和初始任务
 */
export function createJobBatch(db: Database, input: Omit<Batch, "batch_id"> & {
    batch_id?: string;
    jobs: readonly (JobSpec & {
        status?: typeof JOB_STATUS.QUEUED | typeof JOB_STATUS.GATE_PENDING | typeof JOB_STATUS.BLOCKED;
    })[];
}) {
    return withTransaction(db, () => {
        const batch = {...input, batch_id: input.batch_id ?? newId()};
        const {userId} = ensureLocalIdentity(db);
        input.jobs.forEach((job, index) => insertJob(db, batch, index + 1, job, job.status ?? JOB_STATUS.QUEUED, userId));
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
export function claimJobForRun(db: Database, jobId: string, from: JobStatus, kind: RunKind, agent: JobRunRow["agent_code"]): RunClaim {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const limit = db.query<Pick<UserConfigRow, "max_concurrency">, [string]>(
            "SELECT max_concurrency FROM parax_user_configs WHERE user_id = ?").get(userId)?.max_concurrency ?? DEFAULT_MAX_CONCURRENCY;
        if (activeCount(db) >= limit) {
            return {status: "full"};
        }
        const busy = db.query(`SELECT 1 FROM parax_job_runs WHERE job_id = ? AND ${ACTIVE_RUN_STATUS_SQL}`).get(jobId);
        if (busy || changeJob(db, jobId, from, kind === "step" ? JOB_STATUS.RUNNING : JOB_STATUS.REVIEWING, userId) !== 1) {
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
export function saveSummary(db: Database, jobId: string, summary: string, userId: string) {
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
            WHERE job_id = ? AND run_no = ? AND status = 'starting'`,
        [sessionId ?? null, userId, utcNow(), run.job_id, run.run_no]).changes);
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
        WHERE job_id = ?8 AND run_no = ?9 AND (${ACTIVE_RUN_STATUS_SQL} OR run_no < (SELECT max(run_no) FROM parax_job_runs WHERE job_id = ?8))`,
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
export function completeJobAndEnqueueNext(db: Database, run: RunKey, receipt: RunReceipt, next?: JobSpec) {
    return withTransaction(db, () => {
        const {userId} = ensureLocalIdentity(db);
        const job = endRun(db, run, {...receipt, status: RUN_STATUS.OK}, userId);
        if (!job) {
            return false;
        }
        checkWrite(changeJob(db, job.id, job.status, JOB_STATUS.COMPLETED, userId, receipt.result_summary_json));
        if (next) {
            const {n} = db.query<{n: number}, [string]>(
                "SELECT max(job_no) + 1 AS n FROM parax_jobs WHERE batch_id = ?").get(job.batch_id)!;
            insertJob(db, job, n, next, JOB_STATUS.QUEUED, userId);
        }
        return true;
    });
}

/**
 * 认领新槽位后清除上一轮的进程归属
 * @param db 当前写连接
 * @param jobId 已认领任务
 */
export function clearProcessOwner(db: Database, jobId: string) {
    checkWrite(db.run(`UPDATE parax_jobs SET result_summary_json = json_remove(result_summary_json, '$.pid', '$.processGroupId')
        WHERE id = ?`, [jobId]).changes);
}

/**
 * 按调用标识核对是否仍待结清
 * @param db 当前连接
 * @param runId 调用标识
 */
export function isRunOpen(db: Database, runId: string) {
    return !!db.query("SELECT 1 FROM parax_job_runs WHERE id = ? AND finished_at IS NULL").get(runId);
}

/**
 * 核对任务是否还有未结清的调用
 * @param db 当前连接
 * @param jobId 任务标识
 */
export function hasOpenRun(db: Database, jobId: string) {
    return !!db.query("SELECT 1 FROM parax_job_runs WHERE job_id = ? AND finished_at IS NULL").get(jobId);
}

/**
 * 核对当前任务是否已停派
 * @param db 当前连接
 * @param jobId 任务标识
 */
export function isJobBlocked(db: Database, jobId: string) {
    return !!db.query("SELECT 1 FROM parax_jobs WHERE id = ? AND status = 'blocked'").get(jobId);
}

/**
 * 按集成进程定位项目内最近一次并行派发
 * @param db 当前连接
 * @param projectId 项目标识
 * @param workerPid 集成进程号
 */
export function workerBatch(db: Database, projectId: string, workerPid: number) {
    return db.query<{batch_id: string}, [string, number]>(
        `SELECT batch_id FROM parax_jobs WHERE project_id=? AND job_no=1 AND result_summary_json->>'wave'=1
         AND result_summary_json->>'supervisorPid'=? ORDER BY rowid DESC LIMIT 1`).get(projectId, workerPid)?.batch_id;
}

/**
 * 按原回执和状态认领补账权
 * @param db 当前写连接
 * @param job 补账前的任务快照
 * @param summary 带补账进程号的回执
 */
export function claimJobLedger(db: Database, job: JobRow, summary: string) {
    return db.run(`UPDATE parax_jobs SET result_summary_json = ?, updated_by = ?, updated_at = ?
        WHERE id = ? AND status = ? AND result_summary_json IS ?`,
    [summary, ensureLocalIdentity(db).userId, utcNow(), job.id, job.status, job.result_summary_json]).changes;
}

/**
 * 按原分支、状态和更新时间登记获批切支
 * @param db 当前写连接
 * @param job 切支前的任务快照
 * @param branch 目标分支
 * @param updated 本次更新时间
 */
export function updateJobBranch(db: Database, job: JobRow, branch: string, updated: string) {
    return db.run(`UPDATE parax_jobs SET worktree_branch = ?, updated_by = ?, updated_at = ?
        WHERE id = ? AND worktree_branch = ? AND status = ? AND updated_at = ?`,
    [branch, ensureLocalIdentity(db).userId, updated, job.id, job.worktree_branch, job.status, job.updated_at]).changes;
}

/**
 * 任务仍处于预期状态时替换回执
 * @param db 当前写连接
 * @param job 任务标识和预期状态
 * @param summary 新回执
 */
export function replaceJobSummary(db: Database, job: Pick<JobRow, "id" | "status">, summary: string) {
    if (db.run(`UPDATE parax_jobs SET result_summary_json = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = ?`,
        [summary, ensureLocalIdentity(db).userId, utcNow(), job.id, job.status]).changes !== 1) {
        throw new Error("Job state changed");
    }
}

/**
 * 在原状态下登记本波基线、监督进程或自建树
 * @param db 当前写连接
 * @param job 任务快照
 * @param fields 本次补充的回执字段
 * @param tree 本次创建的工作树
 */
export function patchJob(db: Database, job: Pick<JobRow, "id" | "status">, fields: string,
    tree?: {branchName: string; worktreePath: string}) {
    const {changes} = db.run(`UPDATE parax_jobs SET result_summary_json=json_patch(result_summary_json, ?), updated_by=?, updated_at=?,
        worktree_branch=coalesce(?,worktree_branch), worktree_path=coalesce(?,worktree_path) WHERE id=? AND status=?`,
    [fields, ensureLocalIdentity(db).userId, utcNow(), tree?.branchName ?? null, tree?.worktreePath ?? null, job.id, job.status]);
    if (changes !== 1) {
        throw new Error("Job state changed");
    }
}

/**
 * 在已结清的单路任务之后补排下一步
 * @param db 当前写连接
 * @param jobId 已验收任务标识
 * @param next 后继步骤
 * @param summary 方案交接回执
 */
export function enqueueRecoveredJob(db: Database, jobId: string, next: JobRow["skill_name"], summary: string) {
    const {userId} = ensureLocalIdentity(db);
    const changes = db.run(`INSERT INTO parax_jobs (id,created_by,created_at,updated_by,updated_at,project_id,batch_id,
        job_no,skill_name,workflow_mode,assignment,execution_mode,agent_code,worktree_branch,worktree_path,status,result_summary_json)
        SELECT ?1,?2,?3,?2,?3,project_id,batch_id,job_no+1,?4,workflow_mode,assignment,execution_mode,agent_code,
            worktree_branch,worktree_path,'queued',?5 FROM parax_jobs WHERE id=?6`,
    [newId(), userId, utcNow(), next, summary, jobId]).changes;
    if (changes !== 1) {
        throw new Error("Failed to enqueue next job");
    }
}

/**
 * 在自动批次末尾追加由父任务派发的阶段
 * @param db 当前写连接
 * @param job 父任务
 * @param step 子任务标识
 * @param skill 阶段名称
 * @param assignment 阶段指令
 * @param summary 方案交接回执
 */
export function enqueueManagedStage(db: Database, job: JobRow, step: string, skill: JobRow["skill_name"],
    assignment: string, summary: string) {
    const added = db.run(`INSERT INTO parax_jobs (id,created_by,created_at,updated_by,updated_at,project_id,batch_id,job_no,skill_name,
        workflow_mode,assignment,execution_mode,agent_code,worktree_branch,worktree_path,status,result_summary_json)
        SELECT ?1,created_by,?2,updated_by,?2,project_id,batch_id,(SELECT max(job_no)+1 FROM parax_jobs WHERE batch_id=?3),
            ?4,workflow_mode,?5,'current',agent_code,worktree_branch,worktree_path,'queued',?6 FROM parax_jobs WHERE id=?7`,
    [step, utcNow(), job.batch_id, skill, assignment, summary, job.id]);
    if (added.changes !== 1) {
        throw new Error("Failed to enqueue managed stage");
    }
}
