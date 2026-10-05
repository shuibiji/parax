/**
 * @fileoverview 验证模型补充规则的读取和服从说明
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {join} from "node:path";

import {genModelOverlay} from "../scripts/resolvers/preamble/gen-model-overlay.ts";

const ROOT = join(import.meta.dir, "..");

describe("genModelOverlay", () => {
    test("returns nothing without a model", () => {
        expect(genModelOverlay()).toBe("");
    });

    test("wraps the claude rules with the subordination note", () => {
        const output = genModelOverlay("claude");
        expect(output.startsWith("## Model-Specific Behavioral Patch (claude)")).toBe(true);
        expect(output).toContain("**subordinate** to skill workflow, STOP points, AskUserQuestion gates, plan-mode\nsafety, and review gates.");
        expect(output).toContain("the skill wins. Treat these as preferences, not rules.");
        expect(output).toContain(readFileSync(join(ROOT, "model-overlays", "claude.md"), "utf8").trim());
    });

    test("returns nothing for a family without a rules file", () => {
        expect(existsSync(join(ROOT, "model-overlays", "gpt.md"))).toBe(false);
        expect(genModelOverlay("gpt")).toBe("");
    });
});


describe("isolated model overlay inputs", () => {
    test.each([
        {name: "inheritance", files: {"base": "Base policy", "child": "{{INHERIT:base}}\nChild policy"}, model: "child", expected: "Base policy\n\nChild policy"},
        {name: "missing parent", files: {"child": "{{INHERIT:missing}}\nChild policy"}, model: "child", expected: "Child policy"},
        {name: "cycle", files: {"alpha": "{{INHERIT:beta}}\nAlpha policy", "beta": "{{INHERIT:alpha}}\nBeta policy"}, model: "alpha", expected: "Beta policy\n\nAlpha policy"},
        {name: "empty file", files: {"empty": "  \n"}, model: "empty", expected: ""},
    ])("handles $name without writing installed overlays", async ({files, model, expected}) => {
        const root = mkdtempSync(join(tmpdir(), "parax-overlay-"));
        try {
            const moduleDir = join(root, "scripts", "resolvers", "preamble");
            const overlays = join(root, "model-overlays");
            mkdirSync(moduleDir, {recursive: true});
            mkdirSync(overlays);
            const modulePath = join(moduleDir, "gen-model-overlay.ts");
            copyFileSync(join(ROOT, "scripts/resolvers/preamble/gen-model-overlay.ts"), modulePath);
            for (const [name, body] of Object.entries(files)) {
                writeFileSync(join(overlays, `${name}.md`), body);
            }
            const isolated = await import(pathToFileURL(modulePath).href) as typeof import("../scripts/resolvers/preamble/gen-model-overlay.ts");
            const output = isolated.genModelOverlay(model);
            if (expected === "") {
                expect(output).toBe("");
            } else {
                expect(output.endsWith(expected)).toBe(true);
                expect(output).not.toContain("{{INHERIT:");
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
