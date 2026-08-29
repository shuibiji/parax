/**
 * @fileoverview 验证最终设计产物的依赖清单和失效保护
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {createDesignRun} from "../lib/design-artifact.ts";
import {
    readFinalizedDependencies,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design-finalized.ts";

const roots: string[] = [];

/**
 * 创建最终设计产物夹具
 * @param runId 设计运行标识
 * @returns 夹具根目录、运行目录和输入
 */
function fixture(runId: string) {
    const root = mkdtempSync(join(tmpdir(), "parax-finalized-deps-"));
    roots.push(root);
    const input = {type: "description" as const, value: `Prototype ${runId}`};
    const created = createDesignRun({
        stateRoot: join(root, "state"),
        slug: "owner-repo",
        screen: "Prototype",
        branch: "main",
        kind: "html",
        input,
        runId,
        now: new Date("2026-08-24T10:00:00.000Z"),
    });
    return {root, runDir: created.runDir, input};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("finalized design dependencies", () => {
    test("writes an exact Pretext dependency manifest for framework outputs", () => {
        for (const type of ["tsx", "svelte", "vue"] as const) {
            const fx = fixture(`framework-${type}`);
            const staged = join(fx.root, `prototype.${type}`);
            writeFileSync(staged, `export default ${JSON.stringify(type)};\n`);
            writeFinalizedDesign({
                runDir: fx.runDir,
                source: fx.input,
                stagedPath: staged,
                outputType: type,
                pretextVersion: "0.0.8",
                now: new Date("2026-08-24T12:00:00.000Z"),
            });
            expect(readFinalizedDependencies(fx.runDir)).toEqual({"@chenglou/pretext": "0.0.8"});
            const expectedManifest = {
                version: 1,
                runId: `framework-${type}`,
                dependencies: {"@chenglou/pretext": "0.0.8"},
            };
            const manifest = readFileSync(join(fx.runDir, "dependencies.json"), "utf8");
            expect(JSON.parse(manifest)).toEqual(expectedManifest);
            expect(manifest).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`);
        }
    });

    test("keeps standalone HTML self-contained without a package dependency", () => {
        const fx = fixture("standalone-html");
        const staged = join(fx.root, "prototype.html");
        writeFileSync(staged, "<!doctype html><p>Standalone</p>\n");
        writeFinalizedDesign({
            runDir: fx.runDir,
            source: fx.input,
            stagedPath: staged,
            outputType: "html",
            pretextVersion: "0.0.8",
        });
        expect(readFinalizedDependencies(fx.runDir)).toEqual({});
        const manifest = join(fx.runDir, "dependencies.json");
        expect(existsSync(manifest)).toBe(false);
        writeFileSync(manifest, `${JSON.stringify({
            version: 1,
            runId: "standalone-html",
            dependencies: {"@chenglou/pretext": "0.0.8"},
        })}\n`);
        expect(() => readFinalizedDesign(fx.runDir)).toThrow(/dependencies|output/i);
    });

    test("fails closed when a framework manifest is missing or changed", () => {
        const fx = fixture("guarded-framework");
        const staged = join(fx.root, "prototype.tsx");
        writeFileSync(staged, "export default function Prototype() { return null; }\n");
        writeFinalizedDesign({
            runDir: fx.runDir,
            source: fx.input,
            stagedPath: staged,
            outputType: "tsx",
            pretextVersion: "0.0.8",
        });
        const manifest = join(fx.runDir, "dependencies.json");
        const valid = readFileSync(manifest, "utf8");
        unlinkSync(manifest);
        expect(() => readFinalizedDesign(fx.runDir)).toThrow(/dependencies/i);
        writeFileSync(manifest, valid.replace('"0.0.8"', '"0.0.7"'));
        expect(() => readFinalizedDesign(fx.runDir)).toThrow(/dependencies/i);

        const reorderedTopLevel = Object.fromEntries(
            Object.entries(JSON.parse(valid) as Record<string, unknown>).reverse(),
        );
        const mutations = [
            {label: "missing-final-newline", value: valid.slice(0, -1)},
            {label: "extra-final-newline", value: `${valid}\n`},
            {label: "crlf", value: valid.replaceAll("\n", "\r\n")},
            {label: "top-level-order", value: `${JSON.stringify(reorderedTopLevel, null, 2)}\n`},
        ];
        for (const mutation of mutations) {
            writeFileSync(manifest, mutation.value);
            expect(
                () => readFinalizedDesign(fx.runDir),
                mutation.label,
            ).toThrow(/canonical|dependencies/i);
        }
    });
});
