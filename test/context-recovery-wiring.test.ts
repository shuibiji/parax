/**
 * @fileoverview 验证长流程的上下文恢复登记和产物接线
 *
 * Tier: gate. Cost: free. Method: generated-prose wiring and registry completeness.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {
    CONTEXT_RECOVERABLE_SKILLS,
    isContextRecoverable,
} from "../scripts/resolvers/preamble/gen-context-recovery.ts";

const ROOT = join(import.meta.dir, "..");
const EXPECTED = [
    "autoplan",
    "implement",
    "plan",
    "plan-case",
    "plan-eng-review",
    "plan-review",
    "review",
    "ship",
] as const;

/**
 * 读取生成后的 Skill 产物
 * @param name Skill 名称
 * @returns Skill 产物正文
 */
function readSkill(name: string): string {
    return readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");
}

describe("Context Recovery wiring", () => {
    test("the production registry contains exactly the eight long-running workflows", () => {
        expect([...CONTEXT_RECOVERABLE_SKILLS].sort()).toEqual([...EXPECTED].sort());
        for (const skill of EXPECTED) {
            expect(isContextRecoverable(skill)).toBe(true);
        }
        expect(isContextRecoverable("context-save")).toBe(false);
    });

    test("every long-running workflow includes recovery discovery and a context-save exit", () => {
        for (const skill of EXPECTED) {
            const body = readSkill(skill);
            expect(body, `${skill} is missing Context Recovery`)
                .toContain("## Context Recovery (soft directive)");
            expect(body, `${skill} is missing the /context-save exit`)
                .toContain("Consider `/context-save`");
        }
    });

    test("tier-two Skills outside the registry do not inherit recovery behavior", () => {
        for (const skill of ["codegraph", "codex", "plan-tune"]) {
            const body = readSkill(skill);
            expect(body, `${skill} must not discover checkpoints automatically`)
                .not.toContain("## Context Recovery (soft directive)");
        }
    });

    test("context-save and context-restore do not recursively suggest recovery", () => {
        for (const skill of ["context-save", "context-restore"]) {
            const body = readSkill(skill);
            expect(body).not.toContain("## Context Recovery (soft directive)");
        }
    });
});
