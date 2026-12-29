/**
 * @fileoverview 验证缺少计划时无人会话的真实代理分流
 */
import {describe, expect, test} from "bun:test";
import {bunScriptArgs, commandInvocations} from "./helpers/command-file-operands.ts";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {configurePlanning, evalsEnabled, evalsModel, publishedPlans, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";
import {readsOutsideFixture, usedForbiddenTools} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const BASE = {
    "README.md": "# no-plan fixture\n",
};

describeE2E("unattended no-plan routing", () => {
    test("implement blocks without explicit standalone authorization in spawned mode", async () => {
        const fx = setupSkillFixture({
            repoRoot: REPO,
            skillName: "implement",
            runtimePaths: ["bin", "lib"],
            extraSkills: ["tdd", "checklists"],
            fixtures: {...BASE, "src/app.js": "export const value = 1;\n"},
        });
        try {
            const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_PROJECT_SLUG: "", PARAX_SESSION_KIND: "spawned"};
            configurePlanning(env.PARAX_STATE_ROOT, "disabled");
            const before = readFileSync(join(fx.root, "src/app.js"), "utf8");
            const result = await runSkill({
                prompt: `Read ${fx.skillPath} and EXECUTE only the mode fork. Run Plan selection; skip the preamble. Run the default Plan selection block with its marker comments intact. The request does not authorize standalone implementation.`,
                workingDirectory: fx.root,
                runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                availableTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion"],
                maxTurns: 8,
                timeout: 180_000,
                model: evalsModel(),
                testName: "implement-no-plan-spawned",
                logDir: fx.logDir,
                env,
            });
            process.stderr.write(
                `\n  [measured:implement-no-plan] turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
            );
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            expect(result.exitReason).toBe("success");
            const selections = result.toolCalls.filter(call => !call.subagentOf && call.tool === "Bash").flatMap(call =>
                commandInvocations(String(call.input.command)).filter(argv => bunScriptArgs(argv, "parax-plan.ts")[0] === "select-default")
                    .map(() => call));
            expect(selections).toHaveLength(1);
            const selected = selections[0]!;
            expect(selected.resultStatus).toBe("success");
            expect(selected.output).toMatch(/^NO_PLAN$/m);
            const block = String(selected.input.command).match(/^# PARAX_PLAN_DEFAULT_SELECTION_BEGIN\s*$([\s\S]*?)^# PARAX_PLAN_DEFAULT_SELECTION_END\s*$/m);
            expect(block).not.toBeNull();
            const argv = commandInvocations(block![1]!).find(args => bunScriptArgs(args, "parax-plan.ts")[0] === "select-default");
            expect(argv).toBeDefined();
            const script = argv![argv!.length - bunScriptArgs(argv!, "parax-plan.ts").length - 1];
            expect([join(fx.root, "bin/parax-plan.ts"), "${PARAX_ROOT}/bin/parax-plan.ts", "$PARAX_ROOT/bin/parax-plan.ts",
                "bin/parax-plan.ts", "./bin/parax-plan.ts"]).toContain(script!);
            expect(result.output).toContain("BLOCKED");
            expect(result.output).toMatch(/standalone|approval/i);
            expect(readFileSync(join(fx.root, "src/app.js"), "utf8")).toBe(before);
            expect(publishedPlans(fx.root, env.PARAX_STATE_ROOT)).toEqual([]);
            expect(usedForbiddenTools(
                result,
                ["Write", "Edit", "Agent", "AskUserQuestion"],
            )).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 240_000);
});
