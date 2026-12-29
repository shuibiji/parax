/**
 * @fileoverview 用隔离单库、工作树和本地远端验证中断对账、续接与 Ship QA 复用
 */
import {afterEach, beforeEach, expect, mock, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ensureProject, withParaxDb, withProjectWrite, type JobRow} from "../lib/db";
import {decideShipQaReuse} from "../lib/orchestrator/runtime-qa-reuse";
import {reconcileJob} from "../lib/orchestrator/runtime-recovery";
import {claimJobForRun, createJobBatch, findJob, finishJobRun, listJobRuns, markJobRunRunning} from "../lib/orchestrator/runtime-store";
import {readPlanRow} from "../lib/services/plan";
import {type QaExecutionRecord, annotateQaRun, createQaRun, finalizeQaRun, readQaRun, recordQaExecution} from "../lib/services/qa";
import {seedCase, seedPlan} from "./helpers/artifact-handoff";

const slug = "app";
const branch = "feature";
const key = "app--feature-plan-20261010-123000.md";
const draft = "# Plan: Search\n";
const scenario = "### S1: Search\nGiven a book exists\nWhen I search by title\nThen the book is listed\n";
const unit = {kind: "implement", label: "unit", command: "bun test search"} as const;
const authorized = {
    canPush: () => false, approvedDecisions: ["Use title search"], remainingScope: "Verify search",
    sameMachine: true, resumeNative: async () => null,
};
let root: string;
let stateRoot: string;
let project: string;
let repoRoot: string;
let commit: string;

/**
 * 在临时仓库运行 Git 命令
 * @param args 子命令和参数
 */
function git(...args: string[]) {
    return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args],
        {cwd: repoRoot, encoding: "utf8", stdio: "pipe"}).replace(/\n$/, "");
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rc-"));
    stateRoot = join(root, "state");
    project = join(stateRoot, "projects", slug);
    repoRoot = join(root, "repo");
    mkdirSync(repoRoot);
    git("init", "-q", "-b", branch);
    git("commit", "--allow-empty", "-qm", "Initial");
    commit = git("rev-parse", "HEAD");
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

/**
 * 保存任务的原目标和工作树，返回对账定位参数
 * @param overrides 本例的任务约定
 */
function job(overrides: Partial<Pick<JobRow, "worktree_path" | "worktree_branch" | "skill_name" | "result_summary_json">>
    & {status?: "gate_pending"} = {}) {
    const row = withParaxDb(stateRoot, db => createJobBatch(db, {
        project_id: ensureProject(db, {slug}).id, workflow_mode: "guided",
        jobs: [{skill_name: "ship", assignment: "Add search", execution_mode: "worker_worktree", agent_code: "codex",
            worktree_path: repoRoot, worktree_branch: branch, ...overrides}],
    })[0]!);
    return {stateRoot, batchId: row.batch_id, jobId: row.id, isAlive: () => false};
}

/**
 * 认领主步，按需登记进程或结算原生会话
 * @param jobId 任务标识
 * @param state 启动状态或已结算的会话标识
 */
function start(jobId: string, state?: "running" | {sessionId: string}) {
    withParaxDb(stateRoot, db => {
        const claim = claimJobForRun(db, jobId, "queued", "step", "codex");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        if (state === "running") {
            markJobRunRunning(db, claim.run, '{"pid":42,"processGroupId":41}');
        } else if (state) {
            finishJobRun(db, claim.run, {status: "interrupted", exit_code: null, cli_session_id: state.sessionId});
        }
    });
}

test("a live process is observed without dispatch and only confirmed death releases its slot", async () => {
    const ctx = job();
    start(ctx.jobId, "running");
    const isAlive = mock(() => true);
    const resumeNative = mock(async () => null);
    const input = {...ctx, checkpoint: {kind: "commit" as const, commit}, authorized: {...authorized, resumeNative}};
    expect(await reconcileJob({...input, isAlive})).toEqual({action: "observe_live", pid: 42});
    expect(isAlive).toHaveBeenCalledWith(42, 41);
    expect(listJobRuns(stateRoot, ctx.jobId)[0]?.status).toBe("running");
    expect(await reconcileJob(input)).toEqual({action: "backfill_only", evidence: {commit}});
    expect(listJobRuns(stateRoot, ctx.jobId)).toMatchObject([{status: "interrupted", exit_code: null, finished_at: expect.any(String)}]);
    expect(resumeNative).not.toHaveBeenCalled();
});

test("a completed run keeps its receipt when a review starts during the liveness check", async () => {
    const ctx = job();
    start(ctx.jobId, "running");
    const first = listJobRuns(stateRoot, ctx.jobId)[0]!;
    const result = await reconcileJob({...ctx, checkpoint: unit, isAlive: () => {
        withParaxDb(stateRoot, db => {
            finishJobRun(db, first, {status: "ok", exit_code: 0});
            claimJobForRun(db, ctx.jobId, "running", "review", "codex");
        });
        return false;
    }});
    expect(result).toEqual({action: "blocked", reason: "Job no longer owns the interrupted run"});
    expect(listJobRuns(stateRoot, ctx.jobId)).toMatchObject([{status: "ok", exit_code: 0}, {status: "starting"}]);
});

test("a starting slot without process ownership stays reserved", async () => {
    const ctx = job();
    start(ctx.jobId);
    expect((await reconcileJob({...ctx, checkpoint: unit, authorized})).action).toBe("blocked");
    expect(listJobRuns(stateRoot, ctx.jobId)[0]?.status).toBe("starting");
});

test("an unanswered gate stays pending and a changed draft rejects the previous approval", async () => {
    const ctx = job({skill_name: "plan", status: "gate_pending"});
    const draftPath = join(root, "draft.md");
    writeFileSync(draftPath, draft);
    const gate = {kind: "gate" as const, draftPath, draft, version: 2};
    expect(await reconcileJob({...ctx, checkpoint: {...gate, approvedVersion: null}, authorized}))
        .toEqual({action: "gate_pending", version: 2, draft});
    expect(await reconcileJob({...ctx, checkpoint: {...gate, approvedVersion: 1}})).toEqual({action: "gate_pending", version: 2, draft});
    expect(await reconcileJob({...ctx, checkpoint: {...gate, approvedVersion: 2}}))
        .toEqual({action: "backfill_only", evidence: {approvedVersion: 2}});
    const revised = "# Plan: Search by title\n";
    writeFileSync(draftPath, revised);
    expect(await reconcileJob({...ctx, checkpoint: {...gate, approvedVersion: 2}}))
        .toEqual({action: "gate_pending", version: 3, draft: revised});
    expect(findJob(stateRoot, ctx.jobId)?.status).toBe("gate_pending");
    expect((await reconcileJob({...ctx, checkpoint: unit, authorized})).action).toBe("blocked");
});

test.each(["empty-run", "task"])("a published %s is counted only for the selected phase batch", async record => {
    const ctx = job({skill_name: "plan-review"});
    seedPlan(project, key, draft, branch);
    const planId = readPlanRow(stateRoot, slug, key).id;
    const checkpoint = {kind: "phase", planId, phase: "plan-review", runId: "batch"} as const;
    withProjectWrite(stateRoot, slug, (db, id, user) => db.run(`INSERT INTO parax_phase_tasks
        (id, created_by, created_at, updated_by, updated_at, project_id, run_id, record_kind, task_order, phase, plan_id, branch, commit_sha)
        VALUES ('row', ?1, ?2, ?1, ?2, ?3, 'batch', ?4, ?5, 'plan-review', ?6, ?7, ?8)`,
    [user, new Date().toISOString(), id, record, record === "task" ? 1 : 0, planId, branch, commit]));
    expect(await reconcileJob({...ctx, checkpoint, authorized})).toEqual({action: "backfill_only", evidence: {phaseRunId: "batch"}});
    expect(await reconcileJob({...ctx, checkpoint: {...checkpoint, runId: "next"}, authorized}))
        .toMatchObject({action: "new_session", handoff: {firstStep: "phase", evidence: {planId, phase: "plan-review", runId: "next"}}});
    expect((await reconcileJob({...ctx, checkpoint: {...checkpoint, planId: "missing"}, authorized})).action).toBe("blocked");
});

test.each([".", "api"])("implementation checks only the latest unit receipt in %s against the clean checkout", async cwd => {
    const input = {...job({skill_name: "implement"}), checkpoint: cwd === "." ? unit : {...unit, cwd}};
    expect(await reconcileJob(input)).toMatchObject({action: "blocked", firstStep: "unit_tests"});
    const created = findJob(stateRoot, input.jobId)!.created_at;
    const older = new Date(Date.parse(created) - 1).toISOString();
    for (const [testId, time, exit] of [["old", older, 0], ["test-0", created, 0], ["test-1", created, 1]] as const) {
        withProjectWrite(stateRoot, slug, (db, id, user) => db.run(`INSERT INTO parax_test_evidence
            (id, created_by, created_at, updated_by, updated_at, project_id, branch, cwd, label, command, is_redacted, exit_code, duration_s, commit_sha, is_dirty)
            VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, ?6, 'unit', ?7, 0, ?8, 1, ?9, 0)`,
        [testId, user, time, id, branch, cwd, unit.command, exit, commit]));
        const result = await reconcileJob({...input, authorized});
        if (testId === "test-0") {
            expect(result).toEqual({action: "backfill_only", evidence: {tree: {path: repoRoot, branch, commit}, testId: "test-0"}});
            const other = cwd === "." ? {...unit, cwd: "web"} : unit;
            expect(await reconcileJob({...input, checkpoint: other, authorized})).toMatchObject({action: "new_session",
                handoff: {firstStep: "unit_tests", evidence: {label: unit.label, command: unit.command, cwd: cwd === "." ? "web" : "."}}});
        } else {
            expect(result).toMatchObject({action: "new_session", handoff: {firstStep: "unit_tests"}});
        }
    }
});

test("missing worktree, nested directory, wrong branch and dirty checkout block continuation", async () => {
    const nested = join(repoRoot, "sub");
    mkdirSync(nested);
    for (const overrides of [{worktree_path: null}, {worktree_path: nested}, {worktree_branch: "other"}]) {
        expect((await reconcileJob({...job(overrides), checkpoint: unit, authorized})).action).toBe("blocked");
    }
    writeFileSync(join(repoRoot, "untracked"), "change");
    expect((await reconcileJob({...job(), checkpoint: unit, authorized})).action).toBe("blocked");
});

test("a verified local commit and an exact remote tip are recorded without replaying either write", async () => {
    const ctx = job();
    const remote = join(root, "bare.git");
    const empty = join(root, "empty.git");
    git("init", "--bare", "-q", empty);
    const push = {kind: "push", remote, commit} as const;
    expect(await reconcileJob({...ctx, checkpoint: {kind: "commit", commit}})).toEqual({action: "backfill_only", evidence: {commit}});
    const first = {...ctx, checkpoint: {...push, remote: empty}};
    expect((await reconcileJob({...first, authorized: {...authorized, canPush: () => false}})).action).toBe("blocked");
    expect(await reconcileJob({...first, authorized: {...authorized, canPush: () => true}}))
        .toMatchObject({action: "new_session", handoff: {firstStep: "push", evidence: {commit, remote: empty}}});
    expect(git("ls-remote", empty)).toBe("");
    expect((await reconcileJob({...ctx, checkpoint: push, authorized})).action).toBe("blocked");
    git("clone", "--bare", "-q", repoRoot, remote);
    expect(await reconcileJob({...ctx, checkpoint: push})).toEqual({action: "backfill_only", evidence: {commit, remote, ref: `refs/heads/${branch}`}});
    git("commit", "--allow-empty", "-qm", "Later");
    const later = git("rev-parse", "HEAD");
    expect(await reconcileJob({...ctx, checkpoint: {kind: "commit", commit}})).toEqual({action: "backfill_only", evidence: {commit}});
    const sibling = git("commit-tree", "HEAD^{tree}", "-p", commit, "-m", "Sibling");
    expect((await reconcileJob({...ctx, checkpoint: {kind: "commit", commit: sibling}})).action).toBe("blocked");
    expect((await reconcileJob({...ctx, checkpoint: push, authorized})).action).toBe("blocked");
    expect((await reconcileJob({...ctx, checkpoint: {...push, commit: later}, authorized})).action).toBe("blocked");
    expect(git("ls-remote", remote, `refs/heads/${branch}`)).toBe(`${commit}\trefs/heads/${branch}`);
    expect(git("rev-list", "--count", "HEAD")).toBe("2");
});

test("PR lookup distinguishes existing, absent and failed results; ledger recovery never reopens a PR", async () => {
    const ctx = job();
    const remote = join(root, "bare.git");
    git("clone", "--bare", "-q", repoRoot, remote);
    const url = "https://example.test/repo/pull/12";
    for (const kind of ["pr", "ledger"] as const) {
        const queryOpenPr = mock(async () => url);
        const checkpoint = {kind, commit, remote, queryOpenPr};
        expect(await reconcileJob({...ctx, checkpoint, authorized})).toEqual({action: "backfill_only",
            evidence: {commit, remote, ref: `refs/heads/${branch}`, url}});
        expect(queryOpenPr).toHaveBeenCalledTimes(1);
        expect(queryOpenPr).toHaveBeenCalledWith(branch);
        const missing = await reconcileJob({...ctx, authorized, checkpoint: {...checkpoint, queryOpenPr: async () => null}});
        if (kind === "pr") {
            expect(missing).toMatchObject({action: "new_session", handoff: {firstStep: "pr"}});
        } else {
            expect(missing.action).toBe("blocked");
        }
    }
    const failed = await reconcileJob({...ctx, authorized, checkpoint: {kind: "pr", commit, remote,
        queryOpenPr: async () => {
            throw new Error("Platform offline");
        }}});
    expect(failed).toEqual({action: "blocked", reason: "Platform offline"});
});

test("recovery resumes only the exact native session and verifies the returned ID", async () => {
    const ctx = job({skill_name: "implement"});
    start(ctx.jobId, {sessionId: "abc"});
    const resumeNative = mock(async () => ({session_id: "abc"}));
    expect(await reconcileJob({...ctx, checkpoint: unit, authorized: {...authorized, resumeNative}}))
        .toEqual({action: "resume_native"});
    expect(resumeNative).toHaveBeenCalledWith("abc");
    const mismatch = await reconcileJob({...ctx, checkpoint: unit, authorized: {...authorized, resumeNative: async () => ({session_id: "other"})}});
    expect(mismatch).toEqual({action: "new_session", handoff: {goal: "Add search", approvedDecisions: ["Use title search"],
        worktree: {path: repoRoot, branch, commit}, evidence: {label: unit.label, command: unit.command, cwd: "."},
        remainingScope: "Verify search", firstStep: "unit_tests"}});
});

test("a native launch exception blocks recovery with the original reason", async () => {
    const ctx = job({skill_name: "implement"});
    start(ctx.jobId, {sessionId: "abc"});
    const result = await reconcileJob({...ctx, checkpoint: unit, authorized: {...authorized, resumeNative: async () => {
        throw new Error("Failed to open the run log");
    }}});
    expect(result).toEqual({action: "blocked", reason: "Failed to open the run log"});
});

test("ambiguous flags and sessions from another machine never reach the native adapter", async () => {
    const resumeNative = mock(async () => null);
    for (const id of ["--continue", "--last", "other-machine"]) {
        const ctx = job();
        start(ctx.jobId, {sessionId: id});
        expect((await reconcileJob({...ctx, checkpoint: unit, authorized: {...authorized, sameMachine: id !== "other-machine", resumeNative}}))
            .action).toBe("new_session");
    }
    expect(resumeNative).not.toHaveBeenCalled();
});

test("an unavailable native session falls back to a new session", async () => {
    const ctx = job();
    start(ctx.jobId, {sessionId: "step-1"});
    const resumeNative = mock(async () => null);
    expect((await reconcileJob({...ctx, checkpoint: unit, authorized: {...authorized, resumeNative}})).action).toBe("new_session");
    expect(resumeNative).toHaveBeenCalledWith("step-1");
    expect(resumeNative).toHaveBeenCalledTimes(1);
});

/**
 * 用当前提交和正式用例创建本轮运行
 * @param withCase 创建运行时是否已有用例
 * @param owner 发起运行的任务
 */
function openQa(withCase = true, owner: "qa" | "ship" = "ship") {
    const planPath = seedPlan(project, key, draft, branch);
    if (withCase) {
        seedCase(project, planPath, scenario);
    }
    const {runDir, run} = createQaRun({stateRoot, slug, owner, plan: {path: planPath, basename: key},
        caseEvidence: withCase ? {status: "VALID", path: `parax-case://${slug}/${key}`} : {status: "NOT_PROVIDED", path: null},
        designEvidence: {paths: []},
        source: {commit, dirty: false, targetRevision: "deploy-1"}, requestedTarget: "Search", scopeLabels: ["search"], baselineRunId: null});
    return {runDir, run, input: {stateRoot, slug, repoRoot, planPath, sameRoundRunId: run.runId, targetRevision: "deploy-1", needsCurrent: true}};
}

/**
 * 用执行记录和八节报告封存运行
 * @param qa 待封存的运行
 * @param issue 是否记录未结问题
 */
function seal(qa: Pick<ReturnType<typeof openQa>, "runDir" | "run">, issue = false) {
    const {runDir, run} = qa;
    const status = issue ? "FAIL" : "PASS";
    recordQaExecution(runDir, {id: "search", kind: "command", scope: "search", required: true, terminal: true, status,
        startedAt: run.createdAt, finishedAt: run.createdAt, exitCode: Number(issue), unverifiedReason: null, evidence: [],
        assertions: [{name: "match", passed: !issue, expected: "1", actual: issue ? "0" : "1"}]}, false);
    if (issue) {
        annotateQaRun(runDir, {kind: "issue", value: {id: "missing-book", executionId: "search", summary: "Book missing", disposition: "open"}});
    }
    const stagedReportPath = join(root, "report.md");
    writeFileSync(stagedReportPath, ["# QA Report", "## Run Identity", run.runId, "## Requested Behavior and Scope", "Search",
        "## Scenario Coverage", "S1", "## Executions", "search", "## Findings", issue ? "Book missing" : "None",
        "## Fixes and Regression", "None", "## Deferred Work", "None", "## Final Status", status, ""].join("\n"));
    finalizeQaRun(runDir, {stagedReportPath, endCommit: commit, endDirty: false});
}

test("QA resumes the open run and backfills a sealed run without hiding unresolved issues", async () => {
    const ctx = job({skill_name: "qa"});
    const qa = openQa(true, "qa");
    const checkpoint = {kind: "qa" as const, runId: qa.run.runId};
    expect(await reconcileJob({...ctx, checkpoint, authorized})).toMatchObject({action: "new_session",
        handoff: {firstStep: "qa", evidence: {runId: qa.run.runId, state: "open"}}});
    seal(qa);
    expect(await reconcileJob({...ctx, checkpoint, authorized})).toEqual({action: "backfill_only",
        evidence: {runId: qa.run.runId, state: "finalized", overall: "PASS", openIssues: []}});
    const failed = openQa(true, "qa");
    seal(failed, true);
    expect(await reconcileJob({...ctx, checkpoint: {...checkpoint, runId: failed.run.runId}, authorized}))
        .toMatchObject({action: "blocked", evidence: {overall: "FAIL", openIssues: ["missing-book"]}});
    expect(decideShipQaReuse(failed.input).action).toBe("stop_error");
});

test.each(["older run", "different Plan"])("QA rejects a mismatched checkpoint (%s) before continuation and backfill", async mismatch => {
    const ctx = job({skill_name: "qa", result_summary_json: JSON.stringify({planPath: `parax-plan://${slug}/${mismatch === "older run" ? key : "other.md"}`})});
    const qa = openQa(true, "qa");
    if (mismatch === "older run") {
        const later = new Date(Date.parse(qa.run.createdAt) + 1).toISOString();
        withParaxDb(stateRoot, db => db.run("UPDATE parax_jobs SET created_at=? WHERE id=?", [later, ctx.jobId]));
    }
    const input = {...ctx, checkpoint: {kind: "qa" as const, runId: qa.run.runId}, authorized};
    expect((await reconcileJob(input)).action).toBe("blocked");
    seal(qa);
    expect((await reconcileJob(input)).action).toBe("blocked");
});

test("ordinary QA rejects both open and sealed Ship runs", async () => {
    const ctx = job({skill_name: "qa"});
    const ship = openQa();
    const checkpoint = {kind: "qa" as const, runId: ship.run.runId};
    expect(await reconcileJob({...ctx, checkpoint, authorized})).toEqual({action: "blocked", reason: "QA owner mismatch"});
    seal(ship, true);
    expect(await reconcileJob({...ctx, checkpoint, authorized})).toEqual({action: "blocked", reason: "QA owner mismatch"});
    expect(decideShipQaReuse(ship.input)).toMatchObject({action: "reuse", overall: "FAIL", rawCurrent: false});
});

test("Ship exempts direct requirements and genuine CASE absence but stops on invalid references and unreadable inputs", () => {
    const input = {stateRoot, slug, repoRoot, sameRoundRunId: null, targetRevision: null, needsCurrent: true};
    expect(decideShipQaReuse({...input, planPath: null})).toEqual({action: "exempt_no_run"});
    for (const planPath of ["bad", `parax-plan://elsewhere/${key}`, `parax-plan://${slug}/${key}`]) {
        expect(decideShipQaReuse({...input, planPath}).action).toBe("stop_error");
    }
    const planPath = seedPlan(project, key, draft, branch);
    expect(decideShipQaReuse({...input, planPath})).toEqual({action: "exempt_no_run"});
    seedPlan(project, key, `${draft}\n## PARAX REVIEW REPORT\n\n| Plan Case Review | [case](parax-case://${slug}/${key}) |\n`, branch);
    expect(decideShipQaReuse({...input, planPath})).toMatchObject({action: "stop_error", error: expect.stringContaining("referenced CASE record is missing")});
    seedCase(project, planPath, "broken");
    expect(decideShipQaReuse({...input, planPath})).toMatchObject({action: "stop_error", error: expect.stringContaining("INVALID_CASE")});
});

test("Ship rejects another Plan's sealed run even for ledger-only recovery", () => {
    const qa = openQa();
    seal(qa);
    const planPath = seedPlan(project, "app--feature-plan-20261010-123100.md", draft, branch);
    seedCase(project, planPath, scenario);
    expect(decideShipQaReuse({...qa.input, planPath, needsCurrent: false})).toMatchObject({
        action: "stop_error", error: expect.stringContaining("Plan"),
    });
});

test("Ship requires a current revision for an ignored relative export after CLI initialization", () => {
    const planPath = seedPlan(project, key, draft, branch);
    seedCase(project, planPath, scenario);
    writeFileSync(join(repoRoot, ".git/info/exclude"), "dist/\n");
    mkdirSync(join(repoRoot, "dist"));
    const requestedTarget = "dist/export.txt";
    writeFileSync(join(repoRoot, requestedTarget), "first");
    const {runDir, run} = JSON.parse(execFileSync(process.execPath, [join(import.meta.dir, "../bin/parax-qa-run.ts"), "init"], {
        cwd: repoRoot, encoding: "utf8", env: {...process.env, PARAX_STATE_ROOT: stateRoot, PARAX_PROJECT_SLUG: slug},
        input: JSON.stringify({owner: "ship", planPath, requestedTarget, scopeLabels: ["search"]}),
    }));
    const input = {stateRoot, slug, repoRoot, planPath, sameRoundRunId: run.runId, targetRevision: null, needsCurrent: true};
    seal({runDir, run});
    writeFileSync(join(repoRoot, requestedTarget), "second");
    expect(decideShipQaReuse(input)).toMatchObject({action: "start_readonly_run", overall: "PASS",
        reasons: expect.arrayContaining(["Current target revision is unknown"])});
    expect(decideShipQaReuse({...input, targetRevision: "second"})).toMatchObject({action: "start_readonly_run",
        reasons: expect.arrayContaining(["target revision changed"])});
});

test("Ship retains the raw result and ID on reuse, invalidation and ledger-only recovery", () => {
    const qa = openQa();
    const {input, run} = qa;
    expect(decideShipQaReuse(input).action).toBe("stop_error");
    seal(qa);
    expect(decideShipQaReuse({...input, sameRoundRunId: null}).action).toBe("stop_error");
    const history = {runId: run.runId, rawCurrent: false, overall: "PASS"};
    expect(decideShipQaReuse(input)).toMatchObject({action: "reuse", ...history});
    expect(decideShipQaReuse({...input, sameRoundRunId: crypto.randomUUID()}).action).toBe("stop_error");
    expect(decideShipQaReuse({...input, repoRoot: join(root, "missing")}).action).toBe("stop_error");
    expect(decideShipQaReuse({...input, targetRevision: "deploy-2"})).toMatchObject({action: "start_readonly_run", ...history});
    expect(decideShipQaReuse({...input, targetRevision: "deploy-2", needsCurrent: false})).toMatchObject({action: "backfill_only", ...history});
    writeFileSync(join(repoRoot, "changed"), "new");
    expect(decideShipQaReuse(input)).toMatchObject({action: "start_readonly_run", ...history});
    rmSync(join(repoRoot, "changed"));
    git("commit", "--allow-empty", "-qm", "Next");
    expect(decideShipQaReuse(input)).toMatchObject({action: "start_readonly_run", ...history});
    expect(readQaRun(qa.runDir).source).toEqual(run.source);
});

test.each(["parax_plans", "parax_cases"])("Ship checks strict UTC freshness of %s at run creation", table => {
    const qa = openQa();
    seal(qa);
    const {createdAt, runId} = qa.run;
    const later = new Date(Date.parse(createdAt) + 1).toISOString();
    for (const [time, action] of [[createdAt, "reuse"], [later, "start_readonly_run"], ["2020-01-01", "stop_error"]] as const) {
        withProjectWrite(stateRoot, slug, (db, id) => db.run(`UPDATE ${table} SET updated_at = ? WHERE project_id = ?`, [time, id]));
        const result = decideShipQaReuse(qa.input);
        expect(result.action).toBe(action);
        if (action !== "stop_error") {
            expect(result).toMatchObject({runId, rawCurrent: false});
        }
    }
});

test("a new CASE selection invalidates a sealed run without a newer input timestamp", () => {
    const qa = openQa(false);
    seal(qa);
    const {input, run} = qa;
    seedCase(project, input.planPath, scenario);
    expect(decideShipQaReuse(input)).toMatchObject({action: "start_readonly_run", runId: run.runId, rawCurrent: false,
        reasons: expect.arrayContaining(["CASE or design selection changed"])});
});

test("open QA resumes only its approved pending diff and recorded repair commits", async () => {
    const ctx = job({skill_name: "qa"});
    const {runDir, run} = openQa(true, "qa");
    const input = {...ctx, checkpoint: {kind: "qa" as const, runId: run.runId}, authorized};
    recordQaExecution(runDir, {id: "red", kind: "command", scope: "search", required: true, terminal: true, status: "FAIL",
        startedAt: run.createdAt, finishedAt: run.createdAt, exitCode: 1, unverifiedReason: null, evidence: [],
        assertions: [{name: "match", passed: false, expected: "1", actual: "0"}]}, false);
    annotateQaRun(runDir, {kind: "supersede", value: {executionId: "red"}});
    writeFileSync(join(repoRoot, "search.txt"), "fixed\n");
    const created = {runId: run.runId, state: "pending" as const, executionId: "red", staged: "", unstaged: "", newFiles: {"search.txt": "fixed\n"}};
    const beforeStage = {...input, authorized: {...authorized, confirmedRepair: created}};
    expect(await reconcileJob(beforeStage)).toMatchObject({action: "new_session", handoff: {evidence: {runId: run.runId}}});
    writeFileSync(join(repoRoot, "search.txt"), "unexpected\n");
    expect((await reconcileJob(beforeStage)).action).toBe("blocked");
    writeFileSync(join(repoRoot, "search.txt"), "fixed\n");
    git("add", "search.txt");
    const confirmedRepair = {...created, staged: git("diff", "--binary", "--cached"), newFiles: {}};
    expect((await reconcileJob(input)).action).toBe("blocked");
    const pending = {...input, authorized: {...authorized, confirmedRepair}};
    expect(await reconcileJob(pending)).toMatchObject({action: "new_session", handoff: {evidence: {runId: run.runId}}});
    writeFileSync(join(repoRoot, "search.txt"), "other change\n");
    expect((await reconcileJob(pending)).action).toBe("blocked");
    git("add", "search.txt");
    writeFileSync(join(repoRoot, "search.txt"), "fixed\n");
    const mixedIndex = await reconcileJob(pending);
    git("add", "search.txt");
    writeFileSync(join(repoRoot, "other"), "unrelated");
    expect((await reconcileJob(pending)).action).toBe("blocked");
    rmSync(join(repoRoot, "other"));
    git("commit", "-qm", "Fix search");
    const repair = git("rev-parse", "HEAD");
    expect((await reconcileJob(input)).action).toBe("blocked");
    annotateQaRun(runDir, {kind: "issue", value: {id: "missing", executionId: "red", summary: "Book missing", disposition: "fixed"}});
    annotateQaRun(runDir, {kind: "fix", value: {issueId: "missing", files: ["search.txt"], summary: "Match title"}});
    annotateQaRun(runDir, {kind: "commit", value: {issueId: "missing", commit: repair}});
    expect(await reconcileJob(input)).toMatchObject({action: "new_session", handoff: {worktree: {commit: repair}, evidence: {runId: run.runId}}});
    git("commit", "--allow-empty", "-qm", "Unrelated");
    expect((await reconcileJob(input)).action).toBe("blocked");
    git("switch", "-C", branch, commit);
    const missingRepair = await reconcileJob(input);
    expect([mixedIndex.action, missingRepair.action]).toEqual(["blocked", "blocked"]);
    expect(readQaRun(runDir).source.commit).toBe(commit);
});

test("a changed checkout blocks an open Ship run", async () => {
    const ctx = job();
    const {run} = openQa();
    const input = {...ctx, checkpoint: {kind: "qa" as const, runId: run.runId}, authorized};
    expect((await reconcileJob(input)).action).toBe("new_session");
    git("commit", "--allow-empty", "-qm", "Changed checkout");
    expect((await reconcileJob(input)).action).toBe("blocked");
});

test.each(["initial", "after commit"] as const)("a confirmed QA withdrawal resumes the original run (%s)", async stage => {
    const ctx = job({skill_name: "qa"});
    const {runDir, run} = openQa(true, "qa");
    const input = {...ctx, checkpoint: {kind: "qa" as const, runId: run.runId}, authorized};
    const failure: QaExecutionRecord = {id: "red", kind: "command", scope: "search", required: true, terminal: true, status: "FAIL",
        startedAt: run.createdAt, finishedAt: run.createdAt, exitCode: 1, unverifiedReason: null, evidence: [],
        assertions: [{name: "match", passed: false, expected: "1", actual: "0"}]};
    if (stage === "after commit") {
        recordQaExecution(runDir, {...failure, id: "first"}, false);
        annotateQaRun(runDir, {kind: "supersede", value: {executionId: "first"}});
        annotateQaRun(runDir, {kind: "issue", value: {id: "title", executionId: "first", summary: "Title", disposition: "fixed"}});
        recordQaExecution(runDir, {...failure, id: "first-red"}, false);
        annotateQaRun(runDir, {kind: "supersede", value: {executionId: "first-red"}});
        annotateQaRun(runDir, {kind: "regression", value: {issueId: "title", command: "search", status: "RED", executionId: "first-red"}});
        writeFileSync(join(repoRoot, "title"), "fixed");
        recordQaExecution(runDir, {...failure, id: "first-green", status: "PASS", exitCode: 0,
            assertions: [{name: "match", passed: true, expected: "1", actual: "1"}]}, true);
        git("add", "title");
        git("commit", "-qm", "Fix title");
        annotateQaRun(runDir, {kind: "commit", value: {issueId: "title", commit: git("rev-parse", "HEAD")}});
        expect((await reconcileJob(input)).action).toBe("new_session");
    }
    recordQaExecution(runDir, failure, false);
    annotateQaRun(runDir, {kind: "supersede", value: {executionId: "red"}});
    recordQaExecution(runDir, {...failure, id: "unrelated", required: false}, false);
    expect((await reconcileJob(input)).action).toBe("new_session");
    writeFileSync(join(repoRoot, "trial"), "regression");
    recordQaExecution(runDir, {...failure, id: "regression"}, true);
    const confirmedRepair = {runId: run.runId, executionId: "red", state: "withdrawn" as const};
    const withdrawn = {...input, authorized: {...authorized, confirmedRepair}};
    expect((await reconcileJob(withdrawn)).action).toBe("blocked");
    rmSync(join(repoRoot, "trial"));
    expect((await reconcileJob(input)).action).toBe("blocked");
    if (stage === "after commit") {
        const stale = {...confirmedRepair, executionId: "first"};
        expect((await reconcileJob({...input, authorized: {...authorized, confirmedRepair: stale}})).action).toBe("blocked");
    }
    expect(await reconcileJob(withdrawn)).toMatchObject({action: "new_session", handoff: {evidence: {runId: run.runId}}});
    expect(readQaRun(runDir).source.dirty).toBe(true);
});

test("a pending push requires the recorded remote tip to remain an ancestor of the target", async () => {
    const ctx = job();
    const remote = join(root, "bare.git");
    git("clone", "--bare", "-q", repoRoot, remote);
    git("commit", "--allow-empty", "-qm", "Search");
    const target = git("rev-parse", "HEAD");
    const checkpoint = {kind: "push", remote, commit: target, pendingTip: commit} as const;
    const grant = {...authorized, canPush: () => true};
    expect((await reconcileJob({...ctx, checkpoint, authorized: {...authorized, canPush: () => false}})).action).toBe("blocked");
    expect(await reconcileJob({...ctx, checkpoint, authorized: grant})).toMatchObject({action: "new_session", handoff: {firstStep: "push"}});
    const sibling = git("-C", remote, "commit-tree", "HEAD^{tree}", "-p", commit, "-m", "Other work");
    git("-C", remote, "update-ref", "HEAD", sibling);
    git("fetch", "-q", remote, branch);
    expect((await reconcileJob({...ctx, checkpoint, authorized: grant})).action).toBe("blocked");
    expect((await reconcileJob({...ctx, checkpoint: {...checkpoint, pendingTip: sibling}, authorized: grant})).action).toBe("blocked");
});
