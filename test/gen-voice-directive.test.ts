/**
 * @fileoverview 验证两个前言等级的语气规则
 */
import {describe, expect, test} from "bun:test";

import {genVoiceDirective} from "../scripts/resolvers/preamble/gen-voice-directive.ts";

describe("genVoiceDirective", () => {
    test("tier one is the short version without examples", () => {
        const output = genVoiceDirective(1);
        expect(output).toContain("Direct and concrete.");
        expect(output).not.toContain("Good: ");
    });

    test("tier two lists the rules with good and bad examples", () => {
        const output = genVoiceDirective(2);
        expect(output).toContain("- Lead with the point.");
        expect(output).toContain("Good: \"auth.ts:47 returns undefined");
        expect(output).toContain("Bad: \"I've identified a potential issue");
    });

    test("both tiers keep the user as the decider and allow accurate wording", () => {
        for (const tier of [1, 2]) {
            const output = genVoiceDirective(tier);
            expect(output).toContain("Cross-model agreement is a recommendation, not a decision.");
            expect(output).toContain("Do not avoid an accurate");
        }
    });
});
