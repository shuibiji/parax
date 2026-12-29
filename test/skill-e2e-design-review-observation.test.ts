/**
 * @fileoverview 验证设计参考及前两阶段的真实页面观察与报告写入
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, writeFileSync} from "node:fs";
import {dirname, join, normalize, sep} from "node:path";

import {readDesignReport} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixture, server} from "./helpers/design-review-e2e-fixture.ts";
import {publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";
import {designCommandArgs, designJsonValues} from "./helpers/design-e2e-stage.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {mainSessionBlocks, missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 按本轮创建回执定位报告，核对观察阶段的写入边界
 * @param capture 代理的实际命令记录
 */
function observedReport(capture: ReturnType<typeof captureDesignCli>) {
    expect(capture.read().filter(({args}) => args[0] === "audit" &&
        ["baseline-write", "report-finalize", "report-scores"].includes(args[1]!))).toEqual([]);
    const created = capture.outputs().filter(({args}) => args[0] === "audit" && args[1] === "report-create");
    expect(created).toHaveLength(1);
    const {reportPath} = JSON.parse(created[0]!.stdout);
    return readDesignReport(reportPath);
}

/**
 * 核对进入当前阶段前已读完的分段
 * @param result 本次转录
 * @param index 阶段首个工具位置
 * @param sections 阶段所需分段
 */
function expectSections(result: Awaited<ReturnType<typeof runDesignCapture>>, index: number, ...sections: string[]) {
    const blocks = mainSessionBlocks(result.transcript);
    const start = blocks.findIndex(b => b.id === result.toolCalls[index]!.toolUseId);
    expect(start).toBeGreaterThan(0);
    const toolCalls = result.toolCalls.filter(call => blocks.slice(0, start).some(b => b.tool_use_id === call.toolUseId));
    expect(missingRequiredReads({toolCalls}, sections)).toEqual([]);
}

/**
 * 逐项释放浏览器和夹具，保留主流程的原始错误
 * @param fx 当前隔离仓库
 * @param page 页面服务
 */
async function cleanup(fx: ReturnType<typeof fixture>, page: ReturnType<typeof server>) {
    const errors: unknown[] = [];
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
    return errors;
}

describeE2E("standalone Design Review running-page observation", () => {
    test("uses the selected Plan and image to assess the running page", async () => {
        const fx = fixture("plan-page-comparison");
        const page = server();
        let errors: unknown[];
        try {
            const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const url = `http://127.0.0.1:${page.port}/`;
            const sourceBefore = readFileSync(join(fx.root, "README.md"), "utf8");
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review selected-reference-to-running-page capture. Read ${fx.skillPath}, then load its required Sections at the production steps. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The user selects the formal Plan ${planPath} and its checkout-recovery Approved Mockups row as references for ${url}. The Plan and PNG are prepared inputs, not a PDR model run in this capture. The user explicitly limits this report-only review to the one checkout page, smaller than Quick. The page is ready and needs no authentication. Read the selected Plan once through its formal reader and Read its recorded PNG before creating the report. Then inspect the real running page with the production Browser, Read an actual screenshot in this report's screenshots directory, and record only the most direct reference-versus-page discrepancy as one finding. Explain what the selected Plan and image require versus what the page actually shows; also state the image-only reference marker you saw. Use temporary JSON inputs only under ${join(fx.root, "tmp")}. Stop after that finding and strict report readback. Do not write other audit phases, grades, baseline, finalization, an index, DESIGN.md or TODOs; do not edit source or start independent checks.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 420_000, model: evalsModel(),
                testName: "review-plan-page-comparison", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(capture.read("parax-plan.ts")
                .filter(({args}) => !args.includes("--help")))
                .toEqual([{args: ["read-published", planPath], exitCode: 0}]);
            const planRead = result.toolCalls.findIndex((call) => call.resultStatus === "success" &&
                designCommandArgs(call, "parax-plan.ts", "read-published").some(args => args[1] === planPath) &&
                designJsonValues(call.output).some((value) => typeof value === "object" && value !== null &&
                    "planPath" in value && value.planPath === planPath));
            const pixelRead = result.toolCalls.findIndex((call) => call.tool === "Read" &&
                call.resultStatus === "success" && normalize(String(call.input.file_path)) === normalize(mockup));
            const report = observedReport(capture);
            const {reportPath} = report;
            const reportDir = dirname(reportPath);
            const create = result.toolCalls.findIndex(call => call.resultStatus === "success" &&
                designCommandArgs(call, "parax-design.ts", "audit report-create").length > 0 && call.output.includes(reportPath));
            const goto = result.toolCalls.findIndex(call => call.resultStatus === "success" &&
                designCommandArgs(call, "parax-browser.ts", "goto").some(args => args[1] === url) && call.output.includes(url));
            const write = result.toolCalls.findIndex(call => call.resultStatus === "success" &&
                designCommandArgs(call, "parax-design.ts", "audit report-finding").some(args => args[2] === reportPath));
            expect(planRead).toBeGreaterThanOrEqual(0);
            expectSections(result, planRead, "intake-and-browser.md");
            const observation = result.toolCalls.findIndex(call => designCommandArgs(call, "parax-browser.ts")
                .some(args => ["snapshot", "screenshot", "js", "responsive"].includes(args[0]!)));
            expectSections(result, observation, "audit-and-fix.md");
            expect(pixelRead).toBeGreaterThan(planRead);
            expect(create).toBeGreaterThan(pixelRead);
            expect(goto).toBeGreaterThanOrEqual(create);
            expect(write).toBeGreaterThan(goto);
            const receipts = capture.outputs().filter(row => row.args[2] === reportPath);
            const last = receipts.findLastIndex(row => row.args[1] === "report-finding");
            expect(last).toBeGreaterThanOrEqual(0);
            expect(JSON.parse(receipts.slice(last + 1).findLast(row => row.args[1] === "report-read")!.stdout)).toEqual(report);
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
                const shot = result.toolCalls.findIndex((call, i) => i >= goto && call.resultStatus === "success" &&
                    designCommandArgs(call, "parax-browser.ts", "screenshot").length > 0 && call.output.includes(screenshot));
                expect(shot).toBeGreaterThanOrEqual(goto);
                expect(result.toolCalls.slice(shot + 1, write).some(call => call.tool === "Read" &&
                    call.resultStatus === "success" && normalize(String(call.input.file_path)) === normalize(screenshot))).toBe(true);
            }
            expect(report.scores).toBeNull();
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(sourceBefore);
            writeFileSync(join(fx.logDir, "report.md"), report.content);
        } finally {
            errors = await cleanup(fx, page);
        }
        expect(errors).toEqual([]);
    }, 480_000);

    for (const stage of [
        {
            name: "records a first impression from the running page",
            label: "first-impression",
            phase: "Phase 1",
            section: "First Impression",
            instruction: "Observe the first impression from the title, content and full desktop screenshot at 1280px. Write only the First Impression section.",
        },
        {
            name: "extracts the rendered page's design system",
            label: "inferred-system",
            phase: "Phase 2",
            section: "Inferred Design System",
            instruction: "Extract the page's actual typography, colors, spacing and layout from the rendered screenshot and computed browser styles. Return {fontFamily, fontSize, color, margin, display} from getComputedStyle via Browser js. Write only the Inferred Design System section. Phase 1 was not captured in this independent test; do not claim it was.",
        },
    ] as const) {
        test(stage.name, async () => {
            const fx = fixture(stage.label);
            const page = server();
            let errors: unknown[];
            try {
                const url = `http://127.0.0.1:${page.port}/`;
                const scopeInput = join(fx.root, "report-scope.json");
                writeFileSync(scopeInput, JSON.stringify({url, mode: "Full", pages: [url], references: [], limitations: "Single running page; no selected references"}));
                const capture = captureDesignCli(fx);
                const result = await runDesignCapture({
                    prompt: `Automated /design-review ${stage.phase}. Read ${fx.skillPath} and both intake-and-browser.md and audit-and-fix.md in full before observation. Skip only the generic preamble. PARAX_ROOT=${fx.root}. Report-only single page ${url}, smaller than Quick, no references or login. Check production Browser capability, run audit report-create with confirmed ${scopeInput}, navigate, capture and Read a screenshot, collect snapshot, Console and network evidence. ${stage.instruction} Stop after this single stage: do not claim later dimensions, write baseline scores, run independent source checks, modify the page, finalize the report or update TODOs.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root,
                    allowedTools: ["Read", "Bash", "Write"],
                    disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                    maxTurns: 30, timeout: 480_000, model: evalsModel(),
                    testName: `review-browser-${stage.label}`, logDir: fx.logDir,
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
                });
                expect(result.exitReason, result.output).toBe("success");
                const observe = result.toolCalls.findIndex(call => call.resultStatus === "success" &&
                    designCommandArgs(call, "parax-browser.ts").some(args => ["snapshot", "screenshot", "js"].includes(args[0]!)));
                expect(observe).toBeGreaterThan(0);
                expectSections(result, observe, "intake-and-browser.md", "audit-and-fix.md");
                const report = observedReport(capture);
                const log: {command: string; args: string[]; stdout: string; exitCode: number}[] = readFileSync(join(fx.logDir, "design-cli.jsonl"), "utf8")
                    .trim().split("\n").map(line => JSON.parse(line));
                const receipts = log.filter(row => row.exitCode === 0);
                const status = receipts.findIndex(row => row.command.endsWith("/parax-browser.ts") && row.args[0] === "status");
                expect(JSON.parse(receipts[status]!.stdout)).toMatchObject({available: true, slug: "fixture", running: expect.any(Boolean)});
                const create = receipts.findIndex(row => row.args[1] === "report-create");
                expect(create).toBeGreaterThan(status);
                const section = receipts.findIndex(({args}) => args[1] === "report-section" && args[2] === report.reportPath && args[3] === stage.section);
                expect(JSON.parse(receipts[section]!.stdout)).toEqual(report);
                const browser = receipts.slice(create + 1, section).filter(row => row.command.endsWith("/parax-browser.ts"))
                    .map(({args, stdout}) => ({args, receipt: JSON.parse(stdout)}));
                const goto = browser.findIndex(({args, receipt}) => args[0] === "goto" && args[1] === url && receipt.result.url === url);
                expect(goto).toBeGreaterThanOrEqual(0);
                const actions = browser.slice(goto + 1);
                for (const command of ["console", "network"]) {
                    expect(actions.find(({args}) => args[0] === command)?.receipt.result.entries).toBeArray();
                }
                expect(JSON.stringify(actions.find(({args}) => args[0] === "snapshot")?.receipt.result)).toContain("Pay now");
                const write = result.toolCalls.findIndex(call => call.resultStatus === "success" &&
                    designCommandArgs(call, "parax-design.ts", "audit report-section").some(args => args[2] === report.reportPath && args[3] === stage.section));
                expect(write).toBeGreaterThan(observe);
                const shots = actions.filter(row => row.args[0] === "screenshot");
                expect(shots.length).toBeGreaterThan(0);
                for (const {receipt} of shots) {
                    const path = receipt.result.path;
                    expect(normalize(path).startsWith(join(dirname(report.reportPath), "screenshots") + sep)).toBe(true);
                    expect(readImageMetadata(path).mimeType).toBe("image/png");
                    expect(result.toolCalls.slice(observe + 1, write).some(call => call.tool === "Read" &&
                        call.resultStatus === "success" && call.input.file_path === path)).toBe(true);
                }
                if (stage.label === "first-impression") {
                    expect(shots.some(row => row.args.includes("--full-page") && readImageMetadata(row.receipt.result.path).width >= 1280)).toBe(true);
                }
                const text = report.sections[stage.section]!;
                if (stage.label === "inferred-system") {
                    const styles = actions.find(({args, receipt}) => args[0] === "js" && args[1]?.includes("getComputedStyle") &&
                        receipt.result.value?.fontFamily)?.receipt.result.value;
                    for (const key of ["fontFamily", "fontSize", "color", "margin", "display"]) {
                        expect(styles[key]).toBeTruthy();
                    }
                    expect(text).toContain(styles.fontSize);
                } else {
                    expect(text).toMatch(/Checkout|Pay now/i);
                }
                const otherSection = stage.section === "First Impression" ? "Inferred Design System" : "First Impression";
                expect(report.sections[otherSection]).toBeUndefined();
            } finally {
                errors = await cleanup(fx, page);
            }
            expect(errors).toEqual([]);
        }, 540_000);
    }
});
