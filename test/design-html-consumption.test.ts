/**
 * @fileoverview 验证设计原型从生成到消费的完整交接合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteClaudeSkillInvocations, rewriteCodexSkillInvocations, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 合并指定 Skill 的生成正文
 * @param skill Skill 名称
 * @returns 所有非模板 Markdown 正文
 */
function product(skill: string): string {
    const root = join(ROOT, "skills", skill);
    const files: string[] = [];

    /**
     * 递归收集生成产物
     * @param dir 当前目录
     */
    const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) {
                walk(path);
            } else if (path.endsWith(".md") && !path.endsWith(".tmpl")) {
                files.push(path);
            }
        }
    };
    walk(root);
    return files.sort().map((path) => readFileSync(path, "utf8")).join("\n");
}

/**
 * 检查设计原型及其消费方的交接标记
 * @param html Design HTML 正文
 * @param review Design Review 正文
 * @returns 缺失合同列表
 */
function contractProblems(html: string, review: string): string[] {
    const problems: string[] = [];
    for (const marker of [
        'parax-design.ts" approval list',
        'parax-design.ts" finalized prepare',
        'parax-design.ts" finalized list',
        'parax-design.ts" finalized read',
        'parax-design-html.ts" inline',
        "375,768,1024,1440",
        'parax-design.ts" finalized write',
        "source_mockup",
        "result.lines.length",
    ]) {
        if (!html.includes(marker)) {
            problems.push(`design-html lacks ${marker}`);
        }
    }
    if (!review.includes("parax-design.ts finalized read")) {
        problems.push("design-review lacks finalized comparison read");
    }
    return problems;
}

describe("Design HTML artifact consumption", () => {
    test("an exact source becomes a validated finalized handoff", () => {
        const html = product("design-html");
        const slot = "{{DESIGN_HTML_POLICY:source}}";
        const template = readFileSync(join(ROOT, "skills/design-html/SKILL.md.tmpl"), "utf8");
        expect(template.split(slot)).toHaveLength(2);
        const names = templateDirectories(ROOT);
        for (const name of ["claude", "codex"]) {
            const host = getHostConfig(name);
            const raw = genDesignHtmlPolicy(name, "source");
            expect(renderTemplate(slot, "design-html", host) === raw, name).toBe(true);
            const fragment = name === "claude" ? rewriteClaudeSkillInvocations(raw, names)
                : rewriteCodexSkillInvocations(applyPathRewrites(rewriteCrossSkillPaths(raw, host), host), names);
            const formal = name === "claude" ? join(ROOT, "skills/design-html/SKILL.md") : codexSkillPath("design-html");
            const body = readFileSync(formal, "utf8");
            if (name === "claude") {
                expect(body.substring(0, body.indexOf('parax-design.ts" finalized prepare'))).toMatch(/^> \*\*STOP\.\*\*.*\/source-and-generation\.md`/m);
                expect(body.substring(0, body.indexOf('parax-browser.ts" responsive'))).toMatch(/^> \*\*STOP\.\*\*.*\/preview-and-finalize\.md`/m);
            }
            expect(body.includes(fragment), name).toBe(true);
            expect(body.split("### Browser capability gate"), name).toHaveLength(2);
        }
        expect(contractProblems(html, product("design-review"))).toEqual([]);
        expect(html).toContain('finalized prepare "<screen-id>"');
        expect(html).not.toContain("parax-design.ts run create");
        expect(html).toContain('finalized write "$DESIGN_DIR" "<input.json>" "<validated-staged-output>"');
        expect(html).toContain("@chenglou/pretext");
        expect(html).toContain("document.fonts.ready");
        expect(html).toContain("ResizeObserver");
        expect(html).toContain("`MutationObserver`");
        expect(html).toContain("Do not replace it with a discovered file");
        expect(html).toContain("Never write TODOS.md from this skill");
    });

    test("loads Pretext as a complete directive before generation on both hosts", () => {
        for (const [path, marker] of [
            [join(ROOT, "skills/design-html/SKILL.md"), "> **STOP.** Before generating the first page"],
            [codexSkillPath("design-html"), "## Pretext 0.0.8 patterns"],
        ]) {
            const body = readFileSync(path!, "utf8");
            const generation = body.indexOf("## Step 1 — Build one working page");
            const preview = body.indexOf("## Step 2 — Preview and refine");
            expect(generation).toBeGreaterThan(0);
            expect(preview).toBeGreaterThan(generation);
            const stage = body.slice(generation, preview);
            expect(stage).toContain(`\n\n${marker}`);
            expect(stage).not.toContain("Read > **STOP.**");
            const tierIndex = stage.indexOf("First choose the Pretext layout tier from the page type");
            expect(tierIndex).toBeGreaterThan(-1);
            expect(tierIndex).toBeLessThan(stage.indexOf(marker!));
        }
    });

    test("standalone and framework outputs use different Pretext delivery", () => {
        const html = product("design-html");
        expect(html).toContain("<!-- PARAX_PRETEXT_BUNDLE -->");
        expect(html).toContain("committed `assets/pretext/pretext.js`");
        expect(html).toContain("bundle missing or unreadable");
        expect(html).toContain("https://esm.sh/@chenglou/pretext");
        expect(html).toContain("@chenglou/pretext@0.0.8");
        for (const api of [
            "prepare",
            "prepareWithSegments",
            "layout",
            "layoutWithLines",
            "walkLineRanges",
            "layoutNextLine",
        ]) {
            expect(html).toContain(`\`${api}(`);
        }
        expect(html).toContain("Returned lines have `text`, `width`, `start`, `end`");
        expect(html).not.toMatch(/line fields[^\n]*\bx\b|line fields[^\n]*\by\b/i);
    });

    test("both hosts keep design constraints and offer system export before saving metadata", () => {
        for (const body of [product("design-html"), readFileSync(codexSkillPath("design-html"), "utf8")]) {
            for (const marker of [
                "purple/indigo gradients", "three-column icon/title/description grids", "colored icon circles",
                "all-centered layouts", "identical large radii", "decorative blobs/circles/waves",
                "decorative emoji", "colored left borders on cards", "vague hero copy",
                "repetitive section rhythms", "unchosen generic system fonts", "stock-photo placeholders",
                "generic calls to action", "generic testimonials", "left-text/right-image heroes", "default rounded shadow cards",
                "Follow an existing DESIGN.md and explicit user direction",
                "At Save, offer Create / Skip only when root DESIGN.md is absent.",
                "Only Create proceeds with values extracted from the approved page.",
                "report the error, keep the page or report and continue its independent delivery",
                "Clean up only the preview service started by this invocation",
            ]) {
                expect(body, marker).toContain(marker);
            }
        }
        const policy = genDesignHtmlPolicy("claude", "save");
        const save = policy.slice(policy.indexOf("### Save and handoff"));
        expect(save.indexOf("Offer root design-system export")).toBeGreaterThan(0);
        expect(save.indexOf("Offer root design-system export"))
            .toBeLessThan(save.indexOf('parax-design.ts" finalized write'));
    });

    test("both hosts bind analysis, approval and delivery to the current draft", () => {
        const codex = readFileSync(codexSkillPath("design-html"), "utf8");
        for (const [entry, source, preview] of [
            [readFileSync(join(ROOT, "skills/design-html/SKILL.md"), "utf8"),
                readFileSync(join(ROOT, "skills/design-html/sections/source-and-generation.md"), "utf8"),
                readFileSync(join(ROOT, "skills/design-html/sections/preview-and-finalize.md"), "utf8")],
            [codex, codex, codex],
        ] as const) {
            expect(entry).toMatch(/## Prior Decisions[\s\S]+## Capture Decisions[\s\S]+## Step 0/);
            expect(source).toMatch(/primary source[\s\S]+old draft/);
            expect(source).toContain('parax-plan-direction.ts" read');
            expect(source).toContain('parax-plan-direction.ts" latest');
            expect(source).toContain("engFailureModes");
            expect(preview).toMatch(/first verification[\s\S]+correct[\s\S]+recheck[\s\S]+show the preview/i);
            expect(preview).toMatch(/pending[\s\S]+Plan Mode[\s\S]+original approval/);
        }
    });

    test("both hosts keep the ten-round decision and current invocation count", () => {
        const decision = /After ten refinements, ask whether to continue or finish\s+only if the user has not already decided\./;
        for (const body of [product("design-html"), readFileSync(codexSkillPath("design-html"), "utf8")]) {
            expect(body).toContain("When the user approves the page, proceed to Save.");
            expect(body).toMatch(decision);
            expect(body).toContain("Count only actual refinements after initial generation in this invocation");
            expect(body).toMatch(/Iterate more (?:returns\s+to the staged preview in the same mode|keeps the current staged preview and mode)/);
        }
    });
});
