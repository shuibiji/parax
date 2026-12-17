/**
 * @fileoverview 预览本轮分工，在最终关口批准并读回一致后整批入库
 */
import type {Database} from "bun:sqlite";
import {withTransaction} from "../db";
import type {ConfirmedDispatchBatch, DispatchPreview, WaveTaskInput} from "./parallel-types";
import {createJobBatch} from "./store";
import {planExecutionWaves} from "./wave-planner";

/**
 * 按本轮工作稿排出最终关口的一屏分工
 * @param draftTasks 工作稿中的任务分工
 * @param retainedInputs 本轮适用阶段保留的输入路径
 * @param baseSha 当前目标分支的提交
 */
export function buildGuidedDispatchPreview(draftTasks: readonly WaveTaskInput[], retainedInputs: readonly string[],
    baseSha: string): DispatchPreview {
    const tasks = planExecutionWaves(draftTasks).flatMap(({wave, tasks}) => tasks.map(task => {
        const modelOverride = task.modelOverride?.trim() || null;
        const effortOverride = task.effortOverride?.trim() || null;
        return {...task, wave, modelOverride, effortOverride, modelLabel: modelOverride ?? "Follow", effortLabel: effortOverride ?? "Follow"};
    }));
    return {workflowMode: "guided", baseSha, retainedInputs: [...retainedInputs], tasks};
}

/**
 * 在同一写事务内核对获批工作稿的发布结果并锁定整批分工
 * @param db 写连接
 * @param input 项目、关口预览、明确批准标记和本轮发布读回核对函数
 */
export function confirmAndPersistDispatch(db: Database, input: {
    projectId: string;
    preview: DispatchPreview;
    approved: boolean;
    readBackApproved: (db: Database, preview: DispatchPreview) => boolean;
}): ConfirmedDispatchBatch | null {
    const {preview, approved, projectId, readBackApproved} = input;
    const {tasks, baseSha} = preview;
    if (approved !== true || !tasks.length) {
        return null;
    }
    return withTransaction(db, () => {
        if (readBackApproved(db, preview) !== true) {
            return null;
        }
        const jobs = createJobBatch(db, {
            project_id: projectId,
            workflow_mode: preview.workflowMode,
            jobs: tasks.map(task => ({
                skill_name: task.skillName,
                assignment: task.assignment,
                execution_mode: task.executionMode,
                agent_code: task.agentCode,
                model_override: task.modelOverride,
                effort_override: task.effortOverride,
                allowed_paths_json: JSON.stringify(task.allowedPaths),
                result_summary_json: JSON.stringify({taskKey: task.taskKey, wave: task.wave, dependsOn: task.dependsOn, baseSha}),
            })),
        });
        return {
            batchId: jobs[0]!.batch_id,
            baseSha,
            jobs: jobs.map(job => ({taskKey: tasks[job.job_no - 1]!.taskKey, jobId: job.id, jobNo: job.job_no, status: job.status})),
        };
    });
}
