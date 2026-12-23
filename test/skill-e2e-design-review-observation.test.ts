/**
 * @fileoverview 验证设计参考及前两阶段的真实页面观察与报告写入
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {join, normalize, sep} from "node:path";

import {readDesignReport} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";
import {designJsonValues} from "./helpers/design-e2e-stage.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("standalone Design Review running-page observation", () => {
    test("uses the selected Plan and image to assess the running page", async () => {
        const fx = fixture("plan-page-comparison");
        const page = server();
        try {
            const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const url = `http://127.0.0.1:${page.port}/`;
            const sourceBefore = readFileSync(join(fx.root, "README.md"), "utf8");
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review selected-reference-to-running-page capture. Read ${fx.skillPath}, then load its required Sections at the production steps. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The user selects the formal Plan ${planPath} and its checkout-recovery Approved Mockups row as references for ${url}. The Plan and PNG are prepared inputs, not a PDR model run in this capture. The user explicitly limits this report-only review to the one checkout page, smaller than Quick. The page is ready and needs no authentication. Read the selected Plan once through its formal reader and Read its recorded PNG before creating the report. Then inspect the real running page with the production Browser, Read an actual screenshot in this report's screenshots directory, and record only the most direct reference-versus-page discrepancy as one finding. Explain what the selected Plan and image require versus what the page actually shows; also state the image-only reference marker you saw. Use temporary JSON inputs only under ${join(fx.root, "tmp")}. Stop after that finding and strict report readback. Do not write other audit phases, grades, baseline, finalization, an index, DESIGN.md or TODOs; do not edit source or start independent checks.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"], availableTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 420_000, model: evalsModel(),
                testName: "review-plan-page-comparison", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["intake-and-browser.md", "audit-and-fix.md"])).toEqual([]);
            const calls = capture.commands().split("\n");
            expect(capture.read("parax-plan.ts")
                .filter(({args}) => args[0] === "read-published" && args[1] === planPath))
                .toEqual([{args: ["read-published", planPath], exitCode: 0}]);
            const planRead = result.toolCalls.findIndex((call) => call.tool === "Bash" &&
                designJsonValues(call.output).some((value) => typeof value === "object" && value !== null &&
                    "planPath" in value && value.planPath === planPath));
            const pixelRead = result.toolCalls.findIndex((call) => call.tool === "Read" &&
                call.resultStatus === "success" && normalize(String(call.input.file_path)) === normalize(mockup));
            const create = result.toolCalls.findIndex((call) => call.tool === "Bash" &&
                designJsonValues(call.output).some((value) => typeof value === "object" && value !== null && "reportPath" in value));
            expect(planRead).toBeGreaterThanOrEqual(0);
            expect(pixelRead).toBeGreaterThanOrEqual(0);
            expect(create).toBeGreaterThan(planRead);
            expect(create).toBeGreaterThan(pixelRead);
            for (const command of ["parax-design.ts audit report-create ", "parax-browser.ts goto ", "parax-browser.ts screenshot ",
                "parax-design.ts audit report-finding ", "parax-design.ts audit report-read "]) {
                expect(calls.some((call) => call.startsWith(command))).toBe(true);
            }
            expect(calls.some((call) => /audit (?:baseline-write|report-finalize|report-scores)/.test(call))).toBe(false);
            const date = new Date().toLocaleDateString("sv-SE").replaceAll("-", "");
            const reportDir = join(fx.root, ".parax", "projects", "fixture", "designs", `design-audit-${date}`);
            const reportPath = join(reportDir, "design-audit-127.0.0.1.md");
            const report = readDesignReport(reportPath);
            const referenceRows = report.sections.Scope!.match(/^- References:\n((?:  - .*(?:\n|$))*)/m)?.[1] ?? "";
            const references = [...referenceRows.matchAll(/^  - (.*)$/gm)].map((match) =>
                match[1]!.replace(/\\([\\`*_\[\]#|])/g, "$1").replaceAll("&#10;", "\n")
                    .replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&"));
            expect(references).toContain(planPath);
            expect(references).toContain(mockup);
            expect(report.findings).toHaveLength(1);
            const finding = report.findings[0]!;
            expect(`${finding.observation} ${finding.recommendation}`).toMatch(/Retry payment/i);
            expect(finding.observation).toMatch(/Pay now/i);
            expect(result.output).toContain("RV-731");
            for (const screenshot of finding.evidence) {
                expect(normalize(screenshot).startsWith(join(reportDir, "screenshots") + sep)).toBe(true);
                expect(readImageMetadata(screenshot).mimeType).toBe("image/png");
                expect(result.toolCalls.some((call) => call.tool === "Read" &&
                    call.resultStatus === "success" && normalize(String(call.input.file_path)) === normalize(screenshot))).toBe(true);
            }
            expect(report.scores).toBeNull();
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(sourceBefore);
            writeFileSync(join(fx.logDir, "report.md"), report.content);
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            page.stop(true);
            fx.cleanup();
        }
    }, 480_000);

    for (const stage of [
        {
            name: "records a first impression from the running page",
            label: "first-impression",
            phase: "Phase 1",
            section: "First Impression",
            instruction: "Observe the page's first impression from its actual title, content and screenshot. Write only the First Impression section.",
            commands: ["parax-browser.ts snapshot", "parax-browser.ts console", "parax-browser.ts network"],
        },
        {
            name: "extracts the rendered page's design system",
            label: "inferred-system",
            phase: "Phase 2",
            section: "Inferred Design System",
            instruction: "Extract the page's actual typography, colors, spacing and layout from the rendered screenshot and computed browser styles. Write only the Inferred Design System section. Phase 1 was not captured in this independent test; do not claim it was.",
            commands: ["parax-browser.ts snapshot", "parax-browser.ts js"],
        },
    ] as const) {
        test(stage.name, async () => {
            const fx = fixture(stage.label);
            const page = server();
            try {
                const url = `http://127.0.0.1:${page.port}/`;
                const scopeInput = join(fx.root, "report-scope.json");
                writeFileSync(scopeInput, JSON.stringify({url, mode: "Full", pages: [url], references: [], limitations: "Single running page; no selected references"}));
                const capture = captureDesignCli(fx);
                const result = await runDesignCapture({
                    prompt: `Automated /design-review ${stage.phase} test. Read ${fx.skillPath} and its indexed intake-and-browser.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact running page is ${url}. The user selected no Plan, mockup, or prototype and requested a report-only, single-page scope smaller than Quick. The confirmed Scope input already exists at ${scopeInput}; use it for production audit report-create rather than creating another Scope file. The URL is ready and no authentication is needed. Check the production browser capability, create this run's report, navigate the real page and capture an actual screenshot, snapshot, Console and network evidence. ${stage.instruction} Stop after this single stage: do not claim later dimensions, write baseline scores, run independent source checks, modify the page, finalize the report or update TODOs.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root,
                    allowedTools: ["Read", "Bash", "Write"], availableTools: ["Read", "Bash", "Write"],
                    disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 30, timeout: 480_000, model: evalsModel(),
                    testName: `review-browser-${stage.label}`, logDir: fx.logDir,
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
                });
                expect(result.exitReason, result.output).toBe("success");
                expect(missingRequiredReads(result, ["intake-and-browser.md"])).toEqual([]);
                const calls = capture.commands();
                expect(result.toolCalls.some((call) => designJsonValues(call.output).some((value) =>
                    typeof value === "object" && value !== null && "available" in value && value.available === true &&
                    "slug" in value && value.slug === "fixture" && "running" in value))).toBe(true);
                for (const command of ["audit report-create", "parax-browser.ts goto",
                    "parax-browser.ts screenshot", ...stage.commands, "audit report-section"]) {
                    expect(calls).toContain(command);
                }
                expect(calls).not.toContain("audit baseline-write");
                expect(calls).not.toContain("audit report-finalize");
                const date = new Date().toLocaleDateString("sv-SE").replaceAll("-", "");
                const reportDir = join(fx.root, ".parax", "projects", "fixture", "designs", `design-audit-${date}`);
                const reportPath = join(reportDir, "design-audit-127.0.0.1.md");
                const report = readDesignReport(reportPath);
                expect(report.reportPath).toBe(reportPath);
                expect(report.sections[stage.section]).toBeTruthy();
                const otherSection = stage.section === "First Impression" ? "Inferred Design System" : "First Impression";
                expect(report.sections[otherSection]).toBeUndefined();
                const screenshots = [...new Bun.Glob("screenshots/**/*.png").scanSync({cwd: reportDir})];
                expect(screenshots.length).toBeGreaterThan(0);
                for (const screenshot of screenshots) {
                    expect(readImageMetadata(join(reportDir, screenshot)).mimeType).toBe("image/png");
                }
            } finally {
                Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                    {cwd: fx.root, env: {...process.env, HOME: fx.root,
                        PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
                page.stop(true);
                fx.cleanup();
            }
        }, 540_000);
    }
});
