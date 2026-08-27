/**
 * @fileoverview 验证设计看板守护进程的发布、反馈和安全边界
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {createDesignDaemonRuntime} from "../lib/design-daemon.ts";

let root = "";
let runtime: ReturnType<typeof createDesignDaemonRuntime>;

/**
 * 构建设计守护进程请求
 * @param method HTTP 方法
 * @param path 请求路径
 * @param body 请求正文
 * @param headers 请求头
 * @returns 本地请求
 */
function request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
): Request {
    const init: RequestInit = {method, headers: {...headers}};
    if (body !== undefined) {
        init.body = typeof body === "string" ? body : JSON.stringify(body);
        (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    }
    return new Request(`http://127.0.0.1:43123${path}`, init);
}

/**
 * 写入看板 HTML 文件
 * @param dir 输出目录
 * @param name 文件名
 * @param body 页面正文
 * @returns 文件路径
 */
function boardHtml(dir: string, name = "design-board.html", body = "round one"): string {
    const path = join(dir, name);
    writeFileSync(path, `<!doctype html><title>Board</title><p>${body}</p>`);
    return path;
}

interface BoardPublication {
    id: string;
    url: string;
    token: string;
    revision: number;
    sourceDir: string;
}

/**
 * 发布测试看板
 * @param dir 看板源目录
 * @param overrides 发布字段覆盖值
 * @returns 看板发布信息
 */
async function publish(
    dir = root,
    overrides: Record<string, unknown> = {},
): Promise<BoardPublication> {
    const response = await runtime.fetch(request("POST", "/api/boards", {
        html: boardHtml(dir),
        runId: `run-${Math.random().toString(36).slice(2)}`,
        revision: 1,
        labels: ["A", "B"],
        ...overrides,
    }));
    expect(response.status, await response.clone().text()).toBe(200);
    return await response.json() as BoardPublication;
}

/**
 * 构建看板能力令牌请求头
 * @param board 看板发布信息
 * @returns 请求头
 */
function boardHeaders(board: {token: string}): Record<string, string> {
    return {"x-parax-design-token": board.token};
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-design-daemon-"));
    runtime = createDesignDaemonRuntime({
        runtimeVersion: "test-version",
        controlToken: "control-token",
        maxBoards: 3,
        bodyLimitBytes: 4096,
        idleMs: 1000,
    });
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

describe("design daemon endpoints", () => {
    test("reports health and lists multiple isolated boards without leaking tokens", async () => {
        const aDir = join(root, "a");
        const bDir = join(root, "b");
        const {mkdirSync} = await import("node:fs");
        mkdirSync(aDir);
        mkdirSync(bDir);
        const a = await publish(aDir, {runId: "run-a"});
        const b = await publish(bDir, {runId: "run-b"});

        const health = await (await runtime.fetch(request("GET", "/health"))).json() as any;
        expect(health).toMatchObject({ok: true, runtimeVersion: "test-version", boards: 2, activeBoards: 2});

        const listResponse = await runtime.fetch(request("GET", "/api/boards"));
        const listText = await listResponse.text();
        const list = JSON.parse(listText) as any;
        expect(list.boards.map((entry: any) => entry.id).sort()).toEqual([a.id, b.id].sort());
        expect(listText).not.toContain(a.token);
        expect(listText).not.toContain(b.token);
    });

    test("derives sourceDir from the HTML realpath and protects the board with a capability token", async () => {
        const injected = join(root, "untrusted");
        const board = await publish(root, {sourceDir: injected, runId: "run-secure"});
        expect(board.sourceDir).toBe(root);

        expect((await runtime.fetch(request("GET", `/boards/${board.id}/`))).status).toBe(403);
        const page = await runtime.fetch(request(
            "GET",
            `/boards/${board.id}/?token=${encodeURIComponent(board.token)}`,
        ));
        expect(page.status).toBe(200);
        expect(await page.text()).toContain("round one");

        const progress = await runtime.fetch(request(
            "GET",
            `/boards/${board.id}/api/progress`,
            undefined,
            boardHeaders(board),
        ));
        expect(await progress.json()).toEqual({status: "serving", revision: 1});
    });

    test("reuses an exact active-board publication and rejects changed content", async () => {
        const html = boardHtml(root);
        const input = {
            html,
            runId: "run-repeat",
            revision: 1,
            labels: ["A", "B"],
            title: "Repeatable board",
            capabilityToken: "repeatable-board-token",
        };
        const firstResponse = await runtime.fetch(request("POST", "/api/boards", input));
        expect(firstResponse.status).toBe(200);
        const first = await firstResponse.json() as BoardPublication;

        const repeatedResponse = await runtime.fetch(request("POST", "/api/boards", input));
        expect(repeatedResponse.status).toBe(200);
        expect(await repeatedResponse.json()).toEqual(first);
        expect(runtime.counts()).toEqual({boards: 1, activeBoards: 1});

        writeFileSync(html, "<!doctype html><title>Changed</title>");
        const conflict = await runtime.fetch(request("POST", "/api/boards", input));
        expect(conflict.status).toBe(409);
        expect(await conflict.text()).toMatch(/active board/i);
    });

    test("runs regenerate, reload, stale-revision rejection, and submit in one board", async () => {
        const board = await publish(root, {runId: "run-roundtrip"});
        const regen = await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/feedback`,
            {
                runId: "run-roundtrip",
                revision: 1,
                action: "regenerate",
                preferred: "A",
                ratings: {A: 4},
                comments: {},
                overall: "More contrast",
            },
            boardHeaders(board),
        ));
        expect(regen.status).toBe(200);
        expect((await regen.json() as any).action).toBe("regenerate");
        expect(existsSync(join(root, "feedback-pending.json"))).toBe(true);

        const secondHtml = boardHtml(root, "design-board-v2.html", "round two");
        const reload = await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/reload`,
            {html: secondHtml, revision: 1},
            boardHeaders(board),
        ));
        expect(reload.status).toBe(200);
        expect(await reload.json()).toEqual({reloaded: true, revision: 2});
        const repeatedReload = await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/reload`,
            {html: secondHtml, revision: 1},
            boardHeaders(board),
        ));
        expect(repeatedReload.status).toBe(200);
        expect(await repeatedReload.json()).toEqual({reloaded: true, revision: 2});

        const stale = await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/feedback`,
            {
                runId: "run-roundtrip",
                revision: 1,
                action: "submit",
                preferred: "B",
                ratings: {B: 5},
                comments: {},
                overall: "Use B",
            },
            boardHeaders(board),
        ));
        expect(stale.status).toBe(409);
        expect(await stale.text()).toMatch(/revision/i);
        expect(existsSync(join(root, "feedback.json"))).toBe(false);

        const submit = await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/feedback`,
            {
                runId: "run-roundtrip",
                revision: 2,
                action: "submit",
                preferred: "B",
                ratings: {B: 5},
                comments: {},
                overall: "Use B",
            },
            boardHeaders(board),
        ));
        expect(submit.status).toBe(200);
        expect((await submit.json() as any).action).toBe("submitted");
        const final = JSON.parse(readFileSync(join(root, "feedback.json"), "utf8"));
        expect(final).toMatchObject({runId: "run-roundtrip", revision: 2, preferred: "B"});
    });

    test("rejects traversal, wrong origin, oversized bodies, and missing tokens", async () => {
        const board = await publish(root, {runId: "run-negative"});
        const outside = join(root, "..", `outside-${Date.now()}.html`);
        writeFileSync(outside, "outside");
        try {
            const traversal = await runtime.fetch(request(
                "POST",
                `/boards/${board.id}/api/reload`,
                {html: outside, revision: 1},
                boardHeaders(board),
            ));
            expect(traversal.status).toBe(403);

            const wrongOrigin = await runtime.fetch(request(
                "POST",
                `/boards/${board.id}/api/feedback`,
                {runId: "run-negative", revision: 1, action: "submit", preferred: "A", ratings: {}, comments: {}, overall: null},
                {...boardHeaders(board), Origin: "https://attacker.example"},
            ));
            expect(wrongOrigin.status).toBe(403);

            const noToken = await runtime.fetch(request(
                "POST",
                `/boards/${board.id}/api/feedback`,
                {runId: "run-negative", revision: 1, action: "submit", preferred: "A", ratings: {}, comments: {}, overall: null},
            ));
            expect(noToken.status).toBe(403);

            const oversized = await runtime.fetch(request(
                "POST",
                `/boards/${board.id}/api/feedback`,
                "x".repeat(5000),
                boardHeaders(board),
            ));
            expect(oversized.status).toBe(413);
        } finally {
            rmSync(outside, {force: true});
        }
    });

    test("enforces active-board capacity and protects shutdown with the control token", async () => {
        const {mkdirSync} = await import("node:fs");
        for (const name of ["a", "b", "c"]) {
            const dir = join(root, name);
            mkdirSync(dir);
            await publish(dir, {runId: `run-${name}`});
        }
        const extra = join(root, "extra");
        mkdirSync(extra);
        const full = await runtime.fetch(request("POST", "/api/boards", {
            html: boardHtml(extra), runId: "run-extra", revision: 1, labels: ["A"],
        }));
        expect(full.status).toBe(503);

        expect((await runtime.fetch(request("POST", "/shutdown"))).status).toBe(403);
        const active = await runtime.fetch(request(
            "POST",
            "/shutdown",
            undefined,
            {"x-parax-design-control": "control-token"},
        ));
        expect(active.status).toBe(409);
    });

    test("idle shutdown ignores progress polling but waits for active boards", async () => {
        let now = 0;
        let shutdowns = 0;
        runtime = createDesignDaemonRuntime({
            runtimeVersion: "test-version",
            controlToken: "control-token",
            maxBoards: 3,
            bodyLimitBytes: 4096,
            idleMs: 1000,
            /**
             * 返回测试时钟
             * @returns 当前时间
             */
            now: () => now,
            /**
             * 记录关闭请求
             */
            onShutdown: () => { shutdowns += 1; },
        });
        const board = await publish(root, {runId: "run-idle"});
        now = 1500;
        await runtime.fetch(request(
            "GET",
            `/boards/${board.id}/api/progress`,
            undefined,
            boardHeaders(board),
        ));
        expect(runtime.idleCheck()).toBe(false);
        expect(shutdowns).toBe(0);

        await runtime.fetch(request(
            "POST",
            `/boards/${board.id}/api/feedback`,
            {runId: "run-idle", revision: 1, action: "submit", preferred: "A", ratings: {}, comments: {}, overall: null},
            boardHeaders(board),
        ));
        now = 3000;
        expect(runtime.idleCheck()).toBe(true);
        expect(shutdowns).toBe(1);
    });
});
