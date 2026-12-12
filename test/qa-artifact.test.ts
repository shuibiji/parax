/**
 * @fileoverview 验证 QA 运行产物的创建、恢复、定稿和新鲜度合同
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {
    annotateQaRun,
    qaSourceCommit,
    checkQaRunCurrent,
    createQaRun,
    discardQaRun,
    finalizeQaRun,
    listQaRuns,
    readQaRun,
    recordQaExecution,
    referenceQaVisualEvidence,
    writeQaEvidence,
    type QaExecutionRecord,
} from "../lib/qa-artifact.ts";
import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    recordVisualComparison,
} from "../lib/design-visual-comparison.ts";

const ROOT = join(import.meta.dir, "..");
const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);

/**
 * 构建指定状态的 QA 报告
 * @param status 最终状态
 * @returns QA 报告正文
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
        "- Scenario: service contract",
        "",
        "## Executions",
        "- Execution: completed",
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
 * 创建隔离的 QA 产物夹具
 * @returns 夹具路径
 */
function fixture(): {root: string; stateRoot: string; repo: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-qa-artifact-"));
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
    return {root, stateRoot: join(root, "state"), repo};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 构建通过状态的 QA 执行记录
 * @param evidence 执行证据
 * @returns QA 执行记录
 */
function passingRecord(evidence: ReturnType<typeof writeQaEvidence>): QaExecutionRecord {
    return {
        id: "service-contract",
        kind: "command",
        scope: "service",
        required: true,
        terminal: true,
        status: "PASS",
        startedAt: "2026-08-25T10:01:00.000Z",
        finishedAt: "2026-08-25T10:01:01.000Z",
        exitCode: 0,
        assertions: [{name: "exit code", passed: true, expected: "0", actual: "0"}],
        evidence: [evidence],
        unverifiedReason: null,
    };
}

/**
 * 改写 QA 运行清单以验证读取边界
 * @param runDir QA 运行目录
 * @param mutate 对原始对象执行的变异
 */
function mutateRun(
    runDir: string,
    mutate: (value: Record<string, unknown>) => void,
): void {
    const path = join(runDir, "run.json");
    const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    mutate(value);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

describe("QA run artifact", () => {
    test("creates one UUID run authority with redacted target identity", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {
                commit,
                dirty: false,
                targetRevision: null,
            },
            requestedTarget: ["https://", "private-user:", "token=private-pass'word", "@example.test/check?token=secret#code=secret-code"].join(""),
            scopeLabels: ["service"],
            baselineRunId: null,
            now: new Date("2026-08-25T10:00:00.000Z"),
        });

        expect(created.run.runId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(created.runDir).toBe(join(
            fx.stateRoot,
            "projects", "owner-repo", "qa-runs", created.run.runId,
        ));
        expect(created.run).toMatchObject({
            version: 1,
            owner: "qa-only",
            state: "open",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            overall: null,
            finalizedAt: null,
        });
        const serialized = readFileSync(join(created.runDir, "run.json"), "utf8");
        expect(serialized).not.toContain("secret");
        expect(created.run.target.redacted).toContain("%5BREDACTED%5D");
        expect(serialized).not.toMatch(/private-user|private-pass/);
        expect(new URL(created.run.target.requested).searchParams.get("token")).toBe("[REDACTED]");
        expect(new URLSearchParams(new URL(created.run.target.requested).hash.slice(1)).get("code")).toBe("[REDACTED]");
    });

    test("reads JSON regardless of formatting and rejects incomplete candidates", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "canonical run",
            scopeLabels: ["service"],
            baselineRunId: null,
            runId: "10000000-0000-4000-8000-000000000001",
            now: new Date("2026-08-25T10:00:00.000Z"),
        });
        const path = join(created.runDir, "run.json");
        const reordered = Object.fromEntries(Object.entries(created.run).reverse());
        writeFileSync(path, JSON.stringify(reordered));
        expect(readQaRun(created.runDir)).toEqual(created.run);
        expect(listQaRuns(fx.stateRoot, "owner-repo")).toEqual([created]);
        for (const invalid of [Buffer.from([0xff]), Buffer.from("{}\0"), Buffer.from("{")]) {
            writeFileSync(path, invalid);
            expect(() => readQaRun(created.runDir)).toThrow(/QA run/);
        }
        writeFileSync(path, JSON.stringify(created.run));
        const incomplete = join(
            fx.stateRoot,
            "projects",
            "owner-repo",
            "qa-runs",
            "10000000-0000-4000-8000-000000000002",
        );
        mkdirSync(incomplete, {recursive: true});
        expect(() => listQaRuns(fx.stateRoot, "owner-repo")).toThrow(/incomplete|run\.json|QA run/i);
    });

    test("rejects writer inputs that violate stored cross-field identities", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const input = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa" as const,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED" as const, path: null},
            designEvidence: {paths: [] as string[]},
            source: {
                commit,
                dirty: false,
                targetRevision: null,
            },
            requestedTarget: "writer contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        };
        expect(() => createQaRun({
            ...input,
            source: {...input.source, commit: "invalid-commit"},
        })).toThrow(/source|checkout/i);
        expect(() => createQaRun({
            ...input,
            designEvidence: {paths: ["relative.png"]},
        })).toThrow(/Design/i);

        const path = "parax-plan://owner-repo/tester-main-plan-20260825-100000.md";
        expect(() => createQaRun({...input, plan: {path, basename: basename(path)}})).toThrow("invalid QA Plan identity");
        expect(() => createQaRun({...input, designEvidence: {paths: [fx.repo, fx.repo]}})).toThrow(/Design/);
        const absent = join(fx.stateRoot, "projects", input.slug, "qa-runs", crypto.randomUUID());
        expect(listQaRuns(fx.stateRoot, input.slug)).toEqual([]);
        expect(() => readQaRun(absent)).toThrow(/cannot read QA run/);
        expect(existsSync(fx.stateRoot)).toBe(false);
        const created = createQaRun(input);
        const evidence = writeQaEvidence(
            created.runDir,
            "service-contract",
            "result.json",
            {exitCode: 0},
        );
        recordQaExecution(created.runDir, passingRecord(evidence));
        annotateQaRun(created.runDir, {
            kind: "issue",
            value: {
                id: "issue-one",
                executionId: "service-contract",
                summary: "Stored issue",
                disposition: "open",
            },
        });
        const manifestPath = join(created.runDir, "run.json");
        const before = readFileSync(manifestPath, "utf8");
        expect(() => annotateQaRun(created.runDir, {
            kind: "regression",
            value: {
                issueId: "issue-one",
                command: "bun test service",
                status: "RED",
                executionId: "missing-execution",
            },
        })).toThrow(/execution/i);
        expect(readFileSync(manifestPath, "utf8")).toBe(before);
        expect(() => annotateQaRun(created.runDir, {
            kind: "fix",
            value: {
                issueId: "missing-issue",
                summary: "Invalid fix",
                files: ["src/service.ts"],
            },
        })).toThrow(/issue/i);
        expect(readFileSync(manifestPath, "utf8")).toBe(before);
    });

    test("rejects open fields and contradictory stored identities", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const planPath = "parax-plan://owner-repo/tester--main-plan-20260825-100000.md";
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: {path: planPath, basename: basename(planPath)},
            caseEvidence: {status: "VALID", path: "parax-case://owner-repo/tester--main-plan-20260825-100000.md"},
            designEvidence: {paths: [join(fx.root, "approved image\\part|home.png")]},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service target",
            scopeLabels: ["service"],
            baselineRunId: null,
            now: new Date("2026-08-25T10:00:00.000Z"),
        });
        const evidence = writeQaEvidence(
            created.runDir,
            "service-contract",
            "result.json",
            {exitCode: 0},
        );
        recordQaExecution(created.runDir, passingRecord(evidence));
        annotateQaRun(created.runDir, {
            kind: "issue",
            value: {
                id: "issue-one",
                executionId: "service-contract",
                summary: "Stored issue",
                disposition: "open",
            },
        });
        annotateQaRun(created.runDir, {
            kind: "fix",
            value: {issueId: "issue-one", summary: "Stored fix", files: ["src/service.ts"]},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {
                issueId: "issue-one",
                command: "bun test service",
                status: "RED",
                executionId: "service-contract",
            },
        });
        annotateQaRun(created.runDir, {
            kind: "todo",
            value: {issueId: "issue-one", id: "todo-one", status: "deferred"},
        });
        annotateQaRun(created.runDir, {
            kind: "commit",
            value: {issueId: "issue-one", commit: "d".repeat(40)},
        });
        const manifestPath = join(created.runDir, "run.json");
        const original = readFileSync(manifestPath, "utf8");
        const alternateEvidence = join(
            created.runDir,
            "evidence",
            "alternate.json",
        );
        writeFileSync(alternateEvidence, "{}\n");
        const mutations: Array<{
            label: string;
            mutate: (value: Record<string, unknown>) => void;
        }> = [
            {label: "run-field", mutate: (value) => {
                value.unexpected = true;
            }},
            {label: "plan-field", mutate: (value) => {
                (value.plan as Record<string, unknown>).unexpected = true;
            }},
            {label: "case-field", mutate: (value) => {
                (value.caseEvidence as Record<string, unknown>).unexpected = true;
            }},
            {label: "design-field", mutate: (value) => {
                (value.designEvidence as Record<string, unknown>).unexpected = true;
            }},
            {label: "source-field", mutate: (value) => {
                (value.source as Record<string, unknown>).unexpected = true;
            }},
            {label: "target-field", mutate: (value) => {
                (value.target as Record<string, unknown>).unexpected = true;
            }},
            {label: "execution-field", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                executions[0]!.unexpected = true;
            }},
            {label: "assertion-field", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                const assertions = executions[0]!.assertions as Array<Record<string, unknown>>;
                assertions[0]!.unexpected = true;
            }},
            {label: "evidence-field", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                const references = executions[0]!.evidence as Array<Record<string, unknown>>;
                references[0]!.unexpected = true;
            }},
            {label: "issue-field", mutate: (value) => {
                const issues = value.issues as Array<Record<string, unknown>>;
                issues[0]!.unexpected = true;
            }},
            {label: "fix-field", mutate: (value) => {
                const fixes = value.fixes as Array<Record<string, unknown>>;
                fixes[0]!.unexpected = true;
            }},
            {label: "regression-field", mutate: (value) => {
                const regressions = value.regressions as Array<Record<string, unknown>>;
                regressions[0]!.unexpected = true;
            }},
            {label: "todo-field", mutate: (value) => {
                const todos = value.todos as Array<Record<string, unknown>>;
                todos[0]!.unexpected = true;
            }},
            {label: "commit-field", mutate: (value) => {
                const commits = value.commits as Array<Record<string, unknown>>;
                commits[0]!.unexpected = true;
            }},
            {label: "target-redaction", mutate: (value) => {
                (value.target as Record<string, unknown>).requested = "token=visible-secret";
            }},
            {label: "source-commit", mutate: (value) => {
                (value.source as Record<string, unknown>).commit = "invalid-commit";
            }},
            {label: "plan-dot-segment", mutate: (value) => {
                (value.plan as Record<string, unknown>).path = planPath.replace("owner-repo", "..");
                (value.caseEvidence as Record<string, unknown>).path = planPath.replace("owner-repo", "..").replace("parax-plan:", "parax-case:");
            }},
            {label: "plan-name", mutate: (value) => {
                const plan = value.plan as Record<string, unknown>;
                plan.path = join(fx.root, "plan.md");
                plan.basename = "plan.md";
            }},
            {label: "duplicate-design-path", mutate: (value) => {
                (value.designEvidence as Record<string, unknown>).paths = [
                    join(fx.root, "approved image\\part|home.png"),
                    join(fx.root, "approved image\\part|home.png"),
                ];
            }},
            {label: "backward-execution-time", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                executions[0]!.finishedAt = "2026-08-25T09:59:00.000Z";
            }},
            {label: "pass-with-reason", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                executions[0]!.unverifiedReason = "contradictory";
            }},
            {label: "not-applicable-with-proof", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                executions[0]!.required = false;
                executions[0]!.status = "NOT_APPLICABLE";
            }},
            {label: "alternate-evidence-path", mutate: (value) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                const references = executions[0]!.evidence as Array<Record<string, unknown>>;
                references[0]!.path = alternateEvidence;
            }},
        ];
        const accepted: string[] = [];
        for (const mutation of mutations) {
            writeFileSync(manifestPath, original);
            mutateRun(created.runDir, mutation.mutate);
            try {
                readQaRun(created.runDir);
                accepted.push(mutation.label);
            } catch {
                // 不一致的运行清单被拒绝即符合预期
            }
        }
        expect(accepted).toEqual([]);
    });

    test("requires live ordered QA report nodes with section content", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const canonicalReport = qaReport("PASS");
        const reports = [
            {
                label: "empty-section",
                content: canonicalReport.replace("- Run: fixture\n", ""),
            },
            {
                label: "fenced-headings",
                content: `\`\`\`markdown\n${canonicalReport}\`\`\`\n`,
            },
            {label: "missing-final-newline", content: canonicalReport.slice(0, -1)},
            {label: "extra-final-newline", content: `${canonicalReport}\n`},
            {label: "crlf", content: canonicalReport.replaceAll("\n", "\r\n")},
            {label: "nul", content: canonicalReport.replace("fixture", "fix\0ture")},
        ];
        const accepted: string[] = [];
        for (const report of reports) {
            const created = createQaRun({
                stateRoot: fx.stateRoot,
                slug: "owner-repo",
                owner: "qa-only",
                plan: null,
                caseEvidence: {status: "NOT_PROVIDED", path: null},
                designEvidence: {paths: []},
                source: {commit, dirty: false, targetRevision: null},
                requestedTarget: report.label,
                scopeLabels: ["service"],
                baselineRunId: null,
            });
            const evidence = writeQaEvidence(
                created.runDir,
                "service-contract",
                "result.json",
                {exitCode: 0},
            );
            recordQaExecution(created.runDir, passingRecord(evidence));
            const staged = join(fx.root, `${report.label}.md`);
            writeFileSync(staged, report.content);
            try {
                finalizeQaRun(created.runDir, {
                    stagedReportPath: staged,
                    endCommit: commit,
                    endDirty: false,
                });
                accepted.push(report.label);
            } catch {
                // 结构不完整的报告被拒绝即符合预期
            }
        }
        expect(accepted).toEqual(["missing-final-newline", "extra-final-newline", "crlf"]);
    });

    test("reuses an identical run and repeated records after interruption",() => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const options = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa" as const,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED" as const,path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "repeatable run",
            scopeLabels: ["service"],
            baselineRunId: null,
            runId: "11111111-1111-4111-8111-111111111111",
            now: new Date("2026-08-25T10:00:00.000Z"),
        };
        const created = createQaRun(options);
        expect(createQaRun(options)).toEqual(created);
        expect(() => createQaRun({...options,requestedTarget: "different"})).toThrow(/identity conflict/i);

        const evidence = writeQaEvidence(created.runDir,"service-contract","result.json",{exitCode: 0});
        const record = passingRecord(evidence);
        expect(recordQaExecution(created.runDir,record).executions).toHaveLength(1);
        expect(recordQaExecution(created.runDir,record).executions).toHaveLength(1);
        const issue = {id: "repeatable",executionId: record.id,summary: "Repeatable issue",disposition: "open" as const};
        expect(annotateQaRun(created.runDir,{kind: "issue",value: issue}).issues).toHaveLength(1);
        expect(annotateQaRun(created.runDir,{kind: "issue",value: issue}).issues).toHaveLength(1);
    });

    test("serializes concurrent execution records without losing updates", async () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "concurrent records",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const workers = Array.from({length: 8}, (_, worker) => Bun.spawn({
            cmd: [
                "bun",
                "--eval",
                [
                    'import {recordQaExecution} from "./lib/qa-artifact.ts";',
                    "const worker = Number(process.env.WORKER);",
                    "recordQaExecution(process.env.RUN_DIR, {",
                    "id: `contract-${worker}` ,",
                    'kind: "command",',
                    'scope: "service",',
                    "required: true,",
                    "terminal: true,",
                    'status: "PASS",',
                    'startedAt: "2026-08-25T10:01:00.000Z",',
                    'finishedAt: "2026-08-25T10:01:01.000Z",',
                    "exitCode: 0,",
                    'assertions: [{name: "exit code", passed: true, expected: "0", actual: "0"}],',
                    "evidence: [],",
                    "unverifiedReason: null,",
                    "});",
                ].join(""),
            ],
            cwd: ROOT,
            env: {...process.env, RUN_DIR: created.runDir, WORKER: String(worker)},
            stdout: "pipe",
            stderr: "pipe",
        }));
        const exits = await Promise.all(workers.map((worker) => worker.exited));
        expect(exits).toEqual(Array.from({length: 8}, () => 0));
        const run = readQaRun(created.runDir);
        expect(run.executions).toHaveLength(8);
        expect(new Set(run.executions.map((record) => record.id)).size).toBe(8);
    });

    test("reuses only identical evidence after an interrupted record write", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "evidence recovery",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const first = writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 0});
        expect(writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 0})).toEqual(first);
        expect(() => writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 1}))
            .toThrow(/already exists|different/i);
    });

    test("reuses exact finalized writes and rejects changed writes", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
            now: new Date("2026-08-25T10:00:00.000Z"),
        });
        const evidence = writeQaEvidence(created.runDir, "service-contract", "result.json", {
            exitCode: 0,
            stdout: "ok",
        });
        recordQaExecution(created.runDir, passingRecord(evidence));
        const issue = {
            id: "service-note",
            executionId: "service-contract",
            summary: "Repeatable service note",
            disposition: "open" as const,
        };
        annotateQaRun(created.runDir, {kind: "issue", value: issue});
        for (const annotation of [
            {kind: "issue", value: {...issue, id: "fixed-note", disposition: "fixed"}},
            {kind: "fix", value: {issueId: issue.id, summary: "Fix", files: ["source.ts"]}},
            {kind: "regression", value: {issueId: issue.id, executionId: issue.executionId, status: "GREEN", command: "bun test"}},
            {kind: "todo", value: {issueId: issue.id, id: "todo-one", status: "deferred"}},
            {kind: "commit", value: {issueId: issue.id, commit}},
        ] as const) {
            expect(() => annotateQaRun(created.runDir, annotation as Parameters<typeof annotateQaRun>[1])).toThrow(/repair/);
        }
        const stagedReport = join(fx.root, "report.md");
        writeFileSync(stagedReport, "# QA Report\n\nPASS\n");
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: qaSourceCommit(fx.repo),
            endDirty: false,
        })).toThrow(/report|structure/i);
        writeFileSync(stagedReport, qaReport("FAIL"));
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: qaSourceCommit(fx.repo),
            endDirty: false,
        })).toThrow(/report|structure/i);
        writeFileSync(stagedReport, qaReport("PASS"));

        const manifest = readFileSync(join(created.runDir, "run.json"));
        for (const invalid of [{endCommit: "invalid"}, {finalizedAt: "2026-08-25T09:59:59.999Z"}]) {
            expect(() => finalizeQaRun(created.runDir, {stagedReportPath: stagedReport, endDirty: false, endCommit: commit, ...invalid}))
                .toThrow(/commit|timestamp/);
            expect(readFileSync(join(created.runDir, "run.json"))).toEqual(manifest);
            expect(existsSync(join(created.runDir, "report.md"))).toBe(false);
        }
        const finalized = finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: qaSourceCommit(fx.repo),
            endDirty: false,
            finalizedAt: "2026-08-25T10:02:00.000Z",
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        expect(finalized.report!.path).toBe(join(created.runDir, "report.md"));
        expect(readQaRun(created.runDir)).toEqual(finalized);
        expect(finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: commit,
            endDirty: false,
        })).toEqual(finalized);
        writeFileSync(
            stagedReport,
            qaReport("PASS").replace("- Run: fixture", "- Run: changed"),
        );
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: commit,
            endDirty: false,
        })).toThrow(/identity conflict/i);
        writeFileSync(stagedReport, qaReport("PASS"));
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: commit,
            endDirty: false,
            finalizedAt: "2026-08-25T10:03:00.000Z",
        })).toThrow(/identity conflict/i);

        const manifestPath = join(created.runDir, "run.json");
        const before = readFileSync(manifestPath, "utf8");
        expect(writeQaEvidence(created.runDir, "service-contract", "result.json", {
            exitCode: 0,
            stdout: "ok",
        })).toEqual(evidence);
        expect(recordQaExecution(created.runDir, passingRecord(evidence))).toEqual(finalized);
        expect(annotateQaRun(created.runDir, {kind: "issue", value: issue})).toEqual(finalized);
        expect(readFileSync(manifestPath, "utf8")).toBe(before);

        expect(() => writeQaEvidence(created.runDir, "service-contract", "result.json", {
            exitCode: 1,
            stdout: "changed",
        })).toThrow(/conflict|different|finalized/i);
        expect(() => recordQaExecution(created.runDir, {
            ...passingRecord(evidence),
            status: "FAIL",
            exitCode: 1,
            assertions: [{name: "exit code", passed: false, expected: "0", actual: "1"}],
        })).toThrow(/conflict|different|finalized/i);
        expect(() => annotateQaRun(created.runDir, {
            kind: "issue",
            value: {...issue, summary: "Changed note"},
        })).toThrow(/conflict|different|finalized/i);
        expect(() => annotateQaRun(created.runDir, {
            kind: "issue",
            value: {...issue, id: "new-note"},
        })).toThrow(/finalized/i);
        expect(() => discardQaRun(created.runDir)).toThrow(/finalized/i);
    });

    test("keeps QA-only and Ship runs open when the checkout changes", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const evidence = writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(created.runDir, passingRecord(evidence));
        const ship = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "ship",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "ship service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const shipEvidence = writeQaEvidence(ship.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(ship.runDir, passingRecord(shipEvidence));
        const report = join(fx.root, "report.md");
        writeFileSync(report, qaReport("PASS"));
        expect(Bun.spawnSync(["git", "-C", fx.repo, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test", "commit", "--allow-empty", "-qm", "next"]).exitCode).toBe(0);

        for (const runDir of [created.runDir, ship.runDir]) {
            expect(() => finalizeQaRun(runDir, {
                stagedReportPath: report,
                endCommit: qaSourceCommit(fx.repo),
                endDirty: false,
            })).toThrow(/checkout|mutation/i);
            expect(readQaRun(runDir)).toMatchObject({state: "open", overall: null});
        }
    });

    test("derives FAIL before UNVERIFIED and requires every selected scope", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "mixed behavior",
            scopeLabels: ["browser", "http", "worker"],
            baselineRunId: null,
        });
        for (const record of [
            {id: "ui", scope: "browser", status: "PASS", exitCode: 0, reason: null},
            {id: "api", scope: "http", status: "FAIL", exitCode: 1, reason: null},
            {id: "job", scope: "worker", status: "UNVERIFIED", exitCode: null, reason: "No isolated queue"},
        ] as const) {
            recordQaExecution(created.runDir, {
                id: record.id,
                kind: record.scope === "browser" ? "browser" : record.scope === "http" ? "http" : "command",
                scope: record.scope,
                required: true,
                terminal: true,
                status: record.status,
                startedAt: "2026-08-25T10:01:00.000Z",
                finishedAt: "2026-08-25T10:01:01.000Z",
                exitCode: record.exitCode,
                assertions: record.status === "UNVERIFIED" ? [] : [{
                    name: "expected result",
                    passed: record.status === "PASS",
                    expected: "success",
                    actual: record.status === "PASS" ? "success" : "failure",
                }],
                evidence: [],
                unverifiedReason: record.reason,
            });
        }
        const report = join(fx.root, "report.md");
        writeFileSync(report, qaReport("FAIL"));
        expect(finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}).overall)
            .toBe("FAIL");

        const missing = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "mixed behavior",
            scopeLabels: ["http", "worker"],
            baselineRunId: null,
        });
        recordQaExecution(missing.runDir, {
            id: "api", kind: "http", scope: "http", required: true, terminal: true, status: "PASS",
            startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
            exitCode: 0, assertions: [{name: "status", passed: true, expected: "200", actual: "200"}],
            evidence: [], unverifiedReason: null,
        });
        expect(() => finalizeQaRun(missing.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}))
            .toThrow(/worker|scope/i);

        const excluded = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "excluded behavior",
            scopeLabels: ["browser"],
            baselineRunId: null,
        });
        recordQaExecution(excluded.runDir, {
            id: "browser-excluded", kind: "browser", scope: "browser", required: false, terminal: true,
            status: "NOT_APPLICABLE", startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:00.000Z",
            exitCode: null, assertions: [], evidence: [], unverifiedReason: null,
        });
        writeFileSync(report, qaReport("PASS"));
        expect(() => finalizeQaRun(excluded.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}))
            .toThrow(/required|executable|applicable/i);
    });

    test("reports unavailable currentness and retains open recovery and explicit discard", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const input = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "ship" as const,
            plan: {
                path: "parax-plan://owner-repo/tester--main-plan-20260825-100000.md",
                basename: "tester--main-plan-20260825-100000.md",
            },
            caseEvidence: {status: "VALID" as const, path: "parax-case://owner-repo/tester--main-plan-20260825-100000.md"},
            designEvidence: {paths: [join(fx.root, "approved image\\part|home.png")]},
            source: {commit, dirty: false, targetRevision: "deploy-7"},
            requestedTarget: "release checks",
            scopeLabels: ["cli"],
            baselineRunId: null,
        };
        const created = createQaRun({
            ...input,
            runId: "00000000-0000-4000-8000-000000000001",
        });
        expect(listQaRuns(fx.stateRoot, "owner-repo")).toHaveLength(1);
        const evidence = writeQaEvidence(created.runDir, "release-cli", "result.json", {exitCode: 0});
        recordQaExecution(created.runDir, {
            ...passingRecord(evidence), id: "release-cli", scope: "cli",
        });
        const report = join(fx.root, "report.md");
        writeFileSync(report, qaReport("PASS"));
        finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});

        const current = {repoRoot: fx.repo, casePath: input.caseEvidence.path, designPaths: input.designEvidence.paths, commit, dirty: false, targetRevision: "deploy-7"};
        expect(checkQaRunCurrent(created.runDir, current)).toMatchObject({current: false, overall: "PASS", reasons: [expect.stringContaining("Plan-bound")]});
        const evidenceContent = readFileSync(evidence.path, "utf8");
        writeFileSync(evidence.path, "tampered\n");
        expect(() => readQaRun(created.runDir)).toThrow(/invalid QA run/i);
        expect(() => checkQaRunCurrent(created.runDir, current)).toThrow(/invalid QA run/i);
        writeFileSync(evidence.path, evidenceContent);

        const open = createQaRun({
            ...input,
            owner: "qa-only" as const,
            runId: "00000000-0000-4000-8000-000000000002",
        });
        expect(listQaRuns(fx.stateRoot, "owner-repo").map((item) => item.run.state))
            .toEqual(["finalized", "open"]);
        discardQaRun(open.runDir);
        expect(() => discardQaRun(open.runDir)).not.toThrow();
        expect(listQaRuns(fx.stateRoot, "owner-repo")).toHaveLength(1);
    });

    test("preserves reproduced FAIL while terminal GREEN determines the repaired result", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        recordQaExecution(created.runDir, {
            id: "service-red", kind: "command", scope: "service", required: true, terminal: true,
            status: "FAIL", startedAt: "2026-08-25T10:00:00.000Z", finishedAt: "2026-08-25T10:00:01.000Z",
            exitCode: 1, assertions: [{name: "exit code", passed: false, expected: "0", actual: "1"}],
            evidence: [], unverifiedReason: null,
        });
        annotateQaRun(created.runDir, {kind: "supersede", value: {executionId: "service-red"}});
        recordQaExecution(created.runDir, {
            id: "service-green", kind: "command", scope: "service", required: true, terminal: true,
            status: "PASS", startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
            exitCode: 0, assertions: [{name: "exit code", passed: true, expected: "0", actual: "0"}],
            evidence: [], unverifiedReason: null,
        });
        annotateQaRun(created.runDir, {
            kind: "issue",
            value: {id: "wrong-result", executionId: "service-red", summary: "Wrong service result", disposition: "fixed"},
        });
        annotateQaRun(created.runDir, {
            kind: "fix",
            value: {issueId: "wrong-result", summary: "Correct the service result", files: ["src/service.ts"]},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {issueId: "wrong-result", command: "bun test service", status: "RED", executionId: "service-red"},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {issueId: "wrong-result", command: "bun test service", status: "GREEN", executionId: "service-green"},
        });
        annotateQaRun(created.runDir, {
            kind: "commit",
            value: {issueId: "wrong-result", commit: "d".repeat(40)},
        });
        const report = join(fx.root, "repair-report.md");
        writeFileSync(report, qaReport("PASS"));
        const finalized = finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(finalized.overall).toBe("PASS");
        expect(finalized.executions.map((item) => item.status)).toEqual(["FAIL", "PASS"]);
        expect(finalized.fixes).toHaveLength(1);
        expect(finalized.regressions.map((item) => item.status)).toEqual(["RED", "GREEN"]);
    });

    test("does not let an unannotated non-terminal failure disappear behind PASS", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "hidden failure",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        recordQaExecution(created.runDir, {
            id: "service-red", kind: "command", scope: "service", required: true, terminal: true,
            status: "FAIL", startedAt: "2026-08-25T10:00:00.000Z", finishedAt: "2026-08-25T10:00:01.000Z",
            exitCode: 1, assertions: [{name: "exit code", passed: false, expected: "0", actual: "1"}],
            evidence: [], unverifiedReason: null,
        });
        annotateQaRun(created.runDir, {kind: "supersede", value: {executionId: "service-red"}});
        recordQaExecution(created.runDir, {
            id: "service-green", kind: "command", scope: "service", required: true, terminal: true,
            status: "PASS", startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
            exitCode: 0, assertions: [{name: "exit code", passed: true, expected: "0", actual: "0"}],
            evidence: [], unverifiedReason: null,
        });
        const report = join(fx.root, "hidden-report.md");
        writeFileSync(report, qaReport("PASS"));
        expect(() => finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}))
            .toThrow(/repair|issue|regression|commit|non-terminal/i);
    });

    test("the retest named by GREEN decides the repair even after an earlier PASS in the same scope", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        for (const [id, terminal, status, minute] of [
            ["service-old", true, "PASS", "00"],
            ["service-red", false, "FAIL", "00"],
            ["service-confirm", false, "FAIL", "01"],
            ["service-adjacent", true, "PASS", "02"],
            ["service-retest", true, "PASS", "03"],
        ] as const) {
            recordQaExecution(created.runDir, {
                id, kind: "command", scope: "service", required: true, terminal: true,
                status, startedAt: `2026-08-25T10:${minute}:00.000Z`, finishedAt: `2026-08-25T10:${minute}:01.000Z`,
                exitCode: status === "PASS" ? 0 : 1,
                assertions: [{name: "exit code", passed: status === "PASS", expected: "0", actual: status === "PASS" ? "0" : "1"}],
                evidence: [], unverifiedReason: null,
            });
            if (!terminal) {
                annotateQaRun(created.runDir, {kind: "supersede", value: {executionId: id}});
            }
        }
        annotateQaRun(created.runDir, {
            kind: "issue",
            value: {id: "wrong-result", executionId: "service-red", summary: "Wrong service result", disposition: "fixed"},
        });
        annotateQaRun(created.runDir, {
            kind: "fix",
            value: {issueId: "wrong-result", summary: "Correct the service result", files: ["src/service.ts"]},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {issueId: "wrong-result", command: "bun test service", status: "RED", executionId: "service-red"},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {issueId: "wrong-result", command: "bun test service", status: "GREEN", executionId: "service-retest"},
        });
        annotateQaRun(created.runDir, {
            kind: "commit",
            value: {issueId: "wrong-result", commit: "d".repeat(40)},
        });
        annotateQaRun(created.runDir, {
            kind: "regression",
            value: {issueId: "wrong-result", command: "bun test service", status: "RED", executionId: "service-confirm"},
        });
        const report = join(fx.root, "retest-report.md");
        writeFileSync(report, qaReport("PASS"));
        const original = readFileSync(join(created.runDir, "run.json"));
        mutateRun(created.runDir, (raw) => {
            const regressions = raw.regressions as Array<{status: string; executionId: string}>;
            regressions.find((entry) => entry.status === "GREEN")!.executionId = "service-old";
        });
        expect(() => finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}))
            .toThrow(/GREEN/);
        writeFileSync(join(created.runDir, "run.json"), original);
        const finalized = finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(finalized.overall).toBe("PASS");
        expect(finalized.executions.map((item) => item.status)).toEqual(["PASS", "FAIL", "FAIL", "PASS", "PASS"]);
        expect(finalized.issues).toHaveLength(1);
    });

    test("a failing retest seals the repaired failure as FAIL beside a passing check in the same scope", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        for (const [id, terminal, status, minute] of [
            ["service-red", false, "FAIL", "00"],
            ["service-other", true, "PASS", "01"],
            ["service-retest", true, "FAIL", "02"],
        ] as const) {
            recordQaExecution(created.runDir, {
                id, kind: "command", scope: "service", required: true, terminal: true,
                status, startedAt: `2026-08-25T10:${minute}:00.000Z`, finishedAt: `2026-08-25T10:${minute}:01.000Z`,
                exitCode: status === "PASS" ? 0 : 1,
                assertions: [{name: "exit code", passed: status === "PASS", expected: "0", actual: status === "PASS" ? "0" : "1"}],
                evidence: [], unverifiedReason: null,
            });
            if (!terminal) {
                annotateQaRun(created.runDir, {kind: "supersede", value: {executionId: id}});
            }
        }
        const report = join(fx.root, "failed-retest-report.md");
        writeFileSync(report, qaReport("FAIL"));
        const finalized = finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(finalized.overall).toBe("FAIL");
        expect(finalized.executions.map((item) => item.status)).toEqual(["FAIL", "PASS", "FAIL"]);
    });

    test("preserves the visual result when current input contents are unknown", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const plan = {
            path: "parax-plan://owner-repo/tester--main-plan-20260825-100000.md",
            basename: "tester--main-plan-20260825-100000.md",

        };
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan,
            caseEvidence: {status: "VALID", path: "parax-case://owner-repo/tester--main-plan-20260825-100000.md"},
            designEvidence: {paths: [join(fx.root, "target.png")]},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "dashboard visual",
            scopeLabels: ["visual"],
            baselineRunId: null,
        });
        const visualDir = join(created.runDir, "evidence", "visual");
        const target = join(fx.root, "target.png");
        const screenshot = join(
            visualDir,
            "screenshots",
            "S1.png",
        );
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        createVisualComparisonArtifact({
            runDir: visualDir,
            owner: {type: "qa", id: created.run.runId},
            context: {
                plan: plan.path,
                casePath: created.run.caseEvidence.path!,
                commit,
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
        const visual = referenceQaVisualEvidence(created.runDir, join(visualDir, "visual-comparisons.json"));
        recordQaExecution(created.runDir, {
            id: "dashboard-visual", kind: "visual", scope: "visual", required: true, terminal: true,
            status: "PASS", startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
            exitCode: 0, assertions: [{name: "visual overall", passed: true, expected: "PASS", actual: "PASS"}],
            evidence: [visual], unverifiedReason: null,
        });
        const report = join(fx.root, "visual-report.md");
        writeFileSync(report, qaReport("PASS"));
        finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(checkQaRunCurrent(created.runDir, {repoRoot: fx.repo, casePath: created.run.caseEvidence.path, designPaths: [target], commit, dirty: false, targetRevision: null})).toMatchObject({current: false, overall: "PASS"});
    });

    test("recovers finalization when the exact report was installed before the run update", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "partial report recovery",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const evidence = writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(created.runDir, passingRecord(evidence));
        const staged = join(fx.root, "staged-report.md");
        const report = qaReport("PASS");
        writeFileSync(staged, report);
        writeFileSync(join(created.runDir, "report.md"), report);

        const finalized = finalizeQaRun(created.runDir, {
            stagedReportPath: staged,
            endCommit: commit,
            endDirty: false,
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        expect(readFileSync(join(created.runDir, "report.md"), "utf8")).toBe(report);
    });

    test("retains the selected baseline without blocking finalization of current observations", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const common = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only" as const,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED" as const, path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: "baseline target",
            scopeLabels: ["service"],
        };
        const baseline = createQaRun({...common, baselineRunId: null});
        const baselineEvidence = writeQaEvidence(baseline.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(baseline.runDir, passingRecord(baselineEvidence));
        const report = join(fx.root, "baseline-report.md");
        writeFileSync(report, qaReport("PASS"));
        finalizeQaRun(baseline.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});

        const compared = createQaRun({...common, baselineRunId: baseline.run.runId});
        const comparedEvidence = writeQaEvidence(compared.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(compared.runDir, passingRecord(comparedEvidence));
        expect(finalizeQaRun(compared.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}).overall).toBe("PASS");

        const mismatch = createQaRun({...common, baselineRunId: baseline.run.runId});
        recordQaExecution(mismatch.runDir, {
            ...passingRecord(writeQaEvidence(mismatch.runDir, "other-contract", "result.json", {exitCode: 0})),
            id: "other-contract",
        });
        expect(finalizeQaRun(mismatch.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false})).toMatchObject({overall: "PASS", baselineRunId: baseline.run.runId});
    });
});
