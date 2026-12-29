/**
 * @fileoverview 验证评审基于真实页面证据写入修复前评分
 */
import {describe, expect, test} from "bun:test";
import {join, normalize} from "node:path";

import {createDesignReport, readDesignBaseline, readDesignReport, writeDesignReportFinding} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("standalone Design Review pre-fix baseline", () => {
    test("scores an evidence-backed report without repeating the browser audit", async () => {
        const fx = fixture("pre-fix-baseline");
        const page = server();
        const url = `http://127.0.0.1:${page.port}/`;
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, SLUG: "fixture"};
        const errors: unknown[] = [];
        try {
            const report = createDesignReport(join(fx.root, ".parax"), "fixture",
                {url, mode: "Full", pages: [url], references: [],
                    limitations: "Single running page; prior browser evidence prepared by the fixture"});
            const screenshots = [375, 768, 1280].map((width) =>
                join(report.reportPath, "..", "screenshots", `checkout-${width}.png`));
            let buttonHeight = 0;
            const commands = [["status"], ["goto", url],
                ...screenshots.flatMap((screenshot, index) => [
                    ["viewport", String([375, 768, 1280][index]), "900"],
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
                expect(readImageMetadata(screenshot)).toMatchObject({mimeType: "image/png", width: [375, 768, 1280][index]});
            }
            writeDesignReportFinding(report.reportPath, "FINDING-001", {
                title: "Checkout button has a small touch target", impact: "medium", category: "interaction",
                page: url, evidence: screenshots,
                observation: `The rendered Pay now button measures ${buttonHeight}px high, below 44px.`,
                recommendation: "Increase the touch target to at least 44px.",
            });
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review Phase 6 baseline-only test. Read ${fx.skillPath} and its indexed audit-and-fix.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact running page is ${url}. The fixture prepared the production report at ${report.reportPath} with actual Browser screenshots at 375, 768 and 1280 and measured its button at ${buttonHeight}px; these earlier browser actions were not performed by this model capture. Read the full report and actual screenshot pixels, then assess the pre-fix page against that evidence. Write real baseline grades with rationale for all ten categories and the two headline scores through production audit report-scores baseline, persist the six-field baseline through audit baseline-write, and consume the returned baseline path and content. Do not repeat the browser audit, assign fix outcomes, edit source, write final scores, run independent source checks, finalize the report, update TODOs or claim a complete Review.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 26, timeout: 480_000, model: evalsModel(),
                testName: "review-pre-fix-baseline", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["audit-and-fix.md"])).toEqual([]);
            expect(capture.read("parax-browser.ts").filter(({args}) => args[0] !== "status")).toEqual([]);
            const scoring = result.toolCalls.findIndex((call) =>
                successfulDesignCommands([call], fx.root).includes("parax-design.ts audit report-scores"));
            expect(scoring).toBeGreaterThan(0);
            expect(result.toolCalls.slice(0, scoring).some(call => successfulDesignCommands([call], fx.root)
                .includes(`parax-design.ts audit report-read ${report.reportPath}`) && call.output.includes("FINDING-001"))).toBe(true);
            for (const screenshot of screenshots) {
                expect(result.toolCalls.slice(0, scoring).some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === screenshot)).toBe(true);
            }
            expect(capture.read().filter(({args}) => args[0] === "audit" && (args[1] === "report-finalize" ||
                args[1] === "report-scores" && args[3] === "final"))).toEqual([]);
            const audit = capture.outputs().filter(({args}) => args[0] === "audit" && args[2] === report.reportPath);
            const score = audit.findIndex(({args}) => args[1] === "report-scores" && args[3] === "baseline");
            const save = audit.findIndex(({args}) => args[1] === "baseline-write");
            expect(score).toBeGreaterThanOrEqual(0);
            expect(save).toBeGreaterThan(score);
            const written = readDesignReport(report.reportPath);
            const grades = written.scores!.baseline;
            expect(JSON.parse(audit[score]!.stdout).scores).toEqual(written.scores);
            expect(written.scores!.rationale).toMatch(/touch|target|Pay now|44px/i);
            expect(written.scores!.rationale).toMatch(/medium|half|deduct|interaction/i);
            expect(["A", "A+"]).not.toContain(grades.categoryGrades.interaction);
            expect(grades.designScore).toBeTruthy();
            expect(grades.aiSlopScore).toBeTruthy();
            expect(written.scores?.baseline.categoryGrades).toEqual({
                hierarchy: expect.any(String), typography: expect.any(String), spacing: expect.any(String),
                color: expect.any(String), interaction: expect.any(String), responsive: expect.any(String),
                content: expect.any(String), aiSlop: expect.any(String), motion: expect.any(String),
                performance: expect.any(String),
            });
            expect(written.scores?.final).toBeNull();
            expect(written.findings).toHaveLength(1);
            const {path, baseline} = JSON.parse(audit[save]!.stdout);
            expect(path).toBe(join(report.reportPath, "..", "design-baseline.json"));
            expect(baseline).toEqual({date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), url, ...grades,
                findings: [{id: "FINDING-001", title: "Checkout button has a small touch target", impact: "medium", category: "interaction"}]});
            expect(readDesignBaseline(path)).toEqual(baseline);
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env, stdout: "ignore", stderr: "pipe"});
                    if (stop.exitCode !== 0) {
                        throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                    }
                },
                () => page.stop(true),
                () => fx.cleanup(),
            ]) {
                try {
                    await release();
                } catch (error) {
                    console.error(error);
                    errors.push(error);
                }
            }
        }
        expect(errors).toEqual([]);
    }, 540_000);
});
