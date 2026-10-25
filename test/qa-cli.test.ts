/**
 * @fileoverview 验证 QA CLI 在隔离仓库中的运行、恢复和证据合同
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {parseQaRunArgv} from "../bin/parax-qa-run.ts";
import {replaceApprovedMockups} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
/**
 * 构建 QA 报告夹具
 * @param status 最终状态
 * @returns 报告正文
 */
function qaReport(status: "PASS" | "FAIL" | "UNVERIFIED"): string {
    return [
        "# QA Report",
        "",
        "## Run Identity",
        "- Run: fixture",
        "",
        "## Requested Behavior and Scope",
        "- Scope: fixture",
        "",
        "## Scenario Coverage",
        "- Scenario: fixture",
        "",
        "## Executions",
        "- Execution: fixture",
        "",
        "## Findings",
        "- Findings: none",
        "",
        "## Fixes and Regression",
        "- Fixes: none",
        "",
        "## Deferred Work",
        "- Deferred: none",
        "",
        "## Final Status",
        status,
        "",
    ].join("\n");
}
const roots: string[] = [];
/**
 * 创建隔离的 QA 仓库夹具
 * @returns 仓库、状态根和环境
 */
function fixture(): {root: string; stateRoot: string; env: Record<string, string>} {
    const container = mkdtempSync(join(tmpdir(), "parax-qa-cli-"));
    roots.push(container);
    const root = join(container, "repo");
    expect(Bun.spawnSync(["git", "init", "-q", root], {cwd: container}).exitCode).toBe(0);
    expect(Bun.spawnSync(["git", "-C", root, "rev-parse", "--show-toplevel"], {cwd: container})
        .stdout.toString().trim()).toBe(root);
    writeFileSync(join(root, "tracked.txt"), "initial\n");
    expect(Bun.spawnSync(["git", "-C", root, "add", "tracked.txt"], {cwd: container}).exitCode).toBe(0);
    expect(Bun.spawnSync([
        "git", "-C", root, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test",
        "commit", "-qm", "initial",
    ], {cwd: container}).exitCode).toBe(0);
    const stateRoot = join(container, "state");
    return {
        root,
        stateRoot,
        env: {
            ...process.env,
            HOME: container,
            TMPDIR: container,
            PARAX_STATE_ROOT: stateRoot,
            SLUG: "owner-repo",
        } as Record<string, string>,
    };
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 执行 QA CLI
 * @param fx QA 夹具
 * @param args CLI 参数
 * @param input 可选 JSON 输入
 * @param env 环境覆盖值
 * @returns 子进程结果
 */
function cli(
    fx: ReturnType<typeof fixture>,
    args: string[],
    input?: unknown,
    env: Record<string, string> = {},
): ReturnType<typeof Bun.spawnSync> {
    return Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-qa-run.ts"), ...args], {
        cwd: fx.root,
        env: {...fx.env, ...env},
        stdin: input === undefined ? undefined : Buffer.from(`${JSON.stringify(input)}\n`),
        stdout: "pipe",
        stderr: "pipe",
    });
}

describe("QA run CLI", () => {
    test("parses only the closed command surface", () => {
        expect(parseQaRunArgv(["help"])).toEqual({ok: true, command: "help"});
        expect(parseQaRunArgv(["--help"])).toEqual({ok: true, command: "help"});
        expect(parseQaRunArgv(["-h"])).toEqual({ok: true, command: "help"});
        expect(parseQaRunArgv(["init"])).toEqual({ok: true, command: "init"});
        expect(parseQaRunArgv(["record"])).toEqual({ok: true, command: "record"});
        expect(parseQaRunArgv(["annotate"])).toEqual({ok: true, command: "annotate"});
        expect(parseQaRunArgv(["finalize"])).toEqual({ok: true, command: "finalize"});
        expect(parseQaRunArgv(["read"])).toEqual({ok: true, command: "read"});
        expect(parseQaRunArgv(["list"])).toEqual({ok: true, command: "list"});
        expect(parseQaRunArgv(["check-current"])).toEqual({ok: true, command: "check-current"});
        expect(parseQaRunArgv(["discard"])).toEqual({ok: true, command: "discard"});
        expect(parseQaRunArgv(["unknown"])).toMatchObject({ok: false});
        expect(parseQaRunArgv(["init", "extra"])).toMatchObject({ok: false});
    });

    test("prints exact machine-readable input contracts without run state", () => {
        const fx = fixture();
        const result = cli(fx, ["--help"]);
        expect(result.exitCode, result.stderr?.toString() ?? "").toBe(0);
        const help = JSON.parse(result.stdout?.toString() ?? "") as {
            commands: {
                init: {stdin: Record<string, unknown>};
                record: {executeCommand: {spec: Record<string, unknown>}};
                finalize: {env: string[]};
            };
            notes: string[];
        };
        expect(help.commands.init.stdin).toMatchObject({
            owner: expect.any(String),
            scopeLabels: ["<scope-id>"],
        });
        expect(help.commands.record.executeCommand.spec).toMatchObject({
            kind: "command",
            scope: "<one init.scopeLabels value>",
            required: true,
            argv: expect.any(Array),
            cwd: "<absolute-repository-path>",
            effect: "read | write",
            expected: {exitCode: 0},
        });
        expect(help.commands.finalize.env).toEqual(["QA_RUN_DIR", "QA_REPORT"]);
        expect(help.notes).toContain("Use init.runDir as QA_RUN_DIR.");
        expect(readFileSync(join(fx.root, "tracked.txt"), "utf8")).toBe("initial\n");
    });

    test("initializes, executes, finalizes, reads, and checks a standalone run", () => {
        const fx = fixture();
        const initialized = cli(fx, ["init"], {
            owner: "qa-only",
            requestedTarget: "CLI contract token=secret",
            scopeLabels: ["cli"],
            planPath: null,
            targetRevision: null,
            baselineRunId: null,
        });
        expect(initialized.exitCode, initialized.stderr?.toString() ?? "").toBe(0);
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string};
        expect(created.runDir).toContain("/qa-runs/");
        expect(readFileSync(join(created.runDir, "run.json"), "utf8")).not.toContain("secret");

        const recorded = cli(fx, ["record"], {
            type: "execute",
            spec: {
                id: "cli-contract",
                kind: "command",
                scope: "cli",
                required: true,
                argv: [process.execPath, "-e", "console.log('ready')"],
                cwd: fx.root,
                effect: "read",
                expected: {exitCode: 0, stdoutIncludes: ["ready"]},
            },
        }, {QA_RUN_DIR: created.runDir});
        expect(recorded.exitCode, recorded.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(recorded.stdout?.toString() ?? "")).toMatchObject({status: "PASS"});

        const report = join(fx.stateRoot, "staged-report.md");
        writeFileSync(report, qaReport("PASS"));
        const finalized = cli(fx, ["finalize"], undefined, {
            QA_RUN_DIR: created.runDir,
            QA_REPORT: report,
        });
        expect(finalized.exitCode, finalized.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(finalized.stdout?.toString() ?? "")).toMatchObject({state: "finalized", overall: "PASS"});

        const read = cli(fx, ["read"], undefined, {QA_RUN_DIR: created.runDir});
        expect(read.exitCode, read.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(read.stdout?.toString() ?? "")).toMatchObject({runId: expect.any(String), overall: "PASS"});
        const current = cli(fx, ["check-current"], undefined, {QA_RUN_DIR: created.runDir});
        expect(current.exitCode, current.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(current.stdout?.toString() ?? "")).toMatchObject({current: true, overall: "PASS"});
    });

    test.each([
        ["qa", "PASS", 0],
        ["qa-only", "FAIL", 2],
        ["ship", "UNVERIFIED", 3],
    ] as const)("%s maintains the same report through finalization as %s", (owner, status, exitCode) => {
        const fx = fixture();
        const initialized = cli(fx, ["init"], {
            owner,
            requestedTarget: "incremental report",
            scopeLabels: ["cli"],
            planPath: null,
            targetRevision: null,
            baselineRunId: null,
        });
        expect(initialized.exitCode, initialized.stderr?.toString() ?? "").toBe(0);
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string};
        const report = join(created.runDir, "report.md");
        const draft = qaReport("PASS").replace("\nPASS\n", "\nChecks pending\n");
        writeFileSync(report, draft);
        const open = cli(fx, ["read"], undefined, {QA_RUN_DIR: created.runDir});
        expect(open.exitCode, open.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(open.stdout?.toString() ?? "")).toMatchObject({state: "open", report: null});
        expect(readFileSync(report, "utf8")).toBe(draft);
        const input = status === "UNVERIFIED"
            ? {type: "unverified", id: "report-check", kind: "command", scope: "cli", reason: "No safe executable target"}
            : {
                type: "execute",
                spec: {
                    id: "report-check", kind: "command", scope: "cli", required: true,
                    argv: [process.execPath, "-e", `process.exit(${status === "FAIL" ? 1 : 0})`],
                    cwd: fx.root, effect: "read", expected: {exitCode: 0},
                },
            };
        const recorded = cli(fx, ["record"], input, {QA_RUN_DIR: created.runDir});
        expect(recorded.exitCode, recorded.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(recorded.stdout?.toString() ?? "")).toMatchObject({status});
        writeFileSync(report, qaReport(status));
        const finalized = cli(fx, ["finalize"], undefined, {QA_RUN_DIR: created.runDir, QA_REPORT: report});
        expect(finalized.exitCode, finalized.stderr?.toString() ?? "").toBe(exitCode);
        expect(JSON.parse(finalized.stdout?.toString() ?? "")).toMatchObject({state: "finalized", overall: status, report: {path: report}});
        const read = cli(fx, ["read"], undefined, {QA_RUN_DIR: created.runDir});
        expect(read.exitCode, read.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(read.stdout?.toString() ?? "")).toMatchObject({state: "finalized", overall: status});
        expect(readFileSync(report, "utf8")).toBe(qaReport(status));
    });

    test("derives and validates exact Plan, CASE, and Design identities", () => {
        const fx = fixture();
        const plan = join(
            fx.root,
            "tester-main-plan-20260825-110000.md",
        );
        const casePath = join(fx.stateRoot, "projects", "owner-repo", "tester-main-case-20260825-110000.md");
        const imagePath = join(fx.root, "approved image\\part|health.png");
        writeFileSync(imagePath, PNG);
        writeFileSync(plan, replaceApprovedMockups("# Plan\n", {mockups: [{
            screen: "Health",
            path: imagePath,
            direction: "Compact status",
            notes: "Show the result clearly",
        }]}));
        mkdirSync(dirname(casePath), {recursive: true});
        writeFileSync(casePath, [
            "### S1: Health contract",
            `<!-- parax-visual-target: ${imagePath} -->`,
            "Given the API is running",
            "When the health endpoint is requested",
            "Then status 200 is returned",
            "",
        ].join("\n"));
        const initialized = cli(fx, ["init"], {
            owner: "qa",
            requestedTarget: "API contract",
            scopeLabels: ["http"],
            planPath: plan,
            targetRevision: null,
            baselineRunId: null,
        });
        expect(initialized.exitCode, initialized.stderr?.toString() ?? "").toBe(0);
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string; run: Record<string, unknown>};
        expect(created.run).toMatchObject({
            plan: {
                path: plan,
                basename: "tester-main-plan-20260825-110000.md",
                sha256: expect.any(String),
            },
            caseEvidence: {status: "VALID", sha256: expect.any(String)},
            designEvidence: {sha256: expect.any(String), paths: [imagePath]},
        });

        writeFileSync(casePath, [
            "### S1: Health contract",
            `<!-- parax-visual-target: ${imagePath} -->`,
            "Given the API is running",
            "When the health endpoint is requested",
            "",
        ].join("\n"));
        const invalid = cli(fx, ["init"], {
            owner: "qa",
            requestedTarget: "API contract",
            scopeLabels: ["http"],
            planPath: plan,
            targetRevision: null,
            baselineRunId: null,
        });
        expect(invalid.exitCode).not.toBe(0);
        expect(invalid.stderr?.toString() ?? "").toContain("invalid CASE ### S1: Health contract: Missing Then");
    });

    test("reads the independent CASE named after the exact Plan and stops on a broken one", () => {
        const fx = fixture();
        const plan = join(fx.root, "tester-main-plan-20260825-130000.md");
        const casePath = join(fx.stateRoot, "projects", "owner-repo", "tester-main-case-20260825-130000.md");
        mkdirSync(dirname(casePath), {recursive: true});
        const scenario = "### S1: Service result\nGiven the service is available\nWhen the result is requested\nThen the result is ready\n";
        /**
         * 生成 Plan Case Review 一行带链接的评审报告
         * @param link 报告里的 CASE 链接
         * @returns 评审报告一节
         */
        const report = (link: string): string => [
            "## PARAX REVIEW REPORT",
            "",
            "| Review | Trigger | Why | Runs | Status | Findings |",
            "|---|---|---|---|---|---|",
            `| Plan Case Review | \`/parax:plan-case-review\` | Confirmed business scenarios | 1 | clean | [case](<${link}>) |`,
            "",
        ].join("\n");
        /**
         * 用当前 Plan 初始化 QA 运行
         * @returns 子进程结果
         */
        const init = (): ReturnType<typeof Bun.spawnSync> => cli(fx, ["init"], {
            owner: "qa-only",
            requestedTarget: "case source",
            scopeLabels: ["service"],
            planPath: plan,
            targetRevision: null,
            baselineRunId: null,
        });

        writeFileSync(plan, `# Plan\n\n## PARAX CASE REPORT\n\n${scenario}`);
        const absent = init();
        expect(absent.exitCode, absent.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(absent.stdout?.toString() ?? "").run.caseEvidence).toEqual({status: "NOT_PROVIDED", sha256: null});

        writeFileSync(plan, "# Plan\n\n## Problem Statement\n\nBuild it.\n");
        writeFileSync(casePath, scenario);
        const unlinked = init();
        expect(unlinked.exitCode, unlinked.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(unlinked.stdout?.toString() ?? "").run.caseEvidence.status).toBe("VALID");

        writeFileSync(plan, `# Plan\n\n## Problem Statement\n\nBuild it.\n\n${report(join(fx.root, "other-case.md"))}`);
        const wrongLink = init();
        expect(wrongLink.exitCode).not.toBe(0);
        expect(wrongLink.stderr?.toString() ?? "").toContain("Plan Case Review link does not match the selected Plan CASE path");

        writeFileSync(casePath, `### S1: Service result\n<!-- parax-visual-target: ${join(fx.root, "unknown.png")} -->\nGiven the service is available\nWhen the result is requested\nThen the result is ready\n`);
        writeFileSync(plan, `# Plan\n\n## Problem Statement\n\nBuild it.\n\n${report(casePath)}`);
        const unknownTarget = init();
        expect(unknownTarget.exitCode).not.toBe(0);
        expect(unknownTarget.stderr?.toString() ?? "").toContain("invalid CASE visual target");

        rmSync(casePath);
        const missing = init();
        expect(missing.exitCode).not.toBe(0);
        expect(missing.stderr?.toString() ?? "").toContain("referenced CASE file is missing");
    });

    test("owns an exact visual init, compare, finalize, and QA evidence reference", () => {
        const fx = fixture();
        const plan = join(fx.root, "tester-main-plan-20260825-100000.md");
        const casePath = join(fx.stateRoot, "projects", "owner-repo", "tester-main-case-20260825-100000.md");
        const sourcePath = join(fx.root, "approved image\\part|dashboard.png");
        writeFileSync(sourcePath, PNG);
        writeFileSync(plan, replaceApprovedMockups("# Plan\n", {mockups: [{
            screen: "Dashboard",
            path: sourcePath,
            direction: "Approved dashboard",
            notes: "Keep the summary visible",
        }]}));
        mkdirSync(dirname(casePath), {recursive: true});
        writeFileSync(casePath, `### S1: Dashboard ready
<!-- parax-visual-target: ${sourcePath} -->
Given the dashboard is open
When data loads
Then the approved dashboard is visible
`);
        const initialized = cli(fx, ["init"], {
            owner: "qa-only",
            requestedTarget: "dashboard visual",
            scopeLabels: ["visual"],
            planPath: plan,
            targetRevision: null,
            baselineRunId: null,
        });
        expect(initialized.exitCode, initialized.stderr?.toString() ?? "").toBe(0);
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string};
        const screenshot = join(
            created.runDir,
            "evidence",
            "visual",
            "screenshots",
            "S1.png",
        );
        mkdirSync(join(created.runDir, "evidence", "visual", "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);

        const recorded = cli(fx, ["record"], {
            type: "execute",
            spec: {
                id: "dashboard-visual",
                kind: "visual",
                scope: "visual",
                required: true,
                comparisons: [{
                    scenarioId: "S1",
                    sourcePath,
                    screenshotPath: screenshot,
                }],
            },
        }, {QA_RUN_DIR: created.runDir});
        expect(recorded.exitCode, recorded.stderr?.toString() ?? "").toBe(0);
        const record = JSON.parse(recorded.stdout?.toString() ?? "") as {
            status: string;
            evidence: Array<{kind: string; path: string}>;
        };
        expect(record.status).toBe("PASS");
        expect(record.evidence.map((item) => item.kind)).toEqual(["execution", "visual"]);
        expect(record.evidence[1]!.path).toBe(join(
            created.runDir, "evidence", "visual", "visual-comparisons.json",
        ));
        expect(JSON.parse(readFileSync(record.evidence[1]!.path, "utf8"))).toMatchObject({
            owner: {type: "qa"},
            status: "finalized",
            overall: "PASS",
        });

        const report = join(fx.stateRoot, "visual-report.md");
        writeFileSync(report, qaReport("PASS"));
        const finalized = cli(fx, ["finalize"], undefined, {
            QA_RUN_DIR: created.runDir,
            QA_REPORT: report,
        });
        expect(finalized.exitCode, finalized.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(finalized.stdout?.toString() ?? "")).toMatchObject({overall: "PASS"});
    });

    test("resumes only an exact open Plan identity and gives a changed Plan a new run ID", () => {
        const fx = fixture();
        const plan = join(
            fx.root,
            "tester-main-plan-20260825-120000.md",
        );
        const original = [
            "# Plan",
            "",
            "## PARAX CASE REPORT",
            "",
            "### S1: Service result",
            "Given the service is available",
            "When the result is requested",
            "Then the result is ready",
            "",
        ].join("\n");
        writeFileSync(plan, original);
        const initInput = {
            owner: "qa-only",
            requestedTarget: "resume contract",
            scopeLabels: ["service"],
            planPath: plan,
            targetRevision: null,
            baselineRunId: null,
        };
        const first = JSON.parse(cli(fx, ["init"], initInput).stdout?.toString() ?? "") as {
            runDir: string;
            run: {runId: string};
        };
        const recordInput = {
            type: "execute",
            spec: {
                id: "service-contract",
                kind: "command",
                scope: "service",
                required: true,
                argv: [process.execPath, "-e", "console.log('ready')"],
                cwd: fx.root,
                effect: "read",
                expected: {exitCode: 0, stdoutIncludes: ["ready"]},
            },
        };

        writeFileSync(plan, original.replace("Then the result is ready", "Then the changed result is ready"));
        const stale = cli(fx, ["record"], recordInput, {QA_RUN_DIR: first.runDir});
        expect(stale.exitCode).not.toBe(0);
        expect(stale.stderr?.toString() ?? "").toMatch(/Plan|CASE|identity|current/i);

        const restarted = JSON.parse(cli(fx, ["init"], initInput).stdout?.toString() ?? "") as {
            run: {runId: string};
        };
        expect(restarted.run.runId).not.toBe(first.run.runId);

        writeFileSync(plan, original);
        const resumed = cli(fx, ["record"], recordInput, {QA_RUN_DIR: first.runDir});
        expect(resumed.exitCode, resumed.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(resumed.stdout?.toString() ?? "")).toMatchObject({status: "PASS"});

        const report = join(fx.stateRoot, "resume-report.md");
        writeFileSync(report, qaReport("PASS"));
        writeFileSync(plan, original.replace("Then the result is ready", "Then the stale result is ready"));
        const staleFinalize = cli(fx, ["finalize"], undefined, {
            QA_RUN_DIR: first.runDir,
            QA_REPORT: report,
        });
        expect(staleFinalize.exitCode).not.toBe(0);
        expect(staleFinalize.stderr?.toString() ?? "").toMatch(/Plan|CASE|identity|current/i);

        writeFileSync(plan, original);
        const finalized = cli(fx, ["finalize"], undefined, {
            QA_RUN_DIR: first.runDir,
            QA_REPORT: report,
        });
        expect(finalized.exitCode, finalized.stderr?.toString() ?? "").toBe(0);
    });

    test("records typed repair annotations through the CLI", () => {
        const fx = fixture();
        const initialized = cli(fx, ["init"], {
            owner: "qa",
            requestedTarget: "repair annotations",
            scopeLabels: ["service"],
            planPath: null,
            targetRevision: null,
            baselineRunId: null,
        });
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string};
        const recorded = cli(fx, ["record"], {
            type: "execute",
            spec: {
                id: "service-red",
                kind: "command",
                scope: "service",
                required: true,
                argv: [process.execPath, "-e", "process.exit(1)"],
                cwd: fx.root,
                effect: "read",
                expected: {exitCode: 0},
            },
        }, {QA_RUN_DIR: created.runDir});
        expect(recorded.exitCode, recorded.stderr?.toString() ?? "").toBe(0);

        const annotations = [
            {kind: "supersede", value: {executionId: "service-red"}},
            {kind: "issue", value: {id: "wrong-result", executionId: "service-red", summary: "Wrong result", disposition: "fixed"}},
            {kind: "fix", value: {issueId: "wrong-result", summary: "Correct result", files: ["src/service.ts"]}},
            {kind: "regression", value: {issueId: "wrong-result", command: "bun test service", status: "RED", executionId: "service-red"}},
            {kind: "todo", value: {issueId: "wrong-result", id: "todo-1", status: "pending-ship"}},
            {kind: "commit", value: {issueId: "wrong-result", commit: "d".repeat(40)}},
        ];
        for (const annotation of annotations) {
            const result = cli(fx, ["annotate"], annotation, {QA_RUN_DIR: created.runDir});
            expect(result.exitCode, result.stderr?.toString() ?? "").toBe(0);
        }
        const unknown = cli(fx, ["annotate"], {kind: "unknown", value: {}}, {QA_RUN_DIR: created.runDir});
        expect(unknown.exitCode).not.toBe(0);
        expect(unknown.stderr?.toString() ?? "").toMatch(/annotation|unknown/i);
        const run = JSON.parse(cli(fx, ["read"], undefined, {QA_RUN_DIR: created.runDir}).stdout?.toString() ?? "");
        expect(run).toMatchObject({
            executions: [{id: "service-red", terminal: false}],
            issues: [{id: "wrong-result"}],
            fixes: [{issueId: "wrong-result"}],
            regressions: [{status: "RED"}],
            todos: [{id: "todo-1"}],
            commits: [{commit: "d".repeat(40)}],
        });
    });

    test("fails closed for incomplete or malformed QA run candidates", () => {
        const fx = fixture();
        const empty = cli(fx, ["list"]);
        expect(empty.exitCode, empty.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(empty.stdout?.toString() ?? "")).toEqual({runs: []});

        const runDir = join(
            fx.stateRoot,
            "projects",
            "owner-repo",
            "qa-runs",
            crypto.randomUUID(),
        );
        mkdirSync(runDir, {recursive: true});
        const incomplete = cli(fx, ["list"]);
        expect(incomplete.exitCode).not.toBe(0);
        expect(incomplete.stdout?.toString() ?? "").toBe("");
        expect(incomplete.stderr?.toString() ?? "").toMatch(/incomplete|run\.json/i);

        writeFileSync(join(runDir, "run.json"), "{}\n");
        for (const command of ["list", "read", "check-current", "finalize"]) {
            const env: Record<string, string> = command === "list"
                ? {}
                : {
                    QA_RUN_DIR: runDir,
                    QA_REPORT: join(fx.stateRoot, "staged-report.md"),
                };
            const result = cli(fx, [command], undefined, env);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout?.toString() ?? "").toBe("");
            expect(result.stderr?.toString() ?? "").toMatch(/QA run|schema|run\.json/i);
        }
        expect(readFileSync(join(runDir, "run.json"), "utf8")).toBe("{}\n");
    });

    test("lists open recovery candidates and discards only the exact open run", () => {
        const fx = fixture();
        const initialized = cli(fx, ["init"], {
            owner: "qa-only",
            requestedTarget: "recovery",
            scopeLabels: ["service"],
            planPath: null,
            targetRevision: null,
            baselineRunId: null,
        });
        const created = JSON.parse(initialized.stdout?.toString() ?? "") as {runDir: string};
        const listed = cli(fx, ["list"]);
        expect(listed.exitCode, listed.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(listed.stdout?.toString() ?? "").runs).toHaveLength(1);
        const discarded = cli(fx, ["discard"], undefined, {QA_RUN_DIR: created.runDir});
        expect(discarded.exitCode, discarded.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(discarded.stdout?.toString() ?? "")).toEqual({discarded: true});
        expect(JSON.parse(cli(fx, ["list"]).stdout?.toString() ?? "").runs).toEqual([]);
    });
});
