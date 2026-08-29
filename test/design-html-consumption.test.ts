/**
 * @fileoverview 验证设计原型从生成到消费的完整交接合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";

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
 * @param implement Implement 正文
 * @param review Design Review 正文
 * @returns 缺失合同列表
 */
function contractProblems(html: string, implement: string, review: string): string[] {
    const problems: string[] = [];
    for (const marker of [
        "parax-design.ts run list",
        "parax-design.ts finalized list",
        "parax-design.ts finalized read",
        "parax-design-html.ts inline",
        "375,768,1024,1440",
        "parax-design.ts finalized write",
        "parax-design.ts finalized dependencies",
        "Every finalized command",
        "valid UTF-8",
        "result.lines.length",
    ]) {
        if (!html.includes(marker)) {
            problems.push(`design-html lacks ${marker}`);
        }
    }
    if (!implement.includes("parax-design.ts finalized read")) {
        problems.push("implement lacks finalized metadata read");
    }
    if (!implement.includes("parax-design.ts finalized dependencies")) {
        problems.push("implement lacks dependency read");
    }
    if (!implement.includes("parax-pretext-install.ts install")) {
        problems.push("implement lacks exact dependency install");
    }
    if (!review.includes("parax-design.ts finalized read")) {
        problems.push("design-review lacks finalized comparison read");
    }
    return problems;
}

describe("Design HTML artifact consumption", () => {
    test("an exact source becomes a validated finalized handoff", () => {
        const html = product("design-html");
        expect(html).toContain(genDesignHtmlPolicy());
        expect(contractProblems(html, product("implement"), product("design-review"))).toEqual([]);
        expect(html).toContain('DESIGN_INPUT_TYPE="<plan|approved-run|image|prototype|description>"');
        expect(html).toContain('DESIGN_FINALIZED_OUTPUT_TYPE="<html|tsx|svelte|vue>"');
        expect(html).toContain("@chenglou/pretext");
        expect(html).toContain("0.0.8");
        expect(html).toContain("document.fonts.ready");
        expect(html).toContain("ResizeObserver");
        expect(html).toContain("mutation observer");
        expect(html).toMatch(/never[\s\S]{0,100}(?:mtime|newest)/i);
        expect(html).toContain("Do not edit application code or the configured `TODOS.md` artifact");
    });

    test("standalone and framework outputs use different Pretext delivery", () => {
        const html = product("design-html");
        expect(html).toContain("<!-- PARAX_PRETEXT_BUNDLE -->");
        expect(html).toContain("audited IIFE");
        expect(html).toContain("Framework output");
        expect(html).toContain("dependency manifest for Implement");
        expect(html).not.toMatch(/https?:\/\/[^\s)`]*pretext/i);
        for (const api of [
            "prepare",
            "prepareWithSegments",
            "layout",
            "layoutWithLines",
            "walkLineRanges",
            "layoutNextLine",
        ]) {
            expect(html).toContain(`\`${api}\``);
        }
        expect(html).toContain("line fields `text | width | start | end`");
        expect(html).not.toMatch(/line fields[^\n]*\bx\b|line fields[^\n]*\by\b/i);
    });

    test("the guard fails when evolve stops reading exact metadata", () => {
        const html = product("design-html");
        const mutated = html.replaceAll(
            "parax-design.ts finalized read",
            "parax-design.ts finalized inspect",
        );
        expect(mutated).not.toBe(html);
        expect(contractProblems(mutated, product("implement"), product("design-review")))
            .toContain("design-html lacks parax-design.ts finalized read");
    });
});
