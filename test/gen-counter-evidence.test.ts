/**
 * @fileoverview 验证各消费方的反证范围、隐私边界和失败处理
 */
import {describe, expect, test} from "bun:test";
import {genCounterEvidence} from "../scripts/resolvers/gen-counter-evidence.ts";
import type {BuildContext} from "../scripts/resolvers";

const ctx: BuildContext = {skillName: "", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};

describe("counter-evidence generator", () => {
    test.each(["plan-review", "plan-case-review", "implement", "review"])(
        "keeps privacy and evidence boundaries for %s", (skillName) => {
            const output = genCounterEvidence({...ctx, skillName});
            expect(output).toContain("Privacy gate (ask first)");
            expect(output).toContain("Run BEFORE the second-opinion step");
            expect(output).toContain("Never state that no precedent EXISTS");
            expect(output).toContain("counter-evidence unavailable");
            expect(output).toContain("[Layer 1]");
            expect(output).toContain("[Layer 2]");
            expect(output).toContain("[Layer 3]");
        },
    );
    test("engineering searches without an extra permission question", () => {
        const output = genCounterEvidence({...ctx, skillName: "plan-eng-review"});
        expect(output).not.toContain("Privacy gate (ask first)");
        expect(output).toContain("generalized terms only");
        expect(output).toContain("orchestrating workflow");
        expect(output).toContain("counter-evidence unavailable");
        for (const text of ["Three targeted searches", "**built-in**", "**current best practice**", "**footguns**"]) {
            expect(output).toContain(text);
        }
    });
    test("pairs unresolved evidence only for planning reviews", () => {
        for (const skillName of ["plan-review", "plan-eng-review", "plan-case-review", "implement", "review"]) {
            expect(genCounterEvidence({...ctx, skillName}).includes("ask one AskUserQuestion"))
                .toBe(["plan-review", "plan-eng-review"].includes(skillName));
        }
    });
    test("returns no prose for other consumers", () => {
        expect(genCounterEvidence({...ctx, skillName: "ship"})).toBe("");
    });
});
