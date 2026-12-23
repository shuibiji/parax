/**
 * @fileoverview 验证 HTML 预览阶段的真实浏览器和四宽检查
 */
import {describe, expect, test} from "bun:test";
import {realpathSync, writeFileSync} from "node:fs";
import {join, normalize, sep} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {fixtureDesignRow} from "./helpers/design-plan-e2e-fixture.ts";
import {captureDesignCli, cli, fixture, template} from "./helpers/design-html-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

describeE2E("Design HTML preview", () => {
    test("inspects an approved staged page in the real Browser without claiming delivery", async () => {
        const fx = fixture("template-preview");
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
                prompt: `Automated /design-html preview-stage test. Read ${fx.skillPath} and follow its stage-loading instructions for this prepared preview. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact user-approved staged HTML is ${staged}, in design directory ${designDir}; it has not been visually verified in this session. Use the real production Browser to inspect screenshots at 375, 768, 1024 and 1440, inspect the rendered Pretext measurements and overflow, activate Inspect queue, check keyboard focus, Console and network. For observability return a Browser js object with numeric lineCount and height from #copy.dataset and a boolean overflow for horizontal overflow. Use Browser press Tab to reach the button and immediately return document.activeElement.id via Browser js before clicking. Read actual screenshot pixels and report the checks that actually ran. Fix only a problem actually observed, if any. Stop after preview, do not write finalized metadata, copy to the project or claim delivery.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                availableTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40, timeout: 480_000, model: evalsModel(),
                testName: "approved-template-preview", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, ["preview-and-finalize.md"])).toEqual([]);
            const calls = capture.commands();
            for (const command of ["parax-browser.ts status", "parax-browser.ts responsive", "parax-browser.ts click",
                "parax-browser.ts js", "parax-browser.ts console", "parax-browser.ts network"]) {
                expect(calls).toContain(command);
            }
            expect(calls).toContain("375,768,1024,1440");
            expect(calls).not.toContain("finalized write");
            const browser = capture.outputs("parax-browser.ts");
            const proof = browser.flatMap(({args, stdout}, index) => {
                if (args[0] !== "js") {
                    return [];
                }
                const response = JSON.parse(stdout);
                expect(response).toMatchObject({ok: true, command: "js"});
                return [{index, script: args[1]!, value: response.result.value}];
            });
            expect(JSON.stringify(proof.map(({value}) => value))).toContain("Queue ready");
            const layout = proof.find(({script, value}) => script.includes("dataset") && value?.lineCount && "overflow" in value)?.value;
            expect(layout).toMatchObject({lineCount: expect.any(Number), height: expect.any(Number), overflow: false});
            expect(layout.lineCount).toBeGreaterThan(0);
            expect(layout.height).toBe(layout.lineCount * 24);
            expect(proof.some(({index, script, value}) => script.includes("activeElement") && value === "action" &&
                browser[index - 1]?.args[0] === "press" && browser[index - 1]?.args[1] === "Tab")).toBe(true);
            const screenshots = browser
                .filter(({args}) => args[0] === "responsive")
                .flatMap(({stdout}) => {
                    const response = JSON.parse(stdout);
                    expect(response).toMatchObject({ok: true, command: "responsive"});
                    return response.result.captures as Array<{width: number; path: string}>;
                });
            for (const width of [375, 768, 1024, 1440]) {
                const screenshot = screenshots.filter((image) => image.width === width).at(-1);
                expect(screenshot).toBeDefined();
                expect(realpathSync(screenshot!.path).startsWith(realpathSync(join(fx.root, ".parax", "projects", "fixture", "browser")) + sep)).toBe(true);
                expect(readImageMetadata(screenshot!.path)).toMatchObject({mimeType: "image/png", width});
                expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === normalize(screenshot!.path))).toBe(true);
            }
            expect(fixtureDesignRow(designDir, "finalized")).toBeNull();
        } finally {
            Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore"});
            fx.cleanup();
        }
    }, 540_000);


});
