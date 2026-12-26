/**
 * @fileoverview 验证评审发现的置信度档位、引用要求和格式
 */
import {describe, expect, test} from "bun:test";

import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";

const OUTPUT = genConfidenceCalibration();

describe("genConfidenceCalibration", () => {
    test("maps each score band to a display rule", () => {
        const rows = OUTPUT.split("\n")
            .filter((line) => /^\|\s*\d/.test(line))
            .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
        expect(rows).toEqual([
            ["9-10", expect.stringContaining("code or plan text directly demonstrates the issue"), "Show normally"],
            ["7-8", expect.stringContaining("High confidence pattern match"), "Show normally"],
            ["5-6", expect.stringContaining("false positive"), expect.stringContaining("Show with caveat")],
            ["3-4", expect.stringContaining("Low confidence"), expect.stringContaining("Suppress from main report. Include in appendix only")],
            ["1-2", expect.stringContaining("Speculation"), expect.stringContaining("Only report if severity would be P0")],
        ]);
    });

    test("requires source quotes before reporting and sends unquoted findings to the appendix", () => {
        const text = OUTPUT.replace(/\s+/g, " ");
        expect(text).toMatch(/Before any finding is promoted to the report:.*?Quote the specific source line/);
        expect(text).toContain("file:line + verbatim code");
        expect(text).toContain("selected Plan reference + section + verbatim sentence (e.g. parax-plan://<slug>/<plan_key>:Premises L3)");
        expect(text).toContain("depends on several passages, quote each one");
        expect(text).toContain("race condition, quote both operations");
        expect(text).toContain("If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4 (suppressed from main report, goes to appendix only).");
    });

    test("quotes the construct behind framework-generated symbols", () => {
        for (const framework of ["Django", "Rails", "SQLAlchemy", "TypeORM", "Sequelize", "Prisma"]) {
            expect(OUTPUT).toContain(framework);
        }
        expect(OUTPUT).toMatch(/quote the meta-construct\s*\([^)]*the schema file\)/);
    });

    test("uses the evidence to assess each potential false positive", () => {
        expect(OUTPUT).toMatch(/"field doesn't exist on model"\s*\|[^|\n]*Quote the model definition or framework declaration[^|\n]*Does it define the field/);
        expect(OUTPUT).toMatch(/"dict\.get\(\) might be None"\s*\|[^|\n]*Quote the dictionary initialization[^|\n]*Check the key and default/);
        expect(OUTPUT).toMatch(/"save\(\) might lose fields"\s*\|[^|\n]*Quote the ORM signature or model definition[^|\n]*which fields this call saves/);
        expect(OUTPUT).toMatch(/"update_fields might miss X"\s*\|[^|\n]*Quote the field set[^|\n]*whether it includes X/);
    });

    test("directs confirmed low-confidence findings to the existing learning step", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If the user confirms that a finding you reported with a score below 7 is real, use the existing learning step at wrap-up to decide whether the pattern is worth recording.");
    });

    test("shows quoted findings and explains how to locate unquoted appendix entries", () => {
        expect(OUTPUT).toContain("`[SEVERITY] (confidence: N/10) <source:line> — description`");
        expect(OUTPUT).toMatch(/Code-review example:\n`\[[A-Z0-9]+\] \(confidence: (?:[1-9]|10)\/10\) \S+:\d+ — .+\n> .+\S/);
        expect(OUTPUT).toMatch(/Plan-review example:\n`\[[A-Z0-9]+\] \(confidence: 9\/10\) parax-plan:\/\/<slug>\/<plan_key>:(?!L?\d+(?:[-–]L?\d+)?[ \t]+—)\S[^\n—]* — .+\n> .+\S/);
        expect(OUTPUT).toMatch(/appendix entry without a quote[^\n]*include any known file, section, or line number[^\n]*Omit the location if none is known/);
    });
});
