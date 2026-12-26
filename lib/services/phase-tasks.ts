/**
 * @fileoverview 按批次发布、读取和聚合规划阶段任务
 */

import {basename, resolve} from "node:path";
import type {Database} from "bun:sqlite";
import {insertRows, newId, parsePlanRef, utcNow, withProjectRead, withProjectWrite, type PhaseTaskRow} from "../db";
import {
    type ImplementationEffort,
    type ImplementationTaskDraft,
    PLAN_REVIEW_PHASES, type PlanReviewPhase,
    planRow, readPlanRow, storedSnapshot,
    extractImplementationTasks,
    isImplementationEffort,
    rewritePlan, validatedFields, validateStagedPlanPath,
    readImplementationTaskDrafts,
    readUtf8File,
    replaceImplementationTasks,
    isPlanRevisionFor, requireProjectPlanRef, readStoredPlan,
} from "./plan.ts";
import {assertAbsoluteStateRoot, deriveSlug, paraxStateRoot} from "../config/settings.ts";
import {gitOutput} from "../git-repo.ts";

/**
 * 阶段完成记录
 */
interface PhaseCompleteRecord {
    kind: "phase-complete";
    phase: PlanReviewPhase;
    plan: string;
    commit: string;
    branch: string;
    task_count: number;
}

/**
 * 单条阶段任务记录
 */
interface PhaseTaskRecord {
    kind: "task";
    priority: "P1" | "P2" | "P3";
    component: string;
    files: string[];
    effort_human: ImplementationEffort;
    effort_cc: ImplementationEffort;
    title: string;
    source_finding: string;
    verify: string;
}

/**
 * 严格解析后的单次阶段运行
 */
interface PhaseTaskBatch {
    path: string;
    metadata: PhaseCompleteRecord;
    tasks: PhaseTaskRecord[];
}

/**
 * 返回当前仓库最上层目录
 * @returns 仓库最上层目录的规范路径
 */
export function repositoryRoot(): string {
    const root = gitOutput(["rev-parse", "--show-toplevel"], process.cwd());
    if (!root) {
        throw new Error("PHASE_TASKS: NOT_GIT_REPOSITORY");
    }
    return resolve(root);
}

/**
 * 严格读取阶段任务机制使用的文本文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 经过字节合同校验的文本
 */
function readText(path: string, label: string): string {
    const text = readUtf8File(path, label);
    if (text.includes("\0") || text.includes("\r")) {
        throw new Error(`${label} must use LF text without NUL: ${path}`);
    }
    return text;
}

/**
 * 校验阶段任务来自正式计划或其工作稿
 * @param rawSource 待检查的计划引用或工作稿路径
 * @param planRef 绑定的正式计划引用
 * @returns 正式计划引用或工作稿绝对路径
 */
function validateTaskSource(
    rawSource: string,
    planRef: string,
): string {
    const resolvedSource = rawSource === planRef ? rawSource : resolve(rawSource);
    if (resolvedSource === planRef) {
        return resolvedSource;
    }
    if (!isPlanRevisionFor(resolvedSource, planRef)) {
        throw new Error("PHASE_TASKS: INVALID_TASK_SOURCE_PATH");
    }
    return resolvedSource;
}

/**
 * 返回当前完整提交编号
 * @param root 仓库最上层目录
 * @returns 当前 HEAD 的完整提交编号
 */
function currentCommit(root: string): string {
    const commit = gitOutput(["rev-parse", "HEAD"], root) || "";
    if (!/^[a-f0-9]{40}$/.test(commit)) {
        throw new Error("PHASE_TASKS: INVALID_COMMIT");
    }
    return commit;
}

/**
 * 返回当前分支名，分离 HEAD 时为空字符串
 * @param root 仓库最上层目录
 * @returns 当前分支名
 */
function currentBranch(root: string): string {
    const branch = gitOutput(["branch", "--show-current"], root);
    if (branch === null) {
        throw new Error("PHASE_TASKS: INVALID_BRANCH");
    }
    return branch;
}

/**
 * 返回最近五个提交编号
 * @param root 仓库最上层目录
 * @returns 可参与当前聚合的提交集合
 */
function recentCommits(root: string): Set<string> {
    const commits = gitOutput(["log", "--format=%H", "-n", "5"], root);
    if (commits === null) {
        throw new Error("PHASE_TASKS: INVALID_HISTORY");
    }
    return new Set(commits.split("\n"));
}

/**
 * 校验值是单行非空字符串
 * @param value 待检查值
 * @param label 错误中的字段名称
 * @returns 已收窄的字符串
 */
function oneLine(value: unknown, label: string): string {
    if (typeof value !== "string" || value.trim() === "" || /[\r\n]/.test(value)) {
        throw new Error(`${label} must be a non-empty single-line string`);
    }
    return value;
}

/**
 * 校验单条任务记录
 * @param row 当前阶段的任务行
 * @returns 严格任务记录
 */
function parseTask(row: PhaseTaskRow): PhaseTaskRecord {
    const index = row.task_order;
    const record = {kind: row.record_kind, priority: row.priority, component: row.component, files: JSON.parse(row.files_json),
        effort_human: row.effort_human, effort_cc: row.effort_cc, title: row.title, source_finding: row.source_finding,
        verify: row.verify};
    if (record.priority !== "P1" && record.priority !== "P2" && record.priority !== "P3") {
        throw new Error(`task record ${index} priority must be P1, P2, or P3`);
    }
    for (const field of ["effort_human", "effort_cc"] as const) {
        if (!isImplementationEffort(record[field])) {
            throw new Error(
                `task record ${index} ${field} must match ~<positive integer><min|h|d|w>`,
            );
        }
    }
    for (const field of ["component", "title", "source_finding", "verify"] as const) {
        oneLine(record[field], `task record ${index} ${field}`);
    }
    if (
        !Array.isArray(record.files)
        || record.files.length === 0
        || !record.files.every((file) => (
            typeof file === "string"
            && file.trim() !== ""
            && !/[\r\n,]/.test(file)
        ))
    ) {
        throw new Error(`task record ${index} files must be a non-empty canonical string array`);
    }
    return record as PhaseTaskRecord;
}

/**
 * 按发布顺序还原阶段批次，空批占用序号零
 * @param db 当前连接
 * @param projectId 项目主键
 * @param filter 批次或方案查询条件
 * @param args 查询值
 */
function batches(db: Database, projectId: string, filter: string, args: string[]): PhaseTaskBatch[] {
    const rows = db.query<PhaseTaskRow & {plan_key: string}, string[]>(`SELECT t.*, p.plan_key FROM parax_phase_tasks t
        JOIN parax_plans p ON p.id = t.plan_id AND p.project_id = t.project_id
        WHERE t.project_id = ? AND ${filter} ORDER BY t.rowid`)
        .all(projectId, ...args);
    const groups = new Map<string, PhaseTaskBatch>();
    for (const row of rows) {
        let batch = groups.get(row.run_id);
        if (!batch) {
            batch = {path: row.run_id, metadata: {kind: "phase-complete", phase: row.phase, plan: row.plan_key,
                commit: row.commit_sha, branch: row.branch, task_count: 0}, tasks: []};
            groups.set(row.run_id, batch);
        } else if (!batch.tasks.length || row.record_kind === "empty-run") {
            throw new Error("An empty run must be the only record in its batch");
        }
        if (row.record_kind === "task") {
            if (row.task_order !== batch.tasks.length + 1) {
                throw new Error("Phase task order must be sequential");
            }
            batch.tasks.push(parseTask(row));
            batch.metadata.task_count++;
        }
    }
    return [...groups.values()];
}

/**
 * 从当前阶段的受管来源读取任务
 * @param source 已校验的正式方案快照或工作稿正文
 * @param phase 当前评审阶段
 * @returns 阶段任务记录值
 */
function tasksFromSource(
    source: ReturnType<typeof storedSnapshot> | string,
    phase: PlanReviewPhase,
): Array<{
    priority: "P1" | "P2" | "P3";
    component: string;
    files: string[];
    effortHuman: ImplementationEffort;
    effortCc: ImplementationEffort;
    title: string;
    sourceFinding: string;
    verify: string;
}> {
    const node = (typeof source === "string" ? validatedFields(source) : source).implementationTasks;
    if (node === null) {
        throw new Error("Plan has no Implementation Tasks node for phase publication");
    }
    const prefixes = PLAN_REVIEW_PHASES.map((candidate) => `${candidate} — `);
    for (const task of node.tasks) {
        if (!prefixes.some((prefix) => (
            task.surfacedBy.startsWith(prefix)
            && task.surfacedBy.slice(prefix.length).trim() !== ""
        ))) {
            throw new Error("Plan task has an invalid planning review source");
        }
    }
    const prefix = `${phase} — `;
    return node.tasks
        .filter((task) => task.surfacedBy.startsWith(prefix))
        .map((task) => {
            if (task.checked) {
                throw new Error(`Plan task ${task.id} must be unchecked during phase publication`);
            }
            return {
                priority: task.priority,
                component: task.component,
                files: task.files,
                effortHuman: task.effortHuman,
                effortCc: task.effortCc,
                title: task.title,
                sourceFinding: task.surfacedBy.slice(prefix.length),
                verify: task.verify,
            };
        });
}

/**
 * 判断已有任务批次是否与本次发布内容一致
 * @param batch 已校验的阶段任务批次
 * @param phase 当前阶段
 * @param planKey 方案编号
 * @param commit 当前提交
 * @param branch 当前分支
 * @param tasks 当前阶段任务
 * @returns 是否为同一发布身份和内容
 */
function batchMatches(
    batch: PhaseTaskBatch,
    phase: PlanReviewPhase,
    planKey: string,
    commit: string,
    branch: string,
    tasks: ReturnType<typeof tasksFromSource>,
): boolean {
    if (
        batch.metadata.phase !== phase
        || batch.metadata.plan !== planKey
        || batch.metadata.commit !== commit
        || batch.metadata.branch !== branch
        || batch.tasks.length !== tasks.length
    ) {
        return false;
    }
    return batch.tasks.every((record, index) => {
        const task = tasks[index]!;
        return record.priority === task.priority
            && record.component === task.component
            && JSON.stringify(record.files) === JSON.stringify(task.files)
            && record.effort_human === task.effortHuman
            && record.effort_cc === task.effortCc
            && record.title === task.title
            && record.source_finding === task.sourceFinding
            && record.verify === task.verify;
    });
}

/**
 * 按批次号读取当前项目的阶段任务
 * @param root 仓库根目录
 * @param runId 批次号
 */
export function readPhaseTaskBatch(root: string, runId: string): PhaseTaskBatch {
    assertAbsoluteStateRoot();
    const batch = withProjectRead(paraxStateRoot(), deriveSlug(root, false), (db, id) =>
        batches(db, id, "t.run_id = ?", [runId])[0]);
    if (!batch) {
        throw new Error("Unknown phase task run");
    }
    return batch;
}

/**
 * 发布当前阶段的任务批次
 * @param phaseName 评审阶段名称
 * @param rawPlanRef 正式计划引用
 * @param source 正式计划引用或工作稿路径
 * @param root 仓库根目录
 */
export function publishPhaseTaskBatch(phaseName: string, rawPlanRef: string, source: string, root: string): string {
    const phase = parsePhase(phaseName);
    const planRef = requireProjectPlanRef(rawPlanRef);
    const resolvedSource = validateTaskSource(source, planRef);
    const planKey = basename(planRef);
    const commit = currentCommit(root);
    const branch = currentBranch(root);
    const {slug} = parsePlanRef(planRef);
    readPlanRow(paraxStateRoot(), slug, planKey);
    const stagedTasks = resolvedSource === planRef ? null : tasksFromSource(readText(resolvedSource, "Plan"), phase);
    return withProjectWrite(paraxStateRoot(), slug, (db, projectId, user) => {
        const current = planRow(db, projectId, planKey);
        const tasks = stagedTasks ?? tasksFromSource(storedSnapshot(slug, current), phase);
        const [latest] = batches(db, projectId, `t.run_id = (
            SELECT run_id FROM parax_phase_tasks WHERE project_id = ? AND plan_id = ? AND phase = ?
            ORDER BY rowid DESC LIMIT 1)`, [projectId, current.id, phase]);
        if (latest && batchMatches(latest, phase, planKey, commit, branch, tasks)) {
            return latest.path;
        }
        const runId = newId();
        const now = utcNow();
        const values = (tasks.length ? tasks : [null]).map((task, i) => [
            newId(), user, now, user, now, projectId, runId, task ? "task" : "empty-run", task ? i + 1 : 0,
            phase, current.id, branch, commit, task?.priority ?? null, task?.component ?? "", JSON.stringify(task?.files ?? []),
            task?.effortHuman ?? "", task?.effortCc ?? "", task?.title ?? "", task?.sourceFinding ?? "", task?.verify ?? "",
        ]);
        insertRows(db, `INSERT INTO parax_phase_tasks
            (id, created_by, created_at, updated_by, updated_at, project_id, run_id, record_kind, task_order,
             phase, plan_id, branch, commit_sha, priority, component, files_json, effort_human, effort_cc, title, source_finding, verify)`,
        "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", values);
        return runId;
    });
}

/**
 * 选择每个阶段最新且仍然适用的任务
 * @param taskBatches 已校验的各阶段任务批次
 * @param planKey 选定的方案编号
 * @param branch 当前分支
 * @param commits 最近提交集合
 * @param phases 显式指定的必跑阶段，留空时汇总所有适用批次
 * @returns 去重排序后的计划任务输入
 */
function selectTasks(
    taskBatches: readonly PhaseTaskBatch[],
    planKey: string,
    branch: string,
    commits: ReadonlySet<string>,
    phases: readonly PlanReviewPhase[],
): ImplementationTaskDraft[] {
    const applicablePhases = phases.length === 0 ? PLAN_REVIEW_PHASES : phases;
    const applicable = taskBatches.filter((batch) => (
        batch.metadata.plan === planKey
        && batch.metadata.branch === branch
        && commits.has(batch.metadata.commit)
        && applicablePhases.includes(batch.metadata.phase)
    ));
    const latest = new Map<PlanReviewPhase, PhaseTaskBatch>();
    for (const batch of applicable) {
        latest.set(batch.metadata.phase, batch);
    }
    for (const phase of phases) {
        if (!latest.has(phase)) {
            throw new Error(`missing current phase batch for ${phase}`);
        }
    }
    return mergeTasks([...latest.values()].map(batch => taskGroup(batch.metadata.phase, batch.tasks)));
}

/**
 * 将阶段任务还原为正式方案的任务草稿
 * @param phase 评审阶段
 * @param tasks 该阶段的任务记录
 */
function taskGroup(phase: PlanReviewPhase, tasks: PhaseTaskRecord[]) {
    return {phase, tasks: tasks.map(task => ({
        checked: false,
        priority: task.priority,
        component: task.component,
        title: task.title,
        surfacedBy: `${phase} \u2014 ${task.source_finding}`,
        effortHuman: task.effort_human,
        effortCc: task.effort_cc,
        files: task.files,
        verify: task.verify,
    }))};
}

/**
 * 按正式方案的汇总规则合并交棒时选中的批次
 * @param runs 各评审阶段已发布的整批记录
 */
export function mergePublishedTasks(runs: PhaseTaskRow[][]) {
    return mergeTasks(runs.map(rows => taskGroup(rows[0]!.phase, rows.filter(row => row.record_kind === "task").map(parseTask))));
}

/**
 * 按优先级和评审顺序合并各阶段的任务
 * @param groups 本次采用的阶段及其任务
 */
function mergeTasks(groups: Array<{phase: PlanReviewPhase; tasks: ImplementationTaskDraft[]}>): ImplementationTaskDraft[] {
    const priorityOrder = {P1: 0, P2: 1, P3: 2} as const;
    const phaseOrder = new Map(PLAN_REVIEW_PHASES.map((phase, index) => [phase, index]));
    const candidates = groups.flatMap(({phase, tasks}) => (
        tasks.map((task, index) => ({
            task,
            phase,
            phaseIndex: index,
        }))
    )).sort((left, right) => (
        priorityOrder[left.task.priority] - priorityOrder[right.task.priority]
        || phaseOrder.get(left.phase)! - phaseOrder.get(right.phase)!
        || left.task.component.localeCompare(right.task.component)
        || left.task.title.localeCompare(right.task.title)
        || left.phaseIndex - right.phaseIndex
    ));
    const selected: ImplementationTaskDraft[] = [];
    const seen = new Set<string>();
    for (const {task} of candidates) {
        const key = JSON.stringify([task.component, [...task.files].sort(), task.title]);
        if (!seen.has(key)) {
            seen.add(key);
            selected.push(task);
        }
    }
    return selected;
}

/**
 * 汇总各阶段的任务批次，生成写入计划所需的数据
 * @param planRef 正式计划引用
 * @param root 仓库最上层目录
 * @param operands 适用阶段名称，或本轮阶段名称与暂存输入路径对
 * @returns 任务列表和空任务说明
 */
function aggregateBatches(
    planRef: string, root: string, operands: readonly string[],
) {
    readStoredPlan(paraxStateRoot(), planRef);
    let tasks: ImplementationTaskDraft[];
    if (operands[1]?.endsWith(".json")) {
        const groups = [];
        for (let index = 0; index < operands.length; index += 2) {
            const phase = parsePhase(operands[index]);
            const path = operands[index + 1];
            if (!path) {
                throw new Error(`missing current phase input for ${phase}`);
            }
            const {tasks: drafts, placeholder} = readImplementationTaskDrafts(path);
            const rows = extractImplementationTasks(replaceImplementationTasks("", drafts, placeholder))!.tasks;
            if (rows.some((task) => task.checked || !task.surfacedBy.startsWith(`${phase} — `)
                || !task.surfacedBy.slice(`${phase} — `.length).trim())) {
                throw new Error(`invalid planning review source or checked task for ${phase}`);
            }
            groups.push({
                phase,
                tasks: rows.map(({id: _id, ...task}) => task),
            });
        }
        tasks = mergeTasks(groups);
    } else {
        const phases = operands.map(parsePhase);
        const planKey = basename(planRef);
        const history = withProjectRead(paraxStateRoot(), parsePlanRef(planRef).slug, (db, id) =>
            batches(db, id, "p.plan_key = ?", [planKey])) ?? [];
        tasks = selectTasks(history, planKey, currentBranch(root), recentCommits(root), phases);
    }
    return {tasks, placeholder: tasks.length ? null : "No tasks emitted from any review phase for this Plan."};
}

/**
 * 将严格聚合结果合并进完整暂存计划
 * @param rawPlanRef 正式计划引用
 * @param stagedPath 完整暂存计划路径
 * @param root 仓库最上层目录
 * @param operands 适用阶段或阶段与暂存输入路径对
 * @returns 聚合状态
 */
export function aggregatePhaseTasksIntoPlan(
    rawPlanRef: string,
    stagedPath: string,
    root: string,
    operands: readonly string[],
): "tasks" | "empty" {
    const planRef = requireProjectPlanRef(rawPlanRef);
    if (!isPlanRevisionFor(resolve(stagedPath), planRef)) {
        throw new Error("PHASE_TASKS: INVALID_PLAN_REVISION");
    }
    const input = aggregateBatches(planRef, root, operands);
    try {
        rewritePlan(validateStagedPlanPath(stagedPath), (plan) => replaceImplementationTasks(plan, input.tasks, input.placeholder));
    } catch (error) {
        throw new Error(`phase task aggregate could not update staged Plan: ${(error as Error).message.trim()}`);
    }
    return input.tasks.length ? "tasks" : "empty";
}

/**
 * 解析并校验阶段名称
 * @param value 命令行阶段值
 * @returns 支持的阶段名称
 */
function parsePhase(value: string | undefined): PlanReviewPhase {
    const phase = PLAN_REVIEW_PHASES.find(candidate => candidate === value);
    if (!phase) {
        throw new Error(`phase must be one of: ${PLAN_REVIEW_PHASES.join(", ")}`);
    }
    return phase;
}
