/**
 * @fileoverview 验证真实设计守护进程的发布、反馈读取和版本边界
 */
import {withProjectWrite} from "../lib/db";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import * as fs from "node:fs";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, relative, sep} from "node:path";

import {clearPendingFeedback, readDesignFeedback} from "../lib/design/design-records.ts";
import {startDesignDaemon} from "../lib/design/design-daemon.ts";
import {ensureDesignDaemon, publishDesignBoard, reloadDesignBoard, stopDesignDaemon, type EnsuredDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {acquireDesignDaemonLock, DESIGN_DAEMON_MARKER, designDaemonPaths, readDesignDaemonState, verifyDesignDaemonIdentity, writeDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {isProcessAlive} from "../lib/platform/process.ts";

const ROOT = join(import.meta.dir, "..");
const originalEnv = {HOME: process.env.HOME, TMPDIR: process.env.TMPDIR};
const sandboxes: string[] = [];
const daemons: EnsuredDesignDaemon[] = [];

/**
 * 创建隔离目录中的固定设计看板
 * @param stateRoot 状态根目录
 * @param screen 界面名称
 * @param text HTML 正文
 */
function boardHtml(stateRoot: string, screen: string, text = "round one"): string {
    const directory = join(stateRoot, "projects", "owner-repo", "designs", `${screen}-20260908`);
    mkdirSync(directory, {recursive: true});
    const path = join(directory, "design-board.html");
    writeFileSync(path, `<!doctype html><title>Board</title><p>${text}</p>`);
    return path;
}

/**
 * 创建隔离的启动参数
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "parax-design-roundtrip-"));
    sandboxes.push(root);
    const stateRoot = join(root, ".parax");
    process.env.HOME = root;
    process.env.TMPDIR = root;
    return {
        root,
        stateRoot,
        slug: "owner-repo",
        runtimeVersion: "test-version",
        runtimeRoot: ROOT,
    };
}

/**
 * 构建正式提交或重新生成的反馈
 * @param regenerated 是否请求重新生成
 */
function feedback(regenerated = false) {
    const common = {ratings: {A: 4}, comments: {C: "Keep inline recovery"}, overall: null};
    return regenerated
        ? {...common, preferred: null, regenerated: true, regenerateAction: "more_like_C"} as const
        : {...common, preferred: "C", regenerated: false} as const;
}

/**
 * 通过真实 HTTP 提交用户反馈
 * @param url 本次发布返回的准确看板地址
 * @param regenerated 是否请求重新生成
 */
async function submit(url: string, regenerated = false): Promise<Response> {
    return fetch(`${url}api/feedback`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(feedback(regenerated)),
    });
}

afterEach(async () => {
    try {
        for (const daemon of daemons.splice(0)) {
            if (!sandboxes.some((root) => daemon.stateFile.startsWith(`${root}${sep}`))) {
                throw new Error("daemon cleanup escaped the test sandbox");
            }
            await stopDesignDaemon({daemon, force: true});
        }
        for (const root of sandboxes.splice(0)) {
            rmSync(root, {recursive: true, force: true});
        }
    } finally {
        for (const [key, value] of Object.entries(originalEnv)) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
});

describe("design daemon feedback round-trip", () => {
    test("closes the startup log when spawning the daemon fails", async () => {
        const options = fixture();
        const open = spyOn(fs, "openSync");
        const close = spyOn(fs, "closeSync");
        try {
            await expect(ensureDesignDaemon({...options, runtimeRoot: "invalid\0path"})).rejects.toThrow();
            const index = open.mock.calls.findIndex(([path]) => String(path).endsWith("design-daemon-startup.log"));
            expect(index).toBeGreaterThanOrEqual(0);
            expect(close).toHaveBeenCalledWith(open.mock.results[index]!.value);
            expect(existsSync(join(designDaemonPaths(options.stateRoot, options.slug).projectDir, "design-daemon-startup.log"))).toBe(false);
        } finally {
            open.mockRestore();
            close.mockRestore();
        }
    });

    test("releases the listening port when writing daemon state fails", async () => {
        const {stateRoot} = fixture();
        const stateFile = join(stateRoot, "design.json");
        const listen = Bun.serve;
        let port = 0;
        /**
         * 在服务停止前记下系统分配的端口
         * @param options 守护进程的监听配置
         */
        const serve = spyOn(Bun, "serve").mockImplementation((options) => {
            const server = listen(options);
            port = server.port!;
            return server;
        });
        try {
            expect(() => startDesignDaemon({stateFile, runtimeVersion: "", onExit: () => {}})).toThrow("invalid design daemon state");
        } finally {
            serve.mockRestore();
        }
        expect(port).toBeGreaterThan(0);
        const next = Bun.serve({hostname: "127.0.0.1", port, fetch: () => new Response()});
        await next.stop(true);
    });

    test("removes daemon signal handlers on stop", async () => {
        const {stateRoot, runtimeVersion} = fixture();
        const signals = ["SIGINT", "SIGTERM"] as const;
        const before = signals.map(signal => process.listenerCount(signal));
        const stateFile = join(stateRoot, "design.json");
        const exit = Promise.withResolvers<number>();
        startDesignDaemon({stateFile, runtimeVersion, onExit: exit.resolve});
        const {port} = readDesignDaemonState(stateFile)!;
        const response = await fetch(`http://127.0.0.1:${port}/shutdown`, {method: "POST"});
        expect(response.status).toBe(200);
        expect(await exit.promise).toBe(0);
        expect(existsSync(stateFile)).toBe(false);
        expect(signals.map(signal => process.listenerCount(signal))).toEqual(before);
    });

    test.each([undefined, null, -1, 0.5, "0"])("rejects invalid health counts instead of reporting no response: %s", async (activeBoards) => {
        const server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 返回数量无效的真实 HTTP 响应
             */
            fetch() {
                return Response.json({ok: true, version: "test-version", boards: 1, activeBoards, uptime: 0});
            },
        });
        try {
            const options = fixture();
            writeDesignDaemonState(designDaemonPaths(options.stateRoot, options.slug).stateFile, {
                pid: process.pid, port: server.port!, startedAt: new Date().toISOString(), version: options.runtimeVersion,
                serverPath: join(ROOT, "bin", "parax-design.ts"), cmdlineMarker: DESIGN_DAEMON_MARKER,
            });
            await expect(ensureDesignDaemon(options)).rejects.toThrow("invalid design daemon health response");
        } finally {
            await server.stop(true);
        }
    });

    test.each(["attach", "locked", "waiting"])("preserves discovery and the server after invalid health during %s", async (path) => {
        const options = fixture();
        const paths = designDaemonPaths(options.stateRoot, options.slug);
        const requests: string[] = [];
        let lock: ReturnType<typeof acquireDesignDaemonLock> = null;
        const server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 在指定连接阶段返回缺少活动数量的健康响应
             * @param request 当前守护进程请求
             */
            fetch(request) {
                requests.push(new URL(request.url).pathname);
                return Response.json({
                    ok: true, version: "older-version", boards: 1, uptime: 0,
                    ...(path !== "attach" && requests.length === 1 ? {activeBoards: 0} : {}),
                });
            },
        });
        try {
            writeDesignDaemonState(paths.stateFile, {
                pid: process.pid, port: server.port!, startedAt: new Date().toISOString(), version: "older-version",
                serverPath: join(ROOT, "bin", "parax-design.ts"), cmdlineMarker: DESIGN_DAEMON_MARKER,
            });
            const before = readFileSync(paths.stateFile);
            lock = path === "waiting" ? acquireDesignDaemonLock(paths.lockFile) : null;
            await expect(ensureDesignDaemon(options)).rejects.toThrow("invalid design daemon health response");
            expect(readFileSync(paths.stateFile)).toEqual(before);
            expect(requests).toEqual(path === "attach" ? ["/health"] : ["/health", "/health"]);
            expect(existsSync(join(paths.projectDir, "design-daemon-startup.log"))).toBe(false);
            expect((await fetch(`http://127.0.0.1:${server.port}/health`)).status).toBe(200);
        } finally {
            lock?.release();
            await server.stop(true);
        }
    }, 15_000);

    test("checks the publication response before returning a board", async () => {
        const options = fixture();
        const html = boardHtml(options.stateRoot, "checkout");
        const sourceDir = join(options.stateRoot, "projects", "owner-repo", "designs", "checkout-20260908");
        let status = 200;
        const server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 返回本次发布响应
             * @param request 发布请求
             */
            fetch(request) {
                const origin = new URL(request.url).origin;
                return Response.json({extra: true, id: "b-20260908-120000-abcdef", url: `${origin}/boards/b-20260908-120000-abcdef/`, sourceDir}, {status});
            },
        });
        try {
            const daemon = {pid: process.pid, port: server.port!, version: "test-version", stateFile: "", spawned: false};
            expect(await publishDesignBoard({daemon, html})).toEqual({
                id: "b-20260908-120000-abcdef",
                url: `http://127.0.0.1:${server.port}/boards/b-20260908-120000-abcdef/`,
                sourceDir,
            });
            status = 409;
            await expect(publishDesignBoard({daemon, html})).rejects.toThrow(/HTTP 409/);
        } finally {
            await server.stop(true);
        }
    });

    test("concurrent starters share one process and feedback reads follow the current board", async () => {
        const options = fixture();
        /**
         * 每次启动成功后立即登记待清理的进程
         */
        async function start() {
            const daemon = await ensureDesignDaemon(options);
            if (!daemons.some(item => item.pid === daemon.pid)) {
                daemons.push(daemon);
            }
            return daemon;
        }
        const starters = [start(), start()] as const;
        // 等两路都结束再传递错误，确保清理覆盖晚到的进程
        await Promise.allSettled(starters);
        const [first, second] = await Promise.all(starters);
        expect(first.pid).toBe(second.pid);
        expect(first.port).toBe(second.port);
        expect([first.spawned, second.spawned].filter(Boolean)).toHaveLength(1);
        expect(existsSync(join(designDaemonPaths(options.stateRoot, options.slug).projectDir, "design-daemon-startup.log"))).toBe(false);
        expect(existsSync(join(options.stateRoot, "design-daemon-startup.log"))).toBe(false);
        const discovery = readDesignDaemonState(first.stateFile)!;
        expect(Object.keys(discovery).sort()).toEqual(["cmdlineMarker", "pid", "port", "serverPath", "startedAt", "version"]);
        expect(discovery.serverPath).toBe(join(ROOT, "bin", "parax-design.ts"));
        expect(verifyDesignDaemonIdentity(discovery.pid)).toBe(true);

        const html = boardHtml(options.stateRoot, "checkout");
        const old = await publishDesignBoard({daemon: first, html});
        const other = await publishDesignBoard({daemon: first, html: boardHtml(options.stateRoot, "settings")});
        expect((await submit(old.url)).status).toBe(200);
        const previousFeedback = readDesignFeedback(old.sourceDir, old.id);
        expect(previousFeedback).toEqual({...feedback(), boardId: old.id, publishedAt: expect.any(String)});
        const current = await publishDesignBoard({daemon: first, html});
        expect(readDesignFeedback(current.sourceDir, current.id)).toBeNull();
        expect(readDesignFeedback(old.sourceDir, old.id)).toEqual(previousFeedback);
        expect((await submit(old.url)).status).toBe(404);

        expect((await submit(current.url, true)).status).toBe(200);
        const currentFeedback = readDesignFeedback(current.sourceDir, current.id);
        expect(currentFeedback).toEqual({
            ...feedback(true), boardId: current.id, publishedAt: expect.any(String),
        });
        const cliRead = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-design.ts"), "feedback", "read", current.sourceDir, current.id], {
            cwd: options.root,
            env: {...process.env, PARAX_STATE_ROOT: options.stateRoot, PARAX_PROJECT_SLUG: options.slug},
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(cliRead.exitCode, cliRead.stderr.toString()).toBe(0);
        expect(JSON.parse(cliRead.stdout.toString())).toEqual(currentFeedback);
        expect(readDesignFeedback(other.sourceDir, other.id)).toBeNull();
        expect(clearPendingFeedback(current.sourceDir, current.id)).toBe(true);
        boardHtml(options.stateRoot, "checkout", "round two");
        expect(await reloadDesignBoard({port: first.port, id: current.id, html})).toEqual({reloaded: true});
        expect(await (await fetch(current.url)).text()).toContain("round two");
        expect((await submit(current.url)).status).toBe(200);
        expect(readDesignFeedback(current.sourceDir, current.id)).toEqual({
            ...feedback(), boardId: current.id, publishedAt: expect.any(String),
        });
        const health = await fetch(`http://127.0.0.1:${first.port}/health`);
        expect(await health.json()).toMatchObject({activeBoards: 1});
        await expect(stopDesignDaemon({daemon: first})).rejects.toThrow(/active|409/i);
        expect((await submit(other.url)).status).toBe(200);
    }, 20_000);

    test("ten targets read only their exact directory and returned Board id", async () => {
        const options = fixture();
        const daemon = await ensureDesignDaemon(options);
        daemons.push(daemon);
        const boards = [];
        for (let index = 0; index < 10; index++) {
            const board = await publishDesignBoard({daemon, html: boardHtml(options.stateRoot, `screen-${index}`)});
            const input = {...feedback(), overall: `Target ${index}`};
            boards.push({board, input});
        }
        for (const {board, input} of boards) {
            const response = await fetch(`${board.url}api/feedback`, {
                method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(input),
            });
            expect(await response.json()).toEqual({received: true, action: "submitted"});
        }
        expect(new Set(boards.map(({board}) => board.id)).size).toBe(10);
        const project = join(options.stateRoot, "projects", options.slug);
        const rows = projectRows(project, `SELECT run_key, board_id, meta_json FROM parax_designs
            WHERE kind = 'feedback' ORDER BY run_key`);
        expect(rows).toHaveLength(10);
        for (const [index, {board, input}] of boards.entries()) {
            const row = rows[index]!;
            expect(board.sourceDir).toBe(join(project, "designs", `screen-${index}-20260908`));
            expect(row.run_key).toBe(`screen-${index}-20260908`);
            expect(row.board_id).toBe(board.id);
            expect(JSON.parse(String(row.meta_json))).toEqual({...input, boardId: board.id, publishedAt: expect.any(String)});
        }
        const {board} = boards[0]!;
        const before = readDesignFeedback(board.sourceDir, board.id);
        expect(before).toEqual(JSON.parse(String(rows[0]!.meta_json)));
        expect(readDesignFeedback(board.sourceDir, boards[1]!.board.id)).toBeNull();
        expect(readDesignFeedback(board.sourceDir, board.id)).toEqual(before);
    }, 20_000);

    test("refuses a version replacement while active boards exist", async () => {
        const options = fixture();
        const daemon = await ensureDesignDaemon({...options, runtimeVersion: "version-one"});
        daemons.push(daemon);
        const board = await publishDesignBoard({daemon, html: boardHtml(options.stateRoot, "checkout")});
        await expect(ensureDesignDaemon({...options, runtimeVersion: "version-two"})).rejects.toThrow(/active board|refus/i);
        expect(isProcessAlive(daemon.pid)).toBe(true);
        expect((await fetch(board.url)).status).toBe(200);
    }, 20_000);

    test("prioritizes current final feedback and exposes parsing and read failures", async () => {
        const options = fixture();
        const daemon = await ensureDesignDaemon(options);
        daemons.push(daemon);
        const board = await publishDesignBoard({daemon, html: boardHtml(options.stateRoot, "checkout")});
        expect((await submit(board.url, true)).status).toBe(200);
        expect((await submit(board.url)).status).toBe(200);
        expect(() => readDesignFeedback(relative(process.cwd(), board.sourceDir), board.id)).toThrow("expected the exact project design directory");
        expect(() => readDesignFeedback(join(options.stateRoot, "missing"), board.id)).toThrow("expected the exact project design directory");
        expect(existsSync(join(options.stateRoot, "missing"))).toBe(false);
        withProjectWrite(options.stateRoot, options.slug, (db, project) => {
            db.run("UPDATE parax_designs SET meta_json = '{' WHERE project_id = ? AND kind = 'feedback-pending'", [project]);
        });
        expect(readDesignFeedback(board.sourceDir, board.id)?.regenerated).toBe(false);
        withProjectWrite(options.stateRoot, options.slug, (db, project) => {
            db.run("DELETE FROM parax_designs WHERE project_id = ? AND kind = 'feedback'", [project]);
        });
        expect(() => readDesignFeedback(board.sourceDir, board.id)).toThrow(SyntaxError);
    }, 20_000);

    test("does not convert a refused publication into a successful board response", async () => {
        const options = fixture();
        const daemon = await ensureDesignDaemon(options);
        daemons.push(daemon);
        const html = boardHtml(options.stateRoot, "checkout");
        const board = await publishDesignBoard({daemon, html});
        rmSync(html);
        await expect(publishDesignBoard({daemon, html})).rejects.toThrow(/publish design board failed with HTTP 400.*ENOENT/i);
        expect((await fetch(board.url)).status).toBe(200);
    }, 20_000);
});
