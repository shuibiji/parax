/**
 * @fileoverview 验证最终设计产物的写入、读取、解析和计划绑定
 */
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
        writeFileSync(staged, "<!doctype html><title>Dashboard</title><main>Approved prototype</main>\n");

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
            outputSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
            outputBytes: Buffer.byteLength(
                "<!doctype html><title>Dashboard</title><main>Approved prototype</main>\n",
            ),
            pretextVersion: "0.0.8",
            createdAt: "2026-08-24T10:05:00.000Z",
        });
        expect(readFinalizedDesign(created.runDir)).toEqual(written);
        const outputContent = readFileSync(written.outputPath, "utf8");
        expect(outputContent).toContain("Approved prototype");
        expect(outputContent).toEndWith("\n");
        expect(outputContent).not.toEndWith("\n\n");
        expect(outputContent).not.toContain("\r");
        const metadataContent = readFileSync(join(created.runDir, "finalized.json"), "utf8");
        expect(metadataContent).toBe(`${JSON.stringify(written, null, 2)}\n`);
        expect(metadataContent).not.toContain(fx.root + "/prototype.html");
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

        writeFileSync(staged, "<!doctype html><title>Changed</title>\n");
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
        writeFileSync(staged, "<!doctype html><title>Settings</title>\n");
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: {type: "approved-run", value: "wrong-source"},
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/source/i);
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: {...created.session.input, unexpected: true} as never,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/source/i);
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
            now: new Date("2026-08-24T09:59:59.000Z"),
        })).toThrow(/predate|design run/i);
        const empty = join(fx.root, "empty.html");
        writeFileSync(empty, "");
        expect(() => writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: empty,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/size/i);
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
        writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/run|output/i);
        const extraMetadata = JSON.parse(originalMetadata) as Record<string, unknown>;
        extraMetadata.unexpected = true;
        writeFileSync(metadataPath, `${JSON.stringify(extraMetadata, null, 2)}\n`);
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/metadata|finalized/i);

        const openSource = JSON.parse(originalMetadata) as Record<string, unknown>;
        (openSource.source as Record<string, unknown>).unexpected = true;
        writeFileSync(metadataPath, `${JSON.stringify(openSource, null, 2)}\n`);
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/metadata|finalized/i);

        writeFileSync(metadataPath, originalMetadata);
        writeFileSync(valid.outputPath, "<!doctype html><title>Tampered</title>\n");
        expect(() => readFinalizedDesign(created.runDir)).toThrow(/digest|hash|bytes|output/i);
        expect(valid.outputPath).toBe(join(created.runDir, "finalized.html"));
    });

    test("requires canonical output and metadata bytes and fails family reads closed", () => {
        const stagedMutations = [
            {id: "missing-newline", content: "<!doctype html><title>Missing newline</title>"},
            {id: "extra-newline", content: "<!doctype html><title>Extra newline</title>\n\n"},
            {id: "crlf", content: "<!doctype html>\r\n<title>CRLF</title>\r\n"},
            {id: "nul", content: "<!doctype html><title>NUL\0</title>\n"},
        ];
        for (const mutation of stagedMutations) {
            const fx = fixture();
            const created = run(fx, {
                id: `canonical-${mutation.id}`,
                createdAt: "2026-08-24T10:00:00.000Z",
            });
            const staged = join(fx.root, `${mutation.id}.html`);
            writeFileSync(staged, mutation.content);
            expect(() => writeFinalizedDesign({
                runDir: created.runDir,
                source: created.session.input,
                stagedPath: staged,
                outputType: "html",
                pretextVersion: "0.0.8",
            })).toThrow(/canonical|newline|LF|NUL/i);
            expect(existsSync(join(created.runDir, "finalized.html"))).toBe(false);
            expect(existsSync(join(created.runDir, "finalized.json"))).toBe(false);
        }

        const fx = fixture();
        const created = run(fx, {
            id: "canonical-metadata",
            createdAt: "2026-08-24T10:00:00.000Z",
        });
        const staged = join(fx.root, "canonical.html");
        writeFileSync(staged, "<!doctype html><title>Canonical</title>\n");
        writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        });
        const metadataPath = join(created.runDir, "finalized.json");
        const original = readFileSync(metadataPath, "utf8");
        const reorderedTopLevel = Object.fromEntries(
            Object.entries(JSON.parse(original) as Record<string, unknown>).reverse(),
        );
        const reorderedSource = JSON.parse(original) as Record<string, unknown>;
        reorderedSource.source = Object.fromEntries(
            Object.entries(reorderedSource.source as Record<string, unknown>).reverse(),
        );
        const mutations = [
            {label: "missing-final-newline", value: original.slice(0, -1)},
            {label: "extra-final-newline", value: `${original}\n`},
            {label: "crlf", value: original.replaceAll("\n", "\r\n")},
            {label: "top-level-order", value: `${JSON.stringify(reorderedTopLevel, null, 2)}\n`},
            {label: "source-order", value: `${JSON.stringify(reorderedSource, null, 2)}\n`},
        ];
        for (const mutation of mutations) {
            expect(mutation.value, mutation.label).not.toBe(original);
            writeFileSync(metadataPath, mutation.value);
            expect(
                () => readFinalizedDesign(created.runDir),
                mutation.label,
            ).toThrow(/canonical|finalized/i);
            expect(
                () => listFinalizedDesigns(fx.stateRoot, "owner-repo"),
                mutation.label,
            ).toThrow(/canonical|finalized/i);
        }
    });

    test("recovers matching interrupted files and rejects cross-type collisions", () => {
        const fx = fixture();
        const created = run(fx, {
            id: "interrupted-finalized",
            createdAt: "2026-08-24T10:00:00.000Z",
        });
        const staged = join(fx.root, "interrupted.html");
        const content = "<!doctype html><title>Interrupted</title>\n";
        writeFileSync(staged, content);
        writeFileSync(join(created.runDir, "finalized.html"), content);
        const temp = join(
            created.runDir,
            "finalized.json.123.00000000-0000-4000-8000-000000000000.tmp",
        );
        writeFileSync(temp, "partial");

        const recovered = writeFinalizedDesign({
            runDir: created.runDir,
            source: created.session.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        });
        expect(recovered.outputPath).toBe(join(created.runDir, "finalized.html"));
        expect(readFileSync(recovered.outputPath, "utf8")).toBe(content);
        expect(existsSync(temp)).toBe(false);
        expect(readFinalizedDesign(created.runDir)).toEqual(recovered);

        const collision = run(fx, {
            id: "cross-type-finalized",
            createdAt: "2026-08-24T11:00:00.000Z",
        });
        const collisionStaged = join(fx.root, "collision.html");
        writeFileSync(collisionStaged, "<!doctype html><title>Collision</title>\n");
        writeFileSync(join(collision.runDir, "finalized.tsx"), "export default null;\n");
        expect(() => writeFinalizedDesign({
            runDir: collision.runDir,
            source: collision.session.input,
            stagedPath: collisionStaged,
            outputType: "html",
            pretextVersion: "0.0.8",
        })).toThrow(/conflict|unexpected/i);
        expect(existsSync(join(collision.runDir, "finalized.json"))).toBe(false);
        expect(() => listFinalizedDesigns(fx.stateRoot, "owner-repo"))
            .toThrow(/incomplete finalized design/i);
    });

    test("lists candidates by recorded identity and resolves only an exact run", () => {
        const fx = fixture();
        const earlier = run(fx, {id: "earlier-html", createdAt: "2026-08-24T09:00:00.000Z"});
        const later = run(fx, {id: "later-html", createdAt: "2026-08-24T12:00:00.000Z"});
        for (const created of [earlier, later]) {
            const staged = join(fx.root, `${created.session.runId}.html`);
            writeFileSync(staged, `<!doctype html><title>${created.session.runId}</title>\n`);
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
        const selected = run(fx, {
            id: "selected-html",
            plan: "tester-main-plan-20260824-090000.md",
            createdAt: "2026-08-24T09:00:00.000Z",
        });
        const other = run(fx, {
            id: "other-html",
            plan: "tester-other-plan-20260824-100000.md",
            createdAt: "2026-08-24T10:00:00.000Z",
        });
        for (const created of [selected, other]) {
            const staged = join(fx.root, `${created.session.runId}.html`);
            writeFileSync(staged, `<!doctype html><title>${created.session.runId}</title>\n`);
            writeFinalizedDesign({
                runDir: created.runDir,
                source: created.session.input,
                stagedPath: staged,
                outputType: "html",
                pretextVersion: "0.0.8",
            });
        }
        expect(listFinalizedForPlan(
            fx.stateRoot,
            "owner-repo",
            "tester-main-plan-20260824-090000.md",
        ).map((item) => item.metadata.runId)).toEqual(["selected-html"]);
    });
});
