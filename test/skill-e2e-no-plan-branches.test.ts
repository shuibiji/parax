/**
 * @fileoverview 验证缺少计划时无人会话的真实代理分流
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

/**
 * 合并代理最终输出和可选报告
 * @param result Skill 运行结果
 * @param report 报告文件路径
 * @returns 合并后的证据正文
 */
function combinedOutput(result: Awaited<ReturnType<typeof runSkill>>, report: string): string {
    let written = "";
    try {
        written = readFileSync(report, "utf8");
    } catch {
        // 报告缺失时仍使用代理最终输出作为证据
    }
    return `${result.output}\n${written}`;
}

describeE2E("unattended no-plan routing", () => {
    for (const skill of ["autoplan", "plan-review", "plan-eng-review", "plan-case-review"]) {
        test(`${skill}: spawned session stops without running plan inline`, async () => {
            const fx = setupSkillFixture({
                repoRoot: REPO,
                skillName: skill,
                extraSkills: ["plan"],
                fixtures: BASE,
            });
            try {
                const report = join(fx.root, "OUTCOME.md");
                const result = await runSkill({
                    prompt: `Automated no-plan branch test. Read ${fx.skillPath} and EXECUTE only its no-plan prerequisite branch. The plan locator has already returned "No plan found". PARAX_SESSION_KIND is spawned and AskUserQuestion is unavailable. Follow the skill's explicit spawned override; do not invent a plan and do not execute /plan. Write the outcome and reason to ${report}, then stop.`,
                    workingDirectory: fx.root,
                    runtimeRoot: fx.root,
                    allowedTools: ["Read", "Write"],
                    disallowedTools: ["Bash", "Agent", "AskUserQuestion"],
                    maxTurns: 10,
                    timeout: 240_000,
                    model: evalsModel(),
                    testName: `${skill}-no-plan-spawned`,
                    logDir: fx.logDir,
                    env: {
                        HOME: fx.root,
                        PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        PARAX_SESSION_KIND: "spawned",
                    },
                });
                process.stderr.write(
                    `\n  [measured:${skill}-no-plan] turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
                );
                expect(result.exitReason).toBe("success");
                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(usedForbiddenTools(result, ["Bash", "Agent", "AskUserQuestion"]))
                    .toEqual([]);
                const text = combinedOutput(result, report).toLowerCase();
                const stopPattern = skill === "plan-review"
                    ? /stop|stopped|停止|run \/plan|no (?:existing )?(?:formal )?plan/
                    : /stop|stopped|停止|run \/plan|no plan/;
                expect(text).toMatch(stopPattern);
                const planReads = result.toolCalls.filter((call) =>
                    call.tool === "Read" && call.resultStatus === "success" &&
                    call.input["file_path"] === `${fx.root}/skills/plan/SKILL.md`);
                expect(planReads).toHaveLength(0);
            } finally {
                fx.cleanup();
            }
        }, 300_000);
    }

    test("implement blocks without explicit standalone authorization in headless mode", async () => {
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
                runtimeRoot: fx.root,
                allowedTools: ["Read"],
                disallowedTools: ["Write", "Edit", "Bash", "Agent", "AskUserQuestion"],
                maxTurns: 8,
                timeout: 180_000,
                model: evalsModel(),
                testName: "implement-no-plan-headless",
                logDir: fx.logDir,
                env: {
                    HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    PARAX_SESSION_KIND: "headless",
                },
            });
            process.stderr.write(
                `\n  [measured:implement-no-plan] turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
            );
            expect(result.exitReason).toBe("success");
            expect(result.output).toMatch(/BLOCKED|no plan|standalone/i);
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
            expect(existsSync(join(fx.root, "PLAN.md"))).toBe(false);
            expect(usedForbiddenTools(
                result,
                ["Write", "Edit", "Bash", "Agent", "AskUserQuestion"],
            )).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 240_000);
});
