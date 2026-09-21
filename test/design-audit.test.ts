/**
 * @fileoverview 验证设计审计的截图、报告和视觉对比证据
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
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
const OTHER_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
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
const CLI = join(import.meta.dir, "..", "bin", "parax-design.ts");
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
                plan: "tester-main-plan-20260824-100000.md",
                mockupPath: join(fx.root, "approved image\\part|dashboard.png"),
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
                plan: "tester-main-plan-20260824-100000.md",
                mockupPath: join(fx.root, "approved image\\part|dashboard.png"),
                finalizedRunId: "dashboard-html",
            },
            status: "open",
            screenshots: [],
            reportPath: null,
            reportSha256: null,
            reportBytes: null,
            summary: null,
            createdAt: "2026-08-24T10:00:00.000Z",
            updatedAt: "2026-08-24T10:00:00.000Z",
            finalizedAt: null,
        });
        const serialized = readFileSync(join(created.auditDir, "audit.json"), "utf8");
        expect(serialized).not.toContain("secret");
        expect(serialized).toContain("%5BREDACTED%5D");
    });

    test("creates and strictly reads an audit through the CLI with an exact mockup path", () => {
        const fx = fixture();
        const mockupPath = join(fx.root, "approved image\\part|dashboard.png");
        writeFileSync(mockupPath, TINY_PNG);
        const result = Bun.spawnSync([process.execPath, CLI, "audit", "create"], {
            cwd: fx.root,
            env: {
                ...process.env,
                HOME: fx.root,
                TMPDIR: fx.root,
                PARAX_STATE_ROOT: fx.stateRoot,
                SLUG: "owner-repo",
                DESIGN_AUDIT_ID: "exact-path-review",
                DESIGN_AUDIT_URL: "https://example.test/dashboard",
                DESIGN_AUDIT_COMPARE_PLAN: "tester-main-plan-20260824-100000.md",
                DESIGN_AUDIT_COMPARE_MOCKUP: mockupPath,
                DESIGN_AUDIT_COMPARE_FINALIZED: "",
            },
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const created = JSON.parse(result.stdout.toString());
        expect(created.audit.compared.mockupPath).toBe(mockupPath);
        expect(readDesignAudit(created.auditDir)).toEqual(created.audit);
        expect(() => createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "relative-path-review",
            targetUrl: "https://example.test/dashboard",
            compared: {mockupPath: "designs/variant-A.png"},
        })).toThrow(/mockupPath/i);
    });

    test("requires canonical audit state bytes and fails family reads closed", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "canonical-review",
            targetUrl: "https://example.test",
            compared: {
                plan: "tester-main-plan-20260824-100000.md",
                mockupPath: join(fx.root, "approved image\\part|dashboard.png"),
                finalizedRunId: "dashboard-html",
            },
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const statePath = join(created.auditDir, "audit.json");
        const original = readFileSync(statePath, "utf8");
        expect(original).toBe(`${JSON.stringify(created.audit, null, 2)}\n`);
        const reorderedTopLevel = Object.fromEntries(
            Object.entries(JSON.parse(original) as Record<string, unknown>).reverse(),
        );
        const reorderedCompared = JSON.parse(original) as Record<string, unknown>;
        reorderedCompared.compared = Object.fromEntries(
            Object.entries(reorderedCompared.compared as Record<string, unknown>).reverse(),
        );
        const mutations = [
            {label: "missing-final-newline", value: original.slice(0, -1)},
            {label: "extra-final-newline", value: `${original}\n`},
            {label: "crlf", value: original.replaceAll("\n", "\r\n")},
            {label: "top-level-order", value: `${JSON.stringify(reorderedTopLevel, null, 2)}\n`},
            {label: "compared-order", value: `${JSON.stringify(reorderedCompared, null, 2)}\n`},
        ];
        for (const mutation of mutations) {
            expect(mutation.value, mutation.label).not.toBe(original);
            writeFileSync(statePath, mutation.value);
            expect(() => readDesignAudit(created.auditDir), mutation.label)
                .toThrow(/canonical|audit/i);
            expect(() => listFinalizedDesignAudits(fx.stateRoot, "owner-repo"), mutation.label)
                .toThrow(/canonical|audit/i);
        }
    });

    test("reuses an identical audit and rejects a different identity",() => {
        const fx = fixture();
        const options = {
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "repeat-review",
            targetUrl: "https://example.test/dashboard",
            compared: {plan: "tester-main-plan-20260824-100000.md",mockupPath: join(fx.root, "approved image\\part|dashboard.png")},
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
        const temp = join(
            auditDir,
            "audit.json.123.00000000-0000-4000-8000-000000000000.tmp",
        );
        writeFileSync(temp, "partial");
        expect(() => listFinalizedDesignAudits(fx.stateRoot, "owner-repo"))
            .toThrow(/incomplete design audit/i);
        expect(createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "interrupted-review",
            targetUrl: "https://example.test",
            compared: {},
        })).toMatchObject({auditDir,audit: {status: "open"}});
        expect(existsSync(temp)).toBe(false);
    });

    test("registers only real PNG evidence inside the exact audit directory", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "responsive-review",
            targetUrl: "http://127.0.0.1:3000",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshot = join(created.auditDir, "screenshots", "evidence-375x900.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(375, 900));
        expect(addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-375x900",
            width: 375,
            height: 900,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: true});
        expect(addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-375x900",
            width: 375,
            height: 900,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: false});

        const downscaled = join(created.auditDir, "screenshots", "evidence-1000x3000.png");
        writeFileSync(downscaled, png(667, 2000));
        expect(addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-1000x3000",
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
            id: "evidence-768x900",
            width: 768,
            height: 900,
            path: outside,
        })).toThrow(/audit|inside/i);
        const fake = join(created.auditDir, "screenshots", "evidence-1024x900.png");
        writeFileSync(fake, "not a png");
        expect(() => addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-1024x900",
            width: 1024,
            height: 900,
            path: fake,
        })).toThrow(/PNG/i);
        const wrongViewport = join(
            created.auditDir,
            "screenshots",
            "evidence-320x200.png",
        );
        writeFileSync(wrongViewport, TINY_PNG);
        expect(() => addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-320x200",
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
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshots = join(created.auditDir, "screenshots");
        mkdirSync(screenshots, {recursive: true});
        const before = join(screenshots, "before-375x900.png");
        const after = join(screenshots, "after-375x900.png");
        writeFileSync(before, png(375, 900));
        writeFileSync(after, png(375, 900));

        expect(addDesignAuditScreenshot(created.auditDir, {
            id: "before-375x900",
            phase: "before",
            width: 375,
            height: 900,
            path: before,
            addedAt: "2026-08-24T10:01:00.000Z",
        })).toMatchObject({changed: true});
        expect(addDesignAuditScreenshot(created.auditDir, {
            id: "after-375x900",
            phase: "after",
            width: 375,
            height: 900,
            path: after,
            addedAt: "2026-08-24T10:02:00.000Z",
        })).toMatchObject({changed: true});
        expect(readDesignAudit(created.auditDir).screenshots).toEqual([
            {
                id: "before-375x900",
                phase: "before",
                width: 375,
                height: 900,
                path: before,
                sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
                addedAt: "2026-08-24T10:01:00.000Z",
            },
            {
                id: "after-375x900",
                phase: "after",
                width: 375,
                height: 900,
                path: after,
                sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
                addedAt: "2026-08-24T10:02:00.000Z",
            },
        ]);
    });

    test("serializes concurrent screenshot registrations without losing evidence", async () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "concurrent-review",
            targetUrl: "http://127.0.0.1:3000",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshots = join(created.auditDir, "screenshots");
        mkdirSync(screenshots, {recursive: true});
        const inputs = [
            {id: "before-375x900", phase: "before", path: join(screenshots, "before-375x900.png")},
            {id: "after-375x900", phase: "after", path: join(screenshots, "after-375x900.png")},
        ] as const;
        for (const input of inputs) {
            writeFileSync(input.path, png(375, 900));
        }
        const children = inputs.map((input) => Bun.spawn(
            [process.execPath, CLI, "audit", "add-screenshot"],
            {
                cwd: fx.root,
                env: {
                    ...process.env,
                    HOME: fx.root,
                    PARAX_STATE_ROOT: fx.stateRoot,
                    SLUG: "owner-repo",
                    DESIGN_AUDIT_DIR: created.auditDir,
                    DESIGN_AUDIT_SCREENSHOT_ID: input.id,
                    DESIGN_AUDIT_SCREENSHOT_PHASE: input.phase,
                    DESIGN_AUDIT_SCREENSHOT: input.path,
                    DESIGN_AUDIT_WIDTH: "375",
                    DESIGN_AUDIT_HEIGHT: "900",
                },
                stdout: "pipe",
                stderr: "pipe",
            },
        ));
        const results = await Promise.all(children.map(async (child) => {
            const [exitCode, stdout, stderr] = await Promise.all([
                child.exited,
                new Response(child.stdout).text(),
                new Response(child.stderr).text(),
            ]);
            return {exitCode, stdout, stderr};
        }));
        expect(results.map((result) => result.exitCode), JSON.stringify(results)).toEqual([0, 0]);
        expect(readDesignAudit(created.auditDir).screenshots.map((item) => item.id).sort())
            .toEqual(["after-375x900", "before-375x900"]);
    });

    test("cannot finalize until screenshots and a report are registered", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "final-review",
            targetUrl: "https://example.test",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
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
            reportSha256: null,
            reportBytes: null,
            summary: null,
            finalizedAt: null,
        });

        const screenshot = join(created.auditDir, "screenshots", "evidence-1440x900.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(1440, 900));
        addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-1440x900",
            width: 1440,
            height: 900,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        });
        const invalidReport = join(fx.root, "invalid-report.md");
        writeFileSync(invalidReport, "# Design Audit\n\nMissing final newline.");
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: invalidReport,
            summary: "Invalid report bytes",
        })).toThrow(/canonical|newline|LF/i);
        expect(readDesignAudit(created.auditDir).status).toBe("open");
        writeFileSync(join(created.auditDir, "report.md"), readFileSync(report));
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
            now: new Date("2026-08-24T10:00:00.000Z"),
        }).audit).toEqual(finalized);
        expect(addDesignAuditScreenshot(created.auditDir,{
            id: "evidence-1440x900",
            width: 1440,
            height: 900,
            path: screenshot,
        })).toEqual({changed: false,audit: finalized});
        expect(finalizeDesignAudit(created.auditDir,{
            stagedReportPath: report,
            summary: "No blocking findings",
        })).toEqual(finalized);
        writeFileSync(report, "# Design Audit\n\nChanged after finalization.\n");
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Changed after finalization",
        })).toThrow(/identity conflict/i);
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
            compared: {
                plan: "tester-main-plan-20260824-100000.md",
                mockupPath: join(fx.root, "approved image\\part|dashboard.png"),
            },
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshot = join(
            created.auditDir,
            "screenshots",
            "S1.png",
        );
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, TINY_PNG);
        addDesignAuditScreenshot(created.auditDir, {
            id: "S1",
            width: 1,
            height: 1,
            path: screenshot,
        });
        const report = join(fx.root, "visual-report.md");
        writeFileSync(report, "# Design Audit\n\nVisual result recorded.\n");
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Visual result recorded",
        })).toThrow(/visual comparison/i);

        const target = created.audit.compared.mockupPath!;
        writeFileSync(target, TINY_PNG);
        createVisualComparisonArtifact({
            runDir: created.auditDir,
            owner: {type: "design-review", id: "visual-review"},
            context: {
                plan: "tester-main-plan-20260824-100000.md",
                caseSha256: "a".repeat(64),
                designSha256: "b".repeat(64),
                commit: "c".repeat(40),
                dirty: false,
            },
            requirements: [{
                scenarioId: "S1",
                sourcePath: target,
                width: 1,
                height: 1,
            }],
        });
        recordVisualComparison(created.auditDir, {
            scenarioId: "S1",
            sourcePath: target,
            screenshotPath: screenshot,
        });
        finalizeVisualComparisonArtifact(created.auditDir);
        const current = readDesignAudit(created.auditDir);
        const auditPath = join(created.auditDir, "audit.json");
        writeFileSync(auditPath, `${JSON.stringify({
            ...current,
            compared: {...current.compared, mockupPath: join(fx.root, "different.png")},
        }, null, 2)}\n`);
        expect(() => finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Visual result recorded",
        })).toThrow(/does not match/i);
        writeFileSync(auditPath, `${JSON.stringify(current, null, 2)}\n`);
        expect(finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "Visual result recorded",
        })).toMatchObject({status: "finalized"});
    });

    test("rejects open comparison objects and legacy screenshot rows", () => {
        const fx = fixture();
        const compared = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "open-compared-review",
            targetUrl: "https://example.test",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const comparedPath = join(compared.auditDir, "audit.json");
        const comparedState = JSON.parse(readFileSync(comparedPath, "utf8")) as Record<string, unknown>;
        comparedState.compared = {unexpected: true};
        writeFileSync(comparedPath, JSON.stringify(comparedState));
        expect(() => readDesignAudit(compared.auditDir)).toThrow(/invalid|evidence/i);

        const screenshotAudit = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "legacy-screenshot-review",
            targetUrl: "https://example.test",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshot = join(screenshotAudit.auditDir, "screenshots", "evidence-1x1.png");
        mkdirSync(join(screenshotAudit.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, TINY_PNG);
        addDesignAuditScreenshot(screenshotAudit.auditDir, {
            id: "evidence-1x1",
            width: 1,
            height: 1,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        });
        const screenshotPath = join(screenshotAudit.auditDir, "audit.json");
        const screenshotState = JSON.parse(readFileSync(screenshotPath, "utf8")) as Record<string, unknown>;
        const row = (screenshotState.screenshots as Array<Record<string, unknown>>)[0]!;
        delete row.phase;
        writeFileSync(screenshotPath, JSON.stringify(screenshotState));
        expect(() => readDesignAudit(screenshotAudit.auditDir)).toThrow(/invalid|evidence/i);
    });

    test("rejects modified screenshot and report bytes", () => {
        const fx = fixture();
        const created = createDesignAudit({
            stateRoot: fx.stateRoot,
            slug: "owner-repo",
            auditId: "byte-identity-review",
            targetUrl: "https://example.test",
            compared: {},
            now: new Date("2026-08-24T10:00:00.000Z"),
        });
        const screenshot = join(created.auditDir, "screenshots", "evidence-1x1.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, TINY_PNG);
        addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-1x1",
            width: 1,
            height: 1,
            path: screenshot,
            addedAt: "2026-08-24T10:01:00.000Z",
        });
        writeFileSync(screenshot, OTHER_PNG);
        expect(() => readDesignAudit(created.auditDir)).toThrow(/invalid|evidence|screenshot/i);

        writeFileSync(screenshot, TINY_PNG);
        const report = join(fx.root, "report.md");
        writeFileSync(report, "# Design Audit\n\nNo blocking findings.\n");
        const finalized = finalizeDesignAudit(created.auditDir, {
            stagedReportPath: report,
            summary: "No blocking findings",
            finalizedAt: "2026-08-24T10:02:00.000Z",
        });
        writeFileSync(finalized.reportPath!, "# Design Audit\n\nTampered.\n");
        expect(() => readDesignAudit(created.auditDir)).toThrow(/invalid|evidence|report/i);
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
