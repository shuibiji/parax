/**
 * @fileoverview 用假 tmux、临时单库和受管子进程验证自动分屏与只读日志
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setMaxConcurrency} from "../lib/config/settings";
import {ensureProject, withParaxDb, withTransaction} from "../lib/db";
import {createJobBatch} from "../lib/orchestrator/runtime-store";
import {buildMonitorSnapshot} from "../lib/orchestrator/monitor-view";
import {closeBatchPanesIfSettled, listLiveViewerJobs, openLogViewer, openMonitorIfEnabled} from "../lib/orchestrator/monitor-tmux";

const root = join(import.meta.dir, "..");
const cli = [process.execPath, join(root, "bin/parax.ts")];
const job = {batch_id: "batch", id: "one"};
const owner = {stdoutPath: "out log", stderrPath: "err log"};
let box: string;
let state: string;
let log: string;
let panes: string;

beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), "monitor-tmux-"));
    state = join(box, "state");
    log = join(box, "calls");
    panes = join(box, "panes");
    Object.assign(process.env, {HOME: box, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "app", TMUX: box, PATH: `${box}:${process.env.PATH}`});
    delete process.env.TMUX_PANE;
    delete process.env.PARAX_MONITOR_NESTED;
    writeFileSync(log, "");
    writeFileSync(panes, "{}");
    writeFileSync(join(box, "tmux"), `#!${process.execPath}
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';
const args = process.argv.slice(2);
const {TMUX: dir, SIZE, FAIL} = process.env;
appendFileSync(dir+'/calls', JSON.stringify(args)+'\\n');
if (args[0] === FAIL || (FAIL === 'viewer' && args.includes('--viewer'))) {
    process.exit(1);
}
const path = dir+'/panes';
const panes = JSON.parse(readFileSync(path, 'utf8'));
const target = args[args.indexOf('-t') + 1];
switch (args[0]) {
    case 'list-panes':
        for (const [id, options] of Object.entries(panes)) {
            if (!options.dead || !args.includes('#{==:#{pane_dead},0}')) {
                console.log([id, options['@parax_batch'], options['@parax_job'], options['@parax_role']].join('\\t'));
            }
        }
        break;
    case 'display-message':
        console.log(SIZE || '0 160 40');
        break;
    case 'split-window': {
        const id = '%'+(100+Object.keys(panes).length);
        panes[id] = {};
        console.log(id);
        break;
    }
    case 'respawn-pane':
        break;
    case 'set-option':
        panes[target][args.at(-2)] = args.at(-1);
        break;
    case 'kill-pane':
        delete panes[target];
        break;
    default:
        process.exit(2);
}
writeFileSync(path, JSON.stringify(panes));`, {mode: 0o755});
});

afterEach(() => {
    rmSync(box, {recursive: true});
});

/**
 * 在当前用户的配置行打开自动分屏
 */
function enable() {
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(4));
        db.run("UPDATE parax_user_configs SET monitor_enabled = 1");
    });
}

/**
 * 读取替身收到的完整参数
 * @param command 只取指定命令
 */
function calls(command?: string): string[][] {
    return readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line))
        .filter(args => !command || args[0] === command);
}

test("missing config, default off, nested monitor, Windows and missing TMUX make no calls", async () => {
    await openMonitorIfEnabled("batch");
    expect(existsSync(state)).toBeFalse();
    withParaxDb(state, db => withTransaction(db, setMaxConcurrency(4)));
    await openMonitorIfEnabled("batch");
    await openLogViewer(job, owner);
    await closeBatchPanesIfSettled("batch", "completed");
    enable();
    process.env.PARAX_MONITOR_NESTED = "1";
    try {
        await openMonitorIfEnabled("batch");
    } finally {
        delete process.env.PARAX_MONITOR_NESTED;
    }
    const original = process.platform;
    try {
        Object.defineProperty(process, "platform", {value: "win32"});
        await openMonitorIfEnabled("batch");
        await openLogViewer(job, owner);
        expect(await listLiveViewerJobs(process.env)).toEqual(new Set());
    } finally {
        Object.defineProperty(process, "platform", {value: original});
    }
    delete process.env.TMUX;
    await openMonitorIfEnabled("batch");
    await openLogViewer(job, owner);
    expect(await listLiveViewerJobs(process.env)).toEqual(new Set());
    expect(calls()).toEqual([]);
});

test("zoom and either small dimension leave the active pane alone", async () => {
    enable();
    for (const size of ["1 160 40", "0 79 20", "0 80 19"]) {
        process.env.SIZE = size;
        await openMonitorIfEnabled("batch");
        await openLogViewer(job, owner);
    }
    expect(calls("display-message")).toHaveLength(6);
    expect(calls("split-window")).toEqual([]);
});

test("only live viewers mark jobs and each batch keeps its own monitor until settlement", async () => {
    enable();
    const jobs = withParaxDb(state, db => createJobBatch(db, {project_id: ensureProject(db, {slug: "app"}).id,
        workflow_mode: "standard", jobs: ["One", "Two"].map(assignment => ({assignment,
            skill_name: "plan", execution_mode: "current", agent_code: "claude"}))}));
    const batchId = jobs[0]!.batch_id;
    const other = {"%51": {"@parax_batch": batchId, "@parax_role": "user"},
        "%52": {"@parax_batch": "other", "@parax_role": "viewer", "@parax_job": "other"}};
    writeFileSync(panes, JSON.stringify({...other,
        "%53": {"@parax_batch": batchId, "@parax_role": "viewer", "@parax_job": jobs[1]!.id, dead: true}}));
    process.env.SIZE = "0 80 20";
    await openMonitorIfEnabled(batchId);
    await openMonitorIfEnabled(batchId);
    await openLogViewer(jobs[0]!, owner);
    await openLogViewer(jobs[0]!, {stdoutPath: "next out", stderrPath: "next err"});
    expect(calls("respawn-pane")).toEqual([["respawn-pane", "-k", "-t", "%104", process.execPath,
        join(root, "bin/parax-monitor.ts"), "--viewer", "next out", "next err", jobs[0]!.id]]);
    const splits = calls("split-window");
    expect(splits).toHaveLength(2);
    expect(calls("display-message")).toHaveLength(2);
    expect(splits[0]!.slice(0, 5)).toEqual(["split-window", "-d", "-P", "-F", "#{pane_id}"]);
    expect(splits[0]!.slice(-4)).toEqual([process.execPath, join(root, "bin/parax-monitor.ts"), "--batch", batchId]);
    expect(splits[1]!.slice(-4, -1)).toEqual(["--viewer", owner.stdoutPath, owner.stderrPath]);
    expect(calls("set-option").every(args => args.includes("-p"))).toBeTrue();
    expect(await listLiveViewerJobs(process.env)).toEqual(new Set([jobs[0]!.id, "other"]));
    expect(await listLiveViewerJobs(process.env, batchId)).toEqual(new Set([jobs[0]!.id]));
    expect((await buildMonitorSnapshot("app", {batchId})).jobs.map(row => row.hasPane)).toEqual([true, false]);
    for (const action of ["blocked", "failed", "gate_pending", "merge_pending", "observe_live", "queued"]) {
        await closeBatchPanesIfSettled(batchId, action);
    }
    expect(calls("kill-pane")).toEqual([]);
    await closeBatchPanesIfSettled(batchId, "completed");
    expect(calls("kill-pane")).toHaveLength(3);
    expect(JSON.parse(readFileSync(panes, "utf8"))).toEqual(other);
    await openMonitorIfEnabled("other");
    await closeBatchPanesIfSettled("other", "cancelled");
    expect(calls("kill-pane").slice(3)).toEqual([["kill-pane", "-t", "%52"], ["kill-pane", "-t", "%102"]]);
    expect(Object.keys(JSON.parse(readFileSync(panes, "utf8")))).toEqual(["%51"]);
});

test("only the automatic parent monitor follows its linked parallel batch and live viewers", async () => {
    enable();
    const {parent, worker} = withParaxDb(state, db => {
        const project_id = ensureProject(db, {slug: "app"}).id;
        const task = {skill_name: "implement", agent_code: "claude", execution_mode: "current", assignment: "Task"} as const;
        const worker = createJobBatch(db, {project_id, workflow_mode: "guided", jobs: [task]})[0]!;
        createJobBatch(db, {project_id, workflow_mode: "guided", jobs: [task]});
        const parent = createJobBatch(db, {project_id, workflow_mode: "auto", jobs: [{...task,
            status: "gate_pending", result_summary_json: JSON.stringify({parallelBatch: worker.batch_id})}]})[0]!;
        return {parent, worker};
    });
    await openMonitorIfEnabled(parent.batch_id);
    await openLogViewer(worker, owner);
    const request = {batchId: parent.batch_id};
    expect((await buildMonitorSnapshot("app", request)).jobs.map(row => row.jobId)).toEqual([parent.id]);
    const auto = {...process.env, PARAX_MONITOR_AUTO: "1"};
    const expected = [[parent.id, false], [worker.id, true]];
    expect((await buildMonitorSnapshot("app", request, auto)).jobs.map(row => [row.jobId, row.hasPane])).toEqual(expected);
    expect(calls("split-window")[0]).toContain("PARAX_MONITOR_AUTO=1");
});

test("a failed pane tag removes only the new split", async () => {
    enable();
    const user = {"%51": {"@parax_role": "user"}};
    writeFileSync(panes, JSON.stringify(user));
    process.env.FAIL = "set-option";
    await openMonitorIfEnabled("batch");
    expect(calls("split-window")).toHaveLength(1);
    expect(JSON.parse(readFileSync(panes, "utf8"))).toEqual(user);
});

test("a snapshot outside tmux does not query the host session", async () => {
    await buildMonitorSnapshot("app", {}, {PARAX_STATE_ROOT: state});
    expect(calls()).toEqual([]);
});

test("a failed lookup or missing executable skips the split", async () => {
    enable();
    process.env.FAIL = "list-panes";
    await openMonitorIfEnabled("batch");
    expect(calls().map(args => args[0])).toEqual(["list-panes"]);
    delete process.env.FAIL;
    const path = process.env.PATH;
    process.env.PATH = state;
    try {
        await openLogViewer(job, owner);
    } finally {
        process.env.PATH = path;
    }
    expect(calls().map(args => args[0])).toEqual(["list-panes"]);
    expect(JSON.parse(readFileSync(panes, "utf8"))).toEqual({});
});

/**
 * 在空开发仓启动只发布测试方案的受管工具
 * @param args 编排选项
 */
function start(...args: string[]) {
    enable();
    const cwd = join(box, "repo");
    execFileSync("git", ["init", "-q", "-b", "feature", cwd]);
    writeFileSync(join(box, "claude"), `#!${process.execPath}
import {existsSync, writeFileSync} from 'node:fs';
import {seedPlan} from '${root}/test/helpers/artifact-handoff.ts';
const input = JSON.parse((await Bun.stdin.text()).split('\\n')[0]);
console.log('first output');
console.error('\\x1b[31mfirst error\\x1b[0m');
while (process.env.HOLD && !existsSync(process.env.HOME+'/go')) {
    await Bun.sleep(20);
}
if (input.skill === 'plan') {
    const planPath = seedPlan(process.env.PARAX_STATE_ROOT+'/projects/app','app--feature-plan-20261010-123000.md','# Plan: Search\\n','feature');
    writeFileSync(input.receiptPath,JSON.stringify({planPath, change: {ui: false}}));
    if (process.env.INTERRUPT) {
        process.exit(7);
    }
}
console.log(JSON.stringify({type:'result',subtype:'success',result:'Done',session_id:'main'}));`, {mode: 0o755});
    return Bun.spawn([...cli, "orchestrate", ...args], {cwd, env: {...process.env}, stdout: "pipe", stderr: "pipe"});
}

test("a claimed current step survives viewer exit and cleans up after automatic opening is disabled", async () => {
    process.env.HOLD = "1";
    const child = start();
    try {
        while (calls("set-option").length < 5 && child.exitCode === null) {
            await Bun.sleep(20);
        }
        const args = calls("split-window")[1]!;
        const viewer = Bun.spawn(args.slice(args.indexOf(process.execPath)), {stdout: "pipe"});
        const reader = viewer.stdout.getReader();
        let text = "";
        try {
            while (!text.includes("first error")) {
                const {value, done} = await reader.read();
                expect(done).toBeFalse();
                text += new TextDecoder().decode(value);
            }
            expect(text).toContain("[stdout] first output");
            expect(text).toContain("[stderr] first error");
            expect(text).not.toContain("\x1b");
        } finally {
            viewer.kill("SIGINT");
            expect(await viewer.exited).toBe(0);
        }
        expect(child.exitCode).toBeNull();
        expect(calls("split-window")).toHaveLength(2);
        withParaxDb(state, db => db.run("UPDATE parax_user_configs SET monitor_enabled = 0"));
    } finally {
        writeFileSync(join(box, "go"), "");
    }
    expect(await child.exited).toBe(0);
    const result = await new Response(child.stdout).json();
    expect(result.jobs[0].status).toBe("completed");
    expect(result.runs[0]).toMatchObject({run_kind: "step", exit_code: 0, status: "ok"});
    expect(calls("kill-pane")).toHaveLength(2);
});

test("viewer waits for missing files and follows each stream from its own byte offset", async () => {
    const out = join(box, "out");
    const err = join(box, "err");
    const child = Bun.spawn([process.execPath, "bin/parax-monitor.ts", "--viewer", out, err, "Log"], {stdout: "pipe"});
    const reader = child.stdout.getReader();
    let text = "";
    try {
        for (const [path, data] of [[out, "café"], [err, "late"], [out, "next"]] as const) {
            await Bun.sleep(220);
            appendFileSync(path, data + "\n");
            while (!text.includes(data)) {
                const {value, done} = await reader.read();
                expect(done).toBeFalse();
                text += new TextDecoder().decode(value);
            }
        }
        expect(text).toBe("Log\n[stdout] café\n[stderr] late\n[stdout] next\n");
    } finally {
        child.kill("SIGHUP");
        expect(await child.exited).toBe(0);
    }
});

test("a failed viewer split leaves the managed result and exit code intact", async () => {
    process.env.FAIL = "viewer";
    const child = start();
    const result = await new Response(child.stdout).text();
    expect(await child.exited, result || await new Response(child.stderr).text()).toBe(0);
    expect(JSON.parse(result).jobs[0].status).toBe("completed");
    expect(calls("split-window")[1]).toContain("--viewer");
    expect(calls("kill-pane")).toHaveLength(1);
});

test("a completed nested step leaves the parent monitor open at the next blocked stage", async () => {
    const child = start("--mode", "autopilot", "--assignment", "Search");
    expect(await child.exited).toBe(1);
    const result = await new Response(child.stdout).json();
    expect(result.action).toBe("blocked");
    expect(result.jobs.map((row: {status: string}) => row.status)).toEqual(["blocked", "completed", "blocked"]);
    expect(calls("split-window").filter(args => args.includes("--batch"))).toHaveLength(1);
    expect(calls("kill-pane")).toEqual([]);
});

test("resume closes retained panes when backfill completes the last job", async () => {
    process.env.INTERRUPT = "1";
    const child = start();
    expect(await child.exited).toBe(1);
    const {jobs} = await new Response(child.stdout).json();
    expect(jobs[0].status).toBe("blocked");
    expect(calls("kill-pane")).toHaveLength(0);
    const resumed = Bun.spawnSync([...cli, "resume", jobs[0].id], {cwd: join(box, "repo"), env: {...process.env}});
    expect(resumed.exitCode, resumed.stderr.toString()).toBe(0);
    expect(JSON.parse(resumed.stdout.toString())).toMatchObject({action: "backfill_only", jobs: [{status: "completed"}]});
    expect(calls("split-window")).toHaveLength(2);
    expect(calls("kill-pane")).toHaveLength(2);
});
