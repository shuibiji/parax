/**
 * @fileoverview 验证浏览器能力检查的两种结果
 */
import {describe, expect, test} from "bun:test";

import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

const OUTPUT = genBrowserCapabilityProbe();

describe("genBrowserCapabilityProbe", () => {
    test("continues once without repeating the probe when available", () => {
        expect(OUTPUT).toContain("bun ${PARAX_ROOT}/bin/parax-browser.ts status");
        expect(OUTPUT).toContain("When it is `true`, continue and do not repeat the probe during the\nsame run.");
    });

    test("stops without a substitute when unavailable", () => {
        expect(OUTPUT).toContain("Report `BLOCKED` with the returned `reason`");
        expect(OUTPUT).toContain("tell the user to run `parax setup`");
        expect(OUTPUT).toContain("must not be replaced with ad-hoc Playwright.");
    });
});
