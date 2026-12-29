/**
 * @fileoverview 验证 Implement 在三种宿主产物中接入 TDD 和清单复查
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {agySkillText, codexSkillPath} from "./helpers/generated-host-products.ts";

/**
 * 归一化产物空白
 * @param body 产物正文
 */
const normalized = (body: string): string => body.replace(/\s+/g, " ");

const claude = normalized(readFileSync(join(import.meta.dir, "../skills/implement/SKILL.md"), "utf8"));
const outputs = [
    [claude, "/parax:", "${PARAX_ROOT}/skills/tdd/SKILL.md"],
    [normalized(readFileSync(codexSkillPath("implement"), "utf8")), "$parax-", "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-tdd/SKILL.md"],
    [normalized(agySkillText("implement")), "/parax-", "${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}/parax-tdd/SKILL.md"],
] as const;

describe("implement to tdd wiring", () => {
    for (const [body, prefix, path] of outputs) {
        test(`${prefix}implement reads all TDD rules before editing and audits checklists before exit`, () => {
            const instruction = `Read \`${path}\` in full before the first implementation change`;
            const build = body.indexOf("Then build:");
            const audit = body.indexOf("**Before the implementation is complete:** re-read each loaded checklist");
            expect(body.indexOf(instruction)).toBeGreaterThan(-1);
            expect(body.indexOf(instruction)).toBeLessThan(build);
            expect(audit).toBeGreaterThan(build);
            expect(audit).toBeLessThan(body.indexOf("## Step 3 — Exit"));
            if (prefix !== "/parax:") {
                expect(body).not.toContain("${PARAX_ROOT}/skills/tdd/SKILL.md");
            }
        });

        test(`${prefix}implement uses the host's planning and review entries`, () => {
            const start = body.indexOf("**Standalone:**");
            expect(start).toBeGreaterThan(-1);
            const steps = body.slice(start);
            for (const name of ["plan", "plan-review", "plan-eng-review", "plan-case-review"]) {
                expect(steps).toContain(`\`${prefix}${name}\``);
            }
            expect(steps).not.toMatch(/(?:^|[\s`])\/plan(?:-[a-z-]+)?\b/);
            if (prefix !== "/parax-") {
                expect(steps).not.toMatch(/(?:^|[\s`])\/parax-plan(?:-[a-z-]+)?(?=[\s`,;'’]|$)/);
            }
            expect(body).toContain(`Hand off to \`${prefix}review\``);
        });
    }

    test("CASE evidence is independent and a behavior failure opens the inner cycle", () => {
        expect(claude).not.toContain("PLAN_SNAPSHOT.caseReport");
        expect(claude).toContain("stop production writes and return to");
        expect(claude).toContain("Only an observed failure for the expected missing behavior opens the inner");
        expect(claude).toContain("Rerun the original acceptance test");
    });

    test("an unreadable selected Shotgun PNG retains its path and original read error", () => {
        const start = claude.indexOf("For an explicitly selected independent Shotgun PNG");
        const end = claude.indexOf("Neither path changes Plan approval", start);
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const design = claude.slice(start, end);
        expect(design).toContain("report that exact PNG path and original read error");
        expect(design).toContain("stop only work relying on that image");
    });
});
