/**
 * @fileoverview 验证视觉对比产物的身份、评分、定稿和防篡改合同
 *
 * Tier: gate · Cost: free · Method: real image bytes, synthetic comparator output, and durable run artifacts.
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    readVisualComparisonArtifact,
    recordVisualComparison,
} from "../lib/design-visual-comparison.ts";

const PNG_A = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const PNG_B = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建视觉对比产物的隔离目录和批准图片
 * @returns 运行目录与批准图片路径
 */
function fixture(): {root: string; runDir: string; target: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-comparison-"));
    roots.push(root);
    const runDir = join(root, "audit");
    mkdirSync(runDir, {recursive: true});
    const target = join(root, "approved.png");
    writeFileSync(target, PNG_A);
    return {root, runDir, target};
}

/**
 * 创建视觉对比产物
 * @param fx 视觉对比夹具
 * @param requirements 视觉目标要求
 * @returns 创建后的视觉对比产物
 */
function create(fx: ReturnType<typeof fixture>, requirements = [{
    scenarioId: "S1",
    runId: "approved-dashboard",
    revision: 2,
    sourcePath: fx.target,
    width: 1,
    height: 1,
}]): ReturnType<typeof createVisualComparisonArtifact> {
    return createVisualComparisonArtifact({
        runDir: fx.runDir,
        owner: {type: "design-review", id: "dashboard-audit"},
        context: {
            plan: "tester-main-plan.md",
            caseSha256: "a".repeat(64),
            designSha256: "b".repeat(64),
            commit: "c".repeat(40),
            dirty: false,
        },
        requirements,
        now: new Date("2026-08-25T10:00:00.000Z"),
    });
}

/**
 * 写入视觉对比截图
 * @param fx 视觉对比夹具
 * @param name 截图文件名
 * @param bytes 图片字节
 * @returns 截图路径
 */
function screenshot(fx: ReturnType<typeof fixture>, name: string, bytes: Buffer): string {
    const dir = join(fx.runDir, "screenshots");
    mkdirSync(dir, {recursive: true});
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return path;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("visual comparison artifact", () => {
    test("freezes the exact target and deterministically passes identical bytes", () => {
        const fx = fixture();
        create(fx);
        const artifact = readVisualComparisonArtifact(fx.runDir);
        expect(artifact).toMatchObject({
            version: 1,
            owner: {type: "design-review", id: "dashboard-audit"},
            status: "open",
            overall: null,
            requirements: [{scenarioId: "S1", runId: "approved-dashboard", revision: 2, width: 1, height: 1}],
            results: [],
        });
        expect(existsSync(artifact.requirements[0]!.targetPath)).toBe(true);

        const actual = screenshot(fx,"actual.png",PNG_A);
        const result = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        });
        expect(result).toMatchObject({status: "PASS", matchScore: 100, differences: []});
        expect(recordVisualComparison(fx.runDir,{
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        })).toEqual(result);
        const finalized = finalizeVisualComparisonArtifact(fx.runDir,"2026-08-25T10:02:00.000Z");
        expect(finalized).toMatchObject({status: "finalized", overall: "PASS"});
        expect(create(fx)).toEqual(finalized);
        expect(recordVisualComparison(fx.runDir,{
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: actual,
            comparedAt: "2026-08-25T10:01:00.000Z",
        })).toEqual(result);
        expect(finalizeVisualComparisonArtifact(fx.runDir)).toEqual(finalized);
    });

    test("reuses an identical artifact and rejects a changed target",() => {
        const fx = fixture();
        const first = create(fx);
        const repeated = create(fx);
        expect(repeated).toEqual(first);

        writeFileSync(fx.target,PNG_B);
        expect(() => create(fx)).toThrow(/identity conflict/i);
        expect(readVisualComparisonArtifact(fx.runDir)).toEqual(first);
    });

    test("rejects approved targets that cannot fit the Browser screenshot boundary", () => {
        const fx = fixture();
        const oversized = Buffer.from(PNG_A);
        oversized.writeUInt32BE(1000, 16);
        oversized.writeUInt32BE(3000, 20);
        writeFileSync(fx.target, oversized);
        expect(() => create(fx, [{
            scenarioId: "S1",
            runId: "oversized-target",
            revision: 1,
            sourcePath: fx.target,
            width: 1000,
            height: 3000,
        }])).toThrow(/2000|dimension|screenshot boundary/i);
    });

    test("the executable policy fails low scores and high-severity differences", () => {
        const fx = fixture();
        create(fx);
        const actual = screenshot(fx, "different.png", PNG_B);
        const low = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: actual,
            analysis: {matchScore: 69, differences: [], summary: "Visible drift"},
        });
        expect(low.status).toBe("FAIL");

        const high = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: actual,
            analysis: {
                matchScore: 95,
                differences: [{area: "header", description: "Primary navigation is missing", severity: "high"}],
                summary: "A blocking element is absent",
            },
        });
        expect(high.status).toBe("FAIL");
        expect(finalizeVisualComparisonArtifact(fx.runDir).overall).toBe("FAIL");
    });

    test("records comparator outages and viewport mismatches as UNVERIFIED, never PASS", () => {
        const fx = fixture();
        create(fx);
        const unavailable = recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: screenshot(fx, "different.png", PNG_B),
            unverifiedReason: "comparator_unavailable",
        });
        expect(unavailable).toMatchObject({status: "UNVERIFIED", matchScore: null});
        expect(finalizeVisualComparisonArtifact(fx.runDir).overall).toBe("UNVERIFIED");
    });

    test("cannot finalize incomplete evidence or change a finalized artifact", () => {
        const fx = fixture();
        create(fx);
        expect(() => finalizeVisualComparisonArtifact(fx.runDir)).toThrow(/missing|comparison|S1/i);
        recordVisualComparison(fx.runDir, {
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: screenshot(fx, "actual.png", PNG_A),
        });
        finalizeVisualComparisonArtifact(fx.runDir);
        const different = screenshot(fx,"different-after-finalize.png",PNG_B);
        expect(() => recordVisualComparison(fx.runDir,{
            scenarioId: "S1",
            runId: "approved-dashboard",
            screenshotPath: different,
            analysis: {matchScore: 90,differences: [],summary: "Different bytes"},
        })).toThrow(/finalized/i);
    });

    test("rejects target tampering instead of reading stale PASS evidence", () => {
        const fx = fixture();
        create(fx);
        const artifact = readVisualComparisonArtifact(fx.runDir);
        writeFileSync(artifact.requirements[0]!.targetPath, PNG_B);
        expect(() => readVisualComparisonArtifact(fx.runDir)).toThrow(/target|hash|identity|evidence/i);
    });
});
