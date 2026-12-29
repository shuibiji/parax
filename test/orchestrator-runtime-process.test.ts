/**
 * @fileoverview 用本地假命令验证受管调用、看门狗、进程树回收和管道排空
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import * as fs from "node:fs";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {processCommand} from "../lib/platform/process";
import {withSqliteBusyRetry} from "../lib/db";
import {checkWatchdog, drainStreamWithTimeout, isProcessAlive, readLogTail, readonlyCommand, runSupervised} from "../lib/orchestrator/runtime-process";

let root: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "run-"));
});
afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

/**
 * 用本地脚本替换工作命令，保留原生参数和标准流
 * @param source 脚本正文
 * @param options 本例的调用参数
 */
function run(source: string, options: Partial<Parameters<typeof runSupervised>[0]> = {}) {
    const file = join(root, "cli.ts");
    writeFileSync(file, `const emit = (data) => console.log(JSON.stringify(data));\n${source}`);
    return runSupervised({jobId: "job-7", runId: crypto.randomUUID(), agent: "codex", stateRoot: root, slug: "project", repoRoot: root,
        command: [process.execPath, file], prompt: "Read to EOF", timeoutMs: 3000, graceMs: 100, ...options});
}

const success = `emit({type: 'item.completed', item: {type: 'agent_message', text: 'done'}});
    emit({type: 'turn.completed'});`;

test("streams private logs, closes stdin and records only disclosed settings", async () => {
    const result = await run(`
        console.error(JSON.stringify([await Bun.stdin.text(), process.argv.slice(2), process.env.PARAX_SUPERVISED_JOB_ID, process.env.PARAX_SESSION_KIND]));
        emit({type:'thread.started', thread_id:'native-7', model:'actual', model_reasoning_effort:'high'});
        ${success}`, {modelOverride: null});
    expect(result).toMatchObject({status: "ok", exitCode: 0, cliSessionId: "native-7", reportedModel: "actual",
        reportedEffort: "high", escapedDescendants: []});
    for (const path of [result.stdoutPath, result.stderrPath]) {
        expect(dirname(path)).toBe(join(root, "projects/project/logs"));
        if (process.platform !== "win32") {
            expect(statSync(path).mode & 0o777).toBe(0o600);
        }
    }
    expect(readFileSync(result.stdoutPath, "utf8")).toContain('"type":"turn.completed"');
    expect(JSON.parse(readFileSync(result.stderrPath, "utf8"))).toEqual(["Read to EOF",
        ["exec", "-", "--json", "-c", 'web_search="cached"'], "job-7", "spawned"]);
    expect(existsSync(join(root, "parax.db"))).toBe(false);
});

test("a failed stderr open closes the already open stdout log", async () => {
    const id = crypto.randomUUID();
    const dir = join(root, "projects/project/logs");
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, `${id}.stderr.log`), "");
    const open = spyOn(fs, "openSync");
    const close = spyOn(fs, "closeSync");
    try {
        await expect(run(success, {runId: id})).rejects.toThrow("EEXIST");
        const stdout = join(dir, `${id}.stdout.log`);
        expect(existsSync(stdout)).toBeTrue();
        const index = open.mock.calls.findIndex(([path]) => path === stdout);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(close).toHaveBeenCalledWith(open.mock.results[index]!.value);
    } finally {
        open.mockRestore();
        close.mockRestore();
    }
});

test("resumes Codex by exact ID without attributing requested settings to the CLI", async () => {
    const options = {resumeSessionId: "thread-1", modelOverride: "requested", effortOverride: "high"};
    const result = await run(`console.error(JSON.stringify(process.argv.slice(2)));
        emit({type:'thread.started', thread_id:'thread-1'}); ${success}`, options);
    expect(result).toMatchObject({status: "ok", cliSessionId: "thread-1", reportedModel: null, reportedEffort: null});
    expect(JSON.parse(readFileSync(result.stderrPath, "utf8"))).toEqual(["exec", "resume", "thread-1", "-", "--json",
        "-c", 'web_search="cached"', "--model", "requested", "-c", 'model_reasoning_effort="high"']);
    expect((await run(`emit({type:'thread.started', thread_id:'other'}); ${success}`, options)).status).toBe("failed");
});

test("Claude reviews keep the read-only arguments and strip only parent session markers", async () => {
    process.env.CLAUDECODE = "1";
    process.env.CLAUDE_CODE_ENTRYPOINT = "cli";
    const [agent, ...args] = readonlyCommand("claude");
    expect(agent).toBe("claude");
    const result = await run(`console.error(JSON.stringify({args: process.argv.slice(2), code: process.env.CLAUDECODE,
        entry: process.env.CLAUDE_CODE_ENTRYPOINT, job: process.env.PARAX_SUPERVISED_JOB_ID}));
        emit({type:"result", subtype:"success", result:"ok"});`,
    {agent: "claude", command: [process.execPath, join(root, "cli.ts"), ...args]});
    expect(result.status).toBe("ok");
    expect(JSON.parse(readFileSync(result.stderrPath, "utf8"))).toEqual({job: "job-7", args: [
        "--permission-mode", "dontAsk", "--tools", "Read,Glob,Grep", "--allowedTools", "Read,Glob,Grep",
        "--strict-mcp-config", "--disable-slash-commands", "-p", "--output-format", "stream-json", "--verbose",
    ]});
    expect(process.env.CLAUDECODE).toBe("1");
    expect(process.env.CLAUDE_CODE_ENTRYPOINT).toBe("cli");
});

test("reads Claude stream events and the AGY JSON receipt with native prompt and resume flags", async () => {
    const show = `console.error(JSON.stringify([await Bun.stdin.text(), process.argv.slice(2)]));`;
    const claude = await run(`${show}
        emit({type:'system', subtype:'init', session_id:'c', model:'seen'});
        emit({type:'result', subtype:'success', result:'ok', session_id:'c'});`,
    {agent: "claude", resumeSessionId: "c", effortOverride: "high"});
    expect(claude).toMatchObject({status: "ok", reportedModel: "seen", reportedEffort: null, cliSessionId: "c"});
    expect(JSON.parse(readFileSync(claude.stderrPath, "utf8"))).toEqual(["Read to EOF",
        ["-p", "--output-format", "stream-json", "--verbose", "--effort", "high", "--resume", "c"]]);
    const agy = await run(`${show}
        console.log(JSON.stringify({status:'SUCCESS', response:'ok', conversation_id:'a', effort:'low'}, null, 2));`,
    {agent: "agy", resumeSessionId: "a", effortOverride: null});
    expect(agy).toMatchObject({status: "ok", reportedModel: null, reportedEffort: "low", cliSessionId: "a"});
    expect(JSON.parse(readFileSync(agy.stderrPath, "utf8"))).toEqual(["", ["--output-format", "json", "--resume", "a", "-p=Read to EOF"]]);
});

test("idle expiry considers both clocks and never moves the hard deadline", () => {
    const state = {lastOutputAt: 1, lastValidEventAt: 16, hardDeadlineAt: 30, hasActiveChildCommand: false};
    expect(checkWatchdog(state, 20, 10)).toBeNull();
    expect(checkWatchdog(state, 26, 10)).toBe("timeout");
    state.lastOutputAt = 27;
    expect(checkWatchdog(state, 29, 10)).toBeNull();
    state.hasActiveChildCommand = true;
    expect(checkWatchdog(state, 30, 10)).toBe("timeout");
});

test("quiet concurrent child commands survive idle expiry until both complete", async () => {
    const result = await run(`
        const command = (type,id) => emit({type, item:{type:'command_execution',id}});
        command('item.started', 'build');
        command('item.started', 'test');
        command('item.completed', 'build');
        await Bun.sleep(400);
        command('item.completed', 'test');
        ${success}`, {idleMs: 180, drainTimeoutMs: 50});
    expect(result.status).toBe("ok");
});

test("a silent stalled CLI and a noisy CLI both time out", async () => {
    const start = Date.now();
    const idle = await run("setInterval(() => {}, 1000);", {idleMs: 200});
    expect(idle.status).toBe("timeout");
    expect(Date.now() - start).toBeLessThan(1500);
    const noisy = await run(`setInterval(() => console.error('busy'), 10);`, {timeoutMs: 300, idleMs: 200});
    expect(noisy.status).toBe("timeout");
    expect(readFileSync(noisy.stderrPath, "utf8")).toContain("busy");
    expect(isProcessAlive(noisy.pid!, noisy.processGroupId)).toBe(false);
});

test("normal EOF clears the drain timer before the process exits", () => {
    const child = Bun.spawnSync([process.execPath, "-e", `
        import {drainStreamWithTimeout} from "./lib/orchestrator/runtime-process";
        const stream = new ReadableStream({start(controller) {
            setTimeout(() => controller.close(), 10);
        }});
        await drainStreamWithTimeout(stream, () => {}, 5000);
        console.log("drained");
    `], {cwd: dirname(import.meta.dir), timeout: 2000});
    expect(child.stdout.toString().trim()).toBe("drained");
    expect(child.exitCode).toBe(0);
});

test("cancels a reader that never reaches EOF after exit", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({cancel() {
        cancelled = true;
    }});
    await drainStreamWithTimeout(stream, () => {}, 20);
    expect(cancelled).toBe(true);
});

if (process.platform === "linux") {
    test("strict command lookup rejects a live process with an empty command line", async () => {
        const child = Bun.spawn(["bash", "-c", 'exec -a "" cat'], {stdin: "pipe", stdout: "pipe"});
        try {
            child.stdin.write("ready\n");
            await child.stdin.flush();
            expect((await child.stdout.getReader().read()).done).toBe(false);
            expect(processCommand(child.pid)).toBe("");
            expect(() => processCommand(child.pid, true)).toThrow(`Could not read command line for process ${child.pid}`);
        } finally {
            child.stdin.end();
            await child.exited;
        }
        expect(processCommand(child.pid, true)).toBe("");
    });
}

test("a grandchild holding stdout cannot block exit or leave a live process group", async () => {
    const start = Date.now();
    const result = await run(`
        const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(6000)'], {stdout:'inherit', stderr:'inherit'});
        console.error(child.pid);
        child.unref();
        ${success}
        process.exit(0);`, {drainTimeoutMs: 200});
    expect(result.status).toBe("ok");
    expect(Date.now() - start).toBeLessThan(2000);
    const pid = Number(readFileSync(result.stderrPath, "utf8"));
    expect(pid).toBeGreaterThan(0);
    expect(isProcessAlive(pid)).toBe(false);
    expect(isProcessAlive(result.pid!, result.processGroupId)).toBe(false);
});

test("stop escalates TERM to KILL for the surviving group after its leader exits", async () => {
    const controller = new AbortController();
    const child = `process.on('SIGTERM', () => console.error('term')); console.log(process.pid); setInterval(() => {}, 1000);`;
    const result = await run(`Bun.spawn([process.execPath,'-e',${JSON.stringify(child)}], {stdout:'inherit',stderr:'inherit'});
        setInterval(() => {}, 1000);`, {signal: controller.signal, onStart({stdoutPath}) {
        const timer = setInterval(() => {
            if (statSync(stdoutPath).size > 0) {
                clearInterval(timer);
                controller.abort();
            }
        }, 10);
    }});
    expect(result.status).toBe("interrupted");
    if (process.platform !== "win32") {
        expect(readFileSync(result.stderrPath, "utf8")).toContain("term");
    }
    const pid = Number(readFileSync(result.stdoutPath, "utf8"));
    expect(pid).toBeGreaterThan(0);
    expect(isProcessAlive(pid)).toBe(false);
    expect(result.escapedDescendants).toEqual([]);
});

test("an approval gate releases the CLI and reports a detached survivor", async () => {
    const gate = new AbortController();
    const result = await run(`const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(4000)'],
            {detached:true, stdout:'ignore', stderr:'ignore'});
        console.error(child.pid); setInterval(() => {}, 1000);`,
    {gateSignal: gate.signal, onStart() {
        setTimeout(() => gate.abort(), 250);
    }});
    const pid = Number(readFileSync(result.stderrPath, "utf8"));
    try {
        expect(pid).toBeGreaterThan(0);
        const escaped = process.platform !== "win32";
        expect(result).toMatchObject({status: "interrupted", jobStatus: "gate_pending", escapedDescendants: escaped ? [pid] : []});
        expect(isProcessAlive(result.pid!)).toBe(false);
        expect(isProcessAlive(pid)).toBe(escaped);
    } finally {
        if (isProcessAlive(pid)) {
            process.kill(pid, "SIGKILL");
        }
    }
});

test("maps native failures, empty content, missing executables and incomplete turns", async () => {
    for (const [error, status] of [["401 Unauthorized", "auth_failed"], ["insufficient_quota", "quota_exceeded"],
        ["HTTP 429", "rate_limited"], ["ECONNRESET", "network_error"], ["bad request", "failed"]]) {
        const result = await run(`console.error(${JSON.stringify(error)}); process.exit(7);`);
        expect(result).toMatchObject({status, exitCode: 7});
    }
    expect((await run(`emit({type:'turn.failed',error:{message:'rate limit exceeded'}})`)).status).toBe("rate_limited");
    expect((await run(`emit({type:'turn.failed'})`)).status).toBe("failed");
    expect((await run("")).status).toBe("no_content");
    expect((await run(`emit({type:'turn.completed'})`)).status).toBe("no_content");
    expect((await run(`emit({type:'item.completed',item:{type:'agent_message',text:'partial'}})`)).status).toBe("failed");
    expect(await run("", {command: [join(root, "absent")]})).toMatchObject({status: "unavailable", exitCode: null});
});

test("returns the log path after a busy write and reads only the last 1024 bytes", async () => {
    const file = join(root, "runs.db");
    using owner = new Database(file);
    using writer = new Database(file);
    owner.run("CREATE TABLE runs(log TEXT)");
    writer.run("PRAGMA busy_timeout = 0");
    owner.run("BEGIN IMMEDIATE");
    setTimeout(() => owner.run("COMMIT"), 10);
    const insert = writer.query<{log: string}, [string]>("INSERT INTO runs VALUES (?) RETURNING log");
    const path = join(root, "run.log");
    expect(await withSqliteBusyRetry(() => insert.get(path))).toEqual({log: path});
    expect(await readLogTail()).toBe("");
    expect(await readLogTail(path)).toBe("");
    const tail = "x".repeat(1020) + "done";
    writeFileSync(path, "prefix" + tail);
    expect(await readLogTail(path)).toBe(tail);
});

test("real SQLITE_BUSY retries yield until both logs have advanced", async () => {
    const file = join(root, "locked.db");
    using first = new Database(file);
    using second = new Database(file);
    first.run("CREATE TABLE starts(pid INTEGER)");
    first.run("BEGIN IMMEDIATE");
    second.run("PRAGMA busy_timeout = 0");
    let attempts = 0;
    const result = await run(`console.error('ready'); ${success}`, {onStart({pid, stdoutPath, stderrPath}) {
        attempts++;
        if (statSync(stdoutPath).size && statSync(stderrPath).size) {
            first.run("COMMIT");
        }
        second.run("INSERT INTO starts VALUES (?)", [pid]);
    }});
    expect(result.status).toBe("ok");
    expect(attempts).toBeGreaterThan(1);
    expect(second.query("SELECT pid FROM starts").get()).toEqual({pid: result.pid});
});

test("retains ownership when a CLI leaves a detached child and exits immediately", async () => {
    const result = await run(`const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(4000)'],
            {detached:true, stdout:'ignore', stderr:'ignore'});
        console.error(child.pid); child.unref(); process.exit(1);`);
    const pid = Number(readFileSync(result.stderrPath, "utf8"));
    try {
        expect(pid).toBeGreaterThan(0);
        expect(result.status).toBe("failed");
        expect(result.escapedDescendants).toEqual(process.platform === "win32" ? [] : [pid]);
    } finally {
        if (isProcessAlive(pid)) {
            process.kill(pid, "SIGKILL");
        }
    }
});

test("AGY may wait silently for a real child command before its JSON receipt", async () => {
    const result = await run(`await Bun.spawn([process.execPath,'-e','await Bun.sleep(450)']).exited;
        emit({status:'SUCCESS', response:'done'});`, {agent: "agy", idleMs: 200});
    expect(result.status).toBe("ok");
});

test("Codex only clears earlier errors on a successful recovery", async () => {
    const auth = `emit({type:'error',message:'401 Unauthorized'});`;
    expect((await run(`${auth} emit({type:'turn.failed',error:{message:'request failed'}});`)).status).toBe("auth_failed");
    expect((await run(`${auth} ${success} process.exit(1);`)).status).toBe("auth_failed");
    expect((await run(`${auth} ${success}`)).status).toBe("ok");
});

test("an incomplete response retains stderr diagnostics and rejects invalid JSON receipts", async () => {
    expect((await run(`console.error('401 Unauthorized');`)).status).toBe("auth_failed");
    expect((await run(`emit({response:'partial'});`, {agent: "agy"})).status).toBe("failed");
});

test("later stderr noise cannot erase a rate limit", async () => {
    const result = await run(`console.error('HTTP 429'); console.error('x'.repeat(8192)); process.exit(1);`);
    expect(result.status).toBe("rate_limited");
});

test("split stderr gives the same quota status as a single write", async () => {
    const single = await run(`console.error('HTTP 429 insufficient_quota'); process.exit(1);`);
    const split = await run(`process.stderr.write('HTTP 429'); await Bun.sleep(80);
        console.error(' insufficient_quota'); process.exit(1);`);
    expect(single.status).toBe("quota_exceeded");
    expect(split.status).toBe(single.status);
});

test("a terminal authentication error takes priority over earlier rate limiting", async () => {
    const result = await run(`emit({type:'error',message:'HTTP 429'});
        emit({type:'turn.failed',error:{message:'401 Unauthorized'}});`);
    expect(result.status).toBe("auth_failed");
});

test("native error strings reach the authentication classifier without JSON quoting", async () => {
    expect((await run(`emit({type:'turn.failed', error:{message:'401'}})`)).status).toBe("auth_failed");
    expect((await run(`emit({type:'result',is_error:true,result:'401'})`, {agent: "claude"})).status).toBe("auth_failed");
    expect((await run(`emit({status:'ERROR',error:'401'})`, {agent: "agy"})).status).toBe("auth_failed");
});

test("an AGY error without status preserves its explicit session and failure", async () => {
    const result = await run(`emit({error:'401 Unauthorized',conversation_id:'a'})`, {agent: "agy"});
    expect(result).toMatchObject({status: "auth_failed", cliSessionId: "a"});
});

test("stop and gate signals still apply while a grandchild holds the exited CLI's pipe", async () => {
    for (const gate of [false, true]) {
        const controller = new AbortController();
        const result = await run(`
            const child = Bun.spawn([process.execPath,'-e','await Bun.sleep(4000)'], {stdout:'inherit'});
            console.error(child.pid); child.unref(); ${success} process.exit(0);`, {
            ...gate ? {gateSignal: controller.signal} : {signal: controller.signal},
            drainTimeoutMs: 500,
            onStart({pid}) {
                const timer = setInterval(() => {
                    if (!isProcessAlive(pid)) {
                        clearInterval(timer);
                        controller.abort();
                    }
                }, 10);
            },
        });
        expect(result).toMatchObject({status: "interrupted", jobStatus: gate ? "gate_pending" : null, exitCode: 0});
        const pid = Number(readFileSync(result.stderrPath, "utf8"));
        expect(pid).toBeGreaterThan(0);
        expect(isProcessAlive(pid)).toBe(false);
    }
});
