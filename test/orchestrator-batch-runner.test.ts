/**
 * @fileoverview 用隔离真仓和假命令验证分波派发、串行合入、留场与恢复
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, basename, join} from "node:path";
import {BROWSER_DAEMON_MARKER, worktreeBrowserKey, writeBrowserState} from "../lib/browser/browser-state";
import {setMaxConcurrency, writeProjectSettings} from "../lib/config/settings";
import {ensureProject, withParaxDb, withTransaction, type JobRow, type JobRunRow} from "../lib/db";
import {isProcessAlive} from "../lib/orchestrator/runtime-process";
import {claimSlot} from "../lib/orchestrator/runtime-slots";
import {claimJobForRun, createJobBatch, finishJobRun, listProjectJobs, markJobRunRunning, transitionJobStatus} from "../lib/orchestrator/runtime-store";
import type {ExecutionMode} from "../lib/orchestrator/runtime-types";
import {replaceImplementationTasks, type ImplementationTaskDraft} from "../lib/services/plan";
import {planBody, seedPlan} from "./helpers/artifact-handoff";

const root = join(import.meta.dir, "..");
const cli = [process.execPath, join(root, "bin/parax.ts")];
const planKey = "app--feature-plan-20261010-123000.md";
let box: string;
let repo: string;
let state: string;
let file: string;
let env: NodeJS.ProcessEnv;
let projectId: string;
let base: string;
type Result = {jobs: JobRow[]; runs: JobRunRow[]; action: string; active: number; stdoutTail?: string; stderrTail?: string; handoff?: string[]};

/**
 * 在临时开发分支操作 Git
 * @param args 命令参数
 */
function git(...args: string[]) {
    return execFileSync("git", args, {cwd: repo, env, encoding: "utf8", stdio: "pipe"}).trim();
}

/**
 * 假命令通过真实运行表协调完成顺序，写路只提交本树成果
 */
function fake() {
    return `#!${process.execPath}
import {appendFileSync, existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {basename} from 'node:path';
import {countActiveJobRuns, listProjectJobs} from '${root}/lib/orchestrator/runtime-store.ts';
const {HOME: home, PARAX_STATE_ROOT: state, SCENARIO: scenario, PROJECT: project} = process.env;
const input = JSON.parse((await Bun.stdin.text()).split('\\n')[0]);
const {taskKey: key, reviewPath, reviewLog, receiptPath, allowedPaths} = input;
const git = (...args) => execFileSync('git', args, {encoding:'utf8',stdio:'pipe'}).trim();
const args = process.argv.slice(2);
appendFileSync(home+'/calls',JSON.stringify({key, args, active:countActiveJobRuns(state), cwd:process.cwd(), head:git('rev-parse','HEAD'), reviewPath, reviewLog})+'\\n');
if (basename(process.argv[1]) === 'codex') {
    console.log(JSON.stringify({type:'thread.started',thread_id:'read'}));
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Evidence: clean'}}));
    console.log(JSON.stringify({type:'turn.completed'}));
    process.exit(0);
}
if (scenario === 'browser') {
    const {browserDaemonPaths} = await import('${root}/lib/browser/browser-daemon-client.ts');
    const {deriveSlug} = await import('${root}/lib/config/settings.ts');
    const {PARAX_PROJECT_SLUG: slug, PARAX_BROWSER_REPO_ROOT: parent} = process.env;
    const {browserDir} = browserDaemonPaths({stateRoot:state, slug:deriveSlug(), daemonEnv:{PARAX_BROWSER_REPO_ROOT:parent ?? git('rev-parse','--show-toplevel')}});
    mkdirSync(browserDir,{recursive:true});
    writeFileSync(home+'/browser',JSON.stringify({slug,parent,browserDir}));
}
if (scenario === 'waves' && key === 'T1') {
    while (listProjectJobs(state, project)[1].status !== 'merge_pending') {
        await Bun.sleep(10);
    }
    writeFileSync(home+'/order',git('rev-parse','feature'));
}
if (scenario === 'hold') {
    console.log('running '+key);
    console.error('checking '+key);
    if (process.env.DETACH && key === 'T1') {
        const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(15000)'],{detached:true,stdio:['ignore','ignore','ignore']});
        writeFileSync(home+'/detached',String(child.pid));
        child.unref();
    }
    writeFileSync(home+'/started'+key,process.cwd());
    while (!existsSync(home+'/go')) {
        await Bun.sleep(20);
    }
}
if (scenario === 'offline') {
    console.error('network_error');
    process.exit(7);
}
if (scenario === 'wrong-session' && reviewLog) {
    console.log(JSON.stringify({type:'result',subtype:'success',result:'Done',session_id:'other'}));
    process.exit(0);
}
if (scenario === 'protect-review' && !reviewLog) {
    const {writeProjectSettings} = await import('${root}/lib/config/settings');
    writeProjectSettings('app',{protected_branches:['feature']},process.env,home+'/repo');
}
if (['external','protect-review','missing-review','no-session','wrong-session'].includes(scenario) && !reviewLog) {
    writeFileSync(receiptPath,JSON.stringify({reviewPath:home+(scenario==='missing-review' ? '/absent' : '/calls')}));
} else {
    const path = ['src/','.'].includes(allowedPaths[0]) ? 'src/one' : allowedPaths[0];
    if (path.startsWith('src/')) {
        mkdirSync('src',{recursive:true});
    }
    writeFileSync(path,'worker '+key);
    git('add','--',path);
    git('commit','-qm',key);
    if (scenario === 'broken') {
        writeFileSync(receiptPath,'{');
    } else if (scenario !== 'missing-summary') {
        writeFileSync(receiptPath,JSON.stringify({verificationSummary:scenario === 'blank-summary' ? '  ' : 'Checked '+path}));
    }
    if (scenario === 'escape' || scenario === 'broken') {
        writeFileSync('other\\nfile','outside');
    }
    if (scenario === 'dirty') {
        writeFileSync(path,'pending');
    }
}
console.log(JSON.stringify({type:'result',subtype:'success',result:'Done',session_id:scenario === 'no-session' ? undefined : 'main-'+key}));`;
}

beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), "p"));
    repo = join(box, "repo");
    state = join(box, "state");
    file = join(box, "dispatch.json");
    mkdirSync(repo);
    env = {HOME: box, TMPDIR: box, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "app", PATH: `${box}${delimiter}${process.env.PATH}`};
    git("init", "-q", "-b", "feature");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.test");
    git("commit", "--allow-empty", "-qm", "Initial");
    git("branch", "main");
    base = git("rev-parse", "HEAD");
    projectId = withParaxDb(state, db => ensureProject(db, {slug: "app", localPath: repo}).id);
    env.PROJECT = projectId;
    for (const name of ["claude", "codex"]) {
        writeFileSync(join(box, name), fake(), {mode: 0o755});
    }
    writeFileSync(join(box, "check"), `#!${process.execPath}
import {appendFileSync,existsSync,readFileSync} from 'node:fs';
const step = process.argv[2];
appendFileSync(process.env.HOME+'/checks',step+'\\n');
if (step === 'build' && process.env.BACKGROUND_BUILD) {
    const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(15000)'],{stdio:['ignore','ignore','ignore'],detached:process.env.BACKGROUND_BUILD==='detached'});
    appendFileSync(process.env.HOME+'/background',String(child.pid));
    child.unref();
}
if (step === process.env.HOLD_CHECK) {
    const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(15000)']);
    const pids = [process.pid,child.pid];
    if (step === 'regression') {
        const detached = Bun.spawn([process.execPath,'-e','await Bun.sleep(15000)'],{detached:true,stdio:['ignore','ignore','ignore']});
        pids.push(detached.pid);
    }
    appendFileSync(process.env.HOME+'/checking',JSON.stringify(pids));
    await child.exited;
}
if (step.startsWith('unit')) {
    const n = Number(step.slice(4));
    const path = n === 1 ? 'src/one' : 'file'+(n-1);
    if (!readFileSync(path,'utf8').includes('T'+n) && readFileSync(path,'utf8') !== 'resolved') {
        process.exit(8);
    }
}
if (step === 'regression' && (!existsSync('src/one') || existsSync(process.env.HOME+'/fail'))) {
    process.exit(9);
}`, {mode: 0o755});
});

afterEach(() => {
    rmSync(box, {recursive: true});
});

/**
 * 发布正式方案、阶段批次和工程评审
 * @param modes 各项执行方式
 * @param first 首项的优先级或授权路径
 */
function prepare(modes: ExecutionMode[] = ["worker_worktree"], first?: Partial<Pick<ImplementationTaskDraft, "priority" | "files">>) {
    const project = join(state, "projects", env.PARAX_PROJECT_SLUG ?? basename(repo));
    const tasks = modes.map((mode, i) => ({checked: false, priority: "P1" as const, component: "app", title: `Change ${i + 1}`,
        surfacedBy: "plan-eng-review \u2014 issue", effortHuman: "~1h" as const, effortCc: "~1min" as const,
        files: [i === 0 ? "src/" : `file${i}`], verify: "Check results", ...i === 0 ? first : {}}));
    const ref = seedPlan(project, planKey, replaceImplementationTasks("# Plan: Changes\n", tasks, null), git("branch", "--show-current"));
    const phases = ["plan-review", "plan-case-review", "plan-eng-review"].map(phase => {
        execFileSync(process.execPath, [join(root, "bin/parax-phase-tasks.ts"), "publish", phase, ref, ref], {cwd: repo, env});
        const runId = withParaxDb(state, db => db.query<{run_id: string}, string[]>(
            "SELECT run_id FROM parax_phase_tasks WHERE phase=?").get(phase)!.run_id);
        return {phase, runId};
    });
    execFileSync(process.execPath, [join(root, "bin/parax-review-log.ts"), "write"], {cwd: repo, env, stdio: "pipe",
        input: JSON.stringify({type: "plan-eng-review", plan: planKey, via: "autoplan", status: "clean", mode: "FULL_REVIEW",
            unresolved: 0, issues_found: 0, critical_gaps: 0})});
    const dispatch = {planKey, phases, build: ["check", "build"], regression: ["check", "regression"],
        tasks: modes.map((executionMode, i) => {
            const taskKey = `T${i + 1}`;
            const evidencePath = join(box, `${taskKey}.json`);
            if (executionMode === "current") {
                writeFileSync(evidencePath, JSON.stringify({kind: "current_receipt", planKey, taskKey, status: "completed", summary: "Inspected the agreed scope"}));
            }
            return {taskKey, executionMode, agentCode: executionMode === "worker_readonly" ? "codex" : "claude",
                dependsOn: i === 4 ? ["T1", "T2"] : [], unit: ["check", `unit${i + 1}`], evidencePath};
        })};
    writeFileSync(file, JSON.stringify(dispatch));
    return dispatch;
}

/**
 * 走公共入口并保留失败时的原始输出
 * @param code 预期退出码
 * @param args 子命令及参数
 */
function run(code: number, ...args: string[]): Result {
    const child = Bun.spawnSync([...cli, ...args], {cwd: repo, env, timeout: 8000});
    expect(child.exitCode, `${args}: ${child.stderr} ${child.stdout}`).toBe(code);
    return JSON.parse(child.stdout.toString());
}

/**
 * 预加载测试替身后从命令行入口执行并行派发
 * @param preloadCode 在入口执行前加载的脚本内容
 */
function runWithPreload(preloadCode: string) {
    const preload = join(box, "preload.ts");
    writeFileSync(preload, preloadCode);
    try {
        return Bun.spawnSync([process.execPath, "--preload", preload, cli[1]!, "orchestrate", "--parallel", file, "--approve"], {cwd: repo, env});
    } finally {
        rmSync(preload);
    }
}

/**
 * 读取实际工具调用记录
 */
function calls() {
    return readFileSync(join(box, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
}

/**
 * 按实际执行顺序读取合入后的复验记录
 */
function checks() {
    return readFileSync(join(box, "checks"), "utf8").trim().split("\n");
}

/**
 * 检查临时树与分支均已清理
 */
function cleaned() {
    expect(git("branch", "--format=%(refname:short)")).toBe("feature\nmain");
    expect(git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
}

/**
 * 启动并等待写路进入可控停点
 * @param count 同波受管写路数
 */
async function hold(count = 1) {
    const child = Bun.spawn([...cli, "orchestrate", "--parallel", file, "--approve"], {cwd: repo, env: {...env, SCENARIO: "hold"}, stdout: "pipe"});
    for (let i = 1; i <= count; i++) {
        while (!existsSync(join(box, `startedT${i}`)) && child.exitCode === null) {
            await Bun.sleep(10);
        }
    }
    expect(child.exitCode).toBeNull();
    return child;
}

test("top-level help lists orchestrate and the old run command exits with usage", () => {
    const help = Bun.spawnSync([...cli, "--help"], {cwd: repo, env});
    expect(help.exitCode).toBe(0);
    const usage = help.stdout.toString();
    expect(usage).toContain("parax <orchestrate|status|stop|resume|monitor>");
    expect(usage).toContain("  monitor [--batch <id>]");
    expect([...usage.matchAll(/parax <([^>]+)>/g)].flatMap(match => match[1]!.split("|"))).toHaveLength(14);
    expect(usage).toContain("  orchestrate [--mode standard] [--skill <skill>]");
    expect(usage).toContain("  orchestrate --mode guided [--skill implement]");
    expect(usage).toContain("  orchestrate --mode auto [--accept <decision-id>] [--parallel <dispatch.json> --approve]");
    expect(usage).toContain("  orchestrate --mode autopilot --assignment <text>");
    expect(usage).not.toMatch(/--mode auto.*--skill/);
    expect(usage).toContain("  orchestrate --parallel <dispatch.json> [--approve]");
    expect(usage).not.toMatch(/^\s+run\b/m);
    const retired = Bun.spawnSync([...cli, "run"], {cwd: repo, env});
    expect(retired.exitCode).toBe(2);
    expect(retired.stdout.toString()).toBe(usage);
});

/**
 * 记录真实派发尝试打开的窗格，让分屏失败以核对任务结果
 */
function recordSplits() {
    env.TMUX = join(box, "splits");
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(1));
        db.run("UPDATE parax_user_configs SET monitor_enabled = 1");
    });
    writeFileSync(join(box, "tmux"), `#!${process.execPath}
import {appendFileSync} from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'display-message') {
    console.log('0 160 40');
} else if (args[0] === 'split-window') {
    appendFileSync(process.env.TMUX, JSON.stringify(args) + '\\n');
    process.exit(1);
}`, {mode: 0o755});
}

test("a conflicting parallel claim returns queued without starting a viewer", () => {
    recordSplits();
    prepare(["worker_readonly"]);
    const child = runWithPreload(`
        import {spyOn} from "bun:test";
        import * as pool from "${root}/lib/orchestrator/runtime-slots.ts";
        spyOn(pool, "claimSlot").mockImplementation(() => {
            console.error("claim conflict");
            return {status: "conflict"};
        });
    `);
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    expect(child.stderr.toString()).toContain("claim conflict");
    expect(JSON.parse(child.stdout.toString())).toMatchObject({action: "queued", runs: []});
    expect(readFileSync(env.TMUX!, "utf8")).not.toContain("--viewer");
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("preview and mismatched publication leave the saved Plan and jobs untouched", () => {
    recordSplits();
    const draft = prepare();
    const original = planBody(join(state, "projects/app"), `parax-plan://app/${planKey}`);
    const preview = run(0, "orchestrate", "--parallel", file);
    expect(preview).toMatchObject({tasks: [{jobNo: 1, assignment: "Change 1", modelLabel: "Follow", allowedPaths: ["src/"]}],
        phaseRuns: draft.phases.map(p => p.runId), baseSha: base});
    draft.phases[2]!.runId = "older";
    writeFileSync(file, JSON.stringify(draft));
    expect(run(1, "orchestrate", "--parallel", file, "--approve").action).toBe("unmatched");
    expect(listProjectJobs(state, projectId)).toEqual([]);
    expect(existsSync(env.TMUX!)).toBeFalse();
    expect(planBody(join(state, "projects/app"), `parax-plan://app/${planKey}`)).toBe(original);
    cleaned();
});

test("the equals form approves the displayed dispatch without changing its paths", () => {
    prepare();
    const preview = run(0, "orchestrate", `--parallel=${file}`);
    writeFileSync(file, JSON.stringify(preview));
    const {jobs} = run(0, "orchestrate", `--parallel=${file}`, "--approve");
    expect(jobs[0]).toMatchObject({status: "completed", allowed_paths_json: '["src/"]'});
});

test("a preview cannot approve different files on the same Plan and published runs", () => {
    const draft = prepare();
    const preview = run(0, "orchestrate", "--parallel", file);
    const project = join(state, "projects/app");
    const original = planBody(project, `parax-plan://app/${planKey}`);
    seedPlan(project, planKey, original.replace("src/", "elsewhere"), "feature");
    writeFileSync(file, JSON.stringify({...draft, ...preview}));
    expect(run(1, "orchestrate", "--parallel", file, "--approve").action).toBe("unmatched");
    expect(listProjectJobs(state, projectId)).toEqual([]);
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test.each(["missing", "issues_open", "stale", "other commit"])("a %s engineering review creates no parallel jobs", reason => {
    prepare(["current"]);
    withParaxDb(state, db => {
        if (reason === "missing") {
            db.run("DELETE FROM parax_reviews");
        } else if (reason === "issues_open") {
            db.run(`INSERT INTO parax_reviews (id, created_by, created_at, updated_by, updated_at, project_id, plan_id, branch, kind, status, commit_sha)
                SELECT 'open', created_by, created_at, updated_by, updated_at, project_id, plan_id, branch, kind, 'issues_open', commit_sha FROM parax_reviews`);
        } else if (reason === "stale") {
            db.run("UPDATE parax_reviews SET created_at=?", [new Date(Date.now() - 8 * 86400000).toISOString()]);
        } else {
            db.run("UPDATE parax_reviews SET commit_sha='old'");
        }
    });
    expect(run(1, "orchestrate", "--parallel", file, "--approve").action).toBe("unmatched");
    expect(listProjectJobs(state, projectId)).toEqual([]);
});

test.each(["develop", "configured", "unknown base"])("worktree dispatch rejects %s before creating a job", branch => {
    if (branch === "develop") {
        git("branch", "-m", "develop");
    } else if (branch === "configured") {
        writeProjectSettings("app", {protected_branches: ["feat*"]}, env, repo);
    } else {
        git("branch", "-d", "main");
    }
    prepare();
    const child = Bun.spawnSync([...cli, "orchestrate", "--parallel", file, "--approve"], {cwd: repo, env});
    expect(child.exitCode).toBe(1);
    expect(child.stderr.toString()).toContain("development branch");
    expect(listProjectJobs(state, projectId)).toEqual([]);
});

test("integration honors protection configured after dispatch", async () => {
    prepare();
    const child = await hold();
    writeProjectSettings("app", {protected_branches: ["feature"]}, env, repo);
    writeFileSync(join(box, "go"), "");
    expect(await child.exited).toBe(1);
    expect((await new Response(child.stdout).json() as Result).action).toBe("blocked");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("a stop during checkout inspection prevents the pending merge", () => {
    prepare();
    const child = runWithPreload(`
        import {spyOn} from "bun:test";
        import * as tree from "${root}/lib/orchestrator/batch-worktree.ts";
        import {withParaxDb} from "${root}/lib/db";
        import {listProjectJobs,transitionJobStatus} from "${root}/lib/orchestrator/runtime-store.ts";
        const git = tree.git;
        spyOn(tree, "git").mockImplementation((cwd, ...args) => {
            const out = git(cwd, ...args);
            if (cwd === process.cwd() && args[0] === "status") {
                const job = listProjectJobs(process.env.PARAX_STATE_ROOT, process.env.PROJECT)[0];
                withParaxDb(process.env.PARAX_STATE_ROOT, db => transitionJobStatus(db, job.id, "merge_pending", "blocked"));
            }
            return out;
        });
    `);
    expect(child.exitCode).toBe(1);
    expect(JSON.parse(child.stdout.toString()).action).toBe("blocked");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("disjoint workers queue in completion order, merge by job number and refresh only after the wave", () => {
    env.SCENARIO = "waves";
    prepare(["worker_worktree", "worker_worktree", "worker_readonly", "current", "worker_worktree"]);
    const result = run(0, "orchestrate", "--parallel", file, "--approve");
    const {jobs, runs} = result;
    expect(jobs.map(job => job.status)).toEqual(Array(5).fill("completed"));
    expect(runs.map(call => call.job_id)).toEqual([jobs[0]!.id, jobs[1]!.id, jobs[2]!.id, jobs[4]!.id]);
    expect(readFileSync(join(box, "order"), "utf8")).toBe(base);
    const merges = git("log", "--first-parent", "--merges", "--reverse", "--format=%H").split("\n");
    expect(merges.map(id => git("show", "-s", "--format=%s", `${id}^2`))).toEqual(["T1", "T2", "T5"]);
    const states = jobs.map(job => JSON.parse(job.result_summary_json!));
    expect(states.map(s => s.baseSha)).toEqual([base, base, base, base, merges[1]]);
    expect(states[4]).toMatchObject({wave: 2, dependsOn: ["T1", "T2"]});
    expect(calls().find(call => call.key === "T5").head).toBe(merges[1]);
    expect(calls().find(call => call.key === "T3").args).toContain('sandbox_mode="read-only"');
    expect(readFileSync(states[2].evidencePath, "utf8")).toContain("Evidence: clean");
    expect(readFileSync(states[3].evidencePath, "utf8")).toContain("Inspected");
    expect(checks()).toEqual([1, 2, 5].flatMap(i => ["build", `unit${i}`, "regression"]));
    expect(result.handoff).toEqual(["review", "qa", "ship"]);
    expect(run(0, "stop", jobs[0]!.batch_id).action).toBe("completed");
    expect(run(0, "stop", jobs[0]!.id, "--cancel").action).toBe("completed");
    expect(result.active).toBe(0);
    cleaned();
});

test("the gate retains the exact violating path and explicit cancellation removes only the isolated work", () => {
    env.SCENARIO = "escape";
    prepare();
    const {jobs: [job], active} = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(active).toBe(0);
    expect(job!.status).toBe("blocked");
    expect(JSON.parse(job!.result_summary_json!).violations).toEqual([{source: "untracked", path: "other\nfile", reason: "outside_allowed_paths"}]);
    expect(existsSync(join(job!.worktree_path!, "other\nfile"))).toBe(true);
    expect(git("rev-parse", "HEAD")).toBe(base);
    expect(run(1, "resume", job!.id).jobs[0]!.status).toBe("blocked");
    expect(run(0, "stop", job!.batch_id, "--cancel").jobs[0]!.status).toBe("cancelled");
    cleaned();
});

test.each(["Plan", "text", "kind", "planKey", "taskKey", "status", "summary", "batchId", "jobId"])("current rejects invalid evidence: %s", field => {
    const path = prepare(["current"]).tasks[0]!.evidencePath;
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    if (field === "Plan") {
        writeFileSync(path, planBody(join(state, "projects/app"), `parax-plan://app/${planKey}`));
    } else if (field === "text") {
        writeFileSync(path, "Inspected the agreed scope");
    } else {
        writeFileSync(path, JSON.stringify({...receipt, [field]: field === "summary" ? "  " : "other"}));
    }
    const result = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(result.jobs[0]!.status).toBe("blocked");
    expect(result.runs).toEqual([]);
});

test("a missing current receipt holds the whole wave until evidence arrives", () => {
    const draft = prepare(["worker_worktree", "current"]);
    const evidence = draft.tasks[1]!.evidencePath;
    const receipt = readFileSync(evidence);
    rmSync(evidence);
    const result = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(result.jobs.map(job => job.status)).toEqual(["merge_pending", "blocked"]);
    expect(git("rev-parse", "HEAD")).toBe(base);
    writeFileSync(evidence, JSON.stringify({...JSON.parse(receipt.toString()), jobId: result.jobs[1]!.id, batchId: result.jobs[1]!.batch_id}));
    expect(run(0, "resume", result.jobs[1]!.id).action).toBe("completed");
    expect(calls()).toHaveLength(1);
    cleaned();
});

test.each(["merge", "cancel"])("%s removes only the managed worktree browser directory", async action => {
    prepare();
    const child = await hold();
    const job = listProjectJobs(state, projectId)[0]!;
    const project = join(state, "projects/app");
    const browser = join(project, "browser/worktrees", worktreeBrowserKey(job.worktree_path!)!);
    mkdirSync(browser, {recursive: true});
    writeFileSync(join(browser, "browser.log"), "worker");
    const shared = ["browser", "designs", "qa-runs"].map(name => join(project, name));
    for (const dir of shared) {
        mkdirSync(dir, {recursive: true});
        writeFileSync(join(dir, "keep"), "primary");
    }
    if (action === "cancel") {
        expect(run(0, "stop", job.id, "--cancel").action).toBe("cancelled");
        expect(await child.exited).toBe(1);
    } else {
        writeFileSync(join(box, "go"), "");
        expect(await child.exited).toBe(0);
    }
    expect(existsSync(job.worktree_path!)).toBeFalse();
    expect(existsSync(browser)).toBeFalse();
    for (const dir of shared) {
        expect(readFileSync(join(dir, "keep"), "utf8")).toBe("primary");
    }
    expect(existsSync(join(state, "parax.db"))).toBeTrue();
    expect(listProjectJobs(state, projectId)[0]!.id).toBe(job.id);
});

test.each(["symlinked state root", "local repository"])("a worker uses the batch browser directory with a %s", scenario => {
    if (scenario === "symlinked state root") {
        env.PARAX_STATE_ROOT = join(box, "alias");
        symlinkSync(state, env.PARAX_STATE_ROOT, "junction");
    } else {
        delete env.PARAX_PROJECT_SLUG;
        env.PARAX_BROWSER_REPO_ROOT = repo;
    }
    env.SCENARIO = "browser";
    prepare();
    expect(run(0, "orchestrate", "--parallel", file, "--approve").action).toBe("completed");
    const worker = JSON.parse(readFileSync(join(box, "browser"), "utf8"));
    const slug = scenario === "symlinked state root" ? "app" : "repo";
    expect(worker.slug).toBe(slug);
    expect(worker.parent).toBeUndefined();
    expect(worker.browserDir).toStartWith(join(env.PARAX_STATE_ROOT!, "projects", slug, "browser/worktrees/"));
    expect(existsSync(worker.browserDir)).toBeFalse();
    cleaned();
});

test.each(["slug", "encoded path"])("integration completes when the browser %s is too long", field => {
    if (field === "slug") {
        env.PARAX_PROJECT_SLUG = "a".repeat(129);
    } else {
        const longer = join(box, "项".repeat(30));
        renameSync(state, longer);
        state = longer;
        env.PARAX_STATE_ROOT = state;
    }
    prepare();
    expect(run(0, "orchestrate", "--parallel", file, "--approve").action).toBe("completed");
    cleaned();
});

test("cancellation removes both browser directories after corrupt state and a recycled PID", () => {
    env.SCENARIO = "offline";
    prepare(["worker_worktree", "worker_worktree"]);
    const {jobs} = run(1, "orchestrate", "--parallel", file, "--approve");
    const dirs = jobs.map(job => join(state, "projects/app/browser/worktrees", worktreeBrowserKey(job.worktree_path!)!));
    mkdirSync(dirs[0]!, {recursive: true});
    writeFileSync(join(dirs[0]!, "daemon.json"), "{");
    writeBrowserState(join(dirs[1]!, "daemon.json"), {
        version: 1, slug: "app", pid: process.pid, port: 43123, startedAt: new Date().toISOString(),
        runtimeVersion: "1.0.0", commandMarker: BROWSER_DAEMON_MARKER, controlToken: "test-control-token",
    });
    expect(run(0, "stop", jobs[0]!.batch_id, "--cancel").action).toBe("cancelled");
    expect(dirs.map(dir => existsSync(dir))).toEqual([false, false]);
    cleaned();
});

test.each(["worker", "development"])("hidden untracked files in the %s checkout block integration", async target => {
    git("config", "status.showUntrackedFiles", "no");
    prepare();
    const child = await hold();
    const tree = readFileSync(join(box, "startedT1"), "utf8");
    const dir = join(target === "worker" ? tree : repo, "src");
    mkdirSync(dir);
    const path = join(dir, "remaining.ts");
    writeFileSync(path, "pending");
    writeFileSync(join(box, "go"), "");
    expect(await child.exited).toBe(1);
    const result = await new Response(child.stdout).json() as Result;
    expect(result.jobs[0]?.status).toBe("blocked");
    expect(readFileSync(path, "utf8")).toBe("pending");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test.each(["worker", "development"])("regression leaves a hidden file in the %s checkout and prevents cleanup", async target => {
    git("config", "status.showUntrackedFiles", "no");
    const draft = prepare();
    draft.regression = [process.execPath, "-e", 'await Bun.write(await Bun.file(process.env.HOME+"/go").text(), "pending")'];
    writeFileSync(file, JSON.stringify(draft));
    const child = await hold();
    const tree = readFileSync(join(box, "startedT1"), "utf8");
    const path = join(target === "worker" ? tree : repo, "src/remaining.ts");
    writeFileSync(join(box, "go"), path);
    expect(await child.exited).toBe(1);
    const result = await new Response(child.stdout).json() as Result;
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).reason).toBe("Verification left unintegrated changes");
    expect(existsSync(tree)).toBeTrue();
    expect(readFileSync(path, "utf8")).toBe("pending");
});

test.each(["missing-summary", "blank-summary"])("a standalone writer with %s cannot merge", scenario => {
    prepare();
    env.SCENARIO = scenario;
    const job = run(1, "orchestrate", "--parallel", file, "--approve").jobs[0]!;
    expect(job.status).toBe("blocked");
    expect(JSON.parse(job.result_summary_json!).reason).toBe("Missing implementation verification summary");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("uncommitted authorized work survives instead of being discarded after merging", () => {
    env.SCENARIO = "dirty";
    prepare();
    const job = run(1, "orchestrate", "--parallel", file, "--approve").jobs[0]!;
    expect(job.status).toBe("blocked");
    expect(readFileSync(join(job.worktree_path!, "src/one"), "utf8")).toBe("pending");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("a real conflict survives until manual resolution and resume only verifies the existing merge", async () => {
    prepare();
    const child = await hold();
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src/one"), "concurrent edit");
    git("add", "src/one");
    git("commit", "-qm", "Concurrent");
    writeFileSync(join(box, "go"), "");
    expect(await child.exited).toBe(1);
    const job = (await new Response(child.stdout).json() as Result).jobs[0]!;
    expect(job.status).toBe("blocked");
    expect(git("diff", "--name-only", "--diff-filter=U")).toBe("src/one");
    expect(existsSync(job.worktree_path!)).toBe(true);
    writeFileSync(join(repo, "src/one"), "resolved");
    git("add", "src/one");
    git("commit", "-qm", "Resolved");
    const resolved = git("rev-parse", "HEAD");
    expect(run(0, "resume", job.batch_id).jobs[0]!.status).toBe("completed");
    expect(git("rev-parse", "HEAD")).toBe(resolved);
    expect(checks()).toEqual(["build", "unit1", "regression"]);
    expect(calls()).toHaveLength(1);
    cleaned();
});

test("a failed combined regression retains both trees and resume verifies before the next merge", () => {
    prepare(["worker_worktree", "worker_worktree"]);
    writeFileSync(join(box, "fail"), "");
    const {jobs} = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(jobs.map(job => job.status)).toEqual(["blocked", "merge_pending"]);
    expect(jobs.every(job => existsSync(job.worktree_path!))).toBe(true);
    expect(existsSync(join(repo, "file1"))).toBe(false);
    const first = ["build", "unit1", "regression"];
    expect(checks()).toEqual(first);
    rmSync(join(box, "fail"));
    expect(run(0, "resume", jobs[1]!.id).jobs.map(job => job.status)).toEqual(["completed", "completed"]);
    expect(calls()).toHaveLength(2);
    expect(checks()).toEqual([...first, ...first, "build", "unit2", "regression"]);
    expect(git("rev-list", "--count", "--merges", "HEAD")).toBe("2");
    cleaned();
});

test("stop interrupts a live worker without cleanup or dispatching another wave", async () => {
    recordSplits();
    const draft = prepare(["worker_worktree", "worker_worktree"]);
    draft.tasks[1]!.dependsOn = ["T1"];
    writeFileSync(file, JSON.stringify(draft));
    const child = await hold();
    const job = listProjectJobs(state, projectId)[0]!;
    expect(run(0, "resume", job.id).action).toBe("observe_live");
    expect(run(0, "status", "--batch", job.batch_id, "--json").stdoutTail).toContain("running T1");
    expect(run(0, "status").stderrTail).toContain("checking T1");
    expect(run(0, "stop", job.batch_id).jobs[0]!.status).toBe("blocked");
    expect(await child.exited).toBe(1);
    expect(existsSync(job.worktree_path!)).toBe(true);
    expect(run(0, "status", "--batch", job.batch_id).active).toBe(0);
    expect(calls()).toHaveLength(1);
    const result = run(0, "stop", job.id, "--cancel");
    expect(result.action).toBe("cancelled");
    expect(result.jobs.map(item => item.status)).toEqual(["cancelled", "cancelled"]);
    expect(run(0, "stop", job.id).action).toBe("cancelled");
    const splits = readFileSync(env.TMUX!, "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(splits.map(args => args.includes("--viewer") ? "viewer" : "monitor")).toEqual(["monitor", "viewer"]);
    cleaned();
});

test.each(["build", "unit1", "regression"])("stop reaps the %s process tree and preserves merged work", async step => {
    prepare();
    if (step === "unit1") {
        env.BACKGROUND_BUILD = "1";
    }
    const child = Bun.spawn([...cli, "orchestrate", "--parallel", file, "--approve"],
        {cwd: repo, env: {...env, HOLD_CHECK: step}, stdout: "pipe"});
    const checking = join(box, "checking");
    while (!existsSync(checking) && child.exitCode === null) {
        await Bun.sleep(10);
    }
    const pids: number[] = JSON.parse(readFileSync(checking, "utf8"));
    const job = listProjectJobs(state, projectId)[0]!;
    try {
        expect(job.status).toBe("merge_pending");
        expect(pids.every(pid => isProcessAlive(pid))).toBeTrue();
        const stopped = run(0, "stop", job.batch_id);
        expect(pids.map(pid => isProcessAlive(pid))).toEqual(step === "regression" ? [false, false, false] : [false, false]);
        if (step === "unit1") {
            const background = Number(readFileSync(join(box, "background"), "utf8"));
            pids.push(background);
            expect(isProcessAlive(background)).toBeFalse();
        }
        expect(await child.exited).toBe(1);
        expect(stopped.action).toBe("blocked");
        const saved = JSON.parse(stopped.jobs[0]!.result_summary_json!);
        expect(saved.reason).toBe("Stopped");
        expect(existsSync(saved.stdoutPath)).toBeTrue();
        expect(existsSync(job.worktree_path!)).toBeTrue();
        const sequence = ["build", "unit1", "regression"];
        const prefix = sequence.slice(0, sequence.indexOf(step) + 1);
        expect(checks()).toEqual(prefix);
        expect(run(0, "resume", job.id).action).toBe("completed");
        expect(checks()).toEqual([...prefix, ...sequence]);
        expect(calls()).toHaveLength(1);
        cleaned();
    } finally {
        for (const pid of pids) {
            if (isProcessAlive(pid)) {
                process.kill(pid, "SIGKILL");
            }
        }
        await child.exited;
    }
}, 15000);

test("a detached build child blocks resume and cancellation until it exits", () => {
    prepare();
    env.BACKGROUND_BUILD = "detached";
    const job = run(1, "orchestrate", "--parallel", file, "--approve").jobs[0]!;
    const pid = Number(readFileSync(join(box, "background"), "utf8"));
    try {
        expect(isProcessAlive(pid)).toBeTrue();
        expect(JSON.parse(job.result_summary_json!).escapedDescendants).toContain(pid);
        expect(run(0, "resume", job.id).action).toBe("observe_live");
        expect(run(0, "stop", job.id, "--cancel").action).toBe("blocked");
        expect(existsSync(job.worktree_path!)).toBeTrue();
    } finally {
        if (isProcessAlive(pid)) {
            process.kill(pid, "SIGKILL");
        }
    }
    expect(run(0, "stop", job.id, "--cancel").action).toBe("cancelled");
    cleaned();
});

test("a network error keeps the same tree for resume", () => {
    prepare();
    env.SCENARIO = "offline";
    const {jobs: [job], runs} = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(runs[0]).toMatchObject({status: "network_error", exit_code: 7});
    expect(job!.status).toBe("blocked");
    expect(existsSync(job!.worktree_path!)).toBe(true);
    delete env.SCENARIO;
    expect(run(0, "resume", job!.id).jobs[0]!.status).toBe("completed");
    expect(calls().map(call => call.cwd)).toEqual([job!.worktree_path, job!.worktree_path]);
    cleaned();
});

/**
 * 由另一项目占住唯一槽位，让本批留在排队状态
 */
function occupySlot() {
    return withParaxDb(state, db => {
        const [other] = createJobBatch(db, {project_id: ensureProject(db, {slug: "other"}).id, workflow_mode: "standard",
            jobs: [{skill_name: "review", agent_code: "codex", execution_mode: "worker_readonly", assignment: "Check"}]});
        const claim = claimJobForRun(db, other!.id, "queued", "step", "codex");
        if (claim.status !== "claimed") {
            throw new Error("Expected the other project to hold the slot");
        }
        markJobRunRunning(db, claim.run, JSON.stringify({pid: process.pid}));
        return claim.run;
    });
}

test("resume rejects a queued writer when branch protection changed before launch", () => {
    prepare();
    withParaxDb(state, db => withTransaction(db, setMaxConcurrency(1)));
    const occupied = occupySlot();
    const waiting = run(0, "orchestrate", "--parallel", file, "--approve");
    expect(waiting.action).toBe("queued");
    writeProjectSettings("app", {protected_branches: ["feature"]}, env, repo);
    withParaxDb(state, db => finishJobRun(db, occupied, {exit_code: 0, status: "ok"}));
    const resumed = run(1, "resume", waiting.jobs[0]!.id);
    expect(resumed.action).toBe("blocked");
    expect(resumed.runs).toEqual([]);
    expect(existsSync(join(box, "calls"))).toBeFalse();
    cleaned();
});

test("new branch protection allows the read-only review but blocks the next write", () => {
    env.SCENARIO = "protect-review";
    prepare();
    const result = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(result.action).toBe("blocked");
    expect(result.runs.map(run => [run.run_kind, run.status])).toEqual([["step", "ok"], ["review", "ok"]]);
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).reason).toBe("A development branch is required");
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("one shared slot queues behind another project then releases between main, external review and continuation", () => {
    env.SCENARIO = "external";
    recordSplits();
    prepare(["worker_worktree", "current"]);
    const occupied = occupySlot();
    const waiting = run(0, "orchestrate", "--parallel", file, "--approve");
    expect(waiting.jobs.map(job => job.status)).toEqual(["queued", "completed"]);
    expect(waiting.runs).toEqual([]);
    expect(readFileSync(env.TMUX!, "utf8").trim().split("\n").map(line => JSON.parse(line).slice(-2)))
        .toEqual([["--batch", waiting.jobs[0]!.batch_id]]);
    withParaxDb(state, db => finishJobRun(db, occupied, {exit_code: 0, status: "ok"}));
    const foreign = Bun.spawnSync([...cli, "status", "--batch", waiting.jobs[0]!.batch_id],
        {cwd: repo, env: {...env, PARAX_PROJECT_SLUG: "other"}});
    expect(foreign.exitCode).toBe(1);
    expect(foreign.stdout.toString()).toBe("");
    expect(foreign.stderr.toString()).toContain("Unknown job or batch");
    const result = run(0, "resume", waiting.jobs[0]!.batch_id);
    expect(result.runs.map(r => [r.run_no, r.run_kind, r.agent_code, r.status])).toEqual([
        [1, "step", "claude", "ok"], [2, "review", "codex", "ok"], [3, "step", "claude", "ok"],
    ]);
    const splits: string[][] = readFileSync(env.TMUX!, "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(splits.filter(args => args.includes("--batch"))).toHaveLength(2);
    expect(splits.filter(args => args.includes("--viewer")).map(args => args.at(-3)!.split("/").at(-1)))
        .toEqual([`${result.runs[0]!.id}.stdout.log`, `${result.runs[2]!.id}.stdout.log`]);
    expect(calls().map(call => call.active)).toEqual([1, 1, 1]);
    expect(calls()[1].reviewPath).toBe(join(box, "calls"));
    expect(calls()[1].args).toContain('sandbox_mode="read-only"');
    expect(calls()[2].args).toContain("main-T1");
    expect(readFileSync(calls()[2].reviewLog, "utf8")).toContain("Evidence: clean");
    expect(result.active).toBe(0);
    cleaned();
});

test("an empty approved dispatch returns before opening a database", () => {
    recordSplits();
    const draft = prepare();
    writeFileSync(file, JSON.stringify({...draft, tasks: []}));
    expect(run(1, "orchestrate", "--parallel", file, "--approve").action).toBe("unmatched");
    expect(existsSync(env.TMUX!)).toBeFalse();
    env.PARAX_STATE_ROOT = join(box, "unused");
    expect(run(1, "orchestrate", "--parallel", file, "--approve").action).toBe("unmatched");
    expect(existsSync(env.PARAX_STATE_ROOT)).toBe(false);
});

test("a selected P3 waits for the selected higher priorities even when listed first", () => {
    prepare(["worker_worktree", "current", "worker_readonly"], {priority: "P3"});
    const result = run(0, "orchestrate", "--parallel", file, "--approve");
    const states = result.jobs.map(job => JSON.parse(job.result_summary_json!));
    expect(states.map(s => [s.taskKey, s.wave])).toEqual([["T2", 1], ["T3", 1], ["T1", 2]]);
    expect(states[2].dependsOn).toEqual(["T2", "T3"]);
    cleaned();
});

test.each([".", "./"])("a repository root allowance %s includes files in nested directories", path => {
    prepare(["worker_worktree"], {files: [path]});
    expect(run(0, "orchestrate", "--parallel", file, "--approve").action).toBe("completed");
    expect(readFileSync(join(repo, "src/one"), "utf8")).toBe("worker T1");
    cleaned();
});

test("a malformed worker receipt still preserves violations and native metadata", () => {
    env.SCENARIO = "broken";
    prepare();
    const {jobs, runs, active} = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(active).toBe(0);
    expect(runs[0]).toMatchObject({status: "failed", exit_code: 0, cli_session_id: "main-T1"});
    expect(jobs[0]!.status).toBe("blocked");
    expect(JSON.parse(jobs[0]!.result_summary_json!).violations).toEqual([{source: "untracked", path: "other\nfile", reason: "outside_allowed_paths"}]);
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test.each(["disabled", "missing-review"])("parallel review blocks before route lookup: %s", scenario => {
    env.SCENARIO = scenario === "disabled" ? "external" : scenario;
    prepare();
    if (scenario === "disabled") {
        withParaxDb(state, db => {
            withTransaction(db, setMaxConcurrency(1));
            db.run("UPDATE parax_user_configs SET external_reviews='disabled'");
        });
    }
    const child = runWithPreload(`
        import {spyOn} from "bun:test";
        import * as routes from "${root}/lib/agents/routes.ts";
        spyOn(routes, "resolveExternalRoute").mockImplementation(() => {
            throw new Error("Unexpected route lookup");
        });
    `);
    expect(child.exitCode).toBe(1);
    expect(child.stderr.toString()).not.toContain("Unexpected route lookup");
    expect(JSON.parse(JSON.parse(child.stdout.toString()).jobs[0].result_summary_json).reason).toBe("External review unavailable");
    expect(calls()).toHaveLength(1);
});

test("external review waits for a main session ID and cannot silently start a new main thread", () => {
    env.SCENARIO = "no-session";
    prepare();
    const result = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(result.active).toBe(0);
    expect(result.jobs[0]!.status).toBe("blocked");
    expect(result.runs[0]!.cli_session_id).toBeNull();
    expect(run(1, "resume", result.jobs[0]!.id).runs).toHaveLength(1);
    expect(calls()).toHaveLength(1);
});

test("two resumes keep the original pending commit after the branch moves", () => {
    const draft = prepare(["worker_worktree", "current"]);
    const evidence = draft.tasks[1]!.evidencePath;
    const receipt = readFileSync(evidence);
    rmSync(evidence);
    const job = run(1, "orchestrate", "--parallel", file, "--approve").jobs[0]!;
    expect(job.status).toBe("merge_pending");
    const original = JSON.parse(job.result_summary_json!).commit;
    git("-C", job.worktree_path!, "commit", "--allow-empty", "-qm", "Changed");
    writeFileSync(evidence, receipt);
    for (let i = 0; i < 2; i++) {
        const current = run(1, "resume", job.id).jobs[0]!;
        expect(current.status).toBe("blocked");
        expect(JSON.parse(current.result_summary_json!)).toMatchObject({commit: original, reason: "Pending worktree changed"});
    }
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("a run already settled by the pool stays interrupted without rejecting the wave", async () => {
    prepare();
    const child = await hold();
    const job = listProjectJobs(state, projectId)[0]!;
    claimSlot(state, {jobId: job.id, executionMode: "worker_worktree", kind: "step", agent: "claude"}, () => false);
    writeFileSync(join(box, "go"), "");
    expect(await child.exited).toBe(1);
    const result = await new Response(child.stdout).json() as Result;
    expect(result.runs[0]).toMatchObject({job_id: job.id, run_no: 1, status: "interrupted", exit_code: null});
    expect(result.jobs[0]!.status).toBe("blocked");
    expect(result.active).toBe(0);
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).ready).not.toBeTrue();
});

test("resume never promotes a saved ready receipt from an interrupted run", () => {
    prepare();
    env.SCENARIO = "dirty";
    const job = run(1, "orchestrate", "--parallel", file, "--approve").jobs[0]!;
    git("-C", job.worktree_path!, "restore", "src/one");
    expect(JSON.parse(job.result_summary_json!).ready).toBeTrue();
    withParaxDb(state, db => db.run("UPDATE parax_job_runs SET status='interrupted' WHERE job_id=?", [job.id]));
    const resumed = run(1, "resume", job.id);
    expect(resumed.action).toBe("blocked");
    expect(JSON.parse(resumed.jobs[0]!.result_summary_json!)).toMatchObject({
        ready: false, reason: "A successful worker run is required for integration",
    });
    expect(calls()).toHaveLength(1);
    expect(git("rev-parse", "HEAD")).toBe(base);
});

test("stop records detached children and still reaps the other workers before cancellation", async () => {
    env.DETACH = "1";
    prepare(["worker_worktree", "worker_worktree"]);
    const child = await hold(2);
    const pid = Number(readFileSync(join(box, "detached"), "utf8"));
    const id = listProjectJobs(state, projectId)[0]!.batch_id;
    try {
        const result = run(0, "stop", id, "--cancel");
        expect(result.action).toBe("blocked");
        expect(result.active).toBe(0);
        expect(await child.exited).toBe(1);
        expect(JSON.parse(result.jobs[0]!.result_summary_json!).escapedDescendants).toContain(pid);
        expect(run(0, "stop", id, "--cancel").action).toBe("blocked");
        expect(result.jobs.every(job => existsSync(job.worktree_path!))).toBe(true);
    } finally {
        writeFileSync(join(box, "go"), "");
        if (isProcessAlive(pid)) {
            process.kill(pid, "SIGKILL");
        }
    }
    expect(run(0, "stop", id, "--cancel").action).toBe("cancelled");
    cleaned();
});

test.each(["cancelled", "failed"] as const)("stop and resume preserve %s ahead of a completed last job", status => {
    env.SCENARIO = "offline";
    prepare(["worker_worktree", "current"]);
    const [job, last] = run(1, "orchestrate", "--parallel", file, "--approve").jobs;
    expect(last!.status).toBe("completed");
    if (status === "cancelled") {
        run(0, "stop", job!.id, "--cancel");
    } else {
        withParaxDb(state, db => transitionJobStatus(db, job!.id, "blocked", "failed"));
    }
    const stopped = run(0, "stop", job!.batch_id);
    expect(stopped.action).toBe(status);
    expect(stopped.handoff).toBeUndefined();
    expect(run(0, "resume", job!.batch_id).action).toBe(status);
});

test("a mismatched continuation keeps the original main session for resume", () => {
    env.SCENARIO = "wrong-session";
    prepare();
    const result = run(1, "orchestrate", "--parallel", file, "--approve");
    expect(result.runs[2]).toMatchObject({status: "failed", cli_session_id: "other"});
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).stepSessionId).toBe("main-T1");
    env.SCENARIO = "external";
    expect(run(0, "resume", result.jobs[0]!.id).action).toBe("completed");
    expect(calls()[3].args).toContain("main-T1");
});

test("cancellation inspects every worktree before deleting the first one", () => {
    prepare(["worker_worktree", "worker_worktree"]);
    writeFileSync(join(box, "fail"), "");
    const {jobs} = run(1, "orchestrate", "--parallel", file, "--approve");
    const second = jobs[1]!;
    git("-C", second.worktree_path!, "switch", "--detach");
    expect(run(0, "stop", second.batch_id, "--cancel").action).toBe("blocked");
    expect(jobs.every(job => existsSync(job.worktree_path!))).toBe(true);
    git("-C", second.worktree_path!, "switch", second.worktree_branch!);
    expect(run(0, "stop", second.batch_id, "--cancel").action).toBe("cancelled");
    cleaned();
});
