/**
 * @fileoverview 验证两个等级的语气规则和二级的收尾规则
 */
import {describe, expect, test} from "bun:test";

import {genVoiceDirective} from "../scripts/resolvers/preamble/gen-voice-directive.ts";

const TIER1 = genVoiceDirective(1);
const TIER2 = genVoiceDirective(2);
// 两个等级换成单个空格后的文字
const FLAT1 = TIER1.replace(/\s+/g, " ");
const FLAT2 = TIER2.replace(/\s+/g, " ");

describe("genVoiceDirective", () => {
    test("tier one is the short version without examples or closer", () => {
        expect(TIER1).toContain("Direct and concrete.");
        expect(FLAT1).toContain("name the file, function, command, and user-visible impact when relevant. Lead with the point and leave out filler.");
        expect(FLAT1).toContain("Match the wording and tone to the user, audience, purpose, and situation. Do not use a corporate or academic tone.");
        expect(FLAT1).toContain("Short paragraphs. End with what to do.");
        expect(TIER1).not.toContain("Good:");
        expect(TIER1).not.toContain("Bounded closer");
    });

    test("tier two lists the rules with good and bad examples", () => {
        expect(TIER2).toContain("- Lead with the point. Say what it does, why it matters, and what changes for the people affected.");
        expect(TIER2).toContain("- Be concrete. Name files, functions, line numbers, commands, outputs, evals, and real numbers.");
        expect(TIER2).toContain("- Tie technical choices to user outcomes");
        expect(TIER2).toContain("- Be direct about quality.");
        expect(FLAT2).toContain("When writing for developers, use familiar technical terms. For other readers, use language they know.");
        expect(FLAT2).toContain("Do not use a corporate, academic, or PR tone. Cut hype");
        expect(FLAT2).toContain("- Match the wording and tone to the user, audience, purpose, and situation.");
        expect(TIER2).toContain("Good: \"auth.ts:47 returns undefined");
        expect(TIER2).toContain("Bad: \"I've identified a potential issue");
    });

    test("tier two keeps the closer to a few lines with its own good and bad examples", () => {
        expect(FLAT2).toContain("**Bounded closer.** Deliver the requested work in full. Keep any extra closing note to a few short lines: what changed, what was skipped, and what to watch.");
        expect(FLAT2).toContain("Do not restate every change or add design notes nobody asked for.");
        expect(TIER2).toContain("If the explanation outgrows the change, cut the explanation.");
        expect(TIER2).toContain("Good closer: \"Renamed the flag in 3 files");
        expect(TIER2).toContain("Bad closer: a tour of every edit");
    });

    test("the closer does not limit question briefs, status blocks, requested explanations or mandated reports", () => {
        expect(FLAT2).toContain("Give the full decision brief when the question format calls for one. Write completion-status blocks, explanations the user explicitly asks for, and reports the skill requires in full as well.");
    });

    test("both tiers keep the user as the decider and ban em dashes and AI vocabulary", () => {
        for (const output of [TIER1, TIER2]) {
            expect(output).toMatch(/^## Voice\n/);
            expect(output).toContain("Cross-model agreement is a recommendation, not a decision. The user decides.");
        }
        expect(FLAT1).toContain("No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted.");
        expect(FLAT2).toContain("- No em dashes. No AI vocabulary: delve, crucial, robust, comprehensive, nuanced, multifaceted, furthermore, moreover, additionally, pivotal, landscape, tapestry, underscore, foster, showcase, intricate, vibrant, fundamental, significant.");
    });
});
