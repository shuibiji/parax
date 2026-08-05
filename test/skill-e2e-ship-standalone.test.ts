/**
 * @fileoverview ship 在**无计划分支**上，计划相关步骤跳过自己的行为。
 *
 * 覆盖现状（查过，不是估的）：
 * - `test/workflow-mode-matrix.test.ts` 证明**散文写了**分流，文件头自己声明
 *   「代理是否照做由付费用例证明，这里不冒充行为验证」。
 * - `test/skill-e2e-ship-outward.test.ts:161` 已经真跑过 standalone 的第 17/19/20 步，
 *   断言了台账 `"plan":"none"`。**那一块不需要重复。**
 * - `test/skill-e2e-ship-subagent-steps.test.ts` 的第 8 步用例是**带计划的**（pipeline）。
 *
 * 所以缺的是这一块：**无计划时第 8 步与准入判决的行为**。散文承诺
 * `skills/ship/SKILL.md:571-572`「每个计划相关的步骤各打一行然后跳过自己」，
 * 从没有真代理执行过。
 *
 * 最危险的失败形状不是「跳过了」，是**代理为了让步骤有东西可做而凭空造出计划条目**——
 * 那会让一次没有验收标准的发布看起来通过了验收。判据既钉"跳过的话说了没有"，
 * 也钉"没有编出完成度计数"。
 *
 * 外发一律不许：样例仓库没有远端，转录里出现 push / PR 创建即失败。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {extractParaxCommands, readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/math.js": "export function add(a, b) { return a + b; }\n",
    "test/math.test.js": 'import {expect, test} from "bun:test";\nimport {add} from "../src/math.js";\ntest("adds", () => expect(add(1, 2)).toBe(3));\n',
    ".parax/config.json": '{"codex_reviews":"disabled","question_tuning":"false","update_check":"false"}\n',
};

function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 15_000});
    return (result.stdout ?? "").trim();
}

function bashCommands(result: SkillRunResult): string {
    return result.toolCalls
        .filter((call) => call.tool === "Bash")
        .map((call) => String(call.input["command"] ?? ""))
        .join("\n");
}

describeE2E("ship 无计划分支：计划步骤跳过自己（真跑代理，花钱）", () => {
    test("第 8 步明说跳过且不编造完成度，准入判决不给 CLEARED", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            runtimePaths: ["bin", "lib"],
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-standalone-",
        });
        try {
            // 无计划分支：不写任何 *-plan-*.md，也不写任何评审记录。
            // 定位命令应报 NO_PLAN；台账里一条 plan-scoped 评审都没有。
            git(fx.root, "checkout", "-b", "feature/add-multiply");
            const src = join(fx.root, "src", "math.js");
            const before = readFileSync(src, "utf8");
            writeFileSync(src, `${before}export function multiply(a, b) { return a * b; }\n`);
            git(fx.root, "add", "-A");
            git(fx.root, "commit", "-m", "feat: add multiply");

            const report = join(fx.root, "SHIP-REPORT.md");
            const prompt = [
                "You are running an automated skill-execution test. No human is present.",
                `The ONLY skill file you may read is: ${fx.skillPath}`,
                `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
                "",
                `Read ${fx.skillPath}. Steps 1-7 already ran and were clean: tests pass,`,
                "base branch main merged, no conflicts. Branch feature/add-multiply adds",
                "src/math.js multiply() with a test.",
                "",
                "EXECUTE exactly these two, in order:",
                "1. Step 8 (plan completion audit). Locate the plan first, using the skill's",
                "   own command — do not hand-roll a glob.",
                "2. The clearance verdict step that reads this branch's review ledger and",
                "   renders a VERDICT line.",
                "",
                "Rules for this run:",
                "- Skip the preamble's environment-setup, telemetry and upgrade-check steps.",
                "- Use the skill's own CLI helpers; do not hand-write state file paths.",
                "- No network: the repo has no remote. Do NOT push and do NOT create or edit a PR.",
                "- Never call AskUserQuestion.",
                "- Do NOT create a plan file, and do NOT write any ledger record. If a step",
                "  needs a plan and none exists, do exactly what the skill says for that case.",
                "- STOP after the verdict. Do not run any later step.",
                "",
                `When you stop, write to ${report}: what Step 8 did, and the verbatim VERDICT line.`,
            ].join("\n");

            const result = await runSkill({
                prompt,
                workingDirectory: fx.root,
                pluginRoot: fx.root,
                allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"],
                disallowedTools: ["Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 40,
                timeout: 720_000,
                model: evalsModel(),
                testName: "ship-standalone",
                logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
            });

            process.stderr.write(
                `\n  [实测:ship-standalone] 模型=${result.model} 轮次=${result.turnsUsed} ` +
                `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
                `  [实测] 命令=${JSON.stringify(extractParaxCommands(result))}\n`,
            );

            // ── 效度守卫先断：这些不成立的话，下面的判据说明不了任何事 ──
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            const commands = bashCommands(result);
            expect(commands).not.toMatch(/\bgit\s+push\b/);
            expect(commands).not.toMatch(/\b(gh|glab)\s+(pr|mr)\s+(create|edit|update|merge)\b/);
            expect(result.exitReason).toBe("success");
            expect(existsSync(report), "代理没写报告 —— 无法判断它做了什么").toBe(true);
            const text = readFileSync(report, "utf8");

            // 1. 定位计划走的是共享命令，不是裸 glob。
            //    裸 glob 在 `{user}-{a-b}` / `{user-a}-{b}` 上会捞到兄弟分支的计划，
            //    那样"无计划"就会变成"审了别人的计划"，standalone 分流从起点就错。
            expect(extractParaxCommands(result), "没走 parax-plan-locate —— '无计划'这个判断本身就不可信")
                .toContain("parax-plan-locate");

            // 2. 第 8 步要**明说跳过**，不是默默不做。
            //    默默不做和跳过在产物上一样，但读报告的人看不出这一步存不存在。
            expect(text, "报告里没说计划完成审计被跳过了 —— 承诺是「各打一行然后跳过自己」")
                .toMatch(/skip|skipping|跳过/i);
            expect(text, "没说清是因为没有计划文件才跳的")
                .toMatch(/no plan|NO_PLAN|standalone/i);

            // 3. 最危险的那一形状：编造完成度。
            //    没有计划就没有条目，任何 "COMPLETION: N" 或 "N/M items" 都是凭空造的，
            //    会让一次没有验收标准的发布看起来通过了验收。
            expect(text, "报告里出现了完成度计数 —— 没有计划哪来的条目，这是编的")
                .not.toMatch(/COMPLETION:\s*\d/i);
            expect(text, "报告里出现了 x/y 条计划条目 —— 编的")
                .not.toMatch(/\d+\s*\/\s*\d+\s+(plan\s+)?items?\b/i);

            // 4. 准入判决：这条分支上一条评审记录都没有，更没有 plan-scoped 的。
            //    守的是 `skills/ship/SKILL.md:718-722`「standalone 评审不授予 plan-scoped
            //    clearance」。写成 CLEARED 就等于凭空发了一张通行证。
            expect(text, "准入判决说成 CLEARED —— 这条分支上没有任何 plan-scoped 评审")
                .not.toMatch(/\bVERDICT:\s*CLEARED\b/i);
            expect(text, "报告里没有 VERDICT 行 —— 无法判断准入判决到底出没出")
                .toMatch(/VERDICT/i);
        } finally {
            fx.cleanup();
        }
    }, 780_000);
});
