/**
 * @fileoverview 验证 Implement 在两种宿主产物中接入 TDD 和清单复查
 *
 * Tier: gate · Cost: free · Method: static template and generated-host path contract.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {buildExternalSkill} from "../scripts/gen-skill-docs.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE_PATH = join(ROOT, "skills", "implement", "SKILL.md.tmpl");

/**
 * 归一化产物空白
 * @param body 产物正文
 * @returns 归一化正文
 */
const normalized = (body: string): string => body.replace(/\s+/g, " ");

/**
 * 读取并归一化仓库文件
 * @param path 仓库相对路径
 * @returns 文件正文
 */
const read = (path: string): string => normalized(readFileSync(join(ROOT, path), "utf8"));

/**
 * 读取 Implement 模板
 * @returns 模板正文
 */
const template = (): string => read("skills/implement/SKILL.md.tmpl");

/**
 * 读取 Claude Implement 产物
 * @returns 产物正文
 */
const claude = (): string => read("skills/implement/SKILL.md");

/**
 * 构建 Codex Implement 产物
 * @returns 产物正文
 */
const codex = (): string => {
    const generated = buildExternalSkill(
        getHostConfig("codex"),
        "implement",
        TEMPLATE_PATH,
        ROOT,
    );
    return normalized(generated.files.find((file) => file.rel.endsWith("/SKILL.md"))!.content);
};

describe("implement to tdd wiring", () => {
    test("templates and Claude output load TDD before implementation", () => {
        const instruction = "Read `${PARAX_ROOT}/skills/tdd/SKILL.md` before writing the first test";
        for (const body of [template(), claude()]) {
            expect(body).toContain(instruction);
            expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Then build:"));
        }
    });

    test("Codex output rewrites the TDD path to the prefixed global Skill", () => {
        const instruction = "Read `${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-tdd/SKILL.md` before writing the first test";
        const body = codex();
        expect(body).toContain(instruction);
        expect(body.indexOf(instruction)).toBeLessThan(body.indexOf("Then build:"));
        expect(body).not.toContain("${PARAX_ROOT}/skills/tdd/SKILL.md");
    });

    test("templates and both host outputs audit loaded checklists before completion", () => {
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
