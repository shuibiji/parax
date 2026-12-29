/**
 * @fileoverview 按获批波次派发受管任务，在开发分支串行合入并复验
 */
import type {Database} from "bun:sqlite";
import {existsSync, readFileSync, rmSync} from "node:fs";
import {basename, join} from "node:path";
import {parseArgs} from "node:util";
import {getHostConfig} from "../../hosts";
import {resolveExternalRoute} from "../agents/routes";
import {
    findProject, formatPlanRef, withParaxDb, withParaxDbReadOnly, withTransaction, type JobRow, type JobRunRow, type PhaseTaskRow,
} from "../db";
import {PLAN_REVIEW_PHASES, planRow, storedSnapshot} from "../services/plan";
import {stopBrowserDaemon} from "../browser/browser-daemon-client";
import {BROWSER_SLUG_LIMIT, browserPaths, readBrowserState, removeStaleBrowserState, WORKTREE_KEY} from "../browser/browser-state";
import {paraxStateRoot, readUserConfig, resolveBranchSettings} from "../config/settings";
import {SUPERVISED_JOB_ID_ENV} from "../recovery/recovery";
import {detectBase, protectionStatus} from "../safety/branch-guard";
import {buildGuidedDispatchPreview, confirmAndPersistDispatch, type WaveTaskInput} from "./batch-planner";
import {planReviews, published} from "./runtime-evidence";
import {checkIntegrationGate, type Violation} from "./batch-merge-gate";
import {closeBatchPanesIfSettled, openLogViewer, openMonitorIfEnabled} from "./monitor-tmux";
import {GUARD_EVENT} from "./mode-guard";
import type {ManagedEvent} from "./mode-autopilot";
import {requireVerificationSummary, runtimeContext, type RuntimeContext} from "./runtime-runner";
import {reconcileJob} from "./runtime-recovery";
import {
    isProcessAlive, readLogTail, readonlyCommand, runSupervised, terminateProcessTree, type SupervisedResult,
} from "./runtime-process";
import {claimSlot, releaseSlotForNextStage} from "./runtime-slots";
import {
    countActiveJobRuns, findJob, finishJobRun, isRunOpen, listProjectJobs, markJobRunRunning, patchJob, readBatchSnapshot,
    transitionJobStatus, type RunEnd, type RunReceipt,
} from "./runtime-store";
import {ENG_REVIEW_MAX_AGE_MS, JOB_STATUS, RUN_STATUS, TERMINATE_GRACE_MS, type JobStatus} from "./runtime-types";
import {cleanupWorktree, createWorktree, git, inspectWorktree} from "./batch-worktree";

type WorkerHandoff = (parentId: string, runId: string, events: ManagedEvent[]) => JobStatus | "consumed";
type Lane = Omit<WaveTaskInput, "skillName" | "assignment" | "allowedPaths"> & {unit?: string[]; evidencePath?: string};
export interface Dispatch {
    planKey: string;
    planVersion?: string;
    phases: {phase: PhaseTaskRow["phase"]; runId: string}[];
    tasks: Lane[];
    build?: string[];
    regression: string[];
}
interface State extends
    Pick<Dispatch, "planKey" | "build" | "regression">,
    Pick<Lane, "taskKey" | "unit" | "evidencePath"> {
    wave: number;
    baseSha: string;
    branch: string;
    repoRoot: string;
    planVersion: string;
    batches: Record<string, string>;
    parentId?: string;
    started?: boolean;
    supervisorPid?: number;
    stdoutPath?: string;
    stderrPath?: string;
    pid?: number | null;
    processGroupId?: number | null;
    check?: {pid: number; processGroupId: number | null} | null;
    escapedDescendants?: number[];
    stepSessionId?: string;
    reviewPath?: string;
    reviewLog?: string;
    verificationSummary?: string;
    ready?: boolean;
    commit?: string;
    reason?: string;
    violations?: Violation[];
}

/**
 * 同一批状态变更共用一个写事务
 * @param fn 本次写入
 */
function write<T>(fn: (db: Database) => T) {
    return withParaxDb(paraxStateRoot(), db => withTransaction(db, fn));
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
function record(db: Database, job: Pick<JobRow, "id" | "status">, fields: Partial<State>,
    tree?: {branchName: string; worktreePath: string}) {
    patchJob(db, job, JSON.stringify(fields), tree);
}

/**
 * 仅允许在已确认未受保护的开发分支派发和合入
 * @param repoRoot 开发仓库根目录
 * @param branch 当前开发分支
 * @param slug 当前项目代号
 */
function requireDevelopmentBranch(repoRoot: string, branch: string, slug: string) {
    const {baseBranch, protectedBranches} = resolveBranchSettings(slug);
    if (protectionStatus(branch, detectBase(repoRoot, baseBranch), protectedBranches) !== false) {
        throw new Error("A development branch is required");
    }
}

/**
 * 从正式方案读取任务和授权路径，批准后在建批事务内核对发布记录
 * @param file 本轮分工文件
 * @param approved 是否明确批准本次分工
 * @param parent 自动档父控的终审事务和已签方案
 */
export function dispatch(file: string, approved: boolean, parent?: {db: Database; id: string; planPath: string; planVersion: string}) {
    const input: Dispatch = JSON.parse(readFileSync(file, "utf8"));
    const {planKey, phases, tasks, build, regression} = input;
    if (!tasks.length) {
        return null;
    }
    const {stateRoot, slug} = runtimeContext();
    const repoRoot = git(process.cwd(), "rev-parse", "--show-toplevel").trimEnd();
    const branch = git(repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd();
    const baseSha = git(repoRoot, "rev-parse", "HEAD").trim();
    if (tasks.some(task => task.executionMode === "worker_worktree")) {
        requireDevelopmentBranch(repoRoot, branch, slug);
    }

    /**
     * 在预览或建批所用的连接上读取同一版方案
     * @param db 当前连接
     */
    function prepare(db: Database) {
        const projectId = findProject(db, slug)?.id;
        if (!projectId) {
            return null;
        }
        const row = planRow(db, projectId, planKey);
        const plan = storedSnapshot(slug, row);
        if ((input.planVersion && input.planVersion !== row.updated_at)
            || (parent && (plan.planPath !== parent.planPath || row.updated_at !== parent.planVersion))) {
            return null;
        }
        const open = new Map(plan.implementationTasks?.tasks.filter(t => !t.checked).map(t => [t.id, t]));
        const priorityKeys = tasks.filter(t => open.get(t.taskKey)?.priority !== "P3").map(t => t.taskKey);
        const specs: WaveTaskInput[] = tasks.map(lane => {
            const task = open.get(lane.taskKey);
            if (!task) {
                throw new Error(`Missing Plan task: ${lane.taskKey}`);
            }
            const writes = lane.executionMode === "worker_worktree";
            if (writes && (!lane.unit?.length || !regression?.length)) {
                throw new Error("A unit command and combined regression are required");
            }
            const dependsOn = task.priority === "P3" ? [...new Set([...lane.dependsOn, ...priorityKeys])] : lane.dependsOn;
            return {...lane, dependsOn, skillName: "implement", assignment: task.title, allowedPaths: writes ? task.files : []};
        });
        const preview = buildGuidedDispatchPreview(specs, phases.map(p => p.runId), baseSha);
        // 排班比较路径段，集成门还需要获批目录末尾的斜杠
        for (const task of preview.tasks) {
            const original = specs.find(t => t.taskKey === task.taskKey)!;
            task.allowedPaths = task.allowedPaths.map((path, i) => path !== "." && original.allowedPaths[i]!.endsWith("/") ? `${path}/` : path);
        }
        if (!approved) {
            return {...preview, branch, planKey, planVersion: row.updated_at, phases, build, regression};
        }
        const batches = Object.fromEntries(phases.map(p => [p.phase, p.runId]));
        const needsDesign = plan.proposedDesign || plan.approvedDesignDirection || plan.approvedMockups.length;
        const required = PLAN_REVIEW_PHASES.filter(phase => phase !== "plan-design-review" || needsDesign);
        const batch = confirmAndPersistDispatch(db, {projectId, preview, readBackApproved: connection => {
            const engineering = planReviews(connection, projectId, row.id).find(r => r.branch === branch && r.kind === "plan-eng-review");
            return row.branch === branch && required.every(phase => batches[phase])
                && engineering?.status === "clean" && Date.now() - Date.parse(engineering.created_at) <= ENG_REVIEW_MAX_AGE_MS
                && engineering.commit_sha === git(repoRoot, "rev-parse", "--short", "HEAD").trim()
                && phases.every(({phase, runId}) => {
                    const rows = published(connection, projectId, row.id, branch, phase);
                    return rows[0]?.run_id === runId && rows[0].commit_sha === baseSha;
                });
        }});
        if (!batch) {
            return null;
        }
        for (const job of batch.jobs) {
            const lane = tasks.find(t => t.taskKey === job.taskKey)!;
            record(db, {id: job.jobId, status: job.status}, {repoRoot, branch, planKey, planVersion: row.updated_at, batches,
                parentId: parent?.id, supervisorPid: !parent && job.jobNo === 1 ? process.pid : undefined,
                started: preview.tasks[job.jobNo - 1]!.wave === 1,
                build, regression, unit: lane.unit, evidencePath: lane.executionMode === "current" ? lane.evidencePath : undefined});
        }
        return batch.batchId;
    }
    if (parent) {
        return prepare(parent.db);
    }
    return approved ? write(prepare) : withParaxDbReadOnly(stateRoot, prepare, "snapshot");
}

/**
 * 定位已登记的自建树
 * @param job 隔离写任务
 */
function treeOf(job: JobRow) {
    return {repoRoot: summary(job).repoRoot, worktreePath: job.worktree_path!, branchName: job.worktree_branch!};
}

/**
 * 保存失败现场，停派时沿用已登记的阻塞状态
 * @param job 原任务
 * @param error 失败原因
 * @param evidence 带现场证据的回执
 */
function block(job: JobRow, error: unknown, evidence?: State) {
    write(db => {
        const current = findJob(db, job.id)!;
        const state = evidence ?? summary(current);
        state.reason = (error as Error).message;
        if (current.status === JOB_STATUS.BLOCKED) {
            record(db, current, state);
        } else {
            transitionJobStatus(db, job.id, current.status, JOB_STATUS.BLOCKED, JSON.stringify(state));
        }
    });
}

/**
 * 读取已确认分工中保留目录尾斜杠的授权路径
 * @param job 本次派发的任务
 */
function allowedPaths(job: JobRow): WaveTaskInput["allowedPaths"] {
    return JSON.parse(job.allowed_paths_json!);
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
    const result = checkIntegrationGate({worktreePath, baseSha: state.baseSha, allowedPaths: allowedPaths(job)});
    state.violations = result.violations;
    if (!result.ok) {
        throw new Error("Integration gate rejected changes");
    }
    if (state.ready) {
        const commit = git(worktreePath, "rev-parse", "HEAD").trim();
        if (state.commit && commit !== state.commit) {
            throw new Error("Pending worktree changed");
        }
        if (git(worktreePath, "status", "--porcelain", "-unormal", "-z") || commit === state.baseSha) {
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
function finishActive(run: JobRunRow, end: RunEnd) {
    return write(db => {
        return isRunOpen(db, run.id) && finishJobRun(db, run, end);
    });
}

/**
 * 验收当前会话提交的证据，直做任务无需占槽
 * @param job 直做任务
 * @param state 本次停点
 */
function completeCurrent(job: JobRow, state: State) {
    let receipt;
    try {
        receipt = state.evidencePath && JSON.parse(readFileSync(state.evidencePath, "utf8"));
    } catch (error) {
        block(job, error, state);
        return;
    }
    if (receipt?.kind !== "current_receipt" || receipt.planKey !== state.planKey || receipt.taskKey !== state.taskKey
        || receipt.status !== "completed" || typeof receipt.summary !== "string" || !receipt.summary.trim()
        || (receipt.batchId !== undefined && receipt.batchId !== job.batch_id)
        || (receipt.jobId !== undefined && receipt.jobId !== job.id)) {
        block(job, new Error("Invalid current session receipt"), state);
        return;
    }
    try {
        write(db => {
            transitionJobStatus(db, job.id, JOB_STATUS.QUEUED, JOB_STATUS.RUNNING);
            transitionJobStatus(db, job.id, JOB_STATUS.RUNNING, JOB_STATUS.COMPLETED);
        });
    } catch (error) {
        block(job, error, state);
    }
}

/**
 * 按本阶段的权限和续接信息启动工具，登记进程归属
 * @param ctx 本批次的项目和状态目录
 * @param job 已认领的任务
 * @param state 本次停点
 * @param run 本次占槽记录
 * @param external 只读复核的工具和模型选择，主步为空
 */
function startWorker(ctx: RuntimeContext, job: JobRow, state: State, run: JobRunRow, external: ReturnType<typeof resolveExternalRoute> | null) {
    const {stateRoot, slug, directory} = ctx;
    const {taskKey, baseSha, repoRoot, reviewPath, reviewLog} = state;
    const agent = run.agent_code;
    const readonly = job.execution_mode === "worker_readonly" || !!external;
    const receiptPath = readonly ? undefined : join(directory, "logs", `${run.id}.json`);
    const anchor = !readonly && state.parentId ? JSON.parse(findJob(stateRoot, state.parentId)!.result_summary_json!).guard.anchor : undefined;
    const context = {taskKey, baseSha, planKey: state.planKey, assignment: job.assignment, allowedPaths: allowedPaths(job),
        skill: job.skill_name, plan: formatPlanRef(slug, state.planKey), batches: state.batches, unit: state.unit, anchor,
        reviewPath, reviewLog, receiptPath};
    const instruction = readonly ? "Read only. Return findings and evidence. Do not modify files."
        : `Execute only ${getHostConfig(agent).skillPrefix}implement under the existing authorizations. `
        + "Read the selected Plan, its phase batches and CASE. Follow the checklists and TDD, and run unit before committing. "
        + "Work only in this checkout within allowedPaths. Commit named changes here. Never merge, push or release. "
        + "On completion include a nonblank verificationSummary string in receiptPath with key results, coverage and unfinished work for Review. "
        + "Return events in receiptPath before continuing: decision {reason,proposal?}, outside_review {proposal}, "
        + "hard_stop {reason}, plan_revision {gateVersion,changeType?} or repair_failed {caseKey,failureKind,title,patch,failureLog}. "
        + "Stop for changed goals, missing permission, unknown dirty tree, risk acceptance or weaker assertions. "
        + "For external review include reviewPath:absolutePath and exit. Consume reviewLog on continuation and report only new events.";
    const stop = new AbortController();
    const call = runSupervised({stateRoot, slug, repoRoot: job.worktree_path ?? repoRoot, jobId: job.id, runId: run.id, agent,
        command: readonly ? readonlyCommand(agent) : undefined, prompt: `${JSON.stringify(context)}\n${instruction}`,
        modelOverride: external ? external.model : job.model_override, effortOverride: external ? external.effort : job.effort_override,
        resumeSessionId: external ? undefined : state.stepSessionId, signal: stop.signal,
        onStart: owner => {
            Object.assign(state, owner);
            withParaxDb(stateRoot, db => markJobRunRunning(db, run, JSON.stringify(state)));
            if (findJob(stateRoot, job.id)!.status === JOB_STATUS.BLOCKED) {
                stop.abort();
            }
            if (!external) {
                return openLogViewer(job, owner);
            }
        }});
    return {call, readonly, receiptPath};
}

/**
 * 写工退出或中断后先交回已保存的事件，再决定是否继续派工
 * @param state 写工所属的父任务和上次交接
 * @param receiptPath 本次写工回执路径
 * @param handoff 交给自动档父控裁决写工事件
 */
function workerReceipt(state: State, receiptPath: string, handoff: WorkerHandoff) {
    const reply: {reviewPath?: string; gate?: string; events?: ManagedEvent[]; verificationSummary?: string} = existsSync(receiptPath)
        ? JSON.parse(readFileSync(receiptPath, "utf8")) : {};
    const events = reply.events ?? [];
    const result = events.length && state.parentId ? handoff(state.parentId, basename(receiptPath, ".json"), events) : JOB_STATUS.RUNNING;
    if (result === "consumed" && !reply.gate) {
        return reply;
    }
    if (result !== JOB_STATUS.RUNNING || reply.gate
        || events.some(e => e.type === "hard_stop" || e.type === GUARD_EVENT.PLAN_REVISION
            || e.type === GUARD_EVENT.REPAIR_FAILED || e.type === GUARD_EVENT.CROSS_STAGE_REWORK)) {
        return new Error("Worker stopped before integration");
    }
    return reply;
}

/**
 * 保存工具日志和主步回执，申请外审时须保留主会话
 * @param state 本次停点
 * @param call 工具退出结果
 * @param external 本次是否为外审
 * @param handoff 交给自动档父控裁决写工事件
 * @param receiptPath 隔离写任务的回执路径
 */
function readWorkerResult(state: State, call: SupervisedResult, external: boolean, handoff: WorkerHandoff, receiptPath?: string) {
    const {stdoutPath, stderrPath, escapedDescendants} = call;
    Object.assign(state, {stdoutPath, stderrPath, escapedDescendants});
    if (receiptPath) {
        const reply = workerReceipt(state, receiptPath, handoff);
        if (reply instanceof Error) {
            return reply;
        }
        if (call.status === RUN_STATUS.OK) {
            state.stepSessionId = call.cliSessionId ?? state.stepSessionId;
            state.reviewPath = reply.reviewPath;
            delete state.reviewLog;
            if (!state.reviewPath && !escapedDescendants.length) {
                state.verificationSummary = requireVerificationSummary(reply.verificationSummary);
            }
            if (state.reviewPath && !state.stepSessionId) {
                return new Error("Missing main session for external review");
            }
        }
    } else if (external && call.status === RUN_STATUS.OK) {
        state.reviewLog = stdoutPath;
    }
}

/**
 * 取出尚未收到外审答复的材料路径
 * @param state 当前任务的交接记录
 */
function pendingReview(state: State) {
    return state.reviewLog ? undefined : state.reviewPath;
}

/**
 * 认领一个阶段，主步和外声交接时先结清本次调用
 * @param ctx 本批次的项目和状态目录
 * @param job 当前排队任务
 * @param handoff 交给自动档父控裁决写工事件
 */
async function execute(ctx: RuntimeContext, job: JobRow, handoff: WorkerHandoff) {
    const {stateRoot, directory} = ctx;
    const state = summary(job);
    const {baseSha, repoRoot} = state;
    const reviewPath = pendingReview(state);
    const mode = job.execution_mode;
    let external = null;
    if (reviewPath) {
        if (readUserConfig()?.external_reviews === "disabled" || !state.stepSessionId || !existsSync(reviewPath)) {
            block(job, new Error("External review unavailable"));
            return true;
        }
        external = resolveExternalRoute(stateRoot, job.agent_code);
    }
    const agent = external?.target ?? job.agent_code;
    const claim = claimSlot(stateRoot, {jobId: job.id, executionMode: mode,
        kind: external ? "review" : "step", agent});
    if (claim.status === "bypass_current") {
        completeCurrent(job, state);
        return true;
    }
    if (claim.status !== "claimed") {
        return false;
    }
    const run = claim.run;
    const stage = external ? JOB_STATUS.REVIEWING : JOB_STATUS.RUNNING;
    let receipt: RunReceipt = {exit_code: null};
    let settled = false;
    let failure: unknown;
    try {
        if (mode === "worker_worktree" && !job.worktree_path) {
            const tree = {repoRoot, branchName: `parax/${job.id}`, worktreePath: join(directory, "worktrees", job.id), baseSha};
            write(db => {
                record(db, {id: job.id, status: stage}, {}, tree);
                createWorktree(tree);
            });
            job = findJob(stateRoot, job.id)!;
        }
        const worker = startWorker(ctx, job, state, run, external);
        const call = await worker.call;
        receipt = {exit_code: call.exitCode, reported_model: call.reportedModel,
            reported_effort: call.reportedEffort, cli_session_id: call.cliSessionId};
        failure = readWorkerResult(state, call, !!external, handoff, worker.receiptPath);
        if (!failure) {
            if (mode === "worker_readonly") {
                state.evidencePath = call.stdoutPath;
            }
            receipt.result_summary_json = JSON.stringify(state);
            const stopped = findJob(stateRoot, job.id)!.status === JOB_STATUS.BLOCKED;
            const escaped = call.escapedDescendants.length;
            const next = !stopped && call.status === RUN_STATUS.OK && !escaped && state.reviewPath;
            const status = stopped ? RUN_STATUS.INTERRUPTED : call.status;
            const owned = next ? releaseSlotForNextStage(stateRoot, run, receipt) : finishActive(run, {...receipt, status});
            settled = true;
            if (job.worktree_path) {
                state.ready = owned && !stopped && call.status === RUN_STATUS.OK && !escaped && !state.reviewPath;
                gate(job, state);
            }
            if (!owned) {
                if (stopped) {
                    return true;
                }
                failure = new Error("Run already interrupted");
            } else if (call.status !== RUN_STATUS.OK || escaped) {
                failure = new Error(escaped ? "Supervised descendants still active" : call.status);
            } else {
                if (!next) {
                    withParaxDb(stateRoot, db => transitionJobStatus(db, job.id, stage,
                        worker.readonly ? JOB_STATUS.COMPLETED : JOB_STATUS.MERGE_PENDING, JSON.stringify(state)));
                }
                return true;
            }
        }
    } catch (error) {
        failure = error;
    }
    if (!settled) {
        finishActive(run, {...receipt, status: RUN_STATUS.FAILED});
        if (job.worktree_path) {
            try {
                gate(job, state);
            } catch (violation) {
                failure = violation;
            }
        }
    }
    block(job, failure, state);
    return true;
}

/**
 * 只在原开发分支合入，已由人工解冲突提交的成果直接复验
 * @param ctx 本批次的项目和状态目录
 * @param job 轮到合入的任务
 */
async function integrate(ctx: RuntimeContext, job: JobRow) {
    const state = summary(job);
    const {repoRoot, branch, build, unit, regression} = state;
    const tree = treeOf(job);
    requireDevelopmentBranch(repoRoot, branch, ctx.slug);
    if (git(repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd() !== branch || git(repoRoot, "status", "--porcelain", "-unormal", "-z")) {
        throw new Error("Development checkout changed or has unresolved changes");
    }
    const tip = state.commit!;
    const merged = write(db => {
        if (findJob(db, job.id)!.status !== JOB_STATUS.MERGE_PENDING) {
            return false;
        }
        git(repoRoot, "merge", "--no-ff", "--no-edit", tip);
        return true;
    });
    if (!merged) {
        return;
    }
    for (const command of [...build ? [build] : [], unit!, regression]) {
        // 停派与启动复验共用写锁，停派时能拿到正在执行的进程组
        const check = write(db => {
            if (findJob(db, job.id)!.status !== JOB_STATUS.MERGE_PENDING) {
                return;
            }
            const detached = process.platform !== "win32";
            const child = Bun.spawn(command, {cwd: repoRoot, stdout: 2, stderr: "inherit", detached,
                env: {...process.env, [SUPERVISED_JOB_ID_ENV]: job.id}});
            record(db, job, {check: {pid: child.pid, processGroupId: detached ? child.pid : null}});
            return child;
        });
        if (!check) {
            return;
        }
        const code = await check.exited;
        // 组长先退出时，先回收同组后代再交给下一项复验
        const group = process.platform === "win32" ? null : check.pid;
        const result = await terminateProcessTree(check.pid, group, TERMINATE_GRACE_MS, `${SUPERVISED_JOB_ID_ENV}=${job.id}`);
        const status = write(db => {
            const current = findJob(db, job.id)!;
            record(db, current, {check: null, ...result});
            return current.status;
        });
        if (status === JOB_STATUS.BLOCKED) {
            return;
        }
        if (result.escapedDescendants.length) {
            throw new Error("Supervised descendants still active");
        }
        if (code !== 0) {
            throw new Error(`${command.join(" ")} exited ${code}`);
        }
    }
    if (git(repoRoot, "merge-base", tip, "HEAD").trim() !== tip || git(repoRoot, "status", "--porcelain", "-unormal", "-z")
        || git(tree.worktreePath, "rev-parse", "HEAD").trim() !== tip || git(tree.worktreePath, "status", "--porcelain", "-unormal", "-z")) {
        throw new Error("Verification left unintegrated changes");
    }
    return write(db => {
        transitionJobStatus(db, job.id, JOB_STATUS.MERGE_PENDING, JOB_STATUS.COMPLETED);
        return cleanupWorktree(tree);
    });
}

/**
 * 在工作树清理事务结束后关闭该树的浏览器并移除运行目录
 * @param ctx 本批次的项目和状态目录
 * @param browserKey 删除工作树前取得的浏览器目录键
 */
async function cleanupBrowser(ctx: RuntimeContext, browserKey: string | undefined) {
    const {stateRoot, slug} = ctx;
    if (slug.length > BROWSER_SLUG_LIMIT || !browserKey || !WORKTREE_KEY.test(browserKey)) {
        return;
    }
    const paths = browserPaths(stateRoot, slug, undefined, browserKey);
    try {
        removeStaleBrowserState(paths.daemonFile);
        const state = readBrowserState(paths.daemonFile);
        if (state) {
            await stopBrowserDaemon(state, true);
        }
    } catch (error) {
        console.error((error as Error).message);
    }
    rmSync(paths.browserDir, {recursive: true, force: true});
}

/**
 * 按原调用收取中断写工的事件，阻塞仍需父控裁决的任务
 * @param ctx 本批次的项目和状态目录
 * @param job 当前写工
 * @param last 本任务最近一次调用
 * @param handoff 交给自动档父控裁决写工事件
 */
function interruptedWorker(ctx: RuntimeContext, job: JobRow, last: JobRunRow | undefined, handoff: WorkerHandoff) {
    if (!job.worktree_path || last?.run_kind !== "step" || job.status === JOB_STATUS.QUEUED) {
        return false;
    }
    const state = summary(job);
    // 父控先停派时，写工已交回的事件可能随失败调用一起留下
    if (last.status !== RUN_STATUS.INTERRUPTED && !(state.parentId && last.status === RUN_STATUS.FAILED)) {
        return false;
    }
    const reply = workerReceipt(state, join(ctx.directory, "logs", `${last.id}.json`), handoff);
    if (reply instanceof Error) {
        block(job, reply);
        return true;
    }
    return false;
}

/**
 * 同波写工全部退出后逐项交账，旧版停派也保留本轮事件
 * @param ctx 本批次的项目和状态目录
 * @param batchId 原并行批次
 * @param handoff 交给自动档父控裁决写工事件
 */
function collectWorkerReceipts(ctx: RuntimeContext, batchId: string, handoff: WorkerHandoff) {
    const {jobs, runs} = readBatchSnapshot(ctx.stateRoot, batchId)!;
    let failure: unknown;
    for (const job of jobs) {
        try {
            interruptedWorker(ctx, job, runs.findLast(call => call.job_id === job.id), handoff);
        } catch (error) {
            // 先收齐同波硬停事件，再上报首个回执错误
            failure ??= error;
        }
    }
    if (failure) {
        throw failure;
    }
}

/**
 * 签字换版前等待原批次退出，先收齐同波写工已保存的事件
 * @param batchId 待释放的并行批次
 * @param handoff 交给自动档父控裁决写工事件
 */
export function reconcilePendingWorkers(batchId: string, handoff: WorkerHandoff) {
    const exited = write(db => {
        const {jobs, runs} = readBatchSnapshot(db, batchId)!;
        return workersExited(db, jobs, runs);
    });
    if (exited) {
        collectWorkerReceipts(runtimeContext(), batchId, handoff);
    }
    return exited;
}

/**
 * 恢复前先查进程和实盘成果，已交付的写路只回合入队列
 * @param ctx 本批次的项目和状态目录
 * @param job 本批需要恢复的未完成任务
 * @param runs 本批按任务和调用序号排列的执行记录
 * @param handoff 将中断写工已保存的事件交回父控
 */
async function restore(ctx: RuntimeContext, job: JobRow, runs: JobRunRow[], handoff: WorkerHandoff) {
    const state = summary(job);
    const last = runs.findLast(run => run.job_id === job.id);
    if (job.worktree_path && state.ready && last?.status !== RUN_STATUS.OK) {
        state.ready = false;
        block(job, new Error("A successful worker run is required for integration"), state);
        return;
    }
    let failure: unknown;
    try {
        if (job.worktree_path) {
            if (interruptedWorker(ctx, job, last, handoff)) {
                return;
            }
            gate(job, state);
            if (job.status === JOB_STATUS.MERGE_PENDING) {
                return;
            }
            if (state.ready) {
                const result = await reconcileJob({stateRoot: ctx.stateRoot, batchId: job.batch_id, jobId: job.id, isAlive: isProcessAlive,
                    checkpoint: {kind: "commit", commit: state.baseSha}});
                if (result.action !== "backfill_only") {
                    failure = new Error(result.action === "blocked" ? result.reason : result.action);
                }
            }
        }
        if (!failure) {
            if (job.status === JOB_STATUS.QUEUED) {
                return;
            }
            delete state.reason;
            write(db => {
                if (job.status !== JOB_STATUS.BLOCKED) {
                    transitionJobStatus(db, job.id, job.status, JOB_STATUS.BLOCKED);
                }
                transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED, JSON.stringify(state));
                if (state.ready) {
                    transitionJobStatus(db, job.id, JOB_STATUS.QUEUED, JOB_STATUS.RUNNING);
                    transitionJobStatus(db, job.id, JOB_STATUS.RUNNING, JOB_STATUS.MERGE_PENDING);
                }
            });
            return;
        }
    } catch (error) {
        failure = error;
    }
    block(job, failure, state);
}

/**
 * 同波并行领取空槽，整波交证后按批内序号逐项合入
 * @param ctx 本批次的项目和状态目录
 * @param batchId 已批准的批次
 * @param handoff 交给自动档父控裁决写工事件
 */
async function drive(ctx: RuntimeContext, batchId: string, handoff: WorkerHandoff) {
    const {stateRoot} = ctx;
    while (true) {
        const jobs = readBatchSnapshot(stateRoot, batchId)!.jobs.filter(job => job.status !== JOB_STATUS.COMPLETED);
        const first = jobs[0];
        if (!first) {
            return "completed";
        }
        const state = summary(first);
        const wave = jobs.filter(job => summary(job).wave === state.wave);
        if (wave.some(job => job.status === JOB_STATUS.BLOCKED)) {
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
        const queued = wave.filter(job => job.status === JOB_STATUS.QUEUED);
        if (queued.length) {
            const writer = queued.find(job => job.execution_mode === "worker_worktree" && !pendingReview(summary(job)));
            if (writer) {
                try {
                    requireDevelopmentBranch(state.repoRoot, state.branch, ctx.slug);
                } catch (error) {
                    block(writer, error);
                    return "blocked";
                }
            }
            const progress = await Promise.all(queued.map(job => execute(ctx, job, handoff)));
            if (!progress.some(Boolean)) {
                return "queued";
            }
            continue;
        }
        let browserKey;
        try {
            browserKey = await integrate(ctx, first);
        } catch (error) {
            block(first, error);
            return "blocked";
        }
        await cleanupBrowser(ctx, browserKey);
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
        const {pid, processGroupId} = summary(jobs.find(job => job.id === run.job_id)!);
        if (run.status === RUN_STATUS.STARTING || !pid || isProcessAlive(pid, processGroupId)) {
            return false;
        }
        finishJobRun(db, run, {status: RUN_STATUS.INTERRUPTED, exit_code: null});
    }
    return !jobs.some(job => {
        const {check, escapedDescendants} = summary(job);
        return (check && isProcessAlive(check.pid, check.processGroupId)) || escapedDescendants?.some(pid => isProcessAlive(pid));
    });
}

/**
 * 先冻结未完任务，回收所有在跑的受管进程，明确取消才清树
 * @param ctx 本批次的项目和状态目录
 * @param batchId 要停派的批次
 * @param cancel 是否明确取消
 */
async function stopBatch(ctx: RuntimeContext, batchId: string, cancel: boolean) {
    const terminal: readonly JobStatus[] = [JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED];
    const batch = write(db => {
        const snapshot = readBatchSnapshot(db, batchId)!;
        for (const job of snapshot.jobs) {
            if (job.status !== JOB_STATUS.BLOCKED && !terminal.includes(job.status)) {
                transitionJobStatus(db, job.id, job.status, JOB_STATUS.BLOCKED, JSON.stringify({...summary(job), reason: "Stopped"}));
            }
        }
        return snapshot;
    });
    if (batch.jobs.every(job => terminal.includes(job.status))) {
        if (batch.jobs.some(job => job.status === JOB_STATUS.CANCELLED)) {
            return "cancelled";
        }
        return batch.jobs.some(job => job.status === JOB_STATUS.FAILED) ? "failed" : "completed";
    }
    let stillRunning = false;
    for (const job of batch.jobs) {
        const state = summary(job);
        if (!state.check && !batch.runs.some(run => run.job_id === job.id && run.status === RUN_STATUS.RUNNING)) {
            continue;
        }
        const {pid, processGroupId} = state.check ?? state;
        if (pid) {
            const result = await terminateProcessTree(pid, processGroupId, TERMINATE_GRACE_MS, `${SUPERVISED_JOB_ID_ENV}=${job.id}`);
            if (state.check) {
                for (const child of result.escapedDescendants) {
                    await terminateProcessTree(child);
                }
            }
            if (result.escapedDescendants.length) {
                write(db => record(db, {id: job.id, status: JOB_STATUS.BLOCKED}, result));
            }
            stillRunning ||= isProcessAlive(pid, processGroupId);
        }
    }
    const owner = summary(batch.jobs[0]!).supervisorPid;
    const deadline = Date.now() + 2100;
    while (owner && isProcessAlive(owner) && Date.now() < deadline) {
        await Bun.sleep(25);
    }
    const browserKeys: (string | undefined)[] = [];
    const action = write(db => {
        const {jobs, runs} = readBatchSnapshot(db, batchId)!;
        if (stillRunning || !workersExited(db, jobs, runs) || !cancel) {
            return "blocked";
        }
        const pending = jobs.filter(job => job.status === JOB_STATUS.BLOCKED);
        if (pending.some(job => job.worktree_path && !inspectWorktree(treeOf(job)))) {
            return "blocked";
        }
        for (const job of pending) {
            transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.CANCELLED);
            if (job.worktree_path) {
                browserKeys.push(cleanupWorktree(treeOf(job)));
            }
        }
        return "cancelled";
    });
    for (const key of browserKeys) {
        await cleanupBrowser(ctx, key);
    }
    return action;
}

/**
 * 在写锁内认领唯一集成端，原监督器或子进程仍活时只观察
 * @param ctx 本批次的项目和状态目录
 * @param batchId 已定位的批次
 * @param handoff 将中断写工已保存的事件交回父控
 */
async function resumeBatch(ctx: RuntimeContext, batchId: string, handoff: WorkerHandoff) {
    const action = write(db => {
        const {jobs, runs} = readBatchSnapshot(db, batchId)!;
        const first = jobs[0]!;
        const state = summary(first);
        if (jobs.some(job => job.status === JOB_STATUS.CANCELLED)) {
            return "cancelled";
        }
        if (jobs.some(job => job.status === JOB_STATUS.FAILED)) {
            return "failed";
        }
        if (jobs.every(job => job.status === JOB_STATUS.COMPLETED)) {
            return "completed";
        }
        if (!workersExited(db, jobs, runs)) {
            return "observe_live";
        }
        if (state.parentId && findJob(db, state.parentId)?.status !== JOB_STATUS.RUNNING) {
            return "blocked";
        }
        const plan = planRow(db, first.project_id, state.planKey);
        if (git(state.repoRoot, "symbolic-ref", "--short", "HEAD").trimEnd() !== state.branch
            || plan.updated_at !== state.planVersion || Object.entries(state.batches).some(([phase, id]) =>
            published(db, first.project_id, plan.id, state.branch, phase)[0]?.run_id !== id)) {
            return "stale";
        }
        record(db, first, {supervisorPid: process.pid});
    });
    if (action === "stale") {
        collectWorkerReceipts(ctx, batchId, handoff);
        return "blocked";
    }
    if (action) {
        return action;
    }
    await openMonitorIfEnabled(batchId);
    const {jobs, runs} = readBatchSnapshot(ctx.stateRoot, batchId)!;
    for (const job of jobs) {
        if (job.status !== JOB_STATUS.COMPLETED && (job.status !== JOB_STATUS.QUEUED || job.worktree_path)) {
            await restore(ctx, job, runs, handoff);
        }
    }
}

/**
 * 只读返回并行批次中各活跃任务的日志尾部，空闲时展示最近一次调用
 * @param args 状态查询参数
 */
async function parallelStatus(args: string[]) {
    const {stateRoot, slug} = runtimeContext();
    const {values} = parseArgs({args, options: {batch: {type: "string"}, json: {type: "boolean"}}});
    const project = withParaxDbReadOnly(stateRoot, db => findProject(db, slug), "snapshot");
    const id = values.batch ?? (project && listProjectJobs(stateRoot, project.id).at(-1)?.batch_id);
    const batch = id && readBatchSnapshot(stateRoot, id);
    const first = batch && batch.jobs[0];
    if (!batch || !first || !summary(first).wave) {
        return false;
    }
    if (values.batch && first.project_id !== project?.id) {
        throw new Error("Unknown job or batch");
    }
    const live = batch.runs.filter(r => !r.finished_at);
    const recent = live.length ? live : batch.runs.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 1);
    const tails = await Promise.all(recent.map(async run => {
        const {stdoutPath, stderrPath} = summary(batch.jobs.find(job => job.id === run.job_id)!);
        return Promise.all([readLogTail(stdoutPath), readLogTail(stderrPath)]);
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
 * @param onEvents 交给自动档父控裁决写工事件
 */
export async function handleParallel(command: string, args: string[], onEvents: WorkerHandoff) {
    if (command === "status") {
        return parallelStatus(args);
    }
    const ctx = runtimeContext();
    const {stateRoot, slug} = ctx;
    let batchId: string;
    if (command === "orchestrate") {
        const {values} = parseArgs({args, options: {parallel: {type: "string"}, approve: {type: "boolean"}}});
        const result = dispatch(values.parallel!, values.approve === true);
        if (typeof result !== "string") {
            await Bun.write(Bun.stdout, JSON.stringify(result ?? {action: "unmatched"}) + "\n");
            process.exitCode = result ? 0 : 1;
            return true;
        }
        batchId = result;
        await openMonitorIfEnabled(batchId);
    } else {
        const id = args[0];
        const job = id && (findJob(stateRoot, id) ?? readBatchSnapshot(stateRoot, id)?.jobs[0]);
        if (!job || !summary(job).wave) {
            return false;
        }
        const state = summary(job);
        if (state.repoRoot !== git(process.cwd(), "rev-parse", "--show-toplevel").trimEnd()
            || withParaxDbReadOnly(stateRoot, db => findProject(db, slug)?.id, "snapshot") !== job.project_id
            || !(args.length === 1 || command === "stop" && args.length === 2 && args[1] === "--cancel" && !state.parentId)) {
            throw new Error("Invalid parallel job or batch arguments");
        }
        batchId = job.batch_id;
    }
    let action;
    if (command === "stop") {
        action = await stopBatch(ctx, batchId, args[1] === "--cancel");
    } else if (command === "resume") {
        action = await resumeBatch(ctx, batchId, onEvents);
    }
    action ??= await drive(ctx, batchId, onEvents);
    await closeBatchPanesIfSettled(batchId, action);
    const handoff = action === "completed" ? ["review", "qa", "ship"] : undefined;
    const response = {action, handoff, active: countActiveJobRuns(stateRoot), ...readBatchSnapshot(stateRoot, batchId)};
    await Bun.write(Bun.stdout, JSON.stringify(response) + "\n");
    if (action === "blocked" && command !== "stop") {
        process.exitCode = 1;
    }
    return true;
}
