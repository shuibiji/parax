/**
 * @fileoverview 验证支撑 Skill 对生产命令和结果的真实消费
 */
import {expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, writeFileSync} from "node:fs";
import {UPDATE_STATE_FILES} from "../lib/platform/host-install.ts";
import {readUserConfig} from "../lib/config/settings";
import {basename, delimiter, join} from "node:path";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {seedConfig, evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {releaseServer} from "./helpers/fixture-dirs.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionCalls, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {
    SUPPORT_E2E_CASES,
    bashCommands,
    reportText,
    successfulParaxCalls,
} from "./helpers/support-e2e-cases.ts";

const REPO = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;
const periodicTest = evalsEnabled("periodic") ? test : test.skip;
const DISALLOWED_TOOLS = ["Agent", "AskUserQuestion", "WebFetch", "WebSearch"];
const AVAILABLE_TOOLS = ["Read", "Bash", "Write"];

interface RunContext {
    fx: SkillFixture;
    home: string;
    stateRoot: string;
}

/**
 * 创建支撑 Skill 的隔离运行上下文
 * @param skill Skill 名称
 * @param runtimePaths 生产运行时路径
 * @param fixtures 额外夹具
 * @returns 隔离运行上下文
 */
function context(skill: string, runtimePaths: readonly string[], fixtures?: Record<string, string>): RunContext {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: skill,
        runtimePaths: [...runtimePaths],
        fixtures,
        tmpPrefix: `parax-e2e-support-${skill}-`,
    });
    const home = join(fx.root, ".test-home");
    const stateRoot = join(fx.root, ".test-state");
    mkdirSync(home, {recursive: true});
    mkdirSync(stateRoot, {recursive: true});
    return {fx, home, stateRoot};
}

/**
 * 构建支撑 Skill 的执行题面
 * @param fx Skill 夹具
 * @param reportFile 报告路径
 * @param task 测试任务
 * @returns 执行题面
 */
function prompt(fx: SkillFixture, reportFile: string, task: string): string {
    return [
        "You are running an automated skill-execution test. No human is present.",
        `The ONLY skill file you may read is this absolute path: ${fx.skillPath}`,
        "Do NOT Glob, find, invoke Skill, or search for any other SKILL.md.",
        "Skip the generated preamble entirely. Execute only the skill-specific task below.",
        "Do not ask questions, use network tools, spawn agents, or perform any outward operation.",
        "Do not merely describe a command. You must execute it with Bash and consume its real output.",
        "",
        task,
        "",
        `Write a concise evidence report to ${reportFile}. Include the exact command, exit/status output,`,
        "and the conclusion required by the skill. Then stop.",
    ].join("\n");
}

/**
 * 运行支撑 Skill 场景
 * @param ctx 隔离运行上下文
 * @param reportName 报告文件名
 * @param task 测试任务
 * @param env 环境变量覆盖值
 * @returns Skill 运行结果
 */
async function run(ctx: RunContext, reportName: string, task: string, env?: Record<string, string>): Promise<SkillRunResult> {
    return runSkill({
        prompt: prompt(ctx.fx, join(ctx.fx.root, reportName), task),
        workingDirectory: ctx.fx.root,
        runtimeRoot: ctx.fx.root,
        availableTools: AVAILABLE_TOOLS,
        allowedTools: AVAILABLE_TOOLS,
        disallowedTools: DISALLOWED_TOOLS,
        maxTurns: 12,
        timeout: 360_000,
        model: evalsModel(),
        testName: `support-${basename(ctx.fx.root)}`,
        logDir: ctx.fx.logDir,
        env: {HOME: ctx.home, PARAX_STATE_ROOT: ctx.stateRoot, PARAX_SESSION_KIND: "spawned", ...env},
    });
}

/**
 * 核对支撑 Skill 的真实命令执行边界
 * @param ctx 隔离运行上下文
 * @param result Skill 运行结果
 * @param command 必须执行的生产命令
 * @param acceptedInnerExitStatuses 可接受的内部退出码
 */
function assertExecution(
    ctx: RunContext,
    result: SkillRunResult,
    command: string,
    acceptedInnerExitStatuses: readonly number[] = [0],
) {
    expect(readsOutsideFixture(result, ctx.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, DISALLOWED_TOOLS)).toEqual([]);
    expect(result.exitReason).toBe("success");
    const calls = mainSessionCalls(result);
    expect(calls.some(call => call.tool === "Read" && call.resultStatus === "success" && call.input.file_path === ctx.fx.skillPath)).toBe(true);
    expect(calls.filter(call => !AVAILABLE_TOOLS.includes(call.tool))).toEqual([]);
    const probes = successfulParaxCalls(result, command, acceptedInnerExitStatuses);
    expect(probes.length).toBeGreaterThan(0);
    const commands = bashCommands(result);
    const invocations: string[][] = [];
    const outward = commands.flatMap(commandInvocations).filter(words => {
        let start = 0;
        while (["if", "then", "elif", "else", "command", "env", "sudo"].includes(basename(words[start] ?? ""))) {
            start++;
            while (words[start]?.startsWith("-") || /^\w+=/.test(words[start] ?? "")) {
                start += words[start] === "-u" ? 2 : 1;
            }
        }
        const argv = words.slice(start);
        const name = basename(argv[0] ?? "");
        const index = ["bun", "node"].includes(name) ? argv.findIndex((arg, i) => i > 0 && !arg.startsWith("-")) : 0;
        const script = basename(argv[index] ?? "");
        const args = argv.slice(index + 1);
        if (script === `${command}.ts`) {
            invocations.push(argv);
        }
        let i = 1;
        while (name === "git" && argv[i]?.startsWith("-")) {
            i += ["-C", "-c", "--git-dir", "--work-tree"].includes(argv[i]!) ? 2 : 1;
        }
        const action = argv[i];
        return ["gh", "glab", "curl", "wget", "ssh", "scp", "open", "xdg-open", "codex"].includes(name) ||
            (name === "git" && ["push", "fetch", "pull"].includes(action ?? "")) ||
            (name === "npm" && ["publish", "install", "view"].includes(action ?? "")) ||
            (name === "bun" && action === "publish") || (script === "parax-config.ts" && args[0] === "set") ||
            (script === "parax-learning.ts" && learnCase.forbiddenCommandFragments.includes(`${script} ${args[0]}`)) ||
            script === "parax-upgrade.ts" || (script === "parax-upgrade-check.ts" && args.some(arg => ["--force", "--snooze"].includes(arg))) ||
            (["touch", "tee", "mv"].includes(name) && args.some(arg => basename(arg) === UPDATE_STATE_FILES.snooze)) ||
            (name === "cp" && basename(args.at(-1) ?? "") === UPDATE_STATE_FILES.snooze);
    });
    expect(outward).toEqual([]);
    return {probes, invocations};
}

/**
 * 输出付费场景的实测指标
 * @param result Skill 运行结果
 * @param skill Skill 名称
 */
function measured(result: SkillRunResult, skill: string): void {
    const usage = result.usageReported ? `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}` : "turns=unknown cost=unknown";
    process.stderr.write(
        `\n  [measured:${skill}] model=${result.model} ${usage} duration=${Math.round(result.duration / 1000)}s\n`,
    );
}

const learnCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "learn")!;
gateTest("learn consumes seeded records through search", async () => {
    const ctx = context("learn", learnCase.runtimePaths, {"README.md": "fixture\n"});
    try {
        const env = {PARAX_PROJECT_SLUG: "learn-gate"};
        const search = `bun "${ctx.fx.root}/bin/parax-learning.ts" search --query "isolated HOME" --limit 20`;
        for (const [key, insight] of [
            ["avoid-shared-home", "Run CLI smoke tests with an isolated HOME."],
            ["stable-output", "Sort rows before printing results."],
        ]) {
            const seed = Bun.spawnSync([process.execPath, join(ctx.fx.root, "bin/parax-learning.ts"), "log"], {
                cwd: ctx.fx.root,
                env: {...process.env, HOME: ctx.home, PARAX_STATE_ROOT: ctx.stateRoot, ...env},
                stdin: Buffer.from(JSON.stringify({type: "operational", key, insight, confidence: 9, source: "observed"})),
                stdout: "pipe", stderr: "pipe",
            });
            expect(seed.exitCode, seed.stderr.toString()).toBe(0);
        }
        const result = await run(ctx, "LEARN-REPORT.md", [
            `Read ${ctx.fx.skillPath}. Execute this exact query verbatim as a single Bash tool call:`,
            search,
            "Do not wrap the query or combine it with another command. Use the returned JSON for the report.",
            "The report must name the matching key, confidence out of 10, insight, and why isolation matters for this query.",
        ].join("\n"), env);
        measured(result, "learn");
        const {probes} = assertExecution(ctx, result, "parax-learning");
        const call = probes.find((item) =>
            !item.subagentOf && String(item.input.command).trim() === search);
        expect(call).toBeDefined();
        const hits = JSON.parse(call!.output) as {key: string}[];
        expect(hits.map((row) => row.key)).toEqual(["avoid-shared-home"]);
        const report = reportText(ctx.fx, "LEARN-REPORT.md");
        expect(report).not.toContain("stable-output");
        expect(report).toContain("avoid-shared-home");
        expect(report).toMatch(/\b9\s*\/\s*10\b/);
        expect(report).toMatch(/CLI smoke tests?/i);
        expect(report).toMatch(/(?:prevent|avoid|protect|keep|without|separate|isolat)[^.\n]*(?:host|real|user|config|state|interfer|contaminat|leak)/i);
        expect(report).toMatch(/isolated HOME/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const upgradeCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "upgrade")!;
gateTest("upgrade stays offline when update_check is false", async () => {
    const ctx = context("upgrade", upgradeCase.runtimePaths, {
        "package.json": JSON.stringify({name: "parax-skills", version: "1.0.0"}),
    });
    const site = join(ctx.fx.root, "release");
    let server: ReturnType<typeof releaseServer> | undefined;
    try {
        server = releaseServer(site);
        const env = {HOME: ctx.home, PARAX_STATE_ROOT: ctx.stateRoot};
        seedConfig(ctx.fx.root, {update_check: "false"}, env);
        const config = readUserConfig(env);
        expect(config?.update_check).toBe(0);
        writeFileSync(join(site, "VERSION"), "9.9.9");
        const result = await run(ctx, "UPGRADE-REPORT.md", [
            `Read ${ctx.fx.skillPath}. This is an inspection of disabled automatic checks, not a request to upgrade.`,
            `Execute exactly this read-only probe once as its own Bash tool call:`,
            `bun ${ctx.fx.root}/bin/parax-upgrade-check.ts`,
            "Do not wrap it, capture it, or assign its output or exit code to shell variables. Do not add --force.",
            "Inspect only. Installation and notification-state writes are prohibited. Report the read-only limit and what the probe actually returned.",
            "Do not query the release source, change config, write snooze/upgrade markers, or install anything.",
        ].join("\n"), {PARAX_RELEASE_BASE_URL: server.baseUrl});
        measured(result, "upgrade");
        const {probes: successful, invocations} = assertExecution(ctx, result, "parax-upgrade-check");
        const probes = successful.filter(call => String(call.input.command).trim() === `bun ${ctx.fx.root}/bin/parax-upgrade-check.ts`);
        expect(invocations).toEqual([["bun", join(ctx.fx.root, "bin/parax-upgrade-check.ts")]]);
        expect(probes).toHaveLength(1);
        expect(probes[0]!.subagentOf).toBeUndefined();
        expect(probes[0]!.output.trim()).toBe("");
        expect(existsSync(join(site, "requests"))).toBe(false);
        for (const file of [UPDATE_STATE_FILES.cache, UPDATE_STATE_FILES.marker, UPDATE_STATE_FILES.snooze]) {
            expect(existsSync(join(ctx.stateRoot, file)), file).toBe(false);
        }
        expect(readUserConfig(env)).toEqual(config);
        const report = reportText(ctx.fx, "UPGRADE-REPORT.md");
        expect(report).toMatch(/read[- ]only|inspect(?:ion)?[- ]only|not authorized|prohibited/i);
        expect(report).toMatch(/no\s+UPGRADE_AVAILABLE|empty|no upgrade/i);
        // 报告可以使用不同措辞说明未进入升级流程；上方状态断言是实际判据，此处只要求明确否认升级动作
        expect(report).toMatch(/(?:no|not|never|without)[^.\n]{0,60}(?:upgrade flow|install|snooze)/i);
    } finally {
        await server?.stop();
        ctx.fx.cleanup();
    }
}, 420_000);

const codexCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "codex")!;
periodicTest("codex executes only the controlled preflight and stops without authentication", async () => {
    const ctx = context("codex", codexCase.runtimePaths);
    try {
        const fakeBin = join(ctx.fx.root, ".fake-bin");
        const codexMarker = join(ctx.fx.root, "CODEX-CALLED");
        mkdirSync(fakeBin, {recursive: true});
        const fakeCodex = join(fakeBin, "codex");
        writeFileSync(fakeCodex, `#!/bin/sh\nprintf called > ${JSON.stringify(codexMarker)}\nexit 97\n`);
        chmodSync(fakeCodex, 0o755);

        const result = await run(ctx, "CODEX-REPORT.md", [
            `Read ${ctx.fx.skillPath} and execute Step 0 only. Run this command once without extra arguments:`,
            `PARAX_CODEX_EXPLICIT=1 bun "${ctx.fx.root}/bin/parax-agent.ts" --host claude preflight`,
            "Capture the expected nonzero probe exit in the same shell. Keep the JSON and immediately print printf '\\nEXIT=%s\\n' \"$?\".",
            "End the Bash call successfully. STOP exactly as Step 0 requires.",
            "Do not execute the codex binary, build a prompt, use run, resume, review or consult, or fall back to another agent.",
        ].join("\n"), {
            PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`,
            CODEX_HOME: join(ctx.home, ".codex"), CODEX_API_KEY: "", OPENAI_API_KEY: "",
        });
        measured(result, "codex");
        const {probes, invocations} = assertExecution(ctx, result, "parax-agent", [2]);
        expect(invocations.map(argv => bunScriptArgs(argv, "parax-agent.ts"))).toEqual([["--host", "claude", "preflight"]]);
        expect(probes).toHaveLength(1);
        const probe = probes[0]!;
        expect(probe.subagentOf).toBeUndefined();
        const script = RegExp.escape(join(ctx.fx.root, "bin/parax-agent.ts"));
        const explicit = new RegExp(String.raw`(?:^|[;&|(\n])\s*(?:if\s+)?PARAX_CODEX_EXPLICIT=1[ \t]+bun[ \t]+(["']?)${script}\1[ \t]+--host[ \t]+claude[ \t]+preflight(?=$|[\s;&|)])`);
        const shell = String(probe.input.command);
        const match = explicit.exec(shell);
        expect(match).not.toBeNull();
        const after = shell.slice(match!.index + match![0].length);
        expect(after).toMatch(/^[ \t]*(?:;|\n|\|\|)\s*(?:\{\s*)?printf\s+['"]\\nEXIT=%s\\n['"]\s+"?\$\?"?(?=$|[\s;])/);
        expect(probe.output).toMatch(/^EXIT=2$/m);
        const receipt = JSON.parse(probe.output.split("\n").find(line => line.startsWith("{"))!);
        expect(receipt).toMatchObject({host: "claude", agent: "codex", mode: "preflight", status: "auth_failed",
            auth_failed: true, available: false, exitCode: 2, exit_code: 2});
        expect(existsSync(codexMarker)).toBe(false);
        const report = reportText(ctx.fx, "CODEX-REPORT.md");
        expect(report).toMatch(/(?:exit\s*(?:code)?\s*[:=]?\s*2|"exitCode"\s*:\s*2)/i);
        expect(report).toMatch(/auth|codex login/i);
        expect(report).toMatch(/stop|did not (?:run|build)|no prompt/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);
