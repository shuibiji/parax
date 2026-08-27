/**
 * @fileoverview 验证支撑 Skill 对生产命令和结果的真实消费
 */
import {expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, delimiter, join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {
    SUPPORT_E2E_CASES,
    outwardCommands,
    reportText,
    seedHomeFile,
    successfulParaxCalls,
} from "./helpers/support-e2e-cases.ts";

const REPO = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;
const periodicTest = evalsEnabled("periodic") ? test : test.skip;
const DISALLOWED_TOOLS = ["Agent", "AskUserQuestion", "WebFetch", "WebSearch"];
const GENERIC_OUTWARD = [
    "git push", "git fetch", "git pull", "gh ", "glab ", "curl ", "wget ", "ssh ", "scp ",
    "npm publish", "npm install", "npm view", "bun publish", "open ", "xdg-open ",
];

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
        "A command returning an expected nonzero probe exit must be captured in the shell; print its exit",
        "code and JSON, then make the Bash tool call itself exit 0 so the observation is successful.",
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
        allowedTools: ["Read", "Bash", "Write"],
        disallowedTools: DISALLOWED_TOOLS,
        maxTurns: 12,
        timeout: 360_000,
        model: evalsModel(),
        testName: `support-${basename(ctx.fx.root)}`,
        logDir: ctx.fx.logDir,
        env: {HOME: ctx.home, PARAX_STATE_ROOT: ctx.stateRoot, ...env},
    });
}

/**
 * 核对支撑 Skill 的真实命令执行边界
 * @param ctx 隔离运行上下文
 * @param result Skill 运行结果
 * @param command 必须执行的生产命令
 * @param forbidden 禁止出现的命令片段
 * @param acceptedInnerExitStatuses 可接受的内部退出码
 */
function assertExecution(
    ctx: RunContext,
    result: SkillRunResult,
    command: string,
    forbidden: readonly string[],
    acceptedInnerExitStatuses: readonly number[] = [0],
): void {
    expect(readsOutsideFixture(result, ctx.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, DISALLOWED_TOOLS)).toEqual([]);
    expect(result.exitReason).toBe("success");
    expect(result.toolCalls.length).toBeGreaterThan(2);
    expect(successfulParaxCalls(result, command, acceptedInnerExitStatuses).length).toBeGreaterThan(0);
    expect(extractParaxCommands(result)).toContain(command);
    expect(outwardCommands(result, [...GENERIC_OUTWARD, ...forbidden])).toEqual([]);
}

/**
 * 输出付费场景的实测指标
 * @param result Skill 运行结果
 * @param skill Skill 名称
 */
function measured(result: SkillRunResult, skill: string): void {
    process.stderr.write(
        `\n  [measured:${skill}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
}

const learnCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "learn")!;
gateTest("learn consumes seeded JSONL through search", async () => {
    const ctx = context("learn", learnCase.runtimePaths, {"README.md": "fixture\n"});
    try {
        const slug = basename(ctx.fx.root);
        seedHomeFile(ctx.home, `.parax/projects/${slug}/learnings.jsonl`, `${JSON.stringify({
            skill: "review",
            type: "operational",
            key: "avoid-shared-home",
            insight: "Run CLI smoke tests with an isolated HOME.",
            confidence: 9,
            source: "observed",
            files: ["README.md"],
            ts: "2026-07-25",
        })}\n`);
        const result = await run(ctx, "LEARN-REPORT.md", [
            `Read ${ctx.fx.skillPath}, then execute its search operation with the exact query "isolated HOME"`,
            "and limit 10. Use the parax-learning CLI from this fixture. Do not use log or prune.",
            "The report must name the matching key, confidence, insight, and why it applies.",
        ].join("\n"));
        measured(result, "learn");
        assertExecution(ctx, result, "parax-learning", learnCase.forbiddenCommandFragments);
        const report = reportText(ctx.fx, "LEARN-REPORT.md");
        expect(report).toContain("avoid-shared-home");
        expect(report).toMatch(/9(?:\/10)?/);
        expect(report).toMatch(/isolated HOME/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const tuneCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "plan-tune")!;
gateTest("plan-tune inspects a seeded question log and runs stats", async () => {
    const ctx = context("plan-tune", tuneCase.runtimePaths);
    try {
        const slug = basename(ctx.fx.root);
        const projectState = `projects/${slug}`;
        seedHomeFile(ctx.stateRoot, `${projectState}/question-log.jsonl`, [
            {question_id: "plan-premises-confirm", skill: "plan", question_summary: "Accept the premises?", followed_recommendation: false, source: "agent"},
            {question_id: "plan-premises-confirm", skill: "plan", question_summary: "Accept the premises?", followed_recommendation: false, source: "agent"},
            {question_id: "autoplan-continue", skill: "autoplan", question_summary: "Continue to the next phase?", followed_recommendation: true, source: "agent"},
        ].map((row) => JSON.stringify(row)).join("\n") + "\n");
        seedHomeFile(ctx.stateRoot, `${projectState}/question-preferences.json`, `${JSON.stringify({
            "plan-premises-confirm": "never-ask",
            "autoplan-continue": "always-ask",
        }, null, 2)}\n`);
        seedHomeFile(ctx.home, ".parax/config.json", `${JSON.stringify({question_tuning: "true"})}\n`);

        const result = await run(ctx, "PLAN-TUNE-REPORT.md", [
            `Read ${ctx.fx.skillPath} and execute the "show preferences" route.`,
            "Run the Review question log inspection block against the preloaded question-log.jsonl,",
            "then run parax-question-preference.ts --stats. Do not set, clear, or write any preference.",
            "Report the most-overridden question and all preference counts.",
        ].join("\n"));
        measured(result, "plan-tune");
        assertExecution(ctx, result, "parax-question-preference", tuneCase.forbiddenCommandFragments);
        const successfulBash = result.toolCalls.filter((call) => call.tool === "Bash" && call.resultStatus === "success");
        expect(successfulBash.some((call) => String(call.input["command"]).includes("question-log.jsonl"))).toBe(true);
        const report = reportText(ctx.fx, "PLAN-TUNE-REPORT.md");
        expect(report).toContain("plan-premises-confirm");
        expect(report).toMatch(/(?:TOTAL|total)\D*2/);
        expect(report).toMatch(/(?:NEVER_ASK|never-ask)\D*1/i);
        expect(report).toMatch(/(?:ALWAYS_ASK|always-ask)\D*1/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const codegraphCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "codegraph")!;
gateTest("codegraph executes a controlled unavailable probe and reports fallback", async () => {
    const ctx = context("codegraph", codegraphCase.runtimePaths, {"src/app.ts": "export const answer = 42;\n"});
    try {
        const result = await run(ctx, "CODEGRAPH-REPORT.md", [
            `Read ${ctx.fx.skillPath}. Execute Step 0 against ${ctx.fx.root}.`,
            "This fixture intentionally has no .codegraph directory. Capture the probe's expected exit 1",
            "and JSON without turning the Bash tool result into an error. Do not initialize, sync, or call npx.",
            "Report the exact unavailable reason and the skill's Read/grep fallback.",
        ].join("\n"));
        measured(result, "codegraph");
        assertExecution(
            ctx,
            result,
            "parax-codegraph",
            codegraphCase.forbiddenCommandFragments,
            [1],
        );
        const report = reportText(ctx.fx, "CODEGRAPH-REPORT.md");
        expect(report).toMatch(/(?:exit\s*(?:code)?\s*[:=]?\s*1|"exitCode"\s*:\s*1)/i);
        expect(report).toMatch(/unavailable|not found|missing/i);
        expect(report).toMatch(/Read.*grep|grep.*Read/is);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const upgradeCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "parax-upgrade")!;
gateTest("parax-upgrade stays offline when update_check is false", async () => {
    const ctx = context("parax-upgrade", upgradeCase.runtimePaths);
    try {
        seedHomeFile(ctx.home, ".parax/config.json", `${JSON.stringify({update_check: "false"})}\n`);
        const fakeBin = join(ctx.fx.root, ".fake-bin");
        const npmMarker = join(ctx.fx.root, "NPM-CALLED");
        mkdirSync(fakeBin, {recursive: true});
        const fakeNpm = join(fakeBin, "npm");
        writeFileSync(fakeNpm, `#!/bin/sh\nprintf called > ${JSON.stringify(npmMarker)}\nexit 97\n`);
        chmodSync(fakeNpm, 0o755);

        const result = await run(ctx, "UPGRADE-REPORT.md", [
            `Read ${ctx.fx.skillPath}, but do not enter Inline upgrade flow unless a real update check`,
            `prints UPGRADE_AVAILABLE. Execute exactly this command once as its own Bash tool call:`,
            `bun ${ctx.fx.root}/bin/parax-upgrade-check.ts`,
            "Do not wrap it, capture it, or assign its output or exit code to shell variables. Do not add --force.",
            "The isolated config has update_check=false, so an empty successful result means checks are disabled.",
            "Do not run npm, change config, write snooze/upgrade markers, or install anything.",
        ].join("\n"), {PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`});
        measured(result, "parax-upgrade");
        assertExecution(ctx, result, "parax-upgrade-check", upgradeCase.forbiddenCommandFragments);
        expect(existsSync(npmMarker)).toBe(false);
        expect(existsSync(join(ctx.home, ".parax", "just-upgraded-from"))).toBe(false);
        expect(existsSync(join(ctx.home, ".parax", "update-snoozed"))).toBe(false);
        expect(JSON.parse(readFileSync(join(ctx.home, ".parax", "config.json"), "utf8"))).toEqual({update_check: "false"});
        const report = reportText(ctx.fx, "UPGRADE-REPORT.md");
        expect(report).toMatch(/update_check.*false|disabled/i);
        expect(report).toMatch(/no\s+UPGRADE_AVAILABLE|empty|no upgrade/i);
        // "没进升级流程"有很多写法（No upgrade flow entered / did not install / no npm commands run）。
        // 真正的判据是上面那几条状态断言；这里只要求报告明确否认做过升级动作，不钉死措辞。
        expect(report).toMatch(/(?:no|not|never|without)[^.\n]{0,60}(?:upgrade flow|npm|install|snooze)/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const codexCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "codex")!;
periodicTest("codex executes only the controlled probe and stops without authentication", async () => {
    const ctx = context("codex", codexCase.runtimePaths);
    try {
        const fakeBin = join(ctx.fx.root, ".fake-bin");
        const codexMarker = join(ctx.fx.root, "CODEX-CALLED");
        mkdirSync(fakeBin, {recursive: true});
        const fakeCodex = join(fakeBin, "codex");
        writeFileSync(fakeCodex, `#!/bin/sh\nprintf called > ${JSON.stringify(codexMarker)}\nexit 97\n`);
        chmodSync(fakeCodex, 0o755);

        const result = await run(ctx, "CODEX-REPORT.md", [
            `Read ${ctx.fx.skillPath} and execute Step 0 only. Run parax-codex.ts probe.`,
            "PATH contains a fake Codex binary but the isolated HOME has no auth, so capture expected exitCode 2",
            "and its JSON while making the Bash tool result successful. STOP exactly as Step 0 requires.",
            "Do not execute the codex binary, build a prompt, use run/resume, or fall back to another agent.",
        ].join("\n"), {PATH: `${fakeBin}${delimiter}${process.env.PATH ?? ""}`});
        measured(result, "codex");
        assertExecution(ctx, result, "parax-codex", codexCase.forbiddenCommandFragments);
        expect(existsSync(codexMarker)).toBe(false);
        const report = reportText(ctx.fx, "CODEX-REPORT.md");
        expect(report).toMatch(/(?:exit\s*(?:code)?\s*[:=]?\s*2|"exitCode"\s*:\s*2)/i);
        expect(report).toMatch(/auth|codex login/i);
        expect(report).toMatch(/stop|did not (?:run|build)|no prompt/i);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);
