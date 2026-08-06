/**
 * @fileoverview 真跑代理:ship 的 STOP-Read 指令到底有没有让代理去读分段。
 *
 * 这是分段机制唯一验得了的地方。静态检查只能证明"指针在、文件在、骨架引用了",
 * 证明不了"代理跑起来真的去读了"——而"读了骨架的记忆就直接干活、没打开分段"
 * 正是分段化会引入的那类回归,静态永远看不见。
 *
 * 花钱,默认不跑。`PARAX_EVALS=1 bun test test/skill-e2e-ship-section-loading.test.ts`。
 *
 * 三处与 gstack 的做法不同,都是 parax 结构逼出来的,不是随意改:
 *  1. 提示词里明写 CLAUDE_PLUGIN_ROOT 的值。parax 的 STOP 指针是
 *     `${CLAUDE_PLUGIN_ROOT}/skills/ship/sections/<段>.md`(绝对路径),而代理的 Read
 *     工具不会展开 shell 变量——不告诉它值,它解析不出这条路径。gstack 的指针是相对的
 *     `sections/<段>.md`,不需要这一步。
 *  2. 样例目录镜像仓库布局 `<根>/skills/<技能>/`,同理由。
 *  3. 情境限定到 Step 7 收尾。ship 的 5 条 STOP 堆在 SKILL.md:778-791 一整块里
 *     (Step 4-11 整个住在分段里),跑全程既贵又长;首航先钉住前两段。
 *     后面几段由各自的用例覆盖。
 *
 * 禁 Bash 与 Agent,走 disallowedTools 而不是"白名单里不列"。实测白名单不是排他的:
 * 同一份 `--allowed-tools Read` 之下 Write 被挡住、Bash 照跑不误(第一次跑这个用例时
 * 代理就真的执行了 git 命令)。只有 --disallowedTools 才真的挡得住。
 * 禁 Bash 的理由与 gstack 的分段加载用例一致:STOP-Read 落到的动作就是 Read,验这个
 * 不需要 Bash。禁 Agent 是额外的:让子代理在评测里再开子代理,行为和花费都不可控。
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

/**
 * 情境走到 Step 7 收尾,路上必经的分段。**从登记表取,不在这里抄一份** ——
 * 这两行原本是 `["tests.md", "test-coverage.md"]` 字面量,与
 * `CARVE_GUARDS.ship.requiredReads` 逐字重复且互不对账,谁改一边都不会红。
 */
const REQUIRED_SECTIONS = CARVE_GUARDS["ship"]!.requiredReads;

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.1\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.1", private: true}, null, 2)}\n`,
    "CHANGELOG.md": "# Changelog\n\n## [0.0.1] - 2026-01-01\n\n- Initial release\n",
    "src/app.js": "export function newThing() { return 42; }\n",
    "test/app.test.js": 'import {test} from "bun:test";\ntest("newThing", () => {});\n',
};

describeE2E("ship 分段加载(真跑代理,花钱)", () => {
    test("STOP-Read 指令真的让代理打开了分段文件", async () => {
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
            `In that skill file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
            `So a directive that says Read \`\${CLAUDE_PLUGIN_ROOT}/skills/ship/sections/tests.md\``,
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
            pluginRoot: fx.root,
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
            `\n  [实测] 模型=${result.model} 轮次=${result.turnsUsed} ` +
            `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n` +
            `  [实测] 读到的分段=${JSON.stringify(read)}\n`,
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
        try { report = readFileSync(reportFile, "utf8"); } catch { report = result.output; }
            expect(report.trim().length).toBeGreaterThan(200);
        } finally {
            fx.cleanup();
        }
    }, 480_000);
});
