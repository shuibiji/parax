/**
 * @fileoverview 按获批波次派发受管任务，在开发分支串行合入并复验
 */
import type {Database} from "bun:sqlite";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {parseArgs} from "node:util";
import {readImplementationTaskDrafts} from "../../bin/parax-plan";
import {deriveSlug} from "../../bin/parax-slug";
import {resolveReviewRoute} from "../agent-config";
import type {AgentName} from "../agents";
import {findProject, projectStateDir, utcNow, withParaxDb, withParaxDbReadOnly, withTransaction, type JobRow, type JobRunRow, type PhaseTaskRow} from "../db";
import {parsePlanArtifact, planRow, storedSnapshot} from "../plan-artifact";
import {paraxStateRoot, readUserConfig} from "../project-settings";
import {buildGuidedDispatchPreview, confirmAndPersistDispatch} from "./dispatch-confirm";
import {checkIntegrationGate} from "./integration-gate";
import type {WaveTaskInput} from "./parallel-types";
import {isProcessAlive, terminateProcessTree} from "./process-tree";
import {reconcileJob} from "./reconcile";
import {runSupervised, SUPERVISED_JOB_ID_ENV} from "./runner";
import {claimSlot, releaseSlotForNextStage} from "./slot-pool";
import {countActiveJobRuns, findJob, finishJobRun, listProjectJobs, markJobRunRunning, readBatchSnapshot, transitionJobStatus} from "./store";
import {cleanupWorktree, createWorktree, git, inspectWorktree} from "./worktree-mgr";

const stateRoot = paraxStateRoot();
const slug = deriveSlug();
const directory = projectStateDir(stateRoot, slug);

type Lane = Omit<WaveTaskInput, "skillName" | "assignment" | "allowedPaths"> & {unit?: string[]; evidencePath?: string};
interface Dispatch {
    planKey: string;
    draftPath: string;
    phases: {phase: PhaseTaskRow["phase"]; input: string; runId: string}[];
    tasks: Lane[];
    build?: string[];
    regression: string[];
}
interface State extends Pick<Dispatch, "planKey" | "build" | "regression">, Pick<Lane, "taskKey" | "unit" | "evidencePath"> {
    wave: number;
    baseSha: string;
    branch: string;
    repoRoot: string;
    planVersion: string;
    batches: Record<string, string>;
    started?: boolean;
    supervisorPid?: number;
    stdoutPath?: string;
    stderrPath?: string;
    pid?: number | null;
    pgid?: number | null;
    escapedDescendants?: number[];
    stepSessionId?: string;
    reviewPath?: string;
    reviewLog?: string;
    ready?: boolean;
    commit?: string;
    reason?: string;
    violations?: ReturnType<typeof checkIntegrationGate>["violations"];
}

/**
 * 同一批状态变更共用一个写事务
 * @param fn 本次写入
 */
function write<T>(fn: (db: Database) => T) {
    return withParaxDb(stateRoot, db => withTransaction(db, fn));
}

/**
 * 读取任务的排班和最近停点
 * @param job 已确认的任务
 */
function summary(job: JobRow): State {
    return JSON.parse(job.result_summary_json ?? "{}");
}

/**
 * 在原状态下登记本波基线、监督进程或自建树
 * @param db 当前写连接
 * @param job 任务快照
 * @param fields 本次补充的回执字段
 * @param tree 本次创建的工作树
 */
function record(db: Database, job: Pick<JobRow, "id" | "status">, fields: Partial<State>, tree?: {branchName: string; worktreePath: string}) {
    const {changes} = db.run(`UPDATE parax_jobs SET result_summary_json=json_patch(result_summary_json, ?), updated_at=?,
        worktree_branch=coalesce(?,worktree_branch), worktree_path=coalesce(?,worktree_path) WHERE id=? AND status=?`,
    [JSON.stringify(fields), utcNow(), tree?.branchName ?? null, tree?.worktreePath ?? null, job.id, job.status]);
    if (changes !== 1) {
        throw new Error("Job state changed");
    }
}

/**
 * 只取本项目、本方案和目标分支下各阶段最后发布的批次
 * @param db 当前连接
 * @param projectId 项目标识
 * @param planId 正式方案标识
 * @param branch 开发分支
 * @param phase 评审阶段
 */
function published(db: Database, projectId: string, planId: string, branch: string, phase: string) {
    return db.query<PhaseTaskRow, string[]>(`SELECT * FROM parax_phase_tasks WHERE project_id=?1 AND plan_id=?2 AND branch=?3
        AND phase=?4 AND run_id=(SELECT run_id FROM parax_phase_tasks WHERE project_id=?1 AND plan_id=?2 AND branch=?3
        AND phase=?4 ORDER BY rowid DESC LIMIT 1) ORDER BY task_order`).all(projectId, planId, branch, phase);
}

/**
 * 按发布顺序核对保留输入和本次读回的任务，空批按标记判断
 * @param rows 当前阶段的正式记录
 * @param input 本轮输入路径
 */
function matchesInput(rows: PhaseTaskRow[], input: string) {
    const {tasks} = readImplementationTaskDrafts(input);
    if (!tasks.length) {
        return rows[0]?.record_kind === "empty-run";
    }
    return rows.length === tasks.length && tasks.every((t, i) => {
        const r = rows[i]!;
        return !t.checked && r.title === t.title && r.component === t.component && r.priority === t.priority
            && r.files_json === JSON.stringify(t.files) && r.verify === t.verify && r.effort_cc === t.effortCc
            && r.effort_human === t.effortHuman && t.surfacedBy === `${r.phase} \u2014 ${r.source_finding}`;
    });
}

/**
 * 从本轮工作稿取任务和授权路径，批准后在建批事务内读回正式成果
 * @param file 本轮分工文件
 * @param approved 是否明确批准本次分工
 */
function dispatch(file: string, approved: boolean) {
    const input: Dispatch = JSON.parse(readFileSync(file, "utf8"));
    const {planKey, phases, tasks, build, regression} = input;
    if (!tasks.length) {
        return null;
    }
    const draft = readFileSync(input.draftPath, "utf8");
    const plan = parsePlanArtifact(draft);
    const repoRoot = git(process.cwd(), "rev-parse", "--show-toplevel").trimEnd();
    const branch = git(repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd();
    const baseSha = git(repoRoot, "rev-parse", "HEAD").trim();
    const open = new Map(plan.implementationTasks?.tasks.filter(t => !t.checked).map(t => [t.id, t]));
    const priorityKeys = tasks.filter(t => open.get(t.taskKey)?.priority !== "P3").map(t => t.taskKey);
    const specs: WaveTaskInput[] = tasks.map(lane => {
        const task = open.get(lane.taskKey);
        if (!task) {
            throw new Error(`Missing draft task: ${lane.taskKey}`);
        }
        const writes = lane.executionMode === "worker_worktree";
        if (writes && (branch === "main" || !lane.unit?.length || !regression?.length)) {
            throw new Error("A development branch, unit command and combined regression are required");
        }
        const dependsOn = task.priority === "P3" ? [...new Set([...lane.dependsOn, ...priorityKeys])] : lane.dependsOn;
        return {...lane, dependsOn, skillName: "implement", assignment: task.title, allowedPaths: writes ? task.files : []};
    });
    const preview = buildGuidedDispatchPreview(specs, phases.map(p => p.input), baseSha);
    // 排班比较路径段，集成门还需要获批目录末尾的斜杠
    for (const task of preview.tasks) {
        const original = specs.find(t => t.taskKey === task.taskKey)!;
        task.allowedPaths = task.allowedPaths.map((path, i) => path !== "." && original.allowedPaths[i]!.endsWith("/") ? `${path}/` : path);
    }
    if (!approved) {
        return {...preview, branch, planKey, build, regression};
    }
    return write(db => {
        const projectId = findProject(db, slug)?.id;
        if (!projectId) {
            return null;
        }
        const row = planRow(db, projectId, planKey);
        const batches = Object.fromEntries(phases.map(p => [p.phase, p.runId]));
        const required = ["plan-review", "plan-case-review", "plan-eng-review"];
        if (plan.proposedDesign || plan.approvedDesignDirection || plan.approvedMockups.length) {
            required.push("plan-design-review");
        }
        const batch = confirmAndPersistDispatch(db, {projectId, preview, approved, readBackApproved: connection =>
            row.branch === branch && storedSnapshot(slug, row).body === draft && required.every(phase => batches[phase])
            && phases.every(({phase, runId, input}) => {
                const rows = published(connection, projectId, row.id, branch, phase);
                return rows[0]?.run_id === runId && rows[0].commit_sha === baseSha && matchesInput(rows, input);
            })});
        if (!batch) {
            return null;
        }
        for (const job of batch.jobs) {
            const lane = tasks.find(t => t.taskKey === job.taskKey)!;
            record(db, {id: job.jobId, status: job.status}, {repoRoot, branch, planKey, planVersion: row.updated_at, batches,
                supervisorPid: job.jobNo === 1 ? process.pid : undefined, started: preview.tasks[job.jobNo - 1]!.wave === 1,
                build, regression, unit: lane.unit, evidencePath: lane.executionMode === "current" ? lane.evidencePath : undefined});
        }
        return batch.batchId;
    });
}

/**
 * 定位已登记的自建树
 * @param job 隔离写任务
 */
function treeOf(job: JobRow) {
    return {repoRoot: summary(job).repoRoot, worktreePath: job.worktree_path!, branchName: job.worktree_branch!};
}

/**
 * 按原生权限限制只读任务和跨家复核
 * @param agent 本次调用的工具
 */
function readonlyCommand(agent: AgentName) {
    if (agent === "codex") {
        return [agent, "-c", 'sandbox_mode="read-only"'];
    }
    if (agent === "claude") {
        return [agent, "--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep", "--allowedTools", "Read,Glob,Grep",
            "--strict-mcp-config", "--disable-slash-commands"];
    }
    return [agent, "--mode", "plan", "--sandbox", "--disable-slash-commands", "--settings",
        JSON.stringify({permissions: {deny: ["write_file(*)", "command(*)"]}})];
}

/**
 * 保存失败现场，停派时沿用已登记的阻塞状态
 * @param job 原任务
 * @param error 失败原因
 * @param state 带现场证据的回执
 */
function block(job: JobRow, error: unknown, state = summary(job)) {
    state.reason = (error as Error).message;
    write(db => {
        const current = findJob(stateRoot, job.id)!;
        if (current.status === "blocked") {
            record(db, current, state);
        } else {
            transitionJobStatus(db, job.id, current.status, "blocked", JSON.stringify(state));
        }
    });
}

/**
 * 工具退出释槽后核对隔离树，保留全部越界路径
 * @param job 写任务
 * @param state 本次停点
 */
function gate(job: JobRow, state: State) {
    const worktreePath = inspectWorktree(treeOf(job));
    if (!worktreePath) {
        throw new Error("Worktree or branch changed");
    }
    const result = checkIntegrationGate({worktreePath, baseSha: state.baseSha, allowedPaths: JSON.parse(job.allowed_paths_json!)});
    state.violations = result.violations;
    if (!result.ok) {
        throw new Error("Integration gate rejected changes");
    }
    if (state.ready) {
        const commit = git(worktreePath, "rev-parse", "HEAD").trim();
        if (state.commit && commit !== state.commit) {
            throw new Error("Pending worktree changed");
        }
        if (git(worktreePath, "status", "--porcelain", "-z") || commit === state.baseSha) {
            throw new Error("Expected committed work with a clean worktree");
        }
        state.commit = commit;
    }
}

/**
 * 保留槽池已补记的中断终态，只结清仍在占槽的调用
 * @param run 本次受管调用
 * @param end 退出回执
 */
function finishActive(run: JobRunRow, end: Parameters<typeof finishJobRun>[2]) {
    return write(db => {
        const active = db.query("SELECT 1 FROM parax_job_runs WHERE id=? AND finished_at IS NULL").get(run.id);
        return !!active && finishJobRun(db, run, end);
    });
}

/**
 * 认领一个阶段，主步和外声交接时先结清本次调用
 * @param job 当前排队任务
 */
async function execute(job: JobRow) {
    const state = summary(job);
    const {taskKey, baseSha, repoRoot, reviewPath, reviewLog} = state;
    const mode = job.execution_mode;
    const external = reviewPath && !reviewLog ? resolveReviewRoute(stateRoot, job.agent_code) : null;
    if (external && (!state.stepSessionId || !existsSync(reviewPath!) || readUserConfig()?.external_reviews === "disabled")) {
        block(job, new Error("External review unavailable"));
        return true;
    }
    const agent = external?.target ?? job.agent_code;
    const claim = claimSlot(stateRoot, {jobId: job.id, executionMode: mode, spawnsManagedCli: mode !== "current",
        kind: external ? "review" : "step", agent});
    if (claim.status !== "claimed" && claim.status !== "bypass_current") {
        return false;
    }
    let active = claim.status === "claimed" ? claim.run : null;
    let receipt: Omit<Parameters<typeof finishJobRun>[2], "status"> = {exit_code: null};
    try {
        if (claim.status === "bypass_current") {
            if (!state.evidencePath || !readFileSync(state.evidencePath, "utf8").trim()) {
                throw new Error("Missing current session evidence");
            }
            write(db => {
                transitionJobStatus(db, job.id, "queued", "running");
                transitionJobStatus(db, job.id, "running", "completed");
            });
            return true;
        }
        const run = claim.run;
        const stage = external ? "reviewing" : "running";
        if (mode === "worker_worktree" && !job.worktree_path) {
            const tree = {repoRoot, branchName: `parax/${job.id}`, worktreePath: join(directory, "worktrees", job.id), baseSha};
            write(db => {
                record(db, {id: job.id, status: stage}, {}, tree);
                createWorktree(tree);
            });
            job = findJob(stateRoot, job.id)!;
        }
        const readonly = mode === "worker_readonly" || !!external;
        const receiptPath = readonly ? undefined : join(directory, "logs", `${run.id}.json`);
        const context = {taskKey, baseSha, planKey: state.planKey, assignment: job.assignment, allowedPaths: JSON.parse(job.allowed_paths_json!),
            reviewPath, reviewLog, receiptPath};
        const instruction = readonly ? "Read only. Return findings and evidence. Do not modify files."
            : "Work only in this checkout within allowedPaths. Commit named changes here. Never merge, push or release. For external review write {reviewPath:absolutePath} to receiptPath and exit. Consume reviewLog on continuation.";
        const stop = new AbortController();
        const call = await runSupervised({stateRoot, slug, repoRoot: job.worktree_path ?? repoRoot, jobId: job.id, agent,
            command: readonly ? readonlyCommand(agent) : undefined, prompt: `${JSON.stringify(context)}\n${instruction}`,
            modelOverride: external ? external.model : job.model_override, effortOverride: external ? external.effort : job.effort_override,
            resumeSessionId: external ? undefined : state.stepSessionId, signal: stop.signal,
            onStart: owner => {
                Object.assign(state, owner);
                withParaxDb(stateRoot, db => markJobRunRunning(db, run, undefined, JSON.stringify(state)));
                if (findJob(stateRoot, job.id)!.status === "blocked") {
                    stop.abort();
                }
            }});
        receipt = {exit_code: call.exitCode, reported_model: call.reportedModel,
            reported_effort: call.reportedEffort, cli_session_id: call.cliSessionId};
        const {stdoutPath, stderrPath, escapedDescendants} = call;
        Object.assign(state, {stdoutPath, stderrPath, escapedDescendants});
        if (external) {
            if (call.status === "ok") {
                state.reviewLog = stdoutPath;
            }
        } else if (call.status === "ok") {
            state.stepSessionId = call.cliSessionId ?? state.stepSessionId;
            if (receiptPath) {
                state.reviewPath = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, "utf8")).reviewPath : undefined;
                state.ready = !state.reviewPath;
                delete state.reviewLog;
                if (state.reviewPath && !state.stepSessionId) {
                    throw new Error("Missing main session for external review");
                }
            }
        }
        if (mode === "worker_readonly") {
            state.evidencePath = stdoutPath;
        }
        receipt.result_summary_json = JSON.stringify(state);
        const stopped = findJob(stateRoot, job.id)!.status === "blocked";
        const next = !stopped && call.status === "ok" && !escapedDescendants.length && (external || state.reviewPath);
        const status = stopped ? "interrupted" : call.status as Exclude<JobRunRow["status"], "starting" | "running">;
        const owned = next ? releaseSlotForNextStage(stateRoot, run, receipt) : finishActive(run, {...receipt, status});
        active = null;
        if (job.worktree_path) {
            gate(job, state);
        }
        if (!owned) {
            if (!stopped) {
                throw new Error("Run already interrupted");
            }
            return true;
        }
        if (call.status !== "ok" || escapedDescendants.length) {
            throw new Error(escapedDescendants.length ? "Supervised descendants still active" : call.status);
        }
        if (!next) {
            withParaxDb(stateRoot, db => transitionJobStatus(db, job.id, stage, readonly ? "completed" : "merge_pending", JSON.stringify(state)));
        }
    } catch (error) {
        if (active) {
            finishActive(active, {...receipt, status: "failed"});
            if (job.worktree_path) {
                try {
                    gate(job, state);
                } catch (violation) {
                    error = violation;
                }
            }
        }
        block(job, error, state);
    }
    return true;
}

/**
 * 只在原开发分支合入，已由人工解冲突提交的成果直接复验
 * @param job 轮到合入的任务
 */
async function integrate(job: JobRow) {
    const state = summary(job);
    const {repoRoot, branch, build, unit, regression} = state;
    const tree = treeOf(job);
    if (git(repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd() !== branch || git(repoRoot, "status", "--porcelain", "-z")) {
        throw new Error("Development checkout changed or has unresolved changes");
    }
    const tip = state.commit!;
    git(repoRoot, "merge", "--no-ff", "--no-edit", tip);
    for (const command of build ? [build, unit!, regression] : [unit!, regression]) {
        if (findJob(stateRoot, job.id)!.status !== "merge_pending") {
            return;
        }
        const check = Bun.spawn(command, {cwd: repoRoot, stdout: 2, stderr: "inherit"});
        const code = await check.exited;
        if (code !== 0) {
            throw new Error(`${command.join(" ")} exited ${code}`);
        }
    }
    if (git(repoRoot, "merge-base", tip, "HEAD").trim() !== tip || git(repoRoot, "status", "--porcelain", "-z")
        || git(tree.worktreePath, "rev-parse", "HEAD").trim() !== tip || git(tree.worktreePath, "status", "--porcelain", "-z")) {
        throw new Error("Verification left unintegrated changes");
    }
    write(db => {
        transitionJobStatus(db, job.id, "merge_pending", "completed");
        cleanupWorktree(tree, {merged: true, verified: true});
    });
}

/**
 * 恢复前先查进程和实盘成果，已交付的写路只回合入队列
 * @param job 当前波次未完任务
 */
async function restore(job: JobRow) {
    const state = summary(job);
    try {
        if (job.worktree_path) {
            gate(job, state);
            if (job.status === "merge_pending") {
                return;
            }
            if (state.ready) {
                const result = await reconcileJob({stateRoot, batchId: job.batch_id, jobId: job.id, isAlive: isProcessAlive,
                    checkpoint: {kind: "commit", commit: state.baseSha}});
                if (result.action !== "backfill_only") {
                    throw new Error(result.action === "blocked" ? result.reason : result.action);
                }
            }
        }
        if (job.status === "queued") {
            return;
        }
        delete state.reason;
        write(db => {
            if (job.status !== "blocked") {
                transitionJobStatus(db, job.id, job.status, "blocked");
            }
            transitionJobStatus(db, job.id, "blocked", "queued", JSON.stringify(state));
            if (state.ready) {
                transitionJobStatus(db, job.id, "queued", "running");
                transitionJobStatus(db, job.id, "running", "merge_pending");
            }
        });
    } catch (error) {
        block(job, error, state);
    }
}

/**
 * 同波并行领取空槽，整波交证后按批内序号逐项合入
 * @param batchId 已批准的批次
 */
async function drive(batchId: string) {
    while (true) {
        const jobs = readBatchSnapshot(stateRoot, batchId)!.jobs.filter(job => job.status !== "completed");
        if (!jobs.length) {
            return "completed";
        }
        const first = jobs[0]!;
        const state = summary(first);
        const wave = jobs.filter(job => summary(job).wave === state.wave);
        if (wave.some(job => job.status === "blocked")) {
            return "blocked";
        }
        if (!state.started) {
            const baseSha = git(state.repoRoot, "rev-parse", "HEAD").trim();
            write(db => {
                for (const job of wave) {
                    record(db, job, {baseSha, started: true});
                }
            });
            continue;
        }
        const queued = wave.filter(job => job.status === "queued");
        if (queued.length) {
            const progress = await Promise.all(queued.map(execute));
            if (!progress.some(Boolean)) {
                return "queued";
            }
            continue;
        }
        try {
            await integrate(first);
        } catch (error) {
            block(first, error);
            return "blocked";
        }
    }
}

/**
 * 监督器已退出时只结清确认死亡的进程，归属未明的占位继续等待
 * @param db 当前写连接
 * @param jobs 批内任务
 * @param runs 历次调用
 */
function workersExited(db: Database, jobs: JobRow[], runs: JobRunRow[]) {
    const owner = summary(jobs[0]!).supervisorPid;
    if (owner && isProcessAlive(owner)) {
        return false;
    }
    for (const run of runs.filter(r => !r.finished_at)) {
        const {pid, pgid} = summary(jobs.find(job => job.id === run.job_id)!);
        if (run.status === "starting" || !pid || isProcessAlive(pid, pgid)) {
            return false;
        }
        finishJobRun(db, run, {status: "interrupted", exit_code: null});
    }
    return !jobs.some(job => summary(job).escapedDescendants?.some(pid => isProcessAlive(pid)));
}

/**
 * 先冻结未完任务，回收所有在跑的受管进程，明确取消才清树
 * @param batchId 要停派的批次
 * @param cancel 是否明确取消
 */
async function stopBatch(batchId: string, cancel: boolean) {
    const batch = write(db => {
        const snapshot = readBatchSnapshot(stateRoot, batchId)!;
        for (const job of snapshot.jobs) {
            if (!["completed", "blocked", "failed", "cancelled"].includes(job.status)) {
                transitionJobStatus(db, job.id, job.status, "blocked", JSON.stringify({...summary(job), reason: "Stopped"}));
            }
        }
        return snapshot;
    });
    if (batch.jobs.every(job => ["completed", "failed", "cancelled"].includes(job.status))) {
        return batch.jobs.some(job => job.status === "cancelled") ? "cancelled"
            : batch.jobs.some(job => job.status === "failed") ? "failed" : "completed";
    }
    let stillRunning = false;
    for (const run of batch.runs.filter(r => r.status === "running")) {
        const job = batch.jobs.find(item => item.id === run.job_id)!;
        const {pid, pgid} = summary(job);
        if (pid) {
            const result = await terminateProcessTree(pid, pgid, 5000, `${SUPERVISED_JOB_ID_ENV}=${run.job_id}`);
            if (result.escapedDescendants.length) {
                write(db => record(db, {id: job.id, status: "blocked"}, result));
            }
            stillRunning ||= isProcessAlive(pid, pgid);
        }
    }
    const owner = summary(batch.jobs[0]!).supervisorPid;
    const deadline = Date.now() + 2100;
    while (owner && isProcessAlive(owner) && Date.now() < deadline) {
        await Bun.sleep(25);
    }
    return write(db => {
        const {jobs, runs} = readBatchSnapshot(stateRoot, batchId)!;
        if (stillRunning || !workersExited(db, jobs, runs) || !cancel) {
            return "blocked";
        }
        const pending = jobs.filter(job => job.status === "blocked");
        if (pending.some(job => job.worktree_path && !inspectWorktree(treeOf(job)))) {
            return "blocked";
        }
        for (const job of pending) {
            transitionJobStatus(db, job.id, "blocked", "cancelled");
            if (job.worktree_path) {
                cleanupWorktree(treeOf(job), {cancelled: true, workersExited: true});
            }
        }
        return "cancelled";
    });
}

/**
 * 在写锁内认领唯一集成端，原监督器或子进程仍活时只观察
 * @param batchId 已定位的批次
 */
async function resumeBatch(batchId: string) {
    const action = write(db => {
        const {jobs, runs} = readBatchSnapshot(stateRoot, batchId)!;
        const first = jobs[0]!;
        const state = summary(first);
        if (jobs.some(job => job.status === "cancelled")) {
            return "cancelled";
        }
        if (jobs.every(job => job.status === "completed")) {
            return "completed";
        }
        if (!workersExited(db, jobs, runs)) {
            return "observe_live";
        }
        const plan = planRow(db, first.project_id, state.planKey);
        if (git(state.repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd() !== state.branch
            || plan.updated_at !== state.planVersion || Object.entries(state.batches).some(([phase, id]) =>
            published(db, first.project_id, plan.id, state.branch, phase)[0]?.run_id !== id)) {
            return "blocked";
        }
        record(db, first, {supervisorPid: process.pid});
    });
    if (action) {
        return action;
    }
    for (const job of readBatchSnapshot(stateRoot, batchId)!.jobs) {
        if (job.status !== "completed" && (job.status !== "queued" || job.worktree_path)) {
            await restore(job);
        }
    }
    return drive(batchId);
}

/**
 * 只读返回并行批次中各活跃任务的日志尾部，空闲时展示最近一次调用
 * @param args 状态查询参数
 */
async function parallelStatus(args: string[]) {
    const {values} = parseArgs({args, options: {batch: {type: "string"}, json: {type: "boolean"}}});
    const project = withParaxDbReadOnly(stateRoot, db => findProject(db, slug), "snapshot");
    const id = values.batch ?? (project && listProjectJobs(stateRoot, project.id).at(-1)?.batch_id);
    const batch = id && readBatchSnapshot(stateRoot, id);
    if (!batch || !summary(batch.jobs[0]!).wave) {
        return false;
    }
    if (values.batch && batch.jobs[0]!.project_id !== project?.id) {
        throw new Error("Unknown job or batch");
    }
    const live = batch.runs.filter(r => !r.finished_at);
    const recent = live.length ? live : batch.runs.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 1);
    const tails = await Promise.all(recent.map(async run => {
        const {stdoutPath, stderrPath} = summary(batch.jobs.find(job => job.id === run.job_id)!);
        return Promise.all([stdoutPath, stderrPath].map(async path => {
            if (!path || !existsSync(path)) {
                return "";
            }
            const file = Bun.file(path);
            return file.slice(Math.max(0, file.size - 1024)).text();
        }));
    }));
    const result = {...batch, active: countActiveJobRuns(stateRoot), stdoutTail: tails.map(t => t[0]).join("\n"),
        stderrTail: tails.map(t => t[1]).join("\n")};
    await Bun.write(Bun.stdout, JSON.stringify(result, null, values.json ? 0 : 2) + "\n");
    return true;
}

/**
 * 接管明确委托的并行批次，其他入口继续交给单路调度
 * @param command 公共子命令
 * @param args 子命令参数
 */
export async function handleParallel(command: string, args: string[]) {
    if (command === "status") {
        return parallelStatus(args);
    }
    let batchId: string;
    if (command === "run") {
        const {values} = parseArgs({args, options: {parallel: {type: "string"}, approve: {type: "boolean"}}});
        const result = dispatch(values.parallel!, values.approve === true);
        if (typeof result !== "string") {
            await Bun.write(Bun.stdout, JSON.stringify(result ?? {action: "unmatched"}) + "\n");
            process.exitCode = result ? 0 : 1;
            return true;
        }
        batchId = result;
    } else {
        const id = args[0];
        const job = id && (findJob(stateRoot, id) ?? readBatchSnapshot(stateRoot, id)?.jobs[0]);
        if (!job || !summary(job).wave) {
            return false;
        }
        const state = summary(job);
        if (state.repoRoot !== git(process.cwd(), "rev-parse", "--show-toplevel").trimEnd()
            || withParaxDb(stateRoot, db => findProject(db, slug)?.id) !== job.project_id
            || !(args.length === 1 || command === "stop" && args.length === 2 && args[1] === "--cancel")) {
            throw new Error("Invalid parallel job or batch arguments");
        }
        batchId = job.batch_id;
    }
    const action = command === "stop" ? await stopBatch(batchId, args[1] === "--cancel")
        : command === "resume" ? await resumeBatch(batchId) : await drive(batchId);
    const handoff = action === "completed" ? ["review", "qa", "ship"] : undefined;
    await Bun.write(Bun.stdout, JSON.stringify({action, handoff, active: countActiveJobRuns(stateRoot), ...readBatchSnapshot(stateRoot, batchId)}) + "\n");
    if (action === "blocked" && command !== "stop") {
        process.exitCode = 1;
    }
    return true;
}
