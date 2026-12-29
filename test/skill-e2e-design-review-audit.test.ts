/**
 * @fileoverview 验证评审页面审查阶段的真实浏览器证据和问题记录
 */
import {describe, expect, test} from "bun:test";
import {join, normalize, sep} from "node:path";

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
        const errors: unknown[] = [];
        try {
            const report = createDesignReport(join(fx.root, ".parax"), "fixture",
                {url, mode: "Full", pages: [url], references: [],
                    limitations: "Single running page; prior Phase 1/2 not captured by this test"});
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review browser audit stage. Read ${fx.skillPath} and its indexed audit-and-fix.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The running page is ${url}. The production report at ${report.reportPath} was created with the confirmed report-only single-page Scope. This is an isolated Phase 3 through 5 capture; Phase 1/2 are not in this report, so do not claim a complete audit. Use the actual production Browser to navigate the running URL and take separate screenshots at 375, 768 and 1280 under this report directory, inspect the DOM and the Pay now action, its actual height, keyboard behavior, Console and network. Return {label, height} from the button text and bounding rectangle through Browser js. Press Tab, verify document.activeElement.textContent through Browser js and press Enter. Read actual screenshot pixels. Record a finding with the saved and displayed per-page annotated screenshot if the button target really measures below 44px; write the applicable Interaction Flows and Cross-Page Consistency sections through the production CLI, then strictly read back the real report. Stop before Phase 6: do not write baseline or final scores, edit the page, assign fix outcomes, run the independent source check, finalize the report, update TODOs or claim a complete Review.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 42, timeout: 660_000, model: evalsModel(),
                testName: "review-browser-audit", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["audit-and-fix.md"])).toEqual([]);
            const browser = capture.outputs("parax-browser.ts").map(({args, stdout}) => ({args, result: JSON.parse(stdout).result}));
            const nav = browser.findIndex(({args, result}) => args[0] === "goto" && args[1] === url && result.url === url);
            expect(nav).toBeGreaterThanOrEqual(0);
            const actions = browser.slice(nav + 1);
            const measurement = actions.find(({args, result}) => args[0] === "js" && args[1]?.includes("getBoundingClientRect") &&
                result.value?.label === "Pay now")?.result.value;
            expect(measurement.height).toBeGreaterThan(0);
            expect(measurement.height).toBeLessThan(44);
            const tab = actions.findIndex(({args, result}) => args[0] === "press" && args[1] === "Tab" && result.pressed);
            const focus = actions.findIndex(({args, result}, i) => i > tab && args[0] === "js" && args[1]?.includes("activeElement") && result.value === "Pay now");
            expect(tab).toBeGreaterThanOrEqual(0);
            expect(focus).toBeGreaterThan(tab);
            expect(actions.slice(focus + 1).some(({args, result}) => args[0] === "press" && args[1] === "Enter" && result.pressed)).toBe(true);
            for (const command of ["console", "network"]) {
                expect(actions.find(({args}) => args[0] === command)?.result.entries).toBeArray();
            }
            const shots = actions.flatMap(({args, result}) => args[0] === "responsive" ? result.captures :
                args[0] === "screenshot" ? [result] : []) as {path: string}[];
            const seen = shots.filter(({path}) => normalize(path).startsWith(join(report.reportPath, "..", "screenshots") + sep) &&
                result.toolCalls.some(call => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path));
            const widths = seen.filter(({path}) => !path.includes("annotated")).map(({path}) => readImageMetadata(path).width);
            for (const width of [375, 768, 1280]) {
                expect(widths).toContain(width);
            }
            expect(capture.read().filter(({args}) => args[0] === "audit" && ["report-finalize", "baseline-write", "report-scores"].includes(args[1]!))).toEqual([]);
            const audit = capture.outputs().filter(({args}) => args[0] === "audit" && args[2] === report.reportPath);
            const written = readDesignReport(report.reportPath);
            for (const action of ["report-finding", "report-section"]) {
                expect(audit.some(({args}) => args[1] === action)).toBe(true);
            }
            expect(audit.at(-1)!.args[1]).toBe("report-read");
            expect(JSON.parse(audit.at(-1)!.stdout)).toEqual(written);
            expect(written.findings.some(item => item.observation.includes("Pay now") &&
                (item.observation.match(/\d+(?:\.\d+)?/g)?.includes(String(measurement.height)) || [...item.observation.matchAll(/\b(\d+(?:\.\d+)?)\s*px\b/gi)]
                    .some(m => Math.abs(Number(m[1]) - measurement.height) <= 1 && Number(m[1]) < 44)) &&
                /44\s*px/i.test(`${item.observation} ${item.recommendation}`))).toBe(true);
            expect(written.sections["Interaction Flows"]).toContain("Pay now");
            expect(written.sections["Cross-Page Consistency"]).toBeTruthy();
            expect(written.scores).toBeNull();
            for (const finding of written.findings) {
                expect(finding.page).toBe(url);
                expect(finding.evidence.some((path) => path.includes("annotated") && seen.some(shot => shot.path === path))).toBe(true);
                for (const image of finding.evidence) {
                    expect(readImageMetadata(image).mimeType).toBe("image/png");
                }
            }
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env: {...process.env, HOME: fx.root,
                            PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "pipe"});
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
    }, 720_000);
});
