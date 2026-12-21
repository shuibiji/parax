/**
 * @fileoverview 按依赖和路径安排波次，预览分工并在关口确认后建批
 */
import type {Database} from "bun:sqlite";
import {posix} from "node:path";
import type {AgentName} from "../../agents";
import {withTransaction} from "../../db";
import {createJobBatch} from "../runtime/store";
import type {ExecutionMode, JobSkill, JobStatus, WorkflowMode} from "../runtime/types";

// 工作稿中的任务以批内唯一键引用前置任务
export interface WaveTaskInput {
    taskKey: string;
    skillName: JobSkill;
    assignment: string;
    executionMode: ExecutionMode;
    agentCode: AgentName;
    allowedPaths: readonly string[];
    dependsOn: readonly string[];
    modelOverride?: string | null;
    effortOverride?: string | null;
}

type PlannedTask = WaveTaskInput & {jobNo: number};

// 批内序号跨波次连续递增
interface PlannedWave {
    wave: number;
    tasks: readonly PlannedTask[];
}

// 最终关口按建批顺序展示分工，保留本轮阶段输入供读回核对
export interface DispatchPreview {
    workflowMode: Extract<WorkflowMode, "guided">;
    baseSha: string;
    retainedInputs: readonly string[];
    tasks: readonly (PlannedTask & {wave: number; modelLabel: string; effortLabel: string})[];
}

// 主控按任务键关联本批的运行记录
interface ConfirmedDispatchBatch {
    batchId: string;
    baseSha: string;
    jobs: readonly {taskKey: string; jobId: string; jobNo: number; status: JobStatus}[];
}

/**
 * 将授权路径统一为仓库内的相对路径
 * @param path 文件或目录路径
 */
function relativePath(path: string) {
    const normalized = posix.normalize(path).replace(/\/$/, "");
    if (!path || posix.isAbsolute(path) || normalized === ".." || normalized.startsWith("../")) {
        throw new Error(`Expected a repository-relative path: ${path}`);
    }
    return normalized;
}

/**
 * 按完整路径段判断两项授权是否重叠
 * @param a 已选路径
 * @param b 候选路径
 */
function overlaps(a: string, b: string) {
    return a === b || a === "." || b === "." || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/**
 * 按输入顺序逐波选取前置任务已排完且写路径互斥的任务
 * @param tasks 本轮任务分工
 */
export function planExecutionWaves(tasks: readonly WaveTaskInput[]): PlannedWave[] {
    const pending = new Map<string, WaveTaskInput>();
    for (const task of tasks) {
        if (pending.has(task.taskKey)) {
            throw new Error(`Duplicate task key: ${task.taskKey}`);
        }
        pending.set(task.taskKey, {...task, allowedPaths: task.allowedPaths.map(relativePath), dependsOn: [...task.dependsOn]});
    }
    for (const task of tasks) {
        for (const key of task.dependsOn) {
            if (!pending.has(key)) {
                throw new Error(`Unknown dependency for ${task.taskKey}: ${key}`);
            }
        }
    }

    const waves: PlannedWave[] = [];
    let jobNo = 1;
    while (pending.size) {
        const selected = [];
        const paths: string[] = [];
        for (const task of pending.values()) {
            if (task.dependsOn.some(key => pending.has(key)) || task.allowedPaths.some(b => paths.some(a => overlaps(a, b)))) {
                continue;
            }
            selected.push({...task, jobNo: jobNo++});
            paths.push(...task.allowedPaths);
        }
        if (!selected.length) {
            throw new Error(`Dependency cycle among tasks: ${[...pending.keys()].join(", ")}`);
        }
        // 整波选定后再移出，避免后继任务提前进入同一波
        for (const task of selected) {
            pending.delete(task.taskKey);
        }
        waves.push({wave: waves.length + 1, tasks: selected});
    }
    return waves;
}

/**
 * 按本轮工作稿排出最终关口的一屏分工
 * @param draftTasks 工作稿中的任务分工
 * @param retainedInputs 本轮适用阶段保留的输入路径
 * @param baseSha 当前目标分支的提交
 */
export function buildGuidedDispatchPreview(draftTasks: readonly WaveTaskInput[], retainedInputs: readonly string[],
    baseSha: string): DispatchPreview {
    const tasks = planExecutionWaves(draftTasks).flatMap(({wave, tasks: waveTasks}) => waveTasks.map(task => {
        const modelOverride = task.modelOverride?.trim() || null;
        const effortOverride = task.effortOverride?.trim() || null;
        return {...task, wave, modelOverride, effortOverride,
            modelLabel: modelOverride ?? "Follow", effortLabel: effortOverride ?? "Follow"};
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
