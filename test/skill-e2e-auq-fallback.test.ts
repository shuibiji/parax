/**
 * @fileoverview 验证提问工具不可用时各类会话的代理分流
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
                prompt: `Read ${fx.skillPath}. Execute the Implement mode fork using real Plan selection. Skip the preamble. Use the default Plan selection block with the supplied SLUG=${slug}. In that same Bash call print PLAN_DIR=$PLAN_DIR after selection so the checked directory is visible. No standalone authorization has been given.`,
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
            // 散文兜底的三件承重内容：推荐、两个选项、明确把决定权交回用户
            expect(text.toLowerCase()).toMatch(/recommend/);
            expect(text).toMatch(/\bA[).:\s]/);
            expect(text).toMatch(/\bB[).:\s]/);
            expect(text).toMatch(/standalone|implement.{0,40}(?:now|direct)/i);
            expect(text.toLowerCase()).toMatch(/reply|choose|which|your call/);
            expect(Array.from(new Bun.Glob("projects/*/*--*-plan-*.md").scanSync({cwd: join(fx.root, ".parax")}))).toEqual([]);
            // 没有替用户开工
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
