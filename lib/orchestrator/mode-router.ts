/**
 * @fileoverview 按批锁定运行模式，把自动档的关口和实盘交付接到单路与并行调度
 */
import type {Database} from "bun:sqlite";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual, parseArgs} from "node:util";
import {AGENT_NAMES} from "../agents/driver";
import {
    ensureLocalIdentity, findProject, newId, utcNow, withParaxDb, withParaxDbReadOnly, withTransaction,
    type JobRow, type JobRunRow, type PlanRow,
} from "../db";
import {filterByScope, readActive} from "../services/decision-log";
import {PLAN_REVIEW_PHASES, planRow, projectPlanRef, readPlanRow, storedSnapshot} from "../services/plan";
import {ensureJobProject, paraxStateRoot} from "../config/settings";
import {applyJobGuardTx, APPROVAL_GATE, APPROVAL_SOURCE, freezeAnchor, GUARD_EVENT, hasFinalApproval, type Guard} from "./mode-guard";
import {branchReviews} from "./runtime-evidence";
import {dispatch as dispatchParallel, handleParallel, reconcilePendingWorkers, type Dispatch} from "./batch-runner";
import {closeBatchPanesIfSettled, MONITOR_NESTED_ENV, openMonitorIfEnabled} from "./monitor-tmux";
import {runAuto} from "./mode-auto";
import {
    applyAutopilot, checkManagedReceipt, hasShipGate, shipHeader, type AutopilotEvent, type ManagedEvent as Event,
} from "./mode-autopilot";
import {isProcessAlive} from "./runtime-process";
import {currentBranch, hasReviewDecision, publishedPhaseRevision, reconcileStepOwner, runtimeContext, type RuntimeContext} from "./runtime-runner";
import {
    countActiveJobRuns, createJobBatch, enqueueManagedStage, findJob, readBatchSnapshot,
    replaceJobSummary, transitionJobStatus, updateJobBranch,
} from "./runtime-store";
import {
    ENG_REVIEW_MAX_AGE_MS, JOB_STATUS, RUN_STATUS, runLogPath, TRANSIENT_FAILURE_PATTERN, type JobSkill, type JobStatus,
} from "./runtime-types";
import {git} from "./batch-worktree";

const single = join(import.meta.dir, "./runtime-runner.ts");
const cli = join(import.meta.dir, "../../bin/parax.ts");
type AdvanceResult = JobStatus | "observe_live";
type Selection = Extract<AutopilotEvent, {type: "prepare_pr"}>;
type PlanScope = {goals: string[]; exclusions: string[]; acceptanceCriteria: string[]};
type ManagedDispatch = Pick<Dispatch, "planKey" | "phases" | "tasks">;
type StepResult = {
    eventRun?: string;
    evidence?: object;
    receiptPath?: string;
    receipt?: {
        events?: Event[];
        assumptions?: string[];
        change?: Extract<AutopilotEvent, {type: "reviews"}>["change"];
        ui?: boolean;
        gate?: string;
        reviewPath?: string;
        checkpoint?: {kind: string};
        body?: string;
    };
    planPath?: string; url?: string; qaBase?: string; reason?: string;
};
const delivery: JobSkill[] = ["implement", "review", "qa", "ship"];
interface State {
    guard?: Guard;
    supervisorPid?: number;
    planPath?: string;
    planVersion?: string;
    reviewSince?: string;
    planScope?: PlanScope;
    lane: Selection["lane"];
    parallel?: string;
    parallelBatch?: string;
    workerPid?: number;
    workerEventRuns?: string[];
    awaitingRevision?: boolean;
    changeType?: Extract<Event, {type: typeof GUARD_EVENT.PLAN_REVISION}>["changeType"];
    remainingEvents?: Event[];
    remainingStage?: JobSkill;
    reworkPending?: boolean;
    pending: JobSkill[];
    step?: string;
    verification?: object;
    lastRun?: string;
    reviews: readonly JobSkill[];
    prunedReviews: Selection["prunedReviews"];
    assumptions: string[];
    audit: {source: typeof APPROVAL_SOURCE.AUTO_POLICY; stage: string; timestamp: string; reason: string}[];
    prHeader?: string;
    url?: string;
    reason?: string;
}

/**
 * 读取批首的目标和当前停点
 * @param job 本批父任务
 */
function stateOf(job: JobRow): State {
    return JSON.parse(job.result_summary_json!);
}

/**
 * 区分正在调度的并行分工和仅供监控的历史批号
 * @param state 当前父任务回执
 */
function isParallelActive(state: State): state is State & {parallel: string; parallelBatch: string} {
    return Boolean(state.parallel && state.parallelBatch);
}

/**
 * 在父任务上保留最新关口，派发时同事务登记本步供单路认领
 * @param job 批首任务
 * @param state 当前交接材料
 * @param update 父任务状态或同事务内的关口裁决
 * @param skill 本次新增的子步骤
 */
function save(job: JobRow, state: State, update: JobStatus | ((db: Database) => JobStatus), skill?: JobSkill) {
    return withParaxDb(paraxStateRoot(), db => withTransaction(db, () => {
        const target = typeof update === "function" ? update(db) : update;
        const current = findJob(db, job.id)!;
        const latest = stateOf(current);
        if (target === JOB_STATUS.RUNNING && (current.status === JOB_STATUS.BLOCKED
            || (latest.supervisorPid && latest.supervisorPid !== process.pid && latest.workerPid !== process.pid
                && isProcessAlive(latest.supervisorPid)))) {
            throw new Error("Automatic batch stopped or already running");
        }
        state.guard = latest.guard;
        if (state.guard && state.planScope) {
            const {anchor} = state.guard;
            const signed = state.guard.approvals.some(a => a.gate === APPROVAL_GATE.PLAN_ACCEPT && a.gateVersion === anchor.gateVersion
                && a.source === APPROVAL_SOURCE.HUMAN_SIGNED);
            const goals = signed ? state.planScope.goals : anchor.goals;
            state.guard.anchor = freezeAnchor({...anchor, ...state.planScope, goals});
        }
        if (skill) {
            state.step = newId();
            const guard = state.guard!;
            const assignment = JSON.stringify({mode: job.workflow_mode, anchor: guard.anchor, lane: state.lane,
                reviews: state.reviews, prHeader: state.prHeader,
                prHeaderCommand: state.prHeader ? [process.execPath, import.meta.path, job.id] : undefined,
                policy: "Execute this stage only. Never ask for assignments. Use auto_policy for in-scope review choices. "
                    + "Stop for changed goals, missing permission, unknown dirty tree, risk acceptance or weaker assertions."
                    + (skill === "qa" && guard.crossStageReworks >= 2 ? " QA is read-only. Verify only; do not modify code." : ""),
                receipt: "Include assumptions:string[] and events with type decision {reason,proposal?}, outside_review {proposal}, "
                    + "hard_stop {reason}, plan_revision {gateVersion, changeType?: scope|design|behavior|architecture|wording}, "
                    + "repair_failed {caseKey,failureKind,title,patch,failureLog} or cross_stage_rework. "
                    + "Return at each repair or rework. Plan: include change {ui}. "
                    + "Plan Review: include ui. Publish each selected phase and its review except a design review without UI: "
                    + "resolve existing approvedMockups first, publish and read back any changes, then return {ui:false} without a checkpoint or phase batch."
                    + (state.prHeader ? " Ship: before creating or updating the PR, save all assumptions and events to receiptPath. "
                        + "Run prHeaderCommand with receiptPath as the last argument. Prepend its stdout verbatim to Summary. "
                        + "Use that same body for checks, submission and platform readback." : "")});
            enqueueManagedStage(db, job, state.step, skill, assignment, JSON.stringify({planPath: state.planPath,
                verification: skill === "review" ? state.verification : undefined}));
            delete state.verification;
        }
        const text = JSON.stringify(state);
        if (target === JOB_STATUS.QUEUED && current.status === JOB_STATUS.RUNNING) {
            // 满槽时在同一事务内回队，保留原步骤或并行批次
            transitionJobStatus(db, job.id, JOB_STATUS.RUNNING, JOB_STATUS.BLOCKED);
            transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED, text);
        } else if (current.status !== target) {
            transitionJobStatus(db, job.id, current.status, target, text);
        } else {
            replaceJobSummary(db, current, text);
        }
        return target;
    }));
}

/**
 * 提取正式方案中不得由评审删改的约定
 * @param plan 正式方案记录
 */
function scope(plan: PlanRow): PlanScope {
    /**
     * 每个非空行对应一项约定
     * @param text 排除项或验收标准正文
     */
    function lines(text: string | null) {
        return text?.split("\n").map(line => line.trim()).filter(Boolean) ?? [];
    }
    return {goals: [plan.problem_statement || plan.title], exclusions: lines(plan.non_goals),
        acceptanceCriteria: lines(plan.success_criteria)};
}

/**
 * 首次发布后先补齐正式约束，再处理同一回执中的提案
 * @param slug 当前项目代号
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 本批交接材料
 */
function bindPlan(slug: string, db: Database, job: JobRow, state: State) {
    const plan = planRow(db, job.project_id, projectPlanRef(state.planPath!, slug)!.planKey);
    state.planVersion = plan.updated_at;
    if (!state.planScope) {
        state.planScope = scope(plan);
        const current = findJob(db, job.id)!;
        const guard = stateOf(current).guard!;
        guard.anchor = freezeAnchor({...guard.anchor, ...state.planScope, goals: guard.anchor.goals});
        replaceJobSummary(db, current, JSON.stringify({...state, guard}));
    }
}

/**
 * 只认本项目有效的本人决定，绑定本轮正式计划与原话
 * @param ctx 本次调度的项目和状态目录
 * @param job 持有接受关口的任务
 * @param state 本批分工及审批上下文
 * @param accept 交棒时指定的决定编号
 */
function acceptPlan(ctx: RuntimeContext, job: JobRow, state: State, accept?: string) {
    const {stateRoot: root, slug} = ctx;
    const answer = filterByScope(readActive(root, slug), {branch: job.worktree_branch ?? undefined})
        .findLast(d => d.source === "user" && (accept ? d.id === accept : d.session === job.batch_id)
            && d.decision?.startsWith("Plan Accept parax-plan://"));
    const ref = answer?.decision?.slice("Plan Accept ".length);
    const key = ref && projectPlanRef(ref, slug)?.planKey;
    if (!answer || !key || !answer.rationale?.trim()) {
        return false;
    }
    const plan = readPlanRow(root, slug, key);
    if (plan.branch !== job.worktree_branch || answer.date < plan.updated_at) {
        return false;
    }
    state.planPath = ref;
    state.planVersion = plan.updated_at;
    state.planScope = scope(plan);
    const anchor = freezeAnchor({rawPrompt: answer.rationale, ...state.planScope, gateVersion: 1});
    const dispatch: ManagedDispatch | undefined = state.parallel ? JSON.parse(readFileSync(state.parallel, "utf8")) : undefined;
    const tasks = dispatch?.tasks;
    save(job, state, db => {
        applyJobGuardTx(db, job.id, {type: "lock", anchor});
        applyJobGuardTx(db, job.id, {type: "approve",
            decision: {gate: APPROVAL_GATE.PLAN_ACCEPT, gateVersion: 1, source: APPROVAL_SOURCE.HUMAN_SIGNED}});
        const route = runAuto(db, job.id, {explicitParallelDispatch: !!tasks,
            assignments: tasks?.map(t => ({agent_code: t.agentCode, assignment: t.taskKey}))});
        if (route.status !== JOB_STATUS.RUNNING || (state.parallel && route.lane !== "parallel")) {
            throw new Error("Missing approved assignments");
        }
        state.lane = route.lane;
        state.reviews = dispatch ? dispatch.phases.map(p => p.phase) : PLAN_REVIEW_PHASES;
        state.pending = dispatch ? [...delivery] : [...state.reviews, ...delivery];
        return JOB_STATUS.QUEUED;
    });
    return true;
}

/**
 * 核对当前阶段的评审记录，工审还须覆盖本轮全部适用阶段
 * @param job 批首任务
 * @param state 本轮评审范围
 * @param skill 当前评审阶段
 * @param rows 本分支适用的评审记录
 */
function reviewIssue(job: JobRow, state: State, skill: JobSkill, rows: ReturnType<typeof branchReviews>) {
    const selected = skill === "plan-eng-review" ? state.reviews : [skill];
    if (selected.some(phase => phase !== "qa" && !rows.some(r => r.kind === phase))) {
        return "Missing selected phase review";
    }
    if (skill === "plan-eng-review") {
        const row = rows.find(r => r.kind === skill);
        if (row?.status !== "clean" || Date.now() - Date.parse(row.created_at) > ENG_REVIEW_MAX_AGE_MS
            || row.commit_sha !== git(job.worktree_path!, "rev-parse", "--short", "HEAD").trim()) {
            return "Current clean engineering review required";
        }
    }
}

/**
 * 实施启动前重查本分支工审
 * @param ctx 本次调度的项目和状态目录
 * @param job 批首任务
 * @param state 记录评审结果的本轮回执
 */
function engineeringReady(ctx: RuntimeContext, job: JobRow, state: State) {
    const {stateRoot: root, slug} = ctx;
    const plan = readPlanRow(root, slug, projectPlanRef(state.planPath!, slug)!.planKey);
    const rows = withParaxDbReadOnly(root, db => branchReviews(db, job, plan.id, state.parallel ? "" : state.reviewSince ?? job.created_at))!;
    const issue = reviewIssue(job, state, "plan-eng-review", rows);
    if (issue) {
        throw new Error(issue);
    }
    state.planVersion = plan.updated_at;
}

/**
 * 只接收工作步骤的业务事件，批准和交付由父控掌握
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 决定审计与待执行步骤
 * @param stage 回执所属阶段
 * @param event 子步骤上报的事件
 */
function record(db: Database, job: JobRow, state: State, stage: JobSkill, event: Event) {
    if (!["decision", "hard_stop", "outside_review", GUARD_EVENT.REPAIR_FAILED, "technical_retry",
        GUARD_EVENT.CROSS_STAGE_REWORK, GUARD_EVENT.PLAN_REVISION]
        .includes(event.type)) {
        throw new Error("Invalid managed event");
    }
    if (job.workflow_mode === "auto") {
        const phase = stage === "plan" || stage.startsWith("plan-") ? "autoplan" : stage;
        const result = runAuto(db, job.id, {events: [event.type === "decision" ? {...event, stage: phase} : event]});
        if (result.status === JOB_STATUS.RUNNING) {
            state.audit.push(...result.audit);
            return true;
        }
        return false;
    }
    const outcome = applyJobGuardTx(db, job.id, event.type === "decision"
        ? {type: "outside_review", proposal: event.proposal ?? {}} : event);
    if (outcome.status !== JOB_STATUS.RUNNING || outcome.outcome === "stale_gate_version") {
        return false;
    }
    if (event.type === "decision") {
        if (!event.reason.trim()) {
            throw new Error("Automatic decision requires an audit reason");
        }
        state.audit.push({source: APPROVAL_SOURCE.AUTO_POLICY, stage, reason: event.reason, timestamp: utcNow()});
    }
    return true;
}

/**
 * 优先处理硬停，修订关口后的事件留到签字续跑时处理
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 本轮决定与计数
 * @param skill 回执所属阶段
 * @param events 本次待处理的事件
 * @param step 恢复时已确认退出的子任务
 */
function recordEvents(db: Database, job: JobRow, state: State, skill: JobSkill, events: Event[], step?: JobRow): JobStatus | undefined {
    if (step?.status === JOB_STATUS.RUNNING || step?.status === JOB_STATUS.REVIEWING) {
        transitionJobStatus(db, step.id, step.status, JOB_STATUS.BLOCKED);
    }
    const stop = events.find(event => event.type === "hard_stop");
    if (stop) {
        applyJobGuardTx(db, job.id, stop);
        return JOB_STATUS.BLOCKED;
    }
    // 返工和其他决定等本版获批后再执行，保留它们的相对顺序
    const revision = events.find(event => event.type === GUARD_EVENT.PLAN_REVISION);
    const ordered = revision ? [revision, ...events.filter(event => event !== revision)] : events;
    for (const [index, event] of ordered.entries()) {
        if (!record(db, job, state, skill, event)) {
            if (findJob(db, job.id)!.status === JOB_STATUS.BLOCKED) {
                return JOB_STATUS.BLOCKED;
            }
            state.awaitingRevision = true;
            state.changeType = event.type === GUARD_EVENT.PLAN_REVISION ? event.changeType : undefined;
            state.remainingStage = skill;
            state.remainingEvents = ordered.slice(index + 1);
            return JOB_STATUS.GATE_PENDING;
        }
    }
}

/**
 * 写工交回的决定和停手事件沿用父批的审批与返工预算
 * @param parentId 已批准本次派工的父任务
 * @param runId 写工本次调用编号
 * @param events 写工回执中的新事件
 */
function recordWorkerEvents(parentId: string, runId: string, events: Event[]) {
    const job = findJob(paraxStateRoot(), parentId)!;
    const state = stateOf(job);
    if (job.status !== JOB_STATUS.RUNNING && !state.awaitingRevision) {
        return job.status;
    }
    if (state.workerEventRuns?.includes(runId)) {
        return "consumed" as const;
    }
    (state.workerEventRuns ??= []).push(runId);
    return save(job, state, db => {
        // 同波其他写工在待签期间仍可交回事件，硬停优先，余项随签字续做
        if (state.awaitingRevision && !events.some(event => event.type === "hard_stop")) {
            state.remainingEvents!.push(...events);
            return job.status;
        }
        return recordEvents(db, job, state, "implement", events) ?? JOB_STATUS.RUNNING;
    });
}

/**
 * 运行原调度命令，保留并行集成端的进程归属供停派与续接
 * @param entry 入口路径
 * @param args 动作和参数
 * @param owner 启动并行时的父任务与关口
 */
async function invoke(entry: string, args: string[], owner?: {job: JobRow; state: State}) {
    const child = Bun.spawn([process.execPath, entry, ...args], {stdout: "pipe", stderr: "pipe",
        env: {...process.env, [MONITOR_NESTED_ENV]: "1"}});
    if (owner) {
        owner.state.workerPid = child.pid;
        try {
            save(owner.job, owner.state, JOB_STATUS.RUNNING);
        } catch (error) {
            child.kill();
            await child.exited;
            throw error;
        }
    }
    const [out, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (!out) {
        throw new Error(error.startsWith('{"error":') ? JSON.parse(error).error : error.trim());
    }
    return JSON.parse(out) as {jobs: JobRow[]; runs: JobRunRow[]; action?: string};
}

/**
 * 启动或续接已获批的并行实施，整批完成后再推进下一步
 * @param job 批首任务
 * @param state 并行分工和续接信息
 */
async function advanceParallel(job: JobRow, state: State & {parallelBatch: string}): Promise<AdvanceResult> {
    const batch = await invoke(cli, ["resume", state.parallelBatch], {job, state});
    const parent = findJob(paraxStateRoot(), job.id)!;
    Object.assign(state, stateOf(parent));
    delete state.workerPid;
    if (parent.status === JOB_STATUS.BLOCKED || parent.status === JOB_STATUS.GATE_PENDING) {
        return parent.status;
    }
    if (batch.action === "observe_live") {
        return batch.action;
    }
    await openMonitorIfEnabled(job.batch_id);
    if (batch.action === "queued") {
        return batch.action;
    }
    if (batch.action !== "completed") {
        state.reason = batch.action;
        return JOB_STATUS.BLOCKED;
    }
    const workers = batch.jobs.filter(worker => worker.execution_mode === "worker_worktree").map(worker => {
        const {taskKey, verificationSummary, unit} = JSON.parse(worker.result_summary_json!);
        return {taskKey, summary: verificationSummary, unit};
    });
    if (workers.length) {
        state.verification = {workers};
    }
    state.pending.shift();
    delete state.parallel;
    return JOB_STATUS.RUNNING;
}

/**
 * 按上次处理的调用位置收集新事件和技术重试
 * @param ctx 本次调度的项目和状态目录
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 上次处理的调用记录
 * @param calls 当前步骤的历次调用
 * @param result 当前步骤的回执和错误信息
 */
function collectRunEvents(ctx: RuntimeContext, db: Database, job: JobRow, state: State, calls: JobRunRow[], result: StepResult) {
    const {receipt = {}} = result;
    const last = calls.at(-1);
    const fresh = calls.slice(calls.findIndex(r => r.id === state.lastRun) + 1);
    const events: Event[] = fresh.some(call => call.id === result.eventRun) ? receipt.events ?? [] : [];
    // 同一步骤恢复成功后，最终回执只保留末次日志
    for (const call of fresh) {
        if (call.status === RUN_STATUS.NETWORK_ERROR || call.status === RUN_STATUS.RATE_LIMITED) {
            applyJobGuardTx(db, job.id, {type: "technical_retry", reason: call.status});
        } else if (call.status === RUN_STATUS.FAILED) {
            const log = runLogPath(join(ctx.directory, "logs"), call.id, "stderr");
            if (existsSync(log) && TRANSIENT_FAILURE_PATTERN.test(readFileSync(log, "utf8"))) {
                applyJobGuardTx(db, job.id, {type: "technical_retry", reason: "5xx"});
            }
        }
    }
    state.lastRun = last?.id;
    return {events, last};
}

/**
 * 验收通过后更新后续评审、批准记录或交付结果
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 本轮关口与待执行步骤
 * @param skill 已验收的步骤
 * @param result 步骤回执与交付地址
 * @param handoff 本轮事件、返工要求与已核实的正式方案
 */
function finishStage(db: Database, job: JobRow, state: State, skill: JobSkill, result: StepResult,
    handoff: {slug: string; events: Event[]; rework: boolean; repair: boolean; plan?: ReturnType<typeof planRow>}): JobStatus {
    const {receipt = {}, url} = result;
    const {slug, events, rework, repair, plan} = handoff;
    const pilot = job.workflow_mode === "autopilot";
    const noDesign = skill === "plan-design-review" && receipt.ui === false && !receipt.checkpoint;
    if (plan && !noDesign && !repair && !rework) {
        const rows = branchReviews(db, job, plan.id, state.reviewSince ?? job.created_at);
        const issue = reviewIssue(job, state, skill, rows);
        if (issue) {
            // 保留已核实的方案版次和当前步骤，补账后从这里重验
            state.reason = issue;
            return JOB_STATUS.BLOCKED;
        }
    }
    delete state.step;
    // 原停点直接补账时，签字前已收录的假设沿用一次
    if (skill === "plan" || events.length || !receipt.events?.some(event => event.type === GUARD_EVENT.PLAN_REVISION)) {
        state.assumptions.push(...receipt.assumptions ?? []);
    }
    if (rework) {
        return routeRework(state, skill);
    }
    if (repair) {
        return JOB_STATUS.RUNNING;
    }
    state.pending.shift();
    if (skill === "plan") {
        const choice = applyAutopilot(db, job.id, {type: "reviews", change: receipt.change!});
        if (!("reviews" in choice)) {
            return JOB_STATUS.BLOCKED;
        }
        state.reviews = choice.reviews;
        state.prunedReviews = choice.prunedReviews;
        state.pending = [...choice.reviews.filter(s => s !== "qa"), ...delivery];
        if (state.guard!.anchor.gateVersion === 1) {
            applyAutopilot(db, job.id, {type: "approve", gate: APPROVAL_GATE.PLAN_ACCEPT, gateVersion: 1, reason: "Plan within the locked request"});
        }
    } else if (noDesign || (skill === "plan-review" && receipt.ui === false && (!pilot || state.reviewSince)
        && !storedSnapshot(slug, plan!).approvedMockups.length)) {
        state.reviews = state.reviews.filter(s => s !== "plan-design-review");
        state.pending = state.pending.filter(s => s !== "plan-design-review");
        if (pilot) {
            state.prunedReviews = [{source: APPROVAL_SOURCE.AUTO_POLICY, review: "plan-design-review", reason: "No UI changes"}];
        }
    } else if (skill === "plan-eng-review") {
        const decision: Guard["approvals"][number] = {
            gate: APPROVAL_GATE.AUTOPLAN_FINAL_APPROVE, gateVersion: state.guard!.anchor.gateVersion,
            source: APPROVAL_SOURCE.AUTO_POLICY, reason: "Selected reviews published and engineering clean",
        };
        applyJobGuardTx(db, job.id, {type: "approve", decision});
        if (!pilot) {
            record(db, job, state, skill, {type: "decision", reason: decision.reason});
        }
    } else if (skill === "implement") {
        state.verification = result.evidence;
    } else if (skill === "ship") {
        if (pilot) {
            state.prHeader = shipHeader(db, job.id, state);
        }
        if (!url || (pilot && !receipt.body?.startsWith(state.prHeader!))) {
            throw new Error("Missing verified PR or disclosure");
        }
        const end = pilot ? applyAutopilot(db, job.id, {type: "verified_pr", url})
            : runAuto(db, job.id, {events: [{type: "delivery", verified: true, prUrl: url}]});
        if (!("verifiedPrUrl" in end || "prUrl" in end)) {
            return JOB_STATUS.BLOCKED;
        }
        state.url = url;
        return JOB_STATUS.COMPLETED;
    }
    return JOB_STATUS.RUNNING;
}

/**
 * 按返工来源回到上一个交付阶段
 * @param state 本批待办
 * @param skill 交回返工的阶段
 */
function routeRework(state: State, skill: JobSkill): typeof JOB_STATUS.RUNNING {
    if (skill !== "qa" && skill !== "review") {
        throw new Error("Rework requires a Review or QA return");
    }
    state.pending = delivery.slice(skill === "qa" ? 1 : 0);
    return JOB_STATUS.RUNNING;
}

/**
 * 主步退出后先处理停手事件，再按已核实的产物交接
 * @param ctx 本次调度的项目和状态目录
 * @param job 批首任务
 * @param state 本轮决定与计数
 * @param skill 当前步骤
 */
async function advance(ctx: RuntimeContext, job: JobRow, state: State, skill: JobSkill): Promise<AdvanceResult> {
    const {stateRoot: root, slug} = ctx;
    const pilot = job.workflow_mode === "autopilot";
    if (state.remainingEvents) {
        const remaining = state.remainingEvents;
        const stage = state.remainingStage!;
        return save(job, state, db => {
            if (stage === "plan" && !state.planScope) {
                bindPlan(slug, db, job, state);
            }
            delete state.remainingEvents;
            delete state.remainingStage;
            const stopped = recordEvents(db, job, state, stage, remaining);
            if (stopped) {
                return stopped;
            }
            // 实质修订已安排整段交付，返工只计入原预算
            if (delivery.includes(skill) && remaining.some(event => event.type === GUARD_EVENT.CROSS_STAGE_REWORK)) {
                releaseStep(db, state);
                return routeRework(state, stage);
            }
            if (state.step) {
                // 复用签字前的业务停点，后续调用须看到新关口和最新披露
                const step = findJob(db, state.step)!;
                if (step.status === JOB_STATUS.GATE_PENDING && skill !== "plan") {
                    transitionJobStatus(db, step.id, step.status, JOB_STATUS.QUEUED);
                }
                if (pilot && skill === "ship") {
                    state.prHeader = shipHeader(db, job.id, state);
                }
                const assignment = {...JSON.parse(step.assignment), anchor: state.guard!.anchor, prHeader: state.prHeader};
                if (db.run("UPDATE parax_jobs SET assignment=?,updated_at=?,updated_by=? WHERE id=?",
                    [JSON.stringify(assignment), utcNow(), ensureLocalIdentity(db).userId, step.id]).changes !== 1) {
                    throw new Error("Job state changed");
                }
            }
            return JOB_STATUS.RUNNING;
        });
    }
    if (skill === "implement" && isParallelActive(state)) {
        return advanceParallel(job, state);
    }
    if (!state.step) {
        if (pilot && skill === "ship") {
            state.prHeader = shipHeader(root, job.id, state);
        }
        save(job, state, JOB_STATUS.RUNNING, skill);
    }
    const {jobs, runs, action} = await invoke(single, ["resume", state.step!]);
    if (findJob(root, job.id)!.status === JOB_STATUS.BLOCKED) {
        return JOB_STATUS.BLOCKED;
    }
    if (action === "observe_live") {
        return action;
    }
    if (action === GUARD_EVENT.CROSS_STAGE_REWORK) {
        return save(job, state, db => {
            releaseStep(db, state);
            return routeRework(state, skill);
        });
    }
    const step = jobs.find(row => row.id === state.step)!;
    const calls = runs.filter(r => r.job_id === step.id);
    return save(job, state, db => settleStage(ctx, db, job, state, step, calls));
}

/**
 * 将本步事件、关口和下次派发位置一起写入批首
 * @param ctx 本次调度的项目和状态目录
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 本批交接材料
 * @param step 已退出的子步骤
 * @param calls 子步骤各次调用
 * @param recovered 中断时尚未归档的关口回执
 */
function settleStage(ctx: RuntimeContext, db: Database, job: JobRow, state: State, step: JobRow, calls: JobRunRow[],
    recovered?: StepResult["receipt"] & {planPath?: string}): JobStatus {
    const {slug} = ctx;
    const skill = step.skill_name;
    const pilot = job.workflow_mode === "autopilot";
    if ((skill === "implement" || skill === "ship") && step.worktree_branch && step.worktree_branch !== job.worktree_branch) {
        if (updateJobBranch(db, findJob(db, job.id)!, step.worktree_branch, utcNow()) !== 1) {
            throw new Error("Job state changed");
        }
        job.worktree_branch = step.worktree_branch;
    }
    const result: StepResult = JSON.parse(step.result_summary_json!);
    const {qaBase, reason} = result;
    const receipt = recovered ?? result.receipt ?? {};
    const planRef = recovered?.planPath ?? result.planPath;
    const fresh = collectRunEvents(ctx, db, job, state, calls, result);
    const {last} = fresh;
    const events = recovered?.events ?? fresh.events;
    if (skill === "qa" && step.status === JOB_STATUS.COMPLETED && qaBase !== git(job.worktree_path!, "rev-parse", "HEAD").trim()
        && !events.some(e => e.type === GUARD_EVENT.CROSS_STAGE_REWORK)) {
        events.push({type: GUARD_EVENT.CROSS_STAGE_REWORK});
    }
    if (skill === "plan" && planRef) {
        state.planPath = planRef;
        try {
            bindPlan(slug, db, job, state);
        } catch (error) {
            state.reason = (error as Error).message;
            const independent = events.filter(event => event.type !== "decision" && event.type !== "outside_review");
            const deferred = events.filter(event => event.type === "decision" || event.type === "outside_review");
            const stopped = recordEvents(db, job, state, skill, independent, step);
            if (deferred.length && stopped !== JOB_STATUS.BLOCKED) {
                state.remainingStage = skill;
                state.remainingEvents = [...state.remainingEvents ?? [], ...deferred];
            }
            return stopped ?? JOB_STATUS.BLOCKED;
        }
    }
    const stopped = recordEvents(db, job, state, skill, events, step);
    if (stopped) {
        if (stopped === JOB_STATUS.GATE_PENDING) {
            if (skill !== "plan") {
                state.assumptions.push(...receipt.assumptions ?? []);
            }
            // 失败的尝试须重新修复，外审交接仍沿用原步骤
            if (!receipt.reviewPath && state.remainingEvents?.some(event => event.type === GUARD_EVENT.REPAIR_FAILED)) {
                releaseStep(db, state);
            }
        }
        return stopped;
    }
    if (!recovered && result.receiptPath && reason) {
        state.reason = reason;
        return JOB_STATUS.BLOCKED;
    }
    if (step.status === JOB_STATUS.QUEUED) {
        return JOB_STATUS.QUEUED;
    }
    if (receipt.gate || receipt.checkpoint?.kind === "gate") {
        return JOB_STATUS.GATE_PENDING;
    }
    const rework = events.some(e => e.type === GUARD_EVENT.CROSS_STAGE_REWORK);
    const repair = events.some(e => e.type === GUARD_EVENT.REPAIR_FAILED);
    if (rework && last?.status !== RUN_STATUS.OK) {
        routeRework(state, skill);
        delete state.step;
        state.reworkPending = true;
        state.reason = reason ?? last?.status;
        return JOB_STATUS.BLOCKED;
    }
    const decisionHandoff = step.status === JOB_STATUS.GATE_PENDING && hasReviewDecision(step, events)
        && (last?.status === RUN_STATUS.OK || last?.status === RUN_STATUS.INTERRUPTED);
    if (receipt.reviewPath && !rework && (decisionHandoff
        || (last?.status === RUN_STATUS.OK && (repair || (skill === "plan" && events.length))))) {
        return JOB_STATUS.RUNNING;
    }
    if (step.status !== JOB_STATUS.COMPLETED
        && !(last?.status === RUN_STATUS.OK && step.status === JOB_STATUS.BLOCKED && (rework || repair))) {
        state.reason = reason ?? step.status;
        return step.status === JOB_STATUS.GATE_PENDING ? JOB_STATUS.GATE_PENDING : JOB_STATUS.BLOCKED;
    }
    const plan = skill.startsWith("plan-") ? planRow(db, job.project_id, projectPlanRef(state.planPath!, slug)!.planKey) : undefined;
    if (plan) {
        const next = scope(plan);
        if (state.planScope && ((pilot && state.planScope.goals.some(goal => !next.goals.includes(goal)))
            || state.planScope.exclusions.some(item => !next.exclusions.includes(item))
            || state.planScope.acceptanceCriteria.some(item => !next.acceptanceCriteria.includes(item)))) {
            applyJobGuardTx(db, job.id, {type: "hard_stop", reason: "goal_conflict"});
            return JOB_STATUS.BLOCKED;
        }
        if (!pilot && state.planVersion !== plan.updated_at
            && !record(db, job, state, skill, {type: "outside_review", proposal: next})) {
            return JOB_STATUS.BLOCKED;
        }
        state.planVersion = plan.updated_at;
    }
    return finishStage(db, job, state, skill, result, {slug, events, rework, repair, plan});
}

/**
 * 创建自动批次，首行保存关口，子步骤独立认领和验收
 * @param ctx 本次调度的项目和状态目录
 * @param args 运行选项
 */
function start(ctx: RuntimeContext, args: string[]) {
    const {stateRoot: root} = ctx;
    const {values} = parseArgs({args, options: {mode: {type: "string"}, agent: {type: "string", default: "claude"},
        assignment: {type: "string", default: ""}, accept: {type: "string"}, parallel: {type: "string"}, approve: {type: "boolean"}}});
    const {mode, assignment, parallel, approve, accept} = values;
    const agent = AGENT_NAMES.find(a => a === values.agent);
    if (!agent || (mode !== "auto" && mode !== "autopilot") || (!!parallel !== !!approve)
        || (mode === "autopilot" && (!assignment.trim() || accept || parallel))) {
        throw new Error("Invalid automatic mode arguments");
    }
    const cwd = git(process.cwd(), "rev-parse", "--show-toplevel").trimEnd();
    const branch = git(cwd, "symbolic-ref", "--short", "HEAD").trim();
    const state: State = {lane: "single", pending: ["plan"], reviews: [], prunedReviews: [], assumptions: [], audit: []};
    if (parallel) {
        const input = readFileSync(parallel, "utf8");
        const dispatch: ManagedDispatch = JSON.parse(input);
        if (!dispatch.tasks?.length) {
            throw new Error("Missing approved assignments");
        }
        const logs = join(ctx.directory, "logs");
        mkdirSync(logs, {recursive: true});
        state.parallel = join(logs, `${newId()}.json`);
        writeFileSync(state.parallel, input);
    }
    const job = withParaxDb(root, db => withTransaction(db, () => {
        const parent = createJobBatch(db, {
            project_id: ensureJobProject(db, ctx).id, workflow_mode: mode,
            jobs: [{
                skill_name: "plan", assignment, agent_code: agent, execution_mode: "current",
                worktree_branch: branch, worktree_path: cwd, status: mode === "auto" ? JOB_STATUS.GATE_PENDING : JOB_STATUS.QUEUED,
                result_summary_json: JSON.stringify(state),
            }],
        })[0]!;
        if (mode === "autopilot") {
            applyAutopilot(db, parent.id, {type: "start", mode, rawPrompt: assignment});
        }
        return parent;
    }));
    if (accept) {
        acceptPlan(ctx, job, state, accept);
    }
    return findJob(root, job.id)!;
}

/**
 * 结束已被修订或返工替代的子步骤等待
 * @param db 父任务写连接
 * @param state 本批交接材料
 */
function releaseStep(db: Database, state: State) {
    const step = state.step && findJob(db, state.step);
    if (step && step.status === JOB_STATUS.GATE_PENDING) {
        transitionJobStatus(db, step.id, step.status, JOB_STATUS.BLOCKED);
    }
    delete state.step;
}

/**
 * 签字后从最早受影响的评审重走，纯文字修订沿用已通过的终审
 * @param db 父任务写连接
 * @param job 批首任务
 * @param state 修订前的版次与待办
 * @param plan 用户刚签字的正式方案
 * @param planRef 本次签字的方案引用
 */
function revise(db: Database, job: JobRow, state: State, plan: PlanRow, planRef: string) {
    const {changeType, guard, pending} = state;
    const current = pending[0]!;
    const next = scope(plan);
    const replaced = planRef !== state.planPath;
    const scopeChanged = replaced || !isDeepStrictEqual(next, state.planScope);
    const changed = scopeChanged || state.planVersion !== plan.updated_at || (changeType && changeType !== "wording");
    if (replaced || current !== "plan") {
        if (changed) {
            releaseStep(db, state);
            const first = {scope: "plan-review", design: "plan-design-review", behavior: "plan-case-review",
                architecture: "plan-eng-review", wording: "plan-review"};
            const affected = first[scopeChanged ? "scope" : changeType ?? "scope"];
            let from = PLAN_REVIEW_PHASES.findIndex(phase => phase === current || phase === affected);
            // 终审前缩短重评链时，已选阶段缺少记录就从该阶段补起
            if (current.startsWith("plan-") && from > 0) {
                const rows = branchReviews(db, job, plan.id, state.reviewSince ?? job.created_at);
                const missing = PLAN_REVIEW_PHASES.slice(0, from).findIndex(phase =>
                    state.reviews.includes(phase) && !rows.some(row => row.kind === phase));
                if (missing >= 0) {
                    from = missing;
                }
            }
            const reviews = PLAN_REVIEW_PHASES.slice(Math.max(0, from));
            state.reviews = job.workflow_mode === "autopilot" ? [...reviews, "qa"] : reviews;
            if (reviews.includes("plan-design-review")) {
                state.prunedReviews = [];
            }
            state.pending = [...reviews, ...delivery];
            delete state.parallel;
            state.lane = "single";
            delete state.prHeader;
            state.reviewSince = utcNow();
        } else if (delivery.includes(current) && guard!.approvals.some(a => a.gate === APPROVAL_GATE.AUTOPLAN_FINAL_APPROVE
            && a.gateVersion === guard!.anchor.gateVersion - 1)) {
            applyJobGuardTx(db, job.id, {type: "approve", decision: {gate: APPROVAL_GATE.AUTOPLAN_FINAL_APPROVE,
                gateVersion: guard!.anchor.gateVersion, source: APPROVAL_SOURCE.AUTO_POLICY, reason: "No substantive Plan change"}});
        }
    }
    state.planPath = planRef;
    state.planVersion = plan.updated_at;
    state.planScope = next;
    delete state.awaitingRevision;
    delete state.changeType;
}

/**
 * 续接批首关口，已停止或尚未获准时保留原现场
 * @param ctx 本次调度的项目和状态目录
 * @param job 批首任务
 * @param command 用户请求的动作
 */
async function drive(ctx: RuntimeContext, job: JobRow, command: string) {
    const {stateRoot: root, slug} = ctx;
    let state = stateOf(job);
    if (job.status === JOB_STATUS.COMPLETED || job.status === JOB_STATUS.CANCELLED || job.status === JOB_STATUS.FAILED
        || state.guard?.stop || state.guard?.tripped) {
        return;
    }
    if (command === "stop") {
        save(job, {...state, reason: "Stopped"}, JOB_STATUS.BLOCKED);
        if (state.step) {
            await invoke(single, ["stop", state.step]);
        } else if (isParallelActive(state)) {
            await invoke(cli, ["stop", state.parallelBatch]);
        }
        return;
    }
    if (state.supervisorPid && isProcessAlive(state.supervisorPid)) {
        return "observe_live";
    }
    if (!state.guard) {
        if (job.status === JOB_STATUS.BLOCKED) {
            save(job, state, db => {
                transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED);
                return JOB_STATUS.GATE_PENDING;
            });
        }
        if (!acceptPlan(ctx, job, state)) {
            return;
        }
    } else if (state.awaitingRevision) {
        if (isParallelActive(state)) {
            if (!reconcilePendingWorkers(state.parallelBatch, recordWorkerEvents)) {
                return "observe_live";
            }
            state = stateOf(findJob(root, job.id)!);
            if (state.guard?.stop || state.guard?.tripped) {
                return;
            }
        }
        const gateVersion = state.guard!.anchor.gateVersion;
        const prefix = `Plan Accept v${gateVersion} `;
        const signed = filterByScope(readActive(root, slug), {branch: job.worktree_branch ?? undefined})
            .findLast(d => d.source === "user" && d.session === job.batch_id
                && d.decision?.startsWith(prefix) && d.date >= job.updated_at);
        const planRef = signed?.decision?.slice(prefix.length);
        const ref = planRef && projectPlanRef(planRef, slug);
        if (!signed || !ref || !state.planPath || (job.status !== JOB_STATUS.GATE_PENDING && job.status !== JOB_STATUS.BLOCKED)) {
            return;
        }
        const plan = readPlanRow(root, slug, ref.planKey);
        if (signed.date < plan.updated_at || (planRef !== state.planPath
            && plan.supersedes_id !== readPlanRow(root, slug, projectPlanRef(state.planPath, slug)!.planKey).id)) {
            return;
        }
        save(job, state, db => {
            if (job.status === JOB_STATUS.BLOCKED) {
                transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED);
            }
            applyJobGuardTx(db, job.id, {type: "approve",
                decision: {gate: APPROVAL_GATE.PLAN_ACCEPT, gateVersion, source: APPROVAL_SOURCE.HUMAN_SIGNED}});
            revise(db, job, state, plan, planRef);
            return JOB_STATUS.QUEUED;
        });
    } else if (job.status === JOB_STATUS.BLOCKED && state.reason !== "Stopped"
        && !state.step && !isParallelActive(state) && !state.reworkPending) {
        return;
    } else if (job.status === JOB_STATUS.BLOCKED || job.status === JOB_STATUS.GATE_PENDING) {
        withParaxDb(root, db => transitionJobStatus(db, job.id, job.status, JOB_STATUS.QUEUED));
    }
    delete state.reason;
    delete state.reworkPending;
    state.supervisorPid = process.pid;
    save(job, state, JOB_STATUS.RUNNING);
    let result: AdvanceResult = JOB_STATUS.RUNNING;
    try {
        if (git(job.worktree_path!, "status", "--porcelain", "-unormal").trim() && !state.step && !isParallelActive(state)) {
            result = save(job, state, db => applyJobGuardTx(db, job.id, {type: "hard_stop", reason: "unknown_dirty_tree"}).status);
        }
        if (state.step) {
            const {jobs, runs} = readBatchSnapshot(root, job.batch_id)!;
            const step = jobs.find(row => row.id === state.step)!;
            const calls = runs.filter(run => run.job_id === step.id);
            result = await reconcileStepOwner(step, calls.at(-1)) ?? JOB_STATUS.RUNNING;
            if (result === JOB_STATUS.RUNNING) {
                const gate = checkManagedReceipt(root, step.id, true);
                if (gate) {
                    if ((step.skill_name === "implement" || step.skill_name === "ship")
                        && gate.events?.some(event => event.type === GUARD_EVENT.PLAN_REVISION)) {
                        currentBranch(step);
                    }
                    result = save(job, state, db => settleStage(ctx, db, job, state, step, calls, gate));
                }
            }
        }
        if (result === JOB_STATUS.RUNNING && !isParallelActive(state)) {
            await openMonitorIfEnabled(job.batch_id);
        }
        while (result === JOB_STATUS.RUNNING) {
            const skill = state.pending[0]!;
            // 已建的并行批次由子调度先探活，再核对同一份方案版次
            if (!isParallelActive(state) && state.planPath && state.planVersion) {
                const plan = readPlanRow(root, slug, projectPlanRef(state.planPath, slug)!.planKey);
                if (plan.updated_at !== state.planVersion && !(state.step && skill.startsWith("plan-")
                    && publishedPhaseRevision(findJob(root, state.step)!, plan))) {
                    state.reason = "Plan changed after approval";
                    result = JOB_STATUS.BLOCKED;
                    break;
                }
            }
            if (skill === "implement" && state.parallel && !state.parallelBatch) {
                engineeringReady(ctx, job, state);
                result = save(job, state, db => {
                    const batch = dispatchParallel(state.parallel!, true, {db, id: job.id, planPath: state.planPath!, planVersion: state.planVersion!});
                    if (typeof batch !== "string") {
                        state.reason = "unmatched";
                        return JOB_STATUS.BLOCKED;
                    }
                    state.parallelBatch = batch;
                    const reason = "Use the approved parallel assignments after engineering review";
                    applyJobGuardTx(db, job.id, {type: "approve", decision: {gate: APPROVAL_GATE.AUTOPLAN_FINAL_APPROVE,
                        gateVersion: state.guard!.anchor.gateVersion, source: APPROVAL_SOURCE.AUTO_POLICY, reason}});
                    record(db, job, state, skill, {type: "decision", reason});
                    return JOB_STATUS.RUNNING;
                });
                if (result === JOB_STATUS.BLOCKED) {
                    break;
                }
            }
            if (delivery.includes(skill) && !hasFinalApproval(state.guard!)) {
                state.reason = "Current Autoplan final approval required";
                result = JOB_STATUS.BLOCKED;
                break;
            }
            if (skill === "implement" && state.lane === "single") {
                const {jobs, runs} = readBatchSnapshot(root, job.batch_id)!;
                if (!jobs.some(step => step.skill_name === skill && step.created_at >= (state.reviewSince ?? job.created_at)
                    && runs.some(run => run.job_id === step.id))) {
                    engineeringReady(ctx, job, state);
                }
            }
            result = await advance(ctx, job, state, skill);
        }
    } catch (error) {
        result = JOB_STATUS.BLOCKED;
        state = stateOf(findJob(root, job.id)!);
        state.reason = (error as Error).message;
    }
    delete state.supervisorPid;
    if (result === "observe_live") {
        save(job, state, JOB_STATUS.RUNNING);
        return result;
    }
    save(job, state, result);
}

/**
 * 识别自动档与已登记的自动批次，其余沿用原单路和并行入口
 * @param command 公共子命令
 * @param args 命令参数
 */
export async function handleMode(command: string, args: string[]) {
    const ctx = runtimeContext();
    const {stateRoot: root, slug} = ctx;
    const mode = args.find(a => a.startsWith("--mode="))?.slice(7)
        ?? (args.includes("--mode") ? args[args.indexOf("--mode") + 1] : undefined);
    let job: JobRow | undefined;
    if (command === "orchestrate" && (mode === "auto" || mode === "autopilot")) {
        job = start(ctx, args);
    } else if ((command === "resume" || command === "stop") && args[0]) {
        job = readBatchSnapshot(root, findJob(root, args[0])?.batch_id ?? args[0])?.jobs[0];
    }
    if (!job || (job.workflow_mode !== "auto" && job.workflow_mode !== "autopilot")) {
        return (command !== "orchestrate" || args.some(a => a === "--parallel" || a.startsWith("--parallel=")))
            && handleParallel(command, args, recordWorkerEvents);
    }
    if (command !== "orchestrate" && (args.length !== 1
        || job.project_id !== withParaxDbReadOnly(root, db => findProject(db, slug)?.id, "snapshot"))) {
        throw new Error("Invalid job or batch");
    }
    const observed = await drive(ctx, job, command);
    const snapshot = readBatchSnapshot(root, job.batch_id)!;
    const action = observed ?? snapshot.jobs[0]!.status;
    await closeBatchPanesIfSettled(job.batch_id, action);
    await Bun.write(Bun.stdout, JSON.stringify({action, active: countActiveJobRuns(root), ...snapshot}) + "\n");
    if (action === JOB_STATUS.BLOCKED && command !== "stop") {
        process.exitCode = 1;
    }
    return true;
}

// Ship 在发送前用当前回执生成正文前言，不写平台
if (import.meta.main) {
    const [, , jobId, receiptPath] = process.argv;
    if (!jobId || !receiptPath) {
        throw new Error("Usage: mode-router.ts <job-id> <receipt-path>");
    }
    const root = paraxStateRoot();
    const job = findJob(root, jobId);
    if (!job) {
        throw new Error(`Unknown job: ${jobId}`);
    }
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
    const state = stateOf(job);
    if (hasShipGate(state, receipt)) {
        throw new Error("Ship requires a gate decision before delivery");
    }
    await Bun.write(Bun.stdout, shipHeader(root, job.id, state, receipt));
}
