/**
 * @fileoverview /implement loads the TDD skill before it starts building, in both host outputs.
 *
 * Tier: gate · Cost: free · Method: static template and generated-host path contract.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts/index.ts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills", "implement", "SKILL.md.tmpl");
const normalized = (body: string): string => body.replace(/\s+/g, " ");
const read = (path: string): string => normalized(readFileSync(join(ROOT, path), "utf8"));

const template = (): string => read("skills/implement/SKILL.md.tmpl");
const claude = (): string => read("skills/implement/SKILL.md");
const codex = (): string => {
    const generated = buildExternalSkill(
        getHostConfig("codex"),
        "implement",
        TEMPLATE_PATH,
        ROOT,
    );
    return normalized(generated.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content);
};

describe("implement → tdd 接线", () => {
    test("模板和 Claude 产物在构建前明确读取 TDD 技能", () => {
        const instruction = "Read `${PARAX_ROOT}/skills/tdd/SKILL.md` before writing the first test";
        for (const body of [template(), claude()]) {
            expect(body).toContain(instruction);
            expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Then build:"));
        }
    });

    test("Codex 产物把 TDD 路径改写到同级技能目录", () => {
        const instruction = "Read `${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-tdd/SKILL.md` before writing the first test";
        const body = codex();
        expect(body).toContain(instruction);
        expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Then build:"));
        expect(body).not.toContain("${PARAX_ROOT}/skills/tdd/SKILL.md");
    });
});
