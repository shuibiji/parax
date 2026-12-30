/**
 * @fileoverview 验证 QA CLI 在隔离仓库中的运行、恢复和证据合同
 */
import {seedPlan, seedCase, planBody} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join, normalize} from "node:path";

import {readQaRun} from "../lib/services/qa";
import {readVisualComparison} from "../lib/services/qa-visual-comparison";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {findProject, withParaxDbReadOnly, withProjectWrite} from "../lib/db";
import {replaceApprovedMockups} from "../lib/services/plan.ts";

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
    expect(normalize(Bun.spawnSync(["git", "-C", root, "rev-parse", "--show-toplevel"], {cwd: container})
        .stdout.toString().trim())).toBe(root);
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
            PARAX_PROJECT_SLUG: "owner-repo",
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

/**
 * 发布加法需求并取回独立用例应使用的路径
 * @param fx 隔离仓库和运行环境
 */
function formalInputs(fx: ReturnType<typeof fixture>) {
    const plan = publishCasePlan(ROOT, fx.root, fx.env, "Return the requested result.", "The result is ready.");
    const body = planBody(join(fx.stateRoot, "projects", "owner-repo"), plan);
    return {plan, body, casePath: plan.replace("parax-plan:", "parax-case:")};
}

describe("QA run CLI", () => {
    test("parses only the closed command surface", () => {
        const fx = fixture();
        const help = cli(fx, ["help"]);
        expect(help.exitCode).toBe(0);
        expect(cli(fx, ["-h"]).stdout!.toString()).toBe(help.stdout!.toString());
        expect(cli(fx, ["--help"]).stdout!.toString()).toBe(help.stdout!.toString());
        expect(Object.keys(JSON.parse(help.stdout!.toString()).commands)).toEqual([
            "help", "init", "record", "annotate", "finalize", "read", "list", "check-current", "discard",
        ]);
        expect(cli(fx, ["unknown"]).exitCode).toBe(2);
        expect(cli(fx, ["init", "extra"]).exitCode).toBe(2);
        expect(existsSync(fx.stateRoot)).toBe(false);
    });

    test("prints exact machine-readable input contracts without run state", () => {
        const fx = fixture();
        const result = cli(fx, ["--help"]);
        expect(result.exitCode, result.stderr?.toString() ?? "").toBe(0);
        const help = JSON.parse(result.stdout?.toString() ?? "") as {
            commands: {
                init: {stdin: Record<string, unknown>};
                record: {executeCommand: {spec: Record<string, unknown>}};
                annotate: {stdinByKind: Record<string, unknown>};
                "check-current": {optionalEnv: string[]};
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
        expect(help.commands.record).toMatchObject({executeHttp: {spec: {mutationApproved: false}}});
        expect(help.commands.annotate.stdinByKind).toMatchObject({
            issue: {value: {disposition: "fixed | open | deferred"}},
            todo: {value: {status: "pending-ship | deferred"}},
        });
        expect(help.commands["check-current"].optionalEnv).toContain("QA_TARGET_REVISION");
        expect(help.commands.finalize.env).toEqual(["QA_RUN_DIR", "QA_REPORT"]);
        expect(help.notes).toContain("Use init.runDir as QA_RUN_DIR.");
        expect(help.notes).toContain("qa-only and ship allow only issue annotations with disposition open or deferred."
            + " They reject fixed issues and supersede, fix, regression, todo, and commit annotations.");
        expect(readFileSync(join(fx.root, "tracked.txt"), "utf8")).toBe("initial\n");
    });

    test("redacts plain API and private key assignments in the stored target", () => {
        const fx = fixture();
        const result = cli(fx, ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: "api_key=one private-key: two apiKey=three private_key=four",
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe(
            "api_key=[REDACTED] private-key=[REDACTED] apiKey=[REDACTED] private_key=[REDACTED]",
        );
    });

    test("redacts underscore-delimited credentials in command assertions and evidence", () => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner: "qa", scopeLabels: ["cli"], requestedTarget: "output"});
        expect(init.exitCode, init.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(init.stdout!.toString());
        const text = "access_token=one refresh_token=two db_password=three client_secret=four ready";
        writeFileSync(join(fx.root, "output.txt"), text);
        const result = cli(fx, ["record"], {type: "execute", spec: {
            id: "output", kind: "command", scope: "cli", required: true, cwd: fx.root, effect: "read",
            argv: [process.execPath, "-e", "process.stdout.write(await Bun.file('output.txt').text())"],
            expected: {stdoutIncludes: [text]},
        }}, {QA_RUN_DIR: runDir});
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const record = JSON.parse(result.stdout!.toString());
        const redacted = "access_token=[REDACTED] refresh_token=[REDACTED] db_password=[REDACTED] client_secret=[REDACTED] ready";
        expect(record).toMatchObject({status: "PASS", assertions: [{passed: true, expected: redacted, actual: redacted}]});
        expect(JSON.parse(readFileSync(record.evidence[0].path, "utf8")).stdout).toBe(redacted);
    });

    test("redacts the entire quoted key value and preserves surrounding text", () => {
        const fx = fixture();
        const result = cli(fx, ["init"], {
            owner: "qa", scopeLabels: ["cli"],
            requestedTarget: `api-key='first part' private_key="header line\nfixture\nfooter line" Bearer token="demo value" ready`,
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe("api-key=[REDACTED] private_key=[REDACTED] Bearer token=[REDACTED] ready");
    });

    test("does not consume the next authorization header as an empty key value", () => {
        const fx = fixture();
        const result = cli(fx, ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: "api_key=\nAuthorization: Bearer demo",
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe("api_key=\nAuthorization=[REDACTED]");
    });

    test.each([undefined, "", " "])("binds the first QA run to its Git remote with project override %j", (override) => {
        const fx = fixture();
        if (override === undefined) {
            delete fx.env.PARAX_PROJECT_SLUG;
        } else {
            fx.env.PARAX_PROJECT_SLUG = override;
        }
        delete fx.env.SLUG;
        expect(Bun.spawnSync(["git", "remote", "add", "origin", "https://example.test/qa/widget.git"], {cwd: fx.root}).exitCode).toBe(0);
        const result = cli(fx, ["init"], {owner: "qa", scopeLabels: ["cli"], requestedTarget: "check"});
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        expect(withParaxDbReadOnly(fx.stateRoot, db => findProject(db, "qa-widget")?.git_remote)).toBe("example.test/qa/widget");
        expect(Bun.spawnSync(["git", "remote", "set-url", "origin", "https://other.test/qa/widget.git"], {cwd: fx.root}).exitCode).toBe(0);
        const other = cli(fx, ["list"]);
        expect(other.exitCode).toBe(1);
        expect(other.stderr!.toString()).toContain('Project slug "qa-widget" belongs to a different Git remote');
    });

    test("uses the database project slug for init, read and list without relaxing run IDs", () => {
        const fx = fixture();
        fx.env.PARAX_PROJECT_SLUG = " ";
        fx.env.SLUG = " _demo ";
        const result = cli(fx, ["init"], {owner: "qa", scopeLabels: ["cli"], requestedTarget: "check"});
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const created = JSON.parse(result.stdout!.toString());
        expect(created.runDir).toBe(join(fx.stateRoot, "projects", "_demo", "qa-runs", created.run.runId));
        expect(readQaRun(created.runDir)).toEqual(created.run);
        expect(JSON.parse(cli(fx, ["list"]).stdout!.toString()).runs).toEqual([created]);
        expect(() => readQaRun(join(dirname(created.runDir), "_demo"))).toThrow("invalid QA run directory");
    });

    test.each(["read", "check-current"])("%s rejects a dot-only project override before reading a valid run", (command) => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["cli"]});
        const {runDir} = JSON.parse(init.stdout!.toString());
        const result = cli(fx, [command], undefined, {
            QA_RUN_DIR: runDir, PARAX_PROJECT_SLUG: command === "read" ? " .. " : " ", SLUG: " .. ",
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr!.toString()).toContain("Invalid project slug");
        expect(result.stdout!.toString()).toBe("");
    });

    test("passes the fallback slug to Plan validation", () => {
        const fx = fixture();
        const {plan} = formalInputs(fx);
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["cli"], planPath: plan},
            {PARAX_PROJECT_SLUG: "", SLUG: "owner-repo"});
        expect(init.exitCode, init.stderr!.toString()).toBe(0);
        expect(JSON.parse(init.stdout!.toString()).run.plan.path).toBe(plan);
    });

    test("passes the trimmed fallback slug to Browser records", () => {
        const fx = fixture();
        fx.env.PARAX_PROJECT_SLUG = " ";
        fx.env.SLUG = " _demo ";
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["cli"]});
        const {runDir} = JSON.parse(init.stdout!.toString());
        const record = cli(fx, ["record"], {type: "execute", spec: {
            id: "status", kind: "browser", scope: "cli", required: true, argv: ["status"], effect: "read",
            expected: {exitCode: 0, stdoutIncludes: ['"slug":"_demo"']},
        }}, {QA_RUN_DIR: runDir, PARAX_BROWSER_EXECUTABLE_PATH: join(fx.root, "missing-browser")});
        expect(record.exitCode, record.stderr!.toString()).toBe(0);
        expect(JSON.parse(record.stdout!.toString()).status).toBe("PASS");
    });

    test("prefers the trimmed project slug over SLUG", () => {
        const fx = fixture();
        const result = cli(fx, ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: "check",
        }, {PARAX_PROJECT_SLUG: " .demo ", SLUG: "stale"});
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir, run} = JSON.parse(result.stdout!.toString());
        expect(runDir).toBe(join(fx.stateRoot, "projects", ".demo", "qa-runs", run.runId));
    });

    test("redacts query and SPA route credentials in the stored target", () => {
        const result = cli(fixture(), ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: "https://example.test/?keyword=red&code=demo#/callback?token=private&view=list",
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe("https://example.test/?keyword=red&code=%5BREDACTED%5D#/callback?token=%5BREDACTED%5D&view=list");
    });

    test("keeps surrounding quotes while redacting quoted query and route credentials", () => {
        const result = cli(fixture(), ["init"], {
            owner: "qa", scopeLabels: ["cli"],
            requestedTarget: `visit "https://example.test/?code='demo value'&view=list#/callback?token="one&two#three"&next=end" now`,
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe(
            'visit "https://example.test/?code=%5BREDACTED%5D&view=list#/callback?token=%5BREDACTED%5D&next=end" now',
        );
    });

    test("keeps an apostrophe in the URL path and surrounding single quotes when redacting a route code", () => {
        const result = cli(fixture(), ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: "visit 'https://example.test/books/O'Reilly#/callback?code=demo', then retry",
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(readQaRun(runDir).target.requested).toBe("visit 'https://example.test/books/O'Reilly#/callback?code=%5BREDACTED%5D', then retry");
    });

    test.each(["YQ==", ""])("preserves the next JSON field after a URL token ending in %j", (token) => {
        const result = cli(fixture(), ["init"], {
            owner: "qa", scopeLabels: ["cli"], requestedTarget: `{"url":"https://example.test/?token=${token}","status":"ok"}`,
        });
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(result.stdout!.toString());
        expect(JSON.parse(readQaRun(runDir).target.requested)).toEqual({url: "https://example.test/?token=%5BREDACTED%5D", status: "ok"});
    });

    test.each(["record", "annotate", "finalize", "discard"])("rejects another project's open run before %s", (command) => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["cli"]});
        const {runDir, run} = JSON.parse(init.stdout!.toString());
        const input = command === "record" ? {type: "not_applicable", kind: "command", id: "check", scope: "cli"}
            : {kind: "supersede", value: {executionId: "check"}};
        const result = cli(fx, [command], input, {QA_RUN_DIR: runDir, PARAX_PROJECT_SLUG: "other"});
        expect(result.exitCode).toBe(1);
        expect(result.stderr!.toString()).toContain("QA_RUN_DIR must belong to the current project");
        expect(readQaRun(runDir)).toEqual(run);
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
        expect(dirname(created.runDir)).toBe(join(fx.stateRoot, "projects", "owner-repo", "qa-runs"));
        expect(JSON.stringify(readQaRun(created.runDir))).not.toContain("secret");

        const recorded = cli(fx, ["record"], {
            type: "execute",
            spec: {
                id: "cli-contract",
                kind: "command",
                scope: "cli",
                required: true,
                argv: [process.execPath, "-e", "process.stdout.write(await Bun.file(process.argv[1]).text())", "tracked.txt"],
                cwd: fx.root,
                effect: "read",
                expected: {exitCode: 0, stdoutIncludes: ["initial"]},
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
        expect(JSON.parse(current.stdout?.toString() ?? "")).toMatchObject({current: true, overall: "PASS", reasons: []});
        writeFileSync(join(fx.root, "tracked.txt"), "changed\n");
        const dirty = cli(fx, ["check-current"], undefined, {QA_RUN_DIR: created.runDir});
        expect(dirty.exitCode).toBe(3);
        expect(JSON.parse(dirty.stdout?.toString() ?? "")).toMatchObject({current: false, overall: "PASS", reasons: [expect.stringContaining("Worktree")]});
    });

    test("rejects a relative state root and checks the execution ID before repeating a write from a subdirectory", () => {
        const fx = fixture();
        const sub = {...fx, root: join(fx.root, "nested")};
        mkdirSync(sub.root);
        const init = {owner: "qa", requestedTarget: "counter", scopeLabels: ["cli"], planPath: null};
        const invalid = cli(sub, ["init"], init, {PARAX_STATE_ROOT: "relative-state"});
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stderr!.toString()).toMatch(/absolute/i);
        const created = cli(sub, ["init"], init);
        expect(created.exitCode, created.stderr!.toString()).toBe(0);
        const {runDir} = JSON.parse(created.stdout!.toString());
        const spec = {id: "once", kind: "command", scope: "cli", required: true, effect: "write", mutationApproved: true,
            argv: [process.execPath, "-e", "require('fs').appendFileSync('count', 'x'); console.log('token=fixture-secret ready')"],
            cwd: fx.root, expected: {stdoutIncludes: ["ready"]}};
        const env = {QA_RUN_DIR: runDir};
        const first = cli(sub, ["record"], {type: "execute", spec}, env);
        expect(first.exitCode, first.stderr!.toString()).toBe(0);
        expect(JSON.parse(first.stdout!.toString()).status).toBe("PASS");
        expect(first.stdout!.toString()).not.toContain("fixture-secret");
        const stored = JSON.stringify(readQaRun(runDir));
        expect(stored).not.toContain("fixture-secret");
        expect(JSON.parse(stored).source.dirty).toBe(true);
        const retry = cli(sub, ["record"], {type: "execute", spec}, env);
        expect(retry.exitCode).toBe(1);
        expect(retry.stderr!.toString()).toContain("identity conflict");
        expect(readFileSync(join(fx.root, "count"), "utf8")).toBe("x");
    });

    test.each(["qa-only", "ship"])("%s rejects a clean HEAD change before recording PASS", (owner) => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner, requestedTarget: "checkout", scopeLabels: ["cli"]});
        const {runDir, run} = JSON.parse(init.stdout!.toString());
        const result = cli(fx, ["record"], {type: "execute", spec: {
            id: "head-change", kind: "command", scope: "cli", required: true, effect: "read", cwd: fx.root,
            argv: ["git", "-c", "user.name=QA Test", "-c", "user.email=qa@example.test", "commit", "--allow-empty", "-qm", "change HEAD"],
            expected: {exitCode: 0},
        }}, {QA_RUN_DIR: runDir});
        expect(Bun.spawnSync(["git", "rev-parse", "HEAD"], {cwd: fx.root}).stdout.toString().trim()).not.toBe(run.source.commit);
        expect(Bun.spawnSync(["git", "status", "--porcelain"], {cwd: fx.root}).stdout.toString()).toBe("");
        expect(result.exitCode).toBe(1);
        expect(result.stderr!.toString()).toContain(`${owner} checkout mutation detected`);
        expect(readQaRun(runDir).executions).toEqual([]);
    });

    test("detects a read-only command that changes an initially dirty checkout to clean", () => {
        const fx = fixture();
        writeFileSync(join(fx.root, "tracked.txt"), "pending\n");
        const created = cli(fx, ["init"], {owner: "qa-only", requestedTarget: "tracked file", scopeLabels: ["cli"]});
        expect(created.exitCode).toBe(0);
        const {runDir} = JSON.parse(created.stdout!.toString());
        const result = cli(fx, ["record"], {type: "execute", spec: {
            id: "unexpected-write", kind: "command", scope: "cli", required: true, effect: "read", cwd: fx.root,
            argv: [process.execPath, "-e", "await Bun.write('tracked.txt', 'initial\\n')"], expected: {exitCode: 0},
        }}, {QA_RUN_DIR: runDir});
        expect(result.exitCode).toBe(1);
        expect(result.stderr!.toString()).toContain("checkout mutation detected");
        expect(readQaRun(runDir).executions).toEqual([]);
    });

    test("records an advisory failure without granting repair or sealing an optional-only run", () => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "local exports", scopeLabels: ["cli"]});
        const {runDir} = JSON.parse(init.stdout?.toString() ?? "");
        const env = {QA_RUN_DIR: runDir, QA_REPORT: join(runDir, "report.md")};
        const spec = {id: "advisory", kind: "command", scope: "cli", required: false, effect: "read", cwd: fx.root,
            argv: [process.execPath, "-e", "process.stdout.write(await Bun.file(process.argv[1]).text())", "tracked.txt"], expected: {stdoutIncludes: ["extra"]}};
        const advisory = cli(fx, ["record"], {type: "execute", spec}, env);
        expect(advisory.exitCode, advisory.stderr?.toString()).toBe(0);
        const failed = JSON.parse(advisory.stdout?.toString() ?? "");
        expect(failed).toMatchObject({required: false, status: "FAIL", assertions: [{passed: false}]});
        expect(readFileSync(failed.evidence[0].path, "utf8")).toContain("initial");
        expect(cli(fx, ["annotate"], {kind: "supersede", value: {executionId: "advisory"}}, env).exitCode).toBe(1);
        writeFileSync(env.QA_REPORT, qaReport("PASS"));
        expect(cli(fx, ["finalize"], undefined, env).stderr?.toString()).toContain("no required executable boundary");
        const required = {...spec, id: "required", required: true, expected: {stdoutIncludes: ["initial"]}};
        expect(cli(fx, ["record"], {type: "execute", spec: required}, env).exitCode).toBe(0);
        const finalized = cli(fx, ["finalize"], undefined, env);
        expect(finalized.exitCode).toBe(0);
        expect(JSON.parse(finalized.stdout?.toString() ?? "")).toMatchObject({overall: "PASS", executions: [
            {id: "advisory", required: false, status: "FAIL"}, {id: "required", required: true, status: "PASS"},
        ]});
    });

    test.each(["qa-only", "ship"] as const)("%s stops recording and sealing after a clean checkout changes", (owner) => {
        const fx = fixture();
        const start = cli(fx, ["init"], {owner, requestedTarget: "local CLI", scopeLabels: ["read"]});
        const {runDir} = JSON.parse(start.stdout?.toString() ?? "");
        const env = {QA_RUN_DIR: runDir, QA_REPORT: join(runDir, "report.md")};
        const spec = {id: "first-read", kind: "command", required: true, scope: "read", effect: "read", cwd: fx.root,
            argv: [process.execPath, "-e", "process.stdout.write(await Bun.file(process.argv[1]).text())", "tracked.txt"], expected: {exitCode: 0}};
        expect(cli(fx, ["record"], {type: "execute", spec}, env).exitCode).toBe(0);
        writeFileSync(env.QA_REPORT, qaReport("PASS"));
        writeFileSync(join(fx.root, "tracked.txt"), "changed\n");
        const second = cli(fx, ["record"], {type: "execute", spec: {...spec, id: "second-read"}}, env);
        expect(second.exitCode).toBe(1);
        expect(second.stderr?.toString()).toContain("checkout");
        expect(cli(fx, ["finalize"], undefined, env).exitCode).toBe(1);
        const saved = JSON.parse(cli(fx, ["read"], undefined, env).stdout?.toString() ?? "");
        expect(saved.state).toBe("open");
        expect(saved.executions.map((item: {id: string}) => item.id)).toEqual(["first-read"]);
    });

    test("keeps a long command label as text", () => {
        const fx = fixture();
        const requestedTarget = `check ${"item ".repeat(60)}output`;
        const init = cli(fx, ["init"], {owner: "qa-only", requestedTarget, scopeLabels: ["cli"]});
        expect(init.exitCode, init.stderr!.toString()).toBe(0);
        expect(JSON.parse(init.stdout!.toString()).run.target.requested).toBe(requestedTarget);
    });

    test("resolves a bare untracked file from the repository root", () => {
        const fx = fixture();
        const file = join(fx.root, "export.txt");
        writeFileSync(file, "output");
        const init = cli(fx, ["init"], {owner: "qa-only", requestedTarget: "export.txt", scopeLabels: ["cli"]});
        expect(JSON.parse(init.stdout!.toString()).run.target.requested).toBe(file);
    });

    test.each([
        "file", "ignored", "url", "file-url", "tracked-file-url", "relative", "relative-spaced", "tracked-relative", "tracked-label", "tracked-command",
    ] as const)("checks %s command target currentness against its available source", (kind) => {
        const fx = fixture();
        const tracked = kind.startsWith("tracked-");
        const outside = kind === "relative-spaced" ? "outside file.txt" : "outside.txt";
        let path = tracked ? join(fx.root, "tracked.txt") : join(dirname(fx.root), outside);
        if (kind === "ignored") {
            writeFileSync(join(fx.root, ".git/info/exclude"), "dist/\n");
            mkdirSync(join(fx.root, "dist"));
            path = join(fx.root, "dist/export.txt");
        }
        if (!tracked) {
            writeFileSync(path, "generation one\n");
        }
        const fileUrl = Bun.pathToFileURL(path).href;
        const requestedTarget = {
            file: path,
            ignored: "dist/export.txt",
            url: "https://example.test/export",
            "file-url": fileUrl,
            "tracked-file-url": fileUrl,
            relative: "../outside.txt",
            "relative-spaced": "../outside file.txt",
            "tracked-relative": "./tracked.txt",
            "tracked-label": "read src/../tracked.txt and verify output",
            "tracked-command": "./gradlew test",
        }[kind];
        const nested = join(fx.root, "nested");
        mkdirSync(nested);
        const initialized = cli({...fx, root: nested}, ["init"], {
            owner: "qa", requestedTarget,
            scopeLabels: ["export"],
        });
        const {runDir} = JSON.parse(initialized.stdout?.toString() ?? "");
        const env = {QA_RUN_DIR: runDir, QA_REPORT: join(runDir, "report.md")};
        const executed = cli(fx, ["record"], {type: "execute", spec: {
            id: "export-read", kind: "command", required: true, scope: "export", effect: "read", cwd: fx.root,
            argv: [process.execPath, "-e", "process.stdout.write(await Bun.file(process.argv[1]).text())", path], expected: {stdoutIncludes: [tracked ? "initial" : "generation one"]},
        }}, env);
        expect(JSON.parse(executed.stdout?.toString() ?? "").status).toBe("PASS");
        writeFileSync(env.QA_REPORT, qaReport("PASS"));
        expect(cli(fx, ["finalize"], undefined, env).exitCode).toBe(0);
        if (!tracked) {
            writeFileSync(path, "generation two\n");
        }
        const current = cli({...fx, root: nested}, ["check-current"], undefined, env);
        expect(current.exitCode).toBe(tracked ? 0 : 3);
        expect(JSON.parse(current.stdout?.toString() ?? "")).toMatchObject({current: tracked, overall: "PASS", reasons: tracked ? [] : ["Current target revision is unknown"]});
        if (kind === "relative-spaced") {
            rmSync(path);
            const missing = cli({...fx, root: nested}, ["check-current"], undefined, env);
            expect(missing.exitCode).toBe(3);
            expect(JSON.parse(missing.stdout?.toString() ?? "")).toMatchObject({current: false, reasons: ["Current target revision is unknown"]});
        }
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
        expect(JSON.parse(finalized.stdout?.toString() ?? "")).toMatchObject({state: "finalized", overall: status, report: {path: `parax-qa://${basename(created.runDir)}/report`, body: qaReport(status)}});
        const read = cli(fx, ["read"], undefined, {QA_RUN_DIR: created.runDir});
        expect(read.exitCode, read.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(read.stdout?.toString() ?? "")).toMatchObject({state: "finalized", overall: status});
        expect(JSON.parse(read.stdout!.toString()).report.body).toBe(qaReport(status));
    });

    test("derives and validates exact Plan, CASE, and Design identities", () => {
        const fx = fixture();
        const {plan, body} = formalInputs(fx);
        const imagePath = join(fx.root, process.platform === "win32" ? "approved image #health.png" : "approved image\\part|health.png");
        writeFileSync(imagePath, PNG);
        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, replaceApprovedMockups(body, {mockups: [{
            screen: "Health",
            path: imagePath,
            direction: "Compact status",
            notes: "Show the result clearly",
        }]}));
        seedCase(join(fx.stateRoot, "projects", "owner-repo"), plan, [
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
                basename: basename(plan),
            },
            caseEvidence: {status: "VALID"},
            designEvidence: {paths: [imagePath]},
        });

        seedCase(join(fx.stateRoot, "projects", "owner-repo"), plan, [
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
        expect(invalid.stderr?.toString() ?? "").toContain("INVALID_CASE ### S1: Health contract: Missing Then");
    });

    test("reads the independent CASE named after the exact Plan and stops on a broken one", () => {
        const fx = fixture();
        const {plan, body, casePath} = formalInputs(fx);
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

        const draft = join(fx.root, basename(plan));
        writeFileSync(draft, body);
        const rejected = cli(fx, ["init"], {owner: "qa", requestedTarget: "draft", scopeLabels: ["cli"], planPath: draft});
        expect(rejected.exitCode).not.toBe(0);
        expect(rejected.stderr?.toString() ?? "").toContain("INVALID_PLAN_PATH");
        const absent = init();
        expect(absent.exitCode, absent.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(absent.stdout?.toString() ?? "").run.caseEvidence).toMatchObject({status: "NOT_PROVIDED"});

        seedCase(join(fx.stateRoot, "projects", "owner-repo"), plan, scenario);
        const unlinked = init();
        expect(unlinked.exitCode, unlinked.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(unlinked.stdout?.toString() ?? "").run.caseEvidence.status).toBe("VALID");

        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, `${body}\n${report(join(fx.root, "other-case.md"))}`);
        const wrongLink = init();
        expect(wrongLink.exitCode).not.toBe(0);
        expect(wrongLink.stderr?.toString() ?? "").toContain("Plan Case Review link does not match the selected Plan CASE reference");

        seedCase(join(fx.stateRoot, "projects", "owner-repo"), plan, `### S1: Service result\n<!-- parax-visual-target: ${join(fx.root, "unknown.png")} -->\nGiven the service is available\nWhen the result is requested\nThen the result is ready\n`);
        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, `${body}\n${report(casePath)}`);
        const unknownTarget = init();
        expect(unknownTarget.exitCode).not.toBe(0);
        expect(unknownTarget.stderr?.toString() ?? "").toContain("INVALID_CASE_VISUAL_TARGET");

        withProjectWrite(fx.stateRoot, "owner-repo", (db, project) => {
            db.run("DELETE FROM parax_cases WHERE project_id = ?", [project]);
        });
        const missing = init();
        expect(missing.exitCode).not.toBe(0);
        expect(missing.stderr?.toString() ?? "").toContain("referenced CASE record is missing");
    });

    test.each(["absolute", "relative", "asset"] as const)("runs visual QA with %s image keys under a linked state root", (kind) => {
        const fx = fixture();
        const {plan, body} = formalInputs(fx);
        const alias = join(dirname(fx.root), "linked-state");
        symlinkSync(fx.stateRoot, alias, "junction");
        fx.env.PARAX_STATE_ROOT = alias;
        const project = join(alias, "projects", "owner-repo");
        const relative = "designs/dashboard.png";
        const file = process.platform === "win32" ? "approved image #dashboard.png" : "approved image\\part|dashboard.png";
        const sourcePath = kind === "absolute" ? join(fx.root, file) : join(project, relative);
        const key = {absolute: sourcePath, relative, asset: "dashboard-id"}[kind];
        mkdirSync(dirname(sourcePath), {recursive: true});
        writeFileSync(sourcePath, PNG);
        if (kind === "asset") {
            withProjectWrite(alias, "owner-repo", (db, projectId, user) => db.run(`INSERT INTO parax_assets
                (id, created_by, created_at, updated_by, updated_at, project_id, rel_path, mime_type, size_bytes, owner_table, owner_id)
                VALUES (?1, ?2, 'now', ?2, 'now', ?3, ?4, 'image/png', ?5, 'parax_designs', 'design')`,
            [key, user, projectId, relative, PNG.length]));
        }
        seedPlan(project, plan, replaceApprovedMockups(body, {mockups: [{
            screen: "Dashboard",
            path: key,
            direction: "Approved dashboard",
            notes: "Keep the summary visible",
        }]}));
        seedCase(project, plan, `### S1: Dashboard ready
<!-- parax-visual-target: ${key} -->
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
        const created = JSON.parse(initialized.stdout?.toString() ?? "");
        expect(created.run.designEvidence.paths).toEqual([sourcePath]);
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
                    sourcePath: created.run.designEvidence.paths[0],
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
        expect(record.evidence[1]!.path).toBe(`parax-qa://${basename(created.runDir)}/visual`);
        expect(readVisualComparison(join(created.runDir, "evidence", "visual"))).toMatchObject({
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

    test("keeps the original run on invalid Plan input and starts a separate run for revised requirements", () => {
        const fx = fixture();
        const {plan, body: original} = formalInputs(fx);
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

        withProjectWrite(fx.stateRoot, "owner-repo", (db, project) => {
            db.run("UPDATE parax_plans SET title = '' WHERE project_id = ?", [project]);
        });
        const stale = cli(fx, ["record"], recordInput, {QA_RUN_DIR: first.runDir});
        expect(stale.exitCode).not.toBe(0);
        expect(stale.stderr?.toString() ?? "").toMatch(/Plan|CASE|identity|current/i);

        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, original.replace("The result is ready.", "The updated result is ready."));
        const restarted = JSON.parse(cli(fx, ["init"], initInput).stdout?.toString() ?? "") as {
            run: {runId: string};
        };
        expect(restarted.run.runId).not.toBe(first.run.runId);

        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, original);
        const resumed = cli(fx, ["record"], recordInput, {QA_RUN_DIR: first.runDir});
        expect(resumed.exitCode, resumed.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(resumed.stdout?.toString() ?? "")).toMatchObject({status: "PASS"});

        const report = join(fx.stateRoot, "resume-report.md");
        writeFileSync(report, qaReport("PASS"));
        withProjectWrite(fx.stateRoot, "owner-repo", (db, project) => {
            db.run("UPDATE parax_plans SET title = '' WHERE project_id = ?", [project]);
        });
        const staleFinalize = cli(fx, ["finalize"], undefined, {
            QA_RUN_DIR: first.runDir,
            QA_REPORT: report,
        });
        expect(staleFinalize.exitCode).not.toBe(0);
        expect(staleFinalize.stderr?.toString() ?? "").toMatch(/Plan|CASE|identity|current/i);

        seedPlan(join(fx.stateRoot, "projects", "owner-repo"), plan, original);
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

        /**
         * 提交一条注记并核对写入结果
         * @param annotation 注记内容
         */
        function annotate(annotation: unknown) {
            const result = cli(fx, ["annotate"], annotation, {QA_RUN_DIR: created.runDir});
            expect(result.exitCode, result.stderr?.toString() ?? "").toBe(0);
        }
        annotate({kind: "supersede", value: {executionId: "service-red"}});
        annotate({kind: "issue", value: {id: "wrong-result", executionId: "service-red", summary: "Wrong result", disposition: "fixed"}});
        annotate({kind: "fix", value: {issueId: "wrong-result", summary: "Correct result", files: ["src/service.ts"]}});
        annotate({kind: "regression", value: {issueId: "wrong-result", command: "bun test service", status: "RED", executionId: "service-red"}});
        annotate({kind: "todo", value: {issueId: "wrong-result", id: "todo-1", status: "pending-ship"}});
        annotate({kind: "commit", value: {issueId: "wrong-result", commit: "d".repeat(40)}});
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

    test("rejects invalid scope labels before creating storage", () => {
        const fx = fixture();
        const empty = cli(fx, ["list"], undefined, {SLUG: "", PARAX_PROJECT_SLUG: ""});
        expect(empty.exitCode, empty.stderr?.toString() ?? "").toBe(0);
        expect(JSON.parse(empty.stdout?.toString() ?? "")).toEqual({runs: []});
        expect(existsSync(fx.stateRoot)).toBe(false);

        const invalid = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["bad scope"]});
        expect(invalid.exitCode).toBe(1);
        expect(existsSync(fx.stateRoot)).toBe(false);
    });

    test.each(["list", "read", "check-current", "finalize"])("%s rejects a malformed QA row", (command) => {
        const fx = fixture();
        const init = cli(fx, ["init"], {owner: "qa", requestedTarget: "check", scopeLabels: ["cli"]});
        const {runDir} = JSON.parse(init.stdout!.toString());
        withProjectWrite(fx.stateRoot, "owner-repo", (db, project) => {
            db.run("UPDATE parax_qa_runs SET details_json = '{}' WHERE project_id = ? AND id = ?", [project, basename(runDir)]);
        });
        const env: Record<string, string> = command === "list"
            ? {}
            : {
                QA_RUN_DIR: runDir,
                QA_REPORT: join(fx.stateRoot, "staged-report.md"),
            };
        const result = cli(fx, [command], undefined, env);
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout?.toString() ?? "").toBe("");
        expect(result.stderr?.toString() ?? "").toMatch(/QA run|schema/i);
        expect(() => readQaRun(runDir)).toThrow(/invalid QA run/);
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
