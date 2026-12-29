/**
 * @fileoverview 验证 Claude 与 Codex Skill 的自动路由 frontmatter 合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {rewriteClaudeSkillInvocations} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");
const SKILLS_ROOT = join(ROOT, "skills");

/**
 * 读取一个 Skill 文件
 * @param skill Skill 名称
 * @param file 文件名
 * @returns 文件内容
 */
function skillFile(skill: string, file: "SKILL.md" | "SKILL.md.tmpl"): string {
    return readFileSync(join(SKILLS_ROOT, skill, file), "utf8");
}

/**
 * 提取 Skill frontmatter
 * @param content Skill 文件内容
 * @returns frontmatter 内容
 */
function frontmatter(content: string): string {
    const match = content.match(/^---\n([\s\S]*?)\n---/);
    if (!match) {
        throw new Error("Skill frontmatter is missing");
    }
    return match[1]!;
}

/**
 * 解析 Skill frontmatter 的字段和值
 * @param content Skill 文件内容
 * @returns 按源码顺序保留字段的对象
 */
function frontmatterRecord(content: string): Record<string, unknown> {
    const parsed = Bun.YAML.parse(frontmatter(content)) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("Skill frontmatter root must be an object");
    }
    return parsed as Record<string, unknown>;
}

const SKILLS = templateDirectories(ROOT);

describe("Skill routing frontmatter", () => {
    test("uses concise when_to_use guidance in every template and Claude product", () => {
        expect(SKILLS).toHaveLength(29);
        const templateGuidance = new Map<string, string>();

        for (const skill of SKILLS) {
            const template = frontmatterRecord(skillFile(skill, "SKILL.md.tmpl"));
            const generated = frontmatterRecord(skillFile(skill, "SKILL.md"));
            const guidance = (template["when_to_use"] as string).trim();
            expect(guidance.length, `${skill} when_to_use is too short`).toBeGreaterThanOrEqual(40);
            expect(guidance.length, `${skill} when_to_use is too long`).toBeLessThanOrEqual(320);
            expect((generated["when_to_use"] as string).trim(), `${skill} product routing drifted`)
                .toBe(rewriteClaudeSkillInvocations(guidance, SKILLS));
            templateGuidance.set(skill, guidance);
        }

        expect(new Set(templateGuidance.values()).size).toBe(SKILLS.length);
    });

    test("matches the complete frontmatter key sets and field types", () => {
        for (const skill of SKILLS) {
            const templateRecord = frontmatterRecord(skillFile(skill, "SKILL.md.tmpl"));
            const productRecord = frontmatterRecord(skillFile(skill, "SKILL.md"));
            const productKeys = [
                "name", "description", ...(skill === "config" ? ["argument-hint"] : []),
                "allowed-tools", "when_to_use",
                ...(["careful", "freeze"].includes(skill) ? ["hooks"] : []), "metadata",
            ];
            const templateKeys = [...productKeys];
            if (Object.hasOwn(templateRecord, "preamble-tier")) {
                templateKeys.push("preamble-tier");
            }
            expect(Object.keys(templateRecord).sort(), `${skill} template fields changed`).toEqual(templateKeys.sort());
            expect(Object.keys(productRecord).sort(), `${skill} product fields changed`).toEqual(productKeys.sort());

            for (const [kind, record] of [["template", templateRecord], ["product", productRecord]] as const) {
                expect(record["name"], `${skill} ${kind} name changed`).toBe(skill);
                expect(typeof record["description"], `${skill} ${kind} description type changed`)
                    .toBe("string");
                if (skill === "config") {
                    expect(record["argument-hint"], `${skill} ${kind} argument-hint changed`)
                        .toBe("[number|key [value] | command | branch status | branch configure <json>]");
                }
                expect(Array.isArray(record["allowed-tools"]), `${skill} ${kind} allowed-tools type changed`)
                    .toBe(true);
                expect(
                    (record["allowed-tools"] as unknown[]).every((tool) => typeof tool === "string"),
                    `${skill} ${kind} allowed-tools contains a non-string`,
                ).toBe(true);
                expect(typeof record["when_to_use"], `${skill} ${kind} when_to_use type changed`)
                    .toBe("string");
                expect(record["metadata"], `${skill} ${kind} metadata changed`)
                    .toEqual({version: "1.0.0"});
            }
            if (Object.hasOwn(templateRecord, "preamble-tier")) {
                const tier = templateRecord["preamble-tier"];
                expect(typeof tier, `${skill} template preamble-tier type changed`).toBe("number");
                expect([1, 2], `${skill} template preamble-tier changed`)
                    .toContain(tier as number);
            }
        }
    });

    test("uses exact generated headers, LF line endings, and one final newline", () => {
        let sectionCount = 0;
        for (const skill of SKILLS) {
            const generated = skillFile(skill, "SKILL.md");
            const closing = generated.indexOf("\n---\n", 4);
            expect(closing, `${skill} product frontmatter closing delimiter changed`)
                .toBeGreaterThan(0);
            expect(
                generated.slice(closing + "\n---\n".length),
                `${skill} product generation header changed`,
            ).toStartWith(
                `<!-- AUTO-GENERATED from ${skill}/SKILL.md.tmpl — do not edit directly -->\n`
                + "<!-- Regenerate: Run PARAX_HOST=claude bun run build with the original build options, omitting --dry-run. -->\n",
            );
            expect(generated.includes("\r"), `${skill} product contains CR bytes`).toBe(false);
            expect(generated.endsWith("\n"), `${skill} product lacks final LF`).toBe(true);
            expect(generated.endsWith("\n\n"), `${skill} product has extra final LF`).toBe(false);

            const sectionsDir = join(SKILLS_ROOT, skill, "sections");
            if (!existsSync(sectionsDir)) {
                continue;
            }
            const files = readdirSync(sectionsDir).sort();
            const templates = files
                .filter((file) => file.endsWith(".md.tmpl"))
                .map((file) => file.slice(0, -".tmpl".length));
            const products = files.filter((file) => file.endsWith(".md"));
            expect(products, `${skill} section product set changed`).toEqual(templates);
            sectionCount += products.length;
            for (const product of products) {
                const content = readFileSync(join(sectionsDir, product), "utf8");
                expect(content, `${skill}/${product} generation header changed`).toStartWith(
                    `<!-- AUTO-GENERATED from ${skill}/sections/${product}.tmpl — do not edit directly -->\n`,
                );
                expect(content.includes("\r"), `${skill}/${product} contains CR bytes`).toBe(false);
                expect(content.endsWith("\n"), `${skill}/${product} lacks final LF`).toBe(true);
                expect(content.endsWith("\n\n"), `${skill}/${product} has extra final LF`).toBe(false);
            }
        }
        expect(sectionCount).toBe(36);
    });

    test("keeps neighboring Plan routes distinguishable", () => {
        const autoplan = frontmatterRecord(skillFile("autoplan", "SKILL.md.tmpl"))["when_to_use"] as string;
        const planReview = frontmatterRecord(skillFile("plan-review", "SKILL.md.tmpl"))["when_to_use"] as string;
        const designReview = frontmatterRecord(skillFile("plan-design-review", "SKILL.md.tmpl"))["when_to_use"] as string;
        const engineeringReview = frontmatterRecord(skillFile("plan-eng-review", "SKILL.md.tmpl"))["when_to_use"] as string;

        expect(autoplan).toContain("complete review chain of one existing Plan");
        expect(autoplan).toMatch(/single review Skill for a focused review/i);
        expect(planReview).toMatch(/direction|premises|scope/i);
        expect(designReview).toMatch(/UI|UX|interaction|visual/i);
        expect(engineeringReview).toMatch(/engineering|implementation|failure mode/i);
        expect(planReview).not.toMatch(/complete review chain/i);
        expect(designReview).not.toMatch(/complete review chain/i);
        expect(engineeringReview).not.toMatch(/complete review chain/i);
    });

    test("checks description length and the four configuration topics", () => {
        for (const skill of SKILLS) {
            const description = (frontmatterRecord(skillFile(skill, "SKILL.md.tmpl"))["description"] as string).trim();
            expect(description.length, `${skill} description is too short`).toBeGreaterThanOrEqual(40);
            if (skill === "config") {
                for (const topic of ["preferences", "review routes", "concurrency", "current project settings"]) {
                    expect(description).toContain(topic);
                }
            }
        }
    });
});
