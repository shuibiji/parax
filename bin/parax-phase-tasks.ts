#!/usr/bin/env bun
/**
 * @fileoverview 原子发布并严格聚合规划阶段任务 JSONL
 */

import {randomUUID} from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    type ImplementationEffort,
    type ImplementationTaskDraft,
    PLAN_FILE_PATTERN,
    checkPlanArtifactShape,
    extractImplementationTasks,
    isImplementationEffort,
    replaceImplementationTasks,
} from "../lib/plan-artifact.ts";
import {collaborationPaths} from "../lib/project-settings.ts";
import {readImplementationTaskDrafts} from "./parax-plan.ts";
import {deriveSlug} from "./parax-slug.ts";

// 允许发布阶段任务产物的规划评审阶段
const PHASES = ["plan-review", "plan-design-review", "plan-case-review", "plan-eng-review"] as const;
// 阶段完成记录的固定字段顺序
const METADATA_FIELDS = [
    "kind", "phase", "plan", "commit", "branch", "task_count",
] as const;
// 单条任务记录的固定字段顺序
const TASK_FIELDS = [
    "kind", "priority", "component", "files", "effort_human", "effort_cc",
    "title", "source_finding", "verify",
] as const;
// 阶段任务产物的固定文件名
const ARTIFACT_BASENAME = /^tasks-(plan-review|plan-design-review|plan-case-review|plan-eng-review)-(\d{8})-(\d{6})\.jsonl$/;
// 计划修订工作副本的固定文件名
const STAGED_PLAN_BASENAME = /^plan-revision-[1-9]\d*-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/i;
// 阶段任务和计划输入的最大字节数
const MAX_PHASE_TASK_BYTES = 16 * 1024 * 1024;
// 原子写入中断后可能遗留的受管临时文件
const ATOMIC_TEMP_BASENAME = /^tasks-(?:plan-review|plan-design-review|plan-case-review|plan-eng-review)-\d{8}-\d{6}\.jsonl\.([1-9]\d*)\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i;
// 同一秒发生文件名冲突时的最大分配次数
const ALLOCATION_ATTEMPTS = 60;

// 规划评审阶段
export type PhaseTaskPhase = (typeof PHASES)[number];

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
 * 返回 ParaX 状态根目录
 * @returns 规范状态根目录
 */
function stateRoot(): string {
    return resolve(process.env["PARAX_STATE_ROOT"] ?? join(process.env.HOME ?? homedir(), ".parax"));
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
    if (stats.size > MAX_PHASE_TASK_BYTES) {
        throw new Error(`${label} exceeds ${MAX_PHASE_TASK_BYTES} bytes: ${path}`);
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
 * 清理当前项目目录中可确认已中断的原子临时文件
 * @param directory 当前项目产物目录
 */
function cleanupAtomicTemps(directory: string): void {
    for (const name of readdirSync(directory)) {
        const match = ATOMIC_TEMP_BASENAME.exec(name);
        if (!match) {
            continue;
        }
        const ownerPid = Number(match[1]);
        try {
            process.kill(ownerPid, 0);
            continue;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
                continue;
            }
        }
        rmSync(join(directory, name), {force: true});
    }
}

/**
 * 返回当前项目的规范产物目录
 * @param root 仓库最上层目录
 * @returns SLUG 项目目录
 */
function projectDirectory(root: string): string {
    return resolve(collaborationPaths(root, deriveSlug()).planDir);
}

/**
 * 校验计划路径属于当前项目
 * @param rawPath 待检查路径
 * @param root 仓库最上层目录
 * @returns 规范计划路径
 */
function validatePlanPath(rawPath: string, root: string): string {
    const planPath = resolve(rawPath);
    if (
        dirname(planPath) !== projectDirectory(root)
        || !PLAN_FILE_PATTERN.test(basename(planPath))
        || !existsSync(planPath)
    ) {
        throw new Error("PHASE_TASKS: INVALID_PLAN_PATH");
    }
    return planPath;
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
    const sourcePath = resolve(rawPath);
    if (sourcePath === planPath) {
        return sourcePath;
    }
    if (
        dirname(sourcePath) !== join(stateRoot(), "tmp")
        || !STAGED_PLAN_BASENAME.test(basename(sourcePath))
        || !existsSync(sourcePath)
    ) {
        throw new Error("PHASE_TASKS: INVALID_TASK_SOURCE_PATH");
    }
    return sourcePath;
}

/**
 * 返回当前完整提交编号
 * @param root 仓库最上层目录
 * @returns 完整提交编号或 unknown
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
 * 将时间转换为阶段任务文件名使用的 UTC 时间戳
 * @param value 时间值
 * @returns 日期和时间片段
 */
function compactUtc(value: Date): {date: string; time: string} {
    const digits = value.toISOString().replace(/[-:]/g, "");
    return {date: digits.slice(0, 8), time: digits.slice(9, 15)};
}

/**
 * 判断紧凑 UTC 时间是否表示真实时刻
 * @param date 八位日期
 * @param time 六位时间
 * @returns 时间是否合法
 */
function validCompactDateTime(date: string, time: string): boolean {
    const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
        + `T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`;
    const parsed = new Date(iso);
    return !Number.isNaN(parsed.getTime())
        && parsed.toISOString().slice(0, 19) === iso.slice(0, 19);
}

/**
 * 将未知值收窄为普通对象
 * @param value 待检查值
 * @param label 错误中的对象名称
 * @returns 普通对象
 */
function plainObject(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error(`${label} must be a JSON object`);
    }
    return value as Record<string, unknown>;
}

/**
 * 校验字段名称和物理顺序
 * @param record 待检查记录
 * @param expected 固定字段顺序
 * @param label 错误中的记录名称
 */
function requireCanonicalFields(
    record: Record<string, unknown>,
    expected: readonly string[],
    label: string,
): void {
    const actual = Object.keys(record);
    if (
        actual.length !== expected.length
        || actual.some((field, index) => field !== expected[index])
    ) {
        throw new Error(`${label} fields must appear exactly in this order: ${expected.join(", ")}`);
    }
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
 * 读取规范 JSONL 物理记录
 * @param path 产物路径
 * @returns 按物理顺序排列的记录
 */
function readRecords(path: string): Array<Record<string, unknown>> {
    const content = readText(path, "phase task artifact");
    if (
        content.length === 0
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error("artifact must use LF and exactly one final newline");
    }
    const lines = content.slice(0, -1).split("\n");
    if (lines.some((line) => line === "")) {
        throw new Error("artifact must not contain blank physical lines");
    }
    return lines.map((line, index) => {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            throw new Error(`line ${index + 1} must be valid JSON`);
        }
        const record = plainObject(value, `line ${index + 1}`);
        if (JSON.stringify(record) !== line) {
            throw new Error(`line ${index + 1} must use canonical compact JSON and field order`);
        }
        return record;
    });
}

/**
 * 校验阶段完成记录
 * @param record 第一条记录
 * @param phase 文件名声明的阶段
 * @returns 阶段完成记录
 */
function parseMetadata(
    record: Record<string, unknown>,
    phase: PhaseTaskPhase,
): PhaseCompleteRecord {
    requireCanonicalFields(record, METADATA_FIELDS, "phase-complete record");
    if (record.kind !== "phase-complete" || record.phase !== phase) {
        throw new Error("first record must complete the filename phase");
    }
    if (
        typeof record.plan !== "string"
        || !PLAN_FILE_PATTERN.test(record.plan)
        || basename(record.plan) !== record.plan
    ) {
        throw new Error("phase-complete plan must be a canonical Plan basename");
    }
    const commit = oneLine(record.commit, "phase-complete commit");
    if (!/^[a-f0-9]{40}$/.test(commit)) {
        throw new Error("phase-complete commit must be a full commit");
    }
    if (typeof record.branch !== "string" || /[\r\n]/.test(record.branch)) {
        throw new Error("phase-complete branch must be a single-line string");
    }
    if (!Number.isInteger(record.task_count) || (record.task_count as number) < 0) {
        throw new Error("phase-complete task_count must be a non-negative integer");
    }
    return record as unknown as PhaseCompleteRecord;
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
    requireCanonicalFields(record, TASK_FIELDS, `task record ${index}`);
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
 * 严格读取一个阶段任务产物
 * @param rawPath 产物路径
 * @param expectedDirectory 当前项目目录
 * @returns 完整阶段运行
 */
function readArtifact(rawPath: string, expectedDirectory: string): PhaseTaskArtifact {
    const path = resolve(rawPath);
    if (dirname(path) !== expectedDirectory) {
        throw new Error("phase task artifact must be in the current project directory");
    }
    const match = ARTIFACT_BASENAME.exec(basename(path));
    if (!match || !validCompactDateTime(match[2]!, match[3]!)) {
        throw new Error("phase task filename must contain a valid phase and UTC timestamp");
    }
    const phase = match[1] as PhaseTaskPhase;
    const rows = readRecords(path);
    const metadata = parseMetadata(rows[0] ?? {}, phase);
    if (rows.length !== metadata.task_count + 1) {
        throw new Error("task_count must equal the number of task records");
    }
    const tasks = rows.slice(1).map((record, index) => parseTask(record, index + 1));
    return {path, metadata, tasks};
}

/**
 * 严格读取当前项目全部阶段任务产物
 * @param directory 当前项目目录
 * @returns 按文件名排列的完整阶段运行
 */
function readArtifactFamily(directory: string): PhaseTaskArtifact[] {
    let stats;
    try {
        stats = lstatSync(directory);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return [];
        }
        throw new Error(`phase task directory is unreadable: ${directory}`);
    }
    if (!stats.isDirectory()) {
        throw new Error(`phase task directory must be a directory: ${directory}`);
    }
    cleanupAtomicTemps(directory);
    const files: string[] = [];
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
        if (!entry.name.startsWith("tasks-")) {
            continue;
        }
        if (ATOMIC_TEMP_BASENAME.test(entry.name)) {
            continue;
        }
        if (!entry.isFile() || !ARTIFACT_BASENAME.test(entry.name)) {
            throw new Error(`invalid phase task candidate: ${entry.name}`);
        }
        files.push(entry.name);
    }
    return files.sort().map((name) => readArtifact(join(directory, name), directory));
}

/**
 * 从当前阶段的受管来源读取任务
 * @param sourcePath 任务来源路径
 * @param phase 当前评审阶段
 * @returns 阶段任务记录值
 */
function tasksFromSource(
    sourcePath: string,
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
    const body = readText(sourcePath, "Plan");
    const problems = checkPlanArtifactShape(body);
    if (problems.length > 0) {
        throw new Error(problems.map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
    const node = extractImplementationTasks(body);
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
 * 为新阶段运行分配未占用文件名
 * @param directory 当前项目目录
 * @param phase 评审阶段
 * @param now 当前时间
 * @returns 发布路径
 */
function allocateArtifact(
    directory: string,
    phase: PhaseTaskPhase,
    now: Date,
): string {
    for (let attempt = 0; attempt < ALLOCATION_ATTEMPTS; attempt++) {
        const stamp = compactUtc(new Date(now.getTime() + attempt * 1000));
        const path = join(directory, `tasks-${phase}-${stamp.date}-${stamp.time}.jsonl`);
        if (!existsSync(path)) {
            return path;
        }
    }
    throw new Error("PHASE_TASKS: FILENAME_COLLISION");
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
    const directory = projectDirectory(root);
    return withFileLock(planPath, "parax phase tasks plan identity", () => (
        withFileLock(sourcePath, "parax phase tasks source read", () => {
            const tasks = tasksFromSource(sourcePath, phase);
            const plan = basename(planPath);
            const commit = currentCommit(root);
            const branch = currentBranch(root);
            return withFileLock(join(directory, ".phase-tasks"), "parax phase tasks publish", () => {
                const latest = readArtifactFamily(directory).filter((artifact) => (
                    artifact.metadata.phase === phase
                    && artifact.metadata.plan === plan
                )).at(-1);
                if (latest && artifactMatches(latest, phase, plan, commit, branch, tasks)) {
                    return latest.path;
                }
                const path = allocateArtifact(directory, phase, new Date());
                const metadata: PhaseCompleteRecord = {
                    kind: "phase-complete",
                    phase,
                    plan,
                    commit,
                    branch,
                    task_count: tasks.length,
                };
                const records: Array<PhaseCompleteRecord | PhaseTaskRecord> = [metadata];
                for (const task of tasks) {
                    records.push({
                        kind: "task",
                        priority: task.priority,
                        component: task.component,
                        files: task.files,
                        effort_human: task.effortHuman,
                        effort_cc: task.effortCc,
                        title: task.title,
                        source_finding: task.sourceFinding,
                        verify: task.verify,
                    });
                }
                const content = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
                writeFileAtomic(path, content, 0o600);
                readArtifact(path, directory);
                return path;
            });
        })
    ));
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
        const previous = latest.get(artifact.metadata.phase);
        if (!previous || previous.path < artifact.path) {
            latest.set(artifact.metadata.phase, artifact);
        }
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
    const directory = projectDirectory(root);
    let tasks: ImplementationTaskDraft[];
    if (operands[1]?.endsWith(".json")) {
        const groups = [];
        for (let index = 0; index < operands.length; index += 2) {
            const phase = parsePhase(operands[index]);
            const path = operands[index + 1];
            if (!path) {
                throw new Error(`missing current phase input for ${phase}`);
            }
            const {tasks, placeholder} = readImplementationTaskDrafts(path);
            const rows = extractImplementationTasks(replaceImplementationTasks("", tasks, placeholder))!.tasks;
            if (rows.some((task) => task.checked || !task.surfacedBy.startsWith(`${phase} — `)
                || !task.surfacedBy.slice(`${phase} — `.length).trim())) {
                throw new Error(`invalid planning review source or checked task for ${phase}`);
            }
            groups.push({phase, tasks: rows.map(({id, ...task}) => task)});
        }
        tasks = mergeTasks(groups);
    } else {
        const phases = operands.length === 0 ? PHASES : operands.map(parsePhase);
        tasks = withFileLock(join(directory, ".phase-tasks"), "parax phase tasks aggregate", () => (
            selectTasks(readArtifactFamily(directory), basename(planPath), currentBranch(root), recentCommits(root), phases)
        ));
    }
    const input = tasks.length > 0
        ? {tasks, placeholder: null}
        : {tasks: [], placeholder: "No tasks emitted from any review phase for this Plan."};
    const tempDirectory = join(stateRoot(), "tmp");
    mkdirSync(tempDirectory, {recursive: true});
    const inputPath = join(
        tempDirectory,
        `implementation-tasks-aggregate-${process.pid}-${randomUUID()}.json`,
    );
    const content = `${JSON.stringify(input, null, 2)}\n`;
    writeFileAtomic(inputPath, content, 0o600);
    if (readText(inputPath, "phase task aggregate input") !== content) {
        throw new Error("PHASE_TASKS: AGGREGATE_INPUT_VERIFICATION_FAILED");
    }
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
    const result = aggregateArtifacts(planPath, root, operands);
    const merged = Bun.spawnSync([
        process.execPath,
        join(import.meta.dir, "parax-plan.ts"),
        "replace-tasks",
        stagedPath,
        result.inputPath,
    ], {
        cwd: root,
        env: process.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (merged.exitCode !== 0) {
        const detail = merged.stderr.toString().trim() || "unknown Plan merge failure";
        throw new Error(`phase task aggregate could not update staged Plan: ${detail}; input=${result.inputPath}`);
    }
    rmSync(result.inputPath, {force: true});
    return result.status;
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
            const planPath = validatePlanPath(argv[2]!, root);
            const sourcePath = validateTaskSourcePath(argv[3]!, planPath);
            const path = publishArtifact(phase, planPath, sourcePath, root);
            process.stdout.write(`PHASE_TASKS_PUBLISHED=${path}\n`);
            return 0;
        }
        if (command === "aggregate-staged" && argv.length >= 3) {
            const planPath = validatePlanPath(argv[1]!, root);
            const status = aggregateIntoPlan(planPath, argv[2]!, root, argv.slice(3));
            process.stdout.write(`PHASE_TASKS_AGGREGATED=${status}\n`);
            return 0;
        }
        if (command === "read" && argv.length === 2) {
            const directory = projectDirectory(root);
            const artifact = withFileLock(
                join(directory, ".phase-tasks"),
                "parax phase tasks read",
                () => readArtifact(argv[1]!, directory),
            );
            process.stdout.write(`${JSON.stringify(artifact)}\n`);
            return 0;
        }
        process.stderr.write(
            "Usage: parax-phase-tasks <publish <phase> <plan.md> <task-source> | aggregate-staged <plan.md> <staged-plan.md> [phase ... | phase input.json ...] | read <tasks.jsonl>>\n",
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
