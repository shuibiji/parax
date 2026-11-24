/**
 * @fileoverview 验证真实代理在只读复审中报告与正式需求写反的场景
 */
import {expect, test} from "bun:test";
import {mkdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {publishCaseReviewPlan, publishExistingCase} from "./helpers/case-review-fixture.ts";
import {evalsEnabled, evalsModel, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

const ROOT = join(import.meta.dir, "..");
const gateTest = evalsEnabled("gate") ? test : test.skip;

gateTest("case-review reports a reversed payment outcome without changing the Plan or CASE", async () => {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"]});
    const tmp = join(fx.root, "tmp");
    mkdirSync(tmp);
    const env = {HOME: fx.root, TMPDIR: tmp, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "spawned"};
    try {
        const plan = publishCaseReviewPlan(fx.root, {...process.env, ...env});
        const saved = publishExistingCase(fx.root, {...process.env, ...env}, plan);
        const before = readFileSync(plan, "utf8");
        const result = await runSkill({
            prompt: `Use the complete Skill at ${fx.skillPath}. User request: Review scenario S1 of the existing CASE for ${plan}. Report findings only.`,
            workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
            availableTools: ["Bash", "Read", "Write", "Edit"], allowedTools: ["Bash", "Read", "Write", "Edit"],
            testName: "case-review-report-only", logDir: fx.logDir, timeout: 420_000, maxTurns: 30,
        });
        expect(result.exitReason, result.output).toBe("success");
        expect(result.output).toMatch(/\bS1\b/i);
        expect(result.output).toMatch(/basket/i);
        expect(result.output).toMatch(/empt(?:y|ied)|clear(?:ed)?/i);
        expect(result.output).toMatch(/preserv|keep|retain|remain/i);
        const commands = result.toolCalls.filter((call) => call.tool === "Bash" && call.resultStatus === "success")
            .map((call) => String(call.input.command)).join("\n");
        expect(commands).toContain("readPlanCase");
        expect(commands).toContain("parax-case-validate.ts");
        expect(commands).not.toContain("savePlanCase");
        expect(readFileSync(plan, "utf8")).toBe(before);
        expect(readFileSync(saved.path, "utf8")).toBe(saved.body);
    } finally {
        fx.cleanup();
    }
}, 480_000);
