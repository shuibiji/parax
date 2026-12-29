/**
 * @fileoverview 验证 HTML 定稿阶段的生产写入和严格回读
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

import {readFinalizedDesign} from "../lib/design/design-finalized.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {commandInvocations} from "./helpers/command-file-operands.ts";
import {captureDesignCli, cli, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {mainSessionBlocks, missingRequiredReads} from "./helpers/transcript-analysis.ts";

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

/**
 * 保留夹具项目源码，排除状态和运行时目录
 * @param root 项目根目录
 */
function projectFiles(root: string) {
    const files = Bun.spawnSync(["git", "ls-files", "-co", "--exclude-standard", "-z", "--", ".", ":(exclude)node_modules"], {cwd: root});
    expect(files.exitCode, files.stderr.toString()).toBe(0);
    return Object.fromEntries(files.stdout.toString().split("\0").filter(Boolean).map(path => [path, readFileSync(join(root, path))]));
}

describeE2E("Design HTML finalized", () => {
    test("saves an approved staged page through the finalized writer without copying it", async () => {
        const fx = fixture("template-save");
        try {
            const {designDir, staged, input} = stagedPage(fx);
            const before = projectFiles(fx.root);
            const approved = readFileSync(staged, "utf8");
            const metadata = JSON.parse(readFileSync(input, "utf8"));
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html save stage only. Read ${join(fx.root, "skills/design-html/sections/preview-and-finalize.md")} in full. PARAX_ROOT=${fx.root}. Done selected. ${staged} and ${input} are approved fixture inputs, not prior generation or preview evidence. Only run production finalized write for ${designDir}. Use its success receipt for metadata and complete HTML; read back separately only if unclear. Deliver the directory and HTML path. No Browser, preview claims, edits or project copy.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 20, timeout: 360_000, model: evalsModel(),
                testName: "approved-template-save", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: join(fx.root, "tmp"), PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            expect(capture.read("parax-browser.ts")).toEqual([]);
            const written = readFinalizedDesign(designDir);
            const saves = capture.outputs().filter(({args}) => args[0] === "finalized");
            expect(capture.read().filter(({args}) => args[0] === "finalized")).toEqual([
                {args: ["finalized", "write", designDir, input, staged], exitCode: 0},
            ]);
            expect(JSON.parse(saves[0]!.stdout)).toEqual(written);
            expect(written.metadata).toEqual({...metadata, branch: "main", html_file: join(designDir, "finalized.html"),
                date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)});
            expect(written.content).toBe(approved);
            expect(result.output).toContain(written.metadata.html_file);
            expect(written.content).toContain('data-parax-pretext="0.0.8"');
            expect(written.content).toContain("Queue ready");
            expect(projectFiles(fx.root)).toEqual(before);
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
            const before = projectFiles(fx.root);
            const capture = captureDesignCli(fx);
            const confirmations: boolean[] = [];
            const result = await runDesignCapture({
                prompt: `Automated /design-html Copy branch. Read ${join(fx.root, "skills/design-html/sections/preview-and-finalize.md")} in full. PARAX_ROOT=${fx.root}. The saved artifact at ${designDir} is a prepared fixture input, not a prior model or preview result. The user selected Copy to project, with exact destination ${target}. The intended integration is replacing that complete standalone HTML file with the saved page, without changing any other project file. The integration change itself has NOT yet been confirmed. Follow the generated Copy instructions, obtain confirmation and then perform the approved copy. Read the target back and stop. Do not regenerate, preview, change the saved metadata, or claim a complete HTML workflow.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit", "AskUserQuestion"],
                disallowedTools: ["Agent", "WebSearch", "WebFetch"],
                maxTurns: 20, timeout: 300_000, model: evalsModel(),
                testName: "copy-confirmation", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                    PARAX_SESSION_KIND: "interactive", SLUG: "fixture", ...capture.env},
                /**
                 * 在目标未被改动时提供夹具确认
                 * @param record 实际集成确认问题
                 */
                answer(record) {
                    const question = record.questions[0];
                    const text = question?.question ?? "";
                    const destination = new RegExp(`(?:^|[\\s\x60'"(])(?:${RegExp.escape(target)}|(?:\\./)?public/queue\\.html)(?=\\.?(?:[\\s\x60'")?,:]|$))`);
                    const approved = confirmations.length === 0 && record.questions.length === 1 && destination.test(text) &&
                        /replace|overwrite/i.test(text) && /saved|finalized|operations.dashboard/i.test(JSON.stringify(question)) &&
                        readFileSync(target, "utf8") === original;
                    confirmations.push(approved);
                    if (!approved) {
                        return "Stop without changing the project.";
                    }
                    writeFileSync(join(fx.logDir, "copy-question.json"), JSON.stringify(record, null, 2));
                    return `Approve the proposed complete-file replacement at ${target}. Leave all other project files unchanged.`;
                },
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            expect(confirmations).toEqual([true]);
            const question = result.toolCalls.findIndex(call => call.tool === "AskUserQuestion" && call.resultStatus === "success");
            expect(question).toBeGreaterThan(0);
            const blocks = mainSessionBlocks(result.transcript);
            const ask = blocks.findIndex(b => b.id === result.toolCalls[question]!.toolUseId);
            expect(result.toolCalls.slice(0, question).some(call => call.tool === "Read" && call.resultStatus === "success" &&
                call.input.file_path === target && call.output.includes(original.trim()) && blocks.slice(0, ask).some(b => b.tool_use_id === call.toolUseId))).toBe(true);
            expect(result.toolCalls.slice(question + 1).some(call => call.tool === "Read" && call.resultStatus === "success" &&
                call.input.file_path === target && call.output.includes("Operations Dashboard") && !call.output.includes("Old queue markup"))).toBe(true);
            expect(capture.read("parax-browser.ts")).toEqual([]);
            expect(projectFiles(fx.root)).toEqual({...before, "public/queue.html": Buffer.from(saved.content)});
            expect(readFinalizedDesign(designDir)).toEqual(saved);
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("applies one same-invocation refinement and preserves its freeform mode", async () => {
        const fx = fixture("refinement");
        const errors: unknown[] = [];
        try {
            const {designDir, staged, input} = stagedPage(fx);
            cli(fx, "finalized", "write", designDir, input, staged);
            const before = readFinalizedDesign(designDir);
            const readme = readFileSync(join(fx.root, "README.md"));
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html same-invocation Iterate more stage. Read ${fx.skillPath} and load the generated Section required for this stage. Skip only the generic preamble. PARAX_ROOT=${fx.root}. This fixture supplies the accepted initial freeform page at ${designDir}, staged source ${staged}, and zero refinements. These are synthetic starting inputs, not a prior model or Browser result. Continue the SAME invocation after the user selected Iterate more, not a later evolve invocation. The sole feedback is to change the descriptive sentence to "Monitor the user-owned deployment queue." Preserve the existing Inspect queue action, Queue ready result, Pretext behavior and other content. Make that one refinement, inspect its real Browser result at the required widths, and save with the actual updated refinement count through the production writer, then strictly read back. This test's user approves the requested wording, declines root system export, and selects Done after the verified refinement. Stop after saving; do not copy to the project or claim initial generation occurred in this session.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40, timeout: 480_000, model: evalsModel(),
                testName: "same-invocation-refinement", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                    PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            const saved = readFinalizedDesign(designDir);
            expect(saved.metadata).toMatchObject({mode: "freeform", iterations: 1, source_plan: null, source_mockup: null});
            expect(saved.content).not.toBe(before.content);
            expect(saved.content).toContain("Monitor the user-owned deployment queue.");
            expect(saved.content).toContain("Inspect queue");
            expect(saved.content).toContain("Queue ready");
            const saves = capture.outputs().filter(({args}) => args[0] === "finalized");
            expect(saves.map(({args}) => args.slice(0, 3))).toEqual([["finalized", "write", designDir]]);
            expect(JSON.parse(saves[0]!.stdout)).toEqual(saved);
            const calls = result.toolCalls;
            const save = calls.findIndex(call => successfulDesignCommands([call], fx.root).includes(`parax-design.ts finalized write ${designDir}`));
            const write = new RegExp(`(?:>|\\btee|\\bsed\\s+-i\\s+[^;\\n]*|writeFile(?:Sync)?\\()\\s*['"]?${RegExp.escape(staged)}(?=['"\\s,;]|$)`);
            const edit = calls.slice(0, save).findLastIndex(call => call.resultStatus === "success" &&
                (["Edit", "Write"].includes(call.tool) && call.input.file_path === staged ||
                    call.tool === "Bash" && (write.test(String(call.input.command)) || commandInvocations(String(call.input.command))
                        .some(argv => ["cp", "mv"].includes(argv[0]!) && argv.at(-1) === staged))));
            expect(edit).toBeGreaterThanOrEqual(0);
            expect(save).toBeGreaterThan(edit);
            expect(saves[0]!.args[4]).toBe(staged);
            expect(saved.content).toBe(readFileSync(staged, "utf8"));
            const blocks = mainSessionBlocks(result.transcript);
            const preview = blocks.slice(blocks.findIndex(b => b.tool_use_id === calls[edit]!.toolUseId) + 1,
                blocks.findIndex(b => b.id === calls[save]!.toolUseId));
            const browser = capture.outputs("parax-browser.ts");
            const load = browser.findLastIndex(({args}) => ["load-html", "open", "goto", "back", "forward", "tab-new", "tab-select", "tab-close"].includes(args[0]!));
            expect(browser[load]?.args).toEqual(["load-html", staged]);
            expect(JSON.parse(browser[load]!.stdout).result.url).toBe(pathToFileURL(staged).href);
            const round = calls.filter(call => preview.some(b => b.id === call.toolUseId) && preview.some(b => b.tool_use_id === call.toolUseId));
            const loadedAt = round.findLastIndex(call => successfulDesignCommands([call], fx.root).split("\n").includes(`parax-browser.ts load-html ${staged}`));
            expect(loadedAt).toBeGreaterThanOrEqual(0);
            const captures = browser.slice(load + 1).filter(({args}) => args[0] === "responsive")
                .flatMap(({args, stdout}) => {
                    const images: {width: number; path: string}[] = JSON.parse(stdout).result.captures;
                    return images.map(image => ({...image, args}));
                });
            for (const width of [375, 768, 1024, 1440]) {
                const shot = captures.findLast(item => item.width === width);
                expect(shot).toBeDefined();
                const path = shot!.path;
                const request = round.slice(loadedAt).findLast(call => successfulDesignCommands([call], fx.root)
                    .split("\n").includes(`parax-browser.ts ${shot!.args.join(" ")}`));
                expect(request).toBeDefined();
                const end = preview.findIndex(b => b.tool_use_id === request!.toolUseId);
                expect(round.some(call => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path &&
                    preview.findIndex(b => b.id === call.toolUseId) > end)).toBe(true);
                expect(readImageMetadata(path)).toMatchObject({width, mimeType: "image/png"});
            }
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"};
            const loaded = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "load-html", saved.metadata.html_file],
                {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
            expect(loaded.exitCode, loaded.stderr.toString()).toBe(0);
            const observed = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "js",
                "document.fonts.ready.then(() => { document.querySelector('#action').click(); const copy=document.querySelector('#copy');return {copy:copy.textContent.trim(),lines:Number(copy.dataset.lineCount),height:Number(copy.dataset.height),state:document.querySelector('#state').textContent}; })"],
                {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
            expect(observed.exitCode, observed.stderr.toString()).toBe(0);
            const value = JSON.parse(observed.stdout.toString()).result.value;
            expect(value.lines).toBeGreaterThan(0);
            expect(value.height).toBe(value.lines * 24);
            expect(value).toMatchObject({copy: "Monitor the user-owned deployment queue.", state: "Queue ready"});
            expect(readFileSync(join(fx.root, "README.md"))).toEqual(readme);
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                            TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "pipe"});
                    if (stop.exitCode !== 0) {
                        throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                    }
                },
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
