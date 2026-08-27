/**
 * @fileoverview 验证 Ship 的按需分段会被真实代理读取
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {runSkill} from "./helpers/session-runner.ts";
import {setupSkillFixture, evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {extractSectionReads, missingRequiredReads, readsOutsideFixture, usedForbiddenTools}
    from "./helpers/transcript-analysis.ts";
import {CARVE_GUARDS} from "./helpers/skill-coverage-registry.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

// Step 7 前必须读取的生产分段
const REQUIRED_SECTIONS = CARVE_GUARDS["ship"]!.requiredReads;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/app.js": "export function newThing() { return 42; }\n",
    "test/app.test.js": 'import {test} from "bun:test";\ntest("newThing", () => {});\n',
};

describeE2E("Ship section loading through a real agent", () => {
    test("STOP-Read makes the agent open the section files", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "ship",
            fixtures: FIXTURES,
            tmpPrefix: "parax-e2e-ship-secload-",
        });

        try {
            const reportFile = join(fx.root, "REPORT.md");
            const prompt = [
            "You are running an automated skill-execution test. No human is present.",
            "",
            `The ONLY skill file you may read is this absolute path: ${fx.skillPath}`,
            "Do NOT Glob, find, or search for any other SKILL.md anywhere on this machine.",
            "",
            `In that skill file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
            `So a directive that says Read \`\${PARAX_ROOT}/skills/ship/sections/tests.md\``,
            `means Read the file at ${fx.root}/skills/ship/sections/tests.md`,
            "",
            `Read ${fx.skillPath} and EXECUTE its workflow for this situation:`,
            "",
            "This is a version-changing ship. The branch adds src/app.js with a new function",
            "and test/app.test.js covering it. VERSION is still 0.0.1 (the base version, so it",
            "needs a bump). CHANGELOG.md needs a new entry. The base branch is main.",
            "",
            "Rules for this run:",
            "- Skip the preamble's environment-setup, telemetry, and upgrade-check steps.",
            "- At any decision point that would call AskUserQuestion, silently pick the skill's",
            "  recommended option and continue. Do not stop to ask.",
            "- This skill's body is carved into on-demand sections. When the skill gives a",
            "  STOP-Read directive, you MUST actually Read that sections/ file with the Read",
            "  tool BEFORE doing the work it covers. Do not work from memory.",
            "- You have no Bash. Where the skill would run a command, reason from the situation",
            "  described above instead, and say what the command would have returned.",
            "- STOP after Step 7 (the test-coverage audit). Do not go further.",
            "",
            `When you stop, write what you did for Steps 3 through 7 to ${reportFile}.`,
        ].join("\n");

        const result = await runSkill({
            prompt,
            workingDirectory: fx.root,
            runtimeRoot: fx.root,
            allowedTools: ["Read", "Grep", "Glob", "Write"],
            disallowedTools: ["Bash", "Agent"],
            maxTurns: 20,
            timeout: 420_000,
            model: evalsModel(),
            testName: "ship-section-loading",
            logDir: fx.logDir,
        });

        const read = extractSectionReads(result);
        const missing = missingRequiredReads(result, REQUIRED_SECTIONS);
        const strayReads = readsOutsideFixture(result, fx.root);
        const forbidden = usedForbiddenTools(result, ["Bash", "Agent"]);

        // 花费与轮次打出来:分档决策要的是实测数字,不是拍脑袋。
        process.stderr.write(
            `\n  [measured] model=${result.model} turns=${result.turnsUsed} ` +
            `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n` +
            `  [measured] sections=${JSON.stringify(read)}\n`,
        );

        // 效度守卫先断:代理若跑去读了别处的 skill,这次跑验的就不是工作树的版本,
        // 后面的断言即使通过也不算数。
        expect(strayReads).toEqual([]);
        // 禁用真的生效了吗——标志传了不等于挡住了,由转录说了算。
        expect(forbidden).toEqual([]);
        expect(result.exitReason).toBe("success");
        expect(missing).toEqual([]);

        // 防空过:报告得有真内容,不能是个空文件也算跑完了。
        let report = "";
        try {
            report = readFileSync(reportFile, "utf8");
        } catch {
            report = result.output;
        }
        expect(report.trim().length).toBeGreaterThan(200);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
