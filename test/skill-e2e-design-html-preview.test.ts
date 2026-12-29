/**
 * @fileoverview 验证 HTML 预览阶段的真实浏览器和四宽检查
 */
import {describe, expect, test} from "bun:test";
import {realpathSync, writeFileSync} from "node:fs";
import {join, normalize, sep} from "node:path";
import {pathToFileURL} from "node:url";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixtureDesignRow} from "./helpers/design-plan-e2e-fixture.ts";
import {captureDesignCli, cli, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {mainSessionBlocks, missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("Design HTML preview", () => {
    test("inspects an approved staged page in the real Browser without claiming delivery", async () => {
        const fx = fixture("template-preview");
        const errors: unknown[] = [];
        try {
            const designDir = cli(fx, "finalized", "prepare", "operations-dashboard").designDir as string;
            const source = join(fx.root, "approved-template.html");
            const staged = join(designDir, "candidate.html");
            writeFileSync(source, template());
            const inline = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design-html.ts"), "inline", source, staged],
                {cwd: fx.root, stdout: "pipe", stderr: "pipe"});
            expect(inline.exitCode, inline.stderr.toString()).toBe(0);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-html preview. PARAX_ROOT=${fx.root}. Follow ${fx.skillPath} and its stage-loading rules, skipping only the generic preamble. Preview the user-approved ${staged} in ${designDir}, not yet verified this session. Use production Browser, read screenshot pixels at 375, 768, 1024 and 1440 and check Console and network. Return Browser js measurements of rendered Pretext: numeric lineCount and height from #copy.dataset and boolean overflow for horizontal overflow. Use press Tab to focus Inspect queue, immediately return document.activeElement.id via js, click #action, then return #state text via js. Report actual checks and fix only observed problems. Stop after preview. No finalized write, project copy or delivery claim.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40, timeout: 480_000, model: evalsModel(),
                testName: "approved-template-preview", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            expect(capture.read().some(({args}) => args[0] === "finalized" && args[1] === "write")).toBe(false);
            const receipts = capture.outputs("parax-browser.ts");
            expect(receipts.some(({args}) => args[0] === "status")).toBe(true);
            const first = receipts.findIndex(({args}) => args[0] === "load-html" && args[1] === staged);
            expect(first).toBeGreaterThanOrEqual(0);
            const navigation = ["open", "goto", "load-html", "back", "forward", "tab-new", "tab-select", "tab-close"];
            for (const {args, stdout} of receipts.slice(first).filter(row => navigation.includes(row.args[0]!))) {
                expect(args).toEqual(["load-html", staged]);
                expect(JSON.parse(stdout).result.url).toBe(pathToFileURL(staged).href);
            }
            const browser = receipts.slice(receipts.findLastIndex(({args}) => args[0] === "load-html") + 1);
            const proof = browser.flatMap(({args, stdout}, index) => {
                if (args[0] !== "js") {
                    return [];
                }
                const response = JSON.parse(stdout);
                expect(response).toMatchObject({ok: true, command: "js"});
                return [{index, script: args[1]!, value: response.result.value}];
            });
            const layout = proof.find(({script, value}) => script.includes("dataset") && value?.lineCount && "overflow" in value)?.value;
            expect(layout).toMatchObject({lineCount: expect.any(Number), height: expect.any(Number), overflow: false});
            expect(layout.lineCount).toBeGreaterThan(0);
            expect(layout.height).toBe(layout.lineCount * 24);
            const focus = proof.find(({index, script, value}) => script.includes("activeElement") && value === "action" &&
                browser[index - 1]?.args[0] === "press" && browser[index - 1]?.args[1] === "Tab");
            expect(focus).toBeDefined();
            expect(JSON.parse(browser[focus!.index - 1]!.stdout).result.pressed).toBe(true);
            const click = browser.findIndex(({args}) => args[0] === "click" && args[1] === "#action");
            expect(click).toBeGreaterThan(focus!.index);
            expect(JSON.parse(browser[click]!.stdout).result.clicked).toBe(true);
            expect(proof.some(({index, script, value}) => index > click && script.includes("state") && value === "Queue ready")).toBe(true);
            for (const command of ["console", "network"]) {
                const check = browser.find(({args}) => args[0] === command);
                expect(JSON.parse(check!.stdout)).toMatchObject({ok: true, command, result: {entries: expect.any(Array)}});
            }
            const screenshots = browser
                .filter(({args}) => args[0] === "responsive")
                .flatMap(({args, stdout}) => {
                    const response = JSON.parse(stdout);
                    expect(response).toMatchObject({ok: true, command: "responsive"});
                    const images: {width: number; path: string}[] = response.result.captures;
                    return images.map(image => ({...image, args}));
                });
            const blocks = mainSessionBlocks(result.transcript);
            for (const width of [375, 768, 1024, 1440]) {
                const screenshot = screenshots.filter((image) => image.width === width).at(-1);
                expect(screenshot).toBeDefined();
                expect(realpathSync(screenshot!.path).startsWith(realpathSync(join(fx.root, ".parax", "projects", "fixture", "browser")) + sep)).toBe(true);
                expect(readImageMetadata(screenshot!.path)).toMatchObject({mimeType: "image/png", width});
                const shot = result.toolCalls.findLast(call => successfulDesignCommands([call], fx.root)
                    .split("\n").includes(`parax-browser.ts ${screenshot!.args.join(" ")}`));
                const end = blocks.findIndex(b => b.tool_use_id === shot!.toolUseId);
                expect(end).toBeGreaterThan(0);
                expect(result.toolCalls.some(call => call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === normalize(screenshot!.path) && blocks.findIndex(b => b.id === call.toolUseId) > end)).toBe(true);
            }
            expect(fixtureDesignRow(designDir, "finalized")).toBeNull();
        } finally {
            for (const release of [
                () => {
                    const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                        {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "pipe"});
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
