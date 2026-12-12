/**
 * @fileoverview 验证 Implement 在两种宿主产物中接入 TDD 和清单复查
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

    test("missing CASE preserves the earlier choice or uses classic TDD after engineering readiness", () => {
        for (const body of [claude(), codex()]) {
            const input = body.slice(body.indexOf("**Independent CASE**"), body.indexOf("**Design artifact handoff**"));
            expect(input).toContain("`null` means both CASE record and link are absent");
            expect(input).toContain("If the user already chose Case first, hand back");
            expect(input).toContain("with implementation authorized and engineering and other prerequisites satisfied, use classic TDD against the full Plan without asking");
            expect(input).toContain("no previous Case/TDD choice");
            expect(input).not.toContain("PLAN_SNAPSHOT.caseReport");
            expect(body).toContain("Independent Implement has no Autoplan or Case-clean prerequisite");
            expect(body).toContain("stop production writes and return to");
            expect(body).toContain("Only an observed failure for the expected missing behavior opens the inner");
            expect(body).toContain("Rerun the original acceptance test");
        }
    });

    test("an unreadable selected Shotgun PNG retains its path and original read error", () => {
        for (const body of [claude(), codex()]) {
            const start = body.indexOf("For an explicitly selected independent Shotgun PNG");
            const design = body.slice(start, body.indexOf("Neither path changes Plan approval", start));
            expect(design).toContain("report that exact PNG path and original read error");
            expect(design).toContain("stop only work relying on that image");
        }
    });

    test("planning handoffs use each host's actual entries", () => {
        for (const [body, prefix] of [[claude(), "/parax:"], [codex(), "$parax-"]] as const) {
            const steps = body.slice(body.indexOf("**Standalone:**"));
            for (const name of ["plan", "plan-review", "plan-eng-review", "plan-case-review"]) {
                expect(steps).toContain(`\`${prefix}${name}\``);
            }
            expect(steps).not.toMatch(/(?:^|[\s`])\/plan(?:-[a-z-]+)?\b/);
            expect(steps).not.toMatch(/(?:^|[\s`])\/parax-plan(?:-[a-z-]+)?(?=[\s`,;'’]|$)/);
        }
    });

    test("both hosts hand off to their Review entry", () => {
        expect(claude()).toContain("Hand off to `/parax:review`");
        expect(codex()).toContain("Hand off to `$parax-review`");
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
            expect(body).toContain("Inspect complete touched files for repeated literals");
            expect(body).toContain("Do not add speculative behavior or unsupported infrastructure");
            expect(body).toContain("A GREEN test suite does not replace this two-pass audit.");
        }
    });
});
