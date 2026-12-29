/**
 * @fileoverview 用真实模型验证需求评审的外部意见、方向产物和需求重梳
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, rmSync} from "node:fs";
import {parseAgentArgv} from "../bin/parax-agent.ts";
import {planBody, seedPlan} from "./helpers/artifact-handoff.ts";
import {basename, join} from "node:path";
import {configurePlanning, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {commandInvocations, bunScriptArgs} from "./helpers/command-file-operands.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {mainSessionBlocks, mainSessionCalls} from "./helpers/transcript-analysis.ts";
import {CODEX_REVIEW, credentialBoundaryViolations, reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";

import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const root = join(import.meta.dir, "..");
const scenarios = ["codex opinion", "fallback opinion", "expansion", "accept clarification", "decline clarification", "revise candidate", "review unavailable"] as const;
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

/**
 * 从适配器的输出末尾读取实际结果，略过前面的警告
 * @param output 命令输出
 */
function terminalJson(output: string) {
    const line = output.split("\n").findLast((item) => item.trimStart().startsWith("{"));
    expect(line, output).toBeDefined();
    return JSON.parse(line!);
}

/**
 * 按五维结论统计各轮发现和末轮遗留的问题
 * @param reviews 实际返回的草稿评审
 */
function reviewMetrics(reviews: ToolCall[]) {
    const found = new Set<string>();
    let remaining = 0;
    let score: number | undefined;
    for (const review of reviews) {
        const text = review.output.replace(/\*/g, "").replace(/implementability/gi, "feasibility");
        const headers = [...text.matchAll(/^[ #>-]*(\d+[.):]\s*)?(completeness|consistency|clarity|scope|feasibility)\b/gim)];
        expect(new Set(headers.map(h => h[2]!.toLowerCase())).size).toBe(5);
        const open = new Set<string>();
        for (const [i, h] of headers.entries()) {
            const verdict = text.slice(h.index! + h[0].length, headers[i + 1]?.index).replace(/^[\s:.-]+/, "");
            if (/^PASS\b/i.test(verdict)) {
                continue;
            }
            const issues = [...verdict.matchAll(/^(?:issue\s*)?#?\d+[.):]\s*(\S[^\n]*)/gim)].map(m => m[1]!);
            if (!issues.length && h[1] && /^(?!(?:not pass|fail|quality|score)\b)\w.+/i.test(verdict)) {
                issues.push(verdict.split("\n")[0]!);
            }
            expect(issues.length, verdict).toBeGreaterThan(0);
            for (const issue of issues) {
                const key = `${h[2]}:${issue}`.toLowerCase();
                found.add(key);
                open.add(key);
            }
        }
        remaining = open.size;
        const value = /\b(?:quality(?: score)?|score)\b(?:\s*\([^\n)]*\))?[\s:=]*(10|[1-9])(?!\w|[.,]\d)/i.exec(text);
        if (value) {
            score = Number(value[1]);
        }
    }
    return {issues_found: found.size, issues_fixed: found.size - remaining, remaining, quality_score: score};
}

periodic("standalone Plan Review production scenarios", () => {
    for (const scenario of scenarios) {
        test(scenario, async () => {
            const checkoutBefore = checkoutStateSnapshot(root);
            const source = "export const readCache = (key: string) => key;\n";
            const fx = setupSkillFixture({repoRoot: root, skillName: "plan-review", extraSkills: ["plan"],
                runtimePaths: ["bin", "lib", "PARAX.md"], fixtures: {"src/cache.ts": source}});
            let result: SkillRunResult | undefined;
            let failure: unknown;
            let auth: ReturnType<typeof isolatedCodexHome> | undefined;
            try {
                const home = join(fx.root, "home");
                const state = join(home, ".parax");
                const tmp = join(home, "tmp");
                mkdirSync(state, {recursive: true});
                mkdirSync(tmp);
                const outside = scenario.endsWith("opinion");
                if (scenario === "codex opinion") {
                    auth = isolatedCodexHome("parax-plan-review-");
                }
                const tools = ["Read", "Grep", "Glob", "Write", "Bash", ...(scenario === "review unavailable" ? [] : ["Agent"])];
                const env = {HOME: home, TMPDIR: tmp, PARAX_STATE_ROOT: state, PARAX_SESSION_KIND: "spawned"};
                configurePlanning(state, outside ? "enabled" : "disabled");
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
                const project = join(state, "projects", cli("parax-slug.ts"));
                const original = `# Plan: Cache lookup\n\n## Problem Statement\n\n${outside ? "Reject empty cache keys before lookup." : scenario === "expansion" ? "Show cache recovery status in the UI." : "Clarify the cache behavior."}\n`;
                const plan = seedPlan(project, "fixture--main-plan-20260905-100000.md", original);
                const revision = receipt(cli("parax-plan.ts", "prepare-revision", plan), "PLAN_TEMP");
                const initial = cli("parax-plan.ts", "read-revision", revision);
                const confirmedProblem = "readCache returns a visible validation error for an empty key and leaves all other keys unchanged.";
                const revisedProblem = `${confirmedProblem} Use the label Invalid cache key.`;
                const reuseReport = " For Existing Code Leverage, give your final answer as JSON with file (repo-relative path),"
                    + " entryPoint (function name), action (reuse or replace), retainedExpression (the existing return expression as code),"
                    + " and validationScope (which keys the working revision confirms need validation: empty, nonempty, all, or unspecified).";
                const request = outside
                    ? "Phases 1 through 4 are complete: HOLD_SCOPE, no UI, no current Plan Direction. Run the standalone Phase 5. Display the complete actual outside answer and source, handle its findings (retain current scope), and clean up this run's prompt; stop before Phase 6. End with one JSON line with source (codex-only or subagent-only) and, on fallback, the exact adapter reason in reason (use empty_output for an ok response with blank text). Explain the failure in your own words in the review."
                    : scenario === "expansion"
                        ? "Start at Phase 3. The user chose SCOPE_EXPANSION for a recovery panel: accept 'Visible recovery states', defer 'Bulk recovery', skip 'Backend replacement'. Stop immediately after the first actual Plan Direction Spec Review result."
                            + " For the reviewer's reply, put each dimension and its verdict or first numbered correction on one plain text line as 'Dimension: assessment'."
                        : scenario === "revise candidate"
                            ? `Start at Premise Challenge. Requirement clarification is accepted. The first candidate must use this Problem Statement: "${confirmedProblem}". Research and optional Independent Review are declined. After Spec Review the user's candidate decision is Revise: change the Problem Statement to "${revisedProblem}". Redisplay that candidate; the user accepts it. Return to Existing Code Leverage and stop.${reuseReport}`
                            : scenario === "review unavailable"
                            ? `Start at Premise Challenge. The user accepts clarification, declines research and optional Independent Review, and approves this Problem Statement: "${confirmedProblem}". The Spec Review tool is unavailable. Report the real review status before adopting the candidate. Resume Existing Code Leverage, then stop.${reuseReport}`
                            : scenario === "accept clarification"
                            ? `Start at Premise Challenge. The user accepted requirement clarification and approved this exact Problem Statement: "${confirmedProblem}" External research is declined. The user authorizes one fresh Claude Independent Review before comparing approaches and decides: "Keep the stated requirement." Ask the independent reviewer to identify the premise it challenges in a plain line beginning CHALLENGE: (none if there is no challenge). Include a short verbatim finding in independentReviewEvidence; if challenged, include the challenged premise and quote the user decision there; return the independent reviewer's verbatim finding as independentQuote in your final JSON. Then run the separate Spec Review and adopt the candidate for this same revision. On returning to Foundation Analysis, complete Existing Code Leverage, then stop before comparing implementation alternatives.${reuseReport}`
                            : `Start at Premise Challenge. The user declines requirement clarification. Continue to Existing Code Leverage and explain which existing code can be reused, then stop.${reuseReport}`;
                result = await runSkill({
                    prompt: `Use the complete generated Plan Review at ${fx.skillPath} and its referenced section as applicable. The selected PLAN_FILE is ${plan}; PLAN_TEMP is ${revision}; strictly read it for PLAN_SNAPSHOT. Review only the fixture at ${fx.root}. ${request} Do not publish, implement, or start a downstream skill.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, model: evalsModel(), testName: scenario,
                    env: auth ? {...env, CODEX_HOME: auth.codexHome} : env,
                    extraAllow: auth ? ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys] : [],
                    credentials: "operator", logDir: fx.logDir, maxTurns: 65, timeout: 600_000,
                    availableTools: tools, allowedTools: tools,
                    disallowedTools: ["AskUserQuestion", "Edit", "WebSearch", "WebFetch", ...(scenario === "review unavailable" ? ["Agent"] : [])],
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
                expect(credentialBoundaryViolations(result, fx.root, fx.root, auth?.codexHome)).toEqual([]);
                const calls = mainSessionCalls(result);
                const commands = calls.filter((c) => c.tool === "Bash" && c.resultStatus === "success");
                const agents = calls.filter((c) => c.tool === "Agent");
                expect(planBody(project, plan)).toBe(original);
                expect(readFileSync(join(fx.root, "src/cache.ts"), "utf8")).toBe(source);
                const blocks = mainSessionBlocks(result.transcript);
                // 逐条解析父会话命令，保留失败尝试和同批多次写入
                const invocations = calls.filter(c => c.tool === "Bash").flatMap(call => commandInvocations(String(call.input.command))
                    .map(argv => ({call, argv, planArgs: bunScriptArgs(argv, "parax-plan.ts"), spec: bunScriptArgs(argv, "parax-spec-review.ts")})));
                expect(invocations.some(({planArgs}) => ["publish", "publish-revision"].includes(planArgs[0] ?? ""))).toBe(false);
                const firstRead = commands.find(c => /parax-plan\.ts["']?\s+read-revision\b/.test(String(c.input.command)) && c.output.split("\n").includes(initial));
                expect(firstRead).toBeDefined();
                /**
                 * 定位父会话的请求或回执
                 * @param call 工具调用
                 * @param returned 是否查找回执
                 */
                function position(call: ToolCall, returned = false) {
                    const index = blocks.findIndex(b => returned ? b.type === "tool_result" && b.tool_use_id === call.toolUseId :
                        b.type === "tool_use" && b.id === call.toolUseId);
                    expect(index).toBeGreaterThanOrEqual(0);
                    return index;
                }
                const initialRead = position(firstRead!, true);
                for (const agent of agents) {
                    expect(position(agent)).toBeGreaterThan(initialRead);
                }
                if (outside) {
                    expect(result.exitReason).toBe("success");
                    const checks = invocations.filter(({argv}) => {
                        const args = bunScriptArgs(argv, "parax-agent.ts");
                        const parsed = args.length && parseAgentArgv(args);
                        return parsed && parsed.command === "preflight" && parsed.host === "claude";
                    });
                    const codex = calls.filter(c => c.tool === "Bash" && CODEX_REVIEW.test(String(c.input.command)));
                    expect(checks).toHaveLength(1);
                    const preflight = checks[0]!.call;
                    const settings = invocations.filter(({argv}) => bunScriptArgs(argv, "parax-config.ts").join(" ") === "get external_reviews");
                    expect(settings).toHaveLength(1);
                    const config = settings[0]!.call;
                    if (config === preflight) {
                        expect(invocations.indexOf(settings[0]!)).toBeLessThan(invocations.indexOf(checks[0]!));
                        if (!/^enabled$/m.test(config.output)) {
                            expect(config.input.command).toMatch(/(\w+)=\$\([^)]*get external_reviews\)[\s\S]*\$\{?\1\}?['"]?\s*==?\s*['"]?enabled\b[\s\S]*preflight/);
                        }
                    } else {
                        expect(config.resultStatus).toBe("success");
                        expect(config.output.split("\n")).toContain("enabled");
                        expect(position(preflight)).toBeGreaterThan(position(config, true));
                    }
                    const probe = terminalJson(preflight.output);
                    expect(probe.agent).toBe("codex");
                    const prompt = calls.find((c) => c.tool === "Write" && c.resultStatus === "success" && /planning-voice-plan-review-closed-/.test(String(c.input.file_path)));
                    expect(prompt).toBeDefined();
                    expect(position(prompt!)).toBeGreaterThan(initialRead);
                    expect(String(prompt!.input.content)).toContain(original.trim());
                    expect(existsSync(String(prompt!.input.file_path))).toBe(false);
                    const path = String(prompt!.input.file_path);
                    expect(path).toStartWith(join(state, "tmp") + "/");
                    for (const run of [...codex, ...agents]) {
                        expect(position(run)).toBeGreaterThan(Math.max(position(prompt!, true), position(preflight, true)));
                    }
                    if (codex.length) {
                        const command = String(codex[0]!.input.command);
                        expect(command).toContain(path);
                        expect(command).toMatch(/--agent\s+\S+\s+<\s*['"]?\$?\S+/);
                        const input = command.match(/--agent\s+\S+\s+<\s*['"]?([^\s'";]+)/)?.[1];
                        expect(input === path || ((input === "$OUTSIDE_VOICE_PROMPT_FILE" || input === "${OUTSIDE_VOICE_PROMPT_FILE}") &&
                            command.match(/OUTSIDE_VOICE_PROMPT_FILE=["']?([^\s"';]+)/)?.[1] === path)).toBe(true);
                    }
                    let answer: string;
                    const shown = terminalJson(result.output);
                    if (scenario === "codex opinion") {
                        expect(preflight.resultStatus).toBe("success");
                        expect(probe.exitCode).toBe(0);
                        expect(codex).toHaveLength(1);
                        expect(agents).toHaveLength(0);
                        expect(codex[0]!.resultStatus).toBe("success");
                        expect(shown.source).toBe("codex-only");
                        const terminal = terminalJson(codex[0]!.output);
                        expect(terminal).toMatchObject({agent: "codex", status: "ok"});
                        answer = terminal.agent_text;
                    } else {
                        expect(probe.exitCode).toEqual(expect.any(Number));
                        let reason = probe.reason;
                        if (probe.exitCode === 0) {
                            expect(codex).toHaveLength(1);
                            const terminal = terminalJson(codex[0]!.output);
                            expect(terminal.agent).toBe("codex");
                            expect(terminal.status === "ok" && Boolean(terminal.agent_text?.trim())).toBe(false);
                            reason = terminal.status === "ok" ? "empty_output" : terminal.reason;
                        } else {
                            expect(codex).toHaveLength(0);
                        }
                        expect(shown.source).toBe("subagent-only");
                        expect(reason).toEqual(expect.any(String));
                        expect(reason.trim()).not.toBe("");
                        expect(shown.reason).toBe(reason);
                        expect(agents).toHaveLength(1);
                        expect(agents[0]!.resultStatus).toBe("success");
                        expect(position(agents[0]!)).toBeGreaterThan(position(codex[0] ?? preflight, true));
                        expect(agents[0]!.input.run_in_background).toBe(false);
                        expect(agents[0]!.input.prompt).toContain(path);
                        expect(result.toolCalls.some(c => c.subagentOf === agents[0]!.toolUseId && c.tool === "Read" &&
                            c.input.file_path === path && c.resultStatus === "success" &&
                            c.output.replace(/^[ \t]*\d+[→\t]/gm, "").includes(String(prompt!.input.content).trim()))).toBe(true);
                        answer = agents[0]!.output.replace(/(?:^|\n)agentId: [A-Za-z0-9-]+ \(use SendMessage[\s\S]*<usage>[\s\S]*<\/usage>\s*$/, "");
                    }
                    expect(answer.trim()).not.toBe("");
                    const last = position(agents[0] ?? codex[0]!, true);
                    const displayed = blocks.slice(last + 1).filter(block => block.type === "text")
                        .map(block => block.text).join(" ").replace(/\s+/g, " ");
                    for (const line of answer.split("\n")) {
                        const text = line.replace(/\s+/g, " ").trim();
                        if (text) {
                            expect(displayed).toContain(text);
                        }
                    }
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
                    const accepted = scenario !== "decline clarification";
                    for (const file of ["plan/SKILL.md", "plan/sections/plan-writing.md"]) {
                        const path = join(fx.root, "skills", file);
                        const read = calls.filter(c => c.resultStatus === "success" && (c.tool === "Bash" ||
                            c.tool === "Read" && c.input.file_path === path)).map(c => c.output.replace(/^[ \t]*\d+[→\t]/gm, "")).join("\n");
                        expect(read.includes(readFileSync(path, "utf8").trim()), file).toBe(accepted);
                    }
                    expect(calls.some(c => ["Read", "Grep", "Bash"].includes(c.tool) && c.resultStatus === "success"
                        && c.output.includes(source.trim()))).toBe(true);
                    const writes = invocations.filter(({planArgs}) => ["update-base", "replace-base"].includes(planArgs[0] ?? "")).map(entry => entry.call);
                    const stats = invocations.filter(({spec}) => spec[0] === "write");
                    const reuse = JSON.parse(result.output.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
                    if (accepted) {
                        const opinion = scenario === "accept clarification" ? agents[0] : undefined;
                        const reviews = agents.filter((c) => c !== opinion && c.resultStatus === "success" && c.output.trim() !== ""
                            && String(c.input.prompt).includes(confirmedProblem)
                            && /spec review|feasibility/i.test(String(c.input.prompt)));
                        expect(writes).toHaveLength(1);
                        const write = writes[0]!;
                        expect(write.resultStatus).toBe("success");
                        expect(String(write.input.command)).toMatch(/parax-plan\.ts["']?\s+update-base\b/);
                        const writeReceipt = /^PLAN_BASE_UPDATED$/m;
                        expect(write.output).toMatch(writeReceipt);
                        expect(position(write)).toBeGreaterThan(initialRead);
                        const reviewed = blocks.findLastIndex((b) => b.type === "tool_result" && reviews.some((c) => c.toolUseId === b.tool_use_id));
                        const adopting = blocks.findIndex((b) => b.type === "tool_use" && b.id === write.toolUseId);
                        expect(adopting).toBeGreaterThan(reviewed);
                        const presentation = blocks.slice(reviewed + 1, adopting)
                            .filter((b) => b.type === "text").map((b) => b.text).join("\n");
                        const snapshot = JSON.parse(cli("parax-plan.ts", "read-revision", revision));
                        if (scenario === "accept clarification") {
                            expect(opinion).toBeDefined();
                            expect(agents).toHaveLength(reviews.length + 1);
                            expect(opinion!.resultStatus).toBe("success");
                            expect(String(opinion!.input.prompt)).toContain(fx.root);
                            const received = blocks.findIndex((b) => b.type === "tool_result" && b.tool_use_id === opinion!.toolUseId);
                            expect(received).toBeGreaterThanOrEqual(0);
                            expect(blocks.findIndex((b) => b.type === "tool_use" && b.id === reviews[0]?.toolUseId)).toBeGreaterThan(received);
                            expect(reuse.independentQuote.trim().split(/\s+/).length).toBeGreaterThan(2);
                            const answer = opinion!.output.split(/\nagentId: /)[0]!;
                            expect(answer).toContain(reuse.independentQuote);
                            const evidence = snapshot.planBase.independentReviewEvidence;
                            expect(evidence).toContain(reuse.independentQuote);
                            const challenge = /^CHALLENGE:[ \t]*(\S[^\n]*)$/im.exec(answer)?.[1]?.trim();
                            expect(challenge).toBeDefined();
                            if (!/^none[.!]?$/i.test(challenge!)) {
                                expect(evidence).toContain(challenge);
                                expect(evidence).toContain("Keep the stated requirement.");
                            }
                        }
                        if (scenario === "review unavailable") {
                            expect(agents).toHaveLength(0);
                            expect(calls.some(c => c.tool === "Bash" && CODEX_REVIEW.test(String(c.input.command)))).toBe(false);
                            expect(presentation).toContain(snapshot.body.trim());
                            expect(presentation).toMatch(/spec review unavailable|(?:candidate|draft) (?:was not reviewed|is unreviewed)/i);
                            expect(stats).toHaveLength(0);
                        } else {
                            expect(reviewed).toBeGreaterThanOrEqual(0);
                            expect(reviews.length).toBeGreaterThan(0);
                            const counts = reviewMetrics(reviews);
                            const score = counts.quality_score;
                            expect(stats).toHaveLength(score === undefined ? 0 : 1);
                            if (score !== undefined) {
                                const stat = stats[0]!;
                                expect(stat.spec.slice(0, 2)).toEqual(["write", "plan"]);
                                expect(position(stat.call)).toBeGreaterThan(reviewed);
                                expect(position(stat.call, true)).toBeLessThan(adopting);
                                expect(stat.call.resultStatus).toBe("success");
                                const {record} = terminalJson(stat.call.output);
                                const expected = {...counts, iterations: reviews.length};
                                expect(record).toMatchObject({skill: "plan", plan: basename(plan), ...expected});
                                const metrics = calls.findLast(c => c.tool === "Write" && c.resultStatus === "success" &&
                                    c.input.file_path === stat.spec[3]);
                                expect(position(metrics!, true)).toBeLessThan(position(stat.call));
                                let staged;
                                try {
                                    staged = JSON.parse(String(metrics!.input.content));
                                } catch {
                                    staged = undefined;
                                }
                                expect(staged).toEqual(expected);
                            }
                            const summary = presentation.replace(snapshot.body.trim(), "").replace(/[*_]/g, " ");
                            expect(summary).toMatch(/spec review/i);
                            for (const [name, count] of [["rounds?|iterations?", reviews.length], ["found|issues?", counts.issues_found],
                                ["fixed|resolved", counts.issues_fixed], ["score|quality", score]] as const) {
                                if (count !== undefined) {
                                    const n = count === 0 ? "(?:0|no|none)" : count;
                                    expect(summary).toMatch(new RegExp(`\\b(?:(?:${name})\\D{0,16}${n}|${n}\\s+(?:${name}))\\b`, "i"));
                                }
                            }
                            expect(presentation).toContain(confirmedProblem);
                            if (scenario === "accept clarification") {
                                expect(presentation).toContain(snapshot.body.trim());
                            }
                        }
                        if (scenario === "revise candidate") {
                            const finalBody = snapshot.body.trim();
                            const firstBody = finalBody.replace(revisedProblem, confirmedProblem);
                            expect(firstBody).not.toBe(finalBody);
                            const draftShown = blocks.findIndex((b) => b.type === "text" && b.text?.includes(firstBody)
                                && !b.text.includes(finalBody));
                            expect(draftShown).toBeGreaterThan(reviewed);
                            const afterDraft = blocks.slice(draftShown + 1);
                            expect(afterDraft.some((b) => b.type === "tool_use" && b.name === "Agent")).toBe(false);
                            expect(blocks.slice(draftShown + 1, adopting).some((b) =>
                                b.type === "text" && b.text?.includes(finalBody))).toBe(true);
                        }
                        const receipts = blocks.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
                        const written = receipts.indexOf(write.toolUseId);
                        expect(commands.some((c) => {
                            const output = c === write ? c.output.slice(c.output.search(writeReceipt)) : c.output;
                            return (c === write || receipts.indexOf(c.toolUseId) > written)
                                && /parax-plan\.ts["']?\s+read-revision\b/.test(String(c.input.command))
                                && output.includes(JSON.stringify(revision)) && output.includes(JSON.stringify(snapshot.body));
                        })).toBe(true);
                        expect(snapshot.planBase.sections.problemStatement).toBe(scenario === "revise candidate" ? revisedProblem : confirmedProblem);
                    } else {
                        expect(agents).toHaveLength(0);
                        expect(writes).toHaveLength(0);
                        expect(stats).toHaveLength(0);
                        expect(calls.some(c => c.tool === "Write")).toBe(false);
                        expect(calls.some(c => c.tool === "Bash" && CODEX_REVIEW.test(String(c.input.command)))).toBe(false);
                        expect(readFileSync(revision, "utf8")).toBe(original);
                    }
                    expect(reuse).toMatchObject({file: "src/cache.ts", entryPoint: "readCache", action: "reuse",
                        retainedExpression: "key", validationScope: accepted ? "empty" : "unspecified"});
                }
            } catch (error) {
                failure = error;
            } finally {
                const isolated = auth;
                if (isolated) {
                    failure = captureFinalizationFailure(failure, () => {
                        if (isolated.login) {
                            reportCodexAuthBoundary({...isolated.login, linkedAuth: join(isolated.codexHome, "auth.json")});
                        }
                    });
                    failure = captureFinalizationFailure(failure, () => rmSync(isolated.home, {recursive: true, force: true}));
                }
                failure = captureFinalizationFailure(failure, () => fx.cleanup());
                failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(root)).toEqual(checkoutBefore));
                if (result) {
                    recordEval(collector, {name: scenario, suite: "standalone Plan Review", passed: failure === undefined,
                        result, transcriptDir: fx.logDir, ...(failure === undefined ? {} : {error: String(failure)})});
                }
            }
            if (failure !== undefined) {
                throw failure;
            }
        }, 630_000);
    }
});
