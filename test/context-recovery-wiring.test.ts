/**
 * @fileoverview 验证长流程的上下文恢复登记和产物接线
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
    "plan-design-review",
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
    test("the production registry contains exactly the registered long-running workflows", () => {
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
            expect(body, `${skill} must use the strict checkpoint list`)
                .toContain("bin/parax-context-checkpoint.ts list --all");
            expect(body, `${skill} must fail closed on an invalid candidate`)
                .toContain("do not treat it as an empty list");
            expect(body, `${skill} must not discover checkpoint files through shell`)
                .not.toContain("find \"$CONTEXT_DIR\"");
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
