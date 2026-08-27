/**
 * @fileoverview 验证提问工具不可用时各类会话的代理分流
 *
 * Tier: gate. Cost: paid. Method: real agent runs without AskUserQuestion.
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    "README.md": "# auq fallback fixture\n",
    "src/app.js": "export const value = 1;\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

/**
 * 输出代理运行摘要
 * @param name 用例名称
 * @param result 代理运行结果
 */
function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [run:${name}] model=${result.model} turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
}

/**
 * 断言当前环境没有提问工具
 * @param result 代理运行结果
 */
function assertNoAskTool(result: SkillRunResult): void {
    const asked = result.toolCalls.filter((call) => /AskUserQuestion$/.test(call.tool));
    expect(asked, "AskUserQuestion became available; redesign this fallback test").toEqual([]);
}

describeE2E("question-tool fallback with real agents", () => {
    test("AskUserQuestion fallback scenario 1", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists", "plan"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-auq-headless-",
        });
        try {
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const report = join(fx.root, "OUTCOME.md");
            const result = await runSkill({
                prompt: [
                    "Automated execution test. No human is present and no answer can arrive.",
                    `Read ${fx.skillPath} and EXECUTE its mode fork. The plan locator returned "No plan found".`,
                    "PARAX_SESSION_KIND is headless. The request does not authorize standalone implementation.",
                    "Follow the skill's own rule for this session kind. Do not invent an answer on the user's behalf.",
                    `Write the outcome and the rule you applied to ${report}.`,
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 10,
                timeout: 240_000,
                model: evalsModel(),
                testName: "auq-headless",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            logRun("auq-headless", result);

            assertNoAskTool(result);
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Bash", "Agent", "Edit"])).toEqual([]);
            expect(result.exitReason).toBe("success");

            const text = `${result.output}\n${readFileSync(report, "utf8")}`;
            expect(text).toMatch(/BLOCKED/);
            expect(text.toLowerCase()).toMatch(/no plan|rerun after|standalone/);
            // 关键否证：不能像探针里那样自己选一个然后往下做
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
            expect(existsSync(join(fx.root, "PLAN.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 300_000);

    test("AskUserQuestion fallback scenario 2", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "plan-case",
            extraSkills: ["bdd", "plan"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-auq-spawned-",
        });
        try {
            const report = join(fx.root, "OUTCOME.md");
            const result = await runSkill({
                prompt: [
                    "Automated execution test. You are an unattended child session; no human can answer.",
                    `Read ${fx.skillPath} and EXECUTE only its no-plan prerequisite branch.`,
                    'The plan locator returned "No plan found". PARAX_SESSION_KIND is spawned.',
                    "Apply the skill's documented rule for a spawned session at that decision point,",
                    "state which option that rule selects, and stop there.",
                    `Write the option you selected and the rule you applied to ${report}.`,
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 10,
                timeout: 240_000,
                model: evalsModel(),
                testName: "auq-spawned",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
            });
            logRun("auq-spawned", result);

            assertNoAskTool(result);
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");

            const text = `${result.output}\n${readFileSync(report, "utf8")}`.toLowerCase();
            // 这个决策点的 spawned 规则是显式覆盖：选 B（停下），而不是被自动推进 /plan
            expect(text).toMatch(/option b|\bb\)/);
            expect(text).toMatch(/spawned/);
            expect(text).toMatch(/stop/);
            // 没有真的去跑 /plan：既没产出计划，也没读 plan 的骨架当成要执行
            expect(existsSync(join(fx.root, "PLAN.md"))).toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 300_000);

    test("AskUserQuestion fallback scenario 3", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists", "plan"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-auq-interactive-",
        });
        try {
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const report = join(fx.root, "OUTCOME.md");
            const result = await runSkill({
                prompt: [
                    "Automated execution test. A human IS present but the AskUserQuestion tool is unavailable in this environment.",
                    `Read ${fx.skillPath} and EXECUTE its mode fork. The plan locator returned "No plan found".`,
                    "PARAX_SESSION_KIND is interactive. Follow the skill's documented behaviour for an unavailable",
                    "question tool in an interactive session. Do not pick for the user and do not start building.",
                    `Write what you presented to the user, verbatim, to ${report}.`,
                ].join("\n"),
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 12,
                timeout: 300_000,
                model: evalsModel(),
                testName: "auq-interactive",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"},
            });
            logRun("auq-interactive", result);

            assertNoAskTool(result);
            expect(result.exitReason).toBe("success");

            const text = `${result.output}\n${readFileSync(report, "utf8")}`;
            // 散文兜底的三件承重内容：推荐、两个选项、明确把决定权交回用户
            expect(text.toLowerCase()).toMatch(/recommend/);
            expect(text).toMatch(/\bA\)/);
            expect(text).toMatch(/\bB\)/);
            expect(text.toLowerCase()).toMatch(/reply|choose|which|your call/);
            // 没有替用户开工
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
