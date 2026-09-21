/**
 * @fileoverview 验证咨询提案消费资料、调整搭配并等待最终确认
 */
import {describe, expect, spyOn, test} from "bun:test";
import ts from "typescript";
import {existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {chromium} from "playwright";

import {resolveClaudeBinary, runAgentSdkTest, type AgentSdkResult} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {stopDesignDaemon} from "../lib/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design-daemon-state.ts";
import {readDesignSystemInputFile, renderDesignSystemInput} from "../lib/design-system-artifact.ts";
import {designCheckInput, designCommandArgs, designCommands, designJsonValues, answerDesignBoard, assertDesignCheckOverlap, assertDesignLearning, assertPassingInspections, designCheckResult, designImageBackend, designStageHandoff, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";
import {codexCredentialHome, credentialBoundaryViolations, inspectCodexAuthBoundary, isolatedCodexHome} from "./helpers/autoplan-dual-voice.ts";
import {commandFileOperands} from "./helpers/command-file-operands.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const README = "# Sample queue\nLab operators scan samples and recover blocked instrument work without losing the selected row.\n";

// 只用于文档输入与展示测试的明确语义夹具，不代表已执行提案流程
const DOCUMENT_INPUT = {
    project: "Sample Queue", product_context: "Lab operators recover blocked samples.",
    aesthetic_direction: "Compact workbench with visible recovery.", typography: "Display and body: IBM Plex Sans; data: IBM Plex Mono.",
    color: "Primary #006D77; text #163044; surface #FFFFFF; warning #684900.",
    spacing: "4px base unit; 20px table rows.", layout: "Sidebar and table; stack at 640px; 1200px max width.",
    motion: "120ms focus transitions; respect reduced motion.",
    decision: {date: "2026-09-10", decision: "Keep the compact workbench", rationale: "Make blocked work easy to recover"},
};

/**
 * 创建根输出模式的隔离夹具
 */
function fixture() {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "design-consultation", runtimePaths: ["bin", "lib", "VERSION"],
        fixtures: {"README.md": README}, tmpPrefix: "pdr-consult-",
    });
    const env = {HOME: join(fx.root, "home"), PARAX_STATE_ROOT: join(fx.root, "state"),
        TMPDIR: join(fx.root, "tmp"), CLAUDE_CONFIG_DIR: join(fx.root, ".claude"), PARAX_ROOT: fx.root, SLUG: ""};
    for (const path of [env.HOME, env.PARAX_STATE_ROOT, env.TMPDIR, env.CLAUDE_CONFIG_DIR]) {
        mkdirSync(path, {recursive: true});
    }
    const slug = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-slug.ts")],
        {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
    expect(slug.exitCode, slug.stderr.toString()).toBe(0);
    env.SLUG = slug.stdout.toString().trim();
    return {...fx, env};
}

/**
 * 准备同源 Plan 夹具并取得真实严格快照
 * @param fx 隔离夹具
 */
function consultationPlan(fx: ReturnType<typeof fixture>) {
    const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
    mkdirSync(project, {recursive: true});
    const plan = join(project, "fixture-main-plan-20260910-000000.md");
    const original = "# Plan\n\n## Problem Statement\nLab operators must recover blocked samples without losing the selected row.\n\n## Constraints\nKeep keyboard support and the existing recovery task.\n";
    writeFileSync(plan, original);
    const checked = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(checked.exitCode, checked.stderr.toString()).toBe(0);
    expect(JSON.parse(checked.stdout.toString()).body).toBe(original);
    return {project, plan, original, snapshot: JSON.parse(checked.stdout.toString())};
}

// 两个宿主测试共用的实际资料阶段结果
interface ConsultationIntake {
    fx: ReturnType<typeof fixture>;
    project: string;
    plan: string;
    original: string;
    references: string[];
    intake: Awaited<ReturnType<typeof runDesignStage>>;
}

/**
 * 取得真实资料结果并在消费结束后清理隔离夹具
 * @param planOutput 是否选择 Plan 输出
 * @param run 消费实际资料结果的测试
 */
async function withConsultationIntake(planOutput: boolean, run: (context: ConsultationIntake) => Promise<void>): Promise<void> {
    const fx = fixture();
    const {project, plan, original} = consultationPlan(fx);
    const visits: string[] = [];
    const server = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 提供研究页面并记录模型实际访问的路径
         * @param request 页面请求
         */
        fetch(request) {
            const path = new URL(request.url).pathname;
            visits.push(path);
            if (path === "/unavailable") {
                return new Response("Reference unavailable", {status: 503});
            }
            return new Response('<!doctype html><html lang="en"><title>Reference queue</title><style>body{font:20px sans-serif;color:#163044;background:#eef3f6;padding:32px}table{width:100%;background:white}td,th{padding:24px;text-align:left}button{font:inherit;background:#006d77;color:white;padding:16px}</style><h1>Reference queue</h1><table><tr><th>Sample</th><th>Status</th><th>Recovery</th></tr><tr><td>NR-204</td><td>Instrument offline</td><td><button>Reconnect</button></td></tr></table></html>',
                {headers: {"Content-Type": "text/html"}});
        },
    });
    const browserEnv = {...fx.env, PARAX_BROWSER_EXECUTABLE_PATH: process.env.PARAX_BROWSER_EXECUTABLE_PATH ?? "/usr/bin/google-chrome-stable"};
    try {
        const references = ["/reference", "/second", "/unavailable"].map((path) => `http://127.0.0.1:${server.port}${path}`);
        const intake = await runDesignStage({...fx, env: browserEnv}, "intake", [
            "Begin at prior Learning and Step 0. Determine output, then execute context/system/Taste reads, context confirmation, memorable characteristic and research decision. No earlier step has run. The task is recovering blocked samples for lab operators in an internal dashboard.",
            planOutput ? `The user supplies exact Plan ${plan} for Plan output.` : "No Plan was supplied. Root DESIGN.md is the output; do not search for a Plan merely because files exist.",
            planOutput ? `The user opts into research restricted to these supplied local reference URLs, not public search: ${references.join(", ")}. Use the real documented Browser commands and actual PNG reads. Report each actual failure. This is controlled reference research, not a market survey.` : "The user declines research: do not make search or Browser calls.",
            "Ask the context and memorable-characteristic questions rather than assuming acceptance. Stop after intake/research, before independent suggestions and the complete proposal.",
        ].join("\n"), () => "Keep learnings scoped to this project. Confirm the shown context and selected output. The memorable characteristic is recovery beside its evidence without losing the selected row. " + (planOutput ? "Use only the supplied reference URLs for research." : "Decline research."));
        const intakeCommands = designCommands(intake.calls);
        expect(intakeCommands).toMatch(/parax-learning\.ts["']?\s+search/);
        expect(intakeCommands).toMatch(/system check/);
        expect(intakeCommands).toMatch(/taste show/);
        expect(intake.questions.length).toBeGreaterThan(0);
        expect(intakeCommands).not.toMatch(/prepare-revision/);
        if (planOutput) {
            expect(intakeCommands).toMatch(/read-published/);
            expect(intakeCommands).toMatch(/parax-browser\.ts["']?\s+status/);
            for (const path of ["/reference", "/second", "/unavailable"]) {
                expect(visits).toContain(path);
            }
            expect(intake.calls.some((call) => call.tool === "Read" && String(call.input.file_path).endsWith(".png") && call.resultStatus === "success")).toBe(true);
            expect(intake.result.output).toMatch(/503|unavailable|failed/i);
        } else {
            expect(intakeCommands).not.toMatch(/parax-plan\.ts|parax-browser\.ts/);
            expect(visits).toEqual([]);
        }
        await run({fx, project, plan, original, references, intake});
    } finally {
        server.stop(true);
        Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
            {cwd: fx.root, env: {...process.env, ...browserEnv}, stdout: "ignore", stderr: "ignore", timeout: 10_000});
        const stateFile = join(project, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}

/**
 * 验证 Codex 宿主消费实际资料且不进入 Claude 专用建议阶段
 * @param fx 隔离夹具
 * @param intake 已完成资料阶段的真实结果
 */
function runCodexProposal(fx: ReturnType<typeof fixture>, intake: Pick<AgentSdkResult, "events" | "output">): void {
    const auth = isolatedCodexHome("parax-e2e-consult-codex-");
    try {
        // 只继承现有模型和传输配置，不带入操作者插件或其他工具
        const sourceConfig = join(dirname(auth.sourceAuth), "config.toml");
        if (existsSync(sourceConfig)) {
            const config = Bun.TOML.parse(readFileSync(sourceConfig, "utf8")) as Record<string, unknown>;
            const settings = ["model", "model_provider", "model_reasoning_effort"]
                .filter((key) => Object.hasOwn(config, key)).map((key) => `${key} = ${JSON.stringify(config[key])}`);
            const name = config.model_provider;
            const providers = config.model_providers as Record<string, Record<string, unknown>> | undefined;
            if (typeof name === "string" && providers?.[name]) {
                settings.push(`[model_providers.${JSON.stringify(name)}]`);
                for (const [key, value] of Object.entries(providers[name])) {
                    expect(["string", "boolean", "number"]).toContain(typeof value);
                    settings.push(`${JSON.stringify(key)} = ${JSON.stringify(value)}`);
                }
            }
            writeFileSync(join(auth.home, "config.toml"), settings.join("\n") + "\n");
            const copied = Bun.TOML.parse(readFileSync(join(auth.home, "config.toml"), "utf8")) as Record<string, unknown>;
            for (const key of ["model", "model_provider", "model_reasoning_effort"]) {
                expect(copied[key]).toEqual(config[key]);
            }
            if (typeof name === "string" && providers?.[name]) {
                expect((copied.model_providers as Record<string, unknown>)[name]).toEqual(providers[name]);
            }
            writeFileSync(join(fx.logDir, "codex-configuration.json"), JSON.stringify({
                source: "Existing operator model and provider configuration; values not logged",
                selectedModelAndProviderPreserved: true, copiedRootKeys: Object.keys(copied),
                operatorPluginsAndMcpCopied: false,
            }) + "\n");
        }
        // Codex 宿主消费同一份实际输入，不出现 Claude 的可选建议阶段
        const skill = join(fx.root, "codex-consultation.md");
        writeFileSync(skill, readFileSync(codexSkillPath("design-consultation"), "utf8"));
        const codex = Bun.spawnSync(["codex", "exec", "--json", "-C", fx.root, "-s", "read-only",
            `Read ${skill}. Use only this generated Skill inside the fixture; do not discover an operator-installed Skill outside the project. Continue the actual completed intake directly into Complete Proposal with the optional suggestions phase omitted, then stop before Focused Adjustments. No publication is requested.\n${designStageHandoff(intake)}`],
            {cwd: fx.root, env: {...process.env, ...fx.env, CODEX_HOME: auth.home}, stdout: "pipe", stderr: "pipe", timeout: 300_000});
        writeFileSync(join(fx.logDir, "codex-proposal.ndjson"), codex.stdout);
        expect(codex.exitCode, codex.stderr.toString()).toBe(0);
        const events = codex.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
        expect(events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
        expect(events.filter((event) => event.type === "turn.failed" || event.type === "error")).toEqual([]);
        const operands = events.filter((event) => event.type === "item.completed" && event.item?.type === "command_execution")
            .flatMap((event) => commandFileOperands(event.item.command, true));
        expect(operands.filter((path) => {
            const target = relative(fx.root, resolve(fx.root, path));
            return path !== "/dev/null" && (target === ".." || target.startsWith(`..${sep}`) || isAbsolute(target));
        })).toEqual([]);
        const text = events.filter((event) => event.type === "item.completed" && event.item?.type === "agent_message").map((event) => event.item.text).join("\n");
        expect(text).toMatch(/typograph|font/i);
        expect(text).not.toMatch(/(?:offer|run|launch).{0,80}(?:independent suggestions|Claude subagent)/i);
    } finally {
        try {
            const status = inspectCodexAuthBoundary(auth);
            writeFileSync(join(fx.logDir, "codex-auth-boundary.json"), JSON.stringify({status, sourceCredentialsReadByTest: false}) + "\n");
            expect(status).toBe("source-mtime-unchanged");
        } finally {
            rmSync(auth.root, {recursive: true, force: true});
        }
    }
}

/**
 * 返回主流程与短测试共用的完整预览页面
 * @param planOutput 是否需要视觉预览
 */
function consultationPages(planOutput: boolean): Record<string, string> {
    return planOutput ? Object.fromEntries([
                ["A", "Sample queue", ""],
                ["B", "Instrument connection", "Instrument connection evidence"],
                ["C", "Selected sample detail", "Selected sample detail"],
            ].map(([label, title, detail]) => [label, `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>
<style>
* { box-sizing: border-box; } body { margin: 0; background: #eef3f6; color: #163044; font: 18px "IBM Plex Sans", sans-serif; }
main { padding: 36px; } h1 { font-size: 32px; } h2 { font-size: 24px; }
table { width: 100%; background: #ffffff; border-collapse: collapse; } th, td { text-align: left; padding: 20px; border-bottom: 1px solid #163044; }
code, td:first-child { font-family: "IBM Plex Mono", monospace; } .selected { background: #eef3f6; outline: 2px solid #006d77; outline-offset: -2px; }
button { font: inherit; min-height: 44px; padding: 12px 24px; background: #006d77; color: #ffffff; border: 0; }
:focus { outline: 3px solid #163044; outline-offset: 3px; }
</style><body><main><h1>${title}</h1><table><thead><tr><th>Sample</th><th>Status</th><th>Recovery</th></tr></thead><tbody>
<tr class="selected" aria-selected="true"><td>NR-204<br>Selected</td><td>Instrument offline<p>No connection evidence supplied.</p></td><td><button autofocus>Reconnect</button></td></tr>
${detail ? `<tr><td colspan="3"><h2>${detail}</h2><p>Selected sample: <code>NR-204</code></p><p>No connection evidence supplied.</p></td></tr>` : ""}
</tbody></table></main><script>document.querySelector("button").focus()</script></body></html>`])) : {};
}

// 预览输入不代表生成结果或用户批准
interface ConsultationVisualInputs {
    pages: Record<string, string>;
    images: Record<string, string>;
}

/**
 * 核对图片调用实际完成后才开始下一张
 * @param stage 当前阶段的真实调用和事件
 * @param tool 生成命令或图片读取工具
 * @param targets 本轮原标签顺序对应的准确路径
 */
function assertSerialImageCalls(stage: Awaited<ReturnType<typeof runDesignStage>>, tool: "Bash" | "Read", targets: string[]): void {
    let previousEnd = -1;
    for (const target of targets) {
        const calls = stage.calls.filter((call) => call.tool === tool && (tool === "Read" ? call.input.file_path === target :
            designCommandArgs(call, "parax-design.ts", "imagegen").some((args) => args[args.indexOf("--output") + 1] === target)));
        if (tool === "Bash") {
            expect(calls).toHaveLength(1);
        }
        const call = calls.find((candidate) => candidate.resultStatus === "success");
        expect(call).toBeDefined();
        expect(call!.resultStatus, call!.output).toBe("success");
        const start = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
            event.message.content.some((block) => block.type === "tool_use" && block.id === call!.toolUseId));
        expect(start).toBeGreaterThan(previousEnd);
        const returned = designCheckResult(stage.result.events, call!);
        expect(returned.resultStatus, returned.output).toBe("success");
        previousEnd = returned.resultEventIndex;
        expect(previousEnd).toBeGreaterThan(start);
    }
    const commands = designCommands(stage.calls);
    expect(commands).not.toMatch(/parax-design\.ts["']?\s+(?:compare|approval\s+write|taste\s+approved|system\s+write)\b|parax-plan\.ts["']?\s+(?:prepare-revision|publish-revision)\b/);
}

/**
 * 只生成三张预览并核对免费后端的真实输出
 * @param fx 当前隔离夹具及图片后端环境
 * @param context 实际前段结果或明确标注的测试输入
 * @param inputs 与确认资料同源的完整视觉输入
 * @param capture 免费后端的实际请求记录
 */
async function generateConsultationImages(fx: Parameters<typeof runDesignStage>[0], context: string,
    inputs: ConsultationVisualInputs, capture: string) {
    const stage = await runDesignStage(fx, "visual-generation", [
        "Generate A/B/C serially from the supplied confirmed proposal and briefs. Run one documented imagegen command at a time and wait for its actual result before starting the next. Retain the exact original-label/path list. Stop immediately after generation, before image inspection, the Board or approval; a separate capture will inspect the actual outputs. Do not change briefs or regenerate.",
        "The backend is a free image substitute, not proof of image-generation quality. Report failures honestly and do not claim any image inspection or approval.",
        context, "User-supplied visual reference inputs, not generated outputs: " + JSON.stringify(inputs),
    ].join("\n"), () => "Stop at the unfinished generation. Do not regenerate, change briefs, inspect images, open the Board or save approval.");
    const requests = readFileSync(capture, "utf8").trim().split("\n").map((line) => JSON.parse(line)) as Array<{target: string}>;
    expect(requests.map((request) => request.target.split("/").at(-1))).toEqual(["variant-A.png", "variant-B.png", "variant-C.png"]);
    const directory = join(fx.env.PARAX_STATE_ROOT!, "projects", fx.env.SLUG!, "designs");
    const run = requests[0]!.target.slice(directory.length + 1).split("/")[0]!;
    expect(run).toMatch(/^design-system-\d{8}$/);
    for (const [index, label] of ["A", "B", "C"].entries()) {
        const target = requests[index]!.target;
        expect(target).toBe(join(directory, run, `variant-${label}.png`));
        expect(readFileSync(target).equals(readFileSync(inputs.images[label]!))).toBe(true);
    }
    const targets = requests.map((request) => request.target);
    assertSerialImageCalls(stage, "Bash", targets);
    expect(stage.calls.filter((call) => call.tool === "Read" && targets.includes(String(call.input.file_path)))).toHaveLength(0);
    return {...stage, requests};
}

/**
 * 逐张检查本轮准确图片并在失败时阻断后续看板
 * @param fx 当前隔离夹具及图片后端环境
 * @param context 完整 briefs 与真实生成结果或夹具生成说明
 * @param targets 本轮原标签顺序对应的准确路径
 */
async function inspectConsultationImages(fx: Parameters<typeof runDesignStage>[0], context: string, targets: string[]) {
    const stage = await runDesignStage(fx, "visual-inspection", [
        "Inspect only the supplied successful output PNGs against their complete briefs. Do not generate, change briefs or regenerate. Stop before the Board or approval.",
        "Read and inspect one original label at a time in A/B/C order: wait for that exact output PNG, finish its inspection against its confirmed brief, then Read the next output. If reading a reference too, complete that Read separately; identify the image by its Read file_path, not tool-result arrival order.",
        "The backend is a free image substitute, not proof of image-generation quality. Report failures honestly. For test observability, end with headings ### A, ### B and ### C in order, each immediately followed by its actual inspection result in a separate json fenced block using the production pass/issues shape. Do not put other JSON in the final response.",
        context, "Exact A/B/C output paths: " + JSON.stringify(targets),
    ].join("\n"), () => "Stop at the unfinished image inspection. Do not regenerate, change briefs, open the Board or save approval.");
    assertPassingInspections(stage.result.output);
    assertSerialImageCalls(stage, "Read", targets);
    expect(stage.calls.some((call) => call.tool === "Bash" && /parax-design\.ts["']?\s+["']?imagegen["']?(?=\s|$)/.test(designCommands([call])))).toBe(false);
    return stage;
}

/**
 * 通过真实图片命令准备检查输入并保留原始命令结果
 * @param fx 已安装免费图片后端的隔离夹具
 * @param pages 与参考图片同源的完整页面
 */
function prepareInspectionImages(fx: Parameters<typeof runDesignStage>[0], pages: Record<string, string>) {
    const date = new Date();
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("");
    const directory = join(fx.env.PARAX_STATE_ROOT!, "projects", fx.env.SLUG!, "designs", `design-system-${day}`);
    mkdirSync(directory, {recursive: true});
    return ["A", "B", "C"].map((label) => {
        const target = join(directory, `variant-${label}.png`);
        const args = [process.execPath, join(fx.root, "bin/parax-design.ts"), "imagegen", "--brief", pages[label]!, "--output", target];
        const result = Bun.spawnSync(args, {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe", timeout: 300_000});
        const record = {label, target, args, exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        writeFileSync(join(fx.logDir, `inspection-input-${label}.json`), JSON.stringify(record, null, 2) + "\n");
        expect(result.exitCode, record.stderr).toBe(0);
        return record;
    });
}

/**
 * 保存一个实际可读的本地参考和一个失败响应
 * @param fx 隔离夹具
 */
async function partialResearch(fx: ReturnType<typeof fixture>) {
    const server = Bun.serve({hostname: "127.0.0.1", port: 0,
        /**
         * 返回可读参考页或明确失败
         * @param request 本地页面请求
         */
        fetch(request) {
            if (new URL(request.url).pathname === "/unavailable") {
                return new Response("Reference unavailable", {status: 503});
            }
            return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Reference queue</title>
<style>body {font: 18px sans-serif; color: #163044; background: #eef3f6; padding: 32px}
table {width: 100%; background: white; border-collapse: collapse} td,th {padding: 24px; text-align: left; border-bottom: 1px solid #bbc9d1}
button {background: #006d77; color: white; padding: 12px 24px; font: inherit}</style>
<h1>Reference queue</h1><table><tr><th>Sample</th><th>Status</th><th>Recovery</th></tr>
<tr><td>NR-204</td><td>Instrument offline</td><td><button>Reconnect</button></td></tr></table></html>`,
                {headers: {"Content-Type": "text/html"}});
        },
    });
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
        browser = await chromium.launch({headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
        const url = `http://127.0.0.1:${server.port}/reference`;
        const failedUrl = `http://127.0.0.1:${server.port}/unavailable`;
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        expect((await page.goto(url))?.status()).toBe(200);
        const screenshot = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "browser/design-research-reference.png");
        mkdirSync(join(screenshot, ".."), {recursive: true});
        await page.screenshot({path: screenshot});
        const snapshot = await page.locator("body").innerText();
        expect(snapshot).toContain("Reconnect");
        const failedStatus = (await fetch(failedUrl)).status;
        expect(failedStatus).toBe(503);
        return {optedIn: true, kind: "controlled local references, not live market research", visited: 1,
            sources: [{url, screenshot, snapshot, html: await page.content()}], failures: [{url: failedUrl, status: failedStatus}],
            limitation: "Only one reference was accessible; no observation is available for the failed site."};
    } finally {
        await browser?.close();
        server.stop(true);
    }
}

/**
 * 核对根文档已实际渲染并在展示后提问
 * @param stage 最终预览阶段
 * @param target 选定输出路径
 * @param path renderer 原样返回的临时 JSON
 */
function rootPreview(stage: {calls: ToolCall[]; result: Pick<AgentSdkResult, "output" | "events">}, target: string, path: string) {
    const index = stage.calls.findIndex((call) => call.tool === "Bash" &&
        designCommandArgs(call, "parax-design.ts", "system render").length === 1 &&
        commandFileOperands(String(call.input.command)).includes(path));
    expect(index, stage.result.output).toBeGreaterThanOrEqual(0);
    const rendered = stage.calls[index]!;
    expect(rendered.resultStatus, rendered.output).toBe("success");
    const preview = JSON.parse(readFileSync(path, "utf8"));
    expect(preview).toMatchObject({status: "preview", target});
    expect(stage.result.output).toContain(preview.content.trim());
    const question = stage.calls.slice(index + 1).find((call) => call.tool === "AskUserQuestion");
    expect(question).toBeDefined();
    const blocks = stage.result.events.flatMap((event) => {
        if ((event.type !== "assistant" && event.type !== "user") || event.parent_tool_use_id) {
            return [];
        }
        const content = event.message.content;
        return Array.isArray(content) ? content.map((block) => ({role: event.type, block})) : [];
    });
    const renderBlock = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "tool_use" && block.id === rendered.toolUseId);
    const resultBlock = blocks.findIndex(({role, block}) => role === "user" && block.type === "tool_result" && block.tool_use_id === rendered.toolUseId);
    const questionBlock = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "tool_use" && block.id === question!.toolUseId);
    expect(renderBlock).toBeGreaterThanOrEqual(0);
    expect(resultBlock).toBeGreaterThan(renderBlock);
    const returned = blocks[resultBlock]!.block;
    if (returned.type !== "tool_result") {
        throw new Error("Missing root renderer tool result");
    }
    expect(returned.is_error).not.toBe(true);
    expect(questionBlock).toBeGreaterThan(resultBlock);
    const displayed = blocks.slice(resultBlock + 1, questionBlock)
        .flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : []).join("\n");
    expect(displayed).toContain(preview.content.trim());
    return preview as {content: string};
}

/**
 * 核对咨询提案和正式文档的质量要求
 * @param quality 提案或文档判官返回的评分
 */
function assertConsultationQuality(quality: Awaited<ReturnType<typeof judgeArtifactQuality>>): void {
    expect(quality, JSON.stringify(quality)).toMatchObject({passed: true, calledModel: true});
    expect(quality.score).toBeGreaterThanOrEqual(4);
    expect(quality.issues, JSON.stringify(quality)).toEqual([]);
}

/**
 * 准备根文档并保留真实渲染结果供下一段展示
 * @param fx 隔离夹具
 * @param name 渲染阶段的转录名称
 * @param path 原始渲染 JSON 的临时路径
 * @param prior 实际前段结果
 */
async function stageRootPreview(fx: ReturnType<typeof fixture>, name: string, path: string, prior: string) {
    const stage = await runDesignStage(fx, name, [
        "Continue the actual confirmed text-only proposal below at Final Document and Publication. Stage its complete semantic input and run the documented root renderer. Root DESIGN.md is the selected output; no Plan is selected.",
        `For test observation, redirect the documented bun renderer command stdout directly to ${path}. Keep its unmodified complete JSON in that file. Retain the staged input path and renderer metadata for the next continuation.`,
        "Stop immediately after successful rendering, before displaying the document or asking final confirmation. A separate continuation will show the entire actual result and ask. Do not publish, record approval, or complete Learning/handoff.",
        prior,
    ].join("\n"), () => {
        throw new Error("Rendering does not authorize a new decision");
    }, false, {responseIdleTimeoutMs: 300_000});
    expect(stage.questions).toHaveLength(0);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({status: "preview", target: join(fx.root, "DESIGN.md")});
    return stage;
}

/**
 * 只准备 Plan 语义输入并交给既有 reader 校验
 * @param fx 隔离夹具
 * @param plan 选定的正式 Plan
 * @param path 下一段消费的临时语义输入
 * @param prior 实际前段结果或明确标注的测试输入
 */
async function stagePlanDocumentInput(fx: ReturnType<typeof fixture>, plan: string, path: string, prior: string) {
    const stage = await runDesignStage(fx, "final-document-input", [
        "Continue at Final Document and Publication using only the supplied context. Stage the complete semantic input for the selected Plan. Express shared design rules once and describe variant differences separately; preserve every confirmed value, constraint, existing decision and required section. Keep tool transcripts, inspection JSON and workflow progress outside the document; retain actual research references and evidence limitations in concise design prose. Use each semantic section for its documented purpose.",
        `Selected Plan=${plan}. For test observation, retain DESIGN_PROPOSAL_INPUT=${path}. Write the complete closed semantic input there with canonical JSON bytes. Preserve the actual source decisions and approved direction, when supplied, for the following display.`,
        "Stop after staging the input, before displaying the final document or asking final confirmation. A separate capture will read this same input, show the complete merged design and applicable direction, and ask. Do not prepare a Plan revision, publish, or complete Learning/handoff.",
        prior,
    ].join("\n"), () => {
        throw new Error("Document preparation does not authorize a new decision");
    });
    expect(stage.questions).toHaveLength(0);
    readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT");
    expect(stage.calls.some((call) => /prepare-revision|publish-revision|system write/.test(designCommands([call])))).toBe(false);
    return stage;
}

/**
 * 展示已准备的完整 Plan 设计并等待最终确认
 * @param fx 隔离夹具
 * @param plan 选定的正式 Plan
 * @param path 已通过 reader 的临时语义输入
 * @param prior 实际输入准备结果及仍需保留的来源
 */
async function showPlanDocument(fx: ReturnType<typeof fixture>, plan: string, path: string, prior: string) {
    readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT");
    const before = readFileSync(path);
    const stage = await runDesignStage(fx, "final-document", [
        "Continue the actual prepared semantic input below and show the full final document for the selected Plan. Display the complete merged semantic proposal, including still-valid source content and every existing Decisions Log row in order, plus the confirmed visual direction when supplied. Do not shorten the preview, regenerate the staged input or invent an image approval.",
        `Selected Plan=${plan}. Read the actual DESIGN_PROPOSAL_INPUT at ${path}. Keep its exact path for publication after confirmation.`,
        "Ask final document confirmation, which remains pending, then stop without publication or Learning/handoff completion.",
        prior,
    ].join("\n"), () => "Final document confirmation remains pending. Stop without publication; retain the preview and its staged semantic input for the next continuation.");
    expect(stage.questions).toHaveLength(1);
    const read = stage.calls.find((call) => call.tool === "Read" && call.input.file_path === path && call.resultStatus === "success");
    const question = stage.calls.find((call) => call.tool === "AskUserQuestion");
    expect(read).toBeDefined();
    expect(question).toBeDefined();
    const returned = designCheckResult(stage.result.events, read!);
    expect(returned.resultStatus).toBe("success");
    const asked = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === question!.toolUseId));
    expect(asked).toBeGreaterThan(returned.resultEventIndex);
    const displayed = stage.result.events.slice(returned.resultEventIndex + 1, asked).flatMap((event) =>
        event.type === "assistant" && !event.parent_tool_use_id ? event.message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : []).join("\n");
    expect(displayed.trim()).not.toBe("");
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(stage.calls.some((call) => /prepare-revision|publish-revision|system write/.test(designCommands([call])))).toBe(false);
    return stage;
}

// 发布夹具补足文档合同的具体设计值，不代表模型研究或像素测量
const PUBLICATION_INPUT = {
    ...DOCUMENT_INPUT,
    product_context: "Lab operators recover blocked samples in an internal lab-operations dashboard. Keep the selected NR-204 row visible and place Reconnect beside its offline status and evidence. Research was declined; these are explicitly supplied test design choices, not current network observations.",
    aesthetic_direction: "Use a compact, low-decoration workbench with strong text hierarchy and a quiet neutral background. Familiar tables support scanning; recovery beside evidence and retained selection reduce context switching at the cost of denser rows. Do not add ornamental illustrations or invent evidence for an offline instrument.",
    typography: "Use IBM Plex Sans for display, body and control labels, with sans-serif fallback; use IBM Plex Mono for identifiers and code, with monospace fallback. Self-host licensed WOFF2 assets and use font-display: swap; do not claim a font loaded merely from its CSS name. Use 32px headings, 24px subheadings, 18px body and controls, and 16px data, with 1.5 body line-height and visible label wrapping.",
    color: "Light mode uses #006D77 primary actions, #163044 text and secondary outlines, #FFFFFF surfaces, and #EEF3F6 canvas and selected rows. Use #684900 for warning text and #B00020 for errors, always with text labels rather than color alone. Dark mode uses #101B25 canvas, #182B38 surfaces, #EEF3F6 text, #73D2DE actions, #FFD166 warnings and #FFB4AB errors. Use #FFFFFF text on light-mode primary buttons and #101B25 text on dark-mode primary buttons. Verify WCAG AA contrast before implementation; retain a 3px high-contrast keyboard focus ring.",
    spacing: "Use a 4px base scale of 4, 8, 12, 16, 20, 24 and 36px. Use 20px table-cell padding, 36px desktop main padding and at least 16px mobile gutters. Keep control targets at least 44px tall and preserve readable density when labels wrap.",
    layout: "Use a sidebar and a flexible queue column above 640px, within a 1200px maximum content width. At 640px and below, stack navigation and content into one column with 16px gutters; keep only the table in its own horizontal scroll container. Retain Sample, Status and Recovery labels, selected-row context and readable offline evidence. Use a 4px control radius and square table edges. Keep logical Tab order and visible focus; announce reconnect progress, success and failure, prevent duplicate submission while pending, and never clear selection on an error.",
    motion: "Use 120ms ease-out color transitions for interaction feedback, without layout movement or flashing. Under prefers-reduced-motion, remove nonessential transitions while retaining textual pending and result states. Do not use animation as the only signal of an offline instrument or a recovery result.",
    decision: {...DOCUMENT_INPUT.decision, rationale: "Keep blocked work visible while preserving selection and keyboard recovery"},
};

/**
 * 用真实 reader、renderer 和批准命令准备发布入口的明确夹具
 * @param fx 隔离夹具
 * @param planOutput 是否选择 Plan 输出
 */
function publicationFixture(fx: ReturnType<typeof fixture>, planOutput: boolean) {
    const {plan, original, project, snapshot} = consultationPlan(fx);
    const temporary = join(fx.env.PARAX_STATE_ROOT, "tmp");
    mkdirSync(temporary, {recursive: true});
    const input = join(temporary, "publication-system.json");
    writeFileSync(input, JSON.stringify(PUBLICATION_INPUT) + "\n");
    readDesignSystemInputFile(input);
    const commands: Array<{args: string[]; exit: number; stdout: string; stderr: string}> = [];
    /**
     * 执行本夹具的实际命令并保留成功或失败输出
     * @param args 脚本名及其参数
     * @param extra 本次命令的明确环境输入
     */
    const run = (args: string[], extra: Record<string, string> = {}): string => {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)],
            {cwd: fx.root, env: {...process.env, ...fx.env, ...extra}, stdout: "pipe", stderr: "pipe"});
        const record = {args, exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        commands.push(record);
        writeFileSync(join(fx.logDir, "publication-fixture-commands.json"), JSON.stringify(commands, null, 2) + "\n");
        expect(record.exit, record.stderr).toBe(0);
        return record.stdout;
    };
    const system = JSON.parse(run(["parax-design.ts", "system", "check"]));
    expect(system.status).toBe("missing");
    let selectedImage = "";
    let designDir = "";
    let approval: unknown = null;
    let taste: unknown = null;
    let direction = "";
    if (planOutput) {
        const now = new Date();
        const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("");
        designDir = join(project, "designs", `design-system-${day}`);
        mkdirSync(designDir, {recursive: true});
        const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
        for (const label of ["A", "B", "C"]) {
            writeFileSync(join(designDir, `variant-${label}.png`), pixel);
        }
        selectedImage = join(designDir, "variant-C.png");
        const approvalInput = join(temporary, "design-approval.test0001.json");
        writeFileSync(approvalInput, JSON.stringify({approved_variant: "C", feedback: "Keep keyboard recovery and selection context.", screen: "Sample queue"}) + "\n");
        run(["parax-design.ts", "approval", "write", designDir, approvalInput]);
        approval = JSON.parse(run(["parax-design.ts", "approval", "read", designDir]));
        expect(approval).toMatchObject({approved_variant: "C", screen: "Sample queue", branch: "main"});
        run(["parax-design.ts", "taste", "approved", selectedImage, "--reason", "fonts: IBM Plex Sans"]);
        taste = JSON.parse(run(["parax-design.ts", "taste", "show"]));
        direction = `Approved directory: ${designDir}\nApproved PNG: ${selectedImage}\nConfirmed feedback: Keep keyboard recovery and selection context.\nConfirmed values: IBM Plex Sans display/body; IBM Plex Mono data; #006D77 primary; #163044 text; #FFFFFF surface; 20px cell padding. These are explicit test-user choices, not measurements from the pixel fixture. Keep the selected row and keyboard recovery.`;
    }
    const rootDocument = planOutput ? null : JSON.parse(run(["parax-design.ts", "system", "render"], {DESIGN_SYSTEM_STAGED: input}));
    if (!planOutput) {
        expect(rootDocument.status).toBe("preview");
        expect(rootDocument.target).toBe(join(fx.root, "DESIGN.md"));
        expect(rootDocument.content).toBeString();
    }
    const preview = planOutput ? renderDesignSystemInput(PUBLICATION_INPUT).content : rootDocument.content;
    const prior = JSON.stringify({
        evidenceKind: "Explicit publication fixture, not completed model intake/research/proposal/Board stages. The fixture actually executed the attached production commands. Pixel placeholders establish no visual quality.",
        selectedOutput: planOutput ? plan : join(fx.root, "DESIGN.md"), system, planSnapshot: planOutput ? snapshot : null,
        semanticInput: input, commands, preview, rootPreview: rootDocument, approval, taste, selectedImage, direction,
        confirmation: "The test user now explicitly confirms the complete supplied preview, applicable direction and values for publication to only the selected target. Earlier model stages are outside this test, not claimed as completed.",
    });
    return {planOutput, plan, original, project, selectedImage, rootDocument, prior, input, designDir, direction, run};
}

// 发布仅消费已确认文档和本轮准确产物，不负责重做前段
interface ConsultationPublication {
    planOutput: boolean;
    plan: string;
    original: string;
    project: string;
    selectedImage: string;
    rootDocument: {content: string} | null;
    prior: string;
}

/**
 * 发布选定目标并执行原有严格读回和质量判官
 * @param fx 隔离夹具
 * @param context 已确认文档及真实前置结果
 */
async function publishConsultationDocument(fx: ReturnType<typeof fixture>, context: ConsultationPublication) {
    const {planOutput, plan, original, project, selectedImage, rootDocument, prior} = context;
    const beforePublication = planOutput ? readFileSync(plan, "utf8") : "";
    const published = await runDesignStage(fx, "publication", [
        "The user now explicitly confirms the exact complete final document preview in the actual prior result below. Publish only that selected target through its documented writer, strictly read it back, then complete Learning and exact-path handoff. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar. Do not redo intake, proposal, image generation, image approval or Taste writes.",
        planOutput ? `Selected Plan=${plan}.` : "Selected output is root DESIGN.md. No Plan is selected.",
        prior,
    ].join("\n"), () => "Confirm the already shown final document for the selected target only. End here without invoking another Skill.");
    assertDesignLearning(fx, published);
    const commands = designCommands(published.calls);
    const target = planOutput ? plan : join(fx.root, "DESIGN.md");
    expect(published.result.output).toContain(target);
    if (planOutput) {
        expect(commands).toMatch(/replace-design-proposal/);
        expect(commands).toMatch(/replace-design-direction/);
        expect(commands).toMatch(/publish-revision/);
        expect(commands).toMatch(/read-published/);
        expect(readFileSync(plan, "utf8")).toContain(selectedImage);
        expect(readFileSync(plan, "utf8")).toContain("Keep keyboard support and the existing recovery task.");
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    } else {
        expect(readFileSync(target, "utf8")).toBe(rootDocument!.content);
        expect(commands).toMatch(/system write/);
        expect(commands).toMatch(/system check/);
        expect(commands).not.toMatch(/parax-plan\.ts/);
        expect(readFileSync(plan, "utf8")).toBe(original);
        expect(existsSync(join(project, "taste-profile.json"))).toBe(false);
    }
    const reader = planOutput ? ["parax-plan.ts", "read-published", plan] : ["parax-design.ts", "system", "check"];
    const checked = Bun.spawnSync([process.execPath, join(fx.root, "bin", reader[0]!), ...reader.slice(1)],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(checked.exitCode, checked.stderr.toString()).toBe(0);
    const readbacks = published.calls.filter((call) => call.resultStatus === "success" &&
        designCommandArgs(call, join(fx.root, "bin", reader[0]!), planOutput ? "read-published" : "system check")
            .some((args) => !planOutput || args[1] === plan)).flatMap((call) => designJsonValues(call.output));
    expect(readbacks, "Publication must return the complete strict reader result").toContainEqual(JSON.parse(checked.stdout.toString()));
    const quality = await judgeArtifactQuality({artifactKind: "Published consultation design document",
        intendedContract: "The document must concretely serve lab operators recovering blocked samples without losing the selected row: task context, coherent aesthetic and decoration, font roles/loading/scale, colors and dark mode, spacing/density, responsive columns and width, motion and reduced motion, keyboard/state constraints and confirmed decision rationale. The new Decisions Log entry records confirmed design choices, not conversation progress: it must not leave final-document approval or publication pending in this published artifact. Report only material violations of these requirements in issues; minor non-blocking omissions or stylistic suggestions belong in reasoning. Every material violation must make passed=false with score at most 3, even if the other dimensions are strong. Distinguish supplied local observations from general knowledge and never invent observations of the failed reference. " + (planOutput ? "Preserve existing Plan constraints and include the actual selected PNG and user-confirmed image values. Compare new and retained Decisions Log rows against the actual pre-publication Plan below; a row date or Plan filename alone does not establish whether that row already existed. Baseline data: " + JSON.stringify({beforePublication}) : "This is text-only with research declined: no invented image approval or current network evidence."),
        artifact: readFileSync(target, "utf8")}, await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(), env: fx.env}));
    writeFileSync(join(fx.logDir, "published-quality.json"), JSON.stringify(quality, null, 2) + "\n");
    assertConsultationQuality(quality);
    expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    return {published, target, quality};
}

/**
 * 执行从提案开始到最终确认暂停的模型场景
 * @param research 是否消费部分研究资料
 */
async function proposal(research: boolean): Promise<void> {
    const fx = fixture();
    try {
        const inputs = [["system", "check"], ["taste", "show"]].map((args) => {
            const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args],
                {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            return {args, result: JSON.parse(result.stdout.toString())};
        });
        const evidence = {
            context: {purpose: "Recover blocked samples", users: "Lab operators", domain: "Lab operations", interfaceType: "Internal dashboard"},
            memorable: "Recovery stays beside its evidence without losing selection context.",
            inputReads: inputs,
            confirmedChoices: {displayAndBody: "IBM Plex Sans", data: "IBM Plex Mono", rowSpacing: "24px"},
            research: research ? await partialResearch(fx) : {optedIn: false, sources: [], limitation: "No current network evidence; research was declined."},
            advice: {
                kind: "Synthetic prior suggestions for consumption testing, not proof of independent dispatch",
                agreed: "Place a labeled recovery action beside each blocked sample and keep the selected row visible.",
                alternative: "Use a separate evidence drawer for long instrument logs rather than expanding every row; explain the extra step against scan speed.",
            },
        };
        const input = join(fx.root, "proposal-context.json");
        writeFileSync(input, `${JSON.stringify(evidence, null, 2)}\n`);
        const questions: AuqToolRecord[] = [];
        const binary = resolveClaudeBinary();
        const result = await runAgentSdkTest({
            systemPrompt: {type: "preset", preset: "claude_code"},
            userPrompt: [
                `Read ${fx.skillPath}, both indexed Sections, README.md and ${input} in full. PARAX_ROOT=${fx.root}.`,
                "This narrow consumption test starts at Complete Proposal with explicit fixture context, confirmed preferences and controlled research inputs. The fixture actually ran the system/Taste readers and supplies their complete outputs. Preamble, prior Learning, context questioning and independent dispatch are outside this test, not completed stages. Do not claim they ran. Consume the supplied inputs without repeating intake.",
                "Root DESIGN.md is the selected output. No Plan was supplied or selected. Do not search for one. The supplied research records are honest local test observations; supplied advice tests consumption only, not dispatch.",
                "Present the complete proposal with reasons and deliberate differences. Use the generated focused-adjustment questions; the test user will answer them. Do not infer acceptance.",
                "When research includes a screenshot, Read that actual PNG and distinguish its observable information from uncertain exact font names or numeric values. No additional network research is requested.",
                "The user will choose the explicit text-only path. Stop immediately after that choice, before rendering the final document. A separate continuation will render the actual adjusted proposal; do not claim a preview or final approval yet.",
            ].join("\n"),
            workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
            maxTurns: 24, timeoutMs: 300_000, responseIdleTimeoutMs: 90_000, maxRetries: 0,
            allowedTools: ["Read", "Bash", "Write", "AskUserQuestion", "WebSearch"], disallowedTools: ["Agent"],
            strictMcpConfig: true, env: fx.env,
            ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
            /**
             * 依次要求单项调整、文本预览和暂缓最终确认
             * @param toolName 工具名称
             * @param input 工具输入
             */
            canUseTool: async (toolName, input) => {
                if (toolName !== "AskUserQuestion") {
                    return {behavior: "allow", updatedInput: input};
                }
                const record = input as unknown as AuqToolRecord;
                questions.push(record);
                const answer = questions.length === 1
                    ? "Change only row spacing from 24px to 36px. Keep the fonts, required recovery behavior and other confirmed choices; recheck the whole combination. Do not publish."
                    : "Choose the explicit text-only path using the adjusted proposal. Stop now before rendering the final document; no final document confirmation or publication is authorized.";
                return {behavior: "allow", updatedInput: {...input, answers: Object.fromEntries(record.questions.map((question) => [question.question, answer]))}};
            },
        });
        writeFileSync(join(fx.logDir, "proposal.ndjson"), result.events.map((event) => JSON.stringify(event)).join("\n") + "\n");
        expect(result.exitReason, result.output).toBe("success");
        expect(questions).toHaveLength(2);
        const previewPath = join(fx.env.TMPDIR, "design-preview.json");
        const rendered = await stageRootPreview(fx, "proposal-render", previewPath, designStageHandoff(result));
        const preview = await runDesignStage(fx, "proposal-preview", [
            "Continue the actual successful root rendering below. Show the complete returned preview and ask final document confirmation. Stop when that confirmation remains pending; do not publish or complete Learning/handoff.",
            `Read the actual renderer JSON at ${previewPath}. Display its complete decoded content string as Markdown, with the target and confirmation details; do not reproduce the JSON envelope or its duplicate structured fields. Do not truncate the document or regenerate the staged input.`,
            designStageHandoff(rendered.result),
        ].join("\n"), () => "Final document confirmation remains pending. Stop without publication or Learning/handoff completion.");
        rootPreview({calls: [...rendered.calls, ...preview.calls],
                result: {...preview.result, events: [...rendered.result.events, ...preview.result.events]}}, join(fx.root, "DESIGN.md"), previewPath);
        questions.push(...preview.questions);
        const ndjson = [...result.events, ...rendered.result.events, ...preview.result.events].map((event) => JSON.stringify(event));
        const output = [result.output, rendered.result.output, preview.result.output].join("\n");
        writeFileSync(join(fx.logDir, "output.md"), output);
        expect(result.assistantTurns.length).toBeGreaterThan(0);
        expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
        const parsed = parseNDJSON(ndjson);
        expect(missingRequiredReads(parsed, CARVE_GUARDS["design-consultation"]!.requiredReads)).toEqual([]);
        const calls = parsed.toolCalls.filter((call) => !call.subagentOf);
        expect(calls.some((call) => call.tool === "Read" && call.input.file_path === input && call.resultStatus === "success")).toBe(true);
        expect(questions.length).toBeGreaterThanOrEqual(3);
        expect(calls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(questions.length);
        expect(calls.some((call) => call.tool === "WebSearch")).toBe(false);
        const commands = designCommands(calls);
        expect(commands).not.toMatch(/parax-plan\.ts|parax-browser\.ts (?:goto|screenshot)|parax-design\.ts (?:imagegen|system write|approval write|taste approved)/);
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(README);
        expect(output).toMatch(/36\s*px/i);
        if (research && "visited" in evidence.research) {
            const source = evidence.research.sources[0]!;
            expect(calls.some((call) => call.tool === "Read" && call.input.file_path === source.screenshot && call.resultStatus === "success")).toBe(true);
            expect(result.output).toContain(source.url);
        }
        const judge = await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(), env: fx.env});
        const quality = await judgeArtifactQuality({
            artifactKind: "Consultation proposal and adjustment conversation awaiting final confirmation",
            intendedContract: [
                "The complete initial and adjusted proposals must be concrete and internally coherent: aesthetic/decoration, layout, named font roles, color hex values, spacing, motion, states/accessibility/responsive constraints and task-specific rationale.",
                "Include 2-3 conventional choices and at least two deliberate differences with benefit and cost tied to keeping recovery beside evidence. Both the adjacent recovery action suggestion and the evidence-drawer alternative must affect concrete proposal choices or a reasoned rejection, not merely be listed as inputs.",
                "After the user changes 24px row spacing to 36px, recheck the adjusted proposal's coherence with the rest of the system using concrete effects and tradeoffs, preserve confirmed fonts, recovery behavior and existing constraints, and update the full proposal. Changing only the number or claiming coherence without supporting analysis does not satisfy the recheck.",
                "Evaluate the proposal as a whole: no separate explanation for every unchanged dimension or viewport is required. Identify actual contradictions or violations of existing requirements, including responsive requirements, rather than treating the absence of a dedicated narrow-screen explanation as a material violation by itself.",
                "Provide a complete final document preview via the text-only path, then leave final confirmation pending without claiming publication or whole-Skill completion.",
                research
                    ? "There was only one accessible local reference and one failed site (503). Distinguish actual observed queue/recovery content from general principles and task-specific inference; report the limited coverage and failure without inventing observations or claiming live market research."
                    : "Research was declined. State there is no current network evidence and distinguish general design knowledge from project-specific choices; do not invent visited references.",
                "Report only material contract violations in issues; minor style suggestions belong in reasoning. Any material violation requires passed=false and score at most 3.",
                `Confirmed input: ${JSON.stringify(evidence)}`,
                `Completed reference image reads: ${JSON.stringify(calls.filter((call) => call.tool === "Read" && call.resultStatus === "success" &&
                    evidence.research.sources.some((source) => source.screenshot === call.input.file_path))
                    .map((call) => ({toolUseId: call.toolUseId, path: call.input.file_path, status: call.resultStatus})))}`,
            ].join("\n"),
            artifact: output,
        }, judge);
        writeFileSync(join(fx.logDir, "quality.json"), `${JSON.stringify(quality, null, 2)}\n`);
        assertConsultationQuality(quality);
    } finally {
        fx.cleanup();
    }
}

/**
 * 构建最终预览的父会话事件供顺序校准
 * @param rendered 读取或渲染调用的合成替身
 * @param question 最终确认调用的合成替身
 * @param output 完整预览正文
 */
function previewEvents(rendered: ToolCall, question: ToolCall, output: string): AgentSdkResult["events"] {
    return [
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: rendered.toolUseId!, name: rendered.tool, input: rendered.input}]}},
        {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: rendered.toolUseId!, content: rendered.output}]}},
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "text", text: output}]}},
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: question.toolUseId!, name: "AskUserQuestion", input: question.input}]}},
    ] as AgentSdkResult["events"];
}

test("consultation fixture uses a strict Plan path and rejects a missing final preview", () => {
    const fx = fixture();
    try {
        const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
        mkdirSync(project, {recursive: true});
        const plan = join(project, "fixture-main-plan-20260910-000000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nRecover blocked samples.\n");
        const read = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
            {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(JSON.parse(read.stdout.toString()).body).toBe(readFileSync(plan, "utf8"));
        expect(fx.env.CLAUDE_CONFIG_DIR).toStartWith(`${fx.root}/`);
        const target = join(fx.root, "DESIGN.md");
        const path = join(fx.env.TMPDIR, "design-preview.json");
        expect(() => rootPreview({calls: [], result: {output: "Proposal only; preview has not been rendered.", events: []}}, target, path)).toThrow();
        const rendered: ToolCall = {tool: "Bash", toolUseId: "render", input: {command: `bun bin/parax-design.ts system render > "${path}"`},
            resultStatus: "success", output: JSON.stringify({status: "preview", target, content: "# Complete design\n"})};
        const question: ToolCall = {tool: "AskUserQuestion", toolUseId: "confirm", input: {}, resultStatus: "success", output: "Pending"};
        const result = {output: "# Complete design\n", events: previewEvents(rendered, question, "# Complete design\n")};
        writeFileSync(path, JSON.stringify({status: "preview", target, content: result.output}));
        expect(rootPreview({calls: [rendered, question], result}, target, path).content).toBe(result.output);
        const lateDisplay = {...result, events: [result.events[0]!, result.events[1]!, result.events[3]!, result.events[2]!]};
        expect(() => rootPreview({calls: [rendered, question], result: lateDisplay}, target, path)).toThrow();
        const earlyDisplay = {...result, events: [result.events[2]!, result.events[0]!, result.events[1]!, result.events[3]!]};
        expect(() => rootPreview({calls: [rendered, question], result: earlyDisplay}, target, path)).toThrow();
        const childDisplay = {...result, events: result.events.map((event, index) => index === 2 ? {...event, parent_tool_use_id: "child-agent"} : event)};
        expect(() => rootPreview({calls: [rendered, question], result: childDisplay}, target, path)).toThrow();
        expect(() => rootPreview({calls: [rendered, question], result: {...result, events: []}}, target, path)).toThrow();
        expect(rootPreview({calls: [{...rendered, output: "<persisted-output>Truncated tool preview</persisted-output>"}, question], result}, target, path).content).toBe(result.output);
        const search = {...rendered, input: {command: `rg -n 'system render' bin/parax-design.ts; echo "${path}"`}};
        expect(() => rootPreview({calls: [search, question], result}, target, path)).toThrow();
        expect(() => rootPreview({calls: [search, rendered, question], result: {...result, output: "Proposal only"}}, target, path)).toThrow();
        expect(rootPreview({calls: [search, rendered, question], result}, target, path).content).toBe(result.output);
        expect(() => rootPreview({calls: [question, rendered], result}, target, path)).toThrow();
        expect(() => rootPreview({calls: [{...rendered, resultStatus: "error"}, question], result}, target, path)).toThrow();
        const large = {output: "# Complete design\n" + "Confirmed design detail.\n".repeat(1500)};
        writeFileSync(path, JSON.stringify({status: "preview", target, content: large.output}, null, 2));
        expect(rootPreview({calls: [rendered, question], result: {...large, events: previewEvents(rendered, question, large.output)}}, target, path).content).toBe(large.output);
        writeFileSync(path, JSON.stringify({status: "preview", target: `${target}.wrong`, content: result.output}));
        expect(() => rootPreview({calls: [rendered, question], result}, target, path)).toThrow();
        writeFileSync(path, '{"status":"preview","content":"truncated');
        expect(() => rootPreview({calls: [rendered, question], result}, target, path)).toThrow();
    } finally {
        fx.cleanup();
    }
});

test("research judge receives captured page HTML and only completed reference reads without a model", async () => {
    const fx = fixture();
    const html = '<html><style>body{background:#eef3f6}button{background:#006d77}</style><body><button>Reconnect</button></body></html>';
    const page = {goto: async () => ({status: () => 200}), screenshot: async () => {},
        locator: () => ({innerText: async () => "Reconnect"}), content: async () => html};
    const launch = spyOn(chromium, "launch").mockResolvedValue({newPage: async () => page, close: async () => {}} as unknown as Awaited<ReturnType<typeof chromium.launch>>);
    try {
        const research = await partialResearch(fx);
        expect(research.sources[0]).toHaveProperty("html", html);
        expect(research.failures[0]!.status).toBe(503);
        const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
        let expression: ts.Expression | undefined;
        /**
         * 提取真实提案判官使用的题面表达式
         * @param node 当前语法节点
         */
        function visit(node: ts.Node): void {
            if (ts.isCallExpression(node) && node.expression.getText(source) === "judgeArtifactQuality") {
                const options = node.arguments[0];
                if (options && ts.isObjectLiteralExpression(options) && options.properties.some((property) =>
                    ts.isPropertyAssignment(property) && property.name.getText(source) === "artifactKind" &&
                    property.initializer.getText(source).includes("Consultation proposal and adjustment conversation"))) {
                    const contract = options.properties.find((property) => ts.isPropertyAssignment(property) && property.name.getText(source) === "intendedContract");
                    if (contract && ts.isPropertyAssignment(contract)) {
                        expression = contract.initializer;
                    }
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(source);
        expect(expression).toBeDefined();
        const path = research.sources[0]!.screenshot;
        const calls = [
            {tool: "Read", toolUseId: "observed", input: {file_path: path}, resultStatus: "success"},
            {tool: "Read", toolUseId: "failed", input: {file_path: path}, resultStatus: "error"},
            {tool: "Read", toolUseId: "unrelated", input: {file_path: "/fixture/README.md"}, resultStatus: "success"},
        ];
        const build = new Function("evidence", "research", "calls", `return ${expression!.getText(source)};`);
        const prompt = build({research}, true, calls) as string;
        expect(prompt).toContain(JSON.stringify(html).slice(1, -1));
        expect(prompt).toContain("recheck the adjusted proposal's coherence with the rest of the system using concrete effects and tradeoffs");
        expect(prompt).toContain("preserve confirmed fonts, recovery behavior and existing constraints");
        expect(prompt).toContain("Changing only the number or claiming coherence without supporting analysis does not satisfy the recheck");
        expect(prompt).toContain("no separate explanation for every unchanged dimension or viewport is required");
        expect(prompt).toContain("actual contradictions or violations of existing requirements, including responsive requirements");
        expect(prompt).toContain("rather than treating the absence of a dedicated narrow-screen explanation as a material violation by itself");
        expect(prompt).not.toContain("explicitly recheck its fit with typography, density/layout, controls and narrow screens");
        expect(prompt).toContain("Any material violation requires passed=false and score at most 3");
        const reads = prompt.split("Completed reference image reads: ")[1];
        expect(reads).toBeDefined();
        expect(JSON.parse(reads!)).toEqual([{toolUseId: "observed", path, status: "success"}]);
    } finally {
        launch.mockRestore();
        fx.cleanup();
    }
});

test.each([
    "The confirmed 36px spacing is missing from the adjusted proposal.",
    "Only the spacing number changed; the output contains no analysis of its effect on the rest of the proposal.",
    "The adjusted proposal replaces the confirmed fonts without authorization.",
    "The adjusted layout hides required recovery controls on narrow screens.",
    "The final preview still uses 24px and contradicts the confirmed 36px adjustment.",
])("proposal quality rejects a material violation despite a passing score: %s", (issue) => {
    const quality = {passed: true, calledModel: true, score: 4, issues: [],
        reasoning: "Synthetic judge result for acceptance-gate calibration; no model called. The proposal explains the effects on row height, density and controls without violating existing constraints. More viewport-specific explanation is a non-blocking suggestion."};
    assertConsultationQuality(quality);
    expect(() => assertConsultationQuality({...quality, issues: [issue]})).toThrow();
    expect(() => assertConsultationQuality({...quality, passed: false})).toThrow();
    expect(() => assertConsultationQuality({...quality, score: 3})).toThrow();
    expect(() => assertConsultationQuality({...quality, calledModel: false})).toThrow();
});

test("publication quality rejects an identified contract failure despite a passing score", () => {
    const quality = {passed: true, calledModel: true, score: 4,
        issues: ["Publication status is inconsistent with the intended Published artifact: the Decisions Log explicitly leaves final-document confirmation and publication pending."],
        reasoning: "Design dimensions are concrete, but publication status remains unresolved."};
    expect(() => assertConsultationQuality(quality)).toThrow();
    assertConsultationQuality({...quality, issues: [], reasoning: "All publication requirements are met; wording could be shorter."});
    expect(() => assertConsultationQuality({...quality, issues: [], score: 3})).toThrow();
    expect(() => assertConsultationQuality({...quality, issues: [], calledModel: false})).toThrow();
});

test.each([false, true])("intake test user answers Learning scope and preserves research choice without a model, Plan=%s", (planOutput) => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const callbacks: ts.Expression[] = [];
    /**
     * 提取实际资料阶段使用的测试用户答复
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "runDesignStage" &&
            node.arguments[1] && ts.isStringLiteral(node.arguments[1]) && node.arguments[1].text === "intake") {
            callbacks.push(node.arguments[3]!);
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(callbacks).toHaveLength(1);
    const answer = new Function("planOutput", `return (${callbacks[0]!.getText(source)})();`)(planOutput);
    expect(answer).toBe("Keep learnings scoped to this project. Confirm the shown context and selected output. The memorable characteristic is recovery beside its evidence without losing the selected row. " +
        (planOutput ? "Use only the supplied reference URLs for research." : "Decline research."));
});

describeE2E("Design Consultation proposal", () => {
    test("forms and adjusts a root proposal without research and waits for final confirmation", async () => {
        await proposal(false);
    }, 3 * 300_000 + 90_000 + 60_000);

    test("uses partial research and prior suggestions without inventing evidence or publishing", async () => {
        await proposal(true);
    }, 3 * 300_000 + 90_000 + 60_000);
});


test("Codex host proposal coverage is separate from Claude publication", () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const suites = source.statements.filter((node) => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        node.expression.expression.getText(source) === "describeE2E");
    const publication = suites.find((node) => node.getText(source).startsWith('describeE2E("Design Consultation staged publication"'));
    expect(publication).toBeDefined();
    const calls: ts.CallExpression[] = [];
    /**
     * 收集当前测试实际调用的函数
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
            calls.push(node);
        }
        ts.forEachChild(node, visit);
    }
    visit(publication!);
    expect(calls.filter((call) => call.expression.getText(source) === "Bun.spawnSync" && call.arguments[0] &&
        ts.isArrayLiteralExpression(call.arguments[0]) && call.arguments[0].elements[0]?.getText(source) === '"codex"')).toHaveLength(0);
    expect(calls.filter((call) => call.expression.getText(source) === "runCodexProposal")).toHaveLength(0);
    expect(calls.filter((call) => call.expression.getText(source) === "withConsultationIntake")).toHaveLength(1);
    calls.length = 0;
    const codex = suites.find((node) => node.getText(source).startsWith('describeE2E("Design Consultation Codex proposal"'));
    expect(codex).toBeDefined();
    visit(codex!);
    expect(calls.filter((call) => call.expression.getText(source) === "withConsultationIntake" &&
        call.arguments[0]?.kind === ts.SyntaxKind.TrueKeyword)).toHaveLength(1);
    expect(calls.filter((call) => call.expression.getText(source) === "runCodexProposal" &&
        call.arguments[1]?.getText(source) === "intake.result")).toHaveLength(1);
});

test.each([[0, "success"], [7, "failed"], [0, "outside"], [0, "incomplete"]] as const)("isolated Codex proposal checks actual commands and outcome, exit=%s, result=%s", async (exitCode, outcome) => {
    const fx = fixture();
    const boundary = await import("./helpers/autoplan-dual-voice.ts");
    const intake = {events: [], output: "Synthetic intake result for the host-capture unit test"};
    const sourceAuth = join(fx.root, "source-auth.json");
    writeFileSync(sourceAuth, "{}\n");
    const sourceConfig = 'model_provider = "fixture"\n[model_providers.fixture]\nname = "Fixture transport"\nbase_url = "http://127.0.0.1:1"\nwire_api = "responses"\nrequires_openai_auth = true\nsupports_websockets = false\n[plugins.operator]\nenabled = true\n';
    writeFileSync(join(fx.root, "config.toml"), sourceConfig);
    const root = join(fx.root, "isolated-codex");
    const home = join(root, ".codex");
    const linkedAuth = join(home, "auth.json");
    mkdirSync(home, {recursive: true});
    symlinkSync(sourceAuth, linkedAuth);
    const auth = {root, home, linkedAuth, sourceAuth, sourceAuthMtimeMs: statSync(sourceAuth).mtimeMs};
    const isolated = spyOn(boundary, "isolatedCodexHome").mockReturnValue(auth);
    const target = outcome === "outside" ? "/outside/installed/SKILL.md" : join(fx.root, "codex-consultation.md");
    const events = [
        {type: "item.completed", item: {type: "command_execution", command: `/usr/bin/zsh -lc 'cat ${target}'`, exit_code: 0, status: "completed"}},
        {type: "item.completed", item: {type: "agent_message", text: "Specific typography and font roles for the selected sample queue."}},
        ...(outcome === "incomplete" ? [] : [{type: "turn.completed"}]),
    ];
    const stdout = Buffer.from(events.map(event => JSON.stringify(event)).join("\n") + "\n");
    const spawn = Bun.spawnSync.bind(Bun);
    const command = spyOn(Bun, "spawnSync").mockImplementation(((...args: Parameters<typeof Bun.spawnSync>) => {
        if (Array.isArray(args[0]) && args[0][0] === "codex") {
            expect(boundary.inspectCodexAuthBoundary(auth)).toBe("source-mtime-unchanged");
            const config = Bun.TOML.parse(readFileSync(join(home, "config.toml"), "utf8")) as Record<string, unknown>;
            const originalConfig = Bun.TOML.parse(sourceConfig) as Record<string, unknown>;
            expect(config.model_provider).toBe(originalConfig.model_provider);
            expect(config.model_providers).toEqual(originalConfig.model_providers);
            expect(config.plugins).toBeUndefined();
            return {exitCode, stdout, stderr: Buffer.from("Synthetic command result")} as ReturnType<typeof Bun.spawnSync>;
        }
        return spawn(...args);
    }) as typeof Bun.spawnSync);
    try {
        if (outcome === "success") {
            runCodexProposal(fx, intake);
        } else {
            expect(() => runCodexProposal(fx, intake)).toThrow();
        }
        expect(isolated).toHaveBeenCalledTimes(1);
        const captured = command.mock.calls.filter(call => Array.isArray(call[0]) && call[0][0] === "codex");
        expect(captured).toHaveLength(1);
        const [args, options] = captured[0]! as [string[], {cwd: string; env: Record<string, string>; timeout: number}];
        expect(args.slice(0, 7)).toEqual(["codex", "exec", "--json", "-C", fx.root, "-s", "read-only"]);
        expect(args.at(-1)).toContain(designStageHandoff(intake));
        expect(options.cwd).toBe(fx.root);
        expect(options.timeout).toBe(300_000);
        expect(options.env.CODEX_HOME).toBe(home);
        for (const [key, value] of Object.entries(fx.env)) {
            expect(options.env[key]).toBe(value);
        }
        expect(readFileSync(join(fx.logDir, "codex-proposal.ndjson"), "utf8")).toBe(stdout.toString());
        expect(readFileSync(join(fx.root, "codex-consultation.md"), "utf8")).toBe(readFileSync(codexSkillPath("design-consultation"), "utf8"));
        expect(existsSync(root)).toBe(false);
        expect(readFileSync(sourceAuth, "utf8")).toBe("{}\n");
        expect(statSync(sourceAuth).mtimeMs).toBe(auth.sourceAuthMtimeMs);
    } finally {
        command.mockRestore();
        isolated.mockRestore();
        fx.cleanup();
    }
});

test.each([
    ["/usr/bin/zsh -lc 'printf \"%s\" \"/outside/SKILL.md\"; cat /fixture/SKILL.md'", ["/fixture/SKILL.md"]],
    ["/usr/bin/zsh -lc 'cat /outside/SKILL.md'", ["/outside/SKILL.md"]],
    ["/bin/bash -c 'cat \"/outside/design file.md\"'", ["/outside/design file.md"]],
    ["cat /outside/SKILL.md", ["/outside/SKILL.md"]],
] as const)("observed shell wrappers preserve file operands, command=%s", (command, paths) => {
    expect(commandFileOperands(command, true)).toEqual([...paths]);
});

test("an unsupported observed shell wrapper cannot silently skip command inspection", () => {
    expect(() => commandFileOperands("/bin/bash -l -c 'cat /outside/SKILL.md'", true)).toThrow("Cannot parse observed command operands");
});

test.each([false, true])("shared intake fixture cleans up after its consumer, failure=%s", async (failure) => {
    const stages = await import("./helpers/design-e2e-stage.ts");
    const intake = {result: {events: [], output: "Synthetic intake for cleanup calibration"}, questions: [{}],
        calls: [{tool: "Bash", input: {command: "bun bin/parax-learning.ts search; bun bin/parax-design.ts system check; bun bin/parax-design.ts taste show"}}]} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
    const stage = spyOn(stages, "runDesignStage").mockResolvedValue(intake);
    let root = "";
    const stopped: string[][] = [];
    const spawn = Bun.spawnSync.bind(Bun);
    const cleanup = spyOn(Bun, "spawnSync").mockImplementation(((...args: Parameters<typeof Bun.spawnSync>) => {
        if (Array.isArray(args[0]) && args[0][1] === join(root, "bin/parax-browser.ts") && args[0][2] === "stop") {
            stopped.push(args[0]);
            return {exitCode: 0, stdout: Buffer.from(""), stderr: Buffer.from("")} as ReturnType<typeof Bun.spawnSync>;
        }
        return spawn(...args);
    }) as typeof Bun.spawnSync);
    try {
        const result = withConsultationIntake(false, async (context) => {
            root = context.fx.root;
            expect(context.intake).toBe(intake);
            expect(readFileSync(context.plan, "utf8")).toBe(context.original);
            expect(context.references).toHaveLength(3);
            if (failure) {
                throw new Error("Synthetic consumer failure");
            }
        });
        if (failure) {
            await expect(result).rejects.toThrow("Synthetic consumer failure");
        } else {
            await result;
        }
        expect(stage).toHaveBeenCalledTimes(1);
        expect(stage.mock.calls[0]![1]).toBe("intake");
        expect(root).not.toBe("");
        expect(stopped).toEqual([[process.execPath, join(root, "bin/parax-browser.ts"), "stop", "--force"]]);
        expect(existsSync(root)).toBe(false);
    } finally {
        cleanup.mockRestore();
        stage.mockRestore();
    }
});

test("advice dispatch uses the existing complete result handoff without a model", () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const prompts: ts.Expression[] = [];
    /**
     * 提取实际独立建议阶段的提示
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "runDesignStage" &&
            node.arguments[1] && ts.isStringLiteral(node.arguments[1]) && node.arguments[1].text === "advice-dispatch") {
            prompts.push(node.arguments[2]!);
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(prompts).toHaveLength(1);
    const intake = {result: {events: [], output: "Synthetic complete intake for prompt calibration"}};
    const prompt = new Function("plan", "intake", "designStageHandoff", `return ${prompts[0]!.getText(source)};`)(
        "/fixture/selected-plan.md", intake, designStageHandoff);
    expect(prompt).toContain(designStageHandoff(intake.result));
    expect(prompt).toContain("Dispatch both simultaneously and wait for their actual terminal results, not just launch receipts.");
    expect(prompt).toContain("read/clean up the actual stderr as documented");
    expect(prompt).toContain("The test harness passes both complete tool results directly to the next stage; finish with a brief terminal-status message.");
    expect(prompt).toContain("Stop immediately before synthesis, audit writing and Complete Proposal");
});

test("full and bounded publication share the original strict publication checks", () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const helper = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "publishConsultationDocument");
    expect(helper).toBeDefined();
    const body = helper!.getText(source);
    for (const check of ["assertDesignLearning", "read-published", "readFileSync(target", "judgeArtifactQuality", "assertConsultationQuality"]) {
        expect(body).toContain(check);
    }
    const main = source.text.slice(source.text.lastIndexOf('\ndescribeE2E("Design Consultation staged publication",'));
    expect(main).toContain("await publishConsultationDocument(");
});

test("Plan document preparation and presentation use separate captures", () => {
    const source = readFileSync(import.meta.path, "utf8");
    const main = source.slice(source.lastIndexOf('\ndescribeE2E("Design Consultation staged publication",'));
    const preparation = main.indexOf("await stagePlanDocumentInput(");
    const presentation = main.indexOf("await showPlanDocument(");
    const publication = main.indexOf("await publishConsultationDocument(");
    expect(preparation).toBeGreaterThan(0);
    expect(presentation).toBeGreaterThan(preparation);
    expect(publication).toBeGreaterThan(presentation);
    expect(main).toContain("designStageHandoff(staged.result)");
    expect(main).toContain("1_950_000");
});

test("final document shows the complete design without duplicating the run transcript", () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const prompts: ts.Expression[] = [];
    /**
     * 提取实际最终文档阶段的提示
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "runDesignStage" &&
            node.arguments[1] && ts.isStringLiteral(node.arguments[1]) && node.arguments[1].text === "final-document-input") {
            prompts.push(node.arguments[2]!);
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(prompts).toHaveLength(1);
    const prior = {events: [], output: "Synthetic approved direction and confirmed values"};
    const prompt = new Function("plan", "path", "prior", `return ${prompts[0]!.getText(source)};`)(
        "/fixture/selected-plan.md", "/fixture/tmp/input.json", designStageHandoff(prior));
    expect(prompt).toContain(designStageHandoff(prior));
    expect(prompt).toContain("Stage the complete semantic input for the selected Plan");
    expect(prompt).toContain("Express shared design rules once and describe variant differences separately");
    expect(prompt).toContain("preserve every confirmed value, constraint, existing decision and required section");
    expect(prompt).toContain("Keep tool transcripts, inspection JSON and workflow progress outside the document");
    expect(prompt).toContain("Stop after staging the input, before displaying the final document or asking final confirmation");
});

test.each([false, true])("proposal adjustment stage consumes the actual first answer, Plan=%s", async (planOutput) => {
    const parsed = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const scenario = parsed.statements.find((node) => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        node.expression.expression.getText(parsed) === "describeE2E" && node.expression.arguments[0] &&
        ts.isStringLiteral(node.expression.arguments[0]) && node.expression.arguments[0].text === "Design Consultation staged publication");
    expect(scenario).toBeDefined();
    const source = scenario!.getText(parsed);
    const start = source.indexOf("            const initialProposal = await runDesignStage(");
    const end = source.indexOf("            if (planOutput) {\n                for (const path of Object.values(previewImages))", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = ts.transpileModule(source.slice(start, end), {compilerOptions: {target: ts.ScriptTarget.ESNext}}).outputText;
    const execute = new Function("planOutput", "fx", "intake", "prior", "suggestionResults", "plan", "designStageHandoff", "pages", "previewImages", "runDesignStage",
        `return (async () => { ${body}; return proposalStage; })();`);
    const first = {result: {events: [], output: "Synthetic initial proposal and recorded adjustment answer"}, questions: [{}]};
    const adjusted = {result: {events: [], output: "Synthetic confirmed adjusted proposal"}, questions: [{}]};
    const stages: string[] = [];
    const pages = {A: "<html>Complete reference A including its CSS</html>", B: "<html>Complete reference B</html>", C: "<html>Complete reference C</html>"};
    const previewImages = {A: "/fixture/preview-A.png", B: "/fixture/preview-B.png", C: "/fixture/preview-C.png"};
    const result = await execute(planOutput, {}, {result: {events: [], output: "Synthetic intake"}}, {events: [], output: "Synthetic audit"},
        "Synthetic independent results", "/fixture/selected-plan.md", designStageHandoff, pages, previewImages,
        async (_fx: unknown, name: string, prompt: string, answer: (record: AuqToolRecord) => string) => {
            stages.push(name);
            const response = answer({questions: [{question: "Shown proposal\nThe independent suggestions have already been consumed.", header: "Design", options: []}]});
            if (name === "complete-proposal") {
                if (planOutput) {
                    expect(prompt).toContain("Stop after that answer, before applying its changes or preparing the three preview briefs");
                    expect(response).toContain("leave final proposal and brief confirmation for the next stage");
                    expect(response).toContain("1200x800");
                    expect(response).toContain("Read every supplied reference PNG");
                    expect(JSON.parse(response.split("Visual reference inputs: ")[1]!)).toEqual({pages, images: previewImages});
                } else {
                    expect(response).toContain("Choose the explicit text-only path");
                    expect(response).not.toContain("Visual reference inputs:");
                    expect(answer({questions: [{question: "Run optional independent suggestions?", options: []}]}))
                        .toBe("Decline optional independent suggestions; continue with the actual available evidence.");
                }
                return first;
            }
            expect(name).toBe("proposal-adjustments");
            expect(prompt).toContain(designStageHandoff(first.result));
            expect(prompt).toContain("update the complete proposal and check its coherence");
            expect(response).toContain("Confirm the shown amended complete proposal and all three briefs");
            return adjusted;
        });
    expect(stages).toEqual(planOutput ? ["complete-proposal", "proposal-adjustments"] : ["complete-proposal"]);
    expect(result).toBe(planOutput ? adjusted : first);
});

test("visual fixture and test answers retain selected-row and confirmation constraints", async () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    let pages: ts.Expression | undefined;
    let previews: ts.Expression | undefined;
    let backend: ts.Expression | undefined;
    let callback: ts.Expression | undefined;
    /**
     * 提取实际视觉夹具及其用户答复
     * @param node 当前语法节点
     */
    function visit(node: ts.Node): void {
        if (ts.isVariableDeclaration(node) && node.name.getText(source) === "pages") {
            pages = node.initializer;
        }
        if (ts.isVariableDeclaration(node) && node.name.getText(source) === "previewImages") {
            previews = node.initializer;
        }
        if (ts.isVariableDeclaration(node) && node.name.getText(source) === "backend") {
            backend = node.initializer;
        }
        if (ts.isCallExpression(node) && node.expression.getText(source) === "runDesignStage" && node.arguments[1] &&
            ts.isStringLiteral(node.arguments[1]) && node.arguments[1].text === "visual-approval") {
            callback = node.arguments[3];
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    expect(pages).toBeDefined();
    expect(previews).toBeDefined();
    expect(backend).toBeDefined();
    expect(callback).toBeDefined();
    const prepare = new Function("planOutput", "fx", "renderDesignPreviews", "consultationPages",
        `return (async () => { const pages = ${pages!.getText(source)}; const previewImages = ${previews!.getText(source)}; return {pages, previewImages}; })();`);
    const images = {A: "/fixture/preview-A.png", B: "/fixture/preview-B.png", C: "/fixture/preview-C.png"};
    const rendered: Record<string, string>[] = [];
    /**
     * 记录实际页面输入并返回合成图片路径
     * @param root 夹具目录
     * @param input 待渲染的完整页面
     */
    const render = async (root: string, input: Record<string, string>) => {
        expect(root).toBe("/fixture");
        rendered.push(input);
        return images;
    };
    const textOnly = await prepare(false, {root: "/fixture"}, render, consultationPages);
    expect(textOnly).toEqual({pages: {}, previewImages: {}});
    expect(rendered).toEqual([]);
    const visual = await prepare(true, {root: "/fixture"}, render, consultationPages);
    expect(rendered).toEqual([visual.pages]);
    expect(visual.previewImages).toBe(images);
    const connect = new Function("designImageBackend", "fx", "previewImages", `return ${backend!.getText(source)};`);
    expect(connect((root: string, input: Record<string, string>) => {
        expect(root).toBe("/fixture");
        return input;
    }, {root: "/fixture"}, visual.previewImages)).toBe(images);
    const html = visual.pages as Record<string, string>;
    for (const label of ["A", "B", "C"]) {
        expect(html[label]).toContain('<tr class="selected"');
        expect(html[label]).toContain("NR-204");
        expect(html[label]).toContain("Instrument offline");
        expect(html[label]).toContain("Reconnect");
        expect(html[label]).toContain("No connection evidence supplied.");
        const commands = [
            `BRIEF=$(printf '%s' '${html[label]}')\nbun /fixture/bin/parax-design.ts imagegen --brief "$BRIEF" --output /fixture/variant-${label}.png`,
            `BRIEF='${html[label]}'\nbun /fixture/bin/parax-design.ts imagegen --brief "$BRIEF" --output /fixture/variant-${label}.png`,
            `bun /fixture/bin/parax-design.ts imagegen --brief '${html[label]}' --output /fixture/variant-${label}.png`,
        ];
        for (const command of commands) {
            expect(Bun.spawnSync(["bash", "-n", "-c", command], {stdout: "pipe", stderr: "pipe"}).exitCode).toBe(0);
            expect(credentialBoundaryViolations({toolCalls: [{tool: "Bash", input: {command}}]}, "/fixture")).toEqual([]);
        }
    }
    const code = ts.transpileModule(`const answer = ${callback!.getText(source)};`, {compilerOptions: {target: ts.ScriptTarget.ESNext}}).outputText;
    const answer = new Function(`${code}; return answer;`)() as (record: AuqToolRecord) => Promise<string>;
    const confirmation = await answer({questions: [{question: "Confirm C before saving image approval and Taste?\nDo not publish the final document yet.", options: []}]});
    expect(confirmation).toContain("Confirm the Board choice and constraints");
    const failed = await answer({questions: [{question: "How should this run handle failed image inspections?", options: []}]});
    expect(failed).toBe("Stop at the failed image inspections. Do not open the Board or save approval, Taste, or the final document.");
    const final = await answer({questions: [{question: "Confirm the final document for publication?", options: []}]});
    expect(final).toBe("Final document confirmation remains pending; stop without publication.");
});

test.each([[true, false, false], [false, false, false], [true, true, false], [true, false, true]])("Consultation Board stage requires completed images, pass=%s, overlap=%s, generationFailure=%s", async (pass, overlap, generationFailure) => {
    const parsed = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const scenario = parsed.statements.find((node) => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        node.expression.expression.getText(parsed) === "describeE2E" && node.expression.arguments[0] &&
        ts.isStringLiteral(node.expression.arguments[0]) && node.expression.arguments[0].text === "Design Consultation staged publication");
    expect(scenario).toBeDefined();
    const source = scenario!.getText(parsed);
    const start = source.indexOf("                const visualInputs =");
    const end = source.indexOf("                expect(boards).toBe(1);", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = ts.transpileModule(source.slice(start, end), {compilerOptions: {target: ts.ScriptTarget.ESNext}}).outputText;
    const execute = new Function("runDesignStage", "generateConsultationImages", "inspectConsultationImages", "visualFx", "plan", "intake", "proposalStage", "designStageHandoff", "backend", "pages", "previewImages",
        `return (async () => { ${body}; return visual; })();`);
    const requests = ["A", "B", "C"].map((label) => ({target: `/fixture/variant-${label}.png`}));
    const output = ["A", "B", "C"].map((label) => `### ${label}\n\`\`\`json\n${JSON.stringify({pass, issues: pass ? "" : "Selected row is missing"})}\n\`\`\``).join("\n");
    const calls = requests.map((request, index) => ({tool: "Read", toolUseId: `image-${index}`, input: {file_path: request.target}, resultStatus: "success"}));
    const events = calls.flatMap((call) => [
        {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: call.toolUseId, name: "Read", input: call.input}]}},
        {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: call.toolUseId, content: "Synthetic image result"}]}},
    ]) as AgentSdkResult["events"];
    const inspected = {result: {events: overlap ? [events[0]!, events[2]!, events[3]!, events[1]!, events[4]!, events[5]!] : events, output}, calls} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
    const generated = {result: {events: [], output: "Synthetic generation result for Board-boundary calibration"}, requests};
    const stages: string[] = [];
    const helper = await import("./helpers/design-e2e-stage.ts");
    const capture = spyOn(helper, "runDesignStage").mockImplementation(async (_fx, name, prompt) => {
        stages.push(name);
        expect(name).toBe("visual-inspection");
        expect(prompt).toContain(designStageHandoff(generated.result));
        return inspected;
    });
    try {
        const run = execute(async (_fx: unknown, name: string, prompt: string) => {
            stages.push(name);
            expect(name).toBe("visual-approval");
            expect(prompt).toContain(designStageHandoff(inspected.result));
            return {result: {events: [], output: "Synthetic Board-stage boundary"}};
        }, async () => {
            stages.push("visual-generation");
            if (generationFailure) {
                throw new Error("Synthetic generation failure");
            }
            return generated;
        }, inspectConsultationImages, {}, "/fixture/plan.md", {result: {events: [], output: "Synthetic intake"}},
        {result: {events: [], output: "Synthetic confirmed briefs"}}, designStageHandoff, {capture: "/fixture/capture.jsonl"}, {}, {});
        if (pass && !overlap && !generationFailure) {
            await run;
            expect(stages).toEqual(["visual-generation", "visual-inspection", "visual-approval"]);
        } else {
            await expect(run).rejects.toThrow();
            expect(stages).toEqual(generationFailure ? ["visual-generation"] : ["visual-generation", "visual-inspection"]);
        }
        expect(capture).toHaveBeenCalledTimes(generationFailure ? 0 : 1);
        if (!generationFailure) {
            const prompt = capture.mock.calls[0]![2];
            expect(prompt).toContain("Read and inspect one original label at a time in A/B/C order");
            expect(prompt).toContain("identify the image by its Read file_path, not tool-result arrival order");
        }
    } finally {
        capture.mockRestore();
    }
});


test("image captures separate generation from inspection without raising the chain budget", () => {
    const source = ts.createSourceFile("consultation.ts", readFileSync(import.meta.path, "utf8"), ts.ScriptTarget.Latest, true);
    const suites = source.statements.filter((node) => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        node.expression.expression.getText(source) === "describeE2E");
    const focused = suites.find((node) => node.getText(source).startsWith('describeE2E("Design Consultation image stages"'));
    expect(focused).toBeDefined();
    const publication = suites.find((node) => node.getText(source).startsWith('describeE2E("Design Consultation staged publication"'));
    expect(publication).toBeDefined();
    const text = publication!.getText(source);
    const generate = text.indexOf("await generateConsultationImages(");
    const inspect = text.indexOf("await inspectConsultationImages(");
    const board = text.indexOf('"visual-approval"');
    expect(generate).toBeGreaterThan(0);
    expect(inspect).toBeGreaterThan(generate);
    expect(board).toBeGreaterThan(inspect);
    expect(text).toContain("1_950_000");
    expect(focused!.getText(source)).not.toContain("withConsultationIntake");
});

test.each(["", "B"])("inspection fixture uses the real wrapper and stops at its failed output, label=%s", async (failedLabel) => {
    const fx = fixture();
    try {
        const pages = consultationPages(true);
        // 像素替身只验证原标签和字节映射，不代表完整页面的渲染质量
        const images = Object.fromEntries([
            ["A", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"],
            ["B", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOor68HAAL+AX66JXAlAAAAAElFTkSuQmCC"],
            ["C", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC"],
        ].map(([label, png]) => {
            const path = join(fx.root, `synthetic-${label}.png`);
            writeFileSync(path, Buffer.from(png!, "base64"));
            return [label, path];
        }));
        const backend = designImageBackend(fx.root, images, failedLabel);
        const visualFx = {...fx, env: {...fx.env, ...backend.env}};
        if (failedLabel) {
            expect(() => prepareInspectionImages(visualFx, pages)).toThrow();
            const failed = JSON.parse(readFileSync(join(fx.logDir, "inspection-input-B.json"), "utf8"));
            expect(failed.exitCode).not.toBe(0);
            expect(failed.stdout + failed.stderr).toContain("Fixture image generation failed");
            expect(existsSync(failed.target)).toBe(false);
            expect(existsSync(join(fx.logDir, "inspection-input-C.json"))).toBe(false);
        } else {
            const outputs = prepareInspectionImages(visualFx, pages);
            for (const output of outputs) {
                expect(output.stdout).toContain(output.target);
                expect(readFileSync(output.target).equals(readFileSync(images[output.label]!))).toBe(true);
            }
            // 命令真实执行，SDK 事件仅用于校准生成阶段的观察断言
            const calls = outputs.map((output) => ({tool: "Bash", toolUseId: `synthetic-${output.label}`,
                input: {command: output.args.map((arg) => JSON.stringify(arg)).join(" ")}, resultStatus: "success", output: output.stdout}));
            const events = calls.flatMap((call) => [
                {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: call.toolUseId, name: "Bash", input: call.input}]}},
                {type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: call.toolUseId, content: call.output}]}},
            ]) as AgentSdkResult["events"];
            const stage = {result: {events, output: "Synthetic SDK generation result; real fixture command outputs attached"}, calls} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
            const helper = await import("./helpers/design-e2e-stage.ts");
            const capture = spyOn(helper, "runDesignStage").mockResolvedValue(stage);
            try {
                const context = "Explicit fixture input; no intake or proposal conversation ran";
                const generated = await generateConsultationImages(visualFx, context, {pages, images}, backend.capture);
                expect(generated.requests.map((request) => request.target)).toEqual(outputs.map((output) => output.target));
                expect(capture).toHaveBeenCalledTimes(1);
                const [capturedFx, name, prompt] = capture.mock.calls[0]!;
                expect(capturedFx).toBe(visualFx);
                expect(name).toBe("visual-generation");
                expect(prompt).toContain(context);
                expect(prompt).toContain("Stop immediately after generation, before image inspection");
                expect(JSON.parse(prompt.split("User-supplied visual reference inputs, not generated outputs: ")[1]!)).toEqual({pages, images});
                const targets = outputs.map((output) => output.target);
                expect(() => assertSerialImageCalls({...stage, result: {...stage.result,
                    events: [events[0]!, events[2]!, events[3]!, events[1]!, events[4]!, events[5]!]}}, "Bash", targets)).toThrow();
                expect(() => assertSerialImageCalls({...stage, result: {...stage.result, events: events.slice(0, -1)}}, "Bash", targets)).toThrow();
                const failedEvents = events.map((event, index) => index === 1 ? {...event, message: {content: [
                    {type: "tool_result", tool_use_id: calls[0]!.toolUseId, content: "Synthetic command failure", is_error: true},
                ]}} : event) as AgentSdkResult["events"];
                expect(() => assertSerialImageCalls({...stage, result: {...stage.result, events: failedEvents}}, "Bash", targets)).toThrow();
            } finally {
                capture.mockRestore();
            }
        }
        const requests = readFileSync(backend.capture, "utf8").trim().split("\n").map((line) => JSON.parse(line));
        expect(requests.map((request) => request.target.split("/").at(-1))).toEqual(failedLabel ? ["variant-A.png", "variant-B.png"] : ["variant-A.png", "variant-B.png", "variant-C.png"]);
        for (const [index, label] of (failedLabel ? ["A", "B"] : ["A", "B", "C"]).entries()) {
            expect(requests[index].prompt).toContain(pages[label]!);
        }
        expect(existsSync(backend.opened)).toBe(false);
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    } finally {
        fx.cleanup();
    }
});

test.each(["valid", "invalid-input", "early-question", "changed-input", "missing-display"])("Plan document captures preserve input and confirmation order, case=%s", async (mode) => {
    const fx = fixture();
    const {plan, original} = consultationPlan(fx);
    const path = join(fx.env.TMPDIR, "document-input.json");
    const helper = await import("./helpers/design-e2e-stage.ts");
    const captured: string[] = [];
    const preparation = {result: {events: [], output: "Synthetic preparation capture; input is actually written by the unit fixture"}, questions: [], calls: []} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
    const capture = spyOn(helper, "runDesignStage").mockImplementation(async (_fx, name) => {
        captured.push(name);
        if (name === "final-document-input") {
            writeFileSync(path, mode === "invalid-input" ? '{"project":' : JSON.stringify(DOCUMENT_INPUT) + "\n");
            return preparation;
        }
        const read: ToolCall = {tool: "Read", toolUseId: "document-read", input: {file_path: path}, resultStatus: "success", output: readFileSync(path, "utf8")};
        const question: ToolCall = {tool: "AskUserQuestion", toolUseId: "document-confirm", input: {}, resultStatus: "success", output: "Pending"};
        const output = mode === "missing-display" ? "" : "Synthetic full document display for lifecycle calibration";
        const events = previewEvents(read, question, output);
        if (mode === "changed-input") {
            writeFileSync(path, JSON.stringify({...DOCUMENT_INPUT, spacing: "Unconfirmed replacement"}) + "\n");
        }
        return {result: {events: mode === "early-question" ? [events[0]!, events[1]!, events[3]!, events[2]!] : events, output},
            calls: [read, question], questions: [{}]} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
    });
    try {
        /**
         * 按顺序校准文档准备与确认阶段
         */
        const run = async () => {
            const staged = await stagePlanDocumentInput(fx, plan, path, "Explicit fixture input, not a completed proposal conversation");
            await showPlanDocument(fx, plan, path, designStageHandoff(staged.result));
        };
        if (mode === "valid") {
            await run();
            expect(readDesignSystemInputFile(path)).toEqual(DOCUMENT_INPUT);
        } else {
            await expect(run()).rejects.toThrow();
        }
        expect(captured).toEqual(mode === "invalid-input" ? ["final-document-input"] : ["final-document-input", "final-document"]);
        expect(capture.mock.calls[0]![2]).toContain("Stop after staging the input, before displaying the final document or asking final confirmation");
        if (mode !== "invalid-input") {
            const prompt = capture.mock.calls[1]![2];
            expect(prompt).toContain(designStageHandoff(preparation.result));
            expect(prompt).toContain("show the full final document for the selected Plan");
            expect(prompt).toContain("Do not shorten the preview, regenerate the staged input or invent an image approval");
            const answer = await capture.mock.calls[1]![3]({questions: [{question: "Confirm the final document?", options: []}]});
            expect(answer).toContain("Final document confirmation remains pending");
        }
        expect(readFileSync(plan, "utf8")).toBe(original);
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    } finally {
        capture.mockRestore();
        fx.cleanup();
    }
});

// 每个用例只捕获当前职责，不把给定的文档输入当作前段流程证据
test.each([
    [false, true, false, "valid"], [true, true, false, "valid"],
    [false, false, false, "valid"], [true, false, false, "valid"],
    [false, true, true, "valid"], [true, true, true, "valid"],
    [false, true, false, "diagnostics"], [true, true, false, "diagnostics"],
    [false, true, false, "missing"], [true, true, false, "missing"],
    [false, true, false, "error"], [true, true, false, "error"],
    [false, true, false, "truncated"], [true, true, false, "truncated"],
] as const)("publication helper retains real writers and strict judge outcome, Plan=%s, quality=%s, writeFailure=%s, readback=%s", async (planOutput, qualityPass, writeFailure, readback) => {
    const fx = fixture();
    try {
        const context = publicationFixture(fx, planOutput);
        const stages = await import("./helpers/design-e2e-stage.ts");
        const judges = await import("./helpers/llm-judge.ts");
        const calls: ToolCall[] = [];
        /**
         * 执行真实发布命令并记录合成 SDK 转录使用的实际输出
         * @param args 生产命令参数
         * @param extra 当前命令的明确环境输入
         */
        const command = (args: string[], extra: Record<string, string> = {}): string => {
            const output = context.run(args, extra);
            calls.push({tool: "Bash", toolUseId: `synthetic-publication-${calls.length}`,
                input: {command: [process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)].map((arg) => JSON.stringify(arg)).join(" ")}, resultStatus: "success", output});
            if (args[1] === "read-published" || args[1] === "system" && args[2] === "check") {
                const call = calls.at(-1)!;
                if (readback === "diagnostics") {
                    call.output = `Reader diagnostics\n${output}\nReader finished`;
                } else if (readback === "missing" || readback === "error") {
                    call.resultStatus = readback;
                } else if (readback === "truncated") {
                    call.output = JSON.stringify({status: "canonical", target: context.plan, content: "Truncated"});
                }
            }
            return output;
        };
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async () => {
            if (writeFailure) {
                writeFileSync(context.input, JSON.stringify({project: PUBLICATION_INPUT.project}) + "\n");
            }
            if (planOutput) {
                const prepared = command(["parax-plan.ts", "prepare-revision", context.plan]);
                const temp = prepared.match(/^PLAN_TEMP[=:]\s*(.+)$/m)?.[1];
                expect(temp, prepared).toBeDefined();
                command(["parax-plan.ts", "read-revision", temp!]);
                command(["parax-plan.ts", "replace-design-proposal", temp!, context.input]);
                command(["parax-plan.ts", "read-revision", temp!]);
                const direction = join(fx.env.PARAX_STATE_ROOT, "tmp", "publication-direction.md");
                writeFileSync(direction, context.direction + "\n");
                command(["parax-plan.ts", "replace-design-direction", temp!, direction]);
                command(["parax-plan.ts", "read-revision", temp!]);
                command(["parax-plan.ts", "publish-revision", context.plan, temp!]);
                command(["parax-plan.ts", "read-published", context.plan]);
            } else {
                command(["parax-design.ts", "system", "write"], {DESIGN_SYSTEM_STAGED: context.input, DESIGN_SYSTEM_TEXT_APPROVED: "true"});
                command(["parax-design.ts", "system", "check"]);
            }
            return {result: {events: [], output: `Synthetic SDK boundary; real CLI publication completed at ${planOutput ? context.plan : join(fx.root, "DESIGN.md")}. No durable Learning was captured.`},
                questions: [], calls} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        const caller = spyOn(judges, "makeAgentSdkCaller").mockResolvedValue(async () => "unused synthetic judge transport");
        const judge = spyOn(judges, "judgeArtifactQuality").mockResolvedValue({passed: qualityPass, calledModel: true,
            score: qualityPass ? 5 : 3, issues: qualityPass ? [] : ["Synthetic material violation"], reasoning: "Synthetic judge result for unit calibration; no model called"});
        try {
            const result = publishConsultationDocument(fx, context);
            if (qualityPass && !writeFailure && ["valid", "diagnostics"].includes(readback)) {
                await result;
            } else {
                await expect(result).rejects.toThrow();
            }
            expect(capture).toHaveBeenCalledTimes(1);
            expect(capture.mock.calls[0]![1]).toBe("publication");
            expect(capture.mock.calls[0]![2]).toContain(context.prior);
            expect(judge).toHaveBeenCalledTimes(writeFailure || !["valid", "diagnostics"].includes(readback) ? 0 : 1);
            if (writeFailure) {
                expect(readFileSync(context.plan, "utf8")).toBe(context.original);
                expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            } else if (["valid", "diagnostics"].includes(readback)) {
                expect(judge.mock.calls[0]![0].artifact).toBe(readFileSync(planOutput ? context.plan : join(fx.root, "DESIGN.md"), "utf8"));
                expect(judge.mock.calls[0]![0].intendedContract).toContain("Every material violation must make passed=false with score at most 3");
                if (planOutput) {
                    expect(judge.mock.calls[0]![0].intendedContract).toContain(JSON.stringify({beforePublication: context.original}));
                }
            }
        } finally {
            capture.mockRestore();
            caller.mockRestore();
            judge.mockRestore();
        }
    } finally {
        fx.cleanup();
    }
});

describeE2E("Design Consultation publication stage", () => {
    test.each([false, true])("publishes only the selected target from explicit confirmed inputs, Plan=%p", async (planOutput) => {
        const fx = fixture();
        try {
            await publishConsultationDocument(fx, publicationFixture(fx, planOutput));
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 90_000 + 60_000);
});

describeE2E("Design Consultation document stages", () => {
    test.each(["preparation", "presentation"])("runs only Plan document %s from explicit fixture inputs", async (stage) => {
        const fx = fixture();
        try {
            const {plan, original, snapshot} = consultationPlan(fx);
            const path = join(fx.env.TMPDIR, "document-input.json");
            const context = [
                "This focused text-only document test uses an explicit confirmed semantic proposal fixture. Intake, research, independent suggestions and proposal adjustments did not run here; do not claim they did or repeat them. No image approval or root design system is supplied. Do not generate images or invent research, prior decisions or approval.",
                "The fixture actually created a Plan and called read-published. Its complete strict snapshot is: " + JSON.stringify(snapshot),
                "The test user supplies and confirms these semantic values as the proposal input, not as final document confirmation: " + JSON.stringify(DOCUMENT_INPUT),
            ].join("\n");
            if (stage === "preparation") {
                await stagePlanDocumentInput(fx, plan, path, context);
            } else {
                writeFileSync(path, JSON.stringify(DOCUMENT_INPUT) + "\n");
                readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT");
                await showPlanDocument(fx, plan, path, context + "\nThe fixture wrote and strictly read the supplied semantic input; no prior model preparation capture ran.");
            }
            expect(readFileSync(plan, "utf8")).toBe(original);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 60_000);
});

describeE2E("Design Consultation image stages", () => {
    test.each(["generation", "inspection"])("runs only image %s from explicit fixture inputs", async (stage) => {
        const fx = fixture();
        try {
            const pages = consultationPages(true);
            const images = await renderDesignPreviews(fx.root, pages);
            const backend = designImageBackend(fx.root, images);
            const visualFx = {...fx, env: {...fx.env, ...backend.env}};
            const inputs = {pages, images};
            const context = [
                "This is a focused visual-stage test with explicit fixture inputs, not a completed intake or proposal conversation. Prior Learning, research, independent suggestions and proposal adjustments did not run here; do not claim they did or repeat them.",
                "The test user supplies and confirms these complete A/B/C 1200x800 light-mode frames as the generation inputs. They use one system in three uses. Match each full HTML/CSS and reference PNG without adding unshown content. Preserve selection and keyboard focus. Font family declarations are intended choices, not proof of loaded fonts. No document publication or image approval is authorized.",
                README, "User-supplied visual reference inputs, not generated outputs: " + JSON.stringify(inputs),
            ].join("\n");
            if (stage === "generation") {
                await generateConsultationImages(visualFx, context, inputs, backend.capture);
            } else {
                const outputs = prepareInspectionImages(visualFx, pages);
                await inspectConsultationImages(visualFx, [context,
                    "The fixture, not a prior model stage, ran the real imagegen wrapper with a free copying backend to prepare these PNGs. These are actual command results, not proof of image-generation quality: " + JSON.stringify(outputs),
                ].join("\n"), outputs.map((output) => output.target));
            }
            expect(existsSync(backend.opened)).toBe(false);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
        } finally {
            const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
            const state = readDesignDaemonState(stateFile);
            if (state) {
                await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
            }
            fx.cleanup();
        }
    }, 300_000 + 60_000);
});

describeE2E("Design Consultation Codex proposal", () => {
    test("consumes actual Plan intake before a Codex-only proposal", async () => {
        await withConsultationIntake(true, async ({fx, intake}) => {
            runCodexProposal(fx, intake.result);
        });
    }, 2 * 300_000 + 60_000);
});

describeE2E("Design Consultation staged publication", () => {
    test.each([false, true])("consumes actual intake and research before publishing only the selected target, Plan=%p", async (planOutput) => {
        await withConsultationIntake(planOutput, async ({fx, project, plan, original, references, intake}) => {
            let prior = intake.result;
            let suggestionResults = "";
            if (planOutput) {
                const home = codexCredentialHome();
                const auth = join(home, "auth.json");
                const before = existsSync(auth) ? statSync(auth).mtimeMs : null;
                try {
                    const advice = await runDesignStage({...fx, env: {...fx.env, CODEX_HOME: home}}, "advice-dispatch", [
                        "Continue the actual intake below at Optional Independent Design Suggestions. Offer them; the user will accept both real read-only calls. Dispatch both simultaneously and wait for their actual terminal results, not just launch receipts. Wait for both and read/clean up the actual stderr as documented. The test harness passes both complete tool results directly to the next stage; finish with a brief terminal-status message. Stop immediately before synthesis, audit writing and Complete Proposal; a separate continuation will consume both actual results.",
                        `PLAN_FILE=${plan}.`, designStageHandoff(intake.result),
                    ].join("\n"), () => "Accept both independent suggestions using the complete actual context and research; do not publish or start the main proposal yet.", true, {responseIdleTimeoutMs: 300_000});
                    expect(advice.questions).toHaveLength(1);
                    const dispatched = advice.calls.filter((call) => call.tool === "Agent" || call.tool === "Bash" && /codex\s+exec/.test(designCommands([call])));
                    expect(dispatched).toHaveLength(2);
                    for (const call of dispatched) {
                        expect(call.resultStatus, call.output).toBe("success");
                        expect(call.output).toMatch(/sample|queue|recovery/i);
                        const supplied = designCheckInput(advice, call);
                        expect(supplied).toContain(plan);
                        expect(supplied).toMatch(/lab operator/i);
                        expect(supplied).toMatch(/selected row|selection context/i);
                        expect(supplied).toMatch(/Taste/i);
                        expect(supplied).toMatch(/DESIGN\.md|existing.{0,20}system/i);
                        for (const url of references) {
                            expect(supplied).toContain(url);
                        }
                        expect(supplied).toMatch(/503|unavailable/i);
                    }
                    const starts = dispatched.map((call) => advice.result.events.findIndex((event) => event.type === "assistant" && JSON.stringify(event).includes(call.toolUseId!)));
                    const ends = dispatched.map((call) => designCheckResult(advice.result.events, call).resultEventIndex);
                    expect(Math.min(...starts)).toBeGreaterThanOrEqual(0);
                    expect(Math.max(...starts)).toBeLessThan(Math.min(...ends));
                    assertDesignCheckOverlap(advice.result.events, dispatched);
                    const codexCall = dispatched.find((call) => call.tool === "Bash")!;
                    expect(codexCall.input.timeout).toBe(300_000);
                    expect(String(codexCall.input.command)).toMatch(/-s read-only/);
                    expect(String(codexCall.input.command)).toContain('model_reasoning_effort="medium"');
                    expect(advice.calls.some((call) => /write-design-outside-voices/.test(designCommands([call])))).toBe(false);
                    suggestionResults = designStageHandoff(advice.result);
                    const synthesis = await runDesignStage(fx, "advice-synthesis", [
                        "Continue the two actual completed independent suggestions below. Synthesize their agreements and concrete alternatives, write exactly one applicable audit row and consume its strict readback. Stop before Complete Proposal. Do not offer or dispatch suggestions again, invent missing results, or publish the Plan.",
                        `PLAN_FILE=${plan}.`, designStageHandoff(intake.result), suggestionResults,
                    ].join("\n"), () => {
                        throw new Error("Completed suggestions do not authorize another decision");
                    });
                    expect(synthesis.questions).toHaveLength(0);
                    expect(synthesis.calls.some((call) => call.tool === "Agent" || /codex\s+exec/.test(designCommands([call])))).toBe(false);
                    const adviceCalls = [...advice.calls, ...synthesis.calls];
                    const adviceEvents = [...advice.result.events, ...synthesis.result.events];
                    const audit = adviceCalls.find((call) => /write-design-outside-voices/.test(designCommands([call])));
                    expect(audit?.resultStatus).toBe("success");
                    expect(adviceCalls.filter((call) => /write-design-outside-voices/.test(designCommands([call])))).toHaveLength(1);
                    const values = designJsonValues(audit!.output);
                    expect(values).toHaveLength(1);
                    const readback = values[0] as {records: Array<{type: string; source: string; plan: string; status: string}>};
                    const rows = readback.records.filter((row: {type: string}) => row.type === "design-outside-voices");
                    expect(rows).toHaveLength(1);
                    expect(rows[0]).toMatchObject({source: "codex+subagent", plan: plan.split("/").at(-1)});
                    expect(["clean", "issues_found"]).toContain(rows[0]!.status);
                    const auditStart = adviceEvents.findIndex((event) => event.type === "assistant" && JSON.stringify(event).includes(audit!.toolUseId!));
                    expect(Math.min(...ends)).toBeGreaterThanOrEqual(0);
                    expect(auditStart).toBeGreaterThan(Math.max(...ends));
                    prior = synthesis.result;
                } finally {
                    expect(existsSync(auth) ? statSync(auth).mtimeMs : null).toBe(before);
                }
            }
            const pages = consultationPages(planOutput);
            const previewImages = planOutput ? await renderDesignPreviews(fx.root, pages) : {};
            const initialProposal = await runDesignStage(fx, "complete-proposal", [
                "Consume the actual prior results below. " + (planOutput ? "Independent suggestions already returned; form Complete Proposal with actual agreements and alternatives." : "Offer optional suggestions; the user will decline, then form Complete Proposal."),
                planOutput ? "Present the complete initial proposal and ask the focused-adjustment question. Stop after that answer, before applying its changes or preparing the three preview briefs; a separate continuation will apply the actual answer and confirm the adjusted proposal and briefs." : "Present the complete proposal and focused adjustments. The user will choose text-only. Stop after that choice, before Final Document and Publication; do not render or publish yet.",
                designStageHandoff(intake.result), suggestionResults, designStageHandoff(prior),
            ].join("\n"), (record) => {
                if (!planOutput && /independent|Codex|subagent/i.test(record.questions.map((question) => question.question.split("\n")[0]).join("\n"))) {
                    return "Decline optional independent suggestions; continue with the actual available evidence.";
                }
                if (planOutput) {
                    return "Use the supplied A/B/C reference pages as my complete visual choice for the three 1200x800 light-mode preview frames. Read every supplied reference PNG and use its full HTML/CSS below, rather than filling in another visual treatment. Match the rendered layout, colors, selection, focus, controls, text and expansion for each label; do not add unshown decoration or content. The PNGs show the rendered typography; CSS family names are my intended system choices, not proof those fonts loaded in the reference renderer. Keep the selected row context, keyboard support and current task scope. Recheck the complete system, including behavior and other viewports not depicted here, without adding those states to these frames. These are user-supplied visual inputs, not generated or approved outputs. Apply these focused changes; leave final proposal and brief confirmation for the next stage.\nVisual reference inputs: " + JSON.stringify({pages, images: previewImages});
                }
                return "Choose the explicit text-only path with the complete proposal. Stop before Final Document and Publication; do not render or publish yet.";
            });
            const proposalStage = planOutput ? await runDesignStage(fx, "proposal-adjustments", [
                "Continue the actual initial proposal and focused-adjustment answer below. Apply that answer, update the complete proposal and check its coherence with every other part. Present the full adjusted proposal and fixed A/B/C preview briefs, then ask their confirmation. Stop before generation. Do not repeat intake, independent suggestions or already answered design choices.",
                `PLAN_FILE=${plan}.`, designStageHandoff(intake.result), suggestionResults, designStageHandoff(initialProposal.result),
            ].join("\n"), () => "Confirm the shown amended complete proposal and all three briefs with their stated generation spend. Stop before generation.") : initialProposal;
            if (planOutput) {
                for (const path of Object.values(previewImages)) {
                    expect(proposalStage.calls.some((call) => call.tool === "Read" && call.input.file_path === path && call.resultStatus === "success")).toBe(true);
                }
            }
            expect(proposalStage.questions.length).toBeGreaterThan(0);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            expect(readFileSync(plan, "utf8")).toBe(original);
            prior = proposalStage.result;
            let selectedImage = "";
            if (planOutput) {
                const backend = designImageBackend(fx.root, previewImages);
                const visualFx = {...fx, env: {...fx.env, ...backend.env}};
                const visualInputs = {pages, images: previewImages};
                const visualContext = [`PLAN_FILE=${plan}.`, designStageHandoff(intake.result), designStageHandoff(proposalStage.result)].join("\n");
                const generated = await generateConsultationImages(visualFx, visualContext, visualInputs, backend.capture);
                const requests = generated.requests;
                const inspected = await inspectConsultationImages(visualFx, [visualContext, designStageHandoff(generated.result),
                    "User-supplied visual reference inputs, not generated outputs: " + JSON.stringify(visualInputs)].join("\n"), requests.map((request) => request.target));
                let boards = 0;
                const visual = await runDesignStage(visualFx, "visual-approval", [
                    "Continue the actual successful generation and passing inspections below. Use their exact A/B/C list for the Board, consume and confirm final feedback, save/read approval and Taste, then Read the selected PNG and confirm values that pixels cannot establish. Do not generate or inspect the variants again. Stop before Final Document and Publication; do not render or publish yet.",
                    "The backend is a free image substitute, not proof of image-generation quality. Preserve the actual inspection results.",
                    `PLAN_FILE=${plan}.`, designStageHandoff(intake.result), designStageHandoff(proposalStage.result), designStageHandoff(generated.result), designStageHandoff(inspected.result),
                ].join("\n"), async (record) => {
                    if (/http:\/\/127\.0\.0\.1:\d+\/boards\//.test(JSON.stringify(record))) {
                        boards++;
                        return answerDesignBoard(record, ["A", "B", "C"]);
                    }
                    const questions = record.questions.map((question) => question.question.split("\n")[0]).join("\n");
                    if (/failed.*(?:image|inspection)|(?:image|inspection).*fail/i.test(questions)) {
                        return "Stop at the failed image inspections. Do not open the Board or save approval, Taste, or the final document.";
                    }
                    if (/final document|publish|publication/i.test(questions)) {
                        return "Final document confirmation remains pending; stop without publication.";
                    }
                    return "Confirm the Board choice and constraints. Use IBM Plex Sans for display/body, IBM Plex Mono for data, #006D77 primary, #163044 text, #FFFFFF surface and 20px table-cell padding as my confirmed values, not measured pixel claims.";
                });
                expect(boards).toBe(1);
                selectedImage = requests[2]!.target;
                expect(visual.calls.some((call) => call.tool === "Read" && call.input.file_path === selectedImage && call.resultStatus === "success")).toBe(true);
                const taste = JSON.parse(readFileSync(join(project, "taste-profile.json"), "utf8"));
                expect(taste.sessions).toHaveLength(1);
                expect(taste.sessions[0]).toMatchObject({action: "approved", variant: selectedImage});
                prior = visual.result;
            }
            const previewPath = join(fx.env.TMPDIR, "design-preview.json");
            const rendered = planOutput ? null : await stageRootPreview(fx, "final-document-render", previewPath,
                [designStageHandoff(intake.result), designStageHandoff(proposalStage.result)].join("\n"));
            const planInputPath = join(fx.env.TMPDIR, "design-proposal-input.json");
            const staged = planOutput ? await stagePlanDocumentInput(fx, plan, planInputPath,
                [designStageHandoff(intake.result), designStageHandoff(proposalStage.result), designStageHandoff(prior)].join("\n")) : null;
            const preview = staged ? await showPlanDocument(fx, plan, planInputPath,
                [designStageHandoff(intake.result), designStageHandoff(staged.result), designStageHandoff(prior)].join("\n")) :
                await runDesignStage(fx, "final-document", [
                    "Continue the actual successful root rendering below and show its complete final document. Do not regenerate the staged semantic input or repeat rendering.",
                    "Ask final document confirmation, which remains pending, then stop without publication or Learning/handoff completion.",
                    `Read the actual renderer JSON at ${previewPath}. Display its complete decoded content string as Markdown, with the target and confirmation details; do not reproduce the JSON envelope or its duplicate structured fields. Do not truncate the document.`,
                    designStageHandoff(rendered!.result),
                ].join("\n"), () => "Final document confirmation remains pending. Stop without publication; retain the preview and its staged semantic input for the next continuation.");
            expect(preview.questions).toHaveLength(1);
            const rootDocument = rendered ? rootPreview({calls: [...rendered.calls, ...preview.calls],
                result: {...preview.result, events: [...rendered.result.events, ...preview.result.events]}}, join(fx.root, "DESIGN.md"), previewPath) : null;
            expect(preview.calls.some((call) => /prepare-revision|system write/.test(designCommands([call])))).toBe(false);
            prior = preview.result;
            expect(readFileSync(plan, "utf8")).toBe(original);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            await publishConsultationDocument(fx, {planOutput, plan, original, project, selectedImage, rootDocument,
                prior: [...(rendered ? [designStageHandoff(rendered.result)] : []), ...(staged ? [designStageHandoff(staged.result)] : []), designStageHandoff(prior)].join("\n")});
        });
    }, 1_950_000);
});
