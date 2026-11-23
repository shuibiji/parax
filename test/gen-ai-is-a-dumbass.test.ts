/**
 * @fileoverview 验证“AI 只是待验证的提议”一节的调查、采用和探索条件
 */
import {describe, expect, test} from "bun:test";

import {genAiIsADumbass} from "../scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts";

const OUTPUT = genAiIsADumbass().replace(/\s+/g, " ");

describe("genAiIsADumbass", () => {
    test("reuses a verified approach directly and looks for counter-evidence for an unverified proposal", () => {
        expect(OUTPUT).toMatch(/already been verified for this use[^.]*reuse it directly/i);
        expect(OUTPUT).toMatch(/for a proposal that still needs verification, start with the current code[^.]*approaches that already exist[^.]*real world/i);
        expect(OUTPUT).toMatch(/what they solve[^.]*why they work[^.]*how they are implemented[^.]*conditions they require[^.]*whether those conditions hold here/i);
        expect(OUTPUT).toMatch(/then (?:search|look) for evidence[^.]*prove the proposed approach wrong/i);
        expect(OUTPUT).toMatch(/fully implement the proposal only if[^.]*verified basis[^.]*evidence shows it can work here[^.]*and it still holds up after that search/i);
    });

    test("does not adopt an approach that does not fit, lacks feasibility evidence or is overturned", () => {
        expect(OUTPUT).toMatch(/do not adopt[^.]*does not fit the current conditions, lacks evidence of feasibility,? or is overturned by counter-evidence/i);
        expect(OUTPUT).toMatch(/when the evidence is insufficient[^.]*say what is missing/i);
    });

    test("presents a clear choice or asks the user to choose, and implements only within scope", () => {
        expect(OUTPUT).toMatch(/when the evidence points to one qualifying approach, present it/i);
        expect(OUTPUT).toMatch(/if several approaches meet the adoption criteria and the available evidence is still insufficient to choose among them[^.]*each approach's conditions and risks[^.]*let the user decide/i);
        expect(OUTPUT).toMatch(/if implementation is in scope, fully implement the selected approach/i);
    });

    test("explores only with the user's authorization and labels it as exploration", () => {
        expect(OUTPUT).toMatch(/if no sufficiently similar and validated basis exists[^.]*say so/i);
        expect(OUTPUT).toContain("Explore only when the user explicitly authorizes experimentation");
        expect(OUTPUT).toMatch(/label that work as exploration[^.]*test it[^.]*never present[^.]*as a mature solution/i);
    });
});
