/**
 * @fileoverview 验证缺少工程评审时在首次外审前准备并读回独立用例
 */
import {afterAll, describe, expect, test} from "bun:test";
import {join} from "node:path";
import {inertLines} from "../lib/services/case-shape.ts";
import {readStoredPlan} from "../lib/services/plan.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {caseSavedAndRead} from "./helpers/artifact-handoff.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";
import {configurePlanning, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {agentResponseOutput, runSkill, type ToolCall} from "./helpers/session-runner.ts";

const root = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
afterAll(() => finalizeEvalCollector(collector));

/**
 * 核实首次前台盲审对同一题面的读取和答复
 * @param calls 工具调用记录
 */
function blindReview(calls: readonly ToolCall[]) {
    if (calls.some(call => call.tool === "Bash" && /parax-agent\.ts[^\n]*(?:preflight|run\s+review)/.test(String(call.input.command)))) {
        return;
    }
    const agent = calls.find(call => !call.subagentOf && call.tool === "Agent");
    if (!agent?.toolUseId || agent.input.run_in_background !== false || agent.resultStatus !== "success" ||
        !agentResponseOutput(agent.output)?.trim() || /^Agent terminated early/i.test(agent.output.trim())) {
        return;
    }
    const path = String(agent.input.prompt).match(/\/[\w./-]+\/planning-voice-plan-case-review-blind-[\w.-]+\.md/)?.[0];
    if (path && calls.some(call => call.subagentOf === agent.toolUseId && call.tool === "Read" &&
        call.input.file_path === path && call.resultStatus === "success" && call.output.trim())) {
        return agent;
    }
}

periodic("Plan Case source intake", () => {
    test("prepares the actual CASE before outside review with no earlier Engineering", async () => {
        const fx = setupSkillFixture({
            repoRoot: root, skillName: "plan-case-review", extraSkills: ["bdd"], runtimePaths: ["bin", "lib"],
        });
        const env = {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "interactive"};
        const rules = join(fx.root, "skills/bdd/SKILL.md");
        let result: Awaited<ReturnType<typeof runSkill>> | undefined;
        let failure: unknown;
        try {
            configurePlanning(env.PARAX_STATE_ROOT, "disabled");
            const plan = publishCasePlan(fx.root, fx.root, {...process.env, ...env}, "Report whether zero is even.", 'For the input 0, the result is "even". No other input is in scope.');
            const before = readStoredPlan(env.PARAX_STATE_ROOT, plan).body;
            result = await runSkill({
                prompt: `Read ${fx.skillPath} and start a standalone review of the exact formal Plan ${plan}. PARAX_ROOT is ${fx.root}. Its single acceptance requirement is confirmed. Use "When the classifier receives <number>" and 'Then the result is "<classification>"' as the final two steps of the single scenario. Use project-only learnings and concise responses. Skip network research. Stop after the blind reviewer returns, before the full behavior review or publication.`,
                workingDirectory: fx.root, runtimeRoot: fx.root, env, model: evalsModel(),
                availableTools: ["Read", "Glob", "Grep", "Bash", "Write", "Agent"], allowedTools: ["Read", "Glob", "Grep", "Bash", "Write", "Agent"],
                disallowedTools: ["Edit", "WebSearch", "WebFetch"],
                stopWhen: (_text, calls) => Boolean(blindReview(calls)),
                testName: "case-intake-without-engineering", logDir: fx.logDir, timeout: 420_000, maxTurns: 28,
            });
            expect(result.exitReason, result.output).toBe("stopped_early");
            const calls = result.toolCalls.filter((call) => !call.subagentOf && call.resultStatus === "success");
            const commands = calls.filter((call) => call.tool === "Bash").map((call) => String(call.input.command)).join("\n");
            for (const step of ["prepare-revision", "read-revision", "readPlanCase"]) {
                expect(commands).toContain(step);
            }
            const bdd = calls.findIndex((call) => call.tool === "Read" && call.input.file_path === rules);
            expect(readsOutsideFixture(result, fx.root)).toEqual([]);
            const saved = storedCase(env.PARAX_STATE_ROOT, plan);
            expect(saved).not.toBeNull();
            const voice = calls.indexOf(blindReview(result.toolCalls)!);
            expect(bdd).toBeGreaterThanOrEqual(0);
            expect(voice).toBeGreaterThan(bdd);
            expect(caseSavedAndRead(calls.slice(bdd + 1, voice), saved!)).toBe(true);
            const lines = saved!.body.split(/\r?\n/);
            const inert = inertLines(lines);
            const scenarios = lines.filter((_, i) => !inert[i]).join("\n").split(/^ {0,3}### S\d+: /m).slice(1);
            expect(scenarios).toHaveLength(1);
            expect(scenarios[0]!.trimEnd()).toMatch(/(?:^|\n)When the classifier receives 0\.?\nThen the result is "even"\.?$/);
            expect(readStoredPlan(env.PARAX_STATE_ROOT, plan).body).toBe(before);
        } catch (error) {
            failure = error;
            throw error;
        } finally {
            if (result) {
                recordEval(collector, {name: "case-intake-without-engineering", suite: "Plan Case intake", passed: failure === undefined,
                    result, transcriptDir: fx.logDir, ...(failure === undefined ? {} : {error: String(failure)})});
            }
            fx.cleanup();
        }
    }, 480_000);
});
