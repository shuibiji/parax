/**
 * @fileoverview 验证评审发现的置信度档位、引用要求和格式
 */
import {describe, expect, test} from "bun:test";

import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";

const OUTPUT = genConfidenceCalibration();

describe("genConfidenceCalibration", () => {
    test("maps each score band to a display rule", () => {
        expect(OUTPUT).toContain("| 9-10  | Verified by reading the specific code. Concrete bug demonstrated. | Show normally |");
        expect(OUTPUT).toContain("| 3-4   | Low confidence. The pattern is suspicious but may well be fine. | Suppress from main report. Include in appendix only. |");
        expect(OUTPUT).toContain("| 1-2   | Speculation. | Only report if severity would be P0. |");
    });

    test("forces unquoted findings down to four", () => {
        expect(OUTPUT).toContain("If you cannot quote the motivating line(s), the finding is unverified. Force its confidence to 4");
    });

    test("quotes the construct behind framework-generated symbols", () => {
        expect(OUTPUT).toContain("quote the meta-construct");
    });

    test("logs a confirmed low-confidence finding as a learning", () => {
        expect(OUTPUT).toContain("log the corrected pattern as a learning");
    });

    test("uses one finding format", () => {
        expect(OUTPUT).toContain("`[SEVERITY] (confidence: N/10) <source:line> — description`");
    });
});
