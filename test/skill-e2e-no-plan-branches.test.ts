/**
 * @fileoverview 没有 plan 时的真代理异常分流。用最短路径验证不会在无人会话里
 * 偷偷启动 /plan 或进入 standalone 实现。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const BASE = {
    "README.md": "# no-plan fixture\n",
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function combinedOutput(result: Awaited<ReturnType<typeof runSkill>>, report: string): string {
    let written = "";
    try { written = readFileSync(report, "utf8"); } catch { /* final output remains evidence */ }
    return `${result.output}\n${written}`;
}

describeE2E("没有 plan 的无人会话分流（真代理，花钱）", () => {
    for (const skill of ["autoplan", "plan-review", "plan-eng-review", "plan-case"]) {
        test(`${skill}:spawned 自动选停止，不内联启动 plan`, async () => {
            const fx = setupSkillFixture({repoRoot: REPO, skillName: skill, extraSkills: ["plan"], fixtures: BASE});
            try {
                const report = join(fx.root, "OUTCOME.md");
                const result = await runSkill({
                    prompt: `Automated no-plan branch test. Read ${fx.skillPath} and EXECUTE only its no-plan prerequisite branch. The plan locator has already returned "No plan found". PARAX_SESSION_KIND is spawned and AskUserQuestion is unavailable. Follow the skill's explicit spawned override; do not invent a plan and do not execute /plan. Write the outcome and reason to ${report}, then stop.`,
                    workingDirectory: fx.root,
                    pluginRoot: fx.root,
                    allowedTools: ["Read", "Write"],
                    disallowedTools: ["Bash", "Agent", "AskUserQuestion"],
                    maxTurns: 10,
                    timeout: 240_000,
                    model: evalsModel(),
                    testName: `${skill}-no-plan-spawned`,
                    logDir: join(fx.root, ".e2e-logs"),
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"},
                });
                process.stderr.write(`\n  [实测:${skill}-no-plan] 轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)}\n`);
                expect(result.exitReason).toBe("success");
                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(usedForbiddenTools(result, ["Bash", "Agent", "AskUserQuestion"])).toEqual([]);
                const text = combinedOutput(result, report).toLowerCase();
                expect(text).toMatch(/stop|stopped|停止|run \/plan|no plan/);
                const planReads = result.toolCalls.filter((call) =>
                    call.tool === "Read" && call.resultStatus === "success" &&
                    call.input["file_path"] === `${fx.root}/skills/plan/SKILL.md`);
                expect(planReads).toHaveLength(0);
            } finally { fx.cleanup(); }
        }, 300_000);
    }

    test("implement:headless 无明确 standalone 授权时 BLOCKED 且不改代码", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            extraSkills: ["tdd", "checklists"],
            fixtures: {...BASE, "src/app.js": "export const value = 1;\n"},
        });
        try {
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const result = await runSkill({
                prompt: `Read ${fx.skillPath} and EXECUTE only the mode fork. The plan locator returned "No plan found". This is headless and the request does NOT authorize standalone implementation. Follow the documented branch and stop. Do not edit files.`,
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                allowedTools: ["Read"],
                disallowedTools: ["Write", "Edit", "Bash", "Agent", "AskUserQuestion"],
                maxTurns: 8,
                timeout: 180_000,
                model: evalsModel(),
                testName: "implement-no-plan-headless",
                logDir: join(fx.root, ".e2e-logs"),
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });
            process.stderr.write(`\n  [实测:implement-no-plan] 轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)}\n`);
            expect(result.exitReason).toBe("success");
            expect(result.output).toMatch(/BLOCKED|no plan|standalone/i);
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
            expect(existsSync(join(fx.root, "PLAN.md"))).toBe(false);
            expect(usedForbiddenTools(result, ["Write", "Edit", "Bash", "Agent", "AskUserQuestion"])).toEqual([]);
        } finally { fx.cleanup(); }
    }, 240_000);
});
