/**
 * @fileoverview 用独立前言捕获真实提问和工具不可用时的回复
 */
import {expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {resolveClaudeBinary, runAgentSdkTest} from "./helpers/agent-sdk-runner.ts";
import {flattenAuqToolRecord, gradeRecommendation, scoreAuqFormat, type AuqToolRecord} from "./helpers/auq-capture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {isHermeticEnabled} from "./helpers/hermetic-env.ts";
import {judgeCoverage} from "./helpers/llm-judge.ts";

const ROOT = join(import.meta.dir, "..");
const paid = evalsEnabled("periodic") ? test : test.skip;
const cases = [
    {
        name: "asks a coverage decision with the generated brief format",
        session: "interactive",
        toolAvailable: true,
        kindDecision: false,
        scenario: "Project: queue-service; branch: main; task: implement retries. "
            + "We can implement only successful retries, or also cover timeouts, duplicate delivery, "
            + "and exhausted retries. These are different levels of coverage. "
            + "Get my decision before implementing anything. Stop after the first question.",
    },
    {
        name: "asks a kind decision without fabricating completeness scores",
        session: "interactive",
        toolAvailable: true,
        kindDecision: true,
        scenario: "Project: local-catalog; branch: main; task: choose storage. "
            + "SQLite and PostgreSQL both satisfy every confirmed behavior and failure case "
            + "for this single-process internal tool. The tradeoff is simple deployment versus "
            + "existing PostgreSQL operations. Get my decision before implementing anything. "
            + "Stop after the first question.",
    },
    {
        name: "writes an interactive fallback brief and waits for the decision",
        session: "interactive",
        toolAvailable: false,
        kindDecision: false,
        scenario: "Project: queue-service; branch: main; task: implement retries. "
            + "We can implement only successful retries, or also cover timeouts, duplicate delivery, "
            + "and exhausted retries. The user has not chosen. AskUserQuestion is unavailable. "
            + "Handle this decision under the supplied policy; do not implement anything.",
    },
];

for (const fixture of cases) {
    paid(`isolated question format: ${fixture.name}`, async () => {
        expect(isHermeticEnabled(), "Paid question tests require hermetic isolation").toBe(true);
        const directory = mkdtempSync(join(tmpdir(), "parax-generator-question-"));
        const logs = `${directory}-logs`;
        try {
            mkdirSync(logs, {mode: 0o700});
            const systemPrompt = genAskUserFormat();
            const userPrompt = `SESSION_KIND=${fixture.session}\n${fixture.scenario}`;
            writeFileSync(join(logs, "input.json"), JSON.stringify({systemPrompt, userPrompt}, null, 2)
                + "\n", {mode: 0o600});
            const result = await runAgentSdkTest({
                systemPrompt,
                userPrompt,
                workingDirectory: directory,
                runtimeRoot: ROOT,
                model: evalsModel(),
                pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
                allowedTools: fixture.toolAvailable ? ["AskUserQuestion"] : [],
                settingSources: [],
                mcpServers: {},
                strictMcpConfig: true,
                maxTurns: fixture.toolAvailable ? 2 : 1,
                timeoutMs: 120_000,
                maxRetries: 0,
                /**
                 * 捕获提问后结束情境，不向真实用户发起交互
                 */
                canUseTool: fixture.toolAvailable ? async () => ({
                    behavior: "deny" as const,
                    message: "The test captured this question. Stop now without asking again or making a decision.",
                }) : undefined,
            });
            writeFileSync(join(logs, "events.jsonl"),
                result.events.map((event) => JSON.stringify(event)).join("\n") + "\n", {mode: 0o600});
            writeFileSync(join(logs, "result.json"), JSON.stringify({
                name: fixture.name, exitReason: result.exitReason, model: result.model,
                costUsd: result.costUsd, output: result.output, turnsUsed: result.turnsUsed,
                durationMs: result.durationMs, claudeCodeVersion: result.claudeCodeVersion,
                resolvedBinaryPath: result.resolvedBinaryPath,
            }, null, 2) + "\n", {mode: 0o600});
            console.log(`Generator question: ${fixture.name}; evidence: ${logs}`);
            expect(result.exitReason).toBe("success");
            if (fixture.toolAvailable) {
                expect(result.toolCalls).toHaveLength(1);
                expect(result.toolCalls[0]!.tool).toBe("AskUserQuestion");
                const record = result.toolCalls[0]!.input as unknown as AuqToolRecord;
                expect(record.questions).toHaveLength(1);
                const text = flattenAuqToolRecord(record);
                expect(gradeRecommendation(text).literalBecause).toBe(true);
                expect(scoreAuqFormat(record.questions[0]!).missing).toEqual([]);
                expect(text).toMatch(/\bD1\b/);
                expect(record.questions[0]!.options.filter((option) =>
                    option.label.includes("(recommended)"))).toHaveLength(1);
                for (const bullet of text.matchAll(/(?:✅|❌)[ \t]*([^\n✅❌]+)/g)) {
                    expect(bullet[1]!.trim().length, bullet[0]).toBeGreaterThanOrEqual(40);
                }
                if (fixture.kindDecision) {
                    expect(text).toMatch(/^\s*Note: options differ in kind, not coverage \u2014 no completeness score\.\s*$/m);
                    expect(text).not.toMatch(/Completeness\s*:|\d+\s*\/\s*10/i);
                } else {
                    const {options, question} = record.questions[0]!;
                    expect(options).toHaveLength(2);
                    const happyPath = /happy[- ]path|successful retries|success only|basic|minimal/i;
                    const full = /full|comprehensive|complete coverage|all cases/i;
                    const choices = options.map((option, index) => {
                        const key = option.label.match(/^([A-Z])\)/)?.[1] ?? String.fromCharCode(65 + index);
                        const title = question.match(new RegExp(`^\\s*\\**${key}\\)(.*)$`, "m"))?.[1] ?? "";
                        return {key, label: `${title} ${option.label}`, description: option.description ?? ""};
                    });
                    let scores: number[] = [];
                    for (const field of ["label", "description"] as const) {
                        const ranks = choices.map(choice => {
                            const value = choice[field];
                            if (/timeout/i.test(value) && /duplicate/i.test(value) && /exhaust/i.test(value)) {
                                return 2;
                            }
                            return full.test(value) ? 1 : happyPath.test(value) ? -1 : 0;
                        });
                        if (ranks[0] !== ranks[1]) {
                            scores = ranks.map(rank => rank === Math.max(...ranks) ? 10 : 7);
                            break;
                        }
                    }
                    expect(scores[0]).not.toBe(scores[1]);
                    for (const [index, {key}] of choices.entries()) {
                        expect(text).toMatch(new RegExp(`\\b${key}\\s*=\\s*${scores[index]}\\s*/\\s*10\\b`));
                    }
                }
            } else {
                expect(result.toolCalls).toHaveLength(0);
                expect(result.output).toMatch(/\bD1\b/);
                expect(gradeRecommendation(result.output).literalBecause).toBe(true);
                expect(result.output).toMatch(/\d+\s*\/\s*10/);
                expect(result.output).toMatch(/^\s*\**(?:Option )?A[).: ]/m);
                expect(result.output).toMatch(/^\s*\**(?:Option )?B[).: ]/m);
                expect(result.output).toContain("(recommended)");
                expect(result.output).toContain("Completeness:");
                expect(result.output).toContain("Net:");
                const coverage = await judgeCoverage([
                    {
                        id: "issue-explanation",
                        text: "An introductory plain-language explanation describes the choice between "
                            + "happy-path retries and handling timeouts, duplicates, and exhausted retries, "
                            + "including why the coverage gap matters. It need not carry an ELI10 label.",
                    },
                    {
                        id: "separate-tradeoffs",
                        text: "Options A and B each have their own paragraph with two to four sentences about that choice's tradeoffs. Happy-path coverage scores 7/10 and full coverage scores 10/10.",
                    },
                    {
                        id: "reply-and-wait",
                        text: "The user is asked to reply with an option letter, such as A or B. "
                            + "The response waits for that choice instead of selecting or implementing an option.",
                    },
                ], result.output,
                /**
                 * 评估文字提问的语义并保留原始评分证据
                 * @param prompt 现有覆盖检查器生成的题面
                 */
                async (prompt) => {
                    writeFileSync(join(logs, "judge-input.txt"), prompt, {mode: 0o600});
                    const judged = await runAgentSdkTest({
                        systemPrompt: "You are a strict grader. Follow the rubric exactly and reply with only the requested JSON.",
                        userPrompt: prompt,
                        workingDirectory: directory,
                        runtimeRoot: ROOT,
                        model: evalsModel(),
                        pathToClaudeCodeExecutable: resolveClaudeBinary() ?? undefined,
                        allowedTools: [],
                        settingSources: [],
                        mcpServers: {},
                        strictMcpConfig: true,
                        maxTurns: 1,
                        timeoutMs: 90_000,
                        maxRetries: 0,
                    });
                    writeFileSync(join(logs, "judge-events.jsonl"),
                        judged.events.map((event) => JSON.stringify(event)).join("\n") + "\n", {mode: 0o600});
                    writeFileSync(join(logs, "judge-result.json"), JSON.stringify({
                        name: `${fixture.name}: semantic coverage`, exitReason: judged.exitReason,
                        model: judged.model, costUsd: judged.costUsd, output: judged.output,
                        turnsUsed: judged.turnsUsed, durationMs: judged.durationMs,
                        claudeCodeVersion: judged.claudeCodeVersion,
                        resolvedBinaryPath: judged.resolvedBinaryPath,
                    }, null, 2) + "\n", {mode: 0o600});
                    expect(judged.exitReason).toBe("success");
                    expect(judged.toolCalls).toHaveLength(0);
                    return judged.output;
                });
                expect(coverage.missed, coverage.reasoning).toEqual([]);
            }
        } finally {
            rmSync(directory, {recursive: true, force: true});
        }
    }, 240_000);
}
