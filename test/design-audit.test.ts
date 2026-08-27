/**
 * @fileoverview 验证设计审计的截图、报告和视觉对比证据
 */
// Tier: gate · Cost: free · Method: registered screenshot/report evidence and finalized audit consumers.
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    recordVisualComparison,
} from "../lib/design-visual-comparison.ts";
import {
    addDesignAuditScreenshot,
    createDesignAudit,
    finalizeDesignAudit,
    listFinalizedDesignAudits,
    readDesignAudit,
} from "../lib/design-audit.ts";

const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
/**
 * 构造带指定尺寸的最小 PNG
 * @param width 图片宽度
 * @param height 图片高度
 * @returns PNG 字节
 */
function png(width: number, height: number): Buffer {
    const bytes = Buffer.from(TINY_PNG);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
}
const roots: string[] = [];
/**
 * 创建设计审计临时夹具
 * @returns 临时根目录和状态根目录
 */
function fixture(): {root: string; stateRoot: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-audit-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state")};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design audit artifact", () => {
    test("creates an exact audit identity without persisting URL secrets", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "dashboard-review",
            targetUrl: "https://example.test/dashboard?token=secret#session=also-secret",
            compared: {
                plan: "tester-main-plan.md",
                mockupRunId: "approved-dashboard",
                finalizedRunId: "dashboard-html",
            },
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        expect(created.auditDir).toBe(join(
            fx.stateRoot,
            "projects/owner-repo/design-audits/dashboard-review",
        ));
        expect(created.audit).toEqual({
            version: 1,
            auditId: "dashboard-review",
            slug: "owner-repo",
            targetUrl: "https://example.test/dashboard?token=%5BREDACTED%5D#session=%5BREDACTED%5D",
            compared: {
                plan: "tester-main-plan.md",
                mockupRunId: "approved-dashboard",
                finalizedRunId: "dashboard-html",
            },
            status: "open",
            screenshots: [],
            reportPath: null,
            summary: null,
            createdAt: "2026-08-24T10:00:00.000Z",
            updatedAt: "2026-08-24T10:00:00.000Z",
            finalizedAt: null,
        });
        const serialized = readFileSync(join(created.auditDir, "audit.json"), "utf8");
        expect(serialized).not.toContain("secret");
        expect(serialized).toContain("%5BREDACTED%5D");
    });

    test("reuses an identical audit and rejects a different identity",() => {
        const fx = fixture();
        const options = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "repeat-review",
            targetUrl: "https://example.test/dashboard",
            compared: {plan: "tester-main-plan.md",mockupRunId: "approved-dashboard"},
            now: new Date("2026-08-24T10:00:00.000Z"),
        };
        const first = createDesignAudit(options);
        const repeated = createDesignAudit({...options,now: new Date("2026-08-24T11:00:00.000Z")});
        expect(repeated).toEqual(first);
        expect(() => createDesignAudit({...options,targetUrl: "https://example.test/settings"}))
            .toThrow(/identity conflict/i);
        expect(readDesignAudit(first.auditDir)).toEqual(first.audit);
    });

    test("repairs an empty interrupted audit directory",() => {
        const fx = fixture();
        const auditDir = join(fx.stateRoot,"projects/owner-repo/design-audits/interrupted-review");
        mkdirSync(auditDir,{recursive: true});
        expect(createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "interrupted-review",
            targetUrl: "https://example.test",
            compared: {},
        })).toMatchObject({auditDir,audit: {status: "open"}});
    });

    test("registers only real PNG evidence inside the exact audit directory", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "responsive-review",
            targetUrl: "http://127.0.0.1:3000",
            compared: {},
        });
        const screenshot = join(created.auditDir, "screenshots", "375x900.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(375, 900));
        expect(addDesignAuditScreenshot(created.auditDir, {
            width: 375,
            height: 900,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: true});
        expect(addDesignAuditScreenshot(created.auditDir, {
            width: 375,
            height: 900,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: false});

        const downscaled = join(created.auditDir, "screenshots", "1000x3000-downscaled.png");
        writeFileSync(downscaled, png(667, 2000));
        expect(addDesignAuditScreenshot(created.auditDir, {
            width: 1000,
            height: 3000,
            path: downscaled,
        })).toMatchObject({changed: true});
        expect(readDesignAudit(created.auditDir).screenshots).toContainEqual(
            expect.objectContaining({width: 1000, height: 3000, path: downscaled}),
        );

        const outside = join(fx.root, "outside.png");
        writeFileSync(outside, png(768, 900));
        expect(() => addDesignAuditScreenshot(created.auditDir, {
            width: 768,
            height: 900,
            path: outside,
        })).toThrow(/audit|inside/i);
        const fake = join(created.auditDir, "screenshots", "fake.png");
        writeFileSync(fake, "not a png");
        expect(() => addDesignAuditScreenshot(created.auditDir, {
            width: 1024,
            height: 900,
            path: fake,
        })).toThrow(/PNG/i);
        const wrongViewport = join(created.auditDir, "screenshots", "wrong-viewport.png");
        writeFileSync(wrongViewport, TINY_PNG);
        expect(() => addDesignAuditScreenshot(created.auditDir, {
            width: 320,
            height: 200,
            path: wrongViewport,
        })).toThrow(/viewport|matching/i);
    });

    test("registers before and after evidence at the same viewport as separate proof", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "before-after-review",
            targetUrl: "http://127.0.0.1:3000",
            compared: {},
        });
        const screenshots = join(created.auditDir, "screenshots");
        mkdirSync(screenshots, {recursive: true});
        const before = join(screenshots, "before-375x900.png");
        const after = join(screenshots, "after-375x900.png");
        writeFileSync(before, png(375, 900));
        writeFileSync(after, png(375, 900));

        expect(addDesignAuditScreenshot(created.auditDir, {
            phase: "before",
            width: 375,
            height: 900,
            path: before,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: true});
        expect(addDesignAuditScreenshot(created.auditDir, {
            phase: "after",
            width: 375,
            height: 900,
            path: after,
            addedAt: "2026-08-24T10:02:00.000Z",
        })).toMatchObject({changed: true});
        expect(readDesignAudit(created.auditDir).screenshots).toEqual([
            {
                phase: "before",
                width: 375,
                height: 900,
                path: before,
                addedAt: "2026-08-24T10:01:00.000Z",
            },
            {
                phase: "after",
                width: 375,
                height: 900,
                path: after,
                addedAt: "2026-08-24T10:02:00.000Z",
            },
        ]);
    });

    test("cannot finalize until screenshots and a report are registered", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "final-review",
            targetUrl: "https://example.test",
            compared: {},
        });
        const report = join(fx.root, "report.md");
        writeFileSync(report, "# Design Audit\n\nNo blocking findings.\n");
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "No blocking findings",
        })).toThrow(/screenshot/i);
        expect(readDesignAudit(created.auditDir)).toMatchObject({
            status: "open",
            screenshots: [],
            reportPath: null,
            summary: null,
            finalizedAt: null,
        });

        const screenshot = join(created.auditDir, "screenshots", "1440x900.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(1440, 900));
        addDesignAuditScreenshot(created.auditDir, {width: 1440, height: 900, path: screenshot});
        const finalized = finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "No blocking findings",
            finalizedAt: "2026-08-24T10:05:00.000Z",
        });
        expect(finalized).toMatchObject({status: "finalized", summary: "No blocking findings"});
        expect(readFileSync(finalized.reportPath!, "utf8")).toContain("No blocking findings");
        expect(readDesignAudit(created.auditDir)).toEqual(finalized);
        expect(createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "final-review",
            targetUrl: "https://example.test",
            compared: {},
        }).audit).toEqual(finalized);
        expect(addDesignAuditScreenshot(created.auditDir,{
            width: 1440,
            height: 900,
            path: screenshot,
        })).toEqual({changed: false,audit: finalized});
        expect(finalizeDesignAudit(created.auditDir,{
            stagedReportPath: report,
            summary: "No blocking findings",
        })).toEqual(finalized);
        expect(listFinalizedDesignAudits(fx.stateRoot, "owner-repo").map((item) => item.audit.auditId))
            .toEqual(["final-review"]);
    });

    test("a mockup-bound audit cannot finalize without matching visual comparison evidence", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "visual-review",
            targetUrl: "https://example.test/dashboard",
            compared: {plan: "tester-main-plan.md", mockupRunId: "approved-dashboard"},
        });
        const screenshot = join(created.auditDir, "screenshots", "actual.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, TINY_PNG);
        addDesignAuditScreenshot(created.auditDir, {width: 1, height: 1, path: screenshot});
        const report = join(fx.root, "visual-report.md");
        writeFileSync(report, "# Design Audit\n\nVisual result recorded.\n");
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Visual result recorded",
        })).toThrow(/visual comparison/i);

        const target = join(fx.root, "approved.png");
        writeFileSync(target, TINY_PNG);
        createVisualComparisonArtifact({
            runDir: created.auditDir,
            owner: {type: "design-review", id: "visual-review"},
            context: {
                plan: "tester-main-plan.md",
                caseSha256: "a".repeat(64),
                designSha256: "b".repeat(64),
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                runId: "approved-dashboard",
                revision: 1,
                sourcePath: target,
                width: 1,
                height: 1,
            }],
        });
        recordVisualComparison(created.auditDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: screenshot,
        });
        finalizeVisualComparisonArtifact(created.auditDir);
        expect(finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Visual result recorded",
        })).toMatchObject({status: "finalized"});
    });

    test("rejects tampered finalized evidence instead of claiming completion", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "tampered-review",
            targetUrl: "https://example.test",
            compared: {},
        });
        const statePath = join(created.auditDir, "audit.json");
        const state = JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>;
        state.status = "finalized";
        state.summary = "fabricated completion";
        state.reportPath = join(created.auditDir, "missing-report.md");
        writeFileSync(statePath, JSON.stringify(state));
        expect(() => readDesignAudit(created.auditDir)).toThrow(/invalid|evidence|report/i);
    });
});
