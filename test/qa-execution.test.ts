/**
 * @fileoverview 验证 QA 命令、HTTP、浏览器和视觉执行边界
 */
import {seedPlan, seedCase, planBody} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, spyOn, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path, {basename, dirname, join, win32} from "node:path";

import {isProcessAlive} from "../lib/platform/process.ts";
import {wrapUntrustedPageContent} from "../lib/browser/browser-content-security.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {replaceApprovedMockups} from "../lib/services/plan.ts";
import {
    qaSourceCommit,
    createQaRun,
    readQaRun,
    recordQaExecution,
    writeQaEvidence,
} from "../lib/services/qa.ts";
import {
    createVisualComparison,
    finalizeVisualComparison,
    readVisualComparison,
    recordVisualComparisons,
} from "../lib/services/qa-visual-comparison.ts";
import {
    executeQaRecord,
    qaNotApplicableRecord,
    qaUnverifiedRecord,
} from "../lib/services/qa-execution.ts";

const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

const roots: string[] = [];

/**
 * 创建隔离的 QA 执行夹具
 * @param withPlan 是否包含计划和 CASE 证据
 * @param owner 本次运行所属的入口
 * @returns 仓库根目录和 QA 运行目录
 */
function fixture(withPlan = false, owner: "qa" | "qa-only" | "ship" = "qa"): {root: string; runDir: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-qa-execution-"));
    roots.push(root);
    const repo = join(root, "repo");
    expect(Bun.spawnSync(["git", "init", "-q", repo], {cwd: root}).exitCode).toBe(0);
    expect(path.normalize(Bun.spawnSync(["git", "-C", repo, "rev-parse", "--show-toplevel"], {cwd: root})
        .stdout.toString().trim())).toBe(repo);
    writeFileSync(join(repo, "tracked.txt"), "initial\n");
    expect(Bun.spawnSync(["git", "-C", repo, "add", "tracked.txt"], {cwd: root}).exitCode).toBe(0);
    expect(Bun.spawnSync([
        "git", "-C", repo, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test",
        "commit", "-qm", "initial",
    ], {cwd: root}).exitCode).toBe(0);
    const env = {...process.env, PARAX_STATE_ROOT: join(root, "state"), PARAX_PROJECT_SLUG: "owner-repo"};
    const planPath = withPlan ? publishCasePlan(join(import.meta.dir, ".."), repo, env, "Show the dashboard.", "The summary is visible.") : null;
    const casePath = planPath?.replace("parax-plan:", "parax-case:") ?? null;
    const imagePath = join(repo, process.platform === "win32" ? "approved image #target.png" : "approved image\\part|target.png");
    const caseBody = `### S1: Dashboard ready\n<!-- parax-visual-target: ${imagePath} -->\nGiven the dashboard is open\nWhen data loads\nThen the summary is visible\n`;
    const design = [{screen: "Dashboard", path: imagePath, direction: "Calm", notes: "Keep the primary action visible"}];
    if (planPath && casePath) {
        writeFileSync(imagePath, PNG);
        seedPlan(join(env.PARAX_STATE_ROOT, "projects", "owner-repo"), planPath, replaceApprovedMockups(planBody(join(env.PARAX_STATE_ROOT, "projects", "owner-repo"), planPath), {mockups: design}));
        seedCase(join(env.PARAX_STATE_ROOT, "projects", "owner-repo"), planPath, caseBody);
    }
    const created = createQaRun({
        stateRoot: join(root, "state"),
        slug: "owner-repo",
        owner,
        plan: planPath ? {path: planPath, basename: basename(planPath)} : null,
        caseEvidence: casePath ? {status: "VALID", path: casePath} : {status: "NOT_PROVIDED", path: null},
        designEvidence: {paths: withPlan ? [imagePath] : []},
        source: {commit: qaSourceCommit(repo), dirty: false, targetRevision: null},
        requestedTarget: "execution fixture",
        scopeLabels: ["cli", "http", "service", "browser", "visual", "native"],
        baselineRunId: null,
    });
    return {root: repo, runDir: created.runDir};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("QA typed execution", () => {
    test("rejects malformed or unasserted specs before starting an executor", async () => {
        const fx = fixture();
        let starts = 0;
        /**
         * 记录是否启动了命令执行器
         * @returns 可断言的成功进程结果
         */
        const runProcess = async () => {
            starts += 1;
            return {started: true, exitCode: 0, stdout: "", stderr: "", timedOut: false, error: null};
        };
        await expect(executeQaRecord({
            id: "unknown", kind: "shell", scope: "cli", required: true,
            argv: ["true"], effect: "read", expected: {exitCode: 0},
        } as never, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {runProcess}))
            .rejects.toThrow(/kind|spec|executor/i);
        await expect(executeQaRecord({
            id: "unasserted", kind: "command", scope: "cli", required: true,
            argv: ["true"], cwd: fx.root, effect: "read", expected: {},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {runProcess}))
            .rejects.toThrow(/assertion|expected|spec/i);
        const context = {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir};
        const command = {id: "invalid", kind: "command" as const, scope: "cli", required: true,
            argv: ["true"], cwd: fx.root, effect: "read" as const};
        await expect(executeQaRecord({...command, terminal: false, expected: {exitCode: 0}}, context, {runProcess}))
            .rejects.toThrow(/spec identity/);
        expect(starts).toBe(0);
    });

    const invalidExpectations = [
        {kind: "command", expected: {stdoutIncludes: [""]}},
        {kind: "command", expected: {stderrIncludes: [""]}},
        {kind: "command", expected: {exitCode: 0, httpStatus: 200}},
        {kind: "http", expected: {bodyIncludes: [""]}},
        {kind: "http", expected: {httpStatus: 200, stdoutIncludes: ["ok"]}},
    ];
    test.each(invalidExpectations)("rejects invalid expectations before execution: %j", async ({kind, expected}) => {
        const fx = fixture();
        const context = {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir};
        let starts = 0;
        /**
         * 记录意外启动的命令或请求
         */
        const start = async (): Promise<never> => {
            starts += 1;
            throw new Error("Executor started");
        };
        await expect(executeQaRecord(kind === "command"
            ? {id: "invalid", kind, scope: "cli", required: true, argv: ["true"], cwd: fx.root, effect: "read", expected}
            : {id: "invalid", kind: "http", scope: "http", required: true, url: "http://localhost", expected},
        context, {runProcess: start, fetch: Object.assign(start, {preconnect: fetch.preconnect})})).rejects.toThrow(/expected/);
        expect(starts).toBe(0);
    });

    test("runs argv commands without a shell and records bounded redacted proof", async () => {
        const fx = fixture();
        const record = await executeQaRecord({
            id: "cli-version",
            kind: "command",
            scope: "cli",
            required: true,
            argv: [process.execPath, "-e", "console.log('token=secret ready')"],
            cwd: fx.root,
            effect: "read",
            expected: {exitCode: 0, stdoutIncludes: ["token=secret", "ready"]},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});

        expect(record).toMatchObject({kind: "command", status: "PASS", exitCode: 0});
        expect(record.assertions.every((item) => item.passed)).toBe(true);
        expect(JSON.stringify(record.assertions)).not.toContain("secret");
        expect(record.evidence).toHaveLength(1);
        const serialized = readFileSync(record.evidence[0]!.path, "utf8");
        expect(serialized).toContain("ready");
        expect(serialized).toContain('"exitCode": 0');
        expect(serialized).not.toContain("secret");
        expect(serialized).toContain("[REDACTED]");
    });

    test("rejects a command cwd when relative returns an absolute cross-volume path", async () => {
        const fx = fixture();
        const relative = spyOn(path, "relative").mockReturnValue(win32.relative("C:/repo", "D:/repo"));
        const absolute = spyOn(path, "isAbsolute").mockImplementation(win32.isAbsolute);
        try {
            await expect(executeQaRecord({id: "cross-volume", kind: "command", scope: "cli", required: true,
                argv: [process.execPath, "--version"], cwd: fx.root, effect: "read", expected: {exitCode: 0},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir})).rejects.toThrow(/outside the repository/);
        } finally {
            relative.mockRestore();
            absolute.mockRestore();
        }
    });

    test("passes an empty lookup key to the command and records the result", async () => {
        const fx = fixture();
        const context = {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir};
        writeFileSync(join(fx.root, "lookup.js"), "console.log(process.argv[2] === '' ? 'empty key' : 'other key');");
        const spec = {
            id: "empty-key", kind: "command" as const, scope: "cli", required: true, effect: "read" as const,
            cwd: fx.root, argv: [process.execPath, "lookup.js", ""], expected: {stdoutIncludes: ["empty key"]},
        };
        await expect(executeQaRecord({...spec, argv: [""]}, context)).rejects.toThrow(/argv/);
        const record = await executeQaRecord(spec, context);
        expect(record.status).toBe("PASS");
        expect(JSON.parse(readFileSync(record.evidence[0]!.path, "utf8"))).toMatchObject({argv: spec.argv, stdout: "empty key\n"});
    });

    test("passes an approved empty fill value to the browser CLI parser and records its request", async () => {
        const fx = fixture();
        const context = {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir};
        const spec = {
            id: "empty-fill", kind: "browser" as const, scope: "browser", required: true, effect: "write" as const,
            mutationApproved: true, argv: ["fill", "@e1", ""], expected: {exitCode: 0},
        };
        await expect(executeQaRecord({...spec, argv: []}, context)).rejects.toThrow("invalid QA Browser spec");
        await expect(executeQaRecord({...spec, argv: [""]}, context)).rejects.toThrow("QA process argv is required");

        const cli = join(fx.root, "bin", "parax-browser.ts");
        mkdirSync(dirname(cli));
        const parser = new URL("../bin/parax-browser.ts", import.meta.url).href;
        writeFileSync(cli, `import {parseBrowserArgv} from ${JSON.stringify(parser)};
console.log(JSON.stringify(parseBrowserArgv(process.argv.slice(2)).request));`);
        const record = await executeQaRecord(spec, context);
        expect(record).toMatchObject({status: "PASS", exitCode: 0});
        const evidence = JSON.parse(readFileSync(record.evidence[0]!.path, "utf8"));
        expect(evidence).toMatchObject({argv: [process.execPath, cli, "fill", "@e1", ""], started: true, exitCode: 0});
        expect(JSON.parse(evidence.stdout)).toEqual({command: "fill", target: "@e1", value: ""});
    });

    test("records the browser CLI error when click receives an empty target", async () => {
        const fx = fixture();
        const record = await executeQaRecord({
            id: "empty-click", kind: "browser", scope: "browser", required: true, effect: "write",
            mutationApproved: true, argv: ["click", ""], expected: {exitCode: 0},
        }, {repoRoot: fx.root, runtimeRoot: join(import.meta.dir, ".."), runDir: fx.runDir});
        expect(record).toMatchObject({status: "FAIL", exitCode: 1});
        expect(JSON.parse(readFileSync(record.evidence[0]!.path, "utf8"))).toMatchObject({
            started: true, exitCode: 1, stderr: expect.stringContaining("target must be a non-empty string"),
        });
    });

    test("uses executed assertions for FAIL and startup or timeout failures for UNVERIFIED", async () => {
        const fx = fixture();
        const failed = await executeQaRecord({
            id: "cli-fail",
            kind: "command",
            scope: "cli",
            required: true,
            argv: [process.execPath, "-e", "process.exit(7)"],
            cwd: fx.root,
            effect: "read",
            expected: {exitCode: 0},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
        expect(failed).toMatchObject({status: "FAIL", exitCode: 7});

        const timedOut = await executeQaRecord({
            id: "cli-timeout",
            kind: "command",
            scope: "cli",
            required: true,
            argv: [process.execPath, "-e", "setTimeout(() => {}, 10000)"],
            cwd: fx.root,
            timeoutMs: 20,
            effect: "read",
            expected: {exitCode: 0},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
        expect(timedOut.status).toBe("UNVERIFIED");
        expect(timedOut.unverifiedReason).toMatch(/timeout/i);
    });

    test("distinguishes a missing executable from a command failure", async () => {
        const fx = fixture();
        const record = await executeQaRecord({
            id: "missing", kind: "command", scope: "cli", required: true, effect: "read", cwd: fx.root,
            argv: [join(fx.root, "absent")], expected: {exitCode: 0},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
        expect(record.status).toBe("UNVERIFIED");
        expect(record.unverifiedReason).toContain("did not start");
    });

    if (process.platform !== "win32") {
        test("stops descendants of a timed out QA command", async () => {
            const fx = fixture();
            const record = await executeQaRecord({
                id: "tree", kind: "command", scope: "cli", required: true, effect: "read", cwd: fx.root,
                argv: ["sh", "-c", "sleep 4 >/dev/null 2>&1 & echo $! > child.pid; wait"], timeoutMs: 300, expected: {exitCode: 0},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
            const pid = Number(readFileSync(join(fx.root, "child.pid"), "utf8"));
            try {
                expect(record).toMatchObject({status: "UNVERIFIED", unverifiedReason: "QA process timeout"});
                expect(isProcessAlive(pid)).toBe(false);
            } finally {
                if (isProcessAlive(pid)) {
                    process.kill(pid);
                }
            }
        });
    }

    test("budgets Browser waits without counting launch flag values", async () => {
        const fx = fixture();
        const budgets: number[] = [];
        for (const argv of [
            ["wait", "33000"], ["wait", "--headed", "--profile", "90000", "300000"],
            ["wait", "--cdp", "http://localhost:9222", "--", "500000"], ["wait", "10"],
            ["wait", "--executable-path", "50000"], ["text", "50000"],
        ]) {
            await executeQaRecord({
                id: `wait-${budgets.length}`, kind: "browser", scope: "browser", required: true, effect: "read",
                argv, expected: {exitCode: 0},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {
                /**
                 * 记录执行器交给浏览器进程的超时预算
                 * @param _ 完整命令参数
                 * @param options 进程启动参数
                 */
                runProcess: async (_, options) => {
                    budgets.push(options.timeoutMs);
                    return {started: true, exitCode: 0, stdout: "", stderr: "", timedOut: false, error: null};
                },
            });
        }
        expect(budgets).toEqual([43_000, 310_000, 310_000, 30_000, 30_000, 30_000]);
    });

    test("does not start a write command without an explicit mutation decision", async () => {
        const fx = fixture();
        let starts = 0;
        const spec = {
            id: "destructive-command",
            kind: "command" as const,
            scope: "cli",
            required: true as const,
            argv: ["rm", "generated-state"],
            cwd: fx.root,
            effect: "write" as const,
            expected: {exitCode: 0},
        };
        expect(await executeQaRecord(spec, {
            repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir,
        }, {
            /**
             * 记录写命令执行次数
             * @returns 固定成功结果
             */
            runProcess: async () => {
                starts += 1;
                return {started: true, exitCode: 0, stdout: "", stderr: "", timedOut: false, error: null};
            },
        })).toMatchObject({status: "UNVERIFIED", unverifiedReason: expect.stringContaining("approval")});
        expect(starts).toBe(0);

        const approved = await executeQaRecord({...spec, id: "approved-write", mutationApproved: true}, {
            repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir,
        }, {
            /**
             * 记录写命令执行次数
             * @returns 固定成功结果
             */
            runProcess: async () => {
                starts += 1;
                return {started: true, exitCode: 0, stdout: "", stderr: "", timedOut: false, error: null};
            },
        });
        expect(approved.status).toBe("PASS");
        expect(starts).toBe(1);
    });

    test.each(["qa-only", "ship"] as const)("%s leaves a required write unverified", async (owner) => {
        const fx = fixture(false, owner);
        const record = await executeQaRecord({
            id: "write-result", kind: "command", scope: "cli", required: true,
            argv: [process.execPath, "-e", "console.log('saved')"], cwd: fx.root,
            effect: "write", mutationApproved: true, expected: {stdoutIncludes: ["saved"]},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
        expect(record).toMatchObject({status: "UNVERIFIED", exitCode: null, assertions: [], evidence: []});
        const http = await executeQaRecord({id: "copy", kind: "http", scope: "http", required: true,
            method: "COPY", mutationApproved: true, url: "http://localhost/resource", expected: {httpStatus: 200},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
        expect(http).toMatchObject({status: "UNVERIFIED", unverifiedReason: `${owner} is read-only`, evidence: []});
    });

    test("executes bounded HTTP assertions and refuses unapproved writes", async () => {
        const fx = fixture();
        const server = Bun.serve({
            port: 0,
            /**
             * 返回请求方法和固定响应头
             * @param request HTTP 请求
             * @returns 测试响应
             */
            fetch(request) {
                return Response.json({method: request.method, ok: true, token: "private-body"}, {
                    headers: {"x-contract": "ready", "set-cookie": "private-session"},
                });
            },
        });
        try {
            const passed = await executeQaRecord({
                id: "http-contract",
                kind: "http",
                scope: "http",
                required: true,
                url: `http://127.0.0.1:${server.port}/health`,
                method: "GET",
                expected: {httpStatus: 200, bodyIncludes: ["\"ok\":true", "private-body"], headers: {"x-contract": "ready", "set-cookie": "private-session"}},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
            expect(passed).toMatchObject({status: "PASS", exitCode: 0});
            recordQaExecution(fx.runDir, passed);
            expect(JSON.stringify(passed)).not.toContain("private-body");
            expect(readFileSync(passed.evidence[0]!.path, "utf8")).not.toContain("private-body");
            expect(JSON.stringify(readQaRun(fx.runDir))).not.toContain("private-body");
            expect(JSON.stringify(passed)).not.toContain("private-session");
            expect(readFileSync(passed.evidence[0]!.path, "utf8")).not.toContain("private-session");

            expect(await executeQaRecord({
                id: "http-write",
                kind: "http",
                scope: "http",
                required: true,
                url: `http://127.0.0.1:${server.port}/orders`,
                method: "COPY",
                body: "{}",
                expected: {httpStatus: 200},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir})).toMatchObject({status: "UNVERIFIED", unverifiedReason: expect.stringContaining("approval")});
        } finally {
            server.stop(true);
        }
    });

    test.each([false, true])("preserves Browser end markers in QA evidence with truncation: %j", async (truncate) => {
        const fx = fixture();
        const entries = ["entry token=[REDACTED]", "visit https://example.test/?token=%5BREDACTED%5D"]
            .map(message => ({type: "error", text: wrapUntrustedPageContent(message)}));
        const output = truncate ? [...entries, {type: "log", text: "x".repeat(530_000)}] : entries;
        const stdout = JSON.stringify({ok: true, command: "console", result: {entries: output}});
        const record = await executeQaRecord({
            id: "console-marker", kind: "browser", scope: "browser", required: true,
            argv: ["console"], effect: "read", expected: {exitCode: 0},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {
            /**
             * 返回浏览器已脱敏的控制台记录
             */
            runProcess: async () => ({started: true, exitCode: 0, stdout, stderr: "", timedOut: false, error: null}),
        });
        const evidence = JSON.parse(readFileSync(record.evidence[0]!.path, "utf8"));
        if (truncate) {
            expect(evidence.stdout).toEndWith("[TRUNCATED]");
            for (const entry of entries) {
                expect(evidence.stdout).toContain(JSON.stringify(entry));
            }
        } else {
            expect(JSON.parse(evidence.stdout).result.entries).toEqual(entries);
        }
    });

    test("bounds and redacts Browser result slices before they become QA evidence", async () => {
        const fx = fixture();
        const record = await executeQaRecord({
            id: "browser-console", kind: "browser", scope: "browser", required: true,
            argv: ["console"], effect: "read", expected: {exitCode: 0, stdoutIncludes: ["entry"]},
        }, {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir}, {
            /**
             * 返回预设执行结果
             * @returns 进程结果
             */
            runProcess: async () => ({
                started: true,
                exitCode: 0,
                stdout: `Cookie: pref=on; refresh_token=private-refresh\nAuthorization: Digest username="private-user", response="private-response"\nentry token=browser-secret ${"x".repeat(600 * 1024)}`,
                stderr: "",
                timedOut: false,
                error: null,
            }),
        });

        expect(record.status).toBe("PASS");
        const evidence = readFileSync(record.evidence[0]!.path, "utf8");
        expect(evidence).toContain("[TRUNCATED]");
        expect(evidence).toContain("token=[REDACTED]");
        expect(evidence).not.toContain("browser-secret");
        expect(evidence).not.toMatch(/private-refresh|private-user|private-response/);
        expect(JSON.stringify(record.assertions)).not.toContain("private-refresh");
        expect(evidence.length).toBeLessThan(530_000);
    });

    test("does not start Browser or visual execution for a backend-only selection", async () => {
        const fx = fixture();
        const calls: string[][] = [];
        /**
         * 收集后端选择实际启动的命令
         * @param argv 命令参数
         * @returns 固定成功结果
         */
        const runProcess = async (argv: string[]) => {
            calls.push(argv);
            return {started: true, exitCode: 0, stdout: "ok", stderr: "", timedOut: false, error: null};
        };
        const record = await executeQaRecord({
            id: "service-contract",
            kind: "command",
            scope: "service",
            required: true,
            argv: ["service-test", "--contract"],
            cwd: fx.root,
            effect: "read",
            expected: {exitCode: 0, stdoutIncludes: ["ok"]},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {runProcess});

        expect(record.status).toBe("PASS");
        expect(calls).toEqual([["service-test", "--contract"]]);
        expect(calls.flat().some((item) => item.includes("parax-browser"))).toBe(false);
        expect(calls.flat().some((item) => item.includes("parax-visual-compare"))).toBe(false);
    });

    test("redacts URL credentials before clipping evidence and retains clean URL spelling", async () => {
        const fx = fixture();
        const clean = "HTTPS://EXAMPLE.TEST/page";
        const body = ["x".repeat(512 * 1024 - 26), " https://", "fixture-user:", "fixture-password", "@example.test/page ", clean].join("");
        const record = await executeQaRecord({id: "url-output", kind: "http", scope: "http", required: true,
            url: "http://localhost/page", expected: {bodyIncludes: [clean]},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {
            fetch: Object.assign(async () => new Response(body), {preconnect: fetch.preconnect}),
        });
        expect(readFileSync(record.evidence[0]!.path, "utf8")).not.toContain("fixture-user");
        expect(record.assertions[0]).toMatchObject({passed: true, actual: clean, expected: clean});
    });

    test("checks the end of captured exports before trimming CLI and HTTP evidence", async () => {
        const fx = fixture();
        const context = {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir};
        const cli = await executeQaRecord({
            id: "large-export", kind: "command", required: true, scope: "cli", effect: "read", cwd: fx.root,
            argv: [process.execPath, "-e", "process.stdout.write('x'.repeat(540000) + 'SUMMARY_OK')"],
            expected: {stdoutIncludes: ["SUMMARY_OK"]},
        }, context);
        const http = await executeQaRecord({
            id: "large-response", kind: "http", required: true, scope: "http", method: "GET",
            url: "http://localhost/export", expected: {bodyIncludes: ["SUMMARY_OK"]},
        }, context, {fetch: Object.assign(async () => new Response("x".repeat(540000) + "SUMMARY_OK"), {
            preconnect: fetch.preconnect,
        })});
        for (const record of [cli, http]) {
            expect(record.status).toBe("PASS");
            expect(record.assertions[0]!.actual).toContain("SUMMARY_OK");
            expect(readFileSync(record.evidence[0]!.path, "utf8")).toContain("[TRUNCATED]");
        }
    });

    /**
     * 准备两个视觉目标并记录各阶段的进程参数
     */
    function visualFixture() {
        const fx = fixture(true);
        const calls: Array<{argv: string[]; timeoutMs: number; env: Record<string, string>}> = [];
        const run = readQaRun(fx.runDir);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const target = run.designEvidence.paths[0]!;
        const screenshot = join(visualDir, "screenshots", "S1.png");
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        const second = join(visualDir, "screenshots", "S2.png");
        writeFileSync(second, PNG);
        const comparisons = [
            {scenarioId: "S1", sourcePath: target, screenshotPath: screenshot},
            {scenarioId: "S2", sourcePath: target, screenshotPath: second},
        ];
        /**
         * 模拟浏览器和视觉比较命令生命周期
         * @param argv 命令参数
         * @param options 命令环境
         * @returns 对应阶段的进程结果
         */
        const runProcess = async (
            argv: string[],
            options: {timeoutMs: number; env: Record<string, string>},
        ) => {
            calls.push({argv, ...options});
            const command = argv.at(-1);
            if (argv.some((item) => item.endsWith("parax-browser.ts"))) {
                return {started: true, exitCode: 0, stdout: "snapshot", stderr: "", timedOut: false, error: null};
            }
            if (command === "init") {
                createVisualComparison({
                    runDir: visualDir,
                    owner: {type: "qa", id: run.runId},
                    context: {
                        plan: run.plan!.path,
                        casePath: run.caseEvidence.path!,
                        commit: run.source.commit,
                        dirty: false,
                    },
                    requirements: comparisons.map(({scenarioId, sourcePath}) => ({scenarioId, sourcePath, width: 1, height: 1})),
                });
                return {started: true, exitCode: 0, stdout: "initialized", stderr: "", timedOut: false, error: null};
            }
            if (command === "compare") {
                recordVisualComparisons(visualDir, JSON.parse(options.env.VISUAL_COMPARISON_INPUTS!));
                return {started: true, exitCode: 0, stdout: "compared", stderr: "", timedOut: false, error: null};
            }
            const artifact = finalizeVisualComparison(visualDir);
            const failureCode = artifact.overall === "FAIL" ? 2 : 3;
            return {
                started: true,
                exitCode: artifact.overall === "PASS" ? 0 : failureCode,
                stdout: JSON.stringify(artifact), stderr: "", timedOut: false, error: null,
            };
        };
        const context = {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir};
        return {fx, run, visualDir, screenshot, comparisons, calls, runProcess, context};
    }

    test("budgets visual compare per pending target and keeps init and finalize at the single timeout", async () => {
        const {comparisons, calls, runProcess, context} = visualFixture();
        await executeQaRecord({
            id: "visual-budget", kind: "visual", scope: "visual", required: true, timeoutMs: 12_000, comparisons,
        }, context, {runProcess});
        expect(calls.map(({argv, timeoutMs, env}) => [argv.at(-1), timeoutMs, env.CODEX_TIMEOUT_MS])).toEqual([
            ["init", 12_000, undefined], ["compare", 29_000, "12000"], ["finalize", 12_000, undefined],
        ]);
    });

    const compareEnv = {
        CODEX_HOME: "fixture-codex-home", CODEX_API_KEY: "fixture-codex", OPENAI_API_KEY: "fixture-openai",
        HTTP_PROXY: "http://a.test", HTTPS_PROXY: "http://b.test", ALL_PROXY: "http://c.test", NO_PROXY: "a.test",
        http_proxy: "http://d.test", https_proxy: "http://e.test", all_proxy: "http://f.test", no_proxy: "b.test",
    };

    /**
     * 在独立的 Bun 进程中运行用例，避免代理设置影响后续请求
     * @param name 用例名称
     * @param verify 子进程执行的测试逻辑
     */
    function testWithCompareEnv(name: string, verify: () => Promise<void>) {
        if (process.env.PARAX_QA_COMPARE_TEST === name) {
            test(name, verify);
            return;
        }
        test(name, () => {
            const result = Bun.spawnSync([process.execPath, "test", import.meta.path, "-t", name], {
                env: {...process.env, ...compareEnv, PARAX_QA_COMPARE_TEST: name},
                stderr: "inherit",
            });
            expect(result.exitCode).toBe(0);
        });
    }

    testWithCompareEnv("routes Browser through its CLI and owns the complete visual comparison lifecycle", async () => {
        const {fx, run, visualDir, screenshot, comparisons, calls, runProcess, context} = visualFixture();
        const browserEnv = {PARAX_BROWSER_CDP_ENDPOINT: "http://127.0.0.1:9222", PARAX_BROWSER_HEADLESS: "1",
            PARAX_BROWSER_REPO_ROOT: fx.root, XDG_RUNTIME_DIR: fx.root};
        Object.assign(process.env, browserEnv);
        const browser = await executeQaRecord({
            id: "browser-snapshot", kind: "browser", scope: "browser", required: true,
            argv: ["snapshot"], effect: "read", expected: {exitCode: 0, stdoutIncludes: ["snapshot"]},
        }, context, {runProcess});
        expect(browser.status).toBe("PASS");
        expect(calls[0]!.env).toMatchObject(browserEnv);
        const visual = await executeQaRecord({
            id: "visual-compare", kind: "visual", scope: "visual", required: true, comparisons,
        }, context, {runProcess});
        const command = {id: "env", kind: "command" as const, scope: "cli", required: true, effect: "read" as const, cwd: fx.root,
            argv: [process.execPath, "-e", `process.exit(Number(${JSON.stringify(Object.keys(compareEnv))}.some(key => process.env[key] !== undefined)))`],
            expected: {exitCode: 0}};
        expect((await executeQaRecord(command, context)).status).toBe("PASS");
        await expect(executeQaRecord({...command, env: ["http_proxy"]}, context))
            .rejects.toThrow("QA command environment name is not allowed: http_proxy");
        expect(calls[2]!.env).toMatchObject(compareEnv);
        for (const call of [calls[0]!, calls[1]!, calls[3]!]) {
            expect(Object.keys(compareEnv).filter(name => name in call.env)).toEqual([]);
        }
        const compare = join(context.runtimeRoot, "bin", "parax-visual-compare.ts");
        expect(calls.map((item) => item.argv)).toEqual([
            [process.execPath, join(context.runtimeRoot, "bin", "parax-browser.ts"), "snapshot"],
            [process.execPath, compare, "init"],
            [process.execPath, compare, "compare"],
            [process.execPath, compare, "finalize"],
        ]);
        expect(calls[1]!.env).toMatchObject({
            VISUAL_COMPARISON_RUN_DIR: visualDir,
            VISUAL_COMPARISON_PLAN_FILE: run.plan!.path,
            VISUAL_COMPARISON_OWNER_TYPE: "qa",
            VISUAL_COMPARISON_OWNER_ID: run.runId,
        });
        expect(JSON.parse(calls[2]!.env.VISUAL_COMPARISON_INPUTS!)).toEqual(comparisons);
        expect(readVisualComparison(visualDir).results.map((item) => item.scenarioId)).toEqual(["S1", "S2"]);
        expect(visual.status).toBe("PASS");
        expect(visual.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
        expect(visual.evidence[1]!.path).toBe(`parax-qa://${run.runId}/visual`);
        const retest = await executeQaRecord({
            id: "visual-retest", kind: "visual", scope: "visual", required: true,
            comparisons,
        }, context, {runProcess});
        expect(retest).toMatchObject({status: "UNVERIFIED", evidence: [], unverifiedReason: expect.stringContaining("already sealed")});
        expect(calls).toHaveLength(4);
        expect(readFileSync(screenshot)).toEqual(PNG);
    });

    test("resumes an exact open visual artifact without repeating completed comparison", async () => {
        const fx = fixture(true);
        const run = readQaRun(fx.runDir);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const target = run.designEvidence.paths[0]!;
        const screenshot = join(visualDir, "screenshots", "S1.png");
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        createVisualComparison({
            runDir: visualDir,
            owner: {type: "qa", id: run.runId},
            context: {
                plan: run.plan!.path,
                casePath: run.caseEvidence.path!,
                commit: run.source.commit,
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: target, width: 1, height: 1,
            }],
        });
        recordVisualComparisons(visualDir, [{
            scenarioId: "S1", sourcePath: target, screenshotPath: screenshot,
        }]);
        const calls: string[] = [];
        const record = await executeQaRecord({
            id: "visual-resume", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: readQaRun(fx.runDir).designEvidence.paths[0]!, screenshotPath: screenshot}],
        }, {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir}, {
            /**
             * 记录恢复流程启动的命令
             * @param argv 命令参数
             * @returns 进程结果
             */
            runProcess: async (argv) => {
                calls.push(argv.at(-1)!);
                const artifact = finalizeVisualComparison(visualDir);
                return {
                    started: true, exitCode: artifact.overall === "PASS" ? 0 : 2,
                    stdout: JSON.stringify(artifact), stderr: "", timedOut: false, error: null,
                };
            },
        });

        expect(calls).toEqual(["finalize"]);
        expect(record.status).toBe("PASS");
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
    });

    test("reuses finalized visual proof after interruption before the QA record write", async () => {
        const fx = fixture(true);
        const run = readQaRun(fx.runDir);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const target = run.designEvidence.paths[0]!;
        const screenshot = join(visualDir, "screenshots", "S1.png");
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        createVisualComparison({
            runDir: visualDir,
            owner: {type: "qa", id: run.runId},
            context: {
                plan: run.plan!.path,
                casePath: run.caseEvidence.path!,
                commit: run.source.commit,
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: target, width: 1, height: 1,
            }],
        });
        recordVisualComparisons(visualDir, [{
            scenarioId: "S1", sourcePath: target, screenshotPath: screenshot,
        }]);
        finalizeVisualComparison(visualDir);
        const artifactPath = `parax-qa://${run.runId}/visual`;
        writeQaEvidence(fx.runDir, "visual-finalized-resume", "result.json", {
            overall: "PASS",
            visualArtifact: artifactPath,
        });

        const record = await executeQaRecord({
            id: "visual-finalized-resume", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: readQaRun(fx.runDir).designEvidence.paths[0]!, screenshotPath: screenshot}],
        }, {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir}, {
            /**
             * 拒绝恢复流程启动新进程
             * @returns 不会返回
             */
            runProcess: async () => { throw new Error("finalized recovery must not start a process"); },
        });

        expect(record.status).toBe("PASS");
        expect(record.evidence[1]).toEqual({kind: "visual", path: artifactPath, bytes: Buffer.byteLength(JSON.stringify(readVisualComparison(visualDir)))});
    });

    test("keeps an error-only visual compare receipt unverified without finalizing the open artifact", async () => {
        const fx = fixture(true);
        const run = readQaRun(fx.runDir);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const target = run.designEvidence.paths[0]!;
        const screenshot = join(visualDir, "screenshots", "S1.png");
        mkdirSync(dirname(screenshot), {recursive: true});
        writeFileSync(screenshot, PNG.subarray(0, 8));
        createVisualComparison({runDir: visualDir, owner: {type: "qa", id: run.runId}, context: {
            plan: run.plan!.path, casePath: run.caseEvidence.path!, commit: run.source.commit, dirty: false,
        }, requirements: [{scenarioId: "S1", sourcePath: target, width: 1, height: 1}]});
        const calls: string[] = [];
        const record = await executeQaRecord({
            id: "visual-error", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: target, screenshotPath: screenshot}],
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir}, {runProcess: async (argv) => {
            calls.push(argv.at(-1)!);
            return {started: true, exitCode: 3, stdout: "", stderr: "invalid screenshot", timedOut: false, error: null};
        }});
        expect(record).toMatchObject({id: "visual-error", status: "UNVERIFIED", unverifiedReason: "invalid screenshot"});
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution"]);
        expect(calls).toEqual(["compare"]);
        expect(readVisualComparison(visualDir).status).toBe("open");
    });

    test("records approved visual targets above 2000px as UNVERIFIED without comparison", async () => {
        const fx = fixture(true);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const screenshot = join(visualDir, "screenshots", "oversized.png");
        const oversized = Buffer.from(PNG);
        oversized.writeUInt32BE(2001, 16);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        const sourcePath = readQaRun(fx.runDir).designEvidence.paths[0]!;
        writeFileSync(sourcePath, oversized);
        writeFileSync(screenshot, PNG);
        const record = await executeQaRecord({
            id: "visual-too-wide", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath, screenshotPath: screenshot}],
        }, {repoRoot: fx.root, runtimeRoot: join(import.meta.dir, ".."), runDir: fx.runDir});

        expect(record).toMatchObject({
            status: "UNVERIFIED",
            unverifiedReason: expect.stringMatching(/2000px/),
        });
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution"]);
    });

    testWithCompareEnv("runs QA init and visual execution against exact approved Plan paths", async () => {
        const fx = fixture(true);
        const initial = readQaRun(fx.runDir);
        const runtimeRoot = join(import.meta.dir, "..");
        const stateRoot = join(dirname(fx.root), "state");
        const alias = join(dirname(fx.root), "linked-state");
        symlinkSync(stateRoot, alias, "junction");
        const planPath = initial.plan!.path;
        const initialized = Bun.spawnSync([process.execPath, join(runtimeRoot, "bin/parax-qa-run.ts"), "init"], {
            cwd: fx.root,
            env: {...process.env, PARAX_STATE_ROOT: alias, PARAX_PROJECT_SLUG: "owner-repo"},
            stdin: Buffer.from(JSON.stringify({
                owner: "qa", requestedTarget: "Dashboard", scopeLabels: ["visual"],
                planPath, targetRevision: null, baselineRunId: null,
            })),
            stdout: "pipe", stderr: "pipe",
        });
        expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
        const created = JSON.parse(initialized.stdout.toString());
        const run = readQaRun(created.runDir);
        expect(run.designEvidence.paths).toEqual(initial.designEvidence.paths);
        expect(run.caseEvidence.path).toBe(initial.caseEvidence.path);
        const sourcePath = run.designEvidence.paths[0]!;
        const runDir = created.runDir;
        const visualDir = join(runDir, "evidence", "visual");
        const screenshotPath = join(visualDir, "screenshots", "S1.png");
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshotPath, readFileSync(sourcePath));
        const comparisons = [{scenarioId: "S1", sourcePath, screenshotPath}];
        // 在真实 CLI 入口记录本例指定的变量，同图比较无需启动外部服务
        writeFileSync(join(fx.root, "bunfig.toml"), 'preload = ["./observe.ts"]\n');
        writeFileSync(join(fx.root, "observe.ts"), `
const names = ${JSON.stringify(Object.keys(compareEnv))};
const selected = Object.fromEntries(names.map(name => [name, process.env[name]]));
await Bun.write(process.argv[2] + ".json", JSON.stringify(selected));
`);
        const record = await executeQaRecord({
            id: "dashboard-visual", kind: "visual", scope: "visual", required: true, comparisons,
        }, {repoRoot: fx.root, runtimeRoot, runDir});
        for (const step of ["init", "compare", "finalize"]) {
            const received = JSON.parse(readFileSync(join(fx.root, `${step}.json`), "utf8"));
            expect(received).toEqual(step === "compare" ? compareEnv : {});
        }
        expect(comparisons[0]!.screenshotPath).toBe(screenshotPath);
        expect(record.evidence[0]!.path).toBe(realpathSync(record.evidence[0]!.path));
        expect(record.evidence[1]!.path).toBe(`parax-qa://${run.runId}/visual`);
        recordQaExecution(runDir, record);
        expect(readQaRun(runDir).executions).toEqual([record]);
        expect(readQaRun(join(stateRoot, path.relative(alias, runDir))).executions).toEqual([record]);
        expect(record.status).toBe("PASS");
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
        const visual = readVisualComparison(visualDir);
        expect(visual.requirements[0]!.sourcePath).toBe(sourcePath);
        expect(visual.results[0]!.sourcePath).toBe(sourcePath);
        expect(visual.overall).toBe("PASS");
    });

    test("represents excluded and unavailable boundaries without inventing PASS", () => {
        expect(qaNotApplicableRecord("browser-scope", "browser", "browser")).toMatchObject({
            required: false,
            status: "NOT_APPLICABLE",
        });
        expect(qaUnverifiedRecord("native-scope", "command", "native", "No approved device runner"))
            .toMatchObject({required: true, status: "UNVERIFIED", unverifiedReason: "No approved device runner"});
    });
});
