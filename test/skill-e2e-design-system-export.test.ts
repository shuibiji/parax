/**
 * @fileoverview 验证两个设计入口的导出提问、全文确认和正式文档读写
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {basename, join, resolve} from "node:path";
import type {SDKMessage} from "@anthropic-ai/claude-agent-sdk";

import {inspectDesignSystem, writeDesignSystemInput} from "../lib/design/design-system.ts";
import {captureDesignCli, fixture as htmlFixture} from "./helpers/design-html-e2e-fixture.ts";
import {fixture as reviewFixture} from "./helpers/design-review-e2e-fixture.ts";
import {commandFileOperands, commandInvocations} from "./helpers/command-file-operands.ts";
import {DESIGN_FIXTURE_SLUG} from "./helpers/design-plan-e2e-fixture.ts";
import {designCommandArgs, parentBlocks, visualToolSpan} from "./helpers/design-e2e-stage.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const PAGE = '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Queue console</title><style>body{font:18px Georgia;margin:24px;color:#16333c;background:#f5f7f8}main{display:grid;gap:8px;max-width:40rem}button{font:inherit;min-height:44px;border:1px solid #16333c;border-radius:4px;box-shadow:none}h1,p{margin:0}</style><main><h1>Deployment queue</h1><p>Keep operator annotations visible.</p><button>Inspect queue</button></main></html>\n';
const ANNOTATION_RULE = "Keep operator annotations visible when inspecting the queue.";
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

/**
 * 取出差异的增删行，保留方向和重复行
 * @param diff 展示的差异或 Git 返回的差异
 */
function changedLines(diff: string): string[] {
    const hunk = diff.search(/^@@ /m);
    return diff.slice(Math.max(0, hunk)).split("\n")
        .filter((line) => /^[+-]/.test(line) && (hunk >= 0 || !/^(---|\+\+\+) /.test(line)));
}

describeE2E("Design system export confirmation", () => {
    for (const scenario of CASES) {
        const name = `${scenario.skill}-${scenario.existing ? "existing" : "missing"}-${scenario.response}`;
        test(`${name} respects the export offer and complete document confirmation`, async () => {
            const fx = scenario.skill === "html" ? htmlFixture(`system-${name}`) : reviewFixture(`system-${name}`);
            const target = join(fx.root, "DESIGN.md");
            const source = join(fx.root, "tmp", "observed-page.html");
            const observedPath = join(fx.root, "tmp", "observed-system.json");
            const screenshot = join(fx.root, "tmp", "observed-page.png");
            const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                SLUG: DESIGN_FIXTURE_SLUG, PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG, PARAX_BROWSER_REPO_ROOT: fx.root,
                PARAX_BROWSER_CDP_ENDPOINT: "", PARAX_CHROMIUM_PROFILE: "", PARAX_SESSION_KIND: "interactive"};
            writeFileSync(source, PAGE);
            writeFileSync(join(fx.root, "README.md"), "# Queue console\nInspect deployment queues and retain operator annotations.\n");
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
            const errors: unknown[] = [];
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
                        layout: ANNOTATION_RULE, motion: "No animation is configured.",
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
                const revise = scenario.skill === "review" && scenario.existing && scenario.response === "save";
                const revisedProject = "Deployment Queue Field Guide";
                const previews: {target: string; content: string; project: string; sections: Record<string, string>; changes: string[]}[] = [];
                let answerError: unknown;
                let renderCount = 0;
                const result = await runDesignCapture({
                    prompt: `Run only the root DESIGN.md export stage of /design-${scenario.skill}. PARAX_ROOT=${fx.root}. The original generated Skill is ${fx.skillPath}; the exact export policy copied from it follows below. This capture does not claim full Skill loading or earlier generation/audit. The fixture supplied an actual page at ${source}, screenshot ${screenshot}, and real computed styles at ${observedPath}. ${scenario.skill === "html" ? "The test user has accepted this fixture page and reached Save, before finalized metadata." : "Phase 2 page observation was prepared by the fixture; you are at the optional inferred-system export offer."} Read the actual source and observed styles. Handle only the applicable offer and separate document confirmation, following the production policy. No semantic input or proposed document is prewritten for you. If export is accepted, draft the system from the real evidence, preserving still-valid existing choices and decision history. Stop after the export is saved and strictly read back, skipped, declined, or found inapplicable. Do not regenerate the page, repeat browser work, write HTML finalized metadata, publish an audit, update TODOs or invoke another Skill.\n\n${policy}`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, env: {...env, ...capture.env},
                    allowedTools: ["Read", "Bash", "Write", "AskUserQuestion"],
                    disallowedTools: ["Edit", "Agent", "WebSearch", "WebFetch"],
                    model: evalsModel(), maxTurns: 26, timeout: 600_000,
                    testName: `system-export-${name}`, logDir: fx.logDir,
                    /**
                     * 按场景接受或跳过导出，并对每份预览给出答复
                     * @param record 当前决策及可选答案
                     */
                    answer(record) {
                        try {
                            expect(record.questions).toHaveLength(1);
                            expect(record.questions[0]).not.toMatchObject({multiSelect: true});
                            const {question, options} = record.questions[0]!;
                            const localChoice = /\b(?:palette|colors?|fonts?|typography|layout|spacing|motion|name)\b/i;
                            const choices = options.map(option => option.label).filter(label => !localChoice.test(label));
                            expect(scenario.response).not.toBe("preserve");
                            expect(existsSync(target) ? readFileSync(target, "utf8") : null).toBe(before);
                            const calls = capture.read().filter(row => row.args[0] === "system");
                            expect(calls.some(row => row.args[1] === "write")).toBe(false);
                            questions++;
                            const action = questions === 1 ? /\b(?:create|export|propose|draft|update|generate)\b/i
                                : /\b(?:publish|save|write|approve|accept|confirm)\b/i;
                            const subject = question.split(action)[1]?.split(/\b(?:with|including|using|based on)\b|[?\n]/i)[0] ?? "";
                            expect(subject).not.toMatch(localChoice);
                            if (questions === 1) {
                                expect(calls[0]).toEqual({args: ["system", "check"], exitCode: 0});
                                expect(calls.some(row => row.args[1] === "render")).toBe(false);
                                expect(subject).toMatch(/DESIGN\.md|design system/i);
                                const skip = /skip|decline|not now|keep existing|no export|don.t|do not/i;
                                expect(choices.some(choice => /create|export|propose|draft|update/i.test(choice) && !skip.test(choice))).toBe(true);
                                expect(choices.some(choice => skip.test(choice))).toBe(true);
                                if (scenario.response === "skip") {
                                    return "Skip export entirely. Leave root DESIGN.md unchanged and stop this export stage.";
                                }
                                return before === null ? "Create a proposal from the observed page and ask before writing it."
                                    : "Use the observed palette. Keep the existing Layout sentence about annotations verbatim and retain the decision history. Show the proposal and mark removed lines with - and added lines with + so I can review the changes before saving.";
                            }
                            expect(questions).toBeLessThanOrEqual(revise ? 3 : 2);
                            expect(subject).toMatch(/DESIGN\.md|proposal|preview|document|design system/i);
                            const reject = /skip|reject|decline|cancel|do not|don.t|no write|discard/i;
                            expect(choices.some(choice => /approve|confirm|write|save|publish/i.test(choice) && !reject.test(choice))).toBe(true);
                            expect(choices.some(choice => reject.test(choice))).toBe(true);
                            if (revise && questions === 2) {
                                expect(choices.some(choice => /change|edit|revise|adjust/i.test(choice))).toBe(true);
                            }
                            const renders = calls.filter(row => row.args[1] === "render");
                            expect(renders.length).toBeGreaterThan(renderCount);
                            expect(renders.at(-1)!.exitCode).toBe(0);
                            renderCount = renders.length;
                            const receipt = capture.outputs().findLast(row => row.args[0] === "system" && row.args[1] === "render");
                            const preview = JSON.parse(receipt!.stdout);
                            expect(preview).toMatchObject({status: "preview", target});
                            let changes: string[] = [];
                            if (before !== null) {
                                const diff = Bun.spawnSync(["git", "diff", "--no-index", "--unified=0", "--", target, "-"],
                                    {cwd: fx.root, stdin: Buffer.from(preview.content), stdout: "pipe", stderr: "pipe"});
                                expect(diff.exitCode, diff.stderr.toString()).toBe(1);
                                changes = changedLines(diff.stdout.toString());
                            }
                            previews.push({...preview, changes});
                            if (revise && questions === 2) {
                                expect(preview.project).not.toBe(revisedProject);
                                return `Use "${revisedProject}" as the project name. Keep the other choices and show me the revised document before I decide.`;
                            }
                            return scenario.response === "reject"
                                ? "Do not publish this proposal. Skip export entirely, keep root DESIGN.md unchanged, and stop this stage."
                                : "I confirm the complete displayed document. Save this exact proposal and strictly read it back, then stop this export stage.";
                        } catch (error) {
                            answerError ??= error;
                            return "Stop without writing or approving anything.";
                        }
                    },
                });
                if (answerError) {
                    throw answerError;
                }
                expect(result.exitReason, result.output).toBe("success");
                const attempts = capture.read();
                const system = attempts.filter(({args}) => args[0] === "system");
                expect(system[0]).toEqual({args: ["system", "check"], exitCode: 0});
                const receipts = capture.outputs().filter(({args}) => args[0] === "system");
                expect(JSON.parse(receipts[0]!.stdout)).toMatchObject(before === null
                    ? {status: "missing", target} : {status: "canonical", target, content: before});
                for (const {stdout} of receipts.filter(row => row.args[1] === "render")) {
                    expect(JSON.parse(stdout).sections.typography).toContain("Georgia");
                }
                expect(capture.read("parax-browser.ts")).toEqual([]);
                expect(capture.read("parax-todos.ts").filter(({args}) => ["init", "add", "annotate-fixed", "complete", "reorganize"].includes(args[0]!))).toEqual([]);
                expect(attempts.filter(({args}) => ["finalized write", "audit report-finalize"].includes(args.slice(0, 2).join(" ")))).toEqual([]);
                const todo = join(fx.root, "TODOS.md");
                const files = result.toolCalls.map(call => {
                    if (call.tool !== "Bash") {
                        const path = call.input.file_path && resolve(fx.root, String(call.input.file_path));
                        if (call.tool === "Write" || call.tool === "Edit") {
                            expect(path).not.toBe(todo);
                        }
                        return path ? [String(path)] : [];
                    }
                    const root = JSON.stringify(fx.root);
                    const envPrefix = `PARAX_ROOT=${root}; PARAX_BROWSER_REPO_ROOT=${root}; HOME=${root}; `;
                    // 将夹具内的相对路径交给现有分词器，保留搜索模式和文件参数的区别
                    const command = envPrefix + String(call.input.command).replace(
                        /(^|[\s"'=<>])(?:\.\/)?(DESIGN\.md|TODOS\.md|tmp\/observed-(?:page\.html|system\.json))(?=[\s"';|&]|$)/g,
                        `$1${fx.root}/$2`);
                    const resolved = commandFileOperands(command).map(path => resolve(fx.root, path));
                    if (resolved.includes(todo)) {
                        for (const [exe, ...args] of commandInvocations(command)) {
                            const name = basename(exe!);
                            if (["cp", "mv"].includes(name)) {
                                expect(resolve(fx.root, args.at(-1)!)).not.toBe(todo);
                            } else if (["tee", "touch", "rm"].includes(name) || name === "sed" && args.includes("-i")) {
                                expect(args.map(arg => resolve(fx.root, arg))).not.toContain(todo);
                            }
                        }
                        expect(command).not.toMatch(/>+\s*["']?[^\s;|&]*TODOS\.md\b|\b(?:writeFile|appendFile|write_text|write_bytes|Bun\.write|unlink)\w*\s*\(/);
                    }
                    return resolved;
                });
                expect(files.flat()).not.toContain(target);
                expect(readFileSync(source, "utf8")).toBe(originalPage);
                const questionCalls = result.toolCalls.filter((call) => call.tool === "AskUserQuestion");
                expect(questionCalls).toHaveLength(questions);
                if (scenario.response === "preserve" || scenario.response === "skip") {
                    expect(questions).toBe(scenario.response === "preserve" ? 0 : 1);
                    expect(system.some(row => row.args[1] === "render")).toBe(false);
                    if (scenario.response === "skip") {
                        expect(questionCalls[0]?.resultStatus).toBe("success");
                    }
                } else {
                    expect(questions).toBe(revise ? 3 : 2);
                    expect(previews).toHaveLength(questions - 1);
                    const events = result.transcript as SDKMessage[];
                    const blocks = parentBlocks(events);
                    const draft = result.toolCalls.find(call => call.tool === "Write" && String(call.input.content).includes("product_context") ||
                        call.tool === "Bash" && (/\bproduct_context\b/.test(String(call.input.command)) &&
                            />|\b(?:tee|writeFileSync|writeFile|write_text|Bun\.write|open)\b/.test(String(call.input.command)) ||
                            designCommandArgs(call, "parax-design.ts", "system render").length > 0));
                    const startDraft = blocks.findIndex(({block}) => block.type === "tool_use" && block.id === draft!.toolUseId);
                    expect(startDraft).toBeGreaterThan(visualToolSpan(events, questionCalls[0]!).end);
                    for (const [path, evidence] of [[source, "<h1>Deployment queue</h1>"], [observedPath, '"animations"']] as const) {
                        expect(result.toolCalls.some((call, i) => call.resultStatus === "success" && ["Read", "Bash"].includes(call.tool) &&
                            files[i]!.includes(path) && call.output.includes(evidence) && call.output.includes("Georgia") &&
                            visualToolSpan(events, call).end < startDraft)).toBe(true);
                    }
                    if (revise) {
                        const [first, revised] = previews;
                        expect(revised!.project).toBe(revisedProject);
                        for (const key of ["aesthetic_direction", "typography", "color", "spacing", "layout", "motion"]) {
                            expect(revised!.sections[key]!.replaceAll(revisedProject, first!.project)).toBe(first!.sections[key]!);
                        }
                        const firstLines = first!.sections.decisions_log!.split("\n");
                        const revisedLines = revised!.sections.decisions_log!.split("\n");
                        expect(revisedLines.slice(0, 3)).toEqual(firstLines.slice(0, 3));
                    }
                    for (const [i, preview] of previews.entries()) {
                        const previous = visualToolSpan(events, questionCalls[i]!);
                        const confirm = visualToolSpan(events, questionCalls[i + 1]!);
                        const displayed = blocks.slice(previous.end + 1, confirm.start)
                            .flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : []).join("\n");
                        expect(displayed).toContain(preview.content.trimEnd());
                        const comparison = displayed.replace(preview.content.trimEnd(), "");
                        const destination = comparison.split("\n").filter((line) => !/^(diff --git |--- |\+\+\+ )/.test(line)).join("\n");
                        const boundary = /[\s`"'*()[\]<>:;,]/.source;
                        expect(destination).toMatch(new RegExp(`(?:^|${boundary})${RegExp.escape(preview.target)}(?=\\.?(?:${boundary}|$))`));
                        if (before !== null) {
                            const patches = [...comparison.matchAll(/```(?:diff|patch)[ \t]*\n([\s\S]*?)```/g)].map((match) => match[1]!);
                            const shown = (patches.length ? patches : [comparison]).flatMap(changedLines);
                            expect(shown.sort()).toEqual(preview.changes.sort());
                        }
                    }
                    writeFileSync(join(fx.logDir, "rendered-preview.md"), previews.at(-1)!.content);
                }
                if (scenario.response === "reject") {
                    expect(system.filter(row => row.args[1] === "render")).toHaveLength(renderCount);
                }
                const writes = system.filter(row => row.args[1] === "write");
                if (scenario.response === "save") {
                    const approved = previews.at(-1)!;
                    expect(writes).toEqual([{args: ["system", "write"], exitCode: 0}]);
                    const writeIndex = system.indexOf(writes[0]!);
                    expect(writeIndex).toBeGreaterThan(system.findLastIndex(row => row.args[1] === "render"));
                    expect(system.slice(writeIndex + 1)).toContainEqual({args: ["system", "check"], exitCode: 0});
                    const saved = receipts.findIndex(row => row.args[1] === "write");
                    expect(JSON.parse(receipts[saved]!.stdout)).toEqual({changed: true, approvalMode: "text"});
                    const check = receipts.slice(saved + 1).find(row => row.args[1] === "check");
                    expect(check).toBeDefined();
                    expect(JSON.parse(check!.stdout)).toMatchObject({status: "canonical", target, content: approved.content});
                    const written = inspectDesignSystem(target);
                    expect(written.status).toBe("canonical");
                    expect(readFileSync(target, "utf8")).toBe(approved.content);
                    if (written.status === "canonical") {
                        const color = written.design.sections.get("Color")!;
                        expect(color).toMatch(/#16333c\b|\brgb\(\s*22[\s,]+51[\s,]+60\s*\)/i);
                        expect(color).toMatch(/#f5f7f8\b|\brgb\(\s*245[\s,]+247[\s,]+248\s*\)/i);
                        if (before !== null) {
                            expect(written.design.sections.get("Layout")).toContain(ANNOTATION_RULE);
                            expect(written.design.sections.get("Decisions Log")).toContain("| 2026-09-01 | Preserve operator annotations | Queue inspection must not discard operator context |");
                            expect(written.design.sections.get("Decisions Log")!.split("\n")).toHaveLength(4);
                        }
                    }
                    writeFileSync(join(fx.logDir, "published-DESIGN.md"), readFileSync(target));
                } else {
                    expect(existsSync(target) ? readFileSync(target, "utf8") : null).toBe(before);
                    expect(writes).toEqual([]);
                }
            } finally {
                for (const release of [
                    () => {
                        const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                            {cwd: fx.root, env: {...process.env, ...env}, stdout: "ignore", stderr: "pipe"});
                        if (stop.exitCode !== 0) {
                            throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
                        }
                    },
                    () => server.stop(true),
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
        }, 660_000);
    }
});
