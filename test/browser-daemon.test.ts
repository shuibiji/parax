/**
 * @fileoverview 验证浏览器守护进程的请求边界、状态和恢复流程
 */
import {afterEach, describe, expect, mock, spyOn, test} from "bun:test";
import childProcess from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {resolveBrowserExecutablePath} from "../lib/browser/browser-chromium.ts";
import {type BrowserRequest} from "../lib/browser/browser-commands.ts";
import {
    browserDaemonStatus,
    ensureBrowserDaemon,
    sendBrowserCommand,
    stopBrowserDaemon,
} from "../lib/browser/browser-daemon-client.ts";
import {createBrowserDaemonRuntime, startBrowserDaemon} from "../lib/browser/browser-daemon.ts";
import {
    acquireBrowserProfileLock,
    BROWSER_DAEMON_MARKER,
    browserPaths,
    readBrowserState,
    verifyBrowserProcessIdentity,
    writeBrowserState,
    type BrowserDaemonState,
} from "../lib/browser/browser-state.ts";
import {isProcessAlive, terminateProcessGroup} from "../lib/platform/process.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];
const daemonStates: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];
const testExecutable = process.env.PARAX_TEST_BROWSER_EXECUTABLE;
const executablePath = testExecutable && existsSync(testExecutable) ? testExecutable : resolveBrowserExecutablePath();

/**
 * 创建浏览器守护进程的测试环境
 * @returns 临时路径和项目标识
 */
function fixture(): {root: string; stateRoot: string; repo: string; slug: string} {
    delete process.env.PARAX_CHROMIUM_PROFILE;
    const root = mkdtempSync(join(tmpdir(), "parax-browser-daemon-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state"), repo: join(root, "repo"), slug: "owner-repo"};
}

/**
 * 构建带控制令牌的本地请求
 * @param body 请求正文
 * @param path 请求路径
 * @returns 本地请求
 */
function authorized(body: unknown, path = "/command"): Request {
    return new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers: {"content-type": "application/json", "x-parax-browser-control": "control-secret"},
        body: JSON.stringify(body),
    });
}

/**
 * 等待同步条件成立
 * @param check 条件函数
 * @param timeoutMs 超时时间
 */
async function waitUntil(check: () => boolean, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!check()) {
        if (Date.now() >= deadline) {
            throw new Error("Timed out waiting for condition");
        }
        await Bun.sleep(20);
    }
}

/**
 * 按登记的端口和令牌请求停服
 * @param state 已发布的守护进程状态
 */
function stopRequest(state: BrowserDaemonState): Promise<Response> {
    return fetch(`http://127.0.0.1:${state.port}/stop`, {
        method: "POST", headers: {"x-parax-browser-control": state.controlToken}, body: "{}",
    });
}

afterEach(async () => {
    for (const server of servers.splice(0)) {
        server.stop(true);
    }
    try {
        for (const statePath of daemonStates.splice(0)) {
            const state = readBrowserState(statePath);
            if (state && verifyBrowserProcessIdentity(state.pid)) {
                await stopBrowserDaemon(state, true);
            }
        }
    } finally {
        for (const root of roots.splice(0)) {
            rmSync(root, {recursive: true, force: true});
        }
    }
});

describe("browser daemon runtime", () => {
    test("requires loopback origin and a control token for commands", async () => {
        const calls: BrowserRequest[] = [];
        const runtime = createBrowserDaemonRuntime({
            runtimeVersion: "1.0.0",
            controlToken: "control-secret",
            /**
             * 记录收到的浏览器命令
             * @param request 浏览器命令
             * @returns 固定成功结果
             */
            execute: async (request) => { calls.push(request); return {ok: true}; },
        });
        expect((await runtime.fetch(new Request("http://attacker.test/health"))).status).toBe(403);
        expect((await runtime.fetch(new Request("http://127.0.0.1/health", {headers: {origin: "http://attacker.test"}}))).status).toBe(403);
        expect((await runtime.fetch(new Request("http://127.0.0.1/command", {method: "POST", body: "{}"}))).status).toBe(403);

        const timeout = mock();
        const health = await runtime.fetch(new Request("http://127.0.0.1/health"), {timeout});
        expect(await health.json()).toMatchObject({ok: true, runtimeVersion: "1.0.0", active: false});
        expect(timeout).not.toHaveBeenCalled();
        const request = authorized({command: "wait", ms: 300_000});
        const response = await runtime.fetch(request, {timeout});
        expect(response.status).toBe(200);
        expect(timeout).toHaveBeenCalledWith(request, 0);
        expect(calls).toEqual([{command: "wait", ms: 300_000}]);
    });

    test("rejects malformed, oversized, and schema-invalid request bodies", async () => {
        const runtime = createBrowserDaemonRuntime({
            runtimeVersion: "1.0.0",
            controlToken: "control-secret",
            bodyLimitBytes: 64,
            /**
             * 返回固定成功结果
             * @returns 成功结果
             */
            execute: async () => ({ok: true}),
        });
        const headers = {"content-type": "application/json", "x-parax-browser-control": "control-secret"};
        expect((await runtime.fetch(new Request("http://127.0.0.1/command", {method: "POST", headers, body: "{"}))).status).toBe(400);
        expect((await runtime.fetch(authorized({command: "tabs", extra: true}))).status).toBe(400);
        expect((await runtime.fetch(new Request("http://127.0.0.1/command", {
            method: "POST",
            headers: {...headers, "content-length": "65"},
            body: "{}",
        }))).status).toBe(413);
        expect((await runtime.fetch(new Request("http://127.0.0.1/command", {
            method: "POST",
            headers,
            body: JSON.stringify({command: "js", script: "x".repeat(64)}),
        }))).status).toBe(413);
    });

    test("validates stop bodies and refuses non-forced stop while work is active", async () => {
        let active = true;
        let shutdowns = 0;
        const runtime = createBrowserDaemonRuntime({
            runtimeVersion: "1.0.0",
            controlToken: "control-secret",
            /**
             * 返回固定成功结果
             * @returns 成功结果
             */
            execute: async () => ({ok: true}),
            /**
             * 返回当前活动状态
             * @returns 是否存在活动任务
             */
            isActive: () => active,
            /**
             * 记录关闭请求
             */
            onShutdown: () => { shutdowns++; },
        });
        expect((await runtime.fetch(authorized({}, "/stop"))).status).toBe(409);
        expect((await runtime.fetch(authorized({force: "yes"}, "/stop"))).status).toBe(400);
        expect((await runtime.fetch(authorized({force: true, extra: true}, "/stop"))).status).toBe(400);
        expect(shutdowns).toBe(0);

        active = false;
        expect((await runtime.fetch(authorized({}, "/stop"))).status).toBe(200);
        expect(shutdowns).toBe(1);
        expect((await runtime.fetch(authorized({command: "tabs"}))).status).toBe(503);
    });

    test("waits for active work and shuts down only after the idle deadline", async () => {
        let now = 0;
        let active = false;
        let shutdowns = 0;
        const runtime = createBrowserDaemonRuntime({
            runtimeVersion: "1.0.0",
            controlToken: "control-secret",
            idleMs: 100,
            /**
             * 返回测试时钟
             * @returns 当前时间
             */
            now: () => now,
            /**
             * 返回固定成功结果
             * @returns 成功结果
             */
            execute: async () => ({ok: true}),
            /**
             * 返回当前活动状态
             * @returns 是否存在活动任务
             */
            isActive: () => active,
            /**
             * 记录关闭请求
             */
            onShutdown: () => { shutdowns++; },
        });
        now = 99;
        expect(runtime.idleCheck()).toBe(false);
        active = true;
        now = 100;
        expect(runtime.idleCheck()).toBe(false);
        expect(shutdowns).toBe(0);
        active = false;
        expect(runtime.idleCheck()).toBe(true);
        expect(shutdowns).toBe(1);
        expect(runtime.idleCheck()).toBe(false);
    });

    test("preserves manager-authorized values in command results", async () => {
        const runtime = createBrowserDaemonRuntime({
            runtimeVersion: "1.0.0",
            controlToken: "control-secret",
            /**
             * 返回带授权值的 Cookie 结果
             * @returns Cookie 结果
             */
            execute: async () => ({cookies: [{name: "sid", value: "authorized-secret"}]}),
        });
        const response = await runtime.fetch(authorized({command: "cookies", valueAccessAuthorized: true}));
        expect(await response.json()).toEqual({
            ok: true,
            result: {cookies: [{name: "sid", value: "authorized-secret"}]},
        });
    });
});

describe("browser daemon process", () => {
    test("signals the group first and falls back to the same signal on the process", () => {
        const platform = process.platform;
        const kill = spyOn(process, "kill").mockReturnValue(true);
        try {
            Object.defineProperty(process, "platform", {value: "linux"});
            expect(terminateProcessGroup(42)).toBe(true);
            kill.mockImplementationOnce(() => {
                throw Object.assign(new Error("Group exited"), {code: "ESRCH"});
            });
            expect(terminateProcessGroup(43, "SIGKILL")).toBe(true);
            kill.mockImplementation(() => {
                throw Object.assign(new Error("Permission denied"), {code: "EPERM"});
            });
            expect(terminateProcessGroup(44)).toBe(false);
            Object.defineProperty(process, "platform", {value: "win32"});
            expect(terminateProcessGroup(45)).toBe(false);
            expect(kill.mock.calls).toEqual([[-42, "SIGTERM"], [-43, "SIGKILL"], [43, "SIGKILL"],
                [-44, "SIGTERM"], [44, "SIGTERM"], [45, "SIGTERM"]]);
        } finally {
            kill.mockRestore();
            Object.defineProperty(process, "platform", {value: platform});
        }
    });

    test("removes malformed runtime state before reporting the daemon as stopped", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        mkdirSync(paths.browserDir, {recursive: true});
        writeFileSync(paths.daemonFile, "{not-json}\n");
        expect(await browserDaemonStatus({
            stateRoot: fx.stateRoot,
            slug: fx.slug,
        })).toEqual({
            ok: true,
            running: false,
            slug: fx.slug,
            staleRecovered: true,
        });
        expect(existsSync(paths.daemonFile)).toBe(false);
    });

    test("publishes private state, executes commands, and waits for shutdown", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        let stopped = 0;
        startBrowserDaemon({
            slug: fx.slug,
            stateFile: paths.daemonFile,
            runtimeVersion: "1.0.0",
            logPath: paths.logFile,
            launchTarget: {},
            onExit: () => {},
            manager: {
                /**
                 * 回显浏览器命令名称
                 * @param request 浏览器命令
                 * @returns 命令结果
                 */
                execute: async (request) => ({command: request.command}),
                /**
                 * 返回固定空闲状态
                 * @returns 是否存在活动任务
                 */
                isActive: () => false,
                /**
                 * 记录管理器关闭次数
                 */
                stop: async () => { stopped++; },
            },
        });
        const state = readBrowserState(paths.daemonFile)!;
        try {
            expect(statSync(paths.daemonFile).mode & 0o077).toBe(0);
            expect(await sendBrowserCommand(state, {command: "tabs"})).toEqual({command: "tabs"});
        } finally {
            expect((await stopRequest(state)).status).toBe(200);
        }
        expect(existsSync(paths.daemonFile)).toBe(false);
        expect(stopped).toBe(1);
        expect(readFileSync(paths.logFile, "utf8").trimEnd().split("\n")
            .map((line) => line.replace(/^\[[^\]]+\] /, ""))).toEqual([
            "stopped code=0",
        ]);
    });

    test("keeps live registrations after failed health checks and rejects incompatible concurrent starts", async () => {
        const fx = fixture();
        const path = browserPaths(fx.stateRoot, fx.slug).daemonFile;
        const child = Bun.spawn([process.execPath, "-e", 'console.log("ready"); await Bun.sleep(30000)', BROWSER_DAEMON_MARKER], {stdout: "pipe", stderr: "ignore"});
        let reply = {ok: false, runtimeVersion: "1", stopping: false, active: false};
        let exitOnHealth = false;
        const server = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: async () => {
            if (exitOnHealth) {
                child.kill();
                await child.exited;
            }
            return Response.json(reply);
        }});
        const state: BrowserDaemonState = {version: 1, pid: child.pid, port: server.port!, slug: fx.slug,
            controlToken: "local-test-control", commandMarker: BROWSER_DAEMON_MARKER, startedAt: new Date().toISOString(), runtimeVersion: "1"};
        const options = {...fx, runtimeRoot: ROOT, runtimeVersion: "1"};
        const lock = acquireBrowserProfileLock(`${path}.startup.lock`)!;
        try {
            expect((await child.stdout.getReader().read()).done).toBe(false);
            expect(verifyBrowserProcessIdentity(child.pid)).toBe(true);
            const waiting = ensureBrowserDaemon(options);
            await Bun.sleep(10);
            reply = {...reply, ok: true, stopping: true};
            writeBrowserState(path, state);
            await expect(waiting).rejects.toThrow("stopping");
            expect(await browserDaemonStatus(options)).toMatchObject({running: true, stopping: true});
            reply = {...reply, ok: false};
            await expect(browserDaemonStatus(options)).rejects.toThrow("health check failed");
            await expect(ensureBrowserDaemon(options)).rejects.toThrow("health check failed");
            expect(readBrowserState(path)).toEqual(state);
            reply = {...reply, ok: true};
            expect(await browserDaemonStatus({...options, daemonEnv: {PARAX_BROWSER_EXECUTABLE_PATH: "/test/chrome"}}))
                .toMatchObject({running: true, runtimeVersion: "1", reason: expect.stringContaining("restart")});
            reply = {...reply, ok: false};
            exitOnHealth = true;
            await expect(ensureBrowserDaemon({...options, existingOnly: true})).rejects.toThrow("No active browser daemon");
        } finally {
            lock.release();
            server.stop(true);
            child.kill();
            await child.exited;
        }
    });

    test("matches Windows drive and UNC aliases but keeps distinct roots separate", async () => {
        const fx = fixture();
        const child = Bun.spawn([process.execPath, "-e", 'console.log("ready"); await Bun.sleep(30000)', BROWSER_DAEMON_MARKER], {stdout: "pipe", stderr: "ignore"});
        const launchTarget = {PARAX_BROWSER_REPO_ROOT: "C:\\Code\\App", PARAX_BROWSER_EXECUTABLE_PATH: "C:\\Tools\\Chrome.exe"};
        const server = Bun.serve({hostname: "127.0.0.1", port: 0, fetch: () => Response.json({
            ok: true, runtimeVersion: "1", active: false, stopping: false, launchTarget,
        })});
        try {
            expect((await child.stdout.getReader().read()).done).toBe(false);
            expect(verifyBrowserProcessIdentity(child.pid)).toBe(true);
            writeBrowserState(browserPaths(fx.stateRoot, fx.slug).daemonFile, {
                version: 1, pid: child.pid, port: server.port!, slug: fx.slug, controlToken: "local-test-control",
                commandMarker: BROWSER_DAEMON_MARKER, startedAt: new Date().toISOString(), runtimeVersion: "1",
            });
            const daemonEnv = {PARAX_BROWSER_REPO_ROOT: "c:/code/app", PARAX_BROWSER_EXECUTABLE_PATH: "c:/tools/chrome.exe"};
            const options = {...fx, runtimeRoot: ROOT, runtimeVersion: "1", existingOnly: true, daemonEnv};
            expect((await ensureBrowserDaemon(options)).pid).toBe(child.pid);
            daemonEnv.PARAX_BROWSER_REPO_ROOT = "C:/Code/Other";
            await expect(ensureBrowserDaemon(options)).rejects.toThrow("restart");
            launchTarget.PARAX_BROWSER_REPO_ROOT = "\\\\localhost\\Share\\App";
            daemonEnv.PARAX_BROWSER_REPO_ROOT = "//localhost/share/app";
            const status = await browserDaemonStatus(options);
            expect(status).toMatchObject({running: true, pid: child.pid});
            expect(status).not.toHaveProperty("reason");
            launchTarget.PARAX_BROWSER_REPO_ROOT = "/code/App";
            daemonEnv.PARAX_BROWSER_REPO_ROOT = "/code/app";
            await expect(ensureBrowserDaemon(options)).rejects.toThrow("restart");
        } finally {
            server.stop(true);
            child.kill();
            await child.exited;
        }
    });

    test("forces the Windows process tree after a failed stop request", async () => {
        const child = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)", BROWSER_DAEMON_MARKER]);
        const platform = process.platform;
        const exec = spyOn(childProcess, "execFileSync");
        try {
            Object.defineProperty(process, "platform", {value: "win32"});
            exec.mockImplementation(((command: string) => {
                if (command === "taskkill") {
                    child.kill();
                }
                return BROWSER_DAEMON_MARKER;
            }) as typeof childProcess.execFileSync);
            await stopBrowserDaemon({version: 1, slug: "owner-repo", pid: child.pid, port: 1,
                runtimeVersion: "1", commandMarker: BROWSER_DAEMON_MARKER, startedAt: new Date().toISOString(),
                controlToken: "local-test-control"}, true);
            expect(exec).toHaveBeenCalledWith("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
        } finally {
            Object.defineProperty(process, "platform", {value: platform});
            exec.mockRestore();
            child.kill();
            await child.exited;
        }
    });

    test("returns shutdown errors and keeps state available for a retry", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        let fail = true;
        startBrowserDaemon({slug: fx.slug, stateFile: paths.daemonFile, runtimeVersion: "1", logPath: paths.logFile,
            launchTarget: {},
            onExit: () => {},
            manager: {isActive: () => false, execute: async () => ({}), stop: async () => {
                if (fail) {
                    throw new Error("context close failed");
                }
            }},
        });
        const daemon = readBrowserState(paths.daemonFile)!;
        try {
            const response = await stopRequest(daemon);
            expect(response.status).toBe(500);
            expect(await response.json()).toEqual({ok: false, error: "context close failed"});
            expect(readBrowserState(paths.daemonFile)?.port).toBe(daemon.port);
            expect(readFileSync(paths.logFile, "utf8")).toContain("stop failed: context close failed");
            fail = false;
            const original = readFileSync(paths.daemonFile);
            try {
                writeFileSync(paths.daemonFile, "{}");
                const failed = await stopRequest(daemon);
                expect(failed.status).toBe(500);
                expect((await failed.json()).error).toContain("state schema");
                const health = await fetch(`http://127.0.0.1:${daemon.port}/health`);
                expect(health.status).toBe(200);
                expect(await health.json()).toMatchObject({ok: true, stopping: false});
            } finally {
                writeFileSync(paths.daemonFile, original);
            }
        } finally {
            fail = false;
            expect((await stopRequest(daemon)).status).toBe(200);
        }
    });

    test("stops waiting when the startup lock owner exits before spawning the daemon", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        const starter = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)"]);
        try {
            mkdirSync(paths.browserDir, {recursive: true});
            writeFileSync(`${paths.daemonFile}.startup.lock`, `${starter.pid} fixture\n`);
            const waiting = ensureBrowserDaemon({...fx, runtimeRoot: ROOT, runtimeVersion: "1"});
            await Bun.sleep(10);
            starter.kill();
            await expect(waiting).rejects.toThrow("startup ended without publishing state");
        } finally {
            starter.kill();
            await starter.exited;
        }
    });

    test("detaches the browser daemon from its caller's supervised job", async () => {
        const fx = fixture();
        process.env.PARAX_SUPERVISED_JOB_ID = "fixture-job";
        mkdirSync(join(fx.root, "bin"));
        writeFileSync(join(fx.root, "bin", "parax-browser.ts"), `await Bun.write("env.json", JSON.stringify({
            job: process.env.PARAX_SUPERVISED_JOB_ID, slug: process.env.PARAX_PROJECT_SLUG,
        }));`);
        await expect(ensureBrowserDaemon({...fx, runtimeRoot: fx.root, runtimeVersion: "1"})).rejects.toThrow("exited during startup");
        expect(JSON.parse(readFileSync(join(fx.root, "env.json"), "utf8"))).toEqual({slug: fx.slug});
        expect(process.env.PARAX_SUPERVISED_JOB_ID).toBe("fixture-job");
    });

    test("reports a child exiting before it publishes state", async () => {
        const fx = fixture();
        const options = {...fx, runtimeRoot: fx.root, runtimeVersion: "1"};
        const results = await Promise.allSettled([ensureBrowserDaemon(options), ensureBrowserDaemon(options)]);
        expect(results.map((result) => result.status === "rejected" && result.reason.message)).toEqual([
            expect.stringMatching(/exited during startup/), expect.stringMatching(/startup ended without publishing state/),
        ]);
    });

    test.skipIf(!executablePath)("starts one real project daemon under concurrent callers and rejects runtime drift", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        daemonStates.push(paths.daemonFile);
        const runtimeVersion = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {version: string}).version;
        const options = {
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion,
            runtimeRoot: ROOT,
            daemonEnv: {
                PARAX_BROWSER_CDP_ENDPOINT: "",
                PARAX_BROWSER_EXECUTABLE_PATH: executablePath!,
                PARAX_BROWSER_REPO_ROOT: fx.repo,
            },
        };
        const [first, second] = await Promise.all([
            ensureBrowserDaemon(options),
            ensureBrowserDaemon(options),
        ]);
        expect(second.pid).toBe(first.pid);
        expect(second.port).toBe(first.port);
        expect(existsSync(join(paths.browserDir, "startup.log"))).toBe(false);
        expect(await sendBrowserCommand(first, {command: "tabs"})).toMatchObject({tabs: expect.any(Array)});
        expect(await browserDaemonStatus(options)).toMatchObject({running: true, pid: first.pid, runtimeVersion});
        const other = {...options, daemonEnv: {...options.daemonEnv, PARAX_BROWSER_REPO_ROOT: fx.root}};
        expect(await browserDaemonStatus(other)).toMatchObject({running: true, reason: expect.stringContaining("restart")});
        await expect(ensureBrowserDaemon(other)).rejects.toThrow("restart");
        await expect(ensureBrowserDaemon({...options, runtimeVersion: "999.0.0"})).rejects.toThrow(/version/i);
        await stopBrowserDaemon(first, true);
        expect(existsSync(paths.daemonFile)).toBe(false);
        expect(isProcessAlive(first.pid)).toBe(false);
    }, 30_000);

    test.skipIf(!executablePath)("reclaims a crashed daemon and preserves native Profile state", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        daemonStates.push(paths.daemonFile);
        const server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 返回恢复测试页面
             * @returns 测试页面响应
             */
            fetch: () => new Response("<!doctype html><title>Recovery</title>"),
        });
        servers.push(server);
        const origin = `http://127.0.0.1:${server.port}`;
        const runtimeVersion = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {version: string}).version;
        const options = {
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion,
            runtimeRoot: ROOT,
            daemonEnv: {
                PARAX_BROWSER_CDP_ENDPOINT: "",
                PARAX_BROWSER_EXECUTABLE_PATH: executablePath!,
                PARAX_BROWSER_REPO_ROOT: fx.repo,
            },
        };

        const first = await ensureBrowserDaemon(options);
        await sendBrowserCommand(first, {command: "goto", url: origin});
        await sendBrowserCommand(first, {command: "js", script: "localStorage.setItem('durable', 'kept')"});
        await sendBrowserCommand(first, {command: "js", script: "sessionStorage.setItem('ephemeral', 'lost')"});
        process.kill(first.pid, "SIGKILL");
        await waitUntil(() => !isProcessAlive(first.pid));

        const second = await ensureBrowserDaemon(options);
        expect(second.pid).not.toBe(first.pid);
        await sendBrowserCommand(second, {command: "goto", url: origin});
        expect(await sendBrowserCommand(second, {command: "storage", area: "local", valueAccessAuthorized: true}))
            .toMatchObject({entries: [expect.objectContaining({name: "durable", value: "kept"})]});
        expect(await sendBrowserCommand(second, {command: "storage", area: "session", valueAccessAuthorized: true}))
            .toMatchObject({entries: []});
        expect(existsSync(join(paths.browserDir, "session.json"))).toBe(false);
        await stopBrowserDaemon(second, true);
    }, 30_000);
});
