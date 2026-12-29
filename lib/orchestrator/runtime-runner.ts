/**
 * @fileoverview 调度单路受管任务，按实盘回执交接主步、外审和中断恢复
 */
import {execFileSync} from "node:child_process";
import {existsSync, readFileSync, realpathSync, statSync} from "node:fs";
import {basename, join} from "node:path";
import {parseArgs} from "node:util";
import {getHostConfig} from "../../hosts";
import {resolveExternalRoute} from "../agents/routes";
import {AGENT_NAMES} from "../agents/driver";
import {
    findProject, projectStateDir, utcNow, withParaxDb, withParaxDbReadOnly,
    withSqliteBusyRetry, withTransaction, type JobRow, type JobRunRow,
} from "../db";
import {normalizeGitRemote} from "../git-repo";
import {filterByScope, readActive} from "../services/decision-log";
import {projectPlanRef, readPlanRow, storedSnapshot} from "../services/plan";
import {deriveProjectIdentity, deriveSlug, ensureJobProject, paraxStateRoot, readUserConfig} from "../config/settings";
import {SUPERVISED_JOB_ID_ENV} from "../recovery/recovery";
import {
    checkQaRunSnapshot, QA_NOT_APPLICABLE, QA_PLAN_INPUTS_UNAVAILABLE, QA_RUNS_DIR, QA_UNVERIFIED, QA_WORKTREE_CHANGED,
    qaSourceCommit, qaSourceDirty, readQaRun, type QaRun,
} from "../services/qa";
import {GUARD_EVENT} from "./mode-guard";
import {checkManagedReceipt, type ManagedEvent} from "./mode-autopilot";
import {guidedNext, guidedReady, guidedSkill, planContext, type GuidedState} from "./mode-guided";
import {reclaimDeadSlots} from "./runtime-slots";
import {hasQaReview, latestJobReview, latestTest, planPhaseRun, shipQaStats} from "./runtime-evidence";
import {closeBatchPanesIfSettled, MONITOR_NESTED_ENV, openLogViewer, openMonitorIfEnabled} from "./monitor-tmux";
import {decideShipQaReuse, qaPlanInputs, type ShipQaDecision} from "./runtime-qa-reuse";
import {pendingPhaseStep, reconcileJob, type Checkpoint as Point, type Continuation} from "./runtime-recovery";
import {
    isProcessAlive, readLogTail, readonlyCommand, runSupervised, terminateProcessTree,
    type SupervisedResult as Call,
} from "./runtime-process";
import {
    claimJobForRun, claimJobLedger, completeJobAndEnqueueNext, countActiveJobRuns, createJobBatch, enqueueRecoveredJob,
    findJob, finishJobRun, hasOpenRun, isJobBlocked, isRunOpen, listJobRuns, listProjectJobs, markJobRunRunning,
    readBatchSnapshot, replaceJobSummary, transitionJobStatus, updateJobBranch,
} from "./runtime-store";
import {
    JOB_SKILLS, JOB_STATUS, RUN_STATUS, TERMINATE_GRACE_MS, TRANSIENT_FAILURE_PATTERN, type JobSkill, type RunKind,
} from "./runtime-types";

/**
 * 按当前工作目录定位编排任务的状态和附件
 */
export function runtimeContext() {
    const stateRoot = paraxStateRoot();
    const identity = deriveProjectIdentity();
    return {stateRoot, ...identity, directory: projectStateDir(stateRoot, identity.slug)};
}

export type RuntimeContext = ReturnType<typeof runtimeContext>;
type PlatformRow = {
    title: string;
    source_branch?: string; target_branch?: string; source_project_id?: number; target_project_id?: number;
    headRefName?: string; baseRefName?: string; isCrossRepository?: boolean;
    headRepositoryOwner?: {login: string}; headRepository?: {name: string};
    web_url?: string; url?: string; sha?: string; headRefOid?: string; description?: string; body?: string;
};
type SaveTarget = typeof JOB_STATUS.GATE_PENDING | typeof JOB_STATUS.BLOCKED | typeof JOB_STATUS.COMPLETED;
type LaunchResult = {run: JobRunRow; call: Call; resumeSessionId?: string} | "full" | "conflict" | "blocked";

// 主步在执行有外部影响的操作前保存停点，批准和进程归属由父控掌握
interface Receipt {
    checkpoint?: Point & {remote?: string};
    gate?: string;
    ui?: boolean;
    events?: ManagedEvent[];
    reviewPath?: string;
    requireSameThread?: boolean;
    base?: string;
    policyBase?: string;
    platform?: "github" | "gitlab";
    targetRepo?: string;
    sourceRepo?: string;
    sourceProjectId?: number;
    testedPatch?: string;
    verificationSummary?: string;
    docsDone?: boolean;
    title?: string;
    body?: string;
    planPath?: string;
    confirmedRepair?: Continuation["confirmedRepair"];
    targetRevision?: string | null;
    ledger?: Record<string, unknown>;
}
interface State extends GuidedState, Pick<
    Partial<Call>,
    "pid" | "processGroupId" | "stdoutPath" | "stderrPath" | "escapedDescendants"
> {
    supervisorPid?: number;
    qaBase?: string;
    reviewSessionId?: string;
    stepSessionId?: string;
    gateVersion?: number;
    ledgerPid?: number;
    qaUnverified?: number;
    retryUsed?: boolean;
    approvedDecisions?: string[];
    receiptPath?: string;
    eventRun?: string;
    receipt?: Receipt;
    reviewLog?: string;
    priorReviewId?: string;
    reason?: string;
    evidence?: object;
    qa?: ShipQaDecision;
    url?: string;
}

/**
 * 读取父控保存的本步回执
 * @param job 当前任务
 */
function summary(job: JobRow): State {
    return JSON.parse(job.result_summary_json ?? "{}");
}

/**
 * 在任务原目录执行只读查询
 * @param cwd 工作树
 * @param command 命令
 * @param args 参数
 */
function query(cwd: string, command: string, ...args: string[]) {
    return execFileSync(command, args, {cwd, encoding: "utf8", stdio: "pipe"}).trim();
}

/**
 * 读取指定批次或当前项目最近一批的进度及日志尾部
 * @param ctx 本次调度的项目和状态目录
 * @param id 批次标识
 */
async function snapshot(ctx: RuntimeContext, id?: string) {
    const {stateRoot, slug} = ctx;
    const project = withParaxDbReadOnly(stateRoot, db => findProject(db, slug), "snapshot");
    const batch = id ?? (project && listProjectJobs(stateRoot, project.id).at(-1)?.batch_id);
    const data = batch && readBatchSnapshot(stateRoot, batch);
    const active = countActiveJobRuns(stateRoot);
    if (!data || !project || data.jobs.some(job => job.project_id !== project.id)) {
        return {active, jobs: [], runs: []};
    }
    const last = summary(data.jobs.at(-1)!);
    const tails = await Promise.all([readLogTail(last.stdoutPath), readLogTail(last.stderrPath)]);
    return {active, ...data, stdoutTail: tails[0], stderrTail: tails[1]};
}

/**
 * 按任务或批次定位原项目的停点
 * @param ctx 本次调度的项目和状态目录
 * @param id 任务或批次标识
 */
function locate(ctx: RuntimeContext, id: string) {
    const {stateRoot, slug} = ctx;
    const job = findJob(stateRoot, id) ?? readBatchSnapshot(stateRoot, id)?.jobs.at(-1);
    if (!job || job.project_id !== withParaxDbReadOnly(stateRoot, db => findProject(db, slug)?.id, "snapshot")) {
        throw new Error(`Unknown job or batch: ${id}`);
    }
    return job;
}

/**
 * 只读取本任务已有的明确用户决定
 * @param ctx 本次调度的项目和状态目录
 * @param job 原任务
 * @param decision 带版本或准确对象的决定
 */
function approved(ctx: RuntimeContext, job: JobRow, decision: string) {
    const {stateRoot, slug} = ctx;
    return filterByScope(readActive(stateRoot, slug), {branch: job.worktree_branch ?? undefined})
        .some(item => item.source === "user" && item.session === job.id && item.decision === decision);
}

/**
 * 按目标仓、来源分支和待交付提交回读开放条目
 * @param job 原交付任务
 * @param point 推送或交付停点
 * @param state 交付时选定的平台、基线和正文
 */
function platform(job: JobRow, point: Point, state: State): Point {
    if (point.kind !== "pr" && point.kind !== "ledger") {
        return point;
    }
    return {...point, queryOpenPr: async branch => {
        const {base, platform: provider, title, body, sourceRepo, targetRepo, sourceProjectId} = state.receipt!;
        if (!base || !title || !body || (provider !== "github" && provider !== "gitlab")) {
            throw new Error("Missing delivery context");
        }
        const cwd = job.worktree_path!;
        const source = sourceRepo ?? normalizeGitRemote(query(cwd, "git", "remote", "get-url", point.remote));
        const repo = targetRepo ?? source;
        const fork = source !== repo;
        const gitlab = provider === "gitlab";
        const rows: PlatformRow[] = JSON.parse(gitlab
            ? query(cwd, "glab", "mr", "list", "--repo", repo, "--source-branch", branch, "--target-branch", base, "--output", "json")
            : query(cwd, "gh", "pr", "list", "--repo", repo, "--state", "open", "--head", branch, "--base", base,
                "--json", "url,headRefName,baseRefName,headRefOid,isCrossRepository,headRepositoryOwner,headRepository,title,body"));
        if (gitlab && fork && !sourceProjectId) {
            throw new Error("Missing GitLab source project");
        }
        const row = rows.find(pr => {
            if (gitlab) {
                return pr.source_branch === branch && pr.target_branch === base
                    && pr.source_project_id === (fork ? sourceProjectId : pr.target_project_id);
            }
            return pr.headRefName === branch && pr.baseRefName === base && pr.isCrossRepository === fork
                && (!fork || source.endsWith(`/${pr.headRepositoryOwner?.login}/${pr.headRepository?.name}`));
        });
        if (!row) {
            if (point.pendingUpdate || state.url) {
                throw new Error("Missing existing open PR");
            }
            return null;
        }
        const url = gitlab ? row.web_url : row.url;
        if ((gitlab ? row.sha : row.headRefOid) !== point.commit || !url || !/^https?:\/\//.test(url)
            || (state.url && state.url !== url)) {
            throw new Error("Open PR does not match the target commit or URL");
        }
        state.url = url;
        if (row.title !== title || (gitlab ? row.description : row.body) !== body) {
            if (point.kind === "pr" && point.pendingUpdate && point.url === url) {
                return {update: url};
            }
            throw new Error("Open PR title or body still needs updating");
        }
        return url;
    }};
}

/**
 * 在已选方案内查本轮分支的最新评审
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前步骤
 * @param state 本步选定的方案
 */
function latestReview(ctx: RuntimeContext, job: JobRow, state: State) {
    const {stateRoot, slug} = ctx;
    const plan = state.planPath ? projectPlanRef(state.planPath, slug)!.planKey : null;
    return withParaxDbReadOnly(stateRoot, db => latestJobReview(db, job, plan, null));
}

/**
 * 取出属于本步、当前提交和指定方案的有效评审
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前评审任务
 * @param state 本步交接材料
 */
function cleanReview(ctx: RuntimeContext, job: JobRow, state: State) {
    const row = latestReview(ctx, job, state);
    if (row?.status === "clean" && row.id !== state.priorReviewId
        && row.commit_sha === query(job.worktree_path!, "git", "rev-parse", "--short", "HEAD")) {
        return row;
    }
}

/**
 * 判断主步是否已在最新外审交接后发布评审记录
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前任务
 * @param state 外审交接上下文
 */
function reviewPublished(ctx: RuntimeContext, job: JobRow, state: State) {
    if (job.skill_name !== "review" || !state.reviewLog) {
        return false;
    }
    const row = latestReview(ctx, job, state);
    return row && row.id !== state.priorReviewId;
}

/**
 * 回读同轮封存结果，不把普通 QA 当成交付验证
 * @param ctx 本次调度的项目和状态目录
 * @param job 交付任务
 * @param state 本轮交付输入
 */
function checkShipQa(ctx: RuntimeContext, job: JobRow, state: State) {
    const {stateRoot, slug} = ctx;
    const receipt = state.receipt!;
    const selected = state.qa && "runId" in state.qa ? state.qa.runId : receipt.ledger?.qa_run_id;
    const id = receipt.checkpoint?.kind === "qa" ? receipt.checkpoint.runId : selected;
    const sameRoundRunId = typeof id === "string" && id !== "none" ? id : null;
    const needsCurrent = receipt.checkpoint?.kind !== "ledger";
    const result = decideShipQaReuse({stateRoot, slug, repoRoot: job.worktree_path!, planPath: state.planPath ?? null,
        sameRoundRunId, targetRevision: receipt.targetRevision ?? null, needsCurrent});
    if (result.action === "stop_error") {
        throw new Error(result.error);
    }
    if (result.action === "exempt_no_run" && sameRoundRunId) {
        throw new Error("Unexpected Ship QA without an applicable Plan CASE");
    }
    state.qa = result;
    if (result.action === "exempt_no_run") {
        return result;
    }
    // 仅投影复用决策未携带的本轮归属和终态计数
    const stats = withParaxDbReadOnly(stateRoot, db => shipQaStats(db, job, result.runId));
    if (!stats) {
        throw new Error("Ship QA is from another round");
    }
    state.qaUnverified = stats.unverified;
    if (result.action === "start_readonly_run" && result.reasons.includes("Current target revision is unknown")) {
        throw new Error("Current Ship QA target or inputs unresolved");
    }
    if (result.action === "reuse" && result.overall === "FAIL" && !approved(ctx, job, `Disclose QA failure ${result.runId}`)) {
        throw new Error("Ship QA failure needs a user decision");
    }
    return result;
}

/**
 * 用原回执认领独立写入器的补账权，避免重复追加
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前任务
 * @param state 已核实的回执
 */
function claimLedger(ctx: RuntimeContext, job: JobRow, state: State) {
    const current = locate(ctx, job.id);
    const owner = summary(current).ledgerPid;
    if ((owner && isProcessAlive(owner)) || current.status === JOB_STATUS.COMPLETED || current.status === JOB_STATUS.CANCELLED
        || (current.status === JOB_STATUS.BLOCKED && job.status !== JOB_STATUS.BLOCKED)) {
        throw new Error("Ledger ownership changed");
    }
    const claimed = withParaxDb(ctx.stateRoot, db => withTransaction(db, () =>
        claimJobLedger(db, current, JSON.stringify({...state, ledgerPid: process.pid}))));
    if (claimed !== 1) {
        throw new Error("Ledger ownership changed");
    }
}

/**
 * 使用正式评审入口保存本轮记录
 * @param cwd 原工作树
 * @param input 业务记录
 */
function writeLedger(cwd: string, input: object) {
    execFileSync(process.execPath, [join(import.meta.dir, "../../bin/parax-review-log.ts"), "write"],
        {cwd, input: JSON.stringify(input), stdio: "pipe"});
}

/**
 * 补齐已封存的普通验证记录，保留原始当前性结论
 * @param ctx 本次调度的项目和状态目录
 * @param job 验证任务
 * @param state 步骤回执
 * @param run 本轮封存结果
 */
function recordQa(ctx: RuntimeContext, job: JobRow, state: State, run: QaRun) {
    const {stateRoot, slug} = ctx;
    claimLedger(ctx, job, state);
    const exists = withParaxDbReadOnly(stateRoot, db => hasQaReview(db, job, run.runId));
    const cwd = job.worktree_path!;
    const inputs = run.plan && qaPlanInputs(stateRoot, slug, run.plan.path);
    const {current, reasons} = checkQaRunSnapshot(run, {repoRoot: cwd, casePath: inputs?.casePath ?? null,
        designPaths: inputs?.designPaths ?? [], commit: run.source.commit, dirty: false, targetRevision: state.receipt?.targetRevision ?? null});
    if (exists) {
        return reasons;
    }
    const unverified = run.executions.filter(item => item.required && item.terminal && item.status === QA_UNVERIFIED).length;
    let status = "unverified";
    if (run.overall === "PASS") {
        status = "clean";
    } else if (run.overall === "FAIL") {
        status = "issues";
    }
    writeLedger(cwd, {type: "qa", owner: "qa", run_id: run.runId, qa_result: run.overall, plan: run.plan?.basename,
        status, unverified, current});
    return reasons;
}

/**
 * 平台核实后沿原账本入口补记，保留失败时取得的地址
 * @param ctx 本次调度的项目和状态目录
 * @param job 交付任务
 * @param state 已核实的交付回执
 */
function recordShip(ctx: RuntimeContext, job: JobRow, state: State) {
    const {stateRoot, slug} = ctx;
    const cwd = job.worktree_path!;
    const key = state.planPath ? projectPlanRef(state.planPath, slug)!.planKey : "none";
    const ledger = state.receipt?.ledger;
    if (!ledger) {
        throw new Error("Missing Ship ledger inputs");
    }
    const qa = checkShipQa(ctx, job, state);
    const exempt = qa.action === "exempt_no_run";
    const runId = exempt ? "none" : qa.runId;
    claimLedger(ctx, job, state);
    const old = withParaxDbReadOnly(stateRoot, db => latestJobReview(db, job, key, runId));
    if (old?.status === "shipped" && old.commit_sha === query(cwd, "git", "rev-parse", "--short", "HEAD")) {
        return;
    }
    const input = {...ledger, type: "ship", status: "shipped", plan: key, qa_run_id: runId,
        qa_result: exempt ? QA_NOT_APPLICABLE : qa.overall, qa_unverified: exempt ? 0 : state.qaUnverified};
    writeLedger(cwd, input);
}

/**
 * 沿用用户已确认的切支，拒绝在未知工作树重新派发
 * @param job 原任务
 */
export function currentBranch(job: JobRow) {
    const cwd = job.worktree_path!;
    if (realpathSync(cwd) !== realpathSync(query(cwd, "git", "rev-parse", "--show-toplevel"))) {
        throw new Error("Worktree changed");
    }
    const branch = query(cwd, "git", "symbolic-ref", "--short", "HEAD");
    if (branch !== job.worktree_branch) {
        if (!["implement", "ship"].includes(job.skill_name) || !approved(runtimeContext(), job, `Switch to ${branch}`)) {
            throw new Error("Worktree branch changed");
        }
        const updated = utcNow();
        if (withParaxDb(paraxStateRoot(), db => withTransaction(db, () => updateJobBranch(db, job, branch, updated))) !== 1) {
            throw new Error("Job state changed");
        }
        job.worktree_branch = branch;
        job.updated_at = updated;
    }
    return branch;
}

/**
 * 校验实施回执并保留交给评审的摘要原文
 * @param value 写工提交的验证摘要
 */
export function requireVerificationSummary(value: unknown): string {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error("Missing implementation verification summary");
    }
    return value;
}

/**
 * 验收本次业务产物，确定获准的下一步
 * @param ctx 本次调度的项目和状态目录
 * @param job 本步任务
 * @param state 主步交回的产物定位信息
 * @param resuming 恢复实施时只验收已提交的改动
 */
async function verify(ctx: RuntimeContext, job: JobRow, state: State, resuming = false): Promise<JobSkill | undefined> {
    const {stateRoot, slug, directory} = ctx;
    const cwd = job.worktree_path!;
    const receipt = state.receipt;
    const point = receipt?.checkpoint;
    const guided = job.workflow_mode === "guided";
    const branch = currentBranch(job);
    const skill = job.skill_name;
    if (skill === "plan") {
        const key = state.receipt?.planPath && projectPlanRef(state.receipt.planPath, slug)?.planKey;
        const plan = key && readPlanRow(stateRoot, slug, key);
        if (!plan || plan.branch !== branch || plan.created_at < job.created_at) {
            throw new Error("Missing published Plan");
        }
        state.planPath = storedSnapshot(slug, plan).planPath;
    } else if (skill.startsWith("plan-")) {
        if (skill === "plan-design-review" && !point && receipt?.ui === false) {
            return;
        }
        const pending = point?.kind === "phase" && point.phase === skill
            ? pendingPhaseStep(stateRoot, job.project_id, point) : "phase";
        if (pending) {
            throw new Error(pending === "phase" || pending === "missing_plan" ? "Missing published phase batch" : `Pending ${pending}`);
        }
    } else if (skill === "implement") {
        const test = point?.kind === "implement"
            && withParaxDbReadOnly(stateRoot, db => latestTest(db, job.project_id, branch, point.cwd ?? ".", point.label));
        if (!test || test.created_at < job.created_at || !test.commit_sha || test.exit_code !== 0 || test.is_redacted
            || test.command !== point.command || test.is_dirty === null) {
            throw new Error("Missing current unit test evidence");
        }
        const head = qaSourceCommit(cwd);
        const dirty = qaSourceDirty(cwd);
        if (test.is_dirty) {
            const patch = state.receipt?.testedPatch;
            const before = test.commit_sha;
            if (!patch || statSync(patch).mtimeMs > Date.parse(test.created_at) + 1
                || (dirty && (resuming || job.workflow_mode !== "standard" || head !== before || query(cwd, "git", "ls-files", "--others", "--exclude-standard")))
                || (!dirty && (head === before || query(cwd, "git", "rev-parse", "HEAD^") !== before))) {
                throw new Error("Missing tested changes");
            }
            const actual = execFileSync("git", ["diff", "--binary", before, ...dirty ? [] : [head]], {cwd, stdio: "pipe"});
            if (!actual.length || !actual.equals(readFileSync(patch))) {
                throw new Error("Work changed after unit tests");
            }
        } else if (dirty || test.commit_sha !== head) {
            throw new Error("Missing current unit test evidence");
        }
        state.evidence = {testId: test.id, cwd: test.cwd, command: test.command, exitCode: test.exit_code,
            summary: requireVerificationSummary(receipt?.verificationSummary), logPath: test.log_rel_path && join(directory, test.log_rel_path)};
        return guided ? guidedNext(skill) : undefined;
    } else if (skill === "review") {
        const row = cleanReview(ctx, job, state);
        if (!row) {
            throw new Error("Missing clean review of this revision");
        }
        state.evidence = {reviewId: row.id};
        return guided ? guidedNext(skill) : undefined;
    } else if (skill === "qa") {
        if (point?.kind !== "qa") {
            throw new Error("Missing QA run");
        }
        const run = readQaRun(join(directory, QA_RUNS_DIR, point.runId));
        if (run.owner !== "qa" || run.state !== "finalized" || run.createdAt < job.created_at
            || (state.planPath && run.plan?.path !== state.planPath)
            || run.source.commit !== qaSourceCommit(cwd) || qaSourceDirty(cwd)) {
            throw new Error("QA not cleared");
        }
        state.evidence = {runId: run.runId, overall: run.overall};
        const reasons = recordQa(ctx, job, state, run);
        // 提交前的复测会留下脏树记录，已提交的修复须回到评审
        const repaired = job.workflow_mode !== "standard" && state.qaBase && state.qaBase !== run.source.commit
            && run.commits.some(item => item.commit === run.source.commit && run.issues.some(issue => issue.id === item.issueId
                && issue.disposition === "fixed" && run.executions.some(step => step.id === issue.executionId && !step.terminal)));
        if (run.overall !== "PASS" || run.issues.some(issue => issue.disposition === "open")
            || reasons.some(reason => reason !== QA_PLAN_INPUTS_UNAVAILABLE
                && !(repaired && reason === QA_WORKTREE_CHANGED))) {
            throw new Error("QA not cleared");
        }
        if (!guided) {
            return;
        }
        return guidedNext(skill, run, state.qaBase);
    } else if (skill === "ship") {
        if (!receipt || (point?.kind !== "pr" && point?.kind !== "ledger")) {
            throw new Error("Missing PR checkpoint");
        }
        const ref = `refs/heads/${branch}`;
        if (point.commit !== qaSourceCommit(cwd) || qaSourceDirty(cwd)
            || query(cwd, "git", "ls-remote", "--refs", "--", point.remote, ref) !== `${point.commit}\t${ref}`) {
            throw new Error("Remote or checkout differs from delivery");
        }
        const url = await point.queryOpenPr(branch);
        if (typeof url !== "string") {
            throw new Error("Missing open PR");
        }
        receipt.checkpoint = {...point, kind: "ledger"};
        recordShip(ctx, job, state);
    }
}

/**
 * 把业务输入、断点和可写回执位置交给主步，外审只读待审材料
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前任务
 * @param state 已存档的步骤上下文
 * @param kind 本次调用种类
 * @param handoff 失效线程的交接包
 */
function instruction(ctx: RuntimeContext, job: JobRow, state: State, kind: RunKind, handoff?: object) {
    if (kind === "review") {
        return `Read the review prompt at the path below and answer its questions with evidence. Read only. No writes or commands.\n${state.receipt!.reviewPath}`;
    }
    const {stateRoot, slug} = ctx;
    const planId = state.planPath && readPlanRow(stateRoot, slug, projectPlanRef(state.planPath, slug)!.planKey).id;
    const context = {jobId: job.id, skill: job.skill_name, assignment: job.assignment, plan: state.planPath, planId,
        checkpoint: state.receipt?.checkpoint, batches: state.batches, verification: state.verification,
        approvedDecisions: state.approvedDecisions, gateVersion: state.gateVersion, receipt: state.receipt,
        reviewLog: state.reviewLog, qa: state.qa, handoff, receiptPath: state.receiptPath};
    return [
        JSON.stringify(context),
        `Execute only ${getHostConfig(job.agent_code).skillPrefix}${job.skill_name} under the existing authorizations. `
            + (job.skill_name === "ship" ? "Never merge a PR/MR or merge into the base branch, force push or release."
                : "Never merge, force push or release."),
        "After user confirmation and before switching branches, record 'Switch to <branch>' on the original branch with source: user and session: <jobId>.",
        "Save a JSON object at receiptPath before side effects and at exit."
            + " Return a native final answer. Stop for human decisions: {gate:question}.",
        "For a Plan draft gate use {checkpoint:{kind:'gate',draftPath}}. Never approve."
            + " For external review save {reviewPath:absolutePath} and exit; after review consume reviewLog and report only new events."
            + " Set requireSameThread only for a mandatory follow-up.",
        "For a design review without UI resolve any existing approved mockups first, then return {ui:false} without a phase batch or checkpoint.",
        "Use {checkpoint:{kind,...}}: phase needs planId/phase/runId; implement needs the unit label/command from parax-evidence"
            + " and checkpoint.cwd for a subdirectory (relative to the repository root, e.g. packages/web, default '.');"
            + " qa needs runId. Publish Plan and review via the normal writers and save the exact published planPath.",
        "For design, case and engineering phases, retain the input and runId; resume a published batch by ID without republishing."
            + " Set checkpoint.readBack=true only after strict readback. For case include checkpoint.publicationCommit from independent publication-time evidence.",
        "Implement: use the supplied batches and include a nonblank verificationSummary string with key results, coverage and unfinished work for Review.",
        "QA: include the current top-level targetRevision, or null if unknown.",
        "For an authorized QA repair, save top-level confirmedRepair: {runId, executionId, state:'pending', staged, unstaged, newFiles}"
            + " while edits are pending. Use the superseded FAIL ID, exact git diff --binary --cached and git diff --binary output"
            + " without the final newline, and a map of untracked paths to contents. On withdrawal save {runId, executionId, state:'withdrawn'}."
            + " Clear confirmedRepair after recording the repair commit.",
        "For tests before commit, save git diff --binary HEAD to a private file before testing"
            + " and pass its absolute testedPatch path. Include new files in the tested diff.",
        "For forks, pass host/owner/repo as targetRepo and sourceRepo, plus GitLab sourceProjectId.",
        "Ship: include frozen planPath, Step 1 platform (github/gitlab), base and targetRevision."
            + " Before commit/push/pr record kind, commit, remote name and exact title/body when ready. Leave Step 20 to the parent.",
        "For an authorized, unattempted fast-forward save checkpoint.pendingTip with the original remote tip"
            + " and policyBase with Step 17 status.base, separate from the PR base."
            + " Recovery requires an existing user decision 'Push <commit> to <remote>/<branch>'. Never grant it."
            + " Recheck Step 17 before an ordinary push.",
        "After verified push resume documentation, then mark docsDone and assemble pr_body. Never replay a verified push."
            + " Keep the existing PR URL in checkpoint.url. Set checkpoint.pendingUpdate=true only before its first update."
            + " Update that PR, never recreate it."
            + " Remove pendingTip or pendingUpdate from the saved checkpoint before attempting the corresponding write.",
        "Before PR, exit with a qa checkpoint after applicable read-only owner=ship QA. On start_readonly_run create a new read-only run."
            + " On reuse proceed to delivery without repeating QA. Save ledger inputs including qa_run_id.",
    ].join("\n");
}

/**
 * 在写锁内补记中断，保留其他认领方已结清的调用
 * @param run 清理进程前读到的调用
 */
function interruptIfOpen(run: JobRunRow) {
    withParaxDb(paraxStateRoot(), db => withTransaction(db, () => {
        if (isRunOpen(db, run.id)) {
            finishJobRun(db, run, {status: RUN_STATUS.INTERRUPTED, exit_code: null});
        }
    }));
}

/**
 * 停派后只回收当前调用，父控仍在时由它排空日志并写实际退出码
 * @param ctx 本次调度的项目和状态目录
 * @param job 要停止的任务
 */
async function stop(ctx: RuntimeContext, job: JobRow) {
    const {stateRoot} = ctx;
    withParaxDb(stateRoot, db => withTransaction(db, () => {
        const current = findJob(db, job.id)!;
        const text = JSON.stringify({...summary(current), reason: "Stopped"});
        if (current.status === JOB_STATUS.BLOCKED) {
            replaceJobSummary(db, current, text);
        } else {
            transitionJobStatus(db, job.id, current.status, JOB_STATUS.BLOCKED, text);
        }
    }));
    const last = listJobRuns(stateRoot, job.id).at(-1);
    const {pid, processGroupId} = summary(locate(ctx, job.id));
    if (last?.status === RUN_STATUS.RUNNING && pid) {
        const {escapedDescendants} = await terminateProcessTree(pid, processGroupId, TERMINATE_GRACE_MS, `${SUPERVISED_JOB_ID_ENV}=${job.id}`);
        if (escapedDescendants.length || isProcessAlive(pid, processGroupId)) {
            const stopped = locate(ctx, job.id);
            save(stopped, {...summary(stopped), escapedDescendants, reason: "Supervised descendants still active"}, JOB_STATUS.BLOCKED);
            if (isProcessAlive(pid, processGroupId)) {
                throw new Error("Supervised process still active");
            }
        }
        // 给原监督器留出双流排空时间，原监督器已退时补记中断
        const deadline = Date.now() + 2100;
        while (Date.now() < deadline) {
            const current = listJobRuns(stateRoot, job.id).at(-1);
            if (current?.id !== last.id || current.status !== RUN_STATUS.RUNNING) {
                break;
            }
            await Bun.sleep(25);
        }
        interruptIfOpen(last);
    }
}

/**
 * 保存对账结果，同一关口改稿时保持原状态并更新版次
 * @param job 原任务
 * @param state 新回执
 * @param target 对账后的任务状态
 * @param next 已验收停点的后继任务
 */
function save(job: JobRow, state: State, target: SaveTarget, next?: JobSkill) {
    withParaxDb(paraxStateRoot(), db => withTransaction(db, () => {
        const text = JSON.stringify(state);
        let from = job.status;
        if (from === target) {
            replaceJobSummary(db, job, text);
            return;
        }
        if (from === JOB_STATUS.BLOCKED) {
            transitionJobStatus(db, job.id, from, JOB_STATUS.QUEUED);
            from = JOB_STATUS.QUEUED;
        }
        if (from === JOB_STATUS.QUEUED && target === JOB_STATUS.COMPLETED) {
            transitionJobStatus(db, job.id, from, JOB_STATUS.RUNNING);
            from = JOB_STATUS.RUNNING;
        }
        transitionJobStatus(db, job.id, from, target, text);
        if (next) {
            enqueueRecoveredJob(db, job.id, next, planContext(state));
        }
    }));
}

/**
 * 按原任务认领一个槽位，满载或失去认领权时直接返回
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前任务
 * @param state 本步已核实的上下文
 * @param kind 主步或外审
 * @param resumeSessionId 原生精确线程
 * @param handoff 新会话最小交接包
 */
async function launch(ctx: RuntimeContext, job: JobRow, state: State, kind: RunKind,
    resumeSessionId?: string, handoff?: object): Promise<LaunchResult> {
    const {stateRoot, slug, directory} = ctx;
    if (job.skill_name === "qa") {
        state.qaBase ??= qaSourceCommit(job.worktree_path!);
    }
    if (kind === "review" && (readUserConfig()?.external_reviews === "disabled" || !state.receipt?.reviewPath
        || !existsSync(state.receipt.reviewPath))) {
        save(job, {...state, reason: "External review unavailable"}, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    const external = kind === "review" ? resolveExternalRoute(stateRoot, job.agent_code) : null;
    const previous = external && resumeSessionId ? listJobRuns(stateRoot, job.id).findLast(row => row.run_kind === "review") : null;
    const agent = previous?.agent_code ?? external?.target ?? job.agent_code;
    const claim = await withSqliteBusyRetry(() => withParaxDb(stateRoot, db => withTransaction(db, () => {
        const current = findJob(db, job.id)!;
        if (current.status !== job.status || current.updated_at !== job.updated_at || hasOpenRun(db, job.id)) {
            return;
        }
        reclaimDeadSlots(db);
        let from = job.status;
        if (from === (kind === "step" ? JOB_STATUS.RUNNING : JOB_STATUS.REVIEWING)) {
            transitionJobStatus(db, job.id, from, JOB_STATUS.BLOCKED);
            from = JOB_STATUS.BLOCKED;
        }
        if (from === JOB_STATUS.BLOCKED || from === JOB_STATUS.GATE_PENDING) {
            transitionJobStatus(db, job.id, from, JOB_STATUS.QUEUED, JSON.stringify(state));
            from = JOB_STATUS.QUEUED;
        }
        const result = claimJobForRun(db, job.id, from, kind, agent);
        // 主步和外审交接时，满槽会留下上一阶段的执行态
        if (result.status === "full" && from !== JOB_STATUS.QUEUED) {
            transitionJobStatus(db, job.id, from, JOB_STATUS.BLOCKED);
            transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED, JSON.stringify(state));
        }
        return result;
    })));
    if (claim?.status !== "claimed") {
        return claim?.status ?? "conflict";
    }
    const run = claim.run;
    if (!external) {
        state.receiptPath = join(directory, "logs", `${run.id}.json`);
    }
    delete state.reason;
    const controller = new AbortController();
    const gate = new AbortController();
    const timer = !external && setInterval(() => {
        if (state.receiptPath && existsSync(state.receiptPath)) {
            try {
                const receipt: Receipt = JSON.parse(readFileSync(state.receiptPath, "utf8"));
                if (receipt.gate || receipt.checkpoint?.kind === "gate") {
                    gate.abort();
                }
            } catch {
                // 写入中的回执留到下次读取，退出时严格解析
            }
        }
    }, 100);
    let call: Call | undefined;
    try {
        const route = external && agent === external.target ? external : null;
        call = await runSupervised({stateRoot, slug, repoRoot: job.worktree_path!, jobId: job.id, runId: run.id, agent,
            command: external ? readonlyCommand(agent) : undefined, signal: controller.signal, gateSignal: gate.signal, idleMs: 120000,
            modelOverride: external ? route?.model : job.model_override, effortOverride: external ? route?.effort : job.effort_override,
            prompt: instruction(ctx, job, state, kind, handoff), resumeSessionId,
            onStart: owner => {
                Object.assign(state, owner, {supervisorPid: process.pid});
                withParaxDb(stateRoot, db => markJobRunRunning(db, run, JSON.stringify(state)));
                if (findJob(stateRoot, job.id)?.status === JOB_STATUS.BLOCKED) {
                    controller.abort();
                }
                if (kind === "step") {
                    return openLogViewer(job, owner);
                }
            },
        });
        // 先拿到进程退出码，再检查回执，失败调用也要交回关口
        if (kind === "step" && call.pid && call.status !== RUN_STATUS.INTERRUPTED && call.status !== RUN_STATUS.TIMEOUT
            && checkManagedReceipt(stateRoot, job.id)) {
            call.jobStatus = JOB_STATUS.GATE_PENDING;
        }
        return {run, call, resumeSessionId};
    } catch (error) {
        state.reason = (error as Error).message;
        await withSqliteBusyRetry(() => withParaxDb(stateRoot, db => withTransaction(db, () => {
            if (finishJobRun(db, run, {status: RUN_STATUS.FAILED, exit_code: call?.exitCode ?? null,
                result_summary_json: JSON.stringify(state)})) {
                transitionJobStatus(db, job.id, external ? JOB_STATUS.REVIEWING : JOB_STATUS.RUNNING, JOB_STATUS.BLOCKED);
            }
        })));
        // 进程退出后的验收错误交给父控，避免提前登记未验收的回执
        if (call) {
            throw error;
        }
        return "blocked";
    } finally {
        if (timer) {
            clearInterval(timer);
        }
    }
}

/**
 * 按原调用回执核实本阶段的发布批次或无界面交接
 * @param step 待续接的评审步骤
 * @param plan 当前正式方案
 */
export function publishedPhaseRevision(step: JobRow, plan: {id: string; updated_at: string}) {
    const stateRoot = paraxStateRoot();
    const state = summary(step);
    // 停派会刷新任务时间，已归档回执以原主步的结算时间为准
    const finished = !state.receiptPath && listJobRuns(stateRoot, step.id).findLast(item => item.run_kind === "step")?.finished_at;
    const savedAt = state.receiptPath ? statSync(state.receiptPath, {throwIfNoEntry: false})?.mtimeMs : finished && Date.parse(finished);
    if (!savedAt || plan.updated_at < step.created_at || Date.parse(plan.updated_at) > savedAt) {
        return false;
    }
    readReceipt(state, deriveSlug());
    const point = state.receipt?.checkpoint;
    if (step.skill_name === "plan-design-review" && state.receipt?.ui === false && !point) {
        return true;
    }
    return point?.kind === "phase" && point.phase === step.skill_name && point.planId === plan.id
        && !!withParaxDbReadOnly(stateRoot, db => planPhaseRun(db, step.project_id, plan.id, point.phase, point.runId)?.commit_sha);
}

/**
 * 读主步检查点，人工决定只沿用父控保存的原版答复
 * @param ctx 本次调度的项目和状态目录
 * @param state 当前回执
 */
function loadReceipt(ctx: RuntimeContext, state: State) {
    const {stateRoot, slug} = ctx;
    readReceipt(state, slug);
    const point = state.receipt?.checkpoint;
    if (point && "url" in point) {
        state.url ??= point.url;
    }
    if (point?.kind === "phase" && state.planPath
        && readPlanRow(stateRoot, slug, projectPlanRef(state.planPath, slug)!.planKey).id !== point.planId) {
        throw new Error("Selected Plan changed");
    }
}

/**
 * 读取新回执，沿用父控保存的关口版次
 * @param state 当前回执
 * @param slug 当前项目代号
 */
function readReceipt(state: State, slug: string) {
    if (!state.receiptPath || !existsSync(state.receiptPath)) {
        return;
    }
    const receipt: Receipt = JSON.parse(readFileSync(state.receiptPath, "utf8"));
    const previous = state.receipt;
    // 产物读取失败也要交回本次业务事件，原路径留给恢复时重读
    state.eventRun = "events" in receipt ? basename(state.receiptPath, ".json") : undefined;
    state.receipt = {events: receipt.events};
    const point = receipt.checkpoint;
    if (receipt.planPath) {
        if (!projectPlanRef(receipt.planPath, slug) || (state.planPath && receipt.planPath !== state.planPath)) {
            throw new Error("Selected Plan changed");
        }
        state.planPath = receipt.planPath;
    }
    if (point?.kind === "gate") {
        const old = previous?.checkpoint;
        receipt.checkpoint = old?.kind === "gate" && old.draftPath === point.draftPath ? old : {
            kind: "gate", draftPath: point.draftPath,
            draft: readFileSync(point.draftPath, "utf8"), version: (state.gateVersion ?? 0) + 1, approvedVersion: null};
    }
    if (receipt.gate && receipt.gate !== previous?.gate) {
        state.gateVersion = (state.gateVersion ?? 0) + 1;
    }
    if (receipt.reviewPath) {
        delete state.reviewLog;
    }
    state.receipt = receipt;
    delete state.receiptPath;
}

/**
 * 外审续跑会替换回执，受管主步须先把普通决定交给父控
 * @param job 当前任务
 * @param events 外审交接事件
 */
export function hasReviewDecision(job: JobRow, events?: ManagedEvent[]) {
    return (job.workflow_mode === "auto" || job.workflow_mode === "autopilot")
        && events?.some(event => event.type === "decision");
}

/**
 * 先验原生结果和业务产物，再原子结清或交回池中
 * @param ctx 本次调度的项目和状态目录
 * @param job 原任务
 * @param state 本次回执
 * @param run 已认领的调用
 * @param call 原生退出证据
 * @param expected 精确续接时的原线程标识
 */
async function settle(ctx: RuntimeContext, job: JobRow, state: State, run: JobRunRow, call: Call, expected?: string) {
    const {stateRoot} = ctx;
    const isMain = run.run_kind === "step";
    const stage = isMain ? JOB_STATUS.RUNNING : JOB_STATUS.REVIEWING;
    const {pid, processGroupId, stdoutPath, stderrPath, escapedDescendants} = call;
    Object.assign(state, {pid, processGroupId, stdoutPath, stderrPath, escapedDescendants});
    let next: JobSkill | undefined;
    let target: SaveTarget | undefined;
    try {
        if (isMain) {
            loadReceipt(ctx, state);
            if ((call.jobStatus || call.status !== RUN_STATUS.OK) && !escapedDescendants.length && !state.receiptPath
                && state.receipt?.events?.length && (job.skill_name === "implement" || job.skill_name === "ship")) {
                currentBranch(locate(ctx, job.id));
            }
        }
        if (findJob(stateRoot, job.id)?.status === JOB_STATUS.BLOCKED) {
            target = JOB_STATUS.BLOCKED;
            state.reason = "Stopped";
        } else if ((call.status !== RUN_STATUS.OK && !call.jobStatus) || escapedDescendants.length) {
            target = JOB_STATUS.BLOCKED;
            state.reason = escapedDescendants.length ? "Supervised descendants still active" : call.status;
        } else if (call.jobStatus === JOB_STATUS.GATE_PENDING) {
            const breaker = state.receipt?.events?.some(event =>
                event.type === GUARD_EVENT.REPAIR_FAILED || event.type === GUARD_EVENT.CROSS_STAGE_REWORK);
            const waiting = state.receipt?.gate || state.receipt?.checkpoint?.kind === "gate";
            target = breaker && !waiting ? JOB_STATUS.BLOCKED : JOB_STATUS.GATE_PENDING;
        } else if (!isMain) {
            state.reviewLog = stdoutPath;
            if (job.skill_name === "review") {
                // 主步消费外审后发布的记录须晚于这次交接
                state.priorReviewId = latestReview(ctx, job, state)?.id;
            }
        } else if (state.receipt?.gate || state.receipt?.checkpoint?.kind === "gate") {
            target = JOB_STATUS.GATE_PENDING;
        } else if (job.skill_name === "ship" && state.receipt?.checkpoint?.kind === "qa") {
            const prior = state.qa;
            if (state.receiptPath || (prior && "runId" in prior && prior.runId === state.receipt.checkpoint.runId)) {
                target = JOB_STATUS.BLOCKED;
                state.reason = "Missing or repeated Ship QA receipt";
            } else {
                checkShipQa(ctx, job, state);
            }
        } else if (state.receipt?.reviewPath) {
            if (state.receiptPath || !existsSync(state.receipt.reviewPath)) {
                target = JOB_STATUS.BLOCKED;
                state.reason = "External review unavailable";
            } else if (hasReviewDecision(job, state.receipt.events)) {
                target = JOB_STATUS.GATE_PENDING;
            }
        } else {
            if (state.receipt?.checkpoint) {
                state.receipt.checkpoint = platform(job, state.receipt.checkpoint, state);
            }
            const active = locate(ctx, job.id);
            next = await verify(ctx, active, state);
            job.worktree_branch = active.worktree_branch;
            target = JOB_STATUS.COMPLETED;
        }
    } catch (error) {
        target = JOB_STATUS.BLOCKED;
        state.reason = (error as Error).message;
    }
    delete state.supervisorPid;
    if (isMain) {
        state.stepSessionId = expected ?? call.cliSessionId ?? undefined;
    } else {
        state.reviewSessionId = expected ?? call.cliSessionId ?? undefined;
    }
    const receipt = {exit_code: call.exitCode, cli_session_id: call.cliSessionId, reported_model: call.reportedModel,
        reported_effort: call.reportedEffort, result_summary_json: JSON.stringify(state)};
    const owned = await withSqliteBusyRetry(() => withParaxDb(stateRoot, db => withTransaction(db, () => {
        const stopped = isJobBlocked(db, job.id);
        if (stopped && !isRunOpen(db, run.id)) {
            return false;
        }
        if (!stopped && target === JOB_STATUS.COMPLETED) {
            return completeJobAndEnqueueNext(db, run, receipt, next && {skill_name: next, agent_code: job.agent_code,
                assignment: job.assignment, worktree_path: job.worktree_path, worktree_branch: job.worktree_branch,
                execution_mode: "current",
                result_summary_json: planContext(state)});
        }
        const status = stopped ? RUN_STATUS.INTERRUPTED : call.status;
        const current = finishJobRun(db, run, {...receipt, status});
        if (current && target) {
            transitionJobStatus(db, job.id, stage, target);
        }
        return current;
    })));
    if (owned && (next || !target)) {
        const pending = locate(ctx, next ? job.batch_id : job.id);
        if (pending.status === (next ? JOB_STATUS.QUEUED : stage)) {
            return pending;
        }
    }
}

/**
 * 为已知的中间停点交接原目标、已批范围及首个未完动作
 * @param job 原任务
 * @param state 已核实的停点
 */
function handoffFor(job: JobRow, state: State) {
    const path = job.worktree_path!;
    let firstStep: string = job.skill_name;
    if (state.reviewLog) {
        firstStep = "consume_review";
    } else if (state.qa) {
        firstStep = "ship_qa";
    }
    return {goal: job.assignment, approvedDecisions: state.approvedDecisions ?? [], remainingScope: job.skill_name,
        worktree: {path, branch: job.worktree_branch, commit: qaSourceCommit(path)},
        evidence: {reviewLog: state.reviewLog, qa: state.qa, plan: state.planPath, batches: state.batches},
        firstStep};
}

/**
 * 判断本次主步是否已交回新的交付停点
 * @param state 当前调用的回执
 */
function savedDelivery(state: State) {
    const point = state.receipt?.checkpoint;
    return !state.receiptPath && point && "commit" in point;
}

/**
 * 单路依次认领，主步与只读外声均在上一段释槽后启动
 * @param ctx 本次调度的项目和状态目录
 * @param job 本轮要调度的任务
 * @param state 已核实的续接信息
 * @param handoff 新会话的已核实材料
 * @param resumeCall 首次派发是否续接原调用
 */
async function drive(ctx: RuntimeContext, job: JobRow, state = summary(job), handoff?: object, resumeCall = false) {
    const {stateRoot, slug} = ctx;
    const initialJobId = job.id;
    while (true) {
        try {
            currentBranch(job);
            if (job.workflow_mode === "guided" && !guidedReady(stateRoot, slug, job, state)) {
                save(job, {...state, reason: "Plan Accept and final Autoplan approval required"}, JOB_STATUS.GATE_PENDING);
                return;
            }
        } catch (error) {
            save(job, {...state, reason: (error as Error).message}, JOB_STATUS.BLOCKED);
            return;
        }
        const kind = state.receipt?.reviewPath && !state.reviewLog ? "review" : "step";
        const strict = kind === "review" && state.receipt?.requireSameThread;
        const continuing = resumeCall || (kind === "review" ? strict : state.reviewLog || state.qa || state.approvedDecisions);
        const original = kind === "review" ? state.reviewSessionId : state.stepSessionId;
        const session = continuing && !handoff
            ? original ?? listJobRuns(stateRoot, job.id).findLast(item => item.run_kind === kind)?.cli_session_id
            : undefined;
        if (strict && !session) {
            save(job, {...state, reason: "Required review thread unavailable"}, JOB_STATUS.BLOCKED);
            return;
        }
        if (continuing && !session) {
            handoff ??= handoffFor(job, state);
        }
        const result = await launch(ctx, job, state, kind, session ?? undefined, handoff);
        if (typeof result === "string") {
            // 后继任务的启动状态留在批次快照中，保留原任务的恢复动作
            return job.id === initialJobId ? result : undefined;
        }
        const {run, call} = result;
        let transient: boolean;
        let retry: boolean;
        let next: JobRow | undefined;
        try {
            transient = call.status === RUN_STATUS.RATE_LIMITED || (call.status === RUN_STATUS.FAILED
                && TRANSIENT_FAILURE_PATTERN.test(readFileSync(call.stderrPath, "utf8")));
            retry = transient && !call.jobStatus && !state.retryUsed && readUserConfig()?.api_recovery_enabled !== 0;
            if (retry) {
                state.retryUsed = true;
            }
        } finally {
            // 读取重试依据失败时也要结清实际调用
            next = await settle(ctx, job, state, run, call, result.resumeSessionId);
        }
        if (!next) {
            const current = locate(ctx, job.id);
            const saved = summary(current);
            if (current.status === JOB_STATUS.BLOCKED && saved.reason === call.status && !call.escapedDescendants.length) {
                if (retry && saved.receipt?.checkpoint) {
                    await Bun.sleep(1000);
                    if (locate(ctx, job.id).updated_at === current.updated_at) {
                        await resume(ctx, current);
                    }
                } else if (session && !strict && !transient && call.status === RUN_STATUS.FAILED && call.cliSessionId !== session) {
                    if (kind === "step" && (reviewPublished(ctx, current, saved) || savedDelivery(saved))) {
                        return;
                    }
                    job = current;
                    state = saved;
                    handoff = handoffFor(job, state);
                    continue;
                }
            }
            return;
        }
        job = next;
        state = summary(job);
        resumeCall = false;
        handoff = undefined;
    }
}

/**
 * 把已核实的业务成果入账，按正常验收结果衔接尚未执行的下一步
 * @param ctx 本次调度的项目和状态目录
 * @param job 当前任务
 * @param state 对账证据
 * @param reviewId 本次恢复已核实的评审记录
 */
async function backfill(ctx: RuntimeContext, job: JobRow, state: State, reviewId?: string) {
    delete state.reason;
    let next: JobSkill | undefined;
    let failure: State | undefined;
    const receipt = state.receipt;
    const point = receipt?.checkpoint;
    const shipQa = job.skill_name === "ship" && point?.kind === "qa";
    try {
        if (shipQa) {
            checkShipQa(ctx, job, state);
        } else if (job.skill_name === "ship") {
            if (!receipt || (point?.kind !== "pr" && point?.kind !== "ledger") || !state.url) {
                failure = {...state, reason: "Missing verified delivery"};
            } else {
                if (point.kind === "pr" && job.workflow_mode === "autopilot") {
                    checkManagedReceipt(ctx.stateRoot, job.id);
                }
                receipt.checkpoint = {...point, kind: "ledger"};
                recordShip(ctx, job, state);
            }
        } else if (reviewId) {
            state.evidence = {reviewId};
        } else if (point?.kind !== "phase") {
            next = await verify(ctx, job, state, true);
        }
    } catch (error) {
        const reason = (error as Error).message;
        if (reason === "Ledger ownership changed") {
            return "conflict";
        }
        failure = {...state, reason};
    }
    if (failure) {
        save(job, failure, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    if (shipQa) {
        return await drive(ctx, job, state) ?? "backfill_only";
    }
    save(job, state, JOB_STATUS.COMPLETED, next);
    if (next) {
        const pending = locate(ctx, job.batch_id);
        if (pending.status === JOB_STATUS.QUEUED) {
            await drive(ctx, pending);
        }
    }
    return "backfill_only";
}

/**
 * 核对关口版次和本人答复，获批后续接原任务
 * @param ctx 本次调度的项目和状态目录
 * @param job 待恢复的任务
 * @param state 原任务上下文
 * @param receipt 含关口的主步回执
 */
async function resumeGate(ctx: RuntimeContext, job: JobRow, state: State, receipt: Receipt) {
    const point = receipt.checkpoint;
    const version = point?.kind === "gate" ? point.version : state.gateVersion;
    const decision = `Approve gate ${version}`;
    const answered = !!version && approved(ctx, job, decision);
    if (point?.kind === "gate") {
        const gate = await reconcileJob({stateRoot: ctx.stateRoot, batchId: job.batch_id, jobId: job.id, isAlive: isProcessAlive,
            checkpoint: {...point, approvedVersion: answered ? version : point.approvedVersion}});
        if (gate.action === "gate_pending") {
            receipt.checkpoint = {...point, draft: gate.draft, version: gate.version, approvedVersion: null};
            save(job, state, JOB_STATUS.GATE_PENDING);
            return JOB_STATUS.GATE_PENDING;
        }
        if (gate.action !== "backfill_only") {
            save(job, {...state, reason: gate.action === "blocked" ? gate.reason : gate.action}, JOB_STATUS.BLOCKED);
            return JOB_STATUS.BLOCKED;
        }
    } else if (!answered) {
        save(job, state, JOB_STATUS.GATE_PENDING);
        return JOB_STATUS.GATE_PENDING;
    }
    if ((job.workflow_mode === "auto" || job.workflow_mode === "autopilot")
        && receipt.events?.some(event => event.type === GUARD_EVENT.CROSS_STAGE_REWORK)) {
        return GUARD_EVENT.CROSS_STAGE_REWORK;
    }
    state.approvedDecisions = [...(state.approvedDecisions ?? []), decision];
    state.gateVersion = version;
    delete receipt.gate;
    await drive(ctx, job, state);
    return locate(ctx, job.id).status;
}

/**
 * 核对停点所属的业务步骤
 * @param point 业务停点
 * @param skill 当前任务的技能
 */
function matchesSkill(point: Point, skill: JobSkill) {
    if (point.kind === "phase") {
        return point.phase === skill;
    }
    if (point.kind === "qa") {
        return skill === "qa" || skill === "ship";
    }
    if (point.kind === "implement") {
        return skill === "implement";
    }
    return skill === "ship";
}

/**
 * 从业务停点对账，原线程失效时交接已核实的材料
 * @param ctx 本次调度的项目和状态目录
 * @param job 待恢复的任务
 * @param state 原任务上下文
 * @param receipt 已读取的主步回执
 * @param point 当前业务停点
 */
async function resumeCheckpoint(ctx: RuntimeContext, job: JobRow, state: State, receipt: Receipt,
    point: NonNullable<Receipt["checkpoint"]>): Promise<string> {
    const {stateRoot} = ctx;
    const skill = job.skill_name;
    let launching: Promise<LaunchResult> | undefined;
    const authorized: Continuation = {
        sameMachine: true, remainingScope: job.skill_name,
        approvedDecisions: state.approvedDecisions ?? (state.planVersion ? [state.planPath!, state.planVersion] : []),
        confirmedRepair: receipt.confirmedRepair,
        sessionId: state.stepSessionId,
        canPush: () => {
            if (point.kind !== "push" || !approved(ctx, job, `Push ${point.commit} to ${point.remote}/${job.worktree_branch}`)) {
                return false;
            }
            const policy = JSON.parse(query(job.worktree_path!, process.execPath,
                join(import.meta.dir, "../../bin/parax-branch-guard.ts"), "status"));
            return policy.current === job.worktree_branch && policy.base === receipt.policyBase && policy.protected === false;
        },
        resumeNative: async sessionId => {
            if (skill === "ship" && point.kind !== "qa") {
                checkShipQa(ctx, job, state);
            }
            launching = launch(ctx, job, state, "step", sessionId);
            const native = await launching;
            return typeof native === "string" ? null : {session_id: native.call.cliSessionId};
        },
    };
    while (true) {
        if (point.kind === "pr" && !point.pendingUpdate && receipt.ledger && receipt.base
            && (receipt.platform === "github" || receipt.platform === "gitlab") && (!receipt.title || !receipt.body)) {
            point = {kind: receipt.docsDone ? "pr_body" : "documentation", commit: point.commit, remote: point.remote, url: state.url};
            receipt.checkpoint = point;
        }
        const result = await reconcileJob({stateRoot, batchId: job.batch_id, jobId: job.id, isAlive: isProcessAlive,
            checkpoint: platform(job, point, state), testedPatch: receipt.testedPatch, authorized});
        if (launching) {
            // 沿用同一次调用的结果，已结清的验收异常直接交回父控
            const native = await launching;
            if (typeof native === "string") {
                return native;
            }
            const next = await settle(ctx, job, state, native.run, native.call, native.resumeSessionId);
            if (next) {
                await drive(ctx, next);
            }
            const latest = locate(ctx, job.id);
            // 已收到交付回执时保留实际停点，避免新会话按写前状态重试
            if (savedDelivery(state) || result.action === "resume_native" || native.call.status !== RUN_STATUS.FAILED
                || native.call.escapedDescendants.length || summary(latest).reason !== RUN_STATUS.FAILED) {
                if (native.call.status === RUN_STATUS.OK) {
                    return result.action;
                }
                return latest.status === JOB_STATUS.GATE_PENDING ? JOB_STATUS.GATE_PENDING : JOB_STATUS.BLOCKED;
            }
            job = latest;
            authorized.sameMachine = false;
            launching = undefined;
            continue;
        }
        if (result.action === "blocked") {
            if (point.kind === "qa" && result.reason === "Open QA issues"
                && result.evidence && "overall" in result.evidence && result.evidence.overall === "FAIL") {
                state.evidence = result.evidence;
                return backfill(ctx, job, state);
            }
            save(job, {...state, reason: result.reason}, JOB_STATUS.BLOCKED);
        } else if (result.action === "new_session") {
            if (skill === "ship" && point.kind !== "qa") {
                try {
                    checkShipQa(ctx, job, state);
                } catch (error) {
                    save(job, {...state, reason: (error as Error).message}, JOB_STATUS.BLOCKED);
                    return "blocked";
                }
            }
            return await drive(ctx, job, state, result.handoff) ?? result.action;
        } else if (result.action === "backfill_only") {
            if (point.kind !== "implement") {
                state.evidence = result.evidence;
            }
            if (point.kind === "commit" || point.kind === "push") {
                if (!point.remote || !receipt.ledger) {
                    save(job, {...state, reason: "Missing remaining delivery context"}, JOB_STATUS.BLOCKED);
                    return "blocked";
                }
                point = {
                    kind: point.kind === "commit" ? "push" : "pr", commit: point.commit, remote: point.remote,
                } as Point & {remote: string};
                receipt.checkpoint = point;
                continue;
            }
            return backfill(ctx, job, state);
        }
        return result.action;
    }
}

/**
 * 恢复前核对单路进程归属，确认退出后结清占槽调用
 * @param job 当前步骤
 * @param last 本步最近一次调用
 * @param state 单路保存的进程与回执信息
 */
export async function reconcileStepOwner(job: JobRow, last: JobRunRow | undefined, state = summary(job)) {
    const {pid, processGroupId} = state;
    if (last?.status === RUN_STATUS.STARTING || (last?.status === RUN_STATUS.RUNNING && !pid)) {
        return "blocked";
    }
    if (state.ledgerPid && isProcessAlive(state.ledgerPid)) {
        return "observe_live";
    }
    delete state.ledgerPid;
    // 其他项目可能已回收槽位，脱组后代仍需按任务标记核对
    if (pid && (last?.status === RUN_STATUS.RUNNING || last?.status === RUN_STATUS.INTERRUPTED)) {
        if ((state.supervisorPid && isProcessAlive(state.supervisorPid)) || isProcessAlive(pid, processGroupId)) {
            return "observe_live";
        }
        const {escapedDescendants} = await terminateProcessTree(pid, processGroupId, TERMINATE_GRACE_MS, `${SUPERVISED_JOB_ID_ENV}=${job.id}`);
        if (last.status === RUN_STATUS.RUNNING) {
            interruptIfOpen(last);
        }
        if (escapedDescendants.length) {
            save(job, {...state, escapedDescendants, reason: "Supervised descendants still active"}, JOB_STATUS.BLOCKED);
            return "blocked";
        }
    }
    if (state.escapedDescendants?.some(childPid => isProcessAlive(childPid))) {
        return "blocked";
    }
}

/**
 * 先核实原进程和业务停点，精确续接失败后才交接已核实的材料
 * @param ctx 本次调度的项目和状态目录
 * @param original 待恢复的任务
 */
async function resume(ctx: RuntimeContext, original: JobRow): Promise<string> {
    const {stateRoot, slug} = ctx;
    const {jobs, runs} = readBatchSnapshot(stateRoot, original.batch_id)!;
    const job = jobs.find(row => row.id === original.id)!;
    const state = summary(job);
    const last = runs.findLast(row => row.job_id === job.id);
    const action = await reconcileStepOwner(job, last, state);
    if (action) {
        return action;
    }
    await openMonitorIfEnabled(job.batch_id);
    try {
        currentBranch(job);
        loadReceipt(ctx, state);
    } catch (error) {
        save(job, {...state, reason: (error as Error).message}, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    const receipt = state.receipt;
    const point = receipt?.checkpoint;
    const managed = job.workflow_mode === "auto" || job.workflow_mode === "autopilot";
    const revised = managed && job.skill_name !== "plan" && receipt?.events?.some(event => event.type === GUARD_EVENT.PLAN_REVISION);
    // 纯措辞修订已由本版 Plan 签字放行，沿用当前任务和原会话
    if (revised && receipt?.gate) {
        delete receipt.gate;
    }
    if (receipt && (point?.kind === "gate" || receipt.gate)) {
        return resumeGate(ctx, job, state, receipt);
    }
    try {
        if (job.workflow_mode === "guided" && last && !guidedReady(stateRoot, slug, job, state)) {
            save(job, {...state, reason: "Plan approval required"}, JOB_STATUS.GATE_PENDING);
            return "gate_pending";
        }
    } catch (error) {
        save(job, {...state, reason: (error as Error).message}, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    if (receipt?.reviewPath) {
        // 父控中断时按调用位置补交一次，已入账的决定随原外审继续
        if (state.eventRun && state.eventRun === last?.id && hasReviewDecision(job, receipt.events)
            && JSON.parse(jobs[0]!.result_summary_json!).lastRun !== state.eventRun) {
            save(job, state, JOB_STATUS.GATE_PENDING);
            return "gate_pending";
        }
        if (last?.run_kind === "step" && reviewPublished(ctx, job, state)) {
            return backfill(ctx, job, state);
        }
        await drive(ctx, job, state, undefined, last?.run_kind === "review");
        return locate(ctx, job.id).status;
    }
    // 同次失败已由父控计数，恢复时先继续修复，不用该次成果补账
    if (managed && last && last.id === state.eventRun && last.status !== RUN_STATUS.OK
        && receipt?.events?.some(event => event.type === GUARD_EVENT.REPAIR_FAILED)) {
        await drive(ctx, job, state, undefined, true);
        return locate(ctx, job.id).status;
    }
    if (!point || !receipt) {
        const review = revised && job.skill_name === "review" ? cleanReview(ctx, job, state) : undefined;
        if (review || (job.skill_name === "plan-design-review" && receipt?.ui === false)) {
            return backfill(ctx, job, state, review?.id);
        }
        if (revised || job.status === JOB_STATUS.QUEUED
            || (!last && (job.status === JOB_STATUS.BLOCKED || job.status === JOB_STATUS.GATE_PENDING))) {
            await drive(ctx, job, state, undefined, revised);
            return locate(ctx, job.id).status;
        }
        if (job.skill_name === "plan" || job.skill_name === "review") {
            return backfill(ctx, job, state);
        }
        save(job, {...state, reason: state.reason ?? "Missing checkpoint"}, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    if (!matchesSkill(point, job.skill_name)) {
        save(job, {...state, reason: "Checkpoint does not belong to job"}, JOB_STATUS.BLOCKED);
        return "blocked";
    }
    return resumeCheckpoint(ctx, job, state, receipt, point);
}

/**
 * 按本批模式建首个任务，标准档只运行所选一步
 * @param ctx 本次调度的项目和状态目录
 * @param args 命令行参数
 */
function create(ctx: RuntimeContext, args: string[]) {
    const {stateRoot, slug} = ctx;
    const {values} = parseArgs({args, options: {mode: {type: "string", default: "standard"}, agent: {type: "string", default: "claude"},
        skill: {type: "string"}, assignment: {type: "string", default: ""}}});
    const mode = values.mode;
    const agent = AGENT_NAMES.find(name => name === values.agent);
    const skill = mode === "guided" ? guidedSkill(values.skill) : JOB_SKILLS.find(name => name === (values.skill ?? "plan"));
    if (!agent || !skill || (mode !== "standard" && mode !== "guided")) {
        throw new Error("Invalid mode, agent or entry skill");
    }
    const cwd = query(process.cwd(), "git", "rev-parse", "--show-toplevel");
    const branch = query(cwd, "git", "symbolic-ref", "--short", "HEAD");
    const planRef = values.assignment.match(/parax-plan:\/\/\S+/)?.[0];
    if (planRef && !projectPlanRef(planRef, slug)) {
        throw new Error("Invalid Plan reference");
    }
    return withParaxDb(stateRoot, db => createJobBatch(db, {project_id: ensureJobProject(db, ctx).id,
        workflow_mode: mode, jobs: [{skill_name: skill, assignment: values.assignment, agent_code: agent, execution_mode: "current",
            worktree_branch: branch, worktree_path: cwd, result_summary_json: JSON.stringify({planPath: planRef})}]}).at(0)!);
}

/**
 * 分派命令并返回观盘结果
 * @param argv 子命令和参数
 */
async function main(argv: string[]) {
    const ctx = runtimeContext();
    const [command, ...args] = argv;
    if (command === "status") {
        const {values} = parseArgs({args, options: {batch: {type: "string"}, json: {type: "boolean"}}});
        await Bun.write(Bun.stdout, JSON.stringify(await snapshot(ctx, values.batch), null, values.json ? 0 : 2) + "\n");
        return;
    }
    let job: JobRow;
    let action: string | undefined;
    if (command === "orchestrate") {
        job = create(ctx, args);
        await openMonitorIfEnabled(job.batch_id);
        await drive(ctx, job);
    } else if ((command === "stop" || command === "resume") && args.length === 1) {
        job = locate(ctx, args[0]!);
        if (job.status === JOB_STATUS.COMPLETED || job.status === JOB_STATUS.CANCELLED || job.status === JOB_STATUS.FAILED) {
            action = job.status === JOB_STATUS.COMPLETED ? "backfill_only" : job.status;
        } else if (command === "stop") {
            await stop(ctx, job);
        } else {
            action = await resume(ctx, job);
        }
    } else {
        throw new Error("Expected orchestrate, status, stop <id> or resume <id>");
    }
    const data = await snapshot(ctx, job.batch_id);
    // 自动档的子步骤和父控共用批次，收窗由父控负责
    if (process.env[MONITOR_NESTED_ENV] !== "1") {
        // 恢复动作描述本步的续接方式，整批是否完成看最后一步
        const resumed = action === "resume_native" || action === "new_session" || action === "backfill_only" || action === "completed";
        const last = data.jobs.at(-1)?.status;
        await closeBatchPanesIfSettled(job.batch_id, resumed ? last : action ?? last);
    }
    await Bun.write(Bun.stdout, JSON.stringify({action, ...data}) + "\n");
    if (command !== "stop" && (action === "blocked" || data.jobs.at(-1)?.status === JOB_STATUS.BLOCKED)) {
        process.exitCode = 1;
    }
}

if (import.meta.main) {
    try {
        await main(process.argv.slice(2));
        process.exit(process.exitCode ?? 0);
    } catch (error) {
        console.error(JSON.stringify({error: (error as Error).message}));
        process.exitCode = 1;
    }
}
