/**
 * @fileoverview 验证评审发现的置信度档位、引用要求和格式
 */
import {describe, expect, test} from "bun:test";

import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";

const OUTPUT = genConfidenceCalibration();

describe("genConfidenceCalibration", () => {
    test("maps each score band to a display rule", () => {
        const rows = OUTPUT.split("\n").filter((line) => /^\|\s*\d/.test(line));
        expect(rows).toEqual([
            "| 9-10  | Verified by reading the specific code. Concrete bug demonstrated. | Show normally |",
            "| 7-8   | High confidence pattern match. Very likely correct. | Show normally |",
            '| 5-6   | Moderate. Could be a false positive. | Show with caveat: "Medium confidence, verify this is actually an issue" |',
            "| 3-4   | Low confidence. The pattern is suspicious but may well be fine. | Suppress from main report. Include in appendix only. |",
            "| 1-2   | Speculation. | Only report if severity would be P0. |",
        ]);
    });

    test("sets unquoted findings to 4 and puts them in the appendix", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4 (suppressed from main report, goes to appendix only).");
    });

    test("quotes the construct behind framework-generated symbols", () => {
        expect(OUTPUT).toContain("quote the meta-construct");
    });

    test("uses the evidence to assess each potential false positive", () => {
        expect(OUTPUT).toContain("Use the source to decide whether the reported problem applies:");
        expect(OUTPUT).toContain(`| "field doesn't exist on model" | Quote the model definition or framework declaration that would supply the field. Does it define the field? |`);
        expect(OUTPUT).toContain(`| "dict.get() might be None" | Quote the dictionary initialization. Check the key and default at the lookup. |`);
        expect(OUTPUT).toContain(`| "save() might lose fields" | Quote the ORM signature or model definition and check which fields this call saves. |`);
        expect(OUTPUT).toContain(`| "update_fields might miss X" | Quote the field set used for this update and check whether it includes X. |`);
    });

    test("directs confirmed low-confidence findings to the existing learning step", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If the user confirms that a finding you reported with a score below 7 is real, use the existing learning step at wrap-up to decide whether the pattern is worth recording.");
    });

    test("shows the source quote with each example finding", () => {
        expect(OUTPUT).toContain("`[SEVERITY] (confidence: N/10) <source:line> — description`");
        expect(OUTPUT).toContain("`[P1] (confidence: 9/10) src/billing/units.ts:12 — One dollar converts to ten cents.`\n> `const dollarsToCents = (dollars: number) => dollars * 10;`");
        expect(OUTPUT).toContain('`[HIGH] (confidence: 8/10) plan.md:Premises L3 — The plan assumes every client uses v2 without measuring client versions.`\n> "We have not measured client versions. We assume every client uses v2."');
    });
});
