/**
 * @fileoverview 为受管调用回收死亡进程的槽位，跨项目认领和交接容量
 */
import {withParaxDb, withTransaction, type JobRunRow} from "../db";
import {isProcessAlive} from "./process-tree";
import {claimJobForRun, findJob, finishJobRun, listActiveJobRuns, transitionJobStatus} from "./store";
import type {ExecutionMode, ProcessLivenessProbe, RunKind} from "./types";

interface SlotRequest {
    jobId: string;
    executionMode: ExecutionMode;
    spawnsManagedCli: boolean;
    kind: RunKind;
    agent: JobRunRow["agent_code"];
}

/**
 * 直做的会话绕过并发池，每次新起受管调用都先回收再认领
 * @param stateRoot 本机状态根目录
 * @param request 本次派发的任务和调用方式
 * @param probe 判断进程或进程组是否存活
 */
export function claimSlot(stateRoot: string, request: SlotRequest, probe: ProcessLivenessProbe = isProcessAlive) {
    if (request.executionMode === "current" && request.spawnsManagedCli === false) {
        return {status: "bypass_current"} as const;
    }
    // 持有写锁核对进程归属，避免两个派发方同时结清同一槽位
    return withParaxDb(stateRoot, db => withTransaction(db, () => {
        const reclaimed: Pick<JobRunRow, "job_id" | "run_no">[] = [];
        for (const run of listActiveJobRuns(stateRoot)) {
            // 启动占位尚未登记本次进程，任务回执可能来自上一轮
            if (run.status === "starting") {
                continue;
            }
            const {pid, pgid} = JSON.parse(findJob(stateRoot, run.job_id)?.result_summary_json ?? "{}");
            if (!Number.isInteger(pid) || pid <= 0 || probe(pid, pgid)) {
                continue;
            }
            finishJobRun(db, run, {status: "interrupted", exit_code: null});
            reclaimed.push({job_id: run.job_id, run_no: run.run_no});
        }
        const result = claimJobForRun(db, request.jobId, "queued", request.kind, request.agent);
        if (result.status === "claimed") {
            // 认领会沿用任务回执，新调用登记进程前先清除上一轮的归属
            const {changes} = db.run(`UPDATE parax_jobs SET result_summary_json = json_remove(result_summary_json, '$.pid', '$.pgid')
                WHERE id = ?`, [request.jobId]);
            if (changes !== 1) {
                throw new Error("Job or run state changed");
            }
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
export function releaseSlotForNextStage(stateRoot: string, run: JobRunRow, receipt: Omit<Parameters<typeof finishJobRun>[2], "status">) {
    return withParaxDb(stateRoot, db => withTransaction(db, () => {
        if (!finishJobRun(db, run, {...receipt, status: "ok"})) {
            return false;
        }
        // 执行态经阻塞态重新入队，事务外只看到已释放的排队任务
        transitionJobStatus(db, run.job_id, run.run_kind === "step" ? "running" : "reviewing", "blocked");
        transitionJobStatus(db, run.job_id, "blocked", "queued");
        return true;
    }));
}
