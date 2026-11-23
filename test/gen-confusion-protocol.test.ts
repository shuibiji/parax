/**
 * @fileoverview 验证重大歧义先停下询问的规则
 */
import {describe, expect, test} from "bun:test";

import {genConfusionProtocol} from "../scripts/resolvers/preamble/gen-confusion-protocol.ts";

const OUTPUT = genConfusionProtocol("default");

describe("genConfusionProtocol", () => {
    test("stops on the four kinds of high-stakes ambiguity with two or three options", () => {
        expect(OUTPUT).toContain("## Confusion Protocol");
        expect(OUTPUT).toContain("For high-stakes ambiguity (architecture, data model, destructive scope, missing context), STOP.");
        expect(OUTPUT).toContain("Name it in one sentence, present 2-3 options with tradeoffs, and ask.");
    });

    test("does not apply to routine changes", () => {
        expect(OUTPUT).toContain("Do not use for routine coding or obvious changes.");
    });

    test("returns an empty string in terse mode", () => {
        expect(genConfusionProtocol("terse")).toBe("");
    });
});
