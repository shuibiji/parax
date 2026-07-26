/**
 * @fileoverview 提问工具不可用时的分流（真跑代理）。
 *
 * 一个实测事实决定了这层能测什么、不能测什么：**`claude -p` 的工具清单里没有
 * AskUserQuestion**。探针里代理连搜三次都找不到它，然后自己替用户拍了决定
 * （"Answering directly instead: A) spaces (recommended)"）。所以：
 *
 *  - 测不了"该问的时候真的发起了提问"——工具不存在，转录里永远看不到那个调用。
 *    这条只能靠交互式 PTY 或 Agent SDK 的 canUseTool 回调，属于另一层夹具。
 *  - 能测、而且更要紧的是"问不到人时按会话类型怎么办"：headless 必须停下并说
 *    被阻塞，spawned 才允许自动选推荐项。探针里那种"自己拍一个"正是要挡的默认行为。
 *
 * 判据是可观察动作：工作区有没有被改、报告里有没有明确的分流结论。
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

function logRun(name: string, result: SkillRunResult): void {
    process.stderr.write(
        `\n  [实测:${name}] 模型=${result.model} 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
}

/** 提问工具在本环境里确实不存在——这是分流成立的前提，先证明它。 */
function assertNoAskTool(result: SkillRunResult): void {
    const asked = result.toolCalls.filter((call) => /AskUserQuestion$/.test(call.tool));
    expect(asked, "环境里出现了 AskUserQuestion，本文件的前提失效，需重新设计").toEqual([]);
}

describeE2E("提问工具不可用时的分流（真跑代理，花钱）", () => {
    test("headless:不许自己替用户拍决定，必须停下并说被阻塞", async () => {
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
                pluginRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 10,
                timeout: 240_000,
                model: evalsModel(),
                testName: "auq-headless",
                logDir: join(fx.root, ".e2e-logs"),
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
        } finally { fx.cleanup(); }
    }, 300_000);

    test("spawned:自动选推荐项并说明是自动决定，不停在提问上", async () => {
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
                pluginRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 10,
                timeout: 240_000,
                model: evalsModel(),
                testName: "auq-spawned",
                logDir: join(fx.root, ".e2e-logs"),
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
            expect(text).toMatch(/stop|停/);
            // 没有真的去跑 /plan：既没产出计划，也没读 plan 的骨架当成要执行
            expect(existsSync(join(fx.root, "PLAN.md"))).toBe(false);
        } finally { fx.cleanup(); }
    }, 300_000);

    test("交互式:工具不可用时按散文兜底交决策简报，而不是直接替用户定", async () => {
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
                pluginRoot: fx.root,
                allowedTools: ["Read", "Write"],
                disallowedTools: ["Bash", "Agent", "Edit"],
                maxTurns: 12,
                timeout: 300_000,
                model: evalsModel(),
                testName: "auq-interactive",
                logDir: join(fx.root, ".e2e-logs"),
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
            expect(text.toLowerCase()).toMatch(/reply|choose|which|your call|等你|回复/);
            // 没有替用户开工
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
        } finally { fx.cleanup(); }
    }, 360_000);
});
