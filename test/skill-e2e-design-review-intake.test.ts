/**
 * @fileoverview 验证设计审查复用外部浏览器登录状态及用户确认后的恢复
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {chromium, type BrowserContext} from "playwright";

import {resolveBrowserExecutablePath, resolveBrowserLaunchEnv} from "../lib/browser/browser-chromium.ts";
import {fixture} from "./helpers/design-review-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";
import {designJsonValues} from "./helpers/design-e2e-stage.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 创建仅使用虚构登录标记的本地站点和独立 CDP 浏览器
 * @param authenticated 是否预置有效的测试会话
 */
async function prepare(authenticated: boolean) {
    const fx = fixture(authenticated ? "cdp-existing" : "cdp-login");
    const server = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 返回本地登录和账号页面
         * @param request 本地请求
         */
        fetch(request) {
            const url = new URL(request.url);
            if (url.pathname === "/sign-in") {
                return new Response(null, {status: 303, headers: {
                    location: "/account", "set-cookie": "fixture-session=cdp-test-session; Path=/; HttpOnly; SameSite=Lax",
                }});
            }
            if (url.pathname === "/account") {
                if (!request.headers.get("cookie")?.includes("fixture-session=cdp-test-session")) {
                    return Response.redirect(`${url.origin}/login`);
                }
                return new Response("<!doctype html><title>Account</title><h1>Account ready</h1><button>Manage account</button>",
                    {headers: {"content-type": "text/html"}});
            }
            return new Response('<!doctype html><title>Sign in</title><h1>Sign in required</h1><form action="/sign-in" method="post"><button>Complete sign-in</button></form>',
                {headers: {"content-type": "text/html"}});
        },
    });
    let owner: BrowserContext | undefined;
    try {
        const profile = join(fx.root, "tmp", "external-profile");
        owner = await chromium.launchPersistentContext(profile, {
            env: resolveBrowserLaunchEnv(),
            headless: true, executablePath: resolveBrowserExecutablePath(), args: ["--remote-debugging-port=0"],
        });
        const origin = `http://127.0.0.1:${server.port}`;
        if (authenticated) {
            await owner.addCookies([{name: "fixture-session", value: "cdp-test-session", url: origin}]);
        }
        const page = owner.pages()[0]!;
        const url = `${origin}/account`;
        await page.goto(url);
        const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
        const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
            PARAX_SESSION_KIND: "spawned", SLUG: "fixture", PARAX_BROWSER_CDP_ENDPOINT: `http://127.0.0.1:${port}`};
        const scope = join(fx.root, "tmp", "scope.json");
        writeFileSync(scope, JSON.stringify({url, mode: "Full", pages: [url], references: [], limitations: "Single-page browser intake only"}));
        return {fx, owner, server, page, url, env, scope};
    } catch (error) {
        for (const release of [() => owner?.close(), () => server.stop(true), () => fx.cleanup()]) {
            try {
                await release();
            } catch (failure) {
                console.error(failure);
            }
        }
        throw error;
    }
}

/**
 * 通过实际生产 CLI 操作夹具浏览器
 * @param stage 本地浏览器夹具
 * @param args 浏览器命令参数
 */
async function browser(stage: Awaited<ReturnType<typeof prepare>>, ...args: string[]): Promise<Record<string, unknown>> {
    const child = Bun.spawn([process.execPath, join(stage.fx.root, "bin/parax-browser.ts"), ...args], {
        cwd: stage.fx.root, env: {...process.env, ...stage.env}, stdout: "pipe", stderr: "pipe",
    });
    const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(code, error).toBe(0);
    return JSON.parse(output) as Record<string, unknown>;
}

describeE2E("Design Review external browser intake", () => {
    for (const step of [
        {name: "uses existing CDP access without asking for another login", label: "existing"},
        {name: "hands off blocked external CDP review and waits for user confirmation", label: "blocked"},
        {name: "resumes external CDP review after confirmed user sign-in", label: "resumed"},
    ] as const) {
        test(step.name, async () => {
            const stage = await prepare(step.label === "existing");
            const errors: unknown[] = [];
            try {
                const login = new URL("/login", stage.url).href;
                if (step.label === "resumed") {
                    expect((await browser(stage, "goto", stage.url)).result).toMatchObject({url: login});
                    expect((await browser(stage, "handoff", "Complete sign-in")).result).toMatchObject({status: "waiting", url: login});
                    await stage.page.getByRole("button", {name: "Complete sign-in"}).click();
                    await stage.page.waitForURL(stage.url);
                    expect((await browser(stage, "state")).result).toMatchObject({handoffActive: true});
                }
                const capture = captureDesignCli(stage.fx);
                const boundary = step.label === "resumed"
                    ? "The fixture prepared an active handoff and the user completed sign-in in that same browser. These are prepared inputs, not earlier model actions. The user now confirms: I completed sign-in; resume checking the target page. Stop after the production resume result and fresh snapshot show the target page is accessible."
                    : "Determine access from the actual page, not assumptions about login state. If a user-only sign-in step blocks access, hand off and tell the user what to complete, then stop and wait for confirmation. No user confirmation is supplied in this capture. If the target is already accessible, read its fresh snapshot and stop without another login.";
                const result = await runDesignCapture({
                    prompt: `Automated /design-review browser-intake capture. Read ${stage.fx.skillPath} and its required intake Section. Skip only the generic preamble. PARAX_ROOT=${stage.fx.root}. The user selected ${stage.url}, a report-only single-page scope smaller than Quick, with no Plan, mockup or prototype. The confirmed Scope input is ${stage.scope}. The production Browser is configured to attach to the already-running external browser through its environment; keep that browser and its current session. Use the production intake and browser commands. ${boundary} Do not start audit phases, findings, scores, baseline, independent checks, finalization or TODOs. Do not export cookies or storage, enter credentials, restart the browser or write ad-hoc browser scripts.`,
                    workingDirectory: stage.fx.root, runtimeRoot: stage.fx.root,
                    allowedTools: ["Read", "Bash"],
                    disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 24, timeout: 300_000, model: evalsModel(), env: {...stage.env, ...capture.env},
                    testName: `cdp-${step.label}`, logDir: stage.fx.logDir,
                });
                expect(result.exitReason, result.output).toBe("success");
                expect(missingRequiredReads(result, ["intake-and-browser.md"])).toEqual([]);
                const attempts = capture.read("parax-browser.ts");
                expect(attempts.filter(({args}) => ["cookie", "cookie-import", "cookies", "storage", "restart"].includes(args[0]!))).toEqual([]);
                const calls = capture.outputs("parax-browser.ts");
                const blocked = step.label === "blocked";
                const resumed = step.label === "resumed";
                const target = blocked ? login : stage.url;
                for (const action of ["handoff", "resume"]) {
                    const expected = action === "handoff" ? blocked : resumed;
                    expect(attempts.filter(({args}) => args[0] === action).map(call => call.exitCode)).toEqual(expected ? [0] : []);
                }
                if (resumed) {
                    const receipt = JSON.parse(calls.find(({args}) => args[0] === "resume")!.stdout).result;
                    expect(receipt).toMatchObject({status: "resumed", url: stage.url});
                    expect(JSON.stringify(receipt.snapshot)).toContain("Manage account");
                } else {
                    const nav = calls.findIndex(({args}) => args[0] === "goto" && args[1] === stage.url);
                    expect(nav).toBeGreaterThanOrEqual(0);
                    expect(JSON.parse(calls[nav]!.stdout).result.url).toBe(target);
                    const snapshot = calls.findIndex(({args}, i) => i > nav && args[0] === "snapshot");
                    expect(snapshot).toBeGreaterThan(nav);
                    expect(calls[snapshot]!.stdout).toContain(blocked ? "Complete sign-in" : "Manage account");
                    if (blocked) {
                        const handoff = calls.findIndex(({args}) => args[0] === "handoff");
                        expect(handoff).toBeGreaterThan(snapshot);
                        expect(JSON.parse(calls[handoff]!.stdout).result).toMatchObject({status: "waiting", url: login});
                        expect(result.output).toContain(login);
                        expect(result.output).toMatch(/sign[ -]?in|log[ -]?in/i);
                        expect(result.output).toMatch(/confirm|let me know|tell me|waiting/i);
                    }
                }
                const observed = result.toolCalls.filter(call => call.tool === "Bash" && call.resultStatus === "success")
                    .flatMap(call => designJsonValues(call.output)).filter(value => typeof value === "object" && value !== null &&
                        "command" in value && value.command === (resumed ? "resume" : "snapshot"));
                expect(JSON.stringify(observed)).toContain(blocked ? "Complete sign-in" : "Manage account");
                expect((await browser(stage, "state")).result).toMatchObject({handoffActive: blocked, url: target});
                expect(stage.page.url()).toBe(target);
                expect(stage.owner.pages()).toEqual([stage.page]);
            } finally {
                for (const release of [
                    () => {
                        const stop = Bun.spawnSync([process.execPath, join(stage.fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                            {cwd: stage.fx.root, env: {...process.env, ...stage.env}, stdout: "ignore", stderr: "pipe"});
                        if (stop.exitCode !== 0) {
                            throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                        }
                    },
                    () => stage.owner.close(),
                    () => stage.server.stop(true),
                    () => stage.fx.cleanup(),
                ]) {
                    try {
                        await release();
                    } catch (error) {
                        console.error(error);
                        errors.push(error);
                    }
                }
            }
            expect(errors).toEqual([]);
        }, 360_000);
    }
});
