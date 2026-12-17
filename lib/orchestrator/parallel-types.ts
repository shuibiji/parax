/**
 * @fileoverview 定义并行任务的排班、关口预览和建批回执
 */
import type {AgentName} from "../agents";
import type {ExecutionMode, JobSkill, JobStatus, WorkflowMode} from "./types";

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
export interface PlannedWave {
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
export interface ConfirmedDispatchBatch {
    batchId: string;
    baseSha: string;
    jobs: readonly {taskKey: string; jobId: string; jobNo: number; status: JobStatus}[];
}
