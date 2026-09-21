/**
 * @fileoverview 验证设计产物从中断状态恢复到完整元数据
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {createDesignRun} from "../lib/design-artifact.ts";
import {
    addDesignAuditScreenshot,
    createDesignAudit,
    finalizeDesignAudit,
    listFinalizedDesignAudits,
    readDesignAudit,
} from "../lib/design-audit.ts";
import {
    listFinalizedDesigns,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design-finalized.ts";
import {FINALIZED_PRETEXT_VERSION} from "../lib/design-finalized.ts";

const roots: string[] = [];
const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
/**
 * 生成指定尺寸的 PNG 夹具
 * @param width 图片宽度
 * @param height 图片高度
 * @returns PNG 内容
 */
function png(width: number, height: number): Buffer {
    const bytes = Buffer.from(PNG);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
}

/**
 * 创建并登记隔离状态根
 * @returns 状态根路径
 */
function root(): string {
    const value = mkdtempSync(join(tmpdir(), "parax-design-recovery-"));
    roots.push(value);
    return value;
}

afterEach(() => {
    for (const value of roots.splice(0)) {
        rmSync(value, {recursive: true, force: true});
    }
});

describe("Design artifact interruption recovery", () => {
    test("rebuilds finalized metadata when an output file survived alone", () => {
        const stateRoot = root();
        const created = createDesignRun({
            stateRoot,
            slug: "owner-repo",
            screen: "Dashboard",
            branch: "feature/design",
            kind: "html",
            input: {type: "description", value: "Dashboard prototype"},
            runId: "finalized-recovery",
            now: new Date("2026-08-24T11:00:00.000Z"),
        });
        const staged = join(stateRoot, "prototype.html");
        writeFileSync(staged, "<!doctype html><title>Dashboard</title>\n");
        const first = writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: FINALIZED_PRETEXT_VERSION,
            now: new Date("2026-08-24T11:01:00.000Z"),
        });
        unlinkSync(join(created.runDir, "finalized.json"));
        expect(existsSync(first.outputPath)).toBe(true);
        expect(() => readFinalizedDesign(created.runDir)).toThrow("finalized design is missing");
        expect(() => listFinalizedDesigns(stateRoot, "owner-repo")).toThrow("incomplete finalized design");

        const recovered = writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: FINALIZED_PRETEXT_VERSION,
            now: new Date("2026-08-24T11:02:00.000Z"),
        });
        expect(readFinalizedDesign(created.runDir)).toEqual(recovered);
        expect(listFinalizedDesigns(stateRoot, "owner-repo")).toHaveLength(1);
    });

    test("finalizes an open audit when report.md survived the interrupted metadata write", () => {
        const stateRoot = root();
        const created = createDesignAudit({
            stateRoot,
            slug: "owner-repo",
            auditId: "audit-recovery",
            targetUrl: "http://127.0.0.1:3000/dashboard",
            compared: {},
            now: new Date("2026-08-24T12:00:00.000Z"),
        });
        const screenshot = join(created.auditDir, "screenshots", "evidence-375x800.png");
        mkdirSync(join(created.auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(375, 800));
        addDesignAuditScreenshot(created.auditDir, {
            id: "evidence-375x800",
            width: 375,
            height: 800,
            path: screenshot,
            addedAt: "2026-08-24T12:01:00.000Z",
        });
        const openState = readFileSync(join(created.auditDir, "audit.json"), "utf8");
        const staged = join(stateRoot, "report.md");
        writeFileSync(staged, "# Design Audit\n\nNo blocking findings.\n");
        const first = finalizeDesignAudit(created.auditDir, {
            stagedReportPath: staged,
            summary: "No blocking findings.",
            finalizedAt: "2026-08-24T12:02:00.000Z",
        });
        writeFileSync(join(created.auditDir, "audit.json"), openState);
        expect(existsSync(first.reportPath!)).toBe(true);
        expect(readDesignAudit(created.auditDir).status).toBe("open");
        expect(listFinalizedDesignAudits(stateRoot, "owner-repo")).toEqual([]);

        const recovered = finalizeDesignAudit(created.auditDir, {
            stagedReportPath: first.reportPath!,
            summary: "No blocking findings.",
            finalizedAt: "2026-08-24T12:03:00.000Z",
        });
        expect(recovered.status).toBe("finalized");
        expect(readDesignAudit(created.auditDir)).toEqual(recovered);
        expect(listFinalizedDesignAudits(stateRoot, "owner-repo")).toHaveLength(1);
    });
});
