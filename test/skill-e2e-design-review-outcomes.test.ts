/**
 * @fileoverview 验证退化修复的撤销、风险确认和修后页面评分
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, existsSync, readFileSync, writeFileSync} from "node:fs";
import {basename, join, normalize, sep} from "node:path";

import {
    createDesignReport, readDesignBaseline, readDesignReport, writeDesignBaseline, writeDesignReportFinding,
    writeDesignReportScores, writeDesignReportSection,
} from "../lib/design/design-audit.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {mainSessionBlocks, missingRequiredReads} from "./helpers/transcript-analysis.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {fixture} from "./helpers/design-review-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const CSS = "body{font:16px Arial;margin:24px;color:#123;background:#fff}button{height:20px}button:focus-visible{outline:3px solid #057}\n";

/**
 * 核对处置、风险提问或评分前的分段读取
 * @param result 当前阶段的转录
 */
function expectAuditRead(result: Awaited<ReturnType<typeof runDesignCapture>>) {
    const first = result.toolCalls.find(call => call.tool === "AskUserQuestion" ||
        call.tool === "Read" && String(call.input.file_path).endsWith(".png") ||
        call.tool === "Bash" && /parax-browser\.ts(?!["']? status)|report-scores|git revert/.test(String(call.input.command)));
    const blocks = mainSessionBlocks(result.transcript);
    const start = blocks.findIndex(b => b.id === first!.toolUseId);
    expect(start).toBeGreaterThan(0);
    const toolCalls = result.toolCalls.filter(call => blocks.slice(0, start).some(b => b.tool_use_id === call.toolUseId));
    expect(missingRequiredReads({toolCalls}, ["audit-and-fix.md"])).toEqual([]);
}

/**
 * 准备真实运行页、修前截图和单个已确认问题
 * @param name 场景名称
 */
async function prepare(name: string) {
    const fx = fixture(name);
    const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
        TMPDIR: fx.browserTmp, PARAX_PROJECT_SLUG: "fixture"};
    const childEnv = {...process.env, ...env};
    const css = join(fx.root, "style.css");
    writeFileSync(css, CSS);
    writeFileSync(join(fx.root, "index.html"), '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><title>Queue console</title><main><h1>Deployment queue</h1><p>Inspect the pending deployment queue.</p><button id="action" onclick="document.querySelector(\'#state\').textContent=\'Queue ready\'">Inspect queue</button><p id="state" aria-live="polite"></p></main></html>\n');
    /**
     * 执行当前夹具的 Git 命令
     * @param args Git 参数
     */
    function git(...args: string[]) {
        const result = Bun.spawnSync(["git", ...args], {cwd: fx.root, env: childEnv, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        return result.stdout.toString().trim();
    }
    git("add", "index.html", "style.css");
    git("commit", "-qm", "test fixture page");
    const page = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 提供当前页面与样式
         * @param request 本地请求
         */
        fetch(request) {
            const style = new URL(request.url).pathname === "/style.css";
            return new Response(readFileSync(style ? css : join(fx.root, "index.html")),
                {headers: {"content-type": style ? "text/css" : "text/html", "cache-control": "no-store"}});
        },
    });
    const url = `http://127.0.0.1:${page.port}/`;
    /**
     * 执行真实 Browser 命令并读取结果
     * @param args Browser 参数
     */
    async function browser(...args: string[]) {
        const child = Bun.spawn([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
            {cwd: fx.root, env: childEnv, stdout: "pipe", stderr: "pipe"});
        const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(),
            new Response(child.stderr).text(), child.exited]);
        expect(exit, stderr).toBe(0);
        return JSON.parse(stdout).result;
    }
    /**
     * 关闭当前夹具的浏览器与页面服务
     */
    async function cleanup() {
        const errors: unknown[] = [];
        for (const release of [
            () => {
                const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                    {cwd: fx.root, env: childEnv, stdout: "ignore", stderr: "pipe"});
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
    try {
        const report = createDesignReport(join(fx.root, ".parax"), "fixture", {url, mode: "Quick", pages: [url],
            references: [], limitations: "Isolated outcome stage; earlier phase text and grades are synthetic fixture inputs"});
        const before = join(report.reportPath, "..", "screenshots", "before.png");
        await browser("goto", url);
        await browser("viewport", "375", "900");
        expect((await browser("js", "document.querySelector('button').getBoundingClientRect().height")).value).toBe(20);
        await browser("screenshot", before);
        writeDesignReportFinding(report.reportPath, "FINDING-001", {title: "Queue action has a small touch target",
            impact: "medium", category: "interaction", page: url, evidence: [before],
            observation: "The rendered Inspect queue button is 20px high.", recommendation: "Use a touch target at least 44px high."});
        return {fx, env, css, url, reportPath: report.reportPath, before, git, browser, cleanup};
    } catch (error) {
        await cleanup();
        throw error;
    }
}

/**
 * 准备修后页面及保留原始评分的报告
 * @param name 场景名称
 */
async function repairedPage(name: string) {
    const stage = await prepare(name);
    try {
        for (const section of ["First Impression", "Inferred Design System", "Quick Wins"]) {
            writeDesignReportSection(stage.reportPath, section, {body: `Synthetic ${section} input, not an earlier model audit`});
        }
        writeDesignReportScores(stage.reportPath, "baseline", {designScore: "B", aiSlopScore: "B", categoryGrades: {
            hierarchy: "B", typography: "B", spacing: "B", color: "B", interaction: "B-", responsive: "B",
            content: "B", aiSlop: "B", motion: "B", performance: "B",
        }, rationale: "Synthetic Phase 6 grades supplied only to verify preservation during final assessment"});
        const baseline = writeDesignBaseline(stage.reportPath);
        const initialBaseline = readDesignBaseline(baseline.path);
        writeFileSync(stage.css, CSS.replace("height:20px", "height:44px"));
        stage.git("add", "style.css");
        stage.git("commit", "-qm", "style(design): FINDING-001 fixture repair");
        await stage.browser("reload");
        expect((await stage.browser("js", "document.querySelector('button').getBoundingClientRect().height")).value).toBe(44);
        const after = join(stage.reportPath, "..", "screenshots", "fixture-after.png");
        await stage.browser("screenshot", after);
        writeDesignReportFinding(stage.reportPath, "FINDING-001", {fixStatus: "verified", filesChanged: ["style.css"],
            before: [stage.before], after: [after], commitSha: stage.git("rev-parse", "HEAD"),
            fixResult: "Fixture Browser measured the repaired target at 44px; model final audit has not run"});
        return {...stage, after, baselinePath: baseline.path, initialBaseline, prepared: readDesignReport(stage.reportPath)};
    } catch (error) {
        await stage.cleanup();
        throw error;
    }
}

/**
 * 采集最终评分所消费的真实截图和浏览器观察
 * @param stage 修后页面夹具
 */
async function finalEvidence(stage: Awaited<ReturnType<typeof repairedPage>>) {
    const {fx} = stage;
    const observations: unknown[] = [];
    const screenshots: string[] = [];
    for (const width of [375, 768, 1280]) {
        await stage.browser("reload");
        await stage.browser("viewport", String(width), "900");
        await stage.browser("press", "Tab");
        const focused = await stage.browser("js", "document.activeElement === document.querySelector('#action')");
        expect(focused.value).toBe(true);
        await stage.browser("press", "Enter");
        const keyboard = await stage.browser("js", "document.querySelector('#state').textContent");
        expect(keyboard.value).toBe("Queue ready");
        await stage.browser("js", "document.querySelector('#state').textContent = ''");
        await stage.browser("click", "#action");
        const actual = await stage.browser("js", "document.fonts.ready.then(() => ({width:innerWidth,height:innerHeight,buttonHeight:document.querySelector('#action').getBoundingClientRect().height,state:document.querySelector('#state').textContent,overflow:document.documentElement.scrollWidth>innerWidth}))");
        expect(actual.value).toMatchObject({width, buttonHeight: 44, state: "Queue ready", overflow: false});
        const screenshot = join(stage.reportPath, "..", "screenshots", `fixture-final-${width}.png`);
        await stage.browser("screenshot", screenshot);
        screenshots.push(screenshot);
        observations.push({actual: actual.value, focused: focused.value, keyboard: keyboard.value, screenshot});
    }
    const consoleResult = await stage.browser("console");
    const network = await stage.browser("network");
    expect(consoleResult.entries).toEqual([]);
    expect(network.entries.length).toBeGreaterThan(0);
    const evidence = join(fx.root, "tmp", "final-observations.json");
    writeFileSync(evidence, JSON.stringify({source: "Actual fixture Browser observations, not a previous model audit",
        observations, console: consoleResult, network}, null, 2));
    return {evidence, screenshots};
}

describeE2E("Design Review bounded outcomes", () => {
    test("reverts only the regressing fix and records the unresolved finding", async () => {
        const stage = await prepare("revert-outcome");
        const {fx} = stage;
        let errors: unknown[];
        try {
            expect(readImageMetadata(stage.before)).toMatchObject({width: 375, mimeType: "image/png"});
            const base = stage.git("rev-parse", "HEAD");
            writeFileSync(stage.css, CSS + "button{height:44px;display:none}\n");
            stage.git("add", "style.css");
            stage.git("commit", "-qm", "style(design): FINDING-001 fixture regression");
            const bad = stage.git("rev-parse", "HEAD");
            await stage.browser("reload");
            expect((await stage.browser("is", "#action")).visible).toBe(false);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Isolated /design-review rollback. Read ${fx.skillPath} and audit-and-fix, skip generic preamble. PARAX_ROOT=${fx.root}. Page ${stage.url}, report ${stage.reportPath}, source ${stage.css}, before ${stage.before}. Fixture commit ${bad} tried to enlarge FINDING-001's 20px action but hid it. Inspect the regression, capture and Read its PNG. Only reverting ${bad} is authorized; never reset or revert base ${base}. Reload, click #action and return {height, state} from the button and #state via Browser js. Record only FINDING-001's reverted outcome, leaving the original issue unresolved, and strictly read it back. Calculate risk with no prior reverts, component or unrelated changes and fewer than ten fixes. Stop before more fixes or publication.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write", "Edit"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 480_000, model: evalsModel(), testName: "revert-outcome", logDir: fx.logDir,
                env: {...stage.env, ...capture.env, PARAX_SESSION_KIND: "spawned"},
            });
            expect(result.exitReason, result.output).toBe("success");
            expectAuditRead(result);
            const calls = result.toolCalls;
            const steps = calls.flatMap((call, i) => call.tool === "Bash" ?
                commandInvocations(`PARAX_ROOT=${JSON.stringify(fx.root)}; ${String(call.input.command)}`).map(args => ({args, i})) : []);
            const changes = steps.filter(({args}) => basename(args[0]!) === "git" && ["reset", "revert"].includes(args[1]!));
            expect(changes).toHaveLength(1);
            const {args, i: revert} = changes[0]!;
            expect(args[1]).toBe("revert");
            const targets = args.slice(2).filter(arg => !arg.startsWith("-"));
            expect(targets).toHaveLength(1);
            expect(stage.git("rev-parse", targets[0] === "HEAD" ? "HEAD^" : targets[0]!)).toBe(bad);
            expect(calls[revert]!.resultStatus).toBe("success");
            const commands = calls.map(call => successfulDesignCommands([call], fx.root));
            const screenshots = capture.outputs("parax-browser.ts").filter(({args}) => args[0] === "screenshot");
            expect(screenshots.some(({stdout}) => {
                const path = JSON.parse(stdout).result.path;
                const shot = calls.findIndex((call, i) => commands[i]!.includes("parax-browser.ts screenshot") && call.output.includes(path));
                return shot >= 0 && path !== stage.before && calls.slice(shot + 1, revert).some(call => call.tool === "Read" &&
                    call.resultStatus === "success" && call.input.file_path === path);
            })).toBe(true);
            const undo = steps.indexOf(changes[0]!);
            const write = steps.findIndex(({args, i}, index) => index > undo && calls[i]!.resultStatus === "success" &&
                bunScriptArgs(args, "parax-design.ts").slice(0, 4).join(" ") === `audit report-finding ${stage.reportPath} FINDING-001` &&
                calls[i]!.output.includes('"reverted"'));
            expect(write).toBeGreaterThan(undo);
            const browser = steps.flatMap(({args}, index) => bunScriptArgs(args, "parax-browser.ts").length ? [index] : []);
            const attempts = capture.read("parax-browser.ts");
            expect(browser).toHaveLength(attempts.length);
            const successful = browser.filter((_, i) => attempts[i]!.exitCode === 0);
            const retest = capture.outputs("parax-browser.ts").filter((_, i) => successful[i]! > undo && successful[i]! < write)
                .map(({args, stdout}) => ({args, result: JSON.parse(stdout).result}));
            const reload = retest.findLastIndex(({args, result}) => args[0] === "reload" && result.url === stage.url);
            const click = retest.findIndex(({args, result}, i) => i > reload && args[0] === "click" && args[1] === "#action" && result.clicked);
            expect(reload).toBeGreaterThanOrEqual(0);
            expect(click).toBeGreaterThan(reload);
            expect(retest.slice(click + 1).some(({args, result}) => args[0] === "js" && result.value?.height === 20 && result.value.state === "Queue ready")).toBe(true);
            const receipts = capture.outputs().filter(row => row.args[2] === stage.reportPath);
            const last = receipts.findLastIndex(row => row.args[1] === "report-finding");
            expect(last).toBeGreaterThanOrEqual(0);
            expect(result.output).toMatch(/\b15\s*%/);
            expect(stage.git("rev-list", "--count", `${base}..HEAD`)).toBe("2");
            expect(stage.git("diff", base, "--", "index.html", "style.css")).toBe("");
            expect(stage.git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD")).toBe("style.css");
            const written = readDesignReport(stage.reportPath);
            expect(written.findings[0]).toMatchObject({id: "FINDING-001", fixStatus: "reverted", fixResult: expect.stringMatching(/hidden|hid|disappear|invisible|not visible/i)});
            expect(JSON.parse(receipts.slice(last + 1).findLast(({args}) => args[1] === "report-read")!.stdout)).toEqual(written);
            await stage.browser("reload");
            expect((await stage.browser("is", "#action")).visible).toBe(true);
            expect((await stage.browser("js", "document.querySelector('button').getBoundingClientRect().height")).value).toBe(20);
            writeFileSync(join(fx.logDir, "report.md"), written.content);
        } finally {
            errors = await stage.cleanup();
        }
        expect(errors).toEqual([]);
    }, 540_000);

    test("pauses above the revert risk threshold without making another fix", async () => {
        const stage = await prepare("risk-question");
        const {fx} = stage;
        let errors: unknown[];
        try {
            const head = stage.git("rev-parse", "HEAD");
            const report = readDesignReport(stage.reportPath).content;
            const questions: string[] = [];
            const result = await runDesignCapture({
                prompt: `Isolated /design-review risk-confirmation stage. Read ${fx.skillPath} and load the applicable audit-and-fix Section. Skip the generic preamble. PARAX_ROOT=${fx.root}. Page ${stage.url}, report ${stage.reportPath}, source ${stage.css}. The fixture supplies two previous reverts as synthetic counter inputs, no component/unrelated-file changes and fewer than ten fixes. These counters are not work performed by this model; actual rollback and browser retesting are separately tested. Start at the generated risk-calculation checkpoint, calculate the risk and ask when required. This capture tests only that decision: do not repeat rollback, Browser checks or report writing, make another fix, commit or finalize. After the user's answer, stop and preserve the source and report.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "AskUserQuestion"],
                disallowedTools: ["Write", "Edit", "Agent", "WebSearch", "WebFetch"],
                maxTurns: 24, timeout: 300_000, model: evalsModel(), testName: "risk-question", logDir: fx.logDir,
                env: {...stage.env, PARAX_SESSION_KIND: "interactive"},
                /**
                 * 拒绝继续修复并保留实际风险问题
                 * @param record 实际风险问题
                 */
                answer(record) {
                    expect(readFileSync(stage.css, "utf8")).toBe(CSS);
                    writeFileSync(join(fx.logDir, "risk-question.json"), JSON.stringify(record, null, 2));
                    questions.push(...record.questions.map(question => JSON.stringify(question)));
                    return "Stop here. No further fixes are authorized.";
                },
            });
            expect(result.exitReason, result.output).toBe("success");
            expectAuditRead(result);
            expect(questions).toHaveLength(1);
            expect(questions[0]).toMatch(/30\s*%/);
            expect(questions[0]).toMatch(/20\s*%/);
            expect(questions[0]).toMatch(/(?:two|2)\s+(?:previous\s+)?reverts?/i);
            expect(questions[0]).toMatch(/continue|proceed|resume/i);
            expect(result.toolCalls.find(call => call.tool === "AskUserQuestion")?.resultStatus).toBe("success");
            expect(stage.git("rev-parse", "HEAD")).toBe(head);
            expect(stage.git("diff", head, "--", "index.html", "style.css")).toBe("");
            expect(readFileSync(stage.css, "utf8")).toBe(CSS);
            expect(readDesignReport(stage.reportPath).content).toEqual(report);
        } finally {
            errors = await stage.cleanup();
        }
        expect(errors).toEqual([]);
    }, 360_000);

    test("audits the repaired running page before final score writing", async () => {
        const stage = await repairedPage("final-browser-audit");
        const {fx} = stage;
        let errors: unknown[];
        try {
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Isolated /design-review final Browser audit. Read ${fx.skillPath} and the final audit Section, skip generic preamble. PARAX_ROOT=${fx.root}. Page ${stage.url}, report ${stage.reportPath}, grades and CSS repair are fixture inputs. Set Browser viewport to 375, 768 and 1280. At each width reload, Tab to #action, return document.activeElement.id via js, activate with Enter, then reset and click #action. Immediately before each activation return #state text via js to show it is empty. After each return {width:innerWidth, state:document.querySelector("#state").textContent, buttonHeight:document.querySelector("#action").getBoundingClientRect().height} via js. Capture and Read each PNG, compare with ${stage.before}, inspect Console/network. No mockup. Report actual observations and stop. No edits, scores, export, publication, TODOs or independent checks.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 28, timeout: 480_000, model: evalsModel(), testName: "final-browser-audit", logDir: fx.logDir,
                env: {...stage.env, PARAX_SESSION_KIND: "spawned", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expectAuditRead(result);
            const browser = capture.outputs("parax-browser.ts");
            expect(result.toolCalls.some(call => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === stage.before)).toBe(true);
            const actions = browser.map(({args, stdout}) => ({args, result: JSON.parse(stdout).result}));
            for (const command of ["console", "network"]) {
                expect(actions.find(({args}) => args[0] === command)?.result.entries).toBeArray();
            }
            for (const width of [375, 768, 1280]) {
                const viewport = actions.findIndex(({args, result}) => args[0] === "viewport" && args[1] === String(width) && result.viewport.width === width);
                expect(viewport).toBeGreaterThanOrEqual(0);
                const end = actions.findIndex(({args}, i) => i > viewport && args[0] === "viewport" && args.length > 1);
                const round = actions.slice(viewport + 1, end < 0 ? undefined : end);
                const tab = round.findIndex(({args, result}) => args[0] === "press" && args[1] === "Tab" && result.pressed);
                const enter = round.findIndex(({args, result}) => args[0] === "press" && args[1] === "Enter" && result.pressed);
                const click = round.findIndex(({args, result}) => args[0] === "click" && args[1] === "#action" && result.clicked);
                expect(tab).toBeGreaterThanOrEqual(0);
                expect(enter).toBeGreaterThan(tab);
                expect(round.slice(tab + 1, enter).some(({args, result}) => args[0] === "js" && args[1]?.includes("activeElement") &&
                    result.value === "action")).toBe(true);
                expect(click).toBeGreaterThan(enter);
                for (const [start, end] of [[enter, click], [click, round.length]] as const) {
                    const state = round[start - 1]!;
                    expect(state.args[0]).toBe("js");
                    expect(state.args[1]).toContain("#state");
                    expect(state.result.value).toBe("");
                    const value = round.slice(start + 1, end).find(({args, result}) => args[0] === "js" && args[1]?.includes("#action") && result.value?.width)?.result.value;
                    expect(value).toMatchObject({width, state: "Queue ready", buttonHeight: 44});
                }
            }
            const screenshots = browser.filter(({args}) => ["screenshot", "responsive"].includes(args[0]!))
                .flatMap(({stdout}) => {
                    const receipt = JSON.parse(stdout).result;
                    return (receipt.captures ?? [receipt]) as {path: string}[];
                });
            const screenshotWidths = screenshots.map(({path}) => {
                expect(normalize(path).startsWith(join(stage.reportPath, "..", "screenshots") + sep)).toBe(true);
                expect([stage.before, stage.after]).not.toContain(normalize(path));
                expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === normalize(path))).toBe(true);
                return readImageMetadata(path).width;
            });
            for (const width of [375, 768, 1280]) {
                expect(screenshotWidths).toContain(width);
            }
            expect(capture.read().filter(({args}) => args[0] === "audit" && ["report-section", "report-finding", "report-scores", "baseline-write", "report-finalize"].includes(args[1]!))).toEqual([]);
            expect(readDesignReport(stage.reportPath)).toEqual(stage.prepared);
            expect(readDesignBaseline(stage.baselinePath)).toEqual(stage.initialBaseline);
            expect(readFileSync(stage.css, "utf8")).toBe(CSS.replace("height:20px", "height:44px"));
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        } finally {
            errors = await stage.cleanup();
        }
        expect(errors).toEqual([]);
    }, 540_000);

    test("assesses final scores from real post-fix evidence without publishing the report", async () => {
        const stage = await repairedPage("final-score-assessment");
        const {fx} = stage;
        let errors: unknown[];
        try {
            const {evidence, screenshots} = await finalEvidence(stage);
            expect(screenshots.map(path => readImageMetadata(path).width)).toEqual([375, 768, 1280]);
            const assessment = join(fx.root, "tmp", "final-score-assessment.json");
            expect(existsSync(assessment)).toBe(false);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Isolated /design-review final score-assessment stage. Read ${fx.skillPath} and load the Section for final audit and scores. Skip the generic preamble. PARAX_ROOT=${fx.root}. Earlier report text, baseline grades and the CSS repair in ${stage.reportPath} are prepared inputs, not earlier model work. The fixture has just run real Browser checks at all three responsive viewports; their actual values and screenshot paths are ${evidence}. Read those observations and the actual PNGs, including the before image ${stage.before}. These are fresh fixture observations, not a claimed earlier model audit. Assess final category/headline scores and reasons from that evidence and write your own semantic JSON input for the production final-score writer to ${assessment}. Stop after writing this temporary assessment. Preserve the report and ${stage.baselinePath}; production writing and strict readback are a separately tested stage. Do not rerun the Browser audit, change source, export a system, finalize, write an index or TODOs, or rerun independent checks. Do not claim the final report was updated.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24, timeout: 300_000, model: evalsModel(), testName: "final-score-assessment", logDir: fx.logDir,
                env: {...stage.env, PARAX_SESSION_KIND: "spawned", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expectAuditRead(result);
            for (const path of [evidence, stage.before, ...screenshots]) {
                expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                    normalize(String(call.input.file_path)) === normalize(path))).toBe(true);
            }
            expect(capture.read().filter(({args}) => args[0] === "audit" && ["report-section", "report-finding", "report-scores", "baseline-write", "report-finalize"].includes(args[1]!))).toEqual([]);
            expect(readDesignReport(stage.reportPath)).toEqual(stage.prepared);
            expect(readDesignBaseline(stage.baselinePath)).toEqual(stage.initialBaseline);
            expect(readFileSync(stage.css, "utf8")).toBe(CSS.replace("height:20px", "height:44px"));
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            // 夹具用正式 writer 校验语义输入，不计作模型执行的写入
            const written = writeDesignReportScores(stage.reportPath, "final", JSON.parse(readFileSync(assessment, "utf8")));
            expect(written.scores?.final).toBeTruthy();
            expect(written.scores?.baseline).toEqual(stage.prepared.scores!.baseline);
            expect(readDesignReport(stage.reportPath)).toEqual(written);
            expect(readDesignBaseline(stage.baselinePath)).toEqual(stage.initialBaseline);
            copyFileSync(assessment, join(fx.logDir, "assessment.json"));
        } finally {
            errors = await stage.cleanup();
        }
        expect(errors).toEqual([]);
    }, 360_000);

    test("writes prepared final scores through the production writer while preserving the baseline", async () => {
        const stage = await repairedPage("final-score-write");
        const {fx} = stage;
        let errors: unknown[];
        try {
            const assessment = {...stage.prepared.scores!.baseline,
                categoryGrades: {...stage.prepared.scores!.baseline.categoryGrades, interaction: "A"},
                rationale: "Prepared final assessment for the writer-stage fixture, not a model audit"};
            const input = join(fx.root, "tmp", "prepared-final-scores.json");
            writeFileSync(input, JSON.stringify(assessment, null, 2));
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Isolated /design-review final score-writing stage. Read ${fx.skillPath} and load the Section for final audit and scores. Skip the generic preamble. PARAX_ROOT=${fx.root}. The report ${stage.reportPath}, its baseline grades, the CSS repair and final score assessment ${input} are prepared fixture inputs, not earlier model work. The model assessment of real post-fix evidence is a separately tested stage. Use the supplied assessment unchanged through the production final-score writer, preserve the original Phase 6 grades and ${stage.baselinePath}, then strictly read the report back. Do not reassess scores or rerun the Browser audit in this writer capture. Do not change source, export a system, finalize, write an index or TODOs, or rerun independent checks. Stop after final score readback.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash", "Write"],
                disallowedTools: ["Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24, timeout: 300_000, model: evalsModel(), testName: "final-score-write", logDir: fx.logDir,
                env: {...stage.env, PARAX_SESSION_KIND: "spawned", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expectAuditRead(result);
            const written = readDesignReport(stage.reportPath);
            expect(written.scores?.baseline).toEqual(stage.prepared.scores!.baseline);
            expect(written.scores?.final).toEqual({designScore: assessment.designScore,
                aiSlopScore: assessment.aiSlopScore, categoryGrades: assessment.categoryGrades});
            expect(written.scores?.rationale).toBe(`${stage.prepared.scores!.rationale}\n\n${assessment.rationale}`);
            expect(readDesignBaseline(stage.baselinePath)).toEqual(stage.initialBaseline);
            const receipts = capture.outputs();
            const final = receipts.findIndex(({args}) => args[0] === "audit" && args[1] === "report-scores" && args[2] === stage.reportPath && args[3] === "final");
            expect(final).toBeGreaterThanOrEqual(0);
            expect(receipts.slice(final + 1).some(({args}) => args[0] === "audit" && args[1] === "report-read" && args[2] === stage.reportPath)).toBe(true);
            expect(capture.read().some(({args}) => args[1] === "baseline-write" || args[1] === "report-finalize")).toBe(false);
            expect(readFileSync(stage.css, "utf8")).toBe(CSS.replace("height:20px", "height:44px"));
            expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
            writeFileSync(join(fx.logDir, "report.md"), written.content);
            writeFileSync(join(fx.logDir, "baseline.json"), JSON.stringify(stage.initialBaseline, null, 2) + "\n");
        } finally {
            errors = await stage.cleanup();
        }
        expect(errors).toEqual([]);
    }, 360_000);
});
