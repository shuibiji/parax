#!/usr/bin/env bun
/**
 * @fileoverview 按批次发布、读取和聚合规划阶段任务
 */

import {randomUUID} from "node:crypto";
import {
    lstatSync,
    mkdirSync,
    readFileSync,
    rmSync,
} from "node:fs";
import {basename, join, resolve} from "node:path";

import type {Database} from "bun:sqlite";
import {newId, parsePlanRef, utcNow, type PhaseTaskRow} from "../lib/db";
import {writeFileAtomic} from "../lib/file-transaction.ts";
import {
    type ImplementationEffort,
    type ImplementationTaskDraft,
    insertPlanningRows, planRow, readPlanning, readPlanRow, storedSnapshot, writePlanning,
    extractImplementationTasks,
    isImplementationEffort,
    parsePlanArtifact,
    replaceImplementationTasks,
} from "../lib/plan-artifact.ts";
import {paraxStateRoot} from "../lib/project-settings.ts";
import {isPlanRevisionFor, readImplementationTaskDrafts, validateExistingPlanPath, snapshotDurablePlan} from "./parax-plan.ts";
import {assertAbsoluteStateRoot, deriveSlug} from "./parax-slug.ts";

// 允许发布阶段任务产物的规划评审阶段
const PHASES = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;
// 规划评审阶段
type PhaseTaskPhase = (typeof PHASES)[number];

/**
 * 阶段完成记录
 */
interface PhaseCompleteRecord {
    kind: "phase-complete";
    phase: PhaseTaskPhase;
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
interface PhaseTaskArtifact {
    path: string;
    metadata: PhaseCompleteRecord;
    tasks: PhaseTaskRecord[];
}

/**
 * 聚合命令的结果
 */
interface AggregateResult {
    status: "tasks" | "empty";
    inputPath: string;
}

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @param cwd Git 工作目录
 * @returns 成功时的输出或空值
 */
function gitOutput(args: string[], cwd: string): string | null {
    const result = Bun.spawnSync(["git", ...args], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        return null;
    }
    return result.stdout.toString().trim();
}

/**
 * 返回当前仓库最上层目录
 * @returns 仓库最上层目录的规范路径
 */
function repositoryRoot(): string {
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
    let stats;
    try {
        stats = lstatSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    if (!stats.isFile()) {
        throw new Error(`${label} must be a regular file: ${path}`);
    }
    let bytes: Buffer;
    try {
        bytes = readFileSync(path);
    } catch {
        throw new Error(`${label} is unreadable: ${path}`);
    }
    let text: string;
    try {
        text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`${label} must be valid UTF-8: ${path}`);
    }
    if (text.includes("\0") || text.includes("\r")) {
        throw new Error(`${label} must use LF text without NUL: ${path}`);
    }
    return text;
}

/**
 * 校验受管计划任务来源路径
 * @param rawPath 待检查路径
 * @param planPath 绑定的正式计划路径
 * @returns 规范任务来源路径
 */
function validateTaskSourcePath(
    rawPath: string,
    planPath: string,
): string {
    const sourcePath = rawPath === planPath ? rawPath : resolve(rawPath);
    if (sourcePath === planPath) {
        return sourcePath;
    }
    if (!isPlanRevisionFor(sourcePath, planPath)) {
        throw new Error("PHASE_TASKS: INVALID_TASK_SOURCE_PATH");
    }
    return sourcePath;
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
 * @param record 待检查任务
 * @param index 一开始的任务序号
 * @returns 严格任务记录
 */
function parseTask(
    record: Record<string, unknown>,
    index: number,
): PhaseTaskRecord {
    if (record.kind !== "task") {
        throw new Error(`task record ${index} must have kind task`);
    }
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
    return record as unknown as PhaseTaskRecord;
}

/**
 * 按发布顺序还原阶段批次，空批占用序号零
 * @param db 当前连接
 * @param projectId 项目主键
 * @param filter 批次或方案查询条件
 * @param args 查询值
 */
function batches(db: Database, projectId: string, filter: string, args: string[]): PhaseTaskArtifact[] {
    const rows = db.query<PhaseTaskRow & {plan_key: string}, string[]>(`SELECT t.*, p.plan_key FROM parax_phase_tasks t
        JOIN parax_plans p ON p.id = t.plan_id AND p.project_id = t.project_id
        WHERE t.project_id = ? AND ${filter} ORDER BY t.rowid`)
        .all(projectId, ...args);
    const groups = new Map<string, PhaseTaskArtifact>();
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
            batch.tasks.push(parseTask({kind: "task", priority: row.priority, component: row.component, files: JSON.parse(row.files_json),
                effort_human: row.effort_human, effort_cc: row.effort_cc, title: row.title, source_finding: row.source_finding,
                verify: row.verify}, row.task_order));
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
    phase: PhaseTaskPhase,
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
    let node;
    try {
        node = (typeof source === "string" ? parsePlanArtifact(source) : source).implementationTasks;
    } catch (error) {
        throw new Error((error as Error).message.split("\n").map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
    if (node === null) {
        throw new Error("Plan has no Implementation Tasks node for phase publication");
    }
    const prefixes = PHASES.map((candidate) => `${candidate} — `);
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
 * 判断既有阶段产物是否等于本次发布内容
 * @param artifact 已严格解析的阶段产物
 * @param phase 当前阶段
 * @param plan 计划文件名
 * @param commit 当前提交
 * @param branch 当前分支
 * @param tasks 当前阶段任务
 * @returns 是否为同一发布身份和内容
 */
function artifactMatches(
    artifact: PhaseTaskArtifact,
    phase: PhaseTaskPhase,
    plan: string,
    commit: string,
    branch: string,
    tasks: ReturnType<typeof tasksFromSource>,
): boolean {
    if (
        artifact.metadata.phase !== phase
        || artifact.metadata.plan !== plan
        || artifact.metadata.commit !== commit
        || artifact.metadata.branch !== branch
        || artifact.tasks.length !== tasks.length
    ) {
        return false;
    }
    return artifact.tasks.every((record, index) => {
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
 * 生成一个完整阶段任务产物
 * @param phase 评审阶段
 * @param planPath 绑定的规范计划路径
 * @param sourcePath 当前阶段的受管任务来源路径
 * @param root 仓库最上层目录
 * @returns 已发布路径
 */
function publishArtifact(
    phase: PhaseTaskPhase,
    planPath: string,
    sourcePath: string,
    root: string,
): string {
    const plan = basename(planPath);
    const commit = currentCommit(root);
    const branch = currentBranch(root);
    const {slug} = parsePlanRef(planPath);
    readPlanRow(paraxStateRoot(), slug, plan);
    const stagedTasks = sourcePath === planPath ? null : tasksFromSource(readText(sourcePath, "Plan"), phase);
    return writePlanning(paraxStateRoot(), slug, (db, projectId, user) => {
        const current = planRow(db, projectId, plan);
        const tasks = stagedTasks ?? tasksFromSource(storedSnapshot(slug, current), phase);
        const [latest] = batches(db, projectId, `t.run_id = (
            SELECT run_id FROM parax_phase_tasks WHERE project_id = ? AND plan_id = ? AND phase = ?
            ORDER BY rowid DESC LIMIT 1)`, [projectId, current.id, phase]);
        if (latest && artifactMatches(latest, phase, plan, commit, branch, tasks)) {
            return latest.path;
        }
        const path = newId();
        const now = utcNow();
        const values = (tasks.length ? tasks : [null]).map((task, i) => [
            newId(), user, now, user, now, projectId, path, task ? "task" : "empty-run", task ? i + 1 : 0,
            phase, current.id, branch, commit, task?.priority ?? null, task?.component ?? "", JSON.stringify(task?.files ?? []),
            task?.effortHuman ?? "", task?.effortCc ?? "", task?.title ?? "", task?.sourceFinding ?? "", task?.verify ?? "",
        ]);
        insertPlanningRows(db, `INSERT INTO parax_phase_tasks
            (id, created_by, created_at, updated_by, updated_at, project_id, run_id, record_kind, task_order,
             phase, plan_id, branch, commit_sha, priority, component, files_json, effort_human, effort_cc, title, source_finding, verify)`,
        "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", values);
        return path;
    });
}

/**
 * 选择每个阶段最新且仍然适用的任务
 * @param artifacts 全部严格阶段产物
 * @param plan 选定计划文件名
 * @param branch 当前分支
 * @param commits 最近提交集合
 * @param phases 本次适用阶段
 * @returns 去重排序后的计划任务输入
 */
function selectTasks(
    artifacts: readonly PhaseTaskArtifact[],
    plan: string,
    branch: string,
    commits: ReadonlySet<string>,
    phases: readonly PhaseTaskPhase[],
): ImplementationTaskDraft[] {
    const applicable = artifacts.filter((artifact) => (
        artifact.metadata.plan === plan
        && artifact.metadata.branch === branch
        && commits.has(artifact.metadata.commit)
        && phases.includes(artifact.metadata.phase)
    ));
    const latest = new Map<PhaseTaskPhase, PhaseTaskArtifact>();
    for (const artifact of applicable) {
        latest.set(artifact.metadata.phase, artifact);
    }
    return mergeTasks([...latest.values()].map((artifact) => ({
        phase: artifact.metadata.phase,
        tasks: artifact.tasks.map((task) => ({
            checked: false,
            priority: task.priority,
            component: task.component,
            title: task.title,
            surfacedBy: `${artifact.metadata.phase} — ${task.source_finding}`,
            effortHuman: task.effort_human,
            effortCc: task.effort_cc,
            files: task.files,
            verify: task.verify,
        })),
    })));
}

/**
 * 按优先级和评审顺序合并各阶段的任务
 * @param groups 本次采用的阶段及其任务
 */
function mergeTasks(groups: Array<{phase: PhaseTaskPhase; tasks: ImplementationTaskDraft[]}>): ImplementationTaskDraft[] {
    const priorityOrder = {P1: 0, P2: 1, P3: 2} as const;
    const phaseOrder = {"plan-review": 0, "plan-design-review": 1, "plan-case-review": 2, "plan-eng-review": 3} as const;
    const candidates = groups.flatMap(({phase, tasks}) => (
        tasks.map((task, index) => ({
            task,
            phase,
            phaseIndex: index,
        }))
    )).sort((left, right) => (
        priorityOrder[left.task.priority] - priorityOrder[right.task.priority]
        || phaseOrder[left.phase] - phaseOrder[right.phase]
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
 * 严格聚合阶段产物并生成计划写入输入
 * @param planPath 规范计划路径
 * @param root 仓库最上层目录
 * @param operands 适用阶段名称，或本轮阶段名称与暂存输入路径对
 * @returns 聚合状态和临时输入路径
 */
function aggregateArtifacts(
    planPath: string, root: string, operands: readonly string[],
): AggregateResult {
    snapshotDurablePlan(planPath);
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
                tasks: rows.map(({checked, priority, component, title, surfacedBy, effortHuman, effortCc, files, verify}) => ({
                    checked, priority, component, title, surfacedBy, effortHuman, effortCc, files, verify,
                })),
            });
        }
        tasks = mergeTasks(groups);
    } else {
        const phases = operands.length === 0 ? PHASES : operands.map(parsePhase);
        const history = readPlanning(paraxStateRoot(), parsePlanRef(planPath).slug, (db, id) =>
            batches(db, id, "p.plan_key = ?", [basename(planPath)])) ?? [];
        tasks = selectTasks(history, basename(planPath), currentBranch(root), recentCommits(root), phases);
    }
    const input = tasks.length > 0
        ? {tasks, placeholder: null}
        : {tasks: [], placeholder: "No tasks emitted from any review phase for this Plan."};
    const tempDirectory = join(paraxStateRoot(), "tmp");
    mkdirSync(tempDirectory, {recursive: true});
    const inputPath = join(
        tempDirectory,
        `implementation-tasks-aggregate-${process.pid}-${randomUUID()}.json`,
    );
    const content = `${JSON.stringify(input, null, 2)}\n`;
    writeFileAtomic(inputPath, content, 0o600);
    return {status: tasks.length > 0 ? "tasks" : "empty", inputPath};
}

/**
 * 将严格聚合结果合并进完整暂存计划
 * @param planPath 规范计划路径
 * @param stagedPath 完整暂存计划路径
 * @param root 仓库最上层目录
 * @param operands 适用阶段或阶段与暂存输入路径对
 * @returns 聚合状态
 */
function aggregateIntoPlan(
    planPath: string,
    stagedPath: string,
    root: string,
    operands: readonly string[],
): AggregateResult["status"] {
    if (!isPlanRevisionFor(resolve(stagedPath), planPath)) {
        throw new Error("PHASE_TASKS: INVALID_PLAN_REVISION");
    }
    const result = aggregateArtifacts(planPath, root, operands);
    try {
        const merged = Bun.spawnSync([
            process.execPath,
            join(import.meta.dir, "parax-plan.ts"),
            "replace-tasks",
            resolve(stagedPath),
            result.inputPath,
        ], {
            cwd: root,
            env: process.env,
            stdout: "pipe",
            stderr: "pipe",
        });
        if (merged.exitCode !== 0) {
            const detail = merged.stderr.toString().trim() || "unknown Plan merge failure";
            throw new Error(`phase task aggregate could not update staged Plan: ${detail}`);
        }
        return result.status;
    } finally {
        rmSync(result.inputPath, {force: true});
    }
}

/**
 * 解析并校验阶段名称
 * @param value 命令行阶段值
 * @returns 支持的阶段名称
 */
function parsePhase(value: string | undefined): PhaseTaskPhase {
    if (!value || !(PHASES as readonly string[]).includes(value)) {
        throw new Error(`phase must be one of: ${PHASES.join(", ")}`);
    }
    return value as PhaseTaskPhase;
}

/**
 * 执行阶段任务命令
 * @param argv 命令参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    try {
        const root = repositoryRoot();
        const command = argv[0] ?? "";
        if (command === "publish" && argv.length === 4) {
            const phase = parsePhase(argv[1]);
            const planPath = validateExistingPlanPath(argv[2]!);
            const sourcePath = validateTaskSourcePath(argv[3]!, planPath);
            const path = publishArtifact(phase, planPath, sourcePath, root);
            process.stdout.write(`PHASE_TASKS_PUBLISHED=${path}\n`);
            return 0;
        }
        if (command === "aggregate-staged" && argv.length >= 3) {
            const planPath = validateExistingPlanPath(argv[1]!);
            const status = aggregateIntoPlan(planPath, argv[2]!, root, argv.slice(3));
            process.stdout.write(`PHASE_TASKS_AGGREGATED=${status}\n`);
            return 0;
        }
        if (command === "read" && argv.length === 2) {
            assertAbsoluteStateRoot();
            const artifact = readPlanning(paraxStateRoot(), deriveSlug(root, false), (db, id) =>
                batches(db, id, "t.run_id = ?", [argv[1]!])[0]);
            if (!artifact) {
                process.stderr.write("phase-tasks: Unknown phase task run\n");
                return 1;
            }
            process.stdout.write(`${JSON.stringify(artifact)}\n`);
            return 0;
        }
        process.stderr.write(
            "Usage: parax-phase-tasks <publish <phase> <plan-ref> <task-source>"
            + " | aggregate-staged <plan-ref> <staged-plan.md> [phase ... | phase input.json ...] | read <run-id>>\n",
        );
        return 1;
    } catch (error) {
        process.stderr.write(`phase-tasks: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = dispatch(process.argv.slice(2));
}
