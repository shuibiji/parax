/**
 * @fileoverview 验证设计成品的十字段结构、源码回读和本轮迭代
 */
import {withProjectWrite} from "../lib/db";
import {projectRows, seedPlan} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, setSystemTime, spyOn, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";

import {
    listFinalizedDesigns,
    prepareFinalizedDesign,
    readFinalizedDesign,
    writeFinalizedDesign,
} from "../lib/design/design-finalized.ts";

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
    const stagedPath = join(root, "finalized.html");
    writeFileSync(stagedPath, "<!doctype html><main>Ready</main>\r\n");
    const input = {
        source_mockup: null, source_plan: null, mode: "freeform", pretext_tier: "Simple layout",
        framework: "vanilla", iterations: 0, screen,
    };
    return {root, stateRoot, designDir, stagedPath, input, branch: "main", project: join(stateRoot, "projects/owner-repo")};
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
        expect(Object.keys(result.metadata).sort()).toEqual([
            "branch", "date", "framework", "html_file", "iterations", "mode", "pretext_tier", "screen", "source_mockup", "source_plan",
        ]);
        expect(result.metadata).toMatchObject({...fx.input, branch: "main", html_file: join(fx.designDir, "finalized.html")});
        expect(result.metadata.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(result.content).toBe(readFileSync(fx.stagedPath, "utf8"));
        expect(readFinalizedDesign(fx.designDir)).toEqual(result);
        expect(readdirSync(fx.designDir)).toEqual(["finalized.html"]);
    });

    test("prepares the local calendar day across UTC midnight", () => {
        const tz = process.env.TZ;
        try {
            process.env.TZ = "America/Los_Angeles";
            setSystemTime(new Date("2026-01-01T01:00:00Z"));
            expect(basename(fixture().designDir)).toBe("dashboard-20251231");
        } finally {
            setSystemTime();
            if (tz === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = tz;
            }
        }
    });

    test("preserves source BOM bytes", () => {
        const fx = fixture();
        const bytes = Buffer.from("\uFEFF<main>Queue</main>\r\n");
        writeFileSync(fx.stagedPath, bytes);
        const saved = writeFinalizedDesign(fx);
        expect(readFileSync(saved.metadata.html_file)).toEqual(bytes);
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
        expect(refined.content).toBe("<main>User changed this with a wider button</main>");
        const evolved = writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve", iterations: 0}});
        expect(evolved.metadata).toMatchObject({mode: "evolve", iterations: 0, source_mockup: null, source_plan: null});
    });

    test.each([
        ["approved-mockup", true, false],
        ["approved-mockup", true, true],
        ["plan-driven", false, true],
        ["evolve", true, true],
    ] as const)("records %s sources with image=%s and Plan=%s", (mode, hasImage, hasPlan) => {
        const fx = fixture();
        const png = join(fx.root, "selected.png");
        writeFileSync(png, PNG);
        const key = "tester--main-plan-20260822-120000.md";
        const plan = seedPlan(fx.project, key, "# Plan: Actual task\n");
        const sources = {mode, source_mockup: hasImage ? png : null, source_plan: hasPlan ? plan : null};
        const result = writeFinalizedDesign({...fx, input: {...fx.input, ...sources}});
        expect(readFinalizedDesign(fx.designDir).metadata).toMatchObject(sources);
        expect(result.content).toBe(readFileSync(fx.stagedPath, "utf8"));
        expect(projectRows(fx.project, "SELECT p.plan_key FROM parax_designs d LEFT JOIN parax_plans p ON p.id = d.plan_id"))
            .toEqual([{plan_key: hasPlan ? key : null}]);
    });

    test("reads and evolves the saved source after its historical references are removed", () => {
        const fx = fixture();
        const png = join(fx.root, "reference.png");
        const project = join(fx.stateRoot, "projects", "owner-repo");
        const plan = seedPlan(project, "tester--main-plan-20260822-120000.md", "# Plan: Selected\n");
        writeFileSync(png, PNG);
        const initial = writeFinalizedDesign({...fx, input: {...fx.input, mode: "approved-mockup", source_mockup: png, source_plan: plan}});
        rmSync(png);
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run("DELETE FROM parax_plans WHERE project_id = ?", [id]);
        });
        writeFileSync(initial.metadata.html_file, "<main>User edit</main>");
        const prior = readFinalizedDesign(fx.designDir);
        expect(prior).toEqual({...initial, content: "<main>User edit</main>"});
        writeFileSync(fx.stagedPath, prior.content.replace("</main>", " with details</main>"));
        const evolved = writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve"}});
        expect(evolved.metadata).toMatchObject({mode: "evolve", source_mockup: null, source_plan: null});
        expect(evolved.content).toBe("<main>User edit with details</main>");
        expect(projectRows(project, "SELECT plan_id FROM parax_designs")).toEqual([{plan_id: null}]);
        expect(() => writeFinalizedDesign({...fx, input: {...fx.input, mode: "evolve", source_mockup: png}})).toThrow(/ENOENT/);
        expect(readFinalizedDesign(fx.designDir)).toEqual(evolved);
        expect(writeFinalizedDesign({...fx, input: {...fx.input, mode: "plan-driven", source_plan: plan}}).metadata.source_plan).toBe(plan);
        expect(projectRows(project, "SELECT plan_id FROM parax_designs")).toEqual([{plan_id: null}]);
    });

    test.each([
        ["vanilla", "html", "<main>Page</main>"],
        ["react", "tsx", "export default function Page(): JSX.Element { return <main>Page</main>; }"],
        ["react", "jsx", "export default function Page() { return <main>Page</main>; }"],
        ["svelte", "svelte", "<script lang=\"ts\">let count = 0;</script><button>{count}</button>"],
        ["vue", "vue", "<script setup>const count = 0;</script><template><button>{{count}}</button></template>"],
    ] as const)("preserves %s source in a .%s file", (framework, extension, content) => {
        const fx = fixture(`page-${extension}`);
        const stagedPath = join(fx.root, `source.${extension}`);
        writeFileSync(stagedPath, content);
        const result = writeFinalizedDesign({...fx, stagedPath, input: {...fx.input, framework}});
        expect(result.metadata.html_file).toBe(join(fx.designDir, `finalized.${extension}`));
        expect(readFinalizedDesign(fx.designDir).content).toBe(content);
    });

    test("rejects invalid fields, source modes and mismatched formats before writing", () => {
        const fx = fixture("dashboard-wide");
        expect(() => writeFinalizedDesign({...fx, input: {
            ...fx.input, mode: "plan-driven", source_plan: "parax-plan://owner-repo/tester-main-plan-20260825-100000.md",
        }})).toThrow("invalid finalized source_plan");
        const image = join(fx.root, "selected.png");
        writeFileSync(image, PNG);
        const sourceError = "finalized sources do not match the selected mode";
        const fieldError = "invalid finalized mode, framework, pretext_tier, screen, or iterations";
        const outputError = "finalized extension, screen, or branch does not match the output";
        for (const [patch, error] of [
            [{mode: "approved-mockup"}, sourceError], [{mode: "plan-driven"}, sourceError],
            [{mode: "freeform", source_mockup: image}, sourceError],
            [{mode: "approved-mockup", source_mockup: "relative.png"}, "invalid finalized source_mockup"],
            [{iterations: -1}, fieldError], [{iterations: 0.5}, fieldError], [{framework: "constructor"}, fieldError],
            [{framework: "react"}, outputError], [{screen: "dashboard"}, outputError],
            [{pretext_tier: ""}, fieldError], [{pretext_tier: "DOM-first"}, fieldError],
            [{unexpected: true}, "finalized design requires exactly: source_mockup, source_plan, mode, pretext_tier, framework, iterations, screen"],
        ] as const) {
            expect(() => writeFinalizedDesign({...fx, input: {...fx.input, ...patch}})).toThrow(error);
        }
        expect(readdirSync(fx.designDir)).toEqual([]);
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
    });

    test.each([
        "staged file outside the design directory", {screen: "dashboard"}, {date: "yesterday"}, {date: "2026-09-23"},
        {date: "2026-02-31T00:00:00.000Z"}, {branch: ""}, {unexpected: true},
    ])("rejects malformed selected metadata without hiding it in discovery: %j", (patch) => {
        const fx = fixture("dashboard-wide");
        const {metadata} = writeFinalizedDesign(fx);
        const invalid = typeof patch === "string" ? {html_file: fx.stagedPath} : patch;
        const error = "unexpected" in invalid
            ? "finalized design requires exactly: source_mockup, source_plan, mode, html_file, pretext_tier, framework, iterations, date, screen, branch"
            : "invalid finalized output path, date, screen, or branch";
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run("UPDATE parax_designs SET meta_json = ? WHERE project_id = ?", [JSON.stringify({...metadata, ...invalid}), id]);
        });
        expect(() => readFinalizedDesign(fx.designDir)).toThrow(error);
        expect(() => listFinalizedDesigns(fx.stateRoot, "owner-repo")).toThrow(error);
    });

    test("starts fresh over corrupt metadata and retires the previous format", () => {
        const fx = fixture();
        writeFinalizedDesign(fx);
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run("UPDATE parax_designs SET meta_json = '{' WHERE project_id = ?", [id]);
        });
        const stagedPath = join(fx.root, "page.vue");
        const content = "<template><main>Fresh</main></template>";
        writeFileSync(stagedPath, content);
        writeFinalizedDesign({...fx, stagedPath, input: {...fx.input, framework: "vue"}});
        expect(readFinalizedDesign(fx.designDir)).toMatchObject({content, metadata: {framework: "vue"}});
        expect(readdirSync(fx.designDir)).toEqual(["finalized.vue"]);
    });

    test.each([["vanilla", "html"], ["vue", "vue"]])("preserves the old page when the %s replacement fails at commit", (framework, extension) => {
        const fx = fixture();
        const saved = writeFinalizedDesign(fx);
        // 延迟外键检查，让成品替换在提交时失败
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run(`CREATE UNIQUE INDEX saved_meta ON parax_designs(meta_json);
                CREATE TABLE pending (meta TEXT REFERENCES parax_designs(meta_json) DEFERRABLE INITIALLY DEFERRED)`);
            db.run("INSERT INTO pending SELECT meta_json FROM parax_designs WHERE project_id = ?", [id]);
        });
        const stagedPath = join(fx.root, `page.${extension}`);
        writeFileSync(stagedPath, "<template>Replacement</template>");
        expect(() => writeFinalizedDesign({...fx, stagedPath, input: {...fx.input, framework, iterations: 1}}))
            .toThrow("FOREIGN KEY constraint failed");
        expect(readFinalizedDesign(fx.designDir)).toEqual(saved);
        expect(readdirSync(fx.designDir)).toEqual(["finalized.html"]);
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
            withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
                db.run("DELETE FROM parax_designs WHERE project_id = ? AND screen = 'alpha'", [id]);
            });
            writeFileSync(beta.metadata.html_file, "");
            expect(list).toThrow(beta.metadata.html_file);
            expect(warn.mock.calls.flat().join(" ")).toContain(beta.metadata.html_file);
        } finally {
            warn.mockRestore();
        }
        expect(() => readFinalizedDesign(betaDir)).toThrow(/empty/);
    });

    test("rebuilds finalized metadata when an output file survived alone", () => {
        const fx = fixture();
        const html = "<!doctype html><title>Dashboard</title>\n";
        writeFileSync(fx.stagedPath, html);
        const first = writeFinalizedDesign(fx);
        withProjectWrite(fx.stateRoot, "owner-repo", (db, project) => {
            db.run("DELETE FROM parax_designs WHERE project_id = ?", [project]);
        });
        expect(existsSync(first.metadata.html_file)).toBe(true);
        expect(() => readFinalizedDesign(fx.designDir)).toThrow("finalized design requires exactly");
        expect(listFinalizedDesigns(fx.stateRoot, "owner-repo")).toEqual([]);

        const recovered = writeFinalizedDesign(fx);
        expect(recovered.content).toBe(html);
        expect(readFinalizedDesign(fx.designDir)).toEqual(recovered);
        expect(listFinalizedDesigns(fx.stateRoot, "owner-repo")).toEqual([
            {designDir: fx.designDir, metadata: recovered.metadata, mtimeMs: statSync(recovered.metadata.html_file).mtimeMs},
        ]);
    });
});
