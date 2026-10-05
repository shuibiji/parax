/**
 * @fileoverview 验证先看已有做法、找反证、探索需授权的规则
 */
import {describe, expect, test} from "bun:test";

import {genAiIsADumbass} from "../scripts/resolvers/preamble/gen-ai-is-a-dumbass.ts";

describe("genAiIsADumbass", () => {
    test("starts from existing approaches and counter-evidence", () => {
        const output = genAiIsADumbass();
        expect(output.startsWith("## AI Knows a Lot. It Is Still a Dumbass.")).toBe(true);
        expect(output).toContain("ParaX must not begin by asking AI to invent a solution and then build it.");
        expect(output).toContain("Then search for evidence that could prove the proposed approach wrong.");
        expect(output).toContain("Explore only\nwhen the user explicitly authorizes experimentation.");
        expect(output).toContain("never present a plausible recombination as a mature solution.");
    });
});
