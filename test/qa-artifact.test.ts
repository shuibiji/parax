/**
 * @fileoverview 验证 QA 运行产物的创建、恢复、定稿和新鲜度合同
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join} from "node:path";

import {
    annotateQaRun,
    qaSourceCommit,
    checkQaRunSnapshot,
    createQaRun,
    discardQaRun,
    finalizeQaRun,
    listQaRuns,
    readQaRun,
    recordQaExecution,
    writeQaEvidence,
    type QaExecutionRecord,
} from "../lib/artifacts/qa-artifact.ts";
import {createVisualComparisonArtifact} from "../lib/artifacts/qa-visual-comparison.ts";
import {executeQaRecord} from "../lib/artifacts/qa-execution";
import {findProject, findProjectRowById, refreshFts, withParaxDbReadOnly, type QaRunRow} from "../lib/db";
import {readPlanning, writePlanning} from "../lib/artifacts/plan-artifact";
import {projectRows} from "./helpers/artifact-handoff";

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
 * 读取夹具的运行行以核对独立列
 * @param runDir 运行目录
 */
function stored(runDir: string) {
    const root = dirname(dirname(dirname(dirname(runDir))));
    return readPlanning(root, basename(dirname(dirname(runDir))), (db, project) =>
        findProjectRowById<QaRunRow>(db, "parax_qa_runs", project, basename(runDir)))!;
}

/**
 * 改写夹具明细以验证读取边界
 * @param runDir 运行目录
 * @param content 明细正文
 */
function replaceDetails(runDir: string, content: string) {
    writePlanning(dirname(dirname(dirname(dirname(runDir)))), "owner-repo", (db, project) => {
        db.run("UPDATE parax_qa_runs SET details_json = ? WHERE project_id = ? AND id = ?", [content, project, basename(runDir)]);
    });
}

/**
 * 一次写入待封存的完整执行序列
 * @param runDir 运行目录
 * @param executions 按发生顺序排列的执行记录
 */
function seedExecutions(runDir: string, executions: QaExecutionRecord[]) {
    writePlanning(dirname(dirname(dirname(dirname(runDir)))), "owner-repo", (db, project) => {
        db.run("UPDATE parax_qa_runs SET details_json = json_set(details_json, '$.executions', json(?)) WHERE project_id = ? AND id = ?",
            [JSON.stringify(executions), project, basename(runDir)]);
    });
}

/**
 * 构造同一服务范围内的复测记录
 * @param id 执行标识
 * @param terminal 是否计入最终结果
 * @param status 执行结果
 * @param minute 执行时刻的分钟数
 */
function serviceRecord(id: string, terminal: boolean, status: "PASS" | "FAIL", minute: string): QaExecutionRecord {
    const passed = status === "PASS";
    return {
        id, kind: "command", scope: "service", required: true, terminal,
        status, startedAt: `2026-08-25T10:${minute}:00.000Z`, finishedAt: `2026-08-25T10:${minute}:01.000Z`,
        exitCode: passed ? 0 : 1,
        assertions: [{name: "exit code", passed, expected: "0", actual: passed ? "0" : "1"}],
        evidence: [], unverifiedReason: null,
    };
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
        const row = stored(created.runDir);
        expect(row).toMatchObject({id: created.run.runId, owner: "qa-only", commit_sha: commit, source_dirty: 0, report: null});
        const serialized = row.details_json;
        expect(serialized).not.toContain("secret");
        expect(created.run.target.redacted).toContain("%5BREDACTED%5D");
        expect(serialized).not.toMatch(/private-user|private-pass/);
        expect(new URL(created.run.target.requested).searchParams.get("token")).toBe("[REDACTED]");
        expect(new URLSearchParams(new URL(created.run.target.requested).hash.slice(1)).get("code")).toBe("[REDACTED]");
    });

    test("scopes reads, writes, baselines and physical cleanup to the selected project", () => {
        const {stateRoot, repo, root} = fixture();
        const input = {
            stateRoot, slug: "alpha", owner: "qa" as const, plan: null, baselineRunId: null,
            caseEvidence: {status: "NOT_PROVIDED" as const, path: null}, designEvidence: {paths: []},
            source: {commit: qaSourceCommit(repo), dirty: false, targetRevision: null},
            requestedTarget: "service", scopeLabels: ["service"],
        };
        const a = createQaRun(input);
        const id = a.run.runId;
        const foreign = join(stateRoot, "projects/beta/qa-runs", id);
        const record = serviceRecord("service", true, "PASS", "01");
        expect(listQaRuns(stateRoot, "beta")).toEqual([]);
        expect(() => readQaRun(foreign)).toThrow("cannot read QA run");
        expect(() => recordQaExecution(foreign, record)).toThrow("cannot read QA run");
        discardQaRun(foreign);
        expect(withParaxDbReadOnly(stateRoot, db => findProject(db, "beta"))).toBeNull();
        const b = createQaRun({...input, slug: "beta"});
        expect(() => createQaRun({...input, baselineRunId: id})).toThrow("invalid QA baseline run ID");
        expect(() => createQaRun({...input, slug: "beta", baselineRunId: id})).toThrow("invalid QA baseline run ID");
        expect(() => createQaRun({...input, slug: "beta", runId: id})).toThrow("UNIQUE constraint failed");
        expect(() => readQaRun(foreign)).toThrow("cannot read QA run");
        expect(() => recordQaExecution(foreign, record)).toThrow("cannot read QA run");
        discardQaRun(foreign);
        expect(listQaRuns(stateRoot, "alpha")).toEqual([a]);
        expect(listQaRuns(stateRoot, "beta")).toEqual([b]);
        recordQaExecution(b.runDir, record);
        const stagedReportPath = join(root, "sealed.md");
        writeFileSync(stagedReportPath, qaReport("PASS"));
        const sealed = finalizeQaRun(b.runDir, {stagedReportPath, endCommit: input.source.commit, endDirty: false});
        expect(() => createQaRun({...input, baselineRunId: sealed.runId})).toThrow("invalid QA baseline run ID");
        writePlanning(stateRoot, "alpha", (db, project, user) => {
            db.run(`INSERT INTO parax_assets (id, created_by, created_at, updated_by, updated_at, project_id,
                rel_path, mime_type, size_bytes, owner_table, owner_id)
                VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, 'application/json', 2, 'parax_qa_runs', ?6)`,
            [crypto.randomUUID(), user, a.run.createdAt, project, `qa-runs/${id}/evidence/result.json`, id]);
            refreshFts(db, {project_id: project, source_table: "parax_qa_runs", source_id: id, title: "Draft", content: "Open", tags: "qa"});
        });
        discardQaRun(a.runDir);
        const project = join(stateRoot, "projects/alpha");
        expect(projectRows(project, "SELECT id FROM parax_qa_runs")).toEqual([]);
        expect(projectRows(project, "SELECT id FROM parax_assets")).toEqual([]);
        expect(projectRows(project, "SELECT source_id FROM parax_search_fts")).toEqual([]);
        expect(existsSync(a.runDir)).toBe(false);
        expect(readQaRun(b.runDir)).toEqual(sealed);
        expect(projectRows(join(stateRoot, "projects/beta"), "SELECT source_id, content FROM parax_search_fts"))
            .toEqual([{source_id: b.run.runId, content: qaReport("PASS")}]);
    });

    test("reads valid rows only and ignores unrelated evidence directories", () => {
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
        const original = stored(created.runDir).details_json;
        expect(readQaRun(created.runDir)).toEqual(created.run);
        replaceDetails(created.runDir, "{");
        expect(() => readQaRun(created.runDir)).toThrow(/QA run/);
        replaceDetails(created.runDir, original);
        const incomplete = join(
            fx.stateRoot,
            "projects",
            "owner-repo",
            "qa-runs",
            "10000000-0000-4000-8000-000000000002",
        );
        mkdirSync(incomplete, {recursive: true});
        expect(listQaRuns(fx.stateRoot, "owner-repo")).toEqual([created]);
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
        expect(() => recordQaExecution(absent, serviceRecord("service", true, "PASS", "01"))).toThrow("cannot read QA run");
        discardQaRun(absent);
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
        const before = stored(created.runDir).details_json;
        expect(() => annotateQaRun(created.runDir, {
            kind: "regression",
            value: {
                issueId: "issue-one",
                command: "bun test service",
                status: "RED",
                executionId: "missing-execution",
            },
        })).toThrow(/execution/i);
        expect(stored(created.runDir).details_json).toBe(before);
        expect(() => annotateQaRun(created.runDir, {
            kind: "fix",
            value: {
                issueId: "missing-issue",
                summary: "Invalid fix",
                files: ["src/service.ts"],
            },
        })).toThrow(/issue/i);
        expect(stored(created.runDir).details_json).toBe(before);
    });

    describe("stored QA identities", () => {
        const planPath = "parax-plan://owner-repo/tester--main-plan-20260825-100000.md";
        const mutations: Array<{
            label: string;
            mutate: (value: Record<string, unknown>, alternateEvidence: string) => void;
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
            {label: "plan-dot-segment", mutate: (value) => {
                (value.plan as Record<string, unknown>).path = planPath.replace("owner-repo", "..");
                (value.caseEvidence as Record<string, unknown>).path = planPath.replace("owner-repo", "..").replace("parax-plan:", "parax-case:");
            }},
            {label: "plan-name", mutate: (value) => {
                const plan = value.plan as Record<string, unknown>;
                plan.path = "/plan.md";
                plan.basename = "plan.md";
            }},
            {label: "duplicate-design-path", mutate: (value) => {
                const {paths} = value.designEvidence as {paths: string[]};
                paths.push(paths[0]!);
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
            {label: "alternate-evidence-path", mutate: (value, alternateEvidence) => {
                const executions = value.executions as Array<Record<string, unknown>>;
                const references = executions[0]!.evidence as Array<Record<string, unknown>>;
                references[0]!.path = alternateEvidence;
            }},
        ];
        test.each(mutations)("rejects $label", (mutation) => {
            const fx = fixture();
            const commit = qaSourceCommit(fx.repo);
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
            const original = stored(created.runDir).details_json;
            const alternateEvidence = join(
                created.runDir,
                "evidence",
                "alternate.json",
            );
            writeFileSync(alternateEvidence, "{}\n");
            const raw = JSON.parse(original);
            mutation.mutate(raw, alternateEvidence);
            replaceDetails(created.runDir, JSON.stringify(raw));
            expect(() => readQaRun(created.runDir)).toThrow("invalid QA run");
        });
    });

    test("requires live ordered QA report nodes with section content", () => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const canonicalReport = qaReport("PASS");
        const stagedReportPath = join(fx.root, "report.md");
        /**
         * 创建已有通过记录的待封存运行
         */
        function openRun() {
            const {runDir} = createQaRun({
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
            const evidence = writeQaEvidence(runDir, "service-contract", "result.json", {exitCode: 0});
            recordQaExecution(runDir, passingRecord(evidence));
            return runDir;
        }
        /**
         * 用指定正文封存报告
         * @param runDir 运行目录
         * @param content 报告正文
         */
        function finalize(runDir: string, content: string) {
            writeFileSync(stagedReportPath, content);
            return finalizeQaRun(runDir, {stagedReportPath, endCommit: commit, endDirty: false});
        }

        const runDir = openRun();
        expect(() => finalize(runDir, canonicalReport.replace("- Run: fixture\n", ""))).toThrow("fixed structure");
        expect(() => finalize(runDir, `\`\`\`markdown\n${canonicalReport}\`\`\`\n`)).toThrow("fixed structure");
        expect(() => finalize(runDir, canonicalReport.replace("fixture", "fix\0ture"))).toThrow("canonical text bytes");
        expect(readQaRun(runDir).state).toBe("open");

        expect(finalize(openRun(), canonicalReport.slice(0, -1)).state).toBe("finalized");
        expect(finalize(openRun(), `${canonicalReport}\n`).state).toBe("finalized");
        expect(finalize(openRun(), canonicalReport.replaceAll("\n", "\r\n")).state).toBe("finalized");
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
                    'import {recordQaExecution} from "./lib/artifacts/qa-artifact.ts";',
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

    /**
     * 创建含通过记录和开放问题的只读 QA 运行
     */
    function qaOnlyRunWithIssue() {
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
        annotateQaRun(created.runDir, {kind: "issue", value: issue});
        return {fx, commit, created, evidence};
    }

    const issue = {
        id: "service-note",
        executionId: "service-contract",
        summary: "Repeatable service note",
        disposition: "open" as const,
    };

    test.each([
        {kind: "issue", value: {...issue, id: "fixed-note", disposition: "fixed"}},
        {kind: "fix", value: {issueId: issue.id, summary: "Fix", files: ["source.ts"]}},
        {kind: "regression", value: {issueId: issue.id, executionId: issue.executionId, status: "GREEN", command: "bun test"}},
        {kind: "todo", value: {issueId: issue.id, id: "todo-one", status: "deferred"}},
        {kind: "commit", value: {issueId: issue.id, commit: "d".repeat(40)}},
    ] satisfies Parameters<typeof annotateQaRun>[1][])("qa-only rejects a repair annotation of kind $kind", (annotation) => {
        const {created} = qaOnlyRunWithIssue();
        expect(() => annotateQaRun(created.runDir, annotation)).toThrow(/repair/);
    });

    test("reuses exact finalized writes and rejects changed writes", () => {
        const {fx, commit, created, evidence} = qaOnlyRunWithIssue();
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

        const manifest = stored(created.runDir);
        const options = {stagedReportPath: stagedReport, endDirty: false, endCommit: commit};
        expect(() => finalizeQaRun(created.runDir, {...options, endCommit: "invalid"})).toThrow("invalid QA final commit");
        expect(() => finalizeQaRun(created.runDir, {...options, finalizedAt: "2026-08-25T09:59:59.999Z"}))
            .toThrow("invalid QA finalization timestamp");
        expect(stored(created.runDir)).toEqual(manifest);
        expect(manifest.report).toBeNull();
        const finalized = finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCommit: qaSourceCommit(fx.repo),
            endDirty: false,
            finalizedAt: "2026-08-25T10:02:00.000Z",
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        expect(finalized.report!.body).toBe(qaReport("PASS"));
        expect(stored(created.runDir)).toMatchObject({state: "finalized", result: "PASS", finalized_at: finalized.finalizedAt, report: qaReport("PASS")});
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

        const before = stored(created.runDir).details_json;
        expect(writeQaEvidence(created.runDir, "service-contract", "result.json", {
            exitCode: 0,
            stdout: "ok",
        })).toEqual(evidence);
        expect(recordQaExecution(created.runDir, passingRecord(evidence))).toEqual(finalized);
        expect(annotateQaRun(created.runDir, {kind: "issue", value: issue})).toEqual(finalized);
        expect(stored(created.runDir).details_json).toBe(before);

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

    test.each(["qa-only", "ship"] as const)("keeps %s runs open when the checkout changes", (owner) => {
        const fx = fixture();
        const commit = qaSourceCommit(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", path: null},
            designEvidence: {paths: []},
            source: {commit, dirty: false, targetRevision: null},
            requestedTarget: owner === "ship" ? "ship service contract" : "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const evidence = writeQaEvidence(created.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(created.runDir, passingRecord(evidence));
        const report = join(fx.root, "report.md");
        writeFileSync(report, qaReport("PASS"));
        expect(Bun.spawnSync(["git", "-C", fx.repo, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test", "commit", "--allow-empty", "-qm", "next"]).exitCode).toBe(0);

        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: report,
            endCommit: qaSourceCommit(fx.repo),
            endDirty: false,
        })).toThrow(/checkout|mutation/i);
        expect(readQaRun(created.runDir)).toMatchObject({state: "open", overall: null});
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
        const common = {
            required: true, terminal: true, evidence: [], unverifiedReason: null,
            startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
        };
        seedExecutions(created.runDir, [
            {...common, id: "ui", kind: "browser", scope: "browser", status: "PASS", exitCode: 0,
                assertions: [{name: "expected result", passed: true, expected: "success", actual: "success"}]},
            {...common, id: "api", kind: "http", scope: "http", status: "FAIL", exitCode: 1,
                assertions: [{name: "expected result", passed: false, expected: "success", actual: "failure"}]},
            {...common, id: "job", kind: "command", scope: "worker", status: "UNVERIFIED", exitCode: null,
                assertions: [], unverifiedReason: "No isolated queue"},
        ]);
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
        expect(checkQaRunSnapshot(readQaRun(created.runDir), current)).toMatchObject({current: false, overall: "PASS", reasons: [expect.stringContaining("Plan-bound")]});
        const evidenceContent = readFileSync(evidence.path, "utf8");
        writeFileSync(evidence.path, "tampered\n");
        expect(() => readQaRun(created.runDir)).toThrow(/invalid QA run/i);
        expect(() => checkQaRunSnapshot(readQaRun(created.runDir), current)).toThrow(/invalid QA run/i);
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
        seedExecutions(created.runDir, [
            serviceRecord("service-old", true, "PASS", "00"),
            serviceRecord("service-red", false, "FAIL", "00"),
            serviceRecord("service-confirm", false, "FAIL", "01"),
            serviceRecord("service-adjacent", true, "PASS", "02"),
            serviceRecord("service-retest", true, "PASS", "03"),
        ]);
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
        const original = stored(created.runDir).details_json;
        const raw = JSON.parse(original);
        const regressions = raw.regressions as Array<{status: string; executionId: string}>;
        regressions.find((entry) => entry.status === "GREEN")!.executionId = "service-old";
        replaceDetails(created.runDir, JSON.stringify(raw));
        expect(() => finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false}))
            .toThrow(/GREEN/);
        replaceDetails(created.runDir, original);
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
        seedExecutions(created.runDir, [
            serviceRecord("service-red", false, "FAIL", "00"),
            serviceRecord("service-other", true, "PASS", "01"),
            serviceRecord("service-retest", true, "FAIL", "02"),
        ]);
        const report = join(fx.root, "failed-retest-report.md");
        writeFileSync(report, qaReport("FAIL"));
        const finalized = finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(finalized.overall).toBe("FAIL");
        expect(finalized.executions.map((item) => item.status)).toEqual(["FAIL", "PASS", "FAIL"]);
    });

    test("preserves the visual result when current input contents are unknown", async () => {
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
        const record = await executeQaRecord({
            id: "dashboard-visual", kind: "visual", scope: "visual", required: true,
            comparisons: [{scenarioId: "S1", sourcePath: target, screenshotPath: screenshot}],
        }, {repoRoot: fx.repo, runtimeRoot: ROOT, runDir: created.runDir});
        expect(record.status, record.unverifiedReason ?? "").toBe("PASS");
        expect(record.evidence[1]?.path).toBe(`parax-qa://${created.run.runId}/visual`);
        recordQaExecution(created.runDir, record);
        const report = join(fx.root, "visual-report.md");
        writeFileSync(report, qaReport("PASS"));
        finalizeQaRun(created.runDir, {stagedReportPath: report, endCommit: commit, endDirty: false});
        expect(checkQaRunSnapshot(readQaRun(created.runDir), {repoRoot: fx.repo, casePath: created.run.caseEvidence.path, designPaths: [target], commit, dirty: false, targetRevision: null})).toMatchObject({current: false, overall: "PASS"});
    });

    test("reads a sealed report after the staging file is removed", () => {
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

        const finalized = finalizeQaRun(created.runDir, {
            stagedReportPath: staged,
            endCommit: commit,
            endDirty: false,
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        rmSync(staged);
        expect(readQaRun(created.runDir).report?.body).toBe(report);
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
