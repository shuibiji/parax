/**
 * @fileoverview 验证设计成品的十字段结构、源码回读和本轮迭代
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    listFinalizedDesigns,
    prepareFinalizedDesign,
    readFinalizedDesign,
    writeFinalizedDesign,
    type FinalizedDesignInput,
} from "../lib/design-finalized.ts";

// 作为页面来源的一像素图片
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6hUAAAAASUVORK5CYII=", "base64");
const roots: string[] = [];

/**
 * 创建独立的页面目录和语义输入
 * @param screen 页面名称
 */
function fixture(screen = "dashboard") {
    const root = mkdtempSync(join(tmpdir(), "parax-finalized-"));
    roots.push(root);
    const stateRoot = join(root, "state");
    const designDir = prepareFinalizedDesign(stateRoot, "owner-repo", screen);
    const stagedPath = join(root, "prototype.html");
    writeFileSync(stagedPath, "<!doctype html><main>Ready</main>\r\n");
    const input: FinalizedDesignInput = {
        source_mockup: null, source_plan: null, mode: "freeform", pretext_tier: "Simple layout",
        framework: "vanilla", iterations: 0, screen,
    };
    return {root, stateRoot, designDir, stagedPath, input, branch: "main"};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("finalized design", () => {
    test("writes exactly ten fields and returns actual source without normalizing it", () => {
        const fx = fixture();
        const result = writeFinalizedDesign(fx);
        expect(Object.keys(result.metadata)).toEqual([
            "source_mockup", "source_plan", "mode", "html_file", "pretext_tier", "framework",
            "iterations", "date", "screen", "branch",
        ]);
        expect(result.metadata).toMatchObject({...fx.input, branch: "main", html_file: join(fx.designDir, "finalized.html")});
        expect(result.metadata.date).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
        expect(result.content).toBe(readFileSync(fx.stagedPath, "utf8"));
        expect(readFinalizedDesign(fx.designDir)).toEqual(result);
        expect(readdirSync(fx.designDir).sort()).toEqual(["finalized.html", "finalized.json"]);
        expect(fx.designDir).toEndWith(`/dashboard-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`);
    });

    test("reads user edits and saves same-invocation refinement before a later evolve", () => {
        const fx = fixture();
        const initial = writeFinalizedDesign(fx);
        writeFileSync(initial.metadata.html_file, "<main>User changed this</main>");
        expect(readFinalizedDesign(fx.designDir).content).toBe("<main>User changed this</main>");
        writeFileSync(fx.stagedPath, "<main>User changed this with a wider button</main>");
        const refined = writeFinalizedDesign({...fx, input: {...fx.input, iterations: 1}});
        expect(refined.metadata).toMatchObject({mode: "freeform", iterations: 1});
        expect(refined.content).toContain("wider button");
        const evolved = writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve", iterations: 0}});
        expect(evolved.metadata).toMatchObject({mode: "evolve", iterations: 0, source_mockup: null, source_plan: null});
    });

    test("records actual image and Plan inputs for each source mode", () => {
        const fx = fixture();
        const png = join(fx.root, "selected.png");
        writeFileSync(png, PNG);
        const plan = join(fx.root, "selected-plan.md");
        writeFileSync(plan, "# Selected Plan\n\nActual task\n");
        for (const sources of [
            {mode: "approved-mockup", source_mockup: png, source_plan: null},
            {mode: "approved-mockup", source_mockup: png, source_plan: plan},
            {mode: "plan-driven", source_mockup: null, source_plan: plan},
            {mode: "evolve", source_mockup: png, source_plan: plan},
        ] as const) {
            const result = writeFinalizedDesign({...fx, input: {...fx.input, ...sources}});
            expect(readFinalizedDesign(fx.designDir).metadata).toMatchObject(sources);
            expect(result.content).toBe(readFileSync(fx.stagedPath, "utf8"));
        }
    });

    test("reads and evolves the saved source after its historical references are removed", () => {
        const fx = fixture();
        const png = join(fx.root, "reference.png");
        const plan = join(fx.root, "plan.md");
        writeFileSync(png, PNG);
        writeFileSync(plan, "# Selected Plan\n");
        const initial = writeFinalizedDesign({...fx, input: {...fx.input, mode: "approved-mockup", source_mockup: png, source_plan: plan}});
        rmSync(png);
        rmSync(plan);
        writeFileSync(initial.metadata.html_file, "<main>User edit</main>");
        const prior = readFinalizedDesign(fx.designDir);
        expect(prior).toEqual({...initial, content: "<main>User edit</main>"});
        writeFileSync(fx.stagedPath, prior.content.replace("</main>", " with details</main>"));
        const evolved = writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve"}});
        expect(evolved.metadata).toMatchObject({mode: "evolve", source_mockup: null, source_plan: null});
        expect(evolved.content).toBe("<main>User edit with details</main>");
        for (const source of [{source_mockup: png}, {source_plan: plan}]) {
            expect(() => writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve", ...source}})).toThrow(/ENOENT/);
        }
        expect(readFinalizedDesign(fx.designDir)).toEqual(evolved);
    });

    test("preserves each framework format including JavaScript React", () => {
        for (const [framework, extension, content] of [
            ["vanilla", "html", "<main>Page</main>"],
            ["react", "tsx", "export default function Page(): JSX.Element { return <main>Page</main>; }"],
            ["react", "jsx", "export default function Page() { return <main>Page</main>; }"],
            ["svelte", "svelte", "<script lang=\"ts\">let count = 0;</script><button>{count}</button>"],
            ["vue", "vue", "<script setup>const count = 0;</script><template><button>{{count}}</button></template>"],
        ] as const) {
            const fx = fixture(`page-${extension}`);
            const stagedPath = join(fx.root, `source.${extension}`);
            writeFileSync(stagedPath, content);
            const result = writeFinalizedDesign({...fx, stagedPath, input: {...fx.input, framework}});
            expect(result.metadata.html_file).toBe(join(fx.designDir, `finalized.${extension}`));
            expect(readFinalizedDesign(fx.designDir).content).toBe(content);
        }
    });

    test("rejects invalid fields, source modes and mismatched formats before writing", () => {
        const fx = fixture("dashboard-wide");
        for (const patch of [
            {mode: "approved-mockup"}, {mode: "plan-driven"}, {iterations: -1}, {iterations: 0.5},
            {framework: "constructor"}, {framework: "react"}, {screen: "dashboard"},
            {pretext_tier: ""}, {pretext_tier: "DOM-first"}, {source_mockup: "relative.png"}, {unexpected: true},
        ]) {
            expect(() => writeFinalizedDesign({...fx, input: {...fx.input, ...patch}})).toThrow();
        }
        expect(readdirSync(fx.designDir)).toEqual([]);
    });

    test("rejects malformed selected metadata without hiding it in discovery", () => {
        const fx = fixture("dashboard-wide");
        const {metadata} = writeFinalizedDesign(fx);
        const path = join(fx.designDir, "finalized.json");
        for (const patch of [
            {html_file: fx.stagedPath}, {screen: "dashboard"}, {date: "yesterday"}, {date: "2026-09-23"},
            {branch: ""}, {unexpected: true},
        ]) {
            writeFileSync(path, JSON.stringify({...metadata, ...patch}));
            expect(() => readFinalizedDesign(fx.designDir)).toThrow();
            expect(() => listFinalizedDesigns(fx.stateRoot, "owner-repo")).toThrow();
        }
        writeFileSync(path, "{");
        expect(() => writeFinalizedDesign(fx)).toThrow();
    });

    test("lists all candidates and returns complete content from each exact directory", () => {
        const fx = fixture("alpha");
        expect(listFinalizedDesigns(fx.stateRoot, "owner-repo")).toEqual([]);
        const alpha = writeFinalizedDesign(fx);
        const betaDir = prepareFinalizedDesign(fx.stateRoot, "owner-repo", "beta");
        writeFileSync(fx.stagedPath, "<main>Beta page</main>");
        const beta = writeFinalizedDesign({...fx, designDir: betaDir, input: {...fx.input, screen: "beta"}});
        expect(listFinalizedDesigns(fx.stateRoot, "owner-repo")).toEqual([alpha, beta]);
        expect(readFinalizedDesign(betaDir).content).toBe("<main>Beta page</main>");
    });
});
