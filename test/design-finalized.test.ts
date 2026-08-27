/**
 * @fileoverview 验证最终设计产物的写入、读取、解析和计划绑定
 */
// Tier: gate · Cost: free · Method: exact staged prototype import and metadata consumer round trips.
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {createDesignRun} from "../lib/design-artifact.ts";
import {
    listFinalizedDesigns,
    listFinalizedForPlan,
    readFinalizedDesign,
    resolveFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design-finalized.ts";

const roots: string[] = [];
/**
 * 创建隔离的最终设计夹具
 * @returns 夹具根与状态根
 */
function fixture(): {root: string; stateRoot: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-finalized-"));
    roots.push(root);
    return {root, stateRoot: join(root, "state")};
}
afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 创建指定身份的设计运行
 * @param fx 最终设计夹具
 * @param options 运行身份
 * @returns 设计运行
 */
function run(fx: ReturnType<typeof fixture>, options: {id: string; plan?: string; createdAt: string}) {
    return createDesignRun({
        stateRoot: fx.stateRoot,
        slug: "owner-repo",
        screen: options.id,
        branch: "main",
        plan: options.plan,
        kind: "html",
        input: {type: "approved-run", value: `source-${options.id}`},
        runId: options.id,
        now: new Date(options.createdAt),
    });
}

describe("finalized design artifact", () => {
    test("imports one exact staged prototype and reads the same identity", () => {
        const fx = fixture();
        const created = run(fx, {id: "dashboard-html", createdAt: "2026-08-24T10:00:00.000Z"});
        const staged = join(fx.root, "prototype.html");
        writeFileSync(staged, "<!doctype html><title>Dashboard</title><main>Approved prototype</main>");

        const written = writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
            now: new Date("2026-08-24T10:05:00.000Z"),
        });
        expect(written).toEqual({
            version: 1,
            runId: "dashboard-html",
            source: {type: "approved-run", value: "source-dashboard-html"},
            outputPath: join(created.runDir, "finalized.html"),
            outputType: "html",
            pretextVersion: "0.0.8",
            createdAt: "2026-08-24T10:05:00.000Z",
        });
        expect(readFinalizedDesign(created.runDir)).toEqual(written);
        expect(readFileSync(written.outputPath, "utf8")).toContain("Approved prototype");
        expect(readFileSync(join(created.runDir, "finalized.json"), "utf8")).not.toContain(fx.root + "/prototype.html");
        expect(readdirSync(created.runDir).sort()).toEqual([
            "finalized.html",
            "finalized.json",
            "session.json",
        ]);

        const outputBefore = readFileSync(written.outputPath);
        const metadataBefore = readFileSync(join(created.runDir, "finalized.json"));
        expect(writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
            now: new Date("2026-08-24T11:05:00.000Z"),
        })).toEqual(written);
        expect(readFileSync(written.outputPath)).toEqual(outputBefore);
        expect(readFileSync(join(created.runDir, "finalized.json"))).toEqual(metadataBefore);

        writeFileSync(staged, "<!doctype html><title>Changed</title>");
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/conflict/i);
    });

    test("rejects source, extension, and tampered output mismatches", () => {
        const fx = fixture();
        const created = run(fx, {id: "settings-html", createdAt: "2026-08-24T10:00:00.000Z"});
        const staged = join(fx.root, "prototype.html");
        writeFileSync(staged, "<!doctype html><title>Settings</title>");
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: {type: "approved-run", value: "wrong-source"},
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/source/i);
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "tsx",
            pretextVersion: "0.0.8",
        })).toThrow(/extension|type/i);
        expect(existsSync(join(created.runDir, "finalized.html"))).toBe(false);
        expect(existsSync(join(created.runDir, "finalized.json"))).toBe(false);

        const valid = writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        });
        const metadataPath = join(created.runDir, "finalized.json");
        const originalMetadata = readFileSync(metadataPath, "utf8");
        const metadata = JSON.parse(originalMetadata) as Record<string, unknown>;
        metadata.outputPath = join(fx.root, "outside.html");
        writeFileSync(metadataPath, JSON.stringify(metadata));
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/run|output/i);
        const extraMetadata = JSON.parse(originalMetadata) as Record<string, unknown>;
        extraMetadata.unexpected = true;
        writeFileSync(metadataPath, JSON.stringify(extraMetadata));
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/metadata|finalized/i);
        expect(valid.outputPath).toBe(join(created.runDir, "finalized.html"));
    });

    test("lists candidates by recorded identity and resolves only an exact run", () => {
        const fx = fixture();
        const earlier = run(fx, {id: "earlier-html", createdAt: "2026-08-24T09:00:00.000Z"});
        const later = run(fx, {id: "later-html", createdAt: "2026-08-24T12:00:00.000Z"});
        for (const created of [earlier, later]) {
            const staged = join(fx.root, `${created.session.runId}.html`);
            writeFileSync(staged, `<!doctype html><title>${created.session.runId}</title>`);
            writeFinalizedDesign({
                runDir: created.runDir,
                source: created.session.input,
                stagedPath: staged,
                outputType: "html",
                pretextVersion: "0.0.8",
                now: new Date(created.session.createdAt),
            });
        }
        utimesSync(earlier.runDir, new Date("2026-08-25T00:00:00.000Z"), new Date("2026-08-25T00:00:00.000Z"));
        const listed = listFinalizedDesigns(fx.stateRoot, "owner-repo");
        expect(listed.map((item) => item.metadata.runId)).toEqual(["earlier-html", "later-html"]);
        const earlierOutput = readFileSync(listed[0]!.metadata.outputPath, "utf8");
        const laterOutput = readFileSync(listed[1]!.metadata.outputPath, "utf8");
        expect(earlierOutput).toContain("earlier-html");
        expect(earlierOutput).not.toContain("later-html");
        expect(laterOutput).toContain("later-html");
        expect(laterOutput).not.toContain("earlier-html");
        expect(resolveFinalizedDesign(fx.stateRoot, "owner-repo", "earlier-html")?.metadata.runId)
            .toBe("earlier-html");
        expect(resolveFinalizedDesign(fx.stateRoot, "owner-repo", "missing")).toBeNull();
    });

    test("plan-bound consumers receive only the exact selected Plan", () => {
        const fx = fixture();
        const selected = run(fx, {id: "selected-html", plan: "tester-main-plan.md", createdAt: "2026-08-24T09:00:00.000Z"});
        const other = run(fx, {id: "other-html", plan: "tester-other-plan.md", createdAt: "2026-08-24T10:00:00.000Z"});
        for (const created of [selected, other]) {
            const staged = join(fx.root, `${created.session.runId}.html`);
            writeFileSync(staged, `<!doctype html><title>${created.session.runId}</title>`);
            writeFinalizedDesign({
                runDir: created.runDir,
                source: created.session.input,
                stagedPath: staged,
                outputType: "html",
                pretextVersion: "0.0.8",
            });
        }
        expect(listFinalizedForPlan(fx.stateRoot, "owner-repo", "tester-main-plan.md")
            .map((item) => item.metadata.runId)).toEqual(["selected-html"]);
    });
});
