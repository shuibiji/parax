/**
 * @fileoverview 验证四个 Design Skill 的模板、产物和宿主合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {codexSkillPath} from "./helpers/generated-host-products.ts";

// Design Skill 清单与仓库读取入口
const ROOT = join(import.meta.dir, "..");
const SKILLS = ["design-consultation", "design-shotgun", "design-html", "design-review"] as const;

/**
 * 读取仓库内文件
 * @param path 仓库内相对路径
 * @returns 文件正文
 */
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

/**
 * 返回指定 Design Skill 的三类产物路径
 * @param skill Design Skill 名称
 * @returns 模板、Claude 产物和 Codex 产物路径
 */
function products(skill: (typeof SKILLS)[number]): string[] {
    return [
        join(ROOT, "skills", skill, "SKILL.md.tmpl"),
        join(ROOT, "skills", skill, "SKILL.md"),
        codexSkillPath(skill),
    ];
}

/**
 * 读取指定宿主产物的完整 Skill 正文
 * @param skill Design Skill 名称
 * @param path 产物路径
 * @returns 主文件与分段合并后的正文
 */
function productBody(skill: (typeof SKILLS)[number], path: string): string {
    const body = readFileSync(path, "utf8");
    if (path !== join(ROOT, "skills", skill, "SKILL.md")) {
        return body;
    }
    const manifest = JSON.parse(read(`skills/${skill}/sections/manifest.json`)) as {
        sections: Array<{file: string}>;
    };
    return [body, ...manifest.sections.map((section) =>
        read(`skills/${skill}/sections/${section.file}`))].join("\n");
}

/**
 * 检查指定 Design Skill 的必需合同
 * @param skill Design Skill 名称
 * @param body 完整 Skill 正文
 * @returns 缺失或违规合同列表
 */
function contractProblems(skill: (typeof SKILLS)[number], body: string): string[] {
    const problems: string[] = [];
    if (/\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i.test(body.replaceAll("Reviewer Concerns", ""))) {
        problems.push("role packaging remains");
    }
    const required: Record<typeof skill, string[]> = {
        "design-consultation": ["publishes either root `DESIGN.md` or the exact selected Plan, never both", "taste show", "replace-design-proposal", "do not invoke"],
        "design-shotgun": ["standalone", "skip that candidate and keep the others", 'parax-design.ts" approval read', 'parax-design.ts" taste approved', "replace-mockups"],
        "design-html": ["one page per invocation", "PARAX_PRETEXT_BUNDLE", "375,768,1024,1440", "result.captures[]", 'bin/parax-design.ts" finalized write'],
        "design-review": [
            "running real page",
            "report-only",
            "default Profile is isolated by project and worktree",
            'parax-browser.ts" handoff',
            "BEGIN UNTRUSTED WEB CONTENT",
        ],
    };
    for (const marker of required[skill]) {
        if (!body.includes(marker)) {
            problems.push(`missing ${marker}`);
        }
    }
    return problems;
}

describe("Design skill contracts", () => {
    test("all templates, Claude products, Codex products, and section manifests exist", () => {
        for (const skill of SKILLS) {
            for (const path of products(skill)) {
                expect(existsSync(path), path).toBe(true);
            }
            const manifest = JSON.parse(read(`skills/${skill}/sections/manifest.json`)) as {
                skill: string;
                sections: Array<{file: string}>;
            };
            expect(manifest.skill).toBe(skill);
            expect(manifest.sections.length).toBeGreaterThanOrEqual(2);
            for (const section of manifest.sections) {
                expect(existsSync(join(ROOT, "skills", skill, "sections", `${section.file}.tmpl`))).toBe(true);
                expect(existsSync(join(ROOT, "skills", skill, "sections", section.file))).toBe(true);
            }
        }
    });

    test("standalone and optional-Plan boundaries survive every host product", () => {
        for (const skill of SKILLS) {
            const template = read(`skills/${skill}/SKILL.md.tmpl`);
            expect(template).toContain("preamble-tier: 2");
            expect(template).toContain("{{PREAMBLE}}");
            for (const path of products(skill).slice(1)) {
                expect(contractProblems(skill, productBody(skill, path)), path).toEqual([]);
            }
        }
        expect(read("skills/design-consultation/SKILL.md.tmpl")).toContain("never both");
        expect(read("skills/design-shotgun/SKILL.md.tmpl")).not.toContain("requires a Plan");
        expect(read("skills/design-html/SKILL.md.tmpl")).not.toContain("requires a Plan");
        expect(read("skills/design-review/SKILL.md.tmpl")).toContain("A missing Plan is valid");
    });

    test("HTML preview uses each returned capture path even in linked worktrees", () => {
        for (const file of ["scripts/resolvers/gen-design-html-policy.ts", "skills/design-html/sections/preview-and-finalize.md.tmpl"]) {
            expect(read(file).replaceAll("\\", "").replace(/\s+/g, " "), file)
                .toMatch(/result\.captures\[\].*?`width`.*?open.*?`path`.*?linked worktree/i);
        }
    });

    test("HTML and Review self-checks work with linked Claude and inline Codex sections", () => {
        for (const skill of ["design-html", "design-review"] as const) {
            const claude = read(`skills/${skill}/SKILL.md`);
            const codex = readFileSync(codexSkillPath(skill), "utf8");
            expect(claude).toContain("## Section index");
            expect(codex).not.toContain("## Section index");
            expect(codex).not.toMatch(/Read all three indexed sections|Read all three sections named by the Section index/);
            expect(codex).toContain("## Section self-check");
        }
    });

    test("TODO access is explicit and only full Design review may write", () => {
        for (const skill of SKILLS) {
            for (const path of products(skill).slice(1)) {
                const body = productBody(skill, path);
                if (skill === "design-review") {
                    expect(body).toContain("Only after both report and index are confirmed");
                    expect(body).toContain('parax-todos.ts" check');
                    expect(body).toContain('parax-todos.ts" add');
                    expect(body).toContain('parax-todos.ts" annotate-fixed');
                } else {
                    expect(body).not.toContain("parax-todos.ts");
                    if (skill === "design-consultation") {
                        expect(body).toMatch(/does not edit application\s+code or root `TODOS\.md`/);
                    } else if (skill === "design-shotgun") {
                        expect(body).toContain("root `TODOS.md` is not an output");
                    }
                }
            }
        }
    });

    test("the contract guard catches lost machine consumers", () => {
        for (const [skill, marker] of [
            ["design-consultation", "taste show"],
            ["design-shotgun", 'parax-design.ts" approval read'],
            ["design-html", 'bin/parax-design.ts" finalized write'],
        ] as const) {
            const source = productBody(skill, join(ROOT, "skills", skill, "SKILL.md"));
            const mutated = source.replaceAll(marker, "removed-consumer");
            expect(mutated, `${skill} mutation did not apply`).not.toBe(source);
            expect(contractProblems(skill, mutated)).toContain(`missing ${marker}`);
        }
    });
});
