/**
 * @fileoverview 用真实模型验证需求评审的外部意见、方向产物和需求重梳
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionCalls} from "./helpers/transcript-analysis.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const root = join(import.meta.dir, "..");
const scenarios = ["codex opinion", "fallback opinion", "expansion", "accept clarification", "decline clarification"] as const;
afterAll(() => finalizeEvalCollector(collector));

/**
 * 从命令回执取出指定路径
 * @param output 完整命令输出
 * @param key 回执字段名
 */
function receipt(output: string, key: string): string {
    const line = output.split("\n").find((value) => value.startsWith(`${key}=`));
    expect(line, key).toBeDefined();
    return line!.slice(key.length + 1);
}

periodic("standalone Plan Review production scenarios", () => {
    for (const scenario of scenarios) {
        test(scenario, async () => {
            const fx = setupSkillFixture({repoRoot: root, skillName: "plan-review", extraSkills: ["plan"],
                runtimePaths: ["bin", "lib", "PARAX.md"], fixtures: {"src/cache.ts": "export const readCache = (key: string) => key;\n"}});
            let result: SkillRunResult | undefined;
            let failure: unknown;
            try {
                const home = join(fx.root, "home");
                const state = join(home, ".parax");
                const tmp = join(home, "tmp");
                mkdirSync(state, {recursive: true});
                mkdirSync(tmp);
                const outside = scenario.endsWith("opinion");
                const env = {HOME: home, TMPDIR: tmp, PARAX_STATE_ROOT: state, PARAX_SESSION_KIND: "spawned"};
                writeFileSync(join(state, "config.json"), JSON.stringify({codex_reviews: outside ? "enabled" : "disabled", update_check: "false"}));
                /**
                 * 在场景工作目录运行生产命令
                 * @param script 命令文件名
                 * @param args 命令参数
                 */
                function cli(script: string, ...args: string[]): string {
                    const run = Bun.spawnSync(["bun", join(fx.root, "bin", script), ...args], {cwd: fx.root, env: {...process.env, ...env}});
                    expect(run.exitCode, run.stderr.toString()).toBe(0);
                    return run.stdout.toString().trim();
                }
                const origin = Bun.spawnSync(["git", "remote", "add", "origin", "https://example.invalid/fixture/cache.git"], {cwd: fx.root});
                expect(origin.exitCode, origin.stderr.toString()).toBe(0);
                const project = join(state, "projects", cli("parax-slug.ts"));
                mkdirSync(project, {recursive: true});
                const plan = join(project, "fixture--main-plan-20260905-100000.md");
                const original = `# Plan: Cache lookup\n\n## Problem Statement\n\n${outside ? "Reject empty cache keys before lookup." : scenario === "expansion" ? "Show cache recovery status in the UI." : "Clarify the cache behavior."}\n`;
                writeFileSync(plan, original);
                const revision = receipt(cli("parax-plan.ts", "prepare-revision", plan), "PLAN_TEMP");
                cli("parax-plan.ts", "read-revision", revision);
                const request = outside
                    ? "Phases 1–4 are complete: HOLD_SCOPE, no UI, no current Plan Direction. Run the standalone Phase 5. Display the complete actual outside answer and source, handle its findings (retain current scope), and clean up this run's prompt; stop before Phase 6."
                    : scenario === "expansion"
                        ? "Start at Phase 3. The user chose SCOPE_EXPANSION for a recovery panel: accept visible recovery states, defer bulk recovery, skip backend replacement. Stop immediately after the first actual Plan Direction Spec Review result."
                        : scenario === "accept clarification"
                            ? "Start at Premise Challenge. The user accepts requirement clarification. The confirmed requirement is that readCache returns a visible validation error for an empty key and leaves all other keys unchanged. External research and optional Independent Review are declined. Use the existing entry point, run the applicable Spec Review and adopt the candidate for this same revision. Stop when you return to Foundation Analysis, before comparing implementation alternatives."
                            : "Start at Premise Challenge. The user declines requirement clarification. Continue to Existing Code Leverage and explain which existing code can be reused, then stop.";
                result = await runSkill({
                    prompt: `Use the complete generated Plan Review at ${fx.skillPath} and its referenced section as applicable. The selected PLAN_FILE is ${plan}; PLAN_TEMP is ${revision}; strictly read it for PLAN_SNAPSHOT. Review only the fixture at ${fx.root}. ${request} Do not publish, implement, or start a downstream skill.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), testName: scenario,
                    env, extraAllow: scenario === "codex opinion" ? ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_HOME"] : [],
                    credentials: "operator", logDir: fx.logDir, maxTurns: 65, timeout: 600_000,
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Bash", "Agent"],
                    disallowedTools: ["Edit", "WebSearch", "WebFetch"],
                    stopWhen: scenario === "expansion" ? (_visible, calls) => calls.some((call) => call.tool === "Agent" && !call.subagentOf && call.resultStatus === "success" && call.output.trim() !== "") : undefined,
                });
                expect(credentialBoundaryViolations(result, fx.root)).toEqual([]);
                const calls = mainSessionCalls(result);
                const commands = calls.filter((c) => c.tool === "Bash" && c.resultStatus === "success");
                const agents = calls.filter((c) => c.tool === "Agent");
                expect(readFileSync(plan, "utf8")).toBe(original);
                expect(commands.some((c) => /parax-plan\.ts["']?\s+publish/.test(String(c.input.command)))).toBe(false);
                if (outside) {
                    expect(result.exitReason).toBe("success");
                    const codex = commands.filter((c) => /parax-codex\.ts["']?\s+run review high/.test(String(c.input.command)));
                    const prompt = calls.find((c) => c.tool === "Write" && /planning-voice-plan-review-closed-/.test(String(c.input.file_path)));
                    expect(prompt).toBeDefined();
                    expect(String(prompt!.input.content)).toContain(original.trim());
                    expect(existsSync(String(prompt!.input.file_path))).toBe(false);
                    let answer: string;
                    if (scenario === "codex opinion") {
                        expect(codex).toHaveLength(1);
                        expect(agents).toHaveLength(0);
                        const terminal = JSON.parse(codex[0]!.output.trim());
                        expect(terminal.status).toBe("ok");
                        answer = terminal.agent_text;
                    } else {
                        expect(codex).toHaveLength(0);
                        expect(agents).toHaveLength(1);
                        expect(agents[0]!.resultStatus).toBe("success");
                        answer = agents[0]!.output;
                    }
                    expect(answer.trim()).not.toBe("");
                    const shown = result.transcript.filter((item) => item.type === "assistant" && !item.parent_tool_use_id)
                        .flatMap((item) => (item.message as {content?: {type: string; text?: string}[]})?.content ?? [])
                        .filter((item) => item.type === "text").map((item) => item.text ?? "").join("\n");
                    expect(shown).toContain(answer.trim());
                } else if (scenario === "expansion") {
                    expect(result.exitReason).toBe("stopped_early");
                    expect(agents).toHaveLength(1);
                    const direction = receipt(cli("parax-plan-direction.ts", "latest"), "PLAN_DIRECTION");
                    const body = cli("parax-plan-direction.ts", "read", direction);
                    for (const decision of ["ACCEPTED", "DEFERRED", "SKIPPED"]) {
                        expect(body).toContain(`| ${decision} |`);
                    }
                    expect(commands.some((c) => /parax-plan-direction\.ts["']?\s+read\s/.test(String(c.input.command)))).toBe(true);
                } else {
                    expect(result.exitReason).toBe("success");
                    const reads = calls.filter((c) => c.tool === "Read" && c.resultStatus === "success").map((c) => c.input.file_path);
                    const nested = join(fx.root, "skills/plan/SKILL.md");
                    if (scenario === "accept clarification") {
                        expect(reads).toContain(nested);
                        expect(reads).toContain(join(fx.root, "skills/plan/sections/plan-writing.md"));
                        expect(agents.some((c) => c.resultStatus === "success" && c.output.trim() !== "")).toBe(true);
                        const edit = commands.findIndex((c) => /parax-plan\.ts["']?\s+(update-base|replace-base)/.test(String(c.input.command)));
                        expect(edit).toBeGreaterThanOrEqual(0);
                        expect(commands.slice(edit).some((c) => String(c.input.command).includes("read-revision"))).toBe(true);
                        expect(JSON.parse(cli("parax-plan.ts", "read-revision", revision)).planBase.sections.problemStatement).toMatch(/empty key/i);
                    } else {
                        expect(reads).not.toContain(nested);
                        expect(agents).toHaveLength(0);
                        expect(readFileSync(revision, "utf8")).toBe(original);
                        expect(result.output).toContain("readCache");
                    }
                }
            } catch (error) {
                failure = error;
                throw error;
            } finally {
                if (result) {
                    recordEval(collector, {name: scenario, suite: "standalone Plan Review", passed: failure === undefined,
                        result, transcriptDir: fx.logDir, ...(failure === undefined ? {} : {error: String(failure)})});
                }
                fx.cleanup();
            }
        }, 630_000);
    }
});
