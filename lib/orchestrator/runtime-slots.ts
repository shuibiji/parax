/**
 * @fileoverview 为受管调用回收死亡进程的槽位，跨项目认领和交接容量
 */
import type {Database} from "bun:sqlite";
import {withParaxDb, withTransaction, type JobRunRow} from "../db";
import {isProcessAlive, type ProcessOwner} from "./runtime-process";
import {
    claimJobForRun, clearProcessOwner, findJob, finishJobRun, listActiveJobRuns, transitionJobStatus, type RunClaim, type RunReceipt,
} from "./runtime-store";
import {JOB_STATUS, RUN_STATUS, type ExecutionMode, type ProcessLivenessProbe, type RunKind} from "./runtime-types";

type SlotResult = {status: "bypass_current"} | (RunClaim & {reclaimed: Pick<JobRunRow, "job_id" | "run_no">[]});
interface SlotRequest {
    jobId: string;
    executionMode: ExecutionMode;
    spawnsManagedCli: boolean;
    kind: RunKind;
    agent: JobRunRow["agent_code"];
}

/**
 * 在认领事务内回收全机已确认退出的调用
 * @param db 当前写连接
 * @param probe 判断进程或进程组是否存活
 * @param skipJobId 留给单路恢复流程对账的任务
 */
export function reclaimDeadSlots(db: Database, probe: ProcessLivenessProbe = isProcessAlive, skipJobId?: string) {
    const reclaimed: Pick<JobRunRow, "job_id" | "run_no">[] = [];
    for (const run of listActiveJobRuns(db)) {
        // 启动占位尚未登记本次进程，任务回执可能来自上一轮
        if (run.status === RUN_STATUS.STARTING || run.job_id === skipJobId) {
            continue;
        }
        const {pid, processGroupId, supervisorPid, wave}: ProcessOwner & {supervisorPid?: number; wave?: number} =
            JSON.parse(findJob(db, run.job_id)?.result_summary_json ?? "{}");
        if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
            continue;
        }
        // 单路父控在子进程退出后还要验收产物，波次批首的父控只负责整批调度
        if (!wave && typeof supervisorPid === "number" && Number.isInteger(supervisorPid) && supervisorPid > 0 && probe(supervisorPid)) {
            continue;
        }
        if (!probe(pid, processGroupId)) {
            finishJobRun(db, run, {status: RUN_STATUS.INTERRUPTED, exit_code: null});
            reclaimed.push({job_id: run.job_id, run_no: run.run_no});
        }
    }
    return reclaimed;
}

/**
 * 直做的会话绕过并发池，每次新起受管调用都先回收再认领
 * @param stateRoot 本机状态根目录
 * @param request 本次派发的任务和调用方式
 * @param probe 判断进程或进程组是否存活
 */
export function claimSlot(stateRoot: string, request: SlotRequest, probe?: ProcessLivenessProbe): SlotResult {
    if (request.executionMode === "current" && request.spawnsManagedCli === false) {
        return {status: "bypass_current"};
    }
    // 持有写锁核对进程归属，避免两个派发方同时结清同一槽位
    return withParaxDb(stateRoot, db => withTransaction(db, () => {
        const reclaimed = reclaimDeadSlots(db, probe);
        const result = claimJobForRun(db, request.jobId, JOB_STATUS.QUEUED, request.kind, request.agent);
        if (result.status === "claimed") {
            clearProcessOwner(db, request.jobId);
        }
        return {...result, reclaimed};
    }));
}

/**
 * 结清已退出的阶段，保留产物并让下一阶段重新排队
 * @param stateRoot 本机状态根目录
 * @param run 刚退出的主步或只读复核
 * @param receipt 已核实的成功回执
 */
export function releaseSlotForNextStage(stateRoot: string, run: JobRunRow, receipt: RunReceipt) {
    return withParaxDb(stateRoot, db => withTransaction(db, () => {
        if (!finishJobRun(db, run, {...receipt, status: RUN_STATUS.OK})) {
            return false;
        }
        // 执行态经阻塞态重新入队，事务外只看到已释放的排队任务
        transitionJobStatus(db, run.job_id,
            run.run_kind === "step" ? JOB_STATUS.RUNNING : JOB_STATUS.REVIEWING, JOB_STATUS.BLOCKED);
        transitionJobStatus(db, run.job_id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED);
        return true;
    }));
}
