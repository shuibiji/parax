/**
 * @fileoverview 验证工具选择的三层顺序和预授权含义
 */
import {describe, expect, test} from "bun:test";

import {genToolSelection} from "../scripts/resolvers/preamble/gen-tool-selection.ts";

describe("genToolSelection", () => {
    test("orders the three layers and lets suitability win", () => {
        const output = genToolSelection();
        const integrated = output.indexOf("1. When a suitable ParaX-integrated third-party capability is available, use it.");
        const connected = output.indexOf("2. Otherwise, when another suitable third-party capability connected by the user");
        const native = output.indexOf("3. Otherwise, fall back to the agent's native capabilities.");
        expect(integrated).toBeGreaterThan(-1);
        expect(connected).toBeGreaterThan(integrated);
        expect(native).toBeGreaterThan(connected);
        expect(output).toContain("Suitability comes before priority.");
        expect(output).toContain("Reassess the choice at each step");
    });

    test("treats frontmatter tools as preauthorization only", () => {
        expect(genToolSelection()).toContain("Preauthorization\ndoes not make it suitable or make unlisted capabilities unavailable.");
    });
});
