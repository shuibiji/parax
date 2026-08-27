// Tier: gate · Cost: free · Method: template/generated/host contracts with role-free and mutation guards.
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {TODOS_SKILL_ACCESS} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");
const SKILLS = ["design-consultation", "design-shotgun", "design-html", "design-review"] as const;
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

function products(skill: (typeof SKILLS)[number]): string[] {
    return [
        `skills/${skill}/SKILL.md.tmpl`,
        `skills/${skill}/SKILL.md`,
        `.agents/skills/${skill}/SKILL.md`,
    ];
}

function productBody(skill: (typeof SKILLS)[number], path: string): string {
    const body = read(path);
    if (path !== `skills/${skill}/SKILL.md`) return body;
    const manifest = JSON.parse(read(`skills/${skill}/sections/manifest.json`)) as {
        sections: Array<{file: string}>;
    };
    return [body, ...manifest.sections.map((section) =>
        read(`skills/${skill}/sections/${section.file}`))].join("\n");
}

function contractProblems(skill: (typeof SKILLS)[number], body: string): string[] {
    const problems: string[] = [];
    if (/\b(?:expert|army|persona|viewpoint|reviewer|role)\b/i.test(body)) problems.push("role packaging remains");
    const required: Record<typeof skill, string[]> = {
        "design-consultation": ["configured artifact or Plan mode", "taste show", "design-proposal-replace", "do not invoke"],
        "design-shotgun": ["standalone", "never use\nmtime", "DESIGN_TASTE_EVIDENCE", "mockups-replace"],
        "design-html": ["one exact source", "PARAX_PRETEXT_BUNDLE", "375,768,1024,1440", "bin/parax-design.ts finalized write"],
        "design-review": [
            "running real page",
            "Report-only mode",
            "audit finalize",
            "type:\"design-review\"",
            "shared default Profile",
            "parax-browser.ts handoff",
            "BEGIN UNTRUSTED WEB CONTENT",
        ],
    };
    for (const marker of required[skill]) {
        if (!body.includes(marker)) problems.push(`missing ${marker}`);
    }
    return problems;
}

describe("Design skill contracts", () => {
    test("all templates, Claude products, Codex products, and section manifests exist", () => {
        for (const skill of SKILLS) {
            for (const path of products(skill)) expect(existsSync(join(ROOT, path)), path).toBe(true);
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
        expect(read("skills/design-consultation/SKILL.md.tmpl")).toContain("never both in one run");
        expect(read("skills/design-shotgun/SKILL.md.tmpl")).not.toContain("requires a Plan");
        expect(read("skills/design-html/SKILL.md.tmpl")).not.toContain("requires a Plan");
        expect(read("skills/design-review/SKILL.md.tmpl")).toContain("A missing Plan is valid");
    });

    test("TODO access is explicit and only full Design review may write", () => {
        expect(TODOS_SKILL_ACCESS).toMatchObject({
            "design-consultation": "ignore",
            "design-shotgun": "ignore",
            "design-html": "ignore",
            "design-review": "read-write",
        });
        for (const skill of ["design-consultation", "design-shotgun", "design-html"] as const) {
            const template = read(`skills/${skill}/SKILL.md.tmpl`);
            expect(template).toContain("`TODOS.md`");
            expect(template).toMatch(/(?:does\s+not|never)[\s\S]{0,120}`TODOS\.md`/);
        }
        expect(read("skills/design-review/SKILL.md")).toContain("parax-todos.ts annotate-fixed");
        expect(read("skills/design-review/SKILL.md")).toContain("Add or Skip");
    });

    test("the contract guard catches lost machine consumers", () => {
        for (const [skill, marker] of [
            ["design-consultation", "taste show"],
            ["design-shotgun", "DESIGN_TASTE_EVIDENCE"],
            ["design-html", "bin/parax-design.ts finalized write"],
            ["design-review", "audit finalize"],
        ] as const) {
            const source = read(`skills/${skill}/SKILL.md`);
            const mutated = source.replaceAll(marker, "removed-consumer");
            expect(mutated, `${skill} mutation did not apply`).not.toBe(source);
            expect(contractProblems(skill, mutated)).toContain(`missing ${marker}`);
        }
    });
});
