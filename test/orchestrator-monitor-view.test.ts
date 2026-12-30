/**
 * @fileoverview 用临时单库、恢复记录和内存终端验证监视器的只读采样与浏览行为
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import * as childProcess from "node:child_process";
import {once} from "node:events";
import {appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PassThrough} from "node:stream";
import {setMaxConcurrency} from "../lib/config/settings";
import {writeClaudeRecoverySession} from "../lib/recovery/claude-recovery";
import {ensureProject, paraxDbPath, projectStateDir, withParaxDb, withTransaction, withParaxDbReadOnly} from "../lib/db";
import {createJobBatch} from "../lib/orchestrator/runtime-store";
import type {JobStatus, RunKind, RunStatus} from "../lib/orchestrator/runtime-types";
import {buildMonitorSnapshot, renderMonitorFrame, runMonitor, type MonitorViewState} from "../lib/orchestrator/monitor-view";

const view: MonitorViewState = {mode: "dock", cols: 200, rows: 42, scroll: 0, selectedJobId: null};
let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "monitor-"));
    process.env.PARAX_STATE_ROOT = root;
    process.env.PARAX_PROJECT_SLUG = "local";
    delete process.env.TMUX;
    delete process.env.TMUX_PANE;
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

/**
 * 按批内序号准备各个阶段的任务
 * @param db 临时库
 * @param batchId 批次编号
 * @param statuses 各任务的当前状态
 * @param slug 项目代号
 */
function batch(db: Database, batchId: string, statuses: JobStatus[], slug = "local") {
    const jobs = createJobBatch(db, {
        project_id: ensureProject(db, {slug}).id, workflow_mode: "guided",
        jobs: statuses.map((_, i) => ({
            skill_name: "implement", agent_code: "claude", execution_mode: "worker_worktree",
            assignment: `Task ${batchId}/${i + 1}`, worktree_branch: `feat/${i + 1}`,
        })),
    });
    jobs.forEach((job, i) => db.run("UPDATE parax_jobs SET batch_id = ?, status = ? WHERE id = ?", [batchId, statuses[i]!, job.id]));
    return jobs.map(job => job.id);
}

/**
 * 记录一个耗时可核对的调用
 * @param db 临时库
 * @param jobId 所属任务
 * @param no 调用序号
 * @param status 调用状态
 * @param kind 调用类型
 */
function addRun(db: Database, jobId: string, no: number, status: RunStatus, kind: RunKind = "review") {
    const id = `${jobId}-${no}`;
    const end = status === "starting" || status === "running" ? null : "2026-01-01T00:01:05.000Z";
    db.run(`INSERT INTO parax_job_runs (id, created_by, created_at, updated_by, updated_at, job_id, run_no,
        run_kind, agent_code, status, finished_at) VALUES (?1, 'user', ?2, 'user', ?2, ?3, ?4, ?5, 'codex', ?6, ?7)`,
    [id, "2026-01-01T00:00:00.000Z", jobId, no, kind, status, end]);
    return id;
}

test("missing and empty v1 databases stay empty and untouched", async () => {
    const empty = await buildMonitorSnapshot("local");
    expect(empty).toMatchObject({activeSlots: 0, maxConcurrency: 4, jobs: [], recovery: []});
    expect(renderMonitorFrame(empty, view)).toContain("No jobs found.");
    expect(renderMonitorFrame(empty, {...view, mode: "zoom"})).not.toContain("recovery");
    expect(readdirSync(root)).toEqual([]);
    withParaxDb(root, () => {});
    expect(await buildMonitorSnapshot("local")).toEqual(empty);
    withParaxDbReadOnly(root, check => {
        expect(check.query("PRAGMA user_version").get()).toEqual({user_version: 1});
        expect(check.query("SELECT id FROM parax_jobs").all()).toEqual([]);
    }, "snapshot");
    expect(readdirSync(root)).toEqual(["parax.db"]);
});

test("project and batch filters keep machine-wide slots and priority order", async () => {
    withParaxDb(root, db => {
        withTransaction(db, setMaxConcurrency(7));
        const b = batch(db, "b", ["queued", "failed", "gate_pending", "reviewing", "completed", "blocked"]);
        const a = batch(db, "a", ["cancelled", "running", "merge_pending", "blocked", "queued"]);
        const other = batch(db, "foreign", ["running"], "other");
        addRun(db, other[0]!, 1, "starting", "step");
        addRun(db, a[1]!, 1, "running", "step");
        addRun(db, b[4]!, 1, "ok");
    });
    const snap = await buildMonitorSnapshot("local");
    expect(snap).toMatchObject({activeSlots: 2, maxConcurrency: 7});
    expect(snap.jobs.map(j => `${j.detail}:${j.status}`)).toEqual([
        "Task a/4:blocked", "Task b/2:failed", "Task b/6:blocked", "Task a/3:merge_pending", "Task b/3:gate_pending", "Task a/2:running",
        "Task b/4:reviewing", "Task a/5:queued", "Task b/1:queued", "Task a/1:cancelled", "Task b/5:completed",
    ]);
    const dock = Bun.stripANSI(renderMonitorFrame(snap, view));
    expect(dock).toContain("[1-6/11]");
    expect(dock.match(/^[ ▌]#[0-9]+ /gm)).toHaveLength(6);
    expect(dock).not.toContain("Task b/4");
    expect(snap.jobs[5]).toMatchObject({reviewStatus: null, reviewHost: null, reviewElapsed: null});
    expect(dock).toContain("review: -");
    const filtered = await buildMonitorSnapshot("local", {batchId: "b"});
    expect(filtered.jobs.map(j => j.jobNo)).toEqual([2, 6, 3, 4, 1, 5]);
    expect(filtered.activeSlots).toBe(2);
    expect(await buildMonitorSnapshot("local", {batchId: "foreign"})).toMatchObject({jobs: [], activeSlots: 2});
});

test("all nine job and twelve review states appear verbatim with live and finished durations", async () => {
    const jobs: JobStatus[] = ["queued", "running", "reviewing", "gate_pending", "merge_pending", "blocked", "completed", "failed", "cancelled",
        "completed", "completed", "completed"];
    const runs: RunStatus[] = ["running", "starting", "ok", "auth_failed", "quota_exceeded", "rate_limited", "network_error",
        "timeout", "no_content", "unavailable", "failed", "interrupted"];
    withParaxDb(root, db => {
        const ids = batch(db, "all", jobs);
        runs.forEach((status, i) => addRun(db, ids[i]!, 1, status));
    });
    const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-01T00:02:04.000Z"));
    try {
        const snap = await buildMonitorSnapshot("local");
        expect(snap.maxConcurrency).toBe(4);
        const lines = Bun.stripANSI(renderMonitorFrame(snap, {...view, mode: "zoom"})).split("\n");
        expect(snap.jobs).toHaveLength(runs.length);
        for (const [i, reviewStatus] of runs.entries()) {
            const jobNo = i + 1;
            const reviewElapsed = jobNo <= 2 ? "02:04" : "01:05";
            expect(snap.jobs.find(job => job.jobNo === jobNo)).toMatchObject({status: jobs[i], reviewStatus, reviewElapsed});
            const row = lines.findIndex(line => line.slice(1).startsWith(`#${jobNo} `));
            expect(lines[row]).toContain(` ${jobs[i]} `);
            expect(lines[row + 1]!.trim()).toBe(`└ run review  codex  silent  ${reviewElapsed}  ${reviewStatus}  0 panes`);
        }
    } finally {
        clock.mockRestore();
    }
});

test.each(["dock", "zoom"] as const)("%s fits wide branch and assignment text into 80 columns", async mode => {
    withParaxDb(root, db => {
        const ids = batch(db, "wide", ["merge_pending", "blocked", "failed", "gate_pending"]);
        db.run("UPDATE parax_jobs SET worktree_branch = ?, assignment = ?", ["特性/监控分支", "检查任务状态".repeat(12)]);
        addRun(db, ids[1]!, 1, "auth_failed");
    });
    const snap = await buildMonitorSnapshot("local");
    const lines = Bun.stripANSI(renderMonitorFrame(snap, {...view, mode, cols: 80, rows: 20})).split("\n");
    for (const line of lines) {
        expect(Bun.stringWidth(line)).toBeLessThanOrEqual(80);
    }
    expect(lines[1]).toContain("STATUS");
    expect(lines.find(line => line.startsWith(" #1 "))).toContain("merge_pending");
    expect(lines.join("\n")).toContain("特性/监控分支 · 检查");
});

test("zoom counts visible jobs after scrolling even when the last review row does not fit", async () => {
    withParaxDb(root, db => {
        const ids = batch(db, "range", Array(12).fill("reviewing"));
        for (const no of [3, 4, 5, 6, 7, 9]) {
            addRun(db, ids[no - 1]!, 1, "ok");
        }
    });
    const snap = await buildMonitorSnapshot("local");
    const frame = Bun.stripANSI(renderMonitorFrame(snap, {
        ...view, mode: "zoom", cols: 80, rows: 20, scroll: 2, selectedJobId: snap.jobs[2]!.jobId,
    }));
    expect(frame.match(/^[ ▌]#\d+ /gm)).toEqual(["▌#3 ", " #4 ", " #5 ", " #6 ", " #7 ", " #8 ", " #9 "]);
    expect(frame.match(/└ run review/g)).toHaveLength(5);
    expect(frame.split("\n")[0]).toContain("[3-9/12]");
});

test.each([
    ["dock", 150, 25], ["zoom", 150, 20], ["zoom", 80, 20],
] as const)("%s at %ix%i shows both log tails despite trailing newlines and long stdout", async (mode, cols, rows) => {
    withParaxDb(root, db => batch(db, "tails", ["running"]));
    const snap = await buildMonitorSnapshot("local");
    snap.jobs[0]!.stderrTail = "ERROR\r\n";
    snap.jobs[0]!.stdoutTail = "earlier\n".repeat(10) + "last output\n";
    const frame = Bun.stripANSI(renderMonitorFrame(snap, {...view, mode, cols, rows}));
    expect(frame).toContain("ERROR");
    expect(frame).toContain("last output");
});

test.each(["failed", "timeout"] as const)("the header counts a single %s review", async status => {
    withParaxDb(root, db => {
        const [id] = batch(db, "review", ["blocked"]);
        addRun(db, id!, 1, status);
    });
    const snap = await buildMonitorSnapshot("local");
    const header = Bun.stripANSI(renderMonitorFrame(snap, {...view, cols: 80, rows: 20})).split("\n")[0];
    expect(header).toContain(`review: 1 ${status}`);
    expect(header).not.toContain("review: 0");
});

test("only the selected job reads both 1024-byte tails from the latest run, independently of review order", async () => {
    const [first, second] = withParaxDb(root, db => {
        const ids = batch(db, "logs", ["running", "running"]);
        for (const id of ids) {
            addRun(db, id, 2, "interrupted");
            addRun(db, id, 1, "failed");
            addRun(db, id, 3, "running", "step");
            db.run("UPDATE parax_jobs SET result_summary_json = ? WHERE id = ?", ['{"stdoutPath":"stale"}', id]);
        }
        return ids;
    });
    const dir = join(projectStateDir(root, "local"), "logs");
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, `${first}-3.stdout.log`), "first");
    writeFileSync(join(dir, `${second}-2.stdout.log`), "old");
    writeFileSync(join(dir, `${second}-3.stdout.log`), `discard${"é".repeat(512)}`);
    writeFileSync(join(dir, `${second}-3.stderr.log`), `discard${"x".repeat(1024)}`);
    const snap = await buildMonitorSnapshot("local", {selectedJobId: second});
    expect(snap.jobs[0]?.stdoutTail).toBe("");
    expect(snap.jobs[1]).toMatchObject({runId: `${second}-3`, reviewHost: "codex", reviewStatus: "interrupted",
        reviewElapsed: "01:05", stdoutTail: "é".repeat(512), stderrTail: "x".repeat(1024)});
    expect((await buildMonitorSnapshot("local")).jobs[0]).toMatchObject({stdoutTail: "first", stderrTail: ""});
});

/**
 * 在临时目录写入宿主的真实会话格式
 * @param failures 失败次数
 */
function sessions(failures: number) {
    writeClaudeRecoverySession({version: 1, sessionId: "c1", skill: "plan", cwd: root, transcriptPath: join(root, "session"),
        permissionMode: "default", status: "failed", failures, lastError: "overloaded", updatedAt: new Date().toISOString(), worker: null});
    const dir = join(root, "codex-recovery", "sessions");
    mkdirSync(dir, {recursive: true});
    for (const status of ["active", "failed"]) {
        writeFileSync(join(dir, `${status}.json`), JSON.stringify({sessionId: `x-${status}`, status, failures, lastError: "retry"}));
    }
}

test("recovery totals include both hosts and only zoom displays their records", async () => {
    sessions(2);
    const snap = await buildMonitorSnapshot("local");
    const dock = Bun.stripANSI(renderMonitorFrame(snap, view));
    expect(dock).toContain("recovery: 3");
    expect(dock).not.toContain("overloaded");
    const zoom = Bun.stripANSI(renderMonitorFrame(snap, {...view, mode: "zoom"}));
    expect(zoom).toContain("claude  c1  [failed]  failures: 2  lastError: overloaded");
    expect(zoom).toContain("codex  x-active  [active]");
    expect(zoom).toContain("codex  x-failed  [failed]  failures: 2  lastError: retry");
});

test.each(["darwin", "win32"])("%s refreshes Claude every five seconds and Codex every sample", async platform => {
    const original = process.platform;
    const clock = spyOn(Date, "now").mockReturnValue(10000);
    try {
        Object.defineProperty(process, "platform", {value: platform});
        sessions(1);
        expect((await buildMonitorSnapshot("local")).recovery.map(r => r.note)).toEqual([
            "failures: 1  lastError: overloaded", "failures: 1  lastError: retry", "failures: 1  lastError: retry",
        ]);
        sessions(2);
        clock.mockReturnValue(14999);
        expect((await buildMonitorSnapshot("local")).recovery.map(r => r.note)).toEqual([
            "failures: 1  lastError: overloaded", "failures: 2  lastError: retry", "failures: 2  lastError: retry",
        ]);
        clock.mockReturnValue(15000);
        expect((await buildMonitorSnapshot("local")).recovery.map(r => r.note)).toEqual([
            "failures: 2  lastError: overloaded", "failures: 2  lastError: retry", "failures: 2  lastError: retry",
        ]);
    } finally {
        clock.mockRestore();
        Object.defineProperty(process, "platform", {value: original});
    }
});

test("viewer joins split ANSI colors per stream without printing an empty prefix", async () => {
    const stdout = join(root, "stdout");
    const stderr = join(root, "stderr");
    writeFileSync(stdout, "\x1b[3");
    writeFileSync(stderr, "ready\n\x1b[");
    const viewer = Bun.spawn([process.execPath, "bin/parax-monitor.ts", "--viewer", stdout, stderr, "job"], {stdout: "pipe"});
    const reader = viewer.stdout.getReader();
    let text = "";
    /**
     * 读到指定日志后再追加下一块内容
     * @param marker 当前块的末尾文本
     */
    async function readUntil(marker: string) {
        while (!text.includes(marker)) {
            const {value, done} = await reader.read();
            expect(done).toBeFalse();
            text += new TextDecoder().decode(value);
        }
    }
    try {
        await readUntil("ready\n");
        appendFileSync(stdout, "1mred\x1b[0m\n");
        await readUntil("red\n");
        appendFileSync(stderr, "32mgreen\x1b[0m\n");
        await readUntil("green\n");
        expect(text).toBe("job\n[stderr] ready\n[stdout] red\n[stderr] green\n");
    } finally {
        viewer.kill("SIGINT");
        await viewer.exited;
    }
});

test("CLI rejects bad arguments before checking both terminal streams", () => {
    for (const args of [["--batch"], ["--batch", ""], ["--batch", "--batch"], ["--batch", "x", "extra"], ["--other"]]) {
        const result = Bun.spawnSync([process.execPath, "bin/parax-monitor.ts", ...args]);
        expect(result.exitCode).toBe(2);
        expect(result.stderr.toString().trim()).toBe("Usage: parax-monitor [--batch <id>]");
    }
    for (const args of [["--viewer"], ["--viewer", "out", "err"], ["--viewer", "out", "err", "label", "extra"]]) {
        expect(Bun.spawnSync([process.execPath, "bin/parax-monitor.ts", ...args]).exitCode).toBe(2);
    }
    const manual = Bun.spawnSync([process.execPath, "bin/parax.ts", "monitor", "--batch", "x"]);
    expect(manual.exitCode).toBe(1);
    expect(manual.stderr.toString()).toContain("parax status --json");
    const preloadDir = mkdtempSync(join(tmpdir(), "monitor-preload-"));
    try {
        const preload = join(preloadDir, "tty.js");
        for (const stream of ["stdin", "stdout"]) {
            writeFileSync(preload, `Object.defineProperty(process.${stream}, "isTTY", {value: true});`);
            const result = Bun.spawnSync([process.execPath, "--preload", preload, "bin/parax-monitor.ts", "--batch", "x"]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr.toString()).toContain("parax status --json");
        }
    } finally {
        rmSync(preloadDir, {recursive: true});
    }
    expect(readdirSync(root)).toEqual([]);
});

/**
 * 通过内存终端接收真实后台线程的首帧和后续按键画面
 * @param batchId 限定批次
 */
function terminal(batchId?: string) {
    const input = Object.assign(new PassThrough(), {
        isRaw: false,
        /**
         * 记录终端输入模式
         * @param value 是否按原始字节读取
         */
        setRawMode(value: boolean) {
            this.isRaw = value;
        },
    });
    const output = Object.assign(new PassThrough(), {columns: 200, rows: 30});
    const frames: string[] = [];
    output.on("data", chunk => frames.push(Bun.stripANSI(chunk.toString())));
    const done = runMonitor(batchId, input, output);
    return {input, output, frames, done};
}

test("the worker follows the selected id across refresh, scroll, mini, zoom, Esc and resize", async () => {
    withParaxDb(root, db => {
        batch(db, "keys", Array(9).fill("queued"));
        batch(db, "hidden", ["blocked"]);
    });
    const {input, output, frames, done} = terminal("keys");
    try {
        await once(output, "data");
        expect(frames.at(-1)).toContain("[1-6/9]");
        const count = frames.length;
        input.write("srql\tb");
        expect(frames).toHaveLength(count);
        input.write("\x1b[B".repeat(7) + "\x1b[A");
        expect(frames.at(-1)).toContain("[3-8/9]");
        expect(frames.at(-1)).toContain("▌#7");
        input.write("m");
        expect(frames.at(-1)).toContain("▸ ⤢");
        expect(frames.at(-1)).not.toContain("\n");
        input.write("mB");
        expect(frames.at(-1)).toContain("⤡");
        expect(frames.at(-1)).toContain("▌#7");
        const beforeResize = frames.length;
        output.columns = 80;
        output.rows = 20;
        output.emit("resize");
        expect(frames).toHaveLength(beforeResize + 1);
        const resized = frames.at(-1)!.split("\n");
        expect(resized).toHaveLength(20);
        expect(resized[2]).toBe("─".repeat(80));
        input.write("\x1b");
        await once(output, "data");
        expect(frames.at(-1)).toContain("[3-8/9]");
        expect(frames.at(-1)).toContain("▌#7");
        input.write("BB");
        expect(frames.at(-1)).toContain("[3-8/9]");
        withParaxDb(root, db => db.run("UPDATE parax_jobs SET status = 'blocked' WHERE job_no = 7"));
        await once(output, "data");
        expect(frames.at(-1)).toContain("[1-6/9]");
        expect(frames.at(-1)).toContain("▌#7");
    } finally {
        input.write("\x03");
        await done;
    }
    expect(input.isRaw).toBe(false);
    expect(output.listenerCount("resize")).toBe(0);
});

test("tmux zoom requires an active unzoomed pane and only undoes its own resize", async () => {
    const platform = process.platform;
    const exec = spyOn(childProcess, "execFileSync");
    const {input, done} = terminal();
    process.env.TMUX = join(root, "fake");
    process.env.TMUX_PANE = "%42";
    const probe = ["display-message", "-p", "-t", "%42", "#{window_zoomed_flag} #{pane_active}"];
    const zoom = ["resize-pane", "-Z", "-t", "%42"];
    try {
        Object.defineProperty(process, "platform", {value: "win32"});
        input.write("BB");
        expect(exec).not.toHaveBeenCalled();
        Object.defineProperty(process, "platform", {value: "linux"});
        exec.mockReturnValueOnce("1 1").mockReturnValueOnce("0 0");
        input.write("BBBB");
        expect(exec.mock.calls.map(call => call[1])).toEqual([probe, probe]);
        exec.mockReturnValueOnce("0 1\n").mockReturnValueOnce("").mockReturnValueOnce("1 1").mockReturnValueOnce("");
        input.write("B\x03");
        await done;
        expect(exec.mock.calls.map(call => call[1])).toEqual([probe, probe, probe, zoom, probe, zoom]);
    } finally {
        Object.defineProperty(process, "platform", {value: platform});
        exec.mockRestore();
    }
});

test("a locked database leaves Ctrl+C responsive and never queues overlapping samples", async () => {
    withParaxDb(root, db => batch(db, "busy", ["running"]));
    const db = new Database(paraxDbPath(root));
    db.run("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; PRAGMA user_version = 1");
    const send = spyOn(Worker.prototype, "postMessage");
    const {input, done} = terminal("busy");
    try {
        await Bun.sleep(1100);
        expect(send).toHaveBeenCalledTimes(1);
        expect(input.isRaw).toBe(true);
        input.write("\x03");
        await done;
        expect(input.isRaw).toBe(false);
    } finally {
        send.mockRestore();
        db.close();
    }
});

test("an in-flight sample for another job preserves both tails until the selected run is read again", async () => {
    const [first, second] = withParaxDb(root, db => {
        const jobs = batch(db, "logs", ["running", "running"]);
        jobs.forEach(id => addRun(db, id, 1, "running", "step"));
        return jobs;
    });
    const dir = join(projectStateDir(root, "local"), "logs");
    mkdirSync(dir, {recursive: true});
    const stdout = join(dir, `${first}-1.stdout.log`);
    const stderr = join(dir, `${first}-1.stderr.log`);
    writeFileSync(stdout, "first-out");
    writeFileSync(stderr, "first-err");
    const send = spyOn(Worker.prototype, "postMessage");
    const {input, output, frames, done} = terminal("logs");
    try {
        await once(output, "data");
        expect(frames.at(-1)).toContain("first-out");
        const db = new Database(paraxDbPath(root));
        try {
            db.run("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; PRAGMA user_version = 1");
            input.write("\x1b[B");
            await Bun.sleep(1100);
            expect(send).toHaveBeenLastCalledWith({batchId: "logs", selectedJobId: second});
            input.write("\x1b[A");
            expect(frames.at(-1)).toContain("first-err");
        } finally {
            db.close();
        }
        await once(output, "data");
        expect(frames.at(-1)).toContain("▌#1");
        expect(frames.at(-1)).toContain("first-out");
        expect(frames.at(-1)).toContain("first-err");
        writeFileSync(stdout, "");
        writeFileSync(stderr, "");
        await once(output, "data");
        expect(frames.at(-1)).toContain("(no run log yet)");
    } finally {
        input.write("\x03");
        await done;
        send.mockRestore();
    }
});
