/**
 * @fileoverview 验证 llms.txt 的生成形状、完整性和发布新鲜度
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 发现带模板的 Skill 名称
 * @param root 仓库根目录
 * @returns 排序后的 Skill 名称
 */
function templateNames(root: string): string[] {
    return readdirSync(join(root, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory())
        .filter((entry) => existsSync(join(root, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
}

describe("gen-llms-txt — shape and completeness", () => {
    const generated = generateLlmsTxt({root: ROOT, strict: true});

    test("emits the parax capability index without gstack-only command sections", () => {
        expect(generated.content).toContain("# parax");
        expect(generated.content).toContain("## Skills");
        expect(generated.content).toContain("Skills are invoked by name");
        expect(generated.content).toContain("## More");
        expect(generated.content).toContain("auto-generated");
        expect(generated.content).not.toContain("## Browse Commands");
        expect(generated.content).not.toContain("## Design Commands");
    });

    test("every skill template appears exactly once in directory order", () => {
        const expected = templateNames(ROOT);
        expect(generated.skills.map((skill) => skill.name)).toEqual(expected);
        for (const name of expected) {
            expect(
                generated.content.split(`[/` + name + `]`).length - 1,
                `/${name} occurrence count changed`,
            ).toBe(1);
            expect(generated.content).toContain(`(skills/${name}/SKILL.md)`);
        }
    });

    test("skill descriptions stay on one bullet line", () => {
        const skillsSection = generated.content.split("## Skills")[1]!.split("## More")[0]!;
        const bullets = skillsSection.split("\n").filter((line) => line.startsWith("- ["));
        expect(bullets).toHaveLength(generated.skills.length);
        for (const bullet of bullets) {
            expect(bullet).not.toMatch(/[\r\n]/);
            expect(bullet).toMatch(/:\s+\S/);
        }
    });
});

describe("gen-llms-txt — strict mode", () => {
    test("rejects a synthesized skill missing description", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-llms-txt-"));
        try {
            const skillDir = join(root, "skills", "badskill");
            mkdirSync(skillDir, {recursive: true});
            writeFileSync(join(skillDir, "SKILL.md.tmpl"), "---\nname: badskill\n---\nbody\n");
            expect(() => generateLlmsTxt({root, strict: true}))
                .toThrow(/missing name or description/);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});

describe("gen-llms-txt — published output", () => {
    test("committed llms.txt matches the current templates", () => {
        const generated = generateLlmsTxt({root: ROOT, strict: true});
        expect(readFileSync(join(ROOT, "llms.txt"), "utf8")).toBe(generated.content);
    });

    test("npm package includes llms.txt", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {files?: unknown};
        expect(pkg.files).toBeArray();
        expect(pkg.files as unknown[]).toContain("llms.txt");
    });
});
