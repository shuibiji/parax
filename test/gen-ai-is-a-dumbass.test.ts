/**
 * @fileoverview 验证“AI 只是待验证的提议”一节的调查、采用和探索条件
 */
import {describe, expect, test} from "bun:test";

import {genAiIsADumbass} from "../scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts";

const OUTPUT = genAiIsADumbass().replace(/\s+/g, " ");

describe("genAiIsADumbass", () => {
    test("starts from existing approaches and looks for counter-evidence", () => {
        expect(OUTPUT).toContain("Therefore, ParaX starts with the current code and with approaches that already exist in the real world. Establish what they solve, why they work, how they are implemented, what conditions they require, and whether those conditions hold here.");
        expect(OUTPUT).toContain("Then search for evidence that could prove the proposed approach wrong.");
        expect(OUTPUT).toContain("Fully implement only a solution that has a verified basis, has evidence that it can work here, and still holds up after that search.");
    });

    test("does not adopt an approach that does not fit, lacks feasibility evidence or is overturned", () => {
        expect(OUTPUT).toContain("Do not adopt an existing approach that does not fit the current conditions, lacks evidence of feasibility, or is overturned by counter-evidence; when the evidence is insufficient, say what is missing.");
    });

    test("leaves an unsettled choice to the user with each approach's conditions and risks", () => {
        expect(OUTPUT).toContain("When the available evidence cannot settle on one approach, lay out each approach's conditions and risks and let the user decide.");
    });

    test("explores only with the user's authorization and labels it as exploration", () => {
        expect(OUTPUT).toContain("If no sufficiently similar and validated basis exists, say so plainly.");
        expect(OUTPUT).toContain("Explore only when the user explicitly authorizes experimentation. Label that work as exploration, test it, and never present a plausible recombination as a mature solution.");
    });
});
