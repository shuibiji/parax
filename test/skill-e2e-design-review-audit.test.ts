/**
 * @fileoverview 验证评审页面审查阶段的真实浏览器证据和问题记录
 */
import {describe, expect, test} from "bun:test";
import {readdirSync} from "node:fs";
import {join} from "node:path";

import {createDesignReport, readDesignReport} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("standalone Design Review browser audit", () => {
    test("records three responsive widths, a confirmed issue and observed flows", async () => {
        const fx = fixture("browser-audit");
        const page = server();
        const url = `http://127.0.0.1:${page.port}/`;
        try {
            const report = createDesignReport(join(fx.root, ".parax"), "fixture",
                {url, mode: "Full", pages: [url], references: [],
                    limitations: "Single running page; prior Phase 1/2 not captured by this test"});
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review browser audit stage. Read ${fx.skillPath} and its indexed audit-and-fix.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The running page is ${url}. The production report at ${report.reportPath} was created with the confirmed report-only single-page Scope. This is an isolated Phase 3–5 capture; Phase 1/2 are not in this report, so do not claim a complete audit. Use the actual production Browser to navigate the running URL and take separate screenshots at 375, 768 and 1280 under this report directory, inspect the DOM and the Pay now action, its actual height, keyboard behavior, Console and network. Read actual screenshot pixels. Record a finding with the saved and displayed per-page annotated screenshot if the button target really measures below 44px; write the applicable Interaction Flows and Cross-Page Consistency sections through the production CLI, then strictly read back the real report. Stop before Phase 6: do not write baseline or final scores, edit the page, assign fix outcomes, run the independent source check, finalize the report, update TODOs or claim a complete Review.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"], availableTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 42, timeout: 660_000, model: evalsModel(),
                testName: "review-browser-audit", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["audit-and-fix.md"])).toEqual([]);
            const calls = capture.commands();
            for (const step of ["parax-browser.ts goto", "parax-browser.ts js",
                "parax-browser.ts console", "parax-browser.ts network", "audit report-finding",
                "audit report-section", "audit report-read"]) {
                expect(calls).toContain(step);
            }
            expect(calls.includes("parax-browser.ts responsive") ||
                calls.includes("parax-browser.ts viewport") && calls.includes("parax-browser.ts screenshot")).toBe(true);
            const screenshots = readdirSync(join(report.reportPath, "..", "screenshots"), {recursive: true, encoding: "utf8"})
                .filter((name) => name.endsWith(".png"))
                .map((name) => readImageMetadata(join(report.reportPath, "..", "screenshots", name)).width);
            for (const width of [375, 768, 1280]) {
                expect(screenshots).toContain(width);
            }
            expect(calls).not.toContain("audit report-finalize");
            expect(calls).not.toContain("audit baseline-write");
            const written = readDesignReport(report.reportPath);
            expect(written.sections["Interaction Flows"]).toContain("Pay now");
            expect(written.sections["Cross-Page Consistency"]).toBeTruthy();
            expect(written.scores).toBeNull();
            expect(written.findings.length).toBeGreaterThan(0);
            for (const finding of written.findings) {
                expect(finding.page).toBe(url);
                expect(finding.evidence.some((path) => path.includes("annotated") && result.toolCalls.some((call) =>
                    call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path))).toBe(true);
                for (const image of finding.evidence) {
                    expect(readImageMetadata(image).mimeType).toBe("image/png");
                }
            }
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            page.stop(true);
            fx.cleanup();
        }
    }, 720_000);
});
