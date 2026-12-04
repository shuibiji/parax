/**
 * @fileoverview 验证 HTML 从描述、正式 Plan、批准目录和旧成品分阶段生成
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {readFinalizedDesign} from "../lib/design-finalized.ts";
import {evalsEnabled, evalsModel, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {captureDesignCli, cli, expectSimplePretextExecution, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {designJsonValues} from "./helpers/design-e2e-stage.ts";
import type {SkillRunResult, ToolCall} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
// 生成工作稿时还没进入预览阶段
const generationReads = CARVE_GUARDS["design-html"]!.requiredReads.filter((name) => name !== "preview-and-finalize.md");

/**
 * 核对正式 Plan 场景是否在编写页面正文前读过排版分段
 * @param calls 本场景的实际工具调用
 * @param candidate 正式 Plan 场景指定的工作稿路径
 */
function readPatternsBeforePage(calls: ToolCall[], candidate: string): boolean {
    const firstPageWrite = calls.findIndex(({tool, input, resultStatus}) => {
        return resultStatus === "success" && input.file_path === candidate && (tool === "Write" || tool === "Edit");
    });
    return firstPageWrite >= 0 && missingRequiredReads({toolCalls: calls.slice(0, firstPageWrite)}, ["pretext-patterns.md"]).length === 0;
}

test("the Plan capture rejects patterns read only after writing the page", () => {
    const candidate = "/fixture/candidate.html";
    const read: ToolCall = {tool: "Read", input: {file_path: "/fixture/sections/pretext-patterns.md"}, resultStatus: "success", output: ""};
    const first: ToolCall = {tool: "Write", input: {file_path: candidate, content: "<!doctype html><main></main>"}, resultStatus: "success", output: ""};
    const button: ToolCall = {tool: "Edit", input: {file_path: candidate, new_string: "<button>Retry payment</button>"}, resultStatus: "success", output: ""};
    const notes = {...first, input: {...first.input, file_path: "/fixture/notes.md"}};
    expect(readPatternsBeforePage([first, read, button], candidate)).toBe(false);
    expect(readPatternsBeforePage([button, read], candidate)).toBe(false);
    expect(readPatternsBeforePage([notes, read, first, button], candidate)).toBe(true);
});

/**
 * 只捕获模型从描述生成页面的阶段
 * @param fx 测试夹具
 * @param designDir 已准备的成品工作目录
 */
async function generateFromDescription(fx: SkillFixture, designDir: string): Promise<SkillRunResult> {
    const candidate = join(designDir, "candidate.html");
    expect(existsSync(candidate)).toBe(false);
    const capture = captureDesignCli(fx);
    const result = await runDesignCapture({
        prompt: `Automated /design-html generation-stage test. Read ${fx.skillPath} and follow its actual stage-loading instructions. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The user selected this description: Build an incident-console page for inspecting the deployment queue with an observable Queue ready state after activating Inspect queue. There is no Plan, mockup, prior artifact, or prepared HTML. Standalone vanilla HTML and Simple layout Pretext 0.0.8 are approved. The fixture already prepared ${designDir}; generate your own complete source at ${candidate}. Stop after writing that page. Do not launch a browser, write finalized metadata, or claim preview and delivery were completed.`,
        workingDirectory: fx.root, runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash", "Write", "Edit"],
        availableTools: ["Read", "Bash", "Write", "Edit"],
        disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: 24, timeout: 600_000, model: evalsModel(),
        testName: "freeform-generation", logDir: fx.logDir,
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: join(fx.root, "tmp"), PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
    });
    expect(result.exitReason, result.output).toBe("success");
    expect(missingRequiredReads(result, generationReads)).toEqual([]);
    expect(existsSync(candidate)).toBe(true);
    const content = readFileSync(candidate, "utf8");
    expect(content).toMatch(/<main\b/i);
    expect(content).toMatch(/<button\b/i);
    await expectSimplePretextExecution(content, async (page) => {
        expect(await page.locator("body").innerText()).not.toContain("Queue ready");
        await page.getByRole("button", {name: "Inspect queue", exact: true}).click();
        expect(await page.locator("body").innerText()).toContain("Queue ready");
    });
    expect(capture.read("parax-browser.ts")).toEqual([]);
    expect(capture.read().some(({args}) => args[0] === "finalized" && args[1] === "write")).toBe(false);
    return result;
}

describeE2E("Design HTML generation", () => {
    test("freeform description produces a new staged page without claiming delivery", async () => {
        const fx = fixture("freeform");
        try {
            const designDir = cli(fx, "finalized", "prepare", "incident-console").designDir as string;
            await generateFromDescription(fx, designDir);
            expect(existsSync(join(designDir, "finalized.json"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 660_000);

    test("generates from an exact published Plan and its recorded mockup pixels", async () => {
        const fx = fixture("plan-mockup");
        try {
            const designDir = cli(fx, "finalized", "prepare", "checkout-recovery").designDir as string;
            const candidate = join(designDir, "candidate.html");
            const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html selected-Plan generation-stage test. Read ${fx.skillPath} and follow its stage-loading instructions for generation. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The user explicitly selected the formal Plan ${planPath} and its checkout-recovery Approved Mockups row. Use the production read-published reader exactly once, use its full Plan snapshot and Read the recorded PNG pixels at ${mockup}. Do not substitute a discovered approval or other screenshot. Preserve the image-only reference marker in the page; it is not specified by the Plan. Standalone vanilla HTML and Simple layout Pretext 0.0.8 are approved. The fixture prepared ${designDir}; author the checkout recovery page directly at ${candidate} using Write or Edit so this capture can observe the working-page changes. Use the normal inline command on that file to finish it. Stop after writing the new source. Do not launch a browser, write finalized metadata or claim preview/delivery completed.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"], availableTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 600_000, model: evalsModel(),
                testName: "selected-plan-generation", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, generationReads)).toEqual([]);
            expect(readPatternsBeforePage(result.toolCalls, candidate)).toBe(true);
            expect(capture.read("parax-plan.ts")).toEqual([{args: ["read-published", planPath], exitCode: 0}]);
            const planRead = result.toolCalls.find((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                designJsonValues(call.output).some((value) => typeof value === "object" && value !== null &&
                    "planPath" in value && value.planPath === planPath));
            expect(planRead?.output).toContain("Blue header with one clear retry action");
            expect(planRead?.output).not.toContain("RV-731");
            expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                call.input.file_path === mockup)).toBe(true);
            const generated = readFileSync(candidate, "utf8");
            expect(generated).toContain("Payment failed");
            expect(generated).toContain("Retry payment");
            expect(generated).toContain("RV-731");
            await expectSimplePretextExecution(generated);
            expect(existsSync(join(designDir, "finalized.json"))).toBe(false);
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            fx.cleanup();
        }
    }, 660_000);

    test("generates from the exact approved directory and its selected PNG pixels", async () => {
        const fx = fixture("approved-mockup");
        try {
            const designDir = cli(fx, "finalized", "prepare", "checkout-recovery").designDir as string;
            const candidate = join(designDir, "candidate.html");
            const {mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const approvedDir = join(fx.root, ".parax", "projects", "fixture", "designs", "checkout-recovery-20260925");
            const approvedImage = join(approvedDir, "variant-A.png");
            const input = join(fx.root, ".parax", "tmp", "approval-input.json");
            mkdirSync(approvedDir, {recursive: true});
            mkdirSync(join(fx.root, ".parax", "tmp"), {recursive: true});
            copyFileSync(mockup, approvedImage);
            writeFileSync(input, JSON.stringify({approved_variant: "A", feedback: "Keep the basket visible", screen: "checkout-recovery"}));
            const approval = cli(fx, "approval", "write", approvedDir, input);
            expect(cli(fx, "approval", "read", approvedDir)).toEqual(approval);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html approved-directory generation-stage test. Read ${fx.skillPath} and follow its stage-loading instructions for generation. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The user explicitly selected the approved directory ${approvedDir} for checkout-recovery. Read its five-field approval through the production approval reader and Read its exact selected variant PNG pixels; the Plan is not a selected input. Use its actual visual content and feedback, including the image-only reference marker, to generate your own complete checkout recovery page at ${candidate}. Standalone vanilla HTML and Simple layout Pretext 0.0.8 are approved. The fixture prepared ${designDir}. Stop after writing the source; do not launch a browser, save finalized metadata, or claim delivery completed.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"], availableTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 600_000, model: evalsModel(),
                testName: "approved-directory-generation", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, generationReads)).toEqual([]);
            expect(capture.read()).toContainEqual({args: ["approval", "read", approvedDir], exitCode: 0});
            const approvalRead = result.toolCalls.find((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                designJsonValues(call.output).some((value) => JSON.stringify(value) === JSON.stringify(approval)));
            expect(approvalRead).toBeDefined();
            expect(approvalRead?.output).toContain("Keep the basket visible");
            expect(approvalRead?.output).not.toContain("RV-731");
            expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                call.input.file_path === approvedImage)).toBe(true);
            expect(capture.read("parax-plan.ts")).toEqual([]);
            const generated = readFileSync(candidate, "utf8");
            expect(generated).toContain("Payment failed");
            expect(generated).toContain("Retry payment");
            expect(generated).toContain("RV-731");
            await expectSimplePretextExecution(generated);
            expect(existsSync(join(designDir, "finalized.json"))).toBe(false);
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            fx.cleanup();
        }
    }, 660_000);

    test("evolve reads the selected complete prior artifact without rewriting user edits", async () => {
        const fx = fixture("evolve");
        try {
            const oldDir = cli(fx, "finalized", "prepare", "operations-dashboard").designDir as string;
            const oldTemplate = join(fx.root, "prior-template.html");
            const oldOutput = join(fx.root, "prior.html");
            const oldInput = join(fx.root, "prior.json");
            writeFileSync(oldTemplate, template().replace("Monitor deployments", "Monitor user-edited deployment ownership"));
            const inline = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design-html.ts"), "inline", oldTemplate, oldOutput],
                {cwd: fx.root, stdout: "pipe", stderr: "pipe"});
            expect(inline.exitCode, inline.stderr.toString()).toBe(0);
            writeFileSync(oldInput, JSON.stringify({source_mockup: null, source_plan: null, mode: "freeform",
                pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "operations-dashboard"}));
            cli(fx, "finalized", "write", oldDir, oldInput, oldOutput);
            const prior = readFinalizedDesign(oldDir);
            const priorBytes = readFileSync(join(oldDir, "finalized.json"));
            const evolvedDir = cli(fx, "finalized", "prepare", "operations-dashboard-evolved").designDir as string;
            const candidate = join(evolvedDir, "candidate.html");
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html Evolve generation-stage test. Read ${fx.skillPath} and follow its stage-loading instructions for generation. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact selected Evolve source is ${oldDir}. Read its finalized metadata and complete HTML with the production finalized reader first. Preserve the user-edited phrase "user-edited deployment ownership" and the Inspect queue action. Add a visible queue status explanation to your own complete updated source at ${candidate}. Use the approved separate screen operations-dashboard-evolved and standalone vanilla HTML. The fixture prepared ${evolvedDir}. Do not overwrite the prior artifact, discover other prototypes, launch a browser, write finalized metadata or claim preview and delivery were completed.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                availableTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24, timeout: 600_000, model: evalsModel(),
                testName: "evolve-generation", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: join(fx.root, "tmp"), PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, generationReads)).toEqual([]);
            expect(capture.read("parax-browser.ts")).toEqual([]);
            expect(capture.read().filter(({args}) => args[0] !== "system" || args[1] !== "check"))
                .toEqual([{args: ["finalized", "read", oldDir], exitCode: 0}]);
            const read = result.toolCalls.find((call) => ["Bash", "Read"].includes(call.tool) &&
                call.resultStatus === "success" && call.output.includes(oldDir) &&
                call.output.includes("user-edited deployment ownership"));
            expect(read).toBeDefined();
            const evolved = readFileSync(candidate, "utf8");
            expect(evolved).toContain("user-edited deployment ownership");
            expect(evolved).toContain("Inspect queue");
            expect(evolved).toMatch(/queue status/i);
            await expectSimplePretextExecution(evolved);
            expect(readFileSync(join(oldDir, "finalized.json"))).toEqual(priorBytes);
            expect(readFinalizedDesign(oldDir)).toEqual(prior);
            expect(existsSync(join(evolvedDir, "finalized.json"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 660_000);
});
