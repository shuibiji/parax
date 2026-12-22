/**
 * @fileoverview 验证浏览器命令解析、能力探测和真实守护进程调用
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {chromium} from "playwright";

import {BROWSER_COMMANDS, parseBrowserArgv} from "../bin/parax-browser.ts";
import {stopBrowserDaemon} from "../lib/browser/browser-daemon-client.ts";
import {
    BROWSER_DAEMON_MARKER,
    acquireBrowserProfileLock,
    browserPaths,
    readBrowserState,
    verifyBrowserProcessIdentity,
    writeBrowserState,
} from "../lib/browser/browser-state.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-browser.ts");
const roots: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];
const executablePath = [
    process.env.PARAX_TEST_BROWSER_EXECUTABLE,
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate): candidate is string => typeof candidate === "string" && existsSync(candidate));

interface CliFixture {
    root: string;
    repo: string;
    stateRoot: string;
    env: Record<string, string>;
}

/**
 * 创建隔离的浏览器 CLI 夹具
 * @returns 夹具路径和环境变量
 */
function fixture(): CliFixture {
    const root = mkdtempSync(join(tmpdir(), "p-br-"));
    roots.push(root);
    const home = join(root, "home");
    const repo = join(root, "repo");
    const stateRoot = join(root, "state");
    mkdirSync(repo);
    return {
        root,
        repo,
        stateRoot,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_PROJECT_SLUG: "owner-repo",
            PARAX_BROWSER_REPO_ROOT: repo,
            PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-browser-test-chromium",
            PARAX_BROWSER_VALUE_AUTHORIZED: "1",
        },
    };
}

/**
 * 执行浏览器 CLI 子进程
 * @param fx 浏览器 CLI 夹具
 * @param args 命令参数
 * @returns 子进程状态和输出
 */
async function run(fx: CliFixture, args: string[]): Promise<{status: number; stdout: string; stderr: string}> {
    const child = Bun.spawn([process.execPath, CLI, ...args], {
        cwd: fx.repo,
        env: fx.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    const [status, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
    ]);
    return {status, stdout, stderr};
}

/**
 * 执行浏览器 CLI 并解析成功的 JSON 输出
 * @param fx 浏览器 CLI 夹具
 * @param args 命令参数
 * @returns 解析后的 JSON 对象
 */
async function runJson(fx: CliFixture, args: string[]): Promise<Record<string, unknown>> {
    const result = await run(fx, args);
    expect(result.status, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stderr, args.join(" ")).toBe("");
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

/**
 * 读取命令响应中的结果对象
 * @param value 命令响应
 * @returns 结果对象
 */
function result(value: Record<string, unknown>): Record<string, unknown> {
    return value.result as Record<string, unknown>;
}

/**
 * 断言网页数据带有不可信内容边界
 * @param value 待检查值
 * @param content 预期正文
 */
function expectUntrusted(value: unknown, content: string): void {
    expect(typeof value).toBe("string");
    expect(value as string).toContain("═══ BEGIN UNTRUSTED WEB CONTENT ═══");
    expect(value as string).toContain(content);
    expect(value as string).toEndWith("═══ END UNTRUSTED WEB CONTENT ═══");
}

afterEach(async () => {
    for (const server of servers.splice(0)) {
        server.stop(true);
    }
    for (const root of roots) {
        const state = readBrowserState(browserPaths(join(root, "state"), "owner-repo").daemonFile);
        if (state && verifyBrowserProcessIdentity(state.pid, state.commandMarker)) {
            await stopBrowserDaemon(state, true).catch(() => {
                try {
                    process.kill(state.pid, "SIGKILL");
                } catch {
                    // 进程已经结束时无需补救
                }
            });
        }
    }
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

const VALID: Record<(typeof BROWSER_COMMANDS)[number], string[]> = {
    open: ["https://example.test"],
    goto: ["http://127.0.0.1:3000/design"],
    back: [],
    forward: [],
    reload: [],
    "load-html": ["preview.html"],
    text: [],
    html: [],
    links: [],
    forms: [],
    snapshot: [],
    accessibility: [],
    css: ["@e1", "color"],
    attrs: ["@e1"],
    is: ["@e1"],
    js: ["document.title"],
    click: ["@e1"],
    fill: ["@e1", "value"],
    select: ["@e1", "option-a"],
    hover: ["@e1"],
    type: ["@e1", "typed value"],
    press: ["Enter"],
    scroll: ["0", "500"],
    wait: ["250"],
    console: [],
    network: [],
    cookies: [],
    storage: ["--area", "local"],
    perf: [],
    dialog: [],
    viewport: ["1024", "768"],
    screenshot: ["audit/page.png", "--full-page"],
    responsive: ["audit/responsive", "--widths", "375,768,1024,1440"],
    tabs: [],
    "tab-new": ["https://example.test/reference"],
    "tab-select": ["tab-2"],
    "tab-close": ["tab-2"],
    cookie: ["theme=dark"],
    "cookie-import": ["cookies.json"],
    header: ["accept-language", "en-US"],
    useragent: ["ParaxBrowser/1.0"],
    upload: ["@e1", "fixture.png"],
    download: ["https://example.test/export", "audit/export.zip"],
    "dialog-accept": ["confirmed"],
    "dialog-dismiss": [],
    handoff: ["Complete sign-in, then return here"],
    resume: [],
    state: [],
    status: [],
    restart: ["--headed", "--executable-path", "/usr/bin/google-chrome", "--profile", "/tmp/parax-browser-profile"],
    stop: ["--force"],
    "daemon-run": ["--marker", "parax-browser-daemon", "--headed", "--executable-path", "/usr/bin/google-chrome"],
};

describe("browser CLI parser", () => {
    test("has one strict valid invocation for every retained command", () => {
        expect(Object.keys(VALID).sort()).toEqual([...BROWSER_COMMANDS].sort());
        for (const command of BROWSER_COMMANDS) {
            expect(parseBrowserArgv([command, ...VALID[command]]), command).toMatchObject({ok: true, command});
        }
        expect(parseBrowserArgv(["remote-session"])).toEqual({ok: false, error: "Unknown browser command: remote-session"});
    });

    test("maps file, element, navigation, and launch arguments to typed requests", () => {
        expect(parseBrowserArgv(["upload", "@e4", "fixture.png"])).toMatchObject({
            ok: true,
            request: {command: "upload", target: "@e4", path: "fixture.png"},
        });
        expect(parseBrowserArgv(["download", "https://example.test/a", "audit/a.zip"])).toMatchObject({
            ok: true,
            request: {command: "download", url: "https://example.test/a", path: "audit/a.zip"},
        });
        expect(parseBrowserArgv(["responsive", "audit/out", "--widths", "375,768"])).toMatchObject({
            ok: true,
            request: {command: "responsive", path: "audit/out", widths: [375, 768]},
        });
        expect(parseBrowserArgv(["handoff", "Complete sign-in, then return here"])).toMatchObject({
            ok: true,
            request: {command: "handoff", message: "Complete sign-in, then return here"},
        });
        expect(parseBrowserArgv(["restart", "--headed", "--executable-path", "/usr/bin/google-chrome", "--profile", "/tmp/profile"])).toMatchObject({
            ok: true,
            command: "restart",
            launch: {headless: false, executablePath: "/usr/bin/google-chrome", profileDir: "/tmp/profile"},
        });
    });

    test("preserves empty and flag-shaped positional values", () => {
        expect(parseBrowserArgv(["css", "#box", "--headed", "color"])).toMatchObject({
            ok: true, launch: {headless: false}, request: {target: "#box", property: "color"},
        });
        expect(parseBrowserArgv(["css", "#box", "--headed", "--profile", "/tmp/profile"])).toMatchObject({
            ok: true, launch: {profileDir: "/tmp/profile"}, request: {target: "#box", property: "--headed"},
        });
        for (const [argv, fields] of [
            [["fill", "@e1", ""], {value: ""}], [["cookie", "name="], {value: ""}],
            [["dialog-accept", ""], {value: ""}], [["fill", "@e1", "--literal"], {value: "--literal"}],
            [["css", "main", "--fg"], {property: "--fg"}], [["css", "main", "--clear"], {property: "--clear"}], [["fill", "@e1", "--", "--headed"], {value: "--headed"}],
        ] as const) {
            expect(parseBrowserArgv(argv)).toMatchObject({ok: true, request: fields});
        }
    });

    test("rejects missing values, extra positionals, unknown flags, and direct value authorization", () => {
        for (const argv of [
            ["goto"],
            ["fill", "@e1"],
            ["css", "@e1"],
            ["viewport", "1024"],
            ["upload", "@e1"],
            ["download", "https://example.test/a"],
            ["tabs", "extra"],
            ["click", "@e1", "extra"],
            ["goto", "https://example.test", "--unknown"],
            ["cookies", "--authorized", "true"],
        ]) {
            expect(parseBrowserArgv(argv), argv.join(" ")).toMatchObject({ok: false});
        }
    });
});

describe("browser CLI subprocess", () => {
    test("status is structured JSON and never starts a daemon", () => {
        const fx = fixture();
        const result = spawnSync(process.execPath, [CLI, "status"], {
            cwd: fx.repo,
            encoding: "utf8",
            env: fx.env,
        });
        expect(result.status, String(result.stderr)).toBe(0);
        expect(JSON.parse(String(result.stdout))).toEqual({
            ok: true,
            running: false,
            slug: "owner-repo",
            available: false,
            reason: "Playwright Chromium is not installed or could not be launched",
        });
        expect(existsSync(browserPaths(fx.stateRoot, "owner-repo").daemonFile)).toBe(false);
    });

    test("reports an unavailable capability before starting a daemon", async () => {
        const fx = fixture();
        const result = await run(fx, ["goto", "https://example.test"]);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            "Playwright Chromium is not installed or could not be launched. "
            + "Run parax setup to install Playwright Chromium.",
        );
        expect(result.stderr).not.toContain("browserType.launch");
        expect(existsSync(browserPaths(fx.stateRoot, "owner-repo").daemonFile)).toBe(false);
    });

    test("derives the project slug when both environment overrides are empty", async () => {
        const fx = fixture();
        fx.env.PARAX_PROJECT_SLUG = "";
        fx.env.SLUG = "";
        expect((await runJson(fx, ["status"])).slug).toEqual(expect.stringMatching(/.+/));
    });

    test.skipIf(!executablePath)("cold starts public commands and restarts with the normalized executable", async () => {
        const fx = fixture();
        fx.env.PARAX_BROWSER_EXECUTABLE_PATH = executablePath!;
        const path = browserPaths(fx.stateRoot, "owner-repo").daemonFile;
        expect((await run(fx, ["state"])).stderr).toContain("No active browser daemon");
        expect(existsSync(path)).toBe(false);
        expect(result(await runJson(fx, ["js", "1 + 1"]))).toEqual({value: 2});
        const previous = readBrowserState(path)!;
        symlinkSync(dirname(executablePath!), join(fx.repo, "tools"), "junction");
        const relativeExecutable = join("tools", basename(executablePath!));
        const restarted = await runJson(fx, ["restart", "--headed", "--executable-path", `${relativeExecutable} `]);
        expect(restarted.restarted).toBe(true);
        expect(restarted.pid).not.toBe(previous.pid);
        fx.env.PARAX_BROWSER_EXECUTABLE_PATH = relativeExecutable;
        expect(result(await runJson(fx, ["state"]))).toMatchObject({url: "about:blank"});
        await runJson(fx, ["stop"]);
        expect(existsSync(path)).toBe(false);
        expect(result(await runJson(fx, ["cookies"]))).toEqual({cookies: []});
    }, 30_000);

    test.skipIf(!executablePath)("releases the managed Profile when daemon state publication fails", async () => {
        const fx = fixture();
        const profile = join(fx.root, "explicit-profile");
        fx.env.PARAX_CHROMIUM_PROFILE = profile;
        const paths = browserPaths(fx.stateRoot, "owner-repo", profile);
        const old = {version: 1 as const, slug: "owner-repo", pid: process.pid, port: 4321,
            startedAt: new Date().toISOString(), runtimeVersion: "1", commandMarker: BROWSER_DAEMON_MARKER,
            controlToken: "local-test-publication"};
        writeBrowserState(paths.daemonFile, old);
        const failure = await run(fx, ["daemon-run", "--marker", BROWSER_DAEMON_MARKER, "--executable-path", executablePath!]);
        expect(failure.status).toBe(1);
        expect(failure.stderr).toContain("identity conflicts");
        expect(readBrowserState(paths.daemonFile)).toEqual(old);
        expect(existsSync(profile)).toBe(true);
        expect(existsSync(paths.profileLockFile)).toBe(false);
    });

    test.skipIf(!executablePath)("stops a CDP daemon without closing the external page or taking a Profile lock", async () => {
        const fx = fixture();
        const profile = join(fx.root, "external");
        const owner = await chromium.launchPersistentContext(profile, {executablePath, args: ["--remote-debugging-port=0"]});
        try {
            const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
            fx.env.PARAX_BROWSER_CDP_ENDPOINT = `http://127.0.0.1:${port}`;
            const page = owner.pages()[0]!;
            await page.setContent("<title>External page</title>");
            expect(result(await runJson(fx, ["js", "document.title"]))).toEqual({value: "External page"});
            expect(await runJson(fx, ["stop"])).toEqual({ok: true, stopped: true});
            expect(await page.title()).toBe("External page");
            expect(existsSync(join(fx.stateRoot, "chromium-profile"))).toBe(false);
        } finally {
            await owner.close();
        }
    });

    test.skipIf(!executablePath)("executes every user command as JSON through one real daemon", async () => {
        const fx = fixture();
        const invoked = new Set<string>();
        /**
         * 执行命令并登记命令名称
         * @param args 浏览器命令参数
         * @returns 解析后的 JSON 对象
         */
        const invoke = async (...args: string[]): Promise<Record<string, unknown>> => {
            invoked.add(args[0]!);
            return runJson(fx, args);
        };
        const server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 返回浏览器测试页面和资源
             * @param request HTTP 请求
             * @returns HTTP 响应
             */
            fetch(request) {
                const url = new URL(request.url);
                if (url.pathname === "/page") {
                    return new Response(`<!doctype html><title>CLI Fixture</title>
<a id="next" href="/second">Second page</a>
<form action="/submit" method="post"><label>Name <input id="name" name="name"></label>
<select id="choice"><option value="a">A</option><option value="b">B</option></select>
<input id="upload" type="file"><button id="action" type="button">Continue</button></form>
<div id="result"></div><div style="height:1800px"></div><button id="prompt">Prompt</button>
<script>
document.querySelector('#action').onclick=()=>document.querySelector('#result').textContent=document.querySelector('#name').value+':'+document.querySelector('#choice').value
document.querySelector('#prompt').onclick=()=>window.prompt('CLI prompt','default')
console.error('cli-console-entry');fetch('/asset?token=network-secret')
throw new Error('cli-page-error token=cli-marker')
</script>`, {headers: {"content-type": "text/html"}});
                }
                if (url.pathname === "/second") {
                    return new Response(
                        "<!doctype html><title>Second</title><main>Second body</main>",
                        {headers: {"content-type": "text/html"}},
                    );
                }
                if (url.pathname === "/headers") {
                    return Response.json({
                        language: request.headers.get("accept-language"),
                        userAgent: request.headers.get("user-agent"),
                    });
                }
                if (url.pathname === "/download") {
                    return new Response("download-body");
                }
                if (url.pathname === "/asset") {
                    return new Response("not found", {status: 404});
                }
                return new Response("asset-body");
            },
        });
        servers.push(server);
        const origin = `http://127.0.0.1:${server.port}`;
        const localHtml = join(fx.repo, "prototype.html");
        const upload = join(fx.repo, "upload.txt");
        const cookieFile = join(fx.repo, "cookies.json");
        const screenshot = join(fx.stateRoot, "projects", "owner-repo", "designs", "design-audit-20260926", "screenshots", "page.png");
        const responsive = join(fx.stateRoot, "projects", "owner-repo", "designs", "design-audit-20260926", "responsive");
        const qaScreenshot = join(
            fx.stateRoot,
            "projects", "owner-repo", "qa-runs", "123e4567-e89b-42d3-a456-426614174000",
            "evidence", "visual", "screenshots", "page.png",
        );
        const download = join(fx.repo, "audit", "download.txt");
        writeFileSync(localHtml, "<!doctype html><title>Local Prototype</title><main>Prototype body</main>");
        writeFileSync(upload, "upload-body");
        writeFileSync(cookieFile, JSON.stringify([{name: "imported", value: "imported-secret", url: origin}]));

        fx.env.PARAX_BROWSER_CDP_ENDPOINT = "http://127.0.0.1:1";
        fx.env.PARAX_BROWSER_HEADLESS = "0";
        await invoke("restart", "--executable-path", executablePath!);
        delete fx.env.PARAX_BROWSER_CDP_ENDPOINT;
        expect(await runJson(fx, ["status"])).toMatchObject({running: true, available: true, reason: expect.stringContaining("restart")});
        expect((await run(fx, ["state"])).stderr).toContain("restart");
        expect((await run(fx, ["restart"])).status).toBe(1);
        fx.env.PARAX_BROWSER_EXECUTABLE_PATH = executablePath!;
        const prior = readBrowserState(browserPaths(fx.stateRoot, "owner-repo").daemonFile)!;
        expect((await run(fx, ["restart", "--profile", localHtml])).status).toBe(1);
        const profile = join(fx.root, "occupied");
        const lock = acquireBrowserProfileLock(browserPaths(fx.stateRoot, "other", profile).profileLockFile)!;
        try {
            expect((await run(fx, ["restart", "--profile", profile])).stderr).toContain("profile is locked");
        } finally {
            lock.release();
        }
        if (process.platform === "linux") {
            const missingDisplay = {...fx, env: {...fx.env, DISPLAY: ":65534", WAYLAND_DISPLAY: ""}};
            expect((await run(missingDisplay, ["restart", "--headed"])).status).toBe(1);
        }
        expect((await runJson(fx, ["status"])).pid).toBe(prior.pid);
        expect(result(await invoke("state"))).toMatchObject({headed: true});
        invoked.add("daemon-run");
        const state = readBrowserState(browserPaths(fx.stateRoot, "owner-repo").daemonFile)!;
        expect(verifyBrowserProcessIdentity(state.pid, BROWSER_DAEMON_MARKER)).toBe(true);
        expect(await invoke("status")).toMatchObject({running: true, pid: state.pid});
        expect(result(await invoke("load-html", "prototype.html"))).toMatchObject({url: expect.stringMatching(/^file:/)});
        await invoke("open", `${origin}/page`);
        await invoke("goto", `${origin}/page`);
        const snapshot = result(await invoke("snapshot")) as {items: Array<{name: string; ref: string}>};
        const ref = snapshot.items.find((item) => item.name.includes("Continue"))!.ref;
        expectUntrusted(result(await invoke("text", ref)).text, "Continue");
        expect(result(await invoke("accessibility"))).toMatchObject({items: expect.any(Array)});
        const links = result(await invoke("links")) as {links: Array<{text: string}>};
        expectUntrusted(links.links[0]!.text, "Second page");
        const forms = result(await invoke("forms")) as {forms: Array<{method: string}>};
        expectUntrusted(forms.forms[0]!.method, "post");
        const attrs = result(await invoke("attrs", "#name")) as {attributes: Record<string, string>};
        expectUntrusted(attrs.attributes.id, "name");
        expect(result(await invoke("is", "#name"))).toMatchObject({visible: true, enabled: true});
        expect(result(await invoke("css", "#action", "display"))).toMatchObject({value: expect.any(String)});
        await invoke("fill", "#name", "Ada");
        await invoke("select", "#choice", "b");
        await invoke("hover", "#action");
        await invoke("click", "#action");
        const text = result(await invoke("text", "#result"));
        expectUntrusted(text.text, "Ada:b");
        await invoke("type", "#name", " Lovelace");
        await invoke("press", "Tab");
        await invoke("scroll", "0", "500");
        await invoke("wait", "25");
        await invoke("upload", "#upload", upload);
        expect(result(await invoke("js", "document.querySelector('#upload').files[0].name"))).toEqual({value: basename(upload)});
        const html = result(await invoke("html", "#result"));
        expectUntrusted(html.html, "Ada:b");

        const consoleOutput = JSON.stringify(result(await invoke("console", "--clear")));
        expect(consoleOutput).toContain("cli-console-entry");
        expect(consoleOutput).toContain("cli-page-error token=[REDACTED]");
        expect(consoleOutput).not.toContain("cli-marker");
        const network = result(await invoke("network", "--clear")) as {entries: Array<{url: string; status?: number}>};
        expect(network.entries.find((entry) => entry.url.includes("/asset?"))!.status).toBe(404);
        const networkOutput = JSON.stringify(network);
        expect(networkOutput).toContain("token=%5BREDACTED%5D");
        expect(networkOutput).not.toContain("network-secret");
        expect(result(await invoke("perf"))).toMatchObject({timing: expect.any(Object)});

        await invoke("cookie", "fixture=cookie-secret");
        expect(result(await invoke("cookies"))).toMatchObject({cookies: expect.arrayContaining([
            expect.objectContaining({name: "fixture", value: "cookie-secret"}),
        ])});
        await invoke("js", "localStorage.setItem('theme','storage-secret')");
        expect(result(await invoke("storage", "--area", "local"))).toMatchObject({entries: [
            expect.objectContaining({name: "theme", value: "storage-secret"}),
        ]});
        await invoke("cookie-import", cookieFile);
        expect(JSON.stringify(await invoke("cookies"))).toContain("imported");

        await invoke("header", "accept-language", "en-US");
        await invoke("useragent", "ParaxBrowser/1.0");
        await invoke("goto", `${origin}/headers`);
        expect(result(await invoke("js", "JSON.parse(document.body.textContent)"))).toEqual({
            value: {language: "en-US", userAgent: "ParaxBrowser/1.0"},
        });
        await invoke("back");
        await invoke("forward");
        await invoke("reload");

        expect(result(await invoke("viewport", "1024", "768"))).toEqual({viewport: {width: 1024, height: 768}});
        expect(result(await invoke("screenshot", screenshot, "--full-page"))).toMatchObject({path: screenshot, bytes: expect.any(Number)});
        expect(result(await invoke("screenshot", qaScreenshot))).toMatchObject({
            path: qaScreenshot,
            bytes: expect.any(Number),
        });
        const captures = result(await invoke("responsive", responsive, "--widths", "375,768,1024,1440"));
        expect(captures).toMatchObject({captures: expect.any(Array)});
        expect(readdirSync(responsive).filter((file) => file.endsWith(".png"))).toHaveLength(4);
        expect(result(await invoke("download", `${origin}/download`, download))).toMatchObject({path: download, bytes: 13});
        expect(readFileSync(download, "utf8")).toBe("download-body");

        await invoke("goto", `${origin}/page`);
        await invoke("dialog-accept", "confirmed");
        await invoke("click", "#prompt");
        expect(result(await invoke("dialog"))).toMatchObject({last: {type: "prompt", action: "accepted"}});
        await invoke("dialog-dismiss");
        await invoke("click", "#prompt");
        expect(result(await invoke("dialog"))).toMatchObject({last: {type: "prompt", action: "dismissed"}});

        const existingTabs = result(await invoke("tabs")) as {tabs: Array<{id: string}>};
        const created = result(await invoke("tab-new", `${origin}/second`)) as {id: string};
        await invoke("tab-select", existingTabs.tabs[0]!.id);
        await invoke("tab-close", created.id);
        expect(result(await invoke("handoff", "Complete sign-in"))).toMatchObject({
            status: "waiting",
            message: "Complete sign-in",
        });
        expect(result(await invoke("state"))).toMatchObject({headed: true, handoffActive: true});
        expect(result(await invoke("resume"))).toMatchObject({status: "resumed"});
        await invoke("stop");
        expect((await run(fx, ["state"])).stderr).toContain("No active browser daemon");
        fx.env.PARAX_BROWSER_EXECUTABLE_PATH = "/missing/parax-browser-test-chromium";
        expect(await invoke("status")).toEqual({
            ok: true,
            running: false,
            slug: "owner-repo",
            available: false,
            reason: "Playwright Chromium is not installed or could not be launched",
        });

        expect([...invoked].sort()).toEqual([...BROWSER_COMMANDS].sort());
    }, 60_000);
});
