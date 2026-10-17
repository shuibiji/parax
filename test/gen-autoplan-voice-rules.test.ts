/**
 * @fileoverview 验证 Autoplan 复核片段的宿主分支与参数边界
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";

const ctx: BuildContext = {skillName: "autoplan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin"};
const fragments = ["setup", "plan-review", "eng-review", "classification", "phase-order",
    "user-challenge-trigger", "eng-architecture-override", "outside-skip", "verification",
    "final-summary", "audit", "important-gates"];

describe("Autoplan voice fragments", () => {
    for (const hostName of ["claude", "codex"]) {
        test.each(fragments)(`${hostName} renders %s`, (fragment) => {
            const output = genAutoplanVoiceRules({...ctx, hostName}, fragment);
            expect(output.length).toBeGreaterThan(0);
            expect(output).not.toContain("undefined");
        });
        test.each([undefined, "", "unknown", "constructor", "__proto__"])(
            `${hostName} rejects fragment %s`, (fragment) => {
                expect(() => genAutoplanVoiceRules({...ctx, hostName}, fragment)).toThrow();
            },
        );
    }
    test.each(["claude", "codex"])("%s preserves four phases and one final business gate", (hostName) => {
        const own = {...ctx, hostName};
        const order = genAutoplanVoiceRules(own, "phase-order");
        expect(order.indexOf("plan-case-review")).toBeGreaterThan(order.indexOf("plan-design-review"));
        expect(order.indexOf("plan-eng-review")).toBeGreaterThan(order.indexOf("plan-case-review"));
        expect(genAutoplanVoiceRules(own, "verification")).toContain("CASE");
        expect(genAutoplanVoiceRules(own, "final-summary")).toContain("plan-case-review");
        const gates = genAutoplanVoiceRules(own, "important-gates");
        expect(gates).toContain("One final business approval gate");
        expect(gates).toContain("public permissions");
        expect(gates).not.toContain("premise confirmation (Phase 1)");
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain("before the eleven checks");
        expect(genAutoplanVoiceRules(own, "eng-review")).toContain("before Architecture");
        const setup = genAutoplanVoiceRules(own, "setup");
        expect(setup).toContain("after actual CASE preparation, save checks, and counter-evidence");
        expect(setup).toContain("before the complete behavioral primary review");
        expect(setup).toContain("not invented primary conclusions");
        expect(setup).toContain("Do not add a Case fragment or another review round");
    });

    test("a single outside concern never authorizes a direction change", () => {
        expect(genAutoplanVoiceRules(ctx, "classification")).toContain("any proposed change");
        expect(genAutoplanVoiceRules(ctx, "user-challenge-trigger")).toContain("only one usable voice");
        expect(genAutoplanVoiceRules(ctx, "eng-architecture-override")).toContain("even from one voice");
        expect(genAutoplanVoiceRules(ctx, "final-summary")).toContain("actual sources");
    });

    test("uses Claude when the host is omitted", () => {
        for (const fragment of fragments) {
            expect(genAutoplanVoiceRules(ctx, fragment))
                .toBe(genAutoplanVoiceRules({...ctx, hostName: "claude"}, fragment));
        }
    });
    test("Codex reports unavailable voices through the parent transaction", () => {
        const audit = genAutoplanVoiceRules({...ctx, hostName: "codex"}, "audit");
        expect(audit).toContain('source: "unavailable"');
        expect(audit).toContain("consensusConfirmed: 0");
        expect(audit).toContain("write-autoplan");
        expect(audit).toContain("Do not publish separate voice rows");
    });
});
