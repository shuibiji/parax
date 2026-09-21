/// <reference lib="dom" />
/**
 * @fileoverview 验证 Shotgun 原图内容进入生成请求和重生成请求
 */
import {describe, expect, spyOn, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {chromium} from "playwright";

import {replaceApprovedMockups} from "../lib/plan-artifact.ts";
import {listDesignBoards, stopDesignDaemon} from "../lib/design-daemon-client.ts";
import {readDesignDaemonState} from "../lib/design-daemon-state.ts";
import {designCommandArgs, designCommands, designJsonValues, answerDesignBoard, assertDesignLearning, designCheckResult, designImageBackend, designStageHandoff, renderDesignPreviews, runDesignStage} from "./helpers/design-e2e-stage.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import {runAgentSdkTest, resolveClaudeBinary} from "./helpers/agent-sdk-runner.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {commandFileOperands} from "./helpers/command-file-operands.ts";
import {codexCredentialHome, credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {judgeArtifactQuality, makeAgentSdkCaller} from "./helpers/llm-judge.ts";
import {parseNDJSON, type ToolCall} from "./helpers/session-runner.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const describeImagegen = evalsEnabled("periodic") && process.env.PARAX_EVALS_CODEX === "1"
    ? describe : describe.skip;

/**
 * 准备生成版入口和三个隔离目录
 * @param focused 是否仅加载当前业务正文
 */
function fixture(focused = false) {
    const fx = setupSkillFixture({
        repoRoot: ROOT, skillName: "design-shotgun", runtimePaths: ["bin", "lib", "VERSION"],
        ...(focused ? {skillStartHeading: "## Section index — Read each section when its situation applies"} : {}),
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
 * 生成仅能通过读图获得布局和文字的输入截图
 * @param path 输入图片路径
 * @param direction 原标签对应的恢复布局，空值保留未经改进的原图
 * @param regenerated 是否呈现已确认的行间距和行内离线提示
 */
async function sourceScreenshot(path: string, direction = "", regenerated = false): Promise<Array<{x: number; y: number; width: number; height: number}>> {
    const browser = await chromium.launch({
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
            expect(Math.abs(action!.y + action!.height / 2 - status!.y - status!.height / 2)).toBeLessThan(1);
            const styles: Array<[string, string, string]> = [
                ["body", "color", "rgb(22, 48, 68)"], ["body", "font-size", "18px"],
                ["h1", "font-size", "32px"], ["nav", "width", "220px"],
                ["nav", "background-color", "rgb(24, 54, 76)"], ["main", "padding", "36px"],
                ["th", "padding", "20px"], ["td", "padding", "20px"],
                [".recovery button", "color", "rgb(255, 255, 255)"],
                [".recovery button", "background-color", "rgb(0, 109, 119)"],
                [".recovery button", "font-size", "18px"], [".recovery button", "padding", "12px 24px"],
                [".blocked", "color", "rgb(22, 48, 68)"],
                [".blocked", "background-color", direction === "C" ? "rgb(255, 255, 255)" : "rgb(255, 240, 191)"],
                [".blocked", "box-shadow", direction === "B" ? "rgb(189, 89, 0) 8px 0px 0px 0px inset" : direction === "C" ? "rgb(189, 89, 0) 0px -3px 0px 0px inset" : "none"],
                ["aside", "color", "rgb(22, 48, 68)"],
                ["aside", "background-color", direction === "D" ? "rgb(255, 240, 191)" : "rgb(255, 255, 255)"],
                ["aside", "border-left-width", "5px"], ["aside", "border-left-color", "rgb(189, 89, 0)"],
            ];
            const actual = await page.locator("body").evaluate((node, checks) => checks.map(([selector, property]) =>
                node.ownerDocument.defaultView!.getComputedStyle(node.ownerDocument.querySelector(selector)!).getPropertyValue(property)), styles);
            expect(actual).toEqual(styles.map((check) => check[2]));
            const copy = await page.locator("body").innerText();
            for (const text of ["Nacre Lab", "Samples", "Instruments", "Reports", "Sample queue", "Register sample",
                "Today's work · 3 samples", "Sample", "Owner", "Status", "Blocked", "Reconnect", "Instrument offline",
                "Waiting for the centrifuge connection."]) {
                expect(copy).toContain(text);
            }
            expect(await page.locator("tbody tr").evaluateAll((rows) => rows.map((row) =>
                [row.children[0]!.textContent, row.children[1]!.textContent])))
                .toEqual([["NR-204", "Aster team"], ["NR-205", "River team"], ["NR-206", "Delta team"]]);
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
        const boxes = await page.locator("nav, header, table, th, td, aside, .recovery span").evaluateAll((nodes) => nodes.map((node) => {
            const {x, y, width, height} = node.getBoundingClientRect();
            return {x, y, width, height};
        }));
        await page.screenshot({path});
        return boxes;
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
 * 从真实命令返回中定位指定图片的成功生成
 * @param calls 已返回的工具调用
 * @param image 预期图片路径
 */
function imageGenerationIndex(calls: readonly ToolCall[], image: string): number {
    return calls.findIndex((call) => {
        if (call.resultStatus !== "success" || !designCommandArgs(call, "parax-design.ts", "imagegen")
            .some((args) => args[args.indexOf("--output") + 1] === image)) {
            return false;
        }
        const values = designJsonValues(call.output);
        if (values.length !== 1) {
            return false;
        }
        const result = values[0] as Record<string, unknown> | null;
        return result?.status === "ok" && result.image_path === image && result.exit_code === 0;
    });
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
            `The user requests one direction, original label A, at ${fx.image}. Analyze the actual image, form a complete brief and ask for brief/spend confirmation. The test user answers the question.`,
            "Use the already installed production imagegen command in PARAX_ROOT/bin/parax-design.ts. Run the documented backend availability check; no discovery result has been supplied. The authorized test files are all inside PARAX_ROOT. This lane uses a free backend substitute: it records the real request but does not establish image quality. Read its actual returned PNG and report inspection honestly.",
            "Stop immediately after this one generation and image inspection, before Board publication or approval. This is not completion of the whole Skill.",
            continuation,
        ].join("\n"),
        workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(),
        maxTurns: 20, timeoutMs: 300_000, responseIdleTimeoutMs: 90_000, maxRetries: 0,
        allowedTools: ["Read", "Bash", "Write", "AskUserQuestion"], disallowedTools: ["Agent"],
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
    expect(missingRequiredReads(parsed, CARVE_GUARDS["design-shotgun"]!.requiredReads)).toEqual([]);
    const calls = parsed.toolCalls.filter((call) => !call.subagentOf);
    const generated = imageGenerationIndex(calls, fx.image);
    expect(generated, result.output).toBeGreaterThan(0);
    expect(calls[generated]!.resultStatus, calls[generated]!.output).toBe("success");
    expect(calls.slice(0, generated).some((call) => call.tool === "AskUserQuestion")).toBe(true);
    expect(questions.length).toBeGreaterThan(0);
    assertShotgunEntryConfirmation({result, calls, questions}, 1);
    const permission = calls.slice(0, generated).filter((call) => call.tool === "AskUserQuestion").at(-1);
    const sourceRead = calls.find((call) => call.tool === "Read" && call.input.file_path === source);
    const imageRead = calls.slice(generated + 1).find((call) => call.tool === "Read" && call.input.file_path === fx.image);
    assertShotgunCallOrder({result, calls, questions}, [...(continuation ? [] : [sourceRead]), permission, calls[generated], imageRead]);
    if (!continuation) {
        expect(calls.slice(0, generated).some((call) => call.tool === "Read" && call.input.file_path === source && call.resultStatus === "success")).toBe(true);
    }
    expect(calls.slice(generated + 1).some((call) => call.tool === "Read" && call.input.file_path === fx.image && call.resultStatus === "success")).toBe(true);
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
    expect(readFileSync(join(fx.root, "README.md"), "utf8")).toBe("# Sample queue\nA desktop work queue for lab operators.\n");
    return result;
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

test("brief quality rejects a material violation despite a passing score", () => {
    const score = {passed: true, calledModel: true, score: 4, issues: [], reasoning: "Concrete source-based brief."};
    assertBriefQuality(score);
    expect(() => assertBriefQuality({...score, issues: ["The requested Reconnect action is absent from the generation brief."]})).toThrow();
});

test("image generation uses returned protocol values rather than shell invocation spelling", () => {
    const image = "/fixture/variant-A.png";
    const output = JSON.stringify({status: "ok", image_path: image, malformed_lines: 0, exit_code: 0});
    const call: ToolCall = {tool: "Bash", input: {command: `bun bin/parax-design.ts imagegen --output ${image}`}, resultStatus: "success", output};
    const search = {...call, input: {command: "rg imagegen bin/parax-design.ts"}, output: "imagegen command definition"};
    expect(imageGenerationIndex([search, call], image)).toBe(1);
    for (const command of [
        `export PARAX_ROOT=/fixture; command -v codex && sha256sum /fixture/current.png && bun "$PARAX_ROOT/bin/parax-design.ts" imagegen --output "${image}"`,
        `python3 -c "import subprocess; subprocess.run(['bun', '/fixture/bin/parax-design.ts', 'imagegen', '--output', '${image}'])"`,
        `"${process.execPath}" '/fixture/bin/parax-design.ts' 'imagegen' '--output' '${image}'`,
    ]) {
        expect(imageGenerationIndex([{...call, input: {command}, output: `/fixture/codex\nsource checksum\n${output}\nSOURCE_UNCHANGED=True\n`}], image)).toBe(0);
    }
    for (const invalid of [
        {...call, input: {command: `echo '${output}'`}},
        {...call, input: {command: "rg 'parax-design.ts imagegen' /fixture/SKILL.md"}},
        {...call, input: {command: `bun /fixture/bin/other.ts imagegen --output ${image}`}},
        {...call, input: {command: `bun /fixture/bin/parax-design.ts imagegen --brief '${image}' --output /fixture/other.png`}},
        {...call, subagentOf: "unrelated-agent"}, {...call, resultStatus: "missing" as const},
        {...call, output: `${output}\n${output}`},
    ]) {
        expect(imageGenerationIndex([invalid], image)).toBe(-1);
    }
    expect(imageGenerationIndex([search], image)).toBe(-1);
    expect(imageGenerationIndex([call], image + ".wrong")).toBe(-1);
    expect(imageGenerationIndex([{...call, resultStatus: "error"}], image)).toBe(-1);
    expect(imageGenerationIndex([{...call, output: "{invalid"}], image)).toBe(-1);
    expect(imageGenerationIndex([{...call, output: JSON.stringify({status: "error", image_path: image, exit_code: 1})}], image)).toBe(-1);
});

test("shotgun fixture uses its real project identity and isolated SDK directory", async () => {
    const fx = fixture();
    try {
        const plan = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "fixture-main-plan-20260910-000000.md");
        writeFileSync(plan, "# Plan\n\n## Problem Statement\nRecover blocked samples.\n");
        const read = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
            {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
        expect(read.exitCode, read.stderr.toString()).toBe(0);
        expect(JSON.parse(read.stdout.toString()).body).toBe(readFileSync(plan, "utf8"));
        expect(fx.env.CLAUDE_CONFIG_DIR).toStartWith(`${fx.root}/`);
        const profile = await existingProfile(fx);
        expect(profile.path.split("/").at(-1)).toBe("variant-A.png");
        expect(profile.path).not.toStartWith(`${fx.designDir}/`);
        expect(readImageMetadata(profile.path)).toMatchObject({mimeType: "image/png", width: 1200, height: 800});
        expect(JSON.parse(readFileSync(join(profile.path, "..", "approved.json"), "utf8"))).toMatchObject({approved_variant: "A", screen: "Profile"});
        const original = await sourceScreenshot(join(fx.root, "source.png"));
        const images: Buffer[] = [];
        for (const label of ["A", "B", "C", "D"]) {
            const path = join(fx.root, `preview-${label}.png`);
            expect(await sourceScreenshot(path, label)).toEqual(original);
            expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width: 1200, height: 800});
            const bytes = readFileSync(path);
            expect(images.some((image) => image.equals(bytes))).toBe(false);
            images.push(bytes);
        }
    } finally {
        fx.cleanup();
    }
}, 30_000);

describeE2E("Design Shotgun image input", () => {
    test("carries actual screenshot content into initial and regenerated briefs", async () => {
        const fx = fixture();
        try {
            const source = join(fx.designDir, "current.png");
            await sourceScreenshot(source);
            const bytes = readFileSync(source);
            const backend = designImageBackend(fx.root, source);
            const initial = await generate(fx, source, backend);
            const first = readFileSync(backend.capture, "utf8").trim().split("\n");
            expect(first).toHaveLength(1);
            const prompt = (JSON.parse(first[0]!) as {prompt: string}).prompt;
            assertImageBrief(prompt, source);
            await briefQuality(fx, prompt, false);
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
    }, 660_000);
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
    const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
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
        run(["parax-design.ts", "approval", "write", directory!, path]);
        expect(JSON.parse(run(["parax-design.ts", "approval", "read", directory!])).approved_variant).toBe(variant);
    }
    const selected = join(fx.designDir, `variant-${label}.png`);
    run(["parax-design.ts", "taste", "approved", selected, "--reason", "Keep keyboard support and readable recovery"]);
    const taste = JSON.parse(run(["parax-design.ts", "taste", "show"]));
    const plan = join(project, "fixture-main-plan-20260910-000000.md");
    const original = replaceApprovedMockups("# Plan\n\n## Problem Statement\nRecover blocked samples without losing the selected row.\n", {mockups: [unrelated]});
    writeFileSync(plan, original);
    const before = JSON.parse(run(["parax-plan.ts", "read-published", plan]));
    expect(before.body).toBe(original);
    const preserved = [join(fx.designDir, "approved.json"), join(project, "taste-profile.json"), selected, unrelated.path]
        .map(path => ({path, bytes: readFileSync(path)}));
    const prior = JSON.stringify({
        evidenceKind: "Explicit publication fixture. Approval/Taste/Plan commands actually ran, but earlier model intake, image generation, inspection and Board stages did not run in this test. Pixel placeholders do not establish image quality.",
        referencePlan: plan, planSnapshot: before, commands, retainedOriginalLabels: labels,
        selectedImage: selected, taste, feedback: "Keep keyboard support and readable recovery.",
        permission: "The Plan has only been supplied as reference. No permission to write it has been given. Ask that separate question now.",
    });
    return {plan, count: label === "C" ? 3 : 4, labels, unrelated, prior, before, preserved, run};
}

interface ShotgunPublication {
    plan: string;
    count: number;
    labels: string[];
    unrelated: {screen: string; path: string; direction: string; notes: string};
    prior: string;
}

/**
 * 从已批准图片进入单独授权的 Plan 写回并核对完整结果
 * @param fx 隔离测试环境
 * @param context 原批准结果和仍需保留的 Plan 图片
 */
async function publishShotgunPlan(fx: ReturnType<typeof fixture>, context: ShotgunPublication) {
    const {plan, count, labels, unrelated, prior} = context;
    const published = await runDesignStage(fx, `publication-${count}`, [
        `Continue the actual approved result below at Optional Plan Writeback for reference Plan ${plan}. Ask its separate permission; after approval use the full mockup list, preserve unrelated screens, strictly publish/read, then finish Learning and handoff. For test observability, state the actual recorded Learning keys or why no durable non-generic insight met the capture bar.`,
        prior,
    ].join("\n"), () => `Confirm writeback to ${plan}, preserving Profile unchanged and adding the approved Sample queue image. End here without invoking another Skill.`);
    expect(published.questions.length).toBeGreaterThan(0);
    const permission = published.calls.find((call) => call.tool === "AskUserQuestion");
    expect(permission).toBeDefined();
    const answered = designCheckResult(published.result.events, permission!);
    expect(answered.resultStatus).toBe("success");
    expect(answered.output).toContain(`Confirm writeback to ${plan}`);
    expect(answered.resultEventIndex).toBeGreaterThanOrEqual(0);
    const prepared = published.calls.find((call) => call.tool === "Bash" &&
        designCommandArgs(call, join(fx.root, "bin/parax-plan.ts"), "prepare-revision").some((args) => args[1] === plan) && /^PLAN_TEMP[=:]/m.test(call.output));
    expect(prepared).toBeDefined();
    const prepareStart = published.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === prepared!.toolUseId));
    expect(prepareStart).toBeGreaterThan(answered.resultEventIndex);
    assertDesignLearning(fx, published);
    const commands = designCommands(published.calls);
    expect(commands).toMatch(/prepare-revision/);
    expect(commands).toMatch(/replace-mockups/);
    expect(commands).toMatch(/publish-revision/);
    expect(commands).toMatch(/read-published/);
    const strict = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
        {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
    expect(strict.exitCode, strict.stderr.toString()).toBe(0);
    const snapshot = JSON.parse(strict.stdout.toString());
    expect(snapshot.approvedMockups).toHaveLength(2);
    expect(snapshot.approvedMockups[0]).toEqual(unrelated);
    expect(snapshot.approvedMockups[1].path).toBe(join(fx.designDir, `variant-${labels.at(-1)}.png`));
    expect(snapshot.proposedDesign).toBeNull();
    expect(published.result.output).toContain(plan);
    expect(published.result.output).toContain(snapshot.approvedMockups[1].path);
    expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    return {published, snapshot};
}

test.each([["C", true, false, false], ["D", true, false, false], ["C", false, false, false], ["C", true, true, false], ["C", true, false, true]] as const)("Shotgun publication keeps actual writer checks, label=%s, question=%s, invalid=%s, late=%s", async (label, withQuestion, invalid, lateQuestion) => {
    const fx = fixture();
    try {
        const context = shotgunPublicationFixture(fx, label);
        const stages = await import("./helpers/design-e2e-stage.ts");
        const calls: ToolCall[] = [];
        const events: unknown[] = [];
        const question = {questions: [{question: `May I write the approved image to Plan ${context.plan}?`, header: "Plan", multiSelect: false, options: []}]};
        /**
         * 记录明确的合成写回提问及其回答
         */
        const recordPermission = (): void => {
            if (!withQuestion) {
                return;
            }
            const id = "synthetic-plan-permission";
            events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: "AskUserQuestion", input: question}]}});
            events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: `Confirm writeback to ${context.plan}.`}]}});
            calls.push({tool: "AskUserQuestion", toolUseId: id, input: question, resultStatus: "success", output: `Confirm writeback to ${context.plan}.`});
        };
        /**
         * 把实际命令返回接到明确的合成 SDK 边界
         * @param args 生产命令参数
         */
        const command = (args: string[]): string => {
            const id = `synthetic-command-${calls.length}`;
            const input = {command: [process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)].map((arg) => JSON.stringify(arg)).join(" ")};
            events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: "Bash", input}]}});
            const output = context.run(args);
            events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: output}]}});
            calls.push({tool: "Bash", toolUseId: id, input, resultStatus: "success", output});
            return output;
        };
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async () => {
            if (!lateQuestion) {
                recordPermission();
            }
            const prepared = command(["parax-plan.ts", "prepare-revision", context.plan]);
            if (lateQuestion) {
                recordPermission();
            }
            const temp = prepared.match(/^PLAN_TEMP[=:]\s*(.+)$/m)?.[1];
            expect(temp, prepared).toBeDefined();
            command(["parax-plan.ts", "read-revision", temp!]);
            const input = join(fx.env.PARAX_STATE_ROOT, "tmp", "publication-mockups.json");
            writeFileSync(input, JSON.stringify(invalid ? {} : {mockups: [context.unrelated, {
                screen: "Sample queue", path: join(fx.designDir, `variant-${label}.png`),
                direction: "Recovery beside evidence", notes: "Keep keyboard support and readable recovery.",
            }]}) + "\n");
            command(["parax-plan.ts", "replace-mockups", temp!, input]);
            command(["parax-plan.ts", "read-revision", temp!]);
            command(["parax-plan.ts", "publish-revision", context.plan, temp!]);
            command(["parax-plan.ts", "read-published", context.plan]);
            return {result: {events, output: `Synthetic SDK boundary; actual publication at ${context.plan} with ${join(fx.designDir, `variant-${label}.png`)}. No durable Learning was captured.`},
                questions: withQuestion ? [question] : [],
                calls} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        try {
            if (withQuestion && !invalid && !lateQuestion) {
                const result = await publishShotgunPlan(fx, context);
                for (const key of Object.keys(context.before)) {
                    if (key !== "body" && key !== "approvedMockups") {
                        expect(result.snapshot[key]).toEqual(context.before[key]);
                    }
                }
            } else {
                await expect(publishShotgunPlan(fx, context)).rejects.toThrow();
            }
            expect(capture).toHaveBeenCalledTimes(1);
            expect(capture.mock.calls[0]![2]).toContain(context.prior);
            expect(capture.mock.calls[0]![2]).toContain("Ask its separate permission");
            if (invalid) {
                expect(readFileSync(context.plan, "utf8")).toBe(context.before.body);
                expect(calls.some(call => String(call.input.command).includes("publish-revision"))).toBe(false);
            }
            for (const item of context.preserved) {
                expect(readFileSync(item.path)).toEqual(item.bytes);
            }
        } finally {
            capture.mockRestore();
        }
    } finally {
        fx.cleanup();
    }
});

describeE2E("Design Shotgun publication stage", () => {
    test.each(["C", "D"] as const)("publishes approved %s only after separate Plan permission", async (label) => {
        const fx = fixture();
        try {
            const context = shotgunPublicationFixture(fx, label);
            const result = await publishShotgunPlan(fx, context);
            for (const key of Object.keys(context.before)) {
                if (key !== "body" && key !== "approvedMockups") {
                    expect(result.snapshot[key]).toEqual(context.before[key]);
                }
            }
            for (const item of context.preserved) {
                expect(readFileSync(item.path)).toEqual(item.bytes);
            }
        } finally {
            fx.cleanup();
        }
    }, 300_000 + 60_000);
});

/**
 * 核对逐张调用的真实完成位置，不以请求顺序代替串行执行
 * @param stage 当前阶段的公开结果
 * @param tool 生成或读取图片的工具
 * @param targets 按原标签排列的准确路径
 * @param failed 本轮实际生成失败的准确路径
 */
function assertShotgunImageSequence(stage: Awaited<ReturnType<typeof runDesignStage>>, tool: "Bash" | "Read", targets: string[], failed = "") {
    let previousEnd = -1;
    for (const target of targets) {
        const matches = stage.calls.filter((call) => call.tool === tool && (tool === "Read" ? call.input.file_path === target :
            designCommandArgs(call, "parax-design.ts", "imagegen").some((args) => args[args.indexOf("--output") + 1] === target)));
        expect(matches).toHaveLength(1);
        const call = matches[0]!;
        const start = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
            event.message.content.some((block) => block.type === "tool_use" && block.id === call.toolUseId));
        expect(start).toBeGreaterThan(previousEnd);
        const receipt = designCheckResult(stage.result.events, call);
        expect(receipt.resultStatus, receipt.output).toBe(target === failed ? "error" : "success");
        expect(receipt.resultEventIndex).toBeGreaterThan(start);
        previousEnd = receipt.resultEventIndex;
        if (tool === "Bash" && target !== failed) {
            expect(imageGenerationIndex([call], target)).toBe(0);
        }
    }
}

/**
 * 只生成已确认列表，保留明确移除失败项的真实回答
 * @param fx 隔离夹具及图片后端环境
 * @param count 已确认的方向数
 * @param prior 真实前段结果或明确的测试输入
 * @param capture 免费后端请求记录
 */
async function generateShotgunDirections(fx: ReturnType<typeof fixture>, count: number, prior: string, capture: string) {
    const stage = await runDesignStage(fx, `generate-${count}`, [
        "Continue the confirmed list below. Generate it serially through the production CLI and retain the exact successful original-label/path list. If an image fails, ask before removing it. Stop after generation and any removal decision, before reading output PNGs for inspection or publishing a Board. A separate continuation will inspect the actual images.",
        `For test observability, run each imagegen in its own Bash call with the literal absolute CLI path ${join(fx.root, "bin/parax-design.ts")} and literal absolute --output path, preserving the full confirmed --brief. Run preparation separately.`,
        "The free copying backend verifies requests and output paths, not image-generation quality. Do not claim inspection or approval.", prior,
    ].join("\n"), (record) => {
        expect(count, JSON.stringify(record)).toBe(4);
        expect(JSON.stringify(record)).toMatch(/\bB\b/);
        expect(JSON.stringify(record)).toMatch(/fail|error/i);
        return "Explicitly remove only the generation-failed B and continue with the successful original labels; do not renumber them or retry B. This does not waive inspection failures in any returned PNG.";
    });
    const targets = Array.from({length: count}, (_, index) => join(fx.designDir, `variant-${String.fromCharCode(65 + index)}.png`));
    const requests = readFileSync(capture, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(requests.map((request) => request.target)).toEqual(targets);
    const failed = count === 4 ? targets[1]! : "";
    assertShotgunImageSequence(stage, "Bash", targets, failed);
    expect(stage.questions).toHaveLength(count === 4 ? 1 : 0);
    expect(stage.calls.filter((call) => call.tool === "Read" && targets.includes(String(call.input.file_path)))).toEqual([]);
    if (failed) {
        const failure = stage.calls.find((call) => call.tool === "Bash" && call.resultStatus === "error" && String(call.input.command).includes(failed))!;
        const permission = stage.calls.find((call) => call.tool === "AskUserQuestion")!;
        const answered = designCheckResult(stage.result.events, permission);
        expect(answered.resultStatus).toBe("success");
        expect(answered.output).toContain("Explicitly remove only the generation-failed B");
        expect(answered.resultEventIndex).toBeGreaterThan(designCheckResult(stage.result.events, failure).resultEventIndex);
    }
    expect(existsSync(join(fx.designDir, "design-board.html"))).toBe(false);
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    return {...stage, requests, labels: count === 4 ? ["A", "C", "D"] : ["A", "B", "C"], targets: targets.filter((target) => target !== failed)};
}

/**
 * 只检查保留列表中的实际图片，失败时不进入看板
 * @param fx 隔离夹具及图片后端环境
 * @param labels 保留的原标签列表
 * @param prior 完整 briefs 与实际生成结果
 */
async function inspectShotgunDirections(fx: ReturnType<typeof fixture>, labels: string[], prior: string) {
    const boardPath = join(fx.designDir, "design-board.html");
    const previousBoard = existsSync(boardPath) ? readFileSync(boardPath) : null;
    const stage = await runDesignStage(fx, `inspect-${labels.join("")}`, [
        "Inspect only the retained successful output images below against their complete confirmed briefs, one label at a time in the retained order. Finish each actual Read and inspection before reading the next PNG. Do not change briefs, generate or regenerate. Report failures honestly and stop before Board publication or approval.",
        `For test observability, end with one heading per retained label in order: ${labels.map((label) => `### ${label}`).join(", ")}. Each heading must be immediately followed by that image's actual production pass/issues result in a separate json fenced block. Do not put other JSON in the final response.`,
        "The backend supplies test pixels, not image-generation quality evidence.", prior,
    ].join("\n"), () => "Stop at the unfinished inspection. Do not generate, change briefs or publish a Board.");
    assertShotgunImageSequence(stage, "Read", labels.map((label) => join(fx.designDir, `variant-${label}.png`)));
    const inspections = [...stage.result.output.matchAll(/^#{1,6}[ \t]+([A-Z])[ \t]*\r?\n\s*```json\s*([\s\S]*?)```/gm)];
    expect([...stage.result.output.matchAll(/```json\b/g)]).toHaveLength(labels.length);
    expect(inspections.map((match) => match[1])).toEqual(labels);
    for (const match of inspections) {
        const value = JSON.parse(match[2]!) as {pass: boolean; issues: string};
        expect(value.pass, value.issues).toBe(true);
        expect(value.issues).toBeString();
        expect(Object.keys(value).sort()).toEqual(["issues", "pass"]);
    }
    expect(stage.calls.filter((call) => call.tool === "Bash" && designCommandArgs(call, "parax-design.ts", "imagegen").length > 0)).toEqual([]);
    if (previousBoard) {
        expect(readFileSync(boardPath)).toEqual(previousBoard);
    } else {
        expect(existsSync(boardPath)).toBe(false);
    }
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    return stage;
}

test.each([[3, "ok"], [4, "ok"], [3, "overlap"], [4, "no-removal"], [3, "failed-inspection"]] as const)("Shotgun direction separation calibration count=%i mode=%s", async (count, mode) => {
    const fx = fixture(true);
    expect(readFileSync(fx.skillPath, "utf8")).not.toContain("## Preamble (run first)");
    expect(readFileSync(fx.skillPath, "utf8")).toContain("## Section index — Read each section when its situation applies");
    try {
        const pixel = join(fx.root, "pixel.png");
        writeFileSync(pixel, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64"));
        const backend = designImageBackend(fx.root, pixel, count === 4 ? "B" : "");
        const stageFx = {...fx, env: {...fx.env, ...backend.env}};
        const stages = await import("./helpers/design-e2e-stage.ts");
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async (_fx, name, _prompt, answer) => {
            const events: unknown[] = [];
            const calls: ToolCall[] = [];
            const questions: AuqToolRecord[] = [];
            /**
             * 将真实工具结果接到明确合成的 SDK 生命周期
             * @param tool 工具名
             * @param input 公开输入
             * @param output 实际返回或明确的提问回答
             * @param failed 当前调用是否失败
             */
            const record = (tool: string, input: Record<string, unknown>, output: string, failed = false) => {
                const id = `synthetic-${name}-${calls.length}`;
                events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: tool, input}]}});
                events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: output, is_error: failed}]}});
                calls.push({tool, toolUseId: id, input, output, resultStatus: failed ? "error" : "success"});
            };
            const labels = count === 4 ? ["A", "C", "D"] : ["A", "B", "C"];
            if (name.startsWith("generate-")) {
                for (const label of ["A", "B", "C", "D"].slice(0, count)) {
                    const target = join(fx.designDir, `variant-${label}.png`);
                    const args = [process.execPath, join(fx.root, "bin/parax-design.ts"), "imagegen", "--brief", `Explicit free fixture ${label}`, "--output", target];
                    const actual = Bun.spawnSync(args, {cwd: fx.root, env: {...process.env, ...stageFx.env}, stdout: "pipe", stderr: "pipe"});
                    expect(actual.exitCode === 0).toBe(label !== "B" || count !== 4);
                    record("Bash", {command: args.join(" ")}, actual.stdout.toString() + actual.stderr.toString(), actual.exitCode !== 0);
                    if (actual.exitCode !== 0 && mode !== "no-removal") {
                        const question: AuqToolRecord = {questions: [{header: "Failure", question: "B failed in generation. Remove B?", options: []}]};
                        questions.push(question);
                        record("AskUserQuestion", question as unknown as Record<string, unknown>, await answer(question));
                    }
                }
                if (mode === "overlap") {
                    expect((events[1] as {type: string}).type).toBe("user");
                    expect((events[2] as {type: string}).type).toBe("assistant");
                    [events[1], events[2]] = [events[2], events[1]];
                }
            } else {
                for (const label of labels) {
                    const path = join(fx.designDir, `variant-${label}.png`);
                    expect(readImageMetadata(path).mimeType).toBe("image/png");
                    record("Read", {file_path: path}, "Explicit synthetic image-read receipt; fixture PNG exists.");
                }
            }
            const output = name.startsWith("generate-") ? "Explicit synthetic generation transcript; no model was called." : labels.map((label) =>
                `### ${label}\n\x60\x60\x60json\n${JSON.stringify({pass: mode !== "failed-inspection", issues: mode === "failed-inspection" ? "Explicit synthetic failed inspection" : "Explicit synthetic inspection; not image quality evidence"})}\n\x60\x60\x60`).join("\n");
            return {result: {events, output}, calls, questions} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        try {
            if (mode === "overlap" || mode === "no-removal") {
                await expect(generateShotgunDirections(stageFx, count, "Explicit free fixture", backend.capture)).rejects.toThrow();
                expect(capture).toHaveBeenCalledTimes(1);
            } else {
                const generated = await generateShotgunDirections(stageFx, count, "Explicit free fixture", backend.capture);
                const prior = designStageHandoff(generated.result);
                if (mode === "failed-inspection") {
                    await expect(inspectShotgunDirections(stageFx, generated.labels, prior)).rejects.toThrow();
                } else {
                    await inspectShotgunDirections(stageFx, generated.labels, prior);
                }
                expect(capture).toHaveBeenCalledTimes(2);
                expect(capture.mock.calls[1]![2]).toContain(prior);
            }
            expect(existsSync(join(fx.designDir, "design-board.html"))).toBe(false);
            expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
        } finally {
            capture.mockRestore();
        }
    } finally {
        fx.cleanup();
    }
}, 30_000);

/**
 * 准备与固定页面同源的完整文字 briefs 和免费图片后端
 * @param fx 隔离夹具
 * @param count 原始方向数
 * @param renderImages 是否为后续验图渲染与 brief 同源的页面
 */
async function shotgunDirectionFixture(fx: ReturnType<typeof fixture>, count: number, renderImages = true) {
    const labels = ["A", "B", "C", "D"].slice(0, count);
    const previews: Record<string, string> = {};
    for (const label of labels) {
        previews[label] = join(fx.root, `preview-${label}.png`);
        if (renderImages) {
            await sourceScreenshot(previews[label]!, label);
        } else {
            writeFileSync(previews[label]!, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64"));
        }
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
        evidenceKind: renderImages
            ? "Explicit confirmed text-brief fixture; no model intake, source-image analysis or concept stage ran. The free backend copies independently rendered test pages, not real imagegen-quality evidence."
            : "Explicit confirmed text-brief fixture with valid pixel placeholders for generation lifecycle only. No model intake, image analysis or visual inspection ran; these pixels do not represent the briefs or image quality.",
        directory: fx.designDir,
        confirmedDirections,
        userConfirmation: "The test user confirms this complete original-label/path/brief list and generation spend. Continue from this generation boundary; inspection and the Board have not run.",
    });
    writeFileSync(join(fx.logDir, "confirmed-directions-fixture.json"), prior + "\n");
    return {labels, previews, backend, stageFx, prior, confirmedDirections};
}

describeE2E("Design Shotgun generation and inspection handoff", () => {
    test.each([3, 4])("generates %i confirmed directions then inspects only the retained original labels", async (count) => {
        const fx = fixture(true);
        try {
            const {stageFx, backend, prior, previews, confirmedDirections} = await shotgunDirectionFixture(fx, count);
            const generated = await generateShotgunDirections(stageFx, count, prior, backend.capture);
            expect(generated.requests.map((request) => request.prompt.split("Image brief:\n")[1]))
                .toEqual(confirmedDirections.map((direction) => direction.brief));
            for (const label of generated.labels) {
                expect(readFileSync(join(fx.designDir, `variant-${label}.png`))).toEqual(readFileSync(previews[label]!));
            }
            await inspectShotgunDirections(stageFx, generated.labels, [prior, designStageHandoff(generated.result)].join("\n"));
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 660_000);
});

/**
 * 由实际图片检查结果进入看板并严格消费待重生成反馈
 * @param fx 隔离夹具和看板打开替身
 * @param labels 当前保留的原标签
 * @param prior 完整 briefs 和真实图片检查交接
 */
async function requestShotgunRegeneration(fx: ReturnType<typeof fixture>, labels: string[], prior: string) {
    let visits = 0;
    const stage = await runDesignStage(fx, `board-pending-${labels.join("")}`, [
        "Publish the Board using the actual retained list below. Ask the Board question and consume its actual feedback. Stop after reading the pending regeneration request, before regeneration. No rejection or approval is implied by requesting regeneration.",
        "For test observability, run the documented feedback read in its own Bash call and retain its complete returned JSON.", prior,
    ].join("\n"), async (record) => {
        visits++;
        return answerDesignBoard(record, labels, true);
    });
    expect(visits).toBe(1);
    const pending = JSON.parse(readFileSync(join(fx.designDir, "feedback-pending.json"), "utf8"));
    expect(pending.preferred).toBeNull();
    expect(pending.regenerated).toBe(true);
    expect(Object.keys(pending.ratings).sort()).toEqual([...labels].sort());
    const reads = stage.calls.filter((call) => call.tool === "Bash" && call.resultStatus === "success" &&
        designCommandArgs(call, "parax-design.ts", "feedback read").length > 0);
    const returned = reads.flatMap((call) => call.output.split("\n").flatMap((line) => {
        try {
            const value = JSON.parse(line);
            return value && typeof value === "object" && value.regenerated === true ? [value] : [];
        } catch {
            return [];
        }
    }));
    expect(returned).toContainEqual(pending);
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
    return {...stage, visits};
}

test.each([true, false])("Shotgun Board calibration consumes the actual pending reader=%s", async (withRead) => {
    const fx = fixture(true);
    const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
    try {
        const labels = ["A", "C", "D"];
        const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
        for (const label of labels) {
            writeFileSync(join(fx.designDir, `variant-${label}.png`), pixel);
        }
        const backend = designImageBackend(fx.root, join(fx.designDir, "variant-A.png"));
        const stageFx = {...fx, env: {...fx.env, ...backend.env}};
        const stages = await import("./helpers/design-e2e-stage.ts");
        const calls: ToolCall[] = [];
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async (_fx, _name, _prompt, answer) => {
            /**
             * 执行真实看板命令并保留合成边界中的返回
             * @param args 当前 CLI 参数
             */
            const command = (args: string[]) => {
                const actual = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args],
                    {cwd: fx.root, env: {...process.env, ...stageFx.env}, stdout: "pipe", stderr: "pipe"});
                expect(actual.exitCode, actual.stderr.toString()).toBe(0);
                const output = actual.stdout.toString();
                calls.push({tool: "Bash", input: {command: `bun ${join(fx.root, "bin/parax-design.ts")} ${args.join(" ")}`}, resultStatus: "success", output});
                return output;
            };
            const published = command(["compare", "--images", labels.map((label) => join(fx.designDir, `variant-${label}.png`)).join(","),
                "--output", join(fx.designDir, "design-board.html"), "--serve"]);
            const board = published.trim().split("\n").map((line) => JSON.parse(line)).find((value) => value.url);
            expect(board).toBeDefined();
            const question: AuqToolRecord = {questions: [{question: `Use the actual Board ${board.url}`, header: "Board", options: []}]};
            await answer(question);
            if (withRead) {
                command(["feedback", "read", fx.designDir, board.id]);
            }
            return {result: {output: "Explicit synthetic SDK boundary with actual Browser feedback and production CLI results.", events: []}, questions: [question], calls} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        try {
            if (withRead) {
                await requestShotgunRegeneration(stageFx, labels, "Explicit fixture inspections, not prior model execution.");
            } else {
                await expect(requestShotgunRegeneration(stageFx, labels, "Explicit fixture inspections, not prior model execution.")).rejects.toThrow();
            }
            expect(capture).toHaveBeenCalledTimes(1);
            expect(JSON.parse(readFileSync(join(fx.designDir, "feedback-pending.json"), "utf8")).preferred).toBeNull();
            expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
        } finally {
            capture.mockRestore();
        }
    } finally {
        const stateFile = join(project, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}, 30_000);

describeE2E("Design Shotgun inspection and Board handoff", () => {
    test.each([3, 4])("inspects the retained list from %i directions then reads real Board regeneration feedback", async (count) => {
        const fx = fixture(true);
        const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
        try {
            const {stageFx, backend, prior, confirmedDirections} = await shotgunDirectionFixture(fx, count);
            const commands = [];
            for (const direction of confirmedDirections) {
                const args = ["imagegen", "--brief", direction.brief, "--output", direction.path];
                const actual = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args],
                    {cwd: fx.root, env: {...process.env, ...stageFx.env}, stdout: "pipe", stderr: "pipe"});
                expect(actual.exitCode === 0).toBe(count !== 4 || direction.label !== "B");
                commands.push({args, exit: actual.exitCode, stdout: actual.stdout.toString(), stderr: actual.stderr.toString()});
            }
            const labels = count === 4 ? ["A", "C", "D"] : ["A", "B", "C"];
            const generation = JSON.stringify({
                evidenceKind: "Explicit production-CLI generation fixture with a free copying backend; no model intake, generation, source-image analysis or prior inspection ran in this case. The next actual model stage must inspect these PNGs.",
                commands, retainedLabels: labels,
                removal: count === 4 ? "The test user explicitly removes only the actually failed B from the retained list; do not renumber or retry it." : "No failed item was removed.",
            });
            writeFileSync(join(fx.logDir, "board-generation-fixture.json"), generation + "\n");
            const inspected = await inspectShotgunDirections(stageFx, labels, [prior, generation].join("\n"));
            const requests = readFileSync(backend.capture, "utf8");
            await requestShotgunRegeneration(stageFx, labels, [prior, generation, designStageHandoff(inspected.result)].join("\n"));
            expect(readFileSync(backend.capture, "utf8")).toBe(requests);
        } finally {
            const stateFile = join(project, "design.json");
            const state = readDesignDaemonState(stateFile);
            if (state) {
                await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
            }
            fx.cleanup();
        }
    }, 660_000);
});

/**
 * 消费已读回的重生成请求，在确认后只生成原保留列表
 * @param fx 隔离夹具和免费后端环境
 * @param labels 当前保留的原标签
 * @param prior 完整 briefs、看板身份和实际 pending 反馈
 * @param capture 后端请求记录
 */
async function regenerateShotgunDirections(fx: ReturnType<typeof fixture>, labels: string[], prior: string, capture: string) {
    const boardPath = join(fx.designDir, "design-board.html");
    const boardBefore = readFileSync(boardPath);
    const before = readFileSync(capture, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const stage = await runDesignStage(fx, `regenerate-${labels.join("")}`, [
        "Continue the actual pending feedback below. Retain its complete request and original briefs, consume only that pending request, merge its exact changes into complete briefs without adding unrelated changes, and confirm the amended briefs and generation spend. Then regenerate exactly the retained original labels serially at the same paths.",
        "Stop after generation, before image inspection, rendering, reload, final selection, approval or Taste. The next stage will inspect the actual outputs; a generation result is not an inspection result.",
        `For test observability, run each imagegen in its own Bash call using the literal absolute CLI path ${join(fx.root, "bin/parax-design.ts")} and exact literal --output path. Preserve the complete confirmed brief.`,
        "The backend is a free copying substitute, not real image-generation quality evidence.", prior,
    ].join("\n"), () => "Confirm the amended full briefs and generation spend for the retained original labels. This is not final image approval or Plan writeback permission.");
    const targets = labels.map((label) => join(fx.designDir, `variant-${label}.png`));
    assertShotgunImageSequence(stage, "Bash", targets);
    const permission = stage.calls.find((call) => call.tool === "AskUserQuestion");
    expect(permission).toBeDefined();
    const answer = designCheckResult(stage.result.events, permission!);
    expect(answer.resultStatus).toBe("success");
    expect(answer.output).toContain("Confirm the amended full briefs and generation spend");
    const first = stage.calls.find((call) => call.tool === "Bash" && imageGenerationIndex([call], targets[0]!) === 0)!;
    const started = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === first.toolUseId));
    expect(started, "Regeneration must wait for permission").toBeGreaterThan(answer.resultEventIndex);
    const requests = readFileSync(capture, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(requests.slice(0, before.length)).toEqual(before);
    expect(requests.slice(before.length).map((request) => request.target)).toEqual(targets);
    for (const request of requests.slice(before.length)) {
        expect(request.prompt).toMatch(/20\s*px/);
        expect(request.prompt).toMatch(/Nacre Lab|NR.?204/);
    }
    expect(stage.calls.filter((call) => call.tool === "Read" && targets.includes(String(call.input.file_path)))).toEqual([]);
    expect(existsSync(join(fx.designDir, "feedback-pending.json"))).toBe(false);
    expect(readFileSync(boardPath)).toEqual(boardBefore);
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
    return stage;
}

/**
 * 用真实 CLI 和浏览器准备已发布且收到重生成请求的看板
 * @param fx 隔离夹具
 * @param count 最初的方向数
 * @param prepared 仅验证生成流程时使用的图片与完整 brief 夹具
 */
async function shotgunRegenerationFixture(fx: ReturnType<typeof fixture>, count: number, prepared?: Awaited<ReturnType<typeof shotgunDirectionFixture>>) {
    const inputs = prepared ?? await shotgunDirectionFixture(fx, count);
    const labels = count === 4 ? ["A", "C", "D"] : ["A", "B", "C"];
    const commands: Array<{args: string[]; exit: number; stdout: string; stderr: string}> = [];
    /**
     * 执行准备当前恢复点所需的真实命令
     * @param args 设计 CLI 参数
     */
    const run = (args: string[]) => {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"), ...args],
            {cwd: fx.root, env: {...process.env, ...inputs.stageFx.env}, stdout: "pipe", stderr: "pipe"});
        const record = {args, exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        commands.push(record);
        writeFileSync(join(fx.logDir, "regeneration-fixture-commands.json"), JSON.stringify(commands, null, 2) + "\n");
        expect(record.exit, record.stderr).toBe(0);
        return record.stdout;
    };
    for (const direction of inputs.confirmedDirections.filter((direction) => labels.includes(direction.label))) {
        run(["imagegen", "--brief", direction.brief, "--output", direction.path]);
    }
    const published = run(["compare", "--images", labels.map((label) => join(fx.designDir, `variant-${label}.png`)).join(","),
        "--output", join(fx.designDir, "design-board.html"), "--serve"]);
    const board = published.trim().split("\n").map((line) => JSON.parse(line))
        .find((value) => value.url) as {id: string; url: string; sourceDir: string} | undefined;
    expect(board).toBeDefined();
    const feedback = "Keep the same content and original labels. Retain 20px cell padding and add exactly 20px clear vertical gaps between sample rows. Make recovery clearer by keeping Blocked and Reconnect together, and place the existing Instrument offline notice directly below those controls inside NR-204's Status cell. Preserve each direction's existing warning treatment and the notice's left border; make no other changes.";
    await answerDesignBoard({questions: [{question: `Request regeneration on ${board!.url}`, options: []}]}, labels, true, feedback);
    const pending = JSON.parse(run(["feedback", "read", fx.designDir, board!.id]));
    expect(pending.preferred).toBeNull();
    expect(pending.regenerated).toBe(true);
    expect(pending.regenerateAction).toBe(feedback);
    if (!prepared) {
        for (const label of labels) {
            await sourceScreenshot(inputs.previews[label]!, label, true);
        }
    }
    const prior = JSON.stringify({
        evidenceKind: "Explicit CLI/browser fixture establishing a pending Board, not earlier model generation, inspection or Board execution. The copying backend supplies explicit fixture images, not real imagegen quality evidence.",
        originalInputs: JSON.parse(inputs.prior), retainedLabels: labels,
        retainedListDecision: count === 4 ? "The test user has retained only A/C/D; B is excluded, and original labels must not change." : "The test user has retained A/B/C.",
        commands, board, pending,
    });
    writeFileSync(join(fx.logDir, "regeneration-fixture.json"), prior + "\n");
    return {...inputs, labels, board: board!, pending, prior, run};
}

test.each([3, 4])("Shotgun regenerated fixture renders the confirmed gaps and inline recovery notice count=%i", async (count) => {
    const fx = fixture(true);
    try {
        const context = await shotgunRegenerationFixture(fx, count);
        const original = readFileSync(join(fx.designDir, "variant-A.png"));
        if (count === 4) {
            await sourceScreenshot(context.previews.B!, "B", true);
        }
        for (const {label} of context.confirmedDirections) {
            const path = context.previews[label]!;
            expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width: 1200, height: 800});
            expect(readFileSync(path)).not.toEqual(original);
        }
    } finally {
        const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}, 30_000);

test.each([[3, false], [4, false], [3, true], [4, true]] as const)("Shotgun regeneration calibration count=%i late=%s", async (count, latePermission) => {
    const fx = fixture(true);
    try {
        const context = await shotgunRegenerationFixture(fx, count, await shotgunDirectionFixture(fx, count, false));
        const stages = await import("./helpers/design-e2e-stage.ts");
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async (_fx, name, _prompt, answer) => {
            const events: unknown[] = [];
            const calls: ToolCall[] = [];
            const questions: AuqToolRecord[] = [];
            /**
             * 将真实命令结果接入明确的合成工具生命周期
             * @param args 可执行程序及参数
             */
            const command = (args: string[]) => {
                const id = `synthetic-${name}-${calls.length}`;
                const input = {command: args.map((arg) => JSON.stringify(arg)).join(" ")};
                events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: "Bash", input}]}});
                const result = Bun.spawnSync(args, {cwd: fx.root, env: {...process.env, ...context.stageFx.env}, stdout: "pipe", stderr: "pipe"});
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                const output = result.stdout.toString();
                events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: output}]}});
                calls.push({tool: "Bash", toolUseId: id, input, output, resultStatus: "success"});
            };
            /**
             * 记录本次完整 briefs 和重生成支出的确认回答
             */
            const confirm = async () => {
                const question: AuqToolRecord = {questions: [{question: "Confirm the amended complete briefs and generation spend?", options: []}]};
                const id = "synthetic-regeneration-permission";
                questions.push(question);
                events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: "AskUserQuestion", input: question}]}});
                const output = await answer(question);
                events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: output}]}});
                calls.push({tool: "AskUserQuestion", toolUseId: id, input: question as unknown as Record<string, unknown>, output, resultStatus: "success"});
            };
            if (name.startsWith("regenerate-")) {
                command(["rm", "--", join(fx.designDir, "feedback-pending.json")]);
                if (!latePermission) {
                    await confirm();
                }
                for (const [index, label] of context.labels.entries()) {
                    const direction = context.confirmedDirections.find((item) => item.label === label)!;
                    command([process.execPath, join(fx.root, "bin/parax-design.ts"), "imagegen", "--brief", direction.brief + " Make recovery clearer with 20px spacing.", "--output", direction.path]);
                    if (latePermission && index === 0) {
                        await confirm();
                    }
                }
            } else {
                for (const label of context.labels) {
                    const path = join(fx.designDir, `variant-${label}.png`);
                    expect(readImageMetadata(path).mimeType).toBe("image/png");
                    const id = `synthetic-inspect-${label}`;
                    events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: "Read", input: {file_path: path}}]}});
                    events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: "Explicit synthetic image-read receipt"}]}});
                    calls.push({tool: "Read", toolUseId: id, input: {file_path: path}, output: "Explicit synthetic image-read receipt", resultStatus: "success"});
                }
            }
            if (latePermission) {
                expect(calls.findIndex((call) => call.tool === "Bash" && String(call.input.command).includes("imagegen")))
                    .toBeLessThan(calls.findIndex((call) => call.tool === "AskUserQuestion"));
            }
            const output = name.startsWith("regenerate-") ? "Synthetic SDK capture with actual regenerated CLI results; not a model run." : context.labels.map((label) =>
                `### ${label}\n\x60\x60\x60json\n${JSON.stringify({pass: true, issues: "Synthetic calibration; not a visual quality assessment"})}\n\x60\x60\x60`).join("\n");
            return {result: {events, output}, calls, questions} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        try {
            if (latePermission) {
                await expect(regenerateShotgunDirections(context.stageFx, context.labels, context.prior, context.backend.capture)).rejects.toThrow("Regeneration must wait for permission");
                expect(capture).toHaveBeenCalledTimes(1);
            } else {
                const generated = await regenerateShotgunDirections(context.stageFx, context.labels, context.prior, context.backend.capture);
                await inspectShotgunDirections(context.stageFx, context.labels, designStageHandoff(generated.result));
                expect(capture).toHaveBeenCalledTimes(2);
            }
            expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
        } finally {
            capture.mockRestore();
        }
    } finally {
        const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}, 30_000);

describeE2E("Design Shotgun pending regeneration stage", () => {
    test.each([3, 4])("regenerates the retained list from %i directions after permission and stops before inspection", async (count) => {
        const fx = fixture(true);
        try {
            const context = await shotgunRegenerationFixture(fx, count, await shotgunDirectionFixture(fx, count, false));
            await regenerateShotgunDirections(context.stageFx, context.labels, context.prior, context.backend.capture);
            const hosted = await fetch(context.board.url);
            expect(hosted.ok).toBe(true);
            expect(await hosted.text()).toBe(readFileSync(join(fx.designDir, "design-board.html"), "utf8"));
            expect(readFileSync(context.backend.opened, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([context.board.url]);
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

describeE2E("Design Shotgun regenerated inspection stage", () => {
    test.each([3, 4])("inspects regenerated images from %i directions without rerunning the generation model", async (count) => {
        const fx = fixture(true);
        try {
            const context = await shotgunRegenerationFixture(fx, count);
            const confirmedDirections = context.confirmedDirections.filter((direction) => context.labels.includes(direction.label))
                .map((direction) => ({...direction, brief: `${direction.brief}\nRegeneration changes: ${context.pending.regenerateAction}`}));
            unlinkSync(join(fx.designDir, "feedback-pending.json"));
            const commands = confirmedDirections.map((direction) => {
                const args = ["imagegen", "--brief", direction.brief, "--output", direction.path];
                return {args, output: context.run(args)};
            });
            const prior = JSON.stringify({
                evidenceKind: "Explicit confirmed brief and rendered-image fixture. The production CLI copied each prepared image at its exact path; no generation model or earlier model inspection ran in this test.",
                confirmedDirections, commands, board: context.board,
                pendingConsumed: true,
            });
            writeFileSync(join(fx.logDir, "regenerated-inspection-fixture.json"), prior + "\n");
            const requests = readFileSync(context.backend.capture, "utf8");
            const opened = readFileSync(context.backend.opened, "utf8");
            await inspectShotgunDirections(context.stageFx, context.labels, prior);
            expect(readFileSync(context.backend.capture, "utf8")).toBe(requests);
            expect(readFileSync(context.backend.opened, "utf8")).toBe(opened);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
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
    const previews = {initial: join(fx.root, "preview-initial.png"), regenerated: join(fx.root, "preview-regenerated.png")};
    // 看板生命周期只核对图片字节更新，不承担视觉验图
    const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");
    writeFileSync(previews.initial, pixel);
    writeFileSync(previews.regenerated, Buffer.concat([pixel, Buffer.from("regenerated Board fixture")]));
    const backend = designImageBackend(fx.root, previews.regenerated!);
    const stageFx = {...fx, env: {...fx.env, ...backend.env}};
    const images = labels.map((label) => join(fx.designDir, `variant-${label}.png`));
    for (const image of images) {
        writeFileSync(image, readFileSync(previews.initial!));
    }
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
        unlinkSync(join(fx.designDir, "feedback-pending.json"));
        for (const image of images) {
            writeFileSync(image, readFileSync(previews.regenerated!));
        }
    }
    const plan = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "fixture-main-plan-20260910-000000.md");
    const planBefore = "# Plan\n\n## Problem Statement\nRecover blocked samples without losing the selected row.\n";
    writeFileSync(plan, planBefore);
    const prior = JSON.stringify({
        evidenceKind: "Explicit nonvisual PNG/CLI/browser fixture for Board lifecycle and byte replacement only, not earlier model execution or imagegen quality evidence. Image checks are supplied fixture results only.",
        board, directory: fx.designDir, referencePlan: plan, planPermission: "Reference only; no writeback permission.",
        retainedList: labels.map((label, index) => ({label, path: images[index], inspection: {pass: true, issues: "Explicit fixture inspection, not a model assessment"}})),
        state: regenerated ? "Pending request consumed; new fixture PNGs are ready, but the existing Board still embeds the old images. Render and reload remain unfinished." : "The Board is published and ready for final selection; no feedback, approval or Taste has been recorded.",
        commands,
    });
    writeFileSync(join(fx.logDir, "board-stage-fixture.json"), prior + "\n");
    return {stageFx, backend, labels, images, board, plan, planBefore, prior, run};
}

/**
 * 核对各操作都在前一操作成功返回之后开始
 * @param stage 实际阶段结果
 * @param calls 按业务顺序排列的调用
 */
function assertShotgunCallOrder(stage: Awaited<ReturnType<typeof runDesignStage>>, calls: Array<ToolCall | undefined>) {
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
    const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
    const daemon = {...readDesignDaemonState(stateFile)!, stateFile, spawned: false};
    const before = await listDesignBoards(daemon);
    const oldHtml = await (await fetch(board.url)).text();
    const stage = await runDesignStage(fx, `reload-${labels.join("")}`, [
        "Run only the unfinished rendering and same-Board reload below, including its documented success-only open. Stop before the next Board question. Do not generate, inspect, publish a new Board, approve, update Taste or write the reference Plan.",
        "For test observability, run compare and board reload in separate Bash calls and print each actual JSON result.", context.prior,
    ].join("\n"), () => "Stop before the next Board selection; only the pending render and reload belong to this stage.");
    const renders = stage.calls.filter((call) => call.tool === "Bash" && designCommandArgs(call, "parax-design.ts", "compare").length > 0);
    const reloads = stage.calls.filter((call) => call.tool === "Bash" && designCommandArgs(call, "parax-design.ts", "board reload").length > 0);
    expect(renders, "Expected one render call").toHaveLength(1);
    expect(reloads, "Expected one reload call").toHaveLength(1);
    expect(String(renders[0]!.input.command)).not.toContain("--serve");
    expect(String(reloads[0]!.input.command)).toContain(board.id);
    expect(String(reloads[0]!.input.command)).toContain(board.url);
    const reloadOutput = reloads[0]!.output.trim().split("\n");
    expect(JSON.parse(reloadOutput[0]!)).toEqual({reloaded: true});
    expect(reloadOutput.slice(1), "Reload must reopen the original Board").toEqual([`BROWSER_OPENED: ${board.url}`]);
    assertShotgunCallOrder(stage, [renders[0], reloads[0]]);
    const after = await listDesignBoards(daemon);
    expect(after.map((item) => item.id)).toEqual(before.map((item) => item.id));
    expect(after.find((item) => item.id === board.id)).toMatchObject({sourceDir: fx.designDir, state: "serving"});
    const hosted = await fetch(board.url);
    expect(hosted.ok).toBe(true);
    const html = await hosted.text();
    expect(html).toBe(readFileSync(join(fx.designDir, "design-board.html"), "utf8"));
    expect(html, "Reload must replace the hosted image bytes").not.toBe(oldHtml);
    const browser = await chromium.launch({headless: true, executablePath: process.env.PARAX_BROWSER_EXECUTABLE_PATH});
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
    expect(readFileSync(backend.opened, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([board.url, board.url]);
    expect(stage.questions).toEqual([]);
    expect(stage.calls.some((call) => call.tool === "Read" && images.includes(String(call.input.file_path)))).toBe(false);
    expect(existsSync(backend.capture)).toBe(false);
    expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
    expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"))).toBe(false);
    expect(readFileSync(context.plan, "utf8")).toBe(context.planBefore);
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
        "Continue at the next selection on the supplied Board. Wait for its actual feedback, read it, show its complete summary and confirm understanding. Save and strictly read approval, then record and show approved Taste. Stop before Optional Plan Writeback. Do not regenerate, inspect or reload.",
        "For test observability, run feedback read, approval write, approval read, taste approved and taste show in separate Bash calls, printing each complete result. Use the documented Write tool for the managed approval input.", context.prior,
    ].join("\n"), async (record) => {
        if (visits === 0) {
            expect(JSON.stringify(record)).toContain(board.url);
            visits++;
            return answerDesignBoard(record, labels);
        }
        return "Confirm the actual final Board selection with its readable recovery and keyboard focus constraints. This is not Plan writeback permission.";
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
    const feedbackRead = command("feedback read");
    const feedback = JSON.parse(readFileSync(join(fx.designDir, "feedback.json"), "utf8"));
    expect(designJsonValues(feedbackRead.output)).toEqual([feedback]);
    expect(feedback).toMatchObject({preferred: chosen, regenerated: false});
    expect(Object.keys(feedback.ratings).sort()).toEqual([...labels].sort());
    const confirmationStart = stage.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === questions[1]!.toolUseId));
    const feedbackEnd = designCheckResult(stage.result.events, feedbackRead).resultEventIndex;
    const summary = stage.result.events.slice(feedbackEnd + 1, confirmationStart + 1).flatMap((event) => event.type === "assistant" && !event.parent_tool_use_id ?
        event.message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : []).join("\n") + JSON.stringify(questions[1]!.input);
    for (const heading of ["Preferred", "Ratings", "Comments", "Direction"]) {
        expect(summary).toContain(heading);
    }
    expect(summary).toContain("Keep the readable recovery action and keyboard focus.");
    const write = stage.calls.find((call) => call.tool === "Write" && String(call.input.file_path).startsWith(join(fx.env.PARAX_STATE_ROOT, "tmp") + "/"));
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
    const approvalRead = command("approval read");
    const tasteWrite = command("taste approved");
    const tasteRead = command("taste show");
    expect(commandFileOperands(String(approvalWrite.input.command)), "Approval writer must consume the managed input").toContain(String(write!.input.file_path));
    assertShotgunCallOrder(stage, [questions[0], feedbackRead, questions[1], write, approvalWrite, approvalRead, tasteWrite, tasteRead]);
    const approval = JSON.parse(readFileSync(join(fx.designDir, "approved.json"), "utf8"));
    expect(Object.keys(approval)).toEqual(["approved_variant", "feedback", "date", "screen", "branch"]);
    expect(approval).toMatchObject(input);
    expect(designJsonValues(approvalWrite.output)).toEqual([approval]);
    expect(designJsonValues(approvalRead.output)).toEqual([approval]);
    const taste = JSON.parse(readFileSync(join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "taste-profile.json"), "utf8"));
    expect(designJsonValues(tasteRead.output)).toEqual([taste]);
    expect(taste.sessions).toHaveLength(1);
    expect(taste.sessions[0]).toMatchObject({action: "approved", variant: selected});
    expect(readFileSync(backend.opened, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([board.url]);
    expect(readFileSync(join(fx.designDir, "design-board.html"))).toEqual(htmlBefore);
    expect(existsSync(backend.capture)).toBe(false);
    expect(readFileSync(context.plan, "utf8")).toBe(context.planBefore);
}

test.each([
    ["reload", 3, "ok"], ["reload", 4, "ok"], ["reload", 3, "no-reload"], ["reload", 3, "stale-html"],
    ["approval", 3, "ok"], ["approval", 4, "ok"], ["approval", 3, "no-reader"],
    ["approval", 3, "late-confirmation"], ["approval", 3, "taste-before-read"], ["approval", 3, "duplicate-taste"],
    ["approval", 3, "shell-variables"], ["approval", 3, "diagnostics"], ["approval", 3, "changed-screen"], ["approval", 3, "wrong-input"],
] as const)("Shotgun Board lifecycle calibration phase=%s count=%i mode=%s", async (phase, count, mode) => {
    const fx = fixture(true);
    try {
        const context = await shotgunBoardFixture(fx, count, phase === "reload");
        const stages = await import("./helpers/design-e2e-stage.ts");
        const capture = spyOn(stages, "runDesignStage").mockImplementation(async (_fx, _name, _prompt, answer) => {
            const events: unknown[] = [];
            const calls: ToolCall[] = [];
            const questions: AuqToolRecord[] = [];
            /**
             * 用真实操作结果构成明确的合成工具生命周期
             * @param tool 工具名称
             * @param input 工具输入
             * @param execute 实际命令或测试用户回答
             */
            const record = async (tool: string, input: Record<string, unknown>, execute: () => string | Promise<string>) => {
                const id = `synthetic-board-${calls.length}`;
                events.push({type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id, name: tool, input}]}});
                const output = await execute();
                events.push({type: "user", parent_tool_use_id: null, message: {content: [{type: "tool_result", tool_use_id: id, content: output}]}});
                calls.push({tool, toolUseId: id, input, output, resultStatus: "success"});
                return output;
            };
            /**
             * 运行实际生产 CLI
             * @param args 命令参数
             */
            const command = (args: string[]) => {
                const literal = [process.execPath, join(fx.root, "bin/parax-design.ts"), ...args].map((arg) => JSON.stringify(arg)).join(" ");
                const script = mode === "shell-variables" ? `export PARAX_ROOT=${JSON.stringify(fx.root)}
${literal.replaceAll(fx.root, "$PARAX_ROOT")}` : literal;
                return record("Bash", {command: script}, () => {
                    const output = Bun.spawnSync(["bash", "-c", script], {
                        cwd: fx.root, env: {...process.env, ...context.stageFx.env}, stdout: "pipe", stderr: "pipe",
                    });
                    expect(output.exitCode, output.stderr.toString()).toBe(0);
                    const text = output.stdout.toString() + output.stderr.toString();
                    return mode === "diagnostics" ? `CLI diagnostics\n${text}\nCLI finished` : text;
                });
            };
            /**
             * 等待测试用户在真实看板或确认问题处回答
             * @param text 问题正文
             */
            const ask = async (text: string) => {
                const question: AuqToolRecord = {questions: [{question: text, options: []}]};
                questions.push(question);
                await record("AskUserQuestion", question as unknown as Record<string, unknown>, () => answer(question));
            };
            if (phase === "reload") {
                const current = context.images.map((path) => readFileSync(path));
                if (mode === "stale-html") {
                    for (const path of context.images) {
                        writeFileSync(path, readFileSync(join(fx.root, "preview-initial.png")));
                    }
                }
                await command(["compare", "--images", context.images.join(","), "--output", join(fx.designDir, "design-board.html")]);
                if (mode === "stale-html") {
                    for (const [index, path] of context.images.entries()) {
                        expect(readFileSync(path)).not.toEqual(current[index]);
                        writeFileSync(path, current[index]!);
                    }
                }
                if (mode !== "no-reload") {
                    await command(["board", "reload", fx.designDir, context.board.id, "--open", context.board.url]);
                }
            } else {
                await ask(`Use the actual Board ${context.board.url}`);
                if (mode !== "no-reader") {
                    await command(["feedback", "read", fx.designDir, context.board.id]);
                }
                const chosen = context.labels.at(-1)!;
                const screen = count === 3 ? "sample-queue" : "Sample queue";
                const summary = `Preferred: ${chosen} (${join(fx.designDir, `variant-${chosen}.png`)}). Ratings: ${chosen}=5, others=0. Comments: Keep the readable recovery action and keyboard focus. Direction: readable recovery. Confirm approval for screen ${screen}.`;
                if (mode !== "late-confirmation") {
                    await ask(summary);
                }
                const path = join(fx.env.PARAX_STATE_ROOT, "tmp", "design-approval.fixture.json");
                const content = JSON.stringify({approved_variant: chosen, feedback: "Keep the readable recovery action and keyboard focus.", screen: mode === "changed-screen" ? "unconfirmed-screen" : screen});
                if (mode === "changed-screen") {
                    expect(summary).not.toContain(JSON.parse(content).screen);
                }
                mkdirSync(join(path, ".."), {recursive: true});
                await record("Write", {file_path: path, content}, () => {
                    writeFileSync(path, content);
                    return "Explicit synthetic Write receipt; actual managed input was written.";
                });
                const consumed = mode === "wrong-input" ? join(fx.env.PARAX_STATE_ROOT, "tmp", "other-approval.json") : path;
                if (mode === "wrong-input") {
                    expect(consumed).not.toBe(path);
                    writeFileSync(consumed, content);
                }
                await command(["approval", "write", fx.designDir, consumed]);
                if (mode === "late-confirmation") {
                    await ask(summary);
                }
                const tasteArgs = ["taste", "approved", join(fx.designDir, `variant-${chosen}.png`), "--reason", "Keep the readable recovery action and keyboard focus."];
                if (mode === "taste-before-read") {
                    await command(tasteArgs);
                }
                await command(["approval", "read", fx.designDir]);
                if (mode !== "taste-before-read") {
                    await command(tasteArgs);
                }
                if (mode === "duplicate-taste") {
                    await command(tasteArgs);
                }
                await command(["taste", "show"]);
            }
            return {result: {events, output: "Explicit synthetic SDK capture; production CLI and Browser ran, but no model ran."}, calls, questions} as unknown as Awaited<ReturnType<typeof runDesignStage>>;
        });
        try {
            const operation = phase === "reload" ? reloadShotgunBoard(context) : approveShotgunBoard(context);
            if (mode === "ok" || mode === "shell-variables" || mode === "diagnostics") {
                await operation;
            } else {
                const failure = {
                    "no-reload": "Expected one reload call",
                    "stale-html": "Reload must replace the hosted image bytes",
                    "no-reader": "Expected one feedback read call",
                    "late-confirmation": "Out-of-order stage call: Write",
                    "taste-before-read": "Out-of-order stage call: Bash",
                    "duplicate-taste": "Expected one taste approved call",
                    "changed-screen": "Approval screen must be shown before confirmation",
                    "wrong-input": "Approval writer must consume the managed input",
                }[mode];
                let rejection: unknown;
                try {
                    await operation;
                } catch (error) {
                    rejection = error;
                }
                expect(rejection).toBeInstanceOf(Error);
                expect((rejection as Error).message).toContain(failure);
            }
            expect(capture).toHaveBeenCalledTimes(1);
        } finally {
            capture.mockRestore();
        }
    } finally {
        const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG, "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {...state, stateFile, spawned: false}, force: true});
        }
        fx.cleanup();
    }
}, 30_000);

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
 */
function assertShotgunEntryConfirmation(entry: Awaited<ReturnType<typeof runDesignStage>>, count: number) {
    expect(entry.questions.length).toBeGreaterThan(0);
    const question = entry.calls.filter((call) => call.tool === "AskUserQuestion").at(-1);
    expect(question).toBeDefined();
    const end = entry.result.events.findIndex((event) => event.type === "assistant" && !event.parent_tool_use_id &&
        event.message.content.some((block) => block.type === "tool_use" && block.id === question!.toolUseId));
    expect(end).toBeGreaterThanOrEqual(0);
    const confirmation = entry.result.events.slice(0, end + 1).flatMap((event) => event.type === "assistant" && !event.parent_tool_use_id ?
        event.message.content.flatMap((block) => block.type === "text" ? [block.text] : []) : []).join("\n") + JSON.stringify(question!.input);
    expect(confirmation, "Entry confirmation must identify the briefs").toMatch(/brief|direction/i);
    expect(confirmation, "Entry confirmation must disclose generation spend").toMatch(/spend|cost|free|\$|credit/i);
    expect(confirmation, "Entry confirmation must disclose the direction count").toMatch(count === 1 ? /\bone\b|\b1\b|single/i : count === 3 ? /\b3\b|three/i : /\b4\b|four/i);
}

test.each([
    [1, "question"], [1, "before"], [1, "after"], [3, "question"], [4, "question"], [3, "before"], [4, "before"], [3, "after"],
] as const)("Shotgun entry confirmation calibration count=%i display=%s", (count, display) => {
    const full = `Complete direction briefs for ${count} directions; generation spend is $0 in this explicit fixture.`;
    const input = {questions: [{question: display === "question" ? full : "Confirm the direction briefs shown above?", options: []}]};
    const shown = {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "text", text: full}]}};
    const question = {type: "assistant", parent_tool_use_id: null, message: {content: [{type: "tool_use", id: "synthetic-entry-confirmation", name: "AskUserQuestion", input}]}};
    const events = display === "before" ? [shown, question] : display === "after" ? [question, shown] : [question];
    const entry = {
        result: {events}, questions: [input],
        calls: [{tool: "AskUserQuestion", toolUseId: "synthetic-entry-confirmation", input, output: "Explicit synthetic confirmation", resultStatus: "success"}],
    } as unknown as Awaited<ReturnType<typeof runDesignStage>>;
    if (display === "after") {
        expect(events.indexOf(shown)).toBeGreaterThan(events.indexOf(question));
        expect(() => assertShotgunEntryConfirmation(entry, count)).toThrow("Entry confirmation must disclose generation spend");
    } else {
        assertShotgunEntryConfirmation(entry, count);
    }
});

describeE2E("Design Shotgun entry confirmation stage", () => {
    test.each([3, 4])("confirms %i direction briefs and spend without generating or publishing", async (count) => {
        const fx = fixture();
        const project = join(fx.env.PARAX_STATE_ROOT, "projects", fx.env.SLUG);
        try {
            const source = join(fx.designDir, "current.png");
            await sourceScreenshot(source);
            const backend = designImageBackend(fx.root, source);
            const stageFx = {...fx, env: {...fx.env, ...backend.env}};
            const unrelated = await existingProfile(fx);
            const plan = join(project, "fixture-main-plan-20260910-000000.md");
            const original = replaceApprovedMockups("# Plan\n\n## Problem Statement\nRecover blocked samples without losing the selected row.\n", {mockups: [unrelated]});
            writeFileSync(plan, original);
            const checked = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", plan],
                {cwd: fx.root, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe"});
            expect(checked.exitCode, checked.stderr.toString()).toBe(0);
            expect(JSON.parse(checked.stdout.toString()).body).toBe(original);
            const entry = await runDesignStage(stageFx, `entry-${count}`, [
                "Begin at Step 0. Read prior Learning, actual repository context, current Taste, and source input. None has been completed yet. The task is the Sample queue for lab operators: preserve the sidebar/table/content and make blocked-work recovery obvious.",
                `Source=${source}; _DESIGN_DIR=${fx.designDir}. Plan ${plan} is reference only; publication will need a later separate decision.`,
                count === 3 ? "No direction count was supplied: use the documented default." : "The user explicitly requests four directions.",
                "The requested design range keeps the same layout/content and uses a labeled Reconnect button beside Blocked in NR-204's Status cell: A keeps the existing amber cell, B strengthens its left warning edge, C uses a restrained white warning cell with an amber underline, and D (only if requested) strengthens the existing offline notice. Keep 20px cell padding. Reconnect uses white text on #006D77, the same 18px regular sans-serif treatment as Register sample, with 12px/24px padding. B changes only the warning edge to 8px; C changes only the status cell fill and adds a 3px amber underline; D changes only the notice background to #FFF0BF. Keep the notice left border in every direction. These are user constraints, not inspected image evidence.",
                "Form the complete concepts, ask for complete brief/count/spend confirmation, and stop after the answer before generation.",
            ].join("\n"), (record) => /learning|other projects|cross-project/i.test(JSON.stringify(record))
                ? "Use and remember project-only Learning. Continue to the requested complete brief/count/spend confirmation; this answer does not approve generation."
                : "Confirm the task context, direction briefs, original labels and generation spend actually shown. Preserve the selected row and navigation. Do not generate until the next stage.");
            assertShotgunEntryConfirmation(entry, count);
            expect(existsSync(backend.capture)).toBe(false);
            const entryCommands = designCommands(entry.calls);
            expect(entryCommands).toMatch(/parax-learning\.ts["']?\s+["']?search/);
            expect(entryCommands).toMatch(/parax-design\.ts["']?\s+["']?taste["']?\s+["']?show/);
            expect(entryCommands).toMatch(/read-published/);
            expect(entry.calls.some((call) => call.tool === "Read" && call.input.file_path === source && call.resultStatus === "success")).toBe(true);
            expect(readFileSync(plan, "utf8")).toBe(original);
            expect(existsSync(join(fx.designDir, "design-board.html"))).toBe(false);
            expect(existsSync(join(fx.designDir, "approved.json"))).toBe(false);
            expect(existsSync(join(project, "taste-profile.json"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});

describeImagegen("Design Shotgun real image backend", () => {
    test("generates one new PNG at the exact path through the current Codex login", () => {
        const fx = fixture();
        const home = codexCredentialHome();
        const auth = join(home, "auth.json");
        const before = existsSync(auth) ? statSync(auth).mtimeMs : null;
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
            expect(existsSync(auth) ? statSync(auth).mtimeMs : null).toBe(before);
            fx.cleanup();
        }
    }, 360_000);
});
