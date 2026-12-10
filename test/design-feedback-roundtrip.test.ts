/**
 * @fileoverview 验证真实设计守护进程的发布、反馈读取和版本边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, relative} from "node:path";

import {readDesignFeedback, type DesignFeedback} from "../lib/design-artifact.ts";
import {designDaemonStatus, ensureDesignDaemon, publishDesignBoard, reloadDesignBoard, stopDesignDaemon, type EnsuredDesignDaemon} from "../lib/design-daemon-client.ts";
import {acquireDesignDaemonLock, DESIGN_DAEMON_MARKER, designDaemonPaths, isProcessAlive, readDesignDaemonState, verifyDesignDaemonIdentity, writeDesignDaemonState} from "../lib/design-daemon-state.ts";

const ROOT = join(import.meta.dir, "..");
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
    return {
        stateRoot,
        slug: "owner-repo",
        runtimeVersion: "test-version",
        runtimeRoot: ROOT,
        daemonEnv: {PARAX_STATE_ROOT: stateRoot, HOME: root, TMPDIR: root},
    };
}

/**
 * 构建正式提交或重新生成的反馈
 * @param regenerated 是否请求重新生成
 */
function feedback(regenerated = false): DesignFeedback {
    const common = {ratings: {A: 4}, comments: {C: "Keep inline recovery"}, overall: null};
    return regenerated
        ? {...common, preferred: null, regenerated: true, regenerateAction: "more_like_C"}
        : {...common, preferred: "C", regenerated: false};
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
    for (const daemon of daemons.splice(0)) {
        if (!sandboxes.some((root) => daemon.stateFile.startsWith(`${root}/`))) {
            throw new Error("daemon cleanup escaped the test sandbox");
        }
        await stopDesignDaemon({daemon, force: true});
    }
    for (const root of sandboxes.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design daemon feedback round-trip", () => {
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
            const daemon = {pid: process.pid, port: server.port!, version: "test-version", stateFile: "", spawned: false};
            await expect(designDaemonStatus(daemon)).rejects.toThrow("invalid design daemon health response");
        } finally {
            server.stop(true);
        }
    });

    test.each(["attach", "locked", "waiting"])("preserves discovery and the server after invalid health during %s", async (path) => {
        const options = fixture();
        const paths = designDaemonPaths(options.stateRoot, options.slug);
        const requests: string[] = [];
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
        writeDesignDaemonState(paths.stateFile, {
            pid: process.pid, port: server.port!, startedAt: new Date().toISOString(), version: "older-version",
            serverPath: join(ROOT, "bin", "parax-design.ts"), cmdlineMarker: DESIGN_DAEMON_MARKER,
        });
        const before = readFileSync(paths.stateFile);
        const lock = path === "waiting" ? acquireDesignDaemonLock(paths.lockFile) : null;
        try {
            await expect(ensureDesignDaemon(options)).rejects.toThrow("invalid design daemon health response");
            expect(readFileSync(paths.stateFile)).toEqual(before);
            expect(requests).toEqual(path === "attach" ? ["/health"] : ["/health", "/health"]);
            expect(existsSync(join(paths.projectDir, "design-daemon-startup.log"))).toBe(false);
            const child = Bun.spawn([process.execPath, join(ROOT, "bin", "parax-design.ts"), "daemon", "status"], {
                cwd: options.daemonEnv.HOME,
                env: {...process.env, ...options.daemonEnv, SLUG: options.slug},
                stdout: "pipe", stderr: "pipe",
            });
            const [code, stdout, stderr] = await Promise.all([
                child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
            ]);
            expect(code).toBe(1);
            expect(stdout).toBe("");
            expect(stderr).toContain("invalid design daemon health response");
            expect(readFileSync(paths.stateFile)).toEqual(before);
            expect((await fetch(`http://127.0.0.1:${server.port}/health`)).status).toBe(200);
        } finally {
            lock?.release();
            server.stop(true);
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
            server.stop(true);
        }
    });

    test("concurrent starters share one process and feedback reads follow the current board", async () => {
        const options = fixture();
        const [first, second] = await Promise.all([ensureDesignDaemon(options), ensureDesignDaemon(options)]);
        daemons.push(first);
        expect(first.pid).toBe(second.pid);
        expect(first.port).toBe(second.port);
        expect([first.spawned, second.spawned].filter(Boolean)).toHaveLength(1);
        expect(existsSync(join(designDaemonPaths(options.stateRoot, options.slug).projectDir, "design-daemon-startup.log"))).toBe(true);
        expect(existsSync(join(options.stateRoot, "design-daemon-startup.log"))).toBe(false);
        const discovery = readDesignDaemonState(first.stateFile)!;
        expect(Object.keys(discovery)).toEqual(["pid", "port", "startedAt", "version", "serverPath", "cmdlineMarker"]);
        expect(discovery.serverPath).toBe(join(ROOT, "bin", "parax-design.ts"));
        expect(verifyDesignDaemonIdentity(discovery.pid, discovery.cmdlineMarker)).toBe(true);

        const html = boardHtml(options.stateRoot, "checkout");
        const old = await publishDesignBoard({daemon: first, html});
        const other = await publishDesignBoard({daemon: first, html: boardHtml(options.stateRoot, "settings")});
        expect((await submit(old.url)).status).toBe(200);
        const previousBytes = readFileSync(join(old.sourceDir, "feedback.json"), "utf8");
        const current = await publishDesignBoard({daemon: first, html});
        expect(readDesignFeedback(current.sourceDir, current.id)).toBeNull();
        expect(readFileSync(join(old.sourceDir, "feedback.json"), "utf8")).toBe(previousBytes);
        expect((await submit(old.url)).status).toBe(404);

        expect((await submit(current.url, true)).status).toBe(200);
        const currentFeedback = readDesignFeedback(current.sourceDir, current.id);
        expect(currentFeedback).toEqual({
            ...feedback(true), boardId: current.id, publishedAt: expect.any(String),
        });
        const cliRead = Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-design.ts"), "feedback", "read", current.sourceDir, current.id], {
            cwd: options.daemonEnv.HOME,
            env: {...process.env, ...options.daemonEnv},
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(cliRead.exitCode, cliRead.stderr.toString()).toBe(0);
        expect(JSON.parse(cliRead.stdout.toString())).toEqual(currentFeedback);
        expect(existsSync(join(other.sourceDir, "feedback-pending.json"))).toBe(false);
        rmSync(join(current.sourceDir, "feedback-pending.json"));
        boardHtml(options.stateRoot, "checkout", "round two");
        expect(await reloadDesignBoard({daemon: first, board: current, html})).toEqual({reloaded: true});
        expect(await (await fetch(current.url)).text()).toContain("round two");
        expect((await submit(current.url)).status).toBe(200);
        expect(readDesignFeedback(current.sourceDir, current.id)).toEqual({
            ...feedback(), boardId: current.id, publishedAt: expect.any(String),
        });
        expect((await designDaemonStatus(first)).activeBoards).toBe(1);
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
            const response = await fetch(`${board.url}api/feedback`, {
                method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(input),
            });
            expect(await response.json()).toEqual({received: true, action: "submitted"});
            boards.push({board, input});
        }
        expect(new Set(boards.map(({board}) => board.id)).size).toBe(10);
        for (const [index, {board, input}] of boards.entries()) {
            const before = readFileSync(join(board.sourceDir, "feedback.json"), "utf8");
            expect(board.sourceDir).toBe(join(options.stateRoot, "projects", "owner-repo", "designs", `screen-${index}-20260908`));
            expect(readDesignFeedback(board.sourceDir, board.id)).toEqual({...input, boardId: board.id, publishedAt: expect.any(String)});
            const other = boards[(index + 1) % boards.length]!.board;
            expect(readDesignFeedback(board.sourceDir, other.id)).toBeNull();
            expect(readFileSync(join(board.sourceDir, "feedback.json"), "utf8")).toBe(before);
        }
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
        expect(() => readDesignFeedback(relative(process.cwd(), board.sourceDir), board.id)).toThrow();
        expect(() => readDesignFeedback(join(options.stateRoot, "missing"), board.id)).toThrow();
        expect(existsSync(join(options.stateRoot, "missing"))).toBe(false);
        const pending = join(board.sourceDir, "feedback-pending.json");
        writeFileSync(pending, "invalid JSON\n");
        expect(readDesignFeedback(board.sourceDir, board.id)?.regenerated).toBe(false);
        rmSync(join(board.sourceDir, "feedback.json"));
        expect(() => readDesignFeedback(board.sourceDir, board.id)).toThrow();
        rmSync(pending);
        mkdirSync(pending);
        expect(() => readDesignFeedback(board.sourceDir, board.id)).toThrow();
    }, 20_000);

    test("does not convert a refused publication into a successful board response", async () => {
        const options = fixture();
        const daemon = await ensureDesignDaemon(options);
        daemons.push(daemon);
        const html = boardHtml(options.stateRoot, "checkout");
        const board = await publishDesignBoard({daemon, html});
        rmSync(html);
        await expect(publishDesignBoard({daemon, html})).rejects.toThrow(/publish|ENOENT/i);
        expect((await fetch(board.url)).status).toBe(200);
    }, 20_000);
});
