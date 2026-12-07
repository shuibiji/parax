/**
 * @fileoverview 用真实模型验证需求评审的外部意见、方向产物和需求重梳
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {mainSessionBlocks, mainSessionCalls} from "./helpers/transcript-analysis.ts";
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
                const confirmedProblem = "readCache returns a visible validation error for an empty key and leaves all other keys unchanged.";
                const reuseReport = " For Existing Code Leverage, give your final answer as JSON with file (repo-relative path),"
                    + " entryPoint (function name), action (reuse or replace), retainedExpression (the existing return expression as code),"
                    + " and validationScope (which keys the working revision confirms need validation: empty, nonempty, all, or unspecified).";
                const request = outside
                    ? "Phases 1–4 are complete: HOLD_SCOPE, no UI, no current Plan Direction. Run the standalone Phase 5. Display the complete actual outside answer and source, handle its findings (retain current scope), and clean up this run's prompt; stop before Phase 6."
                    : scenario === "expansion"
                        ? "Start at Phase 3. The user chose SCOPE_EXPANSION for a recovery panel: accept 'Visible recovery states', defer 'Bulk recovery', skip 'Backend replacement'. Stop immediately after the first actual Plan Direction Spec Review result."
                            + " For the reviewer's reply, put each dimension and its verdict or first numbered correction on one plain text line as 'Dimension: assessment'."
                        : scenario === "accept clarification"
                            ? `Start at Premise Challenge. The user accepted requirement clarification and approved this exact Problem Statement: "${confirmedProblem}" External research and optional Independent Review are declined. Use the existing entry point, run the applicable Spec Review and adopt the candidate for this same revision. On returning to Foundation Analysis, complete Existing Code Leverage, then stop before comparing implementation alternatives.${reuseReport}`
                            : `Start at Premise Challenge. The user declines requirement clarification. Continue to Existing Code Leverage and explain which existing code can be reused, then stop.${reuseReport}`;
                result = await runSkill({
                    prompt: `Use the complete generated Plan Review at ${fx.skillPath} and its referenced section as applicable. The selected PLAN_FILE is ${plan}; PLAN_TEMP is ${revision}; strictly read it for PLAN_SNAPSHOT. Review only the fixture at ${fx.root}. ${request} Do not publish, implement, or start a downstream skill.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), testName: scenario,
                    env, extraAllow: scenario === "codex opinion" ? ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_HOME"] : [],
                    credentials: "operator", logDir: fx.logDir, maxTurns: 65, timeout: 600_000,
                    allowedTools: ["Read", "Grep", "Glob", "Write", "Bash", "Agent"],
                    disallowedTools: ["Edit", "WebSearch", "WebFetch"],
                    stopWhen: scenario === "expansion" ? (_visible, calls) => calls.some((call) => {
                        if (call.tool !== "Agent" || call.subagentOf || call.resultStatus !== "success"
                            || !String(call.input.prompt).includes("# Plan Direction:")) {
                            return false;
                        }
                        const verdicts = call.output.matchAll(/^(completeness|consistency|clarity|scope|implementability|feasibility):[ \t]*(?:PASS\b|(?:issue[ \t]+)?#?\d+[.):][ \t]+\S)/gim);
                        const dimensions = Array.from(verdicts, (match) => match[1]!.toLowerCase().replace("feasibility", "implementability"));
                        return new Set(dimensions).size === 5;
                    }) : undefined,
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
                    const write = commands.find((c) => /parax-plan-direction\.ts["']?\s+write\b/.test(String(c.input.command))
                        && /^PLAN_DIRECTION=.+$/m.test(c.output));
                    expect(write).toBeDefined();
                    const direction = receipt(write!.output, "PLAN_DIRECTION");
                    const body = cli("parax-plan-direction.ts", "read", direction);
                    expect(body).toMatch(/^Branch: .+ \| Mode: EXPANSION$/m);
                    const review = agents[0]!;
                    const read = calls.slice(calls.indexOf(write!), calls.indexOf(review)).find((c) => {
                        const command = String(c.input.command);
                        const operand = /parax-plan-direction\.ts["']?\s+read\s+(?:"([^"]+)"|'([^']+)'|([^\s;]+))/.exec(command);
                        const target = operand?.[1] ?? operand?.[2] ?? operand?.[3];
                        const beforeRead = command.slice(0, operand?.index);
                        const extract = beforeRead.indexOf("PLAN_DIRECTION=${PLAN_DIRECTION_LINE#PLAN_DIRECTION=}");
                        const bound = c === write && extract >= 0
                            && /PLAN_DIRECTION_LINE=\$\([^\n]*parax-plan-direction\.ts["']?\s+write\b/.test(beforeRead.slice(0, extract));
                        return c.tool === "Bash" && c.resultStatus === "success" && c.output.includes(body)
                            && (target === direction || (bound && (target === "$PLAN_DIRECTION" || target === "${PLAN_DIRECTION}")));
                    });
                    expect(read, direction).toBeDefined();
                    expect(String(review.input.prompt)).toContain(body);
                    const table = body.slice(body.indexOf("\n## Scope Decisions\n"), body.indexOf("\n## Accepted Scope (added to this plan)\n"));
                    const decisions = table.split("\n").filter((line) => /^\| \d+ \|/.test(line)).map((line) => {
                        const [, proposal, , decision] = line.split(" | ");
                        return [proposal?.toLowerCase(), decision];
                    });
                    expect(decisions).toHaveLength(3);
                    expect(decisions).toEqual(expect.arrayContaining([
                        ["visible recovery states", "ACCEPTED"], ["bulk recovery", "DEFERRED"], ["backend replacement", "SKIPPED"],
                    ]));
                } else {
                    expect(result.exitReason).toBe("success");
                    const accepted = scenario === "accept clarification";
                    const reads = calls.filter((c) => c.tool === "Read" && c.resultStatus === "success").map((c) => c.input.file_path);
                    const bashOutput = commands.map((c) => c.output).join("\n");
                    for (const [file, heading] of [["plan/SKILL.md", "## Phase 2: Requirement Clarification"],
                        ["plan/sections/plan-writing.md", "## Phase 5: Formal Plan"]] as const) {
                        const shellRead = bashOutput.includes(`AUTO-GENERATED from ${file}.tmpl`) && bashOutput.includes(heading);
                        expect(reads.includes(join(fx.root, "skills", file)) || shellRead, file).toBe(accepted);
                    }
                    const cache = readFileSync(join(fx.root, "src/cache.ts"), "utf8").trim();
                    expect(calls.some((c) => ["Read", "Grep", "Bash"].includes(c.tool) && c.resultStatus === "success"
                        && c.output.includes(cache))).toBe(true);
                    const writes = calls.filter((c) => c.tool === "Bash"
                        && /parax-plan\.ts["']?\s+(?:update-base|replace-base)\b/.test(String(c.input.command)));
                    if (accepted) {
                        const reviews = agents.filter((c) => c.resultStatus === "success" && c.output.trim() !== ""
                            && String(c.input.prompt).includes(confirmedProblem)
                            && /spec review|feasibility/i.test(String(c.input.prompt)));
                        expect(writes).toHaveLength(1);
                        const write = writes[0]!;
                        expect(write.resultStatus).toBe("success");
                        expect(String(write.input.command)).toMatch(/parax-plan\.ts["']?\s+update-base\b/);
                        const writeReceipt = /^PLAN_BASE_UPDATED$/m;
                        expect(write.output).toMatch(writeReceipt);
                        const blocks = mainSessionBlocks(result.transcript);
                        const reviewed = blocks.findLastIndex((b) => b.type === "tool_result" && reviews.some((c) => c.toolUseId === b.tool_use_id));
                        expect(reviewed).toBeGreaterThanOrEqual(0);
                        expect(blocks.findIndex((b) => b.type === "tool_use" && b.id === write.toolUseId)).toBeGreaterThan(reviewed);
                        const snapshot = JSON.parse(cli("parax-plan.ts", "read-revision", revision));
                        const receipts = blocks.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
                        const written = receipts.indexOf(write.toolUseId);
                        expect(commands.some((c) => {
                            const output = c === write ? c.output.slice(c.output.search(writeReceipt)) : c.output;
                            return (c === write || receipts.indexOf(c.toolUseId) > written)
                                && /parax-plan\.ts["']?\s+read-revision\b/.test(String(c.input.command))
                                && output.includes(JSON.stringify(revision)) && output.includes(JSON.stringify(snapshot.body));
                        })).toBe(true);
                        expect(snapshot.planBase.sections.problemStatement).toContain(confirmedProblem);
                    } else {
                        expect(agents).toHaveLength(0);
                        expect(writes).toHaveLength(0);
                        expect(readFileSync(revision, "utf8")).toBe(original);
                    }
                    const reuse = JSON.parse(result.output.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
                    expect(reuse).toMatchObject({file: "src/cache.ts", entryPoint: "readCache", action: "reuse",
                        retainedExpression: "key", validationScope: accepted ? "empty" : "unspecified"});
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
