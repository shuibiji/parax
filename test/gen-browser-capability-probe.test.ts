/**
 * @fileoverview 验证浏览器可用性检查的可用、同意准备和两种调用方出口
 */
import {describe, expect, test} from "bun:test";

import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";

const REVIEW = genBrowserCapabilityProbe("design-review", "claude").replace(/\s+/g, " ");
const HTML = genBrowserCapabilityProbe("design-html", "codex").replace(/\s+/g, " ");

describe("genBrowserCapabilityProbe", () => {
    test("continues once without checking again when available", () => {
        expect(REVIEW).toContain("bun ${PARAX_ROOT}/bin/parax-browser.ts status");
        expect(REVIEW).toContain("When it is `true`, continue and do not check again during the same run.");
    });

    test("asks to prepare the browser with the existing setup command for this host, then checks once more", () => {
        expect(REVIEW).toContain("report the returned `reason` and ask whether to prepare browser automation now (recommended)");
        expect(REVIEW).toContain("parax setup --host claude --custom --with browser --quiet bun ${PARAX_ROOT}/bin/parax-browser.ts status");
        expect(HTML).toContain("parax setup --host codex --custom --with browser --quiet");
        expect(REVIEW).toContain("When it is now `true`, continue without checking again.");
    });

    test("Design Review stops while Design HTML continues without automatic viewport checks", () => {
        expect(REVIEW).toContain("When it is still `false`, or the user declines, report the reason and stop; do not create or finalize a run or audit.");
        expect(HTML).toContain("When it is still `false`, or the user declines, say that automatic viewport verification was not run, and continue the preview and feedback loop with the existing preview method.");
        for (const output of [REVIEW, HTML]) {
            expect(output).toContain("must not be replaced with ad-hoc Playwright.");
        }
    });
});
