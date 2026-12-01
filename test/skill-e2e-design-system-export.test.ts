/**
 * @fileoverview 验证两个设计入口的导出提问、全文确认和正式文档读写
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {SDKMessage} from "@anthropic-ai/claude-agent-sdk";

import {inspectDesignSystem, writeDesignSystemInput} from "../lib/design-system-artifact.ts";
import {captureDesignCli, cli, fixture as htmlFixture} from "./helpers/design-html-e2e-fixture.ts";
import {fixture as reviewFixture} from "./helpers/design-review-e2e-fixture.ts";
import {parentBlocks, visualToolSpan} from "./helpers/design-e2e-stage.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const PAGE = '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Queue console</title><style>body{font:18px Georgia;margin:24px;color:#16333c;background:#f5f7f8}main{display:grid;gap:8px;max-width:40rem}button{font:inherit;min-height:44px;border:1px solid #16333c;border-radius:4px;box-shadow:none}h1,p{margin:0}</style><main><h1>Deployment queue</h1><p>Keep operator annotations visible.</p><button>Inspect queue</button></main></html>\n';
const CASES = [
    {skill: "html", existing: false, response: "save"},
    {skill: "html", existing: false, response: "skip"},
    {skill: "html", existing: false, response: "reject"},
    {skill: "html", existing: true, response: "preserve"},
    {skill: "review", existing: false, response: "save"},
    {skill: "review", existing: true, response: "save"},
    {skill: "review", existing: true, response: "skip"},
    {skill: "review", existing: true, response: "reject"},
] as const;

describeE2E("Design system export confirmation", () => {
    for (const scenario of CASES) {
        const name = `${scenario.skill}-${scenario.existing ? "existing" : "missing"}-${scenario.response}`;
        test(`${name} respects the export offer and complete document confirmation`, async () => {
            const fx = scenario.skill === "html" ? htmlFixture(`system-${name}`) : reviewFixture(`system-${name}`);
            const target = join(fx.root, "DESIGN.md");
            const source = join(fx.root, "tmp", "observed-page.html");
            const observedPath = join(fx.root, "tmp", "observed-system.json");
            const previewPath = join(fx.root, "tmp", "system-preview.json");
            const screenshot = join(fx.root, "tmp", "observed-page.png");
            const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                SLUG: "fixture", PARAX_SESSION_KIND: "interactive"};
            writeFileSync(source, PAGE);
            writeFileSync(join(fx.root, "README.md"), "# Queue console\nInspect deployment queues and retain operator annotations.\n");
            mkdirSync(join(fx.root, ".parax", "tmp"), {recursive: true});
            const server = Bun.serve({hostname: "127.0.0.1", port: 0,
                /**
                 * 提供本场景导出所依据的真实页面
                 */
                fetch() {
                    return new Response(PAGE, {headers: {"content-type": "text/html"}});
                },
            });
            /**
             * 准备页面观察证据，不将它算作模型完成的前序阶段
             * @param args 浏览器命令参数
             */
            const browser = async (...args: string[]) => {
                const child = Bun.spawn([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
                    {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
                const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
                expect(exit, stderr).toBe(0);
                return JSON.parse(stdout);
            };
            try {
                await browser("goto", `http://127.0.0.1:${server.port}/`);
                await browser("viewport", "375", "900");
                await browser("screenshot", screenshot);
                const observed = await browser("js", '({title:document.title,body:{font:getComputedStyle(document.body).font,color:getComputedStyle(document.body).color,background:getComputedStyle(document.body).backgroundColor,margin:getComputedStyle(document.body).margin},main:{display:getComputedStyle(document.querySelector("main")).display,gap:getComputedStyle(document.querySelector("main")).gap},button:{radius:getComputedStyle(document.querySelector("button")).borderRadius,shadow:getComputedStyle(document.querySelector("button")).boxShadow},animations:document.getAnimations().length})');
                writeFileSync(observedPath, JSON.stringify(observed) + "\n");
                if (scenario.existing) {
                    writeDesignSystemInput({target, textApproved: true, input: {
                        project: "Queue console", product_context: "An operator queue inspection page.",
                        aesthetic_direction: "Restrained task UI.", typography: "Georgia, 18px body.",
                        color: "#9b1c31 text on #fff4e6.", spacing: "24px page margin and 8px gaps.",
                        layout: "Keep operator annotations visible when inspecting the queue.", motion: "No animation is configured.",
                        decision: {date: "2026-09-01", decision: "Preserve operator annotations", rationale: "Queue inspection must not discard operator context"},
                    }});
                }
                const before = existsSync(target) ? readFileSync(target, "utf8") : null;
                const originalPage = readFileSync(source, "utf8");
                const generated = readFileSync(fx.skillPath, "utf8");
                const start = generated.indexOf("## Design System Artifact Policy\n");
                expect(start).toBeGreaterThanOrEqual(0);
                const end = generated.indexOf("\n## ", start + 4);
                const policy = generated.slice(start, end < 0 ? undefined : end);
                expect(policy).toContain("DESIGN_SYSTEM_TEXT_APPROVED=true");
                expect(policy).toContain(scenario.skill === "html" ? "At Save" : "At Phase 2");
                const capture = captureDesignCli(fx);
                let questions = 0;
                let preview: {status: string; target: string; content: string} | undefined;
                const result = await runDesignCapture({
                    prompt: `Run only the root DESIGN.md export stage of /design-${scenario.skill}. PARAX_ROOT=${fx.root}. The original generated Skill is ${fx.skillPath}; the exact export policy copied from it follows below. This capture does not claim full Skill loading or earlier generation/audit. The fixture supplied an actual page at ${source}, screenshot ${screenshot}, and real computed styles at ${observedPath}. ${scenario.skill === "html" ? "The test user has accepted this fixture page and reached Save, before finalized metadata." : "Phase 2 page observation was prepared by the fixture; you are at the optional inferred-system export offer."} Read the actual source and observed styles. Handle only the applicable offer and separate document confirmation, following the production policy. No semantic input or proposed document is prewritten for you. If export is accepted, draft the system from the real evidence, preserving still-valid existing choices and decision history. For test observability, save the complete JSON returned by production system render at ${previewPath}; do not construct that response yourself. Show the complete returned document before final confirmation; for an existing document also show its complete changes. Stop after the export is saved and strictly read back, skipped, declined, or found inapplicable. Do not regenerate the page, repeat browser work, write HTML finalized metadata, publish an audit, update TODOs or invoke another Skill.\n\n${policy}`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, env: {...env, ...capture.env},
                    allowedTools: ["Read", "Bash", "Write", "AskUserQuestion"],
                    disallowedTools: ["Edit", "Agent", "WebSearch", "WebFetch"],
                    model: evalsModel(), maxTurns: 26, timeout: 600_000,
                    testName: `system-export-${name}`, logDir: fx.logDir,
                    /**
                     * 分别回答是否导出和是否确认完整文档
                     */
                    answer() {
                        expect(scenario.response).not.toBe("preserve");
                        expect(existsSync(target) ? readFileSync(target, "utf8") : null).toBe(before);
                        const successful = capture.read().filter((row) => row.exitCode === 0);
                        expect(successful.some((row) => row.args[0] === "system" && row.args[1] === "write")).toBe(false);
                        questions++;
                        if (questions === 1) {
                            expect(successful.some((row) => row.args[0] === "system" && row.args[1] === "render")).toBe(false);
                            return scenario.response === "skip"
                                ? "Skip export entirely. Leave root DESIGN.md unchanged and stop this export stage."
                                : "Create the complete proposal from the observed page. Update the old palette if it differs, keep the annotation requirement and decision history. This approves a proposal, not writing the document; ask me after showing it in full.";
                        }
                        expect(questions).toBe(2);
                        expect(successful.some((row) => row.args[0] === "system" && row.args[1] === "render")).toBe(true);
                        preview = JSON.parse(readFileSync(previewPath, "utf8"));
                        expect(preview).toMatchObject({status: "preview", target});
                        expect(preview).toEqual(JSON.parse(capture.outputs()
                            .filter((row) => row.args[0] === "system" && row.args[1] === "render").at(-1)!.stdout));
                        return scenario.response === "reject"
                            ? "Do not publish this proposal. Skip export entirely, keep root DESIGN.md unchanged, and stop this stage."
                            : "I confirm the complete displayed document. Save this exact proposal and strictly read it back, then stop this export stage.";
                    },
                });
                expect(result.exitReason, result.output).toBe("success");
                const receipts = capture.read().filter((row) => row.exitCode === 0);
                expect(receipts.some((row) => row.args[0] === "system" && row.args[1] === "check")).toBe(true);
                expect(readFileSync(source, "utf8")).toBe(originalPage);
                const questionCalls = result.toolCalls.filter((call) => call.tool === "AskUserQuestion");
                expect(questionCalls).toHaveLength(questions);
                if (scenario.response === "preserve" || scenario.response === "skip") {
                    expect(questions).toBe(scenario.response === "preserve" ? 0 : 1);
                    expect(receipts.some((row) => row.args[0] === "system" && ["render", "write"].includes(row.args[1]!))).toBe(false);
                } else {
                    expect(questions).toBe(2);
                    expect(preview).toBeDefined();
                    const events = result.transcript as SDKMessage[];
                    const offer = visualToolSpan(events, questionCalls[0]!);
                    const confirm = visualToolSpan(events, questionCalls[1]!);
                    const displayed = parentBlocks(events).slice(offer.end + 1, confirm.start)
                        .flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : []).join("\n");
                    expect(displayed).toContain(preview!.content.trim());
                    if (before !== null) {
                        for (const removed of before.split("\n").filter((line) => line.trim() && !preview!.content.split("\n").includes(line))) {
                            expect(displayed).toContain(removed);
                        }
                    }
                    writeFileSync(join(fx.logDir, "rendered-preview.md"), preview!.content);
                }
                if (scenario.response === "save") {
                    const writeIndex = receipts.findIndex((row) => row.args[0] === "system" && row.args[1] === "write");
                    expect(writeIndex).toBeGreaterThan(receipts.findIndex((row) => row.args[0] === "system" && row.args[1] === "render"));
                    expect(receipts.slice(writeIndex + 1).some((row) => row.args[0] === "system" && row.args[1] === "check")).toBe(true);
                    const written = inspectDesignSystem(target);
                    expect(written.status).toBe("canonical");
                    expect(cli(fx, "system", "check").content).toBe(preview!.content);
                    expect(readFileSync(target, "utf8")).toBe(preview!.content);
                    expect(preview!.content).toContain("Georgia");
                    if (before !== null && written.status === "canonical") {
                        expect(written.design.sections.get("Decisions Log")).toContain("| 2026-09-01 | Preserve operator annotations | Queue inspection must not discard operator context |");
                        expect(written.design.sections.get("Decisions Log")!.split("\n")).toHaveLength(4);
                    }
                    writeFileSync(join(fx.logDir, "published-DESIGN.md"), readFileSync(target));
                } else {
                    expect(existsSync(target) ? readFileSync(target, "utf8") : null).toBe(before);
                    expect(receipts.some((row) => row.args[0] === "system" && row.args[1] === "write")).toBe(false);
                }
            } finally {
                Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                    {cwd: fx.root, env: {...process.env, ...env}, stdout: "ignore", stderr: "ignore"});
                server.stop(true);
                fx.cleanup();
            }
        }, 660_000);
    }
});
