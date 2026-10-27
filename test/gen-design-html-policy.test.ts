/**
 * @fileoverview 验证 HTML 生成规则的来源、预览和批准边界
 */
import {describe, expect, test} from "bun:test";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

describe("gen-design-html-policy", () => {

    test("keeps explicit sources and all three discovery branches", () => {
        const output = genDesignHtmlPolicy("claude");
        const text = output.replace(/\s+/g, " ");
        expect(output).toContain("Do not replace it with a discovered file");
        expect(text).toContain("**Case A — approved.json exists:** read the chosen directory with `parax-design.ts approval read \"<exact-design-dir>\"`.");
        expect(text).toContain("Use an applicable formal Plan for design context, not to replace the approved image.");
        expect(text).toContain("**Case B — Plan and/or unapproved variants, no approval:**");
        expect(text).toContain("Direct Plan-to-HTML requires an actual Plan; an unapproved variant alone cannot authorize it or count as an approved reference.");
        expect(text).toContain("**Case C — neither approval, Plan nor variants:** offer preceding design work or a freeform description.");
        expect(text).toContain("The variant listing is discovery, never image approval.");
        expect(text).toContain("If separately discovered sources concern different screens or tasks, show their exact paths and purposes and confirm which apply before combining them.");
        expect(text).toContain("Evolve with directly supplied prototype source reads that source in full; if selected metadata exists, a failed read is not permission to bypass it.");
        expect(output).toContain("A failed list/read is not an empty list");
        expect(output).toContain("preserves user edits");
    });
    test("requires the local Pretext bundle and real four-width preview", () => {
        const output = genDesignHtmlPolicy("claude");
        expect(output).toContain(genBrowserCapabilityProbe("design-html", "claude"));
        expect(output).toContain("committed `assets/pretext/pretext.js`");
        expect(output).toContain("https://esm.sh/@chenglou/pretext");
        expect(output).toContain("<!-- FALLBACK: local assets/pretext/pretext.js missing, using esm.sh -->");
        expect(output).toContain('375,768,1024,1440');
        expect(output).toContain("component source is not a webpage");
    });

    test("without a browser the user reviews the existing preview before export and save", () => {
        const text = genDesignHtmlPolicy("claude").replace(/\s+/g, " ");
        const preview = text.indexOf("Open the actual preview for the user and give its exact address: a local HTTP server or the staged file for vanilla, the actual rendered preview URL for framework code.");
        expect(preview).toBeGreaterThan(-1);
        expect(text.indexOf("When the browser is available, load that page")).toBeGreaterThan(preview);
        expect(text).toContain("When the browser is unavailable, the user reviews the existing preview, gives feedback, and confirms it before export and save.");
        expect(text).toContain("the four-width evidence (or the note that automatic viewport verification was not run)");
    });
    test("chooses the Pretext tier before deciding standalone HTML or a framework component", () => {
        const output = genDesignHtmlPolicy("claude").replace(/\s+/g, " ");
        const tier = output.indexOf("First choose the Pretext layout tier from the page type and state why");
        const framework = output.indexOf("Then check the real project files for React, Svelte, or Vue");
        expect(tier).toBeGreaterThan(-1);
        expect(framework).toBeGreaterThan(tier);
        expect(output).toContain("Simple layout or Card/grid uses `prepare` plus `layout`; Chat/messaging uses `prepareWithSegments` plus `walkLineRanges`; Content-heavy uses `prepareWithSegments` plus `layoutNextLine`; Complex editorial uses the full engine with `layoutWithLines`.");
        expect(output).toContain("Without one, generate standalone HTML without asking. With one, ask whether to generate standalone HTML (recommended) or a component for that framework; for a component, then ask TypeScript or JavaScript.");
        expect(output).toContain("add `@chenglou/pretext` with the package manager matching the project's lockfile (bun, pnpm, or yarn; npm when there is none)");
    });

    test("Evolve reads the complete retained source, export is offered only without DESIGN.md, and saving writes then reads back", () => {
        const output = genDesignHtmlPolicy("claude");
        const text = output.replace(/\s+/g, " ");
        expect(text).toContain("Evolve reads its actual complete source with `parax-design.ts finalized read \"<exact-design-dir>\"` and preserves user edits.");
        expect(text).toContain("Offer root design-system export only when root DESIGN.md is absent, and finish its separate complete-preview confirmation if accepted before writing finalized metadata.");
        for (const row of [
            "| approved-mockup | actual selected PNG | actual consumed formal Plan or null |",
            "| plan-driven | null | actual consumed formal Plan |",
            "| freeform | null | null |",
            "| evolve | actual retained PNG or null | actual retained formal Plan or null |",
        ]) {
            expect(output).toContain(row);
        }
        expect(text).toContain("The writer derives `html_file`, `date`, and current `branch`, and saves exactly those ten fields.");
        const write = output.indexOf("parax-design.ts finalized write \"$DESIGN_DIR\"");
        const read = output.indexOf("parax-design.ts finalized read \"$DESIGN_DIR\"");
        expect(write).toBeGreaterThan(-1);
        expect(read).toBeGreaterThan(write);
    });

    test("records actual sources and keeps copy separately authorized", () => {
        const output = genDesignHtmlPolicy("claude");
        for (const field of ["source_mockup", "source_plan", "mode", "pretext_tier", "framework", "iterations", "screen"]) {
            expect(output).toContain("`" + field + "`");
        }
        expect(output).toContain("Copy reads");
        expect(output).toContain("obtains approval before changing it");
        expect(output).toContain("Never write TODOS.md");
        expect(output.replace(/\s+/g, " ")).toContain("Done leaves project source unchanged.");
        expect(output).toContain("Recommend `/parax-design-review` without invoking it.");
    });
});
