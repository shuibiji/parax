/**
 * @fileoverview 验证最终设计产物的依赖清单和失效保护
 *
 * Tier: gate. Cost: free. Method: real finalized artifacts and manifest corruption.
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
            expect(JSON.parse(readFileSync(join(fx.runDir, "dependencies.json"), "utf8"))).toEqual({
                version: 1,
                runId: `framework-${type}`,
                dependencies: {"@chenglou/pretext": "0.0.8"},
            });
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
        expect(existsSync(join(fx.runDir, "dependencies.json"))).toBe(false);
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
    });
});
