/**
 * @fileoverview 按批锁定运行模式，把自动档的关口和实盘交付接到单路与并行调度
 */
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {parseArgs} from "node:util";
import {AGENT_NAMES} from "../agents/driver";
import {
    ensureProject, findProject, newId, projectStateDir, utcNow, withParaxDb, withParaxDbReadOnly, withTransaction,
    type JobRow, type JobRunRow, type PlanRow,
} from "../db";
import {readActive} from "../decision-log";
import {PLAN_REVIEW_PHASES, projectPlanRef, readPlanRow} from "../artifacts/plan-artifact";
import {deriveSlug, mainWorktree, paraxStateRoot} from "../config/settings";
import {applyJobGuard, APPROVAL_SOURCE, freezeAnchor, type Guard} from "./mode-guard";
import {branchReviews} from "./runtime-evidence";
import {handleParallel, type Dispatch} from "./batch-runner";
import {closeBatchPanesIfSettled, MONITOR_NESTED_ENV, openMonitorIfEnabled} from "./monitor-tmux";
import {runAuto} from "./mode-auto";
import {
    applyAutopilot, checkManagedReceipt, hasShipGate, shipHeader, type AutopilotEvent, type ManagedEvent as Event,
} from "./mode-autopilot";
import {isProcessAlive} from "./runtime-process";
import {reconcileStepOwner} from "./runtime-runner";
import {
    countActiveJobRuns, createJobBatch, enqueueManagedStage, findJob, readBatchSnapshot,
    replaceJobSummary, transitionJobStatus, workerBatch,
} from "./runtime-store";
import {
    ENG_REVIEW_MAX_AGE_MS, JOB_STATUS, RUN_STATUS, runLogPath, TRANSIENT_FAILURE_PATTERN, type JobSkill, type JobStatus,
} from "./runtime-types";
import {git} from "./batch-worktree";

const root = paraxStateRoot();
const slug = deriveSlug();
const single = join(import.meta.dir, "./runtime-runner.ts");
const cli = join(import.meta.dir, "../../bin/parax.ts");
type AdvanceResult = JobStatus | "observe_live";
type Selection = Extract<AutopilotEvent, {type: "prepare_pr"}>;
type PlanScope = {goals: string[]; exclusions: string[]; acceptanceCriteria: string[]};
type ManagedDispatch = Pick<Dispatch, "planKey" | "phases" | "tasks">;
type StepResult = {
    eventRun?: string;
    receipt?: {
        events?: Event[];
        assumptions?: string[];
        change?: Extract<AutopilotEvent, {type: "reviews"}>["change"];
        ui?: boolean;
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
    planScope?: PlanScope;
    lane: Selection["lane"];
    parallel?: string;
    parallelBatch?: string;
    workerPid?: number;
    awaitingRevision?: boolean;
    remainingEvents?: Event[];
    pending: JobSkill[];
    step?: string;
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
 * 在父任务上保留最新关口，派发时同事务登记本步供单路认领
 * @param job 批首任务
 * @param state 当前交接材料
 * @param target 父任务状态
 * @param skill 本次新增的子步骤
 */
function save(job: JobRow, state: State, target: JobStatus, skill?: JobSkill) {
    withParaxDb(root, db => withTransaction(db, () => {
        const current = findJob(db, job.id)!;
        const latest = stateOf(current);
        if (target === JOB_STATUS.RUNNING && (current.status === JOB_STATUS.BLOCKED
            || (latest.supervisorPid && latest.supervisorPid !== process.pid && isProcessAlive(latest.supervisorPid)))) {
            throw new Error("Automatic batch stopped or already running");
        }
        state.guard = latest.guard;
        if (state.guard && state.planScope) {
            const {anchor} = state.guard;
            const goals = job.workflow_mode === "auto" ? state.planScope.goals : anchor.goals;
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
                    + "hard_stop {reason}, plan_revision {gateVersion}, "
                    + "repair_failed {caseKey,failureKind,title,patch,failureLog} or cross_stage_rework. "
                    + "Return at each repair or rework. Plan: include change {files,changedLines,ui,architecture,schema,publicApi}. "
                    + "Plan Review: include ui. Publish each selected phase and its review."
                    + (state.prHeader ? " Ship: before creating or updating the PR, save all assumptions and events to receiptPath. "
                        + "Run prHeaderCommand with receiptPath as the last argument. Prepend its stdout verbatim to Summary. "
                        + "Use that same body for checks, submission and platform readback." : "")});
            enqueueManagedStage(db, job, state.step, skill, assignment, JSON.stringify({planPath: state.planPath}));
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
    }));
}

/**
 * 提取正式方案中不得由评审删改的约定
 * @param plan 正式方案记录
 */
function scope(plan: PlanRow): PlanScope {
    return {goals: [plan.problem_statement || plan.title], exclusions: plan.non_goals ? [plan.non_goals] : [],
        acceptanceCriteria: plan.success_criteria ? [plan.success_criteria] : []};
}

/**
 * 只认本项目有效的本人决定，绑定本轮正式计划与原话
 * @param job 持有接受关口的任务
 * @param state 本批分工及审批上下文
 * @param accept 交棒时指定的决定编号
 */
function acceptPlan(job: JobRow, state: State, accept?: string) {
    const answer = readActive(root, slug).findLast(d => d.source === "user" && (accept ? d.id === accept : d.session === job.batch_id)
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
    applyJobGuard(root, job.id, {type: "lock", anchor});
    applyJobGuard(root, job.id, {type: "approve",
        decision: {gate: "plan_accept", gateVersion: 1, source: APPROVAL_SOURCE.HUMAN_SIGNED}});
    const dispatch: ManagedDispatch | undefined = state.parallel ? JSON.parse(readFileSync(state.parallel, "utf8")) : undefined;
    const tasks = dispatch?.tasks;
    const route = runAuto(root, job.id, {explicitParallelDispatch: !!tasks,
        assignments: tasks?.map(t => ({agent_code: t.agentCode, assignment: t.taskKey}))});
    if (route.status !== "running" || (state.parallel && route.lane !== "parallel")) {
        throw new Error("Missing approved assignments");
    }
    state.lane = route.lane;
    state.reviews = dispatch ? dispatch.phases.map(p => p.phase) : PLAN_REVIEW_PHASES;
    state.pending = route.lane === "parallel" ? [...delivery] : [...state.reviews, ...delivery];
    return true;
}

/**
 * 正式方案和工程结论须匹配本分支、提交和本轮交接
 * @param job 批首任务
 * @param state 记录评审结果的本轮回执
 */
function engineeringReady(job: JobRow, state: State) {
    const plan = readPlanRow(root, slug, projectPlanRef(state.planPath!, slug)!.planKey);
    const rows = withParaxDbReadOnly(root, db => branchReviews(db, job, plan.id, state.parallel ? "" : job.created_at))!;
    const row = rows.find(r => r.kind === "plan-eng-review");
    if (state.reviews.some(phase => phase !== "qa" && !rows.some(r => r.kind === phase))) {
        throw new Error("Missing selected phase review");
    }
    if (plan.branch !== job.worktree_branch || row?.status !== "clean" || Date.now() - Date.parse(row.created_at) > ENG_REVIEW_MAX_AGE_MS
        || row.commit_sha !== git(job.worktree_path!, "rev-parse", "--short", "HEAD").trim()) {
        throw new Error("Current clean engineering review required");
    }
    state.planVersion = plan.updated_at;
}

/**
 * 只接收工作步骤的业务事件，批准和交付由父控掌握
 * @param job 批首任务
 * @param state 决定审计与待执行步骤
 * @param stage 回执所属阶段
 * @param event 子步骤上报的事件
 */
function record(job: JobRow, state: State, stage: JobSkill, event: Event) {
    if (!["decision", "hard_stop", "outside_review", "repair_failed", "technical_retry", "cross_stage_rework", "plan_revision"]
        .includes(event.type)) {
        throw new Error("Invalid managed event");
    }
    if (job.workflow_mode === "auto") {
        const phase = stage === "plan" || stage.startsWith("plan-") ? "autoplan" : stage;
        const result = runAuto(root, job.id, {events: [event.type === "decision" ? {...event, stage: phase} : event]});
        if (result.status === "running") {
            state.audit.push(...result.audit);
            return true;
        }
        return false;
    }
    const outcome = applyJobGuard(root, job.id, event.type === "decision"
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
 * @param job 批首任务
 * @param state 本轮决定与计数
 * @param skill 回执所属阶段
 * @param events 本次待处理的事件
 * @param step 恢复时已确认退出的子任务
 */
function recordEvents(job: JobRow, state: State, skill: JobSkill, events: Event[], step?: JobRow): JobStatus | undefined {
    const stop = events.find(event => event.type === "hard_stop");
    if (stop) {
        if (step?.status === JOB_STATUS.RUNNING || step?.status === JOB_STATUS.REVIEWING) {
            withParaxDb(root, db => transitionJobStatus(db, step.id, step.status, JOB_STATUS.BLOCKED));
        }
        applyJobGuard(root, job.id, stop);
        return JOB_STATUS.BLOCKED;
    }
    // 返工和其他决定等本版获批后再执行，保留它们的相对顺序
    const revision = events.find(event => event.type === "plan_revision");
    const ordered = revision ? [revision, ...events.filter(event => event !== revision)] : events;
    for (const [index, event] of ordered.entries()) {
        if (!record(job, state, skill, event)) {
            if (findJob(root, job.id)!.status === JOB_STATUS.BLOCKED) {
                return JOB_STATUS.BLOCKED;
            }
            state.awaitingRevision = true;
            state.remainingEvents = ordered.slice(index + 1);
            return JOB_STATUS.GATE_PENDING;
        }
    }
}

// Ship 在发送前用当前回执生成正文前言，不写平台
if (import.meta.main) {
    const job = findJob(root, process.argv[2]!)!;
    const receipt = JSON.parse(readFileSync(process.argv[3]!, "utf8"));
    const state = stateOf(job);
    if (hasShipGate(state, receipt)) {
        throw new Error("Ship requires a gate decision before delivery");
    }
    await Bun.write(Bun.stdout, shipHeader(root, job.id, state, receipt));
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
        save(owner.job, owner.state, JOB_STATUS.RUNNING);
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
 * @param dispatchPath 本批获批的分工文件路径
 */
async function advanceParallel(job: JobRow, state: State, dispatchPath: string): Promise<AdvanceResult> {
    const dispatch: ManagedDispatch = JSON.parse(readFileSync(dispatchPath, "utf8"));
    if (dispatch.planKey !== projectPlanRef(state.planPath!, slug)!.planKey) {
        throw new Error("Dispatch Plan changed");
    }
    const args = state.parallelBatch ? ["resume", state.parallelBatch] : ["orchestrate", "--parallel", dispatchPath, "--approve"];
    const batch = await invoke(cli, args, {job, state});
    delete state.workerPid;
    state.parallelBatch ??= batch.jobs?.[0]?.batch_id;
    if (findJob(root, job.id)!.status === JOB_STATUS.BLOCKED) {
        return "blocked";
    }
    if (batch.action === "queued" || batch.action === "observe_live") {
        return batch.action;
    }
    if (batch.action !== "completed") {
        state.reason = batch.action;
        return "blocked";
    }
    state.pending.shift();
    delete state.parallel;
    return "running";
}

/**
 * 按上次处理的调用位置收集新事件和技术重试
 * @param job 批首任务
 * @param state 上次处理的调用记录
 * @param calls 当前步骤的历次调用
 * @param result 当前步骤的回执和错误信息
 */
function collectRunEvents(job: JobRow, state: State, calls: JobRunRow[], result: StepResult) {
    const {receipt = {}} = result;
    const last = calls.at(-1);
    const fresh = calls.slice(calls.findIndex(r => r.id === state.lastRun) + 1);
    const events: Event[] = fresh.some(call => call.id === result.eventRun) ? receipt.events ?? [] : [];
    // 同一步骤恢复成功后，最终回执只保留末次日志
    for (const call of fresh) {
        if (call.status === RUN_STATUS.NETWORK_ERROR || call.status === RUN_STATUS.RATE_LIMITED) {
            applyJobGuard(root, job.id, {type: "technical_retry", reason: call.status});
        } else if (call.status === RUN_STATUS.FAILED) {
            const log = runLogPath(join(projectStateDir(root, slug), "logs"), call.id, "stderr");
            if (existsSync(log) && TRANSIENT_FAILURE_PATTERN.test(readFileSync(log, "utf8"))) {
                applyJobGuard(root, job.id, {type: "technical_retry", reason: "5xx"});
            }
        }
    }
    state.lastRun = last?.id;
    return {events, last};
}

/**
 * 验收通过后更新后续评审、批准记录或交付结果
 * @param job 批首任务
 * @param state 本轮关口与待执行步骤
 * @param skill 已验收的步骤
 * @param result 步骤回执与交付地址
 */
function finishStage(job: JobRow, state: State, skill: JobSkill, result: StepResult): JobStatus {
    const {receipt = {}, url} = result;
    const pilot = job.workflow_mode === "autopilot";
    if (skill === "plan-eng-review") {
        engineeringReady(job, state);
    }
    state.pending.shift();
    if (skill === "plan") {
        const choice = applyAutopilot(root, job.id, {type: "reviews", change: receipt.change!});
        if (!("reviews" in choice)) {
            return JOB_STATUS.BLOCKED;
        }
        state.reviews = choice.reviews;
        state.prunedReviews = choice.prunedReviews;
        state.pending = [...choice.reviews.filter(s => s !== "qa"), ...delivery];
        if (state.guard!.anchor.gateVersion === 1) {
            applyAutopilot(root, job.id, {type: "approve", gate: "plan_accept", gateVersion: 1, reason: "Plan within the locked request"});
        }
    } else if (skill === "plan-review" && !pilot && receipt.ui === false) {
        state.reviews = state.reviews.filter(s => s !== "plan-design-review");
        state.pending = state.pending.filter(s => s !== "plan-design-review");
    } else if (skill === "plan-eng-review") {
        const decision: Guard["approvals"][number] = {
            gate: "autoplan_final_approve", gateVersion: state.guard!.anchor.gateVersion,
            source: APPROVAL_SOURCE.AUTO_POLICY, reason: "Selected reviews published and engineering clean",
        };
        applyJobGuard(root, job.id, {type: "approve", decision});
        if (!pilot) {
            record(job, state, skill, {type: "decision", reason: decision.reason});
        }
    } else if (skill === "ship") {
        if (pilot) {
            state.prHeader = shipHeader(root, job.id, state);
        }
        if (!url || (pilot && !receipt.body?.startsWith(state.prHeader!))) {
            throw new Error("Missing verified PR or disclosure");
        }
        const end = pilot ? applyAutopilot(root, job.id, {type: "verified_pr", url})
            : runAuto(root, job.id, {events: [{type: "delivery", verified: true, prUrl: url}]});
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
function routeRework(state: State, skill: JobSkill) {
    if (skill !== "qa" && skill !== "review") {
        throw new Error("Rework requires a Review or QA return");
    }
    state.pending = delivery.slice(skill === "qa" ? 1 : 0);
    return "running" as const;
}

/**
 * 主步退出后先处理停手事件，再按已核实的产物交接
 * @param job 批首任务
 * @param state 本轮决定与计数
 * @param skill 当前步骤
 */
async function advance(job: JobRow, state: State, skill: JobSkill): Promise<AdvanceResult> {
    const pilot = job.workflow_mode === "autopilot";
    if (state.remainingEvents) {
        const remaining = state.remainingEvents;
        delete state.remainingEvents;
        const stopped = recordEvents(job, state, skill, remaining);
        if (stopped) {
            return stopped;
        }
        if (remaining.some(event => event.type === "cross_stage_rework")) {
            return routeRework(state, skill);
        }
    }
    if (skill === "implement" && state.parallel) {
        return advanceParallel(job, state, state.parallel);
    }
    if (!state.step) {
        if (pilot && skill === "ship") {
            state.prHeader = shipHeader(root, job.id, state);
        }
        save(job, state, JOB_STATUS.RUNNING, skill);
    }
    const {jobs, runs, action} = await invoke(single, ["resume", state.step!]);
    if (findJob(root, job.id)!.status === JOB_STATUS.BLOCKED) {
        return "blocked";
    }
    if (action === "observe_live") {
        return action;
    }
    const step = jobs.find(row => row.id === state.step)!;
    const result: StepResult = JSON.parse(step.result_summary_json!);
    const {receipt = {}, planPath, qaBase, reason} = result;
    const calls = runs.filter(r => r.job_id === step.id);
    const {events, last} = collectRunEvents(job, state, calls, result);
    if (skill === "qa" && step.status === JOB_STATUS.COMPLETED && qaBase !== git(job.worktree_path!, "rev-parse", "HEAD").trim()
        && !events.some(e => e.type === "cross_stage_rework")) {
        events.push({type: "cross_stage_rework"});
    }
    if (skill === "plan" && planPath) {
        state.planPath = planPath;
        const plan = readPlanRow(root, slug, projectPlanRef(planPath, slug)!.planKey);
        state.planVersion = plan.updated_at;
        if (!state.planScope) {
            // 同一回执里的提案也要按正式方案的限制判断
            state.planScope = scope(plan);
            save(job, state, JOB_STATUS.RUNNING);
        }
    }
    const stopped = recordEvents(job, state, skill, events);
    if (stopped) {
        if (stopped === JOB_STATUS.GATE_PENDING && skill !== "plan") {
            state.assumptions.push(...receipt.assumptions ?? []);
        }
        return stopped;
    }
    if (step.status === JOB_STATUS.QUEUED) {
        return "queued";
    }
    const rework = events.some(e => e.type === "cross_stage_rework");
    const repair = events.some(e => e.type === "repair_failed");
    if (step.status !== JOB_STATUS.COMPLETED
        && !(last?.status === RUN_STATUS.OK && step.status === JOB_STATUS.BLOCKED && (rework || repair))) {
        state.reason = reason ?? step.status;
        return step.status === JOB_STATUS.GATE_PENDING ? "gate_pending" : "blocked";
    }
    delete state.step;
    state.assumptions.push(...receipt.assumptions ?? []);
    if (skill.startsWith("plan-") && state.planPath) {
        const plan = readPlanRow(root, slug, projectPlanRef(state.planPath, slug)!.planKey);
        if (state.planScope && ((pilot && state.planScope.goals.some(goal => !scope(plan).goals.includes(goal)))
            || state.planScope.exclusions.some(item => !plan.non_goals?.includes(item))
            || state.planScope.acceptanceCriteria.some(item => !plan.success_criteria?.includes(item)))) {
            applyJobGuard(root, job.id, {type: "hard_stop", reason: "goal_conflict"});
            return "blocked";
        }
        if (!pilot && state.planVersion !== plan.updated_at
            && !record(job, state, skill, {type: "outside_review", proposal: scope(plan)})) {
            return "blocked";
        }
        state.planVersion = plan.updated_at;
    }
    if (rework) {
        return routeRework(state, skill);
    }
    if (repair) {
        return "running";
    }
    return finishStage(job, state, skill, result);
}

/**
 * 创建自动批次，首行保存关口，子步骤独立认领和验收
 * @param args 运行选项
 */
function start(args: string[]) {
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
        const logs = join(projectStateDir(root, slug), "logs");
        mkdirSync(logs, {recursive: true});
        state.parallel = join(logs, `${newId()}.json`);
        writeFileSync(state.parallel, input);
    }
    const localPath = mainWorktree(root, cwd, cwd);
    const job = withParaxDb(root, db => createJobBatch(db, {
        project_id: ensureProject(db, {slug, localPath}).id, workflow_mode: mode,
        jobs: [{
            skill_name: "plan", assignment, agent_code: agent, execution_mode: "current",
            worktree_branch: branch, worktree_path: cwd, status: mode === "auto" ? JOB_STATUS.GATE_PENDING : JOB_STATUS.QUEUED,
            result_summary_json: JSON.stringify(state),
        }],
    })[0]!);
    if (mode === "autopilot") {
        applyAutopilot(root, job.id, {type: "start", mode, rawPrompt: assignment});
    } else if (accept && acceptPlan(job, state, accept)) {
        save(job, state, JOB_STATUS.QUEUED);
    }
    return findJob(root, job.id)!;
}

/**
 * 续接批首关口，已停止或尚未获准时保留原现场
 * @param job 批首任务
 * @param command 用户请求的动作
 */
async function drive(job: JobRow, command: string) {
    const state = stateOf(job);
    if (job.status === JOB_STATUS.COMPLETED || state.guard?.stop || state.guard?.tripped) {
        return;
    }
    const {workerPid} = state;
    if (workerPid && !state.parallelBatch) {
        state.parallelBatch = withParaxDbReadOnly(root, db => workerBatch(db, job.project_id, workerPid)) ?? undefined;
    }
    if (command === "stop") {
        save(job, {...state, reason: "Stopped"}, JOB_STATUS.BLOCKED);
        if (state.step) {
            await invoke(single, ["stop", state.step]);
        } else if (state.parallel && state.parallelBatch) {
            await invoke(cli, ["stop", state.parallelBatch]);
        }
        return;
    }
    if (state.supervisorPid && isProcessAlive(state.supervisorPid)) {
        return;
    }
    if (!state.guard && job.status === JOB_STATUS.BLOCKED) {
        withParaxDb(root, db => transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED));
        save(job, state, JOB_STATUS.GATE_PENDING);
    }
    if (!state.guard && !acceptPlan(job, state)) {
        return;
    }
    if (state.awaitingRevision) {
        const gateVersion = state.guard!.anchor.gateVersion;
        const signed = readActive(root, slug).findLast(d => d.source === "user" && d.session === job.batch_id
            && d.decision === `Plan Accept v${gateVersion} ${state.planPath}` && d.date >= job.updated_at);
        if (!signed || !state.planPath || (job.status !== JOB_STATUS.GATE_PENDING && job.status !== JOB_STATUS.BLOCKED)) {
            return;
        }
        const plan = readPlanRow(root, slug, projectPlanRef(state.planPath, slug)!.planKey);
        if (signed.date < plan.updated_at || plan.branch !== job.worktree_branch) {
            return;
        }
        state.planVersion = plan.updated_at;
        if (job.workflow_mode === "auto") {
            state.planScope = scope(plan);
        } else if (state.planScope) {
            state.planScope.goals = scope(plan).goals;
        }
        if (job.status === JOB_STATUS.BLOCKED) {
            withParaxDb(root, db => transitionJobStatus(db, job.id, JOB_STATUS.BLOCKED, JOB_STATUS.QUEUED));
        }
        applyJobGuard(root, job.id, {type: "approve",
            decision: {gate: "plan_accept", gateVersion, source: APPROVAL_SOURCE.HUMAN_SIGNED}});
        delete state.awaitingRevision;
        if (state.pending[0] !== "plan") {
            delete state.step;
        }
    } else if (state.guard && job.status === JOB_STATUS.BLOCKED && state.reason !== "Stopped" && !state.step && !state.parallelBatch) {
        return;
    } else if (state.guard && (job.status === JOB_STATUS.BLOCKED || job.status === JOB_STATUS.GATE_PENDING)) {
        withParaxDb(root, db => transitionJobStatus(db, job.id, job.status, JOB_STATUS.QUEUED));
    }
    delete state.reason;
    state.supervisorPid = process.pid;
    save(job, state, JOB_STATUS.RUNNING);
    let result: AdvanceResult = "running";
    try {
        if (git(job.worktree_path!, "status", "--porcelain").trim() && !state.step && !state.parallelBatch) {
            applyJobGuard(root, job.id, {type: "hard_stop", reason: "unknown_dirty_tree"});
            result = "blocked";
        }
        if (state.step) {
            const {jobs, runs} = readBatchSnapshot(root, job.batch_id)!;
            const step = jobs.find(row => row.id === state.step)!;
            const calls = runs.filter(run => run.job_id === step.id);
            result = await reconcileStepOwner(step, calls.at(-1)) ?? "running";
            if (result === "running") {
                const gate = checkManagedReceipt(root, step.id);
                if (gate) {
                    collectRunEvents(job, state, calls, {});
                    result = recordEvents(job, state, step.skill_name, gate, step)!;
                }
            }
        }
        while (result === "running") {
            const skill = state.pending[0]!;
            // 已建的并行批次由子调度先探活，再核对同一份方案版次
            if (!(state.parallel && state.parallelBatch) && state.planPath && state.planVersion
                && readPlanRow(root, slug, projectPlanRef(state.planPath, slug)!.planKey).updated_at !== state.planVersion) {
                state.reason = "Plan changed after approval";
                result = "blocked";
                break;
            }
            if (skill === "implement" && state.parallel && !state.parallelBatch) {
                engineeringReady(job, state);
                record(job, state, skill, {type: "decision", reason: "Use the approved parallel assignments after engineering review"});
            }
            result = await advance(job, state, skill);
        }
    } catch (error) {
        result = "blocked";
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
    const mode = args.find(a => a.startsWith("--mode="))?.slice(7)
        ?? (args.includes("--mode") ? args[args.indexOf("--mode") + 1] : undefined);
    let job: JobRow | undefined;
    if (command === "orchestrate" && (mode === "auto" || mode === "autopilot")) {
        job = start(args);
    } else if ((command === "resume" || command === "stop") && args[0]) {
        job = readBatchSnapshot(root, findJob(root, args[0])?.batch_id ?? args[0])?.jobs[0];
    }
    if (!job || (job.workflow_mode !== "auto" && job.workflow_mode !== "autopilot")) {
        return (command !== "orchestrate" || args.includes("--parallel")) && handleParallel(command, args);
    }
    if (command !== "orchestrate" && (args.length !== 1
        || job.project_id !== withParaxDbReadOnly(root, db => findProject(db, slug)?.id, "snapshot"))) {
        throw new Error("Invalid job or batch");
    }
    if (command !== "stop" && job.status !== JOB_STATUS.COMPLETED) {
        await openMonitorIfEnabled(job.batch_id);
    }
    const observed = await drive(job, command);
    const snapshot = readBatchSnapshot(root, job.batch_id)!;
    const action = observed ?? snapshot.jobs[0]!.status;
    await closeBatchPanesIfSettled(job.batch_id, action);
    await Bun.write(Bun.stdout, JSON.stringify({action, active: countActiveJobRuns(root), ...snapshot}) + "\n");
    if (action === "blocked" && command !== "stop") {
        process.exitCode = 1;
    }
    return true;
}
