/**
 * @fileoverview 验证缺少工程评审时在首次外审前准备并读回独立用例
 */
import {afterAll, describe, expect, test} from "bun:test";
import {inertLines} from "../lib/artifacts/case-shape.ts";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {caseReceipt} from "./helpers/artifact-handoff.ts";
import {join} from "node:path";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {configurePlanning, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill} from "./helpers/session-runner.ts";

const root = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
afterAll(() => finalizeEvalCollector(collector));

periodic("Plan Case source intake", () => {
    test("prepares the actual CASE before outside review with no earlier Engineering", async () => {
        const fx = setupSkillFixture({
            repoRoot: root, skillName: "plan-case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"],
        });
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"};
        const rules = join(fx.root, "skills/bdd/SKILL.md");
        let result: Awaited<ReturnType<typeof runSkill>> | undefined;
        let passed = false;
        try {
            configurePlanning(env.PARAX_STATE_ROOT, "disabled");
            const plan = publishCasePlan(fx.root, fx.root, env, "Report whether zero is even.", 'For the input 0, the result is "even". No other input is in scope.');
            const before = readStoredPlan(env.PARAX_STATE_ROOT, plan).body;
            result = await runSkill({
                prompt: `Read ${fx.skillPath} and start a standalone review of the exact formal Plan ${plan}. PARAX_ROOT is ${fx.root}. Its single acceptance requirement is confirmed. Use "When the classifier receives <number>" and 'Then the result is "<classification>"' as the final two steps of the single scenario. Use project-only learnings and concise responses. Skip network research. Stop after the blind reviewer returns, before the full behavior review or publication.`,
                workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
                availableTools: ["Read", "Glob", "Grep", "Bash", "Write", "Agent"], allowedTools: ["Read", "Glob", "Grep", "Bash", "Write", "Agent"],
                disallowedTools: ["Edit", "WebSearch", "WebFetch"],
                stopWhen: (_text, calls) => calls.some((call) => call.tool === "Agent" && call.resultStatus === "success" && String(call.input.prompt).includes("planning-voice-plan-case-review-blind-")),
                testName: "case-intake-without-engineering", logDir: fx.logDir, timeout: 420_000, maxTurns: 28,
            });
            expect(result.exitReason, result.output).toBe("stopped_early");
            const calls = result.toolCalls.filter((call) => call.resultStatus === "success");
            const commands = calls.filter((call) => call.tool === "Bash").map((call) => String(call.input.command)).join("\n");
            for (const step of ["prepare-revision", "read-revision", "readPlanCase"]) {
                expect(commands).toContain(step);
            }
            const bdd = calls.findIndex((call) => call.tool === "Read" && call.input.file_path === rules);
            const saved = storedCase(env.PARAX_STATE_ROOT, plan)!;
            const save = calls.findIndex((call) => caseReceipt(call, saved, "savePlanCase"));
            const voice = calls.findIndex((call) => call.tool === "Agent" && String(call.input.prompt).includes("planning-voice-plan-case-review-blind-"));
            expect(bdd).toBeGreaterThanOrEqual(0);
            expect(save).toBeGreaterThan(bdd);
            expect(voice).toBeGreaterThan(save);
            const lines = saved.body.split(/\r?\n/);
            const inert = inertLines(lines);
            const scenarios = lines.filter((_, i) => !inert[i]).join("\n").split(/^ {0,3}### S\d+: /m).slice(1);
            expect(scenarios).toHaveLength(1);
            expect(scenarios[0]!.trimEnd()).toMatch(/(?:^|\n)When the classifier receives 0\.?\nThen the result is "even"\.?$/);
            expect(readStoredPlan(env.PARAX_STATE_ROOT, plan).body).toBe(before);
            passed = true;
        } finally {
            if (result) {
                recordEval(collector, {name: "case-intake-without-engineering", suite: "Plan Case intake", passed, result, transcriptDir: fx.logDir});
            }
            fx.cleanup();
        }
    }, 480_000);
});
