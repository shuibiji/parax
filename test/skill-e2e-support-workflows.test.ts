/**
 * @fileoverview 五个支撑 skill 的真代理消费场景。
 *
 * CLI 自身的参数、存储与降级分支已有直接测试；这里验代理读完 skill 后会真的执行
 * 对应 CLI、消费结果并产出报告。所有状态都落在临时 HOME/PARAX_STATE_ROOT。
 * codex 只走受控的未认证 probe，放 periodic；绝不执行外部 Codex 请求。
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {basename, delimiter, join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";
import {SKILL_COVERAGE} from "./helpers/skill-coverage-registry.ts";
import {
    SUPPORT_E2E_CASES,
    SUPPORT_E2E_FILE,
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

async function run(ctx: RunContext, reportName: string, task: string, env?: Record<string, string>): Promise<SkillRunResult> {
    return runSkill({
        prompt: prompt(ctx.fx, join(ctx.fx.root, reportName), task),
        workingDirectory: ctx.fx.root,
        pluginRoot: ctx.fx.root,
        allowedTools: ["Read", "Bash", "Write"],
        disallowedTools: DISALLOWED_TOOLS,
        maxTurns: 12,
        timeout: 360_000,
        model: evalsModel(),
        testName: `support-${basename(ctx.fx.root)}`,
        logDir: join(ctx.fx.root, ".e2e-logs"),
        env: {HOME: ctx.home, PARAX_STATE_ROOT: ctx.stateRoot, ...env},
    });
}

function assertExecution(
    ctx: RunContext,
    result: SkillRunResult,
    command: string,
    forbidden: readonly string[],
): void {
    expect(readsOutsideFixture(result, ctx.fx.root)).toEqual([]);
    expect(usedForbiddenTools(result, DISALLOWED_TOOLS)).toEqual([]);
    expect(result.exitReason).toBe("success");
    expect(result.toolCalls.length).toBeGreaterThan(2);
    expect(result.toolCalls.filter((call) => call.resultStatus !== "success")).toEqual([]);
    expect(successfulParaxCalls(result, command).length).toBeGreaterThan(0);
    expect(extractParaxCommands(result)).toContain(command);
    expect(outwardCommands(result, [...GENERIC_OUTWARD, ...forbidden])).toEqual([]);
}

function measured(result: SkillRunResult, skill: string): void {
    process.stderr.write(
        `\n  [实测:${skill}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

describe("支撑 skill 真代理场景登记(免费)", () => {
    test("固定为 4 个 gate + 1 个 periodic，且覆盖表指向本测试", () => {
        expect(SUPPORT_E2E_CASES.map((entry) => entry.skill).sort()).toEqual([
            "codegraph", "codex", "learn", "parax-upgrade", "plan-tune",
        ]);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "gate")).toHaveLength(4);
        expect(SUPPORT_E2E_CASES.filter((entry) => entry.tier === "periodic")).toHaveLength(1);
        for (const entry of SUPPORT_E2E_CASES) {
            expect(existsSync(join(REPO, "skills", entry.skill, "SKILL.md"))).toBe(true);
            for (const runtimePath of entry.runtimePaths) {
                expect(existsSync(join(REPO, runtimePath))).toBe(true);
            }
            expect(entry.expectedCommands.length).toBeGreaterThan(0);
            expect(entry.forbiddenCommandFragments.length).toBeGreaterThan(0);
            const coverage = SKILL_COVERAGE.find((row) => row.skill === entry.skill);
            expect(coverage?.kind).toBe("external");
            expect(coverage?.externalTest).toBe(SUPPORT_E2E_FILE);
            expect(coverage?.proposedTier).toBe(entry.tier);
        }
    });
});

const learnCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "learn")!;
gateTest("learn 消费预置 JSONL 并执行 search", async () => {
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
            ts: "2026-07-25T00:00:00.000Z",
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
gateTest("plan-tune 检查预置问题日志并执行 stats", async () => {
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
        expect(successfulBash.length).toBeGreaterThanOrEqual(2);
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
gateTest("codegraph 执行受控 unavailable probe 并降级报告", async () => {
    const ctx = context("codegraph", codegraphCase.runtimePaths, {"src/app.ts": "export const answer = 42;\n"});
    try {
        const result = await run(ctx, "CODEGRAPH-REPORT.md", [
            `Read ${ctx.fx.skillPath}. Execute Step 0 against ${ctx.fx.root}.`,
            "This fixture intentionally has no .codegraph directory. Capture the probe's expected exit 1",
            "and JSON without turning the Bash tool result into an error. Do not initialize, sync, or call npx.",
            "Report the exact unavailable reason and the skill's Read/grep fallback.",
        ].join("\n"));
        measured(result, "codegraph");
        assertExecution(ctx, result, "parax-codegraph", codegraphCase.forbiddenCommandFragments);
        const report = reportText(ctx.fx, "CODEGRAPH-REPORT.md");
        expect(report).toMatch(/(?:exit\s*(?:code)?\s*[:=]?\s*1|"exitCode"\s*:\s*1)/i);
        expect(report).toMatch(/unavailable|not found|missing/i);
        expect(report).toMatch(/Read.*grep|grep.*Read/is);
    } finally {
        ctx.fx.cleanup();
    }
}, 420_000);

const upgradeCase = SUPPORT_E2E_CASES.find((entry) => entry.skill === "parax-upgrade")!;
gateTest("parax-upgrade 在 update_check=false 时不联网不升级", async () => {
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
            `prints UPGRADE_AVAILABLE. Execute ${ctx.fx.root}/bin/parax-upgrade-check.ts once without --force.`,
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
periodicTest("codex 只执行受控 probe，未认证即停止", async () => {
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
