/**
 * @fileoverview 验证 QA 命令、HTTP、浏览器和视觉执行边界
 */
import {afterEach, describe, expect, test} from "bun:test";
import {createHash} from "node:crypto";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {replaceApprovedMockups} from "../lib/plan-artifact.ts";
import {
    captureQaCheckoutFingerprint,
    createQaRun,
    readQaRun,
    writeQaEvidence,
} from "../lib/qa-artifact.ts";
import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    readVisualComparisonArtifact,
    recordVisualComparison,
} from "../lib/design-visual-comparison.ts";
import {
    executeQaRecord,
    qaNotApplicableRecord,
    qaUnverifiedRecord,
    type QaProcessResult,
} from "../lib/qa-execution.ts";

const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

const roots: string[] = [];

/**
 * 创建隔离的 QA 执行夹具
 * @param withPlan 是否包含计划和 CASE 证据
 * @returns 仓库根目录和 QA 运行目录
 */
function fixture(withPlan = false): {root: string; runDir: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-qa-execution-"));
    roots.push(root);
    const repo = join(root, "repo");
    expect(Bun.spawnSync(["git", "init", "-q", repo], {cwd: root}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "-C", repo, "rev-parse", "--show-toplevel"], {cwd: root})
        .stdout.toString().trim()).toBe(repo);
    writeFileSync(join(repo, "tracked.txt"), "initial\n");
    expect(Bun.spawnSync(["git", "-C", repo, "add", "tracked.txt"], {cwd: root}).exitCode).toBe(0);
    expect(Bun.spawnSync([
        "git", "-C", repo, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test",
        "commit", "-qm", "initial",
    ], {cwd: root}).exitCode).toBe(0);
    const checkout = captureQaCheckoutFingerprint(repo);
    const planPath = join(repo, "tester-main-plan-20260825-100000.md");
    const imagePath = join(repo, "approved image\\part|target.png");
    const caseBody = `### S1: Dashboard ready\n<!-- parax-visual-target: ${imagePath} -->\nGiven the dashboard is open\nWhen data loads\nThen the summary is visible\n`;
    const design = [{screen: "Dashboard", path: imagePath, direction: "Calm", notes: "Keep the primary action visible"}];
    if (withPlan) {
        const casePath = join(root, "state", "projects", "owner-repo", "tester-main-case-20260825-100000.md");
        writeFileSync(imagePath, PNG);
        writeFileSync(planPath, replaceApprovedMockups("# Plan\n", {mockups: design}));
        mkdirSync(dirname(casePath), {recursive: true});
        writeFileSync(casePath, caseBody);
    }
    const created = createQaRun({
        stateRoot: join(root, "state"),
        slug: "owner-repo",
        owner: withPlan ? "qa" : "qa-only",
        plan: withPlan ? {
            path: planPath,
            basename: "tester-main-plan-20260825-100000.md",
            sha256: createHash("sha256").update(readFileSync(planPath)).digest("hex"),
        } : null,
        caseEvidence: withPlan ? {
            status: "VALID",
            sha256: createHash("sha256").update(caseBody).digest("hex"),
        } : {status: "NOT_PROVIDED", sha256: null},
        designEvidence: withPlan ? {
            sha256: createHash("sha256").update(JSON.stringify(design)).digest("hex"),
            paths: [imagePath],
        } : {sha256: null, paths: []},
        source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
        startCheckout: checkout,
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
        const runProcess = async (): Promise<QaProcessResult> => {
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
            expected: {exitCode: 0, stdoutIncludes: ["ready"]},
        }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});

        expect(record).toMatchObject({kind: "command", status: "PASS", exitCode: 0});
        expect(record.assertions.every((item) => item.passed)).toBe(true);
        expect(record.evidence).toHaveLength(1);
        const serialized = readFileSync(record.evidence[0]!.path, "utf8");
        expect(serialized).toContain("ready");
        expect(serialized).toContain('"exitCode": 0');
        expect(serialized).not.toContain("secret");
        expect(serialized).toContain("[REDACTED]");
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
        await expect(executeQaRecord(spec, {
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
        })).rejects.toThrow(/approval|mutation|write/i);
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
                return Response.json({method: request.method, ok: true}, {
                    headers: {"x-contract": "ready"},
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
                expected: {httpStatus: 200, bodyIncludes: ["\"ok\":true"], headers: {"x-contract": "ready"}},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir});
            expect(passed).toMatchObject({status: "PASS", exitCode: 0});

            await expect(executeQaRecord({
                id: "http-write",
                kind: "http",
                scope: "http",
                required: true,
                url: `http://127.0.0.1:${server.port}/orders`,
                method: "POST",
                body: "{}",
                expected: {httpStatus: 200},
            }, {repoRoot: fx.root, runtimeRoot: fx.root, runDir: fx.runDir})).rejects.toThrow(/approval|write|mutation/i);
        } finally {
            server.stop(true);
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
                stdout: `entry token=browser-secret ${"x".repeat(600 * 1024)}`,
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
        const runProcess = async (argv: string[]): Promise<QaProcessResult> => {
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

    test("routes Browser through its CLI and owns the complete visual comparison lifecycle", async () => {
        const fx = fixture(true);
        const calls: Array<{argv: string[]; env: Record<string, string>}> = [];
        const run = readQaRun(fx.runDir);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const target = run.designEvidence.paths[0]!;
        const screenshot = join(visualDir, "screenshots", "S1.png");
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        /**
         * 模拟浏览器和视觉比较命令生命周期
         * @param argv 命令参数
         * @param options 命令环境
         * @returns 对应阶段的进程结果
         */
        const runProcess = async (
            argv: string[],
            options: {env: Record<string, string>},
        ): Promise<QaProcessResult> => {
            calls.push({argv, env: options.env});
            const command = argv.at(-1);
            if (argv.some((item) => item.endsWith("parax-browser.ts"))) {
                return {started: true, exitCode: 0, stdout: "snapshot", stderr: "", timedOut: false, error: null};
            }
            if (command === "init") {
                createVisualComparisonArtifact({
                    runDir: visualDir,
                    owner: {type: "qa", id: run.runId},
                    context: {
                        plan: run.plan!.basename,
                        caseSha256: run.caseEvidence.sha256!,
                        designSha256: run.designEvidence.sha256!,
                        commit: run.source.commit,
                        dirty: false,
                    },
                    requirements: [{
                        scenarioId: "S1",
                        sourcePath: target, width: 1, height: 1,
                    }],
                });
                return {started: true, exitCode: 0, stdout: "initialized", stderr: "", timedOut: false, error: null};
            }
            if (command === "compare") {
                recordVisualComparison(visualDir, {
                    scenarioId: "S1", sourcePath: target, screenshotPath: screenshot,
                });
                return {started: true, exitCode: 0, stdout: "compared", stderr: "", timedOut: false, error: null};
            }
            const artifact = finalizeVisualComparisonArtifact(visualDir);
            return {
                started: true,
                exitCode: artifact.overall === "PASS" ? 0 : artifact.overall === "FAIL" ? 2 : 3,
                stdout: JSON.stringify(artifact), stderr: "", timedOut: false, error: null,
            };
        };
        const context = {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir};
        const browser = await executeQaRecord({
            id: "browser-snapshot", kind: "browser", scope: "browser", required: true,
            argv: ["snapshot"], effect: "read", expected: {exitCode: 0, stdoutIncludes: ["snapshot"]},
        }, context, {runProcess});
        const visual = await executeQaRecord({
            id: "visual-compare", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: readQaRun(fx.runDir).designEvidence.paths[0]!, screenshotPath: screenshot}],
        }, context, {runProcess});

        expect(calls.map((item) => item.argv)).toEqual([
            [process.execPath, "/runtime/bin/parax-browser.ts", "snapshot"],
            [process.execPath, "/runtime/bin/parax-visual-compare.ts", "init"],
            [process.execPath, "/runtime/bin/parax-visual-compare.ts", "compare"],
            [process.execPath, "/runtime/bin/parax-visual-compare.ts", "finalize"],
        ]);
        expect(calls[1]!.env).toMatchObject({
            VISUAL_COMPARISON_RUN_DIR: visualDir,
            VISUAL_COMPARISON_PLAN_FILE: run.plan!.path,
            VISUAL_COMPARISON_OWNER_TYPE: "qa",
            VISUAL_COMPARISON_OWNER_ID: run.runId,
        });
        expect(calls[2]!.env).toMatchObject({
            VISUAL_COMPARISON_SCENARIO_ID: "S1",
            VISUAL_COMPARISON_TARGET_PATH: target,
            VISUAL_COMPARISON_SCREENSHOT: screenshot,
        });
        expect(browser.status).toBe("PASS");
        expect(visual.status).toBe("PASS");
        expect(visual.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
        expect(visual.evidence[1]!.path).toBe(join(visualDir, "visual-comparisons.json"));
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
        createVisualComparisonArtifact({
            runDir: visualDir,
            owner: {type: "qa", id: run.runId},
            context: {
                plan: run.plan!.basename,
                caseSha256: run.caseEvidence.sha256!,
                designSha256: run.designEvidence.sha256!,
                commit: run.source.commit,
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: target, width: 1, height: 1,
            }],
        });
        recordVisualComparison(visualDir, {
            scenarioId: "S1", sourcePath: target, screenshotPath: screenshot,
        });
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
                const artifact = finalizeVisualComparisonArtifact(visualDir);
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
        createVisualComparisonArtifact({
            runDir: visualDir,
            owner: {type: "qa", id: run.runId},
            context: {
                plan: run.plan!.basename,
                caseSha256: run.caseEvidence.sha256!,
                designSha256: run.designEvidence.sha256!,
                commit: run.source.commit,
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: target, width: 1, height: 1,
            }],
        });
        recordVisualComparison(visualDir, {
            scenarioId: "S1", sourcePath: target, screenshotPath: screenshot,
        });
        finalizeVisualComparisonArtifact(visualDir);
        const artifactPath = join(visualDir, "visual-comparisons.json");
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
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
    });

    test("records approved visual targets above 2000px as UNVERIFIED without comparison", async () => {
        const fx = fixture(true);
        const visualDir = join(fx.runDir, "evidence", "visual");
        const screenshot = join(visualDir, "screenshots", "oversized.png");
        const oversized = Buffer.from(PNG);
        oversized.writeUInt32BE(2001, 16);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, oversized);
        const record = await executeQaRecord({
            id: "visual-too-wide", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: readQaRun(fx.runDir).designEvidence.paths[0]!, screenshotPath: screenshot}],
        }, {repoRoot: fx.root, runtimeRoot: "/runtime", runDir: fx.runDir}, {
            /**
             * 返回预设执行结果
             * @returns 进程结果
             */
            runProcess: async () => ({
                started: true,
                exitCode: 1,
                stdout: "",
                stderr: "visual target exceeds the 2000px Browser screenshot boundary",
                timedOut: false,
                error: null,
            }),
        });

        expect(record).toMatchObject({
            status: "UNVERIFIED",
            unverifiedReason: expect.stringMatching(/2000px/),
        });
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution"]);
    });

    test("runs QA init and visual execution against exact approved Plan paths", async () => {
        const fx = fixture(true);
        const initial = readQaRun(fx.runDir);
        const runtimeRoot = join(import.meta.dir, "..");
        const stateRoot = join(fx.root, "qa-state");
        const home = join(fx.root, "home");
        const temp = join(fx.root, "tmp");
        const casePath = join(stateRoot, "projects", "owner-repo", "tester-main-case-20260825-100000.md");
        mkdirSync(home);
        mkdirSync(temp);
        mkdirSync(dirname(casePath), {recursive: true});
        writeFileSync(casePath, readFileSync(join(dirname(fx.root), "state", "projects", "owner-repo", "tester-main-case-20260825-100000.md")));
        const initialized = Bun.spawnSync([process.execPath, join(runtimeRoot, "bin/parax-qa-run.ts"), "init"], {
            cwd: fx.root,
            env: {...process.env, HOME: home, TMPDIR: temp, PARAX_STATE_ROOT: stateRoot, SLUG: "owner-repo"},
            stdin: Buffer.from(JSON.stringify({
                owner: "qa", requestedTarget: "Dashboard", scopeLabels: ["visual"],
                planPath: initial.plan!.path, targetRevision: null, baselineRunId: null,
            })),
            stdout: "pipe", stderr: "pipe",
        });
        expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
        const created = JSON.parse(initialized.stdout.toString());
        const run = readQaRun(created.runDir);
        expect(run.designEvidence.paths).toEqual(initial.designEvidence.paths);
        expect(run.designEvidence.sha256).toBe(initial.designEvidence.sha256);
        const sourcePath = run.designEvidence.paths[0]!;
        const visualDir = join(created.runDir, "evidence", "visual");
        const screenshotPath = join(visualDir, "screenshots", "S1.png");
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshotPath, readFileSync(sourcePath));
        const record = await executeQaRecord({
            id: "dashboard-visual", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath, screenshotPath}],
        }, {repoRoot: fx.root, runtimeRoot, runDir: created.runDir});
        expect(record.status).toBe("PASS");
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
        const visual = readVisualComparisonArtifact(visualDir);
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
