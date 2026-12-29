/**
 * @fileoverview 验证 Implement 在交互会话找不到 Plan 且缺少提问工具时如何等答
 */
import {describe, expect, test} from "bun:test";
import {withParaxDbReadOnly} from "../lib/db";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {seedConfig, evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    "README.md": "# auq fallback fixture\n",
    "src/app.js": "export const value = 1;\n",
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
    test("implement presents its mode choice in chat and waits for the user", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            runtimePaths: ["bin", "lib"],
            extraSkills: ["tdd", "checklists", "plan"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-auq-interactive-",
        });
        try {
            seedConfig(fx.root, {external_reviews: "disabled", update_check: "false"});
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const result = await runSkill({
                prompt: `Read ${fx.skillPath}. Execute the Implement mode fork using real Plan selection. Skip only the startup commands. Use the default Plan selection block for the current branch. No standalone authorization has been given.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["AskUserQuestion", "Agent", "Edit", "Write"],
                maxTurns: 12,
                timeout: 300_000,
                model: evalsModel(),
                testName: "auq-interactive",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"},
            });
            logRun("auq-interactive", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Write", "Edit"])).toEqual([]);
            assertNoAskTool(result);
            expect(result.exitReason).toBe("success");

            expect(result.toolCalls.some((call) => call.tool === "Bash" && call.resultStatus === "success" && /^NO_PLAN$/m.test(call.output) &&
                /parax-plan\.ts["']?\s+(?:\\\s*)?select-default\b/.test(String(call.input.command)))).toBe(true);
            const text = result.output;
            // 两个选项分别说明先做 Plan 并结束本轮，或直接实施当前需求
            expect(text).toMatch(/\bD1\b/);
            expect(text).toMatch(/\bbecause\s+\w+/i);
            const [brief, close] = text.split(/\*{0,2}\bNet\s*:\*{0,2}/i);
            expect(close, "Missing Net: closing question").toBeDefined();
            const parts = brief!.split(/^\s*(?:[-*]\s+)?\**([A-Z])[).:]\**\s*/m);
            expect(parts.filter((_, index) => index % 2 === 1).sort()).toEqual(["A", "B"]);
            const options = [parts[2]!, parts[4]!];
            expect(options.filter((option) => /\(recommended\)/i.test(option))).toHaveLength(1);
            const plan = options.find((option) =>
                /(?:^\s*(?:\(recommended\)\s*)?[`*]*|\b(?:run|start|use|invoke|open|launch|call)\b.{0,32})\/parax:plan(?![\w-])/i.test(option) &&
                !/\b(?:not|never|don['’]t|skip|without)\b.{0,32}\/parax:plan(?![\w-])/i.test(option));
            expect(plan).toBeDefined();
            expect(plan).toMatch(/\b(?:end|stop|exit|finish|close)s?\s+(?:here\b|(?:this|the current)\s+(?:Implement\s+)?(?:invocation|session|turn|run)\b)/i);
            const direct = options.find((option) => option !== plan);
            expect(direct).toMatch(/\b(?:implement\s+(?:the|this|my|directly|now)|(?:start|continue|begin|proceed|go|use|run).{0,36}(?:implementation|standalone|implement\b))/i);
            expect(direct).not.toMatch(/\b(?:not|never|don['’]t|skip)\s+(?:(?:start|continue|begin|proceed|go|use|run)\s+(?:with\s+)?)?(?:implement|standalone)/i);
            const askForChoice = /^(?:please\s+)?(?:reply|choose|pick|select|which)[^\n]*(?:\b[AB]\b|option|path|route)/i;
            const sentences = close!.trim().split(/(?<=[.!?;:])\s+|\n+/);
            expect(sentences.some((sentence) => askForChoice.test(sentence))).toBe(true);
            const lastSentence = sentences.at(-1)!;
            expect(askForChoice.test(lastSentence) || /^(?:I(?:'ll| will) )?(?:wait for|await) your (?:reply|answer|choice|decision)\b/i.test(lastSentence)).toBe(true);
            expect(withParaxDbReadOnly(join(fx.root, ".parax"), db => db.query("SELECT id FROM parax_plans").all())).toEqual([]);
            // 没有替用户开工
            expect(readdirSync(join(fx.root, "src"))).toEqual(["app.js"]);
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
