/**
 * @fileoverview 按任务停点核对实盘成果，只为获准的未完步骤选择续接方式
 */
import {execFileSync} from "node:child_process";
import {readFileSync, realpathSync} from "node:fs";
import {join} from "node:path";
import {projectStateDir, withParaxDb, withParaxDbReadOnly, withTransaction, type JobRow, type JobRunRow, type PhaseTaskRow} from "../db";
import {parsePlan} from "../services/plan";
import {QA_RUNS_DIR, qaSourceDirty, readQaRun, type QaRun} from "../services/qa";
import {latestTest, planPhaseRun, qaProject} from "./runtime-evidence";
import type {ProcessOwner} from "./runtime-process";
import {finishJobRun, isRunOpen, readBatchSnapshot} from "./runtime-store";
import {JOB_STATUS, RUN_STATUS, type ProcessLivenessProbe} from "./runtime-types";

export type Checkpoint =
    | {kind: "gate"; draftPath: string; draft: string; version: number; approvedVersion: number | null}
    | {kind: "phase"; planId: string; phase: PhaseTaskRow["phase"]; runId: string; readBack?: boolean; publicationCommit?: string}
    | {kind: "implement"; label: string; command: string; cwd?: string}
    | {kind: "qa"; runId: string}
    | {kind: "commit"; commit: string}
    | {kind: "push"; commit: string; remote: string; pendingTip?: string}
    | {kind: "documentation" | "pr_body"; commit: string; remote: string; url?: string}
    | {
        kind: "pr" | "ledger";
        commit: string;
        remote: string;
        url?: string;
        pendingUpdate?: boolean;
        queryOpenPr: (branch: string) => Promise<string | {update: string} | null>;
    };

export type Continuation = {
    sameMachine: boolean;
    approvedDecisions: string[];
    confirmedRepair?: {
        runId: string;
        executionId: string;
    } & (
        | {
            state: "pending";
            staged: string;
            unstaged: string;
            newFiles: Record<string, string>;
        }
        | {state: "withdrawn"}
    );
    remainingScope: string;
    canPush: () => boolean;
    sessionId?: string;
    resumeNative: (sessionId: string) => Promise<{session_id: string | null} | null>;
};

type Checkout = {path: string; branch: string; commit: string};
type QaEvidence = Pick<QaRun, "runId" | "state" | "overall"> & {openIssues: string[]};
type PushEvidence = {commit: string; remote: string; ref: string};
type BackfillEvidence = {approvedVersion: number} | {phaseRunId: string} | QaEvidence | {tree: Checkout; testId: string}
    | {commit: string} | PushEvidence | (PushEvidence & {url: string});
type RecoveryResult =
    | {action: "observe_live"; pid: number}
    | {action: "blocked"; reason: string; firstStep?: string; evidence?: object}
    | {action: "gate_pending"; version: number; draft: string}
    | {action: "backfill_only"; evidence: BackfillEvidence}
    | {action: "resume_native"}
    | {
        action: "new_session";
        handoff: {
            goal: string;
            approvedDecisions: string[];
            worktree: Checkout;
            evidence: object;
            remainingScope: string;
            firstStep: string;
        };
    };

/**
 * 在任务原工作树中读取 Git 证据
 * @param path 工作树根目录
 * @param args 查询命令和参数
 */
function git(path: string, ...args: string[]) {
    return execFileSync("git", ["-C", path, ...args], {encoding: "utf8", stdio: "pipe"}).replace(/\n$/, "");
}

/**
 * 核对原工作树，仅普通 QA 可携带本轮已确认的修复
 * @param job 原任务
 * @param run 开放的 QA 运行
 * @param repair 本轮已确认归属的修复差异或撤回回执
 */
function checkout(job: JobRow, run?: QaRun, repair?: Continuation["confirmedRepair"]): Checkout {
    const {worktree_path: path, worktree_branch: branch} = job;
    if (!path || !branch) {
        throw new Error("Missing worktree or branch");
    }
    if (realpathSync(path) !== realpathSync(git(path, "rev-parse", "--show-toplevel"))
        || git(path, "symbolic-ref", "HEAD") !== `refs/heads/${branch}`) {
        throw new Error("Worktree or branch changed");
    }
    const commit = git(path, "log", "-1", "--format=%H");
    const dirty = qaSourceDirty(path);
    const checkHistory = run && (commit !== run.source.commit || run.commits.length > 0);
    if (run?.owner === "qa") {
        // supersede 只对已获准修复的必需失败生效
        const failures = new Set(run.executions.filter(item => !item.terminal).map(item => item.id));
        if (checkHistory) {
            const issues = run.issues.filter(issue => failures.has(issue.executionId));
            const repairs = new Set(run.commits.map(item => item.commit));
            const actual = git(path, "rev-list", `${run.source.commit}..${commit}`).split("\n").filter(Boolean);
            if (run.commits.some(item => !issues.some(issue => issue.id === item.issueId))
                || git(path, "merge-base", run.source.commit, commit) !== run.source.commit
                || actual.length !== repairs.size || actual.some(id => !repairs.has(id))) {
                throw new Error("Unconfirmed QA commits");
            }
            // 已提交问题的原始失败和单独登记的 RED 都归这次提交
            const committed = new Set(run.commits.map(item => item.issueId));
            for (const issue of issues) {
                if (committed.has(issue.id)) {
                    failures.delete(issue.executionId);
                }
            }
            for (const item of run.regressions) {
                if (item.status === "RED" && committed.has(item.issueId)) {
                    failures.delete(item.executionId);
                }
            }
        }
        const confirmed = repair?.runId === run.runId && failures.has(repair.executionId);
        if (!dirty && run.source.dirty) {
            // 旧提交会留下整轮脏树标记，后续修复按同类同范围的必需复测核对撤回归属
            const retested = run.executions.filter((failure, i) => failures.has(failure.id)
                && run.executions.slice(i + 1).some(item => item.required && item.terminal && item.startedAt >= failure.finishedAt
                    && item.kind === failure.kind && item.scope === failure.scope));
            if ((!checkHistory || retested.length) && (!confirmed || repair.state !== "withdrawn"
                || (retested.length && !retested.some(item => item.id === repair.executionId)))) {
                throw new Error("Unconfirmed QA withdrawal");
            }
        }
        if (dirty || repair?.state === "pending") {
            const files = git(path, "ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
            if (!confirmed || repair.state !== "pending" || files.length !== Object.keys(repair.newFiles).length
                || files.some(file => !Object.hasOwn(repair.newFiles, file)
                    || readFileSync(join(path, file), "utf8") !== repair.newFiles[file])
                || git(path, "diff", "--binary", "--cached") !== repair.staged || git(path, "diff", "--binary") !== repair.unstaged) {
                throw new Error("Unconfirmed QA worktree changes");
            }
        }
    } else if (dirty || run?.source.dirty || checkHistory) {
        throw new Error("Checkout changed");
    }
    return {path, branch, commit};
}

/**
 * 优先核对原线程，失效时仅交接已查实的上下文
 * @param job 原任务
 * @param runs 当前任务的历次调用
 * @param next 本次获准续接的范围和原生接线
 * @param tree 已核对的工作树
 * @param firstStep 首个未完步骤
 * @param evidence 已核实的停点证据
 */
async function continueStep(job: JobRow, runs: JobRunRow[], next: Continuation | undefined,
    tree: Checkout, firstStep: string, evidence: object): Promise<RecoveryResult> {
    if (!next || job.status === JOB_STATUS.COMPLETED) {
        return {action: "blocked", reason: "Continuation not authorized", firstStep, evidence};
    }
    const id = next.sessionId ?? runs.findLast(item => item.run_kind === "step")?.cli_session_id;
    if (next.sameMachine && id && !/^-|\s/.test(id)) {
        const result = await next.resumeNative(id);
        if (result?.session_id === id) {
            return {action: "resume_native"};
        }
    }
    return {action: "new_session", handoff: {goal: job.assignment, approvedDecisions: next.approvedDecisions,
        worktree: tree, evidence, remainingScope: next.remainingScope, firstStep}};
}

/**
 * 核对最后一次调用的进程归属，确认进程已退出才释放槽位
 * @param stateRoot 状态根目录
 * @param job 原任务
 * @param last 最后一次调用
 * @param isAlive 进程探活接口
 */
function reconcileProcess(stateRoot: string, job: JobRow, last: JobRunRow | undefined,
    isAlive: ProcessLivenessProbe): RecoveryResult | undefined {
    if (last?.status !== RUN_STATUS.STARTING && last?.status !== RUN_STATUS.RUNNING) {
        return;
    }
    const {pid, processGroupId}: ProcessOwner = JSON.parse(job.result_summary_json ?? "{}");
    if (last.status === RUN_STATUS.STARTING || !pid) {
        return {action: "blocked", reason: "Process ownership unknown"};
    }
    if (isAlive(pid, processGroupId)) {
        return {action: "observe_live", pid};
    }
    const interrupted = withParaxDb(stateRoot, db => withTransaction(db, () =>
        isRunOpen(db, last.id) && finishJobRun(db, last, {status: RUN_STATUS.INTERRUPTED, exit_code: null})));
    if (!interrupted) {
        return {action: "blocked", reason: "Job no longer owns the interrupted run"};
    }
}

/**
 * 依次核对本地提交、远端分支和开放的交付请求
 * @param job 原任务
 * @param runs 当前任务的历次调用
 * @param authorized 本次续接授权
 * @param tree 已核对的工作树
 * @param point 交付停点
 */
async function reconcileDelivery(job: JobRow, runs: JobRunRow[], authorized: Continuation | undefined,
    tree: Checkout, point: Extract<Checkpoint, {commit: string}>): Promise<RecoveryResult> {
    const {path, branch, commit} = tree;
    if (point.kind === "commit") {
        if (commit !== point.commit && git(path, "merge-base", "--", point.commit, commit) !== point.commit) {
            return {action: "blocked", reason: "Target commit is outside the current branch"};
        }
        return {action: "backfill_only", evidence: {commit: point.commit}};
    }
    if (commit !== point.commit) {
        return {action: "blocked", reason: "Local HEAD differs from the target commit"};
    }
    const ref = `refs/heads/${branch}`;
    const remote = git(path, "ls-remote", "--refs", "--", point.remote, ref);
    if (remote !== `${commit}\t${ref}`) {
        if (point.kind === "push") {
            const tip = point.pendingTip;
            const pending = tip ? remote === `${tip}\t${ref}` && git(path, "merge-base", "--", tip, commit) === tip : !remote;
            if (pending && authorized?.canPush()) {
                return continueStep(job, runs, authorized, tree, "push", {commit, remote: point.remote});
            }
        }
        return {action: "blocked", reason: "Remote branch differs from the target commit"};
    }
    const pushed = {commit, remote: point.remote, ref};
    if (point.kind === "push") {
        return {action: "backfill_only", evidence: pushed};
    }
    if (point.kind !== "pr" && point.kind !== "ledger") {
        return continueStep(job, runs, authorized, tree, point.kind, pushed);
    }
    const url = await point.queryOpenPr(branch);
    if (url && typeof url !== "string") {
        return continueStep(job, runs, authorized, tree, "update_pr", {...pushed, url: url.update});
    }
    if (url === null && point.kind === "pr") {
        return continueStep(job, runs, authorized, tree, "pr", pushed);
    }
    if (!url?.trim()) {
        return {action: "blocked", reason: "Missing open PR URL"};
    }
    return {action: "backfill_only", evidence: {...pushed, url}};
}

/**
 * 按原批号找出阶段交接中尚未完成的一步
 * @param stateRoot 状态根目录
 * @param project 当前项目编号
 * @param point 阶段回执
 */
export function pendingPhaseStep(stateRoot: string, project: string, point: Extract<Checkpoint, {kind: "phase"}>) {
    const row = withParaxDbReadOnly(stateRoot, db => planPhaseRun(db, project, point.planId, point.phase, point.runId));
    if (!row) {
        return "missing_plan";
    }
    if (!row.commit_sha) {
        return "phase";
    }
    if (point.phase !== "plan-review" && point.readBack !== true) {
        return "phase_readback";
    }
    if (point.phase === "plan-case-review" && point.publicationCommit !== row.commit_sha) {
        return "phase_commit";
    }
}

/**
 * 先核实占槽进程，再按停点决定等待、补账或续接
 * @param input 任务定位、原停点、探活接口和本次续接授权
 */
export async function reconcileJob(input: {
    stateRoot: string; batchId: string; jobId: string; checkpoint: Checkpoint;
    isAlive: ProcessLivenessProbe; authorized?: Continuation; testedPatch?: string;
}): Promise<RecoveryResult> {
    const {stateRoot, batchId, jobId, checkpoint: point, isAlive, authorized} = input;
    try {
        const batch = readBatchSnapshot(stateRoot, batchId);
        const job = batch?.jobs.find(item => item.id === jobId);
        if (!batch || !job) {
            return {action: "blocked", reason: "Missing job context"};
        }
        const runs = batch.runs.filter(item => item.job_id === jobId);
        const processResult = reconcileProcess(stateRoot, job, runs.at(-1), isAlive);
        if (processResult) {
            return processResult;
        }
        if (point.kind === "gate") {
            const draft = readFileSync(point.draftPath, "utf8");
            parsePlan(draft);
            const changed = draft !== point.draft;
            if (changed || point.approvedVersion !== point.version) {
                return {action: "gate_pending", version: point.version + Number(changed), draft};
            }
            return {action: "backfill_only", evidence: {approvedVersion: point.approvedVersion}};
        }
        if (job.status === JOB_STATUS.GATE_PENDING || job.status === JOB_STATUS.MERGE_PENDING
            || job.status === JOB_STATUS.FAILED || job.status === JOB_STATUS.CANCELLED) {
            return {action: "blocked", reason: `Job is ${job.status}`};
        }
        const project = job.project_id;
        if (point.kind === "phase") {
            const pending = pendingPhaseStep(stateRoot, project, point);
            if (pending === "missing_plan") {
                return {action: "blocked", reason: "Missing phase Plan"};
            }
            if (!pending) {
                return {action: "backfill_only", evidence: {phaseRunId: point.runId}};
            }
            return await continueStep(job, runs, authorized, checkout(job), pending, {
                planId: point.planId, phase: point.phase, runId: point.runId,
            });
        }
        if (point.kind === "qa") {
            const row = withParaxDbReadOnly(stateRoot, db => qaProject(db, project));
            if (!row) {
                return {action: "blocked", reason: "Missing QA project"};
            }
            const run = readQaRun(join(projectStateDir(stateRoot, row.slug), QA_RUNS_DIR, point.runId));
            if (run.owner !== job.skill_name) {
                return {action: "blocked", reason: "QA owner mismatch"};
            }
            const {planPath} = JSON.parse(job.result_summary_json ?? "{}");
            if (run.createdAt < job.created_at || (planPath && run.plan?.path !== planPath)) {
                return {action: "blocked", reason: "QA run does not match this job or Plan"};
            }
            const openIssues = run.issues.filter(issue => issue.disposition === "open").map(issue => issue.id);
            const evidence = {runId: run.runId, state: run.state, overall: run.overall, openIssues};
            if (run.state === "finalized") {
                return openIssues.length ? {action: "blocked", reason: "Open QA issues", evidence}
                    : {action: "backfill_only", evidence};
            }
            const qaTree = checkout(job, run, authorized?.confirmedRepair);
            return await continueStep(job, runs, authorized, qaTree, "qa", evidence);
        }
        const tree = checkout(job);
        if (point.kind === "implement") {
            const cwd = point.cwd ?? ".";
            const test = withParaxDbReadOnly(stateRoot, db => latestTest(db, project, tree.branch, cwd, point.label));
            // 带补丁且本目录有本轮记录时，由补账流程核对测试、提交差异和摘要
            if (test && test.created_at >= job.created_at && (input.testedPatch || (test.command === point.command
                && !test.is_redacted && test.commit_sha === tree.commit && test.is_dirty === 0 && test.exit_code === 0))) {
                return {action: "backfill_only", evidence: {tree, testId: test.id}};
            }
            return await continueStep(job, runs, authorized, tree, "unit_tests", {cwd, label: point.label, command: point.command});
        }
        return await reconcileDelivery(job, runs, authorized, tree, point);
    } catch (error) {
        return {action: "blocked", reason: (error as Error).message};
    }
}
