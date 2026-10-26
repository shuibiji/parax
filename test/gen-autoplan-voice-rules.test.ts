/**
 * @fileoverview 验证 Autoplan 复核片段的宿主分支与参数边界
 */
import {describe, expect, test} from "bun:test";
import type {BuildContext} from "../scripts/resolvers";
import {genAutoplanVoiceRules} from "../scripts/resolvers/gen-autoplan-voice-rules.ts";
import {genPlanningVoicePass, genPlanningVoicePreflight} from "../scripts/resolvers/gen-planning-voice-protocol.ts";

const ctx: BuildContext = {skillName: "autoplan", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin", explainLevel: "default"};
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
        const gates = genAutoplanVoiceRules(own, "important-gates").replace(/\s+/g, " ");
        expect(gates).toContain("One final business approval gate");
        expect(gates).toContain("retain disputed premises and every User Challenge for the final gate");
        expect(gates).toContain("Every other question raised by a loaded Skill follows the three-way classification; approving a design image is a Taste decision, auto-decided and shown at the final gate.");
        expect(gates).not.toContain("premise confirmation (Phase 1)");
        expect(genAutoplanVoiceRules(own, "verification").replace(/\s+/g, " ")).toContain("the approval is a Taste decision shown at the final gate");
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain("before the eleven checks");
        expect(genAutoplanVoiceRules(own, "eng-review")).toContain("before Architecture");
        const setup = genAutoplanVoiceRules(own, "setup");
        expect(setup).toContain("after actual CASE preparation, save checks, and counter-evidence");
        expect(setup).toContain("before the complete behavioral primary review");
        expect(setup).toContain("not invented primary conclusions");
        expect(setup).toContain("Keep the existing host downgrade and full primary review.");
    });

    test.each(["claude", "codex"])("%s planning fragments reuse the shared review protocol", (hostName) => {
        const own = {...ctx, hostName};
        expect(genAutoplanVoiceRules(own, "setup")).toContain(genPlanningVoicePreflight(own));
        expect(genAutoplanVoiceRules(own, "plan-review")).toContain(genPlanningVoicePass(own, "plan-review"));
        expect(genAutoplanVoiceRules(own, "eng-review")).toContain(genPlanningVoicePass(own, "plan-eng-review"));
    });

    test("Claude needs both voices for a User Challenge and treats a one-voice direction change as Taste", () => {
        /**
         * 生成 Claude 宿主的指定片段，并把连续空白换成一个空格
         * @param fragment 片段名称
         */
        const flat = (fragment: string): string => genAutoplanVoiceRules(ctx, fragment).replace(/\s+/g, " ");
        expect(flat("classification")).toContain("that meets the user-challenge trigger: both voices recommend it. A change raised by only one voice is a Taste decision instead.");
        expect(flat("user-challenge-trigger")).toBe("when both voices recommend changing the user's stated direction; a change raised by only one voice is handled as a Taste decision.");
        expect(flat("eng-architecture-override")).toContain("a change to the user's stated direction raised by both voices → USER CHALLENGE; raised by only one voice → TASTE.");
        for (const fragment of ["plan-review", "eng-review"]) {
            expect(flat(fragment)).toContain("then build the consensus table only after both have returned");
            expect(flat(fragment)).toContain("With one usable outside voice, consensus is N/A and both counts are zero.");
            expect(flat(fragment)).toContain("When both voices recommend changing the user's stated direction → USER CHALLENGE, never auto-decided.");
            expect(flat(fragment)).toContain("A direction change raised by only one voice is a Taste decision: the user's original direction stays the default and the change is shown at the final gate.");
        }
        expect(flat("outside-skip")).toContain("plan-design-review and plan-case-review keep their own existing review paths");
        expect(flat("final-summary")).toContain("actual sources");
        for (const [phase, total] of [["plan-review", 5], ["plan-eng-review", 6]] as const) {
            expect(flat("final-summary")).toContain(`- ${phase}: <summary> · Voices: Codex <summary>, Claude subagent <summary>, source <actual source> · consensus <X/${total} confirmed, or N/A for one voice>`);
        }
    });

    test("Codex treats a single-host direction change as Taste", () => {
        /**
         * 生成 Codex 宿主的指定片段，并把连续空白换成一个空格
         * @param fragment 片段名称
         */
        const flat = (fragment: string): string => genAutoplanVoiceRules({...ctx, hostName: "codex"}, fragment).replace(/\s+/g, " ");
        expect(flat("classification")).toContain("its recommendation to change the user's direction does not meet the trigger and is a Taste decision instead.");
        expect(flat("user-challenge-trigger")).toContain("this host has only the single-host review, so its recommendation to change direction is handled as a Taste decision.");
        expect(flat("eng-architecture-override")).toContain("a host-only recommendation that changes the user's stated direction → TASTE");
        expect(flat("plan-review")).toContain("A single-host recommendation that changes the user's stated premise, scope, or approach is a Taste decision");
        expect(flat("eng-review")).toContain("A single-host recommendation that changes the user's stated direction is a Taste decision");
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
        expect(audit).toContain("consensusDisagree: 0");
        expect(audit).toContain("write-autoplan");
        expect(audit).toContain("Do not publish separate voice rows");
    });
});
