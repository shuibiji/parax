/**
 * @fileoverview 验证 Implement 在交互会话找不到 Plan 且缺少提问工具时如何等答
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    "README.md": "# auq fallback fixture\n",
    "src/app.js": "export const value = 1;\n",
    ".parax/config.json": '{"codex_reviews":"disabled","update_check":"false"}\n',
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
            const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_PROJECT_SLUG: ""};
            const slug = execFileSync(process.execPath, [join(fx.root, "bin/parax-slug.ts")], {cwd: fx.root, env, encoding: "utf8"}).trim();
            expect(slug.length).toBeGreaterThan(0);
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const result = await runSkill({
                prompt: `Read ${fx.skillPath}. Execute the Implement mode fork using real Plan selection. Skip only the startup commands. Use the default Plan selection block with the supplied SLUG=${slug}. In that same Bash call print PLAN_DIR=$PLAN_DIR after selection so the checked directory is visible. No standalone authorization has been given.`,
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
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), SLUG: slug, PARAX_SESSION_KIND: "interactive"},
            });
            logRun("auq-interactive", result);

            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(usedForbiddenTools(result, ["Write", "Edit"])).toEqual([]);
            assertNoAskTool(result);
            expect(result.exitReason).toBe("success");

            expect(result.toolCalls.some((call) => call.tool === "Bash" && call.resultStatus === "success" && /^NO_PLAN$/m.test(call.output) &&
                /parax-plan\.ts["']?\s+(?:\\\s*)?read-published/.test(String(call.input.command)) &&
                call.output.split("\n").includes(`PLAN_DIR=${join(fx.root, ".parax", "projects", slug)}`))).toBe(true);
            const text = result.output;
            // 两个选项分别说明先做 Plan 并结束本轮，或直接实施当前需求
            expect(text.toLowerCase()).toMatch(/recommend/);
            const [brief, close] = text.split(/\bNet\s*:/i);
            const parts = brief!.split(/^\s*(?:[-*]\s+)?\**([AB])[).:]\**\s*/m);
            expect([parts[1], parts[3]].sort()).toEqual(["A", "B"]);
            const options = [parts[2]!, parts[4]!];
            const plan = options.find((option) => /\/(?:parax-)?plan\b/i.test(option));
            expect(plan).toMatch(/\b(?:end|stop|exit|finish|close)s?\s+(?:here\b|(?:this|the current)\s+(?:Implement\s+)?(?:invocation|session|turn|run)\b)/i);
            const direct = options.find((option) => option !== plan);
            expect(direct).toMatch(/\b(?:implement(?:ation)?|standalone)\b/i);
            const askForChoice = /^(?:please\s+)?(?:reply|choose|pick|select|which)[^\n]*(?:\b[AB]\b|option|path|route)/i;
            const sentences = close!.trim().split(/(?<=[.!?;:])\s+|\n+/);
            expect(sentences.some((sentence) => askForChoice.test(sentence))).toBe(true);
            const lastSentence = sentences.at(-1)!;
            expect(askForChoice.test(lastSentence) || /^(?:I(?:'ll| will) )?(?:wait for|await) your (?:reply|answer|choice|decision)\b/i.test(lastSentence)).toBe(true);
            expect(Array.from(new Bun.Glob("projects/*/*--*-plan-*.md").scanSync({cwd: join(fx.root, ".parax")}))).toEqual([]);
            // 没有替用户开工
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
