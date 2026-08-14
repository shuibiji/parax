/**
 * @fileoverview 哪些现有业务流程会自动发现 checkpoint，以及公共提醒有没有真正接进产物。
 *
 * tier 只表示公共前言多少，不等于“流程可恢复”。因此这里逐项登记当前八条长流程；
 * 新增 QA、浏览器或设计评审时，必须显式加入生产登记表并自动进入本测试。
 *
 * Tier: gate · Cost: free · Method: generated-prose wiring + registry completeness.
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

const readSkill = (name: string): string =>
    readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");

describe("Context Recovery 业务接线", () => {
    test("当前八条长流程与生产登记表完全一致", () => {
        expect([...CONTEXT_RECOVERABLE_SKILLS].sort()).toEqual([...EXPECTED].sort());
        for (const skill of EXPECTED) expect(isContextRecoverable(skill)).toBe(true);
        expect(isContextRecoverable("context-save")).toBe(false);
    });

    test("八条长流程产物都有恢复检查和 context-save 出口", () => {
        for (const skill of EXPECTED) {
            const body = readSkill(skill);
            expect(body, `${skill} 缺 Context Recovery`).toContain("## Context Recovery (soft directive)");
            expect(body, `${skill} 缺 /context-save 出口`).toContain("Consider `/context-save`");
        }
    });

    test("非长流程的 tier-2 skill 不被 tier 值误接入", () => {
        for (const skill of ["codegraph", "codex", "plan-tune"]) {
            const body = readSkill(skill);
            expect(body, `${skill} 不应自动找 checkpoint`).not.toContain("## Context Recovery (soft directive)");
        }
    });

    test("save 和 restore 自己不递归提示恢复", () => {
        for (const skill of ["context-save", "context-restore"]) {
            const body = readSkill(skill);
            expect(body).not.toContain("## Context Recovery (soft directive)");
        }
    });
});
