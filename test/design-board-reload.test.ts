/**
 * @fileoverview 验证设计命令重新加载原看板后按需打开准确地址
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {parseDesignArgv} from "../bin/parax-design.ts";
import {createDesignDaemonRuntime} from "../lib/design/design-daemon.ts";
import {DESIGN_DAEMON_MARKER, writeDesignDaemonState} from "../lib/design/design-daemon-state.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==", "base64");
let root: string;
let designDir: string;
let images: string[];
let html: string;
let opened: string;
let opener: string;
let env: Record<string, string | undefined>;
let server: ReturnType<typeof Bun.serve>;
let reloads: number;
let failure: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-board-reload-"));
    const stateRoot = join(root, "state");
    const version = readFileSync(join(ROOT, "VERSION"), "utf8").trim();
    designDir = join(stateRoot, "projects", "owner-repo", "designs", "checkout-20260910");
    mkdirSync(designDir, {recursive: true});
    images = ["A", "B", "C"].map((label) => {
        const path = join(designDir, `variant-${label}.png`);
        writeFileSync(path, PNG);
        return path;
    });
    html = join(designDir, "design-board.html");
    const bin = join(root, "bin");
    mkdirSync(bin);
    mkdirSync(join(root, "home"));
    mkdirSync(join(root, "tmp"));
    symlinkSync(process.execPath, join(bin, "bun"));
    opened = join(root, "opened.txt");
    writeFileSync(opened, "");
    opener = join(bin, process.platform === "darwin" ? "open" : "xdg-open");
    writeFileSync(opener, `#!/usr/bin/env bun
/**
 * @fileoverview 记录打开地址时实际可读取的看板内容和命令退出结果
 */
import {appendFileSync} from "node:fs";
const url = process.argv[2];
const html = await (await fetch(url)).text();
appendFileSync(process.env.TEST_OPENED, JSON.stringify({url, html}) + "\\n");
if (process.env.TEST_OPEN_EXIT) {
    process.stderr.write("Browser launch refused by test fixture\\n");
    process.exit(5);
}
`, {mode: 0o755});
    env = {...process.env, HOME: join(root, "home"), TMPDIR: join(root, "tmp"), PARAX_STATE_ROOT: stateRoot,
        SLUG: "owner-repo", PARAX_PROJECT_SLUG: "owner-repo", PATH: `${bin}:${process.env.PATH}`, TEST_OPENED: opened};
    reloads = 0;
    failure = "";
    const runtime = createDesignDaemonRuntime({runtimeVersion: version});
    server = Bun.serve({
        hostname: "127.0.0.1", port: 0,
        /**
         * 在真实重新加载入口模拟明确拒绝和未确认的响应
         * @param request 当前 HTTP 请求
         */
        async fetch(request) {
            if (new URL(request.url).pathname.endsWith("/api/reload")) {
                reloads++;
                if (failure === "refused") {
                    return Response.json({error: "Reload refused"}, {status: 403});
                }
                if (failure === "unconfirmed") {
                    await runtime.fetch(request);
                    return new Response("{", {headers: {"Content-Type": "application/json"}});
                }
            }
            return runtime.fetch(request);
        },
    });
    writeDesignDaemonState(join(stateRoot, "projects", "owner-repo", "design.json"), {
        pid: process.pid, port: server.port!, startedAt: new Date().toISOString(), version, serverPath: CLI, cmdlineMarker: DESIGN_DAEMON_MARKER,
    });
});

afterEach(() => {
    server?.stop(true);
    rmSync(root, {recursive: true, force: true});
});

/**
 * 通过隔离环境运行真实设计命令
 * @param args 命令参数
 */
async function run(args: string[]) {
    const child = Bun.spawn([process.execPath, CLI, ...args], {cwd: root, env, stdout: "pipe", stderr: "pipe"});
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return {code, stdout, stderr};
}

/**
 * 用 compare 发布本轮图片并保留准确返回值
 */
async function publish(): Promise<{id: string; url: string}> {
    const result = await run(["compare", "--images", images.join(","), "--output", html, "--serve"]);
    expect(result.code, result.stderr).toBe(0);
    const board = JSON.parse(result.stdout.trim().split("\n")[1]!);
    const deadline = Date.now() + 2000;
    while (!readFileSync(opened, "utf8") && Date.now() < deadline) {
        await Bun.sleep(20);
    }
    expect(JSON.parse(readFileSync(opened, "utf8").trim()).url).toBe(board.url);
    writeFileSync(opened, "");
    return board;
}

describe("design board reload CLI", () => {
    test("parses only the optional open URL after the exact reload arguments", () => {
        const args = ["board", "reload", "/designs/checkout-20260910", "b-20260910-120000-abcdef"];
        expect(parseDesignArgv(args).ok).toBe(true);
        expect(parseDesignArgv([...args, "--open", "http://127.0.0.1:4321/boards/b-20260910-120000-abcdef/"])).toMatchObject({ok: true});
        for (const tail of [["--open"], ["--open", ""], ["--unknown", "url"], ["--open", "url", "extra"]]) {
            expect(parseDesignArgv([...args, ...tail]).ok).toBe(false);
        }
    });

    test.each([false, true])("reloads new image bytes and opens only when explicitly requested: %s", async (open) => {
        const board = await publish();
        const changed = Buffer.concat([PNG, Buffer.from("next round")]);
        writeFileSync(images[0]!, changed);
        const rendered = await run(["compare", "--images", images.join(","), "--output", html]);
        expect(rendered.code, rendered.stderr).toBe(0);
        const result = await run(["board", "reload", designDir, board.id, ...(open ? ["--open", board.url] : [])]);
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toBe('{"reloaded":true}\n');
        expect(reloads).toBe(1);
        const served = await (await fetch(board.url)).text();
        expect(served).toContain(changed.toString("base64"));
        expect(readFileSync(opened, "utf8")).toBe(open ? `${JSON.stringify({url: board.url, html: served})}\n` : "");
        expect(result.stderr.includes("BROWSER_OPENED:")).toBe(open);
    });

    test.each(["exit", "missing"])("retains reload success and reports the exact URL when the browser fails: %s", async (kind) => {
        const board = await publish();
        if (kind === "missing") {
            rmSync(opener);
            env.PATH = join(root, "bin");
        } else {
            env.TEST_OPEN_EXIT = "5";
        }
        const result = await run(["board", "reload", designDir, board.id, "--open", board.url]);
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toBe('{"reloaded":true}\n');
        expect(result.stderr).toContain(board.url);
        expect(result.stderr).toMatch(kind === "missing" ? /ENOENT|Executable not found/ : /Browser launch refused by test fixture/);
        expect(result.stderr).not.toContain("BROWSER_OPENED:");
        expect(reloads).toBe(1);
    });

    test.each(["refused", "unconfirmed"])("does not open or retry when reload is %s", async (kind) => {
        const board = await publish();
        const pending = await fetch(`${board.url}api/feedback`, {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify({preferred: null, ratings: {A: 0, B: 0, C: 0}, comments: {}, overall: null, regenerated: true, regenerateAction: "different"}),
        });
        expect(pending.status).toBe(200);
        failure = kind;
        const result = await run(["board", "reload", designDir, board.id, "--open", board.url]);
        expect(result.code).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain(kind === "refused" ? "HTTP 403" : "JSON");
        expect(readFileSync(opened, "utf8")).toBe("");
        expect(reloads).toBe(1);
        expect(await (await fetch(`${board.url}api/progress`)).json()).toEqual({status: kind === "unconfirmed" ? "serving" : "regenerating"});
    });
});
