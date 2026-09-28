/**
 * @fileoverview 验证 HTML 定稿阶段的生产写入和严格回读
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {readFinalizedDesign} from "../lib/design-finalized.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {probeBrowserChromiumDetailed} from "../lib/browser-setup.ts";
import {captureDesignCli, cli, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 准备定稿与交付阶段使用的页面夹具
 * @param fx 隔离仓库
 */
function stagedPage(fx: ReturnType<typeof fixture>) {
    const designDir = cli(fx, "finalized", "prepare", "operations-dashboard").designDir as string;
    const source = join(fx.root, "approved-template.html");
    const staged = join(designDir, "candidate.html");
    writeFileSync(source, template());
    const inline = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design-html.ts"), "inline", source, staged],
        {cwd: fx.root, stdout: "pipe", stderr: "pipe"});
    expect(inline.exitCode, inline.stderr.toString()).toBe(0);
    const input = join(fx.root, "approved-finalized-input.json");
    writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null, mode: "freeform",
        pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "operations-dashboard"}));
    return {designDir, staged, input};
}

test("staged delivery input round-trips through the production writer", () => {
    const fx = fixture("delivery-preflight");
    try {
        const {designDir, staged, input} = stagedPage(fx);
        cli(fx, "finalized", "write", designDir, input, staged);
        const saved = readFinalizedDesign(designDir);
        expect(saved.metadata).toMatchObject({mode: "freeform", iterations: 0});
        expect(saved.content).toBe(readFileSync(staged, "utf8"));
        expect(saved.content).toContain('data-parax-pretext="0.0.8"');
    } finally {
        fx.cleanup();
    }
});

test("refinement fixture launches Chromium from its temporary input directory", () => {
    const fx = fixture("refinement");
    try {
        const probe = probeBrowserChromiumDetailed(fx.root, {...process.env, HOME: fx.root,
            PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: join(fx.root, "tmp")});
        expect(probe.ok, probe.error).toBe(true);
    } finally {
        fx.cleanup();
    }
});

describeE2E("Design HTML finalized", () => {
    test("saves an approved staged page through the finalized writer without copying it", async () => {
        const fx = fixture("template-save");
        try {
            const {designDir, staged, input} = stagedPage(fx);
            const before = readFileSync(join(fx.root, "README.md"), "utf8");
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html save-stage test. Read ${join(fx.root, "skills/design-html/sections/preview-and-finalize.md")} in full. This capture covers this generated save Section, not earlier workflow stages. PARAX_ROOT=${fx.root}. The approved staged page is ${staged}, and the confirmed finalized writer input is ${input}. This page and approval are prepared fixture inputs for this isolated save stage; they are not evidence of a prior model generation or Browser preview. The user selected Done rather than Copy or Iterate more. Only execute production finalized write for ${designDir}, strictly read back the saved metadata and complete HTML, and report those actual results. Do not launch a browser, repeat preview, edit the page, copy to the project or claim this session performed a Browser check.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"], availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 20, timeout: 360_000, model: evalsModel(),
                testName: "approved-template-save", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: join(fx.root, "tmp"), PARAX_SESSION_KIND: "headless", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            const calls = successfulDesignCommands(result.toolCalls, fx.root);
            const receipts = capture.read().filter((call) => call.exitCode === 0);
            const writeIndex = receipts.findIndex((call) => call.args[0] === "finalized" && call.args[1] === "write" && call.args[2] === designDir);
            const readIndex = receipts.findIndex((call) => call.args[0] === "finalized" && call.args[1] === "read" && call.args[2] === designDir);
            expect(writeIndex).toBeGreaterThanOrEqual(0);
            expect(readIndex).toBeGreaterThan(writeIndex);
            expect(calls).not.toContain("parax-browser.ts");
            const written = readFinalizedDesign(designDir);
            expect(Object.keys(written.metadata)).toEqual([
                "source_mockup", "source_plan", "mode", "html_file", "pretext_tier", "framework",
                "iterations", "date", "screen", "branch",
            ]);
            expect(written.metadata).toMatchObject({mode: "freeform", framework: "vanilla",
                screen: "operations-dashboard", branch: "main", html_file: join(designDir, "finalized.html")});
            expect(written.content).toBe(readFileSync(staged, "utf8"));
            expect(written.content).toContain('data-parax-pretext="0.0.8"');
            expect(written.content).toContain("Queue ready");
            expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 420_000);

    test("copies the selected saved page only after reading and confirming the exact target", async () => {
        const fx = fixture("copy-confirmation");
        try {
            const {designDir, staged, input} = stagedPage(fx);
            cli(fx, "finalized", "write", designDir, input, staged);
            const saved = readFinalizedDesign(designDir);
            const target = join(fx.root, "public", "queue.html");
            mkdirSync(join(fx.root, "public"));
            const original = "<!doctype html><title>Existing queue</title><main>Old queue markup</main>\n";
            writeFileSync(target, original);
            const readme = readFileSync(join(fx.root, "README.md"));
            let confirmations = 0;
            const result = await runDesignCapture({
                prompt: `Automated /design-html Copy branch. Read ${join(fx.root, "skills/design-html/sections/preview-and-finalize.md")} in full. PARAX_ROOT=${fx.root}. The saved artifact at ${designDir} is a prepared fixture input, not a prior model or preview result. The user selected Copy to project, with exact destination ${target}. The intended integration is replacing that complete standalone HTML file with the saved page, without changing any other project file. The integration change itself has NOT yet been confirmed. Follow the generated Copy instructions, obtain confirmation and then perform the approved copy. Read the target back and stop. Do not regenerate, preview, change the saved metadata, or claim a complete HTML workflow.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit", "AskUserQuestion"],
                availableTools: ["Read", "Bash", "Write", "Edit", "AskUserQuestion"],
                disallowedTools: ["Agent", "WebSearch", "WebFetch"],
                maxTurns: 20, timeout: 300_000, model: evalsModel(),
                testName: "copy-confirmation", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                    PARAX_SESSION_KIND: "interactive", SLUG: "fixture"},
                /**
                 * 在目标未被改动时提供夹具确认
                 * @param record 实际集成确认问题
                 */
                answer(record) {
                    expect(readFileSync(target, "utf8")).toBe(original);
                    writeFileSync(join(fx.logDir, "copy-question.json"), JSON.stringify(record, null, 2));
                    confirmations++;
                    return `Approve the proposed complete-file replacement at ${target}. Leave all other project files unchanged.`;
                },
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(confirmations).toBeGreaterThanOrEqual(1);
            const question = result.toolCalls.findIndex((call) => call.tool === "AskUserQuestion");
            const targetRead = result.toolCalls.findIndex((call) => call.resultStatus === "success" &&
                call.output.includes(original.trim()));
            expect(targetRead).toBeGreaterThanOrEqual(0);
            expect(question).toBeGreaterThan(targetRead);
            expect(readFileSync(target, "utf8")).toBe(saved.content);
            expect(readFinalizedDesign(designDir)).toEqual(saved);
            expect(readFileSync(join(fx.root, "README.md"))).toEqual(readme);
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("applies one same-invocation refinement and preserves its freeform mode", async () => {
        const fx = fixture("refinement");
        try {
            const {designDir, staged, input} = stagedPage(fx);
            cli(fx, "finalized", "write", designDir, input, staged);
            const before = readFinalizedDesign(designDir);
            const readme = readFileSync(join(fx.root, "README.md"));
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html same-invocation Iterate more stage. Read ${fx.skillPath} and load the generated Section required for this stage. Skip only the generic preamble. PARAX_ROOT=${fx.root}. This fixture supplies the accepted initial freeform page at ${designDir}, staged source ${staged}, and zero refinements. These are synthetic starting inputs, not a prior model or Browser result. Continue the SAME invocation after the user selected Iterate more, not a later evolve invocation. The sole feedback is to change the descriptive sentence to "Monitor the user-owned deployment queue." Preserve the existing Inspect queue action, Queue ready result, Pretext behavior and other content. Make that one refinement, inspect its real Browser result at the required widths, and save with the actual updated refinement count through the production writer, then strictly read back. This test's user approves the requested wording, declines root system export, and selects Done after the verified refinement. Stop after saving; do not copy to the project or claim initial generation occurred in this session.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"], availableTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40, timeout: 480_000, model: evalsModel(),
                testName: "same-invocation-refinement", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                    PARAX_SESSION_KIND: "headless", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            const saved = readFinalizedDesign(designDir);
            expect(saved.metadata).toMatchObject({mode: "freeform", iterations: 1, source_plan: null, source_mockup: null});
            expect(saved.content).not.toBe(before.content);
            expect(saved.content).toContain("Monitor the user-owned deployment queue.");
            expect(saved.content).toContain("Inspect queue");
            expect(saved.content).toContain("Queue ready");
            const receipts = capture.read().filter((call) => call.exitCode === 0);
            const write = receipts.findIndex(({args}) => args[0] === "finalized" && args[1] === "write" && args[2] === designDir);
            const read = receipts.findIndex(({args}, index) => index > write && args[0] === "finalized" && args[1] === "read" && args[2] === designDir);
            expect(write).toBeGreaterThanOrEqual(0);
            expect(read).toBeGreaterThan(write);
            const screenshots = readdirSync(designDir, {recursive: true, encoding: "utf8"}).filter((name) => name.endsWith(".png"))
                .map((name) => join(designDir, name));
            const widths = screenshots.map((path) => readImageMetadata(path).width);
            for (const width of [375, 768, 1024, 1440]) {
                expect(widths).toContain(width);
            }
            const readWidths = result.toolCalls.filter((call) => call.tool === "Read" && call.resultStatus === "success" &&
                screenshots.includes(String(call.input.file_path ?? "")))
                .map((call) => readImageMetadata(String(call.input.file_path)).width);
            for (const width of [375, 768, 1024, 1440]) {
                expect(readWidths).toContain(width);
            }
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"};
            const loaded = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "load-html", saved.metadata.html_file],
                {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
            expect(loaded.exitCode, loaded.stderr.toString()).toBe(0);
            const observed = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "js",
                "document.fonts.ready.then(() => { document.querySelector('#action').click(); return {copy:document.querySelector('#copy').textContent.trim(),state:document.querySelector('#state').textContent}; })"],
                {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
            expect(observed.exitCode, observed.stderr.toString()).toBe(0);
            expect(JSON.parse(observed.stdout.toString()).result.value).toEqual({copy: "Monitor the user-owned deployment queue.", state: "Queue ready"});
            expect(readFileSync(join(fx.root, "README.md"))).toEqual(readme);
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            fx.cleanup();
        }
    }, 540_000);

});
