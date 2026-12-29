/**
 * @fileoverview 验证设计命令首开看板并在原地址重载新内容
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";

import {PNG_1X1_RGBA_BASE64} from "./helpers/test-png-samples.ts";
import {createDesignDaemonRuntime} from "../lib/design/design-daemon.ts";
import {DESIGN_DAEMON_MARKER, writeDesignDaemonState} from "../lib/design/design-daemon-state.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const PNG = Buffer.from(PNG_1X1_RGBA_BASE64, "base64");
let root: string;
let designDir: string;
let images: string[];
let html: string;
let opened: string;
let env: Record<string, string | undefined>;
let server: ReturnType<typeof Bun.serve>;
let reloads: number;
let failure: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "parax-board-reload-"));
    const stateRoot = join(root, "state");
    const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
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
    opened = join(root, "opened.txt");
    writeFileSync(opened, "");
    const systemOpener = process.platform === "darwin" ? "open" : "xdg-open";
    const opener = join(bin, process.platform === "win32" ? "opened.ts" : systemOpener);
    writeFileSync(opener, `#!/usr/bin/env bun
/**
 * @fileoverview 记录打开地址时实际可读取的看板内容和命令退出结果
 */
import {appendFileSync} from "node:fs";
const url = process.argv.at(-1);
const html = await (await fetch(url)).text();
appendFileSync(process.env.TEST_OPENED, JSON.stringify({url, html}) + "\\n");
if (process.env.TEST_OPEN_HOLD) {
    appendFileSync(process.env.TEST_OPEN_HOLD, String(process.pid));
    await Bun.sleep(3_000);
}
if (process.env.TEST_OPEN_EXIT) {
    process.stderr.write("Browser launch refused by test fixture\\n");
    process.exit(5);
}
`, {mode: 0o755});
    if (process.platform === "win32") {
        const build = Bun.spawnSync([process.execPath, "build", "--compile", opener, "--outfile", join(bin, "cmd.exe")]);
        expect(build.exitCode, build.stderr.toString()).toBe(0);
    }
    env = {...process.env, HOME: join(root, "home"), TMPDIR: join(root, "tmp"), PARAX_STATE_ROOT: stateRoot,
        SLUG: "owner-repo", PARAX_PROJECT_SLUG: "owner-repo", PATH: `${bin}${delimiter}${process.env.PATH}`, TEST_OPENED: opened};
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
 * @param cli 设计命令入口
 */
async function run(args: string[], cli = CLI) {
    const child = Bun.spawn([process.execPath, cli, ...args], {cwd: root, env, stdout: "pipe", stderr: "pipe"});
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return {code, stdout, stderr};
}

/**
 * 核对发布回执中的看板编号、服务地址和来源目录
 * @param stdout 比较命令的标准输出
 */
function publication(stdout: string): {id: string; url: string} {
    const board = JSON.parse(stdout.trim().split("\n")[1]!);
    expect(board).toEqual({id: expect.stringMatching(/^b-\d{8}-\d{6}-[a-f0-9]{6}$/),
        url: `http://127.0.0.1:${server.port}/boards/${board.id}/`, sourceDir: realpathSync(designDir)});
    return board;
}

/**
 * 用 compare 发布本轮图片并保留准确返回值
 */
async function publish(): Promise<{id: string; url: string}> {
    const result = await run(["compare", "--images", images.join(","), "--output", html, "--serve"]);
    expect(result.code, result.stderr).toBe(0);
    const board = publication(result.stdout);
    const deadline = Date.now() + 2000;
    while (!readFileSync(opened, "utf8") && Date.now() < deadline) {
        await Bun.sleep(20);
    }
    const first = JSON.parse(readFileSync(opened, "utf8").trim());
    expect(first).toEqual({url: board.url, html: readFileSync(html, "utf8")});
    expect(first.html).toContain(`data:image/png;base64,${PNG_1X1_RGBA_BASE64}`);
    writeFileSync(opened, "");
    return board;
}

describe("design board reload CLI", () => {
    test("reloads new image bytes without reopening the browser", async () => {
        const board = await publish();
        const changed = Buffer.concat([PNG, Buffer.from("next round")]);
        writeFileSync(images[0]!, changed);
        const rendered = await run(["compare", "--images", images.join(","), "--output", html]);
        expect(rendered.code, rendered.stderr).toBe(0);
        const result = await run(["board", "reload", designDir, board.id]);
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout).toBe('{"reloaded":true}\n');
        expect(reloads).toBe(1);
        const served = await (await fetch(board.url)).text();
        expect(served).toContain(changed.toString("base64"));
        expect(readFileSync(opened, "utf8")).toBe("");
        expect(result.stderr).not.toContain("BROWSER_OPENED:");
    });

    test("attaches to the same-version daemon and publishes a new board without VERSION", async () => {
        const board = await publish();
        const cli = join(root, "bin", "parax-design.ts");
        copyFileSync(CLI, cli);
        copyFileSync(join(ROOT, "package.json"), join(root, "package.json"));
        symlinkSync(join(ROOT, "lib"), join(root, "lib"), "junction");
        const result = await run(["compare", "--images", images.join(","), "--output", html, "--serve"], cli);
        expect(result.code, result.stderr).toBe(0);
        expect(result.stderr).toContain("DAEMON_ATTACHED");
        expect(publication(result.stdout).id).not.toBe(board.id);
    });

    if (process.platform === "linux") {
        test("returns a manual URL while the Linux opener is still running", async () => {
            env.TEST_OPEN_HOLD = join(root, "opener.pid");
            const result = await run(["compare", "--images", images.join(","), "--output", html, "--serve"]);
            const pid = Number(readFileSync(env.TEST_OPEN_HOLD, "utf8"));
            try {
                expect(result.code, result.stderr).toBe(0);
                const board = publication(result.stdout);
                expect(process.kill(pid, 0)).toBe(true);
                expect(result.stderr).toContain(`Open this URL in your browser: ${board.url}`);
                expect(result.stderr).not.toContain("BROWSER_OPENED:");
            } finally {
                try {
                    process.kill(pid);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
                        throw error;
                    }
                }
            }
        });
    }

    test("retains the publication URL when the browser refuses to open", async () => {
        env.TEST_OPEN_EXIT = "5";
        const result = await run(["compare", "--images", images.join(","), "--output", html, "--serve"]);
        expect(result.code, result.stderr).toBe(0);
        const board = publication(result.stdout);
        expect(result.stderr).toContain(`Open this URL in your browser: ${board.url}`);
        expect(result.stderr).toContain("Browser launch refused by test fixture");
        expect(result.stderr).not.toContain("BROWSER_OPENED:");
    });

    test.each(["refused", "unconfirmed"])("does not open or retry when reload is %s", async (kind) => {
        const board = await publish();
        const pending = await fetch(`${board.url}api/feedback`, {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify({preferred: null, ratings: {A: 0, B: 0, C: 0}, comments: {}, overall: null, regenerated: true, regenerateAction: "different"}),
        });
        expect(pending.status).toBe(200);
        failure = kind;
        const result = await run(["board", "reload", designDir, board.id]);
        expect(result.code).not.toBe(0);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain(kind === "refused" ? "HTTP 403" : "JSON");
        expect(readFileSync(opened, "utf8")).toBe("");
        expect(reloads).toBe(1);
        expect(await (await fetch(`${board.url}api/progress`)).json()).toEqual({status: kind === "unconfirmed" ? "serving" : "regenerating"});
    });
});
