/**
 * @fileoverview 验证浏览器守护进程的请求边界、状态和恢复流程
 */
import {afterEach, describe, expect, test} from "bun:test";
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
import {chromium} from "playwright";

import {readBrowserRuntimeLog} from "../lib/browser-logs.ts";
import {type BrowserRequest} from "../lib/browser-commands.ts";
import {
    browserDaemonStatus,
    ensureBrowserDaemon,
    sendBrowserCommand,
    stopBrowserDaemon,
} from "../lib/browser-daemon-client.ts";
import {createBrowserDaemonRuntime, startBrowserDaemon} from "../lib/browser-daemon.ts";
import {
    browserPaths,
    isProcessAlive,
    readBrowserState,
    verifyBrowserProcessIdentity,
    type BrowserDaemonState,
} from "../lib/browser-state.ts";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];
const daemonStates: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];
const executablePath = [
    process.env.PARAX_TEST_BROWSER_EXECUTABLE,
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate): candidate is string => typeof candidate === "string" && existsSync(candidate));

/**
 * 创建浏览器守护进程测试夹具
 * @returns 临时路径和项目标识
 */
function fixture(): {root: string; stateRoot: string; repo: string; slug: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-browser-daemon-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state"), repo: join(root, "repo"), slug: "owner-repo"};
}

/**
 * 构建带控制令牌的本地请求
 * @param body 请求正文
 * @param path 请求路径
 * @param token 控制令牌
 * @returns 本地请求
 */
function authorized(body: unknown, path = "/command", token = "control-secret"): Request {
    return new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers: {"content-type": "application/json", "x-parax-browser-control": token},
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

afterEach(async () => {
    for (const server of servers.splice(0)) {
        server.stop(true);
    }
    for (const statePath of daemonStates.splice(0)) {
        const state = readBrowserState(statePath);
        if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
            await stopBrowserDaemon(state, true).catch(() => undefined);
            await waitUntil(() => !isProcessAlive(state.pid), 3000).catch(() => {
                try { process.kill(state.pid, "SIGKILL"); } catch {}
            });
        }
    }
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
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

        const health = await runtime.fetch(new Request("http://127.0.0.1/health"));
        expect(await health.json()).toMatchObject({ok: true, runtimeVersion: "1.0.0", active: false});
        const response = await runtime.fetch(authorized({command: "tabs"}));
        expect(response.status).toBe(200);
        expect(calls).toEqual([{command: "tabs"}]);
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
    test("removes malformed runtime state before reporting the daemon as stopped", async () => {
        const fx = fixture();
        const paths = browserPaths(fx.stateRoot, fx.slug);
        mkdirSync(paths.browserDir, {recursive: true});
        writeFileSync(paths.daemonFile, "{not-json}\n");
        expect(await browserDaemonStatus({
            stateRoot: fx.stateRoot,
            slug: fx.slug,
            runtimeVersion: "1.0.0",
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
        const daemon = startBrowserDaemon({
            slug: fx.slug,
            stateFile: paths.daemonFile,
            runtimeVersion: "1.0.0",
            logPath: paths.logFile,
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
        expect(state.port).toBe(daemon.port);
        expect(statSync(paths.daemonFile).mode & 0o077).toBe(0);
        expect(await sendBrowserCommand(state, {command: "tabs"})).toEqual({command: "tabs"});
        await daemon.stop();
        expect(existsSync(paths.daemonFile)).toBe(false);
        expect(stopped).toBe(1);
        expect(readBrowserRuntimeLog(paths.logFile)?.map((record) => record.message)).toEqual([
            "stopped code=0",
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
