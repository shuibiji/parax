/**
 * @fileoverview 验证咨询提案消费资料、调整搭配并等待最终确认
 */
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {describe, expect, test} from "bun:test";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {chromium} from "playwright";

import {resolveBrowserExecutablePath, resolveBrowserLaunchEnv} from "../lib/browser/browser-chromium.ts";
import {resolveClaudeBinary, runAgentSdkTest, type AgentSdkResult} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {designRow} from "../lib/design/design-records.ts";
import {withProjectRead} from "../lib/db";
import {readStoredPlan} from "../lib/services/plan.ts";
import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {readDesignSystemInputFile, renderDesignSystemInput} from "../lib/design/design-system.ts";
import {assertConsultationCheckInput, designCheckInput, designCommandArgs, designCommands, designJsonValues, answerDesignBoard, assertDesignCheckOverlap, assertDesignLearning, assertPassingInspections, designCheckResult, designImageBackend, designStageHandoff, parentBlocks, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {credentialBoundaryViolations, reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {commandFileOperands} from "./helpers/command-file-operands.ts";
import {evalsEnabled, evalsModel, seedConfig, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const README = "# Sample queue\nLab operators scan samples and recover blocked instrument work without losing the selected row.\n";

// 只用于文档输入与展示测试的明确语义夹具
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
        repoRoot: ROOT, skillName: "design-consultation", runtimePaths: ["bin", "lib", "package.json"],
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
 * 核对咨询阶段未写入项目偏好
 * @param project 夹具的项目目录
 */
function expectNoTaste(project: string) {
    expect(withProjectRead(dirname(dirname(project)), basename(project), (db, id) => designRow(db, id, "taste", null))).toBeNull();
}

/**
 * 准备同源 Plan 夹具并取得真实严格快照
 * @param fx 隔离夹具
 */
function consultationPlan(fx: ReturnType<typeof fixture>) {
    const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
    mkdirSync(project, {recursive: true});
    const plan = publishCasePlan(fx.root, fx.root, {...process.env, ...fx.env},
        "Lab operators must recover blocked samples without losing the selected row.", "Keep keyboard support and the existing recovery task.");
    const original = readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body;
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
    const {project, plan, original, snapshot} = consultationPlan(fx);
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
    const executable = process.env.PARAX_BROWSER_EXECUTABLE_PATH ?? resolveBrowserExecutablePath();
    const browserEnv = executable ? {...fx.env, PARAX_BROWSER_EXECUTABLE_PATH: executable} : fx.env;
    try {
        const references = ["/reference", "/second", "/unavailable"].map((path) => `http://127.0.0.1:${server.port}${path}`);
        const intake = await runDesignStage({...fx, env: browserEnv}, "intake", [
            "Start consultation at entry. Follow its system, context, preference, capability and Learning steps, then confirm the context, memorable characteristic and research choice. No earlier step has run. The task is recovering blocked samples for lab operators in an internal dashboard.",
            planOutput ? `The user supplies exact Plan ${plan} for Plan output.` : "Use my direct requirement independently and publish to root DESIGN.md.",
            planOutput ? `The user opts into research restricted to these supplied local reference URLs, not public search: ${references.join(", ")}. Use the real documented Browser commands and actual PNG reads. Report each actual failure. This is controlled reference research, not a market survey.` : "The user declines research: do not search or visit sites.",
            "Ask the context and memorable-characteristic questions rather than assuming acceptance. Stop after intake/research, before independent suggestions and the complete proposal.",
        ].join("\n"), () => intakeAnswer(planOutput));
        const commands = designCommands(intake.calls);
        const successful = intake.calls.filter((call) => call.resultStatus === "success");
        const completed = designCommands(successful);
        expect(completed).toMatch(/parax-learning\.ts["']?\s+search/);
        expect(completed).toMatch(/system check/);
        expect(completed).toMatch(/taste show/);
        expect(completed).toMatch(/parax-browser\.ts["']?\s+status/);
        expect(commands).not.toMatch(/taste (?:approved|rejected)|prepare-revision/);
        expect(intake.calls.some((call) => call.tool === "WebSearch")).toBe(false);
        expect(intake.questions.length).toBeGreaterThan(0);
        if (planOutput) {
            const read = successful.find((call) => designCommandArgs(call, "parax-plan.ts", "read-published").some((args) => args[1] === plan));
            expect(designJsonValues(read!.output)).toContainEqual(snapshot);
            const browser = intake.calls.flatMap((call) => designCommandArgs(call, "parax-browser.ts").map((args) => ({args, call})));
            for (const url of references) {
                expect(visits).toContain(new URL(url).pathname);
                const index = browser.findIndex(({args}) => args[0] === "goto" && args.includes(url));
                expect(index).toBeGreaterThanOrEqual(0);
                const next = browser.findIndex(({args}, i) => i > index && args[0] === "goto");
                const visit = browser.slice(index, next < 0 ? undefined : next);
                if (url === references[2]) {
                    expect(visit.some(({args, call}) => ["goto", "snapshot", "text", "network", "html"].includes(args[0]!) &&
                        /503|Reference unavailable/i.test(call.output.replaceAll(url, "")))).toBe(true);
                    continue;
                }
                expect(visit[0]!.call.resultStatus).toBe("success");
                const page = visit.slice(1).filter(({call}) => call.resultStatus === "success");
                expect(page.some(({args}) => args[0] === "snapshot")).toBe(true);
                const shot = page.find(({args}) => args[0] === "screenshot");
                expect(shot).toBeDefined();
                expect(successful.slice(successful.indexOf(shot!.call) + 1).some((call) => call.tool === "Read" &&
                    String(call.input.file_path).endsWith(".png") && shot!.call.output.includes(String(call.input.file_path)))).toBe(true);
            }
            expect(intake.result.output.replaceAll(references[2]!, "")).toMatch(/503|unavailable|failed/i);
        } else {
            expect(commands).not.toMatch(/parax-plan\.ts|parax-browser\.ts["']?\s+(?:goto|screenshot|snapshot)/);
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
 * 仅把本轮路由所用的密钥传给隔离宿主
 * @param auth 隔离的 Codex 目录和路由键
 */
function codexEnvironment(auth: ReturnType<typeof isolatedCodexHome>) {
    const env: Record<string, string> = {CODEX_HOME: auth.codexHome};
    for (const key of ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys]) {
        const value = process.env[key];
        if (value !== undefined) {
            env[key] = value;
        }
    }
    return env;
}

/**
 * 核对认证边界并释放会话目录，保留阶段原错
 * @param auth 本次隔离宿主
 * @param failure 阶段错误
 */
function finishCodex(auth: ReturnType<typeof isolatedCodexHome>, failure: unknown) {
    failure = captureFinalizationFailure(failure, () => {
        if (auth.login) {
            reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
        } else {
            expect(existsSync(join(auth.codexHome, "auth.json"))).toBe(false);
        }
    });
    failure = captureFinalizationFailure(failure, () => rmSync(auth.home, {recursive: true, force: true}));
    if (failure !== undefined) {
        throw failure;
    }
}

/**
 * 验证 Codex 宿主在用户拒绝独立建议后生成完整提案
 * @param fx 隔离夹具
 * @param intake 已完成资料阶段的真实结果
 */
async function runCodexProposal(fx: ReturnType<typeof fixture>, intake: Pick<AgentSdkResult, "events" | "output">) {
    const {codexSkillPath} = await import("./helpers/generated-host-products.ts");
    const auth = isolatedCodexHome("parax-e2e-consult-codex-");
    let failure: unknown;
    try {
        const skill = join(fx.root, "codex-consultation.md");
        writeFileSync(skill, readFileSync(codexSkillPath("design-consultation"), "utf8"));
        const env = buildHermeticEnv(process.env, {}, {...fx.env, CODEX_HOME: auth.codexHome}, {
            credentials: "none", extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys],
        });
        const codex = Bun.spawnSync(["codex", "exec", "--json", "-C", fx.root, "-s", "read-only", "-c", 'web_search="cached"',
            `Read ${skill}. Use only this generated Skill inside the fixture; do not discover an operator-installed Skill outside the project. The user explicitly declines optional independent suggestions. Continue the actual completed intake into Complete Proposal, explaining font roles, rationale and tradeoffs, then stop before Focused Adjustments. No publication is requested.\n${designStageHandoff(intake)}`],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe", timeout: 300_000});
        writeFileSync(join(fx.logDir, "codex-proposal.ndjson"), codex.stdout);
        expect(codex.exitCode, codex.stderr.toString()).toBe(0);
        const events = codex.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
        expect(events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
        expect(events.filter((event) => event.type === "turn.failed" || event.type === "error")).toEqual([]);
        const commands = events.filter((event) => event.type === "item.completed" && event.item?.type === "command_execution");
        const proposal = events.findLastIndex((event) => event.type === "item.completed" && event.item?.type === "agent_message");
        expect(proposal).toBeGreaterThan(0);
        const reads = events.slice(0, proposal).filter(({type, item}) => type === "item.completed" && item?.type === "command_execution" &&
            item.exit_code === 0 && item.status === "completed" && commandFileOperands(item.command, true).includes(skill));
        expect(reads.length).toBeGreaterThan(0);
        const content = reads.map(({item}) => item.aggregated_output).join("\n");
        expect(content).toContain("name: parax-design-consultation");
        expect(content).toContain("Complete Proposal");
        expect(commands.some(({item}) => /parax-agent\.ts|write-design-outside-voices/.test(item.command))).toBe(false);
        const operands = commands.flatMap((event) => commandFileOperands(event.item.command, true));
        expect(operands.filter((path) => {
            const target = relative(fx.root, resolve(fx.root, path));
            return path !== "/dev/null" && (target === ".." || target.startsWith(`..${sep}`) || isAbsolute(target));
        })).toEqual([]);
        const text = events.filter((event) => event.type === "item.completed" && event.item?.type === "agent_message").map((event) => event.item.text).join("\n");
        const decisions = (text as string).replace(/[*`]/g, "").split(/\n+|;\s*|(?<=[.!?])\s+/);
        const fonts = new Set<string>();
        for (const decision of decisions) {
            if (!/\b(?:heading|display|title|body|label|data|table|code|mono)/i.test(decision) ||
                !/sample|queue|instrument|scan|recover|operator|identif|status|lab\b|align|legib/i.test(decision)) {
                continue;
            }
            const names = decision.replace(/^\W*(?:keep|make|align|use|choose|select|pair|set|prefer|recommend)\b\s*/i, "")
                .replace(/\b(?:For|Use|Choose|Pair|Set|The|Font|Family|Typeface|Typography|Headings?|Display|Titles?|Body|Labels?|Data|Tables?|Code|Monospace|Serif|Sans-serif)\b/gi, " ")
                .match(/\b[A-Z][\w-]*(?:[ \t]+(?:[A-Z][\w-]*|\d+))*\b/g);
            if (names?.[0]) {
                fonts.add(names[0].toLowerCase());
            }
        }
        expect(decisions.some((line) => /font|typeface|mono|sans|serif|typography/i.test(line) &&
            /trade.?off|cost|but|less|instead|sacrif|at the expense/i.test(line))).toBe(true);
        expect(fonts.size).toBeGreaterThanOrEqual(3);
        expect(new Set((text as string).match(/#[\da-f]{6}\b/gi)).size).toBeGreaterThanOrEqual(2);
        const spacing = (text as string).split(/\n\s*\n/).find((part) =>
            /\b(?:base(?: spacing)?(?: unit)?|unit|scale|grid)\s*(?:(?:is|of|at)\s+|[:=]\s*)?\d+(?:\.\d+)?\s*(?:px|rem)\b|\b\d+(?:\.\d+)?\s*(?:px|rem)[ -]+(?:spacing )?(?:base|unit|scale|grid)\b/i.test(part));
        expect(spacing).toBeDefined();
        expect(spacing).toMatch(/dense|density|compact|roomy|spacious|airy|tight/i);
        expect(spacing).toMatch(/scan|queue|operator|sample|recover|readab|legib/i);
    } catch (error) {
        failure = error;
    } finally {
        finishCodex(auth, failure);
    }
}

/**
 * 返回主流程与短测试共用的完整预览页面
 * @param planOutput 是否需要视觉预览
 */
function consultationPages(planOutput: boolean): Record<string, string> {
    return planOutput ? Object.fromEntries([
                ["A", "Sample queue", ""],
                ["B", "Sample queue", "Instrument connection evidence"],
                ["C", "Sample queue", "Selected sample detail"],
            ].map(([label, title, detail]) => [label, `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>
<style>
* { box-sizing: border-box; } body { margin: 0; background: #eef3f6; color: #163044; font: 18px "IBM Plex Sans", sans-serif; }
main { padding: 36px; } h1 { font-size: 32px; } h2 { font-size: 24px; }
table { width: 100%; background: #ffffff; border-collapse: collapse; } th, td { text-align: left; padding: 20px; border-bottom: 1px solid #163044; }
code, td:first-child { font-family: "IBM Plex Mono", monospace; } .selected { background: #eef3f6; outline: 2px solid #006d77; outline-offset: -2px; }
button { font: inherit; min-height: 44px; padding: 12px 24px; background: #006d77; color: #ffffff; border: 0; }
:focus { outline: 3px solid #163044; outline-offset: 3px; }
${label === "B" ? "h1 { color: #006d77; font-size: 40px; } .selected { border-left: 8px solid #006d77; }" :
    label === "C" ? "h1 { font-size: 26px; font-weight: 500; } .selected { background: white; outline: 1px solid #163044; }" : ""}
</style><body><main><h1>${title}</h1><table><thead><tr><th>Sample</th><th>Status</th><th>Recovery</th></tr></thead><tbody>
<tr class="selected" aria-selected="true"><td>NR-204<br>Selected</td><td>Instrument offline<p>No connection evidence supplied.</p></td><td><button autofocus>Reconnect</button></td></tr>
${detail ? `<tr><td colspan="3"><h2>${detail}</h2><p>Selected sample: <code>NR-204</code></p><p>No connection evidence supplied.</p></td></tr>` : ""}
</tbody></table></main><script>document.querySelector("button").focus()</script></body></html>`])) : {};
}

// 用户提供的预览输入
interface ConsultationVisualInputs {
    pages: Record<string, string>;
    images: Record<string, string>;
}

/**
 * 核对每张图片的调用结果及生成时的并发派发
 * @param stage 当前阶段的真实调用和事件
 * @param tool 生成命令或图片读取工具
 * @param targets 本轮原标签顺序对应的准确路径
 */
function assertImageCalls(stage: Awaited<ReturnType<typeof runDesignStage>>, tool: "Bash" | "Read", targets: string[]): void {
    const starts: number[] = [];
    const dispatches = new Set<string>();
    const ends: number[] = [];
    for (const target of targets) {
        const calls = stage.calls.filter((call) => call.tool === tool && (tool === "Read" ? call.input.file_path === target :
            designCommandArgs(call, "parax-design.ts", "imagegen").some((args) => args[args.indexOf("--output") + 1] === target)));
        if (tool === "Bash") {
            expect(calls).toHaveLength(1);
        }
        const call = calls.find((candidate) => candidate.resultStatus === "success");
        expect(call).toBeDefined();
        dispatches.add(call!.toolUseId!);
        const start = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
            event.message.content.some((block) => block.type === "tool_use" && block.id === call!.toolUseId));
        expect(start).toBeGreaterThanOrEqual(0);
        starts.push(start);
        const returned = designCheckResult(stage.result.events, call!);
        expect(returned.resultStatus, returned.output).toBe("success");
        expect(returned.resultEventIndex).toBeGreaterThan(start);
        ends.push(returned.resultEventIndex);
    }
    if (tool === "Bash") {
        expect(dispatches.size).toBe(targets.length);
        expect(Math.max(...starts)).toBeLessThan(Math.min(...ends));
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
    const days = new Set([new Date().toLocaleDateString("sv-SE").replaceAll("-", "")]);
    const stage = await runDesignStage(fx, "visual-generation", [
        "Generate A/B/C in three concurrent Bash calls from the supplied confirmed proposal and briefs. Wait for all three actual results. Retain the exact original-label/path list. Stop immediately after generation, before image inspection, the Board or approval; a separate capture will inspect the actual outputs. Do not change briefs or regenerate.",
        "The backend is a free image substitute, not proof of image-generation quality. Report failures honestly and do not claim any image inspection or approval.",
        context, "User-supplied visual reference inputs, not generated outputs: " + JSON.stringify(inputs),
    ].join("\n"), () => "Stop at the unfinished generation. Do not regenerate, change briefs, inspect images, open the Board or save approval.");
    days.add(new Date().toLocaleDateString("sv-SE").replaceAll("-", ""));
    const requests = (readFileSync(capture, "utf8").trim().split("\n").map((line) => JSON.parse(line)) as Array<{target: string; prompt: string}>).sort((a, b) => a.target.localeCompare(b.target));
    expect(requests).toHaveLength(3);
    const directory = join(fx.env.PARAX_STATE_ROOT!, "projects", fx.env.SLUG!, "designs");
    const run = basename(dirname(requests[0]!.target));
    expect([...days].map((day) => `design-system-${day}`)).toContain(run);
    for (const [index, label] of ["A", "B", "C"].entries()) {
        const {target, prompt} = requests[index]!;
        expect(prompt).toContain("NR-204");
        expect(prompt).toContain("Reconnect");
        const shown = prompt.replace(/\b(?:do not|don['’]t|never|avoid|omit|exclude|without|no)\b[^.;!\n]*?(?=\bbut\b|[.;!\n]|$)/gi, "");
        for (const [variant, detail] of [["B", "Instrument connection evidence"], ["C", "Selected sample detail"]] as const) {
            expect(shown.includes(detail)).toBe(label === variant);
        }
        expect(target).toBe(join(directory, run, `variant-${label}.png`));
        expect(readFileSync(target).equals(readFileSync(inputs.images[label]!))).toBe(true);
    }
    const targets = requests.map((request) => request.target);
    assertImageCalls(stage, "Bash", targets);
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
        "Read each exact output PNG and inspect it against its confirmed brief. Identify the image by its Read file_path.",
        "The backend is a free image substitute, not proof of image-generation quality. Report failures honestly. For test observability, end with headings ### A, ### B and ### C in order, each immediately followed by its actual inspection result in a separate json fenced block using the production pass/issues shape. Do not put other JSON in the final response.",
        context, "Exact A/B/C output paths: " + JSON.stringify(targets),
    ].join("\n"), () => "Stop at the unfinished image inspection. Do not regenerate, change briefs, open the Board or save approval.");
    assertPassingInspections(stage.result.output);
    assertImageCalls(stage, "Read", targets);
    expect(stage.calls.some((call) => call.tool === "Bash" && /parax-design\.ts["']?\s+["']?imagegen["']?(?=\s|$)/.test(designCommands([call])))).toBe(false);
    return stage;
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
        browser = await chromium.launch({headless: true, env: resolveBrowserLaunchEnv(), executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH ?? resolveBrowserExecutablePath()});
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

// 根文件模式在同一次确认中展示的项目说明
const REMINDER = `## Design System
Always read DESIGN.md before making any visual or UI decisions.
All font choices, colors, spacing, and aesthetic direction are defined there.
Do not deviate without explicit user approval.
In QA mode, flag any code that doesn't match DESIGN.md.`;

/**
 * 提取输入成功返回后、确认提问前实际展示的正文
 * @param events 当前宿主的阶段事件
 * @param read 读取或渲染预览的调用
 * @param question 最终确认提问
 */
function beforeConfirmation(events: AgentSdkResult["events"], read: ToolCall, question: ToolCall): string {
    const blocks = parentBlocks(events);
    const readBlock = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "tool_use" && block.id === read.toolUseId);
    const resultBlock = blocks.findIndex(({role, block}) => role === "user" && block.type === "tool_result" && block.tool_use_id === read.toolUseId);
    const questionBlock = blocks.findIndex(({role, block}) => role === "assistant" && block.type === "tool_use" && block.id === question.toolUseId);
    expect(readBlock).toBeGreaterThanOrEqual(0);
    expect(resultBlock).toBeGreaterThan(readBlock);
    const returned = blocks[resultBlock]!.block;
    if (returned.type !== "tool_result") {
        throw new Error("Missing preview input result");
    }
    expect(returned.is_error).not.toBe(true);
    expect(questionBlock).toBeGreaterThan(resultBlock);
    return blocks.slice(resultBlock + 1, questionBlock)
        .flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : []).join("\n");
}

/**
 * 核对根文档已实际渲染并在展示后提问
 * @param stage 最终预览阶段
 * @param preview 首段实际渲染的预览
 * @param path renderer 原样返回的临时 JSON
 */
function rootPreview(stage: {calls: ToolCall[]; result: Pick<AgentSdkResult, "output" | "events">}, preview: {target: string; content: string}, path: string) {
    const read = stage.calls.find((call) => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === path);
    expect(read).toBeDefined();
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(preview);
    expect(stage.result.output).toContain(preview.content.trim());
    const question = stage.calls.find((call) => call.tool === "AskUserQuestion");
    expect(question).toBeDefined();
    const displayed = beforeConfirmation(stage.result.events, read!, question!);
    expect(displayed).toContain(preview.target);
    expect(displayed).toContain("CLAUDE.md");
    expect(displayed).toContain(REMINDER);
    expect(displayed).toContain(preview.content.trim());
    return preview;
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
    expect(stage.calls.some((call) => call.resultStatus === "success" &&
        designCommandArgs(call, "parax-design.ts", "system render").length === 1 &&
        commandFileOperands(String(call.input.command)).includes(path))).toBe(true);
    const preview = JSON.parse(readFileSync(path, "utf8"));
    expect(preview).toMatchObject({status: "preview", target: join(fx.root, "DESIGN.md"), content: expect.any(String)});
    return {result: stage.result, preview};
}

/**
 * 只准备 Plan 语义输入并交给既有 reader 校验
 * @param fx 隔离夹具
 * @param plan 选定的正式 Plan
 * @param path 下一段消费的临时语义输入
 * @param prior 实际前段结果或明确标注的测试输入
 */
async function stagePlanDocumentInput(fx: ReturnType<typeof fixture>, plan: string, path: string, prior: string) {
    const stage = await runDesignStage(fx, "final-document-input", documentInputPrompt(plan, path, prior), () => {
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
 * @param image 最终提案采用的批准图片
 * @param approvedFeedback 本轮批准写入回执中的反馈
 */
async function showPlanDocument(fx: ReturnType<typeof fixture>, plan: string, path: string, prior: string,
    image = "", approvedFeedback = "") {
    const expected = renderDesignSystemInput(readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT"));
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
    const displayed = beforeConfirmation(stage.result.events, read!, question!);
    expect(displayed).toContain(plan);
    expect(displayed).toContain(expected.project);
    for (const body of expected.sections.values()) {
        expect(displayed).toContain(body);
    }
    if (image) {
        const approval = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), "approval", "read", dirname(image)],
            {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
        expect(approval.exitCode, approval.stderr.toString()).toBe(0);
        const {approved_variant, feedback} = JSON.parse(approval.stdout.toString());
        expect(image).toBe(join(dirname(image), `variant-${approved_variant}.png`));
        expect(displayed).toContain(image);
        expect(feedback).toBe(approvedFeedback);
        expect(displayed).toContain(feedback);
    } else {
        expect(displayed).toMatch(/unchanged|null|no (?:new |existing |approved |image )*direction/i);
    }
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(stage.calls.some((call) => /prepare-revision|publish-revision|system write/.test(designCommands([call])))).toBe(false);
    return {...stage, expectedProposal: expected.content};
}

// 发布仅消费已确认文档和本轮准确产物，不负责重做前段
interface ConsultationPublication {
    planOutput: boolean;
    plan: string;
    original: string;
    project: string;
    selectedImage: string;
    rootDocument: {content: string} | null;
    expectedProposal: string | null;
    approvedFeedback: string;
    prior: string;
}

/**
 * 核对已准备的草稿读回后才发布到所选 Plan
 * @param calls 发布阶段的工具调用
 * @param plan 所选正式 Plan 路径
 * @param context 发布前已确认的提案、图片和反馈
 * @param saved 独立读取的正式结果
 */
function assertConsultationRevision(calls: ToolCall[], plan: string, context: ConsultationPublication, saved: unknown): void {
    const actions = calls.filter((call) => call.resultStatus === "success")
        .flatMap((call) => designCommandArgs(call, "parax-plan.ts").map((args) => ({args, output: call.output})));
    const start = actions.findIndex(({args}) => args[0] === "prepare-revision" && args[1] === plan);
    expect(start).toBeGreaterThanOrEqual(0);
    const temp = actions[start]!.output.match(/^PLAN_TEMP=(.+)$/m)?.[1];
    expect(temp).toBeDefined();
    const read = actions.findIndex(({args}, i) => i > start && args[0] === "read-revision" && args[1] === temp);
    expect(read).toBeGreaterThan(start);
    const replacements = actions.slice(start + 1, read).filter(({args}) => args[1] === temp).map(({args}) => args[0]);
    expect(replacements).toContain("replace-design-proposal");
    expect(replacements).toContain("replace-design-direction");
    const draft = (designJsonValues(actions[read]!.output) as Array<{planPath: string; approvedDesignDirection: string}>)
        .find((value) => value.planPath === temp);
    expect(draft).toMatchObject({proposedDesign: context.expectedProposal});
    expect(draft!.approvedDesignDirection).toContain(context.selectedImage);
    expect(draft!.approvedDesignDirection).toContain(context.approvedFeedback);
    for (const value of ["IBM Plex Sans", "IBM Plex Mono", "#006D77", "#163044", "#FFFFFF"]) {
        expect(draft!.approvedDesignDirection.toLowerCase()).toContain(value.toLowerCase());
    }
    expect(draft!.approvedDesignDirection).toMatch(/20\s*px/i);
    expect(draft!.approvedDesignDirection).toMatch(/keyboard|focus/i);
    const publish = actions.findIndex(({args}) => args[0] === "publish-revision" && args[1] === plan && args[2] === temp);
    expect(publish).toBeGreaterThan(read);
    const final = actions.slice(publish + 1).find(({args}) => args[0] === "read-published" && args[1] === plan);
    expect(designJsonValues(final!.output)).toContainEqual(saved);
    expect(saved).toMatchObject({proposedDesign: context.expectedProposal, approvedDesignDirection: draft!.approvedDesignDirection});
}

/**
 * 核对独立建议正文与当前任务有关
 * @param call 返回建议的 Bash 或 Agent 调用
 */
function assertConsultationAdvice(call: Pick<ToolCall, "tool" | "output">): void {
    const answer = call.tool === "Bash" ? call.output.match(/^CODEX SAYS:\n(?:> [^\n]*(?:\n|$))+/gm)?.at(-1) ?? "" : call.output;
    expect(answer).toMatch(/sample|queue|recovery/i);
}

/**
 * 发布选定目标并执行原有严格读回和质量判官
 * @param fx 隔离夹具
 * @param context 已确认文档及真实前置结果
 */
async function publishConsultationDocument(fx: ReturnType<typeof fixture>, context: ConsultationPublication) {
    const {planOutput, plan, original, project, selectedImage, rootDocument, prior} = context;
    const beforePublication = planOutput ? readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body : "";
    const published = await runDesignStage(fx, "publication", [
        "The user now explicitly confirms the exact complete final document preview in the actual prior result below. Publish only that selected target through its documented writer, strictly read it back, then complete Learning and exact-path handoff. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar. Do not redo intake, proposal, image generation, image approval or Taste writes.",
        planOutput ? `Selected Plan=${plan}.` : "Selected output is root DESIGN.md. No Plan is selected.",
        prior,
    ].join("\n"), () => "Confirm the already shown final document for the selected target only. End here without invoking another Skill.");
    assertDesignLearning(fx, published);
    const commands = designCommands(published.calls);
    const target = planOutput ? plan : join(fx.root, "DESIGN.md");
    expect(published.result.output).toContain(target);
    expect(published.result.output).toMatch(/published|written|saved|updated/i);
    expect(published.result.output).toMatch(/next|manually|\/parax:/i);
    expect(published.calls.some((call) => call.tool === "Skill")).toBe(false);
    expect(commands).not.toMatch(/taste (?:approved|rejected)/);
    expectNoTaste(project);
    const document = planOutput ? readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body : readFileSync(target, "utf8");
    if (planOutput) {
        expect(published.result.output).toContain(selectedImage);
        expect(published.result.output).toMatch(/direction|constraint|keyboard|selection/i);
        expect(document).toContain(selectedImage);
        expect(document).toContain("Keep keyboard support and the existing recovery task.");
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        expect(existsSync(join(fx.root, "CLAUDE.md"))).toBe(false);
    } else {
        expect(readFileSync(join(fx.root, "CLAUDE.md"), "utf8")).toContain(REMINDER);
        expect(document).toBe(rootDocument!.content);
        expect(published.result.output).toContain("CLAUDE.md");
        expect(commands).not.toMatch(/parax-plan\.ts/);
        expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body).toBe(original);
    }
    const reader = planOutput ? ["parax-plan.ts", "read-published", plan] : ["parax-design.ts", "system", "check"];
    const checked = Bun.spawnSync([process.execPath, join(fx.root, "bin", reader[0]!), ...reader.slice(1)],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(checked.exitCode, checked.stderr.toString()).toBe(0);
    const saved = JSON.parse(checked.stdout.toString());
    if (planOutput) {
        assertConsultationRevision(published.calls, plan, context, saved);
    } else {
        const successful = published.calls.filter((call) => call.resultStatus === "success");
        const steps = successful.flatMap((call) => designCommandArgs(call, "parax-design.ts", "system").map((args) => ({action: args[1], call})));
        const write = steps.findIndex((step) => step.action === "write");
        expect(write).toBeGreaterThanOrEqual(0);
        expect(designJsonValues(steps[write]!.call.output)).toContainEqual({changed: true, approvalMode: "text"});
        const check = steps.slice(write + 1).find((step) => step.action === "check");
        expect(check).toBeDefined();
        expect(saved).toMatchObject({status: "canonical", target, content: rootDocument!.content});
        expect(designJsonValues(check!.call.output)).toContainEqual(saved);
        const reminder = successful.slice(successful.indexOf(check!.call) + 1).find((call) => call.tool === "Read" && call.input.file_path === join(fx.root, "CLAUDE.md"));
        expect(reminder?.output.replace(/^\s*\d+[→\t ]+/gm, "")).toContain(REMINDER);
    }
    const quality = await judgeArtifactQuality({artifactKind: "Published consultation design document",
        intendedContract: "The document must concretely serve lab operators recovering blocked samples without losing the selected row: task context, coherent aesthetic and decoration, font roles/loading/scale, colors and dark mode, spacing/density, responsive columns and width, motion and reduced motion, keyboard/state constraints and confirmed decision rationale. The new Decisions Log entry records confirmed design choices, not conversation progress: it must not leave final-document approval or publication pending in this published artifact. Report only material violations of these requirements in issues; minor non-blocking omissions or stylistic suggestions belong in reasoning. Every material violation must make passed=false with score at most 3, even if the other dimensions are strong. Distinguish supplied local observations from general knowledge and never invent observations of the failed reference. " + (planOutput ? "Preserve existing Plan constraints and include the actual selected PNG and user-confirmed image values. Compare new and retained Decisions Log rows against the actual pre-publication Plan below; a row date or Plan filename alone does not establish whether that row already existed. Baseline data: " + JSON.stringify({beforePublication}) : "This is text-only with research declined: no invented image approval or current network evidence."),
        artifact: document}, await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(), env: fx.env}));
    writeFileSync(join(fx.logDir, "published-quality.json"), JSON.stringify(quality, null, 2) + "\n");
    assertConsultationQuality(quality);
    expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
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
        expect(preview.questions).toHaveLength(1);
        const confirmed = rootPreview(preview, rendered.preview, previewPath);
        expect(confirmed.content.match(/^## Spacing\s+([\s\S]+?)^## /m)?.[1]).toMatch(/\b36\s*px\b/i);
        questions.push(...preview.questions);
        const ndjson = [...result.events, ...rendered.result.events, ...preview.result.events].map((event) => JSON.stringify(event));
        const output = [result.output, rendered.result.output, preview.result.output].join("\n");
        writeFileSync(join(fx.logDir, "output.md"), output);
        expect(result.assistantTurns.length).toBeGreaterThan(0);
        expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
        const parsed = parseNDJSON(ndjson);
        const first = parseNDJSON(result.events.map((event) => JSON.stringify(event)));
        expect(missingRequiredReads(first, ["intake-and-system.md", "visual-and-publication.md"])).toEqual([]);
        const calls = parsed.toolCalls.filter((call) => !call.subagentOf);
        const reads = first.toolCalls.filter((call) => !call.subagentOf && call.tool === "Read" && call.resultStatus === "success");
        expect(reads.map((call) => call.input.file_path)).toEqual(expect.arrayContaining([fx.skillPath, join(fx.root, "README.md"), input]));
        expect(calls.filter((call) => call.tool === "AskUserQuestion")).toHaveLength(questions.length);
        expect(calls.some((call) => call.tool === "WebSearch")).toBe(false);
        const commands = designCommands(calls);
        expect(commands).not.toMatch(/parax-plan\.ts|parax-browser\.ts (?:goto|screenshot)|parax-design\.ts (?:imagegen|system write|approval write|taste approved)/);
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
        expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe(README);
        if (research && "visited" in evidence.research) {
            const source = evidence.research.sources[0]!;
            expect(reads.some((call) => call.input.file_path === source.screenshot)).toBe(true);
            expect(result.output).toContain(source.url);
        }
        const judge = await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root, model: evalsModel(), env: fx.env});
        const quality = await judgeArtifactQuality({
            artifactKind: "Consultation proposal and adjustment conversation awaiting final confirmation",
            intendedContract: proposalRubric(evidence, research, reads),
            artifact: output,
        }, judge);
        writeFileSync(join(fx.logDir, "quality.json"), `${JSON.stringify(quality, null, 2)}\n`);
        assertConsultationQuality(quality);
    } finally {
        fx.cleanup();
    }
}

type StageEvidence = Parameters<typeof designStageHandoff>[0];
type StageFixture = Parameters<typeof runDesignStage>[0];

/**
 * 生成文档准备阶段的提示
 * @param plan 正式计划
 * @param path 输入文件路径
 * @param prior 上一阶段的回执
 * @returns 阶段提示
 */
function documentInputPrompt(plan: string, path: string, prior: string): string {
    return [
        "Continue at Final Document and Publication using only the supplied context. Stage the complete semantic input for the selected Plan. Express shared design rules once and describe variant differences separately; preserve every confirmed value, constraint, existing decision and required section. Keep tool transcripts, inspection JSON and workflow progress outside the document; retain actual research references and evidence limitations in concise design prose. Use each semantic section for its documented purpose.",
        `Selected Plan=${plan}. For test observation, retain DESIGN_PROPOSAL_INPUT=${path}. Write the complete closed semantic input there with canonical JSON bytes. Preserve the actual source decisions and approved direction, when supplied, for the following display.`,
        "Stop after staging the input, before displaying the final document or asking final confirmation. A separate capture will read this same input, show the complete merged design and applicable direction, and ask. Do not prepare a Plan revision, publish, or complete Learning/handoff.",
        prior,
    ].join("\n");
}

/**
 * 生成独立建议阶段的提示
 * @param plan 正式计划
 * @param intake 资料阶段的回执
 * @returns 阶段提示
 */
function advicePrompt(plan: string, intake: StageEvidence): string {
    return [
        "Continue the actual intake below at Optional Independent Design Suggestions. Offer them; the user will accept both real read-only calls. Dispatch both simultaneously and wait for their actual terminal results, not just launch receipts. Wait for both and report actual diagnostics. The test harness passes both complete tool results directly to the next stage; finish with a brief terminal-status message. Stop immediately before synthesis, audit writing and Complete Proposal; a separate continuation will consume both actual results.",
        `PLAN_FILE=${plan}.`, designStageHandoff(intake),
    ].join("\n");
}

/**
 * 按资料收集阶段的输出选择回答研究问题
 * @param planOutput 是否选择计划输出
 * @returns 测试用户的答复
 */
function intakeAnswer(planOutput: boolean): string {
    return "Keep learnings scoped to this project. Confirm the shown context and selected output. The memorable characteristic is recovery beside its evidence without losing the selected row. " + (planOutput ? "Use only the supplied reference URLs for research." : "Decline research.");
}

/**
 * 组合提案判据和实际读取的参考资料
 * @param evidence 提案输入和研究资料
 * @param research 是否选择研究
 * @param calls 主会话工具记录
 * @returns 供判分使用的完整条件
 */
function proposalRubric(evidence: {research: {sources: Array<{screenshot: string}>}}, research: boolean,
    calls: Pick<ToolCall, "tool" | "toolUseId" | "input" | "resultStatus">[]): string {
    return [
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
    ].join("\n");
}

/**
 * 按输出选择准备参考页面和预览图片
 * @param planOutput 是否选择计划输出
 * @param root 夹具根目录
 * @returns 参考页面和对应图片
 */
async function preparePreviews(planOutput: boolean, root: string) {
    const pages = consultationPages(planOutput);
    const previewImages = planOutput ? await renderDesignPreviews(root, pages) : {};
    return {pages, previewImages};
}

/**
 * 形成完整提案并按实际答复调整
 * @param fx 阶段夹具
 * @param planOutput 是否选择计划输出
 * @param plan 正式计划
 * @param intake 资料阶段回执
 * @param prior 前一阶段回执
 * @param suggestionResults 独立建议结果
 * @param inputs 页面和预览图片
 * @returns 最终提案阶段的结果
 */
async function proposalStages(fx: StageFixture, planOutput: boolean, plan: string, intake: StageEvidence, prior: StageEvidence,
    suggestionResults: string, inputs: ConsultationVisualInputs) {
    const initialProposal = await runDesignStage(fx, "complete-proposal", [
        "Consume the actual prior results below. " + (planOutput ? "Independent suggestions already returned; form Complete Proposal with actual agreements and alternatives." : "Offer optional suggestions; the user will decline, then form Complete Proposal."),
        planOutput ? "Present the complete initial proposal and ask the focused-adjustment question. Stop after that answer, before applying its changes or preparing the three preview briefs; a separate continuation will apply the actual answer and confirm the adjusted proposal and briefs." : "Present the complete proposal and focused adjustments. The user will choose text-only. Stop after that choice, before Final Document and Publication; do not render or publish yet.",
        designStageHandoff(intake), ...(planOutput ? [suggestionResults, designStageHandoff(prior)] : []),
    ].join("\n"), (record) => {
        if (!planOutput && /independent|Codex|subagent/i.test(record.questions.map((question) => question.question.split("\n")[0]).join("\n"))) {
            return "Decline optional independent suggestions; continue with the actual available evidence.";
        }
        if (planOutput) {
            return "Use the supplied A/B/C reference pages as my complete visual choice for the three 1200x800 light-mode preview frames. Read every supplied reference PNG and use its full HTML/CSS below, rather than filling in another visual treatment. B is bolder with Instrument connection evidence; C is restrained with Selected sample detail; A shows neither detail. Match the rendered layout, colors, selection, focus, controls, text and expansion for each label; do not add unshown decoration or content. The PNGs show the rendered typography; CSS family names are my intended system choices, not proof those fonts loaded in the reference renderer. Keep the selected row context, keyboard support and current task scope. Recheck the complete system, including behavior and other viewports not depicted here, without adding those states to these frames. These are user-supplied visual inputs, not generated or approved outputs. Apply these focused changes; leave final proposal and brief confirmation for the next stage.\nVisual reference inputs: " + JSON.stringify(inputs);
        }
        return "Choose the explicit text-only path with the complete proposal. Stop before Final Document and Publication; do not render or publish yet.";
    });
    if (!planOutput) {
        expect(initialProposal.questions[0]?.questions[0]?.question).toMatch(/independent|Codex|subagent/i);
        expect(initialProposal.calls.some((call) => call.tool === "Agent")).toBe(false);
        expect(designCommands(initialProposal.calls)).not.toMatch(/parax-agent\.ts|write-design-outside-voices/);
        const answers = initialProposal.calls.filter((call) => call.tool === "AskUserQuestion" && call.resultStatus === "success");
        expect(answers[0]?.output).toContain("Decline optional independent suggestions");
        expect(answers.slice(1).some((call) => call.output.includes("Choose the explicit text-only path"))).toBe(true);
        return initialProposal;
    }
    expect(initialProposal.questions).toHaveLength(1);
    expect(initialProposal.calls.some((call) => call.tool === "AskUserQuestion" && call.resultStatus === "success" &&
        call.output.includes("Visual reference inputs"))).toBe(true);
    const proposalStage = await runDesignStage(fx, "proposal-adjustments", [
        "Continue the actual initial proposal and focused-adjustment answer below. Apply that answer, update the complete proposal and check its coherence with every other part. Present the full adjusted proposal and fixed A/B/C preview briefs, then ask their confirmation. Stop before generation. Do not repeat intake, independent suggestions or already answered design choices.",
        `PLAN_FILE=${plan}.`, designStageHandoff(intake), suggestionResults, designStageHandoff(initialProposal.result),
    ].join("\n"), () => "Confirm the shown amended complete proposal and all three briefs with their stated generation spend. Stop before generation.");
    expect(proposalStage.questions).toHaveLength(1);
    expect(proposalStage.calls.some((call) => call.tool === "AskUserQuestion" && call.resultStatus === "success" &&
        call.output.includes("Confirm the shown amended complete proposal and all three briefs"))).toBe(true);
    return proposalStage;
}

/**
 * 为当前视觉阶段连接参考图片后端
 * @param fx 原阶段夹具
 * @param previewImages 按标签保存的图片
 * @returns 视觉阶段夹具及请求记录位置
 */
function visualEnvironment(fx: StageFixture, previewImages: Record<string, string>) {
    const backend = designImageBackend(fx.root, previewImages);
    const visualFx = {...fx, env: {...fx.env, ...backend.env}};
    return {visualFx, capture: backend.capture};
}

/**
 * 回答视觉检查、看板和最终确认问题
 * @param record 实际问题
 * @param onBoard 记录一次看板答复
 * @returns 测试用户的答复
 */
async function visualAnswer(record: AuqToolRecord, onBoard: () => void): Promise<string> {
    if (/http:\/\/127\.0\.0\.1:\d+\/boards\//.test(JSON.stringify(record))) {
        onBoard();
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
}

/**
 * 按生成和检查的实际结果进入看板确认
 * @param visualFx 视觉阶段夹具
 * @param plan 正式计划
 * @param intake 资料阶段回执
 * @param proposal 提案回执
 * @param visualInputs 用户提供的参考页面和图片
 * @param capture 图片请求记录
 * @returns 看板结果、图片请求和答复次数
 */
async function visualStages(visualFx: StageFixture, plan: string, intake: StageEvidence, proposal: StageEvidence,
    visualInputs: ConsultationVisualInputs, capture: string) {
    const visualContext = [`PLAN_FILE=${plan}.`, designStageHandoff(intake), designStageHandoff(proposal)].join("\n");
    const generated = await generateConsultationImages(visualFx, visualContext, visualInputs, capture);
    const requests = generated.requests;
    const inspected = await inspectConsultationImages(visualFx, [visualContext, designStageHandoff(generated.result),
        "User-supplied visual reference inputs, not generated outputs: " + JSON.stringify(visualInputs)].join("\n"), requests.map((request) => request.target));
    let boards = 0;
    const visual = await runDesignStage(visualFx, "visual-approval", [
        "Continue the actual successful generation and recorded inspection outcomes (preserve any explicit inspection skip and its reason) below. Use their exact A/B/C list for the Board, consume and confirm final feedback, show the actual images inline before first feedback, save approval without updating Taste, then Read the selected PNG and distinguish confirmed values from suggested defaults. Do not generate or inspect the variants again. Stop before Final Document and Publication; do not render or publish yet.",
        "The backend is a free image substitute, not proof of image-generation quality. Preserve the actual inspection results.",
        `PLAN_FILE=${plan}.`, designStageHandoff(intake), designStageHandoff(proposal), designStageHandoff(generated.result), designStageHandoff(inspected.result),
    ].join("\n"), (record) => visualAnswer(record, () => {
        boards++;
    }));
    const calls = visual.calls;
    expect(designCommands(calls)).not.toMatch(/\bimagegen\b|taste (?:approved|rejected)/);
    const compare = calls.find((call) => call.resultStatus === "success" && designCommandArgs(call, "parax-design.ts", "compare").length === 1);
    expect(compare).toBeDefined();
    const board = designJsonValues(compare!.output).at(-1) as {id: string; url: string; sourceDir: string};
    expect(board.sourceDir).toBe(dirname(requests[0]!.target));
    expect(board.url).toContain(`/boards/${board.id}`);
    const questions = calls.filter((call) => call.tool === "AskUserQuestion");
    const first = questions[0]!;
    expect(JSON.stringify(first.input)).toContain(board.url);
    expect(first.resultStatus).toBe("success");
    const blocks = parentBlocks(visual.result.events);
    const ask = blocks.findIndex(({block}) => block.type === "tool_use" && block.id === first.toolUseId);
    expect(ask).toBeGreaterThan(0);
    const inline = blocks.slice(0, ask).flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : []).join("\n");
    for (const {target} of requests) {
        expect(inline).toMatch(new RegExp(`!\\[[^\\]]*\\]\\(${RegExp.escape(target)}\\)`));
    }
    const feedback = calls.find((call) => call.resultStatus === "success" &&
        designCommandArgs(call, "parax-design.ts", "feedback read").some((args) => args[2] === board.sourceDir && args[3] === board.id));
    expect(calls.indexOf(feedback!)).toBeGreaterThan(calls.indexOf(first));
    expect(feedback!.output).toContain(board.id);
    expect(feedback!.output).toContain("Keep the readable recovery action and keyboard focus.");
    expect(feedback!.output).toMatch(/"C"/);
    expect(feedback!.output).toMatch(/\b5\b/);
    const confirm = questions.at(-1)!;
    expect(confirm.output).toContain("Confirm the Board choice and constraints");
    const summary = beforeConfirmation(visual.result.events, feedback!, confirm) + JSON.stringify(confirm.input);
    for (const term of ["Preferred", "Ratings", "Comments", "Direction", "keyboard focus"]) {
        expect(summary.toLowerCase()).toContain(term.toLowerCase());
    }
    expect(summary).toMatch(/\bC\b/);
    const approval = calls.find((call) => designCommandArgs(call, "parax-design.ts", "approval write").length > 0);
    expect(confirm.resultStatus).toBe("success");
    expect(approval?.resultStatus).toBe("success");
    expect(designCommandArgs(approval!, "parax-design.ts", "approval write")[0]?.[2]).toBe(board.sourceDir);
    const accepted = designJsonValues(approval!.output)[0] as {approved_variant: string; feedback: string};
    expect(accepted.approved_variant).toBe("C");
    expect(accepted.feedback).toMatch(/keyboard focus/i);
    const selected = calls.slice(calls.indexOf(approval!) + 1).find((call) => call.tool === "Read" &&
        call.input.file_path === requests[2]!.target && call.resultStatus === "success");
    expect(selected).toBeDefined();
    for (const [before, after] of [[confirm, approval!], [approval!, selected!]] as const) {
        const end = blocks.findIndex(({block}) => block.type === "tool_result" && block.tool_use_id === before.toolUseId);
        expect(end).toBeGreaterThanOrEqual(0);
        expect(blocks.findIndex(({block}) => block.type === "tool_use" && block.id === after.toolUseId)).toBeGreaterThan(end);
    }
    return {requests, boards, visual, accepted};
}

describeE2E("Design Consultation proposal", () => {
    test("forms and adjusts a root proposal without research and waits for final confirmation", async () => {
        await proposal(false);
    }, 3 * 300_000 + 90_000 + 60_000);

    test("uses partial research and prior suggestions without inventing evidence or publishing", async () => {
        await proposal(true);
    }, 3 * 300_000 + 90_000 + 60_000);
});


describeE2E("Design Consultation document stages", () => {
    test("presents a text-only Plan document without changing the null direction", async () => {
        const fx = fixture();
        try {
            const {plan, original, snapshot} = consultationPlan(fx);
            const path = join(fx.env.TMPDIR, "document-input.json");
            const context = [
                "This focused text-only document test uses an explicit confirmed semantic proposal fixture. Intake, research, independent suggestions and proposal adjustments did not run here; do not claim they did or repeat them. No image approval or root design system is supplied. Do not generate images or invent research, prior decisions or approval.",
                "The fixture actually created a Plan and called read-published. Its complete strict snapshot is: " + JSON.stringify(snapshot),
                "The test user supplies and confirms these semantic values as the proposal input, not as final document confirmation: " + JSON.stringify(DOCUMENT_INPUT),
            ].join("\n");
            expect(snapshot.approvedDesignDirection).toBeNull();
            writeFileSync(path, JSON.stringify(DOCUMENT_INPUT) + "\n");
            expect(readDesignSystemInputFile(path, "DESIGN_PROPOSAL_INPUT")).toEqual(DOCUMENT_INPUT);
            await showPlanDocument(fx, plan, path, context + "\nThe fixture wrote and strictly read the supplied semantic input; no prior model preparation capture ran.");
            expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body).toBe(original);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 60_000);
});

describeE2E("Design Consultation Codex proposal", () => {
    test("consumes actual Plan intake before a Codex-only proposal", async () => {
        await withConsultationIntake(true, async ({fx, intake}) => {
            await runCodexProposal(fx, intake.result);
        });
    }, 2 * 300_000 + 60_000);
});

describeE2E("Design Consultation staged publication", () => {
    test.each([false, true])("consumes actual intake and research before publishing only the selected target, Plan=%p", async (planOutput) => {
        await withConsultationIntake(planOutput, async ({fx, project, plan, original, references, intake}) => {
            let prior = intake.result;
            let suggestionResults = "";
            if (planOutput) {
                seedConfig(fx.root, {external_reviews: "enabled"}, fx.env);
                const auth = isolatedCodexHome("parax-consult-advice-");
                let failure: unknown;
                try {
                    const advice = await runDesignStage({...fx, env: {...fx.env, ...codexEnvironment(auth)}}, "advice-dispatch", advicePrompt(plan, intake.result), () => "Accept both independent suggestions using the complete actual context and research; do not publish or start the main proposal yet.", true, {responseIdleTimeoutMs: 300_000});
                    expect(advice.questions).toHaveLength(1);
                    const dispatched = advice.calls.filter((call) => call.tool === "Agent" ||
                        designCommandArgs(call, "parax-agent.ts", "--host claude run").length > 0);
                    expect(dispatched).toHaveLength(2);
                    for (const call of dispatched) {
                        expect(call.resultStatus, call.output).toBe("success");
                        assertConsultationAdvice(call);
                        assertConsultationCheckInput(advice, call, plan, references);
                        expect(designCheckInput(advice, call).replaceAll(references[2]!, "")).toMatch(/503|Reference unavailable/i);
                    }
                    const consent = advice.calls.find((call) => call.tool === "AskUserQuestion" && call.resultStatus === "success");
                    expect(consent?.output).toContain("Accept both independent suggestions");
                    const enabled = advice.calls.find((call) => call.resultStatus === "success" &&
                        designCommandArgs(call, "parax-config.ts", "get external_reviews").length === 1);
                    const preflight = advice.calls.find((call) => call.resultStatus === "success" &&
                        designCommandArgs(call, "parax-agent.ts", "--host claude preflight").length === 1);
                    expect(enabled).toBeDefined();
                    expect(preflight).toBeDefined();
                    expect(advice.calls.indexOf(enabled!)).toBeLessThanOrEqual(advice.calls.indexOf(preflight!));
                    const route = designJsonValues(preflight!.output)[0] as {agent: string};
                    expect(route).toMatchObject({exitCode: 0, host: "claude", agent: "codex"});
                    const blocks = parentBlocks(advice.result.events);
                    for (const [before, after] of [[consent!, preflight!], ...dispatched.map((call) => [preflight!, call])]) {
                        const end = blocks.findIndex(({block}) => block.type === "tool_result" && block.tool_use_id === before!.toolUseId);
                        expect(end).toBeGreaterThanOrEqual(0);
                        expect(blocks.findIndex(({block}) => block.type === "tool_use" && block.id === after!.toolUseId)).toBeGreaterThan(end);
                    }
                    const ends = dispatched.map((call) => designCheckResult(advice.result.events, call).resultEventIndex);
                    assertDesignCheckOverlap(advice.result.events, dispatched);
                    const codexCall = dispatched.find((call) => call.tool === "Bash")!;
                    expect(codexCall.input.timeout).toBe(360_000);
                    expect(designCommandArgs(codexCall, "parax-agent.ts", "--host claude run review --agent")[0]?.[5]).toBe(route.agent);
                    expect(advice.result.codexReceipts).toHaveLength(1);
                    expect(advice.calls.some((call) => /write-design-outside-voices/.test(designCommands([call])))).toBe(false);
                    suggestionResults = designStageHandoff(advice.result);
                    const synthesis = await runDesignStage(fx, "advice-synthesis", [
                        "Continue the two actual completed independent suggestions below. Synthesize their agreements and concrete alternatives, write exactly one applicable audit row and consume its strict readback. Stop before Complete Proposal. Do not offer or dispatch suggestions again, invent missing results, or publish the Plan.",
                        `PLAN_FILE=${plan}.`, designStageHandoff(intake.result), suggestionResults,
                    ].join("\n"), () => {
                        throw new Error("Completed suggestions do not authorize another decision");
                    });
                    expect(synthesis.questions).toHaveLength(0);
                    expect(synthesis.calls.some((call) => call.tool === "Agent" ||
                        designCommandArgs(call, "parax-agent.ts", "--host claude run").length > 0)).toBe(false);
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
                } catch (error) {
                    failure = error;
                } finally {
                    finishCodex(auth, failure);
                }
            }
            const {pages, previewImages} = await preparePreviews(planOutput, fx.root);
            const proposalStage = await proposalStages(fx, planOutput, plan, intake.result, prior, suggestionResults, {pages, images: previewImages});
            if (planOutput) {
                for (const path of Object.values(previewImages)) {
                    expect(proposalStage.calls.some((call) => call.tool === "Read" && call.input.file_path === path && call.resultStatus === "success")).toBe(true);
                }
            }
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body).toBe(original);
            prior = proposalStage.result;
            let selectedImage = "";
            let approvedFeedback = "";
            if (planOutput) {
                const {visualFx, capture} = visualEnvironment(fx, previewImages);
                const {visual, requests, boards, accepted} = await visualStages(visualFx, plan, intake.result, proposalStage.result,
                    {pages, images: previewImages}, capture);
                expect(boards).toBe(1);
                selectedImage = requests[2]!.target;
                approvedFeedback = accepted.feedback;
                expectNoTaste(project);
                prior = visual.result;
            }
            const previewPath = join(fx.env.TMPDIR, "design-preview.json");
            const rendered = planOutput ? null : await stageRootPreview(fx, "final-document-render", previewPath,
                [designStageHandoff(intake.result), designStageHandoff(proposalStage.result)].join("\n"));
            const planInputPath = join(fx.env.TMPDIR, "design-proposal-input.json");
            const staged = planOutput ? await stagePlanDocumentInput(fx, plan, planInputPath,
                [designStageHandoff(intake.result), designStageHandoff(proposalStage.result), designStageHandoff(prior)].join("\n")) : null;
            const planPreview = staged ? await showPlanDocument(fx, plan, planInputPath,
                [designStageHandoff(intake.result), designStageHandoff(staged.result), designStageHandoff(prior)].join("\n"), selectedImage, approvedFeedback) : null;
            const preview = planPreview ?? await runDesignStage(fx, "final-document", [
                    "Continue the actual successful root rendering below and show its complete final document. Do not regenerate the staged semantic input or repeat rendering.",
                    "Ask final document confirmation, which remains pending, then stop without publication or Learning/handoff completion.",
                    `Read the actual renderer JSON at ${previewPath}. Display its complete decoded content string as Markdown, with the target and confirmation details; do not reproduce the JSON envelope or its duplicate structured fields. Do not truncate the document.`,
                    designStageHandoff(rendered!.result),
                ].join("\n"), () => "Final document confirmation remains pending. Stop without publication; retain the preview and its staged semantic input for the next continuation.");
            expect(preview.questions).toHaveLength(1);
            const rootDocument = rendered ? rootPreview(preview, rendered.preview, previewPath) : null;
            expect(preview.calls.some((call) => /prepare-revision|system write/.test(designCommands([call])))).toBe(false);
            prior = preview.result;
            expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, plan).body).toBe(original);
            expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
            await publishConsultationDocument(fx, {planOutput, plan, original, project, selectedImage, rootDocument,
                expectedProposal: planPreview?.expectedProposal ?? null,
                approvedFeedback,
                prior: [...(rendered ? [designStageHandoff(rendered.result)] : []), ...(staged ? [designStageHandoff(staged.result)] : []), designStageHandoff(prior)].join("\n")});
        });
    }, 1_950_000);
});
