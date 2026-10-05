/**
 * @fileoverview 验证 HTML 生成规则的来源、预览和批准边界
 */
import {describe, expect, test} from "bun:test";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

describe("gen-design-html-policy", () => {

    test("keeps explicit sources and all three discovery branches", () => {
        const output = genDesignHtmlPolicy();
        expect(output).toContain("Do not replace it with a discovered file");
        for (const branch of ["Case A", "Case B", "Case C"]) {
            expect(output).toContain(branch);
        }
        expect(output).toContain("A failed list/read is not an empty list");
        expect(output).toContain("preserves user edits");
    });
    test("requires the local Pretext bundle and real four-width preview", () => {
        const output = genDesignHtmlPolicy();
        expect(output).toContain(genBrowserCapabilityProbe());
        expect(output).toContain("0.0.8");
        expect(output).toContain("no CDN fallback");
        expect(output).toContain('375,768,1024,1440');
        expect(output).toContain("component source is not a webpage");
    });
    test("records actual sources and keeps copy separately authorized", () => {
        const output = genDesignHtmlPolicy();
        for (const field of ["source_mockup", "source_plan", "mode", "pretext_tier", "framework", "iterations", "screen"]) {
            expect(output).toContain("`" + field + "`");
        }
        expect(output).toContain("Copy reads");
        expect(output).toContain("obtains approval before changing it");
        expect(output).toContain("Never write TODOS.md");
    });
});
