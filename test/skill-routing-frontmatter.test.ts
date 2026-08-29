/**
 * @fileoverview 验证 Claude 与 Codex Skill 的自动路由 frontmatter 合同
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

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
 * 提取 frontmatter 中的块文本字段
 * @param content Skill 文件内容
 * @param field 字段名称
 * @returns 去除缩进后的字段内容
 */
function blockField(content: string, field: string): string {
    const fm = frontmatter(content);
    const match = fm.match(new RegExp(`^${field}:\\s*\\|\\n((?: {2}.*(?:\\n|$))+)`, "m"));
    return match?.[1]
        ?.split("\n")
        .map((line) => line.replace(/^ {2}/, ""))
        .join("\n")
        .trim() ?? "";
}

/**
 * 提取 frontmatter 中的列表字段
 * @param content Skill 文件内容
 * @param field 字段名称
 * @returns 列表条目
 */
function listField(content: string, field: string): string[] {
    const fm = frontmatter(content);
    const match = fm.match(new RegExp(`^${field}:\\s*\\n((?: {2}- .*?(?:\\n|$))+)`, "m"));
    return match?.[1]
        ?.split("\n")
        .map((line) => line.match(/^ {2}- (.+)$/)?.[1])
        .filter((value): value is string => value !== undefined) ?? [];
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

const SKILLS = readdirSync(SKILLS_ROOT, {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((skill) => {
        try {
            skillFile(skill, "SKILL.md.tmpl");
            skillFile(skill, "SKILL.md");
            return true;
        } catch {
            return false;
        }
    })
    .sort();

describe("Skill routing frontmatter", () => {
    test("uses concise when_to_use guidance in every template and Claude product", () => {
        expect(SKILLS).toHaveLength(28);
        const templateGuidance = new Map<string, string>();

        for (const skill of SKILLS) {
            const template = skillFile(skill, "SKILL.md.tmpl");
            const generated = skillFile(skill, "SKILL.md");
            const templateFm = frontmatter(template);
            const generatedFm = frontmatter(generated);
            const guidance = blockField(template, "when_to_use");

            expect(templateFm, `${skill} template retains legacy triggers`).not.toMatch(/^triggers:/m);
            expect(generatedFm, `${skill} product retains legacy triggers`).not.toMatch(/^triggers:/m);
            expect(guidance.length, `${skill} when_to_use is too short`).toBeGreaterThanOrEqual(40);
            expect(guidance.length, `${skill} when_to_use is too long`).toBeLessThanOrEqual(320);
            expect(blockField(generated, "when_to_use"), `${skill} product routing drifted`)
                .toBe(guidance);
            expect(generatedFm, `${skill} leaks generator-only preamble tier`)
                .not.toMatch(/^preamble-tier:/m);
            expect(templateFm, `${skill} template version is not fixed at 1.0.0`)
                .toMatch(/^metadata:\n {2}version: "1\.0\.0"$/m);
            expect(generatedFm, `${skill} product version is not fixed at 1.0.0`)
                .toMatch(/^metadata:\n {2}version: "1\.0\.0"$/m);
            templateGuidance.set(skill, guidance);
        }

        expect(new Set(templateGuidance.values()).size).toBe(SKILLS.length);
    });

    test("uses one fixed frontmatter schema and field order", () => {
        for (const skill of SKILLS) {
            const templateRecord = frontmatterRecord(skillFile(skill, "SKILL.md.tmpl"));
            const productRecord = frontmatterRecord(skillFile(skill, "SKILL.md"));
            const templateKeys = [
                "name",
                "description",
                "allowed-tools",
                "when_to_use",
                ...(Object.hasOwn(templateRecord, "preamble-tier") ? ["preamble-tier"] : []),
                "metadata",
                ...(Object.hasOwn(templateRecord, "compatibility") ? ["compatibility"] : []),
            ];
            const productKeys = [
                "name",
                "description",
                "allowed-tools",
                "when_to_use",
                "metadata",
                ...(Object.hasOwn(productRecord, "compatibility") ? ["compatibility"] : []),
            ];
            expect(Object.keys(templateRecord), `${skill} template field order changed`)
                .toEqual(templateKeys);
            expect(Object.keys(productRecord), `${skill} product field order changed`)
                .toEqual(productKeys);

            for (const [kind, record] of [["template", templateRecord], ["product", productRecord]] as const) {
                expect(record["name"], `${skill} ${kind} name changed`).toBe(skill);
                expect(typeof record["description"], `${skill} ${kind} description type changed`)
                    .toBe("string");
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
                if (Object.hasOwn(record, "compatibility")) {
                    expect(record["compatibility"], `${skill} ${kind} compatibility changed`).toEqual({
                        requires: "codegraph MCP (npx @colbymchenry/codegraph), .codegraph/ index",
                    });
                }
            }
            if (Object.hasOwn(templateRecord, "preamble-tier")) {
                const tier = templateRecord["preamble-tier"];
                expect(typeof tier, `${skill} template preamble-tier type changed`).toBe("number");
                expect([1, 2], `${skill} template preamble-tier changed`)
                    .toContain(tier as number);
            }
            expect(Object.hasOwn(productRecord, "preamble-tier"), `${skill} product leaked preamble-tier`)
                .toBe(false);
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
                + "<!-- Regenerate: PARAX_HOST=claude bun run build -->\n",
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
        expect(sectionCount).toBe(28);
    });

    test("keeps neighboring Plan routes distinguishable", () => {
        const autoplan = blockField(skillFile("autoplan", "SKILL.md.tmpl"), "when_to_use");
        const planReview = blockField(skillFile("plan-review", "SKILL.md.tmpl"), "when_to_use");
        const designReview = blockField(
            skillFile("plan-design-review", "SKILL.md.tmpl"),
            "when_to_use",
        );
        const engineeringReview = blockField(
            skillFile("plan-eng-review", "SKILL.md.tmpl"),
            "when_to_use",
        );

        expect(autoplan).toMatch(/complete review chain/i);
        expect(autoplan).toMatch(/one focused review/i);
        expect(autoplan).toContain("review this Plan through every gate");
        expect(planReview).toMatch(/direction|premises|scope/i);
        expect(designReview).toMatch(/UI|UX|interaction|visual/i);
        expect(engineeringReview).toMatch(/engineering|implementation|failure mode/i);
        expect(planReview).not.toMatch(/complete review chain/i);
        expect(designReview).not.toMatch(/complete review chain/i);
        expect(engineeringReview).not.toMatch(/complete review chain/i);
    });

    test("preauthorizes Claude repository fallbacks for CodeGraph consumers", () => {
        const consumers = SKILLS.filter((skill) =>
            skillFile(skill, "SKILL.md.tmpl").includes("{{CODEGRAPH_PROBE}}"),
        );
        expect(consumers.length).toBeGreaterThanOrEqual(6);

        for (const skill of consumers) {
            const templateTools = listField(skillFile(skill, "SKILL.md.tmpl"), "allowed-tools");
            const productTools = listField(skillFile(skill, "SKILL.md"), "allowed-tools");
            for (const tool of ["Bash", "Read", "Glob", "Grep"]) {
                expect(templateTools, `${skill} template does not preauthorize ${tool}`).toContain(tool);
                expect(productTools, `${skill} product does not preauthorize ${tool}`).toContain(tool);
            }
        }
    });

    test("keeps every description independently useful to Codex routing", () => {
        for (const skill of SKILLS) {
            const description = blockField(skillFile(skill, "SKILL.md.tmpl"), "description");
            expect(description.length, `${skill} description is too short`).toBeGreaterThanOrEqual(40);
            expect(description, `${skill} description lacks routing guidance`)
                .toMatch(/\bUse\b|\bUse for\b|\bUse when\b|\bUse after\b|\bUse before\b/i);
        }
    });
});
