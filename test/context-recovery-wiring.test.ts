// * @fileoverview 验证长流程的上下文恢复接线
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

const readSkill = (name: string): string =>
    readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");

describe("context recovery wiring", () => {
    test("long-running workflows match the production registry", () => {
        expect([...CONTEXT_RECOVERABLE_SKILLS].sort()).toEqual([...EXPECTED].sort());
        for (const skill of EXPECTED) expect(isContextRecoverable(skill)).toBe(true);
        expect(isContextRecoverable("context-save")).toBe(false);
    });

    test("each long-running workflow checks recovery and exposes context-save", () => {
        for (const skill of EXPECTED) {
            const body = readSkill(skill);
            expect(body, `${skill} 缺 Context Recovery`).toContain("## Context Recovery (soft directive)");
            expect(body, `${skill} 缺 /context-save 出口`).toContain("Consider `/context-save`");
        }
    });

    test("unregistered tier-two Skills are not wired by tier alone", () => {
        for (const skill of ["codegraph", "codex", "plan-tune"]) {
            const body = readSkill(skill);
            expect(body, `${skill} 不应自动找 checkpoint`).not.toContain("## Context Recovery (soft directive)");
        }
    });

    test("save and restore do not recursively prompt for recovery", () => {
        for (const skill of ["context-save", "context-restore"]) {
            const body = readSkill(skill);
            expect(body).not.toContain("## Context Recovery (soft directive)");
        }
    });
});
