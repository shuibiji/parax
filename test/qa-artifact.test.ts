/**
 * @fileoverview 验证 QA 运行产物的创建、恢复、定稿和新鲜度合同
 */
// Tier: gate · Cost: free · Method: synthetic QA records through the production artifact lifecycle.
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    annotateQaRun,
    captureQaCheckoutFingerprint,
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
        "## Run Identity",
        "## Requested Behavior and Scope",
        "## Scenario Coverage",
        "## Executions",
        "## Findings",
        "## Fixes and Regression",
        "## Deferred Work",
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
    Bun.spawnSync(["git", "init", "-q", repo]);
    writeFileSync(join(repo, "tracked.txt"), "initial\n");
    Bun.spawnSync(["git", "-C", repo, "add", "tracked.txt"]);
    Bun.spawnSync([
        "git", "-C", repo, "-c", "user.name=QA Test", "-c", "user.email=qa@example.test",
        "commit", "-qm", "initial",
    ]);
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

describe("QA run artifact", () => {
    test("creates one UUID run authority with redacted target identity", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {
                commit: checkout.head,
                dirtyFingerprint: checkout.combined,
                targetRevision: null,
            },
            startCheckout: checkout,
            requestedTarget: "https://example.test/check?token=secret",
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
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            overall: null,
            finalizedAt: null,
        });
        const serialized = readFileSync(join(created.runDir, "run.json"), "utf8");
        expect(serialized).not.toContain("secret");
        expect(created.run.target.redacted).toContain("%5BREDACTED%5D");
        expect(created.run.target.requested).toBe("https://example.test/check?token=%5BREDACTED%5D");
    });

    test("reuses an identical run and repeated records after interruption",() => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const options = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa" as const,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED" as const,sha256: null},
            designEvidence: {sha256: null,runIds: []},
            source: {commit: checkout.head,dirtyFingerprint: checkout.combined,targetRevision: null},
            startCheckout: checkout,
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

    test("reuses only identical evidence after an interrupted record write", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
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
        const stagedReport = join(fx.root, "report.md");
        writeFileSync(stagedReport, "# QA Report\n\nPASS\n");
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCheckout: captureQaCheckoutFingerprint(fx.repo),
        })).toThrow(/report|structure/i);
        writeFileSync(stagedReport, qaReport("FAIL"));
        expect(() => finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCheckout: captureQaCheckoutFingerprint(fx.repo),
        })).toThrow(/report|structure/i);
        writeFileSync(stagedReport, qaReport("PASS"));

        const finalized = finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCheckout: captureQaCheckoutFingerprint(fx.repo),
            finalizedAt: "2026-08-25T10:02:00.000Z",
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        expect(finalized.report!.path).toBe(join(created.runDir, "report.md"));
        expect(finalized.report!.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(readQaRun(created.runDir)).toEqual(finalized);
        expect(finalizeQaRun(created.runDir, {
            stagedReportPath: stagedReport,
            endCheckout: checkout,
        })).toEqual(finalized);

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
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "ship service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        const shipEvidence = writeQaEvidence(ship.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(ship.runDir, passingRecord(shipEvidence));
        const report = join(fx.root, "report.md");
        writeFileSync(report, qaReport("PASS"));
        writeFileSync(join(fx.repo, "tracked.txt"), "changed\n");

        for (const runDir of [created.runDir, ship.runDir]) {
            expect(() => finalizeQaRun(runDir, {
                stagedReportPath: report,
                endCheckout: captureQaCheckoutFingerprint(fx.repo),
            })).toThrow(/checkout|mutation/i);
            expect(readQaRun(runDir)).toMatchObject({state: "open", overall: null});
        }
    });

    test("derives FAIL before UNVERIFIED and requires every selected scope", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
        expect(finalizeQaRun(created.runDir, {stagedReportPath: report, endCheckout: checkout}).overall)
            .toBe("FAIL");

        const missing = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
        expect(() => finalizeQaRun(missing.runDir, {stagedReportPath: report, endCheckout: checkout}))
            .toThrow(/worker|scope/i);

        const excluded = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
        expect(() => finalizeQaRun(excluded.runDir, {stagedReportPath: report, endCheckout: checkout}))
            .toThrow(/required|executable|applicable/i);
    });

    test("checks exact currentness, evidence hashes, open recovery, and explicit discard", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const input = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "ship" as const,
            plan: {path: join(fx.root, "plan.md"), basename: "plan.md", sha256: "a".repeat(64)},
            caseEvidence: {status: "VALID" as const, sha256: "b".repeat(64)},
            designEvidence: {sha256: "c".repeat(64), runIds: ["approved-home"]},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: "deploy-7"},
            startCheckout: checkout,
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
        finalizeQaRun(created.runDir, {stagedReportPath: report, endCheckout: checkout});

        expect(checkQaRunCurrent(created.runDir, {
            planSha256: "a".repeat(64), caseSha256: "b".repeat(64), designSha256: "c".repeat(64),
            commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: "deploy-7",
        })).toMatchObject({current: true, overall: "PASS"});
        expect(checkQaRunCurrent(created.runDir, {
            planSha256: "d".repeat(64), caseSha256: "b".repeat(64), designSha256: "c".repeat(64),
            commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: "deploy-7",
        })).toMatchObject({current: false, reasons: [expect.stringMatching(/Plan/i)]});
        writeFileSync(evidence.path, "tampered\n");
        expect(checkQaRunCurrent(created.runDir, {
            planSha256: "a".repeat(64), caseSha256: "b".repeat(64), designSha256: "c".repeat(64),
            commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: "deploy-7",
        })).toMatchObject({current: false, reasons: [expect.stringMatching(/evidence/i)]});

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
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "service contract",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        recordQaExecution(created.runDir, {
            id: "service-red", kind: "command", scope: "service", required: true, terminal: false,
            status: "FAIL", startedAt: "2026-08-25T10:00:00.000Z", finishedAt: "2026-08-25T10:00:01.000Z",
            exitCode: 1, assertions: [{name: "exit code", passed: false, expected: "0", actual: "1"}],
            evidence: [], unverifiedReason: null,
        });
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
        const finalized = finalizeQaRun(created.runDir, {stagedReportPath: report, endCheckout: checkout});
        expect(finalized.overall).toBe("PASS");
        expect(finalized.executions.map((item) => item.status)).toEqual(["FAIL", "PASS"]);
        expect(finalized.fixes).toHaveLength(1);
        expect(finalized.regressions.map((item) => item.status)).toEqual(["RED", "GREEN"]);
    });

    test("does not let an unannotated non-terminal failure disappear behind PASS", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "hidden failure",
            scopeLabels: ["service"],
            baselineRunId: null,
        });
        recordQaExecution(created.runDir, {
            id: "service-red", kind: "command", scope: "service", required: true, terminal: false,
            status: "FAIL", startedAt: "2026-08-25T10:00:00.000Z", finishedAt: "2026-08-25T10:00:01.000Z",
            exitCode: 1, assertions: [{name: "exit code", passed: false, expected: "0", actual: "1"}],
            evidence: [], unverifiedReason: null,
        });
        recordQaExecution(created.runDir, {
            id: "service-green", kind: "command", scope: "service", required: true, terminal: true,
            status: "PASS", startedAt: "2026-08-25T10:01:00.000Z", finishedAt: "2026-08-25T10:01:01.000Z",
            exitCode: 0, assertions: [{name: "exit code", passed: true, expected: "0", actual: "0"}],
            evidence: [], unverifiedReason: null,
        });
        const report = join(fx.root, "hidden-report.md");
        writeFileSync(report, qaReport("PASS"));
        expect(() => finalizeQaRun(created.runDir, {stagedReportPath: report, endCheckout: checkout}))
            .toThrow(/repair|issue|regression|commit|non-terminal/i);
    });

    test("invalidates finalized QA when subordinate visual bytes change", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const plan = {path: join(fx.root, "plan.md"), basename: "plan.md", sha256: "a".repeat(64)};
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa",
            plan,
            caseEvidence: {status: "VALID", sha256: "b".repeat(64)},
            designEvidence: {sha256: "c".repeat(64), runIds: ["approved-dashboard"]},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "dashboard visual",
            scopeLabels: ["visual"],
            baselineRunId: null,
        });
        const visualDir = join(created.runDir, "evidence", "visual");
        const target = join(fx.root, "target.png");
        const screenshot = join(visualDir, "screenshots", "current.png");
        writeFileSync(target, PNG);
        mkdirSync(join(visualDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG);
        createVisualComparisonArtifact({
            runDir: visualDir,
            owner: {type: "qa", id: created.run.runId},
            context: {
                plan: plan.basename,
                caseSha256: "b".repeat(64),
                designSha256: "c".repeat(64),
                commit: checkout.head,
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1", runId: "approved-dashboard", revision: 1,
                sourcePath: target, width: 1, height: 1,
            }],
        });
        recordVisualComparison(visualDir, {
            scenarioId: "S1", runId: "approved-dashboard", screenshotPath: screenshot,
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
        finalizeQaRun(created.runDir, {stagedReportPath: report, endCheckout: checkout});
        const expected = {
            planSha256: "a".repeat(64), caseSha256: "b".repeat(64), designSha256: "c".repeat(64),
            commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null,
        };
        expect(checkQaRunCurrent(created.runDir, expected).current).toBe(true);

        writeFileSync(screenshot, Buffer.concat([PNG, Buffer.from("tampered")]));
        expect(checkQaRunCurrent(created.runDir, expected)).toMatchObject({
            current: false,
            reasons: [expect.stringMatching(/visual|evidence/i)],
        });
    });

    test("recovers finalization when the exact report was installed before the run update", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const created = createQaRun({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only",
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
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
            endCheckout: checkout,
        });
        expect(finalized).toMatchObject({state: "finalized", overall: "PASS"});
        expect(readFileSync(join(created.runDir, "report.md"), "utf8")).toBe(report);
    });

    test("uses only an explicit finalized baseline with matching target, scope, and executors", () => {
        const fx = fixture();
        const checkout = captureQaCheckoutFingerprint(fx.repo);
        const common = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            owner: "qa-only" as const,
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED" as const, sha256: null},
            designEvidence: {sha256: null, runIds: []},
            source: {commit: checkout.head, dirtyFingerprint: checkout.combined, targetRevision: null},
            startCheckout: checkout,
            requestedTarget: "baseline target",
            scopeLabels: ["service"],
        };
        const baseline = createQaRun({...common, baselineRunId: null});
        const baselineEvidence = writeQaEvidence(baseline.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(baseline.runDir, passingRecord(baselineEvidence));
        const report = join(fx.root, "baseline-report.md");
        writeFileSync(report, qaReport("PASS"));
        finalizeQaRun(baseline.runDir, {stagedReportPath: report, endCheckout: checkout});

        const compared = createQaRun({...common, baselineRunId: baseline.run.runId});
        const comparedEvidence = writeQaEvidence(compared.runDir, "service-contract", "result.json", {exitCode: 0});
        recordQaExecution(compared.runDir, passingRecord(comparedEvidence));
        expect(finalizeQaRun(compared.runDir, {stagedReportPath: report, endCheckout: checkout}).overall).toBe("PASS");

        expect(() => createQaRun({
            ...common,
            requestedTarget: "different target",
            baselineRunId: baseline.run.runId,
        })).toThrow(/baseline.*target|identity/i);

        const mismatch = createQaRun({...common, baselineRunId: baseline.run.runId});
        recordQaExecution(mismatch.runDir, {
            ...passingRecord(writeQaEvidence(mismatch.runDir, "other-contract", "result.json", {exitCode: 0})),
            id: "other-contract",
        });
        expect(() => finalizeQaRun(mismatch.runDir, {stagedReportPath: report, endCheckout: checkout}))
            .toThrow(/baseline.*executor/i);
    });
});
