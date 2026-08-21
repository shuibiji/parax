/**
 * @fileoverview 工作流散文只使用技术检查和证据，不使用人物角色框架。
 *
 * 层级：gate · 成本：免费 · 方法：扫描模板和两个宿主产物中的登记字面词。
 * 守卫只识别登记的字面词，不推断否定或改写。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CODEX_FILES = [...new Bun.Glob("**/*.md").scanSync({
    cwd: join(ROOT, ".agents", "skills"),
})].map((file) => join(".agents", "skills", file));
const FILES = [
    ...new Bun.Glob("skills/**/*.md{,.tmpl}").scanSync({cwd: ROOT}),
    ...new Bun.Glob("scripts/resolvers/**/*.ts").scanSync({cwd: ROOT}),
    ...CODEX_FILES,
    "llms.txt",
].sort();
const FORBIDDEN = [
    "Cross-Model Perspective",
    "Staff Engineer",
    "review army",
    "CEO review",
    "CTO review",
    "persona",
] as const;

describe("role-free workflow prose", () => {
    test("the guard covers source templates and both generated hosts", () => {
        expect(FILES.some((file) => file.endsWith(".md.tmpl"))).toBe(true);
        expect(FILES.some((file) => file.startsWith("skills/") && file.endsWith("SKILL.md"))).toBe(true);
        expect(FILES.some((file) => file.startsWith(".agents/skills/"))).toBe(true);
    });

    test("registered role and perspective terms are absent", () => {
        const offenders: string[] = [];
        for (const file of FILES) {
            const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
            for (let index = 0; index < lines.length; index++) {
                for (const term of FORBIDDEN) {
                    if (lines[index]!.toLowerCase().includes(term.toLowerCase())) {
                        offenders.push(`${file}:${index + 1}:${term}`);
                    }
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test("independent plan input is named as evidence", () => {
        const plan = readFileSync(join(ROOT, "skills/plan/sections/plan-writing.md"), "utf8");
        const codexPlan = readFileSync(join(ROOT, ".agents/skills/parax-plan/SKILL.md"), "utf8");
        expect(plan).toContain("## Independent Review Evidence");
        expect(codexPlan).toContain("## Independent Review Evidence");
    });
});
