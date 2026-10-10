/**
 * @fileoverview 验证长流程的上下文恢复登记和公共前言装配
 */
import {describe, expect, test} from "bun:test";
import {genPreamble} from "../scripts/resolvers/gen-preamble.ts";
import {
    CONTEXT_RECOVERABLE_SKILLS,
    isContextRecoverable,
} from "../scripts/resolvers/preamble/gen-context-recovery.ts";

const EXPECTED = [
    "autoplan",
    "implement",
    "plan",
    "plan-case-review",
    "plan-design-review",
    "plan-eng-review",
    "plan-review",
    "review",
    "ship",
] as const;

describe("Context Recovery wiring", () => {
    test("the production registry contains exactly the registered long-running workflows", () => {
        expect([...CONTEXT_RECOVERABLE_SKILLS].sort()).toEqual([...EXPECTED].sort());
        for (const skill of EXPECTED) {
            expect(isContextRecoverable(skill)).toBe(true);
        }
        expect(isContextRecoverable("context-save")).toBe(false);
    });

    test.each(["claude", "codex"])("assembles recovery for every long-running workflow on %s", (hostName) => {
        for (const skill of EXPECTED) {
            const body = genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", skill, undefined, hostName);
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
            const body = genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", skill);
            expect(body, `${skill} must not discover checkpoints automatically`)
                .not.toContain("## Context Recovery (soft directive)");
        }
    });

    test("context-save and context-restore do not recursively suggest recovery", () => {
        for (const skill of ["context-save", "context-restore"]) {
            const body = genPreamble(2, "${PARAX_ROOT}", "${PARAX_ROOT}/bin/", skill);
            expect(body).not.toContain("## Context Recovery (soft directive)");
        }
    });
});
