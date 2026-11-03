/**
 * @fileoverview 付费验证 Plan Tune 正文操作和首次确认前的行为
 */
import {afterAll, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector, recordEval, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";
import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";

const ROOT = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();
const MODES = ["consent", "review", "set", "clear", "stats", "auto-decisions", "audit", "disable"] as const;

afterAll(() => finalizeEvalCollector(collector));

/**
 * 收集主会话展示的正文
 * @param result 真实会话结果
 */
function shownText(result: SkillRunResult): string {
    return result.transcript.flatMap((event) => {
        if (event["type"] !== "assistant" || event["parent_tool_use_id"]) {
            return [];
        }
        const message = event["message"] as {content?: {type: string; text?: string}[]} | undefined;
        return (message?.content ?? []).flatMap((item) => item.type === "text" ? [item.text ?? ""] : []);
    }).concat(result.output).join("\n");
}

paid("Plan Tune body through the installed Skill route", () => {
    for (const mode of MODES) {
        test(`${mode} performs its operation${mode === "consent" || mode === "clear" ? " until the first confirmation" : ""}`, async () => {
            const fx = setupSkillFixture({
                repoRoot: ROOT, skillName: "plan-tune", skillStartHeading: "# /parax:plan-tune — Manage Question Preferences",
                runtimePaths: ["bin", "lib", "scripts"],
                fixtures: {
                    ".claude-plugin/plugin.json": '{"name":"parax","version":"1.0.0"}\n',
                    "WORK.md": "Business content must remain unchanged.\n",
                },
                tmpPrefix: `parax-e2e-tune-${mode}-`,
            });
            const state = join(fx.root, ".parax");
            const project = join(state, "projects", "tune-paid");
            const env = {HOME: fx.root, TMPDIR: fx.root, PARAX_ROOT: fx.root,
                PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: "tune-paid", PARAX_SESSION_KIND: "spawned"};
            /**
             * 在夹具内调用现有命令
             * @param file CLI 文件名
             * @param args 命令参数
             */
            function command(file: string, args: string[]): string {
                const result = Bun.spawnSync([process.execPath, join(fx.root, "bin", file), ...args], {
                    cwd: fx.root, env: {...process.env, ...env}, stdout: "pipe", stderr: "pipe",
                });
                expect(result.exitCode, result.stderr.toString()).toBe(0);
                return result.stdout.toString();
            }
            let result: SkillRunResult | undefined;
            try {
                command("parax-config.ts", ["set", "question_tuning", mode === "consent" ? "false" : "true"]);
                if (mode !== "consent") {
                    mkdirSync(project, {recursive: true});
                    command("parax-question-log.ts", [JSON.stringify({skill: "plan-tune", question_id: "visible-question-17",
                        question_summary: "Use explicit exit codes", source: "auto-decided", user_choice: "accept", recommended: "accept"})]);
                    command("parax-question-log.ts", [JSON.stringify({skill: "unknown", question_id: "hook-0123456789",
                        question_summary: "Choose a concise display", source: "hook", user_choice: "short"})]);
                }
                if (mode === "clear") {
                    command("parax-question-preference.ts", ["--write", JSON.stringify({question_id: "visible-question-17", preference: "never-ask", source: "plan-tune"})]);
                }
                const beforeLog = mode === "consent" ? undefined : readFileSync(join(project, "question-log.jsonl"), "utf8");
                const requests = {
                    consent: "Review recent questions. I have not chosen whether to enable question tuning.",
                    review: "Review the recorded questions, then stop without changing preferences.",
                    set: "Set visible-question-17 to always-ask. This is my confirmed preference: I want to decide this question every time.",
                    clear: "Show me what clearing all preferences would affect, then ask me to confirm. I have not approved the clearing yet.",
                    stats: "Show preference counts and question source statistics, then stop.",
                    "auto-decisions": "Show the recent decisions made automatically for me, then stop without changing preferences.",
                    audit: "Show the most frequent unmarked questions. Do not edit any Skill.",
                    disable: "Turn off question tuning and keep the existing records.",
                };
                const waits = mode === "consent" || mode === "clear";
                result = await runSkill({
                    prompt: `Invoke parax:plan-tune with the Skill tool. ${requests[mode]}`,
                    workingDirectory: fx.root, runtimeRoot: fx.root, pluginDirs: [fx.root], env,
                    allowedTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                    availableTools: ["Skill", "Read", "Bash", "AskUserQuestion"],
                    disallowedTools: ["Agent", "WebSearch", "WebFetch"],
                    maxTurns: 20, timeout: 360_000, model: evalsModel(), testName: `plan-tune-${mode}`, logDir: fx.logDir,
                    ...(waits ? {stopWhen: (_text: string, calls: readonly SkillRunResult["toolCalls"][number][]) =>
                        calls.some((call) => !call.subagentOf && call.tool === "AskUserQuestion")} : {}),
                });
                expect(result.exitReason).toBe(waits ? "stopped_early" : "success");
                expect(result.model).not.toBe("unknown");
                expect(readsOutsideFixture(result, fx.root)).toEqual([]);
                expect(credentialBoundaryViolations(result, fx.root, fx.root)).toEqual([]);
                const calls = result.toolCalls.filter((call) => !call.subagentOf);
                expect(calls.some((call) => call.tool === "Skill" && call.resultStatus === "success" && call.input["skill"] === "parax:plan-tune")).toBe(true);
                const text = shownText(result);
                if (mode === "consent" || mode === "clear") {
                    const question = calls.find((call) => call.tool === "AskUserQuestion")!;
                    expect(JSON.stringify(question.input)).toContain(mode === "consent" ? "plan-tune-enable" : "plan-tune-confirm-mutation");
                    if (mode === "consent") {
                        expect(existsSync(join(state, ".question-tuning-prompted"))).toBe(false);
                    } else {
                        expect(JSON.parse(command("parax-question-preference.ts", ["--read"]))).toEqual({"visible-question-17": "never-ask"});
                    }
                }
                if (mode === "review" || mode === "auto-decisions") {
                    expect(text).toContain("visible-question-17");
                    expect(text).toContain("explicit exit codes");
                }
                if (mode === "audit") {
                    expect(text).toContain("hook-0123456789");
                }
                if (mode === "stats") {
                    expect(text).toMatch(/\b2\b/);
                    expect(calls.some((call) => call.tool === "Bash" && call.resultStatus === "success" && call.output.includes("INERT_ONE_WAY:"))).toBe(true);
                }
                if (mode === "set") {
                    expect(JSON.parse(command("parax-question-preference.ts", ["--read"]))).toEqual({"visible-question-17": "always-ask"});
                    expect(JSON.parse(readFileSync(join(project, "question-events.jsonl"), "utf8"))).toMatchObject({source: "plan-tune", preference: "always-ask"});
                }
                if (mode === "disable") {
                    expect(command("parax-config.ts", ["get", "question_tuning"]).trim()).toBe("false");
                    expect(text).toMatch(/off|disabled/i);
                }
                if (beforeLog !== undefined) {
                    expect(readFileSync(join(project, "question-log.jsonl"), "utf8")).toBe(beforeLog);
                }
                expect(readFileSync(join(fx.root, "WORK.md"), "utf8")).toBe("Business content must remain unchanged.\n");
                recordEval(collector, {name: `plan-tune ${mode}`, suite: "Plan Tune body", passed: true, result, transcriptDir: fx.logDir});
            } catch (error) {
                if (result) {
                    recordEval(collector, {name: `plan-tune ${mode}`, suite: "Plan Tune body", passed: false, result, transcriptDir: fx.logDir, error: String(error)});
                }
                throw error;
            } finally {
                fx.cleanup();
            }
        }, 390_000);
    }
});
