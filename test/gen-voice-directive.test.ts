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
        expect(FLAT1).toContain("In engineering work, name the file and line, function, command, actual output, and user-visible impact when relevant.");
        expect(FLAT1).toContain("Match the wording and tone to the user, audience, purpose, and situation.");
        expect(FLAT1).toContain("Paraphrase naturally in the target language without changing the meaning, stance, or tone.");
        expect(FLAT1).toContain("Avoid corporate or academic language");
        expect(FLAT1).toContain("Short paragraphs. End with what to do.");
        expect(TIER1).not.toContain("Good:");
        expect(TIER1).not.toContain("Bounded closer");
    });

    test("tier two lists the rules with good and bad examples", () => {
        expect(TIER2).toContain("Say what it does and why it matters.");
        expect(TIER2).toContain("- If the user asks for a short answer or no explanation, keep this reply brief and still give the answer and any necessary results.");
        expect(FLAT2).toContain("- Cite the files, functions, and line numbers behind an engineering conclusion. When reporting a check, give the command you ran and its actual output, including any relevant eval results or measurements.");
        expect(TIER2).toContain("- Tie technical choices to user outcomes");
        expect(TIER2).toContain("- Be direct about quality. Bugs matter. Edge cases matter.\n");
        expect(FLAT2).toContain("When writing for developers, use familiar technical terms. For other readers, use language they know.");
        expect(FLAT2).toContain("Do not use a corporate, academic, or PR tone. Cut hype");
        expect(FLAT2).toContain("fits the user, audience, purpose, and situation.");
        expect(FLAT2).toContain("express the whole thought naturally in the target language. Preserve the meaning, stance, and tone.");
        expect(TIER2).toContain("Use short paragraphs. End with the next step.");
        expect(TIER2).toContain("Good: \"auth.ts:47 returns undefined");
        expect(TIER2).toContain("Bad: \"I've identified a potential issue");
    });

    test("tier two keeps the closer to a few lines with its own good and bad examples", () => {
        expect(FLAT2).toContain("**Bounded closer.** Deliver the requested work in full. Keep any extra closing note to a few short lines: what changed, what was skipped, and what to watch.");
        expect(FLAT2).toContain("Do not restate every change or add design notes nobody asked for.");
        expect(TIER2).toContain("If the explanation outgrows the change, cut the explanation.");
        expect(TIER2).toContain("Good closer: \"Renamed the flag in 3 files and regenerated docs. Skipped the CLI alias (no callers); watch the Windows job.\"");
        expect(TIER2).toContain("Bad closer: a tour of every edit");
    });

    test("the closer does not limit question briefs, status blocks, requested explanations or mandated reports", () => {
        expect(FLAT2).toContain("Give the full decision brief when the question format calls for one. Write completion-status blocks, explanations the user explicitly asks for, and reports the skill requires in full as well.");
    });

    test("both tiers give a direct answer, distinguish evidence from inference, and preserve verbatim text", () => {
        for (const output of [FLAT1, FLAT2]) {
            expect(output).toContain("Answer the user's question in the first sentence. Skip stock disclaimers.");
            expect(output).toContain("State facts plainly. Label inferences and cite the evidence");
            expect(output).toContain("Say what's unknown, what's missing, and where to check.");
            expect(output).toContain("Keep code, paths, fixed tokens, quotes, and text requested verbatim unchanged.");
        }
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
