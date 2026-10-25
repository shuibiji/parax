/**
 * @fileoverview 验证评审发现的置信度档位、引用要求和格式
 */
import {describe, expect, test} from "bun:test";

import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";

const OUTPUT = genConfidenceCalibration();

describe("genConfidenceCalibration", () => {
    test("maps each score band to a display rule", () => {
        expect(OUTPUT).toContain("| 9-10  | Verified by reading the specific code. Concrete bug demonstrated. | Show normally |");
        expect(OUTPUT).toContain("| 7-8   | High confidence pattern match. Very likely correct. | Show normally |");
        expect(OUTPUT).toContain('| 5-6   | Moderate. Could be a false positive. | Show with caveat: "Medium confidence, verify this is actually an issue" |');
        expect(OUTPUT).toContain("| 3-4   | Low confidence. The pattern is suspicious but may well be fine. | Suppress from main report. Include in appendix only. |");
        expect(OUTPUT).toContain("| 1-2   | Speculation. | Only report if severity would be P0. |");
    });

    test("forces unquoted findings down to four", () => {
        expect(OUTPUT).toContain("If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4");
    });

    test("quotes the construct behind framework-generated symbols", () => {
        expect(OUTPUT).toContain("quote the meta-construct");
    });

    test("names the evidence each known false-positive class must quote", () => {
        expect(OUTPUT).toContain("| \"field doesn't exist on model\" | Requires quoting the model class body or Meta;");
        expect(OUTPUT).toContain("| \"dict.get() might be None\" | Requires quoting the dict initialization |");
        expect(OUTPUT).toContain("| \"save() might lose fields\" | Requires quoting the ORM signature or model definition |");
        expect(OUTPUT).toContain("| \"update_fields might miss X\" | Requires quoting the field set;");
    });

    test("logs a confirmed low-confidence finding as a learning", () => {
        expect(OUTPUT.replace(/\s+/g, " ")).toContain("If you report a finding with confidence < 7 and the user confirms it IS a real issue, log the corrected pattern as a learning");
    });

    test("uses one finding format", () => {
        expect(OUTPUT).toContain("`[SEVERITY] (confidence: N/10) <source:line> — description`");
        expect(OUTPUT).toContain("`[P1] (confidence: 9/10) src/auth/login.ts:42 — SQL injection via string interpolation`");
        expect(OUTPUT).toContain("`[HIGH] (confidence: 8/10) plan.md:Premises L3 — unverified claim`");
    });
});
