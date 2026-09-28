/**
 * @fileoverview 验证评审基于真实页面证据写入修复前评分
 */
import {describe, expect, test} from "bun:test";
import {join} from "node:path";

import {createDesignReport, readDesignBaseline, readDesignReport, writeDesignReportFinding} from "../lib/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("standalone Design Review pre-fix baseline", () => {
    test("scores an evidence-backed report without repeating the browser audit", async () => {
        const fx = fixture("pre-fix-baseline");
        const page = server();
        const url = `http://127.0.0.1:${page.port}/`;
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, SLUG: "fixture"};
        try {
            const report = createDesignReport(join(fx.root, ".parax"), "fixture",
                {url, mode: "report-only", pages: [url], references: [],
                    limitations: "Single running page; prior browser evidence prepared by the fixture"});
            const screenshots = [375, 768, 1024, 1440].map((width) =>
                join(report.reportPath, "..", "screenshots", `checkout-${width}.png`));
            let buttonHeight = 0;
            const commands = [["status"], ["goto", url],
                ...screenshots.flatMap((screenshot, index) => [
                    ["viewport", String([375, 768, 1024, 1440][index]), "900"],
                    ["screenshot", screenshot],
                ]),
                ["js", "document.querySelector('button').getBoundingClientRect().height"]];
            for (const args of commands) {
                const child = Bun.spawn([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
                    {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
                const [stdout, stderr, exitCode] = await Promise.all([
                    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
                ]);
                expect(exitCode, stderr).toBe(0);
                if (args[0] === "js") {
                    buttonHeight = (JSON.parse(stdout) as {result: {value: number}}).result.value;
                }
            }
            expect(buttonHeight).toBeLessThan(44);
            for (const [index, screenshot] of screenshots.entries()) {
                expect(readImageMetadata(screenshot)).toMatchObject({mimeType: "image/png", width: [375, 768, 1024, 1440][index]});
            }
            writeDesignReportFinding(report.reportPath, "FINDING-001", {
                title: "Checkout button has a small touch target", impact: "medium", category: "interaction",
                page: url, evidence: screenshots,
                observation: `The rendered Pay now button measures ${buttonHeight}px high, below 44px.`,
                recommendation: "Increase the touch target to at least 44px.",
            });
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review Phase 6 baseline-only test. Read ${fx.skillPath} and its indexed audit-and-fix.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact running page is ${url}. The fixture prepared the production report at ${report.reportPath} with actual Browser screenshots at 375, 768, 1024 and 1440 and measured its button at ${buttonHeight}px; these earlier browser actions were not performed by this model capture. Read the full report and actual screenshot pixels, then assess the pre-fix page against that evidence. Write real baseline grades with rationale for all ten categories and the two headline scores through production audit report-scores baseline, persist the six-field baseline through audit baseline-write, and strictly read back the report and baseline. Do not repeat the browser audit, assign fix outcomes, edit source, write final scores, run independent source checks, finalize the report, update TODOs or claim a complete Review.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"], availableTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 26, timeout: 480_000, model: evalsModel(),
                testName: "review-pre-fix-baseline", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "headless", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["audit-and-fix.md"])).toEqual([]);
            const calls = capture.commands();
            for (const step of ["audit report-read", "audit report-scores", "audit baseline-write", "audit baseline-read"]) {
                expect(calls).toContain(step);
            }
            expect(calls.lastIndexOf("audit baseline-read")).toBeGreaterThan(calls.indexOf("audit baseline-write"));
            expect(calls).not.toContain("audit report-finalize");
            const written = readDesignReport(report.reportPath);
            expect(written.scores?.baseline.categoryGrades).toEqual({
                hierarchy: expect.any(String), typography: expect.any(String), spacing: expect.any(String),
                color: expect.any(String), interaction: expect.any(String), responsive: expect.any(String),
                content: expect.any(String), aiSlop: expect.any(String), motion: expect.any(String),
                performance: expect.any(String),
            });
            expect(written.scores?.final).toBeNull();
            expect(written.findings).toHaveLength(1);
            const baseline = readDesignBaseline(join(report.reportPath, "..", "design-baseline.json"));
            expect(baseline.url).toBe(url);
            expect(baseline.findings).toMatchObject([{id: "FINDING-001", title: "Checkout button has a small touch target"}]);
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env, stdout: "ignore", stderr: "ignore"});
            page.stop(true);
            fx.cleanup();
        }
    }, 540_000);
});
