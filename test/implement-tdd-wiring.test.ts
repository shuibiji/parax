/**
 * @fileoverview /implement loads TDD before building and audits loaded checklists before completing, in both host outputs.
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
        const instruction = "Read `${PARAX_SKILLS_ROOT:-$HOME/.codex/skills/parax/codex-marketplace/plugins/parax/skills}/tdd/SKILL.md` before writing the first test";
        const body = codex();
        expect(body).toContain(instruction);
        expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Then build:"));
        expect(body).not.toContain("${PARAX_ROOT}/skills/tdd/SKILL.md");
    });

    test("模板和两种宿主产物在完成前逐份复查已加载的清单", () => {
        const instruction = "**Before the implementation is complete:** re-read each loaded checklist";
        for (const body of [template(), claude(), codex()]) {
            expect(body).toContain(instruction);
            expect(body.indexOf(instruction)).toBeGreaterThan(body.indexOf("Then build:"));
            expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("## Step 3 — Exit"));
            expect(body).toContain("for every loaded checklist identify the items");
            expect(body).toContain("a checklist-level `PASS` without named-item evidence is invalid");
            expect(body).toContain("no loaded checklist may be omitted");
            expect(body).toContain("repeated URLs, ports, or hostnames make the maintainability item applicable");
            expect(body).toContain("Do not add speculative behavior or unsupported infrastructure");
            expect(body).toContain("A GREEN test suite does not replace this two-pass audit.");
        }
    });
});
