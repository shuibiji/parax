/**
 * @fileoverview 验证设计看板的目录替换、反馈、重新加载和空闲关闭
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, beforeEach, describe, expect, spyOn, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {clearPendingFeedback, readDesignFeedback} from "../lib/design/design-records.ts";
import {ensureDesignDaemon, stopDesignDaemon, type EnsuredDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {designDaemonPaths} from "../lib/design/design-daemon-state.ts";
import {isProcessAlive} from "../lib/platform/process.ts";
import {createDesignDaemonRuntime} from "../lib/design/design-daemon.ts";

let root = "";
let runtime: ReturnType<typeof createDesignDaemonRuntime>;

/**
 * 构建本地守护进程请求
 * @param method HTTP 方法
 * @param path 请求路径
 * @param body 请求正文
 * @param headers 请求头
 */
function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Request {
    return new Request(`http://127.0.0.1:43123${path}`, {
        method,
        headers: {"Content-Type": "application/json", ...headers},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
}

/**
 * 通过健康接口读取看板计数
 */
async function health() {
    const response = await runtime.fetch(request("GET", "/health"));
    expect(response.status).toBe(200);
    return response.json();
}

/**
 * 创建固定文件名的看板
 * @param screen 界面名称
 * @param text 页面正文
 */
function boardHtml(screen: string, text = "round one"): string {
    const directory = join(root, "projects", "owner-repo", "designs", `${screen}-20260908`);
    mkdirSync(directory, {recursive: true});
    const html = join(directory, "design-board.html");
    writeFileSync(html, `<!doctype html><title>Board</title><p>${text}</p>`);
    return html;
}

/**
 * 发布看板并检查成功响应的完整结构
 * @param html 页面路径
 */
async function publish(html: string): Promise<{id: string; url: string; sourceDir: string}> {
    const response = await runtime.fetch(request("POST", "/api/boards", {html}));
    expect(response.status, await response.clone().text()).toBe(200);
    const board = await response.json() as {id: string; url: string; sourceDir: string};
    expect(Object.keys(board).sort()).toEqual(["id", "sourceDir", "url"]);
    expect(board.id).toMatch(/^b-\d{8}-\d{6}-[a-z0-9]+$/);
    expect(board.url).toBe(`http://127.0.0.1:43123/boards/${board.id}/`);
    return board;
}

/**
 * 生成正式提交或重新生成的反馈
 * @param regenerated 是否重新生成
 */
function feedback(regenerated = false) {
    const common = {
        ratings: {A: 4, B: 3, C: 2},
        comments: {A: "Keep the spacing"},
        overall: "Increase contrast",
    };
    return regenerated ? {...common, preferred: null, regenerated: true, regenerateAction: "different"} as const
        : {...common, preferred: "A", regenerated: false} as const;
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-design-daemon-"));
    runtime = createDesignDaemonRuntime({runtimeVersion: "test-version", maxBoards: 3});
});

afterEach(() => {
    rmSync(root, {recursive: true, force: true});
});

test("starts the design daemon with the running Bun executable when Bun is missing from PATH", async () => {
    const path = process.env.PATH;
    let daemon: EnsuredDesignDaemon | undefined;
    try {
        process.env.PATH = root;
        daemon = await ensureDesignDaemon({
            stateRoot: root, slug: "owner-repo", runtimeRoot: join(import.meta.dir, ".."),
            runtimeVersion: "test-version",
        });
        expect(daemon.spawned).toBe(true);
        expect(await (await fetch(`http://127.0.0.1:${daemon.port}/health`)).json()).toMatchObject({ok: true, version: "test-version"});
    } finally {
        if (path === undefined) {
            delete process.env.PATH;
        } else {
            process.env.PATH = path;
        }
        if (daemon) {
            await stopDesignDaemon({daemon});
        }
    }
}, 15_000);

if (process.platform !== "win32") {
    test("keeps a live design daemon and its board when health times out", async () => {
        const options = {stateRoot: root, slug: "owner-repo", runtimeRoot: join(import.meta.dir, ".."), runtimeVersion: "test-version"};
        const daemon = await ensureDesignDaemon(options);
        try {
            const response = await fetch(`http://127.0.0.1:${daemon.port}/api/boards`, {
                method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({html: boardHtml("account")}),
            });
            const {url} = await response.json() as {url: string};
            process.kill(daemon.pid, "SIGSTOP");
            await expect(ensureDesignDaemon(options)).rejects.toThrow(new RegExp(`${daemon.pid}.*(timeout|timed out)`, "i"));
            process.kill(daemon.pid, "SIGCONT");
            expect(await (await fetch(url)).text()).toContain("round one");
        } finally {
            if (isProcessAlive(daemon.pid)) {
                process.kill(daemon.pid, "SIGCONT");
            }
            await stopDesignDaemon({daemon, force: true});
        }
    }, 15_000);
}

test("stops a failed starter, omits the supervised job and keeps its diagnostic", async () => {
    const {projectDir, stateFile} = designDaemonPaths(root, "owner-repo");
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", "parax-design.ts"), `/**
 * @fileoverview 写入无效状态后等待客户端终止进程
 */
import {writeFileSync} from "node:fs";
console.error("fixture startup failed");
writeFileSync(process.argv[process.argv.indexOf("--state-file") + 1], JSON.stringify({
    pid: process.pid, job: process.env.PARAX_SUPERVISED_JOB_ID,
}));
await Bun.sleep(10_000);
`);
    const previousJob = process.env.PARAX_SUPERVISED_JOB_ID;
    try {
        process.env.PARAX_SUPERVISED_JOB_ID = "fixture-job";
        await expect(ensureDesignDaemon({
            stateRoot: root, slug: "owner-repo", runtimeRoot: root, runtimeVersion: "test-version",
        })).rejects.toThrow(/invalid design daemon state: .*\nStartup log:\nfixture startup failed/);
    } finally {
        if (previousJob === undefined) {
            delete process.env.PARAX_SUPERVISED_JOB_ID;
        } else {
            process.env.PARAX_SUPERVISED_JOB_ID = previousJob;
        }
    }
    const {pid, job} = JSON.parse(readFileSync(stateFile, "utf8"));
    try {
        const deadline = Date.now() + 2_000;
        while (isProcessAlive(pid) && Date.now() < deadline) {
            await Bun.sleep(20);
        }
        expect(isProcessAlive(pid)).toBe(false);
        expect(job).toBeUndefined();
        expect(existsSync(join(projectDir, "design-daemon-startup.log"))).toBe(false);
    } finally {
        if (isProcessAlive(pid)) {
            process.kill(pid);
        }
    }
});

describe("design daemon endpoints", () => {
    test("hosts independent boards and derives sourceDir from the HTML realpath", async () => {
        const html = boardHtml("dashboard");
        const linked = join(root, "linked.html");
        symlinkSync(html, linked);
        const first = await publish(linked);
        const second = await publish(boardHtml("settings"));
        expect(first.sourceDir).toBe(join(root, "projects", "owner-repo", "designs", "dashboard-20260908"));
        expect(second.sourceDir).toBe(join(root, "projects", "owner-repo", "designs", "settings-20260908"));
        expect(second.id).not.toBe(first.id);
        expect(await health()).toMatchObject({ok: true, version: "test-version", boards: 2, activeBoards: 2});
        for (const {id} of [first, second]) {
            const progress = await runtime.fetch(request("GET", `/boards/${id}/api/progress`));
            expect(progress.status).toBe(200);
            expect(await progress.json()).toEqual({status: "serving"});
        }
        const bare = await runtime.fetch(request("GET", `/boards/${first.id}`));
        expect(bare.status).toBe(301);
        expect(bare.headers.get("Location")).toBe(`/boards/${first.id}/`);
        const page = await runtime.fetch(request("GET", `/boards/${first.id}/`));
        expect(await page.text()).toContain("round one");
    });

    test("replaces both active and done boards in the same directory", async () => {
        const html = boardHtml("dashboard");
        const first = await publish(html);
        const second = await publish(html);
        expect(second.id).not.toBe(first.id);
        expect(await health()).toMatchObject({boards: 1, activeBoards: 1});
        const submitted = await runtime.fetch(request("POST", `/boards/${second.id}/api/feedback`, feedback()));
        expect(submitted.status).toBe(200);
        const third = await publish(html);
        expect(third.id).not.toBe(second.id);
        for (const old of [first, second]) {
            for (const suffix of ["/", "/api/progress", "/api/feedback", "/api/reload"]) {
                const method = suffix === "/" || suffix === "/api/progress" ? "GET" : "POST";
                const response = await runtime.fetch(request(method, `/boards/${old.id}${suffix}`, method === "POST" ? {} : undefined));
                expect(response.status).toBe(404);
            }
        }
        expect(await health()).toMatchObject({boards: 1, activeBoards: 1});
    });

    test("keeps the hosted HTML when a publication cannot read its input", async () => {
        const html = boardHtml("dashboard");
        const board = await publish(html);
        rmSync(html);
        const failed = await runtime.fetch(request("POST", "/api/boards", {html}));
        expect(failed.status).toBe(400);
        const page = await runtime.fetch(request("GET", `/boards/${board.id}/`));
        expect(page.status).toBe(200);
        expect(await page.text()).toContain("round one");
        expect(await health()).toMatchObject({boards: 1, activeBoards: 1});
    });

    test("subtracts same-directory active boards before checking capacity", async () => {
        const html = boardHtml("dashboard");
        await publish(html);
        const settings = await publish(boardHtml("settings"));
        const account = await publish(boardHtml("account"));
        await publish(html);
        const rejected = await runtime.fetch(request("POST", "/api/boards", {html: boardHtml("extra")}));
        expect(rejected.status).toBe(503);
        expect(await health()).toMatchObject({boards: 3, activeBoards: 3});
        for (const board of [settings, account]) {
            expect((await runtime.fetch(request("GET", `/boards/${board.id}/`))).status).toBe(200);
        }
    });

    test("evicts the least recently used completed board when another directory needs capacity", async () => {
        let now = 0;
        runtime = createDesignDaemonRuntime({
            runtimeVersion: "test-version",
            maxBoards: 3,
            /**
             * 返回测试时钟
             */
            now: () => now,
        });
        const first = await publish(boardHtml("first"));
        expect((await runtime.fetch(request("POST", `/boards/${first.id}/api/feedback`, feedback()))).status).toBe(200);
        now = 10;
        const second = await publish(boardHtml("second"));
        expect((await runtime.fetch(request("POST", `/boards/${second.id}/api/feedback`, feedback()))).status).toBe(200);
        const active = await publish(boardHtml("active"));
        now = 20;
        await runtime.fetch(request("GET", `/boards/${first.id}/`));
        now = 30;
        await publish(boardHtml("fourth"));
        expect((await runtime.fetch(request("GET", `/boards/${second.id}/`))).status).toBe(404);
        expect((await runtime.fetch(request("GET", `/boards/${first.id}/`))).status).toBe(200);
        expect((await runtime.fetch(request("GET", `/boards/${active.id}/`))).status).toBe(200);
        expect(await health()).toMatchObject({boards: 3, activeBoards: 2});
    });

    test("regenerates and reloads the same board before final submission", async () => {
        const html = boardHtml("dashboard");
        const board = await publish(html);
        const pending = await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, feedback(true)));
        expect(await pending.json()).toEqual({received: true, action: "regenerate"});
        const storedPending = readDesignFeedback(board.sourceDir, board.id)!;
        expect(storedPending).toEqual({...feedback(true), boardId: board.id, publishedAt: expect.any(String)});
        expect(clearPendingFeedback(board.sourceDir, board.id)).toBe(true);
        boardHtml("dashboard", "round two");
        const reloaded = await runtime.fetch(request("POST", `/boards/${board.id}/api/reload`, {html}));
        expect(await reloaded.json()).toEqual({reloaded: true});
        expect(await (await runtime.fetch(request("GET", `/boards/${board.id}/api/progress`))).json()).toEqual({status: "serving"});
        expect(await (await runtime.fetch(request("GET", `/boards/${board.id}/`))).text()).toContain("round two");
        const submitted = await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, feedback()));
        expect(await submitted.json()).toEqual({received: true, action: "submitted"});
        expect(readDesignFeedback(board.sourceDir, board.id))
            .toEqual({...feedback(), boardId: board.id, publishedAt: storedPending.publishedAt});
        expect(await health()).toMatchObject({boards: 1, activeBoards: 0});
    });

    test.each([[false, false], [true, false], [false, true], [true, true]])(
        "rejects done-board feedback (regenerated=%s, delayed=%s)",
        async (regenerated, delayed) => {
            const board = await publish(boardHtml("dashboard"));
            const other = await publish(boardHtml("settings"));
            const endpoint = `/boards/${board.id}/api/feedback`;
            expect((await runtime.fetch(request("POST", endpoint, feedback(true)))).status).toBe(200);
            const later = {...feedback(regenerated), overall: "Use the later request"};
            let finishBody: (() => void) | undefined;
            let pending: Promise<Response> | undefined;
            if (delayed) {
                let bodyStarted!: () => void;
                const ready = new Promise<void>((resolve) => {
                    bodyStarted = resolve;
                });
                const wait = new Promise<void>((resolve) => {
                    finishBody = resolve;
                });
                const incoming = request("POST", endpoint);
                /**
                 * 等最终选择保存后再返回先到达的请求体
                 */
                spyOn(incoming, "text").mockImplementation(async () => {
                    bodyStarted();
                    await wait;
                    return JSON.stringify(later);
                });
                pending = runtime.fetch(incoming);
                await ready;
            }
            const submitted = await runtime.fetch(request("POST", endpoint, feedback()));
            expect(await submitted.json()).toEqual({received: true, action: "submitted"});
            const rows = () => projectRows(join(root, "projects/owner-repo"),
                "SELECT kind, meta_json FROM parax_designs WHERE board_id = ? ORDER BY kind", board.id);
            const saved = rows();
            expect(saved.map((row) => row.kind)).toEqual(["feedback", "feedback-pending"]);
            finishBody?.();
            const rejected = await (pending ?? runtime.fetch(request("POST", endpoint, later)));
            expect(rejected.status).toBe(409);
            expect(await rejected.json()).toEqual({error: "This Board has already received a final choice."});
            expect(rows()).toEqual(saved);
            const progress = await runtime.fetch(request("GET", `/boards/${board.id}/api/progress`));
            expect(await progress.json()).toEqual({status: "done"});
            expect((await runtime.fetch(request("POST", `/boards/${other.id}/api/feedback`, feedback(true)))).status).toBe(200);
            expect(await health()).toMatchObject({boards: 2, activeBoards: 1});
        },
    );

    test("requires a new board after final submission and ignores the old final feedback", async () => {
        const html = boardHtml("dashboard");
        const board = await publish(html);
        const endpoint = `/boards/${board.id}/api/feedback`;
        expect((await runtime.fetch(request("POST", endpoint, feedback()))).status).toBe(200);
        boardHtml("dashboard", "updated after submission");
        const reloaded = await runtime.fetch(request("POST", `/boards/${board.id}/api/reload`, {html}));
        expect(reloaded.status).toBe(409);
        const page = await runtime.fetch(request("GET", `/boards/${board.id}/`));
        expect(await page.text()).toContain("round one");
        expect(await health()).toMatchObject({boards: 1, activeBoards: 0});
        const current = await publish(html);
        expect(current.id).not.toBe(board.id);
        expect(readDesignFeedback(current.sourceDir, current.id)).toBeNull();
        const pending = await runtime.fetch(request("POST", `/boards/${current.id}/api/feedback`, feedback(true)));
        expect(pending.status).toBe(200);
        expect(readDesignFeedback(current.sourceDir, current.id)).toMatchObject({boardId: current.id, regenerated: true});
        expect(readDesignFeedback(board.sourceDir, board.id)?.preferred).toBe("A");
    });

    test.each(["feedback", "reload"])("rejects an expired %s request after waiting for its body", async (action) => {
        const html = boardHtml("dashboard");
        const old = await publish(html);
        let finish!: () => void;
        let started!: () => void;
        const ready = new Promise<void>((resolve) => { started = resolve; });
        const wait = new Promise<void>((resolve) => { finish = resolve; });
        const delayed = request("POST", `/boards/${old.id}/api/${action}`);
        /**
         * 等新看板发布后再返回旧看板的请求体
         */
        spyOn(delayed, "text").mockImplementation(async () => {
            started();
            await wait;
            return JSON.stringify(action === "feedback" ? feedback() : {html});
        });
        const stale = runtime.fetch(delayed);
        await ready;
        const current = await publish(html);
        finish();
        expect((await stale).status).toBe(404);
        expect(readDesignFeedback(old.sourceDir, old.id)).toBeNull();
        expect(await (await runtime.fetch(request("GET", `/boards/${current.id}/api/progress`))).json()).toEqual({status: "serving"});
    });

    test("preserves complete multiline feedback through storage and strict readback", async () => {
        const board = await publish(boardHtml("dashboard"));
        const text = "Keep the navigation labels and explain the empty state.\n".repeat(600);
        const submitted = {
            preferred: null,
            ratings: {A: 4, B: 3, C: 2},
            comments: {A: text, B: text, C: text},
            overall: text,
            regenerated: true as const,
            regenerateAction: text,
        };
        const response = await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, submitted));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({received: true, action: "regenerate"});
        const stored = readDesignFeedback(board.sourceDir, board.id);
        expect(stored).toEqual({...submitted, boardId: board.id, publishedAt: expect.any(String)});
    });

    test("requires a preferred variant for submit but not for regeneration", async () => {
        const board = await publish(boardHtml("dashboard"));
        const missing = await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, {...feedback(), preferred: null}));
        expect(missing.status).toBe(400);
        expect(readDesignFeedback(board.sourceDir, board.id)).toBeNull();
        const regen = await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, feedback(true)));
        expect(regen.status).toBe(200);
    });

    test("rejects outside reload paths and cross-origin requests", async () => {
        const board = await publish(boardHtml("dashboard"));
        const outside = boardHtml("settings");
        expect((await runtime.fetch(request("POST", `/boards/${board.id}/api/reload`, {html: outside}))).status).toBe(403);
        expect((await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, feedback(), {Origin: "https://other.example"}))).status).toBe(403);
        expect(readDesignFeedback(board.sourceDir, board.id)).toBeNull();
    });

    test("refuses normal shutdown with active boards and permits it after submit", async () => {
        const board = await publish(boardHtml("dashboard"));
        expect((await runtime.fetch(request("POST", "/shutdown"))).status).toBe(409);
        expect((await runtime.fetch(request("POST", `/boards/${board.id}/api/feedback`, feedback()))).status).toBe(200);
        expect((await runtime.fetch(request("POST", "/shutdown"))).status).toBe(200);
    });

    test("closes at 28 idle hours after a single four-hour grace period for active boards", async () => {
        let now = 0;
        let shutdowns = 0;
        runtime = createDesignDaemonRuntime({
            runtimeVersion: "test-version",
            /**
             * 返回测试时钟
             */
            now: () => now,
            /**
             * 记录关闭次数
             */
            onShutdown: () => { shutdowns += 1; },
        });
        const board = await publish(boardHtml("dashboard"));
        for (const hour of [24, 25, 26, 27]) {
            now = hour * 60 * 60 * 1000;
            await runtime.fetch(request("GET", `/boards/${board.id}/api/progress`));
            expect(runtime.idleCheck()).toBe(false);
        }
        now = 28 * 60 * 60 * 1000;
        expect(runtime.idleCheck()).toBe(true);
        expect(runtime.idleCheck()).toBe(false);
        expect(shutdowns).toBe(1);
    });

    test.each(["publish", "feedback", "reload"])("successful %s restarts idle time and the four-hour grace period", async (action) => {
        const hour = 60 * 60 * 1000;
        let now = 0;
        runtime = createDesignDaemonRuntime({
            runtimeVersion: "test-version",
            /**
             * 返回测试时钟
             */
            now: () => now,
        });
        const html = boardHtml("dashboard");
        let board = await publish(html);
        for (const age of [24, 25, 26, 27]) {
            now = age * hour;
            expect(runtime.idleCheck()).toBe(false);
        }
        now += 1;
        if (action === "publish") {
            board = await publish(html);
        } else {
            const payload = action === "feedback" ? feedback(true) : {html};
            const response = await runtime.fetch(request("POST", `/boards/${board.id}/api/${action}`, payload));
            expect(response.status).toBe(200);
        }
        now = 28 * hour;
        expect(runtime.idleCheck()).toBe(false);
        for (const age of [51, 52, 53, 54]) {
            now = age * hour + 1;
            expect((await runtime.fetch(request("GET", `/boards/${board.id}/`))).status).toBe(200);
            expect((await runtime.fetch(request("GET", `/boards/${board.id}/api/progress`))).status).toBe(200);
            expect(runtime.idleCheck()).toBe(false);
        }
        now = 55 * hour + 1;
        expect(runtime.idleCheck()).toBe(true);
    });

    test("closes after 24 idle hours with no active boards", () => {
        let now = 0;
        runtime = createDesignDaemonRuntime({
            runtimeVersion: "test-version",
            /**
             * 返回测试时钟
             */
            now: () => now,
        });
        now = 24 * 60 * 60 * 1000 - 1;
        expect(runtime.idleCheck()).toBe(false);
        now += 1;
        expect(runtime.idleCheck()).toBe(true);
    });
});
