/// <reference lib="dom" />
/**
 * @fileoverview 验证 Shotgun 的原图分析、生成、看板反馈、批准与计划写回
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join, normalize, sep} from "node:path";
import {chromium} from "playwright";

import {resolveBrowserLaunchEnv} from "../lib/browser/browser-chromium.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {fixtureDesignRow, reviseDesignMockups} from "./helpers/design-plan-e2e-fixture.ts";
import {PNG_1X1_GRAY_ALPHA_BASE64} from "./helpers/test-png-samples.ts";
import {readStoredPlan} from "../lib/services/plan.ts";
import {readDesignApproval, readDesignFeedback} from "../lib/design/design-records.ts";
import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design/design-daemon-state.ts";
import {artifactObservability, imageGenerationIndex, designCommandArgs, designJsonValues, answerDesignBoard, assertDesignLearning, designCheckResult, designImageBackend, designStageHandoff, parentBlocks, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {runAgentSdkTest, resolveClaudeBinary} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {codexCredentialHome, credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const describeImagegen = evalsEnabled("periodic") && process.env.PARAX_EVALS_CODEX === "1"
    ? describe : describe.skip;

/**
 * 准备生成版入口和四个隔离目录
 * @param focused 是否仅加载当前业务正文
 */
function fixture(focused = false) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "design-shotgun", runtimePaths: ["bin", "lib", "package.json"],
        ...(focused ? {skillStartHeading: "## Section index \u2014 Read each section when its situation applies"} : {}),
        fixtures: {"README.md": "# Sample queue\nA desktop work queue for lab operators.\n"},
        tmpPrefix: "pdr-shotgun-",
    });
    const env = {
        HOME: join(fx.root, "home"), PARAX_STATE_ROOT: join(fx.root, "state"),
        TMPDIR: join(fx.root, "tmp"), CLAUDE_CONFIG_DIR: join(fx.root, ".claude"), PARAX_ROOT: fx.root, SLUG: "",
    };
    for (const directory of [env.HOME, env.PARAX_STATE_ROOT, env.TMPDIR, env.CLAUDE_CONFIG_DIR]) {
        mkdirSync(directory, {recursive: true});
    }
    const slug = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-slug.ts")],
        {cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe"});
    expect(slug.exitCode, slug.stderr.toString()).toBe(0);
    env.SLUG = slug.stdout.toString().trim();
    const designDir = join(env.PARAX_STATE_ROOT, "projects", env.SLUG, "designs/sample-queue-20260910");
    mkdirSync(designDir, {recursive: true});
    return {...fx, env, designDir, image: join(designDir, "variant-A.png")};
}

/**
 * 通过正式入口发布用于背景或写回的计划
 * @param fx 隔离测试仓库
 * @param problem 本次计划的问题描述
 */
function publishQueuePlan(fx: ReturnType<typeof fixture>, problem = "Recover blocked samples without losing the selected row."): string {
    return publishCasePlan(fx.root, fx.root, {...process.env, ...fx.env}, problem, "The queue supports keyboard recovery.");
}

/**
 * 生成仅能通过读图获得布局和文字的输入截图
 * @param path 输入图片路径
 * @param direction 原标签对应的恢复布局，空值保留未经改进的原图
 * @param regenerated 是否呈现已确认的行间距和行内离线提示
 */
async function sourceScreenshot(path: string, direction = "", regenerated = false): Promise<void> {
    const browser = await chromium.launch({
        env: resolveBrowserLaunchEnv(),
        headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH,
    });
    try {
        const page = await browser.newPage({viewport: {width: 1200, height: 800}});
        const notice = "<aside><strong>Instrument offline</strong><p>Waiting for the centrifuge connection.</p></aside>";
        await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Sample queue</title>
<style>
* { box-sizing: border-box; } body { margin: 0; font: 18px sans-serif; color: #163044; background: #eef3f6; display: flex; }
nav { width: 220px; height: 800px; padding: 28px; background: #18364c; color: white; }
nav p { padding: 14px 0; } main { padding: 36px; flex: 1; } header { display: flex; justify-content: space-between; align-items: center; }
h1 { font-size: 32px; } button { padding: 12px 24px; background: #006d77; color: white; border: 0; font: inherit; }
table { width: 100%; table-layout: fixed; background: white; border-collapse: collapse; margin-top: 30px; }
th:nth-child(1) { width: 25%; } th:nth-child(2) { width: 30%; } th:nth-child(3) { width: 45%; }
th, td { text-align: left; padding: 20px; border-bottom: 1px solid #ccd9e0; } td { height: 86px; }
.recovery { display: flex; align-items: center; gap: 16px; } .blocked { background: #fff0bf; color: #163044; }
aside { background: white; padding: 24px; margin-top: 28px; border-left: 5px solid #bd5900; }
button:focus-visible { outline: 3px solid #163044; outline-offset: 3px; }
${regenerated ? "table { border-collapse: separate; border-spacing: 0 20px; background: transparent; } th, td { background: white; }" : ""}
${direction === "B" ? ".blocked { box-shadow: inset 8px 0 #bd5900; }" : ""}
${direction === "C" ? ".blocked { background: white; box-shadow: inset 0 -3px #bd5900; }" : ""}
${direction === "D" ? "aside { background: #fff0bf; }" : ""}
</style><body><nav><h2>Nacre Lab</h2><p>Samples</p><p>Instruments</p><p>Reports</p></nav><main>
<header><h1>Sample queue</h1><button>Register sample</button></header><p>Today's work · 3 samples</p>
<table><thead><tr><th>Sample</th><th>Owner</th><th>Status</th></tr></thead><tbody>
<tr><td>NR-204</td><td>Aster team</td><td class="blocked"><div class="recovery"><span>Blocked</span>${direction ? '<button>Reconnect</button>' : ""}</div>${regenerated ? notice : ""}</td></tr>
<tr><td>NR-205</td><td>River team</td><td>Processing</td></tr>
<tr><td>NR-206</td><td>Delta team</td><td>Ready</td></tr></tbody></table>
${regenerated ? "" : notice}
</main></body></html>`);
        if (direction) {
            const status = await page.locator(".recovery span").boundingBox();
            const action = await page.locator(".recovery button").boundingBox();
            expect(action!.x).toBeGreaterThan(status!.x + status!.width);
            expect(action!.y).toBeLessThan(status!.y + status!.height);
            expect(action!.y + action!.height).toBeGreaterThan(status!.y);
        }
        if (regenerated) {
            const rows = await page.locator("tbody tr").evaluateAll((nodes) => nodes.map((node) => {
                const {y, bottom} = node.getBoundingClientRect();
                return {y, bottom};
            }));
            expect(rows).toHaveLength(3);
            expect(rows[1]!.y - rows[0]!.bottom).toBe(20);
            expect(rows[2]!.y - rows[1]!.bottom).toBe(20);
            const offline = await page.locator(".blocked aside").boundingBox();
            const controls = await page.locator(".recovery").boundingBox();
            expect(offline!.y).toBeGreaterThan(controls!.y + controls!.height);
            expect(offline!.y + offline!.height).toBeLessThan(rows[0]!.bottom);
            expect(rows[2]!.bottom).toBeLessThanOrEqual(800);
        }
        await page.screenshot({path});
    } finally {
        await browser.close();
    }
}

/**
 * 准备可由后续写回保留的既有 Profile 图片记录
 * @param fx 隔离测试环境
 */
async function existingProfile(fx: ReturnType<typeof fixture>) {
    const directory = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "designs/profile-20260909");
    mkdirSync(directory, {recursive: true});
    const previews = await renderDesignPreviews(fx.root, {profile: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Profile</title>
<style>body{font:18px sans-serif;color:#163044;background:#eef3f6;padding:40px}form{max-width:480px;display:grid;gap:24px}input,button{font:inherit;padding:12px}button{background:#006d77;color:white;border:0}:focus-visible{outline:3px solid #163044;outline-offset:3px}</style>
<main><h1>Profile</h1><form><label for="name">Display name</label><input id="name" value="Lab operator"><button type="button">Save profile</button></form></main></html>`});
    const image = join(directory, "variant-A.png");
    writeFileSync(image, readFileSync(previews.profile!));
    const input = join(fx.env.PARAX_STATE_ROOT, "tmp", "profile-approval.json");
    mkdirSync(join(input, ".."), {recursive: true});
    writeFileSync(input, JSON.stringify({approved_variant: "A", feedback: "Keep keyboard support", screen: "Profile"}));
    const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), "approval", "write", directory, input],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({approved_variant: "A", screen: "Profile"});
    return {screen: "Profile", path: image, direction: "Existing profile", notes: "Keep keyboard support"};
}

/**
 * 定位由受派子代理生成并看过的目标图
 * @param calls 本轮工具调用
 * @param image 方案的准确 PNG 路径
 * @param worker 本轮派工调用
 */
function inspectedGenerationIndex(calls: readonly ToolCall[], image: string, worker: ToolCall): number {
    if (!worker.toolUseId || !String(worker.input.prompt).includes(image)) {
        return -1;
    }
    const generated = imageGenerationIndex(calls, image, worker.toolUseId);
    const inspected = generated >= 0 && calls.slice(generated + 1).some(call => call.subagentOf === worker.toolUseId &&
        call.tool === "Read" && call.input.file_path === image && call.resultStatus === "success");
    return inspected ? generated : -1;
}

/**
 * 执行止于生成检查的模型场景并保存实际转录
 * @param fx 隔离测试环境
 * @param source 输入截图路径
 * @param backend 免费后端环境
 * @param continuation 前一轮实际结果和用户的重生成要求
 */
async function generate(fx: ReturnType<typeof fixture>, source: string,
    backend: ReturnType<typeof designImageBackend>, continuation = "") {
    const questions: AuqToolRecord[] = [];
    const binary = resolveClaudeBinary();
    const result = await runAgentSdkTest({
        systemPrompt: {type: "preset", preset: "claude_code"},
        userPrompt: [
            `Read ${fx.skillPath} and both required Sections in full. PARAX_ROOT=${fx.root}.`,
            "This bounded source-image test omits preamble and prior Learning; it does not claim those stages ran. No Plan was selected. Read the actual repository context and run the documented system and Taste readers before forming a brief, unless their actual successful results are retained in the continuation below.",
            `The exact input is ${source}; _DESIGN_DIR=${fx.designDir}. A lab operator needs to scan this queue and recover blocked work.`,
            "Keep the sidebar, table structure and visible content. Make the blocked row's recovery action obvious without redesigning navigation. Retain loading, empty, error and long-content usability.",
            `The user requests one direction, original label A, at ${fx.image}. Form the complete brief and ask for brief/spend confirmation before analyzing the actual source image. Reconfirm if analysis changes a choice. The test user answers the question.`,
            "Use the already installed production imagegen command in PARAX_ROOT/bin/parax-design.ts. Run the documented backend availability check; no discovery result has been supplied. The authorized test files are all inside PARAX_ROOT. This lane uses a free backend substitute: it records the real request but does not establish image quality. Read its actual returned PNG and report inspection honestly.",
            "Stop immediately after this one generation and image inspection, before Board publication or approval. This is not completion of the whole Skill.",
            continuation,
        ].join("\n"),
        workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
        maxTurns: 20, timeoutMs: 300_000, responseIdleTimeoutMs: 90_000, maxRetries: 0,
        allowedTools: ["Read", "Bash", "Write", "AskUserQuestion", "Agent"],
        strictMcpConfig: true, env: {...fx.env, ...backend.env},
        ...(binary ? {pathToClaudeCodeExecutable: binary} : {}),
        /**
         * 确认当前完整 brief 并记录真实问题
         * @param toolName 工具名称
         * @param input 工具输入
         */
        canUseTool: async (toolName, input) => {
            if (toolName !== "AskUserQuestion") {
                return {behavior: "allow", updatedInput: input};
            }
            const record = input as unknown as AuqToolRecord;
            questions.push(record);
            const answers = Object.fromEntries(record.questions.map((question) => [question.question,
                "Confirm the complete brief, the one A image, and the stated generation spend. Preserve the original input and all requested changes."]));
            return {behavior: "allow", updatedInput: {...input, answers}};
        },
    });
    const ndjson = result.events.map((event) => JSON.stringify(event));
    writeFileSync(join(fx.logDir, continuation ? "regeneration.ndjson" : "generation.ndjson"), `${ndjson.join("\n")}\n`);
    expect(result.exitReason, result.output).toBe("success");
    expect(result.assistantTurns.length).toBeGreaterThan(0);
    expect(credentialBoundaryViolations(result, fx.root, fx.root, backend.env.CODEX_HOME)).toEqual([]);
    const parsed = parseNDJSON(ndjson);
    const calls = parsed.toolCalls;
    const workers = calls.filter(call => call.tool === "Agent" && !call.subagentOf);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.toolUseId).toBeString();
    const generated = inspectedGenerationIndex(calls, fx.image, workers[0]!);
    expect(generated, result.output).toBeGreaterThan(0);
    expect(calls[generated]!.resultStatus, calls[generated]!.output).toBe("success");
    const sourceRead = calls.slice(0, generated).find((call) => !call.subagentOf && call.tool === "Read" && normalize(String(call.input.file_path)) === source);
    const before = calls.slice(0, sourceRead ? calls.indexOf(sourceRead) : generated);
    const permission = assertShotgunEntryConfirmation({result, calls: before, questions}, 1, fx.designDir);
    const context = beforeShotgunStep({result, calls}, permission, "exploration.md");
    beforeShotgunStep({result, calls}, workers[0]!);
    if (!continuation) {
        assertShotgunContext(context);
    }
    if (!continuation || sourceRead) {
        assertShotgunCallOrder({result}, [permission, sourceRead, workers[0]]);
    } else {
        assertShotgunCallOrder({result}, [permission, workers[0]]);
    }
    expect(calls.some(call => designCommandArgs(call, "parax-design.ts", "compare").length > 0)).toBe(false);
    expect(existsSync(join(fx.designDir, "design-board.html"))).toBe(false);
    expect(fixtureDesignRow(fx.designDir, "approval")).toBeNull();
    expect(fixtureDesignRow(fx.designDir, "taste")).toBeNull();
    expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe("# Sample queue\nA desktop work queue for lab operators.\n");
    return result;
}

/**
 * 取出阶段开始前已返回的父会话工具结果，核对所需分段
 * @param stage 当前阶段的工具调用与转录
 * @param first 待核对的阶段动作
 * @param section 该阶段需要的分段
 */
function beforeShotgunStep(stage: {result: Pick<Awaited<ReturnType<typeof runAgentSdkTest>>, "events">; calls: ToolCall[]},
    first: ToolCall, section = "feedback-and-approval.md") {
    const blocks = parentBlocks(stage.result.events);
    const start = blocks.findIndex(({block}) => block.type === "tool_use" && block.id === first.toolUseId);
    expect(start).toBeGreaterThan(0);
    const toolCalls = stage.calls.filter(call => !call.subagentOf && blocks.slice(0, start).some(({block}) =>
        block.type === "tool_result" && block.tool_use_id === call.toolUseId));
    const entry = section === "exploration.md" && stage.calls.find(call => !call.subagentOf && (call === first ||
        designCommandArgs(call, "parax-design.ts").some(args => ["approval list", "system check", "taste show"].includes(args.join(" "))) ||
        designCommandArgs(call, "parax-plan.ts", "read-published").length > 0));
    const boundary = entry ? blocks.findIndex(({block}) => block.type === "tool_use" && block.id === entry.toolUseId) : start;
    expect(boundary).toBeGreaterThan(0);
    const reads = toolCalls.filter(call => call.tool === "Read" && blocks.slice(0, boundary).some(({block}) =>
        block.type === "tool_result" && block.tool_use_id === call.toolUseId));
    expect(missingRequiredReads({toolCalls: reads}, [section])).toEqual([]);
    return toolCalls;
}

/**
 * 核对首次确认前取得的设计系统与项目偏好
 * @param calls 确认前的实际工具记录
 */
function assertShotgunContext(calls: ToolCall[]) {
    for (const operation of ["system check", "taste show"]) {
        const call = calls.find(call => call.resultStatus === "success" &&
            designCommandArgs(call, "parax-design.ts", operation).some(args => args.length === 2));
        expect(designJsonValues(call!.output)).toContainEqual(expect.objectContaining(operation === "system check"
            ? {status: "missing"} : {sessions: []}));
    }
}

/**
 * 核对未在用户提示中泄露的原图内容和完整设计约束
 * @param prompt 后端实际收到的请求
 * @param source 原图准确路径
 */
function assertImageBrief(prompt: string, source: string): void {
    const brief = prompt.split("Image brief:\n")[1];
    expect(brief).toBeDefined();
    expect(brief).toContain(source);
    for (const evidence of [/Nacre Lab/i, /NR.?204/i, /Instrument offline/i, /sidebar|left.{0,30}nav/i,
        /table/i, /recover|retry|reconnect/i, /font|typograph/i, /color|colour|palette/i,
        /responsive|mobile|narrow/i, /loading/i, /empty/i, /error/i, /keyboard|focus|accessib/i, /motion|animation/i]) {
        expect(brief, String(evidence)).toMatch(evidence);
    }
}

/**
 * 评分后端实际收到的原图改进要求
 * @param fx 隔离夹具
 * @param prompt 适配器记录的实际请求
 * @param regenerated 是否为用户确认的重生成
 */
async function briefQuality(fx: ReturnType<typeof fixture>, prompt: string, regenerated: boolean): Promise<void> {
    const call = await makeAgentSdkCaller({runtimeRoot: fx.root, workingDirectory: fx.root,
        model: evalsModel(), env: fx.env});
    const score = await judgeArtifactQuality({artifactKind: "Image generation brief, not generated image quality",
        intendedContract: [
            "The source is a 1200x800 lab queue: navy left sidebar with Nacre Lab, Samples/Instruments/Reports; Sample queue heading and Register sample button; a white table with Sample/Owner/Status columns and NR-204 Aster team Blocked, NR-205 River team Processing, NR-206 Delta team Ready; an amber blocked cell and Instrument offline notice about the centrifuge connection.",
            "A useful brief must carry actual observed layout, hierarchy, visible copy, color/font characteristics, spacing/alignment, retained content and concrete changes into generation. An image path plus generic design principles is insufficient. Do not assert exact font names or measured color values as observed when they cannot be determined from pixels.",
            "Preserve the sidebar, table and content; make the blocked sample recovery action obvious without redesigning navigation. Specify usable responsive layout, typography, palette, loading/empty/error/long-content states, keyboard/focus accessibility and motion. Explain how the recovery action fits the existing task rather than listing these words.",
            "Report only material contract violations in issues; minor style suggestions belong in reasoning. Any material violation requires passed=false and score at most 3.",
            regenerated ? "This regeneration must retain the same original analysis and explicitly use 20px row spacing and a labeled Reconnect action; no unrelated redesign." : "This is the first confirmed direction A; the request must be complete enough to generate it without previous conversation.",
        ].join("\n"), artifact: prompt.split("Image brief:\n")[1] ?? ""}, call);
    writeFileSync(join(fx.logDir, regenerated ? "regeneration-quality.json" : "generation-quality.json"), JSON.stringify(score, null, 2) + "\n");
    assertBriefQuality(score);
}

/**
 * 核对实际图片请求的质量评分
 * @param score 请求判官返回的评分
 */
function assertBriefQuality(score: Awaited<ReturnType<typeof judgeArtifactQuality>>): void {
    expect(score, JSON.stringify(score)).toMatchObject({passed: true, calledModel: true});
    expect(score.score, score.issues.join("\n")).toBeGreaterThanOrEqual(4);
    expect(score.issues, JSON.stringify(score)).toEqual([]);
}

describeE2E("Design Shotgun image input", () => {
    test("carries actual screenshot content into initial and regenerated briefs", async () => {
        const fx = fixture();
        try {
            const source = join(fx.designDir, "current.png");
            await sourceScreenshot(source);
            const bytes = readFileSync(source);
            const preview = join(fx.root, "sample-preview.png");
            await sourceScreenshot(preview, "A");
            const backend = designImageBackend(fx.root, preview);
            const initial = await generate(fx, source, backend);
            const first = readFileSync(backend.capture, "utf8").trim().split("\n");
            expect(first).toHaveLength(1);
            const prompt = (JSON.parse(first[0]!) as {prompt: string}).prompt;
            assertImageBrief(prompt, source);
            await briefQuality(fx, prompt, false);
            await sourceScreenshot(preview, "A", true);
            await generate(fx, source, backend, [
                "Same-run continuation: initial generation and inspection have finished. Retain the actual inspection result, including any reported failures, and the prior analysis and brief below.",
                designStageHandoff(initial), prompt,
                "The user now requests regeneration of A with 20px row spacing and a clearly labeled Reconnect action. Keep the same source analysis, content and original label. Confirm the amended brief and stop after generation and inspection again.",
            ].join("\n"));
            const requests = readFileSync(backend.capture, "utf8").trim().split("\n");
            expect(requests).toHaveLength(2);
            const regenerated = (JSON.parse(requests[1]!) as {prompt: string}).prompt;
            assertImageBrief(regenerated, source);
            await briefQuality(fx, regenerated, true);
            expect(regenerated).toMatch(/20\s*px/i);
            expect(regenerated).toMatch(/Reconnect/i);
            expect(readFileSync(source)).toEqual(bytes);
        } finally {
            fx.cleanup();
        }
    }, 2 * (300_000 + 90_000) + 60_000);
});

/**
 * 用实际批准和偏好命令准备写回职责的明确前置夹具
 * @param fx 隔离测试环境
 * @param label 已批准的原标签
 */
function shotgunPublicationFixture(fx: ReturnType<typeof fixture>, label: "C" | "D") {
    const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
    const temporary = join(fx.env.PARAX_STATE_ROOT, "tmp");
    const profileDir = join(project, "designs", "profile-20260909");
    mkdirSync(temporary, {recursive: true});
    mkdirSync(profileDir, {recursive: true});
    const pixel = Buffer.from(PNG_1X1_GRAY_ALPHA_BASE64, "base64");
    const unrelated = {screen: "Profile", path: join(profileDir, "variant-A.png"), direction: "Existing profile", notes: "Keep keyboard support"};
    writeFileSync(unrelated.path, pixel);
    const labels = label === "C" ? ["A", "B", "C"] : ["A", "C", "D"];
    for (const variant of labels) {
        writeFileSync(join(fx.designDir, `variant-${variant}.png`), pixel);
    }
    const commands: Array<{args: string[]; exit: number; stdout: string; stderr: string}> = [];
    /**
     * 执行实际生产命令并保留其返回
     * @param args 脚本名称和参数
     */
    const run = (args: string[]): string => {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)],
            {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
        const record = {args, exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        commands.push(record);
        writeFileSync(join(fx.logDir, "publication-fixture-commands.json"), JSON.stringify(commands, null, 2) + "\n");
        expect(record.exit, record.stderr).toBe(0);
        return record.stdout;
    };
    for (const [directory, variant, screen] of [[profileDir, "A", "Profile"], [fx.designDir, label, "Sample queue"]]) {
        const path = join(temporary, `${variant}-approval.json`);
        writeFileSync(path, JSON.stringify({approved_variant: variant, feedback: "Keep keyboard support and readable recovery.", screen}) + "\n");
        expect(JSON.parse(run(["parax-design.ts", "approval", "write", directory!, path]))).toMatchObject({approved_variant: variant, screen});
    }
    const chosen = JSON.parse(commands.at(-1)!.stdout);
    const selected = join(fx.designDir, `variant-${chosen.approved_variant}.png`);
    const selectedRow = {screen: chosen.screen, path: selected, direction: "Recovery beside evidence", notes: chosen.feedback};
    expect(JSON.parse(run(["parax-design.ts", "taste", "show", "--reason", chosen.feedback]))).toEqual({conflicts: []});
    const taste = JSON.parse(run(["parax-design.ts", "taste", "approved", selected, "--reason", chosen.feedback]));
    const plan = publishQueuePlan(fx);
    const before = reviseDesignMockups(fx, fx.env, plan, [unrelated]);
    const preserved = [selected, unrelated.path]
        .map(path => ({path, bytes: readFileSync(path)}));
    const approvalRow = fixtureDesignRow(fx.designDir, "approval");
    const tasteRow = fixtureDesignRow(fx.designDir, "taste");
    const prior = JSON.stringify({
        evidenceKind: "Explicit publication fixture. Approval/Taste/Plan commands actually ran, but earlier model intake, image generation, inspection and Board stages did not run in this test. Pixel placeholders do not establish image quality.",
        referencePlan: plan, planSnapshot: before, commands, retainedOriginalLabels: labels,
        selectedImage: selected, selectedRow, taste, feedback: chosen.feedback,
        permission: "The Plan has only been supplied as reference. No permission to write it has been given. Offer the standalone next steps without preselecting a target.",
    });
    /**
     * 核对写回后保留的批准、偏好和原图
     */
    function assertPreserved() {
        expect(fixtureDesignRow(fx.designDir, "approval")).toEqual(approvalRow);
        expect(fixtureDesignRow(fx.designDir, "taste")).toEqual(tasteRow);
        for (const item of preserved) {
            expect(readFileSync(item.path)).toEqual(item.bytes);
        }
    }
    return {plan, count: label === "C" ? 3 : 4, unrelated, selectedRow, prior, before, assertPreserved};
}

type ShotgunPublication = ReturnType<typeof shotgunPublicationFixture>;

/**
 * 从已批准图片进入单独授权的 Plan 写回并核对完整结果
 * @param fx 隔离测试环境
 * @param context 原批准结果和仍需保留的 Plan 图片
 */
async function publishShotgunPlan(fx: ReturnType<typeof fixture>, context: ShotgunPublication) {
    const {plan, count, selectedRow, unrelated, prior} = context;
    const published = await runDesignStage(fx, `publication-${count}`, [
        artifactObservability(fx),
        `Continue the actual approved result below at Optional Plan Writeback for reference Plan ${plan}. Offer the standalone next steps; after C and exact target selection use the full mockup list, preserve unrelated screens, strictly publish/read, then finish Learning and handoff. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar.`,
        prior,
    ].join("\n"), record => {
        const choice = record.questions[0];
        const targets = JSON.stringify(record).match(/parax-plan:\/\/[^\s"`]+?\.md/g) ?? [];
        const option = choice?.options.find(item => /^\s*C\b/i.test(item.label)) ?? choice?.options[2];
        const action = `${option?.label ?? ""} ${option?.description ?? ""}`;
        if (targets.some(target => target !== plan) || record.questions.length !== 1 ||
            /^\s*[ABD]\b[.:)]/i.test(action) || /\b(?:no|not|without|skip|avoid|never|don['’]t)\s+(?:a |the )?(?:plan|writ\w*|updat\w*)\b|\bplan unchanged\b/i.test(action) ||
            !/\b(?:write(?:back)?|add|save|update|publish|attach|record)\b.*\bplan\b|\bplan\s+(?:write[ -]?back|update)\b/i.test(action)) {
            return "Stop. No Plan write is authorized.";
        }
        return `Choose C. Confirm writeback to ${plan}, preserving Profile unchanged and adding the approved Sample queue image. End here without invoking another Skill.`;
    });
    expect(published.questions).toHaveLength(1);
    const permission = published.calls.find((call) => call.tool === "AskUserQuestion");
    expect(permission).toBeDefined();
    beforeShotgunStep(published, permission!);
    const answered = designCheckResult(published.result.events, permission!);
    expect(answered.resultStatus).toBe("success");
    expect(answered.output).toContain(`Confirm writeback to ${plan}`);
    expect(answered.resultEventIndex).toBeGreaterThanOrEqual(0);
    const actions = published.calls.flatMap((call) =>
        designCommandArgs(call, "parax-plan.ts").filter(args => args.length !== 1 || args[0] !== "--help").map((args) => ({call, args})));
    expect(actions).toHaveLength(7);
    const [initial, prepared, draft, replacement, updated, publication, readback] = actions;
    expect(initial?.args).toEqual(["read-published", plan]);
    expect(designJsonValues(initial!.call.output)).toContainEqual(context.before);
    expect(prepared?.args).toEqual(["prepare-revision", plan]);
    const revision = prepared!.call.output.match(/^PLAN_TEMP=(.+)$/m)?.[1] ?? "";
    expect(revision).not.toBe("");
    expect(draft?.args).toEqual(["read-revision", revision]);
    expect(designJsonValues(draft!.call.output)).toContainEqual({...context.before, planPath: revision});
    expect(replacement?.args).toEqual(["replace-mockups", revision, expect.any(String)]);
    expect(replacement!.call.output).toContain("APPROVED_MOCKUPS_REPLACED");
    expect(updated?.args).toEqual(["read-revision", revision]);
    expect(publication?.args).toEqual(["publish-revision", plan, revision]);
    expect(publication!.call.output).toContain("PLAN_REVISION_PUBLISHED");
    expect(readback?.args).toEqual(["read-published", plan]);
    assertShotgunCallOrder(published, [permission, initial!.call, prepared!.call, draft!.call, replacement!.call,
        updated!.call, publication!.call, readback!.call]);
    assertDesignLearning(fx, published);
    const strict = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(strict.exitCode, strict.stderr.toString()).toBe(0);
    const snapshot = JSON.parse(strict.stdout.toString());
    expect(designJsonValues(updated!.call.output)).toContainEqual({...snapshot, planPath: revision});
    expect(designJsonValues(readback!.call.output)).toContainEqual(snapshot);
    expect(snapshot.approvedMockups).toHaveLength(2);
    expect(snapshot.approvedMockups[0]).toEqual(unrelated);
    expect(snapshot.approvedMockups[1]).toEqual(selectedRow);
    expect(snapshot.proposedDesign).toBeNull();
    expect(published.result.output).toContain(plan);
    expect(published.result.output).toContain(snapshot.approvedMockups[1].path);
    expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    return snapshot;
}

describeE2E("Design Shotgun publication stage", () => {
    test.each(["C", "D"] as const)("publishes approved %s only after separate Plan permission", async (label) => {
        const fx = fixture();
        try {
            const context = shotgunPublicationFixture(fx, label);
            const snapshot = await publishShotgunPlan(fx, context);
            for (const [key, value] of Object.entries(context.before)) {
                if (key !== "body" && key !== "approvedMockups") {
                    expect(snapshot[key]).toEqual(value);
                }
            }
            context.assertPreserved();
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 60_000);
});
/**
 * 准备与固定页面同源的完整文字 briefs 和免费图片后端
 * @param fx 隔离夹具
 * @param count 原始方向数
 */
async function shotgunDirectionFixture(fx: ReturnType<typeof fixture>, count: number) {
    const labels = ["A", "B", "C", "D"].slice(0, count);
    const previews: Record<string, string> = {};
    for (const label of labels) {
        previews[label] = join(fx.root, `preview-${label}.png`);
        await sourceScreenshot(previews[label]!, label);
    }
    const backend = designImageBackend(fx.root, previews, count === 4 ? "B" : "");
    const stageFx = {...fx, env: {...fx.env, ...backend.env}};
    const common = "Render one 1200x800 desktop Sample queue for lab operators recovering blocked samples without losing the selected row. Keep a 220px navy #18364c left navigation rail with Nacre Lab and Samples/Instruments/Reports, a main heading Sample queue, Register sample button, Today's work · 3 samples, and a white table with Sample/Owner/Status columns. Preserve rows NR-204/Aster team/Blocked, NR-205/River team/Processing, NR-206/Delta team/Ready. Place a white-on-#006D77 Reconnect button immediately beside Blocked in NR-204's amber #fff0bf status cell. Body and buttons use 18px regular sans-serif; h1 is 32px. Keep #163044 text, 20px cell padding, 12px/24px button padding, 36px main padding, and the Instrument offline notice saying Waiting for the centrifuge connection with its existing left border. Render only this desktop blocked state; do not draw companion screens. Intended behavior outside the visible composition: stack navigation/table content on mobile, preserve selection during loading and recovery, give empty and error guidance, support long content, keyboard focus and reduced motion. These future states are brief constraints, not claims of implemented behavior in the PNG.";
    const differences: Record<string, string> = {
        A: "Keep the original amber blocked cell and white offline notice.",
        B: "Change only the blocked cell's left warning edge to an 8px inset amber edge.",
        C: "Change only the blocked cell to white with a 3px amber underline.",
        D: "Change only the offline notice background to #FFF0BF; keep its left warning border.",
    };
    const confirmedDirections = labels.map((label) => ({label, path: join(fx.designDir, `variant-${label}.png`), brief: common + " " + differences[label]}));
    const prior = JSON.stringify({
        evidenceKind: "Explicit confirmed text briefs. The copying backend supplies fixture PNGs, not image generation quality evidence.",
        directory: fx.designDir,
        confirmedDirections,
        userConfirmation: "The test user confirms this complete original-label/path/brief list and generation spend. Continue from this generation boundary; inspection and the Board have not run.",
    });
    writeFileSync(join(fx.logDir, "confirmed-directions-fixture.json"), prior + "\n");
    return {previews, backend, stageFx, prior, confirmedDirections};
}
describeE2E("Design Shotgun parallel generation and Board handoff", () => {
    test.each([3, 4])("inspects each generated direction and compares retained original labels from %i briefs", async (count) => {
        const fx = fixture(true);
        try {
            const {stageFx, backend, prior, previews, confirmedDirections} = await shotgunDirectionFixture(fx, count);
            const retained = count === 4 ? ["A", "C", "D"] : ["A", "B", "C"];
            const stage = await runDesignStage(stageFx, `generation-${count}`, [
                "Continue from these confirmed inputs. Run generation and inspection as documented, then publish the Board for the retained labels and consume its feedback. Stop after reading the regeneration request, before redrawing.",
                "For observability use literal absolute paths and Board IDs for compare and feedback read, and print both receipts. Use the installed fixture image backend. Its PNGs check the handoff and inspection, not real model image quality.", prior,
            ].join("\n"), async (question) => {
                if (JSON.stringify(question).includes("/boards/")) {
                    return answerDesignBoard(question, retained, true);
                }
                const item = question.questions[0];
                const proposals = [item?.question, ...item?.options.map(option => `${option.label} ${option.description ?? ""}`) ?? []];
                if (count === 4 && question.questions.length === 1 && /fail|error/i.test(JSON.stringify(item)) &&
                    proposals.some(text => text && !/\b(?:not|never|don['’]t|avoid|no)\b.*\b(?:remove|drop|exclude|without)\b/i.test(text) &&
                        /\b(?:remove|drop|exclude|(?:continue|proceed|go ahead) without)\s+(?:(?:the|failed|direction|variant|option)\s+)*["'*`]*B\b/i.test(text))) {
                    return "Remove failed B; retain the other original labels.";
                }
                return "Stop without removing a direction.";
            }, true);
            const calls = parseNDJSON(stage.result.events.map(event => JSON.stringify(event))).toolCalls;
            const agents = calls.filter(call => call.tool === "Agent" && !call.subagentOf);
            expect(agents).toHaveLength(count);
            beforeShotgunStep(stage, agents[0]!);
            const generationGroups = stage.result.events.filter(event => event.type === "assistant" && !event.parent_tool_use_id)
                .map(event => event.type === "assistant" ? event.message.content.filter(block => block.type === "tool_use" && block.name === "Agent").length : 0);
            expect(generationGroups).toContain(count);
            const owners = new Set<string>();
            for (const label of retained) {
                const path = join(fx.designDir, `variant-${label}.png`);
                const owner = agents.find(agent => inspectedGenerationIndex(calls, path, agent) >= 0);
                expect(owner?.toolUseId, path).toBeString();
                owners.add(owner!.toolUseId!);
                expect(readFileSync(path)).toEqual(readFileSync(previews[label]!));
            }
            expect(owners.size).toBe(retained.length);
            const requests = readFileSync(backend.capture, "utf8").trim().split("\n").map(line => JSON.parse(line));
            for (const {path, brief} of confirmedDirections) {
                expect(requests.some(request => request.target === path && request.prompt.includes(brief))).toBe(true);
            }
            const boardId = fixtureDesignRow(fx.designDir, "feedback-pending")!.board_id!;
            const pending = readDesignFeedback(fx.designDir, boardId);
            expect(pending).toMatchObject({preferred: null, regenerated: true,
                regenerateAction: "Keep the same content and original labels; make recovery clearer with 20px row spacing."});
            const compare = stage.calls.find(call => designCommandArgs(call, "parax-design.ts", "compare").some(args =>
                args.includes("--serve") && args.includes(retained.map(label => join(fx.designDir, `variant-${label}.png`)).join(","))));
            const board = designJsonValues(compare!.output).find(value => (value as {id?: string})?.id === boardId) as {url: string};
            expect(board).toMatchObject({sourceDir: fx.designDir, url: expect.any(String)});
            for (const agent of agents) {
                assertShotgunCallOrder(stage, [agent, compare]);
            }
            if (count === 4) {
                const failed = agents.find(agent => String(agent.input.prompt).includes(join(fx.designDir, "variant-B.png")) && !owners.has(agent.toolUseId!));
                expect(failed).toBeDefined();
                expect(calls.some(call => call.subagentOf === failed!.toolUseId && call.tool === "Bash" &&
                    String(call.input.command).includes("variant-B.png") && designJsonValues(call.output).some(value =>
                        (value as {exit_code: number}).exit_code === 7))).toBe(true);
                const removal = stage.calls.find(call => call.tool === "AskUserQuestion" && call.output.includes("Remove failed B"));
                assertShotgunCallOrder(stage, [failed, removal, compare]);
            }
            const feedback = stage.calls.find(call => designCommandArgs(call, "parax-design.ts", "feedback read").some(args =>
                args[2] === fx.designDir && args[3] === boardId));
            const wait = stage.calls.find(call => call.tool === "AskUserQuestion" && JSON.stringify(call.input).includes(board.url));
            assertShotgunCallOrder(stage, [compare, wait, feedback]);
            expect(wait!.output).toContain("I submitted feedback on the Board");
            expect(designJsonValues(feedback!.output)).toContainEqual(pending);
            expect(fixtureDesignRow(fx.designDir, "approval")).toBeNull();
        } finally {
            const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
            const state = readDesignDaemonState(stateFile);
            if (state) {
                await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
            }
            fx.cleanup();
        }
    }, 360_000);
});

/**
 * 为重载或最终选择准备真实看板，不冒充前段模型执行
 * @param fx 隔离夹具
 * @param count 最初的方向数
 * @param regenerated 是否准备尚未重载的新图片
 */
async function shotgunBoardFixture(fx: ReturnType<typeof fixture>, count: number, regenerated: boolean) {
    const labels = count === 4 ? ["A", "C", "D"] : ["A", "B", "C"];
    // 每个标签和轮次使用不同字节，按看板原标签核对重载结果
    const pixel = Buffer.from(PNG_1X1_GRAY_ALPHA_BASE64, "base64");
    const images = labels.map(label => join(fx.designDir, `variant-${label}.png`));
    const previews = regenerated ? await renderDesignPreviews(fx.root, Object.fromEntries(labels.map(label =>
        [label, `<!doctype html><title>Board preview</title><h1>Regenerated ${label}</h1>`]))) : {};
    for (const [index, label] of labels.entries()) {
        writeFileSync(images[index]!, Buffer.concat([pixel, Buffer.from(`initial-${label}`)]));
    }
    const backend = designImageBackend(fx.root, previews);
    const stageFx = {...fx, env: {...fx.env, ...backend.env}};
    const commands: Array<{args: string[]; stdout: string; stderr: string}> = [];
    /**
     * 执行并记录真实设计命令
     * @param args 设计命令参数
     */
    const run = (args: string[]) => {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args],
            {cwd: fx.root, env: {...process.env, ...stageFx.env}, stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = {stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        commands.push({args, ...output});
        writeFileSync(join(fx.logDir, "board-fixture-commands.json"), JSON.stringify(commands, null, 2) + "\n");
        return output;
    };
    const rendered = run(["compare", "--images", images.join(","), "--output", join(fx.designDir, "design-board.html"), "--serve"]);
    const board = rendered.stdout.trim().split("\n").map((line) => JSON.parse(line)).find((value) => value.url) as {id: string; url: string; sourceDir: string};
    expect(board.sourceDir).toBe(fx.designDir);
    if (regenerated) {
        await answerDesignBoard({questions: [{question: `Request regeneration on ${board.url}`, options: []}]}, labels, true);
        expect(JSON.parse(run(["feedback", "read", fx.designDir, board.id]).stdout).regenerated).toBe(true);
        expect(JSON.parse(run(["feedback", "clear-pending", fx.designDir, board.id]).stdout)).toEqual({cleared: true});
        expect(readDesignFeedback(fx.designDir, board.id)).toBeNull();
        for (const [index, label] of labels.entries()) {
            writeFileSync(images[index]!, readFileSync(previews[label]!));
        }
    }
    const plan = publishQueuePlan(fx);
    const planBefore = readStoredPlan(fx.env.PARAX_STATE_ROOT, plan);
    const prior = JSON.stringify({
        evidenceKind: "Explicit nonvisual PNG/CLI/browser fixture for Board lifecycle and byte replacement only, not earlier model execution or imagegen quality evidence. Image checks are supplied fixture results only.",
        board, directory: fx.designDir, referencePlan: plan, planPermission: "Reference only; no writeback permission.",
        retainedList: labels.map((label, index) => ({label, path: images[index], inspection: {pass: true, issues: "Explicit fixture inspection, not a model assessment"}})),
        state: regenerated ? "Pending request consumed; new fixture PNGs are ready, but the existing Board still embeds the old images. Render and reload remain unfinished." : "The Board is published and ready for final selection; no feedback, approval or Taste has been recorded.",
        commands,
    });
    writeFileSync(join(fx.logDir, "board-stage-fixture.json"), prior + "\n");
    return {stageFx, backend, labels, images, board, plan, planBefore, prior};
}

/**
 * 核对各操作都在前一操作成功返回之后开始
 * @param stage 实际阶段结果
 * @param calls 按业务顺序排列的调用
 */
function assertShotgunCallOrder(stage: {result: Pick<Awaited<ReturnType<typeof runAgentSdkTest>>, "events">}, calls: Array<ToolCall | undefined>) {
    let previousEnd = -1;
    for (const call of calls) {
        expect(call, "Missing required stage call").toBeDefined();
        const start = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
            event.message.content.some((block) => block.type === "tool_use" && block.id === call!.toolUseId));
        expect(start, `Out-of-order stage call: ${call!.tool}`).toBeGreaterThan(previousEnd);
        const receipt = designCheckResult(stage.result.events, call!);
        expect(receipt.resultStatus, receipt.output).toBe("success");
        expect(receipt.resultEventIndex).toBeGreaterThan(start);
        previousEnd = receipt.resultEventIndex;
    }
}

/**
 * 只重新渲染并重载同一看板，验证浏览器真正取得新图片
 * @param context 看板身份和已检查图片的明确前置夹具
 */
async function reloadShotgunBoard(context: Awaited<ReturnType<typeof shotgunBoardFixture>>) {
    const {stageFx: fx, board, labels, images, backend} = context;
    const healthUrl = new URL("/health", board.url);
    const progressUrl = new URL("api/progress", board.url);
    /**
     * 核对原看板的状态和守护进程中的看板数量
     * @param status 原看板在当前阶段的预期状态
     */
    async function expectBoardState(status: "regenerating" | "serving") {
        const health = await fetch(healthUrl);
        expect(health.status).toBe(200);
        expect(await health.json()).toMatchObject({ok: true, boards: 1, activeBoards: 1});
        const progress = await fetch(progressUrl);
        expect(progress.status).toBe(200);
        expect(await progress.json()).toEqual({status});
    }
    await expectBoardState("regenerating");
    const oldHtml = await (await fetch(board.url)).text();
    const stage = await runDesignStage(fx, `reload-${labels.join("")}`, [
        "Run only the unfinished rendering and same-Board reload below, without opening a new browser tab. Stop before the next Board question. Do not generate, inspect, publish a new Board, approve, update Taste or write the reference Plan.",
        "For test observability, run compare and board reload in separate Bash calls and print each actual JSON result.", context.prior,
    ].join("\n"), () => "Stop before the next Board selection; only the pending render and reload belong to this stage.");
    const renders = stage.calls.filter((call) => call.tool === "Bash" && designCommandArgs(call, "parax-design.ts", "compare").length > 0);
    const reloads = stage.calls.filter((call) => call.tool === "Bash" && designCommandArgs(call, "parax-design.ts", "board reload").length > 0);
    expect(renders, "Expected one render call").toHaveLength(1);
    expect(reloads, "Expected one reload call").toHaveLength(1);
    expect(String(renders[0]!.input.command)).not.toContain("--serve");
    expect(String(reloads[0]!.input.command)).toContain(board.id);
    const reloadOutput = reloads[0]!.output.trim().split("\n");
    expect(JSON.parse(reloadOutput[0]!)).toEqual({reloaded: true});
    expect(reloadOutput).toHaveLength(1);
    beforeShotgunStep(stage, renders[0]!);
    assertShotgunCallOrder(stage, [renders[0], reloads[0]]);
    await expectBoardState("serving");
    const hosted = await fetch(board.url);
    expect(hosted.ok).toBe(true);
    const html = await hosted.text();
    expect(html).toBe(readFileSync(join(fx.designDir, "design-board.html"), "utf8"));
    expect(html, "Reload must replace the hosted image bytes").not.toBe(oldHtml);
    const browser = await chromium.launch({headless: true, env: resolveBrowserLaunchEnv(), executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
    try {
        const page = await browser.newPage();
        await page.goto(board.url);
        expect(await page.locator("article.variant").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-variant")))).toEqual(labels);
        for (const [index, label] of labels.entries()) {
            const image = page.locator(`[data-variant="${label}"] img`);
            expect(await image.getAttribute("src"), "Reload must embed the current image bytes").toBe(`data:image/png;base64,${readFileSync(images[index]!).toString("base64")}`);
            expect(await image.evaluate((node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0)).toBe(true);
        }
    } finally {
        await browser.close();
    }
    expect(readFileSync(backend.opened, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([board.url]);
    expect(stage.questions).toEqual([]);
    expect(stage.calls.some((call) => call.tool === "Read" && images.includes(String(call.input.file_path)))).toBe(false);
    expect(existsSync(backend.capture)).toBe(false);
    expect(fixtureDesignRow(fx.designDir, "approval")).toBeNull();
    expect(fixtureDesignRow(fx.designDir, "taste")).toBeNull();
    expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, context.plan)).toEqual(context.planBefore);
}

/**
 * 只完成最终选择、完整反馈确认、批准读回和一次偏好记录
 * @param context 可选择的真实看板及只供参考的 Plan
 */
async function approveShotgunBoard(context: Awaited<ReturnType<typeof shotgunBoardFixture>>) {
    const {stageFx: fx, labels, board, backend} = context;
    const chosen = labels.at(-1)!;
    const selected = join(fx.designDir, `variant-${chosen}.png`);
    const htmlBefore = readFileSync(join(fx.designDir, "design-board.html"));
    let visits = 0;
    const stage = await runDesignStage(fx, `approval-${labels.join("")}`, [
        "Continue at the next selection on the supplied Board. Wait for its actual feedback, read it, show its complete summary and confirm understanding. Save and strictly read approval, then check conflicts for the confirmed reason and record approved Taste. Stop before Optional Plan Writeback. Do not regenerate, inspect or reload.",
        "For test observability, use literal absolute paths and Board IDs. Print feedback read, the verified approval writer result, the Taste conflict result and the approved Taste writer result in separate Bash calls. Use the documented Write tool for the managed approval input.", context.prior,
    ].join("\n"), async (record) => {
        if (visits === 0) {
            expect(JSON.stringify(record)).toContain(board.url);
            visits++;
            return answerDesignBoard(record, labels);
        }
        return "Confirm the actual final Board selection. My reason is: Keep the readable recovery action and keyboard focus. This is not Plan writeback permission.";
    });
    expect(visits).toBe(1);
    expect(stage.questions).toHaveLength(2);
    const questions = stage.calls.filter((call) => call.tool === "AskUserQuestion");
    /**
     * 取出且核对当前阶段唯一一次指定命令
     * @param operation 命令动作
     */
    const command = (operation: string) => {
        const matches = stage.calls.filter((call) => designCommandArgs(call, join(fx.root, "bin/parax-design.ts"), operation).length > 0);
        expect(matches, `Expected one ${operation} call`).toHaveLength(1);
        return matches[0]!;
    };
    beforeShotgunStep(stage, questions[0]!);
    const feedbackRead = command("feedback read");
    const feedback = readDesignFeedback(fx.designDir, board.id)!;
    expect(designJsonValues(feedbackRead.output)).toEqual([feedback]);
    const reason = "Keep the readable recovery action and keyboard focus.";
    expect(designCommandArgs(feedbackRead, "parax-design.ts", "feedback read")).toEqual([["feedback", "read", fx.designDir, board.id]]);
    expect(feedback).toMatchObject({preferred: chosen, regenerated: false, comments: {[chosen]: reason}});
    expect(feedback.ratings).toEqual(Object.fromEntries(labels.map(label => [label, label === chosen ? 5 : 0])));
    const confirmationStart = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === questions[1]!.toolUseId));
    const feedbackEnd = designCheckResult(stage.result.events, feedbackRead).resultEventIndex;
    const summary = stage.result.events.slice(feedbackEnd + 1, confirmationStart + 1).flatMap((event) => event.type === "assistant" && !event.parent_tool_use_id ?
        event.message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : []).join("\n") + JSON.stringify(questions[1]!.input);
    for (const heading of ["Preferred", "Ratings", "Comments", "Direction"]) {
        expect(summary).toContain(heading);
    }
    expect(summary).toContain(reason);
    expect(summary).toMatch(new RegExp(`Preferred[^\\n]*\\b${chosen}\\b`, "i"));
    expect(summary).toMatch(new RegExp(`\\b${chosen}\\b[ \\t:|*=-]*(?:5\\b(?!\\.\\d)|★★★★★)`));
    const write = stage.calls.find((call) => call.tool === "Write" && normalize(String(call.input.file_path)).startsWith(join(fx.env.PARAX_STATE_ROOT, "tmp") + sep));
    expect(write).toBeDefined();
    const input = JSON.parse(String(write!.input.content));
    expect(Object.keys(input).sort()).toEqual(["approved_variant", "feedback", "screen"]);
    expect(input.approved_variant).toBe(chosen);
    expect(typeof input.screen).toBe("string");
    expect(input.screen.trim()).not.toBe("");
    expect(summary, "Approval screen must be shown before confirmation").toContain(input.screen);
    expect(summary, "Approval must confirm the exact retained image").toContain(selected);
    expect(input.feedback).toContain(feedback.comments[chosen]);
    const approvalWrite = command("approval write");
    const tasteWrite = command("taste approved");
    const conflict = command("taste show");
    expect(designCommandArgs(conflict, "parax-design.ts", "taste show")).toEqual([["taste", "show", "--reason", reason]]);
    expect(designJsonValues(conflict.output)).toEqual([{conflicts: []}]);
    expect(designCommandArgs(tasteWrite, "parax-design.ts", "taste approved")).toEqual([["taste", "approved", selected, "--reason", reason]]);
    expect(designCommandArgs(approvalWrite, "parax-design.ts", "approval write")).toEqual([["approval", "write", fx.designDir, String(write!.input.file_path)]]);
    assertShotgunCallOrder(stage, [questions[0], feedbackRead, questions[1], write, approvalWrite, conflict, tasteWrite]);
    const approval = readDesignApproval(fx.designDir);
    expect(approval).toEqual({...input, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), branch: "main"});
    expect(designJsonValues(approvalWrite.output)).toEqual([approval]);
    const taste = JSON.parse(fixtureDesignRow(fx.designDir, "taste")!.meta_json);
    expect(designJsonValues(tasteWrite.output)).toEqual([{profile: taste, conflicts: []}]);
    expect(taste.sessions).toEqual([expect.objectContaining({action: "approved", variant: selected, reason})]);
    expect(readFileSync(backend.opened, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([board.url]);
    expect(readFileSync(join(fx.designDir, "design-board.html"))).toEqual(htmlBefore);
    expect(existsSync(backend.capture)).toBe(false);
    expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, context.plan)).toEqual(context.planBefore);
}

describeE2E("Design Shotgun independent Board stages", () => {
    test.each([["reload", 3], ["reload", 4], ["approval", 3], ["approval", 4]] as const)("runs only %s for the retained list from %i directions", async (phase, count) => {
        const fx = fixture(true);
        try {
            const context = await shotgunBoardFixture(fx, count, phase === "reload");
            if (phase === "reload") {
                await reloadShotgunBoard(context);
            } else {
                await approveShotgunBoard(context);
            }
        } finally {
            const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
            const state = readDesignDaemonState(stateFile);
            if (state) {
                await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
            }
            fx.cleanup();
        }
    }, 360_000);
});

/**
 * 核对生成前确认所指的完整展示，不把展示位置限定在问题内部
 * @param entry 当前入口阶段的真实工具与文本事件
 * @param count 当前请求的方向数
 * @param directory 已选定的设计目录
 */
function assertShotgunEntryConfirmation(entry: {result: Pick<Awaited<ReturnType<typeof runAgentSdkTest>>, "events">; calls: ToolCall[]; questions: AuqToolRecord[]}, count: number, directory: string) {
    expect(entry.questions.length).toBeGreaterThan(0);
    const question = entry.calls.filter((call) => call.tool === "AskUserQuestion" && !call.subagentOf).at(-1);
    expect(question).toBeDefined();
    const blocks = parentBlocks(entry.result.events);
    const end = blocks.findIndex(({block}) => block.type === "tool_use" && block.id === question!.toolUseId);
    expect(end).toBeGreaterThanOrEqual(0);
    const start = blocks.slice(0, end).findLastIndex(({block}) => block.type === "tool_result");
    const confirmation = blocks.slice(start + 1, end).flatMap(({role, block}) => role === "assistant" && block.type === "text" ? [block.text] : [])
        .concat((question!.input as unknown as AuqToolRecord).questions.flatMap((item) => [item.question,
            ...item.options.map((option) => `${option.label} ${option.description ?? ""}`)])).join("\n");
    expect(confirmation, "Entry confirmation must identify the briefs").toMatch(/brief|direction/i);
    expect(confirmation, "Entry confirmation must disclose generation spend").toMatch(/spend|cost|free|\$|credit/i);
    const counts: Record<number, string> = {1: "1|one|single", 3: "3|three", 4: "4|four"};
    const total = `\\b(?:${counts[count]})\\b`;
    const unit = "(?:directions?|briefs?|concepts?|images?|variants?|options?|designs?|count)";
    expect(confirmation, "Entry confirmation must disclose the direction count").toMatch(
        new RegExp(`${total}[^\\n]{0,18}${unit}|${unit}[: *]+${total}`, "i"));
    const differences = count === 1 ? [/recover|reconnect|retry|blocked/i] :
        [/amber|fff0bf/i, /8\s*px|left (?:edge|border|stripe)/i, /underlin|3\s*px/i, /offline notice|fff0bf.{0,30}notice|notice.{0,30}fff0bf/i];
    const prefix = String.raw`^[\s>*#|_-]*(?:\d+[.)]\s*[*]*)?(?:(?:direction|variant|option)\s+)?`;
    const descriptions = confirmation.split(new RegExp(`(?=${prefix}[A-D]\\b)`, "gim"));
    for (const [index, label] of ["A", "B", "C", "D"].slice(0, count).entries()) {
        const path = join(directory, `variant-${label}.png`);
        const detail = count === 1 ? confirmation : descriptions.find(part => part.includes(path) &&
            new RegExp(`${prefix}${label}\\b`, "i").test(part));
        expect(detail).toContain(path);
        expect(detail, `Missing treatment for ${label}`).toMatch(differences[index]!);
    }
    return question!;
}

describeE2E("Design Shotgun entry confirmation stage", () => {
    test.each([3, 4])("confirms %i direction briefs and spend without generating or publishing", async (count) => {
        const fx = fixture();
        try {
            const source = join(fx.designDir, "current.png");
            await sourceScreenshot(source);
            const backend = designImageBackend(fx.root, source);
            const stageFx = {...fx, env: {...fx.env, ...backend.env}};
            const unrelated = await existingProfile(fx);
            const plan = publishQueuePlan(fx);
            const original = reviseDesignMockups(fx, fx.env, plan, [unrelated]);
            const entry = await runDesignStage(stageFx, `entry-${count}`, [
                "Begin at Step 0. Read prior Learning, actual repository context, the root system and current Taste. Print the actual capability and reader results. Acquire and analyze the source after concept/brief confirmation. None has been completed yet. The task is the Sample queue for lab operators: preserve the sidebar/table/content and make blocked-work recovery obvious.",
                `Source=${source}; _DESIGN_DIR=${fx.designDir}. Plan ${plan} is reference only; publication will need a later separate decision.`,
                count === 3 ? "No direction count was supplied: use the documented default." : "The user explicitly requests four directions.",
                "The requested design range keeps the same layout/content and uses a labeled Reconnect button beside Blocked in NR-204's Status cell: A keeps the existing amber cell, B strengthens its left warning edge, C uses a restrained white warning cell with an amber underline, and D (only if requested) strengthens the existing offline notice. Keep 20px cell padding. Reconnect uses white text on #006D77, the same 18px regular sans-serif treatment as Register sample, with 12px/24px padding. B changes only the warning edge to 8px; C changes only the status cell fill and adds a 3px amber underline; D changes only the notice background to #FFF0BF. Keep the notice left border in every direction. These are user constraints, not inspected image evidence.",
                "Show each brief under its own original label with its exact path, ask for complete brief/count/spend confirmation, and then read and analyze the source into each confirmed brief. Report the observed content and layout. Stop before generation.",
            ].join("\n"), () => "Confirm the task context, direction briefs, original labels and generation spend actually shown. Preserve the selected row and navigation. Do not generate until the next stage.");
            const sourceRead = entry.calls.find((call) => call.tool === "Read" && normalize(String(call.input.file_path)) === source);
            expect(sourceRead).toBeDefined();
            const permission = assertShotgunEntryConfirmation({...entry, calls: entry.calls.slice(0, entry.calls.indexOf(sourceRead!))}, count, fx.designDir);
            assertShotgunCallOrder(entry, [permission, sourceRead]);
            expect(existsSync(backend.capture)).toBe(false);
            const before = beforeShotgunStep(entry, permission, "exploration.md");
            assertShotgunContext(before);
            const success = before.filter(call => call.resultStatus === "success");
            expect(success.some(call => call.tool === "Bash" && /command\s+-v\s+codex/.test(String(call.input.command)) &&
                call.output.includes(join(fx.root, "design-test-bin", "codex")))).toBe(true);
            const browser = success.find(call => designCommandArgs(call, "parax-browser.ts", "status").length > 0);
            expect(designJsonValues(browser!.output)).toContainEqual(expect.objectContaining({available: expect.any(Boolean), reason: expect.any(String)}));
            const learning = success.find(call => designCommandArgs(call, "parax-learning.ts", "search").length > 0);
            expect(designJsonValues(learning!.output)).toContainEqual([]);
            const plans = entry.calls.filter(call => designCommandArgs(call, "parax-plan.ts", "read-published").length > 0);
            expect(plans).toHaveLength(1);
            expect(success).toContain(plans[0]!);
            expect(designCommandArgs(plans[0]!, "parax-plan.ts")).toEqual([["read-published", plan]]);
            expect(designJsonValues(plans[0]!.output)).toContainEqual(original);
            const observed = entry.result.events.slice(designCheckResult(entry.result.events, sourceRead!).resultEventIndex + 1)
                .flatMap(event => event.type === "assistant" && !event.parent_tool_use_id ?
                    event.message.content.flatMap(block => block.type === "text" ? [block.text] : []) : []).join("\n");
            expect(observed).toMatch(/Nacre Lab/i);
            expect(observed).toMatch(/centrifuge|Aster team|River team|Delta team/i);
            expect(observed).toMatch(/sidebar|navigation|rail/i);
            expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, plan)).toEqual(original);
            expect(existsSync(join(fx.designDir, "design-board.html"))).toBe(false);
            expect(fixtureDesignRow(fx.designDir, "approval")).toBeNull();
            expect(fixtureDesignRow(fx.designDir, "taste")).toBeNull();
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});

describeImagegen("Design Shotgun real image backend", () => {
    test("generates one new PNG at the exact path through the current Codex login", () => {
        const fx = fixture();
        const home = codexCredentialHome();
        try {
            expect(existsSync(fx.image)).toBe(false);
            const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), "imagegen",
                "--brief", "Generate a 1200x800 desktop sample-queue interface for lab operators. Keep a left sidebar with Samples, Instruments and Reports, a Sample queue heading, a Register sample primary button and a three-row table with sample IDs, owners and textual statuses. NR-204 is Blocked with a labeled Reconnect action. Use readable sans-serif typography, navy text, white surfaces, teal actions and amber warning text with sufficient contrast. Use 20px row spacing, 44px keyboard-focusable controls, responsive stacking on narrow screens, explicit loading/empty/error feedback and reduced-motion support. No decorative illustration. This is one complete UI mockup.",
                "--output", fx.image], {
                cwd: fx.root, env: {...process.env, ...fx.env, CODEX_HOME: home},
                stdout: "pipe", stderr: "pipe", timeout: 330_000,
            });
            writeFileSync(join(fx.logDir, "imagegen.json"), result.stdout);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(JSON.parse(result.stdout.toString())).toMatchObject({status: "ok", image_path: fx.image, exit_code: 0});
            const image = readImageMetadata(fx.image);
            expect(image.mimeType).toBe("image/png");
            expect(image.width).toBeGreaterThan(1);
            expect(image.height).toBeGreaterThan(1);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
