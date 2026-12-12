/**
 * @fileoverview 验证设计成品的十字段结构、源码回读和本轮迭代
 */
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, setSystemTime, spyOn, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync} from "node:fs";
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
    });

    test("prepares the local calendar day across UTC midnight", () => {
        const tz = process.env.TZ;
        try {
            process.env.TZ = "America/Los_Angeles";
            setSystemTime(new Date("2026-01-01T01:00:00Z"));
            expect(fixture().designDir).toEndWith("/dashboard-20251231");
        } finally {
            setSystemTime();
            if (tz === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = tz;
            }
        }
    });

    test("preserves source BOM bytes and accepts metadata with a BOM", () => {
        const fx = fixture();
        const bytes = Buffer.from("\uFEFF<main>Queue</main>\r\n");
        writeFileSync(fx.stagedPath, bytes);
        const saved = writeFinalizedDesign(fx);
        expect(readFileSync(saved.metadata.html_file)).toEqual(bytes);
        const path = join(fx.designDir, "finalized.json");
        writeFileSync(path, "\uFEFF" + readFileSync(path, "utf8"));
        expect(readFinalizedDesign(fx.designDir).content).toBe(bytes.toString());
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
        const plan = seedPlan(join(fx.stateRoot, "projects", "owner-repo"), "tester--main-plan-20260822-120000.md", "# Plan: Actual task\n");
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
        const project = join(fx.stateRoot, "projects", "owner-repo");
        const plan = seedPlan(project, "tester--main-plan-20260822-120000.md", "# Plan: Selected\n");
        writeFileSync(png, PNG);
        const initial = writeFinalizedDesign({...fx, input: {...fx.input, mode: "approved-mockup", source_mockup: png, source_plan: plan}});
        rmSync(png);
        projectRows(project, "UPDATE parax_plans SET deleted_at = updated_at");
        writeFileSync(initial.metadata.html_file, "<main>User edit</main>");
        const prior = readFinalizedDesign(fx.designDir);
        expect(prior).toEqual({...initial, content: "<main>User edit</main>"});
        writeFileSync(fx.stagedPath, prior.content.replace("</main>", " with details</main>"));
        const evolved = writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve"}});
        expect(evolved.metadata).toMatchObject({mode: "evolve", source_mockup: null, source_plan: null});
        expect(evolved.content).toBe("<main>User edit with details</main>");
        expect(() => writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve", source_mockup: png}})).toThrow(/ENOENT/);
        expect(readFinalizedDesign(fx.designDir)).toEqual(evolved);
        expect(writeFinalizedDesign({...fx, input: {...fx.input, mode: "plan-driven", source_plan: plan}}).metadata.source_plan).toBe(plan);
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
        expect(() => writeFinalizedDesign({...fx, input: {
            ...fx.input, mode: "plan-driven", source_plan: "parax-plan://owner-repo/tester-main-plan-20260825-100000.md",
        }})).toThrow("invalid finalized source_plan");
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
    });

    test("starts fresh over corrupt metadata and retires the previous format", () => {
        const fx = fixture();
        writeFinalizedDesign(fx);
        writeFileSync(join(fx.designDir, "finalized.json"), "{");
        const stagedPath = join(fx.root, "page.vue");
        const content = "<template><main>Fresh</main></template>";
        writeFileSync(stagedPath, content);
        writeFinalizedDesign({...fx, stagedPath, input: {...fx.input, framework: "vue"}});
        expect(readFinalizedDesign(fx.designDir)).toMatchObject({content, metadata: {framework: "vue"}});
        expect(readdirSync(fx.designDir).sort()).toEqual(["finalized.json", "finalized.vue"]);
    });

    test("reports a cleanup error and delivers the newly saved page", () => {
        const fx = fixture();
        const stale = join(fx.designDir, "finalized.vue");
        mkdirSync(stale);
        const warning = spyOn(console, "warn").mockImplementation(() => {});
        try {
            const saved = writeFinalizedDesign(fx);
            expect(warning.mock.calls.flat().join(" ")).toContain(stale);
            expect(readFinalizedDesign(fx.designDir)).toEqual(saved);
        } finally {
            warning.mockRestore();
        }
    });

    test("sorts metadata by page mtime and path while skipping a damaged sibling", () => {
        const fx = fixture("alpha");
        expect(listFinalizedDesigns(fx.stateRoot, "owner-repo")).toEqual([]);
        const alpha = writeFinalizedDesign(fx);
        const betaDir = prepareFinalizedDesign(fx.stateRoot, "owner-repo", "beta");
        writeFileSync(fx.stagedPath, "<main>Beta page</main>");
        const beta = writeFinalizedDesign({...fx, designDir: betaDir, input: {...fx.input, screen: "beta"}});
        const list = () => listFinalizedDesigns(fx.stateRoot, "owner-repo");
        utimesSync(alpha.metadata.html_file, 200, 200);
        utimesSync(beta.metadata.html_file, 100, 100);
        expect(list()).toEqual([{designDir: fx.designDir, metadata: alpha.metadata, mtimeMs: 200_000},
            {designDir: betaDir, metadata: beta.metadata, mtimeMs: 100_000}]);
        utimesSync(beta.metadata.html_file, 200, 200);
        expect(list().map((row) => row.designDir)).toEqual([betaDir, fx.designDir]);
        rmSync(alpha.metadata.html_file);
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        try {
            expect(list()).toEqual([{designDir: betaDir, metadata: beta.metadata, mtimeMs: 200_000}]);
            expect(warn.mock.calls.flat().join(" ")).toContain(alpha.metadata.html_file);
            rmSync(join(fx.designDir, "finalized.json"));
            writeFileSync(beta.metadata.html_file, "");
            expect(list).toThrow(beta.metadata.html_file);
            expect(warn.mock.calls.flat().join(" ")).toContain(beta.metadata.html_file);
        } finally {
            warn.mockRestore();
        }
        expect(() => readFinalizedDesign(betaDir)).toThrow(/empty/);
    });
});
