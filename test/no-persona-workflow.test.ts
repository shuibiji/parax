/**
 * @fileoverview 验证工作流散文只使用技术检查和证据
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {
    agySkillsRoot,
    agySkillText,
    codexSkillPath,
    codexSkillsRoot,
} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const HOST_FILES = [codexSkillsRoot(), agySkillsRoot()].flatMap((root) =>
    [...new Bun.Glob("**/*.md").scanSync({cwd: root})].map((file) => join(root, file)));
const FILES = [
    ...[...new Bun.Glob("skills/**/*.md{,.tmpl}").scanSync({cwd: ROOT})]
        .map((file) => join(ROOT, file)),
    ...[...new Bun.Glob("scripts/resolvers/**/*.ts").scanSync({cwd: ROOT})]
        .map((file) => join(ROOT, file)),
    ...HOST_FILES,
    join(ROOT, "llms.txt"),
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
    test("the guard covers source templates and all three generated hosts", () => {
        expect(FILES.some((file) => file.endsWith(".md.tmpl"))).toBe(true);
        expect(FILES.some((file) =>
            file.startsWith(join(ROOT, "skills")) && file.endsWith("SKILL.md")
        )).toBe(true);
        expect(FILES.some((file) => file.startsWith(codexSkillsRoot()))).toBe(true);
        expect(FILES.some((file) => file.startsWith(agySkillsRoot()) && file.endsWith("part-01.md"))).toBe(true);
    });

    test("registered role and perspective terms are absent", () => {
        const offenders: string[] = [];
        for (const file of FILES) {
            const lines = readFileSync(file, "utf8").split("\n");
            for (let index = 0; index < lines.length; index++) {
                for (const term of FORBIDDEN) {
                    if (new RegExp(`\\b${term}${term === "persona" ? "s?" : ""}\\b`, "i").test(lines[index]!)) {
                        offenders.push(`${file}:${index + 1}:${term}`);
                    }
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test("independent plan input is named as evidence", () => {
        const plan = readFileSync(join(ROOT, "skills/plan/SKILL.md"), "utf8");
        const codexPlan = readFileSync(codexSkillPath("plan"), "utf8");
        expect(plan).toContain("## Independent Review Evidence");
        expect(codexPlan).toContain("## Independent Review Evidence");
        expect(agySkillText("plan")).toContain("## Independent Review Evidence");
    });
});
