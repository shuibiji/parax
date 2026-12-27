/**
 * @fileoverview 验证分段登记表、模板和生成产物保持一致
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {basename, dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SKILLS = join(ROOT, "skills");

/**
 * 分段登记项的有效形状
 */
interface SectionEntry {
    id: string;
    file: string;
    title: string;
    trigger: string;
}

/**
 * 发现带有分段登记表的 Skill
 * @returns 排序后的 Skill 名称
 */
function discoverCarved(): string[] {
    return readdirSync(SKILLS, {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => existsSync(join(SKILLS, name, "sections", "manifest.json")))
        .sort();
}

const CARVED = discoverCarved();

describe("section manifests and generated files", () => {
    test("discovers every known carved Skill", () => {
        for (const skill of [
            "plan",
            "plan-review",
            "plan-design-review",
            "plan-eng-review",
            "ship",
        ]) {
            expect(CARVED, `${skill} sections/manifest.json is missing`).toContain(skill);
        }
    });

    test("matches section templates to manifests and links every generated section from its skeleton", () => {
        const owners = new Set<string>();
        for (const template of new Bun.Glob("*/sections/*.md.tmpl").scanSync({cwd: SKILLS, dot: true})) {
            const skill = dirname(dirname(template));
            owners.add(skill);
            const file = basename(template, ".tmpl");
            expect(existsSync(join(SKILLS, skill, "sections", file)), `${skill}/sections/${file} is missing`)
                .toBe(true);
            const skeleton = readFileSync(join(SKILLS, skill, "SKILL.md"), "utf8");
            expect(skeleton, skill).toContain(`sections/${file}`);
        }
        expect([...owners].sort()).toEqual(CARVED);
    });

    test("expands all placeholders in every generated SKILL.md", () => {
        for (const file of new Bun.Glob("*/SKILL.md").scanSync({cwd: SKILLS, dot: true})) {
            expect(readFileSync(join(SKILLS, file), "utf8"), file).not.toContain("{{");
        }
    });

    for (const skill of CARVED) {
        describe(skill, () => {
            const directory = join(SKILLS, skill, "sections");
            const manifest = JSON.parse(
                readFileSync(join(directory, "manifest.json"), "utf8"),
            ) as {skill: string; sections: SectionEntry[]};
            const all = readdirSync(directory);
            const templates = all.filter((file) => file.endsWith(".md.tmpl"));
            const products = all.filter((file) =>
                file.endsWith(".md") && !file.endsWith(".md.tmpl"));

            test("parses a non-empty manifest for the owning Skill", () => {
                expect(manifest.skill).toBe(skill);
                expect(Array.isArray(manifest.sections)).toBe(true);
                expect(manifest.sections.length).toBeGreaterThan(0);
            });

            test("provides a template and generated product for every entry", () => {
                for (const section of manifest.sections) {
                    expect(
                        existsSync(join(directory, `${section.file}.tmpl`)),
                        `${section.id} template is missing`,
                    ).toBe(true);
                    expect(
                        existsSync(join(directory, section.file)),
                        `${section.id} generated product is missing`,
                    ).toBe(true);
                }
            });

            test("keeps the manifest passive and fields non-empty", () => {
                for (const section of manifest.sections) {
                    expect(section, `${section.id} contains applies_when`)
                        .not.toHaveProperty("applies_when");
                    expect(section, `${section.id} contains required_for`)
                        .not.toHaveProperty("required_for");
                    for (const field of ["id", "file", "title", "trigger"] as const) {
                        expect(typeof section[field], `${section.id}.${field} is not a string`)
                            .toBe("string");
                        expect(section[field].length, `${section.id}.${field} is empty`)
                            .toBeGreaterThan(0);
                    }
                }
            });

            test("has a template for every generated product", () => {
                const orphans = products.filter((product) =>
                    !templates.includes(`${product}.tmpl`));
                expect(orphans.join(", "), "Generated products lack templates").toBe("");
            });

            test("marks every generated product as AUTO-GENERATED", () => {
                for (const product of products) {
                    const header = readFileSync(join(directory, product), "utf8").slice(0, 160);
                    expect(header, `${product} lacks an AUTO-GENERATED marker`)
                        .toContain("AUTO-GENERATED");
                }
            });

            test("registers every section template", () => {
                const listed = new Set(
                    manifest.sections.map((section) => `${section.file}.tmpl`),
                );
                const unlisted = templates.filter((template) => !listed.has(template));
                expect(unlisted.join(", "), "Templates are absent from manifest.json").toBe("");
            });

            test("keeps ids and files unique", () => {
                const ids = manifest.sections.map((section) => section.id);
                expect(new Set(ids).size, `Duplicate ids: ${ids.join(", ")}`)
                    .toBe(ids.length);
                const files = manifest.sections.map((section) => section.file);
                expect(new Set(files).size, `Duplicate files: ${files.join(", ")}`)
                    .toBe(files.length);
            });
        });
    }
});
